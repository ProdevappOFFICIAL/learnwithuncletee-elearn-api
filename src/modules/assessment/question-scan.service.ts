import { randomUUID } from 'node:crypto';
import { prisma } from '../../lib/prisma';
import { QuestionsService } from './assessment.service';

const SCHOOL_API_BASE = (() => {
  const raw = (
    process.env.SCHOOL_API_URL ||
    process.env.ELEARN_SCHOOL_API_URL ||
    (process.env.NODE_ENV === 'production' ? 'https://blog.learnwithuncletee.org/api' : 'http://localhost:4000/api')
  )
    .trim()
    .replace(/\/+$/, '');
  return /\/api$/i.test(raw) ? raw : `${raw}/api`;
})();

const SCHOOL_SECRET = () => String(process.env.ELEARN_LINK_SECRET ?? '').trim();

const isImageDataUrl = (value: unknown) =>
  typeof value === 'string' && /^data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/=]+$/i.test(value);

const callSchool = async <T = any>(path: string, body: unknown): Promise<T> => {
  const secret = SCHOOL_SECRET();
  if (!secret) {
    throw new Error('Question scanner is not configured (ELEARN_LINK_SECRET is missing on api-elearn).');
  }
  let res: Response;
  try {
    res = await fetch(`${SCHOOL_API_BASE}/ai/internal/elearn/scan/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-elearn-secret': secret },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(300_000),
    });
  } catch (err: any) {
    throw new Error(`Could not reach the school AI service: ${err?.message ?? 'network error'}`);
  }
  const text = await res.text();
  let payload: any = null;
  try {
    payload = JSON.parse(text);
  } catch {
    /* ignore */
  }
  if (!res.ok || payload?.success === false) {
    throw new Error(payload?.message || payload?.error || `School AI service returned HTTP ${res.status}`);
  }
  return (payload?.data ?? payload) as T;
};

interface ExtractQuestion {
  questionType?: string;
  question: string;
  options?: string[];
  answerIndex?: number | null;
  modelAnswer?: string;
  explanation?: string;
  topic?: string;
  difficulty?: string;
  diagramDataUrl?: string | null;
  diagramDescription?: string;
  diagramMissing?: boolean;
  needsReview?: boolean;
  reviewNotes?: string[];
  confidence?: number;
}

interface GradeResult {
  questionType?: string;
  question?: string;
  options?: string[];
  answerIndex?: number | null;
  modelAnswer?: string;
  explanation?: string;
  topicSuggestion?: string;
  difficulty?: string;
  needsReview?: boolean;
  reviewNotes?: string[];
  confidence?: number;
  warnings?: string[];
}

const setJob = (id: string, data: Record<string, unknown>) =>
  prisma.questionScanJob.update({ where: { id }, data: data as any });

export const QuestionScanService = {
  async create(input: any, userId: string) {
    const examType = await prisma.examType.findFirst({
      where: { OR: [{ id: String(input?.examTypeId ?? '') }, { slug: String(input?.examTypeId ?? '').toLowerCase() }] },
    });
    if (!examType) throw { status: 400, message: 'Exam type not found.' };
    const examYear = await prisma.examYear.findUnique({ where: { id: String(input?.examYearId ?? '') } });
    if (!examYear || examYear.examTypeId !== examType.id) {
      throw { status: 400, message: 'Exam year does not belong to this exam type.' };
    }
    const subject = await prisma.subject.findFirst({
      where: { OR: [{ id: String(input?.subjectId ?? '') }, { slug: String(input?.subjectSlug ?? '') }], status: 'PUBLISHED' },
    });
    if (!subject) throw { status: 400, message: 'Subject not found.' };

    const rawPages: any[] = Array.isArray(input?.pages) ? input.pages : [];
    if (rawPages.length === 0) throw { status: 400, message: 'Upload at least one page image.' };
    if (rawPages.length > 12) throw { status: 400, message: 'Upload 12 pages or fewer per scan.' };
    let totalLength = 0;
    const pages = rawPages.map((page, index) => {
      const dataUrl = String(page?.dataUrl ?? '');
      if (!isImageDataUrl(dataUrl)) {
        throw { status: 400, message: `Page ${index + 1} must be a PNG, JPG, WebP or GIF image.` };
      }
      if (dataUrl.length > 3_000_000) {
        throw { status: 400, message: `Page ${index + 1} is too large. Keep each page under ~2 MB.` };
      }
      totalLength += dataUrl.length;
      return {
        pageIndex: index,
        name: String(page?.name ?? `Page ${index + 1}`).slice(0, 120),
        mimeType: dataUrl.slice(5, dataUrl.indexOf(';')) || 'image/jpeg',
        dataUrl,
      };
    });
    if (totalLength > 17_000_000) {
      throw { status: 400, message: 'These pages are too large together. Upload fewer pages per scan or lower the image quality.' };
    }

    const job = await prisma.questionScanJob.create({
      data: {
        createdById: userId,
        examTypeId: examType.id,
        examYearId: examYear.id,
        subjectId: subject.id,
        status: 'QUEUED',
        stage: 'Queued',
        message: 'Waiting to start',
        pages: { create: pages },
      },
    });
    void QuestionScanService.process(job.id).catch((err) => {
      console.error('[Elearn scan job error]', job.id, err?.message ?? err);
    });
    return { id: job.id, status: job.status, stage: job.stage, progress: job.progress };
  },

  async get(id: string) {
    const job = await prisma.questionScanJob.findUnique({ where: { id } });
    if (!job) throw { status: 404, message: 'Scan job not found.' };
    return {
      id: job.id,
      status: job.status,
      stage: job.stage,
      progress: job.progress,
      message: job.message,
      error: job.error,
      result: job.result,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
    };
  },

  async remove(id: string) {
    const job = await prisma.questionScanJob.findUnique({ where: { id } });
    if (!job) throw { status: 404, message: 'Scan job not found.' };
    await prisma.questionScanJob.delete({ where: { id } });
    return { deleted: true };
  },

  async retry(id: string) {
    const job = await prisma.questionScanJob.findUnique({ where: { id } });
    if (!job) throw { status: 404, message: 'Scan job not found.' };
    if (job.status === 'PROCESSING' || job.status === 'QUEUED') {
      throw { status: 409, message: 'This scan is already running.' };
    }
    if (job.status === 'IMPORTED') {
      throw { status: 400, message: 'This scan has already been imported.' };
    }
    await setJob(id, {
      status: 'QUEUED',
      stage: 'Queued',
      progress: 0,
      message: 'Retrying scan',
      error: null,
      result: null,
    });
    void QuestionScanService.process(id).catch((err) => {
      console.error('[Elearn scan retry error]', id, err?.message ?? err);
    });
    return { id, status: 'QUEUED', stage: 'Queued', progress: 0 };
  },

  async process(id: string) {
    const job = await prisma.questionScanJob.findUnique({
      where: { id },
      include: { pages: { orderBy: { pageIndex: 'asc' } } },
    });
    if (!job) return;
    try {
      await setJob(id, { status: 'PROCESSING', stage: 'Preparing scan', progress: 3, message: 'Preparing pages', error: null });
      const [examType, examYear, subject, topics, existing] = await Promise.all([
        prisma.examType.findUnique({ where: { id: job.examTypeId } }),
        prisma.examYear.findUnique({ where: { id: job.examYearId } }),
        prisma.subject.findUnique({ where: { id: job.subjectId } }),
        prisma.topic.findMany({ where: { subjectId: job.subjectId }, orderBy: [{ order: 'asc' }, { name: 'asc' }], select: { name: true } }),
        prisma.question.findMany({
          where: { subjectId: job.subjectId, examTypeId: job.examTypeId },
          select: { question: true },
          orderBy: { createdAt: 'desc' },
          take: 150,
        }),
      ]);
      if (!examType || !examYear || !subject) throw new Error('Exam scope no longer exists.');
      const scope = {
        examTypeName: examType.name,
        examTypeSlug: examType.slug,
        examYear: examYear.year,
        subjectName: subject.name,
        questionTypesAllowed: examType.slug === 'waec' ? ['Objective', 'Theory', 'Practical'] : ['Objective'],
      };
      const topicNames = topics.map((row) => row.name);
      const existingQuestionTexts = existing.map((row) => row.question).filter(Boolean);
      const drafts: any[] = [];
      const usage: any[] = [];
      const warnings: string[] = [];
      const totalPages = job.pages.length;

      for (let pageIndex = 0; pageIndex < totalPages; pageIndex += 1) {
        const page = job.pages[pageIndex];
        const baseProgress = 5 + Math.round((pageIndex / totalPages) * 80);
        await setJob(id, {
          stage: `Reading page ${pageIndex + 1} of ${totalPages}`,
          progress: baseProgress,
          message: 'Extracting questions from the page',
        });
        let extracted: ExtractQuestion[] = [];
        try {
          const result = await callSchool<{ questions?: ExtractQuestion[] }>('extract', {
            page: { name: page.name, mimeType: page.mimeType, dataUrl: page.dataUrl },
            scope,
            topics: topicNames,
          });
          extracted = Array.isArray(result?.questions) ? result.questions : [];
          if (Array.isArray((result as any)?.usage)) usage.push(...(result as any).usage);
          if (Array.isArray((result as any)?.warnings)) warnings.push(...(result as any).warnings.map(String));
        } catch (err: any) {
          warnings.push(`Page ${pageIndex + 1}: ${err?.message ?? 'extraction failed'}`);
        }
        for (let qIndex = 0; qIndex < extracted.length; qIndex += 1) {
          const item = extracted[qIndex];
          if (!item?.question || String(item.question).trim().length < 2) continue;
          const overall = drafts.length + 1;
          await setJob(id, {
            stage: `Reviewing question ${overall} (page ${pageIndex + 1})`,
            progress: Math.min(89, baseProgress + Math.round(((qIndex + 1) / Math.max(1, extracted.length)) * (80 / totalPages))),
            message: `Solving, verifying and explaining question ${overall}`,
          });
          let graded: GradeResult = {};
          const reviewNotes: string[] = Array.isArray(item.reviewNotes) ? [...item.reviewNotes] : [];
          try {
            const result = await callSchool<GradeResult & { usage?: any[] }>('grade-question', {
              pageImage: page.dataUrl,
              pageIndex,
              extracted: item,
              scope,
              topics: topicNames,
              existingQuestionTexts,
            });
            graded = result ?? {};
            if (Array.isArray((result as any)?.usage)) usage.push(...(result as any).usage);
          } catch (err: any) {
            reviewNotes.push(`AI review failed: ${err?.message ?? 'unknown error'}. Please review carefully.`);
          }
          const questionTypeRaw = String(graded.questionType ?? item.questionType ?? 'Objective').toLowerCase();
          const questionType =
            scope.questionTypesAllowed.find((type) => type.toLowerCase() === questionTypeRaw) ??
            scope.questionTypesAllowed[0] ??
            'Objective';
          const options = Array.isArray(graded.options) && graded.options.length
            ? graded.options.map(String)
            : Array.isArray(item.options)
              ? item.options.map(String)
              : [];
          const rawAnswer = graded.answerIndex ?? item.answerIndex;
          const answerIndex =
            questionType === 'Objective' && Number.isInteger(Number(rawAnswer)) && options.length
              ? Math.max(0, Math.min(options.length - 1, Number(rawAnswer)))
              : null;
          const topicSuggestion = String(graded.topicSuggestion ?? item.topic ?? '').trim().slice(0, 120);
          const difficultyRaw = String(graded.difficulty ?? item.difficulty ?? 'Medium').toLowerCase();
          const difficulty = difficultyRaw === 'easy' ? 'Easy' : difficultyRaw === 'hard' ? 'Hard' : 'Medium';
          const notes = [...reviewNotes, ...(Array.isArray(graded.reviewNotes) ? graded.reviewNotes : []), ...(Array.isArray(graded.warnings) ? graded.warnings : [])];
          if (item.diagramMissing) notes.push('The question refers to a diagram that was not detected — upload or crop it in the preview.');
          if (!options.length && questionType === 'Objective') notes.push('No options were detected — add options and mark the correct answer.');
          drafts.push({
            id: randomUUID(),
            pageIndex,
            sourceQuestionNumber: qIndex + 1,
            questionType,
            question: String(graded.question ?? item.question).trim(),
            options,
            answerIndex,
            modelAnswer: String(graded.modelAnswer ?? item.modelAnswer ?? '').trim(),
            explanation: String(graded.explanation ?? item.explanation ?? '').trim(),
            diagramUrl: item.diagramDataUrl ?? null,
            diagramDescription: String(item.diagramDescription ?? '').trim(),
            topic: topicSuggestion,
            topicId: null,
            difficulty,
            status: 'DRAFT',
            confidence: Number.isFinite(Number(graded.confidence)) ? Number(graded.confidence) : Number(item.confidence ?? 0) || undefined,
            needsReview: Boolean(graded.needsReview ?? item.needsReview) || notes.length > 0 || (questionType === 'Objective' && (!options.length || answerIndex === null)),
            reviewNotes: Array.from(new Set(notes.filter(Boolean))),
          });
          await setJob(id, {
            result: { questions: drafts, scope, warnings },
            progress: Math.min(92, 5 + Math.round(((pageIndex + (qIndex + 1) / Math.max(1, extracted.length)) / totalPages) * 85)),
          });
        }
      }

      if (drafts.length === 0) {
        throw new Error(
          warnings.length
            ? `No questions were extracted. ${warnings.slice(0, 2).join(' ')}`
            : 'No questions were detected in the uploaded pages.',
        );
      }
      await setJob(id, {
        status: 'REVIEW_READY',
        stage: 'Ready for review',
        progress: 100,
        message: `${drafts.length} question${drafts.length === 1 ? '' : 's'} extracted — review and import`,
        result: { questions: drafts, scope, warnings },
        usage,
      });
    } catch (err: any) {
      await setJob(id, {
        status: 'FAILED',
        stage: 'Failed',
        error: String(err?.message ?? err ?? 'Scan failed'),
        message: 'Scan failed',
      }).catch(() => {});
    }
  },

  async importQuestions(id: string, input: any) {
    const job = await prisma.questionScanJob.findUnique({ where: { id } });
    if (!job) throw { status: 404, message: 'Scan job not found.' };
    if (job.status !== 'REVIEW_READY') {
      throw { status: 400, message: 'This scan is not ready for import.' };
    }
    const items: any[] = Array.isArray(input?.questions) ? input.questions : [];
    if (items.length === 0) throw { status: 400, message: 'Select at least one question to add.' };
    const created: string[] = [];
    const failed: Array<{ index: number; message: string }> = [];
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      try {
        const isObjective = String(item?.questionType ?? 'Objective').toLowerCase() === 'objective';
        const body: any = {
          examTypeId: job.examTypeId,
          examYearId: job.examYearId,
          subjectId: job.subjectId,
          questionType: item?.questionType ?? 'Objective',
          topicId: item?.topicId || undefined,
          topic: item?.topicId ? undefined : item?.topic ?? '',
          question: item?.question,
          options: isObjective ? item?.options : [],
          answerIndex: isObjective ? item?.answerIndex : null,
          modelAnswer: isObjective ? '' : item?.modelAnswer ?? '',
          explanation: item?.explanation ?? '',
          difficulty: item?.difficulty ?? 'Medium',
          status: ['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(String(item?.status ?? '').toUpperCase())
            ? String(item.status).toUpperCase()
            : 'DRAFT',
          diagramUrl: item?.diagramUrl || null,
          order: Number.isFinite(Number(item?.order)) ? Number(item.order) : index,
        };
        const row = await QuestionsService.create(body);
        created.push(row.id);
      } catch (err: any) {
        failed.push({ index, message: err?.message ?? 'Could not add question.' });
      }
    }
    if (failed.length === 0 && created.length > 0) {
      await prisma.questionScanJob.update({
        where: { id },
        data: { status: 'IMPORTED', stage: 'Imported', message: `${created.length} question${created.length === 1 ? '' : 's'} added` },
      });
      await prisma.questionScanPage.deleteMany({ where: { jobId: id } });
    } else if (created.length > 0) {
      await prisma.questionScanJob.update({
        where: { id },
        data: {
          message: `${created.length} added, ${failed.length} could not be added — fix the highlighted items and try again`,
        },
      });
    }
    return { created, failed, createdCount: created.length };
  },
};
