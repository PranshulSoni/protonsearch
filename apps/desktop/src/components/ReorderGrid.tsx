// A grid whose items are dragged into a new order, or moved with Alt+arrows while focused.
// The Plugins page and the island's arrange mode both use it. Pointer events, not HTML
// drag and drop: the desktop shell takes those over.

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { moveCard } from "../app/islandLogic";

interface Slot {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function ReorderGrid({
  ids,
  label,
  className,
  itemClassName,
  itemLabel,
  onOrder,
  render,
}: {
  ids: string[];
  label: string;
  className: string;
  itemClassName?: string;
  itemLabel: (id: string) => string;
  onOrder: (ids: string[]) => void;
  render: (id: string) => ReactNode;
}) {
  const [order, setOrder] = useState(ids);
  const orderRef = useRef(order);
  const listRef = useRef<HTMLUListElement>(null);
  /** The places items can go, measured when a drag starts, relative to the list. */
  const slots = useRef<Slot[]>([]);
  const [dragging, setDragging] = useState<string | null>(null);
  // The click that ends a drag must not open the item.
  const dragged = useRef(false);
  const reduced = useReducedMotion();
  const key = ids.join("|");
  const apply = (next: string[]) => {
    orderRef.current = next;
    setOrder(next);
  };
  useEffect(() => apply(key ? key.split("|") : []), [key]);

  const measure = () => {
    const base = listRef.current!.getBoundingClientRect();
    slots.current = Array.from(listRef.current!.children, (child) => {
      const box = child.getBoundingClientRect();
      return { left: box.left - base.left, top: box.top - base.top, right: box.right - base.left, bottom: box.bottom - base.top };
    });
  };
  const dragTo = (id: string, clientX: number, clientY: number) => {
    const base = listRef.current!.getBoundingClientRect();
    const [x, y] = [clientX - base.left, clientY - base.top];
    const to = slots.current.findIndex((slot) => x >= slot.left && x <= slot.right && y >= slot.top && y <= slot.bottom);
    const from = orderRef.current.indexOf(id);
    if (to >= 0 && to !== from) apply(moveCard(orderRef.current, from, to));
  };
  const onKeyDown = (event: KeyboardEvent, id: string) => {
    if (!event.altKey || !/^Arrow/.test(event.key)) return;
    event.preventDefault();
    measure();
    const columns = Math.max(1, slots.current.filter((slot) => Math.abs(slot.top - slots.current[0].top) < 4).length);
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[event.key] ?? 0;
    const from = orderRef.current.indexOf(id);
    const next = moveCard(orderRef.current, from, from + step);
    if (next === orderRef.current) return;
    apply(next);
    onOrder(next);
  };

  return (
    <ul ref={listRef} className={className} aria-label={label}>
      {order.filter((id) => ids.includes(id)).map((id) => (
        <motion.li
          key={id}
          layout={reduced ? false : "position"}
          drag
          dragSnapToOrigin
          dragMomentum={false}
          transition={{ type: "spring", duration: 0.35, bounce: 0.15 }}
          whileDrag={{ scale: 1.05 }}
          style={{ zIndex: dragging === id ? 3 : undefined }}
          className={(itemClassName ?? "") + (dragging === id ? " is-dragging" : "")}
          aria-label={itemLabel(id)}
          aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown"
          onKeyDown={(event) => onKeyDown(event, id)}
          onClickCapture={(event) => {
            if (dragged.current) event.stopPropagation();
          }}
          onDragStart={() => {
            dragged.current = true;
            setDragging(id);
            measure();
          }}
          onDrag={(event) => {
            const { clientX, clientY } = event as PointerEvent;
            dragTo(id, clientX, clientY);
          }}
          onDragEnd={() => {
            setDragging(null);
            window.setTimeout(() => (dragged.current = false));
            if (orderRef.current.join("|") !== key) onOrder(orderRef.current);
          }}
        >
          {render(id)}
        </motion.li>
      ))}
    </ul>
  );
}
