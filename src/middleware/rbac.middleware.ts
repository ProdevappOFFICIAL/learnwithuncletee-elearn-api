import { Response, NextFunction, RequestHandler } from 'express';
import { prisma } from '../lib/prisma';
import { MEMBER_ASSIGNABLE_PERMISSIONS } from '../modules/permissions/permissions.catalog';

const assignable = new Set(MEMBER_ASSIGNABLE_PERMISSIONS);

/**
 * Server-side permission gate for Elearn console endpoints.
 * ADMIN passes every check. MEMBER only passes when an Admin explicitly
 * assigned that permission key to their account (read fresh from the DB).
 * STUDENT (and any other scope) is always refused.
 */
export const requirePermission =
  (permissionKey: string): RequestHandler =>
  async (req, res, next) => {
    try {
      const auth = req.elearn;
      if (!auth) {
        res.status(401).json({ success: false, message: 'Authentication required.' });
        return;
      }
      if (auth.scope !== 'STAFF') {
        res.status(403).json({ success: false, message: 'Staff access only.' });
        return;
      }
      if (auth.role === 'ADMIN') {
        next();
        return;
      }
      if (auth.role !== 'MEMBER') {
        res.status(403).json({ success: false, message: 'You do not have access to this resource.' });
        return;
      }
      // Admin-only permissions can never be granted to members.
      if (!assignable.has(permissionKey)) {
        res.status(403).json({
          success: false,
          message: 'Only Elearn administrators can access this section.',
        });
        return;
      }
      const grant = await prisma.elearnMemberPermission.findUnique({
        where: { userId_permissionKey: { userId: auth.userId, permissionKey } },
        select: { id: true },
      });
      if (!grant) {
        res.status(403).json({
          success: false,
          message: 'Your administrator has not assigned this section to your account.',
        });
        return;
      }
      next();
    } catch (err) {
      next(err);
    }
  };

export const loadMemberPermissions = async (userId: string): Promise<string[]> => {
  const rows = await prisma.elearnMemberPermission.findMany({
    where: { userId },
    select: { permissionKey: true },
  });
  return rows.map((row) => row.permissionKey).filter((key) => assignable.has(key));
};
