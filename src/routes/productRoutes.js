import { Router } from 'express';
import { getProducts, getProduct, createProduct, updateProduct, deleteProduct } from '../controllers/productController.js';
import { recordProductShare } from '../controllers/shareController.js';
import { protect, adminOnly, optionalProtect } from '../middleware/auth.js';
import upload from '../middleware/upload.js';
const router = Router();
router.get('/', getProducts);
router.post('/:id/share', optionalProtect, recordProductShare);
router.get('/:id', getProduct);
const productMediaFields = upload.fields([
  { name: 'image', maxCount: 1 },
  { name: 'images', maxCount: 10 },
  { name: 'video', maxCount: 1 },
]);
router.post('/', protect, adminOnly, productMediaFields, createProduct);
router.put('/:id', protect, adminOnly, productMediaFields, updateProduct);
router.delete('/:id', protect, adminOnly, deleteProduct);
export default router;
