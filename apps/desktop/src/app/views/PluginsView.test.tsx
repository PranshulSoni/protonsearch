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
    settings: { hotkey: "Alt+Space", paiHotkey: "Alt+Shift+Space", noteHotkey: "Alt+Shift+N" },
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
      plugin("swoop", "Swoop", true, { main: null, nativeCard: "proton" }),
      plugin("git", "Git", true, { main: null, nativeCard: "git" }),
      plugin("clock", "World Clock", false, { card: "card.html" }),
    ]);
    await show();
    const names = () => [...container.querySelectorAll<HTMLButtonElement>("[aria-label=\"On your island\"] .plugin-open")];
    // Git is off, so it isn't among the island's cards.
    expect(names().map((b) => b.textContent)).toEqual(["Swoop", "World Clock"]);
    await act(async () => names()[1].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true, bubbles: true })));
    expect(saveIsland).toHaveBeenCalledExactlyOnceWith({ order: ["plugin:clock", "git", "proton"] });
    expect(names().map((b) => b.textContent)).toEqual(["World Clock", "Swoop"]);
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
    expect(container.textContent).toContain("Remove Color Converter, its settings and its earlier versions?");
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

  it("puts a card that stands in for one of Swoop's in its place", async () => {
    vi.spyOn(api, "pluginsList").mockResolvedValue([
      plugin("swoop", "Swoop", true, { main: null, nativeCard: "proton" }),
      plugin("my-chat", "My Chat", false, { card: "card.html", replaces: "swoop" }),
    ]);
    await show();
    expect([...container.querySelectorAll("[aria-label=\"On your island\"] .plugin-open")].map((b) => b.textContent)).toEqual(["My Chat"]);
    expect(container.querySelector('[aria-label="Off"]')!.textContent).toContain("My Chat is shown instead.");
  });

  it("edits one of Swoop's own cards on its page", async () => {
    vi.spyOn(api, "pluginsList").mockResolvedValue([plugin("media", "Media", true, { main: null, nativeCard: "media" })]);
    const edit = vi.spyOn(api, "cardEdit").mockResolvedValue({});
    await show("media");
    await act(async () => container.querySelector<HTMLElement>('[role="switch"][aria-label="Show Volume"]')!.click());
    expect(edit).toHaveBeenCalledExactlyOnceWith("media", { hide: ["volume"] });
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

  it("shows a card once, with its versions to go back to", async () => {
    const list = [
      { ...plugin("weather", "Weather", true, { nativeCard: "weather", main: undefined }), hidden: true },
      { ...plugin("sky", "Weather", false, { card: "card.html", replaces: "weather", version: "1.1.0" }), changed: 5 },
      { ...plugin("git", "Git", true, { nativeCard: "git", main: undefined }) },
      { ...plugin("my-git", "Git", false, { card: "card.html", replaces: "git" }), hidden: true, enabled: false },
    ];
    vi.spyOn(api, "pluginsList").mockResolvedValue(list);
    const version = (name: string, changes: string, current = false) => ({ version: name, changes, current, saved: 1, permissions: [], runs: false, photo: null });
    vi.spyOn(api, "pluginVersions").mockResolvedValue([version("1.1.0", "Bigger numbers", true), version("1.0.0", "Rain"), version("original", "")]);
    const restore = vi.spyOn(api, "pluginRestore").mockResolvedValue(list);
    await show();
    expect([...container.querySelectorAll(".plugin-name")].map((name) => name.textContent)).toEqual(["Weather", "Git"]);
    // The built-in card's own address opens the version in use.
    await show("weather");
    expect(container.querySelector(".card-versions")!.textContent).toContain("Version 1.1.0Bigger numbers");
    expect(container.querySelectorAll(".card-version button")).toHaveLength(2);
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Use Version 1.0.0"]')!.click());
    expect(restore).toHaveBeenCalledExactlyOnceWith("sky", "1.0.0", true);
  });
});
