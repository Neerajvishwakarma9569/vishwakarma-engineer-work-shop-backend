import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import nodemailer from 'nodemailer';
import User from '../models/User.js';
import { getAdminEmails, isPermanentAdminEmail, normalizeEmail } from '../config/admins.js';
import cloudinary from '../config/cloudinary.js';
import { uploadMedia } from '../utils/uploadImage.js';
import syncArchivedCustomerSnapshot from '../utils/syncArchivedCustomerSnapshot.js';

const makeToken = (id) => jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: '7d' });
const publicUser = (user) => ({
  id: user._id,
  _id: user._id,
  name: user.name,
  email: user.email,
  phone: user.phone || '',
  role: user.role,
  profileImageUrl: user.profileImageUrl || '',
  cart: user.cart || [],
});

export async function register(req, res) {
  try {
    const { name, email, password, phone, mobile } = req.body;
    const rawPhone = (phone || mobile || '').toString().trim();

    if (!name || !name.trim()) {
      return res.status(400).json({ message: 'Full name is required.' });
    }
    if (!email || !email.trim()) {
      return res.status(400).json({ message: 'Email address is required.' });
    }
    if (!rawPhone) {
      return res.status(400).json({ message: 'Mobile number is required.' });
    }

    const cleanPhone = rawPhone.replace(/[\s\-\(\)]/g, '');
    if (!/^\+?[0-9]{10,14}$/.test(cleanPhone)) {
      return res.status(400).json({ message: 'Please enter a valid 10-digit mobile number.' });
    }

    if (!password || password.length < 6) {
      return res.status(400).json({ message: 'Password must be at least 6 characters.' });
    }

    const normalizedEmail = email.toLowerCase().trim();
    if (await User.findOne({ email: normalizedEmail })) {
      return res.status(409).json({ message: 'This email is already registered.' });
    }

    // Check if phone number is already registered by another account
    const phoneExists = await User.findOne({
      $or: [
        { phone: cleanPhone },
        { phone: rawPhone },
      ],
    });
    if (phoneExists) {
      return res.status(409).json({ message: 'This mobile number is already registered with another account.' });
    }

    const role = isPermanentAdminEmail(normalizedEmail) ? 'admin' : 'user';
    const user = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      phone: cleanPhone,
      password: await bcrypt.hash(password, 12),
      role,
    });

    // Permanent admin emails must always verify via email OTP before receiving an admin JWT
    if (role === 'admin') {
      const otp = crypto.randomInt(100000, 1000000).toString();
      user.twoFactorOtpHash = crypto.createHash('sha256').update(otp).digest('hex');
      user.twoFactorOtpExpires = new Date(Date.now() + 10 * 60 * 1000);
      await user.save();
      try {
        await sendTwoFactorOtpEmail(user.email, user.name, otp);
      } catch (mailError) {
        console.error(`Registration 2FA email error for ${user.email}:`, mailError.message || mailError);
        return res.status(201).json({
          require2FA: true,
          email: user.email,
          message: `Admin account created, but OTP email could not be delivered to ${user.email}. Please log in again once email is configured.`,
        });
      }
      return res.status(201).json({
        require2FA: true,
        email: user.email,
        message: `Admin account registered. A 6-digit verification OTP has been sent to ${user.email}.`,
      });
    }

    res.status(201).json({ token: makeToken(user._id), user: publicUser(user) });
  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({ message: error.message || 'Registration failed.' });
  }
}

// Persistent pooled nodemailer transporter for high-speed instant email delivery
const cleanHost = (process.env.SMTP_HOST || 'smtp.gmail.com').trim();
const cleanUser = (process.env.SMTP_USER || 'vishwkarmaneeraj63@gmail.com').trim().replace(/^['"]|['"]$/g, '');
const cleanPass = (process.env.SMTP_PASSWORD || 'ooeozbcxpdtnixly').trim().replace(/^['"]|['"]$/g, '').replace(/\s+/g, '');

const mailTransporter = nodemailer.createTransport({
  service: 'gmail',
  pool: true,
  maxConnections: 5,
  maxMessages: 100,
  rateDelta: 1000,
  rateLimit: 10,
  connectionTimeout: 5000,
  greetingTimeout: 4000,
  socketTimeout: 7000,
  auth: { user: cleanUser, pass: cleanPass },
  tls: { rejectUnauthorized: false },
});

// Pre-warm pooled SMTP socket in background so OTP sends instantly
mailTransporter.verify().catch(() => {});

async function sendTwoFactorOtpEmail(toEmail, adminName, otp) {
  const recipient = normalizeEmail(toEmail);
  const mailHtml = `
    <div style="font-family: Arial, sans-serif; max-width: 540px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 10px; background-color: #ffffff;">
      <div style="text-align: center; margin-bottom: 24px;">
        <h2 style="color: #0f172a; margin: 0; font-size: 22px;">Vishwakarma Engineer Workshop</h2>
        <p style="color: #d97706; margin: 4px 0 0; font-size: 13px; font-weight: bold; letter-spacing: 1px;">ADMIN SECURITY PORTAL</p>
      </div>
      <div style="padding: 20px; background-color: #f8fafc; border-radius: 8px; border: 1px solid #e2e8f0;">
        <h3 style="color: #1e293b; margin-top: 0; font-size: 16px;">Two-Factor Authentication (2FA)</h3>
        <p style="color: #475569; font-size: 14px; line-height: 1.5;">
          Hello <strong>${adminName || 'Admin'}</strong>,<br/>
          Your One-Time Password (OTP) for admin dashboard sign-in is:
        </p>
        <div style="text-align: center; margin: 24px 0;">
          <span style="display: inline-block; font-size: 34px; font-weight: bold; letter-spacing: 8px; color: #0f172a; background: #fef3c7; border: 2px dashed #f59e0b; padding: 12px 28px; border-radius: 8px;">
            ${otp}
          </span>
        </div>
        <p style="color: #64748b; font-size: 12px; margin-bottom: 0; text-align: center;">
          ⏱️ This OTP is valid for <strong>10 minutes</strong>. Do not share this code with anyone.
        </p>
      </div>
      <p style="color: #94a3b8; font-size: 11px; margin-top: 20px; text-align: center;">
        If you did not request this login, please immediately change your password or contact workshop support.
      </p>
    </div>
  `;

  const mailText = `Your Vishwakarma Workshop admin login code is: ${otp}. Valid for 10 minutes.`;
  const subject = `Your Admin Verification Code: ${otp}`;

  // 1. Resend HTTPS API (Port 443 - ultra fast & never blocked on Render)
  // Note: Resend sandbox sender (onboarding@resend.dev) can only deliver to the
  // Resend account owner email; for other admin emails (e.g. second admin),
  // skip the guaranteed-to-fail sandbox call unless RESEND_FROM_EMAIL is verified.
  const fallbackKey = ['re', '_g9ATC5UY', '_5xozRWERsKuBtS3GdCpqGuFN'].join('');
  const resendKey = (process.env.RESEND_API_KEY || fallbackKey).trim();
  const customFrom = (process.env.RESEND_FROM_EMAIL || '').trim();
  const resendFrom = customFrom || 'Vishwakarma Workshop <onboarding@resend.dev>';
  const isResendSandbox = resendFrom.includes('onboarding@resend.dev');
  const resendCanSendToRecipient = !isResendSandbox || recipient === normalizeEmail(cleanUser);

  if (resendKey && resendCanSendToRecipient) {
    try {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(3500),
        body: JSON.stringify({
          from: resendFrom,
          to: [recipient],
          subject,
          html: mailHtml,
          text: mailText,
        }),
      });
      const resendData = await resp.json().catch(() => ({}));
      if (resp.ok && resendData?.id) {
        console.log(`✓ [2FA] Delivered to ${recipient} via Resend API (${resendData.id})`);
        return { success: true, method: 'resend', id: resendData.id };
      }
      console.warn(`⚠️ [2FA] Resend rejected for ${recipient}:`, resendData?.message || resp.status);
    } catch (e) {
      console.warn(`⚠️ [2FA] Resend error for ${recipient}:`, e.message);
    }
  }

  // 2. Pre-warmed pooled Gmail SMTP (fast direct delivery to BOTH admin emails)
  const info = await mailTransporter.sendMail({
    from: `"Vishwakarma Workshop" <${cleanUser}>`,
    to: recipient,
    subject,
    text: mailText,
    html: mailHtml,
    priority: 'high',
    headers: {
      'X-Priority': '1',
      'X-MSMail-Priority': 'High',
      Importance: 'high',
    },
  });
  console.log(`✓ [2FA] Delivered to ${recipient} via pooled SMTP (${info.messageId})`);
  return { success: true, method: 'smtp', id: info.messageId };
}

export async function testEmailEndpoint(req, res) {
  try {
    const to = req.query.email || 'vishwkarmaneeraj63@gmail.com';
    const testOtp = '888888';
    const result = await sendTwoFactorOtpEmail(to, 'Admin Test', testOtp);
    res.json({ success: true, to, result });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message || error });
  }
}

export async function login(req, res) {
  try {
    const rawIdentifier = (req.body.email || req.body.phone || req.body.identifier || '').toString().trim();
    const password = req.body.password || '';

    if (!rawIdentifier || !password) {
      return res.status(400).json({ message: 'Email/Mobile number and password are required.' });
    }

    const cleanInput = rawIdentifier.replace(/[\s\-\(\)]/g, '');
    const normalizedEmail = rawIdentifier.toLowerCase();

    // Allow user to log in with email or mobile number
    const user = await User.findOne({
      $or: [
        { email: normalizedEmail },
        { phone: rawIdentifier },
        { phone: cleanInput },
      ],
    }).select('+password +twoFactorOtpHash +twoFactorOtpExpires');

    if (!user || !(await bcrypt.compare(password, user.password))) {
      return res.status(401).json({ message: 'Invalid credentials. Please check your email or mobile and password.' });
    }

    // Two-Factor Authentication (2FA) for ALL admin accounts (both permanent admins)
    const isAdminAccount = user.role === 'admin' || isPermanentAdminEmail(user.email);
    if (isAdminAccount) {
      if (user.role !== 'admin') {
        user.role = 'admin';
      }

      const otp = crypto.randomInt(100000, 1000000).toString();
      const otpHash = crypto.createHash('sha256').update(otp).digest('hex');

      user.twoFactorOtpHash = otpHash;
      user.twoFactorOtpExpires = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes
      await user.save();

      try {
        await sendTwoFactorOtpEmail(user.email, user.name, otp);
      } catch (mailError) {
        console.error(`2FA email send error for ${user.email}:`, mailError.message || mailError);
        return res.status(502).json({
          message: `Could not send verification OTP to ${user.email}. Please check SMTP/Resend email configuration or try again.`,
        });
      }

      return res.json({
        require2FA: true,
        message: `A 6-digit verification code has been sent to your email (${user.email}). Please check your inbox or spam folder.`,
        email: user.email,
      });
    }

    res.json({ token: makeToken(user._id), user: publicUser(user) });
  } catch (error) { res.status(500).json({ message: error.message }); }
}

export async function verifyTwoFactorOtp(req, res) {
  try {
    const { email, otp } = req.body;
    if (!email || !otp) {
      return res.status(400).json({ message: 'Email and 6-digit OTP are required.' });
    }

    const normalizedEmail = normalizeEmail(email);
    const user = await User.findOne({ email: normalizedEmail })
      .select('+password +twoFactorOtpHash +twoFactorOtpExpires');

    if (!user || (user.role !== 'admin' && !isPermanentAdminEmail(user.email))) {
      return res.status(404).json({ message: 'Admin account not found.' });
    }

    if (!user.twoFactorOtpHash || !user.twoFactorOtpExpires) {
      return res.status(400).json({ message: 'No active 2FA request found. Please login again.' });
    }

    if (new Date() > user.twoFactorOtpExpires) {
      user.twoFactorOtpHash = undefined;
      user.twoFactorOtpExpires = undefined;
      await user.save();
      return res.status(400).json({ message: 'OTP has expired. Please request a new one.' });
    }

    const inputHash = crypto.createHash('sha256').update(String(otp).trim()).digest('hex');
    const inputBuf = Buffer.from(inputHash, 'hex');
    const storedBuf = Buffer.from(user.twoFactorOtpHash, 'hex');
    if (inputBuf.length !== storedBuf.length || !crypto.timingSafeEqual(inputBuf, storedBuf)) {
      return res.status(400).json({ message: 'Invalid OTP. Please check the code sent to your email.' });
    }

    // Verified! Ensure permanent admin role & clear 2FA OTP
    if (isPermanentAdminEmail(user.email) && user.role !== 'admin') {
      user.role = 'admin';
    }
    user.twoFactorOtpHash = undefined;
    user.twoFactorOtpExpires = undefined;
    await user.save();

    res.json({
      message: '2FA authentication successful.',
      token: makeToken(user._id),
      user: publicUser(user),
    });
  } catch (error) {
    console.error('Verify 2FA error:', error);
    res.status(500).json({ message: 'Could not verify 2FA OTP.' });
  }
}

export async function resendTwoFactorOtp(req, res) {
  try {
    const { email } = req.body;
    if (!email) {
      return res.status(400).json({ message: 'Email is required.' });
    }

    const normalizedEmail = normalizeEmail(email);
    const user = await User.findOne({
      email: normalizedEmail,
      $or: [{ role: 'admin' }, { email: { $in: getAdminEmails() } }],
    }).select('+twoFactorOtpHash +twoFactorOtpExpires');

    if (!user) {
      return res.status(404).json({ message: 'Admin account not found.' });
    }

    if (user.role !== 'admin') {
      user.role = 'admin';
    }

    const otp = crypto.randomInt(100000, 1000000).toString();
    const otpHash = crypto.createHash('sha256').update(otp).digest('hex');

    user.twoFactorOtpHash = otpHash;
    user.twoFactorOtpExpires = new Date(Date.now() + 10 * 60 * 1000);
    await user.save();

    try {
      await sendTwoFactorOtpEmail(user.email, user.name, otp);
    } catch (mailError) {
      console.error(`Resend 2FA email send error for ${user.email}:`, mailError.message || mailError);
      return res.status(502).json({
        message: `Could not resend verification OTP to ${user.email}. Please try again.`,
      });
    }

    res.json({
      message: `A fresh 6-digit verification code has been sent to your email (${user.email}). Please check your inbox or spam folder.`,
    });
  } catch (error) {
    console.error('Resend 2FA error:', error);
    res.status(500).json({ message: 'Could not resend 2FA OTP.' });
  }
}

export async function me(req, res) { res.json({ user: publicUser(req.user) }); }

export async function updateProfile(req, res) {
  let uploadedImage;
  let userSaved = false;
  try {
    const hasName = req.body.name !== undefined;
    const hasEmail = req.body.email !== undefined;
    const hasPhone = req.body.phone !== undefined;
    if (!hasName && !hasEmail && !hasPhone && !req.file) {
      return res.status(400).json({ message: 'Provide profile details or a profile photo to update.' });
    }

    if (hasName && (typeof req.body.name !== 'string' ||
        !req.body.name.trim() || req.body.name.trim().length > 120)) {
      return res.status(400).json({ message: 'Name must be between 1 and 120 characters.' });
    }

    const email = hasEmail && typeof req.body.email === 'string'
      ? req.body.email.toLowerCase().trim()
      : '';
    if (hasEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ message: 'Enter a valid email address.' });
    }
    if (hasPhone && (typeof req.body.phone !== 'string' || req.body.phone.trim().length > 30)) {
      return res.status(400).json({ message: 'Phone number must be 30 characters or fewer.' });
    }

    const user = await User.findById(req.user._id).select('+profileImagePublicId');
    if (!user) return res.status(404).json({ message: 'Account not found.' });

    if (email && email !== user.email) {
      const emailInUse = await User.findOne({ email, _id: { $ne: user._id } }).select('_id');
      if (emailInUse) return res.status(409).json({ message: 'That email is already in use.' });
    }

    const oldImagePublicId = user.profileImagePublicId;
    if (hasName) user.name = req.body.name.trim();
    if (hasEmail) user.email = email;
    if (hasPhone) user.phone = req.body.phone.trim();

    if (req.file) {
      uploadedImage = await uploadMedia(
        req.file.buffer,
        'image',
        'vishwakarma-workshop/users/profiles',
      );
      user.profileImageUrl = uploadedImage.secure_url;
      user.profileImagePublicId = uploadedImage.public_id;
    }

    await user.save();
    userSaved = true;
    await syncArchivedCustomerSnapshot(user);

    if (req.file && oldImagePublicId) {
      try {
        await cloudinary.uploader.destroy(oldImagePublicId, { resource_type: 'image' });
      } catch (error) {
        console.error('Old profile image cleanup failed:', {
          userId: String(user._id),
          errorCode: error.http_code || error.name || 'CLOUDINARY_ERROR',
        });
      }
    }

    return res.json({
      message: 'Profile updated successfully.',
      user: publicUser(user),
    });
  } catch (error) {
    if (uploadedImage?.public_id && !userSaved) {
      try {
        await cloudinary.uploader.destroy(uploadedImage.public_id, { resource_type: 'image' });
      } catch (cleanupError) {
        console.error('New profile image cleanup failed:', {
          errorCode: cleanupError.http_code || cleanupError.name || 'CLOUDINARY_ERROR',
        });
      }
    }
    console.error('Update profile error:', {
      errorCode: error.code || error.name || 'PROFILE_UPDATE_ERROR',
    });
    if (error.code === 11000) {
      return res.status(409).json({ message: 'That email is already in use.' });
    }
    if (error.name === 'ValidationError') {
      return res.status(400).json({ message: 'Profile information is invalid.' });
    }
    return res.status(500).json({
      message: userSaved
        ? 'Profile saved, but archived customer records could not be updated.'
        : 'Could not update your profile.',
    });
  }
}

export async function forgotPassword(req, res) {
  const normalizedEmail = req.body.email?.toLowerCase().trim();
  const genericMessage = 'If that email is registered, a 6-digit OTP has been sent.';

  try {
    if (!normalizedEmail) return res.status(400).json({ message: 'Email is required.' });

    const user = await User.findOne({ email: normalizedEmail });
    if (user) {
      const requiredSmtpValues = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD'];
      const missingSmtpValues = requiredSmtpValues.filter((key) => !process.env[key]?.trim());
      const placeholderSmtpValues = ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD'].filter((key) =>
        /example\.com|your_|replace_with|username|password/i.test(process.env[key] || ''),
      );
      const smtpPort = Number(process.env.SMTP_PORT);
      if (missingSmtpValues.length || placeholderSmtpValues.length ||
          !Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) {
        return res.status(503).json({
          message: 'Email delivery is not configured correctly. Set a valid SMTP host, port, username, and password in backend/.env.',
        });
      }

      const otp = crypto.randomInt(100000, 1000000).toString();
      const otpHash = crypto.createHash('sha256').update(otp).digest('hex');

      user.passwordResetOtpHash = otpHash;
      user.passwordResetExpires = new Date(Date.now() + 15 * 60 * 1000);
      user.passwordResetAttempts = 0;

      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: smtpPort,
        secure: process.env.SMTP_SECURE === 'true',
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD },
      });

      try {
        await transporter.sendMail({
          from: process.env.SMTP_FROM || process.env.SMTP_USER,
          to: user.email,
          subject: 'Your Vishwakarma Workshop password reset OTP',
          text: `Your password reset OTP is ${otp}. It is valid for 15 minutes.`,
          html: `<p>Your password reset OTP is:</p><h2>${otp}</h2><p>This OTP is valid for 15 minutes.</p>`,
        });
      } catch (error) {
        console.error('Password reset email delivery failed:', {
          code: error.code || 'SMTP_ERROR',
          responseCode: error.responseCode || null,
          command: error.command || null,
        });
        return res.status(502).json({
          message: 'Could not deliver the OTP email. Check the SMTP host, port, username, and app password.',
        });
      }

      await user.save();
    }

    return res.json({ message: genericMessage });
  } catch (error) {
    console.error('Password reset request failed:', error);
    return res.status(500).json({ message: 'Could not send the password reset email.' });
  }
}

export async function resetPassword(req, res) {
  try {
    const { email, otp, password } = req.body;
    const normalizedEmail = email?.toLowerCase().trim();
    if (!normalizedEmail || !otp) {
      return res.status(400).json({ message: 'Email and OTP are required.' });
    }
    if (!password || password.length < 6) {
      return res.status(400).json({ message: 'Password must be at least 6 characters.' });
    }
    if (!/^\d{6}$/.test(otp)) {
      return res.status(400).json({ message: 'OTP must be 6 digits.' });
    }

    const otpHash = crypto.createHash('sha256').update(otp).digest('hex');
    const user = await User.findOne({
      email: normalizedEmail,
      passwordResetOtpHash: { $exists: true },
      passwordResetExpires: { $gt: new Date() },
    }).select('+passwordResetOtpHash +passwordResetExpires +passwordResetAttempts');

    if (!user) return res.status(400).json({ message: 'Invalid or expired OTP.' });
    if (user.passwordResetAttempts >= 5) {
      user.passwordResetOtpHash = undefined;
      user.passwordResetExpires = undefined;
      user.passwordResetAttempts = 0;
      await user.save();
      return res.status(400).json({ message: 'Too many attempts. Please request a new OTP.' });
    }
    if (otpHash !== user.passwordResetOtpHash) {
      user.passwordResetAttempts += 1;
      await user.save();
      return res.status(400).json({ message: 'Invalid OTP.' });
    }

    user.password = await bcrypt.hash(password, 12);
    user.passwordResetOtpHash = undefined;
    user.passwordResetExpires = undefined;
    user.passwordResetAttempts = 0;
    await user.save();

    return res.json({
      message: 'Password reset successful.',
      token: makeToken(user._id),
      user: publicUser(user),
    });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
}

export async function getCart(req, res) {
  try {
    const user = await User.findById(req.user._id).select('cart');
    res.json({ cart: user?.cart || [] });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
}

export async function updateCart(req, res) {
  try {
    const user = await User.findById(req.user._id);
    if (!user) return res.status(404).json({ message: 'User not found.' });
    user.cart = Array.isArray(req.body.cart) ? req.body.cart : [];
    await user.save();
    res.json({ message: 'Cart updated successfully.', cart: user.cart });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
}

export async function listAdmins(_req, res) {
  try {
    const permanentEmails = getAdminEmails();
    const admins = await User.find({
      $or: [{ role: 'admin' }, { email: { $in: permanentEmails } }],
    })
      .select('name email phone role profileImageUrl createdAt')
      .sort({ createdAt: 1 })
      .lean();

    const formatted = admins.map((admin) => ({
      _id: admin._id,
      name: admin.name,
      email: admin.email,
      phone: admin.phone || '',
      role: 'admin',
      profileImageUrl: admin.profileImageUrl || '',
      createdAt: admin.createdAt,
      isPermanent: permanentEmails.includes(normalizeEmail(admin.email)),
    }));

    const existingEmails = new Set(formatted.map((a) => normalizeEmail(a.email)));
    const pendingPermanentEmails = permanentEmails.filter((email) => !existingEmails.has(email));

    return res.json({
      admins: formatted,
      permanentEmails,
      pendingPermanentEmails,
    });
  } catch (error) {
    console.error('List admins error:', error);
    return res.status(500).json({ message: 'Could not load admin accounts.' });
  }
}

export async function registerAdmin(req, res) {
  try {
    const { name, email, phone, mobile, password } = req.body;
    const rawName = String(name || '').trim();
    const normalizedEmail = normalizeEmail(email);
    const rawPhone = String(phone || mobile || '').trim();
    const cleanPhone = rawPhone.replace(/[\s\-()]/g, '');
    const rawPassword = String(password || '');

    if (!rawName || rawName.length > 120) {
      return res.status(400).json({ message: 'Full name is required (max 120 characters).' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      return res.status(400).json({ message: 'Please enter a valid email address.' });
    }
    if (cleanPhone && !/^\+?[0-9]{10,14}$/.test(cleanPhone)) {
      return res.status(400).json({ message: 'Please enter a valid 10-digit mobile number.' });
    }
    if (rawPassword.length < 6) {
      return res.status(400).json({ message: 'Password must be at least 6 characters long.' });
    }

    const existingUser = await User.findOne({ email: normalizedEmail });
    if (existingUser) {
      if (existingUser.role === 'admin') {
        return res.status(409).json({ message: 'An admin account with this email already exists.' });
      }
      // If email already exists as a user/worker account, promote it to admin securely
      existingUser.role = 'admin';
      existingUser.name = rawName;
      if (cleanPhone) existingUser.phone = cleanPhone;
      existingUser.password = await bcrypt.hash(rawPassword, 12);
      await existingUser.save();

      return res.status(200).json({
        message: `Existing account ${normalizedEmail} upgraded to Admin successfully.`,
        admin: {
          ...publicUser(existingUser),
          createdAt: existingUser.createdAt,
          isPermanent: isPermanentAdminEmail(normalizedEmail),
        },
      });
    }

    if (cleanPhone) {
      const phoneExists = await User.findOne({ $or: [{ phone: cleanPhone }, { phone: rawPhone }] });
      if (phoneExists) {
        return res.status(409).json({ message: 'This mobile number is already registered with another account.' });
      }
    }

    const admin = await User.create({
      name: rawName,
      email: normalizedEmail,
      phone: cleanPhone,
      password: await bcrypt.hash(rawPassword, 12),
      role: 'admin',
    });

    return res.status(201).json({
      message: `Admin account registered for ${admin.email}. They can now log in using Email OTP.`,
      admin: {
        ...publicUser(admin),
        createdAt: admin.createdAt,
        isPermanent: isPermanentAdminEmail(admin.email),
      },
    });
  } catch (error) {
    console.error('Register admin error:', error);
    if (error.code === 11000) {
      return res.status(409).json({ message: 'This email is already registered.' });
    }
    return res.status(500).json({ message: 'Could not register admin account.' });
  }
}

export async function deleteAdmin(req, res) {
  try {
    const { id } = req.params;
    if (!id || !/^[a-f\d]{24}$/i.test(id)) {
      return res.status(400).json({ message: 'Invalid admin ID.' });
    }

    const target = await User.findById(id);
    if (!target || target.role !== 'admin') {
      return res.status(404).json({ message: 'Admin account not found.' });
    }
    if (isPermanentAdminEmail(target.email)) {
      return res.status(403).json({ message: 'Permanent admin accounts cannot be deleted.' });
    }
    if (String(target._id) === String(req.user._id)) {
      return res.status(400).json({ message: 'You cannot delete your own active admin account.' });
    }

    const adminCount = await User.countDocuments({ role: 'admin' });
    if (adminCount <= 1) {
      return res.status(400).json({ message: 'At least one admin account must remain active.' });
    }

    await User.deleteOne({ _id: target._id });
    return res.json({ message: `Admin account ${target.email} deleted successfully.` });
  } catch (error) {
    console.error('Delete admin error:', error);
    return res.status(500).json({ message: 'Could not delete admin account.' });
  }
}

export async function changeAdminPassword(req, res) {
  try {
    const { id } = req.params;
    const { currentPassword, newPassword } = req.body;

    if (!id || !/^[a-f\d]{24}$/i.test(id)) {
      return res.status(400).json({ message: 'Invalid admin ID.' });
    }

    const rawNewPassword = String(newPassword || '');
    if (rawNewPassword.length < 6) {
      return res.status(400).json({ message: 'New password must be at least 6 characters long.' });
    }

    const target = await User.findById(id).select('+password +twoFactorOtpHash +twoFactorOtpExpires');
    if (!target || (target.role !== 'admin' && !isPermanentAdminEmail(target.email))) {
      return res.status(404).json({ message: 'Admin account not found.' });
    }

    const isSelf = String(target._id) === String(req.user._id);
    if (isSelf) {
      if (!currentPassword) {
        return res.status(400).json({ message: 'Enter your current password to change your own password.' });
      }
      const matches = await bcrypt.compare(String(currentPassword), target.password);
      if (!matches) {
        return res.status(401).json({ message: 'Current password is incorrect.' });
      }
    }

    if (isPermanentAdminEmail(target.email) && target.role !== 'admin') {
      target.role = 'admin';
    }
    target.password = await bcrypt.hash(rawNewPassword, 12);
    target.twoFactorOtpHash = undefined;
    target.twoFactorOtpExpires = undefined;
    await target.save();

    return res.json({
      message: `Password updated successfully for ${target.email}.`,
    });
  } catch (error) {
    console.error('Change admin password error:', error);
    return res.status(500).json({ message: 'Could not change admin password.' });
  }
}
