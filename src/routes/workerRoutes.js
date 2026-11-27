import { Router } from 'express';
import { protect, adminOnly, workerOnly } from '../middleware/auth.js';
import { workerImageUpload } from '../middleware/upload.js';
import {
  createWorkerAccount,
  createWorker,
  deleteWorker,
  listWorkers,
  markAttendance,
  recordPayment,
  updateWorkerSalary,
  updateWorkerProfile,
  updateOwnWorkerProfile,
  workerDashboard,
  getWorkerAttendanceSheet,
  getPublicTeam,
} from '../controllers/workerController.js';

const router = Router();

// Public route for About page team directory
router.get('/team', getPublicTeam);

// Worker self-service routes
router.get('/me', protect, workerOnly, workerDashboard);
router.patch('/me/profile', protect, workerOnly, workerImageUpload.fields([
  { name: 'profileImage', maxCount: 1 },
]), updateOwnWorkerProfile);

// Admin-only worker management routes
router.use(protect, adminOnly);
router.get('/', listWorkers);
router.post('/', createWorker);
router.post('/:id/account', createWorkerAccount);
router.patch('/:id/profile', workerImageUpload.fields([
  { name: 'profileImage', maxCount: 1 },
  { name: 'upiQr', maxCount: 1 },
]), updateWorkerProfile);
router.patch('/:id/salary', updateWorkerSalary);
router.get('/:id/attendance-sheet', getWorkerAttendanceSheet);
router.patch('/:id/attendance', markAttendance);
router.post('/:id/payments', recordPayment);
router.delete('/:id', deleteWorker);

export default router;
