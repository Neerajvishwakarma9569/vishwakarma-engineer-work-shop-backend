import mongoose from 'mongoose';

const invoiceItemSchema = new mongoose.Schema(
  {
    product: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product',
    },
    name: { type: String, required: true },
    description: { type: String, default: '' },
    hsnCode: { type: String, default: '7308' }, // Metal Structures & Fabrication
    quantity: { type: Number, required: true, min: 1 },
    unit: { type: String, default: 'Unit' },
    unitPrice: { type: Number, required: true, min: 0 },
    discountPercent: { type: Number, default: 0 },
    discountAmount: { type: Number, default: 0 },
    taxableAmount: { type: Number, required: true },
    gstRate: { type: Number, default: 18 },
    cgstRate: { type: Number, default: 9 },
    cgstAmount: { type: Number, default: 0 },
    sgstRate: { type: Number, default: 9 },
    sgstAmount: { type: Number, default: 0 },
    igstRate: { type: Number, default: 0 },
    igstAmount: { type: Number, default: 0 },
    totalAmount: { type: Number, required: true },
  },
  { _id: false }
);

const invoiceSchema = new mongoose.Schema(
  {
    invoiceNumber: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
      index: true,
    },
    order: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Order',
      required: true,
      unique: true,
      index: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    invoiceDate: {
      type: Date,
      default: Date.now,
      required: true,
    },
    dueDate: {
      type: Date,
    },
    invoiceType: {
      type: String,
      enum: ['tax_invoice', 'retail_invoice', 'proforma_invoice'],
      default: 'tax_invoice',
    },
    isGstApplicable: {
      type: Boolean,
      default: true,
    },
    companyDetails: {
      name: { type: String, default: 'Vishwakarma Engineer Workshop' },
      tagline: { type: String, default: 'Master Craftsmen in Metal Fabrication & Heavy Engineering' },
      address: { type: String, default: 'Industrial Area, Bypass Road, Ganj Basoda, Vidisha, MP - 464221' },
      state: { type: String, default: 'Madhya Pradesh' },
      stateCode: { type: String, default: '23' },
      phone: { type: String, default: '+91 98260 12345' },
      email: { type: String, default: 'vishwakarmaworkshop@gmail.com' },
      website: { type: String, default: 'www.vishwakarmaworkshop.com' },
      gstin: { type: String, default: '23AAAFV1234M1Z8' },
      pan: { type: String, default: 'AAAFV1234M' },
      bankDetails: {
        bankName: { type: String, default: 'State Bank of India' },
        accountNumber: { type: String, default: '389012345678' },
        ifscCode: { type: String, default: 'SBIN0001234' },
        branch: { type: String, default: 'Ganj Basoda Branch' },
        upiId: { type: String, default: 'vishwakarmaworkshop@sbi' },
      },
    },
    customerDetails: {
      name: { type: String, required: true },
      email: { type: String, default: '' },
      phone: { type: String, required: true },
      billingAddress: { type: String, required: true },
      shippingAddress: { type: String, required: true },
      pinCode: { type: String, default: '' },
      colony: { type: String, default: '' },
      village: { type: String, default: '' },
      state: { type: String, default: 'Madhya Pradesh' },
      stateCode: { type: String, default: '23' },
      gstin: { type: String, default: '' },
    },
    items: [invoiceItemSchema],
    priceSummary: {
      subtotal: { type: Number, required: true },
      discountTotal: { type: Number, default: 0 },
      taxableAmount: { type: Number, required: true },
      cgstTotal: { type: Number, default: 0 },
      sgstTotal: { type: Number, default: 0 },
      igstTotal: { type: Number, default: 0 },
      gstTotal: { type: Number, default: 0 },
      shippingCharges: { type: Number, default: 0 },
      grandTotal: { type: Number, required: true },
      amountInWords: { type: String, required: true },
    },
    paymentDetails: {
      paymentMethod: {
        type: String,
        enum: ['online', 'cash-on-delivery', 'offline', 'bank-transfer', 'upi'],
        required: true,
      },
      paymentStatus: {
        type: String,
        enum: ['pending', 'paid', 'partially_paid', 'refunded', 'failed'],
        default: 'pending',
      },
      transactionId: { type: String, default: '' },
      razorpayPaymentId: { type: String, default: '' },
      razorpayOrderId: { type: String, default: '' },
      paidAt: { type: Date },
    },
    termsAndConditions: {
      type: [String],
      default: [
        'All metal and fabrication goods are manufactured as per approved specifications and industrial standards.',
        'Payment terms as per agreed schedule. Delay in payment may attract interest @ 18% p.a.',
        'Standard 1-year workshop craftsmanship warranty covers weld joints and structural integrity under normal use.',
        'Custom fabrication orders cannot be cancelled once raw material cutting/welding has commenced.',
        'Subject to Ganj Basoda, Madhya Pradesh jurisdiction only.',
      ],
    },
    returnPolicy: {
      type: String,
      default: '7 days inspection period from delivery. Defective welds or finish issues will be inspected and corrected by workshop technicians.',
    },
    warrantyInfo: {
      type: String,
      default: '12 Months Structural Fabrication Warranty against manufacturing defects and joint failures.',
    },
    notes: { type: String, default: '' },
    status: {
      type: String,
      enum: ['draft', 'issued', 'paid', 'cancelled', 'refunded'],
      default: 'issued',
      index: true,
    },
  },
  { timestamps: true }
);

invoiceSchema.index({ invoiceNumber: 1, user: 1 });
invoiceSchema.index({ invoiceDate: -1, status: 1 });

export default mongoose.model('Invoice', invoiceSchema);
