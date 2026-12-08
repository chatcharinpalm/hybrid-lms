"use client";

// The course outline of the review lessons (ทบทวนบทเรียน), MOOC style: a course is a list of
// chapters, a chapter a list of units (each lesson section, the practice quiz, each worksheet,
// the essay set). Progress is kept per student in this browser.

import { useCallback, useEffect, useState } from "react";
import { getStoredAccessToken } from "@/lib/auth";

export const ESSAY_TITLE = "ข้อสอบอัตนัยทบทวน";

export type UnitKind = "section" | "quiz" | "worksheet" | "essay";

export interface Unit {
  /** Stable key: "s:<sectionId>", "q:<chapterId>", "w:<worksheetId>", "e:<worksheetId>". */
  key: string;
  kind: UnitKind;
  title: string;
  chapterId: string;
}

/** A chapter as the list API gives it (titles only). */
export interface OutlineChapter {
  id: string;
  number: number;
  title: string;
  _count: { sections: number; questions: number; worksheets: number };
  sections: { id: string; title: string }[];
  worksheets: { id: string; title: string }[];
}

export const UNIT_ICON: Record<UnitKind, string> = {
  section: "article",
  quiz: "quiz",
  worksheet: "edit_note",
  essay: "history_edu",
};

export const UNIT_LABEL: Record<UnitKind, string> = {
  section: "บทเรียน",
  quiz: "แบบทดสอบทบทวน",
  worksheet: "ใบงาน",
  essay: "ข้อสอบอัตนัยทบทวน",
};

/** The units of one chapter, in learning order: lesson sections, then the quiz, worksheets and essays. */
export function unitsOf(ch: {
  id: string;
  sections: { id: string; title: string }[];
  worksheets: { id: string; title: string }[];
  questionCount: number;
}): Unit[] {
  const units: Unit[] = ch.sections.map((s) => ({ key: `s:${s.id}`, kind: "section", title: s.title, chapterId: ch.id }));
  if (ch.questionCount > 0) units.push({ key: `q:${ch.id}`, kind: "quiz", title: UNIT_LABEL.quiz, chapterId: ch.id });
  for (const w of ch.worksheets) {
    const essay = w.title === ESSAY_TITLE;
    units.push({ key: `${essay ? "e" : "w"}:${w.id}`, kind: essay ? "essay" : "worksheet", title: essay ? UNIT_LABEL.essay : w.title, chapterId: ch.id });
  }
  return units;
}

export const outlineUnits = (ch: OutlineChapter) =>
  unitsOf({ id: ch.id, sections: ch.sections, worksheets: ch.worksheets, questionCount: ch._count.questions });

/** A worksheet title is often its whole first line; keep it short in lists. */
export const shortTitle = (t: string, max = 70) => (t.length > max ? `${t.slice(0, max - 1)}…` : t);

// ── Progress (per student, this browser) ─────────────────────────

interface Progress {
  done: string[];
  /** Last unit opened per course: [chapterId, unitKey]. */
  last: Record<string, [string, string]>;
}

/** The signed-in student's id (the token's subject), so two students on one lab PC never share progress. */
function studentKey() {
  const token = getStoredAccessToken();
  try {
    const payload = JSON.parse(atob((token ?? "").split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return String(payload.sub ?? "guest");
  } catch {
    return "guest";
  }
}

const storageKey = () => `study-progress:${studentKey()}`;

function read(): Progress {
  try {
    const p = JSON.parse(localStorage.getItem(storageKey()) ?? "{}");
    return { done: Array.isArray(p.done) ? p.done : [], last: p.last && typeof p.last === "object" ? p.last : {} };
  } catch {
    return { done: [], last: {} };
  }
}

function write(p: Progress) {
  try {
    localStorage.setItem(storageKey(), JSON.stringify(p));
  } catch {
    // storage blocked: progress lasts until the page closes
  }
}

export function useStudyProgress() {
  const [progress, setProgress] = useState<Progress>({ done: [], last: {} });
  useEffect(() => setProgress(read()), []);
  const markDone = useCallback((key: string) => {
    const p = read();
    if (p.done.includes(key)) return;
    p.done.push(key);
    write(p);
    setProgress(p);
  }, []);
  const setLast = useCallback((courseId: string, chapterId: string, unitKey: string) => {
    const p = read();
    p.last[courseId] = [chapterId, unitKey];
    write(p);
    setProgress(p);
  }, []);
  const done = useCallback((key: string) => progress.done.includes(key), [progress]);
  return { progress, done, markDone, setLast };
}

export const unitHref = (u: Pick<Unit, "chapterId" | "key">) => `/study/${u.chapterId}?u=${encodeURIComponent(u.key)}`;
