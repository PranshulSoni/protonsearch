// Changes to Swoop's own island cards, made on the plugin's page, by the Swoop agent or by
// another agent through MCP. The shell stores and checks them (src-tauri/src/plugins.rs).

import { createContext, useEffect, useState } from "react";
import { api } from "../bridge/api";
import { onPai } from "../app/paiActions";
import type { CardEdit } from "../bridge/types";

/** Parts of each card (its data-part names) that can be hidden, as the plugin's page names them. */
export const CARD_PARTS: Record<string, Record<string, string>> = {
  media: { artwork: "Artwork", album: "Album", progress: "Progress bar", controls: "Playback buttons", volume: "Volume", output: "Audio output" },
  weather: { hours: "Next hours", details: "Feels like, humidity, wind" },
  controls: { connections: "Wi-Fi and Bluetooth", sliders: "Brightness and volume", toggles: "Switches", actions: "Actions", output: "Audio output" },
  calendar: { month: "Month", plan: "Day's plan" },
  bell: { add: "New reminder", filters: "Filters", list: "Reminders" },
  notes: { list: "Notes" },
  clipboard: { filters: "Filters", list: "Copies" },
  browser: { search: "Search box", filters: "Filters", list: "Pages" },
  git: { filters: "Project and branch", list: "Commits" },
  agent: { add: "Message box", working: "Working", recent: "Recent" },
  proton: { greeting: "Greeting", suggestions: "Suggestions" },
};

/** The accents in island-tw.css (dark), where a card has its own. */
export const CARD_ACCENT: Record<string, string> = {
  media: "#ff6b7f", agent: "#ffb340", git: "#ff8266", notes: "#ffd426", calendar: "#ff6961", proton: "#64d2ff",
};

/** Near-black or white, whichever reads better on `accent`. */
function textOn(accent: string): string {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(accent.slice(at, at + 2), 16) / 255).map((c) => (c <= 0.04 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.2 ? "#0b0b0d" : "#ffffff";
}

/** The fonts a card can use; all come with Windows. */
export const CARD_FONTS: Record<string, string> = {
  serif: 'Georgia, "Times New Roman", serif',
  mono: '"Cascadia Code", Consolas, monospace',
  narrow: '"Bahnschrift SemiCondensed", Bahnschrift, "Arial Narrow", sans-serif',
  hand: '"Segoe Print", "Ink Free", cursive',
};

const CARD_SIZES: Record<string, number> = { small: 0.9, large: 1.1, larger: 1.2 };
/** How much bigger the island gets for a card, so a large one still fits. */
export const cardGrowth = (edit?: CardEdit) => Math.max(1, CARD_SIZES[edit?.size ?? ""] ?? 1);

/** The hidden parts and extra styles, which for a plugin apply inside its frame. */
export function cardInnerCss(edit: CardEdit): string {
  return [...(edit.hide ?? []).map((part) => `[data-part="${part}"] { display: none }`), edit.css ?? ""].join("\n");
}

/** One card's edit as a stylesheet that only reaches inside that card. */
export function cardEditCss(card: string, edit: CardEdit): string {
  const slot = `.island-card-slot[data-card="${card}"]`;
  const rules: string[] = [];
  if (edit.accent) {
    const on = textOn(edit.accent);
    rules.push(`:scope { --ps-hi: ${edit.accent}; --ps-on-hi: ${on}; --ps-toggle: ${edit.accent}; --ps-on-toggle: ${on} }`);
    // Neutral as designed, in the card's colour once the user picks one.
    rules.push(`[data-accent="fill"] { background: ${edit.accent}; color: ${on} }`, `[data-over] { color: ${on} }`, `[data-accent="text"], .ps-liquid-btn { color: ${edit.accent} }`);
  }
  if (edit.background) rules.push(`:scope { background: linear-gradient(color-mix(in oklab, ${edit.background} 42%, transparent), transparent 85%) }`);
  if (edit.font) rules.push(`:scope { font-family: ${CARD_FONTS[edit.font]} }`);
  if (edit.size) rules.push(`:scope > * { zoom: ${CARD_SIZES[edit.size]} }`);
  if (edit.corners) rules.push(`[class*="rounded"] { border-radius: 7px }`);
  // A plugin's own content is in its frame, which gets the rest from PluginCard.
  if (!card.startsWith("plugin:")) rules.push(cardInnerCss(edit));
  return `@scope (${slot}) {\n${rules.join("\n")}\n}`;
}

/**
 * Tailwind's utilities are layered and !important, and among important rules the first layer
 * wins: so the edits are important too, in the layer Tailwind declares first.
 */
export function makeImportant(rules: CSSRuleList) {
  for (const rule of Array.from(rules)) {
    const { style, cssRules } = rule as CSSStyleRule;
    if (style) for (const name of Array.from(style)) style.setProperty(name, style.getPropertyValue(name), "important");
    if (cssRules) makeImportant(cssRules);
  }
}

export function useCardEdits(): Record<string, CardEdit> {
  const [edits, setEdits] = useState<Record<string, CardEdit>>({});
  useEffect(() => {
    const load = () => void api.cardEdits().then((next) => setEdits(next ?? {}), () => undefined);
    load();
    return onPai("plugins:changed", load);
  }, []);
  return edits;
}

/** Applies the edits in the island window. */
export function useCardEditStyles(edits: Record<string, CardEdit>) {
  useEffect(() => {
    const element = document.createElement("style");
    element.textContent = `@layer theme {\n${Object.entries(edits).map(([card, edit]) => cardEditCss(card, edit)).join("\n")}\n}`;
    document.head.append(element);
    if (element.sheet) makeImportant(element.sheet.cssRules);
    return () => element.remove();
  }, [edits]);
}

/** The edit of the card being shown, for its header. */
export const CardEditContext = createContext<CardEdit>({});
