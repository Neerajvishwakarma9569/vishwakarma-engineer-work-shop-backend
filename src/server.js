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

const allowedOrigins = (
  process.env.CLIENT_URL ||
  "https://vishwakarma-engineer-work-shop-admin-git-main-neeraj-cb74.vercel.app,https://vishwakarma-engineer-work-shop-frontend-git-main-neeraj-cb74.vercel.app"
)
  .split(",")
  .map((origin) => origin.trim().replace(/\/$/, ""))
  .filter(Boolean);

const corsOptions = {
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin.replace(/\/$/, ""))) {
      return callback(null, true);
    }

    try {
      const requestUrl = new URL(origin);

      if (
        ["localhost", "127.0.0.1"].includes(requestUrl.hostname) &&
        requestUrl.protocol === "http:" &&
        /^517[0-9]$/.test(requestUrl.port)
      ) {
        return callback(null, true);
      }
    } catch {}

    console.log("Blocked CORS origin:", origin);
    return callback(new Error("Not allowed by CORS"));
  },

  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
};

app.use(cors(corsOptions));
app.use(express.json({ limit: '1mb' }));
const uploadsDir = path.resolve(__dirname, '../uploads');
app.use('/uploads', express.static(uploadsDir));
app.get('/api/health', (_req, res) => res.json({ status: 'ok', app: 'Vishwakarma Engineer Workshop API' }));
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
app.listen(PORT, () => console.log(`API running on http://localhost:${PORT}`));
