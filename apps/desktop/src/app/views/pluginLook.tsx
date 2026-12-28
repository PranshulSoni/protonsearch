// A plugin's logo, photo and permissions as the Plugins page and the Store show them.
// Art comes from the manifest (icon/photo data URIs), then src/assets/plugins/<id>.*;
// a plugin with neither gets the default logo on a colour of its own.

import type { PluginManifest } from "../../bridge/types";

const ART = import.meta.glob<string>("../../assets/plugins/*.{svg,webp}", { query: "?url", import: "default", eager: true });
const art = (file: string) => ART[`../../assets/plugins/${file}`];
const image = (value?: string | null) => (value?.startsWith("data:image/") ? value : undefined);

const logo = (m: PluginManifest) => image(m.icon) ?? art(`${m.id}.svg`) ?? art("default.svg");

export function PluginPhoto({ manifest }: { manifest: PluginManifest }) {
  const photo = image(manifest.photo) ?? art(`${manifest.id}.webp`);
  const hue = [...manifest.id].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 360, 0);
  return (
    <div className="plugin-photo" style={photo ? undefined : { background: `oklch(0.62 0.11 ${hue})` }}>
      <img src={photo ?? logo(manifest)} alt="" className={photo ? undefined : "is-logo"} />
    </div>
  );
}

export function PluginLogo({ manifest }: { manifest: PluginManifest }) {
  return <img className="plugin-logo" src={logo(manifest)} alt="" />;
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

const CAN: Record<string, string> = { network: "use the internet", "local-network": "reach devices on your network and apps on this PC", clipboard: "copy text", pai: "share its results with Donna" };

/** "Can use the internet and copy text." Empty when it asks for nothing. */
export function canDo(permissions: string[]): string {
  const list = permissions.map((p) => CAN[p] ?? p);
  if (!list.length) return "";
  return `Can ${list.length > 1 ? `${list.slice(0, -1).join(", ")} and ` : ""}${list[list.length - 1]}.`;
}
