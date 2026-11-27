
import mongoose from 'mongoose';

const cancellationSchema = new mongoose.Schema({
  cancelledAt: { type: Date, required: true },
  cancelledBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  cancelledByName: { type: String, required: true, trim: true },
  cancelledByEmail: { type: String, required: true, trim: true, lowercase: true },
  cancelledByRole: {
    type: String,
    enum: ['customer', 'admin'],
    default: 'customer',
  },
}, { _id: false });

const trackingStatuses = [
  'pending',
  'confirmed',
  'in-progress',
  'shipped',
  'out-for-delivery',
  'delivered',
  'completed',
  'cancelled',
];

const trackingHistorySchema = new mongoose.Schema({
  status: {
    type: String,
    enum: trackingStatuses,
    required: true,
  },
  message: { type: String, trim: true, maxlength: 500, default: '' },
  updatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
  updatedByName: { type: String, trim: true, default: 'Workshop' },
  updatedAt: { type: Date, default: Date.now },
  trackingNumber: { type: String, trim: true, default: '' },
  expectedDelivery: { type: Date, default: null },
}, { _id: false });

const refundSchema = new mongoose.Schema({
  status: {
    type: String,
    enum: ['not-required', 'processing', 'initiated', 'processed', 'failed', 'manual-required'],
    default: 'not-required',
  },
  amount: { type: Number, min: 0, default: 0 },
  razorpayRefundId: { type: String, default: null },
  initiatedAt: { type: Date, default: null },
  processedAt: { type: Date, default: null },
  failureMessage: { type: String, trim: true, default: '' },
}, { _id: false });

const orderArchiveSchema = new mongoose.Schema({
  archivedAt: { type: Date, required: true },
  deletedBy: {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, trim: true, lowercase: true },
  },
  customerSnapshot: {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    name: { type: String, trim: true, default: '' },
    email: { type: String, trim: true, lowercase: true, default: '' },
    profileImageUrl: { type: String, trim: true, default: '' },
    phone: { type: String, trim: true, default: '' },
    pinCode: { type: String, trim: true, default: '' },
    colony: { type: String, trim: true, default: '' },
    village: { type: String, trim: true, default: '' },
    address: { type: String, trim: true, default: '' },
  },
}, { _id: false });

const orderSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },

  items: [{
    product: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product',
      required: true
    },
    name: String,
    description: String,
    category: String,
    image: String,
    price: Number,
    costPrice: {
      type: Number,
      min: 0,
      default: null,
    },
    heightCm: { type: Number, min: 0, default: null },
    widthCm: { type: Number, min: 0, default: null },
    usedMaterials: { type: [String], default: [] },
    discountPercent: { type: Number, min: 0, max: 100, default: 0 },
    discountAmount: { type: Number, min: 0, default: 0 },
    quantity: {
      type: Number,
      min: 1,
      required: true
    },
  }],

  totalAmount: {
    type: Number,
    required: true
  },

  subtotalAmount: { type: Number, min: 0, required: true, default: 0 },
  discountAmount: { type: Number, min: 0, default: 0 },
  gstAmount: { type: Number, min: 0, required: true, default: 0 },
  deliveryAmount: { type: Number, min: 0, required: true, default: 0 },

  paymentMethod: {
    type: String,
    enum: ['online', 'offline', 'cash-on-delivery'],
    default: 'offline',
  },

  phone: {
    type: String,
    required: true
  },

  customerName: { type: String, required: true, trim: true, maxlength: 180, default: '' },
  pinCode: { type: String, required: true, trim: true, maxlength: 12, default: '' },
  colony: { type: String, trim: true, maxlength: 180, default: '' },
  village: { type: String, trim: true, maxlength: 180, default: '' },

  address: {
    type: String,
    required: true
  },

  status: {
    type: String,
    enum: trackingStatuses,
    default: 'pending'
  },

  trackingNumber: { type: String, trim: true, maxlength: 100, default: '' },
  expectedDelivery: { type: Date, default: null },
  trackingHistory: { type: [trackingHistorySchema], default: [] },

  cancellation: {
    type: cancellationSchema,
    default: undefined,
  },

  refund: {
    type: refundSchema,
    default: () => ({}),
  },

  archive: {
    type: orderArchiveSchema,
    default: undefined,
  },

  // Razorpay Payment Fields
  paymentStatus: {
    type: String,
    enum: ['pending', 'paid', 'failed'],
    default: 'pending'
  },

  razorpayOrderId: {
    type: String,
    default: null
  },

  razorpayPaymentId: {
    type: String,
    default: null
  },

}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true },
});

orderSchema.virtual('orderStatus')
  .get(function getOrderStatus() {
    return this.status;
  })
  .set(function setOrderStatus(value) {
    this.status = value;
  });

export default mongoose.model('Order', orderSchema);
