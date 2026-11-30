import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarDays } from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { TearOffCalendar, type CalendarNotes } from "@/components/ui/tear-off-calendar";
import { api } from "../../bridge/api";
import type { CalendarEvent, CalendarStatus } from "../../bridge/types";
import { CardEmpty, CardHeader } from "./CardChrome";

/**
 * Calendar card: the 21st.dev Tear-off Calendar over Google Calendar's primary calendar.
 * A day's sticky note lists that day's events, one per line ("10:00 Standup"; all-day
 * events have no time). Pinning a note or adding a line creates the event in Google
 * Calendar; removing a line deletes that event.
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
  const [status, setStatus] = useState<CalendarStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  // Shown while a change is being written to Google, so the pad doesn't jump back.
  const [pending, setPending] = useState<CalendarNotes | null>(null);

  useEffect(() => {
    api.calendarStatus().then(setStatus, () => setStatus({ available: false, connected: false }));
  }, []);

  // The month on top and the one under it (it shows while a sheet is being torn).
  const load = useCallback(async () => {
    const from = new Date(month.getFullYear(), month.getMonth(), 1);
    const to = new Date(month.getFullYear(), month.getMonth() + 2, 1);
    try {
      setEvents(await api.calendarEvents(localIso(from), localIso(to)));
      setError(null);
    } catch (reason) {
      setError(String(reason));
      api.calendarStatus().then(setStatus, () => undefined);
    }
  }, [month]);

  useEffect(() => {
    if (status?.connected) void load();
  }, [status?.connected, load]);

  const notes = useMemo(() => {
    const byDay: CalendarNotes = {};
    for (const event of events) {
      const key = eventDay(event);
      const line = eventLine(event);
      byDay[key] = { text: byDay[key] ? `${byDay[key].text}\n${line}` : line, color: "yellow" };
    }
    return byDay;
  }, [events]);

  const onNotesChange = async (next: CalendarNotes) => {
    setPending(next);
    try {
      for (const key of new Set([...Object.keys(notes), ...Object.keys(next)])) {
        const before = lines(notes[key]?.text);
        const after = lines(next[key]?.text);
        for (const line of after.filter((l) => !before.includes(l))) await api.calendarAdd(parseLine(key, line));
        const gone = before.filter((l) => !after.includes(l));
        for (const event of events.filter((e) => eventDay(e) === key && gone.includes(eventLine(e)))) {
          await api.calendarDelete(event.id);
        }
      }
      setError(null);
    } catch (reason) {
      setError(String(reason));
    } finally {
      await load();
      setPending(null);
    }
  };

  const connect = async () => {
    setBusy(true);
    setError(null);
    try {
      setStatus(await api.calendarConnect());
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  };

  if (!status) return <div className="flex-1" />;
  if (!status.available) {
    return (
      <div className="flex flex-1 flex-col p-4">
        <CardHeader icon={CalendarDays} title="Calendar" />
        <CardEmpty title="Calendar isn't set up in this build" hint="The Google client file was missing when ProtonSearch was built." />
      </div>
    );
  }
  if (!status.connected) {
    return (
      <div className="flex flex-1 flex-col gap-3 p-4">
        <CardHeader icon={CalendarDays} title="Calendar" subtitle="Google Calendar" />
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
          <span className="text-[12px] text-fg-3">See and add events from your Google Calendar.</span>
          <button
            type="button"
            disabled={busy}
            onClick={() => void connect()}
            className="ps-liquid-btn h-9 rounded-full px-4 text-[13px] font-medium text-fg outline-none focus-visible:ring-2 focus-visible:ring-hi disabled:opacity-60"
          >
            {busy ? "Waiting for Google sign-in…" : "Connect Google Calendar"}
          </button>
          {error ? <p role="alert" className="line-clamp-2 text-[12px] text-danger">{error}</p> : null}
        </div>
      </div>
    );
  }

  return (
    // ScrollArea, not a plain overflow div: the island re-measures cards when their DOM
    // changes and restores only ScrollArea viewports, so a plain div jumped back to the top.
    <ScrollArea className="min-h-0 flex-1">
    <div className="flex flex-col gap-2 p-3">
      {/* The paper grain is an SVG noise filter painted on every sheet: costly in the island. */}
      <style>{".toc-paper::before{content:none}"}</style>
      <TearOffCalendar
        notes={pending ?? notes}
        onNotesChange={(next) => void onNotesChange(next)}
        onMonthChange={setMonth}
        weekStartsOn={1}
        loadNoteFont={false}
      />
      {error ? <p role="alert" className="line-clamp-2 px-2 text-[12px] text-danger">{error}</p> : null}
    </div>
    </ScrollArea>
  );
}
