// A plugin the user made: keep it on this PC, or put it in the Plugin Store for everyone. The
// page shows it as the Store will. Swoop checks it and sends it for review with the user's
// GitHub account; without one it saves the package and the user attaches it on GitHub.

import { useEffect, useState } from "react";
import { useApp } from "../../App";
import { api } from "../../bridge/api";
import type { Account, PluginInfo, SentPlugin } from "../../bridge/types";
import { fitPicture } from "../../lib/pictures";
import { runPaiAction } from "../paiActions";
import type { Page } from "../sections";
import { Icon, RouteHeading, SegmentedControl, StateNotice } from "../ui";
import { PrefRow } from "./PrefRow";
import { PluginLogo, PluginPhoto } from "./pluginLook";
import "./settings.css";

/** Also in src-tauri/src/plugin_store.rs. */
const CATEGORIES = ["Productivity", "Information", "Media", "Developer", "System", "Home", "Fun", "Other"];

/** Where a plugin the user made is. `inStore` is the version the Store has. */
export function publishState(sent?: SentPlugin, inStore?: string): string {
  if (inStore && inStore === (sent?.version ?? inStore)) return `In the Store, version ${inStore}`;
  if (sent) return sent.url ? `Version ${sent.version} is waiting for review` : "Finish sending it on GitHub";
  return "Only on this PC";
}

const openUrl = (url: string) => void api.openResult({ type: "open_url", url }).catch(() => undefined);

/** Its two ways to other people, on a plugin's own page. */
export function PublishRow({ plugin, onPublish }: { plugin: PluginInfo; onPublish: () => void }) {
  const [sent, setSent] = useState<SentPlugin>();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => void api.account().then((account) => setSent(account.sent[plugin.manifest.id]), () => undefined), [plugin.manifest.id]);
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      setSaved(await api.pluginSave(plugin.manifest.id));
    } catch (reason) {
      setError(String(reason));
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className="prefs-group">
      <h2 className="prefs-group-title">Share</h2>
      <div className="prefs-rows">
        <PrefRow title="Plugin Store" description={publishState(sent)}>
          <button type="button" className="btn" onClick={onPublish}>
            {sent ? "Publish again" : "Publish"}
          </button>
        </PrefRow>
        <PrefRow
          title="As a file"
          description={
            <span role={error ? "alert" : "status"}>
              {error ?? (saving ? "Packing everything it needs…" : saved ? "It's in your Downloads. Send it to anyone with Swoop." : "One .swoop file with everything it needs. It works on any Windows PC with Swoop.")}
            </span>
          }
        >
          {saved && !saving ? (
            <button type="button" className="btn" onClick={() => void api.openResult({ type: "reveal_path", path: saved }).catch(() => undefined)}>
              Show it
            </button>
          ) : (
            <button type="button" className="btn" disabled={saving} onClick={() => void save()}>
              {saving ? "Saving…" : "Save"}
            </button>
          )}
        </PrefRow>
      </div>
    </section>
  );
}

function PickPicture({ label, onPick }: { label: string; onPick: (file: File) => void }) {
  return (
    <label className="btn publish-pick">
      {label}
      <input
        type="file"
        className="sr-only"
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onPick(file);
        }}
      />
    </label>
  );
}

export default function PublishPlugin({ id, onNavigate }: { id: string; onNavigate: (page: Page) => void }) {
  const [plugin, setPlugin] = useState<PluginInfo | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    Promise.all([api.pluginsList(), api.account()]).then(
      ([plugins, mine]) => {
        setPlugin(plugins.find((one) => one.manifest.id === id) ?? null);
        setAccount(mine);
      },
      (reason) => setError(String(reason)),
    );
  }, [id]);
  return (
    <div className="view plugin-page">
      <button type="button" className="btn btn-ghost plugin-back" onClick={() => onNavigate(`plugin:${id}`)}>
        <Icon name="arrowLeft" /> {plugin?.manifest.name ?? "Plugin"}
      </button>
      {error ? <StateNotice tone="error" role="alert" title="That didn't work." body={error} /> : null}
      {plugin && account ? <PublishForm plugin={plugin} account={account} onNavigate={onNavigate} /> : null}
    </div>
  );
}

function PublishForm({ plugin, account, onNavigate }: { plugin: PluginInfo; account: Account; onNavigate: (page: Page) => void }) {
  const { settings } = useApp();
  const { manifest } = plugin;
  const before = account.sent[manifest.id] as SentPlugin | undefined;
  const [stable, number] = manifest.version.split("-beta.");
  const [form, setForm] = useState({
    name: before?.name ?? manifest.name,
    description: before?.description ?? manifest.description,
    author: account.person?.name || settings.userName?.trim() || manifest.author,
    category: before?.category ?? "",
    // An update needs a higher number than the one that was sent.
    version: before?.url && before.version === stable ? stable.replace(/\d+$/, (last) => String(Number(last) + 1)) : stable,
    notes: "",
    icon: before?.icon ?? null,
    photo: before?.photo ?? null,
  });
  const [channel, setChannel] = useState<"stable" | "beta">(number ? "beta" : "stable");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ file: string | null; url: string } | null>(null);
  const set = (patch: Partial<typeof form>) => setForm((now) => ({ ...now, ...patch }));
  const shown = { ...manifest, name: form.name || "Name", icon: form.icon ?? manifest.icon, photo: form.photo ?? manifest.photo };
  const text = (key: "name" | "description" | "author" | "notes" | "version") => ({
    className: "input",
    value: form[key],
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => set({ [key]: event.target.value }),
  });

  const pick = (key: "icon" | "photo") => (file: File) => {
    setError(null);
    (key === "icon" ? fitPicture(file, 256, 256, 128, true) : fitPicture(file, 1280, 720, 960)).then(
      (picture) => set({ [key]: picture }),
      (reason: Error) => setError(reason.message),
    );
  };
  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const version = form.version.trim();
      const full = channel === "beta" ? `${version}-beta.${number && version === stable ? number : 1}` : version;
      const result = await api.pluginPublish(manifest.id, { ...form, version: full });
      setDone(result);
      if (result.file) {
        openUrl(result.url);
        await api.openResult({ type: "reveal_path", path: result.file }).catch(() => undefined);
      }
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div className="publish-sent">
        <PluginLogo manifest={shown} />
        <RouteHeading>{done.file ? "One step left" : "Sent for review"}</RouteHeading>
        <p className="plugin-hero-desc" role="status">
          {done.file
            ? "Drag the file from your Downloads into the GitHub page and press Create. It's in the Store after a review."
            : `${form.name} is in the Store as soon as it's reviewed. GitHub tells you when.`}
        </p>
        <div className="page-actions">
          <button type="button" className="btn btn-primary" onClick={() => openUrl(done.url)}>
            {done.file ? "Open GitHub" : "See the review"}
          </button>
          {done.file ? (
            <button type="button" className="btn" onClick={() => void api.openResult({ type: "reveal_path", path: done.file! }).catch(() => undefined)}>
              Show the file
            </button>
          ) : null}
          <button type="button" className="btn btn-ghost" onClick={() => onNavigate("account")}>
            Done
          </button>
        </div>
      </div>
    );
  }
  return (
    <form
      aria-label={`Publish ${manifest.name}`}
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <div className="publish-preview">
        <PluginPhoto manifest={shown} />
        <div className="plugin-hero-head">
          <PluginLogo manifest={shown} />
          <RouteHeading>{shown.name}</RouteHeading>
          {channel === "beta" ? <span className="badge badge-warn">Beta</span> : null}
        </div>
        <p className="plugin-hero-desc">
          {form.description || "What it does, in one line."} <span>By {form.author.trim() || "you"}.</span>
        </p>
      </div>
      <section className="prefs-group">
        <h2 className="prefs-group-title">What people see</h2>
        <div className="prefs-rows">
          <PrefRow title="Name">
            <input {...text("name")} aria-label="Name" required minLength={2} maxLength={30} />
          </PrefRow>
          <PrefRow title="Description" description={`One line that says what it does. ${form.description.length} of 80.`}>
            <input {...text("description")} className="input input-wide" aria-label="Description" required minLength={15} maxLength={80} />
          </PrefRow>
          <PrefRow title="Logo" description="A square picture. Swoop rounds the corners.">
            {form.icon ? (
              <button type="button" className="btn btn-ghost" onClick={() => set({ icon: null })}>
                Use its own
              </button>
            ) : null}
            <PickPicture label="Choose logo" onPick={pick("icon")} />
          </PrefRow>
          <PrefRow title="Picture" description={form.photo ? "Nothing private in it? Everyone sees it." : manifest.photo ? "Swoop took this one, with made-up data." : "It has none yet. Choose one of the card."}>
            {form.photo ? (
              <button type="button" className="btn btn-ghost" onClick={() => set({ photo: null })}>
                Use Swoop&apos;s
              </button>
            ) : null}
            <PickPicture label="Choose picture" onPick={pick("photo")} />
          </PrefRow>
          <PrefRow title="Category">
            <select className="input" aria-label="Category" required value={form.category} onChange={(event) => set({ category: event.target.value })}>
              <option value="" disabled>
                Choose
              </option>
              {CATEGORIES.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </PrefRow>
          <PrefRow title="Your name">
            <input {...text("author")} aria-label="Your name" required maxLength={40} />
          </PrefRow>
        </div>
      </section>
      <section className="prefs-group">
        <h2 className="prefs-group-title">This version</h2>
        <div className="prefs-rows">
          <PrefRow title="Version">
            <input {...text("version")} className="input input-version" aria-label="Version" required pattern="\d+\.\d+\.\d+" title="Three numbers, such as 1.0.0" />
            <SegmentedControl
              label="Release"
              value={channel}
              options={[{ value: "stable", label: "Stable" }, { value: "beta", label: "Beta" }]}
              onChange={setChannel}
            />
          </PrefRow>
          <PrefRow title="What's new">
            <input {...text("notes")} className="input input-wide" aria-label="What's new" maxLength={500} placeholder={before ? "Faster, new colours" : "First version"} />
          </PrefRow>
        </div>
      </section>
      <p className="plugin-desc">Its code becomes public. Your settings and data stay here.</p>
      {error ? <StateNotice tone="error" role="alert" title="Not ready yet." body={error} /> : null}
      <div className="page-actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Checking…" : account.person ? "Send for review" : "Continue on GitHub"}
        </button>
        {error?.startsWith("The card needs a fix") ? (
          <button type="button" className="btn" onClick={() => void runPaiAction({ do: "card", card: "swoop", draft: `Change the ${manifest.name} card: ${error}` })}>
            Ask Swoop to fix it
          </button>
        ) : null}
        {!account.person && account.canSignIn ? (
          <button type="button" className="btn btn-ghost" onClick={() => onNavigate("account")}>
            Sign in to send it in one click
          </button>
        ) : null}
      </div>
    </form>
  );
}
