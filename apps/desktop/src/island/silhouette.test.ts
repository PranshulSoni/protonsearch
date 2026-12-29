import { expect, it } from "vitest";
import rust from "../../src-tauri/src/orb.rs?raw";
import { drawSilhouette, EDGES, SHOULDER, silhouetteCss, tabSize, type Edge } from "./silhouette";

/** Every point the outline goes through, for a 100 x 60 surface at 0, 0. */
function points(edge: Edge) {
  const all: [number, number][] = [];
  const ctx = {
    beginPath: () => undefined,
    closePath: () => undefined,
    moveTo: (x: number, y: number) => all.push([x, y]),
    lineTo: (x: number, y: number) => all.push([x, y]),
    bezierCurveTo: (...p: number[]) => all.push([p[4], p[5]]),
  };
  drawSilhouette(ctx as unknown as CanvasRenderingContext2D, edge, 0, 0, 100, 60, 20);
  return all;
}

it("grows out of its edges, with shoulders only along them", () => {
  for (const edge of EDGES) {
    const [xs, ys] = [0, 1].map((axis) => points(edge).map((p) => p[axis]));
    const along = edge === "left" || edge === "right" ? [0, 0] : [edge.includes("left") ? 0 : SHOULDER, edge.includes("right") ? 0 : SHOULDER];
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([along[0] && -along[0], 100 + along[1]]);
    const across = edge === "top" || edge === "bottom" ? [0, 0] : [edge.includes("top") ? 0 : SHOULDER, edge.includes("bottom") ? 0 : SHOULDER];
    expect([Math.min(...ys), Math.max(...ys)]).toEqual([across[0] && -across[0], 60 + across[1]]);
    expect(silhouetteCss(edge)).not.toMatch(/undefined|NaN/);
  }
});

it("agrees with the shell", () => {
  for (const [edge, rule] of [["top", "(0, _)"], ["left", "(_, 0)"], ["top_left", "_"]] as const) {
    const { width, height } = tabSize(edge);
    expect(rust).toContain(`${rule} => (${width}.0, ${height}.0)`);
  }
  expect(rust).toContain(`"back", ${EDGES.map((edge) => `"${edge}"`).join(", ")}, "bar"]`);
});
