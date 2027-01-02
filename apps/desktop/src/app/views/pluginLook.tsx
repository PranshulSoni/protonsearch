// A plugin's logo, photo and permissions as the Plugins page and the Store show them.
// Art comes from the manifest (icon/photo data URIs), then src/assets/plugins/<id>.*: the webp
// is a picture of the whole island card on a transparent background.

import type { CSSProperties } from "react";
import type { IslandCardId, PluginManifest } from "../../bridge/types";
import { pluginOf } from "../islandLogic";

const ART = import.meta.glob<string>("../../assets/plugins/*.{svg,webp}", { query: "?url", import: "default", eager: true });
const art = (file: string) => ART[`../../assets/plugins/${file}`];
const image = (value?: string | null) => (value?.startsWith("data:image/") ? value : undefined);

const logo = (m: PluginManifest) => image(m.icon) ?? art(`${m.id}.svg`) ?? (m.replaces ? art(`${pluginOf(m.replaces as IslandCardId)}.svg`) : undefined) ?? art("default.svg");

/** The backdrop behind each built-in plugin's card; others get a colour from their id. */
const TINT: Record<string, string> = {
  search: "#2f6fed", media: "#f0603a", clipboard: "#a07a52", agents: "#e8a020", "quick-settings": "#66748a", browser: "#129c8c",
  git: "#e2512f", reminders: "#2ea65a", weather: "#3b9bea", notes: "#efb414", calendar: "#ee4453", swoop: "#2f9fe0", opensky: "#1377c9", airdrop: "#2b7cf6",
  "unit-converter": "#17966b", "google-search": "#4f86f0", "google-lens": "#34a07f", "color-converter": "#8a5cf0",
};

/** The plugin's card as it hangs from the top of the screen. */
export function PluginPhoto({ manifest }: { manifest: PluginManifest }) {
  // An installed plugin's is an address: with hundreds of them, only those on screen load.
  const own = manifest.photo?.startsWith("http://pscard.localhost/") ? manifest.photo : image(manifest.photo);
  const card = art(`${manifest.id}.webp`);
  const hue = [...manifest.id].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 360, 0);
  return (
    <div className="plugin-photo" style={{ "--tint": TINT[manifest.id] ?? `oklch(0.62 0.12 ${hue})` } as CSSProperties}>
      {own ? (
        <img className="plugin-photo-own" src={own} alt="" loading="lazy" decoding="async" />
      ) : card ? (
        <img className="plugin-photo-card" src={card} alt="" loading="lazy" decoding="async" />
      ) : (
        <div className="plugin-photo-card plugin-photo-blank" aria-hidden="true">
          <img src={logo(manifest)} alt="" />
          {manifest.name}
        </div>
      )}
    </div>
  );
}

export function PluginLogo({ manifest }: { manifest: PluginManifest }) {
  return <img className="plugin-logo" src={logo(manifest)} alt="" />;
}

/** Search's sources look like the plugin or the kind of thing they come from. */
const SOURCE_ART: Record<string, string> = { apps: "source-apps", recent: "source-recent", browser: "browser", clipboard: "clipboard", git: "git" };

export function SourceLogo({ id }: { id: string }) {
  return <img className="home-source-icon" src={art(`${SOURCE_ART[id] ?? "source-files"}.svg`)} alt="" />;
}

/** Asks before a plugin gets full access or is removed. */
export function ConfirmBar({
  label,
  text,
  action,
  danger,
  onCancel,
  onConfirm,
}: {
  label: string;
  text: string;
  action: string;
  danger?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="confirm-bar" role="group" aria-label={label}>
      <p className="confirm-text">{text}</p>
      <div className="confirm-actions">
        <button type="button" className="btn btn-ghost" autoFocus onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className={"btn " + (danger ? "btn-danger" : "btn-primary")} onClick={onConfirm}>
          {action}
        </button>
      </div>
    </div>
  );
}

const CAN: Record<string, string> = { network: "use the internet", "local-network": "reach devices on your network and apps on this PC", clipboard: "copy text", pai: "share its results with the Swoop agent" };

/** "Can use the internet and copy text." Empty when it asks for nothing. */
/** Said before the user adds a plugin with its own program. */
export const FULL_ACCESS = "It runs its own program with full access to your PC. Add it only if you trust who made it.";

export function canDo(permissions: string[]): string {
  const list = permissions.map((p) => CAN[p] ?? p);
  if (!list.length) return "";
  return `Can ${list.length > 1 ? `${list.slice(0, -1).join(", ")} and ` : ""}${list[list.length - 1]}.`;
}
