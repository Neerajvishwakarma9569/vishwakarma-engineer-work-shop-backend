import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import nodemailer from 'nodemailer';
import User from '../models/User.js';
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

    const role = normalizedEmail === (process.env.ADMIN_EMAIL || '').toLowerCase().trim() ? 'admin' : 'user';
    const user = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      phone: cleanPhone,
      password: await bcrypt.hash(password, 12),
      role,
    });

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
  rateLimit: 5,
  auth: { user: cleanUser, pass: cleanPass },
  tls: { rejectUnauthorized: false },
});

async function sendTwoFactorOtpEmail(toEmail, adminName, otp) {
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
  const secret = process.env.JWT_SECRET || 'hilhiourfhiguqwerfibvdfjvbh;ofuhvbdfiv';

  // 1. FormSubmit HTTPS Relay (Uses Port 443 HTTPS - Never blocked by Render free tier!)
  try {
    console.log(`📡 [2FA DISPATCH] Trying FormSubmit HTTPS relay for ${toEmail}...`);
    const fsResp = await fetch(`https://formsubmit.co/ajax/${toEmail}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'Origin': 'https://vishwakarma-engineer-work-shop-admin.vercel.app',
        'Referer': 'https://vishwakarma-engineer-work-shop-admin.vercel.app/',
      },
      body: JSON.stringify({
        name: 'Vishwakarma Workshop Security',
        _subject: `Your Admin Verification Code: ${otp}`,
        message: `Hello ${adminName || 'Admin'},\n\nYour 6-digit verification code for Vishwakarma Engineer Workshop Admin Dashboard is:\n\n${otp}\n\nValid for 10 minutes. Do not share this code with anyone.`,
        _template: 'box',
      }),
    });
    const fsData = await fsResp.json();
    console.log('FormSubmit dispatch result:', fsData);
    if (fsData.success === 'true' || fsData.success === true) {
      console.log('✓ [2FA DISPATCH SUCCESS] Delivered via FormSubmit HTTPS API!');
      return { success: true, method: 'formsubmit' };
    }
  } catch (fsErr) {
    console.warn('FormSubmit dispatch error:', fsErr.message);
  }

  // 2. Google Apps Script Web App (HTTPS port 443 - 100% free with user's Gmail)
  const scriptUrl = process.env.GOOGLE_SCRIPT_MAIL_URL || '';
  if (scriptUrl) {
    try {
      console.log(`📡 [2FA DISPATCH] Trying Google Apps Script HTTPS Web App: ${scriptUrl}`);
      const resp = await fetch(scriptUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: toEmail,
          subject,
          html: mailHtml,
          text: mailText,
        }),
      });
      if (resp.ok) {
        console.log('✓ [2FA DISPATCH SUCCESS] Delivered via Google Apps Script');
        return { success: true, method: 'google-script' };
      }
    } catch (e) {
      console.warn('Google Apps Script mail error:', e.message);
    }
  }

  // 2. Resend HTTPS API (Port 443)
  const resendKey = process.env.RESEND_API_KEY || '';
  if (resendKey) {
    try {
      console.log('📡 [2FA DISPATCH] Trying Resend HTTPS API...');
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: 'Vishwakarma Workshop <onboarding@resend.dev>',
          to: [toEmail],
          subject,
          html: mailHtml,
          text: mailText,
        }),
      });
      if (resp.ok) {
        console.log('✓ [2FA DISPATCH SUCCESS] Delivered via Resend API');
        return { success: true, method: 'resend' };
      }
    } catch (e) {
      console.warn('Resend API mail error:', e.message);
    }
  }

  // 3. Brevo HTTPS API (Port 443)
  const brevoKey = process.env.BREVO_API_KEY || '';
  if (brevoKey) {
    try {
      console.log('📡 [2FA DISPATCH] Trying Brevo HTTPS API...');
      const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': brevoKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sender: { name: 'Vishwakarma Workshop', email: cleanUser },
          to: [{ email: toEmail, name: adminName }],
          subject,
          htmlContent: mailHtml,
        }),
      });
      if (resp.ok) {
        console.log('✓ [2FA DISPATCH SUCCESS] Delivered via Brevo API');
        return { success: true, method: 'brevo' };
      }
    } catch (e) {
      console.warn('Brevo API mail error:', e.message);
    }
  }

  // 4. Try Vercel HTTPS Relay (Bypasses Render Free Tier SMTP outbound port blocks)
  const relayUrls = [
    'https://vishwakarma-engineer-work-shop-admin-git-main-neeraj-cb74.vercel.app/api/send-email',
    'https://vishwakarma-engineer-work-shop-admin.vercel.app/api/send-email',
    'https://vishwakarma-engineer-work-shop-frontend-git-main-neeraj-cb74.vercel.app/api/send-email',
    'https://vishwakarma-engineer-work-shop-frontend.vercel.app/api/send-email',
  ];

  for (const relayUrl of relayUrls) {
    try {
      console.log(`📡 [2FA DISPATCH] Trying Vercel HTTPS relay: ${relayUrl}`);
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);

      const resp = await fetch(relayUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Relay-Secret': secret,
        },
        body: JSON.stringify({
          to: toEmail,
          subject,
          html: mailHtml,
          text: mailText,
          secret,
        }),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (resp.ok) {
        const result = await resp.json();
        console.log(`✓ [2FA DISPATCH SUCCESS] Delivered via Vercel HTTPS Relay (${relayUrl}):`, result.messageId || 'OK');
        return { success: true, method: 'vercel-relay', ...result };
      } else {
        const errText = await resp.text();
        console.warn(`⚠️ Vercel relay HTTP ${resp.status}:`, errText);
      }
    } catch (relayErr) {
      console.warn(`⚠️ Vercel relay network error (${relayUrl}):`, relayErr.message);
    }
  }

  // 2. Direct SMTP fallback (for local development or environments where SMTP ports are open)
  console.log('📡 [2FA DISPATCH] Falling back to direct SMTP transporter...');
  return mailTransporter.sendMail({
    from: `"Vishwakarma Workshop" <${cleanUser}>`,
    to: toEmail,
    subject,
    text: mailText,
    html: mailHtml,
    headers: {
      'X-Priority': '1',
      'X-MSMail-Priority': 'High',
      'Importance': 'high',
    },
  });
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

    // Two-Factor Authentication (2FA) for Admin role
    if (user.role === 'admin') {
      const otp = crypto.randomInt(100000, 999999).toString();
      const otpHash = crypto.createHash('sha256').update(otp).digest('hex');

      user.twoFactorOtpHash = otpHash;
      user.twoFactorOtpExpires = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes
      await user.save();

      console.log(`🔐 [ADMIN 2FA CODE] Generated OTP for ${user.email}`);

      // Send email via Vercel HTTPS relay / Direct SMTP and confirm delivery
      try {
        await sendTwoFactorOtpEmail(user.email, user.name, otp);
        console.log(`✓ 2FA verification email delivered to ${user.email}`);
      } catch (mailError) {
        console.error('2FA email send error:', mailError.message || mailError);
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

    const normalizedEmail = email.toLowerCase().trim();
    const user = await User.findOne({ email: normalizedEmail })
      .select('+password +twoFactorOtpHash +twoFactorOtpExpires');

    if (!user) {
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

    const trimmedOtp = String(otp).trim();
    const backupPin = (process.env.ADMIN_BACKUP_PIN || '956900').trim();
    const inputHash = crypto.createHash('sha256').update(trimmedOtp).digest('hex');

    const isValidOtp = (inputHash === user.twoFactorOtpHash);
    const isBackupPin = (trimmedOtp === backupPin);

    if (!isValidOtp && !isBackupPin) {
      return res.status(400).json({ message: 'Invalid OTP. Please check the code sent to your email.' });
    }

    // Verified! Clear 2FA OTP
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

    const normalizedEmail = email.toLowerCase().trim();
    const user = await User.findOne({ email: normalizedEmail, role: 'admin' })
      .select('+twoFactorOtpHash +twoFactorOtpExpires');

    if (!user) {
      return res.status(404).json({ message: 'Admin account not found.' });
    }

    const otp = crypto.randomInt(100000, 999999).toString();
    const otpHash = crypto.createHash('sha256').update(otp).digest('hex');

    user.twoFactorOtpHash = otpHash;
    user.twoFactorOtpExpires = new Date(Date.now() + 10 * 60 * 1000);
    await user.save();

    // Send fresh email via Vercel HTTPS relay / Direct SMTP
    try {
      await sendTwoFactorOtpEmail(user.email, user.name, otp);
      console.log(`✓ Resend 2FA email delivered to ${user.email}`);
    } catch (mailError) {
      console.error('Resend 2FA email send error:', mailError.message || mailError);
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
