import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Check } from "lucide-react";
import type { AgentModel } from "../../bridge/types";
import { cn } from "@/lib/utils";
import { INPUT } from "./CardChrome";

/** Every model the agent can run, with a filter. Arrow keys move, Enter picks. */
export function ModelList({
  models,
  value,
  placeholder,
  withDefault = false,
  onPick,
}: {
  models: AgentModel[];
  /** `provider/id`, or null for the default. */
  value: string | null;
  placeholder: string;
  withDefault?: boolean;
  onPick: (model: AgentModel | null) => void;
}) {
  const [filter, setFilter] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const query = filter.trim().toLowerCase();
  const rows = [...(withDefault ? [null] : []), ...models].filter((option) =>
    option ? `${option.provider}/${option.id}`.toLowerCase().includes(query) : "default".includes(query),
  );
  const highlighted = Math.min(active, rows.length - 1);
  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  }, [highlighted]);
  const keys = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActive(Math.min(Math.max(highlighted + (event.key === "ArrowDown" ? 1 : -1), 0), rows.length - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (highlighted >= 0) onPick(rows[highlighted]);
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
      <div ref={listRef} role="listbox" aria-label="Models" className="flex max-h-32 min-h-0 flex-col gap-0.5 overflow-y-auto">
        {rows.map((option, index) => {
          const id = option && `${option.provider}/${option.id}`;
          return (
            <button
              key={id ?? "default"}
              type="button"
              role="option"
              aria-selected={id === value}
              data-active={index === highlighted}
              onMouseEnter={() => setActive(index)}
              onClick={() => onPick(option)}
              className="flex shrink-0 items-center gap-2 rounded-[14px] px-2.5 py-1.5 text-left text-[13px] text-fg outline-none aria-selected:text-hi data-[active=true]:bg-hover"
            >
              <span className="min-w-0 flex-1 truncate">{option?.id ?? "Default"}</span>
              {option ? <span className="shrink-0 text-fg-3">{option.provider}</span> : null}
              <Check size={13} strokeWidth={2} aria-hidden="true" className={id === value ? "shrink-0" : "invisible shrink-0"} />
            </button>
          );
        })}
        {rows.length === 0 ? <p className="px-2.5 py-1.5 text-[12px] text-fg-3">No matching models.</p> : null}
      </div>
    </>
  );
}
