import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Pin, Plus, StickyNote, Trash2 } from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { useNotes, type NoteItem } from "../../lib/notesStore";
import { relativeTime } from "../../app/describe";
import { HighlightRow } from "../ui/HighlightList";
import { CardEmpty, CardHeader } from "./CardChrome";

/**
 * Notes card, kept as plain as Raycast Notes: one line to jot a note, a list in the
 * island's own colours, and a detail view that saves as you type. Notes live in the
 * ProtonSearch database (index.db), so they survive restarts.
 */

const ICON_BUTTON =
  "grid size-8 shrink-0 place-items-center rounded-full text-fg-3 outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-hi";
const FIELD =
  "w-full resize-none rounded-[10px] border border-line bg-raised px-3 py-2 text-[13px] leading-5 text-fg outline-none placeholder:text-fg-3 focus-visible:ring-2 focus-visible:ring-hi";

const titleOf = (body: string) => body.split("\n")[0];
const previewOf = (body: string) => body.split("\n").slice(1).join(" ").trim();

/** Grows a textarea with its text, up to `max` px. */
function autoGrow(element: HTMLTextAreaElement | null, max: number) {
  if (!element) return;
  element.style.height = "auto";
  element.style.height = Math.min(element.scrollHeight, max) + "px";
}

export function NotesCard() {
  const { notes, error, saveNote, deleteNote } = useNotes();
  const [draft, setDraft] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [selected, setSelected] = useState(0);
  const draftRef = useRef<HTMLTextAreaElement>(null);
  const opened = notes.find((note) => note.id === openId) ?? null;

  // Ready to type as soon as the card shows.
  useEffect(() => draftRef.current?.focus({ preventScroll: true }), []);
  useEffect(() => autoGrow(draftRef.current, 96), [draft]);

  const add = async () => {
    const body = draft.trim();
    if (!body) return;
    setDraft("");
    await saveNote({ body });
  };

  if (opened) {
    return (
      <NoteDetail
        key={opened.id}
        note={opened}
        onBack={() => setOpenId(null)}
        onSave={saveNote}
        onDelete={() => {
          setOpenId(null);
          void deleteNote(opened.id);
        }}
      />
    );
  }

  return (
    <div className="flex max-h-[460px] min-h-0 flex-1 flex-col gap-3 p-4">
      <CardHeader icon={StickyNote} title="Notes" subtitle={notes.length === 1 ? "1 note" : `${notes.length} notes`} />
      {error ? <p role="alert" className="line-clamp-2 text-[12px] text-danger">{error}</p> : null}

      <form
        className="flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void add();
        }}
      >
        <textarea
          ref={draftRef}
          rows={1}
          aria-label="New note"
          value={draft}
          placeholder="Jot a note… Enter to save, Shift+Enter for a new line"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void add();
            }
          }}
          className={cn(FIELD, "min-h-9")}
        />
        <button type="submit" aria-label="Save note" disabled={!draft.trim()} className={cn(ICON_BUTTON, "size-9 border border-line text-fg disabled:opacity-40")}>
          <Plus size={15} />
        </button>
      </form>

      {notes.length === 0 ? (
        <CardEmpty title="No notes yet" hint="Type above and press Enter. Or ask P.AI to note something." />
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          <div role="list" aria-label="Notes" className="flex flex-col gap-0.5">
            {notes.map((note, index) => {
              const preview = previewOf(note.body);
              return (
                <HighlightRow
                  key={note.id}
                  layoutId="note-highlight"
                  active={index === selected}
                  onHover={() => setSelected(index)}
                  className="rounded-[10px]"
                >
                  <button
                    type="button"
                    role="listitem"
                    onClick={() => setOpenId(note.id)}
                    className="flex w-full items-start gap-2.5 px-2.5 py-2 text-left outline-none"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-1.5 text-[13px] font-medium leading-5 text-fg">
                        {note.pinned ? <Pin size={11} className="shrink-0 text-hi" fill="currentColor" aria-label="Pinned" /> : null}
                        <span className="truncate">{titleOf(note.body)}</span>
                      </p>
                      {preview ? <p className="truncate text-[12px] leading-4 text-fg-3">{preview}</p> : null}
                    </div>
                    <span className="shrink-0 pt-0.5 text-[11px] tabular-nums text-fg-3">{relativeTime(note.updatedAt)}</span>
                  </button>
                </HighlightRow>
              );
            })}
          </div>
        </ScrollArea>
      )}
    </div>
  );
}

/** One note. It saves on its own shortly after you stop typing, and when you leave. */
function NoteDetail({
  note,
  onBack,
  onSave,
  onDelete,
}: {
  note: NoteItem;
  onBack: () => void;
  onSave: (note: NoteItem) => Promise<NoteItem>;
  onDelete: () => void;
}) {
  const [body, setBody] = useState(note.body);
  const [status, setStatus] = useState<"saved" | "saving" | "editing">("saved");
  const latest = useRef(body);
  latest.current = body;

  const flush = () => {
    const text = latest.current.trim();
    if (!text || text === note.body) return Promise.resolve();
    setStatus("saving");
    return onSave({ ...note, body: text }).then(() => setStatus("saved"));
  };

  useEffect(() => {
    if (body.trim() === note.body) return;
    setStatus("editing");
    const timer = window.setTimeout(() => void flush(), 600);
    return () => window.clearTimeout(timer);
  }, [body]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex max-h-[460px] min-h-0 flex-1 flex-col gap-3 p-4">
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-label="Back to notes"
          onClick={() => void flush().finally(onBack)}
          className={ICON_BUTTON}
        >
          <ArrowLeft size={16} />
        </button>
        <span className="min-w-0 flex-1 truncate text-[12px] text-fg-3">
          {status === "saving" ? "Saving…" : status === "editing" ? "Editing" : `Saved · ${relativeTime(note.updatedAt)}`}
        </span>
        <button
          type="button"
          aria-label={note.pinned ? "Unpin note" : "Pin note"}
          title={note.pinned ? "Unpin" : "Pin to top"}
          onClick={() => void onSave({ ...note, body: latest.current.trim() || note.body, pinned: !note.pinned })}
          className={cn(ICON_BUTTON, note.pinned && "text-hi")}
        >
          <Pin size={15} fill={note.pinned ? "currentColor" : "none"} />
        </button>
        <button type="button" aria-label="Delete note" title="Delete" onClick={onDelete} className={cn(ICON_BUTTON, "hover:text-danger")}>
          <Trash2 size={15} />
        </button>
      </div>
      <textarea
        aria-label="Note"
        autoFocus
        value={body}
        onChange={(event) => setBody(event.target.value)}
        onBlur={() => void flush()}
        className={cn(FIELD, "min-h-[200px] flex-1 text-[14px] leading-relaxed")}
      />
    </div>
  );
}
