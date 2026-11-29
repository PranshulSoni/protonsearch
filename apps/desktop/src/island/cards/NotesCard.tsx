import { useEffect, useRef, useState } from "react";
import { ArrowLeftIcon, Pin, StickyNote, Trash2 } from "lucide-react";
import { NotificationList, type NotificationItem } from "@/components/ui/notification-list";
import { ToastSave } from "@/components/ui/toast-save";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useNotes, type NoteItem } from "../../lib/notesStore";
import { relativeTime } from "../../app/describe";
import { CardEmpty, CardHeader } from "./CardChrome";

/**
 * Notes card. Adding is styled after the motion-primitives Morphing Popover (with textarea), the list is
 * Animate UI's Notification List, and editing saves through the Save Changes Toast. Notes live
 * in the ProtonSearch database (index.db), so they survive restarts.
 */

/** How many notes the stacked list shows before "View all". */
const STACK = 4;

const titleOf = (body: string) => body.split("\n")[0].slice(0, 60);
const previewOf = (body: string) => {
  const rest = body.split("\n").slice(1).join(" ").trim();
  const words = body.trim().split(/\s+/).length;
  return rest.slice(0, 60) || `${words} ${words === 1 ? "word" : "words"}`;
};

/**
 * Add a note. Styled like the Morphing Popover "with textarea" example, but as ONE
 * always-mounted text box that grows in place: swapping the trigger for
 * a new popover mid-animation dropped and repeated keystrokes, and a click outside threw
 * the text away. Enter saves, Shift+Enter adds a line, Esc closes (the draft is kept).
 */
function AddNote({ onSave }: { onSave: (body: string) => Promise<unknown> }) {
  const [note, setNote] = useState("");
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);

  const submit = async () => {
    const body = note.trim();
    if (!body || saving) return;
    setSaving(true);
    try {
      await onSave(body);
      setNote("");
      setOpen(false);
      textRef.current?.blur();
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      className="flex w-full shrink-0 flex-col overflow-hidden rounded-xl border border-zinc-950/10 bg-white shadow-[0_9px_9px_0px_rgba(0,0,0,0.01),_0_2px_5px_0px_rgba(0,0,0,0.06)] dark:border-zinc-50/10 dark:bg-zinc-700"
    >
      <textarea
        ref={textRef}
        aria-label="New note"
        value={note}
        rows={open ? 4 : 1}
        placeholder="Add a note…"
        onFocus={() => setOpen(true)}
        onChange={(e) => setNote(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            void submit();
          } else if (e.key === "Escape") {
            // Esc closes the box first; the island only closes on the next Esc.
            e.stopPropagation();
            setOpen(false);
            textRef.current?.blur();
          }
        }}
        className="w-full resize-none bg-transparent px-4 py-2.5 text-sm text-zinc-950 outline-hidden placeholder:text-zinc-500 dark:text-zinc-50 dark:placeholder:text-zinc-400"
      />
      {open ? (
        <div className="flex items-center justify-between py-2 pr-3 pl-2">
          <button
            type="button"
            className="flex items-center rounded-lg bg-white px-2 py-1 text-sm text-zinc-950 hover:bg-zinc-100 dark:bg-zinc-700 dark:text-zinc-50 dark:hover:bg-zinc-600"
            onClick={() => setOpen(false)}
            aria-label="Close"
          >
            <ArrowLeftIcon size={16} className="text-zinc-900 dark:text-zinc-100" />
          </button>
          <span className="text-[11px] text-zinc-500 dark:text-zinc-400">Enter to save · Shift+Enter new line</span>
          <button
            className="relative ml-1 flex h-8 shrink-0 scale-100 appearance-none items-center justify-center rounded-lg border border-zinc-950/10 bg-transparent px-2 text-sm text-zinc-500 transition-colors select-none hover:bg-zinc-100 hover:text-zinc-800 focus-visible:ring-2 active:scale-[0.98] disabled:opacity-40 dark:border-zinc-50/10 dark:text-zinc-50 dark:hover:bg-zinc-800"
            type="submit"
            aria-label="Submit note"
            disabled={!note.trim() || saving}
          >
            {saving ? "Saving…" : "Submit"}
          </button>
        </div>
      ) : null}
    </form>
  );
}

/** One note, editable. Changes save through the Save Changes Toast. */
function NoteEditor({
  note,
  onBack,
  onSave,
  onDelete,
}: {
  note: NoteItem;
  onBack: () => void;
  onSave: (note: NoteItem) => Promise<unknown>;
  onDelete: () => void;
}) {
  const [draft, setDraft] = useState(note.body);
  const [state, setState] = useState<"initial" | "loading" | "success">("initial");
  const dirty = draft.trim() !== note.body && draft.trim() !== "";

  // The success pill shows briefly, then leaves.
  useEffect(() => {
    if (state !== "success") return;
    const timer = window.setTimeout(() => setState("initial"), 1500);
    return () => window.clearTimeout(timer);
  }, [state]);

  return (
    <div className="flex max-h-[460px] min-h-0 flex-1 flex-col gap-3 p-4">
      <div className="flex items-center gap-2">
        <button type="button" aria-label="Back to notes" onClick={onBack} className="grid size-8 place-items-center rounded-full text-fg-3 hover:bg-hover hover:text-fg">
          <ArrowLeftIcon size={16} />
        </button>
        <span className="min-w-0 flex-1 truncate text-[13px] text-fg-3">Edited {relativeTime(note.updatedAt)}</span>
        <button
          type="button"
          aria-label={note.pinned ? "Unpin note" : "Pin note"}
          onClick={() => void onSave({ ...note, pinned: !note.pinned })}
          className={"grid size-8 place-items-center rounded-full hover:bg-hover " + (note.pinned ? "text-hi" : "text-fg-3")}
        >
          <Pin size={15} fill={note.pinned ? "currentColor" : "none"} />
        </button>
        <button type="button" aria-label="Delete note" onClick={onDelete} className="grid size-8 place-items-center rounded-full text-fg-3 hover:bg-hover hover:text-danger">
          <Trash2 size={15} />
        </button>
      </div>
      <textarea
        aria-label="Note"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        className="min-h-[180px] flex-1 resize-none rounded-[12px] border border-line bg-raised px-3 py-2 text-[14px] leading-relaxed text-fg outline-none focus-visible:ring-2 focus-visible:ring-hi"
      />
      {dirty || state !== "initial" ? (
        <div className="flex justify-center">
          <ToastSave
            state={state}
            onReset={() => setDraft(note.body)}
            onSave={() => {
              setState("loading");
              void onSave({ ...note, body: draft }).then(
                () => setState("success"),
                () => setState("initial"),
              );
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

export function NotesCard() {
  const { notes, error, saveNote, deleteNote } = useNotes();
  const [openId, setOpenId] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  // The island sizes itself to its content when elements change, not when styles animate.
  // Hovering fans the stack out, so re-render a marker at the start and after the spring.
  const [tick, setTick] = useState(0);
  const remeasure = () => {
    setTick((t) => t + 1);
    window.setTimeout(() => setTick((t) => t + 1), 450);
  };
  const opened = notes.find((note) => note.id === openId) ?? null;

  if (opened) {
    return (
      <NoteEditor
        key={opened.id}
        note={opened}
        onBack={() => setOpenId(null)}
        onSave={(note) => saveNote(note)}
        onDelete={() => {
          void deleteNote(opened.id);
          setOpenId(null);
        }}
      />
    );
  }

  const items: NotificationItem[] = notes.map((note) => ({
    id: note.id,
    title: (
      <span className="flex items-center gap-1.5">
        {note.pinned ? <Pin size={11} className="shrink-0" fill="currentColor" aria-label="Pinned" /> : null}
        <span className="line-clamp-1">{titleOf(note.body)}</span>
      </span>
    ),
    subtitle: previewOf(note.body),
    time: relativeTime(note.updatedAt),
  }));
  const list = (
    <NotificationList
      items={showAll ? items : items.slice(0, STACK)}
      label={notes.length === 1 ? "Note" : "Notes"}
      expanded={showAll}
      onSelect={(item) => setOpenId(String(item.id))}
      onViewAll={() => setShowAll((all) => !all)}
      className="w-full text-zinc-950 dark:text-zinc-50"
    />
  );

  return (
    <div className="flex max-h-[460px] min-h-0 flex-1 flex-col gap-3 p-4">
      <CardHeader icon={StickyNote} title="Notes" subtitle={notes.length === 1 ? "1 note" : `${notes.length} notes`} />
      <AddNote onSave={(body) => saveNote({ body })} />
      {error ? <p role="alert" className="line-clamp-2 text-[12px] text-danger">{error}</p> : null}
      {notes.length === 0 ? (
        <CardEmpty title="No notes yet" hint="Write one above. Notes stay on this PC." />
      ) : showAll ? (
        <ScrollArea className="min-h-0 flex-1">
          <div className="flex pb-1">{list}</div>
        </ScrollArea>
      ) : (
        <div className="flex pb-1" onMouseEnter={remeasure} onMouseLeave={remeasure}>
          {list}
          <i key={tick} hidden />
        </div>
      )}
    </div>
  );
}
