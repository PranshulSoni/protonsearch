import { currentAssistantName } from "../islandDims";
import { useEffect, useRef, useState } from "react";
import { ChevronLeft, Pin, SquarePen, StickyNote, Trash2 } from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { useNotes, type NoteItem } from "../../lib/notesStore";
import { relativeTime } from "../../app/describe";
import { HighlightRow } from "../ui/HighlightList";
import { CardEmpty, CardHeader } from "./CardChrome";

/**
 * Notes card. The list page shows your notes and a liquid glass "New note" button; a note
 * opens on one Apple Notes-style page: header (back, pin, delete), a large title line,
 * normal body text, and a footer with the save state. Edits save as you type. Notes live
 * in the ProtonSearch database (index.db), so they survive restarts.
 */

const ICON_BUTTON =
  "grid size-8 shrink-0 place-items-center rounded-full text-fg-3 outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-hi";

/** A note's first line is its title; the rest is its body. */
const splitNote = (text: string) => {
  const [title = "", ...rest] = text.split("\n");
  return { title, body: rest.join("\n") };
};

export function NotesCard({ newNote = 0 }: { newNote?: number }) {
  const { notes, error, saveNote, deleteNote } = useNotes();
  // null = the list; "new" = a blank note; otherwise the id of the open note.
  const [openId, setOpenId] = useState<string | null>(null);
  const [selected, setSelected] = useState(0);
  // Bumped per opening: the page keeps its state when a new note gets its id on first save.
  const [session, setSession] = useState(0);
  const open = (id: string) => {
    setSession((n) => n + 1);
    setOpenId(id);
  };
  // The quick-note shortcut bumps newNote: start a blank note (its title field takes focus).
  useEffect(() => {
    if (newNote > 0) open("new");
  }, [newNote]);
  const opened = openId && openId !== "new" ? (notes.find((note) => note.id === openId) ?? null) : null;

  if (openId) {
    return (
      <NotePage
        key={session}
        note={opened}
        onBack={() => setOpenId(null)}
        onSaved={(saved) => openId === "new" && setOpenId(saved.id)}
        onSave={saveNote}
        onDelete={() => {
          if (opened) void deleteNote(opened.id);
          setOpenId(null);
        }}
      />
    );
  }

  return (
    <div className="flex max-h-[460px] min-h-0 flex-1 flex-col gap-3 p-4">
      <CardHeader
        icon={StickyNote}
        title="Notes"
        subtitle={notes.length === 1 ? "1 note" : `${notes.length} notes`}
        end={
          <button
            type="button"
            onClick={() => open("new")}
            className="ps-liquid-btn flex h-9 items-center gap-1.5 rounded-full px-4 text-[13px] font-medium text-fg outline-none focus-visible:ring-2 focus-visible:ring-hi"
          >
            <SquarePen size={15} /> New note
          </button>
        }
      />
      {error ? <p role="alert" className="line-clamp-2 text-[12px] text-danger">{error}</p> : null}

      {notes.length === 0 ? (
        <CardEmpty title="No notes yet" hint={`Press New note, or ask ${currentAssistantName()} to note something.`} />
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          <div role="list" aria-label="Notes" className="flex flex-col gap-0.5">
            {notes.map((note, index) => {
              const { title, body } = splitNote(note.body);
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
                    onClick={() => open(note.id)}
                    className="flex w-full items-start gap-2.5 px-2.5 py-2 text-left outline-none"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-1.5 text-[14px] font-semibold leading-5 text-fg">
                        {note.pinned ? <Pin size={11} className="shrink-0 text-hi" fill="currentColor" aria-label="Pinned" /> : null}
                        <span className="truncate">{title}</span>
                      </p>
                      <p className="truncate text-[12px] leading-4 text-fg-3">
                        <span className="tabular-nums">{relativeTime(note.updatedAt)}</span>
                        {body.trim() ? " · " + body.replace(/\n/g, " ").trim() : ""}
                      </p>
                    </div>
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

/** One note on one page. A new note is created on its first save. */
function NotePage({
  note,
  onBack,
  onSave,
  onSaved,
  onDelete,
}: {
  note: NoteItem | null;
  onBack: () => void;
  onSave: (note: Partial<NoteItem> & { body: string }) => Promise<NoteItem>;
  onSaved: (note: NoteItem) => void;
  onDelete: () => void;
}) {
  const initial = splitNote(note?.body ?? "");
  const [title, setTitle] = useState(initial.title);
  const [body, setBody] = useState(initial.body);
  const [status, setStatus] = useState<"saved" | "saving" | "editing">("saved");
  const saved = useRef(note);
  const text = (title.trim() + (body.trim() ? "\n" + body.trimEnd() : "")).trim();
  const latest = useRef(text);
  latest.current = text;
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  const flush = async () => {
    const value = latest.current;
    if (!value || value === saved.current?.body) return;
    setStatus("saving");
    const next = await onSave({ ...(saved.current ?? {}), body: value });
    saved.current = next;
    onSaved(next);
    setStatus("saved");
  };

  // Saves shortly after you stop typing.
  useEffect(() => {
    if (!text || text === saved.current?.body) return;
    setStatus("editing");
    const timer = window.setTimeout(() => void flush(), 600);
    return () => window.clearTimeout(timer);
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps

  const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
  const pinned = saved.current?.pinned ?? false;

  return (
    <div className="flex max-h-[460px] min-h-0 flex-1 flex-col">
      <header className="flex items-center gap-1 px-2 pt-2">
        <button
          type="button"
          onClick={() => void flush().finally(onBack)}
          className="flex h-8 items-center gap-0.5 rounded-full pr-3 pl-1 text-[14px] font-medium text-hi outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-hi"
        >
          <ChevronLeft size={18} /> Notes
        </button>
        <span className="flex-1" />
        <button
          type="button"
          aria-label={pinned ? "Unpin note" : "Pin note"}
          title={pinned ? "Unpin" : "Pin to top"}
          disabled={!saved.current}
          onClick={() =>
            saved.current && void onSave({ ...saved.current, body: latest.current || saved.current.body, pinned: !pinned }).then((n) => (saved.current = n))
          }
          className={cn(ICON_BUTTON, pinned && "text-hi", "disabled:opacity-40")}
        >
          <Pin size={15} fill={pinned ? "currentColor" : "none"} />
        </button>
        <button type="button" aria-label="Delete note" title="Delete" onClick={onDelete} className={cn(ICON_BUTTON, "hover:text-danger")}>
          <Trash2 size={15} />
        </button>
      </header>

      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col px-5 pt-1 pb-3">
          <input
            aria-label="Title"
            autoFocus
            value={title}
            placeholder="Title"
            onChange={(event) => setTitle(event.target.value.replace(/\n/g, " "))}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                bodyRef.current?.focus();
              }
            }}
            onBlur={() => void flush()}
            className="h-10 w-full bg-transparent text-[22px] font-bold text-fg outline-none placeholder:text-fg-3"
          />
          <textarea
            ref={bodyRef}
            aria-label="Note"
            value={body}
            placeholder="Start writing…"
            rows={7}
            onChange={(event) => setBody(event.target.value)}
            onBlur={() => void flush()}
            className="w-full resize-none bg-transparent text-[14px] leading-relaxed text-fg outline-none placeholder:text-fg-3"
          />
        </div>
      </ScrollArea>

      <footer className="flex items-center justify-between border-t border-line px-5 py-2 text-[11px] text-fg-3">
        <span>
          {status === "saving"
            ? "Saving…"
            : status === "editing"
              ? "Editing"
              : saved.current
                ? `Saved · ${relativeTime(saved.current.updatedAt)}`
                : "New note"}
        </span>
        <span className="tabular-nums">{words === 1 ? "1 word" : `${words} words`}</span>
      </footer>
    </div>
  );
}
