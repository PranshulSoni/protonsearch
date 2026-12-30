use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::account;
use crate::image;
use crate::plugins::{self, Manifest, PluginInfo};

/// The catalog and the small packages live in the main branch (plugin-store/); each package is
/// pinned by the SHA-256 in the catalog.
const STORE_BASE: &str = "https://raw.githubusercontent.com/PranshulSoni/protonsearch/main/plugin-store";
/// Where `.swoop` files too large for the repository are: a program with its packages can be 100 MB.
const LARGE_BASE: &str = "https://github.com/PranshulSoni/protonsearch/releases/download/plugins";
/// The catalog in plugin-store/. It is made when the first plugin is approved (review.rs).
pub const CATALOG: &str = "catalog.json";
/// ponytail: every listing's logo and photo are in the catalog itself; give them their own
/// files once it passes a few MB.
const MAX_REGISTRY_BYTES: u64 = 16 * 1024 * 1024;
pub const MAX_PACKAGE_BYTES: u64 = 5 * 1024 * 1024;
const MAX_SWOOP_BYTES: u64 = 1024 * 1024 * 1024;
/// What a plugin may bring for a review: the inbox takes 14 MB in all.
const MAX_BUNDLE_BYTES: u64 = 8 * 1024 * 1024;
pub const CATEGORIES: &[&str] = &["Productivity", "Information", "Media", "Developer", "System", "Home", "Fun", "Other"];

#[derive(Deserialize)]
struct Registry {
    schema_version: u32,
    plugins: Vec<Release>,
}

/// One version of a plugin. The catalog lists the newest stable one, with the others in `versions`.
#[derive(Deserialize, Serialize, Clone)]
struct Release {
    manifest: Manifest,
    #[serde(default)]
    category: String,
    sha256: String,
    /// The size of its `.swoop` file. Plugins from before those have a small text package instead.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    size: Option<u64>,
    /// What changed, in the author's words.
    #[serde(default)]
    notes: String,
    /// Older versions and betas, without their logo and photo. Swoop 2.0 and earlier skip this field.
    #[serde(default, skip_serializing)]
    versions: Vec<Release>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    manifest: Manifest,
    category: String,
    installed_version: Option<String>,
    /// The user wants this plugin's betas.
    beta: bool,
    issue: Option<String>,
    /// Newest first.
    versions: Vec<Version>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    version: String,
    beta: bool,
    notes: String,
    permissions: Vec<String>,
    /// It runs its own program, with full access to the PC.
    runs: bool,
    /// Its download, in bytes.
    size: Option<u64>,
    approval: String,
    /// Newer than the installed one.
    newer: bool,
    issue: Option<String>,
}

#[derive(Deserialize)]
struct Package {
    manifest: Manifest,
    files: BTreeMap<String, String>,
}

/// The manifest without its pictures, which the catalog leaves out for older versions. The
/// package's hash covers them.
fn plain(manifest: &Manifest) -> Manifest {
    Manifest { icon: None, photo: None, ..manifest.clone() }
}

fn sha256(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

impl Release {
    fn approval(&self) -> Result<String, String> {
        serde_json::to_vec(self)
            .map(|bytes| sha256(&bytes))
            .map_err(|error| error.to_string())
    }

    fn url(&self) -> Result<String, String> {
        plugins::validate_install(&self.manifest)?;
        store_problem(&self.manifest)?;
        let Manifest { id, version, .. } = &self.manifest;
        match self.size {
            Some(size) if size > MAX_SWOOP_BYTES => Err("This plugin is too large.".into()),
            Some(size) if size > MAX_PACKAGE_BYTES => Ok(format!("{LARGE_BASE}/{id}-{version}.swoop")),
            Some(_) => Ok(format!("{STORE_BASE}/packages/{id}-{version}.swoop")),
            None if !self.manifest.run.is_empty() || !self.manifest.image.is_empty() => Err("This plugin's listing is incomplete.".into()),
            None => Ok(format!("{STORE_BASE}/packages/{id}-{version}.psplugin.json")),
        }
    }

    /// Checks a downloaded `.swoop` file against the listing the user saw.
    fn verify_file(&self, file: &Path, hash: &str) -> Result<(), String> {
        if hash != self.sha256 {
            return Err("The download failed its SHA-256 integrity check.".into());
        }
        if plain(&image::read(file)?.0) != plain(&self.manifest) {
            return Err("The downloaded plugin manifest differs from the catalog listing.".into());
        }
        Ok(())
    }

    fn verify(&self, bytes: &[u8]) -> Result<Package, String> {
        if sha256(bytes) != self.sha256 {
            return Err("The download failed its SHA-256 integrity check.".into());
        }
        let package: Package =
            serde_json::from_slice(bytes).map_err(|_| "The downloaded plugin package is invalid.")?;
        if plain(&package.manifest) != plain(&self.manifest) {
            return Err("The downloaded plugin manifest differs from the catalog listing.".into());
        }
        Ok(package)
    }
}

/// Why the Store can't carry a plugin.
pub fn store_problem(manifest: &Manifest) -> Result<(), String> {
    let (major, minor, patch, beta) = plugins::version(&manifest.version).ok_or("Invalid version.")?;
    let plain = format!("{major}.{minor}.{patch}");
    if manifest.version != plain && manifest.version != format!("{plain}-beta.{beta}") {
        return Err("The version must look like 1.2.3, or 1.2.3-beta.1 for a beta.".into());
    }
    Ok(())
}

/// `progress` gets how much has arrived, in percent, when GitHub says how large the file is.
fn get(url: &str, limit: u64, progress: &dyn Fn(u64)) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    download(url, limit, 0, Duration::from_secs(15), &mut bytes, progress)?;
    Ok(bytes)
}

fn download(url: &str, limit: u64, redirects: u32, time: Duration, to: &mut dyn std::io::Write, progress: &dyn Fn(u64)) -> Result<(), String> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .https_only(true)
        .max_redirects(redirects)
        .timeout_connect(Some(Duration::from_secs(15)))
        .timeout_global(Some(time))
        .build()
        .into();
    let request = |target: &str| {
        agent.get(target).call().map_err(|error| match error {
            ureq::Error::StatusCode(code) => format!("GitHub returned HTTP {code}."),
            _ => "Couldn't connect to GitHub. Check your connection and try again.".into(),
        })
    };
    let mut response = request(url)?;
    if !response.status().is_success() {
        return Err("GitHub returned an unexpected response.".into());
    }
    let size = response.headers().get("content-length").and_then(|v| v.to_str().ok()).and_then(|v| v.parse::<u64>().ok());
    let mut reader = response.body_mut().with_config().limit(limit).reader();
    let (mut arrived, mut chunk) = (0, [0; 32 * 1024]);
    loop {
        let read = std::io::Read::read(&mut reader, &mut chunk).map_err(|_| "The GitHub response was incomplete or too large.")?;
        if read == 0 {
            return Ok(());
        }
        to.write_all(&chunk[..read]).map_err(|error| format!("The download couldn't be saved: {error}"))?;
        arrived += read as u64;
        if let Some(size) = size.filter(|size| *size > 0) {
            progress((arrived * 100 / size).min(100));
        }
    }
}

fn parse_registry(bytes: &[u8]) -> Result<Registry, String> {
    let registry: Registry = serde_json::from_slice(bytes).map_err(|_| "The plugin catalog is invalid.")?;
    if registry.schema_version != 1 {
        return Err("This catalog requires a newer version of Swoop.".into());
    }
    let mut ids = BTreeSet::new();
    let hash = |release: &Release| release.sha256.len() == 64 && release.sha256.bytes().all(|c| matches!(c, b'0'..=b'9' | b'a'..=b'f'));
    for release in &registry.plugins {
        let mut versions = BTreeSet::from([&release.manifest.version]);
        if !ids.insert(release.manifest.id.as_str())
            || release.category.trim().is_empty()
            || !hash(release)
            || !release.versions.iter().all(|old| old.manifest.id == release.manifest.id && hash(old) && versions.insert(&old.manifest.version))
        {
            return Err("The plugin catalog contains an invalid or duplicate listing.".into());
        }
    }
    Ok(registry)
}

fn fetch_registry() -> Result<Registry, String> {
    // Swoop 2.0 reads registry.json, up to 1 MB and without .swoop files, so that one stays as it is.
    let bytes = match get(&format!("{STORE_BASE}/{CATALOG}"), MAX_REGISTRY_BYTES, &|_| ()) {
        Err(error) if error.contains("HTTP 404") => get(&format!("{STORE_BASE}/registry.json"), MAX_REGISTRY_BYTES, &|_| ()),
        answer => answer,
    };
    parse_registry(&bytes?)
}

pub fn list(data_dir: &Path) -> Result<Vec<Listing>, String> {
    listings(fetch_registry()?, &plugins::list(data_dir), &plugins::wants_beta(data_dir))
}

fn listings(registry: Registry, local: &[PluginInfo], beta: &[String]) -> Result<Vec<Listing>, String> {
    registry
        .plugins
        .into_iter()
        .map(|release| {
            let installed = local.iter().find(|plugin| plugin.manifest.id == release.manifest.id);
            let installed_version = installed.map(|plugin| plugin.manifest.version.clone());
            let mut versions = std::iter::once(&release)
                .chain(&release.versions)
                .map(|one| {
                    Ok(Version {
                        version: one.manifest.version.clone(),
                        beta: plugins::is_beta(&one.manifest.version),
                        notes: one.notes.clone(),
                        permissions: one.manifest.permissions.clone(),
                        runs: !one.manifest.run.is_empty(),
                        size: one.size,
                        approval: one.approval()?,
                        newer: installed_version.as_deref().is_some_and(|have| plugins::version(have) < plugins::version(&one.manifest.version)),
                        issue: one.url().err(),
                    })
                })
                .collect::<Result<Vec<_>, String>>()?;
            versions.sort_by_key(|one| std::cmp::Reverse(plugins::version(&one.version)));
            Ok(Listing {
                beta: beta.contains(&release.manifest.id),
                issue: installed.is_some_and(|plugin| plugin.builtin).then(|| "Already included with Swoop.".into()),
                manifest: release.manifest,
                category: release.category,
                installed_version,
                versions,
            })
        })
        .collect()
}

/// `approval` names the exact version the user reviewed. `progress` gets the step ("download",
/// "check", "install") and its percent.
pub fn install(data_dir: &Path, id: &str, approval: &str, progress: &dyn Fn(&str, u64)) -> Result<Vec<PluginInfo>, String> {
    progress("download", 0);
    let mut listed = fetch_registry()?
        .plugins
        .into_iter()
        .find(|release| release.manifest.id == id)
        .ok_or("This plugin is no longer in the catalog. Refresh the store.")?;
    let versions = std::mem::take(&mut listed.versions);
    let release = std::iter::once(listed)
        .chain(versions)
        .find(|release| release.approval().is_ok_and(|have| have == approval))
        .ok_or("This listing changed. Refresh the store and review it again.")?;
    if let Some(size) = release.size {
        return install_file(data_dir, &release, size, progress);
    }
    let bytes = get(&release.url()?, MAX_PACKAGE_BYTES, &|percent| progress("download", percent))?;
    progress("check", 100);
    let package = release.verify(&bytes)?;
    progress("install", 100);
    plugins::install_approved(data_dir, &package.manifest, &package.files, true)
}

/// The user saw in the listing what it may do, so it is on at once.
fn install_file(data_dir: &Path, release: &Release, size: u64, progress: &dyn Fn(&str, u64)) -> Result<Vec<PluginInfo>, String> {
    let folder = data_dir.join("plugin-staging");
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let file = folder.join(format!("{}.swoop", release.manifest.id));
    let result = (|| {
        let mut save = std::fs::File::create(&file).map_err(|e| e.to_string())?;
        // GitHub sends large files from another address of its own.
        download(&release.url()?, size, 3, Duration::from_secs(3600), &mut save, &|percent| progress("download", percent))?;
        drop(save);
        progress("check", 100);
        let mut hash = Sha256::new();
        std::fs::File::open(&file).and_then(|mut file| std::io::copy(&mut file, &mut hash)).map_err(|e| e.to_string())?;
        release.verify_file(&file, &format!("{:x}", hash.finalize()))?;
        progress("install", 100);
        image::install(data_dir, &file, true)
    })();
    let _ = std::fs::remove_file(file);
    result
}

/// What the user filled in to publish a plugin.
#[derive(Deserialize)]
pub struct Submission {
    name: String,
    description: String,
    author: String,
    category: String,
    version: String,
    notes: String,
    /// A logo and picture the user picked, instead of the plugin's own: a square PNG, and WebP.
    icon: Option<String>,
    photo: Option<String>,
}

/// A checked package.
struct Ready {
    text: String,
    manifest: Manifest,
}

/// What is sent for a review: the plugin's source, not a packed file nobody can read.
#[derive(Serialize, Deserialize)]
pub struct Source {
    pub manifest: Manifest,
    pub files: BTreeMap<String, String>,
    #[serde(default)]
    pub bundle: BTreeMap<String, String>,
    pub category: String,
    #[serde(default)]
    pub notes: String,
}

/// Text that must never be published: keys, and the Windows account's folder.
fn private(text: &str) -> Option<&'static str> {
    let key = ["sk-", "ghp_", "gho_", "github_pat_", "AKIA", "AIza", "xoxb-", "glpat-", "hf_", "-----BEGIN"].iter().any(|start| {
        text.match_indices(start).any(|(at, _)| {
            let own_word = !text[..at].ends_with(|c: char| c.is_ascii_alphanumeric() || c == '-' || c == '_');
            let rest = text[at + start.len()..].chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').count();
            own_word && (rest >= 16 || start.starts_with('-'))
        })
    });
    if key {
        return Some("It has what looks like a secret key in its code. Make the key a setting instead, then try again.");
    }
    let home = std::env::var("USERPROFILE").unwrap_or_default().to_lowercase();
    let text = text.to_lowercase().replace("\\\\", "\\");
    (home.len() > 3 && (text.contains(&home) || text.contains(&home.replace('\\', "/"))))
        .then_some("It has a path in your own Windows folder in its code. Ask your AI to take it out, then try again.")
}

/// Why a logo the user picked can't be used.
fn logo_problem(icon: &str) -> Option<&'static str> {
    use base64::Engine;
    let bytes = icon.strip_prefix("data:image/png;base64,").and_then(|body| base64::engine::general_purpose::STANDARD.decode(body).ok());
    let side = |at: usize| bytes.as_ref()?.get(at..at + 4).map(|part| u32::from_be_bytes([part[0], part[1], part[2], part[3]]));
    match (side(16), side(20)) {
        (Some(width), Some(height)) if width == height && (128..=1024).contains(&width) && icon.len() <= 400 * 1024 => None,
        _ => Some("The logo must be a square picture, at least 128 pixels wide."),
    }
}

/// One line of the user's own words.
fn line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ").chars().filter(|c| !c.is_control()).collect()
}

/// Checks a plugin and makes its package.
fn prepare(data_dir: &Path, id: &str, form: &Submission) -> Result<Ready, String> {
    let plugin = plugins::list(data_dir).into_iter().find(|plugin| plugin.manifest.id == id).ok_or("Unknown plugin.")?;
    if plugin.builtin || plugin.from_store {
        return Err("Only a plugin you made can be published.".into());
    }
    let (mut manifest, files) = plugins::package(data_dir, id)?;
    manifest.name = line(&form.name);
    manifest.description = line(&form.description);
    manifest.author = line(&form.author);
    manifest.version = form.version.trim().to_owned();
    let notes: String = form.notes.trim().chars().take(500).collect();
    if !(2..=30).contains(&manifest.name.chars().count()) {
        return Err("Give it a name of 2 to 30 letters.".into());
    }
    if !(15..=80).contains(&manifest.description.chars().count()) {
        return Err("Describe what it does in one line of 15 to 80 letters.".into());
    }
    if !(1..=40).contains(&manifest.author.chars().count()) {
        return Err("Add the name people will see as its author.".into());
    }
    if !CATEGORIES.contains(&form.category.as_str()) {
        return Err("Pick a category.".into());
    }
    store_problem(&manifest)?;
    let mut broken = if let Some(icon) = &form.icon {
        if let Some(problem) = logo_problem(icon) {
            return Err(problem.into());
        }
        manifest.icon = Some(icon.clone());
        crate::plugin_rules::content_problems(&manifest, &files)
    } else {
        crate::plugin_rules::problems(&manifest, &files)
    };
    broken.dedup();
    if let Some(photo) = &form.photo {
        if !photo.starts_with("data:image/webp;base64,") || photo.len() > 1200 * 1024 {
            return Err("The picture couldn't be used. Pick another one.".into());
        }
        manifest.photo = Some(photo.clone());
    }
    if manifest.photo.is_none() {
        return Err("It has no picture yet. Add one of the card.".into());
    }
    if !broken.is_empty() {
        return Err(format!("The card needs a fix first: {}", broken.join(" ")));
    }
    let shared = serde_json::to_string(&plain(&manifest)).map_err(|e| e.to_string())?;
    if let Some(problem) = files.values().chain([&shared, &notes]).find_map(|text| private(text)) {
        return Err(problem.into());
    }
    // The Store packs it again from what was reviewed, so its own image stays here.
    let bundle = image::bundle(data_dir, &manifest, MAX_BUNDLE_BYTES)?;
    manifest.image = String::new();
    let source = Source { manifest, files, bundle, category: form.category.clone(), notes };
    Ok(Ready { text: serde_json::to_string(&source).map_err(|e| e.to_string())?, manifest: source.manifest })
}

/// Why the Store can't take this version of a plugin beside what it has. `known`: it is the
/// author's own, so they may have changed their name.
fn taken(registry: &Registry, manifest: &Manifest, known: bool) -> Option<String> {
    let same = |a: &str, b: &str| a.trim().to_lowercase() == b.trim().to_lowercase();
    for listed in &registry.plugins {
        if listed.manifest.id != manifest.id {
            if same(&listed.manifest.name, &manifest.name) {
                return Some(format!("The Store already has a plugin called {}. Pick another name.", listed.manifest.name));
            }
            continue;
        }
        if !known && !same(&listed.manifest.author, &manifest.author) {
            return Some(format!("The Store already has this plugin, by {}.", listed.manifest.author));
        }
        if std::iter::once(listed).chain(&listed.versions).any(|one| one.manifest.version == manifest.version) {
            return Some(format!("Version {} is already in the Store. Use a higher number.", manifest.version));
        }
    }
    None
}

/// Checks a plugin and sends it for review.
pub fn publish(data_dir: &Path, id: &str, form: &Submission) -> Result<(), String> {
    let ready = prepare(data_dir, id, form)?;
    // What can't be packed doesn't work on another PC.
    image::ready(data_dir, id)?;
    if let Some(problem) = taken(&fetch_registry()?, &ready.manifest, account::published(data_dir, id)) {
        return Err(problem);
    }
    account::Inbox::default().send(data_dir, &ready.manifest, &ready.text)?;
    account::note_sent(data_dir, id, account::Sent {
        name: ready.manifest.name,
        description: ready.manifest.description,
        category: form.category.clone(),
        version: ready.manifest.version,
        icon: form.icon.clone(),
        photo: form.photo.clone(),
        state: "waiting".into(),
        reason: String::new(),
    })
}

/// The catalog with one more version in it.
#[cfg(any(test, feature = "developer"))]
pub fn with(registry: &[u8], source: &Source, manifest: Manifest, sha256: String, size: u64) -> Result<Vec<u8>, String> {
    let mut registry = parse_registry(registry)?;
    if let Some(problem) = taken(&registry, &manifest, true) {
        return Err(problem);
    }
    let old = registry.plugins.iter().position(|release| release.manifest.id == manifest.id).map(|at| registry.plugins.remove(at));
    let new = Release { manifest, category: source.category.clone(), sha256, size: Some(size), notes: source.notes.clone(), versions: Vec::new() };
    let art = |release: &Release| release.manifest.photo.is_some().then(|| (release.manifest.icon.clone(), release.manifest.photo.clone()));
    let pictures = art(&new).or_else(|| old.as_ref().and_then(art));
    let mut all = vec![new];
    if let Some(mut old) = old {
        all.append(&mut old.versions);
        all.push(old);
    }
    all.sort_by_key(|release| std::cmp::Reverse(plugins::version(&release.manifest.version)));
    // The newest stable version is the listing; the others keep only what installing them needs.
    let mut top = all.remove(all.iter().position(|release| !plugins::is_beta(&release.manifest.version)).unwrap_or(0));
    top.category.clone_from(&source.category);
    if let (None, Some((icon, photo))) = (&top.manifest.photo, pictures) {
        top.manifest.icon = top.manifest.icon.or(icon);
        top.manifest.photo = photo;
    }
    top.versions = all.into_iter().map(|release| Release { manifest: plain(&release.manifest), ..release }).collect();
    registry.plugins.push(top);
    text(registry)
}

/// The catalog without a plugin, and that plugin's name.
#[cfg(any(test, feature = "developer"))]
pub fn without(registry: &[u8], id: &str) -> Result<(Vec<u8>, String), String> {
    let mut registry = parse_registry(registry)?;
    let at = registry.plugins.iter().position(|release| release.manifest.id == id).ok_or("It isn't in the Store any more.")?;
    let name = registry.plugins.remove(at).manifest.name;
    Ok((text(registry)?, name))
}

#[cfg(any(test, feature = "developer"))]
fn text(mut registry: Registry) -> Result<Vec<u8>, String> {
    registry.plugins.sort_by_key(|release| release.manifest.name.to_lowercase());
    // `versions` stays out of a release's own JSON: its approval is a hash of that.
    let plugins: Vec<serde_json::Value> = registry
        .plugins
        .iter()
        .map(|release| {
            let mut entry = serde_json::to_value(release)?;
            entry["versions"] = serde_json::to_value(&release.versions)?;
            Ok(entry)
        })
        .collect::<serde_json::Result<_>>()
        .map_err(|e| e.to_string())?;
    let text = serde_json::to_vec_pretty(&serde_json::json!({"schema_version": registry.schema_version, "plugins": plugins})).map_err(|e| e.to_string())?;
    parse_registry(&text)?;
    Ok(text)
}

/// What the Store has of a plugin: its version and author.
#[cfg(any(test, feature = "developer"))]
pub fn listed(id: &str) -> Result<Option<(String, String)>, String> {
    Ok(fetch_registry()?.plugins.into_iter().find(|release| release.manifest.id == id).map(|release| (release.manifest.version, release.manifest.author)))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Live end-to-end check against GitHub: cargo test -p swoop live_store -- --ignored
    /// Installs a local 0.9.0 Color Converter, sees the store offer 1.0.0, updates to it
    /// (download, SHA-256, manifest check) and confirms it is registered and runnable.
    #[test]
    #[ignore]
    fn live_store_lists_updates_and_installs_color_converter() {
        let data = std::env::temp_dir().join(format!("ps-store-live-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&data);
        let old = data.join("old-color-converter");
        std::fs::create_dir_all(&old).unwrap();
        std::fs::write(
            old.join("manifest.json"),
            r#"{"id":"color-converter","name":"Color Converter","version":"0.9.0","apiVersion":1,"main":"main.js"}"#,
        )
        .unwrap();
        std::fs::write(old.join("main.js"), "protonsearch.onSearch(() => []);").unwrap();
        plugins::install(&data, &old).unwrap();

        let listing = list(&data).unwrap().into_iter().find(|l| l.manifest.id == "color-converter").expect("listed");
        assert_eq!(listing.installed_version.as_deref(), Some("0.9.0"));
        assert!(listing.versions[0].newer && listing.issue.is_none());

        let steps = std::cell::RefCell::new(Vec::new());
        let installed = install(&data, "color-converter", &listing.versions[0].approval, &|step, _| steps.borrow_mut().push(step.to_owned())).unwrap();
        steps.borrow_mut().dedup();
        assert_eq!(*steps.borrow(), ["download", "check", "install"]);
        let plugin = installed.iter().find(|p| p.manifest.id == "color-converter").unwrap();
        assert_eq!(plugin.manifest.version, "1.0.0");
        assert!(plugin.runnable && plugin.enabled, "{:?}", plugin.issues);
        assert!(plugins::source(&data, "color-converter", "main.js").unwrap().contains("toHsl"));
        assert!(!list(&data).unwrap().iter().find(|l| l.manifest.id == "color-converter").unwrap().versions[0].newer);
        assert!(install(&data, "color-converter", "stale-approval", &|_, _| ()).is_err(), "a changed listing needs review again");
        let _ = std::fs::remove_dir_all(&data);
    }

    #[test]
    fn verifies_package_identity_and_preserves_the_installed_version_on_failure() {
        let bytes = br#"{"manifest":{"id":"example","name":"Example","version":"1.0.0","apiVersion":1,"main":"main.js"},"files":{"main.js":"// source"}}"#;
        let package: Package = serde_json::from_slice(bytes).unwrap();
        let mut release = Release {
            manifest: package.manifest.clone(),
            category: "Utilities".into(),
            sha256: sha256(bytes),
            size: None,
            notes: String::new(),
            versions: Vec::new(),
        };
        let approval = release.approval().unwrap();
        assert!(release.verify(b"corrupt").is_err());
        // Text packages and small files come from main; large files from the release for them.
        for (size, start) in [(4_000_000, STORE_BASE), (90_000_000, LARGE_BASE)] {
            let url = Release { size: Some(size), ..release.clone() }.url().unwrap();
            assert!(url.starts_with(start) && url.ends_with("/example-1.0.0.swoop"), "{url}");
        }
        assert!(Release { size: Some(u64::MAX), ..release.clone() }.url().is_err());
        assert_eq!(
            release.url().unwrap(),
            "https://raw.githubusercontent.com/PranshulSoni/protonsearch/main/plugin-store/packages/example-1.0.0.psplugin.json"
        );
        release.manifest.permissions.push("network".into());
        assert_ne!(release.approval().unwrap(), approval);
        assert!(release.verify(bytes).is_err());
        release.manifest = package.manifest;
        let package = release.verify(bytes).unwrap();

        let dir = std::env::temp_dir().join(format!("ps-plugin-store-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        plugins::install_files(&dir, &package.manifest, &package.files, true).unwrap();
        assert!(plugins::install_files(&dir, &package.manifest, &package.files, true).is_err());

        let mut newer = package.manifest;
        newer.version = "2.0.0".into();
        assert!(plugins::install_files(&dir, &newer, &BTreeMap::new(), true).is_err());
        assert_eq!(plugins::source(&dir, "example", "main.js").unwrap(), "// source");
        newer.api_version = 99;
        assert!(plugins::install_files(&dir, &newer, &package.files, true).is_err());
        newer.api_version = plugins::API_VERSION;
        plugins::set_enabled(&dir, "example", false).unwrap();
        let updated = plugins::install_files(&dir, &newer, &package.files, true).unwrap();
        let installed = updated
            .iter()
            .find(|plugin| plugin.manifest.id == "example")
            .unwrap();
        assert_eq!(installed.manifest.version, "2.0.0");
        assert!(!installed.enabled);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    fn release(version: &str) -> serde_json::Value {
        serde_json::json!({"manifest": {"id": "example", "name": "Example", "version": version, "apiVersion": 1, "main": "main.js"}, "sha256": "a".repeat(64), "notes": format!("In {version}")})
    }

    #[test]
    fn versions_are_listed_newest_first_with_betas_marked() {
        let mut top = release("1.0.0");
        top["category"] = "Fun".into();
        top["versions"] = serde_json::json!([release("0.9.0"), release("1.1.0-beta.2"), release("1.1.0-beta.10")]);
        let registry = |top: &serde_json::Value| parse_registry(&serde_json::to_vec(&serde_json::json!({"schema_version": 1, "plugins": [top]})).unwrap());
        let listing = listings(registry(&top).unwrap(), &[], &["example".into()]).unwrap().remove(0);
        let shown: Vec<_> = listing.versions.iter().map(|v| (v.version.as_str(), v.beta)).collect();
        assert_eq!(shown, [("1.1.0-beta.10", true), ("1.1.0-beta.2", true), ("1.0.0", false), ("0.9.0", false)]);
        assert!(listing.beta && listing.versions.iter().all(|v| v.issue.is_none() && !v.newer));
        top["versions"] = serde_json::json!([release("1.0.0")]);
        assert!(registry(&top).is_err(), "the same version twice");
    }

    /// The catalog in this repository: every package is there, unchanged, and installable.
    #[test]
    fn the_catalog_matches_its_packages() {
        let store = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../plugin-store");
        let lists = ["registry.json", CATALOG].iter().filter_map(|name| std::fs::read(store.join(name)).ok());
        let plugins: Vec<_> = lists.flat_map(|text| parse_registry(&text).unwrap().plugins).collect();
        assert!(!plugins.is_empty());
        for release in plugins.iter().flat_map(|top| std::iter::once(top).chain(&top.versions)) {
            let url = release.url().unwrap();
            // Large files are in a GitHub release, not in the repository.
            if url.starts_with(LARGE_BASE) {
                continue;
            }
            let package = store.join("packages").join(url.rsplit('/').next().unwrap());
            let bytes = std::fs::read(&package).unwrap();
            let checked = if release.size.is_some() { release.verify_file(&package, &sha256(&bytes)) } else { release.verify(&bytes).map(drop) };
            checked.unwrap_or_else(|error| panic!("{}: {error}", package.display()));
        }
    }

    #[test]
    fn a_plugin_is_checked_before_it_is_published() {
        let data = std::env::temp_dir().join(format!("ps-publish-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&data);
        let folder = plugins::plugins_dir(&data).join("moon");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("manifest.json"), r#"{"id":"moon","name":"x","version":"1.0.0","apiVersion":1,"card":"card.html","description":"x"}"#).unwrap();
        std::fs::write(folder.join("card.html"), "<p>Full moon</p>").unwrap();
        let png = |width: u32, height: u32| {
            use base64::Engine;
            let bytes = [&b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR"[..], &width.to_be_bytes(), &height.to_be_bytes()].concat();
            Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
        };
        let form = || Submission {
            name: " Moon  Phase ".into(),
            description: "Shows tonight's moon and when it is full.".into(),
            author: "Alex".into(),
            category: "Fun".into(),
            version: "1.0.0".into(),
            notes: String::new(),
            icon: png(256, 256),
            photo: Some("data:image/webp;base64,AAAA".into()),
        };
        let check = |form: Submission| prepare(&data, "moon", &form);
        let ready = check(form()).unwrap_or_else(|error| panic!("{error}"));
        assert_eq!(ready.manifest.name, "Moon Phase");
        assert_eq!(serde_json::from_str::<Source>(&ready.text).unwrap().files["card.html"], "<p>Full moon</p>");
        for (what, wrong) in [
            ("name", Submission { name: "M".into(), ..form() }),
            ("Describe", Submission { description: "Moon.".into(), ..form() }),
            ("author", Submission { author: " ".into(), ..form() }),
            ("category", Submission { category: "Moons".into(), ..form() }),
            ("version", Submission { version: "1".into(), ..form() }),
            ("square", Submission { icon: png(300, 200), ..form() }),
            ("square", Submission { icon: png(64, 64), ..form() }),
            ("icon", Submission { icon: None, ..form() }),
            ("picture", Submission { photo: None, ..form() }),
            ("secret", Submission { notes: format!("sk-{}", "a1B2".repeat(8)), ..form() }),
        ] {
            let error = check(wrong).err().unwrap_or_default();
            assert!(error.contains(what), "{what}: {error}");
        }

        let mut listed = release("1.0.0");
        listed["category"] = "Fun".into();
        listed["manifest"]["author"] = "Alex".into();
        let registry = |listed: serde_json::Value| parse_registry(&serde_json::to_vec(&serde_json::json!({"schema_version": 1, "plugins": [listed]})).unwrap()).unwrap();
        let mine = |id: &str, name: &str, version: &str, author: &str| Manifest { id: id.into(), name: name.into(), version: version.into(), author: author.into(), ..ready.manifest.clone() };
        let registry = registry(listed);
        assert!(taken(&registry, &mine("moon", "example", "1.0.0", "Mira"), false).unwrap().contains("another name"));
        assert!(taken(&registry, &mine("example", "Example", "1.1.0", "Mira"), false).unwrap().contains("by Alex"));
        assert!(taken(&registry, &mine("example", "Example", "1.1.0", "Mira"), true).is_none(), "the author changed their name");
        assert!(taken(&registry, &mine("example", "Example", "1.0.0", "alex"), false).unwrap().contains("higher number"));
        assert!(taken(&registry, &mine("example", "Example", "1.1.0", "Alex"), false).is_none());
        std::fs::remove_dir_all(&data).unwrap();
    }

    #[test]
    fn an_approved_plugin_joins_the_catalog() {
        let add = |catalog: &[u8], version: &str, photo: Option<&str>| {
            let mut manifest: Manifest = serde_json::from_value(release(version)["manifest"].clone()).unwrap();
            manifest.photo = photo.map(str::to_owned);
            let source = Source { manifest: manifest.clone(), files: BTreeMap::new(), bundle: BTreeMap::new(), category: "Fun".into(), notes: version.into() };
            with(catalog, &source, manifest, "0".repeat(64), 7)
        };
        let empty = br#"{"schema_version": 1, "plugins": []}"#;
        let catalog = add(empty, "1.0.0", Some("data:image/webp;base64,AAAA")).unwrap();
        assert!(add(&catalog, "1.0.0", None).unwrap_err().contains("already in the Store"));
        let catalog = add(&add(&catalog, "2.0.0-beta.1", None).unwrap(), "1.1.0", None).unwrap();
        let (rest, name) = without(&catalog, "example").unwrap();
        assert!(name == "Example" && parse_registry(&rest).unwrap().plugins.is_empty() && without(&rest, "example").is_err());
        let listed = parse_registry(&catalog).unwrap().plugins.remove(0);
        assert_eq!((listed.manifest.version.as_str(), listed.notes.as_str(), listed.size), ("1.1.0", "1.1.0", Some(7)));
        assert!(listed.manifest.photo.is_some(), "a version without a picture keeps the last one");
        let others: Vec<_> = listed.versions.iter().map(|one| (one.manifest.version.as_str(), one.manifest.photo.is_none())).collect();
        assert_eq!(others, [("2.0.0-beta.1", true), ("1.0.0", true)]);
    }

    #[test]
    fn secrets_and_home_folders_stay_private() {
        assert!(private(&format!("const key = \"sk-{}\"", "a1B2".repeat(8))).is_some());
        assert!(private("task-manager-window-of-the-day; ask-something-long-enough-here").is_none());
        if let Ok(home) = std::env::var("USERPROFILE") {
            assert!(private(&format!("open {home}\\notes.txt")).is_some());
            assert!(private(&serde_json::json!({"path": home}).to_string()).is_some());
        }
    }
}
