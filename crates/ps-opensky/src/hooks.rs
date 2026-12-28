//! Low-level Win32 input hooks for OpenSky safety & human-in-the-loop takeover:
//! - Double-`Esc` within 600 ms immediately trips the atomic `STOP` kill switch.
//! - Physical mouse movement (ignoring `LLMHF_INJECTED` synthetic events from OpenSky)
//!   immediately trips `HUMAN_PAUSED` so the user can grab the cursor at any instant.

use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;

/// Shared atomic control flags observed by the OpenSky session loop.
#[derive(Debug, Default)]
pub struct HookSignals {
    pub stop_requested: AtomicBool,
    pub human_takeover: AtomicBool,
    last_esc_ms: AtomicI64,
}

impl HookSignals {
    pub fn new() -> Arc<Self> {
        Arc::new(Self::default())
    }

    pub fn reset(&self) {
        self.stop_requested.store(false, Ordering::SeqCst);
        self.human_takeover.store(false, Ordering::SeqCst);
        self.last_esc_ms.store(0, Ordering::SeqCst);
    }

    /// Record an Escape press at `now_ms`. Returns true if this completes a double-Esc.
    pub fn record_escape(&self, now_ms: i64) -> bool {
        let prev = self.last_esc_ms.swap(now_ms, Ordering::SeqCst);
        if prev > 0 && now_ms.saturating_sub(prev) <= 600 {
            self.stop_requested.store(true, Ordering::SeqCst);
            true
        } else {
            false
        }
    }

    pub fn record_physical_mouse(&self) {
        self.human_takeover.store(true, Ordering::SeqCst);
    }
}

/// Active handle to the low-level Win32 hook thread; dropping stops and unhooks cleanly.
pub struct SafetyHooks {
    #[cfg(windows)]
    thread_id: u32,
    #[cfg(windows)]
    join: Option<JoinHandle<()>>,
    #[cfg(not(windows))]
    _phantom: (),
}

impl SafetyHooks {
    pub fn start(signals: Arc<HookSignals>) -> Self {
        #[cfg(windows)]
        {
            start_windows(signals)
        }
        #[cfg(not(windows))]
        {
            let _ = signals;
            Self { _phantom: () }
        }
    }

    pub fn is_active(&self) -> bool {
        #[cfg(windows)]
        {
            self.join.is_some()
        }
        #[cfg(not(windows))]
        {
            false
        }
    }

    pub fn stop(&mut self) {
        #[cfg(windows)]
        {
            if let Some(join) = self.join.take() {
                unsafe {
                    use windows::Win32::Foundation::{LPARAM, WPARAM};
                    use windows::Win32::UI::WindowsAndMessaging::{PostThreadMessageW, WM_QUIT};
                    let _ = PostThreadMessageW(self.thread_id, WM_QUIT, WPARAM(0), LPARAM(0));
                }
                let _ = join.join();
            }
        }
    }
}

impl Drop for SafetyHooks {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(windows)]
static ACTIVE_SIGNALS: std::sync::Mutex<Option<Arc<HookSignals>>> = std::sync::Mutex::new(None);

#[cfg(windows)]
fn start_windows(signals: Arc<HookSignals>) -> SafetyHooks {
    use std::sync::mpsc;
    use windows::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::Input::KeyboardAndMouse::VK_ESCAPE;
    use windows::Win32::UI::WindowsAndMessaging::*;

    unsafe extern "system" fn kb_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if code >= 0 && (wparam.0 as u32 == WM_KEYDOWN || wparam.0 as u32 == WM_SYSKEYDOWN) {
            let info = &*(lparam.0 as *const KBDLLHOOKSTRUCT);
            // Ignore injected events (LLKHF_INJECTED = 0x10).
            if (info.flags.0 & 0x10) == 0 && info.vkCode == VK_ESCAPE.0 as u32 {
                if let Ok(guard) = ACTIVE_SIGNALS.try_lock() {
                    if let Some(sig) = guard.as_ref() {
                        sig.record_escape(crate::types::now_ms());
                    }
                }
            }
        }
        CallNextHookEx(None, code, wparam, lparam)
    }

    unsafe extern "system" fn mouse_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if code >= 0 && wparam.0 as u32 == WM_MOUSEMOVE {
            let info = &*(lparam.0 as *const MSLLHOOKSTRUCT);
            // Ignore synthetic mouse events injected by SendInput (LLMHF_INJECTED = 0x01).
            if (info.flags & 0x01) == 0 {
                if let Ok(guard) = ACTIVE_SIGNALS.try_lock() {
                    if let Some(sig) = guard.as_ref() {
                        sig.record_physical_mouse();
                    }
                }
            }
        }
        CallNextHookEx(None, code, wparam, lparam)
    }

    if let Ok(mut guard) = ACTIVE_SIGNALS.lock() {
        *guard = Some(signals);
    }

    let (tx, rx) = mpsc::channel::<u32>();
    let join = std::thread::spawn(move || unsafe {
        let tid = GetCurrentThreadId();
        let _ = tx.send(tid);
        let kb = SetWindowsHookExW(WH_KEYBOARD_LL, Some(kb_proc), None, 0).ok();
        let ms = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_proc), None, 0).ok();

        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).as_bool() {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }

        if let Some(h) = kb {
            let _ = UnhookWindowsHookEx(h);
        }
        if let Some(h) = ms {
            let _ = UnhookWindowsHookEx(h);
        }
        if let Ok(mut guard) = ACTIVE_SIGNALS.lock() {
            *guard = None;
        }
    });

    let thread_id = rx.recv().unwrap_or(0);
    SafetyHooks {
        thread_id,
        join: Some(join),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn double_escape_within_600ms_trips_stop_signal() {
        let sig = HookSignals::new();
        assert!(!sig.record_escape(1000));
        assert!(!sig.stop_requested.load(Ordering::SeqCst));
        // Too slow: does not trip.
        assert!(!sig.record_escape(1800));
        assert!(!sig.stop_requested.load(Ordering::SeqCst));
        // Fast double press: trips immediately.
        assert!(sig.record_escape(2100));
        assert!(sig.stop_requested.load(Ordering::SeqCst));
    }
}
