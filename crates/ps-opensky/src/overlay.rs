//! Native click-through transparent topmost Win32 annotation overlay.
//!
//! Renders circles, boxes, target reticles, and captions directly on top of Windows
//! applications without stealing focus or intercepting mouse clicks (`WS_EX_LAYERED |
//! WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE`).

use std::sync::{Arc, Mutex};

use crate::types::OverlayAnnotation;

/// Handle to the persistent background overlay window.
pub struct OverlayHandle {
    annotations: Arc<Mutex<Vec<OverlayAnnotation>>>,
    #[cfg(windows)]
    hwnd_raw: Arc<std::sync::atomic::AtomicIsize>,
}

impl Default for OverlayHandle {
    fn default() -> Self {
        Self::new()
    }
}

impl OverlayHandle {
    pub fn new() -> Self {
        Self {
            annotations: Arc::new(Mutex::new(Vec::new())),
            #[cfg(windows)]
            hwnd_raw: Arc::new(std::sync::atomic::AtomicIsize::new(0)),
        }
    }

    /// Replace all visible annotations on screen and repaint the overlay.
    pub fn set_annotations(&self, items: Vec<OverlayAnnotation>) {
        if let Ok(mut guard) = self.annotations.lock() {
            *guard = items;
        }
        #[cfg(windows)]
        {
            if !self.is_empty() {
                self.ensure_window();
            }
            self.request_repaint();
        }
    }

    /// Clear every annotation from the overlay.
    pub fn clear(&self) {
        self.set_annotations(Vec::new());
    }

    pub fn current(&self) -> Vec<OverlayAnnotation> {
        self.annotations.lock().map(|g| g.clone()).unwrap_or_default()
    }

    pub fn is_empty(&self) -> bool {
        self.annotations.lock().map(|g| g.is_empty()).unwrap_or(true)
    }

    pub fn is_active(&self) -> bool {
        !self.is_empty()
    }

    #[cfg(windows)]
    fn ensure_window(&self) {
        use std::sync::atomic::Ordering;
        if self.hwnd_raw.load(Ordering::SeqCst) != 0 {
            return;
        }
        let annotations = Arc::clone(&self.annotations);
        let hwnd_slot = Arc::clone(&self.hwnd_raw);
        let (tx, rx) = std::sync::mpsc::channel::<isize>();

        std::thread::spawn(move || unsafe {
            run_overlay_thread(annotations, hwnd_slot, tx);
        });

        let _ = rx.recv_timeout(std::time::Duration::from_millis(500));
    }

    #[cfg(windows)]
    fn request_repaint(&self) {
        use std::sync::atomic::Ordering;
        use windows::Win32::Foundation::HWND;
        use windows::Win32::Graphics::Gdi::InvalidateRect;
        use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE, SW_SHOWNOACTIVATE};

        let raw = self.hwnd_raw.load(Ordering::SeqCst);
        if raw == 0 {
            return;
        }
        let hwnd = HWND(raw as *mut core::ffi::c_void);
        unsafe {
            if self.is_empty() {
                let _ = ShowWindow(hwnd, SW_HIDE);
            } else {
                let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
                let _ = InvalidateRect(hwnd, None, true);
            }
        }
    }
}

/// Parse `#RRGGBB` into a Win32 `COLORREF` (`0x00BBGGRR`).
pub fn parse_hex_colorref(hex: &str) -> u32 {
    let trimmed = hex.trim().trim_start_matches('#');
    if trimmed.len() == 6 {
        if let (Ok(r), Ok(g), Ok(b)) = (
            u8::from_str_radix(&trimmed[0..2], 16),
            u8::from_str_radix(&trimmed[2..4], 16),
            u8::from_str_radix(&trimmed[4..6], 16),
        ) {
            // Avoid matching the magenta chroma key (0xFF00FF).
            if r == 255 && g == 0 && b == 255 {
                return 0x00F8_BD_38;
            }
            return (r as u32) | ((g as u32) << 8) | ((b as u32) << 16);
        }
    }
    // Default sky blue (#38bdf8 -> BGR 0x00f8bd38).
    0x00F8_BD_38
}

#[cfg(windows)]
unsafe fn run_overlay_thread(
    annotations: Arc<Mutex<Vec<OverlayAnnotation>>>,
    hwnd_slot: Arc<std::sync::atomic::AtomicIsize>,
    ready_tx: std::sync::mpsc::Sender<isize>,
) {
    use std::sync::atomic::Ordering;
    use windows::core::w;
    use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, RECT, WPARAM};
    use windows::Win32::Graphics::Gdi::*;
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::WindowsAndMessaging::*;

    const CHROMA_KEY: u32 = 0x00FF_00FF; // Magenta transparent key

    unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        match msg {
            WM_PAINT => {
                let ptr = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *const Mutex<Vec<OverlayAnnotation>>;
                let mut ps = PAINTSTRUCT::default();
                let hdc = BeginPaint(hwnd, &mut ps);

                let mut client = RECT::default();
                let _ = GetClientRect(hwnd, &mut client);
                let bg_brush = CreateSolidBrush(COLORREF(CHROMA_KEY));
                FillRect(hdc, &client, bg_brush);
                let _ = DeleteObject(bg_brush);

                if !ptr.is_null() {
                    if let Ok(items) = (*ptr).lock() {
                        let null_brush = GetStockObject(NULL_BRUSH);
                        let old_brush = SelectObject(hdc, null_brush);
                        SetBkMode(hdc, OPAQUE);

                        for ann in items.iter() {
                            let color = COLORREF(parse_hex_colorref(&ann.color));
                            let pen = CreatePen(PS_SOLID, 3, color);
                            let old_pen = SelectObject(hdc, pen);

                            let w = ann.width.max(20);
                            let h = ann.height.max(20);
                            match ann.kind {
                                crate::types::AnnotationKind::Circle => {
                                    let r = (w.max(h)) / 2;
                                    let _ = Ellipse(hdc, ann.x - r, ann.y - r, ann.x + r, ann.y + r);
                                }
                                crate::types::AnnotationKind::Box => {
                                    let _ = Rectangle(hdc, ann.x, ann.y, ann.x + w, ann.y + h);
                                }
                                crate::types::AnnotationKind::Reticle => {
                                    let r = (w.max(h)) / 2;
                                    let _ = Ellipse(hdc, ann.x - r, ann.y - r, ann.x + r, ann.y + r);
                                    let _ = MoveToEx(hdc, ann.x - r - 8, ann.y, None);
                                    let _ = LineTo(hdc, ann.x + r + 8, ann.y);
                                    let _ = MoveToEx(hdc, ann.x, ann.y - r - 8, None);
                                    let _ = LineTo(hdc, ann.x, ann.y + r + 8);
                                }
                                crate::types::AnnotationKind::Label => {}
                            }

                            if !ann.label.is_empty() {
                                SetTextColor(hdc, COLORREF(0x00FF_FFFF));
                                SetBkColor(hdc, COLORREF(0x001E_1E_1E));
                                let wide: Vec<u16> = ann.label.encode_utf16().collect();
                                let lx = ann.x;
                                let ly = (ann.y - 26).max(8);
                                let _ = TextOutW(hdc, lx, ly, &wide);
                            }

                            SelectObject(hdc, old_pen);
                            let _ = DeleteObject(pen);
                        }
                        SelectObject(hdc, old_brush);
                    }
                }

                let _ = EndPaint(hwnd, &ps);
                LRESULT(0)
            }
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }

    let Ok(module) = GetModuleHandleW(None) else {
        let _ = ready_tx.send(0);
        return;
    };
    let class = w!("SwoopOpenSkyOverlay");
    let wc = WNDCLASSW {
        lpfnWndProc: Some(wndproc),
        hInstance: module.into(),
        lpszClassName: class,
        ..Default::default()
    };
    RegisterClassW(&wc);

    let width = GetSystemMetrics(SM_CXSCREEN).max(1);
    let height = GetSystemMetrics(SM_CYSCREEN).max(1);

    let Ok(hwnd) = CreateWindowExW(
        WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
        class,
        w!("OpenSky Overlay"),
        WS_POPUP,
        0,
        0,
        width,
        height,
        None,
        None,
        module,
        None,
    ) else {
        let _ = ready_tx.send(0);
        return;
    };

    let raw_ptr = Arc::as_ptr(&annotations) as isize;
    SetWindowLongPtrW(hwnd, GWLP_USERDATA, raw_ptr);
    let _ = SetLayeredWindowAttributes(hwnd, COLORREF(CHROMA_KEY), 255, LWA_COLORKEY);

    let raw_hwnd = hwnd.0 as isize;
    hwnd_slot.store(raw_hwnd, Ordering::SeqCst);
    let _ = ready_tx.send(raw_hwnd);

    let mut msg = MSG::default();
    while GetMessageW(&mut msg, None, 0, 0).as_bool() {
        let _ = TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }

    hwnd_slot.store(0, Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_hex_colors_to_win32_bgr() {
        assert_eq!(parse_hex_colorref("#ff0000"), 0x0000_00FF);
        assert_eq!(parse_hex_colorref("#00ff00"), 0x0000_FF00);
        assert_eq!(parse_hex_colorref("#0000ff"), 0x00FF_0000);
        // Chroma key magenta is remapped safely.
        assert_ne!(parse_hex_colorref("#ff00ff"), 0x00FF_00FF);
    }
}
