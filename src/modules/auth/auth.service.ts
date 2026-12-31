import { prisma } from '../../lib/prisma';
import { sessionExpiresAt } from '../../lib/session';
import {
  AuthUtils,
  normalizeEmail,
  isValidEmail,
  validatePasswordStrength,
  type AccessScope,
} from '../../utils/auth.utils';
import { serializeUser } from '../../utils/serializers';
import {
  ALL_PERMISSION_KEYS,
  MEMBER_ASSIGNABLE_PERMISSIONS,
} from '../permissions/permissions.catalog';
import { loadMemberPermissions } from '../../middleware/rbac.middleware';

const userInclude = { classLevel: true } as const;

export const getSecuritySettings = async (): Promise<{ requireStudentApproval: boolean }> => {
  const row = await prisma.elearnSetting.findUnique({ where: { key: 'security' } });
  const value = (row?.value ?? {}) as any;
  return { requireStudentApproval: value.requireStudentApproval === true };
};

export const permissionsForUser = async (role: string, userId: string): Promise<string[]> => {
  if (role === 'ADMIN') return [...ALL_PERMISSION_KEYS];
  if (role === 'MEMBER') {
    const granted = await loadMemberPermissions(userId);
    return granted.filter((key) => MEMBER_ASSIGNABLE_PERMISSIONS.includes(key));
  }
  return [];
};

const issueSession = async (
  user: any,
  scope: AccessScope,
  device?: { deviceId?: string; deviceName?: string },
) => {
  const refreshToken = AuthUtils.generateRefreshToken();
  const session = await prisma.elearnSession.create({
    data: {
      userId: user.id,
      scope,
      refreshTokenHash: AuthUtils.hashRefreshToken(refreshToken),
      deviceId: device?.deviceId ? String(device.deviceId).slice(0, 120) : null,
      deviceName: device?.deviceName ? String(device.deviceName).slice(0, 120) : null,
      expiresAt: sessionExpiresAt(),
    },
  });
  const accessToken = AuthUtils.generateAccessToken({
    userId: user.id,
    email: user.email,
    role: user.role,
    scope,
    sessionId: session.id,
  });
  await prisma.elearnUser.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  const permissions = await permissionsForUser(user.role, user.id);
  return {
    accessToken,
    refreshToken,
    scope,
    permissions,
    user: serializeUser(user, permissions),
  };
};

const invalidCredentials = () => {
  throw { status: 401, message: 'Invalid email or password.' };
};

export class AuthService {
  static async registerStudent(input: any) {
    const name = String(input?.name ?? '').trim();
    const email = normalizeEmail(input?.email);
    const password = validatePasswordStrength(input?.password);
    if (name.length < 2) throw { status: 400, message: 'Please enter your full name.' };
    if (!isValidEmail(email)) throw { status: 400, message: 'Enter a valid email address.' };

    const existing = await prisma.elearnUser.findUnique({ where: { email } });
    if (existing) throw { status: 409, message: 'An account with this email already exists.' };

    let classLevelId: string | null = null;
    const classSlug = String(input?.classSlug ?? '').trim();
    if (classSlug) {
      const classLevel = await prisma.classLevel.findUnique({ where: { slug: classSlug } });
      if (classLevel) classLevelId = classLevel.id;
    }

    const security = await getSecuritySettings();
    const status = security.requireStudentApproval ? 'PENDING' : 'ACTIVE';
    // Role is HARD-CODED to STUDENT — signup payloads can never choose a role.
    const user = await prisma.elearnUser.create({
      data: {
        name,
        email,
        passwordHash: await AuthUtils.hashPassword(password),
        role: 'STUDENT',
        status,
        classLevelId,
      },
      include: userInclude,
    });

    if (status === 'PENDING') {
      return {
        requiresApproval: true,
        message:
          'Account created. It is pending approval — sign in once an administrator activates it.',
        user: serializeUser(user, []),
      };
    }
    return issueSession(user, 'LEARNER', input);
  }

  static async loginStudent(input: any) {
    const email = normalizeEmail(input?.email);
    const password = String(input?.password ?? '');
    const user = await prisma.elearnUser.findFirst({
      where: { email, role: 'STUDENT' },
      include: userInclude,
    });
    const ok = await AuthUtils.comparePassword(password, user?.passwordHash);
    if (!user || !ok) invalidCredentials();
    if (user!.status === 'PENDING') {
      throw { status: 403, message: 'Your account is pending approval. Please contact the school.' };
    }
    if (user!.status !== 'ACTIVE') {
      throw { status: 403, message: 'Your account has been suspended. Please contact the school.' };
    }
    return issueSession(user!, 'LEARNER', input);
  }

  /** Elearn-native ADMIN / MEMBER staff sign-in. */
  static async loginStaff(input: any) {
    const email = normalizeEmail(input?.email);
    const password = String(input?.password ?? '');
    const user = await prisma.elearnUser.findFirst({
      where: { email, role: { in: ['ADMIN', 'MEMBER'] } },
      include: userInclude,
    });
    const ok = await AuthUtils.comparePassword(password, user?.passwordHash);
    if (!user || !ok) invalidCredentials();
    if (user!.status === 'PENDING') {
      throw { status: 403, message: 'Your staff account is pending activation.' };
    }
    if (user!.status !== 'ACTIVE') {
      throw { status: 403, message: 'Your staff account has been suspended. Please contact an administrator.' };
    }
    return issueSession(user!, 'STAFF', input);
  }

  static async refreshTokens(refreshTokenRaw: string, device?: { deviceId?: string; deviceName?: string }) {
    const refreshToken = String(refreshTokenRaw ?? '').trim();
    if (!refreshToken) throw { status: 401, message: 'Refresh token missing.' };
    const hash = AuthUtils.hashRefreshToken(refreshToken);
    const session = await prisma.elearnSession.findUnique({
      where: { refreshTokenHash: hash },
      include: { user: { include: userInclude } },
    });
    if (!session || session.revokedAt || session.expiresAt.getTime() <= Date.now()) {
      throw { status: 401, message: 'Session expired. Please sign in again.' };
    }
    const user = session.user;
    if (user.status !== 'ACTIVE') {
      throw { status: 401, message: 'Account is not active. Please sign in again.' };
    }
    if (session.scope === 'STAFF' && user.role !== 'ADMIN' && user.role !== 'MEMBER') {
      throw { status: 401, message: 'Session is no longer valid. Please sign in again.' };
    }
    if (session.scope === 'LEARNER' && user.role !== 'STUDENT') {
      throw { status: 401, message: 'Session is no longer valid. Please sign in again.' };
    }
    const nextRefresh = AuthUtils.generateRefreshToken();
    await prisma.elearnSession.update({
      where: { id: session.id },
      data: {
        refreshTokenHash: AuthUtils.hashRefreshToken(nextRefresh),
        expiresAt: sessionExpiresAt(),
        lastUsedAt: new Date(),
        deviceId: device?.deviceId ? String(device.deviceId).slice(0, 120) : session.deviceId,
        deviceName: device?.deviceName ? String(device.deviceName).slice(0, 120) : session.deviceName,
      },
    });
    const accessToken = AuthUtils.generateAccessToken({
      userId: user.id,
      email: user.email,
      role: user.role,
      scope: session.scope as AccessScope,
      sessionId: session.id,
    });
    const permissions = await permissionsForUser(user.role, user.id);
    return {
      accessToken,
      refreshToken: nextRefresh,
      scope: session.scope,
      permissions,
      user: serializeUser(user, permissions),
    };
  }

  static async logout(refreshTokenRaw: string) {
    const refreshToken = String(refreshTokenRaw ?? '').trim();
    if (!refreshToken) return { loggedOut: true };
    const hash = AuthUtils.hashRefreshToken(refreshToken);
    await prisma.elearnSession.updateMany({
      where: { refreshTokenHash: hash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { loggedOut: true };
  }

  /**
   * Auto-link a school ADMIN into an Elearn ADMIN account. The link token is
   * minted only by the school API for active school ADMIN sessions, expires in
   * 60 seconds and can be used once.
   */
  static async linkSchoolAdmin(input: { token?: string; deviceId?: string; deviceName?: string }) {
    let payload;
    try {
      payload = AuthUtils.verifySchoolAdminLinkToken(String(input?.token ?? ''));
    } catch {
      throw { status: 401, message: 'Invalid or expired admin link token. Sign in again on the school portal.' };
    }
    if (!isValidEmail(payload.email)) {
      throw { status: 400, message: 'The school admin account has no valid email address.' };
    }
    // Single-use guard.
    try {
      await prisma.elearnLinkNonce.create({
        data: { jti: payload.jti, expiresAt: new Date(Date.now() + 5 * 60_000) },
      });
    } catch (err: any) {
      if (err?.code === 'P2002') {
        throw { status: 409, message: 'This admin link has already been used.' };
      }
      throw err;
    }
    prisma.elearnLinkNonce
      .deleteMany({ where: { expiresAt: { lt: new Date() } } })
      .catch(() => {});

    let user = await prisma.elearnUser.findUnique({
      where: { schoolUserId: payload.sub },
      include: userInclude,
    });
    if (user) {
      if (user.role !== 'ADMIN') {
        throw { status: 403, message: 'Linked Elearn account is not an administrator.' };
      }
      if (user.status !== 'ACTIVE') {
        throw { status: 403, message: 'This Elearn admin account has been suspended.' };
      }
      if (user.name !== payload.name) {
        user = await prisma.elearnUser.update({
          where: { id: user.id },
          data: { name: payload.name },
          include: userInclude,
        });
      }
      return issueSession(user, 'STAFF', input);
    }

    const byEmail = await prisma.elearnUser.findUnique({
      where: { email: payload.email },
      include: userInclude,
    });
    if (byEmail) {
      // Never auto-promote an existing student/member (or steal another admin link).
      if (byEmail.role !== 'ADMIN') {
        throw {
          status: 409,
          message:
            'An Elearn account with this email is not an administrator. Change that account email before linking this school admin.',
        };
      }
      if (byEmail.schoolUserId && byEmail.schoolUserId !== payload.sub) {
        throw { status: 409, message: 'This Elearn admin email is linked to a different school admin.' };
      }
      if (byEmail.status !== 'ACTIVE') {
        throw { status: 403, message: 'This Elearn admin account has been suspended.' };
      }
      user = await prisma.elearnUser.update({
        where: { id: byEmail.id },
        data: { schoolUserId: payload.sub, linkedFromSchool: true, name: payload.name },
        include: userInclude,
      });
      return issueSession(user, 'STAFF', input);
    }

    user = await prisma.elearnUser.create({
      data: {
        name: payload.name,
        email: payload.email,
        passwordHash: null,
        role: 'ADMIN',
        status: 'ACTIVE',
        schoolUserId: payload.sub,
        linkedFromSchool: true,
      },
      include: userInclude,
    });
    return issueSession(user, 'STAFF', input);
  }

  static async me(auth: { userId: string; scope: AccessScope }) {
    const user = await prisma.elearnUser.findUnique({
      where: { id: auth.userId },
      include: userInclude,
    });
    if (!user || user.status !== 'ACTIVE') {
      throw { status: 401, message: 'Session is no longer valid. Please sign in again.' };
    }
    const permissions = await permissionsForUser(user.role, user.id);
    return { user: serializeUser(user, permissions), scope: auth.scope, permissions };
  }
}
