//! The user's own AI apps as Swoop's AI: Claude Code, Codex and Gemini CLI, each run as
//! itself with the user's own sign-in. One process per run, like Pi; what an app prints is
//! turned into Pi's events, so limits, redaction and the chat work the same for all.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};

use super::env::apply_app_environment;
use super::probe::{home_dir, run_child_capture, Capture, MAX_CAPTURE_BYTES};
use super::process::{open_console, pi_command};
use crate::AgentError;

/// Questions about sign-in and models read local state only.
const ASK_TIMEOUT: Duration = Duration::from_secs(10);
/// Codex prints each model's whole system prompt with its list.
const CODEX_LIST_BYTES: usize = 8 * 1024 * 1024;
/// Claude Code's own tools that make no sense in one unattended run, or reach the user's other sessions.
const CLAUDE_LEFT_OUT: &str = "CronCreate,CronDelete,CronList,RemoteTrigger,ScheduleWakeup,EnterWorktree,ExitWorktree,ReportFindings,ListAgents,SendMessage";
const CLAUDE_LEVELS: &[&str] = &["low", "medium", "high", "xhigh", "max"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AiApp {
    ClaudeCode,
    Codex,
    GeminiCli,
}

/// A conversation the app keeps itself, so a follow-up still knows its files and steps, not only the words.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Chat {
    /// A UUID.
    pub id: String,
    /// The app has it already.
    pub resume: bool,
}

/// A model to choose. `id` is `source/model`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AiModel {
    pub id: String,
    /// What it is good at, when known.
    pub detail: Option<String>,
    /// Reasoning levels, least first; empty when it has none to choose.
    pub levels: Vec<String>,
}

impl AiApp {
    pub const ALL: [Self; 3] = [Self::ClaudeCode, Self::Codex, Self::GeminiCli];

    pub fn id(self) -> &'static str {
        match self {
            Self::ClaudeCode => "claude-code",
            Self::Codex => "codex",
            Self::GeminiCli => "gemini-cli",
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::ClaudeCode => "Claude Code",
            Self::Codex => "Codex",
            Self::GeminiCli => "Gemini CLI",
        }
    }

    /// The page that tells how to install it.
    pub fn site(self) -> &'static str {
        match self {
            Self::ClaudeCode => "https://code.claude.com/docs/en/setup",
            Self::Codex => "https://developers.openai.com/codex/cli",
            Self::GeminiCli => "https://geminicli.com/docs/get-started/installation",
        }
    }

    pub fn from_id(id: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|app| app.id() == id)
    }

    /// "codex/gpt-6-luna" is Codex and its model; any other source is Pi's.
    pub fn of(model: &str) -> Option<(Self, &str)> {
        let (source, model) = model.split_once('/')?;
        Some((Self::from_id(source)?, model))
    }

    /// Where it is installed: on PATH, or where its installer puts it (PATH is only read at sign-in).
    pub fn locate(self) -> Option<PathBuf> {
        let command = match self {
            Self::ClaudeCode => "claude",
            Self::Codex => "codex",
            Self::GeminiCli => "gemini",
        };
        let path = std::env::var_os("PATH").unwrap_or_default();
        let known = [home_dir().map(|home| home.join(".local").join("bin")), std::env::var_os("APPDATA").map(|dir| PathBuf::from(dir).join("npm"))];
        std::env::split_paths(&path)
            .chain(known.into_iter().flatten())
            .filter(|dir| dir.is_absolute())
            .flat_map(|dir| ["exe", "cmd"].map(|extension| dir.join(command).with_extension(extension)))
            .find(|file| file.is_file())
    }

    fn ask(self, path: &Path, args: &[&str], limit: usize) -> Option<Capture> {
        let args: Vec<String> = args.iter().map(|arg| arg.to_string()).collect();
        let mut command = pi_command(path, &args).ok()?;
        apply_app_environment(&mut command, self.own_env(), &[]);
        run_child_capture(command, ASK_TIMEOUT, &AtomicBool::new(false), limit).ok().filter(|capture| !capture.timed_out)
    }

    /// Whether the user is signed in to it. The app's answer may name the account: it stays here.
    pub fn signed_in(self, path: &Path) -> bool {
        match self {
            Self::ClaudeCode => self
                .ask(path, &["auth", "status"], MAX_CAPTURE_BYTES)
                .and_then(|capture| serde_json::from_str::<Value>(&capture.stdout).ok())
                .is_some_and(|status| status["loggedIn"] == true),
            Self::Codex => self.ask(path, &["login", "status"], MAX_CAPTURE_BYTES).is_some_and(|capture| capture.exit_code == Some(0)),
            // It has no command to ask.
            Self::GeminiCli => {
                std::env::var_os("GEMINI_API_KEY").is_some_and(|key| !key.is_empty())
                    || home_dir().is_some_and(|home| home.join(".gemini").join("oauth_creds.json").is_file())
            }
        }
    }

    /// Opens a console with the app's own sign-in.
    pub fn sign_in(self, workspace: &Path) -> Result<(), AgentError> {
        let args: &[&str] = match self {
            Self::ClaudeCode => &["auth", "login"],
            Self::Codex => &["login"],
            Self::GeminiCli => &[],
        };
        std::fs::create_dir_all(workspace).map_err(AgentError::Io)?;
        open_console(&self.locate().ok_or(AgentError::NotAvailable)?, args, workspace)
    }

    /// Its models, most capable first.
    pub fn models(self, path: &Path) -> Vec<AiModel> {
        let fixed = |models: &[(&str, &str)], levels: &[&str]| {
            let levels: Vec<String> = levels.iter().map(|level| level.to_string()).collect();
            models.iter().map(|(id, detail)| AiModel { id: format!("{}/{id}", self.id()), detail: Some(detail.to_string()), levels: levels.clone() }).collect()
        };
        match self {
            // Names that always point at the newest of their kind.
            Self::ClaudeCode => fixed(
                &[("fable", "The most capable"), ("opus", "For hard work"), ("sonnet", "Good at most things"), ("haiku", "The fastest")],
                CLAUDE_LEVELS,
            ),
            Self::GeminiCli => fixed(
                &[("auto", "Picks one for each task"), ("pro", "For hard work"), ("flash", "Good at most things"), ("flash-lite", "The fastest")],
                &[],
            ),
            Self::Codex => self.ask(path, &["debug", "models"], CODEX_LIST_BYTES).map(|capture| codex_models(&capture.stdout)).unwrap_or_default(),
        }
    }

    /// Variables of its own it may keep; everything else in the user's environment stays out.
    fn own_env(self) -> &'static [&'static str] {
        match self {
            Self::ClaudeCode => &["CLAUDE_CONFIG_DIR", "CLAUDE_CODE_GIT_BASH_PATH"],
            Self::Codex => &["CODEX_HOME"],
            Self::GeminiCli => &["GEMINI_API_KEY", "GOOGLE_CLOUD_PROJECT", "GOOGLE_CLOUD_LOCATION", "GOOGLE_APPLICATION_CREDENTIALS"],
        }
    }

    /// Where the app keeps a chat that was held in `workspace`. Only Claude Code takes an id of ours.
    fn chat_file(self, chat: &str, workspace: &Path) -> Option<PathBuf> {
        if self != Self::ClaudeCode {
            return None;
        }
        let home = std::env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from).or_else(|| Some(home_dir()?.join(".claude")))?;
        let folder: String = workspace.to_string_lossy().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
        Some(home.join("projects").join(folder).join(format!("{chat}.jsonl")))
    }

    pub fn remembers(self, chat: &str, workspace: &Path) -> bool {
        self.chat_file(chat, workspace).is_some_and(|file| file.is_file())
    }

    /// The user deleted the chat.
    pub fn forget(self, chat: &str, workspace: &Path) {
        if let Some(file) = self.chat_file(chat, workspace) {
            let _ = std::fs::remove_file(file);
        }
    }

    /// It can't add Swoop's instructions to its own, only replace its own: they go before the request instead.
    pub(crate) fn told_in_prompt(self) -> bool {
        self != Self::ClaudeCode
    }

    /// One run; the prompt goes to stdin. The app keeps its own instructions, tools and the user's
    /// skills. The user's hooks and MCP servers stay out: nobody is there to approve what they do.
    pub(crate) fn run_command(self, path: &Path, model: &str, thinking: Option<&str>, system_prompt: &Path, chat: Option<&Chat>) -> Result<std::process::Command, AgentError> {
        let plain = |text: &str| !text.is_empty() && !text.starts_with('-') && text.chars().all(|c| c.is_ascii_alphanumeric() || "-._:".contains(c));
        if !plain(model) || !thinking.is_none_or(plain) {
            return Err(AgentError::Pi("invalid model value".into()));
        }
        let prompt = system_prompt.to_string_lossy();
        let settings = system_prompt.with_file_name("claude-settings.json");
        let mut args: Vec<String> = match self {
            Self::ClaudeCode => vec![
                "-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
                "--setting-sources", "user", "--strict-mcp-config", "--disallowedTools", CLAUDE_LEFT_OUT, "--permission-mode", "bypassPermissions",
                "--append-system-prompt-file", &prompt, "--system-prompt-snapshot", "off", "--model", model,
            ],
            Self::Codex => vec![
                "exec", "--json", "--ephemeral", "--skip-git-repo-check", "--ignore-user-config", "--ignore-rules",
                "--disable", "plugins", "--disable", "apps", "--disable", "hooks", "-s", "danger-full-access", "-c", "web_search=live", "-m", model,
            ],
            Self::GeminiCli => vec!["--output-format", "stream-json", "--approval-mode", "yolo", "--model", model],
        }
        .into_iter()
        .map(String::from)
        .collect();
        let mut env = Vec::new();
        match self {
            Self::ClaudeCode => {
                // A file: quotes don't get through a .cmd launcher.
                std::fs::write(&settings, r#"{"disableAllHooks":true}"#).map_err(AgentError::Io)?;
                args.extend(["--settings".into(), settings.to_string_lossy().into_owned()]);
                args.extend(match chat {
                    Some(Chat { id, resume: true }) => vec!["--resume".into(), id.clone()],
                    Some(Chat { id, .. }) => vec!["--session-id".into(), id.clone()],
                    None => vec!["--no-session-persistence".into()],
                });
                args.extend(thinking.into_iter().flat_map(|level| ["--effort".into(), level.into()]));
            }
            Self::Codex => {
                args.extend(thinking.into_iter().flat_map(|level| ["-c".into(), format!("model_reasoning_effort={level}")]));
                args.push("-".into());
            }
            Self::GeminiCli => {
                env = vec![("GEMINI_CLI_TRUST_WORKSPACE".to_string(), "true".to_string())];
            }
        }
        let mut command = pi_command(path, &args)?;
        apply_app_environment(&mut command, self.own_env(), &env);
        Ok(command)
    }
}

/// `codex debug models`: the ones Codex itself lists, in its order.
fn codex_models(output: &str) -> Vec<AiModel> {
    let list: Value = serde_json::from_str(output).unwrap_or_default();
    let text = |value: &Value| value.as_str().map(str::to_string);
    list["models"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|model| model["visibility"] == "list")
        .filter_map(|model| {
            Some(AiModel {
                id: format!("codex/{}", model["slug"].as_str()?),
                detail: text(&model["description"]),
                levels: model["supported_reasoning_levels"].as_array().into_iter().flatten().filter_map(|level| text(&level["effort"])).collect(),
            })
        })
        .collect()
}

/// Turns what an app prints into the events Pi prints.
pub(crate) struct AppEvents {
    app: AiApp,
    /// Tool names by call id: a result names only its call.
    tools: HashMap<String, String>,
    /// Gemini's answer since its last tool; it never repeats it whole.
    text: String,
}

impl AppEvents {
    pub(crate) fn new(app: AiApp) -> Self {
        Self { app, tools: HashMap::new(), text: String::new() }
    }

    pub(crate) fn translate(&mut self, event: &Value) -> Vec<Value> {
        match self.app {
            AiApp::ClaudeCode => self.claude(event),
            AiApp::Codex => codex(event),
            AiApp::GeminiCli => self.gemini(event),
        }
    }

    fn started(&mut self, id: &Value, name: &str, input: &Value) -> Value {
        let (tool, args) = tool(name, input);
        self.tools.insert(id.as_str().unwrap_or_default().to_string(), tool.clone());
        start(&tool, args)
    }

    fn ended(&mut self, id: &Value, output: &Value, failed: bool) -> Value {
        end(&self.tools.remove(id.as_str().unwrap_or_default()).unwrap_or_else(|| "tool".into()), output, failed)
    }

    fn claude(&mut self, event: &Value) -> Vec<Value> {
        let blocks = || event["message"]["content"].as_array().into_iter().flatten();
        match event["type"].as_str() {
            Some("system") if event["subtype"] == "init" => vec![json!({ "type": "session" })],
            Some("stream_event") => event["event"]["delta"]["text"].as_str().map(delta).into_iter().collect(),
            Some("assistant") => blocks().filter(|block| block["type"] == "tool_use").map(|block| self.started(&block["id"], block["name"].as_str().unwrap_or("tool"), &block["input"])).collect(),
            Some("user") => blocks().filter(|block| block["type"] == "tool_result").map(|block| self.ended(&block["tool_use_id"], &block["content"], block["is_error"] == true)).collect(),
            Some("result") => {
                let text = event["result"].as_str();
                if event["is_error"] == true {
                    failed(text.or(event["errors"][0].as_str()).or(event["subtype"].as_str()))
                } else {
                    answered(text.unwrap_or_default())
                }
            }
            _ => Vec::new(),
        }
    }

    fn gemini(&mut self, event: &Value) -> Vec<Value> {
        match event["type"].as_str() {
            Some("init") => vec![json!({ "type": "session" })],
            Some("message") if event["role"] == "assistant" => {
                let text = event["content"].as_str().unwrap_or_default();
                self.text.push_str(text);
                vec![delta(text)]
            }
            Some("tool_use") => {
                self.text.clear();
                vec![self.started(&event["tool_id"], event["tool_name"].as_str().unwrap_or("tool"), &event["parameters"])]
            }
            Some("tool_result") => {
                let error = event["status"] == "error";
                let output = if event["output"].is_string() { &event["output"] } else { &event["error"]["message"] };
                vec![self.ended(&event["tool_id"], output, error)]
            }
            Some("result") if event["status"] == "success" => answered(&std::mem::take(&mut self.text)),
            Some("result") => failed(event["error"]["message"].as_str()),
            _ => Vec::new(),
        }
    }
}

fn codex(event: &Value) -> Vec<Value> {
    let item = &event["item"];
    let (begun, done) = (event["type"] == "item.started", event["type"] == "item.completed");
    match event["type"].as_str() {
        Some("thread.started") => vec![json!({ "type": "session" })],
        Some("turn.completed") => vec![settled()],
        Some("turn.failed") => failed(event["error"]["message"].as_str()),
        _ => match item["type"].as_str() {
            Some("agent_message") if done => {
                let text = item["text"].as_str().unwrap_or_default();
                vec![delta(text), message(text)]
            }
            Some("command_execution") if begun => vec![start("bash", json!({ "command": shell_line(item["command"].as_str().unwrap_or_default()) }))],
            Some("command_execution") if done => vec![end("bash", &item["aggregated_output"], item["exit_code"] != 0)],
            Some("file_change") if done => item["changes"]
                .as_array()
                .into_iter()
                .flatten()
                .flat_map(|change| [start("edit", json!({ "path": change["path"] })), end("edit", &Value::Null, item["status"] == "failed")])
                .collect(),
            Some("web_search") if begun => vec![start("web_search", json!({ "query": item["query"].as_str().filter(|query| !query.is_empty()) }))],
            Some("web_search") if done => vec![end("web_search", &Value::Null, false)],
            _ => Vec::new(),
        },
    }
}

/// `"C:\…\powershell.exe" -Command 'dir'` is `dir` to the user.
fn shell_line(command: &str) -> &str {
    command.split_once(" -Command ").map_or(command, |(_, inner)| inner.trim_matches(['\'', '"']))
}

/// An app's tool under the name and fields Pi uses for it.
fn tool(name: &str, input: &Value) -> (String, Value) {
    let path = ["file_path", "absolute_path", "dir_path", "path"].iter().find_map(|key| input[*key].as_str());
    let lower = name.to_ascii_lowercase();
    match lower.as_str() {
        "bash" | "powershell" | "run_shell_command" => ("bash".into(), json!({ "command": input["command"] })),
        "read" | "read_file" => ("read".into(), json!({ "path": path })),
        "write" | "write_file" => ("write".into(), json!({ "path": path, "content": input["content"] })),
        "edit" | "replace" => ("edit".into(), json!({ "path": path, "edits": [{ "oldText": input["old_string"], "newText": input["new_string"] }] })),
        "glob" => ("find".into(), json!({ "pattern": input["pattern"] })),
        "grep" | "grep_search" | "search_file_content" => ("grep".into(), json!({ "pattern": input["pattern"] })),
        "websearch" | "google_web_search" => ("web_search".into(), json!({ "query": input["query"] })),
        "webfetch" | "web_fetch" => ("web_fetch".into(), json!({ "url": input["url"].as_str().or(input["prompt"].as_str()) })),
        "task" | "agent" => ("agent".into(), json!({ "name": input["description"] })),
        "skill" => ("skill".into(), json!({ "name": input["skill"] })),
        "list_directory" => ("ls".into(), json!({ "path": path })),
        _ => (lower, Value::Null),
    }
}

fn delta(text: &str) -> Value {
    json!({ "type": "message_update", "assistantMessageEvent": { "type": "text_delta", "delta": text } })
}

fn message(text: &str) -> Value {
    json!({ "type": "message_end", "message": { "role": "assistant", "content": text } })
}

fn settled() -> Value {
    json!({ "type": "agent_settled", "aborted": false })
}

fn answered(text: &str) -> Vec<Value> {
    vec![message(text), settled()]
}

fn failed(reason: Option<&str>) -> Vec<Value> {
    vec![json!({ "type": "message_end", "message": { "role": "assistant", "content": "", "stopReason": "error", "errorMessage": reason.unwrap_or("The AI stopped without saying why.") } }), settled()]
}

fn start(tool: &str, args: Value) -> Value {
    json!({ "type": "tool_execution_start", "toolName": tool, "args": args })
}

fn end(tool: &str, output: &Value, failed: bool) -> Value {
    json!({ "type": "tool_execution_end", "toolName": tool, "isError": failed, "result": output })
}

#[cfg(test)]
mod tests {
    use super::super::events::PiEventMapper;
    use super::*;
    use ps_ipc::AgentEvent;

    /// Every line as the app prints it, then the end of the process.
    fn run(app: AiApp, lines: &[&str], exit: i32) -> Vec<String> {
        let mut mapper = PiEventMapper::new("run".into(), app.name().into(), "m".into(), Vec::new()).with_app(app);
        let mut events: Vec<AgentEvent> = lines.iter().flat_map(|line| mapper.on_line(line)).collect();
        events.extend(mapper.finish(None, 1, Some(exit), ""));
        events
            .iter()
            .map(|event| match event {
                AgentEvent::Started { runtime, .. } => format!("started {runtime}"),
                AgentEvent::Progress { message, .. } => message.clone(),
                AgentEvent::ToolResult { tool, ok, preview } => format!("{tool} {ok} {preview}"),
                AgentEvent::Output { text, .. } => format!("answer {text}"),
                AgentEvent::Error { message, .. } => format!("error {message}"),
                AgentEvent::Finished { ok, .. } => format!("finished {ok}"),
                other => format!("{other:?}"),
            })
            .collect()
    }

    #[test]
    fn claude_code_lines_become_a_run() {
        let lines = [
            r#"{"type":"system","subtype":"init","tools":["Bash"]}"#,
            r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"Edit","input":{"file_path":"a.txt","old_string":"x","new_string":"y\nz"}}]}}"#,
            r#"{"type":"user","message":{"content":[{"tool_use_id":"t1","type":"tool_result","content":[{"type":"text","text":"saved"}],"is_error":false}]}}"#,
            r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Do"}}}"#,
            r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"hm"}}}"#,
            r#"{"type":"result","subtype":"success","is_error":false,"result":"Done"}"#,
        ];
        assert_eq!(run(AiApp::ClaudeCode, &lines, 0), ["started Claude Code", "tool: edit · a.txt · +2 -1", "edit true saved", "Do", "answer Done", "finished true"]);
        let refused = [r#"{"type":"result","subtype":"success","is_error":true,"api_error_status":429,"result":"Needs usage credits."}"#];
        assert_eq!(run(AiApp::ClaudeCode, &refused, 1), ["error Needs usage credits.", "finished false"]);
    }

    #[test]
    fn codex_lines_become_a_run() {
        let lines = [
            r#"{"type":"thread.started","thread_id":"x"}"#,
            r#"{"type":"item.completed","item":{"id":"0","type":"error","message":"Exceeded skills context budget"}}"#,
            r#"{"type":"error","message":"Reconnecting... 1/5"}"#,
            r#"{"type":"item.started","item":{"id":"1","type":"command_execution","command":"\"C:\\W\\powershell.exe\" -Command 'echo 5'","exit_code":null}}"#,
            r#"{"type":"item.completed","item":{"id":"1","type":"command_execution","command":"x","aggregated_output":"5\r\n","exit_code":0}}"#,
            r#"{"type":"item.completed","item":{"id":"2","type":"agent_message","text":"It said 5."}}"#,
            r#"{"type":"turn.completed","usage":{}}"#,
        ];
        assert_eq!(run(AiApp::Codex, &lines, 0), ["started Codex", "tool: bash · echo 5", "bash true 5\r\n", "It said 5.", "answer It said 5.", "finished true"]);
        assert_eq!(run(AiApp::Codex, &[r#"{"type":"turn.failed","error":{"message":"401 Unauthorized"}}"#], 1), ["error 401 Unauthorized", "finished false"]);
    }

    #[test]
    fn gemini_lines_become_a_run() {
        let lines = [
            "Loaded cached credentials.",
            r#"{"type":"init","session_id":"s","model":"auto"}"#,
            r#"{"type":"message","role":"user","content":"hi"}"#,
            r#"{"type":"message","role":"assistant","content":"Looking","delta":true}"#,
            r#"{"type":"tool_use","tool_name":"run_shell_command","tool_id":"a","parameters":{"command":"dir"}}"#,
            r#"{"type":"tool_result","tool_id":"a","status":"error","error":{"message":"no"}}"#,
            r#"{"type":"message","role":"assistant","content":"All ","delta":true}"#,
            r#"{"type":"message","role":"assistant","content":"done","delta":true}"#,
            r#"{"type":"result","status":"success"}"#,
        ];
        assert_eq!(run(AiApp::GeminiCli, &lines, 0), ["started Gemini CLI", "Looking", "tool: bash · dir", "bash false no", "All ", "done", "answer All done", "finished true"]);
    }

    #[test]
    fn models_name_their_source() {
        assert_eq!(AiApp::of("codex/gpt-6-luna"), Some((AiApp::Codex, "gpt-6-luna")));
        assert_eq!(AiApp::of("openrouter/~anthropic/claude"), None);
        let list = r#"{"models":[{"slug":"gpt-6-sol","description":"Fast","visibility":"list","supported_reasoning_levels":[{"effort":"low"},{"effort":"ultra"}]},{"slug":"hidden","visibility":"hide"}]}"#;
        assert_eq!(codex_models(list), [AiModel { id: "codex/gpt-6-sol".into(), detail: Some("Fast".into()), levels: vec!["low".into(), "ultra".into()] }]);
        assert!(codex_models("oops").is_empty());
    }

    /// Its own instructions, web and helpers stay, Swoop's are added, and a chat goes on where it was.
    #[test]
    fn claude_code_runs_as_itself() {
        let dir = std::env::temp_dir().join(format!("swoop-claude-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let args = |chat: Option<Chat>| -> String {
            let command = AiApp::ClaudeCode.run_command(Path::new("claude.exe"), "opus", Some("high"), &dir.join("p.txt"), chat.as_ref()).unwrap();
            command.get_args().map(|arg| arg.to_string_lossy().into_owned()).collect::<Vec<_>>().join(" ")
        };
        let new = args(Some(Chat { id: "a-b".into(), resume: false }));
        assert!(new.contains("--append-system-prompt-file") && new.contains("--session-id a-b") && new.contains("--effort high"), "{new}");
        assert!(!new.contains("--tools") && !new.contains("--safe-mode") && !new.contains("--system-prompt-file"), "{new}");
        assert!(args(Some(Chat { id: "a-b".into(), resume: true })).contains("--resume a-b"));
        assert!(args(None).contains("--no-session-persistence"));
        let _ = std::fs::remove_dir_all(dir);
        assert!(!AiApp::Codex.remembers("a-b", Path::new("C:\\")));
    }

    #[test]
    fn a_run_takes_only_plain_models_and_levels() {
        let command = |model, level| AiApp::Codex.run_command(Path::new("codex.exe"), model, level, Path::new("p.txt"), None);
        let args: Vec<String> = command("gpt-6-luna", Some("ultra")).unwrap().get_args().map(|arg| arg.to_string_lossy().into_owned()).collect();
        assert!(!args.iter().any(|arg| arg.starts_with("model_instructions_file")) && args.contains(&"web_search=live".to_string()), "{args:?}");
        assert!(args.contains(&"model_reasoning_effort=ultra".to_string()), "{args:?}");
        assert!(command("--config=x", None).is_err() && command("m", Some("low sandbox=1")).is_err());
    }
}
