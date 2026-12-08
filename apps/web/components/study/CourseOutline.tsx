"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { outlineUnits, shortTitle, UNIT_ICON, unitHref, type OutlineChapter } from "@/lib/study/outline";

/**
 * The course outline, MOOC style: one row per chapter that opens into its units, each with a
 * tick once studied. Used on the course page and as the sidebar while learning.
 */
export function CourseOutline({
  chapters,
  done,
  currentUnit,
  currentChapter,
  compact = false,
}: {
  chapters: OutlineChapter[];
  done: (key: string) => boolean;
  currentUnit?: string;
  currentChapter?: string;
  /** Sidebar: tighter rows. */
  compact?: boolean;
}) {
  // The chapter being studied starts open (the first one on the course page).
  const [open, setOpen] = useState<Set<string>>(() => new Set([currentChapter ?? chapters[0]?.id ?? ""]));
  useEffect(() => {
    if (currentChapter) setOpen((o) => (o.has(currentChapter) ? o : new Set(o).add(currentChapter)));
  }, [currentChapter]);
  const toggle = (id: string) =>
    setOpen((o) => {
      const n = new Set(o);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <ol className={`divide-y divide-white/10 overflow-hidden rounded-xl border border-white/10 bg-[#1c1210] ${compact ? "text-[13.5px]" : "text-[15px]"}`}>
      {chapters.map((ch) => {
        const units = outlineUnits(ch);
        const finished = units.filter((u) => done(u.key)).length;
        const isOpen = open.has(ch.id);
        const complete = units.length > 0 && finished === units.length;
        return (
          <li key={ch.id}>
            <button
              type="button"
              onClick={() => toggle(ch.id)}
              aria-expanded={isOpen}
              className={`flex w-full items-center gap-3 text-left hover:bg-white/[0.06] ${compact ? "px-3 py-2.5" : "px-5 py-4"} ${
                currentChapter === ch.id ? "bg-[#e8562a]/10" : ""
              }`}
            >
              <span
                className={`grid shrink-0 place-items-center rounded-lg font-bold ${compact ? "h-8 w-8 text-sm" : "h-10 w-10"} ${
                  complete ? "bg-emerald-500 text-white" : "bg-[#e8562a]/20 text-[#ffa387]"
                }`}
              >
                {complete ? <span className="material-symbols-outlined text-[1.2em]">check</span> : ch.number}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[0.8em] text-[#cbbfae]">บทที่ {ch.number}</span>
                <span className="block font-semibold leading-snug text-[#fbf4e6]">{ch.title}</span>
                {!compact && (
                  <span className="mt-1 flex items-center gap-2 text-[0.8em] text-[#cbbfae]">
                    <span className="h-1.5 w-24 overflow-hidden rounded-full bg-white/15">
                      <span className="block h-full rounded-full bg-emerald-500" style={{ width: `${units.length ? (finished / units.length) * 100 : 0}%` }} />
                    </span>
                    เรียนแล้ว {finished}/{units.length}
                  </span>
                )}
              </span>
              <span className={`material-symbols-outlined shrink-0 text-[#a99c8a] transition-transform ${isOpen ? "rotate-180" : ""}`}>expand_more</span>
            </button>
            {isOpen && (
              <ul className={`border-t border-white/5 bg-black/20 ${compact ? "py-1" : "py-2"}`}>
                {units.length === 0 && <li className="px-5 py-2 text-[0.85em] text-[#a99c8a]">ยังไม่มีเนื้อหา</li>}
                {units.map((u) => {
                  const current = u.key === currentUnit;
                  const ok = done(u.key);
                  return (
                    <li key={u.key}>
                      <Link
                        href={unitHref(u)}
                        className={`flex items-center gap-2.5 border-l-[3px] ${compact ? "py-1.5 pl-4 pr-3" : "py-2 pl-[3.4rem] pr-5"} ${
                          current ? "border-[#e8562a] bg-[#1c1210] font-semibold text-[#ffa387]" : "border-transparent text-[#d9ccb7] hover:bg-white/[0.08] hover:text-[#fffaf0]"
                        }`}
                      >
                        <span className={`material-symbols-outlined text-[1.15em] ${current ? "text-[#e8562a]" : "text-[#a99c8a]"}`}>{UNIT_ICON[u.kind]}</span>
                        <span className="min-w-0 flex-1 leading-snug">{shortTitle(u.title)}</span>
                        <span
                          className={`material-symbols-outlined shrink-0 text-[1.15em] ${ok ? "text-emerald-500" : "text-[#6f6458]"}`}
                          title={ok ? "เรียนแล้ว" : "ยังไม่ได้เรียน"}
                        >
                          {ok ? "check_circle" : "radio_button_unchecked"}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </li>
        );
      })}
    </ol>
  );
}
