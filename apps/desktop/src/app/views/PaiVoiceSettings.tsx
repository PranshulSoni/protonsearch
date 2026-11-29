// Settings > General > P.AI voice: woman or man, and the optional Azure Speech key
// that turns on the natural neural voices (Ava, Andrew).

import { useEffect, useState } from "react";
import { api } from "../../bridge/api";
import { getPaiVoice, setPaiVoice, speak, type PaiVoice } from "../../lib/paiVoice";
import { SegmentedControl } from "../ui";
import { PrefRow } from "./PrefRow";

const ROW = { display: "flex", alignItems: "center", gap: 8 } as const;

const VOICES = [
  { value: "woman" as const, label: "Woman" },
  { value: "man" as const, label: "Man" },
];

export default function PaiVoiceSettings({ onStatus }: { onStatus: (text: string, tone?: "ok" | "error") => void }) {
  const [voice, setVoice] = useState<PaiVoice>(getPaiVoice);
  const [natural, setNatural] = useState<{ configured: boolean; region: string | null } | null>(null);
  const [region, setRegion] = useState("eastus");
  const [key, setKey] = useState("");

  useEffect(() => {
    api.ttsStatus().then(setNatural, () => setNatural({ configured: false, region: null }));
  }, []);

  const save = (nextKey: string) =>
    api.ttsKeySave(region, nextKey).then(
      (next) => {
        setNatural(next);
        setKey("");
        onStatus(next.configured ? "Natural voices are on." : "Natural voices are off.", "ok");
      },
      (reason) => onStatus(String(reason), "error"),
    );

  return (
    <div className="prefs-group">
      <h3 className="prefs-group-title">P.AI voice</h3>
      <div className="prefs-rows">
        <PrefRow title="Voice" description="How P.AI sounds when it talks back.">
          <div style={ROW}>
            <SegmentedControl
              label="P.AI voice"
              value={voice}
              options={VOICES}
              onChange={(next) => {
                setVoice(next);
                setPaiVoice(next);
              }}
            />
            <button
              type="button"
              className="btn"
              onClick={() => void speak("Hi, I'm P.A.I. How can I help?", () => undefined, () => undefined)}
            >
              Preview
            </button>
          </div>
        </PrefRow>
        <PrefRow
          title="Natural voices"
          description={
            natural?.configured
              ? `On (Azure Speech, ${natural.region}). Replies are sent to Azure to be spoken.`
              : "Lifelike voices (Ava, Andrew) from Azure Speech. Its free tier covers 500k characters a month: create a Speech resource on portal.azure.com and paste its key and region. Without it P.AI uses the Windows voice."
          }
        >
          {natural?.configured ? (
            <button type="button" className="btn" onClick={() => void save("")}>
              Remove key
            </button>
          ) : (
            <form
              style={ROW}
              onSubmit={(event) => {
                event.preventDefault();
                if (key.trim()) void save(key);
              }}
            >
              <input
                aria-label="Azure region"
                value={region}
                onChange={(event) => setRegion(event.target.value)}
                placeholder="eastus"
                className="input"
                style={{ width: 96 }}
              />
              <input
                aria-label="Azure Speech key"
                type="password"
                autoComplete="off"
                value={key}
                onChange={(event) => setKey(event.target.value)}
                placeholder="Speech key"
                className="input"
                style={{ width: 200 }}
              />
              <button type="submit" className="btn btn-primary" disabled={!key.trim()}>
                Save
              </button>
            </form>
          )}
        </PrefRow>
      </div>
    </div>
  );
}
