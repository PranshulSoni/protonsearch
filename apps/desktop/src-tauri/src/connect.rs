//! One-click setup of Swoop's MCP server (mcp.rs) in the AI apps on this PC: each app keeps
//! its servers in a settings file, and Swoop adds or removes only its own entry there.

use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Map, Value};

/// The entry's name in every app.
const NAME: &str = "swoop";

#[derive(Clone, Copy, PartialEq)]
enum Format {
    /// {"mcpServers": {"swoop": {"command", "args"}}}
    Servers,
    /// The same, plus the fields Copilot wants.
    Copilot,
    /// {"mcp": {"servers": {"swoop": {"type": "local", "command": [..]}}}}, or without "servers" before version 2.
    OpenCode,
    /// [mcp_servers.swoop] in TOML.
    Codex,
}

struct App {
    id: &'static str,
    name: &'static str,
    format: Format,
    /// What the user does after connecting.
    next: &'static str,
    /// Its settings files; empty when the app isn't on this PC.
    files: Vec<PathBuf>,
}

/// An AI app on this PC, as the Connect page shows it.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiApp {
    id: &'static str,
    name: &'static str,
    connected: bool,
    /// It has started Swoop's server since it was connected.
    used: bool,
    next: &'static str,
}

/// The folders AI apps keep their settings in.
pub struct Places {
    home: PathBuf,
    roaming: PathBuf,
    local: PathBuf,
}

impl Places {
    pub fn of_user() -> Result<Self, String> {
        let var = |name| std::env::var_os(name).map(PathBuf::from).ok_or("Windows didn't say where your folders are.");
        Ok(Self { home: var("USERPROFILE")?, roaming: var("APPDATA")?, local: var("LOCALAPPDATA")? })
    }

    fn apps(&self) -> Vec<App> {
        let Self { home, roaming, local } = self;
        let app = |id, name, format, next, marker: PathBuf, file: PathBuf| App {
            id,
            name,
            format,
            next,
            files: if marker.exists() { vec![file] } else { vec![] },
        };
        // Installed from the Microsoft Store format, Claude can keep its settings in its package's folder.
        let packages = std::fs::read_dir(local.join("Packages")).into_iter().flatten().flatten();
        let claude = packages
            .filter(|dir| dir.file_name().to_string_lossy().contains("Claude"))
            .map(|dir| dir.path().join("LocalCache").join("Roaming").join("Claude"))
            .chain([roaming.join("Claude")])
            .filter(|dir| dir.is_dir())
            .map(|dir| dir.join("claude_desktop_config.json"))
            .collect();
        let opencode = home.join(".config").join("opencode");
        let commented = opencode.join("opencode.jsonc");
        let opencode_file = if commented.exists() { commented } else { opencode.join("opencode.json") };
        let session = "Start a new session, then ask for a card.";
        vec![
            App { id: "claude", name: "Claude", format: Format::Servers, next: "Quit Claude from the tray, open it again, then ask for a card.", files: claude },
            app("claude-code", "Claude Code", Format::Servers, session, home.join(".claude.json"), home.join(".claude.json")),
            app("codex", "Codex", Format::Codex, session, home.join(".codex"), home.join(".codex").join("config.toml")),
            app("cursor", "Cursor", Format::Servers, "Restart Cursor, then ask for a card.", home.join(".cursor"), home.join(".cursor").join("mcp.json")),
            app("copilot", "VS Code (Copilot)", Format::Copilot, "Restart VS Code, then ask Copilot for a card.", roaming.join("Code"), home.join(".copilot").join("mcp-config.json")),
            app("gemini", "Gemini CLI", Format::Servers, session, home.join(".gemini").join("settings.json"), home.join(".gemini").join("settings.json")),
            app("antigravity", "Antigravity", Format::Servers, "Restart Antigravity, then ask for a card.", home.join(".gemini").join("config"), home.join(".gemini").join("config").join("mcp_config.json")),
            app("windsurf", "Windsurf", Format::Servers, "Restart Windsurf, then ask for a card.", home.join(".codeium").join("windsurf"), home.join(".codeium").join("windsurf").join("mcp_config.json")),
            app("opencode", "OpenCode", Format::OpenCode, session, opencode, opencode_file),
        ]
    }
}

pub fn list(places: &Places, data_dir: &Path, exe: &str) -> Vec<AiApp> {
    places
        .apps()
        .into_iter()
        .filter(|app| !app.files.is_empty())
        .map(|app| AiApp {
            id: app.id,
            name: app.name,
            next: app.next,
            used: seen_file(data_dir, app.id).exists(),
            connected: app.files.iter().all(|file| read(file).is_ok_and(|text| edit(&app, &text, Some(exe)).is_ok_and(|new| new.is_none()))),
        })
        .collect()
}

/// Adds Swoop to an app, or takes it out.
pub fn set(places: &Places, data_dir: &Path, id: &str, exe: &str, on: bool) -> Result<(), String> {
    let app = places.apps().into_iter().find(|app| app.id == id && !app.files.is_empty()).ok_or("That app isn't on this PC.")?;
    for file in &app.files {
        let unreadable = |reason: String| format!("Swoop left {}'s settings alone: {reason} Use \"Copy setup\" instead.", app.name);
        let text = read(file).map_err(unreadable)?;
        if let Some(new) = edit(&app, &text, on.then_some(exe)).map_err(unreadable)? {
            write(file, &new).map_err(|error| format!("Couldn't save {}'s settings: {error}", app.name))?;
        }
    }
    let _ = std::fs::remove_file(seen_file(data_dir, app.id));
    Ok(())
}

fn seen_file(data_dir: &Path, id: &str) -> PathBuf {
    data_dir.join("ai-seen").join(id)
}

/// Called by the server itself (`--mcp <app>`): that app has found Swoop.
pub fn seen(data_dir: &Path, id: &str) {
    if id.bytes().all(|b| b.is_ascii_lowercase() || b == b'-') {
        let file = seen_file(data_dir, id);
        let _ = file.parent().map(std::fs::create_dir_all);
        let _ = std::fs::write(file, "");
    }
}

/// Starts Swoop's server the way an AI app does, and asks it for its tools.
pub fn test(exe: &str) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let failed = |reason: String| format!("It's added, but Swoop didn't answer a test: {reason}");
    let mut server = Command::new(exe)
        .arg("--mcp")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
        .spawn()
        .map_err(|error| failed(error.to_string()))?;
    let (mut input, output) = (server.stdin.take(), server.stdout.take());
    let (send, answers) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        for line in output.into_iter().flat_map(|output| BufReader::new(output).lines()).map_while(Result::ok) {
            let _ = send.send(line);
        }
    });
    let mut ask = |message: Value| -> Result<Value, String> {
        writeln!(input.as_mut().ok_or("it closed.")?, "{message}").map_err(|error| error.to_string())?;
        let answer = answers.recv_timeout(Duration::from_secs(10)).map_err(|_| "it took too long.")?;
        serde_json::from_str(&answer).map_err(|error| error.to_string())
    };
    let result = ask(json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "swoop-test", "version": "1"}}}))
        .and_then(|_| ask(json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})))
        .and_then(|answer| answer["result"]["tools"].as_array().filter(|tools| !tools.is_empty()).map(|_| ()).ok_or("it has no tools.".into()));
    let _ = server.kill();
    let _ = server.wait();
    result.map_err(failed)
}

/// The setup any other MCP app accepts.
pub fn snippet(exe: &str) -> String {
    pretty(&json!({"mcpServers": {NAME: entry(Format::Servers, exe, None)}}))
}

fn read(file: &Path) -> Result<String, String> {
    match std::fs::read_to_string(file) {
        Ok(text) => Ok(text),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(_) => Err("the file can't be read.".into()),
    }
}

/// Through a second file, so a crash never leaves the app half its settings.
fn write(file: &Path, text: &str) -> std::io::Result<()> {
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir)?;
    }
    // A link (dotfiles) stays a link.
    let file = std::fs::canonicalize(file).unwrap_or_else(|_| file.to_owned());
    let part = file.with_extension("swoop-part");
    std::fs::write(&part, text)?;
    std::fs::rename(&part, &file).inspect_err(|_| {
        let _ = std::fs::remove_file(&part);
    })
}

fn pretty(value: &Value) -> String {
    serde_json::to_string_pretty(value).unwrap_or_default()
}

/// `id` tells the server which app started it; entries from before that are still fine.
fn entry(format: Format, exe: &str, id: Option<&str>) -> Value {
    let command: Vec<&str> = [exe, "--mcp"].into_iter().chain(id).collect();
    let args = &command[1..];
    match format {
        Format::OpenCode => json!({"type": "local", "command": command}),
        Format::Copilot => json!({"type": "stdio", "command": exe, "args": args, "tools": ["*"]}),
        _ => json!({"command": exe, "args": args}),
    }
}

/// The settings with Swoop's entry pointing at `exe`, or without it; None when nothing changes.
fn edit(app: &App, text: &str, exe: Option<&str>) -> Result<Option<String>, String> {
    let format = app.format;
    if format == Format::Codex {
        return edit_toml(text, exe);
    }
    let text = text.trim_start_matches('\u{feff}');
    let mut root: Value = if text.trim().is_empty() {
        json!({})
    } else {
        serde_json::from_str(text).map_err(|_| "it isn't plain JSON (it may have comments).")?
    };
    let odd = "it isn't laid out the way Swoop expects.";
    let path: &[&str] = match format {
        Format::OpenCode if root["mcp"].as_object().is_some_and(|mcp| !mcp.is_empty() && !mcp.contains_key("servers")) => &["mcp"],
        Format::OpenCode => &["mcp", "servers"],
        _ => &["mcpServers"],
    };
    let mut servers: &mut Map<String, Value> = root.as_object_mut().ok_or(odd)?;
    for key in path {
        if exe.is_none() && !servers.contains_key(*key) {
            return Ok(None);
        }
        servers = servers.entry(*key).or_insert_with(|| json!({})).as_object_mut().ok_or(odd)?;
    }
    match exe {
        Some(exe) => {
            let wanted = entry(format, exe, Some(app.id));
            let command = |entry: &Value| (entry["command"].clone(), entry["args"].clone());
            // Fields the app or the user added to the entry are fine.
            if servers.get(NAME).is_some_and(|old| [&wanted, &entry(format, exe, None)].iter().any(|fine| command(old) == command(fine)) && old["enabled"] != false && old["disabled"] != true) {
                return Ok(None);
            }
            servers.insert(NAME.into(), wanted);
        }
        None => {
            if servers.shift_remove(NAME).is_none() {
                return Ok(None);
            }
        }
    }
    Ok(Some(pretty(&root) + "\n"))
}

/// Codex's TOML, edited as text so comments and layout stay as they are.
fn edit_toml(text: &str, exe: Option<&str>) -> Result<Option<String>, String> {
    let header = |line: &str| line.trim().strip_prefix('[').map(|rest| rest.split(']').next().unwrap_or("").replace(['"', '\'', ' '], ""));
    let ours = |name: &str| name == "mcp_servers.swoop" || name.starts_with("mcp_servers.swoop.");
    if text.lines().any(|line| line.trim_start().strip_prefix("mcp_servers").is_some_and(|rest| rest.trim_start().starts_with(['=', '.']))) {
        return Err("its MCP servers are written in a way Swoop doesn't edit.".into());
    }
    let mut inside = false;
    let (mut kept, mut old) = (String::new(), String::new());
    for line in text.split_inclusive('\n') {
        if let Some(name) = header(line) {
            inside = ours(&name);
        }
        if inside { &mut old } else { &mut kept }.push_str(line);
    }
    let Some(exe) = exe else {
        return Ok((!old.is_empty()).then_some(kept));
    };
    // A JSON string is also a valid TOML string.
    let command = format!("command = {}", json!(exe));
    let has = |wanted: &str| old.lines().any(|line| line.trim() == wanted);
    if has(&command) && (has("args = [\"--mcp\"]") || has("args = [\"--mcp\", \"codex\"]")) && !has("enabled = false") {
        return Ok(None);
    }
    let gap = if kept.is_empty() || kept.ends_with("\n\n") { "" } else if kept.ends_with('\n') { "\n" } else { "\n\n" };
    Ok(Some(format!("{kept}{gap}[mcp_servers.{NAME}]\n{command}\nargs = [\"--mcp\", \"codex\"]\n")))
}

#[cfg(test)]
mod tests {
    use super::*;

    const EXE: &str = r"C:\Program Files\Swoop\Swoop.exe";

    fn edit(format: Format, text: &str, exe: Option<&str>) -> Result<Option<String>, String> {
        super::edit(&App { id: "x", name: "X", format, next: "", files: vec![] }, text, exe)
    }

    #[test]
    fn json_settings_keep_everything_else() {
        let old = r#"{"zoom": 1.5, "mcpServers": {"notion": {"url": "https://x.y"}}, "a": [1, null]}"#;
        let new = edit(Format::Servers, old, Some(EXE)).unwrap().unwrap();
        let value: Value = serde_json::from_str(&new).unwrap();
        assert_eq!(value["mcpServers"]["swoop"], json!({"command": EXE, "args": ["--mcp", "x"]}));
        assert_eq!(edit(Format::Servers, &new.replace(",\n        \"x\"", ""), Some(EXE)).unwrap(), None, "connected by an older Swoop");
        assert!(new.find("zoom").unwrap() < new.find("mcpServers").unwrap() && new.find("notion").unwrap() < new.find("swoop").unwrap(), "same order");
        assert_eq!(edit(Format::Servers, &new, Some(EXE)).unwrap(), None, "already connected");
        assert!(edit(Format::Servers, &new, Some("D:\\Swoop.exe")).unwrap().is_some(), "Swoop moved");
        let gone: Value = serde_json::from_str(&edit(Format::Servers, &new, None).unwrap().unwrap()).unwrap();
        assert_eq!(gone, serde_json::from_str::<Value>(old).unwrap());
        assert_eq!(edit(Format::Servers, "{}", None).unwrap(), None);
        assert!(edit(Format::Servers, "", Some(EXE)).unwrap().is_some(), "a new file");
        for broken in ["{ // mine\n}", "[]", r#"{"mcpServers": 3}"#] {
            assert!(edit(Format::Servers, broken, Some(EXE)).is_err(), "never overwritten: {broken}");
        }
    }

    #[test]
    fn opencode_follows_the_files_own_version() {
        let first = edit(Format::OpenCode, r#"{"mcp": {"x": {"type": "local", "command": ["x"]}}}"#, Some(EXE)).unwrap().unwrap();
        assert_eq!(serde_json::from_str::<Value>(&first).unwrap()["mcp"]["swoop"]["command"], json!([EXE, "--mcp", "x"]));
        let second = edit(Format::OpenCode, "{}", Some(EXE)).unwrap().unwrap();
        assert_eq!(serde_json::from_str::<Value>(&second).unwrap()["mcp"]["servers"]["swoop"]["type"], "local");
        assert_eq!(edit(Format::OpenCode, &second, Some(EXE)).unwrap(), None);
    }

    #[test]
    fn codex_settings_keep_comments_and_order() {
        let old = "# mine\nmodel = \"x\"\n\n[mcp_servers.a]\ncommand = \"a\"\n\n[profiles.b]\nz = 1\n";
        let new = edit(Format::Codex, old, Some(EXE)).unwrap().unwrap();
        assert_eq!(new, format!("{old}\n[mcp_servers.swoop]\ncommand = \"C:\\\\Program Files\\\\Swoop\\\\Swoop.exe\"\nargs = [\"--mcp\", \"codex\"]\n"));
        assert_eq!(edit(Format::Codex, &new, Some(EXE)).unwrap(), None);
        assert_eq!(edit(Format::Codex, &new, None).unwrap().unwrap().trim_end(), old.trim_end());
        let moved = new.replace("[profiles.b]", "[mcp_servers.swoop.env]\nA = \"1\"\n\n[profiles.b]");
        assert_eq!(edit(Format::Codex, &moved, None).unwrap().unwrap().trim_end(), old.trim_end());
        assert!(edit(Format::Codex, "mcp_servers = {}\n", Some(EXE)).is_err());
    }

    #[test]
    fn finds_connects_and_disconnects_the_apps_on_this_pc() {
        let root = std::env::temp_dir().join(format!("swoop-connect-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let places = Places { home: root.join("home"), roaming: root.join("roaming"), local: root.join("local") };
        assert!(list(&places, &root, EXE).is_empty());
        for dir in ["home/.cursor", "home/.codex", "roaming/Code", "local/Packages/AnthropicPBC.Claude_x/LocalCache/Roaming/Claude"] {
            std::fs::create_dir_all(root.join(dir)).unwrap();
        }
        let state = || list(&places, &root, EXE).iter().map(|app| (app.id, app.connected)).collect::<Vec<_>>();
        assert_eq!(state(), [("claude", false), ("codex", false), ("cursor", false), ("copilot", false)]);
        for id in ["claude", "codex", "cursor", "copilot"] {
            set(&places, &root, id, EXE, true).unwrap();
        }
        assert!(state().iter().all(|(_, connected)| *connected));
        let used = || list(&places, &root, EXE).iter().filter(|app| app.used).map(|app| app.id).collect::<Vec<_>>();
        seen(&root, "cursor");
        seen(&root, "../out");
        assert_eq!(used(), ["cursor"]);
        assert!(root.join("home/.copilot/mcp-config.json").exists());
        set(&places, &root, "cursor", EXE, false).unwrap();
        assert_eq!(state()[2], ("cursor", false));
        assert!(used().is_empty() && !root.join("out").exists());
        assert!(set(&places, &root, "windsurf", EXE, true).is_err());
        std::fs::remove_dir_all(root).unwrap();
    }
}
