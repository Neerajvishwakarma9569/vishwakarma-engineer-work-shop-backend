import { Router } from 'express';
import {
  register,
  login,
  me,
  forgotPassword,
  resetPassword,
  updateProfile,
  verifyTwoFactorOtp,
  resendTwoFactorOtp,
  getCart,
  updateCart,
  testEmailEndpoint,
} from '../controllers/authController.js';
import { protect } from '../middleware/auth.js';
import { profileImageUpload } from '../middleware/upload.js';
const router = Router();
router.get('/test-email', testEmailEndpoint);
router.post('/register', register);
router.post('/login', login);
router.post('/verify-2fa', verifyTwoFactorOtp);
router.post('/resend-2fa', resendTwoFactorOtp);
router.post('/forgot-password', forgotPassword);
router.post('/reset-password', resetPassword);
router.get('/me', protect, me);
router.get('/cart', protect, getCart);
router.put('/cart', protect, updateCart);
router.patch('/profile', protect, profileImageUpload.single('profileImage'), updateProfile);
export default router;
