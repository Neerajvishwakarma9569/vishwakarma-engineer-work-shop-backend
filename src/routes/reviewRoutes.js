import { Router } from 'express';
import { protect, adminOnly, optionalProtect } from '../middleware/auth.js';
import {
  getProductReviews,
  checkReviewEligibility,
  createReview,
  updateReview,
  deleteReview,
  toggleHelpful,
  adminGetReviews,
  adminToggleHideReview,
} from '../controllers/reviewController.js';

const router = Router();

// ================= PRODUCT REVIEWS (CUSTOMER & PUBLIC) =================
// Get reviews for a product (public, optional auth to check if current user liked/owns review)
router.get('/products/:id/reviews', optionalProtect, getProductReviews);

// Check if logged-in customer is eligible to review (must have purchased the product)
router.get('/products/:id/reviews/eligibility', protect, checkReviewEligibility);

// Submit a new review for a product (verified purchasers only)
router.post('/products/:id/reviews', protect, createReview);

// Edit an existing review (owner or admin)
router.put('/reviews/:id', protect, updateReview);

// Delete a review (owner or admin)
router.delete('/reviews/:id', protect, deleteReview);

// Toggle helpful button on a review
router.post('/reviews/:id/helpful', protect, toggleHelpful);

// ================= ADMIN REVIEW MODERATION =================
export const adminReviewRouter = Router();
adminReviewRouter.use(protect, adminOnly);

// List all reviews across all products with search & filter
adminReviewRouter.get('/', adminGetReviews);

// Hide / Unhide inappropriate or abusive reviews
adminReviewRouter.patch('/:id/hide', adminToggleHideReview);

// Permanently delete a review
adminReviewRouter.delete('/:id', deleteReview);

export default router;
