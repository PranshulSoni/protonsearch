// The `swoop` command line. The terminal program (src-tauri/cli/swoop.rs) only passes words on;
// they run here, in one of the app's own windows, with the same functions its buttons use.
// Two readers: people get short sentences and lists, programs and AI agents get complete data
// with --json. A command returns say(data, text), or just text when there is nothing more to it.

import { invoke } from "@tauri-apps/api/core";
import { api, isTauriRuntime } from "../bridge/api";
import BRIDGE from "../bridge/api.ts?raw";
import type { CardEdit, PluginInfo, SearchScope, Settings, Theme, Themes } from "../bridge/types";
import { currentTheme } from "../lib/themes";
import { listEvents } from "../lib/calendarStore";
import { listNotes } from "../lib/notesStore";
import { clearPluginStorage, openWithPlugins, searchWithPlugins } from "../lib/plugins";
import { completed, listTodos, saveTodoNow } from "../lib/todoStore";
import { cardOf, enabledCards, placeOf, pluginNamed, sortByOrder } from "./islandLogic";
import { runPaiAction, type PaiAction } from "./paiActions";
import { SECTION_TITLES } from "./sections";
import { switchVersion } from "./views/CardVersions";
import { offered } from "./views/StoreInstall";
import { canDo } from "./views/pluginLook";

export const START = `Swoop from your terminal. For example:

  swoop show media                    open a card
  swoop search holiday photos         find something, then: swoop open 1
  swoop open spotify                  open an app, a file or a web page
  swoop remind Call Sam tomorrow 5pm
  swoop volume 40
  swoop plugins                       see what is on, and turn things on or off

All commands: swoop help      One of them: swoop help plugins`;

export const HELP = `swoop: control Swoop from a terminal. It starts Swoop when it isn't open.
Names work as you see them, big or small letters: "swoop show quick settings".

FIND AND OPEN
  swoop search <words>               files, apps, clipboard, plugins...
                                     --in=files|folders|apps|clipboard|browser|git|photos  --limit=20
  swoop open <what>                  a number from the last search, an app, a file or a web page

ISLAND
  swoop show [card]                  open the island, on a card if you name one
  swoop hide                         close it
  swoop cards                        the cards on it, in order
  swoop cards order <card> <card>    put these first
  swoop cards edit <card> name="My card" accent=#ff8800 background=#102030 size=small|large|larger
                                     font=serif|mono|narrow|hand corners=square "hide=part,part" "css=..."
  swoop cards reset <card>           back to Swoop's design
  swoop themes                       looks for the whole app, and the one that is on
  swoop themes use <theme>           swoop themes use midnight, or swoop for its own look
  swoop themes make <name> background=#0b1030,#261450 text=#eef0ff accent=#9db0ff
                                     glow=#5b4bd6 pattern=stars|glow|grid|lines|dots|grain font=... corners=soft|square
  swoop themes remove <theme>

PLUGINS
  swoop plugins                      what is on and off
  swoop plugins on|off <plugin>
  swoop plugins info <plugin>        what it does, its settings and problems
  swoop plugins set <plugin> <setting>=<value>
  swoop plugins add <folder>         install or update one you made
  swoop plugins add <file.swoop>     install one someone sent you
  swoop plugins pack <plugin> [file] save it as one .swoop file that works on any PC
  swoop plugins remove <plugin>
  swoop plugins log <plugin>         why it doesn't work
  swoop plugins check <folder>       what is wrong with one you are making, and its picture
  swoop plugins guide                how to write one
  swoop plugins versions <plugin>    what each update changed
  swoop plugins back <plugin> [version]   to the one before, a number, or original
  swoop store [words]                what the Plugin Store has
  swoop store install <plugin>

REMINDERS, NOTES, CALENDAR
  swoop remind <what> [when]         swoop remind Pay rent friday 9am monthly
  swoop reminders                    the open ones
  swoop reminders done <what>
  swoop note <text>
  swoop notes
  swoop event <what> <when>          swoop event Dentist 2027-01-31 14:00 minutes=30
  swoop events                       the next 30 days

AGENTS
  swoop agent <task>                 give an agent a task
  swoop agents                       how they are doing
  swoop agents stop

THIS PC
  swoop pc                           sound, screen, Wi-Fi, battery
  swoop volume <0-100>
  swoop brightness <0-100>
  swoop mute|mic|wifi|bluetooth|dark|awake on|off
  swoop media [play|pause|next|previous]

SWOOP ITSELF
  swoop status                       is everything fine?
  swoop status files                 files Swoop couldn't read
  swoop app [page]                   open the window: plugins, plugin-store, connect, appearance, preferences, or a plugin
  swoop look [card|app] [file.png]   save a picture of the island, a card or the window
  swoop settings [name]              all settings, or some
  swoop settings set <name> <value>  swoop settings set glass on
  swoop shortcut [what] [keys]       launcher, pai, note or a card, and keys like Alt+Space, or none
  swoop index refresh|pause|resume   reading your files
  swoop quit

FOR PROGRAMS AND AI AGENTS
  swoop web <words>                  search the web
  swoop web <address>                a web page as plain text
  Add --json to any command for all the data. Exit code 0: it worked. 1: it didn't, and the text says what to do.
  A lone - is replaced by what is piped in.
  Commands that give access or delete ask for --yes. Only add it when the user agreed.
  swoop call                         every function Swoop has, with what it takes
  swoop call <function> <value>...   run one; values are text or JSON, the answer is JSON`;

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

/** Data for programs with the text people get instead. */
class Say {
  constructor(
    readonly data: unknown,
    readonly text: string,
  ) {}
}
const say = (data: unknown, text: string) => new Say(data, text);

/** Columns, the last one as long as it is; empty ones are left out. */
export function table(rows: (string | number | null | undefined)[][], indent = ""): string {
  const cells = rows.map((row) => row.map((cell) => String(cell ?? "").replace(/\s+/g, " ").trim()));
  const used = (cells[0] ?? []).map((_, at) => at).filter((at) => cells.some((row) => row[at]));
  const widths = used.map((at) => Math.max(...cells.map((row) => row[at].length)));
  return cells.map((row) => (indent + used.map((at, n) => row[at].padEnd(widths[n])).join("  ")).trimEnd()).join("\n");
}

const short = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text);
const many = (count: number, one: string) => `${count.toLocaleString("en")} ${one}${count === 1 ? "" : "s"}`;

/** How far apart two words are, in typed letters. */
function apart(a: string, b: string): number {
  let row = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) {
    row = row.reduce<number[]>((next, up, j) => [...next, j ? Math.min(up + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) : i], []);
  }
  return row[b.length];
}

/** ' Did you mean "plugins"?', or nothing. */
export function meant(word: string, options: readonly string[]): string {
  const low = word.toLowerCase();
  const best = [...options].sort((a, b) => apart(low, a.toLowerCase()) - apart(low, b.toLowerCase()))[0];
  return best && (apart(low, best.toLowerCase()) <= Math.max(1, Math.floor(low.length / 3)) || (low.length > 2 && best.toLowerCase().includes(low))) ? ` Did you mean "${best}"?` : "";
}

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const iso = (date: Date) => date.toLocaleDateString("sv-SE");

/** today, tomorrow, friday, fri or 2027-01-31 as 2027-01-31; null for anything else. */
export function dayOf(text: string, now = new Date()): string | null {
  const low = text.toLowerCase();
  const later = (days: number) => iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));
  if (low === "today") return later(0);
  if (low === "tomorrow") return later(1);
  const day = low.length >= 3 ? DAYS.findIndex((name) => name === low || name.slice(0, 3) === low) : -1;
  if (day >= 0) return later((day - now.getDay() + 7) % 7 || 7);
  return /^\d{4}-\d{2}-\d{2}$/.test(low) && !Number.isNaN(Date.parse(low)) ? low : null;
}

/** 9am, 5:30pm or 17:30 as 17:30; null for anything else. */
export function timeOf(text: string): string | null {
  const [, hour, minute = "00", half] = /^(\d{1,2})(?::([0-5]\d))?(am|pm)?$/i.exec(text) ?? [];
  if (!hour || (!half && !text.includes(":"))) return null;
  const hours = half ? (Number(hour) % 12) + (half.toLowerCase() === "pm" ? 12 : 0) : Number(hour);
  return hours > 23 || (half && Number(hour) > 12) ? null : `${String(hours).padStart(2, "0")}:${minute}`;
}

const REPEATS = ["daily", "weekdays", "weekly", "monthly", "yearly"];

/** "Pay rent friday 9am monthly": what to do, and the day, time and repeat at its end. */
export function splitWhen(text: string, now = new Date()): { title: string; day?: string; time?: string; repeat?: string } {
  const words = text.replace(/\b(\d{1,2}(?::\d\d)?) (am|pm)\b/gi, "$1$2").split(/\s+/).filter(Boolean);
  const found: { day?: string; time?: string; repeat?: string } = {};
  while (words.length > 1) {
    const last = words[words.length - 1];
    const [day, time] = [dayOf(last, now), timeOf(last)];
    if (!found.day && day) found.day = day;
    else if (!found.time && time) found.time = time;
    else if (!found.repeat && REPEATS.includes(last.toLowerCase())) found.repeat = last.toLowerCase();
    else break;
    words.pop();
    if (words.length > 1 && /^(on|at)$/i.test(words[words.length - 1])) words.pop();
  }
  return { title: words.join(" "), ...found };
}

/** "2027-01-31T09:00" as "Sun 31 Jan 2027, 09:00"; today and tomorrow by name. */
function dateText(at: string, now = new Date()): string {
  const [day, time] = [at.slice(0, 10), at.slice(11, 16)];
  const date = new Date(`${day}T00:00`);
  const name =
    day === iso(now) ? "today" : day === dayOf("tomorrow", now) ? "tomorrow"
      : date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
  return time ? `${name}, ${time}` : name;
}
const stamp = (at: number) => dateText(new Date(at).toLocaleString("sv-SE").replace(" ", "T"));

const YES: Record<string, boolean> = { on: true, yes: true, true: true, off: false, no: false, false: false };
const onOff = (word: string | undefined) => YES[word?.toLowerCase() ?? ""] ?? stop("Say on or off.");
const amount = (word: string | undefined) => {
  const number = Number(word?.replace("%", ""));
  return word && number >= 0 && number <= 100 ? Math.round(number) : stop("Give a number from 0 to 100.");
};
const day = (text: string | undefined) => (text === undefined ? undefined : (dayOf(text) ?? stop(`"${text}" isn't a day. Say today, tomorrow, friday or 2027-01-31.`)));
const clock = (text: string | undefined) => (text === undefined ? undefined : (timeOf(text) ?? stop(`"${text}" isn't a time. Say 9am, 5:30pm or 17:30.`)));
const oneOf = (text: string | undefined, allowed: readonly string[], what: string) =>
  text === undefined || allowed.includes(text.toLowerCase()) ? text?.toLowerCase() : stop(`"${text}" isn't a ${what}.${meant(text, allowed)} Use one of: ${allowed.join(", ")}.`);
const agreed = ({ flags }: Words, text: string) => ("yes" in flags ? undefined : stop(`${text} Ask the user first; if they agree, run it again with --yes.`));

/** "color converter", "Color-Converter", "plugin:color-converter" and a card's own id all find it. */
async function plugin(name: string | undefined, list?: PluginInfo[]): Promise<PluginInfo> {
  if (!name) return stop("Which one? See them all: swoop plugins");
  const plain = (text: string | null | undefined) => (text ?? "").toLowerCase().replace(/^plugin:/, "").replace(/[\s_-]+/g, "");
  const plugins = list ?? (await api.pluginsList());
  const same = (test: (one: PluginInfo) => string | null | undefined) => plugins.find((one) => plain(test(one)) === plain(name));
  const found = same((one) => one.manifest.id) ?? same((one) => one.manifest.nativeCard) ?? same((one) => (one.hidden ? null : one.manifest.name));
  return (
    (found && pluginNamed(plugins, found.manifest.id)) ??
    stop(`There is no plugin "${name}".${meant(name, plugins.map((one) => one.manifest.name))} See them all: swoop plugins`)
  );
}

const isOn = (settings: Settings) => (one: PluginInfo) =>
  one.manifest.nativeCard ? enabledCards(settings.launcher.island.cards).some((card) => card.id === one.manifest.nativeCard) : one.enabled;

async function cardList(): Promise<{ card: string; name: string }[]> {
  const [settings, plugins, edits] = await Promise.all([api.getSettings(), api.pluginsList(), api.cardEdits()]);
  const { cards, order } = settings.launcher.island;
  const shown = plugins.filter((one) => !one.hidden && cardOf(one.manifest) && isOn(settings)(one) && one.runnable);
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
    if (typeof inner !== "object" || inner === null) return stop(`There is no setting "${path}". See them all: swoop settings`);
    holder = inner as Record<string, unknown>;
    key = name;
  }
  const old = holder[key];
  if (old === undefined || !(key in holder)) return stop(`There is no setting "${path}". See them all: swoop settings`);
  // A number for a text setting is still text ("12" as a name), and a switch takes on and off.
  const kept = typeof old === "string" && typeof next === "number" ? String(next) : typeof old === "boolean" ? (YES[String(next).toLowerCase()] ?? next) : next;
  const kind = (item: unknown) => (Array.isArray(item) ? "list" : typeof item);
  if (old !== null && kind(kept) !== kind(old)) return stop(kind(old) === "boolean" ? `${key} is on or off. It is ${old ? "on" : "off"} now.` : `${key} is a ${kind(old)}. It is ${JSON.stringify(old)} now.`);
  holder[key] = kept;
  return patch;
}

const settingsAt = (settings: unknown, path: string) => path.split(".").reduce<unknown>((item, key) => (item as Record<string, unknown> | null)?.[key], settings);

/** { a: { b: 1 } } as [["a.b", 1]]. */
const flatten = (item: unknown, path: string): [string, unknown][] =>
  typeof item === "object" && item !== null && !Array.isArray(item) && Object.keys(item).length
    ? Object.entries(item).flatMap(([key, inner]) => flatten(inner, path ? `${path}.${key}` : key))
    : [[path, item]];

/** Set by Swoop itself, or by their own commands; --json still has them. */
const HIDDEN = /^(schemaVersion|legacyMigrated|onboardingComplete|semantic|hotkey|paiHotkey|noteHotkey|cardHotkeys|privacy\.telemetry|agent\.(piPath|sidecarPath)|launcher\.island\.(cards|order))/;

/** The shortest end of a setting's path that means only that setting: launcher.island.glass is "glass". */
export function shortName(path: string, all: string[]): string {
  const parts = path.split(".");
  for (let from = parts.length - 1; from > 0; from--) {
    const end = parts.slice(from).join(".");
    if (all.filter((other) => other === end || other.endsWith(`.${end}`)).length === 1) return end;
  }
  return path;
}

/** The full path for a setting's name, short name or group. */
function settingPath(settings: Settings, name: string): string {
  const all = flatten(settings, "").map(([path]) => path);
  const groups = all.flatMap((path) => path.split(".").map((_, at, parts) => parts.slice(0, at + 1).join(".")));
  const low = name.toLowerCase();
  const found = [...new Set(groups)].filter((path) => path.toLowerCase() === low || path.toLowerCase().endsWith(`.${low}`));
  const exact = found.find((path) => path.toLowerCase() === low);
  if (exact) return exact;
  if (found.length > 1) return stop(`"${name}" can mean ${found.join(" or ")}. Use the longer name.`);
  return found[0] ?? stop(`There is no setting "${name}".${meant(name, all.map((path) => shortName(path, all)))} See them all: swoop settings`);
}

const settingText = (item: unknown): string =>
  item === null || item === "" ? "(not set)" : typeof item === "boolean" ? (item ? "on" : "off") : Array.isArray(item) ? (item.length ? (typeof item[0] === "object" ? many(item.length, "entry").replace("entrys", "entries") : item.join(", ")) : "(none)") : typeof item === "object" ? "(none)" : String(item);

const GROUPS: Record<string, string> = { indexing: "Files Swoop reads", privacy: "What Swoop may keep and look at", agent: "Agent", launcher: "Island", clipboard: "Clipboard" };

function settingsText(settings: Settings, under: string): string {
  const all = flatten(settings, "").map(([path]) => path);
  const one = under ? settingsAt(settings, under) : null;
  // A list asked for by name: what is in it.
  if (Array.isArray(one) && typeof one[0] === "object") return table(one.map((item) => Object.values(item as object).map(settingText)));
  const rows = flatten(settings, "").filter(([path]) => (!under || path === under || path.startsWith(`${under}.`)) && (under || !HIDDEN.test(path)));
  const list = (some: typeof rows, indent = "") => table(some.map(([path, item]) => [shortName(path, all), settingText(item)]), indent);
  if (under) return list(rows);
  const groupOf = (path: string) => (path.includes(".") ? (GROUPS[path.split(".")[0]] ?? "Other") : "Swoop");
  return [...new Set(rows.map(([path]) => groupOf(path)))].map((name) => `${name}\n${list(rows.filter(([path]) => groupOf(path) === name), "  ")}`).join("\n\n");
}

/** The functions `swoop call` runs, with their types, read from the bridge's own source. */
export const functions = (): Record<string, string> =>
  Object.fromEntries([...BRIDGE.slice(BRIDGE.indexOf("type Bridge = {"), BRIDGE.indexOf("const tauriBridge")).matchAll(/^ {2}(\w+)(\(.*\): .*);$/gm)].map(([, name, takes]) => [name, name + takes]));

/** The answer to a question Swoop asks the user; answering it for them would make it pointless. */
const USER_ONLY = ["agentApprove", "openskyApprove", "confirmNativeAction"];
const NEEDS_YES = ["pluginSetEnabled", "pluginUninstall", "pluginStoreInstall", "pluginFileInstall", "updateInstall", "agentDelete", "piProviderRemove", "aiConnect", "piInstall", "notificationsClear"];

const LAST_SEARCH = "swoop.cli.search";
const COMMANDS = [...new Set([...HELP.matchAll(/^ {2}swoop ([a-z|]+)/gm)].flatMap(([, names]) => names.split("|")))];
/** Words people try first. */
const ALSO: Record<string, string> = { find: "search", card: "cards", theme: "themes", plugin: "plugins", setting: "settings", reminder: "remind", todo: "remind", todos: "reminders", calendar: "events", screenshot: "look", close: "hide", exit: "quit", play: "media", pause: "media", next: "media", previous: "media", window: "app", shortcuts: "shortcut" };

/** The help lines of one command. */
export function helpFor(command: string): string {
  const lines = HELP.split("\n");
  const from = lines.flatMap((line, at) => (new RegExp(`^ {2}swoop (?:[a-z]+\\|)*${command}(?:\\||s? |$)`).test(line) ? [at] : []));
  return from.flatMap((at) => [lines[at], ...lines.slice(at + 1, lines.findIndex((line, next) => next > at && !/^ {10}/.test(line)))]).join("\n");
}
const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));
const pai = (action: PaiAction) => runPaiAction(action);

/** What is wrong with a file Swoop couldn't read, in words. */
function unread(warnings: string[]): { file: string; why: string }[] {
  return warnings.flatMap((warning) => {
    const [, file, reason] = /^content extraction failed for (.+?\.\w+): ([\s\S]*)$/.exec(warning) ?? [];
    return file ? [{ file, why: /timed out/.test(reason) ? "too big to read in time" : /password|encrypt/i.test(reason) ? "locked with a password" : "damaged, or an unusual kind" }] : [];
  });
}

/** `folder` is where the terminal is. */
async function run(input: Words, folder: string): Promise<unknown> {
  const { words, fields, flags } = input;
  const [command, first, ...more] = words;
  const text = words.slice(1).join(" ").trim();
  const path = (name: string) => (/^([A-Za-z]:|[\\/])/.test(name) ? name : `${folder}\\${name}`);

  switch (command) {
    case undefined:
      return START;
    case "help": {
      if (!first) return HELP;
      const name = ALSO[first.toLowerCase()] ?? first.toLowerCase();
      return helpFor(name) || stop(`There is no command "${first}".${meant(first, COMMANDS)} See them all: swoop help`);
    }

    // Find and open
    case "search": {
      const query = text || stop("Search for what? For example: swoop search holiday photos");
      const scope = oneOf(flags.in, ["all", "photos", "files", "folders", "content", "apps", "clipboard", "browser", "git", "ocr", "actions", "settings"], "place to search") as SearchScope | undefined;
      const limit = Number(flags.limit) || 10;
      const results = (await searchWithPlugins({ requestId: Date.now(), query, scope: scope ?? "all", limit })).results.slice(0, limit);
      localStorage.setItem(LAST_SEARCH, JSON.stringify(results.map(({ action, title }) => ({ action, title }))));
      const data = results.map((result, at) => ({ number: at + 1, title: result.title, kind: result.kind, path: result.path ?? null, detail: result.subtitle }));
      const lines = data.map((one) => {
        const where = one.path ?? one.detail;
        return `${String(one.number).padStart(2)}  ${short(one.title.replace(/\s+/g, " "), 90)}  (${one.kind.replace(/_/g, " ")})${where && where !== one.title ? `\n      ${short(where, 200)}` : ""}`;
      });
      return say(data, lines.length ? `${lines.join("\n")}\n\nOpen one with its number: swoop open 1` : `Nothing found for "${query}".`);
    }
    case "open": {
      if (!text) return stop("Open what? A number from the last search, an app, a file or a web page.");
      const opened = async (action: Parameters<typeof openWithPlugins>[0], name: string) => {
        const outcome = await openWithPlugins(action);
        return outcome.ok ? `Opened ${name}.` : stop(outcome.message);
      };
      if (/^\d+$/.test(text)) {
        const last = JSON.parse(localStorage.getItem(LAST_SEARCH) ?? "[]") as { action: Parameters<typeof openWithPlugins>[0]; title: string }[];
        const { action, title } = last[Number(text) - 1] ?? stop(last.length ? `The last search had ${many(last.length, "result")}.` : "Search first: swoop search holiday photos");
        return opened(action, short(title, 80));
      }
      if (/^(https?:\/\/|www\.)/i.test(text)) return opened({ type: "open_url", url: text.replace(/^www\./i, "https://www.") }, text);
      const file = await openWithPlugins({ type: "open_path", path: path(text) });
      if (file.ok) return `Opened ${text}.`;
      if (/[\\/]/.test(text)) return stop(`There is no file ${path(text)}.`);
      // Not a file here: an app, or else a file with that name.
      for (const scope of ["apps", "files", "folders"] as const) {
        const { results } = await api.search({ requestId: Date.now(), query: text, scope, limit: 5 });
        const hit = results.find((one) => one.title.toLowerCase().startsWith(text.toLowerCase()));
        if (hit) return opened(hit.action, hit.title);
      }
      return stop(`There is no app or file called "${text}". Look for it: swoop search ${text}`);
    }

    // Island
    case "show":
      if (!first) return api.showIsland().then(() => "The island is open.");
      await pai({ do: "card", card: await cardId(text) });
      return `${(await plugin(text)).manifest.name} is open.`;
    case "hide":
      await pai({ do: "hide" });
      return "The island is closed.";
    case "cards": {
      const listed = async () => {
        const cards = await cardList();
        return say(cards, table(cards.map((one, at) => [`${String(at + 1).padStart(2)}`, one.name])));
      };
      if (!first) return listed();
      if (first === "order") {
        if (!more.length) return stop("Name the cards in the order you want: swoop cards order media weather");
        const plugins = await api.pluginsList();
        await pai({ do: "cards", order: await Promise.all(more.map(async (name) => (await plugin(name, plugins)).manifest.id)) });
        return listed();
      }
      oneOf(first, ["order", "edit", "reset"], "thing to do with cards");
      const card = await cardId(more.join(" "));
      const { name } = (await plugin(more.join(" "))).manifest;
      if (first === "reset") {
        await api.cardEdit(card, { reset: true });
        return `${name} has Swoop's design again.`;
      }
      Object.keys(fields).forEach((key) => oneOf(key, ["name", "accent", "background", "font", "size", "corners", "css", "hide"], "part of a card's look"));
      const { hide, ...look } = fields;
      const edits = Object.keys(fields).length
        ? await api.cardEdit(card, { ...(look as Partial<CardEdit>), ...(hide === undefined ? {} : { hide: hide.split(",").map((part) => part.trim()).filter(Boolean) }) })
        : await api.cardEdits();
      const now = Object.entries(edits[card] ?? {}).filter(([, item]) => (Array.isArray(item) ? item.length : item));
      return say(edits[card] ?? {}, now.length ? `${name} now has:\n${table(now.map(([key, item]) => [key, short(String(item), 100)]), "  ")}` : `${name} has Swoop's own design.`);
    }

    case "themes": {
      const { current, list } = await api.themes();
      const show = (themes: Themes) => say(themes, table([["Swoop", themes.current ? "" : "on"], ...themes.list.map((theme) => [theme.name, theme.id === themes.current ? "on" : theme.mine ? "yours" : ""])]));
      if (!first) return show({ current, list });
      oneOf(first, ["use", "make", "remove"], "thing to do with themes");
      const name = more.join(" ");
      if (first === "make") {
        const { background = "", cardColors, ...rest } = fields;
        const made = await api.themeMake({ ...(rest as unknown as Theme), name, background: background.split(",").map((color) => color.trim()).filter(Boolean), cardColors: cardColors === "true" || cardColors === "on" });
        return `The theme "${currentTheme(made)?.name}" is on.`;
      }
      const theme = list.find((one) => one.id === name.toLowerCase()) ?? [...list].reverse().find((one) => one.name.toLowerCase() === name.toLowerCase());
      if (!theme && !(first === "use" && /^(swoop|none|off)$/i.test(name))) return stop(name ? `There is no theme "${name}".${meant(name, list.map((one) => one.name))} See them all: swoop themes` : `Which theme? See them all: swoop themes`);
      if (first === "remove") {
        await api.themeRemove(theme!.id);
        return `${theme!.name} is gone.`;
      }
      await api.themeUse(theme?.id ?? "");
      return `${theme?.name ?? "Swoop's own look"} is on.`;
    }

    // Plugins
    case "plugins": {
      if (!first) {
        const [plugins, settings] = await Promise.all([api.pluginsList(), api.getSettings()]);
        const data = plugins.filter((one) => !one.hidden).map((one) => ({ id: one.manifest.id, name: one.manifest.name, on: isOn(settings)(one), version: one.manifest.version, builtin: one.builtin, card: cardOf(one.manifest), problems: one.issues }));
        const part = (title: string, list: typeof data) => (list.length ? `${title} (${list.length})\n${table(list.map((one) => [one.name, one.problems.length ? `Problem: ${one.problems.join(" ")}` : ""]), "  ")}` : "");
        return say(data, [part("On", data.filter((one) => one.on)), part("Off", data.filter((one) => !one.on)), "Change one: swoop plugins off weather"].filter(Boolean).join("\n\n"));
      }
      if (first === "guide") return invoke<string>("cli_tool", { tool: "plugin_guide", args: {} });
      if (first === "add" && /\.swoop$/i.test(more.join(" "))) {
        const file = path(more.join(" "));
        const { manifest } = (await api.pluginFile(file))!;
        if (manifest.run?.length) agreed(input, `${manifest.name} runs its own program, with full access to this PC.`);
        else if (manifest.permissions.length) agreed(input, `${manifest.name} asks for access: ${canDo(manifest.permissions)}`);
        await api.pluginFileInstall(file);
        return `${manifest.name} is installed and on.`;
      }
      if (first === "pack") {
        const file = more.length > 1 && /\.swoop$/i.test(more[more.length - 1]) ? path(more.pop()!) : undefined;
        const { manifest } = await plugin(more.join(" "));
        return `Saved ${await api.pluginSave(manifest.id, file)}. Anyone with Swoop can open it.`;
      }
      if (first === "add") return invoke<string>("cli_tool", { tool: "create_plugin", args: { folder: path(more.join(" ") || ".") } });
      if (first === "check") return invoke<string>("cli_tool", { tool: "check_plugin", args: { folder: path(more.join(" ") || ".") } });
      oneOf(first, ["check", "info", "on", "off", "set", "remove", "log", "add", "pack", "guide", "versions", "back"], "thing to do with plugins");
      const back = first === "back" && more.length > 1 && /^(v?\d|previous$|original$)/i.test(more[more.length - 1]) ? more.pop()!.toLowerCase().replace(/^v/, "") : "previous";
      const found = await plugin(more.join(" "));
      const { id, name, nativeCard, permissions, config, run: program } = found.manifest;
      if (first === "versions" || first === "back") {
        if (first === "back") await switchVersion(id, back, false);
        const all = await api.pluginVersions(id);
        const now = all.find((one) => one.current);
        const named = (one: { version: string }) => (one.version === "original" ? "Swoop's original" : one.version);
        const data = all.map(({ version, changes, current }) => ({ version, changes, current }));
        if (first === "back") return say(data, `${name} is back to ${now ? named(now) : back}.`);
        return say(data, `${table(all.map((one) => [named(one), one.current ? "in use" : "", one.changes]))}\n\nGo back: swoop plugins back ${id} ${all[all.length - 1].version}`);
      }
      if (first === "log") {
        const status = JSON.parse(await invoke<string>("cli_tool", { tool: "plugin_status", args: { id } })) as { enabled: boolean; running?: boolean; issues: string[]; log: string[]; test_run?: string };
        const state = !status.enabled ? "off" : status.running === false ? "on, but its program isn't running" : "on";
        const log = status.log.slice(-15);
        return say(status, [`${name} is ${state}.`, ...status.issues, status.test_run ?? "", log.length ? `\nThe last messages:\n${log.map((line) => `  ${line}`).join("\n")}` : "No errors."].filter(Boolean).join("\n"));
      }
      if (first === "on" || first === "off") {
        const on = first === "on";
        const already = isOn(await api.getSettings())(found) === on;
        if (already) return `${name} is already ${first}.`;
        if (on && !found.runnable) return stop(`${name} can't run: ${found.issues.join(" ")}`);
        if (on && program?.length) agreed(input, `${name} runs its own program, with full access to this PC.`);
        else if (on && permissions.length && !found.builtin) agreed(input, `${name} asks for access: ${canDo(permissions)}`);
        if (nativeCard) {
          if (nativeCard === "search") return stop("Search is always on.");
          await pai({ do: "cards", [on ? "show" : "hide"]: [id] });
        } else await api.pluginSetEnabled(id, on);
        return `${name} is ${first}.`;
      }
      if (first === "remove") {
        if (found.builtin) return stop(`${name} is part of Swoop and can't be removed. Turn it off: swoop plugins off ${id}`);
        agreed(input, `This deletes ${name} and its settings.`);
        await api.pluginUninstall(id);
        clearPluginStorage(id);
        return `${name} is removed.`;
      }
      const shown = (saved: Record<string, unknown>) =>
        // A key or password stays between the user and the plugin.
        config.map(({ key, label, type, options, default: normal }) => ({ key, value: type === "secret" ? (saved[key] ? "(saved)" : "") : (saved[key] ?? normal), label, options: options ?? null }));
      const settingRows = (rows: ReturnType<typeof shown>) => table(rows.map((one) => [one.key, settingText(one.value), one.label + (one.options ? ` (${one.options.join(", ")})` : "")]), "  ");
      if (first === "set") {
        const values = Object.fromEntries(
          Object.entries(fields).map(([key, item]) => {
            const field = config.find((one) => one.key.toLowerCase() === key.toLowerCase()) ?? stop(config.length ? `${name} has no setting "${key}". It has: ${config.map((one) => one.key).join(", ")}.` : `${name} has no settings.`);
            return [field.key, ["text", "long", "secret", "choice", "color", "date", "time"].includes(field.type) ? item : field.type === "boolean" ? onOff(item) : value(item)];
          }),
        );
        if (!Object.keys(values).length) return stop(config.length ? `Say what to change, for example: swoop plugins set ${id} ${config[0].key}=...` : `${name} has no settings.`);
        const after = shown((await api.pluginSetConfig(id, { ...found.config, ...values })).find((one) => one.manifest.id === id)?.config ?? {});
        return say(after, `Saved. ${name} now has:\n${settingRows(after)}`);
      }
      const on = isOn(await api.getSettings())(found);
      const access = program?.length ? "It has full access to this PC." : canDo(permissions);
      const rows = shown(found.config);
      return say(
        { id, name, description: found.manifest.description, on, version: found.manifest.version, author: found.manifest.author, builtin: found.builtin, card: cardOf(found.manifest), permissions, fullAccess: Boolean(program?.length), problems: found.issues, settings: rows },
        [`${name} is ${on ? "on" : "off"}. ${found.manifest.description}`, access, ...found.issues.map((issue) => `Problem: ${issue}`), rows.length ? `\nSettings\n${settingRows(rows)}\n\nChange one: swoop plugins set ${id} ${rows[0].key}=...` : ""].filter(Boolean).join("\n"),
      );
    }
    case "store": {
      const list = await api.pluginStoreList();
      if (first !== "install") {
        const wanted = text.toLowerCase();
        const data = list
          .filter(({ manifest, category }) => [manifest.name, manifest.description, manifest.author, category].some((part) => part.toLowerCase().includes(wanted)))
          .map((one) => ({ id: one.manifest.id, name: one.manifest.name, version: offered(one).version, installed: one.installedVersion, description: one.manifest.description }));
        return say(data, data.length ? `${data.map((one) => `${one.name}${one.installed ? "  (installed)" : ""}\n  ${short(one.description, 150)}`).join("\n")}\n\nInstall one: swoop store install ${data[0].id}` : text ? `The Store has nothing for "${text}".` : "The Store is empty.");
      }
      const name = more.join(" ").toLowerCase();
      const listing = list.find(({ manifest }) => [manifest.id, manifest.name.toLowerCase()].includes(name)) ?? stop(`"${more.join(" ")}" isn't in the Store. See what is: swoop store`);
      if (listing.issue) return stop(listing.issue);
      const version = offered(listing);
      if (version.runs) agreed(input, `${listing.manifest.name} runs its own program, with full access to this PC.`);
      else if (version.permissions.length) agreed(input, `${listing.manifest.name} asks for access: ${canDo(version.permissions)}`);
      await api.pluginStoreInstall(listing.manifest.id, version.approval);
      return `${listing.manifest.name} is installed.`;
    }

    // Reminders, notes, calendar
    case "remind": {
      const said = splitWhen(text.replace(/^me (to )?/i, ""));
      if (!said.title) return stop("Remind you of what? For example: swoop remind Call Sam tomorrow 5pm");
      const time = clock(fields.time) ?? said.time;
      // A time alone is the next time the clock shows it.
      const due = day(fields.due) ?? said.day ?? (time ? dayOf(time > new Date().toTimeString().slice(0, 5) ? "today" : "tomorrow")! : undefined);
      const repeat = oneOf(fields.repeat, REPEATS, "way to repeat") ?? said.repeat;
      await pai({ do: "reminder", title: said.title, due, time, priority: oneOf(fields.priority, ["low", "medium", "high"], "priority"), repeat, notes: fields.notes });
      return `Reminder saved: ${said.title}${due ? `, ${dateText(due + (time ? `T${time}` : ""))}` : ""}${repeat ? `, ${repeat}` : ""}.`;
    }
    case "reminders": {
      const open = (await listTodos()).filter((todo) => !todo.completed);
      if (first !== "done") {
        const data = open.map(({ id, title, dueDate, priority, repeat, notes }) => ({ id, title, due: dueDate ?? null, priority: priority ?? null, repeat: repeat ?? null, notes: notes ?? null }));
        return say(data, data.length ? table(data.map((one) => [one.title, one.due ? dateText(one.due) : "", one.repeat, one.priority === "high" ? "important" : ""])) : "No open reminders.");
      }
      const title = more.join(" ").toLowerCase();
      const todo = open.find((one) => one.title.toLowerCase() === title) ?? stop(`There is no open reminder "${more.join(" ")}".${meant(more.join(" "), open.map((one) => one.title))}`);
      await saveTodoNow(completed(todo));
      return `Done: ${todo.title}.`;
    }
    case "note":
      if (!text) return stop("What should the note say?");
      await pai({ do: "note", text });
      return "Note saved.";
    case "notes": {
      const notes = await listNotes();
      return say(notes, notes.length ? table(notes.map((note) => [stamp(note.updatedAt), short(note.body.split("\n")[0], 100)])) : "No notes yet.");
    }
    case "event": {
      const said = splitWhen(text);
      const date = day(fields.date) ?? said.day;
      const time = clock(fields.time) ?? said.time;
      if (!said.title || !date) return stop("What, and on which day? For example: swoop event Dentist friday 14:00 minutes=30");
      await pai({ do: "event", title: said.title, date, time, minutes: fields.minutes });
      return `Event saved: ${said.title}, ${dateText(date + (time ? `T${time}` : ""))}.`;
    }
    case "events": {
      const events = listEvents(iso(new Date()), iso(new Date(Date.now() + 30 * 86_400_000)));
      return say(events, events.length ? table(events.map((event) => [dateText(event.allDay ? event.start.slice(0, 10) : event.start), event.title])) : "Nothing in the next 30 days.");
    }

    // Agents
    case "agent": {
      if (!text) return stop("What should the agent do?");
      if ((await api.agentStatus()).state === "not_configured") return stop("Swoop's agent isn't set up yet. Set it up: swoop app agents");
      await pai({ do: "agent", prompt: text });
      return "The agent has started. See how it is doing: swoop agents";
    }
    case "agents": {
      if (first === "stop") return `Stopped ${many((await api.agentStopAll()).length, "agent")}.`;
      const tasks = await api.agentTasks(20);
      const data = tasks.map(({ id, title, state, createdAt, endedAt, model, answer, error }) => ({ id, title, state, createdAt, endedAt, model, answer: answer ?? null, error: error?.message ?? null }));
      return say(data, data.length ? data.map((one) => `${table([[one.state.replace(/_/g, " "), stamp(one.createdAt), short(one.title.replace(/\s+/g, " "), 80)]])}${one.answer ? `\n    ${short(one.answer.replace(/\s+/g, " "), 160)}` : ""}`).join("\n") : "No agents yet. Start one: swoop agent <task>");
    }

    // This PC
    case "pc": {
      const pc = await api.getControlsStatus();
      const network = pc.wifiNetworks.find((one) => one.connected)?.ssid ?? null;
      const data = { volume: pc.volumePercent, muted: pc.muted, microphoneMuted: pc.micMuted ?? null, brightness: pc.brightnessPercent, dark: pc.darkMode ?? null, awake: pc.keepAwake ?? null, battery: pc.batteryPercent ?? null, charging: pc.charging ?? null, wifi: pc.wifiEnabled, network, bluetooth: pc.bluetoothEnabled };
      const state = (item: boolean | null) => (item === null ? null : item ? "on" : "off");
      const rows: [string, string | null][] = [
        ["Volume", data.volume === null ? null : `${data.volume}%${data.muted ? ", muted" : ""}`],
        ["Microphone", data.microphoneMuted === null ? null : data.microphoneMuted ? "muted" : "on"],
        ["Brightness", data.brightness === null ? null : `${data.brightness}%`],
        ["Dark mode", state(data.dark)],
        ["Stay awake", state(data.awake)],
        ["Wi-Fi", data.wifi && network ? `on, ${network.trim()}` : state(data.wifi)],
        ["Bluetooth", state(data.bluetooth)],
        ["Battery", data.battery === null ? null : `${data.battery}%${data.charging ? ", charging" : ""}`],
      ];
      return say(data, table(rows.filter(([, item]) => item !== null)));
    }
    case "volume":
    case "brightness": {
      const percent = amount(first);
      await (command === "volume" ? api.setVolume(percent) : api.setBrightness(percent));
      return `${command === "volume" ? "Volume" : "Brightness"} is ${percent}%.`;
    }
    case "mute":
    case "mic":
    case "wifi":
    case "bluetooth":
    case "dark":
    case "awake": {
      const on = first === undefined && command === "mute" ? true : onOff(first);
      const set = { mute: api.setMuted, mic: (next: boolean) => api.setMicMuted(!next), wifi: api.setWifi, bluetooth: api.setBluetooth, dark: api.setDarkMode, awake: api.setKeepAwake }[command];
      await set(on);
      return { mute: on ? "The sound is muted." : "The sound is on.", mic: `The microphone is ${on ? "on" : "muted"}.`, wifi: `Wi-Fi is ${on ? "on" : "off"}.`, bluetooth: `Bluetooth is ${on ? "on" : "off"}.`, dark: `Dark mode is ${on ? "on" : "off"}.`, awake: on ? "This PC stays awake." : "This PC can sleep again." }[command];
    }
    case "media": {
      if (first) {
        const action = oneOf(first, ["play", "pause", "next", "previous"], "media command")!;
        await api.mediaCommand(action);
        return { play: "Playing.", pause: "Paused.", next: "Next one.", previous: "Previous one." }[action];
      }
      const media = await api.getMediaSession();
      const data = media && { title: media.title, artist: media.artist, album: media.album, playing: media.playing, positionMs: media.positionMs, durationMs: media.durationMs };
      return say(data, media ? `${media.playing ? "Playing" : "Paused"}: ${media.title}${media.artist ? ` by ${media.artist}` : ""}` : "Nothing is playing.");
    }

    // Swoop itself
    case "status": {
      const [info, status, settings, cards] = await Promise.all([api.appInfo(), api.getStatus(), api.getSettings(), cardList()]);
      const files = unread(status.warnings);
      if (first === "files") return say(files, files.length ? `Swoop finds these by name, but couldn't read what is in them:\n\n${files.map((one) => `${one.file}\n    ${one.why}`).join("\n")}` : "Swoop could read every file.");
      const other = status.warnings.filter((warning) => !warning.startsWith("content extraction failed"));
      const island = settings.launcher.primaryMode === "dynamic_island";
      const agent = status.agent?.state ?? "not_configured";
      return say(
        { version: info.version, island: { on: island, cards: cards.length }, search: { state: status.state, files: status.filenameEntries }, agent, unreadFiles: files.length, warnings: other },
        [
          `Swoop ${info.version} is running.\n`,
          table([
            ["Island", island ? `on, ${many(cards.length, "card")}` : "off"],
            ["Search", `${{ starting: "starting", ready: "ready", indexing: "reading your files", paused: "paused", error: "has a problem" }[status.state]}, ${many(status.filenameEntries, "file")}`],
            ["Agent", { not_configured: "not set up", stopped: "ready, not working on anything", running: "working", error: "has a problem" }[agent]],
          ], "  "),
          files.length ? `\n${many(files.length, "file")} couldn't be read, so only found by name. See which: swoop status files` : "",
          ...other.map((warning) => short(warning, 160)),
        ].filter(Boolean).join("\n"),
      );
    }
    case "app": {
      const pages = [...Object.keys(SECTION_TITLES), "connect"];
      const page = text.toLowerCase().replace(/\s+/g, "-");
      const alias = { settings: "preferences", store: "plugin-store" }[page] ?? page;
      if (!text) await api.showMain();
      else await pai({ do: "app", page: pages.includes(alias) ? alias : `plugin:${(await plugin(text)).manifest.id}` });
      return "Swoop's window is open.";
    }
    case "web":
      return invoke<string>("cli_tool", { tool: "web", args: { what: words.slice(1).join(" ") } });
    case "look": {
      const file = words.slice(1).find((word) => /\.png$/i.test(word));
      const card = words.slice(1).filter((word) => word !== file).join(" ");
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
      return say({ file: saved }, `The picture: ${saved}`);
    }
    case "settings": {
      const settings = await api.getSettings();
      if (first !== "set") {
        const under = first ? settingPath(settings, first) : "";
        return say(under ? settingsAt(settings, under) : settings, `${settingsText(settings, under)}${first ? "" : "\n\nChange one: swoop settings set theme dark"}`);
      }
      const [name, ...rest] = more;
      if (!name || !rest.length) return stop("Which setting, and what should it be? For example: swoop settings set glass on");
      const found = settingPath(settings, name);
      if (/hotkey/i.test(found)) return stop("Shortcuts have their own command: swoop shortcut launcher Alt+Space, or Win for the Windows key");
      const saved = await api.updateSettings(withValue(settings, found, value(rest.join(" "))));
      return say(settingsAt(saved, found), `Saved.\n${settingsText(saved, found)}`);
    }
    case "shortcut": {
      const { hotkey, paiHotkey, noteHotkey, cardHotkeys = {} } = await api.getSettings();
      if (!first) {
        return say({ launcher: hotkey, pai: paiHotkey, note: noteHotkey, cards: cardHotkeys }, table([["launcher", hotkey, "opens Swoop"], ["pai", paiHotkey, "opens the agent"], ["note", noteHotkey, "starts a note"], ...Object.entries(cardHotkeys).map(([card, keys]) => [card.replace(/^plugin:/, ""), keys, "opens that card"])]));
      }
      const own = ["launcher", "pai", "note"].includes(first.toLowerCase());
      const kind = own ? (first.toLowerCase() as "launcher" | "pai" | "note") : (`card:${await cardId(first.replace(/^card:/, ""))}` as const);
      if (!more.length) return stop(`Which keys? For example: swoop shortcut ${first} Ctrl+Alt+M, or none.`);
      const keys = more[0].toLowerCase() === "none" ? "" : more.join("+");
      await api.setHotkey(keys, kind);
      return keys ? `${keys} is the shortcut for ${first}.` : `${first} has no shortcut now.`;
    }
    case "index": {
      const action = oneOf(first, ["refresh", "pause", "resume"], "index command") ?? stop("Use: refresh, pause or resume.");
      await api.indexCommand(action as "refresh" | "pause" | "resume");
      return { refresh: "Swoop is looking for new and changed files.", pause: "Swoop stopped reading your files.", resume: "Swoop is reading your files again." }[action];
    }
    case "quit":
      // After this answer is on its way.
      window.setTimeout(() => void api.quitApp(), 400);
      return "Swoop is closing.";

    case "call": {
      const all = functions();
      if (!first) return say(all, Object.values(all).join("\n"));
      if (!(first in all)) return stop(`There is no function "${first}".${meant(first, Object.keys(all))} See them all: swoop call`);
      if (USER_ONLY.includes(first)) return stop("Only the user can answer this, in Swoop.");
      if (NEEDS_YES.includes(first)) agreed(input, `${first} changes what Swoop may do, or deletes something.`);
      const result = await (api as unknown as Record<string, (...values: unknown[]) => Promise<unknown>>)[first](...words.slice(2).map(value));
      // Plugins' saved values can be keys and passwords.
      const data = Array.isArray(result) && result[0]?.manifest ? result.map(({ config: _, ...one }) => one) : (result ?? null);
      return say(data, data === null ? "Done." : JSON.stringify(data, null, 2));
    }
    default: {
      const other = ALSO[command.toLowerCase()];
      if (other) return run({ ...input, words: other === "media" ? ["media", command.toLowerCase()] : [other, ...words.slice(1)] }, folder);
      if (COMMANDS.includes(command.toLowerCase()) && command !== command.toLowerCase()) return run({ ...input, words: [command.toLowerCase(), ...words.slice(1)] }, folder);
      return stop(`There is no command "${command}".${meant(command, COMMANDS)} See them all: swoop help`);
    }
  }
}

/** The exit code and what to print. `args` is the terminal's folder, then its words. */
export async function answerTo([folder, ...args]: string[]): Promise<[number, string]> {
  // Everything after `call` is a value, whatever it looks like.
  const own = (arg: string) => arg === "--json" || arg === "--yes";
  const parsed = args[0] === "call" ? { words: args.filter((arg) => !own(arg)), fields: {}, flags: parse(args.filter(own)).flags } : parse(args);
  const { flags, words } = parsed;
  const json = "json" in flags;
  if ("help" in flags || words.includes("-h")) parsed.words = ["help", ...words.filter((word) => word !== "-h" && word !== "help").slice(0, 1)];
  else if ("version" in flags || words[0] === "-v") return [0, (await api.appInfo()).version];
  try {
    const answer = await run(parsed, folder);
    if (answer instanceof Say) return [0, json ? JSON.stringify(answer.data, null, 2) : answer.text];
    return [0, json ? JSON.stringify({ ok: true, message: answer }, null, 2) : String(answer)];
  } catch (reason) {
    const text = (reason instanceof Error ? reason.message : typeof reason === "string" ? reason : JSON.stringify(reason))
      // The shell's own words for a value it doesn't know.
      .replace(/^invalid args `\w+` for command `\w+`: /, "")
      .replace(/^unknown variant `(.*?)`, expected (?:one of )?(.*)$/, (_, bad: string, good: string) => `"${bad}" isn't possible here. Use one of: ${good.replace(/`/g, "").replace(" or ", ", ")}.`);
    return [1, json ? JSON.stringify({ ok: false, error: text }) : text];
  }
}

/** Called by the shell (src-tauri/src/cli.rs); another window may have been faster. */
export async function answer(id: number): Promise<void> {
  const args = isTauriRuntime() ? await invoke<string[] | null>("cli_take", { id }) : null;
  if (!args) return;
  const [code, text] = await answerTo(args);
  await invoke("cli_done", { id, code, text });
}
