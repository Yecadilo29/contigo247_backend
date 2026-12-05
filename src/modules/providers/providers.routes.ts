import { Router } from 'express';
import { authenticate, authorize } from '../../middlewares/authenticate.js';
import { adminLimiter } from '../../middlewares/rateLimiter.js';
import { authed } from '../../common/utils/handler.js';
import { uuidParam } from '../../common/utils/params.js';
import { providersController } from './providers.controller.js';

const router: Router = Router();

router.use(authenticate);
router.param('id', uuidParam);

/** GET /providers — active health providers (IPS) for the "Prestador" combo of the forms. */
router.get('/', authed(providersController.list));

// ── Administration ────────────────────────────────────
router.post('/', authorize('ADMIN', 'SUPER_ADMIN'), adminLimiter, authed(providersController.create));
router.patch('/:id', authorize('ADMIN', 'SUPER_ADMIN'), adminLimiter, authed(providersController.update));
router.delete('/:id', authorize('ADMIN', 'SUPER_ADMIN'), adminLimiter, authed(providersController.remove));

export default router;
