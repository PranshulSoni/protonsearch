import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ArrowLeft, ArrowUp, Bot, Brain, Check, ChevronDown, FilePen, Globe, SquareTerminal, Pause, Pencil, Play, Trash2 } from "lucide-react";
import { api } from "../../bridge/api";
import type { AgentModel, AgentStatus, AgentTask, AgentTaskRuntime, AgentTaskState } from "../../bridge/types";
import { buildAgentRunRequest, createAgentRunId, DEFAULT_AGENT_MODEL, THINKING_LEVELS } from "../../app/agentRun";
import { cn } from "@/lib/utils";
import { ScrollArea } from "@/components/ui/scroll-area";
import { HighlightRow } from "../ui/HighlightList";
import { CardEmpty, CardHeader } from "./CardChrome";
// Markdown pulls in react-markdown + KaTeX; load it only when an answer is shown.
const Markdown = lazy(() => import("./Markdown").then((m) => ({ default: m.Markdown })));
import { autoRunnable, describePai, parsePai, runPaiAction, runPaiActions } from "../../app/paiActions";
import { Pane, iconButton } from "./controlsShared";

// Red = failed, pulsing orange = working, green = done.
const STATE: Record<AgentTaskState, { label: string; dot: string }> = {
  queued: { label: "Working", dot: "bg-warn animate-pulse" },
  running: { label: "Working", dot: "bg-warn animate-pulse" },
  completed: { label: "Done", dot: "bg-ok" },
  failed: { label: "Failed", dot: "bg-danger" },
  cancelled: { label: "Cancelled", dot: "bg-fg-3" },
  offline: { label: "Offline", dot: "bg-fg-3" },
};

const RUNTIME_TILE: Record<AgentTaskRuntime, string> = {
  pi: "Pi",
  pydantic: "Py",
  unknown: "?",
};

function StatusDot({ state }: { state: AgentTaskState }) {
  const { label, dot } = STATE[state];
  return <span role="img" aria-label={label} title={label} className={cn("size-2 shrink-0 rounded-full", dot)} />;
}

/** A thread is the task that started it plus the follow-ups sent from its chat, oldest first. */
function threadOf(root: AgentTask, tasks: AgentTask[]): AgentTask[] {
  return [root, ...tasks.filter((task) => task.parentId === root.id).sort((a, b) => a.createdAt - b.createdAt)];
}

function sameModel(a: AgentModel | null, b: AgentModel | null): boolean {
  return a?.provider === b?.provider && a?.id === b?.id;
}

type Picker = "model" | "thinking";

function Composer({
  placeholder,
  busy,
  models,
  model,
  onModel,
  thinking,
  onThinking,
  onSend,
}: {
  placeholder: string;
  busy: boolean;
  models: AgentModel[];
  model: AgentModel | null;
  onModel: (model: AgentModel | null) => void;
  thinking: string;
  onThinking: (level: string) => void;
  onSend: (text: string) => Promise<boolean>;
}) {
  const [text, setText] = useState("");
  const [picker, setPicker] = useState<Picker | null>(null);
  // The model list's filter, and the highlighted row that Enter picks.
  const [filter, setFilter] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const query = filter.trim().toLowerCase();
  const rows: { key: string; label: string; meta?: string; selected: boolean; pick: () => void }[] =
    picker === "thinking"
      ? ["", ...THINKING_LEVELS].map((level) => ({
          key: level || "auto",
          label: level ? level[0].toUpperCase() + level.slice(1) : "Auto",
          selected: level === thinking,
          pick: () => onThinking(level),
        }))
      : [null, ...models]
          .filter((option) => (option ? `${option.provider}/${option.id}`.toLowerCase().includes(query) : "default".includes(query)))
          .map((option) => ({
            key: option ? `${option.provider}/${option.id}` : "none",
            label: option?.id ?? "Default",
            meta: option?.provider,
            selected: sameModel(option, model),
            pick: () => onModel(option),
          }));
  const highlighted = Math.min(active, rows.length - 1);
  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  }, [highlighted]);
  const toggle = (next: Picker) => {
    setFilter("");
    setActive(0);
    setPicker((open) => (open === next ? null : next));
  };
  const pick = (index: number) => {
    rows[index]?.pick();
    setPicker(null);
  };
  const listKeys = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((index) => Math.min(Math.max(index + step, 0), rows.length - 1));
    } else if (event.key === "Enter" && rows.length > 0) {
      event.preventDefault();
      pick(highlighted);
    }
  };
  // Escape closes the open list only, not the chat behind it.
  const closeOnEscape = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    setPicker(null);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const value = text.trim();
    if (value && !busy && (await onSend(value))) setText("");
  };
  const chip =
    "flex h-7 shrink-0 items-center gap-1 rounded-[8px] px-2 text-[12px] text-fg-2 outline-none hover:bg-hi/10 hover:text-fg focus-visible:ring-2 focus-visible:ring-hi aria-expanded:bg-hi/10 aria-expanded:text-fg";
  return (
    <div className="flex flex-col gap-1.5">
      <form
        onSubmit={submit}
        className="flex flex-col gap-1 rounded-[14px] border border-line bg-raised p-1.5 pl-3 focus-within:border-hi/60"
      >
        <input
          aria-label={placeholder}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={placeholder}
          className="h-8 min-w-0 bg-transparent text-[13px] text-fg outline-none placeholder:text-fg-3"
        />
        <div className="-ml-1.5 flex items-center gap-1">
        <button
          type="button"
          aria-haspopup="listbox"
          aria-label="Model"
          aria-expanded={picker === "model"}
          onClick={() => toggle("model")}
          className={cn(chip, "max-w-[9rem]")}
        >
          <span className="truncate">{model?.id ?? "Default"}</span>
          <ChevronDown size={12} strokeWidth={2} aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-haspopup="listbox"
          aria-label="Thinking level"
          aria-expanded={picker === "thinking"}
          onClick={() => toggle("thinking")}
          className={chip}
        >
          <Brain size={13} strokeWidth={1.75} aria-hidden="true" />
          <span>{thinking ? thinking[0].toUpperCase() + thinking.slice(1) : "Auto"}</span>
          <ChevronDown size={12} strokeWidth={2} aria-hidden="true" />
        </button>
        <button
          type="submit"
          aria-label="Send"
          disabled={busy || !text.trim()}
          className="ml-auto grid size-7 shrink-0 place-items-center rounded-full bg-hi text-[#0b0d0e] outline-none focus-visible:ring-2 focus-visible:ring-hi disabled:opacity-40"
        >
          <ArrowUp size={15} strokeWidth={2} aria-hidden="true" />
        </button>
        </div>
      </form>
      {picker ? (
        <div
          role="listbox"
          aria-label={picker === "model" ? "Models" : "Thinking levels"}
          tabIndex={-1}
          onKeyDown={(event) => {
            closeOnEscape(event);
            if (picker === "thinking") listKeys(event);
          }}
          className="flex max-h-48 flex-col gap-1 rounded-[12px] border border-line bg-raised p-1 shadow-lg"
          ref={(node) => {
            if (node && picker === "thinking" && !node.contains(document.activeElement)) node.focus();
          }}
        >
          {picker === "model" ? (
            <input
              aria-label="Filter models"
              autoFocus
              value={filter}
              onChange={(event) => {
                setFilter(event.target.value);
                setActive(0);
              }}
              onKeyDown={listKeys}
              placeholder="Search models…"
              className="h-8 shrink-0 rounded-[8px] border-b border-line bg-transparent px-2.5 text-[12px] text-fg outline-none placeholder:text-fg-3"
            />
          ) : null}
          <div ref={listRef} className="flex min-h-0 flex-col gap-0.5 overflow-y-auto">
            {rows.map((row, index) => (
              <button
                key={row.key}
                type="button"
                role="option"
                aria-selected={row.selected}
                data-active={index === highlighted}
                onMouseEnter={() => setActive(index)}
                onClick={() => pick(index)}
                className="flex items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-[12px] text-fg outline-none aria-selected:text-hi data-[active=true]:bg-hi/10"
              >
                <span className="min-w-0 flex-1 truncate">{row.label}</span>
                {row.meta ? <span className="shrink-0 text-fg-3">{row.meta}</span> : null}
                <Check size={13} strokeWidth={2} aria-hidden="true" className={row.selected ? "shrink-0" : "invisible shrink-0"} />
              </button>
            ))}
            {rows.length === 0 ? <p className="px-2.5 py-1.5 text-[12px] text-fg-3">No matching models.</p> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Counts up from 0; each new value rolls in from below. */
function RollingCount({ value, sign, className }: { value: number; sign: string; className: string }) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (shown >= value) {
      if (shown > value) setShown(value);
      return;
    }
    const timer = window.setTimeout(() => setShown((n) => Math.min(value, n + Math.max(1, Math.ceil(value / 8)))), 45);
    return () => window.clearTimeout(timer);
  }, [shown, value]);
  return (
    <span className={cn("inline-flex overflow-hidden tabular-nums", className)}>
      {sign}
      <span key={shown} className="inline-block animate-in fade-in slide-in-from-bottom-2 duration-150 motion-reduce:animate-none">
        {shown}
      </span>
    </span>
  );
}

function PowerShellLogo() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4 shrink-0">
      <rect width="16" height="16" rx="3" fill="#2671be" />
      <path d="M4 4.5 8 8l-4 3.5" fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8.5 11.5H12" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

/** One "tool: name · detail" step as a chat row: command, file edit, web search or plain step. */
function ToolStep({ message }: { message: string }) {
  const [tool, ...rest] = message.slice("tool: ".length).split(" · ");
  const detail = rest.join(" · ");
  if (/memory\.md/i.test(detail)) {
    return (
      <li className="flex min-w-0 items-center gap-2">
        <Brain size={14} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-hi" />
        <span className="truncate">{tool === "read" ? "Checked memory" : "Updated memory"}</span>
      </li>
    );
  }
  if ((tool === "powershell" || tool === "bash") && /duckduckgo|bing\.com\/search|google\.com\/search/i.test(detail)) {
    const query = decodeURIComponent((detail.match(/[?&]q=([^"'&\s)]+)/)?.[1] ?? "").replace(/\+/g, " "));
    return (
      <li className="flex min-w-0 items-center gap-2">
        <Globe size={14} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-hi" />
        <span className="truncate">Searched the web{query ? `: ${query}` : ""}</span>
      </li>
    );
  }
  if (tool === "powershell" || tool === "bash") {
    return (
      <li className="flex min-w-0 items-center gap-2">
        {tool === "powershell" ? <PowerShellLogo /> : <SquareTerminal size={15} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />}
        <code className="truncate rounded-[6px] bg-raised px-1.5 py-0.5 font-mono text-[11px] text-fg-2">{detail || tool}</code>
      </li>
    );
  }
  const counts = detail.match(/^(.*) · \+(\d+) -(\d+)$/);
  if ((tool === "edit" || tool === "write") && counts) {
    const file = counts[1].split(/[\\/]/).pop();
    return (
      <li className="flex min-w-0 items-center gap-2" title={counts[1]}>
        <FilePen size={14} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
        <span className="truncate text-fg-2">{tool === "write" ? "Created" : "Edited"} {file}</span>
        <RollingCount value={Number(counts[2])} sign="+" className="text-ok" />
        <RollingCount value={Number(counts[3])} sign="-" className="text-danger" />
      </li>
    );
  }
  const verb: Record<string, string> = { read: "Read", ls: "Listed", find: "Found files in", grep: "Searched" };
  return <li className="truncate">{verb[tool] ? `${verb[tool]} ${detail}` : message}</li>;
}

/** Runs whose app actions already ran, so a re-render or reopen never repeats them. */
const ranActions = new Set<string>();

/** One exchange: the message, what Pi did, then its answer or error. */
function Turn({ task, onReply }: { task: AgentTask; onReply: (text: string) => void }) {
  const { speech, actions } = parsePai(task.answer ?? "");
  const [failed, setFailed] = useState<string | null>(null);
  // A run that just finished acts on the app once; older history only offers its chips.
  useEffect(() => {
    if (!actions.length || task.state !== "completed" || ranActions.has(task.id)) return;
    ranActions.add(task.id);
    if (Date.now() - (task.endedAt ?? 0) < 30_000) void runPaiActions(autoRunnable(actions));
  }, [task.id, task.state, task.endedAt, actions.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const working = task.state === "running" || task.state === "queued";
  const steps = task.log.filter((entry) => entry.level !== "error" && entry.message.startsWith("tool: "));
  return (
    <div className="flex flex-col gap-2">
      <p className="ml-10 self-end whitespace-pre-wrap rounded-[14px] bg-raised px-3 py-2 text-[13px] text-fg">
        {task.promptSummary || task.title}
      </p>
      {steps.length > 0 ? (
        <ol aria-label="Steps" className="flex flex-col gap-1.5 text-[12px] text-fg-3">
          {steps.map((entry, index) => (
            <ToolStep key={index} message={entry.message} />
          ))}
        </ol>
      ) : null}
      {working ? (
        <p className="flex items-center gap-2 text-[12px] text-fg-3">
          <span aria-hidden="true" className="size-1.5 rounded-full bg-warn animate-pulse" />
          Thinking…
        </p>
      ) : null}
      {speech ? (
        <Suspense fallback={<p className="whitespace-pre-wrap">{speech}</p>}>
          <Markdown text={speech} />
        </Suspense>
      ) : null}
      {actions.length ? (
        <div className="flex flex-wrap gap-1.5">
          {actions.map((action, index) => (
            <button
              key={index}
              type="button"
              onClick={() => void runPaiAction(action).then(() => setFailed(null), (reason) => setFailed(String(reason)))}
              className="rounded-full border border-line bg-raised px-2.5 py-1 text-[12px] text-fg-2 hover:text-fg"
            >
              {describePai(action)}
            </button>
          ))}
        </div>
      ) : null}
      {failed ? (
        <p role="alert" className="whitespace-pre-wrap text-[12px] text-danger">
          {failed}
          {failed.includes("breaks these rules") ? (
            <button
              type="button"
              onClick={() => {
                setFailed(null);
                onReply(`Swoop refused the plugin. Fix it and send the whole plugin again.\n${failed}`);
              }}
              className="mt-1.5 block rounded-full border border-line bg-raised px-2.5 py-1 text-fg-2 hover:text-fg"
            >
              Ask the agent to fix it
            </button>
          ) : null}
        </p>
      ) : null}
      {task.answer ? null : task.error ? (
        <p className="whitespace-pre-wrap text-[12px] text-danger">{task.error.message}</p>
      ) : null}
    </div>
  );
}

/**
 * The conversation, kept scrolled to the bottom: always after a new message, and
 * while new steps or answers arrive if the reader is already at the bottom.
 */
function ChatLog({ thread, onReply }: { thread: AgentTask[]; onReply: (text: string) => void }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const turns = useRef(thread.length);
  const content = thread.map((task) => `${task.id}:${task.state}:${task.log.length}:${task.answer?.length ?? 0}`).join("|");
  const viewport = () => wrapRef.current?.querySelector<HTMLElement>("[data-radix-scroll-area-viewport]") ?? null;
  useEffect(() => {
    const node = viewport();
    if (!node) return;
    const onScroll = () => {
      atBottom.current = node.scrollHeight - node.scrollTop - node.clientHeight < 32;
    };
    node.addEventListener("scroll", onScroll, { passive: true });
    return () => node.removeEventListener("scroll", onScroll);
  }, []);
  useLayoutEffect(() => {
    const node = viewport();
    const sent = thread.length > turns.current;
    turns.current = thread.length;
    if (node && (sent || atBottom.current)) {
      node.scrollTop = node.scrollHeight;
      atBottom.current = true;
    }
  }, [content, thread.length]);
  return (
    <div ref={wrapRef} className="flex min-h-0 flex-1 flex-col">
      <ScrollArea className="min-h-0 flex-1">
        <div role="log" aria-label="Conversation" className="flex flex-col gap-4 pr-2">
          {thread.map((task) => (
            <Turn key={task.id} task={task} onReply={onReply} />
          ))}
        </div>
      </ScrollArea>
    </div>
  );
}

function AgentRow({
  thread,
  active,
  onHover,
  onOpen,
  onDelete,
}: {
  thread: AgentTask[];
  active: boolean;
  onHover: (id: string) => void;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const root = thread[0];
  const last = thread[thread.length - 1];
  return (
    <HighlightRow layoutId="agent-roster-highlight" active={active} onHover={() => onHover(root.id)} className="rounded-[10px]">
      <div className="group flex items-center gap-1 pr-1">
        <button
          type="button"
          onClick={() => onOpen(root.id)}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-[10px] px-2.5 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-hi"
        >
          <span
            aria-hidden="true"
            className="grid size-8 shrink-0 place-items-center rounded-[10px] border border-line bg-raised text-[11px] font-semibold text-fg-2"
          >
            {RUNTIME_TILE[root.runtime]}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-2">
              <span className="truncate text-[13px] font-medium text-fg">{root.title}</span>
              <StatusDot state={last.state} />
            </span>
            <span className="block truncate text-[12px] text-fg-3">
              {(last.answer && parsePai(last.answer).speech) || last.error?.message || last.promptSummary}
            </span>
          </span>
        </button>
        <button
          type="button"
          aria-label={`Delete ${root.title}`}
          onClick={() => onDelete(root.id)}
          className={cn(iconButton, "size-8 shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100")}
        >
          <Trash2 size={15} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
    </HighlightRow>
  );
}

export function AgentsCard({
  status,
  tasks,
  onPause,
  onResume,
  onChanged,
}: {
  status: AgentStatus | null;
  tasks: AgentTask[];
  onPause: (taskId: string) => void;
  onResume: (taskId: string) => void;
  /** Reload the task list after a start or delete, so the change shows at once. */
  onChanged?: () => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The title being edited in the chat header; null when not renaming.
  const [renameDraft, setRenameDraft] = useState<string | null>(null);
  // Enter or Escape unmounts the input, which can fire one more blur; the first end wins.
  const renameEnded = useRef(true);
  // Models Pi can run, read when the card opens.
  const [models, setModels] = useState<AgentModel[]>([]);
  const [model, setModel] = useState<AgentModel | null>(() => {
    const [provider, id] = DEFAULT_AGENT_MODEL.split("/");
    return { provider, id };
  });
  // "" leaves the level to settings.
  const [thinking, setThinking] = useState("");
  useEffect(() => {
    let current = true;
    api.agentModels().then(
      (list) => {
        if (current) setModels(list);
      },
      () => {
        if (current) setModels([]);
      },
    );
    return () => {
      current = false;
    };
  }, []);
  const configured = status != null && status.state !== "not_configured";
  const roots = tasks.filter((task) => !task.parentId);
  const open = roots.find((task) => task.id === openId) ?? null;

  // A new agent has no parent; a chat message continues the open thread.
  const send = async (text: string, parentId: string | null): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      const modelPick = model ? `${model.provider}/${model.id}` : null;
      await api.agentStart(buildAgentRunRequest(createAgentRunId(), text, modelPick, thinking || null), parentId);
      onChanged?.();
      return true;
    } catch (reason) {
      setError(String(reason));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const remove = (id: string) => {
    if (openId === id) setOpenId(null);
    api.agentDelete(id).then(
      () => onChanged?.(),
      (reason) => setError(String(reason)),
    );
  };

  const errorLine = error ? (
    <p role="alert" className="line-clamp-2 text-[12px] text-danger">
      {error}
    </p>
  ) : null;

  if (!configured) {
    return (
      <div className="flex max-h-[460px] min-h-0 flex-1 flex-col gap-3 p-4">
        <CardHeader icon={Bot} title="Agents" subtitle="Not configured" />
        <CardEmpty title="No agent installed." hint="Install Pi, then add an AI provider on the Agentic workflows page." />
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setError(null);
            api
              .piInstallPlan()
              .then((plan) => api.piInstall(plan.version, true))
              .then(() => onChanged?.(), (reason) => setError(String(reason)))
              .finally(() => setBusy(false));
          }}
          className="h-8 self-center rounded-full bg-hi px-4 text-[13px] font-medium text-[#0b0d0e] outline-none focus-visible:ring-2 focus-visible:ring-hi disabled:opacity-40"
        >
          {busy ? "Installing…" : "Install agent"}
        </button>
        {errorLine}
      </div>
    );
  }

  if (open) {
    const thread = threadOf(open, tasks);
    const last = thread[thread.length - 1];
    const beginRename = () => {
      renameEnded.current = false;
      setRenameDraft(open.title);
    };
    // Saves a changed, non-blank title. Enter and blur save; Escape discards.
    const endRename = (save: boolean) => {
      if (renameEnded.current) return;
      renameEnded.current = true;
      const text = renameDraft?.trim() ?? "";
      setRenameDraft(null);
      if (save && text && text !== open.title) {
        api.agentRename(open.id, text).then(() => onChanged?.(), (reason) => setError(String(reason)));
      }
    };
    return (
      <div className="flex max-h-[460px] min-h-0 flex-1 flex-col gap-3 p-4">
        <Pane onEscape={() => setOpenId(null)}>
          <div className="flex items-center gap-2">
            <button type="button" aria-label="Back" autoFocus onClick={() => setOpenId(null)} className={cn(iconButton, "size-8 shrink-0")}>
              <ArrowLeft size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
            {renameDraft === null ? (
              <>
                <h3 className="min-w-0 truncate text-[15px] font-semibold leading-5">{open.title}</h3>
                <button type="button" aria-label="Rename agent" onClick={beginRename} className={cn(iconButton, "size-8 shrink-0")}>
                  <Pencil size={15} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </>
            ) : (
              <input
                aria-label="Agent title"
                autoFocus
                value={renameDraft}
                onChange={(event) => setRenameDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") endRename(true);
                  if (event.key === "Escape") {
                    // Stops the Pane's Escape from closing the chat.
                    event.stopPropagation();
                    endRename(false);
                  }
                }}
                onBlur={() => endRename(true)}
                className="h-8 min-w-0 flex-1 rounded-[10px] border border-line bg-raised px-2 text-[15px] font-semibold text-fg outline-none focus:border-hi/60"
              />
            )}
            <StatusDot state={last.state} />
            <span className="flex-1" />
            {last.controls.canPause ? (
              <button type="button" aria-label="Pause" onClick={() => onPause(last.id)} className={cn(iconButton, "size-8 shrink-0")}>
                <Pause size={15} strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : null}
            {last.controls.canResume ? (
              <button type="button" aria-label="Resume" onClick={() => onResume(last.id)} className={cn(iconButton, "size-8 shrink-0")}>
                <Play size={15} strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : null}
            <button type="button" aria-label="Delete agent" onClick={() => remove(open.id)} className={cn(iconButton, "size-8 shrink-0")}>
              <Trash2 size={15} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
          <ChatLog thread={thread} onReply={(text) => void send(text, open.id)} />
          {errorLine}
          <Composer
            placeholder="Message the agent…"
            busy={busy}
            models={models}
            model={model}
            onModel={setModel}
            thinking={thinking}
            onThinking={setThinking}
            onSend={(text) => send(text, open.id)}
          />
        </Pane>
      </div>
    );
  }

  return (
    <div className="flex max-h-[460px] min-h-0 flex-1 flex-col gap-3 p-4">
      <CardHeader icon={Bot} title="Agents" subtitle={status?.runtime ?? "Agents"} />
      <Composer
        placeholder="Ask the agent…"
        busy={busy}
        models={models}
        model={model}
        onModel={setModel}
        thinking={thinking}
        onThinking={setThinking}
        onSend={(text) => send(text, null)}
      />
      {errorLine}
      {roots.length === 0 ? (
        <CardEmpty title="No agents yet." hint="Ask the agent something above to start one." />
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          <div role="group" aria-label="Agents" className="flex flex-col gap-1">
            {roots.map((root) => (
              <AgentRow
                key={root.id}
                thread={threadOf(root, tasks)}
                active={root.id === (hoverId ?? roots[0]?.id)}
                onHover={setHoverId}
                onOpen={setOpenId}
                onDelete={remove}
              />
            ))}
          </div>
        </ScrollArea>
      )}
    </div>
  );
}
