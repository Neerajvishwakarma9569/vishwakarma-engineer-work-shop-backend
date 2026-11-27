import mongoose from 'mongoose';

const workerPayrollSchema = new mongoose.Schema({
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
  salaryAmount: { type: Number, required: true, min: 0.01 },
}, { timestamps: true });

workerPayrollSchema.index({ monthKey: 1, worker: 1 }, { unique: true });

export default mongoose.model('WorkerPayroll', workerPayrollSchema);
