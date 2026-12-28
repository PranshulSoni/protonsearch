//! Direct Win32 `SendInput` executor for mouse, keyboard, scroll, drag, and hotkeys,
//! plus a fast synchronous sensitivity classifier for high-stakes actions.

use anyhow::Result;

use crate::types::{MouseSpeed, OpenSkyAction};

/// Returns `Some(reason)` when an action looks high-stakes and should pause for confirmation.
pub fn classify_sensitive(action: &OpenSkyAction, foreground_title: &str) -> Option<String> {
    let title_lc = foreground_title.to_ascii_lowercase();
    match action {
        OpenSkyAction::Click { label, .. }
        | OpenSkyAction::DoubleClick { label, .. }
        | OpenSkyAction::RightClick { label, .. } => {
            let lbl = label.to_ascii_lowercase();
            let risky = [
                "delete",
                "remove",
                "erase",
                "format",
                "pay",
                "purchase",
                "buy now",
                "place order",
                "checkout",
                "send",
                "publish",
                "post",
                "submit",
                "transfer",
                "uninstall",
                "shutdown",
                "restart",
            ];
            for word in risky {
                if lbl.contains(word) {
                    return Some(format!("Action targets \"{label}\" (matched \"{word}\")"));
                }
            }
            None
        }
        OpenSkyAction::TypeText { text } => {
            let lower = text.to_ascii_lowercase();
            if title_lc.contains("powershell")
                || title_lc.contains("command prompt")
                || title_lc.contains("terminal")
                || title_lc.contains("cmd.exe")
            {
                let dangerous_cmd = ["rm -rf", "del /", "format ", "remove-item", "shutdown", "reg delete"];
                for pat in dangerous_cmd {
                    if lower.contains(pat) {
                        return Some(format!("Typing potentially destructive command (\"{pat}\") in terminal"));
                    }
                }
            }
            None
        }
        OpenSkyAction::Hotkey { keys } => {
            let norm: Vec<String> = keys.iter().map(|k| k.to_ascii_lowercase()).collect();
            let has_alt = norm.iter().any(|k| k == "alt");
            let has_f4 = norm.iter().any(|k| k == "f4");
            let has_shift = norm.iter().any(|k| k == "shift");
            let has_del = norm.iter().any(|k| k == "delete" || k == "del");
            if has_alt && has_f4 {
                return Some("Closing active window with Alt+F4".into());
            }
            if has_shift && has_del {
                return Some("Permanent deletion with Shift+Delete".into());
            }
            None
        }
        _ => None,
    }
}

/// Human-readable one-line description of an action for the step log.
pub fn describe_action(action: &OpenSkyAction) -> String {
    match action {
        OpenSkyAction::Click { x, y, label } => {
            if label.is_empty() {
                format!("Click ({x}, {y})")
            } else {
                format!("Click \"{label}\" ({x}, {y})")
            }
        }
        OpenSkyAction::DoubleClick { x, y, label } => {
            if label.is_empty() {
                format!("Double-click ({x}, {y})")
            } else {
                format!("Double-click \"{label}\" ({x}, {y})")
            }
        }
        OpenSkyAction::RightClick { x, y, label } => {
            if label.is_empty() {
                format!("Right-click ({x}, {y})")
            } else {
                format!("Right-click \"{label}\" ({x}, {y})")
            }
        }
        OpenSkyAction::Move { x, y } => format!("Move cursor to ({x}, {y})"),
        OpenSkyAction::Drag { from_x, from_y, to_x, to_y } => {
            format!("Drag ({from_x}, {from_y}) -> ({to_x}, {to_y})")
        }
        OpenSkyAction::Scroll { delta, .. } => {
            if *delta >= 0 {
                format!("Scroll up ({delta})")
            } else {
                format!("Scroll down ({})", -delta)
            }
        }
        OpenSkyAction::TypeText { text } => {
            let preview: String = text.chars().take(48).collect();
            format!("Type \"{preview}\"")
        }
        OpenSkyAction::PressKey { key } => format!("Press {key}"),
        OpenSkyAction::Hotkey { keys } => format!("Hotkey {}", keys.join("+")),
        OpenSkyAction::Annotate { annotation } => {
            if annotation.label.is_empty() {
                format!("Highlight ({}, {})", annotation.x, annotation.y)
            } else {
                format!("Highlight \"{}\"", annotation.label)
            }
        }
        OpenSkyAction::ClearAnnotations => "Clear screen overlay".into(),
        OpenSkyAction::Wait { ms } => format!("Wait {ms} ms"),
        OpenSkyAction::Done { summary } => {
            if summary.is_empty() {
                "Task complete".into()
            } else {
                summary.clone()
            }
        }
    }
}

/// Execute a single input action on Windows via `SendInput`.
pub fn execute_input_action(action: &OpenSkyAction, speed: MouseSpeed) -> Result<()> {
    #[cfg(windows)]
    {
        execute_windows(action, speed)
    }
    #[cfg(not(windows))]
    {
        let _ = (action, speed);
        anyhow::bail!("OpenSky input execution is only supported on Windows")
    }
}

#[cfg(windows)]
fn execute_windows(action: &OpenSkyAction, speed: MouseSpeed) -> Result<()> {
    use std::thread;
    use std::time::Duration;
    use windows::Win32::Foundation::POINT;
    use windows::Win32::UI::Input::KeyboardAndMouse::*;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetCursorPos, GetSystemMetrics, SM_CXSCREEN, SM_CYSCREEN,
    };

    fn normalize_coord(x: i32, y: i32) -> (i32, i32) {
        unsafe {
            let w = GetSystemMetrics(SM_CXSCREEN).max(1) as f64;
            let h = GetSystemMetrics(SM_CYSCREEN).max(1) as f64;
            let nx = ((x.clamp(0, w as i32) as f64) * 65535.0 / (w - 1.0).max(1.0)).round() as i32;
            let ny = ((y.clamp(0, h as i32) as f64) * 65535.0 / (h - 1.0).max(1.0)).round() as i32;
            (nx, ny)
        }
    }

    fn send_inputs(inputs: &[INPUT]) -> Result<()> {
        unsafe {
            let sent = SendInput(inputs, std::mem::size_of::<INPUT>() as i32);
            if sent == 0 {
                anyhow::bail!("Win32 SendInput failed");
            }
            Ok(())
        }
    }

    fn mouse_input(dx: i32, dy: i32, data: u32, flags: MOUSE_EVENT_FLAGS) -> INPUT {
        INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 {
                mi: MOUSEINPUT {
                    dx,
                    dy,
                    mouseData: data,
                    dwFlags: flags,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        }
    }

    fn move_cursor(tx: i32, ty: i32, speed: MouseSpeed) -> Result<()> {
        let steps = match speed {
            MouseSpeed::Fastest => 1,
            MouseSpeed::Normal => 6,
            MouseSpeed::Deliberate => 16,
        };
        if steps <= 1 {
            let (nx, ny) = normalize_coord(tx, ty);
            return send_inputs(&[mouse_input(nx, ny, 0, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE)]);
        }
        let mut pt = POINT::default();
        unsafe {
            let _ = GetCursorPos(&mut pt);
        }
        let sx = pt.x as f64;
        let sy = pt.y as f64;
        let dx = tx as f64 - sx;
        let dy = ty as f64 - sy;
        let step_delay = match speed {
            MouseSpeed::Normal => Duration::from_millis(8),
            MouseSpeed::Deliberate => Duration::from_millis(14),
            MouseSpeed::Fastest => Duration::from_millis(0),
        };
        for i in 1..=steps {
            let t = i as f64 / steps as f64;
            let cx = (sx + dx * t).round() as i32;
            let cy = (sy + dy * t).round() as i32;
            let (nx, ny) = normalize_coord(cx, cy);
            send_inputs(&[mouse_input(nx, ny, 0, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE)])?;
            if i < steps && !step_delay.is_zero() {
                thread::sleep(step_delay);
            }
        }
        Ok(())
    }

    fn key_vk_input(vk: VIRTUAL_KEY, up: bool) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: vk,
                    wScan: 0,
                    dwFlags: if up { KEYEVENTF_KEYUP } else { KEYBD_EVENT_FLAGS(0) },
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        }
    }

    fn parse_vk(key: &str) -> Option<VIRTUAL_KEY> {
        let k = key.trim().to_ascii_lowercase();
        match k.as_str() {
            "enter" | "return" => Some(VK_RETURN),
            "tab" => Some(VK_TAB),
            "esc" | "escape" => Some(VK_ESCAPE),
            "space" => Some(VK_SPACE),
            "backspace" => Some(VK_BACK),
            "delete" | "del" => Some(VK_DELETE),
            "up" | "arrowup" => Some(VK_UP),
            "down" | "arrowdown" => Some(VK_DOWN),
            "left" | "arrowleft" => Some(VK_LEFT),
            "right" | "arrowright" => Some(VK_RIGHT),
            "home" => Some(VK_HOME),
            "end" => Some(VK_END),
            "pageup" | "pgup" => Some(VK_PRIOR),
            "pagedown" | "pgdn" => Some(VK_NEXT),
            "ctrl" | "control" => Some(VK_CONTROL),
            "shift" => Some(VK_SHIFT),
            "alt" => Some(VK_MENU),
            "win" | "meta" | "super" => Some(VK_LWIN),
            "f1" => Some(VK_F1),
            "f2" => Some(VK_F2),
            "f3" => Some(VK_F3),
            "f4" => Some(VK_F4),
            "f5" => Some(VK_F5),
            "f6" => Some(VK_F6),
            "f7" => Some(VK_F7),
            "f8" => Some(VK_F8),
            "f9" => Some(VK_F9),
            "f10" => Some(VK_F10),
            "f11" => Some(VK_F11),
            "f12" => Some(VK_F12),
            _ if k.len() == 1 => {
                let b = k.as_bytes()[0];
                if b.is_ascii_lowercase() {
                    Some(VIRTUAL_KEY((b - b'a' + b'A') as u16))
                } else if b.is_ascii_digit() {
                    Some(VIRTUAL_KEY(b as u16))
                } else {
                    None
                }
            }
            _ => None,
        }
    }

    match action {
        OpenSkyAction::Move { x, y } => move_cursor(*x, *y, speed),
        OpenSkyAction::Click { x, y, .. } => {
            move_cursor(*x, *y, speed)?;
            send_inputs(&[
                mouse_input(0, 0, 0, MOUSEEVENTF_LEFTDOWN),
                mouse_input(0, 0, 0, MOUSEEVENTF_LEFTUP),
            ])
        }
        OpenSkyAction::DoubleClick { x, y, .. } => {
            move_cursor(*x, *y, speed)?;
            send_inputs(&[
                mouse_input(0, 0, 0, MOUSEEVENTF_LEFTDOWN),
                mouse_input(0, 0, 0, MOUSEEVENTF_LEFTUP),
            ])?;
            thread::sleep(Duration::from_millis(40));
            send_inputs(&[
                mouse_input(0, 0, 0, MOUSEEVENTF_LEFTDOWN),
                mouse_input(0, 0, 0, MOUSEEVENTF_LEFTUP),
            ])
        }
        OpenSkyAction::RightClick { x, y, .. } => {
            move_cursor(*x, *y, speed)?;
            send_inputs(&[
                mouse_input(0, 0, 0, MOUSEEVENTF_RIGHTDOWN),
                mouse_input(0, 0, 0, MOUSEEVENTF_RIGHTUP),
            ])
        }
        OpenSkyAction::Drag { from_x, from_y, to_x, to_y } => {
            move_cursor(*from_x, *from_y, speed)?;
            send_inputs(&[mouse_input(0, 0, 0, MOUSEEVENTF_LEFTDOWN)])?;
            thread::sleep(Duration::from_millis(30));
            move_cursor(*to_x, *to_y, MouseSpeed::Normal)?;
            send_inputs(&[mouse_input(0, 0, 0, MOUSEEVENTF_LEFTUP)])
        }
        OpenSkyAction::Scroll { x, y, delta } => {
            move_cursor(*x, *y, speed)?;
            let wheel = (*delta * 120) as i32 as u32;
            send_inputs(&[mouse_input(0, 0, wheel, MOUSEEVENTF_WHEEL)])
        }
        OpenSkyAction::TypeText { text } => {
            let mut inputs = Vec::with_capacity(text.len() * 2);
            for code_unit in text.encode_utf16() {
                inputs.push(INPUT {
                    r#type: INPUT_KEYBOARD,
                    Anonymous: INPUT_0 {
                        ki: KEYBDINPUT {
                            wVk: VIRTUAL_KEY(0),
                            wScan: code_unit,
                            dwFlags: KEYEVENTF_UNICODE,
                            time: 0,
                            dwExtraInfo: 0,
                        },
                    },
                });
                inputs.push(INPUT {
                    r#type: INPUT_KEYBOARD,
                    Anonymous: INPUT_0 {
                        ki: KEYBDINPUT {
                            wVk: VIRTUAL_KEY(0),
                            wScan: code_unit,
                            dwFlags: KEYEVENTF_UNICODE | KEYEVENTF_KEYUP,
                            time: 0,
                            dwExtraInfo: 0,
                        },
                    },
                });
            }
            if !inputs.is_empty() {
                send_inputs(&inputs)?;
            }
            Ok(())
        }
        OpenSkyAction::PressKey { key } => {
            let vk = parse_vk(key).ok_or_else(|| anyhow::anyhow!("Unknown key: {key}"))?;
            send_inputs(&[key_vk_input(vk, false), key_vk_input(vk, true)])
        }
        OpenSkyAction::Hotkey { keys } => {
            let vks: Vec<VIRTUAL_KEY> = keys
                .iter()
                .map(|k| parse_vk(k).ok_or_else(|| anyhow::anyhow!("Unknown hotkey key: {k}")))
                .collect::<Result<Vec<_>>>()?;
            if vks.is_empty() {
                return Ok(());
            }
            let mut inputs = Vec::with_capacity(vks.len() * 2);
            for &vk in &vks {
                inputs.push(key_vk_input(vk, false));
            }
            for &vk in vks.iter().rev() {
                inputs.push(key_vk_input(vk, true));
            }
            send_inputs(&inputs)
        }
        OpenSkyAction::Wait { ms } => {
            thread::sleep(Duration::from_millis((*ms).min(5_000)));
            Ok(())
        }
        OpenSkyAction::Annotate { .. }
        | OpenSkyAction::ClearAnnotations
        | OpenSkyAction::Done { .. } => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sensitive_classifier_flags_destructive_and_payment_actions() {
        let pay = OpenSkyAction::Click {
            x: 100,
            y: 200,
            label: "Place Order".into(),
        };
        assert!(classify_sensitive(&pay, "Chrome").is_some());

        let safe = OpenSkyAction::Click {
            x: 100,
            y: 200,
            label: "Dark mode toggle".into(),
        };
        assert!(classify_sensitive(&safe, "Settings").is_none());

        let alt_f4 = OpenSkyAction::Hotkey {
            keys: vec!["Alt".into(), "F4".into()],
        };
        assert!(classify_sensitive(&alt_f4, "Notepad").is_some());

        let rm = OpenSkyAction::TypeText {
            text: "rm -rf /tmp/foo".into(),
        };
        assert!(classify_sensitive(&rm, "Windows PowerShell").is_some());
        assert!(classify_sensitive(&rm, "Notepad").is_none());
    }
}
