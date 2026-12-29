// The Agents plugin's settings: on/off, install state, the default model the
// island Agents card runs, and the AI providers. Keys go to Pi's own config and
// are never shown again.

import { useCallback, useEffect, useState } from "react";
import { useApp } from "../../App";
import { api } from "../../bridge/api";
import type { AgentModel, AgentSettings, PiProvider } from "../../bridge/types";
import { Select } from "@/components/ui/select";
import { Dot, Panel, Switch } from "../ui";
import { PiSetup } from "./PiSetup";
import { PrefRow } from "./PrefRow";
import { DEFAULT_AGENT_MODEL } from "../agentRun";
import { installAgent } from "../swoopAi";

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
    <Panel id="workflows-providers" title="AI providers">
      <div className="prefs-rows">
        {listed.map((provider) => (
          <PrefRow
            key={provider.id}
            title={provider.name}
            description={provider.custom ? provider.baseUrl ?? undefined : undefined}
          >
            <span className="provider-status">
              <Dot tone="ok" />
              {provider.fromEnv && !provider.saved ? "Connected (environment)" : "Connected"}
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
          <PrefRow title="Add a provider">
            <Select
              label="Add a provider"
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

/** Agents and AI providers. Setup leaves the providers to Swoop's AI. */
export default function AgentsSection({ providers = true }: { providers?: boolean } = {}) {
  const { settings, updateSettings } = useApp();
  const [models, setModels] = useState<AgentModel[]>([]);
  const [notice, setNotice] = useState<string | null>(null);

  const loadModels = useCallback(() => {
    api.agentModels().then(setModels, () => setModels([]));
  }, []);
  useEffect(loadModels, [loadModels]);

  const save = async (agent: AgentSettings) => {
    setNotice(null);
    try {
      await updateSettings({ agent });
    } catch (reason) {
      setNotice(String(reason));
    }
  };

  const model = settings.agent.model ?? DEFAULT_AGENT_MODEL;
  const options = models.map((item) => `${item.provider}/${item.id}`);
  if (!options.includes(model)) options.unshift(model);

  return (
    <>
      <Panel id="workflows-agents" title="Agents" hint="Agents run user-prompted tasks on their own, in the island's Agents card.">
        <PiSetup onChanged={loadModels} />
        <div className="prefs-rows">
          <PrefRow title="Agent runs" description="Allow agents to start.">
            <Switch
              checked={settings.agent.enabled}
              label="Agent runs"
              onChange={(enabled) => void save({ ...settings.agent, enabled })}
            />
          </PrefRow>
          <PrefRow title="Default model" description="Used when you start an agent.">
            <Select
              label="Default model"
              value={model}
              options={options.map((option) => ({ value: option, label: option }))}
              onChange={(value) => void save({ ...settings.agent, model: value || null })}
              className="prefs-select"
            />
          </PrefRow>
        </div>
        <details className="agent-safety">
          <summary>What agents can access</summary>
          <p>
            Pi runs with your Windows permissions. Read tools can open any file you can read; the workspace is
            not a sandbox. It can edit files and run PowerShell and Bash commands. There is no per-tool approval.
            Your prompt and the files it reads are sent to the configured provider.
          </p>
        </details>
        {notice ? (
          <p role="alert" className="agent-notice">
            {notice}
          </p>
        ) : null}
      </Panel>
      {providers ? <Providers onChanged={loadModels} /> : null}
    </>
  );
}
