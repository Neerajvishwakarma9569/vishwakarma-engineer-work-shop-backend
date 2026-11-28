import Product from '../models/Product.js';
import cloudinary, { getCloudinary } from '../config/cloudinary.js';
import { uploadMedia, destroyMedia } from '../utils/uploadImage.js';

const getImageFiles = (files = {}) => [...(files.images || []), ...(files.image || [])];

export async function getProducts(req, res) {
  try {
    const conditions = [];

    if (req.query.category) {
      const rawCat = req.query.category.trim();
      if (rawCat && rawCat.toLowerCase() !== 'all') {
        const words = rawCat.split(/[\s&,/]+/).filter((w) => w.length > 2);
        if (words.length > 1) {
          conditions.push({
            $or: [
              { category: { $regex: rawCat, $options: 'i' } },
              ...words.map((w) => ({ category: { $regex: w, $options: 'i' } })),
            ],
          });
        } else {
          conditions.push({ category: { $regex: rawCat, $options: 'i' } });
        }
      }
    }

    if (req.query.featured === 'true') {
      conditions.push({ featured: true });
    }

    if (req.query.search) {
      const s = req.query.search.trim();
      if (s) {
        const searchRegex = { $regex: s, $options: 'i' };
        conditions.push({
          $or: [
            { name: searchRegex },
            { category: searchRegex },
            { description: searchRegex },
            { usedMaterials: searchRegex },
          ],
        });
      }
    }

    const finalQuery = conditions.length > 0 ? { $and: conditions } : {};
    const products = await Product.find(finalQuery).sort({ createdAt: -1 });
    res.json(products);
  } catch (err) {
    console.error('getProducts error:', err);
    res.status(500).json({ message: 'Could not load products.' });
  }
}

export async function getProduct(req, res) {
  const product = await Product.findById(req.params.id);
  if (!product) return res.status(404).json({ message: 'Product not found.' });
  res.json(product);
}

export async function createProduct(req, res) {
  const { name, description, category, price, costPrice, stock, featured,
    heightCm, widthCm, usedMaterials, discountPercent } = req.body;
  const imageFiles = getImageFiles(req.files);
  const videoFile = req.files?.video?.[0];
  if (!name || !description || !category || price === undefined || !imageFiles.length) {
    return res.status(400).json({ message: 'Name, description, category, price and at least one image are required.' });
  }
  if (imageFiles.length > 10) {
    return res.status(400).json({ message: 'You can upload up to 10 product images.' });
  }
  if (imageFiles.some((file) => file.size > 5 * 1024 * 1024)) {
    return res.status(400).json({ message: 'Each product image must be 5 MB or smaller.' });
  }
  const numericPrice = Number(price);
  const numericCostPrice = costPrice === '' || costPrice === undefined
    ? null
    : Number(costPrice);
  const numericHeight = heightCm === '' || heightCm === undefined ? null : Number(heightCm);
  const numericWidth = widthCm === '' || widthCm === undefined ? null : Number(widthCm);
  const numericDiscount = discountPercent === '' || discountPercent === undefined ? 0 : Number(discountPercent);
  const materials = Array.isArray(usedMaterials)
    ? usedMaterials
    : String(usedMaterials || '').split(',').map((material) => material.trim()).filter(Boolean);
  if (!Number.isFinite(numericPrice) || numericPrice < 0 ||
      (numericCostPrice !== null && (!Number.isFinite(numericCostPrice) || numericCostPrice < 0)) ||
      (numericHeight !== null && (!Number.isFinite(numericHeight) || numericHeight < 0)) ||
      (numericWidth !== null && (!Number.isFinite(numericWidth) || numericWidth < 0)) ||
      !Number.isFinite(numericDiscount) || numericDiscount < 0 || numericDiscount > 100) {
    return res.status(400).json({ message: 'Enter valid prices, dimensions and discount.' });
  }
  const uploadedImages = [];
  let uploadedVideo;
  try {
    for (const file of imageFiles) {
      const uploaded = await uploadMedia(file.buffer, 'image');
      uploadedImages.push({ url: uploaded.secure_url, publicId: uploaded.public_id });
    }
    if (videoFile) uploadedVideo = await uploadMedia(videoFile.buffer, 'video');
  } catch (error) {
    await Promise.all([
      ...uploadedImages.map((image) => destroyMedia(image.publicId)),
      ...(uploadedVideo ? [destroyMedia(uploadedVideo.public_id, 'video')] : []),
    ]);
    console.error('Product media upload failed:', error);
    return res.status(500).json({ message: 'Product media upload failed.' });
  }
  const primaryImage = uploadedImages[0];
  let product;
  try {
    product = await Product.create({
      name, description, category, price: numericPrice, stock: Number(stock || 0),
      costPrice: numericCostPrice,
      heightCm: numericHeight,
      widthCm: numericWidth,
      usedMaterials: materials,
      discountPercent: numericDiscount,
      featured: featured === 'true',
      image: primaryImage.url,
      imagePublicId: primaryImage.publicId,
      images: uploadedImages,
      videoUrl: uploadedVideo?.secure_url || '',
      videoPublicId: uploadedVideo?.public_id || '',
    });
  } catch (error) {
    await Promise.all([
      ...uploadedImages.map((image) => destroyMedia(image.publicId)),
      ...(uploadedVideo ? [destroyMedia(uploadedVideo.public_id, 'video')] : []),
    ]);
    console.error('Could not save product after uploading media:', error);
    return res.status(500).json({ message: 'Could not save the product.' });
  }
  res.status(201).json(product);
}

export async function updateProduct(req, res) {
  const product = await Product.findById(req.params.id);
  if (!product) return res.status(404).json({ message: 'Product not found.' });
  const fields = ['name', 'description', 'category', 'price', 'stock'];
  fields.forEach((field) => { if (req.body[field] !== undefined) product[field] = req.body[field]; });
  if (req.body.costPrice !== undefined) {
    product.costPrice = req.body.costPrice === '' ? null : Number(req.body.costPrice);
  }
  if (req.body.heightCm !== undefined) {
    product.heightCm = req.body.heightCm === '' ? null : Number(req.body.heightCm);
  }
  if (req.body.widthCm !== undefined) {
    product.widthCm = req.body.widthCm === '' ? null : Number(req.body.widthCm);
  }
  if (req.body.usedMaterials !== undefined) {
    product.usedMaterials = Array.isArray(req.body.usedMaterials)
      ? req.body.usedMaterials
      : String(req.body.usedMaterials).split(',').map((material) => material.trim()).filter(Boolean);
  }
  if (req.body.discountPercent !== undefined) {
    product.discountPercent = Number(req.body.discountPercent || 0);
  }
  if (req.body.featured !== undefined) product.featured = req.body.featured === 'true';
  const imageFiles = getImageFiles(req.files);
  if (imageFiles.length > 10) {
    return res.status(400).json({ message: 'You can upload up to 10 product images.' });
  }
  if (imageFiles.some((file) => file.size > 5 * 1024 * 1024)) {
    return res.status(400).json({ message: 'Each product image must be 5 MB or smaller.' });
  }
  const uploadedImages = [];
  let uploadedVideo;
  try {
    if (imageFiles.length) {
      for (const file of imageFiles) {
        const uploaded = await uploadMedia(file.buffer, 'image');
        uploadedImages.push({ url: uploaded.secure_url, publicId: uploaded.public_id });
      }
    }
    const videoFile = req.files?.video?.[0];
    if (videoFile) uploadedVideo = await uploadMedia(videoFile.buffer, 'video');
  } catch (error) {
    await Promise.all([
      ...uploadedImages.map((image) => destroyMedia(image.publicId)),
      ...(uploadedVideo ? [destroyMedia(uploadedVideo.public_id, 'video')] : []),
    ]);
    console.error('Product media update failed:', error);
    return res.status(500).json({ message: 'Product media update failed.' });
  }
  const oldImageIds = imageFiles.length
    ? new Set((product.images || []).map((image) => image.publicId).filter(Boolean))
    : new Set();
  if (imageFiles.length && product.imagePublicId) oldImageIds.add(product.imagePublicId);
  const oldVideoPublicId = uploadedVideo ? product.videoPublicId : '';
  if (imageFiles.length) {
    product.images = uploadedImages;
    product.image = uploadedImages[0].url;
    product.imagePublicId = uploadedImages[0].publicId;
  }
  if (uploadedVideo) {
    product.videoUrl = uploadedVideo.secure_url;
    product.videoPublicId = uploadedVideo.public_id;
  }
  try {
    await product.save();
  } catch (error) {
    await Promise.all([
      ...uploadedImages.map((image) => destroyMedia(image.publicId)),
      ...(uploadedVideo ? [destroyMedia(uploadedVideo.public_id, 'video')] : []),
    ]);
    console.error('Could not save product media changes:', error);
    return res.status(500).json({ message: 'Could not save product changes.' });
  }
  await Promise.all([
    ...[...oldImageIds].map((publicId) => destroyMedia(publicId)),
    destroyMedia(oldVideoPublicId, 'video'),
  ]);
  res.json(product);
}

export async function deleteProduct(req, res) {
  const product = await Product.findById(req.params.id);
  if (!product) return res.status(404).json({ message: 'Product not found.' });
  const imageIds = new Set((product.images || []).map((image) => image.publicId).filter(Boolean));
  if (product.imagePublicId) imageIds.add(product.imagePublicId);
  await Promise.all([
    ...[...imageIds].map((publicId) => destroyMedia(publicId)),
    destroyMedia(product.videoPublicId, 'video'),
  ]);
  await product.deleteOne();
  res.json({ message: 'Product deleted.' });
}
