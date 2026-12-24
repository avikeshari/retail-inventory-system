import mongoose from 'mongoose';
import Decimal from 'decimal.js';
import { StockCount } from '../models/stock-count.model.js';
import { InventoryBatch, StockMovement } from '../models/inventory.model.js';
import { AuditLog } from '../../auth/models/audit-log.model.js';
import { AppError } from '../../../shared/utils/app-error.js';
const dec = value => mongoose.Types.Decimal128.fromString(new Decimal(value).toString());
export async function createStockCount(ctx, data) {
  const session = await mongoose.startSession(); let count;
  try { await session.withTransaction(async () => {
    const lines = [];
    const seen = new Set();
    for (const line of data.lines) {
      const batch = await InventoryBatch.findOne({ _id: line.batchId, shopId: ctx.shopId, productId: line.productId }).session(session);
      if (!batch) throw new AppError(404, 'BATCH_NOT_FOUND', 'A counted batch does not belong to this shop and product.');
      if (seen.has(String(batch._id))) throw new AppError(400, 'DUPLICATE_COUNT_LINE', 'A batch can only appear once in a count session.');
      seen.add(String(batch._id));
      const counted = new Decimal(line.countedQty);
      if (counted.isNegative()) throw new AppError(400, 'INVALID_COUNT', 'Counted quantity cannot be negative.');
      lines.push({ productId: batch.productId, batchId: batch._id, systemQty: batch.remainingQty, countedQty: dec(counted) });
    }
    count = (await StockCount.create([{ shopId: ctx.shopId, operatorId: ctx.operatorId, countedAt: data.countedAt || new Date(), notes: data.notes, lines }], { session }))[0];
    await AuditLog.create([{ shopId: ctx.shopId, operatorId: ctx.operatorId, requestId: ctx.requestId, action: 'STOCK_COUNT_CREATED', resourceType: 'StockCount', resourceId: count._id, metadata: { lineCount: lines.length } }], { session });
  }); } finally { await session.endSession(); }
  return count;
}
export async function commitStockCount(ctx, countId) {
  const session = await mongoose.startSession(); let count;
  try { await session.withTransaction(async () => {
    count = await StockCount.findOne({ _id: countId, shopId: ctx.shopId }).session(session);
    if (!count) throw new AppError(404, 'COUNT_NOT_FOUND', 'Stock count not found.');
    if (count.status !== 'DRAFT') throw new AppError(409, 'COUNT_ALREADY_COMMITTED', 'This stock count has already been committed.');
    for (const line of count.lines) {
      const batch = await InventoryBatch.findOne({ _id: line.batchId, shopId: ctx.shopId, productId: line.productId }).session(session);
      if (!batch) throw new AppError(409, 'COUNT_BATCH_MISSING', 'A batch in this count no longer exists.');
      const current = new Decimal(batch.remainingQty.toString());
      const counted = new Decimal(line.countedQty.toString());
      const delta = counted.minus(current);
      if (delta.isZero()) { line.systemQty = batch.remainingQty; line.delta = dec(0); continue; }
      const updated = await InventoryBatch.updateOne({ _id: batch._id, shopId: ctx.shopId, remainingQty: batch.remainingQty }, { $set: { remainingQty: dec(counted) } }, { session });
      if (!updated.modifiedCount) throw new AppError(409, 'STOCK_CONFLICT', 'Stock changed after the count was created. Recreate the count and retry.');
      const movement = (await StockMovement.create([{ shopId: ctx.shopId, productId: batch.productId, batchId: batch._id, vendorId: batch.vendorId, movementType: 'ADJUSTMENT', qtyDelta: dec(delta), unitCost: batch.unitPurchaseCost, referenceType: 'StockCount', referenceId: count._id, operatorId: ctx.operatorId, notes: `Physical count: ${delta.isPositive() ? 'increase' : 'decrease'} from ${current.toString()} to ${counted.toString()}` }], { session }))[0];
      line.systemQty = batch.remainingQty; line.delta = dec(delta); line.movementId = movement._id;
    }
    count.status = 'COMMITTED'; count.committedAt = new Date(); await count.save({ session });
    await AuditLog.create([{ shopId: ctx.shopId, operatorId: ctx.operatorId, requestId: ctx.requestId, action: 'STOCK_COUNT_COMMITTED', resourceType: 'StockCount', resourceId: count._id, metadata: { lineCount: count.lines.length } }], { session });
  }); } finally { await session.endSession(); }
  return count;
}
export async function listStockCounts(shopId) { return StockCount.find({ shopId }).populate('lines.productId', 'name internalCode').populate('lines.batchId', 'batchCode expiryDate').sort({ countedAt: -1 }).limit(200); }
