import { Router } from 'express';
import { protect, adminOnly } from '../middleware/auth.js';
import {
  listMaterials,
  purchaseMaterial,
  useMaterial,
  updateMaterial,
  deleteMaterial,
} from '../controllers/materialInventoryController.js';

const router = Router();
router.use(protect, adminOnly);
router.get('/', listMaterials);
router.post('/purchase', purchaseMaterial);
router.post('/:id/use', useMaterial);
router.put('/:id', updateMaterial);
router.patch('/:id', updateMaterial);
router.delete('/:id', deleteMaterial);

export default router;
