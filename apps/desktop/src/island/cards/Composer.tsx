import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowUp, ChevronDown, File, Paperclip, Square, X } from "lucide-react";
import { api } from "../../bridge/api";
import { levelName, modelName, sourceLogo } from "../../app/swoopAi";
import { cn } from "@/lib/utils";
import { ICON_BUTTON, INPUT, PRIMARY_BUTTON } from "./CardChrome";

/** The message when files are sent without words. */
export const ONLY_FILES = "Go through this.";

export const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** The file as it looks when it is a picture, else a page. */
function FileFace({ path }: { path: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    void api.picture(path).then((found) => gone || setSrc(found), () => undefined);
    return () => void (gone = true);
  }, [path]);
  return src ? <img src={src} alt="" className="size-9 shrink-0 rounded-[9px] object-cover" /> : <File size={16} aria-hidden="true" className="mx-1.5 shrink-0 text-fg-3" />;
}

/** The message box: grows with the text, Enter sends, Shift+Enter starts a new line. */
export function Composer({
  label,
  text,
  onText,
  files,
  onFiles,
  model,
  thinking,
  onModel,
  placeholder,
  focusKey,
  busy,
  onSend,
  onStop,
  onError,
}: {
  label: string;
  text: string;
  onText: (text: string) => void;
  files: string[];
  onFiles: (files: string[]) => void;
  model: string;
  thinking: string | null;
  onModel: () => void;
  placeholder: string;
  /** The box takes the cursor when this changes; without it, only when clicked. */
  focusKey?: string;
  busy: boolean;
  onSend: () => void;
  /** Set while an answer is being written. */
  onStop: (() => void) | null;
  onError: (reason: unknown) => void;
}) {
  const boxRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (focusKey === undefined) return;
    const box = boxRef.current;
    box?.focus();
    box?.setSelectionRange(box.value.length, box.value.length);
  }, [focusKey]);
  const logo = sourceLogo(model.split("/")[0]);
  const filesRef = useRef(files);
  filesRef.current = files;
  const attach = (from: Promise<string[]>) =>
    from.then((picked) => {
      onFiles([...new Set([...filesRef.current, ...picked])]);
      boxRef.current?.focus();
    }, onError);
  return (
    <form
      data-part="add"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        onSend();
      }}
      className="ps-glass shrink-0 rounded-[24px] outline-hi/60 focus-within:outline-[1.5px]"
    >
      {files.length ? (
        <ul aria-label="Attached files" className="flex flex-wrap gap-1.5 px-3 pt-3">
          {files.map((path) => (
            <li key={path} title={path} className="flex h-11 max-w-52 items-center gap-1.5 rounded-[13px] bg-active px-1 text-[12px] text-fg">
              <FileFace path={path} />
              <span className="truncate">{fileName(path)}</span>
              <button
                type="button"
                aria-label={`Remove ${fileName(path)}`}
                onClick={() => onFiles(files.filter((one) => one !== path))}
                className={cn(ICON_BUTTON, "size-7")}
              >
                <X size={12} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {/* The hidden copy of the text gives the box its height. */}
      <div className="grid max-h-28 overflow-y-auto px-4 pt-3 text-[15px] leading-[21px] [scrollbar-width:none] *:[grid-area:1/1]">
        <span aria-hidden="true" className="invisible whitespace-pre-wrap break-words">{text + "\u200b"}</span>
        <textarea
          ref={boxRef}
          aria-label={label}
          rows={1}
          value={text}
          onChange={(event) => onText(event.target.value)}
          onPaste={(event) => {
            // Text wins: Word and Excel copy a picture of it as well.
            const { types } = event.clipboardData;
            if (!types.includes("Files") || types.includes("text/plain")) return;
            event.preventDefault();
            void attach(api.pasteFiles());
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            onSend();
          }}
          placeholder={placeholder}
          className={cn(INPUT, "resize-none overflow-hidden break-words text-[15px] leading-[21px]")}
        />
      </div>
      <div className="flex items-center gap-1 p-2">
        <button type="button" aria-label="Add files" title="Add files, or paste them with Ctrl+V" onClick={() => void attach(api.pickFiles())} className={ICON_BUTTON}>
          <Paperclip size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          title="Choose the AI and how much it thinks"
          onClick={onModel}
          className="flex h-8 min-w-0 items-center gap-1 rounded-full px-2.5 text-[12px] font-medium text-fg-2 outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-hi"
        >
          {logo ? <img src={logo} alt="" className="size-4 shrink-0 rounded-[5px] bg-white p-px" /> : null}
          <span className="truncate">{modelName(model)}</span>
          {thinking ? <span className="shrink-0 text-fg-3">{levelName(thinking)}</span> : null}
          <ChevronDown size={13} aria-hidden="true" className="shrink-0" />
        </button>
        <span className="flex-1" />
        {onStop ? (
          <button type="button" aria-label="Stop" title="Stop" onClick={onStop} className={cn(ICON_BUTTON, "bg-active text-fg")}>
            <Square size={12} fill="currentColor" aria-hidden="true" />
          </button>
        ) : (
          <button
            type="submit"
            aria-label="Send"
            disabled={busy || !(text.trim() || files.length)}
            className={cn(PRIMARY_BUTTON, "size-8 px-0 disabled:bg-active disabled:text-fg-3 disabled:opacity-100")}
          >
            <ArrowUp size={17} strokeWidth={2.5} aria-hidden="true" />
          </button>
        )}
      </div>
    </form>
  );
}
