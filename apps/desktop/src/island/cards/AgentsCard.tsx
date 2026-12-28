import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ArrowUp, Check, ChevronLeft, Pause, Pencil, Play, SlidersHorizontal, Square, Trash2, X } from "lucide-react";
import { api } from "../../bridge/api";
import type { AgentModel, AgentStatus, AgentTask, AgentTaskState } from "../../bridge/types";
import { buildAgentRunRequest, createAgentRunId, DEFAULT_AGENT_MODEL, THINKING_LEVELS } from "../../app/agentRun";
import { parsePai } from "../../app/paiActions";
import { cn } from "@/lib/utils";
import { ScrollArea } from "@/components/ui/scroll-area";
import { relativeTime } from "../islandData";
import { AnimatedTabs } from "../ui/AnimatedTabs";
import { ChatLog, threadOf, took, useSeconds } from "./AgentChat";
import { CARD, CardEmpty, CardError, CardHeader, FIELD, GLASS_ICON, GROUP, ICON_BUTTON, INPUT, PRIMARY_BUTTON, ROW, ROW_DETAIL, ROW_TITLE } from "./CardChrome";
import { Pane } from "./controlsShared";

const STATE: Record<AgentTaskState, string> = {
  queued: "Working",
  running: "Working",
  completed: "Done",
  failed: "Failed",
  cancelled: "Stopped",
  offline: "Offline",
};
const isWorking = (task: AgentTask) => task.state === "queued" || task.state === "running";

/** A turning ring while an agent works, then a tick or a mark. */
function StateIcon({ state }: { state: AgentTaskState }) {
  const working = state === "queued" || state === "running";
  return (
    <span
      role="img"
      aria-label={STATE[state]}
      title={STATE[state]}
      className={cn(
        "grid size-7 shrink-0 place-items-center rounded-full",
        working ? "" : state === "completed" ? "bg-ok/15 text-ok" : state === "failed" ? "bg-danger/15 text-danger" : "bg-active text-fg-3",
      )}
    >
      {working ? (
        <span className="size-5 animate-spin rounded-full border-2 border-hi/25 border-t-hi motion-reduce:animate-none" />
      ) : state === "completed" ? (
        <Check size={15} strokeWidth={2.5} />
      ) : state === "failed" ? (
        <X size={15} strokeWidth={2.5} />
      ) : (
        <Pause size={13} />
      )}
    </span>
  );
}

function sameModel(a: AgentModel | null, b: AgentModel | null): boolean {
  return a?.provider === b?.provider && a?.id === b?.id;
}

const THINKING = ["", ...THINKING_LEVELS].map((level) => ({ id: level as string, label: level ? level[0].toUpperCase() + level.slice(1) : "Auto" }));

/** The message box. Model and thinking level are behind its one options button. */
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
  const [options, setOptions] = useState(false);
  // The model list's filter, and the highlighted row that Enter picks.
  const [filter, setFilter] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const query = filter.trim().toLowerCase();
  const rows = [null, ...models].filter((option) =>
    option ? `${option.provider}/${option.id}`.toLowerCase().includes(query) : "default".includes(query),
  );
  const highlighted = Math.min(active, rows.length - 1);
  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  }, [highlighted]);
  const pick = (index: number) => {
    if (index < 0 || index >= rows.length) return;
    onModel(rows[index]);
    setOptions(false);
  };
  const listKeys = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActive(Math.min(Math.max(highlighted + (event.key === "ArrowDown" ? 1 : -1), 0), rows.length - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      pick(highlighted);
    }
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const value = text.trim();
    if (value && !busy && (await onSend(value))) setText("");
  };
  return (
    <div data-part="add" className="flex min-h-0 shrink-0 flex-col gap-2">
      <form onSubmit={submit} className={cn(FIELD, "flex h-11 shrink-0 items-center gap-1 rounded-full pr-1.5 pl-4")}>
        <input
          aria-label={placeholder}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={placeholder}
          className={cn(INPUT, "flex-1 text-[15px]")}
        />
        <button
          type="button"
          aria-label="Options"
          aria-expanded={options}
          title={`Model: ${model?.id ?? "Default"}. Thinking: ${THINKING.find((level) => level.id === thinking)?.label}.`}
          onClick={() => {
            setFilter("");
            setActive(0);
            setOptions((open) => !open);
          }}
          className={cn(ICON_BUTTON, "aria-expanded:bg-active aria-expanded:text-fg")}
        >
          <SlidersHorizontal size={16} aria-hidden="true" />
        </button>
        <button
          type="submit"
          aria-label="Send"
          disabled={busy || !text.trim()}
          className={cn(PRIMARY_BUTTON, "size-8 px-0 disabled:bg-active disabled:text-fg-3 disabled:opacity-100")}
        >
          <ArrowUp size={17} strokeWidth={2.5} aria-hidden="true" />
        </button>
      </form>
      {options ? (
        <div
          onKeyDown={(event) => {
            // Escape closes the options only, not the chat behind them.
            if (event.key !== "Escape") return;
            event.stopPropagation();
            setOptions(false);
          }}
          className={cn(GROUP, "flex flex-col gap-2 p-2")}
        >
          <AnimatedTabs tabs={THINKING} value={thinking} onChange={onThinking} label="Thinking" />
          <input
            aria-label="Filter models"
            autoFocus
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value);
              setActive(0);
            }}
            onKeyDown={listKeys}
            placeholder={`Model: ${model?.id ?? "Default"}`}
            className={cn(INPUT, "h-8 shrink-0 px-2 text-[13px]")}
          />
          <div ref={listRef} role="listbox" aria-label="Models" className="flex max-h-32 min-h-0 flex-col gap-0.5 overflow-y-auto">
            {rows.map((option, index) => {
              const selected = sameModel(option, model);
              return (
                <button
                  key={option ? `${option.provider}/${option.id}` : "default"}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  data-active={index === highlighted}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => pick(index)}
                  className="flex shrink-0 items-center gap-2 rounded-[14px] px-2.5 py-1.5 text-left text-[13px] text-fg outline-none aria-selected:text-hi data-[active=true]:bg-hover"
                >
                  <span className="min-w-0 flex-1 truncate">{option?.id ?? "Default"}</span>
                  {option ? <span className="shrink-0 text-fg-3">{option.provider}</span> : null}
                  <Check size={13} strokeWidth={2} aria-hidden="true" className={selected ? "shrink-0" : "invisible shrink-0"} />
                </button>
              );
            })}
            {rows.length === 0 ? <p className="px-2.5 py-1.5 text-[12px] text-fg-3">No matching models.</p> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** What an agent is doing right now, from its last tool step. */
function doing(task: AgentTask): string {
  const last = task.log.filter((entry) => entry.message.startsWith("tool: ")).pop();
  if (!last) return "Thinking";
  const [tool, ...rest] = last.message.slice("tool: ".length).split(" · ");
  const detail = rest.join(" ");
  if (/duckduckgo|bing\.com\/search|google\.com\/search/i.test(detail)) return "Searching the web";
  const file = detail.split(/[\\/]/).pop() ?? "";
  const verb: Record<string, string> = { read: "Reading", edit: "Editing", write: "Writing", ls: "Looking in", find: "Looking for files", grep: "Searching files" };
  return tool === "powershell" || tool === "bash" ? "Running a command" : `${verb[tool] ?? "Using " + tool}${["read", "edit", "write", "ls"].includes(tool) ? " " + file : ""}`;
}

function AgentRow({ thread, onOpen, onDelete, onStop }: { thread: AgentTask[]; onOpen: () => void; onDelete: () => void; onStop: () => void }) {
  const root = thread[0];
  const last = thread[thread.length - 1];
  const working = isWorking(last);
  useSeconds(working);
  return (
    <div className="group flex items-center rounded-[16px] pr-1.5 hover:bg-hover">
      <button type="button" onClick={onOpen} className={cn(ROW, "flex-1")}>
        <StateIcon state={last.state} />
        <span className="min-w-0 flex-1">
          <span className={ROW_TITLE}>{root.title}</span>
          <span className={cn(ROW_DETAIL, !working && last.state === "failed" && "text-danger")}>
            {working ? doing(last) : (last.answer && parsePai(last.answer).speech.replace(/[*_`#]/g, "")) || last.error?.message || last.promptSummary}
          </span>
        </span>
        <span className={cn("shrink-0 text-[12px] tabular-nums text-fg-3", !working && "group-hover:hidden group-focus-within:hidden")}>
          {working ? took(last) : relativeTime(last.endedAt ?? last.updatedAt)}
        </span>
      </button>
      {working ? (
        <button type="button" aria-label={`Stop ${root.title}`} title="Stop" onClick={onStop} className={cn(ICON_BUTTON, "bg-active text-fg")}>
          <Square size={11} fill="currentColor" aria-hidden="true" />
        </button>
      ) : (
        <button
          type="button"
          aria-label={`Delete ${root.title}`}
          title="Delete"
          onClick={onDelete}
          className={cn(ICON_BUTTON, "w-0 opacity-0 group-hover:w-8 group-hover:opacity-100 focus-visible:w-8 focus-visible:opacity-100")}
        >
          <Trash2 size={15} strokeWidth={1.75} aria-hidden="true" />
        </button>
      )}
    </div>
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

  const stop = (id: string) => void api.agentCancel(id).then(() => onChanged?.(), (reason) => setError(String(reason)));

  const errorLine = error ? <CardError>{error}</CardError> : null;

  if (!configured) {
    return (
      <div className={CARD}>
        <CardHeader logo="agents" title="Agents" subtitle="Not configured" />
        <CardEmpty title="No agent installed." hint="Install Pi, then add an AI provider on the Agents plugin's page." />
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
          className={cn(PRIMARY_BUTTON, "mb-3 self-center")}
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
      <div className={CARD}>
        <Pane onEscape={() => setOpenId(null)}>
          <div className="flex items-center gap-2">
            <button type="button" aria-label="Back" autoFocus onClick={() => setOpenId(null)} className={GLASS_ICON}>
              <ChevronLeft size={18} className="-ml-0.5" aria-hidden="true" />
            </button>
            {renameDraft === null ? (
              <>
                <h3 className="min-w-0 truncate text-[16px] font-semibold leading-5 tracking-[-0.015em]">{open.title}</h3>
                <button type="button" aria-label="Rename agent" onClick={beginRename} className={ICON_BUTTON}>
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
                className="h-8 min-w-0 flex-1 rounded-[12px] bg-raised px-3 text-[15px] font-semibold text-fg outline-none focus:ring-[1.5px] focus:ring-hi/70"
              />
            )}
            <span className="flex-1" />
            {isWorking(last) ? null : <StateIcon state={last.state} />}
            {isWorking(last) ? (
              <button type="button" aria-label="Stop" title="Stop" onClick={() => stop(last.id)} className={cn(ICON_BUTTON, "bg-active text-fg")}>
                <Square size={11} fill="currentColor" aria-hidden="true" />
              </button>
            ) : null}
            {last.controls.canPause ? (
              <button type="button" aria-label="Pause" onClick={() => onPause(last.id)} className={ICON_BUTTON}>
                <Pause size={15} strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : null}
            {last.controls.canResume ? (
              <button type="button" aria-label="Resume" onClick={() => onResume(last.id)} className={ICON_BUTTON}>
                <Play size={15} strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : null}
            <button type="button" aria-label="Delete agent" onClick={() => remove(open.id)} className={ICON_BUTTON}>
              <Trash2 size={15} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
          <ChatLog thread={thread} onReply={(text) => void send(text, open.id)} />
          {errorLine}
          <Composer
            placeholder="Reply…"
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

  const threads = roots.map((root) => threadOf(root, tasks));
  const working = threads.filter((thread) => isWorking(thread[thread.length - 1]));
  const recent = threads.filter((thread) => !isWorking(thread[thread.length - 1]));
  const section = (title: string, part: string, list: AgentTask[][]) =>
    list.length ? (
      <section data-part={part} aria-label={title}>
        <h3 className="px-2.5 pb-1 text-[12px] font-semibold text-fg-3">{title}</h3>
        <div className={cn(GROUP, "flex flex-col")}>
          {list.map((thread) => (
            <AgentRow
              key={thread[0].id}
              thread={thread}
              onOpen={() => setOpenId(thread[0].id)}
              onDelete={() => remove(thread[0].id)}
              onStop={() => stop(thread[thread.length - 1].id)}
            />
          ))}
        </div>
      </section>
    ) : null;

  return (
    <div className={CARD}>
      <CardHeader
        logo="agents"
        title="Agents"
        subtitle={working.length ? `${working.length} working` : "They work while you do something else"}
      />
      <Composer
        placeholder="Give an agent a task"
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
        <CardEmpty title="No tasks yet" hint="Try “Sort my Downloads folder by type” or “Compare these two PDFs”." />
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          <div className="flex flex-col gap-3">
            {section("Working", "working", working)}
            {section("Recent", "recent", recent)}
          </div>
        </ScrollArea>
      )}
    </div>
  );
}
