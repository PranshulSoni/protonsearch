// The Swoop card's own AI: connecting one, and choosing the model and how much it thinks.

import { useState } from "react";
import { ChevronRight, KeyRound, Plus } from "lucide-react";
import { runPaiAction } from "../../app/paiActions";
import { describeSource, levelFor, levelName, pickSwoopModel, sourceLogo, useAiSources } from "../../app/swoopAi";
import { cn } from "@/lib/utils";
import { ScrollArea } from "@/components/ui/scroll-area";
import { AnimatedTabs } from "../ui/AnimatedTabs";
import { CardError, GLASS_BUTTON, GROUP, PLAIN_BUTTON, PRIMARY_BUTTON, ROW, ROW_DETAIL, ROW_TITLE, RowIcon } from "./CardChrome";
import { DrillHeader, Pane } from "./controlsShared";
import { ModelList } from "./ModelList";

/** The AI apps on this PC and the user's keys. Swoop has no AI of its own to give away. */
export function Connections({ onChanged, onChoose }: { onChanged: () => void; /** Set while no model is chosen. */ onChoose?: () => void }) {
  const { sources, error, step, connect, disconnect, stopWaiting } = useAiSources(onChanged);
  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className={cn(GROUP, "mb-1 flex flex-col")}>
        {sources ? null : <p role="status" className="px-2.5 py-3 text-[13px] text-fg-3">Looking for your AI apps…</p>}
        {sources?.map((source) => {
          const now = step(source);
          const { detail, button: action } = describeSource(source, now);
          const choose = !action && onChoose && source.models.length > 0;
          const button = choose ? "Use" : action;
          const logo = sourceLogo(source.id);
          return (
            <div key={source.id} className={ROW}>
              <RowIcon color={logo ? "#fff" : undefined}>{logo ? <img src={logo} alt="" className="size-5" /> : <KeyRound size={16} aria-hidden="true" />}</RowIcon>
              <span className="min-w-0 flex-1" aria-live="polite">
                <span className={ROW_TITLE}>{source.name}</span>
                <span className={cn(ROW_DETAIL, source.state === "connected" && !now && "text-ok")}>{detail}</span>
              </span>
              {button ? (
                <button
                  type="button"
                  aria-label={`${button} ${source.name}`}
                  onClick={() => (choose ? onChoose() : now === "signing_in" ? stopWaiting() : void (button === "Disconnect" ? disconnect(source) : connect(source)))}
                  className={button === "Connect" || button === "Sign in" || choose ? PRIMARY_BUTTON : cn(PLAIN_BUTTON, "bg-active")}
                >
                  {button}
                </button>
              ) : null}
            </div>
          );
        })}
        <button type="button" onClick={() => void runPaiAction({ do: "app", page: "plugin:swoop" })} className={cn(ROW, "hover:bg-hover")}>
          <RowIcon>
            <Plus size={17} aria-hidden="true" />
          </RowIcon>
          <span className="min-w-0 flex-1">
            <span className={ROW_TITLE}>Add another</span>
            <span className={ROW_DETAIL}>Your own API key, or an AI running on this PC</span>
          </span>
          <ChevronRight size={16} aria-hidden="true" className="shrink-0 text-fg-3" />
        </button>
      </div>
      {error ? <CardError>{error}</CardError> : null}
    </ScrollArea>
  );
}

/** Which AI answers, sorted by where it comes from, and how long it thinks first. */
export function ModelPane({
  model,
  thinking,
  onBack,
  onConnections,
  onChanged,
}: {
  model: string | null;
  thinking: string | null;
  onBack: () => void;
  onConnections: () => void;
  onChanged: () => void;
}) {
  const { sources, error } = useAiSources();
  const [failed, setFailed] = useState<string | null>(null);
  // Shown at once; the settings follow.
  const [picked, setPicked] = useState({ model, thinking });
  const withModels = sources?.filter((source) => source.models.length);
  const levels = withModels?.flatMap((source) => source.models).find((one) => one.id === picked.model)?.levels ?? [];
  const pick = (next: string, of: string[], level: string | null) => {
    setPicked({ model: next, thinking: levelFor(of, level) });
    setFailed(null);
    pickSwoopModel(next, of, level).then(onChanged, (reason) => setFailed(String(reason)));
  };
  return (
    <Pane onEscape={onBack}>
      <DrillHeader
        title="Choose the AI"
        onBack={onBack}
        end={
          <button type="button" onClick={onConnections} className={GLASS_BUTTON}>
            Connections
          </button>
        }
      />
      <div className={cn(GROUP, "flex min-h-0 flex-1 flex-col gap-1 p-2")}>
        {withModels ? (
          <ModelList
            sources={withModels}
            value={picked.model}
            placeholder="Search models"
            onPick={(next) => next && pick(next.id, next.levels, picked.thinking)}
            className="flex-1"
          />
        ) : (
          <p role="status" className="px-2 py-1.5 text-[13px] text-fg-3">Looking for your models…</p>
        )}
      </div>
      {levels.length ? (
        <div className="mb-1 flex shrink-0 flex-col gap-1.5">
          <span className="px-1 text-[12px] font-semibold text-fg-3">Reasoning: more is smarter, less is faster</span>
          <AnimatedTabs
            tabs={levels.map((level) => ({ id: level, label: levelName(level) }))}
            value={levelFor(levels, picked.thinking)!}
            onChange={(level) => pick(picked.model!, levels, level)}
            label="Reasoning"
          />
        </div>
      ) : null}
      {failed ?? error ? <CardError>{failed ?? error}</CardError> : null}
    </Pane>
  );
}
