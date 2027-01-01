export const QUESTION_FORMATS = ['MCQ_SINGLE', 'MCQ_MULTIPLE', 'FILL_BLANK', 'THEORY', 'PRACTICAL'] as const;
export type QuestionFormatValue = (typeof QUESTION_FORMATS)[number];

export interface BlankAnswerConfig {
  id: string;
  accepted: string[];
  ignoreCase: boolean;
  numeric: boolean;
  tolerance: number;
}

export interface FillBlankConfig {
  blanks: BlankAnswerConfig[];
}

export interface MultiSelectConfig {
  correctIndexes: number[];
}

export const normalizeQuestionFormat = (
  value: unknown,
  questionType?: unknown,
): QuestionFormatValue => {
  const raw = String(value ?? '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (raw === 'MCQ' || raw === 'MULTIPLE_CHOICE' || raw === 'OBJECTIVE' || raw === 'MCQ_SINGLE') return 'MCQ_SINGLE';
  if (raw === 'MULTIPLE_ANSWERS' || raw === 'MULTI_SELECT' || raw === 'MCQ_MULTIPLE' || raw === 'MULTIPLE_SELECT') {
    return 'MCQ_MULTIPLE';
  }
  if (raw === 'FILL_BLANK' || raw === 'FILL_IN_THE_GAP' || raw === 'FILL_IN_THE_BLANKS' || raw === 'FILL_GAP' || raw === 'CLOZE') {
    return 'FILL_BLANK';
  }
  if (raw === 'THEORY' || raw === 'ESSAY') return 'THEORY';
  if (raw === 'PRACTICAL') return 'PRACTICAL';
  if (questionType !== undefined) {
    const broad = String(questionType ?? '').trim().toUpperCase();
    if (broad === 'THEORY') return 'THEORY';
    if (broad === 'PRACTICAL') return 'PRACTICAL';
  }
  return 'MCQ_SINGLE';
};

export const broadTypeForFormat = (format: unknown): 'OBJECTIVE' | 'THEORY' | 'PRACTICAL' => {
  const normal = normalizeQuestionFormat(format);
  if (normal === 'THEORY') return 'THEORY';
  if (normal === 'PRACTICAL') return 'PRACTICAL';
  return 'OBJECTIVE';
};

export const isObjectiveFormat = (format: unknown) =>
  !['THEORY', 'PRACTICAL'].includes(normalizeQuestionFormat(format));

export const isAutoGraded = (question: any) => {
  const format = normalizeQuestionFormat(question?.questionFormat, question?.questionType);
  return format !== 'THEORY' && format !== 'PRACTICAL';
};

export const displayQuestionType = (value: unknown): 'Objective' | 'Theory' | 'Practical' => {
  const raw = String(value ?? '').toUpperCase();
  if (raw === 'THEORY') return 'Theory';
  if (raw === 'PRACTICAL') return 'Practical';
  return 'Objective';
};

export const displayQuestionFormat = (value: unknown): string => {
  const format = normalizeQuestionFormat(value);
  switch (format) {
    case 'MCQ_MULTIPLE':
      return 'Multiple answers';
    case 'FILL_BLANK':
      return 'Fill in the gaps';
    case 'THEORY':
      return 'Theory';
    case 'PRACTICAL':
      return 'Practical';
    default:
      return 'Multiple choice';
  }
};

export const extractBlankIds = (markdown: unknown): string[] => {
  const text = String(markdown ?? '');
  const ids = new Set<string>();
  for (const match of text.matchAll(/\[\[blank:(\d+)\]\]/g)) {
    ids.add(String(Number(match[1])));
  }
  return Array.from(ids).sort((a, b) => Number(a) - Number(b));
};

export const normalizeBlankAccepted = (value: unknown): string[] => {
  let list: unknown[] = [];
  if (Array.isArray(value)) list = value;
  else if (typeof value === 'string') list = value.split(/\s*\|\s*|\r?\n/);
  else if (value !== undefined && value !== null) list = [value];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const text = String(item ?? '').trim().slice(0, 500);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
};

/**
 * Validate and normalise the format-specific answer config.
 * Throws {status:400,message} when the config does not match the question.
 */
export const prepareAnswerConfig = (opts: {
  format: unknown;
  question: unknown;
  options?: unknown[];
  rawConfig?: any;
}): Record<string, any> | null => {
  const format = normalizeQuestionFormat(opts.format);
  const raw = opts.rawConfig && typeof opts.rawConfig === 'object' ? opts.rawConfig : {};
  if (format === 'MCQ_MULTIPLE') {
    const optionCount = Array.isArray(opts.options) ? opts.options.length : 0;
    const rawList = Array.isArray(raw.correctIndexes)
      ? raw.correctIndexes
      : Array.isArray(raw.answers)
        ? raw.answers
        : Array.isArray(raw.answerIndexes)
          ? raw.answerIndexes
          : [];
    const indexes = Array.from(
      new Set(
        rawList
          .map((value: any) => Number(value))
          .filter((n: number) => Number.isInteger(n) && n >= 0 && n < optionCount),
      ),
    ).sort((a, b) => Number(a) - Number(b)) as number[];
    if (indexes.length < 2) {
      throw { status: 400, message: 'Select at least two correct options for a multiple-answer question.' };
    }
    return { correctIndexes: indexes };
  }
  if (format === 'FILL_BLANK') {
    const blankIds = extractBlankIds(opts.question);
    if (blankIds.length === 0) {
      throw {
        status: 400,
        message: 'Add at least one blank to the question using the Insert blank button before saving a fill-in-the-gaps question.',
      };
    }
    const rawBlanks = Array.isArray(raw.blanks) ? raw.blanks : [];
    const byId = new Map<string, any>();
    rawBlanks.forEach((item: any, index: number) => {
      if (!item || typeof item !== 'object') return;
      const id = String(item.id ?? item.blankId ?? index + 1).trim();
      if (id) byId.set(id, item);
    });
    const blanks: BlankAnswerConfig[] = blankIds.map((id, index) => {
      const item = byId.get(id) ?? rawBlanks[index] ?? {};
      const accepted = normalizeBlankAccepted(item.accepted ?? item.acceptedAnswers ?? item.answers ?? item.answer);
      if (accepted.length === 0) {
        throw { status: 400, message: `Add at least one accepted answer for blank ${id}.` };
      }
      return {
        id,
        accepted,
        ignoreCase: item.ignoreCase === undefined ? true : Boolean(item.ignoreCase),
        numeric: Boolean(item.numeric),
        tolerance: Math.max(0, Number(item.tolerance) || 0),
      };
    });
    return { blanks };
  }
  return null;
};

export const stripAnswerConfigForStudent = (format: unknown, config: unknown) => {
  const normal = normalizeQuestionFormat(format);
  if (normal === 'FILL_BLANK') {
    const raw = config && typeof config === 'object' ? (config as any) : {};
    const blanks = Array.isArray(raw.blanks) ? raw.blanks : [];
    return { blanks: blanks.map((blank: any, index: number) => ({ id: String(blank?.id ?? index + 1) })) };
  }
  return null;
};

const normalizeTextAnswer = (value: unknown, ignoreCase: boolean) => {
  let text = String(value ?? '').trim().replace(/\s+/g, ' ');
  if (ignoreCase) text = text.toLowerCase();
  return text;
};

const matchesAccepted = (rawValue: unknown, blank: BlankAnswerConfig) => {
  const text = String(rawValue ?? '').trim();
  if (!text) return false;
  if (blank.numeric) {
    const num = Number(text.replace(/,/g, ''));
    if (!Number.isFinite(num)) return false;
    for (const accepted of blank.accepted) {
      const target = Number(String(accepted).replace(/,/g, ''));
      if (!Number.isFinite(target)) continue;
      if (Math.abs(num - target) <= (blank.tolerance || 0) + 1e-9) return true;
    }
    return false;
  }
  const normalized = normalizeTextAnswer(text, blank.ignoreCase !== false);
  return blank.accepted.some((accepted) => normalizeTextAnswer(accepted, blank.ignoreCase !== false) === normalized);
};

/**
 * Grade a single question response on the server. Supports legacy objective
 * questions as well as MCQ_MULTIPLE and FILL_BLANK.
 */
export const gradeQuestionAnswer = (
  question: any,
  rawValue: unknown,
): { answered: boolean; correct: boolean; normalized: any } => {
  const format = normalizeQuestionFormat(question?.questionFormat, question?.questionType);
  if (format === 'THEORY' || format === 'PRACTICAL') {
    const text = String(rawValue ?? '').trim();
    return { answered: Boolean(text), correct: false, normalized: text || null };
  }
  if (format === 'FILL_BLANK') {
    const config = question?.answerConfig && typeof question.answerConfig === 'object' ? question.answerConfig : {};
    const blanks: BlankAnswerConfig[] = Array.isArray(config.blanks) ? config.blanks : [];
    const rawAnswers =
      rawValue && typeof rawValue === 'object' && !Array.isArray(rawValue) ? (rawValue as Record<string, unknown>) : {};
    const normalized: Record<string, string> = {};
    let anyAnswered = false;
    let allCorrect = blanks.length > 0;
    for (const blank of blanks) {
      const value = String(rawAnswers[blank.id] ?? rawAnswers[Number(blank.id) as any] ?? '').trim().slice(0, 500);
      if (value) anyAnswered = true;
      normalized[blank.id] = value;
      if (!matchesAccepted(value, blank)) allCorrect = false;
    }
    return { answered: anyAnswered, correct: anyAnswered && allCorrect, normalized: anyAnswered ? normalized : null };
  }
  if (format === 'MCQ_MULTIPLE') {
    const config = question?.answerConfig && typeof question.answerConfig === 'object' ? question.answerConfig : {};
    const correctIndexes: number[] = Array.isArray(config.correctIndexes) ? config.correctIndexes.map(Number) : [];
    const optionCount = Array.isArray(question?.options) ? question.options.length : 0;
    const rawList = Array.isArray(rawValue) ? rawValue : [];
    const normalized = Array.from(
      new Set(
        rawList
          .map((value: any) => Number(value))
          .filter((n: number) => Number.isInteger(n) && n >= 0 && n < optionCount),
      ),
    ).sort((a, b) => a - b) as number[];
    const answered = normalized.length > 0;
    const correctSet = new Set(correctIndexes);
    const correct =
      answered && normalized.length === correctSet.size && normalized.every((index) => correctSet.has(index));
    return { answered, correct, normalized: answered ? normalized : null };
  }
  // MCQ_SINGLE (legacy objective defaults to this)
  const optionCount = Array.isArray(question?.options) ? question.options.length : 0;
  const value = Number(rawValue);
  const valid = rawValue !== null && rawValue !== undefined && Number.isInteger(value) && value >= 0 && value < optionCount;
  return {
    answered: valid,
    correct: valid && value === Number(question?.answerIndex),
    normalized: valid ? value : null,
  };
};

export const stripMarkdownForSearch = (value: unknown) =>
  String(value ?? '')
    .replace(/\[\[blank:(\d+)\]\]/g, ' ____ ')
    .replace(/\$\$?([\s\S]*?)\$\$?/g, ' $1 ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~|-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
