//! Opt-in "Hey <name>" wake word (objective 16). Windows' own on-device speech
//! recognizer listens for exactly one phrase (a list grammar, no dictation), so no
//! audio leaves the PC, nothing is recorded and idle cost stays small. One listener
//! thread at a time: configure() stops the old one before starting the new one, so a
//! renamed assistant stops answering to its old name. Detections are dropped while the
//! assistant is already open (its own voice can't wake it) and for a few seconds after
//! each wake.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WakeStatus {
    /// "off", "starting", "listening" or "error".
    pub state: &'static str,
    pub phrase: String,
    pub message: Option<String>,
}

static STATUS: Mutex<Option<WakeStatus>> = Mutex::new(None);
static STOP: Mutex<Option<Sender<Msg>>> = Mutex::new(None);
static GENERATION: AtomicU64 = AtomicU64::new(0);
/// The assistant is open (listening, thinking or speaking): ignore the wake phrase.
static BUSY: AtomicBool = AtomicBool::new(false);
const COOLDOWN: Duration = Duration::from_secs(3);
const RETRY: Duration = Duration::from_secs(10);

enum Msg {
    Stop,
    Ended(String),
}

pub fn phrase_for(name: &str) -> String {
    format!("Hey {name}")
}

pub fn status() -> WakeStatus {
    STATUS.lock().unwrap().clone().unwrap_or(WakeStatus { state: "off", phrase: String::new(), message: None })
}

fn set_status(generation: u64, state: &'static str, phrase: &str, message: Option<String>) {
    if GENERATION.load(Ordering::SeqCst) == generation {
        *STATUS.lock().unwrap() = Some(WakeStatus { state, phrase: phrase.to_string(), message });
    }
}

pub fn set_busy(busy: bool) {
    BUSY.store(busy, Ordering::SeqCst);
}

/// Starts, restarts or stops the listener to match the settings.
pub fn configure(enabled: bool, name: &str, on_wake: Arc<dyn Fn() + Send + Sync>) {
    let generation = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    if let Some(old) = STOP.lock().unwrap().take() {
        let _ = old.send(Msg::Stop);
    }
    let phrase = phrase_for(name);
    if !enabled {
        set_status(generation, "off", &phrase, None);
        return;
    }
    set_status(generation, "starting", &phrase, None);
    let (tx, rx) = channel();
    *STOP.lock().unwrap() = Some(tx.clone());
    std::thread::spawn(move || loop {
        let outcome = listen(generation, &phrase, &tx, &rx, on_wake.clone());
        if GENERATION.load(Ordering::SeqCst) != generation {
            return;
        }
        match outcome {
            // Stopped on purpose.
            Ok(None) => return,
            // The session ended by itself (microphone unplugged or blocked, sleep): retry.
            Ok(Some(reason)) => set_status(generation, "error", &phrase, Some(format!("{reason} Trying again shortly."))),
            // Setup failed (no speech language, no microphone access): say why and stop.
            Err(message) => {
                set_status(generation, "error", &phrase, Some(message));
                return;
            }
        }
        if let Ok(Msg::Stop) = rx.recv_timeout(RETRY) {
            return;
        }
    });
}

#[cfg(windows)]
fn listen(
    generation: u64,
    phrase: &str,
    tx: &Sender<Msg>,
    rx: &std::sync::mpsc::Receiver<Msg>,
    on_wake: Arc<dyn Fn() + Send + Sync>,
) -> Result<Option<String>, String> {
    use windows::core::HSTRING;
    use windows::Foundation::Collections::IIterable;
    use windows::Foundation::{TimeSpan, TypedEventHandler};
    use windows::Media::SpeechRecognition::*;
    use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};

    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
    let fail = |what: &str, e: windows::core::Error| format!("{what}: {}", e.message());
    let recognizer = SpeechRecognizer::new().map_err(|e| fail("Windows speech recognition isn't available", e))?;
    let list: IIterable<HSTRING> = vec![HSTRING::from(phrase)].try_into().map_err(|e| fail("Couldn't set the wake phrase", e))?;
    let constraint = SpeechRecognitionListConstraint::Create(&list).map_err(|e| fail("Couldn't set the wake phrase", e))?;
    recognizer
        .Constraints()
        .and_then(|c| c.Append(&constraint))
        .map_err(|e| fail("Couldn't set the wake phrase", e))?;
    let compiled = recognizer
        .CompileConstraintsAsync()
        .and_then(|op| op.get())
        .and_then(|r| r.Status())
        .map_err(|e| fail("Windows can't recognise speech in your language", e))?;
    if compiled != SpeechRecognitionResultStatus::Success {
        return Err(format!("Windows can't listen for \"{phrase}\" ({compiled:?}). Try a different name or install a speech language in Windows Settings > Time & language > Speech."));
    }
    let session = recognizer.ContinuousRecognitionSession().map_err(|e| fail("Couldn't start listening", e))?;
    // Keep listening through silence; ~100 days in 100 ns units.
    let _ = session.SetAutoStopSilenceTimeout(TimeSpan { Duration: 100 * 24 * 3600 * 10_000_000 });
    let last = Mutex::new(Instant::now() - COOLDOWN);
    let expected = phrase.to_lowercase();
    session
        .ResultGenerated(&TypedEventHandler::new(
            move |_, args: &Option<SpeechContinuousRecognitionResultGeneratedEventArgs>| {
                let Some(result) = args.as_ref().and_then(|a| a.Result().ok()) else { return Ok(()) };
                let confident = matches!(
                    result.Confidence(),
                    Ok(SpeechRecognitionConfidence::High) | Ok(SpeechRecognitionConfidence::Medium)
                );
                let text = result.Text().map(|t| t.to_string().to_lowercase()).unwrap_or_default();
                if !confident || text != expected || BUSY.load(Ordering::SeqCst) || GENERATION.load(Ordering::SeqCst) != generation {
                    return Ok(());
                }
                let mut last = last.lock().unwrap();
                if last.elapsed() >= COOLDOWN {
                    *last = Instant::now();
                    on_wake();
                }
                Ok(())
            },
        ))
        .map_err(|e| fail("Couldn't start listening", e))?;
    let ended = tx.clone();
    session
        .Completed(&TypedEventHandler::new(
            move |_, args: &Option<SpeechContinuousRecognitionCompletedEventArgs>| {
                let status = args.as_ref().and_then(|a| a.Status().ok());
                let reason = match status {
                    Some(SpeechRecognitionResultStatus::MicrophoneUnavailable) => "The microphone isn't available.".to_string(),
                    Some(SpeechRecognitionResultStatus::UserCanceled) | Some(SpeechRecognitionResultStatus::Success) => {
                        "Listening stopped.".to_string()
                    }
                    other => format!("Listening stopped ({other:?})."),
                };
                let _ = ended.send(Msg::Ended(reason));
                Ok(())
            },
        ))
        .map_err(|e| fail("Couldn't start listening", e))?;
    session.StartAsync().and_then(|op| op.get()).map_err(|e| {
        if e.code().0 as u32 == 0x8004_5509 {
            "Microphone access is blocked. Turn on Settings > Privacy & security > Microphone > Let desktop apps access your microphone.".to_string()
        } else {
            fail("Couldn't start listening", e)
        }
    })?;
    set_status(generation, "listening", phrase, None);
    let outcome = match rx.recv() {
        Ok(Msg::Ended(reason)) => Some(reason),
        _ => None,
    };
    if outcome.is_none() {
        let _ = session.StopAsync().and_then(|op| op.get());
    }
    Ok(outcome)
}

#[cfg(not(windows))]
fn listen(
    _: u64,
    _: &str,
    _: &Sender<Msg>,
    _: &std::sync::mpsc::Receiver<Msg>,
    _: Arc<dyn Fn() + Send + Sync>,
) -> Result<Option<String>, String> {
    Err("The wake word needs Windows.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Live (Windows): the recognizer accepts the phrase and starts, a rename replaces the
    /// listener, and turning it off stops it. cargo test -p protonsearch-v2 live_wake -- --ignored
    #[test]
    #[ignore]
    fn live_wake_listener_follows_the_name() {
        let wake: Arc<dyn Fn() + Send + Sync> = Arc::new(|| {});
        configure(true, "Donna", wake.clone());
        let wait = |want: &str| {
            for _ in 0..100 {
                let s = status();
                if s.state != "starting" {
                    return s;
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            panic!("still starting, wanted {want}");
        };
        let s = wait("listening");
        assert_eq!((s.state, s.phrase.as_str()), ("listening", "Hey Donna"), "{:?}", s.message);
        configure(true, "Friday", wake.clone());
        let s = wait("listening");
        assert_eq!((s.state, s.phrase.as_str()), ("listening", "Hey Friday"), "{:?}", s.message);
        configure(false, "Friday", wake);
        assert_eq!(status().state, "off");
    }
}

#[cfg(test)]
mod hearing_tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    fn heard_within(heard: &AtomicUsize, secs: u64) -> usize {
        let start = heard.load(Ordering::SeqCst);
        std::thread::sleep(Duration::from_secs(secs));
        heard.load(Ordering::SeqCst) - start
    }

    /// Live and interactive (a person speaks; the PC's own speakers are filtered out by
    /// the microphone's echo cancellation, so playback can't stand in):
    /// cargo test -p protonsearch-v2 live_wake_hears -- --ignored --nocapture
    #[test]
    #[ignore]
    fn live_wake_hears_only_the_current_name() {
        let heard = Arc::new(AtomicUsize::new(0));
        let count = heard.clone();
        let wake: Arc<dyn Fn() + Send + Sync> = Arc::new(move || {
            count.fetch_add(1, Ordering::SeqCst);
        });
        configure(true, "Donna", wake.clone());
        std::thread::sleep(Duration::from_secs(3));
        assert_eq!(status().state, "listening", "{:?}", status().message);
        eprintln!(">>> Say \"Hey Donna\" now (10 s)");
        let donna = heard_within(&heard, 10);
        configure(true, "Friday", wake.clone());
        std::thread::sleep(Duration::from_secs(3));
        eprintln!(">>> Say \"Hey Donna\" again; it should NOT wake (10 s)");
        let old = heard_within(&heard, 10);
        eprintln!(">>> Say \"Hey Friday\" now (10 s)");
        let friday = heard_within(&heard, 10);
        configure(false, "Friday", wake);
        assert_eq!((donna, old, friday), (1, 0, 1));
    }
}
