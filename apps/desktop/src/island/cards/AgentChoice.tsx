// Choosing who does an agent's work: the AI app or key, its model, and how much it thinks.

import { KeyRound } from "lucide-react";
import { runPaiAction } from "../../app/paiActions";
import { levelFor, levelName, sourceLogo, useAgentChoice, type AgentOption } from "../../app/swoopAi";
import { cn } from "@/lib/utils";
import { AnimatedTabs } from "../ui/AnimatedTabs";
import { CardError, GROUP, PRIMARY_BUTTON, ROW, ROW_DETAIL, ROW_TITLE, RowIcon } from "./CardChrome";
import { DrillHeader, Pane } from "./controlsShared";
import { ModelList } from "./ModelList";

const openKeys = () => void runPaiAction({ do: "app", page: "plugin:agents" });

function OptionIcon({ option }: { option: AgentOption }) {
  const logo = sourceLogo(option.id);
  return <RowIcon color={logo ? "#fff" : undefined}>{logo ? <img src={logo} alt="" className="size-5" /> : <KeyRound size={16} aria-hidden="true" />}</RowIcon>;
}

/** The first time: every agent there is, one button each. */
export function AgentSetup({ onChanged }: { onChanged: () => void }) {
  const { options, describe, act, error } = useAgentChoice({ model: null, thinking: null, onChanged, onAddKey: openKeys });
  return (
    <>
      <div className={cn(GROUP, "mb-1 flex shrink-0 flex-col")}>
        {options ? null : <p role="status" className="px-2.5 py-3 text-[13px] text-fg-3">Looking for your AI apps…</p>}
        {options?.map((option) => {
          const { detail, button } = describe(option);
          return (
            <div key={option.id} className={ROW}>
              <OptionIcon option={option} />
              <span className="min-w-0 flex-1" aria-live="polite">
                <span className={ROW_TITLE}>{option.name}</span>
                <span className={ROW_DETAIL}>{detail}</span>
              </span>
              {button ? (
                <button type="button" aria-label={`${button} ${option.name}`} onClick={() => act(option)} className={PRIMARY_BUTTON}>
                  {button}
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
      {error ? <CardError>{error}</CardError> : null}
    </>
  );
}

/** Agent, then model, then reasoning. Each click is saved at once. */
export function AgentPane({ model, thinking, onBack, onChanged }: { model: string | null; thinking: string | null; onBack: () => void; onChanged: () => void }) {
  const choice = useAgentChoice({ model, thinking, onChanged, onAddKey: openKeys });
  const { options, current, levels, describe, act, pick } = choice;
  const models = current?.sources.filter((source) => source.models.length) ?? [];
  return (
    <Pane onEscape={onBack}>
      <DrillHeader title="Choose the agent" onBack={onBack} />
      {options ? (
        <div role="radiogroup" aria-label="Agent" className="grid shrink-0 grid-cols-4 gap-2">
          {options.map((option) => {
            const { detail, button } = describe(option);
            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={option === current}
                onClick={() => act(option)}
                className="flex min-w-0 flex-col items-center gap-1.5 rounded-[20px] bg-raised px-1.5 pt-3 pb-2.5 text-center outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-hi aria-checked:ring-2 aria-checked:ring-hi aria-checked:ring-inset"
              >
                <OptionIcon option={option} />
                <span className="w-full min-w-0">
                  <span className="block truncate text-[13px] font-medium leading-[18px] text-fg">{option.name}</span>
                  <span className={cn("block truncate text-[12px] leading-4", button === "Use" || !button ? "text-fg-3" : "text-hi")}>{button === "Use" || !button ? detail : button}</span>
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
      <div className={cn(GROUP, "flex min-h-0 flex-1 flex-col gap-1 p-2")}>
        {options ? (
          models.length ? (
            <ModelList key={current!.id} sources={models} value={choice.model} placeholder="Search models" headings={!current!.app} onPick={(next) => pick(next)} className="flex-1" />
          ) : (
            <p className="px-2 py-1.5 text-[13px] text-fg-3">Pick an agent above.</p>
          )
        ) : (
          <p role="status" className="px-2 py-1.5 text-[13px] text-fg-3">Looking for your AI apps…</p>
        )}
      </div>
      {levels.length ? (
        <div className="mb-1 flex shrink-0 flex-col gap-1.5">
          <span className="px-1 text-[12px] font-semibold text-fg-3">Reasoning: more is smarter, less is faster</span>
          <AnimatedTabs
            tabs={levels.map((level) => ({ id: level, label: levelName(level) }))}
            value={levelFor(levels, choice.thinking)!}
            onChange={(level) => {
              const now = models.flatMap((source) => source.models).find((one) => one.id === choice.model);
              if (now) pick(now, level);
            }}
            label="Reasoning"
          />
        </div>
      ) : null}
      {choice.error ? <CardError>{choice.error}</CardError> : null}
    </Pane>
  );
}
