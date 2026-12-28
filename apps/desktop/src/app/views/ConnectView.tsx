// New card: Swoop's own agent, or an AI app on this PC connected with one click
// (src-tauri/src/connect.rs), or a plugin from a folder.

import { useEffect, useState } from "react";
import { api } from "../../bridge/api";
import type { AiApp } from "../../bridge/types";
import { runPaiAction } from "../paiActions";
import { Icon, RouteHeading, StateNotice } from "../ui";
import swoopLogo from "../../assets/plugins/swoop.svg";
import "./settings.css";

const LOGOS = import.meta.glob<string>("../../assets/ai/*.svg", { query: "?url", import: "default", eager: true });

export default function ConnectView({ onBack }: { onBack: () => void }) {
  const [apps, setApps] = useState<AiApp[] | null>(null);
  const [agentReady, setAgentReady] = useState<boolean | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** Apps connected just now: they need one more step, so it is shown under their name. */
  const [fresh, setFresh] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.aiApps().then(setApps, (reason) => {
      setApps([]);
      setError(String(reason));
    });
    api.agentStatus().then((status) => setAgentReady(status.state !== "not_configured"), () => setAgentReady(false));
  }, []);

  const set = async (id: string, on: boolean) => {
    setError(null);
    setBusy(id);
    try {
      setApps(await api.aiConnect(id, on));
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
  const addFolder = async () => {
    setError(null);
    const folder = await api.pickFolder().catch(() => null);
    if (!folder) return;
    try {
      await api.pluginInstall(folder);
      onBack();
    } catch (reason) {
      setError(String(reason));
    }
  };

  return (
    <div className="view plugin-page connect">
      <button type="button" className="btn btn-ghost plugin-back" onClick={onBack}>
        <Icon name="arrowLeft" /> Plugins
      </button>
      <RouteHeading>New card</RouteHeading>
      <p className="connect-lead">Ask an AI for any card, such as &ldquo;a card with a focus timer&rdquo;. It appears on your island for you to add.</p>
      {error ? <StateNotice role="alert" title="That didn't work." body={error} /> : null}

      <ul className="connect-apps" aria-label="AI apps">
        <li className="connect-app">
          <img className="connect-logo" src={swoopLogo} alt="" />
          <span className="connect-copy">Swoop</span>
          <button
            type="button"
            className="btn btn-primary"
            disabled={agentReady === null}
            onClick={() => void runPaiAction(agentReady === false ? { do: "app", page: "plugin:agents" } : { do: "card", card: "swoop" })}
          >
            {agentReady === false ? "Set up" : "Ask"}
          </button>
        </li>
        {(apps ?? []).map((app) => (
          <li key={app.id} className="connect-app">
            <span className="connect-logo connect-logo--tile">
              <img src={LOGOS[`../../assets/ai/${app.id}.svg`]} alt="" />
            </span>
            <span className="connect-copy" aria-live="polite">
              {app.name}
              {app.connected && fresh.includes(app.id) ? <small>{app.next}</small> : null}
            </span>
            {app.connected ? (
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
                {busy === app.id ? "Connecting…" : "Connect"}
              </button>
            )}
          </li>
        ))}
      </ul>
      <p className="connect-other">
        <button type="button" className="link-btn" onClick={() => void copySetup()}>
          {copied ? "Setup copied. Paste it where your app adds MCP servers." : "Use another AI app"}
        </button>
        <button type="button" className="link-btn" onClick={() => void addFolder()}>
          Add a plugin from a folder
        </button>
      </p>
    </div>
  );
}
