import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { v2 as cloudinary } from 'cloudinary';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Ensure .env is loaded regardless of import order
dotenv.config();
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

export function getCloudinary() {
  const current = cloudinary.config();
  const cloud_name = process.env.CLOUDINARY_CLOUD_NAME;
  const api_key = process.env.CLOUDINARY_API_KEY;
  const api_secret = process.env.CLOUDINARY_API_SECRET;

  if ((!current.api_key && api_key) || current.api_key !== api_key) {
    cloudinary.config({
      cloud_name,
      api_key,
      api_secret,
    });
  }
  return cloudinary;
}

// Initial configuration
getCloudinary();

export default cloudinary;
