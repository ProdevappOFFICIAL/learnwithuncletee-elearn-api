import 'dotenv/config';
import { PrismaClient, type Difficulty, type ExamBody } from '@prisma/client';
import {
  ARTICLES,
  CLASSES,
  LEADERBOARD,
  LESSONS,
  PAST_QUESTIONS,
  PRACTICE_EXAMS,
  PRACTICE_QUESTIONS,
  QA_THREADS,
  SUBJECTS,
  UPCOMING_EXAMS,
  VIDEOS,
} from './seed-data';

const prisma = new PrismaClient();

const joinParas = (value: unknown) =>
  Array.isArray(value)
    ? value
        .map((part) => String(part ?? '').trim())
        .filter(Boolean)
        .join('\n\n')
    : String(value ?? '').trim();

const parseClock = (value: string) => {
  const [minutes = 0, seconds = 0] = String(value ?? '')
    .split(':')
    .map((part) => Number(part) || 0);
  return minutes * 60 + seconds;
};

const enumBody = (value: unknown): ExamBody => {
  const raw = String(value ?? '').trim().toUpperCase();
  if (['JAMB', 'WAEC', 'NECO', 'BECE', 'SCHOOL'].includes(raw)) return raw as ExamBody;
  return 'SCHOOL';
};

const enumDifficulty = (value: unknown): Difficulty => {
  const raw = String(value ?? '').trim().toUpperCase();
  if (raw === 'EASY' || raw === 'HARD') return raw;
  return 'MEDIUM';
};

/** Icon keys rendered by the web app (Lucide registry) instead of emojis. */
const SUBJECT_ICONS: Record<string, string> = {
  mathematics: 'calculator',
  'english-language': 'book-open',
  'basic-science': 'microscope',
  physics: 'atom',
  chemistry: 'flask-conical',
  biology: 'dna',
  economics: 'trending-up',
  government: 'landmark',
  literature: 'book-marked',
  'computer-studies': 'monitor',
  'civic-education': 'scale',
  'agricultural-science': 'sprout',
};

const ARTICLE_ICONS: Record<string, string> = {
  'how-to-score-above-300-in-the-2027-jamb-utme': 'target',
  '5-study-habits-that-actually-work-for-secondary-school-students': 'book-open',
  '2027-exam-timetable-guide-waec-neco-bece-jamb': 'calendar-days',
  'how-to-answer-summary-questions-in-english': 'pen-line',
};

const EXAM_ICONS: Record<string, string> = {
  'mock-1': 'pen-line',
  'jamb-1': 'target',
  'waec-1': 'graduation-cap',
};

const slugifyEmail = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '');

async function main() {
  // 1. Classes
  const classIdBySlug = new Map<string, string>();
  for (const [index, cls] of CLASSES.entries()) {
    const row = await prisma.classLevel.upsert({
      where: { slug: cls.slug },
      create: { slug: cls.slug, name: cls.name, level: cls.level, order: index },
      update: { name: cls.name, level: cls.level, order: index },
    });
    classIdBySlug.set(cls.slug, row.id);
  }

  // 2. Subjects
  const subjectIdBySlug = new Map<string, string>();
  const subjectClassSlugs = new Map<string, string[]>();
  for (const [index, subject] of SUBJECTS.entries()) {
    const classIds = subject.classSlugs
      .map((slug: string) => classIdBySlug.get(slug))
      .filter(Boolean) as string[];
    const row = await prisma.subject.upsert({
      where: { slug: subject.slug },
      create: {
        slug: subject.slug,
        name: subject.name,
        emoji: subject.emoji,
        icon: SUBJECT_ICONS[subject.slug] ?? 'book-open',
        gradient: subject.gradient,
        description: subject.description,
        order: index,
        status: 'PUBLISHED',
        classLevels: { create: classIds.map((classLevelId) => ({ classLevelId })) },
      },
      update: {
        name: subject.name,
        emoji: subject.emoji,
        icon: SUBJECT_ICONS[subject.slug] ?? 'book-open',
        gradient: subject.gradient,
        description: subject.description,
        order: index,
        status: 'PUBLISHED',
        classLevels: {
          deleteMany: {},
          create: classIds.map((classLevelId) => ({ classLevelId })),
        },
      },
    });
    subjectIdBySlug.set(subject.slug, row.id);
    subjectClassSlugs.set(subject.slug, subject.classSlugs);
  }

  // 3. Lessons
  for (const lesson of LESSONS) {
    const subjectId = subjectIdBySlug.get(lesson.subjectSlug);
    if (!subjectId) continue;
    const classSlugs: string[] = lesson.classSlugs?.length
      ? lesson.classSlugs
      : [subjectClassSlugs.get(lesson.subjectSlug)?.[0]].filter(Boolean as any);
    const classIds = classSlugs.map((slug) => classIdBySlug.get(slug)).filter(Boolean) as string[];
    const resources = (lesson.resources ?? []).map((resource: any, order: number) => ({
      label: String(resource.label ?? '').trim(),
      type: String(resource.type ?? 'note').toLowerCase(),
      url: null,
      order,
    }));
    const payload = {
      subjectId,
      title: lesson.title,
      summary: lesson.summary ?? '',
      unit: lesson.unit ?? '',
      durationMins: Number(lesson.durationMins) || 15,
      objectives: lesson.objectives ?? [],
      content: joinParas(lesson.content),
      keyPoints: lesson.keyPoints ?? [],
      status: 'PUBLISHED' as const,
      publishedAt: new Date(),
    };
    await prisma.lesson.upsert({
      where: { slug: lesson.slug },
      create: {
        slug: lesson.slug,
        ...payload,
        classLevels: { create: classIds.map((classLevelId) => ({ classLevelId })) },
        resources: { create: resources },
      },
      update: {
        ...payload,
        classLevels: { deleteMany: {}, create: classIds.map((classLevelId) => ({ classLevelId })) },
        resources: { deleteMany: {}, create: resources },
      },
    });
  }

  // 4. Video lessons
  for (const [index, video] of VIDEOS.entries()) {
    const subjectId = subjectIdBySlug.get(video.subjectSlug);
    if (!subjectId) continue;
    const classIds = (video.classSlugs ?? [])
      .map((slug: string) => classIdBySlug.get(slug))
      .filter(Boolean) as string[];
    const chapters = (video.chapters ?? []).map((chapter: any, order: number) => ({
      label: String(chapter.label ?? '').trim(),
      atSeconds: parseClock(chapter.at),
      order,
    }));
    const payload = {
      subjectId,
      title: video.title,
      description: video.description ?? '',
      durationMins: Number(video.durationMins) || 10,
      emoji: video.emoji ?? '🎬',
      icon: SUBJECT_ICONS[video.subjectSlug] ?? 'video',
      gradient: video.gradient ?? 'from-emerald-500 to-teal-700',
      views: Number(video.views) || 0,
      order: index,
      status: 'PUBLISHED' as const,
      publishedAt: new Date(),
    };
    await prisma.videoLesson.upsert({
      where: { slug: video.slug },
      create: {
        slug: video.slug,
        ...payload,
        classLevels: { create: classIds.map((classLevelId) => ({ classLevelId })) },
        chapters: { create: chapters },
      },
      update: {
        ...payload,
        classLevels: { deleteMany: {}, create: classIds.map((classLevelId) => ({ classLevelId })) },
        chapters: { deleteMany: {}, create: chapters },
      },
    });
  }

  // 5. Questions (practice bank + past questions)
  for (const q of PRACTICE_QUESTIONS) {
    const subjectId = subjectIdBySlug.get(q.subjectSlug);
    if (!subjectId) continue;
    const classIds = (subjectClassSlugs.get(q.subjectSlug) ?? [])
      .map((slug) => classIdBySlug.get(slug))
      .filter(Boolean) as string[];
    const payload = {
      kind: 'PRACTICE' as const,
      subjectId,
      topic: q.topic ?? '',
      question: q.question,
      options: q.options,
      answerIndex: Number(q.answer) || 0,
      explanation: q.explanation ?? '',
      difficulty: 'MEDIUM' as Difficulty,
      status: 'PUBLISHED' as const,
    };
    await prisma.question.upsert({
      where: { id: q.id },
      create: {
        id: q.id,
        ...payload,
        classLevels: { create: classIds.map((classLevelId) => ({ classLevelId })) },
      },
      update: {
        ...payload,
        classLevels: { deleteMany: {}, create: classIds.map((classLevelId) => ({ classLevelId })) },
      },
    });
  }
  for (const q of PAST_QUESTIONS) {
    const subjectId = subjectIdBySlug.get(q.subjectSlug);
    if (!subjectId) continue;
    const classIds = (subjectClassSlugs.get(q.subjectSlug) ?? [])
      .map((slug) => classIdBySlug.get(slug))
      .filter(Boolean) as string[];
    const payload = {
      kind: 'PAST' as const,
      subjectId,
      topic: q.topic ?? '',
      question: q.question,
      options: q.options,
      answerIndex: Number(q.answer) || 0,
      explanation: q.explanation ?? '',
      difficulty: 'MEDIUM' as Difficulty,
      examBody: enumBody(q.examBody),
      examYear: Number(q.year) || new Date().getFullYear(),
      status: 'PUBLISHED' as const,
    };
    await prisma.question.upsert({
      where: { id: q.id },
      create: {
        id: q.id,
        ...payload,
        classLevels: { create: classIds.map((classLevelId) => ({ classLevelId })) },
      },
      update: {
        ...payload,
        classLevels: { deleteMany: {}, create: classIds.map((classLevelId) => ({ classLevelId })) },
      },
    });
  }

  // 6. Practice sets (CBT)
  for (const exam of PRACTICE_EXAMS) {
    const questionIds: string[] = exam.questionIds ?? [];
    const payload = {
      title: exam.title,
      body: enumBody(exam.body),
      description: exam.description ?? '',
      durationMins: Number(exam.durationMins) || 10,
      difficulty: enumDifficulty(exam.difficulty),
      passMark: 50,
      status: 'PUBLISHED' as const,
      attemptsCount: Number(exam.attempts) || 0,
    };
    const links = questionIds.map((questionId, order) => ({ questionId, order }));
    await prisma.practiceExam.upsert({
      where: { id: exam.id },
      create: { id: exam.id, ...payload, questions: { create: links } },
      update: { ...payload, questions: { deleteMany: {}, create: links } },
    });
  }

  // 7. Ask & Answer threads
  for (const [index, thread] of QA_THREADS.entries()) {
    const createdAt = new Date(Date.now() - (index + 1) * 3 * 3600_000);
    const answers = (thread.answers ?? []).map((answer: any, answerIndex: number) => ({
      authorName: answer.author,
      authorRole: answer.role,
      body: answer.body,
      upvotes: Number(answer.upvotes) || 0,
      isAccepted: Boolean(answer.accepted),
      isTeacher: Boolean(answer.teacher),
      isAi: Boolean(answer.ai),
      createdAt: new Date(createdAt.getTime() + (answerIndex + 1) * 600_000),
    }));
    const payload = {
      title: thread.title,
      body: thread.body,
      category: (thread.category === 'School-based' ? 'SCHOOL_BASED' : 'ACADEMIC') as 'SCHOOL_BASED' | 'ACADEMIC',
      subjectId: subjectIdBySlug.get(thread.subjectSlug) ?? null,
      authorName: thread.author,
      authorRole: thread.authorRole,
      status: (answers.length ? 'ANSWERED' : 'OPEN') as 'ANSWERED' | 'OPEN',
      views: Number(thread.views) || 0,
      upvotes: Number(thread.upvotes) || 0,
      tags: thread.tags ?? [],
      createdAt,
    };
    await prisma.qaThread.upsert({
      where: { slug: thread.slug },
      create: { slug: thread.slug, ...payload, answers: { create: answers } },
      update: { ...payload, answers: { deleteMany: {}, create: answers } },
    });
  }

  // 8. News & study tips
  for (const [index, article] of ARTICLES.entries()) {
    const publishedAt = new Date(Date.now() - index * 2 * 86400_000);
    const payload = {
      title: article.title,
      excerpt: article.excerpt ?? '',
      body: joinParas(article.body),
      category: article.category ?? 'Study Skills',
      emoji: article.emoji ?? '📚',
      icon: ARTICLE_ICONS[article.slug] ?? 'newspaper',
      gradient: article.gradient ?? 'from-emerald-600 to-teal-800',
      readMins: Number(article.readMins) || 3,
      status: 'PUBLISHED' as const,
      publishedAt,
    };
    await prisma.article.upsert({
      where: { slug: article.slug },
      create: { slug: article.slug, ...payload },
      update: payload,
    });
  }

  // 9. Upcoming exam milestones
  for (const [index, exam] of UPCOMING_EXAMS.entries()) {
    const payload = {
      title: exam.title,
      body: exam.body ?? 'School Mock',
      date: exam.date ?? '',
      daysLeft: Number(exam.daysLeft) || 0,
      emoji: exam.emoji ?? '📝',
      icon: EXAM_ICONS[exam.id] ?? 'calendar-days',
      order: index,
    };
    await prisma.upcomingExam.upsert({
      where: { id: exam.id },
      create: { id: exam.id, ...payload },
      update: payload,
    });
  }

  // 10. Demo learners + attempts so the leaderboard is real (no login password).
  const demoExam = await prisma.practiceExam.findUnique({ where: { id: 'waec-maths-drill' } });
  if (demoExam) {
    for (const [index, entry] of LEADERBOARD.entries()) {
      const email = `${slugifyEmail(entry.name)}@students.elearn.local`;
      const classLevel = CLASSES.find((cls) => String(entry.className).startsWith(cls.name));
      const user = await prisma.elearnUser.upsert({
        where: { email },
        create: {
          id: `seed-student-${index + 1}`,
          name: entry.name,
          email,
          passwordHash: null,
          role: 'STUDENT',
          status: 'ACTIVE',
          linkedFromSchool: false,
          classLevelId: classLevel ? classIdBySlug.get(classLevel.slug) ?? null : null,
        },
        update: {
          name: entry.name,
          role: 'STUDENT',
          status: 'ACTIVE',
          classLevelId: classLevel ? classIdBySlug.get(classLevel.slug) ?? null : null,
        },
      });
      const cbtCount = Math.max(1, Number(entry.cbtCount) || 1);
      const xpPerAttempt = Math.max(1, Math.round((Number(entry.xp) || 0) / cbtCount));
      const percent = Math.min(100, Math.max(0, Number(entry.accuracy) || 0));
      const total = 5;
      const score = Math.round((percent / 100) * total);
      for (let i = 0; i < cbtCount; i += 1) {
        const submittedAt = new Date(Date.now() - i * 86400_000);
        const payload = {
          examId: demoExam.id,
          userId: user.id,
          score,
          total,
          percent,
          timeSpentSec: 240 + (i % 5) * 30,
          answers: {},
          xpEarned: xpPerAttempt,
          submittedAt,
        };
        await prisma.practiceAttempt.upsert({
          where: { id: `seed-attempt-${index + 1}-${i + 1}` },
          create: { id: `seed-attempt-${index + 1}-${i + 1}`, ...payload },
          update: payload,
        });
      }
    }
  }

  const [subjects, lessons, videos, questions, exams, threads, articles, users] = await Promise.all([
    prisma.subject.count(),
    prisma.lesson.count(),
    prisma.videoLesson.count(),
    prisma.question.count(),
    prisma.practiceExam.count(),
    prisma.qaThread.count(),
    prisma.article.count(),
    prisma.elearnUser.count(),
  ]);
  console.log(
    `Elearn seed complete: ${subjects} subjects, ${lessons} lessons, ${videos} videos, ${questions} questions, ${exams} practice sets, ${threads} Q&A threads, ${articles} articles, ${users} demo learners.`,
  );
}

main()
  .catch((error) => {
    console.error(error?.message ?? error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
