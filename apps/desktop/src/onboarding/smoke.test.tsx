import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function stubMatchMedia(query: string) {
  return {
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(() => false),
  };
}

beforeEach(() => {
  // Fresh bridge mock per test: its settings live in module state.
  vi.resetModules();
  window.history.replaceState({}, "", "/?view=main&onboard=1");
  window.localStorage.clear();
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn((query: string) => stubMatchMedia(query)),
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

async function flush(times = 8) {
  for (let index = 0; index < times; index += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function renderApp() {
  const { default: App } = await import("../App");
  await act(async () => root.render(<App view="main" />));
  await flush(10);
}

const title = () => container.querySelector("h1")?.textContent;

function primary(): HTMLButtonElement {
  const button = container.querySelector<HTMLButtonElement>(".onboard-nav .btn-primary");
  if (!button) throw new Error("primary button missing");
  return button;
}

function button(text: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (element) => element.textContent?.trim() === text,
  );
}

async function click(element: HTMLElement | null | undefined) {
  if (!element) throw new Error("element missing");
  await act(async () => element.click());
  await flush(6);
}

async function press(init: KeyboardEventInit) {
  const target = document.activeElement ?? document.body;
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
  });
  await flush(6);
}

async function type(input: HTMLInputElement, value: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setValue?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const caps = (scope: string) =>
  [...container.querySelectorAll(scope + " .kbd")].map((element) => element.textContent);

describe("onboarding smoke", () => {
  it("walks every step, saving each choice, and opens the launcher", async () => {
    await renderApp();
    const caption = () => container.querySelector(".onboard-progress-caption")?.textContent;
    expect(container.querySelector('.onboard-progress [aria-current="step"]')?.textContent).toBe("Welcome");
    expect(title()).toBe("Welcome to ProtonSearch");
    expect(document.activeElement).toBe(primary());

    // You: focused on arrival, Back returns to the welcome step.
    await click(primary());
    expect(title()).toBe("What should we call you?");
    await click(button("Back"));
    expect(title()).toBe("Welcome to ProtonSearch");
    await click(primary());
    const name = container.querySelector<HTMLInputElement>(".onboard-input");
    expect(document.activeElement).toBe(name);
    await type(name!, "Alex");
    await click(primary());

    // Search depth: Filenames skips the OCR engine step; Filenames + OCR adds it.
    expect(title()).toBe("How deep should search go?");
    const choice = (label: string) =>
      [...container.querySelectorAll<HTMLButtonElement>(".onboard-choice")].find((el) => el.textContent?.startsWith(label + "F") || el.querySelector("strong")?.textContent === label);
    await click(choice("Filenames"));
    expect(caption()).toBe("Step 3 of 12 · Search");
    await click(primary());
    expect(title()).toBe("Your assistant and Agents");
    await click(button("Back"));
    await click(choice("Filenames + OCR"));
    expect(caption()).toBe("Step 3 of 13 · Search");
    await click(primary());
    expect(title()).toBe("Pick an OCR engine");
    expect(container.querySelector<HTMLSelectElement>("#ocr-engine")?.value).toBe("windows");
    await click(primary());

    // Assistant and Agents: optional; the switches and the name save at once.
    expect(title()).toBe("Your assistant and Agents");
    const agents = container.querySelector<HTMLElement>('[role="switch"][aria-label="Agent runs"]');
    const before = agents?.getAttribute("aria-checked");
    await click(agents);
    expect(container.querySelector('[role="switch"][aria-label="Agent runs"]')?.getAttribute("aria-checked")).not.toBe(before);
    expect(container.textContent).toContain("Add a provider");
    // The assistant's name: Donna by default; Enter saves it without leaving the step.
    const named = () => container.querySelector(".onboard-note strong")?.textContent;
    expect(named()).toBe("Donna");
    const nameInput = container.querySelector<HTMLInputElement>('input[aria-label="Assistant name"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(nameInput, "Friday");
      nameInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      nameInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(named()).toBe("Friday");
    expect(title()).toBe("Your assistant and Agents");
    await click(primary());

    // Look: the Appearance page's own controls, saved as they change.
    expect(title()).toBe("Choose a look");
    const dark = [...container.querySelectorAll<HTMLElement>(".ap-theme")].find((el) => el.querySelector(".ap-theme-label")?.textContent?.startsWith("Dark"));
    await click(dark);
    expect(dark?.getAttribute("aria-checked")).toBe("true");
    await click(primary());

    // Folders: suggested ones listed, the native picker adds one, an exclusion is listed.
    expect(title()).toBe("Which folders should be searchable?");
    const folderCount = container.querySelectorAll(".onboard-folder").length;
    await click(button("Add a folder…"));
    expect(container.querySelectorAll(".onboard-folder").length).toBe(folderCount + 1);
    await click(button("Exclude a folder…"));
    expect(container.querySelector(".onboard-excluded")?.textContent).toContain("Skip");
    await click(primary());

    // Sources, then the pre-installed plugins (Donna is tagged Beta), then the shortcut.
    expect(title()).toBe("What else should search include?");
    await click(primary());
    expect(title()).toBe("Pre-installed plugins");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    const pluginRows = () => [...container.querySelectorAll(".onboard-row")].map((row) => row.textContent ?? "");
    expect(pluginRows().some((text) => text.startsWith("Donna") && text.includes("Beta"))).toBe(true);
    expect(pluginRows().filter((text) => !text.startsWith("Donna")).every((text) => text.includes("Release"))).toBe(true);
    await click(primary());
    // The shortcut: Esc cancels recording; Ctrl+Space is recorded.
    expect(title()).toBe("Set your shortcut");
    expect(caps(".onboard-shortcut")).toEqual(["Alt", "Space"]);
    await click(button("Change"));
    await press({ key: "Escape", code: "Escape" });
    expect(caps(".onboard-shortcut")).toEqual(["Alt", "Space"]);
    await click(button("Change"));
    await press({ key: " ", code: "Space", ctrlKey: true });
    expect(caps(".onboard-shortcut")).toEqual(["Ctrl", "Space"]);
    await click(primary());

    // Privacy: there is no usage-stats switch; ProtonSearch collects nothing.
    expect(title()).toBe("Privacy and startup");
    expect(container.querySelector('[aria-label="Share anonymous usage stats"]')).toBeNull();
    await click(primary());

    // Try it: a live search box over the real index.
    expect(title()).toBe("Try it");
    await type(container.querySelector<HTMLInputElement>(".onboard-demo input")!, "notes");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    await flush(6);
    expect(container.querySelector(".onboard-demo-results")).not.toBeNull();
    expect(window.localStorage.getItem("protonsearch.onboardingStep")).toBe("demo");
    await click(primary());

    // Done: the saved combo as caps, then the launcher; setup won't resume again.
    expect(title()).toBe("You're all set");
    expect(caps(".onboard-lead")).toEqual(["Ctrl", "Space"]);
    expect(primary().textContent).toBe("Open launcher");
    await click(primary());
    await flush(12);
    expect(container.querySelector(".onboard")).toBeNull();
    expect(container.querySelector(".app-shell")).not.toBeNull();
    expect(window.localStorage.getItem("protonsearch.onboardingStep")).toBeNull();
    // Home greets with the saved name instead of the Windows user name.
    expect(container.querySelector(".page-head")?.textContent).toContain("Alex");
  }, 20_000);

  it("skip setup hands back to the app shell", async () => {
    await renderApp();
    await click(button("Skip setup"));
    await flush(12);
    expect(container.querySelector(".app-shell")).not.toBeNull();
    expect(container.querySelector(".onboard")).toBeNull();
  });
});
