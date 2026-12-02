//! Google Lens "circle to search" (ported from ProtonSearch v1): freeze the screen,
//! drag around anything, and Google Lens opens searching that part. The screen is
//! captured once (all monitors), shown dimmed in a full-screen overlay with the dragged
//! area at full brightness, then the area is sent to lens.google.com through a local
//! page that posts it (the same upload a browser does). Esc or a right click cancels.
//! Memory: two screen-sized bitmaps while the overlay is open, freed when it closes.

use std::sync::atomic::{AtomicBool, Ordering};

use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Input::KeyboardAndMouse::{ReleaseCapture, SetCapture, VK_ESCAPE};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::*;

static OPEN: AtomicBool = AtomicBool::new(false);

struct Overlay {
    shot: HBITMAP,
    dim: HBITMAP,
    w: i32,
    h: i32,
    start: Option<(i32, i32)>,
    end: (i32, i32),
}

/// Starts the overlay on its own thread after `delay_ms` (so a launcher that is closing
/// is not in the capture). A second call while one is open does nothing.
pub(crate) fn start(delay_ms: u64) -> anyhow::Result<()> {
    if OPEN.swap(true, Ordering::SeqCst) {
        return Ok(());
    }
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(delay_ms));
        unsafe { run() };
        OPEN.store(false, Ordering::SeqCst);
    });
    Ok(())
}

unsafe fn run() {
    let Ok(module) = GetModuleHandleW(None) else { return };
    let (x, y) = (GetSystemMetrics(SM_XVIRTUALSCREEN), GetSystemMetrics(SM_YVIRTUALSCREEN));
    let (w, h) = (GetSystemMetrics(SM_CXVIRTUALSCREEN), GetSystemMetrics(SM_CYVIRTUALSCREEN));
    let Some(shot) = capture(x, y, w, h) else { return };
    let Some(dim) = dimmed_copy(shot, w, h) else {
        let _ = DeleteObject(shot);
        return;
    };
    let class = w!("ProtonSearchCircleToSearch");
    let wc = WNDCLASSW {
        lpfnWndProc: Some(wndproc),
        hInstance: module.into(),
        hCursor: LoadCursorW(None, IDC_CROSS).unwrap_or_default(),
        lpszClassName: class,
        ..Default::default()
    };
    RegisterClassW(&wc);
    let data = Box::into_raw(Box::new(Overlay { shot, dim, w, h, start: None, end: (0, 0) }));
    let Ok(hwnd) = CreateWindowExW(
        WS_EX_TOPMOST | WS_EX_TOOLWINDOW,
        class,
        w!("Google Lens"),
        WS_POPUP,
        x,
        y,
        w,
        h,
        None,
        None,
        module,
        Some(data as _),
    ) else {
        drop(Box::from_raw(data));
        return;
    };
    let _ = ShowWindow(hwnd, SW_SHOW);
    let _ = SetForegroundWindow(hwnd);
    let mut msg = MSG::default();
    while GetMessageW(&mut msg, None, 0, 0).as_bool() {
        let _ = TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
}

unsafe fn capture(x: i32, y: i32, w: i32, h: i32) -> Option<HBITMAP> {
    let screen = GetDC(None);
    let bmp = CreateCompatibleBitmap(screen, w, h);
    let mem = CreateCompatibleDC(screen);
    let old = SelectObject(mem, bmp);
    let ok = BitBlt(mem, 0, 0, w, h, screen, x, y, SRCCOPY | CAPTUREBLT).is_ok();
    SelectObject(mem, old);
    let _ = DeleteDC(mem);
    ReleaseDC(None, screen);
    if ok && !bmp.is_invalid() {
        Some(bmp)
    } else {
        let _ = DeleteObject(bmp);
        None
    }
}

fn dib_info(w: i32, h: i32) -> BITMAPINFO {
    let mut info = BITMAPINFO::default();
    info.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
    info.bmiHeader.biWidth = w;
    info.bmiHeader.biHeight = -h;
    info.bmiHeader.biPlanes = 1;
    info.bmiHeader.biBitCount = 32;
    info.bmiHeader.biCompression = BI_RGB.0;
    info
}

/// BGRA pixels of a bitmap region.
unsafe fn pixels(bmp: HBITMAP, w: i32, h: i32) -> Option<Vec<u8>> {
    let screen = GetDC(None);
    let mut info = dib_info(w, h);
    let mut out = vec![0u8; (w * h * 4) as usize];
    let lines = GetDIBits(screen, bmp, 0, h as u32, Some(out.as_mut_ptr() as _), &mut info, DIB_RGB_COLORS);
    ReleaseDC(None, screen);
    (lines != 0).then_some(out)
}

/// The capture at 45% brightness, the background the selection is cut out of.
unsafe fn dimmed_copy(shot: HBITMAP, w: i32, h: i32) -> Option<HBITMAP> {
    let mut px = pixels(shot, w, h)?;
    for p in px.chunks_exact_mut(4) {
        for c in &mut p[..3] {
            *c = (*c as u16 * 45 / 100) as u8;
        }
    }
    let screen = GetDC(None);
    let dim = CreateCompatibleBitmap(screen, w, h);
    let info = dib_info(w, h);
    let lines = SetDIBits(screen, dim, 0, h as u32, px.as_ptr() as _, &info, DIB_RGB_COLORS);
    ReleaseDC(None, screen);
    if lines == 0 {
        let _ = DeleteObject(dim);
        return None;
    }
    Some(dim)
}

fn rect_of(a: (i32, i32), b: (i32, i32)) -> (i32, i32, i32, i32) {
    (a.0.min(b.0), a.1.min(b.1), (a.0 - b.0).abs(), (a.1 - b.1).abs())
}

fn point(lp: LPARAM) -> (i32, i32) {
    ((lp.0 & 0xFFFF) as i16 as i32, ((lp.0 >> 16) & 0xFFFF) as i16 as i32)
}

unsafe fn close(hwnd: HWND) {
    let _ = DestroyWindow(hwnd);
    PostQuitMessage(0);
}

extern "system" fn wndproc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    unsafe {
        if msg == WM_NCCREATE {
            let create = &*(lp.0 as *const CREATESTRUCTW);
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, create.lpCreateParams as isize);
            return DefWindowProcW(hwnd, msg, wp, lp);
        }
        let ptr = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *mut Overlay;
        if ptr.is_null() {
            return DefWindowProcW(hwnd, msg, wp, lp);
        }
        let o = &mut *ptr;
        match msg {
            WM_ERASEBKGND => LRESULT(1),
            WM_PAINT => {
                paint(hwnd, o);
                LRESULT(0)
            }
            WM_LBUTTONDOWN => {
                o.start = Some(point(lp));
                o.end = point(lp);
                SetCapture(hwnd);
                let _ = InvalidateRect(hwnd, None, FALSE);
                LRESULT(0)
            }
            WM_MOUSEMOVE => {
                if o.start.is_some() {
                    o.end = point(lp);
                    let _ = InvalidateRect(hwnd, None, FALSE);
                }
                LRESULT(0)
            }
            WM_LBUTTONUP => {
                if let Some(start) = o.start.take() {
                    let _ = ReleaseCapture();
                    let (x, y, w, h) = rect_of(start, point(lp));
                    let (w, h) = (w.min(o.w - x), h.min(o.h - y));
                    if w >= 8 && h >= 8 {
                        let png = crop_png(o.shot, o.w, o.h, x.max(0), y.max(0), w, h);
                        close(hwnd);
                        if let Some(png) = png {
                            open_in_lens(&png);
                        }
                    } else {
                        let _ = InvalidateRect(hwnd, None, FALSE);
                    }
                }
                LRESULT(0)
            }
            WM_RBUTTONUP => {
                close(hwnd);
                LRESULT(0)
            }
            WM_KEYDOWN if wp.0 as u16 == VK_ESCAPE.0 => {
                close(hwnd);
                LRESULT(0)
            }
            WM_DESTROY => {
                let o = Box::from_raw(ptr);
                SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
                let _ = DeleteObject(o.shot);
                let _ = DeleteObject(o.dim);
                LRESULT(0)
            }
            _ => DefWindowProcW(hwnd, msg, wp, lp),
        }
    }
}

/// Dimmed screen, the dragged area at full brightness with a white outline, and a hint.
/// Drawn off screen first so dragging doesn't flicker.
unsafe fn paint(hwnd: HWND, o: &Overlay) {
    let mut ps = PAINTSTRUCT::default();
    let hdc = BeginPaint(hwnd, &mut ps);
    let back = CreateCompatibleDC(hdc);
    let canvas = CreateCompatibleBitmap(hdc, o.w, o.h);
    let old_canvas = SelectObject(back, canvas);
    let src = CreateCompatibleDC(hdc);
    let old_src = SelectObject(src, o.dim);
    let _ = BitBlt(back, 0, 0, o.w, o.h, src, 0, 0, SRCCOPY);
    if let Some(start) = o.start {
        let (x, y, w, h) = rect_of(start, o.end);
        SelectObject(src, o.shot);
        let _ = BitBlt(back, x, y, w, h, src, x, y, SRCCOPY);
        let pen = CreatePen(PS_SOLID, 2, COLORREF(0x00FF_FFFF));
        let old_pen = SelectObject(back, pen);
        let old_brush = SelectObject(back, GetStockObject(NULL_BRUSH));
        let _ = Rectangle(back, x, y, x + w, y + h);
        SelectObject(back, old_pen);
        SelectObject(back, old_brush);
        let _ = DeleteObject(pen);
    }
    SelectObject(src, old_src);
    let _ = DeleteDC(src);
    let mut hint: Vec<u16> = "Drag around anything to search it with Google Lens.   Esc cancels.".encode_utf16().collect();
    let mut rect = RECT { left: 0, top: 24, right: o.w, bottom: 64 };
    SetBkMode(back, TRANSPARENT);
    SetTextColor(back, COLORREF(0x00FF_FFFF));
    DrawTextW(back, &mut hint, &mut rect, DT_CENTER | DT_SINGLELINE | DT_VCENTER | DT_NOPREFIX);
    let _ = BitBlt(hdc, 0, 0, o.w, o.h, back, 0, 0, SRCCOPY);
    SelectObject(back, old_canvas);
    let _ = DeleteObject(canvas);
    let _ = DeleteDC(back);
    let _ = EndPaint(hwnd, &ps);
}

/// The selected area of the capture as PNG.
unsafe fn crop_png(shot: HBITMAP, full_w: i32, full_h: i32, x: i32, y: i32, w: i32, h: i32) -> Option<Vec<u8>> {
    let px = pixels(shot, full_w, full_h)?;
    let mut rgba = Vec::with_capacity((w * h * 4) as usize);
    for row in y..(y + h).min(full_h) {
        let start = ((row * full_w + x) * 4) as usize;
        for p in px[start..start + (w * 4) as usize].chunks_exact(4) {
            rgba.extend_from_slice(&[p[2], p[1], p[0], 255]);
        }
    }
    let image = image::RgbaImage::from_raw(w as u32, h as u32, rgba)?;
    let mut png = Vec::new();
    image.write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).ok()?;
    Some(png)
}

/// Opens Google Lens on the image: a local page posts it to Lens's upload endpoint in
/// the default browser (deleted after a minute).
fn open_in_lens(png: &[u8]) {
    let path = std::env::temp_dir().join(format!("protonsearch-lens-{}.html", std::process::id()));
    if std::fs::write(&path, lens_page(&base64(png))).is_err() {
        return;
    }
    let wide: Vec<u16> = path.as_os_str().to_string_lossy().encode_utf16().chain(Some(0)).collect();
    unsafe {
        ShellExecuteW(None, w!("open"), PCWSTR(wide.as_ptr()), None, None, SW_SHOWNORMAL);
    }
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(60));
        let _ = std::fs::remove_file(path);
    });
}

fn lens_page(png_base64: &str) -> String {
    format!(
        r#"<!doctype html><meta charset="utf-8"><title>Google Lens</title>
<form id="f" action="https://lens.google.com/v3/upload?hl=en" method="POST" enctype="multipart/form-data">
<input id="i" name="encoded_image" type="file" accept="image/*"></form>
<script>
const raw = atob("{png_base64}");
const bytes = new Uint8Array(raw.length);
for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
const dt = new DataTransfer();
dt.items.add(new File([bytes], "selection.png", {{ type: "image/png" }}));
document.getElementById("i").files = dt.files;
document.getElementById("f").submit();
</script>"#
    )
}

fn base64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_matches_the_standard_alphabet_and_padding() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(&[0xff, 0xfe, 0xfd, 0x00]), "//79AA==");
    }

    #[test]
    fn a_drag_in_any_direction_gives_the_same_rectangle() {
        assert_eq!(rect_of((10, 20), (110, 70)), (10, 20, 100, 50));
        assert_eq!(rect_of((110, 70), (10, 20)), (10, 20, 100, 50));
    }

    #[test]
    fn the_lens_page_posts_the_image_to_lens_upload() {
        let page = lens_page("QUJD");
        assert!(page.contains(r#"action="https://lens.google.com/v3/upload?hl=en""#));
        assert!(page.contains(r#"name="encoded_image""#));
        assert!(page.contains(r#"atob("QUJD")"#));
    }
}
