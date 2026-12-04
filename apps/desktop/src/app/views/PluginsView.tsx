// Plugins: everything installed, built-in or added from a folder, one card each. A card
// shows what the plugin adds, its permissions and whether it can run, with its switch,
// settings and uninstall. Updating is installing a newer copy of the same folder.

import { useCallback, useEffect, useState } from "react";
import { api } from "../../bridge/api";
import type { PluginInfo } from "../../bridge/types";
import { SECTION_EYEBROWS } from "../sections";
import { RouteHeading, StateNotice, Switch } from "../ui";
import { useIslandSettings } from "../useIslandSettings";
import { NATIVE_PLUGIN_SETTINGS } from "./PluginSettings";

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
  const [settingsFor, setSettingsFor] = useState<string | null>(null);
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
      <div className="plugin-page-head">
        <p className="page-lead">Add search results, commands and island cards. Plugins run isolated from your files and the app.</p>
        <button type="button" className="btn" onClick={() => void install()} title="Choose a folder that holds a plugin's manifest.json">
          Install from folder…
        </button>
      </div>
      {error ? <StateNotice role="alert" title="That didn't work." body={error} /> : null}
      {notice ? (
        <p className="inline-note" role="status">
          {notice}
        </p>
      ) : null}

      {plugins && plugins.length === 0 ? <p className="inline-note">No plugins installed yet.</p> : null}
      <ul className="plugin-grid" aria-label="Installed plugins">
        {(plugins ?? []).map((plugin) => {
          const { manifest } = plugin;
          const enabled = manifest.nativeCard ? nativeEnabled(manifest.nativeCard) : plugin.enabled;
          // Island-card plugins (Donna, Notes) bring their own settings; others use manifest config.
          const nativeSettings = manifest.nativeCard ? NATIVE_PLUGIN_SETTINGS[manifest.nativeCard] : undefined;
          const hasSettings = enabled && plugin.runnable && (manifest.config.length > 0 || Boolean(nativeSettings));
          const settingsOpen = settingsFor === manifest.id && hasSettings;
          const tags = [...provides(plugin), ...manifest.permissions.map((p) => `Uses ${PERMISSION_LABEL[p] ?? p}`)];
          return (
            <li
              key={manifest.id}
              className={"plugin-card" + (enabled ? "" : " is-off") + (settingsOpen ? " is-open" : "")}
              aria-label={manifest.name}
            >
              <div className="plugin-card-head">
                <span className="plugin-icon" aria-hidden="true">
                  {manifest.name.trim().charAt(0).toUpperCase() || "?"}
                </span>
                <div className="plugin-card-title">
                  <strong>{manifest.name}</strong>
                  <span className="plugin-version">
                    v{manifest.version}
                    {manifest.author ? ` · ${manifest.author}` : ""}
                    {plugin.builtin ? " · Built-in" : ""}
                  </span>
                </div>
                <Switch
                  checked={enabled}
                  label={`Turn ${manifest.name} on`}
                  disabled={!plugin.runnable && !enabled}
                  onChange={(next) =>
                    manifest.nativeCard ? setNative(manifest.nativeCard, next) : void run(() => api.pluginSetEnabled(manifest.id, next))
                  }
                />
              </div>
              {manifest.description ? <p className="plugin-desc">{manifest.description}</p> : null}
              {tags.length || manifest.stage ? (
                <ul className="plugin-tags" aria-label="What it adds">
                  {manifest.stage ? (
                    <li className={"badge" + (manifest.stage === "beta" ? " badge-warn" : "")}>
                      {manifest.stage === "beta" ? "Beta" : "Release"}
                    </li>
                  ) : null}
                  {tags.map((tag) => (
                    <li key={tag} className="badge">
                      {tag}
                    </li>
                  ))}
                </ul>
              ) : null}
              {plugin.issues.length ? (
                <ul className="plugin-issues" role="alert">
                  {plugin.issues.map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ul>
              ) : null}
              {settingsOpen && nativeSettings ? nativeSettings() : null}
              {settingsOpen && !nativeSettings ? (
                <ConfigRow plugin={plugin} onSave={(values) => void run(() => api.pluginSetConfig(manifest.id, values), "Saved.")} />
              ) : null}
              {removing === manifest.id ? (
                <div className="confirm-bar" role="group" aria-label="Confirm uninstall">
                  <p className="confirm-text">Uninstall {manifest.name}? Its files and settings are deleted.</p>
                  <div className="confirm-actions">
                    <button type="button" className="btn btn-ghost" autoFocus onClick={() => setRemoving(null)}>
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger"
                      onClick={() => {
                        setRemoving(null);
                        void run(() => api.pluginUninstall(manifest.id), `${manifest.name} uninstalled.`);
                      }}
                    >
                      Uninstall
                    </button>
                  </div>
                </div>
              ) : null}
              {hasSettings || !plugin.builtin ? (
                <div className="plugin-card-foot">
                  {hasSettings ? (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      aria-expanded={settingsFor === manifest.id}
                      onClick={() => setSettingsFor((open) => (open === manifest.id ? null : manifest.id))}
                    >
                      Settings
                    </button>
                  ) : null}
                  {!plugin.builtin ? (
                    <button type="button" className="btn btn-ghost plugin-uninstall" onClick={() => setRemoving(manifest.id)}>
                      Uninstall
                    </button>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
