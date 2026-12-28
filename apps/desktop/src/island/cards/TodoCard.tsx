import { currentAssistantName } from "../islandDims";
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { CalendarClock, Check, ChevronLeft, Flag, Pin, Plus, Repeat as RepeatIcon, Trash2, X } from "lucide-react";
import { useTodos, type TodoItem } from "../../lib/todoStore";
import { cn } from "@/lib/utils";
import { ScrollArea } from "@/components/ui/scroll-area";
import { AnimatedTabs } from "../ui/AnimatedTabs";
import { HighlightRow } from "../ui/HighlightList";
import { CARD, CardEmpty, CardError, CardHeader, FIELD, GLASS_ICON, GROUP, ICON_BUTTON, INPUT, PLAIN_BUTTON, PRIMARY_BUTTON } from "./CardChrome";
import {
  NEXT_PRIORITY,
  PRIORITY_LABEL,
  PRIORITY_ORDER,
  REPEAT_LABEL,
  formatDueBadge,
  parseQuickTodoInput,
  todayIso,
  type Priority,
  type Repeat,
} from "./todoRules";

type TodoFilter = "active" | "today" | "high" | "done" | "all";

const FILTER_TABS: ReadonlyArray<{ id: TodoFilter; label: string }> = [
  { id: "active", label: "Upcoming" },
  { id: "today", label: "Today" },
  { id: "high", label: "High" },
  { id: "done", label: "Done" },
  { id: "all", label: "All" },
];
const REPEATS = Object.keys(REPEAT_LABEL) as Repeat[];
const PRIORITIES: Priority[] = ["low", "medium", "high"];

const CHIP =
  "flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-[12px] font-medium tabular-nums outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-hi";
/** One line of the reminder's settings: name on the left, its control on the right. */
const SETTING = "flex min-h-11 items-center justify-between gap-3 px-3 text-[14px] text-fg";
const CONTROL =
  "h-8 rounded-[10px] bg-hover px-2.5 text-[13px] text-fg outline-none focus-visible:ring-2 focus-visible:ring-hi disabled:opacity-50";
const PRIORITY_TONE: Record<Priority, string> = { high: "text-danger", medium: "text-warn", low: "text-fg-3" };

function visibleTodos(todos: TodoItem[], filter: TodoFilter, today: string): TodoItem[] {
  return todos
    .filter((todo) => {
      if (filter === "active") return !todo.completed;
      if (filter === "done") return todo.completed;
      if (filter === "today") return !todo.completed && (todo.dueDate?.startsWith(today) ?? false);
      if (filter === "high") return !todo.completed && todo.priority === "high";
      return true;
    })
    .sort((a, b) => {
      if (a.completed !== b.completed) return a.completed ? 1 : -1;
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      // Upcoming first: the soonest due leads, undated ones follow by priority.
      if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
      if (a.dueDate && !b.dueDate) return -1;
      if (!a.dueDate && b.dueDate) return 1;
      const pa = PRIORITY_ORDER[(a.priority ?? "medium") as Priority] ?? 1;
      const pb = PRIORITY_ORDER[(b.priority ?? "medium") as Priority] ?? 1;
      if (pa !== pb) return pa - pb;
      return b.createdAt - a.createdAt;
    });
}

export function TodoCard({ onOpenMain: _onOpenMain }: { onOpenMain?: () => void }) {
  const { todos, error, addTodo, toggleTodo, updateTodo, deleteTodo } = useTodos();
  const [draft, setDraft] = useState("");
  const [priority, setPriority] = useState<Priority>("medium");
  const [dueDateTime, setDueDateTime] = useState("");
  const [repeat, setRepeat] = useState<Repeat | "">("");
  const [dueOpen, setDueOpen] = useState(false);
  const [filter, setFilter] = useState<TodoFilter>("active");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const draftRef = useRef<HTMLInputElement>(null);

  // Ready to type a reminder as soon as the card is shown.
  useEffect(() => draftRef.current?.focus({ preventScroll: true }), []);

  const today = todayIso();
  const openCount = useMemo(() => todos.filter((todo) => !todo.completed).length, [todos]);
  const visible = useMemo(() => visibleTodos(todos, filter, today), [todos, filter, today]);
  const current = Math.min(selectedIndex, Math.max(0, visible.length - 1));
  const opened = todos.find((todo) => todo.id === openId) ?? null;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = parseQuickTodoInput(draft, priority, dueDateTime || undefined);
    if (!parsed.title) return;
    if (!(await addTodo(parsed.title, parsed.dueDate, parsed.priority, parsed.repeat ?? (repeat || null)))) return;
    setDraft("");
    setDueDateTime("");
    setRepeat("");
    setDueOpen(false);
    if (filter === "done") setFilter("active");
  };

  const handleListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target instanceof HTMLInputElement) return;
    const item = visible[current];
    if (!item) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setSelectedIndex((current + step + visible.length) % visible.length);
    } else if (event.key === " ") {
      event.preventDefault();
      toggleTodo(item.id);
    } else if (event.key === "Enter") {
      event.preventDefault();
      setOpenId(item.id);
    } else if (event.key.toLowerCase() === "p") {
      event.preventDefault();
      updateTodo(item.id, { priority: NEXT_PRIORITY[(item.priority ?? "medium") as Priority] });
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      deleteTodo(item.id);
    }
  };

  if (opened) {
    return (
      <ReminderDetail
        item={opened}
        onBack={() => setOpenId(null)}
        onChange={(patch) => updateTodo(opened.id, patch)}
        onDone={() => {
          toggleTodo(opened.id);
          if (!opened.repeat) setOpenId(null);
        }}
        onDelete={() => {
          deleteTodo(opened.id);
          setOpenId(null);
        }}
      />
    );
  }

  const next = visible.find((todo) => !todo.completed && todo.dueDate);
  return (
    <div className={CARD}>
      <CardHeader
        logo="reminders"
        title="Reminders"
        subtitle={next ? `${openCount} open · next ${formatDueBadge(next.dueDate)?.label}` : `${openCount} open`}
      />
      {error ? <CardError>{error}</CardError> : null}

      <AnimatedTabs
        tabs={FILTER_TABS}
        value={filter}
        onChange={(id) => {
          setFilter(id);
          setSelectedIndex(0);
        }}
        label="Filter reminders"
      />

      <form onSubmit={handleSubmit} className={cn(FIELD, "flex shrink-0 flex-col gap-1 p-1.5")}>
        <div className="flex items-center gap-1">
          <input
            ref={draftRef}
            aria-label="New task"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Call Sam @today 5pm"
            title="Add !high, @today, 5pm or *weekly while you type"
            className={cn(INPUT, "h-8 flex-1 pl-2")}
          />
          <button
            type="button"
            title={`Priority: ${priority} (click to cycle)`}
            onClick={() => setPriority((p) => NEXT_PRIORITY[p])}
            className={cn(CHIP, PRIORITY_TONE[priority])}
          >
            <Flag size={13} fill={priority === "low" ? "none" : "currentColor"} aria-hidden="true" />
            {PRIORITY_LABEL[priority]}
          </button>
          <button
            type="button"
            title="Set due date & time"
            aria-expanded={dueOpen}
            onClick={() => setDueOpen((open) => !open)}
            className={cn(CHIP, "text-fg-2 aria-expanded:bg-hover")}
          >
            <CalendarClock size={14} aria-hidden="true" />
            {dueDateTime ? formatDueBadge(dueDateTime)?.label : "Due"}
          </button>
          <button
            type="submit"
            aria-label="Add task"
            disabled={!draft.trim()}
            className="grid size-8 shrink-0 place-items-center rounded-full bg-hi text-on-hi outline-none focus-visible:ring-2 focus-visible:ring-hi disabled:bg-active disabled:text-fg-3"
          >
            <Plus size={17} strokeWidth={2.5} />
          </button>
        </div>
        {dueOpen ? (
          <div className="flex w-full items-center gap-2">
            <input
              type="datetime-local"
              aria-label="Due date and time"
              autoFocus
              value={dueDateTime}
              onChange={(event) => setDueDateTime(event.target.value)}
              className={cn(CONTROL, "min-w-0 flex-1")}
            />
            <select
              aria-label="Repeat"
              value={repeat}
              onChange={(event) => setRepeat(event.target.value as Repeat | "")}
              className={cn(CONTROL, "w-36")}
            >
              <option value="">Doesn't repeat</option>
              {REPEATS.map((value) => (
                <option key={value} value={value}>
                  {REPEAT_LABEL[value]}
                </option>
              ))}
            </select>
            {dueDateTime ? (
              <button type="button" aria-label="Clear due date" title="Clear date & time" onClick={() => setDueDateTime("")} className={ICON_BUTTON}>
                <X size={13} />
              </button>
            ) : null}
          </div>
        ) : null}
      </form>

      {visible.length === 0 ? (
        <CardEmpty
          title={todos.length === 0 ? "No reminders yet" : `Nothing in ${FILTER_TABS.find((tab) => tab.id === filter)?.label}`}
          hint={todos.length === 0 ? `Type above, or ask ${currentAssistantName()} to remind you.` : "Switch tabs above or add a reminder."}
        />
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          <div role="group" aria-label="Task list" tabIndex={0} onKeyDown={handleListKeyDown} className={cn(GROUP, "flex flex-col outline-none")}>
            {visible.map((todo, index) => {
              const due = formatDueBadge(todo.dueDate);
              const prio = (todo.priority ?? "medium") as Priority;
              return (
                <HighlightRow
                  key={todo.id}
                  layoutId="todo-highlight"
                  active={index === current}
                  onHover={() => setSelectedIndex(index)}
                >
                  <div className="flex min-h-12 items-center gap-3 py-1.5 pr-3 pl-2.5">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={todo.completed}
                      aria-label={todo.title}
                      onClick={() => toggleTodo(todo.id)}
                      className={cn(
                        "grid size-[21px] shrink-0 place-items-center rounded-full border-[1.5px] outline-none focus-visible:ring-2 focus-visible:ring-hi",
                        todo.completed ? "border-hi bg-hi text-on-hi" : prio === "high" ? "border-danger" : "border-fg-3",
                      )}
                    >
                      {todo.completed ? <Check size={13} strokeWidth={3} /> : null}
                    </button>
                    <button
                      type="button"
                      title="Open reminder"
                      onClick={() => setOpenId(todo.id)}
                      className="min-w-0 flex-1 text-left outline-none"
                    >
                      <p className={cn("truncate text-[14px] font-medium leading-[19px] text-fg", todo.completed && "text-fg-3 line-through")}>
                        {todo.title}
                      </p>
                      <p className="flex items-center gap-1.5 truncate text-[12px] leading-4 text-fg-3">
                        {due ? (
                          <span className={due.overdue ? "text-danger" : due.isToday ? "text-warn" : undefined}>{due.label}</span>
                        ) : null}
                        {todo.repeat ? (
                          <span className="flex items-center gap-0.5">
                            <RepeatIcon size={10} />
                            {REPEAT_LABEL[todo.repeat]}
                          </span>
                        ) : null}
                        {todo.notes ? <span className="truncate">{todo.notes}</span> : null}
                      </p>
                    </button>
                    {prio === "high" ? (
                      <Flag size={14} fill="currentColor" className={cn("shrink-0", PRIORITY_TONE[prio])} aria-label="High priority" />
                    ) : null}
                    {todo.pinned ? <Pin size={13} className="shrink-0 text-fg-3" fill="currentColor" aria-label="Pinned" /> : null}
                  </div>
                </HighlightRow>
              );
            })}
          </div>
        </ScrollArea>
      )}
    </div>
  );
}

/** Everything about one reminder, editable in place. Changes save as they are made. */
function ReminderDetail({
  item,
  onBack,
  onChange,
  onDone,
  onDelete,
}: {
  item: TodoItem;
  onBack: () => void;
  onChange: (patch: Partial<TodoItem>) => void;
  onDone: () => void;
  onDelete: () => void;
}) {
  const [title, setTitle] = useState(item.title);
  const [notes, setNotes] = useState(item.notes ?? "");
  const day = item.dueDate?.slice(0, 10) ?? "";
  const time = item.dueDate && item.dueDate.length > 10 ? item.dueDate.slice(11, 16) : "";
  const prio = (item.priority ?? "medium") as Priority;
  const setDue = (nextDay: string, nextTime: string) =>
    onChange({ dueDate: nextDay ? (nextTime ? `${nextDay}T${nextTime}` : nextDay) : null });

  return (
    <div className={CARD}>
      <div className="flex min-h-9 items-center gap-3">
        <button type="button" aria-label="Back to reminders" onClick={onBack} className={GLASS_ICON}>
          <ChevronLeft size={18} className="-ml-0.5" />
        </button>
        <input
          aria-label="Reminder title"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          onBlur={() => title.trim() && title.trim() !== item.title && onChange({ title: title.trim() })}
          className="h-9 min-w-0 flex-1 bg-transparent text-[18px] font-semibold tracking-[-0.02em] text-fg outline-none"
        />
        <button
          type="button"
          aria-label={item.pinned ? "Unpin reminder" : "Pin reminder"}
          title={item.pinned ? "Unpin" : "Pin to top"}
          onClick={() => onChange({ pinned: !item.pinned })}
          className={cn(ICON_BUTTON, item.pinned && "text-hi")}
        >
          <Pin size={16} fill={item.pinned ? "currentColor" : "none"} />
        </button>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-2.5">
          <div className={cn(GROUP, "flex flex-col divide-y divide-line px-0")}>
            <div className={SETTING}>
              Due
              <div className="flex items-center gap-1.5">
                {day ? (
                  <button type="button" aria-label="Clear due date" title="No due date" onClick={() => setDue("", "")} className={ICON_BUTTON}>
                    <X size={15} />
                  </button>
                ) : null}
                <input
                  type="date"
                  aria-label="Due date"
                  value={day}
                  onChange={(event) => setDue(event.target.value, time)}
                  className={CONTROL}
                />
                <input
                  type="time"
                  aria-label="Due time"
                  value={time}
                  disabled={!day}
                  onChange={(event) => setDue(day, event.target.value)}
                  className={CONTROL}
                />
              </div>
            </div>
            <label className={SETTING}>
              Repeat
              <select
                aria-label="Repeat"
                value={item.repeat ?? ""}
                disabled={!day}
                onChange={(event) => onChange({ repeat: (event.target.value || null) as Repeat | null })}
                className={CONTROL}
              >
                <option value="">{day ? "Doesn't repeat" : "Set a due date first"}</option>
                {REPEATS.map((value) => (
                  <option key={value} value={value}>
                    {REPEAT_LABEL[value]}
                  </option>
                ))}
              </select>
            </label>
            <div className={SETTING}>
              Priority
              <AnimatedTabs
                tabs={PRIORITIES.map((id) => ({ id, label: id === "medium" ? "Medium" : PRIORITY_LABEL[id] }))}
                value={prio}
                onChange={(value) => onChange({ priority: value })}
                label="Priority"
                className="w-56"
              />
            </div>
          </div>
          <textarea
            aria-label="Notes"
            value={notes}
            rows={3}
            onChange={(event) => setNotes(event.target.value)}
            onBlur={() => notes !== (item.notes ?? "") && onChange({ notes: notes || null })}
            placeholder="Notes"
            className={cn(FIELD, INPUT, "resize-none bg-raised px-3.5 py-2.5 leading-5 focus:ring-[1.5px]")}
          />
        </div>
      </ScrollArea>

      <div className="flex items-center justify-between">
        <button type="button" onClick={onDelete} className={cn(PLAIN_BUTTON, "text-danger")}>
          <Trash2 size={14} /> Delete
        </button>
        <button type="button" onClick={onDone} className={PRIMARY_BUTTON}>
          <Check size={15} strokeWidth={2.5} />
          {item.completed ? "Mark not done" : item.repeat ? "Done · next " + REPEAT_LABEL[item.repeat].toLowerCase() : "Done"}
        </button>
      </div>
    </div>
  );
}
