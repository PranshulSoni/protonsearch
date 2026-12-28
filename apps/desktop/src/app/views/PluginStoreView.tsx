import { useEffect, useState } from "react";
import { api } from "../../bridge/api";
import type { PluginStoreListing } from "../../bridge/types";
import { Icon, RouteHeading, StateNotice } from "../ui";
import { canDo, PluginLogo, PluginPhoto } from "./pluginLook";
import "./settings.css";

export default function PluginStoreView({ onManage }: { onManage: () => void }) {
  const [listings, setListings] = useState<PluginStoreListing[]>([]);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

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

  const install = async (listing: PluginStoreListing) => {
    const { manifest, approval, updateAvailable } = listing;
    setInstalling(true);
    setError(null);
    setNotice(null);
    try {
      const installed = await api.pluginStoreInstall(manifest.id, approval);
      const version = installed.find((plugin) => plugin.manifest.id === manifest.id)?.manifest.version;
      setListings((previous) => previous.map((entry) =>
        entry.approval === approval ? { ...entry, installedVersion: version ?? manifest.version, updateAvailable: false } : entry,
      ));
      setNotice(`${manifest.name} ${updateAvailable ? "updated" : "installed"}.`);
      setSelected(null);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setInstalling(false);
    }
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
              disabled={installing}
              value={query}
              onChange={(event) => { setQuery(event.target.value); setSelected(null); }}
            />
          </div>
          {categories.length > 1 ? <select
            className="input input-sm"
            aria-label="Plugin category"
            disabled={installing}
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
        {notice ? <p className="inline-note" role="status">{notice}</p> : null}
        {loading || (!error && filtered.length === 0) ? (
          <p className="plugin-store-status" role="status">
            {loading ? "Loading…" : listings.length ? "Nothing found." : "Nothing here yet."}
          </p>
        ) : null}
        <ul className="plugin-grid" aria-label="Available plugins">
          {filtered.map((listing) => {
            const { manifest, issue, installedVersion, updateAvailable } = listing;
            const verb = updateAvailable ? "Update" : "Install";
            return (
              <li key={manifest.id} className="plugin-card" aria-label={manifest.name}>
                <PluginPhoto manifest={manifest} />
                <div className="plugin-card-head">
                  <PluginLogo manifest={manifest} />
                  <strong className="plugin-name" title={`${manifest.name} ${manifest.version} by ${manifest.author}`}>
                    {manifest.name}
                  </strong>
                  <button
                    className="btn"
                    type="button"
                    disabled={Boolean(issue) || loading || installing || (Boolean(installedVersion) && !updateAvailable)}
                    aria-expanded={selected === manifest.id}
                    onClick={() => setSelected((previous) => (previous === manifest.id ? null : manifest.id))}
                  >
                    {installedVersion && !updateAvailable ? "Installed" : verb}
                  </button>
                </div>
                {manifest.description ? <p className="plugin-desc">{manifest.description}</p> : null}
                {issue ? (
                  <p className="plugin-issues" role="alert">
                    {issue}
                  </p>
                ) : null}
                {selected === manifest.id ? (
                  <div className="confirm-bar" role="group" aria-label={`Review ${manifest.name} permissions`}>
                    <p className="confirm-text">
                      {canDo(manifest.permissions) || "Needs no special access."}
                      {manifest.permissions.includes("network") ? " What you type in search may be sent online." : ""}
                    </p>
                    <div className="confirm-actions">
                      <button className="btn btn-ghost" type="button" disabled={installing} onClick={() => setSelected(null)}>
                        Cancel
                      </button>
                      <button className="btn" type="button" disabled={installing} onClick={() => void install(listing)}>
                        {installing ? "Installing…" : `Allow and ${verb.toLowerCase()}`}
                      </button>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
