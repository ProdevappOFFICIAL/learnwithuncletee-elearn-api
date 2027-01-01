import { prisma } from '../../lib/prisma';
import { uniqueSlug } from '../../utils/slug';
import {
  joinParagraphs,
  parseClock,
  serializeArticle,
  serializeLesson,
  serializeSharedContent,
  serializeSubject,
  serializeTopic,
  serializeUpcomingExam,
  serializeVideo,
} from '../../utils/serializers';
import {
  pagedMeta,
  parsePaging,
  wantsPagination,
  type PagedResult,
} from '../../utils/pagination';

const subjectInclude = {} as const;
const lessonInclude = {
  subject: true,
  resources: { orderBy: { order: 'asc' as const } },
} as const;
const videoInclude = {
  subject: true,
  chapters: { orderBy: { order: 'asc' as const } },
} as const;

type ContentStatusValue = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';

const parseStatus = (value: unknown, fallback: ContentStatusValue = 'DRAFT'): ContentStatusValue => {
  const raw = String(value ?? '').trim().toUpperCase();
  if (raw === 'DRAFT' || raw === 'PUBLISHED' || raw === 'ARCHIVED') return raw;
  return fallback;
};

const parseStringArray = (value: unknown): string[] => {
  if (Array.isArray(value)) {
    return value.map((item) => String(item ?? '').trim()).filter(Boolean);
  }
  if (typeof value === 'string') {
    return value
      .split(/\r?\n/)
      .map((item) => item.replace(/^[-•]\s*/, '').trim())
      .filter(Boolean);
  }
  return [];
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

const sanitizeIcon = (value: unknown, fallback: string) => {
  const raw = String(value ?? '').trim().toLowerCase();
  return /^[a-z0-9-]{2,40}$/.test(raw) ? raw : fallback;
};

const toInt = (value: unknown, fallback: number, min = 0, max = 100000) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
};

const dataUrlIsSafe = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  const url = String(value).trim();
  if (!url) return null;
  if (/^(https?:|mailto:|\/)/i.test(url)) return url.slice(0, 600);
  throw { status: 400, message: 'Resource links must start with http(s):// or /.' };
};

const coverUrlIsSafe = (value: unknown): string | null => {
  if (value === undefined || value === null || value === '') return null;
  const url = String(value).trim();
  if (!url) return null;
  if (/^data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/=]+$/i.test(url)) {
    if (url.length > 2_000_000) throw { status: 400, message: 'Cover image is too large (max ~1.5 MB).' };
    return url;
  }
  if (/^(https?:|\/)/i.test(url)) return url.slice(0, 800);
  throw { status: 400, message: 'Cover image must be an http(s) URL or an uploaded image.' };
};

const topicSlugFor = async (subjectId: string, name: string, excludeId?: string | null) => {
  const base =
    String(name ?? '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || `topic-${Date.now().toString(36)}`;
  const rows = await prisma.topic.findMany({
    where: { subjectId, slug: { startsWith: base } },
    select: { id: true, slug: true },
  });
  const taken = new Set(rows.filter((row) => row.id !== excludeId).map((row) => row.slug));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
};

/** Find a topic by name in a subject, creating it when missing. */
export const ensureTopicByName = async (subjectId: string, rawName: string): Promise<string | null> => {
  const name = String(rawName ?? '').trim().slice(0, 120);
  if (!name) return null;
  const existing = await prisma.topic.findFirst({
    where: { subjectId, name: { equals: name, mode: 'insensitive' } },
  });
  if (existing) return existing.id;
  const created = await prisma.topic.create({
    data: { subjectId, name, slug: await topicSlugFor(subjectId, name) },
  });
  return created.id;
};

/**
 * Resolve the topic set for a question. Supports the new multi-topic shape
 * (`topicIds`, optional confirmed `newTopics` names) and legacy `topicId` /
 * `topic` inputs.
 */
export const resolveTopicIds = async (
  input: any,
  subjectId: string,
  existingIds: string[] = [],
): Promise<string[]> => {
  const hasExplicit =
    input?.topicIds !== undefined ||
    input?.topics !== undefined ||
    input?.newTopics !== undefined ||
    input?.topicId !== undefined ||
    input?.topic !== undefined;
  if (!hasExplicit) return Array.from(new Set(existingIds));

  const ids: string[] = [];
  const rawIds: unknown[] = [];
  if (Array.isArray(input?.topicIds)) rawIds.push(...input.topicIds);
  if (Array.isArray(input?.topics)) rawIds.push(...input.topics);
  if (!Array.isArray(input?.topicIds) && !Array.isArray(input?.topics) && input?.topicId !== undefined) {
    if (input.topicId !== null && input.topicId !== '') rawIds.push(input.topicId);
  }
  for (const raw of rawIds) {
    const value = typeof raw === 'object' && raw ? (raw as any).id : raw;
    if (!value) continue;
    const topic = await prisma.topic.findUnique({ where: { id: String(value) } });
    if (!topic || topic.subjectId !== subjectId) {
      throw { status: 400, message: 'One of the selected topics does not belong to this subject.' };
    }
    ids.push(topic.id);
  }

  const newNames: string[] = [];
  if (Array.isArray(input?.newTopics)) {
    newNames.push(...input.newTopics.map((name: any) => String(name ?? '').trim()).filter(Boolean));
  }
  if (typeof input?.topic === 'string' && input.topic.trim()) newNames.push(input.topic.trim());

  for (const rawName of newNames) {
    const name = rawName.slice(0, 120);
    if (!name) continue;
    if (Array.isArray(input?.newTopics)) {
      const id = await ensureTopicByName(subjectId, name);
      if (id) ids.push(id);
    } else if (ids.length === 0 && input?.topicIds === undefined && input?.topics === undefined) {
      // Legacy single `topic` string behaviour: only create when no IDs were given.
      const id = await ensureTopicByName(subjectId, name);
      if (id) ids.push(id);
    }
  }

  return Array.from(new Set(ids));
};

// ─── Subjects ──────────────────────────────────────────────────────────────────

export const SubjectsService = {
  async list(query: any = {}) {
    const where: any = {};
    if (query.status && ['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(String(query.status).toUpperCase())) {
      where.status = String(query.status).toUpperCase();
    }
    const q = String(query.q ?? '').trim();
    if (q) where.OR = [{ name: { contains: q, mode: 'insensitive' } }, { slug: { contains: q, mode: 'insensitive' } }];
    if (wantsPagination(query)) {
      const { page, limit, skip } = parsePaging(query);
      const [total, rows] = await Promise.all([
        prisma.subject.count({ where }),
        prisma.subject.findMany({
          where,
          include: subjectInclude,
          orderBy: [{ order: 'asc' }, { name: 'asc' }],
          skip,
          take: limit,
        }),
      ]);
      return { rows: rows.map(serializeSubject), meta: pagedMeta(total, page, limit) } satisfies PagedResult<any>;
    }
    const rows = await prisma.subject.findMany({
      where,
      include: subjectInclude,
      orderBy: [{ order: 'asc' }, { name: 'asc' }],
    });
    return rows.map(serializeSubject);
  },

  async create(input: any) {
    const name = String(input?.name ?? '').trim();
    if (!name) throw { status: 400, message: 'Subject name is required.' };
    const slug = await uniqueSlug('subject', input?.slug || name);
    const subject = await prisma.subject.create({
      data: {
        name,
        slug,
        icon: sanitizeIcon(input?.icon, 'book-open'),
        gradient: String(input?.gradient ?? 'from-emerald-500 to-teal-700').slice(0, 120),
        description: String(input?.description ?? '').slice(0, 600),
        order: toInt(input?.order, 0, 0, 999),
        status: parseStatus(input?.status, 'PUBLISHED'),
      },
      include: subjectInclude,
    });
    return serializeSubject(subject);
  },

  async update(id: string, input: any) {
    const existing = await prisma.subject.findUnique({ where: { id } });
    if (!existing) throw { status: 404, message: 'Subject not found.' };
    const data: any = {};
    if (input?.name !== undefined) {
      const name = String(input.name).trim();
      if (!name) throw { status: 400, message: 'Subject name is required.' };
      data.name = name;
    }
    if (input?.slug !== undefined && String(input.slug).trim() !== existing.slug && String(input.slug).trim()) {
      data.slug = await uniqueSlug('subject', input.slug, id);
    }
    if (input?.icon !== undefined) data.icon = sanitizeIcon(input.icon, existing.icon ?? 'book-open');
    if (input?.gradient !== undefined) data.gradient = String(input.gradient).slice(0, 120);
    if (input?.description !== undefined) data.description = String(input.description).slice(0, 600);
    if (input?.order !== undefined) data.order = toInt(input.order, existing.order, 0, 999);
    if (input?.status !== undefined) data.status = parseStatus(input.status, existing.status as any);
    if (Object.keys(data).length > 0) {
      await prisma.subject.update({ where: { id }, data });
    }
    const fresh = await prisma.subject.findUnique({ where: { id }, include: subjectInclude });
    return serializeSubject(fresh);
  },

  async remove(id: string) {
    const existing = await prisma.subject.findUnique({
      where: { id },
      include: {
        _count: { select: { lessons: true, videos: true, questions: true, threads: true } },
      },
    });
    if (!existing) throw { status: 404, message: 'Subject not found.' };
    const inUse =
      existing._count.lessons + existing._count.videos + existing._count.questions + existing._count.threads;
    if (inUse > 0) {
      throw { status: 409, message: 'This subject still has lessons, videos, questions or Q&A threads.' };
    }
    await prisma.subject.delete({ where: { id } });
    return { deleted: true };
  },
};

// ─── Topics ────────────────────────────────────────────────────────────────────

export const TopicsService = {
  async list(query: any = {}) {
    const where: any = {};
    if (query.subjectId) where.subjectId = String(query.subjectId);
    else if (query.subject) where.subject = { slug: String(query.subject) };
    if (query.status && ['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(String(query.status).toUpperCase())) {
      where.status = String(query.status).toUpperCase();
    }
    const q = String(query.q ?? '').trim();
    if (q) where.OR = [{ name: { contains: q, mode: 'insensitive' } }, { slug: { contains: q, mode: 'insensitive' } }];
    const include = { subject: true, _count: { select: { questions: true } } } as const;
    if (wantsPagination(query)) {
      const { page, limit, skip } = parsePaging(query);
      const [total, rows] = await Promise.all([
        prisma.topic.count({ where }),
        prisma.topic.findMany({
          where,
          include,
          orderBy: [{ subject: { name: 'asc' } }, { order: 'asc' }, { name: 'asc' }],
          skip,
          take: limit,
        }),
      ]);
      return { rows: rows.map(serializeTopic), meta: pagedMeta(total, page, limit) } satisfies PagedResult<any>;
    }
    const rows = await prisma.topic.findMany({
      where,
      include,
      orderBy: [{ subject: { name: 'asc' } }, { order: 'asc' }, { name: 'asc' }],
    });
    return rows.map(serializeTopic);
  },

  async create(input: any) {
    const name = String(input?.name ?? '').trim();
    if (!name) throw { status: 400, message: 'Topic name is required.' };
    const subject = await resolveSubject(input);
    const slug = await topicSlugFor(subject.id, input?.slug || name);
    const row = await prisma.topic.create({
      data: {
        subjectId: subject.id,
        name,
        slug,
        description: String(input?.description ?? '').trim().slice(0, 600),
        order: toInt(input?.order, 0, 0, 999),
        status: parseStatus(input?.status, 'PUBLISHED'),
      },
      include: { subject: true, _count: { select: { questions: true } } },
    });
    return serializeTopic(row);
  },

  async update(id: string, input: any) {
    const existing = await prisma.topic.findUnique({ where: { id } });
    if (!existing) throw { status: 404, message: 'Topic not found.' };
    const data: any = {};
    if (input?.name !== undefined) {
      const name = String(input.name).trim();
      if (!name) throw { status: 400, message: 'Topic name is required.' };
      data.name = name;
    }
    if (input?.subjectId !== undefined || input?.subjectSlug !== undefined) {
      data.subjectId = (await resolveSubject(input)).id;
    }
    if (input?.slug !== undefined && String(input.slug).trim()) {
      const subjectId = data.subjectId ?? existing.subjectId;
      const slug = String(input.slug).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
      if (slug && slug !== existing.slug) data.slug = await topicSlugFor(subjectId, slug, id);
    } else if (data.name && data.name !== existing.name) {
      data.slug = await topicSlugFor(data.subjectId ?? existing.subjectId, data.name, id);
    }
    if (input?.description !== undefined) data.description = String(input.description ?? '').trim().slice(0, 600);
    if (input?.order !== undefined) data.order = toInt(input.order, existing.order, 0, 999);
    if (input?.status !== undefined) data.status = parseStatus(input.status, existing.status as any);
    if (
      data.subjectId &&
      data.subjectId !== existing.subjectId &&
      input?.slug === undefined &&
      data.slug === undefined
    ) {
      data.slug = await topicSlugFor(data.subjectId, data.name ?? existing.name, id);
    }
    const row = await prisma.topic.update({
      where: { id },
      data,
      include: { subject: true, _count: { select: { questions: true } } },
    });
    return serializeTopic(row);
  },

  async remove(id: string) {
    const existing = await prisma.topic.findUnique({
      where: { id },
      include: { _count: { select: { questions: true } } },
    });
    if (!existing) throw { status: 404, message: 'Topic not found.' };
    if (existing._count.questions > 0) {
      throw { status: 409, message: 'This topic still has questions. Move them to another topic first.' };
    }
    await prisma.topic.delete({ where: { id } });
    return { deleted: true };
  },
};

// ─── Shared materials (Shared Questions) ──────────────────────────────────────

const sharedContentInclude = {
  subject: true,
  _count: { select: { questions: true } },
} as const;

export const SharedContentService = {
  async list(query: any = {}) {
    const where: any = {};
    if (query.subjectId) where.subjectId = String(query.subjectId);
    else if (query.subjectSlug || query.subject) where.subject = { slug: String(query.subjectSlug ?? query.subject) };
    if (query.status && ['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(String(query.status).toUpperCase())) {
      where.status = String(query.status).toUpperCase();
    }
    const q = String(query.q ?? '').trim();
    if (q) {
      where.OR = [
        { title: { contains: q, mode: 'insensitive' } },
        { caption: { contains: q, mode: 'insensitive' } },
        { body: { contains: q, mode: 'insensitive' } },
      ];
    }
    const orderBy = [{ updatedAt: 'desc' as const }];
    if (wantsPagination(query)) {
      const { page, limit, skip } = parsePaging(query);
      const [total, rows] = await Promise.all([
        prisma.sharedContent.count({ where }),
        prisma.sharedContent.findMany({ where, include: sharedContentInclude, orderBy, skip, take: limit }),
      ]);
      return { rows: rows.map(serializeSharedContent), meta: pagedMeta(total, page, limit) } satisfies PagedResult<any>;
    }
    const rows = await prisma.sharedContent.findMany({ where, include: sharedContentInclude, orderBy });
    return rows.map(serializeSharedContent);
  },

  async get(id: string) {
    const row = await prisma.sharedContent.findUnique({ where: { id }, include: sharedContentInclude });
    if (!row) throw { status: 404, message: 'Shared question not found.' };
    return serializeSharedContent(row);
  },

  async create(input: any, actorId?: string | null) {
    const title = String(input?.title ?? '').trim().slice(0, 200);
    if (!title) throw { status: 400, message: 'Shared question title is required.' };
    const subject = await resolveSubject(input);
    const body = String(input?.body ?? '').trim();
    if (body.length > 2_000_000) throw { status: 400, message: 'Shared content is too large. Keep it under 2 MB.' };
    const row = await prisma.sharedContent.create({
      data: {
        subjectId: subject.id,
        title,
        caption: String(input?.caption ?? '').trim().slice(0, 500),
        body,
        status: parseStatus(input?.status, 'PUBLISHED'),
        createdById: actorId ?? null,
      },
      include: sharedContentInclude,
    });
    return serializeSharedContent(row);
  },

  async update(id: string, input: any) {
    const existing = await prisma.sharedContent.findUnique({ where: { id } });
    if (!existing) throw { status: 404, message: 'Shared question not found.' };
    const data: any = {};
    if (input?.title !== undefined) {
      const title = String(input.title).trim().slice(0, 200);
      if (!title) throw { status: 400, message: 'Shared question title is required.' };
      data.title = title;
    }
    if (input?.caption !== undefined) data.caption = String(input.caption ?? '').trim().slice(0, 500);
    if (input?.body !== undefined) {
      const body = String(input.body ?? '').trim();
      if (body.length > 2_000_000) throw { status: 400, message: 'Shared content is too large. Keep it under 2 MB.' };
      data.body = body;
    }
    if (input?.status !== undefined) data.status = parseStatus(input.status, existing.status as any);
    const row = await prisma.sharedContent.update({ where: { id }, data, include: sharedContentInclude });
    return serializeSharedContent(row);
  },

  async remove(id: string) {
    const existing = await prisma.sharedContent.findUnique({
      where: { id },
      include: { _count: { select: { questions: true } } },
    });
    if (!existing) throw { status: 404, message: 'Shared question not found.' };
    if (existing._count.questions > 0) {
      throw {
        status: 409,
        message: `This shared question is linked to ${existing._count.questions} question(s). Unassign them first.`,
      };
    }
    await prisma.sharedContent.delete({ where: { id } });
    return { deleted: true };
  },

  async assignQuestions(id: string, input: any) {
    const shared = await prisma.sharedContent.findUnique({ where: { id } });
    if (!shared) throw { status: 404, message: 'Shared question not found.' };
    const action = String(input?.action ?? 'assign').trim().toLowerCase() === 'unassign' ? 'unassign' : 'assign';
    const ids: string[] = Array.from(
      new Set((Array.isArray(input?.questionIds) ? input.questionIds : []).map((qid: any) => String(qid ?? '')).filter(Boolean)),
    );
    if (ids.length === 0) throw { status: 400, message: 'Select at least one question.' };
    if (ids.length > 500) throw { status: 400, message: 'Select 500 questions or fewer at a time.' };
    const succeeded: string[] = [];
    const failed: Array<{ id: string; message: string }> = [];
    for (const qid of ids) {
      const question = await prisma.question.findUnique({ where: { id: qid }, select: { id: true, subjectId: true, sharedContentId: true } });
      if (!question) {
        failed.push({ id: qid, message: 'Question not found.' });
        continue;
      }
      if (question.subjectId !== shared.subjectId) {
        failed.push({ id: qid, message: 'Question belongs to a different subject.' });
        continue;
      }
      if (action === 'assign') {
        await prisma.question.update({ where: { id: qid }, data: { sharedContentId: id } });
      } else if (question.sharedContentId === id) {
        await prisma.question.update({ where: { id: qid }, data: { sharedContentId: null } });
      }
      succeeded.push(qid);
    }
    return { succeeded, failed };
  },
};

// ─── Lessons ───────────────────────────────────────────────────────────────────

export const LessonsService = {
  async list(query: any = {}) {
    const where: any = {};
    if (query.subject) where.subject = { slug: String(query.subject) };
    if (query.status && ['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(String(query.status).toUpperCase())) {
      where.status = String(query.status).toUpperCase();
    }
    if (query.subjectId) where.subjectId = String(query.subjectId);
    if (query.subjectSlug) where.subject = { slug: String(query.subjectSlug) };
    const q = String(query.q ?? '').trim();
    if (q) where.OR = [{ title: { contains: q, mode: 'insensitive' } }, { summary: { contains: q, mode: 'insensitive' } }];
    if (wantsPagination(query)) {
      const { page, limit, skip } = parsePaging(query);
      const [total, rows] = await Promise.all([
        prisma.lesson.count({ where }),
        prisma.lesson.findMany({ where, include: lessonInclude, orderBy: { updatedAt: 'desc' }, skip, take: limit }),
      ]);
      return {
        rows: rows.map((row) => serializeLesson(row, { includeContent: false })),
        meta: pagedMeta(total, page, limit),
      } satisfies PagedResult<any>;
    }
    const rows = await prisma.lesson.findMany({
      where,
      include: lessonInclude,
      orderBy: { updatedAt: 'desc' },
    });
    return rows.map((row) => serializeLesson(row, { includeContent: false }));
  },

  async get(id: string) {
    const lesson = await prisma.lesson.findUnique({ where: { id }, include: lessonInclude });
    if (!lesson) throw { status: 404, message: 'Lesson not found.' };
    return serializeLesson(lesson);
  },

  async create(input: any, actorId: string) {
    const title = String(input?.title ?? '').trim();
    if (!title) throw { status: 400, message: 'Lesson title is required.' };
    const subject = await resolveSubject(input);
    const status = parseStatus(input?.status, 'DRAFT');
    const resources = normalizeResources(input?.resources);
    const slug = await uniqueSlug('lesson', input?.slug || title);
    const lesson = await prisma.lesson.create({
      data: {
        title,
        slug,
        subjectId: subject.id,
        summary: String(input?.summary ?? '').trim(),
        unit: String(input?.unit ?? '').trim(),
        durationMins: toInt(input?.durationMins, 15, 1, 600),
        objectives: parseStringArray(input?.objectives),
        content: joinParagraphs(input?.content),
        keyPoints: parseStringArray(input?.keyPoints),
        status,
        publishedAt: status === 'PUBLISHED' ? new Date() : null,
        authorId: actorId,
        resources: { create: resources.map((resource, index) => ({ ...resource, order: index })) },
      },
      include: lessonInclude,
    });
    return serializeLesson(lesson);
  },

  async update(id: string, input: any) {
    const existing = await prisma.lesson.findUnique({ where: { id } });
    if (!existing) throw { status: 404, message: 'Lesson not found.' };
    const data: any = {};
    if (input?.title !== undefined) {
      const title = String(input.title).trim();
      if (!title) throw { status: 400, message: 'Lesson title is required.' };
      data.title = title;
    }
    if (input?.slug !== undefined && String(input.slug).trim() && String(input.slug).trim() !== existing.slug) {
      data.slug = await uniqueSlug('lesson', input.slug, id);
    }
    if (input?.subjectId !== undefined || input?.subjectSlug !== undefined) {
      data.subjectId = (await resolveSubject(input)).id;
    }
    if (input?.summary !== undefined) data.summary = String(input.summary).trim();
    if (input?.unit !== undefined) data.unit = String(input.unit).trim();
    if (input?.durationMins !== undefined) data.durationMins = toInt(input.durationMins, existing.durationMins, 1, 600);
    if (input?.objectives !== undefined) data.objectives = parseStringArray(input.objectives);
    if (input?.content !== undefined) data.content = joinParagraphs(input.content);
    if (input?.keyPoints !== undefined) data.keyPoints = parseStringArray(input.keyPoints);
    if (input?.status !== undefined) {
      data.status = parseStatus(input.status, existing.status as any);
      if (data.status === 'PUBLISHED' && !existing.publishedAt) data.publishedAt = new Date();
    }
    const resources = input?.resources !== undefined ? normalizeResources(input.resources) : null;
    await prisma.$transaction(async (tx) => {
      if (Object.keys(data).length > 0) await tx.lesson.update({ where: { id }, data });
      if (resources) {
        await tx.lessonResource.deleteMany({ where: { lessonId: id } });
        if (resources.length) {
          await tx.lessonResource.createMany({
            data: resources.map((resource, index) => ({ ...resource, lessonId: id, order: index })),
          });
        }
      }
    });
    const fresh = await prisma.lesson.findUnique({ where: { id }, include: lessonInclude });
    return serializeLesson(fresh);
  },

  async remove(id: string) {
    const existing = await prisma.lesson.findUnique({ where: { id } });
    if (!existing) throw { status: 404, message: 'Lesson not found.' };
    await prisma.lesson.delete({ where: { id } });
    return { deleted: true };
  },
};

const normalizeResources = (input: unknown) => {
  if (!Array.isArray(input)) return [];
  return input
    .map((item: any) => ({
      label: String(item?.label ?? '').trim().slice(0, 160),
      type: String(item?.type ?? 'note').trim().toLowerCase().slice(0, 30) || 'note',
      url: dataUrlIsSafe(item?.url),
    }))
    .filter((item) => item.label);
};

// ─── Videos ────────────────────────────────────────────────────────────────────

export const VideosService = {
  async list(query: any = {}) {
    const where: any = {};
    if (query.subject) where.subject = { slug: String(query.subject) };
    if (query.status && ['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(String(query.status).toUpperCase())) {
      where.status = String(query.status).toUpperCase();
    }
    if (query.subjectId) where.subjectId = String(query.subjectId);
    if (query.subjectSlug) where.subject = { slug: String(query.subjectSlug) };
    const q = String(query.q ?? '').trim();
    if (q) where.title = { contains: q, mode: 'insensitive' };
    if (wantsPagination(query)) {
      const { page, limit, skip } = parsePaging(query);
      const [total, rows] = await Promise.all([
        prisma.videoLesson.count({ where }),
        prisma.videoLesson.findMany({
          where,
          include: videoInclude,
          orderBy: [{ order: 'asc' }, { updatedAt: 'desc' }],
          skip,
          take: limit,
        }),
      ]);
      return { rows: rows.map(serializeVideo), meta: pagedMeta(total, page, limit) } satisfies PagedResult<any>;
    }
    const rows = await prisma.videoLesson.findMany({
      where,
      include: videoInclude,
      orderBy: [{ order: 'asc' }, { updatedAt: 'desc' }],
    });
    return rows.map(serializeVideo);
  },

  async get(id: string) {
    const video = await prisma.videoLesson.findUnique({ where: { id }, include: videoInclude });
    if (!video) throw { status: 404, message: 'Video lesson not found.' };
    return serializeVideo(video);
  },

  async create(input: any) {
    const title = String(input?.title ?? '').trim();
    if (!title) throw { status: 400, message: 'Video title is required.' };
    const subject = await resolveSubject(input);
    const status = parseStatus(input?.status, 'DRAFT');
    const chapters = normalizeChapters(input?.chapters);
    const slug = await uniqueSlug('videoLesson', input?.slug || title);
    const video = await prisma.videoLesson.create({
      data: {
        title,
        slug,
        subjectId: subject.id,
        description: String(input?.description ?? '').trim(),
        durationMins: toInt(input?.durationMins, 10, 1, 600),
        videoUrl: dataUrlIsSafe(input?.videoUrl),
        icon: sanitizeIcon(input?.icon, 'video'),
        gradient: String(input?.gradient ?? 'from-emerald-500 to-teal-700').slice(0, 120),
        order: toInt(input?.order, 0, 0, 999),
        status,
        publishedAt: status === 'PUBLISHED' ? new Date() : null,
        chapters: { create: chapters.map((chapter, index) => ({ ...chapter, order: index })) },
      },
      include: videoInclude,
    });
    return serializeVideo(video);
  },

  async update(id: string, input: any) {
    const existing = await prisma.videoLesson.findUnique({ where: { id } });
    if (!existing) throw { status: 404, message: 'Video lesson not found.' };
    const data: any = {};
    if (input?.title !== undefined) {
      const title = String(input.title).trim();
      if (!title) throw { status: 400, message: 'Video title is required.' };
      data.title = title;
    }
    if (input?.slug !== undefined && String(input.slug).trim() && String(input.slug).trim() !== existing.slug) {
      data.slug = await uniqueSlug('videoLesson', input.slug, id);
    }
    if (input?.subjectId !== undefined || input?.subjectSlug !== undefined) {
      data.subjectId = (await resolveSubject(input)).id;
    }
    if (input?.description !== undefined) data.description = String(input.description).trim();
    if (input?.durationMins !== undefined) data.durationMins = toInt(input.durationMins, existing.durationMins, 1, 600);
    if (input?.videoUrl !== undefined) data.videoUrl = dataUrlIsSafe(input.videoUrl);
    if (input?.icon !== undefined) data.icon = sanitizeIcon(input.icon, existing.icon ?? 'video');
    if (input?.gradient !== undefined) data.gradient = String(input.gradient).slice(0, 120);
    if (input?.order !== undefined) data.order = toInt(input.order, existing.order, 0, 999);
    if (input?.status !== undefined) {
      data.status = parseStatus(input.status, existing.status as any);
      if (data.status === 'PUBLISHED' && !existing.publishedAt) data.publishedAt = new Date();
    }
    const chapters = input?.chapters !== undefined ? normalizeChapters(input.chapters) : null;
    await prisma.$transaction(async (tx) => {
      if (Object.keys(data).length > 0) await tx.videoLesson.update({ where: { id }, data });
      if (chapters) {
        await tx.videoChapter.deleteMany({ where: { videoId: id } });
        if (chapters.length) {
          await tx.videoChapter.createMany({
            data: chapters.map((chapter, index) => ({ ...chapter, videoId: id, order: index })),
          });
        }
      }
    });
    const fresh = await prisma.videoLesson.findUnique({ where: { id }, include: videoInclude });
    return serializeVideo(fresh);
  },

  async remove(id: string) {
    const existing = await prisma.videoLesson.findUnique({ where: { id } });
    if (!existing) throw { status: 404, message: 'Video lesson not found.' };
    await prisma.videoLesson.delete({ where: { id } });
    return { deleted: true };
  },
};

const normalizeChapters = (input: unknown) => {
  if (!Array.isArray(input)) return [];
  return input
    .map((item: any) => ({
      label: String(item?.label ?? '').trim().slice(0, 160),
      atSeconds: parseClock(item?.atSeconds ?? item?.at),
    }))
    .filter((item) => item.label);
};

// ─── News / articles ───────────────────────────────────────────────────────────

export const NewsService = {
  async list(query: any = {}) {
    const where: any = {};
    if (query.status && ['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(String(query.status).toUpperCase())) {
      where.status = String(query.status).toUpperCase();
    }
    if (query.category) where.category = String(query.category);
    const q = String(query.q ?? '').trim();
    if (q) {
      where.OR = [
        { title: { contains: q, mode: 'insensitive' } },
        { excerpt: { contains: q, mode: 'insensitive' } },
        { category: { contains: q, mode: 'insensitive' } },
      ];
    }
    if (wantsPagination(query)) {
      const { page, limit, skip } = parsePaging(query);
      const [total, rows] = await Promise.all([
        prisma.article.count({ where }),
        prisma.article.findMany({ where, orderBy: { updatedAt: 'desc' }, skip, take: limit }),
      ]);
      return { rows: rows.map(serializeArticle), meta: pagedMeta(total, page, limit) } satisfies PagedResult<any>;
    }
    const rows = await prisma.article.findMany({ where, orderBy: { updatedAt: 'desc' } });
    return rows.map(serializeArticle);
  },

  async get(id: string) {
    const article = await prisma.article.findUnique({ where: { id } });
    if (!article) throw { status: 404, message: 'Article not found.' };
    return serializeArticle(article);
  },

  async create(input: any, actorId: string) {
    const title = String(input?.title ?? '').trim();
    if (!title) throw { status: 400, message: 'Article title is required.' };
    const status = parseStatus(input?.status, 'DRAFT');
    const slug = await uniqueSlug('article', input?.slug || title);
    const article = await prisma.article.create({
      data: {
        title,
        slug,
        excerpt: String(input?.excerpt ?? '').trim(),
        body: joinParagraphs(input?.body),
        coverUrl: coverUrlIsSafe(input?.coverUrl),
        category: String(input?.category ?? 'Study Skills').trim() || 'Study Skills',
        icon: sanitizeIcon(input?.icon, 'newspaper'),
        gradient: String(input?.gradient ?? 'from-emerald-600 to-teal-800').slice(0, 120),
        readMins: toInt(input?.readMins, 3, 1, 120),
        status,
        publishedAt: status === 'PUBLISHED' ? new Date() : null,
        authorId: actorId,
      },
    });
    return serializeArticle(article);
  },

  async update(id: string, input: any) {
    const existing = await prisma.article.findUnique({ where: { id } });
    if (!existing) throw { status: 404, message: 'Article not found.' };
    const data: any = {};
    if (input?.title !== undefined) {
      const title = String(input.title).trim();
      if (!title) throw { status: 400, message: 'Article title is required.' };
      data.title = title;
    }
    if (input?.slug !== undefined && String(input.slug).trim() && String(input.slug).trim() !== existing.slug) {
      data.slug = await uniqueSlug('article', input.slug, id);
    }
    if (input?.excerpt !== undefined) data.excerpt = String(input.excerpt).trim();
    if (input?.body !== undefined) data.body = joinParagraphs(input.body);
    if (input?.coverUrl !== undefined) data.coverUrl = coverUrlIsSafe(input.coverUrl);
    if (input?.category !== undefined) data.category = String(input.category).trim() || 'Study Skills';
    if (input?.icon !== undefined) data.icon = sanitizeIcon(input.icon, existing.icon ?? 'newspaper');
    if (input?.gradient !== undefined) data.gradient = String(input.gradient).slice(0, 120);
    if (input?.readMins !== undefined) data.readMins = toInt(input.readMins, existing.readMins, 1, 120);
    if (input?.status !== undefined) {
      data.status = parseStatus(input.status, existing.status as any);
      if (data.status === 'PUBLISHED' && !existing.publishedAt) data.publishedAt = new Date();
    }
    const article = await prisma.article.update({ where: { id }, data });
    return serializeArticle(article);
  },

  async remove(id: string) {
    const existing = await prisma.article.findUnique({ where: { id } });
    if (!existing) throw { status: 404, message: 'Article not found.' };
    await prisma.article.delete({ where: { id } });
    return { deleted: true };
  },
};

// ─── Bulk actions for admin content lists ──────────────────────────────────────

export const ContentBulkService = {
  async run(kind: 'subjects' | 'lessons' | 'videos' | 'news' | 'topics', input: any) {
    const ids: string[] = Array.from(
      new Set((Array.isArray(input?.ids) ? input.ids : []).map((id: any) => String(id ?? '')).filter(Boolean)),
    );
    if (ids.length === 0) throw { status: 400, message: 'Select at least one item.' };
    if (ids.length > 200) throw { status: 400, message: 'Select 200 items or fewer at a time.' };
    const action = String(input?.action ?? '').trim().toLowerCase();
    const delegates: Record<string, any> = {
      subjects: prisma.subject,
      lessons: prisma.lesson,
      videos: prisma.videoLesson,
      news: prisma.article,
      topics: prisma.topic,
    };
    const delegate: any = delegates[kind];
    const services: Record<string, any> = {
      subjects: SubjectsService,
      lessons: LessonsService,
      videos: VideosService,
      news: NewsService,
      topics: TopicsService,
    };
    if (action === 'delete') {
      const succeeded: string[] = [];
      const failed: Array<{ id: string; message: string }> = [];
      for (const id of ids) {
        try {
          await services[kind].remove(id);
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
      const data: any = { status };
      if (kind === 'news' && status === 'PUBLISHED') {
        await delegate.updateMany({ where: { id: { in: ids }, publishedAt: null }, data: { publishedAt: new Date() } });
      }
      const res = await delegate.updateMany({ where: { id: { in: ids } }, data });
      return { succeeded: ids, failed: [], updated: res.count };
    }
    throw { status: 400, message: 'Unsupported bulk action. Use delete or status.' };
  },
};

// ─── Settings & upcoming exams ─────────────────────────────────────────────────

export const SettingsService = {
  defaults() {
    return {
      security: { requireStudentApproval: false },
      xp: { correctAnswer: 25, passBonus: 50, lessonComplete: 20 },
    };
  },

  async get() {
    const rows = await prisma.elearnSetting.findMany();
    const base = this.defaults();
    for (const row of rows) {
      if (row.key === 'security' || row.key === 'xp') {
        (base as any)[row.key] = { ...(base as any)[row.key], ...((row.value as any) ?? {}) };
      }
    }
    return base;
  },

  async update(input: any) {
    const current = await this.get();
    if (input?.security !== undefined) {
      const next = {
        ...current.security,
        ...(typeof input.security.requireStudentApproval === 'boolean'
          ? { requireStudentApproval: input.security.requireStudentApproval }
          : {}),
      };
      await prisma.elearnSetting.upsert({
        where: { key: 'security' },
        create: { key: 'security', value: next },
        update: { value: next },
      });
    }
    if (input?.xp !== undefined) {
      const next = {
        correctAnswer: toInt(input.xp.correctAnswer, current.xp.correctAnswer, 0, 1000),
        passBonus: toInt(input.xp.passBonus, current.xp.passBonus, 0, 5000),
        lessonComplete: toInt(input.xp.lessonComplete, current.xp.lessonComplete, 0, 1000),
      };
      await prisma.elearnSetting.upsert({
        where: { key: 'xp' },
        create: { key: 'xp', value: next },
        update: { value: next },
      });
    }
    return this.get();
  },

  async listUpcoming() {
    const rows = await prisma.upcomingExam.findMany({ orderBy: [{ order: 'asc' }, { createdAt: 'asc' }] });
    return rows.map(serializeUpcomingExam);
  },

  async createUpcoming(input: any) {
    const title = String(input?.title ?? '').trim();
    if (!title) throw { status: 400, message: 'Exam title is required.' };
    const row = await prisma.upcomingExam.create({
      data: {
        title,
        body: String(input?.body ?? 'School Mock').trim() || 'School Mock',
        date: String(input?.date ?? '').trim(),
        daysLeft: toInt(input?.daysLeft, 0, 0, 3650),
        icon: sanitizeIcon(input?.icon, 'calendar-days'),
        order: toInt(input?.order, 0, 0, 999),
      },
    });
    return serializeUpcomingExam(row);
  },

  async updateUpcoming(id: string, input: any) {
    const existing = await prisma.upcomingExam.findUnique({ where: { id } });
    if (!existing) throw { status: 404, message: 'Upcoming exam not found.' };
    const row = await prisma.upcomingExam.update({
      where: { id },
      data: {
        ...(input?.title !== undefined ? { title: String(input.title).trim() || existing.title } : {}),
        ...(input?.body !== undefined ? { body: String(input.body).trim() || 'School Mock' } : {}),
        ...(input?.date !== undefined ? { date: String(input.date).trim() } : {}),
        ...(input?.daysLeft !== undefined ? { daysLeft: toInt(input.daysLeft, existing.daysLeft, 0, 3650) } : {}),
        ...(input?.icon !== undefined ? { icon: sanitizeIcon(input.icon, existing.icon ?? 'calendar-days') } : {}),
        ...(input?.order !== undefined ? { order: toInt(input.order, existing.order, 0, 999) } : {}),
      },
    });
    return serializeUpcomingExam(row);
  },

  async removeUpcoming(id: string) {
    const existing = await prisma.upcomingExam.findUnique({ where: { id } });
    if (!existing) throw { status: 404, message: 'Upcoming exam not found.' };
    await prisma.upcomingExam.delete({ where: { id } });
    return { deleted: true };
  },
};
