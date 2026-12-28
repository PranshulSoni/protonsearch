import { useEffect, useRef, useState } from "react";
import { AnimatePresence } from "motion/react";
import { Music2, Pause, Play, SkipBack, SkipForward, Speaker } from "lucide-react";
import { api } from "../../bridge/api";
import type { ControlCapability, ControlsStatus } from "../../bridge/types";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { Slider } from "../ui/Slider";
import { CARD, CardEmpty, CardError, ICON_BUTTON, PLAIN_BUTTON } from "./CardChrome";
import { AudioOutputList, CardFrame, DrillHeader, Pane, activeOutput } from "./controlsShared";

function formatTime(ms: number | null): string {
  if (ms == null || !Number.isFinite(ms)) return "—";
  const total = Math.max(0, Math.floor(ms / 1000));
  return Math.floor(total / 60) + ":" + String(total % 60).padStart(2, "0");
}

function Artwork({ src }: { src: string | null }) {
  return (
    <div className="size-[88px] shrink-0 overflow-hidden rounded-[18px] bg-raised shadow-[0_10px_28px_rgba(0,0,0,0.35)]">
      {src ? (
        <img src={src} alt="" className="size-full object-cover" />
      ) : (
        <div className="grid size-full place-items-center text-fg-3">
          <Music2 size={32} aria-hidden="true" />
        </div>
      )}
    </div>
  );
}

const TRANSPORT = cn(ICON_BUTTON, "size-12 text-fg hover:text-fg");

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
  const running = playing && duration != null;
  const position = Math.min(
    anchor.position + (running ? Math.max(0, now - anchor.readAt) : 0),
    duration ?? Infinity,
  );

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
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

  return (
    // The artwork is the card's icon here, and its colours glow behind the player.
    <div className={cn(CARD, "relative isolate")}>
      <h2 className="sr-only">Media</h2>
      {media.artworkDataUrl && !outputsOpen ? (
        <img
          src={media.artworkDataUrl}
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute -z-10 -top-10 -left-10 h-64 w-3/4 opacity-45 blur-3xl saturate-150 [mask-image:radial-gradient(closest-side,black,transparent)]"
        />
      ) : null}
      <AnimatePresence mode="wait" initial={false}>
        {outputsOpen ? (
          <Pane key="outputs" onEscape={() => setOutputsOpen(false)}>
            <DrillHeader title="Audio output" onBack={() => setOutputsOpen(false)} />
            <ScrollArea className="min-h-0 flex-1">
              <AudioOutputList
                outputs={outputs}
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
            <div className="flex items-center gap-4 pt-1">
              <Artwork src={media.artworkDataUrl} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[19px] font-semibold leading-6 tracking-[-0.02em]">{media.title}</p>
                <p className="truncate text-[15px] leading-5 text-fg-2">{media.artist}</p>
                {media.album ? <p className="truncate text-[13px] leading-[18px] text-fg-3">{media.album}</p> : null}
              </div>
              <span aria-hidden="true" className={cn("media-bars", !playing && "media-bars--paused")}>
                <i />
                <i />
                <i />
                <i />
              </span>
            </div>
            <div className="flex flex-col gap-1 pt-1">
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
              <div className="flex justify-between text-[12px] font-medium tabular-nums text-fg-3">
                <span>{formatTime(shown)}</span>
                <span>{duration == null ? "—" : "-" + formatTime(Math.max(0, duration - shown))}</span>
              </div>
            </div>
            {/* The output button sits at the end of the controls, so the play button stays centred. */}
            <div className="grid grid-cols-[1fr_auto_1fr] items-center">
              <span />
              <div className="flex items-center gap-5">
                <button type="button" aria-label="Previous track" title="Previous track" onClick={() => command("previous")} className={TRANSPORT}>
                  <SkipBack size={25} fill="currentColor" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={playing ? "Pause" : "Play"}
                  title={playing ? "Pause" : "Play"}
                  onClick={togglePlay}
                  className={cn(TRANSPORT, "size-14")}
                >
                  {playing ? (
                    <Pause size={36} strokeWidth={1} fill="currentColor" aria-hidden="true" />
                  ) : (
                    <Play size={36} strokeWidth={1.5} fill="currentColor" className="ml-1" aria-hidden="true" />
                  )}
                </button>
                <button type="button" aria-label="Next track" title="Next track" onClick={() => command("next")} className={TRANSPORT}>
                  <SkipForward size={25} fill="currentColor" aria-hidden="true" />
                </button>
              </div>
              <button
                type="button"
                title="Audio output"
                disabled={outputs.length === 0}
                onClick={() => setOutputsOpen(true)}
                className={cn(PLAIN_BUTTON, "max-w-full min-w-0 shrink justify-self-end px-3 text-[12px] text-fg-2")}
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
