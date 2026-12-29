// Making a card or a theme with an AI: describe it to Swoop's own, or ask an AI app
// connected over MCP (src-tauri/src/connect.rs).

import { useEffect, useState } from "react";
import { api } from "../../bridge/api";
import type { AiApp } from "../../bridge/types";
import { runPaiAction } from "../paiActions";
import { Icon } from "../ui";
import { Progress } from "./Progress";
import swoopLogo from "../../assets/plugins/swoop.svg";
import "./settings.css";
import "./MakeWithAi.css";

const LOGOS = import.meta.glob<string>("../../assets/ai/*.svg", { query: "?url", import: "default", eager: true });
const logo = (id: string) => LOGOS[`../../assets/ai/${id}.svg`];

const WHAT = {
  card: {
    placeholder: "Describe the card you want",
    ideas: ["A focus timer with a start button", "How busy my PC is right now", "Glasses of water I drank today"],
  },
  theme: {
    placeholder: "Describe the look you want",
    ideas: ["Rainy Tokyo at night, pink neon", "Old paper and dark ink", "Deep sea with a soft glow"],
  },
};
type What = keyof typeof WHAT;

export function MakeWithAi({ what }: { what: What }) {
  const [way, setWay] = useState<"swoop" | "mcp">("swoop");
  const tile = (id: typeof way, title: string, detail: string, pictures: string[]) => (
    <button type="button" role="radio" aria-checked={way === id} className="make-way" onClick={() => setWay(id)}>
      <span className="make-logos">
        {pictures.map((src) => (
          <img key={src} src={src} alt="" />
        ))}
      </span>
      <span className="make-copy">
        {title}
        <small>{detail}</small>
      </span>
    </button>
  );
  return (
    <div className="make">
      <div className="make-ways" role="radiogroup" aria-label={`How to make a ${what}`}>
        {tile("swoop", "Use Swoop AI", "Describe it here", [swoopLogo])}
        {tile("mcp", "Use MCP plugin", "Ask in your own AI app", [logo("claude"), logo("cursor"), logo("codex")])}
      </div>
      {way === "swoop" ? <AskSwoop what={what} /> : <McpApps what={what} />}
    </div>
  );
}

function AskSwoop({ what }: { what: What }) {
  const { placeholder, ideas } = WHAT[what];
  const [wish, setWish] = useState("");
  const [ready, setReady] = useState(true);
  useEffect(() => {
    api.swoopAiStatus().then((ai) => setReady(ai.model !== null), () => undefined);
  }, []);
  const ask = () => {
    const text = wish.trim();
    if (!text) return;
    // The Swoop card asks for an AI first when there is none, then sends it.
    void runPaiAction({ do: "card", card: "swoop", draft: `Make a ${what}: ${text}`, send: true });
    setWish("");
  };
  return (
    <form
      className="make-ask"
      onSubmit={(event) => {
        event.preventDefault();
        ask();
      }}
    >
      <div className="make-line">
        <input className="input" aria-label={placeholder} placeholder={placeholder} value={wish} onChange={(event) => setWish(event.target.value)} />
        <button type="submit" className="btn btn-primary" disabled={!wish.trim()}>
          Make it
        </button>
      </div>
      <div className="make-ideas" aria-label="Ideas">
        {ideas.map((idea) => (
          <button key={idea} type="button" className="make-idea" onClick={() => setWish(idea)}>
            {idea}
          </button>
        ))}
      </div>
      {ready ? null : <p className="make-note">Swoop asks you to connect an AI first, then makes it.</p>}
    </form>
  );
}

/** The AI apps on this PC. Once connected, the user asks for things in the app itself. */
function McpApps({ what }: { what: What }) {
  const [apps, setApps] = useState<AiApp[] | null>(null);
  const [busy, setBusy] = useState<{ id: string; step: "Adding Swoop" | "Testing it" | "Removing Swoop"; percent: number } | null>(null);
  /** Apps connected just now, until they have found Swoop: what is left to do is under their name. */
  const [fresh, setFresh] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.aiApps().then(setApps, (reason) => {
      setApps([]);
      setError(String(reason));
    });
  }, []);

  const waiting = (apps ?? []).some((app) => app.connected && !app.used && fresh.includes(app.id));
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void api.aiApps().then(setApps, () => undefined), 2000);
    return () => clearInterval(timer);
  }, [waiting]);

  const set = async (id: string, on: boolean) => {
    setError(null);
    setBusy({ id, step: on ? "Adding Swoop" : "Removing Swoop", percent: 30 });
    try {
      const next = await api.aiConnect(id, on);
      if (on) {
        setBusy({ id, step: "Testing it", percent: 75 });
        await api.aiTest().finally(() => setApps(next));
      }
      setApps(next);
      setFresh((now) => (on ? [...now, id] : now.filter((other) => other !== id)));
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(null);
    }
  };
  const copySetup = async () => {
    setError(null);
    try {
      const outcome = await api.openResult({ type: "copy_text", text: await api.aiSetup() });
      if (!outcome.ok) throw new Error(outcome.message);
      setCopied(true);
    } catch (reason) {
      setError(String(reason));
    }
  };

  return (
    <div className="make-ask">
      <p className="make-note">
        Connect your AI app, then ask it there: &ldquo;Make a Swoop {what}: {WHAT[what].ideas[0].toLowerCase()}&rdquo;.
      </p>
      <ul className="connect-apps swoop-ai-apps" aria-label="AI apps">
        {apps ? null : <li className="connect-app">Looking for your AI apps…</li>}
        {apps?.map((app) => (
          <li key={app.id} className="connect-app">
            <span className="connect-logo connect-logo--tile">
              <img src={logo(app.id)} alt="" />
            </span>
            <span className="connect-copy" aria-live="polite">
              {app.name}
              {busy?.id !== app.id && app.connected && fresh.includes(app.id) ? (
                <small>{app.used ? `${app.name} found Swoop. Ask it for a ${what}.` : app.next}</small>
              ) : null}
            </span>
            {busy?.id === app.id ? (
              <Progress label={busy.step} percent={busy.percent} />
            ) : app.connected ? (
              <>
                <span className="connect-on">
                  <Icon name="check" size={14} /> Connected
                </span>
                <button type="button" className="btn btn-ghost" aria-label={`Disconnect ${app.name}`} disabled={busy !== null} onClick={() => void set(app.id, false)}>
                  Disconnect
                </button>
              </>
            ) : (
              <button type="button" className="btn" aria-label={`Connect ${app.name}`} disabled={busy !== null} onClick={() => void set(app.id, true)}>
                Connect
              </button>
            )}
          </li>
        ))}
      </ul>
      {error ? <p role="alert" className="agent-notice">{error}</p> : null}
      <button type="button" className="link-btn" onClick={() => void copySetup()}>
        {copied ? "Setup copied. Paste it where your app adds MCP servers." : "Use another AI app"}
      </button>
    </div>
  );
}
