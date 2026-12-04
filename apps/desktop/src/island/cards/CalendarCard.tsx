import { useCallback, useEffect, useMemo, useState } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { TearOffCalendar, type CalendarNotes } from "@/components/ui/tear-off-calendar";
import type { CalendarEvent } from "../../bridge/types";
import { addEvent, CALENDAR_CHANGED, deleteEvent, listEvents } from "../../lib/calendarStore";

/**
 * Calendar card: the 21st.dev Tear-off Calendar over a calendar kept on this PC
 * (lib/calendarStore). A day's sticky note lists that day's entries, one per line
 * ("10:00 Standup"; all-day entries have no time). Pinning a note or adding a line
 * adds the entry; removing a line deletes it. No account, nothing synced.
 */

const pad = (n: number) => String(n).padStart(2, "0");
const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** RFC 3339 local time with offset, e.g. 2026-12-01T09:00:00+05:30. */
export function localIso(d: Date): string {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  const abs = Math.abs(off);
  return `${dayKey(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:00${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/** The note line for an event: "HH:MM Title", or just the title for all-day events. */
export function eventLine(event: CalendarEvent): string {
  if (event.allDay) return event.title;
  const start = new Date(event.start);
  return `${pad(start.getHours())}:${pad(start.getMinutes())} ${event.title}`;
}

const eventDay = (event: CalendarEvent) => (event.allDay ? event.start : dayKey(new Date(event.start)));

/** A typed line on a day: "15:30 Dentist", "3pm Gym" or "9.15am Call" are timed (1 hour); anything else is all-day. */
export function parseLine(day: string, line: string): { title: string; start: string; end: string; allDay: boolean } {
  const [y, m, d] = day.split("-").map(Number);
  const match = /^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?\s+(.+)$/i.exec(line.trim());
  const hasTime = match && (match[2] !== undefined || match[3] !== undefined);
  if (match && hasTime) {
    let hour = Number(match[1]) % 24;
    const ampm = match[3]?.toLowerCase();
    if (ampm === "pm" && hour < 12) hour += 12;
    if (ampm === "am" && hour === 12) hour = 0;
    const start = new Date(y, m - 1, d, hour, Number(match[2] ?? 0));
    const end = new Date(start.getTime() + 60 * 60 * 1000);
    return { title: match[4].trim(), start: localIso(start), end: localIso(end), allDay: false };
  }
  return { title: line.trim(), start: day, end: dayKey(new Date(y, m - 1, d + 1)), allDay: true };
}

const lines = (text: string | undefined) => (text ?? "").split("\n").map((l) => l.trim()).filter(Boolean);

export function CalendarCard() {
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [events, setEvents] = useState<CalendarEvent[]>([]);

  // The month on top and the one under it (it shows while a sheet is being torn).
  const load = useCallback(() => {
    const from = new Date(month.getFullYear(), month.getMonth(), 1);
    const to = new Date(month.getFullYear(), month.getMonth() + 2, 1);
    setEvents(listEvents(localIso(from), localIso(to)));
  }, [month]);

  useEffect(() => {
    load();
    // Donna or another window added or removed an entry.
    window.addEventListener(CALENDAR_CHANGED, load);
    window.addEventListener("storage", load);
    return () => {
      window.removeEventListener(CALENDAR_CHANGED, load);
      window.removeEventListener("storage", load);
    };
  }, [load]);

  const notes = useMemo(() => {
    const byDay: CalendarNotes = {};
    for (const event of events) {
      const key = eventDay(event);
      const line = eventLine(event);
      byDay[key] = { text: byDay[key] ? `${byDay[key].text}\n${line}` : line, color: "yellow" };
    }
    return byDay;
  }, [events]);

  // A pinned note's lines are entries: new lines are added, removed lines deleted.
  const onNotesChange = (next: CalendarNotes) => {
    for (const key of new Set([...Object.keys(notes), ...Object.keys(next)])) {
      const before = lines(notes[key]?.text);
      const after = lines(next[key]?.text);
      for (const line of after.filter((l) => !before.includes(l))) addEvent(parseLine(key, line));
      const gone = before.filter((l) => !after.includes(l));
      for (const event of events.filter((e) => eventDay(e) === key && gone.includes(eventLine(e)))) deleteEvent(event.id);
    }
    load();
  };

  return (
    // ScrollArea, not a plain overflow div: the island re-measures cards when their DOM
    // changes and restores only ScrollArea viewports, so a plain div jumped back to the top.
    <ScrollArea className="min-h-0 flex-1">
    <div className="flex flex-col gap-2 p-3">
      {/* The paper grain is an SVG noise filter painted on every sheet: costly in the island. */}
      <style>{".toc-paper::before{content:none}"}</style>
      <TearOffCalendar
        notes={notes}
        onNotesChange={onNotesChange}
        onMonthChange={setMonth}
        weekStartsOn={1}
        loadNoteFont={false}
      />
    </div>
    </ScrollArea>
  );
}
