import { useEffect, useState } from "react";
import { api, isTauriRuntime } from "../../bridge/api";
import type { PluginInfo } from "../../bridge/types";
import { CardEmpty } from "./CardChrome";

/**
 * One plugin's own island card. Its card.html loads from pscard:// (its own strict
 * policy) in an iframe sandboxed without same-origin, so it can't reach the app.
 */
export function PluginCard({ plugin }: { plugin: PluginInfo | undefined }) {
  const [srcdoc, setSrcdoc] = useState<string | null>(null);
  const id = plugin?.manifest.id;
  const file = plugin?.manifest.card;

  // The browser preview has no pscard:// scheme: show the same page inline instead.
  useEffect(() => {
    if (isTauriRuntime() || !id || !file) return;
    api.pluginSource(id, file).then(setSrcdoc, () => setSrcdoc(null));
  }, [id, file]);

  if (!plugin || !id || !file) {
    return <CardEmpty title="This plugin isn't running" hint="Turn it on in ProtonSearch > Plugins." />;
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col p-3">
      <iframe
        title={plugin.manifest.name}
        sandbox="allow-scripts"
        className="min-h-[260px] w-full flex-1 rounded-xl border-0 bg-transparent"
        {...(isTauriRuntime() ? { src: `http://pscard.localhost/${id}/${file}` } : { srcDoc: srcdoc ?? "" })}
      />
    </div>
  );
}
