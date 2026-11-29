// "Notification List" by skyleen77 / Animate UI
// (21st.dev/@skyleen77/components/components-community-notification-list), reproduced from
// its published bundle: same stacked cards, springs, variants and classes. Changes: items come
// from props (it shipped with three hard-coded build messages), can be clicked, and `expanded`
// keeps the stack fanned out (for a full list).
import { motion, type Transition } from "motion/react";
import { ArrowUpRight, RotateCcw } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface NotificationItem {
  id: string | number;
  title: ReactNode;
  subtitle: ReactNode;
  time: ReactNode;
  count?: number;
}

const transition: Transition = { type: "spring", stiffness: 300, damping: 26 };

const getCardVariants = (i: number) => ({
  collapsed: { marginTop: i === 0 ? 0 : -44, scaleX: 1 - i * 0.05 },
  expanded: { marginTop: i === 0 ? 0 : 4, scaleX: 1 },
});

const textSwitchTransition: Transition = { duration: 0.22, ease: "easeInOut" };

const notificationTextVariants = {
  collapsed: { opacity: 1, y: 0, pointerEvents: "auto" as const },
  expanded: { opacity: 0, y: -16, pointerEvents: "none" as const },
};

const viewAllTextVariants = {
  collapsed: { opacity: 0, y: 16, pointerEvents: "none" as const },
  expanded: { opacity: 1, y: 0, pointerEvents: "auto" as const },
};

export function NotificationList({
  items,
  label = "Notifications",
  onSelect,
  onViewAll,
  expanded = false,
  className = "",
}: {
  items: NotificationItem[];
  label?: string;
  onSelect?: (item: NotificationItem) => void;
  onViewAll?: () => void;
  expanded?: boolean;
  className?: string;
}) {
  return (
    <motion.div
      className={cn("bg-neutral-200 dark:bg-neutral-900 p-3 rounded-3xl w-xs space-y-3 shadow-md", className)}
      initial={expanded ? "expanded" : "collapsed"}
      animate={expanded ? "expanded" : undefined}
      whileHover="expanded"
    >
      <div>
        {items.map((notification, i) => (
          <motion.div
            key={notification.id}
            className="bg-neutral-100 dark:bg-neutral-800 rounded-xl px-4 py-2 shadow-sm hover:shadow-lg transition-shadow duration-200 relative cursor-pointer"
            variants={getCardVariants(i)}
            transition={transition}
            style={{ zIndex: items.length - i }}
            onClick={() => onSelect?.(notification)}
          >
            <div className="flex justify-between items-center">
              <h1 className="text-sm font-medium">{notification.title}</h1>
              {notification.count && (
                <div className="flex items-center text-xs gap-0.5 font-medium text-neutral-500 dark:text-neutral-300">
                  <RotateCcw className="size-3" />
                  <span>{notification.count}</span>
                </div>
              )}
            </div>
            <div className="text-xs text-neutral-500 font-medium">
              <span>{notification.time}</span>
              &nbsp;•&nbsp;
              <span>{notification.subtitle}</span>
            </div>
          </motion.div>
        ))}
      </div>

      <div className="flex items-center gap-2">
        <div className="size-5 rounded-full bg-neutral-400 text-white text-xs flex items-center justify-center font-medium">
          {items.length}
        </div>
        <span className="grid">
          <motion.span
            className="text-sm font-medium text-neutral-600 dark:text-neutral-300 row-start-1 col-start-1"
            variants={notificationTextVariants}
            transition={textSwitchTransition}
          >
            {label}
          </motion.span>
          <motion.span
            className="text-sm font-medium text-neutral-600 dark:text-neutral-300 flex items-center gap-1 cursor-pointer select-none row-start-1 col-start-1"
            variants={viewAllTextVariants}
            transition={textSwitchTransition}
            onClick={onViewAll}
          >
            View all <ArrowUpRight className="size-4" />
          </motion.span>
        </span>
      </div>
    </motion.div>
  );
}
