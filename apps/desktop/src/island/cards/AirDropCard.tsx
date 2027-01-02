import { useEffect, useState } from "react";
import { Check, ChevronLeft, Folder, Laptop, Plus, Send, Smartphone, Tablet, X } from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { api } from "../../bridge/api";
import type { AirDevice, AirFile, AirJob, AirNearby } from "../../bridge/types";
import { addFiles, cancelSend, clearTray, followJobs, MOST_FILES, removeFile, sendTo, summary, useTray } from "../../lib/airdrop";
import { openWithPlugins } from "../../lib/plugins";
import { CARD, CardError, CardHeader, GLASS_BUTTON, ICON_BUTTON, PRIMARY_BUTTON } from "./CardChrome";

/**
 * AirDrop card. First the files: dropped on the island from anywhere, or chosen here. Send looks
 * for iPhones nearby; a tap on one sends. nekodrop, a free app, does the sending (airdrop.rs), and
 * while something about it is still to do, this is the page that says so.
 */

const GET_NEKODROP = "https://github.com/zheznanohana/nekodrop/releases";
const DEVICES_MS = 2000;
const JOBS_MS = 500;

const RING = "outline-none focus-visible:ring-2 focus-visible:ring-hi";

export function AirDropCard() {
  const tray = useTray();
  const [sending, setSending] = useState(false);
  const busy = Object.values(tray.jobs).some((job) => !job.terminal);
  // Nothing left to send, and nothing on its way.
  const nearby = sending && (tray.files.length > 0 || busy);
  return nearby ? <Nearby tray={tray} onBack={() => setSending(false)} /> : <Files tray={tray} onSend={() => setSending(true)} />;
}

const choose = () => void api.pickFiles().then(addFiles).catch(() => undefined);

function Files({ tray: { files, note }, onSend }: { tray: ReturnType<typeof useTray>; onSend: () => void }) {
  return (
    <div className={CARD}>
      <CardHeader
        logo="airdrop"
        title="AirDrop"
        subtitle={files.length ? summary(files) : "To an iPhone near you"}
        end={
          files.length ? (
            <button type="button" onClick={onSend} className={PRIMARY_BUTTON}>
              <Send size={14} /> Send
            </button>
          ) : null
        }
      />
      {note ? <CardError>{note}</CardError> : null}
      {files.length ? (
        <ScrollArea data-part="files" className="min-h-0 flex-1">
          <div role="list" aria-label="Files to send" className="grid grid-cols-5 gap-x-2.5 gap-y-3 pt-1.5 pr-1.5 pb-2">
            {files.map((file) => (
              <Tile key={file.path} file={file} />
            ))}
            {files.length < MOST_FILES ? (
              <button type="button" onClick={choose} aria-label="Add more files" title="Add more files" className={cn("grid aspect-square w-full place-items-center rounded-[18px] border-[1.5px] border-dashed border-line text-fg-3 hover:bg-hover hover:text-fg", RING)}>
                <Plus size={22} />
              </button>
            ) : null}
          </div>
        </ScrollArea>
      ) : (
        <button type="button" data-part="empty" onClick={choose} className={cn("air-empty flex w-full flex-col items-center gap-1 rounded-[24px] px-6 py-8 text-center", RING)}>
          <span className="air-pile" aria-hidden="true">
            <i />
            <i />
            <i>
              <Plus size={20} />
            </i>
          </span>
          <strong className="mt-3 text-[15px] font-semibold text-fg">Drag files onto the island</strong>
          <span className="text-[13px] leading-[18px] text-fg-3">From any window, or click to choose them</span>
        </button>
      )}
    </div>
  );
}

function Face({ file, className }: { file: AirFile; className?: string }) {
  return file.picture ? (
    <img src={file.picture} alt="" draggable={false} className={cn("object-cover", className)} />
  ) : (
    <span className={cn("grid place-items-center bg-raised text-fg-3", className)}>
      <Folder size={20} />
    </span>
  );
}

/** Kinds whose picture is what is in them; the others show an icon, which needs room around it. */
const PICTURE = /\.(png|jpe?g|gif|webp|bmp|heic|avif|tiff?|mp4|mov|mkv|webm|avi|m4v)$/i;

function Tile({ file }: { file: AirFile }) {
  const full = PICTURE.test(file.name);
  return (
    <div role="listitem" className="group relative min-w-0" title={file.name}>
      <span className="grid aspect-square w-full place-items-center overflow-hidden rounded-[18px] bg-raised">
        <Face file={file} className={full ? "size-full" : "size-[58%] object-contain"} />
      </span>
      <span className="mt-1.5 block truncate text-center text-[12px] leading-4 text-fg-2">{file.name}</span>
      <button
        type="button"
        aria-label={`Remove ${file.name}`}
        onClick={() => removeFile(file.path)}
        className={cn("absolute -right-1.5 -top-1.5 grid size-6 place-items-center rounded-full bg-fg text-surface opacity-0 shadow-md group-hover:opacity-100 focus-visible:opacity-100", RING)}
      >
        <X size={13} strokeWidth={2.6} />
      </button>
    </div>
  );
}

function Nearby({ tray: { files, jobs }, onBack }: { tray: ReturnType<typeof useTray>; onBack: () => void }) {
  const [found, setFound] = useState<AirNearby | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    let timer = 0;
    const look = async () => {
      // Searching uses the radio: not while the island is closed.
      if (!document.hidden) {
        await api.airdropDevices().then(
          (next) => {
            if (gone) return;
            setFound(next);
            setError(null);
          },
          (reason) => gone || setError(String(reason)),
        );
      }
      if (!gone) timer = window.setTimeout(look, DEVICES_MS);
    };
    void look();
    return () => {
      gone = true;
      window.clearTimeout(timer);
    };
  }, []);
  const following = Object.values(jobs).some((job) => job.id && !job.terminal);
  useEffect(() => {
    if (!following) return;
    const timer = window.setInterval(() => document.hidden || void followJobs(), JOBS_MS);
    return () => window.clearInterval(timer);
  }, [following]);

  const sent = Object.values(jobs).some((job) => job.state === "sent");
  // One that is being sent to stays, also when the search loses it for a moment.
  const [known, setKnown] = useState<AirDevice[]>([]);
  useEffect(() => {
    if (found) setKnown((before) => [...found.devices, ...before.filter((old) => jobs[old.target.id] && !found.devices.some((device) => device.target.id === old.target.id))]);
  }, [found, jobs]);

  return (
    <div className={CARD}>
      <header data-part="header" className="flex min-h-9 min-w-0 items-center gap-2">
        <button type="button" aria-label="Back to the files" onClick={onBack} className={cn(ICON_BUTTON, "-ml-1.5")}>
          <ChevronLeft size={20} />
        </button>
        <span className="air-stack" aria-hidden="true">
          {files.slice(0, 3).map((file) => (
            <Face key={file.path} file={file} className="size-8 rounded-[10px] bg-raised" />
          ))}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[16px] font-semibold leading-5 tracking-[-0.015em] text-fg">Send to</h2>
          <p className="truncate text-[12px] leading-4 text-fg-3">{files.length ? summary(files) : "On its way"}</p>
        </div>
        {sent ? (
          <button
            type="button"
            className={GLASS_BUTTON}
            onClick={() => {
              clearTray();
              onBack();
            }}
          >
            Done
          </button>
        ) : null}
      </header>
      {error ? <CardError>{error}</CardError> : null}
      {found && found.state !== "ready" ? (
        <Setup state={found.state} onError={setError} />
      ) : known.length ? (
        <ScrollArea data-part="devices" className="min-h-0 flex-1">
          <div role="list" aria-label="iPhones nearby" className="flex flex-wrap justify-center gap-x-4 gap-y-3 py-3">
            {known.map((device) => (
              <Phone key={device.target.id} device={device} job={jobs[device.target.id]} />
            ))}
          </div>
        </ScrollArea>
      ) : (
        <div role="status" className="flex flex-col items-center py-2 text-center">
          <span className="air-radar" aria-hidden="true">
            <i />
            <i />
            <i />
            <Smartphone size={26} />
          </span>
          <strong className="text-[15px] font-semibold text-fg">Looking for iPhones</strong>
        </div>
      )}
      {!found || found.state === "ready" ? (
        <p className="px-4 pb-1.5 text-center text-[12px] leading-[17px] text-fg-3">
          Not there? On the iPhone, open Control Centre, hold the Wi-Fi group, and set AirDrop to <b className="font-semibold text-fg-2">Everyone for 10 Minutes</b>. Keep its screen on.
        </p>
      ) : null}
    </div>
  );
}

const WORDS: Record<string, string> = {
  preparing: "Getting ready…",
  asking: "Waiting for a yes…",
  finishing: "Almost there…",
  sent: "Sent",
  declined: "Declined",
  cancelled: "Cancelled",
  partial: "Only part arrived",
  interrupted: "Interrupted",
  failed: "Didn't work",
};

const KINDS: Record<string, [string, typeof Smartphone]> = { phone: ["iPhone", Smartphone], tablet: ["iPad", Tablet], laptop: ["Mac", Laptop], desktop: ["Mac", Laptop] };

function Phone({ device, job }: { device: AirDevice; job?: AirJob }) {
  const [kind, Icon] = KINDS[device.kind] ?? KINDS.phone;
  const going = job && !job.terminal;
  const done = job?.state === "sent";
  const bad = job?.terminal && !done;
  const words = job ? (job.state === "sending" ? `${Math.round(job.progress * 100)}%` : (WORDS[job.state] ?? job.state)) : device.available ? kind : "Busy";
  const act = () => void (going ? cancelSend(device.target.id) : sendTo(device));
  return (
    <div role="listitem" className="w-[116px]">
      <button
        type="button"
        onClick={act}
        disabled={!going && !device.available}
        aria-label={going ? `Cancel sending to ${device.name}` : `Send to ${device.name}`}
        title={bad && job.error ? job.error : undefined}
        className={cn("air-phone group flex w-full flex-col items-center rounded-[22px] px-1.5 pt-2.5 pb-2 text-center hover:bg-hover disabled:opacity-45", RING)}
        data-state={done ? "sent" : bad ? "bad" : going ? "going" : "idle"}
      >
        <span className="air-face">
          <svg viewBox="0 0 84 84" aria-hidden="true" className={cn(going && job.state !== "sending" && "air-waiting")}>
            <circle cx="42" cy="42" r="39.500" />
            {going || done ? <circle cx="42" cy="42" r="39.500" pathLength={100} strokeDasharray={`${done ? 100 : job?.state === "sending" ? job.progress * 100 : 22} 100`} /> : null}
          </svg>
          <span>
            {done ? <Check size={30} strokeWidth={2.6} /> : going ? (
              <>
                <Icon size={28} className="group-hover:hidden" />
                <X size={26} className="hidden group-hover:block" />
              </>
            ) : <Icon size={28} />}
          </span>
        </span>
        <span className="mt-2 block w-full truncate text-[13px] font-medium leading-[17px] text-fg">{device.name}</span>
        <span className={cn("block w-full truncate text-[12px] leading-4 tabular-nums", done ? "text-ok" : bad ? "text-danger" : "text-fg-3")} aria-live="polite">
          {words}
        </span>
      </button>
      {bad && job.error ? <p className="mt-0.5 text-center text-[11px] leading-[14px] text-fg-3">{job.error}</p> : null}
    </div>
  );
}

/** What still has to happen before anything can be sent, one thing at a time. */
function Setup({ state, onError }: { state: Exclude<AirNearby["state"], "ready">; onError: (reason: string) => void }) {
  const start = (settings: boolean) => void api.airdropStart(settings).catch((reason) => onError(String(reason)));
  const [title, text, button, act] = {
    missing: [
      "One free app is missing",
      "Windows can't talk AirDrop by itself. nekodrop can: it is free and open source. It takes over your Wi-Fi card to do it, so check that yours is on its list.",
      "Get nekodrop",
      () => void openWithPlugins({ type: "open_url", url: GET_NEKODROP }),
    ] as const,
    closed: ["nekodrop is not running", "It has to be open to find iPhones. Swoop can start it in the background.", "Start it", () => start(false)] as const,
    off: ["Let nekodrop work with Swoop", "In nekodrop, open Settings, then General, and switch on Connect other apps.", "Open nekodrop", () => start(true)] as const,
    locked: ["Allow Swoop once", "In nekodrop, open Settings, then General. Under Connect other apps, switch on Swoop.", "Open nekodrop", () => start(true)] as const,
  }[state];
  return (
    <div role="status" data-part="setup" className="flex flex-col items-center gap-1.5 px-7 pt-3 pb-4 text-center">
      <strong className="text-[15px] font-semibold text-fg">{title}</strong>
      <p className="text-[13px] leading-[19px] text-fg-3">{text}</p>
      <button type="button" onClick={act} className={cn(PRIMARY_BUTTON, "mt-2.5 h-9 px-5")}>
        {button}
      </button>
    </div>
  );
}

/** Over the whole island while files are dragged on it. */
export function DropHere({ what }: { what: string }) {
  return (
    <div role="status" className="air-drop">
      <span className="air-radar" aria-hidden="true">
        <i />
        <i />
        <i />
        <Send size={24} />
      </span>
      <strong className="text-[17px] font-semibold tracking-[-0.015em] text-fg">Drop to AirDrop</strong>
      <span className="max-w-full truncate px-6 text-[13px] text-fg-3">{what}</span>
    </div>
  );
}
