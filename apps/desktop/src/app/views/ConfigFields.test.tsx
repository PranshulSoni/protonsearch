import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { ConfigField, PluginInfo } from "../../bridge/types";
import { ConfigFields } from "./ConfigFields";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
afterEach(async () => act(async () => root.unmount()));

const FIELDS: ConfigField[] = [
  { key: "units", label: "Units", type: "choice", options: ["Metric", "Imperial"], default: "Metric", group: "Display" },
  { key: "days", label: "Days", type: "many", options: ["Mon", "Tue", "Wed"], default: [], group: "Display" },
  { key: "alarm", label: "Alarm", type: "boolean", default: false },
  { key: "at", label: "Alarm time", type: "time", default: "09:00", showIf: { alarm: true } },
  { key: "names", label: "Names", type: "list", default: [] },
  { key: "apiKey", label: "API key", type: "secret", default: "" },
];

async function render(config: Record<string, unknown>) {
  const save = vi.fn().mockResolvedValue(true);
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const plugin = { manifest: { config: FIELDS }, config } as unknown as PluginInfo;
  await act(async () => root.render(<ConfigFields plugin={plugin} onSave={save} />));
  const field = <T extends HTMLElement>(label: string) => container.querySelector<T>(`[aria-label="${label}"]`);
  return { container, save, field };
}

it("groups the settings, hides the ones that don't apply and saves each kind", async () => {
  const { container, save, field } = await render({ units: "Metric", days: ["Wed"], alarm: false, at: "09:00", names: ["a"], apiKey: "k" });
  expect([...container.querySelectorAll("h2")].map((title) => title.textContent)).toEqual(["Display", "Settings"]);
  expect(field("Alarm time")).toBeNull();
  expect(field<HTMLInputElement>("API key")!.type).toBe("password");
  const press = (text: string) => act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent === text)!.click());
  await press("Imperial");
  await press("Mon");
  expect(save.mock.calls).toEqual([[{ units: "Imperial" }], [{ days: ["Mon", "Wed"] }]]);
  const names = field<HTMLTextAreaElement>("Names")!;
  await act(async () => {
    names.focus();
    names.value = "a\n\n b ";
    names.blur();
  });
  expect(save).toHaveBeenLastCalledWith({ names: ["a", "b"] });
  // Going back to the original settings keeps the key.
  await press("Back to the original settings");
  expect(save).toHaveBeenLastCalledWith({ days: [], names: [] });
});

it("shows a setting once the one it depends on is on", async () => {
  const { field } = await render({ units: "Metric", days: [], alarm: true, at: "09:00", names: [], apiKey: "" });
  expect(field<HTMLInputElement>("Alarm time")!.type).toBe("time");
});
