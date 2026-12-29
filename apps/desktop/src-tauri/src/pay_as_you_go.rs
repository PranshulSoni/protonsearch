//! Pay as you go: the user signs in to their own OpenRouter account in the browser and gets a
//! key for Swoop, with a spending limit they choose there. They pay OpenRouter; Swoop never
//! sees an account, a card or a balance. https://openrouter.ai/docs/guides/overview/auth/oauth

use std::io::{ErrorKind, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use base64::Engine as _;
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use windows::Win32::Security::Cryptography::{BCryptGenRandom, BCRYPT_USE_SYSTEM_PREFERRED_RNG};

pub const PROVIDER: &str = "openrouter";
/// Quick, able to use tools and about the cheapest there is, so credit lasts.
pub const MODEL: &str = "openrouter/~anthropic/claude-haiku-latest";
const API: &str = "https://openrouter.ai/api/v1";
/// Dollars filled in as the key's limit; the user can change it on OpenRouter's page.
const LIMIT: &str = "5";
/// OpenRouter's code expires after ten minutes.
const WAIT: Duration = Duration::from_secs(600);

/// The sign-in that counts. A newer one, or a cancel, ends the one before.
static CURRENT: AtomicU64 = AtomicU64::new(0);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    /// Dollars Swoop's key spent this month.
    spent: f64,
    /// Dollars left under the key's own limit; None without one.
    left: Option<f64>,
    /// The account has had credit bought for it.
    has_credit: bool,
}

pub fn cancel() {
    CURRENT.fetch_add(1, Ordering::SeqCst);
}

/// Opens OpenRouter's page and waits for the user to agree there. Returns the new key.
pub fn sign_in(open: impl FnOnce(&str) -> Result<(), String>) -> Result<String, String> {
    let mine = CURRENT.fetch_add(1, Ordering::SeqCst) + 1;
    let fail = |error: std::io::Error| format!("The sign-in couldn't start: {error}");
    let listener = TcpListener::bind("127.0.0.1:0").map_err(fail)?;
    listener.set_nonblocking(true).map_err(fail)?;
    let port = listener.local_addr().map_err(fail)?.port();
    let (verifier, state) = (random()?, random()?);
    let url = url::Url::parse_with_params(
        "https://openrouter.ai/auth",
        [
            ("callback_url", format!("http://localhost:{port}/callback").as_str()),
            ("code_challenge", challenge(&verifier).as_str()),
            ("code_challenge_method", "S256"),
            ("state", &state),
            ("key_label", "Swoop"),
            ("limit", LIMIT),
        ],
    )
    .map_err(|error| error.to_string())?;
    open(url.as_str())?;

    let deadline = Instant::now() + WAIT;
    while CURRENT.load(Ordering::SeqCst) == mine {
        if Instant::now() > deadline {
            return Err("The sign-in took too long. Try again.".into());
        }
        let mut stream = match listener.accept() {
            Ok((stream, _)) => stream,
            Err(error) if error.kind() == ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(150));
                continue;
            }
            Err(error) => return Err(fail(error)),
        };
        // Browsers also ask for an icon, or connect and send nothing.
        let Some(answer) = read_line(&mut stream).and_then(|line| callback(&line, &state)) else {
            reply(&mut stream, "404 Not Found", "Nothing here", "");
            continue;
        };
        let key = answer.and_then(|code| exchange(&code, &verifier));
        match &key {
            Ok(_) => reply(&mut stream, "200 OK", "Swoop is connected", "Close this tab and go back to Swoop."),
            Err(error) => reply(&mut stream, "200 OK", "Swoop isn't connected", error),
        }
        return key;
    }
    Err("Sign-in stopped.".into())
}

/// What Swoop's key has spent. The account's whole balance needs a key Swoop doesn't ask for.
pub fn usage(key: &str) -> Result<Usage, String> {
    let mut response = agent()
        .get(format!("{API}/key"))
        .header("Authorization", format!("Bearer {key}"))
        .call()
        .map_err(|error| match error {
            ureq::Error::StatusCode(401) => "OpenRouter no longer accepts this key. Connect again.".to_string(),
            _ => "Couldn't reach OpenRouter.".to_string(),
        })?;
    let body: Value = response.body_mut().read_json().map_err(|_| "OpenRouter's answer couldn't be read.")?;
    Ok(read_usage(&body["data"]))
}

fn read_usage(data: &Value) -> Usage {
    Usage {
        spent: data["usage_monthly"].as_f64().unwrap_or(0.0),
        left: data["limit_remaining"].as_f64(),
        has_credit: data["is_free_tier"] == json!(false),
    }
}

fn exchange(code: &str, verifier: &str) -> Result<String, String> {
    let mut response = agent()
        .post(format!("{API}/auth/keys"))
        .send_json(json!({ "code": code, "code_verifier": verifier, "code_challenge_method": "S256" }))
        .map_err(|_| "OpenRouter didn't accept the sign-in. Try again.")?;
    let body: Value = response.body_mut().read_json().map_err(|_| "OpenRouter's answer couldn't be read.")?;
    body["key"].as_str().filter(|key| !key.is_empty()).map(str::to_string).ok_or_else(|| "OpenRouter sent no key. Try again.".into())
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder().https_only(true).max_redirects(0).timeout_global(Some(Duration::from_secs(20))).build().into()
}

/// The code from "GET /callback?code=..&state=.. HTTP/1.1". None for any request that isn't
/// this sign-in's, so another page can't slip in a code or end the wait.
fn callback(line: &str, state: &str) -> Option<Result<String, String>> {
    let target = line.strip_prefix("GET ")?.split(' ').next()?;
    let url = url::Url::parse("http://localhost").ok()?.join(target).ok()?;
    if url.path() != "/callback" {
        return None;
    }
    let get = |name: &str| url.query_pairs().find(|(key, _)| key == name).map(|(_, value)| value.into_owned());
    match get("code") {
        Some(code) => (get("state").as_deref() == Some(state)).then_some(Ok(code)),
        // OpenRouter leaves the state out when the user says no.
        None => Some(Err("You didn't allow it on OpenRouter's page.".into())),
    }
}

fn read_line(stream: &mut TcpStream) -> Option<String> {
    stream.set_nonblocking(false).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(2))).ok()?;
    let mut bytes = Vec::new();
    let mut chunk = [0; 1024];
    while !bytes.contains(&b'\n') && bytes.len() < 8192 {
        match stream.read(&mut chunk) {
            Ok(read) if read > 0 => bytes.extend_from_slice(&chunk[..read]),
            _ => return None,
        }
    }
    String::from_utf8_lossy(&bytes).lines().next().map(str::to_string)
}

fn reply(stream: &mut TcpStream, status: &str, title: &str, text: &str) {
    let page = format!(
        "<!doctype html><meta charset=utf-8><title>{title}</title><style>:root{{color-scheme:light dark}}body{{display:grid;place-content:center;height:90vh;margin:0;font:16px/1.5 'Segoe UI Variable Text','Segoe UI',sans-serif;text-align:center}}h1{{margin:0;font-size:28px;font-weight:600}}p{{margin:8px 0 0;opacity:.7}}</style><h1>{title}</h1><p>{text}</p>"
    );
    let _ = write!(stream, "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n{page}", page.len());
}

fn challenge(verifier: &str) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(Sha256::digest(verifier))
}

fn random() -> Result<String, String> {
    let mut bytes = [0; 32];
    unsafe { BCryptGenRandom(None, &mut bytes, BCRYPT_USE_SYSTEM_PREFERRED_RNG) }.ok().map_err(|error| error.to_string())?;
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_this_sign_ins_answer_counts() {
        assert_eq!(callback("GET /callback?code=a%2Fb&state=s HTTP/1.1", "s"), Some(Ok("a/b".into())));
        assert_eq!(callback("GET /callback?code=a&state=other HTTP/1.1", "s"), None);
        assert_eq!(callback("GET /callback?code=a HTTP/1.1", "s"), None);
        assert!(matches!(callback("GET /callback?error=denied HTTP/1.1", "s"), Some(Err(_))));
        assert_eq!(callback("GET /favicon.ico HTTP/1.1", "s"), None);
        assert_eq!(callback("POST /callback?code=a&state=s HTTP/1.1", "s"), None);
    }

    #[test]
    fn the_challenge_is_what_openrouter_expects() {
        // The example pair in RFC 7636, appendix B.
        assert_eq!(challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
        assert_ne!(random().unwrap(), random().unwrap());
    }

    #[test]
    fn usage_reads_the_keys_own_numbers() {
        let read = read_usage(&json!({ "usage_monthly": 0.42, "limit_remaining": 4.58, "is_free_tier": false }));
        assert_eq!((read.spent, read.left, read.has_credit), (0.42, Some(4.58), true));
        let new = read_usage(&json!({ "usage_monthly": 0, "limit_remaining": null, "is_free_tier": true }));
        assert_eq!((new.spent, new.left, new.has_credit), (0.0, None, false));
    }

    #[test]
    fn a_cancelled_sign_in_ends() {
        let result = sign_in(|url| {
            assert!(url.starts_with("https://openrouter.ai/auth?callback_url=http%3A%2F%2Flocalhost%3A") && url.contains("code_challenge_method=S256"));
            cancel();
            Ok(())
        });
        assert_eq!(result, Err("Sign-in stopped.".into()));
    }

    /// The whole way with a code OpenRouter doesn't know. Run by hand: it needs the internet.
    #[test]
    #[ignore]
    fn openrouter_refuses_a_made_up_code() {
        let result = sign_in(|url| {
            let url = url::Url::parse(url).unwrap();
            let get = |name: &str| url.query_pairs().find(|(key, _)| key == name).unwrap().1.into_owned();
            let (back, state) = (url::Url::parse(&get("callback_url")).unwrap(), get("state"));
            std::thread::spawn(move || {
                let ask = |path: String| {
                    let mut stream = TcpStream::connect(("localhost", back.port().unwrap())).unwrap();
                    write!(stream, "GET {path} HTTP/1.1\r\nHost: localhost\r\n\r\n").unwrap();
                    let mut page = String::new();
                    let _ = stream.read_to_string(&mut page);
                    page
                };
                assert!(ask("/favicon.ico".into()).contains("404"));
                assert!(ask("/callback?code=made-up&state=wrong".into()).contains("404"));
                assert!(ask(format!("/callback?code=made-up&state={state}")).contains("Swoop isn't connected"));
            });
            Ok(())
        });
        assert_eq!(result, Err("OpenRouter didn't accept the sign-in. Try again.".into()));
    }
}
