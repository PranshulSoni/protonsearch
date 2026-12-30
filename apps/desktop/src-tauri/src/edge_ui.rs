//! Swoop's windows are drawn by Edge's engine, which has windows of its own: permission questions,
//! right-click menus, saved passwords, find and print bars, alerts, pop-ups. None of them is ever shown.

use std::cell::RefCell;

use tauri::{Emitter, WebviewWindow};
use webview2_com::Microsoft::Web::WebView2::Win32::*;
use webview2_com::{take_pwstr, AcceleratorKeyPressedEventHandler, ContextMenuRequestedEventHandler, NewWindowRequestedEventHandler, PermissionRequestedEventHandler};
use windows_core::{Interface, Result, BOOL, PWSTR};

thread_local! {
    /// The right-click whose menu is open. Only the main thread, where WebView2 lives, touches it.
    static MENU: RefCell<Option<(ICoreWebView2ContextMenuRequestedEventArgs, ICoreWebView2Deferral)>> = const { RefCell::new(None) };
}

#[derive(Clone, serde::Serialize)]
struct Menu {
    /// In physical pixels from the window's top left.
    x: f64,
    y: f64,
    items: Vec<String>,
}

pub fn hide(window: &WebviewWindow) {
    let page = window.clone();
    let _ = window.with_webview(move |webview| {
        if let Err(error) = unsafe { set_up(&webview.controller(), page) } {
            eprintln!("Some of Edge's own windows may show: {error}");
        }
    });
}

unsafe fn set_up(controller: &ICoreWebView2Controller, page: WebviewWindow) -> Result<()> {
    let core = controller.CoreWebView2()?;
    let mut token = 0;
    core.add_PermissionRequested(
        &PermissionRequestedEventHandler::create(Box::new(|_, args| {
            let Some(args) = args else { return Ok(()) };
            let uri = text(|to| args.Uri(to))?;
            args.SetState(if ours(&uri) { COREWEBVIEW2_PERMISSION_STATE_ALLOW } else { COREWEBVIEW2_PERMISSION_STATE_DENY })?;
            // Asked again each time, so a saved answer never decides for a later version.
            args.cast::<ICoreWebView2PermissionRequestedEventArgs3>()?.SetSavesInProfile(false)
        })),
        &mut token,
    )?;
    core.add_NewWindowRequested(
        &NewWindowRequestedEventHandler::create(Box::new(|_, args| args.map_or(Ok(()), |args| args.SetHandled(true)))),
        &mut token,
    )?;
    core.cast::<ICoreWebView2_11>()?.add_ContextMenuRequested(
        &ContextMenuRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            args.SetHandled(true)?;
            close_menu("")?;
            let items: Vec<String> = commands(&args)?.into_iter().map(|(name, _)| name).collect();
            if items.is_empty() {
                return Ok(());
            }
            let mut at = std::mem::zeroed();
            args.Location(&mut at)?;
            // Edge counts in pixels of a screen at 100%.
            let scale = page.scale_factor().unwrap_or(1.0);
            let waiting = args.GetDeferral()?;
            MENU.with_borrow_mut(|menu| *menu = Some((args, waiting)));
            let _ = page.emit_to(page.label(), "edit-menu", Menu { x: f64::from(at.x) * scale, y: f64::from(at.y) * scale, items });
            Ok(())
        })),
        &mut token,
    )?;
    // The setting below only counts from the next page on; this counts now.
    controller.add_AcceleratorKeyPressed(
        &AcceleratorKeyPressedEventHandler::create(Box::new(|_, args| {
            args.map_or(Ok(()), |args| args.cast::<ICoreWebView2AcceleratorKeyPressedEventArgs2>()?.SetIsBrowserAcceleratorKeyEnabled(false))
        })),
        &mut token,
    )?;
    let settings = core.Settings()?;
    settings.SetAreDefaultScriptDialogsEnabled(false)?;
    settings.SetIsBuiltInErrorPageEnabled(false)?;
    settings.cast::<ICoreWebView2Settings3>()?.SetAreBrowserAcceleratorKeysEnabled(false)?;
    let forms = settings.cast::<ICoreWebView2Settings4>()?;
    forms.SetIsGeneralAutofillEnabled(false)?;
    forms.SetIsPasswordAutosaveEnabled(false)
}

/// Swoop's own page may do what it asks for. Plugin cards and anything else may not.
fn ours(uri: &str) -> bool {
    tauri::Url::parse(uri).is_ok_and(|url| url.host_str() == Some("tauri.localhost") || (cfg!(debug_assertions) && url.host_str() == Some("localhost")))
}

/// What Swoop's menu offers here, with the number Edge knows it by.
unsafe fn commands(args: &ICoreWebView2ContextMenuRequestedEventArgs) -> Result<Vec<(String, i32)>> {
    let mut editable = BOOL::default();
    args.ContextMenuTarget()?.IsEditable(&mut editable)?;
    let items = args.MenuItems()?;
    let mut count = 0;
    items.Count(&mut count)?;
    let mut found = Vec::new();
    for index in 0..count {
        let item = items.GetValueAtIndex(index)?;
        let name = text(|to| item.Name(to))?;
        let mut enabled = BOOL::default();
        item.IsEnabled(&mut enabled)?;
        if enabled.as_bool() && offered(&name, editable.as_bool()) {
            let mut id = 0;
            item.CommandId(&mut id)?;
            found.push((name, id));
        }
    }
    Ok(found)
}

fn offered(name: &str, editable: bool) -> bool {
    match name {
        "copy" => true,
        "undo" | "cut" | "paste" | "selectAll" => editable,
        "inspectElement" => cfg!(feature = "developer"),
        _ => false,
    }
}

/// Runs what the user chose, or nothing.
fn close_menu(name: &str) -> Result<()> {
    let Some((args, waiting)) = MENU.with_borrow_mut(Option::take) else { return Ok(()) };
    unsafe {
        if let Some((_, id)) = commands(&args)?.into_iter().find(|(one, _)| one == name) {
            args.SetSelectedCommandId(id)?;
        }
        waiting.Complete()
    }
}

/// The user chose something in the right-click menu, or closed it ("").
#[tauri::command]
pub fn edit_menu(app: tauri::AppHandle, name: String) -> std::result::Result<(), String> {
    app.run_on_main_thread(move || {
        if let Err(error) = close_menu(&name) {
            eprintln!("The right-click menu failed: {error}");
        }
    })
    .map_err(|error| error.to_string())
}

fn text(read: impl FnOnce(*mut PWSTR) -> Result<()>) -> Result<String> {
    let mut value = PWSTR::null();
    read(&mut value)?;
    Ok(take_pwstr(value))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_swoops_own_page_is_allowed_things() {
        assert!(ours("http://tauri.localhost/"));
        for other in ["http://pscard.localhost/", "https://example.com/", "https://tauri.localhost.example.com/", "null", ""] {
            assert!(!ours(other), "{other}");
        }
    }

    #[test]
    fn the_menu_never_offers_what_only_a_browser_does() {
        assert!(offered("copy", false) && offered("paste", true) && !offered("paste", false));
        for browser in ["back", "reload", "saveAs", "print", "share", "webCapture"] {
            assert!(!offered(browser, true), "{browser}");
        }
    }
}
