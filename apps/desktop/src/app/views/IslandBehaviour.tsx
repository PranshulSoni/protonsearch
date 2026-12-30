// Settings > Island: where the island is, and when it opens and closes. How it looks is on the
// Appearance page.

import { useCallback, useState } from "react";
import { SegmentedControl, StateNotice, Switch } from "../ui";
import { useIslandSettings } from "../useIslandSettings";
import { PrefRow } from "./PrefRow";

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

export function IslandBehaviour() {
  const [failed, setFailed] = useState(false);
  const { island, saveIsland } = useIslandSettings(useCallback((ok: boolean) => setFailed(!ok), []));
  const { orb = null, orbFree = false } = island.placement;
  const free = orb !== null && orbFree;
  const closeDelay = island.closeDelayMs ?? 200;
  const speed = island.animationSpeed ?? 100;

  return (
    <>
      {failed ? <StateNotice role="alert" title="Couldn't save that change." body="The previous setting is still active." /> : null}
      <div className="prefs-rows">
        <PrefRow title="Place" description={free ? "An orb that stays wherever you drop it." : "Part of the screen's edge. Pull it to any side or corner."}>
          <SegmentedControl
            label="Place"
            value={free ? "free" : "attached"}
            options={[{ value: "attached", label: "Attached" }, { value: "free", label: "Free orb" }]}
            onChange={(place) => saveIsland({ placement: { ...island.placement, orbFree: place === "free", orb: orb ?? (place === "free" ? { monitor: null, x: 0.95, y: 0.9 } : null) } })}
          />
        </PrefRow>
        <PrefRow title="Open on hover" description={free ? "Rest the mouse on the orb." : orb ? "Rest the mouse on its tab." : "Rest the mouse on the top edge of the screen."}>
          <Switch checked={island.openOnHover !== false} label="Open on hover" onChange={(next) => saveIsland({ openOnHover: next })} />
        </PrefRow>
        <PrefRow title="Close when the mouse leaves" description="It stays open while you type.">
          <Switch checked={island.closeOnLeave !== false} label="Close when the mouse leaves" onChange={(next) => saveIsland({ closeOnLeave: next })} />
        </PrefRow>
        <PrefRow title="Wait before closing" description="How long the mouse can be away.">
          <div className="ap-amount">
            <input
              type="range"
              className="prefs-range"
              min={100}
              max={3000}
              step={100}
              aria-label="Wait before closing"
              aria-valuetext={seconds(closeDelay)}
              disabled={island.closeOnLeave === false}
              value={closeDelay}
              onChange={(event) => saveIsland({ closeDelayMs: Number(event.target.value) })}
            />
            <output>{seconds(closeDelay)}</output>
          </div>
        </PrefRow>
        <PrefRow title="Animation speed" description="How fast the island opens, closes and changes cards.">
          <div className="ap-amount">
            <span>Slow</span>
            <input
              type="range"
              className="prefs-range"
              min={50}
              max={300}
              step={10}
              aria-label="Animation speed"
              aria-valuetext={`${speed}%`}
              value={speed}
              onChange={(event) => saveIsland({ animationSpeed: Number(event.target.value) })}
            />
            <span>Fast</span>
          </div>
        </PrefRow>
      </div>
    </>
  );
}
