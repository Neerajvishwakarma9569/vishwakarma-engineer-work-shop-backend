import 'dotenv/config';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config();
dotenv.config({ path: path.resolve(__dirname, '../.env') });

import express from 'express';
import cors from 'cors';
import connectDB from './config/db.js';
import authRoutes from './routes/authRoutes.js';
import productRoutes from './routes/productRoutes.js';
import orderRoutes, { adminOrderRouter } from './routes/orderRoutes.js';
import enquiryRoutes from './routes/enquiryRoutes.js';
import workerRoutes from './routes/workerRoutes.js';
import offlineEarningRoutes from './routes/offlineEarningRoutes.js';
import materialInventoryRoutes from './routes/materialInventoryRoutes.js';
import reviewRoutes, { adminReviewRouter } from './routes/reviewRoutes.js';
import invoiceRoutes, { adminInvoiceRouter } from './routes/invoiceRoutes.js';
import quotationRoutes from './routes/quotationRoutes.js';
import shareRoutes, { adminShareRouter } from './routes/shareRoutes.js';
import returnRefundRoutes from './routes/returnRefundRoutes.js';
import notificationRoutes from './routes/notificationRoutes.js';

const app = express();

const staticAllowedOrigins = [
  "https://vishwakarma-engineer-work-shop-admin-git-main-neeraj-cb74.vercel.app",
  "https://vishwakarma-engineer-work-shop-frontend-git-main-neeraj-cb74.vercel.app",
  "https://vishwakarma-engineer-work-shop-admin.vercel.app",
  "https://vishwakarma-engineer-work-shop-frontend.vercel.app",
];

const envOrigins = [process.env.CLIENT_URL, process.env.ADMIN_URL]
  .filter(Boolean)
  .flatMap((urlStr) => urlStr.split(","))
  .map((origin) => origin.trim().replace(/\/$/, ""))
  .filter(Boolean);

const allowedOriginsSet = new Set([...staticAllowedOrigins, ...envOrigins]);

function isAllowedOrigin(origin) {
  if (!origin) return true; // allow mobile apps, curl, server-to-server
  const cleanOrigin = origin.trim().replace(/\/$/, "");

  // 1. Direct match in allowed list
  if (allowedOriginsSet.has(cleanOrigin)) return true;

  try {
    const requestUrl = new URL(cleanOrigin);
    const hostname = requestUrl.hostname.toLowerCase();

    // 2. Localhost & 127.0.0.1 on ANY port
    if (hostname === "localhost" || hostname === "127.0.0.1") {
      return true;
    }

    // 3. ANY Vercel deployment (preview branches, production, custom Vercel subdomains)
    if (hostname.endsWith(".vercel.app")) {
      return true;
    }

    // 4. ANY Render deployment
    if (hostname.endsWith(".onrender.com")) {
      return true;
    }
  } catch (err) {
    return false;
  }

  return false;
}

const corsOptions = {
  origin(origin, callback) {
    if (isAllowedOrigin(origin)) {
      return callback(null, true);
    }
    console.warn("Blocked CORS origin:", origin);
    return callback(null, false);
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With", "Accept", "Origin"],
  exposedHeaders: ["Content-Range", "X-Content-Range"],
  maxAge: 86400,
};

// Enable CORS & Preflight
app.use(cors(corsOptions));
app.options("*", cors(corsOptions));

// Explicit preflight fallback handler to guarantee preflight never fails
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization, X-Requested-With, Accept, Origin"
    );
  }
  if (req.method === "OPTIONS") {
    return res.sendStatus(200);
  }
  next();
});
app.use(express.json({ limit: '1mb' }));
const uploadsDir = path.resolve(__dirname, '../uploads');
app.use('/uploads', express.static(uploadsDir));
app.get('/api/health', (_req, res) => res.json({ status: 'ok', app: 'Vishwakarma Engineer Workshop API', version: '2.5.0-resend' }));
app.use('/api/auth', authRoutes);
app.use('/api/products', productRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/admin/orders', adminOrderRouter);
app.use('/api/enquiries', enquiryRoutes);
app.use('/api/workers', workerRoutes);
app.use('/api/offline-earnings', offlineEarningRoutes);
app.use('/api/material-inventory', materialInventoryRoutes);
app.use('/api', reviewRoutes);
app.use('/api/admin/reviews', adminReviewRouter);
app.use('/api/invoices', invoiceRoutes);
app.use('/api/admin/invoices', adminInvoiceRouter);
app.use('/api/quotations', quotationRoutes);
app.use('/api/shares', shareRoutes);
app.use('/api/admin/shares', adminShareRouter);
app.use('/api', returnRefundRoutes);
app.use('/api/notifications', notificationRoutes);
app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(err.name === 'MulterError' ? 400 : err.statusCode || 500)
    .json({ message: err.message || 'Server error.' });
});

const PORT = process.env.PORT || 5001;
await connectDB();
app.listen(PORT, () => {
  console.log(`API running on http://localhost:${PORT}`);

  // Auto Keep-Alive: Ping itself every 9 minutes to eliminate Render Free Tier cold starts
  const BACKEND_URL = process.env.RENDER_EXTERNAL_URL || 'https://vishwakarma-engineer-work-shop-backend.onrender.com';
  setInterval(() => {
    fetch(`${BACKEND_URL}/api/health`)
      .then((r) => r.json())
      .then((d) => console.log('✓ Render keep-alive ping:', d.status))
      .catch(() => {});
  }, 9 * 60 * 1000);
});
