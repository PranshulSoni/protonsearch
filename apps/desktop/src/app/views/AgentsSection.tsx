// The Agents plugin's settings: who does the work, on which model, and the AI keys.
// Keys go to Pi's own config and are never shown again.

import { useEffect, useState } from "react";
import { useApp } from "../../App";
import { api } from "../../bridge/api";
import type { PiProvider } from "../../bridge/types";
import { Select } from "@/components/ui/select";
import { Dot, Icon, Panel, Switch } from "../ui";
import { PrefRow } from "./PrefRow";
import { DEFAULT_AGENT_MODEL } from "../agentRun";
import { installAgent, levelFor, levelName, modelName, sourceLogo, useAgentChoice } from "../swoopAi";

/** The add choice for an OpenAI-compatible endpoint. */
const ENDPOINT = "endpoint";

/** A provider picked from the list, waiting for its key. */
function PendingProvider({
  choice,
  name: providerName,
  busy,
  onSave,
  onCancel,
}: {
  choice: string;
  name: string;
  busy: boolean;
  onSave: (fields: { name: string; baseUrl: string; modelIds: string[]; apiKey: string }) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [modelIds, setModelIds] = useState("");
  const [apiKey, setApiKey] = useState("");
  const endpoint = choice === ENDPOINT;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSave({ name, baseUrl, modelIds: modelIds.split(/[\s,]+/).filter(Boolean), apiKey });
      }}
    >
      {endpoint ? (
        <>
          <PrefRow title="Name">
            <input aria-label="Name" className="input" value={name} onChange={(event) => setName(event.target.value)} placeholder="LM Studio" />
          </PrefRow>
          <PrefRow title="Address">
            <input aria-label="Base URL" className="input" value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} placeholder="http://localhost:1234/v1" />
          </PrefRow>
          <PrefRow title="Models" description="Separate with commas.">
            <input aria-label="Model ids" className="input" value={modelIds} onChange={(event) => setModelIds(event.target.value)} />
          </PrefRow>
        </>
      ) : null}
      <PrefRow title={endpoint ? "API key" : providerName} description={endpoint ? "Optional." : "Paste your API key."}>
        <input
          aria-label="API key"
          className="input"
          type="password"
          autoComplete="off"
          spellCheck={false}
          autoFocus
          value={apiKey}
          onChange={(event) => setApiKey(event.target.value)}
          placeholder="API key"
        />
        <button type="submit" className="btn" disabled={busy || (!endpoint && !apiKey.trim())}>
          Save
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
      </PrefRow>
    </form>
  );
}

/** Keys and addresses, for Swoop's AI and for agents. */
export function Providers({ onChanged }: { onChanged: () => void }) {
  const [providers, setProviders] = useState<PiProvider[]>([]);
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);

  useEffect(() => {
    api.piProviders().then(setProviders, (reason) => setError(String(reason)));
  }, []);

  const apply = async (action: () => Promise<PiProvider[]>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      setProviders(await action());
      onChanged();
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const listed = providers.filter((provider) => provider.saved || provider.fromEnv);
  const addable = providers.filter((provider) => !provider.custom && !provider.saved && !provider.fromEnv);
  const choiceName = choice === ENDPOINT ? "Custom endpoint" : providers.find((provider) => provider.id === choice)?.name ?? choice;
  return (
    <Panel id="workflows-providers" title="API keys">
      <div className="prefs-rows">
        {listed.map((provider) => (
          <PrefRow
            key={provider.id}
            title={provider.name}
            description={provider.custom ? provider.baseUrl ?? undefined : undefined}
          >
            <span className="provider-status">
              <Dot tone="ok" />
              {provider.fromEnv && !provider.saved ? "From this PC's environment" : "Connected"}
            </span>
            {provider.saved ? (
              <button
                type="button"
                className="btn"
                aria-label={`Remove ${provider.name}`}
                disabled={busy}
                onClick={() => void apply(() => api.piProviderRemove(provider.id))}
              >
                Remove
              </button>
            ) : null}
          </PrefRow>
        ))}
        {choice ? (
          <PendingProvider
            key={choice}
            choice={choice}
            name={choiceName}
            busy={busy}
            onCancel={() => setChoice("")}
            onSave={(fields) =>
              void apply(async () => {
                setPreparing(true);
                await installAgent().finally(() => setPreparing(false));
                return choice === ENDPOINT
                  ? api.piEndpointSave(fields.name, fields.baseUrl, fields.apiKey, fields.modelIds)
                  : api.piProviderSave(choice, fields.apiKey);
              }).then((saved) => {
                if (saved) setChoice("");
              })
            }
          />
        ) : (
          <PrefRow title="Add a key">
            <Select
              label="Add a key"
              value=""
              placeholder="Choose…"
              options={[
                ...addable.map((provider) => ({ value: provider.id, label: provider.name })),
                { value: ENDPOINT, label: "Custom endpoint" },
              ]}
              onChange={setChoice}
              className="prefs-select"
            />
          </PrefRow>
        )}
      </div>
      {preparing ? <p role="status" className="panel-hint">Getting things ready. The first time can take a few minutes.</p> : null}
      {error ? (
        <p role="alert" className="agent-notice">
          {error}
        </p>
      ) : null}
    </Panel>
  );
}

/** Who does the agents' work, and the keys. Setup leaves the keys to Swoop's AI. */
export default function AgentsSection({ providers = true }: { providers?: boolean } = {}) {
  const { settings, updateSettings } = useApp();
  const { agent } = settings;
  const [notice, setNotice] = useState<string | null>(null);
  const { options, current, model, thinking, levels, pick, describe, act, reload, error } = useAgentChoice({
    model: agent.provider && agent.model ? `${agent.provider}/${agent.model}` : agent.model ?? DEFAULT_AGENT_MODEL,
    thinking: agent.thinking ?? null,
    save: updateSettings,
    onAddKey: providers ? () => document.getElementById("workflows-providers")?.scrollIntoView({ behavior: "smooth" }) : undefined,
  });
  const models = current?.sources.flatMap((source) => source.models.map((one) => ({ ...one, source: source.name }))) ?? [];
  const chosen = models.find((one) => one.id === model);

  return (
    <>
      <Panel id="workflows-agents" title="Who does the work" hint="Give an agent a task in the Agents card, and it works while you do something else.">
        <ul className="connect-apps swoop-ai-apps" aria-label="Agents">
          {options ? null : <li className="connect-app">Looking for your AI apps…</li>}
          {options?.map((option) => {
            const { detail, button } = describe(option);
            const logo = sourceLogo(option.id);
            const inUse = option === current && button === "Use";
            return (
              <li key={option.id} className="connect-app">
                <span className={logo ? "connect-logo connect-logo--tile" : "connect-logo connect-logo--key"}>{logo ? <img src={logo} alt="" /> : <Icon name="key" size={18} />}</span>
                <span className="connect-copy" aria-live="polite">
                  {option.name}
                  <small>{detail}</small>
                </span>
                {inUse ? (
                  <span className="connect-on">
                    <Icon name="check" size={14} /> In use
                  </span>
                ) : button ? (
                  <button type="button" className="btn" aria-label={`${button} ${option.name}`} onClick={() => act(option)}>
                    {button}
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
        {models.length ? (
          <div className="prefs-rows">
            <PrefRow title="Model">
              <Select
                label="Model"
                value={chosen?.id ?? ""}
                placeholder="Choose…"
                options={models.map((one) => ({ value: one.id, label: modelName(one.id), group: one.source }))}
                onChange={(id) => pick(models.find((one) => one.id === id)!)}
                className="prefs-select"
              />
            </PrefRow>
            {chosen && levels.length ? (
              <PrefRow title="Reasoning" description="More is smarter, less is faster.">
                <Select
                  label="Reasoning"
                  value={levelFor(levels, thinking)!}
                  options={levels.map((level) => ({ value: level, label: levelName(level) }))}
                  onChange={(level) => pick(chosen, level)}
                  className="prefs-select"
                />
              </PrefRow>
            ) : null}
          </div>
        ) : null}
        <details className="agent-safety">
          <summary>What agents can do on your PC</summary>
          <p>
            Agents run with your Windows permissions. Read tools can open any file you can read; their folder is
            not a sandbox. They can edit files and run PowerShell and Bash commands. There is no per-tool approval.
            Your task and the files they read are sent to the configured AI.
          </p>
          <PrefRow title="Let agents run" description="Off stops every new task.">
            <Switch
              checked={agent.enabled}
              label="Let agents run"
              onChange={(enabled) => {
                setNotice(null);
                updateSettings({ agent: { ...agent, enabled } }).catch((reason) => setNotice(String(reason)));
              }}
            />
          </PrefRow>
        </details>
        {notice ?? error ? (
          <p role="alert" className="agent-notice">
            {notice ?? error}
          </p>
        ) : null}
      </Panel>
      {providers ? <Providers onChanged={reload} /> : null}
    </>
  );
}
