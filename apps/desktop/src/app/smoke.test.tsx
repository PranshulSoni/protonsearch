import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { api } from "../bridge/api";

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

// App loads each window's view on demand; have them ready.
beforeAll(async () => {
  await import("../app/DesktopApp");
  await import("../onboarding/OnboardingView");
});

beforeEach(() => {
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
  vi.restoreAllMocks();
});

async function flush(times = 6) {
  for (let index = 0; index < times; index += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe("desktop app shell smoke", () => {
  const click = async (selector: string, index = 0) => {
    await act(async () => container.querySelectorAll<HTMLElement>(selector)[index].click());
    await flush(4);
  };
  /** Opens a plugin's page from its card on the Plugins page. */
  const openPlugin = async (name: string) => {
    await act(async () => {
      root.render(<App view="main" />);
    });
    await flush(8);
    await click(`.plugin-card[aria-label="${name}"] .plugin-open`);
    expect(container.querySelector("#main h1")?.textContent).toBe(name);
  };

  it("renders every page from real mock-bridge data without crashing", async () => {
    await act(async () => {
      root.render(<App view="main" />);
    });
    await flush(8);

    expect(container.querySelector(".app-shell")).not.toBeNull();
    const pages = ["Plugins", "Plugin Store", "Appearance", "Settings"];
    expect([...container.querySelectorAll(".navbtn")].map((button) => button.textContent?.trim())).toEqual(pages);
    expect(container.querySelector("#main h1")?.textContent).toBe("Plugins");
    for (const [index, heading] of pages.entries()) {
      await click(".navbtn", index);
      expect(container.querySelector("#main h1")?.textContent).toBe(heading);
    }
  });

  it("gives every plugin its own page, back to the list, and a page for the old page names", async () => {
    await act(async () => {
      root.render(<App view="main" />);
    });
    await flush(8);
    const names = [...container.querySelectorAll(".plugin-card")].map((card) => card.getAttribute("aria-label")!);
    expect(names).toEqual(expect.arrayContaining(["Search", "Media", "Clipboard", "Agents", "Quick Settings", "Browser", "Git", "Reminders", "Swoop"]));
    for (const name of names) {
      await click(`.plugin-card[aria-label="${name}"] .plugin-open`);
      expect(container.querySelector("#main h1")?.textContent).toBe(name);
      expect(container.querySelector('.navbtn[aria-current="page"]')?.textContent).toBe("Plugins");
      await click(".plugin-back");
    }
    const { runPaiAction } = await import("./paiActions");
    for (const [page, heading] of [["indexes", "Search"], ["ai", "Agents"], ["todo", "Reminders"], ["plugin:git", "Git"], ["home", "Plugins"]]) {
      await act(async () => runPaiAction({ do: "app", page }));
      await flush(6);
      expect(container.querySelector("#main h1")?.textContent).toBe(heading);
    }
  });

  it("has each setting on the tab it belongs to", async () => {
    await act(async () => {
      root.render(<App view="main" />);
    });
    await flush(8);
    const press = async (label: string) => {
      const found = [...container.querySelectorAll<HTMLElement>('#main [role="radio"], #main button')].find((one) => one.textContent?.trim() === label);
      expect(found, label).toBeTruthy();
      await act(async () => found!.click());
      await flush(4);
    };
    const rows = () => [...container.querySelectorAll("#main .prefs-row-title")].map((row) => row.textContent);
    await click(".navbtn", 3);
    expect(rows()).toEqual(expect.arrayContaining(["Start with Windows", "Check for updates", "Search", "Agents"]));
    await press("Island");
    expect(rows()).toEqual(["Place", "Open on hover", "Close when the mouse leaves", "Wait before closing", "Animation speed"]);
    await press("Shortcuts");
    expect(rows()).toEqual(expect.arrayContaining(["Open Swoop", "Use the Windows key", "Clipboard", "Media"]));
    expect(rows()).not.toContain("Weather");
    await press("Privacy");
    const save = vi.spyOn(api, "updateSettings");
    await act(async () => container.querySelector<HTMLElement>('#main [aria-label="Read recently opened files"]')!.click());
    await flush(4);
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ privacy: expect.objectContaining({ recentFiles: false, clipboardHistory: true }) }));
    await click(".navbtn", 2);
    expect(rows()).toEqual(["Light or dark"]);
    await press("Dynamic Island");
    expect(rows()).toEqual(["Liquid glass", "Glass amount", "Show a small bar", "Page dots"]);
  });

  it("reviews catalog permissions before installing and preserves the listing on failure", async () => {
    const manifest = {
      id: "dictionary", name: "Dictionary", version: "1.2.0", description: "Look up words",
      author: "Publisher", apiVersion: 1, permissions: ["network"], main: "main.js", config: [], dependencies: {},
    };
    const version = (number: string, newer: boolean) => ({
      version: number, beta: number.includes("beta"), notes: "", permissions: ["network"], approval: `approved-${number}`, newer, issue: null,
    });
    vi.spyOn(api, "pluginStoreList").mockResolvedValue([
      { manifest, category: "Reference", installedVersion: "1.1.0", beta: false, issue: null,
        versions: [version("1.3.0-beta.1", true), version("1.2.0", true), version("1.1.0", false)] },
      { manifest: { ...manifest, id: "unit-tool", name: "Unit Tool" }, category: "Utilities", installedVersion: null, beta: false, issue: null,
        versions: [version("1.0.0", false)] },
    ]);
    const beta = vi.spyOn(api, "pluginStoreBeta").mockResolvedValue();
    const install = vi.spyOn(api, "pluginStoreInstall")
      .mockRejectedValueOnce("The download failed its SHA-256 integrity check.")
      .mockResolvedValueOnce([{ manifest, enabled: true, runnable: true, builtin: false, issues: [], config: {} }]);
    const button = (label: string) => [...container.querySelectorAll("button")].find((item) => item.textContent?.trim() === label)!;
    await act(async () => root.render(<App view="main" />));
    await flush();
    await act(async () => button("Plugin Store").click());
    expect(container.textContent).toContain("Unit Tool");
    const search = container.querySelector<HTMLInputElement>('[aria-label="Search plugins"]')!;
    const searchFor = async (value: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(search, value);
        search.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    await searchFor("unit");
    expect(container.textContent).not.toContain("Dictionary");
    await searchFor("");
    const category = container.querySelector<HTMLSelectElement>('[aria-label="Plugin category"]')!;
    await act(async () => {
      category.value = "Reference";
      category.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(container.textContent).not.toContain("Unit Tool");
    await act(async () => button("Dictionary").click());
    expect(install).not.toHaveBeenCalled();
    expect(container.textContent).toContain("may be sent online");
    const versions = () => [...container.querySelectorAll(".store-install option")].map((option) => option.textContent);
    expect(versions()).toEqual(["1.2.0", "1.1.0 (installed)"]);
    await act(async () => button("Update").click());
    expect(install).toHaveBeenCalledWith("dictionary", "approved-1.2.0");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("integrity check");
    // Betas only show up for people who want them.
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Beta versions of Dictionary"]')!.click());
    expect(beta).toHaveBeenCalledWith("dictionary", true);
    expect(versions()[0]).toBe("1.3.0 beta 1");
    await act(async () => button("Update").click());
    expect(install).toHaveBeenLastCalledWith("dictionary", "approved-1.3.0-beta.1");
    expect(container.textContent).toContain("Installed.");
    expect(button("Update")).toBeUndefined();
    expect(button("Open")).toBeDefined();
  });

  it("plays the window-open animation once and not on route changes", async () => {
    await act(async () => {
      root.render(<App view="main" />);
    });
    await flush(8);
    const shell = container.querySelector<HTMLElement>(".app-shell");
    expect(shell?.classList.contains("is-opening")).toBe(true);

    // animationend normally clears the class; wait past the 240 ms fallback
    // timer so this also covers environments where the event is not fired.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 280));
    });
    await flush(2);
    expect(container.querySelector(".app-shell")?.classList.contains("is-opening")).toBe(false);

    await act(async () => {
      container.querySelectorAll<HTMLButtonElement>(".navbtn")[2].click();
    });
    await flush(3);
    expect(container.querySelector(".app-shell")?.classList.contains("is-opening")).toBe(false);
  });

  it("keeps web search and the folders to index on Search's page", async () => {
    await openPlugin("Search");
    expect(container.textContent).toContain("Offer web search results");
    const radios = () => [...container.querySelectorAll<HTMLElement>('[role="radio"]')];
    expect(radios().map((node) => node.textContent?.trim())).toEqual(expect.arrayContaining(["Google", "Bing", "DuckDuckGo", "YouTube"]));
    await act(async () => radios().find((node) => node.textContent === "Folders & index")!.click());
    await flush(4);
    // The engine's own count, not a transient zero.
    const files = [...container.querySelectorAll(".metric-row")].find((row) => row.querySelector("dt")?.textContent === "Files");
    expect(files?.querySelector("dd")?.textContent).toMatch(/[1-9]/);
  });

  it("offers a newer stable release with notes and keeps the old one when the download fails", async () => {
    const update = { version: "2.1.0", title: "Swoop 2.1.0", notes: "Faster search.", publishedAt: null, page: "", size: 1048576 };
    const checkSpy = vi.spyOn(api, "updateCheck").mockResolvedValue({ current: "2.0.0", update });
    const installSpy = vi.spyOn(api, "updateInstall").mockRejectedValue("The download failed its integrity check, so it wasn't installed. Try again.");
    await act(async () => {
      root.render(<App view="main" />);
    });
    await flush(8);
    await act(async () => {
      container.querySelectorAll<HTMLButtonElement>(".navbtn")[3].click();
    });
    await flush(4);
    const button = (label: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label);
    await act(async () => button("Check now")!.click());
    await flush(4);
    expect(container.textContent).toContain("Version 2.1.0 is available (1.0 MB)");
    expect(container.querySelector(".update-notes")?.textContent).toContain("Faster search.");
    await act(async () => button("Download and install")!.click());
    await flush(4);
    expect(installSpy).toHaveBeenCalledWith("2.1.0");
    expect(container.textContent).toContain("integrity check");
    expect(button("Try again")).toBeDefined();
    checkSpy.mockRestore();
    installSpy.mockRestore();
  });

  it("shows the working OCR engine and marks unavailable alternatives", async () => {
    await openPlugin("Search");
    await act(async () => [...container.querySelectorAll<HTMLElement>('[role="radio"]')].find((node) => node.textContent === "Folders & index")!.click());
    await flush(4);
    const selector = container.querySelector<HTMLSelectElement>("#ocr-engine");
    expect(selector?.value).toBe("windows");
    expect([...((selector?.options ?? []) as HTMLOptionsCollection)].map((option) => [option.value, option.disabled])).toEqual([
      ["windows", false],
      ["pp_ocr_v6", true],
      ["indra", true],
      ["tesseract", true],
    ]);
    // Each engine that is not installed offers an Install button.
    expect([...container.querySelectorAll("button")].filter((button) => button.textContent === "Install")).toHaveLength(3);
    expect(container.textContent).not.toContain("acceptance");
  });

  it("shows every agent to choose from, and the API keys", async () => {
    window.localStorage.clear();
    await openPlugin("Agents");
    await flush(8);
    const text = container.textContent ?? "";
    expect(text).toContain("Agents");
    expect(text).toContain("Who does the work");
    expect(text).toContain("Claude Code");
    expect(text).toContain("My API keys");
    expect(container.querySelector("#workflows-agents")).not.toBeNull();
    expect(container.querySelector("#workflows-providers")).not.toBeNull();
  });

  it("keeps the first focusable element a skip link and the route h1 focusable", async () => {
    await act(async () => {
      root.render(<App view="main" />);
    });
    await flush(8);
    const first = container.querySelector<HTMLElement>(".skip-link");
    expect(first).not.toBeNull();
    expect(first?.textContent).toContain("Skip to main content");
    const heading = container.querySelector<HTMLHeadingElement>("#main h1");
    expect(heading?.getAttribute("tabindex")).toBe("-1");
  });
});
