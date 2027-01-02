import { useSyncExternalStore } from "react";
import { api } from "../bridge/api";
import type { AirDevice, AirFile, AirJob } from "../bridge/types";

/**
 * The files waiting in the AirDrop card and what was sent, kept outside the card: the island
 * closes between picking up one file and dropping the next.
 */

/** nekodrop takes this many at a time. */
export const MOST_FILES = 16;

interface Tray {
  files: AirFile[];
  /** By device (target.id): the transfer to it, or why it could not start. */
  jobs: Record<string, AirJob>;
  /** Why the last thing added is not there. */
  note: string | null;
}

let tray: Tray = { files: [], jobs: {}, note: null };
const listeners = new Set<() => void>();
function change(next: Partial<Tray>) {
  tray = { ...tray, ...next };
  listeners.forEach((listener) => listener());
}

export const useTray = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => tray,
  );

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export async function addFiles(paths: string[]): Promise<void> {
  const found = await api.airdropFiles(paths.filter((path) => !tray.files.some((file) => same(file.path, path))));
  const files = [...tray.files];
  let note: string | null = null;
  for (const file of found) {
    if (files.length === MOST_FILES) {
      note = `${MOST_FILES} at a time is the most.`;
      break;
    }
    // The phone would get two files with one name.
    if (files.some((other) => same(other.name, file.name))) note = `There is already a ${file.name} here.`;
    else files.push(file);
  }
  // Something new to send: what went before is over.
  change({ files, note, jobs: files.length > tray.files.length ? running() : tray.jobs });
}

const running = () => Object.fromEntries(Object.entries(tray.jobs).filter(([, job]) => !job.terminal));

export const removeFile = (path: string) => change({ files: tray.files.filter((file) => file.path !== path), note: null, jobs: running() });

export const clearTray = () => change({ files: [], note: null, jobs: running() });

const setJob = (device: string, job: AirJob) => change({ jobs: { ...tray.jobs, [device]: job } });
const failed = (reason: unknown): AirJob => ({ id: "", state: "failed", progress: 0, terminal: true, error: String(reason) });

export async function sendTo(device: AirDevice): Promise<void> {
  const to = device.target.id;
  const job = tray.jobs[to];
  if ((job && !job.terminal) || !tray.files.length) return;
  setJob(to, { id: "", state: "preparing", progress: 0, terminal: false });
  setJob(to, await api.airdropSend(device.target, tray.files.map((file) => file.path)).catch(failed));
}

export async function cancelSend(device: string): Promise<void> {
  const job = tray.jobs[device];
  if (job?.id && !job.terminal) await api.airdropCancel(job.id).catch((reason) => setJob(device, failed(reason)));
}

/** Asks how everything still on its way is going. */
export async function followJobs(): Promise<void> {
  await Promise.all(
    Object.entries(tray.jobs)
      .filter(([, job]) => job.id && !job.terminal)
      .map(async ([device, job]) => {
        const now = await api.airdropTransfer(job.id).catch(failed);
        // Sent again meanwhile: this answer is about the one before.
        if (tray.jobs[device]?.id === job.id) setJob(device, now);
      }),
  );
}

export const sizeOf = (bytes: number) => {
  const units = ["B", "KB", "MB", "GB"];
  let at = 0;
  while (bytes >= 1000 && at < units.length - 1) {
    bytes /= 1024;
    at += 1;
  }
  return `${bytes < 10 && at > 1 ? bytes.toFixed(1) : Math.round(bytes)} ${units[at]}`;
};

/** "3 items · 24 MB" */
export function summary(files: AirFile[]): string {
  const bytes = files.reduce((sum, file) => sum + (file.size ?? 0), 0);
  return `${files.length} ${files.length === 1 ? "item" : "items"}${bytes ? " · " + sizeOf(bytes) : ""}`;
}
