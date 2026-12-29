import { useRef, useState } from "react";
import { Bot, Check, ChevronLeft, Pause, Pencil, Play, Square, Trash2, X } from "lucide-react";
import { api } from "../../bridge/api";
import type { AgentStatus, AgentTask, AgentTaskState } from "../../bridge/types";
import { buildAgentRunRequest, createAgentRunId } from "../../app/agentRun";
import { parsePai } from "../../app/paiActions";
import { modelName, sourceLogo } from "../../app/swoopAi";
import { cn } from "@/lib/utils";
import { ScrollArea } from "@/components/ui/scroll-area";
import { relativeTime } from "../islandData";
import { ChatLog, doing, plainError, sent, threadOf, took, toResend, useSeconds } from "./AgentChat";
import { AgentPane, AgentSetup } from "./AgentChoice";
import { CARD, CardEmpty, CardError, CardHeader, GLASS_ICON, GROUP, ICON_BUTTON, ROW, ROW_DETAIL, ROW_TITLE, RowIcon } from "./CardChrome";
import { Composer, ONLY_FILES } from "./Composer";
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

/** Who did the work, with how it went in the corner. */
function AgentIcon({ task }: { task: AgentTask }) {
  const logo = sourceLogo(task.model?.split("/")[0] ?? "");
  const working = isWorking(task);
  return (
    <span className="relative shrink-0">
      <RowIcon color={logo ? "#fff" : undefined}>{logo ? <img src={logo} alt="" className="size-5" /> : <Bot size={17} aria-hidden="true" />}</RowIcon>
      <span
        role="img"
        aria-label={STATE[task.state]}
        title={STATE[task.state]}
        className={cn(
          "absolute -right-1 -bottom-1 grid size-4 place-items-center rounded-full text-on-hi",
          working ? "bg-hi" : task.state === "completed" ? "bg-ok" : task.state === "failed" ? "bg-danger" : "bg-fg-3",
        )}
      >
        {working ? (
          <span className="size-2.5 animate-spin rounded-full border-[1.5px] border-on-hi/30 border-t-on-hi motion-reduce:animate-none" />
        ) : task.state === "completed" ? (
          <Check size={11} strokeWidth={3} />
        ) : task.state === "failed" ? (
          <X size={11} strokeWidth={3} />
        ) : (
          <Pause size={9} strokeWidth={3} />
        )}
      </span>
    </span>
  );
}

export function AgentRow({ thread, onOpen, onDelete, onStop }: { thread: AgentTask[]; onOpen: () => void; onDelete: () => void; onStop: () => void }) {
  const root = thread[0];
  const last = thread[thread.length - 1];
  const working = isWorking(last);
  useSeconds(working);
  return (
    <div className="group flex items-center rounded-[16px] pr-1.5 hover:bg-hover">
      <button type="button" onClick={onOpen} className={cn(ROW, "flex-1")}>
        <AgentIcon task={last} />
        <span className="min-w-0 flex-1">
          <span className={ROW_TITLE}>{root.title}</span>
          <span className={cn(ROW_DETAIL, !working && last.state === "failed" && "text-danger")}>
            {working ? `${doing(last)}, ${took(last)}` : (last.answer && parsePai(last.answer).speech.replace(/[*_`#]/g, "")) || (last.error && plainError(last.error.message).text) || last.promptSummary}
          </span>
        </span>
        {working ? null : (
          <span className="shrink-0 text-[12px] text-fg-3 group-hover:hidden group-focus-within:hidden">{relativeTime(last.endedAt ?? last.updatedAt)}</span>
        )}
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

interface Draft {
  text: string;
  files: string[];
}
const NO_DRAFT: Draft = { text: "", files: [] };
/** What is being written, per chat. The island closes when the mouse leaves it, and the words must not go with it. */
const drafts = new Map<string | null, Draft>();

export function AgentsCard({
  status,
  tasks,
  onPause,
  onResume,
  onChanged = () => undefined,
}: {
  status: AgentStatus | null;
  tasks: AgentTask[];
  onPause: (taskId: string) => void;
  onResume: (taskId: string) => void;
  /** Reload after a start, a delete or another choice, so the change shows at once. */
  onChanged?: () => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, redraw] = useState(0);
  // The title being edited in the chat header; null when not renaming.
  const [renameDraft, setRenameDraft] = useState<string | null>(null);
  // Enter or Escape unmounts the input, which can fire one more blur; the first end wins.
  const renameEnded = useRef(true);
  const roots = tasks.filter((task) => !task.parentId);
  const open = roots.find((task) => task.id === openId) ?? null;

  const draft = drafts.get(openId) ?? NO_DRAFT;
  const write = (next: Draft) => {
    drafts.set(openId, next);
    redraw((count) => count + 1);
  };
  // A new agent has no parent; a chat message continues the open thread.
  const send = async ({ text, files }: Draft) => {
    const message = text.trim() || (files.length ? ONLY_FILES : "");
    if (!message || busy) return;
    setBusy(true);
    setError(null);
    write(NO_DRAFT);
    const id = createAgentRunId();
    sent.set(id, { message, files });
    try {
      await api.agentStart({ ...buildAgentRunRequest(id, message), contextPaths: files }, openId);
      onChanged();
    } catch (reason) {
      setError(String(reason));
      write({ text, files });
    } finally {
      setBusy(false);
    }
  };

  const remove = (id: string) => {
    if (openId === id) setOpenId(null);
    api.agentDelete(id).then(
      () => onChanged(),
      (reason) => setError(String(reason)),
    );
  };

  const stop = (id: string) => void api.agentCancel(id).then(() => onChanged(), (reason) => setError(String(reason)));

  const errorLine = error ? <CardError>{error}</CardError> : null;

  if (!status) return <div className={CARD} />;
  if (status.state === "not_configured" || !status.model) {
    return (
      <div className={CARD}>
        <CardHeader logo="agents" title="Agents" subtitle="Choose who does the work" />
        <AgentSetup onChanged={onChanged} />
      </div>
    );
  }
  if (choosing) {
    return (
      <div className={CARD}>
        <AgentPane model={status.model} thinking={status.thinking ?? null} onBack={() => setChoosing(false)} onChanged={onChanged} />
      </div>
    );
  }
  const composer = (label: string, focusKey?: string, stopId?: string) => (
    <Composer
      label={label}
      placeholder={label}
      text={draft.text}
      onText={(text) => write({ ...draft, text })}
      files={draft.files}
      onFiles={(files) => write({ ...draft, files })}
      model={status.model!}
      thinking={status.thinking ?? null}
      onModel={() => setChoosing(true)}
      focusKey={focusKey}
      busy={busy}
      onSend={() => void send(draft)}
      onStop={stopId ? () => stop(stopId) : null}
      onError={(reason) => setError(String(reason))}
    />
  );

  if (open) {
    const thread = threadOf(open, tasks);
    const last = thread[thread.length - 1];
    const again = toResend(last);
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
        api.agentRename(open.id, text).then(() => onChanged(), (reason) => setError(String(reason)));
      }
    };
    return (
      <div className={CARD}>
        <Pane onEscape={() => setOpenId(null)}>
          <div className="flex min-h-9 items-center gap-3">
            <button type="button" aria-label="Back" onClick={() => setOpenId(null)} className={GLASS_ICON}>
              <ChevronLeft size={18} className="-ml-0.5" aria-hidden="true" />
            </button>
            {renameDraft === null ? (
              <div className="min-w-0 flex-1">
                <h3 className="truncate text-[16px] font-semibold leading-5 tracking-[-0.015em]">{open.title}</h3>
                <p className="truncate text-[12px] leading-4 text-fg-3">
                  {[last.model && modelName(last.model), `${STATE[last.state].toLowerCase()}${isWorking(last) ? "" : ` ${relativeTime(last.endedAt ?? last.updatedAt)}`}`].filter(Boolean).join(", ")}
                </p>
              </div>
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
                className="h-9 min-w-0 flex-1 rounded-[12px] bg-raised px-3 text-[15px] font-semibold text-fg outline-none focus:ring-[1.5px] focus:ring-hi/70"
              />
            )}
            <span className="flex shrink-0 gap-2">
              {last.controls.canPause ? (
                <button type="button" aria-label="Pause" title="Pause" onClick={() => onPause(last.id)} className={GLASS_ICON}>
                  <Pause size={15} aria-hidden="true" />
                </button>
              ) : null}
              {last.controls.canResume ? (
                <button type="button" aria-label="Resume" title="Resume" onClick={() => onResume(last.id)} className={GLASS_ICON}>
                  <Play size={15} aria-hidden="true" />
                </button>
              ) : null}
              <button type="button" aria-label="Rename agent" title="Rename" onClick={beginRename} className={GLASS_ICON}>
                <Pencil size={15} aria-hidden="true" />
              </button>
              <button type="button" aria-label="Delete agent" title="Delete" onClick={() => remove(open.id)} className={GLASS_ICON}>
                <Trash2 size={15} aria-hidden="true" />
              </button>
            </span>
          </div>
          <ChatLog
            thread={thread}
            onReply={(text) => void send({ text, files: [] })}
            onRetry={again && !isWorking(last) ? () => void send({ text: again.message, files: again.files }) : undefined}
          />
          {errorLine}
          {composer("Reply", open.id, isWorking(last) ? last.id : undefined)}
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
        <h3 className="px-3.5 pb-1 text-[12px] font-semibold text-fg-3">{title}</h3>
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
      {composer("Give an agent a task")}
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
