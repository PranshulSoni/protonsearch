import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import kit from "../../../src-tauri/plugins/card-kit.html?raw";
import { PluginLogo } from "../../app/views/pluginLook";
import { onPai, runPaiAction } from "../../app/paiActions";
import { api, isTauriRuntime } from "../../bridge/api";
import type { CardEdit, PluginInfo } from "../../bridge/types";
import { CARD_FONTS, CardEditContext, cardInnerCss } from "../../lib/cardEdits";
import { pluginHost } from "../../lib/plugins";
import { LOOK_EVENT } from "../../lib/themes";
import { CardEmpty, PLAIN_BUTTON } from "./CardChrome";

/** Tallest a card's own content may be; past this the frame scrolls. */
const MAX_CONTENT = 350;
/** How tall each card was last time, so it opens at its size instead of growing into it. */
const lastHeight = new Map<string, number>();

interface Look {
  theme: "light" | "dark";
  vars: Record<string, string>;
  /** What the user changed: hidden parts and extra styles. */
  css: string;
}

/** The island's colours as the kit's names, so cards follow the theme and glass setting; the user's own look on top. */
function readLook(element: Element, edit: CardEdit): Look {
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
      // The user's choice wins over the plugin's. Empty ones clear an earlier choice.
      "--accent": edit.accent ?? "",
      "--font": edit.font ? CARD_FONTS[edit.font] : pick("--card-font"),
      "--round": edit.corners ? "0.45" : pick("--card-round"),
      "--pill": edit.corners ? "9px" : pick("--card-pill"),
    },
    css: cardInnerCss(edit),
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
  const [height, setHeight] = useState(lastHeight.get(plugin?.manifest.id ?? "") ?? 120);
  const edit = useContext(CardEditContext);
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

  const openPage = useCallback(() => runPaiAction({ do: "app", page: `plugin:${id}` }), [id]);

  // The browser preview has no pscard:// scheme: show the same page inline instead.
  useEffect(() => {
    if (isTauriRuntime() || !id || !file) return;
    api.pluginSource(id, file).then((html) => setSrcdoc(kit + html), () => setSrcdoc(null));
  }, [id, file]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const update = () => setLook(readLook(wrap, edit));
    // After the edit's own styles are in the page (useCardEditStyles).
    update();
    const frame = requestAnimationFrame(update);
    const surface = wrap.closest(".island-surface");
    if (!surface) return () => cancelAnimationFrame(frame);
    const observer = new MutationObserver(update);
    observer.observe(surface, { attributes: true, attributeFilter: ["class"] });
    window.addEventListener(LOOK_EVENT, update);
    return () => {
      window.removeEventListener(LOOK_EVENT, update);
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [id, file, edit]);
  useEffect(() => {
    if (look) frameRef.current?.contentWindow?.postMessage({ look }, "*");
  }, [look]);

  useEffect(() => {
    if (!plugin) return;
    const onMessage = async (event: MessageEvent) => {
      const frame = frameRef.current?.contentWindow;
      if (!frame || event.source !== frame || !event.data || typeof event.data !== "object") return;
      const { swoop, op, args } = event.data as { swoop: number; op: string; args?: Record<string, unknown> };
      if (op === "height") {
        const next = Math.max(40, Math.min(MAX_CONTENT, Math.ceil(Number(args?.px) || 0)));
        lastHeight.set(plugin.manifest.id, next);
        return setHeight(next);
      }
      if (op === "error") return void api.pluginLogError(plugin.manifest.id, `Card: ${String(args?.message)}`).catch(() => undefined);
      if (op === "key") return void window.dispatchEvent(new KeyboardEvent("keydown", { key: String(args?.key), ctrlKey: args?.ctrl === true, bubbles: true }));
      if (op === "swipe") {
        // As if it had been made on the island itself.
        const swipe = { deltaX: Number(args?.x) || 0, deltaY: Number(args?.y) || 0, bubbles: true };
        return void frameRef.current?.dispatchEvent(new WheelEvent("wheel", swipe));
      }
      if (op === "settings") void openPage();
      try {
        frame.postMessage({ swoop, value: op === "settings" ? undefined : await pluginHost(plugin, op, args ?? {}) }, "*");
      } catch (reason) {
        frame.postMessage({ swoop, error: reason instanceof Error ? reason.message : String(reason) }, "*");
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [plugin, openPage]);

  if (!plugin || !id || !file) {
    return <CardEmpty title="This plugin isn't running" hint="Turn it on in Swoop > Plugins." />;
  }
  return (
    <div ref={wrapRef} className="flex flex-col gap-3 px-4 pt-4 pb-1.5">
      <header className="flex min-h-9 items-center gap-3">
        <span className="shrink-0 [&>img]:size-9">
          <PluginLogo manifest={plugin.manifest} />
        </span>
        <h2 className="min-w-0 flex-1 truncate text-[16px] font-semibold leading-5 tracking-[-0.015em] text-fg">{edit.name || plugin.manifest.name}</h2>
        <button
          type="button"
          aria-label={`Settings for ${edit.name || plugin.manifest.name}`}
          title="Settings"
          onClick={() => void openPage()}
          className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-full border-0 bg-transparent text-fg-3 hover:bg-hover hover:text-fg"
        >
          <SlidersHorizontal size={16} aria-hidden="true" />
        </button>
      </header>
      {stopped !== null ? (
        <div className="flex flex-col items-center gap-3 pb-2">
          <CardEmpty
            title={missing ? `This plugin needs ${missing}` : "This plugin stopped"}
            hint={installing ? "Installing. This can take a few minutes." : missing ? "Swoop can install it for you." : stopped}
          />
          <button type="button" className={PLAIN_BUTTON} disabled={installing} onClick={() => void (missing ? install(missing) : openProgram(true))}>
            {missing ? `Install ${missing}` : "Try again"}
          </button>
        </div>
      ) : look ? (
        <iframe
          ref={frameRef}
          title={plugin.manifest.name}
          sandbox="allow-scripts"
          // A changed setting loads the card again.
          key={JSON.stringify(plugin.config)}
          name={JSON.stringify({ ...look, config: plugin.config })}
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
