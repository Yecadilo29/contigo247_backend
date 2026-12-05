import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { uploadLimiter } from '../../middlewares/rateLimiter.js';
import { authed } from '../../common/utils/handler.js';
import { uuidParam } from '../../common/utils/params.js';
import { documentsController } from './documents.controller.js';

const router: Router = Router();

router.use(authenticate);
router.param('id', uuidParam);

// Initiate upload — rate-limited to prevent abuse
router.post('/initiate', uploadLimiter, authed(documentsController.initiateUpload));

// Confirm after the browser uploaded the file to object storage
router.post('/:id/confirm', authed(documentsController.confirmUpload));

// Get presigned download URL
router.get('/:id/download', authed(documentsController.getPresignedDownloadUrl));

// List documents
router.get('/', authed(documentsController.list));

// Soft-delete
router.delete('/:id', authed(documentsController.delete));

export default router;
