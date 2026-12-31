import { Router, Request, Response, NextFunction } from 'express';
import { prisma } from '../../lib/prisma';
import { requirePermission } from '../../middleware/rbac.middleware';
import { AccountsService } from './accounts.service';
import { listEnvelope } from '../../utils/pagination';

const router = Router();

type Handler = (req: Request, res: Response, next: NextFunction) => Promise<void>;
const wrap = (handler: Handler) => (req: Request, res: Response, next: NextFunction) => {
  handler(req, res, next).catch(next);
};

/** Map the target account's current role to the required admin permission. */
const targetPermission = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const target = await prisma.elearnUser.findUnique({
      where: { id: String(req.params.id) },
      select: { role: true },
    });
    if (!target) {
      res.status(404).json({ success: false, message: 'Account not found.' });
      return;
    }
    const key =
      target.role === 'ADMIN'
        ? 'accounts.admins'
        : target.role === 'MEMBER'
          ? 'accounts.members'
          : 'accounts.students';
    return requirePermission(key)(req, res, next);
  } catch (err) {
    next(err);
  }
};

router.get(
  '/permissions',
  requirePermission('accounts.members'),
  wrap(async (_req, res) => {
    res.json({ success: true, data: AccountsService.catalog() });
  }),
);

// ── Admins ─────────────────────────────────────────────────────────────────────
router.get(
  '/accounts/admins',
  requirePermission('accounts.admins'),
  wrap(async (req, res) => {
    listEnvelope(res, await AccountsService.list('ADMIN', req.query));
  }),
);
router.post(
  '/accounts/admins/bulk',
  requirePermission('accounts.admins'),
  wrap(async (req, res) => {
    res.json({
      success: true,
      data: await AccountsService.bulk('ADMIN', req.body ?? {}, { userId: req.elearn!.userId }),
    });
  }),
);
router.post(
  '/accounts/admins',
  requirePermission('accounts.admins'),
  wrap(async (req, res) => {
    res.status(201).json({
      success: true,
      message: 'Admin account created.',
      data: await AccountsService.createStaff('ADMIN', req.body ?? {}),
    });
  }),
);

// ── Members ────────────────────────────────────────────────────────────────────
router.get(
  '/accounts/members',
  requirePermission('accounts.members'),
  wrap(async (req, res) => {
    listEnvelope(res, await AccountsService.list('MEMBER', req.query));
  }),
);
router.post(
  '/accounts/members/bulk',
  requirePermission('accounts.members'),
  wrap(async (req, res) => {
    res.json({
      success: true,
      data: await AccountsService.bulk('MEMBER', req.body ?? {}, { userId: req.elearn!.userId }),
    });
  }),
);
router.post(
  '/accounts/members',
  requirePermission('accounts.members'),
  wrap(async (req, res) => {
    res.status(201).json({
      success: true,
      message: 'Member account created. Assign their access next.',
      data: await AccountsService.createStaff('MEMBER', req.body ?? {}),
    });
  }),
);

// ── Students ───────────────────────────────────────────────────────────────────
router.get(
  '/accounts/students',
  requirePermission('accounts.students'),
  wrap(async (req, res) => {
    listEnvelope(res, await AccountsService.list('STUDENT', req.query));
  }),
);
router.post(
  '/accounts/students/bulk',
  requirePermission('accounts.students'),
  wrap(async (req, res) => {
    res.json({
      success: true,
      data: await AccountsService.bulk('STUDENT', req.body ?? {}, { userId: req.elearn!.userId }),
    });
  }),
);
router.post(
  '/accounts/students',
  requirePermission('accounts.students'),
  wrap(async (req, res) => {
    res.status(201).json({
      success: true,
      message: 'Student account created.',
      data: await AccountsService.createStudent(req.body ?? {}),
    });
  }),
);

// ── Shared account actions ─────────────────────────────────────────────────────
router.patch(
  '/accounts/:id',
  targetPermission,
  wrap(async (req, res) => {
    const account = await AccountsService.update(String(req.params.id), req.body ?? {}, {
      userId: req.elearn!.userId,
    });
    res.json({ success: true, message: 'Account updated.', data: account });
  }),
);

router.post(
  '/accounts/:id/reset-password',
  targetPermission,
  wrap(async (req, res) => {
    const data = await AccountsService.resetPassword(String(req.params.id), req.body?.password);
    res.json({
      success: true,
      message: 'Password reset. Existing sessions were signed out.',
      data,
    });
  }),
);

router.delete(
  '/accounts/:id',
  targetPermission,
  wrap(async (req, res) => {
    const data = await AccountsService.remove(String(req.params.id), { userId: req.elearn!.userId });
    res.json({ success: true, message: 'Account deleted.', data });
  }),
);

// ── Member access assignment ───────────────────────────────────────────────────
router.get(
  '/members/:id/permissions',
  requirePermission('accounts.members'),
  wrap(async (req, res) => {
    res.json({ success: true, data: await AccountsService.getMemberPermissions(String(req.params.id)) });
  }),
);
router.put(
  '/members/:id/permissions',
  requirePermission('accounts.members'),
  wrap(async (req, res) => {
    const data = await AccountsService.setMemberPermissions(
      String(req.params.id),
      req.body?.permissions,
      { userId: req.elearn!.userId },
    );
    res.json({ success: true, message: 'Member access updated.', data });
  }),
);

export default router;
