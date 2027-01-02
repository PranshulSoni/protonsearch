//! Plugins (objective 10). A plugin is a folder in <data>/plugins/<id>/ with a
//! manifest.json, an optional main.js (search results and commands, run in a Web
//! Worker) and an optional card.html (an island card, run in a sandboxed iframe).
//! Built-in plugins ship inside the app and can be disabled but not uninstalled.
//! The Rust side only reads files and keeps enabled/config state; plugin code never
//! runs here.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

/// Plugin API the app implements. A manifest asking for another version is incompatible.
pub const API_VERSION: u32 = 1;
/// "network": public internet. "local-network": this PC and its network.
/// "pai": Swoop's agent may use the plugin's results and run its commands.
const PERMISSIONS: &[&str] = &["network", "local-network", "clipboard", "pai"];
pub const MAX_FILE_BYTES: u64 = 512 * 1024;
const MAX_FILES: usize = 50;
const MAX_TOTAL_BYTES: usize = 4 * 1024 * 1024;
static MUTATION: Mutex<()> = Mutex::new(());

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ConfigField {
    pub key: String,
    pub label: String,
    /// One of CONFIG_KINDS.
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default)]
    pub default: serde_json::Value,
    /// A line of help under the label.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub description: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub placeholder: String,
    /// The heading it is shown under.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub group: String,
    /// What "choice" and "many" offer.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub step: Option<f64>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub unit: String,
    /// Only shown while other settings have these values: {"units": "Metric"}.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub show_if: BTreeMap<String, serde_json::Value>,
}

const CONFIG_KINDS: &[&str] = &["text", "long", "secret", "number", "range", "boolean", "choice", "many", "color", "date", "time", "list"];

impl ConfigField {
    fn fits(&self, value: &serde_json::Value) -> bool {
        let text = |max: usize| value.as_str().is_some_and(|s| s.len() <= max);
        // "2026-01-31" against "0000-00-00": the same length, digits where the zeros are.
        let shaped = |shape: &str| {
            value.as_str().is_some_and(|s| {
                s.is_empty() || s.len() == shape.len() && s.chars().zip(shape.chars()).all(|(c, want)| if want == '0' { c.is_ascii_digit() } else { c == want })
            })
        };
        let texts = |ok: &dyn Fn(&str) -> bool| value.as_array().is_some_and(|all| all.len() <= 50 && all.iter().all(|one| one.as_str().is_some_and(ok)));
        let option = |one: &str| self.options.iter().any(|option| option == one);
        match self.kind.as_str() {
            "number" | "range" => value.as_f64().is_some_and(|n| self.min.is_none_or(|min| n >= min) && self.max.is_none_or(|max| n <= max)),
            "boolean" => value.is_boolean(),
            "choice" => value.as_str().is_some_and(option),
            "many" => texts(&option),
            "list" => texts(&|one| one.len() <= 200),
            "color" => value.as_str().is_some_and(is_hex),
            "date" => shaped("0000-00-00"),
            "time" => shaped("00:00"),
            "long" => text(10_000),
            "secret" => text(2_000),
            _ => text(500),
        }
    }

    /// Why an agent's setting can't be used.
    fn problem(&self) -> Option<String> {
        let label = &self.label;
        if !CONFIG_KINDS.contains(&self.kind.as_str()) {
            return Some(format!("Setting \"{label}\" has type \"{}\"; use one of {}.", self.kind, CONFIG_KINDS.join(", ")));
        }
        if self.key.is_empty() || !self.key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') || label.trim().is_empty() {
            return Some(format!("Setting \"{}\" needs a key of letters and digits, and a label.", self.key));
        }
        if matches!(self.kind.as_str(), "choice" | "many") && self.options.len() < 2 {
            return Some(format!("Setting \"{label}\" needs at least two options."));
        }
        if self.kind == "range" && (self.min.is_none() || self.max.is_none()) {
            return Some(format!("Setting \"{label}\" needs min and max."));
        }
        (!self.fits(&self.default)).then(|| format!("Setting \"{label}\" needs a default that fits its type."))
    }
}

/// "#rrggbb"
pub fn is_hex(text: &str) -> bool {
    text.len() == 7 && text.starts_with('#') && text[1..].bytes().all(|c| c.is_ascii_hexdigit())
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub author: String,
    pub api_version: u32,
    #[serde(default)]
    pub permissions: Vec<String>,
    /// Worker script: search results and commands.
    #[serde(default)]
    pub main: Option<String>,
    /// Island card page: the plugin gets its own island card (id plugin:<id>).
    #[serde(default)]
    pub card: Option<String>,
    /// The plugin's own program, e.g. ["python", "app.py"]: any command, with full access to
    /// the PC (see plugin_program.rs). Names from `files` become full paths.
    #[serde(default)]
    pub run: Vec<String>,
    /// Keep the program running while Swoop runs, not only while the island is open.
    #[serde(default)]
    pub background: bool,
    /// The other files the plugin needs, besides main and card.
    #[serde(default)]
    pub files: Vec<String>,
    /// Anything else the program needs that Windows doesn't have: programs, models, folders. They
    /// travel in the plugin's image (image.rs), in the folder the program finds in SWOOP_FILES.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub bundle: Vec<String>,
    /// The image this version runs from; Swoop fills it in.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub image: String,
    /// Built-in island card this plugin is (calendar, notes, weather). Its on/off state is
    /// the island card's switch; it has no main or card file.
    #[serde(default)]
    pub native_card: Option<String>,
    /// Built-in island card this plugin's card stands in for ("weather"): while the plugin is
    /// on, it takes that card's place.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub replaces: Option<String>,
    /// What is new in this version, in a few words, for the user's list of versions.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub changes: String,
    /// "release" or "beta", shown as a tag on the plugin's card.
    #[serde(default)]
    pub stage: Option<String>,
    /// Logo and 16:9 photo for the plugin's card, as data:image/... URIs.
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub photo: Option<String>,
    #[serde(default)]
    pub config: Vec<ConfigField>,
    /// Parts of the card the user may hide: its data-part names to what they are called.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub parts: BTreeMap<String, String>,
    /// Example data for the plugin's picture (see shot.rs): {show, calls, storage, config}, or
    /// {query, results} for a plugin without a card.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sample: Option<serde_json::Value>,
    /// Other plugin id to minimum version, e.g. {"unit-converter": "1.0.0"}.
    #[serde(default)]
    pub dependencies: BTreeMap<String, String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PluginInfo {
    pub manifest: Manifest,
    pub builtin: bool,
    /// Installed from the Store, so it is someone's published plugin.
    pub from_store: bool,
    pub enabled: bool,
    /// Not shown anywhere: one of Swoop's own cards while the user's rebuilt version is used, or
    /// that version while the original is.
    pub hidden: bool,
    /// When it was last saved, so only a changed card is loaded again.
    pub changed: u64,
    /// Ready to run: compatible, valid and its dependencies are present and enabled.
    pub runnable: bool,
    /// Why it can't run, in plain words (empty when runnable).
    pub issues: Vec<String>,
    /// Its main.js answers searches, so it is needed while the user types.
    pub searches: bool,
    pub config: BTreeMap<String, serde_json::Value>,
}

/// How main.js says it answers searches (see plugins.ts and AUTHORING.md).
const SEARCHES: &str = "onSearch";

/// What a plugin's files say, before the user's choices.
#[derive(Clone)]
struct Found {
    manifest: Manifest,
    builtin: bool,
    issues: Vec<String>,
    searches: bool,
    changed: u64,
}

type Stamp = std::time::SystemTime;
/// Installed plugins as last read, with when their manifest and main.js changed.
static READ: Mutex<BTreeMap<PathBuf, (Stamp, Option<Stamp>, Found)>> = Mutex::new(BTreeMap::new());

#[derive(Serialize, Deserialize, Default)]
struct State {
    #[serde(default)]
    disabled: Vec<String>,
    #[serde(default)]
    config: BTreeMap<String, BTreeMap<String, serde_json::Value>>,
    /// Plugins written by an AI agent, which agents may update without switching them off.
    #[serde(default)]
    agent_made: Vec<String>,
    /// Plugins installed from the Store.
    #[serde(default)]
    store: Vec<String>,
    /// Plugins the user wants beta versions of.
    #[serde(default)]
    beta: Vec<String>,
    /// Rebuilt versions of Swoop's own cards that the user uses instead of the original, also
    /// while the card is off.
    #[serde(default)]
    standing: Vec<String>,
}

/// Built-in plugins: (manifest, files).
const BUILTIN: &[(&str, &[(&str, &str)])] = &[
    (include_str!("../plugins/search/manifest.json"), &[]),
    (include_str!("../plugins/media/manifest.json"), &[]),
    (include_str!("../plugins/clipboard/manifest.json"), &[]),
    (include_str!("../plugins/agents/manifest.json"), &[]),
    (include_str!("../plugins/quick-settings/manifest.json"), &[]),
    (include_str!("../plugins/browser/manifest.json"), &[]),
    (include_str!("../plugins/git/manifest.json"), &[]),
    (include_str!("../plugins/reminders/manifest.json"), &[]),
    (
        include_str!("../plugins/unit-converter/manifest.json"),
        &[
            ("main.js", include_str!("../plugins/unit-converter/main.js")),
            ("card.html", include_str!("../plugins/unit-converter/card.html")),
        ],
    ),
    (include_str!("../plugins/google-search/manifest.json"), &[("main.js", include_str!("../plugins/google-search/main.js"))]),
    (include_str!("../plugins/google-lens/manifest.json"), &[("main.js", include_str!("../plugins/google-lens/main.js"))]),
    (include_str!("../plugins/calendar/manifest.json"), &[]),
    (include_str!("../plugins/notes/manifest.json"), &[]),
    (include_str!("../plugins/weather/manifest.json"), &[]),
    (include_str!("../plugins/swoop/manifest.json"), &[]),
    (include_str!("../plugins/opensky/manifest.json"), &[]),
    (include_str!("../plugins/airdrop/manifest.json"), &[]),
];

pub fn plugins_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("plugins")
}

fn state_file(data_dir: &Path) -> PathBuf {
    data_dir.join("plugins.json")
}

fn load_state(data_dir: &Path) -> State {
    std::fs::read_to_string(state_file(data_dir)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn save_state(data_dir: &Path, state: &State) -> Result<(), String> {
    std::fs::create_dir_all(data_dir).map_err(|e| e.to_string())?;
    let text = serde_json::to_string_pretty(state).map_err(|e| e.to_string())?;
    std::fs::write(state_file(data_dir), text).map_err(|e| e.to_string())
}

pub fn valid_id(id: &str) -> bool {
    (2..=40).contains(&id.len())
        && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        && !id.starts_with('-')
}

/// "1.2.3" to (1, 2, 3, MAX), and "1.2.3-beta.4" to (1, 2, 3, 4), so a beta comes before its
/// release. Missing parts are 0.
pub fn version(text: &str) -> Option<(u32, u32, u32, u32)> {
    let (text, beta) = match text.trim().split_once("-beta") {
        Some((text, "")) => (text, 0),
        Some((text, number)) => (text, number.strip_prefix('.')?.parse().ok()?),
        None => (text.trim(), u32::MAX),
    };
    let mut parts = text.split('.').map(|p| p.parse::<u32>().ok());
    let major = parts.next()??;
    let minor = parts.next().unwrap_or(Some(0))?;
    let patch = parts.next().unwrap_or(Some(0))?;
    Some((major, minor, patch, beta))
}

pub fn is_beta(text: &str) -> bool {
    version(text).is_some_and(|(.., beta)| beta != u32::MAX)
}

/// A file a manifest may point at: a plain name in the plugin folder.
fn valid_file(name: &str, ext: &str) -> bool {
    name.ends_with(ext) && name.len() <= 60 && !name.contains(['/', '\\', ':']) && !name.starts_with('.')
}

/// Any other file of a plugin: a plain name, no folders.
fn valid_extra(name: &str) -> bool {
    name.len() <= 60
        && name.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_')
        && name.ends_with(|c: char| c.is_ascii_alphanumeric())
        && name.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
        && !name.eq_ignore_ascii_case("manifest.json")
}

/// The island card id of a built-in card, from that id or its plugin's ("quick-settings").
fn native_card(name: &str) -> Option<String> {
    BUILTIN
        .iter()
        .filter_map(|(text, _)| serde_json::from_str::<Manifest>(text).ok())
        .find(|m| m.native_card.as_deref() == Some(name) || (m.id == name && m.native_card.is_some()))
        .and_then(|m| m.native_card)
}

/// The built-in plugin a name stands for: its id, or its card's.
fn original(name: &str) -> Option<Manifest> {
    BUILTIN.iter().filter_map(|(text, _)| serde_json::from_str::<Manifest>(text).ok()).find(|m| m.id == name || m.native_card.as_deref() == Some(name))
}

/// The id of the built-in plugin this one is a rebuilt version of.
fn rebuilds(manifest: &Manifest) -> Option<String> {
    Some(original(manifest.replaces.as_deref()?)?.id)
}

/// The plugin used for a name: a built-in card's rebuilt version while it is the one used.
fn in_use(plugins: &[PluginInfo], name: &str) -> Option<PluginInfo> {
    let own = original(name).map(|m| m.id);
    let shown = |p: &&PluginInfo| !p.hidden && (p.manifest.id == name || own.is_some() && (Some(&p.manifest.id) == own.as_ref() || rebuilds(&p.manifest) == own));
    plugins.iter().find(shown).or_else(|| plugins.iter().find(|p| p.manifest.id == name)).cloned()
}

/// The card an edit is for: one of Swoop's own, or "plugin:<id>" for a plugin's.
fn editable_card(data_dir: &Path, name: &str) -> Option<String> {
    let rebuilt = in_use(&list(data_dir), name).filter(|p| !p.builtin && p.manifest.id != name);
    rebuilt.map(|p| format!("plugin:{}", p.manifest.id)).or_else(|| native_card(name)).or_else(|| {
        let id = name.strip_prefix("plugin:").unwrap_or(name);
        list(data_dir).iter().any(|p| p.manifest.id == id && p.manifest.card.is_some()).then(|| format!("plugin:{id}"))
    })
}

const FONTS: &[&str] = &["", "serif", "mono", "narrow", "hand"];
const SIZES: &[&str] = &["", "small", "large", "larger"];
const CORNERS: &[&str] = &["", "square"];

/// What the user or an agent changed about a card. Empty fields are as designed.
#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct CardEdit {
    #[serde(skip_serializing_if = "String::is_empty")]
    pub name: String,
    /// "#rrggbb"
    #[serde(skip_serializing_if = "String::is_empty")]
    pub accent: String,
    /// "#rrggbb", washed over the top of the card.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub background: String,
    /// One of FONTS.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub font: String,
    /// One of SIZES.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub size: String,
    /// One of CORNERS.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub corners: String,
    /// Styles that only apply inside the card.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub css: String,
    /// Parts of the card (its data-part names) that aren't shown.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub hide: Vec<String>,
}

/// The fields to change; the others stay.
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CardPatch {
    name: Option<String>,
    accent: Option<String>,
    background: Option<String>,
    font: Option<String>,
    size: Option<String>,
    corners: Option<String>,
    css: Option<String>,
    hide: Option<Vec<String>>,
    /// Back to Swoop's design, before the other fields apply.
    reset: bool,
}

/// In the plugins folder, so the running app notices a change made through `--mcp`.
fn edits_file(data_dir: &Path) -> PathBuf {
    plugins_dir(data_dir).join("card-edits.json")
}

pub fn card_edits(data_dir: &Path) -> BTreeMap<String, CardEdit> {
    std::fs::read_to_string(edits_file(data_dir)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

/// Styles can't close the block that keeps them inside their card, or load anything.
pub fn css_problem(css: &str) -> Option<&'static str> {
    if css.len() > 20_000 {
        return Some("css must be under 20,000 characters.");
    }
    let mut depth = 0i32;
    for c in css.chars() {
        depth += i32::from(c == '{') - i32::from(c == '}');
        if depth < 0 {
            break;
        }
    }
    if depth != 0 {
        return Some("css has a { or } without its pair.");
    }
    let lower = css.to_lowercase();
    ["@import", "url(", "expression(", "</"].iter().any(|bad| lower.contains(bad)).then_some("css can't load files: no @import or url().")
}

pub fn edit_card(data_dir: &Path, card: &str, patch: CardPatch) -> Result<BTreeMap<String, CardEdit>, String> {
    let _lock = MUTATION.lock().map_err(|e| e.to_string())?;
    let card = editable_card(data_dir, card).ok_or(format!("Swoop has no card called \"{card}\"."))?;
    let mut edits = card_edits(data_dir);
    let mut edit = if patch.reset { CardEdit::default() } else { edits.remove(&card).unwrap_or_default() };
    if let Some(name) = patch.name {
        edit.name = name.trim().chars().filter(|c| !c.is_control()).take(24).collect();
    }
    for (name, value, target) in [("accent", patch.accent, &mut edit.accent), ("background", patch.background, &mut edit.background)] {
        let Some(hex) = value.map(|value| value.trim().to_lowercase()) else { continue };
        if !hex.is_empty() && !is_hex(&hex) {
            return Err(format!("{name} must be a colour like #ff6b7f."));
        }
        *target = hex;
    }
    for (name, value, known, target) in [
        ("font", patch.font, FONTS, &mut edit.font),
        ("size", patch.size, SIZES, &mut edit.size),
        ("corners", patch.corners, CORNERS, &mut edit.corners),
    ] {
        let Some(value) = value else { continue };
        if !known.contains(&value.as_str()) {
            return Err(format!("{name} must be {}, or empty for Swoop's own.", known[1..].join(", ")));
        }
        *target = value;
    }
    if let Some(css) = patch.css {
        if let Some(problem) = css_problem(&css) {
            return Err(problem.into());
        }
        edit.css = css.trim().to_owned();
    }
    if let Some(hide) = patch.hide {
        if hide.len() > 30 || !hide.iter().all(|part| part.len() <= 30 && !part.is_empty() && part.chars().all(|c| c.is_ascii_lowercase() || c == '-')) {
            return Err("hide must list parts of the card, such as [\"hours\"].".into());
        }
        edit.hide = hide;
    }
    if edit == CardEdit::default() {
        edits.remove(&card);
    } else {
        edits.insert(card, edit);
    }
    save_edits(data_dir, &edits)?;
    Ok(edits)
}

fn save_edits(data_dir: &Path, edits: &BTreeMap<String, CardEdit>) -> Result<(), String> {
    std::fs::create_dir_all(plugins_dir(data_dir)).map_err(|e| e.to_string())?;
    let part = plugins_dir(data_dir).join("card-edits.json.part");
    std::fs::write(&part, serde_json::to_vec_pretty(edits).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    std::fs::rename(part, edits_file(data_dir)).map_err(|e| e.to_string())
}

fn problems(manifest: &Manifest) -> Vec<String> {
    let mut issues = Vec::new();
    if !valid_id(&manifest.id) {
        issues.push("The plugin id must be 2-40 lowercase letters, digits or dashes.".into());
    }
    if version(&manifest.version).is_none() {
        issues.push(format!("Version \"{}\" isn't a valid version.", manifest.version));
    }
    if manifest.api_version != API_VERSION {
        issues.push(format!("Needs plugin API {}; this Swoop has API {API_VERSION}.", manifest.api_version));
    }
    for permission in &manifest.permissions {
        if !PERMISSIONS.contains(&permission.as_str()) {
            issues.push(format!("Unknown permission \"{permission}\"."));
        }
    }
    if manifest.main.as_deref().is_some_and(|m| !valid_file(m, ".js")) || manifest.card.as_deref().is_some_and(|c| !valid_file(c, ".html")) {
        issues.push("main must be a .js file and card a .html file in the plugin folder.".into());
    }
    if manifest.files.len() > MAX_FILES || !manifest.files.iter().all(|f| valid_extra(f)) {
        issues.push(format!("files must be up to {MAX_FILES} plain names (letters, digits, dots, dashes), without folders."));
    }
    let bundled = |name: &String| valid_extra(name) && !manifest.files.contains(name) && !crate::image::RESERVED.contains(&name.to_ascii_lowercase().as_str());
    if manifest.bundle.len() > MAX_FILES || !manifest.bundle.iter().all(bundled) || (manifest.run.is_empty() && !manifest.bundle.is_empty()) {
        issues.push(format!("bundle is for a plugin with run: up to {MAX_FILES} plain names of files or folders next to manifest.json that aren't in files."));
    }
    if !manifest.run.is_empty() {
        if manifest.run.len() > 20 || manifest.run.iter().any(|part| part.trim().is_empty() || part.len() > 500 || part.contains(char::is_control)) {
            issues.push("run must be a command as a list, such as [\"python\", \"app.py\"].".into());
        }
        if manifest.card.is_none() {
            issues.push("A plugin with run needs a card to show.".into());
        }
    }
    if [&manifest.icon, &manifest.photo].into_iter().flatten().any(|art| !art.starts_with("data:image/")) {
        issues.push("icon and photo must be data:image/... URIs.".into());
    }
    if let Some(card) = &manifest.replaces {
        if original(card).is_none_or(|own| own.id == "search" || manifest.card.is_none() && (own.native_card.is_some() || own.card.is_some())) {
            issues.push("replaces must name one of Swoop's own cards or plugins (not search), and a card's new version needs a card.".into());
        }
    }
    if manifest.parts.len() > 20 || !manifest.parts.keys().all(|part| !part.is_empty() && part.len() <= 30 && part.chars().all(|c| c.is_ascii_lowercase() || c == '-')) {
        issues.push("parts must map up to 20 data-part names (lowercase letters and dashes) to what they are called.".into());
    }
    if manifest.main.is_none() && manifest.card.is_none() && manifest.native_card.is_none() {
        issues.push("The plugin provides neither main nor card.".into());
    }
    issues
}

/// Every plugin: built-in ones, then installed folders (a folder with a built-in's id is skipped).
///
/// Windows, programs and every opening card ask for this, so a plugin's files are read again
/// only after they changed. The picture is left out: `photo` is the address `photo()` answers.
pub fn list(data_dir: &Path) -> Vec<PluginInfo> {
    let state = load_state(data_dir);
    let mut found: Vec<Found> = Vec::new();
    for (text, files) in BUILTIN {
        if let Ok(manifest) = serde_json::from_str::<Manifest>(text) {
            let searches = files.iter().any(|(name, body)| manifest.main.as_deref() == Some(*name) && body.contains(SEARCHES));
            let issues = problems(&manifest);
            found.push(Found { manifest, builtin: true, issues, searches, changed: 0 });
        }
    }
    let mut read = READ.lock().unwrap_or_else(|error| error.into_inner());
    if let Ok(entries) = std::fs::read_dir(plugins_dir(data_dir)) {
        for entry in entries.flatten() {
            let folder = entry.path();
            let changed = |file: &str| std::fs::metadata(folder.join(file)).and_then(|meta| meta.modified()).ok();
            let Some(stamp) = changed("manifest.json") else { continue };
            if let Some((_, _, known)) = read.get(&folder).filter(|(at, main, known)| *at == stamp && *main == known.manifest.main.as_deref().filter(|file| valid_file(file, ".js")).and_then(changed)) {
                if !found.iter().any(|other| other.manifest.id == known.manifest.id) {
                    found.push(known.clone());
                }
                continue;
            }
            let Ok(text) = std::fs::read_to_string(folder.join("manifest.json")) else { continue };
            match serde_json::from_str::<Manifest>(&text) {
                Ok(manifest) if found.iter().any(|other| other.manifest.id == manifest.id) => {}
                Ok(mut manifest) => {
                    let code = manifest.main.clone().filter(|file| valid_file(file, ".js"));
                    let main = code.as_deref().and_then(changed);
                    let searches = code.is_some_and(|file| std::fs::read_to_string(folder.join(file)).is_ok_and(|code| code.contains(SEARCHES)));
                    let path = folder.clone();
                    let folder = entry.file_name().to_string_lossy().to_string();
                    let mut issues = Vec::new();
                    if manifest.native_card.is_some() {
                        issues.push("Only built-in plugins can be native island cards.".into());
                    }
                    if folder != manifest.id {
                        issues.push(format!("Folder \"{folder}\" doesn't match the plugin id."));
                    }
                    if issues.is_empty() {
                        issues = problems(&manifest);
                    }
                    let changed = stamp.duration_since(std::time::UNIX_EPOCH).map_or(0, |at| at.as_millis() as u64);
                    if manifest.photo.is_some() {
                        manifest.photo = Some(format!("http://pscard.localhost/{}/photo?{changed}", manifest.id));
                    }
                    let plugin = Found { manifest, builtin: false, issues, searches, changed };
                    read.insert(path, (stamp, main, plugin.clone()));
                    found.push(plugin);
                }
                Err(error) => {
                    let folder = entry.file_name().to_string_lossy().to_string();
                    found.push(Found {
                        manifest: Manifest {
                            id: folder.clone(),
                            name: folder,
                            version: "0".into(),
                            description: String::new(),
                            author: String::new(),
                            api_version: 0,
                            permissions: Vec::new(),
                            main: None,
                            card: None,
                            run: Vec::new(),
                            background: false,
                            files: Vec::new(),
                            bundle: Vec::new(),
                            image: String::new(),
                            native_card: None,
                            replaces: None,
                            changes: String::new(),
                            stage: None,
                            icon: None,
                            photo: None,
                            config: Vec::new(),
                            parts: BTreeMap::new(),
                            sample: None,
                            dependencies: BTreeMap::new(),
                        },
                        builtin: false,
                        issues: vec![format!("manifest.json can't be read: {error}")],
                        searches: false,
                        changed: 0,
                    });
                }
            }
        }
    }
    drop(read);
    let enabled = |id: &str| !state.disabled.iter().any(|d| d == id);
    let versions: BTreeMap<String, (String, bool)> =
        found.iter().map(|Found { manifest: m, .. }| (m.id.clone(), (m.version.clone(), enabled(&m.id)))).collect();
    // Which rebuilt version each built-in card uses, if any.
    let mut standing: BTreeMap<String, String> = BTreeMap::new();
    for by_switch in [false, true] {
        for Found { manifest, .. } in found.iter().filter(|one| !one.builtin && one.issues.is_empty()) {
            if if by_switch { enabled(&manifest.id) } else { state.standing.contains(&manifest.id) } {
                if let Some(own) = rebuilds(manifest) {
                    standing.insert(own, manifest.id.clone());
                }
            }
        }
    }
    found
        .into_iter()
        .map(|Found { manifest, builtin, mut issues, searches, changed }| {
            let hidden = if builtin {
                standing.contains_key(&manifest.id)
            } else {
                !state.store.contains(&manifest.id) && issues.is_empty() && rebuilds(&manifest).is_some_and(|own| standing.get(&own) != Some(&manifest.id))
            };
            for (dep, min) in &manifest.dependencies {
                match versions.get(dep) {
                    None => issues.push(format!("Needs the \"{dep}\" plugin.")),
                    Some((have, on)) => {
                        if version(have) < version(min) {
                            issues.push(format!("Needs \"{dep}\" {min} or newer (installed {have})."));
                        } else if !on {
                            issues.push(format!("Needs the \"{dep}\" plugin turned on."));
                        }
                    }
                }
            }
            let mut config: BTreeMap<String, serde_json::Value> =
                manifest.config.iter().map(|f| (f.key.clone(), f.default.clone())).collect();
            if let Some(saved) = state.config.get(&manifest.id) {
                for (key, value) in saved {
                    // A value an update no longer allows goes back to the default.
                    if manifest.config.iter().any(|field| &field.key == key && field.fits(value)) {
                        config.insert(key.clone(), value.clone());
                    }
                }
            }
            PluginInfo { enabled: enabled(&manifest.id) && !(builtin && hidden), hidden, changed, runnable: issues.is_empty(), issues, builtin, searches, from_store: state.store.contains(&manifest.id), config, manifest }
        })
        .collect()
}

/// The picture `list` leaves out, or an earlier version's: its kind and bytes.
pub fn photo(data_dir: &Path, id: &str, version: Option<&str>) -> Option<(String, Vec<u8>)> {
    use base64::Engine;
    if !valid_id(id) {
        return None;
    }
    let manifest: Manifest = match version {
        Some(version) => read_version(data_dir, id, version).ok()?.0,
        None => serde_json::from_str(&std::fs::read_to_string(plugins_dir(data_dir).join(id).join("manifest.json")).ok()?).ok()?,
    };
    let photo = manifest.photo?;
    let (kind, body) = photo.strip_prefix("data:")?.split_once(',')?;
    let bytes = match kind.strip_suffix(";base64") {
        Some(_) => base64::engine::general_purpose::STANDARD.decode(body.trim()).ok()?,
        None => crate::plugin_rules::svg(&photo)?.into_bytes(),
    };
    Some((kind.split(';').next()?.to_owned(), bytes))
}

/// A plugin's main.js or card.html. Only the files its manifest names can be read.
pub fn source(data_dir: &Path, id: &str, file: &str) -> Result<String, String> {
    let plugin = list(data_dir).into_iter().find(|p| p.manifest.id == id).ok_or("Unknown plugin.")?;
    if !plugin.runnable || !plugin.enabled {
        return Err("That plugin isn't running.".into());
    }
    if plugin.manifest.main.as_deref() != Some(file) && plugin.manifest.card.as_deref() != Some(file) {
        return Err("That file isn't part of the plugin.".into());
    }
    if plugin.builtin {
        let (_, files) = BUILTIN
            .iter()
            .find(|(text, _)| serde_json::from_str::<Manifest>(text).is_ok_and(|m| m.id == id))
            .ok_or("Unknown plugin.")?;
        return files.iter().find(|(name, _)| *name == file).map(|(_, body)| body.to_string()).ok_or("Missing file.".into());
    }
    let path = plugins_dir(data_dir).join(id).join(file);
    if std::fs::metadata(&path).map_err(|_| "Missing file.")?.len() > MAX_FILE_BYTES {
        return Err("The plugin file is too large.".into());
    }
    std::fs::read_to_string(path).map_err(|e| e.to_string())
}

/// A plugin's manifest and all its files, whether or not it is on. For AI agents to read.
pub fn package(data_dir: &Path, id: &str) -> Result<(Manifest, BTreeMap<String, String>), String> {
    let plugin = in_use(&list(data_dir), id).ok_or("Unknown plugin.")?;
    let mut manifest = plugin.manifest;
    let id = manifest.id.clone();
    let id = id.as_str();
    if !plugin.builtin {
        // With its picture.
        let text = std::fs::read_to_string(plugins_dir(data_dir).join(id).join("manifest.json")).map_err(|e| e.to_string())?;
        manifest = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    }
    if let Some(issue) = problems(&manifest).into_iter().next() {
        return Err(issue);
    }
    let files = if plugin.builtin {
        BUILTIN
            .iter()
            .filter(|(text, _)| serde_json::from_str::<Manifest>(text).is_ok_and(|m| m.id == id))
            .flat_map(|(_, files)| files.iter().map(|(name, body)| (name.to_string(), body.to_string())))
            .collect()
    } else {
        required_files(&manifest)
            .map(|file| {
                let body = std::fs::read_to_string(plugins_dir(data_dir).join(id).join(file)).map_err(|e| format!("{file}: {e}"))?;
                Ok((file.to_owned(), body.trim_start_matches(BOM).to_owned()))
            })
            .collect::<Result<_, String>>()?
    };
    Ok((manifest, files))
}

/// The rules an agent's plugin breaks, all at once.
pub fn check_from_agent(manifest: &Manifest, files: &BTreeMap<String, String>) -> Result<(), String> {
    let mut broken: Vec<String> = problems(manifest);
    broken.extend(manifest.config.iter().filter_map(ConfigField::problem));
    broken.extend(crate::plugin_rules::problems(manifest, files).into_iter().map(String::from));
    if broken.is_empty() {
        return Ok(());
    }
    Err(format!("The plugin breaks these rules. Fix them all and send it again:\n- {}", broken.join("\n- ")))
}

/// Creates or updates a plugin written by an AI agent (shot.rs adds its picture). The user switches it on: an agent's
/// input can carry injected instructions. Only an update to an agent's own plugin that asks
/// for no new permission stays on.
pub fn save_from_agent(data_dir: &Path, manifest: &Manifest, files: &BTreeMap<String, String>) -> Result<PluginInfo, String> {
    check_from_agent(manifest, files)?;
    let id = manifest.id.as_str();
    let find = |list: Vec<PluginInfo>| list.into_iter().find(|p| p.manifest.id == id);
    let old = find(list(data_dir));
    if old.as_ref().is_some_and(|p| p.builtin) {
        return Err("A built-in plugin already uses that id.".into());
    }
    let mut manifest = manifest.clone();
    manifest.version = next_version(data_dir, &manifest);
    let manifest = &manifest;
    let was_off = old.as_ref().is_some_and(|p| !p.enabled);
    let stays_on = !was_off
        && load_state(data_dir).agent_made.iter().any(|made| made == id)
        && old.is_some_and(|p| {
            manifest.permissions.iter().all(|new| p.manifest.permissions.contains(new)) && (manifest.run.is_empty() || !p.manifest.run.is_empty())
        });
    // Off before the new code lands, so the app never runs it unreviewed.
    if !stays_on {
        set_enabled(data_dir, id, false)?;
    }
    if let Err(error) = write_files(data_dir, manifest, files, false) {
        if !stays_on && !was_off {
            set_enabled(data_dir, id, true)?;
        }
        return Err(error);
    }
    let _lock = MUTATION.lock().map_err(|e| e.to_string())?;
    let mut state = load_state(data_dir);
    state.agent_made.push(id.to_owned());
    state.store.retain(|other| other != id);
    if !stays_on && !was_off {
        // Until the user says yes, the original card shows.
        state.standing.retain(|other| other != id);
    }
    save_state(data_dir, &state)?;
    find(list(data_dir)).ok_or("The plugin wasn't saved.".into())
}

/// Makes an agent's plugin the new version of the card it is about. One of Swoop's own cards has
/// one rebuilt version at a time, whatever id the agent chose, and a second plugin with a name the
/// user already has is a change to that one.
pub fn adopt(data_dir: &Path, manifest: &mut Manifest) {
    let plugins = list(data_dir);
    if !plugins.iter().any(|p| p.manifest.id == manifest.id) && manifest.replaces.is_none() {
        let name = manifest.name.trim().to_lowercase();
        if let Some(same) = plugins.iter().find(|p| !p.hidden && p.manifest.name.trim().to_lowercase() == name) {
            manifest.id = same.manifest.id.clone();
        }
    }
    if let Some(own) = original(&manifest.id) {
        manifest.id = format!("my-{}", own.id);
        manifest.replaces = Some(own.id);
    } else if manifest.replaces.is_none() {
        manifest.replaces = plugins.iter().find(|p| p.manifest.id == manifest.id).and_then(|p| p.manifest.replaces.clone());
    }
    let Some(own) = rebuilds(manifest) else { return };
    let mine = plugins.iter().filter(|p| !p.builtin && !p.from_store && rebuilds(&p.manifest).as_ref() == Some(&own));
    if let Some(mine) = mine.max_by_key(|p| (!p.hidden, p.manifest.id == manifest.id, p.changed)) {
        manifest.id = mine.manifest.id.clone();
    }
}

/// Whether the user already has the card this plugin is about.
pub fn has(data_dir: &Path, manifest: &Manifest) -> bool {
    manifest.replaces.is_some() || list(data_dir).iter().any(|p| p.manifest.id == manifest.id)
}

/// How many earlier versions of a plugin are kept.
const KEPT_VERSIONS: usize = 30;
/// Names Swoop's own design among a card's versions.
pub const ORIGINAL: &str = "original";

/// A version of a plugin the user can go back to.
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    pub version: String,
    pub changes: String,
    /// When it was made, in milliseconds.
    pub saved: u64,
    pub permissions: Vec<String>,
    /// It runs its own program, with full access to the PC.
    pub runs: bool,
    #[serde(default)]
    pub current: bool,
    #[serde(default)]
    pub photo: Option<String>,
}

impl Version {
    fn of(manifest: &Manifest, saved: u64) -> Self {
        Self {
            version: manifest.version.trim().into(),
            changes: manifest.changes.chars().filter(|c| !c.is_control()).take(100).collect(),
            saved,
            permissions: manifest.permissions.clone(),
            runs: !manifest.run.is_empty(),
            current: false,
            photo: None,
        }
    }
}

fn versions_dir(data_dir: &Path, id: &str) -> PathBuf {
    data_dir.join("plugin-versions").join(id)
}

/// Named by the numbers, so nothing else in a version's text reaches the disk.
fn version_file(data_dir: &Path, id: &str, text: &str) -> Option<PathBuf> {
    let (major, minor, patch, beta) = version(text)?;
    let beta = if beta == u32::MAX { String::new() } else { format!("-beta.{beta}") };
    Some(versions_dir(data_dir, id).join(format!("{major}.{minor}.{patch}{beta}.json")))
}

/// The earlier versions, oldest first. The AI reads this file too (ps-agent, client.rs).
fn kept_versions(data_dir: &Path, id: &str) -> Vec<Version> {
    std::fs::read_to_string(versions_dir(data_dir, id).join("history.json")).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

fn read_version(data_dir: &Path, id: &str, text: &str) -> Result<(Manifest, BTreeMap<String, String>), String> {
    let missing = || format!("There is no version {text} to go back to.");
    let body = std::fs::read_to_string(version_file(data_dir, id, text).ok_or_else(missing)?).map_err(|_| missing())?;
    serde_json::from_str(&body).map_err(|e| format!("Version {text} can't be read: {e}"))
}

/// Whether a version the user can go back to runs from this image.
pub fn kept_version_uses(data_dir: &Path, image: &str) -> bool {
    let files = |dir: PathBuf| std::fs::read_dir(dir).into_iter().flatten().flatten().map(|entry| entry.path());
    files(data_dir.join("plugin-versions")).flat_map(files).any(|file| std::fs::read_to_string(file).is_ok_and(|text| text.contains(image)))
}

/// Keeps the installed version before another one takes its place.
fn keep_version(data_dir: &Path, plugin: &PluginInfo) -> Result<(), String> {
    let id = &plugin.manifest.id;
    let (manifest, files) = package(data_dir, id)?;
    let file = version_file(data_dir, id, &manifest.version).ok_or("Invalid version.")?;
    std::fs::create_dir_all(versions_dir(data_dir, id)).map_err(|e| e.to_string())?;
    std::fs::write(file, serde_json::to_vec(&(&manifest, &files)).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let mut kept = kept_versions(data_dir, id);
    // One that was gone back to keeps the time it was made.
    let made = kept.iter().find(|one| version(&one.version) == version(&manifest.version)).map_or(plugin.changed, |one| one.saved);
    kept.retain(|one| version(&one.version) != version(&manifest.version));
    kept.push(Version::of(&manifest, made));
    kept.sort_by_key(|one| version(&one.version));
    while kept.len() > KEPT_VERSIONS {
        let oldest = kept.remove(0);
        let _ = version_file(data_dir, id, &oldest.version).map(std::fs::remove_file);
    }
    std::fs::write(versions_dir(data_dir, id).join("history.json"), serde_json::to_vec_pretty(&kept).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

/// The version an agent's plugin gets: its own, unless the card already had that one or a later one.
fn next_version(data_dir: &Path, manifest: &Manifest) -> String {
    let installed = list(data_dir).into_iter().filter(|p| p.manifest.id == manifest.id).map(|p| p.manifest.version);
    let own = manifest.replaces.as_deref().and_then(original).map(|own| own.version);
    let highest = kept_versions(data_dir, &manifest.id).into_iter().map(|one| one.version).chain(installed).chain(own).filter_map(|text| version(&text)).max();
    match highest {
        Some((major, minor, patch, beta)) if version(&manifest.version) <= highest => format!("{major}.{minor}.{}", patch + u32::from(beta == u32::MAX)),
        _ => manifest.version.clone(),
    }
}

/// The installed plugin that holds a card's versions, and the built-in one it rebuilds.
fn versioned(data_dir: &Path, name: &str) -> Result<(Option<PluginInfo>, Option<Manifest>), String> {
    let plugins = list(data_dir);
    let name = name.strip_prefix("plugin:").unwrap_or(name);
    let plugin = in_use(&plugins, name).ok_or(format!("Swoop has no card called \"{name}\"."))?;
    if !plugin.builtin {
        let own = plugin.manifest.replaces.as_deref().and_then(original);
        return Ok((Some(plugin), own));
    }
    let own = Some(plugin.manifest.id.clone());
    let mine = plugins.into_iter().filter(|p| !p.builtin && !p.from_store && rebuilds(&p.manifest) == own).max_by_key(|p| p.changed);
    Ok((mine, Some(plugin.manifest)))
}

/// Every version of a card, newest first. Swoop's own design comes last.
pub fn versions(data_dir: &Path, name: &str) -> Result<Vec<Version>, String> {
    let (mine, own) = versioned(data_dir, name)?;
    let mut all = Vec::new();
    let mut original_shown = true;
    if let Some(PluginInfo { manifest, hidden, changed, .. }) = mine {
        original_shown = hidden;
        all = kept_versions(data_dir, &manifest.id);
        let made = all.iter().find(|one| version(&one.version) == version(&manifest.version)).map_or(changed, |one| one.saved);
        all.retain(|one| version(&one.version) != version(&manifest.version));
        for one in &mut all {
            one.photo = Some(format!("http://pscard.localhost/{}/photo-{}", manifest.id, one.version));
        }
        all.push(Version { current: !hidden, photo: manifest.photo.clone(), ..Version::of(&manifest, made) });
        all.sort_by_key(|one| std::cmp::Reverse(version(&one.version)));
    }
    if let Some(own) = own {
        all.push(Version { version: ORIGINAL.into(), current: original_shown, ..Version::of(&own, 0) });
    }
    Ok(all)
}

/// Goes back (or forward) to a version of a card. `approved`: the user chose it and saw what it
/// may do; otherwise it can't get more access than the card has now.
pub fn restore(data_dir: &Path, name: &str, wanted: &str, approved: bool) -> Result<Vec<PluginInfo>, String> {
    let (mine, own) = versioned(data_dir, name)?;
    let mine = mine.ok_or("That card has only one version.")?;
    let id = mine.manifest.id.as_str();
    let all = versions(data_dir, name)?;
    let wanted = wanted.trim();
    // "previous": the one before the version in use.
    let wanted = match wanted {
        "previous" => all.iter().skip_while(|one| !one.current).nth(1).map(|one| one.version.clone()).ok_or("There is no earlier version.")?,
        _ => wanted.to_owned(),
    };
    if wanted == ORIGINAL {
        let own = own.ok_or("That card isn't one of Swoop's own, so it has no original.")?;
        let _lock = MUTATION.lock().map_err(|e| e.to_string())?;
        let mut state = load_state(data_dir);
        state.standing.retain(|other| other != id);
        state.disabled.retain(|other| other != id && other != &own.id);
        state.disabled.push(id.to_owned());
        save_state(data_dir, &state)?;
        return Ok(list(data_dir));
    }
    let target = all.iter().find(|one| version(&one.version).is_some() && version(&one.version) == version(&wanted)).ok_or(format!("There is no version {wanted} to go back to."))?;
    let has_now = |permission: &String| mine.enabled && mine.manifest.permissions.contains(permission);
    if !approved && (!target.permissions.iter().all(has_now) || target.runs && !(mine.enabled && !mine.manifest.run.is_empty())) {
        return Err("That version asks for more access than the card has now, so the user has to choose it: Plugins, then the card, then More.".into());
    }
    if version(&mine.manifest.version) != version(&target.version) {
        let (manifest, files) = read_version(data_dir, id, &target.version)?;
        if manifest.id != id {
            return Err("That version belongs to another plugin.".into());
        }
        let made_by_agent = load_state(data_dir).agent_made.iter().any(|other| other == id);
        write_files(data_dir, &manifest, &files, true)?;
        if made_by_agent {
            let _lock = MUTATION.lock().map_err(|e| e.to_string())?;
            let mut state = load_state(data_dir);
            state.agent_made.push(id.to_owned());
            save_state(data_dir, &state)?;
        }
    }
    set_enabled(data_dir, id, true)
}

/// Where a plugin's program keeps its own files; it survives updates.
pub fn program_data(data_dir: &Path, id: &str) -> PathBuf {
    data_dir.join("plugin-data").join(id)
}

/// The full path of one of an installed plugin's files.
pub fn file_path(data_dir: &Path, id: &str, file: &str) -> PathBuf {
    plugins_dir(data_dir).join(id).join(file)
}

/// An AI app just made this plugin, or changed one the user has (mcp.rs): Swoop asks the user about it, once.
pub fn note_made(data_dir: &Path, id: &str, update: bool) {
    let _ = std::fs::write(plugins_dir(data_dir).join("made.txt"), format!("{id}{}", if update { " update" } else { "" }));
}

/// Its id, and whether the user already had it.
pub fn take_made(data_dir: &Path) -> Option<(String, bool)> {
    let file = plugins_dir(data_dir).join("made.txt");
    let text = std::fs::read_to_string(&file).ok()?;
    let _ = std::fs::remove_file(file);
    Some(text.strip_suffix(" update").map_or_else(|| (text.clone(), false), |id| (id.to_owned(), true)))
}

/// When the plugins folder last changed: another process (`Swoop.exe --mcp`) adds plugins too.
pub fn folder_stamp(data_dir: &Path) -> Option<std::time::SystemTime> {
    std::fs::metadata(plugins_dir(data_dir)).and_then(|m| m.modified()).ok()
}

/// Built-in plugins that start on in a fresh install; every other one starts off (it is
/// listed in Plugins and in setup). Island-card plugins follow the default island cards.
const DEFAULT_ON: &[&str] = &["notes", "weather"];

/// First run only: turns off the built-in plugins that aren't on by default. Does nothing
/// once plugins.json exists, so an existing install's choices are never changed.
pub fn seed_fresh_install(data_dir: &Path) {
    if state_file(data_dir).exists() {
        return;
    }
    let mut state = State::default();
    for (text, _) in BUILTIN {
        if let Ok(manifest) = serde_json::from_str::<Manifest>(text) {
            if manifest.native_card.is_none() && !DEFAULT_ON.contains(&manifest.id.as_str()) {
                state.disabled.push(manifest.id);
            }
        }
    }
    let _ = save_state(data_dir, &state);
}

pub fn set_enabled(data_dir: &Path, id: &str, enabled: bool) -> Result<Vec<PluginInfo>, String> {
    let _lock = MUTATION.lock().map_err(|e| e.to_string())?;
    let mut state = load_state(data_dir);
    let plugins = list(data_dir);
    let me = plugins.iter().find(|p| p.manifest.id == id);
    let used = me.is_some_and(|p| p.enabled || state.standing.contains(&p.manifest.id));
    state.disabled.retain(|d| d != id);
    if !enabled {
        state.disabled.push(id.to_string());
    }
    if let Some(own) = me.and_then(|p| rebuilds(&p.manifest)) {
        state.standing.retain(|other| other != id);
        if enabled || used {
            state.standing.push(id.to_string());
        }
        // One version of a card at a time.
        for rival in plugins.iter().filter(|p| enabled && p.manifest.id != id && rebuilds(&p.manifest).as_ref() == Some(&own)) {
            state.standing.retain(|other| other != &rival.manifest.id);
            state.disabled.retain(|other| other != &rival.manifest.id);
            state.disabled.push(rival.manifest.id.clone());
        }
    }
    save_state(data_dir, &state)?;
    Ok(list(data_dir))
}

/// Saves config values; keys the manifest doesn't declare, or values of the wrong type, are refused.
pub fn set_config(data_dir: &Path, id: &str, values: BTreeMap<String, serde_json::Value>) -> Result<Vec<PluginInfo>, String> {
    let _lock = MUTATION.lock().map_err(|e| e.to_string())?;
    let plugin = list(data_dir).into_iter().find(|p| p.manifest.id == id).ok_or("Unknown plugin.")?;
    for (key, value) in &values {
        let field = plugin.manifest.config.iter().find(|f| &f.key == key).ok_or(format!("Unknown setting \"{key}\"."))?;
        if !field.fits(value) {
            return Err(match (field.min, field.max) {
                (Some(min), Some(max)) => format!("\"{}\" must be between {min} and {max}.", field.label),
                _ => format!("\"{}\" can't be set to that.", field.label),
            });
        }
    }
    let mut state = load_state(data_dir);
    state.config.entry(id.to_string()).or_default().extend(values);
    save_state(data_dir, &state)?;
    Ok(list(data_dir))
}

/// Copies a plugin folder in (install or update). The manifest must be valid and the
/// version must not be older than what is installed.
pub fn install(data_dir: &Path, folder: &Path) -> Result<Vec<PluginInfo>, String> {
    let (mut manifest, files) = read_folder(folder)?;
    manifest.image = crate::image::from_folder(data_dir, &manifest, &files, folder)?;
    install_files(data_dir, &manifest, &files, false)
}

/// The plugin in a folder that isn't installed yet: its manifest.json and the files it names.
pub fn read_folder(folder: &Path) -> Result<(Manifest, BTreeMap<String, String>), String> {
    if !folder.is_absolute() {
        return Err("folder must be a full path, such as C:\\Users\\me\\my-plugin.".into());
    }
    let read = |file: &str| {
        let bytes = std::fs::read(folder.join(file)).map_err(|e| format!("{file} can't be read: {e}"))?;
        let text = String::from_utf8(bytes).map_err(|_| format!("{file} must be saved as UTF-8 text."))?;
        Ok::<_, String>(text.trim_start_matches(BOM).to_owned())
    };
    let path = folder.join("manifest.json");
    if std::fs::metadata(&path).map_err(|_| "That folder has no manifest.json.")?.len() > MAX_FILE_BYTES {
        return Err("manifest.json is too large.".into());
    }
    let text = read("manifest.json")?;
    let manifest: Manifest =
        serde_json::from_str(&text).map_err(|e| format!("manifest.json can't be read: {e}"))?;
    validate_install(&manifest)?;
    let files = required_files(&manifest)
        .map(|file| {
            let path = folder.join(file);
            if std::fs::metadata(&path)
                .map_err(|_| format!("{file} is missing."))?
                .len()
                > MAX_FILE_BYTES
            {
                return Err(format!("{file} is too large."));
            }
            Ok((file.to_owned(), read(file)?))
        })
        .collect::<Result<BTreeMap<_, _>, String>>()?;
    Ok((manifest, files))
}

pub fn validate_install(manifest: &Manifest) -> Result<(), String> {
    if let Some(issue) = problems(manifest).into_iter().next() {
        return Err(issue);
    }
    if manifest.native_card.is_some() {
        return Err("Only built-in plugins can be native island cards.".into());
    }
    Ok(())
}

pub fn required_files(manifest: &Manifest) -> impl Iterator<Item = &str> {
    manifest
        .main
        .as_deref()
        .into_iter()
        .chain(manifest.card.as_deref())
        .chain(manifest.files.iter().map(String::as_str))
}

/// Windows PowerShell reads a script as UTF-8 only when it starts with this.
const BOM: char = '\u{feff}';

/// Installs a plugin the user chose. One that runs its own program starts switched off, updates
/// included: turning it on is the user's approval.
pub fn install_files(data_dir: &Path, manifest: &Manifest, files: &BTreeMap<String, String>, from_store: bool) -> Result<Vec<PluginInfo>, String> {
    let id = manifest.id.as_str();
    let switch_off = !manifest.run.is_empty() && !load_state(data_dir).disabled.iter().any(|d| d == id);
    if switch_off {
        validate_install(manifest)?;
        set_enabled(data_dir, id, false)?;
    }
    let result = install_approved(data_dir, manifest, files, from_store);
    if result.is_err() && switch_off {
        set_enabled(data_dir, id, true)?;
    }
    result
}

/// Installs a plugin after the user saw what it may do and said yes (the Store, a `.swoop` file).
pub fn install_approved(data_dir: &Path, manifest: &Manifest, files: &BTreeMap<String, String>, from_store: bool) -> Result<Vec<PluginInfo>, String> {
    let id = manifest.id.as_str();
    write_files(data_dir, manifest, files, from_store)?;
    let _lock = MUTATION.lock().map_err(|e| e.to_string())?;
    let mut state = load_state(data_dir);
    state.store.retain(|other| other != id);
    if from_store {
        state.store.push(id.to_owned());
        // An agent updating it later is a change to someone else's plugin: that needs a review.
        state.agent_made.retain(|other| other != id);
    }
    save_state(data_dir, &state)?;
    Ok(list(data_dir))
}

/// Notes the image made for an installed plugin, unless it changed meanwhile.
pub fn set_image(data_dir: &Path, manifest: &Manifest) -> Result<(), String> {
    let _lock = MUTATION.lock().map_err(|e| e.to_string())?;
    let (now, _) = package(data_dir, &manifest.id)?;
    if (Manifest { image: String::new(), ..now }) != (Manifest { image: String::new(), ..manifest.clone() }) {
        return Err("The plugin changed while it was packed. Try again.".into());
    }
    let folder = plugins_dir(data_dir).join(&manifest.id);
    let text = serde_json::to_vec(manifest).map_err(|e| e.to_string())?;
    std::fs::write(folder.join("manifest.new"), text).and_then(|()| std::fs::rename(folder.join("manifest.new"), folder.join("manifest.json"))).map_err(|e| e.to_string())
}

/// Whether the user wants beta versions of a plugin.
pub fn wants_beta(data_dir: &Path) -> Vec<String> {
    load_state(data_dir).beta
}

pub fn set_beta(data_dir: &Path, id: &str, on: bool) -> Result<(), String> {
    let _lock = MUTATION.lock().map_err(|e| e.to_string())?;
    if !valid_id(id) {
        return Err("Unknown plugin.".into());
    }
    let mut state = load_state(data_dir);
    state.beta.retain(|other| other != id);
    if on {
        state.beta.push(id.to_owned());
    }
    save_state(data_dir, &state)
}

fn write_files(
    data_dir: &Path,
    manifest: &Manifest,
    files: &BTreeMap<String, String>,
    from_store: bool,
) -> Result<Vec<PluginInfo>, String> {
    let _lock = MUTATION.lock().map_err(|e| e.to_string())?;
    validate_install(manifest)?;
    if let Some(extra) = files.keys().find(|name| !required_files(manifest).any(|file| file == *name)) {
        return Err(format!("{extra} isn't in the manifest: name it as main, card or in files."));
    }
    if files.values().map(String::len).sum::<usize>() > MAX_TOTAL_BYTES {
        return Err("The plugin is larger than 4 MB.".into());
    }
    for file in required_files(manifest) {
        let body = files.get(file).ok_or_else(|| format!("{file} is missing."))?;
        if body.len() as u64 > MAX_FILE_BYTES {
            return Err(format!("{file} is too large."));
        }
    }
    // Its own image, or the installed version's while that still has all it needs. Whatever an
    // agent wrote there itself counts only when it is true.
    let installed = std::fs::read_to_string(plugins_dir(data_dir).join(&manifest.id).join("manifest.json")).ok().and_then(|text| serde_json::from_str::<Manifest>(&text).ok());
    let image = [Some(manifest.image.clone()), installed.map(|old| old.image)].into_iter().flatten().find(|key| crate::image::fits(data_dir, key, manifest, files)).unwrap_or_default();
    if image.is_empty() && !manifest.bundle.is_empty() {
        return Err(format!("The files in bundle are missing ({}). Put them next to manifest.json, and give the folder.", manifest.bundle.join(", ")));
    }
    let manifest = &Manifest { image, ..manifest.clone() };
    let text = serde_json::to_vec(manifest).map_err(|e| e.to_string())?;
    if text.len() as u64 > MAX_FILE_BYTES {
        return Err("manifest.json is too large.".into());
    }
    let target = plugins_dir(data_dir).join(&manifest.id);
    let work = data_dir.join("plugin-staging");
    let staging = work.join(format!("{}-new", manifest.id));
    let backup = work.join(format!("{}-old", manifest.id));
    std::fs::create_dir_all(plugins_dir(data_dir)).map_err(|e| e.to_string())?;
    // Recover a previous update interrupted between the two directory renames.
    if backup.exists() {
        if target.exists() {
            std::fs::remove_dir_all(&backup).map_err(|e| e.to_string())?;
        } else {
            std::fs::rename(&backup, &target).map_err(|e| e.to_string())?;
        }
    }
    let existing = list(data_dir).into_iter().find(|p| p.manifest.id == manifest.id);
    if let Some(old) = existing {
        if old.builtin {
            return Err("A built-in plugin already uses that id.".into());
        }
        let (previous, next) = (version(&old.manifest.version), version(&manifest.version));
        // From the Store the user may go back to an older version.
        if previous == next && from_store {
            return Err(format!("Version {} is already installed.", old.manifest.version));
        }
        if previous > next && !from_store {
            return Err(format!("Version {} is installed, which is newer.", old.manifest.version));
        }
        if previous != next {
            // A plugin that can't be read has nothing to go back to.
            let _ = keep_version(data_dir, &old);
        }
    }
    if staging.exists() {
        std::fs::remove_dir_all(&staging).map_err(|e| e.to_string())?;
    }
    std::fs::create_dir_all(&staging).map_err(|e| e.to_string())?;
    let result = (|| -> Result<(), String> {
        std::fs::write(staging.join("manifest.json"), &text).map_err(|e| e.to_string())?;
        for (file, body) in files {
            let bom = if file.to_ascii_lowercase().ends_with(".ps1") && !body.is_ascii() && !body.starts_with(BOM) { "\u{feff}" } else { "" };
            std::fs::write(staging.join(file), format!("{bom}{body}")).map_err(|e| e.to_string())?;
        }
        if target.exists() {
            std::fs::rename(&target, &backup).map_err(|e| e.to_string())?;
        }
        if let Err(error) = std::fs::rename(&staging, &target) {
            if backup.exists() {
                std::fs::rename(&backup, &target).map_err(|restore| {
                    format!(
                        "Install failed: {error}. The previous version is in {}: {restore}",
                        backup.display()
                    )
                })?;
            }
            return Err(error.to_string());
        }
        let _ = std::fs::remove_dir_all(&backup);
        Ok(())
    })();
    // Whoever installs it owns it; save_from_agent marks its own again.
    let mut state = load_state(data_dir);
    if result.is_ok() && state.agent_made.iter().any(|made| made == &manifest.id) {
        state.agent_made.retain(|made| made != &manifest.id);
        save_state(data_dir, &state)?;
    }
    if result.is_err() {
        let _ = std::fs::remove_dir_all(&staging);
    }
    result?;
    Ok(list(data_dir))
}

/// Removes an installed plugin's folder and its saved state. Built-ins can only be disabled.
pub fn uninstall(data_dir: &Path, id: &str) -> Result<Vec<PluginInfo>, String> {
    let _lock = MUTATION.lock().map_err(|e| e.to_string())?;
    if !valid_id(id) {
        return Err("Unknown plugin.".into());
    }
    if list(data_dir).iter().any(|p| p.builtin && p.manifest.id == id) {
        return Err("Built-in plugins can be turned off but not removed.".into());
    }
    std::fs::remove_dir_all(plugins_dir(data_dir).join(id)).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_dir_all(program_data(data_dir, id));
    let _ = std::fs::remove_dir_all(versions_dir(data_dir, id));
    let _ = std::fs::remove_file(crate::plugin_log::path(data_dir, id));
    let mut edits = card_edits(data_dir);
    if edits.remove(&format!("plugin:{id}")).is_some() {
        save_edits(data_dir, &edits)?;
    }
    let mut state = load_state(data_dir);
    state.disabled.retain(|d| d != id);
    state.config.remove(id);
    for ids in [&mut state.agent_made, &mut state.store, &mut state.beta, &mut state.standing] {
        ids.retain(|other| other != id);
    }
    save_state(data_dir, &state)?;
    Ok(list(data_dir))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::plugin_rules::ICON;

    #[test]
    fn an_agents_plugin_waits_for_the_user_and_again_when_it_wants_more() {
        let data = temp("agent");
        let make = |id: &str, permissions: &str| -> Manifest {
            serde_json::from_str(&format!(
                r#"{{"id":"{id}","name":"X","version":"1.0.0","apiVersion":1,"main":"main.js","description":"Type x.","icon":"{ICON}","sample":{{"query":"x","results":[{{"title":"X"}}]}},"permissions":[{permissions}]}}"#
            ))
            .unwrap()
        };
        let files = |body: &str| BTreeMap::from([("main.js".to_string(), body.to_string())]);
        assert!(!save_from_agent(&data, &make("mine", ""), &files("1")).unwrap().enabled);
        set_enabled(&data, "mine", true).unwrap();
        assert!(save_from_agent(&data, &make("mine", ""), &files("2")).unwrap().enabled);
        assert_eq!(package(&data, "mine").unwrap().1["main.js"], "2");
        assert!(!save_from_agent(&data, &make("mine", r#""network""#), &files("3")).unwrap().enabled);

        // A plugin the user installed is switched off when an agent rewrites it, and a
        // refused update changes nothing.
        install_files(&data, &make("theirs", r#""network""#), &files("1"), false).unwrap();
        assert!(save_from_agent(&data, &make("theirs", ""), &BTreeMap::new()).is_err());
        assert!(list(&data).iter().any(|p| p.manifest.id == "theirs" && p.enabled));
        set_enabled(&data, "theirs", false).unwrap();
        assert!(save_from_agent(&data, &make("theirs", ""), &BTreeMap::new()).is_err());
        assert!(list(&data).iter().any(|p| p.manifest.id == "theirs" && !p.enabled));
        set_enabled(&data, "theirs", true).unwrap();
        assert!(!save_from_agent(&data, &make("theirs", ""), &files("2")).unwrap().enabled);
        assert!(save_from_agent(&data, &make("unit-converter", ""), &files("1")).is_err());
        let linked = Manifest { icon: Some("https://example.com/a.png".into()), ..make("mine", "") };
        assert!(save_from_agent(&data, &linked, &files("4")).unwrap_err().contains("data:image"));
        assert!(list(&data).iter().any(|p| p.manifest.id == "unit-converter" && p.enabled));
    }

    #[test]
    fn a_plugin_with_a_program_always_waits_for_the_user() {
        let data = temp("program");
        let make = |run: &str, files: &str| -> Manifest {
            serde_json::from_str(&format!(
                r#"{{"id":"cpu","name":"X","version":"1.0.0","apiVersion":1,"card":"card.html","description":"X.","icon":"{ICON}","sample":{{"show":1}},"run":{run},"files":{files}}}"#
            ))
            .unwrap()
        };
        let with = make(r#"["powershell","app.ps1"]"#, r#"["app.ps1"]"#);
        let files = BTreeMap::from([("card.html".to_string(), "<script>swoop.onShow(() => {})</script>".to_string()), ("app.ps1".to_string(), "'21°'".to_string())]);
        let on = || list(&data).iter().any(|p| p.manifest.id == "cpu" && p.enabled);

        install_files(&data, &with, &files, false).unwrap();
        assert!(!on(), "from a folder or the Store it starts off");
        set_enabled(&data, "cpu", true).unwrap();
        install_files(&data, &with, &files, false).unwrap();
        assert!(!on(), "an update asks again");
        assert_eq!(package(&data, "cpu").unwrap().1["app.ps1"], "'21°'");

        let without = make("[]", "[]");
        let card = BTreeMap::from([("card.html".to_string(), "<p>1</p>".to_string())]);
        save_from_agent(&data, &without, &card).unwrap();
        set_enabled(&data, "cpu", true).unwrap();
        assert!(!save_from_agent(&data, &with, &files).unwrap().enabled, "gaining a program asks");
        set_enabled(&data, "cpu", true).unwrap();
        assert!(save_from_agent(&data, &with, &files).unwrap().enabled, "its own agent's update stays on");

        for bad in [r#"["../app.ps1"]"#, r#"["manifest.json"]"#, r#"["a/b.py"]"#, r#"[".hidden"]"#] {
            assert!(!problems(&make("[]", bad)).is_empty(), "{bad}");
        }
        assert!(install_files(&data, &without, &files, false).unwrap_err().contains("app.ps1"));
    }

    #[test]
    fn a_fresh_install_starts_with_only_the_default_plugins_on() {
        let data = temp("seed");
        seed_fresh_install(&data);
        let all = list(&data);
        let on = |id: &str| all.iter().find(|p| p.manifest.id == id).map(|p| p.enabled);
        // Search-type built-ins start off; island-card ones follow the default cards.
        for id in ["google-search", "google-lens", "unit-converter"] {
            assert_eq!(on(id), Some(false), "{id}");
        }
        let swoop = all.iter().find(|p| p.manifest.id == "swoop").expect("the Swoop agent is a built-in plugin");
        assert_eq!((swoop.manifest.stage.as_deref(), swoop.manifest.native_card.as_deref()), (Some("release"), Some("proton")));
        let opensky = all.iter().find(|p| p.manifest.id == "opensky").expect("OpenSky is a built-in plugin");
        assert_eq!((opensky.manifest.stage.as_deref(), opensky.manifest.native_card.as_deref()), (Some("beta"), Some("opensky")));
        assert!(all.iter().filter(|p| p.builtin && p.manifest.id != "opensky").all(|p| p.manifest.stage.as_deref() == Some("release")));
        // An install that already has choices is never changed.
        set_enabled(&data, "google-search", true).unwrap();
        seed_fresh_install(&data);
        assert_eq!(list(&data).iter().find(|p| p.manifest.id == "google-search").map(|p| p.enabled), Some(true));
    }

    #[test]
    fn a_built_in_card_is_updated_in_place_and_every_version_can_come_back() {
        let data = temp("versions");
        let make = |id: &str, name: &str, version: &str, extra: &str| {
            let mut manifest: Manifest = serde_json::from_str(&format!(
                r#"{{"id":"{id}","name":"{name}","version":"{version}","apiVersion":1,"description":"The weather.","card":"card.html","changes":"New {version}","icon":"{}"{extra}}}"#,
                crate::plugin_rules::ICON
            ))
            .unwrap();
            adopt(&data, &mut manifest);
            save_from_agent(&data, &manifest, &BTreeMap::from([("card.html".into(), format!("<p>{version}</p>"))])).unwrap()
        };
        let shown = || list(&data).into_iter().filter(|p| !p.hidden && (p.manifest.id == "weather" || p.manifest.replaces.is_some())).map(|p| p.manifest.id).collect::<Vec<_>>();
        let used = || versions(&data, "weather").unwrap().into_iter().find(|one| one.current).unwrap().version;

        // Until the user says yes the original stays; then there is still one Weather.
        let first = make("sky-weather", "Weather", "1.0.0", r#","replaces":"weather""#);
        assert_eq!((first.manifest.id.as_str(), first.manifest.version.as_str(), first.enabled), ("sky-weather", "1.0.1", false));
        assert_eq!((shown(), used()), (vec!["weather".to_string()], ORIGINAL.to_string()));
        set_enabled(&data, "sky-weather", true).unwrap();
        assert_eq!((shown(), used()), (vec!["sky-weather".to_string()], "1.0.1".to_string()));

        // From another chat, with another id or no "replaces": the same card, on, a version higher.
        for (id, name, extra, version) in [("weather-two", "Sky", r#","replaces":"weather""#, "1.0.2"), ("weather", "Weather", "", "1.0.3"), ("new", "Weather", "", "1.0.4")] {
            let next = make(id, name, "1.0.0", extra);
            assert_eq!((next.manifest.id.as_str(), next.manifest.version.as_str(), next.enabled), ("sky-weather", version, true), "{id}");
        }
        assert_eq!(shown(), ["sky-weather"]);

        // Turned off it stays the version in use: the original doesn't pop up.
        set_enabled(&data, "sky-weather", false).unwrap();
        assert_eq!(shown(), ["sky-weather"]);
        set_enabled(&data, "sky-weather", true).unwrap();

        let names = |all: Vec<Version>| all.into_iter().map(|one| one.version).collect::<Vec<_>>();
        assert_eq!(names(versions(&data, "sky-weather").unwrap()), ["1.0.4", "1.0.3", "1.0.2", "1.0.1", "original"]);
        restore(&data, "weather", "previous", false).unwrap();
        assert_eq!(used(), "1.0.3");
        restore(&data, "weather", "1.0.1", false).unwrap();
        assert_eq!((used(), names(versions(&data, "weather").unwrap()).len()), ("1.0.1".into(), 5));
        restore(&data, "weather", ORIGINAL, false).unwrap();
        assert_eq!((shown(), used()), (vec!["weather".to_string()], ORIGINAL.to_string()));
        restore(&data, "weather", "1.0.4", false).unwrap();
        assert_eq!((shown(), used()), (vec!["sky-weather".to_string()], "1.0.4".to_string()));
        assert!(restore(&data, "weather", "1.0.0/../../x", false).is_err());

        // An older version that may do more is the user's to choose.
        let online = make("sky-weather", "Weather", "2.0.0", r#","permissions":["network"]"#);
        assert!(!online.enabled && shown() == ["weather"]);
        set_enabled(&data, "sky-weather", true).unwrap();
        restore(&data, "weather", "1.0.4", false).unwrap();
        assert!(restore(&data, "weather", "2.0.0", false).is_err());
        restore(&data, "weather", "2.0.0", true).unwrap();
        assert_eq!(used(), "2.0.0");

        uninstall(&data, "sky-weather").unwrap();
        assert_eq!((shown(), versions(&data, "weather").unwrap().len()), (vec!["weather".to_string()], 1));
    }

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("ps-plugins-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write_plugin(dir: &Path, id: &str, version: &str, extra: &str) {
        std::fs::create_dir_all(dir.join(id)).unwrap();
        std::fs::write(
            dir.join(id).join("manifest.json"),
            format!(r#"{{"id":"{id}","name":"{id}","version":"{version}","apiVersion":1,"main":"main.js"{extra}}}"#),
        )
        .unwrap();
        std::fs::write(dir.join(id).join("main.js"), "// plugin").unwrap();
    }

    #[test]
    fn builtins_are_valid_and_runnable() {
        let data = temp("builtin");
        let all = list(&data);
        assert!(all.len() >= 6);
        // Every built-in island card is a plugin.
        for card in ps_ipc::default_island_cards() {
            let id = serde_json::to_value(card.id).unwrap();
            assert!(all.iter().any(|p| p.manifest.native_card.as_deref() == id.as_str()), "{id} has no plugin");
        }
        for plugin in &all {
            assert!(plugin.builtin && plugin.runnable, "{} {:?}", plugin.manifest.id, plugin.issues);
        }
        assert!(source(&data, "unit-converter", "card.html").unwrap().contains("<"));
        assert!(source(&data, "unit-converter", "../manifest.json").is_err());
        assert!(uninstall(&data, "google-search").is_err());
    }

    #[test]
    fn every_kind_of_setting_checks_its_values() {
        let field = |json: &str| serde_json::from_str::<ConfigField>(json).unwrap();
        for (json, good, bad) in [
            (r#"{"key":"a","label":"A","type":"range","default":5,"min":0,"max":10}"#, "7.5", "11"),
            (r#"{"key":"a","label":"A","type":"choice","default":"Metric","options":["Metric","Imperial"]}"#, "\"Imperial\"", "\"Other\""),
            (r#"{"key":"a","label":"A","type":"many","default":[],"options":["Mon","Tue"]}"#, "[\"Tue\"]", "[\"Sun\"]"),
            (r#"{"key":"a","label":"A","type":"list","default":["x"]}"#, "[]", "[1]"),
            (r##"{"key":"a","label":"A","type":"color","default":"#ff0000"}"##, "\"#00Ff00\"", "\"red\""),
            (r#"{"key":"a","label":"A","type":"time","default":"09:00"}"#, "\"23:59\"", "\"9am\""),
            (r#"{"key":"a","label":"A","type":"date","default":""}"#, "\"2026-12-28\"", "\"28/12/2026\""),
            (r#"{"key":"a","label":"A","type":"secret","default":""}"#, "\"k\"", "true"),
        ] {
            let field = field(json);
            assert_eq!(field.problem(), None, "{json}");
            assert!(field.fits(&serde_json::from_str(good).unwrap()) && !field.fits(&serde_json::from_str(bad).unwrap()), "{json}");
        }
        for bad in [
            r#"{"key":"a","label":"A","type":"slider","default":1}"#,
            r#"{"key":"a b","label":"A","type":"text","default":""}"#,
            r#"{"key":"a","label":"A","type":"choice","default":"x","options":["x"]}"#,
            r#"{"key":"a","label":"A","type":"range","default":1}"#,
            r#"{"key":"a","label":"A","type":"number","default":"1"}"#,
        ] {
            assert!(field(bad).problem().is_some(), "{bad}");
        }
    }

    #[test]
    fn install_update_dependencies_config_and_uninstall() {
        let data = temp("data");
        let src = temp("src");
        write_plugin(&src, "hello", "1.0.0", r#","config":[{"key":"greeting","label":"Greeting","type":"text","default":"hi"}]"#);
        let all = install(&data, &src.join("hello")).unwrap();
        let hello = all.iter().find(|p| p.manifest.id == "hello").unwrap();
        assert!(hello.runnable && hello.enabled);
        assert_eq!(hello.config["greeting"], "hi");

        // Config: declared keys with the right type only.
        let all = set_config(&data, "hello", BTreeMap::from([("greeting".into(), "yo".into())])).unwrap();
        assert_eq!(all.iter().find(|p| p.manifest.id == "hello").unwrap().config["greeting"], "yo");
        assert!(set_config(&data, "hello", BTreeMap::from([("greeting".into(), 3.into())])).is_err());
        assert!(set_config(&data, "hello", BTreeMap::from([("other".into(), "x".into())])).is_err());

        // Older versions are refused; newer ones update in place.
        write_plugin(&src, "hello", "0.9.0", "");
        assert!(install(&data, &src.join("hello")).is_err());

        // A dependency that is missing or turned off stops the dependent plugin.
        write_plugin(&src, "needs-hello", "1.0.0", r#","dependencies":{"hello":"1.0"}"#);
        install(&data, &src.join("needs-hello")).unwrap();
        let all = set_enabled(&data, "hello", false).unwrap();
        assert!(!all.iter().find(|p| p.manifest.id == "needs-hello").unwrap().runnable);
        assert!(source(&data, "hello", "main.js").is_err(), "disabled plugins don't load");

        let all = uninstall(&data, "hello").unwrap();
        assert!(all.iter().all(|p| p.manifest.id != "hello"));
        assert!(!all.iter().find(|p| p.manifest.id == "needs-hello").unwrap().runnable);
    }

    #[test]
    fn swoops_own_cards_can_be_edited_and_put_back() {
        let data = temp("edits");
        let patch = |json: &str| serde_json::from_str::<CardPatch>(json).unwrap();
        let before = folder_stamp(&data);
        edit_card(&data, "quick-settings", patch(r##"{"name":" Controls ","accent":"#FF0000"}"##)).unwrap();
        let edits = edit_card(&data, "controls", patch(r#"{"css":".a { color: red }","hide":["output"]}"#)).unwrap();
        assert_ne!(before, folder_stamp(&data), "the running app notices");
        let edit = &edits["controls"];
        assert_eq!((edit.name.as_str(), edit.accent.as_str(), edit.hide.len()), ("Controls", "#ff0000", 1));
        assert_eq!(card_edits(&data), edits);
        for bad in [r#"{"css":"} .b {"}"#, r#"{"css":".a {"}"#, r#"{"css":"@import 'x'"}"#, r#"{"accent":"red"}"#, r#"{"hide":["\"]"]}"#] {
            assert!(edit_card(&data, "controls", patch(bad)).is_err(), "{bad}");
        }
        // A plugin's own card can be changed too.
        let edits = edit_card(&data, "unit-converter", patch(r##"{"font":"serif","size":"large","corners":"square","background":"#102030"}"##)).unwrap();
        assert_eq!(edits["plugin:unit-converter"].font, "serif");
        assert!(edit_card(&data, "plugin:unit-converter", patch(r#"{"font":"Comic Sans"}"#)).is_err());
        assert!(!edit_card(&data, "unit-converter", patch(r#"{"reset":true}"#)).unwrap().contains_key("plugin:unit-converter"));
        assert!(edit_card(&data, "no-such-card", patch("{}")).is_err());
        assert!(edit_card(&data, "controls", patch(r#"{"reset":true}"#)).unwrap().is_empty());

        let manifest = |replaces: &str| -> Manifest {
            serde_json::from_str(&format!(r#"{{"id":"sky","name":"Sky","version":"1.0.0","apiVersion":1,"card":"card.html","replaces":"{replaces}"}}"#)).unwrap()
        };
        assert!(problems(&manifest("weather")).is_empty());
        assert!(!problems(&manifest("search")).is_empty() && !problems(&manifest("nope")).is_empty());
    }

    #[test]
    fn bad_manifests_are_reported_not_loaded() {
        let data = temp("bad");
        std::fs::create_dir_all(plugins_dir(&data).join("evil")).unwrap();
        std::fs::write(
            plugins_dir(&data).join("evil").join("manifest.json"),
            r#"{"id":"evil","name":"Evil","version":"1","apiVersion":9,"permissions":["filesystem"],"main":"../../x.js"}"#,
        )
        .unwrap();
        let evil = list(&data).into_iter().find(|p| p.manifest.id == "evil").unwrap();
        assert!(!evil.runnable);
        assert!(evil.issues.len() >= 3, "{:?}", evil.issues);
        assert!(source(&data, "evil", "../../x.js").is_err());
    }
}
