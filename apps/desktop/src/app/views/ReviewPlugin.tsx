// For the Store's owner: a plugin someone sent, everything it runs, and two answers. Approving
// packs exactly what is shown here and puts it in the Store.

import { useEffect, useState } from "react";
import { api } from "../../bridge/api";
import type { PluginReview } from "../../bridge/types";
import { formatBytes } from "../../lib/format";
import { onPai } from "../paiActions";
import type { Page } from "../sections";
import { Icon, RouteHeading, StateNotice } from "../ui";
import { canDo, PluginLogo, PluginPhoto } from "./pluginLook";
import { PrefRow } from "./PrefRow";
import { versionName } from "./StoreInstall";
import "./settings.css";

const DOING: Record<string, string> = { pack: "Packing everything it needs…", upload: "Uploading…" };

export default function ReviewPlugin({ id, onNavigate }: { id: string; onNavigate: (page: Page) => void }) {
  const [review, setReview] = useState<PluginReview | null>(null);
  const [stranger, setStranger] = useState(false);
  const [step, setStep] = useState<string | null>(null);
  const [refusing, setRefusing] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.reviewOpen(id).then(setReview, (problem) => setError(String(problem)));
    void api.account().then(({ waiting }) => setStranger(waiting.some((one) => one.id === id && one.stranger)), () => undefined);
    return onPai<string>("review:progress", setStep);
  }, [id]);
  const decide = async (refused: string | null) => {
    setStep(refused === null ? "pack" : "refuse");
    setError(null);
    try {
      await api.reviewDecide(id, refused);
      onNavigate("account");
    } catch (problem) {
      setError(String(problem));
      setStep(null);
    }
  };
  const manifest = review?.manifest;
  const { icon: _icon, photo: _photo, ...plain } = manifest ?? {};
  return (
    <div className="view plugin-page">
      <button type="button" className="btn btn-ghost plugin-back" onClick={() => onNavigate("account")}>
        <Icon name="arrowLeft" /> Account
      </button>
      {review && manifest ? (
        <>
          <PluginPhoto manifest={manifest} />
          <div className="plugin-hero-head">
            <PluginLogo manifest={manifest} />
            <RouteHeading>{manifest.name}</RouteHeading>
          </div>
          <p className="plugin-hero-desc">
            {manifest.description}{" "}
            <span>
              By {manifest.author}. {review.category}, version {versionName(manifest.version)}.
            </span>
          </p>
          {stranger ? <StateNotice tone="error" role="alert" title="Someone else published this plugin before." body="Refuse it, unless you know it's the same person on a new PC." /> : null}
          <section className="prefs-group">
            <h2 className="prefs-group-title">Look at this first</h2>
            <div className="prefs-rows">
              <PrefRow title="What it may do" description={manifest.run?.length ? "Everything: it runs its own program on people's PCs. Read its code, or have an AI you trust read it." : canDo(manifest.permissions) || "Only show its card."} />
              <PrefRow title="In the Store now" description={review.listed ? `Version ${versionName(review.listed[0])}, by ${review.listed[1]}.` : "Not yet. This is a new plugin."} />
              {review.notes ? <PrefRow title="What's new" description={review.notes} /> : null}
              {review.bundle.length ? (
                <PrefRow
                  title="Files nobody can read"
                  description={`${review.bundle.map(([name, size]) => `${name} (${formatBytes(size)})`).join(", ")}. Approve only if you know where they come from.`}
                />
              ) : null}
              {review.problems.length ? <PrefRow title="Design rules it breaks" description={review.problems.join(" ")} /> : null}
            </div>
          </section>
          <section className="prefs-group">
            <h2 className="prefs-group-title">Its code</h2>
            {Object.entries({ ...review.files, "manifest.json": JSON.stringify(plain, null, 2) }).map(([name, code]) => (
              <details key={name} className="review-file">
                <summary>
                  {name} <span>{code.split("\n").length} lines</span>
                </summary>
                <pre tabIndex={0}>{code}</pre>
              </details>
            ))}
          </section>
        </>
      ) : error ? null : (
        <p className="plugin-desc" role="status">
          Opening…
        </p>
      )}
      {error ? <StateNotice tone="error" role="alert" title="That didn't work." body={error} /> : null}
      {refusing ? (
        <form
          className="review-refuse"
          onSubmit={(event) => {
            event.preventDefault();
            void decide(reason);
          }}
        >
          <label className="prefs-row-title" htmlFor="review-reason">
            Why not? Its author sees this.
          </label>
          <textarea id="review-reason" className="input" rows={3} maxLength={500} required autoFocus value={reason} onChange={(event) => setReason(event.target.value)} />
          <div className="page-actions">
            <button type="submit" className="btn btn-primary" disabled={!!step || !reason.trim()}>
              {step ? "Sending…" : "Refuse it"}
            </button>
            <button type="button" className="btn btn-ghost" disabled={!!step} onClick={() => setRefusing(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : review || error ? (
        <div className="page-actions review-actions">
          {review ? (
            <button type="button" className="btn btn-primary" disabled={!!step} onClick={() => void decide(null)}>
              {step ? "Working…" : "Put it in the Store"}
            </button>
          ) : null}
          <button type="button" className="btn" disabled={!!step} onClick={() => setRefusing(true)}>
            Refuse
          </button>
          <span className="plugin-desc" role="status">
            {step ? DOING[step] : ""}
          </span>
        </div>
      ) : null}
    </div>
  );
}
