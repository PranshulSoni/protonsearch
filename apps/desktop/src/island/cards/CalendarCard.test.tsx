import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { CalendarCard, localIso } from "./CalendarCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});

const flush = async () => {
  for (let i = 0; i < 5; i++) await act(async () => await Promise.resolve());
};

describe("CalendarCard", () => {
  it("connects, shows today's events and adds one", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<CalendarCard />));
    await flush();

    const connect = [...host.querySelectorAll("button")].find((b) => b.textContent === "Connect Google Calendar");
    expect(connect).toBeTruthy();
    await act(async () => connect!.click());
    await flush();
    expect(host.textContent).toContain("Design review");

    const input = host.querySelector<HTMLInputElement>('input[aria-label="New event title"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Call Sam");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => host.querySelector<HTMLFormElement>("form")!.requestSubmit());
    await flush();
    expect(host.textContent).toContain("Call Sam");
    await act(async () => root.unmount());
    host.remove();
  });

  it("writes local RFC 3339 times with the UTC offset", () => {
    expect(localIso(new Date(2026, 11, 1, 9, 5))).toMatch(/^2026-12-01T09:05:00[+-]\d{2}:\d{2}$/);
  });
});
