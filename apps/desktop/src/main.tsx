import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "@fontsource-variable/mona-sans/wdth.css";
import App from "./App";
import { api, isTauriRuntime } from "./bridge/api";
import "./styles/base.css";
import "./styles/shell.css";
import "./styles/pickers.css";
import "./lib/pickers.js";
import { showEditMenu } from "./lib/editMenu";

export type ViewKind = "launcher" | "main" | "island";

function resolveView(): ViewKind {
  const param = new URLSearchParams(window.location.search).get("view");
  if (param === "launcher" || param === "main" || param === "island") return param;
  // In the real app the window label is authoritative.
  if (isTauriRuntime()) {
    try {
      const label = (window as unknown as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } })
        .__TAURI_INTERNALS__?.metadata?.currentWindow?.label;
      if (label === "launcher") return "launcher";
      if (label === "island") return "island";
    } catch {
      /* fall through */
    }
  }
  return "main";
}

const view = resolveView();

// This is an app, not a browser: no browser shortcuts (reload, print, find, view source), and
// a right-click opens Swoop's own menu (src-tauri/src/edge_ui.rs).
if (isTauriRuntime()) {
  void import("@tauri-apps/api/webviewWindow")
    .then(({ getCurrentWebviewWindow }) => getCurrentWebviewWindow().listen<Parameters<typeof showEditMenu>[0]>("edit-menu", ({ payload }) => showEditMenu(payload)))
    .catch(() => undefined);
}
window.addEventListener("keydown", (event) => {
  const key = event.key.toLowerCase();
  const ctrl = event.ctrlKey || event.metaKey;
  if (key === "f5" || key === "f3" || key === "f7" || (ctrl && ["r", "p", "f", "g", "u", "s", "j", "h", "o"].includes(key)) || (ctrl && event.shiftKey && ["i", "j", "c"].includes(key))) {
    event.preventDefault();
  }
});

// Opt-in performance instrumentation (SWOOP_PERF_HOOKS=1 in the shell):
// mark first-paint after a launcher/island summon and after keyboard selection
// paints, so the benchmark harness can split Win32-visible vs first-pixel time.
if (isTauriRuntime()) {
  void import("@tauri-apps/api/event")
    .then(({ listen }) =>
      listen<{ mode: string }>("perf:show", () => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            const label = view === "island" ? "island-first-paint" : "launcher-first-paint";
            void api.perfMark(label, Date.now()).catch(() => undefined);
          });
        });
      }),
    )
    .catch(() => undefined);
  document.addEventListener(
    "keydown",
    (event) => {
      if (view !== "launcher") return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter") {
        requestAnimationFrame(() => {
          void api.perfMark("launcher-selection-painted", Date.now()).catch(() => undefined);
        });
      }
    },
    true,
  );
}
// The `swoop` command line runs its commands in a window that is there anyway.
if (isTauriRuntime()) {
  (window as unknown as { __swoopCli: (id: number) => void }).__swoopCli = (id) => void import("./app/cli").then((cli) => cli.answer(id));
}
document.documentElement.dataset.window = view;
document.documentElement.dataset.theme = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
document.documentElement.dataset.density = "comfortable";
document.documentElement.dataset.motion = "full";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App view={view} />
  </StrictMode>,
);