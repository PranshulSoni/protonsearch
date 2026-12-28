// Connect your AI: Swoop's own agent, then every AI app found on this PC with one button to
// connect it (src-tauri/src/connect.rs), then what to ask it.

import { useEffect, useState } from "react";
import { api } from "../../bridge/api";
import type { AiApp } from "../../bridge/types";
import { runPaiAction } from "../paiActions";
import { Icon, RouteHeading, StateNotice } from "../ui";
import { PrefRow } from "./PrefRow";
import swoopLogo from "../../assets/plugins/swoop.svg";
import "./settings.css";

const LOGOS = import.meta.glob<string>("../../assets/ai/*.svg", { query: "?url", import: "default", eager: true });

const IDEAS = [
  "Make me a Swoop card that shows my CPU and memory.",
  "Make me a Swoop card with a focus timer.",
  "Make my Swoop Media card green.",
];

export default function ConnectView({ onBack }: { onBack: () => void }) {
  const [apps, setApps] = useState<AiApp[] | null>(null);
  const [agentReady, setAgentReady] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  /** Apps connected just now: they need one more step, so it is shown under their name. */
  const [fresh, setFresh] = useState<string[]>([]);
  const [copied, setCopied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.aiApps().then(setApps, (reason) => {
      setApps([]);
      setError(String(reason));
    });
    api.agentStatus().then((status) => setAgentReady(status.state !== "not_configured"), () => setAgentReady(false));
  }, []);

  const set = async (ids: string[], on: boolean) => {
    setError(null);
    setBusy(true);
    const failed: string[] = [];
    for (const id of ids) {
      try {
        setApps(await api.aiConnect(id, on));
        setFresh((now) => (on ? [...now, id] : now.filter((other) => other !== id)));
      } catch (reason) {
        failed.push(String(reason));
      }
    }
    if (failed.length) setError(failed.join(" "));
    setBusy(false);
  };
  const copy = async (what: string, text: () => Promise<string> | string) => {
    setError(null);
    try {
      const outcome = await api.openResult({ type: "copy_text", text: await text() });
      if (!outcome.ok) throw new Error(outcome.message);
      setCopied(what);
    } catch (reason) {
      setError(String(reason));
    }
  };

  const waiting = (apps ?? []).filter((app) => !app.connected).map((app) => app.id);

  return (
    <div className="view connect">
      <button type="button" className="btn btn-ghost plugin-back" onClick={onBack}>
        <Icon name="arrowLeft" /> Plugins
      </button>
      <RouteHeading>Connect your AI</RouteHeading>
      <p className="connect-lead">Then just ask it for a card. New cards pop up on your island and wait for your OK.</p>
      {error ? <StateNotice role="alert" title="That didn't work." body={error} /> : null}

      <section className="prefs-group">
        <h2 className="prefs-group-title">Built in</h2>
        <ul className="connect-apps">
          <li className="connect-app">
            <img className="connect-logo" src={swoopLogo} alt="" />
            <div className="connect-copy">
              <span className="connect-name">Swoop</span>
              <span className="connect-state">
                {agentReady === false ? "Needs an AI provider first" : "Type what you want, right in the island"}
              </span>
            </div>
            <button
              type="button"
              className="btn btn-primary"
              disabled={agentReady === null}
              onClick={() => void runPaiAction(agentReady ? { do: "card", card: "swoop" } : { do: "app", page: "plugin:agents" })}
            >
              {agentReady === false ? "Set up" : "Open"}
            </button>
          </li>
        </ul>
      </section>

      <section className="prefs-group">
        <div className="plugin-group-head">
          <h2 className="prefs-group-title">AI apps on this PC</h2>
          {waiting.length > 1 ? (
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void set(waiting, true)}>
              Connect all
            </button>
          ) : null}
        </div>
        {apps?.length === 0 ? <p className="connect-state">None found. Copy the setup below into the one you use.</p> : null}
        <ul className="connect-apps" aria-label="AI apps on this PC">
          {(apps ?? []).map((app) => (
            <li key={app.id} className="connect-app">
              <span className="connect-logo connect-logo--tile">
                <img src={LOGOS[`../../assets/ai/${app.id}.svg`]} alt="" />
              </span>
              <div className="connect-copy" aria-live="polite">
                <span className="connect-name">{app.name}</span>
                <span className={"connect-state" + (app.connected ? " is-on" : "")}>
                  {app.connected ? (fresh.includes(app.id) ? app.next : "Connected") : "Not connected"}
                </span>
              </div>
              <button
                type="button"
                className={app.connected ? "btn btn-ghost" : "btn"}
                aria-label={`${app.connected ? "Disconnect" : "Connect"} ${app.name}`}
                disabled={busy}
                onClick={() => void set([app.id], !app.connected)}
              >
                {app.connected ? "Disconnect" : "Connect"}
              </button>
            </li>
          ))}
        </ul>
        <div className="prefs-rows connect-other">
          <PrefRow title="Another AI app" description="Paste this where it adds MCP servers.">
            <button type="button" className="btn" onClick={() => void copy("setup", api.aiSetup)}>
              {copied === "setup" ? "Copied" : "Copy setup"}
            </button>
          </PrefRow>
        </div>
      </section>

      <section className="prefs-group">
        <h2 className="prefs-group-title">Ask it something like</h2>
        <div className="prefs-rows">
          {IDEAS.map((idea) => (
            <PrefRow key={idea} title={idea}>
              <button type="button" className="btn btn-ghost" aria-label={`Copy: ${idea}`} onClick={() => void copy(idea, () => idea)}>
                {copied === idea ? "Copied" : "Copy"}
              </button>
            </PrefRow>
          ))}
        </div>
      </section>
    </div>
  );
}
