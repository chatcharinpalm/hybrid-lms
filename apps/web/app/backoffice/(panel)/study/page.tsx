"use client";

import { useEffect, useState } from "react";
import { apiFetch, apiUpload } from "@/lib/api";
import { importChapter } from "@/lib/study/importChapter";

interface Course {
  id: string;
  code: string;
  title: string;
}

interface ChapterRow {
  id: string;
  number: number;
  title: string;
  published: boolean;
  _count: { sections: number; questions: number; worksheets: number };
}

interface ChapterFull {
  id: string;
  number: number;
  title: string;
  sections: { title: string; blocks: unknown[] }[];
  questions: { text: string; choices: unknown[]; answerIndex: number; explanation: string | null }[];
  worksheets: { title: string; blocks: unknown[]; answers: unknown[] | null }[];
}

const EXAMPLE_CONTENT = `{
  "sections": [
    { "title": "1. หัวข้อ", "blocks": [ { "type": "text", "text": "เนื้อหา..." } ] }
  ],
  "questions": [
    { "text": "คำถาม?", "choices": [ { "label": "ก.", "text": "ตัวเลือก 1" }, { "label": "ข.", "text": "ตัวเลือก 2" } ], "answerIndex": 1, "explanation": "คำอธิบาย" }
  ],
  "worksheets": [
    { "title": "ใบงานที่ 1", "blocks": [ { "type": "text", "text": "โจทย์..." } ], "answers": [ { "type": "text", "text": "เฉลย..." } ] }
  ]
}`;

/** Lessons for review (ทบทวนบทเรียน). Separate from the exam centre. */
export default function BackofficeStudyPage() {
  const [courses, setCourses] = useState<Course[]>([]);
  const [courseId, setCourseId] = useState<string>("");
  const [chapters, setChapters] = useState<ChapterRow[]>([]);
  const [newNumber, setNewNumber] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [json, setJson] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [uploadedUrl, setUploadedUrl] = useState<string | null>(null);
  const [importNumber, setImportNumber] = useState("");
  const [importTitle, setImportTitle] = useState("");
  const [lessonFiles, setLessonFiles] = useState<File[]>([]);
  const [quizFiles, setQuizFiles] = useState<File[]>([]);
  const [worksheetFiles, setWorksheetFiles] = useState<File[]>([]);
  const [result, setResult] = useState<{ ok: boolean; text: string; warnings: string[] } | null>(null);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<Course[]>("/api/courses")
      .then((list) => {
        setCourses(list);
        if (list[0]) setCourseId(list[0].id);
      })
      .catch(() => setMessage("โหลดรายวิชาไม่สำเร็จ"));
  }, []);

  async function loadChapters(id: string) {
    setChapters(await apiFetch<ChapterRow[]>(`/api/study/courses/${id}/chapters`));
  }

  useEffect(() => {
    if (courseId) loadChapters(courseId).catch(() => setMessage("โหลดบทเรียนไม่สำเร็จ"));
    setEditingId(null);
  }, [courseId]);

  async function createChapter() {
    setMessage(null);
    try {
      await apiFetch(`/api/study/courses/${courseId}/chapters`, {
        method: "POST",
        body: JSON.stringify({ number: Number(newNumber), title: newTitle }),
      });
      setNewNumber("");
      setNewTitle("");
      await loadChapters(courseId);
      setMessage("สร้างบทเรียนแล้ว (ยังไม่เผยแพร่)");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "สร้างบทเรียนไม่สำเร็จ");
    }
  }

  async function togglePublished(ch: ChapterRow) {
    await apiFetch(`/api/study/chapters/${ch.id}`, {
      method: "PATCH",
      body: JSON.stringify({ published: !ch.published }),
    });
    await loadChapters(courseId);
  }

  async function removeChapter(ch: ChapterRow) {
    if (!window.confirm(`ลบบทที่ ${ch.number} ${ch.title} พร้อมหัวข้อ แบบทดสอบ และใบงานทั้งหมด?`)) return;
    await apiFetch(`/api/study/chapters/${ch.id}`, { method: "DELETE" });
    await loadChapters(courseId);
  }

  async function openEditor(ch: ChapterRow) {
    setMessage(null);
    const full = await apiFetch<ChapterFull>(`/api/study/chapters/${ch.id}`);
    setJson(
      JSON.stringify(
        {
          sections: full.sections.map((s) => ({ title: s.title, blocks: s.blocks })),
          questions: full.questions.map((q) => ({
            text: q.text,
            choices: q.choices,
            answerIndex: q.answerIndex,
            explanation: q.explanation,
          })),
          worksheets: full.worksheets.map((w) => ({ title: w.title, blocks: w.blocks, answers: w.answers })),
        },
        null,
        2
      )
    );
    setEditingId(ch.id);
  }

  async function saveContent() {
    if (!editingId) return;
    setMessage(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch {
      setMessage("รูปแบบ JSON ไม่ถูกต้อง ตรวจเครื่องหมายจุลภาคและวงเล็บ");
      return;
    }
    try {
      const res = await apiFetch<{ sections: number; questions: number; worksheets: number }>(
        `/api/study/chapters/${editingId}/content`,
        { method: "PUT", body: JSON.stringify(parsed) }
      );
      setMessage(`บันทึกแล้ว: ${res.sections} หัวข้อ, ${res.questions} ข้อทบทวน, ${res.worksheets} ใบงาน`);
      await loadChapters(courseId);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "บันทึกไม่สำเร็จ");
    }
  }

  const fileCount = lessonFiles.length + quizFiles.length + worksheetFiles.length;
  const importNo = Number(importNumber);
  const numberOk = Number.isInteger(importNo) && importNo >= 1 && importNo <= 999;
  const target = chapters.find((c) => c.number === importNo);

  async function runImport() {
    if (!courseId || !numberOk || fileCount === 0) return;
    setImporting(true);
    setMessage(null);
    setResult(null);
    setProgress("เริ่มนำเข้า...");
    try {
      const res = await importChapter({
        courseId,
        number: importNo,
        title: importTitle.trim() || target?.title || `บทที่ ${importNo}`,
        lessons: lessonFiles,
        quizzes: quizFiles,
        worksheets: worksheetFiles,
        onProgress: setProgress,
      });
      setResult({
        ok: true,
        text: `นำเข้าบทที่ ${importNo} แล้ว: ${res.sections} หัวข้อ · ${res.pictures} รูป · ${res.questions} ข้อทบทวน · ${res.worksheets} ใบงาน — ยังเป็นฉบับร่าง ตรวจแล้วกด "เผยแพร่" นักศึกษาจึงจะเห็น`,
        warnings: res.warnings,
      });
      setLessonFiles([]);
      setQuizFiles([]);
      setWorksheetFiles([]);
      await loadChapters(courseId);
    } catch (err) {
      setResult({ ok: false, text: err instanceof Error ? err.message : "นำเข้าไม่สำเร็จ", warnings: [] });
    } finally {
      setImporting(false);
      setProgress(null);
    }
  }
  async function uploadPicture(file: File | undefined) {
    if (!file) return;
    setMessage(null);
    setUploadedUrl(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await apiUpload<{ url: string }>("/api/study/media", form);
      setUploadedUrl(res.url);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "อัปโหลดรูปไม่สำเร็จ");
    }
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-base font-semibold text-on-surface">บทเรียนทบทวน</h1>
        <p className="text-xs text-outline">
          นักศึกษาเข้าดูได้จากเมนู "ทบทวนบทเรียน" เมื่อเผยแพร่แล้ว ไม่เกี่ยวกับห้องสอบ
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <label className="text-xs text-outline" htmlFor="study-course">
          รายวิชา
        </label>
        <select
          id="study-course"
          value={courseId}
          onChange={(e) => setCourseId(e.target.value)}
          className="rounded-md border border-outline-variant/40 bg-surface px-2 py-1 text-sm text-on-surface"
        >
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </select>
      </div>

      {message && <p className="text-sm text-on-surface-variant">{message}</p>}

      <div className="rounded-lg border border-outline-variant/30 divide-y divide-outline-variant/20 overflow-hidden">
        {chapters.length === 0 && <p className="px-4 py-3 text-xs text-outline">ยังไม่มีบทเรียนทบทวนในวิชานี้</p>}
        {chapters.map((ch) => (
          <div key={ch.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div>
              <p className="text-sm text-on-surface">
                บทที่ {ch.number} {ch.title}
              </p>
              <p className="text-xs text-outline">
                {ch._count.sections} หัวข้อ · {ch._count.questions} ข้อทบทวน · {ch._count.worksheets} ใบงาน ·{" "}
                {ch.published ? "เผยแพร่แล้ว" : "ฉบับร่าง (นักศึกษายังไม่เห็น)"}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => openEditor(ch)} className="rounded-md border border-outline-variant/40 px-3 py-1 text-xs text-on-surface hover:bg-surface-container-low">
                แก้ไขเนื้อหา
              </button>
              <button type="button" onClick={() => togglePublished(ch)} className="rounded-md border border-outline-variant/40 px-3 py-1 text-xs text-on-surface hover:bg-surface-container-low">
                {ch.published ? "ซ่อนจากนักศึกษา" : "เผยแพร่"}
              </button>
              <button type="button" onClick={() => removeChapter(ch)} className="rounded-md border border-error/40 px-3 py-1 text-xs text-error hover:bg-error/10">
                ลบ
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="rounded-lg border border-outline-variant/30 p-4 space-y-3">
        <h2 className="text-sm font-semibold text-on-surface">เพิ่มบทใหม่</h2>
        <div className="flex flex-wrap gap-2">
          <input
            aria-label="หมายเลขบท"
            inputMode="numeric"
            placeholder="บทที่"
            value={newNumber}
            onChange={(e) => setNewNumber(e.target.value)}
            className="w-20 rounded-md border border-outline-variant/40 bg-surface px-2 py-1 text-sm"
          />
          <input
            aria-label="ชื่อบท"
            placeholder="ชื่อบท"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            className="min-w-[16rem] flex-1 rounded-md border border-outline-variant/40 bg-surface px-2 py-1 text-sm"
          />
          <button
            type="button"
            onClick={createChapter}
            disabled={!newNumber || !newTitle || !courseId}
            className="rounded-md bg-primary px-3 py-1 text-xs text-on-primary disabled:opacity-50"
          >
            สร้าง
          </button>
        </div>
      </div>

      <div className="space-y-4 rounded-xl border border-primary/30 bg-primary/5 p-5">
        <div>
          <h2 className="text-base font-bold text-on-surface">นำเข้าบทเรียนจากไฟล์ Word</h2>
          <p className="mt-1 text-xs text-on-surface-variant">
            ใส่ไฟล์เฉพาะส่วนที่มี ไม่ต้องครบทั้ง 3 ส่วน · ส่วนที่ไม่ได้ใส่ไฟล์จะคงของเดิมไว้ · แต่ละช่องใส่ได้หลายไฟล์
          </p>
        </div>

        <StudyImportGuide />

        <div className="flex flex-wrap items-center gap-2">
          <label className="text-sm font-semibold text-on-surface" htmlFor="import-number">
            บทที่
          </label>
          <input
            id="import-number"
            inputMode="numeric"
            placeholder="เช่น 2"
            value={importNumber}
            onChange={(e) => setImportNumber(e.target.value.replace(/\D/g, ""))}
            className="w-24 rounded-lg border border-outline-variant/40 bg-surface px-3 py-2 text-sm"
          />
          <input
            aria-label="ชื่อบทสำหรับนำเข้า"
            placeholder={target ? `ชื่อเดิม: ${target.title} (เว้นว่างไว้ได้)` : "ชื่อบท เช่น ระบบตัวเลข"}
            value={importTitle}
            onChange={(e) => setImportTitle(e.target.value)}
            className="min-w-[16rem] flex-1 rounded-lg border border-outline-variant/40 bg-surface px-3 py-2 text-sm"
          />
        </div>
        {numberOk && (
          <p className={`text-xs ${target ? "text-tertiary" : "text-secondary"}`}>
            {target
              ? `จะอัปเดตบทที่ ${target.number} "${target.title}" เฉพาะส่วนที่ใส่ไฟล์`
              : `จะสร้างบทใหม่: บทที่ ${importNo}${importTitle.trim() ? ` ${importTitle.trim()}` : ""}`}
          </p>
        )}

        <div className="grid gap-3 md:grid-cols-3">
          <FileSlot
            title="1. ใบเนื้อหา"
            hint="หัวข้อ เนื้อหา และรูปประกอบ"
            icon="article"
            files={lessonFiles}
            onChange={setLessonFiles}
          />
          <FileSlot
            title="2. ชุดข้อสอบทบทวน"
            hint="ข้อปรนัยพร้อมเฉลย และข้ออัตนัย"
            icon="quiz"
            files={quizFiles}
            onChange={setQuizFiles}
          />
          <FileSlot title="3. ใบงาน" hint="โจทย์ให้นักศึกษาพิมพ์ตอบ (1 ไฟล์ = 1 ใบงาน)" icon="edit_note" files={worksheetFiles} onChange={setWorksheetFiles} />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={runImport}
            disabled={importing || !courseId || !numberOk || fileCount === 0}
            className="flex items-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-bold text-on-primary disabled:opacity-40"
          >
            <span className={`material-symbols-outlined text-lg ${importing ? "animate-spin" : ""}`}>{importing ? "sync" : "upload_file"}</span>
            {importing ? progress ?? "กำลังนำเข้า..." : `นำเข้า ${fileCount} ไฟล์`}
          </button>
          {!numberOk && <span className="text-xs text-on-surface-variant">ใส่เลขบทก่อน</span>}
          {numberOk && fileCount === 0 && <span className="text-xs text-on-surface-variant">เลือกไฟล์อย่างน้อย 1 ไฟล์ ช่องไหนก็ได้</span>}
        </div>

        {result && (
          <div className={`space-y-1 rounded-xl border p-3 text-sm ${result.ok ? "border-secondary/40 bg-secondary/10 text-on-surface" : "border-error/40 bg-error/10 text-error"}`}>
            <p className="flex items-start gap-2">
              <span className="material-symbols-outlined text-lg">{result.ok ? "check_circle" : "error"}</span>
              {result.text}
            </p>
            {result.warnings.map((w) => (
              <p key={w} className="flex items-start gap-2 pl-7 text-xs text-tertiary">
                <span className="material-symbols-outlined text-sm">warning</span>
                {w}
              </p>
            ))}
          </div>
        )}
      </div>
      <div className="rounded-lg border border-outline-variant/30 p-4 space-y-3">
        <h2 className="text-sm font-semibold text-on-surface">อัปโหลดรูปประกอบบทเรียน</h2>
        <p className="text-xs text-outline">
          อัปโหลดแล้วได้ลิงก์รูป คัดลอกไปใส่ในบล็อก {"{ \"type\": \"image\", \"url\": \"...\" }"} ของ JSON ด้านล่าง
        </p>
        <input type="file" accept="image/*" onChange={(e) => uploadPicture(e.target.files?.[0])} className="text-xs" />
        {uploadedUrl && (
          <p className="break-all text-xs text-on-surface">
            ลิงก์รูป: <code>{uploadedUrl}</code>
          </p>
        )}
      </div>

      {editingId && (
        <div className="rounded-lg border border-outline-variant/30 p-4 space-y-3">
          <h2 className="text-sm font-semibold text-on-surface">แก้ไขเนื้อหา (JSON)</h2>
          <p className="text-xs text-outline">
            ใช้โครงสร้าง sections / questions / worksheets ตัวอย่าง: <code className="whitespace-pre">{EXAMPLE_CONTENT.split("\n")[0]}</code>
          </p>
          <textarea
            aria-label="เนื้อหาบทเรียน JSON"
            value={json}
            onChange={(e) => setJson(e.target.value)}
            spellCheck={false}
            className="h-96 w-full rounded-md border border-outline-variant/40 bg-surface p-3 font-mono text-xs text-on-surface"
          />
          <div className="flex gap-2">
            <button type="button" onClick={saveContent} className="rounded-md bg-primary px-3 py-1 text-xs text-on-primary">
              บันทึกเนื้อหา
            </button>
            <button type="button" onClick={() => setEditingId(null)} className="rounded-md border border-outline-variant/40 px-3 py-1 text-xs text-on-surface">
              ปิด
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** One of the three file inputs: several .docx files, each listed with a remove button. */
function FileSlot({
  title,
  hint,
  icon,
  files,
  onChange,
}: {
  title: string;
  hint: string;
  icon: string;
  files: File[];
  onChange: (files: File[]) => void;
}) {
  return (
    <div className={`flex flex-col gap-2 rounded-xl border p-3 ${files.length ? "border-primary/50 bg-surface-container" : "border-dashed border-outline-variant/50"}`}>
      <div className="flex items-center gap-2">
        <span className="material-symbols-outlined text-primary">{icon}</span>
        <div>
          <p className="text-sm font-bold text-on-surface">{title}</p>
          <p className="text-[11px] text-on-surface-variant">{hint}</p>
        </div>
        <span className="ml-auto rounded-full bg-surface-container-highest px-2 text-[11px] text-on-surface-variant">ไม่บังคับ</span>
      </div>
      <ul className="space-y-1">
        {files.map((f, i) => (
          <li key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-lg bg-surface-container-high px-2 py-1 text-xs text-on-surface">
            <span className="material-symbols-outlined text-sm text-primary">description</span>
            <span className="min-w-0 flex-1 truncate" title={f.name}>
              {f.name}
            </span>
            <button
              type="button"
              onClick={() => onChange(files.filter((_, k) => k !== i))}
              aria-label={`เอา ${f.name} ออก`}
              className="text-on-surface-variant hover:text-error"
            >
              <span className="material-symbols-outlined text-base">close</span>
            </button>
          </li>
        ))}
      </ul>
      <label className="mt-auto flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-outline-variant/40 px-3 py-2 text-xs font-semibold text-on-surface hover:border-primary hover:text-primary">
        <span className="material-symbols-outlined text-base">add</span>
        {files.length ? "เพิ่มไฟล์อีก" : "เลือกไฟล์ .docx"}
        <input
          type="file"
          accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          multiple
          className="hidden"
          onChange={(e) => {
            const picked = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (picked.length) onChange([...files, ...picked]);
          }}
        />
      </label>
    </div>
  );
}

const SAMPLES = [
  { href: "/templates/study/sample-1-lesson.docx", name: "ตัวอย่าง-ใบเนื้อหา.docx", label: "ตัวอย่างใบเนื้อหา" },
  { href: "/templates/study/sample-2-quiz.docx", name: "ตัวอย่าง-ชุดข้อสอบทบทวน.docx", label: "ตัวอย่างชุดข้อสอบทบทวน" },
  { href: "/templates/study/sample-3-worksheet.docx", name: "ตัวอย่าง-ใบงาน.docx", label: "ตัวอย่างใบงาน" },
];

/** The how-to for teachers: how each Word file must be laid out, with sample files to copy. */
function StudyImportGuide() {
  return (
    <details className="group rounded-xl border border-outline-variant/40 bg-surface-container">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-bold text-on-surface">
        <span className="material-symbols-outlined text-primary">menu_book</span>
        คู่มือการนำเข้า และไฟล์ตัวอย่าง
        <span className="material-symbols-outlined ml-auto transition-transform group-open:rotate-180">expand_more</span>
      </summary>
      <div className="space-y-4 border-t border-outline-variant/30 px-4 py-4 text-sm leading-7 text-on-surface-variant">
        <div className="flex flex-wrap gap-2">
          {SAMPLES.map((s) => (
            <a
              key={s.href}
              href={s.href}
              download={s.name}
              className="flex items-center gap-1.5 rounded-lg border border-secondary/40 bg-secondary/10 px-3 py-1.5 text-xs font-bold text-secondary hover:bg-secondary/20"
            >
              <span className="material-symbols-outlined text-base">download</span>
              {s.label}
            </a>
          ))}
        </div>
        <p>
          วิธีที่ง่ายที่สุด: ดาวน์โหลดไฟล์ตัวอย่าง เปิดด้วย Word แล้วพิมพ์เนื้อหาของบทนั้นแทนที่ โดยคงรูปแบบบรรทัดไว้ตามด้านล่าง
        </p>

        <Step n={1} title="ขั้นตอน">
          <ol className="list-decimal space-y-1 pl-5">
            <li>เลือกรายวิชาด้านบน แล้วใส่ "บทที่" (ถ้ามีบทนี้อยู่แล้ว ระบบจะอัปเดตเฉพาะส่วนที่ใส่ไฟล์)</li>
            <li>ใส่ไฟล์ในช่องที่มี จะใส่ช่องเดียว สองช่อง หรือครบสามช่องก็ได้ ช่องละหลายไฟล์ได้</li>
            <li>กด "นำเข้า" ระบบจะบันทึกเป็นฉบับร่าง และบอกจำนวนหัวข้อ ข้อสอบ ใบงาน ที่อ่านได้</li>
            <li>ไปที่ "ทบทวนบทเรียน" ในหน้านักศึกษาเพื่อตรวจ ถ้าถูกต้องกด "เผยแพร่" ที่รายการบทด้านบน</li>
            <li>ถ้าต้องแก้ ให้แก้ในไฟล์ Word แล้วนำเข้าซ้ำ ส่วนเดิมจะถูกแทนที่</li>
          </ol>
        </Step>

        <Step n={2} title="ใบเนื้อหา">
          <ul className="list-disc space-y-1 pl-5">
            <li>
              ขึ้นต้นด้วย <Code>วัตถุประสงค์การเรียนรู้</Code> ตามด้วยข้อวัตถุประสงค์ทีละบรรทัด <b>ไม่ต้องใส่เลขข้อ</b>
            </li>
            <li>
              หัวข้อใหญ่ใช้เลขเรียงกัน <Code>1. ชื่อหัวข้อ</Code> <Code>2. ชื่อหัวข้อ</Code> … ระบบจะแบ่งหน้าเรียนตามหัวข้อนี้
            </li>
            <li>
              หัวข้อย่อยใช้ <Code>1.1 ชื่อหัวข้อย่อย</Code> · รูปภาพวางแทรกระหว่างย่อหน้าได้เลย
            </li>
            <li>คำถามท้ายบทในใบเนื้อหา (บรรทัดขึ้นต้นด้วยเลขและลงท้ายด้วย ?) จะไม่ถูกนำเข้า ให้ใส่ในชุดข้อสอบแทน</li>
          </ul>
        </Step>

        <Step n={3} title="ชุดข้อสอบทบทวน">
          <ul className="list-disc space-y-1 pl-5">
            <li>
              ข้อปรนัย: <Code>1. คำถาม</Code> แล้วตัวเลือก <Code>ก. …</Code> <Code>ข. …</Code> <Code>ค. …</Code> <Code>ง. …</Code> (บรรทัดละตัวเลือก หรือรวมบรรทัดเดียวก็ได้)
            </li>
            <li>
              ทุกข้อต้องมีบรรทัด <Code>เฉลย: ค</Code> ต่อท้าย ข้อที่ไม่มีเฉลยจะถูกข้าม · ใส่ <Code>คำอธิบาย: …</Code> ใต้เฉลยได้ (ไม่บังคับ)
            </li>
            <li>
              ข้ออัตนัย: ขึ้นบรรทัด <Code>ส่วนที่ 2</Code> แล้วตามด้วยคำถาม และ <Code>แนวทางการตอบ: …</Code> ใต้แต่ละข้อ
            </li>
          </ul>
        </Step>

        <Step n={4} title="ใบงาน">
          <ul className="list-disc space-y-1 pl-5">
            <li>บรรทัดแรกเป็นชื่อใบงาน เช่น ใบงานที่ 1 เรื่อง …</li>
            <li>
              ข้อย่อย <Code>1.1 คำถาม</Code> จะมีช่องให้นักศึกษาพิมพ์ตอบใต้ข้อ · จุดไข่ปลา <Code>..........</Code> จะกลายเป็นช่องเติมคำ
            </li>
            <li>1 ไฟล์ = 1 ใบงาน ถ้ามีหลายใบงานใส่หลายไฟล์ในช่องเดียวกัน</li>
          </ul>
        </Step>

        <Step n={5} title="ข้อควรรู้">
          <ul className="list-disc space-y-1 pl-5">
            <li>ใช้ไฟล์ .docx เท่านั้น ถ้ามีแต่ PDF ให้เปิดด้วย Word แล้ว "บันทึกเป็น" .docx (PDF ดึงภาษาไทยออกมาแล้วมักเพี้ยน)</li>
            <li>รูปใหญ่ระบบย่อให้อัตโนมัติ แต่ถ้าบีบอัดรูปใน Word ก่อน (เลือกรูป → บีบอัดรูปภาพ → 150 ppi) จะนำเข้าเร็วขึ้น</li>
            <li>ปิดไฟล์ใน Word ก่อนเลือก ถ้าไฟล์เปิดค้างอยู่ บางครั้งระบบจะอ่านไม่ได้</li>
          </ul>
        </Step>
      </div>
    </details>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-primary/20 text-xs font-bold text-primary">{n}</span>
      <div className="min-w-0 flex-1">
        <p className="font-bold text-on-surface">{title}</p>
        {children}
      </div>
    </div>
  );
}

function Code({ children }: { children: React.ReactNode }) {
  return <code className="rounded bg-surface-container-highest px-1.5 py-0.5 text-[13px] text-on-surface">{children}</code>;
}