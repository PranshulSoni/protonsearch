//! What the user published, and the Store's inbox it waits in (plugin-store/inbox). Nobody signs
//! in: this Swoop makes a random key the first time it is needed, and the inbox knows by it which
//! plugins are whose. A reviewer's key also gets what waits for a review.
//! All of it is in <data>/account.json; the key in it is encrypted for this Windows user.

use std::collections::BTreeMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::plugins::Manifest;

const INBOX: &str = "https://ulbuomlcboqxsbavzcca.supabase.co/functions/v1/inbox";
/// Also in plugin-store/inbox/index.ts.
const MAX_SENT_BYTES: usize = 14 * 1024 * 1024;

static FILE: Mutex<()> = Mutex::new(());

/// What the user filled in for a plugin when they sent it, for next time, and what became of it.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Sent {
    pub name: String,
    pub description: String,
    pub category: String,
    pub version: String,
    /// Set when the user chose their own.
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub photo: Option<String>,
    /// "waiting", "live" or "refused"; empty when it never arrived.
    #[serde(default)]
    pub state: String,
    /// Why it was refused.
    #[serde(default)]
    pub reason: String,
}

/// A plugin that waits for this reviewer.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Waiting {
    pub id: String,
    pub plugin: String,
    pub version: String,
    pub name: String,
    pub created_at: String,
    /// Another Swoop published this plugin before.
    pub stranger: bool,
}

#[derive(Serialize, Deserialize, Default, Clone, PartialEq)]
#[serde(default)]
struct Saved {
    /// The key's hash, as the inbox knows this Swoop. Not a secret.
    id: String,
    secret: String,
    sent: BTreeMap<String, Sent>,
    reviewer: bool,
    waiting: Vec<Waiting>,
}

#[derive(Serialize)]
pub struct Account {
    id: String,
    sent: BTreeMap<String, Sent>,
    reviewer: bool,
    waiting: Vec<Waiting>,
}

fn path(data_dir: &Path) -> PathBuf {
    data_dir.join("account.json")
}

fn load(data_dir: &Path) -> Saved {
    std::fs::read_to_string(path(data_dir)).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

fn change(data_dir: &Path, edit: impl FnOnce(&mut Saved)) -> Result<(), String> {
    let _one = FILE.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut saved = load(data_dir);
    edit(&mut saved);
    std::fs::create_dir_all(data_dir).map_err(|e| e.to_string())?;
    std::fs::write(path(data_dir), serde_json::to_string_pretty(&saved).map_err(|e| e.to_string())?).map_err(|e| format!("Couldn't save your account: {e}"))
}

/// What this PC knows, without asking the inbox.
pub fn get(data_dir: &Path) -> Account {
    let Saved { id, sent, reviewer, waiting, .. } = load(data_dir);
    Account { id, sent, reviewer, waiting }
}

pub fn published(data_dir: &Path, plugin: &str) -> bool {
    load(data_dir).sent.get(plugin).is_some_and(|sent| !sent.state.is_empty())
}

/// Whether there can be news: a plugin of the user waits, or they review.
pub fn expects_news(data_dir: &Path) -> bool {
    let saved = load(data_dir);
    saved.reviewer || saved.sent.values().any(|sent| sent.state == "waiting")
}

pub fn note_sent(data_dir: &Path, id: &str, sent: Sent) -> Result<(), String> {
    change(data_dir, |saved| {
        saved.sent.insert(id.to_owned(), sent);
    })
}

/// Text encrypted by Windows, so only this user on this PC can read it.
fn sealed(bytes: &[u8], open: bool) -> Option<Vec<u8>> {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB};
    let input = CRYPT_INTEGER_BLOB { cbData: bytes.len() as u32, pbData: bytes.as_ptr() as *mut u8 };
    let mut output = CRYPT_INTEGER_BLOB::default();
    // SAFETY: `input` outlives the call, and Windows allocates `output`, freed below.
    unsafe {
        if open {
            CryptUnprotectData(&input, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut output).ok()?;
        } else {
            CryptProtectData(&input, windows::core::PCWSTR::null(), None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut output).ok()?;
        }
        let result = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        let _ = LocalFree(HLOCAL(output.pbData as *mut _));
        Some(result)
    }
}

/// This Swoop's key, made the first time.
fn key(data_dir: &Path) -> Result<String, String> {
    use windows::Win32::Security::Cryptography::{BCryptGenRandom, BCRYPT_USE_SYSTEM_PREFERRED_RNG};
    static MAKING: Mutex<()> = Mutex::new(());
    let _one = MAKING.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let kept = STANDARD.decode(load(data_dir).secret).ok().filter(|secret| !secret.is_empty());
    if let Some(key) = kept.and_then(|secret| String::from_utf8(sealed(&secret, true)?).ok()) {
        return Ok(key);
    }
    let failed = "Windows couldn't make a key for your plugins.";
    let mut bytes = [0u8; 32];
    // SAFETY: Windows fills the whole buffer.
    unsafe { BCryptGenRandom(None, &mut bytes, BCRYPT_USE_SYSTEM_PREFERRED_RNG) }.ok().map_err(|_| failed)?;
    let key: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
    let secret = STANDARD.encode(sealed(key.as_bytes(), false).ok_or(failed)?);
    change(data_dir, |saved| {
        saved.id = format!("{:x}", Sha256::digest(&key));
        saved.secret = secret;
    })?;
    Ok(key)
}

/// Where the inbox is; tests use their own.
pub struct Inbox {
    url: String,
    agent: ureq::Agent,
}

impl Default for Inbox {
    fn default() -> Self {
        Self::at(INBOX, true)
    }
}

impl Inbox {
    pub fn at(url: &str, https_only: bool) -> Self {
        // Long enough for the largest plugin on a slow connection.
        let agent = ureq::Agent::config_builder().https_only(https_only).http_status_as_error(false).timeout_connect(Some(Duration::from_secs(15))).timeout_global(Some(Duration::from_secs(300))).build().into();
        Self { url: url.into(), agent }
    }

    /// The answer's bytes, or in plain words why there is none. `id` names a waiting plugin.
    fn ask(&self, data_dir: &Path, id: Option<&str>, about: Option<&str>, body: Option<&[u8]>) -> Result<Vec<u8>, String> {
        let url = id.map_or_else(|| self.url.clone(), |id| format!("{}?id={id}", self.url));
        let key = key(data_dir)?;
        let answer = match body {
            Some(body) => self.agent.post(&url).header("X-Swoop-Key", &key).header("X-Swoop-Plugin", about.unwrap_or_default()).send(body),
            None => self.agent.get(&url).header("X-Swoop-Key", &key).call(),
        };
        let mut answer = answer.map_err(|_| "Couldn't reach the Plugin Store. Check your connection and try again.")?;
        let bytes = answer.body_mut().with_config().limit(MAX_SENT_BYTES as u64 + 1).read_to_vec().map_err(|_| "The Plugin Store's answer didn't arrive. Try again.")?;
        if answer.status().is_success() {
            return Ok(bytes);
        }
        let why = serde_json::from_slice::<Value>(&bytes).ok().and_then(|why| why["error"].as_str().map(str::to_owned));
        Err(why.unwrap_or_else(|| "The Plugin Store can't take plugins right now. Try again later.".into()))
    }

    /// Asks what became of the user's plugins, and for a reviewer what waits. True when something changed.
    pub fn check(&self, data_dir: &Path) -> Result<bool, String> {
        #[derive(Deserialize)]
        struct State {
            plugin: String,
            version: String,
            state: String,
            reason: String,
        }
        #[derive(Deserialize)]
        struct News {
            reviewer: bool,
            sent: Vec<State>,
            waiting: Vec<Waiting>,
        }
        let news: News = serde_json::from_slice(&self.ask(data_dir, None, None, None)?).map_err(|_| "The Plugin Store's answer can't be read. Try again later.")?;
        let before = load(data_dir);
        change(data_dir, |saved| {
            saved.reviewer = news.reviewer;
            saved.waiting = news.waiting;
            for (plugin, sent) in &mut saved.sent {
                // The newest comes first.
                if let Some(now) = news.sent.iter().find(|one| one.plugin == *plugin && one.version == sent.version) {
                    sent.state.clone_from(&now.state);
                    sent.reason.clone_from(&now.reason);
                }
            }
        })?;
        Ok(load(data_dir) != before)
    }

    /// Sends a checked plugin for review.
    pub fn send(&self, data_dir: &Path, manifest: &Manifest, package: &str) -> Result<(), String> {
        let mut zip = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        let packed = zip.write_all(package.as_bytes()).and_then(|()| zip.finish()).map_err(|e| e.to_string())?;
        if packed.len() > MAX_SENT_BYTES {
            return Err("The plugin is too large to send. Save it as a .swoop file and share that instead.".into());
        }
        let about = STANDARD.encode(json!({"plugin": manifest.id, "version": manifest.version, "name": manifest.name}).to_string());
        self.ask(data_dir, None, Some(&about), Some(&packed)).map(drop)
    }

    /// A waiting plugin's package, for a reviewer.
    #[cfg(any(test, feature = "developer"))]
    pub fn open(&self, data_dir: &Path, id: &str) -> Result<Vec<u8>, String> {
        self.ask(data_dir, Some(id), None, None)
    }

    /// The reviewer's answer: in the Store, or why not.
    #[cfg(any(test, feature = "developer"))]
    pub fn decide(&self, data_dir: &Path, id: &str, refused: Option<&str>) -> Result<(), String> {
        self.ask(data_dir, Some(id), None, Some(json!({"live": refused.is_none(), "reason": refused}).to_string().as_bytes()))?;
        change(data_dir, |saved| saved.waiting.retain(|one| one.id != id))
    }
}

/// A tiny server for tests: answers each request with the next of `answers`, and keeps what was asked.
#[cfg(test)]
pub fn stand_in(answers: Vec<(u16, Vec<u8>)>) -> (Inbox, std::sync::Arc<Mutex<Vec<(String, Vec<u8>)>>>) {
    use std::io::{BufRead, BufReader, Read};
    let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", server.local_addr().unwrap());
    let asked = std::sync::Arc::new(Mutex::new(Vec::new()));
    let log = asked.clone();
    std::thread::spawn(move || {
        for (status, answer) in answers {
            let (mut stream, _) = server.accept().unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let (mut head, mut size) = (String::new(), 0);
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                if let Some(length) = line.to_lowercase().strip_prefix("content-length:") {
                    size = length.trim().parse().unwrap();
                }
                if line.trim().is_empty() {
                    break;
                }
                head += &line;
            }
            let mut body = vec![0; size];
            reader.read_exact(&mut body).unwrap();
            log.lock().unwrap().push((head, body));
            write!(stream, "HTTP/1.1 {status} OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n", answer.len()).unwrap();
            stream.write_all(&answer).unwrap();
        }
    });
    (Inbox::at(&base, false), asked)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sends_a_plugin_and_hears_what_became_of_it() {
        let data = std::env::temp_dir().join(format!("ps-account-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&data);
        let news = |state: &str, waiting: Value| json!({"reviewer": waiting != json!([]), "sent": [{"plugin": "moon", "version": "1.0.0", "state": state, "reason": if state == "refused" { "Too bright." } else { "" }}], "waiting": waiting}).to_string().into_bytes();
        let one = json!([{"id": "7", "plugin": "sun", "version": "1.0.0", "name": "Sun", "created_at": "2026-12-30", "stranger": false}]);
        let (inbox, asked) = stand_in(vec![
            (429, br#"{"error": "Try again tomorrow."}"#.to_vec()),
            (201, b"{}".to_vec()),
            (200, news("waiting", json!([]))),
            (200, news("refused", one)),
            (200, b"{}".to_vec()),
        ]);
        let manifest: Manifest = serde_json::from_value(json!({"id": "moon", "name": "Möon", "version": "1.0.0", "apiVersion": 1})).unwrap();
        assert_eq!(inbox.send(&data, &manifest, "code").unwrap_err(), "Try again tomorrow.");
        inbox.send(&data, &manifest, "code").unwrap();
        note_sent(&data, "moon", Sent { version: "1.0.0".into(), state: "waiting".into(), ..Sent::default() }).unwrap();
        assert!(expects_news(&data) && !inbox.check(&data).unwrap(), "nothing new");
        assert!(inbox.check(&data).unwrap());
        let now = get(&data);
        assert_eq!((now.sent["moon"].state.as_str(), now.sent["moon"].reason.as_str(), now.waiting.len()), ("refused", "Too bright.", 1));
        inbox.decide(&data, "7", Some("No.")).unwrap();
        assert!(get(&data).waiting.is_empty());

        let asked = asked.lock().unwrap();
        let header = |at: usize, name: &str| asked[at].0.lines().find_map(|line| line.to_lowercase().starts_with(name).then(|| line[name.len()..].trim().to_owned())).unwrap();
        let key = header(0, "x-swoop-key:");
        assert!(key.len() == 64 && asked.iter().enumerate().all(|(at, _)| header(at, "x-swoop-key:") == key), "one key for good");
        assert!(String::from_utf8(STANDARD.decode(header(1, "x-swoop-plugin:")).unwrap()).unwrap().contains("Möon"));
        let mut text = String::new();
        std::io::Read::read_to_string(&mut flate2::read::GzDecoder::new(&asked[1].1[..]), &mut text).unwrap();
        assert_eq!(text, "code");
        assert!(asked[4].0.starts_with("POST /?id=7 ") && asked[4].1.starts_with(br#"{"live":false,"reason":"No."}"#), "{}", asked[4].0);
        let file = std::fs::read_to_string(path(&data)).unwrap();
        assert!(!file.contains(&key) && file.contains(&format!("{:x}", Sha256::digest(&key))), "the key is saved encrypted");
        std::fs::remove_dir_all(&data).unwrap();
    }

    #[test]
    fn reads_an_account_from_before_the_inbox() {
        let data = std::env::temp_dir().join(format!("ps-account-old-{}", std::process::id()));
        std::fs::create_dir_all(&data).unwrap();
        std::fs::write(path(&data), r#"{"person":null,"key":"","sent":{"moon":{"name":"Moon","description":"","category":"Fun","version":"1.0.0","url":""}}}"#).unwrap();
        assert_eq!(get(&data).sent["moon"].category, "Fun");
        assert!(!published(&data, "moon") && !expects_news(&data));
        std::fs::remove_dir_all(&data).unwrap();
    }
}
