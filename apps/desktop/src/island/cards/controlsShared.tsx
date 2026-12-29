import type { KeyboardEvent, ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Check, ChevronLeft, type LucideIcon } from "lucide-react";
import type { AudioDeviceInfo } from "../../bridge/types";
import { cn } from "@/lib/utils";
import { CARD, CardHeader, GLASS_ICON, GROUP, ROW, ROW_TITLE, RowIcon } from "./CardChrome";

/** Fills the island slot. Only the body under the title scrolls; drill-downs swap it in place. */
export function CardFrame({
  logo,
  title,
  aside,
  children,
}: {
  logo: string;
  title: string;
  aside?: string;
  children: ReactNode;
}) {
  return (
    <div className={CARD}>
      <CardHeader logo={logo} title={title} subtitle={aside} />
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </div>
  );
}

/** Body pane. Mount under AnimatePresence (mode="wait") so panes cross-fade. */
export function Pane({ children, onEscape }: { children: ReactNode; onEscape?: () => void }) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      className="flex min-h-0 flex-1 flex-col gap-3"
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0, transition: { duration: reduced ? 0 : 0.22 } }}
      exit={{ opacity: 0, y: -6, transition: { duration: reduced ? 0 : 0.14 } }}
      onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
        // Stop here so the island's own Escape handling does not also fire.
        if (onEscape && event.key === "Escape") {
          event.stopPropagation();
          onEscape();
        }
      }}
    >
      {children}
    </motion.div>
  );
}

export function DrillHeader({ title, onBack, end }: { title: string; onBack: () => void; end?: ReactNode }) {
  return (
    <div className="flex min-h-9 items-center gap-3">
      <button type="button" aria-label="Back" autoFocus onClick={onBack} className={GLASS_ICON}>
        <ChevronLeft size={18} className="-ml-0.5" aria-hidden="true" />
      </button>
      <h3 className="text-[16px] font-semibold leading-5 tracking-[-0.015em]">{title}</h3>
      {end ? <span className="ml-auto">{end}</span> : null}
    </div>
  );
}

export function activeOutput(outputs: AudioDeviceInfo[], defaultId: string | null): AudioDeviceInfo | null {
  return outputs.find((output) => output.id === defaultId || output.isDefault) ?? outputs[0] ?? null;
}

/** One of the audio outputs, or one of the screens. */
export function DeviceList({
  label,
  icon: Icon,
  devices,
  defaultId,
  onSelect,
}: {
  label: string;
  icon: LucideIcon;
  devices: AudioDeviceInfo[];
  defaultId: string | null;
  onSelect: (deviceId: string) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cn(GROUP, "flex flex-col gap-0.5")}>
      {devices.map((device) => {
        const active = device.id === defaultId || device.isDefault;
        return (
          <button
            key={device.id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onSelect(device.id)}
            className={cn(ROW, "hover:bg-hover")}
          >
            <RowIcon>
              <Icon size={16} aria-hidden="true" />
            </RowIcon>
            <span className={cn(ROW_TITLE, "min-w-0 flex-1")}>{device.name}</span>
            {active ? <Check size={17} strokeWidth={2.5} aria-hidden="true" className="shrink-0 text-hi" /> : null}
          </button>
        );
      })}
    </div>
  );
}
