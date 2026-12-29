// Change how a card looks: its name, colours, size, font and parts. Anything bigger is a request to the agent.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "../../bridge/api";
import type { CardEdit } from "../../bridge/types";
import { CARD_ACCENT, CARD_PARTS } from "../../lib/cardEdits";
import { runPaiAction } from "../paiActions";
import { SegmentedControl, Switch } from "../ui";
import { PrefRow } from "./PrefRow";

/** A colour that saves a moment after the last change, not on every step of a drag. */
export function Colour({ label, value, onSave }: { label: string; value: string; onSave: (value: string) => void }) {
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <input
      type="color"
      className="card-colour"
      aria-label={label}
      value={value}
      onChange={(event) => {
        const next = event.target.value;
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => onSave(next), 200);
      }}
    />
  );
}

const SWATCHES = ["#4ea1ff", "#30b0a0", "#34c759", "#ffcc00", "#ff9500", "#ff5f57", "#ff5fa2", "#a78bfa"];

type Patch = Partial<CardEdit> & { reset?: boolean };

/** Saves a card's edit, and the message when it was refused. */
function useSave(card: string) {
  const [error, setError] = useState<string | null>(null);
  const save = (patch: Patch) => api.cardEdit(card, patch).then(() => setError(null), (reason) => setError(String(reason)));
  return { save, problem: error ? <p role="alert" className="agent-notice">{error}</p> : null };
}

export function CardLook({ card, name, edit }: { card: string; name: string; edit: CardEdit }) {
  const { save, problem } = useSave(card);
  const accent = edit.accent || CARD_ACCENT[card] || SWATCHES[0];
  return (
    <section className="prefs-group">
      <h2 className="prefs-group-title">Look</h2>
      <div className="card-look">
        <div className="swatches" role="group" aria-label="Card colour">
          {SWATCHES.map((colour, index) => (
            <button
              key={colour}
              type="button"
              className="swatch"
              style={{ background: colour }}
              aria-label={`Colour ${index + 1}`}
              aria-pressed={accent === colour}
              onClick={() => void save({ accent: colour })}
            />
          ))}
          <Colour label="Your own colour" value={accent} onSave={(next) => void save({ accent: next })} />
        </div>
        <SegmentedControl
          label="Card size"
          value={edit.size ?? ""}
          options={[{ value: "small", label: "Small" }, { value: "", label: "Normal" }, { value: "large", label: "Large" }]}
          onChange={(size) => void save({ size })}
        />
      </div>
      <button type="button" className="link-btn" onClick={() => void runPaiAction({ do: "card", card: "swoop", draft: `Change the ${name} card: ` })}>
        Ask Swoop to change it
      </button>
      {problem}
    </section>
  );
}

export function CardMore({
  card,
  name,
  defaultName,
  edit,
  parts = CARD_PARTS[card] ?? {},
  children,
}: {
  card: string;
  name: string;
  defaultName: string;
  edit: CardEdit;
  parts?: Record<string, string>;
  children?: ReactNode;
}) {
  const [draft, setDraft] = useState(name);
  useEffect(() => setDraft(name), [name]);
  const { save, problem } = useSave(card);
  const hidden = edit.hide ?? [];
  const saveName = () => {
    const next = draft.trim();
    if (next !== name) void save({ name: next === defaultName ? "" : next });
    if (!next) setDraft(defaultName);
  };

  return (
    <>
      <div className="prefs-rows">
        <PrefRow title="Name">
          <input
            className="input"
            aria-label="Card name"
            maxLength={24}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={saveName}
            onKeyDown={(event) => event.key === "Enter" && saveName()}
          />
        </PrefRow>
        {children}
        <PrefRow title="Font">
          <select className="input" aria-label="Card font" value={edit.font ?? ""} onChange={(event) => void save({ font: event.target.value as CardEdit["font"] })}>
            <option value="">Swoop</option>
            <option value="serif">Serif</option>
            <option value="mono">Monospace</option>
            <option value="narrow">Narrow</option>
            <option value="hand">Handwritten</option>
          </select>
        </PrefRow>
        <PrefRow title="Square corners">
          <Switch checked={edit.corners === "square"} label="Square corners" onChange={(on) => void save({ corners: on ? "square" : "" })} />
        </PrefRow>
        <PrefRow title="Coloured background">
          {edit.background ? <Colour label="Card background" value={edit.background} onSave={(background) => void save({ background })} /> : null}
          <Switch
            checked={Boolean(edit.background)}
            label="Coloured background"
            onChange={(on) => void save({ background: on ? edit.accent || CARD_ACCENT[card] || SWATCHES[0] : "" })}
          />
        </PrefRow>
      </div>
      {Object.keys(parts).length ? (
        <>
          <h3 className="more-title">Show on the card</h3>
          <div className="prefs-rows">
            {Object.entries(parts).map(([part, label]) => (
              <PrefRow key={part} title={label}>
                <Switch
                  checked={!hidden.includes(part)}
                  label={`Show ${label}`}
                  onChange={(show) => void save({ hide: show ? hidden.filter((p) => p !== part) : [...hidden, part] })}
                />
              </PrefRow>
            ))}
          </div>
        </>
      ) : null}
      {Object.keys(edit).length ? (
        <button type="button" className="link-btn" onClick={() => void save({ reset: true })}>
          Back to the original design
        </button>
      ) : null}
      {problem}
    </>
  );
}
