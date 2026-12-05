import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { uuidParam } from '../../common/utils/params.js';
import { authed } from '../../common/utils/handler.js';
import { requestsController } from './requests.controller.js';

const router: Router = Router();

// All routes require authentication
router.use(authenticate);
router.param('id', uuidParam);

// ── CRUD ────────────────────────────────────────────
router.post('/', authed(requestsController.create));
router.get('/', authed(requestsController.list));
// Must be declared before '/:id'
router.get('/categories', authed(requestsController.categories));
router.get('/:id', authed(requestsController.getById));
router.patch('/:id', authed(requestsController.update));

// ── Lifecycle ────────────────────────────────────────
router.post('/:id/submit', authed(requestsController.submit));
// Who may perform each transition (owner vs staff) is decided by the state machine in the service
router.post('/:id/transition/:toStatus', authed(requestsController.transition));
router.post('/:id/cancel', authed(requestsController.cancel));

// ── Comments & Timeline ──────────────────────────────
router.post('/:id/comments', authed(requestsController.addComment));
router.get('/:id/comments', authed(requestsController.getComments));
router.get('/:id/timeline', authed(requestsController.getTimeline));

export default router;
