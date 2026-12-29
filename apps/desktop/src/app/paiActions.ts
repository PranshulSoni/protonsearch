// Swoop agent app control. Its answers end with `@pai {json}` lines (catalogue in
// ps-agent's preamble); this module parses them and runs them. Island actions
// (search, card, hide) are broadcast to the island window, which owns that state.

import { api, isTauriRuntime } from "../bridge/api";
import type { CardEdit, IndexCommand, Theme } from "../bridge/types";
import { upsertReminder } from "../lib/todoStore";
import { addNoteNow } from "../lib/notesStore";
import { buildAgentRunRequest, createAgentRunId } from "./agentRun";
import { localIso } from "../island/cards/CalendarCard";
import { addEvent } from "../lib/calendarStore";
import { openWithPlugins } from "../lib/plugins";
import { cardOf, pluginNamed, setCardEnabled } from "./islandLogic";

export interface PaiAction {
  do: string;
  [key: string]: unknown;
}

const ACTION_LINE = /^[ \t]*`?@pai\s+(\{.*?)`?[ \t]*$/gm;

/** Splits an answer into the text to show or speak and the actions to run. */
export function parsePai(text: string): { speech: string; actions: PaiAction[] } {
  const actions: PaiAction[] = [];
  const speech = text
    .replace(ACTION_LINE, (_, json: string) => {
      try {
        const action = JSON.parse(json) as PaiAction;
        if (action && typeof action.do === "string") actions.push(action);
      } catch {
        // A malformed line is dropped, never shown as text. A lost plugin is worth a word.
        if (json.includes('"create_plugin"')) return "The plugin's code arrived broken. Ask again to retry.";
      }
      return "";
    })
    .replace(/```\s*```/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { speech, actions };
}

/** Short human label for an action chip. */
export function describePai(action: PaiAction): string {
  const v = (key: string) => String(action[key] ?? "");
  switch (action.do) {
    case "search":
      return (action.open ? "Open " : "Find ") + "“" + v("query") + "”";
    case "card":
      return "Show " + v("card").replace(/^plugin:/, "") + " card";
    case "cards":
      return "Change which cards show";
    case "edit_card":
      return (action.reset === true ? "Reset " : "Edit ") + v("card") + " card";
    case "card_version":
      return v("card").replace(/^plugin:/, "") + (v("version") === "original" ? ": Swoop's original" : v("version") === "previous" ? ": the version before" : ": version " + v("version"));
    case "make_theme":
      return "Theme “" + v("name") + "”";
    case "theme":
      return v("id") ? "Theme " + v("id") : "Swoop's own look";
    case "app":
      return "Open " + v("page") + " page";
    case "volume":
    case "brightness":
      return action.do[0].toUpperCase() + action.do.slice(1) + " " + v("percent") + "%";
    case "mute":
    case "wifi":
    case "bluetooth":
      return (action.do === "mute" ? "Mute" : action.do === "wifi" ? "Wi-Fi" : "Bluetooth") + (action.on === false ? " off" : " on");
    case "media":
      return "Media: " + v("action");
    case "windows_settings":
      return "Windows settings: " + v("page");
    case "index":
      return "Index: " + v("command");
    case "todo":
    case "reminder":
      return "Reminder “" + v("title") + "”" + (action.due ? " · " + v("due") + (action.time ? " " + v("time") : "") : "");
    case "note":
      return "Note “" + v("text").split("\n")[0].slice(0, 40) + "”";
    case "event":
      return "Event “" + v("title") + "” · " + v("date") + (action.time ? " " + v("time") : "");
    case "dark_mode":
      return "Dark mode " + (action.on === false ? "off" : "on");
    case "resolution":
      return "Resolution " + v("width") + "×" + v("height");
    case "settings_page":
      return "Settings: " + v("page");
    case "hide":
      return "Hide the island";
    case "agent":
      return "Start agent: " + v("prompt").slice(0, 40);
    case "agents_stop":
      return "Stop all agents";
    case "setting":
      return "Set " + v("key") + " to " + v("value");
    case "launcher":
      return "Launcher" + (action.query ? ": “" + v("query") + "”" : "");
    case "plugin":
      return "Plugin: " + v("command");
    case "create_plugin": {
      // Only its folder is known until it is added: "water-tracker" is "Water tracker".
      const folder = v("folder").split(/[\\/]/).filter(Boolean).pop() ?? "";
      return "Add " + String((action.manifest as { name?: unknown } | undefined)?.name ?? (folder.charAt(0).toUpperCase() + folder.slice(1)).replace(/-/g, " "));
    }
    default:
      return action.do;
  }
}

export const PAI_ISLAND_EVENT = "pai:island";
export const PAI_NAVIGATE_EVENT = "pai:navigate";
export const PAI_LAUNCHER_EVENT = "pai:launcher";

/** App settings the agent may change. A value must keep the stored type; enum values are checked by the engine. */
const SETTING_KEYS = [
  "theme", "density", "motion", "launchAtLogin", "webSearchEnabled", "webSearchEngine", "ocrEngine",
  "privacy.activityHistory", "privacy.clipboardHistory", "privacy.browserHistory", "privacy.gitIndexing",
  "privacy.applications", "privacy.recentFiles", "indexing.contentEnabled", "indexing.ocrEnabled", "agent.enabled",
];

async function changeSetting(key: string, value: unknown): Promise<void> {
  if (!SETTING_KEYS.includes(key)) return;
  const settings = (await api.getSettings()) as unknown as Record<string, unknown>;
  const [section, field] = key.split(".");
  if (!field) {
    if (typeof settings[section] !== typeof value) return;
    await api.updateSettings({ [section]: value });
    return;
  }
  const current = settings[section] as Record<string, unknown>;
  if (typeof current[field] !== typeof value) return;
  await api.updateSettings({ [section]: { ...current, [field]: value } });
}

/** Sends to every app window (Tauri), or to this page in the browser preview. */
async function broadcast(name: string, payload: unknown): Promise<void> {
  if (isTauriRuntime()) {
    const { emit } = await import("@tauri-apps/api/event");
    await emit(name, payload);
  } else {
    window.dispatchEvent(new CustomEvent(name, { detail: payload }));
  }
}

/** Listens to a Swoop broadcast; returns the unsubscribe function. */
export function onPai<T>(name: string, handler: (payload: T) => void): () => void {
  if (isTauriRuntime()) {
    let off: (() => void) | null = null;
    let disposed = false;
    void import("@tauri-apps/api/event").then(({ listen }) =>
      listen<T>(name, (event) => handler(event.payload)).then((fn) => {
        if (disposed) fn();
        else off = fn;
      }),
    );
    return () => {
      disposed = true;
      off?.();
    };
  }
  const listener = (event: Event) => handler((event as CustomEvent<T>).detail);
  window.addEventListener(name, listener);
  return () => window.removeEventListener(name, listener);
}

const percent = (value: unknown) => Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
const oneOf = (value: unknown, allowed: string[]) => (allowed.includes(String(value)) ? String(value) : null);
const PAGES = ["plugins", "connect", "plugin-store", "appearance", "preferences"];
// Pages from before every feature became a plugin.
const PAGE_ALIASES: Record<string, string> = {
  home: "plugins",
  indexes: "plugin:search",
  workflows: "plugin:agents",
  ai: "plugin:agents",
  todo: "plugin:reminders",
};

const WAITING_PAGE = "swoop.page.waiting";

/** The page to open on, when one was asked for just before the app window was there. */
export function takeWaitingPage(): string | null {
  const [page, at] = JSON.parse(localStorage.getItem(WAITING_PAGE) ?? "[null,0]") as [string | null, number];
  localStorage.removeItem(WAITING_PAGE);
  return Date.now() - at < 15_000 ? page : null;
}

/** Runs one action. Unknown or invalid actions are ignored. */
export async function runPaiAction(action: PaiAction): Promise<void> {
  switch (action.do) {
    case "search":
    case "card":
    case "hide":
      if (action.do !== "hide") await api.showIsland().catch(() => undefined);
      return broadcast(PAI_ISLAND_EVENT, action);
    case "app": {
      const name = PAGE_ALIASES[String(action.page)] ?? String(action.page);
      const page = /^plugin:[\w.-]+$/.test(name) ? name : oneOf(name, PAGES);
      // Both ways: a window that is only now opening doesn't hear the broadcast.
      if (page) localStorage.setItem(WAITING_PAGE, JSON.stringify([page, Date.now()]));
      await api.showMain();
      if (page) await broadcast(PAI_NAVIGATE_EVENT, page);
      return;
    }
    case "volume":
      return api.setVolume(percent(action.percent));
    case "brightness":
      return api.setBrightness(percent(action.percent));
    case "mute":
      return api.setMuted(action.on !== false);
    case "wifi":
      return api.setWifi(action.on !== false);
    case "bluetooth":
      return api.setBluetooth(action.on !== false);
    case "media": {
      const command = oneOf(action.action, ["play", "pause", "next", "previous"]);
      return command ? api.mediaCommand(command) : undefined;
    }
    case "windows_settings":
      return api.openSettings(String(action.page ?? ""));
    case "index": {
      const command = oneOf(action.command, ["refresh", "pause", "resume"]);
      return command ? api.indexCommand(command as IndexCommand) : undefined;
    }
    case "todo":
    case "reminder": {
      const title = String(action.title ?? "").trim();
      if (!title) return;
      const day = /^\d{4}-\d{2}-\d{2}$/.test(String(action.due)) ? String(action.due) : undefined;
      const time = /^\d{2}:\d{2}$/.test(String(action.time)) ? String(action.time) : undefined;
      return upsertReminder({
        title,
        dueDate: day ? (time ? `${day}T${time}` : day) : undefined,
        priority: (oneOf(action.priority, ["low", "medium", "high"]) as "low" | "medium" | "high" | null) ?? undefined,
        repeat: (oneOf(action.repeat, ["daily", "weekdays", "weekly", "monthly", "yearly"]) as never) ?? undefined,
        notes: typeof action.notes === "string" ? action.notes : undefined,
      });
    }
    case "note": {
      const text = String(action.text ?? "").trim();
      return text ? addNoteNow(text) : undefined;
    }
    case "event": {
      // The island calendar (on this PC): a timed entry (default 60 minutes) or an all-day one.
      const title = String(action.title ?? "").trim();
      const date = String(action.date ?? "");
      if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
      const [y, m, d] = date.split("-").map(Number);
      const time = /^\d{2}:\d{2}$/.test(String(action.time)) ? String(action.time) : null;
      if (!time) {
        const next = new Date(y, m - 1, d + 1).toLocaleDateString("sv-SE");
        addEvent({ title, start: date, end: next, allDay: true });
        return;
      }
      const [h, min] = time.split(":").map(Number);
      const start = new Date(y, m - 1, d, h, min);
      const minutes = Math.max(5, Math.min(24 * 60, Number(action.minutes) || 60));
      const end = new Date(start.getTime() + minutes * 60_000);
      addEvent({ title, start: localIso(start), end: localIso(end), allDay: false });
      return;
    }
    case "dark_mode":
      return api.setDarkMode(action.on !== false);
    case "resolution":
      return api.setResolution(Math.round(Number(action.width)), Math.round(Number(action.height)));
    case "settings_page":
      return api.openSettingsUri(String(action.page ?? ""));
    case "agent": {
      // A new Agents-tab agent; several lines start several agents.
      const prompt = String(action.prompt ?? "").trim();
      if (prompt) await api.agentStart(buildAgentRunRequest(createAgentRunId(), prompt));
      return;
    }
    case "agents_stop":
      await api.agentStopAll();
      return;
    case "setting":
      return changeSetting(String(action.key ?? ""), action.value);
    case "plugin": {
      // A plugin command the agent saw in "Results from the user's plugins" (pai permission only).
      const id = String(action.command ?? "");
      if (id.startsWith("plugin-run:")) await openWithPlugins({ type: "run_workflow", id });
      return;
    }
    case "cards": {
      const plugins = await api.pluginsList();
      const find = (name: unknown) => pluginNamed(plugins, String(name));
      const list = (value: unknown) => (Array.isArray(value) ? value.map(find).filter((p) => p !== undefined) : []);
      const { launcher } = await api.getSettings();
      let { cards, order = [] } = launcher.island;
      for (const on of [true, false]) {
        for (const { manifest, enabled } of list(on ? action.show : action.hide)) {
          if (manifest.nativeCard) cards = setCardEnabled(cards, manifest.nativeCard, on);
          // Access to the PC or the internet is the user's to give, on the Plugins page.
          else if (enabled !== on && !(on && (manifest.run?.length || manifest.permissions.length))) await api.pluginSetEnabled(manifest.id, on);
        }
      }
      const first = list(action.order).map(({ manifest }) => cardOf(manifest)).filter((id) => id !== null);
      const all = [...order, ...cards.map((card) => card.id as string)];
      if (first.length) order = [...new Set([...first, ...all])];
      await api.updateSettings({ launcher: { ...launcher, island: { ...launcher.island, cards, order } } });
      return;
    }
    case "edit_card": {
      const { card, name, accent, background, font, size, corners, css, hide, reset } = action as Partial<CardEdit> & { card?: string; reset?: boolean };
      await api.cardEdit(String(card), { name, accent, background, font, size, corners, css, hide, reset });
      return;
    }
    case "card_version": {
      const { switchVersion } = await import("./views/CardVersions");
      await switchVersion(String(action.card ?? "").replace(/^plugin:/, ""), String(action.version ?? "previous"), false);
      return;
    }
    case "make_theme": {
      const { do: _, ...theme } = action;
      await api.themeMake(theme as unknown as Theme);
      return;
    }
    case "theme":
      await api.themeUse(String(action.id ?? ""));
      return;
    case "launcher": {
      await api.showLauncher();
      const query = String(action.query ?? "").trim();
      if (query) await broadcast(PAI_LAUNCHER_EVENT, query);
      return;
    }
    default:
      return;
  }
}

/**
 * Files and web pages can hold injected instructions, so once an agent has read any, only
 * these harmless actions run on their own; the rest wait for a click on their chip.
 */
const AUTO_SAFE = ["edit_card", "card_version", "make_theme", "theme", "cards", "search", "card", "hide", "app", "launcher", "note", "event", "todo", "reminder", "volume", "mute", "brightness", "media"];

/**
 * A new card (create_plugin) always waits for its own button (AgentChat's AddCard), so nothing
 * may take the user away from the chat before they have seen it.
 */
export function autoRunnable(actions: PaiAction[], readOutside = true): PaiAction[] {
  const offers = actions.some((action) => action.do === "create_plugin");
  return actions.filter((action) => action.do !== "create_plugin" && !(offers && ["card", "app", "hide", "launcher"].includes(action.do)) && (!readOutside || AUTO_SAFE.includes(action.do)));
}

/** Runs actions in order; one failure does not stop the rest. */
export async function runPaiActions(actions: PaiAction[]): Promise<void> {
  for (const action of actions) await runPaiAction(action).catch(() => undefined);
}
