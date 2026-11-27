import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Readable } from 'node:stream';
import crypto from 'crypto';
import cloudinary, { getCloudinary } from '../config/cloudinary.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const uploadsDir = path.resolve(__dirname, '../../uploads');

// Ensure local uploads directory exists
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

export async function uploadMedia(buffer, resourceType = 'image', folder = 'vishwakarma-workshop/products') {
  const c = getCloudinary();
  const config = c.config();
  const hasCloudinary = Boolean(config.cloud_name && config.api_key && config.api_secret);

  if (hasCloudinary) {
    try {
      const result = await new Promise((resolve, reject) => {
        const stream = c.uploader.upload_stream(
          { folder, resource_type: resourceType },
          (error, res) => (error ? reject(error) : resolve(res))
        );
        Readable.from(buffer).pipe(stream);
      });
      return result;
    } catch (cloudErr) {
      console.warn('Cloudinary upload warning:', cloudErr.message);
      console.warn('Falling back to safe local media storage...');
    }
  }

  // Graceful local storage fallback
  const ext = resourceType === 'video' ? '.mp4' : '.jpg';
  const fileName = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
  const filePath = path.join(uploadsDir, fileName);
  await fs.promises.writeFile(filePath, buffer);

  const serverUrl = process.env.SERVER_URL || `http://localhost:${process.env.PORT || 5001}`;
  return {
    secure_url: `${serverUrl}/uploads/${fileName}`,
    public_id: `local_${fileName}`,
    resource_type: resourceType,
    url: `${serverUrl}/uploads/${fileName}`,
  };
}

export function uploadImage(buffer) {
  return uploadMedia(buffer, 'image');
}

export async function destroyMedia(publicId, resourceType = 'image') {
  if (!publicId) return;
  if (publicId.startsWith('local_')) {
    const fileName = publicId.replace('local_', '');
    const filePath = path.join(uploadsDir, fileName);
    if (fs.existsSync(filePath)) {
      try {
        await fs.promises.unlink(filePath);
      } catch (e) {
        console.error('Failed to remove local file:', e.message);
      }
    }
    return;
  }

  try {
    const c = getCloudinary();
    await c.uploader.destroy(publicId, { resource_type: resourceType });
  } catch (error) {
    console.error(`Could not remove media ${publicId}:`, error.message);
  }
}
