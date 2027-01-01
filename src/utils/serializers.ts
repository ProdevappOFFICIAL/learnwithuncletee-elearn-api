/** Serializers map Prisma rows to the DTO shapes used by the Learnwithuncletee Elearn web app. */

import {
  displayQuestionFormat,
  extractBlankIds,
  normalizeQuestionFormat,
  stripAnswerConfigForStudent,
} from './question-format';

export const splitParagraphs = (value?: string | null): string[] =>
  String(value ?? '')
    .split(/\r?\n\s*\r?\n/)
    .map((part) => part.trim())
    .filter(Boolean);

export const joinParagraphs = (value: unknown): string => {
  if (Array.isArray(value)) {
    return value
      .map((part) => String(part ?? '').trim())
      .filter(Boolean)
      .join('\n\n');
  }
  return String(value ?? '').trim();
};

export const formatClock = (seconds: number) => {
  const safe = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
};

export const parseClock = (value: unknown): number => {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, Math.floor(value));
  const raw = String(value ?? '').trim();
  if (/^\d+$/.test(raw)) return Number(raw);
  const [minutes = 0, seconds = 0] = raw.split(':').map((part) => Number(part) || 0);
  return Math.max(0, minutes * 60 + seconds);
};

export const relativeTime = (value: Date | string): string => {
  const date = value instanceof Date ? value : new Date(value);
  const diff = Date.now() - date.getTime();
  if (!Number.isFinite(diff)) return '';
  if (diff < 60_000) return 'Just now';
  const mins = Math.floor(diff / 60_000);
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'Yesterday';
  if (days < 30) return `${days} days ago`;
  return date.toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric' });
};

export const formatDate = (value: Date | string): string => {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric' });
};

export const displayBody = (body?: string | null): string => {
  if (!body) return '';
  return body === 'SCHOOL' ? 'School' : body;
};

export const enumBody = (value: unknown): 'JAMB' | 'WAEC' | 'NECO' | 'BECE' | 'SCHOOL' => {
  const raw = String(value ?? '').trim().toUpperCase();
  if (['JAMB', 'WAEC', 'NECO', 'BECE', 'SCHOOL'].includes(raw)) return raw as any;
  return 'SCHOOL';
};

export const displayDifficulty = (value?: string | null): 'Easy' | 'Medium' | 'Hard' => {
  const raw = String(value ?? '').trim().toUpperCase();
  if (raw === 'EASY') return 'Easy';
  if (raw === 'HARD') return 'Hard';
  return 'Medium';
};

export const enumDifficulty = (value: unknown): 'EASY' | 'MEDIUM' | 'HARD' => {
  const raw = String(value ?? '').trim().toUpperCase();
  if (raw === 'EASY') return 'EASY';
  if (raw === 'HARD') return 'HARD';
  return 'MEDIUM';
};

export const displayQuestionType = (value?: string | null): 'Objective' | 'Theory' | 'Practical' => {
  const raw = String(value ?? '').trim().toUpperCase();
  if (raw === 'THEORY') return 'Theory';
  if (raw === 'PRACTICAL') return 'Practical';
  return 'Objective';
};

export const enumQuestionType = (value: unknown): 'OBJECTIVE' | 'THEORY' | 'PRACTICAL' => {
  const raw = String(value ?? '').trim().toUpperCase();
  if (raw === 'THEORY') return 'THEORY';
  if (raw === 'PRACTICAL') return 'PRACTICAL';
  return 'OBJECTIVE';
};

const TONES = [
  'from-amber-400 to-orange-600',
  'from-emerald-400 to-teal-600',
  'from-sky-400 to-indigo-600',
  'from-violet-400 to-purple-600',
  'from-rose-400 to-pink-600',
  'from-cyan-400 to-blue-600',
  'from-lime-400 to-green-600',
  'from-orange-400 to-amber-600',
  'from-teal-400 to-emerald-600',
  'from-fuchsia-400 to-pink-600',
];

export const leaderboardTone = (index: number) => TONES[index % TONES.length];

export const answerTone = (answer: { isAi?: boolean | null; isTeacher?: boolean | null }) =>
  answer.isAi
    ? 'bg-brand-50 text-brand-800'
    : answer.isTeacher
      ? 'bg-sky-100 text-sky-800'
      : 'bg-emerald-100 text-emerald-800';

// ─── Accounts ──────────────────────────────────────────────────────────────────

export const serializeUser = (user: any, permissions?: string[]) => {
  const base: Record<string, any> = {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status,
    avatarUrl: user.avatarUrl ?? null,
    linkedFromSchool: Boolean(user.linkedFromSchool),
    hasPassword: Boolean(user.passwordHash),
    lastLoginAt: user.lastLoginAt ?? null,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
  if (permissions !== undefined) base.permissions = permissions;
  return base;
};

// ─── Curriculum ────────────────────────────────────────────────────────────────

export const serializeSubject = (subject: any) => ({
  id: subject.id,
  slug: subject.slug,
  name: subject.name,
  icon: subject.icon ?? 'book-open',
  gradient: subject.gradient,
  description: subject.description,
  order: subject.order,
  status: subject.status,
});

export const serializeTopic = (topic: any) => ({
  id: topic.id,
  subjectId: topic.subjectId,
  subjectSlug: topic.subject?.slug ?? '',
  subjectName: topic.subject?.name ?? '',
  name: topic.name,
  slug: topic.slug,
  description: topic.description ?? '',
  order: topic.order ?? 0,
  status: topic.status,
  questionCount: topic._count?.questions ?? topic.questionCount ?? undefined,
  createdAt: topic.createdAt,
  updatedAt: topic.updatedAt,
});

export const serializeSharedContent = (row: any) => ({
  id: row.id,
  subjectId: row.subjectId,
  subjectSlug: row.subject?.slug ?? '',
  subjectName: row.subject?.name ?? '',
  title: row.title,
  caption: row.caption ?? '',
  body: row.body ?? '',
  status: row.status,
  questionCount: row._count?.questions ?? row.questionCount ?? 0,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

export const serializeLesson = (lesson: any, opts: { includeContent?: boolean } = {}) => ({
  id: lesson.id,
  slug: lesson.slug,
  subjectId: lesson.subjectId,
  subjectSlug: lesson.subject?.slug ?? '',
  subjectName: lesson.subject?.name ?? '',
  subjectIcon: lesson.subject?.icon ?? 'book-open',
  title: lesson.title,
  summary: lesson.summary ?? '',
  unit: lesson.unit ?? '',
  durationMins: lesson.durationMins,
  objectives: lesson.objectives ?? [],
  content: opts.includeContent === false ? [] : splitParagraphs(lesson.content),
  keyPoints: lesson.keyPoints ?? [],
  resources: (lesson.resources ?? []).map((resource: any) => ({
    label: resource.label,
    type: resource.type,
    url: resource.url ?? null,
  })),
  status: lesson.status,
  createdAt: lesson.createdAt,
  updatedAt: lesson.updatedAt,
});

export const serializeVideo = (video: any) => ({
  id: video.id,
  slug: video.slug,
  subjectId: video.subjectId,
  subjectSlug: video.subject?.slug ?? '',
  subjectName: video.subject?.name ?? '',
  subjectIcon: video.subject?.icon ?? 'book-open',
  title: video.title,
  description: video.description ?? '',
  durationMins: video.durationMins,
  views: video.views,
  videoUrl: video.videoUrl ?? null,
  icon: video.icon ?? 'video',
  gradient: video.gradient,
  status: video.status,
  chapters: (video.chapters ?? [])
    .slice()
    .sort((a: any, b: any) => a.order - b.order || a.atSeconds - b.atSeconds)
    .map((chapter: any) => ({
      id: chapter.id,
      at: formatClock(chapter.atSeconds),
      atSeconds: chapter.atSeconds,
      label: chapter.label,
    })),
  createdAt: video.createdAt,
  updatedAt: video.updatedAt,
});

// ─── Exam hierarchy & assessment ───────────────────────────────────────────────

export const serializeExamYear = (year: any) => ({
  id: year.id,
  examTypeId: year.examTypeId,
  examSchoolId: year.examSchoolId ?? null,
  examSchoolName: year.examSchool?.name ?? '',
  examSchoolSlug: year.examSchool?.slug ?? '',
  label: year.label ?? (year.year != null ? String(year.year) : ''),
  year: year.year ?? year.label ?? '',
  questionCount: year._count?.questions ?? year.questionCount,
  createdAt: year.createdAt,
  updatedAt: year.updatedAt,
});

const yearSortValue = (year: any) => {
  const label = String(year?.label ?? year?.year ?? '');
  const n = Number(label);
  return Number.isFinite(n) ? n : Number(year?.year) || 0;
};

export const serializeExamType = (type: any) => ({
  id: type.id,
  slug: type.slug,
  name: type.name,
  description: type.description ?? '',
  icon: type.icon ?? 'graduation-cap',
  order: type.order ?? 0,
  isActive: Boolean(type.isActive),
  showOnHome: Boolean(type.showOnHome),
  usesExamSchools: Boolean(type.usesExamSchools),
  simulatorConfig: type.simulatorConfig ?? null,
  yearCount: type._count?.years ?? type.years?.length ?? 0,
  questionCount: type._count?.questions ?? type.questionCount,
  schools: Array.isArray(type.schools)
    ? type.schools
        .slice()
        .sort((a: any, b: any) => (a.order ?? 0) - (b.order ?? 0) || String(a.name).localeCompare(String(b.name)))
        .map((school: any) => ({
          id: school.id,
          examTypeId: school.examTypeId,
          name: school.name,
          slug: school.slug,
          order: school.order ?? 0,
          isActive: Boolean(school.isActive),
          years: Array.isArray(school.years)
            ? school.years.slice().sort((a: any, b: any) => yearSortValue(a) - yearSortValue(b)).map(serializeExamYear)
            : undefined,
        }))
    : undefined,
  years: Array.isArray(type.years)
    ? type.years
        .slice()
        .sort((a: any, b: any) => yearSortValue(a) - yearSortValue(b) || String(a.label ?? '').localeCompare(String(b.label ?? '')))
        .map(serializeExamYear)
    : undefined,
  createdAt: type.createdAt,
  updatedAt: type.updatedAt,
});

const questionTopics = (question: any) => {
  const links = Array.isArray(question.topics) ? question.topics : [];
  return links
    .map((link: any) => link.topic ?? link)
    .filter((topic: any) => topic && topic.id)
    .map((topic: any) => ({
      id: topic.id,
      name: topic.name ?? '',
      slug: topic.slug ?? '',
    }));
};

const questionShared = (question: any) => {
  const shared = question.sharedContent;
  if (!shared || !shared.id) return null;
  return {
    id: shared.id,
    title: shared.title ?? '',
    caption: shared.caption ?? '',
    body: shared.body ?? '',
    status: shared.status ?? 'PUBLISHED',
  };
};

export const serializeQuestion = (question: any, opts: { includeAnswer?: boolean } = {}) => {
  const options = Array.isArray(question.options) ? question.options.map(String) : [];
  const format = normalizeQuestionFormat(question.questionFormat, question.questionType);
  const topics = questionTopics(question);
  const primary = topics[0];
  const includeAnswer = opts.includeAnswer !== false;
  const base: Record<string, any> = {
    id: question.id,
    examTypeId: question.examTypeId,
    examTypeSlug: question.examType?.slug ?? '',
    examTypeName: question.examType?.name ?? '',
    examYearId: question.examYearId,
    examYear: question.examYear?.label ?? question.examYear?.year ?? null,
    year: question.examYear?.label ?? question.examYear?.year ?? null,
    examYearLabel: question.examYear?.label ?? (question.examYear?.year != null ? String(question.examYear.year) : ''),
    examSchoolId: question.examYear?.examSchoolId ?? null,
    examSchoolName: question.examYear?.examSchool?.name ?? '',
    subjectId: question.subjectId,
    subjectSlug: question.subject?.slug ?? '',
    subjectName: question.subject?.name ?? '',
    subjectIcon: question.subject?.icon ?? 'book-open',
    questionType: displayQuestionType(question.questionType),
    questionFormat: format,
    questionFormatLabel: displayQuestionFormat(format),
    answerConfig: includeAnswer
      ? (question.answerConfig ?? null)
      : stripAnswerConfigForStudent(format, question.answerConfig),
    blankIds: format === 'FILL_BLANK' ? extractBlankIds(question.question) : [],
    topicIds: topics.map((topic: any) => topic.id),
    topics,
    topicId: primary?.id ?? null,
    topic: primary?.name ?? '',
    topicSlug: primary?.slug ?? '',
    sharedContentId: question.sharedContentId ?? null,
    sharedContent: questionShared(question),
    question: question.question,
    options,
    diagramUrl: question.diagramUrl ?? null,
    difficulty: displayDifficulty(question.difficulty),
    status: question.status,
    order: question.order ?? 0,
    createdAt: question.createdAt,
    updatedAt: question.updatedAt,
  };
  if (includeAnswer) {
    base.answer = question.answerIndex;
    base.answerIndex = question.answerIndex;
    base.explanation = question.explanation ?? '';
    base.modelAnswer = question.modelAnswer ?? '';
  }
  return base;
};

/** Student-facing question for an in-progress CBT session (never includes answers). */
export const serializeCbtQuestion = (question: any, extra: Record<string, any> = {}) => {
  const format = normalizeQuestionFormat(question.questionFormat, question.questionType);
  const topics = questionTopics(question);
  return {
    id: question.id,
    examTypeSlug: question.examType?.slug ?? '',
    examTypeName: question.examType?.name ?? '',
    examYear: question.examYear?.label ?? question.examYear?.year ?? null,
    year: question.examYear?.label ?? question.examYear?.year ?? null,
    examYearLabel: question.examYear?.label ?? (question.examYear?.year != null ? String(question.examYear.year) : ''),
    examSchoolId: question.examYear?.examSchoolId ?? null,
    examSchoolName: question.examYear?.examSchool?.name ?? '',
    subjectId: question.subjectId,
    subjectSlug: question.subject?.slug ?? '',
    subjectName: question.subject?.name ?? '',
    subjectIcon: question.subject?.icon ?? 'book-open',
    questionType: displayQuestionType(question.questionType),
    questionFormat: format,
    questionFormatLabel: displayQuestionFormat(format),
    answerConfig: stripAnswerConfigForStudent(format, question.answerConfig),
    blankIds: format === 'FILL_BLANK' ? extractBlankIds(question.question) : [],
    topicIds: topics.map((topic: any) => topic.id),
    topics,
    topicId: topics[0]?.id ?? null,
    topic: topics[0]?.name ?? '',
    topicSlug: topics[0]?.slug ?? '',
    sharedContentId: question.sharedContentId ?? null,
    sharedContent: questionShared(question),
    question: question.question,
    options: Array.isArray(question.options) ? question.options.map(String) : [],
    diagramUrl: question.diagramUrl ?? null,
    difficulty: displayDifficulty(question.difficulty),
    ...extra,
  };
};

export const serializePastQuestion = (question: any) =>
  serializeQuestion(question, { includeAnswer: true });

export const serializeExam = (exam: any, opts: { includeQuestions?: boolean; includeAnswers?: boolean } = {}) => {
  const links = (exam.questions ?? [])
    .slice()
    .sort((a: any, b: any) => a.order - b.order);
  const questions = links.map((link: any) => link.question).filter(Boolean);
  const subjectSlugs = Array.from(
    new Set(questions.map((question: any) => question.subject?.slug).filter(Boolean)),
  ) as string[];
  const base: Record<string, any> = {
    id: exam.id,
    title: exam.title,
    body: displayBody(exam.body),
    description: exam.description ?? '',
    durationMins: exam.durationMins,
    difficulty: displayDifficulty(exam.difficulty),
    passMark: exam.passMark,
    status: exam.status,
    attempts: exam.attemptsCount,
    questionIds: links.map((link: any) => link.questionId),
    questionCount: links.length,
    subjectSlugs,
    createdAt: exam.createdAt,
    updatedAt: exam.updatedAt,
  };
  if (opts.includeQuestions) {
    base.questions = questions.map((question: any) =>
      serializeQuestion(question, { includeAnswer: opts.includeAnswers === true }),
    );
  }
  return base;
};

// ─── Community ─────────────────────────────────────────────────────────────────

const displayCategory = (category: string) =>
  category === 'SCHOOL_BASED' ? 'School-based' : 'Academic';

export const serializeAnswer = (answer: any) => ({
  id: answer.id,
  author: answer.authorName,
  role: answer.authorRole,
  tone: answerTone(answer),
  body: answer.body,
  upvotes: answer.upvotes,
  createdAt: relativeTime(answer.createdAt),
  accepted: Boolean(answer.isAccepted),
  teacher: Boolean(answer.isTeacher),
  ai: Boolean(answer.isAi),
  hidden: Boolean(answer.isHidden),
});

export const serializeThread = (thread: any, opts: { isAdmin?: boolean } = {}) => ({
  id: thread.id,
  slug: thread.slug,
  title: thread.title,
  body: thread.body,
  category: displayCategory(thread.category),
  subjectSlug: thread.subject?.slug ?? '',
  subjectName: thread.subject?.name ?? '',
  subjectIcon: thread.subject?.icon ?? 'book-open',
  author: thread.authorName,
  authorRole: thread.authorRole,
  authorId: thread.authorId ?? null,
  createdAt: relativeTime(thread.createdAt),
  rawCreatedAt: thread.createdAt,
  views: thread.views,
  upvotes: thread.upvotes,
  tags: thread.tags ?? [],
  status: thread.status,
  answers: (thread.answers ?? [])
    .filter((answer: any) => opts.isAdmin || !answer.isHidden)
    .map(serializeAnswer),
});

// ─── News & milestones ─────────────────────────────────────────────────────────

export const serializeArticle = (article: any) => ({
  id: article.id,
  slug: article.slug,
  title: article.title,
  excerpt: article.excerpt ?? '',
  category: article.category,
  date: formatDate(article.publishedAt ?? article.createdAt),
  rawDate: article.publishedAt ?? article.createdAt,
  readMins: article.readMins,
  icon: article.icon ?? 'newspaper',
  gradient: article.gradient,
  coverUrl: article.coverUrl ?? null,
  body: String(article.body ?? ''),
  status: article.status,
  createdAt: article.createdAt,
  updatedAt: article.updatedAt,
});

export const serializeUpcomingExam = (exam: any) => ({
  id: exam.id,
  title: exam.title,
  body: exam.body,
  date: exam.date,
  daysLeft: exam.daysLeft,
  icon: exam.icon ?? 'calendar-days',
  order: exam.order,
});

// ─── Attempt results ───────────────────────────────────────────────────────────

export const serializeAttemptResult = (attempt: any, questions: any[], examTitle?: string) => {
  const answers = (attempt.answers ?? {}) as Record<string, number>;
  return {
    id: attempt.id,
    examId: attempt.examId,
    examTitle: examTitle ?? attempt.exam?.title ?? 'CBT Practice',
    score: attempt.score,
    total: attempt.total,
    percent: attempt.percent,
    timeSpentSec: attempt.timeSpentSec,
    date: formatDate(attempt.submittedAt ?? attempt.date ?? new Date()),
    answers,
    xpEarned: attempt.xpEarned ?? 0,
    saved: true,
    questions: questions.map((question) => ({
      ...serializeQuestion(question, { includeAnswer: true }),
      chosen: answers[question.id] ?? null,
    })),
  };
};
