import { useEffect, useState } from "react";
import { api } from "../../bridge/api";
import type { PluginStoreListing } from "../../bridge/types";
import { SECTION_EYEBROWS } from "../sections";
import { Panel, RouteHeading, StateNotice } from "../ui";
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
      <RouteHeading eyebrow={SECTION_EYEBROWS["plugin-store"]}>Plugin Store</RouteHeading>
      <Panel
        id="plugin-store-catalog"
        title="Catalog"
        actions={
          <>
            <button type="button" className="btn btn-ghost" onClick={onManage}>Manage installed</button>
            <button type="button" className="btn" onClick={refreshCatalog} disabled={loading || installing}>Refresh</button>
          </>
        }
      >
        <div className="plugin-store-filters">
          <input
            className="input"
            type="search"
            aria-label="Search plugins"
            placeholder="Search plugins"
            disabled={installing}
            value={query}
            onChange={(event) => { setQuery(event.target.value); setSelected(null); }}
          />
          <select
            className="input"
            aria-label="Plugin category"
            disabled={installing}
            value={category}
            onChange={(event) => { setCategory(event.target.value); setSelected(null); }}
          >
            <option value="">All categories</option>
            {categories.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </div>
        {error ? <StateNotice role="alert" title="Plugin Store" body={error} /> : null}
        {notice ? <p className="inline-note" role="status">{notice}</p> : null}
        {loading ? <p className="inline-note" role="status">Loading plugins from GitHub…</p> : null}
        {!loading && !error && filtered.length === 0 ? (
          <p className="inline-note">{listings.length ? "No plugins match your search." : "No plugins have been published yet."}</p>
        ) : null}
        <ul className="plugin-list">
          {filtered.map((listing) => {
            const { manifest, category: group, issue, installedVersion, updateAvailable } = listing;
            const verb = updateAvailable ? "Update" : "Install";
            const review = selected === manifest.id ? (
              <div className="confirm-bar" role="group" aria-label={`Review ${manifest.name} permissions`}>
                <p className="confirm-text">
                  {manifest.permissions.length
                    ? `Requested permissions: ${manifest.permissions.join(", ")}.`
                    : "This plugin requests no additional permissions."}
                </p>
                {manifest.permissions.includes("network") ? (
                  <p className="confirm-text">This plugin can send launcher queries over the network.</p>
                ) : null}
                <div className="confirm-actions">
                  <button className="btn btn-ghost" type="button" disabled={installing} onClick={() => setSelected(null)}>Cancel</button>
                  <button className="btn" type="button" disabled={installing} onClick={() => void install(listing)}>
                    {installing ? "Downloading…" : `Approve and ${verb.toLowerCase()}`}
                  </button>
                </div>
              </div>
            ) : null;
            return (
              <li key={manifest.id} className="plugin-row">
                <div className="plugin-main">
                  <div className="plugin-title">
                    <strong>{manifest.name}</strong>
                    <span className="plugin-version">{manifest.version}</span>
                  </div>
                  <p className="plugin-desc">{manifest.description}</p>
                  <p className="plugin-meta">
                    {[manifest.author, group, issue ?? `Compatible · API ${manifest.apiVersion}`, installedVersion && `Installed ${installedVersion}`]
                      .filter(Boolean).join(" · ")}
                  </p>
                  {review}
                </div>
                <div className="plugin-actions">
                  <button
                    className="btn"
                    type="button"
                    disabled={Boolean(issue) || loading || installing || (Boolean(installedVersion) && !updateAvailable)}
                    aria-expanded={Boolean(review)}
                    onClick={() => setSelected(manifest.id)}
                  >
                    {installedVersion && !updateAvailable ? "Installed" : verb}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </Panel>
    </div>
  );
}
