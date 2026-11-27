import mongoose from 'mongoose';
import crypto from 'crypto';
import Order from '../models/Order.js';
import Product from '../models/Product.js';
import CancellationRequest from '../models/CancellationRequest.js';
import ReturnRequest from '../models/ReturnRequest.js';
import Refund from '../models/Refund.js';
import Notification from '../models/Notification.js';
import { getRazorpay } from '../config/razorpay.js';
import { uploadMedia } from '../utils/uploadImage.js';

function roundMoney(val) {
  return Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;
}

// Helper to create notifications
async function createNotification({ recipient = null, forRole = 'admin', type, title, message, data = {} }) {
  try {
    await Notification.create({
      recipient,
      forRole,
      type,
      title,
      message,
      data,
    });
  } catch (err) {
    console.error('Failed to create notification:', err);
  }
}

/* ==========================================================================
   1. CANCELLATION REQUESTS
   ========================================================================== */

export async function createCancellationRequest(req, res) {
  try {
    const { orderId, reason, comments } = req.body;
    if (!orderId || !mongoose.Types.ObjectId.isValid(orderId)) {
      return res.status(400).json({ message: 'Valid Order ID is required.' });
    }
    if (!reason || !reason.trim()) {
      return res.status(400).json({ message: 'Cancellation reason is required.' });
    }

    const order = await Order.findOne({ _id: orderId, user: req.user._id });
    if (!order) {
      return res.status(404).json({ message: 'Order not found in your account.' });
    }

    const currentStatus = order.orderStatus || order.status;
    const cancellableStatuses = ['pending', 'confirmed'];

    if (!cancellableStatuses.includes(currentStatus)) {
      if (['in-progress', 'shipped', 'out-for-delivery', 'delivered', 'completed'].includes(currentStatus)) {
        return res.status(400).json({
          message: `This order is already '${currentStatus}' and cannot be cancelled directly. Please contact workshop support.`,
        });
      }
      if (currentStatus === 'cancelled') {
        return res.status(400).json({ message: 'This order is already cancelled.' });
      }
    }

    // Check for existing active cancellation request
    const existing = await CancellationRequest.findOne({
      order: order._id,
      status: { $in: ['Cancellation Requested', 'Under Review', 'Approved'] },
    });
    if (existing) {
      return res.status(400).json({
        message: `A cancellation request (${existing.requestId}) has already been submitted for this order. Current status: ${existing.status}`,
      });
    }

    const totalAmount = roundMoney(order.totalAmount);
    const isPaidOnline = order.paymentStatus === 'paid' && order.paymentMethod === 'online';

    // Create Cancellation Request in MongoDB
    const cancellation = new CancellationRequest({
      order: order._id,
      user: req.user._id,
      customerName: req.user.name || order.customerName,
      customerEmail: req.user.email,
      customerPhone: req.user.phone || order.phone,
      reason: reason.trim(),
      comments: (comments || '').trim(),
      status: 'Cancellation Requested',
      orderAmount: totalAmount,
      refundAmount: isPaidOnline ? totalAmount : 0,
      paymentMethod: order.paymentMethod || 'online',
      paymentId: order.razorpayPaymentId || null,
      timeline: [
        {
          status: 'Cancellation Requested',
          message: `Cancellation requested by customer. Reason: ${reason.trim()}`,
          updatedBy: req.user.name || 'Customer',
          updatedAt: new Date(),
        },
      ],
    });

    // If paid online, also initialize a corresponding Refund record
    if (isPaidOnline && order.razorpayPaymentId) {
      const refundRecord = new Refund({
        order: order._id,
        user: req.user._id,
        cancellationRequest: cancellation._id,
        amount: totalAmount,
        currency: 'INR',
        paymentMethod: 'online',
        razorpayPaymentId: order.razorpayPaymentId,
        status: 'Refund Requested',
        type: 'full',
      });
      await refundRecord.save();
      cancellation.refund = refundRecord._id;
    }

    await cancellation.save();

    // Create Notification for Admin
    await createNotification({
      forRole: 'admin',
      type: 'cancellation_requested',
      title: `New Order Cancellation: #${cancellation.requestId}`,
      message: `${cancellation.customerName} requested cancellation for Order #${order._id.slice(-6).toUpperCase()}. Reason: ${cancellation.reason}`,
      data: {
        orderId: order._id,
        requestId: cancellation.requestId,
        customerName: cancellation.customerName,
        customerEmail: cancellation.customerEmail,
        amount: totalAmount,
        status: cancellation.status,
        link: '/archived-orders',
      },
    });

    return res.status(201).json({
      message: 'Cancellation request submitted successfully. Our team will review it shortly.',
      cancellation,
    });
  } catch (error) {
    console.error('createCancellationRequest error:', error);
    return res.status(500).json({ message: error.message || 'Could not submit cancellation request.' });
  }
}

export async function getMyCancellations(req, res) {
  try {
    const list = await CancellationRequest.find({ user: req.user._id })
      .populate('order', 'items totalAmount status paymentStatus createdAt')
      .populate('refund')
      .sort({ createdAt: -1 });

    return res.json(list);
  } catch (error) {
    console.error('getMyCancellations error:', error);
    return res.status(500).json({ message: 'Could not load your cancellation requests.' });
  }
}

export async function getAllCancellations(req, res) {
  try {
    const { status, search } = req.query;
    const filter = {};

    if (status && status !== 'all') {
      filter.status = status;
    }

    if (search && search.trim()) {
      const s = search.trim();
      filter.$or = [
        { requestId: { $regex: s, $options: 'i' } },
        { customerName: { $regex: s, $options: 'i' } },
        { customerEmail: { $regex: s, $options: 'i' } },
        { customerPhone: { $regex: s, $options: 'i' } },
      ];
    }

    const cancellations = await CancellationRequest.find(filter)
      .populate('order')
      .populate('refund')
      .sort({ createdAt: -1 });

    return res.json(cancellations);
  } catch (error) {
    console.error('getAllCancellations error:', error);
    return res.status(500).json({ message: 'Could not load cancellations.' });
  }
}

export async function reviewCancellation(req, res) {
  try {
    const { id } = req.params;
    const { action, rejectionReason, adminNotes } = req.body;

    if (!['approve', 'reject'].includes(action)) {
      return res.status(400).json({ message: "Action must be either 'approve' or 'reject'." });
    }

    const cancellation = await CancellationRequest.findById(id).populate('order');
    if (!cancellation) {
      return res.status(404).json({ message: 'Cancellation request not found.' });
    }

    if (['Approved', 'Rejected', 'Cancelled'].includes(cancellation.status)) {
      return res.status(400).json({ message: `This request is already '${cancellation.status}'.` });
    }

    if (action === 'reject') {
      if (!rejectionReason || !rejectionReason.trim()) {
        return res.status(400).json({ message: 'A rejection reason is required before rejecting.' });
      }

      cancellation.status = 'Rejected';
      cancellation.rejectionReason = rejectionReason.trim();
      cancellation.adminNotes = (adminNotes || '').trim();
      cancellation.reviewedBy = req.user._id;
      cancellation.reviewedAt = new Date();
      cancellation.timeline.push({
        status: 'Rejected',
        message: `Cancellation rejected by admin: ${rejectionReason.trim()}`,
        updatedBy: req.user.name || 'Admin',
        updatedAt: new Date(),
      });

      // Update linked refund if exists
      if (cancellation.refund) {
        await Refund.findByIdAndUpdate(cancellation.refund, {
          status: 'Refund Rejected',
          failureReason: `Cancellation rejected: ${rejectionReason.trim()}`,
        });
      }

      await cancellation.save();

      // Notify customer
      await createNotification({
        recipient: cancellation.user,
        forRole: 'customer',
        type: 'cancellation_updated',
        title: `Cancellation Request #${cancellation.requestId} Rejected`,
        message: `Your cancellation request was rejected. Reason: ${rejectionReason.trim()}`,
        data: {
          requestId: cancellation.requestId,
          status: 'Rejected',
        },
      });

      return res.json({ message: 'Cancellation request has been rejected.', cancellation });
    }

    // Approve
    cancellation.status = 'Approved';
    cancellation.adminNotes = (adminNotes || '').trim();
    cancellation.reviewedBy = req.user._id;
    cancellation.reviewedAt = new Date();
    cancellation.timeline.push({
      status: 'Approved',
      message: 'Cancellation approved by workshop admin.',
      updatedBy: req.user.name || 'Admin',
      updatedAt: new Date(),
    });

    await cancellation.save();

    // Update the Order status to 'cancelled'
    if (cancellation.order) {
      const order = await Order.findById(cancellation.order._id || cancellation.order);
      if (order) {
        order.status = 'cancelled';
        order.cancellation = {
          cancelledAt: new Date(),
          cancelledBy: req.user._id,
          cancelledByName: req.user.name || 'Admin',
          cancelledByEmail: req.user.email || 'admin@workshop.com',
          cancelledByRole: 'admin',
        };
        order.trackingHistory.push({
          status: 'cancelled',
          message: 'Order cancelled upon approved cancellation request.',
          updatedBy: req.user._id,
          updatedByName: req.user.name || 'Admin',
          updatedAt: new Date(),
        });
        await order.save();
      }
    }

    // If refund exists, approve it for processing
    if (cancellation.refund) {
      await Refund.findByIdAndUpdate(cancellation.refund, {
        status: 'Refund Approved',
        adminRemarks: `Approved with cancellation #${cancellation.requestId}`,
      });
    }

    // Notify customer
    await createNotification({
      recipient: cancellation.user,
      forRole: 'customer',
      type: 'cancellation_updated',
      title: `Cancellation Request #${cancellation.requestId} Approved`,
      message: `Your cancellation for Order #${cancellation.order ? (cancellation.order._id || cancellation.order).toString().slice(-6).toUpperCase() : ''} has been approved.`,
      data: {
        requestId: cancellation.requestId,
        status: 'Approved',
      },
    });

    return res.json({ message: 'Cancellation request approved.', cancellation });
  } catch (error) {
    console.error('reviewCancellation error:', error);
    return res.status(500).json({ message: error.message || 'Could not review cancellation.' });
  }
}

/* ==========================================================================
   2. RETURN & REPLACEMENT REQUESTS
   ========================================================================== */

export async function createReturnRequest(req, res) {
  try {
    const { orderId, productId, quantity, reason, description } = req.body;

    if (!orderId || !mongoose.Types.ObjectId.isValid(orderId)) {
      return res.status(400).json({ message: 'Valid Order ID is required.' });
    }
    if (!productId || !mongoose.Types.ObjectId.isValid(productId)) {
      return res.status(400).json({ message: 'Valid Product ID is required.' });
    }
    const returnQty = Number(quantity);
    if (!returnQty || returnQty < 1) {
      return res.status(400).json({ message: 'Return quantity must be at least 1.' });
    }
    if (!reason) {
      return res.status(400).json({ message: 'Please select a valid return reason.' });
    }
    if (!description || !description.trim()) {
      return res.status(400).json({ message: 'Detailed description of the issue is required.' });
    }

    const order = await Order.findOne({ _id: orderId, user: req.user._id });
    if (!order) {
      return res.status(404).json({ message: 'Order not found in your account.' });
    }

    const currentStatus = order.orderStatus || order.status;
    if (!['delivered', 'completed'].includes(currentStatus)) {
      return res.status(400).json({
        message: `Only delivered orders are eligible for return. Current order status: '${currentStatus}'.`,
      });
    }

    // Find the item in order
    const orderItem = order.items.find(
      (it) => it.product && it.product.toString() === productId.toString()
    );
    if (!orderItem) {
      return res.status(404).json({ message: 'Selected product is not found in this order.' });
    }

    if (returnQty > orderItem.quantity) {
      return res.status(400).json({
        message: `Return quantity (${returnQty}) cannot exceed purchased quantity (${orderItem.quantity}).`,
      });
    }

    // Custom product validation according to disclosure
    const isCustom = Boolean(orderItem.heightCm || orderItem.widthCm);
    if (isCustom && !['Damaged Product', 'Defective Product', 'Wrong Product Received'].includes(reason)) {
      return res.status(400).json({
        message:
          'Custom dimension and fabricated items can only be returned in case of defect, transit damage, or wrong product received as per our Return Policy.',
      });
    }

    // Check for duplicate return request on the same item
    const existing = await ReturnRequest.findOne({
      order: order._id,
      'item.product': orderItem.product,
      status: { $in: ['Return Requested', 'Under Review', 'Approved'] },
    });
    if (existing) {
      return res.status(400).json({
        message: `A return request (${existing.requestId}) for this item is already active. Current status: ${existing.status}`,
      });
    }

    // Upload proof images to Cloudinary
    const proofImages = [];
    const files = req.files || [];
    for (const file of files) {
      if (file.buffer) {
        try {
          const uploadRes = await uploadMedia(file.buffer, 'image', 'vishwakarma-workshop/returns');
          proofImages.push(uploadRes.secure_url);
        } catch (upErr) {
          console.error('Proof image upload error:', upErr);
        }
      }
    }

    const itemPrice = Number(orderItem.price || 0);
    const refundAmount = roundMoney(itemPrice * returnQty);

    const returnReq = new ReturnRequest({
      order: order._id,
      user: req.user._id,
      customerName: req.user.name || order.customerName,
      customerEmail: req.user.email,
      customerPhone: req.user.phone || order.phone,
      item: {
        product: orderItem.product,
        name: orderItem.name,
        image: orderItem.image || '',
        price: itemPrice,
        quantity: returnQty,
        itemTotal: refundAmount,
        isCustom,
      },
      reason,
      description: description.trim(),
      proofImages,
      status: 'Return Requested',
      refundAmount,
      paymentMethod: order.paymentMethod || 'online',
      paymentId: order.razorpayPaymentId || null,
      timeline: [
        {
          status: 'Return Requested',
          message: `Return requested for ${returnQty}x ${orderItem.name}. Reason: ${reason}`,
          updatedBy: req.user.name || 'Customer',
          updatedAt: new Date(),
        },
      ],
    });

    // If order was paid online, prepare a linked Refund record
    if (order.paymentStatus === 'paid' && order.razorpayPaymentId) {
      const refundRecord = new Refund({
        order: order._id,
        user: req.user._id,
        returnRequest: returnReq._id,
        amount: refundAmount,
        currency: 'INR',
        paymentMethod: 'online',
        razorpayPaymentId: order.razorpayPaymentId,
        status: 'Refund Requested',
        type: returnQty === orderItem.quantity && order.items.length === 1 ? 'full' : 'partial',
      });
      await refundRecord.save();
      returnReq.refund = refundRecord._id;
    }

    await returnReq.save();

    // Create Notification for Admin
    await createNotification({
      forRole: 'admin',
      type: 'return_requested',
      title: `New Return Request: #${returnReq.requestId}`,
      message: `${returnReq.customerName} submitted return for ${orderItem.name} (₹${refundAmount}). Reason: ${reason}`,
      data: {
        orderId: order._id,
        requestId: returnReq.requestId,
        customerName: returnReq.customerName,
        productName: orderItem.name,
        amount: refundAmount,
        status: returnReq.status,
        link: '/returns-refunds',
      },
    });

    return res.status(201).json({
      message: 'Return request submitted successfully. Our quality team will review the proof and details.',
      returnRequest: returnReq,
    });
  } catch (error) {
    console.error('createReturnRequest error:', error);
    return res.status(500).json({ message: error.message || 'Could not submit return request.' });
  }
}

export async function getMyReturns(req, res) {
  try {
    const list = await ReturnRequest.find({ user: req.user._id })
      .populate('order', 'items totalAmount status paymentStatus createdAt')
      .populate('refund')
      .sort({ createdAt: -1 });

    return res.json(list);
  } catch (error) {
    console.error('getMyReturns error:', error);
    return res.status(500).json({ message: 'Could not load your return requests.' });
  }
}

export async function getAllReturns(req, res) {
  try {
    const { status, reason, search } = req.query;
    const filter = {};

    if (status && status !== 'all') {
      filter.status = status;
    }
    if (reason && reason !== 'all') {
      filter.reason = reason;
    }

    if (search && search.trim()) {
      const s = search.trim();
      filter.$or = [
        { requestId: { $regex: s, $options: 'i' } },
        { customerName: { $regex: s, $options: 'i' } },
        { customerEmail: { $regex: s, $options: 'i' } },
        { customerPhone: { $regex: s, $options: 'i' } },
        { 'item.name': { $regex: s, $options: 'i' } },
      ];
    }

    const returns = await ReturnRequest.find(filter)
      .populate('order')
      .populate('refund')
      .sort({ createdAt: -1 });

    // Compute metrics
    const all = await ReturnRequest.find().lean();
    const metrics = {
      totalReturns: all.length,
      pendingRequests: all.filter((r) => ['Return Requested', 'Under Review'].includes(r.status)).length,
      approvedRequests: all.filter((r) => r.status === 'Approved').length,
      rejectedRequests: all.filter((r) => r.status === 'Rejected').length,
      refundPending: 0,
      refundCompleted: 0,
      totalRefundAmount: 0,
    };

    const allRefunds = await Refund.find().lean();
    metrics.refundPending = allRefunds.filter((rf) => ['Refund Requested', 'Refund Approved', 'Refund Processing'].includes(rf.status)).length;
    metrics.refundCompleted = allRefunds.filter((rf) => rf.status === 'Refund Completed').length;
    metrics.totalRefundAmount = roundMoney(
      allRefunds
        .filter((rf) => rf.status === 'Refund Completed')
        .reduce((sum, rf) => sum + Number(rf.amount || 0), 0)
    );

    return res.json({
      returns,
      metrics,
    });
  } catch (error) {
    console.error('getAllReturns error:', error);
    return res.status(500).json({ message: 'Could not load return requests.' });
  }
}

export async function getReturnDetails(req, res) {
  try {
    const { id } = req.params;
    const returnReq = await ReturnRequest.findById(id)
      .populate('order')
      .populate('refund')
      .populate('user', 'name email phone');

    if (!returnReq) {
      return res.status(404).json({ message: 'Return request not found.' });
    }

    // Authorization check: must be admin or request owner
    if (req.user.role !== 'admin' && returnReq.user._id.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: 'Unauthorized to view this return request.' });
    }

    return res.json(returnReq);
  } catch (error) {
    console.error('getReturnDetails error:', error);
    return res.status(500).json({ message: 'Could not load return details.' });
  }
}

export async function reviewReturn(req, res) {
  try {
    const { id } = req.params;
    const { action, rejectionReason, adminNotes } = req.body;

    if (!['approve', 'reject'].includes(action)) {
      return res.status(400).json({ message: "Action must be either 'approve' or 'reject'." });
    }

    const returnReq = await ReturnRequest.findById(id);
    if (!returnReq) {
      return res.status(404).json({ message: 'Return request not found.' });
    }

    if (['Approved', 'Rejected', 'Return Completed', 'Refund Processed'].includes(returnReq.status)) {
      return res.status(400).json({ message: `This return request is already '${returnReq.status}'.` });
    }

    if (action === 'reject') {
      if (!rejectionReason || !rejectionReason.trim()) {
        return res.status(400).json({ message: 'A rejection reason is required before rejecting.' });
      }

      returnReq.status = 'Rejected';
      returnReq.rejectionReason = rejectionReason.trim();
      returnReq.adminNotes = (adminNotes || '').trim();
      returnReq.reviewedBy = req.user._id;
      returnReq.reviewedAt = new Date();
      returnReq.timeline.push({
        status: 'Rejected',
        message: `Return rejected by admin: ${rejectionReason.trim()}`,
        updatedBy: req.user.name || 'Admin',
        updatedAt: new Date(),
      });

      if (returnReq.refund) {
        await Refund.findByIdAndUpdate(returnReq.refund, {
          status: 'Refund Rejected',
          failureReason: `Return rejected: ${rejectionReason.trim()}`,
        });
      }

      await returnReq.save();

      // Notify customer
      await createNotification({
        recipient: returnReq.user,
        forRole: 'customer',
        type: 'return_updated',
        title: `Return Request #${returnReq.requestId} Rejected`,
        message: `Your return request for ${returnReq.item.name} was rejected. Reason: ${rejectionReason.trim()}`,
        data: {
          requestId: returnReq.requestId,
          status: 'Rejected',
        },
      });

      return res.json({ message: 'Return request has been rejected.', returnRequest: returnReq });
    }

    // Approve Return
    returnReq.status = 'Approved';
    returnReq.adminNotes = (adminNotes || '').trim();
    returnReq.reviewedBy = req.user._id;
    returnReq.reviewedAt = new Date();
    returnReq.timeline.push({
      status: 'Approved',
      message: 'Return request approved. Ready for return verification / refund processing.',
      updatedBy: req.user.name || 'Admin',
      updatedAt: new Date(),
    });

    if (returnReq.refund) {
      await Refund.findByIdAndUpdate(returnReq.refund, {
        status: 'Refund Approved',
        adminRemarks: `Approved with return #${returnReq.requestId}`,
      });
    }

    await returnReq.save();

    // Notify customer
    await createNotification({
      recipient: returnReq.user,
      forRole: 'customer',
      type: 'return_updated',
      title: `Return Request #${returnReq.requestId} Approved`,
      message: `Your return request for ${returnReq.item.name} has been approved.`,
      data: {
        requestId: returnReq.requestId,
        status: 'Approved',
      },
    });

    return res.json({ message: 'Return request approved successfully.', returnRequest: returnReq });
  } catch (error) {
    console.error('reviewReturn error:', error);
    return res.status(500).json({ message: error.message || 'Could not review return request.' });
  }
}

export async function addReturnInternalNote(req, res) {
  try {
    const { id } = req.params;
    const { note } = req.body;
    if (!note || !note.trim()) {
      return res.status(400).json({ message: 'Note text cannot be empty.' });
    }

    const returnReq = await ReturnRequest.findById(id);
    if (!returnReq) {
      return res.status(404).json({ message: 'Return request not found.' });
    }

    returnReq.adminNotes = `${returnReq.adminNotes ? `${returnReq.adminNotes}\n` : ''}[${new Date().toLocaleDateString('en-IN')}] ${note.trim()}`;
    await returnReq.save();

    return res.json({ message: 'Internal note saved.', returnRequest: returnReq });
  } catch (error) {
    console.error('addReturnInternalNote error:', error);
    return res.status(500).json({ message: 'Could not add note.' });
  }
}

/* ==========================================================================
   3. RAZORPAY REFUND PROCESSING
   ========================================================================== */

export async function processRazorpayRefund(req, res) {
  try {
    const { refundId, returnRequestId, cancellationRequestId, notes } = req.body;

    let refundRecord = null;

    if (refundId) {
      refundRecord = await Refund.findById(refundId).populate('order');
    } else if (returnRequestId) {
      refundRecord = await Refund.findOne({ returnRequest: returnRequestId }).populate('order');
    } else if (cancellationRequestId) {
      refundRecord = await Refund.findOne({ cancellationRequest: cancellationRequestId }).populate('order');
    }

    if (!refundRecord) {
      return res.status(404).json({ message: 'Refund record not found.' });
    }

    // Idempotency check: Don't re-process if already completed
    if (refundRecord.status === 'Refund Completed') {
      return res.status(400).json({
        message: `Refund is already completed with Razorpay Refund ID: ${refundRecord.razorpayRefundId}`,
        refund: refundRecord,
      });
    }

    const order = refundRecord.order;
    if (!order) {
      return res.status(404).json({ message: 'Associated order not found.' });
    }

    const paymentId = refundRecord.razorpayPaymentId || order.razorpayPaymentId;
    if (!paymentId) {
      return res.status(400).json({
        message: 'No Razorpay Payment ID found for this order. It may have been an offline/cash payment.',
      });
    }

    const refundAmountInRupees = roundMoney(refundRecord.amount);
    const amountInPaise = Math.round(refundAmountInRupees * 100);

    // Set idempotency key
    const idempotencyKey = `refund-${refundRecord._id}-${Date.now()}`;
    refundRecord.idempotencyKey = idempotencyKey;
    refundRecord.status = 'Refund Processing';
    await refundRecord.save();

    let razorpayRefundResponse = null;

    try {
      const razorpay = getRazorpay();
      razorpayRefundResponse = await razorpay.payments.refund(paymentId, {
        amount: amountInPaise,
        speed: 'normal',
        notes: {
          orderId: String(order._id),
          refundId: refundRecord.refundId,
          note: notes || 'Refund processed by Vishwakarma Engineer Workshop',
        },
      });

      const now = new Date();
      const isCompleted = razorpayRefundResponse.status === 'processed';

      refundRecord.status = isCompleted ? 'Refund Completed' : 'Refund Processing';
      refundRecord.razorpayRefundId = razorpayRefundResponse.id;
      refundRecord.processedAt = isCompleted ? now : null;
      refundRecord.processedBy = req.user._id;
      refundRecord.adminRemarks = notes || refundRecord.adminRemarks;
      refundRecord.rawGatewayResponse = razorpayRefundResponse;
      await refundRecord.save();

      // Update Order refund status
      order.refund = {
        status: isCompleted ? 'processed' : 'initiated',
        amount: refundAmountInRupees,
        razorpayRefundId: razorpayRefundResponse.id,
        initiatedAt: now,
        processedAt: isCompleted ? now : null,
      };
      await order.save();

      // Update ReturnRequest if linked
      if (refundRecord.returnRequest) {
        await ReturnRequest.findByIdAndUpdate(refundRecord.returnRequest, {
          status: isCompleted ? 'Refund Processed' : 'Under Review',
          $push: {
            timeline: {
              status: isCompleted ? 'Refund Processed' : 'Refund Processing',
              message: `Razorpay refund of ₹${refundAmountInRupees} ${isCompleted ? 'completed' : 'initiated'}. Refund ID: ${razorpayRefundResponse.id}`,
              updatedBy: req.user.name || 'Admin',
              updatedAt: now,
            },
          },
        });
      }

      // Update CancellationRequest if linked
      if (refundRecord.cancellationRequest) {
        await CancellationRequest.findByIdAndUpdate(refundRecord.cancellationRequest, {
          $push: {
            timeline: {
              status: isCompleted ? 'Refund Processed' : 'Refund Processing',
              message: `Razorpay refund of ₹${refundAmountInRupees} ${isCompleted ? 'completed' : 'initiated'}. Refund ID: ${razorpayRefundResponse.id}`,
              updatedBy: req.user.name || 'Admin',
              updatedAt: now,
            },
          },
        });
      }

      // Create notification for customer
      await createNotification({
        recipient: refundRecord.user,
        forRole: 'customer',
        type: 'refund_processed',
        title: `Refund Processed: ₹${refundAmountInRupees}`,
        message: `Your refund of ₹${refundAmountInRupees} for Order #${order._id.toString().slice(-6).toUpperCase()} has been processed via Razorpay (ID: ${razorpayRefundResponse.id}). Depending on your bank, credit typically appears within 5-7 business days.`,
        data: {
          orderId: order._id,
          amount: refundAmountInRupees,
          status: 'Refund Completed',
        },
      });

      return res.json({
        message: `Refund of ₹${refundAmountInRupees} successfully processed via Razorpay.`,
        refund: refundRecord,
      });
    } catch (gatewayError) {
      console.error('Razorpay refund API call error:', gatewayError);
      refundRecord.status = 'Refund Failed';
      refundRecord.failureReason =
        gatewayError.error?.description || gatewayError.message || 'Razorpay refund submission failed.';
      refundRecord.rawGatewayResponse = gatewayError;
      await refundRecord.save();

      // Create notification for admin
      await createNotification({
        forRole: 'admin',
        type: 'refund_failed',
        title: `Refund Failed for Order #${order._id.toString().slice(-6).toUpperCase()}`,
        message: `Refund of ₹${refundAmountInRupees} failed: ${refundRecord.failureReason}`,
        data: {
          orderId: order._id,
          amount: refundAmountInRupees,
          status: 'Refund Failed',
        },
      });

      return res.status(502).json({
        message: `Razorpay refund could not be completed: ${refundRecord.failureReason}`,
        refund: refundRecord,
      });
    }
  } catch (error) {
    console.error('processRazorpayRefund error:', error);
    return res.status(500).json({ message: error.message || 'Internal refund processing error.' });
  }
}

export async function getAllRefunds(req, res) {
  try {
    const { status, search } = req.query;
    const filter = {};

    if (status && status !== 'all') {
      filter.status = status;
    }

    if (search && search.trim()) {
      const s = search.trim();
      filter.$or = [
        { refundId: { $regex: s, $options: 'i' } },
        { razorpayPaymentId: { $regex: s, $options: 'i' } },
        { razorpayRefundId: { $regex: s, $options: 'i' } },
      ];
    }

    const refunds = await Refund.find(filter)
      .populate('order', 'customerName customerEmail totalAmount status items')
      .populate('user', 'name email phone')
      .populate('cancellationRequest', 'requestId reason')
      .populate('returnRequest', 'requestId reason item')
      .sort({ createdAt: -1 });

    return res.json(refunds);
  } catch (error) {
    console.error('getAllRefunds error:', error);
    return res.status(500).json({ message: 'Could not load refund ledger.' });
  }
}

export async function handleRazorpayWebhook(req, res) {
  try {
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET || process.env.RAZORPAY_KEY_SECRET;
    const signature = req.headers['x-razorpay-signature'];

    if (webhookSecret && signature) {
      const shasum = crypto.createHmac('sha256', webhookSecret);
      shasum.update(JSON.stringify(req.body));
      const digest = shasum.digest('hex');

      if (digest !== signature) {
        return res.status(400).json({ message: 'Invalid webhook signature.' });
      }
    }

    const event = req.body.event;
    const payload = req.body.payload;

    if (event === 'refund.processed') {
      const rf = payload.refund.entity;
      const refundRecord = await Refund.findOne({ razorpayRefundId: rf.id });
      if (refundRecord) {
        refundRecord.status = 'Refund Completed';
        refundRecord.processedAt = new Date(rf.created_at * 1000);
        await refundRecord.save();
      }
    } else if (event === 'refund.failed') {
      const rf = payload.refund.entity;
      const refundRecord = await Refund.findOne({ razorpayRefundId: rf.id });
      if (refundRecord) {
        refundRecord.status = 'Refund Failed';
        refundRecord.failureReason = rf.error_description || 'Refund failed by gateway.';
        await refundRecord.save();
      }
    }

    return res.json({ status: 'ok' });
  } catch (error) {
    console.error('Razorpay webhook handling error:', error);
    return res.status(500).json({ message: 'Webhook processing error.' });
  }
}
