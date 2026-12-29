// Themes: the look of the island, the cards and the app window. A theme is a few choices
// (src-tauri/src/themes.rs stores and checks them); every other colour is worked out here, and
// moved until it can be read. So a person or an AI can pick any colours they like.

import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { api } from "../bridge/api";
import { onPai } from "../app/paiActions";
import type { Theme, Themes } from "../bridge/types";
import { CARD_ACCENT, CARD_FONTS, makeImportant } from "./cardEdits";

type Rgb = [number, number, number];

const rgb = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as Rgb;
const hex = (color: Rgb) => "#" + color.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("");
/** `share` of `a` over `b`. */
const mix = (a: string, b: string, share: number) => {
  const [x, y] = [rgb(a), rgb(b)];
  return hex(x.map((c, at) => c * share + y[at] * (1 - share)) as Rgb);
};
const clear = (color: string, share: number) => `rgba(${rgb(color).join(", ")}, ${share})`;

function luminance(color: string): number {
  const [r, g, b] = rgb(color).map((c) => c / 255).map((c) => (c <= 0.04 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

/** `color`, moved towards white or black until it stands out from every background. */
export function readable(color: string, backgrounds: string[], needed: number): string {
  const worst = (candidate: string) => Math.min(...backgrounds.map((background) => contrast(candidate, background)));
  if (worst(color) >= needed) return color;
  const end = worst("#ffffff") >= worst("#000000") ? "#ffffff" : "#000000";
  for (let share = 0.9; share > 0; share -= 0.1) {
    const next = mix(color, end, share);
    if (worst(next) >= needed) return next;
  }
  return end;
}

/** Backgrounds from dark and light at once leave no text colour that works: they move to the first one's side. */
function calm(background: string[]): string[] {
  const light = contrast(background[0], "#000000") > contrast(background[0], "#ffffff");
  const text = light ? "#000000" : "#ffffff";
  return background.map((color) => {
    let next = color;
    for (let step = 0; step < 10 && contrast(next, text) < 6; step += 1) next = mix(next, light ? "#ffffff" : "#000000", 0.85);
    return next;
  });
}

export const isLight = (theme: Theme) => contrast(theme.background[0], "#000000") > contrast(theme.background[0], "#ffffff");

const PATTERNS: Record<string, (ink: string, accent: string) => string[]> = {
  stars: (ink) =>
    [[12, 22, 1.2], [31, 64, 0.8], [47, 14, 0.9], [58, 78, 1.3], [69, 34, 0.8], [83, 58, 1.1], [92, 18, 0.9], [22, 88, 0.9], [76, 90, 0.8], [6, 52, 0.8]].map(
      ([x, y, size]) => `radial-gradient(circle at ${x}% ${y}%, ${clear(ink, 0.75)} ${size}px, transparent ${size + 0.6}px)`,
    ),
  glow: (_, accent) => [`radial-gradient(90% 70% at 85% 0%, ${clear(accent, 0.24)}, transparent 70%)`, `radial-gradient(70% 60% at 0% 100%, ${clear(accent, 0.14)}, transparent 70%)`],
  grid: (ink) => [`linear-gradient(${clear(ink, 0.07)} 1px, transparent 1px) 0 0 / 22px 22px`, `linear-gradient(90deg, ${clear(ink, 0.07)} 1px, transparent 1px) 0 0 / 22px 22px`],
  lines: (ink) => [`repeating-linear-gradient(${clear(ink, 0.05)} 0 1px, transparent 1px 4px)`],
  dots: (ink) => [`radial-gradient(${clear(ink, 0.12)} 1px, transparent 1.4px) 0 0 / 14px 14px`],
  grain: (ink) => [
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.8' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 ${rgb(ink).map((c) => (c / 255).toFixed(2)).join(" 0 0 0 0 ")} 0 0 0 0.09 0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`,
  ],
};

/** The theme's surface as one CSS `background`; `solid` below 1 lets the desktop through. */
export function themeSurface(theme: Theme, solid = "1"): string {
  const colors = calm(theme.background);
  const see = (color: string) => (solid === "1" ? color : `rgba(${rgb(color).join(", ")}, ${solid})`);
  const base = colors.length === 1 ? `linear-gradient(${see(colors[0])}, ${see(colors[0])})` : `linear-gradient(125deg, ${colors.map(see).join(", ")})`;
  return [...(theme.pattern ? PATTERNS[theme.pattern](theme.text, theme.accent) : []), base].join(", ");
}

/** Every colour the interface needs, from the theme's few. */
export function themeColors(theme: Theme) {
  const backgrounds = calm(theme.background);
  const light = isLight(theme);
  const text = readable(theme.text, backgrounds, 7);
  // Rows sit a little above the background; text has to work on both.
  const raised = backgrounds.map((color) => mix(text, color, light ? 0.06 : 0.1));
  const all = [...backgrounds, ...raised];
  const soft = (share: number, needed: number) => readable(mix(text, backgrounds[0], share), all, needed);
  const accent = readable(theme.accent, all, 4.5);
  return {
    light,
    backgrounds,
    raised: raised[0],
    text,
    text2: soft(0.78, 5.5),
    text3: soft(0.6, 4.5),
    accent,
    onAccent: contrast(accent, "#ffffff") >= 4.5 ? "#ffffff" : "#0b0b0d",
    cardAccent: (color: string) => readable(color, all, 4.5),
  };
}

/** The island's own corners, those inside it, and the plugin kit's --round. */
const CORNERS = { "": { island: 1, inner: "", round: "" }, soft: { island: 0.55, inner: "10px", round: "0.55" }, square: { island: 0.14, inner: "3px", round: "0.15" } };

/** How round the island itself is: 1 as designed. */
export const themeRound = (theme: Theme | null) => CORNERS[theme?.corners ?? ""].island;

/** The theme as a stylesheet for the island and for the app's own windows. */
export function themeCss(theme: Theme): string {
  const c = themeColors(theme);
  const font = theme.font ? CARD_FONTS[theme.font] : "";
  const { inner, round } = CORNERS[theme.corners ?? ""];
  const tint = (share: number) => clear(c.text, share);
  const page = mix(c.backgrounds[0], c.light ? "#000000" : "#ffffff", c.light ? 0.96 : 0.97);
  const panel = c.light ? mix("#ffffff", c.backgrounds[0], 0.7) : mix(c.text, c.backgrounds[0], 0.06);
  const on = (accent: string) => (contrast(accent, "#ffffff") >= 4.5 ? "#ffffff" : "#0b0b0d");
  const cards = Object.entries(CARD_ACCENT)
    .map(([card, own]) => [card, theme.cardColors ? c.cardAccent(own) : c.accent])
    .map(([card, accent]) => `.island-notch .island-surface .island-card-slot[data-card="${card}"] { --ps-hi: ${accent}; --ps-on-hi: ${on(accent)}; }`)
    .join("\n");
  return `
.island-host .island-notch .island-skin { background: ${themeSurface(theme)}; }
.island-host .island-notch .island-skin.island-skin--glass { background: linear-gradient(160deg, rgba(255, 255, 255, 0.14), transparent 42%, rgba(255, 255, 255, 0.05)), ${themeSurface(theme, "calc(0.12 + var(--glass, 0.6) * 0.84)")}; }
.island-host .island-notch .island-surface {
  --island-panel: transparent; --island-footer: transparent;
  --island-text: ${c.text}; --island-border: ${tint(0.16)}; --island-focus: ${c.accent};
  --island-dot-idle: ${mix(c.text, c.backgrounds[0], 0.42)}; --island-dot-active: ${theme.cardColors ? c.text : c.accent};
  --ps-surface: ${c.backgrounds[0]}; --ps-raised: ${tint(c.light ? 0.06 : 0.1)}; --ps-hover: ${tint(c.light ? 0.1 : 0.15)}; --ps-active: ${tint(c.light ? 0.15 : 0.21)}; --ps-line: ${tint(0.18)};
  --ps-fg: ${c.text}; --ps-fg-2: ${c.text2}; --ps-fg-3: ${c.text3};
  --ps-hi: ${c.accent}; --ps-on-hi: ${c.onAccent}; --ps-toggle: ${c.accent}; --ps-on-toggle: ${c.onAccent};
  --ps-ok: ${c.cardAccent(c.light ? "#17733a" : "#30d158")}; --ps-warn: ${c.cardAccent(c.light ? "#8f5600" : "#ffb340")}; --ps-danger: ${c.cardAccent(c.light ? "#c0271d" : "#ff6b61")};
  --foreground: ${c.text}; --card: ${c.raised}; --popover: ${c.raised}; --card-foreground: ${c.text}; --popover-foreground: ${c.text};
  --primary: ${c.accent}; --primary-foreground: ${c.onAccent}; --accent: ${tint(0.16)}; --accent-foreground: ${c.text}; --muted-foreground: ${c.text2};
  --border: ${tint(0.18)}; --input: ${tint(0.18)}; --ring: ${c.accent}; --background: ${c.backgrounds[0]};
  ${font ? `font-family: ${font}; --card-font: ${font};` : ""}
  ${inner ? `--card-round: ${round}; --card-pill: ${inner};` : ""}
}
.island-host:not([data-anchor^="top"]) .island-notch .island-surface { background: ${themeSurface(theme)}; }
.island-host:not([data-anchor^="top"]) .island-notch .island-surface--glass { background: ${themeSurface(theme, "calc(0.12 + var(--glass, 0.6) * 0.84)")}; }
${theme.glow ? `.island-host .island-notch.island-notch { box-shadow: 0 8px 26px ${clear(theme.glow, 0.5)}; }` : ""}
${cards}
${inner ? `@layer theme { .island-surface [class*="rounded"]:not(.size-1\\.5, .size-2) { border-radius: ${inner} } }` : ""}
${theme.css ? `@layer theme { @scope (.island-notch) {\n${theme.css}\n} }` : ""}
html[data-theme][data-theme]:not([data-window="island"]) {
  --app-notch: ${c.light ? mix(c.accent, "#000000", 0.35) : mix(c.backgrounds[0], "#000000", 0.6)};
  color-scheme: ${c.light ? "light" : "dark"};
  ${font ? `--ps-font-ui: ${font}; --font-ui: ${font};` : ""}
  --ps-ground: ${page}; --ps-surface: ${panel}; --ps-surface-raised: ${c.light ? "#ffffff" : mix(c.text, c.backgrounds[0], 0.1)}; --ps-surface-soft: ${mix(c.text, page, 0.05)}; --ps-sidebar: ${page};
  --ps-line: ${mix(c.text, page, 0.14)}; --ps-line-soft: ${mix(c.text, page, 0.09)}; --ps-line-strong: ${mix(c.text, page, 0.24)}; --ps-control-border: ${mix(c.text, page, 0.5)};
  --ps-ink: ${c.text}; --ps-ink-2: ${c.text2}; --ps-ink-3: ${c.text3};
  --ps-accent: ${c.accent}; --ps-accent-strong: ${c.accent}; --ps-accent-soft: ${mix(c.accent, page, 0.16)}; --ps-accent-border: ${mix(c.accent, page, 0.45)}; --ps-selected-bar: ${c.accent}; --ps-focus: ${c.accent};
  --ps-nav-active-bg: ${mix(c.accent, page, 0.18)}; --ps-nav-active-ink: ${c.text};
  --ps-primary-bg: ${c.accent}; --ps-primary-ink: ${c.onAccent}; --ps-primary-hover: ${mix(c.accent, c.text, 0.85)};
  --ps-kbd-bg: ${mix(c.text, page, 0.06)}; --ps-kbd-border: ${mix(c.text, page, 0.2)}; --ps-kbd-ink: ${c.text2};
  --ps-progress-track: ${mix(c.text, page, 0.14)}; --ps-progress-fill: ${c.accent}; --ps-scrollbar-thumb: ${mix(c.text, page, 0.25)};
}`;
}

/** The theme that is on, kept so a window's first frame already has it. */
const CACHE = "swoop.theme";

export function cachedTheme(): Theme | null {
  try {
    const theme = JSON.parse(localStorage.getItem(CACHE) ?? "null") as Theme | null;
    return theme?.background?.length ? theme : null;
  } catch {
    return null;
  }
}

/** Puts a theme's styles in this window; null takes them out. */
export function applyTheme(theme: Theme | null) {
  document.getElementById("swoop-theme")?.remove();
  if (theme) addStyles(theme);
  // Plugin cards pass the island's colours into their frames.
  window.dispatchEvent(new Event(LOOK_EVENT));
}

export const LOOK_EVENT = "swoop:look";

function addStyles(theme: Theme) {
  const element = document.createElement("style");
  element.id = "swoop-theme";
  element.textContent = themeCss(theme);
  document.head.append(element);
  // Like the card edits (cardEdits.ts): in the layer they are in, important wins over Tailwind.
  for (const rule of Array.from(element.sheet?.cssRules ?? [])) if (rule instanceof CSSLayerBlockRule) makeImportant(rule.cssRules);
}

export const EMPTY_THEMES: Themes = { current: "", list: [] };
export const currentTheme = (themes: Themes) => themes.list.find((theme) => theme.id === themes.current) ?? null;

/** All themes, kept up to date with changes from any window, an AI or the command line. */
export function useThemes(on = true): Themes {
  return useSyncExternalStore(on ? readThemes : readNothing, () => (on ? loaded : EMPTY_THEMES));
}

// One copy for the whole window: everything in it changes at the same moment.
let loaded = EMPTY_THEMES;
const readers = new Set<() => void>();
let stopReading = () => undefined as void;
const readNothing = () => () => undefined;

function readThemes(reader: () => void) {
  readers.add(reader);
  if (readers.size === 1) {
    const load = () => void api.themes().then(putThemes, () => undefined);
    load();
    const offs = [onPai<Themes>("theme:changed", putThemes), onPai("plugins:changed", load)];
    stopReading = () => offs.forEach((off) => off());
  }
  return () => {
    readers.delete(reader);
    if (readers.size === 0) stopReading();
  };
}

function putThemes(next: Themes) {
  if (JSON.stringify(next) === JSON.stringify(loaded)) return;
  const root = document.documentElement;
  const fades = loaded !== EMPTY_THEMES && root.dataset.window === "main" && root.dataset.motion !== "reduced" && document.visibilityState === "visible";
  const put = () => {
    loaded = next;
    flushSync(() => readers.forEach((reader) => reader()));
  };
  if (!fades || !("startViewTransition" in document)) return put();
  // The old picture of the window fades into the new one. On their own, its parts would each
  // change at their own speed.
  root.dataset.switching = "";
  void document.startViewTransition(put).finished.finally(() => delete root.dataset.switching);
}

/** The theme that is on, applied to this window. The island applies its own, so App leaves it out there. */
export function useTheme(on = true): Theme | null {
  const [cached] = useState(cachedTheme);
  const themes = useThemes(on);
  const text = JSON.stringify(themes === EMPTY_THEMES ? cached : currentTheme(themes));
  // The same theme again must not redraw anything.
  const theme = useMemo(() => JSON.parse(text) as Theme | null, [text]);
  useEffect(() => {
    if (themes !== EMPTY_THEMES) localStorage.setItem(CACHE, text);
  }, [themes, text]);
  // Before the first paint, so nothing flashes in the usual colours.
  useLayoutEffect(() => {
    if (on) applyTheme(theme);
  }, [theme, on]);
  return theme;
}
