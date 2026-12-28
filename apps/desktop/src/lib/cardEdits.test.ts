import { describe, expect, it } from "vitest";
import { cardEditCss } from "./cardEdits";

describe("cardEditCss", () => {
  it("keeps the styles inside their card and picks a readable text colour for the accent", () => {
    const css = cardEditCss("weather", { accent: "#ffd400", hide: ["details"], css: "h2 { font-size: 20px }" });
    expect(css.startsWith('@scope (.island-card-slot[data-card="weather"]) {')).toBe(true);
    expect(css).toContain("--ps-on-hi: #0b0b0d");
    expect(css).toContain('[data-part="details"] { display: none }');
    expect(css).toContain("h2 { font-size: 20px }");
    expect(cardEditCss("weather", { accent: "#1a3a8a" })).toContain("--ps-on-hi: #ffffff");
  });
});
