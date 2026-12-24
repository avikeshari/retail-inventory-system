import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

const decVal = v => (v && typeof v === 'object' && '$numberDecimal' in v ? v.$numberDecimal : String(v ?? ''));
const daysFromNow = days => new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
const idem = () => ({ 'Idempotency-Key': randomUUID() });

let replSet;
let app;
let agentA;
let agentB;
let vendorA;

before(async () => {
    replSet = await MongoMemoryReplSet.create({
        replSet: { count: 1, storageEngine: 'wiredTiger' }
    });

    // Set test env before dynamically importing app/env modules
    process.env.NODE_ENV = 'test';
    process.env.MONGODB_URI = replSet.getUri('retail_inventory_test');
    process.env.JWT_SECRET = 'test-jwt-secret-key-at-least-32-characters-long';
    process.env.EMAIL_OUTBOX_ENCRYPTION_KEY = 'a'.repeat(64);
    process.env.EMAIL_DELIVERY_ENABLED = 'false';
    process.env.BCRYPT_ROUNDS = '10';
    process.env.LOG_LEVEL = 'error'; // avoids enum failure if env.js disallows 'silent'
    process.env.API_PREFIX = '/api/v1';


    await mongoose.connect(process.env.MONGODB_URI);
    ({ app } = await import('../src/app.js'));

    // Ensure all unique/partial/TTL indexes are built before running tests
    await Promise.all(Object.values(mongoose.models).map(m => m.createIndexes()));

    agentA = request.agent(app);
    agentB = request.agent(app);

    const regA = await agentA.post('/api/v1/auth/register').send({
        shopName: 'Shop Alpha',
        name: 'Alice Owner',
        email: 'alice@shopalpha.test',
        password: 'StrongPassword123'
    });
    assert.equal(regA.status, 201, `Shop A register failed: ${JSON.stringify(regA.body)}`);

    const regB = await agentB.post('/api/v1/auth/register').send({
        shopName: 'Shop Beta',
        name: 'Bob Owner',
        email: 'bob@shopbeta.test',
        password: 'StrongPassword123'
    });
    assert.equal(regB.status, 201, `Shop B register failed: ${JSON.stringify(regB.body)}`);

    const vRes = await agentA.post('/api/v1/vendors').set(idem()).send({ name: 'Primary Distributor' });
    assert.equal(vRes.status, 201);
    vendorA = vRes.body.data;
});

after(async () => {
    await mongoose.disconnect();
    if (replSet) await replSet.stop();
});

async function createProduct(agent, overrides = {}) {
    const res = await agent.post('/api/v1/products').set(idem()).send({
        name: `Product ${randomUUID().slice(0, 8)}`,
        baseUom: 'PCS',
        ...overrides
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
}

async function receiveStock(agent, vendorId, lines, extra = {}) {
    const res = await agent.post('/api/v1/receipts').set(idem()).send({ vendorId, lines, ...extra });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
}

describe('Idempotency & Error Handling Regressions', () => {
    test('replays completed writes, rejects payload mismatch, and releases key after 4xx error', async () => {
        const key = randomUUID();
        const first = await agentA
            .post('/api/v1/categories')
            .set('Idempotency-Key', key)
            .send({ name: 'Beverages' });
        assert.equal(first.status, 201);

        const replay = await agentA
            .post('/api/v1/categories')
            .set('Idempotency-Key', key)
            .send({ name: 'Beverages' });
        assert.equal(replay.status, 201);
        assert.equal(replay.headers['idempotency-replayed'], 'true');
        assert.equal(replay.body.data._id, first.body.data._id);

        const mismatch = await agentA
            .post('/api/v1/categories')
            .set('Idempotency-Key', key)
            .send({ name: 'Snacks' });
        assert.equal(mismatch.status, 409);
        assert.equal(mismatch.body.error.code, 'IDEMPOTENCY_PAYLOAD_MISMATCH');

        // Failed write releases reservation so retry with valid payload succeeds
        const retryKey = randomUUID();
        const bad = await agentA
            .post('/api/v1/categories')
            .set('Idempotency-Key', retryKey)
            .send({ name: 'X' }); // fails min(2)
        assert.equal(bad.status, 400);

        const fixed = await agentA
            .post('/api/v1/categories')
            .set('Idempotency-Key', retryKey)
            .send({ name: 'Dairy' });
        assert.equal(fixed.status, 201);
    });

    test('returns 400 instead of 500 for invalid ObjectId query params on /inventory', async () => {
        const res = await agentA.get('/api/v1/inventory?productId=not-a-valid-id');
        assert.equal(res.status, 400);
    });
});

describe('1. Tenant Isolation', () => {
    test('Shop B cannot read, sell, return, or adjust Shop A records', async () => {
        const prodA = await createProduct(agentA, { name: 'Isolated Tea', manufacturerBarcode: '8900000000001' });
        const receiptA = await receiveStock(agentA, vendorA._id, [
            { productId: prodA._id, qty: '10', unitPurchaseCost: '50' }
        ]);
        const batchId = receiptA.lines[0].batchId;

        const listB = await agentB.get('/api/v1/products');
        assert.equal(listB.status, 200);
        assert.equal(listB.body.data.items.some(p => p._id === prodA._id), false);

        const batchB = await agentB.get(`/api/v1/inventory/batches/${batchId}`);
        assert.equal(batchB.status, 404);

        const sellB = await agentB.post('/api/v1/sales').set(idem()).send({
            lines: [{ productId: prodA._id, qty: '1' }]
        });
        assert.equal(sellB.status, 404);

        const lossB = await agentB.post('/api/v1/losses').set(idem()).send({
            type: 'DAMAGE', productId: prodA._id, qty: '1', reason: 'Cross-tenant attempt'
        });
        assert.equal(lossB.status, 404);
    });
});

describe('2 & 3. Repeated Receipts & Dual Identifiers', () => {
    test('creates separate vendor batches and enforces unique barcodes', async () => {
        const vendor2 = (await agentA.post('/api/v1/vendors').set(idem()).send({ name: 'Second Supplier' })).body.data;
        const prod = await createProduct(agentA, { name: 'Basmati Rice', baseUom: 'G', manufacturerBarcode: '8901234500002' });

        // Duplicate barcode rejected
        const dup = await agentA.post('/api/v1/products').set(idem()).send({
            name: 'Duplicate Rice', baseUom: 'G', manufacturerBarcode: '8901234500002'
        });
        assert.equal(dup.status, 409);

        // Dual identifier lookup
        const byBarcode = await agentA.get('/api/v1/products/lookup?code=8901234500002');
        const bySku = await agentA.get(`/api/v1/products/lookup?code=${prod.internalCode}`);
        assert.equal(byBarcode.body.data._id, prod._id);
        assert.equal(bySku.body.data._id, prod._id);

        // Two receipts from different vendors at different costs
        await receiveStock(agentA, vendorA._id, [{ productId: prod._id, qty: '1000', unitPurchaseCost: '0.10' }]);
        await receiveStock(agentA, vendor2._id, [{ productId: prod._id, qty: '2000', unitPurchaseCost: '0.12' }]);

        const inv = await agentA.get(`/api/v1/inventory?productId=${prod._id}`);
        assert.equal(inv.body.data.batches.length, 2);
        assert.equal(decVal(inv.body.data.byProduct[0].qty), '3000');
    });
});

describe('4 & 5. FEFO/FIFO Allocation, Expiry Protection, Manual Batch & Oversell Block', () => {
    test('consumes earliest-expiry first, skips expired stock, and hard-blocks oversell', async () => {
        const prod = await createProduct(agentA, { name: 'Fresh Milk', baseUom: 'ML' });

        // Expired batch (received 10 days ago, expired 2 days ago)
        const expReceipt = await receiveStock(
            agentA,
            vendorA._id,
            [{ productId: prod._id, qty: '500', unitPurchaseCost: '0.05', batchCode: 'EXPIRED', expiryDate: daysFromNow(-2) }],
            { receiptDate: daysFromNow(-10) }
        );
        // Later expiry batch
        const lateReceipt = await receiveStock(agentA, vendorA._id, [
            { productId: prod._id, qty: '500', unitPurchaseCost: '0.06', batchCode: 'LATE', expiryDate: daysFromNow(30) }
        ]);
        // Earlier expiry batch
        const earlyReceipt = await receiveStock(agentA, vendorA._id, [
            { productId: prod._id, qty: '500', unitPurchaseCost: '0.07', batchCode: 'EARLY', expiryDate: daysFromNow(5) }
        ]);
        // Non-expiring batch
        const nonExpReceipt = await receiveStock(agentA, vendorA._id, [
            { productId: prod._id, qty: '500', unitPurchaseCost: '0.04', batchCode: 'NOEXP' }
        ]);

        // Sell 700 -> should consume all 500 of EARLY + 200 of LATE (never EXPIRED, not NOEXP yet)
        const sale = await agentA.post('/api/v1/sales').set(idem()).send({
            lines: [{ productId: prod._id, qty: '700' }]
        });
        assert.equal(sale.status, 201);
        const allocs = sale.body.data.lines[0].allocations;
        assert.equal(allocs.length, 2);
        assert.equal(allocs[0].batchId, earlyReceipt.lines[0].batchId);
        assert.equal(decVal(allocs[0].qty), '500');
        assert.equal(allocs[1].batchId, lateReceipt.lines[0].batchId);
        assert.equal(decVal(allocs[1].qty), '200');

        // Manual batch selection of expired batch is rejected
        const badBatchSale = await agentA.post('/api/v1/sales').set(idem()).send({
            lines: [{ productId: prod._id, batchId: expReceipt.lines[0].batchId, qty: '100' }]
        });
        assert.equal(badBatchSale.status, 409);
        assert.equal(badBatchSale.body.error.code, 'BATCH_NOT_SELLABLE');

        // Manual batch selection of non-expiring batch succeeds
        const manualSale = await agentA.post('/api/v1/sales').set(idem()).send({
            lines: [{ productId: prod._id, batchId: nonExpReceipt.lines[0].batchId, qty: '100' }]
        });
        assert.equal(manualSale.status, 201);
        assert.equal(manualSale.body.data.lines[0].allocations[0].batchId, nonExpReceipt.lines[0].batchId);

        // Remaining saleable stock is 300 (LATE) + 400 (NOEXP) = 700; requesting 800 hard-blocks
        const oversell = await agentA.post('/api/v1/sales').set(idem()).send({
            lines: [{ productId: prod._id, qty: '800' }]
        });
        assert.equal(oversell.status, 409);
        assert.equal(oversell.body.error.code, 'INSUFFICIENT_STOCK');
    });
});

describe('6, 7, 8, 9 & 10. Bulk Imports, Row Resolution, Oversell Reconciliation & Sale Reversal', () => {
    test('handles duplicate checksums, multi-line tx grouping, unresolved resolution, oversell reconciliation, and reversal', async () => {
        const prod = await createProduct(agentA, { name: 'Import Biscuit', manufacturerBarcode: '8901111222233' });
        await receiveStock(agentA, vendorA._id, [{ productId: prod._id, qty: '3', unitPurchaseCost: '10' }]);

        // 6. Duplicate file upload rejected via SHA-256
        const csv1 = Buffer.from(
            `externalTxId,soldAt,code,qty,unitPrice\r\nTX-GRP-1,2026-12-20,8901111222233,1,15\r\nTX-GRP-1,2026-12-20,8901111222233,1,15\r\n`
        );
        const up1 = await agentA.post('/api/v1/imports/sales/upload').set(idem()).attach('file', csv1, 'sales1.csv');
        assert.equal(up1.status, 201);

        const upDup = await agentA.post('/api/v1/imports/sales/upload').set(idem()).attach('file', csv1, 'sales1.csv');
        assert.equal(upDup.status, 409);
        assert.equal(upDup.body.error.code, 'DUPLICATE_IMPORT_FILE');

        // 7. Preview & commit multi-line transaction -> creates ONE sale with 2 lines
        const prev1 = await agentA.get(`/api/v1/imports/${up1.body.data._id}/preview`);
        assert.equal(prev1.body.data.summary.accepted, 2);
        const com1 = await agentA.post(`/api/v1/imports/${up1.body.data._id}/commit`).set(idem()).send({});
        assert.equal(com1.status, 200);
        assert.equal(com1.body.data.state, 'COMMITTED');

        // Re-importing same externalTxId in a new JSON upload marks row as DUPLICATE (also tests JSON rows regression)
        const jsonUp = await agentA.post('/api/v1/imports/sales/upload').set(idem()).send({
            rows: [
                { externalTxId: 'TX-GRP-1', code: '8901111222233', qty: '1', unitPrice: '15' },
                { externalTxId: 'TX-OVERSELL-1', code: 'UNKNOWN-CODE-XYZ', qty: '5', unitPrice: '15' }
            ]
        });
        assert.equal(jsonUp.status, 201);

        // 8. Preview flags duplicate + unresolved; resolve unresolved row to prod
        const prev2 = await agentA.get(`/api/v1/imports/${jsonUp.body.data._id}/preview`);
        assert.equal(prev2.body.data.summary.duplicates, 1);
        assert.equal(prev2.body.data.summary.unresolved, 1);

        const resolved = await agentA
            .post(`/api/v1/imports/${jsonUp.body.data._id}/rows/2/resolve`)
            .set(idem())
            .send({ productId: prod._id });
        assert.equal(resolved.status, 200);
        assert.equal(resolved.body.data.summary.accepted, 1);
        assert.equal(resolved.body.data.summary.unresolved, 0);

        // 9. Commit creates soft oversell (stock=1, sold=5 -> 4 unallocated oversell)
        const com2 = await agentA.post(`/api/v1/imports/${jsonUp.body.data._id}/commit`).set(idem()).send({});
        assert.equal(com2.status, 200);

        const oversellsBefore = await agentA.get('/api/v1/reports/oversells');
        const exBefore = oversellsBefore.body.data.find(x => x.externalTxId === 'TX-OVERSELL-1');
        assert.ok(exBefore);
        assert.equal(exBefore.outstandingQty, '4');

        // Receive delayed stock of 10 -> reconciles 4, leaving 6 in new batch
        const delayedReceipt = await receiveStock(agentA, vendorA._id, [
            { productId: prod._id, qty: '10', unitPurchaseCost: '11' }
        ]);
        const delayedBatch = await agentA.get(`/api/v1/inventory/batches/${delayedReceipt.lines[0].batchId}`);
        assert.equal(decVal(delayedBatch.body.data.remainingQty), '6');

        const oversellsAfter = await agentA.get('/api/v1/reports/oversells');
        const exAfter = oversellsAfter.body.data.find(x => x.externalTxId === 'TX-OVERSELL-1');
        assert.equal(exAfter.outstandingQty, '0');
        assert.equal(exAfter.reconciledQty, '4');

        // 10. Reverse the reconciled oversell sale (tests Decimal128 crash regression)
        const rev1 = await agentA.post(`/api/v1/sales/${exAfter.saleId}/reverse`).set(idem()).send({ reason: 'Wrong bill' });
        assert.equal(rev1.status, 200);
        assert.equal(rev1.body.data.status, 'REVERSED');

        // Repeated reversal rejected
        const rev2 = await agentA.post(`/api/v1/sales/${exAfter.saleId}/reverse`).set(idem()).send({ reason: 'Duplicate' });
        assert.equal(rev2.status, 409);
        assert.equal(rev2.body.error.code, 'SALE_ALREADY_REVERSED');

        // Delayed batch should be restored from 6 -> 10
        const batchRestored = await agentA.get(`/api/v1/inventory/batches/${delayedReceipt.lines[0].batchId}`);
        assert.equal(decVal(batchRestored.body.data.remainingQty), '10');
    });
});

describe('11 & 12. Returns (Mixed Disposition & Cap), Losses, Adjustments & Stock Counts', () => {
    test('enforces return cap across multi-line sales and restores only RESALEABLE stock', async () => {
        const prod = await createProduct(agentA, { name: 'Soap Bar' });
        const r1 = await receiveStock(agentA, vendorA._id, [{ productId: prod._id, qty: '5', unitPurchaseCost: '20' }]);
        const r2 = await receiveStock(agentA, vendorA._id, [{ productId: prod._id, qty: '5', unitPurchaseCost: '22' }]);

        // Multi-line sale of the same product across two explicit batches (regression test)
        const sale = (await agentA.post('/api/v1/sales').set(idem()).send({
            lines: [
                { productId: prod._id, batchId: r1.lines[0].batchId, qty: '3' },
                { productId: prod._id, batchId: r2.lines[0].batchId, qty: '2' }
            ]
        })).body.data;

        // Return 2 RESALEABLE + 1 DAMAGED + 1 EXPIRED (total 4 of 5 sold)
        const ret = await agentA.post('/api/v1/returns').set(idem()).send({
            originalSaleId: sale._id,
            refundAmount: '100',
            lines: [
                { productId: prod._id, qty: '2', disposition: 'RESALEABLE' },
                { productId: prod._id, qty: '1', disposition: 'DAMAGED' },
                { productId: prod._id, qty: '1', disposition: 'EXPIRED' }
            ]
        });
        assert.equal(ret.status, 201);

        // Attempting to return 2 more (exceeds remaining 1) is blocked
        const overRet = await agentA.post('/api/v1/returns').set(idem()).send({
            originalSaleId: sale._id,
            lines: [{ productId: prod._id, qty: '2', disposition: 'RESALEABLE' }]
        });
        assert.equal(overRet.status, 409);
        assert.equal(overRet.body.error.code, 'RETURN_QUANTITY_EXCEEDED');

        // Only RESALEABLE (2) restored: 10 - 5 + 2 = 7
        const inv = await agentA.get(`/api/v1/inventory?productId=${prod._id}`);
        assert.equal(decVal(inv.body.data.byProduct[0].qty), '7');
    });

    test('records losses with linked movement referenceId, adjustments, and physical stock counts', async () => {
        const prod = await createProduct(agentA, { name: 'Glass Jar' });
        const rec = await receiveStock(agentA, vendorA._id, [{ productId: prod._id, qty: '10', unitPurchaseCost: '40' }]);
        const batchId = rec.lines[0].batchId;

        // Record DAMAGE loss with formula-leading reason (reused for CSV safety check)
        const loss = await agentA.post('/api/v1/losses').set(idem()).send({
            type: 'DAMAGE',
            productId: prod._id,
            batchId,
            qty: '2',
            reason: '=SUM(A1:A2) broken in transit'
        });
        assert.equal(loss.status, 201);
        assert.equal(decVal(loss.body.data.estimatedValue), '80');

        // Verify movement links back to LossRecord._id (regression check)
        const moves = await agentA.get(`/api/v1/inventory/movements?productId=${prod._id}&movementType=DAMAGE`);
        assert.equal(moves.body.data[0].referenceId, loss.body.data._id);

        // Positive adjustment (+3 -> 8 + 3 = 11)
        const incAdj = await agentA.post('/api/v1/adjustments').set(idem()).send({
            productId: prod._id, batchId, direction: 'INCREASE', qty: '3', reason: 'Found unopened pack'
        });
        assert.equal(incAdj.status, 201);
        assert.equal(decVal(incAdj.body.data.beforeQty), '8');
        assert.equal(decVal(incAdj.body.data.afterQty), '11');

        // Physical stock count reduces 11 -> 9
        const draftCount = await agentA.post('/api/v1/counts').set(idem()).send({
            notes: 'Weekly audit',
            lines: [{ productId: prod._id, batchId, countedQty: '9' }]
        });
        assert.equal(draftCount.status, 201);

        const committed = await agentA.post(`/api/v1/counts/${draftCount.body.data._id}/commit`).set(idem()).send({});
        assert.equal(committed.status, 200);
        assert.equal(committed.body.data.status, 'COMMITTED');
        assert.equal(decVal(committed.body.data.lines[0].delta), '-2');

        // Re-committing is rejected
        const recommit = await agentA.post(`/api/v1/counts/${draftCount.body.data._id}/commit`).set(idem()).send({});
        assert.equal(recommit.status, 409);

        // CSV formula injection escaping (Scenario 15)
        const csvRes = await agentA.get('/api/v1/reports/losses?format=csv');
        assert.equal(csvRes.status, 200);
        assert.match(csvRes.text, /"'=SUM\(A1:A2\) broken in transit"/);
    });
});

describe('13, 14 & 15. Alerts Lifecycle, Price History & FIFO Valuation', () => {
    test('triggers, acknowledges, avoids duplicates, and auto-resolves low-stock alerts', async () => {
        const prod = await createProduct(agentA, { name: 'Alert Sugar', parLevelQty: '40' }); // 25% threshold = 10
        await receiveStock(agentA, vendorA._id, [{ productId: prod._id, qty: '8', unitPurchaseCost: '45' }]);

        const openAlerts = (await agentA.get('/api/v1/alerts?status=OPEN')).body.data;
        const prodAlert = openAlerts.find(a => a.scope === 'PRODUCT' && a.productId === prod._id);
        assert.ok(prodAlert, 'Expected an OPEN product alert');

        const ack = await agentA.post(`/api/v1/alerts/${prodAlert._id}/acknowledge`).set(idem()).send({});
        assert.equal(ack.status, 200);
        assert.equal(ack.body.data.status, 'ACKNOWLEDGED');

        // Re-evaluating does not create a duplicate OPEN alert
        await agentA.post('/api/v1/alerts/evaluate').set(idem()).send({});
        const afterEval = (await agentA.get('/api/v1/alerts')).body.data.filter(
            a => a.scope === 'PRODUCT' && a.productId === prod._id && ['OPEN', 'ACKNOWLEDGED'].includes(a.status)
        );
        assert.equal(afterEval.length, 1);

        // Replenish above threshold (8 + 20 = 28 > 10) -> auto-resolves
        await receiveStock(agentA, vendorA._id, [{ productId: prod._id, qty: '20', unitPurchaseCost: '45' }]);
        const resolvedAlerts = (await agentA.get('/api/v1/alerts?status=RESOLVED')).body.data;
        assert.ok(resolvedAlerts.some(a => a._id === prodAlert._id));
    });

    test('closes previous effective-dated prices and blocks backdated price changes', async () => {
        const prod = await createProduct(agentA, { name: 'Priced Oil' });
        const p1 = await agentA.post('/api/v1/prices').set(idem()).send({
            productId: prod._id, priceType: 'SELLING', unitPrice: '150', effectiveFrom: daysFromNow(-5)
        });
        assert.equal(p1.status, 201);

        const p2 = await agentA.post('/api/v1/prices').set(idem()).send({
            productId: prod._id, priceType: 'SELLING', unitPrice: '165', effectiveFrom: daysFromNow(0)
        });
        assert.equal(p2.status, 201);

        const backdated = await agentA.post('/api/v1/prices').set(idem()).send({
            productId: prod._id, priceType: 'SELLING', unitPrice: '140', effectiveFrom: daysFromNow(-10)
        });
        assert.equal(backdated.status, 409);
        assert.equal(backdated.body.error.code, 'BACKDATED_PRICE_CHANGE');

        const history = (await agentA.get(`/api/v1/products/${prod._id}/prices`)).body.data;
        assert.equal(history.length, 2);
        assert.equal(history[0].effectiveTo, null);
        assert.ok(history[1].effectiveTo, 'Previous price should be closed');
    });
});

describe('16. Concurrency & Ledger Reconciliation', () => {
    test('concurrent sales never drive stock negative and ledger matches all batch balances', async () => {
        const prod = await createProduct(agentA, { name: 'Hot Item' });
        const rec = await receiveStock(agentA, vendorA._id, [{ productId: prod._id, qty: '10', unitPurchaseCost: '100' }]);
        const batchId = rec.lines[0].batchId;

        // 5 concurrent sales of 4 units each against 10 available -> max 2 can succeed
        const responses = await Promise.all(
            Array.from({ length: 5 }, () =>
                agentA.post('/api/v1/sales').set(idem()).send({ lines: [{ productId: prod._id, qty: '4' }] })
            )
        );

        const succeeded = responses.filter(r => r.status === 201).length;
        assert.ok(succeeded <= 2 && succeeded >= 1, `Expected 1..2 successes, got ${succeeded}`);

        const batch = (await agentA.get(`/api/v1/inventory/batches/${batchId}`)).body.data;
        const rem = Number(decVal(batch.remainingQty));
        assert.equal(rem, 10 - succeeded * 4);
        assert.ok(rem >= 0, 'Batch balance must never be negative');

        // Full shop ledger reconciliation must have zero mismatches
        const reconcile = await agentA.get('/api/v1/inventory/reconcile');
        assert.equal(reconcile.status, 200);
        assert.equal(reconcile.body.data.mismatches.length, 0, JSON.stringify(reconcile.body.data.mismatches));
    });
});