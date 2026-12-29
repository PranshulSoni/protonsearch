// Swoop's own AI: its connections and the names of models, shared by the Swoop card and its page.

import { useCallback, useEffect, useState } from "react";
import { api } from "../bridge/api";
import type { AiModel, AiSource } from "../bridge/types";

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
let known: AiSource[] | null = null;
let signingIn: string | null = null;

export type ConnectStep = "working" | "signing_in" | null;

/** Every source of models, and connecting one. */
export function useAiSources(onChanged?: () => void) {
  const [sources, setSources] = useState(known);
  const [busy, setBusy] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(signingIn);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    // The AI apps list their own best first.
    known = (await api.swoopAiSources()).map((source) => (source.app ? source : { ...source, models: sortModels(source.models) }));
    setSources(known);
    return known;
  }, []);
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
        void act(waiting, () => api.swoopAiConnect(waiting, true));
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
