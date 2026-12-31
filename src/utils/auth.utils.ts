import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import jwt, { SignOptions } from 'jsonwebtoken';

const configuredJwtSecret = process.env.JWT_SECRET?.trim();
const hasStrongJwtSecret = Boolean(configuredJwtSecret && configuredJwtSecret.length >= 32);
if (!hasStrongJwtSecret) {
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      '[SECURITY] JWT_SECRET must be set to a random value of at least 32 characters in production.',
    );
  }
  console.error(
    '[SECURITY] Elearn JWT_SECRET is missing or shorter than 32 characters. Using an ephemeral secret for this process; set a strong JWT_SECRET in .env.',
  );
}
const JWT_SECRET = hasStrongJwtSecret
  ? (configuredJwtSecret as string)
  : crypto.randomBytes(48).toString('hex');

const TOKEN_ISSUER = 'learnwithuncletee-elearn-api';
const TOKEN_AUDIENCE = 'learnwithuncletee-elearn';
const SCHOOL_LINK_ISSUER = 'learnwithuncletee-api';
const SCHOOL_LINK_AUDIENCE = 'learnwithuncletee-elearn';

export type AccessScope = 'LEARNER' | 'STAFF';

export interface AccessTokenPayload {
  userId: string;
  email: string;
  role: 'ADMIN' | 'MEMBER' | 'STUDENT';
  scope: AccessScope;
  sessionId: string;
  tokenType: 'access';
}

export interface SchoolAdminLinkPayload {
  sub: string;
  email: string;
  name: string;
  jti: string;
  purpose: 'elearn_admin_link';
}

const commonVerifyOptions: jwt.VerifyOptions = {
  algorithms: ['HS256'],
  issuer: TOKEN_ISSUER,
  audience: TOKEN_AUDIENCE,
};

export const normalizeEmail = (value: unknown) => String(value ?? '').trim().toLowerCase();

export const isValidEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

export class AuthUtils {
  private static readonly SALT_ROUNDS = 10;
  private static readonly ACCESS_TOKEN_EXPIRES_IN = '8h';

  static async hashPassword(password: string): Promise<string> {
    return bcrypt.hash(password, this.SALT_ROUNDS);
  }

  static async comparePassword(password: string, hash: string | null | undefined): Promise<boolean> {
    if (!hash) return false;
    try {
      return await bcrypt.compare(password, hash);
    } catch {
      return false;
    }
  }

  static generateAccessToken(payload: Omit<AccessTokenPayload, 'tokenType'>): string {
    if (!payload.sessionId) throw new Error('Access tokens require a session id');
    const body: AccessTokenPayload = { ...payload, tokenType: 'access' };
    return jwt.sign(body, JWT_SECRET, {
      expiresIn: this.ACCESS_TOKEN_EXPIRES_IN,
      issuer: TOKEN_ISSUER,
      audience: TOKEN_AUDIENCE,
      algorithm: 'HS256',
    } as SignOptions);
  }

  static generateRefreshToken(): string {
    return crypto.randomBytes(40).toString('hex');
  }

  static hashRefreshToken(token: string): string {
    return crypto.createHash('sha256').update(String(token)).digest('hex');
  }

  static verifyAccessToken(token: string): AccessTokenPayload {
    const payload = jwt.verify(token, JWT_SECRET, commonVerifyOptions) as any;
    if (!payload || typeof payload !== 'object') throw new Error('Invalid access token');
    if (payload.tokenType !== 'access') throw new Error('Invalid access token type');
    if (payload.scope !== 'LEARNER' && payload.scope !== 'STAFF') throw new Error('Invalid session scope');
    if (!payload.userId || !payload.email || !payload.sessionId) {
      throw new Error('Invalid access token payload');
    }
    return payload as AccessTokenPayload;
  }

  /**
   * Verify the short-lived link token minted by the school API for an active
   * school ADMIN. Uses the shared ELEARN_LINK_SECRET, never the school JWT key.
   */
  static verifySchoolAdminLinkToken(token: string): SchoolAdminLinkPayload {
    const secret = process.env.ELEARN_LINK_SECRET?.trim();
    if (!secret) throw new Error('Elearn link exchange is not configured');
    const payload = jwt.verify(token, secret, {
      algorithms: ['HS256'],
      issuer: SCHOOL_LINK_ISSUER,
      audience: SCHOOL_LINK_AUDIENCE,
    }) as any;
    if (
      !payload ||
      payload.purpose !== 'elearn_admin_link' ||
      typeof payload.sub !== 'string' ||
      typeof payload.email !== 'string' ||
      typeof payload.jti !== 'string'
    ) {
      throw new Error('Invalid admin link token');
    }
    return {
      sub: payload.sub,
      email: normalizeEmail(payload.email),
      name: String(payload.name ?? 'School Admin').trim() || 'School Admin',
      jti: payload.jti,
      purpose: 'elearn_admin_link',
    };
  }
}

export const validatePasswordStrength = (password: unknown): string => {
  const value = String(password ?? '');
  if (value.length < 8) {
    throw { status: 400, message: 'Password must be at least 8 characters.' };
  }
  return value;
};
