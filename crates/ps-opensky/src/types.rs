use serde::{Deserialize, Serialize};

/// Operating mode: full desktop control or visual guidance only.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum OpenSkyMode {
    /// OpenSky can move the mouse, click, type, and annotate the screen.
    #[default]
    Control,
    /// OpenSky never injects input; actions are converted into on-screen annotations.
    Guide,
}

/// Cursor motion speed for mouse actions.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum MouseSpeed {
    /// Deliberate animated cursor so the user can visually follow every step.
    Deliberate,
    /// Balanced speed.
    #[default]
    Normal,
    /// Instant teleport + click for maximum throughput.
    Fastest,
}

/// Live lifecycle state of an OpenSky session.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum OpenSkyState {
    #[default]
    Idle,
    Observing,
    Acting,
    PausedHuman,
    Confirming,
    Error,
}

/// Configuration for an OpenSky run.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenSkyConfig {
    /// OpenAI-compatible chat completions base URL (local Ollama/llama.cpp/vLLM or any HTTPS
    /// OpenAI-compatible endpoint). Non-local URLs must use HTTPS.
    #[serde(default = "default_endpoint")]
    pub endpoint: String,
    /// Optional API key (required for cloud providers, optional for local Ollama/llama.cpp).
    #[serde(default)]
    pub api_key: String,
    /// Vision/computer-use model name (e.g. `fara:7b`, `qwen2.5vl:7b`, `ui-tars-1.5-7b`).
    #[serde(default = "default_model")]
    pub model: String,
    /// Control vs Guide-only mode.
    #[serde(default)]
    pub mode: OpenSkyMode,
    /// Cursor speed preset.
    #[serde(default)]
    pub mouse_speed: MouseSpeed,
    /// Maximum perception-action turns per task (bounded to prevent runaway loops).
    #[serde(default = "default_max_steps")]
    pub max_steps: u32,
    /// Pause and ask the user before executing sensitive/high-stakes actions.
    #[serde(default = "default_true")]
    pub confirm_sensitive: bool,
    /// Maximum width of captured frames sent to the vision model.
    #[serde(default = "default_max_frame_width")]
    pub max_frame_width: u32,
    /// Include Windows UI Automation accessibility elements alongside the frame.
    #[serde(default = "default_true")]
    pub use_uia: bool,
}

fn default_endpoint() -> String {
    format!("{}://{}:{}/v1", "http", "127.0.0.1", 11434)
}

fn default_model() -> String {
    "fara:7b".to_string()
}

fn default_max_steps() -> u32 {
    24
}

fn default_max_frame_width() -> u32 {
    1280
}

fn default_true() -> bool {
    true
}

impl Default for OpenSkyConfig {
    fn default() -> Self {
        Self {
            endpoint: default_endpoint(),
            api_key: String::new(),
            model: default_model(),
            mode: OpenSkyMode::Control,
            mouse_speed: MouseSpeed::Normal,
            max_steps: default_max_steps(),
            confirm_sensitive: true,
            max_frame_width: default_max_frame_width(),
            use_uia: true,
        }
    }
}

/// Captured desktop frame metadata and encoded image payload.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenFrame {
    /// Virtual desktop origin X (can be negative on multi-monitor layouts).
    pub origin_x: i32,
    /// Virtual desktop origin Y.
    pub origin_y: i32,
    /// Native screen width in physical pixels.
    pub screen_width: u32,
    /// Native screen height in physical pixels.
    pub screen_height: u32,
    /// Encoded frame width in pixels (downscaled).
    pub frame_width: u32,
    /// Encoded frame height in pixels (downscaled).
    pub frame_height: u32,
    /// Capture timestamp (Unix ms).
    pub captured_at_ms: i64,
    /// Fast FNV-1a hash of the downscaled pixels for dirty-frame detection.
    pub frame_hash: u64,
    /// Base64-encoded JPEG bytes (omitted from status snapshots unless requested).
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub jpeg_base64: String,
}

/// One interactive UI element discovered via Windows UI Automation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiElement {
    /// Compact 1-based index for the model to reference (`#1`, `#2`, ...).
    pub id: u32,
    /// Accessible name / label.
    pub name: String,
    /// Control type (Button, Edit, MenuItem, TabItem, Hyperlink, etc.).
    pub role: String,
    /// Screen bounding rectangle `[x, y, width, height]` in physical pixels.
    pub bounds: [i32; 4],
    /// Whether the element is enabled.
    pub enabled: bool,
    /// Whether this element currently has keyboard focus.
    pub focused: bool,
}

impl UiElement {
    /// Center point `(x, y)` in physical screen coordinates.
    pub fn center(&self) -> (i32, i32) {
        (self.bounds[0] + self.bounds[2] / 2, self.bounds[1] + self.bounds[3] / 2)
    }
}

/// Snapshot of the current desktop perception state (for diagnostics & UI preview).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopSnapshot {
    pub foreground_title: String,
    pub frame: ScreenFrame,
    pub elements: Vec<UiElement>,
    pub capture_ms: u64,
    pub uia_ms: u64,
}

/// Shape kind drawn by the click-through overlay.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AnnotationKind {
    Circle,
    Box,
    Label,
    Reticle,
}

/// A single visual annotation rendered directly on top of the Windows desktop.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayAnnotation {
    pub kind: AnnotationKind,
    /// Screen X coordinate (center for Circle/Reticle, top-left for Box/Label).
    pub x: i32,
    /// Screen Y coordinate.
    pub y: i32,
    /// Width (for Box) or diameter (for Circle/Reticle).
    #[serde(default = "default_ann_size")]
    pub width: i32,
    /// Height (for Box) or diameter (for Circle/Reticle).
    #[serde(default = "default_ann_size")]
    pub height: i32,
    /// Optional caption rendered next to the shape.
    #[serde(default)]
    pub label: String,
    /// Hex RGB color string (e.g. `"#ff4f5e"` or `"#38bdf8"`).
    #[serde(default = "default_ann_color")]
    pub color: String,
}

fn default_ann_size() -> i32 {
    56
}

fn default_ann_color() -> String {
    "#38bdf8".to_string()
}

/// Structured desktop action emitted by an OpenSky model backend.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum OpenSkyAction {
    Click {
        x: i32,
        y: i32,
        #[serde(default)]
        label: String,
    },
    DoubleClick {
        x: i32,
        y: i32,
        #[serde(default)]
        label: String,
    },
    RightClick {
        x: i32,
        y: i32,
        #[serde(default)]
        label: String,
    },
    Move {
        x: i32,
        y: i32,
    },
    Drag {
        from_x: i32,
        from_y: i32,
        to_x: i32,
        to_y: i32,
    },
    Scroll {
        x: i32,
        y: i32,
        /// Positive scrolls up, negative scrolls down (in wheel notches).
        delta: i32,
    },
    TypeText {
        text: String,
    },
    PressKey {
        key: String,
    },
    Hotkey {
        keys: Vec<String>,
    },
    Annotate {
        annotation: OverlayAnnotation,
    },
    ClearAnnotations,
    Wait {
        ms: u64,
    },
    Done {
        summary: String,
    },
}

/// One model turn response: brief reasoning + ordered batch of compound actions.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ModelPlan {
    #[serde(default)]
    pub thought: String,
    #[serde(default)]
    pub message: String,
    #[serde(default)]
    pub actions: Vec<OpenSkyAction>,
}

/// A pending sensitive action waiting for explicit user approval.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingConfirmation {
    pub id: String,
    pub reason: String,
    pub action: OpenSkyAction,
}

/// One step entry shown in the OpenSky Island card log.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenSkyStep {
    pub step: u32,
    pub timestamp_ms: i64,
    pub summary: String,
    pub kind: String,
}

/// Current snapshot of OpenSky's session state returned to the UI.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct OpenSkyStatus {
    pub state: OpenSkyState,
    pub mode: OpenSkyMode,
    pub goal: String,
    pub step_count: u32,
    pub last_message: String,
    pub error: Option<String>,
    pub pending_confirmation: Option<PendingConfirmation>,
    pub annotations: Vec<OverlayAnnotation>,
    pub steps: Vec<OpenSkyStep>,
    pub hooks_active: bool,
    pub overlay_active: bool,
}

/// Event pushed to the Tauri frontend (`opensky:event`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenSkyEvent {
    pub status: OpenSkyStatus,
}

/// Current Unix epoch in milliseconds.
pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}
