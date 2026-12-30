import { useEffect, useRef, useState } from "react";
import { AnimatePresence } from "motion/react";
import { Music2, Pause, Play, SkipBack, SkipForward, Speaker, Volume1, Volume2, VolumeX } from "lucide-react";
import { api } from "../../bridge/api";
import type { ControlCapability, ControlsStatus } from "../../bridge/types";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { Slider } from "../ui/Slider";
import { CARD, CardEmpty, CardError, ICON_BUTTON, PLAIN_BUTTON } from "./CardChrome";
import { CardFrame, DeviceList, DrillHeader, Pane, activeOutput } from "./controlsShared";

function formatTime(ms: number | null): string {
  if (ms == null || !Number.isFinite(ms)) return "—";
  const total = Math.max(0, Math.floor(ms / 1000));
  return Math.floor(total / 60) + ":" + String(total % 60).padStart(2, "0");
}

const TRANSPORT = cn(ICON_BUTTON, "size-11 text-fg hover:text-fg");

export function MediaCard({
  status,
  pending,
  error,
  refresh,
}: {
  status: ControlsStatus | null;
  pending: boolean;
  error: string | null;
  refresh: () => void | Promise<void>;
}) {
  const media = status?.media ?? null;
  const duration = media?.durationMs ?? null;
  const [outputsOpen, setOutputsOpen] = useState(false);
  // Play/pause shows the requested state at once; the next status read decides it again.
  const [intent, setIntent] = useState<boolean | null>(null);
  const intentId = useRef(0);
  const playing = intent ?? media?.playing === true;

  // The engine position is re-anchored only when the reported snapshot changes. A player that
  // publishes no timestamp can report the same position for a while, and the bar must keep running.
  const snapshot = media ? `${media.title}|${media.artist}|${media.playing}|${media.positionMs ?? ""}` : "";
  const [anchor, setAnchor] = useState(() => ({ key: snapshot, position: media?.positionMs ?? 0, readAt: Date.now() }));
  if (anchor.key !== snapshot) {
    setAnchor({ key: snapshot, position: media?.positionMs ?? 0, readAt: Date.now() });
  }
  const rebase = (at: number) => setAnchor({ key: snapshot, position: at, readAt: Date.now() });
  const [now, setNow] = useState(() => Date.now());
  // Seconds while the thumb is held; the seek is sent on release.
  const [scrub, setScrub] = useState<number | null>(null);
  // The level while the volume is dragged; it is sent on release.
  const [volume, setVolume] = useState<number | null>(null);
  const running = playing && duration != null;
  const position = Math.min(
    anchor.position + (running ? Math.max(0, now - anchor.readAt) : 0),
    duration ?? Infinity,
  );

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => document.hidden || setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [running]);

  if (pending && !status) {
    return (
      <CardFrame logo="media" title="Media">
        <p className="px-1 pb-2 text-[13px] text-fg-3">Checking the current session.</p>
      </CardFrame>
    );
  }
  if (!status) {
    return (
      <CardFrame logo="media" title="Media">
        <p className="px-1 pb-2 text-[13px] text-fg-2">Controls are unavailable right now.</p>
        {error ? <CardError>{error}</CardError> : null}
        <button
          type="button"
          onClick={() => void refresh()}
          className={cn(PLAIN_BUTTON, "self-start")}
        >
          Retry
        </button>
      </CardFrame>
    );
  }

  const capability: ControlCapability = status.mediaCapability;
  if (!capability.supported) {
    return (
      <CardFrame logo="media" title="Media" aside="Unavailable">
        <p className="px-1 pb-2 text-[13px] text-fg-2">{capability.reason || "Media session adapter isn't wired in this build."}</p>
      </CardFrame>
    );
  }
  if (!media) {
    return (
      <CardFrame logo="media" title="Media">
        <CardEmpty title="Nothing playing" hint="Start playback in any app to see it here." />
      </CardFrame>
    );
  }

  const outputs = status.audioOutputs;
  const current = activeOutput(outputs, status.defaultAudioId);
  // Re-reads status after every action, whatever its outcome, so the card shows what the player or
  // Windows actually did. A newer play/pause supersedes the optimistic state of an older one.
  const send = (action: Promise<void>, playingAfter?: boolean) => {
    const id = playingAfter === undefined ? -1 : ++intentId.current;
    if (playingAfter !== undefined) setIntent(playingAfter);
    void action
      .then(() => refresh(), () => refresh())
      .catch(() => undefined)
      .finally(() => {
        if (intentId.current === id) setIntent(null);
      });
  };
  const command = (action: string) => send(api.mediaCommand(action));
  const togglePlay = () => {
    rebase(position);
    send(api.mediaCommand(playing ? "pause" : "play"), !playing);
  };
  const shown = scrub == null ? position : scrub * 1000;
  const commitSeek = () => {
    if (scrub == null) return;
    const target = Math.round(scrub * 1000);
    setScrub(null);
    rebase(target);
    send(api.mediaCommand("seek", target));
  };

  const commitVolume = () => {
    if (volume == null) return;
    if (status.muted && volume > 0) void api.setMuted(false).catch(() => undefined);
    // The dragged level stays until the card has read the new one.
    void api.setVolume(volume).then(() => refresh(), () => refresh()).catch(() => undefined).finally(() => setVolume(null));
  };
  const level = volume ?? (status.muted ? 0 : (status.volumePercent ?? 0));
  const VolumeIcon = level === 0 ? VolumeX : level < 50 ? Volume1 : Volume2;

  return (
    <div className={cn(CARD, "relative isolate")}>
      <h2 className="sr-only">Media</h2>
      {/* The artwork's colours fill the card behind the player. */}
      {media.artworkDataUrl && !outputsOpen ? (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden [mask-image:linear-gradient(black_55%,transparent)]">
          <img src={media.artworkDataUrl} alt="" className="size-full scale-150 object-cover opacity-55 blur-[44px] saturate-150" />
        </div>
      ) : null}
      <AnimatePresence mode="wait" initial={false}>
        {outputsOpen ? (
          <Pane key="outputs" onEscape={() => setOutputsOpen(false)}>
            <DrillHeader title="Audio output" onBack={() => setOutputsOpen(false)} />
            <ScrollArea className="min-h-0 flex-1">
              <DeviceList
                label="Audio output"
                icon={Speaker}
                devices={outputs}
                defaultId={status.defaultAudioId}
                onSelect={(deviceId) => {
                  setOutputsOpen(false);
                  send(api.setAudioOutput(deviceId));
                }}
              />
            </ScrollArea>
          </Pane>
        ) : (
          <Pane key="player">
            <div className="flex gap-5">
              <div data-part="artwork" className="size-[156px] shrink-0 overflow-hidden rounded-[22px] bg-raised shadow-[0_12px_30px_rgba(0,0,0,0.4)]">
                {media.artworkDataUrl ? (
                  <img src={media.artworkDataUrl} alt="" className="size-full object-cover" />
                ) : (
                  <div className="grid size-full place-items-center text-fg-3">
                    <Music2 size={52} strokeWidth={1.5} aria-hidden="true" />
                  </div>
                )}
              </div>
              <div className="flex min-w-0 flex-1 flex-col justify-between">
                <div className="min-w-0">
                  <p className="truncate text-[20px] font-semibold leading-[26px] tracking-[-0.02em]" title={media.title}>{media.title}</p>
                  <p className="truncate text-[15px] leading-5 text-fg-2">{media.artist}</p>
                  {media.album ? <p data-part="album" className="truncate text-[13px] leading-[18px] text-fg-2">{media.album}</p> : null}
                </div>
                <div data-part="progress">
                  <div onPointerUp={commitSeek} onKeyUp={commitSeek}>
                    <Slider
                      label="Position"
                      value={duration == null ? 0 : Math.min(shown, duration) / 1000}
                      min={0}
                      max={(duration ?? 0) / 1000}
                      onChange={setScrub}
                      disabled={duration == null || !media.canSeek}
                    />
                  </div>
                  <div className="flex justify-between text-[12px] font-medium leading-4 tabular-nums text-fg-2">
                    <span>{formatTime(shown)}</span>
                    <span>{duration == null ? "—" : "-" + formatTime(Math.max(0, duration - shown))}</span>
                  </div>
                </div>
                <div data-part="controls" className="flex items-center justify-center gap-4">
                  <button type="button" aria-label="Previous track" title="Previous track" onClick={() => command("previous")} className={TRANSPORT}>
                    <SkipBack size={24} fill="currentColor" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={playing ? "Pause" : "Play"}
                    title={playing ? "Pause" : "Play"}
                    data-accent="fill"
                    onClick={togglePlay}
                    className={cn(TRANSPORT, "size-12 bg-fg text-surface hover:bg-fg hover:text-surface")}
                  >
                    {playing ? (
                      <Pause size={24} strokeWidth={1} fill="currentColor" aria-hidden="true" />
                    ) : (
                      <Play size={24} strokeWidth={1.5} fill="currentColor" className="ml-0.5" aria-hidden="true" />
                    )}
                  </button>
                  <button type="button" aria-label="Next track" title="Next track" onClick={() => command("next")} className={TRANSPORT}>
                    <SkipForward size={24} fill="currentColor" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div data-part="volume" className="flex min-w-0 flex-1 items-center gap-1" onPointerUp={commitVolume} onKeyUp={commitVolume}>
                <button
                  type="button"
                  aria-label={status.muted ? "Unmute" : "Mute"}
                  title={status.muted ? "Unmute" : "Mute"}
                  disabled={status.muted == null}
                  onClick={() => send(api.setMuted(!status.muted))}
                  className={cn(ICON_BUTTON, "text-fg-2")}
                >
                  <VolumeIcon size={18} aria-hidden="true" />
                </button>
                <Slider label="Volume" value={level} onChange={setVolume} disabled={status.volumePercent == null} className="min-w-0 flex-1" />
              </div>
              <button
                type="button"
                data-part="output"
                title="Audio output"
                disabled={outputs.length === 0}
                onClick={() => setOutputsOpen(true)}
                className={cn(PLAIN_BUTTON, "max-w-[46%] min-w-0 shrink bg-fg/10 px-3 text-[12px] hover:bg-fg/20")}
              >
                <Speaker size={14} aria-hidden="true" className="shrink-0" />
                <span className="truncate">{current?.name ?? "No output"}</span>
              </button>
            </div>
          </Pane>
        )}
      </AnimatePresence>
    </div>
  );
}
