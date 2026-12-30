import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../bridge/api";
import type { AiApp } from "../../bridge/types";
import * as pai from "../paiActions";
import ConnectView from "./ConnectView";
import { MakeWithAi } from "./MakeWithAi";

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
  await act(async () => root.render(<ConnectView onBack={vi.fn()} onFile={vi.fn()} />));
  const button = (label: string) => [...container.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label);

  await act(async () => [...container.querySelectorAll<HTMLElement>('[role="radio"]')].find((one) => one.textContent!.includes("Use MCP plugin"))!.click());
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

it("sends what the user describes to Swoop's AI", async () => {
  const ask = vi.spyOn(pai, "runPaiAction").mockResolvedValue(undefined as never);
  vi.spyOn(api, "swoopAiStatus").mockResolvedValue({ model: null, thinking: null });
  const container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root.render(<MakeWithAi what="theme" />));
  expect(container.textContent).toContain("connect an AI first");
  const make = () => container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  expect(make().disabled).toBe(true);
  // An idea fills the box; nothing is sent until the user says so.
  await act(async () => [...container.querySelectorAll("button")].find((one) => one.textContent!.startsWith("Rainy Tokyo"))!.click());
  expect(ask).not.toHaveBeenCalled();
  await act(async () => make().click());
  expect(ask).toHaveBeenCalledWith({ do: "card", card: "swoop", draft: "Make a theme: Rainy Tokyo at night, pink neon", send: true });
});
