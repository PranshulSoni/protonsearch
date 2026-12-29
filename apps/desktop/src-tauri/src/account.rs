//! The user's GitHub account, which plugins are published with, and what they published. Swoop
//! has no server of its own: signing in is GitHub's device sign-in (a code typed on github.com),
//! and what a plugin is sent for review with is an issue in Swoop's repository.
//! All of it is in <data>/account.json; GitHub's key in it is encrypted for this Windows user.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// Swoop's GitHub App: public, not a secret. It may only open issues in Swoop's repository and
/// make gists. Empty: no signing in, and publishing goes through the GitHub page.
/// See "Signing in" in plugin-store/README.md.
const CLIENT_ID: &str = "";
const REPO: &str = "PranshulSoni/protonsearch";

static FILE: Mutex<()> = Mutex::new(());

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Person {
    pub login: String,
    pub name: String,
    /// data:image/...
    pub picture: String,
}

/// What the user filled in for a plugin when they sent it, for next time.
#[derive(Serialize, Deserialize, Clone, Debug)]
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
    /// The review on GitHub; empty when the user sent it on the page themselves.
    #[serde(default)]
    pub url: String,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
struct Saved {
    person: Option<Person>,
    key: String,
    sent: BTreeMap<String, Sent>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    person: Option<Person>,
    can_sign_in: bool,
    sent: BTreeMap<String, Sent>,
}

/// A sign-in waiting for the user to type `code` at `url`.
#[derive(Serialize, Clone, Debug)]
pub struct Code {
    pub code: String,
    pub url: String,
    #[serde(skip)]
    device: String,
    #[serde(skip)]
    every: u64,
    #[serde(skip)]
    until: Instant,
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

pub fn get(data_dir: &Path) -> Account {
    let saved = load(data_dir);
    Account { person: saved.person, can_sign_in: !CLIENT_ID.is_empty(), sent: saved.sent }
}

pub fn sign_out(data_dir: &Path) -> Result<Account, String> {
    change(data_dir, |saved| {
        saved.person = None;
        saved.key.clear();
    })?;
    Ok(get(data_dir))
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

fn key(data_dir: &Path) -> Option<String> {
    let sealed_key = STANDARD.decode(load(data_dir).key).ok().filter(|key| !key.is_empty())?;
    String::from_utf8(sealed(&sealed_key, true)?).ok()
}

/// Where GitHub is; tests use their own.
pub struct GitHub {
    web: String,
    api: String,
    client: String,
    agent: ureq::Agent,
}

impl Default for GitHub {
    fn default() -> Self {
        Self::at("https://github.com", "https://api.github.com", CLIENT_ID, true)
    }
}

impl GitHub {
    fn at(web: &str, api: &str, client: &str, https_only: bool) -> Self {
        let agent = ureq::Agent::config_builder().https_only(https_only).http_status_as_error(false).timeout_global(Some(Duration::from_secs(60))).build().into();
        Self { web: web.into(), api: api.into(), client: client.into(), agent }
    }

    /// The answer, and its status.
    fn send(&self, url: &str, key: Option<&str>, body: Option<&Value>) -> Result<(u16, Value), String> {
        let offline = |_| "Couldn't connect to GitHub. Check your connection and try again.".to_owned();
        let key = key.map(|key| format!("Bearer {key}")).unwrap_or_default();
        let mut response = match body {
            Some(body) => {
                let request = self.agent.post(url).header("Accept", "application/json").header("User-Agent", "Swoop");
                (if key.is_empty() { request } else { request.header("Authorization", &key) }).send_json(body).map_err(offline)?
            }
            None => {
                let request = self.agent.get(url).header("Accept", "application/json").header("User-Agent", "Swoop");
                (if key.is_empty() { request } else { request.header("Authorization", &key) }).call().map_err(offline)?
            }
        };
        let status = response.status().as_u16();
        Ok((status, response.body_mut().read_json().unwrap_or(Value::Null)))
    }

    /// Asks GitHub for a code for the user to type.
    pub fn code(&self) -> Result<Code, String> {
        if self.client.is_empty() {
            return Err("Signing in isn't ready yet in this version of Swoop.".into());
        }
        let (_, answer) = self.send(&format!("{}/login/device/code", self.web), None, Some(&json!({"client_id": self.client})))?;
        let text = |name: &str| answer[name].as_str().map(str::to_owned).ok_or("GitHub didn't start the sign-in. Try again.");
        Ok(Code {
            code: text("user_code")?,
            // Opened in the browser, so only ever GitHub's own page.
            url: format!("{}/login/device", self.web),
            device: text("device_code")?,
            every: answer["interval"].as_u64().unwrap_or(5),
            until: Instant::now() + Duration::from_secs(answer["expires_in"].as_u64().unwrap_or(900)),
        })
    }

    /// Waits until the user typed the code, then keeps who they are. `stop` says they gave up.
    pub fn wait(&self, data_dir: &Path, code: &Code, stop: &dyn Fn() -> bool) -> Result<Account, String> {
        let mut every = code.every;
        let ask = json!({"client_id": self.client, "device_code": code.device, "grant_type": "urn:ietf:params:oauth:grant-type:device_code"});
        loop {
            let next = Instant::now() + Duration::from_secs(every);
            while Instant::now() < next {
                if stop() {
                    return Err("Cancelled.".into());
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            if Instant::now() > code.until {
                return Err("The code expired. Try again.".into());
            }
            // A moment without internet doesn't end the sign-in.
            let Ok((_, answer)) = self.send(&format!("{}/login/oauth/access_token", self.web), None, Some(&ask)) else { continue };
            if let Some(key) = answer["access_token"].as_str() {
                self.keep(data_dir, key)?;
                return Ok(get(data_dir));
            }
            match answer["error"].as_str() {
                Some("authorization_pending") => {}
                Some("slow_down") => every = answer["interval"].as_u64().unwrap_or(every + 5),
                Some("access_denied") => return Err("You said no on GitHub.".into()),
                _ => return Err("GitHub didn't finish the sign-in. Try again.".into()),
            }
        }
    }

    fn keep(&self, data_dir: &Path, key: &str) -> Result<(), String> {
        let (status, who) = self.send(&format!("{}/user", self.api), Some(key), None)?;
        let login = who["login"].as_str().filter(|_| status == 200).ok_or("GitHub didn't say who you are. Try again.")?.to_owned();
        let name = who["name"].as_str().filter(|name| !name.trim().is_empty()).unwrap_or(&login).to_owned();
        let picture = who["avatar_url"].as_str().and_then(|url| self.picture(url)).unwrap_or_default();
        let sealed_key = STANDARD.encode(sealed(key.as_bytes(), false).ok_or("Windows couldn't protect your sign-in.")?);
        change(data_dir, |saved| {
            saved.person = Some(Person { login, name, picture });
            saved.key = sealed_key;
        })
    }

    fn picture(&self, url: &str) -> Option<String> {
        let mut response = self.agent.get(url).call().ok().filter(|response| response.status().is_success())?;
        let kind = response.headers().get("content-type")?.to_str().ok()?.to_owned();
        let bytes = response.body_mut().with_config().limit(1024 * 1024).read_to_vec().ok()?;
        kind.starts_with("image/").then(|| format!("data:{kind};base64,{}", STANDARD.encode(bytes)))
    }

    /// Sends a package for review and gives the review's address. None: not signed in, or GitHub
    /// doesn't let Swoop do it, so the user does it on the page.
    pub fn submit(&self, data_dir: &Path, file: &str, package: &str, title: &str, about: &str) -> Result<Option<String>, String> {
        let Some(key) = key(data_dir) else { return Ok(None) };
        let (status, gist) = self.send(&format!("{}/gists", self.api), Some(&key), Some(&json!({"description": title, "public": false, "files": {file: {"content": package}}})))?;
        if status == 401 {
            sign_out(data_dir)?;
            return Err("GitHub signed you out. Sign in again, then try once more.".into());
        }
        let Some(raw) = gist["files"][file]["raw_url"].as_str().filter(|_| status == 201) else { return Ok(None) };
        let body = format!("{about}\n\nPackage: [{file}]({raw})\n");
        let (status, issue) = self.send(&format!("{}/repos/{REPO}/issues", self.api), Some(&key), Some(&json!({"title": title, "body": body})))?;
        Ok(issue["html_url"].as_str().filter(|_| status == 201).map(str::to_owned))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::sync::Arc;

    /// A tiny GitHub: answers each request with the next of `answers`, and keeps what was asked.
    fn github(answers: Vec<(u16, Value)>) -> (GitHub, Arc<Mutex<Vec<String>>>) {
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", server.local_addr().unwrap());
        let asked = Arc::new(Mutex::new(Vec::new()));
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
                log.lock().unwrap().push(head + &String::from_utf8_lossy(&body));
                let answer = answer.to_string();
                write!(stream, "HTTP/1.1 {status} OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{answer}", answer.len()).unwrap();
            }
        });
        (GitHub::at(&base, &base, "swoop-app", false), asked)
    }

    #[test]
    fn signs_in_sends_a_plugin_and_signs_out() {
        let data = std::env::temp_dir().join(format!("ps-account-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&data);
        let (hub, asked) = github(vec![
            (200, json!({"device_code": "d1", "user_code": "WDJB-MJHT", "interval": 0, "expires_in": 900})),
            (200, json!({"error": "authorization_pending"})),
            (200, json!({"access_token": "key-of-alex"})),
            (200, json!({"login": "alex", "name": "Alex"})),
            (201, json!({"files": {"moon-1.0.0.psplugin.json": {"raw_url": "https://gist.example/raw"}}})),
            (201, json!({"html_url": "https://github.com/x/issues/7"})),
            (201, json!({"files": {"m.json": {"raw_url": "https://gist.example/raw"}}})),
            (403, json!({"message": "Resource not accessible by integration"})),
            (401, json!({"message": "Bad credentials"})),
        ]);
        let send = |file: &str| hub.submit(&data, file, "{}", "Plugin: Moon 1.0.0", "The moon.");
        assert_eq!(send("m.json"), Ok(None), "not signed in: nothing is sent");

        let code = hub.code().unwrap();
        assert_eq!(code.code, "WDJB-MJHT");
        let account = hub.wait(&data, &code, &|| false).unwrap();
        assert_eq!(account.person, Some(Person { login: "alex".into(), name: "Alex".into(), picture: String::new() }));
        assert!(!std::fs::read_to_string(path(&data)).unwrap().contains("key-of-alex"), "the key is saved encrypted");

        assert_eq!(send("moon-1.0.0.psplugin.json").unwrap().as_deref(), Some("https://github.com/x/issues/7"));
        let last = asked.lock().unwrap().last().unwrap().clone();
        assert!(last.starts_with("POST /repos/PranshulSoni/protonsearch/issues") && last.contains("Bearer key-of-alex") && last.contains("https://gist.example/raw"), "{last}");
        assert_eq!(send("m.json"), Ok(None), "GitHub refuses the issue: the user does it on the page");
        assert!(send("m.json").is_err());
        assert!(get(&data).person.is_none(), "signed out once GitHub no longer takes the key");
        std::fs::remove_dir_all(&data).unwrap();
    }

    #[test]
    fn a_sign_in_can_be_cancelled_or_refused() {
        let data = std::env::temp_dir().join("ps-account-none");
        let code = |every| Code { code: String::new(), url: String::new(), device: String::new(), every, until: Instant::now() + Duration::from_secs(60) };
        assert_eq!(github(vec![]).0.wait(&data, &code(60), &|| true).err().as_deref(), Some("Cancelled."));
        let refused = github(vec![(200, json!({"error": "access_denied"}))]).0.wait(&data, &code(0), &|| false);
        assert_eq!(refused.err().as_deref(), Some("You said no on GitHub."));
        assert!(!path(&data).exists());
    }
}
