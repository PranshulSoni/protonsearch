import { describe, expect, it, vi } from "vitest";
import { api } from "../bridge/api";
import type { PluginInfo } from "../bridge/types";
import { loadPlugins, pluginHost, prelude, toResults } from "./plugins";
import unitConverter from "../../src-tauri/plugins/unit-converter/main.js?raw";
import googleSearch from "../../src-tauri/plugins/google-search/main.js?raw";
import googleLens from "../../src-tauri/plugins/google-lens/main.js?raw";

const plugin = (id: string, permissions: string[] = [], config: Record<string, unknown> = {}): PluginInfo => ({
  manifest: { id, name: id, version: "1.0.0", description: "", author: "", apiVersion: 1, permissions, main: "main.js", config: [], dependencies: {} },
  builtin: true,
  enabled: true,
  runnable: true,
  issues: [],
  config,
});

/** Runs a plugin's main.js with a stand-in swoop object and returns its search function. */
function load(code: string, config: Record<string, unknown> = {}) {
  let search: (q: string) => unknown[] = () => [];
  new Function("swoop", code)({ config, onSearch: (fn: typeof search) => (search = fn) });
  return search;
}

describe("plugin runtime", () => {
  it("removes network access unless the plugin has the permission", () => {
    const proto = { fetch() {}, importScripts() {} };
    const self = Object.create(proto) as Record<string, unknown>;
    self.XMLHttpRequest = function XHR() {};
    new Function("self", prelude(plugin("offline")))(self);
    expect(self.fetch).toBeUndefined();
    expect(self.importScripts).toBeUndefined();
    expect(self.XMLHttpRequest).toBeUndefined();

    const online = Object.create({ fetch() {}, indexedDB: {}, navigator: {}, Worker() {} }) as Record<string, unknown>;
    new Function("self", prelude(plugin("online", ["network"])))(online);
    expect(typeof online.fetch).toBe("function");
    expect(online.indexedDB).toBeUndefined();
    expect(online.navigator).toBeUndefined();
    expect(online.Worker).toBeUndefined();
  });

  it("does not start stale plugin code after a newer load", async () => {
    const installed = plugin("store-plugin");
    let finishOld!: (source: string) => void;
    const stale = new Promise<string>((resolve) => { finishOld = resolve; });
    const source = vi.spyOn(api, "pluginSource").mockReturnValueOnce(stale).mockResolvedValueOnce("// new");
    const list = vi.spyOn(api, "pluginsList").mockResolvedValue([installed]);
    const started: string[] = [];
    vi.stubGlobal("URL", { createObjectURL: () => "blob:plugin", revokeObjectURL: () => undefined });
    vi.stubGlobal("Worker", class {
      constructor(url: string) { started.push(url); }
      terminate() {}
    });
    try {
      const first = loadPlugins();
      await Promise.resolve();
      expect(source).toHaveBeenCalledTimes(1);
      await loadPlugins();
      finishOld("// old");
      await first;
      expect(started).toEqual(["blob:plugin"]);
    } finally {
      list.mockResolvedValue([]);
      await loadPlugins();
      source.mockRestore();
      list.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("runs plugin commands through onCommand inside the worker", async () => {
    const posted: unknown[] = [];
    const self = Object.create({}) as Record<string, unknown>;
    self.postMessage = (message: unknown) => posted.push(message);
    const code = "swoop.onCommand((id) => ({ copy: 'ran ' + id, message: 'Done' }));";
    new Function("self", prelude(plugin("cmd")))(self);
    new Function("swoop", code)(self.swoop);
    await (self.onmessage as (e: { data: unknown }) => Promise<void>)({ data: { id: 7, run: "hello" } });
    expect(posted).toEqual([{ id: 7, answer: { copy: "ran hello", message: "Done" } }]);
  });

  it("lets a card ask main.js, which can fetch and save through the app", async () => {
    const posted: Record<string, unknown>[] = [];
    const self = Object.create({}) as Record<string, unknown>;
    self.postMessage = (message: Record<string, unknown>) => posted.push(message);
    new Function("self", prelude(plugin("rates", ["network"])))(self);
    const send = (data: unknown) => (self.onmessage as (e: { data: unknown }) => Promise<void>)({ data });
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
    new Function("swoop", "fetch", "swoop.onCall(async (name, args) => { if (name === 'bad') throw new Error('Nope'); return (await (await fetch(args.url)).json()).rate; });")(self.swoop, self.fetch);
    const call = send({ id: 1, call: "rate", args: { url: "https://a.b/" } });
    await tick();
    expect(posted[0]).toMatchObject({ op: "fetch", args: { url: "https://a.b/" } });
    await send({ host: posted[0].host, value: { status: 200, headers: {}, body: btoa('{"rate":1.5}') } });
    await call;
    expect(posted[1]).toEqual({ id: 1, value: 1.5 });
    await send({ id: 2, call: "bad" });
    expect(posted[2]).toEqual({ id: 2, callError: "Nope" });

    // Saved data is per plugin, and copying needs the permission.
    await pluginHost(plugin("one"), "storage.set", { key: "city", value: { name: "Pune" } });
    expect(await pluginHost(plugin("one"), "storage.get", { key: "city" })).toEqual({ name: "Pune" });
    expect(await pluginHost(plugin("two"), "storage.get", { key: "city" })).toBeUndefined();
    await expect(pluginHost(plugin("one"), "copy", { text: "x" })).rejects.toThrow("clipboard");
    await expect(pluginHost(plugin("one"), "open", { url: "file:///C:/" })).rejects.toThrow("http");
  });

  it("turns run results into plugin commands and rejects odd command ids", () => {
    const results = toResults(plugin("p"), [
      { title: "Run it", run: "go-1" },
      { title: "Bad id", run: "../../x y" },
    ]);
    expect(results.map((r) => r.action)).toEqual([{ type: "run_workflow", id: "plugin-run:p:go-1" }]);
  });

  it("keeps only safe actions from plugin results", () => {
    const results = toResults(plugin("p"), [
      { title: "Docs", url: "https://example.com" },
      { title: "Bad", url: "javascript:alert(1)" },
      { title: "File", url: "file:///C:/Windows" },
      { title: "Copy", copy: "42" },
      { title: "" , url: "https://x.y" },
      "not an object",
    ]);
    expect(results.map((r) => r.title)).toEqual(["Docs", "Copy"]);
    expect(results[0].action).toEqual({ type: "open_url", url: "https://example.com" });
    expect(results[1].action).toEqual({ type: "copy_text", text: "42" });
  });
});

describe("built-in plugins", () => {
  it("unit converter converts and copies", () => {
    const search = load(unitConverter, { decimals: 4 });
    expect(search("10 km to mi")).toMatchObject([{ title: "6.2137 mi", copy: "6.2137" }]);
    expect(search("212 f in c")).toMatchObject([{ copy: "100" }]);
    expect(search("10 km to kg")).toEqual([]);
    expect(search("hello")).toEqual([]);
  });

  it("google search uses its configured prefix", () => {
    expect(load(googleSearch, { prefix: "g" })("g rust lifetimes")).toMatchObject([
      { url: "https://www.google.com/search?q=rust%20lifetimes" },
    ]);
    expect(load(googleSearch, { prefix: "google" })("g rust")).toEqual([]);
  });

  it("google lens searches an image link; bare lens is left to the screen-search command", () => {
    const search = load(googleLens);
    expect(search("lens https://example.com/cat.jpg")).toMatchObject([
      { url: "https://lens.google.com/uploadbyurl?url=https%3A%2F%2Fexample.com%2Fcat.jpg" },
    ]);
    // "lens" alone is the built-in Google Lens command (select part of the screen).
    expect(search("lens")).toEqual([]);
    expect(search("lenses")).toEqual([]);
  });
});
