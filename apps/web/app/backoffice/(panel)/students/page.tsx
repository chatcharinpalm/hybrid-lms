"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { RoomSelect } from "@/components/backoffice/RoomSelect";

interface RosterStudent {
  id: string;
  seatNumber: number;
  studentCode: string | null;
  fullName: string;
  accessCode: string | null;
}
interface Roster {
  sections: Array<{ name: string; students: RosterStudent[] }>;
}

type PrintMode = "sheet" | "slips" | null;

/**
 * Class lists, ก–ฮ, one room at a time, with each student's exam access code.
 *
 * On exam day: print the sign-in sheet (no codes on it) and the code slips;
 * hand a student their slip only after they sign, so nobody absent can sign
 * in. "สุ่มรหัสใหม่ทั้งห้อง" before an exam voids every slip from last time.
 */
export default function StudentsPage() {
  const [roster, setRoster] = useState<Roster | null>(null);
  const [section, setSection] = useState<string | null>(null);
  const [showCodes, setShowCodes] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [printMode, setPrintMode] = useState<PrintMode>(null);
  const [search, setSearch] = useState("");
  // Renaming the room in view (e.g. adding the intake year).
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameError, setRenameError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await apiFetch<Roster>("/api/students/roster");
    setRoster(r);
    setSection((s) => s ?? r.sections[0]?.name ?? null);
  }, []);
  useEffect(() => {
    load().catch((e) => setNotice(e instanceof Error ? e.message : "โหลดรายชื่อไม่สำเร็จ"));
  }, [load]);

  // Print once the chosen layout is on the page, then put the screen back.
  useEffect(() => {
    if (!printMode) return;
    const done = () => setPrintMode(null);
    window.addEventListener("afterprint", done, { once: true });
    const t = setTimeout(() => window.print(), 50);
    return () => {
      clearTimeout(t);
      window.removeEventListener("afterprint", done);
    };
  }, [printMode]);

  const current = roster?.sections.find((s) => s.name === section) ?? null;
  const q = search.trim().toLowerCase();
  const rows = (current?.students ?? []).filter(
    (s) => !q || s.fullName.toLowerCase().includes(q) || (s.studentCode ?? "").includes(q)
  );

  const flash = (text: string) => {
    setNotice(text);
    setTimeout(() => setNotice(null), 4000);
  };

  const regenerateOne = async (s: RosterStudent) => {
    setBusy(true);
    try {
      const r = await apiFetch<{ accessCode: string }>(`/api/students/${s.id}/access-code`, { method: "POST" });
      flash(`${s.fullName}: รหัสใหม่ ${r.accessCode} (รหัสเดิมใช้ไม่ได้แล้ว)`);
      await load();
    } finally {
      setBusy(false);
    }
  };

  const regenerateAll = async () => {
    if (!current) return;
    setBusy(true);
    try {
      const r = await apiFetch<{ count: number }>("/api/students/access-codes", {
        method: "POST",
        body: JSON.stringify({ section: current.name }),
      });
      setConfirmAll(false);
      flash(`ห้อง ${current.name}: สุ่มรหัสใหม่ ${r.count} คนแล้ว — พิมพ์สลิปใหม่ก่อนแจก`);
      await load();
    } finally {
      setBusy(false);
    }
  };

  const rename = async () => {
    if (!current || renaming === null) return;
    const to = renaming.trim().replace(/\s+/g, " ");
    if (!to || to === current.name) return setRenaming(null);
    setBusy(true);
    setRenameError(null);
    try {
      const r = await apiFetch<{ students: number; exams: number; name: string }>("/api/students/sections/rename", {
        method: "POST",
        body: JSON.stringify({ from: current.name, to }),
      });
      setRenaming(null);
      setSection(r.name);
      flash(`เปลี่ยนชื่อห้อง ${current.name} → ${r.name} แล้ว (นักศึกษา ${r.students} คน · ชุดข้อสอบ ${r.exams} ชุด)`);
      await load();
    } catch (e) {
      setRenameError(e instanceof Error ? e.message : "เปลี่ยนชื่อไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  };

  const btn =
    "flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-40";

  return (
    <div className="space-y-5">
      <div className="print:hidden space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-outline-variant/30 pb-4">
          <div>
            <h1 className="text-xl font-bold text-on-surface">รายชื่อนักศึกษา & รหัสเข้าสอบ</h1>
            <p className="mt-0.5 text-xs text-on-surface-variant">
              เรียงตาม ก–ฮ · นักศึกษาเข้าระบบด้วยรหัสนักศึกษา + รหัสเข้าสอบ · แจกสลิปรหัสหลังเซ็นชื่อแล้วเท่านั้น
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!current}
              onClick={() => setPrintMode("sheet")}
              className={`${btn} border-primary/40 bg-primary/10 text-primary hover:bg-primary/20`}
            >
              <span className="material-symbols-outlined text-sm">draw</span>
              พิมพ์ใบเซ็นชื่อ
            </button>
            <button
              type="button"
              disabled={!current}
              onClick={() => setPrintMode("slips")}
              className={`${btn} border-secondary/40 bg-secondary/10 text-secondary hover:bg-secondary/20`}
            >
              <span className="material-symbols-outlined text-sm">content_cut</span>
              พิมพ์สลิปรหัส (ตัดแจก)
            </button>
            <button
              type="button"
              disabled={!current || busy}
              onClick={() => (confirmAll ? regenerateAll() : setConfirmAll(true))}
              onBlur={() => setConfirmAll(false)}
              className={`${btn} ${
                confirmAll ? "border-error bg-error text-white" : "border-error/40 bg-error/10 text-error hover:bg-error/20"
              }`}
            >
              <span className="material-symbols-outlined text-sm">lock_reset</span>
              {confirmAll ? `ยืนยันสุ่มใหม่ทั้งห้อง ${current?.name}?` : "สุ่มรหัสใหม่ทั้งห้อง"}
            </button>
          </div>
        </div>

        {renameError && (
          <p className="rounded-xl border border-error/40 bg-error/10 p-3 text-xs text-error">{renameError}</p>
        )}
        {renaming !== null && (
          <p className="text-xs text-on-surface-variant">
            ตัวอย่าง: <b className="text-on-surface">{current?.name} 69</b> · คำแรก (สาขา) ต้องเหมือนเดิม · เปลี่ยนให้ทั้งนักศึกษาในห้องและชุดข้อสอบที่กำหนดห้องนี้ไว้
          </p>
        )}
        {notice && (
          <div className="flex items-center gap-2 rounded-xl border border-primary/40 bg-primary/10 p-3 text-xs text-on-surface">
            <span className="material-symbols-outlined text-sm text-primary">info</span>
            {notice}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {roster && section && (
            <RoomSelect
              rooms={roster.sections.map((s) => s.name)}
              value={section}
              onChange={(r) => {
                setSection(r);
                setRenaming(null);
                setRenameError(null);
              }}
              counts={(r) => roster.sections.find((s) => s.name === r)?.students.length ?? 0}
              allowAll={false}
            />
          )}
          {current &&
            (renaming === null ? (
              <button
                type="button"
                onClick={() => setRenaming(current.name)}
                title="เช่น เติมปีการศึกษาท้ายชื่อ เพื่อแยกรุ่นแต่ละปี"
                className={`${btn} border-outline-variant/40 bg-surface-container text-on-surface hover:border-primary hover:text-primary`}
              >
                <span className="material-symbols-outlined text-sm">edit</span>
                แก้ไขชื่อห้อง
              </button>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  rename();
                }}
                className="flex items-center gap-1.5"
              >
                <input
                  autoFocus
                  value={renaming}
                  onChange={(e) => setRenaming(e.target.value)}
                  onKeyDown={(e) => e.key === "Escape" && setRenaming(null)}
                  aria-label="ชื่อห้องใหม่"
                  className="w-56 rounded-xl border border-primary bg-surface-container-lowest px-3 py-2 text-sm font-semibold text-on-surface focus:outline-none"
                />
                <button type="submit" disabled={busy} className={`${btn} border-primary bg-primary text-on-primary`}>
                  <span className="material-symbols-outlined text-sm">check</span>
                  บันทึก
                </button>
                <button type="button" onClick={() => setRenaming(null)} className={`${btn} border-outline-variant/40 text-on-surface-variant`}>
                  ยกเลิก
                </button>
              </form>
            ))}
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ค้นหาชื่อหรือรหัส..."
            className="min-w-[200px] flex-1 rounded-xl border border-outline-variant/30 bg-surface-container-lowest px-3 py-2 text-xs text-on-surface focus:border-primary focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setShowCodes(!showCodes)}
            className={`${btn} border-outline-variant/40 bg-surface-container text-on-surface`}
          >
            <span className="material-symbols-outlined text-sm">{showCodes ? "visibility_off" : "visibility"}</span>
            {showCodes ? "ซ่อนรหัส" : "แสดงรหัส"}
          </button>
        </div>

        <div className="overflow-hidden rounded-xl border border-outline-variant/30 bg-surface-container">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-outline-variant/30 bg-surface-container-highest/60 text-[11px] text-outline">
              <tr>
                <th className="w-16 px-4 py-2.5 text-center">เลขที่</th>
                <th className="px-3 py-2.5">รหัสนักศึกษา</th>
                <th className="px-3 py-2.5">ชื่อ - สกุล</th>
                <th className="px-3 py-2.5">รหัสเข้าสอบ</th>
                <th className="px-3 py-2.5 text-right">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline-variant/20">
              {rows.map((s) => (
                <tr key={s.id} className="hover:bg-surface-container-high/50">
                  <td className="px-4 py-2 text-center font-mono text-outline">{s.seatNumber}</td>
                  <td className="px-3 py-2 font-mono text-xs text-on-surface-variant">{s.studentCode}</td>
                  <td className="px-3 py-2 font-medium text-on-surface">{s.fullName}</td>
                  <td className="px-3 py-2 font-mono text-base font-bold tracking-[0.2em] text-secondary">
                    {showCodes ? s.accessCode : "••••••"}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => regenerateOne(s)}
                      title="ใช้เมื่อนักศึกษาทำสลิปหาย หรือรหัสรั่ว"
                      className="rounded-lg border border-outline-variant/40 px-2.5 py-1 text-[11px] text-on-surface-variant hover:border-error hover:text-error disabled:opacity-40"
                    >
                      สุ่มรหัสใหม่
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Print layouts (only one is on the page at a time). */}
      {current && printMode && (
        <div id="print-area" className="hidden print:block">
          {printMode === "sheet" ? <SignInSheet section={current.name} students={current.students} /> : <CodeSlips section={current.name} students={current.students} />}
        </div>
      )}
    </div>
  );
}

/** Students per printed page of the sign-in sheet. */
const SHEET_ROWS = 25;

function SignInSheet({ section, students }: { section: string; students: RosterStudent[] }) {
  const pages = Array.from({ length: Math.ceil(students.length / SHEET_ROWS) }, (_, i) => students.slice(i * SHEET_ROWS, (i + 1) * SHEET_ROWS));
  return (
    <div className="font-paper text-[14pt] leading-snug text-black">
      {pages.map((rows, p) => (
        <section key={p} className={p > 0 ? "break-before-page" : undefined}>
          <header className="mb-3 flex items-end justify-between border-b-2 border-black pb-2">
            <div>
              <div className="text-[20pt] font-bold">ใบเซ็นชื่อเข้าสอบ</div>
              <div className="text-[13pt]">
                รายวิชา ....................................................... แบบทดสอบ ...................................................
              </div>
            </div>
            <div className="text-right text-[13pt]">
              <div>ห้อง {section}</div>
              <div>
                วันที่ ..................... · หน้า {p + 1}/{pages.length}
              </div>
              <div className="text-[11pt] text-black/70">ทั้งหมด {students.length} คน</div>
            </div>
          </header>
          <table className="w-full border-collapse text-[13pt]">
            <thead>
              <tr className="bg-black/10">
                {["ที่", "รหัสนักศึกษา", "ชื่อ - สกุล", "ลายเซ็น"].map((h) => (
                  <th key={h} className="border border-black/70 px-2 py-1.5 text-left font-bold first:text-center">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id} className="h-[8mm] break-inside-avoid">
                  <td className="w-[14mm] border border-black/70 px-2 py-0 text-center font-bold leading-none">{s.seatNumber}</td>
                  <td className="w-[44mm] border border-black/70 px-2 py-0 font-mono text-[12pt] leading-none">{s.studentCode}</td>
                  <td className="border border-black/70 px-2 py-0 leading-none">{s.fullName}</td>
                  <td className="w-[50mm] border border-black/70 px-2 py-0" />
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </div>
  );
}

function CodeSlips({ section, students }: { section: string; students: RosterStudent[] }) {
  const loginUrl = typeof window !== "undefined" ? `${window.location.origin}/login` : "/login";
  return (
    <div className="grid grid-cols-3 font-paper text-black">
      {students.map((s) => (
        <div key={s.id} className="break-inside-avoid border border-dashed border-black/60 px-3 py-2 text-[12pt] leading-snug">
          <div className="flex justify-between text-[10pt]">
            <span>ห้อง {section}</span>
            <span>เลขที่ {s.seatNumber}</span>
          </div>
          <div className="truncate font-bold">{s.fullName}</div>
          <div className="text-[11pt]">รหัสนักศึกษา {s.studentCode}</div>
          <div className="my-1 rounded border-2 border-black py-0.5 text-center font-mono text-[20pt] font-bold tracking-[0.25em]">
            {s.accessCode}
          </div>
          <div className="text-[9pt]">เข้าสอบที่ {loginUrl}</div>
        </div>
      ))}
    </div>
  );
}
