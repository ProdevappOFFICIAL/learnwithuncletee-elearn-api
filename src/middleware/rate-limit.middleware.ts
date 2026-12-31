import type { NextFunction, Request, Response } from 'express';

type RateLimitOptions = {
  name: string;
  windowMs: number;
  max: number;
  key?: (req: Request) => string;
  message?: string;
};

type Bucket = { hits: number[] };

const MAX_BUCKETS = 50_000;
const buckets = new Map<string, Bucket>();
let lastSweep = Date.now();

function sweep(now: number, maxWindowMs: number) {
  if (now - lastSweep < 60_000 && buckets.size < MAX_BUCKETS) return;
  lastSweep = now;
  for (const [key, bucket] of buckets) {
    const newest = bucket.hits[bucket.hits.length - 1] ?? 0;
    if (now - newest > maxWindowMs) buckets.delete(key);
  }
  while (buckets.size > MAX_BUCKETS) {
    const oldest = buckets.keys().next().value;
    if (oldest === undefined) break;
    buckets.delete(oldest);
  }
}

/** Small in-process sliding-window limiter for auth and write endpoints. */
export function rateLimit(options: RateLimitOptions) {
  const { name, windowMs, max, key, message } = options;
  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    sweep(now, windowMs);
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const scoped = key ? key(req).trim().slice(0, 160) : '';
    const bucketKey = scoped ? `${name}:${scoped}` : `${name}:${ip}`;
    const hits = (buckets.get(bucketKey)?.hits ?? []).filter((at) => now - at < windowMs);
    if (hits.length >= max) {
      const retryAfter = Math.max(1, Math.ceil((windowMs - (now - hits[0])) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      res.status(429).json({
        success: false,
        message: message ?? 'Too many requests. Please wait a moment and try again.',
      });
      return;
    }
    hits.push(now);
    buckets.set(bucketKey, { hits });
    next();
  };
}
