import { Router, Request, Response, NextFunction } from 'express';
import { requirePermission } from '../../middleware/rbac.middleware';
import {
  ContentBulkService,
  LessonsService,
  NewsService,
  SettingsService,
  SharedContentService,
  SubjectsService,
  TopicsService,
  VideosService,
} from './content.service';
import { listEnvelope } from '../../utils/pagination';

const router = Router();

type Handler = (req: Request, res: Response, next: NextFunction) => Promise<void>;
const wrap = (handler: Handler) => (req: Request, res: Response, next: NextFunction) => {
  handler(req, res, next).catch(next);
};

// ── Bulk actions for content lists ─────────────────────────────────────────────
router.post(
  '/subjects/bulk',
  requirePermission('content.subjects'),
  wrap(async (req, res) => {
    res.json({ success: true, data: await ContentBulkService.run('subjects', req.body ?? {}) });
  }),
);
router.post(
  '/lessons/bulk',
  requirePermission('content.lessons'),
  wrap(async (req, res) => {
    res.json({ success: true, data: await ContentBulkService.run('lessons', req.body ?? {}) });
  }),
);
router.post(
  '/videos/bulk',
  requirePermission('content.videos'),
  wrap(async (req, res) => {
    res.json({ success: true, data: await ContentBulkService.run('videos', req.body ?? {}) });
  }),
);
router.post(
  '/news/bulk',
  requirePermission('content.news'),
  wrap(async (req, res) => {
    res.json({ success: true, data: await ContentBulkService.run('news', req.body ?? {}) });
  }),
);
router.post(
  '/topics/bulk',
  requirePermission('content.topics'),
  wrap(async (req, res) => {
    res.json({ success: true, data: await ContentBulkService.run('topics', req.body ?? {}) });
  }),
);

// ── Topics ─────────────────────────────────────────────────────────────────────
router.get(
  '/topics',
  wrap(async (req, res) => {
    listEnvelope(res, await TopicsService.list(req.query));
  }),
);
router.post(
  '/topics',
  requirePermission('content.topics'),
  wrap(async (req, res) => {
    res.status(201).json({ success: true, message: 'Topic created.', data: await TopicsService.create(req.body ?? {}) });
  }),
);
router.patch(
  '/topics/:id',
  requirePermission('content.topics'),
  wrap(async (req, res) => {
    res.json({ success: true, message: 'Topic updated.', data: await TopicsService.update(String(req.params.id), req.body ?? {}) });
  }),
);
router.delete(
  '/topics/:id',
  requirePermission('content.topics'),
  wrap(async (req, res) => {
    res.json({ success: true, message: 'Topic deleted.', data: await TopicsService.remove(String(req.params.id)) });
  }),
);

// ── Shared materials (Shared Questions) ────────────────────────────────────────
router.get(
  '/shared-contents',
  requirePermission('assessments.questions'),
  wrap(async (req, res) => {
    listEnvelope(res, await SharedContentService.list(req.query));
  }),
);
router.post(
  '/shared-contents',
  requirePermission('assessments.questions'),
  wrap(async (req, res) => {
    res.status(201).json({
      success: true,
      message: 'Shared question created.',
      data: await SharedContentService.create(req.body ?? {}, req.elearn!.userId),
    });
  }),
);
router.post(
  '/shared-contents/:id/questions',
  requirePermission('assessments.questions'),
  wrap(async (req, res) => {
    res.json({
      success: true,
      data: await SharedContentService.assignQuestions(String(req.params.id), req.body ?? {}),
    });
  }),
);
router.get(
  '/shared-contents/:id',
  requirePermission('assessments.questions'),
  wrap(async (req, res) => {
    res.json({ success: true, data: await SharedContentService.get(String(req.params.id)) });
  }),
);
router.patch(
  '/shared-contents/:id',
  requirePermission('assessments.questions'),
  wrap(async (req, res) => {
    res.json({
      success: true,
      message: 'Shared question updated.',
      data: await SharedContentService.update(String(req.params.id), req.body ?? {}),
    });
  }),
);
router.delete(
  '/shared-contents/:id',
  requirePermission('assessments.questions'),
  wrap(async (req, res) => {
    res.json({
      success: true,
      message: 'Shared question deleted.',
      data: await SharedContentService.remove(String(req.params.id)),
    });
  }),
);

// ── Subjects ───────────────────────────────────────────────────────────────────
router.get(
  '/subjects',
  wrap(async (req, res) => {
    listEnvelope(res, await SubjectsService.list(req.query));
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
    listEnvelope(res, await LessonsService.list(req.query));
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
    listEnvelope(res, await VideosService.list(req.query));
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
    listEnvelope(res, await NewsService.list(req.query));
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
