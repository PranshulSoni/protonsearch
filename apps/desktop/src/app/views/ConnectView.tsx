// New card: made with an AI, or a plugin from a file or folder.

import { useState } from "react";
import { api } from "../../bridge/api";
import { Icon, RouteHeading, StateNotice } from "../ui";
import { MakeWithAi } from "./MakeWithAi";

export default function ConnectView({ onBack, onFile }: { onBack: () => void; /** A .swoop file waits to be looked at. */ onFile: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const addFolder = async () => {
    setError(null);
    const folder = await api.pickFolder().catch(() => null);
    if (!folder) return;
    try {
      await api.pluginInstall(folder);
      onBack();
    } catch (reason) {
      setError(String(reason));
    }
  };

  return (
    <div className="view plugin-page connect">
      <button type="button" className="btn btn-ghost plugin-back" onClick={onBack}>
        <Icon name="arrowLeft" /> Plugins
      </button>
      <RouteHeading>New card</RouteHeading>
      <p className="connect-lead">An AI makes any card you can think of. It appears on your island for you to add.</p>
      {error ? <StateNotice role="alert" title="That didn't work." body={error} /> : null}
      <section className="panel">
        <MakeWithAi what="card" />
      </section>
      <p className="connect-other">
        <button type="button" className="link-btn" onClick={() => void api.pluginFilePick().then((picked) => picked && onFile(), (reason) => setError(String(reason)))}>
          Open a .swoop file
        </button>
        <button type="button" className="link-btn" onClick={() => void addFolder()}>
          Add from a folder
        </button>
      </p>
    </div>
  );
}
