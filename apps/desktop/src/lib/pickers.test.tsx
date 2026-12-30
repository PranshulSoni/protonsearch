import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import "./pickers.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let saved = "";

beforeAll(() => {
  // What jsdom lacks.
  HTMLElement.prototype.showPopover = () => undefined;
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});

function Field({ type, start, min }: { type: string; start: string; min?: string }) {
  const [value, setValue] = useState(start);
  saved = value;
  return <input type={type} value={value} min={min} onChange={(event) => setValue(event.target.value)} />;
}

function show(field: React.ReactNode) {
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  act(() => root.render(field));
  // False when Edge's own picker was stopped.
  let opensEdges = true;
  act(() => void (opensEdges = host.querySelector("input")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))));
  expect(opensEdges).toBe(false);
}
const picker = () => document.querySelector(".swoop-pick");
const button = (name: string) => [...picker()!.querySelectorAll("button")].find((one) => one.textContent === name)!;
const type = (label: string, value: string) =>
  act(() => {
    const input = picker()!.querySelector<HTMLInputElement>(label)!;
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

it("picks a day in Swoop's calendar instead of Edge's", () => {
  show(<Field type="date" start="2026-02-10" min="2026-02-05" />);
  expect(picker()!.querySelectorAll(".days > button")).toHaveLength(28);
  expect(button("4").disabled).toBe(true);
  act(() => button("›").click());
  act(() => button("31").click());
  expect(saved).toBe("2026-03-31");
  expect(picker()).toBeNull();
});

it("keeps the time when the day changes, and Escape closes only the picker", () => {
  show(<Field type="datetime-local" start="2026-02-10T17:30" />);
  act(() => button("12").click());
  expect(saved).toBe("2026-02-12T17:30");
  const behind = vi.fn();
  window.addEventListener("keydown", behind);
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  window.removeEventListener("keydown", behind);
  expect(picker()).toBeNull();
  expect(behind).not.toHaveBeenCalled();
});

it("keeps a typed colour exactly, and turns the sliders into one", () => {
  show(<Field type="color" start="#4ea1ff" />);
  type("input[type=text]", "#12ab9f");
  expect(saved).toBe("#12ab9f");
  type("input[type=range]", "0");
  expect(saved).toBe("#ab1212");
  act(() => void document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })));
  expect(picker()).toBeNull();
});
