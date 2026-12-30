// The user's account: their name, the plugins they made and, for the Store's owner, the ones that
// wait for them. Nobody signs in.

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
import { versionName } from "./StoreInstall";
import "./settings.css";

/** The first letter of the user's name. */
export function Avatar({ name }: { name: string | null }) {
  return (
    <span className="avatar" aria-hidden="true">
      {name?.charAt(0).toUpperCase() ?? "?"}
    </span>
  );
}

export default function AccountView({ onNavigate }: { onNavigate: (page: Page) => void }) {
  const { settings, updateSettings } = useApp();
  const [account, setAccount] = useState<Account | null>(null);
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
    // Offline, what this PC knows is shown.
    void api.accountCheck().catch(() => undefined);
    return onPai("account:changed", load);
  }, [load]);

  const attempt = (work: Promise<unknown>) => {
    setError(null);
    work.catch((reason) => setError(String(reason)));
  };
  const saveName = () => {
    if (name.trim() !== (settings.userName ?? "")) attempt(updateSettings({ userName: name.trim() }));
  };
  const waiting = account?.waiting ?? [];

  return (
    <div className="view plugin-page">
      <div className="plugin-hero-head account-head">
        <Avatar name={name.trim() || null} />
        <RouteHeading>{name.trim() || "Your account"}</RouteHeading>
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
        </div>
      </section>
      {account?.reviewer ? (
        <section className="prefs-group">
          <h2 className="prefs-group-title">Waiting for you</h2>
          <div className="prefs-rows">
            {waiting.length ? (
              waiting.map((one) => (
                <PrefRow key={one.id} title={one.name} description={`Version ${versionName(one.version)}, sent ${new Date(one.created_at).toLocaleDateString()}.${one.stranger ? " From someone new." : ""}`}>
                  <button type="button" className="btn" aria-label={`Look at ${one.name}`} onClick={() => onNavigate(`review:${one.id}`)}>
                    Look at it
                  </button>
                </PrefRow>
              ))
            ) : (
              <PrefRow title="Nothing" description="Plugins people publish wait here for your yes." />
            )}
          </div>
        </section>
      ) : null}
      <section className="prefs-group">
        <h2 className="prefs-group-title">Your plugins</h2>
        {plugins.length ? (
          <ul className="prefs-rows account-plugins" aria-label="Your plugins">
            {plugins.map((plugin) => {
              const { id } = plugin.manifest;
              const sent = account?.sent[id];
              const listed = store.find((one) => one.manifest.id === id)?.manifest.version;
              return (
                <li key={id} className="prefs-row">
                  <PluginLogo manifest={plugin.manifest} />
                  <div className="prefs-row-copy">
                    <span className="prefs-row-title">{plugin.manifest.name}</span>
                    <span className="prefs-row-desc">{publishState(sent, listed)}</span>
                  </div>
                  <div className="prefs-row-control">
                    <button type="button" className="btn" aria-label={`Publish ${plugin.manifest.name}`} onClick={() => onNavigate(`publish:${id}`)}>
                      {listed || sent?.state === "live" ? "Publish an update" : sent?.state ? "Send again" : "Publish"}
                    </button>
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
