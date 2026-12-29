// Pay as you go: the user's own OpenRouter account, connected in their browser
// (src-tauri/src/pay_as_you_go.rs). They pay OpenRouter; Swoop only gets a key with a limit.

import { useSyncExternalStore } from "react";
import { api } from "../bridge/api";

export type PayStep = "preparing" | "browser" | null;

// Kept outside the card: the island closes while the user is in the browser.
let step: PayStep = null;
let running: Promise<void> | null = null;
const listeners = new Set<() => void>();
const setStep = (next: PayStep) => {
  step = next;
  listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Where the sign-in is, or null when none is running. */
export const usePayStep = () => useSyncExternalStore(subscribe, () => step);

async function connect(): Promise<void> {
  setStep("preparing");
  const status = await api.piInstallStatus();
  if (!status.path) {
    if (!status.nodeOk) await api.pluginInstallLanguage("Node");
    await api.piInstall((await api.piInstallPlan()).version, true);
  }
  setStep("browser");
  await api.payConnect();
}

/** Installs the agent if it is missing, then signs in. Resolves once agents can run. */
export function connectPay(): Promise<void> {
  running ??= connect().finally(() => {
    running = null;
    setStep(null);
  });
  return running;
}

export const cancelPay = () => (step === "preparing" ? api.piInstallCancel() : api.payCancel());

export async function addCredit(): Promise<void> {
  const outcome = await api.openResult({ type: "open_url", url: "https://openrouter.ai/settings/credits" });
  if (!outcome.ok) throw new Error(outcome.message);
}

export const dollars = (amount: number) =>
  amount > 0 && amount < 0.01 ? "under $0.01" : `$${amount.toFixed(2)}`;

/** The three to choose from without knowing any model. OpenRouter keeps "latest" pointing at the newest. */
export const PAY_MODELS = [
  { id: "openrouter/~anthropic/claude-haiku-latest", name: "Fast", detail: "Costs least" },
  { id: "openrouter/~anthropic/claude-sonnet-latest", name: "Smart", detail: "Costs more" },
  { id: "openrouter/~anthropic/claude-opus-latest", name: "Best", detail: "Costs most" },
];

const NAMES: Record<string, string> = { gpt: "GPT", glm: "GLM", deepseek: "DeepSeek", openai: "OpenAI" };

/** "openrouter/~anthropic/claude-haiku-latest" -> "Claude Haiku", "claude-haiku-5-5" -> "Claude Haiku 5.5". */
export function modelName(model: string): string {
  return (model.split("/").pop() ?? model)
    .replace(/^~|-latest(?=:|$)/g, "")
    .replace(/(\d)-(?=\d(?:-|$))/g, "$1.")
    .split("-")
    .map((word) => NAMES[word] ?? word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}
