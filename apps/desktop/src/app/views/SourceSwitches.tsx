// What search looks through, one switch per source. Used by the Search plugin and first-run setup.

import { useState } from "react";
import { useApp } from "../../App";
import { describeSource, sourceStatusText, type SourceInfo } from "../describe";
import { sourceIconName } from "../sourceIcons";
import { Icon, StateNotice, Switch } from "../ui";

/** The source switches. */
export function SourceSwitches() {
  const { settings, status, updateSettings } = useApp();
  const [failedSource, setFailedSource] = useState<SourceInfo | null>(null);
  const sources = status?.sources ?? [];
  const toggleSource = async (info: SourceInfo) => {
    if (!info.privacyKey) return;
    const key = info.privacyKey;
    setFailedSource(null);
    try {
      await updateSettings({ privacy: { ...settings.privacy, [key]: !settings.privacy[key] } });
    } catch {
      setFailedSource(info);
    }
  };

  return (
    <section className="home-sources" aria-labelledby="home-sources">
        <div className="section-head">
          <h2 id="home-sources">Sources</h2>
        </div>
        {failedSource ? (
          <StateNotice
            tone="warn"
            title="Couldn't save that change."
            body="Your previous setting is still active."
            actionLabel="Try again"
            onAction={() => void toggleSource(failedSource)}
          />
        ) : null}
        {sources.length === 0 ? (
          <p className="home-empty">The local engine has not reported any sources yet.</p>
        ) : (
          <ul className="home-source-grid">
            {sources.map((source) => {
              const info = describeSource(source, settings);
              return (
                <li className="home-source" key={source.id}>
                  <span className="home-source-icon" aria-hidden="true">
                    <Icon name={sourceIconName(source.id)} size={16} />
                  </span>
                  <div className="home-source-body">
                    <p className="home-source-title">{info.title}</p>
                    <p className="home-source-desc">{info.description}</p>
                    <p className="home-source-meta">{sourceStatusText(source, info.enabled)}</p>
                  </div>
                  {info.privacyKey ? (
                    <Switch
                      checked={info.enabled}
                      label={info.title + " enabled"}
                      onChange={() => void toggleSource(info)}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
  );
}
