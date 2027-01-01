import { prisma } from '../../lib/prisma';
import {
  enumQuestionType,
  serializeArticle,
  serializeExam,
  serializeExamType,
  serializeExamYear,
  serializeLesson,
  serializePastQuestion,
  serializeQuestion,
  serializeSubject,
  serializeThread,
  serializeUpcomingExam,
  serializeVideo,
} from '../../utils/serializers';
import { computeLeaderboard } from '../community/community.service';

const subjectInclude = {} as const;
const lessonInclude = {
  subject: true,
  resources: { orderBy: { order: 'asc' as const } },
} as const;
const videoInclude = {
  subject: true,
  chapters: { orderBy: { order: 'asc' as const } },
} as const;
const questionInclude = {
  subject: true,
  examType: true,
  examYear: { include: { examSchool: true } },
  sharedContent: true,
  topics: { include: { topic: true } },
} as const;
const examInclude = {
  questions: {
    orderBy: { order: 'asc' as const },
    include: { question: { include: questionInclude } },
  },
} as const;
const threadInclude = {
  subject: true,
  answers: { orderBy: { createdAt: 'asc' as const } },
} as const;
const examTypeInclude = {
  schools: {
    orderBy: [{ order: 'asc' as const }, { name: 'asc' as const }],
    include: {
      years: {
        orderBy: { label: 'asc' as const },
        include: { _count: { select: { questions: true } } },
      },
    },
  },
  years: {
    orderBy: { label: 'asc' as const },
    include: { _count: { select: { questions: true } }, examSchool: true },
  },
  _count: { select: { questions: true } },
};

const publicLeaderboard = async () => {
  const rows = await computeLeaderboard();
  return rows.map(({ userId: _userId, ...entry }) => entry);
};

const subjectWithCounts = (subject: any) => ({
  ...serializeSubject(subject),
  lessonCount: subject._count?.lessons ?? undefined,
  videoCount: subject._count?.videos ?? undefined,
  questionCount: subject._count?.questions ?? undefined,
});

export const PublicService = {
  async home() {
    const [
      examTypes,
      subjects,
      lessons,
      videos,
      exams,
      upcoming,
      threads,
      leaderboard,
      articles,
      lessonCount,
      videoCount,
      examCount,
      threadCount,
      articleCount,
      questionCount,
    ] = await Promise.all([
      prisma.examType.findMany({
        where: { isActive: true },
        include: examTypeInclude,
        orderBy: [{ order: 'asc' }, { name: 'asc' }],
      }),
      prisma.subject.findMany({
        where: { status: 'PUBLISHED' },
        include: subjectInclude,
        orderBy: [{ order: 'asc' }, { name: 'asc' }],
        take: 12,
      }),
      prisma.lesson.findMany({
        where: { status: 'PUBLISHED' },
        include: lessonInclude,
        orderBy: { createdAt: 'asc' },
        take: 4,
      }),
      prisma.videoLesson.findMany({
        where: { status: 'PUBLISHED' },
        include: videoInclude,
        orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
        take: 2,
      }),
      prisma.practiceExam.findMany({
        where: { status: 'PUBLISHED' },
        include: examInclude,
        orderBy: { createdAt: 'asc' },
        take: 2,
      }),
      prisma.upcomingExam.findMany({ orderBy: [{ order: 'asc' }, { createdAt: 'asc' }], take: 4 }),
      prisma.qaThread.findMany({
        where: { status: { not: 'HIDDEN' } },
        include: threadInclude,
        orderBy: { createdAt: 'desc' },
        take: 3,
      }),
      publicLeaderboard(),
      prisma.article.findMany({ where: { status: 'PUBLISHED' }, orderBy: { publishedAt: 'desc' }, take: 3 }),
      prisma.lesson.count({ where: { status: 'PUBLISHED' } }),
      prisma.videoLesson.count({ where: { status: 'PUBLISHED' } }),
      prisma.practiceExam.count({ where: { status: 'PUBLISHED' } }),
      prisma.qaThread.count({ where: { status: { not: 'HIDDEN' } } }),
      prisma.article.count({ where: { status: 'PUBLISHED' } }),
      prisma.question.count({ where: { status: 'PUBLISHED' } }),
    ]);
    return {
      examTypes: examTypes.map(serializeExamType),
      subjects: subjects.map((subject) => subjectWithCounts(subject)),
      lessons: lessons.map((lesson) => serializeLesson(lesson, { includeContent: false })),
      videos: videos.map(serializeVideo),
      practiceExams: exams.map((exam) => serializeExam(exam)),
      upcomingExams: upcoming.map(serializeUpcomingExam),
      qaThreads: threads.map((thread) => serializeThread(thread)),
      leaderboard: leaderboard.slice(0, 5),
      articles: articles.map(serializeArticle),
      stats: {
        subjects: subjects.length,
        lessons: lessonCount,
        videos: videoCount,
        practiceSets: examCount,
        questions: questionCount,
        threads: threadCount,
        articles: articleCount,
      },
    };
  },

  async bootstrap() {
    const [examTypes, subjects, upcoming, lessons, videos, practiceSets, questions, threads, articles] =
      await Promise.all([
        prisma.examType.findMany({
          where: { isActive: true },
          include: examTypeInclude,
          orderBy: [{ order: 'asc' }, { name: 'asc' }],
        }),
        prisma.subject.findMany({
          where: { status: 'PUBLISHED' },
          include: subjectInclude,
          orderBy: [{ order: 'asc' }, { name: 'asc' }],
        }),
        prisma.upcomingExam.findMany({ orderBy: [{ order: 'asc' }, { createdAt: 'asc' }] }),
        prisma.lesson.count({ where: { status: 'PUBLISHED' } }),
        prisma.videoLesson.count({ where: { status: 'PUBLISHED' } }),
        prisma.practiceExam.count({ where: { status: 'PUBLISHED' } }),
        prisma.question.count({ where: { status: 'PUBLISHED' } }),
        prisma.qaThread.count({ where: { status: { not: 'HIDDEN' } } }),
        prisma.article.count({ where: { status: 'PUBLISHED' } }),
      ]);
    return {
      examTypes: examTypes.map(serializeExamType),
      subjects: subjects.map(serializeSubject),
      upcomingExams: upcoming.map(serializeUpcomingExam),
      counts: {
        subjects: subjects.length,
        lessons,
        videos,
        practiceSets,
        questions,
        pastQuestions: questions,
        threads,
        articles,
      },
    };
  },

  async listSubjects() {
    const rows = await prisma.subject.findMany({
      where: { status: 'PUBLISHED' },
      include: {
        _count: { select: { lessons: true, videos: true, questions: true } },
      },
      orderBy: [{ order: 'asc' }, { name: 'asc' }],
    });
    return rows.map(subjectWithCounts);
  },

  async subjectDetail(slug: string) {
    const subject = await prisma.subject.findFirst({
      where: { slug, status: 'PUBLISHED' },
      include: subjectInclude,
    });
    if (!subject) throw { status: 404, message: 'Subject not found.' };
    const [lessons, videos, pastQuestionsCount] = await Promise.all([
      prisma.lesson.findMany({
        where: { subjectId: subject.id, status: 'PUBLISHED' },
        include: lessonInclude,
        orderBy: [{ unit: 'asc' }, { createdAt: 'asc' }],
      }),
      prisma.videoLesson.findMany({
        where: { subjectId: subject.id, status: 'PUBLISHED' },
        include: videoInclude,
        orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
      }),
      prisma.question.count({ where: { subjectId: subject.id, status: 'PUBLISHED' } }),
    ]);
    return {
      subject: serializeSubject(subject),
      lessons: lessons.map((lesson) => serializeLesson(lesson, { includeContent: false })),
      videos: videos.map(serializeVideo),
      pastQuestionsCount,
    };
  },

  async listExamTypes(query: any = {}) {
    const where: any = { isActive: true };
    if (String(query.home ?? '') === '1' || String(query.home) === 'true') where.showOnHome = true;
    const rows = await prisma.examType.findMany({
      where,
      include: examTypeInclude,
      orderBy: [{ order: 'asc' }, { name: 'asc' }],
    });
    return rows.map(serializeExamType);
  },

  async listExamYears(examTypeSlug: string) {
    const examType = await prisma.examType.findFirst({
      where: { slug: examTypeSlug, isActive: true },
    });
    if (!examType) throw { status: 404, message: 'Exam type not found.' };
    const rows = await prisma.examYear.findMany({
      where: { examTypeId: examType.id },
      include: { _count: { select: { questions: true } }, examSchool: true },
      orderBy: { label: 'asc' },
    });
    return rows.map(serializeExamYear);
  },

  async listLessons(query: any = {}) {
    const where: any = { status: 'PUBLISHED' };
    if (query.subject) where.subject = { slug: String(query.subject) };
    const rows = await prisma.lesson.findMany({
      where,
      include: lessonInclude,
      orderBy: [{ unit: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map((lesson) => serializeLesson(lesson, { includeContent: false }));
  },

  async lessonDetail(slug: string) {
    const lesson = await prisma.lesson.findFirst({
      where: { slug, status: 'PUBLISHED' },
      include: lessonInclude,
    });
    if (!lesson) throw { status: 404, message: 'Lesson not found.' };
    const siblings = await prisma.lesson.findMany({
      where: { subjectId: lesson.subjectId, status: 'PUBLISHED' },
      select: { slug: true, title: true },
      orderBy: { createdAt: 'asc' },
    });
    const index = siblings.findIndex((item) => item.slug === lesson.slug);
    const prev = index > 0 ? siblings[index - 1] : null;
    const next = index >= 0 && index < siblings.length - 1 ? siblings[index + 1] : null;
    return {
      ...serializeLesson(lesson, { includeContent: true }),
      prevLesson: prev ? { slug: prev.slug, title: prev.title } : null,
      nextLesson: next ? { slug: next.slug, title: next.title } : null,
    };
  },

  async listVideos(query: any = {}) {
    const where: any = { status: 'PUBLISHED' };
    if (query.subject) where.subject = { slug: String(query.subject) };
    const rows = await prisma.videoLesson.findMany({
      where,
      include: videoInclude,
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map(serializeVideo);
  },

  async videoDetail(slug: string) {
    const video = await prisma.videoLesson.findFirst({
      where: { slug, status: 'PUBLISHED' },
      include: videoInclude,
    });
    if (!video) throw { status: 404, message: 'Video lesson not found.' };
    prisma.videoLesson.update({ where: { id: video.id }, data: { views: { increment: 1 } } }).catch(() => {});
    const related = await prisma.videoLesson.findMany({
      where: { status: 'PUBLISHED', id: { not: video.id } },
      include: videoInclude,
      take: 3,
      orderBy: { updatedAt: 'desc' },
    });
    return {
      ...serializeVideo(video),
      views: video.views + 1,
      related: related.map(serializeVideo),
    };
  },

  async listPractice() {
    const rows = await prisma.practiceExam.findMany({
      where: { status: 'PUBLISHED' },
      include: examInclude,
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((exam) => serializeExam(exam));
  },

  async practiceDetail(id: string) {
    const exam = await prisma.practiceExam.findFirst({
      where: { id, status: 'PUBLISHED' },
      include: examInclude,
    });
    if (!exam) throw { status: 404, message: 'Practice set not found.' };
    return serializeExam(exam, { includeQuestions: true, includeAnswers: false });
  },

  /** Subject study route: /study/:subjectSlug/past-questions (paginated, earliest year first). */
  async listPastQuestions(query: any = {}) {
    const subjectSlug = String(query.subject ?? query.subjectSlug ?? '').trim();
    const examTypeSlug = String(query.examType ?? query.examTypeSlug ?? '').trim();
    const yearRaw = String(query.year ?? '').trim();
    const examSchoolRaw = String(query.examSchoolId ?? query.examSchool ?? '').trim();
    const questionTypeRaw = String(query.questionType ?? query.type ?? '').trim().toUpperCase();
    const topic = String(query.topic ?? '').trim();
    const q = String(query.q ?? '').trim();
    const page = Math.max(1, Math.floor(Number(query.page) || 1));
    const limit = Math.min(50, Math.max(1, Math.floor(Number(query.limit) || 10)));

    let subjectId: string | undefined;
    if (subjectSlug) {
      const subject = await prisma.subject.findFirst({ where: { slug: subjectSlug, status: 'PUBLISHED' } });
      if (!subject) throw { status: 404, message: 'Subject not found.' };
      subjectId = subject.id;
    }
    let examTypeId: string | undefined;
    if (examTypeSlug) {
      const examType = await prisma.examType.findFirst({ where: { slug: examTypeSlug, isActive: true } });
      if (!examType) throw { status: 404, message: 'Exam type not found.' };
      examTypeId = examType.id;
    }

    const where: any = { status: 'PUBLISHED' };
    if (subjectId) where.subjectId = subjectId;
    if (examTypeId) where.examTypeId = examTypeId;
    if (yearRaw || examSchoolRaw) {
      const yearWhere: any = {};
      if (yearRaw) {
        const year = Number(yearRaw);
        yearWhere.OR = [
          { label: yearRaw },
          ...(Number.isInteger(year) ? [{ year }] : []),
          { id: yearRaw },
        ];
      }
      if (examSchoolRaw) yearWhere.examSchool = { OR: [{ id: examSchoolRaw }, { slug: examSchoolRaw }] };
      where.examYear = yearWhere;
    }
    if (['OBJECTIVE', 'THEORY', 'PRACTICAL'].includes(questionTypeRaw)) {
      where.questionType = enumQuestionType(questionTypeRaw);
    }
    if (topic) {
      where.topics = { some: { topic: { name: { contains: topic, mode: 'insensitive' } } } };
    }
    if (q) {
      where.OR = [
        { question: { contains: q, mode: 'insensitive' } },
        { topics: { some: { topic: { name: { contains: q, mode: 'insensitive' } } } } },
        { explanation: { contains: q, mode: 'insensitive' } },
        { sharedContent: { title: { contains: q, mode: 'insensitive' } } },
      ];
    }

    const [total, rows, examTypes, topicRows] = await Promise.all([
      prisma.question.count({ where }),
      prisma.question.findMany({
        where,
        include: questionInclude,
        orderBy: [{ examYear: { label: 'asc' } }, { order: 'asc' }, { createdAt: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.examType.findMany({
        where: { isActive: true },
        include: examTypeInclude,
        orderBy: [{ order: 'asc' }, { name: 'asc' }],
      }),
      prisma.topic.findMany({
        where: subjectId ? { subjectId } : {},
        select: { name: true },
        orderBy: [{ order: 'asc' }, { name: 'asc' }],
      }),
    ]);
    const pages = Math.max(1, Math.ceil(total / limit));
    return {
      items: rows.map(serializePastQuestion),
      meta: { total, page, limit, pages },
      facets: {
        examTypes: examTypes.map(serializeExamType),
        topics: topicRows.map((row) => row.name).filter(Boolean),
      },
    };
  },

  async leaderboard() {
    return publicLeaderboard();
  },

  async listNews() {
    const rows = await prisma.article.findMany({
      where: { status: 'PUBLISHED' },
      orderBy: { publishedAt: 'desc' },
    });
    return rows.map(serializeArticle);
  },

  async articleDetail(slug: string) {
    const article = await prisma.article.findFirst({ where: { slug, status: 'PUBLISHED' } });
    if (!article) throw { status: 404, message: 'Article not found.' };
    return serializeArticle(article);
  },

  async search(rawQuery: unknown) {
    const q = String(rawQuery ?? '').trim();
    const empty = { subjects: [], lessons: [], videos: [], pastQuestions: [], threads: [], articles: [] };
    if (!q) return empty;
    const contains = { contains: q, mode: 'insensitive' as const };
    const [subjects, lessons, videos, pastQuestions, threads, articles] = await Promise.all([
      prisma.subject.findMany({
        where: { status: 'PUBLISHED', OR: [{ name: contains }, { description: contains }, { slug: contains }] },
        include: subjectInclude,
        take: 12,
      }),
      prisma.lesson.findMany({
        where: { status: 'PUBLISHED', OR: [{ title: contains }, { summary: contains }, { unit: contains }] },
        include: lessonInclude,
        take: 12,
      }),
      prisma.videoLesson.findMany({
        where: { status: 'PUBLISHED', OR: [{ title: contains }, { description: contains }] },
        include: videoInclude,
        take: 12,
      }),
      prisma.question.findMany({
        where: {
          status: 'PUBLISHED',
          OR: [
            { question: contains },
            { topics: { some: { topic: { name: contains } } } },
            { explanation: contains },
          ],
        },
        include: questionInclude,
        take: 12,
        orderBy: [{ examYear: { label: 'desc' } }, { order: 'asc' }],
      }),
      prisma.qaThread.findMany({
        where: {
          status: { not: 'HIDDEN' },
          OR: [{ title: contains }, { body: contains }, { authorName: contains }],
        },
        include: threadInclude,
        take: 12,
      }),
      prisma.article.findMany({
        where: { status: 'PUBLISHED', OR: [{ title: contains }, { excerpt: contains }, { category: contains }] },
        take: 12,
        orderBy: { publishedAt: 'desc' },
      }),
    ]);
    return {
      subjects: subjects.map(serializeSubject),
      lessons: lessons.map((lesson) => serializeLesson(lesson, { includeContent: false })),
      videos: videos.map(serializeVideo),
      pastQuestions: pastQuestions.map(serializePastQuestion),
      threads: threads.map((thread) => serializeThread(thread)),
      articles: articles.map(serializeArticle),
    };
  },

  async aiQuiz() {
    const rows = await prisma.question.findMany({
      where: { status: 'PUBLISHED', questionType: 'OBJECTIVE' },
      include: questionInclude,
      take: 120,
    });
    if (rows.length === 0) throw { status: 404, message: 'No quiz questions available yet.' };
    const picked = rows[Math.floor(Math.random() * rows.length)];
    return serializeQuestion(picked, { includeAnswer: true });
  },

  async sitemap() {
    const [subjects, lessons, videos, articles] = await Promise.all([
      prisma.subject.findMany({ where: { status: 'PUBLISHED' }, select: { slug: true, updatedAt: true } }),
      prisma.lesson.findMany({ where: { status: 'PUBLISHED' }, select: { slug: true, updatedAt: true } }),
      prisma.videoLesson.findMany({ where: { status: 'PUBLISHED' }, select: { slug: true, updatedAt: true } }),
      prisma.article.findMany({ where: { status: 'PUBLISHED' }, select: { slug: true, updatedAt: true } }),
    ]);
    return { subjects, lessons, videos, articles };
  },
};
