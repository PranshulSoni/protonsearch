import { useEffect, useState } from "react";
import { api } from "../../bridge/api";
import type { PluginStoreListing } from "../../bridge/types";
import { Icon, RouteHeading, StateNotice } from "../ui";
import { PluginLogo, PluginPhoto } from "./pluginLook";
import { hasUpdate, offered, StoreInstall } from "./StoreInstall";
import "./settings.css";

export default function PluginStoreView({ onManage, onOpen }: { onManage: () => void; onOpen: (id: string) => void }) {
  const [listings, setListings] = useState<PluginStoreListing[]>([]);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api.pluginStoreList().then(
      (result) => {
        if (!active) return;
        setListings(result);
        setCategory((previous) => result.some((entry) => entry.category === previous) ? previous : "");
        setLoading(false);
      },
      (reason) => {
        if (!active) return;
        setError(String(reason));
        setLoading(false);
      },
    );
    return () => { active = false; };
  }, [refresh]);

  const refreshCatalog = () => {
    setSelected(null);
    setError(null);
    setLoading(true);
    setRefresh((n) => n + 1);
  };

  const categories = [...new Set(listings.map((listing) => listing.category))].sort();
  const search = query.trim().toLowerCase();
  const filtered = listings.filter(({ category: group, manifest }) =>
    (!category || group === category) &&
    [manifest.name, manifest.author, manifest.description, group].some((value) => value.toLowerCase().includes(search)),
  );

  return (
    <div className="view">
      <div className="plugin-heading">
        <RouteHeading>Plugin Store</RouteHeading>
        <button type="button" className="btn" onClick={onManage}>
          My plugins
        </button>
      </div>
      <section className="plugin-store-catalog" aria-label="Plugin catalog">
        {listings.length > 1 ? (
        <div className="plugin-store-toolbar">
          <div className="plugin-store-search">
            <Icon name="search" size={16} />
            <input
              className="input input-sm"
              type="search"
              aria-label="Search plugins"
              placeholder="Search"
              value={query}
              onChange={(event) => { setQuery(event.target.value); setSelected(null); }}
            />
          </div>
          {categories.length > 1 ? <select
            className="input input-sm"
            aria-label="Plugin category"
            value={category}
            onChange={(event) => { setCategory(event.target.value); setSelected(null); }}
          >
            <option value="">All</option>
            {categories.map((name) => <option key={name} value={name}>{name}</option>)}
          </select> : null}
        </div>
        ) : null}
        {error ? <StateNotice tone="error" role="alert" title="That didn't work." body={error} /> : null}
        {error && !listings.length ? (
          <button type="button" className="btn" onClick={refreshCatalog} disabled={loading}>
            Try again
          </button>
        ) : null}
        {loading || (!error && filtered.length === 0) ? (
          <p className="plugin-store-status" role="status">
            {loading ? "Loading…" : listings.length ? "Nothing found." : "Nothing here yet."}
          </p>
        ) : null}
        <ul className="plugin-grid" aria-label="Available plugins">
          {filtered.map((listing) => {
            const { manifest, issue, installedVersion } = listing;
            const update = hasUpdate(listing);
            const open = selected === manifest.id;
            return (
              <li key={manifest.id} className="plugin-card" aria-label={manifest.name}>
                <PluginPhoto manifest={manifest} />
                <div className="plugin-card-head">
                  <PluginLogo manifest={manifest} />
                  <div className="plugin-card-text">
                    <div className="plugin-card-title">
                      <strong className="plugin-name">{manifest.name}</strong>
                      {offered(listing).beta ? <span className="badge badge-warn">Beta</span> : null}
                    </div>
                    <p className="plugin-desc">{manifest.description}</p>
                  </div>
                  <button
                    className={"btn" + (installedVersion && !update ? "" : " btn-primary")}
                    type="button"
                    disabled={Boolean(issue) || loading}
                    aria-expanded={installedVersion && !update ? undefined : open}
                    onClick={() => (installedVersion && !update ? onOpen(manifest.id) : setSelected(open ? null : manifest.id))}
                  >
                    {installedVersion ? (update ? "Update" : "Open") : "Install"}
                  </button>
                </div>
                <p className="plugin-meta">
                  {manifest.author || "Unknown author"} · {(installedVersion ?? offered(listing).version).replace("-beta.", " beta ")}
                  {installedVersion ? " · Installed" : ""}
                  {installedVersion && listing.versions.length > 1 ? (
                    <button type="button" className="link-btn" aria-expanded={open} onClick={() => setSelected(open ? null : manifest.id)}>
                      Versions
                    </button>
                  ) : null}
                </p>
                {issue ? (
                  <p className="plugin-issues" role="alert">
                    {issue}
                  </p>
                ) : null}
                {open ? (
                  <StoreInstall
                    listing={listing}
                    onChange={(next) => setListings((previous) => previous.map((entry) => (entry.manifest.id === manifest.id ? next : entry)))}
                    onClose={() => setSelected(null)}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
