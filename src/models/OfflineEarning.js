import mongoose from 'mongoose';

const offlineMaterialSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  quantity: { type: Number, required: true, min: 0 },
  unit: { type: String, trim: true, maxlength: 30, default: '' },
  cost: { type: Number, required: true, min: 0 },
}, { _id: false });

const offlinePaymentSchema = new mongoose.Schema({
  amount: { type: Number, required: true, min: 0.01 },
  type: { type: String, enum: ['advance', 'balance'], required: true },
  paidAt: { type: Date, required: true, default: Date.now },
  receivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  receivedByName: { type: String, trim: true, default: '' },
  note: { type: String, trim: true, maxlength: 250, default: '' },
}, { _id: false });

const offlineEarningSchema = new mongoose.Schema({
  saleDate: { type: Date, required: true },
  productName: { type: String, required: true, trim: true, maxlength: 180 },
  customerName: { type: String, trim: true, maxlength: 180, default: '' },
  phone: { type: String, trim: true, maxlength: 30, default: '' },
  secondaryPhone: { type: String, trim: true, maxlength: 30, default: '' },
  customerEmail: { type: String, trim: true, lowercase: true, maxlength: 254, default: '' },
  customerAddress: { type: String, trim: true, maxlength: 500, default: '' },
  deliveryDate: { type: Date, default: null },
  height: { type: String, trim: true, maxlength: 60, default: '' },
  width: { type: String, trim: true, maxlength: 60, default: '' },
  deliveryStatus: {
    type: String,
    enum: ['pending', 'in-progress', 'ready', 'delivered'],
    default: 'pending',
  },
  quantity: { type: Number, required: true, min: 1 },
  saleAmount: { type: Number, min: 0, default: null },
  advancePaid: { type: Number, min: 0, default: 0 },
  paymentStatus: {
    type: String,
    enum: ['untracked', 'pending', 'partial', 'paid'],
    default: 'untracked',
  },
  paymentHistory: { type: [offlinePaymentSchema], default: [] },
  materials: { type: [offlineMaterialSchema], default: [] },
  materialCost: { type: Number, required: true, min: 0, default: 0 },
  labourCost: { type: Number, required: true, min: 0, default: 0 },
  otherCost: { type: Number, required: true, min: 0, default: 0 },
  cashReceived: { type: Number, required: true, min: 0 },
  profit: { type: Number, required: true },
  note: { type: String, trim: true, maxlength: 500, default: '' },
  recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true },
});

offlineEarningSchema.virtual('balanceDue').get(function getBalanceDue() {
  if (this.saleAmount === null || this.saleAmount === undefined) return null;
  return Math.max(0, Math.round((this.saleAmount - this.cashReceived + Number.EPSILON) * 100) / 100);
});

offlineEarningSchema.index({ saleDate: -1, createdAt: -1 });

export default mongoose.model('OfflineEarning', offlineEarningSchema);
