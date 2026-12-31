import { Router, Request, Response, NextFunction } from 'express';
import { AuthService } from './auth.service';
import { authenticateToken } from '../../middleware/auth.middleware';
import { rateLimit } from '../../middleware/rate-limit.middleware';

const router = Router();
const identityKey = (value: unknown) => String(value ?? '').trim().toLowerCase();

const authIpLimit = rateLimit({
  name: 'elearn:auth:ip',
  windowMs: 15 * 60_000,
  max: 80,
  message: 'Too many attempts from this network. Please wait and try again.',
});
const authAccountLimit = rateLimit({
  name: 'elearn:auth:account',
  windowMs: 15 * 60_000,
  max: 15,
  key: (req) => {
    const id = identityKey(req.body?.email);
    return id ? `id:${id}` : `ip:${req.ip || 'unknown'}`;
  },
  message: 'Too many sign-in attempts for this account. Please wait and try again.',
});
const registerLimit = rateLimit({
  name: 'elearn:auth:register',
  windowMs: 15 * 60_000,
  max: 12,
  message: 'Too many sign-up attempts from this network. Please try again later.',
});
const refreshLimit = rateLimit({ name: 'elearn:auth:refresh', windowMs: 15 * 60_000, max: 120 });
const linkLimit = rateLimit({
  name: 'elearn:auth:link',
  windowMs: 15 * 60_000,
  max: 30,
  message: 'Too many admin link attempts. Please try again shortly.',
});

type Handler = (req: Request, res: Response, next: NextFunction) => Promise<void>;
const wrap = (handler: Handler) => (req: Request, res: Response, next: NextFunction) => {
  handler(req, res, next).catch(next);
};

router.post(
  '/register',
  registerLimit,
  wrap(async (req, res) => {
    const result = await AuthService.registerStudent(req.body ?? {});
    res.status(201).json({
      success: true,
      message: (result as any).requiresApproval
        ? (result as any).message
        : 'Account created. Welcome to Elearning!',
      data: result,
    });
  }),
);

router.post(
  '/login/student',
  authIpLimit,
  authAccountLimit,
  wrap(async (req, res) => {
    const result = await AuthService.loginStudent(req.body ?? {});
    res.json({ success: true, message: 'Login successful', data: result });
  }),
);

router.post(
  '/login/staff',
  authIpLimit,
  authAccountLimit,
  wrap(async (req, res) => {
    const result = await AuthService.loginStaff(req.body ?? {});
    res.json({ success: true, message: 'Login successful', data: result });
  }),
);

router.post(
  '/admin/link',
  linkLimit,
  wrap(async (req, res) => {
    const result = await AuthService.linkSchoolAdmin(req.body ?? {});
    res.json({ success: true, message: 'Linked school admin session', data: result });
  }),
);

router.post(
  '/refresh',
  refreshLimit,
  wrap(async (req, res) => {
    const result = await AuthService.refreshTokens(req.body?.refreshToken, req.body ?? {});
    res.json({ success: true, message: 'Token refreshed', data: result });
  }),
);

router.post(
  '/logout',
  refreshLimit,
  wrap(async (req, res) => {
    const result = await AuthService.logout(req.body?.refreshToken);
    res.json({ success: true, message: 'Logged out', data: result });
  }),
);

router.get(
  '/me',
  authenticateToken,
  wrap(async (req, res) => {
    const result = await AuthService.me({ userId: req.elearn!.userId, scope: req.elearn!.scope });
    res.json({ success: true, data: result });
  }),
);

export default router;
