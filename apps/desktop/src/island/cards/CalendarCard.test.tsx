import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { CalendarCard, eventLine, localIso, parseLine } from "./CalendarCard";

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
  it("connects and shows Google events as the day's note", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<CalendarCard />));
    await flush();

    const connect = [...host.querySelectorAll("button")].find((b) => b.textContent === "Connect Google Calendar");
    await act(async () => connect!.click());
    await flush();
    const notes = [...host.querySelectorAll("textarea")].map((t) => t.value);
    expect(notes).toContain("10:00 Design review\n18:30 Gym");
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
    expect(eventLine({ id: "a", title: "Dentist", start: timed.start, end: timed.end, allDay: false })).toBe("15:30 Dentist");
    expect(localIso(new Date(2026, 11, 1, 9, 5))).toMatch(/^2026-12-01T09:05:00[+-]\d{2}:\d{2}$/);
  });
});
