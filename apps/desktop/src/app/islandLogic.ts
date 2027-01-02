// Pure Dynamic Island settings logic shared by the placement/card editors and
// tests. Production values are the typed IPC shape: DIP offsets, stable card
// ids/order, nine centre-named anchors. The editor-only percentage mapping is
// derived here and never persisted.

import type {
  PluginInfo,
  IslandAnchor,
  IslandCardConfig,
  IslandCardId,
  IslandSettings,
  MonitorInfo,
  PluginManifest,
} from "../bridge/types";

export const V9_CARD_ORDER: IslandCardId[] = [
  "search",
  "media",
  "clipboard",
  "agent",
  "controls",
  "browser",
  "git",
  "bell",
  "weather",
  "notes",
  "calendar",
  "proton",
  "opensky",
  "airdrop",
];

export interface AnchorMeta {
  id: IslandAnchor;
  label: string;
  x: number;
  y: number;
}

export const ANCHORS: AnchorMeta[] = [
  { id: "top_left", label: "Top left", x: 12, y: 12 },
  { id: "top_center", label: "Top centre", x: 50, y: 12 },
  { id: "top_right", label: "Top right", x: 88, y: 12 },
  { id: "center_left", label: "Middle left", x: 12, y: 48 },
  { id: "center", label: "Middle centre", x: 50, y: 48 },
  { id: "center_right", label: "Middle right", x: 88, y: 48 },
  { id: "bottom_left", label: "Bottom left", x: 12, y: 83 },
  { id: "bottom_center", label: "Bottom centre", x: 50, y: 83 },
  { id: "bottom_right", label: "Bottom right", x: 88, y: 83 },
];

export function anchorMeta(anchor: IslandAnchor): AnchorMeta {
  return ANCHORS.find((entry) => entry.id === anchor) ?? ANCHORS[1];
}

/** Editor drag bounds; anchor presets keep their own 12/88 percentages. */
export const DRAG_X_MIN = 15;
export const DRAG_X_MAX = 85;
export const DRAG_Y_MIN = 10;
export const DRAG_Y_MAX = 87;

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function clampOffset(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(clampNumber(value, -500, 500));
}

/** Editor-only: DIP offset -> preview percentage, anchored on the monitor. */
export function percentFromOffsets(
  anchor: IslandAnchor,
  offsetX: number,
  offsetY: number,
  monitor: Pick<MonitorInfo, "workWidth" | "workHeight">,
): { x: number; y: number } {
  const meta = anchorMeta(anchor);
  const width = Math.max(1, monitor.workWidth);
  const height = Math.max(1, monitor.workHeight);
  return {
    x: clampNumber(meta.x + (offsetX / width) * 100, 0, 100),
    y: clampNumber(meta.y + (offsetY / height) * 100, 0, 100),
  };
}

/** Editor-only: dragged percentage -> DIP offset relative to the anchor. */
export function offsetsFromPercent(
  anchor: IslandAnchor,
  xPercent: number,
  yPercent: number,
  monitor: Pick<MonitorInfo, "workWidth" | "workHeight">,
): { offsetX: number; offsetY: number } {
  const meta = anchorMeta(anchor);
  const clampedX = clampNumber(xPercent, DRAG_X_MIN, DRAG_X_MAX);
  const clampedY = clampNumber(yPercent, DRAG_Y_MIN, DRAG_Y_MAX);
  return {
    offsetX: clampOffset(Math.round(((clampedX - meta.x) / 100) * Math.max(1, monitor.workWidth))),
    offsetY: clampOffset(Math.round(((clampedY - meta.y) / 100) * Math.max(1, monitor.workHeight))),
  };
}

export function normalizeCards(raw: readonly IslandCardConfig[] | null | undefined): IslandCardConfig[] {
  const seen = new Set<IslandCardId>();
  const cards: IslandCardConfig[] = [];
  for (const entry of raw ?? []) {
    if (!entry || !V9_CARD_ORDER.includes(entry.id) || seen.has(entry.id)) continue;
    seen.add(entry.id);
    cards.push({ id: entry.id, enabled: entry.id === "search" ? true : Boolean(entry.enabled) });
  }
  for (const id of V9_CARD_ORDER) {
    if (!seen.has(id)) cards.push({ id, enabled: id === "search" });
  }
  return cards;
}

export function normalizeIslandSettings(island: IslandSettings): IslandSettings {
  const cards = normalizeCards(island.cards);
  const enabled = new Set(cards.filter((card) => card.enabled).map((card) => card.id));
  const defaultCard = enabled.has(island.defaultCard) ? island.defaultCard : "search";
  return {
    ...island,
    cards,
    defaultCard: enabled.has(defaultCard) ? defaultCard : "search",
    placement: {
      ...island.placement,
      offsetX: clampOffset(island.placement.offsetX),
      offsetY: clampOffset(island.placement.offsetY),
    },
  };
}

export function moveCard<T>(cards: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || from >= cards.length || to < 0 || to >= cards.length) return cards;
  const next = [...cards];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

export function setCardEnabled(
  cards: IslandCardConfig[],
  id: IslandCardId,
  enabled: boolean,
): IslandCardConfig[] {
  if (id === "search") return cards.map((card) => (card.id === "search" ? { ...card, enabled: true } : card));
  return cards.map((card) => (card.id === id ? { ...card, enabled } : card));
}

/** The island card a plugin is, or null for one that only adds to Search. */
export function cardOf(manifest: PluginManifest): IslandCardId | null {
  return manifest.nativeCard ?? (manifest.card ? `plugin:${manifest.id}` : null);
}

const NATIVE_PLUGIN: Record<string, IslandCardId> = { agents: "agent", "quick-settings": "controls", reminders: "bell", swoop: "proton" };

/** The id of the plugin a built-in card belongs to. */
export function pluginOf(card: IslandCardId): string {
  return Object.keys(NATIVE_PLUGIN).find((id) => NATIVE_PLUGIN[id] === card) ?? card;
}

/** The built-in card a plugin stands in for (its manifest names the card or that card's plugin). */
export function replacedCard(manifest: PluginManifest): IslandCardId | null {
  if (!manifest.replaces) return null;
  const card = NATIVE_PLUGIN[manifest.replaces] ?? manifest.replaces;
  return V9_CARD_ORDER.includes(card) ? card : `plugin:${card}`;
}

/** The plugin shown under a name: a built-in card's rebuilt version while that is the one used, and the other way round. */
export function pluginNamed(plugins: readonly PluginInfo[], name: string): PluginInfo | undefined {
  const known = plugins.find(({ manifest }) => manifest.id === name || manifest.nativeCard === name);
  if (known && !known.hidden) return known;
  const own = pluginOf((known?.manifest.replaces ?? name) as IslandCardId);
  return plugins.find(({ manifest, hidden }) => !hidden && (manifest.id === own || (manifest.replaces && pluginOf(manifest.replaces as IslandCardId) === own)));
}

/** Where a plugin's card sorts: a stand-in sits in its original's place until it is moved. */
export function placeOf(manifest: PluginManifest, order: readonly string[] = []): string | null {
  const card = cardOf(manifest);
  return card && order.includes(card) ? card : (replacedCard(manifest) ?? card);
}

/** Items in the saved card order; ones it doesn't list keep their place after it. */
export function sortByOrder<T>(items: readonly T[], cardId: (item: T) => string | null, order: readonly string[] = []): T[] {
  const at = (item: T) => {
    const index = order.indexOf(cardId(item) ?? "");
    return index < 0 ? order.length : index;
  };
  return [...items].sort((a, b) => at(a) - at(b));
}

/** The whole order after the visible cards were rearranged: hidden ones keep their places. */
export function mergeOrder(all: readonly string[], visible: readonly string[]): string[] {
  const next = visible.values();
  return all.map((id) => (visible.includes(id) ? next.next().value! : id));
}

export function enabledCards(cards: IslandCardConfig[]): IslandCardConfig[] {
  return cards.filter((card) => card.enabled);
}

export function chooseMonitor(
  monitors: MonitorInfo[],
  preferredId: string | null,
): { monitor: MonitorInfo | null; lost: boolean } {
  if (monitors.length === 0) return { monitor: null, lost: false };
  const preferred = preferredId ? monitors.find((monitor) => monitor.id === preferredId) : undefined;
  if (preferred) return { monitor: preferred, lost: false };
  const primary = monitors.find((monitor) => monitor.primary) ?? monitors[0];
  return { monitor: primary, lost: Boolean(preferredId) };
}

export function monitorAspect(monitor: MonitorInfo | null): number {
  if (!monitor || monitor.width <= 0 || monitor.height <= 0) return 1.85;
  return monitor.width / monitor.height;
}

export function dpiLabel(monitor: MonitorInfo | null): string {
  if (!monitor) return "100%";
  return Math.round(monitor.scaleFactor * 100) + "% · " + monitor.width + " × " + monitor.height;
}