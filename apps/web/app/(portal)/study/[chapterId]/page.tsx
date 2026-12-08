"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { apiFetch } from "@/lib/api";
import { CourseOutline } from "@/components/study/CourseOutline";
import {
  ESSAY_TITLE,
  outlineUnits,
  shortTitle,
  UNIT_ICON,
  UNIT_LABEL,
  unitHref,
  unitsOf,
  useStudyProgress,
  type OutlineChapter,
  type Unit,
} from "@/lib/study/outline";

type Block = { type: "text"; text: string } | { type: "image"; url: string; alt?: string };

interface Section {
  id: string;
  order: number;
  title: string;
  blocks: Block[];
}

interface Choice {
  label: string;
  text: string;
}

interface Question {
  id: string;
  order: number;
  text: string;
  choices: Choice[];
}

interface Worksheet {
  id: string;
  order: number;
  title: string;
  blocks: Block[];
}

interface Chapter {
  id: string;
  courseId: string;
  number: number;
  title: string;
  sections: Section[];
  questions: Question[];
  worksheets: Worksheet[];
}

interface CheckResult {
  correct: boolean;
  answerIndex: number;
  explanation: string | null;
}

const QUESTIONS_PER_PAGE = 5;
const ESSAYS_PER_PAGE = 3;

/** How much room a block takes on a page: pictures and long paragraphs take two slots, short lines one. */
function blockWeight(b: Block) {
  if (b.type === "image") return 2;
  return cleanDisplay(b.text).length > 250 ? 2 : 1;
}

/** Every page holds the same amount of material (9 slots), so pages look alike. */
const SLOTS_PER_PAGE = 9;

function chunkBlocks(all: Block[]): Block[][] {
  // Lines that are only dots show nothing, so they are dropped here instead of leaving an empty page.
  const blocks = all.filter((b) => !(b.type === "text" && cleanDisplay(b.text).replace(/[.…\s]/g, "") === ""));
  // A numbered item ("10.1 …") and everything under it up to the next item stay together,
  // so a question and its answer box are never split across two pages.
  const units: Block[][] = [];
  for (const b of blocks) {
    const startsItem = b.type === "text" && SUBHEAD.test(cleanDisplay(b.text));
    if (startsItem || units.length === 0) units.push([b]);
    else units[units.length - 1].push(b);
  }

  const pages: Block[][] = [];
  let current: Block[] = [];
  let used = 0;
  for (const unit of units) {
    const w = unit.reduce((sum, b) => sum + blockWeight(b), 0);
    if (current.length && used + w > SLOTS_PER_PAGE) {
      pages.push(current);
      current = [];
      used = 0;
    }
    current.push(...unit);
    used += w;
  }
  if (current.length) pages.push(current);
  return pages;
}
function chunkList<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Dotted leaders (".....") in the Word file are blanks the student fills in; the dots themselves are not shown. */
const LEADER = /(\.{5,}|…{3,})/;
/** A small answer box that grows with what is typed, so it stays neat inside the sentence. */
function Blank() {
  const [value, setValue] = useState("");
  return (
    <input
      aria-label="ช่องเติมคำ"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      style={{ width: `${Math.max(6, value.length + 2)}ch` }}
      className="mx-1 inline-block max-w-full rounded border-0 border-b-2 border-dotted border-white/40 bg-black/30 px-2 py-0.5 align-baseline text-[15px] text-[#ffe6a8] focus:border-[#e8562a] focus:outline-none"
    />
  );
}

/** Removes invisible and private-use characters left over from Word, and collapses spacing. */
function cleanDisplay(s: string) {
  return s.replace(/[​-‍­﻿-]/g, "").replace(/\s+/g, " ").trim();
}

/** "1.1 การนำสัญญาณ…" lines in the lesson are sub-headings, not body text. */
const SUBHEAD = /^\d+\.\d+\s/;

/** Short labels such as "ข้อเสีย ……" are kept side by side in rows, so the label and its box stay together. */
function isShortLine(text: string) {
  const t = cleanDisplay(text);
  return t.length > 0 && t.length <= 60 && !SUBHEAD.test(t);
}

/** Text with dotted leaders: each leader becomes a small answer box where the dots were. */
function lineBody(text: string) {
  return text.split(LEADER).map((part, i) => (LEADER.test(part) ? <Blank key={i} /> : <span key={i}>{part.trimEnd()}</span>));
}

const TEXTAREA =
  "w-full resize-y rounded-lg border border-white/20 bg-[#1c1210] p-3 text-[15px] leading-7 text-[#fbf4e6] placeholder:text-[#a99c8a] focus:border-[#e8562a] focus:outline-none focus:ring-2 focus:ring-[#e8562a]/20";

/** One paragraph (or a sub-heading, or a short label row) from the lesson or worksheet. */
function FillLine({ text: raw, fill = false }: { text: string; fill?: boolean }) {
  const text = cleanDisplay(raw);
  // A line that is only dots is an empty leader line: nothing to show.
  if (text && text.replace(/[.…\s]/g, "") === "") return null;
  const isSub = SUBHEAD.test(text) && text.length < 140;
  // On worksheets every numbered item (10.1, 10.2, ...) gets its own answer box underneath.
  if (isSub && fill && !LEADER.test(text)) {
    return (
      <div className="space-y-2">
        <h3 className="text-[16px] font-bold leading-7 text-[#fffaf0]">{text}</h3>
        <textarea aria-label="คำตอบ" rows={2} placeholder="พิมพ์คำตอบ" className={TEXTAREA} />
      </div>
    );
  }
  if (isSub) {
    return <h3 className="pt-3 text-[17px] font-bold text-[#ffe6a8]">{lineBody(text)}</h3>;
  }
  if (!LEADER.test(text)) {
    return <p className="text-[15.5px] leading-8 text-[#eadfcd]">{text}</p>;
  }
  return <p className="text-[15.5px] leading-8 text-[#eadfcd]">{lineBody(text)}</p>;
}

/** One short label line, kept on a row with its neighbours. */
function LabelItem({ text }: { text: string }) {
  return <span className="inline-flex items-baseline gap-1 whitespace-nowrap text-[15px] text-[#eadfcd]">{lineBody(cleanDisplay(text))}</span>;
}

/** The lesson text as a document: comfortable line length. */
function Blocks({ blocks, fill = false }: { blocks: Block[]; fill?: boolean }) {
  const nodes: ReactNode[] = [];
  let row: Block[] = [];
  const flush = (key: number) => {
    if (!row.length) return;
    nodes.push(
      <div key={`row-${key}`} className="flex flex-wrap items-baseline gap-x-8 gap-y-2 py-1">
        {row.map((b, k) => (b.type === "text" ? <LabelItem key={k} text={b.text} /> : null))}
      </div>
    );
    row = [];
  };
  blocks.forEach((b, i) => {
    if (b.type === "text" && isShortLine(b.text) && LEADER.test(b.text)) {
      row.push(b);
      return;
    }
    flush(i);
    if (b.type === "image") {
      nodes.push(
        <figure key={i} className="my-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={b.url} alt={b.alt ?? ""} loading="lazy" className="mx-auto max-h-[480px] max-w-full rounded-lg border border-white/10 shadow-sm" />
          {b.alt && <figcaption className="mt-2 text-center text-xs text-[#cbbfae]">{b.alt}</figcaption>}
        </figure>
      );
    } else {
      nodes.push(<FillLine key={i} text={b.text} fill={fill} />);
    }
  });
  flush(blocks.length);
  return <div className={fill ? "space-y-6" : "space-y-1.5"}>{nodes}</div>;
}

/** One practice question. Choosing only marks the answer; right/wrong and the key show after the whole set is submitted. */
function PracticeQuestion({
  question,
  picked,
  result,
  locked,
  onPick,
}: {
  question: Question;
  picked: number | undefined;
  result: CheckResult | undefined;
  locked: boolean;
  onPick: (index: number) => void;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-[#1c1210] p-5">
      <p className="text-[15.5px] font-semibold leading-7 text-[#fffaf0]">
        <span className="mr-2 inline-grid h-7 min-w-7 place-items-center rounded-md bg-white/10 px-1.5 text-sm text-[#d9ccb7]">{question.order}</span>
        {question.text}
      </p>
      <div className="mt-3 space-y-2">
        {question.choices.map((c, i) => {
          const isKey = result !== undefined && i === result.answerIndex;
          const isWrongPick = result !== undefined && picked === i && !result.correct;
          const isPicked = picked === i && result === undefined;
          const tone = isKey
            ? "border-emerald-500 bg-emerald-500/15"
            : isWrongPick
              ? "border-red-400 bg-red-500/15"
              : isPicked
                ? "border-[#e8562a] bg-[#e8562a]/15"
                : "border-white/10 hover:border-white/20 hover:bg-white/[0.06]";
          return (
            <button
              key={i}
              type="button"
              disabled={locked}
              onClick={() => onPick(i)}
              aria-pressed={picked === i}
              className={`flex w-full items-start gap-3 rounded-lg border-2 px-3 py-2.5 text-left text-[15px] text-[#eadfcd] disabled:cursor-default ${tone}`}
            >
              <span
                className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border text-xs font-bold ${
                  picked === i ? "border-[#e8562a] bg-[#e8562a] text-white" : "border-white/20 text-[#cbbfae]"
                }`}
              >
                {c.label}
              </span>
              <span className="pt-px">{c.text}</span>
              {isKey && <span className="material-symbols-outlined ml-auto text-emerald-400">check_circle</span>}
              {isWrongPick && <span className="material-symbols-outlined ml-auto text-red-400">cancel</span>}
            </button>
          );
        })}
      </div>
      {result && result.explanation && (
        <p className="mt-3 whitespace-pre-wrap rounded-lg bg-[#120a08]/90 p-3 text-[14px] leading-7 text-[#d9ccb7]">
          <span className="font-semibold text-[#fbf4e6]">คำอธิบาย: </span>
          {result.explanation}
        </p>
      )}
    </div>
  );
}

/** Essay questions on one page: the question and a box to type the answer. */
function EssayQuestions({ questions, offset }: { questions: Block[]; offset: number }) {
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  return (
    <div className="space-y-6">
      {questions.map((q, i) => {
        const n = offset + i;
        return (
          <div key={n} className="space-y-2">
            <p className="text-[15.5px] font-semibold leading-7 text-[#fffaf0]">
              ข้อ {n + 1}. {q.type === "text" ? q.text : ""}
            </p>
            <textarea
              aria-label={`คำตอบข้อ ${n + 1}`}
              value={drafts[n] ?? ""}
              onChange={(e) => setDrafts((d) => ({ ...d, [n]: e.target.value }))}
              rows={4}
              placeholder="พิมพ์คำตอบ"
              className={TEXTAREA}
            />
          </div>
        );
      })}
    </div>
  );
}

/**
 * One chapter, studied MOOC style: the course outline on the side, one unit (a lesson section,
 * the quiz, a worksheet, the essays) at a time, and "next / previous" that runs through the whole course.
 */
export default function StudyChapterPage({ params, searchParams }: { params: { chapterId: string }; searchParams: { u?: string } }) {
  const router = useRouter();
  const [chapter, setChapter] = useState<Chapter | null>(null);
  const [outline, setOutline] = useState<OutlineChapter[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Quiz: picks are only marked until the student submits; results (right/wrong + key) come after that.
  const [picks, setPicks] = useState<Record<string, number>>({});
  const [results, setResults] = useState<Record<string, CheckResult> | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [pageIndex, setPageIndex] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const topRef = useRef<HTMLDivElement>(null);
  const { done, markDone, setLast } = useStudyProgress();

  useEffect(() => {
    setChapter(null);
    setPicks({});
    setResults(null);
    apiFetch<Chapter>(`/api/study/chapters/${params.chapterId}`)
      .then((ch) => {
        setChapter(ch);
        return apiFetch<OutlineChapter[]>(`/api/study/courses/${ch.courseId}/chapters`).then(setOutline);
      })
      .catch(() => setError("ไม่พบบทเรียนนี้ หรือยังไม่เปิดให้ทบทวน"));
  }, [params.chapterId]);

  const units: Unit[] = chapter
    ? unitsOf({ id: chapter.id, sections: chapter.sections, worksheets: chapter.worksheets, questionCount: chapter.questions.length })
    : [];
  const unit = units.find((u) => u.key === searchParams.u) ?? units[0];
  const unitKey = unit?.key;

  // A new unit starts at its first page, at the top, and becomes "continue from here" on the course page.
  useEffect(() => {
    setPageIndex(0);
    setMenuOpen(false);
    topRef.current?.scrollIntoView({ block: "start" });
    if (chapter && unitKey) setLast(chapter.courseId, chapter.id, unitKey);
  }, [unitKey, chapter, setLast]);

  // Arrow keys turn pages, except while typing an answer.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "TEXTAREA" || tag === "INPUT") return;
      if (e.key === "ArrowRight") document.getElementById("study-next")?.click();
      if (e.key === "ArrowLeft") document.getElementById("study-prev")?.click();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (error) {
    return (
      <div className="space-y-3 rounded-xl bg-[#1c1210] p-6">
        <p className="text-sm text-red-300">{error}</p>
        <Link href="/study" className="text-sm text-[#ffa387] underline">
          กลับไปรายการบทเรียน
        </Link>
      </div>
    );
  }
  if (!chapter || !unit) {
    return <p className="text-sm text-white/70">{chapter ? "บทนี้ยังไม่มีเนื้อหา" : "กำลังโหลดบทเรียน..."}</p>;
  }

  const total = chapter.questions.length;
  const answeredCount = Object.keys(picks).length;
  const score = results ? chapter.questions.filter((q) => results[q.id]?.correct).length : 0;

  async function submitQuiz() {
    if (!chapter || submitting || answeredCount < total) return;
    setSubmitting(true);
    try {
      const entries = await Promise.all(
        Object.entries(picks).map(
          async ([id, choice]) =>
            [id, await apiFetch<CheckResult>(`/api/study/questions/${id}/check`, { method: "POST", body: JSON.stringify({ choice }) })] as const
        )
      );
      setResults(Object.fromEntries(entries));
      markDone(`q:${chapter.id}`);
    } finally {
      setSubmitting(false);
    }
  }

  // ── The pages of the open unit ──
  const pages: ReactNode[] = [];
  if (unit.kind === "section") {
    const s = chapter.sections.find((x) => `s:${x.id}` === unit.key)!;
    if (s.title.startsWith("วัตถุประสงค์")) {
      // Objectives: the cover lines (course name, document title) are skipped; the rest is a checklist.
      const start = s.blocks.findIndex((b) => b.type === "text" && /^วัตถุประสงค์/.test(cleanDisplay(b.text)));
      const items = s.blocks.slice(start + 1).flatMap((b) => (b.type === "text" && cleanDisplay(b.text) ? [cleanDisplay(b.text)] : []));
      chunkList(items, 10).forEach((list, k) =>
        pages.push(
          <ul key={k} className="space-y-3">
            {list.map((t, j) => (
              <li key={j} className="flex gap-3 rounded-lg bg-[#e8562a]/10 p-3 text-[15.5px] leading-7 text-[#eadfcd]">
                <span className="material-symbols-outlined text-[#e8562a]">flag</span>
                {t}
              </li>
            ))}
          </ul>
        )
      );
    } else {
      chunkBlocks(s.blocks).forEach((blocks, k) => pages.push(<Blocks key={k} blocks={blocks} />));
    }
  }
  if (unit.kind === "quiz") {
    chunkList(chapter.questions, QUESTIONS_PER_PAGE).forEach((qs, i) =>
      pages.push(
        <div key={i} className="space-y-4">
          {qs.map((q) => (
            <PracticeQuestion
              key={q.id}
              question={q}
              picked={picks[q.id]}
              result={results?.[q.id]}
              locked={!!results}
              onPick={(index) => !results && setPicks((p) => ({ ...p, [q.id]: index }))}
            />
          ))}
        </div>
      )
    );
  }
  if (unit.kind === "worksheet" || unit.kind === "essay") {
    const w = chapter.worksheets.find((x) => unit.key.endsWith(`:${x.id}`))!;
    if (unit.kind === "worksheet") {
      chunkBlocks(w.blocks).forEach((blocks, k) => pages.push(<Blocks key={k} blocks={blocks} fill />));
    } else {
      const qs = w.blocks.filter((b): b is Block & { type: "text" } => b.type === "text");
      chunkList(qs, ESSAYS_PER_PAGE).forEach((list, i) => pages.push(<EssayQuestions key={i} questions={list} offset={i * ESSAYS_PER_PAGE} />));
    }
  }

  const current = Math.min(Math.max(pageIndex, 0), Math.max(pages.length - 1, 0));
  const lastPage = current >= pages.length - 1;

  // The whole course in order, so "next" carries on into the next chapter.
  const courseUnits = outline ? outline.flatMap(outlineUnits) : units;
  const at = courseUnits.findIndex((u) => u.key === unit.key);
  const prevUnit = at > 0 ? courseUnits[at - 1] : undefined;
  const nextUnit = at >= 0 && at < courseUnits.length - 1 ? courseUnits[at + 1] : undefined;
  const courseDone = courseUnits.filter((u) => done(u.key)).length;
  const percent = courseUnits.length ? Math.round((courseDone / courseUnits.length) * 100) : 0;
  const unitNo = units.findIndex((u) => u.key === unit.key) + 1;

  function goPage(i: number) {
    setPageIndex(i);
    topRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }

  // Reading to the end of a unit counts as studied (the quiz counts once it is submitted).
  function finishAndGo(target?: Unit) {
    if (unit.kind !== "quiz") markDone(unit.key);
    if (target) router.push(unitHref(target));
  }

  const quizBlocked = unit.kind === "quiz" && !results;
  const title = unit.kind === "section" ? unit.title.replace(/^\d{1,2}\.\s*/, "") : shortTitle(unit.title, 120);

  return (
    <div ref={topRef} className="scroll-mt-24 overflow-hidden rounded-2xl bg-[#120a08]/90 text-[#fbf4e6] shadow-xl ring-1 ring-white/10">
      {/* Top bar: where you are, and course progress */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-white/10 bg-[#1c1210] px-4 py-3 md:px-6">
        <button
          type="button"
          onClick={() => setMenuOpen((o) => !o)}
          className="flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1.5 text-sm text-[#d9ccb7] lg:hidden"
        >
          <span className="material-symbols-outlined text-lg">menu</span>
          สารบัญ
        </button>
        <Link href={`/study/course/${chapter.courseId}`} className={BACK_BUTTON}>
          <span className="material-symbols-outlined text-2xl">arrow_back</span>
          หน้ารายวิชา
        </Link>
        <nav className="flex min-w-0 flex-1 items-center gap-1.5 text-sm text-[#cbbfae]">
          <Link href="/study" className="shrink-0 hover:text-[#ffa387]">
            ทบทวนบทเรียน
          </Link>
          <span>›</span>
          <Link href={`/study/course/${chapter.courseId}`} className="shrink-0 hover:text-[#ffa387]">
            หน้ารายวิชา
          </Link>
          <span>›</span>
          <span className="truncate font-medium text-[#eadfcd]">
            บทที่ {chapter.number} {chapter.title}
          </span>
        </nav>
        <div className="flex items-center gap-2 text-xs text-[#cbbfae]">
          <span className="h-2 w-28 overflow-hidden rounded-full bg-white/15">
            <span className="block h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${percent}%` }} />
          </span>
          เรียนแล้ว {percent}%
        </div>
      </div>

      <div className="grid lg:grid-cols-[19rem_1fr]">
        {/* Outline */}
        <aside
          className={`${menuOpen ? "block" : "hidden"} border-b border-white/10 bg-black/25 p-3 lg:block lg:border-b-0 lg:border-r`}
        >
          <div className="lg:sticky lg:top-24 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto">
            <p className="px-1 pb-2 text-xs font-semibold uppercase tracking-wider text-[#cbbfae]">สารบัญรายวิชา</p>
            {outline ? (
              <CourseOutline chapters={outline} done={done} currentUnit={unit.key} currentChapter={chapter.id} compact />
            ) : (
              <p className="px-1 text-sm text-[#a99c8a]">กำลังโหลด...</p>
            )}
          </div>
        </aside>

        {/* The unit */}
        <main className="min-w-0 px-4 py-6 md:px-10 md:py-8">
          <div className="mx-auto max-w-3xl">
            <p className="flex items-center gap-1.5 text-sm font-medium text-[#ffa387]">
              <span className="material-symbols-outlined text-lg">{UNIT_ICON[unit.kind]}</span>
              บทที่ {chapter.number} · หน่วยที่ {unitNo}/{units.length} · {UNIT_LABEL[unit.kind]}
              {done(unit.key) && (
                <span className="ml-1 flex items-center gap-0.5 rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs text-emerald-300">
                  <span className="material-symbols-outlined text-sm">check</span>เรียนแล้ว
                </span>
              )}
            </p>
            <h1 className="mt-1 text-2xl font-bold leading-snug text-[#fffaf0]">{title}</h1>

            {unit.kind === "quiz" && (
              <div
                className={`mt-4 rounded-xl p-4 text-sm ${results ? "bg-emerald-500/15 text-emerald-300" : "bg-sky-500/10 text-sky-200"}`}
              >
                {results ? (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p>
                      <span className="text-2xl font-bold">
                        {score}/{total}
                      </span>{" "}
                      คะแนน · ดูเฉลยและคำอธิบายในแต่ละข้อได้
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setPicks({});
                        setResults(null);
                        goPage(0);
                      }}
                      className="rounded-lg border border-emerald-400/50 bg-[#1c1210] px-4 py-1.5 font-semibold hover:bg-emerald-500/20"
                    >
                      ทำใหม่
                    </button>
                  </div>
                ) : (
                  <p>ทั้งหมด {total} ข้อ · เลือกคำตอบให้ครบทุกข้อ แล้วกดส่งคำตอบที่หน้าสุดท้าย (ตอบแล้ว {answeredCount}/{total})</p>
                )}
              </div>
            )}

            <div className="mt-6 min-h-[16rem] rounded-xl bg-[#1c1210] p-5 shadow-sm ring-1 ring-white/10 md:p-8">
              {pages.length === 0 && <p className="text-sm text-[#a99c8a]">ยังไม่มีเนื้อหาในหน่วยนี้</p>}
              {/* Pages stay mounted, so typed answers are kept while turning pages. */}
              {pages.map((p, i) => (
                <div key={i} hidden={i !== current}>
                  {p}
                </div>
              ))}

              {pages.length > 1 && (
                <div className="mt-8 flex items-center justify-center gap-1.5" aria-label="หน้าในหน่วยนี้">
                  {pages.map((_, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => goPage(i)}
                      aria-label={`หน้า ${i + 1}`}
                      aria-current={i === current}
                      className={`h-2.5 rounded-full transition-all ${i === current ? "w-6 bg-[#e8562a]" : "w-2.5 bg-white/25 hover:bg-white/40"}`}
                    />
                  ))}
                  <span className="ml-2 text-xs text-[#cbbfae]">
                    หน้า {current + 1}/{pages.length}
                  </span>
                </div>
              )}
            </div>

            {/* Quiz submit on its last page */}
            {unit.kind === "quiz" && !results && lastPage && (
              <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
                <p className="text-sm text-[#cbbfae]">{answeredCount < total ? `ต้องตอบให้ครบ ${total} ข้อก่อนจึงจะส่งได้` : "ตอบครบแล้ว"}</p>
                <button
                  type="button"
                  onClick={submitQuiz}
                  disabled={answeredCount < total || submitting}
                  className="rounded-lg bg-emerald-600 px-6 py-2.5 text-sm font-bold text-white shadow hover:bg-emerald-700 disabled:opacity-40"
                >
                  {submitting ? "กำลังตรวจ..." : "ส่งคำตอบ"}
                </button>
              </div>
            )}

            {/* Previous / next: pages first, then the units of the course */}
            <nav className="mt-6 flex items-center justify-between gap-3 border-t border-white/10 pt-5" aria-label="เปลี่ยนหน้า">
              {current > 0 ? (
                <button id="study-prev" type="button" onClick={() => goPage(current - 1)} className={NAV_SECONDARY}>
                  <span className="material-symbols-outlined text-lg">chevron_left</span>หน้าก่อน
                </button>
              ) : prevUnit ? (
                <Link id="study-prev" href={unitHref(prevUnit)} className={NAV_SECONDARY}>
                  <span className="material-symbols-outlined text-lg">chevron_left</span>
                  <span className="max-w-[14rem] truncate">{shortTitle(prevUnit.title, 40)}</span>
                </Link>
              ) : (
                <span />
              )}

              {!lastPage ? (
                <button id="study-next" type="button" onClick={() => goPage(current + 1)} className={NAV_PRIMARY}>
                  หน้าถัดไป<span className="material-symbols-outlined text-lg">chevron_right</span>
                </button>
              ) : nextUnit ? (
                <button
                  id="study-next"
                  type="button"
                  onClick={() => finishAndGo(nextUnit)}
                  title={quizBlocked ? "ข้ามแบบทดสอบไปก่อนได้ หน่วยนี้จะยังไม่ถูกนับว่าเรียนแล้ว" : undefined}
                  className={NAV_PRIMARY}
                >
                  <span className="max-w-[14rem] truncate">ถัดไป: {shortTitle(nextUnit.title, 36)}</span>
                  <span className="material-symbols-outlined text-lg">chevron_right</span>
                </button>
              ) : (
                <button
                  id="study-next"
                  type="button"
                  onClick={() => {
                    finishAndGo();
                    router.push(`/study/course/${chapter.courseId}`);
                  }}
                  className={NAV_PRIMARY}
                >
                  <span className="material-symbols-outlined text-lg">task_alt</span>จบรายวิชา
                </button>
              )}
            </nav>
          </div>
        </main>
      </div>
    </div>
  );
}

/** A big, plain "back" button: easy to see and to hit. */
const BACK_BUTTON =
  "flex shrink-0 items-center gap-1.5 rounded-xl border-2 border-[#e8562a]/60 bg-[#e8562a]/15 px-4 py-2 text-base font-bold text-[#ffd3c2] hover:bg-[#e8562a]/30 hover:text-white";
const NAV_SECONDARY =
  "flex items-center gap-1.5 rounded-xl border-2 border-white/25 bg-[#1c1210] px-5 py-3 text-base font-bold text-[#fbf4e6] hover:border-white/50 hover:bg-white/[0.08] [&_.material-symbols-outlined]:text-3xl";
const NAV_PRIMARY =
  "flex items-center gap-1.5 rounded-xl bg-[#e8562a] px-5 py-3 text-base font-bold text-white shadow-lg hover:bg-[#d24a22] [&_.material-symbols-outlined]:text-3xl";
