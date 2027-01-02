//! Sending files to nearby iPhones. Windows can't speak AirDrop by itself. nekodrop, a free app
//! the user installs, can, and lets other apps send through it once the user allows them there:
//! https://github.com/zheznanohana/nekodrop/tree/main/sdk/integration

use std::io::{Read, Write};
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::io::AsRawHandle;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use windows::core::PWSTR;
use windows::Win32::Foundation::{CloseHandle, HANDLE};
use windows::Win32::Security::{GetTokenInformation, TokenStatistics, TOKEN_QUERY, TOKEN_STATISTICS};
use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
use windows::Win32::System::Pipes::GetNamedPipeServerProcessId;
use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcess, OpenProcessToken, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};

const UNINSTALL: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\{6C1F2E7A-4B8E-4E57-9C61-5E2B1D0A9F31}_is1";
/// The longest message, both ways.
const LIMIT: usize = 65_536;
/// The most files in one go.
const MOST: usize = 16;
const NO_WINDOW: u32 = 0x0800_0000;

fn installed() -> Option<PathBuf> {
    // Tests put a stand-in here.
    if cfg!(debug_assertions) {
        if let Some(path) = std::env::var_os("SWOOP_NEKODROP") {
            return Some(PathBuf::from(path)).filter(|path| path.is_file());
        }
    }
    let folder: String = winreg::RegKey::predef(winreg::enums::HKEY_LOCAL_MACHINE).open_subkey(UNINSTALL).ok()?.get_value("InstallLocation").ok()?;
    Some(Path::new(&folder).join("nekodrop.exe")).filter(|path| path.is_file())
}

/// The AirDrop card is where files go: without it they are none of the island's business.
pub fn has_card(app: &tauri::AppHandle) -> bool {
    use tauri::Manager;
    let island = app.state::<crate::AppState>().engine.settings().launcher.island;
    island.cards.iter().any(|card| card.id == ps_ipc::IslandCardId::Airdrop && card.enabled)
}

/// Files dropped on the open island. Its page takes them, which can't see where they are; it hands
/// them over as files, and those can say.
pub fn take_drops(island: &tauri::WebviewWindow) {
    use tauri::Emitter;
    use webview2_com::{take_pwstr, Microsoft::Web::WebView2::Win32::{ICoreWebView2File, ICoreWebView2WebMessageReceivedEventArgs2}, WebMessageReceivedEventHandler};
    use windows_core::Interface;
    let win = island.clone();
    let _ = island.with_webview(move |webview| {
        let handler = WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            // Every other message from the page has none.
            let Ok(objects) = (unsafe { args.cast::<ICoreWebView2WebMessageReceivedEventArgs2>()?.AdditionalObjects() }) else { return Ok(()) };
            let mut count = 0;
            unsafe { objects.Count(&mut count)? };
            let path = |at| unsafe {
                let mut path = windows_core::PWSTR::null();
                objects.GetValueAtIndex(at)?.cast::<ICoreWebView2File>()?.Path(&mut path)?;
                windows_core::Result::Ok(take_pwstr(path))
            };
            let files: Vec<String> = (0..count).filter_map(|at| path(at).inspect_err(|error| eprintln!("[island] a dropped file can't be read: {error}")).ok()).collect();
            if !files.is_empty() {
                let _ = win.emit("pai:island", json!({ "do": "airdrop", "files": files }));
            }
            Ok(())
        }));
        let mut token = 0;
        if let Err(error) = unsafe { webview.controller().CoreWebView2().and_then(|core| core.add_WebMessageReceived(&handler, &mut token)) } {
            eprintln!("[island] files can't be dropped on it: {error}");
        }
    });
}

/// Its pipe has the number of this Windows sign-in in its name.
fn endpoint() -> windows::core::Result<String> {
    let mut stats = TOKEN_STATISTICS::default();
    unsafe {
        let mut token = HANDLE::default();
        OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token)?;
        let mut length = 0;
        let read = GetTokenInformation(token, TokenStatistics, Some((&raw mut stats).cast()), size_of::<TOKEN_STATISTICS>() as u32, &mut length);
        let _ = CloseHandle(token);
        read?;
    }
    Ok(format!(r"\\.\pipe\nekodrop-app-v1-{:x}-{:x}", stats.AuthenticationId.HighPart, stats.AuthenticationId.LowPart))
}

/// The program at the other end of a pipe.
fn server(pipe: &std::fs::File) -> Option<PathBuf> {
    let mut name = [0u16; 1024];
    let mut length = name.len() as u32;
    unsafe {
        let mut pid = 0;
        GetNamedPipeServerProcessId(HANDLE(pipe.as_raw_handle()), &mut pid).ok()?;
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let read = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(name.as_mut_ptr()), &mut length);
        let _ = CloseHandle(process);
        read.ok()?;
    }
    Some(PathBuf::from(String::from_utf16_lossy(&name[..length as usize])))
}

/// One question, one answer. The error is nekodrop's own word for it.
fn talk(name: &str, app: &Path, question: &Value) -> Result<Value, String> {
    const IDENTIFICATION: u32 = 1 << 16;
    const BUSY: i32 = 231;
    let mut tries = 0;
    let mut pipe = loop {
        match std::fs::OpenOptions::new().read(true).write(true).security_qos_flags(IDENTIFICATION).open(name) {
            Ok(pipe) => break pipe,
            Err(error) if error.raw_os_error() == Some(BUSY) && tries < 20 => {
                tries += 1;
                std::thread::sleep(Duration::from_millis(15));
            }
            Err(_) => return Err("unavailable".into()),
        }
    };
    // Any program could have taken the name: only nekodrop gets to see what is sent.
    if !server(&pipe).is_some_and(|path| path.to_string_lossy().eq_ignore_ascii_case(&app.to_string_lossy())) {
        return Err("identity".into());
    }
    let text = question.to_string();
    if text.len() > LIMIT {
        return Err("too_large".into());
    }
    pipe.write_all(&[&(text.len() as u32).to_le_bytes(), text.as_bytes()].concat()).map_err(|_| "transport")?;
    let mut length = [0; 4];
    pipe.read_exact(&mut length).map_err(|_| "unknown_outcome")?;
    let length = u32::from_le_bytes(length) as usize;
    if length > LIMIT {
        return Err("too_large".into());
    }
    let mut answer = vec![0; length];
    pipe.read_exact(&mut answer).map_err(|_| "unknown_outcome")?;
    let mut answer: Value = serde_json::from_slice(&answer).map_err(|_| "unknown_outcome")?;
    if answer["ok"] == true {
        return Ok(answer["data"].take());
    }
    Err(answer["error"].as_str().unwrap_or("unknown_outcome").into())
}

fn ask(question: &Value) -> Result<Value, String> {
    let app = installed().ok_or("missing")?;
    talk(&endpoint().map_err(|_| "unavailable")?, &app, question)
}

fn in_words(error: String) -> String {
    match error.as_str() {
        "stale_device" => "That iPhone just moved out of reach. Pick it again.",
        "busy" => "Another transfer is still starting. Try again in a moment.",
        "invalid_files" | "invalid_arguments" | "too_large" => "One of these can't be sent. Files have to be on this PC, and each needs its own name.",
        "not_linked" | "disabled" => "Swoop isn't allowed to send in nekodrop any more.",
        "unavailable" | "missing" => "nekodrop isn't open.",
        "transport" | "unknown_outcome" => "The connection to nekodrop was lost. Look at the iPhone before you send again.",
        _ => return format!("nekodrop couldn't do it ({error})."),
    }
    .into()
}

fn is_running(app: &Path) -> bool {
    let Some(wanted) = app.file_name().map(|name| name.to_string_lossy().into_owned()) else { return false };
    let mut entry = PROCESSENTRY32W { dwSize: size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
    unsafe {
        let Ok(all) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return false };
        let mut next = Process32FirstW(all, &mut entry);
        let mut found = false;
        while next.is_ok() && !found {
            let end = entry.szExeFile.iter().position(|c| *c == 0).unwrap_or(entry.szExeFile.len());
            found = String::from_utf16_lossy(&entry.szExeFile[..end]).eq_ignore_ascii_case(&wanted);
            next = Process32NextW(all, &mut entry);
        }
        let _ = CloseHandle(all);
        found
    }
}

#[derive(Serialize)]
pub struct Nearby {
    /// What is still to do: "missing" (install nekodrop), "closed" (start it), "off" (its switch for
    /// other apps), "locked" (Swoop in its list), or "ready".
    state: &'static str,
    devices: Vec<Value>,
}

/// Asking is what makes nekodrop search, so only while the user looks at the list.
#[tauri::command(async)]
pub fn airdrop_devices() -> Result<Nearby, String> {
    let only = |state| Ok(Nearby { state, devices: Vec::new() });
    match ask(&json!({ "op": "devices" })) {
        Ok(mut found) => {
            let mut devices: Vec<Value> = serde_json::from_value(found["devices"].take()).unwrap_or_default();
            devices.retain(|device| device["target"]["protocol"] == "airdrop");
            Ok(Nearby { state: "ready", devices })
        }
        Err(error) => match error.as_str() {
            "missing" => only("missing"),
            "unavailable" => only(if installed().is_some_and(|app| is_running(&app)) { "off" } else { "closed" }),
            "disabled" => only("off"),
            "not_linked" => only("locked"),
            _ => Err(in_words(error)),
        },
    }
}

/// Starts nekodrop: quietly, or at its settings.
#[tauri::command(async)]
pub fn airdrop_start(settings: bool) -> Result<(), String> {
    let app = installed().ok_or("nekodrop isn't installed.")?;
    std::process::Command::new(app).arg(if settings { "--settings" } else { "--background" }).spawn().map(drop).map_err(|e| format!("Couldn't start nekodrop: {e}"))
}

#[derive(Serialize)]
pub struct Item {
    path: String,
    name: String,
    /// None for a folder.
    size: Option<u64>,
    /// What Explorer shows for it, as a data address.
    picture: Option<String>,
}

/// What the card shows about files; one that is gone is left out.
#[tauri::command(async)]
pub fn airdrop_files(paths: Vec<String>) -> Vec<Item> {
    use base64::Engine;
    let known = paths.into_iter().take(MOST).filter_map(|path| {
        let about = std::fs::metadata(&path).ok()?;
        let name = Path::new(&path).file_name()?.to_string_lossy().into_owned();
        let picture = ps_windows::file_picture_png(Path::new(&path), 192).map(|png| format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png)));
        Some(Item { name, size: about.is_file().then(|| about.len()), picture, path })
    });
    known.collect()
}

/// AirDrop takes files only, so a folder goes as a zip. Windows has its own tar, which makes them.
fn zipped(folder: &Path, into: &Path) -> Result<PathBuf, String> {
    let name = folder.file_name().ok_or("A whole drive can't be sent.")?;
    let parent = folder.parent().ok_or("A whole drive can't be sent.")?;
    std::fs::create_dir_all(into).map_err(|e| e.to_string())?;
    let zip = into.join(format!("{}.zip", name.to_string_lossy()));
    let tar = PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into())).join(r"System32\tar.exe");
    // The name starts with "./": one that begins with "-" or "@" would mean something else.
    let made = std::process::Command::new(tar).args(["-a", "-c", "-f"]).arg(&zip).arg("-C").arg(parent).arg(Path::new(".").join(name)).creation_flags(NO_WINDOW).output();
    match made {
        Ok(out) if out.status.success() => Ok(zip),
        _ => Err(format!("Couldn't make a zip of {}.", name.to_string_lossy())),
    }
}

#[tauri::command(async)]
pub fn airdrop_send(state: tauri::State<'_, crate::AppState>, target: Value, paths: Vec<String>) -> Result<Value, String> {
    let zips = state.data_dir.join("airdrop");
    // Yesterday's: the phone has them by now.
    for old in std::fs::read_dir(&zips).into_iter().flatten().flatten() {
        if old.metadata().and_then(|m| m.modified()).is_ok_and(|at| at.elapsed().is_ok_and(|age| age > Duration::from_secs(86_400))) {
            let _ = std::fs::remove_dir_all(old.path());
        }
    }
    let now = zips.join(crate::epoch_ms().to_string());
    let paths = paths.into_iter().map(|path| if Path::new(&path).is_dir() { zipped(Path::new(&path), &now).map(|zip| zip.to_string_lossy().into_owned()) } else { Ok(path) }).collect::<Result<Vec<_>, _>>()?;
    ask(&json!({ "op": "send_files", "target": target, "paths": paths })).map_err(in_words)
}

/// How a transfer is going.
#[tauri::command(async)]
pub fn airdrop_transfer(id: String) -> Result<Value, String> {
    ask(&json!({ "op": "transfer", "id": id })).map_err(in_words)
}

#[tauri::command(async)]
pub fn airdrop_cancel(id: String) -> Result<(), String> {
    ask(&json!({ "op": "cancel", "id": id })).map(drop).map_err(in_words)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::windows::io::FromRawHandle;
    use windows::core::HSTRING;
    use windows::Win32::Storage::FileSystem::PIPE_ACCESS_DUPLEX;
    use windows::Win32::System::Pipes::{ConnectNamedPipe, CreateNamedPipeW, PIPE_REJECT_REMOTE_CLIENTS};

    /// Answers once, and gives back what it was asked.
    fn stand_in(name: &str, answer: &'static str) -> std::thread::JoinHandle<Option<Value>> {
        let pipe = unsafe { CreateNamedPipeW(&HSTRING::from(name), PIPE_ACCESS_DUPLEX, PIPE_REJECT_REMOTE_CLIENTS, 1, 4096, 4096, 0, None) };
        let mut pipe = unsafe { std::fs::File::from_raw_handle(pipe.0) };
        std::thread::spawn(move || {
            let _ = unsafe { ConnectNamedPipe(HANDLE(pipe.as_raw_handle()), None) };
            let mut length = [0; 4];
            pipe.read_exact(&mut length).ok()?;
            let mut text = vec![0; u32::from_le_bytes(length) as usize];
            pipe.read_exact(&mut text).ok()?;
            pipe.write_all(&[&(answer.len() as u32).to_le_bytes(), answer.as_bytes()].concat()).ok()?;
            let _ = pipe.sync_all();
            serde_json::from_slice(&text).ok()
        })
    }

    #[test]
    fn it_talks_to_nekodrop_and_to_nobody_else() {
        let me = std::env::current_exe().unwrap();
        let name = |what: &str| format!(r"\\.\pipe\swoop-airdrop-test-{}-{what}", std::process::id());
        let question = json!({ "op": "devices" });

        let server = stand_in(&name("yes"), r#"{"ok":true,"data":{"devices":[]}}"#);
        assert_eq!(talk(&name("yes"), &me, &question), Ok(json!({ "devices": [] })));
        assert_eq!(server.join().unwrap(), Some(question.clone()));

        let server = stand_in(&name("no"), r#"{"ok":false,"error":"not_linked"}"#);
        assert_eq!(talk(&name("no"), &me, &question), Err("not_linked".into()));
        server.join().unwrap();

        let server = stand_in(&name("other"), "{}");
        assert_eq!(talk(&name("other"), Path::new(r"C:\nekodrop.exe"), &question), Err("identity".into()));
        assert_eq!(server.join().unwrap(), None, "another program never sees the question");

        assert_eq!(talk(&name("nobody"), &me, &question), Err("unavailable".into()));
        assert!(endpoint().unwrap().starts_with(r"\\.\pipe\nekodrop-app-v1-"));
    }

    #[test]
    fn a_folder_becomes_a_zip() {
        let base = std::env::temp_dir().join(format!("swoop-airdrop-{}", std::process::id()));
        let folder = base.join("-Trip 2026 é");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("note.txt"), "hello").unwrap();
        let zip = zipped(&folder, &base.join("out")).unwrap();
        let mut made = zip::ZipArchive::new(std::fs::File::open(&zip).unwrap()).unwrap();
        assert!((0..made.len()).any(|i| made.by_index(i).unwrap().name().ends_with("note.txt")));
        let about = airdrop_files(vec![folder.to_string_lossy().into(), base.join("gone").to_string_lossy().into()]);
        assert_eq!(about.len(), 1);
        assert!(about[0].size.is_none() && about[0].picture.is_some());
        let _ = std::fs::remove_dir_all(&base);
    }
}
