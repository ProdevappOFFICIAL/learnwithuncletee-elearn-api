import { Router, Request, Response, NextFunction } from 'express';
import { requireLearner } from '../../middleware/auth.middleware';
import { MeService } from './me.service';

const router = Router();
router.use(...requireLearner);

type Handler = (req: Request, res: Response, next: NextFunction) => Promise<void>;
const wrap = (handler: Handler) => (req: Request, res: Response, next: NextFunction) => {
  handler(req, res, next).catch(next);
};

router.get(
  '/overview',
  wrap(async (req, res) => {
    res.json({ success: true, data: await MeService.overview(req.elearn!.userId) });
  }),
);

router.post(
  '/lessons/:slug/complete',
  wrap(async (req, res) => {
    res.json({ success: true, data: await MeService.toggleLesson(req.elearn!.userId, String(req.params.slug)) });
  }),
);

router.post(
  '/bookmarks',
  wrap(async (req, res) => {
    res.json({ success: true, data: await MeService.toggleBookmark(req.elearn!.userId, req.body ?? {}) });
  }),
);

export default router;
