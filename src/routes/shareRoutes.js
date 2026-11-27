import { Router } from 'express';
import {
  recordProductShare,
  getShareAnalytics,
  getShareLogs,
  deleteShareLog,
} from '../controllers/shareController.js';
import { protect, adminOnly, optionalProtect } from '../middleware/auth.js';

const router = Router();
export const adminShareRouter = Router();

// Public share logging endpoint: POST /api/shares/:productId
router.post('/:productId', optionalProtect, recordProductShare);

// Admin Share Analytics endpoints: /api/admin/shares/...
adminShareRouter.use(protect, adminOnly);
adminShareRouter.get('/analytics', getShareAnalytics);
adminShareRouter.get('/logs', getShareLogs);
adminShareRouter.delete('/:id', deleteShareLog);

export default router;
