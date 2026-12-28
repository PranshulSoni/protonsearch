// One plugin's own page: photo, description and switch, its place and shortcut in the
// island, then its settings.

import { useState, type ReactNode } from "react";
import type { CardEdit, PluginInfo } from "../../bridge/types";
import { moveCard } from "../islandLogic";
import { Icon, RouteHeading } from "../ui";
import { CardEditor } from "./CardEditor";
import { PrefRow } from "./PrefRow";
import { CardShortcut, ConfigFields, NATIVE_PLUGIN_SETTINGS } from "./PluginSettings";
import { canDo, ConfirmBar, PluginLogo, PluginPhoto } from "./pluginLook";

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
              {manifest.stage === "beta" ? <span className="badge badge-warn">Beta</span> : null}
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
            <CardEditor card={card} name={manifest.name} defaultName={defaultName} edit={edit} canEdit={Boolean(manifest.nativeCard)} />
          ) : null}
          {native ? native() : null}
          {manifest.config.length ? <ConfigFields plugin={plugin} onSave={onConfig} /> : null}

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
