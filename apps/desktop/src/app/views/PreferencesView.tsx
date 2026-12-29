// Settings of the app itself. Everything a feature can change is on its plugin's page.
// Every change saves as it is made; one inline status line reports the result.

import { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "../../App";
import { api } from "../../bridge/api";
import type { AppInfo, SettingsPatch } from "../../bridge/types";
import { HotkeyCapture, WINDOWS_KEY_NOTE, WindowsKeySwitch } from "../HotkeyInput";
import { RouteHeading, Switch } from "../ui";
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

export default function PreferencesView() {
  const { settings, status, updateSettings, replayOnboarding } = useApp();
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

  return (
    <div className="view">
      <div className="plugin-heading">
        <RouteHeading>Settings</RouteHeading>
        <span className="prefs-status" role="status" data-tone={notice?.tone ?? "ok"}>
          {notice?.text ?? ""}
        </span>
      </div>
      <div className="settings-columns">
        <section className="prefs-group">
          <h2 className="prefs-group-title">General</h2>
          <div className="prefs-rows">
            <PrefRow title="Shortcut" description="Opens the island from anywhere.">
              <HotkeyCapture value={settings.hotkey} onCommit={applyHotkey} />
            </PrefRow>
            <PrefRow title="Use the Windows key" description={WINDOWS_KEY_NOTE}>
              <WindowsKeySwitch value={settings.hotkey} onCommit={applyHotkey} />
            </PrefRow>
            <PrefRow title="Start with Windows" description="Starts in the background when you sign in.">
              <Switch
                checked={settings.launchAtLogin}
                label="Start Swoop with Windows"
                onChange={(next) => void apply({ launchAtLogin: next })}
              />
            </PrefRow>
            <PrefRow title="Run setup again" description="Walk through first-run setup with your current settings.">
              <button type="button" className="btn" onClick={() => void replayOnboarding()}>
                Run setup
              </button>
            </PrefRow>
          </div>
        </section>
        <div>
          <section className="prefs-group">
            <h2 className="prefs-group-title">Updates</h2>
            <div className="prefs-rows">
              <UpdateRows version={appInfo?.version ?? status?.version} />
            </div>
          </section>
          <section className="prefs-group">
            <h2 className="prefs-group-title">About</h2>
            <div className="prefs-rows">
              <ValueRow title="Version" value={appInfo?.version ?? status?.version ?? "Unknown"} />
              <ValueRow title="Platform" value={appInfo ? appInfo.platform + " · " + appInfo.arch : "Unknown"} />
              <ValueRow title="Data folder" value={"%APPDATA%\\protonsearch\\v2"} />
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
