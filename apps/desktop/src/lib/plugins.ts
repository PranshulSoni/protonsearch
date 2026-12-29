// Plugin runtime (objective 10). A plugin's main.js runs in its own Web Worker, from the
// first time its card or a search needs it until it has been idle for a while, so
// hundreds of plugins cost nothing until they are used. In there: no DOM, no app access and no direct network. What it may ask the app for
// (swoop.fetch with a network permission, swoop.storage) is answered by pluginHost. A search that takes longer than SEARCH_TIMEOUT_MS is
// dropped, and a plugin that keeps failing is stopped, so a faulty plugin can't hang or
// crash a window. Results may open an http(s) link, copy text, or run one of the
// plugin's commands (its onCommand answers with text to copy, a link or a message).

import { api, isTauriRuntime } from "../bridge/api";
import type { ActionSpec, OpenOutcome, PluginInfo, SearchRequest, SearchResponse, SearchResult } from "../bridge/types";

const SEARCH_TIMEOUT_MS = 250;
const MAX_FAILURES = 3;
const MAX_RESULTS = 8;
const COMMAND_TIMEOUT_MS = 2000;
const CALL_TIMEOUT_MS = 15_000;
const IDLE_MS = 5 * 60_000;
const MAX_STORAGE_CHARS = 500_000;
/** Prefix of the run_workflow id that marks a plugin command: plugin-run:<plugin>:<command>. */
const RUN_PREFIX = "plugin-run:";

/** Code run before the plugin's own, inside its worker. */
export function prelude(plugin: PluginInfo): string {
  const network = plugin.manifest.permissions.some((p) => p === "network" || p === "local-network");
  return `"use strict";
(() => {
  // Workers share their window's origin. Keep app storage and child workers out of the plugin API.
  const blocked = ["indexedDB", "caches", "navigator", "BroadcastChannel", "Worker", "SharedWorker",
    "fetch", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts", "WebTransport"];
  for (let o = self; o; o = Object.getPrototypeOf(o)) {
    for (const key of blocked) {
      if (Object.prototype.hasOwnProperty.call(o, key) && !Reflect.deleteProperty(o, key)) {
        throw new Error("The plugin runtime could not restrict " + key);
      }
    }
  }
  let search = null;
  let command = null;
  let call = null;
  const waiting = new Map();
  let seq = 0;
  const ask = (op, args) => new Promise((resolve, reject) => {
    waiting.set(++seq, { resolve, reject });
    self.postMessage({ host: seq, op, args });
  });
  if (${network}) {
    self.fetch = async (url, options = {}) => {
      const headers = Object.fromEntries(new Headers(options.headers).entries());
      const answer = await ask("fetch", { url: String(url), method: options.method, headers, body: options.body == null ? undefined : String(options.body) });
      const bytes = Uint8Array.from(atob(answer.body), (c) => c.charCodeAt(0));
      return new Response([204, 205, 304].includes(answer.status) ? null : bytes, { status: answer.status, headers: answer.headers });
    };
  }
  // 'protonsearch' is this object's old name: plugins already published in the store still use it.
  self.swoop = self.protonsearch = Object.freeze({
    config: Object.freeze(${JSON.stringify(plugin.config)}),
    onSearch(fn) { search = fn; },
    onCommand(fn) { command = fn; },
    onCall(fn) { call = fn; },
    storage: Object.freeze({ get: (key) => ask("storage.get", { key }), set: (key, value) => ask("storage.set", { key, value }) }),
  });
  self.onmessage = async (event) => {
    const { id, query, run, host } = event.data;
    if (host !== undefined) {
      const entry = waiting.get(host);
      waiting.delete(host);
      if (event.data.error !== undefined) entry?.reject(new Error(event.data.error));
      else entry?.resolve(event.data.value);
      return;
    }
    if (event.data.call !== undefined) {
      // A card's question. Its errors go back to the card; they don't count against the plugin.
      try {
        if (!call) throw new Error("main.js has no swoop.onCall.");
        self.postMessage({ id, value: await call(event.data.call, event.data.args) });
      } catch (error) {
        self.postMessage({ id, callError: String((error && error.message) || error) });
      }
      return;
    }
    try {
      if (run !== undefined) {
        const answer = command ? await command(String(run)) : null;
        self.postMessage({ id, answer: answer && typeof answer === "object" ? answer : null });
        return;
      }
      const results = search ? await search(String(query)) : [];
      self.postMessage({ id, results: Array.isArray(results) ? results.slice(0, ${MAX_RESULTS}) : [] });
    } catch (error) {
      self.postMessage({ id, error: String((error && error.message) || error) });
    }
  };
})();
`;
}

interface Reply {
  results?: unknown[];
  answer?: unknown;
  value?: unknown;
  callError?: string;
}

interface Running {
  plugin: PluginInfo;
  worker: Worker;
  failures: number;
  seq: number;
  pending: Map<number, (reply: Reply | null) => void>;
  usedAt: number;
}

/** Enabled, runnable plugins with a main.js. Read once, until plugins change. */
let known: Promise<PluginInfo[]> | null = null;
const workers = new Map<string, Promise<Running | null>>();
/** Stopped for failing: not started again until plugins change. */
const broken = new Set<string>();
let generation = 0;
let idleTimer = 0;

/** Turns what a plugin returned into launcher results; anything malformed is dropped. */
export function toResults(plugin: PluginInfo, raw: unknown[]): SearchResult[] {
  const out: SearchResult[] = [];
  raw.forEach((item, index) => {
    if (!item || typeof item !== "object") return;
    const r = item as Record<string, unknown>;
    const title = typeof r.title === "string" ? r.title.slice(0, 200) : "";
    if (!title) return;
    let action: SearchResult["action"] | null = null;
    if (typeof r.url === "string" && /^https?:\/\//i.test(r.url) && r.url.length <= 4000) action = { type: "open_url", url: r.url };
    else if (typeof r.copy === "string" && r.copy.length <= 10000) action = { type: "copy_text", text: r.copy };
    else if (typeof r.run === "string" && /^[\w.-]{1,100}$/.test(r.run))
      action = { type: "run_workflow", id: `${RUN_PREFIX}${plugin.manifest.id}:${r.run}` };
    if (!action) return;
    out.push({
      id: `plugin:${plugin.manifest.id}:${index}`,
      kind: "action",
      title,
      subtitle: typeof r.subtitle === "string" ? r.subtitle.slice(0, 300) : plugin.manifest.name,
      icon: { type: "kind", kind: "command" },
      score: typeof r.score === "number" ? r.score : 50,
      meta: { label: plugin.manifest.name, sourceLabel: plugin.manifest.name },
      action,
    });
  });
  return out;
}

function stop(entry: Running, failed = false) {
  const { id } = entry.plugin.manifest;
  entry.worker.terminate();
  entry.pending.forEach((resolve) => resolve(null));
  entry.pending.clear();
  // A newer worker may have taken its place.
  void workers.get(id)?.then((current) => {
    if (current === entry) workers.delete(id);
  });
  if (failed) broken.add(id);
}

async function stopIdle() {
  for (const entry of await Promise.all(workers.values())) {
    if (entry && !entry.pending.size && Date.now() - entry.usedAt > IDLE_MS) stop(entry);
  }
}

/** Notes an error in main.js for the agent that fixes it. */
const report = (plugin: PluginInfo, message: string) => void api.pluginLogError(plugin.manifest.id, `main.js: ${message}`).catch(() => undefined);

async function start(plugin: PluginInfo): Promise<Running | null> {
  const started = generation;
  const code = await api.pluginSource(plugin.manifest.id, plugin.manifest.main!);
  if (started !== generation) return null;
  const before = prelude(plugin) + "\n";
  const preludeLines = before.split("\n").length - 1;
  const url = URL.createObjectURL(new Blob([before, code], { type: "text/javascript" }));
  const worker = new Worker(url);
  URL.revokeObjectURL(url);
  const entry: Running = { plugin, worker, failures: 0, seq: 0, pending: new Map(), usedAt: Date.now() };
  worker.onmessage = (event: MessageEvent<Reply & { id: number; error?: string; host?: number; op?: string; args?: Record<string, unknown> }>) => {
    const { host, op, args } = event.data;
    if (host !== undefined) {
      // A worker can't ask for what only a card may do (open, copy): those need the user's click.
      const answer = op === "fetch" || op?.startsWith("storage.") ? pluginHost(plugin, op, args ?? {}) : Promise.reject(new Error("Unknown request."));
      answer.then(
        (value) => worker.postMessage({ host, value }),
        (reason) => worker.postMessage({ host, error: reason instanceof Error ? reason.message : String(reason) }),
      );
      return;
    }
    const resolve = entry.pending.get(event.data.id);
    entry.pending.delete(event.data.id);
    if (event.data.error !== undefined) {
      entry.failures += 1;
      report(plugin, event.data.error);
    }
    resolve?.(event.data.error !== undefined ? null : event.data);
    if (entry.failures >= MAX_FAILURES) stop(entry, true);
  };
  // A script error (syntax, top-level throw) stops the plugin; the window carries on.
  worker.onerror = (event) => {
    event.preventDefault();
    report(plugin, `${event.message} (line ${event.lineno - preludeLines})`);
    stop(entry, true);
  };
  idleTimer ||= window.setInterval(() => void stopIdle(), 60_000);
  return entry;
}

const plugins = () =>
  (known ??= api.pluginsList().then(
    (list) => list.filter((p) => p.enabled && p.runnable && p.manifest.main),
    () => [],
  ));

/** The plugin's worker, started if it isn't running. */
function workerOf(plugin: PluginInfo): Promise<Running | null> {
  const { id } = plugin.manifest;
  if (broken.has(id)) return Promise.resolve(null);
  let entry = workers.get(id);
  if (!entry) {
    entry = start(plugin).catch(() => null);
    workers.set(id, entry);
  }
  return entry;
}

async function workerFor(pluginId: string): Promise<Running | null> {
  const plugin = (await plugins()).find((p) => p.manifest.id === pluginId);
  return plugin ? workerOf(plugin) : null;
}

/** Plugins changed: whatever is needed next starts from the new code. */
export function forgetPlugins(): void {
  generation += 1;
  known = null;
  broken.clear();
  for (const entry of workers.values()) void entry.then((running) => running && stop(running));
  workers.clear();
}

/** What the plugins that answer searches (and pass `wanted`) say about a text. */
async function askAll(query: string, wanted: (plugin: PluginInfo) => boolean = () => true): Promise<SearchResult[]> {
  const asked = (await plugins()).filter((p) => p.searches !== false && wanted(p));
  const lists = await Promise.all(asked.map(async (p) => {
    const entry = await workerOf(p);
    return entry ? ask(entry, query) : [];
  }));
  return lists.flat();
}

function ask(entry: Running, query: string): Promise<SearchResult[]> {
  entry.usedAt = Date.now();
  return new Promise((resolve) => {
    const id = ++entry.seq;
    const timer = window.setTimeout(() => {
      entry.pending.delete(id);
      entry.failures += 1;
      if (entry.failures >= MAX_FAILURES) stop(entry, true);
      resolve([]);
    }, SEARCH_TIMEOUT_MS);
    entry.pending.set(id, (reply) => {
      window.clearTimeout(timer);
      resolve(reply?.results ? toResults(entry.plugin, reply.results) : []);
    });
    entry.worker.postMessage({ id, query });
  });
}

/** Results from every plugin that answers searches (each limited to SEARCH_TIMEOUT_MS). */
export async function searchPlugins(query: string): Promise<SearchResult[]> {
  if (!query.trim()) return [];
  return (await askAll(query)).sort((a, b) => b.score - a.score);
}

/** Runs a plugin command and turns its answer into an app action or a message. */
async function runCommand(pluginId: string, commandId: string): Promise<OpenOutcome> {
  const entry = await workerFor(pluginId);
  if (!entry) return { ok: false, message: "That plugin isn't running." };
  entry.usedAt = Date.now();
  const answer = await new Promise<Record<string, unknown> | null>((resolve) => {
    const id = ++entry.seq;
    const timer = window.setTimeout(() => {
      entry.pending.delete(id);
      resolve(null);
    }, COMMAND_TIMEOUT_MS);
    entry.pending.set(id, (reply) => {
      window.clearTimeout(timer);
      resolve(reply?.answer && typeof reply.answer === "object" ? (reply.answer as Record<string, unknown>) : null);
    });
    entry.worker.postMessage({ id, run: commandId });
  });
  if (!answer) return { ok: false, message: `${entry.plugin.manifest.name} didn't answer.` };
  const message = typeof answer.message === "string" ? answer.message.slice(0, 300) : "";
  if (typeof answer.copy === "string" && answer.copy.length <= 10000) {
    const outcome = await api.openResult({ type: "copy_text", text: answer.copy });
    return outcome.ok && message ? { ok: true, message } : outcome;
  }
  if (typeof answer.url === "string" && /^https?:\/\//i.test(answer.url) && answer.url.length <= 4000) {
    return api.openResult({ type: "open_url", url: answer.url });
  }
  return message ? { ok: true, message } : { ok: false, message: `${entry.plugin.manifest.name} had nothing to do.` };
}

const storageKey = (id: string) => `swoop.plugin.${id}`;

/** Deletes what a removed plugin saved. */
export const clearPluginStorage = (id: string) => localStorage.removeItem(storageKey(id));

/** Answers what a plugin asks the app for: its worker (fetch, storage) or its card. */
export async function pluginHost(plugin: PluginInfo, op: string, args: Record<string, unknown>): Promise<unknown> {
  const { id, permissions } = plugin.manifest;
  // The user must have just clicked or typed, so a card can't open pages or replace the clipboard by itself.
  const clicked = () => {
    if (navigator.userActivation?.isActive === false) throw new Error("This only works right after a click.");
  };
  switch (op) {
    case "fetch":
      return api.pluginFetch(id, args);
    case "storage.get":
    case "storage.set": {
      const saved = JSON.parse(localStorage.getItem(storageKey(id)) ?? "{}") as Record<string, unknown>;
      const key = String(args.key);
      if (op === "storage.get") return Object.prototype.hasOwnProperty.call(saved, key) ? saved[key] : undefined;
      const text = JSON.stringify({ ...saved, [key]: args.value });
      if (text.length > MAX_STORAGE_CHARS) throw new Error("This plugin's saved data is full.");
      localStorage.setItem(storageKey(id), text);
      return undefined;
    }
    case "call":
      return plugin.manifest.run?.length ? api.pluginProgramCall(id, String(args.name), args.args) : callPlugin(id, String(args.name), args.args);
    case "open": {
      clicked();
      if (!/^https?:\/\//i.test(String(args.url))) throw new Error("Only http and https links can be opened.");
      return void (await api.openResult({ type: "open_url", url: String(args.url) }));
    }
    case "copy":
      clicked();
      if (!permissions.includes("clipboard")) throw new Error('This plugin has no "clipboard" permission.');
      return void (await api.openResult({ type: "copy_text", text: String(args.text).slice(0, 10_000) }));
    default:
      throw new Error("Unknown request.");
  }
}

/** A card's swoop.call, answered by its main.js. */
async function callPlugin(pluginId: string, name: string, args: unknown): Promise<unknown> {
  const entry = await workerFor(pluginId);
  if (!entry) throw new Error("This plugin's main.js isn't running.");
  entry.usedAt = Date.now();
  const reply = await new Promise<Reply | null>((resolve) => {
    const id = ++entry.seq;
    const timer = window.setTimeout(() => {
      entry.pending.delete(id);
      resolve({ callError: "This is taking too long." });
    }, CALL_TIMEOUT_MS);
    entry.pending.set(id, (answer) => {
      window.clearTimeout(timer);
      resolve(answer);
    });
    entry.worker.postMessage({ id, call: name, args });
  });
  if (!reply || reply.callError !== undefined) throw new Error(reply?.callError ?? "This plugin stopped.");
  return reply.value;
}

/** Opens a result: plugin commands run in their plugin, everything else goes to the app. */
export function openWithPlugins(action: ActionSpec): Promise<OpenOutcome> {
  if (action.type === "run_workflow" && action.id.startsWith(RUN_PREFIX)) {
    const rest = action.id.slice(RUN_PREFIX.length);
    const split = rest.indexOf(":");
    return runCommand(rest.slice(0, split), rest.slice(split + 1));
  }
  return api.openResult(action);
}

/** For Swoop's agent: results from plugins with the "pai" permission, as text lines. */
export async function pluginContextForPai(prompt: string): Promise<string> {
  return (await askAll(prompt, (plugin) => plugin.manifest.permissions.includes("pai")))
    .map((r) => {
      const run = r.action.type === "run_workflow" && r.action.id.startsWith(RUN_PREFIX) ? ` (plugin command id: ${r.action.id})` : "";
      return `- ${r.meta?.label ?? "Plugin"}: ${r.title}${r.subtitle ? ` · ${r.subtitle}` : ""}${run}`;
    })
    .join("\n")
    .slice(0, 2000);
}

/** The engine's search with plugin results on top (all-scope searches only). */
export async function searchWithPlugins(req: SearchRequest): Promise<SearchResponse> {
  const [response, extra] = await Promise.all([
    api.search(req),
    req.scope === "all" || req.scope === undefined ? searchPlugins(req.query) : Promise.resolve([]),
  ]);
  return extra.length ? { ...response, results: [...extra, ...response.results], total: response.total + extra.length } : response;
}

// Installing, removing or changing a plugin anywhere reloads it here.
if (isTauriRuntime()) {
  void import("@tauri-apps/api/event").then(({ listen }) => listen("plugins:changed", forgetPlugins));
}
