"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * A wide box that scrolls sideways, with a second scrollbar above it, so a wide table can be
 * moved left and right without first scrolling down to its bottom edge. The top bar only shows
 * when the content is wider than the box.
 */
export function TopScroll({ className = "", children }: { className?: string; children: ReactNode }) {
  const top = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [needed, setNeeded] = useState(false);

  useEffect(() => {
    const b = body.current;
    if (!b) return;
    const measure = () => {
      setWidth(b.scrollWidth);
      setNeeded(b.scrollWidth > b.clientWidth + 1);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(b);
    if (b.firstElementChild) ro.observe(b.firstElementChild);
    return () => ro.disconnect();
  }, [children]);

  // Each bar follows the other; the guard stops them echoing back and forth.
  const syncing = useRef(false);
  const follow = (from: HTMLDivElement | null, to: HTMLDivElement | null) => {
    if (!from || !to || syncing.current) return;
    syncing.current = true;
    to.scrollLeft = from.scrollLeft;
    requestAnimationFrame(() => (syncing.current = false));
  };

  return (
    <div>
      <div
        ref={top}
        hidden={!needed}
        aria-hidden
        onScroll={() => follow(top.current, body.current)}
        className="mb-1 overflow-x-auto overflow-y-hidden"
      >
        <div style={{ width, height: 1 }} />
      </div>
      <div ref={body} onScroll={() => follow(body.current, top.current)} className={className}>
        {children}
      </div>
    </div>
  );
}
