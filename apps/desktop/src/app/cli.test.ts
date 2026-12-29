import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../bridge/api";
import type { PluginInfo, Settings } from "../bridge/types";
import { answerTo, functions, HELP, parse, print, withValue } from "./cli";

const swoop = (...words: string[]) => answerTo(["C:\\work", ...words]);
const clock = {
  manifest: { id: "world-clock", name: "World Clock", version: "1.0.0", description: "", author: "Alex", apiVersion: 1, permissions: ["network"], dependencies: {}, card: "card.html", config: [{ key: "token", label: "Token", type: "secret", default: "" }] },
  builtin: false, enabled: false, runnable: true, issues: [], config: { token: "do-not-show" },
} as unknown as PluginInfo;

afterEach(() => vi.restoreAllMocks());

describe("the swoop command line", () => {
  it("tells words, fields and flags apart", () => {
    expect(parse(["cards", "edit", "weather", "name=My = sky", "--json", "--in=files", "a b"])).toEqual({ words: ["cards", "edit", "weather", "a b"], fields: { name: "My = sky" }, flags: { json: "", in: "files" } });
  });

  it("prints rows, objects and nothing", () => {
    expect(print([{ id: "a", empty: null, name: "One" }, { id: "bcd", empty: "", name: "Two" }])).toBe("id   name\na    One\nbcd  Two");
    expect(print({ volume: 40, media: null })).toBe("volume: 40\nmedia: -");
    expect([print(undefined), print([])]).toEqual(["Done.", "Nothing."]);
  });

  it("changes one setting and nothing beside it, and keeps its type", () => {
    const settings = { theme: "dark", launcher: { island: { glass: false, level: 60 } } } as unknown as Settings;
    expect(withValue(settings, "launcher.island.glass", true)).toEqual({ launcher: { island: { glass: true, level: 60 } } });
    expect(settings.launcher.island.glass).toBe(false);
    expect(() => withValue(settings, "launcher.island.glass", "maybe")).toThrow("true or false");
    expect(() => withValue(settings, "launcher.nothing", 1)).toThrow("no setting");
  });

  it("offers every function of the app", () => {
    expect(Object.keys(functions()).sort()).toEqual(Object.keys(api).sort());
  });

  it("says what went wrong, with exit code 1", async () => {
    expect(await swoop("dance")).toEqual([1, 'There is no command "dance". `swoop help` lists them all.']);
    expect(await swoop("volume", "loud", "--json")).toEqual([1, '{"error":"Give a number from 0 to 100."}']);
    expect(await swoop()).toEqual([0, HELP]);
  });

  it("gives access or deletes only with --yes, and never answers for the user", async () => {
    vi.spyOn(api, "pluginsList").mockResolvedValue([clock]);
    const turnOn = vi.spyOn(api, "pluginSetEnabled").mockResolvedValue([]);
    const remove = vi.spyOn(api, "pluginUninstall").mockResolvedValue([]);
    const approve = vi.spyOn(api, "agentApprove").mockResolvedValue();
    for (const words of [["plugins", "on", "world clock"], ["plugins", "remove", "world-clock"], ["call", "pluginSetEnabled", "world-clock", "true"], ["call", "agentApprove", "{}", "--yes"]]) {
      expect((await swoop(...words))[0]).toBe(1);
    }
    expect([turnOn, remove, approve].map((call) => call.mock.calls.length)).toEqual([0, 0, 0]);
    expect((await swoop("plugins", "on", "World Clock", "--yes"))[0]).toBe(0);
    expect(turnOn).toHaveBeenCalledExactlyOnceWith("world-clock", true);
  });

  it("keeps plugins' passwords out of its answers", async () => {
    vi.spyOn(api, "pluginsList").mockResolvedValue([clock]);
    for (const words of [["plugins", "info", "world-clock"], ["call", "pluginsList"]]) {
      const [code, text] = await swoop(...words, "--json");
      expect([code, text.includes("world-clock"), text.includes("do-not-show")]).toEqual([0, true, false]);
    }
  });
});
