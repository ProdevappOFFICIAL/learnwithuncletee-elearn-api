import { Router, Request, Response, NextFunction } from 'express';
import { requirePermission } from '../../middleware/rbac.middleware';
import { LeaderboardService, QaAdminService } from './community.service';
import { listEnvelope } from '../../utils/pagination';

const router = Router();

type Handler = (req: Request, res: Response, next: NextFunction) => Promise<void>;
const wrap = (handler: Handler) => (req: Request, res: Response, next: NextFunction) => {
  handler(req, res, next).catch(next);
};

// ── Ask & Answer moderation ────────────────────────────────────────────────────
router.get(
  '/qa/threads',
  requirePermission('community.qa'),
  wrap(async (req, res) => {
    res.json({ success: true, data: await QaAdminService.listThreads(req.query) });
  }),
);
router.patch(
  '/qa/threads/:id',
  requirePermission('community.qa'),
  wrap(async (req, res) => {
    res.json({ success: true, message: 'Question updated.', data: await QaAdminService.updateThread(String(req.params.id), req.body ?? {}) });
  }),
);
router.delete(
  '/qa/threads/:id',
  requirePermission('community.qa'),
  wrap(async (req, res) => {
    res.json({ success: true, message: 'Question deleted.', data: await QaAdminService.removeThread(String(req.params.id)) });
  }),
);
router.post(
  '/qa/threads/:id/answers',
  requirePermission('community.qa'),
  wrap(async (req, res) => {
    const data = await QaAdminService.answerAsStaff(String(req.params.id), req.body?.body, {
      userId: req.elearn!.userId,
      name: req.elearn!.name,
      role: req.elearn!.role,
    });
    res.status(201).json({ success: true, message: 'Answer posted.', data });
  }),
);
router.patch(
  '/qa/answers/:id',
  requirePermission('community.qa'),
  wrap(async (req, res) => {
    res.json({ success: true, message: 'Answer updated.', data: await QaAdminService.updateAnswer(String(req.params.id), req.body ?? {}) });
  }),
);
router.delete(
  '/qa/answers/:id',
  requirePermission('community.qa'),
  wrap(async (req, res) => {
    res.json({ success: true, message: 'Answer deleted.', data: await QaAdminService.removeAnswer(String(req.params.id)) });
  }),
);

// ── Leaderboard ────────────────────────────────────────────────────────────────
router.get(
  '/leaderboard',
  requirePermission('community.leaderboard'),
  wrap(async (req, res) => {
    listEnvelope(res, await LeaderboardService.listWithIds(req.query));
  }),
);

export default router;
