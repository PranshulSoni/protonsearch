import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../bridge/api";
import type { PluginInfo, Settings } from "../bridge/types";
import { answerTo, functions, helpFor, meant, parse, shortName, splitWhen, START, table, withValue } from "./cli";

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

  it("lines up columns and leaves out empty ones", () => {
    expect(table([["One", null, "on"], ["Three", "", "off"]])).toBe("One    on\nThree  off");
    expect(table([])).toBe("");
  });

  it("reads when something is the way people say it", () => {
    // A Tuesday.
    const now = new Date(2026, 11, 29, 10, 0);
    expect(splitWhen("Pay rent friday 9am monthly", now)).toEqual({ title: "Pay rent", day: "2027-01-01", time: "09:00", repeat: "monthly" });
    expect(splitWhen("Call Sam tomorrow at 5:30 pm", now)).toEqual({ title: "Call Sam", day: "2026-12-30", time: "17:30" });
    expect(splitWhen("Dentist on 2027-01-31 14:00", now)).toEqual({ title: "Dentist", day: "2027-01-31", time: "14:00" });
    expect(splitWhen("Standup tue", now).day).toBe("2027-01-05");
    // Only what is at the end is a time.
    expect(splitWhen("Read the weekly report 12", now)).toEqual({ title: "Read the weekly report 12" });
    expect(splitWhen("today", now)).toEqual({ title: "today" });
  });

  it("suggests what was meant, and only then", () => {
    expect(meant("plugns", ["cards", "plugins"])).toBe(' Did you mean "plugins"?');
    expect(meant("dance", ["cards", "plugins"])).toBe("");
  });

  it("has help for one command, and names every setting as short as it can be", () => {
    expect(helpFor("volume")).toBe("  swoop volume <0-100>");
    expect(helpFor("cards").split("\n")).toHaveLength(5);
    expect(helpFor("wifi")).toContain("on|off");
    const all = ["theme", "island.glass", "island.enabled", "agent.enabled"];
    expect(all.map((path) => shortName(path, all))).toEqual(["theme", "glass", "island.enabled", "agent.enabled"]);
  });

  it("changes one setting and nothing beside it, and keeps its type", () => {
    const settings = { theme: "dark", launcher: { island: { glass: false, level: 60 } } } as unknown as Settings;
    expect(withValue(settings, "launcher.island.glass", true)).toEqual({ launcher: { island: { glass: true, level: 60 } } });
    expect(withValue(settings, "launcher.island.glass", "on")).toEqual(withValue(settings, "launcher.island.glass", true));
    expect(settings.launcher.island.glass).toBe(false);
    expect(() => withValue(settings, "launcher.island.glass", "maybe")).toThrow("on or off");
    expect(() => withValue(settings, "launcher.nothing", 1)).toThrow("no setting");
  });

  it("offers every function of the app", () => {
    expect(Object.keys(functions()).sort()).toEqual(Object.keys(api).sort());
  });

  it("says what went wrong, with exit code 1", async () => {
    expect(await swoop("dance")).toEqual([1, 'There is no command "dance". See them all: swoop help']);
    expect((await swoop("volum", "40"))[1]).toContain('Did you mean "volume"?');
    const [code, text] = await swoop("volume", "loud", "--json");
    expect([code, JSON.parse(text)]).toEqual([1, { ok: false, error: "Give a number from 0 to 100." }]);
    vi.spyOn(api, "updateSettings").mockRejectedValue("invalid args `patch` for command `update_settings`: unknown variant `purple`, expected one of `system`, `light`, `dark`");
    expect((await swoop("settings", "set", "theme", "purple"))[1]).toBe('"purple" isn\'t possible here. Use one of: system, light, dark.');
    expect(await swoop()).toEqual([0, START]);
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

  it("tells people about unreadable files in one line, and programs in data", async () => {
    const files = ["a.pdf: parser panicked on malformed input: called `Result::unwrap()`", "b.pdf: extraction timed out after 10s for C:\\b.pdf"];
    const status = await api.getStatus();
    vi.spyOn(api, "getStatus").mockResolvedValue({ ...status, warnings: files.map((file) => `content extraction failed for C:\\${file}`) });
    const [, text] = await swoop("status");
    expect(text).toContain("2 files couldn't be read");
    expect(text).not.toMatch(/panicked|unwrap/);
    expect((await swoop("status", "files"))[1]).toContain("C:\\b.pdf\n    too big to read in time");
    expect(JSON.parse((await swoop("status", "--json"))[1]).unreadFiles).toBe(2);
  });

  it("keeps plugins' passwords out of its answers", async () => {
    vi.spyOn(api, "pluginsList").mockResolvedValue([clock]);
    for (const words of [["plugins", "info", "world-clock"], ["call", "pluginsList"]]) {
      const [code, text] = await swoop(...words, "--json");
      expect([code, text.includes("world-clock"), text.includes("do-not-show")]).toEqual([0, true, false]);
    }
  });
});
