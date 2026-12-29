import { Check, ChevronDown } from "lucide-react";
import { Select as S } from "radix-ui";
import { Fragment } from "react";
import "./select.css";

export interface SelectOption {
  value: string;
  label: string;
  /** A heading over the options that share it. */
  group?: string;
}

/** App dropdown: one look everywhere, no open/close animation. "" is a valid value. */
export function Select({
  value,
  options,
  onChange,
  label,
  placeholder,
  className,
}: {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
  className?: string;
}) {
  // Radix reserves "" for "no value", so map it to a sentinel.
  const EMPTY = "__empty__";
  // Without such an option, "" shows the placeholder.
  const none = value === "" && !options.some((option) => option.value === "");
  return (
    <S.Root value={value === "" && !none ? EMPTY : value} onValueChange={(next) => onChange(next === EMPTY ? "" : next)}>
      <S.Trigger aria-label={label} className={"ps-select-trigger " + (className ?? "")}>
        <S.Value placeholder={placeholder} />
        <S.Icon asChild>
          <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
        </S.Icon>
      </S.Trigger>
      <S.Portal>
        <S.Content className="ps-select-content" position="popper" sideOffset={4} collisionPadding={8}>
          <S.Viewport className="ps-select-viewport">
            {options.map((option, index) => (
              <Fragment key={option.value}>
                {option.group && option.group !== options[index - 1]?.group ? (
                  <S.Group>
                    <S.Label className="ps-select-group">{option.group}</S.Label>
                  </S.Group>
                ) : null}
                <S.Item value={option.value === "" ? EMPTY : option.value} className="ps-select-item">
                  <S.ItemText>{option.label}</S.ItemText>
                  <S.ItemIndicator className="ps-select-check">
                    <Check size={14} strokeWidth={2} aria-hidden="true" />
                  </S.ItemIndicator>
                </S.Item>
              </Fragment>
            ))}
          </S.Viewport>
        </S.Content>
      </S.Portal>
    </S.Root>
  );
}
