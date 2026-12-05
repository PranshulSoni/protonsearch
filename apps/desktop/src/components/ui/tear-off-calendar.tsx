"use client";

import * as React from "react";
import { Check as LCheck, ChevronLeft, ChevronRight, ChevronsDown, Pin as LPin, Plus as LPlus, Trash2, X as LX, type LucideIcon } from "lucide-react";

// ProtonSearch: the original imports these from "@phosphor-icons/react". They map to the
// lucide icons the app already ships; phosphor's `weight` is ignored and icons size to 1em.
type IconProps = { weight?: string; style?: React.CSSProperties; className?: string };
const icon = (Lucide: LucideIcon) =>
  function PhosphorLike({ weight: _weight, style, ...rest }: IconProps) {
    return <Lucide size={(style?.fontSize as number | undefined) ?? "1em"} style={style} {...rest} />;
  };
const CaretDoubleDown = icon(ChevronsDown);
const CaretLeft = icon(ChevronLeft);
const CaretRight = icon(ChevronRight);
const Check = icon(LCheck);
const Plus = icon(LPlus);
const PushPin = icon(LPin);
const Trash = icon(Trash2);
const X = icon(LX);

function cn(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ");
}

/* ------------------------------------------ types ------------------------------------------ */

export type NoteColor = "yellow" | "pink" | "mint" | "sky";

export interface CalendarNote {
  text: string;
  color?: NoteColor;
}

/** Notes by day, keyed "YYYY-MM-DD" */
export type CalendarNotes = Record<string, CalendarNote>;

export interface TearOffCalendarProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Month on the first sheet of the pad; defaults to the current month */
  defaultMonth?: Date;
  /** Overrides "today" (handy for demos and tests) */
  today?: Date;
  /** Controlled notes */
  notes?: CalendarNotes;
  defaultNotes?: CalendarNotes;
  onNotesChange?: (notes: CalendarNotes) => void;
  /** Fires with the first day of the month that is now on top */
  onMonthChange?: (month: Date) => void;
  /** Fires with the month that was just torn off */
  onTear?: (month: Date) => void;
  /** Side panel, binding strip, today marker and pin */
  accent?: string;
  /** Any BCP 47 locale; month and weekday names come from Intl */
  locale?: string;
  /** 0 = Sunday, 1 = Monday */
  weekStartsOn?: 0 | 1;
  fontFamily?: string;
  /** Font of the handwritten notes */
  noteFontFamily?: string;
  /** Loads "Caveat" from Google Fonts for the notes; turn off if you ship your own font */
  loadNoteFont?: boolean;
}

/* ----------------------------------------- constants --------------------------------------- */

export const NOTE_COLORS: Record<NoteColor, [string, string]> = {
  yellow: ["#fff48f", "#ffd83d"],
  pink: ["#ffd3e4", "#ff9dc3"],
  mint: ["#cff8dc", "#8ee5b0"],
  sky: ["#d3eaff", "#9bcdff"],
};
const COLOR_NAMES = Object.keys(NOTE_COLORS) as NoteColor[];

const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Helvetica Neue", "Inter", system-ui, sans-serif';
const NOTE_FONT = '"Caveat", "Bradley Hand", "Segoe Print", "Marker Felt", "Comic Sans MS", cursive';
const NOTE_FONT_URL = "https://fonts.googleapis.com/css2?family=Caveat:wght@500;600;700&display=swap";

const STRIP = 30; // height of the binding strip
const TEAR_Y = STRIP + 6; // the perforation: the paper rips along this line
const STUB_H = TEAR_Y - STRIP + 8;
const NOTE_MAX = 84;

const pad2 = (n: number) => String(n).padStart(2, "0");
const keyOf = (y: number, m: number, d: number) => `${y}-${pad2(m + 1)}-${pad2(d)}`;
const keyOfDate = (d: Date) => keyOf(d.getFullYear(), d.getMonth(), d.getDate());
const dayOfKey = (key: string) => Number(key.slice(8, 10));

interface DayCell {
  key: string;
  day: number;
  weekday: number;
  inMonth: boolean;
}

function buildMonth(year: number, month: number, weekStartsOn: 0 | 1): DayCell[] {
  const lead = (new Date(year, month, 1).getDay() - weekStartsOn + 7) % 7;
  return Array.from({ length: 42 }, (_, i) => {
    const date = new Date(year, month, 1 - lead + i);
    return { key: keyOfDate(date), day: date.getDate(), weekday: date.getDay(), inMonth: date.getMonth() === month };
  });
}

interface Names {
  monthsLong: string[];
  monthsShort: string[];
  monthsNarrow: string[];
  weekdaysLong: string[];
  weekdaysShort: string[];
}

function makeNames(locale: string): Names {
  const safe = (style: Intl.DateTimeFormatOptions) => {
    try {
      return new Intl.DateTimeFormat(locale, style);
    } catch {
      return new Intl.DateTimeFormat("en-US", style);
    }
  };
  const months = (style: "long" | "short" | "narrow") => {
    const f = safe({ month: style });
    return Array.from({ length: 12 }, (_, i) => f.format(new Date(2024, i, 1)));
  };
  const weekdays = (style: "long" | "short") => {
    const f = safe({ weekday: style });
    return Array.from({ length: 7 }, (_, i) => f.format(new Date(2024, 0, 7 + i))); // Jan 7 2024 is a Sunday
  };
  return { monthsLong: months("long"), monthsShort: months("short"), monthsNarrow: months("narrow"), weekdaysLong: weekdays("long"), weekdaysShort: weekdays("short") };
}

/* ------------------------------------------- styles ---------------------------------------- */

const STYLES = `
.toc-root{-webkit-font-smoothing:antialiased;-webkit-tap-highlight-color:transparent}
.toc-paper::before{content:"";position:absolute;inset:0;pointer-events:none;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 .05 0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")}
.toc-zone{position:absolute;z-index:8;cursor:grab;touch-action:none}
.toc-perf{position:absolute;left:5px;right:5px;height:2px;z-index:7;pointer-events:none;background-image:radial-gradient(circle,color-mix(in srgb,currentColor 38%,transparent) 0,color-mix(in srgb,currentColor 38%,transparent) .8px,transparent 1.1px);background-size:6px 2px}
.toc-crumb{position:absolute;left:0;top:0;width:var(--s);height:var(--s);border-radius:1px;pointer-events:none;box-shadow:0 1px 1.5px rgba(0,0,0,.4);animation:toc-crumb var(--d) cubic-bezier(.3,.1,.7,1) forwards}
@keyframes toc-crumb{from{transform:translate(var(--x0),var(--y0))}to{transform:translate(var(--x1),var(--y1)) rotate(var(--r));opacity:0}}
.toc-pull svg{animation:toc-bob 1.6s ease-in-out infinite}
@keyframes toc-bob{0%,100%{transform:translateY(-1.5px)}50%{transform:translateY(2px)}}
.toc-enter{animation:toc-sheet-in .4s cubic-bezier(.2,.9,.25,1) both}
@keyframes toc-sheet-in{from{transform:translateY(-12px) scale(1.045) rotate(-1deg);opacity:0}60%{opacity:1}to{transform:none;opacity:1}}

.toc-layer{transform-origin:0 0;transition:transform .72s cubic-bezier(.22,.82,.2,1)}
.toc-cell{position:relative;transition:filter .5s ease,transform .72s cubic-bezier(.22,.82,.2,1)}
.toc-cell[data-active="true"]{transform:scale(var(--toc-k,1))}
.toc-soft{transition:filter .5s ease}
.toc-layer[data-zoom="true"] .toc-soft,.toc-layer[data-zoom="true"] .toc-cell:not([data-active="true"]){filter:blur(var(--toc-gb,3px))}
.toc-hit{position:absolute;inset:2px;border:0;padding:0;background:transparent;border-radius:12px;outline:none;cursor:pointer;transition:background-color .2s ease}
.toc-hit:hover{background:color-mix(in srgb,currentColor 7%,transparent)}
.toc-hit:focus-visible{box-shadow:0 0 0 2px var(--toc-accent)}
.toc-hit:disabled{cursor:default;background:transparent}
.toc-num{position:absolute;left:50%;top:50%;display:grid;place-items:center;width:30px;height:30px;margin:-15px 0 0 -15px;border-radius:999px;font-size:15px;font-weight:500;font-variant-numeric:tabular-nums;letter-spacing:-.01em;pointer-events:none;z-index:2;transition:transform .55s cubic-bezier(.3,1.2,.4,1),opacity .3s ease}
.toc-hit:hover + .toc-num{transform:scale(1.12)}
.toc-cell[data-out="true"] .toc-num{opacity:.26}
.toc-cell[data-weekend="true"] .toc-num{color:color-mix(in srgb,currentColor 62%,transparent)}
.toc-cell[data-selected="true"] .toc-num{box-shadow:inset 0 0 0 1.5px color-mix(in srgb,currentColor 26%,transparent)}
.toc-cell[data-today="true"] .toc-num{background:var(--toc-accent);color:#fff;font-weight:600;box-shadow:0 5px 12px -4px var(--toc-accent)}
.toc-cell[data-note="true"] .toc-num,.toc-cell[data-active="true"] .toc-num{transform:translate(calc(var(--toc-nx,16px)*-1),calc(var(--toc-ny,13px)*-1)) scale(.66)}
.toc-cell[data-active="true"]{z-index:3}
.toc-cell[data-active="true"]:not([data-today="true"]) .toc-num{box-shadow:none}
.toc-cell[data-active="true"]::before{content:"";position:absolute;inset:1px;border-radius:5px;opacity:0;transition:opacity .45s ease;background:linear-gradient(140deg,color-mix(in srgb,currentColor 9%,transparent),color-mix(in srgb,currentColor 2%,transparent) 55%);box-shadow:0 0 0 .5px color-mix(in srgb,currentColor 18%,transparent),inset 0 .6px 0 rgba(255,255,255,.55),inset 0 -.5px 0 rgba(0,0,0,.08),0 6px 12px -6px rgba(0,0,0,.45)}
.toc-layer[data-zoom="true"] .toc-cell[data-active="true"]::before{opacity:1}

.toc-glass{position:absolute;inset:-80px;z-index:2;opacity:0;pointer-events:none;overflow:hidden;transition:opacity .5s ease}
.toc-layer[data-zoom="true"] .toc-glass{opacity:1;pointer-events:auto}
.toc-glass::after{content:"";position:absolute;inset:0;transform:translateX(-75%);background:linear-gradient(115deg,transparent 42%,rgba(255,255,255,.26) 50%,transparent 58%)}
.toc-layer[data-zoom="true"] .toc-glass::after{animation:toc-sheen .95s .08s ease-out both}
@keyframes toc-sheen{from{transform:translateX(-75%)}to{transform:translateX(75%)}}

.toc-ui{position:absolute;inset:0;z-index:5;pointer-events:none}
.toc-ui>*{opacity:0;transform:translateY(8px);transition:opacity .25s ease,transform .4s cubic-bezier(.2,.9,.3,1)}
.toc-ui[data-on="true"]>*{opacity:1;transform:none;transition-delay:.3s}
.toc-ui[data-on="true"] .toc-bar{pointer-events:auto}
.toc-tool{display:grid;place-items:center;height:36px;min-width:36px;border:0;border-radius:999px;background:transparent;color:inherit;font-size:17px;cursor:pointer;outline:none;transition:background-color .2s ease,transform .15s ease}
.toc-tool:hover{background:color-mix(in srgb,currentColor 9%,transparent)}
.toc-tool:active{transform:scale(.94)}
.toc-tool:focus-visible{box-shadow:0 0 0 2px var(--toc-accent)}
.toc-primary{display:flex;align-items:center;gap:6px;padding:0 15px 0 12px;background:var(--toc-accent);color:#fff;font-size:14px;font-weight:600;box-shadow:0 8px 16px -8px var(--toc-accent)}
.toc-primary:hover{background:color-mix(in srgb,var(--toc-accent) 88%,#000)}
.toc-swatch{width:22px;height:22px;border:0;padding:0;border-radius:999px;cursor:pointer;outline:none;box-shadow:inset 0 0 0 1px rgba(0,0,0,.12);transition:transform .2s cubic-bezier(.3,1.5,.5,1)}
.toc-swatch:hover{transform:scale(1.12)}
.toc-swatch[aria-pressed="true"]{box-shadow:inset 0 0 0 1px rgba(0,0,0,.12),0 0 0 2px var(--toc-ring,#fff),0 0 0 3.5px color-mix(in srgb,currentColor 70%,transparent)}
.toc-swatch:focus-visible{box-shadow:0 0 0 2px var(--toc-accent)}

.toc-slot{position:absolute;left:50%;top:50%;width:160px;height:160px;margin:-80px 0 0 -80px;z-index:1;pointer-events:none;transform:translate(var(--toc-ox,4px),var(--toc-oy,4px)) rotate(var(--r,-3deg)) scale(var(--toc-ns,.2));transition:transform .62s cubic-bezier(.3,1.25,.4,1)}
.toc-cell[data-active="true"] .toc-slot{transform:translate(var(--toc-ax,8px),var(--toc-ay,2px)) rotate(-1.5deg) scale(var(--toc-nsa,.26))}
.toc-layer[data-zoom="true"] .toc-cell[data-active="true"] .toc-slot{pointer-events:auto}
.toc-sticky{position:absolute;inset:0;color:#3a2e05;border-radius:3px 3px 22px 3px/3px 3px 12px 3px;box-shadow:0 16px 22px -13px rgba(0,0,0,.6),0 2px 5px rgba(0,0,0,.14),inset 0 1px 0 rgba(255,255,255,.6)}
.toc-sticky-curl{position:absolute;right:0;bottom:0;width:44px;height:30px;border-radius:0 0 22px 0/0 0 12px 0;background:linear-gradient(318deg,rgba(0,0,0,.17),rgba(0,0,0,0) 58%)}
.toc-sticky textarea{position:absolute;left:15px;top:36px;width:132px;height:114px;margin:0;padding:0;border:0;outline:0;resize:none;overflow:hidden;background:transparent;color:inherit;font-family:var(--toc-note-font);font-weight:600;line-height:1.04;white-space:pre-wrap;word-break:break-word;-webkit-user-select:text;user-select:text;cursor:text;caret-color:#c2410c}
.toc-sticky textarea[readonly]{-webkit-user-select:none;user-select:none;cursor:inherit;pointer-events:none}
.toc-sticky textarea::placeholder{color:rgba(58,46,5,.4)}
.toc-pin{position:absolute;left:50%;top:-13px;width:44px;height:44px;margin-left:-22px;overflow:visible}
.toc-fresh{animation:toc-note-in .44s cubic-bezier(.2,.9,.3,1.1) both,toc-thump .3s .58s ease-out}
.toc-fresh .toc-pin{animation:toc-pin-in .36s .34s cubic-bezier(.3,1.4,.5,1) both}
.toc-leaving{animation:toc-note-out .32s ease-in forwards}
@keyframes toc-note-in{0%{transform:translate(52px,-78px) rotate(17deg) scale(1.36);opacity:0}55%{opacity:1}100%{transform:none;opacity:1}}
@keyframes toc-pin-in{0%{transform:translate(8px,-60px) rotate(-20deg) scale(1.55);opacity:0}60%{transform:translate(0,3px) scale(.9);opacity:1}100%{transform:none;opacity:1}}
@keyframes toc-thump{0%{transform:none}40%{transform:scale(.962) rotate(.8deg)}100%{transform:none}}
@keyframes toc-note-out{to{transform:translate(-14px,74px) rotate(-13deg) scale(.92);opacity:0}}
.toc-ghost{position:absolute;inset:6px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:0;border-radius:18px;border:2.5px dashed color-mix(in srgb,currentColor 24%,transparent);background:color-mix(in srgb,currentColor 4%,transparent);color:inherit;font-size:21px;font-weight:600;cursor:pointer;outline:none;animation:toc-fade .4s .34s both;transition:background-color .2s ease,border-color .2s ease}
.toc-ghost:hover,.toc-ghost:focus-visible{border-color:var(--toc-accent);background:color-mix(in srgb,var(--toc-accent) 9%,transparent)}
@keyframes toc-fade{from{opacity:0;transform:scale(.92)}to{opacity:1;transform:none}}

.toc-big{font-weight:700;line-height:.84;letter-spacing:-.055em;font-variant-numeric:tabular-nums;animation:toc-roll .5s cubic-bezier(.2,.9,.3,1) both}
@keyframes toc-roll{from{transform:translateY(22%);opacity:0;filter:blur(6px)}to{transform:none;opacity:1;filter:none}}
.toc-strip-btn{display:grid;place-items:center;width:22px;height:22px;border:0;padding:0;border-radius:999px;background:rgba(255,255,255,.2);color:#fff;font-size:12px;cursor:pointer;outline:none;transition:background-color .2s ease,transform .15s ease}
.toc-strip-btn:hover{background:rgba(255,255,255,.36)}
.toc-strip-btn:active{transform:scale(.9)}
.toc-strip-btn:focus-visible{box-shadow:0 0 0 2px #fff}
.toc-strip-btn:disabled{opacity:.4;cursor:default}
.toc-tick{border:0;padding:3px 0;background:transparent;color:inherit;font:inherit;border-radius:999px;cursor:pointer;outline:none;opacity:.42;transition:opacity .2s ease,background-color .2s ease,color .2s ease}
.toc-tick:hover{opacity:1}
.toc-tick:focus-visible{box-shadow:0 0 0 2px var(--toc-accent);opacity:1}
.toc-tick[aria-current="true"]{opacity:1;font-weight:700;color:var(--toc-accent)}
.toc-tick:disabled{cursor:default}
.toc-side-btn{transition:background-color .2s ease,transform .15s ease;outline:none}
.toc-side-btn:hover{background:rgba(255,255,255,.26)}
.toc-side-btn:active{transform:scale(.96)}
.toc-side-btn:focus-visible{box-shadow:0 0 0 2px #fff}
@media (prefers-reduced-motion: reduce){
  .toc-layer,.toc-slot,.toc-num,.toc-glass,.toc-cell,.toc-soft{transition-duration:.01s !important}
  .toc-enter,.toc-pull svg,.toc-fresh,.toc-fresh .toc-pin,.toc-leaving,.toc-big,.toc-ghost,.toc-glass::after{animation:none !important}
}
`;

/* ------------------------------------------ tearing ---------------------------------------- */

type Side = "r" | "l";
type Pt = [number, number];
type Role = "top" | "under" | "falling";

/** Outline of one sheet: a ragged top edge (where it was ripped off) and straight sides */
function sheetOutline(w: number, h: number, seed: number) {
  let r = Math.abs(seed * 9301 + 49297) % 233280;
  const rand = () => {
    r = (r * 9301 + 49297) % 233280;
    return r / 233280;
  };
  const pts: Pt[] = [];
  for (let x = 0; x < w; x += 3 + rand() * 5) pts.push([x, TEAR_Y + rand() * 4.6]);
  pts.push([w, TEAR_Y + rand() * 4], [w, h], [0, h]);
  return pts;
}

/** The part of an outline to the right (or left) of a vertical line, as a clip-path */
function slab(outline: Pt[], x: number, right: boolean) {
  const out: Pt[] = [];
  const inside = (p: Pt) => (right ? p[0] >= x : p[0] <= x);
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i];
    const b = outline[(i + 1) % outline.length];
    if (inside(a)) out.push(a);
    if (inside(a) !== inside(b)) out.push([x, a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0])]);
  }
  return out.length > 2 ? `polygon(${out.map((p) => `${p[0].toFixed(1)}px ${p[1].toFixed(1)}px`).join(",")})` : "polygon(0 0,0 0,0 0)";
}

interface LayerHandle {
  /** Rips the sheet off by itself */
  tear: (fast?: boolean) => void;
}

interface LayerProps {
  idx: number;
  role: Role;
  /** Drop back onto the pad (the sheet was put back) */
  enter: boolean;
  /** Tug the sheet once to show it can be torn */
  hint: boolean;
  /** No tearing while a day is open */
  locked: boolean;
  /** A still copy of the sheet: it becomes the part that hangs loose and falls */
  loose: React.ReactNode;
  /** Shape of the paper that stays under the strip when this sheet goes */
  stubShape: string;
  onTorn: (idx: number) => void;
  onFallen: (idx: number) => void;
  /** ProtonSearch: true while this sheet moves, so the sheet under it renders only then */
  onMoving?: (moving: boolean) => void;
  children: React.ReactNode;
}

const SheetLayer = React.forwardRef<LayerHandle, LayerProps>(function SheetLayer({ idx, role, enter, hint, locked, loose, stubShape, onTorn, onFallen, onMoving, children }, ref) {
  const wrap = React.useRef<HTMLDivElement>(null);
  const sheet = React.useRef<HTMLDivElement>(null);
  const flapWrap = React.useRef<HTMLDivElement>(null);
  const flap = React.useRef<HTMLDivElement>(null);
  const crease = React.useRef<HTMLSpanElement>(null);
  const tint = React.useRef<HTMLSpanElement>(null);
  const stub = React.useRef<HTMLDivElement>(null);
  const stubPaper = React.useRef<HTMLSpanElement>(null);
  const bits = React.useRef<HTMLDivElement>(null);
  const [enterOnce] = React.useState(enter);
  // ProtonSearch: memory. The loose copy mounts when a tear starts and unmounts when the sheet settles.
  const [moving, setMoving] = React.useState(false);

  const live = React.useRef({ role, locked, stubShape, onTorn, onFallen, onMoving, setMoving });
  live.current = { role, locked, stubShape, onTorn, onFallen, onMoving, setMoving };
  const setMovingAll = (on: boolean) => {
    live.current.setMoving(on);
    live.current.onMoving?.(on);
  };

  const engine = React.useMemo(() => {
    const s = {
      w: 0,
      h: 0,
      mode: "idle" as "idle" | "drag" | "back" | "finish" | "script" | "nudge" | "fall",
      side: "r" as Side,
      t: 0, // how much of the top edge is ripped, 0..1
      th: 0, // swing of the sheet in degrees
      tt: 0,
      hover: 0, // -1 left, 1 right
      hv: 0,
      gx: 0,
      gy: 0,
      px: 0,
      py: 0,
      decided: false,
      crumbAt: 0,
      raf: 0,
      last: 0,
      t0: 0,
      dur: 0,
      calm: false,
      outline: [] as Pt[],
      t0g: 0,
      d1: 30,
      track: [] as Array<[number, number, number]>,
      downX: 0,
      downY: 0,
      fx: 0,
      fy: 0,
      fvx: 0,
      fvy: 0,
      fth: 0,
      fom: 0,
      ft: 0,
    };
    const sign = () => (s.side === "r" ? 1 : -1);
    const pivotX = (t: number) => (s.side === "r" ? s.w * (1 - t) : s.w * t);
    const reach = () => Math.max(150, Math.min(260, Math.hypot(s.w, s.h) * 0.36));

    const begin = (side: Side) => {
      setMovingAll(true);
      s.side = side;
      s.crumbAt = pivotX(0);
      if (stubPaper.current) stubPaper.current.style.clipPath = live.current.stubShape;
    };
    const crumbs = () => {
      const x = pivotX(s.t);
      const host = bits.current;
      if (Math.abs(x - s.crumbAt) < 24 || !host || s.calm) return;
      s.crumbAt = x;
      for (let i = 0; i < 2; i++) {
        const bit = document.createElement("span");
        bit.className = "toc-crumb bg-card";
        bit.style.cssText = `--s:${(1.6 + Math.random() * 2.8).toFixed(1)}px;--x0:${x.toFixed(1)}px;--y0:${TEAR_Y + 1}px;--x1:${(x + (Math.random() - 0.5) * 54).toFixed(1)}px;--y1:${(TEAR_Y + 34 + Math.random() * 70).toFixed(1)}px;--r:${((Math.random() - 0.5) * 620).toFixed(0)}deg;--d:${(0.5 + Math.random() * 0.5).toFixed(2)}s`;
        bit.addEventListener("animationend", () => bit.remove());
        host.appendChild(bit);
      }
    };
    const apply = () => {
      const fixed = sheet.current;
      const fw = flapWrap.current;
      const fl = flap.current;
      const cr = crease.current;
      const st = stub.current;
      if (!fixed || !fw || !fl || !cr || !st || !s.w || s.mode === "fall") return;
      const ripped = s.t > 0.0005;
      const side: Side = ripped ? s.side : s.hv >= 0 ? "r" : "l";
      const t = Math.max(s.t, Math.abs(s.hv) * 0.05);
      if (t < 0.0005) {
        fixed.style.clipPath = "";
        fw.style.visibility = "hidden";
        st.style.display = "none";
        return;
      }
      const right = side === "r";
      const x = right ? s.w * (1 - t) : s.w * t;
      const angle = ripped ? s.th : s.hv * 3.2;
      const lift = Math.min(1, 0.25 + t * 1.2);
      // the part that is still attached stays where it is
      fixed.style.clipPath = right ? `inset(0 ${(s.w - x).toFixed(1)}px 0 0)` : `inset(0 0 0 ${x.toFixed(1)}px)`;
      // the loose part hangs from the point where the tear has got to
      fw.style.visibility = "visible";
      fw.style.filter = `drop-shadow(${(right ? -5 : 5) * lift}px ${(4 + 9 * lift).toFixed(1)}px ${(5 + 15 * lift).toFixed(1)}px rgba(0,0,0,${(0.14 + 0.2 * lift).toFixed(2)}))`;
      fl.style.clipPath = slab(s.outline, x, right);
      fl.style.transformOrigin = `${x.toFixed(1)}px ${TEAR_Y}px`;
      fl.style.transform = `perspective(1500px) rotate(${angle.toFixed(3)}deg) rotateY(${((right ? -1 : 1) * 9 * lift).toFixed(2)}deg)`;
      if (tint.current) tint.current.style.opacity = (0.05 * lift).toFixed(3);
      cr.style.left = `${(right ? x : x - 54).toFixed(1)}px`;
      cr.style.background = `linear-gradient(to ${right ? "right" : "left"}, rgba(0,0,0,${(0.2 * lift).toFixed(2)}), rgba(0,0,0,0))`;
      if (ripped) {
        st.style.display = "block";
        st.style.clipPath = right ? `inset(-2px 0 -8px ${x.toFixed(1)}px)` : `inset(-2px ${(s.w - x).toFixed(1)}px -8px 0)`;
      } else {
        st.style.display = "none";
      }
    };
    const detach = () => {
      s.t = 1;
      apply();
      // same pose, now turning around the middle of the sheet
      const a = (s.th * Math.PI) / 180;
      const dx = pivotX(1) - s.w / 2;
      const dy = TEAR_Y - s.h / 2;
      s.fx = dx - (dx * Math.cos(a) - dy * Math.sin(a));
      s.fy = dy - (dx * Math.sin(a) + dy * Math.cos(a));
      s.fth = s.th;
      const first = s.track[0];
      const lastSample = s.track[s.track.length - 1];
      const span = first && lastSample ? Math.max(16, lastSample[0] - first[0]) : 0;
      const vx = span ? ((lastSample[1] - first[1]) / span) * 1000 : 0;
      const vy = span ? ((lastSample[2] - first[2]) / span) * 1000 : 0;
      s.fvx = -sign() * 80 + Math.max(-280, Math.min(280, vx * 0.3));
      s.fvy = 30 + Math.max(-120, Math.min(320, vy * 0.3));
      s.fom = sign() * 55;
      s.ft = 0;
      s.mode = "fall";
      if (sheet.current) sheet.current.style.visibility = "hidden";
      if (flap.current) flap.current.style.transformOrigin = "50% 50%";
      if (crease.current) crease.current.style.background = "none";
      live.current.onTorn(idx);
    };
    const frame = (now: number) => {
      const dt = Math.min(0.034, Math.max(0.001, (now - s.last) / 1000));
      s.last = now;
      let again = true;
      if (s.mode === "drag") {
        const d = Math.hypot(s.px - s.gx, s.py - s.gy);
        if (!s.decided && d > 8) {
          s.decided = true;
          begin(s.gx > s.w / 2 ? "r" : "l");
          // the tear first runs up to the hand, then follows it
          const share = Math.min(0.62, (s.side === "r" ? s.w - s.gx : s.gx) / s.w);
          s.t0g = share + 0.06;
          s.d1 = 26 + 70 * share;
        }
        const pull = Math.max(0, d - 8);
        s.tt = s.decided ? Math.min(1, s.t0g * Math.min(1, pull / s.d1) + Math.max(0, pull - s.d1) / reach()) : 0;
        const ox = pivotX(s.tt);
        let dir = ((Math.atan2(s.py - TEAR_Y, s.px - ox) - Math.atan2(s.gy - TEAR_Y, s.gx - ox)) * 180) / Math.PI;
        if (dir > 180) dir -= 360;
        if (dir < -180) dir += 360;
        const want = sign() * Math.min(38, Math.max(4 + 10 * s.tt, sign() * dir * 0.9 + 9 * s.tt));
        const k = Math.min(1, dt * 24);
        s.t += (s.tt - s.t) * k;
        s.th += (want - s.th) * k;
        s.hv += (0 - s.hv) * k;
        crumbs();
        if (s.t > 0.985) detach();
      } else if (s.mode === "back") {
        const k = Math.min(1, dt * 13);
        s.t += (0 - s.t) * k;
        s.th += (0 - s.th) * k;
        s.hv += (s.hover - s.hv) * Math.min(1, dt * 10);
        if (s.t < 0.002 && Math.abs(s.th) < 0.05) {
          s.t = 0;
          s.th = 0;
          s.mode = "idle";
          setMovingAll(false);
        }
      } else if (s.mode === "finish") {
        s.t = Math.min(1, s.t + dt * (2 + 5.5 * s.t));
        s.th += (sign() * (14 + 12 * s.t) - s.th) * Math.min(1, dt * 12);
        s.hv += (0 - s.hv) * Math.min(1, dt * 20);
        crumbs();
        if (s.t >= 1) detach();
      } else if (s.mode === "script") {
        const p = Math.min(1, (now - s.t0) / s.dur);
        const e = p * p * (3 - 2 * p);
        s.t = e;
        s.th = sign() * (6 + 18 * e) * Math.min(1, p * 4);
        s.hv = 0;
        crumbs();
        if (p >= 1) detach();
      } else if (s.mode === "nudge") {
        const p = Math.min(1, (now - s.t0) / s.dur);
        const e = Math.pow(Math.sin(p * Math.PI), 2);
        s.t = 0.2 * e;
        s.th = sign() * 9 * e;
        if (p >= 1) {
          s.t = 0;
          s.th = 0;
          s.mode = "idle";
          setMovingAll(false);
        }
      } else if (s.mode === "idle") {
        s.hv += (s.hover - s.hv) * Math.min(1, dt * 10);
        if (Math.abs(s.hover - s.hv) < 0.004) {
          s.hv = s.hover;
          again = false;
          if (s.hover === 0) setMovingAll(false);
        }
      }
      if (s.mode === "fall") {
        s.ft += dt;
        s.fvy += 2500 * dt;
        s.fx += s.fvx * dt;
        s.fy += s.fvy * dt;
        s.fth += s.fom * dt;
        const flutter = Math.sin(s.ft * 11) * 14 * Math.min(1, s.ft * 2.4);
        const el = flap.current;
        if (el) {
          el.style.transform = `perspective(1100px) translate(${s.fx.toFixed(1)}px,${s.fy.toFixed(1)}px) rotate(${s.fth.toFixed(2)}deg) rotateX(${flutter.toFixed(2)}deg)`;
          el.style.opacity = s.ft < 0.44 ? "1" : String(Math.max(0, 1 - (s.ft - 0.44) / 0.4));
        }
        if (s.ft > 0.86) {
          s.raf = 0;
          live.current.onFallen(idx);
          return;
        }
      } else {
        apply();
      }
      s.raf = again ? requestAnimationFrame(frame) : 0;
    };
    const run = () => {
      if (s.raf) return;
      s.last = performance.now();
      s.raf = requestAnimationFrame(frame);
    };
    const reset = () => {
      setMovingAll(false);
      s.mode = "idle";
      s.t = 0;
      s.th = 0;
      s.hv = 0;
      s.hover = 0;
      if (sheet.current) {
        sheet.current.style.visibility = "";
        sheet.current.style.clipPath = "";
      }
      if (flap.current) {
        flap.current.style.opacity = "";
        flap.current.style.transform = "";
      }
      if (flapWrap.current) flapWrap.current.style.visibility = "hidden";
      if (stub.current) stub.current.style.display = "none";
    };
    return { s, begin, apply, run, reset, reach };
  }, [idx]);

  // size
  React.useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const { s } = engine;
    s.calm = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const measure = () => {
      s.w = el.clientWidth;
      s.h = el.clientHeight;
      s.outline = sheetOutline(s.w, s.h, idx);
      engine.apply();
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(s.raf);
      s.raf = 0;
    };
  }, [engine, idx]);

  // role changes
  React.useEffect(() => {
    const { s } = engine;
    if (role === "falling") {
      // the engine starts the fall itself; this only covers a tear without animation
      if (s.mode !== "fall") onFallen(idx);
      return;
    }
    if (s.mode === "fall") engine.reset();
    if (role === "under" || locked) {
      s.hover = 0;
      if (s.mode === "drag" || s.mode === "nudge") s.mode = "back";
      engine.run();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role, locked, engine]);

  // one-time hint
  React.useEffect(() => {
    if (!hint) return;
    const { s } = engine;
    const id = window.setTimeout(() => {
      if (live.current.role !== "top" || live.current.locked || s.mode !== "idle" || s.calm || !s.w) return;
      engine.begin("r");
      s.t0 = performance.now();
      s.dur = 1150;
      s.mode = "nudge";
      engine.run();
    }, 1100);
    return () => window.clearTimeout(id);
  }, [hint, engine]);

  React.useImperativeHandle(
    ref,
    () => ({
      tear(fast) {
        const { s } = engine;
        if (live.current.role !== "top" || s.mode === "finish" || s.mode === "script" || s.mode === "fall") return;
        if (s.calm || !s.w) {
          live.current.onTorn(idx);
          return;
        }
        if (s.t < 0.01) engine.begin("r");
        s.track = [];
        s.t0 = performance.now() - (fast ? 0 : s.t * 560);
        s.dur = fast ? 170 : 560;
        s.mode = "script";
        engine.run();
      },
    }),
    [engine, idx],
  );

  const local = (e: React.PointerEvent): [number, number] => {
    const r = wrap.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const press = React.useRef({ id: -1, x: 0, y: 0, lx: 0, ly: 0, dragged: false });
  const onHover = (e: React.PointerEvent<HTMLDivElement>) => {
    const { s } = engine;
    if (s.mode !== "idle" || press.current.id !== -1 || e.pointerType === "touch") return;
    s.hover = local(e)[0] > s.w / 2 ? 1 : -1;
    if (!moving) setMovingAll(true);
    engine.run();
  };
  const onLeave = () => {
    engine.s.hover = 0;
    engine.run();
  };
  // the sheet can be grabbed anywhere; a plain click still reaches the day under it
  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const mode = engine.s.mode;
    press.current.dragged = false;
    if (role !== "top" || locked || mode === "finish" || mode === "script" || mode === "fall" || e.button > 0) return;
    const [lx, ly] = local(e);
    press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, lx, ly, dragged: false };
  };
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const { s } = engine;
    const p = press.current;
    if (p.id !== e.pointerId) return;
    if (s.mode !== "drag") {
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < 6 || s.mode === "finish" || s.mode === "script" || s.mode === "fall") return;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // scripted pointers cannot be captured; the drag still works
      }
      e.currentTarget.style.cursor = "grabbing";
      p.dragged = true;
      s.gx = p.lx;
      s.gy = p.ly;
      s.track = [[performance.now(), p.lx, p.ly]];
      s.decided = false;
      s.hover = 0;
      s.tt = 0;
      s.mode = "drag";
    }
    [s.px, s.py] = local(e);
    s.track.push([performance.now(), s.px, s.py]);
    if (s.track.length > 6) s.track.shift();
    engine.run();
  };
  const onUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const { s } = engine;
    const p = press.current;
    if (p.id !== e.pointerId) return;
    p.id = -1;
    e.currentTarget.style.cursor = "";
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (s.mode !== "drag") {
      // a plain click on a grab zone: hand it to the day underneath
      const target = e.target as HTMLElement;
      if (e.type === "pointerup" && target.classList.contains("toc-zone")) {
        const below = document.elementsFromPoint(e.clientX, e.clientY).find((n) => n instanceof HTMLElement && n.dataset.tocDay && wrap.current?.contains(n));
        if (below instanceof HTMLElement) below.click();
      }
      return;
    }
    const first = s.track[0];
    const lastSample = s.track[s.track.length - 1];
    const speed = first && lastSample && lastSample[0] > first[0] ? Math.hypot(lastSample[1] - first[1], lastSample[2] - first[2]) / (lastSample[0] - first[0]) : 0;
    const pulled = Math.hypot(s.px - s.gx, s.py - s.gy);
    const enough = s.decided && e.type === "pointerup" && (pulled > Math.min(74, s.d1 + 34) || (speed > 0.7 && pulled > 34));
    s.mode = enough ? "finish" : "back";
    engine.run();
  };
  const onClickCapture = (e: React.MouseEvent) => {
    if (!press.current.dragged) return;
    press.current.dragged = false;
    e.preventDefault();
    e.stopPropagation();
  };

  const zone = (className: string, style: React.CSSProperties) => <div className={cn("toc-zone", className)} style={style} onPointerEnter={onHover} onPointerMove={onHover} onPointerLeave={onLeave} />;

  return (
    <div
      ref={wrap}
      className="absolute inset-0"
      style={{ zIndex: role === "falling" ? 40 : role === "top" ? 20 : 10, pointerEvents: role === "top" ? undefined : "none", touchAction: "pan-y" }}
      aria-hidden={role !== "top"}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onClickCapture={onClickCapture}
    >
      <div ref={sheet} className={cn("toc-paper absolute inset-0 bg-card text-card-foreground", enterOnce && "toc-enter")}>
        {children}
        <span aria-hidden className="toc-perf" style={{ top: TEAR_Y - 1 }} />
      </div>
      <div ref={flapWrap} aria-hidden className="pointer-events-none absolute inset-0" style={{ visibility: "hidden" }}>
        <div ref={flap} className="toc-paper absolute inset-0 bg-card text-card-foreground">
          {moving ? loose : null}
          <span className="toc-perf" style={{ top: TEAR_Y - 1 }} />
          <span ref={tint} className="pointer-events-none absolute inset-0" style={{ background: "currentColor", opacity: 0, zIndex: 9 }} />
          <span ref={crease} className="pointer-events-none absolute inset-y-0" style={{ width: 54, zIndex: 9 }} />
        </div>
      </div>
      <div ref={stub} aria-hidden className="pointer-events-none absolute inset-x-0" style={{ top: STRIP - 2, height: STUB_H, display: "none", filter: "drop-shadow(0 1px 1px rgba(0,0,0,.3))" }}>
        <span ref={stubPaper} className="absolute inset-0 bg-card" />
      </div>
      <div ref={bits} aria-hidden className="pointer-events-none absolute inset-0" />
      {role === "top" && !locked && (
        <>
          {zone("inset-x-0 bottom-0", { height: 62 })}
          {zone("left-0", { width: 30, top: TEAR_Y + 44, bottom: 62 })}
          {zone("right-0", { width: 30, top: TEAR_Y + 44, bottom: 62 })}
        </>
      )}
    </div>
  );
});

/* -------------------------------------------- note ----------------------------------------- */

function Pin() {
  const id = React.useId().replace(/[^a-zA-Z0-9]/g, "");
  return (
    <svg className="toc-pin" viewBox="0 0 44 44" aria-hidden>
      <defs>
        <radialGradient id={`${id}g`} cx="36%" cy="30%" r="78%">
          <stop offset="0" stopColor="#fff" stopOpacity=".9" />
          <stop offset=".3" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity=".4" />
        </radialGradient>
      </defs>
      <ellipse cx="26" cy="31.5" rx="10" ry="4.4" fill="#000" opacity=".22" />
      <path d="M21 23l5.4 8.2" stroke="#8d929b" strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="20" cy="17" r="10.6" fill="var(--toc-accent)" />
      <circle cx="20" cy="17" r="10.6" fill={`url(#${id}g)`} />
      <circle cx="20.6" cy="17.8" r="4.9" fill="#000" opacity=".16" />
      <circle cx="19.2" cy="16.2" r="4.5" fill="var(--toc-accent)" />
      <circle cx="19.2" cy="16.2" r="4.5" fill={`url(#${id}g)`} opacity=".85" />
    </svg>
  );
}

interface StickyProps {
  note: CalendarNote;
  tilt: number;
  editable: boolean;
  fresh: boolean;
  leaving: boolean;
  inputRef?: React.Ref<HTMLTextAreaElement>;
  onChange?: (text: string) => void;
  onSave?: () => void;
}

function Sticky({ note, tilt, editable, fresh, leaving, inputRef, onChange, onSave }: StickyProps) {
  const [from, to] = NOTE_COLORS[note.color ?? "yellow"] ?? NOTE_COLORS.yellow;
  const length = note.text.length;
  const size = length <= 16 ? 33 : length <= 38 ? 28 : length <= 62 ? 24 : 21;
  return (
    <div className="toc-slot" style={{ ["--r" as string]: `${tilt}deg` }}>
      <div className={cn("toc-sticky", fresh && "toc-fresh", leaving && "toc-leaving")} style={{ background: `linear-gradient(165deg, ${from}, ${to})` }}>
        <span className="toc-sticky-curl" aria-hidden />
        <textarea
          ref={inputRef}
          value={note.text}
          readOnly={!editable}
          tabIndex={editable ? 0 : -1}
          aria-hidden={!editable}
          aria-label="Note"
          maxLength={NOTE_MAX}
          spellCheck={false}
          placeholder={editable ? "Write a note…" : ""}
          style={{ fontSize: size }}
          onChange={(e) => onChange?.(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              onSave?.();
            }
          }}
        />
        <Pin />
      </div>
    </div>
  );
}

/* ----------------------------------------- sheet face -------------------------------------- */

interface FaceProps {
  year: number;
  month: number;
  weekStartsOn: 0 | 1;
  names: Names;
  todayKey: string;
  selectedKey: string;
  notes: CalendarNotes;
  interactive: boolean;
  zoomKey: string | null;
  zoomOpen: boolean;
  draft: CalendarNote | null;
  fresh: boolean;
  leaving: boolean;
  onDay: (key: string) => void;
  onJump: (month: number) => void;
  onDraft: (note: CalendarNote) => void;
  onPin: () => void;
  onSave: () => void;
  onCancel: () => void;
  onRemove: () => void;
}

const SheetFace = React.memo(function SheetFace(props: FaceProps) {
  const { year, month, weekStartsOn, names, todayKey, selectedKey, notes, interactive, zoomKey, zoomOpen, draft, fresh, leaving, onDay, onJump, onDraft, onPin, onSave, onCancel, onRemove } = props;
  const view = React.useRef<HTMLDivElement>(null);
  const layer = React.useRef<HTMLDivElement>(null);
  const grid = React.useRef<HTMLDivElement>(null);
  const input = React.useRef<HTMLTextAreaElement>(null);
  const pinButton = React.useRef<HTMLButtonElement>(null);
  const [zt, setZt] = React.useState<{ x: number; y: number; l: number; k: number } | null>(null);
  const cells = React.useMemo(() => buildMonth(year, month, weekStartsOn), [year, month, weekStartsOn]);

  // the mini notes are sized from the real cell size
  React.useEffect(() => {
    const g = grid.current;
    const l = layer.current;
    if (!g || !l) return;
    const measure = () => {
      const cw = g.clientWidth / 7;
      const ch = g.clientHeight / 6;
      l.style.setProperty("--toc-ns", String((Math.min(cw, ch) * 0.66) / 160));
      // while a day is open its note sits in the lower right of the enlarged cell
      const open = Math.min(ch * 0.8, cw * 0.62);
      l.style.setProperty("--toc-nsa", String(open / 160));
      l.style.setProperty("--toc-ax", `${((cw - open) / 2 - cw * 0.05).toFixed(1)}px`);
      l.style.setProperty("--toc-ay", `${((ch - open) / 2 - ch * 0.07).toFixed(1)}px`);
      l.style.setProperty("--toc-nx", `${(cw * 0.29).toFixed(1)}px`);
      l.style.setProperty("--toc-ny", `${(ch * 0.27).toFixed(1)}px`);
      l.style.setProperty("--toc-ox", `${(cw * 0.08).toFixed(1)}px`);
      l.style.setProperty("--toc-oy", `${(ch * 0.09).toFixed(1)}px`);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(g);
    return () => ro.disconnect();
  }, []);

  // zoom: bring the chosen day to the middle of the sheet
  React.useLayoutEffect(() => {
    const v = view.current;
    const l = layer.current;
    if (!zoomKey || !zoomOpen || !v || !l) {
      setZt(null);
      return;
    }
    const cell = l.querySelector<HTMLElement>(`[data-cell="${zoomKey}"]`);
    if (!cell) return;
    const measure = () => {
      let x = 0;
      let y = 0;
      let el: HTMLElement | null = cell;
      while (el && el !== l) {
        x += el.offsetLeft;
        y += el.offsetTop;
        el = el.offsetParent as HTMLElement | null;
      }
      const top = TEAR_Y + 46;
      const room = v.clientHeight - top - 76;
      const s = Math.min((v.clientWidth * 0.82) / cell.offsetWidth, room / cell.offsetHeight);
      // the sheet moves in a little, the day itself grows the rest of the way on top of the frosted sheet
      const near = Math.min(1.8, s);
      setZt({ l: near, k: s / near, x: v.clientWidth / 2 - near * (x + cell.offsetWidth / 2), y: top + room / 2 - near * (y + cell.offsetHeight / 2) });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(v);
    return () => ro.disconnect();
  }, [zoomKey, zoomOpen]);

  // focus follows the flow: pin button first, then the note
  const hasDraft = !!draft;
  React.useEffect(() => {
    if (!zoomKey || !zoomOpen) return;
    const id = window.setTimeout(
      () => {
        if (hasDraft) input.current?.focus({ preventScroll: true });
        else pinButton.current?.focus({ preventScroll: true });
      },
      hasDraft && fresh ? 560 : 640,
    );
    return () => window.clearTimeout(id);
  }, [zoomKey, zoomOpen, hasDraft, fresh]);

  const onGridKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : e.key === "ArrowDown" ? 7 : e.key === "ArrowUp" ? -7 : 0;
    const target = e.target as HTMLElement;
    if (!step || !target.dataset.tocDay) return;
    const days = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("[data-toc-day]"));
    const next = days[days.indexOf(target as HTMLButtonElement) + step];
    if (!next) return;
    e.preventDefault();
    next.focus();
  };

  const zoomDay = zoomKey ? dayOfKey(zoomKey) : 0;
  const zoomWeekday = zoomKey ? new Date(year, month, zoomDay).getDay() : 0;
  const editing = !!zoomKey && zoomOpen;

  return (
    <div ref={view} className="@container absolute inset-0 overflow-hidden">
      <div
        ref={layer}
        data-zoom={editing}
        className="toc-layer absolute inset-0 flex flex-col px-4 pb-2.5 @min-[760px]:px-6"
        style={{ paddingTop: TEAR_Y + 14, transform: zt ? `translate(${zt.x.toFixed(2)}px,${zt.y.toFixed(2)}px) scale(${zt.l.toFixed(4)})` : "none", ["--toc-k" as string]: zt ? zt.k.toFixed(4) : 1, ["--toc-gb" as string]: `${zt ? (7 / zt.l).toFixed(2) : 3}px` }}
      >
        <div className="toc-soft flex items-baseline justify-between gap-3">
          <h3 className="text-[27px] font-bold leading-none tracking-[-0.035em] @min-[760px]:text-[30px]">
            {names.monthsLong[month]} <span className="font-light text-muted-foreground">{year}</span>
          </h3>
          <span className="hidden text-[11px] font-semibold uppercase tracking-[.14em] text-muted-foreground @min-[420px]:block">Sheet {pad2(month + 1)}/12</span>
        </div>

        <div className="toc-soft mt-3 grid grid-cols-12 text-center text-[11px] font-medium">
          {names.monthsShort.map((label, i) => (
            <button key={i} type="button" className="toc-tick" aria-current={i === month} aria-label={`Go to ${names.monthsLong[i]}`} disabled={!interactive} tabIndex={interactive ? 0 : -1} onClick={() => onJump(i)}>
              <span className="hidden @min-[520px]:inline">{label}</span>
              <span className="@min-[520px]:hidden">{names.monthsNarrow[i]}</span>
            </button>
          ))}
        </div>

        <div className="toc-soft mt-2.5 grid grid-cols-7 border-t border-border pt-2.5 text-center text-[10.5px] font-semibold uppercase tracking-[.14em] text-muted-foreground">
          {Array.from({ length: 7 }, (_, i) => (
            <span key={i}>{names.weekdaysShort[(i + weekStartsOn) % 7]}</span>
          ))}
        </div>

        <div ref={grid} role="grid" aria-label={`${names.monthsLong[month]} ${year}`} className="mt-1 grid min-h-0 flex-1 grid-cols-7 grid-rows-6" onKeyDown={onGridKey}>
          {cells.map((cell) => {
            const active = cell.inMonth && cell.key === zoomKey;
            const note = cell.inMonth ? (active ? draft : notes[cell.key]) : undefined;
            const tilt = ((cell.day * 37) % 9) - 4;
            return (
              <div
                key={cell.key}
                role="gridcell"
                className="toc-cell"
                data-cell={cell.inMonth ? cell.key : undefined}
                data-out={!cell.inMonth}
                data-weekend={cell.weekday === 0 || cell.weekday === 6}
                data-today={cell.inMonth && cell.key === todayKey}
                data-selected={cell.inMonth && cell.key === selectedKey}
                data-note={!!note}
                data-active={active}
              >
                {cell.inMonth && (
                  <button
                    type="button"
                    className="toc-hit"
                    data-toc-day={cell.key}
                    disabled={!interactive}
                    tabIndex={interactive ? (cell.key === selectedKey ? 0 : -1) : -1}
                    aria-label={`${names.weekdaysLong[cell.weekday]}, ${names.monthsLong[month]} ${cell.day}${note ? `. Note: ${note.text || "empty"}` : ""}`}
                    onClick={() => onDay(cell.key)}
                  />
                )}
                <span className="toc-num" aria-hidden>
                  {pad2(cell.day)}
                </span>
                {note && (
                  <Sticky
                    note={note}
                    tilt={tilt}
                    editable={active && editing}
                    fresh={active && fresh}
                    leaving={active && leaving}
                    inputRef={active ? input : undefined}
                    onChange={active ? (text) => onDraft({ ...note, text }) : undefined}
                    onSave={active ? onSave : undefined}
                  />
                )}
                {active && !note && (
                  <div className="toc-slot">
                    <button type="button" className="toc-ghost" tabIndex={editing ? 0 : -1} onClick={onPin}>
                      <PushPin weight="fill" style={{ fontSize: 34, color: "var(--toc-accent)" }} />
                      Pin a note
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <p className="toc-soft toc-pull pointer-events-none flex h-5 shrink-0 items-end justify-center gap-1.5 text-[9.5px] font-semibold uppercase leading-none tracking-[.2em] text-muted-foreground">
          <CaretDoubleDown weight="bold" /> Pull to tear off
        </p>

        <div className="toc-glass bg-card/[0.36]" aria-hidden onClick={onSave} />
      </div>

      <div className="toc-ui" data-on={editing} role={zoomKey ? "dialog" : undefined} aria-label={zoomKey ? "Note for this day" : undefined}>
        <div className="absolute inset-x-0 flex justify-center" style={{ top: TEAR_Y + 9 }}>
          <p className="rounded-full border border-border bg-background/[0.78] px-3.5 py-1 text-[12.5px] font-semibold tracking-[-0.01em] text-foreground backdrop-blur-xl">
            {zoomKey ? `${names.weekdaysLong[zoomWeekday]}, ${names.monthsLong[month]} ${zoomDay}` : ""}
          </p>
        </div>
        <div className="absolute inset-x-0 bottom-3.5 flex justify-center">
          <div className="toc-bar flex items-center gap-1 rounded-full border border-border bg-background/[0.78] p-1.5 text-foreground shadow-[0_14px_30px_-14px_rgba(0,0,0,.45)] backdrop-blur-xl">
            {draft ? (
              <>
                <div className="flex items-center gap-1.5 px-1.5" role="group" aria-label="Note color">
                  {COLOR_NAMES.map((name) => (
                    <button
                      key={name}
                      type="button"
                      className="toc-swatch"
                      aria-label={name}
                      aria-pressed={(draft.color ?? "yellow") === name}
                      tabIndex={editing ? 0 : -1}
                      style={{ background: `linear-gradient(165deg, ${NOTE_COLORS[name][0]}, ${NOTE_COLORS[name][1]})` }}
                      onClick={() => onDraft({ ...draft, color: name })}
                    />
                  ))}
                </div>
                <span className="mx-0.5 h-5 w-px bg-border" aria-hidden />
                <button type="button" className="toc-tool" aria-label="Remove note" title="Remove note" tabIndex={editing ? 0 : -1} onClick={onRemove}>
                  <Trash />
                </button>
                <button type="button" className="toc-tool" aria-label="Cancel" title="Cancel (Esc)" tabIndex={editing ? 0 : -1} onClick={onCancel}>
                  <X />
                </button>
                <button type="button" className="toc-tool toc-primary" tabIndex={editing ? 0 : -1} onClick={onSave}>
                  <Check weight="bold" /> Save
                </button>
              </>
            ) : (
              <>
                <button type="button" className="toc-tool px-3.5 text-[14px] font-medium" tabIndex={editing ? 0 : -1} onClick={onCancel}>
                  Close
                </button>
                <button ref={pinButton} type="button" className="toc-tool toc-primary" tabIndex={editing ? 0 : -1} onClick={onPin}>
                  <PushPin weight="fill" /> Pin a note
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
});

/* ------------------------------------------ component -------------------------------------- */

const STUB_SHAPES = [
  "polygon(0 0,100% 0,100% 62%,96% 38%,91% 78%,86% 44%,80% 92%,74% 50%,69% 70%,63% 36%,57% 88%,50% 46%,44% 76%,38% 40%,31% 96%,25% 52%,19% 72%,12% 38%,6% 84%,0 48%)",
  "polygon(4% 0,100% 0,100% 44%,93% 86%,88% 40%,81% 66%,75% 34%,68% 94%,61% 48%,55% 72%,47% 38%,40% 90%,33% 46%,27% 70%,20% 36%,13% 82%,8% 44%,4% 66%)",
  "polygon(0 0,93% 0,93% 58%,87% 36%,82% 82%,76% 46%,70% 68%,64% 34%,58% 92%,52% 44%,45% 74%,39% 38%,32% 86%,26% 48%,20% 70%,14% 36%,7% 88%,0 52%)",
];

export function TearOffCalendar({
  defaultMonth,
  today,
  notes: notesProp,
  defaultNotes,
  onNotesChange,
  onMonthChange,
  onTear,
  accent = "#ff3d4a",
  locale = "en-US",
  weekStartsOn = 0,
  fontFamily = FONT,
  noteFontFamily = NOTE_FONT,
  loadNoteFont = false,
  className,
  style,
  ...props
}: TearOffCalendarProps) {
  const [now] = React.useState(() => today ?? new Date());
  const [base] = React.useState(() => {
    const d = defaultMonth ?? now;
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const todayKey = keyOfDate(now);
  const names = React.useMemo(() => makeNames(locale), [locale]);

  const [index, setIndex] = React.useState(0);
  const [fallers, setFallers] = React.useState<number[]>([]);
  const [torn, setTorn] = React.useState(0);
  const [entering, setEntering] = React.useState<number | null>(null);
  // ProtonSearch: memory. The sheet under the top one is covered until the top one moves.
  const [topMoving, setTopMoving] = React.useState(false);
  const [picked, setPicked] = React.useState(todayKey);
  const [innerNotes, setInnerNotes] = React.useState<CalendarNotes>(defaultNotes ?? {});
  const notes = notesProp ?? innerNotes;

  const [zoomKey, setZoomKey] = React.useState<string | null>(null);
  const [zoomOpen, setZoomOpen] = React.useState(false);
  const [draft, setDraft] = React.useState<CalendarNote | null>(null);
  const [fresh, setFresh] = React.useState(false);
  const [leaving, setLeaving] = React.useState(false);

  const root = React.useRef<HTMLDivElement>(null);
  const handles = React.useRef(new Map<number, LayerHandle>());
  const queue = React.useRef(0);
  const timers = React.useRef<number[]>([]);
  const later = (fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms);
    timers.current.push(id);
    return id;
  };
  React.useEffect(() => () => timers.current.forEach((id) => window.clearTimeout(id)), []);

  const view = new Date(base.getFullYear(), base.getMonth() + index, 1);
  const vy = view.getFullYear();
  const vm = view.getMonth();
  const monthPrefix = `${vy}-${pad2(vm + 1)}-`;
  const selectedKey = picked.startsWith(monthPrefix) ? picked : todayKey.startsWith(monthPrefix) ? todayKey : keyOf(vy, vm, 1);
  const selectedDay = dayOfKey(selectedKey);
  const selectedWeekday = new Date(vy, vm, selectedDay).getDay();

  // everything the stable callbacks need
  const state = React.useRef({ index, zoomKey, zoomOpen, draft, notes, selectedKey });
  state.current = { index, zoomKey, zoomOpen, draft, notes, selectedKey };
  const outside = React.useRef({ onNotesChange, onMonthChange, onTear, controlled: notesProp !== undefined });
  outside.current = { onNotesChange, onMonthChange, onTear, controlled: notesProp !== undefined };

  // handwriting font
  React.useEffect(() => {
    if (!loadNoteFont || typeof document === "undefined" || document.getElementById("toc-note-font")) return;
    const link = document.createElement("link");
    link.id = "toc-note-font";
    link.rel = "stylesheet";
    link.href = NOTE_FONT_URL;
    document.head.appendChild(link);
  }, [loadNoteFont]);

  const firstRun = React.useRef(true);
  React.useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    outside.current.onMonthChange?.(new Date(base.getFullYear(), base.getMonth() + index, 1));
  }, [index, base]);

  /* ----- tearing and putting back ----- */
  const handleTorn = React.useCallback(
    (idx: number) => {
      if (state.current.index !== idx) return;
      setIndex(idx + 1);
      setTopMoving(false);
      setFallers((list) => (list.includes(idx) ? list : [...list, idx]));
      setTorn((n) => n + 1);
      setEntering(null);
      outside.current.onTear?.(new Date(base.getFullYear(), base.getMonth() + idx, 1));
    },
    [base],
  );
  const handleFallen = React.useCallback((idx: number) => setFallers((list) => list.filter((i) => i !== idx)), []);

  const tearOff = React.useCallback((fast?: boolean) => {
    if (state.current.zoomKey) return;
    handles.current.get(state.current.index)?.tear(fast);
  }, []);
  const putBack = React.useCallback(() => {
    if (state.current.zoomKey) return;
    const target = state.current.index - 1;
    setIndex(target);
    setEntering(target);
    setFallers((list) => list.filter((i) => i !== target));
    setTorn((n) => Math.max(0, n - 1));
  }, []);

  // several months in a row (month ticks, "Today")
  React.useEffect(() => {
    if (!queue.current) return;
    const id = window.setTimeout(() => {
      if (queue.current > 0) {
        queue.current -= 1;
        tearOff(true);
      } else if (queue.current < 0) {
        queue.current += 1;
        putBack();
      }
    }, 95);
    return () => window.clearTimeout(id);
  }, [index, tearOff, putBack]);

  const travel = React.useCallback(
    (delta: number) => {
      if (!delta || state.current.zoomKey || queue.current) return;
      if (Math.abs(delta) > 14) {
        setIndex((i) => i + delta);
        setTorn((n) => Math.max(0, n + delta));
        return;
      }
      if (delta > 0) {
        queue.current = delta - 1;
        tearOff(delta > 1);
      } else {
        queue.current = delta + 1;
        putBack();
      }
    },
    [tearOff, putBack],
  );
  const jumpToMonth = React.useCallback(
    (month: number) => {
      const current = new Date(base.getFullYear(), base.getMonth() + state.current.index, 1);
      travel(month - current.getMonth());
    },
    [base, travel],
  );
  const goToday = () => {
    setPicked(todayKey);
    travel((now.getFullYear() - vy) * 12 + (now.getMonth() - vm));
  };

  /* ----- notes ----- */
  const openDay = React.useCallback((key: string, pin?: boolean) => {
    if (state.current.zoomKey || queue.current) return;
    const existing = state.current.notes[key];
    setPicked(key);
    setZoomKey(key);
    setZoomOpen(true);
    setLeaving(false);
    setDraft(existing ? { ...existing } : pin ? { text: "", color: "yellow" } : null);
    setFresh(!existing && !!pin);
  }, []);
  const onDay = React.useCallback((key: string) => openDay(key), [openDay]);

  const closeZoom = React.useCallback((save: boolean) => {
    const { zoomKey: key, zoomOpen: open, draft: current, notes: all } = state.current;
    if (!key || !open) return;
    if (save) {
      const next = { ...all };
      if (current) next[key] = { text: current.text.trim(), color: current.color ?? "yellow" };
      else delete next[key];
      const changed = JSON.stringify(next[key] ?? null) !== JSON.stringify(all[key] ?? null);
      if (changed) {
        if (!outside.current.controlled) setInnerNotes(next);
        outside.current.onNotesChange?.(next);
      }
      if (current) setDraft(next[key]);
    } else {
      setDraft(all[key] ? { ...all[key] } : null);
    }
    setZoomOpen(false);
    setFresh(false);
    setLeaving(false);
    later(() => {
      setZoomKey(null);
      setDraft(null);
      root.current?.querySelector<HTMLElement>(`[data-toc-day="${key}"]`)?.focus({ preventScroll: true });
    }, 740);
  }, []);
  const onSave = React.useCallback(() => closeZoom(true), [closeZoom]);
  const onCancel = React.useCallback(() => closeZoom(false), [closeZoom]);
  const onPin = React.useCallback(() => {
    if (!state.current.zoomOpen || state.current.draft) return;
    setDraft({ text: "", color: "yellow" });
    setFresh(true);
  }, []);
  const onRemove = React.useCallback(() => {
    if (!state.current.draft) return;
    setLeaving(true);
    setFresh(false);
    later(() => {
      setDraft(null);
      setLeaving(false);
    }, 300);
  }, []);
  const onDraft = React.useCallback((note: CalendarNote) => setDraft(note), []);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    props.onKeyDown?.(e);
    if (e.key === "Escape" && zoomKey && zoomOpen) {
      e.preventDefault();
      closeZoom(false);
    }
  };

  /* ----- derived ----- */
  const monthNotes = Object.keys(notes)
    .filter((key) => key.startsWith(monthPrefix))
    .sort()
    .map((key) => ({ key, day: dayOfKey(key), note: notes[key] }));
  const onTodayView = todayKey.startsWith(monthPrefix);
  const layers = Array.from(new Set([...fallers.filter((i) => i < index), index, index + 1]));
  const stubs = Math.min(torn, STUB_SHAPES.length);

  return (
    <div
      {...props}
      ref={root}
      onKeyDown={onKeyDown}
      className={cn("toc-root @container relative mx-auto w-full max-w-[880px] select-none rounded-[34px] border border-border bg-muted p-2.5 text-foreground shadow-[0_40px_80px_-50px_rgba(0,0,0,.5)] @min-[760px]:p-3", className)}
      style={{ fontFamily, ["--toc-accent" as string]: accent, ["--toc-note-font" as string]: noteFontFamily, ...style }}
    >
      <style>{STYLES}</style>
      <div className="grid gap-2.5 @min-[760px]:grid-cols-[minmax(0,292px)_minmax(0,1fr)] @min-[760px]:gap-3">
        {/* side panel */}
        <aside
          className="relative flex flex-col overflow-hidden rounded-[25px] p-4 text-white @min-[760px]:p-5"
          style={{ background: `linear-gradient(162deg, color-mix(in srgb, ${accent} 86%, #fff) 0%, ${accent} 44%, color-mix(in srgb, ${accent} 76%, #000) 100%)`, boxShadow: "inset 0 1px 0 rgba(255,255,255,.28), inset 0 0 0 1px rgba(255,255,255,.08)" }}
        >
          <span aria-hidden className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full" style={{ background: "radial-gradient(closest-side, rgba(255,255,255,.3), rgba(255,255,255,0))" }} />
          <div className="relative flex h-7 items-center justify-between text-[11.5px] font-semibold uppercase tracking-[.16em] text-white/[0.85]">
            <span>
              {names.monthsShort[vm]} {vy}
            </span>
            {!onTodayView && (
              <button type="button" onClick={goToday} className="toc-side-btn rounded-full bg-white/[0.15] px-3 py-1 text-[11.5px] font-semibold normal-case tracking-normal text-white">
                Today
              </button>
            )}
          </div>

          <div className="relative mt-1 flex items-center gap-4 @min-[760px]:mt-5 @min-[760px]:flex-col @min-[760px]:gap-0">
            <div key={selectedKey} className="toc-big text-[84px] @min-[760px]:text-[136px]">
              {selectedDay}
            </div>
            <div className="min-w-0 @min-[760px]:mt-3 @min-[760px]:text-center">
              <p className="truncate text-[17px] font-medium uppercase tracking-[.2em] @min-[760px]:text-[18px]">{names.weekdaysLong[selectedWeekday]}</p>
              <p className="mt-0.5 text-[12.5px] text-white/75 @min-[760px]:hidden">{onTodayView && selectedKey === todayKey ? "Today" : names.monthsLong[vm]} · {monthNotes.length} pinned</p>
            </div>
          </div>

          <div className="relative mt-auto hidden pt-5 @min-[760px]:block">
            <p className="text-[13.5px] font-semibold">Pinned notes</p>
            {monthNotes.length ? (
              <ul className="mt-1.5 space-y-0.5">
                {monthNotes.slice(0, 3).map(({ key, day, note }) => (
                  <li key={key}>
                    <button type="button" onClick={() => openDay(key)} className="toc-side-btn -mx-1.5 flex w-[calc(100%+12px)] items-center gap-2 rounded-lg px-1.5 py-1 text-left text-[12.5px] text-white/90">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-[2px]" style={{ background: NOTE_COLORS[note.color ?? "yellow"][1], boxShadow: "0 1px 2px rgba(0,0,0,.25)" }} />
                      <span className="w-5 shrink-0 font-semibold tabular-nums">{pad2(day)}</span>
                      <span className="truncate italic">{note.text || "Empty note"}</span>
                    </button>
                  </li>
                ))}
                {monthNotes.length > 3 && <li className="px-0 pt-0.5 text-[12px] text-white/[0.65]">+{monthNotes.length - 3} more</li>}
              </ul>
            ) : (
              <p className="mt-1.5 text-[12.5px] italic text-white/70">Nothing pinned in {names.monthsLong[vm]} yet.</p>
            )}
          </div>

          <button
            type="button"
            onClick={() => openDay(selectedKey, true)}
            className="toc-side-btn relative mt-3 flex items-center justify-between rounded-none border-b border-white/70 pb-2 pt-1 text-left text-[13.5px] italic text-white @min-[760px]:mt-4"
            style={{ background: "transparent" }}
          >
            {notes[selectedKey] ? "Edit the note" : "Pin a note"} on the {selectedDay}
            <span className="grid h-6 w-6 place-items-center rounded-full border border-white/90 text-[12px] not-italic">
              <Plus weight="bold" />
            </span>
          </button>
        </aside>

        {/* pad */}
        <div className="relative pb-3 pr-2">
          <div className="relative isolate h-[404px] @min-[760px]:h-[478px]">
            {[4, 3, 2, 1].map((i) => (
              <span
                key={i}
                aria-hidden
                className="absolute inset-x-0 bottom-0 top-3 rounded-[3px] border border-border bg-card"
                style={{ transform: `translate(${i * 1.9}px, ${i * 3}px) rotate(${i % 2 ? 0.22 : -0.16}deg)`, boxShadow: i === 4 ? "0 14px 22px -12px rgba(0,0,0,.4)" : undefined }}
              />
            ))}

            {layers.map((idx) => {
              const m = new Date(base.getFullYear(), base.getMonth() + idx, 1);
              const role: Role = idx < index ? "falling" : idx === index ? "top" : "under";
              const isTop = role === "top";
              return (
                <SheetLayer
                  key={idx}
                  ref={(h) => {
                    if (h) handles.current.set(idx, h);
                    else handles.current.delete(idx);
                  }}
                  idx={idx}
                  role={role}
                  enter={entering === idx}
                  hint={idx === 0}
                  locked={!!zoomKey}
                  stubShape={STUB_SHAPES[torn % STUB_SHAPES.length]}
                  loose={<SheetFace year={m.getFullYear()} month={m.getMonth()} weekStartsOn={weekStartsOn} names={names} todayKey={todayKey} selectedKey={isTop ? selectedKey : ""} notes={notes} interactive={false} zoomKey={null} zoomOpen={false} draft={null} fresh={false} leaving={false} onDay={onDay} onJump={jumpToMonth} onDraft={onDraft} onPin={onPin} onSave={onSave} onCancel={onCancel} onRemove={onRemove} />}
                  onTorn={handleTorn}
                  onFallen={handleFallen}
                  onMoving={isTop ? setTopMoving : undefined}
                >
                  {role === "under" && !topMoving ? null : (
                  <SheetFace
                    year={m.getFullYear()}
                    month={m.getMonth()}
                    weekStartsOn={weekStartsOn}
                    names={names}
                    todayKey={todayKey}
                    selectedKey={isTop ? selectedKey : ""}
                    notes={notes}
                    interactive={isTop && !zoomKey}
                    zoomKey={isTop ? zoomKey : null}
                    zoomOpen={isTop && zoomOpen}
                    draft={isTop ? draft : null}
                    fresh={isTop && fresh}
                    leaving={isTop && leaving}
                    onDay={onDay}
                    onJump={jumpToMonth}
                    onDraft={onDraft}
                    onPin={onPin}
                    onSave={onSave}
                    onCancel={onCancel}
                    onRemove={onRemove}
                  />
                  )}
                </SheetLayer>
              );
            })}

            {/* what is left of the sheets that were torn off */}
            <div aria-hidden className="pointer-events-none absolute inset-x-0" style={{ top: STRIP - 2, height: STUB_H, zIndex: 22, filter: "drop-shadow(0 1px 1px rgba(0,0,0,.3))" }}>
              {Array.from({ length: stubs }, (_, i) => (
                <span key={i} className="absolute inset-0 bg-card" style={{ clipPath: STUB_SHAPES[i], opacity: 1 - i * 0.12 }} />
              ))}
            </div>

            {/* binding */}
            <div
              className="absolute inset-x-0 top-0 flex items-center justify-between rounded-t-[11px] px-2"
              style={{ height: STRIP, zIndex: 25, background: `linear-gradient(180deg, color-mix(in srgb, ${accent} 84%, #fff), ${accent} 55%, color-mix(in srgb, ${accent} 80%, #000))`, boxShadow: "inset 0 1px 0 rgba(255,255,255,.4), 0 2px 4px rgba(0,0,0,.22)" }}
            >
              <button type="button" className="toc-strip-btn" aria-label="Put the last sheet back" title="Put the last sheet back" disabled={!!zoomKey} onClick={() => putBack()}>
                <CaretLeft weight="bold" />
              </button>
              <span aria-hidden className="flex items-center gap-10 @min-[760px]:gap-16">
                {[0, 1].map((i) => (
                  <span key={i} className="h-2.5 w-2.5 rounded-full" style={{ background: "radial-gradient(circle at 35% 30%, #fff, #c9ccd3 45%, #7d818a)", boxShadow: "0 1px 1.5px rgba(0,0,0,.4)" }} />
                ))}
              </span>
              <button type="button" className="toc-strip-btn" aria-label="Tear off this month" title="Tear off this month" disabled={!!zoomKey} onClick={() => tearOff()}>
                <CaretRight weight="bold" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default TearOffCalendar;
