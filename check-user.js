import dotenv from 'dotenv';
dotenv.config({ path: 'backend/.env' });
import mongoose from 'mongoose';
import User from './src/models/User.js';

async function check() {
  await mongoose.connect(process.env.MONGO_URI);
  const user = await User.findOne({ email: 'vishwkarmaneeraj63@gmail.com' }).select('+twoFactorOtpHash +twoFactorOtpExpires +password');
  console.log('User status:', {
    found: !!user,
    email: user?.email,
    role: user?.role,
    hasOtpHash: !!user?.twoFactorOtpHash,
    otpExpires: user?.twoFactorOtpExpires,
    now: new Date()
  });
  await mongoose.disconnect();
}
check().catch(console.error);
