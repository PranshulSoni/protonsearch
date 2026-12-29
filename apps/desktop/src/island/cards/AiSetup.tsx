import type { ReactNode } from "react";
import { ChevronRight, KeyRound, Plug } from "lucide-react";
import { runPaiAction } from "../../app/paiActions";
import { cn } from "@/lib/utils";
import { GROUP, ROW, ROW_DETAIL, ROW_TITLE, RowIcon } from "./CardChrome";

/** The ways to give agents an AI. */
export function AiSetup() {
  const way = (icon: ReactNode, color: string, title: string, detail: string, page: string) => (
    <button type="button" onClick={() => void runPaiAction({ do: "app", page })} className={cn(ROW, "hover:bg-hover")}>
      <RowIcon color={color}>{icon}</RowIcon>
      <span className="min-w-0 flex-1">
        <span className={ROW_TITLE}>{title}</span>
        <span className={ROW_DETAIL}>{detail}</span>
      </span>
      <ChevronRight size={16} aria-hidden="true" className="shrink-0 text-fg-3" />
    </button>
  );
  return (
    <div className={cn(GROUP, "mb-1 flex shrink-0 flex-col")}>
      {way(<KeyRound size={16} aria-hidden="true" />, "#a86410", "Use my own API key", "OpenAI, Anthropic, Google and more", "plugin:agents")}
      {way(<Plug size={16} aria-hidden="true" />, "#5b6bd6", "Use an AI app on this PC", "It can make cards for you", "connect")}
    </div>
  );
}
