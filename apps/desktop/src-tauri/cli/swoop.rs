//! `swoop`, the command line. It only passes words to the running app over a named pipe and
//! prints the answer; the commands are in src/app/cli.ts. build.rs compiles it with rustc alone
//! (no crates) and Swoop keeps a copy in <data>/bin, next to app.txt, which says where Swoop is.

use std::fs::{File, OpenOptions};
use std::io::{Read, Write};
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

fn main() {
    let mut words: Vec<String> = std::env::args_os().skip(1).map(|word| word.to_string_lossy().into_owned()).collect();
    if let Some(word) = words.iter_mut().find(|word| *word == "-") {
        word.clear();
        let mut piped = Vec::new();
        let _ = std::io::stdin().read_to_end(&mut piped);
        *word = String::from_utf8_lossy(&piped).trim_start_matches('\u{feff}').trim_end().to_owned();
    }
    let (code, text) = ask(&words).unwrap_or_else(|problem| (1, problem));
    let text = format!("{}\n", text.trim_end());
    // A closed pipe (`swoop help | head`) is no problem.
    let _ = if code == 0 { std::io::stdout().write_all(text.as_bytes()) } else { std::io::stderr().write_all(text.as_bytes()) };
    std::process::exit(code);
}

fn ask(words: &[String]) -> Result<(i32, String), String> {
    let exe = std::env::current_exe().map_err(|error| error.to_string())?;
    let app = exe.with_file_name("app.txt");
    let mut pipe = match connect(&app) {
        Some(pipe) => pipe,
        None if words.first().is_some_and(|word| word == "quit") => return Ok((0, "Swoop isn't open.".into())),
        None => start(&app)?,
    };
    let folder = std::env::current_dir().map(|folder| folder.to_string_lossy().into_owned()).unwrap_or_default();
    let mut message = Vec::new();
    message.extend((words.len() as u32 + 1).to_le_bytes());
    for word in std::iter::once(&folder).chain(words) {
        message.extend((word.len() as u32).to_le_bytes());
        message.extend(word.as_bytes());
    }
    let gone = |_| "Swoop closed before it answered.".to_string();
    pipe.write_all(&message).map_err(gone)?;
    let mut answer = Vec::new();
    pipe.read_to_end(&mut answer).map_err(gone)?;
    let (code, text) = answer.split_first().ok_or("Swoop closed before it answered.")?;
    Ok(((*code).into(), String::from_utf8_lossy(text).into_owned()))
}

/// None when Swoop isn't open.
fn connect(app: &Path) -> Option<File> {
    let name = std::fs::read_to_string(app).ok()?.lines().next()?.to_owned();
    for _ in 0..100 {
        match OpenOptions::new().read(true).write(true).open(&name) {
            Ok(pipe) => return Some(pipe),
            // ERROR_PIPE_BUSY: another command got in first.
            Err(error) if error.raw_os_error() == Some(231) => std::thread::sleep(Duration::from_millis(50)),
            Err(_) => return None,
        }
    }
    None
}

fn start(app: &Path) -> Result<File, String> {
    let missing = "Swoop isn't here any more. Open it once from the Start menu, then try again.";
    let text = std::fs::read_to_string(app).map_err(|_| missing)?;
    let (exe, data) = (text.lines().nth(1).ok_or(missing)?, text.lines().nth(2).unwrap_or(""));
    let mut command = Command::new(exe);
    if !data.is_empty() {
        command.env("SWOOP_DATA_DIR", data);
    }
    // Swoop outlives this command: were it to keep these, whoever reads our output would wait for it to close.
    keep_output_to_ourselves();
    command
        .arg("--autostart")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(0x0000_0008 | 0x0000_0200) // DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
        .spawn()
        .map_err(|_| missing)?;
    let began = Instant::now();
    while began.elapsed() < Duration::from_secs(40) {
        std::thread::sleep(Duration::from_millis(200));
        if let Some(pipe) = connect(app) {
            return Ok(pipe);
        }
    }
    Err("Swoop didn't start. Open it from the Start menu, then try again.".into())
}

fn keep_output_to_ourselves() {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetStdHandle(which: u32) -> *mut core::ffi::c_void;
        fn SetHandleInformation(handle: *mut core::ffi::c_void, mask: u32, flags: u32) -> i32;
    }
    // Standard input, output and error; HANDLE_FLAG_INHERIT off.
    for which in [-10i32, -11, -12] {
        unsafe { SetHandleInformation(GetStdHandle(which as u32), 1, 0) };
    }
}
