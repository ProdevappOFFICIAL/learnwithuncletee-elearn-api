import { Request, Response, NextFunction } from 'express';
import { Prisma } from '@prisma/client';
import { AppError } from '../utils/errors';

const isDev = process.env.NODE_ENV !== 'production';

function send(res: Response, statusCode: number, message: string, stack?: string) {
  const body: Record<string, unknown> = { success: false, message };
  if (isDev && stack) body.stack = stack;
  res.status(statusCode).json(body);
}

function classifyPrisma(err: any): AppError | null {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    switch (err.code) {
      case 'P2002': {
        const target = (err.meta?.target as string[]) ?? ['field'];
        return new AppError(`Duplicate value: ${target.join(', ')} already exists.`, 409);
      }
      case 'P2003':
        return new AppError('Related record not found (foreign key constraint).', 400);
      case 'P2025':
        return new AppError('Record not found.', 404);
      case 'P2014':
        return new AppError('This change would violate a required relation.', 400);
      case 'P2021':
      case 'P2022':
        return new AppError(
          'The Elearn database schema is out of date. Apply the latest Prisma migration and restart the Elearn API.',
          503,
        );
      default:
        return new AppError('Database request failed. Please try again.', 400);
    }
  }
  if (err instanceof Prisma.PrismaClientValidationError) {
    return new AppError('Invalid data provided. Please check all input fields.', 400);
  }
  if (err instanceof Prisma.PrismaClientInitializationError) {
    return new AppError('The service is temporarily unavailable. Please try again in a moment.', 503);
  }
  const msg: string = String(err?.message ?? '');
  if (msg.includes('P2002') || msg.includes('Unique constraint failed')) {
    return new AppError('A record with that value already exists.', 409);
  }
  if (
    msg.includes("Can't reach database") ||
    msg.includes('connect ECONNREFUSED') ||
    msg.includes('ENOTFOUND') ||
    msg.includes('SSL connection')
  ) {
    return new AppError('The service is temporarily unavailable. Please try again in a moment.', 503);
  }
  return null;
}

function classifyJwt(err: any): AppError | null {
  if (err?.name === 'JsonWebTokenError') return new AppError('Invalid token — please sign in again.', 401);
  if (err?.name === 'TokenExpiredError') return new AppError('Your session has expired — please sign in again.', 401);
  if (err?.name === 'NotBeforeError') return new AppError('Token is not yet active.', 401);
  return null;
}

function classifyExpress(err: any): AppError | null {
  if (err?.type === 'entity.parse.failed') return new AppError('Request body is not valid JSON.', 400);
  if (err?.type === 'entity.too.large') return new AppError('Request body is too large.', 413);
  if (err?.message === 'Not allowed by CORS') return new AppError('CORS: this origin is not permitted.', 403);
  return null;
}

export const notFoundHandler = (req: Request, res: Response) => {
  res.status(404).json({ success: false, message: `Route not found: ${req.method} ${req.originalUrl}` });
};

export const errorHandler = (
  err: any,
  req: Request,
  res: Response,
  _next: NextFunction,
): void => {
  const statusCode = err?.statusCode ?? err?.status ?? 500;
  if (isDev) {
    console.error('[ElearnAPI Error]', req.method, req.originalUrl, statusCode, err?.message ?? err);
  } else if (statusCode >= 500) {
    console.error(`[ElearnAPI] ${statusCode} ${req.method} ${req.originalUrl} | ${err?.message ?? 'error'}`);
  }
  if (res.headersSent) return;

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    console.error(
      `[ElearnAPI] Prisma ${err.code} ${req.method} ${req.originalUrl} | ${String(err.message).split('\n').pop()}`,
    );
  }

  if (err instanceof AppError) {
    send(res, err.statusCode, err.message, err.stack);
    return;
  }
  if (err && typeof err === 'object' && typeof err.status === 'number' && err.status >= 400 && err.status < 600) {
    send(res, err.status, String(err.message ?? 'Request failed'), err.stack);
    return;
  }
  const prismaErr = classifyPrisma(err);
  if (prismaErr) {
    send(res, prismaErr.statusCode, prismaErr.message, err.stack);
    return;
  }
  const jwtErr = classifyJwt(err);
  if (jwtErr) {
    send(res, jwtErr.statusCode, jwtErr.message, err.stack);
    return;
  }
  const expressErr = classifyExpress(err);
  if (expressErr) {
    send(res, expressErr.statusCode, expressErr.message, err.stack);
    return;
  }
  const message = isDev ? (err?.message ?? 'Internal Server Error') : 'Internal Server Error';
  send(res, statusCode, message, err?.stack);
};
