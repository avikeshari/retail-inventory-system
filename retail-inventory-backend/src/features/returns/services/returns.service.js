import mongoose from 'mongoose';
import Decimal from 'decimal.js';
import { CustomerReturn } from '../models/return.model.js';
import { Sale } from '../../sales/models/sale.model.js';
import { InventoryBatch, StockMovement } from '../../inventory/models/inventory.model.js';
import { Product } from '../../catalogue/models/product.model.js';
import { AuditLog } from '../../auth/models/audit-log.model.js';
import { LossRecord } from '../../losses/models/loss.model.js';
import { OversellReconciliation } from '../../inventory/models/oversell-reconciliation.model.js';
import { AppError } from '../../../shared/utils/app-error.js';

const dec = v => mongoose.Types.Decimal128.fromString(new Decimal(v?.toString?.() ?? v ?? 0).toString());

export async function createReturn(ctx, data) {
    const session = await mongoose.startSession();
    let ret;
    try {
        await session.withTransaction(async () => {
            const originalSale = data.originalSaleId
                ? await Sale.findOne({ _id: data.originalSaleId, shopId: ctx.shopId }).session(session)
                : null;
            if (data.originalSaleId && !originalSale) throw new AppError(404, 'ORIGINAL_SALE_NOT_FOUND', 'Original sale not found.');
            if (originalSale?.status === 'REVERSED') throw new AppError(409, 'SALE_REVERSED', 'A reversed sale cannot be returned again.');

            const previouslyReturned = new Map();
            const previouslyReturnedByBatch = new Map();
            if (originalSale) {
                const priorReturns = await CustomerReturn.find({ shopId: ctx.shopId, originalSaleId: originalSale._id }).session(session);
                for (const prior of priorReturns) {
                    for (const priorLine of prior.lines) {
                        const key = String(priorLine.productId);
                        previouslyReturned.set(key, (previouslyReturned.get(key) || new Decimal(0)).plus(priorLine.qty.toString()));
                        for (const allocation of priorLine.allocations || []) {
                            const batchKey = `${key}:${allocation.batchId}`;
                            previouslyReturnedByBatch.set(batchKey, (previouslyReturnedByBatch.get(batchKey) || new Decimal(0)).plus(allocation.qty.toString()));
                        }
                    }
                }
            }

            const pendingReturns = new Map();
            const pendingBatchReturns = new Map();

            ret = (await CustomerReturn.create([{
                shopId: ctx.shopId,
                originalSaleId: data.originalSaleId,
                returnedAt: data.returnedAt || new Date(),
                refundAmount: data.refundAmount == null ? undefined : dec(data.refundAmount),
                refundMethod: data.refundMethod,
                notes: data.notes,
                operatorId: ctx.operatorId,
                lines: []
            }], { session }))[0];

            const lines = [];
            for (const line of data.lines) {
                const product = await Product.findOne({ _id: line.productId, shopId: ctx.shopId }).session(session);
                if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Return product not found.');

                const matchingSaleLines = originalSale
                    ? originalSale.lines.filter(x => String(x.productId) === String(product._id))
                    : [];

                if (originalSale) {
                    const soldQty = matchingSaleLines.reduce((sum, x) => sum.plus(x.qty.toString()), new Decimal(0));
                    const key = String(product._id);
                    const requested = (pendingReturns.get(key) || new Decimal(0)).plus(line.qty);
                    const already = previouslyReturned.get(key) || new Decimal(0);
                    if (already.plus(requested).gt(soldQty)) {
                        throw new AppError(409, 'RETURN_QUANTITY_EXCEEDED', 'Return quantity exceeds the quantity sold after accounting for previous returns.', {
                            productId: key,
                            soldQty: soldQty.toString(),
                            previouslyReturned: already.toString(),
                            requestedNow: requested.toString()
                        });
                    }
                    pendingReturns.set(key, requested);
                }

                let batch = line.batchId
                    ? await InventoryBatch.findOne({ _id: line.batchId, shopId: ctx.shopId, productId: product._id }).session(session)
                    : null;
                const allocations = [];
                let movement;

                if (line.disposition === 'RESALEABLE') {
                    let remaining = new Decimal(line.qty);
                    let candidates = [];

                    if (batch) {
                        if (originalSale) {
                            const saleAllocs = matchingSaleLines.flatMap(x => x.allocations || []);
                            const reconciled = await OversellReconciliation.find({
                                shopId: ctx.shopId,
                                saleId: originalSale._id,
                                productId: product._id,
                                batchId: batch._id
                            }).session(session);
                            const soldFromBatch = saleAllocs
                                .filter(x => String(x.batchId) === String(batch._id))
                                .reduce((sum, x) => sum.plus(x.qty.toString()), new Decimal(0))
                                .plus(reconciled.reduce((sum, x) => sum.plus(x.qty.toString()), new Decimal(0)));

                            if (!soldFromBatch.gt(0)) {
                                throw new AppError(409, 'RETURN_BATCH_NOT_SOLD', 'The selected batch was not allocated to the original sale.');
                            }
                            const key = `${product._id}:${batch._id}`;
                            const prior = previouslyReturnedByBatch.get(key) || new Decimal(0);
                            const pending = pendingBatchReturns.get(key) || new Decimal(0);
                            const available = soldFromBatch.minus(prior).minus(pending);
                            if (remaining.gt(available)) {
                                throw new AppError(409, 'RETURN_BATCH_QUANTITY_EXCEEDED', 'Return quantity exceeds the quantity sold from this batch.');
                            }
                            candidates = [{ batchId: batch._id, qty: available.toString(), unitCost: batch.unitPurchaseCost }];
                        } else {
                            candidates = [{ batchId: batch._id, qty: remaining.toString(), unitCost: batch.unitPurchaseCost }];
                        }
                    } else if (originalSale) {
                        const allSaleAllocs = matchingSaleLines.flatMap(x => x.allocations || []).slice().reverse();
                        const reconciled = await OversellReconciliation.find({
                            shopId: ctx.shopId,
                            saleId: originalSale._id,
                            productId: product._id
                        }).sort({ createdAt: -1 }).session(session);

                        const combined = [
                            ...allSaleAllocs.map(a => ({ batchId: a.batchId, qty: a.qty, unitCost: a.unitCost })),
                            ...reconciled.map(x => ({ batchId: x.batchId, qty: x.qty, unitCost: x.unitCost }))
                        ];

                        // Aggregate per-batch sold qty while preserving reverse-allocation order
                        const byBatch = new Map();
                        for (const item of combined) {
                            const bId = String(item.batchId);
                            const prev = byBatch.get(bId);
                            byBatch.set(bId, {
                                batchId: item.batchId,
                                qty: (prev ? prev.qty : new Decimal(0)).plus(item.qty.toString()),
                                unitCost: item.unitCost
                            });
                        }

                        candidates = [...byBatch.values()]
                            .map(a => {
                                const key = `${product._id}:${a.batchId}`;
                                const prior = previouslyReturnedByBatch.get(key) || new Decimal(0);
                                const pending = pendingBatchReturns.get(key) || new Decimal(0);
                                return { ...a, qty: Decimal.max(0, a.qty.minus(prior).minus(pending)).toString() };
                            })
                            .filter(a => new Decimal(a.qty).gt(0));
                    }

                    if (!candidates.length && !originalSale) {
                        const latest = await InventoryBatch.findOne({ shopId: ctx.shopId, productId: product._id }).sort({ receivedAt: -1 }).session(session);
                        if (latest) candidates = [{ batchId: latest._id, qty: remaining.toString(), unitCost: latest.unitPurchaseCost }];
                    }

                    for (const candidate of candidates) {
                        if (!remaining.gt(0)) break;
                        const b = await InventoryBatch.findOne({ _id: candidate.batchId, shopId: ctx.shopId, productId: product._id }).session(session);
                        if (!b) continue;
                        const take = Decimal.min(remaining, new Decimal(candidate.qty.toString()));
                        if (!take.gt(0)) continue;
                        await InventoryBatch.updateOne({ _id: b._id, shopId: ctx.shopId }, { $inc: { remainingQty: dec(take) } }, { session });
                        const m = (await StockMovement.create([{
                            shopId: ctx.shopId,
                            productId: product._id,
                            batchId: b._id,
                            vendorId: b.vendorId,
                            movementType: 'RETURN',
                            qtyDelta: dec(take),
                            unitCost: b.unitPurchaseCost,
                            referenceType: 'CustomerReturn',
                            referenceId: ret._id,
                            operatorId: ctx.operatorId
                        }], { session }))[0];
                        allocations.push({ batchId: b._id, qty: dec(take), movementId: m._id });
                        const batchKey = `${product._id}:${b._id}`;
                        pendingBatchReturns.set(batchKey, (pendingBatchReturns.get(batchKey) || new Decimal(0)).plus(take));
                        if (!batch) batch = b;
                        movement = m;
                        remaining = remaining.minus(take);
                    }

                    if (remaining.gt(0)) {
                        throw new AppError(409, 'RETURN_ALLOCATION_EXCEEDED', 'Return quantity exceeds the original sale allocation and available target batch quantities.', {
                            unallocated: remaining.toString()
                        });
                    }
                } else {
                    batch = batch || await InventoryBatch.findOne({ shopId: ctx.shopId, productId: product._id }).sort({ receivedAt: -1 }).session(session);
                    movement = (await StockMovement.create([{
                        shopId: ctx.shopId,
                        productId: product._id,
                        batchId: batch?._id,
                        vendorId: batch?.vendorId,
                        movementType: line.disposition === 'EXPIRED' ? 'EXPIRY' : 'DAMAGE',
                        qtyDelta: dec(0),
                        unitCost: batch?.unitPurchaseCost,
                        referenceType: 'CustomerReturn',
                        referenceId: ret._id,
                        operatorId: ctx.operatorId,
                        notes: `Non-saleable customer return: ${line.disposition}`
                    }], { session }))[0];
                    await LossRecord.create([{
                        shopId: ctx.shopId,
                        type: line.disposition === 'EXPIRED' ? 'EXPIRY' : 'DAMAGE',
                        productId: product._id,
                        batchId: batch?._id,
                        vendorId: batch?.vendorId,
                        qty: dec(line.qty),
                        unitCost: batch?.unitPurchaseCost,
                        estimatedValue: batch?.unitPurchaseCost ? dec(new Decimal(line.qty).mul(batch.unitPurchaseCost.toString())) : undefined,
                        reason: `Non-saleable customer return: ${line.disposition}`,
                        occurredAt: data.returnedAt || new Date(),
                        operatorId: ctx.operatorId,
                        movementId: movement._id
                    }], { session });
                }

                lines.push({
                    productId: product._id,
                    qty: dec(line.qty),
                    disposition: line.disposition,
                    batchId: batch?._id,
                    movementId: movement?._id,
                    allocations
                });
            }

            ret.lines = lines;
            await ret.save({ session });
            await AuditLog.create([{
                shopId: ctx.shopId,
                operatorId: ctx.operatorId,
                requestId: ctx.requestId,
                action: 'RETURN_CREATED',
                resourceType: 'CustomerReturn',
                resourceId: ret._id,
                metadata: { lineCount: lines.length, refundAmount: data.refundAmount }
            }], { session });
        });
    } finally {
        await session.endSession();
    }
    return ret;
}

export async function listReturns(shopId, query = {}) {
    return CustomerReturn.find({ shopId })
        .populate('lines.productId', 'name internalCode')
        .sort({ returnedAt: -1 })
        .limit(Math.min(Number(query.limit) || 100, 500));
}