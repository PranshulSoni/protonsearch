import { describe, expect, it, vi } from "vitest";
import { api } from "../bridge/api";
import { autoRunnable, describePai, parsePai, runPaiAction } from "./paiActions";

describe("parsePai", () => {
  it("splits spoken text from action lines, including backticked and malformed ones", () => {
    const { speech, actions } = parsePai(
      'Found your resume.\n@pai {"do":"search","query":"resume"}\n`@pai {"do":"volume","percent":30}`\n@pai {broken\nBye.',
    );
    expect(speech).toBe("Found your resume.\n\nBye.");
    expect(actions).toEqual([
      { do: "search", query: "resume" },
      { do: "volume", percent: 30 },
    ]);
    expect(describePai(actions[0])).toBe("Find “resume”");
  });

  it("leaves plain answers untouched", () => {
    expect(parsePai("Hello there")).toEqual({ speech: "Hello there", actions: [] });
  });
});

describe("create_plugin action", () => {
  const code = 'swoop.onSearch((q) => [{ title: `Hi "${q}"`, copy: "a\\nb" }]);\n';
  const plugin = { do: "create_plugin", manifest: { id: "hi", name: "Hi", main: "main.js" }, files: { "main.js": code } };

  it("carries code through one line, waits for a click, then saves the plugin", async () => {
    const { actions } = parsePai(`Done.\n@pai ${JSON.stringify(plugin)}`);
    expect(actions).toEqual([plugin]);
    expect(describePai(actions[0])).toBe("Add plugin: Hi");
    expect(autoRunnable(actions)).toEqual([]);
    const create = vi.spyOn(api, "pluginCreate").mockResolvedValue([]);
    await runPaiAction(actions[0]);
    expect(create).toHaveBeenCalledWith({ manifest: plugin.manifest, files: plugin.files });
    expect(describePai({ do: "create_plugin", folder: "C:\\work\\my-pc" })).toBe("Add plugin: my-pc");
  });

  it("says so when the code arrives cut off", () => {
    expect(parsePai('Done.\n@pai {"do":"create_plugin","files":{"main.js":"swo…').speech).toContain("arrived broken");
  });
});

describe("setting action", () => {
  it("changes allowed settings and ignores unknown keys or wrong value types", async () => {
    await runPaiAction({ do: "setting", key: "privacy.gitIndexing", value: false });
    expect((await api.getSettings()).privacy.gitIndexing).toBe(false);
    await runPaiAction({ do: "setting", key: "privacy.gitIndexing", value: "yes" });
    expect((await api.getSettings()).privacy.gitIndexing).toBe(false);
    const before = await api.getSettings();
    await runPaiAction({ do: "setting", key: "hotkey", value: "Ctrl+Q" });
    expect((await api.getSettings()).hotkey).toBe(before.hotkey);
  });
});
