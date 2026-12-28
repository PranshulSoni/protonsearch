import { useState } from "react";
import { PluginLogo } from "../../app/views/pluginLook";
import { runPaiAction } from "../../app/paiActions";
import { api } from "../../bridge/api";
import type { PluginInfo } from "../../bridge/types";
import { access } from "./AgentChat";
import { PLAIN_BUTTON, PRIMARY_BUTTON } from "./CardChrome";

/** An AI app connected to Swoop just made this plugin: add it with one click, or leave it off in Plugins. */
export function MadeAlert({ plugin, onClose }: { plugin: PluginInfo; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { id, name, card } = plugin.manifest;
  const add = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.pluginSetEnabled(id, true);
      if (card) await runPaiAction({ do: "card", card: `plugin:${id}` });
      else onClose();
    } catch (reason) {
      setBusy(false);
      setError(String(reason));
    }
  };
  const detail = error ?? (access(plugin) || "Your AI made this for you.");
  return (
    <div role="alert" className="flex h-full w-full items-center gap-3 px-4">
      <span className="shrink-0 [&>img]:size-10">
        <PluginLogo manifest={plugin.manifest} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-semibold tracking-[-0.01em] text-fg">{name}</p>
        <p title={detail} className={"line-clamp-2 text-[12px] leading-4 " + (error ? "text-danger" : "text-fg-3")}>{detail}</p>
      </div>
      <button type="button" onClick={onClose} className={PLAIN_BUTTON}>
        Not now
      </button>
      <button type="button" onClick={() => void add()} disabled={busy} className={PRIMARY_BUTTON}>
        {card ? "Add card" : "Turn on"}
      </button>
    </div>
  );
}
