import { Request, Response, NextFunction, RequestHandler } from 'express';
import { prisma } from '../lib/prisma';
import { AuthUtils, type AccessScope } from '../utils/auth.utils';

export interface ElearnAuthContext {
  userId: string;
  email: string;
  name: string;
  role: 'ADMIN' | 'MEMBER' | 'STUDENT';
  scope: AccessScope;
  sessionId: string;
}

declare global {
  namespace Express {
    interface Request {
      elearn?: ElearnAuthContext;
    }
  }
}

const extractBearer = (req: Request): string | null => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token || null;
};

/**
 * Resolve a bearer token into a live Elearn session. The role and status are
 * always read from the database — token claims are only used to find the
 * session, never for authorization. A session's scope must also match the
 * account's current role, so a learner token can never act as staff (and a
 * student promoted later must sign in again as staff).
 */
export const resolveElearnAuth = async (req: Request): Promise<ElearnAuthContext | null> => {
  const token = extractBearer(req);
  if (!token) return null;
  let payload: ReturnType<typeof AuthUtils.verifyAccessToken>;
  try {
    payload = AuthUtils.verifyAccessToken(token);
  } catch {
    return null;
  }
  const session = await prisma.elearnSession.findUnique({
    where: { id: payload.sessionId },
    include: { user: true },
  });
  if (!session || session.revokedAt || session.expiresAt.getTime() <= Date.now()) return null;
  if (session.userId !== payload.userId) return null;
  const user = session.user;
  if (user.status !== 'ACTIVE') return null;
  if (session.scope === 'STAFF' && user.role !== 'ADMIN' && user.role !== 'MEMBER') return null;
  if (session.scope === 'LEARNER' && user.role !== 'STUDENT') return null;
  if (Date.now() - session.lastUsedAt.getTime() > 3_600_000) {
    prisma.elearnSession
      .update({ where: { id: session.id }, data: { lastUsedAt: new Date() } })
      .catch(() => {});
  }
  return {
    userId: user.id,
    email: user.email,
    name: user.name,
    role: user.role as ElearnAuthContext['role'],
    scope: session.scope as AccessScope,
    sessionId: session.id,
  };
};

export const authenticateToken = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = await resolveElearnAuth(req);
    if (!auth) {
      res.status(401).json({
        success: false,
        message: 'Session has expired or is invalid. Please sign in again.',
      });
      return;
    }
    req.elearn = auth;
    next();
  } catch (err) {
    next(err);
  }
};

/** Attaches a learner session when present, never fails a public request. */
export const attachOptionalLearner = async (req: Request, _res: Response, next: NextFunction) => {
  try {
    const auth = await resolveElearnAuth(req);
    if (auth && auth.scope === 'LEARNER') req.elearn = auth;
    next();
  } catch {
    next();
  }
};

export const requireScope =
  (...scopes: AccessScope[]): RequestHandler =>
  (req, res, next) => {
    if (!req.elearn) {
      res.status(401).json({ success: false, message: 'Authentication required.' });
      return;
    }
    if (!scopes.includes(req.elearn.scope)) {
      res.status(403).json({ success: false, message: 'You do not have access to this resource.' });
      return;
    }
    next();
  };

/** Authenticated STUDENT (learner-scope) session. */
export const requireLearner: RequestHandler[] = [authenticateToken, requireScope('LEARNER')];

/** Authenticated ADMIN/MEMBER (staff-scope) session. */
export const requireStaff: RequestHandler[] = [authenticateToken, requireScope('STAFF')];
