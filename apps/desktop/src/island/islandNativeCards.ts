import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../bridge/api";
import type { ControlsStatus, LiveControls } from "../bridge/types";

/** Native-card data seam for Media / Quick Settings / Notifications. */
export interface IslandControlsState {
  status: ControlsStatus | null;
  pending: boolean;
  error: string | null;
  refresh: () => void | Promise<void>;
}

/** The status with fresh values; the same object when nothing changed, so nothing is drawn again. */
export function withLive(status: ControlsStatus, { panelBrightness, ...live }: LiveControls): ControlsStatus {
  const next: ControlsStatus = { ...status, ...live };
  const panel = status.brightnessMonitors.findIndex((one) => one.method === "panel");
  if (panel >= 0 && panelBrightness != null && status.brightnessMonitors[panel]!.current !== panelBrightness) {
    next.brightnessMonitors = status.brightnessMonitors.map((one, index) => (index === panel ? { ...one, current: panelBrightness } : one));
    if (panel === 0) next.brightnessPercent = panelBrightness;
  }
  return (Object.keys(next) as (keyof ControlsStatus)[]).every((key) => next[key] === status[key]) ? status : next;
}

/**
 * `live`: the card on screen that is re-read every second. For Media that keeps the track and
 * progress current; for Quick Settings whatever is changed outside Swoop, like a mute key.
 */
export function useIslandControls(enabled: boolean, live: "media" | "controls" | null = null): IslandControlsState {
  const [status, setStatus] = useState<ControlsStatus | null>(null);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const refreshRef = useRef<() => void | Promise<void>>(() => undefined);
  const loadedRef = useRef(false);
  const statusRef = useRef(status);
  statusRef.current = status;
  /** The last quick reading, and when it was asked for. */
  const liveRef = useRef<{ at: number; fresh: LiveControls } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let request: Promise<void> | null = null;
    let queued = false;
    let queuedWaiters: Array<{ resolve: () => void; reject: (reason: unknown) => void }> = [];
    const load = (): Promise<void> => {
      if (request) {
        queued = true;
        return new Promise((resolve, reject) => queuedWaiters.push({ resolve, reject }));
      }
      if (!loadedRef.current) setPending(true);
      const asked = Date.now();
      request = api.getControlsStatus()
        .then((next) => {
          if (cancelled) return;
          loadedRef.current = true;
          // The full status takes seconds: what was read quickly since then is newer.
          const quick = liveRef.current;
          setStatus(quick && quick.at > asked ? withLive(next, quick.fresh) : next);
          setError(null);
        })
        .catch((reason: unknown) => {
          if (!cancelled) setError(reason instanceof Error ? reason.message : "Controls are unavailable right now.");
          throw reason;
        })
        .finally(() => {
          request = null;
          if (!cancelled) setPending(false);
          if (queued && !cancelled) {
            queued = false;
            const waiters = queuedWaiters;
            queuedWaiters = [];
            void load().then(
              () => waiters.forEach(({ resolve }) => resolve()),
              (reason) => waiters.forEach(({ reject }) => reject(reason)),
            );
          }
        });
      return request;
    };
    const refreshOnFocus = () => { void load().catch(() => undefined); };
    refreshRef.current = load;
    void load().catch(() => undefined);
    window.addEventListener("focus", refreshOnFocus);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", refreshOnFocus);
      refreshRef.current = () => undefined;
      queuedWaiters.forEach(({ resolve }) => resolve());
      queuedWaiters = [];
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !live) return;
    let reading = false;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      if (live === "controls") {
        if (reading) return;
        reading = true;
        const at = Date.now();
        void api
          .getLiveControls()
          .then((fresh) => {
            liveRef.current = { at, fresh };
            const now = statusRef.current;
            if (!now) return;
            setStatus((current) => (current ? withLive(current, fresh) : current));
            // The lists behind these (networks, devices, outputs) are only in the full status.
            if (fresh.wifiEnabled !== now.wifiEnabled || fresh.bluetoothEnabled !== now.bluetoothEnabled || fresh.defaultAudioId !== now.defaultAudioId) {
              void Promise.resolve(refreshRef.current()).catch(() => undefined);
            }
          })
          .catch(() => undefined)
          .finally(() => {
            reading = false;
          });
        return;
      }
      void api
        .getMediaSession()
        .then((media) => setStatus((current) => (current ? { ...current, media } : current)))
        .catch(() => undefined);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [enabled, live]);

  const refresh = useCallback(() => refreshRef.current(), []);
  return { status, pending, error, refresh };
}
