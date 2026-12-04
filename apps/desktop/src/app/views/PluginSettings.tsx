// Settings that belong to a built-in plugin live in that plugin's Settings on the
// Plugins page, not in Settings: Donna's name, shortcut and voice; Notes' quick-note
// shortcut. Keyed by the plugin's island card.

import { useState, type ReactNode } from "react";
import { useApp } from "../../App";
import { api, type HotkeyKind } from "../../bridge/api";
import { HotkeyCapture } from "../HotkeyInput";
import AssistantSettings, { assistantName } from "./AssistantSettings";
import PaiVoiceSettings from "./PaiVoiceSettings";
import { PrefRow } from "./PrefRow";

function ShortcutRow({ title, description, kind, fallback }: { title: string; description: string; kind: HotkeyKind; fallback: string }) {
  const { settings, updateSettings } = useApp();
  const [error, setError] = useState<string | null>(null);
  const value = kind === "pai" ? settings.paiHotkey : settings.noteHotkey;
  return (
    <>
      <PrefRow title={title} description={description}>
        <HotkeyCapture
          value={value}
          defaultHotkey={fallback}
          onCommit={async (accel) => {
            setError(null);
            try {
              await api.setHotkey(accel, kind);
              await updateSettings({});
            } catch (reason) {
              setError(String(reason));
            }
          }}
        />
      </PrefRow>
      {error ? (
        <p role="alert" className="agent-notice">
          {error}
        </p>
      ) : null}
    </>
  );
}

function DonnaSettings() {
  const name = assistantName(useApp().settings);
  const [voiceNotice, setVoiceNotice] = useState<{ text: string; tone: "ok" | "error" } | null>(null);
  return (
    <div className="plugin-settings">
      <AssistantSettings />
      <div className="prefs-rows">
        <ShortcutRow title="Shortcut" description={`Opens ${name}.`} kind="pai" fallback="Alt+Shift+Space" />
      </div>
      <PaiVoiceSettings onStatus={(text, tone = "ok") => setVoiceNotice({ text, tone })} />
      {voiceNotice ? (
        <p role={voiceNotice.tone === "error" ? "alert" : "status"} className={voiceNotice.tone === "error" ? "agent-notice" : "inline-note"}>
          {voiceNotice.text}
        </p>
      ) : null}
    </div>
  );
}

function NotesSettings() {
  return (
    <div className="plugin-settings prefs-rows">
      <ShortcutRow title="Quick note shortcut" description="Starts a new note in the island." kind="note" fallback="Alt+Shift+N" />
    </div>
  );
}

/** A built-in island-card plugin's own settings, by its island card id. */
export const NATIVE_PLUGIN_SETTINGS: Record<string, () => ReactNode> = {
  proton: () => <DonnaSettings />,
  notes: () => <NotesSettings />,
};
