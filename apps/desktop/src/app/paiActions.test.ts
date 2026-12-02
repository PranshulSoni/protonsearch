import { describe, expect, it } from "vitest";
import { api } from "../bridge/api";
import { describePai, parsePai, runPaiAction } from "./paiActions";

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
