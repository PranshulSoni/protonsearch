import { useEffect, useId, useRef } from "react";
import { motion, useReducedMotion, type Transition } from "motion/react";
import type { IslandCardId } from "../../bridge/types";
import { cn } from "@/lib/utils";
import { islandCardLabel } from "../islandDims";

/** Most dots in the row; with more cards it shows the ones around the active card. */
const MOST = 15;

const GLIDE: Transition = { type: "spring", stiffness: 420, damping: 34 };

/**
 * Card dots with a gooey active blob. The blob shares one layoutId, so it glides
 * from dot to dot, and the SVG filter merges it with the dots it passes.
 */
export function GooeyNav({
  cards,
  active,
  compact,
  onSelect,
  onHold,
}: {
  cards: IslandCardId[];
  active: IslandCardId;
  compact: boolean;
  onSelect: (card: IslandCardId) => void;
  /** Held down or right-clicked: arrange the cards. */
  onHold: () => void;
}) {
  // React's useId output contains characters that are not safe in url(#...).
  const id = "island-goo-" + useId().replace(/[^\w-]/g, "");
  const reduce = useReducedMotion();
  const hold = useRef(0);
  const held = useRef(false);
  const from = useRef({ x: 0, y: 0 });
  const release = () => window.clearTimeout(hold.current);
  useEffect(() => release, []);
  if (cards.length === 0) return null;
  const first = Math.max(0, Math.min(cards.indexOf(active) - (MOST >> 1), cards.length - MOST));
  const shown = cards.slice(first, first + MOST);
  return (
    <nav
      className={"island-dots" + (compact ? " island-dots--compact" : "")}
      style={{ filter: "url(#" + id + ")" }}
      aria-label="Jump to island card"
      title="Hold to arrange, pull down to take the island with you"
      // Pulling is not holding.
      onPointerMove={({ clientX, clientY }) => Math.hypot(clientX - from.current.x, clientY - from.current.y) > 6 && release()}
      onPointerDown={({ clientX, clientY }) => {
        from.current = { x: clientX, y: clientY };
        held.current = false;
        hold.current = window.setTimeout(() => {
          held.current = true;
          onHold();
        }, 450);
      }}
      onPointerUp={release}
      onPointerLeave={release}
      onContextMenu={(event) => {
        event.preventDefault();
        release();
        onHold();
      }}
    >
      <svg className="absolute" width="0" height="0" aria-hidden="true">
        <defs>
          <filter id={id}>
            <feGaussianBlur in="SourceGraphic" stdDeviation={compact ? 1 : 2} result="blur" />
            <feColorMatrix
              in="blur"
              mode="matrix"
              values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -7"
              result="goo"
            />
            <feComposite in="SourceGraphic" in2="goo" operator="atop" />
          </filter>
        </defs>
      </svg>
      {shown.map((card, index) => {
        const isActive = card === active;
        const goesOn = (index === 0 && first > 0) || (index === MOST - 1 && first + MOST < cards.length);
        return (
          <button
            key={card}
            type="button"
            className={"island-dot-button" + (isActive ? " is-active" : goesOn ? " is-edge" : "")}
            aria-current={isActive ? "page" : undefined}
            aria-label={"Go to " + islandCardLabel(card) + " card"}
            onClick={() => {
              if (!held.current) onSelect(card);
            }}
          >
            <span className="island-dot" aria-hidden="true" />
            {isActive ? (
              <motion.span
                layoutId={id}
                aria-hidden="true"
                className={cn(
                  "pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-fg",
                  compact ? "h-1 w-1.5" : "h-[5px] w-4",
                )}
                transition={reduce ? { duration: 0 } : GLIDE}
              />
            ) : null}
          </button>
        );
      })}
    </nav>
  );
}
