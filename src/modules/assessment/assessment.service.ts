import { randomBytes } from 'node:crypto';
import { prisma } from '../../lib/prisma';
import { uniqueSlug } from '../../utils/slug';
import {
  displayQuestionType,
  enumBody,
  enumDifficulty,
  enumQuestionType,
  formatDate,
  serializeAttemptResult,
  serializeCbtQuestion,
  serializeExam,
  serializeExamType,
  serializeExamYear,
  serializeQuestion,
  serializeSubject,
} from '../../utils/serializers';
import { resolveTopicId, SettingsService } from '../content/content.service';
import {
  pagedMeta,
  parsePaging,
  slicePaged,
  wantsPagination,
  type PagedResult,
} from '../../utils/pagination';

const questionInclude = {
  subject: true,
  examType: true,
  examYear: true,
  topic: true,
} as const;

const examInclude = {
  questions: {
    orderBy: { order: 'asc' as const },
    include: { question: { include: questionInclude } },
  },
} as const;

const examTypeInclude = {
  years: {
    orderBy: { year: 'asc' as const },
    include: { _count: { select: { questions: true } } },
  },
  _count: { select: { questions: true } },
} as const;

type ContentStatusValue = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';

const parseStatus = (value: unknown, fallback: ContentStatusValue = 'PUBLISHED'): ContentStatusValue => {
  const raw = String(value ?? '').trim().toUpperCase();
  if (raw === 'DRAFT' || raw === 'PUBLISHED' || raw === 'ARCHIVED') return raw;
  return fallback;
};

const toInt = (value: unknown, fallback: number, min = 0, max = 100000) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
};

export interface SimulatorConfig {
  subjectCount?: number;
  mandatorySubjectSlugs?: string[];
  questionsPerSubject?: number;
  durationMins?: number;
  instructions?: string;
}

const sanitizeSimulatorConfig = (value: unknown): SimulatorConfig | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    if (typeof value === 'string' && value.trim()) {
      try {
        return sanitizeSimulatorConfig(JSON.parse(value));
      } catch {
        return null;
      }
    }
    return null;
  }
  const raw = value as Record<string, unknown>;
  const out: SimulatorConfig = {};
  if (raw.subjectCount !== undefined && raw.subjectCount !== null && raw.subjectCount !== '') {
    out.subjectCount = toInt(raw.subjectCount, 4, 1, 20);
  }
  if (Array.isArray(raw.mandatorySubjectSlugs)) {
    out.mandatorySubjectSlugs = raw.mandatorySubjectSlugs
      .map((item) => String(item ?? '').trim().toLowerCase())
      .filter(Boolean)
      .slice(0, 10);
  }
  if (raw.questionsPerSubject !== undefined && raw.questionsPerSubject !== null && raw.questionsPerSubject !== '') {
    out.questionsPerSubject = toInt(raw.questionsPerSubject, 40, 1, 200);
  }
  if (raw.durationMins !== undefined && raw.durationMins !== null && raw.durationMins !== '') {
    out.durationMins = toInt(raw.durationMins, 120, 5, 600);
  }
  if (raw.instructions !== undefined) {
    out.instructions = String(raw.instructions ?? '').trim().slice(0, 6000);
  }
  return Object.keys(out).length ? out : null;
};

const sanitizeIcon = (value: unknown, fallback: string) => {
  const raw = String(value ?? '').trim().toLowerCase();
  return /^[a-z0-9-]{2,40}$/.test(raw) ? raw : fallback;
};

const sanitizeOptionalUrl = (value: unknown): string | null => {
  if (value === undefined || value === null || value === '') return null;
  const url = String(value).trim();
  if (!url) return null;
  if (/^data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/=]+$/i.test(url)) {
    if (url.length > 2_000_000) throw { status: 400, message: 'Diagram image is too large (max ~1.5 MB).' };
    return url;
  }
  if (/^(https?:|\/)/i.test(url)) return url.slice(0, 800);
  throw { status: 400, message: 'Image URL must start with http(s)://, / or be an uploaded image.' };
};

const resolveSubject = async (input: any) => {
  if (input?.subjectId) {
    const subject = await prisma.subject.findUnique({ where: { id: String(input.subjectId) } });
    if (!subject) throw { status: 400, message: 'Selected subject was not found.' };
    return subject;
  }
  if (input?.subjectSlug) {
    const subject = await prisma.subject.findUnique({ where: { slug: String(input.subjectSlug) } });
    if (!subject) throw { status: 400, message: 'Selected subject was not found.' };
    return subject;
  }
  throw { status: 400, message: 'Please choose a subject.' };
};

const resolveExamType = async (value: unknown) => {
  const raw = String(value ?? '').trim();
  if (!raw) throw { status: 400, message: 'Choose an exam type.' };
  const examType = await prisma.examType.findFirst({
    where: { OR: [{ id: raw }, { slug: raw.toLowerCase() }] },
  });
  if (!examType) throw { status: 400, message: 'Selected exam type was not found.' };
  return examType;
};

const resolveExamYear = async (input: any, examTypeId: string, existing?: any) => {
  const yearId = input?.examYearId ?? input?.yearId;
  if (yearId) {
    const row = await prisma.examYear.findUnique({ where: { id: String(yearId) } });
    if (!row || row.examTypeId !== examTypeId) {
      throw { status: 400, message: 'Selected exam year does not belong to this exam type.' };
    }
    return row;
  }
  if (input?.year !== undefined && input?.year !== null && input?.year !== '') {
    const year = Number(input.year);
    const row = await prisma.examYear.findUnique({
      where: { examTypeId_year: { examTypeId, year } },
    });
    if (!row) throw { status: 400, message: 'Selected exam year was not found.' };
    return row;
  }
  if (existing?.examYearId) {
    const row = await prisma.examYear.findUnique({ where: { id: existing.examYearId } });
    if (row) return row;
  }
  throw { status: 400, message: 'Choose an exam year.' };
};

// ─── Exam Types & Years ────────────────────────────────────────────────────────

export const ExamTypesService = {
  async list(query: any = {}) {
    const where: any = {};
    if (query.active !== undefined && query.active !== '') {
      where.isActive = String(query.active) === 'true' || query.active === true;
    }
    const rows = await prisma.examType.findMany({
      where,
      include: examTypeInclude,
      orderBy: [{ order: 'asc' }, { name: 'asc' }],
    });
    return rows.map(serializeExamType);
  },

  async get(id: string) {
    const row = await prisma.examType.findUnique({ where: { id }, include: examTypeInclude });
    if (!row) throw { status: 404, message: 'Exam type not found.' };
    return serializeExamType(row);
  },

  async create(input: any) {
    const name = String(input?.name ?? '').trim();
    if (!name) throw { status: 400, message: 'Exam type name is required.' };
    const slug = await uniqueSlug('examType', input?.slug || name);
    const row = await prisma.examType.create({
      data: {
        name,
        slug,
        description: String(input?.description ?? '').trim().slice(0, 600),
        icon: sanitizeIcon(input?.icon, 'graduation-cap'),
        order: toInt(input?.order, 0, 0, 999),
        isActive: input?.isActive === undefined ? true : Boolean(input.isActive),
        showOnHome: input?.showOnHome === undefined ? true : Boolean(input.showOnHome),
        simulatorConfig: (sanitizeSimulatorConfig(input?.simulatorConfig) ?? undefined) as any,
      },
      include: examTypeInclude,
    });
    return serializeExamType(row);
  },

  async update(id: string, input: any) {
    const existing = await prisma.examType.findUnique({ where: { id } });
    if (!existing) throw { status: 404, message: 'Exam type not found.' };
    const data: any = {};
    if (input?.name !== undefined) {
      const name = String(input.name).trim();
      if (!name) throw { status: 400, message: 'Exam type name is required.' };
      data.name = name;
    }
    if (input?.slug !== undefined && String(input.slug).trim() && String(input.slug).trim() !== existing.slug) {
      data.slug = await uniqueSlug('examType', input.slug, id);
    }
    if (input?.description !== undefined) data.description = String(input.description ?? '').trim().slice(0, 600);
    if (input?.icon !== undefined) data.icon = sanitizeIcon(input.icon, existing.icon ?? 'graduation-cap');
    if (input?.order !== undefined) data.order = toInt(input.order, existing.order, 0, 999);
    if (input?.isActive !== undefined) data.isActive = Boolean(input.isActive);
    if (input?.showOnHome !== undefined) data.showOnHome = Boolean(input.showOnHome);
    if (input?.simulatorConfig !== undefined) {
      data.simulatorConfig = (sanitizeSimulatorConfig(input.simulatorConfig) ?? null) as any;
    }
    const row = await prisma.examType.update({ where: { id }, data, include: examTypeInclude });
    return serializeExamType(row);
  },

  async remove(id: string) {
    const existing = await prisma.examType.findUnique({
      where: { id },
      include: { _count: { select: { questions: true, cbtSessions: true } } },
    });
    if (!existing) throw { status: 404, message: 'Exam type not found.' };
    if (existing._count.questions > 0) {
      throw { status: 409, message: 'This exam type still has questions. Delete or move them first.' };
    }
    if (existing._count.cbtSessions > 0) {
      throw { status: 409, message: 'This exam type has CBT attempt history and cannot be deleted.' };
    }
    await prisma.examType.delete({ where: { id } });
    return { deleted: true };
  },
};

export const ExamYearsService = {
  async list(examTypeId: string) {
    const examType = await prisma.examType.findUnique({ where: { id: examTypeId } });
    if (!examType) throw { status: 404, message: 'Exam type not found.' };
    const rows = await prisma.examYear.findMany({
      where: { examTypeId },
      include: { _count: { select: { questions: true } } },
      orderBy: { year: 'asc' },
    });
    return rows.map(serializeExamYear);
  },

  async add(examTypeId: string, input: any) {
    const examType = await prisma.examType.findUnique({ where: { id: examTypeId } });
    if (!examType) throw { status: 404, message: 'Exam type not found.' };
    const rawValues: unknown[] = Array.isArray(input?.years)
      ? input.years
      : Array.isArray(input)
        ? input
        : [input?.year ?? input?.value];
    const years = rawValues.map((raw) => {
      const text = String(raw ?? '').trim();
      if (!/^\d{4}$/.test(text)) {
        throw { status: 400, message: 'Exam years must be 4-digit numbers like 1978 or 2026.' };
      }
      const year = Number(text);
      if (year < 1900 || year > 2100) {
        throw { status: 400, message: 'Exam year must be between 1900 and 2100.' };
      }
      return year;
    });
    const unique = Array.from(new Set(years));
    if (unique.length === 0) throw { status: 400, message: 'Enter at least one exam year.' };

    const existing = await prisma.examYear.findMany({
      where: { examTypeId, year: { in: unique } },
      select: { year: true },
    });
    const existingSet = new Set(existing.map((row) => row.year));
    const toCreate = unique.filter((year) => !existingSet.has(year));
    if (toCreate.length) {
      await prisma.examYear.createMany({
        data: toCreate.map((year) => ({ examTypeId, year })),
        skipDuplicates: true,
      });
    }
    const rows = await prisma.examYear.findMany({
      where: { examTypeId, year: { in: unique } },
      include: { _count: { select: { questions: true } } },
      orderBy: { year: 'asc' },
    });
    return rows.map(serializeExamYear);
  },

  async remove(id: string) {
    const existing = await prisma.examYear.findUnique({
      where: { id },
      include: { _count: { select: { questions: true } } },
    });
    if (!existing) throw { status: 404, message: 'Exam year not found.' };
    if (existing._count.questions > 0) {
      throw { status: 409, message: 'This exam year still has questions. Delete or move them first.' };
    }
    await prisma.examYear.delete({ where: { id } });
    return { deleted: true };
  },
};

/** Current year in Africa/Lagos (WAT). */
export const lagosYear = (date: Date = new Date()): number => {
  try {
    return Number(
      new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Lagos', year: 'numeric' }).format(date),
    );
  } catch {
    return date.getFullYear();
  }
};

export const CronService = {
  /** Idempotently add the current year to every active exam type. */
  async ensureCurrentExamYear(date: Date = new Date()) {
    const year = lagosYear(date);
    const examTypes = await prisma.examType.findMany({
      where: { isActive: true },
      select: { id: true, slug: true, name: true },
    });
    const existing = await prisma.examYear.findMany({
      where: { year, examTypeId: { in: examTypes.map((item) => item.id) } },
      select: { examTypeId: true },
    });
    const existingSet = new Set(existing.map((row) => row.examTypeId));
    const toCreate = examTypes.filter((type) => !existingSet.has(type.id));
    if (toCreate.length) {
      await prisma.examYear.createMany({
        data: toCreate.map((type) => ({ examTypeId: type.id, year })),
        skipDuplicates: true,
      });
    }
    return { year, added: toCreate.map((type) => ({ examTypeId: type.id, slug: type.slug, name: type.name })) };
  },
};

// ─── Question Bank ─────────────────────────────────────────────────────────────

const normalizeOptions = (options: unknown): string[] => {
  if (!Array.isArray(options)) throw { status: 400, message: 'Question options must be a list.' };
  const cleaned = options.map((option) => String(option ?? '').trim());
  if (cleaned.length < 2 || cleaned.length > 6) {
    throw { status: 400, message: 'An objective question needs between 2 and 6 options.' };
  }
  if (cleaned.some((option) => !option)) {
    throw { status: 400, message: 'Options cannot be empty.' };
  }
  return cleaned;
};

const normalizeQuestionPayload = (input: any, examType: any, existing?: any) => {
  const questionText = String(input?.question ?? existing?.question ?? '').trim();
  if (questionText.length < 2) throw { status: 400, message: 'Question text is required.' };

  const questionType = enumQuestionType(input?.questionType ?? existing?.questionType);
  if (questionType !== 'OBJECTIVE' && examType.slug !== 'waec') {
    throw { status: 400, message: 'Theory and Practical questions are only available for WAEC.' };
  }

  let options: string[] = [];
  let answerIndex: number | null = null;
  let modelAnswer = String(input?.modelAnswer ?? existing?.modelAnswer ?? '').trim();

  if (questionType === 'OBJECTIVE') {
    options = normalizeOptions(input?.options ?? (Array.isArray(existing?.options) ? existing.options : []));
    const rawIndex = Math.round(Number(input?.answerIndex ?? input?.answer ?? existing?.answerIndex));
    if (!Number.isInteger(rawIndex) || rawIndex < 0 || rawIndex >= options.length) {
      throw { status: 400, message: 'Choose the correct answer option.' };
    }
    answerIndex = rawIndex;
    modelAnswer = '';
  } else {
    options = [];
    answerIndex = null;
  }

  return {
    questionType,
    question: questionText,
    options,
    answerIndex,
    modelAnswer,
    explanation: String(input?.explanation ?? existing?.explanation ?? '').trim(),
    diagramUrl:
      input?.diagramUrl !== undefined
        ? sanitizeOptionalUrl(input.diagramUrl)
        : existing?.diagramUrl ?? null,
    difficulty:
      input?.difficulty !== undefined
        ? enumDifficulty(input.difficulty)
        : existing?.difficulty ?? 'MEDIUM',
    status: parseStatus(input?.status, existing?.status ?? 'PUBLISHED'),
    order: input?.order !== undefined ? toInt(input.order, existing?.order ?? 0, 0, 9999) : existing?.order ?? 0,
  };
};

export const QuestionsService = {
  async list(query: any = {}) {
    const where: any = {};
    const examTypeValue = query.examTypeId ?? query.examType ?? query.examTypeSlug;
    if (examTypeValue) {
      const examType = await resolveExamType(examTypeValue);
      where.examTypeId = examType.id;
    }
    const yearValue = query.examYearId ?? query.yearId;
    if (yearValue) where.examYearId = String(yearValue);
    else if (query.year) {
      const yearNumber = Number(query.year);
      if (Number.isInteger(yearNumber)) where.examYear = { year: yearNumber };
    }
    const subjectValue = query.subjectId ?? query.subject ?? query.subjectSlug;
    if (subjectValue) {
      where.subject = { OR: [{ id: String(subjectValue) }, { slug: String(subjectValue) }] };
    }
    const typeRaw = String(query.questionType ?? '').toUpperCase();
    if (['OBJECTIVE', 'THEORY', 'PRACTICAL'].includes(typeRaw)) where.questionType = typeRaw;
    const difficultyRaw = String(query.difficulty ?? '').toUpperCase();
    if (['EASY', 'MEDIUM', 'HARD'].includes(difficultyRaw)) where.difficulty = difficultyRaw;
    const statusRaw = String(query.status ?? '').toUpperCase();
    if (['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(statusRaw)) where.status = statusRaw;
    if (query.topicId) where.topicId = String(query.topicId);
    else if (query.topic) where.topic = { name: { contains: String(query.topic), mode: 'insensitive' } };
    const q = String(query.q ?? '').trim();
    if (q) {
      where.OR = [
        { question: { contains: q, mode: 'insensitive' } },
        { explanation: { contains: q, mode: 'insensitive' } },
        { topic: { name: { contains: q, mode: 'insensitive' } } },
      ];
    }
    if (wantsPagination(query)) {
      const { page, limit, skip } = parsePaging(query);

      const [total, rows] = await Promise.all([
        prisma.question.count({ where }),
        prisma.question.findMany({
          where,
          include: questionInclude,
          orderBy: [{ examYear: { year: 'asc' } }, { order: 'asc' }, { createdAt: 'asc' }],
          skip,
          take: limit,
        }),
      ]);
      return {
        rows: rows.map((row) => serializeQuestion(row, { includeAnswer: true })),
        meta: pagedMeta(total, page, limit),
      } satisfies PagedResult<any>;
    }
    const rows = await prisma.question.findMany({
      where,
      include: questionInclude,
      orderBy: [{ examYear: { year: 'asc' } }, { order: 'asc' }, { createdAt: 'asc' }],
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
    const examType = await resolveExamType(input?.examTypeId ?? input?.examType ?? input?.examTypeSlug);
    const examYear = await resolveExamYear(input, examType.id);
    const subject = await resolveSubject(input);
    const payload = normalizeQuestionPayload(input, examType);
    const topicId = await resolveTopicId(input, subject.id);
    const row = await prisma.question.create({
      data: {
        ...payload,
        topicId,
        examTypeId: examType.id,
        examYearId: examYear.id,
        subjectId: subject.id,
      },
      include: questionInclude,
    });
    return serializeQuestion(row, { includeAnswer: true });
  },

  async update(id: string, input: any) {
    const existing = await prisma.question.findUnique({ where: { id }, include: questionInclude });
    if (!existing) throw { status: 404, message: 'Question not found.' };
    const examType =
      input?.examTypeId !== undefined || input?.examType !== undefined || input?.examTypeSlug !== undefined
        ? await resolveExamType(input.examTypeId ?? input.examType ?? input.examTypeSlug)
        : existing.examType;
    const examYear =
      input?.examYearId !== undefined || input?.yearId !== undefined || input?.year !== undefined
        ? await resolveExamYear(input, examType.id, existing)
        : await resolveExamYear({}, examType.id, existing);
    const subject =
      input?.subjectId !== undefined || input?.subjectSlug !== undefined
        ? await resolveSubject(input)
        : existing.subject;
    const payload = normalizeQuestionPayload(input, examType, existing);
    const topicId =
      input?.topicId !== undefined || input?.topic !== undefined
        ? await resolveTopicId(input, subject.id)
        : existing.topicId;
    const row = await prisma.question.update({
      where: { id },
      data: {
        ...payload,
        topicId,
        examTypeId: examType.id,
        examYearId: examYear.id,
        subjectId: subject.id,
      },
      include: questionInclude,
    });
    return serializeQuestion(row, { includeAnswer: true });
  },

  async remove(id: string) {
    const existing = await prisma.question.findUnique({ where: { id } });
    if (!existing) throw { status: 404, message: 'Question not found.' };
    await prisma.question.delete({ where: { id } });
    return { deleted: true };
  },

  async bulk(input: any) {
    const ids: string[] = Array.from(
      new Set((Array.isArray(input?.ids) ? input.ids : []).map((id: any) => String(id ?? '')).filter(Boolean)),
    );
    if (ids.length === 0) throw { status: 400, message: 'Select at least one question.' };
    if (ids.length > 200) throw { status: 400, message: 'Select 200 questions or fewer at a time.' };
    const action = String(input?.action ?? '').trim().toLowerCase();
    if (action === 'delete') {
      const succeeded: string[] = [];
      const failed: Array<{ id: string; message: string }> = [];
      for (const id of ids) {
        try {
          await this.remove(id);
          succeeded.push(id);
        } catch (err: any) {
          failed.push({ id, message: err?.message ?? 'Delete failed.' });
        }
      }
      return { succeeded, failed };
    }
    if (action === 'status') {
      const status = String(input?.status ?? '').trim().toUpperCase();
      if (!['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(status)) {
        throw { status: 400, message: 'Status must be DRAFT, PUBLISHED or ARCHIVED.' };
      }
      const res = await prisma.question.updateMany({ where: { id: { in: ids } }, data: { status: status as any } });
      return { succeeded: ids, failed: [], updated: res.count };
    }
    if (action === 'difficulty') {
      const difficulty = enumDifficulty(input?.difficulty);
      const res = await prisma.question.updateMany({ where: { id: { in: ids } }, data: { difficulty: difficulty as any } });
      return { succeeded: ids, failed: [], updated: res.count };
    }
    if (action === 'topic') {
      const rawTopic = input?.topicId;
      const topicId = rawTopic === null || rawTopic === '' ? null : String(rawTopic ?? '');
      const topic = topicId ? await prisma.topic.findUnique({ where: { id: topicId } }) : null;
      if (topicId && !topic) throw { status: 400, message: 'Selected topic was not found.' };
      const failed: Array<{ id: string; message: string }> = [];
      const succeeded: string[] = [];
      for (const id of ids) {
        const question = await prisma.question.findUnique({ where: { id }, select: { id: true, subjectId: true } });
        if (!question) {
          failed.push({ id, message: 'Question not found.' });
          continue;
        }
        if (topic && question.subjectId !== topic.subjectId) {
          failed.push({ id, message: 'Question belongs to a different subject than this topic.' });
          continue;
        }
        await prisma.question.update({ where: { id }, data: { topicId } });
        succeeded.push(id);
      }
      return { succeeded, failed };
    }
    throw { status: 400, message: 'Unsupported bulk action.' };
  },

  async bankSubjects(query: any = {}) {
    const examTypeId = String(query.examTypeId ?? query.examType ?? '');
    const examYearId = String(query.examYearId ?? query.yearId ?? '');
    const where: any = {};
    if (examTypeId) where.examTypeId = examTypeId;
    if (examYearId) where.examYearId = examYearId;
    const [subjects, grouped] = await Promise.all([
      prisma.subject.findMany({ orderBy: [{ order: 'asc' }, { name: 'asc' }] }),
      prisma.question.groupBy({
        by: ['subjectId'],
        where,
        _count: { _all: true },
      }),
    ]);
    const counts = new Map(grouped.map((row) => [row.subjectId, row._count._all]));
    return subjects.map((subject) => ({
      ...serializeSubject(subject),
      questionCount: counts.get(subject.id) ?? 0,
    }));
  },
};

// ─── Practice sets (legacy curated sets) ───────────────────────────────────────

const examBodyValues = ['JAMB', 'WAEC', 'NECO', 'BECE', 'SCHOOL'] as const;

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
        questionType: full.questionType,
        subjectSlug: full.subjectSlug,
        subjectName: full.subjectName,
        examTypeSlug: full.examTypeSlug,
        examTypeName: full.examTypeName,
        examYear: full.examYear,
        topic: full.topic,
        question: full.question,
        difficulty: full.difficulty,
      };
    });
  },

  async listAttempts(query: any = {}) {
    const wherePractice: any = {};
    if (query.examId) wherePractice.examId = String(query.examId);
    if (query.studentId) wherePractice.userId = String(query.studentId);
    const whereCbt: any = { status: { in: ['SUBMITTED', 'EXPIRED'] } };
    if (query.studentId) whereCbt.userId = String(query.studentId);

    const [practiceRows, cbtRows] = await Promise.all([
      prisma.practiceAttempt.findMany({
        where: wherePractice,
        include: { exam: true, user: true },
        orderBy: { submittedAt: 'desc' },
        take: 250,
      }),
      prisma.cbtSession.findMany({
        where: whereCbt,
        include: { examType: true, user: true },
        orderBy: { submittedAt: 'desc' },
        take: 250,
      }),
    ]);

    const practice = practiceRows.map((row) => ({
      id: row.id,
      kind: 'PRACTICE' as const,
      examId: row.examId,
      cbtSessionId: null as string | null,
      examTitle: row.exam?.title ?? 'Practice Set',
      examBody: row.exam?.body ?? 'SCHOOL',
      examTypeName: row.exam?.body ?? 'SCHOOL',
      studentId: row.userId,
      studentName: row.user?.name ?? 'Guest',
      studentEmail: row.user?.email ?? '',
      score: row.score,
      total: row.total,
      percent: row.percent,
      timeSpentSec: row.timeSpentSec,
      xpEarned: row.xpEarned,
      submittedAt: row.submittedAt,
      date: formatDate(row.submittedAt),
    }));
    const cbt = cbtRows.map((row) => ({
      id: row.id,
      kind: 'CBT' as const,
      examId: row.id,
      cbtSessionId: row.id,
      examTitle: `${row.examType?.name ?? 'CBT'} Simulator`,
      examBody: row.examType?.name ?? 'CBT',
      examTypeName: row.examType?.name ?? 'CBT',
      studentId: row.userId,
      studentName: row.user?.name ?? 'Guest',
      studentEmail: row.user?.email ?? '',
      score: row.score,
      total: row.total,
      percent: row.percent,
      timeSpentSec: row.timeSpentSec,
      xpEarned: row.xpEarned,
      submittedAt: row.submittedAt ?? row.startedAt,
      date: formatDate(row.submittedAt ?? row.startedAt),
    }));

    let rows = [...practice, ...cbt].sort(
      (a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime(),
    );
    const kindFilter = String(query.kind ?? '').trim().toUpperCase();
    if (kindFilter === 'CBT') rows = rows.filter((row) => row.kind === 'CBT');
    else if (kindFilter === 'PRACTICE') rows = rows.filter((row) => row.kind === 'PRACTICE');
    const q = String(query.q ?? '').trim().toLowerCase();
    if (q) {
      rows = rows.filter((row) =>
        `${row.studentName} ${row.studentEmail} ${row.examTitle} ${row.examBody}`.toLowerCase().includes(q),
      );
    }
    const minPercent = Number(query.minPercent);
    if (Number.isFinite(minPercent) && query.minPercent !== undefined && query.minPercent !== '') {
      rows = rows.filter((row) => row.percent >= minPercent);
    }
    const maxPercent = Number(query.maxPercent);
    if (Number.isFinite(maxPercent) && query.maxPercent !== undefined && query.maxPercent !== '') {
      rows = rows.filter((row) => row.percent <= maxPercent);
    }
    if (query.from) {
      const from = new Date(String(query.from)).getTime();
      if (Number.isFinite(from)) rows = rows.filter((row) => new Date(row.submittedAt).getTime() >= from);
    }
    if (query.to) {
      const to = new Date(String(query.to)).getTime();
      if (Number.isFinite(to)) rows = rows.filter((row) => new Date(row.submittedAt).getTime() <= to + 86400_000);
    }
    if (wantsPagination(query)) return slicePaged(rows, query, 10);
    return rows.slice(0, 250);
  },

  async bulkAttempts(input: any) {
    const ids: string[] = Array.from(
      new Set((Array.isArray(input?.ids) ? input.ids : []).map((id: any) => String(id ?? '')).filter(Boolean)),
    );
    if (ids.length === 0) throw { status: 400, message: 'Select at least one attempt.' };
    if (ids.length > 200) throw { status: 400, message: 'Select 200 attempts or fewer at a time.' };
    const action = String(input?.action ?? '').trim().toLowerCase();
    if (action !== 'delete') throw { status: 400, message: 'Unsupported bulk action.' };
    const [practice, cbt] = await Promise.all([
      prisma.practiceAttempt.deleteMany({ where: { id: { in: ids } } }),
      prisma.cbtSession.deleteMany({ where: { id: { in: ids } } }),
    ]);
    return { succeeded: ids, failed: [], deleted: practice.count + cbt.count };
  },
};

// ─── Dynamic CBT simulator ─────────────────────────────────────────────────────

type YearStrategy = 'RANDOM' | 'BALANCED' | 'LATEST';

const shuffle = <T,>(items: T[]): T[] => {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};

const pickQuestions = (
  pool: Array<{ id: string; examYearId: string; year: number }>,
  count: number,
  strategy: YearStrategy,
  maxPerYear: number | null,
): string[] => {
  const cap = maxPerYear && maxPerYear > 0 ? maxPerYear : Number.POSITIVE_INFINITY;
  const byYear = new Map<number, Array<{ id: string; examYearId: string; year: number }>>();
  for (const row of pool) {
    const list = byYear.get(row.year) ?? [];
    list.push(row);
    byYear.set(row.year, list);
  }
  for (const [year, list] of byYear.entries()) byYear.set(year, shuffle(list));

  const yearsAsc = [...byYear.keys()].sort((a, b) => a - b);
  const picked: Array<{ id: string; examYearId: string; year: number }> = [];

  if (strategy === 'LATEST') {
    const yearsDesc = [...yearsAsc].reverse();
    for (const year of yearsDesc) {
      const list = byYear.get(year) ?? [];
      const take = Math.min(cap, count - picked.length, list.length);
      picked.push(...list.slice(0, take));
      if (picked.length >= count) break;
    }
  } else if (strategy === 'BALANCED') {
    const usage = new Map<number, number>();
    let progress = true;
    while (picked.length < count && progress) {
      progress = false;
      for (const year of yearsAsc) {
        if (picked.length >= count) break;
        const used = usage.get(year) ?? 0;
        const list = byYear.get(year) ?? [];
        if (used >= cap || used >= list.length) continue;
        picked.push(list[used]);
        usage.set(year, used + 1);
        progress = true;
      }
    }
  } else {
    const shuffled = shuffle(pool);
    const usage = new Map<number, number>();
    for (const row of shuffled) {
      if (picked.length >= count) break;
      const used = usage.get(row.year) ?? 0;
      if (used >= cap) continue;
      picked.push(row);
      usage.set(row.year, used + 1);
    }
  }

  if (picked.length < count) {
    throw {
      status: 400,
      message: `Not enough published objective questions for the selected filters (need ${count}, found ${picked.length}).`,
    };
  }
  return picked.map((row) => row.id);
};

const serializeCbtResult = (
  session: any,
  questions: any[],
  answers: Record<string, number>,
) => ({
  id: session.id,
  sessionId: session.id,
  examId: session.id,
  examTitle: `${session.examType?.name ?? 'CBT'} Simulator`,
  mode: session.mode,
  status: session.status,
  examType: session.examType
    ? {
        id: session.examType.id,
        slug: session.examType.slug,
        name: session.examType.name,
        icon: session.examType.icon,
      }
    : null,
  subjects: session.subjectSummary ?? [],
  config: session.config ?? {},
  score: session.score,
  total: session.total,
  percent: session.percent,
  timeSpentSec: session.timeSpentSec,
  date: formatDate(session.submittedAt ?? session.startedAt),
  startedAt: session.startedAt,
  submittedAt: session.submittedAt,
  expiresAt: session.expiresAt,
  durationMins: session.durationMins,
  xpEarned: session.xpEarned ?? 0,
  saved: Boolean(session.userId),
  answers,
  questions: questions.map((link) => ({
    ...serializeQuestion(link.question, { includeAnswer: true }),
    chosen: answers[link.questionId] ?? null,
    sessionOrder: link.order,
  })),
});

const cbtSessionInclude = {
  examType: true,
  questions: {
    orderBy: { order: 'asc' as const },
    include: {
      question: {
        include: { subject: true, examType: true, examYear: true },
      },
    },
  },
} as const;

const assertSessionToken = (session: any, token: unknown) => {
  const provided = String(token ?? '').trim();
  if (!provided || provided !== session.accessToken) {
    throw { status: 404, message: 'CBT session not found.' };
  }
};

const getSessionOrThrow = async (id: string) => {
  const session = await prisma.cbtSession.findUnique({ where: { id }, include: cbtSessionInclude });
  if (!session) throw { status: 404, message: 'CBT session not found.' };
  return session;
};

const gradeSession = async (
  session: any,
  rawAnswers: Record<string, unknown>,
  opts: { expired?: boolean; timeSpentSec?: unknown } = {},
) => {
  const links = session.questions ?? [];
  const answers: Record<string, number> = {};
  for (const link of links) {
    const question = link.question;
    const optionCount = Array.isArray(question.options) ? question.options.length : 0;
    const value = Number(rawAnswers[question.id]);
    if (Number.isInteger(value) && value >= 0 && value < optionCount) {
      answers[question.id] = value;
    }
  }
  const score = links.reduce(
    (sum: number, link: any) => sum + (answers[link.questionId] === link.question.answerIndex ? 1 : 0),
    0,
  );
  const total = links.length;
  const percent = total ? Math.round((score / total) * 100) : 0;
  const maxTime = session.durationMins * 60;
  const elapsed = Math.max(0, Math.round((Date.now() - new Date(session.startedAt).getTime()) / 1000));
  const timeSpentSec = Math.min(
    maxTime,
    Math.max(0, Math.round(Number(opts.timeSpentSec ?? elapsed) || 0)),
  );
  const settings = await SettingsService.get();
  const xpEarned =
    score * (settings.xp.correctAnswer ?? 25) + (percent >= 70 ? settings.xp.passBonus ?? 50 : 0);
  const status = opts.expired ? 'EXPIRED' : 'SUBMITTED';
  const updated = await prisma.cbtSession.update({
    where: { id: session.id },
    data: {
      status,
      score,
      total,
      percent,
      timeSpentSec,
      answers,
      xpEarned: session.userId ? xpEarned : 0,
      submittedAt: new Date(),
    },
    include: cbtSessionInclude,
  });
  return serializeCbtResult(updated, updated.questions, answers);
};

export const CbtService = {
  async createSession(input: any, userId?: string | null) {
    const examType = await resolveExamType(input?.examTypeId ?? input?.examType ?? input?.examTypeSlug);
    if (!examType.isActive) throw { status: 400, message: 'This exam simulator is not available.' };

    const presetConfig = sanitizeSimulatorConfig(examType.simulatorConfig);
    const mode = String(input?.mode ?? 'CUSTOM').trim().toUpperCase() === 'PRESET' ? 'PRESET' : 'CUSTOM';
    const isPreset = mode === 'PRESET';

    const rawSubjects: any[] = Array.isArray(input?.subjects) ? input.subjects : [];
    if (rawSubjects.length === 0) throw { status: 400, message: 'Select at least one subject.' };

    const subjectRequests: Array<{ subject: any; count: number }> = [];
    const seen = new Set<string>();
    for (const raw of rawSubjects) {
      const slugOrId = String(raw?.subjectSlug ?? raw?.subjectId ?? raw?.slug ?? '').trim();
      if (!slugOrId) continue;
      const subject = await prisma.subject.findFirst({
        where: { OR: [{ id: slugOrId }, { slug: slugOrId.toLowerCase() }], status: 'PUBLISHED' },
      });
      if (!subject) throw { status: 400, message: `Subject "${slugOrId}" was not found.` };
      if (seen.has(subject.id)) throw { status: 400, message: `Subject "${subject.name}" was selected twice.` };
      seen.add(subject.id);
      const count = isPreset
        ? Number(presetConfig?.questionsPerSubject ?? 40)
        : toInt(raw?.count ?? raw?.questionCount, 10, 1, 200);
      subjectRequests.push({ subject, count });
    }
    if (subjectRequests.length === 0) throw { status: 400, message: 'Select at least one subject.' };

    if (isPreset) {
      const required = Number(presetConfig?.subjectCount ?? 4);
      if (subjectRequests.length !== required) {
        throw { status: 400, message: `Select exactly ${required} subjects for this simulator.` };
      }
      for (const mandatorySlug of presetConfig?.mandatorySubjectSlugs ?? []) {
        if (!subjectRequests.some((item) => item.subject.slug === mandatorySlug)) {
          const mandatory = await prisma.subject.findUnique({ where: { slug: mandatorySlug } });
          throw {
            status: 400,
            message: `${mandatory?.name ?? mandatorySlug} is compulsory for this simulator.`,
          };
        }
      }
      // English first for exam realism.
      const mandatoryOrder = presetConfig?.mandatorySubjectSlugs ?? [];
      if (mandatoryOrder.length) {
        subjectRequests.sort((a, b) => {
          const ai = mandatoryOrder.indexOf(a.subject.slug);
          const bi = mandatoryOrder.indexOf(b.subject.slug);
          if (ai !== -1 || bi !== -1) return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
          return 0;
        });
      }
    }

    const durationMins = isPreset
      ? Number(presetConfig?.durationMins ?? 120)
      : (() => {
          const hours = Number(input?.hours);
          const minutes = Number(input?.minutes);
          if (Number.isFinite(hours) || Number.isFinite(minutes)) {
            return Math.min(600, Math.max(1, Math.round((Number(hours) || 0) * 60 + (Number(minutes) || 0))));
          }
          return toInt(input?.durationMins, 30, 1, 600);
        })();

    const selectedYearNumbers = Array.isArray(input?.years)
      ? Array.from(
          new Set(
            input.years
              .map((value: any) => Number(value))
              .filter((value: number) => Number.isInteger(value)),
          ),
        )
      : [];
    const yearRows = await prisma.examYear.findMany({
      where: {
        examTypeId: examType.id,
        ...(selectedYearNumbers.length ? { year: { in: selectedYearNumbers as number[] } } : {}),
      },
      orderBy: { year: 'asc' },
    });
    if (yearRows.length === 0) {
      throw { status: 400, message: 'No exam years match your selection for this exam type.' };
    }
    const yearIdToNumber = new Map(yearRows.map((row) => [row.id, row.year]));

    const strategyRaw = String(input?.yearStrategy ?? 'RANDOM').toUpperCase();
    const strategy: YearStrategy =
      strategyRaw === 'BALANCED' || strategyRaw === 'LATEST' ? strategyRaw : 'RANDOM';
    const maxPerYearRaw = Number(input?.maxPerYear);
    const maxPerYear =
      Number.isInteger(maxPerYearRaw) && maxPerYearRaw > 0 ? Math.min(500, maxPerYearRaw) : null;
    const difficultyRaw = String(input?.difficulty ?? '').toUpperCase();
    const difficulty = ['EASY', 'MEDIUM', 'HARD'].includes(difficultyRaw) ? difficultyRaw : null;
    const topic = String(input?.topic ?? '').trim().slice(0, 120);

    const selectedQuestionIds: Array<{ subjectId: string; questionIds: string[] }> = [];
    for (const request of subjectRequests) {
      const where: any = {
        examTypeId: examType.id,
        examYearId: { in: yearRows.map((row) => row.id) },
        subjectId: request.subject.id,
        questionType: 'OBJECTIVE',
        status: 'PUBLISHED',
      };
      if (difficulty) where.difficulty = difficulty;
      if (topic) where.topic = { contains: topic, mode: 'insensitive' };
      const pool = await prisma.question.findMany({
        where,
        select: { id: true, examYearId: true },
        orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
      });
      const enriched = pool
        .map((row) => ({ ...row, year: yearIdToNumber.get(row.examYearId) ?? 0 }))
        .filter((row) => row.year > 0);
      let picked: string[];
      try {
        picked = pickQuestions(enriched, request.count, strategy, maxPerYear);
      } catch (err: any) {
        throw {
          status: 400,
          message: `${request.subject.name}: ${err?.message ?? 'Not enough questions for the selected filters.'}`,
        };
      }
      selectedQuestionIds.push({ subjectId: request.subject.id, questionIds: picked });
    }

    const ordered = selectedQuestionIds.flatMap((group) =>
      group.questionIds.map((questionId) => ({ questionId, subjectId: group.subjectId })),
    );
    const accessToken = randomBytes(24).toString('hex');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + durationMins * 60_000);
    const subjectSummary = subjectRequests.map((item) => ({
      subjectId: item.subject.id,
      subjectSlug: item.subject.slug,
      subjectName: item.subject.name,
      subjectIcon: item.subject.icon,
      count: item.count,
    }));
    const config = {
      examTypeSlug: examType.slug,
      examTypeName: examType.name,
      yearStrategy: strategy,
      years: yearRows.map((row) => row.year),
      maxPerYear,
      difficulty: difficulty ? enumDifficulty(difficulty) : null,
      topic: topic || null,
      instructions: isPreset ? presetConfig?.instructions ?? '' : '',
    };

    const created = await prisma.cbtSession.create({
      data: {
        accessToken,
        userId: userId ?? null,
        mode: mode as any,
        examTypeId: examType.id,
        subjectSummary,
        config,
        durationMins,
        questionCount: ordered.length,
        expiresAt,
        questions: {
          create: ordered.map((item, index) => ({
            questionId: item.questionId,
            subjectId: item.subjectId,
            order: index,
          })),
        },
      },
      include: cbtSessionInclude,
    });

    return {
      id: created.id,
      accessToken: created.accessToken,
      mode: created.mode,
      status: created.status,
      examType: {
        id: examType.id,
        slug: examType.slug,
        name: examType.name,
        icon: examType.icon,
      },
      durationMins: created.durationMins,
      questionCount: created.questionCount,
      startedAt: created.startedAt,
      expiresAt: created.expiresAt,
      subjects: subjectSummary,
      config,
      instructions: isPreset ? presetConfig?.instructions ?? '' : '',
      questions: created.questions.map((link) =>
        serializeCbtQuestion(link.question, {
          order: link.order,
          subjectId: link.subjectId,
          chosenOption: link.chosenOption,
          flagged: link.flagged,
        }),
      ),
    };
  },

  async getSession(id: string, token: unknown) {
    let session = await getSessionOrThrow(id);
    assertSessionToken(session, token);
    if (session.status === 'IN_PROGRESS' && session.expiresAt.getTime() <= Date.now()) {
      const answers = (session.answers ?? {}) as Record<string, unknown>;
      const result = await gradeSession(session, answers, { expired: true });
      return { status: 'EXPIRED', result };
    }
    if (session.status !== 'IN_PROGRESS') {
      const answers = (session.answers ?? {}) as Record<string, unknown>;
      return {
        status: session.status,
        result: serializeCbtResult(session, session.questions, answers as Record<string, number>),
      };
    }
    return {
      id: session.id,
      mode: session.mode,
      status: session.status,
      examType: {
        id: session.examType.id,
        slug: session.examType.slug,
        name: session.examType.name,
        icon: session.examType.icon,
      },
      durationMins: session.durationMins,
      questionCount: session.questionCount,
      startedAt: session.startedAt,
      expiresAt: session.expiresAt,
      serverNow: new Date(),
      subjects: session.subjectSummary,
      config: session.config,
      instructions: (session.config as any)?.instructions ?? '',
      questions: session.questions.map((link: any) =>
        serializeCbtQuestion(link.question, {
          order: link.order,
          subjectId: link.subjectId,
          chosenOption: link.chosenOption,
          flagged: link.flagged,
        }),
      ),
    };
  },

  async saveSession(id: string, token: unknown, input: any) {
    const session = await getSessionOrThrow(id);
    assertSessionToken(session, token);
    if (session.status !== 'IN_PROGRESS') return { saved: false, status: session.status };
    if (session.expiresAt.getTime() <= Date.now()) {
      const answers = (session.answers ?? {}) as Record<string, unknown>;
      const result = await gradeSession(session, answers, { expired: true });
      return { saved: false, status: 'EXPIRED', result };
    }
    const rawAnswers = input?.answers && typeof input.answers === 'object' ? input.answers : {};
    const linksByQuestion = new Map(session.questions.map((link: any) => [link.questionId, link]));
    const answers: Record<string, number> = {};
    for (const [questionId, raw] of Object.entries(rawAnswers)) {
      const link: any = linksByQuestion.get(questionId);
      if (!link) continue;
      const value = Number(raw);
      const optionCount = Array.isArray(link.question.options) ? link.question.options.length : 0;
      if (Number.isInteger(value) && value >= 0 && value < optionCount) {
        answers[questionId] = value;
      }
    }
    const flaggedIds = new Set(
      Array.isArray(input?.flagged) ? input.flagged.map((item: any) => String(item)) : [],
    );
    await prisma.$transaction([
      prisma.cbtSession.update({ where: { id: session.id }, data: { answers } }),
      ...session.questions.map((link: any) =>
        prisma.cbtSessionQuestion.update({
          where: { sessionId_questionId: { sessionId: session.id, questionId: link.questionId } },
          data: {
            chosenOption: answers[link.questionId] ?? null,
            flagged: flaggedIds.has(link.questionId),
          },
        }),
      ),
    ]);
    return { saved: true, status: 'IN_PROGRESS' };
  },

  async submitSession(id: string, token: unknown, input: any, userId?: string | null) {
    const session = await getSessionOrThrow(id);
    assertSessionToken(session, token);
    if (session.status !== 'IN_PROGRESS') {
      const answers = (session.answers ?? {}) as Record<string, number>;
      return serializeCbtResult(session, session.questions, answers);
    }
    // If a learner signs in mid-session (or token is submitted with a logged-in user), attach it.
    if (!session.userId && userId) {
      await prisma.cbtSession.update({ where: { id: session.id }, data: { userId } });
      session.userId = userId;
    }
    const expired = session.expiresAt.getTime() <= Date.now();
    const answers = input?.answers && typeof input.answers === 'object' ? input.answers : {};
    return gradeSession(session, answers, { expired, timeSpentSec: input?.timeSpentSec });
  },

  async getResult(id: string, token: unknown) {
    const session = await getSessionOrThrow(id);
    assertSessionToken(session, token);
    if (session.status === 'IN_PROGRESS') {
      if (session.expiresAt.getTime() <= Date.now()) {
        const answers = (session.answers ?? {}) as Record<string, unknown>;
        return gradeSession(session, answers, { expired: true });
      }
      throw { status: 409, message: 'This CBT session has not been submitted yet.' };
    }
    const answers = (session.answers ?? {}) as Record<string, number>;
    return serializeCbtResult(session, session.questions, answers);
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
    if (
      question.questionType === 'OBJECTIVE' &&
      Number.isInteger(value) &&
      value >= 0 &&
      value < (Array.isArray(question.options) ? question.options.length : 0)
    ) {
      answers[question.id] = value;
    }
  }
  const score = questions.reduce(
    (sum, question) =>
      sum + (question.questionType === 'OBJECTIVE' && answers[question.id] === question.answerIndex ? 1 : 0),
    0,
  );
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

export { displayQuestionType };
