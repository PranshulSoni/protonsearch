import { expect, it } from "vitest";
import { dollars, modelName } from "./payAsYouGo";

it("names models the way people say them", () => {
  expect(modelName("openrouter/~anthropic/claude-haiku-latest")).toBe("Claude Haiku");
  expect(modelName("opencode/claude-haiku-5-5")).toBe("Claude Haiku 5.5");
  expect(modelName("opencode-go/deepseek-v4.1-flash")).toBe("DeepSeek V4.1 Flash");
  expect(modelName("gpt-6.2-sol")).toBe("GPT 6.2 Sol");
});

it("never shows a small cost as nothing", () => {
  expect(dollars(0)).toBe("$0.00");
  expect(dollars(0.004)).toBe("under $0.01");
  expect(dollars(1.5)).toBe("$1.50");
});
