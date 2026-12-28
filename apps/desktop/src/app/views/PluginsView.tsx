// Plugins, the app's first page: the island's cards in order (drag one to move it), then what
// is off and what works inside Search. Each opens the plugin's own page (PluginPage).
// Updating is installing a newer copy of the same folder.

import { useCallback, useEffect, useState } from "react";
import { useApp } from "../../App";
import { api } from "../../bridge/api";
import type { PluginInfo } from "../../bridge/types";
import { clearPluginStorage } from "../../lib/plugins";
import { displayHotkey } from "../hotkey";
import { ReorderGrid } from "../../components/ReorderGrid";
import { useCardEdits } from "../../lib/cardEdits";
import { cardOf, mergeOrder, placeOf, replacedCard, setCardEnabled, sortByOrder } from "../islandLogic";
import { onPai, runPaiAction } from "../paiActions";
import type { Page } from "../sections";
import { RouteHeading, StateNotice, Switch } from "../ui";
import { useIslandSettings } from "../useIslandSettings";
import PluginPage from "./PluginPage";
import { ConfirmBar, PluginLogo, PluginPhoto } from "./pluginLook";
import "./settings.css";

export default function PluginsView({ open, onNavigate }: { open: string | null; onNavigate: (page: Page) => void }) {
  const { settings } = useApp();
  const [loaded, setPlugins] = useState<PluginInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [approving, setApproving] = useState<string | null>(null);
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
      return true;
    } catch (reason) {
      setError(String(reason));
      return false;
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

  const edits = useCardEdits();
  // A renamed card's plugin carries that name. Cards saved without an order keep the island's own.
  const cardIds = island.cards.map((card) => card.id as string);
  const plugins = sortByOrder(
    sortByOrder(
      (loaded ?? []).map((plugin) => {
        const name = edits[plugin.manifest.nativeCard ?? ""]?.name;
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
    if (manifest.nativeCard === "search") return <span className="badge badge-quiet">Always on</span>;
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

  const messages = (
    <>
      {error ? <StateNotice role="alert" title="That didn't work." body={error} /> : null}
      {notice ? (
        <p className="inline-note" role="status">
          {notice}
        </p>
      ) : null}
    </>
  );

  if (open) {
    const plugin = plugins.find((item) => item.manifest.id === open);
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
        defaultName={(loaded ?? []).find((item) => item.manifest.id === open)!.manifest.name}
        edit={edits[card ?? ""] ?? {}}
        on={isOn(plugin)}
        toggle={toggle(plugin)}
        place={{ order: shown.map((item) => cardOf(item.manifest)!), card, onOrder: setOrder }}
        onBack={() => onNavigate("plugins")}
        onConfig={(values) => run(() => api.pluginSetConfig(plugin.manifest.id, values))}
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

  const card = (plugin: PluginInfo, photo: boolean) => {
    const { manifest } = plugin;
    const stand = standIn(plugin);
    return (
      <>
        {photo ? <PluginPhoto manifest={manifest} /> : null}
        <div className="plugin-card-head">
          <PluginLogo manifest={manifest} />
          <div className="plugin-card-text">
            <div className="plugin-card-title">
              <button type="button" className="plugin-name plugin-open" onClick={() => onNavigate(`plugin:${manifest.id}`)}>
                {manifest.name}
              </button>
              {manifest.stage === "beta" ? <span className="badge badge-warn">Beta</span> : null}
            </div>
            {stand ? (
              <p className="plugin-desc">{stand.manifest.name} is shown instead.</p>
            ) : manifest.description ? (
              <p className="plugin-desc">{manifest.description}</p>
            ) : null}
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
  const rows = (list: PluginInfo[], title: string) =>
    list.length ? (
      <section className="plugin-group">
        <h2 className="plugin-group-title">{title}</h2>
        <ul className="plugin-rows" aria-label={title}>
          {list.map((plugin) => (
            <li key={plugin.manifest.id} className="plugin-card plugin-card--row" aria-label={plugin.manifest.name}>
              {card(plugin, false)}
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
        <div className="page-actions">
          <button type="button" className="btn" onClick={() => void copyMcp()}>
            Connect Claude Code
          </button>
          <button type="button" className="btn" onClick={() => void install()}>
            Add from folder
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void runPaiAction({ do: "card", card: "swoop" })}>
            Make a card
          </button>
        </div>
      </div>
      {messages}
      {shown.length ? (
        <section className="plugin-group">
          <div className="plugin-group-head">
            <h2 className="plugin-group-title">On your island</h2>
            <p className="plugin-group-hint">Drag a card to move it</p>
            <button type="button" className="btn btn-ghost" onClick={() => void api.showIsland().catch(() => undefined)}>
              Open island <span className="kbd">{displayHotkey(settings.hotkey)}</span>
            </button>
          </div>
          <ReorderGrid
            ids={[...byCard.keys()]}
            label="On your island"
            className="plugin-grid"
            itemClassName="plugin-card"
            itemLabel={(id) => byCard.get(id)!.manifest.name}
            onOrder={setOrder}
            render={(id) => card(byCard.get(id)!, true)}
          />
        </section>
      ) : null}
      {rows(off, "Turned off")}
      {rows(inSearch, "Inside Search")}
    </div>
  );
}
