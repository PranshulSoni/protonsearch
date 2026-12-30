// A conversation with an agent: the Swoop card and the Agents card both show one.

import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Bot, Brain, Check, ChevronRight, Copy, FilePen, FileText, Folder, Globe, Paperclip, RefreshCw, Search, Sparkles, SquareTerminal, Wrench } from "lucide-react";
import { api } from "../../bridge/api";
import type { AgentTask, PluginDraft, PluginInfo } from "../../bridge/types";
import { autoRunnable, describePai, onPai, parsePai, runPaiAction, runPaiActions, type PaiAction } from "../../app/paiActions";
import { canDo } from "../../app/views/pluginLook";
import { cn } from "@/lib/utils";
import { ScrollArea } from "@/components/ui/scroll-area";
import { GROUP, ICON_BUTTON, PLAIN_BUTTON, PRIMARY_BUTTON, ROW_TITLE } from "./CardChrome";
import { fileName } from "./Composer";
// Markdown pulls in react-markdown + KaTeX; load it only when an answer is shown.
const Markdown = lazy(() => import("./Markdown").then((m) => ({ default: m.Markdown })));

/** A thread is the task that started it plus the follow-ups sent from its chat, oldest first. */
export function threadOf(root: AgentTask, tasks: AgentTask[]): AgentTask[] {
  return [root, ...tasks.filter((task) => task.parentId === root.id).sort((a, b) => a.createdAt - b.createdAt)];
}

/** Whole messages by run id: a task keeps only the start of a long one. */
export const sent = new Map<string, { message: string; files: string[] }>();
/** What was sent for a task; null when only its start is known. */
export const toResend = (task: AgentTask) => sent.get(task.id) ?? (task.promptSummary.endsWith("…") ? null : { message: task.promptSummary, files: [] });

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

/** A step: its icon in a column of its own, so every line starts at the same place. */
function Step({ icon, title, children }: { icon: ReactNode; title?: string; children: ReactNode }) {
  return (
    <li className="flex min-w-0 items-center gap-2" title={title}>
      <span aria-hidden="true" className="grid size-4 shrink-0 place-items-center">{icon}</span>
      {children}
    </li>
  );
}

/** One "tool: name · detail" step as a chat row: command, file edit, web search or plain step. */
export function ToolStep({ message }: { message: string }) {
  const [used, ...rest] = message.slice("tool: ".length).split(" · ");
  // `swoop web` is the web for an AI without its own.
  const web = used === "powershell" || used === "bash" ? rest.join(" · ").match(/swoop(?:\.exe)?["']? web ["']?([^"'|]+)/i)?.[1] : undefined;
  const tool = web ? (/^https?:/.test(web) ? "web_fetch" : "web_search") : used;
  const detail = web ?? rest.join(" · ");
  if (/memory\.md/i.test(detail)) {
    return (
      <Step icon={<Brain size={14} strokeWidth={1.75} />}>
        <span className="truncate">{tool === "read" ? "Checked memory" : "Updated memory"}</span>
      </Step>
    );
  }
  if ((tool === "powershell" || tool === "bash") && /duckduckgo|bing\.com\/search|google\.com\/search/i.test(detail)) {
    const query = decodeURIComponent((detail.match(/[?&]q=([^"'&\s)]+)/)?.[1] ?? "").replace(/\+/g, " "));
    return (
      <Step icon={<Globe size={14} strokeWidth={1.75} />}>
        <span className="truncate">Searched the web{query ? `: ${query}` : ""}</span>
      </Step>
    );
  }
  if (tool === "powershell" || tool === "bash") {
    return (
      <Step icon={tool === "powershell" ? <PowerShellLogo /> : <SquareTerminal size={14} strokeWidth={1.75} />} title={detail}>
        <code className="truncate font-mono text-[11px]">{detail || tool}</code>
      </Step>
    );
  }
  const counts = detail.match(/^(.*) · \+(\d+) -(\d+)$/);
  if ((tool === "edit" || tool === "write") && counts) {
    const file = counts[1].split(/[\\/]/).pop();
    return (
      <Step icon={<FilePen size={14} strokeWidth={1.75} />} title={counts[1]}>
        <span className="truncate">{tool === "write" ? "Created" : "Edited"} {file}</span>
        <RollingCount value={Number(counts[2])} sign="+" className="text-ok" />
        {counts[3] === "0" ? null : <RollingCount value={Number(counts[3])} sign="-" className="text-danger" />}
      </Step>
    );
  }
  const known: Record<string, [string, ReactNode]> = {
    read: ["Read", <FileText size={14} strokeWidth={1.75} />],
    ls: ["Looked in", <Folder size={14} strokeWidth={1.75} />],
    find: ["Looked for files in", <Search size={14} strokeWidth={1.75} />],
    grep: ["Searched", <Search size={14} strokeWidth={1.75} />],
  };
  if (tool === "web_search" || tool === "web_fetch" || tool === "agent" || tool === "skill") {
    const words = { web_search: "Searched the web", web_fetch: "Read", agent: "Had a helper work on", skill: "Used the skill" }[tool];
    return (
      <Step icon={tool === "agent" ? <Bot size={14} strokeWidth={1.75} /> : tool === "skill" ? <Sparkles size={14} strokeWidth={1.75} /> : <Globe size={14} strokeWidth={1.75} />} title={detail}>
        <span className="truncate">{words}{detail ? `${tool === "web_search" ? ":" : ""} ${detail.replace(/^https?:\/\/(www\.)?/, "")}` : ""}</span>
      </Step>
    );
  }
  const [verb, icon] = known[tool] ?? [`Used ${tool}`, <Wrench size={14} strokeWidth={1.75} />];
  return (
    <Step icon={icon} title={detail}>
      <span className="truncate">{verb} {tool === "read" ? detail.split(/[\\/]/).pop() : detail}</span>
    </Step>
  );
}

/** Runs whose app actions already ran, so a re-render or reopen never repeats them. */
const ranActions = new Set<string>();

const toolSteps = (task: AgentTask) => task.log.filter((entry) => entry.level !== "error" && entry.message.startsWith("tool: ")).map((entry) => entry.message);

/** It used a tool on something other than Swoop's own guide or memory: that can hold planted instructions. */
const readsOutside = (task: AgentTask) =>
  toolSteps(task).some((step) => !/^tool: (read|edit) · .*[\\/]agent[\\/](memory|plugin-guide)\.md/i.test(step));

/** "8 s" or "2 min" since a run started, or for how long it ran. */
export function took(task: AgentTask, now = Date.now()): string {
  const seconds = Math.max(0, Math.round(((task.endedAt ?? now) - (task.startedAt ?? task.createdAt)) / 1000));
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min${seconds % 60 ? ` ${seconds % 60} s` : ""}`;
}

/** Re-renders every second while `on`, for running times. */
export function useSeconds(on: boolean) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const timer = window.setInterval(() => document.hidden || tick((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, [on]);
}

/** The answers whose card is already on the island, so a chat opened again doesn't offer it again. */
const ADDED = "swoop.cards.added";
const addedCards = () => JSON.parse(localStorage.getItem(ADDED) ?? "[]") as string[];

/** A card the agent sent in this conversation, by the answer it came with. */
interface Offer {
  answer: string;
  action: PaiAction;
}

const offersOf = (task: AgentTask): Offer[] =>
  task.swoop ? parsePai(task.answer ?? "").actions.filter((action) => action.do === "create_plugin").map((action, index) => ({ answer: `${task.id}:${index}`, action })) : [];

/** Which card each offer in a conversation is about, and whether the user had it. */
function useDrafts(offers: Offer[]): Record<string, PluginDraft> {
  const [drafts, setDrafts] = useState<Record<string, PluginDraft>>({});
  const key = offers.map((offer) => offer.answer).join();
  useEffect(() => {
    let live = true;
    void Promise.all(
      offers.map(async ({ answer, action: { folder, manifest } }) => {
        // One that can't be read (its folder is gone) still has its name.
        const id = (manifest as { id?: string } | undefined)?.id ?? String(folder).split(/[\\/]/).filter(Boolean).pop() ?? "";
        return [answer, await api.pluginDraft({ folder, manifest }).catch(() => ({ id, name: "", changes: "", update: false }))] as const;
      }),
    ).then((all) => live && setDrafts(Object.fromEntries(all)));
    return () => {
      live = false;
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return drafts;
}

/** A card or plugin the agent made, or a new version of one the user has: one click adds it and turns it on. The chat stays open. */
function AddCard({ answer, action, draft, onFailed }: { answer: string; action: PaiAction; draft: PluginDraft | undefined; onFailed: (reason: string) => void }) {
  const [state, setState] = useState<"new" | "busy" | "asking" | "added">("new");
  const [made, setMade] = useState<PluginInfo | null>(null);
  const update = draft?.update;
  const name = made?.manifest.name || draft?.name || describePai(action).replace("Add ", "");
  const id = draft?.id;

  useEffect(() => {
    if (!id || !addedCards().includes(answer)) return;
    let live = true;
    void api.pluginsList().catch(() => []).then((list) => {
      const mine = list.find((p) => p.manifest.id === id);
      if (!live || !mine?.enabled) return;
      setMade(mine);
      setState("added");
    });
    return () => {
      live = false;
    };
  }, [id, answer]);

  const turnOn = async (plugin: PluginInfo) => {
    setState("busy");
    try {
      await api.pluginSetEnabled(plugin.manifest.id, true);
      setState("added");
      localStorage.setItem(ADDED, JSON.stringify([...addedCards().filter((other) => other !== answer), answer].slice(-200)));
    } catch (reason) {
      setState("asking");
      onFailed(String(reason));
    }
  };
  const add = async () => {
    setState("busy");
    try {
      const { folder, manifest, files } = action;
      const list = await api.pluginCreate({ folder, manifest, files });
      const plugin = list.find((p) => p.manifest.id === id);
      if (!plugin) return void runPaiAction({ do: "app", page: "plugins" });
      setMade(plugin);
      if (plugin.issues.length) throw new Error(plugin.issues.join(" "));
      if (!plugin.enabled && access(plugin)) return setState("asking");
      await turnOn(plugin);
    } catch (reason) {
      setState("new");
      onFailed(reason instanceof Error ? reason.message : String(reason));
    }
  };

  return (
    <div className={cn(GROUP, "flex w-full items-center gap-3 p-2 pl-3")}>
      <span className="min-w-0 flex-1">
        <span className={ROW_TITLE}>{name}</span>
        <span className="block text-[12px] leading-4 text-fg-3">
          {state === "added"
            ? made?.manifest.card ? "On your island" : "On"
            : state === "asking" && made ? `${access(made)} Turn it on?` : update ? draft?.changes || "New version of your card" : "New card"}
        </span>
      </span>
      {state === "asking" && made ? (
        <button type="button" onClick={() => setState("new")} className={PLAIN_BUTTON}>
          Not now
        </button>
      ) : null}
      <button
        type="button"
        disabled={state === "busy" || !draft}
        onClick={() => void (state === "asking" && made ? turnOn(made) : state === "added" && made ? runPaiAction({ do: "card", card: `plugin:${made.manifest.id}` }) : add())}
        className={cn(state === "added" ? PLAIN_BUTTON : PRIMARY_BUTTON, !draft && "invisible", state === "added" && !made?.manifest.card && "hidden")}
      >
        {state === "busy" ? (update ? "Updating…" : "Adding…") : state === "asking" ? "Turn on" : state === "added" ? "Open" : update ? "Update card" : "Add card"}
      </button>
    </div>
  );
}

/** What it could reach, in plain words; empty when nothing special. */
export const access = ({ manifest }: PluginInfo) =>
  manifest.run?.length ? "Runs its own program with full access to your PC." : canDo(manifest.permissions);

/** What an agent is doing right now, from its last tool step. */
export function doing(task: AgentTask): string {
  const last = task.log.filter((entry) => entry.message.startsWith("tool: ")).pop();
  if (!last) return "Thinking";
  const [tool, ...rest] = last.message.slice("tool: ".length).split(" · ");
  const detail = rest.join(" ");
  if (/duckduckgo|bing\.com\/search|google\.com\/search/i.test(detail)) return "Searching the web";
  const own: Record<string, string> = { web_search: "Searching the web", web_fetch: "Reading a web page", agent: "Working with a helper", skill: "Using a skill" };
  if (own[tool]) return own[tool];
  const file = detail.replace(/ \+\d+ -\d+$/, "").split(/[\\/]/).pop() ?? "";
  const verb: Record<string, string> = { read: "Reading", edit: "Editing", write: "Writing", ls: "Looking in", find: "Looking for files", grep: "Searching files" };
  return tool === "powershell" || tool === "bash" ? "Running a command" : `${verb[tool] ?? "Using " + tool}${["read", "edit", "write", "ls"].includes(tool) ? " " + file : ""}`;
}

/** The answer while it is being written. Actions for the app, and a last line that may become one, stay hidden. */
function useLiveAnswer(id: string, on: boolean): string {
  const [text, setText] = useState("");
  useEffect(() => {
    if (!on) return;
    let all = "";
    let timer = 0;
    const off = onPai<{ id: string; text: string | null }>("agent:text", (part) => {
      if (part.id !== id) return;
      all = part.text === null ? "" : all + part.text;
      // Drawing every word on its own would be wasted work.
      timer ||= window.setTimeout(() => {
        timer = 0;
        const speech = parsePai(all).speech.replace(/(^|\n)[ \t]*`{0,3}@[^\n]*$/, "").trimEnd();
        // Bold that is still being written would show its stars.
        setText(speech.split("**").length % 2 ? speech : `${speech}**`);
      }, 80);
    });
    return () => {
      off();
      window.clearTimeout(timer);
      setText("");
    };
  }, [id, on]);
  return text;
}

/** An AI company's error in plain words, and what fixes it. */
export function plainError(message: string): { text: string; fix?: boolean } {
  if (message === "run cancelled by the host") return { text: "Stopped." };
  if (/\b402\b|more credits|insufficient (credits|balance|funds)|key limit exceeded/i.test(message)) return { text: "That AI account is out of credit. Add some there, or choose another AI.", fix: true };
  if (/\b401\b|no api key|invalid api key|unauthorized|authentication/i.test(message)) return { text: "Your AI account didn't accept Swoop. Connect it again.", fix: true };
  if (/\b429\b|rate.?limit|too many requests|overloaded/i.test(message)) return { text: "The AI is busy. Try again in a moment." };
  return { text: message };
}

function AnswerButtons({ speech, onRetry }: { speech: string; onRetry?: () => void }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const button = cn(ICON_BUTTON, "size-7");
  return (
    <div className="-mt-1 -ml-1.5 flex">
      {speech ? (
        <button
          type="button"
          aria-label={copied ? "Copied" : "Copy answer"}
          title={copied ? "Copied" : "Copy"}
          onClick={() => void api.openResult({ type: "copy_text", text: speech }).then((outcome) => setCopied(outcome.ok))}
          className={button}
        >
          {copied ? <Check size={14} aria-hidden="true" className="text-ok" /> : <Copy size={14} aria-hidden="true" />}
        </button>
      ) : null}
      {onRetry ? (
        <button type="button" aria-label="Try again" title="Try again" onClick={onRetry} className={button}>
          <RefreshCw size={14} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

/** One exchange: the message, what the agent did, then its answer or error. */
function Turn({ task, readOutside, drafts, latest, onReply, onRetry }: { task: AgentTask; readOutside: boolean; drafts: Record<string, PluginDraft>; latest: (answer: string) => boolean; onReply: (text: string) => void; onRetry?: () => void }) {
  const answer = parsePai(task.answer ?? "");
  const speech = answer.speech;
  // Only Swoop's own AI may change Swoop; an agent's answer is just read.
  const actions = task.swoop ? answer.actions : [];
  const [failed, setFailed] = useState<string | null>(null);
  // A run that just finished acts on the app once; older history only offers its chips.
  useEffect(() => {
    if (!actions.length || task.state !== "completed" || ranActions.has(task.id)) return;
    ranActions.add(task.id);
    if (Date.now() - (task.endedAt ?? 0) < 30_000) void runPaiActions(autoRunnable(actions, readOutside));
  }, [task.id, task.state, task.endedAt, actions.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const working = task.state === "running" || task.state === "queued";
  useSeconds(working);
  const live = useLiveAnswer(task.id, working);
  const problem = task.error && !task.answer ? plainError(task.error.message) : null;
  const steps = toolSteps(task);
  const list = steps.length ? (
    <ol aria-label="Steps" className="flex flex-col gap-1.5 text-[12px] text-fg-3">
      {steps.map((message, index) => (
        <ToolStep key={index} message={message} />
      ))}
    </ol>
  ) : null;
  const made = offersOf(task);
  // Beside "Update card", "Show weather card" would only show the old one.
  const done = actions.filter((action) => action.do !== "create_plugin" && !(made.length && action.do === "card"));
  return (
    <div className="flex flex-col gap-2.5">
      <p className="ml-12 self-end whitespace-pre-wrap rounded-[18px] rounded-br-[6px] bg-hi px-3.5 py-2 text-[14px] leading-5 text-on-hi">
        {task.promptSummary || task.title}
        {sent.get(task.id)?.files.length ? (
          <span className="mt-1 flex items-start gap-1.5 text-[12px] leading-4 opacity-80">
            <Paperclip size={13} aria-hidden="true" className="mt-px shrink-0" />
            <span className="min-w-0 break-words">{sent.get(task.id)!.files.map(fileName).join(", ")}</span>
          </span>
        ) : null}
      </p>
      {working ? (
        <>
          <p role="status" className="flex items-center gap-2 text-[13px] text-fg-2">
            <span aria-hidden="true" className="size-4 shrink-0 animate-spin rounded-full border-2 border-hi/25 border-t-hi motion-reduce:animate-none" />
            <span className="min-w-0 truncate">{live ? "Writing" : doing(task)}</span>
            <span className="shrink-0 tabular-nums text-fg-3">{took(task)}</span>
          </p>
          {list}
          {live ? (
            <Suspense fallback={<p className="whitespace-pre-wrap">{live}</p>}>
              <Markdown text={live} />
            </Suspense>
          ) : null}
        </>
      ) : list ? (
        <details className="group/steps text-[12px] text-fg-3">
          <summary className="flex w-fit cursor-pointer list-none items-center gap-2 rounded-full pr-2 outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-hi">
            <ChevronRight size={16} aria-hidden="true" className="transition-transform group-open/steps:rotate-90" />
            Worked for {took(task)}, {steps.length === 1 ? "1 step" : `${steps.length} steps`}
          </summary>
          <div className="pt-2">{list}</div>
        </details>
      ) : null}
      {speech ? (
        <Suspense fallback={<p className="whitespace-pre-wrap">{speech}</p>}>
          <Markdown text={speech} />
        </Suspense>
      ) : null}
      {made.map(({ answer: at, action }) =>
        latest(at) ? (
          <AddCard key={at} answer={at} action={action} draft={drafts[at]} onFailed={setFailed} />
        ) : (
          <p key={at} className={cn(GROUP, "w-full px-3 py-2 text-[12px] leading-4 text-fg-3")}>
            {drafts[at]?.name || describePai(action).replace("Add ", "")}: a newer version is below.
          </p>
        ),
      )}
      {done.length ? (
        <div className="flex flex-wrap gap-1.5">
          {done.map((action, index) => (
            <button
              key={index}
              type="button"
              title="Run again"
              onClick={() => void runPaiAction(action).then(() => setFailed(null), (reason) => setFailed(String(reason)))}
              className={cn(PLAIN_BUTTON, "h-7 px-3 text-[12px]")}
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
              className={cn(PLAIN_BUTTON, "mt-1.5 h-7 px-3 text-[12px]")}
            >
              Ask the agent to fix it
            </button>
          ) : null}
        </p>
      ) : null}
      {problem ? (
        <div className="flex flex-wrap items-center gap-2">
          <p title={task.error?.message} className={cn("min-w-0 whitespace-pre-wrap text-[13px]", task.state === "cancelled" ? "text-fg-3" : "text-danger")}>{problem.text}</p>
          {problem.fix ? (
            <button
              type="button"
              onClick={() => void runPaiAction({ do: "app", page: task.swoop ? "plugin:swoop" : "plugin:agents" }).catch((reason) => setFailed(String(reason)))}
              className={cn(PLAIN_BUTTON, "h-7 px-3 text-[12px]")}
            >
              Open AI accounts
            </button>
          ) : null}
        </div>
      ) : null}
      {working ? null : <AnswerButtons speech={speech} onRetry={onRetry} />}
    </div>
  );
}

/**
 * The conversation, kept scrolled to the bottom: always after a new message, and
 * while new steps or answers arrive if the reader is already at the bottom.
 */
export function ChatLog({
  thread,
  onReply,
  onRetry,
}: {
  thread: AgentTask[];
  onReply: (text: string) => void;
  /** Sends the last message again. */
  onRetry?: () => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const turns = useRef(thread.length);
  const content = thread.map((task) => `${task.id}:${task.state}:${task.log.length}:${task.answer?.length ?? 0}`).join("|");
  const offers = thread.flatMap(offersOf);
  const drafts = useDrafts(offers);
  /** Only the last version of a card in the conversation can be added; the ones before it are history. */
  const latest = (answer: string) => {
    const at = offers.findIndex((offer) => offer.answer === answer);
    return !offers.slice(at + 1).some((later) => drafts[answer] && drafts[later.answer]?.id === drafts[answer].id);
  };
  const viewport = () => wrapRef.current?.querySelector<HTMLElement>("[data-radix-scroll-area-viewport]") ?? null;
  useEffect(() => {
    const node = viewport();
    if (!node) return;
    const onScroll = () => {
      atBottom.current = node.scrollHeight - node.scrollTop - node.clientHeight < 32;
      wrapRef.current?.toggleAttribute("data-scrolled", node.scrollTop > 4);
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
    <div ref={wrapRef} data-part="chat" className="flex min-h-0 flex-1 flex-col data-scrolled:[mask-image:linear-gradient(to_bottom,transparent,#000_20px)]">
      <ScrollArea className="min-h-0 flex-1">
        <div role="log" aria-label="Conversation" className="flex flex-col gap-4">
          {thread.map((task, index) => (
            <Turn key={task.id} task={task} readOutside={thread.slice(0, index + 1).some(readsOutside)} drafts={drafts} latest={latest} onReply={onReply} onRetry={index === thread.length - 1 ? onRetry : undefined} />
          ))}
        </div>
      </ScrollArea>
    </div>
  );
}
