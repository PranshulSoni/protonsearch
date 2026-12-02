import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { CalendarCard } from "./CalendarCard";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
it("keeps the calendar card light (sheets under the top one and loose copies mount only while tearing)", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Object.defineProperty(window, "matchMedia", { configurable: true, writable: true, value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<CalendarCard />));
  for (let i = 0; i < 6; i++) await act(async () => await Promise.resolve());
  const b = [...host.querySelectorAll("button")].find((x) => x.textContent === "Connect Google Calendar");
  await act(async () => b!.click());
  for (let i = 0; i < 6; i++) await act(async () => await Promise.resolve());
  expect(host.querySelectorAll("*").length).toBeLessThan(400);
});
