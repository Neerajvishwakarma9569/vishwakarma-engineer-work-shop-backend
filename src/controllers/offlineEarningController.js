import mongoose from 'mongoose';
import OfflineEarning from '../models/OfflineEarning.js';

function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function parseDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : date;
}

function getPaymentStatus(saleAmount, amountPaid) {
  if (amountPaid >= saleAmount) return 'paid';
  return amountPaid > 0 ? 'partial' : 'pending';
}

export async function listOfflineEarnings(req, res) {
  try {
    const records = await OfflineEarning.find()
      .sort({ saleDate: -1, createdAt: -1 })
      .populate('recordedBy', 'name email');
    const summary = records.reduce((totals, record) => {
      totals.cashReceived += record.cashReceived;
      totals.balanceDue += record.balanceDue || 0;
      totals.totalCost += record.materialCost + record.labourCost + record.otherCost;
      totals.profit += record.profit;
      return totals;
    }, { cashReceived: 0, balanceDue: 0, totalCost: 0, profit: 0 });
    return res.json({
      records,
      summary: {
        entries: records.length,
        cashReceived: roundMoney(summary.cashReceived),
        balanceDue: roundMoney(summary.balanceDue),
        totalCost: roundMoney(summary.totalCost),
        profit: roundMoney(summary.profit),
      },
    });
  } catch (error) {
    console.error('List offline earnings error:', error);
    return res.status(500).json({ message: 'Could not load offline earnings.' });
  }
}

export async function createOfflineEarning(req, res) {
  try {
    const saleDate = parseDate(req.body.saleDate);
    const productName = String(req.body.productName || '').trim();
    const customerName = String(req.body.customerName || '').trim();
    const phone = String(req.body.phone || '').trim();
    const secondaryPhone = String(req.body.secondaryPhone || '').trim();
    const customerEmail = String(req.body.customerEmail || '').trim().toLowerCase();
    const customerAddress = String(req.body.customerAddress || '').trim();
    const quantity = Number(req.body.quantity);
    const labourCost = Number(req.body.labourCost || 0);
    const otherCost = Number(req.body.otherCost || 0);
    const tracksPayments = req.body.saleAmount !== undefined && req.body.saleAmount !== '';
    const saleAmount = tracksPayments ? Number(req.body.saleAmount) : null;
    const advancePaid = tracksPayments ? Number(req.body.advancePaid || 0) : 0;
    const cashReceived = tracksPayments ? advancePaid : Number(req.body.cashReceived);
    const materialsInput = Array.isArray(req.body.materials) ? req.body.materials : [];

    if (!saleDate || !productName || !Number.isInteger(quantity) || quantity < 1 ||
        !Number.isFinite(cashReceived) || cashReceived < 0 ||
        !Number.isFinite(labourCost) || labourCost < 0 ||
        !Number.isFinite(otherCost) || otherCost < 0) {
      return res.status(400).json({ message: 'Enter a valid date, product, quantity and cash received.' });
    }
    if (tracksPayments &&
        (!Number.isFinite(saleAmount) || saleAmount <= 0 ||
         !Number.isFinite(advancePaid) || advancePaid < 0 || advancePaid > saleAmount)) {
      return res.status(400).json({ message: 'Enter a valid product price and an advance between zero and the total price.' });
    }
    if (tracksPayments && (!customerName || !phone)) {
      return res.status(400).json({ message: 'Customer name and primary phone are required for client payment tracking.' });
    }
    if (
      customerName.length > 180 ||
      phone.length > 30 ||
      secondaryPhone.length > 30 ||
      customerEmail.length > 254 ||
      customerAddress.length > 500
    ) {
      return res.status(400).json({ message: 'Customer information exceeds the allowed length.' });
    }
    if (customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) {
      return res.status(400).json({ message: 'Enter a valid customer email address.' });
    }
    if (saleDate > new Date()) {
      return res.status(400).json({ message: 'Sale date cannot be in the future.' });
    }

    const materials = [];
    let materialCost = 0;
    for (const material of materialsInput) {
      const name = String(material.name || '').trim();
      const unit = String(material.unit || '').trim();
      const materialQuantity = Number(material.quantity);
      const cost = Number(material.cost);
      if (!name || !Number.isFinite(materialQuantity) || materialQuantity < 0 ||
          !Number.isFinite(cost) || cost < 0) {
        return res.status(400).json({ message: 'Enter valid name, quantity and cost for every material.' });
      }
      if (materialQuantity === 0 && cost === 0) continue;
      materials.push({ name, quantity: materialQuantity, unit, cost });
      materialCost += cost;
    }

    materialCost = roundMoney(materialCost);
    const totalCost = roundMoney(materialCost + labourCost + otherCost);
    const profit = roundMoney(cashReceived - totalCost);
    const roundedSaleAmount = tracksPayments ? roundMoney(saleAmount) : null;
    const roundedAdvance = tracksPayments ? roundMoney(advancePaid) : 0;
    const paymentStatus = tracksPayments
      ? getPaymentStatus(roundedSaleAmount, roundedAdvance)
      : 'untracked';

    const record = await OfflineEarning.create({
      saleDate,
      productName,
      customerName,
      phone,
      secondaryPhone,
      customerEmail,
      customerAddress,
      quantity,
      saleAmount: roundedSaleAmount,
      advancePaid: roundedAdvance,
      paymentStatus,
      paymentHistory: roundedAdvance > 0 ? [{
        amount: roundedAdvance,
        type: 'advance',
        paidAt: new Date(),
        receivedBy: req.user._id,
        receivedByName: req.user.name,
      }] : [],
      materials,
      materialCost,
      labourCost: roundMoney(labourCost),
      otherCost: roundMoney(otherCost),
      cashReceived: roundMoney(cashReceived),
      profit,
      note: String(req.body.note || '').trim(),
      recordedBy: req.user._id,
    });
    return res.status(201).json({
      message: tracksPayments
        ? 'Offline client sale and payment details recorded.'
        : 'Offline earning recorded.',
      record,
    });
  } catch (error) {
    console.error('Create offline earning error:', error);
    return res.status(500).json({ message: 'Could not save offline earning.' });
  }
}

export async function addOfflinePayment(req, res) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'Invalid offline client record ID.' });
    }

    const amount = roundMoney(Number(req.body.amount));
    const note = String(req.body.note || '').trim();
    if (!Number.isFinite(amount) || amount <= 0 || note.length > 250) {
      return res.status(400).json({ message: 'Enter a valid payment amount and a note of 250 characters or fewer.' });
    }

    const existing = await OfflineEarning.findById(req.params.id);
    if (!existing) return res.status(404).json({ message: 'Offline client record not found.' });
    if (existing.saleAmount === null || existing.saleAmount === undefined) {
      return res.status(409).json({ message: 'This older record does not have a total client price for payment tracking.' });
    }
    const balanceDue = roundMoney(existing.balanceDue || 0);
    if (existing.paymentStatus === 'paid' || balanceDue <= 0) {
      return res.status(409).json({ message: 'This client has already completed payment.' });
    }
    if (amount > balanceDue) {
      return res.status(400).json({ message: `Payment cannot exceed the remaining balance of ₹${balanceDue}.` });
    }

    const cashReceived = roundMoney(existing.cashReceived + amount);
    const paymentStatus = getPaymentStatus(existing.saleAmount, cashReceived);
    const totalCost = roundMoney(existing.materialCost + existing.labourCost + existing.otherCost);
    const record = await OfflineEarning.findOneAndUpdate(
      {
        _id: existing._id,
        cashReceived: existing.cashReceived,
        paymentStatus: existing.paymentStatus,
      },
      {
        $set: {
          cashReceived,
          paymentStatus,
          profit: roundMoney(cashReceived - totalCost),
        },
        $push: {
          paymentHistory: {
            amount,
            type: 'balance',
            paidAt: new Date(),
            receivedBy: req.user._id,
            receivedByName: req.user.name,
            note,
          },
        },
      },
      { new: true, runValidators: true },
    );
    if (!record) {
      return res.status(409).json({ message: 'This record was updated by another admin. Reload and try again.' });
    }

    return res.json({
      message: paymentStatus === 'paid'
        ? 'Payment received successfully. The client has paid in full.'
        : `Payment received. Remaining balance: ₹${record.balanceDue}.`,
      record,
    });
  } catch (error) {
    console.error('Add offline client payment error:', error);
    return res.status(500).json({ message: 'Could not record this client payment.' });
  }
}

export async function deleteOfflineEarning(req, res) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'Invalid offline earning ID.' });
    }
    const existing = await OfflineEarning.findById(req.params.id);
    if (!existing) return res.status(404).json({ message: 'Offline earning record not found.' });
    if (existing.saleAmount !== null &&
        existing.saleAmount !== undefined &&
        existing.paymentStatus !== 'paid') {
      return res.status(409).json({
        message: 'Client details can be deleted only after the full payment is received.',
        balanceDue: existing.balanceDue,
      });
    }
    const record = await OfflineEarning.findByIdAndDelete(req.params.id);
    if (!record) return res.status(404).json({ message: 'Offline earning record not found.' });
    return res.json({ message: 'Offline earning record deleted.' });
  } catch (error) {
    console.error('Delete offline earning error:', error);
    return res.status(500).json({ message: 'Could not delete offline earning record.' });
  }
}
