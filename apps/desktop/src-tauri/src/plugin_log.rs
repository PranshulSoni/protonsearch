//! What each plugin has been doing: `<data>/plugin-logs/<id>.log`, one line per event, newest
//! last. Written for the agent that has to fix the plugin (plugin_status, or the file itself).

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde_json::Value;

use crate::plugins::{self, PluginInfo};

const MAX_BYTES: u64 = 64 * 1024;
const MAX_LINE_CHARS: usize = 500;

pub fn path(data_dir: &Path, id: &str) -> PathBuf {
    data_dir.join("plugin-logs").join(format!("{id}.log"))
}

/// (value, setting name) of what the user typed in: it can be an API key, and agents read
/// the log, so it never holds the value itself.
pub fn private(plugin: &PluginInfo) -> Vec<(String, String)> {
    plugin
        .manifest
        .config
        .iter()
        .filter_map(|field| match plugin.config.get(&field.key) {
            Some(Value::String(value)) if value.len() >= 8 && field.default.as_str() != Some(value) => Some((value.clone(), field.key.clone())),
            _ => None,
        })
        .collect()
}

/// Adds a line, unless it only repeats the last one.
pub fn write(data_dir: &Path, id: &str, private: &[(String, String)], text: &str) {
    static LAST: Mutex<String> = Mutex::new(String::new());
    let mut text = text.trim().replace(['\r', '\n'], " ");
    for (value, key) in private {
        text = text.replace(value, &format!("({key})"));
    }
    let text: String = text.chars().take(MAX_LINE_CHARS).collect();
    let mut last = LAST.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let this = format!("{id} {text}");
    if text.is_empty() || *last == this {
        return;
    }
    *last = this;
    let path = path(data_dir, id);
    if path.parent().is_none_or(|folder| std::fs::create_dir_all(folder).is_err()) {
        return;
    }
    if std::fs::metadata(&path).is_ok_and(|m| m.len() > MAX_BYTES) {
        let old = String::from_utf8_lossy(&std::fs::read(&path).unwrap_or_default()).into_owned();
        let lines: Vec<&str> = old.lines().collect();
        let _ = std::fs::write(&path, lines[lines.len() / 2..].join("\n") + "\n");
    }
    let now = unsafe { windows::Win32::System::SystemInformation::GetLocalTime() };
    let time = format!("{:04}-{:02}-{:02} {:02}:{:02}:{:02}", now.wYear, now.wMonth, now.wDay, now.wHour, now.wMinute, now.wSecond);
    if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(file, "{time}  {text}");
    }
}

/// An error on the plugin's card or in its main.js.
pub fn from_app(data_dir: &Path, id: &str, text: &str) -> Result<(), String> {
    let plugin = plugins::list(data_dir).into_iter().find(|p| p.manifest.id == id).ok_or("Unknown plugin.")?;
    write(data_dir, id, &private(&plugin), text);
    Ok(())
}

/// The newest `count` lines.
pub fn tail(data_dir: &Path, id: &str, count: usize) -> Vec<String> {
    let text = String::from_utf8_lossy(&std::fs::read(path(data_dir, id)).unwrap_or_default()).into_owned();
    let lines: Vec<&str> = text.lines().collect();
    lines[lines.len().saturating_sub(count)..].iter().map(|line| line.to_string()).collect()
}
