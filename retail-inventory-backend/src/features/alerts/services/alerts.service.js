import mongoose from 'mongoose';
import Decimal from 'decimal.js';
import { Alert } from '../models/alert.model.js';
import { Product } from '../../catalogue/models/product.model.js';
import { InventoryBatch } from '../../inventory/models/inventory.model.js';
import { Vendor } from '../../catalogue/models/vendor.model.js';
import { Category } from '../../catalogue/models/category.model.js';
import { AppError } from '../../../shared/utils/app-error.js';
import { AuditLog } from '../../auth/models/audit-log.model.js';

const dec = v => mongoose.Types.Decimal128.fromString(new Decimal(v?.toString?.() ?? v ?? 0).toString());
const expiryStart = () => new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())}T00:00:00+05:30`);
const saleableExpiry = () => ({ $or: [{ expiryDate: null }, { expiryDate: { $exists: false } }, { expiryDate: { $gte: expiryStart() } }] });

export async function evaluateAlerts(shopId) {
    const shopOid = new mongoose.Types.ObjectId(shopId);
    const [products, vendors, categories, stockRows] = await Promise.all([
        Product.find({ shopId, status: 'ACTIVE' }),
        Vendor.find({ shopId, status: 'ACTIVE' }),
        Category.find({ shopId, status: 'ACTIVE' }),
        InventoryBatch.aggregate([
            { $match: { shopId: shopOid, ...saleableExpiry() } },
            { $group: { _id: { productId: '$productId', vendorId: '$vendorId' }, qty: { $sum: '$remainingQty' } } }
        ])
    ]);

    const productQty = new Map();
    const vendorProductQty = new Map();
    for (const row of stockRows) {
        const pId = String(row._id.productId);
        const vId = String(row._id.vendorId);
        const qty = new Decimal(row.qty?.toString?.() || '0');
        productQty.set(pId, (productQty.get(pId) || new Decimal(0)).plus(qty));
        vendorProductQty.set(`${vId}:${pId}`, qty);
    }

    const output = [];
    const productById = new Map(products.map(p => [String(p._id), p]));

    // Product-level alerts
    for (const p of products) {
        const baseline = new Decimal(p.parLevelQty?.toString?.() || '0');
        if (!baseline.gt(0)) continue;
        const current = productQty.get(String(p._id)) || new Decimal(0);
        const threshold = baseline.mul('0.25');
        const existing = await Alert.findOne({ shopId, scope: 'PRODUCT', scopeId: p._id, status: { $in: ['OPEN', 'ACKNOWLEDGED'] } });
        if (current.lte(threshold)) {
            if (existing) {
                existing.currentQty = dec(current);
                existing.lastEvaluatedAt = new Date();
                await existing.save();
                output.push(existing);
            } else {
                output.push(await Alert.create({
                    shopId,
                    scope: 'PRODUCT',
                    scopeId: p._id,
                    productId: p._id,
                    title: `Low stock: ${p.name}`,
                    baseline: dec(baseline),
                    threshold: dec(threshold),
                    currentQty: dec(current),
                    lastEvaluatedAt: new Date()
                }));
            }
        } else if (existing) {
            existing.status = 'RESOLVED';
            existing.resolvedAt = new Date();
            existing.currentQty = dec(current);
            await existing.save();
            output.push(existing);
        }
    }

    // Vendor-attributed alerts
    const vendorById = new Map(vendors.map(v => [String(v._id), v]));
    for (const [key, current] of vendorProductQty.entries()) {
        const [vId, pId] = key.split(':');
        const vendor = vendorById.get(vId);
        const p = productById.get(pId);
        if (!vendor || !p?.parLevelQty) continue;
        const baseline = new Decimal(p.parLevelQty.toString());
        if (!baseline.gt(0)) continue;
        const threshold = baseline.mul('0.25');
        const existing = await Alert.findOne({ shopId, scope: 'VENDOR', vendorId: vendor._id, productId: p._id, status: { $in: ['OPEN', 'ACKNOWLEDGED'] } });
        if (current.lte(threshold) && !existing) {
            output.push(await Alert.create({
                shopId,
                scope: 'VENDOR',
                scopeId: p._id,
                title: `Low vendor stock: ${vendor.name} · ${p.name}`,
                vendorId: vendor._id,
                productId: p._id,
                baseline: dec(baseline),
                threshold: dec(threshold),
                currentQty: dec(current),
                lastEvaluatedAt: new Date()
            }));
        } else if (existing && current.gt(threshold)) {
            existing.status = 'RESOLVED';
            existing.resolvedAt = new Date();
            existing.currentQty = dec(current);
            await existing.save();
            output.push(existing);
        } else if (existing) {
            existing.currentQty = dec(current);
            existing.lastEvaluatedAt = new Date();
            await existing.save();
        }
    }

    // Section alerts based on percentage of SKUs below threshold
    for (const category of categories) {
        const group = products.filter(p => String(p.categoryId) === String(category._id) && p.parLevelQty && new Decimal(p.parLevelQty.toString()).gt(0));
        if (!group.length) continue;
        let low = 0;
        for (const p of group) {
            const q = productQty.get(String(p._id)) || new Decimal(0);
            if (q.lte(new Decimal(p.parLevelQty.toString()).mul('0.25'))) low++;
        }
        const pct = low / group.length;
        const scopeId = category._id;
        const existing = await Alert.findOne({ shopId, scope: 'SECTION', scopeId, status: { $in: ['OPEN', 'ACKNOWLEDGED'] } });
        if (pct > 0.25 && !existing) {
            output.push(await Alert.create({
                shopId,
                scope: 'SECTION',
                scopeId,
                categoryId: category._id,
                title: `Low stock across ${category.name}`,
                baseline: dec(group.length),
                threshold: dec(0.25),
                currentQty: dec(pct),
                lastEvaluatedAt: new Date()
            }));
        } else if (existing && pct <= 0.25) {
            existing.status = 'RESOLVED';
            existing.resolvedAt = new Date();
            existing.currentQty = dec(pct);
            await existing.save();
            output.push(existing);
        }
    }

    return output;
}

export async function listAlerts(shopId, query = {}) {
    return Alert.find({ shopId, ...(query.status ? { status: query.status } : {}) })
        .sort({ status: 1, updatedAt: -1 })
        .limit(Math.min(Number(query.limit) || 200, 500));
}

export async function acknowledgeAlert(ctx, id) {
    const alert = await Alert.findOne({ _id: id, shopId: ctx.shopId });
    if (!alert) throw new AppError(404, 'ALERT_NOT_FOUND', 'Alert not found.');
    if (alert.status === 'RESOLVED') throw new AppError(409, 'ALERT_RESOLVED', 'Resolved alerts cannot be acknowledged.');
    alert.status = 'ACKNOWLEDGED';
    alert.acknowledgedAt = new Date();
    await alert.save();
    await AuditLog.create({
        shopId: ctx.shopId,
        operatorId: ctx.operatorId,
        requestId: ctx.requestId,
        action: 'ALERT_ACKNOWLEDGED',
        resourceType: 'Alert',
        resourceId: alert._id,
        metadata: { scope: alert.scope }
    });
    return alert;
}