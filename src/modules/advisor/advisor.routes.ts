import { Router } from 'express';
import { authenticate, authorize } from '../../middlewares/authenticate.js';
import { authed } from '../../common/utils/handler.js';
import { uuidParam } from '../../common/utils/params.js';
import { advisorController } from './advisor.controller.js';

const router: Router = Router();

// All advisor routes require ADVISOR role or above
router.use(authenticate, authorize('ADVISOR', 'ADMIN', 'SUPER_ADMIN'));
router.param('id', uuidParam);

// ── Requests queue ────────────────────────────────────
router.get('/requests', authed(advisorController.listRequests));
router.post('/requests/:id/assign', authed(advisorController.assignRequest));
router.post('/requests/:id/self-assign', authed(advisorController.selfAssign));

// ── Support cases ─────────────────────────────────────
router.post('/cases', authed(advisorController.createCase));
router.get('/cases', authed(advisorController.listCases));
router.get('/cases/:id', authed(advisorController.getCaseById));
router.patch('/cases/:id', authed(advisorController.updateCase));
router.post('/cases/:id/close', authed(advisorController.closeCase));

export default router;
