import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import Decimal from 'decimal.js';
import { ImportJob } from '../models/import-job.model.js';
import { Product } from '../../catalogue/models/product.model.js';
import { allocateAndDeduct, reconcileOutstandingOversells } from '../../inventory/services/inventory.service.js';
import { Sale } from '../../sales/models/sale.model.js';
import { AuditLog } from '../../auth/models/audit-log.model.js';
import { Vendor } from '../../catalogue/models/vendor.model.js';
import { Category } from '../../catalogue/models/category.model.js';
import { StockReceipt, InventoryBatch, StockMovement } from '../../inventory/models/inventory.model.js';
import { PriceHistory } from '../../catalogue/models/price-history.model.js';
import { ImportMappingProfile } from '../models/mapping-profile.model.js';
import { AppError } from '../../../shared/utils/app-error.js';

const codeOf = r => String(r.code ?? r.barcode ?? r.productCode ?? '').trim();

export async function uploadImport(ctx, { type = 'SALES', fileName = 'manual.json', buffer, rows, source, mapping }) {
    if (mapping?.profileId) {
        const profile = await ImportMappingProfile.findOne({ _id: mapping.profileId, shopId: ctx.shopId });
        if (!profile) throw new AppError(404, 'MAPPING_PROFILE_NOT_FOUND', 'Import mapping profile not found.');
        mapping = { ...mapping, columns: profile.columns.toObject?.() || profile.columns };
    }
    let normalizedRows = rows || [];
    if (mapping?.columns) {
        const m = mapping.columns;
        normalizedRows = normalizedRows.map(raw => ({
            ...raw,
            code: raw[m.code] ?? raw.code,
            qty: raw[m.qty] ?? raw.qty ?? raw.quantity,
            unitPrice: m.unitPrice ? raw[m.unitPrice] : raw.unitPrice,
            externalTxId: m.externalTxId ? raw[m.externalTxId] : raw.externalTxId ?? raw.transactionId,
            soldAt: m.soldAt ? raw[m.soldAt] : raw.soldAt,
            unitPurchaseCost: m.unitPurchaseCost ? raw[m.unitPurchaseCost] : raw.unitPurchaseCost ?? raw.purchaseCost,
            batchCode: m.batchCode ? raw[m.batchCode] : raw.batchCode,
            expiryDate: m.expiryDate ? raw[m.expiryDate] : raw.expiryDate,
            mrp: m.mrp ? raw[m.mrp] : raw.mrp
        }));
    }

    const payload = buffer || Buffer.from(JSON.stringify(normalizedRows));
    const checksum = createHash('sha256').update(payload).digest('hex');
    const existing = await ImportJob.findOne({ shopId: ctx.shopId, importType: type, fileChecksum: checksum });
    if (existing) {
        throw new AppError(409, 'DUPLICATE_IMPORT_FILE', 'This exact file has already been uploaded.', { jobId: existing._id, state: existing.state });
    }

    let job;
    try {
        job = await ImportJob.create({
            shopId: ctx.shopId,
            importType: type,
            fileName,
            fileChecksum: checksum,
            source,
            mapping,
            operatorId: ctx.operatorId,
            rows: normalizedRows.map((raw, i) => ({
                rowNumber: i + 1,
                externalTxId: raw.externalTxId || raw.transactionId,
                code: codeOf(raw),
                qty: String(raw.qty ?? raw.quantity ?? ''),
                unitPrice: raw.unitPrice == null ? undefined : String(raw.unitPrice),
                status: 'ACCEPTED',
                raw
            }))
        });
    } catch (e) {
        if (e.code === 11000) throw new AppError(409, 'DUPLICATE_IMPORT_FILE', 'This exact file has already been uploaded.');
        throw e;
    }

    await AuditLog.create({
        shopId: ctx.shopId,
        operatorId: ctx.operatorId,
        requestId: ctx.requestId,
        action: 'IMPORT_UPLOADED',
        resourceType: 'ImportJob',
        resourceId: job._id,
        metadata: { importType: type, fileName, fileChecksum: checksum, rows: normalizedRows.length }
    });
    return job;
}

export async function previewImport(ctx, jobId) {
    const job = await ImportJob.findOne({ _id: jobId, shopId: ctx.shopId });
    if (!job) throw new AppError(404, 'IMPORT_NOT_FOUND', 'Import job not found.');
    if (job.state === 'COMMITTED') return job;

    const codes = [...new Set(job.rows.map(r => r.code).filter(Boolean))];
    const products = await Product.find({
        shopId: ctx.shopId,
        status: 'ACTIVE',
        $or: [{ internalCode: { $in: codes } }, { manufacturerBarcode: { $in: codes } }]
    });

    let accepted = 0, rejected = 0, duplicates = 0, unresolved = 0;
    for (const row of job.rows) {
        const raw = row.raw || {};
        const code = codeOf(raw);
        const matches = products.filter(p => p.internalCode === code || p.manufacturerBarcode === code);
        const q = Number(raw.qty ?? raw.quantity);
        if (
            !code ||
            !Number.isFinite(q) ||
            q <= 0 ||
            (job.importType === 'OPENING_STOCK' && (!Number.isFinite(Number(raw.unitPurchaseCost ?? raw.purchaseCost)) || Number(raw.unitPurchaseCost ?? raw.purchaseCost) < 0))
        ) {
            row.status = 'REJECTED';
            row.errorReason = 'Missing product code, invalid positive quantity, or invalid purchase cost.';
            rejected++;
            continue;
        }
        if (matches.length !== 1) {
            row.status = 'UNRESOLVED';
            row.errorReason = matches.length ? 'Ambiguous product code.' : 'Unknown product code.';
            unresolved++;
            continue;
        }
        const external = String(row.externalTxId || '');
        if (external) {
            const prior = await Sale.exists({ shopId: ctx.shopId, externalTxId: external });
            if (prior) {
                row.status = 'DUPLICATE';
                row.errorReason = 'External transaction ID has already been imported.';
                duplicates++;
                continue;
            }
        }
        row.status = 'ACCEPTED';
        row.productId = matches[0]._id;
        row.qty = String(q);
        accepted++;
    }

    job.state = 'PREVIEW_READY';
    job.summary = { total: job.rows.length, accepted, rejected, duplicates, unresolved };
    await job.save();
    return job;
}

export async function commitImport(ctx, jobId) {
    const job = await ImportJob.findOne({ _id: jobId, shopId: ctx.shopId });
    if (!job) throw new AppError(404, 'IMPORT_NOT_FOUND', 'Import job not found.');
    if (job.state !== 'PREVIEW_READY') throw new AppError(409, 'IMPORT_NOT_READY', 'Import must be previewed before commit.');

    const session = await mongoose.startSession();
    let committed = 0;
    try {
        await session.withTransaction(async () => {
            job.state = 'COMMITTING';
            await job.save({ session });
            const valid = job.rows.filter(r => r.status === 'ACCEPTED');

            if (job.importType === 'SALES') {
                const groups = new Map();
                for (const row of valid) {
                    const key = row.externalTxId || `row-${row.rowNumber}`;
                    if (!groups.has(key)) groups.set(key, []);
                    groups.get(key).push(row);
                }
                for (const [externalTxId, rows] of groups) {
                    const sale = (await Sale.create([{
                        shopId: ctx.shopId,
                        source: 'IMPORT',
                        soldAt: rows[0].raw?.soldAt || new Date(),
                        externalTxId: externalTxId.startsWith('row-') ? undefined : externalTxId,
                        operatorId: ctx.operatorId,
                        lines: []
                    }], { session }))[0];

                    const lines = [];
                    let subtotal = new Decimal(0);
                    let priced = 0;
                    for (const row of rows) {
                        const allocation = await allocateAndDeduct({
                            ctx,
                            productId: row.productId,
                            quantity: row.qty,
                            session,
                            referenceType: 'Sale',
                            referenceId: sale._id,
                            allowOversell: true,
                            soldAt: rows[0].raw?.soldAt || new Date()
                        });
                        const unitPrice = row.unitPrice ? new Decimal(String(row.unitPrice)) : null;
                        if (unitPrice) {
                            subtotal = subtotal.plus(new Decimal(row.qty).mul(unitPrice));
                            priced++;
                        }
                        lines.push({
                            productId: row.productId,
                            qty: mongoose.Types.Decimal128.fromString(String(row.qty)),
                            unitPrice: unitPrice ? mongoose.Types.Decimal128.fromString(unitPrice.toString()) : undefined,
                            allocations: allocation.allocations,
                            movementIds: allocation.movementIds
                        });
                        row.status = 'COMMITTED';
                        committed++;
                    }
                    sale.lines = lines;
                    if (priced === lines.length) {
                        sale.subtotal = mongoose.Types.Decimal128.fromString(subtotal.toString());
                        sale.totalAmount = sale.subtotal;
                    }
                    await sale.save({ session });
                }
            } else if (job.importType === 'OPENING_STOCK') {
                const vendorId = job.mapping?.vendorId || job.rows.find(r => r.raw?.vendorId)?.raw.vendorId;
                if (!vendorId || !(await Vendor.exists({ _id: vendorId, shopId: ctx.shopId }).session(session))) {
                    throw new AppError(400, 'IMPORT_VENDOR_REQUIRED', 'A valid vendorId is required in the import mapping.');
                }
                const receipt = (await StockReceipt.create([{
                    shopId: ctx.shopId,
                    vendorId,
                    receiptDate: new Date(),
                    source: 'OPENING_STOCK',
                    reference: job.fileName,
                    operatorId: ctx.operatorId,
                    lines: []
                }], { session }))[0];

                const receiptLines = [];
                for (const row of valid) {
                    const raw = row.raw || {};
                    const qty = new Decimal(row.qty);
                    const cost = new Decimal(raw.unitPurchaseCost ?? raw.purchaseCost);
                    const product = await Product.findOne({ _id: row.productId, shopId: ctx.shopId }).session(session);
                    const category = product?.categoryId ? await Category.findOne({ _id: product.categoryId, shopId: ctx.shopId }).session(session) : null;
                    if (category?.requiresExpiry && !raw.expiryDate) {
                        throw new AppError(400, 'EXPIRY_REQUIRED', `Expiry date is required for ${product.name}.`);
                    }
                    const batch = (await InventoryBatch.create([{
                        shopId: ctx.shopId,
                        productId: product._id,
                        vendorId,
                        receiptId: receipt._id,
                        batchCode: raw.batchCode,
                        manufactureDate: raw.manufactureDate,
                        expiryDate: raw.expiryDate,
                        unitPurchaseCost: mongoose.Types.Decimal128.fromString(cost.toString()),
                        mrp: raw.mrp ? mongoose.Types.Decimal128.fromString(String(raw.mrp)) : undefined,
                        taxInclusive: raw.taxInclusive !== false,
                        initialQty: mongoose.Types.Decimal128.fromString(qty.toString()),
                        remainingQty: mongoose.Types.Decimal128.fromString(qty.toString()),
                        receivedAt: new Date()
                    }], { session }))[0];

                    const movement = (await StockMovement.create([{
                        shopId: ctx.shopId,
                        productId: product._id,
                        batchId: batch._id,
                        vendorId,
                        movementType: 'RECEIPT',
                        qtyDelta: mongoose.Types.Decimal128.fromString(qty.toString()),
                        unitCost: batch.unitPurchaseCost,
                        referenceType: 'StockReceipt',
                        referenceId: receipt._id,
                        operatorId: ctx.operatorId
                    }], { session }))[0];

                    await reconcileOutstandingOversells(ctx, batch, qty, cost, session);

                    const activePrice = await PriceHistory.findOne({
                        shopId: ctx.shopId,
                        productId: product._id,
                        vendorId,
                        priceType: 'PURCHASE',
                        effectiveTo: null
                    }).sort({ effectiveFrom: -1 }).session(session);

                    if (!activePrice || !new Decimal(activePrice.unitPrice.toString()).eq(cost)) {
                        if (activePrice) await PriceHistory.updateOne({ _id: activePrice._id }, { $set: { effectiveTo: new Date() } }, { session });
                        await PriceHistory.create([{
                            shopId: ctx.shopId,
                            productId: product._id,
                            vendorId,
                            priceType: 'PURCHASE',
                            unitPrice: mongoose.Types.Decimal128.fromString(cost.toString()),
                            taxInclusive: raw.taxInclusive !== false,
                            effectiveFrom: new Date()
                        }], { session });
                    }

                    receiptLines.push({ productId: product._id, qty: batch.initialQty, unitPurchaseCost: batch.unitPurchaseCost, batchId: batch._id, movementId: movement._id });
                    row.status = 'COMMITTED';
                    committed++;
                }
                receipt.lines = receiptLines;
                await receipt.save({ session });
            }

            job.state = 'COMMITTED';
            job.committedAt = new Date();
            job.summary = { ...job.summary, committed };
            await job.save({ session });
            await AuditLog.create([{
                shopId: ctx.shopId,
                operatorId: ctx.operatorId,
                requestId: ctx.requestId,
                action: 'IMPORT_COMMITTED',
                resourceType: 'ImportJob',
                resourceId: job._id,
                metadata: { importType: job.importType, committed }
            }], { session });
        });
        return job;
    } catch (e) {
        job.state = 'FAILED';
        job.summary = { ...job.summary, committed: 0 };
        for (const row of job.rows) if (row.status === 'COMMITTED') row.status = 'ACCEPTED';
        await job.save().catch(() => { });
        throw e;
    } finally {
        await session.endSession();
    }
}

export async function getImport(ctx, jobId) {
    const job = await ImportJob.findOne({ _id: jobId, shopId: ctx.shopId });
    if (!job) throw new AppError(404, 'IMPORT_NOT_FOUND', 'Import job not found.');
    return job;
}

export async function listMappingProfiles(shopId) {
    return ImportMappingProfile.find({ shopId }).sort({ name: 1 });
}

export async function createMappingProfile(ctx, data) {
    const profile = await ImportMappingProfile.create({ ...data, shopId: ctx.shopId, operatorId: ctx.operatorId });
    await AuditLog.create({
        shopId: ctx.shopId,
        operatorId: ctx.operatorId,
        requestId: ctx.requestId,
        action: 'IMPORT_MAPPING_CREATED',
        resourceType: 'ImportMappingProfile',
        resourceId: profile._id,
        metadata: { name: profile.name, source: profile.source }
    });
    return profile;
}

export async function resolveImportRow(ctx, jobId, rowNumber, productId) {
    const session = await mongoose.startSession();
    let job;
    try {
        await session.withTransaction(async () => {
            job = await ImportJob.findOne({ _id: jobId, shopId: ctx.shopId }).session(session);
            if (!job) throw new AppError(404, 'IMPORT_NOT_FOUND', 'Import job not found.');
            if (['COMMITTED', 'COMMITTING'].includes(job.state)) throw new AppError(409, 'IMPORT_LOCKED', 'Committed or committing imports cannot be edited.');
            const row = job.rows.find(x => x.rowNumber === Number(rowNumber));
            if (!row) throw new AppError(404, 'IMPORT_ROW_NOT_FOUND', 'Import row not found.');
            const product = await Product.findOne({ _id: productId, shopId: ctx.shopId, status: 'ACTIVE' }).session(session);
            if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Selected product not found.');
            row.productId = product._id;
            row.status = 'ACCEPTED';
            row.errorReason = undefined;
            const counts = { accepted: 0, rejected: 0, duplicates: 0, unresolved: 0 };
            for (const item of job.rows) {
                if (item.status === 'ACCEPTED') counts.accepted++;
                else if (item.status === 'REJECTED') counts.rejected++;
                else if (item.status === 'DUPLICATE') counts.duplicates++;
                else if (item.status === 'UNRESOLVED') counts.unresolved++;
            }
            job.summary = { total: job.rows.length, ...counts };
            job.state = 'PREVIEW_READY';
            await job.save({ session });
            await AuditLog.create([{
                shopId: ctx.shopId,
                operatorId: ctx.operatorId,
                requestId: ctx.requestId,
                action: 'IMPORT_ROW_RESOLVED',
                resourceType: 'ImportJob',
                resourceId: job._id,
                metadata: { rowNumber: Number(rowNumber), productId: product._id }
            }], { session });
        });
    } finally {
        await session.endSession();
    }
    return job;
}

export async function reprocessFailedImport(ctx, jobId) {
    const job = await ImportJob.findOne({ _id: jobId, shopId: ctx.shopId });
    if (!job) throw new AppError(404, 'IMPORT_NOT_FOUND', 'Import job not found.');
    if (job.state !== 'FAILED') throw new AppError(409, 'IMPORT_NOT_FAILED', 'Only a failed, rolled-back import can be reprocessed.');
    for (const row of job.rows) if (row.status === 'COMMITTED') row.status = 'ACCEPTED';
    job.state = 'PREVIEW_READY';
    job.committedAt = undefined;
    const accepted = job.rows.filter(x => x.status === 'ACCEPTED').length;
    job.summary = { ...(job.summary || {}), accepted, committed: 0 };
    await job.save();
    await AuditLog.create({
        shopId: ctx.shopId,
        operatorId: ctx.operatorId,
        requestId: ctx.requestId,
        action: 'IMPORT_REPROCESS_REQUESTED',
        resourceType: 'ImportJob',
        resourceId: job._id,
        metadata: { acceptedRows: accepted }
    });
    return job;
}