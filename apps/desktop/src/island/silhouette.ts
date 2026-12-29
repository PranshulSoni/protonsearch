// The island's outline where it is part of the screen edge: shoulders flowing out of the edge,
// straight sides and round outer corners. Written once, for every edge and corner, for the page
// (a CSS shape around the surface) and for the resting tab (a canvas).

/** The edge the island grows out of; two of them in a corner. */
export type Edge = "top" | "bottom" | "left" | "right" | "top_left" | "top_right" | "bottom_left" | "bottom_right";

export const EDGES: Edge[] = ["left", "right", "top", "bottom", "top_left", "top_right", "bottom_left", "bottom_right"];

/** How far a shoulder reaches beside the surface: --s in island.css. */
export const SHOULDER = 26;

/** The closed island: a slim bar along its edge, or around its corner. Without its shoulders; the same as size() in src-tauri/src/orb.rs. */
export function tabSize(edge: Edge): { width: number; height: number } {
  if (edge.includes("_")) return { width: 24, height: 24 };
  return edge === "top" || edge === "bottom" ? { width: 104, height: 9 } : { width: 9, height: 104 };
}

/** The line on the bar, 3 px thick, as an SVG path in a box of tabSize(). */
export function barLine(edge: Edge): string {
  const { width, height } = tabSize(edge);
  if (edge.includes("_")) {
    // Follows the round outer corner.
    const [x, y] = [edge.includes("left") ? 0 : width, edge.includes("top") ? 0 : height];
    const [dx, dy] = [x ? -1 : 1, y ? -1 : 1];
    const at = (along: number, down: number) => `${x + dx * along} ${y + dy * down}`;
    return `M${at(17.5, 5)} L${at(17.5, 9)} Q${at(17.5, 17.5)} ${at(9, 17.5)} L${at(5, 17.5)}`;
  }
  // 4.5 px from the edge.
  if (edge === "top" || edge === "bottom") return `M${width / 2 - 18.5} 4.5 h37`;
  return `M4.5 ${height / 2 - 18.5} v37`;
}

/** s: the shoulder. sy: its depth, less when the surface is low. r: the corner. ry: its depth. */
type Length = "s" | "sy" | "r" | "ry";
type Offset = Partial<Record<Length, number>>;
/** From the near side of its axis, or from the far one. */
type At = [offset: Offset, far?: boolean];
type Point = [At, At];
type Step = Point[]; // One point: a line there. Three: a curve.

// Seen from the top edge. Every curve is a Bezier with long handles, so it eases in and out
// instead of starting abruptly like a circular corner.
const flip = ([[x, far], y]: Point): Point => [[x, !far], y];
const HALF: Point[] = [
  [[{}], [{}]],
  [[{ s: 0.68 }], [{}]],
  [[{ s: 1 }], [{ sy: 0.32 }]],
  [[{ s: 1 }], [{ sy: 1 }]],
  [[{ s: 1 }], [{ ry: 1 }, true]],
  [[{ s: 1 }], [{ ry: 0.36 }, true]],
  [[{ s: 1, r: 0.36 }], [{}, true]],
  [[{ s: 1, r: 1 }], [{}, true]],
];
const OTHER = HALF.map(flip).reverse();
const EDGE: Step[] = [[HALF[0]], HALF.slice(1, 4), [HALF[4]], HALF.slice(5), [OTHER[0]], OTHER.slice(1, 4), [OTHER[4]], OTHER.slice(5)];

// Seen from the top left corner.
const CORNER: Step[] = [
  [[[{}], [{}]]],
  [[[{}, true], [{}]]],
  [[[{ s: 0.68 }, true], [{}]], [[{ s: 1 }, true], [{ sy: 0.32 }]], [[{ s: 1 }, true], [{ sy: 1 }]]],
  [[[{ s: 1 }, true], [{ s: 1, ry: 1 }, true]]],
  [[[{ s: 1 }, true], [{ s: 1, ry: 0.36 }, true]], [[{ s: 1, r: 0.36 }, true], [{ s: 1 }, true]], [[{ s: 1, r: 1 }, true], [{ s: 1 }, true]]],
  [[[{ sy: 1 }], [{ s: 1 }, true]]],
  [[[{ sy: 0.32 }], [{ s: 1 }, true]], [[{}], [{ s: 0.68 }, true]], [[{}], [{}, true]]],
];

function outline(edge: Edge): Step[] {
  const corner = edge.includes("_");
  const turn = (point: Point): Point => {
    const [x, y]: Point = !corner && (edge === "left" || edge === "right") ? [point[1], point[0]] : point;
    return [edge.includes("right") ? [x[0], !x[1]] : x, edge.includes("bottom") ? [y[0], !y[1]] : y];
  };
  return (corner ? CORNER : EDGE).map((step) => step.map(turn));
}

/** As a clip-path that follows the element's size and its --s, --sy, --island-r and --ry. */
export function silhouetteCss(edge: Edge): string {
  const at = ([offset, far]: At) => {
    const sum = Object.entries(offset).map(([name, share]) => `var(--${name === "r" ? "island-r" : name}) * ${share}`).join(" + ");
    return far ? (sum ? `calc(100% - (${sum}))` : "100%") : sum ? `calc(${sum})` : "0px";
  };
  const point = ([x, y]: Point) => `${at(x)} ${at(y)}`;
  const [[start], ...steps] = outline(edge);
  return `shape(from ${point(start)}, ${steps.map((s) => (s.length === 1 ? `line to ${point(s[0])}` : `curve to ${point(s[2])} with ${point(s[0])} / ${point(s[1])}`)).join(", ")}, close)`;
}

/** The same on a canvas, with the surface's top left corner at x, y. */
export function drawSilhouette(ctx: CanvasRenderingContext2D, edge: Edge, x: number, y: number, width: number, height: number, r: number, s = SHOULDER) {
  const sides = edge === "left" || edge === "right";
  const corner = edge.includes("_");
  // The box around it, shoulders included.
  const [left, right] = sides ? [0, 0] : [corner && edge.includes("left") ? 0 : s, corner && edge.includes("right") ? 0 : s];
  const [above, below] = sides ? [s, s] : [corner && edge.includes("bottom") ? s : 0, corner && edge.includes("top") ? s : 0];
  const box = [width + left + right, height + above + below];
  const at = ([offset, far]: At, axis: 0 | 1) => {
    const lengths = { s, sy: Math.min(s, box[axis] * 0.42), r, ry: Math.min(r, box[axis] * 0.58) };
    const sum = Object.entries(offset).reduce((total, [name, share]) => total + lengths[name as Length] * share, 0);
    return [x - left, y - above][axis] + (far ? box[axis] - sum : sum);
  };
  const [[start], ...steps] = outline(edge);
  ctx.beginPath();
  ctx.moveTo(at(start[0], 0), at(start[1], 1));
  for (const step of steps) {
    const [a, b, c] = step.map((p) => [at(p[0], 0), at(p[1], 1)]);
    if (b) ctx.bezierCurveTo(a[0], a[1], b[0], b[1], c[0], c[1]);
    else ctx.lineTo(a[0], a[1]);
  }
  ctx.closePath();
}
