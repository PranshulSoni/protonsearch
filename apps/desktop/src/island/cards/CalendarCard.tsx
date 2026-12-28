import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import type { CalendarEvent } from "../../bridge/types";
import { addEvent, CALENDAR_CHANGED, deleteEvent, listEvents } from "../../lib/calendarStore";
import { CARD, CardHeader, FIELD, GLASS_BUTTON, GLASS_ICON, ICON_BUTTON, INPUT } from "./CardChrome";

/**
 * Calendar card: the month on the left, the chosen day's plan on the right, over a calendar
 * kept on this PC (lib/calendarStore). Typing "15:30 Dentist" adds a timed entry, anything
 * without a time an all-day one. No account, nothing synced.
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

const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"];
const firstOf = (date: Date, months = 0) => new Date(date.getFullYear(), date.getMonth() + months, 1);
const addDays = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

export function CalendarCard() {
  const [today, setToday] = useState(() => new Date());
  const [day, setDay] = useState(today);
  const [month, setMonth] = useState(() => firstOf(today));
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [draft, setDraft] = useState("");
  const gridRef = useRef<HTMLDivElement>(null);

  // Six weeks from the Monday on or before the 1st, so every month has the same height.
  const start = addDays(month, -((month.getDay() + 6) % 7));
  const startKey = dayKey(start);

  const load = useCallback(() => {
    const from = new Date(`${startKey}T00:00:00`);
    setEvents(listEvents(localIso(from), localIso(addDays(from, 42))));
    // The island can stay open past midnight.
    setToday((old) => (dayKey(old) === dayKey(new Date()) ? old : new Date()));
  }, [startKey]);

  useEffect(() => {
    load();
    // The Swoop agent or another window added or removed an entry.
    window.addEventListener(CALENDAR_CHANGED, load);
    window.addEventListener("storage", load);
    window.addEventListener("focus", load);
    return () => {
      window.removeEventListener(CALENDAR_CHANGED, load);
      window.removeEventListener("storage", load);
      window.removeEventListener("focus", load);
    };
  }, [load]);

  const choose = (next: Date) => {
    setDay(next);
    setMonth(firstOf(next));
  };
  const turn = (months: number) => {
    const next = firstOf(month, months);
    setMonth(next);
    setDay(dayKey(next).slice(0, 7) === dayKey(today).slice(0, 7) ? today : next);
  };

  // Arrow keys walk the days; focus follows the chosen one.
  const key = dayKey(day);
  useEffect(() => {
    if (gridRef.current?.contains(document.activeElement)) {
      gridRef.current.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
    }
  }, [key]);
  const onGridKey = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    // Ctrl+Up/Down switches cards at the island level.
    if (!step || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    choose(addDays(day, step));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!draft.trim()) return;
    addEvent(parseLine(key, draft));
    setDraft("");
  };

  const plan = events.filter((event) => eventDay(event) === key);
  const busy = new Set(events.map(eventDay));
  const todays = events.filter((event) => eventDay(event) === dayKey(today)).length;
  return (
    <div className={CARD}>
      <CardHeader
        logo="calendar"
        ownTitle
        title={month.toLocaleDateString(undefined, { month: "long", year: "numeric" })}
        subtitle={busy.has(dayKey(today)) ? `${todays} ${todays === 1 ? "entry" : "entries"} today` : undefined}
        end={
          <div className="flex shrink-0 items-center gap-1.5">
            <button type="button" aria-label="Previous month" title="Previous month" onClick={() => turn(-1)} className={GLASS_ICON}>
              <ChevronLeft size={17} />
            </button>
            <button type="button" onClick={() => choose(today)} className={GLASS_BUTTON}>
              Today
            </button>
            <button type="button" aria-label="Next month" title="Next month" onClick={() => turn(1)} className={GLASS_ICON}>
              <ChevronRight size={17} />
            </button>
          </div>
        }
      />
      <div className="grid min-h-0 grid-cols-[repeat(auto-fit,minmax(min(100%,230px),1fr))] gap-3 overflow-y-auto">
        <div data-part="month">
          <div aria-hidden="true" className="grid grid-cols-7 pb-1 text-center text-[12px] font-semibold text-fg-3">
            {WEEKDAYS.map((name, index) => (
              <span key={index}>{name}</span>
            ))}
          </div>
          <div ref={gridRef} role="group" aria-label="Days" onKeyDown={onGridKey} className="grid grid-cols-7">
            {Array.from({ length: 42 }, (_, index) => {
              const date = addDays(start, index);
              const cell = dayKey(date);
              const chosen = cell === key;
              const isToday = cell === dayKey(today);
              return (
                <button
                  key={cell}
                  type="button"
                  tabIndex={chosen ? 0 : -1}
                  aria-pressed={chosen}
                  aria-current={isToday ? "date" : undefined}
                  aria-label={date.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }) + (busy.has(cell) ? ", has entries" : "")}
                  onClick={() => choose(date)}
                  className="group grid h-[34px] place-items-center outline-none"
                >
                  <span
                    className={cn(
                      "relative grid size-8 place-items-center rounded-full text-[14px] tabular-nums group-focus-visible:ring-2 group-focus-visible:ring-hi group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-surface",
                      chosen
                        ? isToday
                          ? "bg-hi font-semibold text-on-hi"
                          : "bg-fg font-semibold text-surface"
                        : cn("group-hover:bg-hover", isToday ? "font-semibold text-hi" : date.getMonth() === month.getMonth() ? "text-fg" : "text-fg-3/60"),
                    )}
                  >
                    {date.getDate()}
                    {busy.has(cell) ? (
                      <span aria-hidden="true" className={cn("absolute bottom-[3px] size-1 rounded-full", chosen ? "bg-current" : "bg-hi")} />
                    ) : null}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <section data-part="plan" aria-label="Day's plan" className="flex h-[225px] min-w-0 flex-col rounded-[20px] bg-raised p-1.5">
          <h3 className="px-2.5 pt-1.5 pb-1 text-[13px] font-semibold text-fg-2">
            {day.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}
          </h3>
          {plan.length ? (
            <ScrollArea className="mr-0 min-h-0 flex-1">
              <ul>
                {plan.map((event) => (
                  <li key={event.id} className="group flex min-h-10 items-center gap-2.5 rounded-[14px] py-1 pr-1 pl-2.5 hover:bg-hover">
                    <span aria-hidden="true" className="h-7 w-[3px] shrink-0 rounded-full bg-hi" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] font-medium leading-[18px] text-fg">{event.title}</span>
                      <span className="block text-[12px] leading-4 tabular-nums text-fg-3">
                        {event.allDay ? "All day" : new Date(event.start).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                      </span>
                    </span>
                    <button
                      type="button"
                      aria-label={`Delete ${event.title}`}
                      title="Delete"
                      onClick={() => deleteEvent(event.id)}
                      className={cn(ICON_BUTTON, "opacity-0 group-hover:opacity-100 focus-visible:opacity-100")}
                    >
                      <X size={15} />
                    </button>
                  </li>
                ))}
              </ul>
            </ScrollArea>
          ) : (
            <p className="flex flex-1 items-center justify-center pb-2 text-[13px] text-fg-3">Nothing planned</p>
          )}
          <form onSubmit={submit} className={cn(FIELD, "flex h-9 shrink-0 items-center rounded-[14px] bg-hover px-3")}>
            <input
              aria-label="New entry"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="3pm Dentist"
              title="Start with a time, like 3pm or 15:30, or leave it out for an all-day entry"
              className={cn(INPUT, "flex-1")}
            />
          </form>
        </section>
      </div>
    </div>
  );
}
