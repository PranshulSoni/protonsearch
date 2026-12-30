// Settings of the app itself, one tab per subject. How things look is on the Appearance page; what a
// feature can change is on its plugin's page, and the ones people look for here are linked.
// Every change saves as it is made; one inline status line reports the result.

import { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "../../App";
import { api } from "../../bridge/api";
import type { AppInfo, PluginInfo, PrivacySettings, SettingsPatch } from "../../bridge/types";
import { useCardEdits } from "../../lib/cardEdits";
import { HotkeyCapture, WINDOWS_KEY_NOTE, WindowsKeySwitch } from "../HotkeyInput";
import { cardOf } from "../islandLogic";
import type { Page } from "../sections";
import { RouteHeading, SegmentedControl, Switch } from "../ui";
import { IslandBehaviour } from "./IslandBehaviour";
import { CardShortcut } from "./PluginSettings";
import UpdateRows from "./UpdateRows";
import { PrefRow } from "./PrefRow";
import "./settings.css";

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

type Tab = "general" | "island" | "shortcuts" | "privacy" | "about";
const TABS: { value: Tab; label: string }[] = [
  { value: "general", label: "General" },
  { value: "island", label: "Island" },
  { value: "shortcuts", label: "Shortcuts" },
  { value: "privacy", label: "Privacy" },
  { value: "about", label: "About" },
];

const PRIVACY: { key: Exclude<keyof PrivacySettings, "telemetry" | "applications">; title: string; description: string }[] = [
  { key: "clipboardHistory", title: "Keep what I copy", description: "For the Clipboard card. Unpinned items go when Swoop starts." },
  { key: "browserHistory", title: "Read browser history and bookmarks", description: "For the Browser card and Search." },
  { key: "recentFiles", title: "Read recently opened files", description: "From Windows' own list." },
  { key: "gitIndexing", title: "Read my repositories", description: "Commits and TODO lines in the folders Search looks through." },
  { key: "activityHistory", title: "Remember what I open", description: "Puts what you use often first in Search." },
];

/** The shortcut of every card on the island, in one list. */
function CardShortcuts() {
  const { settings } = useApp();
  const [plugins, setPlugins] = useState<PluginInfo[]>([]);
  const edits = useCardEdits();
  useEffect(() => void api.pluginsList().then(setPlugins, () => undefined), []);
  const cards = plugins.flatMap(({ manifest, enabled, hidden }) => {
    const card = cardOf(manifest);
    const on = manifest.nativeCard ? settings.launcher.island.cards.some((one) => one.id === manifest.nativeCard && one.enabled) : enabled;
    // Search's is the one that opens Swoop.
    return card && card !== "search" && on && !hidden ? [{ card, name: edits[card]?.name || manifest.name }] : [];
  });
  return cards.length ? (
    <section className="prefs-group">
      <h2 className="prefs-group-title">Cards</h2>
      <div className="prefs-rows">
        {cards.map(({ card, name }) => (
          <CardShortcut key={card} card={card} name={name} title={name} />
        ))}
      </div>
    </section>
  ) : null;
}

export default function PreferencesView({ onNavigate }: { onNavigate: (page: Page) => void }) {
  const { settings, status, updateSettings, replayOnboarding } = useApp();
  const [tab, setTab] = useState<Tab>("general");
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

  // api.setHotkey re-registers the shortcut and rejects it when another app owns it.
  const applyHotkey = async (accelerator: string) => {
    await api.setHotkey(accelerator);
    await updateSettings({});
  };

  const { privacy } = settings;
  const plugin = (title: string, description: string, id: string) => (
    <PrefRow title={title} description={description}>
      <button type="button" className="btn" aria-label={`Open ${title}`} onClick={() => onNavigate(`plugin:${id}`)}>
        Open
      </button>
    </PrefRow>
  );

  return (
    <div className="view plugin-page">
      <div className="plugin-heading">
        <RouteHeading>Settings</RouteHeading>
        <span className="prefs-status" role="status" data-tone={notice?.tone ?? "ok"}>
          {notice?.text ?? ""}
        </span>
      </div>
      <div className="plugin-tabs">
        <SegmentedControl label="Settings" value={tab} options={TABS} onChange={setTab} />
      </div>

      {tab === "general" ? (
        <>
          <div className="prefs-rows">
            <PrefRow title="Start with Windows" description="Starts in the background when you sign in.">
              <Switch checked={settings.launchAtLogin} label="Start Swoop with Windows" onChange={(next) => void apply({ launchAtLogin: next })} />
            </PrefRow>
            <UpdateRows version={appInfo?.version ?? status?.version} />
            <PrefRow title="Run setup again" description="Walk through first-run setup with your current settings.">
              <button type="button" className="btn" onClick={() => void replayOnboarding()}>
                Run setup
              </button>
            </PrefRow>
          </div>
          <section className="prefs-group">
            <h2 className="prefs-group-title">Plugin settings</h2>
            <div className="prefs-rows">
              {plugin("Search", "Folders, text in pictures and web results.", "search")}
              {plugin("Swoop", "The AI that answers you and makes cards.", "swoop")}
              {plugin("Agents", "The AI apps that do longer tasks.", "agents")}
              {plugin("Clipboard", "What is kept, and pausing it.", "clipboard")}
            </div>
          </section>
        </>
      ) : null}

      {tab === "island" ? <IslandBehaviour /> : null}

      {tab === "shortcuts" ? (
        <>
          <div className="prefs-rows">
            <PrefRow title="Open Swoop" description="Opens the island from anywhere.">
              <HotkeyCapture value={settings.hotkey} onCommit={applyHotkey} />
            </PrefRow>
            <PrefRow title="Use the Windows key" description={WINDOWS_KEY_NOTE}>
              <WindowsKeySwitch value={settings.hotkey} onCommit={applyHotkey} />
            </PrefRow>
          </div>
          <CardShortcuts />
        </>
      ) : null}

      {tab === "privacy" ? (
        <>
          <p className="prefs-lead">Everything here stays on this PC. Swoop has no usage tracking.</p>
          <div className="prefs-rows">
            {PRIVACY.map(({ key, title, description }) => (
              <PrefRow key={key} title={title} description={description}>
                <Switch checked={privacy[key]} label={title} onChange={(next) => void apply({ privacy: { ...privacy, [key]: next } })} />
              </PrefRow>
            ))}
          </div>
        </>
      ) : null}

      {tab === "about" ? (
        <div className="prefs-rows">
          <ValueRow title="Version" value={appInfo?.version ?? status?.version ?? "Unknown"} />
          <ValueRow title="Platform" value={appInfo ? appInfo.platform + " · " + appInfo.arch : "Unknown"} />
          <ValueRow title="Data folder" value={"%APPDATA%\\protonsearch\\v2"} />
        </div>
      ) : null}
    </div>
  );
}
