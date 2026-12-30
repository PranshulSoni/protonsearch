//! What only Swoop Developer has (the `developer` feature, see docs/release/BUILD.md): reviewing
//! and removing what is in the Store, trying a plugin from its folder while it is written, plugin
//! logs, and the inspector for Swoop's own windows.

use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager, State};

use crate::account::Inbox;
use crate::plugins::{self, PluginInfo};
use crate::{image, plugin_log, plugin_program, review, shot, AppState};

/// A plugin that waits for a review.
#[tauri::command(async)]
pub fn review_open(state: State<'_, AppState>, id: String) -> Result<review::Review, String> {
    review::open(&state.data_dir, &Inbox::default(), &id)
}

/// Puts it in the Store, or refuses it for a reason. "review:progress" says how far it is.
#[tauri::command(async)]
pub fn review_decide(app: AppHandle, state: State<'_, AppState>, id: String, refused: Option<String>) -> Result<(), String> {
    let inbox = Inbox::default();
    match refused {
        Some(reason) => review::refuse(&state.data_dir, &inbox, &id, &reason),
        None => review::approve(&state.data_dir, &inbox, &id, &|step| {
            let _ = app.emit("review:progress", step);
        }),
    }?;
    let _ = app.emit("account:changed", ());
    Ok(())
}

/// Installs a plugin that waits for a review on this PC, to see how it works.
#[tauri::command(async)]
pub fn review_try(app: AppHandle, state: State<'_, AppState>, id: String) -> Result<(), String> {
    let done = review::unpacked(&state.data_dir, &id, |folder| put(&state.data_dir, folder, &|id| state.programs.stop(id)));
    crate::plugins_changed(&app, done.map(|(_, all)| all)).map(drop)
}

/// Takes a plugin out of the Store. Whoever has it keeps it.
#[tauri::command(async)]
pub fn store_remove(state: State<'_, AppState>, id: String) -> Result<(), String> {
    review::remove(&state.data_dir, &id)
}

/// Whether a plugin's program runs, and the last lines of its log.
#[tauri::command(async)]
pub fn developer_log(state: State<'_, AppState>, id: String) -> (bool, Vec<String>) {
    (plugin_program::running(&state.data_dir, &id).is_some(), plugin_log::tail(&state.data_dir, &id, 200))
}

#[tauri::command(async)]
pub fn developer_restart(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.programs.restart(&id).map(drop)
}

/// Shows a plugin's installed folder, or Swoop's data without one.
#[tauri::command(async)]
pub fn developer_folder(state: State<'_, AppState>, id: Option<String>) -> Result<PathBuf, String> {
    match id {
        Some(id) if plugins::valid_id(&id) => Ok(plugins::plugins_dir(&state.data_dir).join(id).join("manifest.json")),
        Some(_) => Err("Unknown plugin.".into()),
        None => Ok(state.data_dir.join("settings.json")),
    }
}

/// Opens the browser's inspector for one of Swoop's windows.
#[tauri::command]
pub fn developer_inspect(app: AppHandle, window: String) -> Result<(), String> {
    app.get_webview_window(&window).ok_or("That window isn't open. Open it once, then try again.")?.open_devtools();
    Ok(())
}

#[tauri::command]
pub fn developer_reload(app: AppHandle) {
    for window in app.webview_windows().values() {
        let _ = window.eval("location.reload()");
    }
}

/// Every rule a plugin in a folder breaks, and its picture. Nothing is installed.
#[tauri::command(async)]
pub fn developer_check(app: AppHandle, state: State<'_, AppState>, folder: PathBuf) -> (bool, String, Option<String>) {
    match shot::check(&state.data_dir, &folder, |manifest, files| shot::take(&app, manifest, files)) {
        Ok(answer) => (true, answer.text, answer.photo),
        Err(answer) => (false, answer.text, answer.photo),
    }
}

/// The folder being tried; another one, or none, ends it.
static TRYING: Mutex<Option<PathBuf>> = Mutex::new(None);
static TURN: AtomicUsize = AtomicUsize::new(0);

#[tauri::command]
pub fn developer_trying() -> Option<PathBuf> {
    TRYING.lock().ok()?.clone()
}

/// Installs the plugin in a folder, and again whenever one of its files is saved.
/// "developer:tried" follows each time, with the plugin's name or what is wrong.
#[tauri::command(async)]
pub fn developer_try(app: AppHandle, folder: Option<PathBuf>) -> Result<(), String> {
    let turn = TURN.fetch_add(1, Ordering::SeqCst) + 1;
    TRYING.lock().map_err(|e| e.to_string())?.clone_from(&folder);
    let Some(folder) = folder else { return Ok(()) };
    std::thread::spawn(move || {
        let mut last = None;
        while TURN.load(Ordering::SeqCst) == turn {
            let now = stamp(&folder);
            if last != Some(now) {
                last = Some(now);
                let state = app.state::<AppState>();
                let done = put(&state.data_dir, &folder, &|id| state.programs.stop(id));
                let told = match crate::plugins_changed(&app, done.as_ref().map(|(_, all)| all.clone()).map_err(String::clone)) {
                    Ok(_) => serde_json::json!({ "name": done.map(|(name, _)| name).ok() }),
                    Err(error) => serde_json::json!({ "error": error }),
                };
                let _ = app.emit("developer:tried", told);
            }
            std::thread::sleep(Duration::from_millis(500));
        }
    });
    Ok(())
}

/// Changes when a file of the plugin is saved. A large `bundle` counts by its size and time.
fn stamp(folder: &Path) -> u64 {
    let mut hash = DefaultHasher::new();
    let mut names = vec!["manifest.json".to_owned()];
    if let Ok((manifest, _)) = plugins::read_folder(folder) {
        names.extend(plugins::required_files(&manifest).map(str::to_owned));
        names.extend(manifest.bundle.iter().cloned());
    }
    for name in names {
        let about = std::fs::metadata(folder.join(&name)).ok();
        (name, about.as_ref().map(|file| file.len()), about.and_then(|file| file.modified().ok())).hash(&mut hash);
    }
    hash.finish()
}

/// The folder is the developer's own, so its program is on at once.
fn put(data_dir: &Path, folder: &Path, stop: &dyn Fn(&str)) -> Result<(String, Vec<PluginInfo>), String> {
    let (mut manifest, files) = plugins::read_folder(folder)?;
    let broken = crate::plugin_rules::content_problems(&manifest, &files);
    manifest.image = image::from_folder(data_dir, &manifest, &files, folder)?;
    if manifest.photo.is_none() {
        manifest.photo = plugins::package(data_dir, &manifest.id).ok().and_then(|(old, _)| old.photo);
    }
    stop(&manifest.id);
    let all = plugins::install_approved(data_dir, &manifest, &files, false)?;
    let name = if broken.is_empty() { manifest.name } else { format!("{}, but it breaks a rule: {}", manifest.name, broken.join(" ")) };
    Ok((name, all))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_saved_file_installs_the_plugin_again() {
        let data = std::env::temp_dir().join(format!("ps-developer-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&data);
        let folder = data.join("mine");
        std::fs::create_dir_all(&folder).unwrap();
        let write = |name: &str, text: &str| std::fs::write(folder.join(name), text).unwrap();
        write("manifest.json", r#"{"id":"dev-tide","name":"Tide","version":"1.0.0","apiVersion":1,"card":"card.html","description":"The tide.","run":["powershell","app.ps1"],"files":["app.ps1"]}"#);
        write("app.ps1", "'{}'");
        write("card.html", "<p>One</p><script>swoop.onShow(() => {})</script>");
        let before = stamp(&folder);
        assert_eq!(before, stamp(&folder));
        let (name, all) = put(&data, &folder, &|_| ()).unwrap();
        let plugin = all.iter().find(|one| one.manifest.id == "dev-tide").unwrap();
        assert!(plugin.enabled && plugin.runnable && name.starts_with("Tide, but"), "{name}");

        write("card.html", "<p>Second</p><script>swoop.onShow(() => {})</script>");
        assert_ne!(before, stamp(&folder));
        put(&data, &folder, &|_| ()).unwrap();
        assert!(plugins::source(&data, "dev-tide", "card.html").unwrap().contains("Second"), "the same version, new code");
        // A plugin someone sent is tried the same way.
        let id = "c487dc94-257e-4368-84f8-710da0c78526";
        std::fs::create_dir_all(data.join("review")).unwrap();
        std::fs::write(data.join("review").join(format!("{id}.json")), r#"{"manifest":{"id":"sent-moon","name":"Moon","version":"1.0.0","apiVersion":1,"card":"card.html","description":"The moon."},"files":{"card.html":"<p>Full</p>"},"category":"Fun"}"#).unwrap();
        let (_, all) = review::unpacked(&data, id, |folder| put(&data, folder, &|_| ())).unwrap();
        assert!(all.iter().any(|one| one.manifest.id == "sent-moon" && one.enabled) && !data.join("review").join(id).exists());

        write("manifest.json", "{");
        assert!(put(&data, &folder, &|_| ()).unwrap_err().contains("manifest.json"));
        std::fs::remove_dir_all(&data).unwrap();
    }
}
