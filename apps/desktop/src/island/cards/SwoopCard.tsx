// Swoop's own agent: type what you want, and it controls the app, changes cards and makes new ones.

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowUp, Square, SquarePen } from "lucide-react";
import { api } from "../../bridge/api";
import type { AgentStatus, AgentTask } from "../../bridge/types";
import { buildAgentRunRequest, createAgentRunId } from "../../app/agentRun";
import { runPaiAction } from "../../app/paiActions";
import { listEvents } from "../../lib/calendarStore";
import { listNotes } from "../../lib/notesStore";
import { pluginContextForPai } from "../../lib/plugins";
import { cn } from "@/lib/utils";
import { ChatLog, threadOf } from "./AgentChat";
import { localIso } from "./CalendarCard";
import { CARD, CardError, CardHeader, FIELD, GLASS_BUTTON, INPUT, PLAIN_BUTTON, PRIMARY_BUTTON } from "./CardChrome";

const CHAT_KEY = "swoop.chat";
/** The conversation in this card, so the Agents card doesn't list it too. */
export const currentChat = () => localStorage.getItem(CHAT_KEY);

const IDEAS = [
  "Make a card that shows my CPU and memory",
  "Make the Media card green",
  "Remind me to call Sam tomorrow at 5pm",
  "Find my resume",
];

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

export function SwoopCard({
  status,
  tasks,
  draft = "",
  onChanged,
}: {
  status: AgentStatus | null;
  tasks: AgentTask[];
  /** The start of a message, from a button elsewhere in the app. */
  draft?: string;
  onChanged: () => void;
}) {
  const [chat, setChat] = useState(currentChat);
  const [text, setText] = useState(draft);
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const root = tasks.find((task) => task.id === chat);
  const thread = root ? threadOf(root, tasks) : [];
  const running = thread.find((task) => task.state === "running" || task.state === "queued");

  useEffect(() => inputRef.current?.focus(), [chat]);
  useEffect(() => setText(draft), [draft]);

  const open = (id: string | null) => {
    setChat(id);
    if (id) localStorage.setItem(CHAT_KEY, id);
    else localStorage.removeItem(CHAT_KEY);
  };
  const send = async (message: string) => {
    if (!message || sending || running) return;
    setError(null);
    setText("");
    setSending(message);
    const id = createAgentRunId();
    try {
      await api.agentStart(buildAgentRunRequest(id, message, null, "low"), root?.id ?? null, await contextFor(message));
      if (!root) open(id);
      onChanged();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setText(message);
    } finally {
      setSending(null);
    }
  };

  // Chatting needs the agent (Pi) and an AI provider.
  if (status?.state === "not_configured") {
    return (
      <div className={CARD}>
        <CardHeader logo="swoop" title="Swoop" subtitle="Needs an AI provider" />
        <p className="px-1 text-[14px] leading-5 text-fg-2">
          Set up the agent once. Then type what you want here: Swoop finds things, changes settings, edits cards and makes new ones.
        </p>
        <div className="mb-2 flex gap-2">
          <button type="button" onClick={() => void runPaiAction({ do: "app", page: "plugin:agents" })} className={PRIMARY_BUTTON}>
            Set up
          </button>
          <button type="button" onClick={() => void runPaiAction({ do: "app", page: "connect" })} className={PLAIN_BUTTON}>
            Use my AI app instead
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={CARD}>
      <CardHeader
        logo="swoop"
        title="Swoop"
        subtitle={running || sending ? "Working…" : "Ask, change or make anything"}
        end={
          root ? (
            <button type="button" onClick={() => open(null)} disabled={Boolean(running)} className={GLASS_BUTTON}>
              <SquarePen size={14} aria-hidden="true" /> New chat
            </button>
          ) : null
        }
      />
      {thread.length ? (
        <ChatLog thread={thread} onReply={(message) => void send(message)} />
      ) : (
        <div data-part="suggestions" className="grid grid-cols-2 gap-2">
          {IDEAS.map((idea) => (
            <button
              key={idea}
              type="button"
              disabled={Boolean(sending)}
              onClick={() => void send(idea)}
              className="flex min-h-[60px] items-center rounded-[18px] bg-raised px-3.5 py-2.5 text-left text-[13px] font-medium leading-[18px] text-fg outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-hi disabled:opacity-50"
            >
              {idea}
            </button>
          ))}
        </div>
      )}
      {error ? <CardError>{error}</CardError> : null}
      <form
        data-part="add"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void send(text.trim());
        }}
        className={cn(FIELD, "flex h-11 shrink-0 items-center gap-2 rounded-full pr-1.5 pl-4")}
      >
        <input
          ref={inputRef}
          aria-label="Message Swoop"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={thread.length ? "Reply…" : "What do you want?"}
          className={cn(INPUT, "flex-1 text-[15px]")}
        />
        {running ? (
          <button
            type="button"
            aria-label="Stop"
            title="Stop"
            onClick={() => void api.agentCancel(running.id).then(onChanged, (reason) => setError(String(reason)))}
            className="grid size-8 shrink-0 place-items-center rounded-full bg-active text-fg outline-none focus-visible:ring-2 focus-visible:ring-hi"
          >
            <Square size={12} fill="currentColor" aria-hidden="true" />
          </button>
        ) : (
          <button type="submit" aria-label="Send" disabled={!text.trim() || Boolean(sending)} className={cn(PRIMARY_BUTTON, "size-8 px-0 disabled:bg-active disabled:text-fg-3 disabled:opacity-100")}>
            <ArrowUp size={17} strokeWidth={2.5} aria-hidden="true" />
          </button>
        )}
      </form>
    </div>
  );
}
