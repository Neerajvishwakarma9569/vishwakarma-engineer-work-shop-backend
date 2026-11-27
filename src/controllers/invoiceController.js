import mongoose from 'mongoose';
import Invoice from '../models/Invoice.js';
import Order from '../models/Order.js';
import User from '../models/User.js';
import { getNextSequence } from '../models/Counter.js';
import { numberToIndianWords } from '../utils/numberToWords.js';
import { generateInvoicePDF } from '../utils/pdfInvoiceGenerator.js';
import { notifyInvoiceGenerated } from '../utils/notificationService.js';

const roundMoney = (val) => Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;

/**
 * Core utility to generate a unique invoice for an order
 * Guarantees idempotency (prevents duplicate invoices for the same order)
 */
export async function generateInvoiceForOrder(orderId, triggeredByUser = null) {
  // Check if invoice already exists
  const existingInvoice = await Invoice.findOne({ order: orderId });
  if (existingInvoice) {
    return existingInvoice;
  }

  const order = await Order.findById(orderId).populate('user').lean();
  if (!order) {
    throw new Error('Order not found.');
  }

  // Never generate invoice for cancelled orders
  if (order.status === 'cancelled') {
    throw new Error('Cannot generate invoice for a cancelled order.');
  }

  // Generate unique sequential invoice number: VEW-INV-YYYYMM-XXXX
  const now = new Date();
  const yearMonth = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
  const seq = await getNextSequence(`invoice_${yearMonth}`);
  const invoiceNumber = `VEW-INV-${yearMonth}-${String(seq).padStart(4, '0')}`;

  // Customer state & Tax determination
  const defaultState = 'Madhya Pradesh';
  const customerState = order.state || defaultState;
  const isInterstate = customerState.toLowerCase().trim() !== defaultState.toLowerCase();

  // Normalize item-level billing
  const normalizedItems = (order.items || []).map((item) => {
    const qty = Number(item.quantity) || 1;
    const unitPrice = roundMoney(Number(item.price) || 0);
    const discPercent = Number(item.discountPercent) || 0;
    const discAmount = roundMoney((unitPrice * qty * discPercent) / 100);
    const taxable = roundMoney(unitPrice * qty - discAmount);

    const gstRate = 18; // Standard rate for fabrication products
    let cgstRate = 0;
    let cgstAmount = 0;
    let sgstRate = 0;
    let sgstAmount = 0;
    let igstRate = 0;
    let igstAmount = 0;

    if (isInterstate) {
      igstRate = gstRate;
      igstAmount = roundMoney((taxable * igstRate) / 100);
    } else {
      cgstRate = gstRate / 2;
      cgstAmount = roundMoney((taxable * cgstRate) / 100);
      sgstRate = gstRate / 2;
      sgstAmount = roundMoney((taxable * sgstRate) / 100);
    }

    const itemTotal = roundMoney(taxable + cgstAmount + sgstAmount + igstAmount);

    return {
      product: item.product || null,
      name: item.name || 'Fabricated Metal Product',
      description: item.description || '',
      hsnCode: item.hsnCode || '7308',
      quantity: qty,
      unit: item.unit || 'Nos',
      unitPrice,
      discountPercent: discPercent,
      discountAmount: discAmount,
      taxableAmount: taxable,
      gstRate,
      cgstRate,
      cgstAmount,
      sgstRate,
      sgstAmount,
      igstRate,
      igstAmount,
      totalAmount: itemTotal,
    };
  });

  const subtotal = roundMoney(normalizedItems.reduce((acc, i) => acc + i.unitPrice * i.quantity, 0));
  const discountTotal = roundMoney(normalizedItems.reduce((acc, i) => acc + i.discountAmount, 0));
  const taxableAmount = roundMoney(normalizedItems.reduce((acc, i) => acc + i.taxableAmount, 0));
  const cgstTotal = roundMoney(normalizedItems.reduce((acc, i) => acc + i.cgstAmount, 0));
  const sgstTotal = roundMoney(normalizedItems.reduce((acc, i) => acc + i.sgstAmount, 0));
  const igstTotal = roundMoney(normalizedItems.reduce((acc, i) => acc + i.igstAmount, 0));
  const gstTotal = roundMoney(cgstTotal + sgstTotal + igstTotal);
  const shippingCharges = roundMoney(order.deliveryAmount || 0);
  const grandTotal = roundMoney(taxableAmount + gstTotal + shippingCharges);
  const amountInWords = numberToIndianWords(grandTotal);

  // Customer snapshot
  const userObj = order.user && typeof order.user === 'object' ? order.user : null;
  const customerDetails = {
    name: order.customerName || userObj?.name || 'Customer',
    email: userObj?.email || '',
    phone: order.phone || userObj?.phone || '',
    billingAddress: order.address || '',
    shippingAddress: order.address || '',
    pinCode: order.pinCode || '',
    colony: order.colony || '',
    village: order.village || '',
    state: customerState,
    stateCode: isInterstate ? '99' : '23',
    gstin: order.gstin || '',
  };

  const paymentDetails = {
    paymentMethod: order.paymentMethod || 'offline',
    paymentStatus: order.paymentStatus || 'pending',
    transactionId: order.razorpayPaymentId || order.razorpayOrderId || '',
    razorpayPaymentId: order.razorpayPaymentId || '',
    razorpayOrderId: order.razorpayOrderId || '',
    paidAt: order.paymentStatus === 'paid' ? (order.updatedAt || new Date()) : null,
  };

  const invoice = await Invoice.create({
    invoiceNumber,
    order: order._id,
    user: order.user?._id || order.user,
    invoiceDate: new Date(),
    dueDate: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000), // 15 days default
    invoiceType: 'tax_invoice',
    isGstApplicable: true,
    customerDetails,
    items: normalizedItems,
    priceSummary: {
      subtotal,
      discountTotal,
      taxableAmount,
      cgstTotal,
      sgstTotal,
      igstTotal,
      gstTotal,
      shippingCharges,
      grandTotal,
      amountInWords,
    },
    paymentDetails,
    status: order.paymentStatus === 'paid' ? 'paid' : 'issued',
  });

  // Non-blocking notification dispatch
  notifyInvoiceGenerated(invoice).catch((err) =>
    console.error('Invoice notification error:', err)
  );

  return invoice;
}

/**
 * Customer: Get all my invoices
 */
export async function getMyInvoices(req, res) {
  try {
    const invoices = await Invoice.find({ user: req.user._id })
      .sort({ invoiceDate: -1 })
      .lean();
    return res.json(invoices);
  } catch (error) {
    console.error('Get my invoices error:', error);
    return res.status(500).json({ message: 'Could not fetch your invoices.' });
  }
}

/**
 * Customer or Admin: Get invoice by Order ID
 */
export async function getInvoiceByOrder(req, res) {
  try {
    const { orderId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(orderId)) {
      return res.status(400).json({ message: 'Invalid order ID.' });
    }

    let invoice = await Invoice.findOne({ order: orderId }).lean();

    // Auto-generate if missing for confirmed / paid orders
    if (!invoice) {
      const order = await Order.findById(orderId).lean();
      if (!order) {
        return res.status(404).json({ message: 'Order not found.' });
      }

      // Check ownership
      const isOwner = String(order.user) === String(req.user._id);
      const isAdmin = req.user.role === 'admin';
      if (!isOwner && !isAdmin) {
        return res.status(403).json({ message: 'Access denied.' });
      }

      // If eligible order, generate now
      if (order.status !== 'cancelled') {
        invoice = await generateInvoiceForOrder(orderId, req.user);
      } else {
        return res.status(404).json({ message: 'No invoice available for cancelled order.' });
      }
    } else {
      // Check ownership
      const isOwner = String(invoice.user) === String(req.user._id);
      const isAdmin = req.user.role === 'admin';
      if (!isOwner && !isAdmin) {
        return res.status(403).json({ message: 'Access denied.' });
      }
    }

    return res.json(invoice);
  } catch (error) {
    console.error('Get invoice by order error:', error);
    return res.status(500).json({ message: 'Could not fetch invoice.' });
  }
}

/**
 * Customer or Admin: Get invoice by Invoice ID
 */
export async function getInvoiceById(req, res) {
  try {
    const rawId = req.params.id || req.params.orderId;
    if (!rawId) {
      return res.status(400).json({ message: 'Invalid invoice or order identifier.' });
    }
    const id = String(rawId).trim();
    let invoice = null;

    if (mongoose.Types.ObjectId.isValid(id)) {
      invoice = await Invoice.findById(id).lean();
      if (!invoice) {
        invoice = await Invoice.findOne({ order: id }).lean();
      }
    } else {
      invoice = await Invoice.findOne({ invoiceNumber: id.toUpperCase() }).lean();
    }

    if (!invoice) {
      return res.status(404).json({ message: 'Invoice not found.' });
    }

    const isOwner = String(invoice.user || invoice.customer?.user) === String(req.user._id);
    const isAdmin = req.user.role === 'admin';
    if (!isOwner && !isAdmin) {
      return res.status(403).json({ message: 'Access denied.' });
    }

    return res.json(invoice);
  } catch (error) {
    console.error('Get invoice by ID error:', error);
    return res.status(500).json({ message: 'Could not fetch invoice.' });
  }
}

/**
 * Customer or Admin: Stream / Download Invoice PDF
 */
export async function downloadInvoicePDF(req, res) {
  try {
    const rawTarget = req.params.orderId || req.params.id || req.query.orderId || req.query.id;
    if (!rawTarget) {
      return res.status(400).json({ message: 'Invoice ID or Order ID is required.' });
    }
    const target = String(rawTarget).trim();
    let invoice = null;

    if (mongoose.Types.ObjectId.isValid(target)) {
      // 1. First check if it's an Invoice ID
      invoice = await Invoice.findById(target);
      // 2. If not, check if it's an Order ID
      if (!invoice) {
        invoice = await Invoice.findOne({ order: target });
      }
    } else {
      invoice = await Invoice.findOne({ invoiceNumber: target.toUpperCase() });
    }

    if (!invoice) {
      // If order exists and user owns it or is admin, auto-generate on the fly
      if (mongoose.Types.ObjectId.isValid(target)) {
        const order = await Order.findById(target);
        if (order && order.status !== 'cancelled') {
          const isOwner = String(order.user) === String(req.user._id);
          const isAdmin = req.user.role === 'admin';
          if (isOwner || isAdmin) {
            invoice = await generateInvoiceForOrder(target, req.user);
          }
        }
      }
    }

    if (!invoice) {
      return res.status(404).json({ message: 'Invoice not found.' });
    }

    const isOwner = String(invoice.user || invoice.customer?.user) === String(req.user._id);
    const isAdmin = req.user.role === 'admin';
    if (!isOwner && !isAdmin) {
      return res.status(403).json({ message: 'Access denied.' });
    }

    // Generate & pipe PDF stream
    generateInvoicePDF(invoice, res);
  } catch (error) {
    console.error('Download invoice PDF error:', error);
    if (!res.headersSent) {
      return res.status(500).json({ message: 'Could not generate invoice PDF.' });
    }
  }
}

/**
 * Admin: Get all invoices with search, date filters, payment filters & pagination
 */
export async function adminGetAllInvoices(req, res) {
  try {
    const {
      search = '',
      status = 'all',
      paymentStatus = 'all',
      startDate = '',
      endDate = '',
      sort = 'latest',
      page = 1,
      limit = 20,
    } = req.query;

    const query = {};

    if (status !== 'all') query.status = status;
    if (paymentStatus !== 'all') query['paymentDetails.paymentStatus'] = paymentStatus;

    if (startDate || endDate) {
      query.invoiceDate = {};
      if (startDate) query.invoiceDate.$gte = new Date(startDate);
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        query.invoiceDate.$lte = end;
      }
    }

    if (search.trim()) {
      const term = search.trim();
      query.$or = [
        { invoiceNumber: { $regex: term, $options: 'i' } },
        { 'customerDetails.name': { $regex: term, $options: 'i' } },
        { 'customerDetails.phone': { $regex: term, $options: 'i' } },
        { 'customerDetails.email': { $regex: term, $options: 'i' } },
      ];
    }

    let sortOption = { invoiceDate: -1 };
    if (sort === 'oldest') sortOption = { invoiceDate: 1 };
    else if (sort === 'highest') sortOption = { 'priceSummary.grandTotal': -1 };
    else if (sort === 'lowest') sortOption = { 'priceSummary.grandTotal': 1 };

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));

    const [invoices, totalMatching, allInvoices] = await Promise.all([
      Invoice.find(query)
        .sort(sortOption)
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .lean(),
      Invoice.countDocuments(query),
      Invoice.find().select('priceSummary paymentDetails status').lean(),
    ]);

    const totalRevenue = allInvoices.reduce((sum, inv) => sum + (inv.priceSummary?.grandTotal || 0), 0);
    const paidCount = allInvoices.filter((inv) => inv.paymentDetails?.paymentStatus === 'paid').length;
    const pendingCount = allInvoices.filter((inv) => inv.paymentDetails?.paymentStatus !== 'paid').length;

    return res.json({
      invoices,
      summary: {
        totalInvoices: allInvoices.length,
        totalRevenue: roundMoney(totalRevenue),
        paidInvoices: paidCount,
        pendingInvoices: pendingCount,
      },
      pagination: {
        total: totalMatching,
        page: pageNum,
        pages: Math.ceil(totalMatching / limitNum) || 1,
      },
    });
  } catch (error) {
    console.error('Admin get invoices error:', error);
    return res.status(500).json({ message: 'Could not fetch invoices.' });
  }
}

/**
 * Admin: Generate invoice for a specific order manually
 */
export async function adminGenerateInvoiceForOrder(req, res) {
  try {
    const { orderId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(orderId)) {
      return res.status(400).json({ message: 'Invalid order ID.' });
    }

    const invoice = await generateInvoiceForOrder(orderId, req.user);
    return res.status(201).json({
      message: `Invoice ${invoice.invoiceNumber} generated successfully.`,
      invoice,
    });
  } catch (error) {
    console.error('Admin generate invoice error:', error);
    return res.status(400).json({ message: error.message || 'Could not generate invoice.' });
  }
}

/**
 * Admin: Generate missing invoices for all existing eligible orders (batch)
 */
export async function adminGenerateMissingInvoices(req, res) {
  try {
    // Find all active orders without an invoice
    const existingInvoices = await Invoice.find().select('order').lean();
    const invoicedOrderIds = new Set(existingInvoices.map((i) => String(i.order)));

    const eligibleOrders = await Order.find({
      status: { $ne: 'cancelled' },
      _id: { $nin: Array.from(invoicedOrderIds) },
    }).lean();

    const createdInvoices = [];
    for (const order of eligibleOrders) {
      try {
        const inv = await generateInvoiceForOrder(order._id, req.user);
        createdInvoices.push(inv.invoiceNumber);
      } catch (err) {
        console.error(`Error auto-invoicing order ${order._id}:`, err.message);
      }
    }

    return res.json({
      message: `Generated ${createdInvoices.length} missing invoices successfully.`,
      count: createdInvoices.length,
      invoices: createdInvoices,
    });
  } catch (error) {
    console.error('Generate missing invoices error:', error);
    return res.status(500).json({ message: 'Could not generate missing invoices.' });
  }
}

/**
 * Admin: Permanently delete invoice from database
 */
export async function adminDeleteInvoice(req, res) {
  try {
    const { id } = req.params;
    if (!id) {
      return res.status(400).json({ message: 'Invoice ID is required.' });
    }

    let invoice = null;
    if (mongoose.Types.ObjectId.isValid(id)) {
      invoice = await Invoice.findByIdAndDelete(id);
    } else {
      invoice = await Invoice.findOneAndDelete({ invoiceNumber: id.toUpperCase() });
    }

    if (!invoice) {
      return res.status(404).json({ message: 'Invoice not found or already deleted from database.' });
    }

    return res.json({
      message: `Invoice ${invoice.invoiceNumber} permanently deleted from database.`,
      invoiceId: invoice._id,
      invoiceNumber: invoice.invoiceNumber,
    });
  } catch (error) {
    console.error('Admin delete invoice error:', error);
    return res.status(500).json({ message: 'Could not delete invoice from database.' });
  }
}
