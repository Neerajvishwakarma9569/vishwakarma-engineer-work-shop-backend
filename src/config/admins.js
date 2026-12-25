import bcrypt from 'bcryptjs';
import User from '../models/User.js';

export const PERMANENT_ADMIN_EMAILS = [
  'vishwkarmaneeraj63@gmail.com',
  'niranjan7524894369@gmail.com',
];

export function normalizeEmail(email) {
  return String(email || '').toLowerCase().trim();
}

export function getAdminEmails() {
  const fromEnv = [process.env.ADMIN_EMAIL, process.env.ADMIN_EMAILS]
    .filter(Boolean)
    .flatMap((val) => String(val).split(','))
    .map(normalizeEmail)
    .filter(Boolean);

  return [...new Set([...PERMANENT_ADMIN_EMAILS.map(normalizeEmail), ...fromEnv])];
}

export function isPermanentAdminEmail(email) {
  const normalized = normalizeEmail(email);
  return Boolean(normalized) && getAdminEmails().includes(normalized);
}

/**
 * Ensures all permanent admin accounts remain role: 'admin' in MongoDB.
 * - If an account already exists with a different role, promotes it to 'admin'.
 * - If the second admin account does not exist yet and SECOND_ADMIN_PASSWORD is set
 *   in environment variables, creates it permanently on startup.
 */
export async function ensurePermanentAdmins() {
  const adminEmails = getAdminEmails();

  for (const email of adminEmails) {
    try {
      const existing = await User.findOne({ email });
      if (existing) {
        if (existing.role !== 'admin') {
          existing.role = 'admin';
          await existing.save();
          console.log(`✓ Promoted permanent admin account: ${email}`);
        }
        continue;
      }

      if (email === 'niranjan7524894369@gmail.com' && process.env.SECOND_ADMIN_PASSWORD) {
        const pwd = String(process.env.SECOND_ADMIN_PASSWORD).trim();
        if (pwd.length >= 6) {
          await User.create({
            name: (process.env.SECOND_ADMIN_NAME || 'Niranjan Admin').trim(),
            email,
            phone: (process.env.SECOND_ADMIN_PHONE || '').trim(),
            password: await bcrypt.hash(pwd, 12),
            role: 'admin',
          });
          console.log(`✓ Created permanent admin account: ${email}`);
        } else {
          console.warn('⚠️ SECOND_ADMIN_PASSWORD must be at least 6 characters.');
        }
      } else {
        console.log(`ℹ️ Permanent admin email ready for registration: ${email}`);
      }
    } catch (error) {
      console.error(`Could not ensure permanent admin ${email}:`, error.message);
    }
  }
}
