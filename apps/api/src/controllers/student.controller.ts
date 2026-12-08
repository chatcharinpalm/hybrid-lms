import type { Request, Response } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../prisma";
import { bySeat, generateAccessCode } from "../utils/roster";
import { programOf, readSections, writeSections } from "../services/examRooms";

/**
 * The class lists, one per room, ก–ฮ — with each student's access code, for
 * printing the sign-in sheet and the code slips handed out after signing.
 */
export async function getRoster(_req: Request, res: Response) {
  const students = await prisma.user.findMany({
    where: { role: "STUDENT", section: { not: null } },
    select: { id: true, firstName: true, lastName: true, fullName: true, studentCode: true, section: true, accessCode: true, seatNo: true },
  });
  const sections = [...new Set(students.map((s) => s.section!))].sort();
  return res.json({
    sections: sections.map((name) => ({
      name,
      students: students
        .filter((s) => s.section === name)
        .sort(bySeat)
        .map((s, i) => ({
          id: s.id,
          seatNumber: s.seatNo ?? i + 1,
          studentCode: s.studentCode,
          fullName: s.fullName,
          accessCode: s.accessCode,
        })),
    })),
  });
}

/** For the login page (no sign-in): the programmes students pick from, each with its rooms. */
export async function listPrograms(_req: Request, res: Response) {
  const rows = await prisma.user.findMany({
    where: { role: "STUDENT", isActive: true, section: { not: null } },
    select: { section: true },
    distinct: ["section"],
  });
  const programs = new Map<string, string[]>();
  for (const r of rows) {
    const code = programOf(r.section);
    if (code) programs.set(code, [...(programs.get(code) ?? []), r.section!].sort());
  }
  return res.json([...programs].sort(([a], [b]) => a.localeCompare(b)).map(([code, rooms]) => ({ code, rooms })));
}

export async function getMe(req: Request, res: Response) {
  const me = await prisma.user.findUnique({
    where: { id: req.user!.id },
    select: { fullName: true, studentCode: true, section: true },
  });
  return res.json(me);
}

async function issueCode(studentId: string) {
  const accessCode = generateAccessCode();
  await prisma.user.update({
    where: { id: studentId },
    data: { accessCode, passwordHash: await bcrypt.hash(accessCode, 10) },
  });
  return accessCode;
}

/** New code for one student (e.g. a lost slip); the old one stops working at once. */
export async function regenerateCode(req: Request, res: Response) {
  const student = await prisma.user.findFirst({ where: { id: req.params.studentId, role: "STUDENT" } });
  if (!student) return res.status(404).json({ error: "ไม่พบนักศึกษา" });
  const accessCode = await issueCode(student.id);
  await prisma.auditLog.create({
    data: { actorId: req.user!.id, action: "STUDENT_CODE_RESET", entity: "User", entityId: student.id },
  });
  return res.json({ accessCode });
}

/**
 * New codes for a whole room — before each exam, so slips handed out last
 * time (or to someone who then left) no longer get anyone in.
 */
export async function regenerateSectionCodes(req: Request, res: Response) {
  const { section } = z.object({ section: z.string().min(1) }).parse(req.body);
  const students = await prisma.user.findMany({ where: { role: "STUDENT", section }, select: { id: true } });
  for (const s of students) await issueCode(s.id);
  await prisma.auditLog.create({
    data: {
      actorId: req.user!.id,
      action: "SECTION_CODES_RESET",
      entity: "Section",
      metadata: JSON.stringify({ section, count: students.length }),
    },
  });
  return res.json({ count: students.length });
}

/**
 * Renames a room, e.g. "CED 1 DE-RA" → "CED 1 DE-RA 69", so next year's intake of the same
 * programme is not mixed up with this year's. Moves every student of the room and every exam
 * set for it to the new name in one go. The first word (the programme) must stay the same.
 */
export async function renameSection(req: Request, res: Response) {
  const body = z
    .object({ from: z.string().trim().min(1).max(64), to: z.string().trim().min(1).max(64) })
    .parse(req.body);
  const to = body.to.replace(/\s+/g, " ");
  if (to === body.from) return res.json({ students: 0, exams: 0, name: to });
  if (programOf(to) !== programOf(body.from)) {
    return res.status(400).json({ error: `คำแรกต้องเป็นสาขาเดิม (${programOf(body.from)}) เพื่อให้นักศึกษายังอยู่สาขาเดิม` });
  }
  const [has, taken] = await Promise.all([
    prisma.user.count({ where: { role: "STUDENT", section: body.from } }),
    prisma.user.count({ where: { role: "STUDENT", section: to } }),
  ]);
  if (!has) return res.status(404).json({ error: "ไม่พบห้องนี้" });
  if (taken) return res.status(409).json({ error: `มีห้องชื่อ "${to}" อยู่แล้ว ตั้งชื่ออื่นเพื่อไม่ให้รายชื่อปนกัน` });

  // Exams that name the room (its JSON list holds the quoted name).
  const exams = await prisma.exam.findMany({
    where: { sections: { contains: JSON.stringify(body.from) } },
    select: { id: true, sections: true },
  });
  const result = await prisma.$transaction([
    prisma.user.updateMany({ where: { role: "STUDENT", section: body.from }, data: { section: to } }),
    ...exams.map((e) =>
      prisma.exam.update({
        where: { id: e.id },
        data: { sections: writeSections((readSections(e.sections) ?? []).map((s) => (s === body.from ? to : s))) },
      })
    ),
    prisma.auditLog.create({
      data: {
        actorId: req.user!.id,
        action: "SECTION_RENAMED",
        entity: "Section",
        metadata: JSON.stringify({ from: body.from, to, exams: exams.length }),
      },
    }),
  ]);
  return res.json({ students: result[0].count, exams: exams.length, name: to });
}