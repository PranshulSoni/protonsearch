import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import * as app from "../../App";
import { api } from "../../bridge/api";
import type { Account, PluginInfo } from "../../bridge/types";
import AccountView from "./AccountView";
import PublishPlugin, { publishState } from "./PublishPlugin";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const plugin = (run: string[] = []): PluginInfo => ({
  manifest: { id: "moon", name: "Moon", version: "1.0.0", description: "Shows tonight's moon.", author: "", apiVersion: 1, permissions: [], config: [], dependencies: {}, card: "card.html", run },
  builtin: false, enabled: true, runnable: true, issues: [], config: {},
});
const nobody: Account = { person: null, canSignIn: true, sent: {} };
const alex: Account = { ...nobody, person: { login: "alex", name: "Alex", picture: "" } };

async function show(page: ReactNode, account: Account) {
  vi.spyOn(app, "useApp").mockReturnValue({ settings: { userName: "Mira" }, updateSettings: vi.fn() } as never);
  vi.spyOn(api, "pluginsList").mockResolvedValue([plugin()]);
  vi.spyOn(api, "pluginStoreList").mockResolvedValue([]);
  vi.spyOn(api, "account").mockResolvedValue(account);
  const container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root.render(page));
  const button = (label: string) => [...container.querySelectorAll("button")].find((item) => item.textContent === label)!;
  return { container, button };
}
async function choose(container: HTMLElement, category: string) {
  await act(async () => {
    const select = container.querySelector("select")!;
    select.value = category;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () => container.querySelector("form")!.requestSubmit());
}

it("sends a plugin for review once everything people see is filled in", async () => {
  const publish = vi.spyOn(api, "pluginPublish").mockResolvedValue({ file: null, url: "https://github.com/x/issues/7" });
  const opened = vi.spyOn(api, "openResult").mockResolvedValue({ ok: true, message: "" });
  const { container, button } = await show(<PublishPlugin id="moon" onNavigate={vi.fn()} />, alex);
  expect(container.querySelector(".publish-preview")!.textContent).toContain("By Alex.");
  await act(async () => button("Beta").click());
  await act(async () => container.querySelector("form")!.requestSubmit());
  expect(publish, "a category is required").not.toHaveBeenCalled();
  await choose(container, "Fun");
  expect(publish).toHaveBeenCalledWith("moon", { name: "Moon", description: "Shows tonight's moon.", author: "Alex", category: "Fun", version: "1.0.0-beta.1", notes: "", icon: null, photo: null });
  expect(container.textContent).toContain("Sent for review");
  expect(opened, "nothing opens by itself").not.toHaveBeenCalled();
});

it("hands over to the GitHub page without an account", async () => {
  vi.spyOn(api, "pluginPublish").mockResolvedValue({ file: "C:\\moon.json", url: "https://github.com/x" });
  const opened = vi.spyOn(api, "openResult").mockResolvedValue({ ok: true, message: "" });
  const { container, button } = await show(<PublishPlugin id="moon" onNavigate={vi.fn()} />, nobody);
  expect(button("Continue on GitHub")).toBeTruthy();
  await choose(container, "Fun");
  expect(opened.mock.calls.map(([action]) => action.type)).toEqual(["open_url", "reveal_path"]);
  expect(container.querySelector('[role="status"]')?.textContent).toContain("Drag the file");
});

it("says where each plugin is", () => {
  const sent = { name: "Moon", description: "", category: "Fun", version: "1.1.0", icon: null, photo: null, url: "https://github.com/x" };
  expect(publishState(plugin())).toBe("Only on this PC");
  expect(publishState(plugin(["python", "app.py"]))).toContain("own program");
  expect(publishState(plugin(), { ...sent, url: "" })).toContain("Finish");
  expect(publishState(plugin(), sent, "1.0.0")).toBe("Version 1.1.0 is waiting for review");
  expect(publishState(plugin(), sent, "1.1.0")).toBe("In the Store, version 1.1.0");
});

it("signs in with a code and says when that didn't work", async () => {
  vi.spyOn(api, "accountSignIn").mockResolvedValue({ code: "WDJB-MJHT", url: "https://github.com/login/device" });
  const { container, button } = await show(<AccountView onNavigate={vi.fn()} />, nobody);
  await act(async () => button("Sign in").click());
  expect(container.querySelector("output")!.textContent).toBe("WDJB-MJHT");
  await act(async () => void window.dispatchEvent(new CustomEvent("account:changed", { detail: "The code expired. Try again." })));
  expect(container.querySelector('[role="alert"]')!.textContent).toContain("expired");
  vi.spyOn(api, "account").mockResolvedValue(alex);
  await act(async () => void window.dispatchEvent(new CustomEvent("account:changed", { detail: null })));
  expect(container.textContent).toContain("Signed in as alex");
  expect(container.querySelector('[role="alert"]')).toBeNull();
});
