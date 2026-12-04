// First-run setup (objective 12): welcome, you, search mode, OCR engine (only with OCR),
// P.AI and Agents, look, folders, sources, shortcut, privacy, a live try-out, done.
// Every choice goes through the settings API as it is made or as its step is left, so
// leaving setup half-way keeps what was chosen, and setup resumes on the step it was
// left on. Indexing starts in the background as soon as folders are saved.

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useApp } from "../App";
import { api } from "../bridge/api";
import type { PluginInfo, RootConfig, SearchResult, SettingsPatch } from "../bridge/types";
import { Logo } from "../components/Logo";
import { displayHotkey, hotkeyCapTokens } from "../app/hotkey";
import { HotkeyCapture } from "../app/HotkeyInput";
import { OcrEngineSelector } from "../app/OcrEngineSelector";
import { Icon, SegmentedControl, StateNotice, Switch } from "../app/ui";
import { AppearanceControls } from "../app/views/AppearanceView";
import { SourceSwitches } from "../app/views/HomeView";
import AgentsSection from "../app/views/AgentsSection";
import AssistantSettings, { assistantName } from "../app/views/AssistantSettings";
import { rootDisplayName, samePath } from "../app/roots";
import { searchWithPlugins } from "../lib/plugins";
import {
  beginOnboardingCrossfade,
  endOnboardingCrossfade,
  nextPaint,
  prefersReducedMotion,
  supportsViewTransition,
} from "../app/transition";
import {
  applySearchMode,
  buildOnboardingInput,
  initialFolders,
  onboardingSteps,
  primaryLabel,
  rememberStep,
  savedStep,
  searchModeOf,
  type OnboardingStepId,
  type SearchMode,
} from "./logic";
import "./onboarding.css";

const COPY: Record<OnboardingStepId, { title: string; lead?: string }> = {
  welcome: {
    title: "Welcome to ProtonSearch",
    lead: "Find files, apps and history on this PC from one shortcut. Setup takes about a minute; every step can be changed later.",
  },
  name: {
    title: "What should we call you?",
    lead: "Home greets you by this name. It stays on this PC. Leave it blank to use your Windows name.",
  },
  search: {
    title: "How deep should search go?",
    lead: "You can change this per folder later in Search & Indexing.",
  },
  ocr: {
    title: "Pick an OCR engine",
    lead: "It reads text in screenshots and scans. Filename search works while it sets up.",
  },
  ai: {
    title: "Your assistant and Agents",
    lead: "Optional. Search never needs an AI account.",
  },
  appearance: {
    title: "Choose a look",
    lead: "Changes show at once in the previews and in the app.",
  },
  folders: {
    title: "Which folders should be searchable?",
    lead: "Only the folders you keep checked are indexed. Indexing runs in the background.",
  },
  sources: {
    title: "What else should search include?",
    lead: "Each source can be turned off any time on Home.",
  },
  plugins: {
    title: "Pre-installed plugins",
    lead: "These come with ProtonSearch. Notes and Weather start on; turn on any others you like. You can change them any time on the Plugins page.",
  },
  shortcut: {
    title: "Set your shortcut",
    lead: "Press it anywhere to open the launcher.",
  },
  privacy: {
    title: "Privacy and startup",
    lead: "Both are off unless you turn them on.",
  },
  demo: {
    title: "Try it",
    lead: "Type something to search. Results come from your index as it builds.",
  },
  done: { title: "You're all set" },
};

const SEARCH_MODES: { value: SearchMode; title: string; body: string }[] = [
  {
    value: "names_only",
    title: "Filenames",
    body: "Finds files and folders by name and path. Fastest and lightest; nothing is read inside files.",
  },
  {
    value: "content_and_ocr",
    title: "Filenames + OCR",
    body: "Also finds words inside documents and images. Uses more CPU while indexing; all reading stays on this PC.",
  },
];

const MODE_OPTIONS: { value: SearchMode; label: string }[] = [
  { value: "names_only", label: "Filenames" },
  { value: "content_and_ocr", label: "Filenames + OCR" },
];

/** Live search for the Try it step: the real launcher search, plugins included. */
function DemoSearch() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  useEffect(() => {
    const text = query.trim();
    if (!text) {
      setResults([]);
      return;
    }
    let alive = true;
    const timer = window.setTimeout(() => {
      searchWithPlugins({ requestId: Date.now(), query: text, scope: "all", limit: 6 }).then(
        (response) => alive && setResults(response.results.slice(0, 6)),
        () => alive && setResults([]),
      );
    }, 120);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  return (
    <div className="onboard-demo">
      <input
        className="onboard-input"
        type="search"
        value={query}
        placeholder="Try an app name, a file, 2+2 or 10 km to mi"
        aria-label="Try a search"
        spellCheck={false}
        onChange={(event) => setQuery(event.target.value)}
      />
      {query.trim() ? (
        <ul className="onboard-demo-results" aria-label="Results">
          {results.length === 0 ? <li className="onboard-note">No matches yet. The index may still be building.</li> : null}
          {results.map((result) => (
            <li key={result.id}>
              <strong>{result.title}</strong>
              <span>{result.subtitle}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <ul className="onboard-tips">
        <li>Swipe left or right on the Dynamic Island, or click its dots, to switch cards: Media, Notes, Calendar and more.</li>
        <li>Plugins add results and cards of their own. Find them under Plugins and Plugin Store.</li>
      </ul>
      <button type="button" className="btn" onClick={() => void api.showIsland().catch(() => undefined)}>
        Open the Dynamic Island
      </button>
    </div>
  );
}

/** Setup's plugin step: every built-in plugin with its Release/Beta tag and a switch. */
function PluginChoices() {
  const { settings, updateSettings } = useApp();
  const [plugins, setPlugins] = useState<PluginInfo[]>([]);
  useEffect(() => {
    api.pluginsList().then((list) => setPlugins(list.filter((plugin) => plugin.builtin)), () => setPlugins([]));
  }, []);
  // Island-card plugins (Notes, Weather, Calendar, Donna) are their island card's switch.
  const cards = settings.launcher.island.cards;
  const isOn = (plugin: PluginInfo) =>
    plugin.manifest.nativeCard ? cards.some((card) => card.id === plugin.manifest.nativeCard && card.enabled) : plugin.enabled;
  const setOn = async (plugin: PluginInfo, enabled: boolean) => {
    const native = plugin.manifest.nativeCard;
    if (native) {
      await updateSettings({
        launcher: {
          ...settings.launcher,
          island: { ...settings.launcher.island, cards: cards.map((card) => (card.id === native ? { ...card, enabled } : card)) },
        },
      });
    } else {
      setPlugins((await api.pluginSetEnabled(plugin.manifest.id, enabled)).filter((item) => item.builtin));
    }
  };
  return (
    <div className="onboard-rows">
      {plugins.map((plugin) => (
        <div key={plugin.manifest.id} className="onboard-row">
          <span>
            {plugin.manifest.name}{" "}
            <span className={"badge" + (plugin.manifest.stage === "beta" ? " badge-warn" : "")}>
              {plugin.manifest.stage === "beta" ? "Beta" : "Release"}
            </span>
            <small>{plugin.manifest.description}</small>
          </span>
          <Switch checked={isOn(plugin)} label={`Turn ${plugin.manifest.name} on`} onChange={(next) => void setOn(plugin, next)} />
        </div>
      ))}
    </div>
  );
}

export default function OnboardingView() {
  const { settings, onboarding, completeOnboarding, updateSettings } = useApp();
  const suggestions = onboarding?.suggestedRoots;
  const steps = onboardingSteps(settings.indexing.ocrEnabled);
  const [stepId, setStepId] = useState<OnboardingStepId>(() => {
    const saved = savedStep();
    return saved && steps.some((s) => s.id === saved) ? saved : "welcome";
  });
  const [back, setBack] = useState(false);
  const [name, setName] = useState(settings.userName ?? "");
  const [folders, setFolders] = useState<RootConfig[] | null>(null);
  const [excluded, setExcluded] = useState<string[]>(settings.indexing.excludedPaths);
  const [finishing, setFinishing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [finishFailed, setFinishFailed] = useState(false);
  const lastSkipRef = useRef(false);
  const savingRef = useRef(false);
  const stepRef = useRef<HTMLDivElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);

  const stepIndex = Math.max(0, steps.findIndex((s) => s.id === stepId));
  const step = steps[stepIndex];
  const copy = COPY[step.id];
  const mode = searchModeOf(settings);
  const shownFolders = folders ?? initialFolders(settings, suggestions ?? [], mode);

  // Resume here if setup is closed before it finishes.
  useEffect(() => rememberStep(step.id), [step.id]);

  // Keyboard flow: each step starts on its first control, else on the primary button.
  useEffect(() => {
    const first = stepRef.current?.querySelector<HTMLElement>(
      "input:not(:disabled), button:not(:disabled):not([tabindex='-1'])",
    );
    (first ?? primaryRef.current)?.focus();
  }, [stepIndex]);

  const fail = () => setError("Couldn't save that. Try again.");

  const save = (patch: SettingsPatch) => updateSettings(patch).then(() => setError(null), fail);

  // api.setHotkey re-registers the shortcut and rejects it when another app owns it.
  const applyHotkey = async (accelerator: string) => {
    await api.setHotkey(accelerator);
    await updateSettings({});
  };

  const move = (delta: 1 | -1) => {
    setBack(delta < 0);
    setError(null);
    const next = steps[Math.min(steps.length - 1, Math.max(0, stepIndex + delta))];
    setStepId(next.id);
  };

  const chooseMode = (next: SearchMode) => {
    setFolders(shownFolders.map((folder) => ({ ...folder, mode: next })));
    void save({ indexing: applySearchMode(settings.indexing, next) });
  };

  const pick = async (): Promise<string | null> => {
    try {
      return await api.pickFolder();
    } catch {
      setError("Couldn't open the folder picker.");
      return null;
    }
  };

  const addFolder = async () => {
    const path = await pick();
    if (!path) return; // cancelled
    if (shownFolders.some((folder) => samePath(folder.path, path))) {
      setError("That folder is already in the list.");
      return;
    }
    setError(null);
    setFolders([...shownFolders, { path, mode, enabled: true }]);
  };

  const addExclusion = async () => {
    const path = await pick();
    if (!path || excluded.some((entry) => samePath(entry, path))) return;
    setExcluded([...excluded, path]);
  };

  const saveStep = async () => {
    if (step.id === "name") {
      await updateSettings({ userName: name.trim() });
    } else if (step.id === "folders") {
      // Saving folders starts indexing in the background; setup carries on.
      await updateSettings({
        indexing: { ...settings.indexing, roots: shownFolders.filter((f) => f.enabled), excludedPaths: excluded },
      });
    }
  };

  const finish = async (skipped: boolean) => {
    if (finishing) return;
    lastSkipRef.current = skipped;
    setFinishing(true);
    setError(null);
    setFinishFailed(false);

    const complete = async () => {
      await completeOnboarding(buildOnboardingInput(settings, suggestions, skipped));
      rememberStep(null);
      if (settings.launcher.primaryMode !== "dynamic_island") {
        void updateSettings({
          launcher: { ...settings.launcher, primaryMode: "dynamic_island" },
        }).catch(() => undefined);
      }
      if (!skipped) void api.showIsland().catch(() => undefined);
    };

    // Onboarding → DesktopApp: a 160 ms root crossfade via the View Transition
    // API when available; falls back to the app shell's own 160 ms fade.
    const runCompletion = async () => {
      if (!supportsViewTransition() || prefersReducedMotion()) {
        await complete();
        return;
      }
      let completionError: unknown = null;
      beginOnboardingCrossfade();
      try {
        let transition: ViewTransition | null = null;
        try {
          transition = document.startViewTransition(async () => {
            try {
              await complete();
              await nextPaint();
            } catch (err) {
              completionError = err;
              throw err;
            }
          });
        } catch {
          // A transition could not start (e.g. one is already active): finish
          // without it rather than blocking setup.
          endOnboardingCrossfade();
          await complete();
          return;
        }
        await transition.finished.catch(() => undefined);
        if (completionError) throw completionError;
      } finally {
        endOnboardingCrossfade();
      }
    };

    try {
      await runCompletion();
    } catch {
      setFinishFailed(true);
      setFinishing(false);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (finishing || savingRef.current) return;
    if (step.id === "done") {
      void finish(false);
      return;
    }
    savingRef.current = true;
    try {
      await saveStep();
      move(1);
    } catch {
      fail();
    } finally {
      savingRef.current = false;
    }
  };

  const caps = hotkeyCapTokens(settings.hotkey);

  const renderStep = () => {
    switch (step.id) {
      case "name":
        return (
          <input
            className="onboard-input"
            type="text"
            value={name}
            maxLength={40}
            autoComplete="off"
            spellCheck={false}
            placeholder="Your name (optional)"
            aria-labelledby="onboard-title"
            onChange={(event) => setName(event.target.value)}
          />
        );

      case "search":
        return (
          <div className="onboard-choices" role="radiogroup" aria-label="Search depth">
            {SEARCH_MODES.map((option) => (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={mode === option.value}
                className={"onboard-choice" + (mode === option.value ? " is-checked" : "")}
                onClick={() => chooseMode(option.value)}
              >
                <strong>{option.title}</strong>
                <span>{option.body}</span>
              </button>
            ))}
          </div>
        );

      case "ocr":
        return <OcrEngineSelector value={settings.ocrEngine ?? "windows"} onChange={(ocrEngine) => updateSettings({ ocrEngine })} />;

      case "ai":
        return (
          <div className="onboard-rows">
            <p className="onboard-note">
              <strong>{assistantName(settings)}</strong> is the assistant in the Dynamic Island: ask by voice or text to
              find files, change settings, add notes and reminders. Name it anything; Windows asks for microphone access
              the first time.
            </p>
            <AssistantSettings />
            <p className="onboard-note">
              <strong>Agents</strong> work on longer tasks on their own. They run with your Windows permissions and send
              your prompt and the files they read to the AI provider you connect.
            </p>
            <AgentsSection />
            <p className="onboard-note">Continue without a provider to use search only; you can connect one later on the AI page.</p>
          </div>
        );

      case "appearance":
        return (
          <div className="onboard-appearance">
            <AppearanceControls />
          </div>
        );

      case "folders":
        return (
          <div className="onboard-folders">
            <ul className="onboard-folder-list" aria-label="Folders to search">
              {shownFolders.map((folder) => (
                <li key={folder.path} className="onboard-folder">
                  <input
                    type="checkbox"
                    checked={folder.enabled}
                    aria-label={"Search " + rootDisplayName(folder.path)}
                    onChange={(event) =>
                      setFolders(shownFolders.map((f) => (f.path === folder.path ? { ...f, enabled: event.target.checked } : f)))
                    }
                  />
                  <span className="onboard-folder-name">
                    <strong>{rootDisplayName(folder.path)}</strong>
                    <span>{folder.path}</span>
                  </span>
                  <SegmentedControl
                    label={"Mode for " + folder.path}
                    value={folder.mode === "names_only" ? "names_only" : "content_and_ocr"}
                    options={MODE_OPTIONS}
                    onChange={(next) => setFolders(shownFolders.map((f) => (f.path === folder.path ? { ...f, mode: next } : f)))}
                  />
                </li>
              ))}
            </ul>
            <div className="onboard-folder-actions">
              <button type="button" className="btn" onClick={() => void addFolder()}>
                Add a folder…
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => void addExclusion()}>
                Exclude a folder…
              </button>
            </div>
            {excluded.length ? (
              <ul className="onboard-excluded" aria-label="Excluded folders">
                {excluded.map((path) => (
                  <li key={path}>
                    <span>Skip {path}</span>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={"Stop excluding " + path}
                      onClick={() => setExcluded(excluded.filter((entry) => entry !== path))}
                    >
                      <Icon name="close" size={14} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        );

      case "sources":
        return <SourceSwitches />;

      case "plugins":
        return <PluginChoices />;

      case "shortcut":
        return (
          <div className="onboard-shortcut">
            <HotkeyCapture value={settings.hotkey} onCommit={applyHotkey} />
            <p className="onboard-note">
              {displayHotkey(settings.paiHotkey)} talks to {assistantName(settings)} and {displayHotkey(settings.noteHotkey)} starts a quick note.
              Change them in Settings.
            </p>
          </div>
        );

      case "privacy":
        return (
          <div className="onboard-rows">
            <div className="onboard-row">
              <span>
                Start with Windows
                <small>Starts in the background when you sign in.</small>
              </span>
              <Switch
                checked={settings.launchAtLogin}
                label="Start ProtonSearch with Windows"
                onChange={(launchAtLogin) => void save({ launchAtLogin })}
              />
            </div>
          </div>
        );

      case "demo":
        return <DemoSearch />;

      case "done":
        return settings.indexing.roots.length === 0 ? (
          <p className="onboard-note">No folders yet: add some in Search &amp; Indexing.</p>
        ) : null;

      default:
        return null;
    }
  };

  return (
    <div className="onboarding-stage">
      <div className="onboard">
        <ol className="onboard-progress" aria-label="Setup progress">
          {steps.map((item, index) => (
            <li
              key={item.id}
              className={index < stepIndex ? "is-done" : index === stepIndex ? "is-current" : undefined}
              aria-current={index === stepIndex ? "step" : undefined}
            >
              <span className="onboard-progress-bar" aria-hidden="true" />
              <span className="onboard-progress-label">{item.label}</span>
            </li>
          ))}
        </ol>
        <p className="onboard-progress-caption" aria-hidden="true">
          Step {stepIndex + 1} of {steps.length} · {step.label}
        </p>

        <form className="onboard-form" onSubmit={handleSubmit} noValidate>
          <div
            className={"onboard-step" + (step.id === "welcome" || step.id === "done" ? " is-hero" : "")}
            key={step.id}
            ref={stepRef}
            data-dir={back ? "back" : "forward"}
            role="group"
            aria-labelledby="onboard-title"
          >
            {step.id === "welcome" ? <Logo size={56} /> : null}
            <div>
              <h1 id="onboard-title">{copy.title}</h1>
              {step.id === "done" ? (
                <p className="onboard-lead">
                  Press{" "}
                  <span className="kbd-row">
                    {(caps.length > 0 ? caps : [settings.hotkey]).map((cap, index) => (
                      <span key={cap + index}>
                        {index > 0 ? <span className="kbd-plus">+</span> : null}
                        <kbd className="kbd">{cap}</kbd>
                      </span>
                    ))}
                  </span>{" "}
                  anywhere to open the launcher.
                </p>
              ) : (
                <p className="onboard-lead">{copy.lead}</p>
              )}
            </div>
            {renderStep()}
          </div>

          {error ? (
            <p className="field-error" role="alert">
              {error}
            </p>
          ) : null}
          {finishFailed ? (
            <StateNotice
              tone="error"
              role="alert"
              title="Couldn't finish setup."
              body="Your choices are saved on this PC."
              actionLabel="Try again"
              onAction={() => void finish(lastSkipRef.current)}
            />
          ) : null}

          <div className="onboard-nav">
            {stepIndex > 0 ? (
              <button type="button" className="btn btn-ghost" disabled={finishing} onClick={() => move(-1)}>
                Back
              </button>
            ) : null}
            {step.id !== "done" ? (
              <button type="button" className="linkbtn" disabled={finishing} onClick={() => void finish(true)}>
                Skip setup
              </button>
            ) : null}
            <button ref={primaryRef} type="submit" className="btn btn-primary" disabled={finishing}>
              {finishing ? "Saving…" : primaryLabel(step.id)}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
