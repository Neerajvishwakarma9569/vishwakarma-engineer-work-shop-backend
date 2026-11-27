import mongoose from 'mongoose';

const refundSchema = new mongoose.Schema(
  {
    refundId: {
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
    cancellationRequest: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'CancellationRequest',
      default: null,
      index: true,
    },
    returnRequest: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ReturnRequest',
      default: null,
      index: true,
    },
    amount: {
      type: Number,
      required: true,
      min: 0.01,
    },
    currency: {
      type: String,
      default: 'INR',
    },
    paymentMethod: {
      type: String,
      enum: ['online', 'offline', 'cash-on-delivery'],
      default: 'online',
    },
    razorpayPaymentId: {
      type: String,
      default: null,
      index: true,
    },
    razorpayRefundId: {
      type: String,
      default: null,
      index: true,
    },
    status: {
      type: String,
      enum: [
        'Refund Requested',
        'Refund Approved',
        'Refund Processing',
        'Refund Completed',
        'Refund Failed',
        'Refund Rejected',
      ],
      default: 'Refund Requested',
      index: true,
    },
    type: {
      type: String,
      enum: ['full', 'partial'],
      default: 'full',
    },
    idempotencyKey: {
      type: String,
      unique: true,
      sparse: true,
    },
    failureReason: {
      type: String,
      trim: true,
      default: '',
    },
    adminRemarks: {
      type: String,
      trim: true,
      default: '',
    },
    processedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    processedAt: {
      type: Date,
      default: null,
    },
    rawGatewayResponse: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Auto-generate human-friendly unique refund ID before validation if missing
refundSchema.pre('validate', function (next) {
  if (!this.refundId) {
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const rand = Math.floor(1000 + Math.random() * 9000);
    this.refundId = `REF-${today}-${rand}`;
  }
  next();
});

export default mongoose.model('Refund', refundSchema);
