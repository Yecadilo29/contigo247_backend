import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { authed } from '../../common/utils/handler.js';
import { uuidParam } from '../../common/utils/params.js';
import { notificationsController } from './notifications.controller.js';

const router: Router = Router();

router.use(authenticate);
router.param('id', uuidParam);

// Static paths first so ":id" never swallows them
router.get('/', authed(notificationsController.list));
router.get('/unread-count', authed(notificationsController.unreadCount));
router.patch('/mark-read', authed(notificationsController.markRead));
router.patch('/mark-all-read', authed(notificationsController.markAllRead));
router.get('/:id', authed(notificationsController.getById));

export default router;
