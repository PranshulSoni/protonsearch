// The versions of a card. Every update keeps the one before it, so the user (or an AI, see
// paiActions) can go back; a built-in card always has Swoop's original.

import { useEffect, useState } from "react";
import { api } from "../../bridge/api";
import type { CardVersion, IslandCardId, PluginInfo } from "../../bridge/types";
import { pluginNamed, pluginOf, setCardEnabled } from "../islandLogic";
import { canDo, PluginPhoto } from "./pluginLook";

/** Puts a version of a card on. */
export async function switchVersion(id: string, version: string, approved: boolean): Promise<PluginInfo[]> {
  const was = pluginNamed(await api.pluginsList(), id);
  const list = await api.pluginRestore(id, version, approved);
  const native = pluginNamed(list, id)?.manifest.nativeCard;
  // Back to Swoop's own card, which has its own switch.
  if (native && was && !was.builtin && was.enabled) {
    const { launcher } = await api.getSettings();
    await api.updateSettings({ launcher: { ...launcher, island: { ...launcher.island, cards: setCardEnabled(launcher.island.cards, native, true) } } });
  }
  return list;
}

const day = (at: number) => new Date(at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function CardVersions({ plugin, onUse }: { plugin: PluginInfo; onUse: (version: string) => Promise<boolean> }) {
  const { manifest, changed } = plugin;
  const [versions, setVersions] = useState<CardVersion[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    api.pluginVersions(manifest.id).then((all) => live && setVersions(all), () => live && setVersions([]));
    return () => {
      live = false;
    };
  }, [manifest.id, changed]);
  if (versions.length < 2) return null;
  const use = async (version: string) => {
    setBusy(true);
    await onUse(version);
    setBusy(false);
  };
  return (
    <details className="more card-versions">
      <summary>Versions</summary>
      <ul aria-label={`Versions of ${manifest.name}`}>
        {versions.map((one) => {
          const own = one.version === "original";
          const title = own ? "Swoop's original" : `Version ${one.version}`;
          const access = one.runs ? "Runs its own program with full access to your PC." : canDo(one.permissions);
          return (
            <li key={one.version} className="card-version">
              <PluginPhoto manifest={own ? { ...manifest, id: pluginOf((manifest.replaces ?? manifest.id) as IslandCardId), photo: null } : { ...manifest, photo: one.photo }} />
              <div className="card-version-copy">
                <span className="prefs-row-title">{title}</span>
                <span className="prefs-row-desc">{own ? "As it came with Swoop." : [one.changes, day(one.saved)].filter(Boolean).join(" · ")}</span>
                {access && !one.current ? <span className="prefs-row-desc">{access}</span> : null}
              </div>
              {one.current ? (
                <span className="badge">In use</span>
              ) : (
                <button type="button" className="btn" disabled={busy} aria-label={`Use ${title}`} onClick={() => void use(one.version)}>
                  Use this
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </details>
  );
}
