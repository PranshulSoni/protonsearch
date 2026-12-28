// Change how a card looks: its name, colours, size, font and parts. Anything bigger is a request to the agent.

import { useEffect, useRef, useState } from "react";
import { api } from "../../bridge/api";
import type { CardEdit } from "../../bridge/types";
import { CARD_ACCENT, CARD_PARTS } from "../../lib/cardEdits";
import { runPaiAction } from "../paiActions";
import { SegmentedControl, Switch } from "../ui";
import { PrefRow } from "./PrefRow";

/** A colour that saves a moment after the last change, not on every step of a drag. */
function Colour({ label, value, onSave }: { label: string; value: string; onSave: (value: string) => void }) {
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

export function CardEditor({ card, name, defaultName, edit, parts = CARD_PARTS[card] ?? {} }: { card: string; name: string; defaultName: string; edit: CardEdit; parts?: Record<string, string> }) {
  const [draft, setDraft] = useState(name);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setDraft(name), [name]);
  const hidden = edit.hide ?? [];
  const save = (patch: Partial<CardEdit> & { reset?: boolean }) =>
    api.cardEdit(card, patch).then(() => setError(null), (reason) => setError(String(reason)));
  const saveName = () => {
    const next = draft.trim();
    if (next !== name) void save({ name: next === defaultName ? "" : next });
    if (!next) setDraft(defaultName);
  };

  return (
    <section className="prefs-group">
      <h2 className="prefs-group-title">Edit this card</h2>
      <div className="prefs-rows">
        <PrefRow title="Ask Swoop" description="Say what to change: the layout, the size, what it shows.">
          <button
            type="button"
            className="btn"
            onClick={() => void runPaiAction({ do: "card", card: "swoop", draft: `Change the ${name} card: ` })}
          >
            Describe a change
          </button>
        </PrefRow>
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
            <PrefRow title="Colour" description="Buttons and highlights on the card.">
              <Colour label="Card colour" value={edit.accent || CARD_ACCENT[card] || "#4ea1ff"} onSave={(accent) => void save({ accent })} />
            </PrefRow>
            <PrefRow title="Background" description="A colour over the top of the card.">
              {edit.background ? (
                <>
                  <button type="button" className="btn btn-ghost" onClick={() => void save({ background: "" })}>
                    Remove
                  </button>
                  <Colour label="Card background" value={edit.background} onSave={(background) => void save({ background })} />
                </>
              ) : (
                <button type="button" className="btn" onClick={() => void save({ background: edit.accent || CARD_ACCENT[card] || "#4ea1ff" })}>
                  Add
                </button>
              )}
            </PrefRow>
            <PrefRow title="Size">
              <SegmentedControl
                label="Card size"
                value={edit.size ?? ""}
                options={[{ value: "small", label: "Small" }, { value: "", label: "Normal" }, { value: "large", label: "Large" }, { value: "larger", label: "Larger" }]}
                onChange={(size) => void save({ size })}
              />
            </PrefRow>
            <PrefRow title="Font">
              <select className="input" aria-label="Card font" value={edit.font ?? ""} onChange={(event) => void save({ font: event.target.value as CardEdit["font"] })}>
                <option value="">Swoop</option>
                <option value="serif">Serif</option>
                <option value="mono">Monospace</option>
                <option value="narrow">Narrow</option>
                <option value="hand">Handwritten</option>
              </select>
            </PrefRow>
            <PrefRow title="Corners">
              <SegmentedControl
                label="Card corners"
                value={edit.corners ?? ""}
                options={[{ value: "", label: "Round" }, { value: "square", label: "Square" }]}
                onChange={(corners) => void save({ corners })}
              />
            </PrefRow>
            {Object.entries(parts).map(([part, label]) => (
              <PrefRow key={part} title={label}>
                <Switch
                  checked={!hidden.includes(part)}
                  label={`Show ${label}`}
                  onChange={(show) => void save({ hide: show ? hidden.filter((p) => p !== part) : [...hidden, part] })}
                />
              </PrefRow>
            ))}
            {Object.keys(edit).length ? (
              <PrefRow title="Original design" description="Undoes every change to this card.">
                <button type="button" className="btn" onClick={() => void save({ reset: true })}>
                  Reset card
                </button>
              </PrefRow>
            ) : null}
      </div>
      {error ? (
        <p role="alert" className="agent-notice">
          {error}
        </p>
      ) : null}
    </section>
  );
}
