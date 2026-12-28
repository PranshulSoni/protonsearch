// Plugins, the app's first page. Everything in the island is a plugin: the order on top,
// then one card each. A card opens the plugin's own page (PluginPage), where its settings are.
// Updating is installing a newer copy of the same folder.

import { useCallback, useEffect, useState } from "react";
import { useApp } from "../../App";
import { api } from "../../bridge/api";
import type { PluginInfo } from "../../bridge/types";
import { clearPluginStorage } from "../../lib/plugins";
import { displayHotkey } from "../hotkey";
import { cardOf, mergeOrder, setCardEnabled, sortByOrder } from "../islandLogic";
import { onPai } from "../paiActions";
import type { Page } from "../sections";
import { RouteHeading, StateNotice, Switch } from "../ui";
import { useIslandSettings } from "../useIslandSettings";
import { assistantName } from "./AssistantSettings";
import IslandOrder from "./IslandOrder";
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

  // The assistant can be renamed; its plugin carries that name. Cards saved without an order
  // keep the island's own.
  const cardIds = island.cards.map((card) => card.id as string);
  const plugins = sortByOrder(
    sortByOrder(
      (loaded ?? []).map((plugin) =>
        plugin.manifest.nativeCard === "proton" ? { ...plugin, manifest: { ...plugin.manifest, name: assistantName(settings) } } : plugin,
      ),
      (plugin) => cardOf(plugin.manifest),
      cardIds,
    ),
    (plugin) => cardOf(plugin.manifest),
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
  const shown = onIsland.filter((plugin) => isOn(plugin) && plugin.runnable);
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

  const grid = (list: PluginInfo[], label: string) => (
    <ul className="plugin-grid" aria-label={label}>
      {list.map((plugin) => {
        const { manifest } = plugin;
        return (
          <li key={manifest.id} className={"plugin-card" + (isOn(plugin) ? "" : " is-off")} aria-label={manifest.name}>
            <PluginPhoto manifest={manifest} />
            <div className="plugin-card-head">
              <PluginLogo manifest={manifest} />
              <button type="button" className="plugin-name plugin-open" onClick={() => onNavigate(`plugin:${manifest.id}`)}>
                {manifest.name}
              </button>
              {manifest.stage === "beta" ? <span className="badge badge-warn">Beta</span> : null}
              {toggle(plugin)}
            </div>
            {manifest.description ? <p className="plugin-desc">{manifest.description}</p> : null}
            {plugin.issues.length ? (
              <p className="plugin-issues" role="alert">
                {plugin.issues.join(" ")}
              </p>
            ) : null}
            {approval(plugin)}
          </li>
        );
      })}
    </ul>
  );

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
          <button type="button" className="btn btn-primary" onClick={() => void api.showIsland().catch(() => undefined)}>
            Open island <span className="kbd">{displayHotkey(settings.hotkey)}</span>
          </button>
        </div>
      </div>
      {messages}
      {shown.length ? (
        <IslandOrder
          items={shown.map(({ manifest }) => ({ card: cardOf(manifest)!, manifest }))}
          onOrder={setOrder}
          onOpen={(id) => onNavigate(`plugin:${id}`)}
        />
      ) : null}
      {onIsland.length ? grid(onIsland, "Installed plugins") : null}
      {inSearch.length ? (
        <>
          <h2 className="plugin-group-title">Inside Search</h2>
          {grid(inSearch, "Plugins inside Search")}
        </>
      ) : null}
    </div>
  );
}
