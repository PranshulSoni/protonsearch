import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Check } from "lucide-react";
import type { AiModel, AiSource } from "../../bridge/types";
import { modelName, sourceLogo } from "../../app/swoopAi";
import { cn } from "@/lib/utils";
import { INPUT } from "./CardChrome";

type Source = Pick<AiSource, "id" | "name" | "models">;

/** Every model to choose from under the source it comes from, with a search. Arrow keys move, Enter picks. */
export function ModelList({
  sources,
  value,
  placeholder,
  withDefault = false,
  onPick,
  className = "max-h-32",
}: {
  sources: Source[];
  /** `source/model`, or null for the default. */
  value: string | null;
  placeholder: string;
  withDefault?: boolean;
  onPick: (model: AiModel | null) => void;
  /** The list's height. */
  className?: string;
}) {
  const all = [
    ...(withDefault ? [{ model: null, source: null }] : []),
    ...sources.flatMap((source) => source.models.map((model) => ({ model, source }))),
  ];
  const [filter, setFilter] = useState("");
  // Starts at the one in use.
  const [active, setActive] = useState(() => Math.max(0, all.findIndex((row) => (row.model?.id ?? null) === value)));
  const listRef = useRef<HTMLDivElement>(null);
  const words = filter.trim().toLowerCase().split(/\s+/);
  const rows = all.filter(({ model, source }) => {
    const text = model ? `${model.id} ${modelName(model.id)} ${source!.name}`.toLowerCase() : "default";
    return words.every((word) => text.includes(word));
  });
  const highlighted = Math.min(active, rows.length - 1);
  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  }, [highlighted]);
  // Opens with the one in use in the middle, also while the island is still growing to its size.
  useEffect(() => {
    const list = listRef.current!;
    const observer = new ResizeObserver(() => list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "center" }));
    observer.observe(list);
    const timer = window.setTimeout(() => observer.disconnect(), 700);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, []);
  const keys = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActive(Math.min(Math.max(highlighted + (event.key === "ArrowDown" ? 1 : -1), 0), rows.length - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (highlighted >= 0) onPick(rows[highlighted].model);
    }
  };
  return (
    <>
      <input
        aria-label="Filter models"
        autoFocus
        value={filter}
        onChange={(event) => {
          setFilter(event.target.value);
          setActive(0);
        }}
        onKeyDown={keys}
        placeholder={placeholder}
        className={cn(INPUT, "h-8 shrink-0 px-2 text-[13px]")}
      />
      <div ref={listRef} role="listbox" aria-label="Models" className={cn("flex min-h-0 flex-col gap-0.5 overflow-y-auto", className)}>
        {rows.map(({ model, source }, index) => {
          const id = model?.id ?? null;
          const logo = source && sourceLogo(source.id);
          return (
            <div key={id ?? "default"} role="presentation" className="contents">
              {source && source !== rows[index - 1]?.source ? (
                <p role="presentation" className="flex shrink-0 items-center gap-1.5 px-2.5 pt-2 pb-1 text-[12px] font-semibold text-fg-3">
                  {logo ? <img src={logo} alt="" className="size-4 rounded-[5px] bg-white p-px" /> : null}
                  {source.name}
                </p>
              ) : null}
              <button
                type="button"
                role="option"
                aria-selected={id === value}
                data-active={index === highlighted}
                title={model?.detail ?? undefined}
                onMouseEnter={() => setActive(index)}
                onClick={() => onPick(model)}
                className="flex w-full shrink-0 items-center gap-2 rounded-[14px] px-2.5 py-1.5 text-left text-[14px] text-fg outline-none aria-selected:text-hi data-[active=true]:bg-hover"
              >
                <span className="shrink-0">{model ? modelName(model.id) : "Default"}</span>
                <span className="min-w-0 flex-1 truncate text-[12px] text-fg-3">{model?.detail}</span>
                <Check size={14} strokeWidth={2.25} aria-hidden="true" className={id === value ? "shrink-0" : "invisible shrink-0"} />
              </button>
            </div>
          );
        })}
        {rows.length === 0 ? <p className="px-2.5 py-1.5 text-[12px] text-fg-3">No matching models.</p> : null}
      </div>
    </>
  );
}
