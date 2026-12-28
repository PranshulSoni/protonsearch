// Change one of Swoop's own cards: its name, colour and parts. Anything bigger is a request to the agent.

import { useEffect, useRef, useState } from "react";
import { api } from "../../bridge/api";
import type { CardEdit } from "../../bridge/types";
import { CARD_ACCENT, CARD_PARTS } from "../../lib/cardEdits";
import { runPaiAction } from "../paiActions";
import { Switch } from "../ui";
import { PrefRow } from "./PrefRow";

export function CardEditor({ card, name, defaultName, edit, canEdit }: { card: string; name: string; defaultName: string; edit: CardEdit; canEdit: boolean }) {
  const [draft, setDraft] = useState(name);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef(0);
  useEffect(() => setDraft(name), [name]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const parts = CARD_PARTS[card] ?? {};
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
        {canEdit ? (
          <>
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
              <input
                type="color"
                className="card-colour"
                aria-label="Card colour"
                value={edit.accent || CARD_ACCENT[card] || "#4ea1ff"}
                onChange={(event) => {
                  const accent = event.target.value;
                  window.clearTimeout(timer.current);
                  timer.current = window.setTimeout(() => void save({ accent }), 200);
                }}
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
          </>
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
