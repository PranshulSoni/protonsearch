import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../../bridge/api";
import type { PluginInfo } from "../../bridge/types";
import PluginsView from "./PluginsView";

vi.mock("../useIslandSettings", () => ({
  useIslandSettings: () => ({ island: { cards: [{ id: "proton", enabled: true }] }, saveIsland: vi.fn() }),
}));
vi.mock("../../App", () => ({
  useApp: () => ({
    settings: { assistantName: "Donna", paiHotkey: "Alt+Shift+Space", noteHotkey: "Alt+Shift+N" },
    updateSettings: vi.fn(),
  }),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function plugin(id: string, name: string, builtin: boolean, extra: Partial<PluginInfo["manifest"]> = {}): PluginInfo {
  return {
    manifest: { id, name, version: "1.2.0", description: `${name} does things.`, author: "Someone", apiVersion: 1,
      permissions: [], config: [], dependencies: {}, main: "main.js", ...extra },
    builtin,
    enabled: true,
    runnable: true,
    issues: [],
    config: {},
  };
}

let root: Root;
let container: HTMLDivElement;
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  vi.restoreAllMocks();
});

describe("Plugins page", () => {
  it("shows each installed plugin as its own card, and only added plugins can be uninstalled", async () => {
    const converter = plugin("color-converter", "Color Converter", false, { permissions: ["clipboard"] });
    vi.spyOn(api, "pluginsList").mockResolvedValue([plugin("google", "Google Search", true), converter]);
    const uninstall = vi.spyOn(api, "pluginUninstall").mockResolvedValue([plugin("google", "Google Search", true)]);
    container = document.createElement("div");
    root = createRoot(container);
    await act(async () => root.render(<PluginsView />));

    const cards = [...container.querySelectorAll<HTMLElement>(".plugin-card")];
    expect(cards.map((card) => card.getAttribute("aria-label"))).toEqual(["Google Search", "Color Converter"]);
    const [google, color] = cards;
    expect(color.querySelectorAll("img")).toHaveLength(2);
    expect(color.textContent).toContain("Can copy text.");
    expect(color.querySelector('[role="switch"]')).not.toBeNull();
    const buttons = (card: HTMLElement) => [...card.querySelectorAll("button")].map((b) => b.textContent);
    expect(buttons(google)).not.toContain("Remove");

    // Uninstall asks first, inside that plugin's card, then removes only that plugin.
    await act(async () => [...color.querySelectorAll("button")].find((b) => b.textContent === "Remove")!.click());
    expect(uninstall).not.toHaveBeenCalled();
    expect(color.textContent).toContain("Remove Color Converter and its settings?");
    await act(async () => color.querySelector<HTMLButtonElement>(".confirm-bar .btn-danger")!.click());
    expect(uninstall).toHaveBeenCalledExactlyOnceWith("color-converter");
    expect([...container.querySelectorAll(".plugin-card")].map((card) => card.getAttribute("aria-label"))).toEqual(["Google Search"]);
  });

  it("asks before turning on a plugin that runs its own program", async () => {
    const games = { ...plugin("games", "Games", false, { main: null, card: "card.html", run: ["powershell", "app.ps1"] }), enabled: false };
    vi.spyOn(api, "pluginsList").mockResolvedValue([games]);
    const enable = vi.spyOn(api, "pluginSetEnabled").mockResolvedValue([{ ...games, enabled: true }]);
    container = document.createElement("div");
    root = createRoot(container);
    await act(async () => root.render(<PluginsView />));
    expect(container.textContent).toContain("full access to your PC");
    await act(async () => container.querySelector<HTMLElement>('[role="switch"]')!.click());
    expect(enable).not.toHaveBeenCalled();
    await act(async () => container.querySelector<HTMLButtonElement>(".confirm-bar .btn-primary")!.click());
    expect(enable).toHaveBeenCalledExactlyOnceWith("games", true);
  });

  it("keeps Donna's own settings (name, shortcut, voice) inside her plugin card", async () => {
    vi.spyOn(api, "pluginsList").mockResolvedValue([plugin("donna", "Donna", true, { main: null, nativeCard: "proton", stage: "beta" })]);
    vi.spyOn(api, "ttsStatus").mockResolvedValue({ configured: false, region: null });
    container = document.createElement("div");
    root = createRoot(container);
    await act(async () => root.render(<PluginsView />));
    const card = container.querySelector<HTMLElement>('.plugin-card[aria-label="Donna"]')!;
    await act(async () => [...card.querySelectorAll("button")].find((b) => b.textContent === "Settings")!.click());
    expect(card.classList.contains("is-open")).toBe(true);
    expect(card.querySelector('input[aria-label="Assistant name"]')).not.toBeNull();
    expect(card.textContent).toContain("Opens Donna.");
    expect(card.textContent).toContain("How Donna sounds");
  });
});
