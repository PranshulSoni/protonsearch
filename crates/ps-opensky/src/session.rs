//! Pipelined OpenSky session coordinator:
//! observe (capture + UIA) -> plan (backend) -> guard (safety / guide mode) -> execute/annotate.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use anyhow::{bail, Result};

use crate::backend::{OpenAiCompatBackend, OpenSkyBackend};
use crate::capture::capture_desktop;
use crate::hooks::{HookSignals, SafetyHooks};
use crate::input::{classify_sensitive, describe_action, execute_input_action};
use crate::overlay::OverlayHandle;
use crate::types::*;
use crate::uia::{snapshot_foreground, MAX_UIA_ELEMENTS};

/// Callback invoked whenever OpenSky's session status changes.
pub type EventSink = Arc<dyn Fn(OpenSkyEvent) + Send + Sync>;

#[derive(Default)]
struct ApprovalGate {
    decision: Mutex<Option<bool>>,
    cv: Condvar,
}

impl ApprovalGate {
    fn reset(&self) {
        if let Ok(mut d) = self.decision.lock() {
            *d = None;
        }
    }

    fn resolve(&self, approved: bool) {
        if let Ok(mut d) = self.decision.lock() {
            *d = Some(approved);
            self.cv.notify_all();
        }
    }

    fn wait(&self, stop: &AtomicBool) -> bool {
        let Ok(mut guard) = self.decision.lock() else {
            return false;
        };
        while guard.is_none() && !stop.load(Ordering::SeqCst) {
            let Ok((next, _)) = self.cv.wait_timeout(guard, Duration::from_millis(120)) else {
                return false;
            };
            guard = next;
        }
        guard.unwrap_or(false) && !stop.load(Ordering::SeqCst)
    }
}

/// Long-lived service held in Tauri `AppState`.
pub struct OpenSkyService {
    status: Arc<Mutex<OpenSkyStatus>>,
    steering: Arc<Mutex<Vec<String>>>,
    signals: Arc<HookSignals>,
    running: Arc<AtomicBool>,
    approval: Arc<ApprovalGate>,
    overlay: Arc<OverlayHandle>,
    sink: Arc<Mutex<Option<EventSink>>>,
    backend: Arc<dyn OpenSkyBackend>,
    dry_run_input: bool,
}

impl Default for OpenSkyService {
    fn default() -> Self {
        Self::new()
    }
}

impl OpenSkyService {
    pub fn new() -> Self {
        Self::with_backend(Arc::new(OpenAiCompatBackend::new()), false)
    }

    /// Constructor for tests or custom model backends.
    pub fn with_backend(backend: Arc<dyn OpenSkyBackend>, dry_run_input: bool) -> Self {
        Self {
            status: Arc::new(Mutex::new(OpenSkyStatus::default())),
            steering: Arc::new(Mutex::new(Vec::new())),
            signals: HookSignals::new(),
            running: Arc::new(AtomicBool::new(false)),
            approval: Arc::new(ApprovalGate::default()),
            overlay: Arc::new(OverlayHandle::new()),
            sink: Arc::new(Mutex::new(None)),
            backend,
            dry_run_input,
        }
    }

    pub fn set_event_sink(&self, sink: EventSink) {
        if let Ok(mut slot) = self.sink.lock() {
            *slot = Some(sink);
        }
    }

    pub fn status(&self) -> OpenSkyStatus {
        self.status.lock().map(|s| s.clone()).unwrap_or_default()
    }

    /// Take an immediate perception snapshot (frame + foreground UIA elements) for diagnostics.
    pub fn snapshot(&self, max_frame_width: u32, include_image: bool) -> Result<DesktopSnapshot> {
        let t0 = Instant::now();
        let mut frame = capture_desktop(max_frame_width, 65)?;
        let capture_ms = t0.elapsed().as_millis() as u64;
        if !include_image {
            frame.jpeg_base64.clear();
        }
        let t1 = Instant::now();
        let (foreground_title, elements) = snapshot_foreground(MAX_UIA_ELEMENTS);
        let uia_ms = t1.elapsed().as_millis() as u64;
        Ok(DesktopSnapshot {
            foreground_title,
            frame,
            elements,
            capture_ms,
            uia_ms,
        })
    }

    /// Draw annotations directly on the native overlay (independent of an active run).
    pub fn annotate(&self, annotations: Vec<OverlayAnnotation>) -> OpenSkyStatus {
        self.overlay.set_annotations(annotations.clone());
        self.mutate_status(|s| {
            s.annotations = annotations;
            s.overlay_active = self.overlay.is_active();
        })
    }

    pub fn clear_overlay(&self) -> OpenSkyStatus {
        self.overlay.clear();
        self.mutate_status(|s| {
            s.annotations.clear();
            s.overlay_active = false;
        })
    }

    /// Start a new OpenSky session for `goal` using `config`.
    pub fn start(&self, goal: String, config: OpenSkyConfig) -> Result<OpenSkyStatus> {
        let goal = goal.trim().to_string();
        if goal.is_empty() {
            bail!("Enter a goal or instruction for OpenSky.");
        }
        if self.running.swap(true, Ordering::SeqCst) {
            bail!("OpenSky is already running. Steer the active session or stop it first.");
        }

        self.signals.reset();
        self.approval.reset();
        if let Ok(mut st) = self.steering.lock() {
            st.clear();
        }

        let initial = self.mutate_status(|s| {
            s.state = OpenSkyState::Observing;
            s.mode = config.mode;
            s.goal = goal.clone();
            s.step_count = 0;
            s.last_message = format!("Starting OpenSky ({})…", config.model);
            s.error = None;
            s.pending_confirmation = None;
            s.steps.clear();
            s.hooks_active = !self.dry_run_input;
        });

        let status = Arc::clone(&self.status);
        let steering = Arc::clone(&self.steering);
        let signals = Arc::clone(&self.signals);
        let running = Arc::clone(&self.running);
        let approval = Arc::clone(&self.approval);
        let overlay = Arc::clone(&self.overlay);
        let sink = Arc::clone(&self.sink);
        let backend = Arc::clone(&self.backend);
        let dry_run = self.dry_run_input;

        std::thread::spawn(move || {
            let mut hooks = if dry_run {
                None
            } else {
                Some(SafetyHooks::start(Arc::clone(&signals)))
            };

            run_loop(
                goal,
                config,
                status,
                steering,
                signals,
                running.clone(),
                approval,
                overlay,
                sink,
                backend,
                dry_run,
            );

            if let Some(ref mut h) = hooks {
                h.stop();
            }
            running.store(false, Ordering::SeqCst);
        });

        Ok(initial)
    }

    /// Send a mid-flight steering instruction to the running session (or resume after human takeover).
    pub fn steer(&self, instruction: String) -> OpenSkyStatus {
        let text = instruction.trim().to_string();
        if !text.is_empty() {
            if let Ok(mut st) = self.steering.lock() {
                st.push(text.clone());
            }
        }
        // Steering also clears human-takeover pause so the session resumes seamlessly.
        self.signals.human_takeover.store(false, Ordering::SeqCst);
        self.mutate_status(|s| {
            if s.state == OpenSkyState::PausedHuman {
                s.state = OpenSkyState::Observing;
            }
            if !text.is_empty() {
                s.steps.push(OpenSkyStep {
                    step: s.step_count,
                    timestamp_ms: now_ms(),
                    summary: format!("Steered: {text}"),
                    kind: "steer".into(),
                });
            }
        })
    }

    /// Resume after physical mouse takeover without adding new text.
    pub fn resume(&self) -> OpenSkyStatus {
        self.steer(String::new())
    }

    /// Approve or reject a pending sensitive action confirmation.
    pub fn approve(&self, approved: bool) -> OpenSkyStatus {
        self.approval.resolve(approved);
        self.mutate_status(|s| {
            s.pending_confirmation = None;
            if s.state == OpenSkyState::Confirming {
                s.state = if approved {
                    OpenSkyState::Acting
                } else {
                    OpenSkyState::Observing
                };
            }
        })
    }

    /// Immediately stop the active session and clear any pending confirmation.
    pub fn stop(&self) -> OpenSkyStatus {
        self.signals.stop_requested.store(true, Ordering::SeqCst);
        self.approval.resolve(false);
        self.mutate_status(|s| {
            s.state = OpenSkyState::Idle;
            s.pending_confirmation = None;
            s.hooks_active = false;
            s.last_message = "Stopped.".into();
        })
    }

    fn mutate_status<F: FnOnce(&mut OpenSkyStatus)>(&self, f: F) -> OpenSkyStatus {
        mutate_and_emit(&self.status, &self.sink, f)
    }
}

fn mutate_and_emit<F: FnOnce(&mut OpenSkyStatus)>(
    status: &Arc<Mutex<OpenSkyStatus>>,
    sink: &Arc<Mutex<Option<EventSink>>>,
    f: F,
) -> OpenSkyStatus {
    let snapshot = {
        let mut guard = status.lock().unwrap_or_else(|e| e.into_inner());
        f(&mut guard);
        if guard.steps.len() > 40 {
            let drain = guard.steps.len() - 40;
            guard.steps.drain(0..drain);
        }
        guard.clone()
    };
    if let Ok(guard) = sink.lock() {
        if let Some(cb) = guard.as_ref() {
            cb(OpenSkyEvent {
                status: snapshot.clone(),
            });
        }
    }
    snapshot
}

#[allow(clippy::too_many_arguments)]
fn run_loop(
    goal: String,
    config: OpenSkyConfig,
    status: Arc<Mutex<OpenSkyStatus>>,
    steering: Arc<Mutex<Vec<String>>>,
    signals: Arc<HookSignals>,
    running: Arc<AtomicBool>,
    approval: Arc<ApprovalGate>,
    overlay: Arc<OverlayHandle>,
    sink: Arc<Mutex<Option<EventSink>>>,
    backend: Arc<dyn OpenSkyBackend>,
    dry_run: bool,
) {
    let mut history: Vec<String> = Vec::new();
    let max_steps = config.max_steps.clamp(1, 60);

    for step in 1..=max_steps {
        if signals.stop_requested.load(Ordering::SeqCst) {
            break;
        }

        // Wait cleanly if the user grabbed the physical mouse.
        while signals.human_takeover.load(Ordering::SeqCst) {
            mutate_and_emit(&status, &sink, |s| {
                s.state = OpenSkyState::PausedHuman;
                s.last_message = "Paused — you took control of the mouse. Resume or steer when ready.".into();
            });
            std::thread::sleep(Duration::from_millis(150));
            if signals.stop_requested.load(Ordering::SeqCst) {
                break;
            }
        }
        if signals.stop_requested.load(Ordering::SeqCst) {
            break;
        }

        mutate_and_emit(&status, &sink, |s| {
            s.state = OpenSkyState::Observing;
            s.step_count = step;
        });

        let frame = if dry_run {
            ScreenFrame {
                origin_x: 0,
                origin_y: 0,
                screen_width: 1920,
                screen_height: 1080,
                frame_width: 1280,
                frame_height: 720,
                captured_at_ms: now_ms(),
                frame_hash: step as u64,
                jpeg_base64: String::new(),
            }
        } else {
            match capture_desktop(config.max_frame_width, 65) {
                Ok(f) => f,
                Err(err) => {
                    mutate_and_emit(&status, &sink, |s| {
                        s.state = OpenSkyState::Error;
                        s.error = Some(err.to_string());
                        s.hooks_active = false;
                    });
                    return;
                }
            }
        };

        let (fg_title, elements) = if !dry_run && config.use_uia {
            snapshot_foreground(MAX_UIA_ELEMENTS)
        } else {
            (String::new(), Vec::new())
        };

        let steering_notes = steering.lock().map(|g| g.clone()).unwrap_or_default();

        let plan = match backend.plan(
            &config,
            &goal,
            &steering_notes,
            &history,
            &fg_title,
            &frame,
            &elements,
        ) {
            Ok(p) => p,
            Err(err) => {
                mutate_and_emit(&status, &sink, |s| {
                    s.state = OpenSkyState::Error;
                    s.error = Some(err.to_string());
                    s.hooks_active = false;
                });
                return;
            }
        };

        if !plan.message.is_empty() {
            let msg = plan.message.clone();
            mutate_and_emit(&status, &sink, |s| {
                s.last_message = msg;
            });
        }

        if plan.actions.is_empty() {
            mutate_and_emit(&status, &sink, |s| {
                s.state = OpenSkyState::Idle;
                s.hooks_active = false;
            });
            return;
        }

        for action in plan.actions {
            if signals.stop_requested.load(Ordering::SeqCst) {
                break;
            }
            if signals.human_takeover.load(Ordering::SeqCst) {
                break;
            }

            // In Guide mode, convert click actions into non-destructive circle annotations.
            let effective = if config.mode == OpenSkyMode::Guide {
                match action {
                    OpenSkyAction::Click { x, y, label }
                    | OpenSkyAction::DoubleClick { x, y, label }
                    | OpenSkyAction::RightClick { x, y, label } => OpenSkyAction::Annotate {
                        annotation: OverlayAnnotation {
                            kind: AnnotationKind::Circle,
                            x,
                            y,
                            width: 64,
                            height: 64,
                            label: if label.is_empty() { "Click here".into() } else { label },
                            color: "#38bdf8".into(),
                        },
                    },
                    other => other,
                }
            } else {
                action
            };

            // Synchronous safety gate for sensitive actions.
            if config.mode == OpenSkyMode::Control && config.confirm_sensitive {
                if let Some(reason) = classify_sensitive(&effective, &fg_title) {
                    approval.reset();
                    let pending = PendingConfirmation {
                        id: format!("confirm-{step}-{}", now_ms()),
                        reason: reason.clone(),
                        action: effective.clone(),
                    };
                    mutate_and_emit(&status, &sink, |s| {
                        s.state = OpenSkyState::Confirming;
                        s.pending_confirmation = Some(pending);
                        s.last_message = format!("Confirmation required: {reason}");
                    });
                    if !approval.wait(&signals.stop_requested) {
                        history.push(format!("Skipped (user declined): {}", describe_action(&effective)));
                        continue;
                    }
                }
            }

            let desc = describe_action(&effective);
            mutate_and_emit(&status, &sink, |s| {
                s.state = OpenSkyState::Acting;
                s.steps.push(OpenSkyStep {
                    step,
                    timestamp_ms: now_ms(),
                    summary: desc.clone(),
                    kind: "action".into(),
                });
            });

            match &effective {
                OpenSkyAction::Done { summary } => {
                    let msg = if summary.is_empty() {
                        "Done.".to_string()
                    } else {
                        summary.clone()
                    };
                    mutate_and_emit(&status, &sink, |s| {
                        s.state = OpenSkyState::Idle;
                        s.last_message = msg;
                        s.hooks_active = false;
                    });
                    return;
                }
                OpenSkyAction::Annotate { annotation } => {
                    let mut list = overlay.current();
                    list.push(annotation.clone());
                    overlay.set_annotations(list.clone());
                    mutate_and_emit(&status, &sink, |s| {
                        s.annotations = list;
                        s.overlay_active = overlay.is_active();
                    });
                }
                OpenSkyAction::ClearAnnotations => {
                    overlay.clear();
                    mutate_and_emit(&status, &sink, |s| {
                        s.annotations.clear();
                        s.overlay_active = false;
                    });
                }
                other => {
                    if !dry_run {
                        if let Err(err) = execute_input_action(other, config.mouse_speed) {
                            mutate_and_emit(&status, &sink, |s| {
                                s.state = OpenSkyState::Error;
                                s.error = Some(err.to_string());
                                s.hooks_active = false;
                            });
                            return;
                        }
                    }
                }
            }

            history.push(desc);
        }

        if !dry_run {
            std::thread::sleep(Duration::from_millis(120));
        }
    }

    running.store(false, Ordering::SeqCst);
    mutate_and_emit(&status, &sink, |s| {
        if s.state != OpenSkyState::Error {
            s.state = OpenSkyState::Idle;
        }
        s.pending_confirmation = None;
        s.hooks_active = false;
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    struct MockBackend {
        calls: AtomicUsize,
    }

    impl OpenSkyBackend for MockBackend {
        fn plan(
            &self,
            _config: &OpenSkyConfig,
            _goal: &str,
            _steering: &[String],
            _history: &[String],
            _fg: &str,
            _frame: &ScreenFrame,
            _elements: &[UiElement],
        ) -> Result<ModelPlan> {
            let n = self.calls.fetch_add(1, Ordering::SeqCst);
            if n == 0 {
                Ok(ModelPlan {
                    thought: "locate dark mode".into(),
                    message: "Pointing to dark mode".into(),
                    actions: vec![OpenSkyAction::Click {
                        x: 200,
                        y: 300,
                        label: "Dark mode".into(),
                    }],
                })
            } else {
                Ok(ModelPlan {
                    thought: "complete".into(),
                    message: "All set".into(),
                    actions: vec![OpenSkyAction::Done {
                        summary: "Highlighted Dark mode".into(),
                    }],
                })
            }
        }
    }

    #[test]
    fn guide_mode_converts_clicks_to_annotations_without_executing_input() {
        let svc = OpenSkyService::with_backend(Arc::new(MockBackend { calls: AtomicUsize::new(0) }), true);
        let cfg = OpenSkyConfig {
            mode: OpenSkyMode::Guide,
            max_steps: 4,
            ..Default::default()
        };
        svc.start("Show me dark mode".into(), cfg).unwrap();

        for _ in 0..50 {
            if svc.status().state == OpenSkyState::Idle {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }

        let st = svc.status();
        assert_eq!(st.state, OpenSkyState::Idle);
        assert_eq!(st.annotations.len(), 1);
        assert_eq!(st.annotations[0].label, "Dark mode");
        assert_eq!(st.last_message, "Highlighted Dark mode");
    }
}
