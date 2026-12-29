//! Themes: the look of the whole island and the app window. A theme is a few choices; the
//! interface works out every other colour from them and keeps text readable (src/lib/themes.ts).
//! Swoop's own are in plugins/themes.json, the user's in the plugins folder, so the running
//! app notices one made through `--mcp`.

use crate::plugins::{css_problem, is_hex, plugins_dir, valid_id};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const BUILTIN: &str = include_str!("../plugins/themes.json");
const FONTS: &[&str] = &["", "serif", "mono", "narrow", "hand"];
const CORNERS: &[&str] = &["", "soft", "square"];
const PATTERNS: &[&str] = &["", "stars", "glow", "grid", "lines", "dots", "grain"];
const MOST: usize = 60;

static LOCK: Mutex<()> = Mutex::new(());

#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Theme {
    /// Made from the name when empty.
    pub id: String,
    pub name: String,
    /// One colour, or two or three that blend from the top left to the bottom right.
    pub background: Vec<String>,
    pub text: String,
    pub accent: String,
    /// Colour of the light around the island.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub glow: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub pattern: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub font: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub corners: String,
    /// Each card keeps its own accent instead of the theme's.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub card_colors: bool,
    /// Extra styles, only inside the island.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub css: String,
    /// Made by the user or an AI, so it can be changed and removed.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub mine: bool,
}

#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Themes {
    /// Empty: Swoop's own look.
    pub current: String,
    pub list: Vec<Theme>,
}

fn file(data_dir: &Path) -> PathBuf {
    plugins_dir(data_dir).join("themes.json")
}

/// Swoop's own first, then the user's.
pub fn themes(data_dir: &Path) -> Themes {
    let mut saved = saved(data_dir);
    let mut list: Vec<Theme> = serde_json::from_str(BUILTIN).unwrap_or_default();
    list.append(&mut saved.list);
    if !list.iter().any(|theme| theme.id == saved.current) {
        saved.current.clear();
    }
    Themes { current: saved.current, list }
}

fn saved(data_dir: &Path) -> Themes {
    std::fs::read_to_string(file(data_dir)).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

fn save(data_dir: &Path, themes: &Themes) -> Result<(), String> {
    std::fs::create_dir_all(plugins_dir(data_dir)).map_err(|e| e.to_string())?;
    let part = plugins_dir(data_dir).join("themes.json.part");
    std::fs::write(&part, serde_json::to_vec_pretty(themes).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    std::fs::rename(part, file(data_dir)).map_err(|e| e.to_string())
}

/// Puts a theme on, by id or name. Empty (or "swoop") goes back to Swoop's own look.
pub fn put_on(data_dir: &Path, wanted: &str) -> Result<Themes, String> {
    let _lock = LOCK.lock().map_err(|e| e.to_string())?;
    let wanted = wanted.trim();
    let current = if wanted.is_empty() || wanted.eq_ignore_ascii_case("swoop") {
        String::new()
    } else {
        let all = themes(data_dir).list;
        // The newest wins when two share a name.
        let found = all.iter().find(|t| t.id == wanted).or_else(|| all.iter().rev().find(|t| t.name.eq_ignore_ascii_case(wanted)));
        found
            .map(|theme| theme.id.clone())
            .ok_or_else(|| format!("There is no theme \"{wanted}\". The themes: {}.", all.iter().map(|t| t.id.as_str()).collect::<Vec<_>>().join(", ")))?
    };
    save(data_dir, &Themes { current, ..saved(data_dir) })?;
    Ok(themes(data_dir))
}

/// Adds a theme, or changes the user's one with the same id, and puts it on.
pub fn make(data_dir: &Path, mut theme: Theme) -> Result<Themes, String> {
    let _lock = LOCK.lock().map_err(|e| e.to_string())?;
    theme.name = theme.name.trim().chars().filter(|c| !c.is_control()).take(24).collect();
    if theme.name.is_empty() {
        return Err("Give the theme a name.".into());
    }
    if !(1..=3).contains(&theme.background.len()) {
        return Err("background must be a list of 1 to 3 colours, such as [\"#0b1030\", \"#261450\"].".into());
    }
    let colours = theme.background.iter_mut().map(|c| ("background", c)).chain([("text", &mut theme.text), ("accent", &mut theme.accent), ("glow", &mut theme.glow)]);
    for (field, colour) in colours {
        *colour = colour.trim().to_lowercase();
        if !(is_hex(colour) || (field == "glow" && colour.is_empty())) {
            return Err(format!("{field} must be a colour like #ff6b7f."));
        }
    }
    for (field, value, known) in [("font", &theme.font, FONTS), ("corners", &theme.corners, CORNERS), ("pattern", &theme.pattern, PATTERNS)] {
        if !known.contains(&value.as_str()) {
            return Err(format!("{field} must be {}, or empty.", known[1..].join(", ")));
        }
    }
    if let Some(problem) = css_problem(&theme.css) {
        return Err(problem.into());
    }
    theme.mine = true;
    if theme.id.is_empty() {
        theme.id = slug(&theme.name);
    }
    if !valid_id(&theme.id) {
        return Err("The theme id must be 2-40 lowercase letters, digits or dashes.".into());
    }
    if themes(data_dir).list.iter().any(|t| !t.mine && t.id == theme.id) {
        theme.id = format!("my-{}", theme.id);
    }
    let mut saved = saved(data_dir);
    saved.current = theme.id.clone();
    match saved.list.iter().position(|t| t.id == theme.id) {
        Some(at) => saved.list[at] = theme,
        None if saved.list.len() >= MOST => return Err(format!("Swoop keeps up to {MOST} of your themes. Remove one first.")),
        None => saved.list.push(theme),
    }
    save(data_dir, &saved)?;
    Ok(themes(data_dir))
}

/// Removes one of the user's own themes.
pub fn remove(data_dir: &Path, id: &str) -> Result<Themes, String> {
    let _lock = LOCK.lock().map_err(|e| e.to_string())?;
    let mut saved = saved(data_dir);
    let before = saved.list.len();
    saved.list.retain(|theme| theme.id != id);
    if saved.list.len() == before {
        return Err(format!("You have no theme \"{id}\" of your own."));
    }
    save(data_dir, &saved)?;
    Ok(themes(data_dir))
}

/// "Rainy Tokyo!" -> "rainy-tokyo". A name without Latin letters gets a number of its own.
fn slug(name: &str) -> String {
    let words: Vec<String> = name.to_lowercase().split(|c: char| !c.is_ascii_alphanumeric()).filter(|w| !w.is_empty()).map(str::to_owned).collect();
    let id = words.join("-");
    if id.len() >= 2 {
        id
    } else {
        format!("theme-{:x}", name.bytes().fold(5381u32, |hash, byte| hash.wrapping_mul(33) ^ u32::from(byte)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn theme(json: &str) -> Theme {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn themes_are_checked_kept_and_put_on() {
        let data = std::env::temp_dir().join(format!("swoop-themes-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&data);
        let own = themes(&data);
        assert!(own.current.is_empty() && own.list.len() >= 10);
        // Swoop's own themes pass the checks everyone else's do.
        for mut builtin in own.list.clone() {
            builtin.id = String::new();
            make(&data, builtin).unwrap();
        }
        assert_eq!(themes(&data).list.len(), own.list.len() * 2);
        assert_eq!(put_on(&data, "Midnight").unwrap().current, "my-midnight", "the user's own wins over the same name");

        let made = make(&data, theme(r##"{"name":" Rainy Tokyo! ","background":["#101820"],"text":"#FFFFFF","accent":"#ff3366"}"##)).unwrap();
        assert_eq!(made.current, "rainy-tokyo");
        assert_eq!(made.list.last().unwrap().text, "#ffffff");
        let again = make(&data, theme(r##"{"name":"Rainy Tokyo","background":["#202830"],"text":"#ffffff","accent":"#ff3366"}"##)).unwrap();
        assert_eq!(again.list.len(), made.list.len(), "same name: changed, not added");
        assert!(make(&data, theme(r##"{"name":"東京","background":["#202830"],"text":"#ffffff","accent":"#ff3366"}"##)).unwrap().current.starts_with("theme-"));

        for bad in [
            r##"{"name":"x","background":[],"text":"#ffffff","accent":"#ffffff"}"##,
            r##"{"name":"","background":["#000000"],"text":"#ffffff","accent":"#ffffff"}"##,
            r##"{"name":"xy","background":["black"],"text":"#ffffff","accent":"#ffffff"}"##,
            r##"{"name":"xy","background":["#000000"],"text":"#ffffff","accent":"#ffffff","font":"Papyrus"}"##,
            r##"{"name":"xy","background":["#000000"],"text":"#ffffff","accent":"#ffffff","css":"a{background:url(http://x)}"}"##,
        ] {
            assert!(make(&data, theme(bad)).is_err(), "{bad}");
        }
        assert!(put_on(&data, "nope").unwrap_err().contains("midnight"));
        assert!(remove(&data, "midnight").is_err(), "Swoop's own stay");
        assert!(put_on(&data, "rainy-tokyo").is_ok());
        assert!(remove(&data, "rainy-tokyo").unwrap().current.is_empty(), "back to Swoop's look");
        let _ = std::fs::remove_dir_all(&data);
    }
}
