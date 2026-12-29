// Themes: pick a look for the whole island and this window, describe one for the AI to make, or change one by hand.

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { api } from "../../bridge/api";
import type { Theme } from "../../bridge/types";
import { CARD_FONTS } from "../../lib/cardEdits";
import { currentTheme, themeColors, themeRound, themeSurface, useThemes } from "../../lib/themes";
import { runPaiAction } from "../paiActions";
import { Panel, SegmentedControl, Switch } from "../ui";
import { Colour } from "./CardEditor";
import { PrefRow } from "./PrefRow";
import "./ThemesPanel.css";

/** Swoop's own look, drawn like the others. It is no theme: nothing is changed. */
const SWOOP: Theme = { id: "", name: "Swoop", background: ["#000000"], text: "#f5f5f7", accent: "#4ea1ff" };

/** The island in a theme, on a desktop in the theme's own colours. */
function ThemePicture({ theme }: { theme: Theme }) {
  const colors = themeColors(theme);
  const style = {
    "--tp-surface": themeSurface(theme),
    "--tp-text": colors.text,
    "--tp-soft": colors.text2,
    "--tp-accent": colors.accent,
    "--tp-on": colors.onAccent,
    "--tp-round": themeRound(theme),
    "--tp-desk": `linear-gradient(150deg, color-mix(in oklab, ${theme.glow || colors.accent} 45%, #d9dbe2), color-mix(in oklab, ${colors.backgrounds.at(-1)} 40%, #aeb3c0))`,
    fontFamily: theme.font ? CARD_FONTS[theme.font] : '"Mona Sans Variable", "Segoe UI", system-ui, sans-serif',
  } as CSSProperties;
  return (
    <span className="tp" style={style}>
      <span className="tp-island">
        <span className="tp-row">
          <b>9:41</b>
          <span className="tp-pill">Open</span>
        </span>
        <span className="tp-note">Lunch with Alex</span>
        <span className="tp-bar"><i /></span>
        <span className="tp-dots"><i /><i /><i /></span>
      </span>
    </span>
  );
}

export function ThemesPanel() {
  const themes = useThemes();
  const [wish, setWish] = useState("");
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const on = currentTheme(themes);
  const run = (change: Promise<unknown>) => change.then(() => setError(null), (reason) => setError(String(reason)));
  const ask = () => {
    const text = wish.trim();
    if (!text) return;
    void runPaiAction({ do: "card", card: "swoop", draft: `Make a theme: ${text}`, send: true });
    setWish("");
  };

  return (
    <Panel id="appearance-themes" title="Themes" hint="A look for the island, its cards and this window.">
      <div className="tp-grid" role="radiogroup" aria-label="Themes">
        {[SWOOP, ...themes.list].map((theme) => (
          <button
            key={theme.id}
            type="button"
            role="radio"
            aria-checked={themes.current === theme.id}
            className={"ap-theme" + (themes.current === theme.id ? " is-checked" : "")}
            onClick={() => void run(api.themeUse(theme.id))}
          >
            <span className="ap-theme-preview">
              <ThemePicture theme={theme} />
            </span>
            <span className="ap-theme-label">
              {theme.name}
              {theme.mine ? <span className="ap-theme-note">Yours</span> : null}
            </span>
          </button>
        ))}
      </div>

      <form
        className="tp-ask"
        onSubmit={(event) => {
          event.preventDefault();
          ask();
        }}
      >
        <input className="input" aria-label="Describe a theme" placeholder="Describe your own: rainy Tokyo at night, pink neon" value={wish} onChange={(event) => setWish(event.target.value)} />
        <button type="submit" className="btn btn-primary" disabled={!wish.trim()}>
          Make it with AI
        </button>
      </form>

      <button type="button" className="link-btn" aria-expanded={editing} onClick={() => setEditing((open) => !open)}>
        {editing ? "Done" : `Change ${(on ?? SWOOP).name} yourself`}
      </button>
      {editing ? <ThemeEditor key={on?.mine ? on.id : "new"} theme={on ?? SWOOP} onError={setError} /> : null}
      {error ? <p role="alert" className="agent-notice">{error}</p> : null}
    </Panel>
  );
}

/** Each change is saved and shown at once. Changing one of Swoop's themes makes a copy of it. */
function ThemeEditor({ theme, onError }: { theme: Theme; onError: (error: string | null) => void }) {
  const [draft, setDraft] = useState<Theme>(theme);
  // The key keeps this editor while one theme is changed; a different one starts over.
  const latest = useRef(draft);
  useEffect(() => {
    latest.current = theme;
    setDraft(theme);
  }, [theme]);
  const save = (patch: Partial<Theme>) => {
    const now = latest.current;
    const next = { ...now, ...patch, ...(now.mine ? {} : { id: `my-${now.id || "swoop"}`, name: `My ${now.name}`, mine: true }) };
    latest.current = next;
    setDraft(next);
    void api.themeMake(next).then(() => onError(null), (reason) => onError(String(reason)));
  };
  const background = (at: number, color: string) => save({ background: latest.current.background.map((old, index) => (index === at ? color : old)) });
  return (
    <div className="prefs-rows tp-editor">
      {draft.mine ? (
        <PrefRow title="Name">
          <input
            className="input"
            aria-label="Theme name"
            maxLength={24}
            defaultValue={draft.name}
            onBlur={(event) => event.target.value.trim() && event.target.value.trim() !== draft.name && save({ name: event.target.value.trim() })}
          />
        </PrefRow>
      ) : null}
      <PrefRow title="Background" description="Up to three colours that blend.">
        {draft.background.map((color, at) => (
          <Colour key={at} label={`Background colour ${at + 1}`} value={color} onSave={(next) => background(at, next)} />
        ))}
        {draft.background.length > 1 ? (
          <button type="button" className="btn btn-ghost" onClick={() => save({ background: draft.background.slice(0, -1) })}>Fewer</button>
        ) : null}
        {draft.background.length < 3 ? (
          <button type="button" className="btn btn-ghost" onClick={() => save({ background: [...draft.background, draft.accent] })}>Add</button>
        ) : null}
      </PrefRow>
      <PrefRow title="Text">
        <Colour label="Text colour" value={draft.text} onSave={(text) => save({ text })} />
      </PrefRow>
      <PrefRow title="Buttons and highlights">
        <Colour label="Accent colour" value={draft.accent} onSave={(accent) => save({ accent })} />
      </PrefRow>
      <PrefRow title="Light around the island">
        {draft.glow ? <Colour label="Glow colour" value={draft.glow} onSave={(glow) => save({ glow })} /> : null}
        <Switch checked={Boolean(draft.glow)} label="Light around the island" onChange={(lit) => save({ glow: lit ? draft.accent : "" })} />
      </PrefRow>
      <PrefRow title="Pattern">
        <select className="input" aria-label="Pattern" value={draft.pattern ?? ""} onChange={(event) => save({ pattern: event.target.value as Theme["pattern"] })}>
          <option value="">None</option>
          <option value="stars">Stars</option>
          <option value="glow">Soft light</option>
          <option value="grid">Grid</option>
          <option value="lines">Screen lines</option>
          <option value="dots">Dots</option>
          <option value="grain">Paper</option>
        </select>
      </PrefRow>
      <PrefRow title="Font">
        <select className="input" aria-label="Font" value={draft.font ?? ""} onChange={(event) => save({ font: event.target.value as Theme["font"] })}>
          <option value="">Swoop</option>
          <option value="serif">Serif</option>
          <option value="mono">Monospace</option>
          <option value="narrow">Narrow</option>
          <option value="hand">Handwritten</option>
        </select>
      </PrefRow>
      <PrefRow title="Corners">
        <SegmentedControl
          label="Corners"
          value={draft.corners ?? ""}
          options={[{ value: "", label: "Round" }, { value: "soft", label: "Soft" }, { value: "square", label: "Square" }]}
          onChange={(corners) => save({ corners })}
        />
      </PrefRow>
      <PrefRow title="Cards keep their own colours">
        <Switch checked={draft.cardColors === true} label="Cards keep their own colours" onChange={(cardColors) => save({ cardColors })} />
      </PrefRow>
      {draft.mine ? (
        <PrefRow title="Remove this theme">
          <button type="button" className="btn" onClick={() => void api.themeRemove(draft.id).then(() => onError(null), (reason) => onError(String(reason)))}>Remove</button>
        </PrefRow>
      ) : null}
    </div>
  );
}
