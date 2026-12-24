import mongoose from 'mongoose';
import Decimal from 'decimal.js';
import { Sale } from '../models/sale.model.js';
import { Product } from '../../catalogue/models/product.model.js';
import { PriceHistory } from '../../catalogue/models/price-history.model.js';
import { allocateAndDeduct } from '../../inventory/services/inventory.service.js';
import { StockMovement, InventoryBatch } from '../../inventory/models/inventory.model.js';
import { OversellReconciliation } from '../../inventory/models/oversell-reconciliation.model.js';
import { AuditLog } from '../../auth/models/audit-log.model.js';
import { AppError } from '../../../shared/utils/app-error.js';

const dec = v => mongoose.Types.Decimal128.fromString(new Decimal(v?.toString?.() ?? v ?? 0).toString());

export async function createSale(ctx, data, { allowOversell = false, source = 'MANUAL' } = {}) {
  const session = await mongoose.startSession();
  let sale;
  try {
    await session.withTransaction(async () => {
      sale = (await Sale.create([{
        shopId: ctx.shopId,
        source,
        soldAt: data.soldAt || new Date(),
        externalTxId: data.externalTxId,
        subtotal: data.subtotal == null ? undefined : dec(data.subtotal),
        discountAmount: data.discountAmount == null ? undefined : dec(data.discountAmount),
        totalAmount: data.totalAmount == null ? undefined : dec(data.totalAmount),
        operatorId: ctx.operatorId,
        lines: []
      }], { session }))[0];

      const lines = [];
      let computedSubtotal = new Decimal(0);
      let pricedLines = 0;

      for (const line of data.lines) {
        const product = await Product.findOne({ _id: line.productId, shopId: ctx.shopId, status: 'ACTIVE' }).session(session);
        if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'A sale line references an unavailable product.');
        const allocation = await allocateAndDeduct({
          ctx,
          productId: product._id,
          quantity: line.qty,
          session,
          referenceType: 'Sale',
          referenceId: sale._id,
          allowOversell,
          soldAt: data.soldAt || new Date(),
          preferredBatchId: line.batchId
        });
        const currentPrice = line.unitPrice == null
          ? await PriceHistory.findOne({ shopId: ctx.shopId, productId: product._id, priceType: 'SELLING', effectiveTo: null }).sort({ effectiveFrom: -1 }).session(session)
          : null;
        const effectivePrice = line.unitPrice == null ? currentPrice?.unitPrice : dec(line.unitPrice);
        const lineDiscount = new Decimal(line.discountAmount || 0);
        if (lineDiscount.isNegative()) throw new AppError(400, 'INVALID_DISCOUNT', 'Line discount cannot be negative.');
        if (effectivePrice != null) {
          const gross = new Decimal(line.qty).mul(effectivePrice.toString());
          if (lineDiscount.gt(gross)) throw new AppError(400, 'DISCOUNT_EXCEEDS_LINE_VALUE', 'Line discount cannot exceed the line selling value.');
          computedSubtotal = computedSubtotal.plus(gross.minus(lineDiscount));
          pricedLines++;
        }
        lines.push({
          productId: product._id,
          qty: dec(line.qty),
          unitPrice: effectivePrice,
          discountAmount: line.discountAmount == null ? undefined : dec(line.discountAmount),
          allocations: allocation.allocations,
          movementIds: allocation.movementIds
        });
      }

      if (data.subtotal == null && pricedLines === lines.length) sale.subtotal = dec(computedSubtotal);
      if (data.totalAmount == null && pricedLines === lines.length) sale.totalAmount = dec(computedSubtotal.minus(data.discountAmount || 0));
      sale.lines = lines;
      await sale.save({ session });
      await AuditLog.create([{
        shopId: ctx.shopId,
        operatorId: ctx.operatorId,
        requestId: ctx.requestId,
        action: 'SALE_CREATED',
        resourceType: 'Sale',
        resourceId: sale._id,
        metadata: { source, lines: lines.length }
      }], { session });
    });
  } finally {
    await session.endSession();
  }
  return sale;
}

export async function listSales(shopId, query = {}) {
  return Sale.find({
    shopId,
    ...(query.source ? { source: query.source } : {}),
    ...(query.status ? { status: query.status } : {})
  })
    .populate('lines.productId', 'name internalCode baseUom')
    .sort({ soldAt: -1 })
    .limit(Math.min(Number(query.limit) || 100, 500));
}

export async function reverseSale(ctx, saleId, reason) {
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const sale = await Sale.findOne({ _id: saleId, shopId: ctx.shopId }).session(session);
      if (!sale) throw new AppError(404, 'SALE_NOT_FOUND', 'Sale not found.');
      if (sale.status === 'REVERSED') throw new AppError(409, 'SALE_ALREADY_REVERSED', 'Sale has already been reversed.');

      for (const line of sale.lines) {
        for (const a of line.allocations || []) {
          const batch = await InventoryBatch.findOne({ _id: a.batchId, shopId: ctx.shopId }).session(session);
          if (!batch) throw new AppError(409, 'BATCH_NOT_FOUND', 'A batch from the original sale no longer exists.');
          await InventoryBatch.updateOne({ _id: batch._id, shopId: ctx.shopId }, { $inc: { remainingQty: dec(a.qty) } }, { session });
          await StockMovement.create([{
            shopId: ctx.shopId,
            productId: line.productId,
            batchId: batch._id,
            vendorId: batch.vendorId,
            movementType: 'REVERSAL',
            qtyDelta: dec(a.qty),
            unitCost: a.unitCost || batch.unitPurchaseCost,
            referenceType: 'SaleReversal',
            referenceId: sale._id,
            operatorId: ctx.operatorId,
            notes: reason
          }], { session });
        }
      }

      const unallocated = await StockMovement.find({
        shopId: ctx.shopId,
        referenceType: 'Sale',
        referenceId: sale._id,
        movementType: 'UNALLOCATED_OVERSELL'
      }).session(session);

      for (const movement of unallocated) {
        const reconciliations = await OversellReconciliation.find({
          shopId: ctx.shopId,
          originalMovementId: movement._id
        }).session(session);

        for (const allocation of reconciliations) {
          await InventoryBatch.updateOne(
            { _id: allocation.batchId, shopId: ctx.shopId },
            { $inc: { remainingQty: dec(allocation.qty) } },
            { session }
          );
          await StockMovement.create([{
            shopId: ctx.shopId,
            productId: movement.productId,
            batchId: allocation.batchId,
            movementType: 'REVERSAL',
            qtyDelta: dec(allocation.qty),
            unitCost: allocation.unitCost,
            referenceType: 'SaleReversal',
            referenceId: sale._id,
            operatorId: ctx.operatorId,
            notes: reason
          }], { session });
        }

        const reconciledQty = reconciliations.reduce(
          (sum, a) => sum.plus(new Decimal(a.qty.toString())),
          new Decimal(0)
        );
        const unallocatedQty = new Decimal(movement.qtyDelta.toString()).abs().minus(reconciledQty);
        if (unallocatedQty.gt(0)) {
          await StockMovement.create([{
            shopId: ctx.shopId,
            productId: movement.productId,
            batchId: null,
            movementType: 'REVERSAL',
            qtyDelta: dec(unallocatedQty),
            referenceType: 'SaleReversal',
            referenceId: sale._id,
            operatorId: ctx.operatorId,
            notes: reason
          }], { session });
        }
      }

      sale.status = 'REVERSED';
      await sale.save({ session });
      await AuditLog.create([{
        shopId: ctx.shopId,
        operatorId: ctx.operatorId,
        requestId: ctx.requestId,
        action: 'SALE_REVERSED',
        resourceType: 'Sale',
        resourceId: sale._id,
        metadata: { reason }
      }], { session });
      result = sale;
    });
  } finally {
    await session.endSession();
  }
  return result;
}