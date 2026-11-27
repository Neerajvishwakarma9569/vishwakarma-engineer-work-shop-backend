import Order from "../models/Order.js";
import Product from "../models/Product.js";
import User from "../models/User.js";
import Invoice from "../models/Invoice.js";
import Notification from "../models/Notification.js";
import Razorpay from "razorpay";
import crypto from "crypto";
import mongoose from "mongoose";
import syncArchivedCustomerSnapshot from "../utils/syncArchivedCustomerSnapshot.js";
import { generateInvoiceForOrder } from "./invoiceController.js";

function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function calculateCheckoutAmounts(normalizedItems) {
  const subtotalAmount = roundMoney(normalizedItems.reduce(
    (sum, item) => sum + item.price * item.quantity,
    0,
  ));
  const discountAmount = roundMoney(normalizedItems.reduce(
    (sum, item) => {
      const lineTotal = item.price * item.quantity;
      return sum + lineTotal * (item.discountPercent || 0) / 100;
    },
    0,
  ));
  const taxableAmount = roundMoney(subtotalAmount - discountAmount);
  const gstAmount = roundMoney(taxableAmount * 0.18);
  const deliveryAmount = roundMoney(taxableAmount * 0.05);
  return {
    subtotalAmount,
    discountAmount,
    gstAmount,
    deliveryAmount,
    totalAmount: roundMoney(taxableAmount + gstAmount + deliveryAmount),
  };
}

function getRazorpay() {
  if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
    throw new Error("Razorpay credentials are not configured.");
  }

  return new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET,
  });
}

async function submitRefund(order) {
  const amount = roundMoney(Number(order.totalAmount || 0));

  if (order.paymentStatus !== "paid") {
    return order;
  }

  if (["processing", "initiated", "processed"].includes(order.refund?.status)) {
    return order;
  }

  if (order.paymentMethod !== "online" || !order.razorpayPaymentId) {
    order.refund = {
      status: "manual-required",
      amount,
      failureMessage: "This payment must be refunded manually.",
    };
    await order.save();
    return order;
  }

  order.refund = { status: "processing", amount };
  await order.save();

  try {
    const refund = await getRazorpay().payments.refund(order.razorpayPaymentId, {
      amount: Math.round(amount * 100),
      notes: { orderId: String(order._id) },
    });
    const now = new Date();
    order.refund = {
      status: refund.status === "processed"
        ? "processed"
        : refund.status === "failed"
          ? "failed"
          : "initiated",
      amount,
      razorpayRefundId: refund.id,
      initiatedAt: now,
      processedAt: refund.status === "processed" ? now : null,
      failureMessage: refund.status === "failed"
        ? "The payment provider could not process this refund."
        : "",
    };
    await order.save();
  } catch (error) {
    order.refund = {
      status: "failed",
      amount,
      failureMessage: "Automatic refund submission failed; admin review is required.",
    };
    await order.save();
    console.error("Razorpay refund submission failed:", {
      orderId: String(order._id),
      errorCode: error.error?.code || error.code || "REFUND_ERROR",
    });
  }

  return order;
}

function cancellationMessage(order) {
  if (order.paymentStatus !== "paid") {
    return "Order cancelled. No payment has been captured, so no refund is due.";
  }
  if (order.refund?.status === "initiated" || order.refund?.status === "processed") {
    return "Order cancelled and refund submitted to the payment provider. The bank/provider controls when the money reaches your account.";
  }
  if (order.refund?.status === "manual-required") {
    return "Order cancelled. This payment needs to be refunded manually by the workshop.";
  }
  return "Order cancelled, but the automatic refund could not be submitted. The workshop must review it.";
}

function makeTrackingEvent(status, message, actor, order = {}) {
  return {
    status,
    message,
    updatedBy: actor?._id || null,
    updatedByName: actor?.name || "Workshop",
    updatedAt: new Date(),
    trackingNumber: order.trackingNumber || "",
    expectedDelivery: order.expectedDelivery || null,
  };
}

function trackingMessageForStatus(status) {
  const messages = {
    pending: "Order placed successfully.",
    confirmed: "Order confirmed by the workshop.",
    "in-progress": "Your order is being processed.",
    shipped: "Your order has been shipped.",
    "out-for-delivery": "Your order is out for delivery.",
    delivered: "Your order has been delivered.",
    completed: "Your order has been delivered.",
    cancelled: "Your order has been cancelled.",
  };
  return messages[status] || "Order tracking information updated.";
}

export async function createRazorpayOrder(req, res) {
  try {
    const { items, phone, address, customerName, pinCode, colony = '', village = '' } = req.body;

    if (!Array.isArray(items) || !items.length || !phone || !address || !customerName || !pinCode) {
      return res.status(400).json({
        message: "Cart items, customer name, phone, PIN code and full address are required.",
      });
    }
    if (!/^\d{6}$/.test(String(pinCode).trim())) {
      return res.status(400).json({ message: "Enter a valid 6-digit PIN code." });
    }

    const normalized = [];

    for (const item of items) {
      const product = await Product.findById(item.productId);

      if (!product) {
        return res.status(400).json({
          message: "Product not found.",
        });
      }

      const quantity = Number(item.quantity);

      if (!Number.isInteger(quantity) || quantity < 1) {
        return res.status(400).json({
          message: "Invalid product quantity.",
        });
      }

      normalized.push({
        product: product._id,
        name: product.name,
        description: product.description,
        category: product.category,
        image: product.image || (product.images && product.images[0]?.url) || "",
        price: product.price,
        costPrice: product.costPrice,
        heightCm: product.heightCm,
        widthCm: product.widthCm,
        usedMaterials: product.usedMaterials,
        discountPercent: product.discountPercent,
        discountAmount: roundMoney(
          product.price * quantity * (product.discountPercent || 0) / 100,
        ),
        quantity,
      });
    }

    const totals = calculateCheckoutAmounts(normalized);
    const totalAmount = totals.totalAmount;

    if (!Number.isFinite(totalAmount) || totalAmount <= 0) {
      return res.status(400).json({ message: "Invalid amount." });
    }

    // Razorpay amount is in paise
    const razorpayOrder = await getRazorpay().orders.create({
      amount: Math.round(totalAmount * 100),
      currency: "INR",
      receipt: `receipt_${Date.now()}`,
    });

    const order = await Order.create({
      user: req.user._id,
      items: normalized,
      totalAmount,
      phone,
      address,
      customerName: String(customerName).trim(),
      pinCode: String(pinCode).trim(),
      colony: String(colony).trim(),
      village: String(village).trim(),
      subtotalAmount: totals.subtotalAmount,
      discountAmount: totals.discountAmount,
      gstAmount: totals.gstAmount,
      deliveryAmount: totals.deliveryAmount,
      status: "pending",
      paymentStatus: "pending",
      paymentMethod: "online",
      razorpayOrderId: razorpayOrder.id,
      trackingHistory: [
        makeTrackingEvent("pending", "Order placed successfully.", req.user),
      ],
    });

    res.status(201).json({
      orderId: order._id,
      razorpayOrderId: razorpayOrder.id,
      amount: razorpayOrder.amount,
      currency: razorpayOrder.currency,
      key: process.env.RAZORPAY_KEY_ID,
    });
  } catch (error) {
    const statusCode = error.statusCode || error.status;
    const errorCode = error.error?.code || error.code;
    const description = error.error?.description || error.message;
    console.error("Create payment order error:", {
      statusCode,
      errorCode,
      description,
    });

    if (
      description === "Razorpay credentials are not configured." ||
      statusCode === 401 ||
      errorCode === "AUTHENTICATION_ERROR"
    ) {
      return res.status(503).json({
        message:
          "Razorpay authentication failed. Check that the matching Key ID and Key Secret are set in backend/.env, then restart the backend.",
      });
    }

    if (statusCode) {
      return res.status(502).json({
        message:
          "Razorpay could not create the payment order. Check the backend log for the provider error.",
      });
    }

    return res.status(500).json({
      message: "Unable to create payment order. Check the backend log for details.",
    });
  }
}

export async function verifyRazorpayPayment(req, res) {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } =
      req.body;

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ message: "Payment details missing." });
    }

    const order = await Order.findOne({
      razorpayOrderId: razorpay_order_id,
      user: req.user._id,
    });

    if (!order) {
      return res.status(404).json({ message: "Order not found." });
    }

    if (order.paymentStatus === "paid") {
      return res.json({
        message: "Payment already verified.",
        refund: order.refund,
        refundRequiresManualProcessing: order.refund?.status === "manual-required",
      });
    }

    const expectedSignature = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest("hex");

    const signatureBuffer = Buffer.from(razorpay_signature, "hex");
    const expectedBuffer = Buffer.from(expectedSignature, "hex");

    if (
      signatureBuffer.length !== expectedBuffer.length ||
      !crypto.timingSafeEqual(signatureBuffer, expectedBuffer)
    ) {
      return res.status(400).json({ message: "Payment verification failed." });
    }

    let verifiedOrder = await Order.findOneAndUpdate(
      {
        _id: order._id,
        paymentStatus: { $ne: "paid" },
        status: { $ne: "cancelled" },
      },
      {
        $set: {
          paymentStatus: "paid",
          razorpayPaymentId: razorpay_payment_id,
          status: "confirmed",
        },
        $push: {
          trackingHistory: makeTrackingEvent(
            "confirmed",
            "Payment confirmed successfully.",
            req.user,
          ),
        },
      },
      { new: true },
    );
    let wasCancelled = false;

    if (!verifiedOrder) {
      verifiedOrder = await Order.findById(order._id);
      if (!verifiedOrder) {
        return res.status(404).json({ message: "Order not found." });
      }
      if (verifiedOrder.paymentStatus === "paid") {
        return res.json({
          message: "Payment already verified.",
          refund: verifiedOrder.refund,
          refundRequiresManualProcessing: verifiedOrder.refund?.status === "manual-required",
        });
      }
      if (verifiedOrder.status !== "cancelled") {
        return res.status(409).json({ message: "Order status changed during payment verification." });
      }

      verifiedOrder.paymentStatus = "paid";
      verifiedOrder.razorpayPaymentId = razorpay_payment_id;
      verifiedOrder.trackingHistory.push(makeTrackingEvent(
        "cancelled",
        "Payment was confirmed after cancellation; the refund process has started.",
        req.user,
        verifiedOrder,
      ));
      await verifiedOrder.save();
      wasCancelled = true;
    }

    if (wasCancelled) {
      verifiedOrder = await submitRefund(verifiedOrder);
    } else {
      // Auto-generate invoice upon successful payment verification
      try {
        await generateInvoiceForOrder(verifiedOrder._id, req.user);
      } catch (invErr) {
        console.error("Auto invoice generation error on payment verification:", invErr);
      }
    }

    res.json({
      success: true,
      message: wasCancelled
        ? cancellationMessage(verifiedOrder)
        : "Payment successful and verified.",
      refundRequiresManualProcessing: verifiedOrder.refund?.status === "manual-required",
      refund: verifiedOrder.refund,
      order: verifiedOrder,
    });
  } catch (error) {
    console.error("Payment verification error:", error);
    res.status(500).json({ message: "Payment verification failed." });
  }
}

export async function createOrder(req, res) {
  try {
    const { items, phone, address, customerName, pinCode, colony = '', village = '' } = req.body;
    if (!Array.isArray(items) || !items.length || !phone || !address || !customerName || !pinCode) {
      return res
        .status(400)
        .json({ message: "Cart items, customer name, phone, PIN code and full address are required." });
    }
    if (!/^\d{6}$/.test(String(pinCode).trim())) {
      return res.status(400).json({ message: "Enter a valid 6-digit PIN code." });
    }
    const normalized = [];
    for (const item of items) {
      const product = await Product.findById(item.productId);
      if (!product)
        return res
          .status(400)
          .json({ message: "A product in your cart no longer exists." });

      const quantity = Number(item.quantity);
      if (!Number.isInteger(quantity) || quantity < 1)
        return res.status(400).json({ message: "Invalid product quantity." });

      normalized.push({
        product: product._id,
        name: product.name,
        description: product.description,
        category: product.category,
        image: product.image || (product.images && product.images[0]?.url) || "",
        price: product.price,
        costPrice: product.costPrice,
        heightCm: product.heightCm,
        widthCm: product.widthCm,
        usedMaterials: product.usedMaterials,
        discountPercent: product.discountPercent,
        discountAmount: roundMoney(
          product.price * quantity * (product.discountPercent || 0) / 100,
        ),
        quantity,
      });
    }
    const totals = calculateCheckoutAmounts(normalized);
    const order = await Order.create({
      user: req.user._id,
      items: normalized,
      totalAmount: totals.totalAmount,
      phone,
      address,
      customerName: String(customerName).trim(),
      pinCode: String(pinCode).trim(),
      colony: String(colony).trim(),
      village: String(village).trim(),
      subtotalAmount: totals.subtotalAmount,
      discountAmount: totals.discountAmount,
      gstAmount: totals.gstAmount,
      deliveryAmount: totals.deliveryAmount,
      paymentMethod: "cash-on-delivery",
      paymentStatus: "pending",
      trackingHistory: [
        makeTrackingEvent("pending", "Order placed successfully.", req.user),
      ],
    });

    // Auto-generate invoice for confirmed COD order
    try {
      await generateInvoiceForOrder(order._id, req.user);
    } catch (invErr) {
      console.error("Auto invoice generation error on COD order:", invErr);
    }

    res.status(201).json(order);
  } catch (error) {
    console.error("Create order error:", error);
    res.status(500).json({ message: "Unable to create order." });
  }
}

export async function myOrders(req, res) {
  try {
    // Clean up any legacy cancelled orders from the database
    await Order.deleteMany({ user: req.user._id, status: "cancelled" });
    const orders = await Order.find({ user: req.user._id, status: { $ne: "cancelled" } }).sort({ createdAt: -1 });
    res.json(orders);
  } catch (error) {
    console.error("myOrders error:", error);
    res.status(500).json({ message: "Could not load orders." });
  }
}

export async function trackOrder(req, res) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: "Invalid order ID." });
    }

    const order = await Order.findOne({
      _id: req.params.id,
      user: req.user._id,
    });
    if (!order) return res.status(404).json({ message: "Order not found." });

    return res.json(order);
  } catch (error) {
    console.error("Track order error:", error);
    return res.status(500).json({ message: "Could not load order tracking." });
  }
}

export async function cancelMyOrder(req, res) {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid order ID." });
    }

    const order = await Order.findOne({
      _id: id,
      user: req.user._id,
    });

    if (!order) {
      return res.status(404).json({ message: "Order not found." });
    }

    if (!["pending", "confirmed", "cancelled"].includes(order.orderStatus || order.status)) {
      return res.status(409).json({
        message: "Shipped or delivered orders cannot be cancelled.",
      });
    }

    // Attempt refund if online payment was made
    if (order.paymentStatus === "paid" && order.razorpayPaymentId) {
      try {
        await submitRefund(order);
      } catch (refErr) {
        console.error("Refund error on order cancel:", refErr);
      }
    }

    // Delete associated invoices from the database
    await Invoice.deleteMany({ order: id });

    // Permanently delete order from the database
    await Order.findByIdAndDelete(id);

    return res.json({
      message: "Order has been cancelled and permanently deleted.",
      deletedOrderId: id,
    });
  } catch (error) {
    console.error("Cancel order error:", error);
    return res.status(500).json({ message: "Could not cancel the order." });
  }
}

export async function deleteMyOrder(req, res) {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid order ID." });
    }

    const order = await Order.findOne({
      _id: id,
      user: req.user._id,
    });

    if (!order) {
      return res.status(404).json({ message: "Order not found." });
    }

    // Delete associated invoices from the database
    await Invoice.deleteMany({ order: id });

    // Permanently delete order from the database
    await Order.findByIdAndDelete(id);

    return res.json({
      message: "Order has been permanently deleted.",
      deletedOrderId: id,
    });
  } catch (error) {
    console.error("Delete order error:", error);
    return res.status(500).json({ message: "Could not delete order." });
  }
}

export async function allOrders(req, res) {
  try {
    const orders = await Order.find({ "archive.archivedAt": { $exists: false } })
      .sort({ createdAt: -1 })
      .populate('user', 'name email')
      .populate('items.product');

    const normalizedOrders = orders.map((order) => {
      const value = order.toObject();
      if (value.razorpayOrderId || value.razorpayPaymentId) {
        value.paymentMethod = "online";
      }
      return value;
    });

    res.status(200).json(normalizedOrders);
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
}

export async function listArchivedOrders(req, res) {
  try {
    const orders = await Order.find({ "archive.archivedAt": { $exists: true } })
      .sort({ "archive.archivedAt": -1 })
      .populate('user', 'name email profileImageUrl')
      .populate('items.product');
    res.status(200).json(orders);
  } catch (error) {
    console.error("Load archived orders error:", error);
    res.status(500).json({ message: "Could not load archived orders." });
  }
}

export async function updateArchivedCustomer(req, res) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: "Invalid order ID." });
    }

    const name = typeof req.body.name === "string" ? req.body.name.trim() : "";
    const email = typeof req.body.email === "string" ? req.body.email.toLowerCase().trim() : "";
    const phone = typeof req.body.phone === "string" ? req.body.phone.trim() : "";
    if (!name || name.length > 120) {
      return res.status(400).json({ message: "Name must be between 1 and 120 characters." });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ message: "Enter a valid email address." });
    }
    if (req.body.phone !== undefined &&
        (typeof req.body.phone !== "string" || phone.length > 30)) {
      return res.status(400).json({ message: "Phone number must be 30 characters or fewer." });
    }

    const order = await Order.findOne({
      _id: req.params.id,
      "archive.archivedAt": { $exists: true },
    }).populate("user", "name email profileImageUrl");
    if (!order) return res.status(404).json({ message: "Archived order not found." });

    const userId = order.archive.customerSnapshot?.userId || order.user?._id || order.user;
    if (!userId) {
      return res.status(409).json({ message: "This archived order has no linked customer account." });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(409).json({ message: "Customer account no longer exists." });
    }

    if (email !== user.email) {
      const emailInUse = await User.findOne({ email, _id: { $ne: user._id } }).select("_id");
      if (emailInUse) return res.status(409).json({ message: "That email is already in use." });
    }

    user.name = name;
    user.email = email;
    if (req.body.phone !== undefined) user.phone = phone;
    await user.save();
    await syncArchivedCustomerSnapshot(user);

    const updatedOrder = await Order.findById(order._id)
      .populate("user", "name email profileImageUrl")
      .populate("items.product");
    return res.json({
      message: "Customer profile and archived customer records updated.",
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone || "",
        profileImageUrl: user.profileImageUrl || "",
      },
      order: updatedOrder,
    });
  } catch (error) {
    console.error("Update archived customer error:", {
      errorCode: error.code || error.name || "CUSTOMER_UPDATE_ERROR",
    });
    if (error.code === 11000) {
      return res.status(409).json({ message: "That email is already in use." });
    }
    if (error.name === "ValidationError") {
      return res.status(400).json({ message: "Customer information is invalid." });
    }
    return res.status(500).json({ message: "Could not update the customer profile." });
  }
}

export async function deleteArchivedOrder(req, res) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: "Invalid order ID." });
    }

    const deletedOrder = await Order.findOneAndDelete({
      _id: req.params.id,
      "archive.archivedAt": { $exists: true },
    });
    if (!deletedOrder) {
      const existingOrder = await Order.findById(req.params.id).select("_id");
      return res.status(existingOrder ? 409 : 404).json({
        message: existingOrder
          ? "Only archived orders can be permanently deleted."
          : "Archived order not found.",
      });
    }

    return res.json({
      message: "Archived order and its stored customer details were permanently deleted.",
    });
  } catch (error) {
    console.error("Delete archived order error:", error);
    return res.status(500).json({ message: "Could not permanently delete this archived order." });
  }
}

export async function archiveCancelledOrder(req, res) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: "Invalid order ID." });
    }

    const existing = await Order.findById(req.params.id).populate("user", "name email profileImageUrl");
    if (!existing) return res.status(404).json({ message: "Order not found." });
    if (existing.status !== "cancelled") {
      return res.status(409).json({ message: "Only cancelled orders can be archived." });
    }
    if (existing.archive?.archivedAt) {
      return res.status(409).json({ message: "This order is already archived." });
    }

    const customer = existing.user && typeof existing.user === "object"
      ? existing.user
      : null;
    const customerId = customer?._id || existing.user || null;
    const cancelledByCustomer = existing.cancellation?.cancelledByRole !== "admin";
    const archive = {
      archivedAt: new Date(),
      deletedBy: {
        userId: req.user._id,
        name: req.user.name,
        email: req.user.email,
      },
      customerSnapshot: {
        userId: customerId,
        name: existing.customerName || customer?.name ||
          (cancelledByCustomer ? existing.cancellation?.cancelledByName : "") || "",
        email: customer?.email ||
          (cancelledByCustomer ? existing.cancellation?.cancelledByEmail : "") || "",
        profileImageUrl: customer?.profileImageUrl || "",
        phone: existing.phone || "",
        pinCode: existing.pinCode || "",
        colony: existing.colony || "",
        village: existing.village || "",
        address: existing.address || "",
      },
    };

    const order = await Order.findOneAndUpdate(
      {
        _id: req.params.id,
        status: "cancelled",
        "archive.archivedAt": { $exists: false },
      },
      { $set: { archive } },
      { new: true, runValidators: true },
    );

    if (!order) {
      return res.status(409).json({ message: "This order was archived by another admin." });
    }

    return res.json({
      message: "Cancelled order removed from active orders and saved in the cancellation archive.",
      order,
    });
  } catch (error) {
    console.error("Archive cancelled order error:", error);
    return res.status(500).json({ message: "Could not archive this cancelled order." });
  }
}

export async function updateOrderStatus(req, res) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: "Invalid order ID." });
    }

    const requestedStatus = req.body.orderStatus ?? req.body.status;
    const allowed = [
      "pending",
      "confirmed",
      "in-progress",
      "shipped",
      "out-for-delivery",
      "delivered",
      "completed",
      "cancelled",
    ];
    if (requestedStatus !== undefined && !allowed.includes(requestedStatus)) {
      return res.status(400).json({ message: "Invalid order status." });
    }

    if (req.body.trackingNumber !== undefined &&
        req.body.trackingNumber !== null &&
        typeof req.body.trackingNumber !== "string") {
      return res.status(400).json({ message: "Tracking number must be text." });
    }
    const trackingNumber = req.body.trackingNumber === undefined
      ? undefined
      : String(req.body.trackingNumber || "").trim();
    if (trackingNumber !== undefined && trackingNumber.length > 100) {
      return res.status(400).json({ message: "Tracking number must be 100 characters or fewer." });
    }

    let expectedDelivery;
    if (req.body.expectedDelivery !== undefined) {
      if (req.body.expectedDelivery === null || req.body.expectedDelivery === "") {
        expectedDelivery = null;
      } else {
        if (typeof req.body.expectedDelivery !== "string") {
          return res.status(400).json({ message: "Expected delivery must be a valid date." });
        }
        expectedDelivery = new Date(req.body.expectedDelivery);
        if (Number.isNaN(expectedDelivery.getTime())) {
          return res.status(400).json({ message: "Expected delivery must be a valid date." });
        }
      }
    }

    if (req.body.trackingMessage !== undefined &&
        typeof req.body.trackingMessage !== "string") {
      return res.status(400).json({ message: "Tracking message must be text." });
    }
    const trackingMessage = String(req.body.trackingMessage || "").trim();
    if (trackingMessage.length > 500) {
      return res.status(400).json({ message: "Tracking message must be 500 characters or fewer." });
    }

    if (requestedStatus === "cancelled") {
      let order = await Order.findOneAndUpdate(
        {
          _id: req.params.id,
          "archive.archivedAt": { $exists: false },
          status: { $in: ["pending", "confirmed", "in-progress"] },
        },
        {
          $set: {
            status: "cancelled",
            cancellation: {
              cancelledAt: new Date(),
              cancelledBy: req.user._id,
              cancelledByName: req.user.name,
              cancelledByEmail: req.user.email,
              cancelledByRole: "admin",
            },
          },
          $push: {
            trackingHistory: makeTrackingEvent(
              "cancelled",
              trackingMessage || "Order cancelled by the workshop.",
              req.user,
            ),
          },
        },
        { new: true, runValidators: true },
      );

      if (!order) {
        const existingOrder = await Order.findById(req.params.id)
          .select("status archive.archivedAt");
        if (!existingOrder) return res.status(404).json({ message: "Order not found." });
        if (existingOrder.archive?.archivedAt) {
          return res.status(409).json({ message: "Archived orders cannot be updated." });
        }
        return res.status(409).json({
          message: existingOrder.status === "cancelled"
            ? "This order is already cancelled."
            : "Only pending, confirmed or processing orders can be cancelled.",
        });
      }

      order = await submitRefund(order);
      return res.json({ message: cancellationMessage(order), order });
    }

    const existing = await Order.findOne({
      _id: req.params.id,
      "archive.archivedAt": { $exists: false },
    });
    if (!existing) return res.status(404).json({ message: "Order not found." });
    if (existing.status === "cancelled") {
      return res.status(409).json({ message: "A cancelled order cannot be reopened." });
    }

    const update = {};
    const nextStatus = requestedStatus ?? existing.status;
    if (requestedStatus !== undefined && requestedStatus !== existing.status) {
      update.status = requestedStatus;
    }
    if (trackingNumber !== undefined &&
        trackingNumber !== (existing.trackingNumber || "")) {
      update.trackingNumber = trackingNumber;
    }
    if (expectedDelivery !== undefined &&
        (expectedDelivery?.getTime() ?? null) !==
          (existing.expectedDelivery?.getTime() ?? null)) {
      update.expectedDelivery = expectedDelivery;
    }
    if (
      ["offline", "cash-on-delivery"].includes(existing.paymentMethod) &&
      ["delivered", "completed"].includes(nextStatus) &&
      existing.paymentStatus !== "paid"
    ) {
      update.paymentStatus = "paid";
    }

    const trackingFieldsChanged =
      update.trackingNumber !== undefined ||
      update.expectedDelivery !== undefined;
    const statusChanged = update.status !== undefined;
    const lastEvent = existing.trackingHistory?.[existing.trackingHistory.length - 1];
    const eventMessage = trackingMessage ||
      (statusChanged
        ? trackingMessageForStatus(nextStatus)
        : update.trackingNumber !== undefined
          ? "Tracking number updated."
          : update.expectedDelivery !== undefined
            ? "Expected delivery date updated."
            : update.paymentStatus === "paid"
              ? "Cash on delivery payment received."
              : "");

    if (!Object.keys(update).length && !eventMessage) {
      return res.json({ message: "No order changes to save.", order: existing });
    }

    const event = makeTrackingEvent(
      nextStatus,
      eventMessage || trackingMessageForStatus(nextStatus),
      req.user,
      {
        trackingNumber: update.trackingNumber !== undefined
          ? update.trackingNumber
          : existing.trackingNumber,
        expectedDelivery: update.expectedDelivery !== undefined
          ? update.expectedDelivery
          : existing.expectedDelivery,
      },
    );
    const isDuplicateEvent = update.paymentStatus === undefined &&
      !statusChanged &&
      !trackingFieldsChanged &&
      lastEvent?.status === event.status &&
      lastEvent?.message === event.message &&
      (lastEvent?.trackingNumber || "") === event.trackingNumber &&
      (lastEvent?.expectedDelivery?.getTime() ?? null) ===
        (event.expectedDelivery?.getTime() ?? null);
    if (isDuplicateEvent) {
      return res.json({ message: "No order changes to save.", order: existing });
    }

    const order = await Order.findOneAndUpdate(
      {
        _id: req.params.id,
        status: existing.status,
        "archive.archivedAt": { $exists: false },
      },
      {
        $set: update,
        $push: { trackingHistory: event },
      },
      { new: true, runValidators: true },
    );
    if (!order) {
      const currentOrder = await Order.findById(req.params.id)
        .select("status archive.archivedAt");
      if (!currentOrder) return res.status(404).json({ message: "Order not found." });
      if (currentOrder.archive?.archivedAt) {
        return res.status(409).json({ message: "Archived orders cannot be updated." });
      }
      return res.status(409).json({ message: "A cancelled order cannot be reopened." });
    }

    if (order.status !== "cancelled") {
      try {
        await generateInvoiceForOrder(order._id, req.user);
      } catch (invErr) {
        console.error("Auto invoice generation error on status update:", invErr);
      }
    }

    return res.json({ message: "Order tracking updated.", order });
  } catch (error) {
    console.error("Update order status error:", error);
    return res.status(500).json({ message: "Could not update order status." });
  }
}

/* ==========================================================================
   CUSTOMER PAY NOW (COD / PENDING -> RAZORPAY ONLINE)
   ========================================================================== */

export async function createPayNowRazorpayOrder(req, res) {
  try {
    const { id } = req.params;
    const order = await Order.findOne({ _id: id, user: req.user._id });
    if (!order) {
      return res.status(404).json({ message: "Order not found in your account." });
    }

    if (order.status === "cancelled") {
      return res.status(400).json({ message: "Cannot pay for a cancelled order." });
    }

    if (order.paymentStatus === "paid") {
      return res.status(400).json({ message: "This order has already been paid." });
    }

    const amountInPaise = Math.round(Number(order.totalAmount || 0) * 100);
    if (!amountInPaise || amountInPaise < 100) {
      return res.status(400).json({ message: "Invalid order amount for online payment." });
    }

    const razorpay = getRazorpay();
    const razorpayOrder = await razorpay.orders.create({
      amount: amountInPaise,
      currency: "INR",
      receipt: `vew_pay_${order._id.toString().slice(-8)}`,
      notes: {
        orderId: order._id.toString(),
        userId: req.user._id.toString(),
        customerName: order.customerName || req.user.name,
      },
    });

    order.razorpayOrderId = razorpayOrder.id;
    await order.save();

    res.json({
      key: process.env.RAZORPAY_KEY_ID,
      amount: razorpayOrder.amount,
      currency: razorpayOrder.currency,
      razorpayOrderId: razorpayOrder.id,
      orderId: order._id,
      customerName: order.customerName || req.user.name,
      phone: order.phone || req.user.phone,
      email: req.user.email,
    });
  } catch (error) {
    console.error("createPayNowRazorpayOrder error:", error);
    res.status(500).json({ message: error.message || "Could not initiate online payment." });
  }
}

export async function verifyPayNowPayment(req, res) {
  try {
    const { id } = req.params;
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ message: "Payment verification details missing." });
    }

    const order = await Order.findOne({ _id: id, user: req.user._id });
    if (!order) {
      return res.status(404).json({ message: "Order not found." });
    }

    if (order.paymentStatus === "paid") {
      return res.json({ message: "Payment is already verified.", order });
    }

    // Verify HMAC signature
    const expectedSignature = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest("hex");

    const signatureBuffer = Buffer.from(razorpay_signature, "hex");
    const expectedBuffer = Buffer.from(expectedSignature, "hex");

    if (
      signatureBuffer.length !== expectedBuffer.length ||
      !crypto.timingSafeEqual(signatureBuffer, expectedBuffer)
    ) {
      return res.status(400).json({ message: "Payment signature verification failed." });
    }

    // Update order status
    const oldMethod = order.paymentMethod;
    order.paymentStatus = "paid";
    order.paymentMethod = "online";
    order.razorpayPaymentId = razorpay_payment_id;
    order.razorpayOrderId = razorpay_order_id;
    order.paidAt = new Date();

    const trackingMsg = oldMethod === "cod"
      ? `Cash on Delivery order paid online successfully via Razorpay (ID: ${razorpay_payment_id}).`
      : `Payment completed online successfully via Razorpay (ID: ${razorpay_payment_id}).`;

    order.trackingHistory.push(makeTrackingEvent(
      order.orderStatus || order.status || "confirmed",
      trackingMsg,
      req.user,
      order,
    ));

    await order.save();

    // Auto update or generate invoice
    try {
      await generateInvoiceForOrder(order._id, req.user);
    } catch (invErr) {
      console.warn("Invoice generation warning on Pay Now:", invErr.message);
    }

    // Create real-time notification for Admin
    try {
      await Notification.create({
        recipient: null,
        forRole: "admin",
        type: "order_status",
        title: `💰 Payment Received for Order #${order._id.toString().slice(-6).toUpperCase()}`,
        message: `${req.user.name || order.customerName || "Customer"} paid ₹${Number(order.totalAmount).toLocaleString("en-IN")} online via Razorpay (${razorpay_payment_id}) for ${oldMethod === "cod" ? "COD " : ""}Order #${order._id.toString().slice(-6).toUpperCase()}.`,
        data: {
          orderId: order._id,
          customerName: req.user.name || order.customerName,
          amount: order.totalAmount,
          status: "paid",
          link: "/orders",
        },
      });
    } catch (notifErr) {
      console.error("Failed to create payment notification:", notifErr);
    }

    res.json({
      success: true,
      message: "Payment completed successfully! Admin has been notified.",
      order,
    });
  } catch (error) {
    console.error("verifyPayNowPayment error:", error);
    res.status(500).json({ message: error.message || "Payment verification failed." });
  }
}
