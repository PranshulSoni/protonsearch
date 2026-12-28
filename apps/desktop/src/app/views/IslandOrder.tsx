// The island's plugins in order, on a small notch. Drag a logo, or focus it and press
// Alt+Left / Alt+Right, to move it. A click opens the plugin.

import { useEffect, useRef, useState } from "react";
import { Reorder } from "motion/react";
import type { PluginManifest } from "../../bridge/types";
import { moveCard } from "../islandLogic";
import { PluginLogo } from "./pluginLook";

interface Item {
  card: string;
  manifest: PluginManifest;
}

export default function IslandOrder({
  items,
  onOrder,
  onOpen,
}: {
  items: Item[];
  onOrder: (cards: string[]) => void;
  onOpen: (pluginId: string) => void;
}) {
  const saved = items.map((item) => item.card);
  const [order, setOrder] = useState(saved);
  const orderRef = useRef(order);
  orderRef.current = order;
  // The click that ends a drag must not open the plugin.
  const dragged = useRef(false);
  const key = saved.join("|");
  useEffect(() => setOrder(key.split("|")), [key]);

  return (
    <section className="island-order" aria-label="Order in the island">
      <Reorder.Group as="ol" axis="x" values={order} onReorder={setOrder} className="island-order-notch">
        {order.map((card, index) => {
          const manifest = items.find((item) => item.card === card)?.manifest;
          return manifest ? (
            <Reorder.Item
              key={card}
              value={card}
              as="li"
              whileDrag={{ scale: 1.15 }}
              onDragStart={() => {
                dragged.current = true;
              }}
              onDragEnd={() => {
                onOrder(orderRef.current);
                window.setTimeout(() => {
                  dragged.current = false;
                });
              }}
            >
              <button
                type="button"
                title={manifest.name}
                aria-label={`${manifest.name}, ${index + 1} of ${order.length}`}
                aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
                onClick={() => {
                  if (!dragged.current) onOpen(manifest.id);
                }}
                onKeyDown={(event) => {
                  const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
                  if (!event.altKey || !step) return;
                  event.preventDefault();
                  const next = moveCard(order, index, index + step);
                  setOrder(next);
                  onOrder(next);
                }}
              >
                <PluginLogo manifest={manifest} />
              </button>
            </Reorder.Item>
          ) : null;
        })}
      </Reorder.Group>
      <p className="island-order-hint">Drag to change the order</p>
    </section>
  );
}
