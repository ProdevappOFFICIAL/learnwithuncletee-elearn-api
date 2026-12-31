import { Router, Request, Response, NextFunction } from 'express';
import { requirePermission } from '../../middleware/rbac.middleware';
import {
  CbtService,
  CronService,
  ExamTypesService,
  ExamYearsService,
  PracticeAdminService,
  QuestionsService,
} from './assessment.service';
import { listEnvelope } from '../../utils/pagination';
import { QuestionScanService } from './question-scan.service';

const router = Router();

type Handler = (req: Request, res: Response, next: NextFunction) => Promise<void>;
const wrap = (handler: Handler) => (req: Request, res: Response, next: NextFunction) => {
  handler(req, res, next).catch(next);
};

// ── Exam types & exam years ─────────────────────────────────────────────────────
router.get(
  '/exam-types',
  requirePermission('assessments.questions'),
  wrap(async (_req, res) => {
    res.json({ success: true, data: await ExamTypesService.list() });
  }),
);
router.get(
  '/exam-types/:id',
  requirePermission('assessments.questions'),
  wrap(async (req, res) => {
    res.json({ success: true, data: await ExamTypesService.get(String(req.params.id)) });
  }),
);
router.post(
  '/exam-types',
  requirePermission('assessments.questions'),
  wrap(async (req, res) => {
    res.status(201).json({
      success: true,
      message: 'Exam type created.',
      data: await ExamTypesService.create(req.body ?? {}),
    });
  }),
);
router.patch(
  '/exam-types/:id',
  requirePermission('assessments.questions'),
  wrap(async (req, res) => {
    res.json({
      success: true,
      message: 'Exam type updated.',
      data: await ExamTypesService.update(String(req.params.id), req.body ?? {}),
    });
  }),
);
router.delete(
  '/exam-types/:id',
  requirePermission('assessments.questions'),
  wrap(async (req, res) => {
    res.json({
      success: true,
      message: 'Exam type deleted.',
      data: await ExamTypesService.remove(String(req.params.id)),
    });
  }),
);

router.get(
  '/exam-types/:id/years',
  requirePermission('assessments.questions'),
  wrap(async (req, res) => {
    res.json({ success: true, data: await ExamYearsService.list(String(req.params.id)) });
  }),
);
router.post(
  '/exam-types/:id/years',
  requirePermission('assessments.questions'),
  wrap(async (req, res) => {
    res.status(201).json({
      success: true,
      message: 'Exam year(s) added.',
      data: await ExamYearsService.add(String(req.params.id), req.body ?? {}),
    });
  }),
);
router.delete(
  '/exam-years/:id',
  requirePermission('assessments.questions'),
  wrap(async (req, res) => {
    res.json({ success: true, message: 'Exam year deleted.', data: await ExamYearsService.remove(String(req.params.id)) });
  }),
);
router.post(
  '/exam-years/sync-current',
  requirePermission('assessments.questions'),
  wrap(async (_req, res) => {
    res.json({
      success: true,
      message: 'Current exam year synced for active exam types.',
      data: await CronService.ensureCurrentExamYear(),
    });
  }),
);

// ── Question bank hierarchy helpers ────────────────────────────────────────────
router.get(
  '/question-bank/subjects',
  requirePermission('assessments.questions'),
  wrap(async (req, res) => {
    res.json({ success: true, data: await QuestionsService.bankSubjects(req.query) });
  }),
);

// ── Questions ──────────────────────────────────────────────────────────────────
router.get(
  '/questions',
  requirePermission('assessments.questions'),
  wrap(async (req, res) => {
    listEnvelope(res, await QuestionsService.list(req.query));
  }),
);
router.post(
  '/questions/bulk',
  requirePermission('assessments.questions'),
  wrap(async (req, res) => {
    res.json({ success: true, data: await QuestionsService.bulk(req.body ?? {}) });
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

// ── AI question scanner ────────────────────────────────────────────────────────
router.post(
  '/question-scans',
  requirePermission('assessments.questions'),
  wrap(async (req, res) => {
    const data = await QuestionScanService.create(req.body ?? {}, req.elearn!.userId);
    res.status(201).json({ success: true, message: 'Question scan started.', data });
  }),
);
router.get(
  '/question-scans/:id',
  requirePermission('assessments.questions'),
  wrap(async (req, res) => {
    res.json({ success: true, data: await QuestionScanService.get(String(req.params.id)) });
  }),
);
router.post(
  '/question-scans/:id/retry',
  requirePermission('assessments.questions'),
  wrap(async (req, res) => {
    res.json({ success: true, message: 'Scan restarted.', data: await QuestionScanService.retry(String(req.params.id)) });
  }),
);
router.post(
  '/question-scans/:id/import',
  requirePermission('assessments.questions'),
  wrap(async (req, res) => {
    res.json({
      success: true,
      message: 'Selected questions added.',
      data: await QuestionScanService.importQuestions(String(req.params.id), req.body ?? {}),
    });
  }),
);
router.delete(
  '/question-scans/:id',
  requirePermission('assessments.questions'),
  wrap(async (req, res) => {
    res.json({ success: true, message: 'Scan removed.', data: await QuestionScanService.remove(String(req.params.id)) });
  }),
);

// ── Practice sets (legacy curated CBT) ─────────────────────────────────────────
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
    listEnvelope(res, await PracticeAdminService.listAttempts(req.query));
  }),
);
router.post(
  '/attempts/bulk',
  requirePermission('assessments.attempts'),
  wrap(async (req, res) => {
    res.json({ success: true, data: await PracticeAdminService.bulkAttempts(req.body ?? {}) });
  }),
);

export { CbtService };
export default router;
