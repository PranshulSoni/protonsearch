// Swoop's own agent: type what you want, and it controls the app, changes cards and makes new ones.

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowUp, Bell, ChevronDown, History, Paperclip, Search, SlidersHorizontal, Square, SquarePen, SquarePlus, X } from "lucide-react";
import { api } from "../../bridge/api";
import type { AgentModel, AgentStatus, AgentTask, PayUsage } from "../../bridge/types";
import { buildAgentRunRequest, createAgentRunId, DEFAULT_AGENT_MODEL } from "../../app/agentRun";
import { onPai } from "../../app/paiActions";
import { addCredit, dollars, modelName, PAY_MODELS } from "../../app/payAsYouGo";
import { listEvents } from "../../lib/calendarStore";
import { listNotes } from "../../lib/notesStore";
import { pluginContextForPai } from "../../lib/plugins";
import { EMPTY_THEMES } from "../../lib/themes";
import { cn } from "@/lib/utils";
import { ScrollArea } from "@/components/ui/scroll-area";
import { AgentRow } from "./AgentsCard";
import { ChatLog, threadOf } from "./AgentChat";
import { AiSetup, PayRow } from "./AiSetup";
import { localIso } from "./CalendarCard";
import { CARD, CardEmpty, CardError, CardHeader, GLASS_ICON, GROUP, ICON_BUTTON, INPUT, PRIMARY_BUTTON, RowIcon } from "./CardChrome";
import { DrillHeader, Pane } from "./controlsShared";
import { ModelList } from "./ModelList";

const CHAT_KEY = "swoop.chat";
/** The conversation in this card, so the Agents card doesn't list it too. */
export const currentChat = () => localStorage.getItem(CHAT_KEY);

/** Whole messages by run id: a task keeps only the start of a long one. */
const sent = new Map<string, { message: string; files: string[] }>();

/** Beginnings of a message. They fill the box instead of sending, so nothing is spent by a stray click. */
const IDEAS: { icon: ReactNode; color: string; title: string; detail: string; start: string }[] = [
  { icon: <SquarePlus size={17} />, color: "#2f7df6", title: "Make a card", detail: "Any tool you wish you had", start: "Make a card that shows " },
  { icon: <SlidersHorizontal size={16} />, color: "#8a5cf0", title: "Change a card", detail: "Its colours, size or name", start: "Change the Media card: " },
  { icon: <Search size={16} />, color: "#1f8a4c", title: "Find something", detail: "Files, apps and pages", start: "Find " },
  { icon: <Bell size={16} />, color: "#d9542b", title: "Remind me", detail: "At a time you say", start: "Remind me to " },
];

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** "Sat 2026-11-29 14:05": lets the agent turn "today" or "Friday" into real dates. */
function localNow(): string {
  const now = new Date();
  return `${now.toLocaleDateString("en-US", { weekday: "short" })} ${localIso(now).slice(0, 16).replace("T", " ")}`;
}

/** What the agent needs to answer: the date, and the notes, schedule or plugin results the prompt is about. */
async function contextFor(prompt: string): Promise<string> {
  const parts = [`Now: ${localNow()}`];
  if (/\bnotes?\b/i.test(prompt)) {
    const notes = await listNotes().catch(() => []);
    const text = notes.map((note) => "- " + note.body.replace(/\n/g, " / ")).join("\n").slice(0, 3000);
    parts.push(`The user's notes:\n${text || "(none yet)"}`);
  }
  if (/\b(themes?|look|colou?rs?|darker|lighter|style)\b/i.test(prompt)) {
    const { current, list } = await api.themes().catch(() => EMPTY_THEMES);
    parts.push(`Themes: ${list.map((theme) => theme.id).join(", ")}\nThe one that is on: ${JSON.stringify(list.find((theme) => theme.id === current) ?? "none, Swoop's own black look")}`);
  }
  // Plugins with the "pai" permission answer too; the agent can run their commands.
  const plugins = await pluginContextForPai(prompt).catch(() => "");
  if (plugins) parts.push(`Results from the user's plugins:\n${plugins}`);
  if (/\b(calendar|schedule|events?|meetings?|agenda|free|busy)\b/i.test(prompt)) {
    const from = new Date();
    const text = listEvents(localIso(from), localIso(new Date(from.getTime() + 7 * 86_400_000)))
      .map((event) => `- ${event.start} to ${event.end}: ${event.title}`)
      .join("\n")
      .slice(0, 3000);
    parts.push(`The user's calendar, next 7 days:\n${text || "(nothing scheduled)"}`);
  }
  return parts.join("\n\n");
}

/** The message box: grows with the text, Enter sends, Shift+Enter starts a new line. */
function Composer({
  text,
  onText,
  files,
  onFiles,
  model,
  onModel,
  placeholder,
  focusKey,
  busy,
  onSend,
  onStop,
  onError,
}: {
  text: string;
  onText: (text: string) => void;
  files: string[];
  onFiles: (files: string[]) => void;
  model: string;
  onModel: () => void;
  placeholder: string;
  /** The box takes the cursor when this changes. */
  focusKey: unknown;
  busy: boolean;
  onSend: () => void;
  /** Set while an answer is being written. */
  onStop: (() => void) | null;
  onError: (reason: unknown) => void;
}) {
  const boxRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const box = boxRef.current;
    box?.focus();
    box?.setSelectionRange(box.value.length, box.value.length);
  }, [focusKey]);
  const attach = () =>
    api.pickFiles().then((picked) => {
      onFiles([...new Set([...files, ...picked])]);
      boxRef.current?.focus();
    }, onError);
  return (
    <form
      data-part="add"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        onSend();
      }}
      className="ps-glass shrink-0 rounded-[24px] outline-hi/60 focus-within:outline-[1.5px]"
    >
      {files.length ? (
        <ul aria-label="Attached files" className="flex flex-wrap gap-1.5 px-3 pt-3">
          {files.map((path) => (
            <li key={path} title={path} className="flex h-7 max-w-48 items-center gap-1 rounded-full bg-active pr-1 pl-3 text-[12px] text-fg">
              <span className="truncate">{fileName(path)}</span>
              <button
                type="button"
                aria-label={`Remove ${fileName(path)}`}
                onClick={() => onFiles(files.filter((one) => one !== path))}
                className={cn(ICON_BUTTON, "size-5")}
              >
                <X size={12} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {/* The hidden copy of the text gives the box its height. */}
      <div className="grid max-h-28 overflow-y-auto px-4 pt-3 text-[15px] leading-[21px] [scrollbar-width:none] *:[grid-area:1/1]">
        <span aria-hidden="true" className="invisible whitespace-pre-wrap break-words">{text + "\u200b"}</span>
        <textarea
          ref={boxRef}
          aria-label="Message Swoop"
          rows={1}
          value={text}
          onChange={(event) => onText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            onSend();
          }}
          placeholder={placeholder}
          className={cn(INPUT, "resize-none overflow-hidden break-words text-[15px] leading-[21px]")}
        />
      </div>
      <div className="flex items-center gap-1 p-2">
        <button type="button" aria-label="Add files" title="Add files" onClick={() => void attach()} className={ICON_BUTTON}>
          <Paperclip size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          title="Choose the AI"
          onClick={onModel}
          className="flex h-8 min-w-0 items-center gap-1 rounded-full px-2.5 text-[12px] font-medium text-fg-2 outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-hi"
        >
          <span className="truncate">{modelName(model)}</span>
          <ChevronDown size={13} aria-hidden="true" className="shrink-0" />
        </button>
        <span className="flex-1" />
        {onStop ? (
          <button type="button" aria-label="Stop" title="Stop" onClick={onStop} className={cn(ICON_BUTTON, "bg-active text-fg")}>
            <Square size={12} fill="currentColor" aria-hidden="true" />
          </button>
        ) : (
          <button
            type="submit"
            aria-label="Send"
            disabled={busy || !text.trim()}
            className={cn(PRIMARY_BUTTON, "size-8 px-0 disabled:bg-active disabled:text-fg-3 disabled:opacity-100")}
          >
            <ArrowUp size={17} strokeWidth={2.5} aria-hidden="true" />
          </button>
        )}
      </div>
    </form>
  );
}

/** Which AI answers. With pay as you go there are three to choose from; everything else is in the list. */
function ModelPane({ model, usage, onPick, onBack, onConnected }: { model: string; usage: PayUsage | null; onPick: (model: string) => void; onBack: () => void; onConnected: () => void }) {
  const [models, setModels] = useState<AgentModel[] | null>(null);
  const [all, setAll] = useState(!usage);
  useEffect(() => {
    api.agentModels().then(setModels, () => setModels([]));
  }, []);
  return (
    <Pane onEscape={onBack}>
      <DrillHeader title="Choose the AI" onBack={onBack} />
      {usage ? (
        <>
          <div role="radiogroup" aria-label="Pay as you go" className="grid shrink-0 grid-cols-3 gap-2">
            {PAY_MODELS.map((one) => (
              <button
                key={one.id}
                type="button"
                role="radio"
                aria-checked={one.id === model}
                onClick={() => onPick(one.id)}
                className="ps-glass flex flex-col rounded-[20px] px-3.5 py-3 text-left text-fg outline-none focus-visible:ring-2 focus-visible:ring-hi aria-checked:outline-2 aria-checked:outline-hi aria-checked:outline-solid"
              >
                <span className="text-[15px] font-semibold leading-5">{one.name}</span>
                <span className="truncate text-[12px] leading-4 text-fg-2">{modelName(one.id)}</span>
                <span className="mt-2 text-[12px] leading-4 text-fg-3">{one.detail}</span>
              </button>
            ))}
          </div>
          <Spending usage={usage} />
        </>
      ) : null}
      {all ? (
        <div className={cn(GROUP, "flex shrink-0 flex-col gap-1 p-2")}>
          {models ? (
            <ModelList models={models} value={model} placeholder="Search all models" onPick={(next) => next && onPick(`${next.provider}/${next.id}`)} />
          ) : (
            <p role="status" className="px-2 py-1.5 text-[13px] text-fg-3">Looking for your models…</p>
          )}
        </div>
      ) : (
        <button type="button" onClick={() => setAll(true)} className="self-start rounded-full px-2.5 py-1 text-[13px] text-fg-2 outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-hi">
          Show all models
        </button>
      )}
      {usage ? null : <PayRow onConnected={onConnected} />}
    </Pane>
  );
}

/** What Swoop spent on the user's OpenRouter account. */
function Spending({ usage }: { usage: PayUsage }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <div className={cn(GROUP, "flex shrink-0 items-center gap-3 p-2 pl-3.5")}>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-medium leading-[19px] text-fg">
          {usage.hasCredit ? `${dollars(usage.spent)} this month` : "Add credit to start"}
        </span>
        <span className="block text-[12px] leading-4 text-fg-3">
          {error ?? (!usage.hasCredit ? "You pay OpenRouter, only for what you use" : usage.left === null ? "No limit set for Swoop" : `${dollars(usage.left)} left of Swoop's limit`)}
        </span>
      </span>
      <button type="button" onClick={() => void addCredit().catch((reason) => setError(String(reason)))} className={PRIMARY_BUTTON}>
        Add credit
      </button>
    </div>
  );
}

const NO_DRAFT = { text: "", send: false };
/** The last start from elsewhere: each is used once, also when the card closes and opens again. */
let used = NO_DRAFT;
/** The message being written. The island closes when the mouse leaves it, and the words must not go with it. */
let kept: { text: string; files: string[] } = { text: "", files: [] };

export function SwoopCard({
  status,
  tasks,
  draft = NO_DRAFT,
  onChanged,
}: {
  status: AgentStatus | null;
  tasks: AgentTask[];
  /** The start of a message from a button elsewhere in the app, or all of it (`send`). */
  draft?: { text: string; send: boolean };
  onChanged: () => void;
}) {
  const [chat, setChat] = useState(currentChat);
  const [pane, setPane] = useState<"chats" | "model" | null>(null);
  const [text, setText] = useState(kept.text);
  const [files, setFiles] = useState<string[]>(kept.files);
  useEffect(() => void (kept = { text, files }), [text, files]);
  // Counts up when a suggestion fills the box, so the cursor goes there.
  const [filled, setFilled] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [usage, setUsage] = useState<PayUsage | null>(null);
  const root = tasks.find((task) => task.id === chat);
  const thread = root ? threadOf(root, tasks) : [];
  const running = thread.find((task) => task.state === "running" || task.state === "queued");
  const ready = status?.state !== "not_configured";
  const model = status?.model ?? DEFAULT_AGENT_MODEL;
  const paying = model.startsWith("openrouter/");

  useEffect(() => {
    if (draft === used || !draft.text) return;
    if (!draft.send) used = draft;
    setText(draft.text);
  }, [draft]);

  const refreshUsage = useCallback(() => void api.payUsage().then(setUsage, () => undefined), []);
  // Also after each answer, and when the user is back from adding credit.
  useEffect(() => {
    if (!ready || running || !(paying || pane === "model")) return;
    refreshUsage();
    return onPai("island:shown", refreshUsage);
  }, [ready, paying, pane, Boolean(running), refreshUsage]);

  const open = (id: string | null) => {
    setChat(id);
    setPane(null);
    setError(null);
    setText("");
    setFiles([]);
    if (id) localStorage.setItem(CHAT_KEY, id);
    else localStorage.removeItem(CHAT_KEY);
  };
  const send = async (message: string, paths: string[] = [], fresh = false) => {
    if (!message || sending || running) return;
    setError(null);
    setText("");
    setFiles([]);
    setSending(true);
    const id = createAgentRunId();
    sent.set(id, { message, files: paths });
    try {
      await api.agentStart({ ...buildAgentRunRequest(id, message, null, "low"), contextPaths: paths }, fresh ? null : (root?.id ?? null), await contextFor(message));
      if (fresh || !root) open(id);
      onChanged();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setText(message);
      setFiles(paths);
    } finally {
      setSending(false);
    }
  };
  // Asked for with a button that sends: once, in a chat of its own, when the AI is set up.
  useEffect(() => {
    if (!draft.send || used === draft || !status || !ready || running) return;
    used = draft;
    void send(draft.text, [], true);
  }, [draft, status, ready]);
  const last = thread[thread.length - 1];
  const again = last && (sent.get(last.id) ?? (last.promptSummary.endsWith("…") ? null : { message: last.promptSummary, files: [] }));

  const pickModel = async (next: string) => {
    setPane(null);
    try {
      const { agent } = await api.getSettings();
      await api.updateSettings({ agent: { ...agent, model: next, provider: null } });
      onChanged();
    } catch (reason) {
      setError(String(reason));
    }
  };

  if (!ready) {
    return (
      <div className={CARD}>
        <CardHeader logo="swoop" title="Swoop" subtitle="Choose how it gets its AI" />
        <AiSetup onConnected={onChanged} />
      </div>
    );
  }
  if (pane === "model") {
    return (
      <div className={CARD}>
        <ModelPane
          // The three choices replace the list once an account is there.
          key={String(Boolean(usage))}
          model={model}
          usage={usage}
          onPick={(next) => void pickModel(next)}
          onBack={() => setPane(null)}
          onConnected={() => {
            refreshUsage();
            onChanged();
          }}
        />
      </div>
    );
  }
  if (pane === "chats") {
    const chats = tasks.filter((task) => !task.parentId).map((one) => threadOf(one, tasks));
    return (
      <div className={CARD}>
        <Pane onEscape={() => setPane(null)}>
          <DrillHeader title="Chats" onBack={() => setPane(null)} />
          {chats.length ? (
            <ScrollArea className="min-h-0 flex-1">
              <div className={cn(GROUP, "flex flex-col")}>
                {chats.map((one) => (
                  <AgentRow
                    key={one[0].id}
                    thread={one}
                    onOpen={() => open(one[0].id)}
                    onDelete={() => void api.agentDelete(one[0].id).then(onChanged, (reason) => setError(String(reason)))}
                    onStop={() => void api.agentCancel(one[one.length - 1].id).then(onChanged, (reason) => setError(String(reason)))}
                  />
                ))}
              </div>
            </ScrollArea>
          ) : (
            <CardEmpty title="No chats yet" hint="What you ask Swoop is kept here." />
          )}
          {error ? <CardError>{error}</CardError> : null}
        </Pane>
      </div>
    );
  }

  return (
    <div className={CARD}>
      <CardHeader
        logo="swoop"
        title={root ? root.title : "Swoop"}
        ownTitle={Boolean(root)}
        end={
          <>
            {tasks.length ? (
              <button type="button" aria-label="Chats" title="Chats" onClick={() => setPane("chats")} className={GLASS_ICON}>
                <History size={15} aria-hidden="true" />
              </button>
            ) : null}
            {root ? (
              <button type="button" aria-label="New chat" title="New chat" onClick={() => open(null)} className={GLASS_ICON}>
                <SquarePen size={15} aria-hidden="true" />
              </button>
            ) : null}
          </>
        }
      />
      {thread.length ? (
        <ChatLog thread={thread} onReply={(message) => void send(message)} onRetry={again && !running ? () => void send(again.message, again.files) : undefined} />
      ) : (
        <h3 data-part="greeting" className="px-1 pt-1 text-[24px] font-semibold leading-8 tracking-[-0.025em] text-fg">
          What can I do for you?
        </h3>
      )}
      {paying && usage && !usage.hasCredit ? <Spending usage={usage} /> : null}
      {error ? <CardError>{error}</CardError> : null}
      <Composer
        text={text}
        onText={setText}
        files={files}
        onFiles={setFiles}
        model={model}
        onModel={() => setPane("model")}
        placeholder={thread.length ? "Reply" : "Ask, change or make anything"}
        focusKey={`${chat}:${filled}`}
        busy={sending}
        onSend={() => void send(text.trim(), files)}
        onStop={running ? () => void api.agentCancel(running.id).then(onChanged, (reason) => setError(String(reason))) : null}
        onError={(reason) => setError(String(reason))}
      />
      {thread.length ? null : (
        <div data-part="suggestions" className="mb-1 grid shrink-0 grid-cols-2 gap-2">
          {IDEAS.map((idea) => (
            <button
              key={idea.title}
              type="button"
              onClick={() => {
                setText(idea.start);
                setFilled((count) => count + 1);
              }}
              className="flex min-w-0 items-center gap-2.5 rounded-[20px] bg-raised p-2.5 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-hi"
            >
              <RowIcon color={idea.color}>{idea.icon}</RowIcon>
              <span className="min-w-0">
                <span className="block truncate text-[13px] font-medium leading-[18px] text-fg">{idea.title}</span>
                <span className="block truncate text-[12px] leading-4 text-fg-3">{idea.detail}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
