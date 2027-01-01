import 'dotenv/config';
import { PrismaClient, type Difficulty, type ExamBody, type QuestionType } from '@prisma/client';
import {
  ARTICLES,
  LEADERBOARD,
  LESSONS,
  PAST_QUESTIONS,
  PRACTICE_EXAMS,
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

const EXAM_TYPE_SEED = [
  {
    slug: 'jamb',
    name: 'JAMB',
    description: 'Joint Admissions and Matriculation Board UTME practice.',
    icon: 'graduation-cap',
    order: 0,
    simulatorConfig: {
      subjectCount: 4,
      mandatorySubjectSlugs: ['english-language'],
      questionsPerSubject: 40,
      durationMins: 120,
      instructions:
        'JAMB UTME CBT Instructions\n\n1. You must answer four subjects, including English Language.\n2. Each subject carries the same number of objective questions.\n3. Use the question palette to move between questions and flag questions for review.\n4. The timer runs continuously. Your answers are submitted automatically when time expires.\n5. Select the best option (A–D) for each question. There is no negative marking.',
    },
  },
  {
    slug: 'waec',
    name: 'WAEC',
    description: 'West African Senior School Certificate Examination practice.',
    icon: 'award',
    order: 1,
    simulatorConfig: {
      subjectCount: 4,
      mandatorySubjectSlugs: [],
      questionsPerSubject: 40,
      durationMins: 120,
      instructions:
        'WAEC CBT Instructions\n\n1. Choose four subjects for this simulator session.\n2. Answer all objective questions in each subject.\n3. Objective questions are marked automatically. Theory and Practical questions are available in Past Questions for study and revision.\n4. The timer runs continuously and your answers are submitted automatically when time expires.\n5. Use the palette to flag questions you want to revisit before submitting.',
    },
  },
  {
    slug: 'neco',
    name: 'NECO',
    description: 'National Examinations Council practice.',
    icon: 'award',
    order: 2,
    simulatorConfig: {
      subjectCount: 4,
      mandatorySubjectSlugs: [],
      questionsPerSubject: 40,
      durationMins: 120,
      instructions:
        'NECO CBT Instructions\n\n1. Choose four subjects for this simulator session.\n2. Answer all objective questions in each subject.\n3. Use the question palette to navigate and flag questions for review.\n4. The timer runs continuously. Your answers are submitted automatically when time expires.\n5. Select the best option (A–D) for each question.',
    },
  },
  {
    slug: 'gce',
    name: 'GCE',
    description: 'General Certificate of Education practice.',
    icon: 'book-open',
    order: 3,
    showOnHome: true,
    simulatorConfig: {
      subjectCount: 4,
      mandatorySubjectSlugs: [],
      questionsPerSubject: 40,
      durationMins: 120,
      instructions:
        'GCE CBT Instructions\n\n1. Choose four subjects for this simulator session.\n2. Answer all objective questions in each subject.\n3. The timer runs continuously and your answers are submitted automatically when time expires.',
    },
  },
  {
    slug: 'bece',
    name: 'BECE',
    description: 'Basic Education Certificate Examination practice.',
    icon: 'book-open',
    order: 4,
    showOnHome: true,
    simulatorConfig: {
      subjectCount: 4,
      mandatorySubjectSlugs: [],
      questionsPerSubject: 40,
      durationMins: 120,
      instructions:
        'BECE CBT Instructions\n\n1. Choose four subjects for this simulator session.\n2. Answer all objective questions in each subject.\n3. The timer runs continuously and your answers are submitted automatically when time expires.',
    },
  },
];

const SEED_YEARS = [2020, 2021, 2022, 2023, 2024, 2025, 2026];

const EXTRA_QUESTIONS: Array<{
  id: string;
  examTypeSlug: string;
  year: number;
  subjectSlug: string;
  questionType: QuestionType;
  topic: string;
  question: string;
  options?: string[];
  answerIndex?: number | null;
  modelAnswer?: string;
  explanation: string;
  diagramUrl?: string | null;
  difficulty?: Difficulty;
}> = [
  {
    id: 'seed-waec-theory-1',
    examTypeSlug: 'waec',
    year: 2025,
    subjectSlug: 'mathematics',
    questionType: 'THEORY',
    topic: 'Quadratic Equations',
    question: 'Solve the quadratic equation 2x² − 5x − 3 = 0, showing all your working clearly.',
    modelAnswer: '2x² − 6x + x − 3 = 0 → 2x(x − 3) + 1(x − 3) = 0 → (2x + 1)(x − 3) = 0, so x = 3 or x = −1/2.',
    explanation: 'Factorise by splitting the middle term, then solve each factor equal to zero.',
  },
  {
    id: 'seed-waec-theory-2',
    examTypeSlug: 'waec',
    year: 2024,
    subjectSlug: 'english-language',
    questionType: 'THEORY',
    topic: 'Essay Writing',
    question: 'Write a letter to your friend explaining why you prefer studying in a quiet environment.',
    modelAnswer:
      'A well-structured informal letter should include the writer’s address and date, salutation, a clear introduction, at least three developed paragraphs explaining the reasons, and a suitable closing with name.',
    explanation: 'Mark for format, content, organisation and expression.',
  },
  {
    id: 'seed-waec-practical-1',
    examTypeSlug: 'waec',
    year: 2025,
    subjectSlug: 'chemistry',
    questionType: 'PRACTICAL',
    topic: 'Volumetric Analysis',
    question:
      'Describe how you would prepare 250 cm³ of a 0.1 mol dm⁻³ sodium chloride solution in the laboratory. Include the apparatus and precautions.',
    modelAnswer:
      'Calculate mass required: n = C × V = 0.1 × 0.25 = 0.025 mol; mass = 0.025 × 58.5 = 1.4625 g. Weigh accurately, dissolve in distilled water in a beaker, transfer to a 250 cm³ volumetric flask with rinsings, make up to the mark and shake thoroughly.',
    explanation: 'Award marks for correct calculation, accurate weighing, quantitative transfer and making up to the mark.',
  },
  {
    id: 'seed-jamb-maths-2026-1',
    examTypeSlug: 'jamb',
    year: 2026,
    subjectSlug: 'mathematics',
    questionType: 'OBJECTIVE',
    topic: 'Indices',
    question: 'Simplify (2³)² ÷ 2⁴.',
    options: ['2', '4', '8', '16'],
    answerIndex: 1,
    explanation: '(2³)² = 2⁶. Then 2⁶ ÷ 2⁴ = 2² = 4.',
  },
  {
    id: 'seed-jamb-english-2026-1',
    examTypeSlug: 'jamb',
    year: 2026,
    subjectSlug: 'english-language',
    questionType: 'OBJECTIVE',
    topic: 'Synonyms',
    question: 'Choose the option nearest in meaning to the underlined word: The chairman’s remark was candid.',
    options: ['Harsh', 'Frank', 'Confusing', 'Brief'],
    answerIndex: 1,
    explanation: 'Candid means honest and direct, i.e. frank.',
  },
];

const slugifyEmail = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '');

async function main() {
  // 1. Subjects (no secondary-school classes)
  const subjectIdBySlug = new Map<string, string>();
  for (const [index, subject] of SUBJECTS.entries()) {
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
      },
      update: {
        name: subject.name,
        emoji: subject.emoji,
        icon: SUBJECT_ICONS[subject.slug] ?? 'book-open',
        gradient: subject.gradient,
        description: subject.description,
        order: index,
        status: 'PUBLISHED',
      },
    });
    subjectIdBySlug.set(subject.slug, row.id);
  }

  // 2. Exam types + years
  const examTypeIdBySlug = new Map<string, string>();
  for (const type of EXAM_TYPE_SEED) {
    const row = await prisma.examType.upsert({
      where: { slug: type.slug },
      create: {
        slug: type.slug,
        name: type.name,
        description: type.description,
        icon: type.icon,
        order: type.order,
        isActive: true,
        showOnHome: type.showOnHome ?? true,
        simulatorConfig: type.simulatorConfig,
      },
      update: {
        name: type.name,
        description: type.description,
        icon: type.icon,
        order: type.order,
        isActive: true,
        showOnHome: type.showOnHome ?? true,
        simulatorConfig: type.simulatorConfig,
      },
    });
    examTypeIdBySlug.set(type.slug, row.id);
  }

  const examYearIdByKey = new Map<string, string>();
  for (const type of EXAM_TYPE_SEED) {
    const examTypeId = examTypeIdBySlug.get(type.slug)!;
    for (const year of SEED_YEARS) {
      const existingYear = await prisma.examYear.findFirst({
        where: { examTypeId, examSchoolId: null, OR: [{ year }, { label: String(year) }] },
      });
      const row =
        existingYear ??
        (await prisma.examYear.create({
          data: { examTypeId, year, label: String(year) },
        }));
      examYearIdByKey.set(`${type.slug}:${year}`, row.id);
    }
  }

  // 3. Lessons
  for (const lesson of LESSONS) {
    const subjectId = subjectIdBySlug.get(lesson.subjectSlug);
    if (!subjectId) continue;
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
      create: { slug: lesson.slug, ...payload, resources: { create: resources } },
      update: { ...payload, resources: { deleteMany: {}, create: resources } },
    });
  }

  // 4. Video lessons
  for (const [index, video] of VIDEOS.entries()) {
    const subjectId = subjectIdBySlug.get(video.subjectSlug);
    if (!subjectId) continue;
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
      create: { slug: video.slug, ...payload, chapters: { create: chapters } },
      update: { ...payload, chapters: { deleteMany: {}, create: chapters } },
    });
  }

  // 5. Exam questions (existing past questions mapped to exam type/year + extra seed items)
  const topicCache = new Map<string, string>();
  const slugifyTopic = (value: string) =>
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'topic';
  const ensureTopic = async (subjectId: string, rawName: string) => {
    const name = String(rawName ?? '').trim().slice(0, 120);
    if (!name) return null;
    const key = `${subjectId}:${name.toLowerCase()}`;
    if (topicCache.has(key)) return topicCache.get(key)!;
    const existing = await prisma.topic.findFirst({
      where: { subjectId, name: { equals: name, mode: 'insensitive' } },
    });
    if (existing) {
      topicCache.set(key, existing.id);
      return existing.id;
    }
    const baseSlug = slugifyTopic(name);
    let slug = baseSlug;
    let n = 2;
    while (await prisma.topic.findUnique({ where: { subjectId_slug: { subjectId, slug } } })) {
      slug = `${baseSlug}-${n}`;
      n += 1;
    }
    const row = await prisma.topic.create({ data: { subjectId, name, slug } });
    topicCache.set(key, row.id);
    return row.id;
  };
  const seededQuestionIds: string[] = [];
  for (const q of PAST_QUESTIONS) {
    const examTypeSlug = String(q.examBody ?? '').toLowerCase();
    const year = Number(q.year) || 2025;
    let examTypeId = examTypeIdBySlug.get(examTypeSlug);
    let examYearId = examYearIdByKey.get(`${examTypeSlug}:${year}`);
    if (!examTypeId) {
      examTypeId = await prisma.examType.upsert({
        where: { slug: examTypeSlug || 'waec' },
        create: {
          slug: examTypeSlug || 'waec',
          name: String(q.examBody ?? 'WAEC'),
          order: 10,
          isActive: true,
          showOnHome: true,
        },
        update: {},
      }).then((row) => row.id);
    }
    if (!examTypeId) continue;
    if (!examYearId) {
      const existingYear = await prisma.examYear.findFirst({
        where: { examTypeId, examSchoolId: null, OR: [{ year }, { label: String(year) }] },
      });
      const examYear =
        existingYear ??
        (await prisma.examYear.create({
          data: { examTypeId, year, label: String(year) },
        }));
      examYearId = examYear.id;
      examYearIdByKey.set(`${examTypeSlug}:${year}`, examYearId);
    }
    const subjectId = subjectIdBySlug.get(q.subjectSlug);
    if (!subjectId || !examYearId) continue;
    const topicId = await ensureTopic(subjectId, q.topic ?? '');
    const payload = {
      examTypeId,
      examYearId,
      subjectId,
      questionType: 'OBJECTIVE' as QuestionType,
      questionFormat: 'MCQ_SINGLE' as const,
      question: q.question,
      options: q.options,
      answerIndex: Number(q.answer) || 0,
      modelAnswer: '',
      explanation: q.explanation ?? '',
      diagramUrl: null,
      difficulty: 'MEDIUM' as Difficulty,
      status: 'PUBLISHED' as const,
      order: 0,
    };
    await prisma.question.upsert({
      where: { id: q.id },
      create: { id: q.id, ...payload },
      update: payload,
    });
    if (topicId) {
      await prisma.questionTopic.upsert({
        where: { questionId_topicId: { questionId: q.id, topicId } },
        create: { questionId: q.id, topicId },
        update: {},
      });
    }
    seededQuestionIds.push(q.id);
  }
  for (const q of EXTRA_QUESTIONS) {
    const examTypeId = examTypeIdBySlug.get(q.examTypeSlug);
    const subjectId = subjectIdBySlug.get(q.subjectSlug);
    if (!examTypeId || !subjectId) continue;
    const existingExamYear = await prisma.examYear.findFirst({
      where: { examTypeId, examSchoolId: null, OR: [{ year: q.year }, { label: String(q.year) }] },
    });
    const examYear =
      existingExamYear ??
      (await prisma.examYear.create({
        data: { examTypeId, year: q.year, label: String(q.year) },
      }));
    const isObjective = q.questionType === 'OBJECTIVE';
    const topicId = await ensureTopic(subjectId, q.topic);
    const questionFormat = !isObjective
      ? q.questionType === 'PRACTICAL'
        ? ('PRACTICAL' as const)
        : ('THEORY' as const)
      : ('MCQ_SINGLE' as const);
    const payload = {
      examTypeId,
      examYearId: examYear.id,
      subjectId,
      questionType: q.questionType,
      questionFormat,
      question: q.question,
      options: isObjective ? q.options ?? [] : [],
      answerIndex: isObjective ? Number(q.answerIndex ?? 0) : null,
      modelAnswer: isObjective ? '' : q.modelAnswer ?? '',
      explanation: q.explanation,
      diagramUrl: q.diagramUrl ?? null,
      difficulty: q.difficulty ?? ('MEDIUM' as Difficulty),
      status: 'PUBLISHED' as const,
      order: 0,
    };
    await prisma.question.upsert({
      where: { id: q.id },
      create: { id: q.id, ...payload },
      update: payload,
    });
    if (topicId) {
      await prisma.questionTopic.upsert({
        where: { questionId_topicId: { questionId: q.id, topicId } },
        create: { questionId: q.id, topicId },
        update: {},
      });
    }
    seededQuestionIds.push(q.id);
  }

  // 6. Legacy practice sets (kept working with whatever seeded questions exist)
  for (const exam of PRACTICE_EXAMS) {
    const existingCount = await prisma.question.count({ where: { id: { in: exam.questionIds ?? [] } } });
    if (existingCount === 0) continue;
    const questionIds: string[] = (exam.questionIds ?? []).filter((id: string) =>
      seededQuestionIds.includes(id),
    );
    if (questionIds.length === 0) continue;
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
      category: (thread.category === 'School-based' ? 'SCHOOL_BASED' : 'ACADEMIC') as
        | 'SCHOOL_BASED'
        | 'ACADEMIC',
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
  const demoExam = await prisma.practiceExam.findFirst({ where: { status: 'PUBLISHED' } });
  if (demoExam) {
    for (const [index, entry] of LEADERBOARD.entries()) {
      const email = `${slugifyEmail(entry.name)}@students.elearn.local`;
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
        },
        update: {
          name: entry.name,
          role: 'STUDENT',
          status: 'ACTIVE',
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

  const [subjects, lessons, videos, questions, exams, threads, articles, users, examTypes] =
    await Promise.all([
      prisma.subject.count(),
      prisma.lesson.count(),
      prisma.videoLesson.count(),
      prisma.question.count(),
      prisma.practiceExam.count(),
      prisma.qaThread.count(),
      prisma.article.count(),
      prisma.elearnUser.count(),
      prisma.examType.count(),
    ]);
  console.log(
    `Elearn seed complete: ${examTypes} exam types, ${subjects} subjects, ${lessons} lessons, ${videos} videos, ${questions} questions, ${exams} practice sets, ${threads} Q&A threads, ${articles} articles, ${users} demo learners.`,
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
