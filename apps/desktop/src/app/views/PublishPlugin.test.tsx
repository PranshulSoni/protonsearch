import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import * as app from "../../App";
import { api } from "../../bridge/api";
import type { Account, PluginInfo, SentPlugin } from "../../bridge/types";
import AccountView from "./AccountView";
import DeveloperView from "./DeveloperView";
import PluginFile from "./PluginFile";
import PublishPlugin, { likelyCategory, publishState, PublishRow } from "./PublishPlugin";
import ReviewPlugin from "./ReviewPlugin";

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
const nobody: Account = { id: "", sent: {}, reviewer: false, waiting: [] };
const moon: SentPlugin = { name: "Moon", description: "Shows tonight's moon.", category: "Fun", version: "1.0.0", icon: null, photo: null, state: "waiting", reason: "" };

async function show(page: ReactNode, account: Account, photo?: string) {
  vi.spyOn(app, "useApp").mockReturnValue({ settings: { userName: "Mira" }, updateSettings: vi.fn() } as never);
  vi.spyOn(api, "pluginsList").mockResolvedValue([{ ...plugin(), manifest: { ...plugin().manifest, photo } }]);
  vi.spyOn(api, "pluginStoreList").mockResolvedValue([]);
  vi.spyOn(api, "account").mockResolvedValue(account);
  vi.spyOn(api, "accountCheck").mockResolvedValue();
  const container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root.render(page));
  const button = (label: string) => [...container.querySelectorAll("button")].find((item) => item.textContent === label)!;
  return { container, button };
}

it("publishes a finished card with one click", async () => {
  const publish = vi.spyOn(api, "pluginPublish").mockResolvedValue();
  const go = vi.fn();
  const { container, button } = await show(<PublishPlugin id="moon" onNavigate={go} />, nobody, "data:image/webp;base64,AAAA");
  expect(container.querySelector(".publish-preview")!.textContent).toContain("By Mira.");
  expect(container.querySelector("details")!.open, "nothing is missing").toBe(false);
  await act(async () => button("Publish").click());
  expect(publish).toHaveBeenCalledWith("moon", { name: "Moon", description: "Shows tonight's moon.", author: "Mira", category: "Information", version: "1.0.0", notes: "", icon: null, photo: null });
  expect(container.textContent).toContain("Moon is on its way");
  await act(async () => button("Done").click());
  expect(go).toHaveBeenCalledWith("account");
});

it("shows what is missing, why it was refused, and offers the next version of one in the Store", async () => {
  const { container } = await show(<PublishPlugin id="moon" onNavigate={vi.fn()} />, { ...nobody, sent: { moon: { ...moon, state: "refused", reason: "Too bright." } } });
  expect(container.querySelector("details")!.open, "it has no picture").toBe(true);
  expect(container.textContent).toContain("Too bright.");
  await act(async () => root.unmount());
  const live = await show(<PublishPlugin id="moon" onNavigate={vi.fn()} />, { ...nobody, sent: { moon: { ...moon, state: "live" } } });
  expect(live.container.querySelector<HTMLInputElement>('[aria-label="Version"]')!.value).toBe("1.0.1");
  expect(live.button("Publish update")).toBeTruthy();
});

it("guesses the category", () => {
  const guess = (name: string, description = "") => likelyCategory({ name, description });
  expect([guess("Tea Timer"), guess("Fan Speed"), guess("YouTube Time"), guess("Latest", "The newest headlines")]).toEqual(["Home", "System", "Media", "Other"]);
});

it("says where each plugin is", () => {
  expect(publishState()).toBe("Only on this PC");
  expect(publishState({ ...moon, state: "" })).toBe("Only on this PC");
  expect(publishState({ ...moon, version: "1.1.0" }, "1.0.0")).toBe("Version 1.1.0 is waiting for review");
  expect(publishState({ ...moon, state: "live" })).toBe("In the Store, version 1.0.0");
  expect(publishState({ ...moon, state: "refused", reason: "Too bright." }, "0.9.0")).toBe("Needs a change: Too bright.");
});

it("saves a plugin with its own program as one file, and says why when it can't", async () => {
  const save = vi.spyOn(api, "pluginSave").mockRejectedValueOnce("Its program stops.").mockResolvedValue("C:\\moon.swoop");
  const { container, button } = await show(<PublishRow plugin={plugin(["python", "app.py"])} onPublish={vi.fn()} />, nobody);
  expect(button("Publish").disabled).toBe(false);
  await act(async () => button("Save").click());
  expect(container.querySelector('[role="alert"]')!.textContent).toBe("Its program stops.");
  await act(async () => button("Save").click());
  expect(save).toHaveBeenLastCalledWith("moon");
  expect(container.textContent).toContain("It's in your Downloads");
  expect(button("Show it")).toBeTruthy();
});

it("shows what an opened file may do before it is added", async () => {
  const file = { manifest: plugin(["python", "app.py"]).manifest, size: 90_000_000, installedVersion: null };
  vi.spyOn(api, "pluginFile").mockResolvedValue(file);
  const add = vi.spyOn(api, "pluginFileInstall").mockResolvedValue([]);
  const go = vi.fn();
  const { container, button } = await show(<PluginFile onNavigate={go} />, nobody);
  expect(container.textContent).toContain("full access to your PC");
  expect(add).not.toHaveBeenCalled();
  await act(async () => button("Add to Swoop").click());
  expect(add).toHaveBeenCalledOnce();
  expect(go).toHaveBeenCalledWith("plugin:moon");
});

it("shows the Store's owner what waits, its code, and takes a yes or a reason", async () => {
  const waiting = [{ id: "r1", plugin: "moon", version: "1.0.0", name: "Moon", created_at: "2026-12-30T08:00:00Z", stranger: true }];
  const go = vi.fn();
  const account = await show(<DeveloperView onNavigate={go} />, { ...nobody, reviewer: true, waiting });
  await act(async () => account.button("Look at it").click());
  expect(go).toHaveBeenCalledWith("review:r1");
  await act(async () => root.unmount());

  vi.spyOn(api, "reviewOpen").mockResolvedValue({ manifest: plugin(["python", "app.py"]).manifest, category: "Fun", notes: "", files: { "app.py": "print(1)" }, bundle: [["tool.exe", 2048]], problems: [], listed: null, installed: null });
  const tried = vi.spyOn(api, "reviewTry").mockResolvedValue();
  const decide = vi.spyOn(api, "reviewDecide").mockRejectedValueOnce("GitHub didn't take it.").mockResolvedValue();
  const { container, button } = await show(<ReviewPlugin id="r1" onNavigate={go} />, { ...nobody, reviewer: true, waiting });
  expect(container.querySelector('[role="alert"]')!.textContent).toContain("Someone else published");
  for (const text of ["print(1)", "tool.exe", "Everything: it runs its own program"]) expect(container.textContent).toContain(text);
  await act(async () => button("Try it").click());
  expect(tried).toHaveBeenCalledWith("r1");
  expect(container.textContent).toContain("It's on your island now.");
  await act(async () => button("Accept").click());
  expect(decide).toHaveBeenLastCalledWith("r1", null);
  expect(container.textContent).toContain("GitHub didn't take it.");
  await act(async () => button("Reject").click());
  expect(button("Reject it").disabled, "a reason is needed").toBe(true);
  await act(async () => {
    const box = container.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "Too bright.");
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => button("Reject it").click());
  expect(decide).toHaveBeenLastCalledWith("r1", "Too bright.");
  expect(go).toHaveBeenLastCalledWith("developer");
});

it("keeps reviewing out of the normal app", async () => {
  const waiting = [{ id: "r1", plugin: "moon", version: "1.0.0", name: "Sun", created_at: "2026-12-30T08:00:00Z", stranger: false }];
  const { container } = await show(<AccountView onNavigate={vi.fn()} />, { ...nobody, reviewer: true, waiting });
  expect(container.textContent).toContain("Your plugins");
  expect(container.textContent).not.toContain("Sun");
});

it("tries a folder, says when a save didn't work, and shows a plugin's log", async () => {
  vi.spyOn(api, "devTrying").mockResolvedValue(null);
  vi.spyOn(api, "pickFolder").mockResolvedValue("C:\\tide");
  const tried = vi.spyOn(api, "devTry").mockResolvedValue();
  vi.spyOn(api, "devLog").mockResolvedValue([false, ["Stopped: no key"]]);
  const { container, button } = await show(<DeveloperView onNavigate={vi.fn()} />, { ...nobody, id: "abc" });
  expect(container.querySelector("code")!.textContent, "how to become a reviewer").toBe("abc");
  await act(async () => button("Pick folder").click());
  expect(tried).toHaveBeenLastCalledWith("C:\\tide");
  await act(async () => void window.dispatchEvent(new CustomEvent("developer:tried", { detail: { error: "card.html is missing." } })));
  expect(container.querySelector('[role="alert"]')!.textContent).toContain("card.html is missing.");
  await act(async () => button("Stop").click());
  expect(tried).toHaveBeenLastCalledWith(null);
  await act(async () => {
    const log = container.querySelector<HTMLDetailsElement>(".dev-log")!;
    log.open = true;
    log.dispatchEvent(new Event("toggle"));
  });
  expect(container.querySelector("pre")!.textContent).toBe("Stopped: no key");
});
