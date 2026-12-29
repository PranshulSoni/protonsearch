import { useState, type ReactNode } from "react";
import { ChevronRight, KeyRound, Plug, Wallet } from "lucide-react";
import { runPaiAction } from "../../app/paiActions";
import { cancelPay, connectPay, usePayStep } from "../../app/payAsYouGo";
import { cn } from "@/lib/utils";
import { CardError, GROUP, PLAIN_BUTTON, PRIMARY_BUTTON, ROW, ROW_DETAIL, ROW_TITLE, RowIcon } from "./CardChrome";

const TITLE = { preparing: "Getting things ready", browser: "Finish in your browser", none: "Pay as you go" };
const DETAIL = {
  preparing: "Only the first time. It can take a few minutes.",
  browser: "Sign in to OpenRouter and allow Swoop.",
  none: "Add a few dollars and use any AI. No subscription. You pay OpenRouter, not Swoop.",
};

/** Connects the user's own OpenRouter account. */
export function PayRow({ onConnected }: { onConnected: () => void }) {
  const step = usePayStep();
  const [error, setError] = useState<string | null>(null);
  const connect = async () => {
    setError(null);
    try {
      await connectPay();
      onConnected();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };
  return (
    <>
      <div className="ps-glass flex shrink-0 items-center gap-3 rounded-[22px] p-3.5">
        <RowIcon color="#1f8a4c">
          <Wallet size={17} aria-hidden="true" />
        </RowIcon>
        <div className="min-w-0 flex-1" role="status">
          <p className="text-[15px] font-semibold leading-5 text-fg">{TITLE[step ?? "none"]}</p>
          <p className="text-[12px] leading-4 text-fg-2">{DETAIL[step ?? "none"]}</p>
        </div>
        <button type="button" onClick={() => void (step ? cancelPay() : connect())} className={step ? PLAIN_BUTTON : PRIMARY_BUTTON}>
          {step ? "Cancel" : "Connect"}
        </button>
      </div>
      {error ? <CardError>{error}</CardError> : null}
    </>
  );
}

/** The three ways to give Swoop an AI. Swoop has none of its own to give away. */
export function AiSetup({ onConnected }: { onConnected: () => void }) {
  const other = (icon: ReactNode, color: string, title: string, detail: string, page: string) => (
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
    <>
      <PayRow onConnected={onConnected} />
      <div className={cn(GROUP, "mb-1 flex shrink-0 flex-col")}>
        {other(<KeyRound size={16} aria-hidden="true" />, "#a86410", "Use my own API key", "OpenAI, Anthropic, Google and more", "plugin:agents")}
        {other(<Plug size={16} aria-hidden="true" />, "#5b6bd6", "Use an AI app on this PC", "It can make cards for you", "connect")}
      </div>
    </>
  );
}
