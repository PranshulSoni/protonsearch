export type Priority = "low" | "medium" | "high";
export type Repeat = "daily" | "weekdays" | "weekly" | "monthly" | "yearly";
export const REPEAT_LABEL: Record<Repeat, string> = {
  daily: "Every day",
  weekdays: "Every weekday",
  weekly: "Every week",
  monthly: "Every month",
  yearly: "Every year",
};

export const PRIORITY_ORDER: Record<Priority, number> = { high: 0, medium: 1, low: 2 };
export const NEXT_PRIORITY: Record<Priority, Priority> = { low: "medium", medium: "high", high: "low" };
export const PRIORITY_LABEL: Record<Priority, string> = { high: "High", medium: "Med", low: "Low" };

const pad = (n: number) => String(n).padStart(2, "0");
const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function todayIso(): string {
  return isoDay(new Date());
}

export function tomorrowIso(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return isoDay(d);
}

export function nowDateTimeLocal(): string {
  const d = new Date();
  return `${isoDay(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Reads `!high`, `!med`, `@today`, `@tomorrow`, `@YYYY-MM-DD`, a time (`5pm`, `17:30`,
 * `@9:15am`) and a repeat (`*daily`, `*weekdays`, `*weekly`, `*monthly`, `*yearly`)
 * out of the add row.
 */
export function parseQuickTodoInput(
  raw: string,
  fallbackPriority: Priority,
  fallbackDue: string | undefined,
): { title: string; priority: Priority; dueDate?: string; repeat?: Repeat } {
  let priority = fallbackPriority;
  let dueDate = fallbackDue;
  let repeat: Repeat | undefined;
  let time: string | undefined;
  let text = raw.trim();

  text = text.replace(/\B\*(daily|weekdays|weekly|monthly|yearly)\b/gi, (_, r: string) => {
    repeat = r.toLowerCase() as Repeat;
    return "";
  });
  text = text.replace(/(?:^|\s)@?(\d{1,2})(?::(\d{2}))?\s*(am|pm)(?=\s|$)|(?:^|\s)@?([01]?\d|2[0-3]):([0-5]\d)(?=\s|$)/gi,
    (_, h12: string, m12: string, ampm: string, h24: string, m24: string) => {
      let hours = Number(h12 ?? h24);
      if (ampm) hours = (hours % 12) + (ampm.toLowerCase() === "pm" ? 12 : 0);
      time = `${pad(hours)}:${m12 ?? m24 ?? "00"}`;
      return " ";
    });

  text = text.replace(/\B!(high|med|medium|low)\b/gi, (_, p: string) => {
    const norm = p.toLowerCase();
    priority = norm === "med" ? "medium" : (norm as Priority);
    return "";
  });

  text = text.replace(/\B@(today|tomorrow|\d{4}-\d{2}-\d{2})\b/gi, (_, d: string) => {
    const norm = d.toLowerCase();
    if (norm === "today") dueDate = todayIso();
    else if (norm === "tomorrow") dueDate = tomorrowIso();
    else dueDate = norm;
    return "";
  });

  // A time without a day means today.
  if (time) dueDate = `${(dueDate ?? todayIso()).slice(0, 10)}T${time}`;
  return { title: text.replace(/\s{2,}/g, " ").trim(), priority, dueDate, repeat };
}

export function formatDueBadge(
  dueDate?: string | null,
): { label: string; overdue: boolean; isToday: boolean } | null {
  if (!dueDate) return null;
  const today = todayIso();
  const tomorrow = tomorrowIso();
  const datePart = dueDate.slice(0, 10);
  const timePart = dueDate.includes("T") ? dueDate.slice(11, 16) : null;
  const timeSuffix = timePart ? ` ${timePart}` : "";

  if (datePart === today) return { label: `Today${timeSuffix}`, overdue: false, isToday: true };
  if (datePart === tomorrow) return { label: `Tomorrow${timeSuffix}`, overdue: false, isToday: false };
  if (datePart < today) {
    return { label: `Overdue · ${datePart.slice(5)}${timeSuffix}`, overdue: true, isToday: false };
  }
  return { label: `${datePart.slice(5)}${timeSuffix}`, overdue: false, isToday: false };
}

/** "YYYY-MM-DD" or "YYYY-MM-DDTHH:mm" as a local Date (all-day reminders fire at 09:00). */
export function dueAt(due: string): Date {
  const [y, m, d] = due.slice(0, 10).split("-").map(Number);
  const [hh, mm] = due.length > 10 ? due.slice(11, 16).split(":").map(Number) : [9, 0];
  return new Date(y, m - 1, d, hh, mm);
}

/** The next due after `due` (and after now) for a repeating reminder, in the same format. */
export function nextOccurrence(due: string, repeat: Repeat, now = new Date()): string {
  const at = dueAt(due);
  do {
    if (repeat === "daily") at.setDate(at.getDate() + 1);
    else if (repeat === "weekly") at.setDate(at.getDate() + 7);
    else if (repeat === "monthly") at.setMonth(at.getMonth() + 1);
    else if (repeat === "yearly") at.setFullYear(at.getFullYear() + 1);
    else do at.setDate(at.getDate() + 1); while (at.getDay() === 0 || at.getDay() === 6);
  } while (at <= now);
  const day = isoDay(at);
  return due.length > 10 ? `${day}T${pad(at.getHours())}:${pad(at.getMinutes())}` : day;
}
