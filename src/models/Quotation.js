import mongoose from 'mongoose';

const quotationItemSchema = new mongoose.Schema(
  {
    itemType: {
      type: String,
      enum: ['catalog_product', 'custom_fabrication', 'repair_service'],
      default: 'custom_fabrication',
    },
    product: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product',
    },
    title: { type: String, required: true },
    description: { type: String, default: '' },
    materialSpecification: { type: String, default: '' },
    quantity: { type: Number, required: true, min: 1, default: 1 },
    unit: { type: String, default: 'Unit' },
    unitPrice: { type: Number, required: true, min: 0 },
    materialCost: { type: Number, default: 0 },
    labourCost: { type: Number, default: 0 },
    discount: { type: Number, default: 0 },
    taxRate: { type: Number, default: 18 },
    total: { type: Number, required: true },
  },
  { _id: false }
);

const quotationSchema = new mongoose.Schema(
  {
    quotationNumber: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
      index: true,
    },
    customer: {
      name: { type: String, required: true, trim: true },
      phone: { type: String, required: true, trim: true },
      email: { type: String, trim: true, lowercase: true, default: '' },
      address: { type: String, trim: true, default: '' },
      city: { type: String, default: '' },
      state: { type: String, default: 'Madhya Pradesh' },
      pinCode: { type: String, default: '' },
    },
    quotationDate: {
      type: Date,
      default: Date.now,
      required: true,
    },
    validUntil: {
      type: Date,
      required: true,
    },
    items: [quotationItemSchema],
    pricingSummary: {
      materialSubtotal: { type: Number, default: 0 },
      labourSubtotal: { type: Number, default: 0 },
      subtotal: { type: Number, required: true },
      discount: { type: Number, default: 0 },
      taxableAmount: { type: Number, required: true },
      taxAmount: { type: Number, default: 0 },
      estimatedTotal: { type: Number, required: true },
      amountInWords: { type: String, required: true },
    },
    status: {
      type: String,
      enum: ['draft', 'sent', 'accepted', 'rejected', 'converted_to_order'],
      default: 'draft',
      index: true,
    },
    convertedOrder: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Order',
      default: null,
    },
    notes: {
      type: String,
      default: 'This estimate is prepared based on initial specifications. Final fabrication price may vary if dimensions or material specs change.',
    },
    terms: {
      type: [String],
      default: [
        '50% advance payment required upon order confirmation to procure raw materials.',
        '40% payment on completion of fabrication before delivery/dispatch.',
        '10% balance on installation/delivery handover.',
        'Quotation validity is as stated above; steel/metal market price changes may affect revision.',
        'Installation and transportation charges included only if specifically itemized above.',
      ],
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  { timestamps: true }
);

quotationSchema.index({ quotationDate: -1, status: 1 });

export default mongoose.model('Quotation', quotationSchema);
