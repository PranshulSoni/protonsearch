// The user's account: their name, their GitHub account for publishing, and the plugins they made.

import { useCallback, useEffect, useState } from "react";
import { useApp } from "../../App";
import { api } from "../../bridge/api";
import type { Account, PluginInfo, PluginStoreListing } from "../../bridge/types";
import { onPai } from "../paiActions";
import type { Page } from "../sections";
import { RouteHeading, StateNotice } from "../ui";
import { PrefRow } from "./PrefRow";
import { PluginLogo } from "./pluginLook";
import { publishState } from "./PublishPlugin";
import "./settings.css";

/** The user's picture, or the first letter of their name. */
export function Avatar({ name, picture }: { name: string | null; picture?: string }) {
  return (
    <span className="avatar" aria-hidden="true">
      {picture ? <img src={picture} alt="" /> : (name?.charAt(0).toUpperCase() ?? "?")}
    </span>
  );
}

export default function AccountView({ onNavigate }: { onNavigate: (page: Page) => void }) {
  const { settings, updateSettings } = useApp();
  const [account, setAccount] = useState<Account | null>(null);
  const [code, setCode] = useState<{ code: string; url: string } | null>(null);
  const [plugins, setPlugins] = useState<PluginInfo[]>([]);
  const [store, setStore] = useState<PluginStoreListing[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState(settings.userName ?? "");

  const load = useCallback(() => void api.account().then(setAccount, (reason) => setError(String(reason))), []);
  useEffect(() => {
    load();
    void api.pluginsList().then((all) => setPlugins(all.filter((one) => !one.builtin && !one.fromStore && !one.hidden)), () => undefined);
    // Offline, the rows only say what this PC knows.
    void api.pluginStoreList().then(setStore, () => undefined);
    return onPai<string | null>("account:changed", (problem) => {
      setCode(null);
      setError(problem);
      load();
    });
  }, [load]);

  const attempt = (work: Promise<unknown>) => {
    setError(null);
    work.catch((reason) => setError(String(reason)));
  };
  const signIn = () =>
    attempt(
      api.accountSignIn().then(async (next) => {
        setCode(next);
        await navigator.clipboard?.writeText(next.code).catch(() => undefined);
      }),
    );
  const signOut = () => attempt(api.accountSignOut().then((next) => (setCode(null), setAccount(next))));
  const saveName = () => {
    if (name.trim() !== (settings.userName ?? "")) attempt(updateSettings({ userName: name.trim() }));
  };
  const person = account?.person;

  return (
    <div className="view plugin-page">
      <div className="plugin-hero-head account-head">
        <Avatar name={name.trim() || null} picture={person?.picture} />
        <RouteHeading>{name.trim() || person?.name || "Your account"}</RouteHeading>
      </div>
      {error ? <StateNotice tone="error" role="alert" title="That didn't work." body={error} /> : null}
      <section className="prefs-group">
        <h2 className="prefs-group-title">You</h2>
        <div className="prefs-rows">
          <PrefRow title="Name" description="Shown here, and on the plugins you publish.">
            <input
              className="input"
              aria-label="Your name"
              maxLength={40}
              value={name}
              onChange={(event) => setName(event.target.value)}
              onBlur={saveName}
              onKeyDown={(event) => event.key === "Enter" && saveName()}
            />
          </PrefRow>
          {person ? (
            <PrefRow title="GitHub" description={`Signed in as ${person.login}. Your plugins are sent with this account.`}>
              <button type="button" className="btn" onClick={signOut}>
                Sign out
              </button>
            </PrefRow>
          ) : code ? (
            <PrefRow title="Type this code on GitHub" description="It's copied, so you can paste it. Swoop goes on by itself.">
              <output className="account-code">{code.code}</output>
              <button type="button" className="btn btn-primary" onClick={() => attempt(api.openResult({ type: "open_url", url: code.url }))}>
                Open GitHub
              </button>
              <button type="button" className="btn btn-ghost" onClick={signOut}>
                Cancel
              </button>
            </PrefRow>
          ) : account?.canSignIn ? (
            <PrefRow title="GitHub" description="Free. Sign in to publish plugins in one click.">
              <button type="button" className="btn" onClick={signIn}>
                Sign in
              </button>
            </PrefRow>
          ) : null}
        </div>
      </section>
      <section className="prefs-group">
        <h2 className="prefs-group-title">Your plugins</h2>
        {plugins.length ? (
          <ul className="prefs-rows account-plugins" aria-label="Your plugins">
            {plugins.map((plugin) => {
              const { id, run } = plugin.manifest;
              const sent = account?.sent[id];
              const listed = store.find((one) => one.manifest.id === id)?.manifest.version;
              return (
                <li key={id} className="prefs-row">
                  <PluginLogo manifest={plugin.manifest} />
                  <div className="prefs-row-copy">
                    <span className="prefs-row-title">{plugin.manifest.name}</span>
                    <span className="prefs-row-desc">{publishState(plugin, sent, listed)}</span>
                  </div>
                  <div className="prefs-row-control">
                    {sent?.url && listed !== sent.version ? (
                      <button type="button" className="btn btn-ghost" onClick={() => attempt(api.openResult({ type: "open_url", url: sent.url }))}>
                        See the review
                      </button>
                    ) : null}
                    {run?.length ? null : (
                      <button type="button" className="btn" aria-label={`Publish ${plugin.manifest.name}`} onClick={() => onNavigate(`publish:${id}`)}>
                        {sent?.url || listed ? "Publish an update" : sent ? "Try again" : "Publish"}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="prefs-rows">
            <PrefRow title="None yet" description="Describe a card and an AI makes it.">
              <button type="button" className="btn" onClick={() => onNavigate("connect")}>
                New card
              </button>
            </PrefRow>
          </div>
        )}
      </section>
    </div>
  );
}
