//! Swoop's own AI: where its models come from, and which one is chosen. Separate from the
//! agents: it can run on an AI app of the user's, and works with agents turned off.

use std::path::Path;

use ps_agent::pi::apps::{AiApp, AiModel};
use ps_agent::pi::providers;
use ps_agent::PiAgentConfig;
use ps_ipc::{Settings, SettingsPatch, SwoopSettings};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::{run_blocking, AppState};

const PI_LEVELS: [&str; 5] = ["off", "minimal", "low", "medium", "high"];

/// Somewhere models come from.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    id: String,
    name: String,
    state: State,
    /// An AI app; otherwise a company's key or an address, kept by `providers`.
    app: bool,
    /// The key is in the user's environment, not saved by Swoop.
    from_env: bool,
    /// Where to get the app.
    site: Option<&'static str>,
    models: Vec<AiModel>,
}

#[derive(Serialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "snake_case")]
enum State {
    Connected,
    /// Ready, but the user hasn't let Swoop use it.
    Off,
    SignIn,
    NotInstalled,
}

#[derive(Serialize)]
pub struct Status {
    /// None until there is an AI to talk to.
    model: Option<String>,
    thinking: Option<String>,
}

/// The model Swoop's AI runs on: the chosen one while its source is there, else what the
/// agents use.
pub fn model(settings: &Settings, data_dir: &Path) -> Option<String> {
    let has_pi = || PiAgentConfig::from_settings(&settings.agent, data_dir).is_ok();
    let works = |model: &String| match AiApp::of(model) {
        Some((app, _)) => settings.swoop.apps.iter().any(|id| id == app.id()) && app.locate().is_some(),
        None => {
            let provider = model.split('/').next().unwrap_or_default();
            providers::agent_dir().and_then(|dir| providers::connected(&dir, provider)).unwrap_or(false) && has_pi()
        }
    };
    settings.swoop.model.clone().filter(works).or(Some(agents_model(settings)).filter(works))
}

/// The model the agents run on, as `source/model`.
pub fn agents_model(settings: &Settings) -> String {
    match (&settings.agent.provider, &settings.agent.model) {
        (Some(provider), Some(model)) => format!("{provider}/{model}"),
        (_, model) => model.clone().unwrap_or_else(|| ps_agent::pi::DEFAULT_PI_MODEL.into()),
    }
}

fn save(app: &AppHandle, swoop: SwoopSettings) -> Result<(), String> {
    let settings = app.state::<AppState>().engine.update_settings(SettingsPatch { swoop: Some(swoop), ..Default::default() }).map_err(|error| error.to_string())?;
    let _ = app.emit("settings:changed", settings);
    Ok(())
}

#[tauri::command]
pub async fn swoop_ai_status(app: AppHandle) -> Result<Status, String> {
    run_blocking(move || {
        let state = app.state::<AppState>();
        let settings = state.engine.settings();
        Status { model: model(&settings, &state.data_dir), thinking: settings.swoop.thinking }
    })
    .await
}

/// Every source and its models. Asks each app, all at once (under a second). The user gives a
/// task to an agent by hand, so `agents` get every app they are signed in to.
#[tauri::command]
pub async fn swoop_ai_sources(app: AppHandle, agents: bool) -> Result<Vec<Source>, String> {
    run_blocking(move || {
        let state = app.state::<AppState>();
        let settings = state.engine.settings();
        std::thread::scope(|scope| {
            let apps = AiApp::ALL.map(|one| {
                let on = agents || settings.swoop.apps.iter().any(|id| id == one.id());
                scope.spawn(move || app_source(one, on))
            });
            let keys = key_sources(&settings, &state.data_dir);
            apps.into_iter().filter_map(|one| one.join().ok()).chain(keys).collect()
        })
    })
    .await
}

fn app_source(app: AiApp, on: bool) -> Source {
    let path = app.locate();
    let state = match &path {
        None => State::NotInstalled,
        Some(path) if !app.signed_in(path) => State::SignIn,
        Some(_) if on => State::Connected,
        Some(_) => State::Off,
    };
    let models = path.filter(|_| state == State::Connected).map(|path| app.models(&path)).unwrap_or_default();
    Source { id: app.id().into(), name: app.name().into(), state, app: true, from_env: false, site: Some(app.site()), models }
}

/// The user's keys, addresses and sign-ins that Pi runs. Without Pi they have no models yet.
fn key_sources(settings: &Settings, data_dir: &Path) -> Vec<Source> {
    let models = PiAgentConfig::from_settings(&settings.agent, data_dir).map(|config| ps_agent::pi::list_pi_models(&config)).unwrap_or_default();
    let known = providers::agent_dir().and_then(|dir| providers::list(&dir)).unwrap_or_default();
    let mut sources: Vec<Source> = known
        .into_iter()
        .filter(|one| one.saved || one.from_env)
        .map(|one| Source { id: one.id, name: one.name, state: State::Connected, app: false, from_env: one.from_env && !one.saved, site: None, models: Vec::new() })
        .collect();
    for model in models {
        let index = sources.iter().position(|one| one.id == model.provider).unwrap_or_else(|| {
            sources.push(Source { id: model.provider.clone(), name: model.provider.clone(), state: State::Connected, app: false, from_env: false, site: None, models: Vec::new() });
            sources.len() - 1
        });
        sources[index].models.push(AiModel {
            id: format!("{}/{}", model.provider, model.id),
            detail: None,
            levels: if model.thinking { PI_LEVELS.map(String::from).to_vec() } else { Vec::new() },
        });
    }
    sources
}

/// Lets Swoop use an app, or stops it.
#[tauri::command]
pub async fn swoop_ai_connect(app: AppHandle, id: String, on: bool) -> Result<(), String> {
    run_blocking(move || {
        let one = AiApp::from_id(&id).ok_or("Swoop doesn't know that app.")?;
        let state = app.state::<AppState>();
        let settings = state.engine.settings();
        let mut swoop = settings.swoop.clone();
        swoop.apps.retain(|other| *other != id);
        if on {
            let path = one.locate().ok_or_else(|| format!("{} isn't on this PC.", one.name()))?;
            if !one.signed_in(&path) {
                return Err(format!("Sign in to {} first.", one.name()));
            }
            swoop.apps.push(id);
            if model(&settings, &state.data_dir).is_none() {
                // One in the middle: the first is the most capable, and the one that costs most.
                let models = one.models(&path);
                swoop.model = models.get(models.len() / 2).map(|model| model.id.clone());
                swoop.thinking = Some("low".into());
            }
        }
        save(&app, swoop)
    })
    .await?
}

/// Opens the app's own sign-in in a console. Swoop never sees the account.
#[tauri::command]
pub async fn swoop_ai_sign_in(app: AppHandle, id: String) -> Result<(), String> {
    run_blocking(move || {
        let one = AiApp::from_id(&id).ok_or("Swoop doesn't know that app.")?;
        one.sign_in(&app.state::<AppState>().data_dir.join(ps_agent::pi::DEFAULT_WORKSPACE_DIR_NAME)).map_err(|error| error.to_string())
    })
    .await?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_app_the_user_did_not_connect_is_never_used() {
        let mut settings = Settings::default();
        settings.swoop.model = Some("claude-code/opus".into());
        settings.agent.model = Some("nobody/model".into());
        assert_eq!(model(&settings, Path::new("no-such-folder")), None);
    }
}
