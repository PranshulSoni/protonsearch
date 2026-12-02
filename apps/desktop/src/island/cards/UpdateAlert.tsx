import { useEffect, useState } from "react";
import { ArrowDownToLine, X } from "lucide-react";
import { api, isTauriRuntime } from "../../bridge/api";
import type { AvailableUpdate } from "../../bridge/types";

/**
 * The island's update alert: when the automatic check (Settings > General > Updates)
 * finds a new stable version, the island pops open with it instead of a Windows
 * notification. Update downloads it (verified against GitHub's SHA-256 on the Rust
 * side), starts the installer and closes ProtonSearch; Later dismisses it.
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
        : "A new version of ProtonSearch is ready.";

  return (
    <div role="alert" className="flex h-full w-full items-center gap-3 px-4">
      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-hi/20 text-hi">
        <ArrowDownToLine size={17} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[14px] font-semibold text-fg">Update to {update.version}</p>
        <p className={"truncate text-[12px] " + (state.kind === "error" ? "text-danger" : "text-fg-3")}>{detail}</p>
      </div>
      {state.kind === "downloading" ? null : (
        <>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 shrink-0 items-center rounded-full bg-raised px-3 text-[12px] text-fg-2 hover:text-fg"
          >
            Later
          </button>
          <button
            type="button"
            onClick={install}
            className="flex h-8 shrink-0 items-center gap-1 rounded-full bg-hi px-3 text-[12px] font-medium text-[#0b0d0e]"
          >
            {state.kind === "error" ? "Try again" : "Update"}
          </button>
        </>
      )}
      <button
        type="button"
        aria-label="Dismiss"
        onClick={onClose}
        className="grid size-7 shrink-0 place-items-center rounded-full text-fg-3 hover:bg-hover hover:text-fg"
      >
        <X size={14} />
      </button>
    </div>
  );
}
