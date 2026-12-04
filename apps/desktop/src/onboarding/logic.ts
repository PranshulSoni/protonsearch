// Pure first-run onboarding logic: the step model, search-mode choices, resume
// state and the completion payload. Each choice is saved through the settings API
// as its step is left, so completion marks setup done with what is stored. No React.

import type { IndexingSettings, OnboardingInput, RootConfig, RootMode, RootSuggestion, Settings } from "../bridge/types";
import { DEFAULT_HOTKEY, parseHotkey } from "../app/hotkey";

export const ONBOARDING_STEPS = [
  { id: "welcome", label: "Welcome" },
  { id: "name", label: "You" },
  { id: "search", label: "Search" },
  { id: "ocr", label: "OCR" },
  { id: "ai", label: "AI" },
  { id: "appearance", label: "Look" },
  { id: "folders", label: "Folders" },
  { id: "sources", label: "Sources" },
  { id: "plugins", label: "Plugins" },
  { id: "shortcut", label: "Shortcut" },
  { id: "privacy", label: "Privacy" },
  { id: "demo", label: "Try it" },
  { id: "done", label: "Done" },
] as const;

export type OnboardingStepId = (typeof ONBOARDING_STEPS)[number]["id"];
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

/** The steps for the current choices: the OCR engine step only when OCR is on. */
export function onboardingSteps(ocr: boolean): OnboardingStep[] {
  return ONBOARDING_STEPS.filter((step) => ocr || step.id !== "ocr");
}

export function primaryLabel(step: OnboardingStepId): string {
  if (step === "welcome") return "Get started";
  if (step === "done") return "Open launcher";
  return "Continue";
}

/** "Filenames" (names and paths) or "Filenames + OCR" (also text inside documents and images). */
export type SearchMode = Extract<RootMode, "names_only" | "content_and_ocr">;

export function searchModeOf(settings: Settings): SearchMode {
  return settings.indexing.ocrEnabled ? "content_and_ocr" : "names_only";
}

/** The indexing settings for a search mode. Filenames turns OCR and document reading off. */
export function applySearchMode(indexing: IndexingSettings, mode: SearchMode): IndexingSettings {
  const deep = mode === "content_and_ocr";
  return {
    ...indexing,
    contentEnabled: deep,
    ocrEnabled: deep,
    roots: indexing.roots.map((root) => ({ ...root, mode })),
  };
}

/** Folders offered on the Folders step: the saved ones, else the suggested folders that exist. */
export function initialFolders(settings: Settings, suggestions: RootSuggestion[], mode: SearchMode): RootConfig[] {
  if (settings.indexing.roots.length > 0) return settings.indexing.roots;
  return suggestions.filter((s) => s.exists).map((s) => ({ path: s.path, mode, enabled: true }));
}

/** Where setup was left, so an interrupted setup resumes there. */
const STEP_KEY = "protonsearch.onboardingStep";

export function savedStep(): OnboardingStepId | null {
  try {
    const id = window.localStorage.getItem(STEP_KEY);
    return ONBOARDING_STEPS.some((step) => step.id === id) ? (id as OnboardingStepId) : null;
  } catch {
    return null;
  }
}

export function rememberStep(id: OnboardingStepId | null): void {
  try {
    if (id) window.localStorage.setItem(STEP_KEY, id);
    else window.localStorage.removeItem(STEP_KEY);
  } catch {
    /* storage unavailable: setup starts from the beginning next time */
  }
}

/**
 * Folders indexed on completion: the saved ones, or, for a profile with none
 * yet, the engine's suggested known folders that exist (Desktop, Documents,
 * Downloads, Pictures) in their default mode, so search finds files at once.
 */
export function completionRoots(settings: Settings, suggestions: RootSuggestion[] = []): RootConfig[] {
  if (settings.indexing.roots.length > 0) return settings.indexing.roots;
  return suggestions
    .filter((suggestion) => suggestion.exists)
    .map((suggestion) => ({ path: suggestion.path, mode: suggestion.defaultMode, enabled: true }));
}

/**
 * Completion payload from the saved settings. Saved folders and agent state
 * pass through unchanged instead of being reset.
 */
export function buildOnboardingInput(
  settings: Settings,
  suggestions: RootSuggestion[] = [],
  skipped = false,
): OnboardingInput {
  const hotkey = parseHotkey(settings.hotkey);
  const roots = completionRoots(settings, suggestions);
  return {
    userName: settings.userName?.trim() || null,
    roots,
    // Added default folders (Documents is content) need content indexing on.
    contentEnabled:
      settings.indexing.contentEnabled ||
      (settings.indexing.roots.length === 0 && roots.some((root) => root.mode !== "names_only")),
    ocrEnabled: settings.indexing.ocrEnabled,
    ocrEngine: settings.ocrEngine ?? "windows",
    hotkey: hotkey.ok ? hotkey.accelerator : DEFAULT_HOTKEY,
    agentOptIn: settings.agent.enabled,
    ...(skipped ? { skipped: true } : {}),
  };
}
