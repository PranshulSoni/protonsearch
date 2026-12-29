// The pictures of the resting orb. It is a native window without a page (src-tauri/src/orb.rs),
// so the island draws them in its theme and hands them over.

import { api } from "../bridge/api";
import type { Theme } from "../bridge/types";
import { CARD_FONTS } from "../lib/cardEdits";
import type { IslandLook } from "../lib/islandLook";
import { themeColors, themeRound } from "../lib/themes";
import { ORB } from "./islandDims";
import { barLine, drawSilhouette, EDGES, SHOULDER, tabSize, type Edge } from "./silhouette";

export const LOGO = "/brand/transparent-p-128.png";

const load = (src: string) =>
  new Promise<HTMLImageElement>((done, fail) => {
    const image = new Image();
    image.onload = () => done(image);
    image.onerror = fail;
    image.src = src;
  });

interface Face {
  name: "rest" | "held" | "back";
  /** Room around it for the shadow. */
  pad: number;
  grow?: number;
  label?: string;
}

const FACES: Face[] = [
  { name: "rest", pad: 18 },
  { name: "held", pad: 30, grow: 1.12 },
  { name: "back", pad: 30, label: "Back to the top" },
];

/** One face on a canvas: a ball, or a pill with words. */
export function drawFace({ pad, grow = 1, label }: Face, theme: Theme | null, look: Pick<IslandLook, "glass" | "liquidGlassLevel">, logo: CanvasImageSource, unit: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  const font = `600 14px ${theme?.font ? CARD_FONTS[theme.font] : '"Inter Variable", "Segoe UI", sans-serif'}`;
  ctx.font = font;
  const height = ORB * grow;
  const width = label ? height + ctx.measureText(label).width + 18 : height;
  canvas.width = Math.ceil((width + pad * 2) * unit);
  canvas.height = Math.ceil((height + pad * 2) * unit);
  ctx.scale(unit, unit);
  const colors = theme ? themeColors(theme) : null;
  const round = (height / 2) * Math.max(themeRound(theme), 0.35);
  const shape = (inset: number) => {
    ctx.beginPath();
    ctx.roundRect(pad + inset, pad + inset, width - inset * 2, height - inset * 2, Math.max(0, (label ? round : height / 2) - inset));
  };

  ctx.globalAlpha = look.glass ? 0.2 + (look.liquidGlassLevel / 100) * 0.76 : 1;
  const fill = ctx.createLinearGradient(pad, pad, pad + width, pad + height);
  const stops = colors?.backgrounds ?? (look.glass ? ["#1a1d24", "#0a0c10"] : ["#0d0d0f", "#000000"]);
  stops.forEach((color, at) => fill.addColorStop(stops.length > 1 ? at / (stops.length - 1) : 0, color));
  ctx.fillStyle = fill;
  ctx.save();
  ctx.shadowColor = theme?.glow ? `${theme.glow}aa` : "rgba(0, 0, 0, 0.45)";
  ctx.shadowBlur = pad * 0.6 * unit;
  ctx.shadowOffsetY = pad * 0.18 * unit;
  shape(0);
  ctx.fill();
  ctx.restore();
  ctx.globalAlpha = 1;

  // Light from above, and a bright rim: it reads as a ball on any desktop.
  const shine = ctx.createRadialGradient(pad + width * 0.4, pad, 0, pad + width * 0.4, pad, height);
  shine.addColorStop(0, "rgba(255, 255, 255, 0.22)");
  shine.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = shine;
  shape(0);
  ctx.fill();
  const rim = ctx.createLinearGradient(0, pad, 0, pad + height);
  rim.addColorStop(0, colors?.light ? "rgba(255, 255, 255, 0.95)" : "rgba(255, 255, 255, 0.42)");
  rim.addColorStop(1, colors?.light ? "rgba(0, 0, 0, 0.14)" : "rgba(255, 255, 255, 0.1)");
  ctx.strokeStyle = rim;
  ctx.lineWidth = 1;
  shape(0.5);
  ctx.stroke();

  const size = 34 * grow;
  const inset = (height - size) / 2;
  ctx.drawImage(logo, pad + inset, pad + inset, size, size);
  if (label) {
    ctx.font = font;
    ctx.fillStyle = colors?.text ?? "#f5f5f7";
    ctx.textBaseline = "middle";
    ctx.fillText(label, pad + height - 4, pad + height / 2 + 0.5);
  }
  return canvas;
}

/** The closed island at an edge: a slim bar growing out of it, with a line to grip. Flat, like the notch. */
export function drawTab(edge: Edge, theme: Theme | null, look: Pick<IslandLook, "glass" | "liquidGlassLevel">, unit: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  const { width, height } = tabSize(edge);
  // Room for the shoulders and the shadow.
  const pad = SHOULDER + 14;
  canvas.width = Math.ceil((width + pad * 2) * unit);
  canvas.height = Math.ceil((height + pad * 2) * unit);
  ctx.scale(unit, unit);
  // Nothing past the edge: that is the taskbar, or another monitor.
  const [left, top] = [edge.includes("left") ? pad : 0, edge.includes("top") ? pad : 0];
  ctx.beginPath();
  ctx.rect(left, top, width + pad * 2 - left - (edge.includes("right") ? pad : 0), height + pad * 2 - top - (edge.includes("bottom") ? pad : 0));
  ctx.clip();

  const fill = ctx.createLinearGradient(pad, pad, pad + width, pad + height);
  const stops = theme ? themeColors(theme).backgrounds : [look.glass ? "#0a0c10" : "#000000"];
  stops.forEach((color, at) => fill.addColorStop(stops.length > 1 ? at / (stops.length - 1) : 0, color));
  ctx.fillStyle = fill;
  ctx.save();
  ctx.globalAlpha = look.glass ? 0.12 + (look.liquidGlassLevel / 100) * 0.8 : 1;
  ctx.shadowColor = theme?.glow ? `${theme.glow}80` : "rgba(0, 0, 0, 0.3)";
  ctx.shadowBlur = 18 * unit;
  ctx.shadowOffsetY = 6 * unit;
  drawSilhouette(ctx, edge, pad, pad, width, height, edge.includes("_") ? 14 : 4.5, edge.includes("_") ? 10 : SHOULDER);
  ctx.fill();
  ctx.restore();
  // Seen on a black desktop too.
  ctx.globalAlpha = 0.7;
  ctx.strokeStyle = theme ? themeColors(theme).text : "#f5f5f7";
  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  ctx.translate(pad, pad);
  ctx.stroke(new Path2D(barLine(edge)));
  return canvas;
}

/** Sends the shell its pictures. Returns the resting ball without its shadow, for the island to turn into. */
export async function sendOrbFaces(theme: Theme | null, look: IslandLook): Promise<string> {
  const logo = await load(LOGO);
  await document.fonts.ready;
  const unit = Math.max(1, window.devicePixelRatio);
  const ball = drawFace({ name: "rest", pad: 0 }, theme, look, logo, unit).toDataURL();
  const pictures = [...FACES.map((face) => [face.name, drawFace(face, theme, look, logo, unit)] as const), ...EDGES.map((edge) => [edge, drawTab(edge, theme, look, unit)] as const)];
  for (const [name, canvas] of pictures) {
    const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
    let text = "";
    for (let at = 0; at < data.length; at += 32768) text += String.fromCharCode(...data.subarray(at, at + 32768));
    await api.orbFace(name, canvas.width, canvas.height, unit, btoa(text));
  }
  return ball;
}
