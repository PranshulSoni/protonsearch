use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::plugins::{self, Manifest, PluginInfo};

const REGISTRY_URL: &str =
    "https://raw.githubusercontent.com/PranshulSoni/protonsearch/2.0.0/plugin-store/registry.json";
const RELEASE_BASE: &str = "https://github.com/PranshulSoni/protonsearch/releases/download";
const MAX_REGISTRY_BYTES: u64 = 1024 * 1024;
const MAX_PACKAGE_BYTES: u64 = 4 * 1024 * 1024;

#[derive(Deserialize)]
struct Registry {
    schema_version: u32,
    plugins: Vec<Release>,
}

#[derive(Deserialize, Serialize)]
struct Release {
    manifest: Manifest,
    category: String,
    sha256: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    manifest: Manifest,
    category: String,
    approval: String,
    installed_version: Option<String>,
    update_available: bool,
    issue: Option<String>,
}

#[derive(Deserialize)]
struct Package {
    manifest: Manifest,
    files: BTreeMap<String, String>,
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
        let (major, minor, patch) = plugins::version(&self.manifest.version).ok_or("Invalid version.")?;
        let version = format!("{major}.{minor}.{patch}");
        if self.manifest.version != version {
            return Err("Store versions must use major.minor.patch.".into());
        }
        let id = &self.manifest.id;
        Ok(format!(
            "{RELEASE_BASE}/plugin-{id}-v{version}/{id}.psplugin.json"
        ))
    }

    fn verify(&self, bytes: &[u8]) -> Result<Package, String> {
        if sha256(bytes) != self.sha256 {
            return Err("The download failed its SHA-256 integrity check.".into());
        }
        let package: Package =
            serde_json::from_slice(bytes).map_err(|_| "The downloaded plugin package is invalid.")?;
        if package.manifest != self.manifest {
            return Err("The downloaded plugin manifest differs from the catalog listing.".into());
        }
        Ok(package)
    }
}

fn get(url: &str, limit: u64, allow_release_redirect: bool) -> Result<Vec<u8>, String> {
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
    if allow_release_redirect && response.status().is_redirection() {
        let target = response
            .headers()
            .get("location")
            .and_then(|value| value.to_str().ok());
        let redirect = target
            .and_then(|value| url::Url::parse(value).ok())
            .filter(|url| {
                url.scheme() == "https"
                    && matches!(
                        url.host_str(),
                        Some("release-assets.githubusercontent.com" | "objects.githubusercontent.com")
                    )
                    && url.port().is_none()
                    && url.username().is_empty()
                    && url.password().is_none()
            });
        let redirect = redirect.ok_or("GitHub returned an unexpected download location.")?;
        response = request(redirect.as_str())?;
    }
    if !response.status().is_success() {
        return Err("GitHub returned an unexpected response.".into());
    }
    response
        .body_mut()
        .with_config()
        .limit(limit)
        .read_to_vec()
        .map_err(|_| "The GitHub response was incomplete or too large.".into())
}

fn parse_registry(bytes: &[u8]) -> Result<Registry, String> {
    let registry: Registry = serde_json::from_slice(bytes).map_err(|_| "The plugin catalog is invalid.")?;
    if registry.schema_version != 1 {
        return Err("This catalog requires a newer version of ProtonSearch.".into());
    }
    let mut ids = BTreeSet::new();
    for release in &registry.plugins {
        if !ids.insert(release.manifest.id.as_str())
            || release.category.trim().is_empty()
            || release.sha256.len() != 64
            || !release
                .sha256
                .bytes()
                .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
        {
            return Err("The plugin catalog contains an invalid or duplicate listing.".into());
        }
    }
    Ok(registry)
}

fn fetch_registry() -> Result<Registry, String> {
    parse_registry(&get(REGISTRY_URL, MAX_REGISTRY_BYTES, false)?)
}

pub fn list(data_dir: &Path) -> Result<Vec<Listing>, String> {
    let local = plugins::list(data_dir);
    fetch_registry()?
        .plugins
        .into_iter()
        .map(|release| {
            let installed = local
                .iter()
                .find(|plugin| plugin.manifest.id == release.manifest.id);
            let installed_version = installed.map(|plugin| plugin.manifest.version.clone());
            let update_available = installed_version.as_deref().is_some_and(|current| {
                plugins::version(current) < plugins::version(&release.manifest.version)
            });
            let issue = if installed.is_some_and(|plugin| plugin.builtin) {
                Some("Already included with ProtonSearch.".into())
            } else {
                release.url().err()
            };
            Ok(Listing {
                approval: release.approval()?,
                manifest: release.manifest,
                category: release.category,
                installed_version,
                update_available,
                issue,
            })
        })
        .collect()
}

pub fn install(data_dir: &Path, id: &str, approval: &str) -> Result<Vec<PluginInfo>, String> {
    let release = fetch_registry()?
        .plugins
        .into_iter()
        .find(|release| release.manifest.id == id)
        .ok_or("This plugin is no longer in the catalog. Refresh the store.")?;
    if release.approval()? != approval {
        return Err("This listing changed. Refresh the store and review it again.".into());
    }
    let url = release.url()?;
    let package = release.verify(&get(&url, MAX_PACKAGE_BYTES, true)?)?;
    plugins::install_files(data_dir, &package.manifest, &package.files, true)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Live end-to-end check against GitHub: cargo test -p protonsearch-v2 live_store -- --ignored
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
        assert!(listing.update_available && listing.issue.is_none());

        let installed = install(&data, "color-converter", &listing.approval).unwrap();
        let plugin = installed.iter().find(|p| p.manifest.id == "color-converter").unwrap();
        assert_eq!(plugin.manifest.version, "1.0.0");
        assert!(plugin.runnable && plugin.enabled, "{:?}", plugin.issues);
        assert!(plugins::source(&data, "color-converter", "main.js").unwrap().contains("toHsl"));
        assert!(!list(&data).unwrap().iter().find(|l| l.manifest.id == "color-converter").unwrap().update_available);
        assert!(install(&data, "color-converter", "stale-approval").is_err(), "a changed listing needs review again");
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
        };
        let approval = release.approval().unwrap();
        assert!(release.verify(b"corrupt").is_err());
        assert!(release
            .url()
            .unwrap()
            .ends_with("/plugin-example-v1.0.0/example.psplugin.json"));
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
}
