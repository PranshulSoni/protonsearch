// The island calendar's entries, kept on this PC (no account, nothing synced).
// Stored in the app's WebView2 profile, which every ProtonSearch window shares; same
// shape as before (start/end are local ISO date-times, or YYYY-MM-DD when allDay).

import type { CalendarEvent, NewCalendarEvent } from "../bridge/types";

const KEY = "ps.calendar.events";
/** Fired on window after any change, so an open calendar card refreshes. */
export const CALENDAR_CHANGED = "ps:calendar-changed";

const read = (): CalendarEvent[] => {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(value) ? (value as CalendarEvent[]) : [];
  } catch {
    return [];
  }
};

const write = (events: CalendarEvent[]) => {
  localStorage.setItem(KEY, JSON.stringify(events));
  window.dispatchEvent(new Event(CALENDAR_CHANGED));
};

/** The day an entry starts on, as YYYY-MM-DD (all-day entries already are one). */
const startDay = (event: { start: string }) => event.start.slice(0, 10);

/** Entries starting on or after `from` and before `to` (both local ISO strings). */
export function listEvents(from: string, to: string): CalendarEvent[] {
  const [low, high] = [from.slice(0, 10), to.slice(0, 10)];
  return read()
    .filter((event) => startDay(event) >= low && startDay(event) < high)
    .sort((a, b) => a.start.localeCompare(b.start));
}

export function addEvent(event: NewCalendarEvent): CalendarEvent {
  const made: CalendarEvent = { ...event, id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}` };
  write([...read(), made]);
  return made;
}

export function deleteEvent(id: string): void {
  write(read().filter((event) => event.id !== id));
}
