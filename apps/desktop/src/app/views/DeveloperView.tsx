// Only in Swoop Developer: what people sent to the Store and what is in it, trying a plugin while
// it is written, plugin logs, and the inspector.

import { useCallback, useEffect, useState } from "react";
import { api } from "../../bridge/api";
import type { Account, PluginInfo, PluginStoreListing } from "../../bridge/types";
import { onPai } from "../paiActions";
import type { Page } from "../sections";
import { RouteHeading, StateNotice } from "../ui";
import { ConfirmBar, PluginLogo } from "./pluginLook";
import { PrefRow } from "./PrefRow";
import { versionName } from "./StoreInstall";
import "./settings.css";

const reveal = (path: string) => api.openResult({ type: "reveal_path", path });

export default function DeveloperView({ onNavigate }: { onNavigate: (page: Page) => void }) {
  const [error, setError] = useState<string | null>(null);
  const attempt = async (work: () => Promise<unknown>) => {
    setError(null);
    try {
      await work();
    } catch (reason) {
      setError(String(reason));
    }
  };
  return (
    <div className="view plugin-page">
      <RouteHeading>Developer</RouteHeading>
      {error ? <StateNotice tone="error" role="alert" title="That didn't work." body={error} /> : null}
      <StoreSection attempt={attempt} onNavigate={onNavigate} />
      <TrySection attempt={attempt} />
      <LogSection attempt={attempt} />
      <section className="prefs-group">
        <h2 className="prefs-group-title">Look inside Swoop</h2>
        <div className="prefs-rows">
          <PrefRow title="Inspector" description="Elements, console and network. A card is inside the island. You can also right-click anything.">
            <button type="button" className="btn" onClick={() => void attempt(() => api.devInspect("main"))}>
              This window
            </button>
            <button type="button" className="btn" onClick={() => void attempt(() => api.devInspect("island"))}>
              Island
            </button>
          </PrefRow>
          <PrefRow title="Reload" description="Starts every window's page again.">
            <button type="button" className="btn" onClick={() => void attempt(api.devReload)}>
              Reload
            </button>
          </PrefRow>
          <PrefRow title="Swoop's data" description="Settings, plugins, images and logs.">
            <button type="button" className="btn" onClick={() => void attempt(async () => reveal(await api.devFolder(null)))}>
              Open folder
            </button>
          </PrefRow>
        </div>
      </section>
    </div>
  );
}

type Attempt = (work: () => Promise<unknown>) => Promise<void>;

function StoreSection({ attempt, onNavigate }: { attempt: Attempt; onNavigate: (page: Page) => void }) {
  const [account, setAccount] = useState<Account | null>(null);
  const [store, setStore] = useState<PluginStoreListing[]>([]);
  const [removing, setRemoving] = useState<string | null>(null);
  const [gone, setGone] = useState<string[]>([]);
  useEffect(() => {
    const load = () => void api.account().then(setAccount, () => undefined);
    load();
    void api.accountCheck().then(load, () => undefined);
    void api.pluginStoreList().then(setStore, () => undefined);
    return onPai("account:changed", load);
  }, []);
  const listed = store.filter((one) => !gone.includes(one.manifest.id));
  return (
    <section className="prefs-group">
      <h2 className="prefs-group-title">Plugin Store</h2>
      <div className="prefs-rows">
        {account?.reviewer ? (
          account.waiting.length ? (
            account.waiting.map((one) => (
              <PrefRow key={one.id} title={one.name} description={`Version ${versionName(one.version)} waits for you since ${new Date(one.created_at).toLocaleDateString()}.${one.stranger ? " From someone new." : ""}`}>
                <button type="button" className="btn btn-primary" aria-label={`Look at ${one.name}`} onClick={() => onNavigate(`review:${one.id}`)}>
                  Look at it
                </button>
              </PrefRow>
            ))
          ) : (
            <PrefRow title="Nothing waits for you" description="Plugins people publish come here for your yes." />
          )
        ) : account ? (
          <PrefRow title="You don't review plugins" description={account.id ? <>The Store&apos;s owner can add you with this id: <code>{account.id}</code></> : "Connect to the internet once, and this shows the id to be added with."} />
        ) : null}
      </div>
      {account?.reviewer && listed.length ? (
        <details className="more">
          <summary>In the Store ({listed.length})</summary>
          <div className="prefs-rows">
            {listed.map(({ manifest }) =>
              removing === manifest.id ? (
                <ConfirmBar
                  key={manifest.id}
                  label="Take out of the Store"
                  text={`Take ${manifest.name} out of the Store? Whoever has it keeps it.`}
                  action="Take it out"
                  danger
                  onCancel={() => setRemoving(null)}
                  onConfirm={() => {
                    setRemoving(null);
                    void attempt(async () => {
                      await api.storeRemove(manifest.id);
                      setGone((before) => [...before, manifest.id]);
                    });
                  }}
                />
              ) : (
                <PrefRow key={manifest.id} title={manifest.name} description={`Version ${versionName(manifest.version)}, by ${manifest.author || "an unknown author"}`}>
                  <button type="button" className="btn btn-ghost" aria-label={`Take out ${manifest.name}`} onClick={() => setRemoving(manifest.id)}>
                    Take out
                  </button>
                </PrefRow>
              ),
            )}
          </div>
        </details>
      ) : null}
    </section>
  );
}

function TrySection({ attempt }: { attempt: Attempt }) {
  const [folder, setFolder] = useState<string | null>(null);
  const [state, setState] = useState<{ name?: string; error?: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState<[boolean, string, string | null] | null>(null);
  useEffect(() => {
    void api.devTrying().then(setFolder, () => undefined);
    return onPai<{ name?: string; error?: string }>("developer:tried", setState);
  }, []);
  const start = () =>
    attempt(async () => {
      const picked = await api.pickFolder();
      if (!picked) return;
      setState(null);
      await api.devTry(picked);
      setFolder(picked);
    });
  const check = () =>
    attempt(async () => {
      const picked = await api.pickFolder();
      if (!picked) return;
      setChecked(null);
      setChecking(true);
      try {
        setChecked(await api.devCheck(picked));
      } finally {
        setChecking(false);
      }
    });
  return (
    <section className="prefs-group">
      <h2 className="prefs-group-title">Make a plugin</h2>
      <div className="prefs-rows">
        <PrefRow
          title="Try it while you write"
          description={
            <span role={state?.error ? "alert" : "status"}>
              {!folder ? "Pick the folder with its manifest.json. The card is updated each time you save a file." : state?.error ? `Not updated: ${state.error}` : state?.name ? `Up to date: ${state.name}` : "Starting…"}
              {folder ? <span className="dev-path">{folder}</span> : null}
            </span>
          }
        >
          {folder ? (
            <button type="button" className="btn" onClick={() => void attempt(async () => (await api.devTry(null), setFolder(null)))}>
              Stop
            </button>
          ) : (
            <button type="button" className="btn" onClick={() => void start()}>
              Pick folder
            </button>
          )}
        </PrefRow>
        <PrefRow title="Check the rules" description="Says what a plugin breaks and takes its picture. Nothing is installed.">
          <button type="button" className="btn" disabled={checking} onClick={() => void check()}>
            {checking ? "Checking…" : "Pick folder"}
          </button>
        </PrefRow>
      </div>
      {checked ? (
        <div className="dev-check" role="status">
          <p>{checked[1]}</p>
          {checked[2] ? <img src={checked[2]} alt="How the card looks" /> : null}
        </div>
      ) : null}
    </section>
  );
}

function LogSection({ attempt }: { attempt: Attempt }) {
  const [plugins, setPlugins] = useState<PluginInfo[]>([]);
  useEffect(() => {
    const load = () => void api.pluginsList().then((all) => setPlugins(all.filter((one) => !one.builtin && !one.hidden)), () => undefined);
    load();
    return onPai("plugins:changed", load);
  }, []);
  if (!plugins.length) return null;
  return (
    <section className="prefs-group">
      <h2 className="prefs-group-title">Logs</h2>
      <div className="prefs-rows">
        {plugins.map((plugin) => (
          <Log key={plugin.manifest.id} plugin={plugin} attempt={attempt} />
        ))}
      </div>
    </section>
  );
}

function Log({ plugin, attempt }: { plugin: PluginInfo; attempt: Attempt }) {
  const { id, name, version, run } = plugin.manifest;
  const [log, setLog] = useState<[boolean, string[]] | null>(null);
  const [open, setOpen] = useState(false);
  const load = useCallback(() => void api.devLog(id).then(setLog, () => undefined), [id]);
  useEffect(() => {
    if (!open) return;
    load();
    const timer = window.setInterval(load, 1500);
    return () => window.clearInterval(timer);
  }, [open, load]);
  return (
    <details className="dev-log" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <PluginLogo manifest={plugin.manifest} />
        <span className="prefs-row-title">{name}</span>
        <span className="prefs-row-desc">{versionName(version)}</span>
      </summary>
      {open && log ? (
        <>
          <p className="prefs-row-desc">
            {[!plugin.enabled ? "Off." : run?.length ? (log[0] ? "Its program is running." : "Its program isn't running.") : "It has no program of its own.", ...plugin.issues].join(" ")}
          </p>
          <pre tabIndex={0}>{log[1].join("\n") || "Nothing went wrong so far."}</pre>
          <div className="page-actions">
            {run?.length && plugin.enabled ? (
              <button type="button" className="btn" onClick={() => void attempt(async () => (await api.devRestart(id), load()))}>
                Restart
              </button>
            ) : null}
            <button type="button" className="btn" onClick={() => void attempt(async () => reveal(await api.devFolder(id)))}>
              Open folder
            </button>
          </div>
        </>
      ) : null}
    </details>
  );
}
