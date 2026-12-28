import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../bridge/api";
import type { AiApp } from "../../bridge/types";
import ConnectView from "./ConnectView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
});

it("connects an AI app with one click, and says when one refuses", async () => {
  let apps: AiApp[] = ["cursor", "codex"].map((id) => ({ id, name: id === "cursor" ? "Cursor" : "Codex", connected: false, used: false, next: `Restart ${id}.` }));
  vi.spyOn(api, "aiApps").mockImplementation(async () => apps);
  const connect = vi.spyOn(api, "aiConnect").mockImplementation(async (id, on) => {
    if (id === "codex") throw new Error("Swoop left Codex's settings alone.");
    return (apps = apps.map((app) => (app.id === id ? { ...app, connected: on } : app)));
  });
  const test = vi.spyOn(api, "aiTest").mockResolvedValue();
  const container = document.createElement("div");
  root = createRoot(container);
  await act(async () => root.render(<ConnectView onBack={vi.fn()} />));
  const button = (label: string) => [...container.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label);

  await act(async () => button("Connect Cursor")!.click());
  expect(container.textContent).toContain("Restart cursor.");
  expect(test).toHaveBeenCalledOnce();
  // Its page notices when Cursor has started Swoop's server.
  apps = apps.map((app) => ({ ...app, used: app.connected }));
  await act(async () => new Promise((done) => setTimeout(done, 2100)));
  expect(container.textContent).toContain("Cursor found Swoop.");
  await act(async () => button("Connect Codex")!.click());
  expect(connect.mock.calls).toEqual([["cursor", true], ["codex", true]]);
  expect(container.querySelector('[role="alert"]')!.textContent).toContain("Swoop left Codex's settings alone.");
  expect(button("Connect Codex")).toBeTruthy();

  await act(async () => button("Disconnect Cursor")!.click());
  expect(connect).toHaveBeenLastCalledWith("cursor", false);
  expect(button("Connect Cursor")).toBeTruthy();
});
