import { useCallback, useEffect, useState } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { api, isTauriRuntime } from "../../bridge/api";
import type {
  DesktopSnapshot,
  MouseSpeed,
  OpenSkyEvent,
  OpenSkyMode,
  OpenSkyStatus,
} from "../../bridge/types";
import { CARD, CardError, CardHeader, FIELD, GLASS_BUTTON, GROUP, INPUT, PLAIN_BUTTON, PRIMARY_BUTTON } from "./CardChrome";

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

  const notice = "flex items-center justify-between gap-3 rounded-[20px] py-2 pr-2 pl-3.5 text-[13px] text-fg";

  return (
    <section aria-label="OpenSky" className={CARD}>
      <CardHeader
        logo="opensky"
        title="OpenSky"
        subtitle={stateLabel(status.state)}
        end={
          <div className="flex shrink-0 gap-1.5">
            <button
              type="button"
              onClick={() => setMode((m) => (m === "control" ? "guide" : "control"))}
              disabled={isRunning}
              title="Switch between full desktop control and visual annotation guidance only"
              className={GLASS_BUTTON}
            >
              {mode === "control" ? "Control" : "Guide only"}
            </button>
            <button
              type="button"
              onClick={() =>
                setMouseSpeed((s) => (s === "normal" ? "fastest" : s === "fastest" ? "deliberate" : "normal"))
              }
              disabled={isRunning}
              title="Cursor movement speed"
              className={GLASS_BUTTON}
            >
              Speed: {mouseSpeed}
            </button>
          </div>
        }
      />

      <form onSubmit={(e) => void handleSubmit(e)} className={cn(FIELD, "flex shrink-0 items-center gap-1.5 rounded-[22px] p-1.5")}>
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
          className={cn(INPUT, "h-8 flex-1 px-2.5")}
        />
        {isRunning ? (
          <button
            type="button"
            onClick={() => void handleStop()}
            title="Stop immediately (or press Esc twice anywhere)"
            className={cn(PLAIN_BUTTON, "bg-danger/15 text-danger")}
          >
            Stop
          </button>
        ) : null}
        <button type="submit" disabled={busy || !input.trim()} className={PRIMARY_BUTTON}>
          {isRunning ? "Steer" : "Run"}
        </button>
      </form>

      {status.state === "paused_human" ? (
        <div role="alert" className={cn(notice, "bg-warn/15")}>
          <span>You moved the mouse, so OpenSky paused.</span>
          <button type="button" onClick={() => void handleResume()} className={PRIMARY_BUTTON}>
            Resume
          </button>
        </div>
      ) : null}

      {status.pendingConfirmation ? (
        <div role="alert" className={cn(notice, "bg-danger/15")}>
          <span className="min-w-0">
            <strong className="block font-semibold">Confirm sensitive action</strong>
            {status.pendingConfirmation.reason}
          </span>
          <span className="flex shrink-0 gap-1.5">
            <button type="button" onClick={() => void handleApprove(false)} className={PLAIN_BUTTON}>
              Skip
            </button>
            <button type="button" onClick={() => void handleApprove(true)} className={PRIMARY_BUTTON}>
              Allow
            </button>
          </span>
        </div>
      ) : null}

      {errorText ? <CardError>{errorText}</CardError> : null}

      <ScrollArea className="min-h-0 flex-1">
        <div className={cn(GROUP, "px-3.5 py-2.5 text-[13px] leading-[19px]")}>
          <p className="text-fg">{status.lastMessage}</p>
          {status.steps.length === 0 ? (
            <p className="mt-1 text-fg-3">Pick the model it uses on the OpenSky plugin's page.</p>
          ) : (
            <ol className="mt-1.5 flex flex-col gap-1">
              {status.steps.map((step, i) => (
                <li key={`${step.timestampMs}-${i}`} className="flex gap-2.5 text-fg-2">
                  <span className="w-4 shrink-0 text-right tabular-nums text-fg-3">{step.step}</span>
                  <span>{step.summary}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </ScrollArea>

      <footer className="flex items-center justify-between gap-2 text-[12px] text-fg-3">
        <div className="flex gap-1.5">
          <button type="button" onClick={() => void handleSnapshot()} className={cn(PLAIN_BUTTON, "h-7 px-3 text-[12px]")}>
            Test what it sees
          </button>
          {status.overlayActive ? (
            <button type="button" onClick={() => void handleClearOverlay()} className={cn(PLAIN_BUTTON, "h-7 px-3 text-[12px]")}>
              Clear overlay ({status.annotations.length})
            </button>
          ) : null}
        </div>
        <span className="pr-1 tabular-nums">
          {snap ? `${snap.elements.length} controls found · ${snap.captureMs + snap.uiaMs} ms` : "Esc×2 kill switch"}
        </span>
      </footer>
    </section>
  );
}
