import { useEffect, useState } from "react";
import { api } from "../../bridge/api";
import type { PluginStoreListing } from "../../bridge/types";
import { Icon, RouteHeading, StateNotice } from "../ui";
import { PluginLogo, PluginPhoto } from "./pluginLook";
import { hasUpdate, offered, StoreInstall } from "./StoreInstall";
import "./settings.css";

const GITHUB = "https://github.com/PranshulSoni/protonsearch/tree/main/plugin-store";

export default function PluginStoreView({ onOpen, onPublish }: { onOpen: (id: string) => void; onPublish: () => void }) {
  const [listings, setListings] = useState<PluginStoreListing[] | null>(null);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api.pluginStoreList().then(
      (result) => active && setListings(result),
      (reason) => active && setError(String(reason)),
    );
    return () => {
      active = false;
    };
  }, [refresh]);

  const open = listings?.find((listing) => listing.manifest.id === selected);
  if (open) {
    const { manifest, issue } = open;
    return (
      <div className="view plugin-page">
        <button type="button" className="btn btn-ghost plugin-back" onClick={() => setSelected(null)}>
          <Icon name="arrowLeft" /> Plugin Store
        </button>
        <PluginPhoto manifest={manifest} />
        <div className="plugin-hero-head">
          <PluginLogo manifest={manifest} />
          <RouteHeading>{manifest.name}</RouteHeading>
          {offered(open).beta ? <span className="badge badge-warn">Beta</span> : null}
        </div>
        <p className="plugin-hero-desc">
          {manifest.description} <span>By {manifest.author || "an unknown author"}.</span>
        </p>
        {issue ? (
          <p className="plugin-desc">{issue}</p>
        ) : (
          <StoreInstall
            key={manifest.id}
            listing={open}
            onOpen={() => onOpen(manifest.id)}
            onChange={(next) => setListings((previous) => previous?.map((entry) => (entry.manifest.id === manifest.id ? next : entry)) ?? null)}
          />
        )}
      </div>
    );
  }

  const categories = [...new Set((listings ?? []).map((listing) => listing.category))].sort();
  const search = query.trim().toLowerCase();
  const filtered = (listings ?? []).filter(
    ({ category: group, manifest }) =>
      (!category || group === category) &&
      [manifest.name, manifest.author, manifest.description, group].some((value) => value.toLowerCase().includes(search)),
  );

  return (
    <div className="view">
      <div className="plugin-heading">
        <RouteHeading>Plugin Store</RouteHeading>
        {(listings?.length ?? 0) > 1 ? (
          <div className="plugin-store-toolbar">
            <input className="input" type="search" aria-label="Search plugins" placeholder="Search" value={query} onChange={(event) => setQuery(event.target.value)} />
            {categories.length > 1 ? (
              <select className="input" aria-label="Plugin category" value={category} onChange={(event) => setCategory(event.target.value)}>
                <option value="">Everything</option>
                {categories.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            ) : null}
          </div>
        ) : null}
        <button type="button" className="btn btn-ghost" onClick={() => void api.openResult({ type: "open_url", url: GITHUB }).catch(() => undefined)}>
          See on GitHub
        </button>
        <button type="button" className="btn" onClick={onPublish}>
          Publish yours
        </button>
      </div>
      {error ? (
        <>
          <StateNotice tone="error" role="alert" title="The Store didn't open." body={error} />
          <button
            type="button"
            className="btn"
            onClick={() => {
              setError(null);
              setRefresh((n) => n + 1);
            }}
          >
            Try again
          </button>
        </>
      ) : !filtered.length ? (
        <p className="plugin-store-status" role="status">
          {listings ? (listings.length ? "Nothing found." : "Nothing here yet.") : "Loading…"}
        </p>
      ) : null}
      <ul className="plugin-grid" aria-label="Available plugins">
        {filtered.map((listing) => {
          const { manifest, installedVersion } = listing;
          return (
            <li key={manifest.id} className="plugin-card" aria-label={manifest.name}>
              <PluginPhoto manifest={manifest} />
              <div className="plugin-card-head">
                <PluginLogo manifest={manifest} />
                <div className="plugin-card-text">
                  <button type="button" className="plugin-name plugin-open" onClick={() => setSelected(manifest.id)}>
                    {manifest.name}
                  </button>
                </div>
                <span className={"plugin-state" + (hasUpdate(listing) ? " is-new" : "")}>
                  {hasUpdate(listing) ? "Update" : installedVersion ? "Installed" : null}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
