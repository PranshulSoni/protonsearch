import { useCallback, useEffect, useRef, useState } from "react";
import kit from "../../../src-tauri/plugins/card-kit.html?raw";
import { PluginLogo } from "../../app/views/pluginLook";
import { onPai } from "../../app/paiActions";
import { api, isTauriRuntime } from "../../bridge/api";
import type { PluginInfo } from "../../bridge/types";
import { pluginHost } from "../../lib/plugins";
import { CardEmpty } from "./CardChrome";

/** Tallest a card's own content may be; past this the frame scrolls. */
const MAX_CONTENT = 350;

interface Look {
  theme: "light" | "dark";
  vars: Record<string, string>;
}

/** The island's colours as the kit's names, so cards follow the theme and glass setting. */
function readLook(element: Element): Look {
  const css = getComputedStyle(element);
  const pick = (name: string) => css.getPropertyValue(name).trim();
  return {
    theme: element.closest(".island-surface--light") ? "light" : "dark",
    vars: {
      "--fg": pick("--ps-fg"),
      "--fg-2": pick("--ps-fg-2"),
      "--fg-3": pick("--ps-fg-3"),
      "--raised": pick("--ps-raised"),
      "--hover": pick("--ps-hover"),
      "--line": pick("--ps-line"),
      // Not --accent itself, so a plugin's own accent wins.
      "--swoop-accent": pick("--ps-hi"),
    },
  };
}

/**
 * One plugin's own island card. Swoop draws the frame, header and look (card-kit.html);
 * the plugin's card.html is only the content. It loads from pscard:// (its own strict
 * policy) in an iframe sandboxed without same-origin, so it can't reach the app: what it
 * asks for by message is answered here.
 */
export function PluginCard({ plugin }: { plugin: PluginInfo | undefined }) {
  const [srcdoc, setSrcdoc] = useState<string | null>(null);
  const [look, setLook] = useState<Look | null>(null);
  const [height, setHeight] = useState(120);
  const wrapRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const id = plugin?.manifest.id;
  const file = plugin?.manifest.card;
  const runs = Boolean(plugin?.manifest.run?.length);
  const [stopped, setStopped] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  const shows = useRef(0);
  // The two languages Swoop can install (see plugin_program.rs).
  const missing = stopped?.match(/^This plugin needs (Python|Node),/)?.[1];
  const install = async (language: string) => {
    setInstalling(true);
    try {
      await api.pluginInstallLanguage(language);
      await openProgram(true);
    } catch (reason) {
      setStopped(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setInstalling(false);
    }
  };

  // The plugin's own program runs while its card is on screen; what it shows goes to the card.
  const openProgram = useCallback(
    async (restart = false) => {
      if (!id || !runs) return;
      const seen = shows.current;
      try {
        const show = await api.pluginProgramOpen(id, restart);
        setStopped(null);
        // Anything it showed meanwhile is newer.
        if (show != null && seen === shows.current) frameRef.current?.contentWindow?.postMessage({ show }, "*");
      } catch (reason) {
        setStopped(reason instanceof Error ? reason.message : String(reason));
      }
    },
    [id, runs],
  );
  useEffect(() => {
    if (!runs) return;
    const offProgram = onPai<{ id: string; event: string; data: unknown }>("plugin:program", ({ id: from, event, data }) => {
      if (from !== id) return;
      if (event === "stopped") return setStopped(String(data));
      shows.current += 1;
      frameRef.current?.contentWindow?.postMessage({ show: data }, "*");
    });
    // It stops a while after the island closes, and this card stays mounted.
    const offShown = onPai("island:shown", () => void openProgram());
    return () => {
      offProgram();
      offShown();
    };
  }, [id, runs, openProgram]);

  // The browser preview has no pscard:// scheme: show the same page inline instead.
  useEffect(() => {
    if (isTauriRuntime() || !id || !file) return;
    api.pluginSource(id, file).then((html) => setSrcdoc(kit + html), () => setSrcdoc(null));
  }, [id, file]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const update = () => setLook(readLook(wrap));
    update();
    const surface = wrap.closest(".island-surface");
    if (!surface) return;
    const observer = new MutationObserver(update);
    observer.observe(surface, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, [id, file]);
  useEffect(() => {
    if (look) frameRef.current?.contentWindow?.postMessage({ look }, "*");
  }, [look]);

  useEffect(() => {
    if (!plugin) return;
    const onMessage = async (event: MessageEvent) => {
      const frame = frameRef.current?.contentWindow;
      if (!frame || event.source !== frame || !event.data || typeof event.data !== "object") return;
      const { swoop, op, args } = event.data as { swoop: number; op: string; args?: Record<string, unknown> };
      if (op === "height") return setHeight(Math.max(40, Math.min(MAX_CONTENT, Math.ceil(Number(args?.px) || 0))));
      if (op === "error") return void api.pluginLogError(plugin.manifest.id, `Card: ${String(args?.message)}`).catch(() => undefined);
      if (op === "escape") return void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      try {
        frame.postMessage({ swoop, value: await pluginHost(plugin, op, args ?? {}) }, "*");
      } catch (reason) {
        frame.postMessage({ swoop, error: reason instanceof Error ? reason.message : String(reason) }, "*");
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [plugin]);

  if (!plugin || !id || !file) {
    return <CardEmpty title="This plugin isn't running" hint="Turn it on in Swoop > Plugins." />;
  }
  return (
    <div ref={wrapRef} className="flex flex-col gap-3 p-4">
      <header className="flex items-center gap-2.5">
        <span className="[&>img]:size-7">
          <PluginLogo manifest={plugin.manifest} />
        </span>
        <h2 className="truncate text-[15px] font-semibold text-fg">{plugin.manifest.name}</h2>
      </header>
      {stopped !== null ? (
        <div className="flex flex-col items-center gap-3 pb-2">
          <CardEmpty
            title={missing ? `This plugin needs ${missing}` : "This plugin stopped"}
            hint={installing ? "Installing. This can take a few minutes." : missing ? "Swoop can install it for you." : stopped}
          />
          <button type="button" className="rounded-lg bg-raised px-3 py-1.5 text-[13px] text-fg hover:bg-hover disabled:opacity-50" disabled={installing} onClick={() => void (missing ? install(missing) : openProgram(true))}>
            {missing ? `Install ${missing}` : "Try again"}
          </button>
        </div>
      ) : look ? (
        <iframe
          ref={frameRef}
          title={plugin.manifest.name}
          sandbox="allow-scripts"
          name={JSON.stringify(look)}
          height={height}
          onLoad={() => void openProgram()}
          style={{ colorScheme: look.theme }}
          className="w-full flex-none border-0 bg-transparent"
          {...(isTauriRuntime() ? { src: `http://pscard.localhost/${id}/${file}` } : { srcDoc: srcdoc ?? "" })}
        />
      ) : null}
    </div>
  );
}
