// The right-click menu of a text field, here or in a plugin card. Edge says what is possible; Swoop draws it.
import { api } from "../bridge/api";

const NAMES: Record<string, string> = { undo: "Undo", cut: "Cut", copy: "Copy", paste: "Paste", selectAll: "Select all", inspectElement: "Inspect" };

let close = (_name: string) => {};

export function showEditMenu({ x, y, items }: { x: number; y: number; items: string[] }) {
  close("");
  // Over the whole window: a click anywhere else closes the menu, also one in a plugin card, which this page never hears of.
  const layer = document.createElement("div");
  layer.className = "swoop-layer";
  layer.popover = "manual";
  const menu = document.createElement("div");
  menu.className = "swoop-pick menu";
  menu.role = "menu";
  const stop = new AbortController();
  close = (name) => {
    close = () => {};
    stop.abort();
    layer.remove();
    void api.editMenu(name).catch(() => undefined);
  };
  for (const name of items) {
    const item = document.createElement("button");
    item.type = "button";
    item.role = "menuitem";
    item.textContent = NAMES[name] ?? name;
    item.onclick = () => close(name);
    menu.append(item);
  }
  // The text stays selected.
  layer.addEventListener("mousedown", (event) => event.preventDefault());
  layer.addEventListener("pointerdown", (event) => {
    event.stopPropagation();
    if (event.target === layer) close("");
  });
  layer.append(menu);
  document.body.append(layer);
  layer.showPopover();
  const size = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(x / devicePixelRatio, innerWidth - size.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y / devicePixelRatio, innerHeight - size.height - 8))}px`;

  let at = -1;
  addEventListener("blur", () => close(""), { signal: stop.signal });
  addEventListener("keydown", (event) => {
    event.stopImmediatePropagation();
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      at = event.key === "ArrowDown" ? (at + 1) % items.length : (at < 1 ? items.length : at) - 1;
      menu.querySelectorAll("button").forEach((item, index) => item.toggleAttribute("data-on", index === at));
    } else if (event.key === "Enter" && at >= 0) {
      event.preventDefault();
      close(items[at]);
    } else {
      if (event.key === "Escape") event.preventDefault();
      close("");
    }
  }, { capture: true, signal: stop.signal });
}
