import { currentAssistantName } from "../islandDims";
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ArrowLeft, BellRing, Check, Pin, Plus, Repeat as RepeatIcon, Trash2, X } from "lucide-react";
import { useTodos, type TodoItem } from "../../lib/todoStore";
import { cn } from "@/lib/utils";
import { ScrollArea } from "@/components/ui/scroll-area";
import { AnimatedTabs } from "../ui/AnimatedTabs";
import { HighlightRow } from "../ui/HighlightList";
import { CardEmpty, CardHeader } from "./CardChrome";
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

const ICON_BUTTON =
  "grid size-6 shrink-0 place-items-center rounded-[6px] text-fg-3 outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-hi";
const CHIP =
  "h-6 shrink-0 rounded-full px-2 text-[11px] tabular-nums outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-hi";
const FIELD =
  "h-9 rounded-[10px] border border-line bg-raised px-3 text-[13px] text-fg outline-none focus-visible:ring-2 focus-visible:ring-hi";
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
    <div className="flex max-h-[460px] min-h-0 flex-1 flex-col gap-3 p-4">
      <CardHeader
        icon={BellRing}
        title="Reminders"
        subtitle={next ? `${openCount} open · next ${formatDueBadge(next.dueDate)?.label}` : `${openCount} open`}
      />
      {error ? <p role="alert" className="line-clamp-2 text-[12px] text-danger">{error}</p> : null}

      <AnimatedTabs
        tabs={FILTER_TABS}
        value={filter}
        onChange={(id) => {
          setFilter(id);
          setSelectedIndex(0);
        }}
        label="Filter reminders"
        className="flex gap-1 rounded-[10px] bg-raised p-1"
        itemClassName="h-7 min-w-0 flex-1 rounded-[7px] px-2 text-[12px] text-fg-3 outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-hi [&.is-active]:text-fg"
      />

      <form onSubmit={handleSubmit} className="flex flex-wrap items-center gap-2">
        <input
          ref={draftRef}
          aria-label="New task"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Remind me to… !high @today 5pm *weekly"
          className="h-8 min-w-0 flex-1 rounded-[10px] border border-line bg-raised px-3 text-[13px] text-fg outline-none placeholder:text-fg-3 focus-visible:ring-2 focus-visible:ring-hi"
        />
        <button
          type="button"
          title={`Priority: ${priority} (click to cycle)`}
          onClick={() => setPriority((p) => NEXT_PRIORITY[p])}
          className={cn(CHIP, "h-8 border border-line px-2.5", PRIORITY_TONE[priority])}
        >
          {PRIORITY_LABEL[priority]}
        </button>
        <button
          type="button"
          title="Set due date & time"
          aria-expanded={dueOpen}
          onClick={() => setDueOpen((open) => !open)}
          className={cn(CHIP, "h-8 border border-line px-2.5 text-fg-2")}
        >
          {dueDateTime ? formatDueBadge(dueDateTime)?.label : "Due"}
        </button>
        <button type="submit" aria-label="Add task" className={cn(ICON_BUTTON, "size-8 border border-line text-fg")}>
          <Plus size={14} />
        </button>
        {dueOpen ? (
          <div className="flex w-full items-center gap-2">
            <input
              type="datetime-local"
              aria-label="Due date and time"
              autoFocus
              value={dueDateTime}
              onChange={(event) => setDueDateTime(event.target.value)}
              className={cn(FIELD, "min-w-0 flex-1")}
            />
            <select
              aria-label="Repeat"
              value={repeat}
              onChange={(event) => setRepeat(event.target.value as Repeat | "")}
              className={cn(FIELD, "w-36")}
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
          <div role="group" aria-label="Task list" tabIndex={0} onKeyDown={handleListKeyDown} className="flex flex-col gap-1 outline-none">
            {visible.map((todo, index) => {
              const due = formatDueBadge(todo.dueDate);
              const prio = (todo.priority ?? "medium") as Priority;
              return (
                <HighlightRow
                  key={todo.id}
                  layoutId="todo-highlight"
                  active={index === current}
                  onHover={() => setSelectedIndex(index)}
                  className="rounded-[10px]"
                >
                  <div className="flex min-h-10 items-center gap-2.5 px-2.5 py-1.5">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={todo.completed}
                      aria-label={todo.title}
                      onClick={() => toggleTodo(todo.id)}
                      className={cn(
                        "grid size-[18px] shrink-0 place-items-center rounded-full border-[1.5px] outline-none focus-visible:ring-2 focus-visible:ring-hi",
                        todo.completed ? "border-hi bg-hi text-surface" : prio === "high" ? "border-danger" : "border-fg-3",
                      )}
                    >
                      {todo.completed ? <Check size={11} strokeWidth={2.5} /> : null}
                    </button>
                    <button
                      type="button"
                      title="Open reminder"
                      onClick={() => setOpenId(todo.id)}
                      className="min-w-0 flex-1 text-left outline-none"
                    >
                      <p className={cn("truncate text-[13px] leading-5 text-fg", todo.completed && "text-fg-3 line-through")}>
                        {todo.title}
                      </p>
                      <p className="flex items-center gap-1.5 truncate text-[11px] leading-4 text-fg-3">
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
                    <span className={cn("text-[11px] font-medium", PRIORITY_TONE[prio])}>{PRIORITY_LABEL[prio]}</span>
                    {todo.pinned ? <Pin size={12} className="shrink-0 text-hi" fill="currentColor" aria-label="Pinned" /> : null}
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
    <div className="flex max-h-[460px] min-h-0 flex-1 flex-col gap-3 p-4">
      <div className="flex items-center gap-2">
        <button type="button" aria-label="Back to reminders" onClick={onBack} className={cn(ICON_BUTTON, "size-8")}>
          <ArrowLeft size={16} />
        </button>
        <input
          aria-label="Reminder title"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          onBlur={() => title.trim() && title.trim() !== item.title && onChange({ title: title.trim() })}
          className="h-9 min-w-0 flex-1 bg-transparent text-[16px] font-semibold text-fg outline-none"
        />
        <button
          type="button"
          aria-label={item.pinned ? "Unpin reminder" : "Pin reminder"}
          title={item.pinned ? "Unpin" : "Pin to top"}
          onClick={() => onChange({ pinned: !item.pinned })}
          className={cn(ICON_BUTTON, "size-8", item.pinned && "text-hi")}
        >
          <Pin size={15} fill={item.pinned ? "currentColor" : "none"} />
        </button>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-[12px] text-fg-3">
            Due
            <div className="flex items-center gap-2">
              <input
                type="date"
                aria-label="Due date"
                value={day}
                onChange={(event) => setDue(event.target.value, time)}
                className={cn(FIELD, "min-w-0 flex-1")}
              />
              <input
                type="time"
                aria-label="Due time"
                value={time}
                disabled={!day}
                onChange={(event) => setDue(day, event.target.value)}
                className={cn(FIELD, "w-32 disabled:opacity-50")}
              />
              {day ? (
                <button type="button" aria-label="Clear due date" title="No due date" onClick={() => setDue("", "")} className={ICON_BUTTON}>
                  <X size={14} />
                </button>
              ) : null}
            </div>
          </label>

          <label className="flex flex-col gap-1 text-[12px] text-fg-3">
            Repeat
            <select
              aria-label="Repeat"
              value={item.repeat ?? ""}
              disabled={!day}
              onChange={(event) => onChange({ repeat: (event.target.value || null) as Repeat | null })}
              className={cn(FIELD, "disabled:opacity-50")}
            >
              <option value="">{day ? "Doesn't repeat" : "Set a due date to repeat"}</option>
              {REPEATS.map((value) => (
                <option key={value} value={value}>
                  {REPEAT_LABEL[value]}
                </option>
              ))}
            </select>
          </label>

          <div className="flex flex-col gap-1 text-[12px] text-fg-3">
            Priority
            <div role="radiogroup" aria-label="Priority" className="flex gap-1 rounded-[10px] bg-raised p-1">
              {PRIORITIES.map((value) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={prio === value}
                  onClick={() => onChange({ priority: value })}
                  className={cn(
                    "h-7 flex-1 rounded-[7px] text-[12px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-hi",
                    prio === value ? cn("bg-active", PRIORITY_TONE[value]) : "text-fg-3 hover:text-fg",
                  )}
                >
                  {value === "medium" ? "Medium" : PRIORITY_LABEL[value]}
                </button>
              ))}
            </div>
          </div>

          <label className="flex flex-col gap-1 text-[12px] text-fg-3">
            Notes
            <textarea
              aria-label="Notes"
              value={notes}
              rows={3}
              onChange={(event) => setNotes(event.target.value)}
              onBlur={() => notes !== (item.notes ?? "") && onChange({ notes: notes || null })}
              placeholder="Add details"
              className="resize-none rounded-[10px] border border-line bg-raised px-3 py-2 text-[13px] text-fg outline-none placeholder:text-fg-3 focus-visible:ring-2 focus-visible:ring-hi"
            />
          </label>
        </div>
      </ScrollArea>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onDelete}
          className="flex h-8 items-center gap-1.5 rounded-full px-3 text-[12px] text-danger hover:bg-hover"
        >
          <Trash2 size={13} /> Delete
        </button>
        <span className="flex-1" />
        <button
          type="button"
          onClick={onDone}
          className="flex h-8 items-center gap-1.5 rounded-full bg-hi px-4 text-[12px] font-medium text-[#0b0d0e]"
        >
          <Check size={13} />
          {item.completed ? "Mark not done" : item.repeat ? "Done · next " + REPEAT_LABEL[item.repeat].toLowerCase() : "Done"}
        </button>
      </div>
    </div>
  );
}
