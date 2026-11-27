import mongoose from 'mongoose';

const workerPaymentSchema = new mongoose.Schema({
  worker: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Worker',
    required: true,
  },
  monthKey: {
    type: String,
    required: true,
    match: /^\d{4}-(0[1-9]|1[0-2])$/,
  },
  amount: { type: Number, required: true, min: 0.01 },
  paidAt: { type: Date, required: true },
  method: {
    type: String,
    enum: ['cash', 'upi', 'bank-transfer'],
    required: true,
  },
  referenceId: { type: String, trim: true, maxlength: 120, default: '' },
  note: { type: String, trim: true, maxlength: 300, default: '' },
  recordedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
}, { timestamps: true });

workerPaymentSchema.index({ monthKey: 1, paidAt: -1, worker: 1 });

export default mongoose.model('WorkerPayment', workerPaymentSchema);
