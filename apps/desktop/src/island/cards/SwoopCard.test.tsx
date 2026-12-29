import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { AgentTask, AiSource, PluginInfo } from "../../bridge/types";
import { api } from "../../bridge/api";
import { ChatLog, plainError } from "./AgentChat";
import { SwoopCard } from "./SwoopCard";

const SOURCES = vi.hoisted((): AiSource[] => {
  const app = { app: true, fromEnv: false, site: null };
  return [
    { ...app, id: "claude-code", name: "Claude Code", state: "connected", models: [{ id: "claude-code/opus", detail: "For hard work", levels: ["low", "high", "max"] }] },
    { ...app, id: "codex", name: "Codex", state: "off", models: [] },
    { id: "opencode", name: "OpenCode Zen", state: "connected", app: false, fromEnv: true, site: null, models: [{ id: "opencode/glm-5.2", detail: null, levels: [] }] },
  ];
});
vi.mock("../../bridge/api", () => ({
  api: {
    agentStart: vi.fn(async () => undefined),
    agentTasks: vi.fn(async () => []),
    swoopAiSources: vi.fn(async () => SOURCES),
    swoopAiConnect: vi.fn(async () => undefined),
    pickFiles: vi.fn(async () => ["C:\\Docs\\plan.docx"]),
    pasteFiles: vi.fn(async () => ["C:\\Shots\\error.png"]),
    picture: vi.fn(async (path: string) => (path.endsWith(".png") ? "data:image/png;base64,AA==" : null)),
    getSettings: vi.fn(async () => ({ swoop: { model: "codex/gpt-6-luna", thinking: "ultra", apps: ["codex"] } })),
    updateSettings: vi.fn(async () => undefined),
    pluginsList: vi.fn(async () => []),
    pluginDraft: vi.fn(),
    pluginCreate: vi.fn(async () => []),
    pluginSetEnabled: vi.fn(async () => []),
    showIsland: vi.fn(async () => undefined),
  },
  isTauriRuntime: () => false,
}));
vi.mock("../../lib/plugins", () => ({ pluginContextForPai: async () => "" }));
vi.mock("../../app/agentRun", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../app/agentRun")>()),
  createAgentRunId: () => "run-1",
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const READY = { model: "codex/gpt-6-luna", thinking: "ultra" };
const LONG = "Tell me everything about this. ".repeat(12).trim();
const failed = {
  id: "run-1", parentId: null, title: "Tell me everything", promptSummary: LONG.slice(0, 199) + "…", state: "failed", createdAt: 0, startedAt: 0, endedAt: 1, updatedAt: 1,
  log: [], error: { code: "provider_error", message: "402 This request requires more credits" }, controls: {}, swoop: true,
} as unknown as AgentTask;

let root: Root;
let el: HTMLDivElement;
beforeAll(() => {
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
});
beforeEach(() => {
  localStorage.clear();
  el = document.body.appendChild(document.createElement("div"));
  root = createRoot(el);
});
afterEach(async () => {
  await act(async () => root.unmount());
  el.remove();
  vi.clearAllMocks();
});
const show = (ui: ReactNode) => act(async () => root.render(ui));
const click = (name: string) =>
  act(async () => [...el.querySelectorAll("button")].find((button) => button.ariaLabel === name || button.getAttribute("aria-label") === name || button.textContent?.includes(name))!.click());
const box = () => el.querySelector<HTMLTextAreaElement>('[aria-label="Message Swoop"]')!;
const type = (value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), value);
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });

it("starts a message from a suggestion without sending it", async () => {
  await show(<SwoopCard ai={READY} tasks={[]} onChanged={vi.fn()} />);
  await click("Remind me");
  expect(box().value).toBe("Remind me to ");
  expect(document.activeElement).toBe(box());
  expect(api.agentStart).not.toHaveBeenCalled();
});

it("sends with Enter, attached files included, and sends the whole message again after a failure", async () => {
  await show(<SwoopCard ai={READY} tasks={[]} onChanged={vi.fn()} />);
  await click("Add files");
  expect(el.textContent).toContain("plan.docx");
  await type(LONG);
  await act(async () => box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true })));
  expect(api.agentStart).not.toHaveBeenCalled();
  await act(async () => box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  const first = vi.mocked(api.agentStart).mock.calls[0];
  expect(first[0]).toMatchObject({ prompt: LONG, swoop: true, contextPaths: ["C:\\Docs\\plan.docx"] });
  await show(<SwoopCard ai={READY} tasks={[failed]} onChanged={vi.fn()} />);
  expect(el.textContent).toContain("out of credit");
  await click("Try again");
  expect(vi.mocked(api.agentStart).mock.calls[1]).toMatchObject([{ prompt: LONG, contextPaths: ["C:\\Docs\\plan.docx"] }, "run-1", expect.any(String)]);
});

it("attaches what is pasted, leaves pasted text alone, and sends files without words", async () => {
  await show(<SwoopCard ai={READY} tasks={[]} onChanged={vi.fn()} />);
  const paste = async (...types: string[]) => {
    const event = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { types } });
    await act(async () => box().dispatchEvent(event));
    return event.defaultPrevented;
  };
  expect(await paste("text/plain", "Files")).toBe(false);
  expect(api.pasteFiles).not.toHaveBeenCalled();
  expect(await paste("Files")).toBe(true);
  expect(el.textContent).toContain("error.png");
  expect(el.querySelector("li img")).not.toBeNull();
  await act(async () => box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  expect(vi.mocked(api.agentStart).mock.calls[0][0]).toMatchObject({ prompt: "Go through this.", contextPaths: ["C:\\Shots\\error.png"] });
});

it("asks for an AI when there is none, and connects one with a click", async () => {
  const onChanged = vi.fn();
  await show(<SwoopCard ai={{ model: null, thinking: null }} tasks={[]} onChanged={onChanged} />);
  expect(box()).toBeNull();
  expect(el.textContent).toContain("From this PC's environment");
  await click("Connect Codex");
  expect(api.swoopAiConnect).toHaveBeenCalledWith("codex", true);
  expect(onChanged).toHaveBeenCalled();
});

it("sorts models by where they come from, and saves the pick with a level it has", async () => {
  await show(<SwoopCard ai={READY} tasks={[]} onChanged={vi.fn()} />);
  await click("GPT 6 Luna");
  expect(el.querySelector('[role="listbox"]')!.textContent).toBe("Claude CodeClaude OpusFor hard workOpenCode ZenGLM 5.2");
  await click("Claude Opus");
  expect(api.updateSettings).toHaveBeenLastCalledWith({ swoop: { model: "claude-code/opus", thinking: "low", apps: ["codex"] } });
  await click("Max");
  expect(api.updateSettings).toHaveBeenLastCalledWith({ swoop: { model: "claude-code/opus", thinking: "max", apps: ["codex"] } });
  await click("GLM 5.2");
  expect(api.updateSettings).toHaveBeenLastCalledWith({ swoop: { model: "opencode/glm-5.2", thinking: null, apps: ["codex"] } });
  expect(el.querySelector('[aria-label="Reasoning"]')).toBeNull();
});

it("says what went wrong in plain words", () => {
  expect(plainError('402 {"error":{"message":"Insufficient credits"}}').fix).toBe(true);
  expect(plainError("401 User not found.").fix).toBe(true);
  expect(plainError("run cancelled by the host").text).toBe("Stopped.");
  expect(plainError("Something odd")).toEqual({ text: "Something odd" });
});

it("offers to update a card the user already has, and remembers what was added", async () => {
  const mine = { manifest: { id: "water", name: "Water", permissions: [], card: "card.html" }, enabled: true, issues: [] } as unknown as PluginInfo;
  const made = (id: string) => ({ ...failed, id, state: "completed", error: null, answer: 'Done.\n@pai {"do":"create_plugin","folder":"C:\\\\work\\\\water"}' }) as unknown as AgentTask;
  const chat = (...ids: string[]) => show(<ChatLog key={ids.join()} thread={ids.map(made)} onReply={vi.fn()} />);
  vi.mocked(api.pluginCreate).mockResolvedValue([mine]);
  const draft = { id: "water", name: "Water", changes: "", update: false };
  vi.mocked(api.pluginDraft).mockResolvedValue(draft);
  await chat("a");
  expect(el.textContent).toContain("New card");
  await click("Add card");
  expect(api.pluginCreate).toHaveBeenCalledOnce();
  expect(el.textContent).toContain("On your island");
  vi.mocked(api.pluginsList).mockResolvedValue([mine]);
  vi.mocked(api.pluginDraft).mockResolvedValue({ ...draft, changes: "Bigger numbers", update: true });
  // Opened again it is still added, and only the newest version of a card is offered.
  await chat("a");
  expect(el.textContent).toContain("On your island");
  await chat("a", "b");
  expect(el.textContent).toContain("Water: a newer version is below.");
  expect(el.textContent).not.toContain("On your island");
  expect(el.textContent).toContain("Bigger numbers");
  await click("Update card");
  expect(api.pluginCreate).toHaveBeenCalledTimes(2);
  expect(el.textContent).not.toContain("Update card");
  vi.mocked(api.pluginsList).mockResolvedValue([]);
});
