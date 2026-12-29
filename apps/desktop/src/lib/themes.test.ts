import { describe, expect, it } from "vitest";
import builtin from "../../src-tauri/plugins/themes.json";
import type { Theme } from "../bridge/types";
import { contrast, isLight, readable, themeColors, themeCss, themeSurface } from "./themes";

const make = (background: string[], text: string, accent: string): Theme => ({ id: "x", name: "X", background, text, accent });

describe("themes", () => {
  it("keeps text and accents readable whatever colours are picked", () => {
    const wild = [
      make(["#ffff00"], "#ffffff", "#ffff66"),
      make(["#000000", "#ffffff"], "#808080", "#808080"),
      make(["#7f7f7f"], "#7f7f7f", "#7f7f7f"),
      make(["#ff0000", "#00ff00", "#0000ff"], "#ff00ff", "#00ffff"),
    ];
    for (const theme of [...(builtin as Theme[]), ...wild]) {
      const colors = themeColors(theme);
      for (const background of colors.backgrounds) {
        expect(contrast(colors.text, background), `${theme.name} text`).toBeGreaterThanOrEqual(5.9);
        for (const small of [colors.text2, colors.text3, colors.accent, colors.cardAccent("#ff6b7f")]) {
          expect(contrast(small, background), `${theme.name} ${small} on ${background}`).toBeGreaterThanOrEqual(4.5);
        }
      }
      expect(contrast(colors.onAccent, colors.accent)).toBeGreaterThanOrEqual(4.5);
      expect(themeCss(theme)).not.toMatch(/undefined|NaN/);
    }
  });

  it("leaves a colour alone when it already works, and tells light from dark", () => {
    expect(readable("#ffffff", ["#000000"], 7)).toBe("#ffffff");
    expect(isLight(make(["#f7f2e7"], "#000000", "#000000"))).toBe(true);
    expect(isLight(make(["#0b1030"], "#ffffff", "#ffffff"))).toBe(false);
    expect(themeSurface(make(["#0b1030"], "#ffffff", "#ffffff"), "0.5")).toBe("linear-gradient(rgba(11, 16, 48, 0.5), rgba(11, 16, 48, 0.5))");
  });
});
