import { Router } from 'express';
import { protect, adminOnly } from '../middleware/auth.js';
import {
  getMyInvoices,
  getInvoiceByOrder,
  getInvoiceById,
  downloadInvoicePDF,
  adminGetAllInvoices,
  adminGenerateInvoiceForOrder,
  adminGenerateMissingInvoices,
  adminDeleteInvoice,
} from '../controllers/invoiceController.js';

const router = Router();

// ================= CUSTOMER INVOICE ROUTES =================
// Get all invoices of logged-in customer
router.get('/my', protect, getMyInvoices);

// Get invoice for a specific order (customer owns order or admin)
router.get('/order/:orderId', protect, getInvoiceByOrder);

// Download PDF by Order ID (handles on-the-fly generation if needed)
router.get('/order/:orderId/pdf', protect, downloadInvoicePDF);

// Download PDF by Invoice ID
router.get('/:id/pdf', protect, downloadInvoicePDF);

// Get invoice by ID
router.get('/:id', protect, getInvoiceById);

// Delete invoice by ID (Admin only)
router.delete('/:id', protect, adminOnly, adminDeleteInvoice);

// ================= ADMIN INVOICE MANAGEMENT ROUTES =================
export const adminInvoiceRouter = Router();
adminInvoiceRouter.use(protect, adminOnly);

// View all invoices with search & filters
adminInvoiceRouter.get('/', adminGetAllInvoices);

// Generate invoice manually for an order
adminInvoiceRouter.post('/generate/:orderId', adminGenerateInvoiceForOrder);

// Batch generate missing invoices for existing eligible orders
adminInvoiceRouter.post('/generate-missing', adminGenerateMissingInvoices);

// Permanently delete invoice from database
adminInvoiceRouter.delete('/:id', adminDeleteInvoice);

export default router;
