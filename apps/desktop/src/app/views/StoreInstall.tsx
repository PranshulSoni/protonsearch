// Install or change the version of a Store plugin. Used on the Store's page for a plugin and,
// under More, on an installed plugin's page.

import { useEffect, useState } from "react";
import { api } from "../../bridge/api";
import type { PluginStoreListing, PluginStoreVersion } from "../../bridge/types";
import { onPai } from "../paiActions";
import { Switch } from "../ui";
import { formatBytes } from "../../lib/format";
import { canDo, FULL_ACCESS } from "./pluginLook";
import { PrefRow } from "./PrefRow";
import { Progress } from "./Progress";

/** The version to offer: the newest one, betas only for people who want them (or when there is nothing else). */
export function offered(listing: PluginStoreListing, beta = listing.beta): PluginStoreVersion {
  return (beta ? undefined : listing.versions.find((version) => !version.beta)) ?? listing.versions[0];
}

export const hasUpdate = (listing: PluginStoreListing) => offered(listing).newer;

export const versionName = (version: string) => version.replace("-beta.", " beta ");

const DOING: Record<string, string> = { download: "Downloading", check: "Checking", install: "Installing" };

export function StoreInstall({
  listing,
  onChange,
  onOpen,
}: {
  listing: PluginStoreListing;
  /** The listing after an install, or after the beta switch changed. */
  onChange: (listing: PluginStoreListing) => void;
  /** Goes to the installed plugin; without it there is no Open button. */
  onOpen?: () => void;
}) {
  const { manifest, installedVersion, versions } = listing;
  const [picked, setPicked] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ step: string; percent: number } | null>(null);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const version = versions.find((one) => one.approval === picked) ?? offered(listing);
  const installed = version.version === installedVersion;
  const access = version.runs ? `${FULL_ACCESS}${version.size ? ` ${formatBytes(version.size)}.` : ""}` : canDo(version.permissions) + (version.permissions.includes("network") ? " What you type in search may be sent online." : "");

  useEffect(
    () =>
      onPai<{ id: string; step: string; percent: number }>("store:progress", ({ id, step, percent }) => {
        if (id === manifest.id) setProgress({ step, percent });
      }),
    [manifest.id],
  );

  const setBeta = async (beta: boolean) => {
    setPicked(null);
    setDone(false);
    try {
      await api.pluginStoreBeta(manifest.id, beta);
      onChange({ ...listing, beta });
    } catch (reason) {
      setError(String(reason));
    }
  };
  const install = async () => {
    setError(null);
    setDone(false);
    setProgress({ step: "download", percent: 0 });
    try {
      await api.pluginStoreInstall(manifest.id, version.approval);
      const at = versions.indexOf(version);
      setDone(true);
      onChange({ ...listing, installedVersion: version.version, versions: versions.map((one, index) => ({ ...one, newer: index < at })) });
    } catch (reason) {
      setError(String(reason));
    } finally {
      setProgress(null);
    }
  };

  const verb = !installedVersion ? "Install" : version.newer ? "Update" : "Go back to this version";
  return (
    <div className="store-install">
      {progress ? (
        <Progress label={`${DOING[progress.step]} ${manifest.name}`} percent={progress.step === "download" ? progress.percent * 0.9 : 95} />
      ) : (
        <div className="store-install-action">
          {installed ? (
            onOpen ? (
              <button type="button" className="btn btn-primary" onClick={onOpen}>
                Open
              </button>
            ) : null
          ) : (
            <button type="button" className="btn btn-primary" disabled={Boolean(version.issue)} onClick={() => void install()}>
              {verb}
            </button>
          )}
          <p className={"plugin-desc" + (error || version.issue ? " is-error" : "")} role={error ? "alert" : "status"}>
            {error ?? version.issue ?? (done ? "Installed." : installed ? "" : access)}
          </p>
        </div>
      )}
      {versions.length > 1 ? (
        <div className="prefs-rows">
          <PrefRow title="Version" description={version.notes || undefined}>
            <select
              className="input"
              aria-label="Version"
              value={version.approval}
              disabled={progress !== null}
              onChange={(event) => {
                setPicked(event.target.value);
                setDone(false);
              }}
            >
              {versions
                .filter((one) => !one.beta || listing.beta || one === version || one.version === installedVersion)
                .map((one) => (
                  <option key={one.approval} value={one.approval}>
                    {versionName(one.version)}
                    {one.version === installedVersion ? " (installed)" : ""}
                  </option>
                ))}
            </select>
          </PrefRow>
          {versions.some((one) => one.beta) ? (
            <PrefRow title="Beta versions" description="New things sooner, with more mistakes.">
              <Switch checked={listing.beta} label={`Beta versions of ${manifest.name}`} disabled={progress !== null} onChange={(on) => void setBeta(on)} />
            </PrefRow>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
