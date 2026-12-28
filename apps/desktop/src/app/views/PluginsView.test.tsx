import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../../bridge/api";
import type { PluginInfo } from "../../bridge/types";
import PluginsView from "./PluginsView";

const saveIsland = vi.fn();
vi.mock("../useIslandSettings", () => ({
  useIslandSettings: () => ({ island: { cards: [{ id: "proton", enabled: true }, { id: "git", enabled: false }] }, saveIsland }),
}));
vi.mock("../../App", () => ({
  useApp: () => ({
    settings: { hotkey: "Alt+Space", assistantName: "Donna", paiHotkey: "Alt+Shift+Space", noteHotkey: "Alt+Shift+N" },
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

const show = async (open: string | null = null, onNavigate = vi.fn()) => {
  container = document.createElement("div");
  root = createRoot(container);
  await act(async () => root.render(<PluginsView open={open} onNavigate={onNavigate} />));
  return onNavigate;
};
const press = (label: string) => act(async () => [...container.querySelectorAll("button")].find((b) => b.textContent === label)!.click());

describe("Plugins page", () => {
  it("shows one card per plugin, which opens the plugin's own page", async () => {
    vi.spyOn(api, "pluginsList").mockResolvedValue([plugin("google", "Google Search", true), plugin("clock", "World Clock", false, { card: "card.html" })]);
    const onNavigate = await show();
    const cards = [...container.querySelectorAll<HTMLElement>(".plugin-card")];
    // Plugins with a card come first, then the ones inside Search.
    expect(cards.map((card) => card.getAttribute("aria-label"))).toEqual(["World Clock", "Google Search"]);
    expect(cards[0].querySelectorAll("img")).toHaveLength(2);
    await act(async () => cards[0].querySelector<HTMLButtonElement>(".plugin-open")!.click());
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith("plugin:clock");
  });

  it("moves a plugin with the keyboard and saves the order of every card", async () => {
    saveIsland.mockClear();
    vi.spyOn(api, "pluginsList").mockResolvedValue([
      plugin("donna", "Donna", true, { main: null, nativeCard: "proton" }),
      plugin("git", "Git", true, { main: null, nativeCard: "git" }),
      plugin("clock", "World Clock", false, { card: "card.html" }),
    ]);
    await show();
    const logos = () => [...container.querySelectorAll<HTMLButtonElement>(".island-order-notch button")];
    // Git is off, so it isn't on the notch.
    expect(logos().map((b) => b.title)).toEqual(["Donna", "World Clock"]);
    await act(async () => logos()[1].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true, bubbles: true })));
    expect(saveIsland).toHaveBeenCalledExactlyOnceWith({ order: ["plugin:clock", "git", "proton"] });
    expect(logos().map((b) => b.title)).toEqual(["World Clock", "Donna"]);
  });

  it("removes only added plugins, and asks first", async () => {
    const converter = plugin("color-converter", "Color Converter", false, { permissions: ["clipboard"] });
    vi.spyOn(api, "pluginsList").mockResolvedValue([plugin("google", "Google Search", true), converter]);
    const uninstall = vi.spyOn(api, "pluginUninstall").mockResolvedValue([]);
    await show("google");
    expect(container.textContent).not.toContain("Remove plugin");
    await act(async () => root.unmount());

    const onNavigate = await show("color-converter");
    expect(container.textContent).toContain("Can copy text.");
    await press("Remove plugin");
    expect(uninstall).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Remove Color Converter and its settings?");
    await press("Remove");
    expect(uninstall).toHaveBeenCalledExactlyOnceWith("color-converter");
    expect(onNavigate).toHaveBeenCalledWith("plugins");
  });

  it("asks before turning on a plugin that runs its own program", async () => {
    const games = { ...plugin("games", "Games", false, { main: null, card: "card.html", run: ["powershell", "app.ps1"] }), enabled: false };
    vi.spyOn(api, "pluginsList").mockResolvedValue([games]);
    const enable = vi.spyOn(api, "pluginSetEnabled").mockResolvedValue([{ ...games, enabled: true }]);
    await show();
    await act(async () => container.querySelector<HTMLElement>('[role="switch"]')!.click());
    expect(enable).not.toHaveBeenCalled();
    expect(container.textContent).toContain("full access to your PC");
    await press("Turn on");
    expect(enable).toHaveBeenCalledExactlyOnceWith("games", true);
  });

  it("keeps Donna's own settings (name, shortcut, voice) on her page", async () => {
    vi.spyOn(api, "pluginsList").mockResolvedValue([plugin("donna", "Donna", true, { main: null, nativeCard: "proton", stage: "beta" })]);
    vi.spyOn(api, "ttsStatus").mockResolvedValue({ configured: false, region: null });
    await show("donna");
    expect(container.querySelector('input[aria-label="Assistant name"]')).not.toBeNull();
    expect(container.textContent).toContain("Starts listening.");
    expect(container.textContent).toContain("How Donna sounds");
  });

  it("sets and removes a card's own shortcut", async () => {
    vi.spyOn(api, "pluginsList").mockResolvedValue([plugin("clock", "World Clock", false, { card: "card.html" })]);
    const setHotkey = vi.spyOn(api, "setHotkey");
    await show("clock");
    expect(container.textContent).toContain("Opens the island on World Clock.");
    await press("Change");
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", code: "KeyK", ctrlKey: true, altKey: true }));
    });
    expect(setHotkey).toHaveBeenCalledExactlyOnceWith("Ctrl+Alt+K", "card:plugin:clock");
  });
});
