// Island settings shared by the Plugins and Appearance pages. Changes apply
// at once: the view updates immediately and the writes run one at a time, each
// sending the newest state, so a slider drag never leaves an older value saved.

import { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "../App";
import type { IslandSettings } from "../bridge/types";
import { lookFrom, writeIslandLook } from "../lib/islandLook";
import { normalizeIslandSettings } from "./islandLogic";

export function useIslandSettings(onSaved: (ok: boolean) => void) {
  const { settings, updateSettings } = useApp();
  const launcherMode = settings.launcher.primaryMode;
  const [island, setIsland] = useState<IslandSettings>(() => normalizeIslandSettings(settings.launcher.island));
  const islandRef = useRef(island);
  const confirmedRef = useRef(island);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const saveQueued = useRef(false);

  const saveIsland = useCallback(
    (patch: Partial<IslandSettings>) => {
      const next = normalizeIslandSettings({ ...islandRef.current, ...patch });
      islandRef.current = next;
      setIsland(next);
      if (saveQueued.current) return;
      saveQueued.current = true;
      saveQueue.current = saveQueue.current.then(async () => {
        saveQueued.current = false;
        try {
          const saved = await updateSettings({
            launcher: { primaryMode: launcherMode, island: islandRef.current },
          });
          confirmedRef.current = normalizeIslandSettings(saved.launcher.island);
          onSaved(true);
        } catch {
          islandRef.current = confirmedRef.current;
          setIsland(confirmedRef.current);
          onSaved(false);
        }
      });
    },
    [updateSettings, launcherMode, onSaved],
  );

  // Changed somewhere else: on the island, by an agent or from the command line.
  useEffect(() => {
    if (saveQueued.current) return;
    const next = normalizeIslandSettings(settings.launcher.island);
    islandRef.current = next;
    confirmedRef.current = next;
    setIsland(next);
  }, [settings.launcher.island]);

  // The island window reads this cache for its first frame (see lib/islandLook).
  useEffect(() => {
    writeIslandLook(lookFrom(island, settings.theme));
  }, [island, settings.theme]);

  return { island, saveIsland };
}
