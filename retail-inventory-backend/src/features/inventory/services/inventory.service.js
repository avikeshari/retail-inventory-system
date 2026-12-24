import mongoose from 'mongoose';
import Decimal from 'decimal.js';
import { AppError } from '../../../shared/utils/app-error.js';
import { AuditLog } from '../../auth/models/audit-log.model.js';
import { Product } from '../../catalogue/models/product.model.js';
import { Vendor } from '../../catalogue/models/vendor.model.js';
import { Category } from '../../catalogue/models/category.model.js';
import { PriceHistory } from '../../catalogue/models/price-history.model.js';
import { StockReceipt, InventoryBatch, StockMovement } from '../models/inventory.model.js';
import { Sale } from '../../sales/models/sale.model.js';
import { Alert } from '../../alerts/models/alert.model.js';
import { OversellReconciliation } from '../models/oversell-reconciliation.model.js';

const D = v => new Decimal(v?.toString?.() ?? v ?? 0);
const dec = v => mongoose.Types.Decimal128.fromString(D(v).toString());
const n = v => D(v?.toString?.() ?? v ?? 0);
const id = v => String(v?._id ?? v);
const expiryStart = () => new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())}T00:00:00+05:30`);
const notExpired = () => ({ $or: [{ expiryDate: null }, { expiryDate: { $exists: false } }, { expiryDate: { $gte: expiryStart() } }] });
const scope = (shopId, _id) => ({ shopId, _id });
async function tx(fn) { const session = await mongoose.startSession(); let out; try { await session.withTransaction(async () => { out = await fn(session); }); } finally { await session.endSession(); } return out; }
async function audit(ctx, action, resourceType, resourceId, metadata, session) { await AuditLog.create([{ shopId: ctx.shopId, operatorId: ctx.operatorId, requestId: ctx.requestId, action, resourceType, resourceId, metadata }], { session }); }
async function productOrFail(shopId, productId, session) { const p = await Product.findOne(scope(shopId, productId)).session(session); if (!p) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found in this shop.'); return p; }
async function vendorOrFail(shopId, vendorId, session) { const v = await Vendor.findOne(scope(shopId, vendorId)).session(session); if (!v) throw new AppError(404, 'VENDOR_NOT_FOUND', 'Vendor not found in this shop.'); return v; }

export async function reconcileOutstandingOversells(ctx, batch, qty, unitCost, session) {
  let batchAvailable = D(qty);
  const oversells = await StockMovement.find({ shopId: ctx.shopId, productId: batch.productId, movementType: 'UNALLOCATED_OVERSELL' }).sort({ createdAt: 1 }).session(session);
  for (const oversell of oversells) {
    if (!batchAvailable.gt(0)) break;
    const sourceSale = await Sale.findOne({ _id: oversell.referenceId, shopId: ctx.shopId }).select('_id status').session(session);
    if (!sourceSale || sourceSale.status === 'REVERSED') continue;
    const prior = await OversellReconciliation.aggregate([{ $match: { shopId: new mongoose.Types.ObjectId(ctx.shopId), originalMovementId: oversell._id } }, { $group: { _id: null, qty: { $sum: '$qty' } } }]).session(session);
    const outstanding = n(oversell.qtyDelta).abs().minus(n(prior[0]?.qty || 0));
    if (!outstanding.gt(0)) continue;
    const take = Decimal.min(batchAvailable, outstanding);
    const updated = await InventoryBatch.updateOne({ _id: batch._id, shopId: ctx.shopId, remainingQty: { $gte: dec(take) } }, { $inc: { remainingQty: dec(take.negated()) } }, { session });
    if (!updated.modifiedCount) throw new AppError(409, 'STOCK_CONFLICT', 'Stock changed while reconciling an imported oversell. Retry the receipt.');
    await StockMovement.create([{ shopId: ctx.shopId, productId: batch.productId, batchId: batch._id, vendorId: batch.vendorId, movementType: 'OVERSALE_RECONCILIATION', qtyDelta: dec(take.negated()), unitCost: dec(unitCost), referenceType: 'Sale', referenceId: oversell.referenceId, operatorId: ctx.operatorId, notes: `Reconciles unallocated sale movement ${oversell._id}` }], { session });
    await OversellReconciliation.create([{ shopId: ctx.shopId, originalMovementId: oversell._id, saleId: oversell.referenceId, productId: batch.productId, batchId: batch._id, qty: dec(take), unitCost: dec(unitCost), operatorId: ctx.operatorId }], { session });
    batchAvailable = batchAvailable.minus(take);
  }
  return batchAvailable;
}

export async function createReceipt(ctx, data) {
  return tx(async session => {
    await vendorOrFail(ctx.shopId, data.vendorId, session);
    const receipt = (await StockReceipt.create([{ shopId: ctx.shopId, vendorId: data.vendorId, receiptDate: data.receiptDate || new Date(), reference: data.reference, source: data.source || 'MANUAL', operatorId: ctx.operatorId, lines: [] }], { session }))[0];
    const lines = [];
    for (const line of data.lines) {
      const product = await productOrFail(ctx.shopId, line.productId, session);
      const category = product.categoryId ? await Category.findOne(scope(ctx.shopId, product.categoryId)).session(session) : null;
      if (category?.requiresExpiry && !line.expiryDate) throw new AppError(400, 'EXPIRY_REQUIRED', `Expiry date is required for ${product.name}.`);
      const factor = D(line.packToBaseFactor || 1);
      const qty = D(line.qty).mul(factor);
      if (!qty.gt(0)) throw new AppError(400, 'INVALID_RECEIPT_QUANTITY', 'Receipt quantity must be greater than zero.');
      if (line.expiryDate) { const receivedAt = new Date(data.receiptDate || Date.now()); const receivedDay = new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(receivedAt)}T00:00:00+05:30`); if (new Date(line.expiryDate) < receivedDay) throw new AppError(400, 'INVALID_EXPIRY_DATE', 'Expiry date cannot be before the receipt date.'); }
      const batch = (await InventoryBatch.create([{ shopId: ctx.shopId, productId: product._id, vendorId: data.vendorId, receiptId: receipt._id, batchCode: line.batchCode, manufactureDate: line.manufactureDate, expiryDate: line.expiryDate, unitPurchaseCost: dec(line.unitPurchaseCost), mrp: line.mrp == null ? undefined : dec(line.mrp), taxInclusive: line.taxInclusive ?? true, initialQty: dec(qty), remainingQty: dec(qty), receivedAt: data.receiptDate || new Date() }], { session }))[0];
      const movement = (await StockMovement.create([{ shopId: ctx.shopId, productId: product._id, batchId: batch._id, vendorId: data.vendorId, movementType: 'RECEIPT', qtyDelta: dec(qty), unitCost: dec(line.unitPurchaseCost), referenceType: 'StockReceipt', referenceId: receipt._id, operatorId: ctx.operatorId }], { session }))[0];
      await reconcileOutstandingOversells(ctx, batch, qty, line.unitPurchaseCost, session);
      lines.push({ ...line, packCount: dec(line.qty), packToBaseFactor: dec(factor), qty: dec(qty), batchId: batch._id, movementId: movement._id });
      const activePrice = await PriceHistory.findOne({ shopId: ctx.shopId, productId: product._id, vendorId: data.vendorId, priceType: 'PURCHASE', effectiveTo: null }).sort({ effectiveFrom: -1 }).session(session);
      if (!activePrice || !n(activePrice.unitPrice).eq(line.unitPurchaseCost)) {
        if (activePrice) await PriceHistory.updateOne({ _id: activePrice._id }, { $set: { effectiveTo: data.receiptDate || new Date() } }, { session });
        await PriceHistory.create([{ shopId: ctx.shopId, productId: product._id, vendorId: data.vendorId, priceType: 'PURCHASE', unitPrice: dec(line.unitPurchaseCost), taxInclusive: line.taxInclusive ?? true, effectiveFrom: data.receiptDate || new Date() }], { session });
      }
    }
    receipt.lines = lines; await receipt.save({ session });
    await audit(ctx, 'STOCK_RECEIPT_CREATED', 'StockReceipt', receipt._id, { lineCount: lines.length }, session);
    return receipt;
  });
}

export async function listReceipts(shopId, query = {}) {
  const filter = { shopId, ...(query.vendorId ? { vendorId: query.vendorId } : {}) };
  return StockReceipt.find(filter).populate('vendorId', 'name').sort({ receiptDate: -1 }).limit(Math.min(Number(query.limit) || 50, 200));
}
export async function getInventory(shopId, query = {}) {
  const match = { shopId: new mongoose.Types.ObjectId(shopId), remainingQty: { $gt: dec(0) }, ...notExpired(), ...(query.productId ? { productId: new mongoose.Types.ObjectId(query.productId) } : {}), ...(query.vendorId ? { vendorId: new mongoose.Types.ObjectId(query.vendorId) } : {}) };
  const rows = await InventoryBatch.aggregate([{ $match: match }, { $group: { _id: { productId: '$productId', vendorId: '$vendorId' }, qty: { $sum: '$remainingQty' }, batchCount: { $sum: 1 }, earliestExpiry: { $min: '$expiryDate' }, lastReceivedAt: { $max: '$receivedAt' } } }, { $sort: { '_id.productId': 1 } }]);
  const batches = await InventoryBatch.find(match).populate('productId', 'name internalCode baseUom categoryId').populate('vendorId', 'name').sort({ expiryDate: 1, receivedAt: 1 });
  const totals = await InventoryBatch.aggregate([{ $match: match }, { $group: { _id: '$productId', qty: { $sum: '$remainingQty' } } }]);
  return { batches, byProductVendor: rows, byProduct: totals };
}
export async function listMovements(shopId, query = {}) {
  const filter = { shopId, ...(query.productId ? { productId: query.productId } : {}), ...(query.movementType ? { movementType: query.movementType } : {}) };
  return StockMovement.find(filter).populate('productId', 'name internalCode baseUom').sort({ createdAt: -1 }).limit(Math.min(Number(query.limit) || 100, 500));
}
export async function getBatch(shopId, batchId) {
  const batch = await InventoryBatch.findOne(scope(shopId, batchId)).populate('productId', 'name internalCode baseUom').populate('vendorId', 'name');
  if (!batch) throw new AppError(404, 'BATCH_NOT_FOUND', 'Inventory batch not found.');
  return batch;
}
export async function openingStock(ctx, data) { return createReceipt(ctx, { ...data, source: 'OPENING_STOCK', receiptDate: data.receiptDate || new Date() }); }

export async function allocateAndDeduct({ ctx, productId, quantity, session, referenceType, referenceId, allowOversell = false, soldAt = new Date(), preferredBatchId }) {
  const product = await productOrFail(ctx.shopId, productId, session);
  let remaining = D(quantity);
  const baseFilter = { shopId: ctx.shopId, productId, remainingQty: { $gt: dec(0) } };
  const expiringBatches = await InventoryBatch.find({ ...baseFilter, expiryDate: { $exists: true, $ne: null, $gte: expiryStart() } }).sort({ expiryDate: 1, receivedAt: 1, _id: 1 }).session(session);
  const nonExpiringBatches = await InventoryBatch.find({ ...baseFilter, $or: [{ expiryDate: null }, { expiryDate: { $exists: false } }] }).sort({ receivedAt: 1, _id: 1 }).session(session);
  let batches = [...expiringBatches, ...nonExpiringBatches];
  if (preferredBatchId) {
    const selected = batches.find(batch => String(batch._id) === String(preferredBatchId));
    if (!selected) throw new AppError(409, 'BATCH_NOT_SELLABLE', 'The selected batch is unavailable, expired, or has no remaining stock.');
    batches = [selected];
  }
  const allocations = []; const movements = [];
  for (const batch of batches) {
    if (!remaining.gt(0)) break;
    const available = n(batch.remainingQty); const take = Decimal.min(available, remaining);
    if (!take.gt(0)) continue;
    const updated = await InventoryBatch.updateOne({ _id: batch._id, shopId: ctx.shopId, remainingQty: { $gte: dec(take) } }, { $inc: { remainingQty: dec(take.negated()) } }, { session });
    if (!updated.modifiedCount) throw new AppError(409, 'STOCK_CONFLICT', 'Stock changed during allocation. Retry the operation.');
    const movement = (await StockMovement.create([{ shopId: ctx.shopId, productId, batchId: batch._id, vendorId: batch.vendorId, movementType: 'SALE', qtyDelta: dec(take.negated()), unitCost: batch.unitPurchaseCost, referenceType, referenceId, operatorId: ctx.operatorId, createdAt: soldAt }], { session }))[0];
    allocations.push({ batchId: batch._id, vendorId: batch.vendorId, qty: dec(take), unitCost: batch.unitPurchaseCost }); movements.push(movement._id); remaining = remaining.minus(take);
  }
  if (remaining.gt(0) && !allowOversell) throw new AppError(409, 'INSUFFICIENT_STOCK', `Insufficient saleable stock for ${product.name}.`, { requested: D(quantity).toString(), available: D(quantity).minus(remaining).toString() });
  if (remaining.gt(0)) {
    const movement = (await StockMovement.create([{ shopId: ctx.shopId, productId, batchId: null, movementType: 'UNALLOCATED_OVERSELL', qtyDelta: dec(remaining.negated()), referenceType, referenceId, operatorId: ctx.operatorId, notes: 'Imported sale exceeded recorded stock; requires reconciliation.' }], { session }))[0];
    movements.push(movement._id);
  }
  return { allocations, movementIds: movements, unallocatedQty: remaining };
}
export async function reverseBatchAllocation({ ctx, productId, allocation, referenceType, referenceId, session, movementType = 'REVERSAL' }) {
  const batch = await InventoryBatch.findOne(scope(ctx.shopId, allocation.batchId)).session(session);
  if (!batch) throw new AppError(409, 'ORIGINAL_BATCH_MISSING', 'Original sale batch is unavailable for restoration.');
  await InventoryBatch.updateOne({ _id: batch._id, shopId: ctx.shopId }, { $inc: { remainingQty: dec(allocation.qty) } }, { session });
  return (await StockMovement.create([{ shopId: ctx.shopId, productId, batchId: batch._id, vendorId: batch.vendorId, movementType, qtyDelta: dec(allocation.qty), unitCost: allocation.unitCost || batch.unitPurchaseCost, referenceType, referenceId, operatorId: ctx.operatorId }], { session }))[0];
}
export async function reconcileLedger(shopId) {
  const batches = await InventoryBatch.find({ shopId }); const results = [];
  for (const batch of batches) {
    const entries = await StockMovement.find({ shopId, batchId: batch._id });
    const ledger = entries.reduce((sum, x) => sum.plus(n(x.qtyDelta)), new Decimal(0));
    const balance = n(batch.remainingQty);
    // Batch starts at zero in the movement ledger; positive receipts and negative deductions should equal materialized balance.
    results.push({ batchId: id(batch), productId: id(batch.productId), ledgerQty: ledger.toString(), remainingQty: balance.toString(), matches: ledger.eq(balance) });
  }
  return { checked: results.length, mismatches: results.filter(x => !x.matches), results };
}

export async function listAllBatchesForCount(shopId, query = {}) {
  const filter = { shopId, ...(query.productId ? { productId: query.productId } : {}), ...(query.vendorId ? { vendorId: query.vendorId } : {}) };
  return InventoryBatch.find(filter).populate('productId', 'name internalCode baseUom').populate('vendorId', 'name').sort({ receivedAt: -1 }).limit(Math.min(Number(query.limit) || 1000, 5000));
}
