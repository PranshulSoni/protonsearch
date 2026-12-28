//! Fast Windows UI Automation (`IUIAutomation`) foreground window element snapshotter.
//!
//! Gives OpenSky deterministic bounding boxes and labels for native Windows, UWP,
//! Electron, and browser UI controls in ~5–20 ms locally, without waiting for pure
//! vision pixel grounding.

use crate::types::UiElement;

/// Maximum number of interactive UI elements included in a single prompt snapshot.
pub const MAX_UIA_ELEMENTS: usize = 60;

/// Snapshot the foreground window title and its visible interactive UI controls.
pub fn snapshot_foreground(max_elements: usize) -> (String, Vec<UiElement>) {
    #[cfg(windows)]
    {
        snapshot_windows(max_elements.clamp(1, 120))
    }
    #[cfg(not(windows))]
    {
        let _ = max_elements;
        (String::new(), Vec::new())
    }
}

/// Format UI elements into a compact, token-efficient table for the vision/action prompt.
pub fn format_elements_for_prompt(foreground_title: &str, elements: &[UiElement]) -> String {
    let mut out = String::new();
    if !foreground_title.is_empty() {
        out.push_str(&format!("Foreground window: {foreground_title}\n"));
    }
    if elements.is_empty() {
        out.push_str("UI Automation elements: (none available — rely on screenshot coordinates)\n");
        return out;
    }
    out.push_str("Interactive UI elements (id | role | name | center x,y | bounds):\n");
    for el in elements {
        let (cx, cy) = el.center();
        let focus = if el.focused { " [focused]" } else { "" };
        out.push_str(&format!(
            "#{} | {} | {} | ({},{}) | [{},{},{},{}]{}\n",
            el.id, el.role, el.name, cx, cy, el.bounds[0], el.bounds[1], el.bounds[2], el.bounds[3], focus
        ));
    }
    out
}

#[cfg(windows)]
fn snapshot_windows(max_elements: usize) -> (String, Vec<UiElement>) {
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED,
    };
    use windows::Win32::UI::Accessibility::{
        CUIAutomation, IUIAutomation, TreeScope_Descendants, UIA_ButtonControlTypeId,
        UIA_CheckBoxControlTypeId, UIA_ComboBoxControlTypeId, UIA_EditControlTypeId,
        UIA_HyperlinkControlTypeId, UIA_ListItemControlTypeId, UIA_MenuItemControlTypeId,
        UIA_RadioButtonControlTypeId, UIA_TabItemControlTypeId, UIA_TreeItemControlTypeId,
    };
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowTextW};

    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.0.is_null() {
            return (String::new(), Vec::new());
        }

        let mut title_buf = [0u16; 256];
        let len = GetWindowTextW(hwnd, &mut title_buf);
        let title = String::from_utf16_lossy(&title_buf[..len as usize]).trim().to_string();

        let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
        let initialized = hr.is_ok();

        let result = (|| -> windows::core::Result<Vec<UiElement>> {
            let automation: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)?;
            let root = automation.ElementFromHandle(hwnd)?;
            let condition = automation.CreateTrueCondition()?;
            let array = root.FindAll(TreeScope_Descendants, &condition)?;
            let count = array.Length()?;

            let mut out = Vec::with_capacity(max_elements.min(count.max(0) as usize));
            // Bound total scanned nodes so complex Electron/DOM trees never stall the loop.
            let scan_limit = count.min(400);
            for i in 0..scan_limit {
                if out.len() >= max_elements {
                    break;
                }
                let Ok(el) = array.GetElement(i) else { continue };
                let Ok(offscreen) = el.CurrentIsOffscreen() else { continue };
                if offscreen.as_bool() {
                    continue;
                }
                let Ok(ctrl_type) = el.CurrentControlType() else { continue };
                let Some(role) = control_type_label(ctrl_type.0) else {
                    continue;
                };
                let Ok(rect) = el.CurrentBoundingRectangle() else { continue };
                let w = rect.right - rect.left;
                let h = rect.bottom - rect.top;
                if w <= 2 || h <= 2 {
                    continue;
                }
                let name = el
                    .CurrentName()
                    .ok()
                    .map(|b| b.to_string().trim().replace('\n', " "))
                    .unwrap_or_default();
                if name.is_empty() && role != "Edit" {
                    continue;
                }
                let enabled = el.CurrentIsEnabled().map(|b| b.as_bool()).unwrap_or(true);
                let focused = el.CurrentHasKeyboardFocus().map(|b| b.as_bool()).unwrap_or(false);
                let clipped_name = if name.chars().count() > 80 {
                    name.chars().take(80).collect::<String>()
                } else {
                    name
                };
                out.push(UiElement {
                    id: (out.len() + 1) as u32,
                    name: clipped_name,
                    role: role.to_string(),
                    bounds: [rect.left, rect.top, w, h],
                    enabled,
                    focused,
                });
            }
            Ok(out)
        })();

        if initialized {
            CoUninitialize();
        }

        fn control_type_label(id: i32) -> Option<&'static str> {
            match id {
                x if x == UIA_ButtonControlTypeId.0 => Some("Button"),
                x if x == UIA_EditControlTypeId.0 => Some("Edit"),
                x if x == UIA_MenuItemControlTypeId.0 => Some("MenuItem"),
                x if x == UIA_TabItemControlTypeId.0 => Some("TabItem"),
                x if x == UIA_HyperlinkControlTypeId.0 => Some("Hyperlink"),
                x if x == UIA_CheckBoxControlTypeId.0 => Some("CheckBox"),
                x if x == UIA_ComboBoxControlTypeId.0 => Some("ComboBox"),
                x if x == UIA_ListItemControlTypeId.0 => Some("ListItem"),
                x if x == UIA_RadioButtonControlTypeId.0 => Some("RadioButton"),
                x if x == UIA_TreeItemControlTypeId.0 => Some("TreeItem"),
                _ => None,
            }
        }

        (title, result.unwrap_or_default())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_uia_elements_compactly() {
        let text = format_elements_for_prompt(
            "Settings",
            &[UiElement {
                id: 1,
                name: "Dark mode".into(),
                role: "Button".into(),
                bounds: [100, 200, 80, 32],
                enabled: true,
                focused: false,
            }],
        );
        assert!(text.contains("Foreground window: Settings"));
        assert!(text.contains("#1 | Button | Dark mode | (140,216)"));
    }
}
