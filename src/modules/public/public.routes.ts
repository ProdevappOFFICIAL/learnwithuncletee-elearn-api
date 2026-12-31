import { Router, Request, Response, NextFunction } from 'express';
import { CbtService } from '../assessment/assessment.service';
import { gradePracticeAttempt } from '../assessment/assessment.service';
import { QaPublicService } from '../community/community.service';
import { PublicService } from './public.service';
import { attachOptionalLearner, requireLearner } from '../../middleware/auth.middleware';

const router = Router();

type Handler = (req: Request, res: Response, next: NextFunction) => Promise<unknown>;
const wrap = (handler: Handler) => (req: Request, res: Response, next: NextFunction) => {
  handler(req, res, next).catch(next);
};

const cbtToken = (req: Request): string => {
  const header = req.headers['x-cbt-token'];
  if (Array.isArray(header)) return String(header[0] ?? '');
  return String(header ?? req.body?.accessToken ?? req.query?.token ?? '');
};

router.get('/home', wrap(async (_req, res) => res.json({ success: true, data: await PublicService.home() })));
router.get('/bootstrap', wrap(async (_req, res) => res.json({ success: true, data: await PublicService.bootstrap() })));

router.get('/exam-types', wrap(async (req, res) => res.json({ success: true, data: await PublicService.listExamTypes(req.query) })));
router.get(
  '/exam-types/:slug/years',
  wrap(async (req, res) => res.json({ success: true, data: await PublicService.listExamYears(String(req.params.slug)) })),
);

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

// ── Dynamic CBT simulator ──────────────────────────────────────────────────────
router.post(
  '/cbt/sessions',
  attachOptionalLearner,
  wrap(async (req, res) => {
    const data = await CbtService.createSession(req.body ?? {}, req.elearn?.userId ?? null);
    res.status(201).json({ success: true, message: 'CBT session started.', data });
  }),
);
router.get(
  '/cbt/sessions/:id',
  wrap(async (req, res) => {
    res.json({ success: true, data: await CbtService.getSession(String(req.params.id), cbtToken(req)) });
  }),
);
router.patch(
  '/cbt/sessions/:id',
  wrap(async (req, res) => {
    res.json({ success: true, data: await CbtService.saveSession(String(req.params.id), cbtToken(req), req.body ?? {}) });
  }),
);
router.post(
  '/cbt/sessions/:id/submit',
  attachOptionalLearner,
  wrap(async (req, res) => {
    const data = await CbtService.submitSession(
      String(req.params.id),
      cbtToken(req),
      req.body ?? {},
      req.elearn?.userId ?? null,
    );
    res.json({ success: true, message: 'CBT submitted.', data });
  }),
);
router.get(
  '/cbt/sessions/:id/result',
  wrap(async (req, res) => {
    res.json({ success: true, data: await CbtService.getResult(String(req.params.id), cbtToken(req)) });
  }),
);

// ── Past questions browser ─────────────────────────────────────────────────────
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
  wrap(async (_req, res) => res.json({ success: true, data: await PublicService.leaderboard() })),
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
