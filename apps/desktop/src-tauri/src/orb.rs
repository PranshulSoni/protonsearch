//! The orb: the island as a small ball people can drop anywhere on the screen. It opens into a
//! card from there, towards the side with room.
//!
//! It is a native window with a picture in it, not a page: it costs next to nothing, follows the
//! mouse at the screen's own speed, never takes the keyboard, and lets the island's page sleep.
//! The page draws the pictures (src/island/orbFaces.ts), so the orb wears the theme.

use ps_ipc::{IslandPlacement, MonitorInfo, OrbPlace};

/// Across, in page pixels; the same as ORB in src/island/islandDims.ts.
pub const SIZE: f64 = 56.0;
/// Gap an orb dropped near an edge keeps from it, and how near counts.
const GAP: f64 = 12.0;
const NEAR: f64 = 70.0;

/// Where the orb rests: its centre, and pixels per page pixel there.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Spot {
    pub x: f64,
    pub y: f64,
    pub unit: f64,
}

/// A monitor's work area.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Area {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub unit: f64,
}

pub fn area(m: &MonitorInfo) -> Area {
    let (w, h) = (f64::from(m.work_width), f64::from(m.work_height));
    let unit = m.scale_factor * crate::ui_scale(w / m.scale_factor, h / m.scale_factor);
    Area { x: f64::from(m.work_x), y: f64::from(m.work_y), w, h, unit }
}

/// The monitor and spot a saved place means now; None when the island is the notch.
pub fn spot<'a>(placement: &IslandPlacement, monitors: &'a [MonitorInfo]) -> Option<(&'a MonitorInfo, Spot)> {
    let place = placement.orb.as_ref()?;
    let monitor = monitors
        .iter()
        .find(|m| place.monitor.as_deref() == Some(m.id.as_str()))
        .or_else(|| monitors.iter().find(|m| m.primary))
        .or_else(|| monitors.first())?;
    let area = area(monitor);
    let (x, y) = inside(&area, area.x + place.x * area.w, area.y + place.y * area.h);
    Some((monitor, Spot { x, y, unit: area.unit }))
}

/// Never off the screen, whatever is saved.
fn inside(area: &Area, x: f64, y: f64) -> (f64, f64) {
    let edge = (SIZE / 2.0 + 2.0) * area.unit;
    (x.clamp(area.x + edge, (area.x + area.w - edge).max(area.x + edge)), y.clamp(area.y + edge, (area.y + area.h - edge).max(area.y + edge)))
}

/// Dropped near an edge it glides to it, near a corner into it; elsewhere it stays.
fn snap(area: &Area, x: f64, y: f64) -> (f64, f64) {
    let (x, y) = inside(area, x, y);
    let (rest, near) = ((SIZE / 2.0 + GAP) * area.unit, (SIZE / 2.0 + NEAR) * area.unit);
    let pull = |at: f64, from: f64, length: f64| {
        if at - from < near {
            from + rest
        } else if from + length - at < near {
            from + length - rest
        } else {
            at
        }
    };
    (pull(x, area.x, area.w), pull(y, area.y, area.h))
}

fn place_at(monitor: &MonitorInfo, x: f64, y: f64) -> OrbPlace {
    let area = area(monitor);
    OrbPlace { monitor: Some(monitor.id.clone()), x: ((x - area.x) / area.w).clamp(0.0, 1.0), y: ((y - area.y) / area.h).clamp(0.0, 1.0) }
}

/// How a card of this size opens from the orb: its top left corner and the page's name for the
/// side (island.css data-anchor). Down when there is room, else up; centred when that fits.
pub fn open_from(spot: &Spot, area: &Area, width: f64, height: f64) -> (f64, f64, &'static str) {
    let (r, gap) = (SIZE / 2.0 * spot.unit, 8.0 * spot.unit);
    let (right, bottom) = (area.x + area.w, area.y + area.h);
    let up = spot.y - r + height + gap > bottom && spot.y - area.y > bottom - spot.y;
    let y = if up { spot.y + r - height } else { spot.y - r };
    let (x, side) = if spot.x - width / 2.0 >= area.x + gap && spot.x + width / 2.0 <= right - gap {
        (spot.x - width / 2.0, if up { "bottom_center" } else { "down_center" })
    } else if spot.x < area.x + area.w / 2.0 {
        (spot.x - r, if up { "bottom_left" } else { "down_left" })
    } else {
        (spot.x + r - width, if up { "bottom_right" } else { "down_right" })
    };
    (x, y, side)
}

/// Where letting go of the orb does something else than put it down.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Zone {
    /// The middle of the top edge: the notch again.
    Top,
}

fn zone(monitor: &MonitorInfo, x: f64, y: f64) -> Option<Zone> {
    let unit = area(monitor).unit;
    let middle = f64::from(monitor.x) + f64::from(monitor.width) / 2.0;
    (y - f64::from(monitor.y) < 64.0 * unit && (x - middle).abs() < 220.0 * unit).then_some(Zone::Top)
}

/// One picture from the page, centred on the orb: premultiplied BGRA, top row first.
struct Face {
    width: usize,
    height: usize,
    /// Its pixels per page pixel.
    unit: f64,
    pixels: Vec<u8>,
}

/// A plain black ball, until the page has sent the real one.
fn plain() -> Face {
    let (side, r) = (SIZE as usize * 2, SIZE);
    let mut pixels = vec![0u8; side * side * 4];
    for (at, pixel) in pixels.chunks_exact_mut(4).enumerate() {
        let (dx, dy) = ((at % side) as f64 + 0.5 - r, (at / side) as f64 + 0.5 - r);
        pixel[3] = ((r - dx.hypot(dy)).clamp(0.0, 1.0) * 255.0) as u8;
    }
    Face { width: side, height: side, unit: 2.0, pixels }
}

/// The face at `unit` pixels per page pixel (smooth, for a monitor with another scale).
fn scaled(face: &Face, unit: f64) -> (usize, usize, Vec<u8>) {
    let ratio = unit / face.unit;
    let (w, h) = (((face.width as f64 * ratio).round() as usize).max(1), ((face.height as f64 * ratio).round() as usize).max(1));
    if (w, h) == (face.width, face.height) {
        return (w, h, face.pixels.clone());
    }
    let mut out = Vec::with_capacity(w * h * 4);
    // Averages the pixels each new one covers, or blends the nearest four when growing.
    for y in 0..h {
        let (y0, y1) = ((y as f64 / ratio), ((y + 1) as f64 / ratio));
        for x in 0..w {
            let (x0, x1) = ((x as f64 / ratio), ((x + 1) as f64 / ratio));
            let (mut sum, mut weight) = ([0.0f64; 4], 0.0);
            for sy in y0 as usize..(y1.ceil() as usize).min(face.height) {
                for sx in x0 as usize..(x1.ceil() as usize).min(face.width) {
                    let share = (y1.min(sy as f64 + 1.0) - y0.max(sy as f64)) * (x1.min(sx as f64 + 1.0) - x0.max(sx as f64));
                    let at = (sy * face.width + sx) * 4;
                    (0..4).for_each(|c| sum[c] += f64::from(face.pixels[at + c]) * share);
                    weight += share;
                }
            }
            out.extend(sum.map(|c| (c / f64::max(weight, 1e-6)).round() as u8));
        }
    }
    (w, h, out)
}

/// Checks and keeps a picture the page drew: `rgba` is base64, not premultiplied.
pub fn set_face(name: &str, width: usize, height: usize, unit: f64, rgba: &str) -> Result<(), String> {
    use base64::Engine;
    let kind = NAMES.iter().position(|known| *known == name).ok_or("The orb has no such picture.")?;
    if !(1..=2000).contains(&width) || !(1..=2000).contains(&height) || !(0.5..=8.0).contains(&unit) {
        return Err("That picture is too big.".into());
    }
    let mut pixels = base64::engine::general_purpose::STANDARD.decode(rgba).map_err(|e| e.to_string())?;
    if pixels.len() != width * height * 4 {
        return Err("That picture is broken.".into());
    }
    for pixel in pixels.chunks_exact_mut(4) {
        let alpha = u16::from(pixel[3]);
        let over = |c: u8| (u16::from(c) * alpha / 255) as u8;
        (pixel[0], pixel[1], pixel[2]) = (over(pixel[2]), over(pixel[1]), over(pixel[0]));
    }
    if let Ok(mut faces) = FACES.lock() {
        faces[kind] = Some(Face { width, height, unit, pixels });
    }
    #[cfg(windows)]
    native::tell(native::SYNC);
    Ok(())
}

/// Resting, being carried, and over the notch's place.
const NAMES: [&str; 3] = ["rest", "held", "top"];
static FACES: std::sync::Mutex<[Option<Face>; NAMES.len()]> = std::sync::Mutex::new([const { None }; NAMES.len()]);

#[cfg(windows)]
pub use native::{covered, grab, start, sync};

#[cfg(windows)]
mod native {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
    use std::sync::OnceLock;
    use std::time::{Duration, Instant};
    use tauri::{AppHandle, Manager};
    use windows::core::w;
    use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, SIZE as PIXELS, WPARAM};
    use windows::Win32::Graphics::Dwm::DwmFlush;
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, ReleaseDC, SelectObject, AC_SRC_ALPHA, AC_SRC_OVER, BITMAPINFO, BITMAPINFOHEADER,
        BLENDFUNCTION, DIB_RGB_COLORS, PtInRect,
    };
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, TrackMouseEvent, TME_HOVER, TME_LEAVE, TRACKMOUSEEVENT, VK_LBUTTON, VK_RBUTTON};
    use windows::Win32::UI::WindowsAndMessaging::*;

    static APP: OnceLock<AppHandle> = OnceLock::new();
    static WINDOW: AtomicIsize = AtomicIsize::new(0);
    static CARRIED: AtomicBool = AtomicBool::new(false);
    /// The island is open in the orb's place.
    static COVERED: AtomicBool = AtomicBool::new(false);
    /// It came to rest under the mouse: resting there opens it only after the mouse has left once.
    static LANDED: AtomicBool = AtomicBool::new(false);

    pub const SYNC: u32 = WM_APP + 1;
    const GRAB: u32 = WM_APP + 2;
    /// How long the mouse rests on the orb before it opens. Long enough to grab it first.
    const HOVER_MS: u32 = 420;

    pub fn tell(message: u32) {
        let raw = WINDOW.load(Ordering::SeqCst);
        if raw != 0 {
            let _ = unsafe { PostMessageW(HWND(raw as _), message, WPARAM(0), LPARAM(0)) };
        }
    }

    /// Shows, moves or hides the orb to match the settings.
    pub fn sync() {
        tell(SYNC);
    }

    /// The island opened from the orb, or closed back into it.
    pub fn covered(on: bool) {
        COVERED.store(on, Ordering::SeqCst);
        let raw = WINDOW.load(Ordering::SeqCst);
        if on || raw == 0 {
            return sync();
        }
        // Waits until it is drawn: the island goes right after this, and there would be nothing for a moment.
        unsafe { SendMessageTimeoutW(HWND(raw as _), SYNC, WPARAM(0), LPARAM(0), SMTO_ABORTIFHUNG, 200, None) };
    }

    /// The mouse is pulling the island off its place: the orb takes over under the cursor.
    pub fn grab() {
        CARRIED.store(true, Ordering::SeqCst);
        tell(GRAB);
    }

    pub fn start(app: &AppHandle) {
        if APP.set(app.clone()).is_err() {
            return;
        }
        std::thread::spawn(|| unsafe {
            let Ok(module) = GetModuleHandleW(None) else { return };
            let class = WNDCLASSW {
                lpfnWndProc: Some(on_message),
                hInstance: module.into(),
                lpszClassName: w!("SwoopOrb"),
                hCursor: LoadCursorW(None, IDC_HAND).unwrap_or_default(),
                ..Default::default()
            };
            RegisterClassW(&class);
            let style = WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
            let Ok(window) = CreateWindowExW(style, w!("SwoopOrb"), w!("Swoop orb"), WS_POPUP, 0, 0, 1, 1, None, None, module, None) else { return };
            WINDOW.store(window.0 as isize, Ordering::SeqCst);
            // Out of the way of games, films and presentations.
            SetTimer(window, 1, 1000, None);
            show(window);
            let mut message = MSG::default();
            while GetMessageW(&mut message, None, 0, 0).as_bool() {
                let _ = TranslateMessage(&message);
                DispatchMessageW(&message);
            }
        });
    }

    fn placement() -> Option<IslandPlacement> {
        Some(APP.get()?.state::<crate::AppState>().engine.settings().launcher.island.placement.clone())
    }

    unsafe fn show(window: HWND) {
        if CARRIED.load(Ordering::SeqCst) {
            return;
        }
        let monitors = crate::monitors::enumerate();
        let spot = placement().and_then(|placement| spot(&placement, &monitors).map(|(_, spot)| spot));
        match spot {
            Some(spot) if !COVERED.load(Ordering::SeqCst) && !crate::hover::busy() => {
                draw(window, 0, spot, 255);
                if !ShowWindow(window, SW_SHOWNOACTIVATE).as_bool() {
                    landed(window);
                }
            }
            _ => {
                let _ = ShowWindow(window, SW_HIDE);
            }
        }
    }

    unsafe fn landed(window: HWND) {
        let (mut rect, mut at) = (Default::default(), POINT::default());
        let _ = GetWindowRect(window, &mut rect);
        let _ = GetCursorPos(&mut at);
        LANDED.store(PtInRect(&rect, at).as_bool(), Ordering::SeqCst);
    }

    /// Puts a face in the window, centred on the spot.
    unsafe fn draw(window: HWND, face: usize, spot: Spot, alpha: u8) {
        let (w, h, pixels) = {
            let Ok(faces) = FACES.lock() else { return };
            match faces[face].as_ref().or(faces[0].as_ref()) {
                Some(face) => scaled(face, spot.unit),
                None => scaled(&plain(), spot.unit),
            }
        };
        let screen = GetDC(None);
        let memory = CreateCompatibleDC(screen);
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: w as i32, biHeight: -(h as i32), biPlanes: 1, biBitCount: 32, ..Default::default() },
            ..Default::default()
        };
        let mut bits = std::ptr::null_mut();
        if let Ok(bitmap) = CreateDIBSection(memory, &info, DIB_RGB_COLORS, &mut bits, None, 0) {
            std::ptr::copy_nonoverlapping(pixels.as_ptr(), bits.cast(), pixels.len());
            let before = SelectObject(memory, bitmap);
            let blend = BLENDFUNCTION { BlendOp: AC_SRC_OVER as u8, SourceConstantAlpha: alpha, AlphaFormat: AC_SRC_ALPHA as u8, ..Default::default() };
            let at = corner(spot, w, h);
            let _ = UpdateLayeredWindow(window, screen, Some(&at), Some(&PIXELS { cx: w as i32, cy: h as i32 }), memory, Some(&POINT::default()), COLORREF(0), Some(&blend), ULW_ALPHA);
            SelectObject(memory, before);
            let _ = DeleteObject(bitmap);
        }
        let _ = DeleteDC(memory);
        ReleaseDC(None, screen);
    }

    fn corner(spot: Spot, w: usize, h: usize) -> POINT {
        POINT { x: (spot.x - w as f64 / 2.0).round() as i32, y: (spot.y - h as f64 / 2.0).round() as i32 }
    }

    fn cursor() -> (f64, f64) {
        let mut at = POINT::default();
        let _ = unsafe { GetCursorPos(&mut at) };
        (f64::from(at.x), f64::from(at.y))
    }

    /// The main button, also when the user has swapped them.
    fn pressed() -> bool {
        unsafe { GetAsyncKeyState(i32::from(if GetSystemMetrics(SM_SWAPBUTTON) != 0 { VK_RBUTTON.0 } else { VK_LBUTTON.0 })) < 0 }
    }

    fn monitor_at(monitors: &[MonitorInfo], x: f64, y: f64) -> Option<&MonitorInfo> {
        let holds = |m: &&MonitorInfo| (f64::from(m.x)..f64::from(m.x) + f64::from(m.width)).contains(&x) && (f64::from(m.y)..f64::from(m.y) + f64::from(m.height)).contains(&y);
        monitors.iter().find(holds).or_else(|| monitors.first())
    }

    /// Follows the mouse until the button is let go. `from`: how far from the orb's centre it was
    /// taken; None when it comes off the island, and is only now appearing.
    unsafe fn carry(window: HWND, from: Option<(f64, f64)>) {
        let monitors = crate::monitors::enumerate();
        let start = cursor();
        let (dx, dy) = from.unwrap_or_default();
        let began = Instant::now();
        let mut moved = from.is_none();
        let mut drawn = None;
        while pressed() {
            // Windows calls a thread that stops reading its messages "not responding".
            let mut message = MSG::default();
            while PeekMessageW(&mut message, None, 0, 0, PM_REMOVE).as_bool() {
                DispatchMessageW(&message);
            }
            let (x, y) = cursor();
            let Some(monitor) = monitor_at(&monitors, x, y) else { break };
            let unit = area(monitor).unit;
            if !moved && (x - start.0).hypot(y - start.1) > 5.0 * unit {
                moved = true;
                CARRIED.store(true, Ordering::SeqCst);
            }
            if moved {
                let spot = Spot { x: x - dx, y: y - dy, unit };
                let face = if zone(monitor, x, y).is_some() { 2 } else { 1 };
                let alpha = if from.is_some() { 255 } else { (began.elapsed().as_millis() * 255 / 110).min(255) as u8 };
                // Redrawn only when the picture changes; following the mouse is just a move.
                if drawn != Some((face, unit.to_bits(), alpha)) {
                    draw(window, face, spot, alpha);
                    if drawn.is_none() {
                        let _ = ShowWindow(window, SW_SHOWNOACTIVATE);
                    }
                    drawn = Some((face, unit.to_bits(), alpha));
                } else {
                    let mut rect = Default::default();
                    let _ = GetWindowRect(window, &mut rect);
                    let at = corner(spot, (rect.right - rect.left) as usize, (rect.bottom - rect.top) as usize);
                    let _ = SetWindowPos(window, None, at.x, at.y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
                }
            }
            // Once per frame of the screen.
            if DwmFlush().is_err() {
                std::thread::sleep(Duration::from_millis(8));
            }
        }
        let Some(app) = APP.get() else { return };
        if !moved {
            return crate::dispatch_window_action(app, |app| crate::open_island_window(app, false));
        }
        let (x, y) = cursor();
        let Some(monitor) = monitor_at(&monitors, x, y) else { return };
        if zone(monitor, x, y) == Some(Zone::Top) {
            let _ = ShowWindow(window, SW_HIDE);
            CARRIED.store(false, Ordering::SeqCst);
            let id = monitor.id.clone();
            return crate::dispatch_window_action(app, move |app| {
                crate::change_placement(app, move |placement| {
                    placement.orb = None;
                    placement.anchor = ps_ipc::IslandAnchor::TopCenter;
                    placement.monitor = Some(id);
                });
                crate::open_island_window(app, false);
            });
        }
        let area = area(monitor);
        let (from_x, from_y) = (x - dx, y - dy);
        let (to_x, to_y) = snap(&area, from_x, from_y);
        let glide = Instant::now();
        draw(window, 0, Spot { x: from_x, y: from_y, unit: area.unit }, 255);
        let mut rect = Default::default();
        let _ = GetWindowRect(window, &mut rect);
        loop {
            let left = 1.0 - (glide.elapsed().as_secs_f64() / 0.28).min(1.0);
            let share = 1.0 - left * left * left;
            let at = corner(Spot { x: from_x + (to_x - from_x) * share, y: from_y + (to_y - from_y) * share, unit: area.unit }, (rect.right - rect.left) as usize, (rect.bottom - rect.top) as usize);
            let _ = SetWindowPos(window, None, at.x, at.y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
            if left <= 0.0 {
                break;
            }
            if DwmFlush().is_err() {
                std::thread::sleep(Duration::from_millis(8));
            }
        }
        landed(window);
        let place = place_at(monitor, to_x, to_y);
        crate::dispatch_window_action(app, move |app| {
            crate::change_placement(app, |placement| placement.orb = Some(place));
            // Not before it is saved, or the orb would jump back for a moment.
            CARRIED.store(false, Ordering::SeqCst);
            sync();
        });
    }

    unsafe fn menu(window: HWND) {
        let Ok(menu) = CreatePopupMenu() else { return };
        let _ = AppendMenuW(menu, MF_STRING, 1, w!("Open"));
        let _ = AppendMenuW(menu, MF_STRING, 2, w!("Put back at the top"));
        let _ = AppendMenuW(menu, MF_STRING, 3, w!("Appearance"));
        let (x, y) = cursor();
        // Without this a click elsewhere wouldn't close the menu.
        let _ = SetForegroundWindow(window);
        let picked = TrackPopupMenu(menu, TPM_RETURNCMD | TPM_NONOTIFY, x as i32, y as i32, 0, window, None).0;
        let _ = DestroyMenu(menu);
        let Some(app) = APP.get() else { return };
        match picked {
            1 => crate::dispatch_window_action(app, |app| crate::open_island_window(app, false)),
            2 => crate::dispatch_window_action(app, |app| {
                crate::change_placement(app, |placement| placement.orb = None);
                sync();
                crate::open_island_window(app, false);
            }),
            3 => crate::dispatch_window_action(app, crate::show_appearance),
            _ => {}
        }
    }

    unsafe extern "system" fn on_message(window: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        match message {
            SYNC | WM_DISPLAYCHANGE | WM_SETTINGCHANGE => show(window),
            // Only when a full-screen app came or went.
            WM_TIMER => {
                static BUSY: AtomicBool = AtomicBool::new(false);
                let busy = crate::hover::busy();
                if BUSY.swap(busy, Ordering::SeqCst) != busy {
                    show(window);
                }
            }
            GRAB => carry(window, None),
            WM_LBUTTONDOWN => {
                let mut rect = Default::default();
                let _ = GetWindowRect(window, &mut rect);
                let (x, y) = cursor();
                carry(window, Some((x - f64::from(rect.left + rect.right) / 2.0, y - f64::from(rect.top + rect.bottom) / 2.0)));
            }
            WM_RBUTTONUP => menu(window),
            WM_MOUSEMOVE => {
                let mut track = TRACKMOUSEEVENT { cbSize: size_of::<TRACKMOUSEEVENT>() as u32, dwFlags: TME_HOVER | TME_LEAVE, hwndTrack: window, dwHoverTime: HOVER_MS };
                let _ = TrackMouseEvent(&mut track);
            }
            // WM_MOUSELEAVE
            0x02A3 => LANDED.store(false, Ordering::SeqCst),
            // WM_MOUSEHOVER
            0x02A1 if !LANDED.load(Ordering::SeqCst) => {
                if let Some(app) = APP.get() {
                    if app.state::<crate::AppState>().engine.settings().launcher.island.open_on_hover && !pressed() {
                        crate::dispatch_window_action(app, |app| crate::open_island_window(app, true));
                    }
                }
            }
            _ => return DefWindowProcW(window, message, wparam, lparam),
        }
        LRESULT(0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const AREA: Area = Area { x: 0.0, y: 0.0, w: 1536.0, h: 912.0, unit: 1.0 };

    #[test]
    fn corners_and_edges_pull_and_the_middle_does_not() {
        assert_eq!(snap(&AREA, 20.0, 890.0), (40.0, 872.0), "bottom left corner");
        assert_eq!(snap(&AREA, 1500.0, 400.0), (1496.0, 400.0), "right edge");
        assert_eq!(snap(&AREA, 700.0, 400.0), (700.0, 400.0));
        assert_eq!(snap(&AREA, -900.0, 9000.0), (40.0, 872.0), "never off the screen");
    }

    #[test]
    fn a_card_opens_towards_the_room_and_stays_on_the_screen() {
        for (x, y, side) in [
            (40.0, 40.0, "down_left"), (768.0, 40.0, "down_center"), (1496.0, 40.0, "down_right"),
            (40.0, 872.0, "bottom_left"), (768.0, 872.0, "bottom_center"), (1496.0, 872.0, "bottom_right"),
            (700.0, 400.0, "down_center"), (1496.0, 300.0, "down_right"),
        ] {
            let spot = Spot { x, y, unit: 1.0 };
            let (left, top, got) = open_from(&spot, &AREA, 550.0, 460.0);
            assert_eq!(got, side, "{x},{y}");
            assert!(left >= 0.0 && top >= 0.0 && left + 550.0 <= AREA.w && top + 460.0 <= AREA.h, "{x},{y}: {left},{top}");
            // The orb is inside the card, so one grows out of the other.
            assert!(left <= x - 28.0 && x + 28.0 <= left + 550.0 && top <= y - 28.0 && y + 28.0 <= top + 460.0);
        }
    }

    #[test]
    fn a_picture_is_checked_and_scaled() {
        assert!(set_face("nope", 1, 1, 1.0, "AAAAAA==").is_err());
        assert!(set_face("held", 2, 2, 1.0, "AAAAAA==").is_err(), "too few pixels");
        let half = Face { width: 4, height: 4, unit: 2.0, pixels: vec![200; 64] };
        assert_eq!(scaled(&half, 1.0), (2, 2, vec![200; 16]));
        assert_eq!(scaled(&half, 3.0).2.len(), 6 * 6 * 4);
        let ball = plain();
        assert_eq!((ball.pixels[3], ball.pixels[(56 * 112 + 56) * 4 + 3]), (0, 255), "clear corner, solid middle");
    }
}
