import { Router } from 'express';
import { getProducts, getProduct, createProduct, updateProduct, deleteProduct } from '../controllers/productController.js';
import { protect, adminOnly } from '../middleware/auth.js';
import upload from '../middleware/upload.js';
const router = Router();
router.get('/', getProducts);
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
