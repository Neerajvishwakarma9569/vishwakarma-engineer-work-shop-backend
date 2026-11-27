import { Router } from 'express';
import { protect, adminOnly } from '../middleware/auth.js';
import {
  listMaterials,
  purchaseMaterial,
  useMaterial,
} from '../controllers/materialInventoryController.js';

const router = Router();
router.use(protect, adminOnly);
router.get('/', listMaterials);
router.post('/purchase', purchaseMaterial);
router.post('/:id/use', useMaterial);

export default router;
