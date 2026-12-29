// Plugins, the app's first page: the island's cards in order (drag one to move it), then what
// is off and what works inside Search. Each opens the plugin's own page (PluginPage).
// Updating is installing a newer copy of the same folder.

import { useCallback, useEffect, useState } from "react";
import { useApp } from "../../App";
import { api } from "../../bridge/api";
import type { PluginInfo } from "../../bridge/types";
import { clearPluginStorage } from "../../lib/plugins";
import { ReorderGrid } from "../../components/ReorderGrid";
import { useCardEdits } from "../../lib/cardEdits";
import { cardOf, mergeOrder, placeOf, pluginNamed, replacedCard, setCardEnabled, sortByOrder } from "../islandLogic";
import { onPai } from "../paiActions";
import type { Page } from "../sections";
import { RouteHeading, StateNotice, Switch } from "../ui";
import { useIslandSettings } from "../useIslandSettings";
import PluginPage from "./PluginPage";
import { ConfirmBar, PluginLogo, PluginPhoto } from "./pluginLook";
import { switchVersion } from "./CardVersions";
import "./settings.css";

export default function PluginsView({ open, onNavigate }: { open: string | null; onNavigate: (page: Page) => void }) {
  const { settings } = useApp();
  const [loaded, setPlugins] = useState<PluginInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [approving, setApproving] = useState<string | null>(null);
  const onIslandSaved = useCallback((ok: boolean) => setError(ok ? null : "Couldn't save that change."), []);
  const { island, saveIsland } = useIslandSettings(onIslandSaved);

  useEffect(() => {
    const load = () => void api.pluginsList().then(setPlugins, (reason) => setError(String(reason)));
    load();
    // An AI agent can add a plugin while this page is open.
    return onPai("plugins:changed", load);
  }, []);

  const run = async (action: () => Promise<PluginInfo[]>) => {
    setError(null);
    try {
      setPlugins(await action());
      return true;
    } catch (reason) {
      setError(String(reason));
      return false;
    }
  };

  const edits = useCardEdits();
  // A renamed card's plugin carries that name. Cards saved without an order keep the island's own.
  const cardIds = island.cards.map((card) => card.id as string);
  const plugins = sortByOrder(
    sortByOrder(
      // One entry per card: the version the user has now.
      (loaded ?? []).filter((plugin) => !plugin.hidden).map((plugin) => {
        const name = edits[cardOf(plugin.manifest) ?? ""]?.name;
        return name ? { ...plugin, manifest: { ...plugin.manifest, name } } : plugin;
      }),
      (plugin) => placeOf(plugin.manifest),
      cardIds,
    ),
    (plugin) => placeOf(plugin.manifest, island.order),
    island.order,
  );

  // A built-in card's plugin is on when its card is; the others keep their own switch.
  const isOn = ({ manifest, enabled }: PluginInfo) =>
    manifest.nativeCard ? island.cards.some((card) => card.id === manifest.nativeCard && card.enabled) : enabled;
  const setOn = ({ manifest }: PluginInfo, next: boolean) => {
    setApproving(null);
    if (manifest.nativeCard) saveIsland({ cards: setCardEnabled(island.cards, manifest.nativeCard, next) });
    else void run(() => api.pluginSetEnabled(manifest.id, next));
  };

  const onIsland = plugins.filter((plugin) => cardOf(plugin.manifest));
  const inSearch = plugins.filter((plugin) => !cardOf(plugin.manifest));
  const running = onIsland.filter((plugin) => isOn(plugin) && plugin.runnable);
  // The plugin whose card is shown instead of this one's.
  const standIn = ({ manifest }: PluginInfo) =>
    manifest.nativeCard ? running.find((other) => replacedCard(other.manifest) === manifest.nativeCard) : undefined;
  const shown = running.filter((plugin) => !standIn(plugin));
  const off = onIsland.filter((plugin) => !shown.includes(plugin));
  const setOrder = (visible: string[]) =>
    saveIsland({ order: mergeOrder(onIsland.map((plugin) => cardOf(plugin.manifest)!), visible) });

  const toggle = (plugin: PluginInfo) => {
    const { manifest } = plugin;
    // The island always opens on Search.
    if (manifest.nativeCard === "search") return null;
    const on = isOn(plugin);
    return (
      <Switch
        checked={on}
        label={`Turn ${manifest.name} on`}
        disabled={!plugin.runnable && !on}
        onChange={(next) => (next && manifest.run?.length ? setApproving(manifest.id) : setOn(plugin, next))}
      />
    );
  };
  const approval = (plugin: PluginInfo) =>
    approving === plugin.manifest.id && !isOn(plugin) ? (
      <ConfirmBar
        label="Confirm full access"
        text={`Give ${plugin.manifest.name} full access to your PC? Only if you trust who made it.`}
        action="Turn on"
        onCancel={() => setApproving(null)}
        onConfirm={() => setOn(plugin, true)}
      />
    ) : null;

  const messages =
    error ? <StateNotice role="alert" title="That didn't work." body={error} /> : null;

  if (open) {
    const id = pluginNamed(loaded ?? [], open)?.manifest.id;
    const plugin = plugins.find((item) => item.manifest.id === id);
    if (loaded && !plugin) {
      return (
        <div className="view">
          <RouteHeading>That plugin isn&apos;t installed.</RouteHeading>
          <button type="button" className="btn" onClick={() => onNavigate("plugins")}>
            All plugins
          </button>
        </div>
      );
    }
    if (!plugin) return messages;
    const card = cardOf(plugin.manifest);
    return (
      <PluginPage
        plugin={plugin}
        defaultName={(loaded ?? []).find((item) => item.manifest.id === id)!.manifest.name}
        edit={edits[card ?? ""] ?? {}}
        toggle={toggle(plugin)}
        card={card}
        onBack={() => onNavigate("plugins")}
        onConfig={(values) => run(() => api.pluginSetConfig(plugin.manifest.id, values))}
        onPublish={() => onNavigate(`publish:${plugin.manifest.id}`)}
        onVersion={(version) => run(() => switchVersion(plugin.manifest.id, version, true))}
        onRemove={async () => {
          const { id } = plugin.manifest;
          // Its shortcut goes too, or the keys would stay taken.
          if (card && settings.cardHotkeys?.[card]) await api.setHotkey("", `card:${card}`).catch(() => undefined);
          if (await run(() => api.pluginUninstall(id))) {
            clearPluginStorage(id);
            onNavigate("plugins");
          }
        }}
      >
        {messages}
        {approval(plugin)}
      </PluginPage>
    );
  }

  const card = (plugin: PluginInfo) => {
    const { manifest } = plugin;
    const stand = standIn(plugin);
    return (
      <>
        <PluginPhoto manifest={manifest} />
        <div className="plugin-card-head">
          <PluginLogo manifest={manifest} />
          <div className="plugin-card-text">
            <div className="plugin-card-title">
              <button type="button" className="plugin-name plugin-open" onClick={() => onNavigate(`plugin:${manifest.id}`)}>
                {manifest.name}
              </button>
              {manifest.stage === "beta" ? <span className="badge badge-warn">Beta</span> : null}
            </div>
            {stand ? <p className="plugin-desc">{stand.manifest.name} is shown instead.</p> : null}
          </div>
          {toggle(plugin)}
        </div>
        {plugin.issues.length ? (
          <p className="plugin-issues" role="alert">
            {plugin.issues.join(" ")}
          </p>
        ) : null}
        {approval(plugin)}
      </>
    );
  };
  const title = (text: string, count: number, hint?: string) => (
    <div className="plugin-group-head">
      <h2 className="plugin-group-title">
        {text} <span>{count}</span>
      </h2>
      {hint ? <p className="plugin-hint">{hint}</p> : null}
    </div>
  );
  const group = (list: PluginInfo[], text: string) =>
    list.length ? (
      <section className="plugin-group">
        {title(text, list.length)}
        <ul className="plugin-grid" aria-label={text}>
          {list.map((plugin) => (
            <li key={plugin.manifest.id} className={"plugin-card" + (isOn(plugin) && !standIn(plugin) ? "" : " is-off")} aria-label={plugin.manifest.name}>
              {card(plugin)}
            </li>
          ))}
        </ul>
      </section>
    ) : null;
  const byCard = new Map(shown.map((plugin) => [cardOf(plugin.manifest) as string, plugin]));

  return (
    <div className="view">
      <div className="plugin-heading">
        <RouteHeading>Plugins</RouteHeading>
        <button type="button" className="btn btn-primary" onClick={() => onNavigate("connect")}>
          New card
        </button>
      </div>
      {messages}
      {shown.length ? (
        <section className="plugin-group">
          {title("On your island", shown.length, shown.length > 1 ? "Drag to change the order" : undefined)}
          <ReorderGrid
            ids={[...byCard.keys()]}
            label="On your island"
            className="plugin-grid"
            itemClassName="plugin-card is-movable"
            itemLabel={(id) => byCard.get(id)!.manifest.name}
            onOrder={setOrder}
            render={(id) => card(byCard.get(id)!)}
          />
        </section>
      ) : null}
      {group(off, "Off")}
      {group(inSearch, "In Search")}
    </div>
  );
}
