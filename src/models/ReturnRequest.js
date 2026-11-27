import mongoose from 'mongoose';

const returnRequestSchema = new mongoose.Schema(
  {
    requestId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    order: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Order',
      required: true,
      index: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    customerName: {
      type: String,
      required: true,
      trim: true,
    },
    customerEmail: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    customerPhone: {
      type: String,
      required: true,
      trim: true,
    },
    item: {
      product: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Product',
        required: true,
      },
      name: { type: String, required: true },
      image: { type: String, default: '' },
      price: { type: Number, required: true, min: 0 },
      quantity: { type: Number, required: true, min: 1 },
      itemTotal: { type: Number, required: true, min: 0 },
      isCustom: { type: Boolean, default: false },
    },
    reason: {
      type: String,
      enum: [
        'Damaged Product',
        'Defective Product',
        'Wrong Product Received',
        'Missing Parts',
        'Product Not as Described',
        'Other',
      ],
      required: true,
    },
    description: {
      type: String,
      required: true,
      trim: true,
      maxlength: 2000,
    },
    proofImages: [
      {
        type: String,
        trim: true,
      },
    ],
    status: {
      type: String,
      enum: [
        'Return Requested',
        'Under Review',
        'Approved',
        'Rejected',
        'Return Completed',
        'Refund Processed',
      ],
      default: 'Return Requested',
      index: true,
    },
    rejectionReason: {
      type: String,
      trim: true,
      default: '',
    },
    adminNotes: {
      type: String,
      trim: true,
      default: '',
    },
    paymentMethod: {
      type: String,
      default: 'online',
    },
    paymentId: {
      type: String,
      default: null,
    },
    refundAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    refund: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Refund',
      default: null,
    },
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
    timeline: [
      {
        status: { type: String, required: true },
        message: { type: String, default: '' },
        updatedBy: { type: String, default: 'System' },
        updatedAt: { type: Date, default: Date.now },
      },
    ],
  },
  {
    timestamps: true,
  }
);

// Auto-generate unique request ID before validation if missing
returnRequestSchema.pre('validate', function (next) {
  if (!this.requestId) {
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const rand = Math.floor(1000 + Math.random() * 9000);
    this.requestId = `RET-${today}-${rand}`;
  }
  next();
});

export default mongoose.model('ReturnRequest', returnRequestSchema);
