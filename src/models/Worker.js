import mongoose from 'mongoose';

const workerSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  phone: { type: String, required: true, trim: true, maxlength: 30 },
  address: { type: String, trim: true, maxlength: 300, default: '' },
  alternatePhone: { type: String, trim: true, maxlength: 30, default: '' },
  emergencyContactName: { type: String, trim: true, maxlength: 120, default: '' },
  emergencyContactPhone: { type: String, trim: true, maxlength: 30, default: '' },
  jobTitle: { type: String, required: true, trim: true, maxlength: 100 },
  upiId: { type: String, trim: true, maxlength: 120, default: '' },
  profileImageUrl: { type: String, trim: true, default: '' },
  profileImagePublicId: { type: String, select: false },
  upiQrUrl: { type: String, trim: true, default: '' },
  upiQrPublicId: { type: String, select: false },
  monthlySalary: { type: Number, min: 0.01 },
  salaryEffectiveMonth: {
    type: String,
    match: /^\d{4}-(0[1-9]|1[0-2])$/,
  },
  dailyWage: { type: Number, min: 0.01, select: false },
}, { timestamps: true });

export default mongoose.model('Worker', workerSchema);
