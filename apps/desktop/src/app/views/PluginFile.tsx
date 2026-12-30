// A .swoop file someone opened: what it is and what it may do, and one button to add it.

import { useEffect, useState } from "react";
import { api } from "../../bridge/api";
import type { PluginFile as File } from "../../bridge/types";
import { formatBytes } from "../../lib/format";
import type { Page } from "../sections";
import { Icon, RouteHeading, StateNotice } from "../ui";
import { canDo, FULL_ACCESS, PluginLogo, PluginPhoto } from "./pluginLook";
import { versionName } from "./StoreInstall";
import "./settings.css";

export default function PluginFile({ onNavigate }: { onNavigate: (page: Page) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(
    () =>
      void api.pluginFile().then(
        (opened) => (opened ? setFile(opened) : onNavigate("plugins")),
        (reason) => setError(String(reason)),
      ),
    [],
  );
  const add = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.pluginFileInstall();
      onNavigate(`plugin:${file!.manifest.id}`);
    } catch (reason) {
      setError(String(reason));
      setBusy(false);
    }
  };
  const back = (
    <button type="button" className="btn btn-ghost plugin-back" onClick={() => onNavigate("plugins")}>
      <Icon name="arrowLeft" /> Plugins
    </button>
  );
  const problem = error ? <StateNotice tone="error" role="alert" title="That didn't work." body={error} /> : null;
  if (!file) {
    return (
      <div className="view plugin-page">
        {back}
        {problem}
      </div>
    );
  }
  const { manifest, installedVersion, size } = file;
  const same = installedVersion === manifest.version;
  return (
    <div className="view plugin-page">
      {back}
      <PluginPhoto manifest={manifest} />
      <div className="plugin-hero-head">
        <PluginLogo manifest={manifest} />
        <RouteHeading>{manifest.name}</RouteHeading>
      </div>
      <p className="plugin-hero-desc">
        {manifest.description}{" "}
        <span>
          By {manifest.author || "an unknown author"}. Version {versionName(manifest.version)}, {formatBytes(size)}.
        </span>
      </p>
      {problem}
      <div className="store-install">
        <div className="store-install-action">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => (same ? onNavigate(`plugin:${manifest.id}`) : void add())}>
            {busy ? "Adding…" : same ? "Open" : installedVersion ? "Update" : "Add to Swoop"}
          </button>
          <p className="plugin-desc" role="status">
            {same ? "You have this version already." : manifest.run?.length ? FULL_ACCESS : canDo(manifest.permissions)}
          </p>
        </div>
      </div>
    </div>
  );
}
