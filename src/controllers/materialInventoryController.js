import mongoose from 'mongoose';
import MaterialInventory from '../models/MaterialInventory.js';

function roundQuantity(value) {
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function parseDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : date;
}

function normalizedItem(reqBody) {
  return {
    name: String(reqBody.name || '').trim(),
    materialType: String(reqBody.materialType || '').trim(),
    company: String(reqBody.company || '').trim(),
    sizeOrSpecification: String(reqBody.sizeOrSpecification || '').trim(),
    unit: String(reqBody.unit || '').trim(),
  };
}

export async function listMaterials(req, res) {
  try {
    const records = await MaterialInventory.find()
      .sort({ remainingQuantity: -1, name: 1 })
      .populate('purchases.recordedBy', 'name email')
      .populate('usages.recordedBy', 'name email');
    const summary = records.reduce((totals, record) => {
      totals.materials += 1;
      totals.purchasedQuantity += record.purchasedQuantity;
      totals.usedQuantity += record.usedQuantity;
      totals.remainingQuantity += record.remainingQuantity;
      totals.purchaseCost += record.purchaseCost;
      return totals;
    }, { materials: 0, purchasedQuantity: 0, usedQuantity: 0, remainingQuantity: 0, purchaseCost: 0 });
    return res.json({ records, summary });
  } catch (error) {
    console.error('List material inventory error:', error);
    return res.status(500).json({ message: 'Could not load material inventory.' });
  }
}

export async function purchaseMaterial(req, res) {
  try {
    const item = normalizedItem(req.body);
    const quantity = Number(req.body.quantity);
    const unitCost = Number(req.body.unitCost);
    const date = parseDate(req.body.date);
    if (!item.name || !item.materialType || !item.unit || !date ||
        !Number.isFinite(quantity) || quantity <= 0 ||
        !Number.isFinite(unitCost) || unitCost < 0) {
      return res.status(400).json({ message: 'Enter material name, type, unit, valid date, quantity and purchase cost.' });
    }
    if (date > new Date()) return res.status(400).json({ message: 'Purchase date cannot be in the future.' });

    const totalCost = roundMoney(quantity * unitCost);
    let record = await MaterialInventory.findOne(item);
    if (!record) record = new MaterialInventory(item);

    record.purchases.push({
      date,
      quantity: roundQuantity(quantity),
      unitCost: roundMoney(unitCost),
      totalCost,
      supplier: String(req.body.supplier || '').trim(),
      invoiceOrBill: String(req.body.invoiceOrBill || '').trim(),
      note: String(req.body.note || '').trim(),
      recordedBy: req.user._id,
    });
    record.purchasedQuantity = roundQuantity(record.purchasedQuantity + quantity);
    record.remainingQuantity = roundQuantity(record.remainingQuantity + quantity);
    record.purchaseCost = roundMoney(record.purchaseCost + totalCost);
    await record.save();
    return res.status(201).json({ message: 'Material purchase added.', record });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: 'A matching material already exists.' });
    console.error('Purchase material error:', error);
    return res.status(500).json({ message: 'Could not save material purchase.' });
  }
}

export async function useMaterial(req, res) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'Invalid material ID.' });
    }
    const quantity = Number(req.body.quantity);
    const date = parseDate(req.body.date);
    if (!date || !Number.isFinite(quantity) || quantity <= 0) {
      return res.status(400).json({ message: 'Enter a valid date and quantity.' });
    }
    if (date > new Date()) return res.status(400).json({ message: 'Usage date cannot be in the future.' });

    const record = await MaterialInventory.findById(req.params.id);
    if (!record) return res.status(404).json({ message: 'Material not found.' });
    if (roundQuantity(quantity) > record.remainingQuantity) {
      return res.status(400).json({
        message: `Only ${record.remainingQuantity} ${record.unit} remaining.`,
      });
    }

    record.usages.push({
      date,
      quantity: roundQuantity(quantity),
      usedFor: String(req.body.usedFor || '').trim(),
      projectOrOrder: String(req.body.projectOrOrder || '').trim(),
      note: String(req.body.note || '').trim(),
      recordedBy: req.user._id,
    });
    record.usedQuantity = roundQuantity(record.usedQuantity + quantity);
    record.remainingQuantity = roundQuantity(record.remainingQuantity - quantity);
    await record.save();
    return res.json({ message: 'Material usage recorded.', record });
  } catch (error) {
    console.error('Use material error:', error);
    return res.status(500).json({ message: 'Could not record material usage.' });
  }
}
