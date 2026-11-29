//! Google Calendar: desktop OAuth (loopback redirect + PKCE) and the Calendar v3 API on
//! the primary calendar. The refresh token stays in the app's data folder and never
//! reaches the UI; access tokens live in memory only.

use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

const CLIENT_ID: Option<&str> = option_env!("PS_GOOGLE_CLIENT_ID");
const CLIENT_SECRET: Option<&str> = option_env!("PS_GOOGLE_CLIENT_SECRET");
const SCOPE: &str = "https://www.googleapis.com/auth/calendar.events";
const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const EVENTS_URL: &str = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(300);

static ACCESS: Mutex<Option<(String, Instant)>> = Mutex::new(None);

#[derive(Serialize, Deserialize)]
struct Stored {
    refresh_token: String,
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    expires_in: u64,
    refresh_token: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarStatus {
    /// False when this build has no Google client (oauth.local.json was missing).
    pub available: bool,
    pub connected: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarEvent {
    pub id: String,
    pub title: String,
    /// RFC 3339 date-time, or YYYY-MM-DD for all-day events.
    pub start: String,
    pub end: String,
    pub all_day: bool,
    pub location: Option<String>,
    pub link: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewEvent {
    pub title: String,
    pub start: String,
    pub end: String,
    #[serde(default)]
    pub all_day: bool,
}

fn client() -> Result<(&'static str, &'static str), String> {
    match (CLIENT_ID, CLIENT_SECRET) {
        (Some(id), Some(secret)) if !id.is_empty() => Ok((id, secret)),
        _ => Err("This build has no Google client. Add oauth.local.json and rebuild.".into()),
    }
}

fn token_file(data_dir: &Path) -> PathBuf {
    data_dir.join("google-calendar.json")
}

pub fn status(data_dir: &Path) -> CalendarStatus {
    CalendarStatus { available: client().is_ok(), connected: token_file(data_dir).exists() }
}

fn random_b64(bytes: usize) -> Result<String, String> {
    let mut buf = vec![0u8; bytes];
    getrandom::getrandom(&mut buf).map_err(|e| e.to_string())?;
    Ok(URL_SAFE_NO_PAD.encode(buf))
}

/// Maps a ureq error to text that never contains the request (it carries tokens).
fn http_error(error: ureq::Error) -> String {
    match error {
        ureq::Error::StatusCode(401) => "Google rejected the sign-in. Connect again.".into(),
        ureq::Error::StatusCode(403) => "Google refused access to the calendar.".into(),
        ureq::Error::StatusCode(code) => format!("Google Calendar answered {code}."),
        _ => "Google Calendar is unreachable.".into(),
    }
}

/// Reads a JSON answer from Google.
fn read<T: serde::de::DeserializeOwned>(mut response: ureq::http::Response<ureq::Body>) -> Result<T, String> {
    let text = response.body_mut().read_to_string().map_err(|_| "Google's answer couldn't be read.".to_string())?;
    serde_json::from_str(&text).map_err(|_| "Google's answer couldn't be read.".to_string())
}

/// Opens Google sign-in in the browser and waits up to 5 minutes for the loopback redirect.
pub fn connect(data_dir: &Path, open_url: impl Fn(&str) -> Result<(), String>) -> Result<CalendarStatus, String> {
    let (id, secret) = client()?;
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let redirect = format!("http://127.0.0.1:{port}");
    let verifier = random_b64(48)?;
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let state = random_b64(16)?;
    let url = url::Url::parse_with_params(
        "https://accounts.google.com/o/oauth2/v2/auth",
        &[
            ("client_id", id),
            ("redirect_uri", redirect.as_str()),
            ("response_type", "code"),
            ("scope", SCOPE),
            ("code_challenge", challenge.as_str()),
            ("code_challenge_method", "S256"),
            ("state", state.as_str()),
            ("access_type", "offline"),
            ("prompt", "consent"),
        ],
    )
    .map_err(|e| e.to_string())?;
    open_url(url.as_str())?;
    let code = wait_for_code(&listener, &state)?;
    let tokens: TokenResponse = ureq::post(TOKEN_URL)
        .send_form([
            ("client_id", id),
            ("client_secret", secret),
            ("code", code.as_str()),
            ("code_verifier", verifier.as_str()),
            ("grant_type", "authorization_code"),
            ("redirect_uri", redirect.as_str()),
        ])
        .map_err(http_error).and_then(read)?;
    let refresh_token = tokens.refresh_token.ok_or("Google didn't return a refresh token.")?;
    std::fs::create_dir_all(data_dir).map_err(|e| e.to_string())?;
    let stored = serde_json::to_string(&Stored { refresh_token }).map_err(|e| e.to_string())?;
    std::fs::write(token_file(data_dir), stored).map_err(|e| e.to_string())?;
    *ACCESS.lock().unwrap() = Some((tokens.access_token, Instant::now() + Duration::from_secs(tokens.expires_in)));
    Ok(status(data_dir))
}

/// Serves the browser redirect: returns the code once a request carries the matching state.
fn wait_for_code(listener: &TcpListener, state: &str) -> Result<String, String> {
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let deadline = Instant::now() + SIGN_IN_TIMEOUT;
    while Instant::now() < deadline {
        let (mut stream, _) = match listener.accept() {
            Ok(conn) => conn,
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(100));
                continue;
            }
            Err(e) => return Err(e.to_string()),
        };
        let _ = stream.set_nonblocking(false);
        let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
        let mut line = String::new();
        let _ = BufReader::new(&stream).read_line(&mut line);
        let path = line.split_whitespace().nth(1).unwrap_or("/");
        let parsed = url::Url::parse(&format!("http://localhost{path}")).map_err(|e| e.to_string())?;
        let param = |name: &str| parsed.query_pairs().find(|(k, _)| k == name).map(|(_, v)| v.into_owned());
        let (code, error) = (param("code"), param("error"));
        if code.is_none() && error.is_none() {
            let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
            continue;
        }
        let ok = code.is_some() && param("state").as_deref() == Some(state);
        let body = if ok {
            "ProtonSearch is connected to Google Calendar. You can close this tab."
        } else {
            "Google sign-in didn't finish. Return to ProtonSearch and try again."
        };
        let _ = write!(
            stream,
            "HTTP/1.1 200 OK\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        return match (ok, code) {
            (true, Some(code)) => Ok(code),
            _ if error.is_some() => Err("Google sign-in was cancelled.".into()),
            _ => Err("Google sign-in didn't match this request.".into()),
        };
    }
    Err("Google sign-in timed out.".into())
}

/// A valid access token, refreshed from the stored refresh token when needed.
fn access_token(data_dir: &Path) -> Result<String, String> {
    if let Some((token, expires)) = ACCESS.lock().unwrap().as_ref() {
        if Instant::now() + Duration::from_secs(60) < *expires {
            return Ok(token.clone());
        }
    }
    let (id, secret) = client()?;
    let stored: Stored = std::fs::read_to_string(token_file(data_dir))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .ok_or("Google Calendar isn't connected.")?;
    let tokens: TokenResponse = match ureq::post(TOKEN_URL).send_form([
        ("client_id", id),
        ("client_secret", secret),
        ("refresh_token", stored.refresh_token.as_str()),
        ("grant_type", "refresh_token"),
    ]) {
        Ok(response) => read(response)?,
        // A revoked or expired grant: forget it so the UI offers Connect again.
        Err(ureq::Error::StatusCode(400 | 401)) => {
            let _ = std::fs::remove_file(token_file(data_dir));
            return Err("Google sign-in expired. Connect again.".into());
        }
        Err(error) => return Err(http_error(error)),
    };
    *ACCESS.lock().unwrap() = Some((tokens.access_token.clone(), Instant::now() + Duration::from_secs(tokens.expires_in)));
    Ok(tokens.access_token)
}

pub fn disconnect(data_dir: &Path) -> CalendarStatus {
    if let Ok(text) = std::fs::read_to_string(token_file(data_dir)) {
        if let Ok(stored) = serde_json::from_str::<Stored>(&text) {
            let _ = ureq::post("https://oauth2.googleapis.com/revoke").send_form([("token", stored.refresh_token.as_str())]);
        }
    }
    let _ = std::fs::remove_file(token_file(data_dir));
    *ACCESS.lock().unwrap() = None;
    status(data_dir)
}

/// RFC 3339 timestamps or plain dates from the UI; anything else is refused.
fn valid_time(value: &str) -> bool {
    !value.is_empty() && value.len() <= 40 && value.chars().all(|c| c.is_ascii_alphanumeric() || "-:.+".contains(c))
}

fn event_from(json: &serde_json::Value) -> Option<CalendarEvent> {
    let when = |key: &str| -> Option<(String, bool)> {
        let node = json.get(key)?;
        match node.get("dateTime").and_then(|v| v.as_str()) {
            Some(time) => Some((time.to_string(), false)),
            None => Some((node.get("date")?.as_str()?.to_string(), true)),
        }
    };
    let (start, all_day) = when("start")?;
    let (end, _) = when("end")?;
    let text = |key: &str| json.get(key).and_then(|v| v.as_str()).map(str::to_string);
    Some(CalendarEvent {
        id: text("id")?,
        title: text("summary").unwrap_or_else(|| "(No title)".into()),
        start,
        end,
        all_day,
        location: text("location"),
        link: text("htmlLink"),
    })
}

/// Events on the primary calendar between two RFC 3339 times, soonest first.
pub fn events(data_dir: &Path, time_min: &str, time_max: &str) -> Result<Vec<CalendarEvent>, String> {
    if !valid_time(time_min) || !valid_time(time_max) {
        return Err("Invalid time range.".into());
    }
    let token = access_token(data_dir)?;
    let json: serde_json::Value = ureq::get(EVENTS_URL)
        .header("Authorization", &format!("Bearer {token}"))
        .query("timeMin", time_min)
        .query("timeMax", time_max)
        .query("singleEvents", "true")
        .query("orderBy", "startTime")
        .query("maxResults", "100")
        .call()
        .map_err(http_error).and_then(read)?;
    Ok(json["items"].as_array().map(|items| items.iter().filter_map(event_from).collect()).unwrap_or_default())
}

pub fn add(data_dir: &Path, event: &NewEvent) -> Result<CalendarEvent, String> {
    let title = event.title.trim();
    if title.is_empty() || title.chars().count() > 300 || !valid_time(&event.start) || !valid_time(&event.end) {
        return Err("Give the event a title, a start and an end.".into());
    }
    let key = if event.all_day { "date" } else { "dateTime" };
    let body = serde_json::json!({
        "summary": title,
        "start": { key: event.start },
        "end": { key: event.end },
    });
    let token = access_token(data_dir)?;
    let json: serde_json::Value = ureq::post(EVENTS_URL)
        .header("Authorization", &format!("Bearer {token}"))
        .header("Content-Type", "application/json")
        .send(body.to_string())
        .map_err(http_error).and_then(read)?;
    event_from(&json).ok_or_else(|| "Google Calendar returned an unexpected event.".into())
}

pub fn delete(data_dir: &Path, id: &str) -> Result<(), String> {
    if id.is_empty() || id.len() > 1024 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
        return Err("Unknown event.".into());
    }
    let token = access_token(data_dir)?;
    ureq::delete(&format!("{EVENTS_URL}/{id}"))
        .header("Authorization", &format!("Bearer {token}"))
        .call()
        .map_err(http_error)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    /// Live check against the signed-in account: cargo test -p protonsearch-v2 live_google -- --ignored
    #[test]
    #[ignore]
    fn live_google_lists_adds_and_deletes() {
        let dir = ps_core::paths::v2_data_dir();
        let now = "2026-11-29T00:00:00+05:30";
        let listed = events(&dir, now, "2026-12-31T00:00:00+05:30").expect("list");
        println!("events in range: {}", listed.len());
        let made = add(&dir, &NewEvent { title: "ProtonSearch test".into(), start: "2026-12-31T10:00:00+05:30".into(), end: "2026-12-31T10:15:00+05:30".into(), all_day: false }).expect("add");
        assert!(events(&dir, now, "2027-01-01T00:00:00+05:30").unwrap().iter().any(|e| e.id == made.id));
        delete(&dir, &made.id).expect("delete");
        println!("added and deleted test event ok");
    }

    #[test]
    fn maps_timed_and_all_day_events_and_checks_inputs() {
        let timed = serde_json::json!({"id": "a1", "summary": "Standup",
            "start": {"dateTime": "2026-12-01T09:00:00+05:30"}, "end": {"dateTime": "2026-12-01T09:15:00+05:30"}});
        let event = event_from(&timed).unwrap();
        assert_eq!((event.title.as_str(), event.all_day), ("Standup", false));
        let all_day = serde_json::json!({"id": "b2", "start": {"date": "2026-12-25"}, "end": {"date": "2026-12-26"}});
        let event = event_from(&all_day).unwrap();
        assert_eq!((event.title.as_str(), event.all_day, event.start.as_str()), ("(No title)", true, "2026-12-25"));
        assert!(valid_time("2026-12-01T09:00:00+05:30") && valid_time("2026-12-25"));
        assert!(!valid_time("2026-12-01 09:00&x=1") && !valid_time(""));
    }
}
