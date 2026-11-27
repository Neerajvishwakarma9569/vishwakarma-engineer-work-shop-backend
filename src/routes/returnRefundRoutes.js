import { Router } from 'express';
import { protect, adminOnly } from '../middleware/auth.js';
import { returnProofUpload } from '../middleware/upload.js';
import {
  createCancellationRequest,
  getMyCancellations,
  getAllCancellations,
  reviewCancellation,
  createReturnRequest,
  getMyReturns,
  getAllReturns,
  getReturnDetails,
  reviewReturn,
  addReturnInternalNote,
  processRazorpayRefund,
  getAllRefunds,
  handleRazorpayWebhook,
} from '../controllers/returnRefundController.js';

const router = Router();

// Public Webhook for Razorpay
router.post('/refunds/webhook', handleRazorpayWebhook);

// Customer Cancellation Routes
router.post('/cancellations', protect, createCancellationRequest);
router.get('/cancellations/my', protect, getMyCancellations);

// Admin Cancellation Routes
router.get('/cancellations', protect, adminOnly, getAllCancellations);
router.patch('/cancellations/:id/review', protect, adminOnly, reviewCancellation);

// Customer Return Routes
router.post('/returns', protect, returnProofUpload.array('proofImages', 5), createReturnRequest);
router.get('/returns/my', protect, getMyReturns);
router.get('/returns/:id', protect, getReturnDetails);

// Admin Return Routes
router.get('/returns', protect, adminOnly, getAllReturns);
router.patch('/returns/:id/review', protect, adminOnly, reviewReturn);
router.patch('/returns/:id/internal-note', protect, adminOnly, addReturnInternalNote);

// Admin Razorpay Refund Routes
router.post('/refunds/process', protect, adminOnly, processRazorpayRefund);
router.get('/refunds', protect, adminOnly, getAllRefunds);

export default router;
