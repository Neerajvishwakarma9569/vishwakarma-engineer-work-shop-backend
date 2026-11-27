import mongoose from 'mongoose';

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  phone: { type: String, trim: true, default: '', index: true },
  password: { type: String, required: true, minlength: 6 },
  profileImageUrl: { type: String, trim: true, default: '' },
  profileImagePublicId: { type: String, select: false },
  role: { type: String, enum: ['user', 'admin', 'worker'], default: 'user' },
  workerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Worker',
    default: undefined,
  },
  passwordResetOtpHash: { type: String, default: undefined, select: false },
  passwordResetExpires: { type: Date, default: undefined, select: false },
  passwordResetAttempts: { type: Number, default: 0, select: false },
  twoFactorOtpHash: { type: String, default: undefined, select: false },
  twoFactorOtpExpires: { type: Date, default: undefined, select: false },
  cart: { type: Array, default: [] },
}, { timestamps: true });

userSchema.index({ workerId: 1 }, { unique: true, sparse: true });

export default mongoose.model('User', userSchema);
