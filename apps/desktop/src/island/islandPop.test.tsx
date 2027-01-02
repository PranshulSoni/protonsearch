import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import IslandView from "./IslandView";
import { api } from "../bridge/api";

// Native window events, captured so the test can play the shell's part.
const { handlers } = vi.hoisted(() => ({ handlers: new Map<string, (event?: unknown) => void>() }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, handler: () => void) => {
    handlers.set(name, handler);
    return () => handlers.delete(name);
  }),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ isVisible: async () => false }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

const wait = (ms: number) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      addEventListener() {},
      removeEventListener() {},
    }),
  });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  vi.unstubAllGlobals();
});

it("waits tucked while hidden, pops in on summon and tucks back on dismiss", async () => {
  const hide = vi.spyOn(api, "hideIsland").mockResolvedValue(undefined);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(<IslandView />));
  await wait(150);
  const state = () =>
    Array.from(container!.querySelector(".island-surface")!.classList)
      .filter((name) => /--(hidden|opening|closing)$/.test(name))
      .join(" ");

  // Prewarmed, never shown: nothing drawn, so the first summon cannot flash.
  expect(state()).toBe("island-surface--hidden");

  await act(async () => handlers.get("island:shown")!({ payload: {} }));
  expect(state()).toBe("island-surface--opening");
  await wait(760);
  expect(state()).toBe("");

  await act(async () => handlers.get("island:dismiss")!());
  expect(state()).toBe("island-surface--closing");
  expect(hide).not.toHaveBeenCalled();
  await wait(400);
  expect(state()).toBe("island-surface--hidden");
  expect(hide).toHaveBeenCalledTimes(1);

  // Re-summoned mid-dismiss: the pending hide is cancelled and it pops back in.
  await act(async () => handlers.get("island:shown")!({ payload: {} }));
  await act(async () => handlers.get("island:dismiss")!());
  await act(async () => handlers.get("island:shown")!({ payload: {} }));
  await wait(760);
  expect(state()).toBe("");
  expect(hide).toHaveBeenCalledTimes(1);

  // Hidden by the shell itself (safety net): parked again for the next summon.
  await act(async () => handlers.get("island:hidden")!());
  expect(state()).toBe("island-surface--hidden");
  hide.mockRestore();
});

it("keeps the card used last while hidden, so it opens without being built again", async () => {
  const hide = vi.spyOn(api, "hideIsland").mockResolvedValue(undefined);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(<IslandView />));
  await wait(150);
  const card = () => container!.querySelector('.island-card-slot[aria-hidden="false"]');

  await act(async () => handlers.get("island:shown")!({ payload: {} }));
  await wait(560);
  const go = container.querySelector<HTMLButtonElement>('button[aria-label^="Go to Media"]')!;
  await act(async () => go.click());
  await wait(300);
  const media = card();
  expect(media?.querySelector("h2")?.textContent).toBe("Media");

  await act(async () => handlers.get("island:hidden")!());
  await wait(50);
  expect(card()).toBe(media);
  await act(async () => handlers.get("island:shown")!({ payload: { peek: true } }));
  await wait(560);
  expect(card()).toBe(media);
  hide.mockRestore();
});

it("opens a kept card at its real height, not cut to the default one", async () => {
  const hide = vi.spyOn(api, "hideIsland").mockResolvedValue(undefined);
  const size = vi.spyOn(api, "setIslandGeometry").mockResolvedValue(undefined as never);
  // Taller than Media's default, the same before and after closing.
  const tall = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(400);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(<IslandView />));
  await wait(150);
  await act(async () => handlers.get("island:shown")!({ payload: {} }));
  await wait(560);
  await act(async () => container!.querySelector<HTMLButtonElement>('[aria-label="Go to Media card"]')!.click());
  await wait(700);
  await act(async () => handlers.get("island:dismiss")!());
  await wait(300);
  size.mockClear();
  await act(async () => handlers.get("island:shown")!({ payload: { peek: true } }));
  await wait(100); // still opening
  expect(size.mock.calls.length).toBeGreaterThan(0);
  expect(size.mock.calls.map(([, height]) => height)).toEqual(size.mock.calls.map(() => 433));

  // On a short, narrow screen it gets no larger than what fits there.
  await act(async () => handlers.get("island:dismiss")!());
  await wait(300);
  size.mockClear();
  await act(async () => handlers.get("island:shown")!({ payload: { peek: true, most: [420, 380] } }));
  await wait(700);
  expect(size.mock.calls.at(-1)).toEqual([400, 380]);
  [hide, size, tall].forEach((spy) => spy.mockRestore());
});

// Moved off the top, it clears its page only after its window is gone. Hovering it again in that moment left an open window with nothing in it.
it("shows itself when it is opened again while it is still going away", async () => {
  let gone = () => {};
  vi.spyOn(api, "hideIsland").mockImplementation(() => new Promise<void>((resolve) => (gone = resolve)));
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(<IslandView />));
  await wait(150);
  const open = () => act(async () => handlers.get("island:shown")!({ payload: { peek: true, side: "bottom_right", edge: "bottom_right" } }));
  await open();
  await wait(600);
  await act(async () => handlers.get("island:dismiss")!());
  await wait(600);
  await open();
  await act(async () => gone());
  expect(container.querySelector(".island-surface")!.className).not.toContain("--hidden");
});

it("shows where to drop files that are dragged over it, and takes them to the AirDrop card", async () => {
  const settings = await api.getSettings();
  settings.launcher.island.cards.push({ id: "airdrop", enabled: true });
  vi.spyOn(api, "getSettings").mockResolvedValue(settings);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(<IslandView />));
  await wait(200);
  await act(async () => handlers.get("island:shown")!({ payload: { peek: true } }));
  const card = () => [...container!.querySelectorAll<HTMLElement>(".island-card-slot")].at(-1)!.dataset.card;
  const post = vi.fn();
  vi.stubGlobal("chrome", { webview: { postMessageWithAdditionalObjects: post } });
  const file = new File(["x"], "one.png");
  const drag = (type: string) =>
    act(async () => {
      const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { relatedTarget: null, dataTransfer: { types: ["Files"], items: [file], files: [file] } });
      container!.querySelector(".island-surface")!.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(type !== "dragleave");
    });
  await drag("dragenter");
  expect(container.textContent).toContain("Drop to AirDrop");
  await drag("dragleave");
  await wait(300);
  expect(card()).toBe("search");
  // Onto the closed bar: the app says so first, with the name.
  await act(async () => handlers.get("island:drag")!({ payload: ["C:\\a\\one.png"] }));
  expect(container.textContent).toContain("one.png");
  await drag("drop");
  expect(post).toHaveBeenCalledWith("files", [file]);
  await act(async () => void window.dispatchEvent(new CustomEvent("pai:island", { detail: { do: "airdrop", files: ["C:\\a\\one.png"] } })));
  await wait(400);
  expect(card()).toBe("airdrop");
  expect(container.textContent).toContain("one.png");
});
