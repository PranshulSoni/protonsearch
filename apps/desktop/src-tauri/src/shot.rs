//! The picture of a plugin that Swoop takes when an AI agent saves it. The card is drawn off
//! screen with the example data in the manifest's `sample` (none of the plugin's own code
//! besides the card runs, and nothing of the user's is in it), checked against the design rules
//! in dark and light, and photographed. The agent gets the picture back, so it sees its work.
//! `Swoop.exe --mcp` has no windows: it asks the running app through files in <data>/shots.

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{mpsc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::plugins::{self, Manifest, PluginInfo};

type Files = BTreeMap<String, String>;

#[derive(Serialize, Deserialize)]
pub struct Shot {
    /// data:image/webp
    pub photo: String,
    /// The design rules it breaks.
    pub problems: Vec<String>,
}

#[derive(Serialize, Deserialize)]
struct Request {
    manifest: Manifest,
    files: Files,
}

/// What to tell the agent, with the plugin's picture when there is one.
pub struct Answer {
    pub text: String,
    pub photo: Option<String>,
}

impl From<String> for Answer {
    fn from(text: String) -> Self {
        Self { text, photo: None }
    }
}

/// Checks an agent's plugin, takes its picture and saves it.
pub fn save(data_dir: &Path, mut manifest: Manifest, files: &Files, take: impl Fn(&Manifest, &Files) -> Result<Shot, String>) -> Result<PluginInfo, Answer> {
    // The picture is Swoop's own.
    manifest.photo = None;
    plugins::check_from_agent(&manifest, files)?;
    let shot = take(&manifest, files)?;
    if !shot.problems.is_empty() {
        let text = format!("This is how the plugin looks. It wasn't saved, because of these problems. Fix them all and send it again:\n- {}", shot.problems.join("\n- "));
        return Err(Answer { text, photo: Some(shot.photo) });
    }
    manifest.photo = Some(shot.photo);
    Ok(plugins::save_from_agent(data_dir, &manifest, files)?)
}

/// The same checks for a plugin in a folder, without saving it.
pub fn check(data_dir: &Path, folder: &Path, take: impl Fn(&Manifest, &Files) -> Result<Shot, String>) -> Result<Answer, Answer> {
    let (mut manifest, files) = plugins::read_folder(folder)?;
    plugins::adopt(data_dir, &mut manifest);
    plugins::check_from_agent(&manifest, &files)?;
    let Shot { photo, problems } = take(&manifest, &files)?;
    let photo = Some(photo);
    if problems.is_empty() {
        return Ok(Answer { text: "No rule is broken. Now look at the picture: is the answer the biggest thing, does everything line up, is any space empty or crowded?".into(), photo });
    }
    Err(Answer { text: format!("Fix these and check again:\n- {}", problems.join("\n- ")), photo })
}

/// The page being photographed, served at http://pscard.localhost/-/shot.
static PAGE: Mutex<String> = Mutex::new(String::new());

pub fn page() -> String {
    PAGE.lock().map(|page| page.clone()).unwrap_or_default()
}

fn html(manifest: &Manifest, files: &Files) -> String {
    let card = match manifest.card.as_ref().and_then(|name| files.get(name)) {
        Some(card) => card.clone(),
        None => results_card(manifest),
    };
    let mut config: serde_json::Map<_, _> = manifest.config.iter().map(|field| (field.key.clone(), field.default.clone())).collect();
    if let Some(example) = manifest.sample.as_ref().and_then(|sample| sample["config"].as_object()) {
        config.extend(example.clone());
    }
    let card = [crate::CARD_KIT, &card, include_str!("../plugins/card-check.html")].concat();
    let data = serde_json::json!({
        "name": manifest.name,
        "icon": manifest.icon,
        "config": config,
        "sample": manifest.sample,
        "card": card,
    });
    // "<" is escaped so nothing in it can end the script.
    include_str!("../plugins/shot.html").replacen("/*DATA*/ null", &data.to_string().replace('<', "\\u003c"), 1)
}

/// For a plugin without a card: its example results, as Search shows them.
fn results_card(manifest: &Manifest) -> String {
    let safe = |value: &serde_json::Value| value.as_str().unwrap_or("").replace('&', "&amp;").replace('<', "&lt;");
    let sample = manifest.sample.clone().unwrap_or_default();
    let rows: String = sample["results"]
        .as_array()
        .into_iter()
        .flatten()
        .take(5)
        .map(|row| format!(r#"<li><sw-icon name="arrow-up-right"></sw-icon><span class="grow"><div>{}</div><div class="muted">{}</div></span></li>"#, safe(&row["title"]), safe(&row["subtitle"])))
        .collect();
    format!(r#"<div class="tile row"><sw-icon name="search"></sw-icon><span class="title">{}</span></div><ul class="list">{rows}</ul>"#, safe(&sample["query"]))
}

/// Its window is open. It takes no focus, but the browser in it may, and the island would close
/// under the button the user just clicked.
pub static TAKING: AtomicU32 = AtomicU32::new(0);

struct Taking;

impl Drop for Taking {
    fn drop(&mut self) {
        // The window's last focus messages arrive a moment after it is gone.
        std::thread::spawn(|| {
            std::thread::sleep(Duration::from_millis(400));
            TAKING.fetch_sub(1, Ordering::SeqCst);
        });
    }
}

/// In the running app: draws, checks and photographs a plugin.
pub fn take(app: &AppHandle, manifest: &Manifest, files: &Files) -> Result<Shot, String> {
    static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());
    static COUNT: AtomicU32 = AtomicU32::new(0);
    let _one = ONE_AT_A_TIME.lock().unwrap_or_else(|error| error.into_inner());
    TAKING.fetch_add(1, Ordering::SeqCst);
    let _taking = Taking;
    *PAGE.lock().map_err(|error| error.to_string())? = html(manifest, files);

    let (done, waiting) = mpsc::channel::<String>();
    let url = "http://pscard.localhost/-/shot".parse().map_err(|_| "Bad address.")?;
    let mut builder = WebviewWindowBuilder::new(app, format!("shot-{}", COUNT.fetch_add(1, Ordering::Relaxed)), WebviewUrl::External(url))
        .title("Swoop")
        .inner_size(680.0, 383.0)
        .visible(false)
        .decorations(false)
        .shadow(false)
        .skip_taskbar(true)
        .focused(false)
        .focusable(false)
        .on_document_title_changed(move |_, title| {
            if let Some(problems) = title.strip_prefix("done:") {
                let _ = done.send(problems.to_owned());
            }
        });
    if let Some(args) = crate::cdp_browser_args() {
        builder = builder.additional_browser_args(&args);
    }
    if let Some(dir) = crate::webview_data_dir() {
        builder = builder.data_directory(dir);
    }
    let window = builder.build().map_err(|error| format!("Swoop couldn't open the card to take its picture: {error}"))?;
    crate::edge_ui::hide(&window);
    // Visible, or WebView2 doesn't draw it, but far off every screen. Moved there while hidden: a new
    // window asked to start off screen opens in the middle of the main one instead.
    let result = window
        .set_position(PhysicalPosition::new(-20_000, -20_000))
        .map_err(|error| error.to_string())
        .and_then(|_| {
            crate::show_without_focus(&window);
            photograph(&window, &waiting)
        });
    let _ = window.destroy();
    result
}

fn photograph(window: &WebviewWindow, waiting: &mpsc::Receiver<String>) -> Result<Shot, String> {
    // Taller than the picture, or a stray line shows at its lower edge.
    // The same sharpness on every screen. Before the card is drawn: a frame keeps its old size otherwise.
    devtools(window, "Emulation.setDeviceMetricsOverride", r#"{"width":680,"height":420,"deviceScaleFactor":2,"mobile":false}"#)?;
    // See-through around the island: the Plugins page puts its own colour behind it.
    devtools(window, "Emulation.setDefaultBackgroundColorOverride", r#"{"color":{"r":0,"g":0,"b":0,"a":0}}"#)?;
    let problems = waiting
        .recv_timeout(Duration::from_secs(15))
        .map_err(|_| "The card never finished loading. Look for a loop that never ends, or a script error.")?;
    let problems: Vec<String> = serde_json::from_str(&problems).map_err(|error| error.to_string())?;
    let answer = devtools(window, "Page.captureScreenshot", r#"{"format":"webp","quality":86,"clip":{"x":0,"y":0,"width":680,"height":383,"scale":1}}"#)?;
    let answer: serde_json::Value = serde_json::from_str(&answer).map_err(|error| error.to_string())?;
    let image = answer["data"].as_str().ok_or("Swoop couldn't take the picture.")?;
    Ok(Shot { photo: format!("data:image/webp;base64,{image}"), problems })
}

pub fn devtools(window: &WebviewWindow, method: &'static str, params: &'static str) -> Result<String, String> {
    let (send, receive) = mpsc::channel();
    window
        .with_webview(move |webview| unsafe {
            use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
            use windows_core::HSTRING;
            let answer = send.clone();
            let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |result, json| {
                let _ = answer.send(result.map(|_| json).map_err(|error| error.to_string()));
                Ok(())
            }));
            let asked = webview.controller().CoreWebView2().and_then(|core| core.CallDevToolsProtocolMethod(&HSTRING::from(method), &HSTRING::from(params), &handler));
            if let Err(error) = asked {
                let _ = send.send(Err(error.to_string()));
            }
        })
        .map_err(|error| error.to_string())?;
    receive.recv_timeout(Duration::from_secs(10)).map_err(|_| "Swoop couldn't take the picture.".to_string())?
}

/// Outside the app (`--mcp`): asks the running Swoop for the picture.
pub fn ask(data_dir: &Path, manifest: &Manifest, files: &Files) -> Result<Shot, String> {
    static COUNT: AtomicU32 = AtomicU32::new(0);
    let dir = data_dir.join("shots");
    let name = format!("{}-{}", std::process::id(), COUNT.fetch_add(1, Ordering::Relaxed));
    let (request, answer) = (dir.join(format!("{name}.json")), dir.join(format!("{name}.done")));
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    write(&request, &Request { manifest: manifest.clone(), files: files.clone() })?;
    for _ in 0..300 {
        std::thread::sleep(Duration::from_millis(100));
        if let Ok(text) = std::fs::read_to_string(&answer) {
            let _ = std::fs::remove_file(&answer);
            return serde_json::from_str::<Result<Shot, String>>(&text).map_err(|error| error.to_string())?;
        }
    }
    let _ = std::fs::remove_file(&request);
    Err("Swoop isn't open, so it couldn't take the plugin's picture. Ask the user to open Swoop (or close and open it after an update), then send the plugin again.".into())
}

/// Through a second name, so the other side never reads half a file.
fn write(file: &Path, value: &impl Serialize) -> Result<(), String> {
    let part = file.with_extension("part");
    std::fs::write(&part, serde_json::to_vec(value).map_err(|error| error.to_string())?).map_err(|error| error.to_string())?;
    std::fs::rename(part, file).map_err(|error| error.to_string())
}

/// In the running app, every couple of seconds: answers what `ask` left.
pub fn answer(data_dir: &Path, take: impl Fn(&Manifest, &Files) -> Result<Shot, String>) {
    for entry in std::fs::read_dir(data_dir.join("shots")).into_iter().flatten().flatten() {
        let path = entry.path();
        // Leftovers of an agent that stopped waiting.
        if entry.metadata().and_then(|meta| meta.modified()).is_ok_and(|at| at.elapsed().is_ok_and(|age| age > Duration::from_secs(60))) {
            let _ = std::fs::remove_file(&path);
            continue;
        }
        if path.extension().is_none_or(|end| end != "json") {
            continue;
        }
        let request = std::fs::read(&path).ok().and_then(|bytes| serde_json::from_slice::<Request>(&bytes).ok());
        let _ = std::fs::remove_file(&path);
        if let Some(Request { manifest, files }) = request {
            let _ = write(&path.with_extension("done"), &take(&manifest, &files));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_page_cannot_be_broken_out_of() {
        let manifest: Manifest = serde_json::from_value(serde_json::json!({
            "id": "x1", "name": "</script><b>", "version": "1.0.0", "apiVersion": 1, "main": "main.js",
            "sample": {"query": "flip", "results": [{"title": "<i>Heads"}]},
        }))
        .unwrap();
        let page = html(&manifest, &Files::new());
        assert!(!page.contains("</script><b>") && !page.contains("<i>Heads"));
    }
}
