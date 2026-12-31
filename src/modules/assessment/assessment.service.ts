import { prisma } from '../../lib/prisma';
import {
  enumBody,
  enumDifficulty,
  formatDate,
  serializeAttemptResult,
  serializeExam,
  serializeQuestion,
} from '../../utils/serializers';
import { SettingsService } from '../content/content.service';

const questionInclude = {
  subject: true,
  classLevels: { include: { classLevel: true } },
} as const;

const examInclude = {
  questions: {
    orderBy: { order: 'asc' as const },
    include: { question: { include: questionInclude } },
  },
} as const;

const parseKind = (value: unknown, fallback: 'PRACTICE' | 'PAST' = 'PRACTICE'): 'PRACTICE' | 'PAST' => {
  const raw = String(value ?? '').trim().toUpperCase();
  if (raw === 'PRACTICE' || raw === 'PAST') return raw;
  return fallback;
};

type ContentStatusValue = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';

const parseStatus = (value: unknown, fallback: ContentStatusValue = 'PUBLISHED'): ContentStatusValue => {
  const raw = String(value ?? '').trim().toUpperCase();
  if (raw === 'DRAFT' || raw === 'PUBLISHED' || raw === 'ARCHIVED') return raw;
  return fallback;
};

const resolveSubjectId = async (input: any, fallbackId?: string) => {
  if (input?.subjectId) {
    const subject = await prisma.subject.findUnique({ where: { id: String(input.subjectId) } });
    if (!subject) throw { status: 400, message: 'Selected subject was not found.' };
    return subject.id;
  }
  if (input?.subjectSlug) {
    const subject = await prisma.subject.findUnique({ where: { slug: String(input.subjectSlug) } });
    if (!subject) throw { status: 400, message: 'Selected subject was not found.' };
    return subject.id;
  }
  if (fallbackId) return fallbackId;
  throw { status: 400, message: 'Please choose a subject.' };
};

const resolveClassIds = async (input: unknown): Promise<string[]> => {
  const slugs = Array.isArray(input)
    ? input.map((v) => String(v ?? '').trim()).filter(Boolean)
    : [];
  if (slugs.length === 0) return [];
  const rows = await prisma.classLevel.findMany({
    where: { slug: { in: slugs } },
    select: { id: true },
  });
  if (rows.length !== new Set(slugs).size) {
    throw { status: 400, message: 'One or more selected classes were not found.' };
  }
  return rows.map((row) => row.id);
};

const normalizeOptions = (options: unknown): string[] => {
  if (!Array.isArray(options)) throw { status: 400, message: 'Question options must be a list.' };
  const cleaned = options.map((option) => String(option ?? '').trim());
  if (cleaned.length < 2 || cleaned.length > 6) {
    throw { status: 400, message: 'A question needs between 2 and 6 options.' };
  }
  if (cleaned.some((option) => !option)) {
    throw { status: 400, message: 'Options cannot be empty.' };
  }
  return cleaned;
};

const normalizeQuestionPayload = (input: any, existing?: any) => {
  const kind = parseKind(input?.kind ?? existing?.kind, existing?.kind ?? 'PRACTICE');
  const questionText = String(input?.question ?? existing?.question ?? '').trim();
  if (questionText.length < 2) throw { status: 400, message: 'Question text is required.' };
  const options = normalizeOptions(input?.options ?? (Array.isArray(existing?.options) ? existing.options : []));
  const answerIndex = Math.round(Number(input?.answerIndex ?? existing?.answerIndex));
  if (!Number.isInteger(answerIndex) || answerIndex < 0 || answerIndex >= options.length) {
    throw { status: 400, message: 'Choose the correct answer option.' };
  }
  let examBody: any = input?.examBody !== undefined ? (input.examBody ? enumBody(input.examBody) : null) : existing?.examBody ?? null;
  let examYear: number | null =
    input?.examYear !== undefined
      ? input.examYear === null || input.examYear === ''
        ? null
        : Number(input.examYear)
      : existing?.examYear ?? null;
  if (examYear !== null) {
    if (!Number.isInteger(examYear) || examYear < 1990 || examYear > 2100) {
      throw { status: 400, message: 'Exam year must be between 1990 and 2100.' };
    }
  }
  if (kind === 'PAST') {
    if (!examBody || examBody === 'SCHOOL') {
      throw { status: 400, message: 'Past questions need an exam body: JAMB, WAEC, NECO or BECE.' };
    }
    if (!examYear) throw { status: 400, message: 'Past questions need an exam year.' };
  }
  if (examBody && !examYear) {
    throw { status: 400, message: 'Add the exam year for an exam-body question.' };
  }
  if (!examBody) examYear = null;
  return {
    kind,
    topic: String(input?.topic ?? existing?.topic ?? '').trim().slice(0, 120),
    question: questionText,
    options,
    answerIndex,
    explanation: String(input?.explanation ?? existing?.explanation ?? '').trim(),
    difficulty: input?.difficulty !== undefined ? enumDifficulty(input.difficulty) : existing?.difficulty ?? 'MEDIUM',
    examBody,
    examYear,
    status: parseStatus(input?.status, existing?.status ?? 'PUBLISHED'),
  };
};

const examBodyValues = ['JAMB', 'WAEC', 'NECO', 'BECE', 'SCHOOL'] as const;

export const QuestionsService = {
  async list(query: any = {}) {
    const where: any = {};
    if (query.kind) {
      const raw = String(query.kind).toUpperCase();
      if (raw === 'PRACTICE' || raw === 'PAST') where.kind = raw;
    }
    if (query.subject) where.subject = { slug: String(query.subject) };
    if (query.classSlug) where.classLevels = { some: { classLevel: { slug: String(query.classSlug) } } };
    if (query.examBody) where.examBody = enumBody(query.examBody);
    if (query.year) where.examYear = Number(query.year) || undefined;
    if (query.status) {
      const raw = String(query.status).toUpperCase();
      if (['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(raw)) where.status = raw;
    }
    const q = String(query.q ?? '').trim();
    if (q) {
      where.OR = [
        { question: { contains: q, mode: 'insensitive' } },
        { topic: { contains: q, mode: 'insensitive' } },
      ];
    }
    const rows = await prisma.question.findMany({
      where,
      include: questionInclude,
      orderBy: [{ updatedAt: 'desc' }],
      take: 500,
    });
    return rows.map((row) => serializeQuestion(row, { includeAnswer: true }));
  },

  async get(id: string) {
    const row = await prisma.question.findUnique({ where: { id }, include: questionInclude });
    if (!row) throw { status: 404, message: 'Question not found.' };
    return serializeQuestion(row, { includeAnswer: true });
  },

  async create(input: any) {
    const subjectId = await resolveSubjectId(input);
    const classIds = await resolveClassIds(input?.classSlugs);
    const payload = normalizeQuestionPayload(input);
    const row = await prisma.question.create({
      data: {
        ...payload,
        subjectId,
        classLevels: { create: classIds.map((classLevelId) => ({ classLevelId })) },
      },
      include: questionInclude,
    });
    return serializeQuestion(row, { includeAnswer: true });
  },

  async update(id: string, input: any) {
    const existing = await prisma.question.findUnique({ where: { id } });
    if (!existing) throw { status: 404, message: 'Question not found.' };
    const payload = normalizeQuestionPayload(input, existing);
    const subjectId =
      input?.subjectId !== undefined || input?.subjectSlug !== undefined
        ? await resolveSubjectId(input)
        : existing.subjectId;
    const classIds = input?.classSlugs !== undefined ? await resolveClassIds(input.classSlugs) : null;
    await prisma.$transaction(async (tx) => {
      await tx.question.update({ where: { id }, data: { ...payload, subjectId } });
      if (classIds) {
        await tx.questionClassLevel.deleteMany({ where: { questionId: id } });
        if (classIds.length) {
          await tx.questionClassLevel.createMany({
            data: classIds.map((classLevelId) => ({ questionId: id, classLevelId })),
          });
        }
      }
    });
    const fresh = await prisma.question.findUnique({ where: { id }, include: questionInclude });
    return serializeQuestion(fresh, { includeAnswer: true });
  },

  async remove(id: string) {
    const existing = await prisma.question.findUnique({ where: { id } });
    if (!existing) throw { status: 404, message: 'Question not found.' };
    await prisma.question.delete({ where: { id } });
    return { deleted: true };
  },
};

export const PracticeAdminService = {
  async listExams(query: any = {}) {
    const where: any = {};
    if (query.status) {
      const raw = String(query.status).toUpperCase();
      if (['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(raw)) where.status = raw;
    }
    const q = String(query.q ?? '').trim();
    if (q) where.title = { contains: q, mode: 'insensitive' };
    const rows = await prisma.practiceExam.findMany({
      where,
      include: examInclude,
      orderBy: { updatedAt: 'desc' },
    });
    return rows.map((row) => serializeExam(row));
  },

  async getExam(id: string) {
    const row = await prisma.practiceExam.findUnique({ where: { id }, include: examInclude });
    if (!row) throw { status: 404, message: 'Practice set not found.' };
    return serializeExam(row, { includeQuestions: true, includeAnswers: true });
  },

  async createExam(input: any) {
    const title = String(input?.title ?? '').trim();
    if (!title) throw { status: 400, message: 'Practice set title is required.' };
    const body = (() => {
      const raw = String(input?.body ?? 'SCHOOL').trim().toUpperCase();
      return (examBodyValues as readonly string[]).includes(raw) ? raw : 'SCHOOL';
    })();
    const questionIds: string[] = Array.from(
      new Set(
        (Array.isArray(input?.questionIds) ? input.questionIds : []).map((id: any) => String(id)),
      ),
    ) as string[];
    if (questionIds.length > 0) {
      const count = await prisma.question.count({ where: { id: { in: questionIds } } });
      if (count !== questionIds.length) throw { status: 400, message: 'One or more selected questions were not found.' };
    }
    const status = parseStatus(input?.status, 'DRAFT');
    const exam = await prisma.practiceExam.create({
      data: {
        title,
        body: body as any,
        description: String(input?.description ?? '').trim(),
        durationMins: Math.min(600, Math.max(1, Math.round(Number(input?.durationMins) || 10))),
        difficulty: enumDifficulty(input?.difficulty) as any,
        passMark: Math.min(100, Math.max(0, Math.round(Number(input?.passMark) || 50))),
        status,
        questions: {
          create: questionIds.map((questionId, index) => ({ questionId, order: index })),
        },
      },
      include: examInclude,
    });
    return serializeExam(exam, { includeQuestions: true, includeAnswers: true });
  },

  async updateExam(id: string, input: any) {
    const existing = await prisma.practiceExam.findUnique({ where: { id } });
    if (!existing) throw { status: 404, message: 'Practice set not found.' };
    const data: any = {};
    if (input?.title !== undefined) {
      const title = String(input.title).trim();
      if (!title) throw { status: 400, message: 'Practice set title is required.' };
      data.title = title;
    }
    if (input?.body !== undefined) {
      const raw = String(input.body).trim().toUpperCase();
      if ((examBodyValues as readonly string[]).includes(raw)) data.body = raw;
    }
    if (input?.description !== undefined) data.description = String(input.description).trim();
    if (input?.durationMins !== undefined) {
      data.durationMins = Math.min(600, Math.max(1, Math.round(Number(input.durationMins) || existing.durationMins)));
    }
    if (input?.difficulty !== undefined) data.difficulty = enumDifficulty(input.difficulty);
    if (input?.passMark !== undefined) {
      data.passMark = Math.min(100, Math.max(0, Math.round(Number(input.passMark) || 50)));
    }
    if (input?.status !== undefined) data.status = parseStatus(input.status, existing.status);

    let questionIds: string[] | null = null;
    if (input?.questionIds !== undefined) {
      questionIds = Array.from(
        new Set((Array.isArray(input.questionIds) ? input.questionIds : []).map((qid: any) => String(qid))),
      ) as string[];
      if (questionIds.length > 0) {
        const count = await prisma.question.count({ where: { id: { in: questionIds } } });
        if (count !== questionIds.length) throw { status: 400, message: 'One or more selected questions were not found.' };
      }
    }
    await prisma.$transaction(async (tx) => {
      if (Object.keys(data).length > 0) await tx.practiceExam.update({ where: { id }, data });
      if (questionIds) {
        await tx.practiceExamQuestion.deleteMany({ where: { examId: id } });
        if (questionIds.length) {
          await tx.practiceExamQuestion.createMany({
            data: questionIds.map((questionId, index) => ({ examId: id, questionId, order: index })),
          });
        }
      }
    });
    return this.getExam(id);
  },

  async removeExam(id: string) {
    const existing = await prisma.practiceExam.findUnique({ where: { id } });
    if (!existing) throw { status: 404, message: 'Practice set not found.' };
    await prisma.practiceExam.delete({ where: { id } });
    return { deleted: true };
  },

  /** Lightweight question picker for the practice-set builder. */
  async questionOptions() {
    const rows = await prisma.question.findMany({
      where: { status: 'PUBLISHED' },
      include: questionInclude,
      orderBy: { updatedAt: 'desc' },
      take: 500,
    });
    return rows.map((row) => {
      const full = serializeQuestion(row, { includeAnswer: false });
      return {
        id: full.id,
        kind: full.kind,
        subjectSlug: full.subjectSlug,
        subjectName: full.subjectName,
        classSlugs: full.classSlugs,
        topic: full.topic,
        question: full.question,
        difficulty: full.difficulty,
        examBody: full.examBody,
        examYear: full.examYear,
      };
    });
  },

  async listAttempts(query: any = {}) {
    const where: any = {};
    if (query.examId) where.examId = String(query.examId);
    if (query.studentId) where.userId = String(query.studentId);
    const rows = await prisma.practiceAttempt.findMany({
      where,
      include: { exam: true, user: { include: { classLevel: true } } },
      orderBy: { submittedAt: 'desc' },
      take: 250,
    });
    return rows.map((row) => ({
      id: row.id,
      examId: row.examId,
      examTitle: row.exam?.title ?? 'CBT Practice',
      examBody: row.exam?.body ?? 'SCHOOL',
      studentId: row.userId,
      studentName: row.user?.name ?? 'Guest',
      studentEmail: row.user?.email ?? '',
      className: row.user?.classLevel?.name ?? null,
      score: row.score,
      total: row.total,
      percent: row.percent,
      timeSpentSec: row.timeSpentSec,
      xpEarned: row.xpEarned,
      submittedAt: row.submittedAt,
      date: formatDate(row.submittedAt),
    }));
  },
};

/**
 * Server-side grading for a practice CBT. Correct answers never leave the
 * server before submission, and XP is computed from server settings.
 */
export const gradePracticeAttempt = async (
  examId: string,
  raw: { answers?: unknown; timeSpentSec?: unknown },
  userId?: string | null,
) => {
  const exam = await prisma.practiceExam.findUnique({ where: { id: examId }, include: examInclude });
  if (!exam || exam.status !== 'PUBLISHED') throw { status: 404, message: 'Practice set not found.' };
  const links = exam.questions;
  const questions = links.map((link) => link.question).filter(Boolean);
  if (questions.length === 0) throw { status: 400, message: 'This practice set has no questions yet.' };

  const rawAnswers = (raw?.answers && typeof raw.answers === 'object' ? raw.answers : {}) as Record<string, unknown>;
  const answers: Record<string, number> = {};
  for (const question of questions) {
    const value = Number(rawAnswers[question.id]);
    if (Number.isInteger(value) && value >= 0 && value < (Array.isArray(question.options) ? question.options.length : 0)) {
      answers[question.id] = value;
    }
  }
  const score = questions.reduce((sum, question) => sum + (answers[question.id] === question.answerIndex ? 1 : 0), 0);
  const total = questions.length;
  const percent = total ? Math.round((score / total) * 100) : 0;
  const maxTime = exam.durationMins * 60;
  const timeSpentSec = Math.min(maxTime, Math.max(0, Math.round(Number(raw?.timeSpentSec) || 0)));

  const settings = await SettingsService.get();
  const xpEarned =
    score * (settings.xp.correctAnswer ?? 25) + (percent >= 70 ? settings.xp.passBonus ?? 50 : 0);

  let attemptId = `guest-${Date.now()}`;
  let saved = false;
  if (userId) {
    const attempt = await prisma.practiceAttempt.create({
      data: {
        examId: exam.id,
        userId,
        score,
        total,
        percent,
        timeSpentSec,
        answers,
        xpEarned,
      },
    });
    await prisma.practiceExam.update({
      where: { id: exam.id },
      data: { attemptsCount: { increment: 1 } },
    });
    attemptId = attempt.id;
    saved = true;
  }

  return {
    id: attemptId,
    examId: exam.id,
    examTitle: exam.title,
    score,
    total,
    percent,
    timeSpentSec,
    date: formatDate(new Date()),
    answers,
    xpEarned,
    saved,
    questions: questions.map((question) => ({
      ...serializeQuestion(question, { includeAnswer: true }),
      chosen: answers[question.id] ?? null,
    })),
  };
};

export const attemptToReview = async (attempt: any) => {
  const exam = await prisma.practiceExam.findUnique({
    where: { id: attempt.examId },
    include: examInclude,
  });
  const questions = (exam?.questions ?? []).map((link) => link.question).filter(Boolean);
  return serializeAttemptResult(attempt, questions, exam?.title);
};
