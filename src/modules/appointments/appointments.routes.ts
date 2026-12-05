import { Router } from 'express';
import { authenticate, authorize } from '../../middlewares/authenticate.js';
import { authed } from '../../common/utils/handler.js';
import { uuidParam } from '../../common/utils/params.js';
import { appointmentsController } from './appointments.controller.js';

const router: Router = Router();

// All routes require authentication
router.use(authenticate);
router.param('id', uuidParam);

// ── User routes ───────────────────────────────────────
router.post('/', authed(appointmentsController.create));
router.get('/', authed(appointmentsController.list));
router.get('/:id', authed(appointmentsController.getById));
router.patch('/:id', authed(appointmentsController.update));
router.post('/:id/cancel', authed(appointmentsController.cancel));

// ── Advisor/Admin only ────────────────────────────────
router.post(
  '/:id/confirm',
  authorize('ADVISOR', 'ADMIN', 'SUPER_ADMIN'),
  authed(appointmentsController.confirm),
);
router.post(
  '/:id/complete',
  authorize('ADVISOR', 'ADMIN', 'SUPER_ADMIN'),
  authed(appointmentsController.complete),
);

export default router;
