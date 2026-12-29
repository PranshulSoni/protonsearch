import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HotkeyCapture, WindowsKeySwitch } from "./HotkeyInput";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const tapWindowsKey = () => act(async () => void window.dispatchEvent(new CustomEvent("hotkey:win")));
const press = (text: string) => act(async () => [...host.querySelectorAll("button")].find((button) => button.textContent === text)!.click());

it("takes the Windows key when it is tapped while a shortcut is recorded", async () => {
  const commit = vi.fn(async () => undefined);
  await act(async () => root.render(<HotkeyCapture value="Alt+Space" onCommit={commit} />));
  await tapWindowsKey();
  expect(commit).not.toHaveBeenCalled();
  await press("Change");
  await tapWindowsKey();
  expect(commit).toHaveBeenCalledWith("Win", "Win");
});

it("does not let the Windows key open a single card", async () => {
  const commit = vi.fn(async () => undefined);
  await act(async () => root.render(<HotkeyCapture value="" defaultHotkey="" onCommit={commit} />));
  await press("Change");
  await tapWindowsKey();
  expect(commit).not.toHaveBeenCalled();
  expect(host.textContent).toContain("can only open Swoop itself");
});

it("switches the Windows key on and back to the usual shortcut", async () => {
  const commit = vi.fn(async () => undefined);
  for (const [value, next] of [["Ctrl+K", "Win"], ["Win", "Alt+Space"]]) {
    await act(async () => root.render(<WindowsKeySwitch value={value} onCommit={commit} />));
    await act(async () => host.querySelector<HTMLElement>("[role=switch]")!.click());
    expect(commit).toHaveBeenLastCalledWith(next);
  }
});
