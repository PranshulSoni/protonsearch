import { useCallback, useEffect, useState } from "react";
import { api, isTauriRuntime } from "../../bridge/api";
import type {
  DesktopSnapshot,
  MouseSpeed,
  OpenSkyEvent,
  OpenSkyMode,
  OpenSkyStatus,
} from "../../bridge/types";

const INITIAL_STATUS: OpenSkyStatus = {
  state: "idle",
  mode: "control",
  goal: "",
  stepCount: 0,
  lastMessage: "Ready. Type a desktop task or switch to Guide mode to highlight elements on screen.",
  error: null,
  pendingConfirmation: null,
  annotations: [],
  steps: [],
  hooksActive: false,
  overlayActive: false,
};

function stateLabel(state: OpenSkyStatus["state"]): string {
  switch (state) {
    case "observing":
      return "Observing";
    case "acting":
      return "Acting";
    case "paused_human":
      return "Paused (you took over)";
    case "confirming":
      return "Needs confirmation";
    case "error":
      return "Error";
    default:
      return "Idle";
  }
}

export function OpenSkyCard() {
  const [status, setStatus] = useState<OpenSkyStatus>(INITIAL_STATUS);
  const [input, setInput] = useState("");
  const [mode, setMode] = useState<OpenSkyMode>("control");
  const [mouseSpeed, setMouseSpeed] = useState<MouseSpeed>("normal");
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [snap, setSnap] = useState<DesktopSnapshot | null>(null);

  const isRunning =
    status.state === "observing" ||
    status.state === "acting" ||
    status.state === "paused_human" ||
    status.state === "confirming";

  useEffect(() => {
    let active = true;
    void api
      .openskyStatus()
      .then((next) => {
        if (active) {
          setStatus(next);
          setMode(next.mode);
        }
      })
      .catch(() => undefined);

    let unlisten: (() => void) | null = null;
    if (isTauriRuntime()) {
      void import("@tauri-apps/api/event").then(({ listen }) =>
        listen<OpenSkyEvent>("opensky:event", (event) => {
          if (active && event.payload?.status) {
            setStatus(event.payload.status);
          }
        }).then((fn) => {
          if (active) unlisten = fn;
          else fn();
        }),
      );
    }
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  const handleSubmit = useCallback(
    async (event?: React.FormEvent) => {
      event?.preventDefault();
      const text = input.trim();
      if (!text || busy) return;
      setBusy(true);
      setLocalError(null);
      try {
        const next = isRunning
          ? await api.openskySteer(text)
          : await api.openskyStart(text, { mode, mouseSpeed });
        setStatus(next);
        setInput("");
      } catch (err) {
        setLocalError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [busy, input, isRunning, mode, mouseSpeed],
  );

  const handleStop = useCallback(async () => {
    setLocalError(null);
    try {
      setStatus(await api.openskyStop());
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleResume = useCallback(async () => {
    setLocalError(null);
    try {
      setStatus(await api.openskyResume());
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleApprove = useCallback(async (approved: boolean) => {
    setLocalError(null);
    try {
      setStatus(await api.openskyApprove(approved));
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleClearOverlay = useCallback(async () => {
    setLocalError(null);
    try {
      setStatus(await api.openskyClearOverlay());
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleSnapshot = useCallback(async () => {
    setLocalError(null);
    try {
      const next = await api.openskySnapshot(false);
      setSnap(next);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const errorText = localError ?? status.error;

  return (
    <section
      className="island-card opensky-card"
      aria-label="OpenSky"
      style={{ display: "flex", flexDirection: "column", gap: 10, padding: "12px 14px", height: "100%" }}
    >
      <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <strong style={{ fontSize: 13, letterSpacing: "0.01em" }}>OpenSky</strong>
          <span
            role="status"
            style={{
              fontSize: 11,
              padding: "2px 8px",
              borderRadius: 999,
              background: isRunning ? "rgba(56, 189, 248, 0.2)" : "rgba(255, 255, 255, 0.08)",
              color: isRunning ? "#7dd3fc" : "inherit",
            }}
          >
            {stateLabel(status.state)}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button
            type="button"
            onClick={() => setMode((m) => (m === "control" ? "guide" : "control"))}
            disabled={isRunning}
            style={{
              fontSize: 11,
              padding: "3px 8px",
              borderRadius: 8,
              border: "1px solid rgba(255,255,255,0.14)",
              background: mode === "guide" ? "rgba(56, 189, 248, 0.22)" : "rgba(255,255,255,0.06)",
              color: "inherit",
              cursor: isRunning ? "not-allowed" : "pointer",
            }}
            title="Switch between full desktop control and visual annotation guidance only"
          >
            {mode === "control" ? "Control" : "Guide only"}
          </button>
          <button
            type="button"
            onClick={() =>
              setMouseSpeed((s) => (s === "normal" ? "fastest" : s === "fastest" ? "deliberate" : "normal"))
            }
            disabled={isRunning}
            style={{
              fontSize: 11,
              padding: "3px 8px",
              borderRadius: 8,
              border: "1px solid rgba(255,255,255,0.14)",
              background: "rgba(255,255,255,0.06)",
              color: "inherit",
              cursor: isRunning ? "not-allowed" : "pointer",
            }}
            title="Cursor movement speed"
          >
            Speed: {mouseSpeed}
          </button>
        </div>
      </header>

      <form onSubmit={(e) => void handleSubmit(e)} style={{ display: "flex", gap: 6 }}>
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={
            isRunning
              ? "Steer OpenSky mid-task…"
              : mode === "guide"
                ? "Ask OpenSky to highlight where to click…"
                : "Tell OpenSky what to do on screen…"
          }
          aria-label="OpenSky instruction"
          style={{
            flex: 1,
            fontSize: 12.5,
            padding: "7px 10px",
            borderRadius: 10,
            border: "1px solid rgba(255,255,255,0.14)",
            background: "rgba(255,255,255,0.06)",
            color: "inherit",
            outline: "none",
          }}
        />
        <button
          type="submit"
          disabled={busy || !input.trim()}
          style={{
            fontSize: 12,
            fontWeight: 600,
            padding: "7px 12px",
            borderRadius: 10,
            border: "none",
            background: "#38bdf8",
            color: "#09111a",
            cursor: busy || !input.trim() ? "not-allowed" : "pointer",
            opacity: busy || !input.trim() ? 0.5 : 1,
          }}
        >
          {isRunning ? "Steer" : "Run"}
        </button>
        {isRunning && (
          <button
            type="button"
            onClick={() => void handleStop()}
            style={{
              fontSize: 12,
              fontWeight: 600,
              padding: "7px 10px",
              borderRadius: 10,
              border: "none",
              background: "rgba(248, 113, 113, 0.22)",
              color: "#fca5a5",
              cursor: "pointer",
            }}
            title="Stop immediately (or press Esc twice anywhere)"
          >
            Stop
          </button>
        )}
      </form>

      {status.state === "paused_human" && (
        <div
          role="alert"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "7px 10px",
            borderRadius: 10,
            background: "rgba(251, 191, 36, 0.16)",
            fontSize: 12,
          }}
        >
          <span>You moved the mouse — OpenSky paused.</span>
          <button type="button" onClick={() => void handleResume()} style={{ fontSize: 11.5, padding: "3px 9px", borderRadius: 7 }}>
            Resume
          </button>
        </div>
      )}

      {status.pendingConfirmation && (
        <div
          role="alert"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 6,
            padding: "8px 10px",
            borderRadius: 10,
            background: "rgba(248, 113, 113, 0.16)",
            fontSize: 12,
          }}
        >
          <strong>Confirm sensitive action</strong>
          <span>{status.pendingConfirmation.reason}</span>
          <div style={{ display: "flex", gap: 6 }}>
            <button type="button" onClick={() => void handleApprove(true)} style={{ fontSize: 11.5, padding: "4px 10px", borderRadius: 7 }}>
              Allow
            </button>
            <button type="button" onClick={() => void handleApprove(false)} style={{ fontSize: 11.5, padding: "4px 10px", borderRadius: 7 }}>
              Skip
            </button>
          </div>
        </div>
      )}

      {errorText && (
        <div role="alert" style={{ fontSize: 11.5, color: "#fca5a5", padding: "4px 2px" }}>
          {errorText}
        </div>
      )}

      <div style={{ fontSize: 12, opacity: 0.85, lineHeight: 1.4 }}>{status.lastMessage}</div>

      <div
        style={{
          flex: 1,
          minHeight: 72,
          overflowY: "auto",
          display: "flex",
          flexDirection: "column",
          gap: 4,
          padding: "6px 8px",
          borderRadius: 10,
          background: "rgba(255,255,255,0.04)",
          fontSize: 11.5,
        }}
      >
        {status.steps.length === 0 ? (
          <span style={{ opacity: 0.6 }}>
            Double-press Esc anywhere to stop. Configure local Ollama (fara:7b / qwen2.5vl) or a cloud model in Plugins → OpenSky.
          </span>
        ) : (
          status.steps.map((step, i) => (
            <div key={`${step.timestampMs}-${i}`} style={{ display: "flex", gap: 6 }}>
              <span style={{ opacity: 0.55 }}>#{step.step}</span>
              <span>{step.summary}</span>
            </div>
          ))
        )}
      </div>

      <footer style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, fontSize: 11 }}>
        <div style={{ display: "flex", gap: 6 }}>
          <button
            type="button"
            onClick={() => void handleSnapshot()}
            style={{
              fontSize: 11,
              padding: "3px 8px",
              borderRadius: 8,
              border: "1px solid rgba(255,255,255,0.12)",
              background: "rgba(255,255,255,0.05)",
              color: "inherit",
              cursor: "pointer",
            }}
          >
            Test vision + UIA
          </button>
          {status.overlayActive && (
            <button
              type="button"
              onClick={() => void handleClearOverlay()}
              style={{
                fontSize: 11,
                padding: "3px 8px",
                borderRadius: 8,
                border: "1px solid rgba(255,255,255,0.12)",
                background: "rgba(255,255,255,0.05)",
                color: "inherit",
                cursor: "pointer",
              }}
            >
              Clear overlay ({status.annotations.length})
            </button>
          )}
        </div>
        <span style={{ opacity: 0.6 }}>
          {snap
            ? `${snap.elements.length} UIA · ${snap.captureMs + snap.uiaMs} ms`
            : "Esc×2 kill switch"}
        </span>
      </footer>
    </section>
  );
}
