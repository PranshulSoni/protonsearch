// Choose a version of a Store plugin and install it, watching each step. Used on the Store's
// cards and on an installed plugin's page.

import { useEffect, useState } from "react";
import { api } from "../../bridge/api";
import type { PluginStoreListing, PluginStoreVersion } from "../../bridge/types";
import { onPai } from "../paiActions";
import { StateNotice, Switch } from "../ui";
import { canDo } from "./pluginLook";
import { Steps, stepsAt } from "./Steps";

const STEPS = ["download", "check", "install"];
const LABELS = ["Downloading", "Checking nobody changed it", "Installing"];

/** The version to offer: the newest one, betas only for people who want them (or when there is nothing else). */
export function offered(listing: PluginStoreListing, beta = listing.beta): PluginStoreVersion {
  return (beta ? undefined : listing.versions.find((version) => !version.beta)) ?? listing.versions[0];
}

export const hasUpdate = (listing: PluginStoreListing) => offered(listing).newer;

export function StoreInstall({
  listing,
  onChange,
  onClose,
}: {
  listing: PluginStoreListing;
  /** The listing after an install, or after the beta switch changed. */
  onChange: (listing: PluginStoreListing) => void;
  onClose: () => void;
}) {
  const { manifest, installedVersion, versions } = listing;
  const [picked, setPicked] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ at: number; percent?: number; failed?: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const version = versions.find((one) => one.approval === picked) ?? offered(listing);
  const installed = version.version === installedVersion;
  const done = progress?.at === LABELS.length;
  const busy = progress !== null && !progress.failed && !done;

  useEffect(
    () =>
      onPai<{ id: string; step: string; percent: number }>("store:progress", ({ id, step, percent }) => {
        if (id === manifest.id) setProgress({ at: STEPS.indexOf(step), percent: step === "download" ? percent : undefined });
      }),
    [manifest.id],
  );

  const setBeta = async (beta: boolean) => {
    setPicked(null);
    setProgress(null);
    try {
      await api.pluginStoreBeta(manifest.id, beta);
      onChange({ ...listing, beta });
    } catch (reason) {
      setError(String(reason));
    }
  };
  const install = async () => {
    setError(null);
    setProgress({ at: 0, percent: 0 });
    try {
      await api.pluginStoreInstall(manifest.id, version.approval);
      const at = versions.indexOf(version);
      setProgress({ at: LABELS.length });
      onChange({ ...listing, installedVersion: version.version, versions: versions.map((one, index) => ({ ...one, newer: index < at })) });
    } catch (reason) {
      setProgress((now) => ({ at: Math.max(now?.at ?? 0, 0), failed: true }));
      setError(String(reason));
    }
  };

  const verb = !installedVersion ? "Install" : version.newer ? "Update" : "Go back";
  return (
    <div className="confirm-bar store-install" role="group" aria-label={`Install ${manifest.name}`}>
      {versions.length > 1 ? (
        <div className="store-install-row">
          <label>
            Version{" "}
            <select className="input input-sm" value={version.approval} disabled={busy} onChange={(event) => { setPicked(event.target.value); setProgress(null); }}>
              {versions
                .filter((one) => !one.beta || listing.beta || one === version || one.version === installedVersion)
                .map((one) => (
                  <option key={one.approval} value={one.approval}>
                    {one.version.replace("-beta.", " beta ")}
                    {one.version === installedVersion ? " (installed)" : ""}
                  </option>
                ))}
            </select>
          </label>
          {versions.some((one) => one.beta) ? (
            <span className="store-install-beta">
              Beta versions <Switch checked={listing.beta} label={`Beta versions of ${manifest.name}`} disabled={busy} onChange={(on) => void setBeta(on)} />
            </span>
          ) : null}
        </div>
      ) : null}
      {version.beta ? <p className="confirm-text">A beta can have mistakes. You can go back to an older version here.</p> : null}
      {version.notes ? <p className="confirm-text">What&apos;s new: {version.notes}</p> : null}
      {progress ? (
        <Steps label={`Installing ${manifest.name}`} steps={stepsAt([...LABELS.slice(0, 2), done ? "Installed" : LABELS[2]], progress.at, progress)} />
      ) : (
        <p className="confirm-text">
          {canDo(version.permissions) || "Needs no special access."}
          {version.permissions.includes("network") ? " What you type in search may be sent online." : ""}
        </p>
      )}
      {error || version.issue ? <StateNotice tone="error" role="alert" title="It wasn't installed." body={error ?? version.issue!} /> : null}
      <div className="confirm-actions">
        <button className="btn btn-ghost" type="button" disabled={busy} onClick={onClose}>
          {installed ? "Close" : "Cancel"}
        </button>
        <button className="btn btn-primary" type="button" disabled={busy || installed || Boolean(version.issue)} onClick={() => void install()}>
          {busy ? "Installing…" : installed ? "Installed" : progress?.failed ? "Try again" : `${verb}${versions.length > 1 ? ` ${version.version.replace("-beta.", " beta ")}` : ""}`}
        </button>
      </div>
    </div>
  );
}
