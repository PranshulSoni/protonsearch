// The voice assistant's name (objective 16), shared by the assistant's plugin page and the setup wizard.
// The engine checks the name; a refused one shows why and the field goes back.

import { useEffect, useState } from "react";
import { useApp } from "../../App";
import { PrefRow } from "./PrefRow";

export const DEFAULT_ASSISTANT_NAME = "Donna";

/** The assistant's display name, Donna until the user picks another. */
export function assistantName(settings: { assistantName?: string } | null | undefined): string {
  return settings?.assistantName?.trim() || DEFAULT_ASSISTANT_NAME;
}

export default function AssistantSettings() {
  const { settings, updateSettings } = useApp();
  const name = assistantName(settings);
  const [draft, setDraft] = useState(name);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setDraft(name), [name]);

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
      <PrefRow title="Name" description="What the assistant is called.">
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
      {error ? (
        <p role="alert" className="agent-notice">
          {error}
        </p>
      ) : null}
    </div>
  );
}
