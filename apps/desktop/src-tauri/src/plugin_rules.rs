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

fn small_text(html: &str) -> bool {
    html.split("font-size:").skip(1).any(|rest| {
        let number: String = rest.chars().take_while(|c| c.is_ascii_digit() || *c == '.').collect();
        rest[number.len()..].starts_with("px") && number.parse::<f32>().is_ok_and(|px| px < 11.0)
    })
}

/// Every rule the plugin breaks, in plain words; empty when it is fine.
pub fn problems(manifest: &Manifest, files: &BTreeMap<String, String>) -> Vec<&'static str> {
    let mut found = Vec::new();
    if manifest.icon.is_none() {
        found.push("Add an icon: every plugin has its own logo.");
    }
    if manifest.description.trim().is_empty() || manifest.description.chars().count() > 80 {
        found.push("Write a description of one short line (up to 80 characters) that says what to do.");
    }
    let text = |file: &Option<String>| file.as_ref().and_then(|name| files.get(name)).map(|body| body.to_lowercase().replace(": ", ":")).unwrap_or_default();
    let (main, card) = (text(&manifest.main), text(&manifest.card));
    found.extend(CARD.iter().filter(|(bad, _)| card.contains(bad)).map(|(_, why)| *why));
    found.extend(CARD_CALLS.iter().filter(|(bad, _)| uses(&card, bad)).map(|(_, why)| *why));
    if small_text(&card) {
        found.push("Text must be at least 11px.");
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

#[cfg(test)]
mod tests {
    use super::*;

    fn check(card: &str, main: &str, extra: &str) -> Vec<&'static str> {
        let manifest = serde_json::from_str(&format!(
            r#"{{"id":"x1","name":"X","version":"1.0.0","apiVersion":1,"main":"main.js","card":"card.html","icon":"data:image/svg+xml,x","description":"Type x."{extra}}}"#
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
                r#"{{"id":"x1","name":"X","version":"1.0.0","apiVersion":1,"card":"card.html","icon":"data:image/svg+xml,x","description":"X.","run":["python","app.py"],"files":[{files}]}}"#
            ))
            .unwrap();
            problems(&manifest, &BTreeMap::from([("card.html".into(), card.into()), ("app.py".into(), code.into())]))
        };
        let (card, file) = ("<script>swoop.onShow(() => {})</script>", r#""app.py""#);
        assert_eq!(check(card, "while True:\n  time.sleep(1)", file), Vec::<&str>::new());
        for (card, code, files, word) in [("<p>x</p>", "", file, "never talks"), (card, "while True:\n  show()", file, "never pauses"), (card, "", "", "listed")] {
            let found = check(card, code, files);
            assert!(found.len() == 1 && found[0].contains(word), "{card}{code}: {found:?}");
        }
    }

    #[test]
    fn swoops_own_card_follows_the_rules() {
        let card = include_str!("../plugins/unit-converter/card.html");
        assert_eq!(check(card, "", ""), Vec::<&str>::new());
    }
}
