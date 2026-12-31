import { prisma } from '../../lib/prisma';
import { uniqueSlug } from '../../utils/slug';
import { leaderboardTone, serializeAnswer, serializeThread } from '../../utils/serializers';
import { SettingsService } from '../content/content.service';
import { slicePaged, wantsPagination } from '../../utils/pagination';

const qaInclude = {
  subject: true,
  answers: { orderBy: { createdAt: 'asc' as const } },
} as const;

const parseThreadStatus = (value: unknown, fallback = 'OPEN') => {
  const raw = String(value ?? '').trim().toUpperCase();
  if (['OPEN', 'ANSWERED', 'CLOSED', 'HIDDEN'].includes(raw)) return raw as any;
  return fallback as any;
};

const parseCategory = (value: unknown, fallback: 'ACADEMIC' | 'SCHOOL_BASED' = 'ACADEMIC') => {
  const raw = String(value ?? '').trim().toLowerCase().replace(/[^a-z]/g, '');
  if (raw === 'schoolbased') return 'SCHOOL_BASED';
  if (raw === 'academic') return 'ACADEMIC';
  return fallback;
};

const roleLabelFor = (role: string) => {
  if (role === 'ADMIN') return 'Elearn Admin';
  if (role === 'MEMBER') return 'Teacher';
  return 'Student';
};

/** XP leaderboard derived from saved attempts, CBT sessions and completed lessons. */
export const computeLeaderboard = async () => {
  const settings = await SettingsService.get();
  const lessonXp = settings.xp.lessonComplete ?? 20;
  const users = await prisma.elearnUser.findMany({
    where: { role: 'STUDENT', status: 'ACTIVE' },
    include: {
      attempts: { select: { percent: true, xpEarned: true, submittedAt: true } },
      cbtSessions: {
        where: { status: { in: ['SUBMITTED', 'EXPIRED'] } },
        select: { percent: true, xpEarned: true, submittedAt: true, startedAt: true },
      },
      _count: { select: { progress: true } },
    },
    take: 500,
  });

  const rows = users
    .map((user) => {
      const practice = user.attempts.map((attempt) => ({
        percent: attempt.percent,
        xpEarned: attempt.xpEarned ?? 0,
        submittedAt: attempt.submittedAt,
      }));
      const simulator = user.cbtSessions.map((session) => ({
        percent: session.percent,
        xpEarned: session.xpEarned ?? 0,
        submittedAt: session.submittedAt ?? session.startedAt ?? new Date(),
      }));
      const allAttempts = [...practice, ...simulator];
      const attemptXp = allAttempts.reduce((sum, attempt) => sum + (attempt.xpEarned ?? 0), 0);
      const xp = attemptXp + user._count.progress * lessonXp;
      const cbtCount = allAttempts.length;
      const accuracy = cbtCount
        ? Math.round(allAttempts.reduce((sum, attempt) => sum + attempt.percent, 0) / cbtCount)
        : 0;
      const days = new Set(allAttempts.map((attempt) => attempt.submittedAt.toISOString().slice(0, 10)));
      let streak = 0;
      const cursor = new Date();
      cursor.setUTCHours(0, 0, 0, 0);
      if (!days.has(cursor.toISOString().slice(0, 10))) cursor.setUTCDate(cursor.getUTCDate() - 1);
      while (days.has(cursor.toISOString().slice(0, 10))) {
        streak += 1;
        cursor.setUTCDate(cursor.getUTCDate() - 1);
      }
      return {
        userId: user.id,
        name: user.name,
        xp,
        cbtCount,
        accuracy,
        streak,
      };
    })
    .filter((row) => row.xp > 0)
    .sort((a, b) => b.xp - a.xp || b.accuracy - a.accuracy || a.name.localeCompare(b.name));

  return rows.slice(0, 100).map((row, index) => ({
    ...row,
    tone: leaderboardTone(index),
  }));
};

const filterLeaderboardRows = (input: any[], query: any = {}) => {
  let rows = [...input];
  const q = String(query.q ?? '').trim().toLowerCase();
  if (q) rows = rows.filter((entry: any) => String(entry.name ?? '').toLowerCase().includes(q));
  const minCbt = Number(query.minCbt);
  if (Number.isFinite(minCbt) && query.minCbt !== undefined && query.minCbt !== '') {
    rows = rows.filter((entry: any) => entry.cbtCount >= minCbt);
  }
  const sort = String(query.sort ?? 'xp').trim().toLowerCase();
  const dir = String(query.order ?? 'desc').toLowerCase() === 'asc' ? 1 : -1;
  const key = sort === 'accuracy' ? 'accuracy' : sort === 'streak' ? 'streak' : sort === 'cbt' || sort === 'cbtcount' ? 'cbtCount' : 'xp';
  rows.sort((a: any, b: any) => ((Number(a[key]) || 0) - (Number(b[key]) || 0)) * dir || a.name.localeCompare(b.name));
  return rows;
};

export const LeaderboardService = {
  async list(query: any = {}) {
    const rows = filterLeaderboardRows(
      (await computeLeaderboard()).map(({ userId: _userId, ...entry }) => entry),
      query,
    );
    return wantsPagination(query) ? slicePaged(rows, query, 10) : rows;
  },
  async listWithIds(query: any = {}) {
    const rows = filterLeaderboardRows(await computeLeaderboard(), query);
    return wantsPagination(query) ? slicePaged(rows, query, 10) : rows;
  },
};

export const QaAdminService = {
  async listThreads(query: any = {}) {
    const where: any = {};
    if (query.status) {
      const status = String(query.status).toUpperCase();
      if (['OPEN', 'ANSWERED', 'CLOSED', 'HIDDEN'].includes(status)) where.status = status;
    }
    if (query.category) {
      const cat = String(query.category).toUpperCase();
      if (cat === 'ACADEMIC' || cat === 'SCHOOL_BASED') where.category = cat;
    }
    const q = String(query.q ?? '').trim();
    if (q) {
      where.OR = [
        { title: { contains: q, mode: 'insensitive' } },
        { body: { contains: q, mode: 'insensitive' } },
        { authorName: { contains: q, mode: 'insensitive' } },
      ];
    }
    const rows = await prisma.qaThread.findMany({
      where,
      include: qaInclude,
      orderBy: { createdAt: 'desc' },
      take: 300,
    });
    return rows.map((row) => serializeThread(row, { isAdmin: true }));
  },

  async updateThread(id: string, input: any) {
    const existing = await prisma.qaThread.findUnique({ where: { id } });
    if (!existing) throw { status: 404, message: 'Question thread not found.' };
    const data: any = {};
    if (input?.status !== undefined) data.status = parseThreadStatus(input.status, existing.status);
    if (input?.title !== undefined) {
      const title = String(input.title).trim();
      if (title.length < 6) throw { status: 400, message: 'Title is too short.' };
      data.title = title;
    }
    if (input?.category !== undefined) data.category = parseCategory(input.category, existing.category as any);
    const row = await prisma.qaThread.update({ where: { id }, data, include: qaInclude });
    return serializeThread(row, { isAdmin: true });
  },

  async removeThread(id: string) {
    const existing = await prisma.qaThread.findUnique({ where: { id } });
    if (!existing) throw { status: 404, message: 'Question thread not found.' };
    await prisma.qaThread.delete({ where: { id } });
    return { deleted: true };
  },

  async updateAnswer(id: string, input: any) {
    const existing = await prisma.qaAnswer.findUnique({ where: { id } });
    if (!existing) throw { status: 404, message: 'Answer not found.' };
    const data: any = {};
    if (typeof input?.isHidden === 'boolean') data.isHidden = input.isHidden;
    if (typeof input?.isAccepted === 'boolean') data.isAccepted = input.isAccepted;
    if (data.isAccepted === true) {
      await prisma.qaAnswer.updateMany({
        where: { threadId: existing.threadId, id: { not: id } },
        data: { isAccepted: false },
      });
    }
    const row = await prisma.qaAnswer.update({ where: { id }, data });
    return serializeAnswer(row);
  },

  async removeAnswer(id: string) {
    const existing = await prisma.qaAnswer.findUnique({ where: { id } });
    if (!existing) throw { status: 404, message: 'Answer not found.' };
    await prisma.qaAnswer.delete({ where: { id } });
    return { deleted: true };
  },

  async answerAsStaff(threadId: string, bodyInput: unknown, actor: { userId: string; name: string; role: string }) {
    const thread = await prisma.qaThread.findUnique({ where: { id: threadId } });
    if (!thread) throw { status: 404, message: 'Question thread not found.' };
    const body = String(bodyInput ?? '').trim();
    if (body.length < 2) throw { status: 400, message: 'Write an answer before posting.' };
    const answer = await prisma.qaAnswer.create({
      data: {
        threadId: thread.id,
        authorId: actor.userId,
        authorName: actor.name,
        authorRole: roleLabelFor(actor.role),
        body,
        isTeacher: true,
      },
    });
    if (thread.status === 'OPEN') {
      await prisma.qaThread.update({ where: { id: thread.id }, data: { status: 'ANSWERED' } });
    }
    return serializeAnswer(answer);
  },
};

export const QaPublicService = {
  async list(query: any = {}) {
    const where: any = { status: { not: 'HIDDEN' } };
    if (query.category) {
      const raw = String(query.category).trim().toLowerCase().replace(/[^a-z]/g, '');
      if (raw === 'academic') where.category = 'ACADEMIC';
      if (raw === 'schoolbased') where.category = 'SCHOOL_BASED';
    }
    if (query.subject) where.subject = { slug: String(query.subject) };
    const rows = await prisma.qaThread.findMany({
      where,
      include: qaInclude,
      orderBy: { createdAt: 'desc' },
      take: 120,
    });
    return rows.map((row) => serializeThread(row));
  },

  async bySlug(slug: string) {
    const thread = await prisma.qaThread.findUnique({ where: { slug }, include: qaInclude });
    if (!thread || thread.status === 'HIDDEN') throw { status: 404, message: 'Question not found.' };
    prisma.qaThread
      .update({ where: { id: thread.id }, data: { views: { increment: 1 } } })
      .catch(() => {});
    return serializeThread(thread);
  },

  async createThread(
    user: { userId: string; name: string; role: string },
    input: any,
  ) {
    const title = String(input?.title ?? '').trim();
    const body = String(input?.body ?? '').trim();
    if (title.length < 8) throw { status: 400, message: 'Give your question a clear title of at least 8 characters.' };
    if (body.length < 10) throw { status: 400, message: 'Add a little more detail so others can help.' };
    let subjectId: string | null = null;
    if (input?.subjectSlug) {
      const subject = await prisma.subject.findUnique({ where: { slug: String(input.subjectSlug) } });
      subjectId = subject?.id ?? null;
    }
    const slug = await uniqueSlug('qaThread', title);
    const thread = await prisma.qaThread.create({
      data: {
        slug,
        title,
        body,
        category: parseCategory(input?.category, 'ACADEMIC'),
        subjectId,
        authorId: user.userId,
        authorName: user.name,
        authorRole: user.role === 'STUDENT' ? 'Student' : roleLabelFor(user.role),
        status: 'OPEN',
        tags: Array.isArray(input?.tags)
          ? input.tags.map((tag: any) => String(tag).trim().toLowerCase()).filter(Boolean).slice(0, 6)
          : [],
      },
      include: qaInclude,
    });
    return serializeThread(thread);
  },

  async createAnswer(
    user: { userId: string; name: string; role: string },
    slug: string,
    input: any,
  ) {
    const thread = await prisma.qaThread.findUnique({ where: { slug } });
    if (!thread || thread.status === 'HIDDEN') throw { status: 404, message: 'Question not found.' };
    if (thread.status === 'CLOSED') throw { status: 400, message: 'This question is closed for new answers.' };
    const body = String(input?.body ?? '').trim();
    if (body.length < 4) throw { status: 400, message: 'Write a helpful answer before posting.' };
    const isStaffRole = user.role === 'ADMIN' || user.role === 'MEMBER';
    const answer = await prisma.qaAnswer.create({
      data: {
        threadId: thread.id,
        authorId: user.userId,
        authorName: user.name,
        authorRole: roleLabelFor(user.role),
        body,
        isTeacher: isStaffRole,
      },
    });
    if (thread.status === 'OPEN') {
      await prisma.qaThread.update({ where: { id: thread.id }, data: { status: 'ANSWERED' } });
    }
    return serializeAnswer(answer);
  },
};
