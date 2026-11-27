import mongoose from 'mongoose';
import Quotation from '../models/Quotation.js';
import Order from '../models/Order.js';
import User from '../models/User.js';
import { getNextSequence } from '../models/Counter.js';
import { numberToIndianWords } from '../utils/numberToWords.js';
import { generateQuotationPDF } from '../utils/pdfQuotationGenerator.js';
import { generateInvoiceForOrder } from './invoiceController.js';

const roundMoney = (val) => Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;

/**
 * Admin: Create a new custom quotation / estimate
 */
export async function createQuotation(req, res) {
  try {
    const {
      customer,
      validUntil,
      items,
      notes,
      terms,
    } = req.body;

    if (!customer?.name || !customer?.phone) {
      return res.status(400).json({ message: 'Customer name and phone number are required.' });
    }

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ message: 'At least one item is required in the quotation.' });
    }

    // Generate unique sequential quotation number: VEW-QUO-YYYYMM-XXXX
    const now = new Date();
    const yearMonth = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
    const seq = await getNextSequence(`quotation_${yearMonth}`);
    const quotationNumber = `VEW-QUO-${yearMonth}-${String(seq).padStart(4, '0')}`;

    // Normalize items
    let materialSubtotal = 0;
    let labourSubtotal = 0;
    let subtotal = 0;
    let discountTotal = 0;
    let taxableTotal = 0;
    let taxTotal = 0;

    const normalizedItems = items.map((item) => {
      const qty = Number(item.quantity) || 1;
      const rate = roundMoney(Number(item.unitPrice) || 0);
      const matCost = roundMoney(Number(item.materialCost) || 0);
      const labCost = roundMoney(Number(item.labourCost) || 0);
      const disc = roundMoney(Number(item.discount) || 0);
      const taxRate = Number(item.taxRate) || 18;

      const lineGross = roundMoney(rate * qty);
      const lineTaxable = roundMoney(Math.max(0, lineGross - disc));
      const lineTax = roundMoney((lineTaxable * taxRate) / 100);
      const lineTotal = roundMoney(lineTaxable + lineTax);

      materialSubtotal += matCost * qty;
      labourSubtotal += labCost * qty;
      subtotal += lineGross;
      discountTotal += disc;
      taxableTotal += lineTaxable;
      taxTotal += lineTax;

      return {
        itemType: item.itemType || 'custom_fabrication',
        product: item.product || null,
        title: String(item.title || 'Custom Fabrication').trim(),
        description: String(item.description || '').trim(),
        materialSpecification: String(item.materialSpecification || '').trim(),
        quantity: qty,
        unit: item.unit || 'Unit',
        unitPrice: rate,
        materialCost: matCost,
        labourCost: labCost,
        discount: disc,
        taxRate,
        total: lineTotal,
      };
    });

    const estimatedTotal = roundMoney(taxableTotal + taxTotal);
    const amountInWords = numberToIndianWords(estimatedTotal);

    const quotation = await Quotation.create({
      quotationNumber,
      customer: {
        name: customer.name.trim(),
        phone: customer.phone.trim(),
        email: customer.email?.toLowerCase().trim() || '',
        address: customer.address?.trim() || '',
        city: customer.city?.trim() || '',
        state: customer.state?.trim() || 'Madhya Pradesh',
        pinCode: customer.pinCode?.trim() || '',
      },
      quotationDate: new Date(),
      validUntil: validUntil ? new Date(validUntil) : new Date(Date.now() + 15 * 24 * 60 * 60 * 1000),
      items: normalizedItems,
      pricingSummary: {
        materialSubtotal: roundMoney(materialSubtotal),
        labourSubtotal: roundMoney(labourSubtotal),
        subtotal: roundMoney(subtotal),
        discount: roundMoney(discountTotal),
        taxableAmount: roundMoney(taxableTotal),
        taxAmount: roundMoney(taxTotal),
        estimatedTotal,
        amountInWords,
      },
      status: 'draft',
      notes: notes || undefined,
      terms: terms || undefined,
      createdBy: req.user._id,
    });

    return res.status(201).json({
      message: `Quotation ${quotation.quotationNumber} created successfully.`,
      quotation,
    });
  } catch (error) {
    console.error('Create quotation error:', error);
    return res.status(500).json({ message: 'Could not create quotation.' });
  }
}

/**
 * Admin: List all quotations with search, status filters & pagination
 */
export async function getQuotations(req, res) {
  try {
    const { search = '', status = 'all', sort = 'latest', page = 1, limit = 20 } = req.query;

    const query = {};
    if (status !== 'all') query.status = status;

    if (search.trim()) {
      const term = search.trim();
      query.$or = [
        { quotationNumber: { $regex: term, $options: 'i' } },
        { 'customer.name': { $regex: term, $options: 'i' } },
        { 'customer.phone': { $regex: term, $options: 'i' } },
        { 'customer.email': { $regex: term, $options: 'i' } },
      ];
    }

    let sortOption = { quotationDate: -1 };
    if (sort === 'oldest') sortOption = { quotationDate: 1 };
    else if (sort === 'highest') sortOption = { 'pricingSummary.estimatedTotal': -1 };
    else if (sort === 'lowest') sortOption = { 'pricingSummary.estimatedTotal': 1 };

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));

    const [quotations, totalMatching, allQuotations] = await Promise.all([
      Quotation.find(query)
        .sort(sortOption)
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .populate('createdBy', 'name email')
        .populate('convertedOrder', 'status totalAmount')
        .lean(),
      Quotation.countDocuments(query),
      Quotation.find().select('status pricingSummary').lean(),
    ]);

    const totalEstimateValue = allQuotations.reduce((sum, q) => sum + (q.pricingSummary?.estimatedTotal || 0), 0);

    return res.json({
      quotations,
      summary: {
        totalQuotations: allQuotations.length,
        totalEstimateValue: roundMoney(totalEstimateValue),
        draftCount: allQuotations.filter((q) => q.status === 'draft').length,
        sentCount: allQuotations.filter((q) => q.status === 'sent').length,
        acceptedCount: allQuotations.filter((q) => q.status === 'accepted').length,
        convertedCount: allQuotations.filter((q) => q.status === 'converted_to_order').length,
      },
      pagination: {
        total: totalMatching,
        page: pageNum,
        pages: Math.ceil(totalMatching / limitNum) || 1,
      },
    });
  } catch (error) {
    console.error('Get quotations error:', error);
    return res.status(500).json({ message: 'Could not fetch quotations.' });
  }
}

/**
 * Get quotation by ID
 */
export async function getQuotationById(req, res) {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid quotation ID.' });
    }

    const quotation = await Quotation.findById(id)
      .populate('createdBy', 'name email')
      .populate('convertedOrder')
      .lean();

    if (!quotation) {
      return res.status(404).json({ message: 'Quotation not found.' });
    }

    return res.json(quotation);
  } catch (error) {
    console.error('Get quotation by ID error:', error);
    return res.status(500).json({ message: 'Could not fetch quotation.' });
  }
}

/**
 * Stream / Download Quotation PDF
 */
export async function downloadQuotationPDF(req, res) {
  try {
    const rawId = req.params.id || req.params.quotationId || req.query.id;
    if (!rawId) {
      return res.status(400).json({ message: 'Quotation ID is required.' });
    }
    const id = String(rawId).trim();
    let quotation = null;

    if (mongoose.Types.ObjectId.isValid(id)) {
      quotation = await Quotation.findById(id);
    } else {
      quotation = await Quotation.findOne({ quotationNumber: id.toUpperCase() });
    }

    if (!quotation) {
      return res.status(404).json({ message: 'Quotation not found.' });
    }

    generateQuotationPDF(quotation, res);
  } catch (error) {
    console.error('Download quotation PDF error:', error);
    if (!res.headersSent) {
      return res.status(500).json({ message: 'Could not generate quotation PDF.' });
    }
  }
}

/**
 * Admin: Update quotation status or details
 */
export async function updateQuotation(req, res) {
  try {
    const { id } = req.params;
    const { status, notes, validUntil } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid quotation ID.' });
    }

    const quotation = await Quotation.findById(id);
    if (!quotation) {
      return res.status(404).json({ message: 'Quotation not found.' });
    }

    if (status) quotation.status = status;
    if (notes !== undefined) quotation.notes = notes;
    if (validUntil) quotation.validUntil = new Date(validUntil);

    await quotation.save();
    return res.json({ message: 'Quotation updated successfully.', quotation });
  } catch (error) {
    console.error('Update quotation error:', error);
    return res.status(500).json({ message: 'Could not update quotation.' });
  }
}

/**
 * Admin: Convert an accepted Quotation into a confirmed Workshop Order!
 */
export async function convertQuotationToOrder(req, res) {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid quotation ID.' });
    }

    const quotation = await Quotation.findById(id);
    if (!quotation) {
      return res.status(404).json({ message: 'Quotation not found.' });
    }

    if (quotation.status === 'converted_to_order' && quotation.convertedOrder) {
      return res.status(400).json({
        message: 'This quotation has already been converted to an order.',
        orderId: quotation.convertedOrder,
      });
    }

    // Find or link a user account for the customer, or assign to admin user
    let customerUser = await User.findOne({
      $or: [
        { email: quotation.customer.email },
        { phone: quotation.customer.phone },
      ],
    });

    if (!customerUser) {
      customerUser = req.user; // link to managing admin if customer not registered
    }

    // Convert quotation items to Order items format
    const orderItems = quotation.items.map((item) => ({
      product: item.product || new mongoose.Types.ObjectId(), // fallback ID for custom fabrication
      name: item.title,
      description: item.description || item.materialSpecification || 'Custom Fabrication Work',
      category: 'Custom Fabrication',
      image: '',
      price: item.unitPrice,
      quantity: item.quantity,
      discountPercent: item.discount > 0 ? roundMoney((item.discount / (item.unitPrice * item.quantity)) * 100) : 0,
      discountAmount: item.discount,
    }));

    const pSum = quotation.pricingSummary;

    // Create Order
    const order = await Order.create({
      user: customerUser._id,
      items: orderItems,
      totalAmount: pSum.estimatedTotal,
      subtotalAmount: pSum.subtotal,
      discountAmount: pSum.discount,
      gstAmount: pSum.taxAmount,
      deliveryAmount: 0,
      phone: quotation.customer.phone,
      customerName: quotation.customer.name,
      pinCode: quotation.customer.pinCode || '464221',
      colony: quotation.customer.city || '',
      village: '',
      address: quotation.customer.address || `${quotation.customer.city}, ${quotation.customer.state}`,
      status: 'confirmed',
      paymentMethod: 'offline',
      paymentStatus: 'pending',
      trackingHistory: [
        {
          status: 'confirmed',
          message: `Order created from accepted Quotation #${quotation.quotationNumber}.`,
          updatedBy: req.user._id,
          updatedByName: req.user.name,
          updatedAt: new Date(),
        },
      ],
    });

    // Update quotation status
    quotation.status = 'converted_to_order';
    quotation.convertedOrder = order._id;
    await quotation.save();

    // Automatically generate invoice for the converted order!
    let invoice = null;
    try {
      invoice = await generateInvoiceForOrder(order._id, req.user);
    } catch (invErr) {
      console.error('Invoice auto-generation for converted quotation failed:', invErr);
    }

    return res.status(201).json({
      message: `Quotation #${quotation.quotationNumber} successfully converted to Order #${String(order._id).slice(-6).toUpperCase()}!`,
      order,
      invoice,
    });
  } catch (error) {
    console.error('Convert quotation to order error:', error);
    return res.status(500).json({ message: 'Could not convert quotation to order.' });
  }
}

/**
 * Admin: Delete quotation
 */
export async function deleteQuotation(req, res) {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid quotation ID.' });
    }

    await Quotation.findByIdAndDelete(id);
    return res.json({ message: 'Quotation deleted successfully.' });
  } catch (error) {
    console.error('Delete quotation error:', error);
    return res.status(500).json({ message: 'Could not delete quotation.' });
  }
}
