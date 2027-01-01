import { EventEmitter } from 'node:events';
import { prisma } from '../../lib/prisma';
import { QuestionsService } from './assessment.service';
import { broadTypeForFormat, displayQuestionFormat, normalizeQuestionFormat } from '../../utils/question-format';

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

type Listener = (event: { type: string; jobId: string; data: any }) => void;
const scanBus = new EventEmitter();
scanBus.setMaxListeners(0);
const runningJobs = new Set<string>();
let workerStarted = false;

export const subscribeScanJob = (jobId: string, listener: Listener) => {
  const handler = (event: { type: string; jobId: string; data: any }) => {
    if (event.jobId === jobId) listener(event);
  };
  scanBus.on(`job:${jobId}`, handler);
  return () => scanBus.off(`job:${jobId}`, handler);
};

const publish = (jobId: string, type: string, data: any) => {
  scanBus.emit(`job:${jobId}`, { type, jobId, data });
};

const jobSummary = (job: any) => ({
  id: job.id,
  status: job.status,
  stage: job.stage,
  progress: job.progress,
  message: job.message,
  error: job.error,
  examTypeId: job.examTypeId,
  examYearId: job.examYearId,
  subjectId: job.subjectId,
  createdAt: job.createdAt,
  updatedAt: job.updatedAt,
  heartbeatAt: job.heartbeatAt ?? null,
  result: job.result ?? null,
  usage: job.usage ?? null,
});

const draftView = (draft: any) => ({
  id: draft.id,
  jobId: draft.jobId,
  pageIndex: draft.pageIndex,
  position: draft.position,
  sourceQuestionNumber: draft.sourceQuestionNumber,
  stage: draft.stage,
  version: draft.version,
  importedQuestionId: draft.importedQuestionId ?? null,
  data: draft.data ?? {},
  createdAt: draft.createdAt,
  updatedAt: draft.updatedAt,
});

const isAutoFormat = (format: unknown) => {
  const normal = normalizeQuestionFormat(format);
  return normal !== 'THEORY' && normal !== 'PRACTICAL';
};

const buildInitialDraftData = (extracted: any, pageIndex: number, position: number) => {
  const format = normalizeQuestionFormat(extracted.questionFormat, extracted.questionType);
  const suggestions = Array.from(
    new Set(
      (Array.isArray(extracted.topicSuggestions) ? extracted.topicSuggestions : extracted.topic ? [extracted.topic] : [])
        .map((topic: any) => String(topic ?? '').trim())
        .filter(Boolean),
    ),
  ).slice(0, 6) as string[];
  return {
    questionFormat: format,
    questionType: broadTypeForFormat(format),
    questionFormatLabel: displayQuestionFormat(format),
    question: String(extracted.question ?? '').trim(),
    options: format === 'MCQ_SINGLE' || format === 'MCQ_MULTIPLE' ? (Array.isArray(extracted.options) ? extracted.options.map(String) : []) : [],
    answerIndex: null,
    answerConfig: null,
    modelAnswer: '',
    explanation: '',
    topicSuggestions: suggestions,
    topicIds: [],
    newTopics: [],
    difficulty: 'Medium',
    status: 'DRAFT',
    diagramUrl: extracted.diagramDataUrl ?? null,
    diagramDescription: String(extracted.diagramDescription ?? ''),
    confidence: Number.isFinite(Number(extracted.confidence)) ? Number(extracted.confidence) : undefined,
    needsReview: Boolean(extracted.needsReview) || suggestions.length === 0,
    reviewNotes: Array.isArray(extracted.reviewNotes) ? extracted.reviewNotes.map(String) : [],
    pageIndex,
    position,
    sourceQuestionNumber: Number(extracted.questionNumber) || position + 1,
  };
};

const mergeGradedData = (initial: any, graded: any) => {
  const format = normalizeQuestionFormat(graded.questionFormat ?? initial.questionFormat, initial.questionType);
  const isChoice = format === 'MCQ_SINGLE' || format === 'MCQ_MULTIPLE';
  const options = isChoice && Array.isArray(graded.options) && graded.options.length
    ? graded.options.map(String)
    : isChoice && Array.isArray(initial.options)
      ? initial.options.map(String)
      : [];
  const reviewNotes = Array.from(
    new Set([
      ...(Array.isArray(initial.reviewNotes) ? initial.reviewNotes.map(String) : []),
      ...(Array.isArray(graded.reviewNotes) ? graded.reviewNotes.map(String) : []),
      ...(Array.isArray(graded.warnings) ? graded.warnings.map(String) : []),
    ].filter(Boolean)),
  );
  const topicSuggestions = Array.from(
    new Set(
      [
        ...(Array.isArray(graded.topicSuggestions) ? graded.topicSuggestions : []),
        ...(graded.topicSuggestion ? [graded.topicSuggestion] : []),
        ...(Array.isArray(initial.topicSuggestions) ? initial.topicSuggestions : []),
      ]
        .map((topic: any) => String(topic ?? '').trim())
        .filter(Boolean),
    ),
  ).slice(0, 6);
  return {
    ...initial,
    questionFormat: format,
    questionType: broadTypeForFormat(format),
    questionFormatLabel: displayQuestionFormat(format),
    question: String(graded.question ?? initial.question ?? '').trim(),
    options,
    answerIndex: format === 'MCQ_SINGLE' && Number.isInteger(Number(graded.answerIndex)) ? Number(graded.answerIndex) : null,
    answerConfig:
      format === 'MCQ_MULTIPLE' || format === 'FILL_BLANK'
        ? graded.answerConfig ?? initial.answerConfig ?? null
        : null,
    modelAnswer: format === 'THEORY' || format === 'PRACTICAL' ? String(graded.modelAnswer ?? initial.modelAnswer ?? '') : '',
    explanation: String(graded.explanation ?? initial.explanation ?? '').trim(),
    topicSuggestions,
    difficulty: ['Easy', 'Medium', 'Hard'].includes(String(graded.difficulty))
      ? String(graded.difficulty)
      : initial.difficulty ?? 'Medium',
    diagramUrl: initial.diagramUrl ?? null,
    diagramDescription: String(initial.diagramDescription ?? ''),
    confidence: Number.isFinite(Number(graded.confidence)) ? Number(graded.confidence) : initial.confidence,
    needsReview: Boolean(graded.needsReview ?? initial.needsReview),
    reviewNotes,
    status: initial.status === 'PUBLISHED' || initial.status === 'ARCHIVED' ? initial.status : 'DRAFT',
  };
};

const setJobState = async (jobId: string, data: Record<string, unknown>) => {
  const job = await prisma.questionScanJob.update({
    where: { id: jobId },
    data: { ...(data as any), heartbeatAt: new Date() },
  });
  publish(jobId, 'job', jobSummary(job));
  return job;
};

const updateDraftRecord = async (draft: any, patch: { stage?: string; data?: any; version?: number }) => {
  const updated = await prisma.questionScanDraft.update({
    where: { id: draft.id },
    data: {
      ...(patch.stage ? { stage: patch.stage } : {}),
      ...(patch.data !== undefined ? { data: patch.data as any } : {}),
      version: patch.version ?? draft.version + 1,
    },
  });
  publish(updated.jobId, 'draft', draftView(updated));
  return updated;
};

const metaFromResult = (value: unknown) => {
  const raw = value && typeof value === 'object' ? (value as any) : {};
  return {
    scope: raw.scope ?? null,
    warnings: Array.isArray(raw.warnings) ? raw.warnings.map(String) : [],
  };
};

const finalizeJobIfDone = async (jobId: string) => {
  const job = await prisma.questionScanJob.findUnique({ where: { id: jobId } });
  if (!job) return;
  const drafts = await prisma.questionScanDraft.findMany({ where: { jobId } });
  if (drafts.length === 0) return;
  const remaining = drafts.filter((draft) => draft.stage !== 'IMPORTED');
  if (remaining.length === 0) {
    const already = job.status === 'IMPORTED';
    await prisma.questionScanJob.update({
      where: { id: jobId },
      data: {
        status: 'IMPORTED',
        stage: 'Imported',
        progress: 100,
        message: `All ${drafts.length} question${drafts.length === 1 ? '' : 's'} added to the Question Bank.`,
        heartbeatAt: new Date(),
      },
    });
    if (!already) {
      const fresh = await prisma.questionScanJob.findUnique({ where: { id: jobId } });
      if (fresh) publish(jobId, 'job', jobSummary(fresh));
    }
  }
};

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
    return jobSummary(job);
  },

  async list(query: any = {}) {
    const where: any = {};
    if (query.subjectId) where.subjectId = String(query.subjectId);
    if (query.examTypeId) where.examTypeId = String(query.examTypeId);
    if (query.examYearId) where.examYearId = String(query.examYearId);
    if (query.status) where.status = String(query.status).toUpperCase();
    const rows = await prisma.questionScanJob.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: Math.min(50, Math.max(1, Number(query.limit) || 20)),
      include: { _count: { select: { drafts: true, pages: true } } },
    });
    return rows.map((row) => ({
      ...jobSummary(row),
      draftCount: row._count.drafts,
      pageCount: row._count.pages,
    }));
  },

  async get(id: string, opts: { after?: string } = {}) {
    const job = await prisma.questionScanJob.findUnique({
      where: { id },
      include: {
        pages: { orderBy: { pageIndex: 'asc' }, select: { pageIndex: true, name: true, status: true, error: true } },
        drafts: { orderBy: [{ pageIndex: 'asc' }, { position: 'asc' }] },
      },
    });
    if (!job) throw { status: 404, message: 'Scan job not found.' };
    const afterMs = opts.after ? new Date(opts.after).getTime() : NaN;
    const drafts = Number.isFinite(afterMs)
      ? job.drafts.filter((draft) => new Date(draft.updatedAt).getTime() > afterMs)
      : job.drafts;
    return {
      ...jobSummary(job),
      pages: job.pages,
      drafts: drafts.map(draftView),
      allDraftCount: job.drafts.length,
    };
  },

  async updateDraft(jobId: string, draftId: string, input: any) {
    const draft = await prisma.questionScanDraft.findFirst({ where: { id: draftId, jobId } });
    if (!draft) throw { status: 404, message: 'Scan draft not found.' };
    if (draft.stage === 'IMPORTED' || draft.stage === 'FAILED') {
      throw { status: 409, message: 'This draft can no longer be edited.' };
    }
    const current = draft.data && typeof draft.data === 'object' ? (draft.data as any) : {};
    const patch = input?.data && typeof input.data === 'object' ? input.data : input ?? {};
    const merged = { ...current, ...patch, pageIndex: current.pageIndex ?? draft.pageIndex, position: current.position ?? draft.position, sourceQuestionNumber: current.sourceQuestionNumber ?? draft.sourceQuestionNumber };
    const updated = await updateDraftRecord(draft, { data: merged });
    return draftView(updated);
  },

  async remove(id: string) {
    const job = await prisma.questionScanJob.findUnique({ where: { id } });
    if (!job) throw { status: 404, message: 'Scan job not found.' };
    await prisma.questionScanJob.delete({ where: { id } });
    publish(id, 'deleted', { id });
    return { deleted: true };
  },

  async retry(id: string) {
    const job = await prisma.questionScanJob.findUnique({ where: { id } });
    if (!job) throw { status: 404, message: 'Scan job not found.' };
    if (runningJobs.has(id) || job.status === 'PROCESSING' || job.status === 'QUEUED') {
      throw { status: 409, message: 'This scan is already running.' };
    }
    if (job.status === 'IMPORTED') throw { status: 409, message: 'This scan has already been fully imported.' };
    await prisma.questionScanPage.updateMany({
      where: { jobId: id, status: 'ERROR' },
      data: { status: 'PENDING', error: null },
    });
    const failedDrafts = await prisma.questionScanDraft.findMany({ where: { jobId: id, stage: 'FAILED' } });
    for (const draft of failedDrafts) {
      const data = { ...(draft.data as any), reviewNotes: [] };
      await prisma.questionScanDraft.update({ where: { id: draft.id }, data: { stage: 'EXTRACTED', data } });
    }
    await setJobState(id, {
      status: 'QUEUED',
      stage: 'Queued',
      progress: 0,
      message: 'Retrying scan',
      error: null,
    });
    void QuestionScanService.process(id).catch((err) => {
      console.error('[Elearn scan retry error]', id, err?.message ?? err);
    });
    return { id, status: 'QUEUED', stage: 'Queued', progress: 0 };
  },

  async process(id: string) {
    if (runningJobs.has(id)) return;
    runningJobs.add(id);
    try {
      const job = await prisma.questionScanJob.findUnique({
        where: { id },
        include: { pages: { orderBy: { pageIndex: 'asc' } } },
      });
      if (!job || job.status === 'IMPORTED') return;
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
        examYear: examYear.label ?? examYear.year,
        subjectName: subject.name,
        questionTypesAllowed: examType.slug === 'waec' ? ['Objective', 'Theory', 'Practical'] : ['Objective'],
      };
      const topicNames = topics.map((row) => row.name);
      const existingQuestionTexts = existing.map((row) => row.question).filter(Boolean);
      const previousMeta = metaFromResult(job.result);
      const warnings: string[] = [...previousMeta.warnings];
      const usage: any[] = Array.isArray(job.usage) ? [...(job.usage as any[])] : [];
      const totalPages = job.pages.length;
      await setJobState(id, {
        status: 'PROCESSING',
        stage: 'Preparing scan',
        progress: 3,
        message: 'Preparing pages',
        error: null,
        result: { ...previousMeta, scope, warnings },
      });

      for (let pageIndex = 0; pageIndex < totalPages; pageIndex += 1) {
        const page = job.pages[pageIndex];
        if (page.status !== 'DONE') {
          await setJobState(id, {
            stage: `Reading page ${pageIndex + 1} of ${totalPages}`,
            progress: 5 + Math.round((pageIndex / totalPages) * 70),
            message: 'Extracting questions from the page',
            result: { scope, warnings },
          });
          let extracted: any[] = [];
          try {
            const result = await callSchool<any>('extract', {
              page: { name: page.name, mimeType: page.mimeType, dataUrl: page.dataUrl },
              scope,
              topics: topicNames,
            });
            extracted = Array.isArray(result?.questions) ? result.questions : [];
            if (Array.isArray(result?.usage)) usage.push(...result.usage);
            if (Array.isArray(result?.warnings)) warnings.push(...result.warnings.map(String));
            await prisma.questionScanPage.update({
              where: { id: page.id },
              data: { status: 'DONE', extracted: extracted as any, error: null },
            });
          } catch (err: any) {
            const message = String(err?.message ?? 'Extraction failed');
            warnings.push(`Page ${pageIndex + 1}: ${message}`);
            await prisma.questionScanPage.update({
              where: { id: page.id },
              data: { status: 'ERROR', error: message },
            });
            await setJobState(id, { result: { scope, warnings } });
            continue;
          }
          let nextPosition = await prisma.questionScanDraft.count({ where: { jobId: id, pageIndex } });
          for (const item of extracted) {
            if (!item?.question || String(item.question).trim().length < 2) continue;
            const data = buildInitialDraftData(item, pageIndex, nextPosition);
            const createdDraft = await prisma.questionScanDraft.create({
              data: {
                jobId: id,
                pageIndex,
                position: nextPosition,
                sourceQuestionNumber: Number(item.questionNumber) || nextPosition + 1,
                stage: 'EXTRACTED',
                data: data as any,
              },
            });
            nextPosition += 1;
            publish(id, 'draft', draftView(createdDraft));
          }
          await prisma.questionScanJob.update({
            where: { id },
            data: { result: { scope, warnings } as any, heartbeatAt: new Date() },
          });
        }

        const pendingDrafts = await prisma.questionScanDraft.findMany({
          where: { jobId: id, pageIndex, stage: { notIn: ['READY', 'FAILED', 'IMPORTED'] } },
          orderBy: { position: 'asc' },
        });
        for (let i = 0; i < pendingDrafts.length; i += 1) {
          const draft = await prisma.questionScanDraft.findUnique({ where: { id: pendingDrafts[i].id } });
          if (!draft || ['READY', 'FAILED', 'IMPORTED'].includes(draft.stage)) continue;
          const baseProgress = 10 + Math.round((pageIndex / totalPages) * 70);
          await updateDraftRecord(draft, { stage: 'SOLVING', data: draft.data });
          await setJobState(id, {
            stage: `Solving question (page ${pageIndex + 1})`,
            progress: Math.min(90, baseProgress + Math.round((i / Math.max(1, pendingDrafts.length)) * (70 / totalPages))),
            message: 'Solving, verifying and explaining each question',
            result: { scope, warnings },
          });
          let merged: any;
          try {
            const graded = await callSchool<any>('grade-question', {
              pageImage: page.dataUrl,
              pageIndex,
              extracted: draft.data,
              scope,
              topics: topicNames,
              existingQuestionTexts,
            });
            if (Array.isArray(graded?.usage)) usage.push(...graded.usage);
            merged = mergeGradedData(draft.data, graded);
          } catch (err: any) {
            const initial = draft.data as any;
            merged = {
              ...initial,
              needsReview: true,
              reviewNotes: Array.from(
                new Set([...(Array.isArray(initial.reviewNotes) ? initial.reviewNotes : []), `AI review failed: ${err?.message ?? 'unknown error'}. Please review carefully.`]),
              ),
            };
          }
          await updateDraftRecord(draft, { stage: 'READY', data: merged });
          await prisma.questionScanJob.update({
            where: { id },
            data: { result: { scope, warnings } as any, usage: usage as any, heartbeatAt: new Date() },
          });
        }
      }

      const drafts = await prisma.questionScanDraft.findMany({ where: { jobId: id } });
      if (drafts.length === 0) {
        throw new Error(
          warnings.length
            ? `No questions were extracted. ${warnings.slice(0, 2).join(' ')}`
            : 'No questions were detected in the uploaded pages.',
        );
      }
      const remaining = drafts.filter((draft) => draft.stage !== 'IMPORTED');
      if (remaining.length === 0) {
        await prisma.questionScanJob.update({
          where: { id },
          data: {
            status: 'IMPORTED',
            stage: 'Imported',
            progress: 100,
            message: `All ${drafts.length} question${drafts.length === 1 ? '' : 's'} added to the Question Bank.`,
            result: { scope, warnings } as any,
            usage: usage as any,
            error: null,
            heartbeatAt: new Date(),
          },
        });
      } else {
        await setJobState(id, {
          status: 'REVIEW_READY',
          stage: 'Ready for review',
          progress: 100,
          message: `${remaining.length} question${remaining.length === 1 ? '' : 's'} ready to review — you can add them now`,
          result: { scope, warnings },
          usage,
          error: null,
        });
      }
      const finalJob = await prisma.questionScanJob.findUnique({ where: { id } });
      if (finalJob) publish(id, 'job', jobSummary(finalJob));
    } catch (err: any) {
      await prisma.questionScanJob
        .update({
          where: { id },
          data: {
            status: 'FAILED',
            stage: 'Failed',
            error: String(err?.message ?? err ?? 'Scan failed'),
            message: 'Scan failed',
            heartbeatAt: new Date(),
          },
        })
        .then((job) => publish(id, 'job', jobSummary(job)))
        .catch(() => {});
    } finally {
      runningJobs.delete(id);
      try {
        await finalizeJobIfDone(id);
      } catch {
        /* ignore */
      }
    }
  },

  async importDrafts(jobId: string, input: any) {
    const job = await prisma.questionScanJob.findUnique({
      where: { id: jobId },
      include: { drafts: true },
    });
    if (!job) throw { status: 404, message: 'Scan job not found.' };
    if (job.status === 'IMPORTED') throw { status: 400, message: 'This scan has already been fully imported.' };
    if (job.status === 'FAILED') throw { status: 400, message: 'This scan failed. Retry it before importing questions.' };

    const entries: any[] = Array.isArray(input?.drafts)
      ? input.drafts
      : Array.isArray(input?.questions)
        ? input.questions
        : [];
    if (entries.length === 0) throw { status: 400, message: 'Select at least one question to add.' };
    const created: string[] = [];
    const failed: Array<{ index: number; id?: string; message: string }> = [];
    const byId = new Map(job.drafts.map((draft) => [draft.id, draft]));
    const scope = metaFromResult(job.result).scope ?? {};
    const isWaec = scope.examTypeSlug === 'waec';

    let orderBase = await prisma.question.count({
      where: { examTypeId: job.examTypeId, examYearId: job.examYearId, subjectId: job.subjectId },
    });

    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      let draft: any = null;
      let data: any = null;
      let draftId: string | undefined;
      if (entry?.id && entries.some((item) => item?.data || byId.has(String(item?.id)))) {
        draftId = String(entry.id);
        draft = byId.get(draftId);
        if (!draft) {
          failed.push({ index, id: draftId, message: 'Draft not found.' });
          continue;
        }
        if (draft.stage === 'IMPORTED' || draft.importedQuestionId) {
          failed.push({ index, id: draftId, message: 'This question was already added.' });
          continue;
        }
        if (draft.stage !== 'READY') {
          failed.push({ index, id: draftId, message: 'This question is still being processed.' });
          continue;
        }
        data = { ...(draft.data as any), ...(entry?.data && typeof entry.data === 'object' ? entry.data : entry) };
      } else {
        data = entry && typeof entry === 'object' ? entry : {};
        if (data?.id && byId.has(String(data.id))) {
          // Legacy payload containing a draft id directly.
          draftId = String(data.id);
          draft = byId.get(draftId);
          if (draft) {
            if (draft.stage === 'IMPORTED') {
              failed.push({ index, id: draftId, message: 'This question was already added.' });
              continue;
            }
            data = { ...(draft.data as any), ...data };
          }
        }
      }

      try {
        const format = normalizeQuestionFormat(data.questionFormat ?? data.questionType);
        if ((format === 'THEORY' || format === 'PRACTICAL') && !isWaec) {
          throw { status: 400, message: 'Theory and Practical questions are only available for WAEC.' };
        }
        if (!String(data.question ?? '').trim()) throw { status: 400, message: 'Question text is required.' };
        const isChoice = format === 'MCQ_SINGLE' || format === 'MCQ_MULTIPLE';
        const payload: any = {
          examTypeId: job.examTypeId,
          examYearId: job.examYearId,
          subjectId: job.subjectId,
          questionFormat: format,
          question: String(data.question ?? '').trim(),
          options: isChoice && Array.isArray(data.options) ? data.options.map((option: any) => String(option ?? '').trim()) : [],
          answerIndex: format === 'MCQ_SINGLE' ? data.answerIndex : null,
          answerConfig: format === 'MCQ_MULTIPLE' || format === 'FILL_BLANK' ? data.answerConfig ?? null : null,
          modelAnswer: format === 'THEORY' || format === 'PRACTICAL' ? String(data.modelAnswer ?? '') : '',
          explanation: String(data.explanation ?? ''),
          topicIds: Array.isArray(data.topicIds) ? data.topicIds.map(String) : [],
          newTopics: Array.isArray(data.newTopics) ? data.newTopics.map(String) : [],
          sharedContentId: data.sharedContentId || null,
          difficulty: data.difficulty ?? 'Medium',
          status: ['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(String(data.status ?? '').toUpperCase())
            ? String(data.status).toUpperCase()
            : 'DRAFT',
          diagramUrl: data.diagramUrl || null,
          order: orderBase + index,
        };
        const row = await QuestionsService.create(payload);
        created.push(row.id);
        orderBase += 1;
        if (draft) {
          const updated = await updateDraftRecord(draft, { stage: 'IMPORTED' });
          await prisma.questionScanDraft.update({
            where: { id: updated.id },
            data: { importedQuestionId: row.id },
          });
          publish(jobId, 'draft', draftView({ ...updated, importedQuestionId: row.id }));
        }
      } catch (err: any) {
        failed.push({ index, id: draftId, message: err?.message ?? 'Could not add question.' });
      }
    }

    if (created.length > 0) {
      const remaining = await prisma.questionScanDraft.count({
        where: { jobId, stage: { not: 'IMPORTED' } },
      });
      if (remaining === 0) {
        const updatedJob = await prisma.questionScanJob.update({
          where: { id: jobId },
          data: {
            status: 'IMPORTED',
            stage: 'Imported',
            progress: 100,
            message: `All questions added to the Question Bank.`,
            heartbeatAt: new Date(),
          },
        });
        publish(jobId, 'job', jobSummary(updatedJob));
      } else {
        const updatedJob = await prisma.questionScanJob.update({
          where: { id: jobId },
          data: {
            ...(job.status === 'PROCESSING' ? {} : { status: 'REVIEW_READY' as const, stage: 'Review in progress' }),
            message: `${created.length} added · ${remaining} remaining`,
            heartbeatAt: new Date(),
          },
        });
        publish(jobId, 'job', jobSummary(updatedJob));
      }
    }
    return { created, failed, createdCount: created.length, remaining: await prisma.questionScanDraft.count({ where: { jobId, stage: { not: 'IMPORTED' } } }) };
  },

  /** Resume queued jobs and jobs abandoned by a server restart. */
  async resumeStale() {
    const cutoff = new Date(Date.now() - 45_000);
    const jobs = await prisma.questionScanJob.findMany({
      where: {
        OR: [
          { status: 'QUEUED' },
          { status: 'PROCESSING', OR: [{ heartbeatAt: null }, { heartbeatAt: { lt: cutoff } }] },
        ],
      },
      orderBy: { createdAt: 'asc' },
      take: 5,
      select: { id: true },
    });
    for (const job of jobs) {
      if (runningJobs.has(job.id)) continue;
      void QuestionScanService.process(job.id).catch((err) => {
        console.error('[Elearn scan resume error]', job.id, err?.message ?? err);
      });
    }
  },

  startWorker() {
    if (workerStarted) return;
    workerStarted = true;
    const safeTick = () => {
      if (process.env.NODE_ENV === 'test') return;
      void QuestionScanService.resumeStale().catch(() => {});
    };
    setTimeout(safeTick, 2_000);
    const timer = setInterval(safeTick, 15_000);
    if (typeof timer.unref === 'function') timer.unref();
  },
};
