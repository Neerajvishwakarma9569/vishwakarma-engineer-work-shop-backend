import mongoose from 'mongoose';

const businessSettingsSchema = new mongoose.Schema(
  {
    legalName: { type: String, default: 'Vishwakarma Engineer Workshop' },
    tradeName: { type: String, default: 'Vishwakarma Engineer Workshop' },
    tagline: { type: String, default: 'Master Craftsmen in Metal Fabrication & Heavy Engineering' },
    address: { type: String, default: 'Industrial Area, Bypass Road, Ganj Basoda, Vidisha, MP - 464221' },
    city: { type: String, default: 'Ganj Basoda' },
    state: { type: String, default: 'Madhya Pradesh' },
    stateCode: { type: String, default: '23' },
    pinCode: { type: String, default: '464221' },
    phone: { type: String, default: '+91 98260 12345' },
    email: { type: String, default: 'vishwakarmaworkshop@gmail.com' },
    website: { type: String, default: 'www.vishwakarmaworkshop.com' },
    gstRegistered: { type: Boolean, default: true },
    gstin: { type: String, default: '23AAAFV1234M1Z8' },
    pan: { type: String, default: 'AAAFV1234M' },
    compositionScheme: { type: Boolean, default: false },
    defaultInvoiceType: {
      type: String,
      enum: ['tax_invoice', 'bill_of_supply', 'retail_invoice'],
      default: 'tax_invoice',
    },
    defaultHsnCode: { type: String, default: '7308' },
    defaultSacCode: { type: String, default: '995468' },
    defaultGstRate: { type: Number, default: 18 },
    bankDetails: {
      bankName: { type: String, default: 'State Bank of India' },
      accountNumber: { type: String, default: '389012345678' },
      accountHolderName: { type: String, default: 'Vishwakarma Engineer Workshop' },
      ifscCode: { type: String, default: 'SBIN0001234' },
      branch: { type: String, default: 'Ganj Basoda Branch' },
      upiId: { type: String, default: 'vishwakarmaworkshop@sbi' },
    },
    invoiceTerms: {
      type: [String],
      default: [
        'All metal and fabrication goods are manufactured as per approved specifications and industrial standards.',
        'Payment terms as per agreed schedule. Delay in payment may attract interest @ 18% p.a.',
        'Standard 1-year workshop craftsmanship warranty covers weld joints and structural integrity under normal use.',
        'Custom fabrication orders cannot be cancelled once raw material cutting/welding has commenced.',
        'Subject to Ganj Basoda, Madhya Pradesh jurisdiction only.',
      ],
    },
    authorizedSignatoryName: { type: String, default: 'Authorized Signatory' },
    authorizedSignatoryDesignation: { type: String, default: 'Proprietor / Workshop Manager' },
    logoUrl: { type: String, default: '' },
    notes: { type: String, default: '' },
  },
  { timestamps: true }
);

businessSettingsSchema.statics.getSettings = async function () {
  let settings = await this.findOne();
  if (!settings) {
    settings = await this.create({});
  }
  return settings;
};

export default mongoose.model('BusinessSettings', businessSettingsSchema);
