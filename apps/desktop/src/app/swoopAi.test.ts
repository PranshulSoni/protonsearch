import { expect, it } from "vitest";
import type { AiSource } from "../bridge/types";
import { describeSource, levelFor, modelName, sortModels, sourceLogo } from "./swoopAi";

it("names models the way people say them", () => {
  expect(modelName("claude-code/opus")).toBe("Claude Opus");
  expect(modelName("gemini-cli/flash-lite")).toBe("Gemini Flash Lite");
  expect(modelName("openrouter/~anthropic/claude-haiku-latest")).toBe("Claude Haiku");
  expect(modelName("opencode/claude-haiku-5-5")).toBe("Claude Haiku 5.5");
  expect(modelName("opencode-go/deepseek-v4.1-flash")).toBe("DeepSeek V4.1 Flash");
  expect(modelName("codex/gpt-6.2-sol")).toBe("GPT 6.2 Sol");
});

it("puts the newest version of each model first", () => {
  const ids = ["a/claude-opus-5", "a/claude-sonnet-4-5", "a/claude-sonnet-5", "a/claude-sonnet-5-5", "a/glm-5", "a/glm-5.2"];
  expect(sortModels(ids.map((id) => ({ id, detail: null, levels: [] }))).map((one) => one.id)).toEqual(["a/claude-opus-5", "a/claude-sonnet-5-5", "a/claude-sonnet-5", "a/claude-sonnet-4-5", "a/glm-5.2", "a/glm-5"]);
});

it("keeps the reasoning level only when the next model has it", () => {
  expect(levelFor(["low", "high", "max"], "max")).toBe("max");
  expect(levelFor(["low", "high"], "ultra")).toBe("low");
  expect(levelFor(["high"], null)).toBe("high");
  expect(levelFor([], "high")).toBeNull();
});

it("says what each connection needs", () => {
  const source = (rest: Partial<AiSource>): AiSource => ({ id: "codex", name: "Codex", state: "off", app: true, fromEnv: false, site: null, models: [], ...rest });
  expect(describeSource(source({}), null).button).toBe("Connect");
  expect(describeSource(source({ state: "sign_in" }), null).button).toBe("Sign in");
  expect(describeSource(source({ state: "sign_in" }), "signing_in").button).toBe("Cancel");
  expect(describeSource(source({ state: "not_installed" }), null).button).toBe("Get");
  expect(describeSource(source({ state: "connected" }), null).button).toBe("Disconnect");
  expect(describeSource(source({ app: false, state: "connected" }), null).button).toBe("Set up");
  expect(describeSource(source({ app: false, state: "connected", fromEnv: true, models: [{ id: "a/b", detail: null, levels: [] }] }), null)).toEqual({ detail: "From this PC's environment", button: null });
  expect(sourceLogo("gemini-cli")).toBeTruthy();
  expect(sourceLogo("nobody")).toBeUndefined();
});
