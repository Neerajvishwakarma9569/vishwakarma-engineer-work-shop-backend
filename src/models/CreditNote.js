import mongoose from 'mongoose';

const creditNoteItemSchema = new mongoose.Schema(
  {
    product: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product',
      default: null,
    },
    name: { type: String, required: true },
    hsnCode: { type: String, default: '7308' },
    quantity: { type: Number, required: true, min: 1 },
    unit: { type: String, default: 'Unit' },
    unitPrice: { type: Number, required: true, min: 0 },
    taxableAmount: { type: Number, required: true },
    gstRate: { type: Number, default: 18 },
    cgstAmount: { type: Number, default: 0 },
    sgstAmount: { type: Number, default: 0 },
    igstAmount: { type: Number, default: 0 },
    totalAmount: { type: Number, required: true },
  },
  { _id: false }
);

const creditNoteSchema = new mongoose.Schema(
  {
    creditNoteNumber: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
      index: true,
    },
    creditNoteDate: {
      type: Date,
      default: Date.now,
      required: true,
    },
    originalInvoice: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Invoice',
      required: true,
      index: true,
    },
    originalInvoiceNumber: {
      type: String,
      required: true,
      index: true,
    },
    order: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Order',
      default: null,
      index: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    customerDetails: {
      name: { type: String, required: true },
      phone: { type: String, required: true },
      email: { type: String, default: '' },
      billingAddress: { type: String, default: '' },
      state: { type: String, default: 'Madhya Pradesh' },
      stateCode: { type: String, default: '23' },
      gstin: { type: String, default: '' },
    },
    reason: {
      type: String,
      enum: [
        'sales_return',
        'post_sale_discount',
        'deficiency_in_service',
        'cancellation',
        'correction_in_invoice',
        'other',
      ],
      default: 'sales_return',
    },
    reasonDescription: { type: String, default: '' },
    items: [creditNoteItemSchema],
    taxableAmount: { type: Number, required: true },
    cgstTotal: { type: Number, default: 0 },
    sgstTotal: { type: Number, default: 0 },
    igstTotal: { type: Number, default: 0 },
    gstTotal: { type: Number, default: 0 },
    totalAmount: { type: Number, required: true },
    amountInWords: { type: String, required: true },
    refundStatus: {
      type: String,
      enum: ['pending', 'adjusted_in_invoice', 'refunded_cash', 'refunded_upi', 'refunded_bank', 'credit_balance'],
      default: 'refunded_cash',
    },
    refundTransactionId: { type: String, default: '' },
    refundDate: { type: Date, default: Date.now },
    issuedBy: { type: String, default: 'Admin' },
    notes: { type: String, default: '' },
  },
  { timestamps: true }
);

creditNoteSchema.index({ creditNoteDate: -1 });

export default mongoose.model('CreditNote', creditNoteSchema);
