// Appearance: app theme and the Dynamic Island look, each with a live preview drawn
// from the real design tokens (themes) and the island's own glass formula.

import { useCallback, useState, type CSSProperties } from "react";
import { useApp } from "../../App";
import { assistantName } from "./AssistantSettings";
import type { ThemeMode } from "../../bridge/types";
import { useResolvedTheme } from "../../lib/islandLook";
import { SECTION_EYEBROWS } from "../sections";
import { Panel, RouteHeading, SavedStamp, StateNotice, Switch, useSavedStamp } from "../ui";
import { useIslandSettings } from "../useIslandSettings";
import { PrefRow } from "./PrefRow";
import "./AppearanceView.css";

const THEMES: { value: ThemeMode; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const ROWS = [
  { title: "Budget 2026.xlsx", path: "Documents › Finance", kind: "File" },
  { title: "Budget review notes", path: "Notes", kind: "Note" },
  { title: "Calculator", path: "Apps", kind: "App" },
];

/** A small copy of the launcher: search field and result rows. */
function LauncherMock() {
  return (
    <div className="ap-launcher">
      <div className="ap-search">budget</div>
      {ROWS.map((row, index) => (
        <div className={"ap-row" + (index === 0 ? " is-selected" : "")} key={row.title}>
          <span className="ap-row-icon" />
          <span className="ap-row-copy">
            <span className="ap-row-title">{row.title}</span>
            <span className="ap-row-path">{row.path}</span>
          </span>
          <span className="ap-row-kind">{row.kind}</span>
        </div>
      ))}
    </div>
  );
}

export default function AppearanceView() {
  return (
    <div className="view">
      <RouteHeading eyebrow={SECTION_EYEBROWS.appearance}>Appearance</RouteHeading>
      <p className="page-lead">Changes apply at once to the app, the launcher and the Dynamic Island.</p>
      <AppearanceControls />
    </div>
  );
}

/** Theme and Dynamic Island look with live previews (the Appearance page and first-run setup share it). */
export function AppearanceControls() {
  const { settings, updateSettings } = useApp();
  const { savedKey, markSaved } = useSavedStamp();
  const [failed, setFailed] = useState(false);
  const systemTheme = useResolvedTheme("system");
  const appTheme = useResolvedTheme(settings.theme);

  const onIslandSaved = useCallback(
    (ok: boolean) => {
      setFailed(!ok);
      if (ok) markSaved("island");
    },
    [markSaved],
  );
  const { island, saveIsland } = useIslandSettings(onIslandSaved);
  const glass = island.liquidGlass === true;
  const glassLevel = island.liquidGlassLevel ?? 60;

  const setTheme = async (theme: ThemeMode) => {
    try {
      await updateSettings({ theme });
      setFailed(false);
      markSaved("theme");
    } catch {
      setFailed(true);
    }
  };

  return (
    <>
      {failed ? (
        <StateNotice role="alert" title="Couldn't save that change." body="The previous setting is still active." />
      ) : null}

      <Panel
        id="appearance-theme"
        title="Theme"
        hint="System follows the Windows app theme."
        actions={<SavedStamp show={savedKey === "theme"} />}
      >
        <div className="ap-themes" role="radiogroup" aria-label="Theme">
          {THEMES.map((theme) => {
            const resolved = theme.value === "system" ? systemTheme : theme.value;
            const checked = settings.theme === theme.value;
            return (
              <button
                key={theme.value}
                type="button"
                role="radio"
                aria-checked={checked}
                className={"ap-theme" + (checked ? " is-checked" : "")}
                onClick={() => void setTheme(theme.value)}
              >
                <span className="ap-theme-preview" data-theme-preview={resolved}>
                  <LauncherMock />
                </span>
                <span className="ap-theme-label">
                  {theme.label}
                  {theme.value === "system" ? <span className="ap-theme-note">{resolved === "dark" ? "Dark now" : "Light now"}</span> : null}
                </span>
              </button>
            );
          })}
        </div>
      </Panel>

      <Panel
        id="appearance-island"
        title="Dynamic Island"
        hint="The preview shows the island over ProtonSearch as it looks now."
        actions={<SavedStamp show={savedKey === "island"} />}
      >
        <div className="ap-island-layout">
          <div className="prefs-rows">
            <PrefRow title="Liquid glass" description="See-through island.">
              <Switch checked={glass} label="Liquid glass" onChange={(next) => saveIsland({ liquidGlass: next })} />
            </PrefRow>
            <PrefRow title="Glass amount" description="How much the island hides what's behind it.">
              <div className="ap-amount">
                <span>Clear</span>
                <input
                  type="range"
                  className="prefs-range"
                  min={0}
                  max={100}
                  step={1}
                  aria-label="Glass amount"
                  disabled={!glass}
                  value={glassLevel}
                  onChange={(event) => saveIsland({ liquidGlassLevel: Number(event.target.value) })}
                />
                <span>Frosted</span>
              </div>
            </PrefRow>
            <PrefRow title="Page dots" description="One dot per enabled card.">
              <Switch checked={island.showDots} label="Show page dots" onChange={(next) => saveIsland({ showDots: next })} />
            </PrefRow>
          </div>

          <div className="ap-stage" aria-hidden="true" data-theme-preview={appTheme}>
            {/* The island floats over the ProtonSearch window, not over a second panel. */}
            <div className="ap-app">
              <div className="ap-app-side">
                <span className="is-active" />
                <span />
                <span />
                <span />
              </div>
              <div className="ap-app-main">
                <span className="ap-app-title">Search &amp; Indexing</span>
                <span className="ap-app-line" />
                <span className="ap-app-line ap-app-line--short" />
                <span className="ap-app-card" />
              </div>
            </div>
            <div
              className={
                "ap-island" + (glass ? " ap-island--glass" : "") + (appTheme === "light" ? " ap-island--light" : "")
              }
              style={{ "--glass": glassLevel / 100 } as CSSProperties}
            >
              <div className="ap-island-search">Ask {assistantName(settings)} or search</div>
              <div className="ap-island-row" />
              <div className="ap-island-row ap-island-row--short" />
              {island.showDots ? (
                <div className="ap-island-dots">
                  <span className="is-active" />
                  <span />
                  <span />
                  <span />
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </Panel>
    </>
  );
}
