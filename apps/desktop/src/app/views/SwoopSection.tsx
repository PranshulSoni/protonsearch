// The Swoop plugin's settings: the AI it runs on, and connecting one. Agents have their own page.

import { useCallback, useEffect, useState } from "react";
import { api } from "../../bridge/api";
import type { SwoopAiStatus } from "../../bridge/types";
import { Select } from "@/components/ui/select";
import { describeSource, levelFor, levelName, modelName, pickSwoopModel, sourceLogo, useAiSources } from "../swoopAi";
import { Icon, Panel } from "../ui";
import { Providers } from "./AgentsSection";
import { PrefRow } from "./PrefRow";
import "./settings.css";

export default function SwoopSection() {
  const [status, setStatus] = useState<SwoopAiStatus | null>(null);
  const loadStatus = useCallback(() => void api.swoopAiStatus().then(setStatus, () => undefined), []);
  useEffect(loadStatus, [loadStatus]);
  const { sources, error, step, connect, disconnect, stopWaiting, reload } = useAiSources(loadStatus);
  const [failed, setFailed] = useState<string | null>(null);

  const models = (sources ?? []).flatMap((source) => source.models.map((model) => ({ ...model, source: source.name })));
  const levels = models.find((one) => one.id === status?.model)?.levels ?? [];
  const pick = (model: string, level: string | null) => {
    setFailed(null);
    pickSwoopModel(model, models.find((one) => one.id === model)?.levels ?? [], level).then(loadStatus, (reason) => setFailed(String(reason)));
  };
  return (
    <>
      <Panel id="swoop-ai" title="Swoop's AI" hint="What answers when you type to Swoop. Your agents choose their own.">
        <ul className="connect-apps swoop-ai-apps" aria-label="AI apps">
          {sources ? null : <li className="connect-app">Looking for your AI apps…</li>}
          {sources?.filter((source) => source.app).map((source) => {
            const now = step(source);
            const { detail, button } = describeSource(source, now);
            return (
              <li key={source.id} className="connect-app">
                <span className="connect-logo connect-logo--tile">
                  <img src={sourceLogo(source.id)} alt="" />
                </span>
                <span className="connect-copy" aria-live="polite">
                  {source.name}
                  {source.state === "connected" && !now ? null : <small>{detail}</small>}
                </span>
                {source.state === "connected" && !now ? (
                  <span className="connect-on">
                    <Icon name="check" size={14} /> Connected
                  </span>
                ) : null}
                {button ? (
                  <button
                    type="button"
                    className={button === "Disconnect" ? "btn btn-ghost" : "btn"}
                    aria-label={`${button} ${source.name}`}
                    onClick={() => (now === "signing_in" ? stopWaiting() : void (button === "Disconnect" ? disconnect(source) : connect(source)))}
                  >
                    {button}
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
        {models.length ? (
          <div className="prefs-rows">
            <PrefRow title="Model">
              <Select
                label="Model"
                value={status?.model ?? ""}
                placeholder="Choose…"
                options={models.map((model) => ({ value: model.id, label: modelName(model.id), group: model.source }))}
                onChange={(model) => pick(model, status?.thinking ?? null)}
                className="prefs-select"
              />
            </PrefRow>
            {status?.model && levels.length ? (
              <PrefRow title="Reasoning" description="More is smarter, less is faster.">
                <Select
                  label="Reasoning"
                  value={levelFor(levels, status.thinking)!}
                  options={levels.map((level) => ({ value: level, label: levelName(level) }))}
                  onChange={(level) => pick(status.model!, level)}
                  className="prefs-select"
                />
              </PrefRow>
            ) : null}
          </div>
        ) : null}
        {failed ?? error ? (
          <p role="alert" className="agent-notice">
            {failed ?? error}
          </p>
        ) : null}
      </Panel>
      <Providers onChanged={reload} />
    </>
  );
}
