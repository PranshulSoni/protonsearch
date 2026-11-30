import { useEffect, useState } from "react";
import { Puzzle } from "lucide-react";
import { api, isTauriRuntime } from "../../bridge/api";
import type { PluginInfo } from "../../bridge/types";
import { cn } from "@/lib/utils";
import { CardEmpty, CardHeader } from "./CardChrome";

/**
 * Island card for card plugins. Each plugin's card.html loads from pscard:// (its own
 * strict policy) in an iframe sandboxed without same-origin, so it can't reach the app.
 * Several card plugins share the card with tabs.
 */
export function PluginsCard() {
  const [plugins, setPlugins] = useState<PluginInfo[] | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [srcdoc, setSrcdoc] = useState<string | null>(null);

  useEffect(() => {
    const load = () =>
      api.pluginsList().then(
        (list) => setPlugins(list.filter((p) => p.enabled && p.runnable && p.manifest.card)),
        () => setPlugins([]),
      );
    void load();
    if (!isTauriRuntime()) return;
    let off: (() => void) | undefined;
    void import("@tauri-apps/api/event").then(({ listen }) => listen("plugins:changed", () => void load()).then((f) => (off = f)));
    return () => off?.();
  }, []);

  const current = plugins?.find((p) => p.manifest.id === active) ?? plugins?.[0] ?? null;

  // The browser preview has no pscard:// scheme: show the same page inline instead.
  useEffect(() => {
    if (isTauriRuntime() || !current?.manifest.card) return;
    api.pluginSource(current.manifest.id, current.manifest.card).then(setSrcdoc, () => setSrcdoc(null));
  }, [current]);

  if (!plugins) return <div className="flex-1" />;
  if (!current) {
    return (
      <div className="flex flex-1 flex-col p-4">
        <CardHeader icon={Puzzle} title="Plugins" />
        <CardEmpty title="No card plugins turned on" hint="Turn one on in ProtonSearch > Plugins." />
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
      {plugins.length > 1 ? (
        <div role="tablist" aria-label="Card plugins" className="flex gap-1">
          {plugins.map((p) => (
            <button
              key={p.manifest.id}
              type="button"
              role="tab"
              aria-selected={p === current}
              onClick={() => setActive(p.manifest.id)}
              className={cn(
                "h-8 rounded-full px-3 text-[12px] font-medium text-fg-2 outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-hi",
                p === current && "bg-raised text-fg",
              )}
            >
              {p.manifest.name}
            </button>
          ))}
        </div>
      ) : null}
      <iframe
        key={`${current.manifest.id}@${current.manifest.version}`}
        title={current.manifest.name}
        sandbox="allow-scripts"
        className="min-h-[260px] w-full flex-1 rounded-xl border-0 bg-transparent"
        {...(isTauriRuntime()
          ? { src: `http://pscard.localhost/${current.manifest.id}/${current.manifest.card}?v=${encodeURIComponent(current.manifest.version)}` }
          : { srcDoc: srcdoc ?? "" })}
      />
    </div>
  );
}
