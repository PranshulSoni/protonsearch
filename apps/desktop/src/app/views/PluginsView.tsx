// Plugins: everything installed, built-in or added from a folder. Each row shows what the
// plugin provides, its permissions and whether it can run; switches, settings, updates
// (install a newer copy) and removal live here.

import { useCallback, useEffect, useState } from "react";
import { api } from "../../bridge/api";
import type { PluginInfo } from "../../bridge/types";
import { SECTION_EYEBROWS } from "../sections";
import { Panel, RouteHeading, StateNotice, Switch } from "../ui";
import { useIslandSettings } from "../useIslandSettings";

const PERMISSION_LABEL: Record<string, string> = { network: "Network", clipboard: "Clipboard" };

function provides(p: PluginInfo): string[] {
  return [
    p.manifest.nativeCard ? "Island card" : null,
    p.manifest.main ? "Search results" : null,
    p.manifest.card ? "Own island card" : null,
  ].filter((x): x is string => Boolean(x));
}

function ConfigRow({ plugin, onSave }: { plugin: PluginInfo; onSave: (values: Record<string, unknown>) => void }) {
  return (
    <div className="plugin-config">
      {plugin.manifest.config.map((field) => {
        const value = plugin.config[field.key];
        const id = `cfg-${plugin.manifest.id}-${field.key}`;
        return (
          <label key={field.key} htmlFor={id} className="plugin-config-field">
            <span>{field.label}</span>
            {field.type === "boolean" ? (
              <Switch checked={value === true} label={field.label} onChange={(next) => onSave({ [field.key]: next })} />
            ) : (
              <input
                id={id}
                className="input input-sm"
                type={field.type === "number" ? "number" : "text"}
                defaultValue={value == null ? "" : String(value)}
                onBlur={(event) => {
                  const raw = event.target.value;
                  const next = field.type === "number" ? Number(raw) : raw;
                  if (next !== value) onSave({ [field.key]: next });
                }}
              />
            )}
          </label>
        );
      })}
    </div>
  );
}

export default function PluginsView() {
  const [plugins, setPlugins] = useState<PluginInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const onIslandSaved = useCallback((ok: boolean) => setError(ok ? null : "Couldn't save that change."), []);
  const { island, saveIsland } = useIslandSettings(onIslandSaved);

  useEffect(() => {
    api.pluginsList().then(setPlugins, (reason) => setError(String(reason)));
  }, []);

  const run = async (action: () => Promise<PluginInfo[]>, done?: string) => {
    setError(null);
    setNotice(null);
    try {
      setPlugins(await action());
      if (done) setNotice(done);
    } catch (reason) {
      setError(String(reason));
    }
  };

  const install = async () => {
    const folder = await api.pickFolder().catch(() => null);
    if (folder) await run(() => api.pluginInstall(folder), "Plugin installed.");
  };

  // Native card plugins are their island card: the switch is the card's switch.
  const nativeEnabled = (card: string) => island.cards.find((c) => c.id === card)?.enabled === true;
  const setNative = (card: string, enabled: boolean) =>
    saveIsland({ cards: island.cards.map((c) => (c.id === card ? { ...c, enabled } : c)) });

  return (
    <div className="view">
      <RouteHeading eyebrow={SECTION_EYEBROWS.plugins}>Plugins</RouteHeading>
      <p className="page-lead">Add search results, commands and island cards. Plugins run isolated from your files and the app.</p>
      {error ? <StateNotice role="alert" title="That didn't work." body={error} /> : null}
      {notice ? (
        <p className="inline-note" role="status">
          {notice}
        </p>
      ) : null}

      <Panel
        id="plugins-installed"
        title="Installed"
        hint="To install or update one, choose a folder that holds its manifest.json."
        actions={
          <button type="button" className="btn" onClick={() => void install()}>
            Install from folder…
          </button>
        }
      >
        <ul className="plugin-list">
          {(plugins ?? []).map((plugin) => {
            const { manifest } = plugin;
            const enabled = manifest.nativeCard ? nativeEnabled(manifest.nativeCard) : plugin.enabled;
            return (
              <li key={manifest.id} className="plugin-row">
                <div className="plugin-main">
                  <div className="plugin-title">
                    <strong>{manifest.name}</strong>
                    <span className="plugin-version">{manifest.version}</span>
                    {plugin.builtin ? <span className="badge badge-quiet">Built-in</span> : null}
                  </div>
                  {manifest.description ? <p className="plugin-desc">{manifest.description}</p> : null}
                  <p className="plugin-meta">
                    {[...provides(plugin), ...manifest.permissions.map((p) => `Uses ${PERMISSION_LABEL[p] ?? p}`)].join(" · ") ||
                      "No permissions"}
                    {manifest.author ? ` · by ${manifest.author}` : ""}
                  </p>
                  {plugin.issues.length ? (
                    <ul className="plugin-issues" role="alert">
                      {plugin.issues.map((issue) => (
                        <li key={issue}>{issue}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="plugin-status">{enabled ? "Running" : "Off"}</p>
                  )}
                  {enabled && plugin.runnable && manifest.config.length ? (
                    <ConfigRow plugin={plugin} onSave={(values) => void run(() => api.pluginSetConfig(manifest.id, values), "Saved.")} />
                  ) : null}
                  {removing === manifest.id ? (
                    <div className="confirm-bar" role="group" aria-label="Confirm removal">
                      <p className="confirm-text">Remove {manifest.name}? Its files and settings are deleted.</p>
                      <div className="confirm-actions">
                        <button type="button" className="btn btn-ghost" autoFocus onClick={() => setRemoving(null)}>
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger"
                          onClick={() => {
                            setRemoving(null);
                            void run(() => api.pluginUninstall(manifest.id), `${manifest.name} removed.`);
                          }}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
                <div className="plugin-actions">
                  {!plugin.builtin ? (
                    <button type="button" className="btn btn-ghost" onClick={() => setRemoving(manifest.id)}>
                      Remove
                    </button>
                  ) : null}
                  <Switch
                    checked={enabled}
                    label={`Turn ${manifest.name} on`}
                    disabled={!plugin.runnable && !enabled}
                    onChange={(next) =>
                      manifest.nativeCard
                        ? setNative(manifest.nativeCard, next)
                        : void run(() => api.pluginSetEnabled(manifest.id, next))
                    }
                  />
                </div>
              </li>
            );
          })}
        </ul>
      </Panel>
    </div>
  );
}
