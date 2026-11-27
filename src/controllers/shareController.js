import mongoose from 'mongoose';
import ProductShare from '../models/ProductShare.js';
import Product from '../models/Product.js';

/**
 * Record a product share event
 * Public or Authenticated (via optionalProtect)
 * POST /api/shares/:productId or POST /api/products/:id/share
 */
export async function recordProductShare(req, res) {
  try {
    const { productId, id } = req.params;
    const targetProductId = productId || id;

    if (!mongoose.Types.ObjectId.isValid(targetProductId)) {
      return res.status(400).json({ message: 'Invalid product ID.' });
    }

    const product = await Product.findById(targetProductId);
    if (!product) {
      return res.status(404).json({ message: 'Product not found.' });
    }

    const { platform = 'copy_link', sharedUrl = '', guestName = '', guestEmail = '' } = req.body;

    const allowedPlatforms = [
      'whatsapp',
      'facebook',
      'twitter',
      'telegram',
      'linkedin',
      'copy_link',
      'native_share',
      'email',
      'other',
    ];

    const safePlatform = allowedPlatforms.includes(platform) ? platform : 'other';

    // Determine user identity
    let userId = null;
    let userName = 'Guest Visitor';
    let userEmail = '';
    let userPhone = '';
    let userRole = 'guest';

    if (req.user) {
      userId = req.user._id;
      userName = req.user.name || 'Registered Customer';
      userEmail = req.user.email || '';
      userPhone = req.user.phone || '';
      userRole = req.user.role || 'customer';
    } else {
      if (guestName && typeof guestName === 'string') {
        userName = guestName.trim().slice(0, 50);
      }
      if (guestEmail && typeof guestEmail === 'string') {
        userEmail = guestEmail.trim().slice(0, 80).toLowerCase();
      }
    }

    // Extract client IP and user agent safely
    const ipAddress = (
      req.headers['x-forwarded-for'] ||
      req.socket?.remoteAddress ||
      ''
    ).toString().split(',')[0].trim();

    const userAgent = (req.headers['user-agent'] || '').slice(0, 255);
    const referrer = (req.headers['referer'] || req.headers['referrer'] || '').slice(0, 255);

    // Create share record
    const shareRecord = await ProductShare.create({
      product: product._id,
      user: userId,
      userName,
      userEmail,
      userPhone,
      userRole,
      platform: safePlatform,
      sharedUrl: (sharedUrl || '').slice(0, 500),
      ipAddress,
      userAgent,
      referrer,
    });

    // Atomically increment product share count
    const updatedProduct = await Product.findByIdAndUpdate(
      product._id,
      { $inc: { shareCount: 1 } },
      { new: true, select: 'shareCount name' }
    );

    return res.status(201).json({
      success: true,
      message: 'Product share recorded successfully.',
      shareCount: updatedProduct ? updatedProduct.shareCount : product.shareCount + 1,
      shareId: shareRecord._id,
    });
  } catch (error) {
    console.error('Error recording product share:', error);
    return res.status(500).json({
      message: 'Failed to record product share.',
      error: error.message,
    });
  }
}

/**
 * Get Product Share Analytics & Overview
 * Admin Only
 * GET /api/admin/shares/analytics
 */
export async function getShareAnalytics(_req, res) {
  try {
    const totalShares = await ProductShare.countDocuments();

    // Group by platform
    const platformGrouping = await ProductShare.aggregate([
      {
        $group: {
          _id: '$platform',
          count: { $sum: 1 },
        },
      },
      { $sort: { count: -1 } },
    ]);

    const sharesByPlatform = platformGrouping.reduce((acc, curr) => {
      acc[curr._id] = curr.count;
      return acc;
    }, {});

    // Registered user vs Guest breakdown
    const userBreakdownRaw = await ProductShare.aggregate([
      {
        $group: {
          _id: { $cond: [{ $ifNull: ['$user', false] }, 'registered', 'guest'] },
          count: { $sum: 1 },
        },
      },
    ]);

    const userBreakdown = {
      registered: 0,
      guest: 0,
    };
    userBreakdownRaw.forEach((item) => {
      if (item._id === 'registered') userBreakdown.registered = item.count;
      if (item._id === 'guest') userBreakdown.guest = item.count;
    });

    // Top 10 Most Shared Products
    const topProductsRaw = await ProductShare.aggregate([
      {
        $group: {
          _id: '$product',
          shareCount: { $sum: 1 },
          lastSharedAt: { $max: '$createdAt' },
          platforms: { $push: '$platform' },
        },
      },
      { $sort: { shareCount: -1 } },
      { $limit: 10 },
      {
        $lookup: {
          from: 'products',
          localField: '_id',
          foreignField: '_id',
          as: 'productDetails',
        },
      },
      { $unwind: { path: '$productDetails', preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 1,
          shareCount: 1,
          lastSharedAt: 1,
          productName: '$productDetails.name',
          productImage: '$productDetails.image',
          productPrice: '$productDetails.price',
          productCategory: '$productDetails.category',
          platforms: 1,
        },
      },
    ]);

    // Top platforms for each product
    const topProducts = topProductsRaw.map((p) => {
      const counts = {};
      (p.platforms || []).forEach((plat) => {
        counts[plat] = (counts[plat] || 0) + 1;
      });
      let topPlatform = 'copy_link';
      let maxPlatCount = 0;
      Object.entries(counts).forEach(([k, v]) => {
        if (v > maxPlatCount) {
          maxPlatCount = v;
          topPlatform = k;
        }
      });
      return {
        _id: p._id,
        name: p.productName || 'Unknown Product',
        image: p.productImage || '',
        price: p.productPrice || 0,
        category: p.productCategory || 'General',
        shareCount: p.shareCount,
        lastSharedAt: p.lastSharedAt,
        topPlatform,
      };
    });

    // Shares in the last 14 days trend
    const fourteenDaysAgo = new Date();
    fourteenDaysAgo.setDate(fourteenDaysAgo.getDate() - 14);

    const trendRaw = await ProductShare.aggregate([
      {
        $match: {
          createdAt: { $gte: fourteenDaysAgo },
        },
      },
      {
        $group: {
          _id: {
            $dateToString: { format: '%Y-%m-%d', date: '$createdAt' },
          },
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]);

    return res.json({
      success: true,
      stats: {
        totalShares,
        sharesByPlatform,
        userBreakdown,
        topProducts,
        trend: trendRaw,
      },
    });
  } catch (error) {
    console.error('Error fetching share analytics:', error);
    return res.status(500).json({
      message: 'Failed to fetch share analytics.',
      error: error.message,
    });
  }
}

/**
 * Get Share Logs with Pagination & Filters
 * Admin Only
 * GET /api/admin/shares/logs
 */
export async function getShareLogs(req, res) {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 15));
    const skip = (page - 1) * limit;

    const { platform, productId, userType, search } = req.query;

    const filter = {};

    if (platform && platform !== 'all') {
      filter.platform = platform;
    }

    if (productId && mongoose.Types.ObjectId.isValid(productId)) {
      filter.product = new mongoose.Types.ObjectId(productId);
    }

    if (userType === 'registered') {
      filter.user = { $ne: null };
    } else if (userType === 'guest') {
      filter.user = null;
    }

    if (search && search.trim()) {
      const searchRegex = new RegExp(search.trim(), 'i');
      filter.$or = [
        { userName: searchRegex },
        { userEmail: searchRegex },
        { ipAddress: searchRegex },
      ];
    }

    const total = await ProductShare.countDocuments(filter);

    const shares = await ProductShare.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('product', 'name image price category')
      .populate('user', 'name email role phone')
      .lean();

    return res.json({
      success: true,
      shares,
      pagination: {
        total,
        page,
        pages: Math.ceil(total / limit) || 1,
        limit,
      },
    });
  } catch (error) {
    console.error('Error fetching share logs:', error);
    return res.status(500).json({
      message: 'Failed to fetch share logs.',
      error: error.message,
    });
  }
}

/**
 * Delete a share log entry
 * Admin Only
 * DELETE /api/admin/shares/:id
 */
export async function deleteShareLog(req, res) {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid share ID.' });
    }

    const share = await ProductShare.findByIdAndDelete(id);
    if (!share) {
      return res.status(404).json({ message: 'Share log not found.' });
    }

    // Decrement product share count if above 0
    if (share.product) {
      await Product.findByIdAndUpdate(share.product, {
        $inc: { shareCount: -1 },
      });
    }

    return res.json({
      success: true,
      message: 'Share log deleted successfully.',
    });
  } catch (error) {
    console.error('Error deleting share log:', error);
    return res.status(500).json({
      message: 'Failed to delete share log.',
      error: error.message,
    });
  }
}
