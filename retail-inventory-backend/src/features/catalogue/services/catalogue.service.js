import mongoose from 'mongoose';
import { randomBytes } from 'node:crypto';
import { AppError } from '../../../shared/utils/app-error.js';
import { AuditLog } from '../../auth/models/audit-log.model.js';
import { Category } from '../models/category.model.js';
import { Vendor } from '../models/vendor.model.js';
import { VendorProduct } from '../models/vendor-product.model.js';
import { Product } from '../models/product.model.js';
import { PriceHistory } from '../models/price-history.model.js';

async function audited({ shopId, operatorId, requestId, action, resourceType, resourceId, metadata = {} }, operation) {
  const session = await mongoose.startSession();
  let value;
  try {
    await session.withTransaction(async () => {
      value = await operation(session);
      await AuditLog.create([{ shopId, operatorId, requestId, action, resourceType, resourceId: resourceId || value?._id, metadata }], { session });
    });
  } finally { await session.endSession(); }
  return value;
}
const scope = (shopId, id) => ({ _id: id, shopId });
const decimal = value => value == null ? value : mongoose.Types.Decimal128.fromString(String(value));
const makeInternalCode = () => `SKU-${randomBytes(5).toString('hex').toUpperCase()}`;

export async function createCategory(ctx, data) {
  return audited({ ...ctx, action: 'CATEGORY_CREATED', resourceType: 'Category' }, session => Category.create([{ shopId: ctx.shopId, ...data }], { session }).then(x => x[0]));
}
export async function listCategories(shopId, query) {
  const filter = { shopId, ...(query.status ? { status: query.status } : {}) };
  const [items, total] = await Promise.all([Category.find(filter).sort({ name: 1 }).skip((query.page - 1) * query.limit).limit(query.limit), Category.countDocuments(filter)]);
  return { items, page: query.page, limit: query.limit, total };
}
export async function updateCategory(ctx, id, data) {
  return audited({ ...ctx, action: 'CATEGORY_UPDATED', resourceType: 'Category', resourceId: id }, async session => {
    const item = await Category.findOneAndUpdate(scope(ctx.shopId, id), { $set: data }, { new: true, runValidators: true, session });
    if (!item) throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Category not found.'); return item;
  });
}
export async function createVendor(ctx, data) {
  return audited({ ...ctx, action: 'VENDOR_CREATED', resourceType: 'Vendor' }, session => Vendor.create([{ shopId: ctx.shopId, ...data }], { session }).then(x => x[0]));
}
export async function listVendors(shopId, query) {
  const filter = { shopId, ...(query.status ? { status: query.status } : {}) };
  const [items, total] = await Promise.all([Vendor.find(filter).sort({ name: 1 }).skip((query.page - 1) * query.limit).limit(query.limit), Vendor.countDocuments(filter)]);
  return { items, page: query.page, limit: query.limit, total };
}
export async function updateVendor(ctx, id, data) {
  return audited({ ...ctx, action: 'VENDOR_UPDATED', resourceType: 'Vendor', resourceId: id }, async session => {
    const item = await Vendor.findOneAndUpdate(scope(ctx.shopId, id), { $set: data }, { new: true, runValidators: true, session });
    if (!item) throw new AppError(404, 'VENDOR_NOT_FOUND', 'Vendor not found.'); return item;
  });
}
export async function createProduct(ctx, data) {
  return audited({ ...ctx, action: 'PRODUCT_CREATED', resourceType: 'Product' }, async session => {
    if (data.categoryId && !(await Category.exists(scope(ctx.shopId, data.categoryId)).session(session))) throw new AppError(400, 'CATEGORY_NOT_FOUND', 'Category does not belong to this shop or does not exist.');
    return (await Product.create([{ shopId: ctx.shopId, ...data, parLevelQty: decimal(data.parLevelQty), internalCode: makeInternalCode() }], { session }))[0];
  });
}
export async function listProducts(shopId, query) {
  const filter = { shopId, ...(query.status ? { status: query.status } : {}) };
  const [items, total] = await Promise.all([Product.find(filter).sort({ name: 1 }).skip((query.page - 1) * query.limit).limit(query.limit).populate('categoryId', 'name requiresExpiry'), Product.countDocuments(filter)]);
  return { items, page: query.page, limit: query.limit, total };
}
export async function updateProduct(ctx, id, data) {
  return audited({ ...ctx, action: 'PRODUCT_UPDATED', resourceType: 'Product', resourceId: id }, async session => {
    if (data.categoryId && !(await Category.exists(scope(ctx.shopId, data.categoryId)).session(session))) throw new AppError(400, 'CATEGORY_NOT_FOUND', 'Category does not belong to this shop or does not exist.');
    const update = { ...data };
    if ('parLevelQty' in update) update.parLevelQty = decimal(update.parLevelQty);
    const item = await Product.findOneAndUpdate(scope(ctx.shopId, id), { $set: update }, { new: true, runValidators: true, session });
    if (!item) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found.'); return item;
  });
}
export async function lookupProduct(shopId, code) {
  const item = await Product.findOne({ shopId, status: 'ACTIVE', $or: [{ internalCode: code.toUpperCase() }, { manufacturerBarcode: code }] }).populate('categoryId', 'name requiresExpiry');
  if (!item) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'No active product matches this code.');
  return item;
}
export async function createVendorProduct(ctx, data) {
  return audited({ ...ctx, action: 'VENDOR_PRODUCT_CREATED', resourceType: 'VendorProduct' }, async session => {
    const [vendor, product] = await Promise.all([Vendor.exists(scope(ctx.shopId, data.vendorId)).session(session), Product.exists(scope(ctx.shopId, data.productId)).session(session)]);
    if (!vendor || !product) throw new AppError(400, 'INVALID_VENDOR_PRODUCT_REFERENCE', 'Vendor and product must both belong to this shop.');
    return (await VendorProduct.create([{ shopId: ctx.shopId, ...data, packToBaseFactor: decimal(data.packToBaseFactor) }], { session }))[0];
  });
}
export async function listVendorProducts(shopId, query) {
  const filter = { shopId, ...(query.status ? { status: query.status } : {}) };
  const [items, total] = await Promise.all([VendorProduct.find(filter).populate('vendorId', 'name gstin').populate('productId', 'name internalCode baseUom').sort({ createdAt: -1 }).skip((query.page - 1) * query.limit).limit(query.limit), VendorProduct.countDocuments(filter)]);
  return { items, page: query.page, limit: query.limit, total };
}
export async function createPrice(ctx, data) {
  return audited({ ...ctx, action: 'PRICE_HISTORY_CREATED', resourceType: 'PriceHistory' }, async session => {
    if (!(await Product.exists(scope(ctx.shopId, data.productId)).session(session))) throw new AppError(400, 'PRODUCT_NOT_FOUND', 'Product does not belong to this shop or does not exist.');
    if (data.vendorId && !(await Vendor.exists(scope(ctx.shopId, data.vendorId)).session(session))) throw new AppError(400, 'VENDOR_NOT_FOUND', 'Vendor does not belong to this shop or does not exist.');
    const activeFilter = { shopId: ctx.shopId, productId: data.productId, priceType: data.priceType, vendorId: data.vendorId || null, effectiveTo: null };
    const current = await PriceHistory.findOne(activeFilter).sort({ effectiveFrom: -1 }).session(session);
    if (current && data.effectiveFrom < current.effectiveFrom) {
      throw new AppError(409, 'BACKDATED_PRICE_CHANGE', 'A new price cannot start before the currently active price.');
    }
    if (current) await PriceHistory.updateOne({ _id: current._id, shopId: ctx.shopId }, { $set: { effectiveTo: data.effectiveFrom } }, { session });
    return (await PriceHistory.create([{ ...data, shopId: ctx.shopId, unitPrice: decimal(data.unitPrice), vendorId: data.vendorId || undefined }], { session }))[0];
  });
}
export async function listPriceHistory(shopId, productId) {
  if (!(await Product.exists(scope(shopId, productId)))) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
  return PriceHistory.find({ shopId, productId }).sort({ priceType: 1, effectiveFrom: -1 });
}
