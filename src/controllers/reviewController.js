import mongoose from 'mongoose';
import Review from '../models/Review.js';
import Product from '../models/Product.js';
import Order from '../models/Order.js';

// Helper to round number to 1 decimal place
const round = (val) => (val ? Math.round(val * 10) / 10 : 0);

// Recalculates and updates product's aggregated review stats
export async function updateProductReviewStats(productId) {
  try {
    const stats = await Review.aggregate([
      {
        $match: {
          product: new mongoose.Types.ObjectId(productId),
          isHidden: false,
        },
      },
      {
        $group: {
          _id: '$product',
          count: { $sum: 1 },
          avgRating: { $avg: '$rating' },
          avgMaterial: { $avg: '$materialQuality' },
          avgFinishing: { $avg: '$finishingQuality' },
          avgDesign: { $avg: '$designQuality' },
          avgDelivery: { $avg: '$deliveryExperience' },
        },
      },
    ]);

    const stat = stats[0];
    await Product.findByIdAndUpdate(productId, {
      reviewCount: stat ? stat.count : 0,
      averageRating: stat ? round(stat.avgRating) : 0,
      materialQualityAvg: stat ? round(stat.avgMaterial) : 0,
      finishingQualityAvg: stat ? round(stat.avgFinishing) : 0,
      designQualityAvg: stat ? round(stat.avgDesign) : 0,
      deliveryExperienceAvg: stat ? round(stat.avgDelivery) : 0,
    });
  } catch (error) {
    console.error('Error updating product review stats:', error);
  }
}

// Get reviews for a product with full statistics, distribution, and sorting
export async function getProductReviews(req, res) {
  try {
    const { id: productId } = req.params;
    const { sort = 'latest', page = 1, limit = 10 } = req.query;

    if (!mongoose.Types.ObjectId.isValid(productId)) {
      return res.status(400).json({ message: 'Invalid product ID.' });
    }

    const matchFilter = {
      product: new mongoose.Types.ObjectId(productId),
      isHidden: false,
    };

    // Determine sort ordering
    let sortOption = { createdAt: -1 };
    if (sort === 'highest') {
      sortOption = { rating: -1, createdAt: -1 };
    } else if (sort === 'lowest') {
      sortOption = { rating: 1, createdAt: -1 };
    } else if (sort === 'helpful') {
      sortOption = { helpfulCount: -1, createdAt: -1 };
    } else {
      sortOption = { createdAt: -1 };
    }

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(50, Math.max(1, parseInt(limit, 10) || 10));

    // Calculate aggregated review stats (Average & Quality sub-ratings & 5-to-1 Star breakdown)
    const [aggregateStats, reviews, totalMatching] = await Promise.all([
      Review.aggregate([
        { $match: matchFilter },
        {
          $group: {
            _id: '$product',
            total: { $sum: 1 },
            avgRating: { $avg: '$rating' },
            avgMaterial: { $avg: '$materialQuality' },
            avgFinishing: { $avg: '$finishingQuality' },
            avgDesign: { $avg: '$designQuality' },
            avgDelivery: { $avg: '$deliveryExperience' },
            fiveStar: { $sum: { $cond: [{ $eq: ['$rating', 5] }, 1, 0] } },
            fourStar: { $sum: { $cond: [{ $eq: ['$rating', 4] }, 1, 0] } },
            threeStar: { $sum: { $cond: [{ $eq: ['$rating', 3] }, 1, 0] } },
            twoStar: { $sum: { $cond: [{ $eq: ['$rating', 2] }, 1, 0] } },
            oneStar: { $sum: { $cond: [{ $eq: ['$rating', 1] }, 1, 0] } },
          },
        },
      ]),
      Review.find(matchFilter)
        .sort(sortOption)
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .lean(),
      Review.countDocuments(matchFilter),
    ]);

    const stat = aggregateStats[0] || {
      total: 0,
      avgRating: 0,
      avgMaterial: 0,
      avgFinishing: 0,
      avgDesign: 0,
      avgDelivery: 0,
      fiveStar: 0,
      fourStar: 0,
      threeStar: 0,
      twoStar: 0,
      oneStar: 0,
    };

    const total = stat.total || 0;
    const calcPercent = (count) => (total > 0 ? Math.round((count / total) * 100) : 0);

    const stats = {
      totalReviews: total,
      averageRating: round(stat.avgRating),
      materialQualityAvg: round(stat.avgMaterial),
      finishingQualityAvg: round(stat.avgFinishing),
      designQualityAvg: round(stat.avgDesign),
      deliveryExperienceAvg: round(stat.avgDelivery),
      distribution: {
        5: { count: stat.fiveStar, percent: calcPercent(stat.fiveStar) },
        4: { count: stat.fourStar, percent: calcPercent(stat.fourStar) },
        3: { count: stat.threeStar, percent: calcPercent(stat.threeStar) },
        2: { count: stat.twoStar, percent: calcPercent(stat.twoStar) },
        1: { count: stat.oneStar, percent: calcPercent(stat.oneStar) },
      },
    };

    // Enrich reviews with user-specific flags (helpful vote, own review)
    const currentUserId = req.user?._id ? String(req.user._id) : null;
    const enrichedReviews = reviews.map((rev) => ({
      ...rev,
      hasVotedHelpful: currentUserId
        ? rev.helpfulVotes?.some((id) => String(id) === currentUserId) || false
        : false,
      isOwnReview: currentUserId ? String(rev.user) === currentUserId : false,
    }));

    return res.json({
      stats,
      reviews: enrichedReviews,
      pagination: {
        total: totalMatching,
        page: pageNum,
        pages: Math.ceil(totalMatching / limitNum) || 1,
      },
    });
  } catch (error) {
    console.error('Get product reviews error:', error);
    return res.status(500).json({ message: 'Could not fetch product reviews.' });
  }
}

// Check if current user is eligible to write/edit a review
export async function checkReviewEligibility(req, res) {
  try {
    const { id: productId } = req.params;
    const userId = req.user._id;

    if (!mongoose.Types.ObjectId.isValid(productId)) {
      return res.status(400).json({ message: 'Invalid product ID.' });
    }

    // Check if user already reviewed this product
    const existingReview = await Review.findOne({
      product: productId,
      user: userId,
    }).lean();

    // Check if user has ordered this product in any non-cancelled order
    const qualifyingOrder = await Order.findOne({
      user: userId,
      'items.product': productId,
      status: { $ne: 'cancelled' },
    })
      .sort({ createdAt: -1 })
      .lean();

    const isPurchaser = Boolean(qualifyingOrder);

    return res.json({
      isPurchaser,
      canReview: isPurchaser && !existingReview,
      hasReviewed: Boolean(existingReview),
      userReview: existingReview || null,
      orderId: qualifyingOrder?._id || null,
      purchaseDate: qualifyingOrder?.createdAt || null,
    });
  } catch (error) {
    console.error('Check review eligibility error:', error);
    return res.status(500).json({ message: 'Could not check review eligibility.' });
  }
}

// Create a new product review (Verified purchasers only, 1 per user)
export async function createReview(req, res) {
  try {
    const { id: productId } = req.params;
    const userId = req.user._id;

    if (!mongoose.Types.ObjectId.isValid(productId)) {
      return res.status(400).json({ message: 'Invalid product ID.' });
    }

    const {
      rating,
      materialQuality,
      finishingQuality,
      designQuality,
      deliveryExperience,
      title = '',
      comment = '',
    } = req.body;

    // Validate overall rating
    const numRating = Number(rating);
    if (!Number.isInteger(numRating) || numRating < 1 || numRating > 5) {
      return res.status(400).json({ message: 'Please provide an overall rating from 1 to 5 stars.' });
    }

    // Validate 4 quality sub-ratings
    const numMaterial = Number(materialQuality);
    const numFinishing = Number(finishingQuality);
    const numDesign = Number(designQuality);
    const numDelivery = Number(deliveryExperience);

    if (
      !Number.isInteger(numMaterial) || numMaterial < 1 || numMaterial > 5 ||
      !Number.isInteger(numFinishing) || numFinishing < 1 || numFinishing > 5 ||
      !Number.isInteger(numDesign) || numDesign < 1 || numDesign > 5 ||
      !Number.isInteger(numDelivery) || numDelivery < 1 || numDelivery > 5
    ) {
      return res.status(400).json({
        message: 'Please provide ratings (1-5) for Material, Finishing, Design, and Delivery Experience.',
      });
    }

    // Validate comment
    if (!comment || typeof comment !== 'string' || comment.trim().length < 5) {
      return res.status(400).json({
        message: 'Please write a review comment with at least 5 characters.',
      });
    }

    // Check if user already reviewed
    const alreadyReviewed = await Review.findOne({ product: productId, user: userId });
    if (alreadyReviewed) {
      return res.status(400).json({
        message: 'You have already reviewed this product. You can update or delete your existing review.',
      });
    }

    // Verify customer purchase: order must contain this product and not be cancelled
    const verifiedOrder = await Order.findOne({
      user: userId,
      'items.product': productId,
      status: { $ne: 'cancelled' },
    }).sort({ createdAt: -1 });

    if (!verifiedOrder) {
      return res.status(403).json({
        message: 'Only verified purchasers who have ordered this product can write a review. (केवल वही ग्राहक रिव्यू दे सकते हैं जिन्होंने यह प्रोडक्ट खरीदा है।)',
      });
    }

    // Create review
    const review = await Review.create({
      product: productId,
      user: userId,
      order: verifiedOrder._id,
      userName: req.user.name || 'Verified Customer',
      userEmail: req.user.email || '',
      rating: numRating,
      materialQuality: numMaterial,
      finishingQuality: numFinishing,
      designQuality: numDesign,
      deliveryExperience: numDelivery,
      title: title.trim(),
      comment: comment.trim(),
      isVerifiedPurchase: true,
      helpfulVotes: [],
      helpfulCount: 0,
      isHidden: false,
    });

    // Update product review averages
    await updateProductReviewStats(productId);

    return res.status(201).json({
      message: 'Thank you! Your review has been submitted successfully.',
      review,
    });
  } catch (error) {
    console.error('Create review error:', error);
    if (error.code === 11000) {
      return res.status(400).json({ message: 'You have already reviewed this product.' });
    }
    return res.status(500).json({ message: 'Could not submit your review.' });
  }
}

// Update existing review (Customer or Admin)
export async function updateReview(req, res) {
  try {
    const { id: reviewId } = req.params;
    const userId = req.user._id;

    if (!mongoose.Types.ObjectId.isValid(reviewId)) {
      return res.status(400).json({ message: 'Invalid review ID.' });
    }

    const review = await Review.findById(reviewId);
    if (!review) {
      return res.status(404).json({ message: 'Review not found.' });
    }

    // Check ownership
    const isOwner = review.user.equals(userId);
    const isAdmin = req.user.role === 'admin';
    if (!isOwner && !isAdmin) {
      return res.status(403).json({ message: 'You can only edit your own review.' });
    }

    const {
      rating,
      materialQuality,
      finishingQuality,
      designQuality,
      deliveryExperience,
      title,
      comment,
    } = req.body;

    if (rating !== undefined) {
      const numRating = Number(rating);
      if (!Number.isInteger(numRating) || numRating < 1 || numRating > 5) {
        return res.status(400).json({ message: 'Overall rating must be between 1 and 5.' });
      }
      review.rating = numRating;
    }

    if (materialQuality !== undefined) review.materialQuality = Number(materialQuality);
    if (finishingQuality !== undefined) review.finishingQuality = Number(finishingQuality);
    if (designQuality !== undefined) review.designQuality = Number(designQuality);
    if (deliveryExperience !== undefined) review.deliveryExperience = Number(deliveryExperience);

    if (title !== undefined) review.title = String(title).trim();
    if (comment !== undefined) {
      if (typeof comment !== 'string' || comment.trim().length < 5) {
        return res.status(400).json({ message: 'Review comment must have at least 5 characters.' });
      }
      review.comment = comment.trim();
    }

    await review.save();
    await updateProductReviewStats(review.product);

    return res.json({
      message: 'Review updated successfully.',
      review,
    });
  } catch (error) {
    console.error('Update review error:', error);
    return res.status(500).json({ message: 'Could not update review.' });
  }
}

// Delete review (Customer can delete own review, Admin can delete any)
export async function deleteReview(req, res) {
  try {
    const { id: reviewId } = req.params;
    const userId = req.user._id;

    if (!mongoose.Types.ObjectId.isValid(reviewId)) {
      return res.status(400).json({ message: 'Invalid review ID.' });
    }

    const review = await Review.findById(reviewId);
    if (!review) {
      return res.status(404).json({ message: 'Review not found.' });
    }

    const isOwner = review.user.equals(userId);
    const isAdmin = req.user.role === 'admin';
    if (!isOwner && !isAdmin) {
      return res.status(403).json({ message: 'You can only delete your own review.' });
    }

    const productId = review.product;
    await Review.deleteOne({ _id: reviewId });
    await updateProductReviewStats(productId);

    return res.json({ message: 'Review deleted successfully.' });
  } catch (error) {
    console.error('Delete review error:', error);
    return res.status(500).json({ message: 'Could not delete review.' });
  }
}

// Toggle Helpful vote on a review
export async function toggleHelpful(req, res) {
  try {
    const { id: reviewId } = req.params;
    const userId = req.user._id;

    if (!mongoose.Types.ObjectId.isValid(reviewId)) {
      return res.status(400).json({ message: 'Invalid review ID.' });
    }

    const review = await Review.findById(reviewId);
    if (!review) {
      return res.status(404).json({ message: 'Review not found.' });
    }

    const hasVoted = review.helpfulVotes.some((id) => id.equals(userId));

    if (hasVoted) {
      // Remove vote
      review.helpfulVotes = review.helpfulVotes.filter((id) => !id.equals(userId));
      review.helpfulCount = Math.max(0, review.helpfulCount - 1);
    } else {
      // Add vote
      review.helpfulVotes.push(userId);
      review.helpfulCount += 1;
    }

    await review.save();

    return res.json({
      helpfulCount: review.helpfulCount,
      hasVoted: !hasVoted,
      message: !hasVoted ? 'Marked as helpful.' : 'Helpful vote removed.',
    });
  } catch (error) {
    console.error('Toggle helpful error:', error);
    return res.status(500).json({ message: 'Could not process helpful vote.' });
  }
}

// ================= ADMIN CONTROLLERS =================

// Admin: Get all reviews across all products with search & filter
export async function adminGetReviews(req, res) {
  try {
    const { search = '', filter = 'all', sort = 'latest', page = 1, limit = 20 } = req.query;

    const query = {};
    if (filter === 'hidden') {
      query.isHidden = true;
    } else if (filter === 'visible') {
      query.isHidden = false;
    }

    if (search.trim()) {
      const term = search.trim();
      query.$or = [
        { userName: { $regex: term, $options: 'i' } },
        { userEmail: { $regex: term, $options: 'i' } },
        { comment: { $regex: term, $options: 'i' } },
        { title: { $regex: term, $options: 'i' } },
      ];
    }

    let sortOption = { createdAt: -1 };
    if (sort === 'highest') sortOption = { rating: -1, createdAt: -1 };
    else if (sort === 'lowest') sortOption = { rating: 1, createdAt: -1 };
    else if (sort === 'helpful') sortOption = { helpfulCount: -1, createdAt: -1 };

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));

    const [reviews, total, totalCount, hiddenCount] = await Promise.all([
      Review.find(query)
        .populate('product', 'name image category price')
        .sort(sortOption)
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .lean(),
      Review.countDocuments(query),
      Review.countDocuments(),
      Review.countDocuments({ isHidden: true }),
    ]);

    return res.json({
      reviews,
      summary: {
        totalReviews: totalCount,
        hiddenReviews: hiddenCount,
        visibleReviews: totalCount - hiddenCount,
      },
      pagination: {
        total,
        page: pageNum,
        pages: Math.ceil(total / limitNum) || 1,
      },
    });
  } catch (error) {
    console.error('Admin get reviews error:', error);
    return res.status(500).json({ message: 'Could not fetch reviews.' });
  }
}

// Admin: Hide or Unhide a review
export async function adminToggleHideReview(req, res) {
  try {
    const { id: reviewId } = req.params;
    const { isHidden, reason = '' } = req.body;

    if (!mongoose.Types.ObjectId.isValid(reviewId)) {
      return res.status(400).json({ message: 'Invalid review ID.' });
    }

    const review = await Review.findById(reviewId);
    if (!review) {
      return res.status(404).json({ message: 'Review not found.' });
    }

    review.isHidden = typeof isHidden === 'boolean' ? isHidden : !review.isHidden;
    if (reason) review.hiddenReason = String(reason).trim();
    await review.save();

    // Recalculate stats for the product so hidden reviews don't skew the average
    await updateProductReviewStats(review.product);

    return res.json({
      message: review.isHidden ? 'Review has been hidden from public view.' : 'Review is now visible publicly.',
      review,
    });
  } catch (error) {
    console.error('Admin toggle hide review error:', error);
    return res.status(500).json({ message: 'Could not update review visibility.' });
  }
}
