import { Router } from 'express';
import { protect, adminOnly } from '../middleware/auth.js';
import {
  addOfflinePayment,
  createOfflineEarning,
  deleteOfflineEarning,
  listOfflineEarnings,
} from '../controllers/offlineEarningController.js';

const router = Router();

router.use(protect, adminOnly);
router.get('/', listOfflineEarnings);
router.post('/', createOfflineEarning);
router.post('/:id/payments', addOfflinePayment);
router.delete('/:id', deleteOfflineEarning);

export default router;
