import express from 'express';
import multer from 'multer';
import XLSX from 'xlsx';
import { z } from 'zod';
import { authenticate } from '../shared/middleware/authenticate.js';
import { idempotency } from '../shared/middleware/idempotency.js';
import { validate } from '../shared/middleware/validate.js';
import { asyncHandler } from '../shared/utils/async-handler.js';
import { AppError } from '../shared/utils/app-error.js';
import { createReceipt, listReceipts, getInventory, listMovements, getBatch, reconcileLedger, listAllBatchesForCount } from './inventory/services/inventory.service.js';
import { createStockCount, commitStockCount, listStockCounts } from './inventory/services/stock-count.service.js';
import { createSale, listSales, reverseSale } from './sales/services/sales.service.js';
import { createReturn, listReturns } from './returns/services/returns.service.js';
import { createLoss, createAdjustment, listLosses } from './losses/services/losses.service.js';
import { uploadImport, previewImport, commitImport, getImport, listMappingProfiles, createMappingProfile, resolveImportRow, reprocessFailedImport } from './imports/services/imports.service.js';
import { evaluateAlerts, listAlerts, acknowledgeAlert } from './alerts/services/alerts.service.js';
import * as reports from './reports/services/reports.service.js';

const router = express.Router();
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 8 * 1024 * 1024, files: 1 },
    fileFilter: (req, file, cb) => {
        const ok = ['text/csv', 'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'].includes(file.mimetype) || /\.(csv|xlsx|xls)$/i.test(file.originalname);
        cb(ok ? null : new AppError(415, 'UNSUPPORTED_FILE_TYPE', 'Only CSV and Excel files are supported.'), ok);
    }
});

const oid = z.string().regex(/^[0-9a-f]{24}$/i, 'Invalid identifier.');
const qty = z.string().regex(/^\d+(\.\d{1,6})?$/).refine(v => Number(v) > 0, 'Quantity must be positive.');
const money = z.string().regex(/^\d+(\.\d{1,6})?$/).optional();

const inventoryQuerySchema = z.object({
    query: z.object({ productId: oid.optional(), vendorId: oid.optional() })
});
const receiptSchema = z.object({
    vendorId: oid,
    receiptDate: z.coerce.date().optional(),
    reference: z.string().max(120).optional(),
    lines: z.array(z.object({
        productId: oid,
        qty,
        batchCode: z.string().max(100).optional(),
        manufactureDate: z.coerce.date().optional(),
        expiryDate: z.coerce.date().optional(),
        unitPurchaseCost: z.string().regex(/^\d+(\.\d{1,6})?$/),
        mrp: money,
        packUom: z.string().optional(),
        packToBaseFactor: z.string().regex(/^\d+(\.\d+)?$/).optional(),
        taxInclusive: z.boolean().optional()
    })).min(1)
});
const saleSchema = z.object({
    soldAt: z.coerce.date().optional(),
    externalTxId: z.string().max(160).optional(),
    subtotal: money,
    discountAmount: money,
    totalAmount: money,
    lines: z.array(z.object({ productId: oid, batchId: oid.optional(), qty, unitPrice: money, discountAmount: money })).min(1)
});
const returnSchema = z.object({
    originalSaleId: oid.optional(),
    returnedAt: z.coerce.date().optional(),
    refundAmount: money,
    refundMethod: z.string().max(50).optional(),
    notes: z.string().max(1000).optional(),
    lines: z.array(z.object({ productId: oid, qty, disposition: z.enum(['RESALEABLE', 'DAMAGED', 'EXPIRED']), batchId: oid.optional() })).min(1)
});
const lossSchema = z.object({
    type: z.enum(['DAMAGE', 'EXPIRY', 'THEFT']),
    productId: oid,
    batchId: oid.optional(),
    qty,
    reason: z.string().min(3).max(500),
    occurredAt: z.coerce.date().optional()
});
const adjustmentSchema = z.object({
    productId: oid,
    batchId: oid.optional(),
    direction: z.enum(['INCREASE', 'DECREASE']).default('DECREASE'),
    qty,
    reason: z.string().min(3).max(500),
    occurredAt: z.coerce.date().optional()
});
const stockCountSchema = z.object({
    countedAt: z.coerce.date().optional(),
    notes: z.string().max(1000).optional(),
    lines: z.array(z.object({ productId: oid, batchId: oid, countedQty: z.string().regex(/^\d+(\.\d{1,6})?$/) })).min(1)
});
const mappingSchema = z.object({
    name: z.string().min(2).max(80),
    source: z.enum(['TALLY', 'MARG', 'VYAPAR', 'CUSTOM']).default('CUSTOM'),
    importType: z.enum(['SALES', 'OPENING_STOCK']),
    columns: z.object({
        code: z.string().min(1),
        qty: z.string().min(1),
        unitPrice: z.string().optional(),
        externalTxId: z.string().optional(),
        soldAt: z.string().optional(),
        unitPurchaseCost: z.string().optional(),
        batchCode: z.string().optional(),
        expiryDate: z.string().optional(),
        mrp: z.string().optional()
    })
});

router.use(authenticate);
const ctx = req => ({ shopId: req.auth.shopId, operatorId: req.auth.operatorId, requestId: req.id });
const send = (res, data, status = 200) => res.status(status).json({ success: true, data });

router.post('/receipts', idempotency, validate(z.object({ body: receiptSchema })), asyncHandler(async (req, res) => {
    const value = await createReceipt(ctx(req), req.validated.body);
    await evaluateAlerts(req.auth.shopId);
    return send(res, value, 201);
}));
router.get('/receipts', asyncHandler(async (req, res) => send(res, await listReceipts(req.auth.shopId, req.query))));
router.get('/inventory', validate(inventoryQuerySchema), asyncHandler(async (req, res) => send(res, await getInventory(req.auth.shopId, req.validated.query))));
router.get('/inventory/batches', asyncHandler(async (req, res) => send(res, await listAllBatchesForCount(req.auth.shopId, req.query))));
router.get('/inventory/movements', asyncHandler(async (req, res) => send(res, await listMovements(req.auth.shopId, req.query))));
router.get('/inventory/batches/:id', asyncHandler(async (req, res) => send(res, await getBatch(req.auth.shopId, req.params.id))));
router.get('/inventory/reconcile', asyncHandler(async (req, res) => send(res, await reconcileLedger(req.auth.shopId))));

router.get('/counts', asyncHandler(async (req, res) => send(res, await listStockCounts(req.auth.shopId))));
router.post('/counts', idempotency, validate(z.object({ body: stockCountSchema })), asyncHandler(async (req, res) => send(res, await createStockCount(ctx(req), req.validated.body), 201)));
router.post('/counts/:id/commit', idempotency, asyncHandler(async (req, res) => {
    const value = await commitStockCount(ctx(req), req.params.id);
    await evaluateAlerts(req.auth.shopId);
    return send(res, value);
}));

router.post('/imports/opening-stock', idempotency, validate(z.object({ body: receiptSchema })), asyncHandler(async (req, res) => {
    const value = await createReceipt(ctx(req), { ...req.validated.body, source: 'OPENING_STOCK' });
    await evaluateAlerts(req.auth.shopId);
    return send(res, value, 201);
}));

router.post('/sales', idempotency, validate(z.object({ body: saleSchema })), asyncHandler(async (req, res) => {
    const value = await createSale(ctx(req), req.validated.body);
    await evaluateAlerts(req.auth.shopId);
    return send(res, value, 201);
}));
router.get('/sales', asyncHandler(async (req, res) => send(res, await listSales(req.auth.shopId, req.query))));
router.post('/sales/:id/reverse', idempotency, asyncHandler(async (req, res) => send(res, await reverseSale(ctx(req), req.params.id, req.body?.reason || 'Operator reversal'))));

router.post('/returns', idempotency, validate(z.object({ body: returnSchema })), asyncHandler(async (req, res) => {
    const value = await createReturn(ctx(req), req.validated.body);
    await evaluateAlerts(req.auth.shopId);
    return send(res, value, 201);
}));
router.get('/returns', asyncHandler(async (req, res) => send(res, await listReturns(req.auth.shopId, req.query))));

router.post('/losses', idempotency, validate(z.object({ body: lossSchema })), asyncHandler(async (req, res) => {
    const value = await createLoss(ctx(req), req.validated.body);
    await evaluateAlerts(req.auth.shopId);
    return send(res, value, 201);
}));
router.post('/adjustments', idempotency, validate(z.object({ body: adjustmentSchema })), asyncHandler(async (req, res) => {
    const value = await createAdjustment(ctx(req), req.validated.body);
    await evaluateAlerts(req.auth.shopId);
    return send(res, value, 201);
}));
router.get('/losses', asyncHandler(async (req, res) => send(res, await listLosses(req.auth.shopId, req.query))));

const parseJsonField = (value, fieldName) => {
    if (value == null) return undefined;
    if (typeof value !== 'string') return value;
    try { return JSON.parse(value); }
    catch { throw new AppError(400, 'INVALID_JSON_FIELD', `Field "${fieldName}" contains invalid JSON.`); }
};

const importUploadHandler = type => asyncHandler(async (req, res) => {
    let rows = parseJsonField(req.body?.rows, 'rows') || [];
    const buffer = req.file?.buffer;
    if (req.file) {
        const wb = XLSX.read(buffer, { type: 'buffer', cellDates: true });
        rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
    }
    if (!Array.isArray(rows) || !rows.length) throw new AppError(400, 'EMPTY_IMPORT', 'Upload a non-empty CSV/Excel file or provide rows.');
    const mapping = parseJsonField(req.body?.mapping, 'mapping');
    const job = await uploadImport(ctx(req), {
        type,
        fileName: req.file?.originalname || 'manual.json',
        buffer,
        rows,
        source: req.body?.source,
        mapping
    });
    send(res, job, 201);
});

router.get('/imports/template', asyncHandler(async (req, res) => {
    const type = String(req.query.type || 'SALES').toUpperCase();
    const headers = type === 'OPENING_STOCK'
        ? 'code,qty,unitPurchaseCost,batchCode,expiryDate,mrp'
        : 'externalTxId,soldAt,code,qty,unitPrice';
    res.type('text/csv').set('Content-Disposition', `attachment; filename="${type.toLowerCase()}-import-template.csv"`).send(`${headers}\r\n`);
}));
router.get('/imports/mappings', asyncHandler(async (req, res) => send(res, await listMappingProfiles(req.auth.shopId))));
router.post('/imports/mappings', idempotency, validate(z.object({ body: mappingSchema })), asyncHandler(async (req, res) => send(res, await createMappingProfile(ctx(req), req.validated.body), 201)));
router.post('/imports/sales/upload', upload.single('file'), idempotency, importUploadHandler('SALES'));
router.post('/imports/opening-stock/upload', upload.single('file'), idempotency, importUploadHandler('OPENING_STOCK'));
router.get('/imports/:jobId/preview', asyncHandler(async (req, res) => send(res, await previewImport(ctx(req), req.params.jobId))));
router.get('/imports/:jobId', asyncHandler(async (req, res) => send(res, await getImport(ctx(req), req.params.jobId))));
router.post('/imports/:jobId/commit', idempotency, asyncHandler(async (req, res) => {
    const job = await commitImport(ctx(req), req.params.jobId);
    await evaluateAlerts(req.auth.shopId);
    return send(res, job);
}));
router.post('/imports/:jobId/rows/:rowNumber/resolve', idempotency, validate(z.object({ body: z.object({ productId: oid }) })), asyncHandler(async (req, res) => send(res, await resolveImportRow(ctx(req), req.params.jobId, req.params.rowNumber, req.validated.body.productId))));
router.post('/imports/:jobId/reprocess', idempotency, asyncHandler(async (req, res) => send(res, await reprocessFailedImport(ctx(req), req.params.jobId))));

router.get('/alerts', asyncHandler(async (req, res) => send(res, await listAlerts(req.auth.shopId, req.query))));
router.post('/alerts/evaluate', idempotency, asyncHandler(async (req, res) => send(res, await evaluateAlerts(req.auth.shopId))));
router.post('/alerts/:id/acknowledge', idempotency, asyncHandler(async (req, res) => send(res, await acknowledgeAlert(ctx(req), req.params.id))));

const reportHandlers = {
    valuation: reports.valuation,
    inventory: reports.currentInventory,
    vendors: reports.vendorStock,
    sales: reports.salesReport,
    losses: reports.lossReport,
    purchases: reports.purchaseReport,
    alerts: reports.alertsReport,
    imports: reports.importsReport,
    prices: reports.priceHistoryReport,
    oversells: reports.oversellExceptions,
    ledger: reports.ledgerReport
};
for (const [name, fn] of Object.entries(reportHandlers)) {
    router.get(`/reports/${name}`, asyncHandler(async (req, res) => {
        const data = await fn(req.auth.shopId, req.query);
        if (req.query.format === 'csv') {
            const rows = Array.isArray(data) ? data.map(x => x.toObject?.() || x) : data.items || [];
            res.type('text/csv').set('Content-Disposition', `attachment; filename="${name}-report.csv"`).send(reports.toCsv(rows));
            return;
        }
        send(res, data);
    }));
}

export default router;