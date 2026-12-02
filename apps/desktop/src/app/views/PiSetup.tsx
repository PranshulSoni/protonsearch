import { useEffect, useState } from "react";
import { api } from "../../bridge/api";
import type { PiInstallPlan, PiInstallStatus } from "../../bridge/types";
import { PrefRow } from "./PrefRow";

/** Pi's install state; the install button shows only while Pi is missing. */
export function PiSetup({ onChanged }: { onChanged: () => void }) {
  const [status, setStatus] = useState<PiInstallStatus | null>(null);
  const [plan, setPlan] = useState<PiInstallPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let disposed = false;
    void api.piInstallStatus().then((value) => { if (!disposed) setStatus(value); })
      .catch((reason) => { if (!disposed) setError(String(reason)); });
    return () => { disposed = true; };
  }, []);
  const perform = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      setStatus(await api.piInstallStatus(true));
      onChanged();
    } catch (reason) { setError(String(reason)); }
    finally { setBusy(false); }
  };
  const installed = Boolean(status?.path);
  const description = installing
    ? "Installing…"
    : !status
      ? "Checking…"
      : installed
        ? `Installed${status.version ? ` · version ${status.version}` : ""}`
        : status.nodeOk
          ? "Not installed"
          : "Needs Node.js. Install Node.js, then install the agent.";
  return (
    <section aria-label="Pi setup" className="prefs-rows">
      <PrefRow title="Agent" description={description}>
        {installed ? null : (
          <button type="button" className="btn" disabled={busy || !status?.nodeOk && status != null}
            onClick={() => void perform(async () => setPlan(await api.piInstallPlan()))}>Review Pi installation</button>
        )}
      </PrefRow>
      {error ? <p role="alert" className="agent-notice">{error}</p> : null}
      {plan ? <div role="group" aria-label="Confirm Pi installation" className="agent-safety pi-plan">
        <p>Install Pi {plan.version} · {(plan.unpackedBytes / 1048576).toFixed(1)} MB. Additional dependency downloads vary.</p>
        <div className="config-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => void perform(async () => {
            setInstalling(true);
            try { await api.piInstall(plan.version, true); setPlan(null); }
            finally { setInstalling(false); }
          })}>Confirm installation</button>
          <button type="button" className="btn" disabled={!installing} onClick={() => { void api.piInstallCancel().catch((reason) => setError(String(reason))); }}>Cancel installation</button>
        </div>
      </div> : null}
    </section>
  );
}
