/**
 * Origin policy for the Elearn API. Production only trusts the Learnwithuncletee
 * web origins plus any explicitly configured ALLOWED_ORIGINS entries.
 */
const PRODUCTION_ORIGINS = [
  'https://www.learnwithuncletee.org',
  'https://learnwithuncletee.org',
  'https://elearning.learnwithuncletee.org',
  'https://blog.learnwithuncletee.org',
  'https://www.blog.learnwithuncletee.org',
];

const readCsv = (value?: string): string[] =>
  String(value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

const isProduction = () => process.env.NODE_ENV === 'production';

const configuredOrigins = (): Set<string> => {
  const out = new Set<string>();
  const candidates = [
    ...PRODUCTION_ORIGINS,
    process.env.FRONTEND_URL,
    process.env.PUBLIC_URL,
    ...readCsv(process.env.ALLOWED_ORIGINS),
  ].filter(Boolean) as string[];

  for (const candidate of candidates) {
    try {
      out.add(new URL(candidate).origin);
    } catch {
      /* ignore malformed configuration entries */
    }
  }
  return out;
};

const isLoopbackHostname = (hostname: string): boolean => {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '::1';
};

export const isAllowedOrigin = (origin?: string | null): boolean => {
  if (!origin) return true;
  if (origin === 'null') return false;
  if (configuredOrigins().has(origin)) return true;

  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (isLoopbackHostname(host)) return !isProduction();
  return false;
};
