//! OpenSky — open-source, Windows-native real-time computer-use harness for Swoop.
//!
//! Architecture:
//! - `capture`: fast virtual-desktop capture, downscaling, JPEG encoding, and dirty-frame hashing.
//! - `uia`: low-latency Windows UI Automation (`IUIAutomation`) foreground element tree snapshotter.
//! - `input`: direct Win32 `SendInput` mouse/keyboard/scroll/hotkey executor with sensitivity checks.
//! - `hooks`: low-level `WH_KEYBOARD_LL` (double-Esc kill switch) and `WH_MOUSE_LL` (human takeover).
//! - `overlay`: click-through topmost layered Win32 overlay for circles, boxes, labels, and pointers.
//! - `backend`: pluggable `OpenSkyBackend` trait + OpenAI-compatible Vision/Tool backend (Ollama,
//!   llama.cpp, vLLM, OpenAI, OpenRouter, Gemini).
//! - `session`: pipelined `OpenSkyService` managing continuous observe -> plan -> guard -> act loops.

pub mod backend;
pub mod capture;
pub mod hooks;
pub mod input;
pub mod overlay;
pub mod session;
pub mod types;
pub mod uia;

pub use backend::{validate_endpoint_url, OpenAiCompatBackend, OpenSkyBackend};
pub use session::{EventSink, OpenSkyService};
pub use types::*;
