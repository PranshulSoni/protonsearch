import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { AgentStatus, AgentTask } from "../../bridge/types";
import { api } from "../../bridge/api";
import { plainError } from "./AgentChat";
import { SwoopCard } from "./SwoopCard";

vi.mock("../../bridge/api", () => ({
  api: {
    agentStart: vi.fn(async () => undefined),
    agentModels: vi.fn(async () => []),
    payUsage: vi.fn(async () => null),
    pickFiles: vi.fn(async () => ["C:\\Docs\\plan.docx"]),
    getSettings: vi.fn(async () => ({ agent: { enabled: true, model: null, provider: "openai" } })),
    updateSettings: vi.fn(async () => undefined),
  },
  isTauriRuntime: () => false,
}));
vi.mock("../../lib/plugins", () => ({ pluginContextForPai: async () => "" }));
vi.mock("../../app/agentRun", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../app/agentRun")>()),
  createAgentRunId: () => "run-1",
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const READY: AgentStatus = { state: "stopped", runtime: "pi", model: null, detail: null };
const LONG = "Tell me everything about this. ".repeat(12).trim();
const failed = {
  id: "run-1", parentId: null, title: "Tell me everything", promptSummary: LONG.slice(0, 199) + "…", state: "failed", createdAt: 0, startedAt: 0, endedAt: 1, updatedAt: 1,
  log: [], error: { code: "provider_error", message: "402 This request requires more credits" }, controls: {},
} as unknown as AgentTask;

let root: Root;
let el: HTMLDivElement;
beforeAll(() => {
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
  await show(<SwoopCard status={READY} tasks={[]} onChanged={vi.fn()} />);
  await click("Remind me");
  expect(box().value).toBe("Remind me to ");
  expect(document.activeElement).toBe(box());
  expect(api.agentStart).not.toHaveBeenCalled();
});

it("sends with Enter, attached files included, and sends the whole message again after a failure", async () => {
  await show(<SwoopCard status={READY} tasks={[]} onChanged={vi.fn()} />);
  await click("Add files");
  expect(el.textContent).toContain("plan.docx");
  await type(LONG);
  await act(async () => box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true })));
  expect(api.agentStart).not.toHaveBeenCalled();
  await act(async () => box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  const first = vi.mocked(api.agentStart).mock.calls[0];
  expect(first[0]).toMatchObject({ prompt: LONG, model: null, contextPaths: ["C:\\Docs\\plan.docx"] });
  await show(<SwoopCard status={READY} tasks={[failed]} onChanged={vi.fn()} />);
  expect(el.textContent).toContain("You're out of credit.");
  await click("Try again");
  expect(vi.mocked(api.agentStart).mock.calls[1]).toMatchObject([{ prompt: LONG, contextPaths: ["C:\\Docs\\plan.docx"] }, "run-1", expect.any(String)]);
});

it("offers pay as you go when there is no AI yet, and asks for credit when there is none", async () => {
  await show(<SwoopCard status={{ ...READY, state: "not_configured" }} tasks={[]} onChanged={vi.fn()} />);
  expect(el.textContent).toContain("Pay as you go");
  expect(box()).toBeNull();
  vi.mocked(api.payUsage).mockResolvedValue({ spent: 0, left: 5, hasCredit: false });
  await show(<SwoopCard status={{ ...READY, model: "openrouter/~anthropic/claude-haiku-latest" }} tasks={[]} onChanged={vi.fn()} />);
  expect(el.textContent).toContain("Add credit to start");
});

it("saves the AI picked with pay as you go as the default", async () => {
  vi.mocked(api.payUsage).mockResolvedValue({ spent: 0.42, left: 4.58, hasCredit: true });
  await show(<SwoopCard status={{ ...READY, model: "openrouter/~anthropic/claude-haiku-latest" }} tasks={[]} onChanged={vi.fn()} />);
  await click("Claude Haiku");
  expect(el.textContent).toContain("$0.42 this month");
  await click("Smart");
  expect(api.updateSettings).toHaveBeenCalledWith({ agent: { enabled: true, model: "openrouter/~anthropic/claude-sonnet-latest", provider: null } });
});

it("says what went wrong in plain words", () => {
  expect(plainError('402 {"error":{"message":"Insufficient credits"}}').fix).toBe("credit");
  expect(plainError("401 User not found.").fix).toBe("ai");
  expect(plainError("run cancelled by the host").text).toBe("Stopped.");
  expect(plainError("Something odd")).toEqual({ text: "Something odd" });
});
