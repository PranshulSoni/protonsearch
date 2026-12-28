import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../bridge/api";
import type { PluginInfo } from "../../bridge/types";
import { PublishPlugin } from "./PublishPlugin";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
});

const plugin = (run: string[] = []): PluginInfo => ({
  manifest: { id: "moon", name: "Moon", version: "1.0.0", description: "The moon.", author: "Mira", apiVersion: 1, permissions: [], config: [], dependencies: {}, card: "card.html", run },
  builtin: false, enabled: true, runnable: true, issues: [], config: {},
});

it("stays private until the user fills in the form, then hands over to GitHub", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const button = (label: string) => [...container.querySelectorAll("button")].find((item) => item.textContent === label)!;
  const publish = vi.spyOn(api, "pluginPublish").mockResolvedValue({ file: "C:\\moon.json", url: "https://github.com/x" });
  const opened = vi.spyOn(api, "openResult").mockResolvedValue({ ok: true, message: "" });
  await act(async () => root.render(<PublishPlugin plugin={plugin()} />));
  expect(container.textContent).toContain("Only on this PC");
  await act(async () => button("Publish").click());
  await act(async () => button("Beta").click());
  await act(async () => container.querySelector("form")!.requestSubmit());
  expect(publish, "a category is required").not.toHaveBeenCalled();
  await act(async () => {
    const category = container.querySelector("select")!;
    category.value = "Fun";
    category.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () => container.querySelector("form")!.requestSubmit());
  expect(publish).toHaveBeenCalledWith("moon", { author: "Mira", category: "Fun", version: "1.0.0-beta.1", notes: "" });
  expect(opened.mock.calls.map(([action]) => action.type)).toEqual(["open_url", "reveal_path"]);
  expect(container.querySelector('[role="status"]')?.textContent).toContain("Drag the file");
});

it("says why a plugin with its own program can't be published", async () => {
  const container = document.createElement("div");
  root = createRoot(container);
  await act(async () => root.render(<PublishPlugin plugin={plugin(["python", "app.py"])} />));
  expect(container.querySelector("button")!.disabled).toBe(true);
  expect(container.textContent).toContain("own program");
});
