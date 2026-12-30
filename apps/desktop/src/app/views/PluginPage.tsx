// One plugin's own page: its picture, name and switch, its settings, how its card looks, and
// everything rarer under More.

import { useState, type ReactNode } from "react";
import { api } from "../../bridge/api";
import type { CardEdit, PluginInfo, PluginStoreListing } from "../../bridge/types";
import { Icon, RouteHeading } from "../ui";
import { CardVersions } from "./CardVersions";
import { CardLook, CardMore } from "./CardEditor";
import { PrefRow } from "./PrefRow";
import { ConfigFields } from "./ConfigFields";
import { CardShortcut, NATIVE_PLUGIN_SETTINGS } from "./PluginSettings";
import { canDo, ConfirmBar, PluginLogo, PluginPhoto } from "./pluginLook";
import { PublishRow } from "./PublishPlugin";
import { hasUpdate, StoreInstall, versionName } from "./StoreInstall";

/** An installed Store plugin's version, and the others to choose from. */
function PluginVersion({ plugin }: { plugin: PluginInfo }) {
  const { id, version } = plugin.manifest;
  const [listing, setListing] = useState<PluginStoreListing | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const check = async () => {
    setBusy(true);
    try {
      const found = (await api.pluginStoreList()).find((entry) => entry.manifest.id === id);
      setListing(found ?? null);
      setMessage(!found ? "It's no longer in the Store." : hasUpdate(found) ? "There's a newer version." : "You have the newest version.");
    } catch (reason) {
      setMessage(String(reason));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="prefs-rows">
        <PrefRow title={`Version ${versionName(version)}`} description={message ?? undefined}>
          {listing ? null : (
            <button type="button" className="btn" disabled={busy} onClick={() => void check()}>
              {busy ? "Checking…" : "Check for updates"}
            </button>
          )}
        </PrefRow>
      </div>
      {listing ? <StoreInstall listing={listing} onChange={setListing} /> : null}
    </>
  );
}

export default function PluginPage({
  plugin,
  defaultName,
  edit,
  toggle,
  card,
  onBack,
  onConfig,
  onVersion,
  onRemove,
  onPublish,
  children,
}: {
  plugin: PluginInfo;
  /** Its name before the user renamed the card. */
  defaultName: string;
  edit: CardEdit;
  toggle: ReactNode;
  /** Its island card, or null when it only adds to Search. */
  card: string | null;
  onBack: () => void;
  onConfig: (values: Record<string, unknown>) => Promise<boolean>;
  /** Puts another version of it on. */
  onVersion: (version: string) => Promise<boolean>;
  onRemove: () => void;
  onPublish: () => void;
  children?: ReactNode;
}) {
  const { manifest } = plugin;
  const [removing, setRemoving] = useState(false);
  const native = manifest.nativeCard ? NATIVE_PLUGIN_SETTINGS[manifest.nativeCard] : undefined;
  const access = manifest.run?.length
    ? `Runs its own program with full access to your PC${manifest.background ? ", even while the island is closed" : ""}.`
    : canDo(manifest.permissions);

  return (
    <div className="view plugin-page">
      <button type="button" className="btn btn-ghost plugin-back" onClick={onBack}>
        <Icon name="arrowLeft" /> Plugins
      </button>
      <div className="plugin-hero">
        <PluginPhoto manifest={manifest} />
        <div>
          <div className="plugin-hero-head">
            <PluginLogo manifest={manifest} />
            <RouteHeading>{manifest.name}</RouteHeading>
            {manifest.stage === "beta" || manifest.version.includes("-beta") ? <span className="badge badge-warn">Beta</span> : null}
            {toggle}
          </div>
          <p className="plugin-hero-desc">
            {manifest.description} {access ? <span>{access}</span> : null}
          </p>
        </div>
      </div>
      {plugin.issues.length ? (
        <ul className="plugin-issues" role="alert">
          {plugin.issues.map((issue) => (
            <li key={issue}>{issue}</li>
          ))}
        </ul>
      ) : null}
      {children}

      {native ? native() : null}
      {manifest.config.length ? <ConfigFields plugin={plugin} onSave={onConfig} /> : null}
      {card ? (
        <section className="prefs-group">
          <h2 className="prefs-group-title">Open it</h2>
          <div className="prefs-rows">
            <CardShortcut card={card} name={manifest.name} />
          </div>
        </section>
      ) : null}
      {card ? <CardLook card={card} name={manifest.name} edit={edit} /> : null}
      {plugin.fromStore ? null : <CardVersions plugin={plugin} onUse={onVersion} />}
      {plugin.builtin || plugin.fromStore ? null : <PublishRow plugin={plugin} onPublish={onPublish} />}

      {card || !plugin.builtin ? (
        <details className="more">
          <summary>More</summary>
          {card ? (
            <CardMore card={card} name={manifest.name} defaultName={defaultName} edit={edit} parts={manifest.nativeCard ? undefined : manifest.parts ?? {}} />
          ) : null}
          {plugin.fromStore ? <PluginVersion plugin={plugin} /> : null}
          {plugin.builtin ? null : removing ? (
            <ConfirmBar
              label="Confirm removal"
              text={manifest.replaces ? `Delete all your versions of ${manifest.name}? Swoop's original comes back.` : `Remove ${manifest.name}, its settings and its earlier versions?`}
              action="Remove"
              danger
              onCancel={() => setRemoving(false)}
              onConfirm={onRemove}
            />
          ) : (
            <button type="button" className="btn btn-ghost plugin-uninstall" onClick={() => setRemoving(true)}>
              {manifest.replaces ? "Delete my versions" : "Remove plugin"}
            </button>
          )}
        </details>
      ) : null}
    </div>
  );
}
