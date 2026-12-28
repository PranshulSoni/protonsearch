// A plugin the user made: keep it on this PC, or send it to the Plugin Store. Swoop checks it
// and saves the package; the user attaches it on GitHub from their own account, so nothing is
// published by Swoop itself.

import { useState } from "react";
import { api } from "../../bridge/api";
import type { PluginInfo } from "../../bridge/types";
import { SegmentedControl, StateNotice } from "../ui";
import { PluginPhoto } from "./pluginLook";
import { PrefRow } from "./PrefRow";
import { Steps } from "./Steps";

/** Also in src-tauri/src/plugin_store.rs. */
const CATEGORIES = ["Productivity", "Information", "Media", "Developer", "System", "Home", "Fun", "Other"];

export function PublishPlugin({ plugin }: { plugin: PluginInfo }) {
  const { manifest } = plugin;
  const [stable, number] = manifest.version.split("-beta.");
  const [open, setOpen] = useState(false);
  const [author, setAuthor] = useState(manifest.author);
  const [category, setCategory] = useState("");
  const [version, setVersion] = useState(stable);
  const [channel, setChannel] = useState<"stable" | "beta">(number ? "beta" : "stable");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<{ file: string; url: string } | null>(null);
  const program = Boolean(manifest.run?.length);

  const show = (action: { type: "reveal_path"; path: string } | { type: "open_url"; url: string }) =>
    api.openResult(action).then((outcome) => (outcome.ok ? undefined : setError(outcome.message)), (reason) => setError(String(reason)));
  const prepare = async () => {
    setBusy(true);
    setError(null);
    try {
      const full = channel === "beta" ? `${version.trim()}-beta.${number && version.trim() === stable ? number : 1}` : version.trim();
      const ready = await api.pluginPublish(manifest.id, { author, category, version: full, notes });
      setSent(ready);
      await show({ type: "open_url", url: ready.url });
      await show({ type: "reveal_path", path: ready.file });
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="prefs-group">
      <h2 className="prefs-group-title">Share</h2>
      {!open ? (
        <div className="prefs-rows">
          <PrefRow
            title="Only on this PC"
            description={program ? "Plugins with their own program can't be in the Store yet." : "Nobody else can see it. You can put it in the Plugin Store for everyone."}
          >
            <button type="button" className="btn" disabled={program} onClick={() => setOpen(true)}>
              Publish
            </button>
          </PrefRow>
        </div>
      ) : sent ? (
        <div className="confirm-bar publish">
          <Steps
            label="Publishing"
            steps={[
              { label: "Checked and saved in your Downloads", state: "done" },
              { label: "Drag the file into the GitHub page", state: "busy" },
              { label: "Press Create there. After a review it's in the Store.", state: "waiting" },
            ]}
          />
          {error ? <StateNotice tone="error" role="alert" title="That didn't work." body={error} /> : null}
          <div className="confirm-actions">
            <button type="button" className="btn btn-ghost" onClick={() => { setSent(null); setOpen(false); }}>
              Done
            </button>
            <button type="button" className="btn" onClick={() => void show({ type: "reveal_path", path: sent.file })}>
              Show the file
            </button>
            <button type="button" className="btn" onClick={() => void show({ type: "open_url", url: sent.url })}>
              Open GitHub
            </button>
          </div>
        </div>
      ) : (
        <form
          className="confirm-bar publish"
          aria-label={`Publish ${manifest.name}`}
          onSubmit={(event) => {
            event.preventDefault();
            void prepare();
          }}
        >
          <PluginPhoto manifest={manifest} />
          <div className="prefs-rows">
            <PrefRow title="Your name" description="Shown as its author.">
              <input className="input" aria-label="Your name" required maxLength={40} value={author} onChange={(event) => setAuthor(event.target.value)} />
            </PrefRow>
            <PrefRow title="Category">
              <select className="input" aria-label="Category" required value={category} onChange={(event) => setCategory(event.target.value)}>
                <option value="" disabled>
                  Choose
                </option>
                {CATEGORIES.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </PrefRow>
            <PrefRow title="Release" description={channel === "beta" ? "Only people who turn on betas get it." : "Everyone gets it."}>
              <SegmentedControl
                label="Release"
                value={channel}
                options={[{ value: "stable", label: "Stable" }, { value: "beta", label: "Beta" }]}
                onChange={setChannel}
              />
            </PrefRow>
            <PrefRow title="Version" description="Higher than the last one you published.">
              <input
                className="input"
                aria-label="Version"
                required
                pattern="\d+\.\d+\.\d+"
                title="Three numbers, such as 1.0.0"
                value={version}
                onChange={(event) => setVersion(event.target.value)}
              />
            </PrefRow>
            <PrefRow title="What's new">
              <textarea className="input" aria-label="What's new" maxLength={500} rows={2} value={notes} onChange={(event) => setNotes(event.target.value)} />
            </PrefRow>
          </div>
          <p className="confirm-text">Its code, logo and picture become public. Your settings for it don&apos;t. You need a free GitHub account.</p>
          {error ? <StateNotice tone="error" role="alert" title="Not ready yet." body={error} /> : null}
          <div className="confirm-actions">
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
              Keep it private
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? "Checking…" : "Continue on GitHub"}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
