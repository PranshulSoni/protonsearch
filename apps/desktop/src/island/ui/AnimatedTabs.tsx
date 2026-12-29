import { useId } from "react";
import { motion, useReducedMotion, type Transition } from "motion/react";
import { cn } from "@/lib/utils";

export interface AnimatedTab<T extends string> {
  id: T;
  label: string;
}

const GLIDE: Transition = { type: "spring", stiffness: 520, damping: 42 };

/**
 * Tab strip with one shared pill under the active tab. The pill glides between
 * tabs instead of jumping. The look is the liquid glass tab bar in island.css (.ps-tab-bar).
 */
export function AnimatedTabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
  className,
  itemClassName,
  part,
}: {
  tabs: ReadonlyArray<AnimatedTab<T>>;
  value: T;
  onChange: (id: T) => void;
  label: string;
  className?: string;
  itemClassName?: string;
  /** The card part this is (lib/cardEdits.ts). */
  part?: string;
}) {
  const pillId = useId();
  const reduce = useReducedMotion();
  return (
    <div role="radiogroup" data-part={part} aria-label={label} className={cn("ps-tab-bar flex shrink-0", className)}>
      {tabs.map((tab) => {
        const active = tab.id === value;
        return (
          <button
            key={tab.id}
            type="button"
            role="radio"
            aria-checked={active}
            data-accent={active ? "text" : undefined}
            className={cn(
              "relative h-7 min-w-0 flex-1 px-2 text-[13px] font-medium text-fg-2 outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-hi",
              itemClassName,
              active && "is-active",
            )}
            // Pointer clicks keep focus where it was, e.g. in the search box.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onChange(tab.id)}
          >
            {active ? (
              <motion.span
                layoutId={pillId}
                aria-hidden="true"
                className="ps-tab-lens absolute inset-0 rounded-full"
                transition={reduce ? { duration: 0 } : GLIDE}
              />
            ) : null}
            <span className="relative">{tab.label}</span>
          </button>
        );
      })}
    </div>
  );
}
