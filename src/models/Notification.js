import mongoose from 'mongoose';

const notificationSchema = new mongoose.Schema(
  {
    recipient: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    forRole: {
      type: String,
      enum: ['admin', 'customer', 'worker'],
      default: 'admin',
      index: true,
    },
    type: {
      type: String,
      enum: [
        'cancellation_requested',
        'cancellation_updated',
        'return_requested',
        'return_updated',
        'refund_processed',
        'refund_failed',
        'order_status',
        'general',
      ],
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    message: {
      type: String,
      required: true,
      trim: true,
    },
    data: {
      orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
      requestId: { type: String, default: '' },
      customerName: { type: String, default: '' },
      customerEmail: { type: String, default: '' },
      productName: { type: String, default: '' },
      amount: { type: Number, default: 0 },
      status: { type: String, default: '' },
      link: { type: String, default: '' },
    },
    read: {
      type: Boolean,
      default: false,
      index: true,
    },
    readAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

export default mongoose.model('Notification', notificationSchema);
