//! Opens the island when the mouse rests on its bar or orb, or against the top edge where it
//! lives, and closes it when the mouse leaves. A thread looks at the cursor's position a few times
//! a second: messages about the mouse get lost when windows come and go under it.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

/// Where the island's surface is (or will open), in physical pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Surface {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    /// Attached to the top of the screen: the only place with an edge to rest against.
    pub attached: bool,
    pub scale: f64,
}

static SURFACE: Mutex<Option<Surface>> = Mutex::new(None);
/// Open because of the mouse alone: it closes again when the mouse leaves.
static PEEKING: AtomicBool = AtomicBool::new(false);

const TICK: Duration = Duration::from_millis(100);
/// How long the mouse has to rest on the edge.
const OPEN_TICKS: u32 = 3;
/// The island stays this long after a key was typed in it, wherever the mouse is.
const TYPING: Duration = Duration::from_secs(2);

pub fn placed(surface: Surface) {
    if let Ok(mut slot) = SURFACE.lock() {
        *slot = Some(surface);
    }
}

pub fn begin_peek() {
    PEEKING.store(true, Ordering::SeqCst);
}

pub fn end_peek() {
    PEEKING.store(false, Ordering::SeqCst);
}

impl Surface {
    /// The strip of the screen edge that opens the island: as wide as its smallest shape.
    fn is_edge(&self, x: f64, y: f64) -> bool {
        self.attached && (x - self.x - self.width / 2.0).abs() <= 100.0 * self.scale && (0.0..=2.0).contains(&(y - self.y))
    }

    fn is_inside(&self, x: f64, y: f64) -> bool {
        let slack = 16.0 * self.scale;
        x >= self.x - slack && x <= self.x + self.width + slack && y >= self.y - slack && y <= self.y + self.height + slack
    }
}

/// What one look at the mouse means.
#[derive(Debug, PartialEq)]
enum Step {
    Nothing,
    Open,
    Close,
}

/// What the user set about leaving, and whether something needs the island just now.
#[derive(Clone, Copy)]
struct Leaving {
    closes: bool,
    ticks: u32,
    /// Typing in it, choosing a file, or in a list that hangs out of it.
    busy: bool,
}

/// Counts how long the mouse rested. After the island closes, or a click on the edge, the
/// mouse has to leave the edge before it can open the island again.
#[derive(Default)]
struct Watch {
    ticks: u32,
    spent: bool,
    /// The mouse has been on the open island: opened with the keyboard, it waits for the mouse.
    visited: bool,
    /// The mouse left the open island and it is closing: coming back is a new visit.
    left: bool,
}

/// What the mouse does at one moment.
#[derive(Clone, Copy)]
struct Mouse {
    at: (f64, f64),
    /// On the resting bar or orb.
    on_orb: bool,
    /// A button is down, or the orb is being carried.
    pressed: bool,
}

impl Watch {
    fn look(&mut self, surface: &Surface, Mouse { at: (x, y), on_orb, pressed }: Mouse, visible: bool, peeking: bool, leaving: Leaving) -> Step {
        let inside = surface.is_inside(x, y);
        self.visited = visible && (self.visited || inside);
        let counting = if visible {
            (peeking || (leaving.closes && self.visited)) && !pressed && !inside && !leaving.busy
        } else {
            on_orb || surface.is_edge(x, y)
        };
        self.left &= visible;
        if visible {
            self.spent = inside && !self.left;
        } else if counting && pressed {
            self.spent = true;
        } else if !counting {
            self.spent = false;
        }
        if !counting || (!visible && self.spent) {
            self.ticks = 0;
            return Step::Nothing;
        }
        self.ticks += 1;
        if self.ticks < if visible { leaving.ticks } else { OPEN_TICKS } {
            return Step::Nothing;
        }
        self.ticks = 0;
        self.spent = !visible;
        self.left = visible;
        if visible { Step::Close } else { Step::Open }
    }
}

#[cfg(windows)]
pub fn watch(app: tauri::AppHandle) {
    use tauri::Manager;
    use windows::Win32::Foundation::POINT;
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
    use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;

    std::thread::spawn(move || {
        let mut watch = Watch::default();
        let mut typed = std::time::Instant::now();
        loop {
            std::thread::sleep(TICK);
            let Some(surface) = SURFACE.lock().ok().and_then(|slot| *slot) else { continue };
            let Some(island) = app.get_webview_window(crate::ISLAND_LABEL) else { continue };
            let mut at = POINT::default();
            // Fails on the lock screen.
            if unsafe { GetCursorPos(&mut at) }.is_err() {
                continue;
            }
            let pressed = unsafe { GetAsyncKeyState(VK_LBUTTON.0 as i32) < 0 || GetAsyncKeyState(VK_RBUTTON.0 as i32) < 0 };
            let visible = island.hwnd().is_ok_and(|hwnd| unsafe {
                windows::Win32::UI::WindowsAndMessaging::IsWindowVisible(windows::Win32::Foundation::HWND(hwnd.0 as _)).as_bool()
            });
            let at = (f64::from(at.x), f64::from(at.y));
            let mut leaving = Leaving { closes: true, ticks: 1, busy: false };
            if visible && !surface.is_inside(at.0, at.1) {
                let island_settings = app.state::<crate::AppState>().engine.settings().launcher.island;
                if island.is_focused().unwrap_or(false) && typing() {
                    typed = std::time::Instant::now();
                }
                leaving = Leaving {
                    closes: island_settings.close_on_leave,
                    ticks: (island_settings.close_delay_ms / TICK.as_millis() as u32).clamp(1, 100),
                    busy: typed.elapsed() < TYPING || crate::PICKING.load(Ordering::SeqCst) || crate::shot::TAKING.load(Ordering::SeqCst) > 0 || on_popup(&island),
                };
            }
            let mouse = Mouse { at, on_orb: crate::orb::is_on(at.0, at.1) || crate::orb::carried(), pressed: pressed || crate::orb::carried() };
            match watch.look(&surface, mouse, visible, PEEKING.load(Ordering::SeqCst), leaving) {
                Step::Nothing => {}
                Step::Open => {
                    let wanted = app.state::<crate::AppState>().engine.settings().launcher.island.open_on_hover;
                    if wanted && !busy() {
                        crate::open_island_window(&app, true);
                    }
                }
                Step::Close => {
                    end_peek();
                    crate::dismiss_island(&island);
                }
            }
        }
    });
}

/// Any key but the mouse's buttons is down.
#[cfg(windows)]
fn typing() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;
    (0x08..=0xFE).any(|key| unsafe { GetAsyncKeyState(key) } < 0)
}

/// The mouse is on a list or menu the island's page opened: the browser draws those in a window
/// of its own, that can hang out of the island.
#[cfg(windows)]
fn on_popup(island: &tauri::WebviewWindow) -> bool {
    use windows::Win32::Foundation::{HWND, POINT};
    use windows::Win32::UI::WindowsAndMessaging::{GetAncestor, GetCursorPos, GetWindow, GetWindowThreadProcessId, WindowFromPoint, GA_ROOT, GW_CHILD};
    let owner = |window: HWND| {
        let mut pid = 0;
        unsafe { GetWindowThreadProcessId(window, Some(&mut pid)) };
        pid
    };
    let Ok(handle) = island.hwnd() else { return false };
    unsafe {
        let mut at = POINT::default();
        let _ = GetCursorPos(&mut at);
        let page = GetWindow(HWND(handle.0 as _), GW_CHILD).and_then(|holder| GetWindow(holder, GW_CHILD)).map_or(0, owner);
        page != 0 && page != std::process::id() && owner(GetAncestor(WindowFromPoint(at), GA_ROOT)) == page
    }
}

/// A game, a film or a presentation has the whole screen.
#[cfg(windows)]
pub fn busy() -> bool {
    use windows::Win32::UI::Shell::{SHQueryUserNotificationState, QUNS_BUSY, QUNS_NOT_PRESENT, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN};
    unsafe { SHQueryUserNotificationState() }
        .is_ok_and(|state| [QUNS_NOT_PRESENT, QUNS_BUSY, QUNS_RUNNING_D3D_FULL_SCREEN, QUNS_PRESENTATION_MODE].contains(&state))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rests_open_leaving_closes_and_clicks_are_left_alone() {
        let surface = Surface { x: 700.0, y: -1.0, width: 500.0, height: 300.0, attached: true, scale: 1.0 };
        let (edge, away) = ((950.0, 0.0), (950.0, 600.0));
        let mut watch = Watch::default();
        let leaving = Leaving { closes: true, ticks: 5, busy: false };
        let mut run = |at, pressed, visible, peeking, times: u32| -> Vec<Step> {
            (0..times).map(|_| watch.look(&surface, Mouse { at, on_orb: false, pressed }, visible, peeking, leaving)).filter(|s| *s != Step::Nothing).collect()
        };
        assert!(run(edge, false, false, false, 2).is_empty(), "passing by does nothing");
        assert_eq!(run(edge, false, false, false, 1), [Step::Open]);
        assert!(run(edge, false, true, true, 20).is_empty(), "stays while the mouse is on it");
        assert_eq!(run(away, false, true, true, 5), [Step::Close]);
        run(away, false, false, false, 1);
        assert!(run(away, false, true, false, 30).is_empty(), "opened with the keyboard: waits for the mouse");
        run(edge, false, true, false, 3);
        assert_eq!(run(away, false, true, false, 5), [Step::Close], "clicked or not, leaving closes it");
        run(away, false, false, false, 1);
        assert!(run(edge, false, true, false, 1).is_empty());
        assert!(run(edge, false, false, false, 9).is_empty(), "closed with the mouse still there");
        run(away, false, false, false, 1);
        run(edge, true, false, false, 1);
        assert!(run(edge, false, false, false, 9).is_empty(), "a click on the edge was for the app under it");
        run((200.0, 0.0), false, false, false, 9);
        assert_eq!(run(edge, false, false, false, 3), [Step::Open]);
    }

    /// Coming back while it is still closing used to do nothing until the mouse left once more.
    #[test]
    fn coming_back_opens_it_again_and_so_does_a_bar_on_any_edge() {
        let surface = Surface { x: 700.0, y: 400.0, width: 500.0, height: 300.0, attached: false, scale: 1.0 };
        let leaving = Leaving { closes: true, ticks: 2, busy: false };
        let (on, off) = (Mouse { at: (1190.0, 500.0), on_orb: true, pressed: false }, Mouse { at: (0.0, 0.0), on_orb: false, pressed: false });
        let mut watch = Watch::default();
        let mut run = |mouse, visible, times: u32| (0..times).map(|_| watch.look(&surface, mouse, visible, true, leaving)).filter(|s| *s != Step::Nothing).collect::<Vec<_>>();
        assert_eq!(run(on, false, 3), [Step::Open]);
        run(on, true, 2);
        assert_eq!(run(off, true, 2), [Step::Close]);
        assert!(run(on, true, 2).is_empty(), "back while it is closing");
        assert_eq!(run(on, false, 3), [Step::Open]);
        run(on, true, 2);
        assert!(run(on, false, 9).is_empty(), "closed with Escape under the mouse: stays closed");
        run(off, false, 1);
        run(Mouse { pressed: true, ..on }, false, 4);
        assert!(run(on, false, 9).is_empty(), "dropped there: stays closed");
    }

    #[test]
    fn it_stays_while_it_is_needed_or_told_to() {
        let surface = Surface { x: 700.0, y: 0.0, width: 500.0, height: 300.0, attached: false, scale: 1.0 };
        let closes = |leaving: Leaving, pressed: bool| {
            let mut watch = Watch::default();
            watch.look(&surface, Mouse { at: (800.0, 100.0), on_orb: false, pressed: false }, true, false, leaving);
            (0..20).any(|_| watch.look(&surface, Mouse { at: (0.0, 0.0), on_orb: false, pressed }, true, false, leaving) == Step::Close)
        };
        let leaving = Leaving { closes: true, ticks: 3, busy: false };
        assert!(closes(leaving, false));
        assert!(!closes(leaving, true), "dragging something out of it");
        assert!(!closes(Leaving { busy: true, ..leaving }, false), "typing");
        assert!(!closes(Leaving { closes: false, ..leaving }, false), "switched off");
        assert!(!closes(Leaving { ticks: 30, ..leaving }, false), "a longer wait");
    }
}
