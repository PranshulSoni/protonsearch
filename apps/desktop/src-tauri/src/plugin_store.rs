use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::plugins::{self, Manifest, PluginInfo};

/// The catalog and every package live in the main branch (plugin-store/), not in
/// GitHub releases; each package is pinned by the SHA-256 in the catalog.
const STORE_BASE: &str = "https://raw.githubusercontent.com/PranshulSoni/protonsearch/main/plugin-store";
/// Where people send plugins for review.
const SUBMIT_URL: &str = "https://github.com/PranshulSoni/protonsearch/issues/new";
/// ponytail: every listing's logo and photo are in the catalog itself; give them their own
/// files once it passes a few MB.
const MAX_REGISTRY_BYTES: u64 = 16 * 1024 * 1024;
const MAX_PACKAGE_BYTES: u64 = 5 * 1024 * 1024;
const CATEGORIES: &[&str] = &["Productivity", "Information", "Media", "Developer", "System", "Home", "Fun", "Other"];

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
        Ok(format!("{STORE_BASE}/packages/{id}-{version}.psplugin.json"))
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
fn store_problem(manifest: &Manifest) -> Result<(), String> {
    let (major, minor, patch, beta) = plugins::version(&manifest.version).ok_or("Invalid version.")?;
    let plain = format!("{major}.{minor}.{patch}");
    if manifest.version != plain && manifest.version != format!("{plain}-beta.{beta}") {
        return Err("The version must look like 1.2.3, or 1.2.3-beta.1 for a beta.".into());
    }
    if !manifest.run.is_empty() {
        return Err("Plugins with their own program can't be in the Store yet.".into());
    }
    Ok(())
}

/// `progress` gets how much has arrived, in percent, when GitHub says how large the file is.
fn get(url: &str, limit: u64, progress: &dyn Fn(u64)) -> Result<Vec<u8>, String> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .https_only(true)
        .max_redirects(0)
        .timeout_global(Some(Duration::from_secs(15)))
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
    let (mut bytes, mut chunk) = (Vec::new(), [0; 32 * 1024]);
    loop {
        let read = std::io::Read::read(&mut reader, &mut chunk).map_err(|_| "The GitHub response was incomplete or too large.")?;
        if read == 0 {
            return Ok(bytes);
        }
        bytes.extend_from_slice(&chunk[..read]);
        if let Some(size) = size.filter(|size| *size > 0) {
            progress((bytes.len() as u64 * 100 / size).min(100));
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
    parse_registry(&get(&format!("{STORE_BASE}/registry.json"), MAX_REGISTRY_BYTES, &|_| ())?)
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
    let bytes = get(&release.url()?, MAX_PACKAGE_BYTES, &|percent| progress("download", percent))?;
    progress("check", 100);
    let package = release.verify(&bytes)?;
    progress("install", 100);
    plugins::install_files(data_dir, &package.manifest, &package.files, true)
}

/// What the user filled in to publish a plugin.
#[derive(Deserialize)]
pub struct Submission {
    author: String,
    category: String,
    version: String,
    notes: String,
}

/// A plugin ready to send: the file to attach, and the GitHub page to attach it to.
#[derive(Serialize, Debug)]
pub struct Prepared {
    file: std::path::PathBuf,
    url: String,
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

/// Checks a plugin and writes the package to `folder`. Nothing is sent: the user attaches the
/// file on GitHub themselves.
pub fn prepare(data_dir: &Path, folder: &Path, id: &str, form: &Submission) -> Result<Prepared, String> {
    let plugin = plugins::list(data_dir).into_iter().find(|plugin| plugin.manifest.id == id).ok_or("Unknown plugin.")?;
    if plugin.builtin || plugin.from_store {
        return Err("Only a plugin you made can be published.".into());
    }
    let (mut manifest, files) = plugins::package(data_dir, id)?;
    manifest.author = form.author.trim().chars().filter(|c| !c.is_control()).take(40).collect();
    manifest.version = form.version.trim().to_owned();
    let notes: String = form.notes.trim().chars().take(500).collect();
    if manifest.author.is_empty() {
        return Err("Add the name people will see as its author.".into());
    }
    if !CATEGORIES.contains(&form.category.as_str()) {
        return Err("Pick a category.".into());
    }
    store_problem(&manifest)?;
    if manifest.photo.is_none() {
        return Err("It has no screenshot yet. Ask your AI to save it again: Swoop takes the screenshot then.".into());
    }
    let broken = crate::plugin_rules::problems(&manifest, &files);
    if !broken.is_empty() {
        return Err(format!("Ask your AI to fix this first: {}", broken.join(" ")));
    }
    let shared = serde_json::to_string(&Manifest { icon: None, photo: None, ..manifest.clone() }).map_err(|e| e.to_string())?;
    if let Some(problem) = files.values().chain([&shared, &notes]).find_map(|text| private(text)) {
        return Err(problem.into());
    }
    let package = serde_json::json!({"manifest": manifest, "files": files, "category": form.category, "notes": notes});
    let file = folder.join(format!("{id}-{}.psplugin.json", manifest.version));
    std::fs::write(&file, package.to_string()).map_err(|error| format!("Couldn't save the file: {error}"))?;
    let body = format!(
        "**Drag `{}` from your Downloads folder into this box, then press Create.**\n\n{}\n\nCategory: {}\n",
        file.file_name().unwrap_or_default().to_string_lossy(),
        manifest.description,
        form.category,
    );
    let url = url::Url::parse_with_params(SUBMIT_URL, [("title", format!("Plugin: {} {}", manifest.name, manifest.version)), ("body", body)]);
    Ok(Prepared { file, url: url.map_err(|e| e.to_string())?.into() })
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
            notes: String::new(),
            versions: Vec::new(),
        };
        let approval = release.approval().unwrap();
        assert!(release.verify(b"corrupt").is_err());
        // Packages come from plugin-store/packages in main, never from GitHub releases.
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
        let registry = parse_registry(&std::fs::read(store.join("registry.json")).unwrap()).unwrap();
        for release in registry.plugins.iter().flat_map(|top| std::iter::once(top).chain(&top.versions)) {
            let url = release.url().unwrap();
            let package = store.join("packages").join(url.rsplit('/').next().unwrap());
            release.verify(&std::fs::read(&package).unwrap()).unwrap_or_else(|error| panic!("{}: {error}", package.display()));
        }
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
