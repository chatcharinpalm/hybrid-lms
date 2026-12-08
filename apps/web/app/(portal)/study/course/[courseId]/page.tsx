"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { courseCover } from "@/components/exam/courseCover";
import { CourseOutline } from "@/components/study/CourseOutline";
import { outlineUnits, unitHref, useStudyProgress, type OutlineChapter } from "@/lib/study/outline";

interface Course {
  id: string;
  code: string;
  title: string;
  description: string | null;
}

interface Instructor {
  teacher?: { fullName?: string | null } | null;
}

/** A subject's home page, MOOC style: the course banner, your progress, and the outline of every chapter. */
export default function StudyCoursePage({ params }: { params: { courseId: string } }) {
  const [course, setCourse] = useState<Course | null>(null);
  const [index, setIndex] = useState(0);
  const [chapters, setChapters] = useState<OutlineChapter[] | null>(null);
  const [teacher, setTeacher] = useState<string | null>(null);
  const [tab, setTab] = useState<"outline" | "about">("outline");
  const [error, setError] = useState<string | null>(null);
  const { progress, done } = useStudyProgress();

  useEffect(() => {
    Promise.all([apiFetch<Course[]>("/api/courses"), apiFetch<OutlineChapter[]>(`/api/study/courses/${params.courseId}/chapters`)])
      .then(([courses, list]) => {
        const i = courses.findIndex((c) => c.id === params.courseId);
        if (i < 0) throw new Error("not found");
        setCourse(courses[i]);
        setIndex(i);
        setChapters(list);
        apiFetch<Instructor>(`/api/courses/by-code/${encodeURIComponent(courses[i].code)}/instructor`)
          .then((r) => setTeacher(r.teacher?.fullName ?? null))
          .catch(() => undefined);
      })
      .catch(() => setError("ไม่พบวิชานี้ หรือยังไม่เปิดให้ทบทวน"));
  }, [params.courseId]);

  if (error) {
    return (
      <div className="space-y-3 rounded-xl bg-[#1c1210] p-6">
        <p className="text-sm text-red-300">{error}</p>
        <Link href="/study" className="text-sm text-[#ffa387] underline">
          กลับไปรายการวิชา
        </Link>
      </div>
    );
  }
  if (!course || !chapters) return <p className="text-sm text-white/70">กำลังโหลดวิชา...</p>;

  const cover = courseCover(index, course.title);
  const units = chapters.flatMap(outlineUnits);
  const finished = units.filter((u) => done(u.key)).length;
  const percent = units.length ? Math.round((finished / units.length) * 100) : 0;
  // "Continue": the last unit opened, else the first one not yet studied.
  const last = progress.last[course.id];
  const resume = last ? units.find((u) => u.key === last[1]) : undefined;
  const next = resume ?? units.find((u) => !done(u.key)) ?? units[0];
  const totalQuestions = chapters.reduce((n, c) => n + c._count.questions, 0);

  return (
    <div className="overflow-hidden rounded-2xl bg-[#120a08]/90 text-[#fbf4e6] shadow-xl ring-1 ring-white/10">
      {/* Course banner */}
      <div className="relative overflow-hidden px-6 py-8 text-white md:px-10 md:py-10" style={{ background: `linear-gradient(120deg, ${cover.from}, ${cover.to})` }}>
        <span aria-hidden className="pointer-events-none absolute -right-16 -top-16 h-64 w-64 rounded-full opacity-30 blur-3xl" style={{ background: cover.glow }} />
        <span aria-hidden className="material-symbols-outlined pointer-events-none absolute bottom-[-30px] right-6 text-[180px] text-white/10">
          {cover.icon}
        </span>
        <nav className="relative mb-5 flex flex-wrap items-center gap-3 text-sm text-white/80">
          <Link
            href="/study"
            className="flex items-center gap-1.5 rounded-xl border-2 border-white/50 bg-black/25 px-4 py-2 text-base font-bold text-white hover:bg-black/40"
          >
            <span className="material-symbols-outlined text-2xl">arrow_back</span>
            รายการวิชาทั้งหมด
          </Link>
          <span className="truncate">ทบทวนบทเรียน › {course.title}</span>
        </nav>
        <div className="relative grid gap-6 md:grid-cols-[1fr_auto] md:items-end">
          <div className="space-y-2">
            <p className="inline-block rounded-full bg-white/15 px-3 py-0.5 text-xs">{course.code}</p>
            <h1 className="text-2xl font-bold leading-tight md:text-3xl">{course.title}</h1>
            {teacher && (
              <p className="flex items-center gap-1.5 text-sm text-white/90">
                <span className="material-symbols-outlined text-base">person</span>
                ผู้สอน: {teacher}
              </p>
            )}
            <div className="flex flex-wrap gap-x-5 gap-y-1 pt-1 text-sm text-white/90">
              <span className="flex items-center gap-1">
                <span className="material-symbols-outlined text-base">menu_book</span>
                {chapters.length} บทเรียน
              </span>
              <span className="flex items-center gap-1">
                <span className="material-symbols-outlined text-base">view_list</span>
                {units.length} หน่วยย่อย
              </span>
              <span className="flex items-center gap-1">
                <span className="material-symbols-outlined text-base">quiz</span>
                {totalQuestions} ข้อทบทวน
              </span>
            </div>
          </div>

          {/* Progress + continue */}
          <div className="w-full rounded-xl bg-[#1c1210] p-4 text-[#fbf4e6] shadow-lg md:w-72">
            <div className="flex items-baseline justify-between text-sm">
              <span className="font-semibold">ความก้าวหน้าของคุณ</span>
              <span className="font-bold text-emerald-400">{percent}%</span>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/15">
              <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${percent}%` }} />
            </div>
            <p className="mt-1.5 text-xs text-[#cbbfae]">
              เรียนแล้ว {finished} จาก {units.length} หน่วย
            </p>
            {next ? (
              <Link
                href={unitHref(next)}
                className="mt-3 flex items-center justify-center gap-1.5 rounded-lg bg-[#e8562a] py-2.5 text-sm font-bold text-white shadow hover:bg-[#d24a22]"
              >
                <span className="material-symbols-outlined text-lg">play_circle</span>
                {finished === 0 ? "เริ่มเรียน" : percent === 100 ? "ทบทวนอีกครั้ง" : "เรียนต่อ"}
              </Link>
            ) : (
              <p className="mt-3 rounded-lg bg-white/10 py-2.5 text-center text-sm text-[#cbbfae]">ยังไม่มีบทเรียน</p>
            )}
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 border-b border-white/10 bg-[#1c1210] px-4 md:px-8">
        {(
          [
            ["outline", "เนื้อหารายวิชา"],
            ["about", "เกี่ยวกับรายวิชา"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`-mb-px border-b-[3px] px-4 py-3 text-sm font-semibold ${
              tab === key ? "border-[#e8562a] text-[#ffa387]" : "border-transparent text-[#cbbfae] hover:text-[#fbf4e6]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="p-4 md:p-8">
        {tab === "outline" ? (
          chapters.length === 0 ? (
            <p className="rounded-xl border border-dashed border-white/20 bg-[#1c1210] p-8 text-center text-sm text-[#cbbfae]">ยังไม่มีบทเรียนทบทวนในวิชานี้</p>
          ) : (
            <CourseOutline chapters={chapters} done={done} currentChapter={next?.chapterId} />
          )
        ) : (
          <div className="space-y-4 rounded-xl border border-white/10 bg-[#1c1210] p-6 text-[15px] leading-7">
            <h2 className="text-lg font-bold">คำอธิบายรายวิชา</h2>
            <p className="text-[#d9ccb7]">{course.description || "—"}</p>
            <h2 className="pt-2 text-lg font-bold">วิธีเรียน</h2>
            <ul className="list-disc space-y-1 pl-6 text-[#d9ccb7]">
              <li>แต่ละบทแบ่งเป็นหน่วยย่อย: บทเรียน แบบทดสอบทบทวน ใบงาน และข้อสอบอัตนัย</li>
              <li>เรียนตามลำดับ หรือเลือกหน่วยที่ต้องการจากสารบัญได้เลย</li>
              <li>หน่วยที่อ่านจบหรือส่งแบบทดสอบแล้วจะมีเครื่องหมายถูก ✓</li>
              <li>ความก้าวหน้าบันทึกไว้ในเครื่องนี้สำหรับบัญชีของคุณ</li>
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
