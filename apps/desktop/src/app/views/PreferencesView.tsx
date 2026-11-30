// Settings: a section list on the left and the selected section on the right.
// Every change saves as it is made; one inline status line reports the result.

import { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "../../App";
import { api, type HotkeyKind } from "../../bridge/api";
import type { AppInfo, SettingsPatch, WebSearchEngine } from "../../bridge/types";
import { formatNumber } from "../../lib/format";
import { checkForUpdate, RELEASES_PAGE, type UpdateCheck } from "../../lib/updates";
import { indexCountText, relativeTime, stateLabel } from "../describe";
import { HotkeyCapture } from "../HotkeyInput";
import { SECTION_EYEBROWS, type Section } from "../sections";
import { useIslandSettings } from "../useIslandSettings";
import { RouteHeading, SegmentedControl, StateNotice, Switch } from "../ui";
import CalendarAccountRow from "./CalendarAccountRow";
import IntegrationsSettings from "./IntegrationsSettings";
import IslandCardsSettings from "./IslandSettingsView";
import { PrefRow } from "./PrefRow";
import "./settings.css";

type SectionId = "general" | "cards" | "windows" | "diagnostics";

const SECTIONS: { id: SectionId; label: string }[] = [
  { id: "general", label: "General" },
  { id: "cards", label: "Cards & order" },
  { id: "windows", label: "Windows integration" },
  { id: "diagnostics", label: "Diagnostics" },
];

const WEB_SEARCH_ENGINES: { value: WebSearchEngine; label: string }[] = [
  { value: "google", label: "Google" },
  { value: "bing", label: "Bing" },
  { value: "duck_duck_go", label: "DuckDuckGo" },
  { value: "you_tube", label: "YouTube" },
];

const SAVED = "Saved";
const SAVE_FAILED = "Couldn't save. The previous setting is still active.";

interface Notice {
  tone: "ok" | "error";
  text: string;
}

function ValueRow({ title, value }: { title: string; value: string }) {
  return (
    <PrefRow title={title}>
      <span className="prefs-row-value">{value}</span>
    </PrefRow>
  );
}

// GitHub is asked only when the button is clicked.
function UpdateRow({ version }: { version?: string }) {
  const [check, setCheck] = useState<UpdateCheck | { kind: "checking" } | null>(null);

  const run = async () => {
    if (!version) return;
    setCheck({ kind: "checking" });
    setCheck(await checkForUpdate(version));
  };

  const download = async () => {
    const outcome = await api.openResult({ type: "open_url", url: RELEASES_PAGE }).catch(() => null);
    if (!outcome?.ok) setCheck({ kind: "error", text: "Couldn't open the download page." });
  };

  const text = !check
    ? ""
    : check.kind === "checking"
      ? "Checking…"
      : check.kind === "current"
        ? "You're up to date"
        : check.kind === "available"
          ? `Version ${check.version} is available`
          : check.text;

  return (
    <PrefRow title="Check for updates" description={"Current version " + (version ?? "unknown")}>
      <span className="prefs-row-value" role="status">
        {text}
      </span>
      {check?.kind === "available" ? (
        <button type="button" className="btn btn-primary" onClick={() => void download()}>
          Download
        </button>
      ) : (
        <button
          type="button"
          className="btn"
          disabled={!version || check?.kind === "checking"}
          onClick={() => void run()}
        >
          Check now
        </button>
      )}
    </PrefRow>
  );
}

export default function PreferencesView({ onNavigate }: { onNavigate: (section: Section) => void }) {
  const { settings, status, updateSettings, indexCommand } = useApp();
  const [section, setSection] = useState<SectionId>("general");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const noticeTimer = useRef<number | null>(null);

  const flash = useCallback((text: string, tone: Notice["tone"] = "ok") => {
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    setNotice({ text, tone });
    noticeTimer.current = window.setTimeout(() => setNotice(null), tone === "error" ? 5000 : 2500);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    void api
      .appInfo()
      .then((info) => {
        if (alive) setAppInfo(info);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const apply = useCallback(
    async (patch: SettingsPatch) => {
      try {
        await updateSettings(patch);
        flash(SAVED);
      } catch {
        flash(SAVE_FAILED, "error");
      }
    },
    [updateSettings, flash],
  );

  const onIslandSaved = useCallback((ok: boolean) => flash(ok ? SAVED : SAVE_FAILED, ok ? "ok" : "error"), [flash]);
  const { island, saveIsland } = useIslandSettings(onIslandSaved);

  // api.setHotkey re-registers the shortcut and rejects it when another app owns it.
  const applyHotkey = async (accelerator: string, kind?: HotkeyKind) => {
    await api.setHotkey(accelerator, kind);
    await updateSettings({});
  };

  const failed = status?.state === "error";
  const title = SECTIONS.find((entry) => entry.id === section)?.label ?? "";

  return (
    <div className="view">
      <RouteHeading eyebrow={SECTION_EYEBROWS.preferences}>Settings</RouteHeading>
      <div className="prefs">
        <nav className="prefs-nav" aria-label="Settings sections">
          {SECTIONS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className="prefs-nav-item"
              aria-current={section === entry.id ? "page" : undefined}
              onClick={() => setSection(entry.id)}
            >
              {entry.label}
            </button>
          ))}
        </nav>

        <div className="prefs-pane">
          <div className="prefs-pane-head">
            <h2 className="prefs-pane-title">{title}</h2>
            <span className="prefs-status" role="status" data-tone={notice?.tone ?? "ok"}>
              {notice?.text ?? ""}
            </span>
          </div>

          {section === "general" ? (
            <>
              <div className="prefs-group">
                <h3 className="prefs-group-title">Launcher</h3>
                <div className="prefs-rows">
                  <PrefRow title="Shortcut" description="Opens the launcher.">
                    <HotkeyCapture value={settings.hotkey} onCommit={(accel) => applyHotkey(accel)} />
                  </PrefRow>
                  <PrefRow title="P.AI shortcut" description="Opens P.AI.">
                    <HotkeyCapture
                      value={settings.paiHotkey}
                      defaultHotkey="Alt+Shift+Space"
                      onCommit={(accel) => applyHotkey(accel, "pai")}
                    />
                  </PrefRow>
                  <PrefRow title="Quick note shortcut" description="Starts a new note.">
                    <HotkeyCapture
                      value={settings.noteHotkey}
                      defaultHotkey="Alt+Shift+N"
                      onCommit={(accel) => applyHotkey(accel, "note")}
                    />
                  </PrefRow>
                  <PrefRow title="Start with Windows" description="Starts in the background when you sign in.">
                    <Switch
                      checked={settings.launchAtLogin}
                      label="Start ProtonSearch with Windows"
                      onChange={(next) => void apply({ launchAtLogin: next })}
                    />
                  </PrefRow>
                </div>
              </div>
              <div className="prefs-group">
                <h3 className="prefs-group-title">Web search</h3>
                <div className="prefs-rows">
                  <PrefRow
                    title="Offer web search results"
                    description="Adds a “Search the web for …” result to the launcher."
                  >
                    <Switch
                      checked={settings.webSearchEnabled}
                      label="Offer web search results"
                      onChange={(next) => void apply({ webSearchEnabled: next })}
                    />
                  </PrefRow>
                  <PrefRow title="Default search engine" description="Used by the web search result.">
                    <SegmentedControl
                      label="Default web search engine"
                      value={settings.webSearchEngine}
                      options={WEB_SEARCH_ENGINES}
                      disabled={!settings.webSearchEnabled}
                      onChange={(engine) => void apply({ webSearchEngine: engine })}
                    />
                  </PrefRow>
                </div>
              </div>
              <div className="prefs-group">
                <h3 className="prefs-group-title">Accounts</h3>
                <div className="prefs-rows">
                  <CalendarAccountRow onStatus={flash} />
                  <PrefRow
                    title="Share anonymous usage stats"
                    description="Counts and timings only. Never files, searches, clipboard, browsing, prompts or keys."
                  >
                    <Switch
                      checked={settings.privacy.usageStats}
                      label="Share anonymous usage stats"
                      onChange={(next) => void apply({ privacy: { ...settings.privacy, usageStats: next } })}
                    />
                  </PrefRow>
                </div>
              </div>
              <div className="prefs-group">
                <h3 className="prefs-group-title">Updates</h3>
                <div className="prefs-rows">
                  <UpdateRow version={appInfo?.version ?? status?.version} />
                </div>
              </div>
            </>
          ) : null}

          {section === "cards" ? <IslandCardsSettings island={island} onChange={saveIsland} /> : null}

          {section === "windows" ? <IntegrationsSettings onStatus={flash} /> : null}

          {section === "diagnostics" ? (
            <>
              {failed ? (
                <StateNotice
                  tone="error"
                  title="Indexing stopped with an error."
                  actionLabel="Search & indexes"
                  onAction={() => onNavigate("indexes")}
                />
              ) : null}
              <div className="prefs-rows">
                <ValueRow title="Version" value={appInfo?.version ?? status?.version ?? "Unknown"} />
                <ValueRow title="Protocol" value={"v" + (appInfo?.protocol ?? status?.protocol ?? 1)} />
                <ValueRow title="Data schema" value={"v" + (appInfo?.dataSchema ?? 1)} />
                <ValueRow
                  title="Platform"
                  value={appInfo ? appInfo.platform + " · " + appInfo.arch : "Unknown"}
                />
                <ValueRow title="Index state" value={status ? stateLabel(status.state) : "Unknown"} />
                <ValueRow title="Filename entries" value={indexCountText(status)} />
                <ValueRow title="Document texts" value={formatNumber(status?.contentDocuments ?? 0)} />
                <ValueRow title="OCR texts" value={formatNumber(status?.ocrDocuments ?? 0)} />
                <ValueRow title="Last updated" value={relativeTime(status?.lastUpdated)} />
                <ValueRow title="Data folder" value={"%APPDATA%\\protonsearch\\v2"} />
              </div>
              <div className="prefs-actions">
                <button type="button" className="btn" onClick={() => void indexCommand("refresh")}>
                  Refresh
                </button>
                <button type="button" className="linkbtn" onClick={() => onNavigate("indexes")}>
                  Search &amp; indexes
                </button>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
