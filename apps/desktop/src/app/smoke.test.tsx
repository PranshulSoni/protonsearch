import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
  it("renders all eight routes from real mock-bridge data without crashing", async () => {
    await act(async () => {
      root.render(<App view="main" />);
    });
    await flush(8);

    expect(container.querySelector(".app-shell")).not.toBeNull();
    const navButtons = [...container.querySelectorAll<HTMLButtonElement>(".navbtn")];
    expect(navButtons.map((button) => button.textContent?.trim())).toEqual([
      "Home",
      "Search & Indexing",
      "AI",
      "Appearance",
      "Plugins",
      "Plugin Store",
      "Reminders",
      "Settings",
    ]);
    expect(container.querySelector("#main h1")?.textContent).toMatch(
      /^Good (morning|afternoon|evening)/,
    );

    const routes: Array<{ navIndex: number; heading: string }> = [
      { navIndex: 1, heading: "Search & Indexing" },
      { navIndex: 2, heading: "AI" },
      { navIndex: 3, heading: "Appearance" },
      { navIndex: 4, heading: "Plugins" },
      { navIndex: 5, heading: "Plugin Store" },
      { navIndex: 6, heading: "Reminders" },
      { navIndex: 7, heading: "Settings" },
    ];
    for (const route of routes) {
      await act(async () => {
        navButtons[route.navIndex].click();
      });
      await flush(3);
      expect(container.querySelector("#main h1")?.textContent).toBe(route.heading);
    }
  });

  it("reviews catalog permissions before installing and preserves the listing on failure", async () => {
    const manifest = {
      id: "dictionary", name: "Dictionary", version: "1.2.0", description: "Look up words",
      author: "Publisher", apiVersion: 1, permissions: ["network"], main: "main.js", config: [], dependencies: {},
    };
    vi.spyOn(api, "pluginStoreList").mockResolvedValue([
      { manifest, category: "Reference", approval: "approved-listing", installedVersion: "1.1.0", updateAvailable: true, issue: null },
      { manifest: { ...manifest, id: "unit-tool", name: "Unit Tool" }, category: "Utilities",
        approval: "other-listing", installedVersion: null, updateAvailable: false, issue: null },
    ]);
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
    await act(async () => button("Update").click());
    expect(install).not.toHaveBeenCalled();
    expect(container.textContent).toContain("send launcher queries over the network");
    await act(async () => button("Approve and update").click());
    expect(install).toHaveBeenCalledWith("dictionary", "approved-listing");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("integrity check");
    expect(container.textContent).toContain("Installed 1.1.0");
    await act(async () => button("Approve and update").click());
    expect(container.textContent).toContain("Installed 1.2.0");
    expect(container.textContent).toContain("Dictionary updated.");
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

  it("renders the engine filename count rather than a transient zero", async () => {
    await act(async () => {
      root.render(<App view="main" />);
    });
    await flush(8);
    const indexStat = container.querySelector(".index-stat");
    expect(indexStat?.textContent).not.toBe("0");
    expect(indexStat?.textContent).toMatch(/\d/);
  });

  it("exposes web-search engine settings in Preferences", async () => {
    await act(async () => {
      root.render(<App view="main" />);
    });
    await flush(8);
    await act(async () => {
      container.querySelectorAll<HTMLButtonElement>(".navbtn")[7].click();
    });
    await flush(4);
    const text = container.textContent ?? "";
    expect(text).toContain("Offer web search results");
    expect(text).toContain("DuckDuckGo");
    expect(text).toContain("Used by the web search result.");
    const radios = [...container.querySelectorAll('[role="radio"]')].map((node) =>
      node.textContent?.trim(),
    );
    expect(radios).toEqual(expect.arrayContaining(["Google", "Bing", "DuckDuckGo", "YouTube"]));
  });

  it("offers a newer stable release with notes and keeps the old one when the download fails", async () => {
    const update = { version: "2.1.0", title: "ProtonSearch 2.1.0", notes: "Faster search.", publishedAt: null, page: "", size: 1048576 };
    const checkSpy = vi.spyOn(api, "updateCheck").mockResolvedValue({ current: "2.0.0", update });
    const installSpy = vi.spyOn(api, "updateInstall").mockRejectedValue("The download failed its integrity check, so it wasn't installed. Try again.");
    await act(async () => {
      root.render(<App view="main" />);
    });
    await flush(8);
    await act(async () => {
      container.querySelectorAll<HTMLButtonElement>(".navbtn")[7].click();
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
    await act(async () => {
      root.render(<App view="main" />);
    });
    await flush(8);
    await act(async () => container.querySelectorAll<HTMLButtonElement>(".navbtn")[1].click());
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

  it("shows Pi and its providers, and no other agent", async () => {
    window.localStorage.clear();
    await act(async () => {
      root.render(<App view="main" />);
    });
    await flush(8);
    await act(async () => {
      container.querySelectorAll<HTMLButtonElement>(".navbtn")[2].click();
    });
    await flush(8);
    const text = container.textContent ?? "";
    expect(text).toContain("Agents");
    expect(text).toContain("AI providers");
    expect(text).toContain("Connected");
    expect(text).not.toContain("Claude Code");
    expect(text).not.toContain("Gemini CLI");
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
