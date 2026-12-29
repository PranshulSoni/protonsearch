import { useContext, type ReactNode } from "react";
import { CardEditContext } from "@/lib/cardEdits";
import { cn } from "@/lib/utils";

/**
 * The one look every island card is built from: the app's own icon and a title on top, then
 * rounded groups of rows. Colours come from island-tw.css; `hi` is the card's own accent.
 */

const ART = import.meta.glob<string>("../../assets/plugins/*.svg", { query: "?url", import: "default", eager: true });

const RING = "outline-none focus-visible:ring-2 focus-visible:ring-hi";

export const CARD = "flex max-h-[460px] min-h-0 w-full flex-1 flex-col gap-3 px-4 pt-4 pb-1.5";
/** A rounded block that holds rows or controls. Rows inside are ROW, so the corners nest. */
export const GROUP = "rounded-[20px] bg-raised p-1";
export const ROW = `flex w-full min-w-0 items-center gap-3 rounded-[16px] px-2.5 py-2 text-left ${RING}`;
export const ROW_TITLE = "block truncate text-[14px] font-medium leading-[19px] text-fg";
export const ROW_DETAIL = "block truncate text-[12px] leading-4 text-fg-3";
/** Bare round button for actions in rows. */
export const ICON_BUTTON = `grid size-8 shrink-0 place-items-center rounded-full text-fg-3 hover:bg-hover hover:text-fg disabled:pointer-events-none disabled:opacity-40 ${RING}`;
/** Liquid glass buttons, for actions in the header. */
export const GLASS_BUTTON = `ps-liquid-btn flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium text-fg disabled:opacity-40 ${RING}`;
export const GLASS_ICON = `ps-liquid-btn grid size-8 shrink-0 place-items-center rounded-full text-fg disabled:opacity-40 ${RING}`;
export const PRIMARY_BUTTON = `flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-full bg-hi px-4 text-[13px] font-semibold text-on-hi disabled:opacity-40 ${RING}`;
export const PLAIN_BUTTON = `flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-full bg-raised px-3.5 text-[13px] font-medium text-fg hover:bg-hover disabled:opacity-40 ${RING}`;
/** A box you type in. The input inside is bare; the box shows the focus. */
export const FIELD = "rounded-[16px] bg-raised ring-hi/70 focus-within:ring-[1.5px]";
export const INPUT = "min-w-0 bg-transparent text-[14px] text-fg outline-none placeholder:text-fg-3";

export function CardHeader({
  logo,
  title,
  subtitle,
  end,
  ownTitle = false,
}: {
  /** Name of the icon in src/assets/plugins. */
  logo: string;
  title: string;
  subtitle?: string;
  end?: ReactNode;
  /** The title is content (a month, a city), so a new name for the card goes under it. */
  ownTitle?: boolean;
}) {
  const { name } = useContext(CardEditContext);
  const under = (ownTitle && name) || subtitle;
  return (
    <header data-part="header" className="flex min-h-9 min-w-0 items-center gap-3">
      <img src={ART[`../../assets/plugins/${logo}.svg`]} alt="" className="size-9 shrink-0" />
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-[16px] font-semibold leading-5 tracking-[-0.015em] text-fg">{(!ownTitle && name) || title}</h2>
        {under ? <p className="truncate text-[12px] leading-4 text-fg-3">{under}</p> : null}
      </div>
      {end}
    </header>
  );
}

/** The small coloured square in front of a row, like the ones in iOS Settings. */
export function RowIcon({ color, children }: { color?: string; children: ReactNode }) {
  return (
    <span
      className={cn("grid size-8 shrink-0 place-items-center overflow-hidden rounded-[9px]", color === "var(--ps-toggle)" ? "text-[var(--ps-on-toggle)]" : color ? "text-white" : "bg-active text-fg-2")}
      style={color ? { background: color } : undefined}
    >
      {children}
    </span>
  );
}

export function CardEmpty({ title, hint }: { title: string; hint: string }) {
  return (
    <div role="status" className="flex flex-1 flex-col items-center justify-center gap-1 px-6 py-8 text-center">
      <strong className="text-[15px] font-semibold text-fg">{title}</strong>
      <span className="line-clamp-3 text-[13px] leading-[18px] text-fg-3">{hint}</span>
    </div>
  );
}

/** Placeholder rows while a source loads. No animation, so the island stays calm. */
export function CardSkeleton() {
  return (
    <div aria-hidden="true" className={cn(GROUP, "flex flex-col gap-1")}>
      {[0, 1, 2].map((row) => (
        <span key={row} className="h-12 rounded-[16px] bg-hover" />
      ))}
    </div>
  );
}

export function CardError({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="line-clamp-2 px-1 text-[12px] text-danger">
      {children}
    </p>
  );
}
