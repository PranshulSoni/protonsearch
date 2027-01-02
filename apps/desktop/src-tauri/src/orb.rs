//! The orb: the island away from its place at the top. Attached, it is a small tab growing out of
//! the nearest edge or corner of the screen, and its cards open along that edge. Free, it is a ball
//! that stays wherever it is dropped, and opens towards the side with room.
//!
//! It is a native window with a picture in it, not a page: it costs next to nothing, follows the
//! mouse at the screen's own speed, never takes the keyboard, and lets the island's page sleep.
//! The page draws the pictures (src/island/orbFaces.ts), so the orb wears the theme.

use ps_ipc::{IslandAnchor, IslandPlacement, IslandSettings, MonitorInfo, OrbPlace};

/// Across, in page pixels; the same as ORB in src/island/islandDims.ts.
pub const SIZE: f64 = 56.0;
/// An attached orb this near two edges goes into their corner.
const CORNER: f64 = 90.0;
/// Carried this near an edge, it is already attached and slides along.
const PULL: f64 = 64.0;

/// The edges an attached orb is part of: left -1 or right 1, top -1 or bottom 1. Neither: a ball.
pub type Side = (i8, i8);

/// Where the orb rests: its centre, and pixels per page pixel there.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Spot {
    pub x: f64,
    pub y: f64,
    pub unit: f64,
    pub side: Side,
}

/// Its width and height, in page pixels; the same as tabSize() in src/island/silhouette.ts.
fn size(side: Side) -> (f64, f64) {
    match side {
        (0, 0) => (SIZE, SIZE),
        (0, _) => (104.0, 9.0),
        (_, 0) => (9.0, 104.0),
        _ => (24.0, 24.0),
    }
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
    Some((monitor, settle(&area, area.x + place.x * area.w, area.y + place.y * area.h, placement.orb_free)))
}

/// Where the small bar goes that marks the closed island at the top of the screen.
fn bar(island: &IslandSettings, monitors: &[MonitorInfo]) -> Option<Spot> {
    let place = &island.placement;
    let share = match place.anchor {
        IslandAnchor::TopLeft => 0.0,
        IslandAnchor::TopCenter => 0.5,
        IslandAnchor::TopRight => 1.0,
        _ => return None,
    };
    if !island.show_bar || place.orb.is_some() {
        return None;
    }
    let monitor = monitors.iter().find(|m| place.monitor.as_deref() == Some(m.id.as_str())).or_else(|| monitors.iter().find(|m| m.primary)).or_else(|| monitors.first())?;
    let area = area(monitor);
    // Room for the bar and its shoulders beside the screen's edge.
    let side = 80.0 * area.unit;
    let x = (area.x + area.w * share + f64::from(place.offset_x) * monitor.scale_factor).clamp(area.x + side, (area.x + area.w - side).max(area.x + side));
    Some(Spot { x, y: area.y + size((0, -1)).1 / 2.0 * area.unit - 1.0, unit: area.unit, side: (0, -1) })
}

/// Never off the screen, whatever is saved.
fn inside(area: &Area, x: f64, y: f64) -> (f64, f64) {
    let edge = (SIZE / 2.0 + 2.0) * area.unit;
    (x.clamp(area.x + edge, (area.x + area.w - edge).max(area.x + edge)), y.clamp(area.y + edge, (area.y + area.h - edge).max(area.y + edge)))
}

/// Where an orb dropped here comes to rest.
fn settle(area: &Area, x: f64, y: f64, free: bool) -> Spot {
    if free { ball(area, x, y) } else { attach(area, x, y) }
}

fn ball(area: &Area, x: f64, y: f64) -> Spot {
    let (x, y) = inside(area, x, y);
    Spot { x, y, unit: area.unit, side: (0, 0) }
}

/// The nearest edge, or the corner when two are near.
fn attach(area: &Area, x: f64, y: f64) -> Spot {
    let (x, y) = inside(area, x, y);
    let across = if x - area.x < area.w / 2.0 { (x - area.x, -1) } else { (area.x + area.w - x, 1) };
    let down = if y - area.y < area.h / 2.0 { (y - area.y, -1) } else { (area.y + area.h - y, 1) };
    let corner = across.0.max(down.0) < CORNER * area.unit;
    let side = (if corner || across.0 <= down.0 { across.1 } else { 0 }, if corner || down.0 < across.0 { down.1 } else { 0 });
    let (w, h) = size(side);
    // One pixel past the edge, so a fractional scale never leaves a hairline gap.
    let at = |here: f64, from: f64, length: f64, half: f64, side: i8| match side {
        -1 => from + half - 1.0,
        1 => from + length - half + 1.0,
        _ => here,
    };
    Spot { x: at(x, area.x, area.w, w / 2.0 * area.unit, side.0), y: at(y, area.y, area.h, h / 2.0 * area.unit, side.1), unit: area.unit, side }
}

fn place_at(monitor: &MonitorInfo, x: f64, y: f64) -> OrbPlace {
    let area = area(monitor);
    OrbPlace { monitor: Some(monitor.id.clone()), x: ((x - area.x) / area.w).clamp(0.0, 1.0), y: ((y - area.y) / area.h).clamp(0.0, 1.0) }
}

/// How a card of this size opens from the orb: its top left corner and the page's name for the
/// side (island.css data-anchor). Centred on the orb when that fits, along the edge it is attached
/// to; a ball's card goes down when there is room, else up.
pub fn open_from(spot: &Spot, area: &Area, width: f64, height: f64) -> (f64, f64, &'static str) {
    let attached = spot.side != (0, 0);
    let (w, h) = size(spot.side);
    let (rx, ry) = (w / 2.0 * spot.unit, h / 2.0 * spot.unit);
    // Beside an attached card there has to be room for its shoulders (.island-skin in island.css).
    let gap = if attached { 26.0 } else { 8.0 } * spot.unit;
    let (right, bottom) = (area.x + area.w, area.y + area.h);
    let fits = |at: f64, size: f64, from: f64, to: f64| at - size / 2.0 >= from + gap && at + size / 2.0 <= to - gap;
    let (y, v) = match spot.side {
        (-1 | 1, 0) if fits(spot.y, height, area.y, bottom) => (spot.y - height / 2.0, 1),
        (_, 1) => (spot.y + ry - height, 2),
        (_, -1) => (spot.y - ry, 0),
        _ if spot.y - ry + height + gap > bottom && spot.y - area.y > bottom - spot.y => (spot.y + ry - height, 2),
        _ => (spot.y - ry, 0),
    };
    let (x, h) = match spot.side.0 {
        0 if fits(spot.x, width, area.x, right) => (spot.x - width / 2.0, 1),
        1 => (spot.x + rx - width, 2),
        0 if spot.x >= area.x + area.w / 2.0 => (spot.x + rx - width, 2),
        _ => (spot.x - rx, 0),
    };
    let names = [["down_left", "down_center", "down_right"], ["center_left", "center", "center_right"], ["bottom_left", "bottom_center", "bottom_right"]];
    (x, y, names[v][h])
}

/// The page's name for the edge or corner the orb is attached to (island.css data-edge).
pub fn edge(side: Side) -> Option<&'static str> {
    (side != (0, 0)).then(|| NAMES[picture(side)])
}

/// Letting go of an attached orb there makes it the notch again: the middle of the top edge.
fn is_notch(monitor: &MonitorInfo, spot: &Spot) -> bool {
    let middle = f64::from(monitor.x) + f64::from(monitor.width) / 2.0;
    spot.side == (0, -1) && (spot.x - middle).abs() < 220.0 * spot.unit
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
fn scaled(face: &Face, unit: f64) -> Pixels {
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

/// A picture ready to show: its size, and premultiplied BGRA.
type Pixels = (usize, usize, Vec<u8>);

/// One picture turning into another, both centred.
fn mixed(a: &Pixels, b: &Pixels, share: f64) -> Pixels {
    let (w, h) = (a.0.max(b.0), a.1.max(b.1));
    let mut out = vec![0u8; w * h * 4];
    for ((pw, ph, pixels), part) in [(a, 1.0 - share), (b, share)] {
        let (left, top) = ((w - pw) / 2, (h - ph) / 2);
        for (row, line) in pixels.chunks_exact(pw * 4).enumerate() {
            let at = ((top + row) * w + left) * 4;
            for (to, from) in out[at..at + pw * 4].iter_mut().zip(line) {
                *to = to.saturating_add((f64::from(*from) * part) as u8);
            }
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

/// Resting, being carried, over the notch's place, and attached (the page's names for the edges).
const NAMES: [&str; 11] = ["rest", "held", "back", "left", "right", "top", "bottom", "top_left", "top_right", "bottom_left", "bottom_right"];
const REST: usize = 0;
const HELD: usize = 1;
const BACK: usize = 2;

/// The picture of an orb resting there.
fn picture(side: Side) -> usize {
    match side {
        (0, 0) => REST,
        (-1, 0) => 3,
        (_, 0) => 4,
        (0, -1) => 5,
        (0, _) => 6,
        (across, down) => 7 + usize::from(across > 0) + 2 * usize::from(down > 0),
    }
}

static FACES: std::sync::Mutex<[Option<Face>; NAMES.len()]> = std::sync::Mutex::new([const { None }; NAMES.len()]);

/// Where the mouse has to rest to open it: left, top, right, bottom. None while it isn't there.
static ZONE: std::sync::Mutex<Option<[f64; 4]>> = std::sync::Mutex::new(None);

fn set_zone(zone: Option<[f64; 4]>) {
    if let Ok(mut slot) = ZONE.lock() {
        *slot = zone;
    }
}

/// The orb, or the bar with its shoulders and some room: a bar is too thin to aim at.
fn zone(spot: &Spot) -> [f64; 4] {
    let (w, h) = size(spot.side);
    let (along, off) = if spot.side == (0, 0) { (0.0, 0.0) } else { (20.0, 5.0) };
    let (x, y) = match spot.side {
        (0, 0) => (0.0, 0.0),
        (0, _) => (along, off),
        (_, 0) => (off, along),
        _ => (off, off),
    };
    let (rx, ry) = ((w / 2.0 + x) * spot.unit, (h / 2.0 + y) * spot.unit);
    [spot.x - rx, spot.y - ry, spot.x + rx, spot.y + ry]
}

/// Windows gives a click to whatever is behind where a picture is clear, so everywhere that opens
/// a bar is made one step from clear: it can't be seen, and can be grabbed.
fn grabbable((w, h, mut pixels): Pixels, spot: &Spot) -> Pixels {
    let [left, top, right, bottom] = zone(spot);
    let (x, y) = (spot.x - w as f64 / 2.0, spot.y - h as f64 / 2.0);
    for (at, pixel) in pixels.chunks_exact_mut(4).enumerate() {
        let (px, py) = (x + (at % w) as f64 + 0.5, y + (at / w) as f64 + 0.5);
        if spot.side != (0, 0) && (left..=right).contains(&px) && (top..=bottom).contains(&py) {
            pixel[3] = pixel[3].max(1);
        }
    }
    (w, h, pixels)
}

/// The zone with room for a hand that isn't exact. Where the next screen begins right behind the
/// bar nothing stops the mouse there, so it also counts a little way onto that screen.
fn hover_zone(spot: &Spot, monitors: &[MonitorInfo]) -> [f64; 4] {
    let [left, top, right, bottom] = zone(spot);
    let screen_at = |x: f64, y: f64| {
        monitors.iter().any(|m| (f64::from(m.x)..f64::from(m.x) + f64::from(m.width)).contains(&x) && (f64::from(m.y)..f64::from(m.y) + f64::from(m.height)).contains(&y))
    };
    let (near, beyond) = (6.0 * spot.unit, 24.0 * spot.unit);
    let more = |side: bool, x: f64, y: f64| if side && screen_at(x, y) { beyond } else { near };
    [
        left - more(spot.side.0 == -1, left - beyond, spot.y),
        top - more(spot.side.1 == -1, spot.x, top - beyond),
        right + more(spot.side.0 == 1, right + beyond, spot.y),
        bottom + more(spot.side.1 == 1, spot.x, bottom + beyond),
    ]
}

/// The mouse is on the resting orb or bar.
pub fn is_on(x: f64, y: f64) -> bool {
    ZONE.lock().ok().and_then(|zone| *zone).is_some_and(|[left, top, right, bottom]| x >= left && x <= right && y >= top && y <= bottom)
}

#[cfg(windows)]
pub use native::{carried, covered, grab, start, sync};

#[cfg(windows)]
mod native {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
    use std::sync::OnceLock;
    use std::time::{Duration, Instant};
    use tauri::{AppHandle, Emitter, Manager};
    use windows::core::w;
    use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, RECT, SIZE as PIXELS, WPARAM};
    use windows::Win32::Graphics::Dwm::DwmFlush;
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, ReleaseDC, SelectObject, AC_SRC_ALPHA, AC_SRC_OVER, BITMAPINFO, BITMAPINFOHEADER,
        BLENDFUNCTION, DIB_RGB_COLORS,
    };
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
    use windows::Win32::UI::WindowsAndMessaging::*;

    static APP: OnceLock<AppHandle> = OnceLock::new();
    static WINDOW: AtomicIsize = AtomicIsize::new(0);
    static CARRIED: AtomicBool = AtomicBool::new(false);
    /// The island is open in the orb's place.
    static COVERED: AtomicBool = AtomicBool::new(false);

    pub const SYNC: u32 = WM_APP + 1;
    const GRAB: u32 = WM_APP + 2;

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

    /// The mouse is dragging it, or it is on its way to its place.
    pub fn carried() -> bool {
        CARRIED.load(Ordering::SeqCst)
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
            if let Some(app) = APP.get() {
                // Files dragged onto the bar open the island, whose page shows where to drop them.
                let taken = ps_windows::accept_files(window.0 as isize, |drag| {
                    let takes = crate::airdrop::has_card(app);
                    match drag {
                        ps_windows::Drag::Enter(files) if takes => crate::dispatch_window_action(app, move |app| {
                            // First, so that a quick drop is not overtaken by it.
                            let _ = app.emit_to(crate::ISLAND_LABEL, "island:drag", files);
                            crate::open_island_window(app, true);
                        }),
                        // Let go of before the island was there.
                        ps_windows::Drag::Drop(files) => crate::dispatch_window_action(app, move |app| crate::open_island_card(app, serde_json::json!({ "do": "airdrop", "files": files }))),
                        _ => {}
                    }
                    takes
                });
                if let Err(error) = taken {
                    eprintln!("[island] files can't be dropped on the bar: {error}");
                }
            }
            // Out of the way of games, films and presentations, and never lost.
            SetTimer(window, 1, 1000, None);
            show(window);
            let mut message = MSG::default();
            while GetMessageW(&mut message, None, 0, 0).as_bool() {
                let _ = TranslateMessage(&message);
                DispatchMessageW(&message);
            }
        });
    }

    fn island() -> Option<IslandSettings> {
        Some(APP.get()?.state::<crate::AppState>().engine.settings().launcher.island.clone())
    }

    fn placement() -> Option<IslandPlacement> {
        Some(island()?.placement)
    }

    /// What show() put on the screen: the spot, and where that left the window.
    static SHOWN: std::sync::Mutex<Option<(Spot, RECT)>> = std::sync::Mutex::new(None);

    /// Where it should be right now; None when nothing should show.
    fn wanted(monitors: &[MonitorInfo]) -> Option<Spot> {
        let island = island()?;
        let spot = spot(&island.placement, monitors).map(|(_, spot)| spot).or_else(|| bar(&island, monitors))?;
        (!COVERED.load(Ordering::SeqCst) && !crate::hover::busy()).then_some(spot)
    }

    unsafe fn rect(window: HWND) -> RECT {
        let mut rect = RECT::default();
        let _ = GetWindowRect(window, &mut rect);
        rect
    }

    unsafe fn show(window: HWND) {
        if CARRIED.load(Ordering::SeqCst) {
            return;
        }
        let monitors = crate::monitors::enumerate();
        let spot = wanted(&monitors);
        if let Some(spot) = spot {
            draw(window, &grabbable(pixels(picture(spot.side), spot.unit), &spot), spot, 255);
        }
        let _ = ShowWindow(window, if spot.is_some() { SW_SHOWNOACTIVATE } else { SW_HIDE });
        set_zone(spot.map(|spot| hover_zone(&spot, &monitors)));
        if let Ok(mut shown) = SHOWN.lock() {
            *shown = spot.map(|spot| (spot, rect(window)));
        }
    }

    /// Once a second: puts right whatever a screen that came or went, another scale, or an
    /// opening and a closing that crossed left behind. Without the bar nothing opens the island.
    unsafe fn heal(window: HWND) {
        static HELD: AtomicBool = AtomicBool::new(false);
        let held = CARRIED.load(Ordering::SeqCst) && !pressed();
        // Let go of for a whole second, and still not at its place.
        if HELD.swap(held, Ordering::SeqCst) && held {
            CARRIED.store(false, Ordering::SeqCst);
            HELD.store(false, Ordering::SeqCst);
        }
        if CARRIED.load(Ordering::SeqCst) {
            return;
        }
        if COVERED.load(Ordering::SeqCst) && !crate::hover::island_is_open() {
            COVERED.store(false, Ordering::SeqCst);
        }
        let now = wanted(&crate::monitors::enumerate()).map(|spot| (spot, rect(window)));
        if SHOWN.lock().is_ok_and(|shown| *shown != now) {
            show(window);
        } else if now.is_some() {
            // Another window that is always on top may have been put over it.
            let _ = SetWindowPos(window, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        }
    }

    fn pixels(face: usize, unit: f64) -> Pixels {
        let faces = FACES.lock().unwrap_or_else(|broken| broken.into_inner());
        match faces[face].as_ref() {
            Some(face) => scaled(face, unit),
            // The bar waits for its picture: a ball there would look like another app.
            None if face > BACK => (1, 1, vec![0; 4]),
            None => scaled(&plain(), unit),
        }
    }

    /// Puts a picture in the window, centred on the spot.
    unsafe fn draw(window: HWND, (w, h, pixels): &Pixels, spot: Spot, alpha: u8) {
        let (w, h) = (*w, *h);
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

    /// The orb on its way between a ball under the mouse and its place at an edge.
    struct Flight {
        window: HWND,
        /// What is in the window: ball, tab, unit, how far one is the other, opacity.
        drawn: Option<(usize, usize, u64, u64, u8)>,
        size: (usize, usize),
    }

    impl Flight {
        /// `share`: 0 is `ball` with the picture `face`, 1 is `rest`.
        unsafe fn show(&mut self, face: usize, ball: Spot, rest: Spot, share: f64, alpha: u8) {
            let tab = picture(rest.side);
            let spot = Spot { x: ball.x + (rest.x - ball.x) * share, y: ball.y + (rest.y - ball.y) * share, ..ball };
            let looks = (face, if share > 0.0 { tab } else { face }, ball.unit.to_bits(), share.to_bits(), alpha);
            // Redrawn only when the picture changes; following the mouse is just a move.
            if self.drawn == Some(looks) {
                let at = corner(spot, self.size.0, self.size.1);
                let _ = SetWindowPos(self.window, None, at.x, at.y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
                return;
            }
            let picture = match share {
                s if s <= 0.0 => pixels(face, ball.unit),
                s if s >= 1.0 => pixels(tab, ball.unit),
                s => mixed(&pixels(face, ball.unit), &pixels(tab, ball.unit), s),
            };
            draw(self.window, &picture, spot, alpha);
            self.size = (picture.0, picture.1);
            if self.drawn.replace(looks).is_none() {
                let _ = ShowWindow(self.window, SW_SHOWNOACTIVATE);
            }
        }
    }

    /// Once per frame of the screen.
    unsafe fn frame() {
        if DwmFlush().is_err() {
            std::thread::sleep(Duration::from_millis(8));
        }
    }

    /// Follows the mouse until the button is let go. `from`: how far from the orb's centre it was
    /// taken; None when it comes off the island, and is only now appearing.
    unsafe fn carry(window: HWND, from: Option<(f64, f64)>) {
        let monitors = crate::monitors::enumerate();
        let Some(saved) = placement() else { return };
        let free = saved.orb_free;
        let start = cursor();
        let (dx, dy) = from.unwrap_or_default();
        // Taken at the end of a bar, the ball it turns into still comes under the mouse.
        let ball_at = |(x, y): (f64, f64), unit: f64, share: f64| {
            let held = |d: f64| d.clamp(-SIZE * 0.35 * unit, SIZE * 0.35 * unit) * (1.0 - share) + d * share;
            Spot { x: x - held(dx), y: y - held(dy), unit, side: (0, 0) }
        };
        let began = Instant::now();
        let mut moved = from.is_none();
        let mut flight = Flight { window, drawn: None, size: (1, 1) };
        // How far the ball has become the tab, and that tab. An attached orb starts as one.
        let mut tab = spot(&saved, &monitors).map(|(_, spot)| spot).filter(|spot| from.is_some() && spot.side != (0, 0));
        let mut share = if tab.is_some() { 1.0 } else { 0.0 };
        let mut last = Instant::now();
        while pressed() {
            // Windows calls a thread that stops reading its messages "not responding".
            let mut message = MSG::default();
            while PeekMessageW(&mut message, None, 0, 0, PM_REMOVE).as_bool() {
                DispatchMessageW(&message);
            }
            let (x, y) = cursor();
            let Some(monitor) = monitor_at(&monitors, x, y) else { break };
            let area = area(monitor);
            if !moved && (x - start.0).hypot(y - start.1) > 5.0 * area.unit {
                moved = true;
                CARRIED.store(true, Ordering::SeqCst);
            }
            if moved {
                let ball = ball_at((x, y), area.unit, smooth(share));
                let edge = attach(&area, ball.x, ball.y);
                let near = !free && (ball.x - area.x).min(area.x + area.w - ball.x).min(ball.y - area.y).min(area.y + area.h - ball.y) < PULL * area.unit;
                let back = near && is_notch(monitor, &edge);
                if near && !back {
                    tab = Some(edge);
                }
                let step = last.elapsed().as_secs_f64() / 0.13;
                share = (share + if near && !back { step } else { -step }).clamp(0.0, 1.0);
                last = Instant::now();
                let alpha = if from.is_some() { 255 } else { (began.elapsed().as_millis() * 255 / 110).min(255) as u8 };
                flight.show(if back { BACK } else { HELD }, ball, tab.unwrap_or(ball), smooth(share), alpha);
            }
            frame();
        }
        let Some(app) = APP.get() else { return };
        if !moved {
            return crate::dispatch_window_action(app, |app| crate::open_island_window(app, false));
        }
        let (x, y) = cursor();
        let Some(monitor) = monitor_at(&monitors, x, y) else { return };
        let area = area(monitor);
        let held = ball_at((x, y), area.unit, smooth(share));
        let rest = settle(&area, held.x, held.y, free);
        // From wherever it is now, a ball or already a tab, into its place.
        let begin = smooth(share);
        let now = tab.map_or(held, |tab| Spot { x: held.x + (tab.x - held.x) * begin, y: held.y + (tab.y - held.y) * begin, ..held });
        let glide = Instant::now();
        loop {
            let left = 1.0 - (glide.elapsed().as_secs_f64() / 0.28).min(1.0);
            let way = 1.0 - left * left * left;
            let at = Spot { x: now.x + (rest.x - now.x) * way, y: now.y + (rest.y - now.y) * way, ..rest };
            // A ball for most of the way; it turns into the tab as it arrives.
            let turned = if way >= 1.0 { 1.0 } else { begin.max(smooth(((way - 0.6) / 0.4).max(0.0))) };
            flight.show(HELD, at, at, turned, 255);
            if left <= 0.0 {
                break;
            }
            frame();
        }
        if is_notch(monitor, &rest) {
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
        let place = place_at(monitor, rest.x, rest.y);
        crate::dispatch_window_action(app, move |app| {
            crate::change_placement(app, |placement| placement.orb = Some(place));
            // Not before it is saved, or the orb would jump back for a moment.
            CARRIED.store(false, Ordering::SeqCst);
            sync();
        });
    }

    fn smooth(share: f64) -> f64 {
        share * share * (3.0 - 2.0 * share)
    }

    unsafe fn menu(window: HWND) {
        let Ok(menu) = CreatePopupMenu() else { return };
        let _ = AppendMenuW(menu, MF_STRING, 1, w!("Open"));
        let at_top = placement().is_some_and(|placement| placement.orb.is_none());
        let _ = AppendMenuW(menu, MF_STRING, 2, if at_top { w!("Hide this bar") } else { w!("Put back at the top") });
        let _ = AppendMenuW(menu, MF_STRING, 3, w!("Appearance"));
        let (x, y) = cursor();
        // Without this a click elsewhere wouldn't close the menu.
        let _ = SetForegroundWindow(window);
        let picked = TrackPopupMenu(menu, TPM_RETURNCMD | TPM_NONOTIFY, x as i32, y as i32, 0, window, None).0;
        let _ = DestroyMenu(menu);
        let Some(app) = APP.get() else { return };
        match picked {
            1 => crate::dispatch_window_action(app, |app| crate::open_island_window(app, false)),
            2 if at_top => crate::dispatch_window_action(app, |app| {
                crate::change_island(app, |island| island.show_bar = false);
                sync();
            }),
            2 => crate::dispatch_window_action(app, |app| {
                crate::change_placement(app, |placement| (placement.orb, placement.orb_free) = (None, false));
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
            WM_TIMER => heal(window),
            GRAB => carry(window, None),
            WM_LBUTTONDOWN => {
                let rect = rect(window);
                let (x, y) = cursor();
                carry(window, Some((x - f64::from(rect.left + rect.right) / 2.0, y - f64::from(rect.top + rect.bottom) / 2.0)));
            }
            WM_RBUTTONUP => menu(window),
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
    fn attached_goes_to_the_nearest_edge_or_corner_and_free_stays() {
        let at = |x, y| attach(&AREA, x, y);
        assert_eq!(at(20.0, 890.0), Spot { x: 11.0, y: 901.0, unit: 1.0, side: (-1, 1) }, "bottom left corner");
        assert_eq!(at(1300.0, 400.0), Spot { x: 1532.5, y: 400.0, unit: 1.0, side: (1, 0) }, "right edge, from far away");
        assert_eq!(at(700.0, 300.0), Spot { x: 700.0, y: 3.5, unit: 1.0, side: (0, -1) });
        assert_eq!(at(-900.0, 9000.0).side, (-1, 1), "never off the screen");
        for (x, y) in [(3.0, 95.0), (60.0, 300.0), (1530.0, 890.0), (800.0, 900.0), (89.0, 12.0)] {
            let once = at(x, y);
            assert_eq!(attach(&AREA, once.x, once.y), once, "a saved place means the same again");
            assert_eq!(edge(once.side), Some(NAMES[picture(once.side)]));
        }
        assert_eq!(ball(&AREA, 700.0, 40.0), Spot { x: 700.0, y: 40.0, unit: 1.0, side: (0, 0) }, "no pull at all");
        assert_eq!((picture((1, 1)), edge((-1, -1)), edge((0, 0))), (10, Some("top_left"), None));
    }

    #[test]
    fn the_bar_marks_the_island_at_the_top_until_it_is_an_orb_or_switched_off() {
        let monitor = |id: &str, x: i32, primary: bool| MonitorInfo { id: id.into(), primary, scale_factor: 1.0, x, y: 0, width: 1536, height: 960, work_x: x, work_y: 0, work_width: 1536, work_height: 912, name: String::new() };
        let monitors = [monitor("a", 0, true), monitor("b", 1536, false)];
        let mut island = IslandSettings::default();
        let unit = area(&monitors[0]).unit;
        assert_eq!(bar(&island, &monitors), Some(Spot { x: 768.0, y: size((0, -1)).1 / 2.0 * unit - 1.0, unit, side: (0, -1) }));
        island.placement.monitor = Some("b".into());
        assert_eq!(bar(&island, &monitors).unwrap().x, 1536.0 + 768.0);
        island.placement.anchor = IslandAnchor::TopRight;
        assert!(bar(&island, &monitors).unwrap().x < 3072.0 - 70.0);
        island.show_bar = false;
        assert_eq!(bar(&island, &monitors), None);
        island.show_bar = true;
        island.placement.orb = Some(OrbPlace { monitor: None, x: 0.5, y: 0.5 });
        assert_eq!(bar(&island, &monitors), None);
    }

    #[test]
    fn a_card_opens_towards_the_room_and_stays_on_the_screen() {
        for (x, y, free, side) in [
            (40.0, 40.0, true, "down_left"), (768.0, 40.0, true, "down_center"), (1496.0, 40.0, true, "down_right"),
            (40.0, 872.0, true, "bottom_left"), (768.0, 872.0, true, "bottom_center"), (1496.0, 872.0, true, "bottom_right"),
            (700.0, 400.0, true, "down_center"), (1496.0, 300.0, true, "down_right"),
            (0.0, 0.0, false, "down_left"), (310.0, 0.0, false, "down_center"), (1530.0, 0.0, false, "down_right"),
            (0.0, 910.0, false, "bottom_left"), (120.0, 910.0, false, "bottom_left"), (768.0, 910.0, false, "bottom_center"), (1530.0, 910.0, false, "bottom_right"),
            (0.0, 456.0, false, "center_left"), (0.0, 120.0, false, "down_left"), (1530.0, 456.0, false, "center_right"), (1530.0, 800.0, false, "bottom_right"),
        ] {
            let spot = settle(&AREA, x, y, free);
            let (left, top, got) = open_from(&spot, &AREA, 550.0, 460.0);
            assert_eq!(got, side, "{x},{y}");
            assert!(left >= -1.0 && top >= -1.0 && left + 550.0 <= AREA.w + 1.0 && top + 460.0 <= AREA.h + 1.0, "{x},{y}: {left},{top}");
            // The orb is inside the card, so one grows out of the other.
            let (w, h) = size(spot.side);
            assert!(left <= spot.x - w / 2.0 && spot.x + w / 2.0 <= left + 550.0 && top <= spot.y - h / 2.0 && spot.y + h / 2.0 <= top + 460.0, "{x},{y}");
            // An attached card touches its edges.
            assert!(spot.side.0 != -1 || left == -1.0);
            assert!(spot.side.0 != 1 || left + 550.0 == AREA.w + 1.0);
            assert!(spot.side.1 != 1 || top + 460.0 == AREA.h + 1.0);
        }
    }

    #[test]
    fn one_picture_turns_into_another() {
        let (big, small) = ((4, 2, vec![200u8; 32]), (2, 2, vec![100u8; 16]));
        assert_eq!(mixed(&big, &small, 0.0), big);
        let (w, h, half) = mixed(&big, &small, 0.5);
        assert_eq!((w, h, half[0], half[4]), (4, 2, 100, 150));
    }

    #[test]
    fn a_bar_opens_from_a_little_beside_it_too() {
        let right = Spot { x: 995.5, y: 500.0, unit: 1.0, side: (1, 0) };
        let [left, top, _, bottom] = zone(&right);
        assert!(left < 990.0 && top < 430.0 && bottom > 570.0, "wider than the 9 x 104 bar");
        set_zone(Some(zone(&right)));
        assert!(is_on(999.0, 500.0) && !is_on(970.0, 500.0));
        // An empty 89 x 184 picture around it: what opens it can also be grabbed, and nothing more.
        let (w, _, pixels) = grabbable((89, 184, vec![0; 89 * 184 * 4]), &right);
        let alpha = |x: f64, y: f64| pixels[(((y - (500.0 - 92.0)) as usize) * w + (x - (995.5 - 44.5)) as usize) * 4 + 3];
        assert_eq!((alpha(988.0, 500.0), alpha(998.0, 435.0), alpha(975.0, 500.0), alpha(998.0, 415.0)), (1, 1, 0, 0));
        set_zone(None);
        assert!(!is_on(999.0, 500.0));
    }

    /// Between two screens the mouse slid past a bar, onto the next screen.
    #[test]
    fn hovering_forgives_a_little_and_more_where_the_next_screen_begins() {
        let monitor = |x: i32| MonitorInfo { id: String::new(), primary: x == 0, scale_factor: 1.0, x, y: 0, width: 1000, height: 1000, work_x: x, work_y: 0, work_width: 1000, work_height: 1000, name: String::new() };
        let right = Spot { x: 995.5, y: 500.0, unit: 1.0, side: (1, 0) };
        let [left, _, alone, _] = hover_zone(&right, &[monitor(0)]);
        assert!(left < zone(&right)[0] && alone < 1012.0);
        let [same, _, shared, _] = hover_zone(&right, &[monitor(0), monitor(1000)]);
        assert!(same == left && shared > 1025.0);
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
