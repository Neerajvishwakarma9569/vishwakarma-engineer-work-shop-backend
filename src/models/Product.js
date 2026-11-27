import mongoose from "mongoose";

const productSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    description: { type: String, required: true },
    category: { type: String, required: true },
    price: { type: Number, required: true, min: 0 },
    costPrice: { type: Number, min: 0, default: null },
    heightCm: { type: Number, min: 0, default: null },
    widthCm: { type: Number, min: 0, default: null },
    usedMaterials: { type: [String], default: [] },
    discountPercent: { type: Number, min: 0, max: 100, default: 0 },
    image: { type: String, required: true },
    imagePublicId: { type: String, default: "" },
    images: {
      type: [{ url: { type: String, required: true }, publicId: { type: String, default: "" } }],
      default: [],
    },
    videoUrl: { type: String, default: "" },
    videoPublicId: { type: String, default: "" },
    featured: { type: Boolean, default: false },
    stock: { type: Number, default: 0, min: 0 },
    averageRating: { type: Number, default: 0, min: 0, max: 5 },
    reviewCount: { type: Number, default: 0, min: 0 },
    shareCount: { type: Number, default: 0, min: 0 },
    materialQualityAvg: { type: Number, default: 0, min: 0, max: 5 },
    finishingQualityAvg: { type: Number, default: 0, min: 0, max: 5 },
    designQualityAvg: { type: Number, default: 0, min: 0, max: 5 },
    deliveryExperienceAvg: { type: Number, default: 0, min: 0, max: 5 },
  },
  { timestamps: true },
);

export default mongoose.model("Product", productSchema);
