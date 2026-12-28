//! Settings persistence and validation. OWNER: engine-core.

use ps_ipc::{IslandCardId, Settings, SettingsPatch};
use std::path::Path;

pub fn load(path: &Path) -> Settings {
    std::fs::read_to_string(path).ok().and_then(|raw| parse(&raw)).unwrap_or_default()
}

fn parse(raw: &str) -> Option<Settings> {
    let mut settings = serde_json::from_str::<Settings>(raw).ok()?;
    // Only files from when this card was Donna, an optional voice assistant, have a name for
    // her. It is the Swoop agent now and starts on; after the next save the user's choice holds.
    if raw.contains("\"assistantName\"") {
        for card in &mut settings.launcher.island.cards {
            card.enabled |= card.id == IslandCardId::Proton;
        }
    }
    Some(settings)
}

pub fn save(path: &Path, settings: &Settings) -> anyhow::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(settings)?)?;
    std::fs::rename(tmp, path)?;
    Ok(())
}

pub fn apply_patch(settings: &mut Settings, patch: &SettingsPatch) -> bool {
    settings.apply(patch)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_swoop_agent_turns_on_once_for_people_who_had_donna() {
        let on = |settings: &Settings| settings.launcher.island.cards.iter().any(|c| c.id == IslandCardId::Proton && c.enabled);
        let mut value = serde_json::to_value(Settings::default()).unwrap();
        for card in value["launcher"]["island"]["cards"].as_array_mut().unwrap() {
            card["enabled"] = (card["id"] != "proton").into();
        }
        assert!(!on(&parse(&value.to_string()).unwrap()), "turned off since then: stays off");
        value["assistantName"] = "Friday".into();
        assert!(on(&parse(&value.to_string()).unwrap()));
    }
}
