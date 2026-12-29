//! The app's end of the `swoop` command line: it listens on a named pipe and has one of its
//! windows run each command (src/app/cli.ts), so the command line does exactly what the app's
//! buttons do. It also puts the terminal program (cli/swoop.rs) where terminals find it.

use std::collections::BTreeMap;
use std::fs::File;
use std::io::{Read, Write};
use std::os::windows::io::{AsRawHandle, FromRawHandle};
use std::path::Path;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{mpsc, Mutex};
use std::time::Duration;

use tauri::{AppHandle, Manager};
use windows::core::{w, HSTRING};
use windows::Win32::Foundation::{ERROR_PIPE_CONNECTED, HANDLE, LPARAM, WPARAM};
use windows::Win32::Storage::FileSystem::{FILE_FLAG_FIRST_PIPE_INSTANCE, PIPE_ACCESS_DUPLEX};
use windows::Win32::System::Pipes::{ConnectNamedPipe, CreateNamedPipeW, PIPE_REJECT_REMOTE_CLIENTS, PIPE_UNLIMITED_INSTANCES};
use windows::Win32::UI::WindowsAndMessaging::{SendMessageTimeoutW, HWND_BROADCAST, SMTO_ABORTIFHUNG, WM_SETTINGCHANGE};
use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_WRITE, REG_EXPAND_SZ};
use winreg::{RegKey, RegValue};

const PROGRAM: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/swoop-cli.exe"));

/// Far more than any plugin; keeps a broken caller from filling the memory.
const MAX_BYTES: u32 = 32 * 1024 * 1024;

struct Ask {
    /// The terminal's folder and its words, until a window takes them.
    words: Option<Vec<String>>,
    done: mpsc::Sender<(u8, String)>,
}

static ASKS: Mutex<BTreeMap<u32, Ask>> = Mutex::new(BTreeMap::new());

pub fn listen(app: AppHandle, data_dir: &Path) {
    // Only this Windows user can open it: that is what a pipe without other rights allows.
    let name = format!(r"\\.\pipe\swoop-{}", std::process::id());
    let Ok(mut next) = pipe(&name, true) else { return };
    if let Err(error) = install(data_dir, &name) {
        eprintln!("[cli] {error}");
    }
    std::thread::spawn(move || loop {
        let connected = unsafe { ConnectNamedPipe(HANDLE(next.as_raw_handle()), None) };
        // The next caller's pipe first, so there always is one.
        let Ok(new) = pipe(&name, false) else { return };
        let mut caller = std::mem::replace(&mut next, new);
        // "Already connected" is an error here, but a good one.
        if connected.is_err_and(|error| error.code() != ERROR_PIPE_CONNECTED.to_hresult()) {
            continue;
        }
        let app = app.clone();
        std::thread::spawn(move || {
            let Ok(words) = read(&mut caller) else { return };
            let (code, text) = run(&app, words);
            let _ = caller.write_all(&[&[code], text.as_bytes()].concat());
            // Until the other side has read it all.
            let _ = caller.sync_all();
        });
    });
}

fn pipe(name: &str, first: bool) -> windows::core::Result<File> {
    let open = if first { PIPE_ACCESS_DUPLEX | FILE_FLAG_FIRST_PIPE_INSTANCE } else { PIPE_ACCESS_DUPLEX };
    let pipe = unsafe { CreateNamedPipeW(&HSTRING::from(name), open, PIPE_REJECT_REMOTE_CLIENTS, PIPE_UNLIMITED_INSTANCES, 65_536, 65_536, 0, None) };
    if pipe.is_invalid() {
        return Err(windows::core::Error::from_win32());
    }
    Ok(unsafe { File::from_raw_handle(pipe.0) })
}

fn read(from: &mut impl Read) -> std::io::Result<Vec<String>> {
    let number = |from: &mut dyn Read| {
        let mut bytes = [0; 4];
        from.read_exact(&mut bytes).map(|()| u32::from_le_bytes(bytes))
    };
    let count = number(from)?;
    let mut left = MAX_BYTES;
    (0..count)
        .map(|_| {
            let length = number(from)?;
            left = left.checked_sub(length).ok_or(std::io::ErrorKind::InvalidData)?;
            let mut bytes = vec![0; length as usize];
            from.read_exact(&mut bytes)?;
            Ok(String::from_utf8_lossy(&bytes).into_owned())
        })
        .collect()
}

fn run(app: &AppHandle, words: Vec<String>) -> (u8, String) {
    static COUNT: AtomicU32 = AtomicU32::new(0);
    let id = COUNT.fetch_add(1, Ordering::Relaxed);
    let (done, answer) = mpsc::channel();
    let asks = || ASKS.lock().unwrap_or_else(|error| error.into_inner());
    asks().insert(id, Ask { words: Some(words), done });
    let mut result = None;
    // A window that is still loading doesn't hear it, so ask until one takes it.
    for turn in 0..60 {
        let window = [crate::ISLAND_LABEL, crate::LAUNCHER_LABEL, crate::MAIN_LABEL].iter().find_map(|label| app.get_webview_window(label));
        let window = window.or_else(|| if turn > 4 { crate::ensure_island_window(app).ok() } else { None });
        if let Some(window) = window {
            let _ = window.eval(format!("window.__swoopCli?.({id})"));
        }
        result = answer.recv_timeout(Duration::from_millis(500)).ok();
        if result.is_some() || asks().get(&id).is_none_or(|ask| ask.words.is_none()) {
            break;
        }
    }
    // Taken: some commands download or start things.
    if result.is_none() && asks().get(&id).is_some_and(|ask| ask.words.is_none()) {
        result = answer.recv_timeout(Duration::from_secs(900)).ok();
    }
    asks().remove(&id);
    result.unwrap_or((1, "Swoop is open but didn't answer. Close it from its tray icon and try again.".into()))
}

#[tauri::command]
pub fn cli_take(id: u32) -> Option<Vec<String>> {
    ASKS.lock().ok()?.get_mut(&id)?.words.take()
}

#[tauri::command]
pub fn cli_done(id: u32, code: u8, text: String) {
    if let Some(ask) = ASKS.lock().ok().and_then(|mut asks| asks.remove(&id)) {
        let _ = ask.done.send((code, text));
    }
}

/// What AI apps can do through MCP, for the same words here.
#[tauri::command(async)]
pub fn cli_tool(app: AppHandle, state: tauri::State<'_, crate::AppState>, tool: String, args: serde_json::Value) -> Result<String, String> {
    if tool == "web" {
        return crate::web::look_up(args["what"].as_str().unwrap_or_default());
    }
    if tool == "check_plugin" {
        let folder = args["folder"].as_str().ok_or("Which folder?")?;
        return crate::shot::check(&state.data_dir, std::path::Path::new(folder), |manifest, files| crate::shot::take(&app, manifest, files)).map(with_picture).map_err(with_picture);
    }
    if tool == "create_plugin" {
        return crate::mcp::create(&state.data_dir, &args).map(with_picture).map_err(with_picture);
    }
    crate::mcp::call(&state.data_dir, &tool, &args)
}

/// A terminal can't show the plugin's picture, so it goes to a file.
fn with_picture(answer: crate::shot::Answer) -> String {
    use base64::Engine;
    let file = std::env::temp_dir().join("swoop-plugin.webp");
    let image = answer.photo.as_deref().and_then(|photo| photo.split_once(',')).and_then(|(_, image)| base64::engine::general_purpose::STANDARD.decode(image).ok());
    match image.map(|image| std::fs::write(&file, image)) {
        Some(Ok(())) => format!("{}\nThe picture: {}", answer.text, file.display()),
        _ => answer.text,
    }
}

/// A picture of one of Swoop's windows; the file it went to.
#[tauri::command(async)]
pub fn cli_look(app: AppHandle, label: String, file: Option<String>) -> Result<String, String> {
    use base64::Engine;
    let window = app.get_webview_window(&label).ok_or("That window isn't open.")?;
    let answer = crate::shot::devtools(&window, "Page.captureScreenshot", r#"{"format":"png"}"#)?;
    let answer: serde_json::Value = serde_json::from_str(&answer).map_err(|error| error.to_string())?;
    let image = base64::engine::general_purpose::STANDARD.decode(answer["data"].as_str().unwrap_or("")).map_err(|error| error.to_string())?;
    let file = file.map_or_else(|| std::env::temp_dir().join(format!("swoop-{label}.png")), Into::into);
    std::fs::write(&file, image).map_err(|error| format!("Couldn't save {}: {error}", file.display()))?;
    Ok(file.display().to_string())
}

/// Puts `swoop` in <data>/bin and tells it where the app is. The first time, that folder also
/// joins the user's PATH; whoever takes it out again keeps it out.
/// ponytail: the Microsoft Store build's data folder is private to it; it needs an execution alias in AppxManifest.xml.
fn install(data_dir: &Path, pipe: &str) -> Result<(), String> {
    let bin = data_dir.join("bin");
    let program = bin.join("swoop.exe");
    let own_data = std::env::var("SWOOP_DATA_DIR").unwrap_or_default();
    let exe = std::env::current_exe().map_err(|error| error.to_string())?;
    std::fs::create_dir_all(&bin).map_err(|error| error.to_string())?;
    std::fs::write(bin.join("app.txt"), format!("{pipe}\n{}\n{own_data}\n", exe.display())).map_err(|error| error.to_string())?;
    let new = !program.exists();
    if std::fs::read(&program).map_or(true, |old| old != PROGRAM) {
        // In use while a command runs: the next start updates it.
        std::fs::write(&program, PROGRAM).map_err(|error| error.to_string())?;
    }
    if new && own_data.is_empty() {
        set_path(&bin, true).map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// For the uninstaller (`Swoop.exe --remove-cli`).
pub fn remove(data_dir: &Path) {
    let bin = data_dir.join("bin");
    let _ = set_path(&bin, false);
    let _ = std::fs::remove_dir_all(bin);
}

fn set_path(bin: &Path, on: bool) -> std::io::Result<()> {
    let environment = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags("Environment", KEY_READ | KEY_WRITE)?;
    let old: String = match environment.get_value("Path") {
        Ok(path) => path,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => String::new(),
        // Never replace what can't be read.
        Err(error) => return Err(error),
    };
    let Some(new) = path_with(&old, &bin.display().to_string(), on) else { return Ok(()) };
    let bytes: Vec<u8> = new.encode_utf16().chain([0]).flat_map(u16::to_le_bytes).collect();
    // Expandable, as Windows keeps it: other entries can hold %USERPROFILE%.
    environment.set_raw_value("Path", &RegValue { bytes: bytes.into(), vtype: REG_EXPAND_SZ })?;
    // Terminals opened from now on know it.
    unsafe { SendMessageTimeoutW(HWND_BROADCAST, WM_SETTINGCHANGE, WPARAM(0), LPARAM(w!("Environment").as_ptr() as isize), SMTO_ABORTIFHUNG, 2000, None) };
    Ok(())
}

/// PATH with or without the folder; None when it already is so.
fn path_with(path: &str, folder: &str, on: bool) -> Option<String> {
    let is_it = |entry: &&str| entry.trim_end_matches('\\').eq_ignore_ascii_case(folder);
    if path.split(';').any(|entry| is_it(&entry)) == on {
        return None;
    }
    Some(if on {
        let path = path.trim_end_matches(';');
        if path.is_empty() { folder.to_owned() } else { format!("{path};{folder}") }
    } else {
        path.split(';').filter(|entry| !is_it(entry)).collect::<Vec<_>>().join(";")
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn path_keeps_every_other_entry() {
        let old = r"%USERPROFILE%\bin;C:\Tools;";
        let new = path_with(old, r"C:\Data\bin", true).unwrap();
        assert_eq!(new, r"%USERPROFILE%\bin;C:\Tools;C:\Data\bin");
        assert_eq!(path_with(&new, r"c:\data\bin", true), None);
        assert_eq!(path_with(&new, r"C:\Data\bin", false).unwrap(), r"%USERPROFILE%\bin;C:\Tools");
        assert_eq!(path_with(old, r"C:\Data\bin", false), None);
        assert_eq!(path_with("", r"C:\Data\bin", true).unwrap(), r"C:\Data\bin");
    }

    #[test]
    fn reads_what_the_terminal_program_sends_and_no_more() {
        let mut message = 2u32.to_le_bytes().to_vec();
        for word in ["C:\\", "héllo \"x\""] {
            message.extend((word.len() as u32).to_le_bytes());
            message.extend(word.as_bytes());
        }
        assert_eq!(read(&mut message.as_slice()).unwrap(), ["C:\\", "héllo \"x\""]);
        assert!(read(&mut [1, 0, 0, 0, 255, 255, 255, 255].as_slice()).is_err());
    }
}
