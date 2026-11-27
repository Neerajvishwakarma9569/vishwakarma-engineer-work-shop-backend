import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import Worker from '../models/Worker.js';
import WorkerAttendance from '../models/WorkerAttendance.js';
import WorkerPayroll from '../models/WorkerPayroll.js';
import WorkerPayment from '../models/WorkerPayment.js';
import User from '../models/User.js';
import cloudinary from '../config/cloudinary.js';
import { uploadMedia } from '../utils/uploadImage.js';

const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
const attendanceStatuses = ['present', 'absent', 'half-day'];
const paymentMethods = ['cash', 'upi', 'bank-transfer'];
const imageLimit = 5 * 1024 * 1024;

function parseDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value
    ? null
    : date;
}

function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function getMonthRange(monthKey) {
  const [year, month] = monthKey.split('-').map(Number);
  return {
    start: new Date(Date.UTC(year, month - 1, 1)),
    end: new Date(Date.UTC(year, month, 1)),
  };
}

function getCurrentMonthKey() {
  const parts = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(new Date());
  const year = parts.find(({ type }) => type === 'year')?.value;
  const month = parts.find(({ type }) => type === 'month')?.value;
  return `${year}-${month}`;
}

function getTodayKey() {
  const parts = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const year = parts.find(({ type }) => type === 'year')?.value;
  const month = parts.find(({ type }) => type === 'month')?.value;
  const day = parts.find(({ type }) => type === 'day')?.value;
  return `${year}-${month}-${day}`;
}

function getNextMonthKey(monthKey) {
  const [year, month] = monthKey.split('-').map(Number);
  const next = new Date(Date.UTC(year, month, 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}`;
}

function validationMessage(error) {
  return error.name === 'ValidationError'
    ? Object.values(error.errors).map(({ message }) => message).join(' ')
    : null;
}

async function removeWorkerImage(publicId) {
  if (!publicId) return;
  try {
    await cloudinary.uploader.destroy(publicId, { resource_type: 'image' });
  } catch (error) {
    console.error(`Could not remove worker image ${publicId}:`, error);
  }
}

async function ensurePayrollSnapshot(worker, monthKey, currentMonth) {
  if (!Number.isFinite(worker.monthlySalary) || worker.monthlySalary <= 0) {
    return null;
  }
  try {
    await WorkerPayroll.updateOne(
      { worker: worker._id, monthKey },
      { $setOnInsert: { worker: worker._id, monthKey, salaryAmount: worker.monthlySalary } },
      { upsert: true },
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  return WorkerPayroll.findOne({ worker: worker._id, monthKey }).lean();
}

function summarizeWorkerMonth(worker, payroll, attendance, payments, currentMonth) {
  const presentDays = attendance.filter(({ status }) => status === 'present').length;
  const halfDays = attendance.filter(({ status }) => status === 'half-day').length;
  const absentDays = attendance.filter(({ status }) => status === 'absent').length;
  const totalMarkedDays = presentDays + halfDays + absentDays;
  const effectivePresent = presentDays + (halfDays * 0.5);
  const accuracyPercentage = totalMarkedDays > 0
    ? Math.round((effectivePresent / totalMarkedDays) * 1000) / 10
    : 100;

  const salaryConfigured = Boolean(payroll);
  const earned = salaryConfigured ? roundMoney(payroll.salaryAmount) : null;
  const paid = roundMoney(payments.reduce((total, payment) => total + payment.amount, 0));
  return {
    ...worker,
    salaryEffectiveMonth: worker.salaryEffectiveMonth || currentMonth,
    payroll: payroll || null,
    attendance: attendance.map((record) => ({
      ...record,
      workDate: record.workDate.toISOString().slice(0, 10),
    })),
    payments: payments.map((payment) => ({
      ...payment,
      paidAt: payment.paidAt.toISOString().slice(0, 10),
    })),
    summary: {
      presentDays,
      halfDays,
      absentDays,
      totalMarkedDays,
      workedDays: presentDays + halfDays / 2,
      accuracyPercentage,
      salaryConfigured,
      earned,
      paid,
      balance: salaryConfigured ? roundMoney(earned - paid) : null,
    },
  };
}

export async function listWorkers(req, res) {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');

    const currentMonth = getCurrentMonthKey();
    const monthKey = req.query.month || currentMonth;
    if (!monthPattern.test(monthKey)) {
      return res.status(400).json({ message: 'Month must use YYYY-MM format.' });
    }
    if (monthKey > currentMonth) {
      return res.status(400).json({ message: 'Payroll records can only be opened for the current or a past month.' });
    }

    const range = getMonthRange(monthKey);
    const day = req.query.date ? parseDay(req.query.date) : null;
    if (req.query.date && (!day || req.query.date.slice(0, 7) !== monthKey)) {
      return res.status(400).json({ message: 'Attendance date must be valid and within the selected month.' });
    }

    const workers = await Worker.find().sort({ name: 1 }).lean();
    const [attendance, payments, accounts] = await Promise.all([
      WorkerAttendance.find({ workDate: { $gte: range.start, $lt: range.end } })
        .sort({ workDate: 1 })
        .lean(),
      WorkerPayment.find({ monthKey }).sort({ paidAt: -1 }).lean(),
      User.find({ role: 'worker', workerId: { $in: workers.map(({ _id }) => _id) } })
        .select('email workerId')
        .lean(),
    ]);

    await Promise.all(workers.map((worker) => ensurePayrollSnapshot(worker, monthKey, currentMonth)));
    const payrollsForMonth = await WorkerPayroll.find({ monthKey }).lean();
    const payrollByWorker = new Map(payrollsForMonth.map((payroll) => [String(payroll.worker), payroll]));
    const accountByWorker = new Map(accounts.map((account) => [String(account.workerId), account]));
    const attendanceByWorker = new Map();
    for (const record of attendance) {
      const key = String(record.worker);
      if (!attendanceByWorker.has(key)) attendanceByWorker.set(key, []);
      attendanceByWorker.get(key).push(record);
    }

    const paymentsByWorker = new Map();
    for (const payment of payments) {
      const key = String(payment.worker);
      if (!paymentsByWorker.has(key)) paymentsByWorker.set(key, []);
      paymentsByWorker.get(key).push(payment);
    }

    const workerSummaries = workers.map((worker) => {
      const workerId = String(worker._id);
      return {
        ...summarizeWorkerMonth(
          worker,
          payrollByWorker.get(workerId),
          attendanceByWorker.get(workerId) || [],
          paymentsByWorker.get(workerId) || [],
          currentMonth,
        ),
        loginEmail: accountByWorker.get(workerId)?.email || null,
      };
    });

    const attendanceOnSelectedDay = day
      ? attendance.filter(({ workDate }) => workDate.getTime() === day.getTime())
      : [];
    const selectedDayCounts = attendanceOnSelectedDay.reduce((counts, record) => {
      counts[record.status] += 1;
      return counts;
    }, { present: 0, absent: 0, 'half-day': 0 });
    const salaryConfiguredWorkers = workerSummaries.filter((worker) => worker.summary.salaryConfigured);
    const earned = roundMoney(salaryConfiguredWorkers.reduce((total, worker) => total + worker.summary.earned, 0));
    const paid = roundMoney(workerSummaries.reduce((total, worker) => total + worker.summary.paid, 0));
    const balance = roundMoney(salaryConfiguredWorkers.reduce((total, worker) => total + worker.summary.balance, 0));

    return res.json({
      month: monthKey,
      date: req.query.date || null,
      workers: workerSummaries,
      summary: {
        workers: workers.length,
        salaryUnsetWorkers: workers.length - salaryConfiguredWorkers.length,
        present: selectedDayCounts.present,
        absent: selectedDayCounts.absent,
        halfDay: selectedDayCounts['half-day'],
        unmarked: workers.length - attendanceOnSelectedDay.length,
        earned,
        paid,
        balance,
      },
    });
  } catch (error) {
    console.error('List workers error:', error);
    return res.status(500).json({ message: 'Could not load worker records.' });
  }
}

export async function workerDashboard(req, res) {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');

    const currentMonth = getCurrentMonthKey();
    const monthKey = req.query.month || currentMonth;
    if (!monthPattern.test(monthKey) || monthKey > currentMonth) {
      return res.status(400).json({ message: 'Choose the current or a past month in YYYY-MM format.' });
    }

    const worker = await Worker.findById(req.user.workerId).lean();
    if (!worker) return res.status(404).json({ message: 'Worker profile not found. Contact the administrator.' });
    const range = getMonthRange(monthKey);
    const [payroll, attendance, payments] = await Promise.all([
      ensurePayrollSnapshot(worker, monthKey, currentMonth),
      WorkerAttendance.find({
        worker: worker._id,
        workDate: { $gte: range.start, $lt: range.end },
      }).sort({ workDate: 1 }).lean(),
      WorkerPayment.find({ worker: worker._id, monthKey }).sort({ paidAt: -1 }).lean(),
    ]);

    const workerSummary = summarizeWorkerMonth(
      worker,
      payroll,
      attendance,
      payments,
      currentMonth,
    );
    const publicWorker = {
      _id: workerSummary._id,
      name: workerSummary.name,
      phone: workerSummary.phone,
      jobTitle: workerSummary.jobTitle,
      address: workerSummary.address || '',
      alternatePhone: workerSummary.alternatePhone || '',
      emergencyContactName: workerSummary.emergencyContactName || '',
      emergencyContactPhone: workerSummary.emergencyContactPhone || '',
      upiId: workerSummary.upiId || '',
      profileImageUrl: workerSummary.profileImageUrl,
      attendance: workerSummary.attendance,
      payments: workerSummary.payments,
      summary: workerSummary.summary,
    };

    return res.json({
      month: monthKey,
      worker: publicWorker,
    });
  } catch (error) {
    console.error('Worker dashboard error:', error);
    return res.status(500).json({ message: 'Could not load worker dashboard.' });
  }
}

export async function createWorker(req, res) {
  try {
    const {
      name, phone, address = '', alternatePhone = '',
      emergencyContactName = '', emergencyContactPhone = '',
      jobTitle, upiId = '', monthlySalary, email, password,
    } = req.body;
    const salary = Number(monthlySalary);
    if (!name?.trim() || !phone?.trim() || !jobTitle?.trim() ||
      !Number.isFinite(salary) || salary <= 0) {
      return res.status(400).json({
        message: 'Worker name, phone, job title, and a positive monthly salary are required.',
      });
    }

    const hasAccountDetails = Boolean(email?.trim() || password);
    const normalizedEmail = email?.toLowerCase().trim();
    if (hasAccountDetails) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail || '') ||
        typeof password !== 'string' || password.length < 6) {
        return res.status(400).json({
          message: 'Provide a valid email and a password of at least 6 characters for the worker login account.',
        });
      }
      if (await User.findOne({ email: normalizedEmail })) {
        return res.status(409).json({ message: 'That email already belongs to an account. Use a different worker email.' });
      }
    }

    const workerId = new mongoose.Types.ObjectId();
    let worker;
    try {
      worker = await Worker.create({
        _id: workerId,
        name: name.trim(),
        phone: phone.trim(),
        address: address.trim(),
        alternatePhone: alternatePhone.trim(),
        emergencyContactName: emergencyContactName.trim(),
        emergencyContactPhone: emergencyContactPhone.trim(),
        jobTitle: jobTitle.trim(),
        upiId: upiId.trim(),
        monthlySalary: salary,
        salaryEffectiveMonth: getCurrentMonthKey(),
      });
      if (hasAccountDetails) {
        await User.create({
          name: worker.name,
          email: normalizedEmail,
          password: await bcrypt.hash(password, 12),
          role: 'worker',
          workerId: worker._id,
        });
      }
    } catch (error) {
      if (worker) await Worker.deleteOne({ _id: worker._id });
      if (error.code === 11000) {
        return res.status(409).json({ message: 'That email or worker login is already in use.' });
      }
      throw error;
    }

    return res.status(201).json({
      message: hasAccountDetails
        ? 'Worker profile and login account created successfully.'
        : 'Worker profile created successfully.',
      worker: { ...worker.toObject(), loginEmail: hasAccountDetails ? normalizedEmail : null },
    });
  } catch (error) {
    console.error('Create worker error:', error);
    const message = validationMessage(error);
    return res.status(message ? 400 : 500).json({
      message: message || 'Could not create worker.',
    });
  }
}

export async function updateWorkerProfile(req, res) {
  let uploadedProfile;
  let uploadedQr;
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'Invalid worker ID.' });
    }

    const profileFile = req.files?.profileImage?.[0];
    const qrFile = req.files?.upiQr?.[0];
    if (profileFile?.size > imageLimit || qrFile?.size > imageLimit) {
      return res.status(400).json({ message: 'Profile and QR images must each be 5 MB or smaller.' });
    }

    const worker = await Worker.findById(req.params.id)
      .select('+profileImagePublicId +upiQrPublicId');
    if (!worker) return res.status(404).json({ message: 'Worker not found.' });

    const fields = [
      ['name', 120],
      ['jobTitle', 100],
      ['phone', 30],
      ['address', 300],
      ['alternatePhone', 30],
      ['emergencyContactName', 120],
      ['emergencyContactPhone', 30],
      ['upiId', 120],
    ];
    for (const [field, maxLength] of fields) {
      if (req.body[field] !== undefined) {
        if (typeof req.body[field] !== 'string' || req.body[field].length > maxLength) {
          return res.status(400).json({ message: `Invalid ${field} value.` });
        }
        worker[field] = req.body[field].trim();
      }
    }
    if (!profileFile && !qrFile && fields.every(([field]) => req.body[field] === undefined)) {
      return res.status(400).json({ message: 'Provide worker details or an image to update.' });
    }

    const oldProfilePublicId = worker.profileImagePublicId;
    const oldQrPublicId = worker.upiQrPublicId;
    try {
      if (profileFile) {
        uploadedProfile = await uploadMedia(
          profileFile.buffer,
          'image',
          'vishwakarma-workshop/workers/profiles',
        );
        worker.profileImageUrl = uploadedProfile.secure_url;
        worker.profileImagePublicId = uploadedProfile.public_id;
      }
      if (qrFile) {
        uploadedQr = await uploadMedia(
          qrFile.buffer,
          'image',
          'vishwakarma-workshop/workers/upi-qr',
        );
        worker.upiQrUrl = uploadedQr.secure_url;
        worker.upiQrPublicId = uploadedQr.public_id;
      }
      await worker.save();

      // Sync linked user account details if present
      const userAccount = await User.findOne({ workerId: worker._id });
      if (userAccount) {
        if (req.body.name) userAccount.name = worker.name;
        if (req.body.phone) userAccount.phone = worker.phone;
        if (req.body.email && typeof req.body.email === 'string' && req.body.email.trim()) {
          userAccount.email = req.body.email.trim().toLowerCase();
        }
        if (uploadedProfile?.secure_url) {
          userAccount.profileImageUrl = uploadedProfile.secure_url;
        }
        await userAccount.save();
      }
    } catch (error) {
      await Promise.all([
        removeWorkerImage(uploadedProfile?.public_id),
        removeWorkerImage(uploadedQr?.public_id),
      ]);
      throw error;
    }

    await Promise.all([
      profileFile ? removeWorkerImage(oldProfilePublicId) : Promise.resolve(),
      qrFile ? removeWorkerImage(oldQrPublicId) : Promise.resolve(),
    ]);

    return res.json({
      message: 'Worker profile details saved.',
      worker: {
        ...worker.toObject(),
        profileImagePublicId: undefined,
        upiQrPublicId: undefined,
      },
    });
  } catch (error) {
    console.error('Update worker profile error:', error);
    const message = validationMessage(error);
    return res.status(message ? 400 : 500).json({
      message: message || 'Could not save worker profile details.',
    });
  }
}

export async function createWorkerAccount(req, res) {
  try {
    const normalizedEmail = req.body.email?.toLowerCase().trim();
    const { password } = req.body;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail || '') ||
      typeof password !== 'string' || password.length < 6) {
      return res.status(400).json({
        message: 'Enter a valid email and a password of at least 6 characters.',
      });
    }
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'Invalid worker ID.' });
    }

    const worker = await Worker.findById(req.params.id);
    if (!worker) return res.status(404).json({ message: 'Worker not found.' });
    if (await User.findOne({ workerId: worker._id })) {
      return res.status(409).json({ message: 'This worker already has a login account.' });
    }
    if (await User.findOne({ email: normalizedEmail })) {
      return res.status(409).json({ message: 'That email already belongs to an account. Use a different worker email.' });
    }

    await User.create({
      name: worker.name,
      email: normalizedEmail,
      password: await bcrypt.hash(password, 12),
      role: 'worker',
      workerId: worker._id,
    });
    return res.status(201).json({
      message: 'Worker login account created.',
      email: normalizedEmail,
    });
  } catch (error) {
    console.error('Create worker account error:', error);
    if (error.code === 11000) {
      return res.status(409).json({ message: 'That email or worker login is already in use.' });
    }
    const message = validationMessage(error);
    return res.status(message ? 400 : 500).json({
      message: message || 'Could not create worker login account.',
    });
  }
}

export async function updateWorkerSalary(req, res) {
  try {
    const monthlySalary = Number(req.body.monthlySalary);
    if (!Number.isFinite(monthlySalary) || monthlySalary <= 0) {
      return res.status(400).json({ message: 'Enter a positive monthly salary.' });
    }
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'Invalid worker ID.' });
    }

    const worker = await Worker.findById(req.params.id);
    if (!worker) return res.status(404).json({ message: 'Worker not found.' });
    const currentMonth = getCurrentMonthKey();
    worker.monthlySalary = monthlySalary;
    worker.salaryEffectiveMonth = currentMonth;
    await worker.save();

    // Immediately update current month payroll snapshot so worker dashboard updates immediately
    await WorkerPayroll.findOneAndUpdate(
      { worker: worker._id, monthKey: currentMonth },
      { $set: { salaryAmount: monthlySalary } },
      { upsert: true, new: true }
    );

    return res.json({
      message: `Monthly salary updated to ₹${monthlySalary}.`,
      worker,
      effectiveMonth: currentMonth,
    });
  } catch (error) {
    console.error('Update worker salary error:', error);
    const message = validationMessage(error);
    return res.status(message ? 400 : 500).json({
      message: message || 'Could not update monthly salary.',
    });
  }
}

export async function deleteWorker(req, res) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'Invalid worker ID.' });
    }

    const worker = await Worker.findById(req.params.id)
      .select('+profileImagePublicId +upiQrPublicId');
    if (!worker) return res.status(404).json({ message: 'Worker not found.' });

    await User.deleteMany({ workerId: worker._id });
    await WorkerAttendance.deleteMany({ worker: worker._id });
    await WorkerPayment.deleteMany({ worker: worker._id });
    await WorkerPayroll.deleteMany({ worker: worker._id });
    await Worker.deleteOne({ _id: worker._id });
    await Promise.all([
      removeWorkerImage(worker.profileImagePublicId),
      removeWorkerImage(worker.upiQrPublicId),
    ]);
    return res.json({ message: 'Worker and associated payroll, attendance, and payment history deleted.' });
  } catch (error) {
    console.error('Delete worker error:', error);
    return res.status(500).json({
      message: 'Worker deletion did not finish. The worker is retained; retry the deletion.',
    });
  }
}

export async function markAttendance(req, res) {
  try {
    const { workDate: dateValue, status } = req.body;
    const workDate = parseDay(dateValue);
    if (!workDate || !attendanceStatuses.includes(status)) {
      return res.status(400).json({ message: 'Choose a valid date and attendance status.' });
    }
    const currentMonth = getCurrentMonthKey();
    if (dateValue.slice(0, 7) > currentMonth) {
      return res.status(400).json({ message: 'Attendance cannot be marked for a future month.' });
    }
    if (dateValue > getTodayKey()) {
      return res.status(400).json({ message: 'Attendance cannot be marked for a future date.' });
    }
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'Invalid worker ID.' });
    }

    const worker = await Worker.findById(req.params.id);
    if (!worker) return res.status(404).json({ message: 'Worker not found.' });

    let attendance;
    try {
      attendance = await WorkerAttendance.findOneAndUpdate(
        { worker: worker._id, workDate },
        {
          $set: { status, markedBy: req.user._id },
          $setOnInsert: { worker: worker._id, workDate },
        },
        { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true },
      );
    } catch (error) {
      if (error.code !== 11000) throw error;
      attendance = await WorkerAttendance.findOneAndUpdate(
        { worker: worker._id, workDate },
        { $set: { status, markedBy: req.user._id } },
        { new: true, runValidators: true },
      );
      if (!attendance) throw error;
    }
    return res.json({ message: 'Attendance saved.', attendance });
  } catch (error) {
    console.error('Mark attendance error:', error);
    return res.status(500).json({ message: 'Could not save attendance.' });
  }
}

export async function recordPayment(req, res) {
  try {
    const {
      month, amount, paidAt: paidAtValue, method, referenceId = '', note = '',
    } = req.body;
    const numericAmount = Number(amount);
    const paidAt = parseDay(paidAtValue);
    if (!monthPattern.test(month || '') || !Number.isFinite(numericAmount) || numericAmount <= 0 ||
      !paidAt || !paymentMethods.includes(method) ||
      typeof referenceId !== 'string' || referenceId.length > 120 ||
      typeof note !== 'string') {
      return res.status(400).json({ message: 'Enter a valid month, positive amount, payment date, and method.' });
    }
    if (method !== 'cash' && !referenceId.trim()) {
      return res.status(400).json({ message: 'Enter the UPI transaction ID or bank UTR/reference.' });
    }
    if (!monthPattern.test(month) || paidAtValue.slice(0, 7) !== month) {
      return res.status(400).json({ message: 'Payment date must belong to the selected payroll month.' });
    }
    if (month > getCurrentMonthKey()) {
      return res.status(400).json({ message: 'Payments cannot be recorded for a future month.' });
    }
    if (paidAtValue > getTodayKey()) {
      return res.status(400).json({ message: 'Payment date cannot be in the future.' });
    }
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'Invalid worker ID.' });
    }

    const worker = await Worker.findById(req.params.id);
    if (!worker) return res.status(404).json({ message: 'Worker not found.' });

    const payment = await WorkerPayment.create({
      worker: worker._id,
      monthKey: month,
      amount: numericAmount,
      paidAt,
      method,
      referenceId: referenceId.trim(),
      note: note.trim(),
      recordedBy: req.user._id,
    });
    return res.status(201).json({ message: 'Payment recorded.', payment });
  } catch (error) {
    console.error('Record worker payment error:', error);
    const message = validationMessage(error);
    return res.status(message ? 400 : 500).json({
      message: message || 'Could not record payment.',
    });
  }
}

export async function getWorkerAttendanceSheet(req, res) {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');

    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid worker ID.' });
    }

    const worker = await Worker.findById(id).lean();
    if (!worker) {
      return res.status(404).json({ message: 'Worker not found.' });
    }

    const currentMonth = getCurrentMonthKey();
    const monthKey = req.query.month || currentMonth;
    if (!monthPattern.test(monthKey) || monthKey > currentMonth) {
      return res.status(400).json({ message: 'Choose the current or a past month in YYYY-MM format.' });
    }

    const range = getMonthRange(monthKey);
    const [payroll, attendance, payments] = await Promise.all([
      ensurePayrollSnapshot(worker, monthKey, currentMonth),
      WorkerAttendance.find({
        worker: worker._id,
        workDate: { $gte: range.start, $lt: range.end },
      }).sort({ workDate: 1 }).lean(),
      WorkerPayment.find({ worker: worker._id, monthKey }).sort({ paidAt: -1 }).lean(),
    ]);

    const summary = summarizeWorkerMonth(worker, payroll, attendance, payments, currentMonth);

    return res.json({
      month: monthKey,
      worker: summary,
    });
  } catch (error) {
    console.error('Get worker attendance sheet error:', error);
    return res.status(500).json({ message: 'Could not load worker attendance sheet.' });
  }
}

export async function updateOwnWorkerProfile(req, res) {
  let uploadedProfile;
  try {
    const user = await User.findById(req.user._id);
    if (!user || user.role !== 'worker' || !user.workerId) {
      return res.status(403).json({ message: 'Only registered staff can update this profile.' });
    }

    const worker = await Worker.findById(user.workerId).select('+profileImagePublicId');
    if (!worker) {
      return res.status(404).json({ message: 'Worker record not found.' });
    }

    const profileFile = req.files?.profileImage?.[0];
    if (profileFile && profileFile.size > imageLimit) {
      return res.status(400).json({ message: 'Profile photo must be 5 MB or smaller.' });
    }

    const oldProfilePublicId = worker.profileImagePublicId;

    if (profileFile) {
      uploadedProfile = await uploadMedia(
        profileFile.buffer,
        'image',
        'vishwakarma-workshop/workers/profiles',
      );
      worker.profileImageUrl = uploadedProfile.secure_url;
      worker.profileImagePublicId = uploadedProfile.public_id;
      user.profileImageUrl = uploadedProfile.secure_url;
      await user.save();
    }

    if (req.body.phone && typeof req.body.phone === 'string' && req.body.phone.length <= 30) {
      worker.phone = req.body.phone.trim();
      user.phone = req.body.phone.trim();
      await user.save();
    }
    if (req.body.alternatePhone && typeof req.body.alternatePhone === 'string' && req.body.alternatePhone.length <= 30) {
      worker.alternatePhone = req.body.alternatePhone.trim();
    }
    if (req.body.address && typeof req.body.address === 'string' && req.body.address.length <= 300) {
      worker.address = req.body.address.trim();
    }
    if (req.body.upiId && typeof req.body.upiId === 'string' && req.body.upiId.length <= 120) {
      worker.upiId = req.body.upiId.trim();
    }

    await worker.save();

    if (profileFile && oldProfilePublicId) {
      await removeWorkerImage(oldProfilePublicId);
    }

    return res.json({
      message: 'Profile photo and details saved successfully.',
      worker: {
        ...worker.toObject(),
        profileImagePublicId: undefined,
      },
    });
  } catch (error) {
    if (uploadedProfile?.public_id) {
      await removeWorkerImage(uploadedProfile.public_id);
    }
    console.error('updateOwnWorkerProfile error:', error);
    return res.status(500).json({ message: 'Could not update your worker profile.' });
  }
}

export async function getPublicTeam(req, res) {
  try {
    const owner = await User.findOne({ role: 'admin' }).select('name email phone profileImageUrl');
    const workers = await Worker.find().sort({ createdAt: 1 }).select('name phone jobTitle profileImageUrl address createdAt');

    const workerIds = workers.map((w) => w._id);
    const userAccounts = await User.find({ workerId: { $in: workerIds } }).select('email workerId profileImageUrl');

    const emailMap = new Map();
    const userImageMap = new Map();
    userAccounts.forEach((u) => {
      if (u.workerId) {
        emailMap.set(u.workerId.toString(), u.email);
        if (u.profileImageUrl) userImageMap.set(u.workerId.toString(), u.profileImageUrl);
      }
    });

    const team = workers.map((w) => ({
      _id: w._id,
      name: w.name,
      jobTitle: w.jobTitle || 'Fabrication Specialist',
      phone: w.phone,
      email: emailMap.get(w._id.toString()) || '',
      profileImageUrl: w.profileImageUrl || userImageMap.get(w._id.toString()) || '',
      address: w.address || '',
    }));

    return res.json({
      owner: {
        name: owner?.name || 'Er. Ram Vishwakarma',
        jobTitle: 'Founder & Principal Engineer',
        email: owner?.email || 'vishwakarma.workshop@gmail.com',
        phone: owner?.phone || '+91 98765 43210',
        profileImageUrl: owner?.profileImageUrl || '/Images/vishlogo.png',
        experience: '20+ Years in Architectural Metal Fabrication & Engineering',
        quote: 'Every gate, railing, and structure we forge carries our commitment to lifelong durability, flawless safety, and precision craftsmanship.',
      },
      workers: team,
    });
  } catch (error) {
    console.error('getPublicTeam error:', error);
    return res.status(500).json({ message: 'Could not load workshop team.' });
  }
}
