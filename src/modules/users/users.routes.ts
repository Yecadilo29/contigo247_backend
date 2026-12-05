import { Router } from 'express';
import { usersController } from './users.controller.js';
import { authenticate, authorize } from '../../middlewares/authenticate.js';
import { adminLimiter } from '../../middlewares/rateLimiter.js';
import { auditAdminAccess } from '../../middlewares/auditLogger.js';
import { authed } from '../../common/utils/handler.js';
import { uuidParam } from '../../common/utils/params.js';

const router: Router = Router();

router.use(authenticate);
router.param('id', uuidParam);

// ─── Own profile ──────────────────────────────────────
router.get('/me', authed(usersController.getMe));
router.patch('/me', authed(usersController.updateMe));

// ─── Admin routes ─────────────────────────────────────
router.get(
  '/',
  adminLimiter,
  authorize('ADMIN', 'SUPER_ADMIN'),
  auditAdminAccess,
  authed(usersController.listUsers),
);
router.get('/:id', adminLimiter, authorize('ADMIN', 'SUPER_ADMIN'), auditAdminAccess, authed(usersController.getUserById));
router.patch('/:id/status', adminLimiter, authorize('ADMIN', 'SUPER_ADMIN'), auditAdminAccess, authed(usersController.updateStatus));
router.post('/:id/roles', adminLimiter, authorize('ADMIN', 'SUPER_ADMIN'), auditAdminAccess, authed(usersController.assignRole));
router.delete(
  '/:id/roles/:role',
  adminLimiter,
  authorize('ADMIN', 'SUPER_ADMIN'),
  auditAdminAccess,
  authed(usersController.removeRole),
);
router.delete('/:id', adminLimiter, authorize('ADMIN', 'SUPER_ADMIN'), auditAdminAccess, authed(usersController.deleteUser));

export default router;
