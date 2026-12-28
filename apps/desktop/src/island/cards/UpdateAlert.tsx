import { useEffect, useState } from "react";
import { ArrowDownToLine, X } from "lucide-react";
import { api, isTauriRuntime } from "../../bridge/api";
import type { AvailableUpdate } from "../../bridge/types";
import { ICON_BUTTON, PLAIN_BUTTON, PRIMARY_BUTTON } from "./CardChrome";

/**
 * The island's update alert: when the automatic check (Settings > Updates)
 * finds a new stable version, the island pops open with it instead of a Windows
 * notification. Update downloads it (verified against GitHub's SHA-256 on the Rust
 * side), starts the installer and closes Swoop; Later dismisses it.
 */
export function UpdateAlert({ update, onClose }: { update: AvailableUpdate; onClose: () => void }) {
  const [state, setState] = useState<{ kind: "ready" } | { kind: "downloading"; percent: number } | { kind: "error"; text: string }>({
    kind: "ready",
  });

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let off: (() => void) | undefined;
    void import("@tauri-apps/api/event").then(({ listen }) =>
      listen<{ downloaded: number; total: number }>("update:progress", (event) =>
        setState((current) =>
          current.kind === "downloading"
            ? { kind: "downloading", percent: Math.round((event.payload.downloaded / Math.max(1, event.payload.total)) * 100) }
            : current,
        ),
      ).then((unlisten) => (off = unlisten)),
    );
    return () => off?.();
  }, []);

  const install = () => {
    setState({ kind: "downloading", percent: 0 });
    api.updateInstall(update.version).catch((reason) => setState({ kind: "error", text: String(reason) }));
  };

  const detail =
    state.kind === "downloading"
      ? `Downloading… ${state.percent}%`
      : state.kind === "error"
        ? state.text
        : "A new version of Swoop is ready.";

  return (
    <div role="alert" className="flex h-full w-full items-center gap-3 px-4">
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-hi/20 text-hi">
        <ArrowDownToLine size={19} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-semibold tracking-[-0.01em] text-fg">Update to {update.version}</p>
        <p className={"truncate text-[12px] " + (state.kind === "error" ? "text-danger" : "text-fg-3")}>{detail}</p>
      </div>
      {state.kind === "downloading" ? null : (
        <>
          <button
            type="button"
            onClick={onClose}
            className={PLAIN_BUTTON}
          >
            Later
          </button>
          <button
            type="button"
            onClick={install}
            className={PRIMARY_BUTTON}
          >
            {state.kind === "error" ? "Try again" : "Update"}
          </button>
        </>
      )}
      <button
        type="button"
        aria-label="Dismiss"
        onClick={onClose}
        className={ICON_BUTTON}
      >
        <X size={16} />
      </button>
    </div>
  );
}
