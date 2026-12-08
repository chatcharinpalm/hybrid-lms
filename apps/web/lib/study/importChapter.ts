import { apiFetch, apiUpload } from "@/lib/api";
import { OBJ, rawText } from "@/lib/docImport/units";
import {
  cleanLine,
  essayWorksheet,
  ESSAY_TITLE,
  itemsToBlocks,
  practiceStart,
  quizQuestions,
  splitSections,
  type DraftBlock,
  type DraftQuestion,
  type DraftSection,
  type DraftWorksheet,
  type StudyItem,
} from "./parse";

/** Reads a .docx in reading order: text paragraphs and the pictures between them (pictures already shrunk by the reader). */
export async function readStudyItems(file: File): Promise<StudyItem[]> {
  const { readDocx } = await import("@/lib/docImport/docx");
  const { units } = await readDocx(file);
  const items: StudyItem[] = [];
  const pushText = (raw: string) => {
    const text = cleanLine(raw.replaceAll(OBJ, ""));
    if (text) items.push({ kind: "text", text });
  };
  for (const unit of units) {
    if (unit.kind === "p") {
      pushText(rawText(unit.runs));
      for (const run of unit.runs) if (run.img) items.push({ kind: "image", src: run.img.src });
    } else {
      for (const row of unit.rows) for (const cell of row) pushText(cell.text);
    }
  }
  return items;
}

export interface ImportParts {
  courseId: string;
  number: number;
  title: string;
  /** Any of the three may be empty: only the parts given are replaced, the rest of the chapter stays. */
  lessons?: File[];
  quizzes?: File[];
  worksheets?: File[];
  onProgress: (message: string) => void;
}

/** Reads one Word file, saying which file it was when it cannot be read. */
async function readFile(file: File) {
  if (!/\.docx$/i.test(file.name)) {
    throw new Error(`"${file.name}" ไม่ใช่ไฟล์ .docx — เปิดด้วย Word แล้วบันทึกเป็น "เอกสาร Word (.docx)" ก่อน`);
  }
  try {
    return await readStudyItems(file);
  } catch {
    throw new Error(`อ่านไฟล์ "${file.name}" ไม่ได้ ไฟล์อาจเสียหรือเปิดค้างอยู่ ลองบันทึกใหม่จาก Word แล้วเลือกอีกครั้ง`);
  }
}

const cut = (s: string, max: number) => (s.length > max ? s.slice(0, max) : s);
/** A block as the API stores it: a picture carries its image (a data URL) in `url`. */
type SavedBlock = { type: "text"; text: string } | { type: "image"; url: string; alt?: string };

interface ExistingChapter {
  id: string;
  sections: { title: string; blocks: SavedBlock[] }[];
  questions: DraftQuestion[];
  worksheets: { title: string; blocks: SavedBlock[]; answers: SavedBlock[] | null }[];
}

/** Saved blocks back into the shape the importer works with (a picture's image is its src). */
function fromSaved(blocks: SavedBlock[]): DraftBlock[] {
  return blocks.map((b) => (b.type === "text" ? b : { type: "image", src: b.url, alt: b.alt ?? "" }));
}

/** Back to the saved shape (pictures by then are links, see uploadPictures). */
function toSaved(blocks: DraftBlock[]): SavedBlock[] {
  return blocks.map((b) => (b.type === "text" ? { type: "text", text: b.text } : { type: "image", url: b.src, alt: b.alt }));
}

/**
 * Uploads every picture still held inside the content (a data URL) on its own, and swaps in its link.
 * Kept inline, a chapter with many pictures is one huge request that the server refuses (over ~4 MB),
 * and students would download every picture of the chapter before the first page shows.
 * The same picture used twice is uploaded once.
 */
async function uploadPictures(lists: DraftBlock[][], onProgress: (m: string) => void) {
  const inline = lists.flat().filter((b): b is Extract<DraftBlock, { type: "image" }> => b.type === "image" && b.src.startsWith("data:"));
  const unique = [...new Set(inline.map((b) => b.src))];
  const links = new Map<string, string>();
  for (let i = 0; i < unique.length; i++) {
    onProgress(`กำลังอัปโหลดรูป ${i + 1}/${unique.length}...`);
    const blob = await (await fetch(unique[i])).blob();
    const form = new FormData();
    form.append("file", blob, `picture-${i + 1}.${blob.type.split("/")[1] ?? "png"}`);
    const { url } = await apiUpload<{ url: string }>("/api/study/media", form);
    links.set(unique[i], url);
  }
  for (const b of inline) b.src = links.get(b.src) ?? b.src;
}

/**
 * Imports the files of one review chapter. Only the parts whose files were given are replaced;
 * the rest of the chapter is kept as it is, so a chapter can be filled in one part at a time.
 */
export async function importChapter(parts: ImportParts) {
  const { courseId, number, title, onProgress } = parts;
  const lessons = parts.lessons ?? [];
  const quizzes = parts.quizzes ?? [];
  const worksheetFiles = parts.worksheets ?? [];

  // Read every file first; nothing is saved until all of them are read.
  const warnings: string[] = [];
  const lessonItems: StudyItem[] = [];
  for (const f of lessons) {
    onProgress(`กำลังอ่านใบเนื้อหา ${f.name}...`);
    const items = await readFile(f);
    lessonItems.push(...items.slice(0, practiceStart(items)));
  }
  const quizParas: string[] = [];
  for (const f of quizzes) {
    onProgress(`กำลังอ่านชุดข้อสอบ ${f.name}...`);
    quizParas.push(...(await readFile(f)).flatMap((i) => (i.kind === "text" ? [i.text] : [])));
  }
  const worksheetItems: { name: string; items: StudyItem[] }[] = [];
  for (const f of worksheetFiles) {
    onProgress(`กำลังอ่านใบงาน ${f.name}...`);
    worksheetItems.push({ name: f.name, items: await readFile(f) });
  }

  onProgress("กำลังหาบทเดิม...");
  const list = await apiFetch<{ id: string; number: number }[]>(`/api/study/courses/${courseId}/chapters`);
  let chapterId = list.find((c) => c.number === number)?.id;
  if (!chapterId) {
    const created = await apiFetch<{ id: string }>(`/api/study/courses/${courseId}/chapters`, {
      method: "POST",
      body: JSON.stringify({ number, title }),
    });
    chapterId = created.id;
  }
  const existing = await apiFetch<ExistingChapter>(`/api/study/chapters/${chapterId}`);

  let sections: DraftSection[] = existing.sections.map((s) => ({ title: s.title, blocks: fromSaved(s.blocks) }));
  if (lessons.length) {
    sections = splitSections(lessonItems);
    if (sections.length <= 1) warnings.push("ใบเนื้อหาไม่พบหัวข้อแบบ \"1. ชื่อหัวข้อ\" เนื้อหาทั้งหมดจึงอยู่หัวข้อเดียว");
  }

  let questions: DraftQuestion[] = existing.questions;
  if (quizzes.length) {
    questions = quizQuestions(quizParas);
    if (questions.length === 0) warnings.push("ไม่พบข้อปรนัยที่มีตัวเลือก ก.–ง. และบรรทัด \"เฉลย: …\" ในชุดข้อสอบ");
  }

  // Worksheets: each uploaded worksheet file is one worksheet; the essay part comes from the quiz file(s).
  const savedWorksheets: DraftWorksheet[] = existing.worksheets.map((w) => ({
    title: w.title,
    blocks: fromSaved(w.blocks),
    answers: w.answers ? fromSaved(w.answers) : null,
  }));
  let mainWorksheets = savedWorksheets.filter((w) => w.title !== ESSAY_TITLE);
  if (worksheetItems.length) {
    mainWorksheets = worksheetItems.map(({ name, items }) => {
      const firstText = items.find((i) => i.kind === "text");
      return {
        title: firstText?.kind === "text" ? firstText.text : name.replace(/\.docx$/i, ""),
        blocks: itemsToBlocks(items),
        answers: null,
      };
    });
  }
  let essayWorksheets = savedWorksheets.filter((w) => w.title === ESSAY_TITLE);
  if (quizzes.length) {
    const essay = essayWorksheet(quizParas);
    essayWorksheets = essay ? [essay] : [];
  }
  const worksheets = [...mainWorksheets, ...essayWorksheets];

  const pictures = [...sections.flatMap((s) => s.blocks), ...worksheets.flatMap((w) => [...w.blocks, ...(w.answers ?? [])])].filter(
    (b) => b.type === "image"
  ).length;

  await uploadPictures(
    [...sections.map((s) => s.blocks), ...worksheets.flatMap((w) => [w.blocks, w.answers ?? []])],
    onProgress
  );

  // Kept within what the server accepts, so one odd line never stops the whole chapter.
  const blocks = (list: DraftBlock[]) =>
    toSaved(list).map((b) => (b.type === "text" ? { ...b, text: cut(b.text, 20000) } : b));
  onProgress("กำลังบันทึกเนื้อหา...");
  const saved = await apiFetch<{ sections: number; questions: number; worksheets: number }>(
    `/api/study/chapters/${chapterId}/content`,
    {
      method: "PUT",
      body: JSON.stringify({
        sections: sections.slice(0, 200).map((s) => ({ title: cut(s.title, 300) || "เนื้อหา", blocks: blocks(s.blocks) })),
        questions: questions.slice(0, 500).map((q) => ({
          text: cut(q.text, 5000),
          choices: q.choices.slice(0, 8).map((c) => ({ label: cut(c.label, 10), text: cut(c.text, 1000) })),
          answerIndex: q.answerIndex,
          explanation: q.explanation ? cut(q.explanation, 5000) : null,
        })),
        worksheets: worksheets.slice(0, 50).map((w) => ({
          title: cut(w.title, 300) || "ใบงาน",
          blocks: blocks(w.blocks),
          answers: w.answers ? blocks(w.answers) : null,
        })),
      }),
    }
  );
  return { chapterId, pictures, warnings, ...saved };
}