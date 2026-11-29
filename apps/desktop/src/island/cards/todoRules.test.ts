import { describe, expect, it } from "vitest";
import { nextOccurrence, parseQuickTodoInput, todayIso } from "./todoRules";

describe("parseQuickTodoInput", () => {
  it("reads priority, day, time and repeat out of the text", () => {
    expect(parseQuickTodoInput("Gym !high @2099-03-04 6:30pm *weekly", "medium", undefined)).toEqual({
      title: "Gym",
      priority: "high",
      dueDate: "2099-03-04T18:30",
      repeat: "weekly",
    });
  });

  it("puts a bare time on today and leaves plain numbers alone", () => {
    const parsed = parseQuickTodoInput("Buy 2 eggs 17:05", "low", undefined);
    expect(parsed.title).toBe("Buy 2 eggs");
    expect(parsed.dueDate).toBe(`${todayIso()}T17:05`);
  });
});

describe("nextOccurrence", () => {
  const now = new Date(2026, 0, 1, 12, 0);
  it("moves a repeating reminder past now, keeping its time", () => {
    expect(nextOccurrence("2025-12-30T09:00", "daily", now)).toBe("2026-01-02T09:00");
    expect(nextOccurrence("2026-01-01T13:00", "weekly", now)).toBe("2026-01-08T13:00");
    expect(nextOccurrence("2025-12-31", "monthly", now)).toBe("2026-01-31");
  });

  it("skips weekends for weekdays", () => {
    // 2026-01-02 is a Friday.
    expect(nextOccurrence("2026-01-02T08:00", "weekdays", new Date(2026, 0, 2, 9))).toBe("2026-01-05T08:00");
  });
});
