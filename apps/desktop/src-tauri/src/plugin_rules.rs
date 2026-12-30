//! Swoop's rules for plugins written by AI agents, checked when one is saved so the agent
//! gets the reasons and can fix them. The rules themselves are in plugin-store/AUTHORING.md.
//! ponytail: plain text matching, not a parser. It catches what agents get wrong, and isn't
//! a security boundary: the sandbox is.

use std::collections::BTreeMap;

use crate::plugins::Manifest;

/// (what the lowercased card.html must not contain, why)
const CARD: &[(&str, &str)] = &[
    ("<script src", "Scripts must be inline: external files are blocked."),
    ("<link", "Styles must be inline: external files are blocked."),
    ("@import", "Styles must be inline: external files are blocked."),
    ("<iframe", "Frames are blocked inside a card."),
    ("<form", "Forms don't submit in a card. Use inputs with a <button> and handle Enter yourself."),
    ("<h1", "Swoop already shows the plugin's logo and name above the card. Start with the content; use <h2> for sections."),
    ("font-family", "Don't set font-family: cards use Swoop's font."),
    ("position:fixed", "Don't use position: fixed: the card sizes to its content."),
    ("100vh", "Don't use viewport heights: the card sizes to its content."),
    ("backdrop-filter", "Swoop has its own liquid glass: add the class \"glass\" to a button, tile, list, segmented or toggle. backdrop-filter has nothing to blur here and makes the island slow."),
    ("outline:none", "Don't remove focus outlines: people use the keyboard."),
    ("outline:0", "Don't remove focus outlines: people use the keyboard."),
    ("<div onclick", "Use <button> for anything clickable, so the keyboard works."),
    ("<span onclick", "Use <button> for anything clickable, so the keyboard works."),
];

/// (a call or object a card can't use, what to use instead)
const CARD_CALLS: &[(&str, &str)] = &[
    ("fetch(", "A card can't use the network. Fetch in main.js or the program and get the result with swoop.call()."),
    ("xmlhttprequest", "A card can't use the network. Fetch in main.js or the program and get the result with swoop.call()."),
    ("websocket", "WebSockets aren't available. Poll from main.js with fetch."),
    ("localstorage", "localStorage isn't available. Use swoop.storage."),
    ("sessionstorage", "sessionStorage isn't available. Use swoop.storage."),
    ("indexeddb", "indexedDB isn't available. Use swoop.storage."),
    ("alert(", "alert, confirm and prompt don't work in a card. Show the message in the card."),
    ("confirm(", "alert, confirm and prompt don't work in a card. Show the message in the card."),
    ("prompt(", "alert, confirm and prompt don't work in a card. Show the message in the card."),
];

const MAIN_CALLS: &[(&str, &str)] = &[
    ("document.", "main.js has no page: `document` belongs in card.html."),
    ("window.", "main.js has no window. Use the swoop object."),
    ("localstorage", "localStorage isn't available. Use swoop.storage."),
    ("xmlhttprequest", "Use fetch."),
    ("websocket", "WebSockets aren't available. Poll with fetch."),
    ("require(", "main.js can't load packages. Write plain JavaScript."),
];

/// True when `code` uses `name` as a word of its own ("prefetch(" isn't "fetch(", and
/// "the window. Then" isn't "window.x").
fn uses(code: &str, name: &str) -> bool {
    code.match_indices(name).any(|(at, _)| {
        let word = |c: char| c.is_ascii_alphanumeric() || c == '_' || c == '$';
        let before = code[..at].chars().next_back();
        let after = code[at + name.len()..].chars().next();
        !before.is_some_and(word) && (!name.ends_with('.') || after.is_some_and(word))
    })
}

/// Browser names an element can't be found by: `name.textContent = "x"` changes the window's name.
fn taken_id(html: &str) -> bool {
    ["name", "status", "top", "parent", "self", "length", "event", "open", "close", "stop", "history", "location", "origin", "screen", "focus", "blur", "print", "find", "scroll"]
        .iter()
        .any(|id| html.contains(&format!("id=\"{id}\"")))
}

fn small_text(html: &str) -> bool {
    html.split("font-size:").skip(1).any(|rest| {
        let number: String = rest.chars().take_while(|c| c.is_ascii_digit() || *c == '.').collect();
        rest[number.len()..].starts_with("px") && number.parse::<f32>().is_ok_and(|px| px < 11.0)
    })
}

/// The SVG inside a data URI, percent- or base64-encoded.
pub fn svg(icon: &str) -> Option<String> {
    let (kind, body) = icon.strip_prefix("data:image/svg+xml")?.split_once(',')?;
    if kind.contains("base64") {
        use base64::Engine;
        return String::from_utf8(base64::engine::general_purpose::STANDARD.decode(body.trim()).ok()?).ok();
    }
    let (mut bytes, mut rest) = (Vec::new(), body.as_bytes());
    while let [first, tail @ ..] = rest {
        let code = (*first == b'%').then(|| tail.get(..2).and_then(|hex| u8::from_str_radix(std::str::from_utf8(hex).ok()?, 16).ok())).flatten();
        bytes.push(code.unwrap_or(*first));
        rest = if code.is_some() { &tail[2..] } else { tail };
    }
    String::from_utf8(bytes).ok()
}

/// What keeps a logo from looking right next to the others, at 20 px as well as at 48.
fn icon_problems(icon: &str) -> Vec<&'static str> {
    let Some(svg) = svg(icon).map(|svg| svg.to_lowercase().replace('\'', "\"")).filter(|svg| svg.contains("<svg") && svg.contains("</svg>")) else {
        return vec!["The icon must be an SVG: data:image/svg+xml, plus the URL-encoded SVG. See \"Logo\" in plugin_guide."];
    };
    let mut found = Vec::new();
    if svg.len() > 12 * 1024 {
        found.push("The icon is over 12 KB. Draw it with a few simple shapes.");
    }
    if !svg.contains("xmlns=\"http://www.w3.org/2000/svg\"") {
        found.push("The icon needs xmlns=\"http://www.w3.org/2000/svg\", or it doesn't show.");
    }
    if !svg.contains("viewbox=\"0 0 48 48\"") {
        found.push("The icon needs viewBox=\"0 0 48 48\".");
    }
    if !svg.split("<rect").skip(1).any(|rect| {
        let rect = rect.split('>').next().unwrap_or("");
        rect.contains(" rx=\"") && (rect.contains(" width=\"48\"") || rect.contains(" width=\"100%\""))
    }) {
        found.push("The icon needs a full background: <rect width=\"48\" height=\"48\" rx=\"11\" fill=\"...\"/>.");
    }
    if ["<text", "<image", "<foreignobject", "<script", "<style"].iter().any(|bad| svg.contains(bad)) {
        found.push("Draw the icon with shapes only: no text, letters, pictures or styles.");
    }
    let shapes: usize = ["<rect", "<path", "<circle", "<ellipse", "<polygon", "<polyline", "<line "].iter().map(|shape| svg.matches(shape).count()).sum();
    if !(2..=9).contains(&shapes) {
        found.push("The icon needs one clear symbol on its background, in at most a few shapes.");
    }
    found
}

/// A fixed path to somebody's own folder: "C:\Users\alex", also with other slashes. Not one built
/// from a variable, and not the folder everyone shares.
fn in_a_users_folder(code: &str) -> bool {
    let code = code.to_lowercase().replace("\\\\", "/").replace('\\', "/");
    code.match_indices(":/users/").any(|(at, start)| code[at + start.len()..].starts_with(|c: char| c.is_alphanumeric()) && !code[at + start.len()..].starts_with("public"))
}

/// Every rule the plugin breaks, in plain words; empty when it is fine.
pub fn problems(manifest: &Manifest, files: &BTreeMap<String, String>) -> Vec<&'static str> {
    let mut found = match &manifest.icon {
        None => vec!["Add an icon: every plugin has its own logo. See \"Logo\" in plugin_guide."],
        Some(icon) => icon_problems(icon),
    };
    found.extend(content_problems(manifest, files));
    found
}

/// The same without its logo, for a logo the user picked.
pub fn content_problems(manifest: &Manifest, files: &BTreeMap<String, String>) -> Vec<&'static str> {
    let mut found = Vec::new();
    if manifest.description.trim().is_empty() || manifest.description.chars().count() > 80 {
        found.push("Write a description of one short line (up to 80 characters) that says what to do.");
    }
    let text = |file: &Option<String>| file.as_ref().and_then(|name| files.get(name)).map(|body| body.to_lowercase().replace(": ", ":")).unwrap_or_default();
    let (main, card) = (text(&manifest.main), text(&manifest.card));
    found.extend(CARD.iter().filter(|(bad, _)| card.contains(bad)).map(|(_, why)| *why));
    found.extend(CARD_CALLS.iter().filter(|(bad, _)| uses(&card, bad)).map(|(_, why)| *why));
    if taken_id(&card) {
        found.push("An element's id is a name the browser uses itself (name, status, top, open, close, find...), so the script changes something else. Pick another id.");
    }
    if small_text(&card) {
        found.push("Text must be at least 11px.");
    }
    let sample = manifest.sample.clone().unwrap_or_default();
    if card.contains("swoop.onshow") && sample["show"].is_null() {
        found.push("Add example data for the picture Swoop takes: \"sample\": {\"show\": {...}} in the manifest, as swoop.onShow gets it.");
    }
    if manifest.card.is_none() && (sample["query"].as_str().is_none_or(str::is_empty) || !sample["results"].as_array().is_some_and(|rows| rows.iter().any(|row| row["title"].is_string()))) {
        found.push("Add an example for the picture Swoop takes: \"sample\": {\"query\": \"flip\", \"results\": [{\"title\": \"Heads\", \"subtitle\": \"...\"}]} in the manifest.");
    }
    if card.contains("swoop.call") && manifest.run.is_empty() && !main.contains("swoop.oncall") {
        found.push("The card uses swoop.call, so main.js must answer with swoop.onCall.");
    }
    if manifest.run.is_empty() {
        if card.contains("swoop.onshow") {
            found.push("swoop.onShow gets data from the plugin's own program, so the manifest needs run.");
        }
    } else {
        if !card.contains("swoop.onshow") && !card.contains("swoop.call") {
            found.push("The card never talks to the program. Use swoop.onShow for live data or swoop.call for actions.");
        }
        if main.contains("swoop.oncall") {
            found.push("With run, swoop.call goes to the program, so swoop.onCall in main.js never runs. Remove it.");
        }
        let script = |name: &str| [".py", ".ps1", ".js", ".mjs", ".cjs"].iter().any(|end| name.to_lowercase().ends_with(end)) && !name.contains(['/', '\\']);
        if manifest.run.iter().any(|part| script(part) && !manifest.files.contains(part)) {
            found.push("Every script named in run must also be listed in the manifest's files.");
        }
        let first = &manifest.run[0];
        if !["powershell", "python", "node"].contains(&first.to_ascii_lowercase().as_str()) && !manifest.files.contains(first) && !manifest.bundle.contains(first) {
            found.push("run must start with powershell, python, node, or a program listed in bundle: another PC doesn't have any other program.");
        }
        if manifest.files.iter().filter_map(|name| files.get(name)).any(|code| in_a_users_folder(code)) {
            found.push("The program has a path in one person's Windows folder (C:\\Users\\...), so it only works on this PC. Use SWOOP_DATA, SWOOP_FILES, or ask Windows for the folder (%USERPROFILE%, %LOCALAPPDATA%).");
        }
        if manifest.files.iter().filter_map(|name| files.get(name)).any(|code| code.to_lowercase().contains("install-module") || code.contains("pip install") || code.contains("winget install")) {
            found.push("The program installs things as it runs. Name Python packages in the list at the top of the script, and put anything else in bundle: Swoop packs both into the plugin.");
        }
        for name in manifest.files.iter().filter(|name| script(name)) {
            let code = files.get(name).map(|body| body.to_lowercase()).unwrap_or_default();
            let forever = ["while true", "while 1:", "while(true)", "while (true)", "while ($true)", "while($true)", "for (;;)"].iter().any(|start| code.contains(start));
            if forever && !["sleep", "wait", "readline", "stdin", "select", ".get(", "timeout"].iter().any(|pause| code.contains(pause)) {
                found.push("A loop that never pauses uses a whole processor core. Sleep in it, or wait for the next message.");
            }
            if code.contains("[console]::in.readlineasync") {
                found.push("[Console]::In.ReadLineAsync() blocks. Read with New-Object IO.StreamReader([Console]::OpenStandardInput()) as in plugin_guide.");
            }
        }
    }
    found.extend(MAIN_CALLS.iter().filter(|(bad, _)| uses(&main, bad)).map(|(_, why)| *why));
    if uses(&main, "fetch(") && !manifest.permissions.iter().any(|p| p == "network" || p == "local-network") {
        found.push("main.js uses fetch, so ask for the \"network\" permission.");
    }
    let mut seen = Vec::new();
    found.retain(|why| !seen.contains(why) && { seen.push(*why); true });
    found
}

/// A logo that follows the rules, for tests.
#[cfg(test)]
pub const ICON: &str = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 48'%3E%3Crect width='48' height='48' rx='11' fill='%233a4fd0'/%3E%3Ccircle cx='24' cy='24' r='12' fill='%23fff'/%3E%3C/svg%3E";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn logos_follow_the_rules_and_the_guides_own_one_does() {
        assert!(icon_problems(ICON).is_empty());
        let example = ps_agent::PLUGIN_GUIDE.split_once("```svg\n").unwrap().1.split("\n```").next().unwrap();
        use base64::Engine;
        let encoded = format!("data:image/svg+xml;base64,{}", base64::engine::general_purpose::STANDARD.encode(example));
        assert_eq!(icon_problems(&encoded), Vec::<&str>::new());
        for (from, to, word) in [
            ("viewBox='0 0 48 48'", "viewBox='0 0 24 24'", "viewBox"),
            (" xmlns='http://www.w3.org/2000/svg'", "", "xmlns"),
            ("%3Ccircle cx='24' cy='24' r='12' fill='%23fff'/%3E", "%3Ctext%3EA%3C/text%3E", "shapes only"),
            (" rx='11'", "", "background"),
        ] {
            assert!(icon_problems(&ICON.replace(from, to)).iter().any(|why| why.contains(word)), "{to}");
        }
        assert_eq!(icon_problems("data:image/png;base64,AAAA").len(), 1);
    }

    fn check(card: &str, main: &str, extra: &str) -> Vec<&'static str> {
        let manifest = serde_json::from_str(&format!(
            r#"{{"id":"x1","name":"X","version":"1.0.0","apiVersion":1,"main":"main.js","card":"card.html","icon":"{ICON}","description":"Type x."{extra}}}"#
        ))
        .unwrap();
        problems(&manifest, &BTreeMap::from([("card.html".into(), card.into()), ("main.js".into(), main.into())]))
    }

    #[test]
    fn good_plugins_pass_and_broken_rules_are_named() {
        let main = "// Open the window. Then prefetch(x)\nswoop.onCall(() => refetch());";
        assert_eq!(check("<div class=\"hero\"><span>1</span></div><script>swoop.call('x')</script>", main, ""), Vec::<&str>::new());
        for (card, main, word) in [
            ("<h1>X</h1>", "", "logo and name"),
            ("<style>p { font-size: 9px }</style>", "", "11px"),
            ("<p id=\"name\"></p>", "", "another id"),
            ("<div style=\"backdrop-filter: blur(9px)\">", "", "glass"),
            ("<script>await fetch('https://a.b')</script>", "", "main.js"),
            ("<button style=\"outline: none\">", "", "focus"),
            ("<script>swoop.call('x')</script>", "", "onCall"),
            ("", "const x = await fetch('https://a.b')", "network"),
            ("", "document.title", "no page"),
        ] {
            let found = check(card, main, "");
            assert!(found.len() == 1 && found[0].contains(word), "{card}{main}: {found:?}");
        }
        assert!(check("", "fetch('https://a.b')", r#","permissions":["network"]"#).is_empty());
    }

    #[test]
    fn a_program_is_checked_too() {
        let check = |card: &str, code: &str, files: &str| {
            let manifest = serde_json::from_str(&format!(
                r#"{{"id":"x1","name":"X","version":"1.0.0","apiVersion":1,"card":"card.html","icon":"{ICON}","description":"X.","run":["python","app.py"],"files":[{files}],"sample":{{"show":1}}}}"#
            ))
            .unwrap();
            problems(&manifest, &BTreeMap::from([("card.html".into(), card.into()), ("app.py".into(), code.into())]))
        };
        let (card, file) = ("<script>swoop.onShow(() => {})</script>", r#""app.py""#);
        assert_eq!(check(card, "while True:\n  time.sleep(1)", file), Vec::<&str>::new());
        for (card, code, files, word) in [("<p>x</p>", "", file, "never talks"), (card, "while True:\n  show()", file, "never pauses"), (card, "", "", "listed"),
            (card, r"open('C:\\Users\\alex\\notes.txt')", file, "Windows folder"), (card, "open('c:/Users/alex/x')", file, "Windows folder"), (card, "os.system('pip install mss')", file, "installs things")] {
            let found = check(card, code, files);
            assert!(found.len() == 1 && found[0].contains(word), "{card}{code}: {found:?}");
        }
        assert_eq!(check(card, r"open(r'C:\Users\Public\x'); open(home + '\\Users\\')", file), Vec::<&str>::new());
        let other = |bundle: &str| {
            let manifest = serde_json::from_str(&format!(r#"{{"id":"x1","name":"X","version":"1.0.0","apiVersion":1,"card":"card.html","icon":"{ICON}","description":"X.","run":["tool.exe"],"bundle":[{bundle}],"sample":{{"show":1}}}}"#)).unwrap();
            problems(&manifest, &BTreeMap::from([("card.html".into(), card.into())]))
        };
        assert!(other("")[0].contains("listed in bundle") && other(r#""tool.exe""#).is_empty());
    }

    #[test]
    fn the_guides_ready_made_layouts_follow_the_rules() {
        let layouts = ps_agent::PLUGIN_GUIDE.split_once("### Start from a layout").unwrap().1.split_once("### UI rules").unwrap().0;
        let cards: Vec<&str> = layouts.split("```html").skip(1).filter_map(|part| part.split("```").next()).collect();
        assert_eq!(cards.len(), 7);
        for card in cards {
            assert_eq!(check(card, "swoop.onCall(() => 1)", ""), Vec::<&str>::new(), "{card}");
        }
    }

    #[test]
    fn swoops_own_card_follows_the_rules() {
        let card = include_str!("../plugins/unit-converter/card.html");
        assert_eq!(check(card, "", ""), Vec::<&str>::new());
    }
}
