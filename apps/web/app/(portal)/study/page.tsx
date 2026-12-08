"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { apiFetch } from "@/lib/api";
import { courseCover } from "@/components/exam/courseCover";
import { outlineUnits, useStudyProgress, type OutlineChapter } from "@/lib/study/outline";

interface Course {
  id: string;
  code: string;
  title: string;
  description: string | null;
}

type ChapterRow = OutlineChapter;

/** ทบทวนบทเรียน: a catalogue of subjects. Open one to choose its chapter and the part you want. */
export default function StudyCataloguePage() {
  const [courses, setCourses] = useState<Course[]>([]);
  const [chapters, setChapters] = useState<Record<string, ChapterRow[]>>({});
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const { done } = useStudyProgress();

  useEffect(() => {
    apiFetch<Course[]>("/api/courses")
      .then(async (list) => {
        setCourses(list);
        const entries = await Promise.all(
          list.map(async (c) => [c.id, await apiFetch<ChapterRow[]>(`/api/study/courses/${c.id}/chapters`)] as const)
        );
        setChapters(Object.fromEntries(entries));
      })
      .catch(() => setError("โหลดรายการวิชาไม่สำเร็จ ลองรีเฟรชหน้านี้อีกครั้ง"));
  }, []);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? courses.filter((c) => c.title.toLowerCase().includes(q) || c.code.toLowerCase().includes(q)) : courses;
  }, [courses, query]);

  return (
    <div className="overflow-hidden rounded-2xl bg-[#120a08]/90 text-[#fbf4e6] shadow-xl ring-1 ring-white/10">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 bg-[#1c1210] px-6 py-6 md:px-8">
        <div>
          <h1 className="text-2xl font-bold text-[#fffaf0]">ทบทวนบทเรียน</h1>
          <p className="mt-1 text-sm text-[#cbbfae]">เลือกรายวิชา แล้วเรียนต่อจากหน่วยที่ค้างไว้ได้เลย</p>
        </div>
        <label className="relative w-full max-w-xs">
          <span className="material-symbols-outlined pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-lg text-[#a99c8a]">search</span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ค้นหารายวิชา"
            aria-label="ค้นหารายวิชา"
            className="w-full rounded-lg border border-white/20 bg-[#1c1210] py-2 pl-9 pr-3 text-sm text-[#fbf4e6] placeholder:text-[#a99c8a] focus:border-[#e8562a] focus:outline-none focus:ring-2 focus:ring-[#e8562a]/20"
          />
        </label>
      </div>

      <div className="space-y-4 p-6 md:p-8">
        {error && <p className="text-sm text-red-300">{error}</p>}
        {courses.length > 0 && shown.length === 0 && <p className="text-sm text-[#cbbfae]">ไม่พบรายวิชาที่ค้นหา</p>}

        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((course) => {
            const index = courses.findIndex((c) => c.id === course.id);
            const cover = courseCover(index, course.title);
            const list = chapters[course.id];
            const units = (list ?? []).flatMap(outlineUnits);
            const finished = units.filter((u) => done(u.key)).length;
            const percent = units.length ? Math.round((finished / units.length) * 100) : 0;
            return (
              <Link
                key={course.id}
                href={`/study/course/${course.id}`}
                className="group flex flex-col overflow-hidden rounded-xl border border-white/10 bg-[#1c1210] shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg"
              >
                <div
                  className="relative flex h-36 items-center justify-center overflow-hidden"
                  style={{ background: `linear-gradient(135deg, ${cover.from}, ${cover.to})` }}
                >
                  <span aria-hidden className="pointer-events-none absolute -right-8 -top-8 h-32 w-32 rounded-full opacity-40 blur-2xl" style={{ background: cover.glow }} />
                  <span className="material-symbols-outlined relative text-[64px] text-white/95">{cover.icon}</span>
                  <span className="absolute left-3 top-3 rounded-full bg-black/25 px-2.5 py-0.5 text-xs text-white">{course.code}</span>
                </div>
                <div className="flex flex-1 flex-col gap-2 p-4">
                  <h2 className="text-[15px] font-bold leading-snug text-[#fffaf0] group-hover:text-[#ffa387]">{course.title}</h2>
                  <p className="line-clamp-2 text-xs leading-5 text-[#cbbfae]">{course.description ?? ""}</p>
                  <div className="mt-auto space-y-1.5 border-t border-white/5 pt-3 text-xs text-[#cbbfae]">
                    <div className="flex justify-between">
                      <span>{list ? `${list.length} บท · ${units.length} หน่วย` : "กำลังโหลด..."}</span>
                      {list && <span className="font-semibold text-emerald-400">{percent}%</span>}
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-white/15">
                      <div className="h-full rounded-full bg-emerald-500" style={{ width: `${percent}%` }} />
                    </div>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      </div>
    </div>
  );
}