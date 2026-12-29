import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown, FolderGit2, GitBranch, GitCommitHorizontal, type LucideIcon } from "lucide-react";
import { api } from "../../bridge/api";
import type { SearchResult } from "../../bridge/types";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { relativeTime } from "../islandData";
import { HighlightRow } from "../ui/HighlightList";
import { CARD, CardEmpty, CardHeader, CardSkeleton, GROUP, PLAIN_BUTTON, ROW, ROW_DETAIL, ROW_TITLE, RowIcon } from "./CardChrome";
import { DrillHeader, Pane } from "./controlsShared";

/** Commit subtitles end with the repo path, which the project picker already names. */
function detail(result: SearchResult): string {
  const text = result.meta?.label || result.subtitle;
  const path = result.path;
  const trimmed = path && text.endsWith(` - ${path}`) ? text.slice(0, -(path.length + 3)) : text;
  return trimmed.replace(/ - /g, " · ");
}

/** The checked-out branch, from the repository row's subtitle ("Repository - main"). */
function headBranch(repo: SearchResult | undefined): string | null {
  return repo?.subtitle.match(/^Repository - (.+)$/)?.[1] ?? null;
}

function Picker({
  icon: Icon,
  label,
  value,
  onClick,
  className,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={`${label}: ${value}`}
      onClick={onClick}
      className={cn(PLAIN_BUTTON, "h-9 min-w-0 shrink justify-start", className)}
    >
      <Icon size={15} aria-hidden="true" data-accent="text" className="shrink-0 text-fg-3" />
      <span className="min-w-0 flex-1 truncate text-left">{value}</span>
      <ChevronDown size={14} aria-hidden="true" className="shrink-0 text-fg-3" />
    </button>
  );
}

function Choices({
  title,
  items,
  onPick,
  onBack,
}: {
  title: string;
  items: Array<{ id: string; label: string; hint?: string; current: boolean }>;
  onPick: (id: string) => void;
  onBack: () => void;
}) {
  return (
    <Pane onEscape={onBack}>
      <DrillHeader title={title} onBack={onBack} />
      <ScrollArea className="min-h-0 flex-1">
        <div role="group" aria-label={title} className={cn(GROUP, "flex flex-col gap-0.5")}>
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-current={item.current || undefined}
              onClick={() => onPick(item.id)}
              className={cn(ROW, "min-h-11 hover:bg-hover")}
            >
              <span className="min-w-0 flex-1">
                <span className={ROW_TITLE}>{item.label}</span>
                {item.hint ? <span className={ROW_DETAIL}>{item.hint}</span> : null}
              </span>
              {item.current ? <Check size={17} strokeWidth={2.5} aria-hidden="true" className="shrink-0 text-hi" /> : null}
            </button>
          ))}
        </div>
      </ScrollArea>
    </Pane>
  );
}

export function GitCard({
  results,
  pending,
  error,
  onOpen,
}: {
  results: SearchResult[];
  pending: boolean;
  error: string | null;
  onOpen: (result: SearchResult) => void;
}) {
  const repos = useMemo(() => results.filter((result) => result.kind === "git_repository"), [results]);
  const [repoPath, setRepoPath] = useState<string | null>(null);
  // null = the checked-out branch, whose commits are already indexed.
  const [branch, setBranch] = useState<string | null>(null);
  const [view, setView] = useState<"commits" | "projects" | "branches">("commits");
  const [loaded, setLoaded] = useState<{ key: string; rows: SearchResult[] } | null>(null);
  const [picked, setPicked] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const repo = repos.find((result) => result.path === repoPath) ?? repos[0];
  const head = headBranch(repo);
  const branches = repo?.meta?.branches?.length ? repo.meta.branches : head ? [head] : [];
  const logKey = `${repo?.path ?? ""}\n${branch ?? ""}`;

  // Any other branch is read on demand.
  useEffect(() => {
    if (!repo?.path || !branch) return;
    let live = true;
    const done = (rows: SearchResult[]) => {
      if (live) setLoaded({ key: logKey, rows });
    };
    api.gitBranchCommits(repo.path, branch).then(done, () => done([]));
    return () => {
      live = false;
    };
  }, [logKey]);

  const commits = useMemo(
    () =>
      !branch
        ? results.filter((result) => result.kind === "git_commit" && result.path === repo?.path)
        : loaded?.key === logKey
          ? loaded.rows
          : null,
    [branch, loaded, logKey, repo?.path, results],
  );
  const rows = commits ?? [];
  const current = Math.min(picked, Math.max(0, rows.length - 1));
  const hasRows = view === "commits" && rows.length > 0;

  // Focus the list so the arrow keys work as soon as the card is shown.
  useEffect(() => {
    if (hasRows) listRef.current?.focus({ preventScroll: true });
  }, [hasRows]);

  const choose = (nextRepo: string | null, nextBranch: string | null) => {
    setRepoPath(nextRepo);
    setBranch(nextBranch);
    setPicked(0);
    setView("commits");
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const result = rows[current];
    if (!result) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setPicked((current + step + rows.length) % rows.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      onOpen(result);
    }
  };

  let body;
  if (error) {
    body = <CardEmpty title="This source is unavailable." hint={error} />;
  } else if (pending && results.length === 0) {
    body = <CardSkeleton />;
  } else if (!repo) {
    body = <CardEmpty title="No Git activity yet." hint="Turn on reading repositories on the Git plugin's page." />;
  } else if (view === "projects") {
    body = (
      <Choices
        title="Projects"
        items={repos.map((result) => {
          const count = result.meta?.branches?.length ?? 0;
          return {
            id: result.path ?? result.id,
            label: result.title,
            hint: [headBranch(result), count > 1 ? `${count} branches` : null].filter(Boolean).join(" · "),
            current: result === repo,
          };
        })}
        onPick={(path) => choose(path, null)}
        onBack={() => setView("commits")}
      />
    );
  } else if (view === "branches") {
    body = (
      <Choices
        title="Branches"
        items={branches.map((name) => ({
          id: name,
          label: name,
          hint: name === head ? "Checked out" : undefined,
          current: name === (branch ?? head),
        }))}
        onPick={(name) => choose(repo.path ?? null, name === head ? null : name)}
        onBack={() => setView("commits")}
      />
    );
  } else {
    body = (
      <>
        <div data-part="filters" className="flex gap-2">
          <Picker icon={FolderGit2} label="Project" value={repo.title} onClick={() => setView("projects")} className="flex-1" />
          <Picker
            icon={GitBranch}
            label="Branch"
            value={branch ?? head ?? "Detached"}
            onClick={() => setView("branches")}
            className="max-w-[45%]"
          />
        </div>
        {commits === null ? (
          <CardSkeleton />
        ) : rows.length === 0 ? (
          <p className="px-1 pb-3 text-[13px] text-fg-3">No commits on this branch.</p>
        ) : (
          <ScrollArea data-part="list" className="min-h-0 flex-1">
            <div
              ref={listRef}
              role="group"
              aria-label="Git activity"
              tabIndex={0}
              onKeyDown={handleKeyDown}
              className={cn(GROUP, "flex flex-col outline-none")}
            >
              {rows.map((result, index) => {
                const time = relativeTime(result.meta?.modified);
                return (
                  <HighlightRow
                    key={result.id}
                    layoutId="git-highlight"
                    active={index === current}
                    onHover={() => setPicked(index)}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setPicked(index);
                        onOpen(result);
                      }}
                      className={ROW}
                    >
                      <RowIcon>
                        <GitCommitHorizontal size={18} aria-hidden="true" data-accent="text" />
                      </RowIcon>
                      <span className="min-w-0 flex-1">
                        <span className={ROW_TITLE}>{result.title}</span>
                        <span className={ROW_DETAIL}>{detail(result)}</span>
                      </span>
                      {time ? <span className="shrink-0 text-[12px] tabular-nums text-fg-3">{time}</span> : null}
                    </button>
                  </HighlightRow>
                );
              })}
            </div>
          </ScrollArea>
        )}
      </>
    );
  }

  return (
    <div className={CARD}>
      {view === "commits" || !repo ? (
        <CardHeader
          logo="git"
          title="Git"
          subtitle={repos.length ? `${repos.length} ${repos.length === 1 ? "project" : "projects"}` : "Recent commits"}
        />
      ) : null}
      {body}
    </div>
  );
}
