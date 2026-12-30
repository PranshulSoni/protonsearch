//! A plugin's image: everything its program needs besides its own files, so it runs on any
//! Windows PC without installing anything: Python with its packages, or Node, and the programs,
//! models and other files its manifest names in `bundle`.
//!
//! On this PC an image is a folder in <data>/plugin-images, named by the hash of what is in it. It
//! never changes, so a program can keep running from it while its plugin is updated, and two
//! plugins can use the same one. A `.swoop` file is a plugin with its image in one zip:
//!   swoop.json   {"swoop": 1}, the format
//!   plugin/      manifest.json and the files it names
//!   image/       the image, when the plugin needs one

use std::collections::{BTreeMap, BTreeSet};
use std::fs::File;
use std::io::{Read, Seek, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;

use sha2::{Digest, Sha256};
use zip::write::SimpleFileOptions;

use crate::plugin_program;
use crate::plugins::{self, Manifest, PluginInfo};

const FORMAT: u64 = 1;
/// The official Python that runs from any folder.
const PYTHON: &str = "3.13.11";
const PYTHON_SHA256: &str = "1ec066fb61ba5e8c73e29e048cd07c26850f74585e3a116005135b31b8004890";
/// Unpacked. Enough for a program with an AI model; keeps a hostile file from filling the disk.
const MAX_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const MAX_ENTRIES: usize = 60_000;
/// Says what an image was made for.
const NEEDS: &str = "needs.txt";
/// Names in an image that `bundle` can't use.
pub const RESERVED: &[&str] = &["python", "node.exe", NEEDS];

fn images_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("plugin-images")
}

fn dir(data_dir: &Path, key: &str) -> Option<PathBuf> {
    (key.len() == 20 && key.bytes().all(|c| c.is_ascii_hexdigit())).then(|| images_dir(data_dir).join(key))
}

/// The folder with a plugin's image, when it has one.
pub fn folder(data_dir: &Path, manifest: &Manifest) -> Option<PathBuf> {
    dir(data_dir, &manifest.image).filter(|dir| dir.is_dir())
}

/// What the image of a plugin has to hold; empty when Windows has everything already.
fn needs(manifest: &Manifest, files: &BTreeMap<String, String>) -> String {
    let mut lines = Vec::new();
    match manifest.run.first().map(|name| name.to_ascii_lowercase()).as_deref() {
        Some("python") => {
            lines.push(format!("python {PYTHON}"));
            lines.extend(files.iter().filter(|(name, _)| name.ends_with(".py")).filter_map(|(_, code)| packages(code)).map(str::to_owned));
        }
        Some("node") => lines.push("node".into()),
        _ => {}
    }
    lines.extend(manifest.bundle.iter().map(|name| format!("file {name}")));
    lines.join("\n")
}

/// The list of packages at the top of a Python script (PEP 723).
fn packages(code: &str) -> Option<&str> {
    let from = code.find("# /// script")?;
    let length = code[from + 12..].find("# ///")?;
    let block = &code[from..from + 12 + length];
    block.contains("dependencies").then_some(block)
}

/// Whether an image has what the plugin needs now: an update can need something else.
pub fn fits(data_dir: &Path, key: &str, manifest: &Manifest, files: &BTreeMap<String, String>) -> bool {
    dir(data_dir, key).is_some_and(|dir| std::fs::read_to_string(dir.join(NEEDS)).is_ok_and(|made_for| made_for == needs(manifest, files)))
}

/// The image of a new plugin with only its own `bundle`, from the folder it was written in.
/// The language follows once the user turned it on (`convert`).
pub fn from_folder(data_dir: &Path, manifest: &Manifest, files: &BTreeMap<String, String>, folder: &Path) -> Result<String, String> {
    if manifest.bundle.is_empty() {
        return Ok(String::new());
    }
    // An update can leave out what didn't change.
    let old = plugins::package(data_dir, &manifest.id).ok().and_then(|(old, _)| self::folder(data_dir, &old));
    let new = stage(data_dir)?;
    let made = copy_bundle(manifest, &[Some(folder.to_owned()), old], &new).and_then(|()| keep(data_dir, &new, &needs(manifest, files)));
    let _ = std::fs::remove_dir_all(&new);
    made
}

fn copy_bundle(manifest: &Manifest, places: &[Option<PathBuf>], to: &Path) -> Result<(), String> {
    for name in &manifest.bundle {
        let from = places.iter().flatten().map(|place| place.join(name)).find(|path| path.exists());
        let from = from.ok_or_else(|| format!("{name} is missing. Put it next to manifest.json, and give the folder."))?;
        copy(&from, &to.join(name)).map_err(|e| format!("{name} couldn't be copied: {e}"))?;
    }
    Ok(())
}

fn stage(data_dir: &Path) -> Result<PathBuf, String> {
    static COUNT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let count = COUNT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let new = images_dir(data_dir).join(format!("new-{}-{count}", std::process::id()));
    let _ = std::fs::remove_dir_all(&new);
    std::fs::create_dir_all(&new).map_err(|e| e.to_string())?;
    Ok(new)
}

/// Links inside the folder are left out: they could lead anywhere on the PC.
fn copy(from: &Path, to: &Path) -> std::io::Result<()> {
    let kind = std::fs::symlink_metadata(from)?;
    if kind.is_dir() {
        std::fs::create_dir_all(to)?;
        for entry in std::fs::read_dir(from)? {
            let entry = entry?;
            copy(&entry.path(), &to.join(entry.file_name()))?;
        }
    } else if kind.is_file() {
        std::fs::copy(from, to)?;
    }
    Ok(())
}

/// Every file of a folder: its path with slashes, in order. What Python adds as it runs is not part of it.
fn walk(root: &Path) -> std::io::Result<Vec<(String, PathBuf)>> {
    fn into(dir: &Path, name: &str, all: &mut Vec<(String, PathBuf)>) -> std::io::Result<()> {
        for entry in std::fs::read_dir(dir)? {
            let entry = entry?;
            let file = entry.file_name().to_string_lossy().into_owned();
            let kind = entry.file_type()?;
            if kind.is_dir() && file != "__pycache__" {
                into(&entry.path(), &format!("{name}{file}/"), all)?;
            } else if kind.is_file() {
                all.push((format!("{name}{file}"), entry.path()));
            }
        }
        Ok(())
    }
    let mut all = Vec::new();
    into(root, "", &mut all)?;
    all.sort();
    Ok(all)
}

/// The name an image gets: a hash of every file in it and where it is.
fn hash(root: &Path) -> std::io::Result<String> {
    let mut whole = Sha256::new();
    for (name, path) in walk(root)? {
        let mut one = Sha256::new();
        std::io::copy(&mut File::open(path)?, &mut one)?;
        whole.update(name.as_bytes());
        whole.update([0]);
        whole.update(one.finalize());
    }
    Ok(format!("{:x}", whole.finalize())[..20].to_owned())
}

/// Turns a finished folder into an image.
fn keep(data_dir: &Path, new: &Path, needs: &str) -> Result<String, String> {
    let failed = |e: std::io::Error| format!("The plugin's files couldn't be saved: {e}");
    std::fs::write(new.join(NEEDS), needs).map_err(failed)?;
    let key = hash(new).map_err(failed)?;
    let target = dir(data_dir, &key).ok_or("The image has no name.")?;
    if !target.is_dir() {
        std::fs::rename(new, &target).map_err(failed)?;
    }
    Ok(key)
}

/// Whether the plugin runs from its image alone.
pub fn complete(data_dir: &Path, manifest: &Manifest, files: &BTreeMap<String, String>) -> bool {
    let has = |file: &str| folder(data_dir, manifest).is_some_and(|dir| dir.join(file).is_file());
    let needs = needs(manifest, files);
    needs.is_empty()
        || fits(data_dir, &manifest.image, manifest, files)
            && match needs.split([' ', '\n']).next() {
                Some("python") => has("python/python.exe"),
                Some("node") => has("node.exe"),
                _ => true,
            }
}

/// Makes the whole image of a plugin: its language with every package, and its bundle.
fn build(data_dir: &Path, manifest: &Manifest, files: &BTreeMap<String, String>) -> Result<String, String> {
    let needs = needs(manifest, files);
    if needs.is_empty() {
        return Ok(String::new());
    }
    let new = stage(data_dir)?;
    let made = (|| {
        if !manifest.bundle.is_empty() {
            copy_bundle(manifest, &[folder(data_dir, manifest)], &new)?;
        }
        if needs.starts_with("python") {
            python(data_dir, files, &new)?;
        } else if needs.starts_with("node") {
            // The guide allows no npm packages, so Node is one file.
            let node = plugin_program::node().ok_or("This plugin needs Node, which isn't on this PC.")?;
            std::fs::copy(node, new.join("node.exe")).map_err(|e| format!("Node couldn't be copied: {e}"))?;
        }
        keep(data_dir, &new, &needs)
    })();
    let _ = std::fs::remove_dir_all(&new);
    made
}

fn python(data_dir: &Path, files: &BTreeMap<String, String>, new: &Path) -> Result<(), String> {
    let home = new.join("python");
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(python_zip(data_dir)?)).map_err(|_| "Python's download is broken.")?;
    unpack(&mut archive, "", &home)?;
    // This file makes it ignore the script's own folder and its packages.
    let _ = std::fs::remove_file(home.join(format!("python{}._pth", PYTHON.rsplit_once('.').map_or(PYTHON, |(minor, _)| minor).replace('.', ""))));
    let lists: Vec<_> = files.iter().filter(|(name, code)| name.ends_with(".py") && packages(code).is_some()).collect();
    if lists.is_empty() {
        return Ok(());
    }
    // Packages with C++ in them need this, and a fresh Windows doesn't have it. Microsoft allows
    // shipping it with a program. ponytail: on an ARM PC these are the ARM ones; pack on a normal PC.
    let system = PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into())).join("System32");
    for file in ["msvcp140.dll", "msvcp140_1.dll", "msvcp140_2.dll"] {
        let _ = std::fs::copy(system.join(file), home.join(file));
    }
    let uv = plugin_program::uv().ok_or("This plugin needs Python, which isn't on this PC.")?;
    let scripts = new.join("scripts");
    std::fs::create_dir_all(&scripts).map_err(|e| e.to_string())?;
    let mut command = Command::new(uv);
    command.args(["pip", "install", "--quiet", "--no-config", "--only-binary", ":all:", "--python"]).arg(home.join("python.exe")).arg("--target").arg(home.join("Lib/site-packages"));
    for (name, code) in lists {
        std::fs::write(scripts.join(name), code).map_err(|e| e.to_string())?;
        command.arg("-r").arg(scripts.join(name));
    }
    plugin_program::no_window(&mut command);
    let output = command.stdin(Stdio::null()).output().map_err(|e| format!("Python's packages couldn't be installed: {e}"))?;
    let _ = std::fs::remove_dir_all(&scripts);
    if !output.status.success() {
        let why = String::from_utf8_lossy(&output.stderr);
        return Err(format!("Python's packages couldn't be installed. {}", why.trim().chars().take(600).collect::<String>()));
    }
    Ok(())
}

/// Python's official download, kept for the next plugin.
fn python_zip(data_dir: &Path) -> Result<Vec<u8>, String> {
    let file = data_dir.join("cache").join(format!("python-{PYTHON}.zip"));
    let good = |bytes: &[u8]| format!("{:x}", Sha256::digest(bytes)) == PYTHON_SHA256;
    if let Some(bytes) = std::fs::read(&file).ok().filter(|bytes| good(bytes)) {
        return Ok(bytes);
    }
    let agent: ureq::Agent = ureq::Agent::config_builder().https_only(true).timeout_global(Some(Duration::from_secs(300))).build().into();
    let url = format!("https://www.python.org/ftp/python/{PYTHON}/python-{PYTHON}-embed-amd64.zip");
    let bytes = agent
        .get(&url)
        .call()
        .and_then(|mut answer| answer.body_mut().with_config().limit(40 * 1024 * 1024).read_to_vec())
        .map_err(|_| "Python couldn't be downloaded from python.org. Check your connection and try again.")?;
    if !good(&bytes) {
        return Err("Python's download failed its integrity check.".into());
    }
    let _ = std::fs::create_dir_all(data_dir.join("cache")).and_then(|()| std::fs::write(&file, &bytes));
    Ok(bytes)
}

/// Unpacks the part of a zip under `from` into a new folder, and nothing outside it.
fn unpack<R: Read + Seek>(archive: &mut zip::ZipArchive<R>, from: &str, to: &Path) -> Result<(), String> {
    let broken = "The file is broken.";
    if archive.len() > MAX_ENTRIES {
        return Err("The file holds too many files.".into());
    }
    let mut left = MAX_BYTES;
    for at in 0..archive.len() {
        let mut entry = archive.by_index(at).map_err(|_| broken)?;
        let Some(path) = entry.enclosed_name() else { return Err(broken.into()) };
        let Ok(path) = path.strip_prefix(from) else { continue };
        if path.as_os_str().is_empty() || entry.is_dir() {
            continue;
        }
        // "a.txt:b" would write a hidden stream.
        if entry.name().contains(':') {
            return Err(broken.into());
        }
        let target = to.join(path);
        std::fs::create_dir_all(target.parent().ok_or(broken)?).map_err(|e| e.to_string())?;
        let mut file = File::create(&target).map_err(|e| format!("The files couldn't be saved: {e}"))?;
        // Counts what really comes out, whatever the zip says about its size.
        let size = std::io::copy(&mut (&mut entry).take(left + 1), &mut file).map_err(|_| broken)?;
        left = left.checked_sub(size).ok_or("The file is too large.")?;
    }
    Ok(())
}

/// Makes sure a plugin the user has can be packed, and has its image.
pub fn ready(data_dir: &Path, id: &str) -> Result<(Manifest, BTreeMap<String, String>), String> {
    let plugin = plugins::list(data_dir).into_iter().find(|plugin| plugin.manifest.id == id).ok_or("Unknown plugin.")?;
    if plugin.builtin {
        return Err(format!("{} is part of Swoop, so everyone has it already.", plugin.manifest.name));
    }
    let (mut manifest, files) = plugins::package(data_dir, id)?;
    if !complete(data_dir, &manifest, &files) {
        manifest.image = whole(data_dir, &plugin, &files)?;
        plugins::set_image(data_dir, &manifest)?;
    }
    Ok((manifest, files))
}

/// Saves a plugin the user has as one `.swoop` file that works on any Windows PC.
pub fn save(data_dir: &Path, id: &str, file: &Path) -> Result<u64, String> {
    let (manifest, files) = ready(data_dir, id)?;
    write(data_dir, &manifest, &files, file)
}

/// The files a plugin brings besides its code, as base64 by their path.
pub fn bundle(data_dir: &Path, manifest: &Manifest, limit: u64) -> Result<BTreeMap<String, String>, String> {
    use base64::Engine;
    if manifest.bundle.is_empty() {
        return Ok(BTreeMap::new());
    }
    let image = folder(data_dir, manifest).ok_or("The plugin's own files are missing. Install it again.")?;
    let mut left = limit;
    let own = |name: &str| manifest.bundle.iter().any(|one| name == one || name.strip_prefix(one.as_str()).is_some_and(|rest| rest.starts_with('/')));
    walk(&image)
        .map_err(|e| e.to_string())?
        .into_iter()
        .filter(|(name, _)| own(name))
        .map(|(name, path)| {
            let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
            left = left.checked_sub(bytes.len() as u64).ok_or(format!("Its extra files are too large to send for a review ({} MB at most). Save it as a .swoop file and share that instead.", limit / 1024 / 1024))?;
            Ok((name, base64::engine::general_purpose::STANDARD.encode(bytes)))
        })
        .collect()
}

/// The same for a folder with a plugin that isn't installed, without running it (`Swoop.exe --pack`).
pub fn save_folder(data_dir: &Path, from: &Path, file: &Path) -> Result<u64, String> {
    let (mut manifest, files) = plugins::read_folder(from)?;
    manifest.image = from_folder(data_dir, &manifest, &files, from)?;
    manifest.image = build(data_dir, &manifest, &files)?;
    // The Store's list holds the manifest as it is in the file.
    let about = serde_json::to_vec(&manifest).map_err(|e| e.to_string())?;
    std::fs::write(format!("{}.json", file.display()), about).map_err(|e| e.to_string())?;
    write(data_dir, &manifest, &files, file)
}

/// Builds an image and, when the user has the plugin on, sees that its program starts from it.
fn whole(data_dir: &Path, plugin: &PluginInfo, files: &BTreeMap<String, String>) -> Result<String, String> {
    // One at a time: the background and a click could make the same one twice.
    static WORK: Mutex<()> = Mutex::new(());
    let _work = WORK.lock().unwrap_or_else(|broken| broken.into_inner());
    let mut tried = plugin.clone();
    tried.manifest.image = build(data_dir, &plugin.manifest, files)?;
    if plugin.enabled && plugin.runnable {
        plugin_program::trial(data_dir, &tried)?;
    }
    Ok(tried.manifest.image)
}

fn write(data_dir: &Path, manifest: &Manifest, files: &BTreeMap<String, String>, file: &Path) -> Result<u64, String> {
    let half = file.with_extension("swoop.part");
    let result = (|| -> zip::result::ZipResult<()> {
        let mut zip = zip::ZipWriter::new(File::create(&half)?);
        // The same plugin makes the same file, whenever it is packed.
        let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated).last_modified_time(zip::DateTime::default());
        zip.start_file("swoop.json", options)?;
        zip.write_all(serde_json::json!({ "swoop": FORMAT }).to_string().as_bytes())?;
        zip.start_file("plugin/manifest.json", options)?;
        zip.write_all(&serde_json::to_vec_pretty(manifest).map_err(std::io::Error::from)?)?;
        for (name, body) in files {
            zip.start_file(format!("plugin/{name}"), options)?;
            zip.write_all(body.as_bytes())?;
        }
        if let Some(image) = folder(data_dir, manifest) {
            for (name, path) in walk(&image)? {
                zip.start_file(format!("image/{name}"), options)?;
                std::io::copy(&mut File::open(path)?, &mut zip)?;
            }
        }
        zip.finish()?.sync_all()?;
        Ok(())
    })();
    let done = result.map_err(|e| e.to_string()).and_then(|()| std::fs::rename(&half, file).map_err(|e| e.to_string()));
    if let Err(error) = done {
        let _ = std::fs::remove_file(&half);
        return Err(format!("The file couldn't be saved: {error}"));
    }
    std::fs::metadata(file).map(|meta| meta.len()).map_err(|e| e.to_string())
}

/// What a `.swoop` file holds, without installing anything.
pub fn read(file: &Path) -> Result<(Manifest, BTreeMap<String, String>), String> {
    let mut archive = archive(file)?;
    let format = text(&mut archive, "swoop.json").ok().and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok()).and_then(|about| about["swoop"].as_u64());
    match format {
        Some(FORMAT) => {}
        Some(_) => return Err("This file needs a newer version of Swoop.".into()),
        None => return Err("This isn't a Swoop plugin.".into()),
    }
    let manifest: Manifest = serde_json::from_str(&text(&mut archive, "plugin/manifest.json")?).map_err(|e| format!("The plugin can't be read: {e}"))?;
    plugins::validate_install(&manifest)?;
    let files = plugins::required_files(&manifest).map(|name| Ok((name.to_owned(), text(&mut archive, &format!("plugin/{name}"))?))).collect::<Result<_, String>>()?;
    Ok((manifest, files))
}

fn archive(file: &Path) -> Result<zip::ZipArchive<File>, String> {
    let file = File::open(file).map_err(|_| "The file can't be opened. Is it still there?")?;
    zip::ZipArchive::new(file).map_err(|_| "This isn't a Swoop plugin, or its download didn't finish.".into())
}

fn text(archive: &mut zip::ZipArchive<File>, name: &str) -> Result<String, String> {
    let entry = archive.by_name(name).map_err(|_| format!("The file has no {name}."))?;
    let mut text = String::new();
    entry.take(plugins::MAX_FILE_BYTES + 1).read_to_string(&mut text).map_err(|_| format!("{name} can't be read."))?;
    if text.len() as u64 > plugins::MAX_FILE_BYTES {
        return Err(format!("{name} is too large."));
    }
    Ok(text)
}

/// Installs a `.swoop` file. The user saw what it may do and said yes, so it is on at once.
pub fn install(data_dir: &Path, file: &Path, from_store: bool) -> Result<Vec<PluginInfo>, String> {
    let (manifest, files) = read(file)?;
    if !manifest.image.is_empty() && folder(data_dir, &manifest).is_none() {
        let target = dir(data_dir, &manifest.image).ok_or("The file is broken.")?;
        let new = stage(data_dir)?;
        let done = unpack(&mut archive(file)?, "image", &new).and_then(|()| {
            // Another plugin with this image will trust what is in it.
            if hash(&new).ok().as_deref() != Some(manifest.image.as_str()) {
                return Err("The file is broken: its contents don't match.".into());
            }
            std::fs::rename(&new, &target).map_err(|e| format!("The files couldn't be saved: {e}"))
        });
        let _ = std::fs::remove_dir_all(&new);
        done?;
    }
    if !complete(data_dir, &manifest, &files) {
        return Err("The file is incomplete: something the plugin needs isn't in it.".into());
    }
    plugins::install_approved(data_dir, &manifest, &files, from_store)
}

/// Gives every plugin that is on and has a program its image, so it runs here exactly as it will on
/// other PCs. True when one changed, and its program has to start again.
pub fn convert(data_dir: &Path) -> bool {
    /// Not tried again until the plugin changes or Swoop restarts.
    static FAILED: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());
    let mut changed = false;
    for plugin in plugins::list(data_dir) {
        if plugin.builtin || !plugin.enabled || !plugin.runnable || plugin.manifest.run.is_empty() {
            continue;
        }
        let Ok((mut manifest, files)) = plugins::package(data_dir, &plugin.manifest.id) else { continue };
        let this = format!("{} {}\n{}", manifest.id, manifest.version, needs(&manifest, &files));
        let failed = || FAILED.lock().unwrap_or_else(|broken| broken.into_inner());
        if complete(data_dir, &manifest, &files) || failed().contains(&this) {
            continue;
        }
        let result = whole(data_dir, &plugin, &files).and_then(|key| {
            manifest.image = key;
            plugins::set_image(data_dir, &manifest)
        });
        match result {
            Ok(()) => changed = true,
            Err(error) => {
                crate::plugin_log::write(data_dir, &manifest.id, &[], &format!("It isn't packed as a .swoop yet, so it uses what is on this PC. {error}"));
                failed().insert(this);
            }
        }
    }
    clean(data_dir);
    changed
}

/// Deletes images no plugin uses, nor a version the user can go back to. Not the ones of the last hour: another part of Swoop may be
/// about to use one.
fn clean(data_dir: &Path) {
    let used: BTreeSet<String> = plugins::list(data_dir).into_iter().map(|plugin| plugin.manifest.image).collect();
    for entry in std::fs::read_dir(images_dir(data_dir)).into_iter().flatten().flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let fresh = entry.metadata().and_then(|meta| meta.modified()).is_ok_and(|at| at.elapsed().is_ok_and(|age| age < Duration::from_secs(3600)));
        if used.contains(&name) || fresh || plugins::kept_version_uses(data_dir, &name) {
            continue;
        }
        // Fails as a whole while something in it still runs, instead of losing half of it.
        let old = images_dir(data_dir).join(format!("old-{name}"));
        if std::fs::rename(entry.path(), &old).is_ok() {
            let _ = std::fs::remove_dir_all(old);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::plugin_rules::ICON;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("swoop-image-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn manifest(more: &str) -> Manifest {
        serde_json::from_str(&format!(r#"{{"id":"packed","name":"Packed","version":"1.0.0","apiVersion":1,"card":"card.html","icon":"{ICON}","description":"Packed."{more}}}"#)).unwrap()
    }

    const POWERSHELL: &str = r#","run":["powershell","app.ps1"],"files":["app.ps1"],"bundle":["data.bin","extra"]"#;

    /// A plugin with a program and two things of its own, in a folder.
    fn folder_with_bundle(root: &Path) -> PathBuf {
        let from = root.join("work");
        std::fs::create_dir_all(from.join("extra/deep")).unwrap();
        std::fs::write(from.join("manifest.json"), serde_json::to_vec(&manifest(POWERSHELL)).unwrap()).unwrap();
        std::fs::write(from.join("card.html"), "<p id=\"x\">hi</p><script>swoop.onShow(() => {})</script>").unwrap();
        std::fs::write(from.join("app.ps1"), "Write-Output ('{\"show\":\"' + (Get-Item (Join-Path $env:SWOOP_FILES 'data.bin')).Length + '\"}'); [void][Console]::In.ReadLine(); Start-Sleep 30").unwrap();
        std::fs::write(from.join("data.bin"), [0u8, 255, 7, 13, 10]).unwrap();
        std::fs::write(from.join("extra/deep/note.txt"), "deep").unwrap();
        from
    }

    #[test]
    fn a_plugin_goes_into_one_file_and_works_from_it_on_another_pc() {
        let (here, there) = (temp("here"), temp("there"));
        let from = folder_with_bundle(&here);
        let file = here.join("packed.swoop");
        assert!(save_folder(&here, &from, &file).unwrap() > 200);
        let first = std::fs::read(&file).unwrap();
        save_folder(&here, &from, &file).unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), first, "the same plugin gives the same file");

        let list = install(&there, &file, false).unwrap();
        let plugin = list.iter().find(|p| p.manifest.id == "packed").unwrap();
        assert!(plugin.enabled, "the user already said yes to it");
        let image = folder(&there, &plugin.manifest).unwrap();
        assert_eq!(std::fs::read(image.join("data.bin")).unwrap(), [0u8, 255, 7, 13, 10]);
        assert_eq!(std::fs::read_to_string(image.join("extra/deep/note.txt")).unwrap(), "deep");
        plugin_program::trial(&there, plugin).unwrap();

        // Its author can change one of them and leave out the other.
        std::fs::remove_dir_all(from.join("extra")).unwrap();
        std::fs::write(from.join("data.bin"), "changed").unwrap();
        let (mut change, files) = plugins::read_folder(&from).unwrap();
        change.image = from_folder(&there, &change, &files, &from).unwrap();
        let changed = folder(&there, &change).unwrap();
        assert_eq!((std::fs::read(changed.join("data.bin")).unwrap(), std::fs::read(changed.join("extra/deep/note.txt")).unwrap()), (b"changed".to_vec(), b"deep".to_vec()));

        // An update without the folder keeps what it had; one that needs more has to bring it.
        let (mut next, files) = plugins::package(&there, "packed").unwrap();
        next.version = "1.1.0".into();
        next.image = String::new();
        plugins::install_files(&there, &next, &files, false).unwrap();
        assert_eq!(plugins::package(&there, "packed").unwrap().0.image, plugin.manifest.image);
        next.version = "1.2.0".into();
        next.bundle.push("more.bin".into());
        assert!(plugins::install_files(&there, &next, &files, false).unwrap_err().contains("more.bin"));
        // And saved again from there, it is a whole plugin too.
        assert!(save(&there, "packed", &there.join("again.swoop")).unwrap() > 200);
        for dir in [here, there] {
            let _ = std::fs::remove_dir_all(dir);
        }
    }

    #[test]
    fn a_bad_file_is_refused_and_leaves_nothing() {
        let data = temp("bad");
        let from = folder_with_bundle(&data);
        let (mut plugin, files) = plugins::read_folder(&from).unwrap();
        plugin.image = from_folder(&data, &plugin, &files, &from).unwrap();
        let there = temp("bad-there");
        let make = |entries: &[(&str, &[u8])]| {
            let file = there.join("bad.swoop");
            let mut zip = zip::ZipWriter::new(File::create(&file).unwrap());
            for (name, body) in entries {
                zip.start_file(*name, SimpleFileOptions::default()).unwrap();
                zip.write_all(body).unwrap();
            }
            zip.finish().unwrap();
            file
        };
        let about = serde_json::to_vec(&plugin).unwrap();
        let whole: Vec<(&str, &[u8])> = vec![("swoop.json", b"{\"swoop\":1}"), ("plugin/manifest.json", &about), ("plugin/card.html", files["card.html"].as_bytes()), ("plugin/app.ps1", files["app.ps1"].as_bytes())];
        for (extra, why) in [
            (vec![("image/data.bin", &b"other"[..])], "don't match"),
            (vec![("image/../../../escaped.txt", &b"x"[..])], "broken"),
            (vec![("image/data.bin:hidden", &b"x"[..])], "broken"),
        ] {
            let error = install(&there, &make(&[whole.clone(), extra].concat()), false).unwrap_err();
            assert!(error.contains(why), "{error}");
        }
        assert!(read(&make(&[("swoop.json", b"{\"swoop\":2}")])).unwrap_err().contains("newer"));
        assert!(read(&make(&[("hello.txt", b"hi")])).unwrap_err().contains("isn't a Swoop plugin"));
        std::fs::write(there.join("bad.swoop"), "not a zip").unwrap();
        assert!(read(&there.join("bad.swoop")).is_err());
        assert!(plugins::list(&there).iter().all(|p| p.builtin));
        assert_eq!(std::fs::read_dir(images_dir(&there)).unwrap().count(), 0, "nothing half unpacked");
        assert!(!there.parent().unwrap().join("escaped.txt").exists());
        for dir in [data, there] {
            let _ = std::fs::remove_dir_all(dir);
        }
    }

    #[test]
    fn what_a_plugin_needs_is_read_from_it() {
        let python = manifest(r#","run":["python","app.py"],"files":["app.py"]"#);
        let code = |list: &str| BTreeMap::from([("app.py".to_owned(), format!("{list}import sys\n"))]);
        let plain = needs(&python, &code(""));
        let with = needs(&python, &code("# /// script\n# dependencies = [\"mss\"]\n# ///\n"));
        assert_eq!(plain, format!("python {PYTHON}"));
        assert!(with.contains("mss") && !with.contains("import sys"), "{with}");
        assert_eq!(needs(&manifest(""), &BTreeMap::new()), "");
        assert_eq!(needs(&manifest(POWERSHELL), &BTreeMap::new()), "file data.bin\nfile extra");
    }

    /// Installs every .swoop file of a folder and starts its program:
    /// SWOOP_PACKED=C:/files cargo test live_files -- --nocapture. Without Python on the path, only the file can have it.
    #[test]
    fn live_files_work_after_installing() {
        let Some(files) = std::env::var_os("SWOOP_PACKED") else { return };
        let data = temp("files");
        let mut broken = Vec::new();
        for file in std::fs::read_dir(files).unwrap().flatten().map(|entry| entry.path()).filter(|path| path.extension().is_some_and(|end| end == "swoop")) {
            let (manifest, _) = read(&file).unwrap();
            let list = install(&data, &file, false).unwrap();
            let plugin = list.iter().find(|p| p.manifest.id == manifest.id).unwrap();
            assert!(plugin.enabled && plugin.runnable, "{:?}", plugin.issues);
            // Its data can be private, so only whether it came.
            let status = if manifest.run.is_empty() { "no program".to_owned() } else { plugin_program::status(&data, &manifest.id).unwrap()["test_run"].as_str().unwrap().chars().take(14).collect() };
            println!("{}: {status}", manifest.id);
            if !manifest.run.is_empty() && !status.starts_with("It ran and") {
                broken.push(manifest.id);
            }
        }
        let _ = std::fs::remove_dir_all(data);
        assert!(broken.is_empty(), "{broken:?}");
    }

    /// Downloads Python and a package: SWOOP_LIVE=1 cargo test live_python.
    #[test]
    fn live_python_runs_from_the_file_alone() {
        if std::env::var_os("SWOOP_LIVE").is_none() {
            return;
        }
        let (here, there) = (temp("live"), temp("live-there"));
        let from = here.join("work");
        std::fs::create_dir_all(&from).unwrap();
        std::fs::write(from.join("manifest.json"), serde_json::to_vec(&manifest(r#","run":["python","app.py"],"files":["app.py","helper.py"]"#)).unwrap()).unwrap();
        std::fs::write(from.join("card.html"), "<p>hi</p><script>swoop.onShow(() => {})</script>").unwrap();
        std::fs::write(from.join("helper.py"), "import mss, sqlite3, ssl\nname = mss.__name__\n").unwrap();
        std::fs::write(from.join("app.py"), "# /// script\n# dependencies = [\"mss\"]\n# ///\nimport json, sys, helper\nprint(json.dumps({\"show\": [helper.name, sys.executable]}), flush=True)\nsys.stdin.read()\n").unwrap();
        save_folder(&here, &from, &here.join("live.swoop")).unwrap();
        let list = install(&there, &here.join("live.swoop"), false).unwrap();
        plugin_program::trial(&there, list.iter().find(|p| p.manifest.id == "packed").unwrap()).unwrap();
        for dir in [here, there] {
            let _ = std::fs::remove_dir_all(dir);
        }
    }
}
