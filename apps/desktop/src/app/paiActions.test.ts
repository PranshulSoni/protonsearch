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

  it("carries code through one line, and waits for a click", async () => {
    const { actions } = parsePai(`Done.\n@pai ${JSON.stringify(plugin)}`);
    expect(actions).toEqual([plugin]);
    expect(describePai(actions[0])).toBe("Add Hi");
    expect(autoRunnable(actions, false)).toEqual([]);
    expect(describePai({ do: "create_plugin", folder: "C:\\work\\my-pc" })).toBe("Add My pc");
  });

  it("says so when the code arrives cut off", () => {
    expect(parsePai('Done.\n@pai {"do":"create_plugin","files":{"main.js":"swo…').speech).toContain("arrived broken");
  });
});

describe("autoRunnable", () => {
  it("stays in the chat while a card waits for its button", () => {
    const made = parsePai('Done.\n@pai {"do":"create_plugin","folder":"C:\\\\work\\\\sky"}\n@pai {"do":"card","card":"weather"}\n@pai {"do":"mute","on":true}').actions;
    expect(autoRunnable(made, false).map((action) => action.do)).toEqual(["mute"]);
  });

  it("runs everything after a plain request, and only harmless actions once files or pages were read", () => {
    const actions = [{ do: "wifi", on: false }, { do: "edit_card", card: "media", accent: "#30d158" }];
    expect(autoRunnable(actions, false)).toEqual(actions);
    expect(autoRunnable(actions)).toEqual([actions[1]]);
  });

  it("sends only the changed fields of a card edit", async () => {
    const edit = vi.spyOn(api, "cardEdit").mockResolvedValue({});
    await runPaiAction({ do: "edit_card", card: "media", accent: "#30d158" });
    expect(edit).toHaveBeenCalledWith("media", { accent: "#30d158" });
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
