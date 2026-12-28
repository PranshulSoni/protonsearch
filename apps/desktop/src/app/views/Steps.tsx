import { Icon } from "../ui";

export interface Step {
  label: string;
  state: "waiting" | "busy" | "done" | "failed";
  /** 0-100 while busy, when it is known. */
  percent?: number;
}

/** What is happening right now, one line per step, for installs. */
export function Steps({ steps, label }: { steps: Step[]; label: string }) {
  return (
    <ol className="steps" aria-label={label} aria-live="polite">
      {steps.map((step) => (
        <li key={step.label} className={`step is-${step.state}`}>
          <span className="step-mark" aria-hidden="true">
            {step.state === "done" ? <Icon name="check" size={12} /> : step.state === "failed" ? <Icon name="close" size={12} /> : null}
          </span>
          <span>
            {step.label}
            {step.state === "failed" ? <span className="sr-only"> (failed)</span> : null}
          </span>
          {step.state === "busy" && step.percent !== undefined ? <progress max={100} value={step.percent} aria-label={step.label} /> : null}
        </li>
      ))}
    </ol>
  );
}

/** The steps up to `at` done, that one busy (or failed), the rest waiting. */
export function stepsAt(labels: string[], at: number, options: { failed?: boolean; percent?: number } = {}): Step[] {
  return labels.map((label, index) => ({
    label,
    state: index < at ? "done" : index > at ? "waiting" : options.failed ? "failed" : "busy",
    percent: index === at ? options.percent : undefined,
  }));
}
