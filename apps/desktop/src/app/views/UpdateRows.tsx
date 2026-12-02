// Settings > General > Updates: the installed version, a manual check against the
// official stable releases, release notes, download with progress, then the installer.
// The Rust side verifies the installer's SHA-256 before running it.

import { useEffect, useState } from "react";
import { useApp } from "../../App";
import { api, isTauriRuntime } from "../../bridge/api";
import type { AvailableUpdate } from "../../bridge/types";
import { Switch } from "../ui";
import { PrefRow } from "./PrefRow";

type State =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "current" }
  | { kind: "available"; update: AvailableUpdate }
  | { kind: "downloading"; update: AvailableUpdate; downloaded: number; total: number }
  | { kind: "installing" }
  | { kind: "error"; text: string; update?: AvailableUpdate };

const mb = (bytes: number) => (bytes / 1048576).toFixed(1) + " MB";

export default function UpdateRows({ version }: { version?: string }) {
  const { settings, updateSettings } = useApp();
  const [state, setState] = useState<State>({ kind: "idle" });

  // Download progress from the Rust side.
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let off: (() => void) | undefined;
    void import("@tauri-apps/api/event").then(({ listen }) =>
      listen<{ downloaded: number; total: number }>("update:progress", (event) =>
        setState((current) =>
          current.kind === "downloading" ? { ...current, downloaded: event.payload.downloaded, total: event.payload.total } : current,
        ),
      ).then((unlisten) => (off = unlisten)),
    );
    return () => off?.();
  }, []);

  const check = async () => {
    setState({ kind: "checking" });
    try {
      const result = await api.updateCheck();
      setState(result.update ? { kind: "available", update: result.update } : { kind: "current" });
    } catch (reason) {
      setState({ kind: "error", text: String(reason) });
    }
  };

  const install = async (update: AvailableUpdate) => {
    setState({ kind: "downloading", update, downloaded: 0, total: update.size });
    try {
      await api.updateInstall(update.version);
      setState({ kind: "installing" });
    } catch (reason) {
      setState({ kind: "error", text: String(reason), update });
    }
  };

  const busy = state.kind === "checking" || state.kind === "downloading" || state.kind === "installing";
  const update = state.kind === "available" || state.kind === "downloading" ? state.update : state.kind === "error" ? state.update : undefined;
  const status =
    state.kind === "checking"
      ? "Checking…"
      : state.kind === "current"
        ? "You're up to date"
        : state.kind === "available"
          ? `Version ${state.update.version} is available (${mb(state.update.size)})`
          : state.kind === "downloading"
            ? `Downloading… ${mb(state.downloaded)} of ${mb(state.total)}`
            : state.kind === "installing"
              ? "Starting the installer. ProtonSearch will close."
              : state.kind === "error"
                ? state.text
                : "";

  return (
    <>
      <PrefRow title="Check for updates" description={"Installed version " + (version ?? "unknown")}>
        <span className="prefs-row-value" role="status">
          {status}
        </span>
        {state.kind === "available" || (state.kind === "error" && update) ? (
          <button type="button" className="btn btn-primary" onClick={() => void install(update!)}>
            {state.kind === "error" ? "Try again" : "Download and install"}
          </button>
        ) : (
          <button type="button" className="btn" disabled={busy || !version} onClick={() => void check()}>
            Check now
          </button>
        )}
      </PrefRow>
      {state.kind === "downloading" ? (
        <progress className="update-progress" max={state.total || 1} value={state.downloaded} aria-label="Download progress" />
      ) : null}
      {update ? (
        <details className="update-notes">
          <summary>What's new in {update.title}</summary>
          <p>{update.notes.trim() || "No release notes."}</p>
          <p className="update-notes-meta">Your settings, plugins and data are kept. The download is checked against GitHub's SHA-256 before it runs.</p>
        </details>
      ) : null}
      <PrefRow title="Check automatically" description="Looks for a new stable version a minute after start and notifies you.">
        <Switch
          checked={settings.autoUpdateCheck}
          label="Check for updates automatically"
          onChange={(autoUpdateCheck) => void updateSettings({ autoUpdateCheck }).catch(() => undefined)}
        />
      </PrefRow>
    </>
  );
}
