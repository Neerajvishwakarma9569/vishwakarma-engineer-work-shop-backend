import { Router } from 'express';
import { protect, adminOnly } from '../middleware/auth.js';
import {
  getMyInvoices,
  getInvoiceByOrder,
  getInvoiceById,
  downloadInvoicePDF,
  adminGetAllInvoices,
  adminGetBillingDashboard,
  adminCreateManualInvoice,
  adminRecordInvoicePayment,
  adminIssueCreditNote,
  adminGetCreditNotes,
  adminDownloadCreditNotePDF,
  adminGetCustomerDirectory,
  adminGetCustomerBillingHistory,
  adminGetBillingReports,
  getBusinessSettings,
  updateBusinessSettings,
  adminShareInvoice,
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

// ================= ADMIN BILLING & INVOICE MANAGEMENT ROUTES =================
export const adminInvoiceRouter = Router();
adminInvoiceRouter.use(protect, adminOnly);

// 1. Dashboard & Analytics
adminInvoiceRouter.get('/dashboard', adminGetBillingDashboard);

// 2. Business GST & Invoice Settings
adminInvoiceRouter.get('/settings', getBusinessSettings);
adminInvoiceRouter.put('/settings', updateBusinessSettings);

// 3. Customer Directory & Ledger
adminInvoiceRouter.get('/customers', adminGetCustomerDirectory);
adminInvoiceRouter.get('/customers/:phone/history', adminGetCustomerBillingHistory);

// 4. Reports & Tax Exports (GSTR-1, Sales Summary, CSV)
adminInvoiceRouter.get('/reports', adminGetBillingReports);

// 5. Credit Notes Management
adminInvoiceRouter.get('/credit-notes', adminGetCreditNotes);
adminInvoiceRouter.get('/credit-notes/:id/pdf', adminDownloadCreditNotePDF);

// 6. View all invoices with search, filters & pagination
adminInvoiceRouter.get('/', adminGetAllInvoices);

// 7. Create Manual / Counter POS Bill
adminInvoiceRouter.post('/create-bill', adminCreateManualInvoice);

// 8. Record Payment (Advance, Partial, Full) against an Invoice
adminInvoiceRouter.post('/:id/record-payment', adminRecordInvoicePayment);

// 9. Issue Credit Note against an Invoice
adminInvoiceRouter.post('/:id/credit-note', adminIssueCreditNote);

// 10. Share Invoice via WhatsApp
adminInvoiceRouter.post('/:id/share', adminShareInvoice);

// 11. Generate invoice for an online order manually
adminInvoiceRouter.post('/generate/:orderId', adminGenerateInvoiceForOrder);

// 12. Batch generate missing invoices for eligible orders
adminInvoiceRouter.post('/generate-missing', adminGenerateMissingInvoices);

// 13. Permanently delete invoice from database
adminInvoiceRouter.delete('/:id', adminDeleteInvoice);

export default router;
