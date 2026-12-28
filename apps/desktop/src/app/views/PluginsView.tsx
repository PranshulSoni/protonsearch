// Plugins: everything installed, built-in or added, one card each: photo, logo, name, one
// line and its switch. Added plugins also say what they can do and can be removed. Updating is installing a newer copy of the same folder.

import { useCallback, useEffect, useState } from "react";
import { api } from "../../bridge/api";
import type { PluginInfo } from "../../bridge/types";
import { clearPluginStorage } from "../../lib/plugins";
import { onPai } from "../paiActions";
import { RouteHeading, StateNotice, Switch } from "../ui";
import { useIslandSettings } from "../useIslandSettings";
import { NATIVE_PLUGIN_SETTINGS } from "./PluginSettings";
import { canDo, PluginLogo, PluginPhoto } from "./pluginLook";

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
    const load = () => void api.pluginsList().then(setPlugins, (reason) => setError(String(reason)));
    load();
    // An AI agent can add a plugin while this page is open.
    return onPai("plugins:changed", load);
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
    if (folder) await run(() => api.pluginInstall(folder), "Plugin added.");
  };

  const copyMcp = async () => {
    setError(null);
    try {
      const outcome = await api.openResult({ type: "copy_text", text: await api.pluginMcpCommand() });
      if (!outcome.ok) throw new Error(outcome.message);
      setNotice("Copied. Paste it in a terminal, then ask Claude Code for a plugin.");
    } catch (reason) {
      setError(String(reason));
    }
  };

  // Native card plugins are their island card: the switch is the card's switch.
  const nativeEnabled = (card: string) => island.cards.find((c) => c.id === card)?.enabled === true;
  const setNative = (card: string, enabled: boolean) =>
    saveIsland({ cards: island.cards.map((c) => (c.id === card ? { ...c, enabled } : c)) });

  return (
    <div className="view">
      <div className="plugin-heading">
        <RouteHeading>Plugins</RouteHeading>
        <button type="button" className="btn btn-ghost" onClick={() => void copyMcp()}>
          Connect Claude Code
        </button>
        <button type="button" className="btn" onClick={() => void install()}>
          Add from folder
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
          return (
            <li
              key={manifest.id}
              className={"plugin-card" + (enabled ? "" : " is-off") + (settingsOpen ? " is-open" : "")}
              aria-label={manifest.name}
            >
              <PluginPhoto manifest={manifest} />
              <div className="plugin-card-head">
                <PluginLogo manifest={manifest} />
                <strong className="plugin-name" title={`${manifest.name} ${manifest.version}`}>
                  {manifest.name}
                </strong>
                {manifest.stage === "beta" ? <span className="badge badge-warn">Beta</span> : null}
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
              {!plugin.builtin && manifest.permissions.length ? <p className="plugin-desc">{canDo(manifest.permissions)}</p> : null}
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
                <div className="confirm-bar" role="group" aria-label="Confirm removal">
                  <p className="confirm-text">Remove {manifest.name} and its settings?</p>
                  <div className="confirm-actions">
                    <button type="button" className="btn btn-ghost" autoFocus onClick={() => setRemoving(null)}>
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger"
                      onClick={() => {
                        setRemoving(null);
                        void run(() => api.pluginUninstall(manifest.id).then((list) => (clearPluginStorage(manifest.id), list)), `${manifest.name} removed.`);
                      }}
                    >
                      Remove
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
                      {settingsOpen ? "Done" : "Settings"}
                    </button>
                  ) : null}
                  {!plugin.builtin ? (
                    <button type="button" className="btn btn-ghost plugin-uninstall" onClick={() => setRemoving(manifest.id)}>
                      Remove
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
