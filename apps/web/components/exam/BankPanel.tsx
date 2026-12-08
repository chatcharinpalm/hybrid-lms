"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

export interface BankEntry {
  code: string;
  label: string;
  /** Struck out by the student's own pencil mark (faded, still choosable). */
  used?: boolean;
}

/** Width of the side panel (md and up). */
const PANEL_W = "md:w-[min(600px,48vw)]";
const panelWidth = (vw: number) => Math.min(600, vw * 0.48);

/**
 * Wide screens: the exam and the open bank sit together as one centred pair
 * instead of at opposite edges of a big monitor. `contentW` is the width the
 * exam needs (its paper plus its own gutters). Returns the bank's distance from
 * the right edge and the margins that move the exam beside it.
 */
export function useBankPair(open: boolean, contentW: number) {
  const [vw, setVw] = useState(0);
  useEffect(() => {
    const on = () => setVw(window.innerWidth);
    on();
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  if (!open || vw < 768) return { offset: 0, shift: undefined };
  const panelW = panelWidth(vw);
  const offset = Math.max(0, Math.floor((vw - contentW - panelW) / 2));
  return { offset, shift: { marginLeft: offset, marginRight: panelW + offset } as React.CSSProperties };
}

/** Side panel from md up; phones keep the sheet along the bottom. */
const isWide = () => typeof window !== "undefined" && window.matchMedia("(min-width: 768px)").matches;

/** Text size range for fitting the whole bank on screen (px). */
const FONT_MAX = 17;
const FONT_MIN = 9;

/**
 * The Option Bank as a sheet of paper laid beside the exam: it slides in at
 * the right when a blank is tapped and the exam moves left to make room, like
 * an answer sheet on the desk next to the question paper. Every entry shows at
 * once — the table takes three code|answer pairs across when there is room and
 * its text shrinks until the whole bank fits the screen, so it never scrolls.
 * Tapping an entry fills the blank (and can be changed again later); the sheet
 * stays open so the student can go on to the next blank. Phones get it along
 * the bottom (scrolling there, as the text would be too small otherwise).
 */
export function BankPanel({
  entries,
  questionLabel,
  selectedCode,
  onPick,
  onClose,
  onToggleStrike,
  onClear,
  title,
  offset = 0,
}: {
  /** Distance from the right edge on wide screens (from useBankPair). */
  offset?: number;
  /** Combined exams: the chapter whose bank this is. */
  title?: string;
  entries: BankEntry[];
  /** "ข้อ 5", or null when browsing the bank without a blank chosen. */
  questionLabel: string | null;
  selectedCode: string | null;
  onPick: (code: string) => void;
  onClose: () => void;
  /** The student's own strike-out of an entry (and undoing it). */
  onToggleStrike?: (code: string) => void;
  /** Rubs out the open blank's answer; absent when it has none. */
  onClear?: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Fit: pick the column count from the sheet's width, then the largest text size at which the table fits its height.
  const boxRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ cols: 2, font: 15 });
  useLayoutEffect(() => {
    const box = boxRef.current;
    const table = tableRef.current;
    if (!box || !table) return;
    const refit = () => {
      if (!isWide()) {
        setFit({ cols: box.clientWidth >= 560 ? 3 : box.clientWidth >= 380 ? 2 : 1, font: 15 });
        return;
      }
      const cols = box.clientWidth >= 500 ? 3 : 2;
      table.style.setProperty("--cols", String(cols));
      let lo = FONT_MIN;
      let hi = FONT_MAX;
      // Binary search on half-pixels; the table is measured directly, before React re-renders.
      const room = box.clientHeight - 16; // the box's padding
      while (hi - lo > 0.25) {
        const mid = (lo + hi) / 2;
        table.style.fontSize = `${mid}px`;
        if (table.offsetHeight <= room) lo = mid;
        else hi = mid;
      }
      table.style.fontSize = `${lo}px`;
      setFit((f) => (f.cols === cols && f.font === lo ? f : { cols, font: lo }));
    };
    refit();
    // Thai glyphs load on first use, after the first fit, and change every row's height: fit again.
    document.fonts?.ready.then(refit).catch(() => undefined);
    document.fonts?.addEventListener("loadingdone", refit);
    const ro = new ResizeObserver(() => requestAnimationFrame(refit));
    ro.observe(box);
    return () => {
      ro.disconnect();
      document.fonts?.removeEventListener("loadingdone", refit);
    };
  }, [entries]);

  return (
    <aside
      className={`bank-panel-in fixed inset-x-0 bottom-0 z-50 flex max-h-[52vh] flex-col border-t-2 border-blue-700 bg-[#fdfcf8] font-paper text-black shadow-[0_-12px_40px_rgba(0,0,0,0.45)] md:inset-x-auto md:bottom-0 md:right-0 md:top-16 md:max-h-none md:border-l md:border-t-0 md:border-black/20 md:shadow-[-14px_0_40px_rgba(0,0,0,0.5)] ${offset ? "md:border-r" : ""} ${PANEL_W}`}
      style={offset ? { right: offset } : undefined}
      // Taps inside must not take focus from the blank (that would close or move it).
      onMouseDown={(e) => e.preventDefault()}
    >
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-black/25 px-3 py-1.5">
        <p className="min-w-0 truncate text-[15px] leading-tight">
          <b>คลังตัวเลือก{title ? ` (${title})` : ""}</b>
          <span className="text-black/60">
            {questionLabel ? (
              <>
                {" "}— กำลังตอบ <b className="text-blue-800">{questionLabel}</b> แตะตัวเลือกเพื่อเติม · แตะ <s>ขีด</s> เพื่อขีดฆ่าเอง
              </>
            ) : (
              " — แตะช่องว่างในข้อสอบก่อน แล้วเลือกจากแผ่นนี้ · แตะ ขีด เพื่อขีดฆ่าเอง"
            )}
          </span>
        </p>
        {onClear && (
          <button
            type="button"
            onClick={onClear}
            className="flex h-7 shrink-0 items-center gap-1 rounded-full border border-red-700/40 px-2 text-sm text-red-700 hover:bg-red-50"
          >
            <span className="material-symbols-outlined text-lg">ink_eraser</span>
            ลบคำตอบ{questionLabel ? ` ${questionLabel}` : ""}
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label="ปิดคลังตัวเลือก"
          className="flex h-7 shrink-0 items-center gap-1 rounded-full px-2 text-sm text-black/60 hover:bg-black/5 hover:text-black"
        >
          ปิด
          <span className="material-symbols-outlined text-lg">close</span>
        </button>
      </div>

      {/* The table as printed on the paper: code | answer pairs across, every entry on screen at once. */}
      <div ref={boxRef} className="min-h-0 flex-1 overflow-y-auto p-2">
        <div
          ref={tableRef}
          className="border-l border-t border-black leading-snug"
          style={{ fontSize: fit.font, ["--cols" as string]: fit.cols }}
        >
          <div className="grid font-bold" style={{ gridTemplateColumns: "repeat(var(--cols), 3.7em 1fr)" }}>
            {Array.from({ length: fit.cols }, (_, c) => (
              <div key={c} className="contents">
                <div className="border-b border-r border-black px-1 py-0.5 text-center">รหัส</div>
                <div className="border-b border-r border-black px-1 py-0.5 text-center">คำตอบ</div>
              </div>
            ))}
          </div>
          <div className="grid" style={{ gridTemplateColumns: "repeat(var(--cols), 1fr)" }}>
            {entries.map((e) => {
              const selected = e.code === selectedCode;
              return (
                <div
                  key={e.code}
                  className={`flex border-b border-r border-black transition-colors ${
                    selected ? "bg-blue-700 text-white" : e.used ? "text-black/35" : ""
                  }`}
                >
                  <button
                    type="button"
                    disabled={!questionLabel}
                    onClick={() => {
                      onPick(e.code);
                      if (!isWide()) onClose();
                    }}
                    className={`grid min-w-0 flex-1 grid-cols-[3.7em_1fr] text-left disabled:cursor-default ${selected ? "" : "enabled:hover:bg-blue-50"}`}
                  >
                    <b className={`flex items-center justify-center border-r border-black px-0.5 py-0.5 text-[0.92em] ${selected ? "text-white" : "text-blue-900"}`}>
                      [{e.code}]
                    </b>
                    <span className={`px-1.5 py-0.5 ${e.used && !selected ? "line-through decoration-red-700/70 decoration-2" : ""}`}>{e.label}</span>
                  </button>
                  {onToggleStrike && (
                    <button
                      type="button"
                      onClick={() => onToggleStrike(e.code)}
                      title={e.used ? "ยกเลิกการขีดฆ่า" : "ขีดฆ่าตัวเลือกนี้"}
                      aria-label={e.used ? `ยกเลิกการขีดฆ่า ${e.code}` : `ขีดฆ่า ${e.code}`}
                      className={`flex w-[2.2em] shrink-0 items-center justify-center border-l border-black/30 text-[0.8em] ${
                        selected ? "text-white/80 hover:bg-white/10" : e.used ? "bg-red-50 text-red-700" : "text-black/45 hover:bg-red-50 hover:text-red-700"
                      }`}
                    >
                      {e.used ? <span className="material-symbols-outlined text-[1.25em]">undo</span> : <s>ขีด</s>}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </aside>
  );
}
