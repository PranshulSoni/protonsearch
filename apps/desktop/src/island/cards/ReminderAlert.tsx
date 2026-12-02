import { useEffect, useRef } from "react";
import { BellRing, Check, Clock3, X } from "lucide-react";
import { completed, listTodos, saveTodoNow, type TodoItem } from "../../lib/todoStore";
import { PRIORITY_LABEL, REPEAT_LABEL, dueAt, type Priority } from "./todoRules";

/**
 * The island's alert state: a short, wide pill that pops up when a reminder is due
 * while ProtonSearch runs in the background (instead of a Windows notification).
 */

const ALERTED_KEY = "ps.reminders.alerted";
const SNOOZE_KEY = "ps.reminders.snoozed";
const CHECK_MS = 15_000;
/** Reminders more than this overdue when the app starts are not announced. */
const STALE_MS = 6 * 60 * 60 * 1000;
const SNOOZE_MS = 10 * 60 * 1000;

const readMap = (key: string): Record<string, number> => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, number>;
  } catch {
    return {};
  }
};
const alertKey = (item: TodoItem) => `${item.id}|${item.dueDate}`;

/** The reminder that should alert now, if any (and records it so it alerts once). */
export async function takeDueReminder(now = Date.now()): Promise<TodoItem | null> {
  const alerted = readMap(ALERTED_KEY);
  const snoozed = readMap(SNOOZE_KEY);
  const due = (await listTodos()).find((item) => {
    if (item.completed || !item.dueDate) return false;
    const at = snoozed[item.id] ?? dueAt(item.dueDate).getTime();
    return at <= now && now - at < STALE_MS && !alerted[alertKey(item)];
  });
  if (!due) return null;
  alerted[alertKey(due)] = now;
  // Keep the record small: only the latest 200 alerts.
  const kept = Object.entries(alerted).sort((a, b) => b[1] - a[1]).slice(0, 200);
  localStorage.setItem(ALERTED_KEY, JSON.stringify(Object.fromEntries(kept)));
  delete snoozed[due.id];
  localStorage.setItem(SNOOZE_KEY, JSON.stringify(snoozed));
  return due;
}

/** Checks for due reminders every 15 s and hands each one to `onDue` once. */
export function useReminderAlerts(onDue: (item: TodoItem) => void) {
  const onDueRef = useRef(onDue);
  onDueRef.current = onDue;
  useEffect(() => {
    const check = () =>
      void takeDueReminder().then(
        (item) => item && onDueRef.current(item),
        () => undefined,
      );
    check();
    const id = window.setInterval(check, CHECK_MS);
    return () => window.clearInterval(id);
  }, []);
}

const timeLabel = (item: TodoItem) =>
  item.dueDate && item.dueDate.length > 10
    ? dueAt(item.dueDate).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : "Today";

export function ReminderAlert({ item, onClose }: { item: TodoItem; onClose: () => void }) {
  const prio = (item.priority ?? "medium") as Priority;
  const meta = [timeLabel(item), prio === "medium" ? null : PRIORITY_LABEL[prio] + " priority", item.repeat ? REPEAT_LABEL[item.repeat] : null]
    .filter(Boolean)
    .join(" · ");
  return (
    <div role="alert" className="flex h-full w-full items-center gap-3 px-4">
      <span
        className={
          "grid size-9 shrink-0 animate-pulse place-items-center rounded-full " +
          (prio === "high" ? "bg-danger/20 text-danger" : "bg-hi/20 text-hi")
        }
      >
        <BellRing size={17} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[14px] font-semibold text-fg">{item.title}</p>
        <p className="truncate text-[12px] text-fg-3">{meta}</p>
      </div>
      <button
        type="button"
        title="Remind me in 10 minutes"
        onClick={() => {
          const snoozed = readMap(SNOOZE_KEY);
          snoozed[item.id] = Date.now() + SNOOZE_MS;
          localStorage.setItem(SNOOZE_KEY, JSON.stringify(snoozed));
          // Lets the same due time alert again after the snooze.
          const alerted = readMap(ALERTED_KEY);
          delete alerted[alertKey(item)];
          localStorage.setItem(ALERTED_KEY, JSON.stringify(alerted));
          onClose();
        }}
        className="flex h-8 shrink-0 items-center gap-1 rounded-full bg-raised px-3 text-[12px] text-fg-2 hover:text-fg"
      >
        <Clock3 size={13} /> 10 min
      </button>
      <button
        type="button"
        onClick={() => void saveTodoNow(completed(item)).finally(onClose)}
        className="flex h-8 shrink-0 items-center gap-1 rounded-full bg-hi px-3 text-[12px] font-medium text-[#0b0d0e]"
      >
        <Check size={13} /> Done
      </button>
      <button type="button" aria-label="Dismiss" onClick={onClose} className="grid size-7 shrink-0 place-items-center rounded-full text-fg-3 hover:bg-hover hover:text-fg">
        <X size={14} />
      </button>
    </div>
  );
}
