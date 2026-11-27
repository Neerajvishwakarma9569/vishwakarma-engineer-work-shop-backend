import mongoose from 'mongoose';

const purchaseSchema = new mongoose.Schema({
  date: { type: Date, required: true },
  quantity: { type: Number, required: true, min: 0.001 },
  unitCost: { type: Number, required: true, min: 0 },
  totalCost: { type: Number, required: true, min: 0 },
  supplier: { type: String, trim: true, maxlength: 180, default: '' },
  invoiceOrBill: { type: String, trim: true, maxlength: 180, default: '' },
  note: { type: String, trim: true, maxlength: 500, default: '' },
  recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });

const usageSchema = new mongoose.Schema({
  date: { type: Date, required: true },
  quantity: { type: Number, required: true, min: 0.001 },
  usedFor: { type: String, trim: true, maxlength: 180, default: '' },
  projectOrOrder: { type: String, trim: true, maxlength: 180, default: '' },
  note: { type: String, trim: true, maxlength: 500, default: '' },
  recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });

const materialInventorySchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 180 },
  materialType: { type: String, required: true, trim: true, maxlength: 180 },
  company: { type: String, trim: true, maxlength: 180, default: '' },
  sizeOrSpecification: { type: String, trim: true, maxlength: 180, default: '' },
  unit: { type: String, required: true, trim: true, maxlength: 30 },
  purchasedQuantity: { type: Number, required: true, min: 0, default: 0 },
  usedQuantity: { type: Number, required: true, min: 0, default: 0 },
  remainingQuantity: { type: Number, required: true, min: 0, default: 0 },
  purchaseCost: { type: Number, required: true, min: 0, default: 0 },
  purchases: { type: [purchaseSchema], default: [] },
  usages: { type: [usageSchema], default: [] },
}, { timestamps: true });

materialInventorySchema.index({ name: 1, materialType: 1, company: 1, sizeOrSpecification: 1 }, { unique: true });

export default mongoose.model('MaterialInventory', materialInventorySchema);
