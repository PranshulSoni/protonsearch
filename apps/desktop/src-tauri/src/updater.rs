//! App updates (objective 13) from the official GitHub releases. The stable channel
//! is releases built from main with a plain vX.Y.Z tag: drafts, prereleases, plugin
//! releases and -alpha/-beta/-dev versions are skipped. The installer is downloaded
//! over HTTPS, must match the SHA-256 digest GitHub records for the asset, and then
//! runs; settings, plugins and data live in the data folder, which it never touches.

use std::io::{Read, Write};
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

const RELEASES_API: &str = "https://api.github.com/repos/PranshulSoni/protonsearch/releases?per_page=30";
const PRODUCTION_BRANCH: &str = "main";
const MAX_INSTALLER_BYTES: u64 = 400 * 1024 * 1024;

#[derive(Deserialize, Clone)]
struct GitHubRelease {
    tag_name: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    target_commitish: String,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    html_url: String,
    #[serde(default)]
    assets: Vec<GitHubAsset>,
}

#[derive(Deserialize, Clone)]
struct GitHubAsset {
    name: String,
    size: u64,
    browser_download_url: String,
    #[serde(default)]
    digest: Option<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AvailableUpdate {
    pub version: String,
    pub title: String,
    pub notes: String,
    pub published_at: Option<String>,
    pub page: String,
    pub size: u64,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheck {
    pub current: String,
    /// The newest stable release when it is newer than this build.
    pub update: Option<AvailableUpdate>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub downloaded: u64,
    pub total: u64,
}

/// "1.2.3" or "v1.2.3" to (1, 2, 3); anything with a suffix (alpha, beta, dev) is not stable.
fn stable_version(tag: &str) -> Option<(u64, u64, u64)> {
    let text = tag.strip_prefix('v').unwrap_or(tag);
    let mut parts = text.split('.');
    let parsed = (parts.next()?.parse().ok()?, parts.next()?.parse().ok()?, parts.next()?.parse().ok()?);
    parts.next().is_none().then_some(parsed)
}

/// This build's version as (major, minor, patch, is_prerelease). 2.0.0-alpha.1 < 2.0.0.
fn current_version(version: &str) -> (u64, u64, u64, bool) {
    let (core, pre) = version.split_once('-').map(|(c, _)| (c, true)).unwrap_or((version, false));
    let mut parts = core.split('.').map(|p| p.parse::<u64>().unwrap_or(0));
    (parts.next().unwrap_or(0), parts.next().unwrap_or(0), parts.next().unwrap_or(0), pre)
}

fn is_newer(candidate: (u64, u64, u64), current: &str) -> bool {
    let (major, minor, patch, pre) = current_version(current);
    let now = (major, minor, patch);
    candidate > now || (candidate == now && pre)
}

/// The installer asset of a release and its SHA-256 from GitHub.
fn installer(release: &GitHubRelease) -> Option<(&GitHubAsset, String)> {
    release.assets.iter().find_map(|asset| {
        let name = asset.name.to_ascii_lowercase();
        let digest = asset.digest.as_deref()?.strip_prefix("sha256:")?.to_ascii_lowercase();
        (name.ends_with(".exe") && name.contains("setup") && digest.len() == 64).then(|| (asset, digest))
    })
}

/// The newest stable release that is newer than `current`, from a GitHub releases list.
fn pick(releases: &[GitHubRelease], current: &str) -> Option<(GitHubRelease, (u64, u64, u64))> {
    releases
        .iter()
        .filter(|r| !r.draft && !r.prerelease && r.target_commitish == PRODUCTION_BRANCH && installer(r).is_some())
        .filter_map(|r| stable_version(&r.tag_name).map(|v| (r.clone(), v)))
        .filter(|(_, v)| is_newer(*v, current))
        .max_by_key(|(_, v)| *v)
}

fn fetch_releases() -> Result<Vec<GitHubRelease>, String> {
    let text = ureq::get(RELEASES_API)
        .header("Accept", "application/vnd.github+json")
        .header("User-Agent", "ProtonSearch-updater")
        .call()
        .map_err(|_| "Couldn't reach GitHub. Check your connection.".to_string())?
        .body_mut()
        .read_to_string()
        .map_err(|_| "GitHub's answer couldn't be read.".to_string())?;
    serde_json::from_str(&text).map_err(|_| "GitHub's answer couldn't be read.".to_string())
}

/// True when running from the Microsoft Store (MSIX) package. The Store delivers its
/// updates, so the GitHub updater stays off there.
pub fn is_packaged() -> bool {
    #[cfg(windows)]
    unsafe {
        let mut len = 0u32;
        // APPMODEL_ERROR_NO_PACKAGE (15700) means an ordinary, unpackaged process.
        windows::Win32::Storage::Packaging::Appx::GetCurrentPackageFullName(&mut len, windows::core::PWSTR::null()).0 != 15700
    }
    #[cfg(not(windows))]
    false
}

pub fn check(current: &str) -> Result<UpdateCheck, String> {
    if is_packaged() {
        return Ok(UpdateCheck { current: current.to_string(), update: None });
    }
    let update = pick(&fetch_releases()?, current).map(|(release, (a, b, c))| {
        let size = installer(&release).map(|(asset, _)| asset.size).unwrap_or(0);
        let notes: String = release.body.clone().unwrap_or_default().chars().take(6000).collect();
        AvailableUpdate {
            version: format!("{a}.{b}.{c}"),
            title: release.name.clone().filter(|n| !n.trim().is_empty()).unwrap_or_else(|| release.tag_name.clone()),
            notes,
            published_at: release.published_at.clone(),
            page: release.html_url.clone(),
            size,
        }
    });
    Ok(UpdateCheck { current: current.to_string(), update })
}

fn sha256_hex(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

/// Downloads the newest stable installer, checks its SHA-256 and returns its path.
/// `version` must still be the newest stable release (the UI asked for it).
pub fn download(current: &str, version: &str, progress: impl Fn(Progress)) -> Result<PathBuf, String> {
    let (release, (a, b, c)) = pick(&fetch_releases()?, current).ok_or("There is no newer stable release.")?;
    if format!("{a}.{b}.{c}") != version {
        return Err("A different release is now the newest. Check for updates again.".into());
    }
    let (asset, digest) = installer(&release).ok_or("That release has no verified installer.")?;
    if asset.size > MAX_INSTALLER_BYTES || !asset.browser_download_url.starts_with("https://github.com/PranshulSoni/protonsearch/releases/download/") {
        return Err("That release's installer isn't one ProtonSearch can install.".into());
    }
    let mut response = ureq::get(&asset.browser_download_url)
        .header("User-Agent", "ProtonSearch-updater")
        .call()
        .map_err(|_| "The download failed. Check your connection and try again.".to_string())?;
    let mut reader = response.body_mut().with_config().limit(MAX_INSTALLER_BYTES).reader();
    let mut bytes = Vec::with_capacity(asset.size as usize);
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let read = reader.read(&mut buffer).map_err(|_| "The download was interrupted. Try again.".to_string())?;
        if read == 0 {
            break;
        }
        bytes.extend_from_slice(&buffer[..read]);
        progress(Progress { downloaded: bytes.len() as u64, total: asset.size });
    }
    if sha256_hex(&bytes) != digest {
        return Err("The download failed its integrity check, so it wasn't installed. Try again.".into());
    }
    // A fresh folder and a create-new file: nothing planted in the old ones is ever reused.
    let dir = std::env::temp_dir().join("ProtonSearch-update");
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir(&dir).map_err(|e| e.to_string())?;
    let safe_name: String = asset.name.chars().filter(|c| c.is_ascii_alphanumeric() || "._-".contains(*c)).collect();
    let path = dir.join(if safe_name.is_empty() { "ProtonSearch-setup.exe".to_string() } else { safe_name });
    let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(&path).map_err(|e| e.to_string())?;
    file.write_all(&bytes).map_err(|e| e.to_string())?;
    drop(file);
    // Read it back right before it runs, so a swap after the first check is caught.
    if std::fs::read(&path).map(|written| sha256_hex(&written)).ok().as_deref() != Some(digest.as_str()) {
        let _ = std::fs::remove_file(&path);
        return Err("The download failed its integrity check, so it wasn't installed. Try again.".into());
    }
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn release(tag: &str, target: &str, pre: bool, asset: Option<&str>) -> GitHubRelease {
        GitHubRelease {
            tag_name: tag.into(),
            name: Some(tag.into()),
            body: Some("notes".into()),
            draft: false,
            prerelease: pre,
            target_commitish: target.into(),
            published_at: None,
            html_url: String::new(),
            assets: asset
                .map(|name| GitHubAsset {
                    name: name.into(),
                    size: 10,
                    browser_download_url: format!("https://github.com/PranshulSoni/protonsearch/releases/download/{tag}/{name}"),
                    digest: Some(format!("sha256:{}", "a".repeat(64))),
                })
                .into_iter()
                .collect(),
        }
    }

    #[test]
    fn stable_channel_skips_prereleases_branches_suffixes_and_plugins() {
        let releases = vec![
            release("v2.3.0-beta.1", "main", false, Some("ProtonSearch_2.3.0_x64-setup.exe")),
            release("v2.2.0", "main", true, Some("ProtonSearch_2.2.0_x64-setup.exe")),
            release("v2.1.5", "lean-build", false, Some("ProtonSearch_2.1.5_x64-setup.exe")),
            release("plugin-color-converter-v1.0.0", "main", false, Some("x.psplugin.json")),
            release("v2.0.9", "main", false, None),
            release("v2.1.0", "main", false, Some("ProtonSearch_2.1.0_x64-setup.exe")),
            release("v2.0.1", "main", false, Some("ProtonSearch_2.0.1_x64-setup.exe")),
        ];
        let (picked, version) = pick(&releases, "2.0.0").unwrap();
        assert_eq!((picked.tag_name.as_str(), version), ("v2.1.0", (2, 1, 0)));
    }

    #[test]
    fn compares_versions_including_this_builds_prerelease() {
        assert!(is_newer((2, 0, 0), "2.0.0-alpha.1"), "the stable 2.0.0 replaces the alpha");
        assert!(!is_newer((1, 1, 0), "2.0.0-alpha.1"));
        assert!(!is_newer((2, 0, 0), "2.0.0"));
        assert!(is_newer((2, 0, 1), "2.0.0"));
        assert_eq!(stable_version("v1.10.2"), Some((1, 10, 2)));
        assert_eq!(stable_version("v2.0.0-alpha.1"), None);
        // The public beta: never "updated" back to 1.x, replaced by the stable 2.0.0.
        assert!(!is_newer((1, 1, 1), "2.0.0-beta"));
        assert!(is_newer((2, 0, 0), "2.0.0-beta"));
        assert_eq!(stable_version("v2.0.0-beta"), None);
        assert_eq!(stable_version("v2.0"), None);
    }

    /// Live: cargo test -p protonsearch-v2 live_update_check -- --ignored
    #[test]
    #[ignore]
    fn live_update_check_reads_github() {
        let none = check("99.0.0").unwrap();
        assert!(none.update.is_none());
        let found = check("0.0.1").unwrap().update.expect("a stable release exists");
        assert!(stable_version(&found.version).is_some() && found.size > 0);
        // The published beta is offered the stable release that followed it.
        let from_beta = check("2.0.0-beta").unwrap().update.expect("2.0.0 offered to 2.0.0-beta");
        assert!(stable_version(&from_beta.version) >= Some((2, 0, 0)) && from_beta.size > 0);
        println!("2.0.0-beta is offered {} ({} bytes)", from_beta.version, from_beta.size);
    }

    /// Live: downloads the real newest stable installer as if this were 0.0.1 and checks its
    /// SHA-256 and progress; nothing is run. cargo test -p protonsearch-v2 live_update_download -- --ignored
    #[test]
    #[ignore]
    fn live_update_download_verifies_the_installer() {
        let found = check("0.0.1").unwrap().update.unwrap();
        let last = std::cell::Cell::new(0u64);
        let path = download("0.0.1", &found.version, |p| {
            assert!(p.downloaded >= last.get() && p.downloaded <= p.total);
            last.set(p.downloaded);
        })
        .unwrap();
        assert_eq!(std::fs::metadata(&path).unwrap().len(), found.size);
        assert_eq!(last.get(), found.size);
        assert!(download("0.0.1", "0.0.0", |_| {}).is_err(), "only the newest stable release");
        let _ = std::fs::remove_file(path);
    }
}
