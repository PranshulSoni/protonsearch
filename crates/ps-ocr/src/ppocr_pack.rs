//! Explicit, verified installation of the OCR model packs and the ONNX Runtime they run on.
//! Nothing here is downloaded until the user picks one of these engines.
use anyhow::{anyhow, bail, Context};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const RELEASE: &str = "https://github.com/GreatV/oar-ocr/releases/download/v0.7.0/";
// Pinned to the 1.1.0 commit the hashes below were taken from: `main` moves, and a newer
// upload fails verification (and may not match the runtime).
const INDRA_RELEASE: &str =
    "https://huggingface.co/datalab-to/indra-ocr/resolve/bd02167fdf2005a19962cc15188f8496a2c87d3b/";
const MAX_REDIRECTS: u32 = 5;
static NEXT_ID: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Copy)]
struct Asset {
    name: &'static str,
    sha256: &'static str,
    max_bytes: u64,
}

const ASSETS: &[Asset] = &[
    Asset {
        name: "pp-ocrv6_tiny_det.onnx",
        sha256: "193bab7a04fca699a6c82e6abb5b81bdb28177f0abd4062552b04908dafb19f8",
        max_bytes: 3 * 1024 * 1024,
    },
    Asset {
        name: "pp-ocrv6_tiny_rec.onnx",
        sha256: "9ef676d6ed3c88256a2d92c640c44f25b0c40947e111b14b8be8f594091563e6",
        max_bytes: 6 * 1024 * 1024,
    },
    Asset {
        name: "ppocrv6_tiny_dict.txt",
        sha256: "c5cbe34ef40c29c4df07ed012bf96569cb69a2d2a01a07027e9f13cb832bd9cd",
        max_bytes: 1024 * 1024,
    },
];

const INDRA_ASSETS: &[Asset] = &[
    Asset {
        name: "meta.json",
        sha256: "4ce4c94b46f5d644033c02e718322014ff4081270f385038c571912b56696339",
        max_bytes: 512 * 1024,
    },
    Asset {
        name: "det.onnx",
        sha256: "f2bd4cba23e9c328cf7ec824634e423e191a2c6aacbbf35c62bd79dd70f62f59",
        max_bytes: 1024 * 1024,
    },
    Asset {
        name: "rec.onnx",
        sha256: "475972a2710be4a3cbfeb2bc7f3624ffd563de07de42476fc7a290d4e1ece484",
        max_bytes: 10 * 1024 * 1024,
    },
    Asset {
        name: "order.onnx",
        sha256: "a42db2e8b536ad3d84045a4b7f9b0a72667cf8be4aa02d63f7b38004719fb180",
        max_bytes: 6 * 1024 * 1024,
    },
    Asset {
        name: "orient.onnx",
        sha256: "20eaf670f55a7cf9facfe1bdd6c7b8e40be75bbf4d48a3df43f66aa3bbd874fd",
        max_bytes: 1024 * 1024,
    },
    Asset {
        name: "lm.npz",
        sha256: "6c0fb618a363a0acdd05d4f5b0edd9e8146d2d990541b87f6130bbfe17cea58d",
        max_bytes: 25 * 1024 * 1024,
    },
];

/// Downloads and installs the pinned model pack after the caller explicitly requests it.
/// `model_dir` must name the final directory and its parent must already exist.
/// The backup-and-rename activation handles ordinary errors, but is not crash-safe.
pub fn install_pp_ocrv6_tiny(model_dir: impl AsRef<Path>) -> anyhow::Result<()> {
    install_with(model_dir.as_ref(), ASSETS, |asset, out| download(RELEASE, asset, out))
}

/// Downloads and installs the verified Indra OCR model pack from Hugging Face.
pub fn install_indra(model_dir: impl AsRef<Path>) -> anyhow::Result<()> {
    install_with(model_dir.as_ref(), INDRA_ASSETS, |asset, out| download(INDRA_RELEASE, asset, out))
}

/// Microsoft's own build of ONNX Runtime, taken from its package on PyPI.
const RUNTIME_RELEASE: &str =
    "https://files.pythonhosted.org/packages/ff/37/5beb65270864037d5c8fb25cfe6b23c48b618d1f4d06022d425cbf29bd9c/";
const RUNTIME: Asset = Asset {
    name: "onnxruntime-1.24.1-cp312-cp312-win_amd64.whl",
    sha256: "df0af2f1cfcfff9094971c7eb1d1dfae7ccf81af197493c4dc4643e4342c0946",
    max_bytes: 20 * 1024 * 1024,
};
const RUNTIME_RETRY: Duration = Duration::from_secs(10 * 60);

/// The ONNX Runtime DLL shared by the packs in `models`, downloaded once. Packs installed
/// before it was split from the program get it on their first use.
pub fn ensure_runtime(models: &Path) -> anyhow::Result<PathBuf> {
    // One download at a time, and after a failure (offline) not one per image.
    static FAILED: Mutex<Option<Instant>> = Mutex::new(None);
    let mut failed = FAILED.lock().map_err(|e| anyhow!("mutex poisoned: {e}"))?;
    let dir = models.join("onnxruntime");
    let dll = dir.join("onnxruntime.dll");
    if dll.is_file() {
        return Ok(dll);
    }
    if failed.is_some_and(|at| at.elapsed() < RUNTIME_RETRY) {
        bail!("the OCR runtime isn't downloaded yet");
    }
    let result = install_runtime(&dir, &dll);
    *failed = result.is_err().then(Instant::now);
    result.map(|()| dll)
}

fn install_runtime(dir: &Path, dll: &Path) -> anyhow::Result<()> {
    install_with(dir, &[RUNTIME], |asset, out| download(RUNTIME_RELEASE, asset, out))?;
    let wheel = dir.join(RUNTIME.name);
    let part = dir.join("onnxruntime.dll.part");
    {
        let mut package = zip::ZipArchive::new(File::open(&wheel)?).context("reading the ONNX Runtime package")?;
        let mut entry = package.by_name("onnxruntime/capi/onnxruntime.dll")?;
        std::io::copy(&mut entry, &mut File::create(&part)?)?;
    }
    fs::rename(&part, dll)?;
    let _ = fs::remove_file(wheel);
    Ok(())
}

fn download(base: &str, asset: &Asset, out: &mut File) -> anyhow::Result<()> {
    use ureq::ResponseExt;
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .https_only(true)
        .max_redirects(MAX_REDIRECTS)
        .timeout_connect(Some(Duration::from_secs(15)))
        .timeout_global(Some(Duration::from_secs(300)))
        .build()
        .into();
    let mut response = agent.get(format!("{base}{}", asset.name)).call()?;
    if !safe_url(response.get_uri()) {
        bail!("model download redirected to an untrusted URL");
    }
    if response.body().content_length().is_some_and(|size| size > asset.max_bytes) {
        bail!("model asset exceeds its size limit");
    }
    std::io::copy(&mut response.body_mut().as_reader().take(asset.max_bytes + 1), out)?;
    Ok(())
}

fn safe_url(url: &ureq::http::Uri) -> bool {
    if url.scheme_str() != Some("https") || url.authority().is_some_and(|a| a.as_str().contains('@')) {
        return false;
    }
    match url.host() {
        Some(host) => {
            host == "github.com"
                || host == "release-assets.githubusercontent.com"
                || host == "files.pythonhosted.org"
                || host == "huggingface.co"
                || host.ends_with(".hf.co")
                || host.ends_with(".huggingface.co")
        }
        None => false,
    }
}

/// Recovers any model pack left in an inconsistent state by an interrupted process.
/// If `model_dir` is missing and a `.backup` directory exists in the parent, restores it.
/// Also cleans up any leftover staging directories.
pub fn recover_model_dir(model_dir: &Path) -> anyhow::Result<()> {
    let name = match model_dir.file_name() {
        Some(n) => n,
        None => return Ok(()),
    };
    let parent = model_dir.parent().unwrap_or(Path::new("."));
    if !parent.is_dir() {
        return Ok(());
    }
    let prefix = format!(".{}.", name.to_string_lossy());
    if !model_dir.exists() {
        if let Ok(entries) = fs::read_dir(parent) {
            for entry in entries.flatten() {
                let file_name = entry.file_name();
                let file_name_str = file_name.to_string_lossy();
                if file_name_str.starts_with(&prefix) && file_name_str.ends_with(".backup") {
                    let _ = fs::rename(entry.path(), model_dir);
                    break;
                }
            }
        }
    }
    if let Ok(entries) = fs::read_dir(parent) {
        for entry in entries.flatten() {
            let file_name = entry.file_name();
            let file_name_str = file_name.to_string_lossy();
            if file_name_str.starts_with(&prefix) && file_name_str.contains(".ppocr-staging.") {
                let _ = fs::remove_dir_all(entry.path());
            }
        }
    }
    Ok(())
}

fn install_with(
    model_dir: &Path,
    assets: &[Asset],
    mut download: impl FnMut(&Asset, &mut File) -> anyhow::Result<()>,
) -> anyhow::Result<()> {
    let _ = recover_model_dir(model_dir);
    let name = model_dir
        .file_name()
        .ok_or_else(|| anyhow!("model directory must have a final path component"))?;
    let parent = model_dir
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let parent = fs::canonicalize(parent).context("resolving model directory parent")?;
    let target = parent.join(name);
    match fs::symlink_metadata(&target) {
        Ok(meta) if meta.file_type().is_symlink() || !meta.is_dir() => {
            bail!("model directory cannot be a symlink or non-directory")
        }
        Ok(_) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.into()),
    }

    let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
    let suffix = format!("{}.{}.{id}", std::process::id(), "ppocr-staging");
    let stage = parent.join(format!(".{}.{}", name.to_string_lossy(), suffix));
    let backup = parent.join(format!(".{}.{}.backup", name.to_string_lossy(), id));
    fs::create_dir(&stage).context("creating model staging directory")?;
    let result = (|| {
        for asset in assets {
            let path = stage.join(asset.name);
            let mut file = File::create(&path)?;
            download(asset, &mut file).with_context(|| format!("downloading {}", asset.name))?;
            file.flush()?;
            let size = file.metadata()?.len();
            if size == 0 || size > asset.max_bytes {
                bail!("model asset {} has invalid size {size}", asset.name);
            }
            drop(file);
            let digest = hash_file(&path)?;
            if digest != asset.sha256 {
                bail!("SHA-256 mismatch for {}", asset.name);
            }
        }
        let had_target = target.exists();
        if had_target {
            fs::rename(&target, &backup).context("preserving existing model pack")?;
        }
        if let Err(error) = fs::rename(&stage, &target) {
            if had_target {
                fs::rename(&backup, &target).context("restoring previous model pack")?;
            }
            return Err(error).context("activating downloaded model pack");
        }
        if had_target {
            let _ = fs::remove_dir_all(backup);
        }
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(stage);
    }
    result
}

fn hash_file(path: &Path) -> anyhow::Result<String> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = [0; 64 * 1024];
    loop {
        let count = file.read(&mut buffer)?;
        if count == 0 {
            break;
        }
        hasher.update(&buffer[..count]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Network check: the pinned Indra pack downloads, verifies and loads.
    /// `cargo test -p ps-ocr --all-features -- --ignored indra_pack_installs`
    #[test]
    #[ignore]
    fn indra_pack_installs() {
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join("indra");
        install_indra(&target).unwrap();
        #[cfg(feature = "onnx")]
        crate::onnx::recognize_indra(&target, image::DynamicImage::new_rgb8(64, 64)).unwrap();
    }

    #[test]
    fn refuses_bad_hash_and_preserves_existing_pack() {
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join("models");
        fs::create_dir_all(&target).unwrap();
        fs::write(target.join("keep"), b"old").unwrap();
        let assets = [Asset {
            name: "model.bin",
            sha256: "00",
            max_bytes: 8,
        }];
        let result = install_with(&target, &assets, |_, out| {
            out.write_all(b"new")?;
            Ok(())
        });
        assert!(result.is_err());
        assert_eq!(fs::read(target.join("keep")).unwrap(), b"old");
        assert!(!target.join("model.bin").exists());
    }

    #[test]
    fn installs_only_hash_verified_files() {
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join("models");
        let assets = [Asset {
            name: "model.bin",
            sha256: "11507a0e2f5e69d5dfa40a62a1bd7b6ee57e6bcd85c67c9b8431b36fff21c437",
            max_bytes: 8,
        }];
        install_with(&target, &assets, |_, out| {
            out.write_all(b"new")?;
            Ok(())
        })
        .unwrap();
        assert_eq!(fs::read(target.join("model.bin")).unwrap(), b"new");
    }

    #[test]
    fn crash_recovery_restores_orphaned_backup() {
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join("models");
        let backup = root.path().join(".models.999.backup");
        fs::create_dir_all(&backup).unwrap();
        fs::write(backup.join("restored.bin"), b"persisted").unwrap();

        recover_model_dir(&target).unwrap();
        assert!(target.exists());
        assert_eq!(fs::read(target.join("restored.bin")).unwrap(), b"persisted");
        assert!(!backup.exists());
    }

    #[test]
    fn accepts_only_https_and_known_hosts() {
        let safe = |url: &str| safe_url(&url.parse().unwrap());
        assert!(safe("https://github.com/file"));
        assert!(safe("https://release-assets.githubusercontent.com/file"));
        assert!(!safe("http://github.com/file"));
        assert!(!safe("https://example.com/file"));
        assert!(!safe("https://github.com@example.com/file"));
    }
}
