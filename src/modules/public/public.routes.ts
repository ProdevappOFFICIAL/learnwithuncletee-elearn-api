import { Router, Request, Response, NextFunction } from 'express';
import { gradePracticeAttempt } from '../assessment/assessment.service';
import { QaPublicService } from '../community/community.service';
import { PublicService } from './public.service';
import { attachOptionalLearner, requireLearner } from '../../middleware/auth.middleware';

const router = Router();

type Handler = (req: Request, res: Response, next: NextFunction) => Promise<unknown>;
const wrap = (handler: Handler) => (req: Request, res: Response, next: NextFunction) => {
  handler(req, res, next).catch(next);
};

router.get('/home', wrap(async (_req, res) => res.json({ success: true, data: await PublicService.home() })));
router.get('/bootstrap', wrap(async (_req, res) => res.json({ success: true, data: await PublicService.bootstrap() })));

router.get('/subjects', wrap(async (_req, res) => res.json({ success: true, data: await PublicService.listSubjects() })));
router.get(
  '/subjects/:slug',
  wrap(async (req, res) => res.json({ success: true, data: await PublicService.subjectDetail(String(req.params.slug)) })),
);

router.get(
  '/lessons',
  wrap(async (req, res) => res.json({ success: true, data: await PublicService.listLessons(req.query) })),
);
router.get(
  '/lessons/:slug',
  wrap(async (req, res) => res.json({ success: true, data: await PublicService.lessonDetail(String(req.params.slug)) })),
);

router.get(
  '/videos',
  wrap(async (req, res) => res.json({ success: true, data: await PublicService.listVideos(req.query) })),
);
router.get(
  '/videos/:slug',
  wrap(async (req, res) => res.json({ success: true, data: await PublicService.videoDetail(String(req.params.slug)) })),
);

router.get('/practice', wrap(async (_req, res) => res.json({ success: true, data: await PublicService.listPractice() })));
router.post(
  '/practice/:id/submit',
  attachOptionalLearner,
  wrap(async (req, res) => {
    const data = await gradePracticeAttempt(String(req.params.id), req.body ?? {}, req.elearn?.userId ?? null);
    res.json({ success: true, message: 'Practice submitted.', data });
  }),
);
router.get(
  '/practice/:id',
  wrap(async (req, res) => res.json({ success: true, data: await PublicService.practiceDetail(String(req.params.id)) })),
);

router.get(
  '/past-questions',
  wrap(async (req, res) => res.json({ success: true, data: await PublicService.listPastQuestions(req.query) })),
);

router.get(
  '/questions',
  wrap(async (req, res) => res.json({ success: true, data: await QaPublicService.list(req.query) })),
);
router.post(
  '/questions',
  ...requireLearner,
  wrap(async (req, res) => {
    const data = await QaPublicService.createThread(
      { userId: req.elearn!.userId, name: req.elearn!.name, role: req.elearn!.role },
      req.body ?? {},
    );
    res.status(201).json({ success: true, message: 'Question posted.', data });
  }),
);
router.get(
  '/questions/:slug',
  wrap(async (req, res) => res.json({ success: true, data: await QaPublicService.bySlug(String(req.params.slug)) })),
);
router.post(
  '/questions/:slug/answers',
  ...requireLearner,
  wrap(async (req, res) => {
    const data = await QaPublicService.createAnswer(
      { userId: req.elearn!.userId, name: req.elearn!.name, role: req.elearn!.role },
      String(req.params.slug),
      req.body ?? {},
    );
    res.status(201).json({ success: true, message: 'Answer posted.', data });
  }),
);

router.get(
  '/leaderboard',
  wrap(async (req, res) => res.json({ success: true, data: await PublicService.leaderboard(req.query) })),
);

router.get('/news', wrap(async (_req, res) => res.json({ success: true, data: await PublicService.listNews() })));
router.get(
  '/news/:slug',
  wrap(async (req, res) => res.json({ success: true, data: await PublicService.articleDetail(String(req.params.slug)) })),
);

router.get(
  '/search',
  wrap(async (req, res) => res.json({ success: true, data: await PublicService.search(req.query.q) })),
);
router.get('/ai/quiz', wrap(async (_req, res) => res.json({ success: true, data: await PublicService.aiQuiz() })));
router.get('/sitemap', wrap(async (_req, res) => res.json({ success: true, data: await PublicService.sitemap() })));

export default router;
