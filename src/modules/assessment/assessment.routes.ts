import { Router, Request, Response, NextFunction } from 'express';
import { requirePermission } from '../../middleware/rbac.middleware';
import { PracticeAdminService, QuestionsService } from './assessment.service';

const router = Router();

type Handler = (req: Request, res: Response, next: NextFunction) => Promise<void>;
const wrap = (handler: Handler) => (req: Request, res: Response, next: NextFunction) => {
  handler(req, res, next).catch(next);
};

// ── Question bank (practice + past questions) ──────────────────────────────────
router.get(
  '/questions',
  requirePermission('assessments.questions'),
  wrap(async (req, res) => {
    res.json({ success: true, data: await QuestionsService.list(req.query) });
  }),
);
router.get(
  '/questions/:id',
  requirePermission('assessments.questions'),
  wrap(async (req, res) => {
    res.json({ success: true, data: await QuestionsService.get(String(req.params.id)) });
  }),
);
router.post(
  '/questions',
  requirePermission('assessments.questions'),
  wrap(async (req, res) => {
    res.status(201).json({
      success: true,
      message: 'Question added to the question bank.',
      data: await QuestionsService.create(req.body ?? {}),
    });
  }),
);
router.patch(
  '/questions/:id',
  requirePermission('assessments.questions'),
  wrap(async (req, res) => {
    res.json({
      success: true,
      message: 'Question updated.',
      data: await QuestionsService.update(String(req.params.id), req.body ?? {}),
    });
  }),
);
router.delete(
  '/questions/:id',
  requirePermission('assessments.questions'),
  wrap(async (req, res) => {
    res.json({ success: true, message: 'Question deleted.', data: await QuestionsService.remove(String(req.params.id)) });
  }),
);

// ── Practice sets (CBT) ────────────────────────────────────────────────────────
router.get(
  '/practice-sets',
  requirePermission('assessments.practice'),
  wrap(async (req, res) => {
    res.json({ success: true, data: await PracticeAdminService.listExams(req.query) });
  }),
);
router.get(
  '/practice-sets/question-options',
  requirePermission('assessments.practice'),
  wrap(async (_req, res) => {
    res.json({ success: true, data: await PracticeAdminService.questionOptions() });
  }),
);
router.get(
  '/practice-sets/:id',
  requirePermission('assessments.practice'),
  wrap(async (req, res) => {
    res.json({ success: true, data: await PracticeAdminService.getExam(String(req.params.id)) });
  }),
);
router.post(
  '/practice-sets',
  requirePermission('assessments.practice'),
  wrap(async (req, res) => {
    res.status(201).json({
      success: true,
      message: 'Practice set created.',
      data: await PracticeAdminService.createExam(req.body ?? {}),
    });
  }),
);
router.patch(
  '/practice-sets/:id',
  requirePermission('assessments.practice'),
  wrap(async (req, res) => {
    res.json({
      success: true,
      message: 'Practice set updated.',
      data: await PracticeAdminService.updateExam(String(req.params.id), req.body ?? {}),
    });
  }),
);
router.delete(
  '/practice-sets/:id',
  requirePermission('assessments.practice'),
  wrap(async (req, res) => {
    res.json({ success: true, message: 'Practice set deleted.', data: await PracticeAdminService.removeExam(String(req.params.id)) });
  }),
);

// ── Attempts & results ─────────────────────────────────────────────────────────
router.get(
  '/attempts',
  requirePermission('assessments.attempts'),
  wrap(async (req, res) => {
    res.json({ success: true, data: await PracticeAdminService.listAttempts(req.query) });
  }),
);

export default router;
