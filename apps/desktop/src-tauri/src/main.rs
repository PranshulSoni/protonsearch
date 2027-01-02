//! Swoop v2 Tauri shell. OWNER: L0 (lead).
//!
//! Wires the Rust engine to the WebView UI, owns window/hotkey/tray lifecycle
//! and executes structured actions. No shell string interpolation and no
//! network access live here.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod account;
mod airdrop;
mod cli;
mod connect;
mod mcp;
mod updater;
mod plugin_log;
mod plugin_net;
mod plugin_program;
mod plugin_rules;
mod plugin_store;
mod shot;
mod plugins;
#[cfg(feature = "developer")]
mod developer;
mod edge_ui;
#[cfg(any(test, feature = "developer"))]
mod review;
mod themes;
mod hover;
mod image;
mod orb;
mod winkey;
mod web;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

mod monitors;
mod swoop_ai;

use ps_agent::{AgentEvent, PiAgentClient, PiAgentConfig};
use ps_core::{Engine, EngineConfig};
use ps_ipc::{
    ActionSpec, ActivityItem, ActivityQuery, AgentApprovalResponse, AgentRunRequest,
    AgentState, AgentStatus, EngineStatus, IndexCommand, LauncherMode, MonitorInfo, NativeCommand,
    OnboardingInput, OnboardingState, OpenOutcome, SearchRequest, SearchResponse, Settings, SettingsPatch,
};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, WebviewWindow, WebviewWindowBuilder,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

const LAUNCHER_LABEL: &str = "launcher";
const ISLAND_LABEL: &str = "island";
const ISLAND_DEFAULT_WIDTH: f64 = 520.0;
const ISLAND_DEFAULT_HEIGHT: f64 = 66.0;
/// The tallest the island gets (MAX_ISLAND_HEIGHT in islandDims.ts). Its window always has room for it.
const ISLAND_MAX_HEIGHT: f64 = 460.0;
/// Transparent room around the island surface so the V9 layered shadow is not
/// clipped by native window edges (design G0-B gap: L0).
const ISLAND_SHADOW_PAD: f64 = 112.0;

/// Performance instrumentation is opt-in (zero cost when unset). Used by the
/// benchmark harness to split Win32-visible, first-pixel and paint timings.
static PERF_INVOKE_EPOCH_MS: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(0);
/// Cancels a pending island safety-hide when the island is re-summoned.
static ISLAND_GENERATION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn perf_hooks_enabled() -> bool {
    std::env::var("SWOOP_PERF_HOOKS")
        .map(|value| value == "1")
        .unwrap_or(false)
}

fn epoch_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn perf_log_app(app: &AppHandle, label: &str, epoch: i64) {
    if !perf_hooks_enabled() {
        return;
    }
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let path = state.data_dir.join("perf-marks.jsonl");
    if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        use std::io::Write;
        let _ = writeln!(
            file,
            r#"{{"label":"{label}","epochMs":{epoch},"writtenAt":{}}}"#,
            epoch_ms()
        );
    }
}

/// Perf-hook-only watchdog: posts a no-op to the UI thread every 10 ms and writes a
/// `ui-stall-<ms>ms` mark (>= 30 ms) so blocking commands show up in perf-marks.jsonl.
fn start_ui_stall_probe(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let pending = Arc::new(std::sync::atomic::AtomicBool::new(false));
        loop {
            std::thread::sleep(std::time::Duration::from_millis(10));
            if pending.load(std::sync::atomic::Ordering::SeqCst) {
                continue;
            }
            pending.store(true, std::sync::atomic::Ordering::SeqCst);
            let sent = std::time::Instant::now();
            let (flag, handle) = (pending.clone(), app.clone());
            if app
                .run_on_main_thread(move || {
                    let ms = sent.elapsed().as_millis() as i64;
                    flag.store(false, std::sync::atomic::Ordering::SeqCst);
                    if ms >= 30 {
                        perf_log_app(&handle, &format!("ui-stall-{ms}ms"), epoch_ms());
                    }
                })
                .is_err()
            {
                break;
            }
        }
    });
}

#[tauri::command]
fn perf_mark(app: AppHandle, label: String, epoch_ms: i64) -> Result<(), String> {
    perf_log_app(&app, &label, epoch_ms);
    Ok(())
}
/// Incremented on every summon/dismiss; a pending safety-hide only runs when the
/// generation is unchanged (design: re-summon must never be hidden mid-open).
static LAUNCHER_GENERATION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
const MAIN_LABEL: &str = "main";
const LAUNCHER_CARD_WIDTH: f64 = 820.0;
const LAUNCHER_PREVIEW_CARD_WIDTH: f64 = 1180.0;
const LAUNCHER_DEFAULT_HEIGHT: f64 = 520.0;
/// Transparent breathing room around the launcher card so the CSS shadow is
/// never clipped by the native window edge. 28 logical px on every side.
const LAUNCHER_SHADOW_PAD: f64 = 28.0;
fn launcher_window_width(preview: bool) -> f64 {
    (if preview {
        LAUNCHER_PREVIEW_CARD_WIDTH
    } else {
        LAUNCHER_CARD_WIDTH
    }) + LAUNCHER_SHADOW_PAD * 2.0
}
fn launcher_window_height(content_height: f64) -> f64 {
    content_height + LAUNCHER_SHADOW_PAD * 2.0
}

struct AppState {
    engine: Arc<Engine>,
    data_dir: PathBuf,
    /// Optional Python agent sidecar. Created only when a workflow is started;
    /// never touched by search, startup or settings.
    /// Pi CLI agent (default runtime). Spawned only when a workflow starts.
    /// One Pi client per running agent (each run is its own Pi process).
    pi_agent: Mutex<Vec<PiAgentClient>>,
    /// Persisted runtime-agnostic agent task history/state (Agents card).
    agent_tasks: Arc<ps_agent::AgentTaskService>,
    /// Native Windows real-time computer-use harness (OpenSky built-in plugin).
    opensky: Arc<ps_opensky::OpenSkyService>,
    /// Programs that plugins run (plugin_program.rs).
    programs: Arc<plugin_program::Programs>,
}

/// How much to shrink the UI so it fits a small screen: 1.0 on a work area of at least
/// 1536 x 864 logical pixels, down to 0.85 below that. Never enlarges: Windows' display
/// scaling already sizes the UI for big and high-DPI screens.
fn ui_scale(logical_width: f64, logical_height: f64) -> f64 {
    (logical_width / 1536.0).min(logical_height / 864.0).clamp(0.85, 1.0)
}

/// The UI scale for the monitor a window is on (1.0 if unknown).
fn window_ui_scale(win: &WebviewWindow) -> f64 {
    match win.current_monitor() {
        Ok(Some(m)) => {
            let area = m.work_area();
            ui_scale(area.size.width as f64 / m.scale_factor(), area.size.height as f64 / m.scale_factor())
        }
        _ => 1.0,
    }
}

/// Position the frameless launcher near the top-center of the monitor under the
/// cursor (multi-monitor correctness), clamped into that monitor's work area.
fn place_launcher(app: &AppHandle, win: &WebviewWindow, width: f64, height: f64) {
    let cursor = app
        .cursor_position()
        .unwrap_or(tauri::PhysicalPosition::new(0.0, 0.0));
    let monitor = app
        .monitor_from_point(cursor.x, cursor.y)
        .ok()
        .flatten()
        .or_else(|| win.current_monitor().ok().flatten());
    let (mx, my, mw, mh, scale) = match monitor {
        Some(m) => {
            let pos = m.position();
            let size = m.size();
            (
                pos.x as f64,
                pos.y as f64,
                size.width as f64,
                size.height as f64,
                m.scale_factor(),
            )
        }
        None => (0.0, 0.0, 1920.0, 1080.0, 1.0),
    };
    let pw = width * scale;
    let ph = height * scale;
    let x = mx + ((mw - pw) / 2.0).max(12.0);
    let desired_y = my + (mh * 0.16).min(260.0 * scale).max(24.0);
    let y = desired_y.min(my + mh - ph - 12.0).max(my + 8.0);
    let _ = win.set_position(PhysicalPosition::new(x as i32, y as i32));
}

fn show_launcher_window(app: &AppHandle) {
    let win = match ensure_launcher_window(app) {
        Ok(win) => win,
        Err(err) => {
            eprintln!("[window] failed to create launcher: {err}");
            return;
        }
    };
    // Cancel any pending dismissal from a previous close animation.
    LAUNCHER_GENERATION.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let scale = win.scale_factor().unwrap_or(1.0);
    let size = win
        .inner_size()
        .map(|s| (s.width as f64 / scale, s.height as f64 / scale))
        .unwrap_or((
            launcher_window_width(false),
            launcher_window_height(LAUNCHER_DEFAULT_HEIGHT),
        ));
    place_launcher(app, &win, size.0, size.1);
    let _ = win.show();
    // Mark the Win32-visible instant before focus/placement bookkeeping so the
    // benchmark harness can measure hotkey->first-pixel honestly.
    let invoke = PERF_INVOKE_EPOCH_MS.load(std::sync::atomic::Ordering::SeqCst);
    if perf_hooks_enabled() {
        perf_log_app(app, "launcher-window-shown", epoch_ms());
        let _ = win.emit(
            "perf:show",
            serde_json::json!({ "mode": "launcher", "invokeEpochMs": invoke }),
        );
    }
    focus_window(&win);
    let _ = win.emit("launcher:summoned", ());
}

/// Ask the launcher to play its exit animation; the frontend calls
/// hide_launcher once the animation finished (0 ms in reduced motion).
fn dismiss_launcher(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(LAUNCHER_LABEL) {
        let generation = LAUNCHER_GENERATION.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
        let _ = win.emit("launcher:dismiss", ());
        // Safety net: if the renderer is wedged the window must still disappear,
        // but never hide a launcher that was re-summoned in the meantime.
        let handle = win.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(400));
            if LAUNCHER_GENERATION.load(std::sync::atomic::Ordering::SeqCst) == generation {
                let _ = handle.hide();
                let _ = handle.emit("launcher:hidden", ());
            }
        });
    }
}
fn hide_launcher_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(LAUNCHER_LABEL) {
        let _ = win.hide();
        let _ = win.emit("launcher:hidden", ());
    }
}

fn toggle_launcher(app: &AppHandle) {
    let Ok(win) = ensure_launcher_window(app) else {
        return;
    };
    let visible = win.is_visible().unwrap_or(false);
    let focused = win.is_focused().unwrap_or(false);
    if visible && focused {
        // Let the UI play its exit animation before the window disappears.
        dismiss_launcher(app);
    } else {
        show_launcher_window(app);
    }
}

/// Where the island goes, for a surface of this size. Its window never changes size with the
/// card: resizing a WebView draws everything again, which stuttered every opening. What the
/// surface doesn't need is cut out of the window instead, so clicks there reach the app below.
/// Returns the largest surface this screen has room for.
fn place_island(app: &AppHandle, win: &WebviewWindow, width: f64, height: f64) -> [f64; 2] {
    let settings = app.state::<AppState>().engine.settings();
    let placement = settings.launcher.island.placement.clone();
    let monitors = monitors::enumerate();
    let orb = orb::spot(&placement, &monitors);
    let monitor = orb.map(|(monitor, _)| monitor).or_else(|| monitors.iter().find(|m| placement.monitor.as_deref() == Some(m.id.as_str())))
        .or_else(|| monitors.iter().find(|m| m.primary))
        .or_else(|| monitors.first());
    let (mx, my, mw, mh, scale) = match monitor {
        Some(m) => (
            m.work_x as f64,
            m.work_y as f64,
            m.work_width as f64,
            m.work_height as f64,
            m.scale_factor,
        ),
        None => {
            let cursor = app.cursor_position().unwrap_or(PhysicalPosition::new(0.0, 0.0));
            (
                0.0,
                0.0,
                cursor.x.max(1920.0),
                (cursor.y + 1080.0).max(1080.0),
                1.0,
            )
        }
    };
    let pad = ISLAND_SHADOW_PAD;
    // The page is zoomed to the monitor's UI scale (same apparent size on every screen);
    // width/height and the clamps below are page pixels, the window is zoom times larger.
    let zoom = ui_scale(mw / scale, mh / scale);
    let _ = win.set_zoom(zoom);
    // The surface keeps its V9 size; the native window adds transparent padding
    // around it so the shadow renders instead of being cut at the window edge.
    // Clamp the surface into the monitor so an oversized card cannot escape.
    let max_surface_w = (mw / scale / zoom - 16.0).max(240.0);
    let max_surface_h = (mh / scale / zoom - 16.0).max(40.0);
    let surface_w = width.clamp(240.0, max_surface_w);
    let surface_h = height.clamp(40.0, max_surface_h);
    // A card the user made larger may need more.
    let room_h = ISLAND_MAX_HEIGHT.max(height).clamp(40.0, max_surface_h);
    let pw = surface_w * zoom * scale;
    let ph = room_h * zoom * scale;
    let (fx, fy) = match placement.anchor {
        ps_ipc::IslandAnchor::TopLeft => (0.0, 0.0),
        ps_ipc::IslandAnchor::TopCenter => (0.5, 0.0),
        ps_ipc::IslandAnchor::TopRight => (1.0, 0.0),
        ps_ipc::IslandAnchor::CenterLeft => (0.0, 0.5),
        ps_ipc::IslandAnchor::Center => (0.5, 0.5),
        ps_ipc::IslandAnchor::CenterRight => (1.0, 0.5),
        ps_ipc::IslandAnchor::BottomLeft => (0.0, 1.0),
        ps_ipc::IslandAnchor::BottomCenter => (0.5, 1.0),
        ps_ipc::IslandAnchor::BottomRight => (1.0, 1.0),
    };
    let off_x = placement.offset_x as f64 * scale;
    let off_y = placement.offset_y as f64 * scale;
    let mut surface_x = mx + ((mw - pw) * fx) + off_x;
    let mut surface_y = my + ((mh - ph) * fy) + off_y;
    // Always keep the surface reachable: with keepInWorkArea the taskbar is
    // excluded; without it the monitor bounds still apply (never unreachable).
    // A top anchor is attached to the screen edge: no gap above it, and room beside it
    // for the shoulders that curve into the edge (.island-skin in island.css).
    let attached = orb.is_none() && matches!(
        placement.anchor,
        ps_ipc::IslandAnchor::TopLeft | ps_ipc::IslandAnchor::TopCenter | ps_ipc::IslandAnchor::TopRight
    );
    let margin = if attached {
        // As wide as --s in island.css.
        26.0 * zoom * scale
    } else if placement.keep_in_work_area {
        8.0
    } else {
        0.0
    };
    let min_x = mx + margin;
    let max_x = (mx + mw - pw - margin).max(min_x);
    let min_y = my + margin;
    let max_y = (my + mh - ph - margin).max(min_y);
    surface_x = surface_x.clamp(min_x, max_x);
    // One physical pixel past the edge, so a fractional scale never leaves a hairline gap.
    surface_y = if attached { my - 1.0 } else { surface_y.clamp(min_y, max_y) };
    // From the orb the card opens right where the orb is.
    let mut fy = fy;
    if let Some((monitor, spot)) = orb {
        let (x, y, side) = orb::open_from(&spot, &orb::area(monitor), pw, ph);
        // An attached one is a pixel past the edge.
        (surface_x, surface_y) = (x.clamp(mx - 1.0, (mx + mw - pw + 1.0).max(mx)), y.clamp(my - 1.0, (my + mh - ph + 1.0).max(my)));
        fy = if side.starts_with("bottom") { 1.0 } else if side.starts_with("center") { 0.5 } else { 0.0 };
    }
    let shown_h = surface_h * zoom * scale;
    // The page keeps the surface at its anchor's edge of the room.
    let above = (ph - shown_h) * fy;
    hover::placed(hover::Surface { x: surface_x, y: surface_y + above, width: pw, height: shown_h, attached, scale: zoom * scale });
    let pad_px = pad * zoom * scale;
    let window_w = (surface_w + pad * 2.0) * zoom;
    let window_h = (room_h + pad * 2.0) * zoom;
    let size = LogicalSize::new(window_w, window_h).to_physical::<u32>(scale);
    // Moved first: arriving on a screen with another scale makes Windows resize it.
    let position = PhysicalPosition::new((surface_x - pad_px).floor() as i32, (surface_y - pad_px).floor() as i32);
    if win.outer_position().ok() != Some(position) {
        let _ = win.set_position(position);
    }
    if win.inner_size().ok() != Some(size) {
        let _ = win.set_size(size);
    }
    #[cfg(windows)]
    if let Ok(hwnd) = win.hwnd() {
        use windows::Win32::{Foundation::HWND, Graphics::Gdi::{CreateRectRgn, SetWindowRgn}};
        // The shadow and the shoulders beside the surface reach this far.
        let edge = pad_px - 40.0 * zoom * scale;
        let (top, bottom) = ((above + edge).floor() as i32, (above + shown_h + pad_px * 2.0 - edge).ceil() as i32);
        // Windows owns the region afterwards.
        unsafe { SetWindowRgn(HWND(hwnd.0 as _), CreateRectRgn(edge as i32, top, size.width as i32 - edge as i32, bottom), false) };
    }
    [max_surface_w, max_surface_h]
}

/// Saves where the island lives and moves it there.
fn change_placement(app: &AppHandle, change: impl FnOnce(&mut ps_ipc::IslandPlacement)) {
    change_island(app, |island| change(&mut island.placement));
}

fn change_island(app: &AppHandle, change: impl FnOnce(&mut ps_ipc::IslandSettings)) {
    let state = app.state::<AppState>();
    let mut launcher = state.engine.settings().launcher.clone();
    change(&mut launcher.island);
    match state.engine.update_settings(SettingsPatch { launcher: Some(launcher), ..Default::default() }) {
        Ok(settings) => {
            let _ = app.emit("settings:changed", settings);
        }
        Err(err) => eprintln!("[island] its place could not be saved: {err}"),
    }
    if let Some(win) = app.get_webview_window(ISLAND_LABEL) {
        place_island(app, &win, island_width(&win), ISLAND_MAX_HEIGHT);
    }
}

/// The side a card opens to from the orb, and the edge it is attached to, as the page names them;
/// None for the notch.
fn orb_side(app: &AppHandle, win: &WebviewWindow) -> Option<(&'static str, Option<&'static str>)> {
    let placement = app.state::<AppState>().engine.settings().launcher.island.placement.clone();
    let monitors = monitors::enumerate();
    let (monitor, spot) = orb::spot(&placement, &monitors)?;
    let area = orb::area(monitor);
    let most_w = (area.w / area.unit - 16.0).max(240.0);
    let most_h = (area.h / area.unit - 16.0).max(40.0);
    let (_, _, side) = orb::open_from(&spot, &area, island_width(win).min(most_w) * area.unit, ISLAND_MAX_HEIGHT.min(most_h) * area.unit);
    Some((side, orb::edge(spot.side)))
}

/// The width of the island's surface, in page pixels.
fn island_width(win: &WebviewWindow) -> f64 {
    win.inner_size()
        .map_or(ISLAND_DEFAULT_WIDTH, |size| size.width as f64 / win.scale_factor().unwrap_or(1.0) / window_ui_scale(win) - ISLAND_SHADOW_PAD * 2.0)
        .max(240.0)
}

fn show_appearance(app: &AppHandle) {
    show_main_window(app);
    let _ = app.emit("pai:navigate", "appearance");
}

fn hide_island_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(ISLAND_LABEL) {
        hide_island_native(&win);
        let _ = win.emit("island:hidden", ());
    }
}

fn show_island_window(app: &AppHandle) {
    open_island_window(app, false);
}

/// Shown past tao, which always activates: its own hide() then sees nothing to do, so the
/// island is hidden with hide_island_native.
fn show_without_focus(win: &WebviewWindow) {
    #[cfg(windows)]
    if let Ok(hwnd) = win.hwnd() {
        use windows::Win32::{Foundation::HWND, UI::WindowsAndMessaging::{ShowWindowAsync, SW_SHOWNOACTIVATE}};
        let _ = unsafe { ShowWindowAsync(HWND(hwnd.0 as _), SW_SHOWNOACTIVATE) };
    }
}

fn hide_island_native(win: &WebviewWindow) {
    orb::covered(false);
    let _ = win.hide();
    #[cfg(windows)]
    if let Ok(hwnd) = win.hwnd() {
        use windows::Win32::{Foundation::HWND, UI::WindowsAndMessaging::{ShowWindowAsync, SW_HIDE}};
        let _ = unsafe { ShowWindowAsync(HWND(hwnd.0 as _), SW_HIDE) };
    }
}

/// `peek`: the mouse opened it. It takes no focus and closes when the mouse leaves; a click
/// inside makes it an ordinary open island.
fn open_island_window(app: &AppHandle, peek: bool) {
    let win = match ensure_island_window(app) {
        Ok(win) => win,
        Err(err) => {
            eprintln!("[window] failed to create island: {err}");
            return;
        }
    };
    // Two ways of noticing the mouse, the bar and the edge around it: the first one opens it.
    if peek && win.is_visible().unwrap_or(false) {
        return;
    }
    ISLAND_GENERATION.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    hide_launcher_window(app);
    // At its full size; the page says how much of it the card needs as it opens.
    let most = place_island(app, &win, island_width(&win), ISLAND_MAX_HEIGHT);
    let side = orb_side(app, &win);
    // WebView2 rounds its page up to a pixel or two more than the window, which would put what the
    // page keeps at the right or bottom that much too far: it lays itself out on the real size.
    let unit = win.scale_factor().unwrap_or(1.0) * window_ui_scale(&win);
    let room = win.inner_size().ok().map(|size| [f64::from(size.width) / unit, f64::from(size.height) / unit]);
    set_island_asleep(&win, false);
    // Before anything that waits for Windows: taking the keyboard alone takes 30 ms.
    let _ = win.emit("island:shown", serde_json::json!({ "peek": peek, "side": side.map(|s| s.0), "edge": side.and_then(|s| s.1), "room": room, "most": most }));
    if peek {
        hover::begin_peek();
        show_without_focus(&win);
    } else {
        hover::end_peek();
        let _ = win.show();
    }
    // Mark the Win32-visible instant before focus bookkeeping.
    let invoke = PERF_INVOKE_EPOCH_MS.load(std::sync::atomic::Ordering::SeqCst);
    if perf_hooks_enabled() {
        perf_log_app(app, "island-window-shown", epoch_ms());
        let _ = win.emit(
            "perf:show",
            serde_json::json!({ "mode": "island", "invokeEpochMs": invoke }),
        );
    }
    if !peek {
        focus_window(&win);
    }
    // The page starts as the same orb or bar, and needs a moment for its first frame.
    std::thread::spawn(|| {
        std::thread::sleep(std::time::Duration::from_millis(70));
        // Closed again already: hiding the bar now would leave nothing to open it with.
        if hover::island_is_open() {
            orb::covered(true);
        }
    });
}

fn toggle_island(app: &AppHandle) {
    let Ok(win) = ensure_island_window(app) else {
        return;
    };
    let visible = win.is_visible().unwrap_or(false);
    let focused = win.is_focused().unwrap_or(false);
    if visible && focused {
        dismiss_island(&win);
    } else {
        show_island_window(app);
    }
}

/// Ask the island to play its exit animation; the frontend then calls hide_island.
/// Safety net: if the renderer is wedged the window must still disappear, but
/// never hide an island that was re-summoned in the meantime.
fn dismiss_island(win: &WebviewWindow) {
    let _ = win.emit("island:dismiss", ());
    let generation = ISLAND_GENERATION.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
    let handle = win.clone();
    std::thread::spawn(move || {
        // Longer than its slowest animation.
        std::thread::sleep(std::time::Duration::from_millis(1000));
        if ISLAND_GENERATION.load(std::sync::atomic::Ordering::SeqCst) == generation {
            hide_island_native(&handle);
            let _ = handle.emit("island:hidden", ());
        }
    });
}

/// Bring a window to the front and put keyboard focus inside its webview.
/// WebView2 does not take focus from the window's own WM_SETFOCUS until it has
/// been clicked once, so a freshly started app showed its search box but ignored
/// typing and never reported losing focus. Focusing wry's container child hands
/// real Win32 focus to the webview.
fn focus_window(win: &WebviewWindow) {
    let _ = win.set_focus();
    #[cfg(windows)]
    if let Ok(hwnd) = win.hwnd() {
        let raw = hwnd.0 as isize;
        let _ = win.run_on_main_thread(move || unsafe {
            use windows::Win32::Foundation::HWND;
            use windows::Win32::UI::Input::KeyboardAndMouse::{GetFocus, SetFocus};
            use windows::Win32::UI::WindowsAndMessaging::{GetWindow, GW_CHILD};
            let top = HWND(raw as _);
            // Only when focus is stuck on the frame: re-focusing a webview that
            // already has it would bounce focus and read as a focus loss.
            if GetFocus() == top {
                if let Ok(child) = GetWindow(top, GW_CHILD) {
                    let _ = SetFocus(child);
                }
            }
        });
    }
}

fn toggle_primary_launcher(app: &AppHandle) {
    PERF_INVOKE_EPOCH_MS.store(epoch_ms(), std::sync::atomic::Ordering::SeqCst);
    toggle_island(app);
}

fn show_primary_launcher(app: &AppHandle) {
    show_island_window(app);
}

static WINDOW_BUILD_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn dispatch_window_action(app: &AppHandle, action: impl FnOnce(&AppHandle) + Send + 'static) {
    let app = app.clone();
    std::thread::spawn(move || action(&app));
}

fn show_main_window(app: &AppHandle) {
    let win = match ensure_main_window(app) {
        Ok(win) => win,
        Err(err) => {
            eprintln!("[window] failed to create main window: {err}");
            return;
        }
    };
    let _ = win.show();
    let _ = win.unminimize();
    focus_window(&win);
}

fn build_tray(app: &AppHandle, active_hotkey: &str) -> tauri::Result<()> {
    if app.tray_by_id("swoop-tray").is_some() {
        return Ok(());
    }
    let open = MenuItem::with_id(app, "open", "Open Swoop", true, None::<&str>)?;
    let search_label = format!("Search ({active_hotkey})");
    let search = MenuItem::with_id(app, "search", &search_label, true, None::<&str>)?;
    let pause = MenuItem::with_id(app, "pause", "Pause indexing", true, None::<&str>)?;
    let resume = MenuItem::with_id(app, "resume", "Resume indexing", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Swoop", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &search, &pause, &resume, &sep, &quit])?;

    // Explicit tray icon: never depend on default_window_icon(), which can be
    // absent and would silently produce an invisible tray entry.
    let tray_icon = tauri::image::Image::from_bytes(tray_icon_bytes())
        .map_err(|err| tauri::Error::AssetNotFound(err.to_string()))?;
    let tooltip = format!("{NAME} — {active_hotkey} to search");
    let builder = TrayIconBuilder::with_id("swoop-tray")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip(&tooltip)
        .icon(tray_icon);
    builder
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => dispatch_window_action(app, show_main_window),
            "search" => dispatch_window_action(app, show_primary_launcher),
            "pause" => {
                if let Some(state) = app.try_state::<AppState>() {
                    let _ = state.engine.index_command(IndexCommand::Pause);
                }
            }
            "resume" => {
                if let Some(state) = app.try_state::<AppState>() {
                    let _ = state.engine.index_command(IndexCommand::Resume);
                }
            }
            "quit" => {
                if let Some(state) = app.try_state::<AppState>() {
                    let _ = state.engine.index_command(IndexCommand::Shutdown);
                }
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                dispatch_window_action(tray.app_handle(), toggle_primary_launcher);
            }
        })
        .build(app)?;
    Ok(())
}

/// Test-only escape hatch: when SWOOP_CDP_PORT is set the WebView2
/// renderer opens a loopback DevTools socket so the E2E harness can drive the
/// real app (screenshots + latency). Not set in production; loopback only.
/// The tray draws at the system small-icon size (16/20/24 px at 100/125/150%);
/// an exact-size bitmap stays sharp where a scaled-down 32 px one blurs.
fn tray_icon_bytes() -> &'static [u8] {
    #[cfg(windows)]
    {
        use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_CXSMICON};
        match unsafe { GetSystemMetrics(SM_CXSMICON) } {
            ..=16 => return include_bytes!("../icons/tray-16.png"),
            17..=20 => return include_bytes!("../icons/tray-20.png"),
            21..=24 => return include_bytes!("../icons/tray-24.png"),
            _ => {}
        }
    }
    include_bytes!("../icons/32x32.png")
}

/// The embedded app icon (PNG). Used for both windows so the title bar and
/// taskbar entries are never blank, independent of bundle icon resolution.
fn window_icon() -> tauri::Result<tauri::image::Image<'static>> {
    tauri::image::Image::from_bytes(include_bytes!("../icons/32x32.png"))
        .map_err(|err| tauri::Error::AssetNotFound(err.to_string()))
}

/// WebView2 switches for every window (WebView2 requires the same set on all of them).
/// Drawn by the GPU: on the CPU (--disable-gpu) it took ~200 MB less while open, but card
/// switches used more than a whole core and dropped frames on a 2880 px, 120 Hz screen.
/// GPU compositing with CPU raster (--disable-gpu-rasterization) was the slowest of the three.
fn cdp_browser_args() -> Option<String> {
    // Tauri's defaults, which passing any switches replaces.
    let mut args = String::from("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection");
    // Debug builds only: compare rendering switches without a rebuild.
    if cfg!(debug_assertions) {
        if let Ok(other) = std::env::var("SWOOP_BROWSER_ARGS") {
            args = other;
        }
    }
    // Debug builds only: a release binary must never expose a CDP socket.
    if cfg!(debug_assertions) {
        if let Some(port) = std::env::var("SWOOP_CDP_PORT")
            .ok()
            .filter(|port| port.chars().all(|c| c.is_ascii_digit()) && !port.is_empty())
        {
            args.push_str(&format!(" --remote-debugging-port={port}"));
        }
    }
    Some(args)
}

/// When SWOOP_DATA_DIR is set (portable install / E2E sandbox), keep
/// WebView2 profile inside it instead of %LOCALAPPDATA%\<identifier>.
fn webview_data_dir() -> Option<PathBuf> {
    std::env::var_os("SWOOP_DATA_DIR")
        .or_else(|| std::env::var_os("PROTONSEARCH_DATA_DIR"))
        .filter(|dir| !dir.is_empty())
        .map(|dir| PathBuf::from(dir).join("webview2"))
}

/// Asks the island's WebView2 to drop caches and collect garbage while its window is hidden, and undoes
/// that when it is shown. Never around window creation (that once hung the first launch):
/// only trim_idle_memory_loop lowers it, long after the page loaded.
fn set_island_asleep(win: &WebviewWindow, low: bool) {
    static LOWERED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if LOWERED.swap(low, Ordering::SeqCst) == low {
        return;
    }
    #[cfg(windows)]
    let _ = win.with_webview(move |webview| unsafe {
        // WebView2 doesn't notice that its window is hidden: told so, it gives back the
        // graphics memory of everything it had drawn.
        let _ = webview.controller().SetIsVisible(!low);
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
        };
        use windows_core::Interface;
        let level = if low { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL };
        if let Ok(core) = webview.controller().CoreWebView2().and_then(|core| core.cast::<ICoreWebView2_19>()) {
            let _ = core.SetMemoryUsageTargetLevel(level);
        }
    });
}

/// Release builds have no console: when a window cannot be created (WebView2
/// failing to start is the usual cause) say so once, instead of leaving a tray
/// icon whose hotkey only spins the cursor.
fn report_window_failure(err: &tauri::Error) {
    static REPORTED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if REPORTED.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return;
    }
    let err_str = err.to_string();
    let text = if err_str.contains("0x800700AA") || err_str.contains("requested resource is in use") {
        format!(
            "Swoop could not open its window.\n\n{err}\n\nAnother instance of Swoop is already running in the background and holding the profile lock. Please open Task Manager, end any running Swoop processes, and launch again."
        )
    } else {
        format!(
            "Swoop could not open its window.\n\n{err}\n\nThis usually means WebView2 cannot write its profile, for example when Swoop.exe runs from a sandboxed (low-integrity) folder. Copy it to a normal folder or install it, then start it again."
        )
    };
    // Own thread: the message box is modal and callers must not block on it.
    #[cfg(windows)]
    std::thread::spawn(move || unsafe {
        use windows::core::{w, HSTRING};
        use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};
        let _ = MessageBoxW(
            None,
            &HSTRING::from(text),
            w!("Swoop"),
            MB_OK | MB_ICONERROR,
        );
    });
}

fn build_main_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let cdp = cdp_browser_args();
    let webview_dir = webview_data_dir();
    let mut builder = WebviewWindowBuilder::new(app, MAIN_LABEL, tauri::WebviewUrl::App("index.html".into()))
        .title(NAME)
        .inner_size(1180.0, 800.0)
        .min_inner_size(560.0, 480.0)
        .visible(false)
        .center();
    if let Some(args) = &cdp {
        builder = builder.additional_browser_args(args);
    }
    if let Some(dir) = &webview_dir {
        let _ = std::fs::create_dir_all(dir);
        builder = builder.data_directory(dir.clone());
    }
    let main = builder.build()?;
    edge_ui::hide(&main);
    let _ = main.set_icon(window_icon()?);
    if let Ok(Some(monitor)) = main.current_monitor() {
        let scale = monitor.scale_factor();
        let mw = monitor.size().width as f64 / scale;
        let mh = monitor.size().height as f64 / scale;
        let zoom = window_ui_scale(&main);
        let _ = main.set_zoom(zoom);
        let width = (1180.0 * zoom).min(mw - 48.0).max(560.0);
        let height = (800.0 * zoom).min(mh - 96.0).max(480.0);
        let _ = main.set_size(tauri::LogicalSize::new(width, height));
        let _ = main.center();
    }
    let win = main.clone();
    main.on_window_event(move |event| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            // Memory: a closed main window is destroyed, not hidden, so its WebView2
            // renderer (150-250 MB) goes with it. Reopening rebuilds it (ensure_main_window).
            api.prevent_close();
            let _ = win.destroy();
        }
    });
    Ok(main)
}

fn ensure_main_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let _guard = WINDOW_BUILD_LOCK.lock().unwrap_or_else(|err| err.into_inner());
    if let Some(window) = app.get_webview_window(MAIN_LABEL) {
        return Ok(window);
    }
    build_main_window(app).inspect_err(report_window_failure)
}

fn build_launcher_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let cdp = cdp_browser_args();
    let webview_dir = webview_data_dir();
    let mut builder =
        WebviewWindowBuilder::new(app, LAUNCHER_LABEL, tauri::WebviewUrl::App("index.html".into()))
            .title("Swoop")
            .inner_size(
                launcher_window_width(false),
                launcher_window_height(LAUNCHER_DEFAULT_HEIGHT),
            )
            .min_inner_size(560.0, 160.0)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .visible(false);
    if let Some(args) = &cdp {
        builder = builder.additional_browser_args(args);
    }
    if let Some(dir) = &webview_dir {
        builder = builder.data_directory(dir.clone());
    }
    let launcher = builder.build()?;
    edge_ui::hide(&launcher);
    let _ = launcher.set_icon(window_icon()?);
    place_launcher(
        app,
        &launcher,
        launcher_window_width(false),
        launcher_window_height(LAUNCHER_DEFAULT_HEIGHT),
    );
    let launcher_for_focus = launcher.clone();
    launcher.on_window_event(move |event| {
        if let tauri::WindowEvent::Focused(false) = event {
            let _ = launcher_for_focus.emit("launcher:dismiss", ());
        }
    });
    Ok(launcher)
}

fn ensure_launcher_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let _guard = WINDOW_BUILD_LOCK.lock().unwrap_or_else(|err| err.into_inner());
    if let Some(window) = app.get_webview_window(LAUNCHER_LABEL) {
        return Ok(window);
    }
    build_launcher_window(app).inspect_err(report_window_failure)
}

fn build_island_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let cdp = cdp_browser_args();
    let webview_dir = webview_data_dir();
    let mut builder =
        WebviewWindowBuilder::new(app, ISLAND_LABEL, tauri::WebviewUrl::App("index.html".into()))
            .title("Swoop Island")
            .inner_size(
                ISLAND_DEFAULT_WIDTH + ISLAND_SHADOW_PAD * 2.0,
                ISLAND_DEFAULT_HEIGHT + ISLAND_SHADOW_PAD * 2.0,
            )
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .visible(false)
            .focused(false)
            // Its own never hears of any: the page takes them (airdrop::take_drops).
            .disable_drag_drop_handler();
    if let Some(args) = &cdp {
        builder = builder.additional_browser_args(args);
    }
    if let Some(dir) = &webview_dir {
        builder = builder.data_directory(dir.clone());
    }
    let island = builder.build()?;
    edge_ui::hide(&island);
    airdrop::take_drops(&island);
    let _ = island.set_icon(window_icon()?);
    #[cfg(windows)]
    if let Ok(hwnd) = island.hwnd() {
        use windows::Win32::{Foundation::{BOOL, HWND}, Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_TRANSITIONS_FORCEDISABLED}};
        // The page draws the opening and closing. Windows' own fade on top of it left a ghost beside the orb.
        let off = BOOL(1);
        let _ = unsafe { DwmSetWindowAttribute(HWND(hwnd.0 as _), DWMWA_TRANSITIONS_FORCEDISABLED, &off as *const _ as _, 4) };
    }
    place_island(app, &island, ISLAND_DEFAULT_WIDTH, ISLAND_DEFAULT_HEIGHT);
    let app_for_focus = app.clone();
    let island_for_focus = island.clone();
    island.on_window_event(move |event| {
        if let tauri::WindowEvent::Focused(true) = event {
            hover::end_peek();
        }
        if let tauri::WindowEvent::Focused(false) = event {
            let hide = app_for_focus
                .try_state::<AppState>()
                .map(|state| state.engine.settings().launcher.island.hide_on_focus_loss)
                .unwrap_or(true);
            if hide && !PICKING.load(Ordering::SeqCst) && shot::TAKING.load(Ordering::SeqCst) == 0 {
                // Animated like every other dismissal instead of vanishing.
                dismiss_island(&island_for_focus);
            }
        }
    });
    Ok(island)
}

fn ensure_island_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let _guard = WINDOW_BUILD_LOCK.lock().unwrap_or_else(|err| err.into_inner());
    if let Some(window) = app.get_webview_window(ISLAND_LABEL) {
        return Ok(window);
    }
    build_island_window(app).inspect_err(report_window_failure)
}

/// Memory: a while after the island closed, its WebView gives back what it can. Nothing is pushed out of RAM: loading that back made the next opening stutter.
#[cfg(windows)]
fn trim_idle_memory_loop(app: AppHandle) {
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(std::time::Duration::from_secs(20));
            let Some(island) = app.get_webview_window(ISLAND_LABEL) else { continue };
            if !island.is_visible().unwrap_or(true) {
                set_island_asleep(&island, true);
                // It opened just now.
                if island.is_visible().unwrap_or(true) {
                    set_island_asleep(&island, false);
                }
            }
        }
    });
}

/// Memory: prewarm ONLY the user's primary floating launcher. The desktop app
/// and the alternative launcher are created lazily on first use, so an idle
/// tray session keeps one WebView alive instead of three.
fn create_windows(app: &AppHandle) -> tauri::Result<()> {
    let settings = app.state::<AppState>().engine.settings();
    if settings.launcher.primary_mode == LauncherMode::DynamicIsland && settings.launcher.island.enabled {
        ensure_island_window(app)?;
    } else {
        ensure_launcher_window(app)?;
    }
    Ok(())
}

fn engine_config(data_dir: PathBuf) -> EngineConfig {
    let legacy = ps_core::paths::legacy_data_dir().join("file_index.db");
    EngineConfig {
        data_dir,
        legacy_db: if legacy.exists() { Some(legacy) } else { None },
        version: env!("CARGO_PKG_VERSION").to_string(),
    }
}

/// Run blocking native/IO work off the UI thread. Sync Tauri commands execute on the
/// main thread, so anything touching Windows APIs, SQLite or child processes must go
/// through here or it freezes every window (BUG-R3-02).
async fn run_blocking<T: Send + 'static>(job: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|e| format!("background task failed: {e}"))
}

/// Native controls (Core Audio, DDC/CI, WLAN, radios) were implicitly serialized by the UI
/// thread; keep them one-at-a-time now that they run on the blocking pool.
static NATIVE_CONTROLS: Mutex<()> = Mutex::new(());

async fn run_native<T: Send + 'static>(job: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    run_blocking(move || {
        let _guard = NATIVE_CONTROLS.lock().unwrap_or_else(|e| e.into_inner());
        job()
    })
    .await
}

#[tauri::command]
async fn search(state: tauri::State<'_, AppState>, req: SearchRequest) -> Result<SearchResponse, String> {
    let engine = state.engine.clone();
    let response = tauri::async_runtime::spawn_blocking(move || engine.search(&req))
        .await
        .map_err(|e| format!("search task failed: {e}"))?;
    Ok(response)
}

#[tauri::command]
async fn open_result(state: tauri::State<'_, AppState>, action: ActionSpec) -> Result<OpenOutcome, String> {
    let engine = state.engine.clone();
    Ok(
        tauri::async_runtime::spawn_blocking(move || engine.execute_action(action))
            .await
            .map_err(|e| format!("action task failed: {e}"))?,
    )
}

/// Second step of the destructive-action confirmation handshake. The engine
/// only accepts the command it asked about within 15 seconds.
#[tauri::command]
fn confirm_native_action(state: tauri::State<'_, AppState>, command: NativeCommand) -> OpenOutcome {
    state.engine.confirm_destructive(command)
}

#[tauri::command]
async fn get_status(state: tauri::State<'_, AppState>) -> Result<EngineStatus, String> {
    let engine = state.engine.clone();
    tauri::async_runtime::spawn_blocking(move || engine.status())
        .await
        .map_err(|e| format!("status task failed: {e}"))
}

#[tauri::command]
fn get_settings(state: tauri::State<'_, AppState>) -> Settings {
    state.engine.settings()
}

fn validate_settings(settings: &Settings) -> Result<(), String> {
    use std::collections::HashSet;
    let island = &settings.launcher.island;
    // Every known card exactly once (the list grows as cards are added).
    if island.cards.len() != ps_ipc::default_island_cards().len() {
        return Err("The island card list is incomplete.".into());
    }
    let mut seen = HashSet::new();
    for card in &island.cards {
        if !seen.insert(card.id) {
            return Err("Duplicate island card in the card order.".into());
        }
    }
    if !island
        .cards
        .iter()
        .any(|card| card.id == island.default_card && card.enabled)
    {
        return Err("The default island card must be enabled.".into());
    }
    if island.order.len() > 1000 {
        return Err("The card order is too long.".into());
    }
    if island.placement.offset_x.abs() > 2000 || island.placement.offset_y.abs() > 2000 {
        return Err("Island offsets must stay within +/-2000 px.".into());
    }
    let clipboard = &settings.clipboard;
    if clipboard.retention_days > 3650 {
        return Err("Clipboard retention must be 0-3650 days.".into());
    }
    if clipboard.max_items < 10 || clipboard.max_items > 100_000 {
        return Err("Clipboard history must keep between 10 and 100000 items.".into());
    }
    Ok(())
}

#[tauri::command]
async fn update_settings(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    patch: SettingsPatch,
) -> Result<Settings, String> {
    let previous = state.engine.settings();
    let mut candidate = previous.clone();
    candidate.apply(&patch);
    validate_settings(&candidate)?;
    let settings = state.engine.update_settings(patch).map_err(|e| e.to_string())?;
    if previous.launch_at_login != settings.launch_at_login {
        sync_launch_at_login(settings.launch_at_login);
    }
    // The island window is prewarmed and keeps its own copy; it re-reads on this event.
    let _ = app.emit("settings:changed", settings.clone());
    // The Pi launcher path may have changed; drop the cached probe.
    ps_agent::clear_probe_cache();
    // Settings may change roots/depth/pause; restarting is idempotent.
    if !settings.indexing.paused {
        std::sync::Arc::clone(&state.engine).spawn_background();
    }
    // Launcher mode / island placement changes take effect without a restart.
    if previous.launcher != settings.launcher {
        // Only a new place moves it: the other settings leave its window alone.
        if previous.launcher.island.placement != settings.launcher.island.placement {
            if let Some(win) = app.get_webview_window(ISLAND_LABEL) {
                place_island(&app, &win, island_width(&win), ISLAND_MAX_HEIGHT);
            }
        }
        orb::sync();
        if settings.launcher.primary_mode != previous.launcher.primary_mode {
            hide_launcher_window(&app);
            hide_island_window(&app);
            // Create the new primary window now so the next hotkey is warm.
            // The previous launcher window is only hidden, never destroyed:
            // destroying a WebView2 sibling at runtime can leave the freshly
            // created window blank on some Tauri/WebView2 builds (BUG-R3-01),
            // and on a lazy-window build it could also be the last window.
            let wants_island = settings.launcher.primary_mode == LauncherMode::DynamicIsland
                && settings.launcher.island.enabled;
            if wants_island {
                let _ = ensure_island_window(&app);
            } else {
                let _ = ensure_launcher_window(&app);
            }
        }
    }
    Ok(settings)
}

#[tauri::command]
async fn get_activity(
    state: tauri::State<'_, AppState>,
    query: Option<ActivityQuery>,
) -> Result<Vec<ActivityItem>, String> {
    let engine = state.engine.clone();
    let query = query.unwrap_or(ActivityQuery {
        limit: 50,
        since: None,
        kinds: Vec::new(),
    });
    tauri::async_runtime::spawn_blocking(move || engine.activity(query))
        .await
        .map_err(|e| format!("activity task failed: {e}"))
}

#[tauri::command]
fn get_onboarding(state: tauri::State<'_, AppState>) -> OnboardingState {
    state.engine.onboarding()
}

#[tauri::command]
fn complete_onboarding(
    state: tauri::State<'_, AppState>,
    input: OnboardingInput,
) -> Result<Settings, String> {
    let settings = state
        .engine
        .complete_onboarding(input)
        .map_err(|e| e.to_string())?;
    std::sync::Arc::clone(&state.engine).spawn_background();
    Ok(settings)
}

#[tauri::command]
async fn get_ocr_engines(
    state: tauri::State<'_, AppState>,
) -> Result<Vec<ps_ipc::OcrEngineDetails>, String> {
    Ok(state.engine.list_ocr_engines())
}

#[tauri::command]
async fn install_tesseract_ocr(state: tauri::State<'_, AppState>) -> Result<Settings, String> {
    let engine_instance = state.engine.clone();
    run_blocking(move || engine_instance.install_tesseract_ocr())
        .await?
        .map_err(|e| e.to_string())
}

/// Native Windows folder picker owned by the settings window. None when cancelled.
#[tauri::command]
async fn pick_folder(app: AppHandle) -> Result<Option<String>, String> {
    Ok(pick(&app, "main", true).await?.pop())
}

/// While the file picker is open, the island stays although it lost the focus.
static PICKING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Files for a message to the agent. Empty when cancelled.
#[tauri::command]
async fn pick_files(app: AppHandle) -> Result<Vec<String>, String> {
    // One at a time: a second click would open another picker behind the first.
    if PICKING.swap(true, Ordering::SeqCst) {
        return Ok(Vec::new());
    }
    let picked = pick(&app, ISLAND_LABEL, false).await;
    if let Some(island) = app.get_webview_window(ISLAND_LABEL) {
        let _ = island.set_focus();
    }
    PICKING.store(false, Ordering::SeqCst);
    picked
}

/// Files copied in Explorer, or a copied picture (saved to a file), for a message to the AI.
#[tauri::command(async)]
fn paste_files(state: tauri::State<'_, AppState>) -> Result<Vec<String>, String> {
    let copied = ps_windows::read_clipboard_snapshot();
    if !copied.files.is_empty() {
        return Ok(copied.files);
    }
    let Some(png) = copied.png else { return Ok(Vec::new()) };
    let folder = state.data_dir.join("agent").join("pasted");
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let month = std::time::Duration::from_secs(30 * 24 * 3600);
    for old in std::fs::read_dir(&folder).into_iter().flatten().flatten() {
        if old.metadata().and_then(|m| m.modified()).is_ok_and(|at| at.elapsed().is_ok_and(|age| age > month)) {
            let _ = std::fs::remove_file(old.path());
        }
    }
    let file = folder.join(format!("picture-{}.png", epoch_ms()));
    std::fs::write(&file, png).map_err(|e| e.to_string())?;
    Ok(vec![file.to_string_lossy().into_owned()])
}

/// A picture among the attached files, to show it small. None for any other file.
#[tauri::command(async)]
fn picture(path: String) -> Option<String> {
    use base64::Engine;
    let kind = match Path::new(&path).extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "png" => "png",
        "jpg" | "jpeg" => "jpeg",
        "gif" => "gif",
        "webp" => "webp",
        "bmp" => "bmp",
        _ => return None,
    };
    if std::fs::metadata(&path).ok()?.len() > 12 * 1024 * 1024 {
        return None;
    }
    Some(format!("data:image/{kind};base64,{}", base64::engine::general_purpose::STANDARD.encode(std::fs::read(path).ok()?)))
}

async fn pick(app: &AppHandle, owner: &str, folder: bool) -> Result<Vec<String>, String> {
    let owner = app
        .get_webview_window(owner)
        .and_then(|w| w.hwnd().ok())
        .map(|h| h.0 as isize)
        .unwrap_or(0);
    // Its own thread: the picker needs a single-threaded one, and those in the pool may already be set up otherwise.
    let picker = std::thread::spawn(move || unsafe {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::System::Com::{
            CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_INPROC_SERVER,
            COINIT_APARTMENTTHREADED,
        };
        use windows::Win32::UI::Shell::{
            FileOpenDialog, IFileOpenDialog, FOS_ALLOWMULTISELECT, FOS_FORCEFILESYSTEM, FOS_PICKFOLDERS, SIGDN_FILESYSPATH,
        };
        let init = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
        let result = (|| -> windows::core::Result<Vec<String>> {
            let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
            dialog.SetOptions(dialog.GetOptions()? | FOS_FORCEFILESYSTEM | if folder { FOS_PICKFOLDERS } else { FOS_ALLOWMULTISELECT })?;
            if dialog.Show(HWND(owner as _)).is_err() {
                return Ok(Vec::new()); // cancelled
            }
            let items = dialog.GetResults()?;
            let mut paths = Vec::new();
            for index in 0..items.GetCount()? {
                let raw = items.GetItemAt(index)?.GetDisplayName(SIGDN_FILESYSPATH)?;
                paths.extend(raw.to_string().ok());
                CoTaskMemFree(Some(raw.0 as _));
            }
            Ok(paths)
        })();
        if init {
            CoUninitialize();
        }
        result.map_err(|e| e.to_string())
    });
    run_blocking(move || picker.join().unwrap_or_else(|_| Err("The file picker stopped.".into()))).await?
}

/// Opens Windows language settings, where the OCR language for Windows OCR is added.
#[tauri::command]
fn open_windows_language_settings() -> Result<(), String> {
    std::process::Command::new("explorer")
        .arg("ms-settings:regionlanguage")
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn download_ocr_engine(
    state: tauri::State<'_, AppState>,
    engine: ps_ipc::OcrEngine,
) -> Result<Settings, String> {
    let engine_instance = state.engine.clone();
    run_blocking(move || engine_instance.download_ocr_engine(engine))
        .await?
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn index_command(state: tauri::State<'_, AppState>, command: IndexCommand) -> Result<(), String> {
    state.engine.index_command(command).map_err(|e| e.to_string())?;
    if matches!(
        command,
        IndexCommand::Resume
            | IndexCommand::Rebuild
            | IndexCommand::RebuildContent
            | IndexCommand::RebuildOcr
            | IndexCommand::Refresh
    ) {
        std::sync::Arc::clone(&state.engine).spawn_background();
    }
    Ok(())
}

#[tauri::command]
fn set_launcher_geometry(
    app: AppHandle,
    window: WebviewWindow,
    height: f64,
    preview: bool,
) -> Result<(), String> {
    // `height` is the CARD content height reported by the UI; the native window
    // adds transparent padding for the shadow.
    let content_height = height.clamp(160.0, 760.0);
    // The page is zoomed to the monitor's UI scale; the window is sized to match.
    let zoom = window_ui_scale(&window);
    let _ = window.set_zoom(zoom);
    let width = launcher_window_width(preview) * zoom;
    let window_height = launcher_window_height(content_height) * zoom;
    window
        .set_size(tauri::LogicalSize::new(width, window_height))
        .map_err(|e| e.to_string())?;
    place_launcher(&app, &window, width, window_height);
    Ok(())
}

#[tauri::command]
fn hide_launcher(app: AppHandle) {
    hide_launcher_window(&app);
}

/// The UI finished its close animation (or reduced motion is on).
#[tauri::command]
fn launcher_hidden(app: AppHandle) {
    hide_launcher_window(&app);
}

#[tauri::command]
async fn show_launcher(app: AppHandle) {
    show_launcher_window(&app);
}

#[tauri::command]
async fn show_main(app: AppHandle) {
    show_main_window(&app);
}

#[tauri::command]
fn quit_app(app: AppHandle, state: tauri::State<'_, AppState>) {
    let _ = state.engine.index_command(IndexCommand::Shutdown);
    let _ = state.agent_tasks.stop_all("app quit");
    if let Ok(mut slot) = state.pi_agent.lock() {
        for client in slot.drain(..) {
            client.shutdown();
        }
    }

    app.exit(0);
}

/// Startup fallbacks when the saved shortcut is owned by another app (e.g. PowerToys owns Alt+Space).
const HOTKEY_FALLBACKS: [&str; 2] = ["Ctrl+Alt+Space", "Ctrl+Shift+Space"];
/// Concurrent Pi agents. Each is a Node process (~100+ MB), so this also caps RAM.
const MAX_PI_RUNS: usize = 3;

/// True when two accelerators name the same key chord, whatever their spelling or order.
fn same_chord(a: &str, b: &str) -> bool {
    match (a.parse::<tauri_plugin_global_shortcut::Shortcut>(), b.parse::<tauri_plugin_global_shortcut::Shortcut>()) {
        (Ok(a), Ok(b)) => a.id() == b.id(),
        _ => a.eq_ignore_ascii_case(b),
    }
}

/// HKCU Run value that starts Swoop at sign-in (Settings > Start with Windows).
/// The value keeps the app's old name (ProtonSearch) so an upgrade replaces the entry instead of adding one.
const RUN_VALUE: &str = "ProtonSearchV2";
const AUTOSTART_ARG: &str = "--autostart";

/// Adds or removes the sign-in entry. Re-run at startup so it follows the exe if it moves.
#[cfg(windows)]
fn sync_launch_at_login(on: bool) {
    if updater::is_packaged() {
        // A Store app can't use the Run key; its manifest declares this startup task.
        use windows::ApplicationModel::StartupTask;
        if let Ok(task) = StartupTask::GetAsync(&windows::core::HSTRING::from("ProtonSearchStartup")).and_then(|op| op.get()) {
            let _ = if on { task.RequestEnableAsync().and_then(|op| op.get()).map(|_| ()) } else { task.Disable() };
        }
        return;
    }
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    let Ok((key, _)) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(r"Software\Microsoft\Windows\CurrentVersion\Run") else {
        return;
    };
    if on {
        if let Ok(exe) = std::env::current_exe() {
            let _ = key.set_value(RUN_VALUE, &format!("\"{}\" {AUTOSTART_ARG}", exe.display()));
        }
    } else {
        let _ = key.delete_value(RUN_VALUE);
    }
}

#[cfg(not(windows))]
fn sync_launch_at_login(_on: bool) {}

/// A Store startup task can't pass `--autostart`; its activation kind says the same thing.
fn started_by_startup_task() -> bool {
    #[cfg(windows)]
    if updater::is_packaged() {
        use windows::ApplicationModel::{Activation::ActivationKind, AppInstance};
        return AppInstance::GetActivatedEventArgs()
            .and_then(|args| args.Kind())
            .is_ok_and(|kind| kind == ActivationKind::StartupTask);
    }
    false
}

/// Makes these keys open Swoop: the Windows key alone, or a shortcut Windows registers.
fn register_launcher(app: &AppHandle, keys: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        winkey::use_it(app, winkey::is(keys))?;
        if winkey::is(keys) {
            return Ok(());
        }
    }
    app.global_shortcut().register(keys).map_err(|e| e.to_string())
}

/// The settings wait for a shortcut: a tap on the Windows key is one, not the Start menu.
#[tauri::command]
fn win_key_ask(app: AppHandle, on: bool) -> Result<(), String> {
    #[cfg(windows)]
    winkey::ask(&app, on)?;
    Ok(())
}

/// Registers the Swoop agent, quick-note and per-card shortcuts next to the launcher one. A shortcut on the
/// launcher's chord, or one another app owns, is skipped.
fn register_extra_hotkeys(app: &AppHandle, launcher_hotkey: &str, settings: &Settings) {
    let cards = settings.card_hotkeys.values().map(String::as_str);
    for extra in [settings.pai_hotkey.as_str(), settings.note_hotkey.as_str()].into_iter().chain(cards) {
        if !extra.is_empty() && !same_chord(launcher_hotkey, extra) {
            let _ = app.global_shortcut().register(extra);
        }
    }
}

fn open_agent(app: &AppHandle) {
    open_island_card(app, serde_json::json!({ "do": "card", "card": "proton", "toggle": true }));
}

/// Quick note: the island opens on a new blank note.
fn open_quick_note(app: &AppHandle) {
    open_island_card(app, serde_json::json!({ "do": "card", "card": "notes", "new": true }));
}

fn open_island_card(app: &AppHandle, action: serde_json::Value) {
    match ensure_island_window(app) {
        Ok(win) => {
            let _ = win.emit("pai:island", action);
        }
        Err(err) => eprintln!("[window] failed to create island window: {err}"),
    }
}

/// Validate and live-apply a global shortcut: kind "launcher" (default), "pai", "note" or
/// "card:<card id>" (an empty shortcut removes a card's).
/// If the new combination cannot be registered (e.g. another app owns it), the shortcut
/// that was live before is restored.
#[tauri::command]
fn set_hotkey(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    hotkey: String,
    kind: Option<String>,
) -> Result<Settings, String> {
    let mut candidate = hotkey.trim().to_string();
    let settings = state.engine.settings();
    let kind = kind.as_deref().unwrap_or("launcher");
    if winkey::is(&candidate) {
        if kind != "launcher" {
            return Err("The Windows key alone can only open Swoop itself.".into());
        }
        candidate = winkey::NAME.into();
    }
    let card = kind.strip_prefix("card:").filter(|card| !card.is_empty() && card.len() <= 100);
    if candidate.len() > 64 || (candidate.is_empty() && card.is_none()) {
        return Err("Enter a shortcut such as Alt+Space.".into());
    }
    let named = [("launcher", &settings.hotkey), ("pai", &settings.pai_hotkey), ("note", &settings.note_hotkey)];
    let current = match card {
        Some(card) => settings.card_hotkeys.get(card).cloned().unwrap_or_default(),
        None => named.iter().find(|(name, _)| *name == kind).ok_or("Unknown shortcut.")?.1.clone(),
    };
    let mut others = named
        .iter()
        .filter(|(name, _)| *name != kind)
        .map(|(_, keys)| *keys)
        .chain(settings.card_hotkeys.iter().filter(|(id, _)| Some(id.as_str()) != card).map(|(_, keys)| keys));
    if !candidate.is_empty() && others.any(|other| same_chord(other, &candidate)) {
        return Err("Another Swoop shortcut already uses those keys.".into());
    }
    let shortcuts = app.global_shortcut();
    let mut patch = SettingsPatch::default();
    if kind == "launcher" {
        // The live shortcut can be a startup fallback, so probe for it rather than trust the saved value.
        let live = std::iter::once(settings.hotkey.clone())
            .chain(HOTKEY_FALLBACKS.iter().map(|s| s.to_string()))
            .find(|s| winkey::is(s) || shortcuts.is_registered(s.as_str()));
        let _ = shortcuts.unregister_all();
        let result = register_launcher(&app, &candidate);
        if result.is_err() {
            if let Some(live) = &live {
                let _ = register_launcher(&app, live);
            }
        }
        register_extra_hotkeys(&app, if result.is_ok() { &candidate } else { live.as_deref().unwrap_or("") }, &settings);
        if let Err(err) = result {
            return Err(format!("That shortcut is unavailable: {err}"));
        }
        patch.hotkey = Some(candidate);
    } else {
        if shortcuts.is_registered(current.as_str()) {
            let _ = shortcuts.unregister(current.as_str());
        }
        if !candidate.is_empty() {
            if let Err(err) = shortcuts.register(candidate.as_str()) {
                let _ = shortcuts.register(current.as_str());
                return Err(format!("That shortcut is unavailable: {err}"));
            }
        }
        if let Some(card) = card {
            let mut keys = settings.card_hotkeys.clone();
            keys.remove(card);
            if !candidate.is_empty() {
                keys.insert(card.to_string(), candidate);
            }
            patch.card_hotkeys = Some(keys);
        } else if kind == "pai" {
            patch.pai_hotkey = Some(candidate);
        } else {
            patch.note_hotkey = Some(candidate);
        }
    }
    let settings = state.engine.update_settings(patch).map_err(|e| e.to_string())?;
    let _ = app.emit("settings:changed", settings.clone());
    Ok(settings)
}

// ---------------------------------------------------------------------------
// Optional Python agent sidecar (Gate 6). Never started for search.
// ---------------------------------------------------------------------------

fn probe_agent_status(state: &AppState) -> AgentStatus {
    let settings = state.engine.settings();
    let running = state.pi_agent.lock().ok()
        .map(|slot| slot.iter().any(|client| client.is_running())).unwrap_or(false);
    let model = swoop_ai::agents_model(&settings);
    if let Some((one, _)) = AiApp::of(&model) {
        return AgentStatus {
            state: if one.locate().is_none() { AgentState::NotConfigured } else if running { AgentState::Running } else { AgentState::Stopped },
            runtime: Some(one.name().into()),
            model: Some(model),
            thinking: settings.agent.thinking,
            detail: None,
        };
    }
    let status = ps_agent::pi::status::status(&state.data_dir,
        settings.agent.pi_path.as_deref().map(Path::new), settings.agent.provider.as_deref(), running);
    AgentStatus {
        state: match status.state {
            "running" => AgentState::Running,
            "not_installed" | "needs_authentication" => AgentState::NotConfigured,
            "version_mismatch" | "error" => AgentState::Error,
            _ => AgentState::Stopped,
        },
        runtime: Some(status.version.map(|version| format!("Pi {version}")).unwrap_or_else(|| "Pi".into())),
        model: Some(model),
        thinking: settings.agent.thinking,
        detail: Some(status.detail),
    }
}

#[tauri::command]
async fn pi_install_status(app: AppHandle, refresh: Option<bool>) -> Result<ps_agent::pi::status::PiInstallStatus, String> {
    run_blocking(move || {
        let state = app.state::<AppState>();
        if refresh.unwrap_or(false) {
            ps_agent::clear_probe_cache();
        }
        let settings = state.engine.settings();
        let running = state.pi_agent.lock().ok().map(|slot| slot.iter().any(|client| client.is_running())).unwrap_or(false);
        ps_agent::pi::status::status(&state.data_dir, settings.agent.pi_path.as_deref().map(Path::new), settings.agent.provider.as_deref(), running)
    }).await
}

#[tauri::command]
async fn pi_install_plan(state: tauri::State<'_, AppState>) -> Result<ps_agent::pi::install::PiInstallPlan, String> {
    let data_dir = state.data_dir.clone();
    run_blocking(move || ps_agent::pi::install::plan(&data_dir).map_err(|error| error.to_string())).await?
}

#[tauri::command]
async fn pi_install(app: AppHandle, version: String, confirmed: bool) -> Result<(), String> {
    run_blocking(move || {
        let state = app.state::<AppState>();
        ps_agent::pi::install::install(&state.data_dir, &version, confirmed, || {
            let slot = state.pi_agent.lock().map_err(|_| ps_agent::AgentError::Busy)?;
            if slot.iter().any(|client| client.is_running()) {
                return Err(ps_agent::AgentError::Busy);
            }
            Ok(())
        }).map(|_| ()).map_err(|error| error.to_string())
    }).await?
}

#[tauri::command]
fn pi_install_cancel() { ps_agent::pi::install::cancel_install(); }

#[tauri::command]
async fn pi_connect(app: AppHandle) -> Result<(), String> {
    run_blocking(move || {
        let state = app.state::<AppState>();
        let settings = state.engine.settings();
        let config = PiAgentConfig::from_settings(&settings.agent, &state.data_dir).map_err(|error| error.to_string())?;
        std::fs::create_dir_all(&config.workspace).map_err(|error| error.to_string())?;
        ps_agent::pi::connect_pi(&config.pi.path, &config.workspace).map_err(|error| error.to_string())
    }).await?
}

use ps_agent::pi::apps::{AiApp, Chat};
use ps_agent::pi::providers::{self, PiProvider};

/// Providers Pi can use, from its auth.json and models.json. Keys never come back.
#[tauri::command]
fn pi_providers() -> Result<Vec<PiProvider>, String> {
    providers::list(&providers::agent_dir()?)
}

#[tauri::command]
async fn pi_provider_save(app: AppHandle, provider: String, api_key: String) -> Result<Vec<PiProvider>, String> {
    run_blocking(move || {
        let list = providers::save_key(&providers::agent_dir()?, &provider, &api_key)?;
        run_agents_on(&app, &provider, None)?;
        Ok(list)
    }).await?
}

/// Turns agents on after an AI account was added. A model the user already has an account for
/// stays; otherwise they run on this provider.
fn run_agents_on(app: &AppHandle, provider: &str, model: Option<String>) -> Result<(), String> {
    let state = app.state::<AppState>();
    let mut agent = state.engine.settings().agent;
    agent.enabled = true;
    let current = agent.provider.clone().unwrap_or_else(|| {
        let model = agent.model.as_deref().unwrap_or(ps_agent::pi::DEFAULT_PI_MODEL);
        model.split('/').next().unwrap_or_default().to_string()
    });
    if AiApp::from_id(&current).is_none() && !providers::connected(&providers::agent_dir()?, &current)? {
        let quick = |id: &str| ["flash", "haiku", "luna", "mini", "small"].iter().any(|name| id.contains(name)) && !id.contains(':');
        // The list is sorted, so the last quick one is about the newest.
        let model = model.or_else(|| {
            let config = PiAgentConfig::from_settings(&agent, &state.data_dir).ok()?;
            let models: Vec<String> = ps_agent::pi::list_pi_models(&config).into_iter().filter(|one| one.provider == provider).map(|one| one.id).collect();
            models.iter().rfind(|id| quick(id)).or(models.first()).map(|id| format!("{provider}/{id}"))
        });
        if model.is_some() {
            agent.provider = None;
            agent.model = model;
        }
    }
    let settings = state.engine.update_settings(SettingsPatch { agent: Some(agent), ..Default::default() }).map_err(|error| error.to_string())?;
    let _ = app.emit("settings:changed", settings);
    Ok(())
}

#[tauri::command]
async fn pi_endpoint_save(app: AppHandle, name: String, base_url: String, api_key: String, models: Vec<String>) -> Result<Vec<PiProvider>, String> {
    run_blocking(move || {
        let list = providers::save_endpoint(&providers::agent_dir()?, &name, &base_url, &api_key, &models)?;
        if let Some(one) = list.iter().find(|one| one.custom && one.name == name.trim()) {
            run_agents_on(&app, &one.id, one.models.first().map(|model| format!("{}/{model}", one.id)))?;
        }
        Ok(list)
    }).await?
}

#[tauri::command]
fn pi_provider_remove(provider: String) -> Result<Vec<PiProvider>, String> {
    providers::remove(&providers::agent_dir()?, &provider)
}

#[tauri::command]
async fn agent_status(app: AppHandle) -> Result<AgentStatus, String> {
    run_blocking(move || probe_agent_status(&app.state::<AppState>())).await
}

/// Models Pi can run (`pi --list-models`); empty when Pi is missing.
#[tauri::command]
async fn agent_models(app: AppHandle) -> Result<Vec<ps_agent::pi::PiModel>, String> {
    run_blocking(move || {
        let state = app.state::<AppState>();
        PiAgentConfig::from_settings(&state.engine.settings().agent, &state.data_dir)
            .map(|config| ps_agent::pi::list_pi_models(&config))
            .unwrap_or_default()
    })
    .await
}

#[tauri::command]
async fn agent_start(
    app: AppHandle,
    request: AgentRunRequest,
    parent_id: Option<String>,
    context: Option<String>,
) -> Result<(), String> {
    run_blocking(move || agent_start_blocking(&app, &app.state::<AppState>(), request, parent_id, context)).await?
}

/// The id an AI app keeps a chat under: a UUID made of the chat's own.
fn chat_id(root: &str) -> String {
    use sha2::Digest;
    let mut id: [u8; 16] = sha2::Sha256::digest(root.as_bytes())[..16].try_into().unwrap_or_default();
    (id[6], id[8]) = (id[6] & 0x0f | 0x40, id[8] & 0x3f | 0x80);
    let hex: String = id.iter().map(|byte| format!("{byte:02x}")).collect();
    [&hex[..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..]].join("-")
}

/// Whether every earlier turn of the chat ran on this app, so its own memory of it is complete.
fn same_app(tasks: &[ps_agent::AgentTask], root: &str, skip: &str, app: AiApp) -> bool {
    tasks
        .iter()
        .filter(|task| task.id != skip && (task.id == root || task.parent_id.as_deref() == Some(root)))
        .all(|task| task.model.as_deref().and_then(AiApp::of).is_some_and(|(one, _)| one == app))
}

/// Where the app doesn't keep the chat, a follow-up carries the earlier turns of its thread.
fn thread_prompt(tasks: &[ps_agent::AgentTask], root: &str, skip: &str, message: &str) -> String {
    let mut turns: Vec<&ps_agent::AgentTask> = tasks
        .iter()
        .filter(|task| task.id != skip && (task.id == root || task.parent_id.as_deref() == Some(root)))
        .collect();
    turns.sort_by_key(|task| task.created_at);
    let mut prompt = String::from("Continue this conversation. Earlier turns:\n");
    for task in turns {
        let reply = task
            .answer
            .as_deref()
            .or(task.error.as_ref().map(|error| error.message.as_str()))
            .unwrap_or("(no answer)");
        prompt.push_str(&format!("\nUser: {}\nAssistant: {reply}\n", task.prompt_summary));
    }
    prompt.push_str(&format!("\nUser: {message}"));
    prompt
}

/// Delete an agent thread (a task and its follow-ups), stopping its run first.
#[tauri::command]
fn agent_delete(state: tauri::State<'_, AppState>, task_id: String) -> Result<(), String> {
    if let Ok(slot) = state.pi_agent.lock() {
        for client in slot.iter() {
            let running = client.run_id();
            let in_thread = running.as_deref() == Some(task_id.as_str())
                || running
                    .and_then(|id| state.agent_tasks.task(&id))
                    .is_some_and(|task| task.parent_id.as_deref() == Some(task_id.as_str()));
            if in_thread {
                let _ = client.cancel();
            }
        }
    }
    state.agent_tasks.delete(&task_id);
    if let Ok(config) = PiAgentConfig::for_app(AiApp::ClaudeCode, &state.engine.settings().agent, &state.data_dir) {
        AiApp::ClaudeCode.forget(&chat_id(&task_id), &config.workspace);
    }
    Ok(())
}

/// Rename an agent thread (the title shown on the card and in the chat header).
#[tauri::command]
fn agent_rename(state: tauri::State<'_, AppState>, task_id: String, title: String) -> Result<(), String> {
    state
        .agent_tasks
        .rename(&task_id, &title)
        .map(|_| ())
        .ok_or_else(|| "That agent no longer exists.".to_string())
}

fn agent_start_blocking(
    app: &AppHandle,
    state: &AppState,
    mut request: AgentRunRequest,
    parent_id: Option<String>,
    // What the app adds to the prompt (the date, notes...); it isn't part of the conversation.
    context: Option<String>,
) -> Result<(), String> {
    let settings = state.engine.settings();
    if ps_agent::pi::install::is_installing() { return Err("Wait for Pi installation to finish.".into()); }
    if request.swoop {
        // Swoop's own AI: its own model, whatever the agents are set to.
        request.model = Some(swoop_ai::model(&settings, &state.data_dir).ok_or("Choose an AI for Swoop first.")?);
        request.thinking = settings.swoop.thinking.clone().or_else(|| Some("low".into()));
    } else if !settings.agent.enabled {
        return Err("Agents are turned off. Choose who does the work on the Agents page.".into());
    } else {
        request.model.get_or_insert_with(|| swoop_ai::agents_model(&settings));
        request.thinking = request.thinking.or_else(|| settings.agent.thinking.clone());
    }
    let mut config = match request.model.as_deref().and_then(AiApp::of) {
        Some((one, _)) => PiAgentConfig::for_app(one, &settings.agent, &state.data_dir).map_err(|_| format!("{} isn't on this PC any more.", one.name()))?,
        None => PiAgentConfig::from_settings(&settings.agent, &state.data_dir).map_err(|_| {
            "The Pi CLI agent is not available. Install it from pi.dev or from the Agents plugin's page."
                .to_string()
        })?,
    };
    // Agents always get PowerShell, Bash and file edits (web search runs through PowerShell).
    config.allow_writes = true;
    let mut slot = state.pi_agent.lock().map_err(|e| e.to_string())?;
    if ps_agent::pi::install::is_installing() { return Err("Wait for Pi installation to finish.".into()); }
    // Finished runs release their client; up to MAX_PI_RUNS agents work at once.
    for client in std::mem::take(&mut *slot) {
        if client.is_running() {
            slot.push(client);
        } else {
            client.shutdown();
        }
    }
    if slot.len() >= MAX_PI_RUNS {
        return Err(format!("{MAX_PI_RUNS} agents are already working. Wait for one to finish."));
    }
    let task = state
        .agent_tasks
        .begin_pi(
            &request,
            &config.pi,
            request.model.clone(),
            config.allow_writes,
            parent_id.clone(),
        )
        .map_err(|_| "The workflow could not be recorded.".to_string())?;
    // The canonical task id becomes the runtime run id so events map 1:1.
    let mut run_request = request.clone();
    run_request.run_id = task.id.clone();
    let chat = chat_id(parent_id.as_deref().unwrap_or(&task.id));
    if let Some(root) = parent_id.as_deref() {
        let tasks = state.agent_tasks.tasks(200);
        if config.app.is_some_and(|one| one.remembers(&chat, &config.workspace) && same_app(&tasks, root, &task.id, one)) {
            config.chat = Some(Chat { id: chat, resume: true });
        } else {
            run_request.prompt = thread_prompt(&tasks, root, &task.id, &request.prompt);
        }
    } else {
        config.chat = Some(Chat { id: chat, resume: false });
    }
    if let Some(context) = context {
        run_request.prompt.push_str("\n\n");
        run_request.prompt.push_str(&context);
    }
    {
        let handle = app.clone();
        let tasks = Arc::clone(&state.agent_tasks);
        let task_id = task.id.clone();
        let client = PiAgentClient::spawn(config, move |event: &AgentEvent| {
            let _ = tasks.apply_event(&task_id, event);
            // The answer as it is written; a tool step starts it over (null).
            if let AgentEvent::Progress { message, .. } = event {
                let step = ["tool: ", "provider retry ", "compacting context", "context compacted"].iter().any(|start| message.starts_with(start));
                let _ = handle.emit("agent:text", serde_json::json!({ "id": task_id, "text": (!step).then_some(message) }));
            }
            let _ = handle.emit("agent:event", event);
        })
        .map_err(|_| {
            state.agent_tasks.mark_launch_failed(&task.id, "spawn_failed", "The Pi CLI agent could not be started.");
            "The Pi CLI agent could not be started.".to_string()
        })?;
        slot.push(client);
    }
    return slot
        .last()
        .ok_or_else(|| "The Pi CLI agent is unavailable.".to_string())?
        .send_run(&run_request)
        .map_err(|err| {
            state.agent_tasks.mark_launch_failed(&task.id, "run_failed", "The Pi workflow could not be started.");
            match err {
                ps_agent::AgentError::Busy => "A workflow is already running.".to_string(),
                _ => "The Pi workflow could not be started.".to_string(),
            }
        });

}

#[tauri::command]
fn agent_cancel(state: tauri::State<'_, AppState>, run_id: Option<String>) -> Result<(), String> {
    let slot = state.pi_agent.lock().map_err(|error| error.to_string())?;
    // No id cancels every run; an id cancels that run only.
    let targets: Vec<&PiAgentClient> = slot
        .iter()
        .filter(|client| run_id.is_none() || client.run_id() == run_id)
        .collect();
    if run_id.is_some() && targets.is_empty() {
        return Err("That Pi workflow is no longer running.".into());
    }
    for client in targets {
        client.cancel().map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn agent_approve(_state: tauri::State<'_, AppState>, _response: AgentApprovalResponse) -> Result<(), String> {
    Err("Pi currently runs with read-only tools. Per-tool approvals are unavailable.".into())
}

#[tauri::command]
fn agent_stop(state: tauri::State<'_, AppState>) {
    if let Ok(mut slot) = state.pi_agent.lock() {
        for client in slot.drain(..) {
            client.shutdown();
        }
    }

}

/// Capability-gated snapshot of the native integrations the island/settings
/// cards render. Honest: unavailable features carry a reason, never fake state.
fn map_capability(capability: &ps_windows::Capability) -> ps_ipc::ControlCapability {
    ps_ipc::ControlCapability {
        supported: capability.supported,
        reason: capability.reason.clone(),
        fallback_uri: capability.fallback_uri.clone(),
    }
}

fn settings_page_from_id(page: &str) -> Option<ps_windows::SettingsPage> {
    Some(match page {
        "wifi" => ps_windows::SettingsPage::Wifi,
        "bluetooth" => ps_windows::SettingsPage::Bluetooth,
        "display" => ps_windows::SettingsPage::Display,
        "sound" => ps_windows::SettingsPage::Sound,
        "notifications" => ps_windows::SettingsPage::Notifications,
        "airplane_mode" => ps_windows::SettingsPage::AirplaneMode,
        "mobile_hotspot" => ps_windows::SettingsPage::MobileHotspot,
        "night_light" => ps_windows::SettingsPage::NightLight,
        "energy_saver" => ps_windows::SettingsPage::EnergySaver,
        "project" => ps_windows::SettingsPage::Project,
        "windows_update" => ps_windows::SettingsPage::WindowsUpdate,
        "privacy_location" => ps_windows::SettingsPage::PrivacyLocation,
        _ => return None,
    })
}

/// Capability-gated snapshot of the native integrations the island/settings
/// cards render. Honest: unavailable features carry a reason + allow-listed
/// Windows settings fallback, never fake state.
#[tauri::command]
async fn get_controls_status() -> Result<ps_ipc::ControlsStatus, String> {
    run_native(build_controls_status).await
}

fn media_info(session: ps_windows::MediaSession) -> ps_ipc::MediaSessionInfo {
    ps_ipc::MediaSessionInfo {
        title: session.title,
        artist: session.artist,
        album: session.album,
        artwork_data_url: session.artwork_data_url,
        playing: session.playing,
        position_ms: session.position_ms,
        duration_ms: session.duration_ms,
        can_seek: session.can_seek,
        can_shuffle: false,
        shuffle: false,
        can_repeat: false,
        repeat: false,
        app_id: session.app_id,
    }
}

/// Windows' live notification feed merged with Swoop's own stored
/// notifications, newest first. System entries carry a "win:" id so dismissing
/// one goes back to Windows; they are read through, never stored.
fn notification_feed(db_path: &std::path::Path, limit: usize) -> Vec<ps_ipc::AppNotification> {
    let mut items: Vec<ps_ipc::AppNotification> = ps_windows::system_notifications(limit)
        .unwrap_or_default()
        .into_iter()
        .map(|entry| ps_ipc::AppNotification {
            id: format!("win:{}", entry.id),
            title: entry.title,
            body: entry.body,
            source: if entry.app.is_empty() {
                "Windows".to_string()
            } else {
                entry.app
            },
            created_at: entry.created_ms,
            read: false,
        })
        .collect();
    items.extend(
        ps_sources::notifications::list(db_path, limit, false)
            .into_iter()
            .map(|entry| ps_ipc::AppNotification {
                id: entry.id.to_string(),
                title: entry.title,
                body: entry.body,
                source: entry.source,
                created_at: entry.timestamp_ms,
                read: entry.read,
            }),
    );
    items.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    items.truncate(limit);
    items
}

/// Light poll for the Media card: only the media session, not the whole
/// controls probe (Wi-Fi, Bluetooth, brightness) that get_controls_status runs.
#[tauri::command]
async fn get_media_session() -> Result<Option<ps_ipc::MediaSessionInfo>, String> {
    run_blocking(|| {
        ps_windows::media_session()
            .map(|session| session.map(media_info))
            .map_err(|error| format!("{error:#}"))
    })
    .await?
}

fn build_controls_status() -> ps_ipc::ControlsStatus {
    // probes are bounded internally; one probe supplies both the capability
    // matrix and the live state (probing twice doubles the IPC latency).
    let native = ps_windows::controls_status();
    let caps = native.capabilities.clone();
    let outputs = ps_windows::list_audio_outputs().unwrap_or_default();
    let default_output = ps_windows::default_audio_output().ok();
    let audio = ps_windows::audio_state().ok();
    let media = ps_windows::media_session();
    let battery = ps_windows::battery();
    let brightness_monitors = native
        .brightness
        .as_ref()
        .map(|state| {
            state
                .monitors
                .iter()
                .map(|monitor| ps_ipc::BrightnessMonitorInfo {
                    index: monitor.index,
                    name: monitor.name.clone(),
                    current: monitor.current,
                    minimum: monitor.minimum,
                    maximum: monitor.maximum,
                    method: match monitor.method {
                        ps_windows::BrightnessMethod::Dxva2 => ps_ipc::BrightnessMethod::Dxva2,
                        ps_windows::BrightnessMethod::DdcCi => ps_ipc::BrightnessMethod::DdcCi,
                        ps_windows::BrightnessMethod::Panel => ps_ipc::BrightnessMethod::Panel,
                    },
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    let brightness_percent = brightness_monitors.first().map(|monitor| monitor.current);
    let wifi_state = native.wifi.as_ref();
    let bluetooth_state = native.bluetooth.as_ref();
    ps_ipc::ControlsStatus {
        media_capability: match &media {
            Ok(_) => ps_ipc::ControlCapability::supported(),
            Err(error) => ps_ipc::ControlCapability::unsupported(&format!("{error:#}")),
        },
        media: media.ok().flatten().map(media_info),
        audio_outputs: outputs
            .into_iter()
            .map(|device| ps_ipc::AudioDeviceInfo {
                id: device.id,
                name: device.name,
                is_default: device.is_default,
            })
            .collect(),
        default_audio_id: default_output.map(|device| device.id),
        volume_percent: audio.map(|state| (state.volume * 100.0).round().clamp(0.0, 100.0) as u8),
        muted: audio.map(|state| state.muted),
        mic_muted: ps_windows::get_mic_mute().ok(),
        dark_mode: dark_mode(),
        keep_awake: keeping_awake(),
        battery_percent: battery.map(|(percent, _)| percent),
        charging: battery.is_some_and(|(_, charging)| charging),
        brightness_capability: map_capability(&caps.brightness),
        brightness_percent,
        brightness_monitors,
        wifi: map_capability(&caps.wifi),
        wifi_enabled: wifi_state.map(|state| state.radio.enabled),
        wifi_networks: wifi_state
            .map(|state| {
                state
                    .networks
                    .iter()
                    .map(|network| ps_ipc::WifiNetworkInfo {
                        ssid: network.ssid.clone(),
                        signal: network.signal,
                        security: network.security.clone(),
                        connected: network.connected,
                        has_profile: network.has_profile,
                        connectable: network.connectable,
                    })
                    .collect()
            })
            .unwrap_or_default(),
        wifi_error: wifi_state.and_then(|state| state.error.clone()),
        bluetooth: map_capability(&caps.bluetooth),
        bluetooth_enabled: bluetooth_state.map(|state| state.radio.enabled),
        bluetooth_devices: bluetooth_state
            .map(|state| {
                state
                    .devices
                    .iter()
                    .map(|device| ps_ipc::BluetoothDeviceInfo {
                        id: device.id.clone(),
                        name: device.name.clone(),
                        connected: device.connected,
                        paired: device.paired,
                    })
                    .collect()
            })
            .unwrap_or_default(),
        bluetooth_error: bluetooth_state.and_then(|state| state.error.clone()),
        airplane_mode: map_capability(&caps.airplane_mode),
        airplane_on: ps_windows::airplane_mode().ok(),
        night_light: map_capability(&caps.night_light),
        night_light_on: ps_windows::night_light().ok(),
        energy_saver: map_capability(&caps.energy_saver),
        energy_saver_on: ps_windows::energy_saver(),
        notifications: map_capability(&caps.local_notifications),
        toast_capability: map_capability(&caps.toast_notifications),
    }
}

/// What changes outside Swoop too (a mute key, the volume keys, Windows' own quick settings).
#[tauri::command]
async fn get_live_controls() -> Result<ps_ipc::LiveControls, String> {
    run_blocking(|| {
        let audio = ps_windows::audio_state().ok();
        let battery = ps_windows::battery();
        ps_ipc::LiveControls {
            default_audio_id: ps_windows::default_audio_output().ok().map(|device| device.id),
            volume_percent: audio.map(|state| (state.volume * 100.0).round().clamp(0.0, 100.0) as u8),
            muted: audio.map(|state| state.muted),
            mic_muted: ps_windows::get_mic_mute().ok(),
            dark_mode: dark_mode(),
            keep_awake: keeping_awake(),
            battery_percent: battery.map(|(percent, _)| percent),
            charging: battery.is_some_and(|(_, charging)| charging),
            wifi_enabled: ps_windows::wifi_radio_state().ok().map(|state| state.enabled),
            bluetooth_enabled: ps_windows::bluetooth_radio_state().ok().map(|state| state.enabled),
            airplane_on: ps_windows::airplane_mode().ok(),
            night_light_on: ps_windows::night_light().ok(),
            energy_saver_on: ps_windows::energy_saver(),
            panel_brightness: ps_windows::panel_brightness(),
        }
    })
    .await
}

#[tauri::command]
async fn control_set_airplane(on: bool) -> Result<(), String> {
    run_blocking(move || ps_windows::set_airplane_mode(on).map_err(|_| "Windows didn't change airplane mode.".to_string())).await?
}

#[tauri::command]
async fn control_set_night_light(on: bool) -> Result<(), String> {
    run_blocking(move || ps_windows::set_night_light(on).map_err(|_| "Windows didn't change night light.".to_string())).await?
}

#[tauri::command]
async fn control_set_mic_muted(muted: bool) -> Result<(), String> {
    run_native(move || ps_windows::set_mic_mute(muted).map_err(|error| format!("{error:#}"))).await?
}

/// Holds the thread that keeps the PC awake: Windows ties the request to a thread.
static KEEP_AWAKE: Mutex<Option<std::sync::mpsc::Sender<()>>> = Mutex::new(None);

fn keeping_awake() -> bool {
    KEEP_AWAKE.lock().is_ok_and(|held| held.is_some())
}

/// Keeps the screen and the PC on until it is turned off or Swoop quits.
#[tauri::command]
fn control_set_keep_awake(on: bool) -> Result<(), String> {
    let mut held = KEEP_AWAKE.lock().map_err(|e| e.to_string())?;
    *held = None;
    #[cfg(windows)]
    if on {
        let (hold, released) = std::sync::mpsc::channel::<()>();
        std::thread::spawn(move || unsafe {
            use windows::Win32::System::Power::{SetThreadExecutionState, ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED};
            SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED);
            let _ = released.recv();
            SetThreadExecutionState(ES_CONTINUOUS);
        });
        *held = Some(hold);
    }
    Ok(())
}

/// One-press actions on the Quick Settings card. The user pressed the button, so none asks again.
#[tauri::command]
async fn control_quick_action(action: String) -> Result<(), String> {
    run_blocking(move || {
        // The island closes first, so it isn't in the screenshot.
        let start = |program: &str, arg: Option<&str>| {
            std::process::Command::new(program).args(arg).spawn().map(|_| ()).map_err(|_| "Windows couldn't do that.".to_string())
        };
        match action.as_str() {
            "screenshot" => {
                std::thread::sleep(std::time::Duration::from_millis(450));
                start("explorer.exe", Some("ms-screenclip:"))
            }
            "project" => ps_windows::open_project().map_err(|e| format!("{e:#}")),
            "lock" => ps_windows::lock_workstation().map_err(|e| format!("{e:#}")),
            "sleep" => ps_windows::sleep_pc().map_err(|e| format!("{e:#}")),
            _ => Err("Unknown action.".into()),
        }
    })
    .await?
}

fn dark_mode() -> Option<bool> {
    winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER)
        .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize")
        .and_then(|key| key.get_value::<u32, _>("AppsUseLightTheme"))
        .ok()
        .map(|light| light == 0)
}

#[tauri::command]
async fn control_set_wifi(enabled: bool) -> Result<(), String> {
    // Off the native-controls lock (as control_set_audio_output): radio changes are already
    // serialised by the WinRT radio worker, so a toggle must not wait for the status probe.
    run_blocking(move || ps_windows::set_wifi_radio(enabled).map_err(|error| format!("{error:#}"))).await?
}

#[tauri::command]
async fn control_set_bluetooth(enabled: bool) -> Result<(), String> {
    run_blocking(move || ps_windows::set_bluetooth_radio(enabled).map_err(|error| format!("{error:#}"))).await?
}

#[tauri::command]
async fn control_connect_wifi(ssid: String) -> Result<(), String> {
    run_native(move || match ps_windows::connect_wifi(&ssid) {
        Ok(outcome) if outcome.connected => Ok(()),
        Ok(outcome) => Err(outcome.message),
        Err(error) => Err(format!("{error:#}")),
    })
    .await?
}

#[tauri::command(async)]
fn plugins_list(state: tauri::State<'_, AppState>) -> Vec<plugins::PluginInfo> {
    plugins::list(&state.data_dir)
}

#[tauri::command(async)]
fn plugin_source(state: tauri::State<'_, AppState>, id: String, file: String) -> Result<String, String> {
    plugins::source(&state.data_dir, &id, &file)
}

/// What Swoop puts in front of every card.
const CARD_KIT: &str = concat!(
    include_str!("../plugins/card-kit.html"),
    "\n<style>",
    include_str!("../../src/styles/pickers.css"),
    "</style>\n<script>",
    include_str!("../../src/lib/pickers.js"),
    "</script>\n"
);

/// Serves a plugin's card page at http://pscard.localhost/<id>/<file>. It gets its own
/// strict policy: inline script and style only, no network, no other origins. The island
/// shows it in an iframe sandboxed without same-origin, so it can't reach the app.
fn plugin_card_response(app: &AppHandle, path: &str) -> tauri::http::Response<Vec<u8>> {
    if path == "/-/shot" {
        // A plugin being photographed: nothing it can reach, not even pictures from the web.
        return tauri::http::Response::builder()
            .header("Content-Type", "text/html; charset=utf-8")
            .header("Cache-Control", "no-store")
            .header("Content-Security-Policy", "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data:; media-src data:")
            .body(shot::page().into_bytes())
            .unwrap();
    }
    let mut parts = path.trim_start_matches('/').splitn(2, '/');
    let (id, file) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    if let Some(version) = file.strip_prefix("photo") {
        return match app.try_state::<AppState>().and_then(|state| plugins::photo(&state.data_dir, id, version.strip_prefix('-'))) {
            Some((kind, bytes)) => tauri::http::Response::builder()
                .header("Content-Type", kind)
                // Its address changes with the plugin.
                .header("Cache-Control", "max-age=31536000, immutable")
                .header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'")
                .header("X-Content-Type-Options", "nosniff")
                .body(bytes)
                .unwrap(),
            None => tauri::http::Response::builder().status(404).body(Vec::new()).unwrap(),
        };
    }
    let page = if file.ends_with(".html") {
        app.try_state::<AppState>().ok_or_else(|| "starting".to_string()).and_then(|state| {
            let html = plugins::source(&state.data_dir, id, file)?;
            let online = plugins::list(&state.data_dir).iter().any(|p| p.manifest.id == id && p.manifest.permissions.iter().any(|x| x == "network"));
            Ok((html, online))
        })
    } else {
        Err("not a card".to_string())
    };
    match page {
        Ok((html, online)) => tauri::http::Response::builder()
            .header("Content-Type", "text/html; charset=utf-8")
            .header(
                "Content-Security-Policy",
                // Pictures and sound may come from the web only with the network permission.
                format!(
                    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data:{0}; media-src data:{0}",
                    if online { " https:" } else { "" }
                ),
            )
            // Swoop's look and the card's swoop object come first, then the plugin's content.
            .body([CARD_KIT, html.as_str()].concat().into_bytes())
            .unwrap(),
        Err(error) => tauri::http::Response::builder().status(404).body(error.into_bytes()).unwrap(),
    }
}

/// The plugins folder as the windows know it.
static PLUGINS_SEEN: std::sync::Mutex<Option<std::time::SystemTime>> = std::sync::Mutex::new(None);

/// What this app is called where both could be open: the tray and the main window.
const NAME: &str = if cfg!(feature = "developer") { "Swoop Developer" } else { "Swoop" };

/// Every window reloads its plugins on plugins:changed.
fn plugins_changed(app: &AppHandle, result: Result<Vec<plugins::PluginInfo>, String>) -> Result<Vec<plugins::PluginInfo>, String> {
    if result.is_ok() {
        // The windows hear about it now, not a second time from the watcher.
        if let (Ok(mut seen), Some(state)) = (PLUGINS_SEEN.lock(), app.try_state::<AppState>()) {
            *seen = plugins::folder_stamp(&state.data_dir);
        }
        let _ = app.emit("plugins:changed", ());
        if let Some(state) = app.try_state::<AppState>() {
            let programs = state.programs.clone();
            std::thread::spawn(move || {
                programs.sync();
                programs.pack();
            });
        }
    }
    result
}

#[tauri::command]
fn plugin_set_enabled(app: AppHandle, state: tauri::State<'_, AppState>, id: String, enabled: bool) -> Result<Vec<plugins::PluginInfo>, String> {
    plugins_changed(&app, plugins::set_enabled(&state.data_dir, &id, enabled))
}

#[tauri::command]
fn plugin_set_config(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    id: String,
    values: std::collections::BTreeMap<String, serde_json::Value>,
) -> Result<Vec<plugins::PluginInfo>, String> {
    plugins_changed(&app, plugins::set_config(&state.data_dir, &id, values))
}

/// Installs or updates a plugin from a folder the user picked.
#[tauri::command]
fn plugin_install(app: AppHandle, state: tauri::State<'_, AppState>, folder: String) -> Result<Vec<plugins::PluginInfo>, String> {
    plugins_changed(&app, plugins::install(&state.data_dir, Path::new(&folder)))
}

/// The `.swoop` file the user opened, waiting for their yes.
static PLUGIN_FILE: std::sync::Mutex<Option<PathBuf>> = std::sync::Mutex::new(None);
/// It was opened from Explorer and no page has shown it yet.
static PLUGIN_FILE_NEW: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// A `.swoop` file among the words Windows started Swoop with (a double-click in Explorer).
fn plugin_file_in(args: &[String]) -> Option<PathBuf> {
    args.iter().skip(1).map(PathBuf::from).find(|path| path.extension().is_some_and(|end| end.eq_ignore_ascii_case("swoop")) && path.is_file())
}

fn show_plugin_file(app: &AppHandle, file: PathBuf) {
    if let Ok(mut waiting) = PLUGIN_FILE.lock() {
        *waiting = Some(file);
    }
    PLUGIN_FILE_NEW.store(true, Ordering::SeqCst);
    show_main_window(app);
    let _ = app.emit("pai:navigate", "file");
}

fn waiting_plugin_file() -> Option<PathBuf> {
    PLUGIN_FILE.lock().ok()?.clone()
}

/// Whether a file waits to be shown, for a window that was still loading when it was opened.
#[tauri::command]
fn plugin_file_new() -> bool {
    PLUGIN_FILE_NEW.load(Ordering::SeqCst)
}

/// The plugin in the opened file: what it is, its size, and the version the user has. None when no
/// file waits.
#[tauri::command(async)]
fn plugin_file(state: tauri::State<'_, AppState>, file: Option<PathBuf>) -> Result<Option<serde_json::Value>, String> {
    PLUGIN_FILE_NEW.store(false, Ordering::SeqCst);
    let Some(file) = file.or_else(waiting_plugin_file) else { return Ok(None) };
    let (manifest, _) = image::read(&file)?;
    let size = std::fs::metadata(&file).map_err(|e| e.to_string())?.len();
    let installed = plugins::list(&state.data_dir).into_iter().find(|p| p.manifest.id == manifest.id).map(|p| p.manifest.version);
    Ok(Some(serde_json::json!({ "manifest": manifest, "size": size, "installedVersion": installed })))
}

/// Lets the user choose a `.swoop` file; true when one now waits.
#[tauri::command]
async fn plugin_file_pick(app: AppHandle) -> Result<bool, String> {
    let picked = pick(&app, "main", false).await?.pop();
    let some = picked.is_some();
    if let (Some(file), Ok(mut waiting)) = (picked, PLUGIN_FILE.lock()) {
        *waiting = Some(file.into());
    }
    Ok(some)
}

/// Installs the file the user looked at and said yes to.
#[tauri::command]
async fn plugin_file_install(app: AppHandle, state: tauri::State<'_, AppState>, file: Option<PathBuf>) -> Result<Vec<plugins::PluginInfo>, String> {
    let data_dir = state.data_dir.clone();
    let file = file.or_else(waiting_plugin_file).ok_or("Open the file again.")?;
    let result = run_blocking(move || image::install(&data_dir, &file, false)).await?;
    plugins_changed(&app, result)
}

/// Saves a plugin as one file in Downloads that works on any Windows PC; its path.
#[tauri::command]
async fn plugin_save(app: AppHandle, state: tauri::State<'_, AppState>, id: String, file: Option<PathBuf>) -> Result<String, String> {
    let data_dir = state.data_dir.clone();
    let saved = run_blocking(move || {
        let (manifest, _) = plugins::package(&data_dir, &id)?;
        let file = match file {
            Some(file) => file,
            None => downloads()?.join(format!("{}-{}.swoop", manifest.id, manifest.version)),
        };
        image::save(&data_dir, &manifest.id, &file)?;
        Ok::<_, String>(file.display().to_string())
    })
    .await?;
    // It may run from its new image now.
    plugins_changed(&app, Ok(Vec::new()))?;
    saved
}

fn downloads() -> Result<PathBuf, String> {
    let home = std::env::var_os("USERPROFILE").map(PathBuf::from).ok_or("Windows didn't say where your folders are.")?;
    let downloads = home.join("Downloads");
    Ok(if downloads.is_dir() { downloads } else { home })
}

/// Makes a double-click on a `.swoop` file open it in Swoop, for this Windows user.
fn register_plugin_files(on: bool) -> std::io::Result<()> {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    let classes = RegKey::predef(HKEY_CURRENT_USER).create_subkey("Software\\Classes")?.0;
    if !on {
        let _ = classes.delete_subkey_all(".swoop");
        return classes.delete_subkey_all("Swoop.Plugin");
    }
    let exe = std::env::current_exe()?.display().to_string();
    let command = format!("\"{exe}\" \"%1\"");
    let known = classes.open_subkey("Swoop.Plugin\\shell\\open\\command").and_then(|key| key.get_value::<String, _>(""));
    if known.is_ok_and(|known| known == command) {
        return Ok(());
    }
    for (key, value) in [(".swoop", "Swoop.Plugin"), ("Swoop.Plugin", "Swoop plugin"), ("Swoop.Plugin\\DefaultIcon", &format!("{exe},0")), ("Swoop.Plugin\\shell\\open\\command", &command)] {
        classes.create_subkey(key)?.0.set_value("", &value)?;
    }
    // Explorer shows the new icon at once.
    #[cfg(windows)]
    unsafe {
        use windows::Win32::UI::Shell::{SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_IDLIST};
        SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None);
    }
    Ok(())
}

/// Saves a plugin an in-app agent wrote, after the user clicked its button.
#[tauri::command(async)]
fn plugin_create(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    folder: Option<PathBuf>,
    manifest: Option<plugins::Manifest>,
    files: Option<std::collections::BTreeMap<String, String>>,
) -> Result<Vec<plugins::PluginInfo>, String> {
    let (mut manifest, files) = match (folder, manifest, files) {
        (Some(folder), _, _) => {
            let (mut manifest, files) = plugins::read_folder(&folder)?;
            manifest.image = image::from_folder(&state.data_dir, &manifest, &files, &folder)?;
            (manifest, files)
        }
        (None, Some(manifest), Some(files)) => (manifest, files),
        _ => return Err("The plugin arrived incomplete. Ask again to retry.".into()),
    };
    plugins::adopt(&state.data_dir, &mut manifest);
    let result = shot::save(&state.data_dir, manifest, &files, |manifest, files| shot::take(&app, manifest, files))
        .map(|_| plugins::list(&state.data_dir))
        .map_err(|refused| refused.text);
    plugins_changed(&app, result)
}

/// What an in-app agent's plugin would be once saved: its card's id, and whether the user has it.
#[tauri::command(async)]
fn plugin_draft(state: tauri::State<'_, AppState>, folder: Option<PathBuf>, manifest: Option<plugins::Manifest>) -> Result<serde_json::Value, String> {
    let mut manifest = match (folder, manifest) {
        (Some(folder), _) => plugins::read_folder(&folder)?.0,
        (None, Some(manifest)) => manifest,
        _ => return Err("The plugin arrived incomplete. Ask again to retry.".into()),
    };
    plugins::adopt(&state.data_dir, &mut manifest);
    Ok(serde_json::json!({ "id": manifest.id, "name": manifest.name, "changes": manifest.changes, "update": plugins::has(&state.data_dir, &manifest) }))
}

#[tauri::command(async)]
fn plugin_versions(state: tauri::State<'_, AppState>, id: String) -> Result<Vec<plugins::Version>, String> {
    plugins::versions(&state.data_dir, &id)
}

/// `approved`: the user picked the version themselves, next to what it may do.
#[tauri::command(async)]
fn plugin_restore(app: AppHandle, state: tauri::State<'_, AppState>, id: String, version: String, approved: bool) -> Result<Vec<plugins::PluginInfo>, String> {
    plugins_changed(&app, plugins::restore(&state.data_dir, &id, &version, approved))
}

/// A plugin's card opened: starts its program and returns what it last showed.
#[tauri::command]
async fn plugin_program_open(state: tauri::State<'_, AppState>, id: String, restart: bool) -> Result<Option<serde_json::Value>, String> {
    let programs = state.programs.clone();
    run_blocking(move || if restart { programs.restart(&id) } else { programs.open(&id) }).await?
}

/// `swoop.call` for a plugin with its own program.
#[tauri::command]
async fn plugin_program_call(state: tauri::State<'_, AppState>, id: String, name: String, args: serde_json::Value) -> Result<serde_json::Value, String> {
    let programs = state.programs.clone();
    run_blocking(move || programs.call(&id, &name, args)).await?
}

/// Installs Python or Node for a plugin that needs it, after the user clicked Install.
#[tauri::command]
async fn plugin_install_language(name: String) -> Result<(), String> {
    run_blocking(move || plugin_program::install_language(&name)).await?
}

/// An error on a plugin's card or in its main.js, kept for the agent that fixes it.
#[tauri::command(async)]
fn plugin_log_error(state: tauri::State<'_, AppState>, id: String, message: String) -> Result<(), String> {
    plugin_log::from_app(&state.data_dir, &id, &message)
}

/// `swoop.fetch` for a running plugin; its permissions are checked in plugin_net.
#[tauri::command]
async fn plugin_fetch(state: tauri::State<'_, AppState>, id: String, request: plugin_net::Request) -> Result<plugin_net::Response, String> {
    let data_dir = state.data_dir.clone();
    run_blocking(move || plugin_net::fetch(&data_dir, &id, request)).await?
}

#[tauri::command]
fn card_edits(state: tauri::State<'_, AppState>) -> std::collections::BTreeMap<String, plugins::CardEdit> {
    plugins::card_edits(&state.data_dir)
}

/// Changes one of Swoop's own cards (see plugins::CardEdit); open windows show it at once.
#[tauri::command]
fn card_edit(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    card: String,
    patch: plugins::CardPatch,
) -> Result<std::collections::BTreeMap<String, plugins::CardEdit>, String> {
    let edits = plugins::edit_card(&state.data_dir, &card, patch)?;
    let _ = app.emit("plugins:changed", ());
    Ok(edits)
}

#[tauri::command]
fn themes(state: tauri::State<'_, AppState>) -> themes::Themes {
    themes::themes(&state.data_dir)
}

/// Every window takes on the new look at once.
fn theme_changed(app: &AppHandle, result: Result<themes::Themes, String>) -> Result<themes::Themes, String> {
    if let Ok(themes) = &result {
        let _ = app.emit("theme:changed", themes);
    }
    result
}

#[tauri::command]
fn theme_use(app: AppHandle, state: tauri::State<'_, AppState>, id: String) -> Result<themes::Themes, String> {
    theme_changed(&app, themes::put_on(&state.data_dir, &id))
}

#[tauri::command]
fn theme_make(app: AppHandle, state: tauri::State<'_, AppState>, theme: themes::Theme) -> Result<themes::Themes, String> {
    theme_changed(&app, themes::make(&state.data_dir, theme))
}

#[tauri::command]
fn theme_remove(app: AppHandle, state: tauri::State<'_, AppState>, id: String) -> Result<themes::Themes, String> {
    theme_changed(&app, themes::remove(&state.data_dir, &id))
}

/// The AI apps on this PC, and which can already use Swoop (see connect.rs).
#[tauri::command]
fn ai_apps(state: tauri::State<'_, AppState>) -> Result<Vec<connect::AiApp>, String> {
    Ok(connect::list(&connect::Places::of_user()?, &state.data_dir, &own_path()?))
}

/// Adds Swoop's MCP server to an AI app's settings, or takes it out.
#[tauri::command]
fn ai_connect(state: tauri::State<'_, AppState>, id: String, on: bool) -> Result<Vec<connect::AiApp>, String> {
    connect::set(&connect::Places::of_user()?, &state.data_dir, &id, &own_path()?, on)?;
    ai_apps(state)
}

/// Whether the setup an AI app was given really works.
#[tauri::command(async)]
fn ai_test() -> Result<(), String> {
    connect::test(&own_path()?)
}

/// The setup to paste into any other AI app.
#[tauri::command]
fn ai_setup() -> Result<String, String> {
    Ok(connect::snippet(&own_path()?))
}

fn own_path() -> Result<String, String> {
    std::env::current_exe().map(|exe| exe.display().to_string()).map_err(|e| e.to_string())
}

#[tauri::command]
async fn plugin_store_list(state: tauri::State<'_, AppState>) -> Result<Vec<plugin_store::Listing>, String> {
    let data_dir = state.data_dir.clone();
    run_blocking(move || plugin_store::list(&data_dir)).await?
}

#[tauri::command]
async fn plugin_store_install(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    id: String,
    approval: String,
) -> Result<Vec<plugins::PluginInfo>, String> {
    let data_dir = state.data_dir.clone();
    let window = app.clone();
    let result = run_blocking(move || {
        plugin_store::install(&data_dir, &id, &approval, &|step, percent| {
            let _ = window.emit("store:progress", serde_json::json!({"id": id, "step": step, "percent": percent}));
        })
    })
    .await?;
    plugins_changed(&app, result)
}

/// Whether the user wants beta versions of a plugin.
#[tauri::command]
fn plugin_store_beta(state: tauri::State<'_, AppState>, id: String, on: bool) -> Result<(), String> {
    plugins::set_beta(&state.data_dir, &id, on)
}

/// Checks a plugin the user made and sends it for review.
#[tauri::command(async)]
fn plugin_publish(app: AppHandle, state: tauri::State<'_, AppState>, id: String, form: plugin_store::Submission) -> Result<(), String> {
    plugin_store::publish(&state.data_dir, &id, &form)?;
    let _ = app.emit("account:changed", ());
    Ok(())
}

#[tauri::command(async)]
fn account(state: tauri::State<'_, AppState>) -> account::Account {
    account::get(&state.data_dir)
}

/// Asks the Store's inbox for news; "account:changed" follows when there is some.
fn account_news(app: &AppHandle) -> Result<(), String> {
    if account::Inbox::default().check(&app.state::<AppState>().data_dir)? {
        let _ = app.emit("account:changed", ());
    }
    Ok(())
}

#[tauri::command(async)]
fn account_check(app: AppHandle) -> Result<(), String> {
    account_news(&app)
}

#[tauri::command(async)]
fn plugin_uninstall(app: AppHandle, state: tauri::State<'_, AppState>, id: String) -> Result<Vec<plugins::PluginInfo>, String> {
    state.programs.stop(&id);
    plugins_changed(&app, plugins::uninstall(&state.data_dir, &id))
}

#[tauri::command]
async fn update_check() -> Result<updater::UpdateCheck, String> {
    run_blocking(|| updater::check(env!("CARGO_PKG_VERSION"))).await?
}

/// Downloads and verifies the newest stable installer (progress on update:progress),
/// starts it and closes Swoop so the installer can replace the app files.
#[tauri::command]
async fn update_install(app: AppHandle, version: String) -> Result<(), String> {
    let progress_app = app.clone();
    let installer = run_blocking(move || {
        updater::download(env!("CARGO_PKG_VERSION"), &version, |progress| {
            let _ = progress_app.emit("update:progress", progress);
        })
    })
    .await??;
    std::process::Command::new(&installer)
        .spawn()
        .map_err(|_| "The installer couldn't start. Run it from the releases page instead.".to_string())?;
    let _ = app.emit("update:installing", ());
    let exit_app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(600));
        exit_app.exit(0);
    });
    Ok(())
}

/// Optional automatic check (Settings > Updates): once a minute after start,
/// the Dynamic Island pops up with each new stable version (Update / Later), never
/// twice for the same one. A Windows notification only if the island can't open.
fn auto_update_check(app: AppHandle, engine: Arc<Engine>, data_dir: PathBuf) {
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(60));
        if !engine.settings().auto_update_check {
            return;
        }
        let Ok(updater::UpdateCheck { update: Some(update), .. }) = updater::check(env!("CARGO_PKG_VERSION")) else {
            return;
        };
        let marker = data_dir.join("update-notified.txt");
        if std::fs::read_to_string(&marker).ok().as_deref() == Some(update.version.as_str()) {
            return;
        }
        let shown = ensure_island_window(&app)
            .ok()
            .zip(serde_json::to_value(&update).ok())
            .map(|(win, update)| win.emit("pai:island", serde_json::json!({ "do": "update", "update": update })).is_ok())
            .unwrap_or(false);
        if !shown {
            let _ = ps_windows::show_toast(
                "Swoop update",
                &format!("Version {} is available. Open Settings to install it.", update.version),
            );
        }
        let _ = std::fs::write(marker, &update.version);
    });
}

/// Opens any Windows Settings page by its ms-settings name (Swoop's agent), e.g. "display", "colors".
#[tauri::command]
fn system_open_settings_uri(page: String) -> Result<(), String> {
    let page = page.trim().trim_start_matches("ms-settings:").to_ascii_lowercase();
    if page.is_empty() || page.len() > 64 || !page.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("Unknown settings page.".into());
    }
    std::process::Command::new("explorer.exe")
        .arg(format!("ms-settings:{page}"))
        .spawn()
        .map(|_| ())
        .map_err(|_| "Couldn't open Windows settings.".into())
}

/// Turns Windows dark mode on or off for apps and the system (Settings > Colors).
#[tauri::command]
async fn system_set_dark_mode(on: bool) -> Result<(), String> {
    run_blocking(move || {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            let light = if on { "0" } else { "1" };
            for name in ["AppsUseLightTheme", "SystemUsesLightTheme"] {
                let status = std::process::Command::new("reg")
                    .args([
                        "add",
                        r"HKCU\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
                        "/v",
                        name,
                        "/t",
                        "REG_DWORD",
                        "/d",
                        light,
                        "/f",
                    ])
                    .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
                    .status()
                    .map_err(|_| "Couldn't change the Windows theme.".to_string())?;
                if !status.success() {
                    return Err("Couldn't change the Windows theme.".to_string());
                }
            }
            // Tell open windows and the taskbar to repaint in the new theme.
            unsafe {
                use windows::core::w;
                use windows::Win32::Foundation::{LPARAM, WPARAM};
                use windows::Win32::UI::WindowsAndMessaging::{SendMessageTimeoutW, HWND_BROADCAST, SMTO_ABORTIFHUNG, WM_SETTINGCHANGE};
                let _ = SendMessageTimeoutW(
                    HWND_BROADCAST,
                    WM_SETTINGCHANGE,
                    WPARAM(0),
                    LPARAM(w!("ImmersiveColorSet").as_ptr() as isize),
                    SMTO_ABORTIFHUNG,
                    1000,
                    None,
                );
            }
        }
        Ok(())
    })
    .await?
}

/// Changes the primary display resolution to a mode the display supports.
#[tauri::command]
async fn system_set_resolution(width: u32, height: u32) -> Result<(), String> {
    run_blocking(move || {
        #[cfg(windows)]
        unsafe {
            use windows::core::PCWSTR;
            use windows::Win32::Graphics::Gdi::{
                ChangeDisplaySettingsW, EnumDisplaySettingsW, CDS_UPDATEREGISTRY, DEVMODEW, DISP_CHANGE_SUCCESSFUL,
                DM_PELSHEIGHT, DM_PELSWIDTH, ENUM_CURRENT_SETTINGS, ENUM_DISPLAY_SETTINGS_MODE,
            };
            let mut supported = false;
            let mut mode = DEVMODEW { dmSize: std::mem::size_of::<DEVMODEW>() as u16, ..Default::default() };
            let mut index = 0;
            while EnumDisplaySettingsW(PCWSTR::null(), ENUM_DISPLAY_SETTINGS_MODE(index), &mut mode).as_bool() {
                if mode.dmPelsWidth == width && mode.dmPelsHeight == height {
                    supported = true;
                    break;
                }
                index += 1;
            }
            if !supported {
                return Err(format!("This display doesn't support {width}×{height}."));
            }
            let mut current = DEVMODEW { dmSize: std::mem::size_of::<DEVMODEW>() as u16, ..Default::default() };
            if !EnumDisplaySettingsW(PCWSTR::null(), ENUM_CURRENT_SETTINGS, &mut current).as_bool() {
                return Err("Couldn't read the display settings.".into());
            }
            current.dmPelsWidth = width;
            current.dmPelsHeight = height;
            current.dmFields = DM_PELSWIDTH | DM_PELSHEIGHT;
            if ChangeDisplaySettingsW(Some(&current), CDS_UPDATEREGISTRY) != DISP_CHANGE_SUCCESSFUL {
                return Err("Windows refused that resolution.".into());
            }
        }
        Ok(())
    })
    .await?
}

#[tauri::command]
async fn control_open_settings(page: String) -> Result<(), String> {
    let page = settings_page_from_id(&page).ok_or_else(|| "Unknown settings page.".to_string())?;
    run_blocking(move || {
        ps_windows::open_settings_page(page).map_err(|_| "Couldn't open Windows settings.".to_string())
    })
    .await?
}

#[tauri::command]
async fn control_set_volume(percent: u8) -> Result<(), String> {
    run_blocking(move || {
        ps_windows::set_audio_volume((percent.min(100) as f32) / 100.0)
            .map_err(|_| "Couldn't change the system volume.".to_string())
    })
    .await?
}

#[tauri::command]
async fn control_set_muted(muted: bool) -> Result<(), String> {
    run_blocking(move || {
        ps_windows::set_audio_mute(muted).map_err(|_| "Couldn't change the system mute state.".to_string())
    })
    .await?
}

/// One monitor by its index in the controls status, or every one.
#[tauri::command]
async fn control_set_brightness(percent: u8, monitor: Option<usize>) -> Result<(), String> {
    run_native(move || {
        ps_windows::set_brightness(percent.min(100), monitor)
            .map_err(|_| "Couldn't change the display brightness on this monitor.".to_string())
    })
    .await?
}

#[tauri::command]
async fn control_set_audio_output(device_id: String) -> Result<(), String> {
    // Off the native-controls lock: a switch must not queue behind the whole
    // Quick Settings probe that get_controls_status holds that lock for.
    run_blocking(move || {
        ps_windows::set_audio_output(&device_id)
            .map_err(|_| "Couldn't switch the audio output device.".to_string())
    })
    .await?
}

#[tauri::command]
async fn control_media(action: ps_ipc::MediaAction, position_ms: Option<u64>) -> Result<(), String> {
    let command = match action {
        ps_ipc::MediaAction::Play => ps_windows::MediaCommand::Play,
        ps_ipc::MediaAction::Pause => ps_windows::MediaCommand::Pause,
        ps_ipc::MediaAction::PlayPause => ps_windows::MediaCommand::PlayPause,
        ps_ipc::MediaAction::Next => ps_windows::MediaCommand::Next,
        ps_ipc::MediaAction::Previous => ps_windows::MediaCommand::Previous,
        ps_ipc::MediaAction::Seek => ps_windows::MediaCommand::Seek(
            position_ms.ok_or_else(|| "Seeking needs a position.".to_string())?,
        ),
        ps_ipc::MediaAction::Shuffle | ps_ipc::MediaAction::Repeat => {
            return Err("Shuffle and repeat can't be changed from here.".to_string());
        }
    };
    run_blocking(move || ps_windows::media_command(command).map_err(|error| format!("{error:#}"))).await?
}

/// Newest commits on one local branch of a repository, for the Git card's branch picker.
#[tauri::command]
async fn git_branch_commits(repo: String, branch: String) -> Result<Vec<ps_ipc::SearchResult>, String> {
    run_blocking(move || ps_sources::git::branch_commits(std::path::Path::new(&repo), &branch))
        .await?
        .map(|entries| entries.iter().map(ps_core::engine::git_result).collect())
        .map_err(|error| format!("{error:#}"))
}

/// Pin or unpin one clipboard history item (`clip:<row id>`). The island and
/// launcher refresh through the same event a new capture raises.
#[tauri::command]
async fn clipboard_set_pinned(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    id: String,
    pinned: bool,
) -> Result<(), String> {
    let row: i64 = id
        .strip_prefix("clip:")
        .and_then(|row| row.parse().ok())
        .ok_or_else(|| "Unknown clipboard item.".to_string())?;
    let db_path = state.data_dir.join("index.db");
    run_blocking(move || ps_sources::clipboard::set_pinned(&db_path, row, pinned))
        .await?
        .map_err(|error| error.to_string())?;
    let _ = app.emit("clipboard:change", ());
    Ok(())
}

#[tauri::command]
async fn show_local_toast(
    state: tauri::State<'_, AppState>,
    title: String,
    body: String,
) -> Result<(), String> {
    let data_dir = state.data_dir.clone();
    run_blocking(move || {
        let db_path = data_dir.join("index.db");
        ps_sources::notifications::add_and_maybe_toast(&db_path, &title, &body, "Swoop", "local")
            .map(|_| ())
            .map_err(|_| "Couldn't store the notification.".to_string())
    })
    .await?
}

#[tauri::command]
async fn notifications_list(
    state: tauri::State<'_, AppState>,
) -> Result<Vec<ps_ipc::AppNotification>, String> {
    let data_dir = state.data_dir.clone();
    run_blocking(move || notification_feed(&data_dir.join("index.db"), 50)).await
}

#[tauri::command]
async fn notifications_dismiss(
    state: tauri::State<'_, AppState>,
    notification_id: String,
) -> Result<(), String> {
    if let Some(system_id) = notification_id.strip_prefix("win:") {
        let id: u32 = system_id
            .parse()
            .map_err(|_| "Unknown notification.".to_string())?;
        return run_blocking(move || {
            ps_windows::dismiss_system_notification(id)
                .map_err(|_| "Windows couldn't dismiss that notification.".to_string())
        })
        .await?;
    }
    let id: i64 = notification_id
        .parse()
        .map_err(|_| "Unknown notification.".to_string())?;
    let data_dir = state.data_dir.clone();
    run_blocking(move || {
        let db_path = data_dir.join("index.db");
        let _ = ps_sources::notifications::dismiss(&db_path, id);
    })
    .await
}

#[tauri::command]
async fn notifications_clear(state: tauri::State<'_, AppState>) -> Result<(), String> {
    let data_dir = state.data_dir.clone();
    run_blocking(move || {
        let db_path = data_dir.join("index.db");
        let _ = ps_sources::notifications::clear(&db_path);
        let _ = ps_windows::clear_system_notifications();
    })
    .await
}

#[tauri::command]
async fn get_preview(
    state: tauri::State<'_, AppState>,
    req: ps_ipc::PreviewRequest,
) -> Result<ps_ipc::PreviewPayload, String> {
    let permit = PreviewPermit::try_acquire()?;
    let engine = state.engine.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        engine.preview(&req)
    })
    .await
    .map_err(|e| format!("Preview task failed: {e}"))
}
const MAX_CONCURRENT_PREVIEWS: usize = 2;
static ACTIVE_PREVIEWS: AtomicUsize = AtomicUsize::new(0);
struct PreviewPermit;
impl PreviewPermit {
    fn try_acquire() -> Result<Self, String> {
        let mut active = ACTIVE_PREVIEWS.load(Ordering::Acquire);
        loop {
            if active >= MAX_CONCURRENT_PREVIEWS {
                return Err(
                    "Preview capacity is busy; wait for a preview to finish and try again.".to_string(),
                );
            }
            match ACTIVE_PREVIEWS.compare_exchange_weak(
                active,
                active + 1,
                Ordering::AcqRel,
                Ordering::Acquire,
            ) {
                Ok(_) => return Ok(Self),
                Err(current) => active = current,
            }
        }
    }
}
impl Drop for PreviewPermit {
    fn drop(&mut self) {
        ACTIVE_PREVIEWS.fetch_sub(1, Ordering::AcqRel);
    }
}

#[tauri::command]
async fn todos_import(state: tauri::State<'_, AppState>, items: Vec<ps_core::todo::TodoItem>, source: String) -> Result<(), String> {
    let path = state.data_dir.join("index.db");
    run_blocking(move || ps_core::todo::TodoStore::open(&path)?.import(&items, &source))
        .await?
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn todos_list(state: tauri::State<'_, AppState>) -> Result<Vec<ps_core::todo::TodoItem>, String> {
    let path = state.data_dir.join("index.db");
    run_blocking(move || ps_core::todo::TodoStore::open(&path)?.list())
        .await?
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn todos_save(app: AppHandle, state: tauri::State<'_, AppState>, item: ps_core::todo::TodoItem) -> Result<(), String> {
    let path = state.data_dir.join("index.db");
    run_blocking(move || ps_core::todo::TodoStore::open(&path)?.save(&item))
        .await?
        .map_err(|error| error.to_string())?;
    let _ = app.emit("todos:changed", ());
    Ok(())
}

#[tauri::command]
async fn todos_delete(app: AppHandle, state: tauri::State<'_, AppState>, id: String) -> Result<(), String> {
    let path = state.data_dir.join("index.db");
    run_blocking(move || ps_core::todo::TodoStore::open(&path)?.delete(&id))
        .await?
        .map_err(|error| error.to_string())?;
    let _ = app.emit("todos:changed", ());
    Ok(())
}

#[tauri::command]
async fn notes_list(state: tauri::State<'_, AppState>) -> Result<Vec<ps_core::note::NoteItem>, String> {
    let path = state.data_dir.join("index.db");
    run_blocking(move || ps_core::note::NoteStore::open(&path)?.list())
        .await?
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn notes_save(app: AppHandle, state: tauri::State<'_, AppState>, item: ps_core::note::NoteItem) -> Result<(), String> {
    let path = state.data_dir.join("index.db");
    run_blocking(move || ps_core::note::NoteStore::open(&path)?.save(&item))
        .await?
        .map_err(|error| error.to_string())?;
    let _ = app.emit("notes:changed", ());
    Ok(())
}

#[tauri::command]
async fn notes_delete(app: AppHandle, state: tauri::State<'_, AppState>, id: String) -> Result<(), String> {
    let path = state.data_dir.join("index.db");
    run_blocking(move || ps_core::note::NoteStore::open(&path)?.delete(&id))
        .await?
        .map_err(|error| error.to_string())?;
    let _ = app.emit("notes:changed", ());
    Ok(())
}

#[tauri::command]
fn agent_tasks(state: tauri::State<'_, AppState>, limit: Option<usize>) -> Vec<ps_agent::AgentTask> {
    state.agent_tasks.tasks(limit.unwrap_or(50).min(200))
}

#[tauri::command]
fn agent_task_tree(state: tauri::State<'_, AppState>, limit: Option<usize>) -> Vec<ps_agent::AgentTaskNode> {
    state.agent_tasks.tree(limit.unwrap_or(50).min(200))
}

#[tauri::command]
fn agent_task(state: tauri::State<'_, AppState>, task_id: String) -> Option<ps_agent::AgentTask> {
    state.agent_tasks.task(&task_id)
}

#[tauri::command]
fn agent_permissions(
    state: tauri::State<'_, AppState>,
    task_id: String,
) -> Option<ps_agent::AgentPermissionState> {
    state.agent_tasks.permissions(&task_id)
}

#[tauri::command]
fn agent_stop_all(state: tauri::State<'_, AppState>) -> Vec<ps_agent::AgentTask> {
    let tasks = state.agent_tasks.stop_all("user stopped all");
    if let Ok(mut slot) = state.pi_agent.lock() {
        for client in slot.drain(..) {
            client.shutdown();
        }
    }
    tasks
}

#[tauri::command]
fn agent_pause(state: tauri::State<'_, AppState>, task_id: String) -> Result<(), String> {
    state.agent_tasks.pause(&task_id).map_err(|e| e.to_string())
}

#[tauri::command]
fn agent_resume(state: tauri::State<'_, AppState>, task_id: String) -> Result<(), String> {
    state.agent_tasks.resume(&task_id).map_err(|e| e.to_string())
}

#[tauri::command]
fn list_monitors() -> Vec<MonitorInfo> {
    monitors::enumerate()
}

#[tauri::command]
async fn show_island(app: AppHandle) {
    show_island_window(&app);
}

#[tauri::command]
fn hide_island(app: AppHandle) {
    hide_island_window(&app);
}

#[tauri::command]
fn set_island_geometry(app: AppHandle, window: WebviewWindow, width: f64, height: f64) -> Result<(), String> {
    let width = width.clamp(240.0, 900.0);
    let height = height.clamp(40.0, 760.0);
    place_island(&app, &window, width, height);
    Ok(())
}

/// The mouse pulls the island off its place, as an orb.
#[tauri::command]
fn orb_grab() {
    hover::end_peek();
    orb::grab();
}

/// A picture for the orb, drawn by the page in the current theme.
#[tauri::command]
fn orb_face(name: String, width: usize, height: usize, unit: f64, rgba: String) -> Result<(), String> {
    orb::set_face(&name, width, height, unit, &rgba)
}

#[tauri::command]
fn app_info() -> serde_json::Value {
    serde_json::json!({
        "name": "Swoop",
        "version": env!("CARGO_PKG_VERSION"),
        "protocol": ps_ipc::PROTOCOL_VERSION,
        "dataSchema": ps_ipc::DATA_SCHEMA_VERSION,
        "platform": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "perfHooks": perf_hooks_enabled(),
        "deviceTier": ps_windows::device_tier().as_str(),
    })
}

/// Windows account name for the Home greeting, first letter capitalised.
#[tauri::command]
fn os_user_name() -> Option<String> {
    let name = std::env::var("USERNAME").ok()?;
    let mut chars = name.trim().chars();
    let first = chars.next()?;
    Some(first.to_uppercase().chain(chars).collect())
}

// ---------------------------------------------------------------------------
// OpenSky — native Windows computer-use harness commands
// ---------------------------------------------------------------------------

#[tauri::command]
fn opensky_status(state: tauri::State<'_, AppState>) -> ps_opensky::OpenSkyStatus {
    state.opensky.status()
}

#[tauri::command]
fn opensky_start(
    state: tauri::State<'_, AppState>,
    goal: String,
    config: Option<ps_opensky::OpenSkyConfig>,
) -> Result<ps_opensky::OpenSkyStatus, String> {
    let mut cfg = config.unwrap_or_default();
    // Fall back to saved OpenSky plugin settings when fields are left blank.
    if let Some(plugin) = plugins::list(&state.data_dir)
        .into_iter()
        .find(|p| p.manifest.id == "opensky")
    {
        if cfg.endpoint.trim().is_empty() {
            if let Some(v) = plugin.config.get("endpoint").and_then(|v| v.as_str()) {
                if !v.trim().is_empty() {
                    cfg.endpoint = v.trim().to_string();
                }
            }
        }
        if cfg.model.trim().is_empty() {
            if let Some(v) = plugin.config.get("model").and_then(|v| v.as_str()) {
                if !v.trim().is_empty() {
                    cfg.model = v.trim().to_string();
                }
            }
        }
        if cfg.api_key.trim().is_empty() {
            if let Some(v) = plugin.config.get("apiKey").and_then(|v| v.as_str()) {
                if !v.trim().is_empty() {
                    cfg.api_key = v.trim().to_string();
                }
            }
        }
        if let Some(v) = plugin.config.get("confirmSensitive").and_then(|v| v.as_bool()) {
            cfg.confirm_sensitive = v;
        }
    }
    state.opensky.start(goal, cfg).map_err(|e| e.to_string())
}

#[tauri::command]
fn opensky_steer(state: tauri::State<'_, AppState>, instruction: String) -> ps_opensky::OpenSkyStatus {
    state.opensky.steer(instruction)
}

#[tauri::command]
fn opensky_resume(state: tauri::State<'_, AppState>) -> ps_opensky::OpenSkyStatus {
    state.opensky.resume()
}

#[tauri::command]
fn opensky_stop(state: tauri::State<'_, AppState>) -> ps_opensky::OpenSkyStatus {
    state.opensky.stop()
}

#[tauri::command]
fn opensky_approve(state: tauri::State<'_, AppState>, approved: bool) -> ps_opensky::OpenSkyStatus {
    state.opensky.approve(approved)
}

#[tauri::command]
fn opensky_annotate(
    state: tauri::State<'_, AppState>,
    annotations: Vec<ps_opensky::OverlayAnnotation>,
) -> ps_opensky::OpenSkyStatus {
    state.opensky.annotate(annotations)
}

#[tauri::command]
fn opensky_clear_overlay(state: tauri::State<'_, AppState>) -> ps_opensky::OpenSkyStatus {
    state.opensky.clear_overlay()
}

#[tauri::command]
async fn opensky_snapshot(
    state: tauri::State<'_, AppState>,
    include_image: Option<bool>,
) -> Result<ps_opensky::DesktopSnapshot, String> {
    let svc = state.opensky.clone();
    let with_img = include_image.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || svc.snapshot(1280, with_img))
        .await
        .map_err(|e| format!("snapshot join: {e}"))?
        .map_err(|e| e.to_string())
}


fn main() {
    if std::env::args().any(|arg| arg == "--mcp") {
        let data_dir = ps_core::paths::v2_data_dir();
        if let Some(id) = std::env::args().skip_while(|arg| arg != "--mcp").nth(1) {
            connect::seen(&data_dir, &id);
        }
        mcp::serve(&data_dir, std::io::stdin().lock(), std::io::stdout().lock());
        return;
    }
    if std::env::args().any(|arg| arg == "--remove-cli") {
        cli::remove(&ps_core::paths::v2_data_dir());
        let _ = register_plugin_files(false);
        return;
    }
    // For the Store's maintainers: Swoop.exe --pack <folder with a plugin> <file.swoop>
    if let Some([from, to]) = std::env::args().skip_while(|arg| arg != "--pack").skip(1).collect::<Vec<_>>().first_chunk() {
        if let Err(error) = image::save_folder(&ps_core::paths::v2_data_dir(), Path::new(from), Path::new(to)) {
            // Swoop has no console of its own, so the reason goes next to the file.
            let _ = std::fs::write(format!("{to}.error.txt"), error);
            std::process::exit(1);
        }
        return;
    }
    tauri::Builder::default()
        .register_uri_scheme_protocol("pscard", |ctx, request| plugin_card_response(ctx.app_handle(), request.uri().path()))
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if let Some(file) = plugin_file_in(&args) {
                dispatch_window_action(app, move |app| show_plugin_file(app, file));
                return;
            }
            // Started quietly while already open (by the command line, or at sign-in): show nothing.
            if !args.iter().any(|arg| arg == AUTOSTART_ARG) {
                dispatch_window_action(app, show_primary_launcher);
            }
        }))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        // The launcher's chord (or a startup fallback) wins; then Swoop's agent, then quick note.
                        let settings = app.state::<AppState>().engine.settings();
                        let pressed = shortcut.id();
                        let is = |accel: &str| {
                            accel.parse::<tauri_plugin_global_shortcut::Shortcut>().map(|s| s.id() == pressed).unwrap_or(false)
                        };
                        let action: fn(&AppHandle) = if is(&settings.hotkey) {
                            toggle_primary_launcher
                        } else if is(&settings.pai_hotkey) {
                            open_agent
                        } else if is(&settings.note_hotkey) {
                            open_quick_note
                        } else if let Some((card, _)) = settings.card_hotkeys.iter().find(|(_, keys)| is(keys)) {
                            let card = card.clone();
                            dispatch_window_action(app, move |app| {
                                open_island_card(app, serde_json::json!({ "do": "card", "card": card, "toggle": true }))
                            });
                            return;
                        } else {
                            toggle_primary_launcher
                        };
                        dispatch_window_action(app, action);
                    }
                })
                .build(),
        )
        .setup(|app| {
            let verbose = std::env::var_os("SWOOP_VERBOSE").is_some();
            let step = |name: &str| {
                if verbose {
                    eprintln!("[setup] {name}");
                }
            };
            step("engine: opening");
            let data_dir = ps_core::paths::v2_data_dir();
            // Clipboard history lasts one session: unpinned items are cleared at every start.
            let _ = ps_sources::clipboard::clear_unpinned(&data_dir.join("index.db"));
            let config = engine_config(data_dir.clone());
            let engine = Arc::new(Engine::open(config).map_err(|e| format!("engine init: {e}"))?);
            let clip_app = app.handle().clone();
            engine.set_clipboard_change_callback(Arc::new(move || {
                let _ = clip_app.emit("clipboard:change", ());
            }));
            let settings = engine.settings();
            if settings.launcher.island.cards.iter().any(|c| c.id == ps_ipc::IslandCardId::Clipboard && c.enabled)
                && !settings.privacy.clipboard_history
            {
                let mut privacy = settings.privacy;
                privacy.clipboard_history = true;
                let mut patch = ps_ipc::SettingsPatch::default();
                patch.privacy = Some(privacy);
                let _ = engine.update_settings(patch);
            }
            let agent_task_app = app.handle().clone();
            let mut agent_redactions: Vec<String> = Vec::new();
            for key in [
                "OPENAI_API_KEY",
                "ANTHROPIC_API_KEY",
                "GEMINI_API_KEY",
                "GOOGLE_API_KEY",
                "OPENROUTER_API_KEY",
                "DEEPSEEK_API_KEY",
                "AZURE_OPENAI_API_KEY",
                "XAI_API_KEY",
                "GROQ_API_KEY",
            ] {
                if let Ok(value) = std::env::var(key) {
                    if value.len() >= 8 {
                        agent_redactions.push(value);
                    }
                }
            }
            let agent_tasks = Arc::new(
                ps_agent::AgentTaskService::open(&data_dir, agent_redactions)
                    .map_err(|e| format!("agent task store: {e}"))?
                    .with_listener(Arc::new(move |task: &ps_agent::AgentTask| {
                        let _ = agent_task_app.emit("agent:task", task);
                    })),
            );
            let opensky = Arc::new(ps_opensky::OpenSkyService::new());
            let opensky_app = app.handle().clone();
            opensky.set_event_sink(Arc::new(move |event: ps_opensky::OpenSkyEvent| {
                let _ = opensky_app.emit("opensky:event", &event);
            }));
            auto_update_check(app.handle().clone(), engine.clone(), data_dir.clone());
            // Removed features: delete what earlier builds left in the data folder (usage counts,
            // the Google sign-in token, the speech key).
            for leftover in ["usage.json", "google-calendar.json", "agent/voice.json"] {
                let _ = std::fs::remove_file(data_dir.join(leftover));
            }
            let program_app = app.handle().clone();
            let programs = plugin_program::Programs::new(
                data_dir.clone(),
                Box::new(move |id, event, data| {
                    let _ = program_app.emit("plugin:program", serde_json::json!({ "id": id, "event": event, "data": data }));
                }),
            );
            cli::listen(app.handle().clone(), &data_dir);
            app.manage(AppState {
                programs,
                engine: engine.clone(),
                data_dir,
                pi_agent: Mutex::new(Vec::new()),
                agent_tasks,
                opensky,
            });
            if perf_hooks_enabled() {
                start_ui_stall_probe(app.handle());
            }

            step("hotkey: registering");
            let shortcut = app.state::<AppState>().engine.settings().hotkey;
            let mut active_hotkey = shortcut.clone();
            if let Err(err) = register_launcher(app.handle(), &shortcut) {
                eprintln!("[setup] global shortcut '{shortcut}' could not be registered: {err}");
                let mut registered = false;
                for fallback in HOTKEY_FALLBACKS {
                    if app.global_shortcut().register(fallback).is_ok() {
                        active_hotkey = fallback.to_string();
                        registered = true;
                        eprintln!("[setup] registered fallback global shortcut: {fallback}");
                        break;
                    }
                }
                if registered {
                    let _ = ps_windows::show_toast(
                        "Swoop",
                        &format!("'{shortcut}' is in use by another app (e.g. PowerToys). Press '{active_hotkey}' to search."),
                    );
                }
            }

            register_extra_hotkeys(app.handle(), &active_hotkey, &app.state::<AppState>().engine.settings());
            step("tray: building");
            if let Err(err) = build_tray(app.handle(), &active_hotkey) {
                eprintln!("[setup] warning: could not create system tray icon: {err}");
            }

            // What became of the user's published plugins, and what waits for a reviewer. Someone
            // who never published anything is never asked about.
            let news_app = app.handle().clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_secs(60));
                if account::expects_news(&news_app.state::<AppState>().data_dir) {
                    let _ = account_news(&news_app);
                }
                std::thread::sleep(std::time::Duration::from_secs(3600));
            });

            // Plugins created through `Swoop.exe --mcp` load without a restart.
            let plugin_app = app.handle().clone();
            std::thread::spawn(move || {
                let (data_dir, programs) = {
                    let state = plugin_app.state::<AppState>();
                    (state.data_dir.clone(), state.programs.clone())
                };
                if let Ok(mut seen) = PLUGINS_SEEN.lock() {
                    *seen = plugins::folder_stamp(&data_dir);
                }
                programs.sync();
                // Packing can take a while, and starting Swoop comes first.
                let packing = programs.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(if cfg!(debug_assertions) { 2 } else { 20 }));
                    packing.pack();
                });
                loop {
                    std::thread::sleep(std::time::Duration::from_secs(2));
                    programs.sweep(plugin_app.get_webview_window("island").is_some_and(|win| win.is_visible().unwrap_or(false)));
                    shot::answer(&data_dir, |manifest, files| shot::take(&plugin_app, manifest, files));
                    let now = plugins::folder_stamp(&data_dir);
                    if PLUGINS_SEEN.lock().is_ok_and(|mut seen| std::mem::replace(&mut *seen, now) != now) {
                        let _ = plugin_app.emit("plugins:changed", ());
                        programs.sync();
                        let packing = programs.clone();
                        std::thread::spawn(move || packing.pack());
                    }
                    // An AI app made one: ask right away, on the island.
                    if let Some((id, update)) = plugins::take_made(&data_dir) {
                        open_island_card(&plugin_app, serde_json::json!({ "do": "made", "id": id, "update": update }));
                    }
                }
            });

            step("windows: creating in background");
            let window_app = app.handle().clone();
            let first_run = !engine.settings().onboarding_complete;
            if first_run {
                plugins::seed_fresh_install(&app.state::<AppState>().data_dir);
            }
            // A copy with its own data folder (portable, tests) leaves the sign-in entry alone.
            if std::env::var_os("SWOOP_DATA_DIR").is_none() {
                sync_launch_at_login(engine.settings().launch_at_login);
                if let Err(error) = register_plugin_files(true) {
                    eprintln!("[setup] .swoop files won't open with a double-click: {error}");
                }
            }
            // Started by Windows at sign-in: get the windows ready but show nothing.
            let autostart = std::env::args().any(|arg| arg == AUTOSTART_ARG) || started_by_startup_task();
            std::thread::spawn(move || {
                if first_run || autostart {
                    // Onboarding shows first; a sign-in start only prewarms the windows.
                    if first_run {
                        show_main_window(&window_app);
                    }
                    if let Err(err) = create_windows(&window_app) {
                        eprintln!("[setup] failed to create launcher window: {err}");
                    }
                } else if let Some(file) = plugin_file_in(&std::env::args().collect::<Vec<_>>()) {
                    show_plugin_file(&window_app, file);
                } else {
                    show_primary_launcher(&window_app);
                }
            });
            #[cfg(windows)]
            trim_idle_memory_loop(app.handle().clone());
            #[cfg(windows)]
            hover::watch(app.handle().clone());
            #[cfg(windows)]
            orb::start(app.handle());
            step("setup: complete");

            // Start scanners after windows exist so the launcher is usable while
            // indexing warms up. Never blocks the UI thread.
            let engine_for_bg = engine.clone();
            std::thread::spawn(move || engine_for_bg.spawn_background());

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            search,
            open_result,
            confirm_native_action,
            get_status,
            get_settings,
            update_settings,
            get_activity,
            get_onboarding,
            complete_onboarding,
            get_ocr_engines,
            download_ocr_engine,
            install_tesseract_ocr,
            open_windows_language_settings,
            pick_folder,
            pick_files,
            airdrop::airdrop_devices,
            airdrop::airdrop_start,
            airdrop::airdrop_files,
            airdrop::airdrop_send,
            airdrop::airdrop_transfer,
            airdrop::airdrop_cancel,
            paste_files,
            picture,
            update_check,
            update_install,
            plugins_list,
            plugin_source,
            plugin_set_enabled,
            plugin_set_config,
            plugin_install,
            plugin_file,
            plugin_file_new,
            plugin_file_pick,
            plugin_file_install,
            plugin_save,
            plugin_store_list,
            plugin_store_install,
            plugin_store_beta,
            plugin_publish,
            account,
            account_check,
            edge_ui::edit_menu,
            #[cfg(feature = "developer")]
            developer::review_open,
            #[cfg(feature = "developer")]
            developer::review_decide,
            #[cfg(feature = "developer")]
            developer::review_try,
            #[cfg(feature = "developer")]
            developer::store_remove,
            #[cfg(feature = "developer")]
            developer::developer_log,
            #[cfg(feature = "developer")]
            developer::developer_restart,
            #[cfg(feature = "developer")]
            developer::developer_folder,
            #[cfg(feature = "developer")]
            developer::developer_inspect,
            #[cfg(feature = "developer")]
            developer::developer_reload,
            #[cfg(feature = "developer")]
            developer::developer_check,
            #[cfg(feature = "developer")]
            developer::developer_trying,
            #[cfg(feature = "developer")]
            developer::developer_try,
            plugin_uninstall,
            plugin_create,
            plugin_draft,
            plugin_versions,
            plugin_restore,
            plugin_fetch,
            plugin_program_open,
            plugin_program_call,
            plugin_install_language,
            plugin_log_error,
            ai_apps,
            ai_connect,
            ai_test,
            ai_setup,
            card_edits,
            themes,
            theme_use,
            theme_make,
            theme_remove,
            orb_grab,
            orb_face,
            card_edit,
            control_set_mic_muted,
            get_live_controls,
            control_set_airplane,
            control_set_night_light,
            control_set_keep_awake,
            control_quick_action,
            index_command,
            set_launcher_geometry,
            list_monitors,
            show_island,
            hide_island,
            set_island_geometry,
            hide_launcher,
            launcher_hidden,
            show_launcher,
            show_main,
            quit_app,
            set_hotkey,
            win_key_ask,
            agent_status,
            agent_models,
            pi_install_status,
            pi_install_plan,
            pi_install,
            pi_install_cancel,
            pi_connect,
            pi_providers,
            pi_provider_save,
            pi_endpoint_save,
            pi_provider_remove,
            swoop_ai::swoop_ai_status,
            swoop_ai::swoop_ai_sources,
            swoop_ai::swoop_ai_connect,
            swoop_ai::swoop_ai_sign_in,
            agent_tasks,
            agent_delete,
            agent_rename,
            todos_list,
            todos_import,
            todos_save,
            todos_delete,
            notes_list,
            notes_save,
            notes_delete,
            agent_task_tree,
            agent_task,
            agent_permissions,
            agent_stop_all,
            agent_pause,
            agent_resume,
            agent_start,
            agent_cancel,
            agent_approve,
            agent_stop,
            perf_mark,
            get_preview,
            get_controls_status,
            control_set_wifi,
            control_set_bluetooth,
            control_connect_wifi,
            control_open_settings,
            system_open_settings_uri,
            system_set_dark_mode,
            system_set_resolution,
            control_set_volume,
            control_set_muted,
            control_set_brightness,
            control_set_audio_output,
            control_media,
            clipboard_set_pinned,
            git_branch_commits,
            get_media_session,
            show_local_toast,
            notifications_list,
            notifications_dismiss,
            notifications_clear,
            app_info,
            os_user_name,
            opensky_status,
            opensky_start,
            opensky_steer,
            opensky_resume,
            opensky_stop,
            opensky_approve,
            opensky_annotate,
            opensky_clear_overlay,
            opensky_snapshot,
            cli::cli_take,
            cli::cli_done,
            cli::cli_tool,
            cli::cli_look,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Swoop")
        .run(|app_handle, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                if let Some(state) = app_handle.try_state::<AppState>() {
                    state.programs.close();
                    state.opensky.stop();
                    state.opensky.clear_overlay();
                    if let Ok(mut slot) = state.pi_agent.lock() {
                        for client in slot.drain(..) {
                            client.shutdown();
                        }
                    }

                }
            }
        });
}

#[cfg(test)]
mod ui_scale_tests {
    use super::ui_scale;

    #[test]
    fn the_ui_looks_the_same_size_on_small_and_big_screens() {
        assert_eq!(ui_scale(1536.0, 864.0), 1.0); // 1080p laptop at 125%
        assert!(ui_scale(1366.0, 768.0) < 1.0); // small laptop: smaller
        assert_eq!(ui_scale(1872.0, 1200.0), 1.0); // 2880x1800 at 150%: as designed, not enlarged
        assert_eq!(ui_scale(2560.0, 1440.0), 1.0); // big monitor: Windows scaling handles it
        assert_eq!(ui_scale(1024.0, 600.0), 0.85); // never tiny
    }
}

#[cfg(test)]
mod window_creation_regression_tests {
    use super::*;
    #[test]
    fn same_chord_ignores_spelling_and_order() {
        assert!(same_chord("Shift+Alt+Space", "Alt+Shift+Space"));
        assert!(same_chord("alt+shift+space", "Alt+Shift+Space"));
        assert!(!same_chord("Alt+Space", "Alt+Shift+Space"));
    }
    #[test]
    fn default_settings_pass_validation_with_every_card() {
        // Regression: a hard-coded "8 cards" check rejected every settings save once
        // Weather and Swoop's agent made it 10.
        assert_eq!(validate_settings(&Settings::default()), Ok(()));
    }

    #[test]
    fn lazy_window_creation_stays_off_sync_commands_and_ui_callbacks() {
        let source = include_str!("main.rs");
        for command in ["update_settings", "show_launcher", "show_main", "show_island"] {
            assert!(source.contains(&format!("async fn {command}(")));
        }
        assert!(source.contains("dispatch_window_action(app, show_main_window)"));
        assert!(source.contains("dispatch_window_action(app, show_primary_launcher)"));
        assert!(source.contains("dispatch_window_action(tray.app_handle(), toggle_primary_launcher)"));
        assert!(source.contains("dispatch_window_action(app, toggle_primary_launcher)"));
    }

    #[test]
    fn startup_prewarms_off_setup_thread_and_prioritizes_onboarding() {
        let source = include_str!("main.rs");
        let worker = source
            .split("let window_app = app.handle().clone();")
            .nth(1)
            .unwrap();
        assert!(
            worker.find("std::thread::spawn(move ||").unwrap()
                < worker.find("create_windows(&window_app)").unwrap()
        );
        assert!(
            worker.find("show_main_window(&window_app)").unwrap()
                < worker.find("create_windows(&window_app)").unwrap()
        );
    }
    #[test]
    fn preview_permits_are_bounded_and_released_after_unwind() {
        let permits: Vec<_> = (0..MAX_CONCURRENT_PREVIEWS)
            .map(|_| PreviewPermit::try_acquire().unwrap())
            .collect();
        assert!(PreviewPermit::try_acquire().is_err());
        drop(permits);
        assert!(PreviewPermit::try_acquire().is_ok());

        let panic_result = std::panic::catch_unwind(|| {
            let _permit = PreviewPermit::try_acquire().unwrap();
            panic!("simulated preview panic");
        });
        assert!(panic_result.is_err());
        assert!(PreviewPermit::try_acquire().is_ok());
    }
}
