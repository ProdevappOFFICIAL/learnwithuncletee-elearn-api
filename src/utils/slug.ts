import { prisma } from '../lib/prisma';

const MAX_SLUG_LENGTH = 80;

/** URL-safe hyphenated slug from any title. */
export const slugify = (value: unknown): string => {
  const raw = String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!raw) return '';
  if (raw.length <= MAX_SLUG_LENGTH) return raw;
  const cut = raw.slice(0, MAX_SLUG_LENGTH);
  const lastHyphen = cut.lastIndexOf('-');
  return (lastHyphen > 24 ? cut.slice(0, lastHyphen) : cut).replace(/-+$/g, '');
};

export const isValidSlug = (value: string) =>
  /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) && value.length >= 2 && value.length <= 100;

type SlugModel = 'subject' | 'lesson' | 'videoLesson' | 'article' | 'qaThread' | 'examType';

const delegate = (model: SlugModel): any => {
  switch (model) {
    case 'subject':
      return prisma.subject;
    case 'examType':
      return prisma.examType;
    case 'lesson':
      return prisma.lesson;
    case 'videoLesson':
      return prisma.videoLesson;
    case 'article':
      return prisma.article;
    case 'qaThread':
      return prisma.qaThread;
  }
};

/**
 * Reserve a unique slug for a model. A caller-supplied slug is normalized;
 * collisions get -2, -3 … appended.
 */
export const uniqueSlug = async (
  model: SlugModel,
  source: unknown,
  excludeId?: string | null,
): Promise<string> => {
  const base = slugify(source) || `${model.toLowerCase()}-${Date.now().toString(36)}`;
  const rows: Array<{ id: string; slug: string }> = await delegate(model).findMany({
    where: { slug: { startsWith: base } },
    select: { id: true, slug: true },
  });
  const taken = new Set(
    rows.filter((row) => !excludeId || row.id !== excludeId).map((row) => String(row.slug)),
  );
  if (!taken.has(base)) return base;
  for (let n = 2; n < 2000; n += 1) {
    const suffix = `-${n}`;
    const candidate = `${base.slice(0, MAX_SLUG_LENGTH - suffix.length).replace(/-+$/g, '')}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${base.slice(0, MAX_SLUG_LENGTH - 7)}-${Math.random().toString(36).slice(2, 6)}`;
};
