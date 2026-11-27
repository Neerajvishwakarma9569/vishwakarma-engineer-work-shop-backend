import { Router } from 'express';
import { protect, adminOnly } from '../middleware/auth.js';
import {
  createQuotation,
  getQuotations,
  getQuotationById,
  downloadQuotationPDF,
  updateQuotation,
  convertQuotationToOrder,
  deleteQuotation,
} from '../controllers/quotationController.js';

const router = Router();

// Stream / download quotation PDF (authenticated)
router.get('/:id/pdf', protect, downloadQuotationPDF);

// Admin-only quotation management
router.use(protect, adminOnly);

router.post('/', createQuotation);
router.get('/', getQuotations);
router.get('/:id', getQuotationById);
router.patch('/:id', updateQuotation);
router.post('/:id/convert', convertQuotationToOrder);
router.delete('/:id', deleteQuotation);

export default router;
