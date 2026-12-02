import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown } from "./Markdown";

describe("Markdown", () => {
  it("renders markdown, tables and math but no raw HTML", () => {
    const html = renderToStaticMarkup(<Markdown text={"**bold** $x^2$\n\n| a |\n|---|\n| 1 |\n\n<script>x</script>"} />);
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("katex");
    expect(html).toContain("<table");
    expect(html).not.toContain("<script>");
  });
});
