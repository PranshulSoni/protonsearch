//! The Windows key on its own opens Swoop instead of the Start menu.
//!
//! Windows doesn't let a program register that key, so this listens for it. Only a tap alone is
//! ours: Win+E, Win+L and all the others stay as they are, and so does Ctrl+Esc for the Start
//! menu. While an app that runs as administrator is in front Windows shows us no keys, and the
//! key is its own again; so it is as soon as Swoop quits.

/// How this shortcut is saved.
pub const NAME: &str = "Win";

pub fn is(shortcut: &str) -> bool {
    shortcut.trim().eq_ignore_ascii_case(NAME)
}

#[derive(Default)]
struct Watch {
    held: bool,
    alone: bool,
}

impl Watch {
    /// `fresh`: the Windows key was up until now, by Windows' own account; its release can be
    /// missed (on the lock screen), and holding it repeats it. `with`: Ctrl, Alt or Shift is held.
    /// True when this release ends a tap.
    fn look(&mut self, win: bool, down: bool, fresh: bool, with: bool) -> bool {
        match (win, down) {
            (true, true) if !self.held || fresh => (self.held, self.alone) = (true, !with),
            (true, false) => {
                let before = std::mem::take(self);
                return before.held && before.alone;
            }
            (false, true) => self.alone = false,
            _ => {}
        }
        false
    }
}

#[cfg(windows)]
pub use native::{ask, use_it};

#[cfg(windows)]
mod native {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Mutex, OnceLock};
    use tauri::{AppHandle, Emitter};
    use windows::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY, VK_CONTROL, VK_LWIN, VK_MENU, VK_RWIN, VK_SHIFT,
    };
    use windows::Win32::UI::WindowsAndMessaging::*;

    static APP: OnceLock<AppHandle> = OnceLock::new();
    static ON: AtomicBool = AtomicBool::new(false);
    /// The settings are waiting for a new shortcut: a tap is an answer, not a command.
    static ASKING: AtomicBool = AtomicBool::new(false);
    static LISTENING: Mutex<bool> = Mutex::new(false);
    static WATCH: Mutex<Watch> = Mutex::new(Watch { held: false, alone: false });
    /// No keyboard has this key, and no program does anything with it.
    const MASK: VIRTUAL_KEY = VIRTUAL_KEY(0xE8);

    pub fn use_it(app: &AppHandle, on: bool) -> Result<(), String> {
        ON.store(on, Ordering::SeqCst);
        if on { listen(app) } else { Ok(()) }
    }

    pub fn ask(app: &AppHandle, on: bool) -> Result<(), String> {
        ASKING.store(on, Ordering::SeqCst);
        if on { listen(app) } else { Ok(()) }
    }

    /// From the first time it is needed until Swoop quits.
    fn listen(app: &AppHandle) -> Result<(), String> {
        let _ = APP.set(app.clone());
        let mut listening = LISTENING.lock().map_err(|e| e.to_string())?;
        if *listening {
            return Ok(());
        }
        let (tell, heard) = std::sync::mpsc::channel();
        std::thread::spawn(move || unsafe {
            let hook = SetWindowsHookExW(WH_KEYBOARD_LL, Some(on_key), None, 0);
            let _ = tell.send(hook.as_ref().map(|_| ()).map_err(|e| e.to_string()));
            if hook.is_err() {
                return;
            }
            let mut message = MSG::default();
            while GetMessageW(&mut message, None, 0, 0).as_bool() {
                DispatchMessageW(&message);
            }
        });
        heard.recv().map_err(|e| e.to_string())??;
        *listening = true;
        Ok(())
    }

    /// Asked, and the question is in front: nobody is left without their key by a hidden window.
    unsafe fn asking() -> bool {
        let mut pid = 0;
        GetWindowThreadProcessId(GetForegroundWindow(), Some(&mut pid));
        ASKING.load(Ordering::SeqCst) && pid == std::process::id()
    }

    /// Every key of the PC passes here: it has to be quick, and looks at nothing but the Windows key.
    unsafe extern "system" fn on_key(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if code >= 0 && (ON.load(Ordering::SeqCst) || ASKING.load(Ordering::SeqCst)) {
            let key = VIRTUAL_KEY((*(lparam.0 as *const KBDLLHOOKSTRUCT)).vkCode as u16);
            let held = |key: VIRTUAL_KEY| GetAsyncKeyState(i32::from(key.0)) < 0;
            if key != MASK {
                let win = key == VK_LWIN || key == VK_RWIN;
                let down = [WM_KEYDOWN, WM_SYSKEYDOWN].contains(&(wparam.0 as u32));
                let tap = WATCH.lock().is_ok_and(|mut watch| watch.look(win, down, !held(key), win && [VK_CONTROL, VK_MENU, VK_SHIFT].into_iter().any(held)));
                if tap {
                    tapped();
                }
            }
        }
        CallNextHookEx(None, code, wparam, lparam)
    }

    /// Presses a key that does nothing. Sent from here it arrives before the release being
    /// handled, and Windows no longer takes that for a tap: no Start menu.
    unsafe fn mask() {
        let key = |flags| INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: MASK, dwFlags: flags, ..Default::default() } } };
        SendInput(&[key(Default::default()), key(KEYEVENTF_KEYUP)], size_of::<INPUT>() as i32);
    }

    unsafe fn tapped() {
        let Some(app) = APP.get() else { return };
        if asking() {
            mask();
            crate::dispatch_window_action(app, |app| {
                let _ = app.emit("hotkey:win", ());
            });
        } else if ON.load(Ordering::SeqCst) {
            mask();
            crate::dispatch_window_action(app, crate::toggle_primary_launcher);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Keys as (is the Windows key, goes down); whether the last one ended a tap.
    fn tap(keys: &[(bool, bool)]) -> bool {
        let mut watch = Watch::default();
        keys.iter().fold(false, |_, &(win, down)| watch.look(win, down, false, false))
    }

    #[test]
    fn only_a_tap_alone_is_ours() {
        assert!(tap(&[(true, true), (true, false)]));
        assert!(!tap(&[(true, true)]), "not before it is let go");
        assert!(tap(&[(true, true), (true, true), (true, true), (true, false)]), "held down for a while");
        assert!(!tap(&[(true, true), (false, true), (false, false), (true, false)]), "Win+E");
        assert!(tap(&[(false, true), (true, true), (false, false), (true, false)]), "typing just before");
        assert!(!tap(&[(true, false)]));
    }

    #[test]
    fn other_shortcuts_and_the_lock_screen_do_not_confuse_it() {
        let mut watch = Watch::default();
        watch.look(true, true, true, true);
        assert!(!watch.look(true, false, false, true), "Ctrl+Win belongs to others");
        // Win+L: the lock screen swallows the release.
        watch.look(true, true, true, false);
        watch.look(false, true, true, false);
        watch.look(true, true, true, false);
        assert!(watch.look(true, false, false, false));
    }

    #[test]
    fn the_name_is_the_key_alone() {
        assert!(is("Win") && is(" win ") && !is("Win+K") && !is(""));
    }
}
