import mongoose from 'mongoose';

const productShareSchema = new mongoose.Schema(
  {
    product: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product',
      required: true,
      index: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    userName: {
      type: String,
      default: 'Guest Visitor',
      trim: true,
    },
    userEmail: {
      type: String,
      default: '',
      trim: true,
      lowercase: true,
    },
    userPhone: {
      type: String,
      default: '',
      trim: true,
    },
    userRole: {
      type: String,
      enum: ['customer', 'admin', 'worker', 'guest'],
      default: 'guest',
    },
    platform: {
      type: String,
      enum: [
        'whatsapp',
        'facebook',
        'twitter',
        'telegram',
        'linkedin',
        'copy_link',
        'native_share',
        'email',
        'other',
      ],
      default: 'copy_link',
      index: true,
    },
    sharedUrl: {
      type: String,
      default: '',
      trim: true,
    },
    ipAddress: {
      type: String,
      default: '',
    },
    userAgent: {
      type: String,
      default: '',
    },
    referrer: {
      type: String,
      default: '',
    },
  },
  {
    timestamps: true,
  }
);

// Indexes for high-performance analytics queries
productShareSchema.index({ createdAt: -1 });
productShareSchema.index({ product: 1, platform: 1 });
productShareSchema.index({ user: 1, createdAt: -1 });

export default mongoose.model('ProductShare', productShareSchema);
