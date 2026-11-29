fn main() {
    // Google Calendar client from the gitignored oauth.local.json (Google's "Desktop app"
    // client download). Without it the build still works; Calendar asks for the file.
    println!("cargo:rerun-if-changed=oauth.local.json");
    if let Ok(text) = std::fs::read_to_string("oauth.local.json") {
        let json: serde_json::Value = serde_json::from_str(&text).expect("oauth.local.json is not valid JSON");
        let client = json.get("installed").or_else(|| json.get("google")).unwrap_or(&json);
        for (key, env) in [
            ("client_id", "PS_GOOGLE_CLIENT_ID"),
            ("client_secret", "PS_GOOGLE_CLIENT_SECRET"),
            ("clientId", "PS_GOOGLE_CLIENT_ID"),
            ("clientSecret", "PS_GOOGLE_CLIENT_SECRET"),
        ] {
            if let Some(value) = client.get(key).and_then(|v| v.as_str()) {
                println!("cargo:rustc-env={env}={value}");
            }
        }
    }
    tauri_build::build()
}
