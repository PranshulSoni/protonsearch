import { WeatherCard } from "./cards/WeatherCard";
import { NotesCard } from "./cards/NotesCard";
import { openWithPlugins } from "../lib/plugins";
import { CalendarCard } from "./cards/CalendarCard";
import type { AvailableUpdate, PluginInfo } from "../bridge/types";
import { PluginCard } from "./cards/PluginCard";
import { SwoopCard } from "./cards/SwoopCard";
import { OpenSkyCard } from "./cards/OpenSkyCard";
import { AirDropCard, DropHere } from "./cards/AirDropCard";
import { addFiles } from "../lib/airdrop";
import { ReminderAlert, useReminderAlerts } from "./cards/ReminderAlert";
import { MadeAlert } from "./cards/MadeAlert";
import { UpdateAlert } from "./cards/UpdateAlert";
import type { TodoItem } from "../lib/todoStore";
import { mergeOrder, placeOf, replacedCard, sortByOrder } from "../app/islandLogic";
import { CardEditContext, cardGrowth, useCardEdits, useCardEditStyles } from "../lib/cardEdits";
import { onPai, PAI_ISLAND_EVENT, type PaiAction } from "../app/paiActions";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { LayoutGrid } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion, type Transition } from "motion/react";
import { api, isTauriRuntime } from "../bridge/api";
import type { IslandCardId, SearchResult, SearchScope } from "../bridge/types";
import { SearchCard, UnsupportedCard } from "./IslandCards";
import { ArrangeCards } from "./ArrangeCards";
import { AgentsCard } from "./cards/AgentsCard";
import { BrowserCard } from "./cards/BrowserCard";
import { ClipboardCard } from "./cards/ClipboardCard";
import { ControlsCard } from "./cards/ControlsCard";
import { GitCard } from "./cards/GitCard";
import { MediaCard } from "./cards/MediaCard";
import { TodoCard } from "./cards/TodoCard";
import { useIslandControls } from "./islandNativeCards";
import { GooeyNav } from "./ui/GooeyNav";
import {
  useIslandBootstrap,
  useIslandSearch,
  type ClipTab,
} from "./islandData";
import {
  islandCardDims,
  MAX_ISLAND_HEIGHT,
  ORB,
  islandCardLabel,
  ISLAND_VISIBLE_ROWS,
  islandWindowWidth,
  visibleIslandCards,
  pluginCardNames,
  type IslandVariant,
} from "./islandDims";
import { isLight, themeRound, useTheme } from "../lib/themes";
import { markTyping, recordFrames } from "../lib/perfProbe";
import { groupResultsInRankOrder } from "../lib/results";
import { sendOrbFaces } from "./orbFaces";
import { barLine, SHOULDER, silhouetteCss, tabSize, type Edge } from "./silhouette";
import { lookFrom, readIslandLook, useResolvedTheme, writeIslandLook } from "../lib/islandLook";
import "./island-tw.css";
import "./island.css";

// Memoized card bodies: typing in Search must not re-render hidden card DOM
// (engine payload perf: clipboard thumbs/app icon data URLs are stable).
const MemoClipboardCard = memo(ClipboardCard);
const MemoAgentsCard = memo(AgentsCard);
const MemoBrowserCard = memo(BrowserCard);
const MemoGitCard = memo(GitCard);
const MemoMediaCard = memo(MediaCard);
const MemoControlsCard = memo(ControlsCard);
const MemoTodoCard = memo(TodoCard);
const MemoWeatherCard = memo(WeatherCard);
const MemoNotesCard = memo(NotesCard);
const MemoCalendarCard = memo(CalendarCard);
const MemoPluginCard = memo(PluginCard);
const MemoSwoopCard = memo(SwoopCard);
const MemoOpenSkyCard = memo(OpenSkyCard);
const MemoAirDropCard = memo(AirDropCard);

/**
 * V9 Dynamic Island surface. The native window adds 96 px transparent shadow
 * padding around this surface; geometry reported here is the surface only.
 * Binding: docs/design/ISLAND_V9_SPEC.md.
 */

/** What WebView2 adds to the page, for handing files to the app. */
interface FileHost {
  chrome?: { webview?: { postMessageWithAdditionalObjects(message: string, files: File[]): void } };
}
const dragLabel = (count: number, path?: string) => (count === 0 ? "Let go to add them" : count === 1 ? (path?.split(/[\\/]/).pop() ?? "1 item") : `${count} items`);

const NO_EDIT = {};
/** Names agents and shortcuts use for the built-in cards. */
const CARD_NAMES: Record<string, string> = {
  pai: "proton", swoop: "proton", agents: "agent", "quick-settings": "controls", reminders: "bell",
};

// How long the island takes to come out of the screen edge and to go back in.
const OPEN_MS = 420;
const CLOSE_MS = 180;
// Size the island grows out of and shrinks back into at its screen edge.
const TUCKED_WIDTH = 190;
// How far the mouse pulls the island before it comes off as an orb; less on the grip, which is only for that.
const PULL = 16;
const GRIP_PULL = 5;
// Longest the morph runs. The native window grows before it and shrinks after.
const MORPH_SETTLE_MS = 520;
// Card swap: the old card fades up and out, the new one fades in from below.
const CARD_OUT_S = 0.1;
const CARD_IN_S = 0.16;
// A closed plugin card stays loaded this long; after it, opening loads it afresh.
const KEEP_PLUGIN_MS = 60_000;
// Scroll delta that switches a card, and the silence that ends a scroll gesture.
const WHEEL_STEP = 48;
const WHEEL_GESTURE_GAP_MS = 160;
/** After a swipe switches cards, it can't switch again this soon. */
const WHEEL_COOLDOWN_MS = 220;
// Shortest time between two card switches; the last one asked for in between still happens.
const SWITCH_GAP_MS = 120;

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export default function IslandView() {
  const bootstrap = useIslandBootstrap();
  const settings = bootstrap.settings?.launcher?.island ?? null;
  // Every enabled plugin with a card gets its own island card, in the order the user set.
  const [cardPlugins, setCardPlugins] = useState<PluginInfo[]>([]);
  // Swoop's own cards the user has a rebuilt version of, also while that one is off.
  const [rebuilt, setRebuilt] = useState<IslandCardId[]>([]);
  useEffect(() => {
    const load = () =>
      api.pluginsList().then(
        (list) => {
          const withCards = list.filter((p) => p.enabled && p.runnable && p.manifest.card);
          setCardPlugins(withCards);
          setRebuilt(list.flatMap((p) => (p.hidden && p.manifest.nativeCard ? [p.manifest.nativeCard] : [])));
        },
        () => setCardPlugins([]),
      );
    void load();
    return onPai("plugins:changed", () => void load());
  }, []);
  const edits = useCardEdits();
  useCardEditStyles(edits);
  // Before the labels below are read.
  useMemo(() => {
    pluginCardNames.clear();
    cardPlugins.forEach((p) => pluginCardNames.set("plugin:" + p.manifest.id, p.manifest.name));
    Object.entries(edits).forEach(([card, { name }]) => name && pluginCardNames.set(card, name));
  }, [cardPlugins, edits]);
  const cards = useMemo(() => {
    const order = settings?.order;
    const replaced = [...rebuilt, ...cardPlugins.map((p) => replacedCard(p.manifest))];
    return sortByOrder(
      [
        ...visibleIslandCards(settings).filter((id) => !replaced.includes(id)).map((id) => ({ id, place: id as string | null })),
        ...cardPlugins.map((p) => ({ id: `plugin:${p.manifest.id}` as IslandCardId, place: placeOf(p.manifest, order) })),
      ],
      (card) => card.place,
      order,
    ).map((card) => card.id);
  }, [settings, cardPlugins, rebuilt]);
  // Asking for a card a plugin stands in for opens the plugin's.
  const resolveCard = (id: IslandCardId): IslandCardId => {
    const stand = cardPlugins.find((p) => replacedCard(p.manifest) === id);
    return stand ? (`plugin:${stand.manifest.id}` as IslandCardId) : id;
  };
  const cardsRef = useRef(cards);
  cardsRef.current = cards;
  // Until the bootstrap settings arrive, the look cached by the settings page
  // paints the first frame, so the surface never flashes the default style.
  const [cachedLook] = useState(readIslandLook);
  const look = bootstrap.settings ? lookFrom(bootstrap.settings.launcher.island, bootstrap.settings.theme) : cachedLook;
  const resolvedTheme = useResolvedTheme(look.theme);
  const theme = useTheme();
  // The orb wears the same look. Its picture is also what the island turns into as it closes.
  const [ball, setBall] = useState("");
  useEffect(() => {
    if (isTauriRuntime()) void sendOrbFaces(theme, look).then(setBall, () => undefined);
  }, [theme, look.glass, look.liquidGlassLevel]);
  useEffect(() => {
    if (bootstrap.settings) {
      writeIslandLook(lookFrom(bootstrap.settings.launcher.island, bootstrap.settings.theme));
    }
  }, [bootstrap.settings]);
  const reduced = useReducedMotion();
  // The user's speed: how much longer everything takes than designed.
  const pace = 100 / Math.min(300, Math.max(50, settings?.animationSpeed ?? 100));
  const paceRef = useRef(pace);
  paceRef.current = pace;
  // task-58: every summon is the compact oval search pill.
  const [activeCard, setActiveCard] = useState<IslandCardId>("search");
  const [compact, setCompact] = useState(true);
  const [variant, setVariant] = useState<IslandVariant>("default");
  const [clipTab, setClipTab] = useState<ClipTab>("all");
  const [visibility, setVisibility] = useState<"opening" | "shown" | "closing" | "hidden">(
    // The shell prewarms the window hidden: start tucked, so the first summon has something to grow from.
    () => (isTauriRuntime() ? "hidden" : "shown"),
  );
  // Opened from the orb: the side it opens to ("down_left"...), instead of the notch's place, and
  // the screen edge the orb is attached to.
  const [side, setSide] = useState<string | null>(null);
  const [orbEdge, setOrbEdge] = useState<Edge | null>(null);
  /** The window's real width and height; the page's own are rounded up. */
  const [room, setRoom] = useState<[number, number] | null>(null);
  /** The widest and tallest the island can be on the screen it is on, in page pixels. */
  const [mostWidth, setMostWidth] = useState(0);
  const [mostHeight, setMostHeight] = useState(Infinity);
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<SearchScope>("all");
  // The Swoop agent: a search it asked for (highlight or open its top hit), and the row to flash.
  const [paiPick, setPaiPick] = useState<{ query: string; open: boolean } | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);
  // Set when the Swoop agent showed search results: Escape returns to its chat.
  const paiReturnRef = useRef(false);
  // The card hovering opens: the last one used.
  const lastCardRef = useRef<IslandCardId>("search");
  const [quickNote, setQuickNote] = useState(0);
  const [draft, setDraft] = useState({ text: "", send: false });
  // Holding the dots: the cards as icons, to drag into a new order.
  const [arranging, setArranging] = useState(false);
  // Alert state: a due reminder shown as a short, wide pill instead of a card.
  // The island's alert pill: a due reminder or a new Swoop version.
  const [alertItem, setAlertItem] = useState<{ kind: "reminder"; item: TodoItem } | { kind: "update"; update: AvailableUpdate } | { kind: "made"; plugin: PluginInfo; update: boolean } | null>(null);
  // Files being dragged over the island, in words.
  const [dragged, setDragged] = useState<string | null>(null);
  const pendingPaiRef = useRef<PaiAction | null>(null);
  const visibilityRef = useRef("shown");
  const renders = (window as unknown as { __islandRenders?: number });
  renders.__islandRenders = (renders.__islandRenders ?? 0) + 1;
  // Focused loading: only the card on screen is drawn and gets data. Its two neighbours load
  // their data once the island has settled, so a swipe finds them ready; the rest load nothing.
  const near = (...ids: IslandCardId[]) => {
    if (!bootstrap.ready || visibility === "hidden") return false;
    const at = cards.indexOf(activeCard);
    return ids.some((id) => id === activeCard || (visibility === "shown" && (id === cards[at - 1] || id === cards[at + 1])));
  };
  const controls = useIslandControls(
    near("media", "controls"),
    visibility !== "hidden" && (activeCard === "media" || activeCard === "controls") ? activeCard : null,
  );


  const inputRef = useRef<HTMLInputElement>(null);
  const initialisedRef = useRef(false);
  const lastSwitchRef = useRef(0);
  const closeTimerRef = useRef<number | null>(null);
  const openTimerRef = useRef<number | null>(null);
  const switchTimerRef = useRef<number | null>(null);
  const pendingSwitchRef = useRef<[IslandCardId, IslandVariant] | null>(null);
  const switchCardRef = useRef<(card: IslandCardId, nextVariant?: IslandVariant) => void>(() => undefined);
  const wheelRef = useRef({ accum: 0, at: 0, spent: false, spentAt: 0, level: 0, peak: 0, floor: 0 });
  const pointerStartRef = useRef<{ x: number; y: number; pull: number } | null>(null);
  const typedAtRef = useRef(0);
  const hideRef = useRef<() => void>(() => undefined);

  const [clipboardRevision, setClipboardRevision] = useState(0);

  const searchState = useIslandSearch(
    scope,
    query,
    bootstrap.ready && activeCard === "search",
  );
  const clipboardState = useIslandSearch("clipboard", "", near("clipboard"), clipboardRevision);
  const browserState = useIslandSearch("browser", "", near("browser"));
  const gitState = useIslandSearch("git", "", near("git"));

  const stageParam = Number(new URLSearchParams(window.location.search).get("stage") ?? "0");
  const monitor = useMemo(() => {
    const id = settings?.placement?.monitor;
    return (
      bootstrap.monitors.find((candidate) => candidate.id === id) ??
      bootstrap.monitors.find((candidate) => candidate.primary) ??
      bootstrap.monitors[0] ??
      null
    );
  }, [bootstrap.monitors, settings?.placement?.monitor]);
  const stageWidth =
    stageParam ||
    mostWidth ||
    monitor?.workWidth ||
    (typeof screen !== "undefined" ? screen.availWidth : 0) ||
    1150;

  // Group labels among the shown rows: each one adds a line to the height.
  const searchLabels = useMemo(
    () => groupResultsInRankOrder(searchState.results, ISLAND_VISIBLE_ROWS).length,
    [searchState.results],
  );
  const growth = cardGrowth(edits[activeCard]);
  const dims = islandCardDims({
    card: activeCard,
    growth,
    variant,
    stageWidth,
    compact,
    searchMatches: searchState.results.length,
    searchLabels,
  });
  // task-58: every summon starts as the compact oval search pill, regardless of
  // the configured default card. Expanding begins on a user click or typing.
  useEffect(() => {
    if (initialisedRef.current || !bootstrap.ready) return;
    initialisedRef.current = true;
    setActiveCard("search");
    setCompact(true);
    setQuery("");
    setScope("all");
  }, [bootstrap.ready]);

  // Every card but search sizes to its content (measured below), up to the max height;
  // beyond that the card's own list scrolls.
  const surfaceRef = useRef<HTMLDivElement>(null);
  // Measured content height per card, kept across switches so a card reopens at its
  // fitted size instead of first growing to the default and then shrinking back.
  const [natural, setNatural] = useState<Partial<Record<IslandCardId, number>>>({});
  const iconRows = Math.ceil(cards.length / 5);
  const measured = natural[activeCard];
  const fitted =
    activeCard !== "search" && measured != null
      ? Math.max(140, Math.min(MAX_ISLAND_HEIGHT * growth, measured + 33)) // 33 = dots footer + borders
      : null;
  const shape = dragged
    ? { ...dims, width: Math.min(400, dims.width), height: 214, radius: 46 }
    : alertItem
    ? { ...dims, width: Math.min(440, dims.width), height: 72, radius: 36 }
    : arranging
      ? { ...dims, width: Math.min(500, islandWindowWidth(stageWidth)), height: Math.min(MAX_ISLAND_HEIGHT, 84 + iconRows * 88), radius: 38 }
    : fitted == null
      ? dims
      : { ...dims, height: fitted };
  const surfaceDims = { ...shape, height: Math.min(shape.height, mostHeight) };
  useLayoutEffect(() => {
    const slot = surfaceRef.current?.querySelector<HTMLElement>(`.island-card-slot[data-card="${activeCard}"]`);
    if (!slot || activeCard === "search") return;
    const measure = () => {
      const viewports = Array.from(slot.querySelectorAll<HTMLElement>("[data-radix-scroll-area-viewport]"));
      const scrollTops = viewports.map((viewport) => viewport.scrollTop);
      slot.setAttribute("data-measuring", "");
      const height = slot.offsetHeight;
      slot.removeAttribute("data-measuring");
      // The measuring CSS makes the viewports auto-height, which clamps scrollTop to 0.
      viewports.forEach((viewport, index) => {
        viewport.scrollTop = scrollTops[index];
      });
      // 0 means no layout engine (tests): keep the card's default size.
      if (height) setNatural((prev) => (prev[activeCard] === height ? prev : { ...prev, [activeCard]: height }));
    };
    measure();
    const observer = new MutationObserver(measure);
    // "open" catches <details> toggles, which change no children; "height" a plugin card's frame.
    observer.observe(slot, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["open", "height"] });
    // Again once a change to its look is in the page (useCardEditStyles).
    const frame = requestAnimationFrame(measure);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [activeCard, edits]);
  // The native window keeps one width (the widest card); only its height follows
  // the card. Changing the width also re-centres the window, and that move lands
  // a frame apart from the resize: the whole island visibly jumped sideways at the
  // start of a card switch and again when the size settled afterwards.
  const windowWidth = islandWindowWidth(stageWidth, Math.max(1, ...Object.values(edits).map(cardGrowth)));
  const lastGeometryKeyRef = useRef("");
  const geometryHeightRef = useRef(surfaceDims.height);
  // How tall the island really is; a caller only knows the card's size before it was measured.
  const surfaceHeightRef = useRef(surfaceDims.height);
  surfaceHeightRef.current = surfaceDims.height;
  const geometrySettleTimerRef = useRef<number | null>(null);
  // Sends the native window size. Cards never call setIslandGeometry themselves.
  const fitWindow = useCallback((height: number) => {
    const key = windowWidth + "x" + Math.ceil(height);
    if (lastGeometryKeyRef.current === key) return;
    lastGeometryKeyRef.current = key;
    const w = (window as unknown as { __islandGeometryCalls?: number });
    w.__islandGeometryCalls = (w.__islandGeometryCalls ?? 0) + 1;
    void api.setIslandGeometry(windowWidth, Math.ceil(height)).catch(() => undefined);
  }, [windowWidth]);
  // Grow before the morph and shrink after it, so the surface is never clipped.
  const armSettle = useCallback((height: number, duration = MORPH_SETTLE_MS * paceRef.current) => {
    if (geometrySettleTimerRef.current != null) window.clearTimeout(geometrySettleTimerRef.current);
    if (prefersReducedMotion()) {
      geometryHeightRef.current = height;
      fitWindow(height);
      geometrySettleTimerRef.current = null;
      return;
    }
    const reserved = Math.max(geometryHeightRef.current, height);
    geometryHeightRef.current = reserved;
    fitWindow(reserved);
    geometrySettleTimerRef.current = window.setTimeout(() => {
      geometrySettleTimerRef.current = null;
      // The island shrank away from under the mouse: keep the room it had, so the next swipe
      // still lands here and the mouse has not left. Moving onto the island or away lets it go.
      const surface = surfaceRef.current;
      if (surface?.closest(".island-host")?.matches(":hover") && !surface.matches(":hover")) return;
      geometryHeightRef.current = surfaceHeightRef.current;
      fitWindow(surfaceHeightRef.current);
    }, duration);
  }, [fitWindow]);
  const letRoomGo = () => {
    if (geometryHeightRef.current > surfaceDims.height && geometrySettleTimerRef.current == null) armSettle(surfaceDims.height);
  };
  // Also once it is open: opening reserves a guess, which stays when the height is the same as last time.
  const settledOpen = visibility === "shown";
  useLayoutEffect(() => {
    armSettle(surfaceDims.height);
  }, [armSettle, surfaceDims.height, settledOpen]);

  useEffect(() => {
    if (searchState.pending || typedAtRef.current === 0) return;
    const ms = performance.now() - typedAtRef.current;
    typedAtRef.current = 0;
    markTyping(ms);
  }, [searchState.pending, searchState.results]);

  useEffect(() => {
    if (compact) return;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 190);
    return () => window.clearTimeout(timer);
  }, [compact, activeCard]);

  // Hidden: the card hovering opens next stays as it was drawn, without asking for data, so it
  // opens in one movement; building it then froze the first frames. Anything else goes back to the empty pill.
  const forgetTimerRef = useRef<number | null>(null);
  /** How often it was opened. */
  const openedRef = useRef(0);
  const cardRef = useRef(activeCard);
  cardRef.current = activeCard;
  const park = useCallback(() => {
    const forget = () => {
      setActiveCard("search");
      setCompact(true);
    };
    paiReturnRef.current = false;
    setVisibility("hidden");
    setArranging(false);
    setAlertItem(null);
    setDragged(null);
    setQuery("");
    setVariant("default");
    const card = cardRef.current;
    if (forgetTimerRef.current != null) window.clearTimeout(forgetTimerRef.current);
    if (card === "search" || card !== lastCardRef.current || !cardsRef.current.includes(card)) forget();
    else if (card.startsWith("plugin:")) forgetTimerRef.current = window.setTimeout(forget, KEEP_PLUGIN_MS);
  }, []);

  const requestHide = useCallback(() => {
    if (visibility === "closing" || visibility === "hidden") return;
    const finish = () => {
      // The orb has to be there before its double in this window goes.
      if (side) {
        const opened = openedRef.current;
        // Opened again meanwhile: clearing the page now would leave an open window with nothing in it.
        const parkIfClosed = () => {
          if (openedRef.current === opened) park();
        };
        return void api.hideIsland().then(parkIfClosed, parkIfClosed);
      }
      park();
      void api.hideIsland().catch(() => undefined);
    };
    if (prefersReducedMotion()) {
      finish();
      return;
    }
    recordFrames("island-close", 250);
    setVisibility("closing");
    if (closeTimerRef.current != null) window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(finish, CLOSE_MS * paceRef.current + 50 /* the animation starts a frame or two late */);
  }, [visibility, side, park]);

  hideRef.current = requestHide;
  visibilityRef.current = visibility;

  // Island actions arrive from any window (paiActions.ts broadcasts them).
  const cardNamed = (name: unknown): IslandCardId => {
    const id = String(name);
    const plugin = cardPlugins.some((p) => p.manifest.id === id) ? `plugin:${id}` : null;
    return resolveCard((CARD_NAMES[id] ?? plugin ?? id) as IslandCardId);
  };
  const cardNamedRef = useRef(cardNamed);
  cardNamedRef.current = cardNamed;
  const applyPai = (action: PaiAction) => {
    if (action.do === "hide") return hideRef.current();
    if (action.do === "alert") {
      setAlertItem({ kind: "reminder", item: action.item as TodoItem });
      setCompact(false);
      return;
    }
    if (action.do === "update") {
      setAlertItem({ kind: "update", update: action.update as AvailableUpdate });
      setCompact(false);
      return;
    }
    if (action.do === "made") {
      void api.pluginsList().then((list) => {
        const plugin = list.find((p) => p.manifest.id === action.id && !p.enabled);
        if (!plugin) return;
        setAlertItem({ kind: "made", plugin, update: action.update === true });
        setCompact(false);
      });
      return;
    }
    if (action.do === "card") {
      const card = cardNamed(action.card);
      if (action.new === true && card === "notes") setQuickNote((n) => n + 1);
      setDraft({ text: typeof action.draft === "string" ? action.draft : "", send: action.send === true });
      return switchCardRef.current(card);
    }
    if (action.do === "airdrop") {
      setDragged(null);
      void addFiles(action.files as string[]);
      return switchCardRef.current("airdrop");
    }
    if (action.do !== "search") return;
    const text = String(action.query ?? "").trim();
    if (!text) return;
    const scopes: SearchScope[] = ["all", "files", "folders", "apps", "browser", "actions", "ocr"];
    setScope(scopes.includes(action.scope as SearchScope) ? (action.scope as SearchScope) : "all");
    setQuery(text);
    paiReturnRef.current = activeCard === "proton";
    setPaiPick({ query: text, open: action.open === true });
    setActiveCard("search");
    setCompact(false);
  };
  // A due reminder pops the island open in its alert state (summoning it if hidden).
  useReminderAlerts((item) => {
    const action: PaiAction = { do: "alert", item };
    if (visibilityRef.current !== "hidden") return applyPaiRef.current(action);
    pendingPaiRef.current = action;
    void api.showIsland().catch(() => undefined);
  });
  const activeCardRef = useRef(activeCard);
  activeCardRef.current = activeCard;
  const applyPaiRef = useRef(applyPai);
  applyPaiRef.current = applyPai;
  useEffect(
    () =>
      onPai<PaiAction>(PAI_ISLAND_EVENT, (action) => {
        // A card's own shortcut: does nothing while its plugin is off, and closes the card when it is open.
        if (action.toggle === true) {
          const card = cardNamedRef.current(action.card);
          if (!cardsRef.current.includes(card)) return;
          if (visibilityRef.current !== "hidden" && activeCardRef.current === card) return hideRef.current();
        }
        if (visibilityRef.current !== "hidden" || action.do === "hide") return applyPaiRef.current(action);
        pendingPaiRef.current = action;
        void api.showIsland().catch(() => undefined);
      }),
    [],
  );
  // Files dragged from another window: the whole island is the place to drop them.
  useEffect(() => {
    const over = (event: DragEvent) => {
      const data = event.dataTransfer;
      if (!data?.types.includes("Files")) return;
      // Left alone, the browser would open the file in place of the island.
      event.preventDefault();
      const takes = cardsRef.current.includes("airdrop");
      data.dropEffect = takes ? "copy" : "none";
      if (event.type === "dragenter" && takes) setDragged((now) => now ?? dragLabel(data.items.length));
      if (event.type !== "drop") return;
      setDragged(null);
      // The page can't see where files are; the app can (take_drops in airdrop.rs), and answers with the card.
      // As text: wry's handler fails on anything else, and then the app's is never asked.
      if (takes) (window as unknown as FileHost).chrome?.webview?.postMessageWithAdditionalObjects("files", [...data.files]);
    };
    const leave = (event: DragEvent) => event.relatedTarget === null && setDragged(null);
    const kinds = ["dragenter", "dragover", "drop"] as const;
    kinds.forEach((kind) => window.addEventListener(kind, over));
    window.addEventListener("dragleave", leave);
    return () => {
      kinds.forEach((kind) => window.removeEventListener(kind, over));
      window.removeEventListener("dragleave", leave);
    };
  }, []);
  // Once its search answers, the agent's pick is opened or flashed.
  useEffect(() => {
    if (!paiPick || activeCard !== "search" || searchState.pending || searchState.query !== paiPick.query) return;
    const top = searchState.results[0];
    setPaiPick(null);
    if (!top) return;
    if (paiPick.open) void openWithPlugins(top.action).then(() => hideRef.current(), () => undefined);
    else setFlashId(top.id);
  }, [paiPick, activeCard, searchState]);
  useEffect(() => {
    if (!flashId) return;
    const timer = window.setTimeout(() => setFlashId(null), 2600);
    return () => window.clearTimeout(timer);
  }, [flashId]);

  const switchCard = useCallback(
    (card: IslandCardId, nextVariant: IslandVariant = "default") => {
      if (!cards.includes(card)) return;
      paiReturnRef.current = false;
      lastCardRef.current = card;
      setAlertItem(null);
      const nextCompact = card === "search" && !query.trim();
      if (card === activeCard && nextVariant === variant) {
        const currentDims = islandCardDims({
          card,
          variant: nextVariant,
          stageWidth,
          compact: nextCompact,
          searchMatches: searchState.results.length,
          searchLabels,
        });
        armSettle(currentDims.height);
        if (switchTimerRef.current != null) window.clearTimeout(switchTimerRef.current);
        switchTimerRef.current = null;
        pendingSwitchRef.current = null;
        setCompact(nextCompact);
        return;
      }
      const now = Date.now();
      if (now - lastSwitchRef.current < SWITCH_GAP_MS) {
        pendingSwitchRef.current = [card, nextVariant];
        if (switchTimerRef.current == null) {
          switchTimerRef.current = window.setTimeout(() => {
            switchTimerRef.current = null;
            const pending = pendingSwitchRef.current;
            pendingSwitchRef.current = null;
            if (pending) switchCardRef.current(...pending);
          }, SWITCH_GAP_MS - (now - lastSwitchRef.current));
        }
        return;
      }
      lastSwitchRef.current = now;
      const targetDims = islandCardDims({
        card,
        variant: nextVariant,
        stageWidth,
        compact: nextCompact,
        searchMatches: searchState.results.length,
        searchLabels,
      });
      armSettle(targetDims.height);
      recordFrames(`island-switch:${activeCard}>${card}`, 800);
      setActiveCard(card);
      setCompact(nextCompact);
      setVariant(nextVariant);
    },
    [activeCard, armSettle, cards, query, searchLabels, searchState.results.length, stageWidth, variant],
  );
  switchCardRef.current = switchCard;

  const switchRelative = useCallback(
    (delta: number) => {
      if (cards.length === 0) return;
      const index = cards.indexOf(activeCard);
      const next = cards[(index + delta + cards.length) % cards.length];
      switchCard(next);
    },
    [activeCard, cards, switchCard],
  );

  const backToCard = useCallback(() => {
    if (arranging) return setArranging(false);
    if (switchTimerRef.current != null) window.clearTimeout(switchTimerRef.current);
    switchTimerRef.current = null;
    pendingSwitchRef.current = null;
    // Results the Swoop agent opened: Escape goes back to its chat.
    if (activeCard === "search" && paiReturnRef.current) {
      paiReturnRef.current = false;
      setQuery("");
      setScope("all");
      setVariant("default");
      setActiveCard("proton");
      setCompact(false);
      return;
    }
    if (variant !== "default") {
      const target = islandCardDims({
        card: activeCard,
        variant: "default",
        stageWidth,
        compact,
        searchMatches: searchState.results.length,
        searchLabels,
      });
      armSettle(target.height);
      setVariant("default");
      return;
    }
    if (!compact) {
      const target = islandCardDims({ card: "search", stageWidth, compact: true, searchMatches: searchState.results.length });
      armSettle(target.height);
      // Expanded card -> compact search (predictable Esc chain), then hide.
      setActiveCard("search");
      setCompact(true);
      setVariant("default");
      setQuery("");
      setScope("all");
      return;
    }
    armSettle(dims.height, 0);
    requestHide();
  }, [activeCard, arranging, armSettle, compact, dims.height, requestHide, searchLabels, searchState.results.length, stageWidth, variant]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        backToCard();
        return;
      }
      if (event.ctrlKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
        event.preventDefault();
        switchRelative(event.key === "ArrowDown" ? 1 : -1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [backToCard, switchRelative]);

  useEffect(() => {
    let disposed = false;
    const unlisteners: Array<() => void> = [];
    const addListener = (unlisten: () => void) => {
      if (disposed) unlisten();
      else unlisteners.push(unlisten);
    };
    void (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        if (disposed) return;
        // Listen exactly once: re-subscribing on every render previously caused
        // duplicate island:shown handlers and duplicate island-open perf marks.
        const offShown = await listen<{ peek?: boolean; side?: string | null; edge?: Edge | null; room?: [number, number] | null; most?: [number, number] }>("island:shown", ({ payload }) => {
          openedRef.current += 1;
          setSide(payload?.side ?? null);
          setOrbEdge(payload?.edge ?? null);
          setRoom(payload?.room ?? null);
          if (payload?.most) {
            setMostWidth(payload.most[0]);
            setMostHeight(payload.most[1]);
          }
          paiReturnRef.current = false;
          if (switchTimerRef.current != null) window.clearTimeout(switchTimerRef.current);
          switchTimerRef.current = null;
          pendingSwitchRef.current = null;
          // The mouse opened it: straight to the card used last.
          const last = lastCardRef.current;
          const first = payload?.peek && cardsRef.current.includes(last) ? last : "search";
          const target = islandCardDims({ card: first, stageWidth, compact: first === "search", searchMatches: 0 });
          armSettle(target.height, 0);
          recordFrames("island-open", 450);
          if (closeTimerRef.current != null) window.clearTimeout(closeTimerRef.current);
          if (openTimerRef.current != null) window.clearTimeout(openTimerRef.current);
          if (forgetTimerRef.current != null) window.clearTimeout(forgetTimerRef.current);
          setActiveCard(first);
          setCompact(first === "search");
          setQuery("");
          setScope("all");
          setVariant("default");
          setAlertItem(null);
          setVisibility("opening");
          openTimerRef.current = window.setTimeout(
            () => setVisibility((current) => (current === "opening" ? "shown" : current)),
            OPEN_MS * paceRef.current,
          );
          // Focus now, not after the animation: keys typed right after the hotkey must land.
          inputRef.current?.focus();
          // Showing can resize the native window behind our back; resend the next size.
          lastGeometryKeyRef.current = "";
          // An action that summoned the island applies after this reset.
          const pending = pendingPaiRef.current;
          pendingPaiRef.current = null;
          if (pending) applyPaiRef.current(pending);
        });
        addListener(offShown);
        const offClip = await listen("clipboard:change", () => {
          setClipboardRevision((r) => r + 1);
        });
        addListener(offClip);
        const offDismiss = await listen("island:dismiss", () => {
          hideRef.current();
        });
        addListener(offDismiss);
        // Files dragged onto the closed island opened it: where to drop them, before the page hears of them itself.
        const offDrag = await listen<string[]>("island:drag", ({ payload }) => setDragged(dragLabel(payload.length, payload[0])));
        addListener(offDrag);
        // Park the surface in its pre-pop state whenever the window is hidden, so
        // the next summon pops in instead of flashing the previous, fully drawn frame.
        const offHidden = await listen("island:hidden", park);
        addListener(offHidden);
        // The window is prewarmed hidden. If it was summoned before these listeners
        // existed it is already on screen and must stay visible.
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        const visible = await getCurrentWindow().isVisible();
        setVisibility((current) => (visible ? (current === "hidden" ? "shown" : current) : current === "shown" ? "hidden" : current));
      } catch {
        /* browser preview: no Tauri event bridge */
      }
    })();
    return () => {
      disposed = true;
      unlisteners.forEach((unlisten) => unlisten());
    };
  }, [armSettle, park, stageWidth]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current != null) window.clearTimeout(closeTimerRef.current);
      if (openTimerRef.current != null) window.clearTimeout(openTimerRef.current);
      if (switchTimerRef.current != null) window.clearTimeout(switchTimerRef.current);
      if (forgetTimerRef.current != null) window.clearTimeout(forgetTimerRef.current);
      if (geometrySettleTimerRef.current != null) window.clearTimeout(geometrySettleTimerRef.current);
    };
  }, []);

  const openResult = useCallback(
    async (result: SearchResult) => {
      try {
        const outcome = await openWithPlugins(result.action);
        if (!outcome.ok) return;
      } catch {
        return;
      }
      requestHide();
    },
    [requestHide],
  );

  const onWheel = useCallback(
    (event: React.WheelEvent<HTMLDivElement>) => {
      // Only a two-finger left/right swipe switches cards; a vertical wheel just scrolls.
      if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
      const wheel = wheelRef.current;
      const now = performance.now();
      const delta = event.deltaX;
      const size = Math.abs(delta);

      // One swipe = one card. Touchpad inertia keeps streaming (with short pauses) after a
      // switch, fading as it goes: only a clear rise out of that fade is a new swipe.
      wheel.level += (size - wheel.level) * 0.5; // smoothed, so one odd event is not a rise
      const paused = now - wheel.at > WHEEL_GESTURE_GAP_MS;
      const settled = now - wheel.spentAt >= WHEEL_COOLDOWN_MS;
      if (paused && !settled) wheel.floor = 0; // fingers lifted: the next push counts once settled
      if (settled && (paused || (wheel.spent && size >= 24 && wheel.level > wheel.floor * 2.5))) {
        wheel.spent = false;
        wheel.accum = 0;
        wheel.level = size;
      }
      wheel.at = now;
      if (wheel.spent) {
        // Track the decay since the last peak so a re-swipe stands out from it.
        if (wheel.level > wheel.peak) {
          wheel.peak = wheel.level;
          wheel.floor = wheel.level;
        } else {
          wheel.floor = Math.min(wheel.floor, wheel.level);
        }
        return;
      }
      wheel.accum += delta;
      if (Math.abs(wheel.accum) < WHEEL_STEP) return;
      const direction = wheel.accum > 0 ? 1 : -1;
      wheel.accum = 0;
      wheel.spent = true;
      wheel.spentAt = now;
      wheel.peak = wheel.level;
      wheel.floor = wheel.level;
      switchRelative(direction);
    },
    [switchRelative],
  );

  const onSurfaceClick = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    if (activeCard !== "search") return;
    const target = event.target;
    if (target instanceof Element && target.closest("button, .island-result-row, .island-filter")) return;
    inputRef.current?.focus();
  }, [activeCard]);

  const onPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    // A drag on a slider or inside a text field edits it; it is not a swipe to another card.
    const onControl = event.target instanceof Element && event.target.closest("input, textarea, [contenteditable]") !== null;
    // The pill, a card's header and the dots are the handles that pull the island off its place.
    const on = (handles: string) => event.target instanceof Element && event.target.closest(handles) !== null;
    const pull = on(".island-grip") ? GRIP_PULL : on("header, .island-dots, .island-search-row") ? PULL : 0;
    pointerStartRef.current = onControl && !(pull && compact) ? null : { x: event.clientX, y: event.clientY, pull };
  }, [compact]);

  const onPointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const start = pointerStartRef.current;
    if (!start?.pull || event.buttons !== 1) return;
    const [dx, dy] = [Math.abs(event.clientX - start.x), Math.abs(event.clientY - start.y)];
    // Sideways is a swipe to another card, except from a side of the screen: that is the way off it.
    const atSide = event.currentTarget.closest('[data-edge="left"], [data-edge="right"]') !== null;
    if (Math.max(dx, dy) < start.pull || (start.pull === PULL && dy < dx && !atSide)) return;
    pointerStartRef.current = null;
    window.getSelection()?.removeAllRanges();
    void api.orbGrab().catch(() => undefined);
    hideRef.current();
  }, []);

  const onPointerUp = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const start = pointerStartRef.current;
      pointerStartRef.current = null;
      if (!start) return;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      // Dragging across text to select it (to copy) must not switch cards.
      if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) && !window.getSelection()?.toString()) {
        switchRelative(dx < 0 ? 1 : -1);
      }
    },
    [switchRelative],
  );

  const clipboardRows = useMemo(
    () => clipboardState.results.filter((result) => result.kind === "clipboard"),
    [clipboardState.results],
  );
  const pauseAgent = useCallback((taskId: string) => {
    void api.agentPause(taskId).catch(() => undefined);
    bootstrap.refresh();
  }, [bootstrap]);
  const resumeAgent = useCallback((taskId: string) => {
    void api.agentResume(taskId).catch(() => undefined);
    bootstrap.refresh();
  }, [bootstrap]);

  const saveOrder = (visible: string[]) => {
    const launcher = bootstrap.settings?.launcher;
    if (!launcher) return;
    const { order = [], cards: native } = launcher.island;
    const all = [...new Set([...order, ...native.map((card) => card.id as string), ...cards])];
    void api
      .updateSettings({ launcher: { ...launcher, island: { ...launcher.island, order: mergeOrder(all, visible) } } })
      .then(bootstrap.refresh, () => undefined);
  };

  // Chats with Swoop's own AI are in its card.
  const agentThreads = useMemo(() => bootstrap.agentTasks.filter((task) => !task.swoop), [bootstrap.agentTasks]);

  const renderCard = (cardId: IslandCardId) => {
    switch (cardId) {
      case "search":
        return (
          <SearchCard
            compact={compact}
            query={query}
            onQueryChange={(value) => {
              typedAtRef.current = performance.now();
              setQuery(value);
              setCompact(!value.trim());
            }}
            scope={scope}
            onScope={setScope}
            results={searchState.results}
            pending={searchState.pending}
            error={searchState.error}
            onOpen={openResult}
            onFocus={() => undefined}
            inputRef={inputRef}
            flashId={flashId}
            placeholder={compact ? edits.search?.name || "Search" : "Search files, folders, apps…"}
          />
        );
      case "clipboard":
        return (
          <MemoClipboardCard
            results={clipboardRows}
            pending={clipboardState.pending}
            error={clipboardState.error}
            tab={clipTab}
            onTab={setClipTab}
            onOpen={openResult}
          />
        );
      case "agent":
        return (
          <MemoAgentsCard
            status={bootstrap.agentStatus}
            tasks={agentThreads}
            onPause={pauseAgent}
            onResume={resumeAgent}
            onChanged={bootstrap.refresh}
          />
        );
      case "browser":
        return (
          <MemoBrowserCard
            results={browserState.results}
            pending={browserState.pending}
            error={browserState.error}
            onOpen={openResult}
          />
        );
      case "git":
        return (
          <MemoGitCard
            results={gitState.results}
            pending={gitState.pending}
            error={gitState.error}
            onOpen={openResult}
          />
        );
      case "weather":
        return <MemoWeatherCard />;
      case "notes":
        return <MemoNotesCard newNote={quickNote} />;
      case "calendar":
        return <MemoCalendarCard />;
      case "proton":
        return <MemoSwoopCard ai={bootstrap.swoopAi} tasks={bootstrap.agentTasks} draft={draft} onChanged={bootstrap.refresh} />;
      case "opensky":
        return <MemoOpenSkyCard />;
      case "airdrop":
        return <MemoAirDropCard />;
      case "media":
        return (
          <MemoMediaCard
            status={controls.status}
            pending={controls.pending}
            error={controls.error}
            refresh={controls.refresh}
          />
        );
      case "controls":
        return (
          <MemoControlsCard
            status={controls.status}
            pending={controls.pending}
            error={controls.error}
            refresh={controls.refresh}
          />
        );
      case "bell":
        return (
          <MemoTodoCard
            onOpenMain={() => requestHide()}
          />
        );
      default:
        if (cardId.startsWith("plugin:")) {
          const plugin = cardPlugins.find((p) => "plugin:" + p.manifest.id === cardId);
          // Only a card that changed starts again; the others stay as they are.
          return <MemoPluginCard key={`${cardId}:${plugin?.changed}:${JSON.stringify(plugin?.config)}`} plugin={plugin} />;
        }
        return (
          <UnsupportedCard
            title={islandCardLabel(cardId)}
            subtitle="Not wired yet"
            reason="This card has no native data adapter yet."
          />
        );
    }
  };

  // Something that fills the island instead of a card.
  const full = arranging || dragged !== null;
  const showDots = look.showDots && !alertItem && !full;
  const anchor = side ?? settings?.placement?.anchor ?? "top_center";
  const orb = side !== null || Boolean(settings?.placement?.orb);
  // Attached to the screen edge: flat there, with shoulders curving into the edge.
  const edge = side !== null ? orbEdge : anchor.startsWith("top") ? "top" : null;
  const attached = edge !== null;
  const rest = edge ? tabSize(edge) : { width: ORB, height: ORB };
  const tucked = visibility === "hidden" || visibility === "closing";
  const radius = orb && tucked ? Math.min(rest.width, rest.height) / 2 : Math.min(surfaceDims.radius * themeRound(theme), attached && compact && !full ? 32 : Infinity, surfaceDims.height / 2);
  const cornerRadius = (...sides: string[]) => (sides.some((name) => edge?.includes(name)) ? 0 : radius);
  const morph: Transition =
    reduced || visibility === "hidden"
      ? { duration: 0 }
      : orb && visibility !== "shown"
        ? // Swells out of the orb, and draws back into it.
          visibility === "opening"
          ? { type: "spring", duration: 0.34 * pace, bounce: 0.18 }
          : { duration: 0.17 * pace, ease: [0.4, 0, 0.2, 1] }
      : visibility === "closing"
        ? // Narrows back to a small notch first, then slips into the edge.
          {
            width: { duration: 0.15 * pace, ease: [0.4, 0, 0.6, 1] },
            default: compact ? { duration: 0.13 * pace, delay: 0.04 * pace, ease: [0.5, 0, 0.9, 0.6] } : { duration: 0.17 * pace, ease: [0.3, 0, 0.3, 1] },
          }
        : visibility === "opening"
          ? // Drops out of the edge as a small notch, then stretches open.
            {
              width: { type: "spring", duration: 0.36 * pace, bounce: 0.2, delay: 0.03 * pace },
              default: { type: "spring", duration: 0.32 * pace, bounce: 0.2 },
            }
          : { type: "spring", duration: 0.38 * pace, bounce: 0.16 };
  // Without a theme, solid is always black, like the hardware it imitates. Only glass follows light mode.
  const light = theme ? isLight(theme) : look.glass && resolvedTheme === "light";
  const dots = showDots ? (
    <GooeyNav
      cards={cards}
      active={activeCard}
      compact={compact}
      onSelect={(next) => switchCard(next)}
      onHold={() => setArranging(true)}
    />
  ) : null;

  return (
    <div
      className="island-host"
      data-anchor={anchor}
      data-edge={edge ?? undefined}
      style={{ "--pace": pace, width: room?.[0], minHeight: room?.[1] } as React.CSSProperties}
      onWheel={onWheel}
      onPointerLeave={letRoomGo}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) hideRef.current();
      }}
    >
      {/* The frame hugs the surface, so the skin drawn on it follows every step of the morph. */}
      <div className="island-notch" style={{ "--island-r": radius + "px" } as React.CSSProperties}>
      {attached && visibility !== "hidden" ? (
        <span
          aria-hidden="true"
          className={"island-skin" + (look.glass ? " island-skin--glass" : "") + (light ? " island-skin--light" : "")}
          style={{ "--glass": look.liquidGlassLevel / 100, "--s": SHOULDER + "px", clipPath: silhouetteCss(edge) } as React.CSSProperties}
        />
      ) : null}
      {/* Size and radius spring directly (not a layout/FLIP scale), so content never stretches mid-morph.
          Summoning and dismissing are the same morph, from and to nothing at the screen edge. */}
      <motion.div
        ref={surfaceRef}
        style={
          {
            "--glass": look.liquidGlassLevel / 100,
            "--island-w": surfaceDims.width + "px",
            "--island-h": surfaceDims.height + "px",
          } as React.CSSProperties
        }
        initial={false}
        animate={{
          width: !tucked ? surfaceDims.width : orb ? rest.width : Math.min(TUCKED_WIDTH, surfaceDims.width),
          height: !tucked ? surfaceDims.height : orb ? rest.height : 0,
          borderTopLeftRadius: cornerRadius("top", "left"),
          borderTopRightRadius: cornerRadius("top", "right"),
          borderBottomLeftRadius: cornerRadius("bottom", "left"),
          borderBottomRightRadius: cornerRadius("bottom", "right"),
        }}
        transition={morph}
        className={[
          "island-surface",
          compact && !full ? "island-surface--compact" : "island-surface--expanded",
          look.glass ? "island-surface--glass" : "",
          alertItem && !dragged ? "island-surface--mini" : "",
          light ? "island-surface--light" : "",
          visibility === "opening" ? "island-surface--opening" : "",
          visibility === "closing" ? "island-surface--closing" : "",
          visibility === "hidden" ? "island-surface--hidden" : "",
          orb ? "island-surface--orb" : "",
          stageWidth <= 380
            ? "island-surface--narrow"
            : stageWidth <= 520
              ? "island-surface--mid"
              : "",
        ]
          .filter(Boolean)
          .join(" ")}
        role="region"
        aria-label="Swoop island"
        tabIndex={-1}
        onPointerEnter={letRoomGo}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onClick={onSurfaceClick}
      >
        {side && ball ? (
          <span className="island-orb" aria-hidden="true" style={{ "--orb-w": rest.width + "px", "--orb-h": rest.height + "px" } as React.CSSProperties}>
            {edge ? <svg width={rest.width} height={rest.height} fill="none" stroke="var(--fg)" strokeOpacity={0.7} strokeWidth={3} strokeLinecap="round"><path d={barLine(edge)} /></svg> : <img src={ball} width={ORB} height={ORB} alt="" />}
          </span>
        ) : null}
        <div className={"island-inner" + (compact && !full ? " island-inner--compact" : " island-scrollable")}>
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div
              key={dragged ? "drop" : alertItem ? "alert" : arranging ? "arrange" : activeCard}
              className="island-card-slot"
              data-card={dragged ? "drop" : alertItem ? "alert" : arranging ? "arrange" : activeCard}
              style={{ display: "flex" }}
              aria-hidden={false}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0, transition: { duration: reduced ? 0 : CARD_IN_S * pace } }}
              exit={{ opacity: 0, y: -6, transition: { duration: reduced || visibility === "hidden" ? 0 : CARD_OUT_S * pace } }}
            >
              {dragged ? (
                <DropHere what={dragged} />
              ) : alertItem?.kind === "update" ? (
                <UpdateAlert update={alertItem.update} onClose={() => {
                  setAlertItem(null);
                  hideRef.current();
                }} />
              ) : alertItem?.kind === "made" ? (
                <MadeAlert plugin={alertItem.plugin} update={alertItem.update} onClose={() => {
                  setAlertItem(null);
                  hideRef.current();
                }} />
              ) : alertItem ? (
                <ReminderAlert item={alertItem.item} onClose={() => {
                  setAlertItem(null);
                  hideRef.current();
                }} />
              ) : arranging ? (
                <ArrangeCards
                  cards={cards}
                  plugins={cardPlugins}
                  onOrder={saveOrder}
                  onOpen={(card) => {
                    setArranging(false);
                    switchCard(card);
                  }}
                  onDone={() => setArranging(false)}
                />
              ) : (
                <CardEditContext.Provider value={edits[activeCard] ?? NO_EDIT}>{renderCard(activeCard)}</CardEditContext.Provider>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
        {!tucked ? <span className="island-grip" data-grip={edge ?? "top"} title="Drag to move" /> : null}
        {dots}
        {showDots && !compact && cards.length > 1 ? (
          <button type="button" className="island-arrange" aria-label="Arrange cards" title="Arrange cards" onClick={() => setArranging(true)}>
            <LayoutGrid size={15} aria-hidden="true" />
          </button>
        ) : null}
      </motion.div>
      </div>
    </div>
  );
}
