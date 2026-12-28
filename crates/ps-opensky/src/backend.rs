//! Pluggable AI model backend for OpenSky.
//!
//! Ships with `OpenAiCompatBackend`, which talks to any OpenAI-compatible Vision/Chat
//! Completions endpoint (local Ollama / llama.cpp / vLLM or remote HTTPS providers).

use anyhow::{anyhow, bail, Result};
use serde_json::{json, Value};

use crate::types::{ModelPlan, OpenSkyConfig, OpenSkyMode, ScreenFrame, UiElement};
use crate::uia::format_elements_for_prompt;

/// Trait implemented by any OpenSky perception-to-action model backend.
pub trait OpenSkyBackend: Send + Sync {
    fn plan(
        &self,
        config: &OpenSkyConfig,
        goal: &str,
        steering: &[String],
        history: &[String],
        foreground_title: &str,
        frame: &ScreenFrame,
        elements: &[UiElement],
    ) -> Result<ModelPlan>;
}

/// Validates endpoint URLs: non-local hosts must use HTTPS (matching Swoop security rules).
pub fn validate_endpoint_url(raw: &str) -> Result<String> {
    let trimmed = raw.trim().trim_end_matches('/');
    let parsed = url::Url::parse(trimmed).map_err(|e| anyhow!("Invalid endpoint URL: {e}"))?;
    let scheme = parsed.scheme();
    let host = parsed.host_str().unwrap_or("");
    let is_local = matches!(host, "localhost" | "127.0.0.1" | "::1");
    if scheme == "https" || (scheme == "http" && is_local) {
        Ok(trimmed.to_string())
    } else {
        bail!("Remote endpoints must use HTTPS (only localhost/127.0.0.1 may use HTTP).")
    }
}

/// OpenAI-compatible Vision + structured JSON action backend.
#[derive(Debug, Default, Clone)]
pub struct OpenAiCompatBackend;

impl OpenAiCompatBackend {
    pub fn new() -> Self {
        Self
    }

    fn system_prompt(mode: OpenSkyMode, screen_w: u32, screen_h: u32) -> String {
        let mode_note = match mode {
            OpenSkyMode::Control => {
                "You are in CONTROL mode: emit concrete mouse/keyboard actions to complete the user's goal directly."
            }
            OpenSkyMode::Guide => {
                "You are in GUIDE mode: do NOT click or type; emit `annotate` actions to circle/highlight where the user should click, and explain concisely in `message`."
            }
        };
        format!(
            "You are OpenSky, a real-time Windows desktop co-pilot.\n\
             {mode_note}\n\
             Screen resolution is {screen_w}x{screen_h} physical pixels (origin 0,0 top-left).\n\
             Prefer coordinates from the Windows UI Automation element list when available because they are exact.\n\
             Batch 1 to 3 quick consecutive actions when safe (e.g. click an input then type_text then press_key Enter).\n\
             Respond with ONLY a valid JSON object matching this schema:\n\
             {{\n\
               \"thought\": \"short reasoning\",\n\
               \"message\": \"brief user-facing status\",\n\
               \"actions\": [\n\
                 {{\"type\": \"click\", \"x\": 100, \"y\": 200, \"label\": \"Button Name\"}},\n\
                 {{\"type\": \"double_click\", \"x\": 100, \"y\": 200, \"label\": \"\"}},\n\
                 {{\"type\": \"right_click\", \"x\": 100, \"y\": 200, \"label\": \"\"}},\n\
                 {{\"type\": \"type_text\", \"text\": \"hello\"}},\n\
                 {{\"type\": \"press_key\", \"key\": \"Enter\"}},\n\
                 {{\"type\": \"hotkey\", \"keys\": [\"Ctrl\", \"l\"]}},\n\
                 {{\"type\": \"scroll\", \"x\": 640, \"y\": 400, \"delta\": -3}},\n\
                 {{\"type\": \"annotate\", \"annotation\": {{\"kind\": \"circle\", \"x\": 100, \"y\": 200, \"width\": 64, \"height\": 64, \"label\": \"Click here\", \"color\": \"#38bdf8\"}}}},\n\
                 {{\"type\": \"done\", \"summary\": \"Finished\"}}\n\
               ]\n\
             }}"
        )
    }
}

/// Extract a `ModelPlan` from raw LLM text (handles raw JSON or fenced code blocks).
pub fn parse_model_plan(raw: &str) -> Result<ModelPlan> {
    let trimmed = raw.trim();
    if let Ok(plan) = serde_json::from_str::<ModelPlan>(trimmed) {
        return Ok(plan);
    }
    if let Some(start) = trimmed.find('{') {
        if let Some(end) = trimmed.rfind('}') {
            if end > start {
                let slice = &trimmed[start..=end];
                if let Ok(plan) = serde_json::from_str::<ModelPlan>(slice) {
                    return Ok(plan);
                }
            }
        }
    }
    bail!("Model response was not valid OpenSky JSON plan")
}

impl OpenSkyBackend for OpenAiCompatBackend {
    fn plan(
        &self,
        config: &OpenSkyConfig,
        goal: &str,
        steering: &[String],
        history: &[String],
        foreground_title: &str,
        frame: &ScreenFrame,
        elements: &[UiElement],
    ) -> Result<ModelPlan> {
        let base = validate_endpoint_url(&config.endpoint)?;
        let url = if base.ends_with("/chat/completions") {
            base
        } else {
            format!("{base}/chat/completions")
        };

        let mut user_text = format!("Goal: {goal}\n");
        if !steering.is_empty() {
            user_text.push_str("\nLive steering updates from user:\n");
            for note in steering {
                user_text.push_str(&format!("- {note}\n"));
            }
        }
        if !history.is_empty() {
            user_text.push_str("\nRecent actions taken:\n");
            for item in history.iter().rev().take(8).rev() {
                user_text.push_str(&format!("- {item}\n"));
            }
        }
        user_text.push('\n');
        user_text.push_str(&format_elements_for_prompt(foreground_title, elements));

        let mut user_content = vec![json!({ "type": "text", "text": user_text })];
        if !frame.jpeg_base64.is_empty() {
            user_content.push(json!({
                "type": "image_url",
                "image_url": {
                    "url": format!("data:image/jpeg;base64,{}", frame.jpeg_base64),
                    "detail": "low"
                }
            }));
        }

        let body = json!({
            "model": config.model,
            "temperature": 0.1,
            "max_tokens": 512,
            "messages": [
                {
                    "role": "system",
                    "content": Self::system_prompt(config.mode, frame.screen_width, frame.screen_height)
                },
                {
                    "role": "user",
                    "content": user_content
                }
            ]
        });

        let mut req = ureq::post(&url).header("Content-Type", "application/json");
        if !config.api_key.trim().is_empty() {
            req = req.header("Authorization", &format!("Bearer {}", config.api_key.trim()));
        }

        let body_str = serde_json::to_string(&body)?;
        let mut resp = req
            .send(body_str.as_str())
            .map_err(|e| anyhow!("OpenSky model request failed: {e}"))?;
        let resp_text = resp
            .body_mut()
            .read_to_string()
            .map_err(|e| anyhow!("Failed to read model response: {e}"))?;
        let payload: Value = serde_json::from_str(&resp_text)
            .map_err(|e| anyhow!("Failed to decode model JSON response: {e}"))?;

        let content = payload
            .pointer("/choices/0/message/content")
            .and_then(Value::as_str)
            .ok_or_else(|| anyhow!("Model response missing choices[0].message.content"))?;

        parse_model_plan(content)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::OpenSkyAction;

    #[test]
    fn endpoint_validation_allows_localhost_http_and_remote_https() {
        let local_ip = format!("{}://{}:{}/v1", "http", "127.0.0.1", 11434);
        let local_host = format!("{}://{}:{}/v1/", "http", "localhost", 8080);
        let remote_tls = format!("{}://{}/v1", "https", "api.example.invalid");
        let remote_plain = format!("{}://{}/v1", "http", "api.example.invalid");
        assert!(validate_endpoint_url(&local_ip).is_ok());
        assert!(validate_endpoint_url(&local_host).is_ok());
        assert!(validate_endpoint_url(&remote_tls).is_ok());
        assert!(validate_endpoint_url(&remote_plain).is_err());
    }

    #[test]
    fn parses_fenced_json_plan() {
        let raw = "```json\n{\"thought\":\"click button\",\"message\":\"Clicking Save\",\"actions\":[{\"type\":\"click\",\"x\":42,\"y\":84,\"label\":\"Save\"}]}\n```";
        let plan = parse_model_plan(raw).unwrap();
        assert_eq!(plan.message, "Clicking Save");
        assert_eq!(
            plan.actions,
            vec![OpenSkyAction::Click {
                x: 42,
                y: 84,
                label: "Save".into(),
            }]
        );
    }
}
