import type { ViolationType } from "../constants";
import { prisma } from "../prisma";
import { bySeat } from "../utils/roster";
import { generateRandomSeed, seededShuffle } from "../utils/shuffle";
import { dealBlocks, fixedOptionIds, readPaper, slotOrder } from "./paperDocument";
import { drawnCount, drawQuestions, readDraw } from "./draw";
import { readSections, roomAllowed } from "./examRooms";

export class ExamRuleError extends Error {}

/** Network latency allowance when saving an answer right at the per-question deadline. */
const ANSWER_GRACE_MS = 3000;

type AttemptRow = NonNullable<Awaited<ReturnType<typeof prisma.examAttempt.findUnique>>>;
type TimedExam = { timePerQuestionSeconds: number | null; durationMinutes: number };

/** Epoch ms when an attempt on an exam without per-question limits runs out of time. */
function overallDeadline(attempt: AttemptRow, exam: TimedExam) {
  return attempt.startedAt.getTime() + exam.durationMinutes * 60_000 + attempt.extraTimeSeconds * 1000;
}

/** Whole-exam time remaining; null on exams timed per question. */
function overallSecondsLeft(attempt: AttemptRow, exam: TimedExam): number | null {
  if (exam.timePerQuestionSeconds) return null;
  return Math.max(0, Math.ceil((overallDeadline(attempt, exam) - Date.now()) / 1000));
}

/**
 * Applies the exam's time limits as of now and returns the up-to-date attempt.
 *
 * Per-question exams: if the current question's time ran out (e.g. the student
 * refreshed or closed the browser), the attempt skips ahead by however many
 * limits have elapsed; running past the last question submits the attempt.
 *
 * Other exams: once the whole-exam time (plus any proctor-granted extra time)
 * is up, the attempt is submitted with what has been answered.
 */
async function applyQuestionTimeout(attempt: AttemptRow, exam: TimedExam, totalQuestions: number) {
  if (!exam.timePerQuestionSeconds) {
    if (Date.now() > overallDeadline(attempt, exam) + ANSWER_GRACE_MS) {
      return gradeAndSubmit(attempt.id, "SUBMITTED", "TIMEOUT");
    }
    return attempt;
  }
  if (!attempt.currentQuestionStartedAt) return attempt;
  const limitMs = exam.timePerQuestionSeconds * 1000;
  const elapsed = Date.now() - attempt.currentQuestionStartedAt.getTime();
  const skipped = Math.floor(elapsed / limitMs);
  if (skipped <= 0) return attempt;

  const nextIndex = attempt.currentQuestionIndex + skipped;
  if (nextIndex >= totalQuestions) {
    return gradeAndSubmit(attempt.id, "SUBMITTED", "TIMEOUT");
  }
  return prisma.examAttempt.update({
    where: { id: attempt.id },
    data: {
      currentQuestionIndex: nextIndex,
      currentQuestionStartedAt: new Date(attempt.currentQuestionStartedAt.getTime() + skipped * limitMs),
    },
  });
}

function questionSecondsLeft(attempt: AttemptRow, exam: TimedExam): number | null {
  if (!exam.timePerQuestionSeconds || !attempt.currentQuestionStartedAt) return null;
  const deadline = attempt.currentQuestionStartedAt.getTime() + exam.timePerQuestionSeconds * 1000;
  return Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
}

/** The questions this attempt sits (combined exams: the ones its seed drew), as id/type rows. */
async function attemptQuestions(exam: { id: string; drawJson: string | null }, seed: string) {
  const questions = await prisma.question.findMany({
    where: { examId: exam.id },
    select: { id: true, type: true, group: true, order: true },
  });
  return drawQuestions(questions, exam.drawJson, seed);
}

/** How many questions each attempt of the exam has. */
async function examQuestionCount(exam: { id: string; drawJson: string | null }) {
  if (!exam.drawJson) return prisma.question.count({ where: { examId: exam.id } });
  const questions = await prisma.question.findMany({ where: { examId: exam.id }, select: { id: true, group: true, order: true } });
  return drawnCount(questions, exam.drawJson);
}

/** The question order this attempt sees (stable for a given seed). */
async function loadOrderedQuestionIds(examId: string, attempt: AttemptRow, shuffle: boolean) {
  const questions = await prisma.question.findMany({
    where: { examId },
    select: { id: true },
    orderBy: [{ order: "asc" }, { id: "asc" }],
  });
  return (shuffle ? seededShuffle(questions, attempt.randomSeed) : questions).map((q) => q.id);
}

type DealtExam = {
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  paperJson: string | null;
  drawJson: string | null;
  questions: Array<{
    id: string;
    type: string;
    prompt: string;
    points: number;
    order: number;
    group: string | null;
    options: Array<{ id: string; label: string; code: string | null; order: number; isCorrect: boolean }>;
  }>;
};

/**
 * One student's paper, as dealt by their attempt's seed: question order and,
 * for answer-bank questions, the bank laid out like the paper's Option Bank
 * table with the paper's codes in the paper's sequence (A, B, C… / A01, A02…)
 * but the answers behind the codes dealt per student — so "W" on one screen
 * means something else on the next and copying a neighbour's code is no use.
 * Grading goes by the option chosen, never by its code. Options keep isCorrect;
 * callers sending this to a student must strip it.
 */
function dealPaper(exam: DealtExam, seed: string) {
  // Combined exams: only the questions this student drew from each chapter.
  const drawn = drawQuestions(exam.questions, exam.drawJson, seed);
  const rules = readDraw(exam.drawJson);
  // Imported documents: parts shuffled block by block, in the document's layout.
  const blocks = readPaper(exam.paperJson);
  const document = blocks && dealBlocks(blocks, seed, exam.shuffleQuestions);
  const fixedOptions = blocks ? fixedOptionIds(blocks) : new Set<string>();
  const byId = new Map(drawn.map((q) => [q.id, q]));
  const shuffled = (list: typeof drawn, key: string) => (exam.shuffleQuestions ? seededShuffle(list, key) : list);
  const questionOrder = document
    ? slotOrder(document).flatMap((id) => byId.get(id) ?? [])
    : rules
      ? // Chapter by chapter (each with its own Option Bank), shuffled within each.
        [
          ...rules.flatMap((r) => shuffled(drawn.filter((q) => q.group === r.group), `${seed}:${r.group}`)),
          ...shuffled(drawn.filter((q) => !rules.some((r) => r.group === q.group)), seed),
        ]
      : shuffled(drawn, seed);

  const bankRank = new Map<number, number>();
  if (exam.shuffleOptions) {
    const bankOrders = [...new Set(drawn.filter((q) => q.type === "FILL_IN_BANK").flatMap((q) => q.options.map((o) => o.order)))];
    seededShuffle(bankOrders.sort((a, b) => a - b), `${seed}:bank`).forEach((order, i) => bankRank.set(order, i));
  }

  const questions = questionOrder.map((q) => {
    const optionOrder =
      q.type === "FILL_IN_BANK"
        ? exam.shuffleOptions
          ? [...q.options].sort((a, b) => (bankRank.get(a.order) ?? 0) - (bankRank.get(b.order) ?? 0))
          : q.options
        : exam.shuffleOptions && !fixedOptions.has(q.id)
          ? seededShuffle(q.options, `${seed}:${q.id}`)
          : q.options;
    // The paper's codes in paper order; position i of this student's table gets code i.
    const paperCodes = [...q.options].sort((a, b) => a.order - b.order).map((o) => o.code);
    return {
      id: q.id,
      type: q.type,
      prompt: q.prompt,
      points: q.points,
      group: q.group,
      options: optionOrder.map((o, i) => ({
        id: o.id,
        label: o.label,
        code: q.type === "FILL_IN_BANK" ? paperCodes[i] : o.code,
        isCorrect: o.isCorrect,
      })),
    };
  });
  return { questions, document };
}

const answerSheetInclude = {
  answers: true,
  student: { select: { fullName: true, studentCode: true, section: true } },
  exam: {
    include: {
      questions: {
        include: { options: { orderBy: [{ order: "asc" as const }, { id: "asc" as const }] } },
        orderBy: [{ order: "asc" as const }, { id: "asc" as const }],
      },
    },
  },
};

/**
 * For staff: one attempt's answers, question by question in the order the
 * student saw them, with the code they wrote, its words, and the right answer.
 */
export async function getAttemptAnswerSheet(attemptId: string) {
  const attempt = await prisma.examAttempt.findUnique({ where: { id: attemptId }, include: answerSheetInclude });
  if (!attempt) throw new ExamRuleError("Attempt not found");
  return markedSheet(attempt);
}

type SheetAttempt = NonNullable<Awaited<ReturnType<typeof loadSheetAttempt>>>;
const loadSheetAttempt = (id: string) => prisma.examAttempt.findUnique({ where: { id }, include: answerSheetInclude });

/** An attempt's paper as marked: each question as dealt to the student, their answer, the key and the explanation. */
function markedSheet(attempt: SheetAttempt) {
  const rows = dealPaper(attempt.exam, attempt.randomSeed).questions.map((q, i) => {
    const answer = attempt.answers.find((a) => a.questionId === q.id);
    const source = attempt.exam.questions.find((x) => x.id === q.id);
    const base = {
      number: i + 1,
      // Number of the question on the teacher's paper.
      paperNumber: source?.order ?? null,
      prompt: q.prompt,
      explanation: source?.explanation ?? null,
    };
    // Written answers: the words themselves (essays have no key; they are marked by the teacher).
    if (q.type === "SHORT_ANSWER" || q.type === "ESSAY") {
      const text = answer?.textAnswer?.trim();
      return {
        ...base,
        chosen: text ? { code: null, label: text } : null,
        correct: source?.answerKey ? { code: null, label: source.answerKey } : null,
        isCorrect: text && q.type === "SHORT_ANSWER" ? matchesKey(text, source?.answerKey) : null,
      };
    }
    const chosenId = answer ? (JSON.parse(answer.selectedOptionIds) as string[])[0] : undefined;
    const chosen = q.options.find((o) => o.id === chosenId) ?? null;
    const correct = q.options.find((o) => o.isCorrect) ?? null;
    return {
      ...base,
      chosen: chosen && { code: chosen.code, label: chosen.label },
      correct: correct && { code: correct.code, label: correct.label },
      isCorrect: chosen ? chosen.isCorrect : null,
    };
  });

  return {
    student: attempt.student,
    examTitle: attempt.exam.title,
    status: attempt.status,
    scorePoints: attempt.scorePoints,
    total: rows.length,
    answered: rows.filter((r) => r.chosen).length,
    rows,
  };
}

/** Why a student can't see their marked paper yet, or null when they can. */
function reviewBlocked(exam: { reviewMode: string; status: string }) {
  if (exam.reviewMode === "NEVER") return "อาจารย์ไม่ได้เปิดให้ดูเฉลยของแบบทดสอบนี้";
  if (exam.reviewMode === "AFTER_CLOSE" && exam.status === "OPEN") return "เฉลยจะแสดงหลังผู้คุมสอบปิดห้องสอบ";
  return null;
}

/**
 * For the student, after handing in: their latest counted paper as marked —
 * which questions were wrong, the right answer and the teacher's explanation —
 * when the exam's review setting allows it.
 */
export async function getMyReview(examId: string, studentId: string) {
  const exam = await prisma.exam.findUnique({ where: { id: examId }, select: { reviewMode: true, status: true } });
  if (!exam) throw new ExamRuleError("Exam not found");
  const blocked = reviewBlocked(exam);
  if (blocked) throw new ExamRuleError(blocked);
  const latest = await prisma.examAttempt.findFirst({
    where: { examId, studentId, archivedAt: null, status: { not: "IN_PROGRESS" } },
    orderBy: { startedAt: "desc" },
    select: { id: true },
  });
  if (!latest) throw new ExamRuleError("ยังไม่มีผลสอบ");
  const attempt = await loadSheetAttempt(latest.id);
  const sheet = markedSheet(attempt!);
  return { examTitle: sheet.examTitle, scorePoints: sheet.scorePoints, total: sheet.total, rows: sheet.rows };
}

/**
 * Starts (or resumes) an attempt and returns the exam paper with question
 * and option order shuffled per-student using the attempt's random seed.
 * Correct answers / answerKey are always stripped before returning to the client.
 */
export async function startOrResumeAttempt(examId: string, studentId: string) {
  const exam = await prisma.exam.findUnique({
    where: { id: examId },
    include: {
      questions: {
        include: { options: { orderBy: [{ order: "asc" }, { id: "asc" }] } },
        orderBy: [{ order: "asc" }, { id: "asc" }],
      },
    },
  });
  if (!exam) throw new ExamRuleError("Exam not found");
  const course = await prisma.course.findUnique({ where: { id: exam.courseId }, select: { isHidden: true } });
  if (course?.isHidden) throw new ExamRuleError("รายวิชานี้ถูกปิดการแสดงผลอยู่ กรุณาติดต่ออาจารย์ผู้คุมสอบ");
  // Only students on the course's class list sit its exams (no self-registered walk-ins).
  const enrolled = await prisma.enrollment.count({ where: { courseId: exam.courseId, studentId, status: "ACTIVE" } });
  if (!enrolled) throw new ExamRuleError("คุณไม่มีรายชื่อในรายวิชานี้ กรุณาติดต่ออาจารย์ผู้คุมสอบ");
  if (exam.isHidden) throw new ExamRuleError("แบบทดสอบนี้ถูกซ่อนอยู่ กรุณาติดต่ออาจารย์ผู้คุมสอบ");
  const me = await prisma.user.findUnique({ where: { id: studentId }, select: { section: true } });
  if (!roomAllowed(exam, me?.section)) {
    throw new ExamRuleError(`แบบทดสอบนี้ไม่ได้เปิดให้ห้อง ${me?.section ?? "ของคุณ"} กรุณาติดต่ออาจารย์ผู้คุมสอบ`);
  }
  if (exam.status !== "OPEN") throw new ExamRuleError("ห้องสอบยังไม่เปิด กรุณารอผู้คุมสอบเปิดห้อง");

  const now = new Date();
  if (exam.opensAt && now < exam.opensAt) throw new ExamRuleError("Exam has not opened yet");
  if (exam.closesAt && now > exam.closesAt) throw new ExamRuleError("Exam has closed");

  let attempt = await prisma.examAttempt.findFirst({
    where: { examId, studentId, status: "IN_PROGRESS", archivedAt: null },
  });

  if (!attempt) {
    // maxAttempts <= 0 means unlimited retakes. Reset (archived) attempts don't count.
    const attemptCount = await prisma.examAttempt.count({ where: { examId, studentId, archivedAt: null } });
    if (exam.maxAttempts > 0 && attemptCount >= exam.maxAttempts) {
      throw new ExamRuleError("No attempts remaining for this exam");
    }
    attempt = await prisma.examAttempt.create({
      data: {
        examId,
        studentId,
        randomSeed: generateRandomSeed(),
        currentQuestionStartedAt: exam.timePerQuestionSeconds ? new Date() : null,
      },
    });
  } else {
    attempt = await applyQuestionTimeout(attempt, exam, exam.questions.length);
    if (attempt.status !== "IN_PROGRESS") {
      throw new ExamRuleError("หมดเวลาทำข้อสอบแล้ว ระบบส่งคำตอบให้อัตโนมัติ");
    }
  }

  const dealt = dealPaper(exam, attempt.randomSeed);
  const paper = dealt.questions.map((q) => ({
    ...q,
    options: q.options.map(({ id, label, code }) => ({ id, label, code })), // isCorrect stripped
  }));

  // Saved answers, so a refresh (or flipping back on the paper) shows what was written.
  const saved = await prisma.examAnswer.findMany({
    where: { attemptId: attempt.id },
    select: { questionId: true, selectedOptionIds: true, textAnswer: true },
  });
  const answers = Object.fromEntries(
    saved.map((a) => [
      a.questionId,
      { selectedOptionIds: JSON.parse(a.selectedOptionIds) as string[], textAnswer: a.textAnswer ?? undefined },
    ])
  );

  const student = await prisma.user.findUniqueOrThrow({
    where: { id: studentId },
    select: { fullName: true, studentCode: true, section: true },
  });
  // "เลขที่" on the paper: position on the room's ก–ฮ class list, as on the sign-in sheet.
  const classList = await prisma.user.findMany({
    where: { role: "STUDENT", section: student.section, enrollments: { some: { courseId: exam.courseId } } },
    select: { id: true, firstName: true, lastName: true, seatNo: true },
  });
  const sorted = classList.sort(bySeat);
  const seatIndex = sorted.findIndex((s) => s.id === studentId);
  const mySeatNo = seatIndex >= 0 ? sorted[seatIndex].seatNo : null;

  return {
    attemptId: attempt.id,
    examTitle: exam.title,
    examDescription: exam.description,
    student: {
      fullName: student.fullName,
      studentCode: student.studentCode,
      section: student.section,
      seatNumber: mySeatNo ?? (seatIndex >= 0 ? seatIndex + 1 : null),
    },
    startedAt: attempt.startedAt,
    durationMinutes: exam.durationMinutes,
    secondsLeft: overallSecondsLeft(attempt, exam),
    answers,
    currentQuestionIndex: attempt.currentQuestionIndex,
    timePerQuestionSeconds: exam.timePerQuestionSeconds,
    questionSecondsLeft: questionSecondsLeft(attempt, exam),
    security: {
      requireFullscreen: exam.requireFullscreen,
      blockClipboard: exam.blockClipboard,
      blockContextMenu: exam.blockContextMenu,
      maxViolations: exam.maxViolations,
    },
    questions: paper,
    /** Imported documents: the paper's layout as this student's blocks (null otherwise). */
    document: dealt.document,
    /** Combined exams: the chapters in paper order, each a part with its own Option Bank (null otherwise). */
    groups: readDraw(exam.drawJson)?.map(({ group, label, count }) => ({ group, label, count })) ?? null,
  };
}

export async function saveAnswer(
  attemptId: string,
  studentId: string,
  questionId: string,
  payload: { selectedOptionIds?: string[]; textAnswer?: string }
) {
  const attempt = await requireOwnedInProgressAttempt(attemptId, studentId);
  const exam = await prisma.exam.findUniqueOrThrow({ where: { id: attempt.examId } });

  if (exam.timePerQuestionSeconds) {
    // Timed exams: only the question currently on screen accepts answers, and only before its deadline.
    const order = await loadOrderedQuestionIds(exam.id, attempt, exam.shuffleQuestions);
    const deadline =
      (attempt.currentQuestionStartedAt?.getTime() ?? 0) + exam.timePerQuestionSeconds * 1000 + ANSWER_GRACE_MS;
    if (order[attempt.currentQuestionIndex] !== questionId || Date.now() > deadline) {
      await applyQuestionTimeout(attempt, exam, order.length);
      throw new ExamRuleError("ข้อนี้หมดเวลาหรือผ่านไปแล้ว ไม่สามารถแก้คำตอบได้");
    }
  } else {
    const current = await applyQuestionTimeout(attempt, exam, 0);
    if (current.status !== "IN_PROGRESS") throw new ExamRuleError("หมดเวลาทำข้อสอบแล้ว ระบบส่งคำตอบให้อัตโนมัติ");
    // Combined exams: only questions this attempt drew can be answered.
    const question = (await attemptQuestions(exam, attempt.randomSeed)).find((q) => q.id === questionId);
    if (!question) throw new ExamRuleError("Question not found");
  }

  // An emptied answer (the student rubbed it out) removes the row, so it counts as unanswered everywhere.
  if (!payload.selectedOptionIds?.length && !payload.textAnswer?.trim()) {
    await prisma.examAnswer.deleteMany({ where: { attemptId: attempt.id, questionId } });
    return;
  }

  const selectedOptionIds = JSON.stringify(payload.selectedOptionIds ?? []);

  await prisma.examAnswer.upsert({
    where: { attemptId_questionId: { attemptId: attempt.id, questionId } },
    create: {
      attemptId: attempt.id,
      questionId,
      selectedOptionIds,
      textAnswer: payload.textAnswer,
    },
    update: {
      selectedOptionIds,
      textAnswer: payload.textAnswer,
      answeredAt: new Date(),
    },
  });
}

/**
 * Logs a proctoring violation. If the exam's configured threshold is
 * reached, the attempt is force-submitted (graded as-is) and the caller is
 * told so the client can lock the UI immediately.
 */
export async function recordViolation(
  attemptId: string,
  studentId: string,
  type: ViolationType,
  detail?: Record<string, unknown>
) {
  const attempt = await requireOwnedInProgressAttempt(attemptId, studentId);
  const exam = await prisma.exam.findUniqueOrThrow({ where: { id: attempt.examId } });

  // The question number comes from the server's record, never from the client.
  const logged = { ...detail, questionIndex: attempt.currentQuestionIndex };
  await prisma.examViolationLog.create({
    data: { attemptId: attempt.id, type, detail: JSON.stringify(logged) },
  });

  const updated = await prisma.examAttempt.update({
    where: { id: attempt.id },
    data: { violationCount: { increment: 1 } },
  });

  const forceSubmit = updated.violationCount >= exam.maxViolations;
  if (forceSubmit) {
    await gradeAndSubmit(attempt.id, "AUTO_SUBMITTED", "VIOLATIONS");
  }

  return { violationCount: updated.violationCount, maxViolations: exam.maxViolations, forceSubmit };
}

export async function submitAttempt(attemptId: string, studentId: string) {
  const attempt = await requireOwnedInProgressAttempt(attemptId, studentId);
  const exam = await prisma.exam.findUniqueOrThrow({ where: { id: attempt.examId } });
  // Students hand in only a complete paper — unless time is up, when what they have is taken.
  const timeUp = !exam.timePerQuestionSeconds && Date.now() >= overallDeadline(attempt, exam) - ANSWER_GRACE_MS;
  if (!exam.timePerQuestionSeconds && !timeUp) {
    const [questions, answers] = await Promise.all([
      attemptQuestions(exam, attempt.randomSeed),
      prisma.examAnswer.findMany({ where: { attemptId }, select: { questionId: true, selectedOptionIds: true, textAnswer: true } }),
    ]);
    const total = questions.length;
    const ids = new Set(questions.map((q) => q.id));
    const answered = answers.filter(
      (a) => ids.has(a.questionId) && ((JSON.parse(a.selectedOptionIds) as string[]).length > 0 || a.textAnswer?.trim())
    ).length;
    if (answered < total) throw new ExamRuleError(`ยังตอบไม่ครบ เหลืออีก ${total - answered} ข้อ ต้องตอบให้ครบทุกข้อก่อนส่ง`);
  }
  return gradeAndSubmit(attemptId, "SUBMITTED", "STUDENT");
}

export type EndedReason = "STUDENT" | "TIMEOUT" | "VIOLATIONS" | "ADMIN_FORCED" | "EXAM_CLOSED";

export async function gradeAndSubmit(
  attemptId: string,
  status: "SUBMITTED" | "AUTO_SUBMITTED",
  endedReason: EndedReason
) {
  const attempt = await prisma.examAttempt.findUniqueOrThrow({
    where: { id: attemptId },
    include: {
      answers: true,
      exam: {
        include: {
          // Only the correct options are needed to mark; answer-bank questions carry ~50 options each.
          questions: { include: { options: { where: { isCorrect: true }, select: { id: true, isCorrect: true } } } },
        },
      },
    },
  });

  let earned = 0;
  let total = 0;
  // Answers grouped by result, written in a few queries instead of one per question.
  const marks = new Map<string, { isCorrect: boolean; pointsAwarded: number; ids: string[] }>();

  // Combined exams: marked out of the questions this attempt drew.
  for (const question of drawQuestions(attempt.exam.questions, attempt.exam.drawJson, attempt.randomSeed)) {
    // Essays are read and marked by the teacher; the automatic score leaves them out.
    if (question.type === "ESSAY") continue;
    total += question.points;
    const answer = attempt.answers.find((a) => a.questionId === question.id);
    if (!answer) continue;

    let correct = false;
    if (question.type === "SHORT_ANSWER") {
      correct = !!answer.textAnswer && matchesKey(answer.textAnswer, question.answerKey);
    } else {
      const correctIds = question.options.filter((o) => o.isCorrect).map((o) => o.id).sort();
      const selected = (JSON.parse(answer.selectedOptionIds) as string[]).sort();
      correct = correctIds.length === selected.length && correctIds.every((id, i) => id === selected[i]);
    }

    const pointsAwarded = correct ? question.points : 0;
    earned += pointsAwarded;

    const key = `${correct}:${pointsAwarded}`;
    const group = marks.get(key) ?? { isCorrect: correct, pointsAwarded, ids: [] };
    group.ids.push(answer.id);
    marks.set(key, group);
  }

  for (const { isCorrect, pointsAwarded, ids } of marks.values()) {
    await prisma.examAnswer.updateMany({ where: { id: { in: ids } }, data: { isCorrect, pointsAwarded } });
  }

  const scorePercent = total > 0 ? Math.round((earned / total) * 10000) / 100 : 0;
  const passed = scorePercent >= attempt.exam.passScorePercent;

  return prisma.examAttempt.update({
    where: { id: attemptId },
    data: {
      status,
      submittedAt: new Date(),
      scorePoints: earned,
      scorePercent,
      passed,
      endedReason,
    },
  });
}

/** Case, spacing and a trailing full stop don't matter. */
function normalize(value: string): string {
  return value.normalize("NFC").toLowerCase().replace(/\s+/g, "").replace(/[.。]$/, "");
}

/** A written answer against its key; the key may list several accepted answers as "a | b". */
function matchesKey(answer: string, key: string | null | undefined): boolean {
  if (!key) return false;
  const given = normalize(answer);
  return key.split("|").some((k) => normalize(k) !== "" && normalize(k) === given);
}

async function requireOwnedInProgressAttempt(attemptId: string, studentId: string) {
  const attempt = await prisma.examAttempt.findUnique({ where: { id: attemptId } });
  if (!attempt || attempt.studentId !== studentId) throw new ExamRuleError("Attempt not found");
  if (attempt.archivedAt) throw new ExamRuleError("การสอบของคุณถูกรีเซ็ตโดยผู้คุมสอบ");
  if (attempt.status !== "IN_PROGRESS") throw new ExamRuleError("Attempt is no longer in progress");
  return attempt;
}

/**
 * Moves the attempt to another question. On per-question timed exams only
 * forward by exactly one step is allowed; a request for a question the server
 * has already moved past (e.g. the timer expired on both sides) is a no-op.
 * Other exams flip freely, like a paper booklet — the index only records where
 * the student is looking. Returns the authoritative state.
 */
export async function updateProgress(attemptId: string, studentId: string, requestedIndex: number) {
  let attempt = await requireOwnedInProgressAttempt(attemptId, studentId);
  const exam = await prisma.exam.findUniqueOrThrow({ where: { id: attempt.examId } });
  const totalQuestions = await examQuestionCount(exam);

  attempt = await applyQuestionTimeout(attempt, exam, totalQuestions);
  if (attempt.status !== "IN_PROGRESS") {
    throw new ExamRuleError("หมดเวลาทำข้อสอบแล้ว ระบบส่งคำตอบให้อัตโนมัติ");
  }

  if (!exam.timePerQuestionSeconds) {
    if (requestedIndex >= totalQuestions) throw new ExamRuleError("Question not found");
    if (requestedIndex !== attempt.currentQuestionIndex) {
      attempt = await prisma.examAttempt.update({
        where: { id: attempt.id },
        data: { currentQuestionIndex: requestedIndex },
      });
    }
  } else if (requestedIndex === attempt.currentQuestionIndex + 1 && requestedIndex < totalQuestions) {
    attempt = await prisma.examAttempt.update({
      where: { id: attempt.id },
      data: {
        currentQuestionIndex: requestedIndex,
        currentQuestionStartedAt: exam.timePerQuestionSeconds ? new Date() : null,
      },
    });
  } else if (requestedIndex > attempt.currentQuestionIndex) {
    throw new ExamRuleError("ไม่สามารถข้ามข้อได้");
  } else if (requestedIndex < attempt.currentQuestionIndex && exam.timePerQuestionSeconds) {
    // Going back is not allowed on timed exams; report where the student actually is.
  } else if (requestedIndex < attempt.currentQuestionIndex) {
    attempt = await prisma.examAttempt.update({
      where: { id: attempt.id },
      data: { currentQuestionIndex: requestedIndex },
    });
  }

  return {
    currentQuestionIndex: attempt.currentQuestionIndex,
    questionSecondsLeft: questionSecondsLeft(attempt, exam),
  };
}

/**
 * Polled by the student's exam screen so back-office actions take effect
 * within a few seconds: forced submission, added time, and warning messages.
 * Messages are marked seen once delivered. A reset (archived) attempt surfaces
 * as ExamRuleError("ATTEMPT_RESET").
 */
export async function getLiveState(attemptId: string, studentId: string) {
  let attempt = await prisma.examAttempt.findUnique({ where: { id: attemptId } });
  if (!attempt || attempt.studentId !== studentId || attempt.archivedAt) throw new ExamRuleError("ATTEMPT_RESET");
  const exam = await prisma.exam.findUniqueOrThrow({ where: { id: attempt.examId } });

  if (attempt.status === "IN_PROGRESS") {
    const totalQuestions = await examQuestionCount(exam);
    attempt = await applyQuestionTimeout(attempt, exam, totalQuestions);
  }

  const messages = await prisma.proctorMessage.findMany({
    where: { attemptId, seenAt: null },
    orderBy: { createdAt: "asc" },
    select: { id: true, message: true, createdAt: true },
  });
  if (messages.length > 0) {
    await prisma.proctorMessage.updateMany({
      where: { id: { in: messages.map((m) => m.id) } },
      data: { seenAt: new Date() },
    });
  }

  return {
    status: attempt.status,
    endedReason: attempt.endedReason,
    violationCount: attempt.violationCount,
    maxViolations: exam.maxViolations,
    currentQuestionIndex: attempt.currentQuestionIndex,
    questionSecondsLeft: attempt.status === "IN_PROGRESS" ? questionSecondsLeft(attempt, exam) : null,
    secondsLeft: attempt.status === "IN_PROGRESS" ? overallSecondsLeft(attempt, exam) : null,
    messages,
  };
}

/** The student's most recent finished attempt, for the result page. */
export async function getMyLatestResult(examId: string, studentId: string) {
  const exam = await prisma.exam.findUnique({
    where: { id: examId },
    // Essays are marked by the teacher, so the automatic score is out of the other questions.
    select: {
      id: true,
      title: true,
      maxAttempts: true,
      status: true,
      drawJson: true,
      reviewMode: true,
      _count: { select: { questions: { where: { type: { not: "ESSAY" } } } } },
    },
  });
  if (!exam) throw new ExamRuleError("Exam not found");
  const [latest, attemptCount] = await Promise.all([
    prisma.examAttempt.findFirst({
      where: { examId, studentId, archivedAt: null, status: { not: "IN_PROGRESS" } },
      orderBy: { startedAt: "desc" },
    }),
    prisma.examAttempt.count({ where: { examId, studentId, archivedAt: null } }),
  ]);
  // Combined exams: out of the questions this student's attempt drew.
  const totalQuestions =
    exam.drawJson && latest
      ? (await attemptQuestions(exam, latest.randomSeed)).filter((q) => q.type !== "ESSAY").length
      : exam._count.questions;
  return {
    examTitle: exam.title,
    totalQuestions,
    canRetake: exam.status === "OPEN" && (exam.maxAttempts <= 0 || attemptCount < exam.maxAttempts),
    attemptCount,
    /** Null when the marked paper can be shown; otherwise why not (yet). */
    reviewBlocked: reviewBlocked(exam),
    latest: latest && {
      status: latest.status,
      endedReason: latest.endedReason,
      scorePoints: latest.scorePoints,
      scorePercent: latest.scorePercent,
      passed: latest.passed,
      violationCount: latest.violationCount,
      submittedAt: latest.submittedAt,
    },
  };
}

function safeJsonParse(val: string | null) {
  if (!val) return null;
  try {
    return JSON.parse(val);
  } catch {
    return val;
  }
}

export async function getLiveProctoringData(examId: string) {
  const exam = await prisma.exam.findUnique({
    where: { id: examId },
    include: {
      questions: {
        select: { id: true, prompt: true, order: true, group: true },
        orderBy: { order: "asc" },
      },
    },
  });
  if (!exam) throw new ExamRuleError("Exam not found");
  // Every attempt has this many questions (combined exams draw a set number per chapter).
  const totalQuestions = drawnCount(exam.questions, exam.drawJson);

  // The course's class list, room by room, ก–ฮ within a room (the sign-in sheet order).
  const studentSelect = {
    id: true,
    fullName: true,
    firstName: true,
    lastName: true,
    email: true,
    studentCode: true,
    section: true,
    seatNo: true,
    faculty: true,
    major: true,
    avatarUrl: true,
  } as const;
  const enrolledStudents = await prisma.enrollment.findMany({
    where: { courseId: exam.courseId },
    select: { student: { select: studentSelect } },
  });
  const sectionRank = (s: string | null) => (s ? s : "￿");
  // Only the rooms assigned to this exam (all rooms when none are set).
  const studentsList = (
    enrolledStudents.length > 0
      ? enrolledStudents.map((e) => e.student)
      : await prisma.user.findMany({ where: { role: "STUDENT" }, select: studentSelect })
  )
    .filter((s) => roomAllowed(exam, s.section))
    .sort((a, b) => sectionRank(a.section).localeCompare(sectionRank(b.section)) || bySeat(a, b));
  const seatInSection = new Map<string, number>();
  const perSection = new Map<string, number>();
  for (const s of studentsList) {
    const n = (perSection.get(s.section ?? "") ?? 0) + 1;
    perSection.set(s.section ?? "", n);
    seatInSection.set(s.id, s.seatNo ?? n);
  }

  // Close out attempts whose time ran out while nobody had the exam open
  // (e.g. the student closed the browser), so the monitor doesn't show them running forever.
  const running = await prisma.examAttempt.findMany({ where: { examId, status: "IN_PROGRESS", archivedAt: null } });
  for (const a of running) await applyQuestionTimeout(a, exam, totalQuestions);

  // The attempts that count (reset ones are kept for the gradebook only).
  // Oldest first, so the Map below keeps each student's latest attempt.
  const attempts = await prisma.examAttempt.findMany({
    where: { examId, archivedAt: null },
    orderBy: { startedAt: "asc" },
    include: {
      answers: {
        select: {
          questionId: true,
          isCorrect: true,
          answeredAt: true,
        },
      },
      violations: {
        orderBy: { occurredAt: "desc" },
      },
    },
  });

  const attemptsByStudent = new Map(attempts.map((a) => [a.studentId, a]));
  const attemptCountByStudent = new Map<string, number>();
  for (const a of attempts) attemptCountByStudent.set(a.studentId, (attemptCountByStudent.get(a.studentId) ?? 0) + 1);

  const studentData = studentsList.map((student) => {
    const attempt = attemptsByStudent.get(student.id);

    return {
      studentId: student.id,
      fullName: student.fullName,
      email: student.email,
      studentCode: student.studentCode || "-",
      section: student.section,
      seatNumber: seatInSection.get(student.id) ?? null,
      faculty: student.faculty || "-",
      major: student.major || "-",
      avatarUrl: student.avatarUrl,
      status: attempt ? attempt.status : "NOT_STARTED",
      attemptCount: attemptCountByStudent.get(student.id) ?? 0,
      endedReason: attempt?.endedReason ?? null,
      questionSecondsLeft:
        attempt && attempt.status === "IN_PROGRESS" ? questionSecondsLeft(attempt, exam) : null,
      secondsLeft: attempt && attempt.status === "IN_PROGRESS" ? overallSecondsLeft(attempt, exam) : null,
      attemptId: attempt?.id ?? null,
      startedAt: attempt?.startedAt ?? null,
      submittedAt: attempt?.submittedAt ?? null,
      currentQuestionIndex: attempt ? attempt.currentQuestionIndex : 0,
      answeredCount: attempt ? attempt.answers.length : 0,
      totalQuestions,
      violationCount: attempt ? attempt.violationCount : 0,
      scorePoints: attempt?.scorePoints ?? null,
      scorePercent: attempt?.scorePercent ?? null,
      passed: attempt?.passed ?? null,
      violations: (attempt?.violations ?? []).map((v) => ({
        id: v.id,
        type: v.type,
        occurredAt: v.occurredAt,
        detail: safeJsonParse(v.detail),
      })),
    };
  });

  // Flat recent violations across students for live ticker/feed
  const recentViolations: Array<{
    id: string;
    studentName: string;
    studentCode: string;
    type: string;
    occurredAt: Date;
    questionNumber: number;
    detail: any;
  }> = [];

  for (const s of studentData) {
    for (const v of s.violations) {
      const qNum =
        v.detail && typeof v.detail.questionIndex === "number"
          ? v.detail.questionIndex + 1
          : s.currentQuestionIndex + 1;

      recentViolations.push({
        id: v.id,
        studentName: s.fullName,
        studentCode: s.studentCode,
        type: v.type,
        occurredAt: v.occurredAt,
        questionNumber: qNum,
        detail: v.detail,
      });
    }
  }

  recentViolations.sort(
    (a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime()
  );

  return {
    exam: {
      id: exam.id,
      timePerQuestionSeconds: exam.timePerQuestionSeconds,
      title: exam.title,
      totalQuestions,
      durationMinutes: exam.durationMinutes,
      maxViolations: exam.maxViolations,
      status: exam.status,
      isHidden: exam.isHidden,
      reviewMode: exam.reviewMode,
      sections: readSections(exam.sections),
      courseId: exam.courseId,
    },
    students: studentData,
    recentViolations: recentViolations.slice(0, 50),
    summary: {
      totalStudents: studentsList.length,
      inProgress: studentData.filter((s) => s.status === "IN_PROGRESS").length,
      submitted: studentData.filter((s) => s.status === "SUBMITTED" || s.status === "AUTO_SUBMITTED").length,
      autoSubmitted: studentData.filter((s) => s.status === "AUTO_SUBMITTED").length,
      notStarted: studentData.filter((s) => s.status === "NOT_STARTED").length,
      violatorCount: studentData.filter((s) => s.violationCount > 0).length,
    },
  };
}
