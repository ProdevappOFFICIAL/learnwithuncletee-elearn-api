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

export const callSchool = async <T = any>(path: string, body: unknown): Promise<T> => {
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
      signal: AbortSignal.timeout(420_000),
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
export const publishScanEvent = publish;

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

const sharedDraftView = (row: any) => ({
  id: row.id,
  jobId: row.jobId,
  key: row.key,
  title: row.title ?? '',
  caption: row.caption ?? '',
  body: row.body ?? '',
  diagramUrl: row.diagramUrl ?? null,
  diagramDescription: row.diagramDescription ?? '',
  pageIndex: row.pageIndex ?? 0,
  sourceQuestionNumbers: Array.isArray(row.sourceQuestionNumbers) ? row.sourceQuestionNumbers : [],
  contentStatus: ['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(String(row.contentStatus))
    ? row.contentStatus
    : 'DRAFT',
  importedSharedContentId: row.importedSharedContentId ?? null,
  version: row.version ?? 1,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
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
  const reviewNotes: string[] = Array.isArray(extracted.reviewNotes) ? extracted.reviewNotes.map(String) : [];
  const continuesPreviousQuestion = Boolean(extracted.continuesPreviousQuestion);
  if (continuesPreviousQuestion && !reviewNotes.some((note) => /previous page/i.test(note))) {
    reviewNotes.push('This question appears to continue from the previous page — check the previous draft for missing context.');
  }
  return {
    questionNumber: String(extracted.questionNumber ?? '').trim() || String(position + 1),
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
    sharedContentId: extracted.existingSharedContentId ? String(extracted.existingSharedContentId) : '',
    sharedDraftId: '',
    sharedKey: extracted.sharedKey ? String(extracted.sharedKey) : null,
    sectionInstruction: String(extracted.sectionInstruction ?? '').trim(),
    questionBox: Array.isArray(extracted.questionBox) ? extracted.questionBox : null,
    continuesPreviousQuestion,
    duplicateOf: null,
    duplicateCandidates: [],
    difficulty: 'Medium',
    status: 'DRAFT',
    diagramUrl: extracted.diagramDataUrl ?? null,
    diagramDescription: String(extracted.diagramDescription ?? ''),
    confidence: Number.isFinite(Number(extracted.confidence)) ? Number(extracted.confidence) : undefined,
    needsReview: Boolean(extracted.needsReview) || suggestions.length === 0 || continuesPreviousQuestion,
    reviewNotes,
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
    questionNumber: String(graded.questionNumber ?? initial.questionNumber ?? '').trim() || initial.questionNumber,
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
    needsReview: Boolean(graded.needsReview ?? initial.needsReview) || Boolean(initial.needsReview && graded.needsReview === undefined),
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
    warnings: Array.isArray(raw.warnings)
      ? raw.warnings
          .map((entry: any) => (typeof entry === 'string' ? entry : entry?.message ? String(entry.message) : ''))
          .filter(Boolean)
      : [],
    answerKey: String(raw.answerKey ?? ''),
  };
};

const expectedVersionProvided = (input: any) =>
  input?.expectedVersion !== undefined && input?.expectedVersion !== null && input?.expectedVersion !== '';

const normalizeSharedDraftTitle = (value: unknown, fallback: string) =>
  String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) || fallback;

const normalizeSourceNumbers = (value: unknown): string[] =>
  Array.isArray(value)
    ? Array.from(new Set(value.map((entry) => String(entry ?? '').trim()).filter(Boolean))).slice(0, 100)
    : [];

const QUESTION_FINGERPRINT_STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'is', 'are', 'be', 'with', 'for', 'from', 'that', 'this', 'which', 'what', 'who', 'as', 'by', 'at', 'it', 'its', 'following',
]);

const questionFingerprint = (value: unknown): string[] => {
  const plain = String(value ?? '')
    .replace(/\[\[blank:\d+\]\]/g, ' blank ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\$\$?[\s\S]*?\$\$?/g, ' math ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .toLowerCase();
  return plain.split(/\s+/).filter((token) => token.length > 1 && !QUESTION_FINGERPRINT_STOPWORDS.has(token));
};

const duplicateSimilarity = (a: string[], b: string[]): number => {
  if (!a.length || !b.length) return 0;
  const counts = new Map<string, number>();
  for (const token of a) counts.set(token, (counts.get(token) ?? 0) + 1);
  let overlap = 0;
  for (const token of b) {
    const count = counts.get(token) ?? 0;
    if (count > 0) {
      overlap += 1;
      counts.set(token, count - 1);
    }
  }
  const dice = (2 * overlap) / (a.length + b.length);
  const aJoined = a.join(' ');
  const bJoined = b.join(' ');
  if (aJoined.length >= 24 && aJoined === bJoined) return 1;
  return dice;
};

type DuplicateCandidate = {
  kind: 'bank' | 'scan';
  id?: string;
  label: string;
  score: number;
  question?: string;
};

const findDuplicateCandidate = (
  question: string,
  shortLabel: string,
  bank: Array<{ id: string; question: string; label?: string }>,
  scanDrafts: Array<{ id: string; question: string; label?: string }>,
): DuplicateCandidate | null => {
  const fingerprint = questionFingerprint(question);
  if (fingerprint.length < 3) return null;
  let best: DuplicateCandidate | null = null;
  const consider = (kind: 'bank' | 'scan', item: { id: string; question: string; label?: string }) => {
    if (!item.question || (item.id && shortLabel && item.id === shortLabel)) return;
    const score = duplicateSimilarity(fingerprint, questionFingerprint(item.question));
    if (score >= 0.86 && (!best || score > best.score)) {
      best = { kind, id: item.id, label: (item.label || item.question).slice(0, 160), score: Number(score.toFixed(2)), question: item.question };
    }
  };
  bank.forEach((item) => consider('bank', item));
  scanDrafts.forEach((item) => consider('scan', item));
  return best;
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
    const answerKey = String(input?.answerKey ?? '').replace(/\r\n/g, '\n').trim().slice(0, 20_000);

    const job = await prisma.questionScanJob.create({
      data: {
        createdById: userId,
        examTypeId: examType.id,
        examYearId: examYear.id,
        subjectId: subject.id,
        status: 'QUEUED',
        stage: 'Queued',
        message: 'Waiting to start',
        result: answerKey ? ({ answerKey } as any) : undefined,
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
      include: { _count: { select: { drafts: true, pages: true, sharedDrafts: true } } },
    });
    return rows.map((row) => ({
      ...jobSummary(row),
      draftCount: row._count.drafts,
      pageCount: row._count.pages,
      sharedDraftCount: row._count.sharedDrafts,
    }));
  },

  async get(id: string, opts: { after?: string } = {}) {
    const job = await prisma.questionScanJob.findUnique({
      where: { id },
      include: {
        pages: { orderBy: { pageIndex: 'asc' }, select: { pageIndex: true, name: true, status: true, error: true } },
        drafts: { orderBy: [{ pageIndex: 'asc' }, { position: 'asc' }] },
        sharedDrafts: { orderBy: [{ pageIndex: 'asc' }, { key: 'asc' }] },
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
      sharedDrafts: job.sharedDrafts.map(sharedDraftView),
      allDraftCount: job.drafts.length,
    };
  },

  async pageImage(jobId: string, pageIndex: number) {
    const page = await prisma.questionScanPage.findFirst({
      where: { jobId, pageIndex },
      select: { pageIndex: true, name: true, mimeType: true, dataUrl: true },
    });
    if (!page) throw { status: 404, message: 'Scan page not found.' };
    return page;
  },

  async updateDraft(jobId: string, draftId: string, input: any) {
    const draft = await prisma.questionScanDraft.findFirst({ where: { id: draftId, jobId } });
    if (!draft) throw { status: 404, message: 'Scan draft not found.' };
    if (draft.stage === 'IMPORTED' || draft.stage === 'FAILED') {
      throw { status: 409, message: 'This draft can no longer be edited.' };
    }
    const expectedVersion = input?.expectedVersion;
    if (expectedVersion !== undefined && expectedVersion !== null && Number(expectedVersion) !== draft.version) {
      throw { status: 409, message: 'This draft changed while you were editing it. Reload the scan and try again.' };
    }
    const current = draft.data && typeof draft.data === 'object' ? (draft.data as any) : {};
    const patch = input?.data && typeof input.data === 'object' ? input.data : input ?? {};
    const merged: any = {
      ...current,
      ...patch,
      pageIndex: current.pageIndex ?? draft.pageIndex,
      position: current.position ?? draft.position,
      sourceQuestionNumber: current.sourceQuestionNumber ?? draft.sourceQuestionNumber,
    };

    const job = await prisma.questionScanJob.findUnique({ where: { id: jobId }, select: { subjectId: true } });
    if (!job) throw { status: 404, message: 'Scan job not found.' };
    if (merged.sharedDraftId) {
      const sharedDraft = await prisma.questionScanSharedDraft.findFirst({
        where: { id: String(merged.sharedDraftId), jobId },
        select: { id: true },
      });
      if (!sharedDraft) throw { status: 400, message: 'The selected scan shared material was not found in this job.' };
      merged.sharedContentId = '';
      merged.sharedKey = null;
    } else if (merged.sharedContentId) {
      const sharedContent = await prisma.sharedContent.findFirst({
        where: { id: String(merged.sharedContentId), subjectId: job.subjectId },
        select: { id: true },
      });
      if (!sharedContent) throw { status: 400, message: 'The selected shared material does not belong to this subject.' };
      merged.sharedDraftId = '';
      merged.sharedKey = null;
    } else {
      merged.sharedDraftId = '';
      merged.sharedContentId = '';
    }

    const updated = await updateDraftRecord(draft, { data: merged });
    return draftView(updated);
  },

  async updateSharedDraft(jobId: string, sharedId: string, input: any) {
    const existing = await prisma.questionScanSharedDraft.findFirst({ where: { id: sharedId, jobId } });
    if (!existing) throw { status: 404, message: 'Shared material draft not found.' };
    if (existing.importedSharedContentId) {
      throw { status: 409, message: 'This shared material has already been imported into the Question Bank.' };
    }
    const data: any = {};
    if (input?.title !== undefined) {
      const title = String(input.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!title) throw { status: 400, message: 'Shared material title is required.' };
      data.title = title;
    }
    if (input?.caption !== undefined) data.caption = String(input.caption ?? '').trim().slice(0, 500);
    if (input?.body !== undefined) {
      const body = String(input.body ?? '').replace(/\r\n/g, '\n').trim();
      if (body.length > 2_000_000) throw { status: 400, message: 'Shared material content is too large.' };
      data.body = body;
    }
    if (input?.diagramUrl !== undefined) {
      const raw = input.diagramUrl === null ? '' : String(input.diagramUrl ?? '').trim();
      if (raw && !/^(data:image\/|https?:\/\/|\/)/i.test(raw)) {
        throw { status: 400, message: 'Shared material diagram must be an image data URL or URL.' };
      }
      data.diagramUrl = raw || null;
    }
    if (input?.diagramDescription !== undefined) {
      data.diagramDescription = String(input.diagramDescription ?? '').trim().slice(0, 2000);
    }
    if (input?.sourceQuestionNumbers !== undefined) {
      data.sourceQuestionNumbers = normalizeSourceNumbers(input.sourceQuestionNumbers);
    }
    if (input?.contentStatus !== undefined) {
      const status = String(input.contentStatus).toUpperCase();
      if (!['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(status)) {
        throw { status: 400, message: 'Invalid shared material status.' };
      }
      data.contentStatus = status;
    }
    if (expectedVersionProvided(input)) {
      const updated = await prisma.questionScanSharedDraft.updateMany({
        where: { id: sharedId, version: Number(input.expectedVersion) },
        data: { ...data, version: { increment: 1 } },
      });
      if (updated.count === 0) {
        throw { status: 409, message: 'This shared material changed elsewhere. Reload and try again.' };
      }
    } else {
      await prisma.questionScanSharedDraft.update({
        where: { id: sharedId },
        data: { ...data, version: { increment: 1 } },
      });
    }
    const updated = await prisma.questionScanSharedDraft.findUnique({ where: { id: sharedId } });
    if (!updated) throw { status: 404, message: 'Shared material draft not found.' };
    const view = sharedDraftView(updated);
    publish(jobId, 'shared', view);
    return view;
  },

  async removeSharedDraft(jobId: string, sharedId: string) {
    const existing = await prisma.questionScanSharedDraft.findFirst({ where: { id: sharedId, jobId } });
    if (!existing) throw { status: 404, message: 'Shared material draft not found.' };
    if (existing.importedSharedContentId) {
      throw { status: 409, message: 'This shared material has already been imported into the Question Bank.' };
    }
    await prisma.questionScanSharedDraft.delete({ where: { id: sharedId } });
    const drafts = await prisma.questionScanDraft.findMany({ where: { jobId } });
    for (const draft of drafts) {
      const data = draft.data && typeof draft.data === 'object' ? (draft.data as any) : {};
      if (String(data.sharedDraftId ?? '') !== sharedId) continue;
      await updateDraftRecord(draft, {
        data: {
          ...data,
          sharedDraftId: '',
          reviewNotes: Array.isArray(data.reviewNotes)
            ? Array.from(new Set([...data.reviewNotes.map(String), 'Linked shared material was removed from this scan.']))
            : ['Linked shared material was removed from this scan.'],
        },
      });
    }
    publish(jobId, 'shared-deleted', { id: sharedId });
    return { deleted: true };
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
      const [examType, examYear, subject, topics, existing, sharedContents] = await Promise.all([
        prisma.examType.findUnique({ where: { id: job.examTypeId } }),
        prisma.examYear.findUnique({ where: { id: job.examYearId } }),
        prisma.subject.findUnique({ where: { id: job.subjectId } }),
        prisma.topic.findMany({ where: { subjectId: job.subjectId }, orderBy: [{ order: 'asc' }, { name: 'asc' }], select: { name: true } }),
        prisma.question.findMany({
          where: { subjectId: job.subjectId, examTypeId: job.examTypeId },
          select: { id: true, question: true },
          orderBy: { updatedAt: 'desc' },
          take: 600,
        }),
        prisma.sharedContent.findMany({
          where: { subjectId: job.subjectId },
          select: { id: true, title: true, caption: true, body: true },
          orderBy: { updatedAt: 'desc' },
          take: 80,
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
      const existingQuestionTexts = existing.map((row) => row.question).filter(Boolean).slice(0, 150);
      const bankFingerprintBank = existing
        .filter((row) => row.question)
        .map((row) => ({
          id: row.id,
          question: row.question,
          label: `Existing Question Bank question: “${row.question.replace(/\s+/g, ' ').slice(0, 90)}…”`,
        }));
      const existingSharedContentsPrompt = sharedContents
        .map((row) => ({
          id: row.id,
          title: row.title,
          caption: row.caption,
          body: String(row.body ?? '').replace(/\s+/g, ' ').slice(0, 320),
        }))
        .filter((row) => row.title || row.caption || row.body);
      const existingSharedContentIds = new Set(sharedContents.map((row) => row.id));
      const previousMeta = metaFromResult(job.result);
      const answerKey = previousMeta.answerKey;
      const warnings: string[] = [...previousMeta.warnings];
      const usage: any[] = Array.isArray(job.usage) ? [...(job.usage as any[])] : [];
      const totalPages = job.pages.length;
      const writeResult = (extra: Record<string, any> = {}) => ({
        ...previousMeta,
        ...extra,
        scope,
        warnings,
        ...(answerKey ? { answerKey } : {}),
      });
      await setJobState(id, {
        status: 'PROCESSING',
        stage: 'Preparing scan',
        progress: 3,
        message: 'Preparing pages',
        error: null,
        result: writeResult(),
      });

      const upsertSharedDraft = async (item: any, pageIndex: number, page: any) => {
        const key = String(item?.key ?? '').trim().slice(0, 80) || `shared-p${pageIndex + 1}-${Date.now().toString(36)}`;
        const existingShared = await prisma.questionScanSharedDraft.findUnique({
          where: { jobId_key: { jobId: id, key } },
        });
        const incomingTitle = normalizeSharedDraftTitle(item?.title, existingShared?.title || `Shared material ${key}`);
        const incomingCaption = String(item?.caption ?? '').trim().slice(0, 500);
        const incomingBody = String(item?.body ?? '').replace(/\r\n/g, '\n').trim().slice(0, 60_000);
        const incomingNumbers = normalizeSourceNumbers(item?.sourceQuestionNumbers);
        if (existingShared) {
          const existingBody = String(existingShared.body ?? '');
          const mergedBody =
            incomingBody && (!existingBody || incomingBody.length >= existingBody.length || incomingBody.includes(existingBody))
              ? incomingBody
              : existingBody;
          const mergedTitle =
            item?.title && String(item.title).trim() ? incomingTitle : existingShared.title || incomingTitle;
          const mergedCaption = incomingCaption || existingShared.caption || '';
          const mergedDiagram = item?.diagramDataUrl || existingShared.diagramUrl || null;
          const mergedDescription = String(item?.diagramDescription ?? '').trim() || existingShared.diagramDescription || '';
          const mergedNumbers = normalizeSourceNumbers([
            ...(Array.isArray(existingShared.sourceQuestionNumbers) ? existingShared.sourceQuestionNumbers : []),
            ...incomingNumbers,
          ]);
          if (existingShared.importedSharedContentId) return existingShared;
          const updated = await prisma.questionScanSharedDraft.update({
            where: { id: existingShared.id },
            data: {
              title: mergedTitle,
              caption: mergedCaption,
              body: mergedBody,
              diagramUrl: mergedDiagram,
              diagramDescription: mergedDescription,
              sourceQuestionNumbers: mergedNumbers,
              version: { increment: 1 },
            },
          });
          publish(id, 'shared', sharedDraftView(updated));
          return updated;
        }
        const created = await prisma.questionScanSharedDraft.create({
          data: {
            jobId: id,
            key,
            title: incomingTitle,
            caption: incomingCaption,
            body: incomingBody,
            diagramUrl: item?.diagramDataUrl || null,
            diagramDescription: String(item?.diagramDescription ?? '').trim().slice(0, 2000),
            pageIndex,
            sourceQuestionNumbers: incomingNumbers,
            contentStatus: 'DRAFT',
          },
        });
        publish(id, 'shared', sharedDraftView(created));
        return created;
      };

      const resolveSharedForDraft = async (data: any) => {
        const draftData = data && typeof data === 'object' ? data : {};
        if (draftData.sharedDraftId) {
          const sharedDraft = await prisma.questionScanSharedDraft.findFirst({
            where: { id: String(draftData.sharedDraftId), jobId: id },
          });
          if (!sharedDraft) return { sharedMaterial: null, sharedMaterialImage: null };
          const bodyWithDiagram =
            sharedDraft.diagramUrl && !/!\[[^\]]*\]\([^)]*\)/.test(sharedDraft.body || '')
              ? `${sharedDraft.body || ''}${sharedDraft.body ? '\n\n' : ''}![Shared diagram](${sharedDraft.diagramUrl})`.trim()
              : sharedDraft.body || '';
          return {
            sharedMaterial: {
              title: sharedDraft.title,
              caption: sharedDraft.caption,
              body: bodyWithDiagram.slice(0, 12_000),
              diagramDescription: sharedDraft.diagramDescription,
            },
            sharedMaterialImage: isImageDataUrl(sharedDraft.diagramUrl) ? sharedDraft.diagramUrl : null,
          };
        }
        if (draftData.sharedContentId) {
          const shared = await prisma.sharedContent.findFirst({
            where: { id: String(draftData.sharedContentId), subjectId: job.subjectId },
          });
          if (!shared) return { sharedMaterial: null, sharedMaterialImage: null };
          const imageMatch = String(shared.body ?? '').match(/!\[[^\]]*\]\((data:image\/[^)]+)\)/i);
          return {
            sharedMaterial: {
              title: shared.title,
              caption: shared.caption,
              body: String(shared.body ?? '').slice(0, 12_000),
              diagramDescription: '',
            },
            sharedMaterialImage: imageMatch?.[1] && isImageDataUrl(imageMatch[1]) ? imageMatch[1] : null,
          };
        }
        return { sharedMaterial: null, sharedMaterialImage: null };
      };

      const previousExtractionContext = (raw: any) => {
        if (!raw) return null;
        const questions = Array.isArray(raw) ? raw : Array.isArray(raw?.questions) ? raw.questions : [];
        const sectionInstructions = Array.isArray(raw?.sectionInstructions) ? raw.sectionInstructions : [];
        const last = questions.length ? questions[questions.length - 1] : null;
        if (!last && sectionInstructions.length === 0) return null;
        return {
          sectionInstructions,
          lastQuestion: last
            ? {
                questionNumber: last.questionNumber ?? null,
                questionFormat: last.questionFormat ?? null,
                question: String(last.question ?? '').slice(0, 1600),
                options: Array.isArray(last.options) ? last.options.slice(0, 8) : [],
              }
            : null,
        };
      };

      const applyDuplicateCheck = async (draftId: string, draftData: any) => {
        const question = String(draftData.question ?? '').trim();
        if (!question) return draftData;
        const otherDrafts = await prisma.questionScanDraft.findMany({
          where: { jobId: id, id: { not: draftId }, stage: { in: ['READY', 'IMPORTED'] } },
          select: { id: true, data: true, sourceQuestionNumber: true },
          orderBy: [{ pageIndex: 'asc' }, { position: 'asc' }],
        });
        const scanBank = otherDrafts
          .map((row) => {
            const data = row.data && typeof row.data === 'object' ? (row.data as any) : {};
            return {
              id: row.id,
              question: String(data.question ?? ''),
              label: `Scan draft Q${data.questionNumber || row.sourceQuestionNumber || ''}: “${String(data.question ?? '').replace(/\s+/g, ' ').slice(0, 80)}…”`,
            };
          })
          .filter((row) => row.question.trim().length > 0);
        const candidate = findDuplicateCandidate(question, '', bankFingerprintBank, scanBank);
        const notes = (Array.isArray(draftData.reviewNotes) ? draftData.reviewNotes.map(String) : []).filter(
          (note: string) => !note.startsWith('Possible duplicate'),
        );
        if (!candidate) {
          return { ...draftData, duplicateOf: null, duplicateCandidates: [], reviewNotes: notes };
        }
        const note = `Possible duplicate of ${
          candidate.kind === 'bank' ? 'an existing Question Bank question' : 'another draft in this scan'
        } (${Math.round(candidate.score * 100)}% match): ${candidate.label}. Compare before adding.`;
        return {
          ...draftData,
          duplicateCandidates: [candidate],
          duplicateOf: {
            kind: candidate.kind,
            id: candidate.id ?? null,
            label: candidate.label,
            score: candidate.score,
            excerpt: String(candidate.question ?? '').replace(/\s+/g, ' ').slice(0, 220),
          },
          needsReview: true,
          reviewNotes: Array.from(new Set([...notes, note])),
        };
      };

      for (let pageIndex = 0; pageIndex < totalPages; pageIndex += 1) {
        const page = job.pages[pageIndex];
        if (page.status !== 'DONE') {
          await setJobState(id, {
            stage: `Reading page ${pageIndex + 1} of ${totalPages}`,
            progress: 5 + Math.round((pageIndex / totalPages) * 70),
            message: 'Extracting questions, shared materials and section instructions',
            result: writeResult(),
          });
          let extracted: any[] = [];
          let extractedShared: any[] = [];
          try {
            const existingSharedDrafts = await prisma.questionScanSharedDraft.findMany({
              where: { jobId: id },
              orderBy: [{ pageIndex: 'asc' }, { key: 'asc' }],
            });
            const previousPage = pageIndex > 0 ? job.pages[pageIndex - 1] : null;
            const result = await callSchool<any>('extract', {
              page: { name: page.name, mimeType: page.mimeType, dataUrl: page.dataUrl },
              scope,
              topics: topicNames,
              existingSharedContents: existingSharedContentsPrompt,
              existingSharedMaterials: existingSharedDrafts.map((row) => ({
                key: row.key,
                title: row.title,
                caption: row.caption,
                body: row.body.slice(0, 1200),
              })),
              previousContext: previousPage ? previousExtractionContext(previousPage.extracted) : null,
              pageMeta: { pageIndex, totalPages, name: page.name },
            });
            extracted = Array.isArray(result?.questions) ? result.questions : [];
            extractedShared = Array.isArray(result?.sharedMaterials) ? result.sharedMaterials : [];
            if (Array.isArray(result?.usage)) usage.push(...result.usage);
            if (Array.isArray(result?.warnings)) {
              warnings.push(...result.warnings.map((entry: any) => String(entry)).filter(Boolean));
            }
            const sharedKeyToDraft = new Map<string, any>();
            for (const before of existingSharedDrafts) sharedKeyToDraft.set(before.key, before);
            for (const item of extractedShared) {
              const row = await upsertSharedDraft(item, pageIndex, page);
              if (row?.key) sharedKeyToDraft.set(row.key, row);
            }
            const sectionInstructions = Array.isArray(result?.sectionInstructions) ? result.sectionInstructions : [];
            await prisma.questionScanPage.update({
              where: { id: page.id },
              data: {
                status: 'DONE',
                extracted: { questions: extracted, sectionInstructions, sharedMaterials: extractedShared } as any,
                error: null,
              },
            });

            let nextPosition = await prisma.questionScanDraft.count({ where: { jobId: id, pageIndex } });
            const sharedNumberAdditions = new Map<string, { key: string; numbers: string[] }>();
            for (const item of extracted) {
              if (!item?.question || String(item.question).trim().length < 2) continue;
              const data: any = buildInitialDraftData(item, pageIndex, nextPosition);
              const sharedKey = item.sharedKey ? String(item.sharedKey) : '';
              if (sharedKey) {
                const sharedDraft = sharedKeyToDraft.get(sharedKey);
                if (sharedDraft?.id) {
                  data.sharedDraftId = sharedDraft.id;
                  data.sharedContentId = '';
                  data.sharedKey = null;
                  const entry: { key: string; numbers: string[] } =
                    sharedNumberAdditions.get(sharedDraft.id) ?? { key: sharedDraft.key, numbers: [] };
                  const number = String(data.questionNumber || item.questionNumber || nextPosition + 1);
                  if (!entry.numbers.includes(number)) entry.numbers.push(number);
                  sharedNumberAdditions.set(sharedDraft.id, entry);
                } else {
                  data.needsReview = true;
                  data.reviewNotes = Array.from(
                    new Set([...(data.reviewNotes ?? []), `Shared material “${sharedKey}” was not found for this scan; link it manually.`]),
                  );
                  data.sharedKey = null;
                }
              } else if (item.existingSharedContentId && existingSharedContentIds.has(String(item.existingSharedContentId))) {
                data.sharedContentId = String(item.existingSharedContentId);
                data.sharedDraftId = '';
              } else {
                data.sharedContentId = '';
                data.sharedDraftId = '';
              }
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
            for (const [sharedDraftId, addition] of sharedNumberAdditions.entries()) {
              const existingShared = await prisma.questionScanSharedDraft.findFirst({ where: { id: sharedDraftId, jobId: id } });
              if (!existingShared || existingShared.importedSharedContentId) continue;
              const mergedNumbers = normalizeSourceNumbers([
                ...(Array.isArray(existingShared.sourceQuestionNumbers) ? existingShared.sourceQuestionNumbers : []),
                ...addition.numbers,
              ]);
              if (mergedNumbers.length === normalizeSourceNumbers(existingShared.sourceQuestionNumbers).length) continue;
              const updated = await prisma.questionScanSharedDraft.update({
                where: { id: sharedDraftId },
                data: { sourceQuestionNumbers: mergedNumbers, version: { increment: 1 } },
              });
              publish(id, 'shared', sharedDraftView(updated));
            }
          } catch (err: any) {
            const message = String(err?.message ?? 'Extraction failed');
            warnings.push(`Page ${pageIndex + 1}: ${message}`);
            await prisma.questionScanPage.update({
              where: { id: page.id },
              data: { status: 'ERROR', error: message },
            });
            await setJobState(id, { result: writeResult() });
            continue;
          }
          await prisma.questionScanJob.update({
            where: { id },
            data: { result: writeResult() as any, usage: usage as any, heartbeatAt: new Date() },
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
            result: writeResult(),
          });
          let merged: any;
          try {
            const { sharedMaterial, sharedMaterialImage } = await resolveSharedForDraft(draft.data);
            const graded = await callSchool<any>('grade-question', {
              pageImage: page.dataUrl,
              pageIndex,
              extracted: draft.data,
              scope,
              topics: topicNames,
              existingQuestionTexts,
              sharedMaterial,
              sharedMaterialImage,
              answerKey: answerKey || undefined,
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
          merged = await applyDuplicateCheck(draft.id, merged);
          await updateDraftRecord(draft, { stage: 'READY', data: merged });
          await prisma.questionScanJob.update({
            where: { id },
            data: { result: writeResult() as any, usage: usage as any, heartbeatAt: new Date() },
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
            result: writeResult() as any,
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
          result: writeResult(),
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
      include: { drafts: true, sharedDrafts: true },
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
    const sharedDraftsById = new Map(job.sharedDrafts.map((row) => [row.id, row]));
    const existingSharedIds = new Set(
      (
        await prisma.sharedContent.findMany({
          where: { subjectId: job.subjectId },
          select: { id: true },
        })
      ).map((row) => row.id),
    );
    const createdSharedContentIds: string[] = [];
    const newlyCreatedSharedIds = new Set<string>();

    const ensureSharedContentForDraft = async (sharedDraftId: string): Promise<string> => {
      const sharedDraft = sharedDraftsById.get(sharedDraftId);
      if (!sharedDraft) {
        throw { status: 400, message: 'Selected shared material was not found in this scan job.' };
      }
      if (sharedDraft.importedSharedContentId) {
        const stillExists = await prisma.sharedContent.findUnique({
          where: { id: sharedDraft.importedSharedContentId },
          select: { id: true },
        });
        if (stillExists) return stillExists.id;
      }
      const bodyBase = String(sharedDraft.body ?? '').trim();
      const diagramUrl = String(sharedDraft.diagramUrl ?? '').trim();
      const body = diagramUrl && !/!\[[^\]]*\]\([^)]*\)/.test(bodyBase)
        ? `${bodyBase}${bodyBase ? '\n\n' : ''}![Shared diagram](${diagramUrl})`
        : bodyBase;
      const title = String(sharedDraft.title ?? '').trim().slice(0, 200) ||
        `Shared material (page ${(sharedDraft.pageIndex ?? 0) + 1})`;
      if (!body.trim() && !diagramUrl) {
        throw { status: 400, message: `Shared material “${title}” has no content. Add a passage/table or diagram before importing.` };
      }
      if (body.length > 2_000_000) {
        throw { status: 400, message: `Shared material “${title}” is too large (max 2 MB).` };
      }
      const status = ['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(String(sharedDraft.contentStatus))
        ? String(sharedDraft.contentStatus)
        : 'DRAFT';
      const row = await prisma.sharedContent.create({
        data: {
          subjectId: job.subjectId,
          title,
          caption: String(sharedDraft.caption ?? '').trim().slice(0, 500),
          body,
          status: status as any,
          createdById: job.createdById,
        },
      });
      const updatedShared = await prisma.questionScanSharedDraft.update({
        where: { id: sharedDraft.id },
        data: { importedSharedContentId: row.id, version: { increment: 1 } },
      });
      sharedDraftsById.set(sharedDraft.id, updatedShared);
      existingSharedIds.add(row.id);
      createdSharedContentIds.push(row.id);
      newlyCreatedSharedIds.add(row.id);
      publish(jobId, 'shared', sharedDraftView(updatedShared));
      return row.id;
    };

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

        let sharedContentId: string | null = null;
        if (data.sharedDraftId) {
          sharedContentId = await ensureSharedContentForDraft(String(data.sharedDraftId));
        } else if (data.sharedContentId) {
          const candidate = String(data.sharedContentId);
          if (!existingSharedIds.has(candidate)) {
            throw { status: 400, message: 'Selected shared material does not belong to this subject.' };
          }
          sharedContentId = candidate;
        }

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
          sharedContentId,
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

    // Roll back any newly created shared materials that ended up with no linked questions.
    for (const sharedId of newlyCreatedSharedIds) {
      const linked = await prisma.question.count({ where: { sharedContentId: sharedId } });
      if (linked > 0) continue;
      const sharedDraft = job.sharedDrafts.find((row) => row.importedSharedContentId === sharedId);
      await prisma.sharedContent.delete({ where: { id: sharedId } }).catch(() => {});
      existingSharedIds.delete(sharedId);
      const idx = createdSharedContentIds.indexOf(sharedId);
      if (idx >= 0) createdSharedContentIds.splice(idx, 1);
      if (sharedDraft) {
        const reset = await prisma.questionScanSharedDraft.update({
          where: { id: sharedDraft.id },
          data: { importedSharedContentId: null, version: { increment: 1 } },
        });
        publish(jobId, 'shared', sharedDraftView(reset));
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
    return {
      created,
      failed,
      createdCount: created.length,
      sharedContentIds: createdSharedContentIds,
      remaining: await prisma.questionScanDraft.count({ where: { jobId, stage: { not: 'IMPORTED' } } }),
    };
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
