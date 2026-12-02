//! Anonymous usage stats (objective 09). Only allow-listed event counts per day, an
//! install id, the app version and timings are kept: never file names or contents,
//! search text, clipboard, browser history, prompts or keys. Stored in usage.json in the
//! data folder; uploaded only when the user turned on usage stats AND this build has an
//! insert-only Supabase table (url + publishable key from oauth.local.json at build time).
//! DAU/WAU/MAU, retention and new vs
//! returning installs come from the analytics.* views in that project.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

const SUPABASE_URL: Option<&str> = option_env!("PS_SUPABASE_URL");
/// Publishable key: it can only insert into usage_days (no reads, see the migration).
const SUPABASE_KEY: Option<&str> = option_env!("PS_SUPABASE_KEY");
const KEEP_DAYS: usize = 60;

/// Events the app may count. Anything else is dropped, so no free text can slip in.
const EVENTS: &[&str] = &[
    "session_start",
    "launcher_open",
    "island_open",
    "result_open",
    "pai_ask",
    "agent_start",
    "note_add",
    "calendar_event_add",
    "onboarding_complete",
    "onboarding_skip",
    "plugin_install",
    "plugin_store_install",
    "plugin_uninstall",
    "plugin_command",
    "error",
    "crash",
];
/// Events with one fixed qualifier, e.g. "card_open:calendar" or "search_scope:files".
const QUALIFIED: &[(&str, &[&str])] = &[
    ("card_open", &["search", "media", "clipboard", "agent", "controls", "browser", "git", "bell", "weather", "notes", "calendar", "proton", "plugin"]),
    ("search_scope", &["all", "files", "folders", "apps", "browser", "actions", "ocr"]),
    ("result_kind", &["file", "folder", "app", "url", "action", "native", "clipboard", "git", "other"]),
];

pub fn allowed(event: &str) -> bool {
    if EVENTS.contains(&event) {
        return true;
    }
    match event.split_once(':') {
        Some((name, value)) => QUALIFIED.iter().any(|(n, values)| *n == name && values.contains(&value)),
        None => false,
    }
}

#[derive(Serialize, Deserialize, Default, Clone, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Day {
    pub version: String,
    pub events: BTreeMap<String, u32>,
    pub startup_ms_total: u64,
    pub startups: u32,
    pub search_ms_total: f64,
    pub searches: u32,
}

#[derive(Serialize, Deserialize, Default, Clone, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    /// Random per install; not derived from the machine or the user.
    pub install_id: String,
    pub first_seen: String,
    /// "YYYY-MM-DD" (UTC) to that day's counts.
    pub days: BTreeMap<String, Day>,
    #[serde(default)]
    pub uploaded_through: Option<String>,
}

struct Store {
    path: PathBuf,
    usage: Usage,
    dirty: bool,
}

static STORE: Mutex<Option<Store>> = Mutex::new(None);

/// UTC date for a Unix time in seconds (civil-from-days).
fn utc_date(secs: u64) -> String {
    let days = (secs / 86_400) as i64;
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{y:04}-{m:02}-{d:02}")
}

fn today() -> String {
    utc_date(SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0))
}

fn new_install_id() -> String {
    let mut buf = [0u8; 16];
    let _ = getrandom::getrandom(&mut buf);
    buf.iter().map(|b| format!("{b:02x}")).collect()
}

/// Loads (or starts) the store and counts this session. Call once at startup.
pub fn init(data_dir: &Path) {
    let path = data_dir.join("usage.json");
    let mut usage: Usage = std::fs::read_to_string(&path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default();
    if usage.install_id.is_empty() {
        usage.install_id = new_install_id();
        usage.first_seen = today();
    }
    *STORE.lock().unwrap() = Some(Store { path, usage, dirty: true });
    track("session_start");
}

fn with_day(f: impl FnOnce(&mut Day)) {
    let mut guard = STORE.lock().unwrap();
    let Some(store) = guard.as_mut() else { return };
    let day = store.usage.days.entry(today()).or_default();
    if day.version.is_empty() {
        day.version = env!("CARGO_PKG_VERSION").to_string();
    }
    f(day);
    while store.usage.days.len() > KEEP_DAYS {
        let oldest = store.usage.days.keys().next().cloned().unwrap();
        store.usage.days.remove(&oldest);
    }
    store.dirty = true;
}

/// Counts an allow-listed event; anything else is ignored.
pub fn track(event: &str) {
    if allowed(event) {
        with_day(|day| *day.events.entry(event.to_string()).or_default() += 1);
    }
}

pub fn startup(ms: u64) {
    with_day(|day| {
        day.startup_ms_total += ms;
        day.startups += 1;
    });
}

pub fn search_latency(ms: f32) {
    if ms.is_finite() && ms >= 0.0 {
        with_day(|day| {
            day.search_ms_total += ms as f64;
            day.searches += 1;
        });
    }
}

/// Writes usage.json when something changed. Cheap; called from a slow background loop.
pub fn flush() {
    let mut guard = STORE.lock().unwrap();
    let Some(store) = guard.as_mut() else { return };
    if !store.dirty {
        return;
    }
    if let Ok(text) = serde_json::to_string(&store.usage) {
        if std::fs::write(&store.path, text).is_ok() {
            store.dirty = false;
        }
    }
}

/// One Supabase row: what the app sends for a finished day.
fn row(install_id: &str, first_seen: &str, day: &str, d: &Day) -> serde_json::Value {
    serde_json::json!({
        "install_id": install_id,
        "day": day,
        "first_seen": first_seen,
        "version": d.version,
        "events": d.events,
        "startup_ms_total": d.startup_ms_total,
        "startups": d.startups,
        "search_ms_total": d.search_ms_total,
        "searches": d.searches,
    })
}

/// Sends finished days (before today), one row each, when allowed and this build has
/// the Supabase table. A row that is already there (409) counts as sent.
pub fn upload_if_allowed(enabled: bool) {
    let (Some(url), Some(key), true) = (SUPABASE_URL, SUPABASE_KEY, enabled) else { return };
    let today = today();
    let pending: Vec<(String, serde_json::Value)> = {
        let guard = STORE.lock().unwrap();
        let Some(store) = guard.as_ref() else { return };
        let after = store.usage.uploaded_through.clone().unwrap_or_default();
        store
            .usage
            .days
            .iter()
            .filter(|(d, _)| **d > after && **d < today)
            .map(|(d, v)| (d.clone(), row(&store.usage.install_id, &store.usage.first_seen, d, v)))
            .collect()
    };
    for (day, body) in pending {
        let sent = match ureq::post(&format!("{url}/rest/v1/usage_days"))
            .header("apikey", key)
            .header("Content-Type", "application/json")
            .header("Prefer", "return=minimal")
            .send(body.to_string())
        {
            Ok(_) | Err(ureq::Error::StatusCode(409)) => true,
            Err(_) => false,
        };
        if !sent {
            return; // offline or refused: try again next time
        }
        if let Some(store) = STORE.lock().unwrap().as_mut() {
            store.usage.uploaded_through = Some(day);
            store.dirty = true;
        }
    }
}

/// Background loop: flush every 30 s, upload at most hourly (finished days only).
pub fn spawn_loop(enabled: impl Fn() -> bool + Send + 'static) {
    std::thread::spawn(move || {
        let mut ticks = 0u32;
        loop {
            std::thread::sleep(Duration::from_secs(30));
            if ticks % 120 == 0 {
                upload_if_allowed(enabled());
            }
            ticks += 1;
            flush();
        }
    });
}

/// Counts a panic as a crash and writes it at once (the process may be about to end).
pub fn install_panic_hook() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        track("crash");
        flush();
        previous(info);
    }));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_allow_listed_events_are_counted() {
        assert!(allowed("search_scope:files") && allowed("card_open:calendar") && allowed("pai_ask"));
        assert!(!allowed("search_scope:my secret file.docx"));
        assert!(!allowed("C:\\Users\\me\\taxes.pdf"));
        assert!(!allowed("card_open:"));
        assert!(allowed("plugin_command") && allowed("card_open:plugin") && allowed("plugin_store_install"));
        assert!(!allowed("card_open:plugin:color-converter"));
    }

    /// Live: cargo test -p protonsearch-v2 live_supabase -- --ignored (then delete the
    /// all-zero install id row in Supabase).
    #[test]
    #[ignore]
    fn live_supabase_upload() {
        *STORE.lock().unwrap() = Some(Store {
            path: std::env::temp_dir().join("ps-usage-live.json"),
            usage: Usage {
                install_id: "0".repeat(32),
                first_seen: "2026-11-28".into(),
                days: BTreeMap::from([("2026-11-28".to_string(), Day { version: "live-test".into(), ..Day::default() })]),
                uploaded_through: None,
            },
            dirty: false,
        });
        upload_if_allowed(true);
        upload_if_allowed(true); // nothing left to send
        let through = STORE.lock().unwrap().as_ref().unwrap().usage.uploaded_through.clone();
        assert_eq!(through.as_deref(), Some("2026-11-28"));
    }

    #[test]
    fn utc_dates_are_correct() {
        assert_eq!(utc_date(0), "1970-01-01");
        assert_eq!(utc_date(951_782_400), "2000-02-29");
        assert_eq!(utc_date(1_795_996_800), "2026-11-30");
    }

    #[test]
    fn counts_and_timings_land_on_today() {
        let dir = std::env::temp_dir().join(format!("ps-usage-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        init(&dir);
        track("result_open");
        track("not_an_event");
        search_latency(12.0);
        flush();
        let saved: Usage = serde_json::from_str(&std::fs::read_to_string(dir.join("usage.json")).unwrap()).unwrap();
        let day = &saved.days[&today()];
        assert_eq!(day.events.get("session_start"), Some(&1));
        assert_eq!(day.events.get("result_open"), Some(&1));
        assert!(!day.events.contains_key("not_an_event"));
        assert_eq!((day.searches, day.search_ms_total), (1, 12.0));
        assert_eq!(saved.install_id.len(), 32);
        let _ = std::fs::remove_dir_all(dir);
    }
}
