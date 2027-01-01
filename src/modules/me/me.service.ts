import { prisma } from '../../lib/prisma';
import {
  formatDate,
  serializeAttemptResult,
  serializeQuestion,
  serializeUser,
} from '../../utils/serializers';

const questionInclude = {
  subject: true,
  examType: true,
  examYear: { include: { examSchool: true } },
  sharedContent: true,
  topics: { include: { topic: true } },
} as const;

const bookmarkFormat = (row: { targetType: string; targetId: string }) =>
  row.targetType === 'VIDEO' ? `video:${row.targetId}` : row.targetId;

const bookmarkList = async (userId: string) => {
  const rows = await prisma.bookmark.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } });
  return rows.map(bookmarkFormat);
};

const completedList = async (userId: string) => {
  const rows = await prisma.lessonProgress.findMany({
    where: { userId },
    include: { lesson: { select: { slug: true } } },
    orderBy: { completedAt: 'desc' },
  });
  return rows.map((row) => row.lesson.slug);
};

export const MeService = {
  async overview(userId: string) {
    const [user, completedLessons, bookmarks, attempts, cbtSessions] = await Promise.all([
      prisma.elearnUser.findUnique({ where: { id: userId } }),
      completedList(userId),
      bookmarkList(userId),
      prisma.practiceAttempt.findMany({
        where: { userId },
        orderBy: { submittedAt: 'desc' },
        take: 25,
        include: {
          exam: {
            include: {
              questions: {
                orderBy: { order: 'asc' },
                include: { question: { include: questionInclude } },
              },
            },
          },
        },
      }),
      prisma.cbtSession.findMany({
        where: { userId, status: { in: ['SUBMITTED', 'EXPIRED'] } },
        orderBy: { submittedAt: 'desc' },
        take: 25,
        include: {
          examType: true,
          questions: {
            orderBy: { order: 'asc' },
            include: { question: { include: questionInclude } },
          },
        },
      }),
    ]);
    if (!user) throw { status: 404, message: 'Account not found.' };

    const practiceResults = attempts.map((attempt) => {
      const questions = (attempt.exam?.questions ?? []).map((link) => link.question).filter(Boolean);
      return {
        submittedAt: attempt.submittedAt,
        result: serializeAttemptResult(attempt, questions, attempt.exam?.title),
      };
    });
    const cbtResults = cbtSessions.map((session) => {
      const answers = (session.answers ?? {}) as Record<string, number>;
      return {
        submittedAt: session.submittedAt ?? session.startedAt,
        result: {
          id: session.id,
          sessionId: session.id,
          examId: session.id,
          examTitle: `${session.examType?.name ?? 'CBT'} Simulator`,
          mode: session.mode,
          status: session.status,
          score: session.score,
          total: session.total,
          percent: session.percent,
          timeSpentSec: session.timeSpentSec,
          date: formatDate(session.submittedAt ?? session.startedAt),
          durationMins: session.durationMins,
          answers,
          xpEarned: session.xpEarned,
          saved: true,
          examType: session.examType
            ? {
                id: session.examType.id,
                slug: session.examType.slug,
                name: session.examType.name,
                icon: session.examType.icon,
              }
            : null,
          subjects: session.subjectSummary,
          config: session.config,
          questions: session.questions.map((link) => ({
            ...serializeQuestion(link.question, { includeAnswer: true }),
            chosen: answers[link.questionId] ?? null,
          })),
        },
      };
    });
    const results = [...practiceResults, ...cbtResults]
      .sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime())
      .slice(0, 25)
      .map((entry) => entry.result);

    return {
      user: serializeUser(user, []),
      completedLessons,
      bookmarks,
      results,
    };
  },

  async toggleLesson(userId: string, slug: string) {
    const lesson = await prisma.lesson.findUnique({ where: { slug } });
    if (!lesson) throw { status: 404, message: 'Lesson not found.' };
    const existing = await prisma.lessonProgress.findUnique({
      where: { userId_lessonId: { userId, lessonId: lesson.id } },
    });
    if (existing) {
      await prisma.lessonProgress.delete({ where: { id: existing.id } });
    } else {
      await prisma.lessonProgress.create({ data: { userId, lessonId: lesson.id } });
    }
    return { completed: !existing, completedLessons: await completedList(userId) };
  },

  async toggleBookmark(userId: string, input: any) {
    const targetType = String(input?.targetType ?? '').trim().toUpperCase();
    const targetId = String(input?.targetId ?? '').trim();
    if (targetType !== 'LESSON' && targetType !== 'VIDEO') {
      throw { status: 400, message: 'Bookmark type must be LESSON or VIDEO.' };
    }
    if (!targetId) throw { status: 400, message: 'Bookmark target is required.' };
    if (targetType === 'LESSON') {
      const lesson = await prisma.lesson.findUnique({ where: { slug: targetId } });
      if (!lesson) throw { status: 404, message: 'Lesson not found.' };
    } else {
      const video = await prisma.videoLesson.findUnique({ where: { slug: targetId } });
      if (!video) throw { status: 404, message: 'Video lesson not found.' };
    }
    const existing = await prisma.bookmark.findUnique({
      where: { userId_targetType_targetId: { userId, targetType, targetId } },
    });
    if (existing) {
      await prisma.bookmark.delete({ where: { id: existing.id } });
    } else {
      await prisma.bookmark.create({ data: { userId, targetType, targetId } });
    }
    return { bookmarked: !existing, bookmarks: await bookmarkList(userId) };
  },
};
