//! A plugin's own program (`run` in its manifest): any language, with the user's full access
//! to the PC. Swoop only starts it, stops it and carries messages between it and the card,
//! one JSON object per line:
//!   to the program:   {"config": {...}} first, then {"id": 1, "call": "name", "args": ...}
//!   from the program: {"id": 1, "value": ...} or {"id": 1, "error": "..."}, and {"show": ...}
//! It starts when its card opens and stops a minute after the island closes, unless its
//! manifest says `background`. The user approves it by turning the plugin on.

use std::collections::{BTreeMap, HashMap, VecDeque};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use crate::image;
use crate::plugin_log;
use crate::plugins::{self, PluginInfo};

const CALL_TIMEOUT: Duration = Duration::from_secs(if cfg!(test) { 3 } else { 15 });
const IDLE_STOP: Duration = Duration::from_secs(60);
const STABLE_AFTER: Duration = Duration::from_secs(60);
const MAX_CRASHES: u32 = 3;
const MAX_LINE_BYTES: u64 = 1024 * 1024;
const TAIL_LINES: usize = 20;

type Answer = Result<Value, String>;

struct Program {
    /// Lines for the program's input; None once it is told to stop.
    input: Mutex<Option<Sender<String>>>,
    waiting: Mutex<HashMap<u64, Sender<Answer>>>,
    next_id: AtomicU64,
    /// The last thing it showed, so a card opens with data already on it.
    shown: Mutex<Option<Value>>,
    /// Its latest error output, for the message when it stops.
    tail: Mutex<VecDeque<String>>,
    used: Mutex<Instant>,
    started: Instant,
    stopping: AtomicBool,
    background: bool,
    /// Setting values the log must not show.
    private: Vec<(String, String)>,
    pid: u32,
    /// Changes when the plugin's files, manifest or settings do.
    key: String,
    job: job::Job,
}

#[derive(Default)]
struct State {
    running: HashMap<String, Arc<Program>>,
    /// Crashes in a row, per plugin and key: an updated plugin gets a fresh start.
    crashes: HashMap<String, (String, u32)>,
    closed: bool,
}

/// What the app is told: (plugin id, event, data). Events are "show" and "stopped".
type Notify = Box<dyn Fn(&str, &str, Value) + Send + Sync>;

pub struct Programs {
    data_dir: PathBuf,
    notify: Notify,
    state: Mutex<State>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

impl Programs {
    pub fn new(data_dir: PathBuf, notify: Notify) -> Arc<Self> {
        Arc::new(Self { data_dir, notify, state: Mutex::default() })
    }

    /// The card opened: starts the program if needed and returns what it last showed.
    pub fn open(self: &Arc<Self>, id: &str) -> Result<Option<Value>, String> {
        // The card can hear about an update before `sync` has stopped the old program.
        let current = plugins::list(&self.data_dir).into_iter().find(|p| p.manifest.id == id).map(|p| self.key(&p));
        let old = lock(&self.state).running.get(id).is_some_and(|program| Some(&program.key) != current.as_ref());
        if old {
            self.stop(id);
        }
        let program = self.start(id)?;
        let shown = lock(&program.shown).clone();
        Ok(shown)
    }

    /// Asks the program something and waits for its answer.
    pub fn call(self: &Arc<Self>, id: &str, name: &str, args: Value) -> Answer {
        let program = self.start(id)?;
        let call = program.next_id.fetch_add(1, Ordering::Relaxed);
        let (send, receive) = channel();
        lock(&program.waiting).insert(call, send);
        let sent = lock(&program.input).as_ref().is_some_and(|input| input.send(json!({"id": call, "call": name, "args": args}).to_string()).is_ok());
        let answer = if sent { receive.recv_timeout(CALL_TIMEOUT).ok() } else { Some(Err("The plugin is stopping. Try again.".into())) };
        lock(&program.waiting).remove(&call);
        let answer = answer.unwrap_or_else(|| Err("This is taking too long. Try again.".into()));
        if let Err(error) = &answer {
            self.log(id, &program, &format!("Call \"{name}\" failed: {error}"));
        }
        answer
    }

    fn log(&self, id: &str, program: &Program, text: &str) {
        plugin_log::write(&self.data_dir, id, &program.private, text);
    }

    /// The user asked to try again after it kept stopping.
    pub fn restart(self: &Arc<Self>, id: &str) -> Result<Option<Value>, String> {
        self.stop(id);
        lock(&self.state).crashes.remove(id);
        self.open(id)
    }

    /// Stops a program and waits for it to be gone, so its files can be deleted.
    pub fn stop(&self, id: &str) {
        let program = lock(&self.state).running.remove(id);
        if let Some(program) = program {
            program.stop();
            program.job.wait_empty(Duration::from_millis(1200));
            program.job.kill();
            program.job.wait_empty(Duration::from_secs(2));
        }
    }

    /// Swoop is closing: end everything now. The job objects do the same if it crashes.
    pub fn close(&self) {
        let mut state = lock(&self.state);
        state.closed = true;
        for program in state.running.drain().map(|(_, program)| program) {
            program.stopping.store(true, Ordering::Relaxed);
            program.job.kill();
        }
    }

    /// After plugins changed: stops programs that are off, gone or changed, and starts the
    /// background ones.
    pub fn sync(self: &Arc<Self>) {
        let wanted: HashMap<String, (String, bool)> = plugins::list(&self.data_dir)
            .into_iter()
            .filter(|p| p.enabled && p.runnable && !p.manifest.run.is_empty())
            .map(|p| (p.manifest.id.clone(), (self.key(&p), p.manifest.background)))
            .collect();
        let stale: Vec<String> = lock(&self.state)
            .running
            .iter()
            .filter(|(id, program)| wanted.get(*id).is_none_or(|(key, _)| *key != program.key))
            .map(|(id, _)| id.clone())
            .collect();
        for id in stale {
            self.stop(&id);
        }
        for (id, _) in wanted.iter().filter(|(_, (_, background))| *background) {
            let _ = self.start(id);
        }
    }

    /// Packs the plugins that aren't yet, and moves their programs into their images.
    pub fn pack(self: &Arc<Self>) {
        if image::convert(&self.data_dir) {
            self.sync();
        }
    }

    /// Every few seconds: stops programs nobody has looked at for a minute.
    pub fn sweep(&self, island_open: bool) {
        let idle: Vec<String> = lock(&self.state)
            .running
            .iter()
            .filter(|(_, program)| {
                let mut used = lock(&program.used);
                if island_open {
                    *used = Instant::now();
                }
                !program.background && used.elapsed() > IDLE_STOP
            })
            .map(|(id, _)| id.clone())
            .collect();
        for id in idle {
            self.stop(&id);
        }
    }

    fn key(&self, plugin: &PluginInfo) -> String {
        let saved = std::fs::metadata(plugins::file_path(&self.data_dir, &plugin.manifest.id, "manifest.json")).and_then(|m| m.modified()).ok();
        json!([plugin.manifest, plugin.config, format!("{saved:?}")]).to_string()
    }

    fn start(self: &Arc<Self>, id: &str) -> Result<Arc<Program>, String> {
        let mut state = lock(&self.state);
        if let Some(program) = state.running.get(id) {
            *lock(&program.used) = Instant::now();
            return Ok(program.clone());
        }
        if state.closed {
            return Err("Swoop is closing.".into());
        }
        let plugin = plugins::list(&self.data_dir)
            .into_iter()
            .find(|p| p.manifest.id == id && p.enabled && p.runnable && !p.manifest.run.is_empty())
            .ok_or("This plugin isn't running.")?;
        let key = self.key(&plugin);
        if state.crashes.get(id).is_some_and(|(crashed, count)| *crashed == key && *count >= MAX_CRASHES) {
            return Err(format!("{} keeps stopping.", plugin.manifest.name));
        }
        let private = plugin_log::private(&plugin);
        let spawned = command(&self.data_dir, &plugin).and_then(|mut command| {
            command.spawn().map_err(|e| {
                if e.kind() == std::io::ErrorKind::NotFound {
                    format!("This plugin needs {}, which isn't on this PC.", plugin.manifest.run[0])
                } else {
                    format!("The plugin's program couldn't start: {e}.")
                }
            })
        });
        let mut child = spawned.inspect_err(|error| plugin_log::write(&self.data_dir, id, &private, error))?;
        // ponytail: a child it starts in its first instant could miss the job; creating it
        // suspended would close that gap.
        let job = job::Job::holding(&child).inspect_err(|_| drop(child.kill()))?;
        let (input, lines) = channel::<String>();
        let _ = input.send(json!({ "config": plugin.config }).to_string());
        let mut stdin = child.stdin.take().ok_or("The plugin's program has no input.")?;
        std::thread::spawn(move || {
            for line in lines {
                if stdin.write_all(line.as_bytes()).and_then(|_| stdin.write_all(b"\n")).and_then(|_| stdin.flush()).is_err() {
                    break;
                }
            }
        });
        let program = Arc::new(Program {
            input: Mutex::new(Some(input)),
            waiting: Mutex::default(),
            next_id: AtomicU64::new(1),
            shown: Mutex::default(),
            tail: Mutex::default(),
            used: Mutex::new(Instant::now()),
            started: Instant::now(),
            stopping: AtomicBool::new(false),
            background: plugin.manifest.background,
            private,
            pid: child.id(),
            key,
            job,
        });
        state.running.insert(id.to_owned(), program.clone());
        let _ = std::fs::write(pid_file(&self.data_dir, id), program.pid.to_string());
        self.log(id, &program, &format!("Program started (process {}).", program.pid));
        if let Some(errors) = child.stderr.take() {
            let (programs, id, program) = (self.clone(), id.to_owned(), program.clone());
            std::thread::spawn(move || {
                let mut errors = BufReader::new(errors);
                while let Some(line) = read_line(&mut errors) {
                    programs.note(&id, &program, line);
                }
            });
        }
        let (programs, id, watched) = (self.clone(), id.to_owned(), program.clone());
        std::thread::spawn(move || programs.listen(&id, &watched, child));
        Ok(program)
    }

    /// Reads what the program says until it ends, then tidies up.
    fn listen(self: &Arc<Self>, id: &str, program: &Arc<Program>, mut child: Child) {
        let mut told = Instant::now() - Duration::from_secs(1);
        if let Some(output) = child.stdout.take() {
            let mut output = BufReader::new(output);
            while let Some(line) = read_line(&mut output) {
                let Ok(Value::Object(mut message)) = serde_json::from_str::<Value>(&line) else {
                    self.note(id, program, line);
                    continue;
                };
                if let Some(call) = message.get("id").and_then(Value::as_u64) {
                    if let Some(waiting) = lock(&program.waiting).remove(&call) {
                        let _ = waiting.send(match message.remove("error") {
                            Some(Value::String(error)) => Err(error),
                            Some(error) => Err(error.to_string()),
                            None => Ok(message.remove("value").unwrap_or(Value::Null)),
                        });
                    }
                }
                if let Some(data) = message.remove("show") {
                    if lock(&program.shown).replace(data.clone()).is_none() {
                        self.log(id, program, &format!("First data shown: {data}"));
                    }
                    // A program that floods Swoop is slowed down instead.
                    std::thread::sleep(Duration::from_millis(33).saturating_sub(told.elapsed()));
                    told = Instant::now();
                    (self.notify)(id, "show", data);
                }
            }
        }
        // Its output is closed: let it finish, then make sure nothing is left.
        program.job.wait_empty(Duration::from_secs(1));
        program.job.kill();
        let status = child.wait();
        let clean = status.as_ref().is_ok_and(|status| status.success());
        if std::fs::read_to_string(pid_file(&self.data_dir, id)).is_ok_and(|pid| pid == program.pid.to_string()) {
            let _ = std::fs::remove_file(pid_file(&self.data_dir, id));
        }
        let mut state = lock(&self.state);
        if state.running.get(id).is_some_and(|current| Arc::ptr_eq(current, program)) {
            state.running.remove(id);
        }
        let unanswered: Vec<_> = lock(&program.waiting).drain().map(|(_, waiting)| waiting).collect();
        if program.stopping.load(Ordering::Relaxed) {
            for waiting in unanswered {
                let _ = waiting.send(Err("The plugin stopped.".into()));
            }
            self.log(id, program, "Program stopped by Swoop.");
            return;
        }
        let failed = !clean || !unanswered.is_empty();
        let code = status.ok().and_then(|status| status.code()).unwrap_or(-1);
        self.log(id, program, &format!("Program ended by itself with exit code {code}{}.", if unanswered.is_empty() { "" } else { " while the card waited for an answer" }));
        let count = match state.crashes.remove(id) {
            // Running well for a while makes up for earlier crashes.
            Some((key, count)) if key == program.key && program.started.elapsed() < STABLE_AFTER => count,
            _ => 0,
        } + u32::from(failed);
        state.crashes.insert(id.to_owned(), (program.key.clone(), count));
        drop(state);
        // Its last words usually name the problem.
        let last = lock(&program.tail).iter().rev().find(|line| !line.trim().is_empty()).cloned();
        let reason = last.as_ref().map_or("The plugin's program stopped.".to_owned(), |line| format!("The plugin's program stopped: {}", line.trim()));
        for waiting in unanswered {
            let _ = waiting.send(Err(reason.clone()));
        }
        if count >= MAX_CRASHES {
            (self.notify)(id, "stopped", json!(last.unwrap_or("It didn't say why.".into())));
        } else if failed && (program.background || lock(&program.used).elapsed() < IDLE_STOP) {
            std::thread::sleep(Duration::from_secs(2));
            let _ = self.start(id);
        }
    }
}

/// Holds the process id while a plugin's program runs, for `status` in another process.
fn pid_file(data_dir: &Path, id: &str) -> PathBuf {
    plugins::program_data(data_dir, id).with_extension("pid")
}

pub fn running(data_dir: &Path, id: &str) -> Option<u32> {
    let pid = std::fs::read_to_string(pid_file(data_dir, id)).ok()?.parse().ok()?;
    job::alive(pid).then_some(pid)
}

/// How a plugin is doing, for the agent that wrote it. Also works from `Swoop.exe --mcp`: an
/// approved program that isn't running is started for a few seconds to see what it does.
pub fn status(data_dir: &Path, id: &str) -> Result<Value, String> {
    let plugin = plugins::list(data_dir).into_iter().find(|p| p.manifest.id == id).ok_or("Unknown plugin.")?;
    let has_program = !plugin.manifest.run.is_empty();
    let mut answer = json!({"id": id, "version": plugin.manifest.version, "enabled": plugin.enabled, "issues": plugin.issues});
    if has_program {
        let was_running = running(data_dir, id).is_some();
        answer["running"] = json!(was_running);
        if plugin.enabled && plugin.runnable && !was_running {
            let programs = Programs::new(data_dir.to_owned(), Box::new(|_, _, _| {}));
            let mut result = "It ran, but showed no data within 8 seconds.".to_owned();
            match programs.start(id) {
                Err(error) => result = error,
                Ok(program) => {
                    let until = Instant::now() + Duration::from_secs(8);
                    while Instant::now() < until {
                        std::thread::sleep(Duration::from_millis(100));
                        if let Some(data) = lock(&program.shown).as_ref() {
                            result = format!("It ran and showed {}", data.to_string().chars().take(500).collect::<String>());
                            break;
                        }
                        if !lock(&programs.state).running.contains_key(id) {
                            result = "It ended by itself. See the log.".into();
                            break;
                        }
                    }
                    programs.stop(id);
                    // Its last log line is written as it ends.
                    std::thread::sleep(Duration::from_millis(200));
                }
            }
            programs.close();
            answer["test_run"] = json!(result);
        }
    }
    if !plugin.enabled {
        answer["next"] = json!("It is off, so it can't run yet. The user turns it on in Swoop > Plugins.");
    }
    answer["log"] = json!(plugin_log::tail(data_dir, id, 40));
    Ok(answer)
}

impl Programs {
    /// Output that isn't a message: errors, warnings, debugging.
    fn note(&self, id: &str, program: &Program, line: String) {
        self.log(id, program, &format!("Output: {line}"));
        // A program that floods the log is slowed down instead.
        std::thread::sleep(Duration::from_millis(5));
        program.note(line);
    }
}

impl Program {
    /// Closes its input, which a well-written program takes as the end.
    fn stop(&self) {
        self.stopping.store(true, Ordering::Relaxed);
        lock(&self.input).take();
    }

    fn note(&self, line: String) {
        let mut tail = lock(&self.tail);
        if tail.len() == TAIL_LINES {
            tail.pop_front();
        }
        tail.push_back(line.chars().take(300).collect());
    }
}

/// One line without its ending; None at the end or when a line is absurdly long.
fn read_line(from: &mut impl BufRead) -> Option<String> {
    let mut line = Vec::new();
    let read = from.by_ref().take(MAX_LINE_BYTES).read_until(b'\n', &mut line).ok()?;
    if read == 0 || (read as u64 == MAX_LINE_BYTES && line.last() != Some(&b'\n')) {
        return None;
    }
    Some(String::from_utf8_lossy(&line).trim_start_matches('\u{feff}').trim_end().to_owned())
}

/// An installed program: on the path, or where its installer puts it (`(variable, folder)`),
/// since a path that changed while Swoop runs isn't seen until Swoop restarts.
pub fn find(name: &str, places: &[(&str, &str)]) -> Option<PathBuf> {
    let known = places.iter().filter_map(|(variable, folder)| Some(Path::new(&std::env::var_os(variable)?).join(folder)));
    std::env::split_paths(&std::env::var_os("PATH")?).chain(known).map(|dir| dir.join(name)).find(|path| path.is_file())
}

pub fn uv() -> Option<PathBuf> {
    find("uv.exe", &[("USERPROFILE", ".local/bin"), ("LOCALAPPDATA", "Microsoft/WinGet/Links")])
}

/// Python and the arguments before a script. uv comes first: it fetches Python and the
/// packages a script lists at its top.
fn python() -> Option<(PathBuf, &'static [&'static str])> {
    if let Some(uv) = uv() {
        return Some((uv, &["run", "--quiet", "--no-project"]));
    }
    if let Some(py) = find("py.exe", &[]) {
        return Some((py, &["-3"]));
    }
    // Not the stand-in Windows puts on the path, which only opens the Microsoft Store.
    find("python.exe", &[]).filter(|path| !path.display().to_string().contains("WindowsApps")).map(|path| (path, &[] as &[&str]))
}

pub fn node() -> Option<PathBuf> {
    find("node.exe", &[("ProgramFiles", "nodejs")])
}

/// The languages a plugin's `run` can name, and whether this PC has them.
pub fn languages() -> Value {
    json!({
        "powershell": "ready",
        "python": match python() {
            Some((path, _)) if path.ends_with("uv.exe") => "ready, with packages",
            Some(_) => "ready, without packages",
            None => "not installed: Swoop offers to install it on the card",
        },
        "node": if node().is_some() { "ready, without packages" } else { "not installed: Swoop offers to install it on the card" },
    })
}

/// Installs the language a plugin is missing, after the user clicked Install.
pub fn install_language(name: &str) -> Result<(), String> {
    let package = match name {
        "Python" => "astral-sh.uv",
        "Node" => "OpenJS.NodeJS.LTS",
        _ => return Err("Swoop can't install that.".into()),
    };
    let mut command = Command::new("winget");
    command.args(["install", "--id", package, "-e", "--silent", "--accept-package-agreements", "--accept-source-agreements"]).stdin(Stdio::null());
    no_window(&mut command);
    let output = command.output().map_err(|_| "Windows' installer (winget) isn't on this PC. Get App Installer from the Microsoft Store.")?;
    if if name == "Python" { python().is_some() } else { node().is_some() } {
        // Windows gives a new PATH only to programs started later, and Swoop's agent needs Node too.
        if let Some(folder) = node().filter(|_| name == "Node").as_deref().and_then(Path::parent) {
            let path = std::env::var_os("PATH").unwrap_or_default();
            if let Ok(joined) = std::env::join_paths(std::iter::once(folder.to_path_buf()).chain(std::env::split_paths(&path))) {
                std::env::set_var("PATH", joined);
            }
        }
        return Ok(());
    }
    let text = String::from_utf8_lossy(&output.stdout).into_owned();
    let last = text.lines().map(str::trim).rfind(|line| !line.is_empty()).unwrap_or("no reason given");
    Err(format!("{name} couldn't be installed: {last}"))
}

pub fn no_window(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    command.creation_flags(CREATE_NO_WINDOW);
}

/// The command line for a plugin's `run`. Its folder for data is the working folder, not the
/// plugin's own, which an update has to be able to replace.
fn command(data_dir: &Path, plugin: &PluginInfo) -> Result<Command, String> {
    let manifest = &plugin.manifest;
    let image = image::folder(data_dir, manifest);
    let packed = |file: &str| image.as_ref().map(|image| image.join(file)).filter(|path| path.is_file());
    let mut own: BTreeMap<&str, PathBuf> =
        manifest.files.iter().map(|file| (file.as_str(), plugins::file_path(data_dir, &manifest.id, file))).collect();
    if let Some(image) = &image {
        own.extend(manifest.bundle.iter().map(|name| (name.as_str(), image.join(name))));
    }
    let args: Vec<String> = manifest.run[1..]
        .iter()
        .map(|arg| own.get(arg.as_str()).map_or_else(|| arg.clone(), |path| path.display().to_string()))
        .collect();
    let mut command = match manifest.run[0].to_ascii_lowercase().as_str() {
        "powershell" => {
            // Text in and out as UTF-8, which Windows PowerShell doesn't do by itself.
            let quoted = args.iter().map(|arg| format!("'{}'", arg.replace('\'', "''"))).collect::<Vec<_>>().join(" ");
            let script = format!("[Console]::InputEncoding = [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false; & {quoted}; exit $LASTEXITCODE");
            let mut command = Command::new("powershell.exe");
            command.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", &script]);
            command
        }
        // PluginCard.tsx turns these two messages into an Install button.
        "node" => {
            let mut command = Command::new(packed("node.exe").or_else(node).ok_or("This plugin needs Node, which isn't on this PC.")?);
            command.args(&args);
            command
        }
        "python" => {
            let own: Option<(PathBuf, &[&str])> = packed("python/python.exe").map(|exe| (exe, &["-s"] as _));
            let (exe, first) = own.clone().or_else(python).ok_or("This plugin needs Python, which isn't on this PC.")?;
            let mut command = Command::new(exe);
            if own.is_some() {
                // Settings for another Python on this PC would break this one.
                command.env_remove("PYTHONHOME").env_remove("PYTHONPATH");
            }
            command.args(first).args(&args).env("PYTHONUNBUFFERED", "1").env("PYTHONUTF8", "1");
            command
        }
        _ => {
            let mut command = Command::new(own.get(manifest.run[0].as_str()).cloned().unwrap_or_else(|| manifest.run[0].clone().into()));
            command.args(&args);
            command
        }
    };
    let folder = plugins::program_data(data_dir, &manifest.id);
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    if let Some(image) = image {
        // So that "ffmpeg" finds the ffmpeg.exe it brought.
        let path = std::env::var_os("PATH").unwrap_or_default();
        if let Ok(path) = std::env::join_paths(std::iter::once(image.clone()).chain(std::env::split_paths(&path))) {
            command.env("PATH", path);
        }
        command.env("SWOOP_FILES", image);
    }
    command.current_dir(&folder).env("SWOOP_DATA", &folder).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    no_window(&mut command);
    Ok(command)
}

/// Sees that a plugin's program starts, with an empty folder for its data and beside the one that
/// may be running. Only for a plugin the user turned on.
pub fn trial(data_dir: &Path, plugin: &PluginInfo) -> Result<(), String> {
    let folder = data_dir.join("plugin-staging").join(format!("{}-trial", plugin.manifest.id));
    let _ = std::fs::remove_dir_all(&folder);
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let result = (|| {
        let mut child = command(data_dir, plugin)?.current_dir(&folder).env("SWOOP_DATA", &folder).spawn().map_err(|e| format!("Its program couldn't start: {e}."))?;
        let job = job::Job::holding(&child).inspect_err(|_| drop(child.kill()))?;
        let mut input = child.stdin.take().ok_or("Its program has no input.")?;
        let _ = writeln!(input, "{}", json!({ "config": plugin.config })).and_then(|()| input.flush());
        let (tell, told) = channel();
        if let Some(output) = child.stdout.take() {
            std::thread::spawn(move || {
                let mut output = BufReader::new(output);
                while let Some(line) = read_line(&mut output) {
                    let _ = tell.send(line);
                }
            });
        }
        let errors = child.stderr.take().map(|mut errors| {
            std::thread::spawn(move || {
                let mut text = Vec::new();
                let _ = errors.read_to_end(&mut text);
                String::from_utf8_lossy(&text).into_owned()
            })
        });
        let until = Instant::now() + Duration::from_secs(20);
        // Showing something means it works. One that waits quietly for the card does too.
        let mut ended = None;
        while Instant::now() < until && ended.is_none() {
            if told.recv_timeout(Duration::from_millis(100)).is_ok_and(|line| serde_json::from_str::<Value>(&line).is_ok_and(|line| line.get("show").is_some())) {
                break;
            }
            ended = child.try_wait().ok().flatten();
        }
        drop(input);
        job.kill();
        let _ = child.wait();
        job.wait_empty(Duration::from_secs(2));
        if ended.is_none_or(|status| status.success()) {
            return Ok(());
        }
        let text = errors.and_then(|errors| errors.join().ok()).unwrap_or_default();
        let last = text.lines().rfind(|line| !line.trim().is_empty()).unwrap_or("It didn't say why.");
        Err(format!("Its program stops when it runs from the file: {}", last.trim().chars().take(300).collect::<String>()))
    })();
    let _ = std::fs::remove_dir_all(&folder);
    result
}

/// A Windows job object: the program and everything it starts end together, and Windows ends
/// them if Swoop goes away for any reason.
mod job {
    use std::os::windows::io::AsRawHandle;
    use std::process::Child;
    use std::time::{Duration, Instant};

    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{CloseHandle, HANDLE, STILL_ACTIVE};
    use windows::Win32::System::JobObjects::*;
    use windows::Win32::System::Threading::{GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};

    pub fn alive(pid: u32) -> bool {
        unsafe {
            let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { return false };
            let mut code = 0;
            let alive = GetExitCodeProcess(process, &mut code).is_ok() && code == STILL_ACTIVE.0 as u32;
            let _ = CloseHandle(process);
            alive
        }
    }

    pub struct Job(HANDLE);

    // A job handle is only a kernel object reference; every call on it is thread-safe.
    unsafe impl Send for Job {}
    unsafe impl Sync for Job {}

    impl Job {
        pub fn holding(child: &Child) -> Result<Self, String> {
            let failed = |e: windows::core::Error| format!("The plugin's program couldn't start: {e}.");
            unsafe {
                let job = Self(CreateJobObjectW(None, PCWSTR::null()).map_err(failed)?);
                let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
                limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                SetInformationJobObject(job.0, JobObjectExtendedLimitInformation, &limits as *const _ as *const _, std::mem::size_of_val(&limits) as u32).map_err(failed)?;
                AssignProcessToJobObject(job.0, HANDLE(child.as_raw_handle())).map_err(failed)?;
                Ok(job)
            }
        }

        pub fn kill(&self) {
            let _ = unsafe { TerminateJobObject(self.0, 1) };
        }

        /// Waits until nothing in the job runs, or the time is up.
        pub fn wait_empty(&self, limit: Duration) {
            let until = Instant::now() + limit;
            while self.active() > 0 && Instant::now() < until {
                std::thread::sleep(Duration::from_millis(20));
            }
        }

        fn active(&self) -> u32 {
            let mut info = JOBOBJECT_BASIC_ACCOUNTING_INFORMATION::default();
            let size = std::mem::size_of_val(&info) as u32;
            match unsafe { QueryInformationJobObject(self.0, JobObjectBasicAccountingInformation, &mut info as *mut _ as *mut _, size, None) } {
                Ok(()) => info.ActiveProcesses,
                Err(_) => 0,
            }
        }
    }

    impl Drop for Job {
        fn drop(&mut self) {
            let _ = unsafe { CloseHandle(self.0) };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ECHO: &str = r#"
$config = [Console]::In.ReadLine() | ConvertFrom-Json
[Console]::Out.WriteLine('{"show": {"city": "' + $config.config.city + '"}}')
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $ask = $line | ConvertFrom-Json
  switch ($ask.call) {
    'double' { @{ id = $ask.id; value = $ask.args * 2 } | ConvertTo-Json -Compress }
    'text' { @{ id = $ask.id; value = "21° " + $ask.args } | ConvertTo-Json -Compress }
    'bad' { @{ id = $ask.id; error = 'No games are open.' } | ConvertTo-Json -Compress }
    'pid' { @{ id = $ask.id; value = $PID } | ConvertTo-Json -Compress }
    'slow' { }
    'crash' { [Console]::Error.WriteLine('Out of cheese'); exit 3 }
  }
}
"#;

    fn alive(pid: u64) -> bool {
        let out = Command::new("tasklist").args(["/NH", "/FI", &format!("PID eq {pid}")]).output().unwrap();
        String::from_utf8_lossy(&out.stdout).contains(&pid.to_string())
    }

    /// The guide's PowerShell example, exactly as agents copy it.
    #[test]
    fn the_guides_example_works() {
        let block = |start: &str| ps_agent::PLUGIN_GUIDE.split_once(start).unwrap().1.split("```").next().unwrap().to_owned();
        let data = std::env::temp_dir().join(format!("swoop-guide-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&data);
        let manifest = serde_json::from_value(json!({
            "id": "guide", "name": "Guide", "version": "1.0.0", "apiVersion": 1, "card": "card.html", "icon": crate::plugin_rules::ICON, "sample": {"show": {}},
            "description": "From the guide.", "run": ["powershell", "app.ps1"], "files": ["app.ps1"],
        }))
        .unwrap();
        let files = BTreeMap::from([
            ("app.ps1".to_owned(), block("```powershell")),
            ("card.html".to_owned(), block("```html\n<!-- card.html -->\n<div class=\"hero\" role=\"status\"><span id=\"cpu\">")),
        ]);
        plugins::save_from_agent(&data, &manifest, &files).unwrap();
        plugins::set_enabled(&data, "guide", true).unwrap();
        let answer = status(&data, "guide").unwrap();
        assert!(answer["test_run"].as_str().unwrap().contains("\"cpu\""), "{answer}");
        let _ = std::fs::remove_dir_all(&data);
    }

    #[test]
    fn runs_a_real_program_and_never_leaves_it_behind() {
        let data = std::env::temp_dir().join(format!("swoop-program-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&data);
        let manifest = serde_json::from_value(json!({
            "id": "echo", "name": "Echo", "version": "1.0.0", "apiVersion": 1, "card": "card.html",
            "run": ["powershell", "app.ps1"], "files": ["app.ps1"],
            "config": [{"key": "city", "label": "City", "type": "text", "default": "Pune"}],
        }))
        .unwrap();
        let files = BTreeMap::from([("card.html".to_owned(), String::new()), ("app.ps1".to_owned(), ECHO.to_owned())]);
        plugins::install_files(&data, &manifest, &files, false).unwrap();
        let events = Arc::new(Mutex::new(Vec::new()));
        let heard = events.clone();
        let programs = Programs::new(data.clone(), Box::new(move |id, event, value| lock(&heard).push(format!("{id} {event} {value}"))));

        assert!(programs.open("echo").is_err(), "not before the user turns it on");
        plugins::set_enabled(&data, "echo", true).unwrap();
        assert_eq!(programs.call("echo", "double", json!(21)), Ok(json!(42)));
        assert_eq!(programs.call("echo", "text", json!("ñ")), Ok(json!("21° ñ")));
        assert_eq!(programs.call("echo", "bad", Value::Null), Err("No games are open.".into()));
        assert!(programs.call("echo", "slow", Value::Null).unwrap_err().contains("too long"));
        assert_eq!(programs.open("echo"), Ok(Some(json!({"city": "Pune"}))));
        assert_eq!(lock(&events)[0], r#"echo show {"city":"Pune"}"#);

        // An update while it runs replaces the files and the process.
        let first = programs.call("echo", "pid", Value::Null).unwrap().as_u64().unwrap();
        plugins::install_files(&data, &manifest, &files, false).unwrap();
        programs.sync();
        assert!(!alive(first), "switched off by the update, so stopped");
        plugins::set_enabled(&data, "echo", true).unwrap();

        // Crashing is reported in its own words, and it gives up after three times.
        for _ in 0..MAX_CRASHES {
            let error = programs.call("echo", "crash", Value::Null).unwrap_err();
            assert_eq!(error, "The plugin's program stopped: Out of cheese");
        }
        assert!(programs.open("echo").unwrap_err().contains("keeps stopping"));
        assert_eq!(lock(&events).last().unwrap(), r#"echo stopped "Out of cheese""#);
        let log = plugin_log::tail(&data, "echo", 40).join("\n");
        for said in ["Program started", "First data shown", "Output: Out of cheese", "exit code 3", "Call \"bad\" failed: No games are open."] {
            assert!(log.contains(said), "{said} missing from {log}");
        }
        // An agent asking from another process gets a short test run.
        let answer = status(&data, "echo").unwrap();
        assert!(answer["test_run"].as_str().unwrap().contains("Pune"), "{answer}");
        assert_eq!(running(&data, "echo"), None, "the test run is over");

        programs.restart("echo").unwrap();
        let last = programs.call("echo", "pid", Value::Null).unwrap().as_u64().unwrap();
        assert!(alive(last));
        assert_eq!(status(&data, "echo").unwrap()["running"], true);
        programs.close();
        std::thread::sleep(Duration::from_millis(300));
        assert!(!alive(last), "nothing outlives Swoop");
        let _ = std::fs::remove_dir_all(&data);
    }
}
