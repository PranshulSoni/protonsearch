// Plugin runtime (objective 10). Each enabled plugin with a main.js runs in its own Web
// Worker: no DOM, no app access, and without the "network" permission no fetch, XHR,
// WebSocket or importScripts. A search that takes longer than SEARCH_TIMEOUT_MS is
// dropped, and a plugin that keeps failing is stopped, so a faulty plugin can't hang or
// crash a window. Results may open an http(s) link, copy text, or run one of the
// plugin's commands (its onCommand answers with text to copy, a link or a message).

import { api, isTauriRuntime } from "../bridge/api";
import type { ActionSpec, OpenOutcome, PluginInfo, SearchRequest, SearchResponse, SearchResult } from "../bridge/types";

const SEARCH_TIMEOUT_MS = 250;
const MAX_FAILURES = 3;
const MAX_RESULTS = 8;
const COMMAND_TIMEOUT_MS = 2000;
/** Prefix of the run_workflow id that marks a plugin command: plugin-run:<plugin>:<command>. */
const RUN_PREFIX = "plugin-run:";

/** Code run before the plugin's own, inside its worker. */
export function prelude(plugin: PluginInfo): string {
  const network = plugin.manifest.permissions.includes("network");
  return `"use strict";
(() => {
  // Workers share their window's origin. Keep app storage and child workers out of the plugin API.
  const blocked = ["indexedDB", "caches", "navigator", "BroadcastChannel", "Worker", "SharedWorker"];
  if (!${network}) blocked.push("fetch", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts", "WebTransport");
  for (let o = self; o; o = Object.getPrototypeOf(o)) {
    for (const key of blocked) {
      if (Object.prototype.hasOwnProperty.call(o, key) && !Reflect.deleteProperty(o, key)) {
        throw new Error("The plugin runtime could not restrict " + key);
      }
    }
  }
  let search = null;
  let command = null;
  // 'protonsearch' is this object's old name: plugins already published in the store still use it.
  self.swoop = self.protonsearch = Object.freeze({
    config: Object.freeze(${JSON.stringify(plugin.config)}),
    onSearch(fn) { search = fn; },
    onCommand(fn) { command = fn; },
  });
  self.onmessage = async (event) => {
    const { id, query, run } = event.data;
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

interface Running {
  plugin: PluginInfo;
  worker: Worker;
  failures: number;
  seq: number;
  pending: Map<number, (reply: { results?: unknown[]; answer?: unknown } | null) => void>;
}

let running: Running[] = [];
let loading: Promise<void> | null = null;
let loadGeneration = 0;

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

function stop(entry: Running) {
  entry.worker.terminate();
  entry.pending.forEach((resolve) => resolve(null));
  running = running.filter((r) => r !== entry);
}

async function start(plugin: PluginInfo, generation: number): Promise<void> {
  if (!plugin.manifest.main) return;
  const code = await api.pluginSource(plugin.manifest.id, plugin.manifest.main);
  if (generation !== loadGeneration) return;
  const url = URL.createObjectURL(new Blob([prelude(plugin), "\n", code], { type: "text/javascript" }));
  const worker = new Worker(url);
  URL.revokeObjectURL(url);
  const entry: Running = { plugin, worker, failures: 0, seq: 0, pending: new Map() };
  worker.onmessage = (event: MessageEvent<{ id: number; results?: unknown[]; answer?: unknown; error?: string }>) => {
    const resolve = entry.pending.get(event.data.id);
    entry.pending.delete(event.data.id);
    if (event.data.error !== undefined) entry.failures += 1;
    resolve?.(event.data.error !== undefined ? null : event.data);
    if (entry.failures >= MAX_FAILURES) stop(entry);
  };
  // A script error (syntax, top-level throw) stops the plugin; the window carries on.
  worker.onerror = (event) => {
    event.preventDefault();
    stop(entry);
  };
  running.push(entry);
}

/** (Re)starts every enabled, runnable plugin that has a main.js. */
export function loadPlugins(): Promise<void> {
  const generation = ++loadGeneration;
  running.forEach(stop);
  loading = api
    .pluginsList()
    .then((list) =>
      Promise.all(
        list.filter((p) => p.enabled && p.runnable && p.manifest.main).map((p) => start(p, generation).catch(() => undefined)),
      ),
    )
    .then(() => undefined)
    .catch(() => undefined);
  return loading;
}

function ask(entry: Running, query: string): Promise<SearchResult[]> {
  return new Promise((resolve) => {
    const id = ++entry.seq;
    const timer = window.setTimeout(() => {
      entry.pending.delete(id);
      entry.failures += 1;
      if (entry.failures >= MAX_FAILURES) stop(entry);
      resolve([]);
    }, SEARCH_TIMEOUT_MS);
    entry.pending.set(id, (reply) => {
      window.clearTimeout(timer);
      resolve(reply?.results ? toResults(entry.plugin, reply.results) : []);
    });
    entry.worker.postMessage({ id, query });
  });
}

/** Results from every running plugin for a query (each limited to SEARCH_TIMEOUT_MS). */
export async function searchPlugins(query: string): Promise<SearchResult[]> {
  if (!query.trim()) return [];
  if (!loading) void loadPlugins();
  await loading;
  const lists = await Promise.all(running.map((entry) => ask(entry, query)));
  return lists.flat().sort((a, b) => b.score - a.score);
}

/** Runs a plugin command and turns its answer into an app action or a message. */
async function runCommand(pluginId: string, commandId: string): Promise<OpenOutcome> {
  if (!loading) void loadPlugins();
  await loading;
  const entry = running.find((r) => r.plugin.manifest.id === pluginId);
  if (!entry) return { ok: false, message: "That plugin isn't running." };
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

/** Opens a result: plugin commands run in their plugin, everything else goes to the app. */
export function openWithPlugins(action: ActionSpec): Promise<OpenOutcome> {
  if (action.type === "run_workflow" && action.id.startsWith(RUN_PREFIX)) {
    const rest = action.id.slice(RUN_PREFIX.length);
    const split = rest.indexOf(":");
    return runCommand(rest.slice(0, split), rest.slice(split + 1));
  }
  return api.openResult(action);
}

/** For P.AI: results from plugins with the "pai" permission, as text lines. */
export async function pluginContextForPai(prompt: string): Promise<string> {
  if (!loading) void loadPlugins();
  await loading;
  const allowed = running.filter((entry) => entry.plugin.manifest.permissions.includes("pai"));
  const lists = await Promise.all(allowed.map((entry) => ask(entry, prompt)));
  return lists
    .flat()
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
  void import("@tauri-apps/api/event").then(({ listen }) => listen("plugins:changed", () => void loadPlugins()));
}
