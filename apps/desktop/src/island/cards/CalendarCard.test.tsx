import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { CalendarCard, localIso, parseLine } from "./CalendarCard";
import { addEvent } from "../../lib/calendarStore";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
});

const flush = async () => {
  for (let i = 0; i < 6; i++) await act(async () => await Promise.resolve());
};

describe("CalendarCard", () => {
  it("shows the day's entries, adds a typed one and deletes one, with nothing to connect", async () => {
    localStorage.clear();
    const today = new Date();
    const at = (h: number, m: number) => localIso(new Date(today.getFullYear(), today.getMonth(), today.getDate(), h, m));
    addEvent({ title: "Design review", start: at(10, 0), end: at(11, 0), allDay: false });
    addEvent({ title: "Gym", start: at(18, 30), end: at(19, 30), allDay: false });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<CalendarCard />));
    await flush();

    expect([...host.querySelectorAll("button")].some((b) => /connect|google/i.test(b.textContent ?? ""))).toBe(false);
    const plan = () => [...host.querySelectorAll("li")].map((row) => row.textContent ?? "");
    expect(plan()).toHaveLength(2);
    expect(plan()[0]).toContain("Design review");

    const input = host.querySelector<HTMLInputElement>('input[aria-label="New entry"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "3pm Dentist");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => host.querySelector("form")!.requestSubmit());
    expect(plan()[1]).toContain("Dentist");
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Delete Gym"]')!.click());
    expect(plan()).toHaveLength(2);

    // Another day has its own plan; Today comes back.
    const button = (label: string) => [...host.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label)!;
    await act(async () => button("Next month").click());
    expect(plan()).toHaveLength(0);
    await act(async () => button("Today").click());
    expect(plan()).toHaveLength(2);
    await act(async () => root.unmount());
    host.remove();
  });

  it("turns typed lines into timed or all-day events and back", () => {
    const timed = parseLine("2026-12-01", "15:30 Dentist");
    expect(timed.allDay).toBe(false);
    expect(timed.title).toBe("Dentist");
    expect(timed.start).toMatch(/^2026-12-01T15:30:00[+-]\d{2}:\d{2}$/);
    expect(parseLine("2026-12-01", "3pm Gym").start).toMatch(/T15:00:00/);
    expect(parseLine("2026-12-01", "Mum's birthday")).toMatchObject({ allDay: true, start: "2026-12-01", end: "2026-12-02" });
    expect(localIso(new Date(2026, 11, 1, 9, 5))).toMatch(/^2026-12-01T09:05:00[+-]\d{2}:\d{2}$/);
  });
});
