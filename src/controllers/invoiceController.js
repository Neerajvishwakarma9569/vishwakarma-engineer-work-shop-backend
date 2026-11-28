import mongoose from 'mongoose';
import Invoice from '../models/Invoice.js';
import Order from '../models/Order.js';
import User from '../models/User.js';
import Product from '../models/Product.js';
import CreditNote from '../models/CreditNote.js';
import BusinessSettings from '../models/BusinessSettings.js';
import { getNextSequence } from '../models/Counter.js';
import { numberToIndianWords } from '../utils/numberToWords.js';
import { generateInvoicePDF, generateCreditNotePDF } from '../utils/pdfInvoiceGenerator.js';
import { notifyInvoiceGenerated } from '../utils/notificationService.js';

const roundMoney = (val) => Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;

// Standard State Code mapping for Indian GST
const STATE_CODE_MAP = {
  'jammu and kashmir': '01',
  'himachal pradesh': '02',
  'punjab': '03',
  'chandigarh': '04',
  'uttarakhand': '05',
  'haryana': '06',
  'delhi': '07',
  'rajasthan': '08',
  'uttar pradesh': '09',
  'bihar': '10',
  'sikkim': '11',
  'arunachal pradesh': '12',
  'nagaland': '13',
  'manipur': '14',
  'mizoram': '15',
  'tripura': '16',
  'meghalaya': '17',
  'assam': '18',
  'west bengal': '19',
  'jharkhand': '20',
  'odisha': '21',
  'chhattisgarh': '22',
  'madhya pradesh': '23',
  'gujarat': '24',
  'dadra and nagar haveli and daman and diu': '26',
  'maharashtra': '27',
  'andhra pradesh': '28',
  'karnataka': '29',
  'goa': '30',
  'lakshadweep': '31',
  'kerala': '32',
  'tamil nadu': '33',
  'puducherry': '34',
  'andaman and nicobar islands': '35',
  'telangana': '36',
  'ladakh': '38',
};

function resolveStateCode(stateName, defaultCode = '23') {
  if (!stateName) return defaultCode;
  const cleaned = stateName.toLowerCase().trim();
  return STATE_CODE_MAP[cleaned] || defaultCode;
}

/**
 * Core utility to generate a unique invoice for an online store order
 * Guarantees idempotency (prevents duplicate invoices for the same order)
 */
export async function generateInvoiceForOrder(orderId, triggeredByUser = null) {
  const existingInvoice = await Invoice.findOne({ order: orderId });
  if (existingInvoice) {
    return existingInvoice;
  }

  const order = await Order.findById(orderId).populate('user').lean();
  if (!order) {
    throw new Error('Order not found.');
  }

  if (order.status === 'cancelled') {
    throw new Error('Cannot generate invoice for a cancelled order.');
  }

  const business = await BusinessSettings.getSettings();

  // Generate unique sequential invoice number: VEW-INV-YYYYMM-XXXX
  const now = new Date();
  const yearMonth = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
  const seq = await getNextSequence(`invoice_${yearMonth}`);
  const invoiceNumber = `VEW-INV-${yearMonth}-${String(seq).padStart(4, '0')}`;

  const defaultState = business.state || 'Madhya Pradesh';
  const customerState = order.state || defaultState;
  const isInterstate = customerState.toLowerCase().trim() !== defaultState.toLowerCase().trim();
  const isGstApplicable = Boolean(business.gstRegistered);

  // Normalize item-level billing
  const normalizedItems = (order.items || []).map((item) => {
    const qty = Number(item.quantity) || 1;
    const unitPrice = roundMoney(Number(item.price) || 0);
    const discPercent = Number(item.discountPercent) || 0;
    const discAmount = roundMoney((unitPrice * qty * discPercent) / 100);
    const taxable = roundMoney(unitPrice * qty - discAmount);

    const gstRate = isGstApplicable ? (Number(business.defaultGstRate) || 18) : 0;
    let cgstRate = 0;
    let cgstAmount = 0;
    let sgstRate = 0;
    let sgstAmount = 0;
    let igstRate = 0;
    let igstAmount = 0;

    if (isGstApplicable) {
      if (isInterstate) {
        igstRate = gstRate;
        igstAmount = roundMoney((taxable * igstRate) / 100);
      } else {
        cgstRate = gstRate / 2;
        cgstAmount = roundMoney((taxable * cgstRate) / 100);
        sgstRate = gstRate / 2;
        sgstAmount = roundMoney((taxable * sgstRate) / 100);
      }
    }

    const itemTotal = roundMoney(taxable + cgstAmount + sgstAmount + igstAmount);

    return {
      product: item.product || null,
      name: item.name || 'Fabricated Metal Product',
      description: item.description || '',
      hsnCode: item.hsnCode || business.defaultHsnCode || '7308',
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

  const isPaid = order.paymentStatus === 'paid' || order.isPaid;
  const initialAmountPaid = isPaid ? grandTotal : 0;
  const balanceDue = roundMoney(Math.max(0, grandTotal - initialAmountPaid));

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
    stateCode: resolveStateCode(customerState, isInterstate ? '99' : business.stateCode || '23'),
    gstin: order.gstin || '',
  };

  const paymentDetails = {
    paymentMethod: order.paymentMethod || 'offline',
    paymentStatus: isPaid ? 'paid' : 'pending',
    transactionId: order.razorpayPaymentId || order.razorpayOrderId || '',
    razorpayPaymentId: order.razorpayPaymentId || '',
    razorpayOrderId: order.razorpayOrderId || '',
    paidAt: isPaid ? (order.updatedAt || new Date()) : null,
  };

  const paymentHistory = [];
  if (isPaid) {
    paymentHistory.push({
      date: order.updatedAt || new Date(),
      amount: grandTotal,
      method: order.paymentMethod || 'online',
      transactionId: order.razorpayPaymentId || order.razorpayOrderId || 'ORD-SYNC',
      note: 'Initial payment for online order',
      recordedBy: 'System',
    });
  }

  const invoice = await Invoice.create({
    invoiceNumber,
    order: order._id,
    user: order.user?._id || order.user,
    source: 'online_store',
    invoiceDate: new Date(),
    dueDate: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000),
    invoiceType: isGstApplicable ? 'tax_invoice' : 'bill_of_supply',
    isGstApplicable,
    placeOfSupply: customerState,
    placeOfSupplyStateCode: customerDetails.stateCode,
    companyDetails: {
      name: business.legalName,
      tagline: business.tagline,
      address: business.address,
      state: business.state,
      stateCode: business.stateCode,
      phone: business.phone,
      email: business.email,
      website: business.website,
      gstin: business.gstin,
      pan: business.pan,
      bankDetails: business.bankDetails,
    },
    customerDetails,
    items: normalizedItems,
    priceSummary: {
      subtotal,
      itemDiscountTotal: discountTotal,
      additionalDiscount: 0,
      discountTotal,
      taxableAmount,
      cgstTotal,
      sgstTotal,
      igstTotal,
      gstTotal,
      shippingCharges,
      additionalChargesTotal: 0,
      grandTotal,
      amountPaid: initialAmountPaid,
      balanceDue,
      amountInWords,
    },
    paymentDetails,
    paymentHistory,
    amountPaid: initialAmountPaid,
    balanceDue,
    status: isPaid ? 'paid' : 'issued',
    auditTrail: [
      {
        action: 'INVOICE_GENERATED',
        performedBy: triggeredByUser?.name || 'System',
        timestamp: new Date(),
        details: { orderId: String(order._id), grandTotal },
      },
    ],
  });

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

    if (!invoice) {
      const order = await Order.findById(orderId).lean();
      if (!order) {
        return res.status(404).json({ message: 'Order not found.' });
      }

      const isOwner = String(order.user) === String(req.user._id);
      const isAdmin = req.user.role === 'admin';
      if (!isOwner && !isAdmin) {
        return res.status(403).json({ message: 'Access denied.' });
      }

      if (order.status !== 'cancelled') {
        invoice = await generateInvoiceForOrder(orderId, req.user);
      } else {
        return res.status(404).json({ message: 'No invoice available for cancelled order.' });
      }
    } else {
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
      invoice = await Invoice.findById(target);
      if (!invoice) {
        invoice = await Invoice.findOne({ order: target });
      }
    } else {
      invoice = await Invoice.findOne({ invoiceNumber: target.toUpperCase() });
    }

    if (!invoice && mongoose.Types.ObjectId.isValid(target)) {
      const order = await Order.findById(target);
      if (order && order.status !== 'cancelled') {
        const isOwner = String(order.user) === String(req.user._id);
        const isAdmin = req.user.role === 'admin';
        if (isOwner || isAdmin) {
          invoice = await generateInvoiceForOrder(target, req.user);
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

    generateInvoicePDF(invoice, res);
  } catch (error) {
    console.error('Download invoice PDF error:', error);
    if (!res.headersSent) {
      return res.status(500).json({ message: 'Could not generate invoice PDF.' });
    }
  }
}

/**
 * Admin: Get all invoices with search, filters & summary
 */
export async function adminGetAllInvoices(req, res) {
  try {
    const {
      search = '',
      status = 'all',
      paymentStatus = 'all',
      source = 'all',
      startDate = '',
      endDate = '',
      sort = 'latest',
      page = 1,
      limit = 20,
    } = req.query;

    const query = {};

    if (status !== 'all') query.status = status;
    if (paymentStatus !== 'all') query['paymentDetails.paymentStatus'] = paymentStatus;
    if (source !== 'all') query.source = source;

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
        { 'customerDetails.gstin': { $regex: term, $options: 'i' } },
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
      Invoice.find().select('priceSummary paymentDetails status amountPaid balanceDue refundedAmount').lean(),
    ]);

    const totalRevenue = allInvoices.reduce((sum, inv) => sum + (inv.priceSummary?.grandTotal || 0), 0);
    const totalCollected = allInvoices.reduce((sum, inv) => sum + (inv.amountPaid || (inv.paymentDetails?.paymentStatus === 'paid' ? inv.priceSummary?.grandTotal : 0) || 0), 0);
    const totalPending = allInvoices.reduce((sum, inv) => sum + (inv.balanceDue || 0), 0);
    const totalRefunded = allInvoices.reduce((sum, inv) => sum + (inv.refundedAmount || 0), 0);
    const paidCount = allInvoices.filter((inv) => inv.paymentDetails?.paymentStatus === 'paid').length;
    const partialCount = allInvoices.filter((inv) => inv.paymentDetails?.paymentStatus === 'partially_paid').length;
    const pendingCount = allInvoices.filter((inv) => inv.paymentDetails?.paymentStatus !== 'paid' && inv.paymentDetails?.paymentStatus !== 'partially_paid').length;

    return res.json({
      invoices,
      summary: {
        totalInvoices: allInvoices.length,
        totalRevenue: roundMoney(totalRevenue),
        totalCollected: roundMoney(totalCollected),
        totalPending: roundMoney(totalPending),
        totalRefunded: roundMoney(totalRefunded),
        paidInvoices: paidCount,
        partialInvoices: partialCount,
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
 * Admin: Professional Billing Dashboard Analytics
 */
export async function adminGetBillingDashboard(_req, res) {
  try {
    const allInvoices = await Invoice.find()
      .select('invoiceNumber invoiceDate priceSummary paymentDetails status amountPaid balanceDue refundedAmount source creditNotes')
      .lean();

    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const startOfYear = new Date(now.getFullYear(), 0, 1);

    let totalSales = 0;
    let todaySales = 0;
    let monthlySales = 0;
    let yearlySales = 0;
    let totalInvoices = allInvoices.length;
    let paidInvoices = 0;
    let unpaidInvoices = 0;
    let partialPayments = 0;
    let totalCgst = 0;
    let totalSgst = 0;
    let totalIgst = 0;
    let totalGstCollected = 0;
    let pendingPayments = 0;
    let totalRefunds = 0;

    const paymentMethodMap = {};

    allInvoices.forEach((inv) => {
      const gTotal = inv.priceSummary?.grandTotal || 0;
      const invDate = new Date(inv.invoiceDate || inv.createdAt);
      const isPaid = inv.paymentDetails?.paymentStatus === 'paid';
      const isPartial = inv.paymentDetails?.paymentStatus === 'partially_paid';

      if (inv.status !== 'cancelled') {
        totalSales += gTotal;
        if (invDate >= startOfToday) todaySales += gTotal;
        if (invDate >= startOfMonth) monthlySales += gTotal;
        if (invDate >= startOfYear) yearlySales += gTotal;

        totalCgst += inv.priceSummary?.cgstTotal || 0;
        totalSgst += inv.priceSummary?.sgstTotal || 0;
        totalIgst += inv.priceSummary?.igstTotal || 0;
        totalGstCollected += inv.priceSummary?.gstTotal || 0;

        pendingPayments += inv.balanceDue || (isPaid ? 0 : gTotal);
        totalRefunds += inv.refundedAmount || 0;

        const method = inv.paymentDetails?.paymentMethod || 'cash';
        paymentMethodMap[method] = (paymentMethodMap[method] || 0) + (inv.amountPaid || (isPaid ? gTotal : 0));
      }

      if (isPaid) paidInvoices += 1;
      else if (isPartial) partialPayments += 1;
      else unpaidInvoices += 1;
    });

    // Time-series: Daily Sales (Last 14 days)
    const dailyMap = {};
    for (let i = 13; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      dailyMap[key] = { date: key, label: d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }), sales: 0, count: 0 };
    }

    allInvoices.forEach((inv) => {
      if (inv.status !== 'cancelled') {
        const key = new Date(inv.invoiceDate).toISOString().slice(0, 10);
        if (dailyMap[key]) {
          dailyMap[key].sales += inv.priceSummary?.grandTotal || 0;
          dailyMap[key].count += 1;
        }
      }
    });

    // Monthly Sales (Last 12 months)
    const monthlyList = [];
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const label = d.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });

      let monthSales = 0;
      let monthCount = 0;
      allInvoices.forEach((inv) => {
        if (inv.status !== 'cancelled') {
          const invD = new Date(inv.invoiceDate);
          if (invD.getFullYear() === yyyy && invD.getMonth() === d.getMonth()) {
            monthSales += inv.priceSummary?.grandTotal || 0;
            monthCount += 1;
          }
        }
      });
      monthlyList.push({ key: `${yyyy}-${mm}`, label, sales: roundMoney(monthSales), count: monthCount });
    }

    // Payment Methods Breakdown
    const paymentMethods = Object.keys(paymentMethodMap).map((k) => ({
      method: k.replace('-', ' ').toUpperCase(),
      amount: roundMoney(paymentMethodMap[k]),
    }));

    return res.json({
      cards: {
        totalSales: roundMoney(totalSales),
        todaySales: roundMoney(todaySales),
        monthlySales: roundMoney(monthlySales),
        yearlySales: roundMoney(yearlySales),
        totalInvoices,
        paidInvoices,
        unpaidInvoices,
        partialPayments,
        totalGstCollected: roundMoney(totalGstCollected),
        totalCgst: roundMoney(totalCgst),
        totalSgst: roundMoney(totalSgst),
        totalIgst: roundMoney(totalIgst),
        pendingPayments: roundMoney(pendingPayments),
        totalRefunds: roundMoney(totalRefunds),
      },
      charts: {
        dailySales: Object.values(dailyMap).map((d) => ({
          ...d,
          sales: roundMoney(d.sales),
        })),
        monthlySales: monthlyList,
        paymentMethods,
        gstSummary: {
          cgst: roundMoney(totalCgst),
          sgst: roundMoney(totalSgst),
          igst: roundMoney(totalIgst),
          total: roundMoney(totalGstCollected),
        },
      },
    });
  } catch (error) {
    console.error('Billing dashboard error:', error);
    return res.status(500).json({ message: 'Could not load billing dashboard data.' });
  }
}

/**
 * Admin: Create New Bill / Counter POS Bill (Standard or POS mode)
 * All pricing, taxes and discounts are strictly recalculated on the backend
 */
export async function adminCreateManualInvoice(req, res) {
  try {
    const {
      customerDetails = {},
      items = [],
      additionalCharges = {},
      isGstApplicable: requestedGst,
      invoiceType = 'tax_invoice',
      paymentMethod = 'cash',
      amountPaid: initialPaidInput = 0,
      paymentNote = '',
      transactionId = '',
      source = 'counter_pos',
      notes = '',
    } = req.body;

    if (!customerDetails.name || !customerDetails.phone) {
      return res.status(400).json({ message: 'Customer name and phone number are required.' });
    }

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ message: 'Please add at least one item or service to create a bill.' });
    }

    const business = await BusinessSettings.getSettings();
    const isGst = requestedGst !== undefined ? Boolean(requestedGst) : Boolean(business.gstRegistered);

    const defaultState = business.state || 'Madhya Pradesh';
    const customerState = customerDetails.state || defaultState;
    const isInterstate = customerState.toLowerCase().trim() !== defaultState.toLowerCase().trim();
    const customerStateCode = resolveStateCode(customerState, isInterstate ? '99' : business.stateCode || '23');

    // Strict backend recalculation for each line item
    const normalizedItems = [];
    for (const item of items) {
      const qty = Math.max(1, Number(item.quantity) || 1);
      const unitPrice = roundMoney(Math.max(0, Number(item.unitPrice) || 0));
      const discPercent = Math.min(100, Math.max(0, Number(item.discountPercent) || 0));
      const discAmount = roundMoney((unitPrice * qty * discPercent) / 100);
      const taxable = roundMoney(unitPrice * qty - discAmount);

      const gstRate = isGst ? (Number(item.gstRate ?? business.defaultGstRate) || 18) : 0;
      let cgstRate = 0;
      let cgstAmount = 0;
      let sgstRate = 0;
      let sgstAmount = 0;
      let igstRate = 0;
      let igstAmount = 0;

      if (isGst) {
        if (isInterstate) {
          igstRate = gstRate;
          igstAmount = roundMoney((taxable * igstRate) / 100);
        } else {
          cgstRate = gstRate / 2;
          cgstAmount = roundMoney((taxable * cgstRate) / 100);
          sgstRate = gstRate / 2;
          sgstAmount = roundMoney((taxable * sgstRate) / 100);
        }
      }

      const totalAmount = roundMoney(taxable + cgstAmount + sgstAmount + igstAmount);

      normalizedItems.push({
        product: item.product && mongoose.Types.ObjectId.isValid(item.product) ? item.product : null,
        isCustomItem: Boolean(item.isCustomItem || !item.product),
        sku: item.sku || '',
        name: String(item.name || 'Custom Fabrication Item').trim(),
        description: String(item.description || '').trim(),
        hsnCode: String(item.hsnCode || business.defaultHsnCode || '7308').trim(),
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
        totalAmount,
      });
    }

    // Additional charges
    const labourCharges = roundMoney(Math.max(0, Number(additionalCharges.labourCharges) || 0));
    const transportationCharges = roundMoney(Math.max(0, Number(additionalCharges.transportationCharges) || 0));
    const installationCharges = roundMoney(Math.max(0, Number(additionalCharges.installationCharges) || 0));
    const otherWorkshopCharges = roundMoney(Math.max(0, Number(additionalCharges.otherWorkshopCharges) || 0));
    const additionalDiscount = roundMoney(Math.max(0, Number(additionalCharges.additionalDiscount) || 0));

    const additionalChargesTotal = roundMoney(labourCharges + transportationCharges + installationCharges + otherWorkshopCharges);

    const subtotal = roundMoney(normalizedItems.reduce((acc, i) => acc + i.unitPrice * i.quantity, 0));
    const itemDiscountTotal = roundMoney(normalizedItems.reduce((acc, i) => acc + i.discountAmount, 0));
    const discountTotal = roundMoney(itemDiscountTotal + additionalDiscount);

    // Sum of items taxable + additional charges
    const taxableAmount = roundMoney(normalizedItems.reduce((acc, i) => acc + i.taxableAmount, 0) + additionalChargesTotal);

    let cgstTotal = roundMoney(normalizedItems.reduce((acc, i) => acc + i.cgstAmount, 0));
    let sgstTotal = roundMoney(normalizedItems.reduce((acc, i) => acc + i.sgstAmount, 0));
    let igstTotal = roundMoney(normalizedItems.reduce((acc, i) => acc + i.igstAmount, 0));

    // If GST applies to additional charges as well (at workshop standard rate)
    if (isGst && additionalChargesTotal > 0) {
      const extraGstRate = Number(business.defaultGstRate) || 18;
      if (isInterstate) {
        igstTotal = roundMoney(igstTotal + (additionalChargesTotal * extraGstRate) / 100);
      } else {
        const halfRate = extraGstRate / 2;
        cgstTotal = roundMoney(cgstTotal + (additionalChargesTotal * halfRate) / 100);
        sgstTotal = roundMoney(sgstTotal + (additionalChargesTotal * halfRate) / 100);
      }
    }

    const gstTotal = roundMoney(cgstTotal + sgstTotal + igstTotal);
    const grandTotal = roundMoney(Math.max(0, taxableAmount + gstTotal - additionalDiscount));
    const amountInWords = numberToIndianWords(grandTotal);

    // Initial Payment calculation
    const parsedPaid = roundMoney(Math.max(0, Number(initialPaidInput) || 0));
    const amountPaid = Math.min(grandTotal, parsedPaid);
    const balanceDue = roundMoney(Math.max(0, grandTotal - amountPaid));

    let calcPaymentStatus = 'pending';
    if (balanceDue <= 0 && grandTotal > 0) calcPaymentStatus = 'paid';
    else if (amountPaid > 0) calcPaymentStatus = 'partially_paid';

    // Sequential Invoice Number
    const now = new Date();
    const yearMonth = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
    const seq = await getNextSequence(`invoice_${yearMonth}`);
    const invoiceNumber = `VEW-INV-${yearMonth}-${String(seq).padStart(4, '0')}`;

    const paymentHistory = [];
    if (amountPaid > 0) {
      paymentHistory.push({
        date: new Date(),
        amount: amountPaid,
        method: paymentMethod || 'cash',
        transactionId: transactionId || 'POS-DIRECT',
        note: paymentNote || 'Payment received at counter during billing',
        recordedBy: req.user?.name || 'Admin',
      });
    }

    const invoice = await Invoice.create({
      invoiceNumber,
      order: null,
      user: null,
      source: source || 'counter_pos',
      invoiceDate: new Date(),
      dueDate: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000),
      invoiceType: isGst ? (invoiceType || 'tax_invoice') : 'bill_of_supply',
      isGstApplicable: isGst,
      placeOfSupply: customerState,
      placeOfSupplyStateCode: customerStateCode,
      companyDetails: {
        name: business.legalName,
        tagline: business.tagline,
        address: business.address,
        state: business.state,
        stateCode: business.stateCode,
        phone: business.phone,
        email: business.email,
        website: business.website,
        gstin: business.gstin,
        pan: business.pan,
        bankDetails: business.bankDetails,
      },
      customerDetails: {
        name: customerDetails.name.trim(),
        email: (customerDetails.email || '').trim(),
        phone: customerDetails.phone.trim(),
        billingAddress: (customerDetails.billingAddress || customerDetails.address || 'Workshop Counter').trim(),
        shippingAddress: (customerDetails.shippingAddress || customerDetails.address || 'Workshop Counter').trim(),
        pinCode: customerDetails.pinCode || '',
        colony: customerDetails.colony || '',
        village: customerDetails.village || '',
        state: customerState,
        stateCode: customerStateCode,
        gstin: (customerDetails.gstin || '').toUpperCase().trim(),
      },
      items: normalizedItems,
      additionalCharges: {
        labourCharges,
        transportationCharges,
        installationCharges,
        otherWorkshopCharges,
        additionalDiscount,
      },
      priceSummary: {
        subtotal,
        itemDiscountTotal,
        additionalDiscount,
        discountTotal,
        taxableAmount,
        cgstTotal,
        sgstTotal,
        igstTotal,
        gstTotal,
        shippingCharges: transportationCharges,
        additionalChargesTotal,
        roundOff: 0,
        grandTotal,
        amountPaid,
        balanceDue,
        amountInWords,
      },
      paymentDetails: {
        paymentMethod: paymentMethod || 'cash',
        paymentStatus: calcPaymentStatus,
        transactionId: transactionId || '',
        paidAt: calcPaymentStatus === 'paid' ? new Date() : null,
      },
      paymentHistory,
      amountPaid,
      balanceDue,
      notes: notes || '',
      status: calcPaymentStatus === 'paid' ? 'paid' : calcPaymentStatus === 'partially_paid' ? 'partially_paid' : 'issued',
      auditTrail: [
        {
          action: 'BILL_CREATED',
          performedBy: req.user?.name || 'Admin',
          timestamp: new Date(),
          details: { source, grandTotal, amountPaid, balanceDue },
        },
      ],
    });

    return res.status(201).json({
      message: `Bill ${invoice.invoiceNumber} created successfully.`,
      invoice,
    });
  } catch (error) {
    console.error('Create manual invoice error:', error);
    return res.status(400).json({ message: error.message || 'Could not create bill.' });
  }
}

/**
 * Admin: Record payment against an invoice (Advance, Partial, or Balance settlement)
 */
export async function adminRecordInvoicePayment(req, res) {
  try {
    const { id } = req.params;
    const { amount, method = 'cash', transactionId = '', note = '' } = req.body;

    const numAmount = roundMoney(Number(amount) || 0);
    if (numAmount <= 0) {
      return res.status(400).json({ message: 'Payment amount must be greater than zero.' });
    }

    const invoice = await Invoice.findById(id);
    if (!invoice) {
      return res.status(404).json({ message: 'Invoice not found.' });
    }

    // Add entry to payment history
    invoice.paymentHistory.push({
      date: new Date(),
      amount: numAmount,
      method: method || 'cash',
      transactionId: transactionId || '',
      note: note || '',
      recordedBy: req.user?.name || 'Admin',
    });

    // Recalculate total amount paid
    const totalPaid = roundMoney(
      invoice.paymentHistory.reduce((sum, p) => sum + (Number(p.amount) || 0), 0)
    );

    const grandTotal = invoice.priceSummary?.grandTotal || 0;
    const balanceDue = roundMoney(Math.max(0, grandTotal - totalPaid));

    invoice.amountPaid = totalPaid;
    invoice.balanceDue = balanceDue;
    invoice.priceSummary.amountPaid = totalPaid;
    invoice.priceSummary.balanceDue = balanceDue;

    if (balanceDue <= 0) {
      invoice.paymentDetails.paymentStatus = 'paid';
      invoice.paymentDetails.paidAt = new Date();
      invoice.status = 'paid';
    } else {
      invoice.paymentDetails.paymentStatus = 'partially_paid';
      invoice.status = 'partially_paid';
    }

    invoice.auditTrail.push({
      action: 'PAYMENT_RECORDED',
      performedBy: req.user?.name || 'Admin',
      timestamp: new Date(),
      details: { amount: numAmount, method, transactionId, newBalance: balanceDue },
    });

    await invoice.save();

    // If invoice is linked to an Order, sync order payment status
    if (invoice.order && balanceDue <= 0) {
      await Order.findByIdAndUpdate(invoice.order, {
        paymentStatus: 'paid',
        isPaid: true,
        paidAt: new Date(),
      });
    }

    return res.json({
      message: `Payment of ₹${numAmount} recorded successfully.`,
      invoice,
    });
  } catch (error) {
    console.error('Record payment error:', error);
    return res.status(500).json({ message: error.message || 'Could not record payment.' });
  }
}

/**
 * Admin: Issue official GST Credit Note linked to an invoice (without destructive deletion)
 */
export async function adminIssueCreditNote(req, res) {
  try {
    const { id } = req.params;
    const {
      reason = 'sales_return',
      reasonDescription = '',
      items = [],
      refundStatus = 'refunded_cash',
      refundTransactionId = '',
      notes = '',
    } = req.body;

    const invoice = await Invoice.findById(id);
    if (!invoice) {
      return res.status(404).json({ message: 'Invoice not found.' });
    }

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ message: 'Please select items to credit or refund.' });
    }

    const isInterstate =
      (invoice.customerDetails?.state || '').toLowerCase().trim() !==
      (invoice.companyDetails?.state || 'madhya pradesh').toLowerCase().trim();

    // Normalize credited items and compute tax reversals
    let taxableAmount = 0;
    let cgstTotal = 0;
    let sgstTotal = 0;
    let igstTotal = 0;

    const creditedItems = items.map((item) => {
      const qty = Math.max(1, Number(item.quantity) || 1);
      const unitPrice = roundMoney(Number(item.unitPrice) || 0);
      const taxable = roundMoney(unitPrice * qty);
      const gstRate = invoice.isGstApplicable ? (Number(item.gstRate) || 18) : 0;

      let cgst = 0;
      let sgst = 0;
      let igst = 0;

      if (invoice.isGstApplicable) {
        if (isInterstate) {
          igst = roundMoney((taxable * gstRate) / 100);
        } else {
          cgst = roundMoney((taxable * (gstRate / 2)) / 100);
          sgst = roundMoney((taxable * (gstRate / 2)) / 100);
        }
      }

      const total = roundMoney(taxable + cgst + sgst + igst);
      taxableAmount += taxable;
      cgstTotal += cgst;
      sgstTotal += sgst;
      igstTotal += igst;

      return {
        product: item.product || null,
        name: item.name || 'Returned Fabrication Item',
        hsnCode: item.hsnCode || '7308',
        quantity: qty,
        unit: item.unit || 'Nos',
        unitPrice,
        taxableAmount: taxable,
        gstRate,
        cgstAmount: cgst,
        sgstAmount: sgst,
        igstAmount: igst,
        totalAmount: total,
      };
    });

    taxableAmount = roundMoney(taxableAmount);
    cgstTotal = roundMoney(cgstTotal);
    sgstTotal = roundMoney(sgstTotal);
    igstTotal = roundMoney(igstTotal);
    const gstTotal = roundMoney(cgstTotal + sgstTotal + igstTotal);
    const totalCreditAmount = roundMoney(taxableAmount + gstTotal);

    // Sequential Credit Note Number: VEW-CN-YYYYMM-XXXX
    const now = new Date();
    const yearMonth = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
    const seq = await getNextSequence(`credit_note_${yearMonth}`);
    const creditNoteNumber = `VEW-CN-${yearMonth}-${String(seq).padStart(4, '0')}`;

    const creditNote = await CreditNote.create({
      creditNoteNumber,
      creditNoteDate: new Date(),
      originalInvoice: invoice._id,
      originalInvoiceNumber: invoice.invoiceNumber,
      order: invoice.order || null,
      user: invoice.user || null,
      customerDetails: invoice.customerDetails,
      reason,
      reasonDescription,
      items: creditedItems,
      taxableAmount,
      cgstTotal,
      sgstTotal,
      igstTotal,
      gstTotal,
      totalAmount: totalCreditAmount,
      amountInWords: numberToIndianWords(totalCreditAmount),
      refundStatus: refundStatus || 'refunded_cash',
      refundTransactionId: refundTransactionId || '',
      issuedBy: req.user?.name || 'Admin',
      notes,
    });

    // Link credit note to original invoice
    invoice.creditNotes = invoice.creditNotes || [];
    invoice.creditNotes.push({
      creditNoteId: creditNote._id,
      creditNoteNumber: creditNote.creditNoteNumber,
      amount: totalCreditAmount,
      reason,
      date: new Date(),
    });

    invoice.refundedAmount = roundMoney((invoice.refundedAmount || 0) + totalCreditAmount);

    if (invoice.refundedAmount >= invoice.priceSummary.grandTotal) {
      invoice.status = 'refunded';
      invoice.paymentDetails.paymentStatus = 'refunded';
    } else {
      invoice.status = 'partially_refunded';
    }

    invoice.auditTrail.push({
      action: 'CREDIT_NOTE_ISSUED',
      performedBy: req.user?.name || 'Admin',
      timestamp: new Date(),
      details: {
        creditNoteNumber,
        amount: totalCreditAmount,
        reason,
      },
    });

    await invoice.save();

    return res.status(201).json({
      message: `Credit Note ${creditNoteNumber} issued successfully for ₹${totalCreditAmount}.`,
      creditNote,
      invoice,
    });
  } catch (error) {
    console.error('Issue credit note error:', error);
    return res.status(500).json({ message: error.message || 'Could not issue credit note.' });
  }
}

/**
 * Admin: Get all Credit Notes
 */
export async function adminGetCreditNotes(req, res) {
  try {
    const { search = '', page = 1, limit = 20 } = req.query;
    const query = {};

    if (search.trim()) {
      const term = search.trim();
      query.$or = [
        { creditNoteNumber: { $regex: term, $options: 'i' } },
        { originalInvoiceNumber: { $regex: term, $options: 'i' } },
        { 'customerDetails.name': { $regex: term, $options: 'i' } },
        { 'customerDetails.phone': { $regex: term, $options: 'i' } },
      ];
    }

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));

    const [creditNotes, total] = await Promise.all([
      CreditNote.find(query)
        .sort({ creditNoteDate: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .lean(),
      CreditNote.countDocuments(query),
    ]);

    return res.json({
      creditNotes,
      pagination: {
        total,
        page: pageNum,
        pages: Math.ceil(total / limitNum) || 1,
      },
    });
  } catch (error) {
    console.error('Get credit notes error:', error);
    return res.status(500).json({ message: 'Could not fetch credit notes.' });
  }
}

/**
 * Admin: Download Credit Note PDF
 */
export async function adminDownloadCreditNotePDF(req, res) {
  try {
    const { id } = req.params;
    let creditNote = null;

    if (mongoose.Types.ObjectId.isValid(id)) {
      creditNote = await CreditNote.findById(id);
    } else {
      creditNote = await CreditNote.findOne({ creditNoteNumber: id.toUpperCase() });
    }

    if (!creditNote) {
      return res.status(404).json({ message: 'Credit Note not found.' });
    }

    generateCreditNotePDF(creditNote, res);
  } catch (error) {
    console.error('Download credit note PDF error:', error);
    if (!res.headersSent) {
      return res.status(500).json({ message: 'Could not generate credit note PDF.' });
    }
  }
}

/**
 * Admin: Customer Directory & Ledger Overview
 */
export async function adminGetCustomerDirectory(req, res) {
  try {
    const { search = '', page = 1, limit = 50 } = req.query;

    const pipeline = [
      {
        $match: {
          'customerDetails.phone': { $exists: true, $ne: '' },
          status: { $ne: 'cancelled' },
        },
      },
      {
        $group: {
          _id: '$customerDetails.phone',
          name: { $last: '$customerDetails.name' },
          email: { $last: '$customerDetails.email' },
          phone: { $last: '$customerDetails.phone' },
          gstin: { $last: '$customerDetails.gstin' },
          billingAddress: { $last: '$customerDetails.billingAddress' },
          state: { $last: '$customerDetails.state' },
          totalInvoices: { $sum: 1 },
          totalPurchases: { $sum: '$priceSummary.grandTotal' },
          totalPaid: { $sum: '$amountPaid' },
          totalOutstanding: { $sum: '$balanceDue' },
          lastInvoiceDate: { $max: '$invoiceDate' },
        },
      },
      { $sort: { lastInvoiceDate: -1 } },
    ];

    if (search.trim()) {
      const term = search.trim();
      pipeline.unshift({
        $match: {
          $or: [
            { 'customerDetails.name': { $regex: term, $options: 'i' } },
            { 'customerDetails.phone': { $regex: term, $options: 'i' } },
            { 'customerDetails.email': { $regex: term, $options: 'i' } },
            { 'customerDetails.gstin': { $regex: term, $options: 'i' } },
          ],
        },
      });
    }

    const customers = await Invoice.aggregate(pipeline);

    return res.json({
      customers: customers.map((c) => ({
        ...c,
        totalPurchases: roundMoney(c.totalPurchases),
        totalPaid: roundMoney(c.totalPaid),
        totalOutstanding: roundMoney(c.totalOutstanding),
      })),
      total: customers.length,
    });
  } catch (error) {
    console.error('Get customer directory error:', error);
    return res.status(500).json({ message: 'Could not load customer ledger.' });
  }
}

/**
 * Admin: Get specific customer's billing & invoice history
 */
export async function adminGetCustomerBillingHistory(req, res) {
  try {
    const { phone } = req.params;
    if (!phone) {
      return res.status(400).json({ message: 'Customer phone number is required.' });
    }

    const invoices = await Invoice.find({ 'customerDetails.phone': phone })
      .sort({ invoiceDate: -1 })
      .lean();

    return res.json({ invoices });
  } catch (error) {
    console.error('Customer billing history error:', error);
    return res.status(500).json({ message: 'Could not fetch customer history.' });
  }
}

/**
 * Admin: Generate structured Billing & GST Reports (Sales Summary, GSTR-1, Outstanding, CSV export)
 */
export async function adminGetBillingReports(req, res) {
  try {
    const { type = 'sales_summary', startDate, endDate, format = 'json' } = req.query;

    const query = { status: { $ne: 'cancelled' } };
    if (startDate || endDate) {
      query.invoiceDate = {};
      if (startDate) query.invoiceDate.$gte = new Date(startDate);
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        query.invoiceDate.$lte = end;
      }
    }

    const invoices = await Invoice.find(query).sort({ invoiceDate: -1 }).lean();

    if (type === 'gstr1') {
      // B2B (with buyer GSTIN)
      const b2b = [];
      // B2C Large (Inter-state > 2.5L)
      const b2cLarge = [];
      // B2C Small (Others)
      const b2cSmall = [];
      // HSN Summary map
      const hsnMap = {};

      invoices.forEach((inv) => {
        const hasGstin = Boolean(inv.customerDetails?.gstin && inv.customerDetails.gstin.trim());
        const isInterstate = (inv.placeOfSupply || '').toLowerCase() !== (inv.companyDetails?.state || 'madhya pradesh').toLowerCase();
        const gTotal = inv.priceSummary?.grandTotal || 0;

        const row = {
          invoiceNumber: inv.invoiceNumber,
          invoiceDate: inv.invoiceDate ? new Date(inv.invoiceDate).toLocaleDateString('en-IN') : '',
          customerName: inv.customerDetails?.name || '',
          customerGstin: inv.customerDetails?.gstin || '',
          placeOfSupply: inv.placeOfSupply || 'Madhya Pradesh',
          taxableValue: roundMoney(inv.priceSummary?.taxableAmount || 0),
          cgst: roundMoney(inv.priceSummary?.cgstTotal || 0),
          sgst: roundMoney(inv.priceSummary?.sgstTotal || 0),
          igst: roundMoney(inv.priceSummary?.igstTotal || 0),
          totalTax: roundMoney(inv.priceSummary?.gstTotal || 0),
          invoiceValue: roundMoney(gTotal),
        };

        if (hasGstin) {
          b2b.push(row);
        } else if (isInterstate && gTotal > 250000) {
          b2cLarge.push(row);
        } else {
          b2cSmall.push(row);
        }

        // Aggregate HSN
        (inv.items || []).forEach((item) => {
          const hsn = item.hsnCode || '7308';
          if (!hsnMap[hsn]) {
            hsnMap[hsn] = {
              hsnCode: hsn,
              description: item.name || 'Fabrication Goods',
              uqc: item.unit || 'NOS',
              totalQty: 0,
              totalTaxable: 0,
              cgst: 0,
              sgst: 0,
              igst: 0,
              totalTax: 0,
            };
          }
          hsnMap[hsn].totalQty += item.quantity || 1;
          hsnMap[hsn].totalTaxable += item.taxableAmount || 0;
          hsnMap[hsn].cgst += item.cgstAmount || 0;
          hsnMap[hsn].sgst += item.sgstAmount || 0;
          hsnMap[hsn].igst += item.igstAmount || 0;
          hsnMap[hsn].totalTax += (item.cgstAmount || 0) + (item.sgstAmount || 0) + (item.igstAmount || 0);
        });
      });

      const hsnSummary = Object.values(hsnMap).map((h) => ({
        ...h,
        totalTaxable: roundMoney(h.totalTaxable),
        cgst: roundMoney(h.cgst),
        sgst: roundMoney(h.sgst),
        igst: roundMoney(h.igst),
        totalTax: roundMoney(h.totalTax),
      }));

      if (format === 'csv') {
        let csv = 'GSTR-1 Summary Report - Vishwakarma Engineer Workshop\n\n';
        csv += 'TABLE B2B (TAX INVOICES TO REGISTERED DEALERS)\n';
        csv += 'Invoice Number,Invoice Date,Customer Name,GSTIN,Place of Supply,Taxable Amount,CGST,SGST,IGST,Invoice Total\n';
        b2b.forEach((r) => {
          csv += `"${r.invoiceNumber}","${r.invoiceDate}","${r.customerName}","${r.customerGstin}","${r.placeOfSupply}",${r.taxableValue},${r.cgst},${r.sgst},${r.igst},${r.invoiceValue}\n`;
        });
        csv += '\nTABLE B2C (CONSUMER INVOICES)\n';
        csv += 'Invoice Number,Invoice Date,Customer Name,Place of Supply,Taxable Amount,CGST,SGST,IGST,Invoice Total\n';
        b2cSmall.forEach((r) => {
          csv += `"${r.invoiceNumber}","${r.invoiceDate}","${r.customerName}","${r.placeOfSupply}",${r.taxableValue},${r.cgst},${r.sgst},${r.igst},${r.invoiceValue}\n`;
        });
        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', 'attachment; filename="GSTR-1-Report.csv"');
        return res.send(csv);
      }

      return res.json({ b2b, b2cLarge, b2cSmall, hsnSummary });
    }

    // Default: Sales Summary
    const salesSummary = invoices.map((inv) => ({
      invoiceNumber: inv.invoiceNumber,
      invoiceDate: inv.invoiceDate ? new Date(inv.invoiceDate).toLocaleDateString('en-IN') : '',
      customerName: inv.customerDetails?.name || 'Walk-in',
      phone: inv.customerDetails?.phone || '',
      paymentMethod: inv.paymentDetails?.paymentMethod || 'cash',
      paymentStatus: inv.paymentDetails?.paymentStatus || 'pending',
      subtotal: roundMoney(inv.priceSummary?.subtotal || 0),
      discount: roundMoney(inv.priceSummary?.discountTotal || 0),
      taxableAmount: roundMoney(inv.priceSummary?.taxableAmount || 0),
      gstTotal: roundMoney(inv.priceSummary?.gstTotal || 0),
      grandTotal: roundMoney(inv.priceSummary?.grandTotal || 0),
      amountPaid: roundMoney(inv.amountPaid || 0),
      balanceDue: roundMoney(inv.balanceDue || 0),
      source: inv.source || 'online_store',
    }));

    if (format === 'csv') {
      let csv = 'Invoice Number,Date,Customer,Phone,Method,Status,Taxable,GST,Grand Total,Paid,Balance,Source\n';
      salesSummary.forEach((r) => {
        csv += `"${r.invoiceNumber}","${r.invoiceDate}","${r.customerName}","${r.phone}","${r.paymentMethod}","${r.paymentStatus}",${r.taxableAmount},${r.gstTotal},${r.grandTotal},${r.amountPaid},${r.balanceDue},"${r.source}"\n`;
      });
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename="Billing-Sales-Report.csv"');
      return res.send(csv);
    }

    return res.json({ report: salesSummary });
  } catch (error) {
    console.error('Get billing reports error:', error);
    return res.status(500).json({ message: 'Could not generate billing report.' });
  }
}

/**
 * Get Business & Workshop GST Settings
 */
export async function getBusinessSettings(_req, res) {
  try {
    const settings = await BusinessSettings.getSettings();
    return res.json(settings);
  } catch (error) {
    console.error('Get business settings error:', error);
    return res.status(500).json({ message: 'Could not fetch settings.' });
  }
}

/**
 * Update Business & Workshop GST Settings (Admin Only)
 */
export async function updateBusinessSettings(req, res) {
  try {
    const settings = await BusinessSettings.getSettings();
    const allowedFields = [
      'legalName',
      'tradeName',
      'tagline',
      'address',
      'city',
      'state',
      'stateCode',
      'pinCode',
      'phone',
      'email',
      'website',
      'gstRegistered',
      'gstin',
      'pan',
      'defaultInvoiceType',
      'defaultGstRate',
      'bankDetails',
      'invoiceTerms',
      'authorizedSignatoryName',
      'authorizedSignatoryDesignation',
    ];

    allowedFields.forEach((field) => {
      if (req.body[field] !== undefined) {
        settings[field] = req.body[field];
      }
    });

    await settings.save();
    return res.json({ message: 'Workshop billing settings updated successfully.', settings });
  } catch (error) {
    console.error('Update business settings error:', error);
    return res.status(500).json({ message: 'Could not update settings.' });
  }
}

/**
 * Admin: Share Invoice via WhatsApp or Email
 */
export async function adminShareInvoice(req, res) {
  try {
    const { id } = req.params;
    const { channel = 'whatsapp' } = req.body;

    const invoice = await Invoice.findById(id);
    if (!invoice) {
      return res.status(404).json({ message: 'Invoice not found.' });
    }

    const custPhone = String(invoice.customerDetails?.phone || '').replace(/\D/g, '');
    const gTotal = invoice.priceSummary?.grandTotal || 0;
    const balDue = invoice.balanceDue || 0;

    const text = encodeURIComponent(
      `Hello ${invoice.customerDetails?.name || 'Customer'},\n\nHere is your bill from *Vishwakarma Engineer Workshop*:\n` +
      `📄 Invoice No: ${invoice.invoiceNumber}\n` +
      `💰 Grand Total: ₹${gTotal}\n` +
      `💳 Status: ${(invoice.paymentDetails?.paymentStatus || 'pending').toUpperCase()}\n` +
      `${balDue > 0 ? `⚠️ Balance Due: ₹${balDue}\n` : '✅ Fully Paid\n'}` +
      `\nThank you for choosing Vishwakarma Engineer Workshop!`
    );

    const whatsappUrl = `https://api.whatsapp.com/send?phone=91${custPhone}&text=${text}`;

    return res.json({
      message: 'Share link generated.',
      whatsappUrl,
    });
  } catch (error) {
    console.error('Share invoice error:', error);
    return res.status(500).json({ message: 'Could not share invoice.' });
  }
}

/**
 * Admin: Generate invoice manually for an order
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
 * Admin: Batch generate missing invoices for existing eligible orders
 */
export async function adminGenerateMissingInvoices(req, res) {
  try {
    const existingInvoices = await Invoice.find().select('order').lean();
    const invoicedOrderIds = new Set(existingInvoices.filter((i) => i.order).map((i) => String(i.order)));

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
