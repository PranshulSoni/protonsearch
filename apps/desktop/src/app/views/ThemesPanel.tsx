// Themes: describe a look for the AI to make, or pick one, for the whole island and this window.

import { useState, type CSSProperties } from "react";
import { api } from "../../bridge/api";
import type { Theme } from "../../bridge/types";
import { CARD_FONTS } from "../../lib/cardEdits";
import { currentTheme, themeColors, themeRound, themeSurface, useThemes } from "../../lib/themes";
import { Panel } from "../ui";
import { MakeWithAi } from "./MakeWithAi";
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
  const [error, setError] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const on = currentTheme(themes);
  const run = (change: Promise<unknown>) => change.then(() => setError(null), (reason) => setError(String(reason)));

  return (
    <>
      <Panel
        id="appearance-themes"
        title="Themes"
        actions={
          <button type="button" className="btn btn-primary" aria-expanded={making} onClick={() => setMaking(!making)}>
            {making ? "Close" : "Make your own"}
          </button>
        }
      >
        {making ? (
          <div className="tp-make">
            <MakeWithAi what="theme" />
          </div>
        ) : null}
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

        {on?.mine ? (
          <button type="button" className="link-btn tp-remove" onClick={() => void run(api.themeRemove(on.id))}>
            Remove {on.name}
          </button>
        ) : null}
        {error ? <p role="alert" className="agent-notice">{error}</p> : null}
      </Panel>
    </>
  );
}
