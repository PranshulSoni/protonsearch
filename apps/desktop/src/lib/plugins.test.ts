import { describe, expect, it } from "vitest";
import type { PluginInfo } from "../bridge/types";
import { prelude, toResults } from "./plugins";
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

/** Runs a plugin's main.js with a stand-in protonsearch object and returns its search function. */
function load(code: string, config: Record<string, unknown> = {}) {
  let search: (q: string) => unknown[] = () => [];
  new Function("protonsearch", code)({ config, onSearch: (fn: typeof search) => (search = fn) });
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

  it("google lens searches an image link or opens Lens", () => {
    const search = load(googleLens);
    expect(search("lens https://example.com/cat.jpg")).toMatchObject([
      { url: "https://lens.google.com/uploadbyurl?url=https%3A%2F%2Fexample.com%2Fcat.jpg" },
    ]);
    expect(search("lens")).toMatchObject([{ url: "https://lens.google.com/" }]);
    expect(search("lenses")).toEqual([]);
  });
});
