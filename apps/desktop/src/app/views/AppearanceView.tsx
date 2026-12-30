// Appearance: app theme and the Dynamic Island look, each with a live preview drawn
// from the real design tokens (themes) and the island's own glass formula.

import { useCallback, useState, type CSSProperties } from "react";
import { useApp } from "../../App";
import type { PluginManifest, ThemeMode } from "../../bridge/types";
import { useResolvedTheme } from "../../lib/islandLook";
import { Panel, RouteHeading, SavedStamp, SegmentedControl, StateNotice, Switch, useSavedStamp } from "../ui";
import { useIslandSettings } from "../useIslandSettings";
import { PluginLogo, PluginPhoto } from "./pluginLook";
import { PrefRow } from "./PrefRow";
import { ThemesPanel } from "./ThemesPanel";
import { useThemes } from "../../lib/themes";
import "./settings.css";
import "./AppearanceView.css";

const THEMES: { value: ThemeMode; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const ROWS = [
  { id: "calendar", title: "Dentist", note: "Tomorrow, 10:00" },
  { id: "weather", title: "Lisbon", note: "24°" },
];

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** A small copy of this window, drawn with the theme's own colours. */
function WindowMock() {
  return (
    <span className="ap-window">
      <span className="ap-window-notch">
        <i />
        <i />
        <i />
        <i />
      </span>
      <span className="ap-window-title">Plugins</span>
      <span className="ap-window-cards">
        {["weather", "calendar", "media"].map((id) => (
          <PluginPhoto key={id} manifest={{ id } as PluginManifest} />
        ))}
      </span>
    </span>
  );
}

export default function AppearanceView() {
  return (
    <div className="view">
      <RouteHeading>Appearance</RouteHeading>
      <ThemesPanel />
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
  // A theme decides light or dark itself.
  const themed = useThemes().current !== "";

  const onIslandSaved = useCallback(
    (ok: boolean) => {
      setFailed(!ok);
      if (ok) markSaved("island");
    },
    [markSaved],
  );
  const { island, saveIsland } = useIslandSettings(onIslandSaved);
  const glass = island.glass === true;
  const { orb = null, orbFree = false } = island.placement;
  const free = orb !== null && orbFree;
  const glassLevel = island.liquidGlassLevel ?? 60;
  const closeDelay = island.closeDelayMs ?? 200;
  const speed = island.animationSpeed ?? 100;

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
        title="Light or dark"
        hint={themed ? "Your theme decides this. Pick the Swoop theme to choose it yourself." : "System follows the Windows app theme."}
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
                aria-checked={checked && !themed}
                disabled={themed}
                className={"ap-theme" + (checked && !themed ? " is-checked" : "")}
                onClick={() => void setTheme(theme.value)}
              >
                <span className="ap-theme-preview" data-theme-preview={resolved}>
                  <WindowMock />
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
        actions={<SavedStamp show={savedKey === "island"} />}
      >
        <div className="ap-island-layout">
          <div className="prefs-rows">
            <PrefRow title="Place" description={free ? "An orb that stays wherever you drop it." : "Part of the screen's edge. Pull it to any side or corner."}>
              <SegmentedControl
                label="Place"
                value={free ? "free" : "attached"}
                options={[{ value: "attached", label: "Attached" }, { value: "free", label: "Free orb" }]}
                onChange={(place) => saveIsland({ placement: { ...island.placement, orbFree: place === "free", orb: orb ?? (place === "free" ? { monitor: null, x: 0.95, y: 0.9 } : null) } })}
              />
            </PrefRow>
            <PrefRow title="Liquid glass" description="Lets your desktop show through the island.">
              <Switch checked={glass} label="Liquid glass" onChange={(next) => saveIsland({ glass: next })} />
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
            {orb ? null : (
              <PrefRow title="Show a small bar" description="Marks where Swoop is. Point at it or click it to open.">
                <Switch checked={island.showBar !== false} label="Show a small bar" onChange={(next) => saveIsland({ showBar: next })} />
              </PrefRow>
            )}
            <PrefRow title="Open on hover" description={free ? "Rest the mouse on the orb." : orb ? "Rest the mouse on its tab." : "Rest the mouse on the top edge of the screen."}>
              <Switch checked={island.openOnHover !== false} label="Open on hover" onChange={(next) => saveIsland({ openOnHover: next })} />
            </PrefRow>
            <PrefRow title="Close when the mouse leaves" description="It stays open while you type.">
              <Switch checked={island.closeOnLeave !== false} label="Close when the mouse leaves" onChange={(next) => saveIsland({ closeOnLeave: next })} />
            </PrefRow>
            <PrefRow title="Wait before closing" description="How long the mouse can be away.">
              <div className="ap-amount">
                <input
                  type="range"
                  className="prefs-range"
                  min={100}
                  max={3000}
                  step={100}
                  aria-label="Wait before closing"
                  aria-valuetext={seconds(closeDelay)}
                  disabled={island.closeOnLeave === false}
                  value={closeDelay}
                  onChange={(event) => saveIsland({ closeDelayMs: Number(event.target.value) })}
                />
                <output>{seconds(closeDelay)}</output>
              </div>
            </PrefRow>
            <PrefRow title="Animation speed" description="How fast the island opens, closes and changes cards.">
              <div className="ap-amount">
                <span>Slow</span>
                <input
                  type="range"
                  className="prefs-range"
                  min={50}
                  max={300}
                  step={10}
                  aria-label="Animation speed"
                  aria-valuetext={`${speed}%`}
                  value={speed}
                  onChange={(event) => saveIsland({ animationSpeed: Number(event.target.value) })}
                />
                <span>Fast</span>
              </div>
            </PrefRow>
            <PrefRow title="Page dots" description="One dot per enabled card.">
              <Switch checked={island.showDots} label="Show page dots" onChange={(next) => saveIsland({ showDots: next })} />
            </PrefRow>
          </div>

          <div className="ap-stage" aria-hidden="true">
            <div
              className={
                "ap-island" + (glass ? " ap-island--glass" : "") + (glass && appTheme === "light" ? " ap-island--light" : "")
              }
              style={{ "--glass": glassLevel / 100 } as CSSProperties}
            >
              <div className="ap-island-search">Search</div>
              {ROWS.map(({ id, title, note }) => (
                <div className="ap-island-row" key={id}>
                  <PluginLogo manifest={{ id } as PluginManifest} />
                  <span>{title}</span>
                  <small>{note}</small>
                </div>
              ))}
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
