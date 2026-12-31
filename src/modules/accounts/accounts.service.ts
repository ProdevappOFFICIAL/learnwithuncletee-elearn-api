import { prisma } from '../../lib/prisma';
import {
  AuthUtils,
  isValidEmail,
  normalizeEmail,
  validatePasswordStrength,
} from '../../utils/auth.utils';
import { serializeUser } from '../../utils/serializers';
import { pagedMeta, parsePaging, wantsPagination } from '../../utils/pagination';
import {
  ALL_PERMISSION_KEYS,
  ELEARN_PERMISSIONS,
  MEMBER_ASSIGNABLE_PERMISSIONS,
  sanitizeMemberPermissions,
} from '../permissions/permissions.catalog';

const accountInclude = { memberPermissions: true } as const;

const permissionsOf = (user: any): string[] => {
  if (user.role === 'ADMIN') return [...ALL_PERMISSION_KEYS];
  if (user.role === 'MEMBER') {
    return (user.memberPermissions ?? [])
      .map((row: any) => row.permissionKey)
      .filter((key: string) => MEMBER_ASSIGNABLE_PERMISSIONS.includes(key));
  }
  return [];
};

const serializeAccount = (user: any) => serializeUser(user, permissionsOf(user));

const parseRole = (value: unknown): 'ADMIN' | 'MEMBER' | 'STUDENT' => {
  const role = String(value ?? '').trim().toUpperCase();
  if (role === 'ADMIN' || role === 'MEMBER' || role === 'STUDENT') return role;
  throw { status: 400, message: 'Role must be ADMIN, MEMBER or STUDENT.' };
};

const parseStatus = (value: unknown): 'PENDING' | 'ACTIVE' | 'SUSPENDED' => {
  const status = String(value ?? '').trim().toUpperCase();
  if (status === 'PENDING' || status === 'ACTIVE' || status === 'SUSPENDED') return status;
  throw { status: 400, message: 'Status must be PENDING, ACTIVE or SUSPENDED.' };
};

const assertName = (value: unknown) => {
  const name = String(value ?? '').trim();
  if (name.length < 2) throw { status: 400, message: 'Name must be at least 2 characters.' };
  if (name.length > 90) throw { status: 400, message: 'Name is too long.' };
  return name;
};

const assertEmail = (value: unknown) => {
  const email = normalizeEmail(value);
  if (!isValidEmail(email)) throw { status: 400, message: 'Enter a valid email address.' };
  return email;
};

const revokeSessions = (userId: string) =>
  prisma.elearnSession.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });

const assertOtherActiveAdminExists = async (excludeUserId: string) => {
  const other = await prisma.elearnUser.count({
    where: { role: 'ADMIN', status: 'ACTIVE', id: { not: excludeUserId } },
  });
  if (other < 1) {
    throw { status: 400, message: 'At least one active Elearn admin account must remain.' };
  }
};

export const AccountsService = {
  catalog() {
    return {
      permissions: ELEARN_PERMISSIONS,
      memberAssignable: MEMBER_ASSIGNABLE_PERMISSIONS,
    };
  },

  async list(roleInput: unknown, query: any) {
    const role = parseRole(roleInput);
    const q = String(query?.q ?? '').trim();
    const statusRaw = String(query?.status ?? '').trim().toUpperCase();
    const where: any = { role };
    if (statusRaw && ['PENDING', 'ACTIVE', 'SUSPENDED'].includes(statusRaw)) where.status = statusRaw;
    if (q) {
      where.OR = [
        { name: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
      ];
    }
    if (wantsPagination(query)) {
      const { page, limit, skip } = parsePaging(query);
      const [total, rows] = await Promise.all([
        prisma.elearnUser.count({ where }),
        prisma.elearnUser.findMany({
          where,
          include: accountInclude,
          orderBy: { createdAt: 'desc' },
          skip,
          take: limit,
        }),
      ]);
      return { rows: rows.map(serializeAccount), meta: pagedMeta(total, page, limit) };
    }
    const rows = await prisma.elearnUser.findMany({
      where,
      include: accountInclude,
      orderBy: { createdAt: 'desc' },
      take: 300,
    });
    return rows.map(serializeAccount);
  },

  async bulk(roleInput: unknown, input: any, actor: { userId: string }) {
    const role = parseRole(roleInput);
    const ids: string[] = Array.from(
      new Set((Array.isArray(input?.ids) ? input.ids : []).map((id: any) => String(id ?? '')).filter(Boolean)),
    );
    if (ids.length === 0) throw { status: 400, message: 'Select at least one account.' };
    if (ids.length > 200) throw { status: 400, message: 'Select 200 accounts or fewer at a time.' };
    const action = String(input?.action ?? '').trim().toLowerCase();
    if (!['activate', 'approve', 'suspend', 'delete'].includes(action)) {
      throw { status: 400, message: 'Unsupported bulk action.' };
    }
    const succeeded: string[] = [];
    const failed: Array<{ id: string; message: string }> = [];
    for (const id of ids) {
      try {
        const target = await prisma.elearnUser.findUnique({ where: { id }, select: { role: true, status: true } });
        if (!target) throw { status: 404, message: 'Account not found.' };
        if (target.role !== role) throw { status: 400, message: 'Account role does not match this list.' };
        if (action === 'delete') {
          await this.remove(id, actor);
        } else {
          const status = action === 'suspend' ? 'SUSPENDED' : 'ACTIVE';
          await this.update(id, { status }, actor);
        }
        succeeded.push(id);
      } catch (err: any) {
        failed.push({ id, message: err?.message ?? 'Action failed.' });
      }
    }
    return { succeeded, failed };
  },

  async createStaff(roleInput: 'ADMIN' | 'MEMBER', input: any) {
    const role = roleInput;
    const name = assertName(input?.name);
    const email = assertEmail(input?.email);
    const password = validatePasswordStrength(input?.password);
    const existing = await prisma.elearnUser.findUnique({ where: { email } });
    if (existing) throw { status: 409, message: 'An account with this email already exists.' };
    const permissions = role === 'MEMBER' ? sanitizeMemberPermissions(input?.permissions) : [];
    const user = await prisma.elearnUser.create({
      data: {
        name,
        email,
        passwordHash: await AuthUtils.hashPassword(password),
        role,
        status: 'ACTIVE',
        ...(permissions.length
          ? {
              memberPermissions: {
                create: permissions.map((permissionKey) => ({ permissionKey })),
              },
            }
          : {}),
      },
      include: accountInclude,
    });
    return serializeAccount(user);
  },

  async createStudent(input: any) {
    const name = assertName(input?.name);
    const email = assertEmail(input?.email);
    const password = validatePasswordStrength(input?.password);
    const existing = await prisma.elearnUser.findUnique({ where: { email } });
    if (existing) throw { status: 409, message: 'An account with this email already exists.' };
    const statusRaw = input?.status ? parseStatus(input.status) : 'ACTIVE';
    const user = await prisma.elearnUser.create({
      data: {
        name,
        email,
        passwordHash: await AuthUtils.hashPassword(password),
        role: 'STUDENT',
        status: statusRaw,
      },
      include: accountInclude,
    });
    return serializeAccount(user);
  },

  async update(id: string, input: any, actor: { userId: string }) {
    const target = await prisma.elearnUser.findUnique({ where: { id }, include: accountInclude });
    if (!target) throw { status: 404, message: 'Account not found.' };

    const data: any = {};
    if (input?.name !== undefined) data.name = assertName(input.name);
    if (input?.email !== undefined) {
      const email = assertEmail(input.email);
      if (email !== target.email) {
        const clash = await prisma.elearnUser.findUnique({ where: { email } });
        if (clash) throw { status: 409, message: 'An account with this email already exists.' };
        data.email = email;
      }
    }
    if (input?.avatarUrl !== undefined) {
      data.avatarUrl = input.avatarUrl ? String(input.avatarUrl).slice(0, 500) : null;
    }

    let nextRole = target.role;
    if (input?.role !== undefined) {
      nextRole = parseRole(input.role);
      if (nextRole !== target.role) {
        if (target.id === actor.userId) {
          throw { status: 400, message: 'You cannot change your own role.' };
        }
        data.role = nextRole;
      }
    }
    let nextStatus = target.status;
    if (input?.status !== undefined) {
      nextStatus = parseStatus(input.status);
      if (nextStatus !== target.status) {
        if (target.id === actor.userId) {
          throw { status: 400, message: 'You cannot change your own account status.' };
        }
        data.status = nextStatus;
      }
    }

    const losesActiveAdmin =
      target.role === 'ADMIN' &&
      target.status === 'ACTIVE' &&
      (nextRole !== 'ADMIN' || nextStatus !== 'ACTIVE');
    if (losesActiveAdmin) await assertOtherActiveAdminExists(target.id);

    const roleChanged = nextRole !== target.role;
    const statusChanged = nextStatus !== target.status;
    const shouldRevoke = roleChanged || (statusChanged && nextStatus !== 'ACTIVE');

    await prisma.$transaction(async (tx) => {
      if (roleChanged && nextRole !== 'MEMBER') {
        await tx.elearnMemberPermission.deleteMany({ where: { userId: target.id } });
      }
      if (Object.keys(data).length > 0) {
        await tx.elearnUser.update({ where: { id: target.id }, data });
      }
      if (shouldRevoke) {
        await tx.elearnSession.updateMany({
          where: { userId: target.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
    });

    const fresh = await prisma.elearnUser.findUnique({ where: { id }, include: accountInclude });
    return serializeAccount(fresh);
  },

  async resetPassword(id: string, passwordInput: unknown) {
    const target = await prisma.elearnUser.findUnique({ where: { id } });
    if (!target) throw { status: 404, message: 'Account not found.' };
    const password = validatePasswordStrength(passwordInput);
    await prisma.elearnUser.update({
      where: { id },
      data: { passwordHash: await AuthUtils.hashPassword(password) },
    });
    await revokeSessions(id);
    return { reset: true };
  },

  async remove(id: string, actor: { userId: string }) {
    const target = await prisma.elearnUser.findUnique({ where: { id } });
    if (!target) throw { status: 404, message: 'Account not found.' };
    if (target.id === actor.userId) throw { status: 400, message: 'You cannot delete your own account.' };
    if (target.role === 'ADMIN' && target.status === 'ACTIVE') {
      await assertOtherActiveAdminExists(target.id);
    }
    await prisma.elearnUser.delete({ where: { id } });
    return { deleted: true };
  },

  async getMemberPermissions(memberId: string) {
    const member = await prisma.elearnUser.findUnique({
      where: { id: memberId },
      include: accountInclude,
    });
    if (!member) throw { status: 404, message: 'Member not found.' };
    if (member.role !== 'MEMBER') throw { status: 400, message: 'Permissions can only be assigned to members.' };
    return { account: serializeAccount(member), permissions: permissionsOf(member) };
  },

  /** Replace the exact set of permissions a MEMBER can access. */
  async setMemberPermissions(memberId: string, input: unknown, actor: { userId: string }) {
    const member = await prisma.elearnUser.findUnique({ where: { id: memberId } });
    if (!member) throw { status: 404, message: 'Member not found.' };
    if (member.role !== 'MEMBER') {
      throw { status: 400, message: 'Access can only be assigned to member accounts.' };
    }
    // sanitizeMemberPermissions drops unknown keys AND admin-only keys.
    const permissions = sanitizeMemberPermissions(input);
    await prisma.$transaction(async (tx) => {
      await tx.elearnMemberPermission.deleteMany({ where: { userId: memberId } });
      if (permissions.length > 0) {
        await tx.elearnMemberPermission.createMany({
          data: permissions.map((permissionKey) => ({
            userId: memberId,
            permissionKey,
            grantedById: actor.userId,
          })),
        });
      }
    });
    const fresh = await prisma.elearnUser.findUnique({
      where: { id: memberId },
      include: accountInclude,
    });
    return { account: serializeAccount(fresh), permissions };
  },
};
