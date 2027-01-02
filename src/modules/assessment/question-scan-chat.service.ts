import type { Response } from 'express';
import { prisma } from '../../lib/prisma';
import { callSchool } from './question-scan.service';
import { normalizeQuestionFormat } from '../../utils/question-format';

const FORMATS = ['MCQ_SINGLE', 'MCQ_MULTIPLE', 'FILL_BLANK', 'THEORY', 'PRACTICAL'] as const;
const DIFFICULTIES = ['Easy', 'Medium', 'Hard'] as const;
const isImageDataUrl = (value: unknown) =>
  typeof value === 'string' && /^data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/=]+$/i.test(value);

const cleanText = (value: unknown, max = 8000) =>
  String(value ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
const cleanLine = (value: unknown, max = 300) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const cleanStringArray = (value: unknown, maxItems = 8, maxLen = 2000): string[] => {
  if (!Array.isArray(value)) return [];
  return value.map((item) => cleanLine(item, maxLen)).filter(Boolean).slice(0, maxItems);
};

const extractBlankIds = (question: string): string[] => {
  const ids = new Set<string>();
  for (const match of question.matchAll(/\[\[blank:(\d+)\]\]/g)) ids.add(String(Number(match[1])));
  return Array.from(ids).sort((a, b) => Number(a) - Number(b));
};

const snapshotDraft = (data: any) => {
  const format = normalizeQuestionFormat(data?.questionFormat, data?.questionType);
  return {
    questionFormat: format,
    question: String(data?.question ?? '').trim(),
    options: Array.isArray(data?.options) ? data.options.map((option: any) => String(option ?? '').trim()) : [],
    answerIndex: typeof data?.answerIndex === 'number' && Number.isInteger(data.answerIndex) ? data.answerIndex : null,
    answerConfig:
      data?.answerConfig && typeof data.answerConfig === 'object' ? data.answerConfig : null,
    modelAnswer: String(data?.modelAnswer ?? ''),
    explanation: String(data?.explanation ?? ''),
    difficulty: DIFFICULTIES.includes(String(data?.difficulty) as any) ? String(data.difficulty) : 'Medium',
    topicSuggestions: Array.isArray(data?.topicSuggestions) ? data.topicSuggestions.map(String) : [],
    needsReview: Boolean(data?.needsReview),
    reviewNotes: Array.isArray(data?.reviewNotes) ? data.reviewNotes.map(String) : [],
  };
};

const cleanConfig = (value: any): any => {
  if (!value || typeof value !== 'object') return null;
  const out: any = {};
  if (Array.isArray(value.correctIndexes)) {
    const indexes = value.correctIndexes
      .map((entry: any) => Math.round(Number(entry)))
      .filter((entry: number) => Number.isInteger(entry) && entry >= 0 && entry < 8);
    out.correctIndexes = Array.from(new Set<number>(indexes)).sort((a, b) => a - b);
  }
  if (Array.isArray(value.blanks)) {
    out.blanks = value.blanks
      .map((blank: any, index: number) => {
        if (!blank || typeof blank !== 'object') return null;
        const accepted = cleanStringArray(
          Array.isArray(blank.accepted) ? blank.accepted : blank.acceptedAnswers ?? (blank.answer ? [blank.answer] : []),
          12,
          300,
        );
        if (!accepted.length) return null;
        return {
          id: String(blank.id ?? blank.blankId ?? index + 1).trim() || String(index + 1),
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

const validateDraftCandidate = (candidate: any, isWaec: boolean): string[] => {
  const errors: string[] = [];
  if (!candidate.question || candidate.question.trim().length < 2) errors.push('Question text is required.');
  if (!FORMATS.includes(candidate.questionFormat)) errors.push('Unsupported question format.');
  const isChoice = candidate.questionFormat === 'MCQ_SINGLE' || candidate.questionFormat === 'MCQ_MULTIPLE';
  if ((candidate.questionFormat === 'THEORY' || candidate.questionFormat === 'PRACTICAL') && !isWaec) {
    errors.push('Theory and Practical questions are only available for WAEC.');
  }
  if (isChoice) {
    const options = Array.isArray(candidate.options) ? candidate.options.map((option: any) => String(option ?? '').trim()) : [];
    if (options.length < 2 || options.length > 6) errors.push('Choice questions need between 2 and 6 options.');
    if (options.some((option: string) => !option)) errors.push('Options cannot be empty.');
    if (candidate.questionFormat === 'MCQ_SINGLE') {
      if (!Number.isInteger(candidate.answerIndex) || candidate.answerIndex < 0 || candidate.answerIndex >= options.length) {
        errors.push('Choose a valid correct option for the single-answer question.');
      }
      if (candidate.answerConfig) errors.push('Single-answer questions cannot carry a multiple/fill answer config.');
    } else {
      const indexes = Array.isArray(candidate.answerConfig?.correctIndexes)
        ? candidate.answerConfig.correctIndexes.filter(
            (entry: any) => Number.isInteger(entry) && entry >= 0 && entry < options.length,
          )
        : [];
      if (indexes.length < 2) errors.push('Multiple-answer questions need at least two correct options.');
      if (candidate.answerIndex !== null) errors.push('Multiple-answer questions should not have a single answerIndex.');
    }
  } else if (candidate.questionFormat === 'FILL_BLANK') {
    if (Array.isArray(candidate.options) && candidate.options.length > 0) errors.push('Fill-in-the-gap questions cannot have options.');
    if (candidate.answerIndex !== null) errors.push('Fill-in-the-gap questions should not have an answerIndex.');
    const blankIds = extractBlankIds(candidate.question);
    if (blankIds.length === 0) errors.push('Fill-in-the-gap questions need at least one [[blank:n]] token.');
    const blanks = Array.isArray(candidate.answerConfig?.blanks) ? candidate.answerConfig.blanks : [];
    for (const id of blankIds) {
      const blank = blanks.find((entry: any) => String(entry?.id) === String(id));
      if (!Array.isArray(blank?.accepted) || blank.accepted.filter((value: any) => String(value ?? '').trim()).length === 0) {
        errors.push(`Blank ${id} needs at least one accepted answer.`);
      }
    }
  } else {
    if (Array.isArray(candidate.options) && candidate.options.length > 0) errors.push('Theory/Practical questions cannot have options.');
    if (candidate.answerIndex !== null) errors.push('Theory/Practical questions should not have an answerIndex.');
    if (candidate.answerConfig) errors.push('Theory/Practical questions should not have an answerConfig.');
  }
  return errors;
};

const DIFF_FIELDS = [
  'question',
  'questionFormat',
  'options',
  'answerIndex',
  'answerConfig',
  'modelAnswer',
  'explanation',
  'difficulty',
  'topicSuggestions',
  'needsReview',
  'reviewNotes',
] as const;

const diffDraft = (before: Record<string, any>, after: Record<string, any>) =>
  DIFF_FIELDS.filter((field) => JSON.stringify(before[field] ?? null) !== JSON.stringify(after[field] ?? null)).map((field) => ({
    field,
    before: before[field] ?? null,
    after: after[field] ?? null,
  }));

const normalizeRepairPatch = (
  raw: any,
  before: Record<string, any>,
  verifyResult: any,
  isWaec: boolean,
): { patch: Record<string, any>; after: Record<string, any>; errors: string[] } => {
  const errors: string[] = [];
  const rawPatch = raw && typeof raw === 'object' ? raw : {};
  const candidate: any = { ...before };

  if ('question' in rawPatch) {
    const text = cleanText(rawPatch.question, 12_000);
    if (text.length >= 2) candidate.question = text;
  }
  if ('questionFormat' in rawPatch) {
    const format = String(rawPatch.questionFormat ?? '').trim().toUpperCase();
    if (FORMATS.includes(format as any)) candidate.questionFormat = format;
    else errors.push('Unsupported questionFormat in proposed fix.');
  }
  if ('options' in rawPatch) {
    candidate.options = cleanStringArray(rawPatch.options, 6, 1200);
  }
  if ('answerIndex' in rawPatch) {
    if (rawPatch.answerIndex === null || rawPatch.answerIndex === '') candidate.answerIndex = null;
    else {
      const idx = Math.round(Number(rawPatch.answerIndex));
      if (Number.isInteger(idx) && idx >= 0 && idx < 8) candidate.answerIndex = idx;
    }
  }
  if ('answerConfig' in rawPatch) {
    candidate.answerConfig = cleanConfig(rawPatch.answerConfig);
  }
  if ('modelAnswer' in rawPatch) candidate.modelAnswer = cleanText(rawPatch.modelAnswer, 12_000);
  if ('explanation' in rawPatch) candidate.explanation = cleanText(rawPatch.explanation, 12_000);
  if ('difficulty' in rawPatch) {
    const normalized = String(rawPatch.difficulty ?? '')
      .trim()
      .toLowerCase()
      .replace(/^\w/, (char) => char.toUpperCase());
    if (DIFFICULTIES.includes(normalized as any)) candidate.difficulty = normalized;
  }
  if ('topicSuggestions' in rawPatch) {
    candidate.topicSuggestions = cleanStringArray(rawPatch.topicSuggestions, 6, 120);
  }

  // Normalize dependent fields once the final format is known.
  if (candidate.questionFormat === 'MCQ_SINGLE') {
    candidate.options = Array.isArray(candidate.options) ? candidate.options.slice(0, 6) : [];
    candidate.answerConfig = null;
    candidate.modelAnswer = '';
  } else if (candidate.questionFormat === 'MCQ_MULTIPLE') {
    candidate.options = Array.isArray(candidate.options) ? candidate.options.slice(0, 6) : [];
    candidate.answerIndex = null;
    candidate.modelAnswer = '';
    candidate.answerConfig = candidate.answerConfig
      ? { correctIndexes: Array.isArray(candidate.answerConfig.correctIndexes) ? candidate.answerConfig.correctIndexes : [] }
      : { correctIndexes: [] };
  } else if (candidate.questionFormat === 'FILL_BLANK') {
    candidate.options = [];
    candidate.answerIndex = null;
    candidate.modelAnswer = '';
    candidate.answerConfig = candidate.answerConfig
      ? { blanks: Array.isArray(candidate.answerConfig.blanks) ? candidate.answerConfig.blanks : [] }
      : { blanks: [] };
  } else if (candidate.questionFormat === 'THEORY' || candidate.questionFormat === 'PRACTICAL') {
    candidate.options = [];
    candidate.answerIndex = null;
    candidate.answerConfig = null;
  }

  const validationErrors = validateDraftCandidate(candidate, isWaec);
  if (validationErrors.length) {
    return { patch: {}, after: before, errors: validationErrors };
  }

  const patch: Record<string, any> = {};
  for (const field of DIFF_FIELDS) {
    if (field === 'needsReview' || field === 'reviewNotes') continue;
    if (JSON.stringify(candidate[field] ?? null) !== JSON.stringify(before[field] ?? null)) {
      patch[field] = candidate[field] ?? null;
    }
  }
  if (Object.keys(patch).length > 0) {
    const verifierNeedsReview = Boolean(verifyResult?.needsReview);
    const verifierNotes = Array.isArray(verifyResult?.reviewNotes)
      ? verifyResult.reviewNotes.map((note: any) => cleanLine(note, 400)).filter(Boolean).slice(0, 12)
      : [];
    const appliedNote = `AI fix via chat: ${
      cleanLine(verifyResult?.summary, 240) || 'tagged question updated'
    }`;
    candidate.needsReview = verifierNeedsReview;
    candidate.reviewNotes = Array.from(new Set([...verifierNotes, appliedNote]));
    if (candidate.needsReview !== before.needsReview) patch.needsReview = candidate.needsReview;
    if (JSON.stringify(candidate.reviewNotes) !== JSON.stringify(before.reviewNotes)) {
      patch.reviewNotes = candidate.reviewNotes;
    }
  }
  const after = { ...before, ...patch };
  return { patch, after, errors: [] };
};

export const QuestionScanChatService = {
  async stream(jobId: string, input: any, res: Response, isAborted: () => boolean) {
    const send = (event: string, data: unknown) => {
      if (isAborted()) return;
      try {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      } catch {
        /* client disconnected */
      }
    };

    const message = cleanText(input?.message, 6000);
    if (!message) {
      send('error', { message: 'Type a message describing what to fix.' });
      send('done', { ok: false });
      res.end();
      return;
    }
    const draftIds: string[] = Array.from(
      new Set<string>(
        (Array.isArray(input?.draftIds) ? input.draftIds : [])
          .map((id: any) => String(id ?? '').trim())
          .filter(Boolean),
      ),
    ).slice(0, 5);

    try {
      const job = await prisma.questionScanJob.findUnique({
        where: { id: jobId },
        include: {
          pages: { orderBy: { pageIndex: 'asc' } },
          drafts: { orderBy: [{ pageIndex: 'asc' }, { position: 'asc' }] },
        },
      });
      if (!job) throw { status: 404, message: 'Scan job not found.' };
      const [examType, examYear, subject] = await Promise.all([
        prisma.examType.findUnique({ where: { id: job.examTypeId } }),
        prisma.examYear.findUnique({ where: { id: job.examYearId } }),
        prisma.subject.findUnique({ where: { id: job.subjectId } }),
      ]);
      if (!examType || !examYear || !subject) throw { status: 400, message: 'Scan scope no longer exists.' };
      const scope = {
        examTypeName: examType.name,
        examTypeSlug: examType.slug,
        examYear: examYear.label ?? examYear.year,
        subjectName: subject.name,
        questionTypesAllowed: examType.slug === 'waec' ? ['Objective', 'Theory', 'Practical'] : ['Objective'],
      };
      const isWaec = examType.slug === 'waec';
      const jobResult = job.result && typeof job.result === 'object' ? (job.result as any) : {};
      const answerKey = String(jobResult.answerKey ?? '');
      const history = (Array.isArray(input?.history) ? input.history : [])
        .slice(-8)
        .map((entry: any) => ({
          role: entry?.role === 'assistant' ? 'assistant' : 'user',
          content: cleanText(entry?.content, 2000),
        }))
        .filter((entry: any) => entry.content);

      if (draftIds.length === 0) {
        const ready = job.drafts.filter((draft) => draft.stage === 'READY' && !draft.importedQuestionId).length;
        const flagged = job.drafts.filter((draft) => {
          const data = draft.data && typeof draft.data === 'object' ? (draft.data as any) : {};
          return draft.stage === 'READY' && !draft.importedQuestionId && Boolean(data.needsReview);
        }).length;
        const content = `Tag a draft question with the “Tag for AI fix” button on its card, then tell me what to fix (for example “option C is correct, fix the answer and explanation”). There are ${ready} ready draft${ready === 1 ? '' : 's'}${flagged ? `, ${flagged} flagged for review` : ''}.`;
        send('message', { content });
        send('done', { ok: true, message: content, proposals: [], issues: [] });
        res.end();
        return;
      }

      const draftMap = new Map(job.drafts.map((draft) => [draft.id, draft]));
      const selectedDrafts: any[] = [];
      for (const id of draftIds) {
        const draft = draftMap.get(id);
        if (!draft) throw { status: 400, message: 'One of the tagged questions is not part of this scan.' };
        if (draft.stage === 'IMPORTED' || draft.importedQuestionId) {
          throw { status: 409, message: 'One of the tagged questions has already been added to the Question Bank and cannot be fixed.' };
        }
        if (draft.stage !== 'READY') {
          throw { status: 409, message: 'One of the tagged questions is still being solved. Wait until it is ready to review.' };
        }
        selectedDrafts.push(draft);
      }

      const resolveShared = async (data: any) => {
        const draftData = data && typeof data === 'object' ? data : {};
        if (draftData.sharedDraftId) {
          const sharedDraft = await prisma.questionScanSharedDraft.findFirst({
            where: { id: String(draftData.sharedDraftId), jobId },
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

      const pageByIndex = new Map(job.pages.map((page) => [page.pageIndex, page]));
      const proposals: any[] = [];
      const issues: string[] = [];
      const replyParts: string[] = [];

      for (let index = 0; index < selectedDrafts.length; index += 1) {
        if (isAborted()) return;
        const draft = selectedDrafts[index];
        const data = draft.data && typeof draft.data === 'object' ? (draft.data as any) : {};
        const questionNumber = String(data.questionNumber ?? draft.sourceQuestionNumber ?? index + 1);
        send('status', {
          label: `Checking Q${questionNumber}${selectedDrafts.length > 1 ? ` (${index + 1}/${selectedDrafts.length})` : ''} against the page`,
        });
        const page = pageByIndex.get(draft.pageIndex);
        const { sharedMaterial, sharedMaterialImage } = await resolveShared(data);
        const before = snapshotDraft(data);
        let result: any;
        try {
          result = await callSchool<any>('repair-question', {
            scope,
            instruction: message,
            history,
            draft: {
              ...before,
              questionNumber,
              questionBox: Array.isArray(data.questionBox) ? data.questionBox : null,
              sectionInstruction: String(data.sectionInstruction ?? ''),
            },
            pageImage: page?.dataUrl ?? null,
            sharedMaterial,
            sharedMaterialImage,
            answerKey: answerKey || undefined,
          });
        } catch (err: any) {
          const failure = `Q${questionNumber}: ${err?.message ?? 'Question AI request failed.'}`;
          issues.push(failure);
          replyParts.push(failure);
          continue;
        }
        const assistantMessage = cleanText(result?.message, 6000) || `Reviewed Q${questionNumber}.`;
        const summary = cleanLine(result?.summary, 300) || `Proposed fix for Q${questionNumber}`;
        const rationale = cleanText(result?.rationale, 1200);
        const confidenceValue = Number(result?.confidence);
        const confidence = Number.isFinite(confidenceValue) ? Math.max(0, Math.min(1, confidenceValue)) : 0.6;
        const rawPatch = result?.patch && typeof result.patch === 'object' ? result.patch : {};
        const normalized = normalizeRepairPatch(rawPatch, before, { ...result, summary }, isWaec);
        if (normalized.errors.length) {
          const failure = `Q${questionNumber}: proposed fix was rejected by validation (${normalized.errors.join(' ')})`;
          issues.push(failure);
          replyParts.push(`${assistantMessage}\n${failure}`);
          continue;
        }
        const changes = diffDraft(before, normalized.after);
        if (Object.keys(normalized.patch).length === 0 || changes.length === 0) {
          replyParts.push(
            selectedDrafts.length > 1 ? `Q${questionNumber}: ${assistantMessage}` : assistantMessage,
          );
          continue;
        }
        const warnings = Array.isArray(result?.warnings)
          ? result.warnings.map((warning: any) => cleanLine(warning, 300)).filter(Boolean).slice(0, 8)
          : [];
        issues.push(...warnings.map((warning: string) => `Q${questionNumber}: ${warning}`));
        const proposal = {
          id: `qfix_${Date.now().toString(36)}_${index}_${draft.id.slice(0, 8)}`,
          draftId: draft.id,
          draftVersion: draft.version,
          questionNumber,
          summary,
          rationale,
          confidence,
          patch: normalized.patch,
          before,
          after: normalized.after,
          changes,
          issues: warnings,
          needsReview: Boolean(normalized.after.needsReview),
        };
        proposals.push(proposal);
        replyParts.push(
          `${selectedDrafts.length > 1 ? `Q${questionNumber}: ` : ''}${assistantMessage}`,
        );
        send('proposal', proposal);
      }

      const content = replyParts.join('\n\n') || 'I reviewed the tagged question(s).';
      send('message', { content });
      send('done', {
        ok: true,
        message: content,
        proposals,
        issues: Array.from(new Set(issues)),
      });
      if (!isAborted()) res.end();
    } catch (err: any) {
      send('error', { message: cleanLine(err?.message ?? 'The question fix request failed.', 600) });
      send('done', { ok: false });
      if (!isAborted()) res.end();
    }
  },
};
