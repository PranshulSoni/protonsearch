// The island's cards as icons: drag one to move it, click one to open it.

import type { IslandCardId, PluginInfo, PluginManifest } from "../bridge/types";
import { pluginOf } from "../app/islandLogic";
import { PluginLogo } from "../app/views/pluginLook";
import { ReorderGrid } from "../components/ReorderGrid";
import { CARD, PRIMARY_BUTTON } from "./cards/CardChrome";
import { islandCardLabel } from "./islandDims";

export function ArrangeCards({
  cards,
  plugins,
  onOrder,
  onOpen,
  onDone,
}: {
  cards: IslandCardId[];
  plugins: PluginInfo[];
  onOrder: (cards: string[]) => void;
  onOpen: (card: IslandCardId) => void;
  onDone: () => void;
}) {
  return (
    // A drag here moves an icon; it is not a swipe to another card.
    <div className={CARD} onPointerDown={(event) => event.stopPropagation()}>
      <header className="flex min-h-9 items-center justify-between">
        <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-fg">Drag to arrange</h2>
        <button type="button" autoFocus onClick={onDone} className={PRIMARY_BUTTON}>
          Done
        </button>
      </header>
      <ReorderGrid
        ids={cards}
        label="Island cards"
        className="island-icons grid min-h-0 flex-1 auto-rows-min grid-cols-5 gap-y-3 overflow-x-hidden overflow-y-auto"
        itemLabel={(id) => islandCardLabel(id as IslandCardId)}
        onOrder={onOrder}
        render={(id) => (
          <button
            type="button"
            onClick={() => onOpen(id as IslandCardId)}
            className="flex w-full cursor-grab flex-col items-center gap-1.5 rounded-[18px] py-1 outline-none focus-visible:ring-2 focus-visible:ring-hi active:cursor-grabbing [&>img]:pointer-events-none [&>img]:size-[50px] [&>img]:rounded-[12px]"
          >
            <PluginLogo
              manifest={plugins.find((p) => `plugin:${p.manifest.id}` === id)?.manifest ?? ({ id: pluginOf(id as IslandCardId) } as PluginManifest)}
            />
            <span className="max-w-full truncate px-1 text-[12px] leading-4 text-fg-2">{islandCardLabel(id as IslandCardId)}</span>
          </button>
        )}
      />
    </div>
  );
}
