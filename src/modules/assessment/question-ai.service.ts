import type { Response } from 'express';
import { prisma } from '../../lib/prisma';
import { normalizeQuestionFormat } from '../../utils/question-format';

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

const FORMATS = ['MCQ_SINGLE', 'MCQ_MULTIPLE', 'FILL_BLANK', 'THEORY', 'PRACTICAL'] as const;
const DIFFICULTIES = ['EASY', 'MEDIUM', 'HARD'] as const;
const STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'] as const;

const clip = (value: unknown, max: number) => {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, max)}…` : text;
};

const normalizeFormat = (value: unknown): string => {
  const raw = String(value ?? '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  return (FORMATS as readonly string[]).includes(raw) ? raw : '';
};

const normalizeDifficulty = (value: unknown): string => {
  const raw = String(value ?? '').trim().toUpperCase();
  return (DIFFICULTIES as readonly string[]).includes(raw) ? raw : '';
};

const normalizeStatus = (value: unknown): string => {
  const raw = String(value ?? '').trim().toUpperCase();
  return (STATUSES as readonly string[]).includes(raw) ? raw : '';
};

const cleanStringArray = (value: unknown, maxItems = 8, maxLen = 2000): string[] => {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => String(item ?? '').trim().slice(0, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
};

const callSchoolAi = async (task: 'plan' | 'draft' | 'verify', body: Record<string, unknown>) => {
  const secret = SCHOOL_SECRET();
  if (!secret) {
    throw new Error('Question AI is not configured (ELEARN_LINK_SECRET is missing on api-elearn).');
  }
  let res: Awaited<ReturnType<typeof fetch>>;
  try {
    res = await fetch(`${SCHOOL_API_BASE}/ai/internal/elearn/questions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-elearn-secret': secret },
      body: JSON.stringify({ task, ...body }),
      signal: AbortSignal.timeout(240_000),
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
  const data = payload?.data ?? {};
  return {
    parsed: data?.data ?? null,
    text: String(data?.text ?? ''),
    usage: data?.usage ?? null,
  };
};

interface ScopeData {
  examType: { id: string; slug: string; name: string; usesExamSchools: boolean };
  examYear: { id: string; label: string; year: number | null; examSchoolName: string };
  subject: { id: string; slug: string; name: string };
  topics: Array<{ id: string; name: string; slug: string }>;
  sharedContents: Array<{ id: string; title: string }>;
  scopeWhere: Record<string, any>;
  filterWhere: Record<string, any>;
  filters: Record<string, any>;
  selectedIds: string[];
}

const resolveScope = async (input: any): Promise<ScopeData> => {
  const examTypeId = String(input?.examTypeId ?? '').trim();
  const examYearId = String(input?.examYearId ?? '').trim();
  const subjectId = String(input?.subjectId ?? '').trim();
  if (!examTypeId || !examYearId || !subjectId) {
    throw { status: 400, message: 'examTypeId, examYearId and subjectId are required.' };
  }
  const [examType, examYear, subject] = await Promise.all([
    prisma.examType.findUnique({ where: { id: examTypeId } }),
    prisma.examYear.findUnique({ where: { id: examYearId }, include: { examSchool: true } }),
    prisma.subject.findUnique({ where: { id: subjectId } }),
  ]);
  if (!examType) throw { status: 404, message: 'Exam type not found.' };
  if (!examYear) throw { status: 404, message: 'Exam year not found.' };
  if (examYear.examTypeId !== examType.id) {
    throw { status: 400, message: 'The selected exam year does not belong to this exam type.' };
  }
  if (!subject) throw { status: 404, message: 'Subject not found.' };

  const scopeWhere = {
    examTypeId: examType.id,
    examYearId: examYear.id,
    subjectId: subject.id,
  };

  const filters: Record<string, any> = {};
  const rawFilters = input?.filters && typeof input.filters === 'object' ? input.filters : {};
  const filterWhere: Record<string, any> = { ...scopeWhere };
  const format = normalizeFormat(rawFilters.questionFormat);
  if (format) {
    filters.questionFormat = format;
    filterWhere.questionFormat = format;
  }
  const difficulty = normalizeDifficulty(rawFilters.difficulty);
  if (difficulty) {
    filters.difficulty = difficulty;
    filterWhere.difficulty = difficulty;
  }
  const status = normalizeStatus(rawFilters.status);
  if (status) {
    filters.status = status;
    filterWhere.status = status;
  }
  const topicId = String(rawFilters.topicId ?? '').trim();
  if (topicId) {
    filters.topicId = topicId;
    filterWhere.topics = { some: { topicId } };
  }
  if (rawFilters.sharedContentId !== undefined && rawFilters.sharedContentId !== null && rawFilters.sharedContentId !== '') {
    const shared = String(rawFilters.sharedContentId);
    filters.sharedContentId = shared;
    filterWhere.sharedContentId = shared === 'none' ? null : shared;
  }
  const q = String(rawFilters.q ?? '').trim();
  if (q) {
    filters.q = clip(q, 200);
    filterWhere.OR = [
      { question: { contains: q, mode: 'insensitive' } },
      { explanation: { contains: q, mode: 'insensitive' } },
    ];
  }

  const selectedIds: string[] = Array.from(
    new Set<string>(
      (Array.isArray(input?.selectedIds) ? input.selectedIds : [])
        .map((id: any) => String(id ?? '').trim())
        .filter(Boolean),
    ),
  ).slice(0, 25);
  if (selectedIds.length) {
    const inScope = await prisma.question.count({
      where: { ...scopeWhere, id: { in: selectedIds } },
    });
    if (inScope !== selectedIds.length) {
      throw { status: 400, message: 'Selected questions must belong to the current exam type, exam year and subject.' };
    }
  }

  const [topics, sharedContents] = await Promise.all([
    prisma.topic.findMany({
      where: { subjectId: subject.id },
      select: { id: true, name: true, slug: true },
      orderBy: { name: 'asc' },
    }),
    prisma.sharedContent.findMany({
      where: { subjectId: subject.id },
      select: { id: true, title: true },
      orderBy: { createdAt: 'desc' },
      take: 100,
    }),
  ]);

  return {
    examType: {
      id: examType.id,
      slug: examType.slug,
      name: examType.name,
      usesExamSchools: Boolean((examType as any).usesExamSchools),
    },
    examYear: {
      id: examYear.id,
      label: examYear.label ?? (examYear.year != null ? String(examYear.year) : ''),
      year: examYear.year ?? null,
      examSchoolName: (examYear as any).examSchool?.name ?? '',
    },
    subject: { id: subject.id, slug: subject.slug, name: subject.name },
    topics,
    sharedContents,
    scopeWhere,
    filterWhere,
    filters,
    selectedIds,
  };
};

const scopeSummary = (scope: ScopeData) => ({
  examTypeId: scope.examType.id,
  examTypeSlug: scope.examType.slug,
  examTypeName: scope.examType.name,
  examSchoolName: scope.examYear.examSchoolName || undefined,
  examYearId: scope.examYear.id,
  examYearLabel: scope.examYear.label,
  subjectId: scope.subject.id,
  subjectSlug: scope.subject.slug,
  subjectName: scope.subject.name,
  allowsTheory: scope.examType.slug === 'waec',
  formatsAllowed: scope.examType.slug === 'waec' ? [...FORMATS] : ['MCQ_SINGLE', 'MCQ_MULTIPLE', 'FILL_BLANK'],
  availableTopics: scope.topics.slice(0, 80).map((topic) => ({ id: topic.id, name: topic.name })),
});

const condenseQuestion = (row: any) => {
  const format = normalizeQuestionFormat(row.questionFormat, row.questionType);
  const topics = Array.isArray(row.topics)
    ? row.topics.map((link: any) => link?.topic).filter(Boolean).map((topic: any) => ({ id: topic.id, name: topic.name }))
    : [];
  const shared = row.sharedContent
    ? { id: row.sharedContent.id, title: clip(row.sharedContent.title, 160) }
    : null;
  return {
    id: row.id,
    questionFormat: format,
    difficulty: row.difficulty,
    status: row.status,
    question: clip(row.question, 1800),
    options: Array.isArray(row.options) ? row.options.map((opt: any) => clip(opt, 300)) : [],
    answerIndex: row.answerIndex ?? null,
    answerConfig: row.answerConfig ?? null,
    modelAnswer: clip(row.modelAnswer, 1200),
    explanation: clip(row.explanation, 900),
    diagramUrl: row.diagramUrl ? clip(row.diagramUrl, 160) : null,
    order: row.order ?? 0,
    topics,
    sharedContent: shared,
    updatedAt: row.updatedAt,
  };
};

const questionInclude = {
  topics: { include: { topic: true } },
  sharedContent: true,
} as const;

const collectStats = async (scope: ScopeData) => {
  const [total, matching, byFormat, byDifficulty, byStatus] = await Promise.all([
    prisma.question.count({ where: scope.scopeWhere }),
    prisma.question.count({ where: scope.filterWhere }),
    prisma.question.groupBy({ by: ['questionFormat'], where: scope.scopeWhere, _count: { _all: true } }),
    prisma.question.groupBy({ by: ['difficulty'], where: scope.scopeWhere, _count: { _all: true } }),
    prisma.question.groupBy({ by: ['status'], where: scope.scopeWhere, _count: { _all: true } }),
  ]);
  const toMap = (rows: any[]) =>
    Object.fromEntries(rows.map((row: any) => [String(row.questionFormat ?? row.difficulty ?? row.status), row._count?._all ?? 0]));
  return {
    totalInScope: total,
    matchingFilters: matching,
    byFormat: toMap(byFormat),
    byDifficulty: toMap(byDifficulty),
    byStatus: toMap(byStatus),
  };
};

const loadCandidates = async (scope: ScopeData, extraLimit = 16) => {
  const selectedRows = scope.selectedIds.length
    ? await prisma.question.findMany({
        where: { ...scope.scopeWhere, id: { in: scope.selectedIds } },
        include: questionInclude,
        orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
      })
    : [];
  const selectedSet = new Set(selectedRows.map((row: any) => row.id));
  const extraRows = await prisma.question.findMany({
    where: {
      ...scope.filterWhere,
      ...(selectedSet.size ? { id: { notIn: Array.from(selectedSet) } } : {}),
    },
    include: questionInclude,
    orderBy: [{ updatedAt: 'desc' }],
    take: extraLimit,
  });
  return [...selectedRows, ...extraRows].map(condenseQuestion);
};

const executeTool = async (scope: ScopeData, request: any) => {
  const tool = String(request?.tool ?? '').trim();
  const params = request?.params && typeof request.params === 'object' ? request.params : {};
  if (tool === 'scope_stats') {
    const stats = await collectStats(scope);
    return { tool, params: {}, result: stats, summary: `${stats.totalInScope} questions in scope, ${stats.matchingFilters} match current filters` };
  }
  if (tool === 'list_topics') {
    const topics = scope.topics.slice(0, 80).map((topic) => ({ id: topic.id, name: topic.name, slug: topic.slug }));
    return { tool, params: {}, result: { topics }, summary: `${topics.length} topics available for this subject` };
  }
  if (tool === 'search_questions' || tool === 'list_questions') {
    const queryText = clip(params.query ?? params.q ?? '', 200);
    if (tool === 'search_questions' && !queryText) {
      return { tool, params: {}, result: { questions: [] }, summary: 'No search query supplied' };
    }
    const where: any = { ...scope.filterWhere };
    const limit = Math.min(Math.max(Number(params.limit) || 10, 1), 20);
    if (tool === 'search_questions') {
      where.OR = [
        { question: { contains: queryText, mode: 'insensitive' } },
        { explanation: { contains: queryText, mode: 'insensitive' } },
        { topics: { some: { topic: { name: { contains: queryText, mode: 'insensitive' } } } } },
      ];
    } else {
      const format = normalizeFormat(params.questionFormat ?? params.format);
      if (format) where.questionFormat = format;
      const difficulty = normalizeDifficulty(params.difficulty);
      if (difficulty) where.difficulty = difficulty;
      const status = normalizeStatus(params.status);
      if (status) where.status = status;
      if (params.topicId) where.topics = { some: { topicId: String(params.topicId) } };
      else if (params.topic) where.topics = { some: { topic: { name: { contains: String(params.topic), mode: 'insensitive' } } } };
    }
    const rows = await prisma.question.findMany({
      where,
      include: questionInclude,
      orderBy: [{ updatedAt: 'desc' }],
      take: limit,
    });
    const questions = rows.map(condenseQuestion);
    return {
      tool,
      params: tool === 'search_questions' ? { query: queryText, limit } : { ...where, limit },
      result: { questions, count: questions.length },
      summary:
        tool === 'search_questions'
          ? `Found ${questions.length} question${questions.length === 1 ? '' : 's'} matching “${queryText}” in scope`
          : `Listed ${questions.length} question${questions.length === 1 ? '' : 's'} from current scope`,
    };
  }
  return { tool: tool || 'unknown', params: {}, result: null, summary: `Ignored unsupported tool: ${clip(tool, 60)}` };
};

const PROPOSAL_FIELDS = [
  'question',
  'questionFormat',
  'options',
  'answerIndex',
  'answerConfig',
  'modelAnswer',
  'explanation',
  'difficulty',
  'status',
  'diagramUrl',
  'order',
  'topicIds',
  'sharedContentId',
] as const;

const snapshotQuestion = (row: any) => {
  const format = normalizeQuestionFormat(row.questionFormat, row.questionType);
  return {
    question: row.question ?? '',
    questionFormat: format,
    options: Array.isArray(row.options) ? row.options.map(String) : [],
    answerIndex: row.answerIndex ?? null,
    answerConfig: row.answerConfig ?? null,
    modelAnswer: row.modelAnswer ?? '',
    explanation: row.explanation ?? '',
    difficulty: row.difficulty ?? 'MEDIUM',
    status: row.status ?? 'PUBLISHED',
    diagramUrl: row.diagramUrl ?? null,
    order: row.order ?? 0,
    topicIds: Array.isArray(row.topics)
      ? row.topics.map((link: any) => link?.topicId ?? link?.topic?.id).filter(Boolean)
      : [],
    sharedContentId: row.sharedContentId ?? null,
  };
};

const cleanAnswerConfig = (value: unknown): any => {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object') return null;
  const raw = value as any;
  const out: any = {};
  if (Array.isArray(raw.correctIndexes)) {
    const indexes: number[] = raw.correctIndexes
      .map((n: any) => Math.round(Number(n)))
      .filter((n: number) => Number.isInteger(n) && n >= 0 && n < 6);
    out.correctIndexes = Array.from(new Set<number>(indexes)).sort((a, b) => a - b);
  }
  if (Array.isArray(raw.blanks)) {
    out.blanks = raw.blanks
      .map((blank: any, index: number) => {
        if (!blank || typeof blank !== 'object') return null;
        const accepted = cleanStringArray(
          Array.isArray(blank.accepted) ? blank.accepted : blank.acceptedAnswers ?? (blank.answer ? [blank.answer] : []),
          12,
          300,
        );
        if (!accepted.length) return null;
        const id = String(blank.id ?? blank.blankId ?? index + 1).trim() || String(index + 1);
        return {
          id,
          accepted,
          ignoreCase: blank.ignoreCase === undefined ? true : Boolean(blank.ignoreCase),
          numeric: Boolean(blank.numeric),
          tolerance: Math.max(0, Number(blank.tolerance) || 0),
        };
      })
      .filter(Boolean);
  }
  return Object.keys(out).length ? out : null;
};

const sanitizePatch = (
  rawPatch: any,
  scope: ScopeData,
  topicIdsSet: Set<string>,
  sharedIdsSet: Set<string>,
  issues: string[],
) => {
  const patch: Record<string, any> = {};
  if (!rawPatch || typeof rawPatch !== 'object') return patch;
  for (const field of PROPOSAL_FIELDS) {
    if (!(field in rawPatch) || rawPatch[field] === undefined) continue;
    const value = rawPatch[field];
    switch (field) {
      case 'question': {
        const text = String(value ?? '').trim();
        if (text.length >= 2) patch.question = clip(text, 12_000);
        else issues.push('Ignored an empty question text.');
        break;
      }
      case 'questionFormat': {
        const format = normalizeFormat(value);
        if (format) patch.questionFormat = format;
        break;
      }
      case 'options': {
        if (Array.isArray(value)) patch.options = cleanStringArray(value, 6, 1200);
        break;
      }
      case 'answerIndex': {
        if (value === null) patch.answerIndex = null;
        else {
          const n = Math.round(Number(value));
          if (Number.isInteger(n) && n >= 0 && n < 6) patch.answerIndex = n;
        }
        break;
      }
      case 'answerConfig': {
        patch.answerConfig = cleanAnswerConfig(value);
        break;
      }
      case 'modelAnswer':
      case 'explanation': {
        patch[field] = clip(String(value ?? '').trim(), 12_000);
        break;
      }
      case 'difficulty': {
        const difficulty = normalizeDifficulty(value);
        if (difficulty) patch.difficulty = difficulty;
        break;
      }
      case 'status': {
        const status = normalizeStatus(value);
        if (status) patch.status = status;
        break;
      }
      case 'diagramUrl': {
        if (value === null || value === '') patch.diagramUrl = null;
        else if (/^(https?:\/\/|data:image\/|\/)/i.test(String(value).trim())) {
          patch.diagramUrl = String(value).trim();
        } else {
          issues.push('Ignored an invalid diagram URL.');
        }
        break;
      }
      case 'order': {
        const n = Math.round(Number(value));
        if (Number.isInteger(n) && n >= 0 && n <= 9999) patch.order = n;
        break;
      }
      case 'topicIds': {
        if (Array.isArray(value)) {
          const valid = Array.from(new Set(value.map(String))).filter((id) => topicIdsSet.has(id));
          if (valid.length !== value.length) issues.push('Some topic ids were not found on this subject and were ignored.');
          patch.topicIds = valid;
        }
        break;
      }
      case 'sharedContentId': {
        if (value === null || value === '') patch.sharedContentId = null;
        else {
          const id = String(value);
          if (sharedIdsSet.has(id)) patch.sharedContentId = id;
          else issues.push('Ignored a shared-material id that does not belong to this subject.');
        }
        break;
      }
    }
  }
  return patch;
};

const diffFields = (before: Record<string, any> | null, after: Record<string, any>, fields: string[]) => {
  const changes: Array<{ field: string; before: any; after: any }> = [];
  for (const field of fields) {
    const beforeValue = before ? before[field] ?? null : null;
    const afterValue = after ? after[field] ?? null : null;
    if (before === null || JSON.stringify(beforeValue) !== JSON.stringify(afterValue)) {
      changes.push({ field, before: beforeValue, after: afterValue });
    }
  }
  return changes;
};

const UPDATE_DIFF_FIELDS = [
  'question',
  'questionFormat',
  'options',
  'answerIndex',
  'answerConfig',
  'modelAnswer',
  'explanation',
  'difficulty',
  'status',
  'diagramUrl',
  'order',
  'topicIds',
  'sharedContentId',
];

const CREATE_DIFF_FIELDS = [
  'questionFormat',
  'question',
  'options',
  'answerIndex',
  'answerConfig',
  'modelAnswer',
  'explanation',
  'difficulty',
  'status',
  'topicIds',
  'sharedContentId',
];

export const QuestionAiService = {
  async stream(input: any, res: Response, isAborted: () => boolean) {
    const send = (event: string, data: unknown) => {
      if (isAborted()) return;
      try {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      } catch {
        /* client went away */
      }
    };

    const message = String(input?.message ?? '').trim();
    if (!message) {
      send('error', { message: 'Write what you want the AI to help with.' });
      send('done', { ok: false });
      res.end();
      return;
    }
    if (message.length > 6000) {
      send('error', { message: 'Keep your request under 6,000 characters.' });
      send('done', { ok: false });
      res.end();
      return;
    }

    let scope: ScopeData;
    try {
      scope = await resolveScope(input);
    } catch (err: any) {
      send('error', { message: err?.message ?? 'Invalid question scope.' });
      send('done', { ok: false });
      res.end();
      return;
    }

    const history = (Array.isArray(input?.history) ? input.history : [])
      .slice(-8)
      .map((entry: any) => ({
        role: entry?.role === 'assistant' ? 'assistant' : 'user',
        content: clip(entry?.content, 2500),
      }))
      .filter((entry: any) => entry.content);

    const summary = scopeSummary(scope);
    const topicIdsSet = new Set(scope.topics.map((topic) => topic.id));
    const sharedIdsSet = new Set(scope.sharedContents.map((item) => item.id));

    try {
      send('status', { stage: 'plan', label: 'Planner agent is reading the request and scope' });
      const stats = await collectStats(scope);
      const candidates = await loadCandidates(scope);
      const planCall = await callSchoolAi('plan', {
        instruction: message,
        scope: summary,
        context: {
          filters: scope.filters,
          selectedIds: scope.selectedIds,
          stats,
          candidateSummaries: candidates.slice(0, 20).map((q: any) => ({
            id: q.id,
            questionFormat: q.questionFormat,
            difficulty: q.difficulty,
            status: q.status,
            question: clip(q.question, 260),
            topics: q.topics,
          })),
          history,
        },
      });
      const plan = planCall.parsed && typeof planCall.parsed === 'object' ? planCall.parsed : {};
      const planSteps = Array.isArray(plan.steps) ? plan.steps.map((step: any) => clip(step, 300)).filter(Boolean).slice(0, 8) : [];
      const toolRequests = (Array.isArray(plan.toolRequests) ? plan.toolRequests : []).slice(0, 5);
      send('plan', {
        goal: clip(plan.goal, 500) || 'Help with the question bank request',
        approach: clip(plan.approach, 900),
        needsWrite: Boolean(plan.needsWrite),
        steps: planSteps,
        toolsRequested: toolRequests.map((req: any) => clip(req?.tool, 60)).filter(Boolean),
      });

      const toolResults: Array<{ tool: string; params: any; result: any; summary: string }> = [];
      for (const request of toolRequests) {
        if (isAborted()) return;
        send('status', { stage: 'tools', label: `Reading scoped data: ${clip(request?.tool, 60) || 'tool'}` });
        const outcome = await executeTool(scope, request);
        toolResults.push(outcome);
        send('tool', { tool: outcome.tool, summary: outcome.summary });
      }

      send('status', { stage: 'draft', label: 'Drafter agent is preparing proposals' });
      const draftCall = await callSchoolAi('draft', {
        instruction: message,
        scope: summary,
        context: {
          plan: {
            goal: plan.goal,
            approach: plan.approach,
            needsWrite: plan.needsWrite,
            steps: plan.steps,
          },
          toolResults: toolResults.map((item) => ({
            tool: item.tool,
            params: item.params,
            result: item.result,
            summary: item.summary,
          })),
          candidates,
          history,
        },
      });
      const draft = draftCall.parsed && typeof draftCall.parsed === 'object' ? draftCall.parsed : {};
      let assistantMessage = clip(draft.message, 6000) || 'I reviewed the current scope.';
      let rawProposals = Array.isArray(draft.proposals) ? draft.proposals.slice(0, 8) : [];

      // Build originals for verifier + post-processing updates.
      const updateIds: string[] = Array.from(
        new Set<string>(
          rawProposals
            .filter((p: any) => p && String(p.kind).toLowerCase() === 'update')
            .map((p: any) => String(p.questionId ?? '').trim())
            .filter(Boolean),
        ),
      );
      const originals: Record<string, any> = {};
      if (updateIds.length) {
        const rows = await prisma.question.findMany({
          where: { ...scope.scopeWhere, id: { in: updateIds } },
          include: questionInclude,
        });
        for (const row of rows) originals[row.id] = condenseQuestion(row);
      }

      const verifierIssues: string[] = [];
      let verifierProposals: any[] | null = null;
      if (rawProposals.length > 0) {
        send('status', { stage: 'verify', label: 'Verifier agent is checking proposals' });
        try {
          const verifyCall = await callSchoolAi('verify', {
            instruction: message,
            scope: summary,
            context: {
              proposals: rawProposals.map((p: any) => ({
                kind: p?.kind,
                questionId: p?.questionId,
                summary: p?.summary,
                rationale: p?.rationale,
                confidence: p?.confidence,
                patch: p?.patch,
                draft: p?.draft,
              })),
              originals,
            },
          });
          const verified = verifyCall.parsed && typeof verifyCall.parsed === 'object' ? verifyCall.parsed : {};
          if (Array.isArray(verified.issues)) {
            verifierIssues.push(...verified.issues.map((issue: any) => clip(issue, 400)).filter(Boolean).slice(0, 12));
          }
          if (Array.isArray(verified.proposals)) verifierProposals = verified.proposals;
          send('verify', {
            approved: verified.approved !== false,
            issues: verifierIssues,
          });
        } catch (err: any) {
          verifierIssues.push(`Verifier could not run: ${clip(err?.message, 300)}`);
          send('verify', { approved: false, issues: verifierIssues });
        }
      }

      rawProposals = verifierProposals ?? rawProposals;
      const sourceQuestions = new Map<string, any>();
      const referencedIds = rawProposals
        .filter((p: any) => p && String(p.kind).toLowerCase() === 'update')
        .map((p: any) => String(p.questionId ?? '').trim())
        .filter(Boolean);
      if (referencedIds.length) {
        const rows = await prisma.question.findMany({
          where: { ...scope.scopeWhere, id: { in: Array.from(new Set(referencedIds)) } },
          include: questionInclude,
        });
        for (const row of rows) sourceQuestions.set(row.id, snapshotQuestion(row));
      }

      const finalProposals: any[] = [];
      for (let index = 0; index < rawProposals.length; index += 1) {
        const raw = rawProposals[index];
        if (!raw || typeof raw !== 'object') continue;
        const kind = String((raw as any).kind ?? '').trim().toLowerCase();
        const issues: string[] = [];
        const confidenceRaw = Number((raw as any).confidence);
        const confidence = Number.isFinite(confidenceRaw) ? Math.max(0, Math.min(1, confidenceRaw)) : 0.6;

        if (kind === 'update') {
          const questionId = String((raw as any).questionId ?? '').trim();
          const before = sourceQuestions.get(questionId);
          if (!questionId || !before) {
            verifierIssues.push(`Dropped an update proposal for a question outside the current scope (${clip(questionId, 80) || 'missing id'}).`);
            continue;
          }
          const patch = sanitizePatch((raw as any).patch, scope, topicIdsSet, sharedIdsSet, issues);
          if (Object.keys(patch).length === 0) {
            verifierIssues.push(`Dropped an empty update proposal for question ${questionId}.`);
            continue;
          }
          const after = { ...before, ...patch };
          const changes = diffFields(before, after, UPDATE_DIFF_FIELDS);
          if (changes.length === 0) continue;
          finalProposals.push({
            id: `qai_${Date.now().toString(36)}_${index}`,
            kind: 'update',
            questionId,
            summary: clip((raw as any).summary, 240) || `Update question ${questionId}`,
            rationale: clip((raw as any).rationale, 900),
            confidence,
            patch,
            before,
            after,
            changes,
            issues,
          });
        } else if (kind === 'create') {
          const rawDraft = (raw as any).draft && typeof (raw as any).draft === 'object' ? (raw as any).draft : null;
          if (!rawDraft) {
            verifierIssues.push('Dropped a create proposal without draft content.');
            continue;
          }
          const questionFormat = normalizeFormat(rawDraft.questionFormat) || 'MCQ_SINGLE';
          if ((questionFormat === 'THEORY' || questionFormat === 'PRACTICAL') && scope.examType.slug !== 'waec') {
            verifierIssues.push('Dropped a Theory/Practical draft because those formats are only available for WAEC.');
            continue;
          }
          const questionText = String(rawDraft.question ?? '').trim();
          if (questionText.length < 2) {
            verifierIssues.push('Dropped a draft with no question text.');
            continue;
          }
          if (rawDraft.status && String(rawDraft.status).toUpperCase() !== 'DRAFT') {
            issues.push('New questions are always created as drafts until you review and publish them.');
          }
          const draftTopicIdsRaw = Array.isArray(rawDraft.topicIds) ? rawDraft.topicIds.map(String) : [];
          const resolvedTopicIds = Array.from(new Set(draftTopicIdsRaw.filter((id: string) => topicIdsSet.has(id))));
          if (draftTopicIdsRaw.length && resolvedTopicIds.length !== draftTopicIdsRaw.length) {
            issues.push('Some topic ids were not found on this subject and were ignored.');
          }
          let sharedContentId: string | null = null;
          if (rawDraft.sharedContentId) {
            const candidateShared = String(rawDraft.sharedContentId);
            if (sharedIdsSet.has(candidateShared)) sharedContentId = candidateShared;
            else issues.push('Ignored a shared-material id that does not belong to this subject.');
          }
          const draft = {
            questionFormat,
            question: clip(questionText, 12_000),
            options: questionFormat === 'MCQ_SINGLE' || questionFormat === 'MCQ_MULTIPLE' ? cleanStringArray(rawDraft.options, 6, 1200) : [],
            answerIndex:
              questionFormat === 'MCQ_SINGLE'
                ? Number.isInteger(Number(rawDraft.answerIndex))
                  ? Math.max(0, Math.min(5, Math.round(Number(rawDraft.answerIndex))))
                  : null
                : null,
            answerConfig:
              questionFormat === 'MCQ_MULTIPLE' || questionFormat === 'FILL_BLANK' ? cleanAnswerConfig(rawDraft.answerConfig) : null,
            modelAnswer:
              questionFormat === 'THEORY' || questionFormat === 'PRACTICAL' ? clip(String(rawDraft.modelAnswer ?? '').trim(), 12_000) : '',
            explanation: clip(String(rawDraft.explanation ?? '').trim(), 12_000),
            difficulty: normalizeDifficulty(rawDraft.difficulty) || 'MEDIUM',
            status: 'DRAFT',
            diagramUrl:
              rawDraft.diagramUrl && /^(https?:\/\/|data:image\/|\/)/i.test(String(rawDraft.diagramUrl).trim())
                ? String(rawDraft.diagramUrl).trim()
                : null,
            order: Number.isFinite(Number(rawDraft.order)) ? Math.max(0, Math.min(9999, Math.round(Number(rawDraft.order)))) : 0,
            topicIds: resolvedTopicIds,
            sharedContentId,
          };
          const changes = diffFields(null, draft, CREATE_DIFF_FIELDS);
          finalProposals.push({
            id: `qai_${Date.now().toString(36)}_${index}`,
            kind: 'create',
            questionId: null,
            summary: clip((raw as any).summary, 240) || 'Create a new draft question',
            rationale: clip((raw as any).rationale, 900),
            confidence,
            draft,
            before: null,
            after: draft,
            changes,
            issues,
          });
        }
      }

      const allIssues = Array.from(new Set([...verifierIssues, ...finalProposals.flatMap((p) => p.issues ?? [])]))
        .map((issue) => clip(issue, 400))
        .filter(Boolean)
        .slice(0, 16);

      if (!assistantMessage) assistantMessage = finalProposals.length ? 'I drafted proposals for your review.' : 'No changes proposed.';

      send('message', { content: assistantMessage });
      for (const proposal of finalProposals) {
        if (isAborted()) return;
        send('proposal', proposal);
      }
      send('done', {
        ok: true,
        message: assistantMessage,
        proposals: finalProposals,
        issues: allIssues,
        meta: {
          stage: 'complete',
          model: 'multi-agent',
          candidateCount: candidates.length,
          toolsUsed: toolResults.map((item) => item.tool),
        },
      });
      if (!isAborted()) res.end();
    } catch (err: any) {
      send('error', { message: clip(err?.message ?? 'The question AI request failed.', 600) });
      send('done', { ok: false });
      if (!isAborted()) res.end();
    }
  },
};
