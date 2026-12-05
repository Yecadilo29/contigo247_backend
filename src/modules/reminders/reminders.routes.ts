import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { authed } from '../../common/utils/handler.js';
import { uuidParam } from '../../common/utils/params.js';
import { remindersController } from './reminders.controller.js';

const router: Router = Router();

router.use(authenticate);
router.param('id', uuidParam);

router.post('/', authed(remindersController.create));
router.get('/', authed(remindersController.list));
router.get('/:id', authed(remindersController.getById));
router.patch('/:id', authed(remindersController.update));
router.delete('/:id', authed(remindersController.cancel));

export default router;
