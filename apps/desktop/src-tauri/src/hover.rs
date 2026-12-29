//! Opens the island when the mouse rests against the screen edge where it lives.
//! The island is hidden then, so nothing of ours is under the cursor to receive an event:
//! a thread looks at the cursor's position a few times a second instead.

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
/// How long the mouse has to rest on the edge, and then be away again.
const OPEN_TICKS: u32 = 3;
const CLOSE_TICKS: u32 = 5;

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

/// Counts how long the mouse rested. After the island closes, or a click on the edge, the
/// mouse has to leave the edge before it can open the island again.
#[derive(Default)]
struct Watch {
    ticks: u32,
    spent: bool,
}

impl Watch {
    fn look(&mut self, surface: &Surface, (x, y): (f64, f64), pressed: bool, visible: bool, peeking: bool) -> Step {
        let counting = if visible { peeking && !pressed && !surface.is_inside(x, y) } else { surface.is_edge(x, y) };
        if visible || (counting && pressed) {
            self.spent = true;
        } else if !counting {
            self.spent = false;
        }
        if !counting || (!visible && self.spent) {
            self.ticks = 0;
            return Step::Nothing;
        }
        self.ticks += 1;
        if self.ticks < if visible { CLOSE_TICKS } else { OPEN_TICKS } {
            return Step::Nothing;
        }
        self.ticks = 0;
        self.spent = true;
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
            match watch.look(&surface, (at.x as f64, at.y as f64), pressed, visible, PEEKING.load(Ordering::SeqCst)) {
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
        let mut run = |at, pressed, visible, peeking, times: u32| -> Vec<Step> {
            (0..times).map(|_| watch.look(&surface, at, pressed, visible, peeking)).filter(|s| *s != Step::Nothing).collect()
        };
        assert!(run(edge, false, false, false, 2).is_empty(), "passing by does nothing");
        assert_eq!(run(edge, false, false, false, 1), [Step::Open]);
        assert!(run(edge, false, true, true, 20).is_empty(), "stays while the mouse is on it");
        assert_eq!(run(away, false, true, true, 5), [Step::Close]);
        assert!(run(edge, false, true, false, 9).is_empty() && run(away, false, true, false, 9).is_empty(), "opened by keyboard: not ours");
        assert!(run(edge, false, false, false, 9).is_empty(), "closed with the mouse still there");
        run(away, false, false, false, 1);
        run(edge, true, false, false, 1);
        assert!(run(edge, false, false, false, 9).is_empty(), "a click on the edge was for the app under it");
        run((200.0, 0.0), false, false, false, 9);
        assert_eq!(run(edge, false, false, false, 3), [Step::Open]);
    }
}
