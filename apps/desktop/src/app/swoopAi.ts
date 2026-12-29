// The AI Swoop and the agents run on: connections, models and their names, shared by the cards and the pages.

import { useCallback, useEffect, useState } from "react";
import { api } from "../bridge/api";
import type { AiModel, AiSource, Settings, SettingsPatch } from "../bridge/types";

const LOGOS = import.meta.glob<string>("../assets/ai/*.svg", { query: "?url", import: "default", eager: true });
const LOGO: Record<string, string> = { "gemini-cli": "gemini", google: "gemini", anthropic: "claude", "opencode-go": "opencode" };
/** A source's logo, when Swoop has it. */
export const sourceLogo = (id: string): string | undefined => LOGOS[`../assets/ai/${LOGO[id] ?? id}.svg`];

const NAMES: Record<string, string> = { gpt: "GPT", glm: "GLM", deepseek: "DeepSeek", openai: "OpenAI" };

/** "claude-code/opus" -> "Claude Opus", "opencode/claude-haiku-5-5" -> "Claude Haiku 5.5". */
export function modelName(model: string): string {
  return (model.replace(/^claude-code\//, "claude-").replace(/^gemini-cli\//, "gemini-").split("/").pop() ?? model)
    .replace(/^~|-latest(?=:|$)/g, "")
    .replace(/(\d)-(?=\d(?:-|$))/g, "$1.")
    .split("-")
    .map((word) => NAMES[word] ?? word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/** By name, the newest version of each first. */
export function sortModels(models: AiModel[]): AiModel[] {
  const family = (model: AiModel) => modelName(model.id).replace(/\d+(\.\d+)*/g, "#");
  return [...models].sort((a, b) => family(a).localeCompare(family(b)) || modelName(b.id).localeCompare(modelName(a.id), undefined, { numeric: true }));
}

export const levelName = (level: string) => (level === "xhigh" ? "Extra" : level.charAt(0).toUpperCase() + level.slice(1));

/** The level kept when another model is picked: the same one, or low, which answers quickly. */
export const levelFor = (levels: string[], level: string | null) =>
  !levels.length ? null : level && levels.includes(level) ? level : levels.includes("low") ? "low" : levels[0];

export async function pickSwoopModel(model: string, levels: string[], level: string | null): Promise<void> {
  const { swoop } = await api.getSettings();
  await api.updateSettings({ swoop: { ...swoop, model, thinking: levelFor(levels, level) } });
}

/** Keys and addresses run in Pi; this puts it there when it is missing. */
export async function installAgent(): Promise<void> {
  const status = await api.piInstallStatus();
  if (status.path) return;
  if (!status.nodeOk) await api.pluginInstallLanguage("Node");
  await api.piInstall((await api.piInstallPlan()).version, true);
}

// Kept outside the page: the island closes while the user signs in, and the list is there at once next time.
const known: { swoop: AiSource[] | null; agents: AiSource[] | null } = { swoop: null, agents: null };
let signingIn: string | null = null;

export type ConnectStep = "working" | "signing_in" | null;

/** Every source of models, and connecting one. */
export function useAiSources(onChanged?: () => void, who: "swoop" | "agents" = "swoop") {
  const [sources, setSources] = useState(known[who]);
  const [busy, setBusy] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(signingIn);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    // The AI apps list their own best first.
    const list = (await api.swoopAiSources(who === "agents")).map((source) => (source.app ? source : { ...source, models: sortModels(source.models) }));
    known[who] = list;
    setSources(list);
    return list;
  }, [who]);
  useEffect(() => {
    load().catch((reason) => setError(String(reason)));
  }, [load]);

  const act = async (id: string, action: () => Promise<unknown>) => {
    setBusy(id);
    setError(null);
    try {
      await action();
      await load();
      onChanged?.();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  };
  const wait = (id: string | null) => {
    signingIn = id;
    setWaiting(id);
  };

  // The app's sign-in is in a window of its own; Swoop connects once it is done.
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => {
      void load().then((list) => {
        if (signingIn !== waiting || list.find((one) => one.id === waiting)?.state === "sign_in") return;
        wait(null);
        if (who === "swoop") void act(waiting, () => api.swoopAiConnect(waiting, true));
      }, () => undefined);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [waiting, load]); // eslint-disable-line react-hooks/exhaustive-deps

  const connect = (source: AiSource) =>
    act(source.id, async () => {
      if (!source.app) return installAgent();
      if (source.state === "off") return api.swoopAiConnect(source.id, true);
      if (source.state === "sign_in") {
        await api.swoopAiSignIn(source.id);
        return wait(source.id);
      }
      const outcome = await api.openResult({ type: "open_url", url: source.site! });
      if (!outcome.ok) throw new Error(outcome.message);
    });
  const disconnect = (source: AiSource) => act(source.id, () => api.swoopAiConnect(source.id, false));
  const step = (source: AiSource): ConnectStep => (waiting === source.id ? "signing_in" : busy === source.id ? "working" : null);

  return { sources, error, step, connect, disconnect, stopWaiting: () => wait(null), reload: () => void load().then(() => onChanged?.(), () => undefined) };
}

/** What a source's row says, and its button. */
export function describeSource(source: AiSource, step: ConnectStep): { detail: string; button: string | null } {
  if (step === "signing_in") return { detail: "Sign in in the window that opened", button: "Cancel" };
  if (!source.app) {
    if (step) return { detail: "Getting ready. It can take a few minutes.", button: null };
    if (!source.models.length) return { detail: "Needs one more part to work", button: "Set up" };
    return { detail: source.fromEnv ? "From this PC's environment" : "Connected", button: null };
  }
  const working = step === "working";
  switch (source.state) {
    case "connected":
      return { detail: "Connected", button: working ? null : "Disconnect" };
    case "off":
      return { detail: working ? "Connecting" : "Use the plan you already have", button: working ? null : "Connect" };
    case "sign_in":
      return { detail: "Not signed in yet", button: working ? null : "Sign in" };
    case "not_installed":
      return { detail: "Not on this PC", button: "Get" };
  }
}

/** Something that can do the work: an AI app on this PC, or Swoop's own agent on the user's keys. */
export interface AgentOption {
  id: string;
  name: string;
  /** Set for an AI app. */
  app: AiSource | null;
  sources: AiSource[];
}

export function agentOptions(sources: AiSource[]): AgentOption[] {
  return [
    ...sources.filter((source) => source.app).map((app) => ({ id: app.id, name: app.name, app, sources: [app] })),
    { id: "keys", name: "My API keys", app: null, sources: sources.filter((source) => !source.app) },
  ];
}

/** The model an agent starts on. An app lists its most capable, and most costly, first: one in the middle. */
export function startModel({ app, sources }: AgentOption): AiModel | undefined {
  const models = sources.flatMap((source) => source.models);
  return app ? models[Math.floor(models.length / 2)] : models.find((model) => /flash|haiku|luna|mini|small/.test(model.id)) ?? models[0];
}

/** Which agent does the work, on which model, and how much it thinks. */
export function useAgentChoice({
  model,
  thinking,
  onChanged,
  onAddKey,
  save = api.updateSettings,
}: {
  model: string | null;
  thinking: string | null;
  onChanged?: () => void;
  /** Where the user adds an API key; without it there is no button for that. */
  onAddKey?: () => void;
  save?: (patch: SettingsPatch) => Promise<Settings | void>;
}) {
  const { sources, error, step, connect, stopWaiting, reload } = useAiSources(undefined, "agents");
  const [failed, setFailed] = useState<string | null>(null);
  // Shown at once; the settings follow.
  const [picked, setPicked] = useState<{ model: string; thinking: string | null } | null>(null);
  const now = picked ?? { model, thinking };
  const options = sources && agentOptions(sources);
  const from = now.model?.split("/")[0];
  const current = options?.find((one) => one.sources.some((source) => source.id === from)) ?? null;
  const levels = current?.sources.flatMap((source) => source.models).find((one) => one.id === now.model)?.levels ?? [];

  const pick = (next: AiModel, level = now.thinking) => {
    const choice = { model: next.id, thinking: levelFor(next.levels, level) };
    setPicked(choice);
    setFailed(null);
    api
      .getSettings()
      // Choosing an agent is what allows agents to run.
      .then(({ agent }) => save({ agent: { ...agent, ...choice, provider: null, enabled: true } }))
      .then(() => onChanged?.(), (reason) => setFailed(String(reason)));
  };

  /** What an agent's row says, and its button. */
  const describe = (option: AgentOption): { detail: string; button: string | null } => {
    const needs = option.app ?? option.sources.find((source) => !source.models.length && !option.sources.some((one) => one.models.length));
    if (needs && (needs.state !== "connected" || step(needs) || !option.app)) return describeSource(needs, step(needs));
    const count = option.sources.reduce((sum, source) => sum + source.models.length, 0);
    if (!option.app && !count) return { detail: "OpenAI, Google and more", button: onAddKey ? "Add key" : null };
    return { detail: count === 1 ? "1 model" : `${count} models`, button: "Use" };
  };
  const act = (option: AgentOption) => {
    const { button } = describe(option);
    const first = startModel(option);
    if (button === "Use") return void (option !== current && first && pick(first));
    if (button === "Add key") return onAddKey?.();
    if (button === "Cancel") return stopWaiting();
    if (button) void connect(option.app ?? option.sources[0]);
  };

  return { options, current, model: now.model, thinking: now.thinking, levels, pick, describe, act, reload, error: failed ?? error };
}
