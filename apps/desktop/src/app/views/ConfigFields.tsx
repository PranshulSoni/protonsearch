// The settings a plugin describes in its manifest, under the headings it gave them.

import { useState } from "react";
import type { ConfigField, PluginInfo } from "../../bridge/types";
import { SegmentedControl, Switch } from "../ui";
import { PrefRow } from "./PrefRow";

type Save = (values: Record<string, unknown>) => Promise<boolean>;

export function ConfigFields({ plugin, onSave }: { plugin: PluginInfo; onSave: Save }) {
  const { config: fields } = plugin.manifest;
  const shown = fields.filter((field) => Object.entries(field.showIf ?? {}).every(([key, value]) => plugin.config[key] === value));
  const groups = [...new Set(shown.map((field) => field.group ?? ""))];
  // Keys stay: they are hard to get back.
  const changed = fields.filter((field) => field.type !== "secret" && JSON.stringify(plugin.config[field.key]) !== JSON.stringify(field.default));
  return (
    <>
      {groups.map((group) => (
        <section key={group} className="prefs-group">
          <h2 className="prefs-group-title">{group || "Settings"}</h2>
          <div className="prefs-rows">
            {shown
              .filter((field) => (field.group ?? "") === group)
              .map((field) => (
                <PrefRow key={field.key} title={field.label} description={field.description}>
                  <Control field={field} value={plugin.config[field.key]} save={(value) => onSave({ [field.key]: value })} />
                </PrefRow>
              ))}
          </div>
        </section>
      ))}
      {fields.length > 1 && changed.length ? (
        <button
          type="button"
          className="btn btn-ghost config-reset"
          onClick={() => void onSave(Object.fromEntries(changed.map((field) => [field.key, field.default])))}
        >
          Back to the original settings
        </button>
      ) : null}
    </>
  );
}

function Control({ field, value, save }: { field: ConfigField; value: unknown; save: (value: unknown) => Promise<boolean> }) {
  const { type, label, options = [], min, max, step, unit, placeholder } = field;
  // What the slider shows while it is dragged.
  const [sliding, setSliding] = useState<number | null>(null);
  const text = value == null ? "" : String(value);
  const chosen = Array.isArray(value) ? value.map(String) : [];
  /** Saves when the user leaves the field; a refused value goes back to what is saved. */
  const onBlur = (read: (raw: string) => unknown) => async (event: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const input = event.currentTarget;
    const next = read(input.value);
    if (JSON.stringify(next) !== JSON.stringify(value) && !(await save(next))) input.value = Array.isArray(value) ? chosen.join("\n") : text;
  };
  const common = { className: "input", "aria-label": label, placeholder, autoComplete: "off" };
  switch (type) {
    case "boolean":
      return <Switch checked={value === true} label={label} onChange={(next) => void save(next)} />;
    case "choice":
      return options.length <= 4 && options.join("").length <= 28 ? (
        <SegmentedControl label={label} value={text} options={options.map((option) => ({ value: option, label: option }))} onChange={(next) => void save(next)} />
      ) : (
        <select className="input" aria-label={label} value={text} onChange={(event) => void save(event.target.value)}>
          {options.map((option) => (
            <option key={option}>{option}</option>
          ))}
        </select>
      );
    case "many":
      return (
        <div className="filter-bar" role="group" aria-label={label}>
          {options.map((option) => (
            <button
              key={option}
              type="button"
              className="filter-btn"
              aria-pressed={chosen.includes(option)}
              onClick={() => void save(options.filter((one) => (one === option ? !chosen.includes(one) : chosen.includes(one))))}
            >
              {option}
            </button>
          ))}
        </div>
      );
    case "range": {
      const done = () => {
        if (sliding !== null) void save(sliding).then(() => setSliding(null));
      };
      return (
        <span className="config-range">
          <input
            type="range"
            aria-label={label}
            min={min}
            max={max}
            step={step ?? "any"}
            value={sliding ?? Number(value)}
            onChange={(event) => setSliding(Number(event.target.value))}
            onPointerUp={done}
            onKeyUp={done}
            onBlur={done}
          />
          <output>
            {Number((sliding ?? Number(value)).toFixed(2))}
            {unit ? ` ${unit}` : ""}
          </output>
        </span>
      );
    }
    case "long":
      return <textarea {...common} key={text} rows={3} maxLength={10_000} defaultValue={text} onBlur={onBlur((raw) => raw)} />;
    case "list":
      return (
        <textarea
          {...common}
          key={chosen.join("\n")}
          rows={Math.min(6, Math.max(2, chosen.length + 1))}
          placeholder={placeholder ?? "One per line"}
          defaultValue={chosen.join("\n")}
          onBlur={onBlur((raw) => raw.split("\n").map((line) => line.trim()).filter(Boolean))}
        />
      );
    case "color":
      return <input key={text} type="color" className="card-colour" aria-label={label} defaultValue={text} onBlur={onBlur((raw) => raw)} />;
    case "date":
    case "time":
      return <input {...common} key={text} type={type} defaultValue={text} onBlur={onBlur((raw) => raw)} />;
    case "number":
      return (
        <>
          <input {...common} key={text} type="number" min={min} max={max} step={step ?? "any"} defaultValue={text} onBlur={onBlur((raw) => (raw === "" ? value : Number(raw)))} />
          {unit ? <span>{unit}</span> : null}
        </>
      );
    default:
      return (
        <input
          {...common}
          key={text}
          type={type === "secret" || /key|token|secret|password/i.test(field.key) ? "password" : "text"}
          maxLength={type === "secret" ? 2_000 : 500}
          defaultValue={text}
          onBlur={onBlur((raw) => raw)}
        />
      );
  }
}
