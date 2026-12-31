import { Router, Request, Response, NextFunction } from 'express';
import { requirePermission } from '../../middleware/rbac.middleware';
import {
  ClassesService,
  LessonsService,
  NewsService,
  SettingsService,
  SubjectsService,
  VideosService,
} from './content.service';

const router = Router();

type Handler = (req: Request, res: Response, next: NextFunction) => Promise<void>;
const wrap = (handler: Handler) => (req: Request, res: Response, next: NextFunction) => {
  handler(req, res, next).catch(next);
};

// ── Classes (read for all staff; writes need classes.manage) ──────────────────
router.get(
  '/classes',
  wrap(async (_req, res) => {
    res.json({ success: true, data: await ClassesService.list() });
  }),
);
router.post(
  '/classes',
  requirePermission('classes.manage'),
  wrap(async (req, res) => {
    res.status(201).json({ success: true, message: 'Class created.', data: await ClassesService.create(req.body ?? {}) });
  }),
);
router.patch(
  '/classes/:id',
  requirePermission('classes.manage'),
  wrap(async (req, res) => {
    res.json({ success: true, message: 'Class updated.', data: await ClassesService.update(String(req.params.id), req.body ?? {}) });
  }),
);
router.delete(
  '/classes/:id',
  requirePermission('classes.manage'),
  wrap(async (req, res) => {
    res.json({ success: true, message: 'Class deleted.', data: await ClassesService.remove(String(req.params.id)) });
  }),
);

// ── Subjects ───────────────────────────────────────────────────────────────────
router.get(
  '/subjects',
  wrap(async (req, res) => {
    res.json({ success: true, data: await SubjectsService.list(req.query) });
  }),
);
router.post(
  '/subjects',
  requirePermission('content.subjects'),
  wrap(async (req, res) => {
    res.status(201).json({ success: true, message: 'Subject created.', data: await SubjectsService.create(req.body ?? {}) });
  }),
);
router.patch(
  '/subjects/:id',
  requirePermission('content.subjects'),
  wrap(async (req, res) => {
    res.json({ success: true, message: 'Subject updated.', data: await SubjectsService.update(String(req.params.id), req.body ?? {}) });
  }),
);
router.delete(
  '/subjects/:id',
  requirePermission('content.subjects'),
  wrap(async (req, res) => {
    res.json({ success: true, message: 'Subject deleted.', data: await SubjectsService.remove(String(req.params.id)) });
  }),
);

// ── Lessons ────────────────────────────────────────────────────────────────────
router.get(
  '/lessons',
  requirePermission('content.lessons'),
  wrap(async (req, res) => {
    res.json({ success: true, data: await LessonsService.list(req.query) });
  }),
);
router.get(
  '/lessons/:id',
  requirePermission('content.lessons'),
  wrap(async (req, res) => {
    res.json({ success: true, data: await LessonsService.get(String(req.params.id)) });
  }),
);
router.post(
  '/lessons',
  requirePermission('content.lessons'),
  wrap(async (req, res) => {
    res.status(201).json({
      success: true,
      message: 'Lesson created.',
      data: await LessonsService.create(req.body ?? {}, req.elearn!.userId),
    });
  }),
);
router.patch(
  '/lessons/:id',
  requirePermission('content.lessons'),
  wrap(async (req, res) => {
    res.json({ success: true, message: 'Lesson updated.', data: await LessonsService.update(String(req.params.id), req.body ?? {}) });
  }),
);
router.delete(
  '/lessons/:id',
  requirePermission('content.lessons'),
  wrap(async (req, res) => {
    res.json({ success: true, message: 'Lesson deleted.', data: await LessonsService.remove(String(req.params.id)) });
  }),
);

// ── Videos ─────────────────────────────────────────────────────────────────────
router.get(
  '/videos',
  requirePermission('content.videos'),
  wrap(async (req, res) => {
    res.json({ success: true, data: await VideosService.list(req.query) });
  }),
);
router.get(
  '/videos/:id',
  requirePermission('content.videos'),
  wrap(async (req, res) => {
    res.json({ success: true, data: await VideosService.get(String(req.params.id)) });
  }),
);
router.post(
  '/videos',
  requirePermission('content.videos'),
  wrap(async (req, res) => {
    res.status(201).json({ success: true, message: 'Video lesson created.', data: await VideosService.create(req.body ?? {}) });
  }),
);
router.patch(
  '/videos/:id',
  requirePermission('content.videos'),
  wrap(async (req, res) => {
    res.json({ success: true, message: 'Video lesson updated.', data: await VideosService.update(String(req.params.id), req.body ?? {}) });
  }),
);
router.delete(
  '/videos/:id',
  requirePermission('content.videos'),
  wrap(async (req, res) => {
    res.json({ success: true, message: 'Video lesson deleted.', data: await VideosService.remove(String(req.params.id)) });
  }),
);

// ── News & study tips ──────────────────────────────────────────────────────────
router.get(
  '/news',
  requirePermission('content.news'),
  wrap(async (req, res) => {
    res.json({ success: true, data: await NewsService.list(req.query) });
  }),
);
router.get(
  '/news/:id',
  requirePermission('content.news'),
  wrap(async (req, res) => {
    res.json({ success: true, data: await NewsService.get(String(req.params.id)) });
  }),
);
router.post(
  '/news',
  requirePermission('content.news'),
  wrap(async (req, res) => {
    res.status(201).json({
      success: true,
      message: 'Article created.',
      data: await NewsService.create(req.body ?? {}, req.elearn!.userId),
    });
  }),
);
router.patch(
  '/news/:id',
  requirePermission('content.news'),
  wrap(async (req, res) => {
    res.json({ success: true, message: 'Article updated.', data: await NewsService.update(String(req.params.id), req.body ?? {}) });
  }),
);
router.delete(
  '/news/:id',
  requirePermission('content.news'),
  wrap(async (req, res) => {
    res.json({ success: true, message: 'Article deleted.', data: await NewsService.remove(String(req.params.id)) });
  }),
);

// ── Settings & upcoming exams ──────────────────────────────────────────────────
router.get(
  '/settings',
  requirePermission('settings.manage'),
  wrap(async (_req, res) => {
    res.json({ success: true, data: await SettingsService.get() });
  }),
);
router.put(
  '/settings',
  requirePermission('settings.manage'),
  wrap(async (req, res) => {
    res.json({ success: true, message: 'Settings saved.', data: await SettingsService.update(req.body ?? {}) });
  }),
);

router.get(
  '/upcoming-exams',
  requirePermission('settings.manage'),
  wrap(async (_req, res) => {
    res.json({ success: true, data: await SettingsService.listUpcoming() });
  }),
);
router.post(
  '/upcoming-exams',
  requirePermission('settings.manage'),
  wrap(async (req, res) => {
    res.status(201).json({
      success: true,
      message: 'Milestone added.',
      data: await SettingsService.createUpcoming(req.body ?? {}),
    });
  }),
);
router.patch(
  '/upcoming-exams/:id',
  requirePermission('settings.manage'),
  wrap(async (req, res) => {
    res.json({
      success: true,
      message: 'Milestone updated.',
      data: await SettingsService.updateUpcoming(String(req.params.id), req.body ?? {}),
    });
  }),
);
router.delete(
  '/upcoming-exams/:id',
  requirePermission('settings.manage'),
  wrap(async (req, res) => {
    res.json({
      success: true,
      message: 'Milestone deleted.',
      data: await SettingsService.removeUpcoming(String(req.params.id)),
    });
  }),
);

export default router;
