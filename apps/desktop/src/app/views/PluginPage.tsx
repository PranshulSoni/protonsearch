// One plugin's own page: photo, description and switch, its place and shortcut in the
// island, then its settings.

import { useState, type ReactNode } from "react";
import { api } from "../../bridge/api";
import type { CardEdit, PluginInfo, PluginStoreListing } from "../../bridge/types";
import { moveCard } from "../islandLogic";
import { Icon, RouteHeading } from "../ui";
import { CardEditor } from "./CardEditor";
import { PrefRow } from "./PrefRow";
import { ConfigFields } from "./ConfigFields";
import { CardShortcut, NATIVE_PLUGIN_SETTINGS } from "./PluginSettings";
import { canDo, ConfirmBar, PluginLogo, PluginPhoto } from "./pluginLook";
import { PublishPlugin } from "./PublishPlugin";
import { hasUpdate, StoreInstall } from "./StoreInstall";

/** An installed Store plugin's version, and the others to choose from. */
function PluginVersion({ plugin }: { plugin: PluginInfo }) {
  const { id, version } = plugin.manifest;
  const [listing, setListing] = useState<PluginStoreListing | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const check = async () => {
    setBusy(true);
    setMessage(null);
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
    <section className="prefs-group">
      <h2 className="prefs-group-title">Version</h2>
      <div className="prefs-rows">
        <PrefRow title={version.replace("-beta.", " beta ")} description={message ?? "From the Plugin Store"}>
          <button type="button" className="btn" disabled={busy} onClick={() => void check()}>
            {busy ? "Checking…" : "Versions and updates"}
          </button>
        </PrefRow>
      </div>
      {listing ? <StoreInstall listing={listing} onChange={setListing} onClose={() => setListing(null)} /> : null}
    </section>
  );
}

export default function PluginPage({
  plugin,
  defaultName,
  edit,
  on,
  toggle,
  place,
  onBack,
  onConfig,
  onRemove,
  children,
}: {
  plugin: PluginInfo;
  /** Its name before the user renamed the card. */
  defaultName: string;
  edit: CardEdit;
  on: boolean;
  toggle: ReactNode;
  /** The cards in the island, in order; this plugin's card, or null when it only adds to Search. */
  place: { order: string[]; card: string | null; onOrder: (cards: string[]) => void };
  onBack: () => void;
  onConfig: (values: Record<string, unknown>) => Promise<boolean>;
  onRemove: () => void;
  children?: ReactNode;
}) {
  const { manifest } = plugin;
  const [removing, setRemoving] = useState(false);
  const { order, card, onOrder } = place;
  const index = card ? order.indexOf(card) : -1;
  const native = manifest.nativeCard ? NATIVE_PLUGIN_SETTINGS[manifest.nativeCard] : undefined;
  const access = manifest.run?.length
    ? `Runs its own program with full access to your PC${manifest.background ? ", even while the island is closed" : ""}.`
    : canDo(manifest.permissions);

  return (
    <div className="view plugin-page">
      <button type="button" className="btn btn-ghost plugin-back" onClick={onBack}>
        <Icon name="arrowLeft" /> Plugins
      </button>
      <div className="plugin-page-columns">
        <div className={"plugin-hero" + (on ? "" : " is-off")}>
          <PluginPhoto manifest={manifest} />
          <div className="plugin-hero-copy">
            <div className="plugin-hero-head">
              <PluginLogo manifest={manifest} />
              <RouteHeading>{manifest.name}</RouteHeading>
              {manifest.stage === "beta" || manifest.version.includes("-beta") ? <span className="badge badge-warn">Beta</span> : null}
              {toggle}
            </div>
            {manifest.description ? <p className="plugin-hero-desc">{manifest.description}</p> : null}
            {access ? <p className="plugin-desc">{access}</p> : null}
            {!plugin.builtin ? (
              <p className="plugin-desc">
                By {manifest.author || "an unknown author"}, version {manifest.version}
              </p>
            ) : null}
          </div>
        </div>
        <div className="plugin-page-settings">
          {plugin.issues.length ? (
            <ul className="plugin-issues" role="alert">
              {plugin.issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          ) : null}
          {children}

          {card ? (
            <section className="prefs-group">
              <h2 className="prefs-group-title">In the island</h2>
              <div className="prefs-rows">
                <CardShortcut card={card} name={manifest.name} />
                {index >= 0 ? (
                  <PrefRow title="Position" description={`${index + 1} of ${order.length}`}>
                    <button type="button" className="btn" disabled={index === 0} onClick={() => onOrder(moveCard(order, index, index - 1))}>
                      Move left
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={index === order.length - 1}
                      onClick={() => onOrder(moveCard(order, index, index + 1))}
                    >
                      Move right
                    </button>
                  </PrefRow>
                ) : null}
              </div>
            </section>
          ) : null}

          {card ? (
            <CardEditor card={card} name={manifest.name} defaultName={defaultName} edit={edit} parts={manifest.nativeCard ? undefined : manifest.parts ?? {}} />
          ) : null}
          {native ? native() : null}
          {manifest.config.length ? <ConfigFields plugin={plugin} onSave={onConfig} /> : null}

          {plugin.fromStore ? <PluginVersion plugin={plugin} /> : !plugin.builtin ? <PublishPlugin plugin={plugin} /> : null}

          {!plugin.builtin ? (
            <section className="prefs-group">
              {removing ? (
                <ConfirmBar
                  label="Confirm removal"
                  text={`Remove ${manifest.name} and its settings?`}
                  action="Remove"
                  danger
                  onCancel={() => setRemoving(false)}
                  onConfirm={onRemove}
                />
              ) : (
                <button type="button" className="btn plugin-uninstall" onClick={() => setRemoving(true)}>
                  Remove plugin
                </button>
              )}
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}
