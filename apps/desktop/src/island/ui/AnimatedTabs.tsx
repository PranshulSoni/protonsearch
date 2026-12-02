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
 * tabs instead of jumping. The pill is the 21st.dev liquid radio (island.css .ps-radio-pill);
 * the rest of the look comes from the caller (`className`, `itemClassName`).
 */
export function AnimatedTabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
  className,
  itemClassName,
  look = "bar",
}: {
  tabs: ReadonlyArray<AnimatedTab<T>>;
  value: T;
  onChange: (id: T) => void;
  label: string;
  className?: string;
  itemClassName?: string;
  /** "radio": the 21st.dev liquid radio (filters). "bar": the liquid glass tab bar (options). */
  look?: "radio" | "bar";
}) {
  const pillId = useId();
  const reduce = useReducedMotion();
  return (
    <div role="radiogroup" aria-label={label} className={cn(className, look === "bar" ? "ps-tab-bar" : "ps-liquid-radio")}>
      {tabs.map((tab) => {
        const active = tab.id === value;
        return (
          <button
            key={tab.id}
            type="button"
            role="radio"
            aria-checked={active}
            className={cn("relative", itemClassName, active && "is-active")}
            // Pointer clicks keep focus where it was, e.g. in the search box.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onChange(tab.id)}
          >
            {active ? (
              <motion.span
                layoutId={pillId}
                aria-hidden="true"
                className={cn("absolute inset-0 bg-active", look === "bar" ? "ps-tab-lens rounded-full" : "ps-radio-pill rounded-[6px]")}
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
