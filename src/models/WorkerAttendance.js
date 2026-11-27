import mongoose from 'mongoose';

const workerAttendanceSchema = new mongoose.Schema({
  worker: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Worker',
    required: true,
  },
  workDate: { type: Date, required: true },
  status: {
    type: String,
    enum: ['present', 'absent', 'half-day'],
    required: true,
  },
  dailyWage: { type: Number, min: 0.01, select: false },
  markedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
}, { timestamps: true });

workerAttendanceSchema.index({ worker: 1, workDate: 1 }, { unique: true });
workerAttendanceSchema.index({ workDate: 1, status: 1 });

export default mongoose.model('WorkerAttendance', workerAttendanceSchema);
