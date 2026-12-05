import { Router } from 'express';
import { authenticate, authorize } from '../../middlewares/authenticate.js';
import { auditAdminAccess } from '../../middlewares/auditLogger.js';
import { adminLimiter } from '../../middlewares/rateLimiter.js';
import { authed } from '../../common/utils/handler.js';
import { uuidParam } from '../../common/utils/params.js';
import { adminController } from './admin.controller.js';

const router: Router = Router();

// All admin routes: authenticated + ADMIN or SUPER_ADMIN + audit log + stricter rate limit
router.use(authenticate, authorize('ADMIN', 'SUPER_ADMIN'), adminLimiter, auditAdminAccess);
router.param('id', uuidParam);

// ── Dashboard ─────────────────────────────────────────
router.get('/stats', authed(adminController.getDashboardStats));

// ── Audit Logs ────────────────────────────────────────
router.get('/audit-logs', authed(adminController.getAuditLogs));

// ── Request Categories ────────────────────────────────
router.get('/categories', authed(adminController.listCategories));
router.post('/categories', authed(adminController.createCategory));
router.patch('/categories/:id', authed(adminController.updateCategory));
router.delete('/categories/:id', authed(adminController.deleteCategory));

export default router;
