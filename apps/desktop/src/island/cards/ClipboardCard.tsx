import { useEffect, useRef, useState } from "react";
import { Command } from "cmdk";
import {
  Check,
  Code as CodeIcon,
  FileText as FileIcon,
  Image as ImageIcon,
  Link as LinkIcon,
  Pin,
  Type as TextIcon,
  type LucideIcon,
} from "lucide-react";
import { api } from "../../bridge/api";
import type { SearchResult } from "../../bridge/types";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { AnimatedTabs } from "../ui/AnimatedTabs";
import { HighlightRow } from "../ui/HighlightList";
import { CLIP_TABS, clipboardKind, filterClipboard, relativeTime, type ClipTab } from "../islandData";
import { CARD, CardEmpty, CardHeader, CardSkeleton, GROUP, ICON_BUTTON, ROW_DETAIL, ROW_TITLE, RowIcon } from "./CardChrome";

const COPY_FEEDBACK_MS = 1500;

const KIND: Record<ReturnType<typeof clipboardKind>, { label: string; icon: LucideIcon; color: string }> = {
  text: { label: "Text", icon: TextIcon, color: "#6e6e76" },
  links: { label: "Link", icon: LinkIcon, color: "#0a7aff" },
  code: { label: "Code", icon: CodeIcon, color: "#8b5cf6" },
  images: { label: "Image", icon: ImageIcon, color: "#1f9d57" },
  files: { label: "File", icon: FileIcon, color: "#e07a00" },
};

export function ClipboardCard({
  results,
  pending,
  error,
  tab,
  onTab,
  onOpen,
}: {
  results: SearchResult[];
  pending: boolean;
  error: string | null;
  tab: ClipTab;
  onTab: (tab: ClipTab) => void;
  onOpen: (result: SearchResult) => void;
}) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const visible = filterClipboard(results, tab);
  const active = visible.some((result) => result.id === activeId) ? (activeId ?? "") : (visible[0]?.id ?? "");
  const latest = results.reduce((max, result) => Math.max(max, result.meta?.modified ?? 0), 0);
  const hasRows = !error && visible.length > 0;

  useEffect(() => {
    if (!copiedId) return;
    const timer = window.setTimeout(() => setCopiedId(null), COPY_FEEDBACK_MS);
    return () => window.clearTimeout(timer);
  }, [copiedId]);

  // Focus the list so the arrow keys work as soon as the card is shown.
  useEffect(() => {
    if (hasRows) listRef.current?.focus({ preventScroll: true });
  }, [hasRows]);

  const copy = (result: SearchResult) => {
    setCopiedId(result.id);
    onOpen(result);
  };

  // The engine raises clipboard:change after a pin, which refreshes the list.
  const togglePin = (result: SearchResult) => {
    void api.setClipboardPinned(result.id, !result.meta?.pinned).catch(() => undefined);
  };

  let subtitle = "Nothing copied yet";
  if (error) subtitle = "Unavailable";
  else if (pending && results.length === 0) subtitle = "Reading your recent copies…";
  else if (latest) subtitle = `Copied ${relativeTime(latest)}`;

  return (
    <div className={CARD}>
      <CardHeader logo="clipboard" title="Clipboard" subtitle={subtitle} />
      <AnimatedTabs
        part="filters"
        tabs={CLIP_TABS}
        value={tab}
        onChange={onTab}
        label="Clipboard categories"
      />
      <ScrollArea data-part="list" className="min-h-0 flex-1">
        {error ? (
          <CardEmpty title="Clipboard history is unavailable." hint={error} />
        ) : pending && results.length === 0 ? (
          <CardSkeleton />
        ) : visible.length === 0 ? (
          <CardEmpty
            title={results.length === 0 ? "No clipboard history yet." : `Nothing in ${CLIP_TABS.find((item) => item.id === tab)?.label}`}
            hint={
              results.length === 0
                ? "Copied text and images will appear here."
                : tab === "pinned"
                  ? "Pin a clip to keep it here."
                  : "Try another category."
            }
          />
        ) : (
          <Command
            ref={listRef}
            tabIndex={0}
            label="Clipboard history"
            shouldFilter={false}
            value={active}
            onValueChange={setActiveId}
            onKeyDown={(event) => {
              const row = visible.find((result) => result.id === active);
              if (row && event.key.toLowerCase() === "p" && !event.ctrlKey && !event.metaKey && !event.altKey) {
                event.preventDefault();
                togglePin(row);
              }
            }}
            className={cn(GROUP, "outline-none")}
          >
            <Command.List label="Clipboard history">
              {visible.map((result) => {
                const kind = KIND[clipboardKind(result)];
                const Icon = kind.icon;
                const thumb = result.meta?.thumbnailDataUrl;
                const pinned = result.meta?.pinned === true;
                return (
                  <Command.Item key={result.id} value={result.id} onSelect={() => copy(result)}>
                    <HighlightRow layoutId="clipboard-highlight" active={result.id === active}>
                      <div className="flex h-[52px] items-center gap-3 pr-1.5 pl-2.5">
                        <RowIcon color={thumb ? undefined : kind.color}>
                          {thumb ? (
                            <img src={thumb} alt="" className="h-full w-full object-cover" />
                          ) : (
                            <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
                          )}
                        </RowIcon>
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className={ROW_TITLE}>
                            {result.title || "Clipboard item"}
                          </span>
                          <span className={cn(ROW_DETAIL, "tabular-nums")}>
                            {`${kind.label} · ${relativeTime(result.meta?.modified) || "Local clip"}`}
                          </span>
                        </span>
                        {copiedId === result.id ? (
                          <Check size={16} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-ok" />
                        ) : null}
                        <button
                          type="button"
                          tabIndex={-1}
                          aria-label={pinned ? "Unpin clip" : "Pin clip"}
                          aria-pressed={pinned}
                          title={pinned ? "Unpin (P)" : "Pin (P)"}
                          onClick={(event) => {
                            event.stopPropagation();
                            togglePin(result);
                          }}
                          className={cn(ICON_BUTTON, pinned && "text-hi")}
                        >
                          <Pin size={16} strokeWidth={1.75} fill={pinned ? "currentColor" : "none"} aria-hidden="true" />
                        </button>
                      </div>
                    </HighlightRow>
                  </Command.Item>
                );
              })}
            </Command.List>
          </Command>
        )}
      </ScrollArea>
    </div>
  );
}
