import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { AgentStatus, AgentTask, AiSource } from "../../bridge/types";
import { api } from "../../bridge/api";
import { AgentsCard } from "./AgentsCard";

const SOURCES = vi.hoisted((): AiSource[] => {
  const app = { app: true, fromEnv: false, site: null };
  return [
    { ...app, id: "claude-code", name: "Claude Code", state: "connected", models: ["fable", "opus", "sonnet"].map((id) => ({ id: `claude-code/${id}`, detail: null, levels: ["low", "high"] })) },
    { ...app, id: "codex", name: "Codex", state: "sign_in", models: [] },
    { id: "opencode", name: "OpenCode Zen", state: "connected", app: false, fromEnv: true, site: null, models: [{ id: "opencode/gpt-5.4", detail: null, levels: [] }, { id: "opencode/claude-haiku-5-5", detail: null, levels: ["off", "high"] }] },
  ];
});
const AGENT = vi.hoisted(() => ({ enabled: false, provider: "opencode", model: "gpt-5.4", thinking: null, allowWrites: true }));
vi.mock("../../bridge/api", () => ({
  api: {
    agentStart: vi.fn(async () => undefined),
    agentDelete: vi.fn(async () => undefined),
    agentRename: vi.fn(async () => undefined),
    agentCancel: vi.fn(async () => undefined),
    swoopAiSources: vi.fn(async () => SOURCES),
    swoopAiSignIn: vi.fn(async () => undefined),
    getSettings: vi.fn(async () => ({ agent: AGENT })),
    updateSettings: vi.fn(async () => undefined),
  },
  isTauriRuntime: () => false,
}));
vi.mock("../../app/agentRun", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../app/agentRun")>()),
  buildAgentRunRequest: (runId: string, prompt: string, model?: string | null, thinking?: string | null) => ({ runId, prompt, model: model ?? null, thinking: thinking ?? null }),
  createAgentRunId: () => "run-1",
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RUNNING: AgentStatus = { state: "running", runtime: "pi", model: "claude-code/opus", thinking: "high", detail: null };

function task(overrides: Partial<AgentTask> = {}): AgentTask {
  return {
    id: "t1",
    runtime: "pi",
    runtimeVersion: null,
    parentId: null,
    title: "Summarize inbox",
    promptSummary: "Reads 12 threads",
    state: "running",
    progress: { kind: "determinate", fraction: 0.72 },
    createdAt: 0,
    startedAt: 0,
    endedAt: null,
    updatedAt: 0,
    log: [],
    error: null,
    permissions: { requested: [], granted: ["read"], denied: [], pending: null, readOnly: true },
    writeAccess: false,
    controls: { canCancel: true, canPause: true, canResume: false, canRetry: false },
    restarts: [],
    model: null,
    ...overrides,
  };
}

const FAILED = task({
  id: "t2",
  title: "Index docs",
  state: "failed",
  progress: { kind: "indeterminate", fraction: null },
  error: { code: "rate", message: "Rate limited" },
  controls: { canCancel: false, canPause: false, canResume: true, canRetry: true },
});

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeAll(() => {
  Element.prototype.scrollIntoView = () => undefined; // jsdom has none
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }),
  });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.clearAllMocks();
});

async function mount(ui: ReactNode): Promise<HTMLDivElement> {
  const el = document.createElement("div");
  document.body.appendChild(el);
  host = el;
  root = createRoot(el);
  const r = root;
  await act(async () => r.render(ui));
  return el;
}

function buttonWith(el: HTMLElement, text: string): HTMLButtonElement | undefined {
  return [...el.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.includes(text));
}

function setInput(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("AgentsCard", () => {
  it("offers every agent when none is set up, and hides the composer", async () => {
    const el = await mount(<AgentsCard status={{ ...RUNNING, state: "not_configured" }} tasks={[]} onPause={vi.fn()} onResume={vi.fn()} />);
    expect(el.querySelector("form")).toBeNull();
    expect(api.swoopAiSources).toHaveBeenCalledWith(true);
    await act(async () => el.querySelector<HTMLButtonElement>('button[aria-label="Sign in Codex"]')!.click());
    expect(api.swoopAiSignIn).toHaveBeenCalledWith("codex");
    await act(async () => el.querySelector<HTMLButtonElement>('button[aria-label="Use Claude Code"]')!.click());
    // Agents run from now on, on that app's model in the middle.
    expect(api.updateSettings).toHaveBeenCalledWith({ agent: { ...AGENT, enabled: true, provider: null, model: "claude-code/opus", thinking: "low" } });
  });

  it("marks each agent with a status dot and shows no task count", async () => {
    const el = await mount(<AgentsCard status={RUNNING} tasks={[task(), FAILED]} onPause={vi.fn()} onResume={vi.fn()} />);
    expect(el.querySelector('[role="img"][aria-label="Working"]')).not.toBeNull();
    expect(el.querySelector('[role="img"][aria-label="Failed"]')).not.toBeNull();
    expect(el.textContent).not.toContain("tasks");
  });

  it("creates a new agent from the composer and reloads the list", async () => {
    const onChanged = vi.fn();
    const el = await mount(
      <AgentsCard status={RUNNING} tasks={[]} onPause={vi.fn()} onResume={vi.fn()} onChanged={onChanged} />,
    );
    await act(async () => setInput(el.querySelector<HTMLTextAreaElement>('textarea[aria-label="Give an agent a task"]')!, "Summarize notes"));
    await act(async () => el.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click());
    expect(api.agentStart).toHaveBeenCalledWith({ runId: "run-1", prompt: "Summarize notes", model: null, thinking: null, contextPaths: [] }, null);
    expect(onChanged).toHaveBeenCalled();
  });

  it("shows commands, web searches and file edits as steps", async () => {
    const log = [
      "tool: powershell · Get-Date",
      "tool: powershell · Invoke-WebRequest https://lite.duckduckgo.com/lite/?q=rust+news",
      "tool: edit · C:/src/f.txt · +2 -1",
      "tool: edit · C:/data/agent/memory.md · +1 -0",
      "tool powershell ok",
    ].map((message) => ({ level: "info" as const, message, at: 0 }));
    const el = await mount(<AgentsCard status={RUNNING} tasks={[task({ log })]} onPause={vi.fn()} onResume={vi.fn()} />);
    await act(async () => buttonWith(el, "Summarize inbox")!.click());
    const steps = el.querySelector('[aria-label="Steps"]')!;
    expect(steps.children).toHaveLength(4);
    expect(steps.textContent).toContain("Updated memory");
    expect(steps.textContent).toContain("Get-Date");
    expect(steps.textContent).toContain("Searched the web: rust news");
    expect(steps.textContent).toContain("Edited f.txt");
  });

  it("opens an agent to chat, continues its thread and deletes it", async () => {
    const followUp = task({ id: "t3", parentId: "t2", promptSummary: "And now?", state: "completed", answer: "All done.", createdAt: 5 });
    const el = await mount(<AgentsCard status={RUNNING} tasks={[FAILED, followUp]} onPause={vi.fn()} onResume={vi.fn()} />);
    await act(async () => buttonWith(el, "Index docs")!.click());
    expect(el.textContent).toContain("The AI is busy.");
    expect(el.textContent).toContain("All done.");
    await act(async () => setInput(el.querySelector<HTMLTextAreaElement>('textarea[aria-label="Reply"]')!, "Try again"));
    await act(async () => el.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click());
    expect(api.agentStart).toHaveBeenCalledWith({ runId: "run-1", prompt: "Try again", model: null, thinking: null, contextPaths: [] }, "t2");
    await act(async () => el.querySelector<HTMLButtonElement>('button[aria-label="Delete agent"]')!.click());
    expect(api.agentDelete).toHaveBeenCalledWith("t2");
  });

  it("chooses the agent, its model and how much it thinks", async () => {
    const el = await mount(<AgentsCard status={RUNNING} tasks={[]} onPause={vi.fn()} onResume={vi.fn()} />);
    const saved = () => vi.mocked(api.updateSettings).mock.lastCall![0].agent;
    await act(async () => buttonWith(el, "Claude Opus")!.click());
    expect(el.querySelector('[role="radio"][aria-checked="true"]')!.textContent).toContain("Claude Code");
    await act(async () => buttonWith(el, "Claude Sonnet")!.click());
    expect(saved()).toMatchObject({ model: "claude-code/sonnet", thinking: "high" });
    await act(async () => buttonWith(el.querySelector('[aria-label="Reasoning"]')!, "Low")!.click());
    expect(saved()).toMatchObject({ model: "claude-code/sonnet", thinking: "low" });
    // The keys start on a quick model; one without levels has none to choose.
    await act(async () => buttonWith(el, "My API keys")!.click());
    expect(saved()).toMatchObject({ model: "opencode/claude-haiku-5-5", provider: null });
    await act(async () => buttonWith(el, "GPT 5.4")!.click());
    expect(saved()).toMatchObject({ model: "opencode/gpt-5.4", thinking: null });
    expect(el.querySelector('[aria-label="Reasoning"]')).toBeNull();
  });

  it("keeps an unsent task when the island closes", async () => {
    const card = <AgentsCard status={RUNNING} tasks={[]} onPause={vi.fn()} onResume={vi.fn()} />;
    const box = (el: HTMLElement) => el.querySelector<HTMLTextAreaElement>('textarea[aria-label="Give an agent a task"]')!;
    const el = await mount(card);
    await act(async () => setInput(box(el), "Half a thought"));
    await act(async () => root?.unmount());
    el.remove();
    expect(box(await mount(card)).value).toBe("Half a thought");
  });

  it("stops a working agent from the list", async () => {
    const el = await mount(<AgentsCard status={RUNNING} tasks={[task()]} onPause={vi.fn()} onResume={vi.fn()} />);
    await act(async () => el.querySelector<HTMLButtonElement>('button[aria-label="Stop Summarize inbox"]')!.click());
    expect(api.agentCancel).toHaveBeenCalledWith("t1");
  });

  it("renames an agent from its chat header", async () => {
    const el = await mount(<AgentsCard status={RUNNING} tasks={[FAILED]} onPause={vi.fn()} onResume={vi.fn()} />);
    await act(async () => buttonWith(el, "Index docs")!.click());
    await act(async () => el.querySelector<HTMLButtonElement>('button[aria-label="Rename agent"]')!.click());
    const input = el.querySelector<HTMLInputElement>('input[aria-label="Agent title"]')!;
    expect(input.value).toBe("Index docs");
    await act(async () => setInput(input, "Reindex docs"));
    await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(api.agentRename).toHaveBeenCalledWith("t2", "Reindex docs");
  });
});
