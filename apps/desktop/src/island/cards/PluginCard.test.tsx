import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import kit from "../../../src-tauri/plugins/card-kit.html?raw";
import type { PluginInfo } from "../../bridge/types";
import { PluginCard } from "./PluginCard";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The frame keeps a swipe made on it to itself, so without this no swipe leads past a plugin's card.
it("passes swipes and the island's keys on from the plugin's frame", async () => {
  expect(kit).toContain('tell("swipe"');
  const plugin = { manifest: { id: "unit-converter", name: "Unit Converter", card: "card.html" }, config: {}, enabled: true } as unknown as PluginInfo;
  const swiped = vi.fn();
  const key = vi.fn();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <div className="island-surface" onWheel={(event) => swiped(event.deltaX, event.deltaY)}>
        <PluginCard plugin={plugin} />
      </div>,
    ),
  );
  const frame = host.querySelector("iframe")!.contentWindow;
  const say = (source: Window | null, op: string, args: object) => act(async () => void window.dispatchEvent(new MessageEvent("message", { source, data: { swoop: 0, op, args } })));
  window.addEventListener("keydown", (event) => key(event.key, event.ctrlKey), { once: true });
  await say(frame, "swipe", { x: 60, y: 4 });
  await say(window, "swipe", { x: 90, y: 0 });
  await say(frame, "key", { key: "ArrowDown", ctrl: true });
  expect(swiped.mock.calls).toEqual([[60, 4]]);
  expect(key).toHaveBeenCalledWith("ArrowDown", true);
  act(() => root.unmount());
});
