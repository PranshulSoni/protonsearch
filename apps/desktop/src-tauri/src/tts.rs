//! Natural P.AI voices through Azure Speech (official REST API; its free tier covers
//! 500k characters a month). The key stays in the app's data folder and is never sent
//! back to the UI. The reply text goes to Azure; without a key P.AI uses the system voice.

use std::path::{Path, PathBuf};

use base64::Engine;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Default)]
struct VoiceKey {
    region: String,
    key: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceStatus {
    pub configured: bool,
    pub region: Option<String>,
}

fn key_file(data_dir: &Path) -> PathBuf {
    data_dir.join("agent").join("voice.json")
}

fn load(data_dir: &Path) -> Option<VoiceKey> {
    serde_json::from_str(&std::fs::read_to_string(key_file(data_dir)).ok()?).ok()
}

fn valid_region(region: &str) -> bool {
    !region.is_empty() && region.len() <= 40 && region.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
}

pub fn status(data_dir: &Path) -> VoiceStatus {
    let saved = load(data_dir);
    VoiceStatus { configured: saved.is_some(), region: saved.map(|v| v.region) }
}

/// Saves the Azure Speech key; an empty key removes it.
pub fn save(data_dir: &Path, region: &str, key: &str) -> Result<VoiceStatus, String> {
    let file = key_file(data_dir);
    if key.trim().is_empty() {
        let _ = std::fs::remove_file(&file);
        return Ok(status(data_dir));
    }
    let region = region.trim().to_ascii_lowercase();
    if !valid_region(&region) {
        return Err("Enter the Azure region, e.g. eastus.".into());
    }
    let key = key.trim();
    if key.len() > 200 || !key.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err("That doesn't look like an Azure Speech key.".into());
    }
    let _ = std::fs::create_dir_all(file.parent().unwrap_or(data_dir));
    let body = serde_json::to_string(&VoiceKey { region, key: key.to_string() }).map_err(|e| e.to_string())?;
    std::fs::write(&file, body).map_err(|_| "Couldn't save the voice key.".to_string())?;
    Ok(status(data_dir))
}

fn escape_xml(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

/// MP3 (base64) of `text` in an Azure neural voice such as en-US-AvaMultilingualNeural.
pub fn synthesize(data_dir: &Path, text: &str, voice: &str) -> Result<String, String> {
    if voice.is_empty() || voice.len() > 80 || !voice.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("Unknown voice.".into());
    }
    let saved = load(data_dir).ok_or("No natural voice is set up.")?;
    if !valid_region(&saved.region) {
        return Err("The saved Azure region is invalid.".into());
    }
    let text: String = text.chars().take(1500).collect();
    let ssml = format!(
        "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'>\
         <voice name='{voice}'><prosody rate='+4%'>{}</prosody></voice></speak>",
        escape_xml(&text)
    );
    let url = format!("https://{}.tts.speech.microsoft.com/cognitiveservices/v1", saved.region);
    let mut response = ureq::post(&url)
        .header("Ocp-Apim-Subscription-Key", &saved.key)
        .header("Content-Type", "application/ssml+xml")
        .header("X-Microsoft-OutputFormat", "audio-24khz-48kbitrate-mono-mp3")
        .header("User-Agent", "ProtonSearch")
        .send(ssml)
        // Never surface the request: it carries the key in a header.
        .map_err(|error| match error {
            ureq::Error::StatusCode(401) | ureq::Error::StatusCode(403) => "Azure rejected the voice key.".to_string(),
            ureq::Error::StatusCode(code) => format!("The voice service answered {code}."),
            _ => "The voice service is unreachable.".to_string(),
        })?;
    let audio = response.body_mut().read_to_vec().map_err(|_| "The voice audio couldn't be read.".to_string())?;
    if audio.is_empty() {
        return Err("The voice service returned no audio.".into());
    }
    Ok(base64::engine::general_purpose::STANDARD.encode(audio))
}

#[cfg(test)]
mod tests {
    #[test]
    fn key_save_validates_and_never_needs_the_ui() {
        let dir = std::env::temp_dir().join(format!("ps-voice-{}", std::process::id()));
        assert!(super::save(&dir, "East US", "abc").is_err(), "region is checked");
        assert!(super::save(&dir, "eastus", "a b").is_err(), "key is checked");
        assert!(super::save(&dir, "eastus", "abc123").unwrap().configured);
        assert!(!super::save(&dir, "", "").unwrap().configured, "empty key removes it");
        let _ = std::fs::remove_dir_all(dir);
    }
}
