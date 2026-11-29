import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Plus, Trash2 } from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { api } from "../../bridge/api";
import type { CalendarEvent, CalendarStatus } from "../../bridge/types";
import { CardEmpty, CardHeader } from "./CardChrome";

/**
 * Calendar card: Google Calendar's primary calendar. A month grid (dots on days with
 * events) over the selected day's agenda, with a one-line add. Sign-in happens in the
 * browser; the island only ever sees events.
 */

const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"];
const pad = (n: number) => String(n).padStart(2, "0");
const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Local day of an event start: all-day events are already YYYY-MM-DD. */
const eventDay = (e: CalendarEvent) => (e.allDay ? e.start : dayKey(new Date(e.start)));
const timeLabel = (e: CalendarEvent) =>
  e.allDay ? "All day" : new Date(e.start).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** RFC 3339 local time with offset, e.g. 2026-12-01T09:00:00+05:30. */
export function localIso(d: Date): string {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  const abs = Math.abs(off);
  return `${dayKey(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:00${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/** Monday-first cells for a month: null pads the first week. */
function monthCells(year: number, month: number): (Date | null)[] {
  const first = new Date(year, month, 1);
  const lead = (first.getDay() + 6) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  return [...Array<null>(lead).fill(null), ...Array.from({ length: days }, (_, i) => new Date(year, month, i + 1))];
}

export function CalendarCard() {
  const [status, setStatus] = useState<CalendarStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selected, setSelected] = useState(() => dayKey(new Date()));
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [title, setTitle] = useState("");
  const [time, setTime] = useState("09:00");

  useEffect(() => {
    api.calendarStatus().then(setStatus, () => setStatus({ available: false, connected: false }));
  }, []);

  const load = useCallback(() => {
    const from = new Date(month.getFullYear(), month.getMonth(), 1);
    const to = new Date(month.getFullYear(), month.getMonth() + 1, 1);
    api.calendarEvents(localIso(from), localIso(to)).then(
      (list) => {
        setEvents(list);
        setError(null);
      },
      (reason) => {
        setError(String(reason));
        api.calendarStatus().then(setStatus, () => undefined);
      },
    );
  }, [month]);

  useEffect(() => {
    if (status?.connected) load();
  }, [status?.connected, load]);

  const byDay = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const event of events) map.set(eventDay(event), [...(map.get(eventDay(event)) ?? []), event]);
    return map;
  }, [events]);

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

  const add = async () => {
    const text = title.trim();
    if (!text) return;
    const [y, m, d] = selected.split("-").map(Number);
    const [h, min] = time.split(":").map(Number);
    const start = new Date(y, m - 1, d, h || 0, min || 0);
    const end = new Date(start.getTime() + 60 * 60 * 1000);
    setBusy(true);
    try {
      const made = await api.calendarAdd({ title: text, start: localIso(start), end: localIso(end), allDay: false });
      setEvents((list) => [...list, made].sort((a, b) => a.start.localeCompare(b.start)));
      setTitle("");
      setError(null);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    try {
      await api.calendarDelete(id);
      setEvents((list) => list.filter((event) => event.id !== id));
    } catch (reason) {
      setError(String(reason));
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

  const today = dayKey(new Date());
  const dayEvents = byDay.get(selected) ?? [];
  const selectedLabel = new Date(selected + "T00:00").toLocaleDateString([], { weekday: "long", day: "numeric", month: "short" });
  const shift = (delta: number) => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + delta, 1));

  return (
    <div className="flex max-h-[520px] min-h-0 flex-1 flex-col gap-3 p-4">
      <CardHeader
        icon={CalendarDays}
        title={month.toLocaleDateString([], { month: "long", year: "numeric" })}
        subtitle="Google Calendar"
        end={
          <span className="flex gap-1">
            <button type="button" aria-label="Previous month" onClick={() => shift(-1)} className="grid size-8 place-items-center rounded-full text-fg-3 hover:bg-hover hover:text-fg">
              <ChevronLeft size={16} />
            </button>
            <button type="button" aria-label="Next month" onClick={() => shift(1)} className="grid size-8 place-items-center rounded-full text-fg-3 hover:bg-hover hover:text-fg">
              <ChevronRight size={16} />
            </button>
          </span>
        }
      />

      <div role="grid" aria-label="Month" className="grid grid-cols-7 gap-0.5 text-center text-[12px]">
        {WEEKDAYS.map((d, i) => (
          <span key={"h" + i} className="pb-1 text-[11px] text-fg-3">{d}</span>
        ))}
        {monthCells(month.getFullYear(), month.getMonth()).map((date, i) => {
          if (!date) return <span key={"p" + i} />;
          const key = dayKey(date);
          return (
            <button
              key={key}
              type="button"
              aria-pressed={key === selected}
              aria-label={date.toDateString() + (byDay.has(key) ? ", has events" : "")}
              onClick={() => setSelected(key)}
              className={cn(
                "relative grid h-8 place-items-center rounded-full text-fg-2 outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-hi",
                key === today && "font-semibold text-fg",
                key === selected && "bg-raised text-fg",
              )}
            >
              {date.getDate()}
              {byDay.has(key) ? <span className="absolute bottom-1 size-1 rounded-full bg-fg-2" /> : null}
            </button>
          );
        })}
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-2 border-t border-line pt-3">
        <p className="text-[12px] font-medium text-fg-2">{selectedLabel}</p>
        <ScrollArea className="min-h-0 flex-1">
          {dayEvents.length === 0 ? (
            <p className="py-2 text-[12px] text-fg-3">Nothing scheduled.</p>
          ) : (
            <ul aria-label="Events" className="flex flex-col gap-0.5">
              {dayEvents.map((event) => (
                <li key={event.id} className="group flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-hover">
                  <span className="w-16 shrink-0 text-[12px] text-fg-3">{timeLabel(event)}</span>
                  <span className="min-w-0 flex-1 truncate text-[13px] text-fg">{event.title}</span>
                  <button
                    type="button"
                    aria-label={"Delete " + event.title}
                    onClick={() => void remove(event.id)}
                    className="grid size-7 place-items-center rounded-full text-fg-3 opacity-0 hover:text-danger group-hover:opacity-100 focus-visible:opacity-100"
                  >
                    <Trash2 size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </ScrollArea>
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void add();
          }}
        >
          <input
            aria-label="New event title"
            value={title}
            placeholder="Add an event"
            onChange={(event) => setTitle(event.target.value)}
            className="h-9 min-w-0 flex-1 rounded-full border border-line bg-transparent px-3 text-[13px] text-fg outline-none placeholder:text-fg-3 focus-visible:ring-2 focus-visible:ring-hi"
          />
          <input
            aria-label="Start time"
            type="time"
            value={time}
            onChange={(event) => setTime(event.target.value)}
            className="h-9 w-[92px] rounded-full border border-line bg-transparent px-2 text-[12px] text-fg outline-none focus-visible:ring-2 focus-visible:ring-hi"
          />
          <button
            type="submit"
            aria-label="Add event"
            disabled={busy || !title.trim()}
            className="grid size-9 shrink-0 place-items-center rounded-full bg-raised text-fg outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-hi disabled:opacity-50"
          >
            <Plus size={16} />
          </button>
        </form>
        {error ? <p role="alert" className="line-clamp-2 text-[12px] text-danger">{error}</p> : null}
      </div>
    </div>
  );
}
