import { Router } from 'express';
import { requireStaff } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/rbac.middleware';
import { OverviewService } from '../overview/overview.service';
import accountsRoutes from '../accounts/accounts.routes';
import contentRoutes from '../content/content.routes';
import assessmentRoutes from '../assessment/assessment.routes';
import communityRoutes from '../community/community.routes';

const router = Router();

// Every route below requires a valid STAFF session (ADMIN or MEMBER).
router.use(...requireStaff);

router.get('/overview', requirePermission('dashboard.view'), async (_req, res, next) => {
  try {
    res.json({ success: true, data: await OverviewService.get() });
  } catch (err) {
    next(err);
  }
});

router.use(accountsRoutes);
router.use(contentRoutes);
router.use(assessmentRoutes);
router.use(communityRoutes);

export default router;
