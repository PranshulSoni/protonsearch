import { useCallback, useEffect, useState } from "react";
import { isTauriRuntime } from "../bridge/api";

/** A note, stored in the Swoop database (index.db, table `notes`). */
export interface NoteItem {
  id: string;
  body: string;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
}

// The browser preview has no database: it keeps notes in localStorage.
const PREVIEW_KEY = "protonsearch_notes";
const readPreview = (): NoteItem[] => JSON.parse(localStorage.getItem(PREVIEW_KEY) ?? "[]") as NoteItem[];
const sortNotes = (notes: NoteItem[]) =>
  [...notes].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);

async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke: tauriInvoke } = await import("@tauri-apps/api/core");
  return tauriInvoke<T>(command, args);
}

/** Notes outside the hook (Swoop's agent). */
export async function listNotes(): Promise<NoteItem[]> {
  return isTauriRuntime() ? invoke<NoteItem[]>("notes_list") : sortNotes(readPreview());
}

/** Adds a note outside the hook (Swoop's agent); open Notes cards refresh from notes:changed. */
export async function addNoteNow(body: string): Promise<void> {
  const now = Date.now();
  const item: NoteItem = { id: crypto.randomUUID(), body: body.trim(), pinned: false, createdAt: now, updatedAt: now };
  if (!item.body) return;
  if (isTauriRuntime()) await invoke("notes_save", { item });
  else localStorage.setItem(PREVIEW_KEY, JSON.stringify([...readPreview(), item]));
}

export function useNotes() {
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setNotes(isTauriRuntime() ? await invoke<NoteItem[]>("notes_list") : sortNotes(readPreview()));
      setError(null);
    } catch (reason) {
      setError(String(reason));
    }
  }, []);

  useEffect(() => {
    void reload();
    if (!isTauriRuntime()) return;
    // Other windows (or Swoop's agent) changing notes refresh this list.
    let off: (() => void) | undefined;
    let disposed = false;
    void import("@tauri-apps/api/event").then(({ listen }) =>
      listen("notes:changed", () => void reload()).then((fn) => (disposed ? fn() : (off = fn))),
    );
    return () => {
      disposed = true;
      off?.();
    };
  }, [reload]);

  /** Saves a new or edited note; resolves to the saved note. */
  const saveNote = useCallback(
    async (note: Pick<NoteItem, "body"> & Partial<NoteItem>): Promise<NoteItem> => {
      const now = Date.now();
      const item: NoteItem = {
        id: note.id ?? crypto.randomUUID(),
        body: note.body.trim(),
        pinned: note.pinned ?? false,
        createdAt: note.createdAt ?? now,
        updatedAt: now,
      };
      if (isTauriRuntime()) await invoke("notes_save", { item });
      else localStorage.setItem(PREVIEW_KEY, JSON.stringify([...readPreview().filter((n) => n.id !== item.id), item]));
      await reload();
      return item;
    },
    [reload],
  );

  const deleteNote = useCallback(
    async (id: string) => {
      if (isTauriRuntime()) await invoke("notes_delete", { id });
      else localStorage.setItem(PREVIEW_KEY, JSON.stringify(readPreview().filter((n) => n.id !== id)));
      await reload();
    },
    [reload],
  );

  return { notes, error, saveNote, deleteNote };
}
