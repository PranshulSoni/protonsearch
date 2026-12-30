//! The Store owner's side: read a plugin that waits in the inbox, then put it in the Store or say
//! why not. The Store's files are on GitHub, and only someone who may push to the repository can
//! change them, so this uses the GitHub sign-in of the `gh` program on this PC.

use std::collections::BTreeMap;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};

use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::account::Inbox;
use crate::plugin_store::{self as store, Source};
use crate::plugins::{self, Manifest};
use crate::{image, plugin_program, plugin_rules};

const REPO: &str = "PranshulSoni/protonsearch";
/// Unpacked: the inbox takes 14 MB, and code packs well.
const MAX_BYTES: u64 = 64 * 1024 * 1024;

type Gh<'a> = &'a dyn Fn(&[&str]) -> Result<Vec<u8>, String>;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Review {
    manifest: Manifest,
    category: String,
    notes: String,
    /// Every text file it runs, by name.
    files: BTreeMap<String, String>,
    /// What it brings that can't be read: names and sizes.
    bundle: Vec<(String, usize)>,
    /// The rules it breaks.
    problems: Vec<String>,
    /// The version and author the Store has.
    listed: Option<(String, String)>,
    /// The version on this PC.
    installed: Option<String>,
}

/// What the reviewer read, kept so exactly that goes in the Store.
fn kept(data_dir: &Path, id: &str) -> Result<PathBuf, String> {
    let plain = id.len() == 36 && id.bytes().all(|c| c.is_ascii_hexdigit() || c == b'-');
    plain.then(|| data_dir.join("review").join(format!("{id}.json"))).ok_or_else(|| "No such plugin.".into())
}

/// Checks what someone sent. A plugin that breaks a design rule can still be read.
fn parse(text: &[u8]) -> Result<(Source, Vec<String>), String> {
    let source: Source = serde_json::from_slice(text).map_err(|_| "This plugin can't be read. Reject it, so its author can send it again.")?;
    plugins::validate_install(&source.manifest)?;
    store::store_problem(&source.manifest)?;
    if !store::CATEGORIES.contains(&source.category.as_str()) {
        return Err("It has no category.".into());
    }
    let named: Vec<&str> = plugins::required_files(&source.manifest).collect();
    if named.len() != source.files.len() || !named.iter().all(|name| source.files.contains_key(*name)) {
        return Err("Its files aren't the ones its manifest names.".into());
    }
    let inside = |name: &String| !name.contains(':') && Path::new(name).components().all(|part| matches!(part, Component::Normal(_)));
    let brought = |name: &String| source.manifest.bundle.iter().any(|one| name == one || name.strip_prefix(one.as_str()).is_some_and(|rest| rest.starts_with('/')));
    if !source.files.keys().chain(source.bundle.keys()).all(inside) || !source.bundle.keys().all(brought) {
        return Err("It has a file with a name that isn't allowed.".into());
    }
    let mut problems: Vec<String> = plugin_rules::content_problems(&source.manifest, &source.files).into_iter().map(str::to_owned).collect();
    problems.dedup();
    Ok((source, problems))
}

pub fn open(data_dir: &Path, inbox: &Inbox, id: &str) -> Result<Review, String> {
    let file = kept(data_dir, id)?;
    let mut text = Vec::new();
    flate2::read::GzDecoder::new(&inbox.open(data_dir, id)?[..]).take(MAX_BYTES + 1).read_to_end(&mut text).map_err(|_| "This plugin didn't arrive whole. Try again.")?;
    if text.len() as u64 > MAX_BYTES {
        return Err("This plugin is too large.".into());
    }
    let (source, problems) = parse(&text)?;
    let listed = store::listed(&source.manifest.id)?;
    std::fs::create_dir_all(file.parent().ok_or("No folder.")?).and_then(|()| std::fs::write(&file, &text)).map_err(|e| format!("The plugin couldn't be saved: {e}"))?;
    let bundle = source.bundle.iter().map(|(name, body)| (name.clone(), body.len() / 4 * 3)).collect();
    let installed = plugins::list(data_dir).into_iter().find(|one| one.manifest.id == source.manifest.id).map(|one| one.manifest.version);
    Ok(Review { installed, manifest: source.manifest, category: source.category, notes: source.notes, files: source.files, bundle, problems, listed })
}

pub fn refuse(data_dir: &Path, inbox: &Inbox, id: &str, reason: &str) -> Result<(), String> {
    let file = kept(data_dir, id)?;
    inbox.decide(data_dir, id, Some(reason.trim()))?;
    let _ = std::fs::remove_file(file);
    Ok(())
}

/// What was read, as a plugin's folder that `then` gets and that is gone after it.
pub fn unpacked<T>(data_dir: &Path, id: &str, then: impl FnOnce(&Path) -> Result<T, String>) -> Result<T, String> {
    let (source, _) = parse(&std::fs::read(kept(data_dir, id)?).map_err(|_| "Open the plugin first.")?)?;
    let work = data_dir.join("review").join(id);
    let _ = std::fs::remove_dir_all(&work);
    let done = write_out(&source, &work).and_then(|()| then(&work));
    let _ = std::fs::remove_dir_all(&work);
    done
}

fn write_out(source: &Source, folder: &Path) -> Result<(), String> {
    let write = |name: &str, body: &[u8]| {
        let path = folder.join(name);
        path.parent().map_or(Ok(()), std::fs::create_dir_all).and_then(|()| std::fs::write(path, body)).map_err(|e| format!("The plugin couldn't be saved: {e}"))
    };
    for (name, body) in &source.bundle {
        write(name, &STANDARD.decode(body).map_err(|_| "One of its files is broken.")?)?;
    }
    for (name, body) in &source.files {
        write(name, body.as_bytes())?;
    }
    write("manifest.json", &serde_json::to_vec(&source.manifest).map_err(|e| e.to_string())?)
}

/// Packs what was read, puts it in the Store and tells its author. `progress` gets "pack" and "upload".
pub fn approve(data_dir: &Path, inbox: &Inbox, id: &str, progress: &dyn Fn(&str)) -> Result<(), String> {
    let file = kept(data_dir, id)?;
    let (source, _) = parse(&std::fs::read(&file).map_err(|_| "Open the plugin first.")?)?;
    let work = data_dir.join("review").join(id);
    let _ = std::fs::remove_dir_all(&work);
    let done = put(data_dir, &source, &work, &gh, progress);
    let _ = std::fs::remove_dir_all(&work);
    done?;
    inbox.decide(data_dir, id, None).map_err(|why| format!("It's in the Store, but its author wasn't told: {why}"))?;
    let _ = std::fs::remove_file(file);
    Ok(())
}

fn put(data_dir: &Path, source: &Source, work: &Path, gh: Gh, progress: &dyn Fn(&str)) -> Result<(), String> {
    let failed = |e: std::io::Error| format!("The plugin couldn't be packed: {e}");
    let folder = work.join("plugin");
    // Before the slow part: whether this PC may change the Store at all, and has the version already.
    let (catalog, catalog_sha) = catalog(gh)?;
    store::with(&catalog, source, source.manifest.clone(), "0".repeat(64), 0)?;

    progress("pack");
    write_out(source, &folder)?;
    let name = format!("{}-{}.swoop", source.manifest.id, source.manifest.version);
    let packed = work.join(&name);
    let size = image::save_folder(data_dir, &folder, &packed)?;
    // As packed: it names its image now.
    let manifest = image::read(&packed)?.0;
    let mut hash = Sha256::new();
    std::fs::File::open(&packed).and_then(|mut file| std::io::copy(&mut file, &mut hash)).map_err(failed)?;
    let catalog = store::with(&catalog, source, manifest, format!("{:x}", hash.finalize()), size)?;

    progress("upload");
    let what = format!("{} {}", source.manifest.name, source.manifest.version);
    // The file first: the catalog must never name one that isn't there.
    if size > store::MAX_PACKAGE_BYTES {
        if gh(&["release", "view", "plugins", "--repo", REPO]).is_err() {
            // A pre-release, so the app's updater never sees it.
            gh(&["release", "create", "plugins", "--repo", REPO, "--target", "main", "--prerelease", "--title", "Plugin files", "--notes", "Files of the Plugin Store that are too large for the repository. Install them from Swoop."])?;
        }
        gh(&["release", "upload", "plugins", &packed.to_string_lossy(), "--clobber", "--repo", REPO])?;
    } else {
        let path = format!("plugin-store/packages/{name}");
        commit(gh, work, &path, &std::fs::read(&packed).map_err(failed)?, sha(gh, "plugin-store/packages", &name)?, &format!("Add the file of {what}"))?;
    }
    commit(gh, work, &format!("plugin-store/{}", store::CATALOG), &catalog, catalog_sha, &format!("Add {what} to the Plugin Store"))
}

/// Takes a plugin out of the Store's list. Its files stay, so nobody's download breaks halfway.
pub fn remove(data_dir: &Path, id: &str) -> Result<(), String> {
    let (text, sha) = catalog(&gh)?;
    let (text, name) = store::without(&text, id)?;
    let work = data_dir.join("review");
    std::fs::create_dir_all(&work).map_err(|e| e.to_string())?;
    commit(&gh, &work, &format!("plugin-store/{}", store::CATALOG), &text, sha, &format!("Take {name} out of the Plugin Store"))
}

/// The Store's catalog as it is now, and the hash that says so. Not there yet: it starts as the one
/// for Swoop 2.0.
fn catalog(gh: Gh) -> Result<(Vec<u8>, Option<String>), String> {
    let sha = sha(gh, "plugin-store", store::CATALOG)?;
    let name = if sha.is_some() { store::CATALOG } else { "registry.json" };
    let text = gh(&["api", "-H", "Accept: application/vnd.github.raw+json", &format!("repos/{REPO}/contents/plugin-store/{name}?ref=main")])?;
    Ok((text, sha))
}

/// The hash GitHub knows a file by; None when it isn't there.
fn sha(gh: Gh, folder: &str, name: &str) -> Result<Option<String>, String> {
    let list: serde_json::Value = serde_json::from_slice(&gh(&["api", &format!("repos/{REPO}/contents/{folder}?ref=main")])?).map_err(|_| "GitHub's answer can't be read.")?;
    let files = list.as_array().ok_or("GitHub's answer can't be read.")?;
    Ok(files.iter().find(|file| file["name"] == name).and_then(|file| file["sha"].as_str()).map(str::to_owned))
}

/// Saves one file on main. GitHub refuses when it isn't `sha` any more, so nobody's change is lost.
fn commit(gh: Gh, work: &Path, path: &str, body: &[u8], sha: Option<String>, message: &str) -> Result<(), String> {
    let mut ask = serde_json::json!({"message": message, "content": STANDARD.encode(body), "branch": "main"});
    if let Some(sha) = sha {
        ask["sha"] = sha.into();
    }
    let input = work.join("ask.json");
    std::fs::write(&input, ask.to_string()).map_err(|e| e.to_string())?;
    let done = gh(&["api", "--method", "PUT", &format!("repos/{REPO}/contents/{path}"), "--input", &input.to_string_lossy()]).map(drop);
    let _ = std::fs::remove_file(input);
    done
}

fn gh(args: &[&str]) -> Result<Vec<u8>, String> {
    let program = plugin_program::find("gh.exe", &[("ProgramFiles", "GitHub CLI")]).ok_or("Putting a plugin in the Store needs the GitHub CLI. Install it, run gh auth login, then try again.")?;
    let mut command = Command::new(program);
    command.args(args).env("GH_PROMPT_DISABLED", "1").stdin(Stdio::null());
    plugin_program::no_window(&mut command);
    let output = command.output().map_err(|e| format!("GitHub couldn't be reached: {e}"))?;
    if output.status.success() {
        return Ok(output.stdout);
    }
    let why = String::from_utf8_lossy(&output.stderr);
    Err(format!("GitHub didn't take it: {}", why.trim().chars().take(300).collect::<String>()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::account::stand_in;
    use std::cell::RefCell;

    const ID: &str = "c487dc94-257e-4368-84f8-710da0c78526";

    fn sent() -> serde_json::Value {
        serde_json::json!({
            "manifest": {"id": "test-moon", "name": "Test Moon", "version": "1.0.0", "apiVersion": 1, "card": "card.html", "description": "Shows tonight's moon."},
            "files": {"card.html": "<p>Full moon</p>"}, "category": "Fun", "notes": "First."
        })
    }

    #[test]
    fn what_was_read_goes_in_the_store_file_first() {
        let data = std::env::temp_dir().join(format!("ps-review-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&data);
        let (source, problems) = parse(sent().to_string().as_bytes()).unwrap();
        assert!(problems.is_empty(), "{problems:?}");
        let mut framed = sent();
        framed["files"]["card.html"] = "<iframe>".into();
        assert!(!parse(framed.to_string().as_bytes()).unwrap().1.is_empty(), "the reviewer hears what it breaks");
        let asked = RefCell::new(Vec::new());
        let gh = |args: &[&str]| {
            asked.borrow_mut().push(args.iter().map(|arg| if arg.ends_with("ask.json") { std::fs::read_to_string(arg).unwrap() } else { arg.to_string() }).collect::<Vec<_>>());
            Ok(match args.iter().find(|arg| arg.starts_with("repos/")).unwrap() {
                path if path.contains("registry.json") => br#"{"schema_version": 1, "plugins": []}"#.to_vec(),
                _ => br#"[{"name": "registry.json", "sha": "old"}]"#.to_vec(),
            })
        };
        let steps = RefCell::new(Vec::new());
        put(&data, &source, &data.join("work"), &gh, &|step| steps.borrow_mut().push(step.to_owned())).unwrap();
        assert_eq!(*steps.borrow(), ["pack", "upload"]);
        let asked = asked.borrow();
        let puts: Vec<_> = asked.iter().filter(|args| args.contains(&"PUT".to_owned())).collect();
        assert!(puts[0][3].ends_with("contents/plugin-store/packages/test-moon-1.0.0.swoop") && puts[1][3].ends_with("contents/plugin-store/catalog.json"), "{puts:?}");
        let body = |at: usize| STANDARD.decode(serde_json::from_str::<serde_json::Value>(&puts[at][5]).unwrap()["content"].as_str().unwrap()).unwrap();
        // The catalog names exactly the file that was uploaded.
        let catalog: serde_json::Value = serde_json::from_slice(&body(1)).unwrap();
        assert_eq!(catalog["plugins"][0]["sha256"], format!("{:x}", Sha256::digest(body(0))));
        assert_eq!(catalog["plugins"][0]["size"], body(0).len());
        std::fs::remove_dir_all(&data).unwrap();
    }

    #[test]
    fn a_plugin_that_hides_something_is_not_opened() {
        let with = |path: &str, value: serde_json::Value| {
            let mut sent = sent();
            *sent.pointer_mut(path).unwrap() = value;
            parse(sent.to_string().as_bytes()).map(drop)
        };
        assert!(with("/files", serde_json::json!({"card.html": "", "extra.py": "import os"})).is_err());
        assert!(with("/files", serde_json::json!({})).is_err());
        assert!(with("/category", "Moons".into()).is_err());
        let mut brings = sent();
        brings["bundle"] = serde_json::json!({"tool.exe": "AAAA"});
        assert!(parse(brings.to_string().as_bytes()).is_err(), "not named in the manifest");
        brings["manifest"]["bundle"] = serde_json::json!(["../../x"]);
        brings["bundle"] = serde_json::json!({"../../x": "AAAA"});
        assert!(parse(brings.to_string().as_bytes()).is_err());
        assert!(kept(Path::new("C:/data"), "../../../../../../../../../../../account").is_err());
    }

    #[test]
    fn refusing_tells_the_author_why() {
        let data = std::env::temp_dir().join(format!("ps-refuse-{}", std::process::id()));
        let (inbox, asked) = stand_in(vec![(200, b"{}".to_vec())]);
        refuse(&data, &inbox, ID, " Too bright. ").unwrap();
        assert!(String::from_utf8_lossy(&asked.lock().unwrap()[0].1).contains("Too bright."));
        std::fs::remove_dir_all(&data).unwrap();
    }

    /// Reads the real Store through gh, and changes nothing: cargo test -p swoop live_review -- --ignored
    #[test]
    #[ignore]
    fn live_review_reads_the_store() {
        let (text, _) = catalog(&gh).unwrap();
        assert!(String::from_utf8(text).unwrap().contains("color-converter"));
        // The right question with a wrong hash: GitHub has to refuse for that reason alone.
        let work = std::env::temp_dir().join(format!("ps-review-live-{}", std::process::id()));
        std::fs::create_dir_all(&work).unwrap();
        let why = commit(&gh, &work, "plugin-store/registry.json", b"{}", Some("0".repeat(40)), "Never saved").unwrap_err();
        std::fs::remove_dir_all(&work).unwrap();
        assert!(why.contains("does not match") || why.contains("409"), "{why}");

        // Accepting one with Python, over 5 MB: everything real but the writes, which are only noted.
        let mut large = sent();
        large["manifest"]["run"] = serde_json::json!(["python", "app.py"]);
        large["manifest"]["files"] = serde_json::json!(["app.py"]);
        large["files"]["app.py"] = "print('{}')".into();
        let (source, _) = parse(large.to_string().as_bytes()).unwrap();
        let wrote = RefCell::new(Vec::new());
        let reads = |args: &[&str]| {
            if args.contains(&"PUT") || args[1] == "create" || args[1] == "upload" {
                wrote.borrow_mut().push(args[..4].join(" "));
                return Ok(Vec::new());
            }
            gh(args)
        };
        put(&work, &source, &work.join("work"), &reads, &|_| ()).unwrap();
        std::fs::remove_dir_all(&work).unwrap();
        let wrote = wrote.borrow();
        assert!(wrote.iter().any(|one| one.contains("test-moon-1.0.0.swoop")) && wrote.last().unwrap().ends_with("catalog.json"), "{wrote:?}");
    }
}
