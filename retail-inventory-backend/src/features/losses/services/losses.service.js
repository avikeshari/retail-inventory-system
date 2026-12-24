import mongoose from 'mongoose';
import Decimal from 'decimal.js';
import { LossRecord } from '../models/loss.model.js';
import { InventoryBatch, StockMovement } from '../../inventory/models/inventory.model.js';
import { Product } from '../../catalogue/models/product.model.js';
import { AuditLog } from '../../auth/models/audit-log.model.js';
import { AppError } from '../../../shared/utils/app-error.js';

const dec = v => mongoose.Types.Decimal128.fromString(new Decimal(v?.toString?.() ?? v ?? 0).toString());
const expiryStart = () => new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())}T00:00:00+05:30`);

export async function createLoss(ctx, data) {
    const session = await mongoose.startSession();
    let record;
    try {
        await session.withTransaction(async () => {
            const product = await Product.findOne({ _id: data.productId, shopId: ctx.shopId }).session(session);
            if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');

            let remaining = new Decimal(data.qty);
            let batches;
            const cutoff = expiryStart();

            if (data.batchId) {
                batches = [await InventoryBatch.findOne({ _id: data.batchId, shopId: ctx.shopId, productId: product._id }).session(session)];
            } else if (data.type === 'EXPIRY') {
                batches = await InventoryBatch.find({
                    shopId: ctx.shopId,
                    productId: product._id,
                    remainingQty: { $gt: dec(0) },
                    expiryDate: { $lt: cutoff }
                }).sort({ expiryDate: 1, receivedAt: 1 }).session(session);
            } else {
                const expiring = await InventoryBatch.find({
                    shopId: ctx.shopId,
                    productId: product._id,
                    remainingQty: { $gt: dec(0) },
                    expiryDate: { $exists: true, $ne: null, $gte: cutoff }
                }).sort({ expiryDate: 1, receivedAt: 1 }).session(session);
                const noExpiry = await InventoryBatch.find({
                    shopId: ctx.shopId,
                    productId: product._id,
                    remainingQty: { $gt: dec(0) },
                    $or: [{ expiryDate: null }, { expiryDate: { $exists: false } }]
                }).sort({ receivedAt: 1 }).session(session);
                batches = [...expiring, ...noExpiry];
            }

            if (data.batchId && !batches[0]) throw new AppError(404, 'BATCH_NOT_FOUND', 'Batch not found.');
            if (data.type === 'EXPIRY' && data.batchId && batches[0]?.expiryDate && batches[0].expiryDate >= cutoff) {
                throw new AppError(400, 'BATCH_NOT_EXPIRED', 'The selected batch has not reached its expiry date.');
            }

            const lossId = new mongoose.Types.ObjectId();
            const beforeQty = batches.filter(Boolean).reduce((sum, b) => sum.plus(new Decimal(b.remainingQty.toString())), new Decimal(0));
            const used = [];
            let totalCost = new Decimal(0);

            for (const b of batches.filter(Boolean)) {
                if (!remaining.gt(0)) break;
                const take = Decimal.min(remaining, new Decimal(b.remainingQty.toString()));
                if (!take.gt(0)) continue;

                const upd = await InventoryBatch.updateOne(
                    { _id: b._id, shopId: ctx.shopId, remainingQty: { $gte: dec(take) } },
                    { $inc: { remainingQty: dec(take.negated()) } },
                    { session }
                );
                if (!upd.modifiedCount) throw new AppError(409, 'STOCK_CONFLICT', 'Stock changed during loss recording.');

                const movement = (await StockMovement.create([{
                    shopId: ctx.shopId,
                    productId: product._id,
                    batchId: b._id,
                    vendorId: b.vendorId,
                    movementType: data.type,
                    qtyDelta: dec(take.negated()),
                    unitCost: b.unitPurchaseCost,
                    referenceType: 'LossRecord',
                    referenceId: lossId,
                    operatorId: ctx.operatorId,
                    notes: data.reason
                }], { session }))[0];

                used.push({ batchId: b._id, qty: take.toString(), unitCost: b.unitPurchaseCost, movementId: movement._id });
                totalCost = totalCost.plus(take.mul(b.unitPurchaseCost.toString()));
                remaining = remaining.minus(take);
            }

            if (remaining.gt(0)) {
                throw new AppError(409, 'INSUFFICIENT_STOCK', 'Loss quantity exceeds available saleable stock.', { unallocated: remaining.toString() });
            }

            record = (await LossRecord.create([{
                _id: lossId,
                shopId: ctx.shopId,
                type: data.type,
                productId: product._id,
                batchId: used[0]?.batchId,
                vendorId: used[0] && batches.find(b => String(b?._id) === String(used[0].batchId))?.vendorId,
                qty: dec(data.qty),
                unitCost: dec(totalCost.div(data.qty)),
                estimatedValue: dec(totalCost),
                beforeQty: data.type === 'ADJUSTMENT' ? dec(beforeQty) : undefined,
                afterQty: data.type === 'ADJUSTMENT' ? dec(beforeQty.minus(data.qty)) : undefined,
                reason: data.reason,
                occurredAt: data.occurredAt || new Date(),
                operatorId: ctx.operatorId,
                movementId: used[0]?.movementId,
                batchAllocations: used
            }], { session }))[0];

            await AuditLog.create([{
                shopId: ctx.shopId,
                operatorId: ctx.operatorId,
                requestId: ctx.requestId,
                action: `LOSS_${data.type}`,
                resourceType: 'LossRecord',
                resourceId: record._id,
                metadata: { qty: data.qty, reason: data.reason }
            }], { session });
        });
    } finally {
        await session.endSession();
    }
    return record;
}

export async function listLosses(shopId, query = {}) {
    return LossRecord.find({ shopId, ...(query.type ? { type: query.type } : {}) })
        .populate('productId', 'name internalCode')
        .sort({ occurredAt: -1 })
        .limit(Math.min(Number(query.limit) || 100, 500));
}

export async function createAdjustment(ctx, data) {
    if ((data.direction || 'DECREASE') === 'DECREASE') return createLoss(ctx, { ...data, type: 'ADJUSTMENT' });
    if (!data.batchId) {
        throw new AppError(400, 'BATCH_REQUIRED', 'An increase adjustment must identify the batch receiving the additional counted quantity.');
    }

    const session = await mongoose.startSession();
    let record;
    try {
        await session.withTransaction(async () => {
            const batch = await InventoryBatch.findOne({ _id: data.batchId, shopId: ctx.shopId, productId: data.productId }).session(session);
            if (!batch) throw new AppError(404, 'BATCH_NOT_FOUND', 'Batch not found.');

            const lossId = new mongoose.Types.ObjectId();
            const beforeQty = new Decimal(batch.remainingQty.toString());
            const afterQty = beforeQty.plus(data.qty);

            await InventoryBatch.updateOne({ _id: batch._id, shopId: ctx.shopId }, { $inc: { remainingQty: dec(data.qty) } }, { session });

            const movement = (await StockMovement.create([{
                shopId: ctx.shopId,
                productId: batch.productId,
                batchId: batch._id,
                vendorId: batch.vendorId,
                movementType: 'ADJUSTMENT',
                qtyDelta: dec(data.qty),
                unitCost: batch.unitPurchaseCost,
                referenceType: 'LossRecord',
                referenceId: lossId,
                operatorId: ctx.operatorId,
                notes: data.reason
            }], { session }))[0];

            record = (await LossRecord.create([{
                _id: lossId,
                shopId: ctx.shopId,
                type: 'ADJUSTMENT',
                productId: batch.productId,
                batchId: batch._id,
                vendorId: batch.vendorId,
                qty: dec(data.qty),
                unitCost: batch.unitPurchaseCost,
                estimatedValue: dec(new Decimal(data.qty).mul(batch.unitPurchaseCost.toString())),
                beforeQty: dec(beforeQty),
                afterQty: dec(afterQty),
                reason: `Positive physical-count adjustment: ${data.reason}`,
                occurredAt: data.occurredAt || new Date(),
                operatorId: ctx.operatorId,
                movementId: movement._id,
                batchAllocations: [{ batchId: batch._id, qty: String(data.qty), unitCost: batch.unitPurchaseCost, movementId: movement._id }]
            }], { session }))[0];

            await AuditLog.create([{
                shopId: ctx.shopId,
                operatorId: ctx.operatorId,
                requestId: ctx.requestId,
                action: 'LOSS_ADJUSTMENT_INCREASED',
                resourceType: 'LossRecord',
                resourceId: record._id,
                metadata: { qty: data.qty, reason: data.reason }
            }], { session });
        });
    } finally {
        await session.endSession();
    }
    return record;
}