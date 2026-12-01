// The voice assistant's name and the opt-in "Hey <name>" wake word (objective 16).
// Shared by the AI page and the setup wizard. The name is checked by the engine; the
// wake status comes from the real listener, so an unsupported name or a blocked
// microphone shows as an error instead of pretending to listen.

import { useEffect, useState } from "react";
import { useApp } from "../../App";
import { api } from "../../bridge/api";
import type { WakeStatus } from "../../bridge/types";
import { Switch } from "../ui";
import { PrefRow } from "./PrefRow";

export const DEFAULT_ASSISTANT_NAME = "Donna";

/** The assistant's display name, Donna until the user picks another. */
export function assistantName(settings: { assistantName?: string } | null | undefined): string {
  return settings?.assistantName?.trim() || DEFAULT_ASSISTANT_NAME;
}

function statusText(status: WakeStatus | null, wakeWord: boolean): string {
  if (!wakeWord) return "Off. The microphone is used only while the assistant is open.";
  if (!status || status.state === "starting" || status.state === "off") return "Starting…";
  if (status.state === "listening") return `Listening for “${status.phrase}” on this PC. Nothing is recorded or sent.`;
  return "Not listening.";
}

export default function AssistantSettings() {
  const { settings, updateSettings } = useApp();
  const name = assistantName(settings);
  const [draft, setDraft] = useState(name);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<WakeStatus | null>(null);

  useEffect(() => setDraft(name), [name]);

  // Live listener state while the switch is on (it can fail or recover at any time).
  useEffect(() => {
    if (!settings.wakeWord) return setStatus(null);
    let alive = true;
    const poll = () => void api.wakeStatus().then((next) => alive && setStatus(next), () => undefined);
    poll();
    const id = window.setInterval(poll, 1500);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [settings.wakeWord, name]);

  const saveName = async (next: string) => {
    setError(null);
    try {
      await updateSettings({ assistantName: next });
    } catch (reason) {
      setError(String(reason));
      setDraft(name);
    }
  };

  return (
    <div className="prefs-rows">
      <PrefRow title="Name" description="What the assistant is called. The wake phrase follows it.">
        {/* Not a <form>: it also sits inside the setup wizard's form, where Enter would move on. */}
        <div style={{ display: "flex", gap: 8 }}>
          <input
            aria-label="Assistant name"
            className="input"
            maxLength={24}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => draft.trim() !== name && void saveName(draft)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              event.stopPropagation();
              if (draft.trim() !== name) void saveName(draft);
            }}
          />
          {name !== DEFAULT_ASSISTANT_NAME ? (
            <button type="button" className="btn" onClick={() => void saveName(DEFAULT_ASSISTANT_NAME)}>
              Reset
            </button>
          ) : null}
        </div>
      </PrefRow>
      <PrefRow title={`Listen for “Hey ${name}”`} description={statusText(status, settings.wakeWord)}>
        <Switch
          checked={settings.wakeWord}
          label={`Listen for Hey ${name}`}
          onChange={(wakeWord) => void updateSettings({ wakeWord }).catch((reason) => setError(String(reason)))}
        />
      </PrefRow>
      {error || status?.state === "error" ? (
        <p role="alert" className="agent-notice">
          {error ?? status?.message}
        </p>
      ) : null}
    </div>
  );
}
