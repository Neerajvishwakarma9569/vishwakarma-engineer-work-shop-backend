
import { Router } from 'express';

import {
  createOrder,
  myOrders,
  trackOrder,
  cancelMyOrder,
  deleteMyOrder,
  allOrders,
  listArchivedOrders,
  archiveCancelledOrder,
  updateArchivedCustomer,
  deleteArchivedOrder,
  updateOrderStatus,
  createRazorpayOrder,
  verifyRazorpayPayment,
  createPayNowRazorpayOrder,
  verifyPayNowPayment,
} from '../controllers/orderController.js';

import { protect, adminOnly } from '../middleware/auth.js';

const router = Router();

// Razorpay payment routes
router.post('/payment/create-order', protect, createRazorpayOrder);
router.post('/payment/verify', protect, verifyRazorpayPayment);
router.post('/:id/pay-now', protect, createPayNowRazorpayOrder);
router.post('/:id/verify-payment', protect, verifyPayNowPayment);

// Existing order routes
router.post('/', protect, createOrder);
router.post('/cash-on-delivery', protect, createOrder);
router.get('/my', protect, myOrders);
router.get('/my-orders', protect, myOrders);
router.get('/track/:id', protect, trackOrder);
router.patch('/my/:id/cancel', protect, cancelMyOrder);
router.delete('/my/:id', protect, deleteMyOrder);
router.get('/archived', protect, adminOnly, listArchivedOrders);
router.patch('/archived/:id/customer', protect, adminOnly, updateArchivedCustomer);
router.delete('/archived/:id', protect, adminOnly, deleteArchivedOrder);
router.get('/', protect, adminOnly, allOrders);
router.patch('/:id/archive', protect, adminOnly, archiveCancelledOrder);
router.patch('/:id/status', protect, adminOnly, updateOrderStatus);

export const adminOrderRouter = Router();
adminOrderRouter.get('/', protect, adminOnly, allOrders);
adminOrderRouter.put('/status/:id', protect, adminOnly, updateOrderStatus);

export default router;
