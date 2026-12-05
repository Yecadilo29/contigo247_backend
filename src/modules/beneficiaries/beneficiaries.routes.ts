import { Router } from 'express';
import { beneficiariesController } from './beneficiaries.controller.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { authed } from '../../common/utils/handler.js';
import { uuidParam } from '../../common/utils/params.js';

const router: Router = Router();

// All beneficiary routes require authentication
router.use(authenticate);
router.param('id', uuidParam);

router.post('/', authed(beneficiariesController.create));
router.get('/', authed(beneficiariesController.list));
router.get('/:id', authed(beneficiariesController.getById));
router.patch('/:id', authed(beneficiariesController.update));
router.delete('/:id', authed(beneficiariesController.delete));

export default router;
