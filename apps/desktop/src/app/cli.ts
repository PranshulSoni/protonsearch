// The `swoop` command line. The terminal program (src-tauri/cli/swoop.rs) only passes words on;
// they run here, in one of the app's own windows, with the same functions its buttons use.
// Every command returns data: printed as short text, or as JSON with --json.

import { invoke } from "@tauri-apps/api/core";
import { api, isTauriRuntime } from "../bridge/api";
import BRIDGE from "../bridge/api.ts?raw";
import type { CardEdit, PluginInfo, SearchScope, Settings } from "../bridge/types";
import { listEvents } from "../lib/calendarStore";
import { listNotes } from "../lib/notesStore";
import { clearPluginStorage, openWithPlugins, searchWithPlugins } from "../lib/plugins";
import { completed, listTodos, saveTodoNow } from "../lib/todoStore";
import { cardOf, enabledCards, placeOf, sortByOrder } from "./islandLogic";
import { runPaiAction, type PaiAction } from "./paiActions";
import { SECTION_TITLES } from "./sections";
import { offered } from "./views/StoreInstall";
import { canDo } from "./views/pluginLook";

export const HELP = `swoop: control Swoop from a terminal. It starts Swoop when it isn't open.

LOOK
  swoop status                       what Swoop is doing
  swoop search <words>               files, apps, notes, plugins... --in=files|folders|apps|clipboard|browser|git|ocr
  swoop open <number|path|url>       open a result of the last search, a file or a web page
  swoop look [card|app] [file.png]   save a picture of the island, one card or the app window

ISLAND
  swoop show [card]                  open the island, on a card if you name one
  swoop hide
  swoop cards                        the cards on the island, in order
  swoop cards order <card> <card>    put these first, in this order
  swoop cards edit <card> name="My card" accent=#ff8800 background=#102030 size=large font=serif
                                     corners=square "hide=part,part" "css=..."
  swoop cards reset <card>           back to Swoop's design

PLUGINS
  swoop plugins                      every plugin, and whether it is on
  swoop plugins info <id>            its settings, access and problems
  swoop plugins on|off <id>
  swoop plugins set <id> key=value   change its settings
  swoop plugins add <folder>         install or update one from a folder (Swoop checks it first)
  swoop plugins remove <id>
  swoop plugins log <id>             why it doesn't work
  swoop plugins guide                how to write a plugin
  swoop store [words]                plugins in the Plugin Store
  swoop store install <id>

APP
  swoop app [page]                   open the window: plugins, plugin-store, connect, appearance, preferences, plugin:<id>
  swoop settings [name]              all settings, or the ones under a name
  swoop settings set <name> <value>  for example: swoop settings set launcher.island.glass true
  swoop shortcut <what> <keys>       launcher, pai, note or card:<card>; keys like Alt+Space, or none
  swoop index refresh|pause|resume
  swoop quit

YOUR THINGS
  swoop note <text>                  swoop notes
  swoop remind <title> due=2027-01-31 time=09:00 repeat=weekly priority=high
  swoop reminders                    swoop reminders done <title>
  swoop event <title> date=2027-01-31 time=14:00 minutes=30
  swoop events                       the next 30 days
  swoop agent <task>                 give an agent a task
  swoop agents                       swoop agents stop

THIS PC
  swoop pc                           sound, screen, Wi-Fi, Bluetooth, battery
  swoop volume|brightness <0-100>    swoop mute|mic|wifi|bluetooth|dark|awake on|off
  swoop media [play|pause|next|previous]

EVERYTHING ELSE
  swoop call                         every function Swoop has, with what it takes
  swoop call <function> <value>...   run one; a value is text or JSON

Add --json to any command for JSON. A lone - is replaced by what is piped in.
Commands that give access or delete ask for --yes: only add it when the user agreed.
It exits with 0 when it worked; otherwise it exits with 1 and says what to do.`;

/** Something the person at the terminal can fix; its text is all they see. */
class Stop extends Error {}
const stop = (text: string): never => {
  throw new Stop(text);
};

interface Words {
  words: string[];
  /** key=value words. */
  fields: Record<string, string>;
  flags: Record<string, string>;
}

export function parse(args: string[]): Words {
  const out: Words = { words: [], fields: {}, flags: {} };
  for (const arg of args) {
    const flag = /^--([a-z]+)(?:=([\s\S]*))?$/.exec(arg);
    const field = /^([A-Za-z][\w.-]*)=([\s\S]*)$/.exec(arg);
    if (flag) out.flags[flag[1]] = flag[2] ?? "";
    else if (field) out.fields[field[1]] = field[2];
    else out.words.push(arg);
  }
  return out;
}

/** JSON when it is JSON, else the text itself. */
const value = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

/** Rows as "a  b  c", an object as "key: value", text as it is. */
export function print(data: unknown): string {
  if (data === undefined || data === null) return "Done.";
  if (typeof data !== "object") return String(data);
  const flat = (item: unknown): string =>
    item === null || item === undefined ? "-" : typeof item === "object" ? JSON.stringify(item) : String(item);
  if (Array.isArray(data)) {
    if (!data.length) return "Nothing.";
    if (typeof data[0] !== "object") return data.map(flat).join("\n");
    const keys = Object.keys(data[0] as object).filter((key) => data.some((row) => ![undefined, null, ""].includes((row as Record<string, never>)[key])));
    const rows = [keys, ...data.map((row) => keys.map((key) => flat((row as Record<string, unknown>)[key]).replace(/\s+/g, " ")))];
    // One very long cell must not push the others off the screen.
    const widths = keys.map((_, at) => Math.min(48, Math.max(...rows.map((row) => row[at].length))));
    return rows.map((row) => row.map((cell, at) => (at === row.length - 1 ? cell : cell.padEnd(widths[at]))).join("  ").trimEnd()).join("\n");
  }
  if (!Object.keys(data).length) return "Nothing.";
  return Object.entries(data)
    .map(([key, item]) => `${key}: ${flat(item)}`)
    .join("\n");
}

const onOff = (word: string | undefined) => (word === "on" ? true : word === "off" ? false : stop("Say on or off."));
const amount = (word: string | undefined) => {
  const number = Number(word);
  return word && number >= 0 && number <= 100 ? Math.round(number) : stop("Give a number from 0 to 100.");
};
const day = (text: string | undefined) => (text === undefined || /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : stop(`"${text}" isn't a date. Write it as 2027-01-31.`));
const clock = (text: string | undefined) => (text === undefined || /^([01]\d|2[0-3]):[0-5]\d$/.test(text) ? text : stop(`"${text}" isn't a time. Write it as 09:30.`));
const oneOf = (text: string | undefined, allowed: readonly string[], what: string) =>
  text === undefined || allowed.includes(text) ? text : stop(`"${text}" isn't a ${what}. Use one of: ${allowed.join(", ")}.`);
const agreed = ({ flags }: Words, text: string) => ("yes" in flags ? undefined : stop(`${text} Ask the user first; if they agree, run it again with --yes.`));

/** "color converter", "Color-Converter", "plugin:color-converter" and a card's own id all find it. */
async function plugin(name: string | undefined, list?: PluginInfo[]): Promise<PluginInfo> {
  if (!name) return stop("Which plugin? `swoop plugins` lists them.");
  const plain = (text: string | null | undefined) => (text ?? "").toLowerCase().replace(/^plugin:/, "").replace(/[\s_-]+/g, "");
  const plugins = list ?? (await api.pluginsList());
  const same = (test: (one: PluginInfo) => string | null | undefined) => plugins.find((one) => plain(test(one)) === plain(name));
  return (
    same((one) => one.manifest.id) ??
    same((one) => one.manifest.nativeCard) ??
    same((one) => one.manifest.name) ??
    stop(`There is no plugin "${name}". \`swoop plugins\` lists them.`)
  );
}

const isOn = (settings: Settings) => (one: PluginInfo) =>
  one.manifest.nativeCard ? enabledCards(settings.launcher.island.cards).some((card) => card.id === one.manifest.nativeCard) : one.enabled;

async function cardList(): Promise<{ card: string; name: string }[]> {
  const [settings, plugins, edits] = await Promise.all([api.getSettings(), api.pluginsList(), api.cardEdits()]);
  const { cards, order } = settings.launcher.island;
  const shown = plugins.filter((one) => cardOf(one.manifest) && isOn(settings)(one) && one.runnable);
  return sortByOrder(sortByOrder(shown, (one) => placeOf(one.manifest), cards.map((card) => card.id as string)), (one) => placeOf(one.manifest, order), order).map((one) => {
    const card = cardOf(one.manifest)!;
    return { card, name: edits[card]?.name || one.manifest.name };
  });
}

async function cardId(name: string | undefined): Promise<string> {
  const found = await plugin(name);
  return cardOf(found.manifest) ?? stop(`${found.manifest.name} works inside Search and has no card.`);
}

/** Puts `next` where `path` points, in a copy. The old value's type must stay. */
export function withValue(settings: Settings, path: string, next: unknown): Record<string, unknown> {
  const [top, ...rest] = path.split(".");
  const patch = { [top]: structuredClone((settings as unknown as Record<string, unknown>)[top]) } as Record<string, unknown>;
  let holder = patch;
  let key = top;
  for (const name of rest) {
    const inner = holder[key];
    if (typeof inner !== "object" || inner === null) return stop(`There is no setting "${path}". \`swoop settings\` lists them.`);
    holder = inner as Record<string, unknown>;
    key = name;
  }
  const old = holder[key];
  if (old === undefined || !(key in holder)) return stop(`There is no setting "${path}". \`swoop settings\` lists them.`);
  // A number for a text setting is still text ("12" as a name).
  const kept = typeof old === "string" && typeof next === "number" ? String(next) : next;
  const kind = (item: unknown) => (Array.isArray(item) ? "list" : typeof item);
  if (old !== null && kind(kept) !== kind(old)) return stop(`${path} is ${kind(old) === "boolean" ? "true or false" : `a ${kind(old)}`}, now ${JSON.stringify(old)}.`);
  holder[key] = kept;
  return patch;
}

const settingsAt = (settings: unknown, path: string) => path.split(".").reduce<unknown>((item, key) => (item as Record<string, unknown> | null)?.[key], settings);

/** { a: { b: 1 } } as [{ setting: "a.b", value: 1 }]. */
const flatten = (item: unknown, path: string): { setting: string; value: unknown }[] =>
  typeof item === "object" && item !== null && !Array.isArray(item) && Object.keys(item).length
    ? Object.entries(item).flatMap(([key, inner]) => flatten(inner, path ? `${path}.${key}` : key))
    : [{ setting: path, value: item }];

/** The functions `swoop call` runs, with their types, read from the bridge's own source. */
export const functions = (): Record<string, string> =>
  Object.fromEntries([...BRIDGE.slice(BRIDGE.indexOf("type Bridge = {"), BRIDGE.indexOf("const tauriBridge")).matchAll(/^ {2}(\w+)(\(.*\): .*);$/gm)].map(([, name, takes]) => [name, name + takes]));

/** The answer to a question Swoop asks the user; answering it for them would make it pointless. */
const USER_ONLY = ["agentApprove", "openskyApprove", "confirmNativeAction"];
const NEEDS_YES = ["pluginSetEnabled", "pluginUninstall", "pluginStoreInstall", "updateInstall", "agentDelete", "piProviderRemove", "aiConnect", "piInstall", "notificationsClear"];

const LAST_SEARCH = "swoop.cli.search";
const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));
const when = (at: number | null | undefined) => (at ? new Date(at).toLocaleString("sv-SE").slice(0, 16) : null);
const pai = (action: PaiAction) => runPaiAction(action);

/** `folder` is where the terminal is. */
async function run(input: Words, folder: string): Promise<unknown> {
  const { words, fields, flags } = input;
  const [command = "help", first, ...more] = words;
  const text = words.slice(1).join(" ").trim();
  const path = (name: string) => (/^([A-Za-z]:|[\\/])/.test(name) ? name : `${folder}\\${name}`);

  switch (command) {
    case "help":
      return HELP;

    // Look
    case "status": {
      const [info, status, settings, cards] = await Promise.all([api.appInfo(), api.getStatus(), api.getSettings(), cardList()]);
      return {
        version: info.version,
        island: settings.launcher.primaryMode === "dynamic_island" ? `on, ${cards.length} cards` : "off",
        search: `${status.state}, ${status.filenameEntries} files`,
        agent: status.agent?.state ?? "not_configured",
        warnings: status.warnings.length ? status.warnings.join(" ") : "none",
      };
    }
    case "search": {
      const query = text || stop("What should Swoop look for? For example: swoop search holiday photos");
      const scope = oneOf(flags.in, ["all", "photos", "files", "folders", "content", "apps", "clipboard", "browser", "git", "ocr", "actions", "settings"], "place to search") as SearchScope | undefined;
      const { results } = await searchWithPlugins({ requestId: Date.now(), query, scope: scope ?? "all", limit: Number(flags.limit) || 10 });
      localStorage.setItem(LAST_SEARCH, JSON.stringify(results.map(({ action }) => action)));
      return results.map((result, at) => ({ number: at + 1, title: result.title, kind: result.kind, where: result.path ?? result.subtitle }));
    }
    case "open": {
      if (!text) return stop("Open what? A number from the last search, a file or a web page.");
      const actions = JSON.parse(localStorage.getItem(LAST_SEARCH) ?? "[]") as Parameters<typeof openWithPlugins>[0][];
      const action = /^\d+$/.test(text)
        ? (actions[Number(text) - 1] ?? stop(`The last search had ${actions.length} results.`))
        : /^https?:\/\//i.test(text)
          ? ({ type: "open_url", url: text } as const)
          : ({ type: "open_path", path: path(text) } as const);
      const outcome = await openWithPlugins(action);
      return outcome.ok ? outcome.message || "Opened." : stop(outcome.message);
    }
    case "look": {
      const file = words.slice(1).find((word) => /\.png$/i.test(word));
      const card = words.slice(1).find((word) => word !== file);
      const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
      const label = card === "app" ? "main" : "island";
      const hidden = !(await (await WebviewWindow.getByLabel(label))?.isVisible());
      if (label === "main") await api.showMain();
      else if (card) await pai({ do: "card", card: await cardId(card) });
      else if (hidden) await api.showIsland();
      // Let it open and load.
      await wait(1500);
      const saved = await invoke<string>("cli_look", { label, file: file ? path(file) : null });
      if (hidden && label === "island") await pai({ do: "hide" });
      return saved;
    }

    // Island
    case "show":
      if (first) await pai({ do: "card", card: await cardId(text) });
      else await api.showIsland();
      return "The island is open.";
    case "hide":
      await pai({ do: "hide" });
      return "The island is closed.";
    case "cards": {
      if (!first) return cardList();
      if (first === "order") {
        if (!more.length) return stop("Name the cards in the order you want, for example: swoop cards order media weather");
        const plugins = await api.pluginsList();
        await pai({ do: "cards", order: await Promise.all(more.map(async (name) => (await plugin(name, plugins)).manifest.id)) });
        return cardList();
      }
      if (first !== "edit" && first !== "reset") return stop("Use: swoop cards, cards order, cards edit or cards reset.");
      const card = await cardId(more.join(" "));
      if (first === "reset") return (await api.cardEdit(card, { reset: true })) && `${card} has Swoop's design again.`;
      const allowed = ["name", "accent", "background", "font", "size", "corners", "css", "hide"];
      Object.keys(fields).forEach((key) => oneOf(key, allowed, "part of a card's look"));
      if (!Object.keys(fields).length) return (await api.cardEdits())[card] ?? "Nothing is changed on this card.";
      const { hide, ...look } = fields;
      return (await api.cardEdit(card, { ...(look as Partial<CardEdit>), ...(hide === undefined ? {} : { hide: hide.split(",").map((part) => part.trim()).filter(Boolean) }) }))[card];
    }

    // Plugins
    case "plugins": {
      if (!first) {
        const [plugins, settings] = await Promise.all([api.pluginsList(), api.getSettings()]);
        return plugins.map((one) => ({ id: one.manifest.id, on: isOn(settings)(one) ? "on" : "off", name: one.manifest.name, version: one.manifest.version, by: one.builtin ? "Swoop" : one.manifest.author, problem: one.issues.join(" ") }));
      }
      if (first === "guide") return invoke<string>("cli_tool", { tool: "plugin_guide", args: {} });
      if (first === "add") {
        const answer = await invoke<string>("cli_tool", { tool: "create_plugin", args: { folder: path(more.join(" ") || ".") } });
        return answer;
      }
      oneOf(first, ["info", "on", "off", "set", "remove", "log"], "plugins command");
      const found = await plugin(more.join(" "));
      const { id, name, nativeCard, permissions, config, run: program } = found.manifest;
      if (first === "log") return value(await invoke<string>("cli_tool", { tool: "plugin_status", args: { id } }));
      if (first === "on" || first === "off") {
        const on = first === "on";
        if (on && !found.runnable) return stop(`${name} can't run: ${found.issues.join(" ")}`);
        if (on && !isOn(await api.getSettings())(found)) {
          if (program?.length) agreed(input, `${name} runs its own program, with full access to this PC.`);
          else if (permissions.length && !found.builtin) agreed(input, `${name} asks for access: ${canDo(permissions)}`);
        }
        if (nativeCard) {
          if (nativeCard === "search" && !on) return stop("Search is always on.");
          await pai({ do: "cards", [on ? "show" : "hide"]: [id] });
        } else await api.pluginSetEnabled(id, on);
        return `${name} is ${first}.`;
      }
      if (first === "remove") {
        if (found.builtin) return stop(`${name} comes with Swoop and can't be removed. \`swoop plugins off ${id}\` turns it off.`);
        agreed(input, `This deletes ${name} and its settings.`);
        await api.pluginUninstall(id);
        clearPluginStorage(id);
        return `${name} is removed.`;
      }
      const shown = (saved: Record<string, unknown>) =>
        // A key or password stays between the user and the plugin.
        config.map(({ key, label, type, options, default: normal }) => ({ key, value: type === "secret" ? (saved[key] ? "(set)" : "(empty)") : (saved[key] ?? normal), label, options: options?.join("|") }));
      if (first === "set") {
        const values = Object.fromEntries(
          Object.entries(fields).map(([key, item]) => {
            const field = config.find((one) => one.key === key) ?? stop(`${name} has no setting "${key}". It has: ${config.map((one) => one.key).join(", ") || "none"}.`);
            return [key, ["text", "long", "secret", "choice", "color", "date", "time"].includes(field.type) ? item : value(item)];
          }),
        );
        if (!Object.keys(values).length) return stop(`Say what to change, for example: swoop plugins set ${id} ${config[0]?.key ?? "key"}=value`);
        const after = await api.pluginSetConfig(id, { ...found.config, ...values });
        return shown(after.find((one) => one.manifest.id === id)?.config ?? {});
      }
      return {
        id,
        name,
        about: found.manifest.description,
        on: isOn(await api.getSettings())(found),
        version: found.manifest.version,
        card: cardOf(found.manifest),
        access: program?.length ? "Full access to this PC." : canDo(permissions) || "Nothing special.",
        problem: found.issues.join(" ") || "none",
        settings: shown(found.config),
      };
    }
    case "store": {
      const list = await api.pluginStoreList();
      if (first !== "install") {
        const words = text.toLowerCase();
        return list
          .filter(({ manifest, category }) => [manifest.name, manifest.description, manifest.author, category].some((part) => part.toLowerCase().includes(words)))
          .map((one) => ({ id: one.manifest.id, name: one.manifest.name, version: offered(one).version, installed: one.installedVersion, about: one.manifest.description }));
      }
      const listing = list.find(({ manifest }) => manifest.id === more[0]) ?? stop(`"${more[0] ?? ""}" isn't in the Store. \`swoop store\` lists what is.`);
      if (listing.issue) return stop(listing.issue);
      const version = offered(listing);
      if (version.permissions.length) agreed(input, `${listing.manifest.name} asks for access: ${canDo(version.permissions)}`);
      await api.pluginStoreInstall(listing.manifest.id, version.approval);
      return `${listing.manifest.name} ${version.version} is installed.`;
    }

    // App
    case "app": {
      const page = first && !first.startsWith("plugin:") ? oneOf(first, [...Object.keys(SECTION_TITLES), "connect"], "page") : first;
      if (page) await pai({ do: "app", page: page.startsWith("plugin:") ? `plugin:${(await plugin(page)).manifest.id}` : page });
      else await api.showMain();
      return "The app is open.";
    }
    case "settings": {
      const settings = await api.getSettings();
      if (first !== "set") {
        const found = first ? settingsAt(settings, first) : settings;
        return found === undefined ? stop(`There is no setting "${first}". \`swoop settings\` lists them.`) : "json" in flags ? found : flatten(found, first ?? "");
      }
      const [name, ...rest] = more;
      if (!name || !rest.length) return stop("For example: swoop settings set launcher.island.glass true");
      if (/hotkey/i.test(name)) return stop("Shortcuts have their own command: swoop shortcut <launcher|pai|note|card:...> <keys>");
      const saved = await api.updateSettings(withValue(settings, name, value(rest.join(" "))));
      return flatten(settingsAt(saved, name), name);
    }
    case "shortcut": {
      const { hotkey, paiHotkey, noteHotkey, cardHotkeys } = await api.getSettings();
      if (!first) return { launcher: hotkey, pai: paiHotkey, note: noteHotkey, ...Object.fromEntries(Object.entries(cardHotkeys ?? {}).map(([card, keys]) => [`card:${card}`, keys])) };
      const kind = first.startsWith("card:") ? (`card:${await cardId(first.slice(5))}` as const) : (oneOf(first, ["launcher", "pai", "note"], "shortcut") as "launcher" | "pai" | "note");
      if (!more.length) return stop("Which keys? For example Alt+Space, or none.");
      await api.setHotkey(more[0] === "none" ? "" : more.join("+"), kind);
      return `${first} is ${more[0] === "none" ? "without a shortcut" : more.join("+")}.`;
    }
    case "index":
      await api.indexCommand((oneOf(first, ["refresh", "pause", "resume"], "index command") ?? stop("Use: refresh, pause or resume.")) as "refresh" | "pause" | "resume");
      return "Done.";
    case "quit":
      // After this answer is on its way.
      window.setTimeout(() => void api.quitApp(), 400);
      return "Swoop is closing.";

    // Your things
    case "note":
      if (!text) return stop("What should the note say?");
      await pai({ do: "note", text });
      return "Saved the note.";
    case "notes":
      return (await listNotes()).map((note) => ({ changed: when(note.updatedAt), text: "json" in flags ? note.body : note.body.split("\n")[0].slice(0, 100) }));
    case "remind":
      if (!text) return stop("Remind you of what? For example: swoop remind Call Sam due=2027-01-31 time=09:00");
      if (fields.time && !fields.due) return stop("A time needs a day too: due=2027-01-31");
      await pai({ do: "reminder", title: text, due: day(fields.due), time: clock(fields.time), priority: oneOf(fields.priority, ["low", "medium", "high"], "priority"), repeat: oneOf(fields.repeat, ["daily", "weekdays", "weekly", "monthly", "yearly"], "repeat"), notes: fields.notes });
      return "Saved the reminder.";
    case "reminders": {
      const open = (await listTodos()).filter((todo) => !todo.completed);
      if (first !== "done") return open.map((todo) => ({ title: todo.title, due: todo.dueDate?.replace("T", " "), priority: todo.priority, repeat: todo.repeat }));
      const title = more.join(" ").toLowerCase();
      const todo = open.find((one) => one.title.toLowerCase() === title) ?? stop(`There is no open reminder "${more.join(" ")}".`);
      await saveTodoNow(completed(todo));
      return `Done: ${todo.title}`;
    }
    case "event":
      if (!text || !fields.date) return stop("For example: swoop event Dentist date=2027-01-31 time=14:00 minutes=30");
      await pai({ do: "event", title: text, date: day(fields.date), time: clock(fields.time), minutes: fields.minutes });
      return "Saved the event.";
    case "events": {
      const from = new Date();
      const to = new Date(from.getTime() + 30 * 86_400_000);
      return listEvents(from.toLocaleDateString("sv-SE"), to.toLocaleDateString("sv-SE")).map((event) => ({ start: event.start.slice(0, 16).replace("T", " "), end: event.allDay ? null : event.end.slice(11, 16), title: event.title }));
    }
    case "agent": {
      if (!text) return stop("What should the agent do?");
      const { state } = await api.agentStatus();
      if (state === "not_configured") return stop("Swoop's agent isn't set up yet: swoop app plugin:agents");
      await pai({ do: "agent", prompt: text });
      return "The agent has started. `swoop agents` shows how it is doing.";
    }
    case "agents":
      if (first === "stop") return `Stopped ${(await api.agentStopAll()).length}.`;
      return (await api.agentTasks(20)).map((task) => ({ started: when(task.createdAt), state: task.state, title: task.title, answer: "json" in flags ? task.answer : task.answer?.slice(0, 200) }));

    // This PC
    case "pc": {
      const pc = await api.getControlsStatus();
      return { volume: pc.volumePercent, muted: pc.muted, microphoneMuted: pc.micMuted, brightness: pc.brightnessPercent, dark: pc.darkMode, awake: pc.keepAwake, battery: pc.batteryPercent, charging: pc.charging, wifi: pc.wifiEnabled, network: pc.wifiNetworks.find((one) => one.connected)?.ssid ?? null, bluetooth: pc.bluetoothEnabled };
    }
    case "volume":
      return api.setVolume(amount(first));
    case "brightness":
      return api.setBrightness(amount(first));
    case "mute":
      return api.setMuted(onOff(first));
    case "mic":
      return api.setMicMuted(!onOff(first));
    case "wifi":
      return api.setWifi(onOff(first));
    case "bluetooth":
      return api.setBluetooth(onOff(first));
    case "dark":
      return api.setDarkMode(onOff(first));
    case "awake":
      return api.setKeepAwake(onOff(first));
    case "media": {
      if (first) return api.mediaCommand(oneOf(first, ["play", "pause", "next", "previous"], "media command")!);
      const media = await api.getMediaSession();
      return media ? { title: media.title, artist: media.artist, playing: media.playing } : "Nothing is playing.";
    }

    case "call": {
      const all = functions();
      if (!first) return Object.values(all).join("\n");
      if (!(first in all)) return stop(`There is no function "${first}". \`swoop call\` lists them.`);
      if (USER_ONLY.includes(first)) return stop("Only the user can answer this, in Swoop.");
      if (NEEDS_YES.includes(first)) agreed(input, `${first} changes what Swoop may do, or deletes something.`);
      // As typed: "a=b" is a value here, not a field.
      const result = await (api as unknown as Record<string, (...values: unknown[]) => Promise<unknown>>)[first](...words.slice(2).map(value));
      // Plugins' saved values can be keys and passwords.
      return Array.isArray(result) && result[0]?.manifest ? result.map(({ config: _, ...one }) => one) : result;
    }
    default:
      return stop(`There is no command "${command}". \`swoop help\` lists them all.`);
  }
}

/** The exit code and what to print. `args` is the terminal's folder, then its words. */
export async function answerTo([folder, ...args]: string[]): Promise<[number, string]> {
  const raw = args[0] === "call";
  // Everything after `call` is a value, whatever it looks like.
  const parsed = raw ? { words: args.filter((arg) => arg !== "--json" && arg !== "--yes"), fields: {}, flags: parse(args.filter((arg) => arg === "--json" || arg === "--yes")).flags } : parse(args);
  if ("help" in parsed.flags) parsed.words = ["help"];
  try {
    const data = await run(parsed, folder);
    return [0, "json" in parsed.flags ? JSON.stringify(data ?? null, null, 2) : print(data)];
  } catch (reason) {
    const text = (reason instanceof Error ? reason.message : typeof reason === "string" ? reason : JSON.stringify(reason)).replace(/^invalid args `\w+` for command `\w+`: /, "");
    return [1, "json" in parsed.flags ? JSON.stringify({ error: text }) : text];
  }
}

/** Called by the shell (src-tauri/src/cli.rs); another window may have been faster. */
export async function answer(id: number): Promise<void> {
  const args = isTauriRuntime() ? await invoke<string[] | null>("cli_take", { id }) : null;
  if (!args) return;
  const [code, text] = await answerTo(args);
  await invoke("cli_done", { id, code, text });
}
