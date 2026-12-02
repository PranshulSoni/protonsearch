//! Objective 17: how long each startup source scan takes on this PC, with the user's
//! real settings (read-only: the clipboard seed is skipped).
//!   cargo run --release -p ps-sources --example sources_timing

use std::time::Instant;

use ps_sources::*;

fn main() {
    let settings: ps_ipc::Settings =
        serde_json::from_slice(&std::fs::read(v2_data_dir().join("settings.json")).expect("settings.json"))
            .expect("settings");
    let db = v2_db_path();
    let time = |name: &str, f: &mut dyn FnMut() -> usize| {
        let started = Instant::now();
        let n = f();
        println!(
            "{name:<12} {:>7.0} ms  {n} items",
            started.elapsed().as_secs_f64() * 1000.0
        );
    };
    time("apps+icons", &mut || {
        apps::scan_with_icons(&default_icon_cache_dir()).0.len()
    });
    time("recent", &mut || recent::scan(Some(&db)).0.len());
    time("clipboard", &mut || {
        clipboard::list_recent(&db, clipboard::MAX_HISTORY_ITEMS as usize).len()
    });
    time("browser", &mut || {
        browser::scan_configured(&settings.privacy).0.len()
    });
    let roots: Vec<String> = settings
        .indexing
        .roots
        .iter()
        .filter(|r| r.enabled)
        .map(|r| r.path.clone())
        .collect();
    let mut repos = Vec::new();
    time("git find", &mut || {
        repos = roots
            .iter()
            .flat_map(|r| git::discover_repos(std::path::Path::new(r), 8, 100))
            .collect();
        repos.len()
    });
    for repo in &repos {
        let started = Instant::now();
        let n = git::scan_repo(repo).0.len();
        println!(
            "  git repo {:>6.0} ms  {n:>4} items  {}",
            started.elapsed().as_secs_f64() * 1000.0,
            repo.display()
        );
    }
    time("git total", &mut || git::scan_roots(&roots, &|| false).0.len());
    time("quicklinks", &mut || quicklinks::load(&db).len());
}
