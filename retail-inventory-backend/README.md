# Retail Inventory Intelligence System — Backend

Backend foundation and Sprint 1 scope from Blueprint v2.0: Express REST API, MongoDB replica-set connection, tenant-scoped authentication, audit logging, idempotency, categories, vendors, vendor-product mappings, products and effective-dated price history.

## Requirements
- Node.js 20+
- MongoDB replica set (transactions are required by the blueprint)

## Setup
```bash
cp .env.example .env
# Set a unique JWT_SECRET (32+ characters)
npm install
npm run dev
```

The API listens on `http://localhost:4000`; health checks are at `/health/live` and `/health/ready`.

## Important operational notes
- Do not use a standalone MongoDB server: the inventory engine requires a replica set for multi-document transactions.
- `shopId` is never accepted from request data. It is derived from the verified access token.
- All authenticated write requests require an `Idempotency-Key` UUID header.
- Registration is rate-limited and creates one shop plus its initial owner account.
- This is an initial backend milestone, not a complete inventory/sales implementation or production deployment.

## Local MongoDB replica set
```bash
docker compose up -d mongo
# Initialize the single-node replica set once:
docker compose run --rm mongo-init
```
Then use the `MONGODB_URI` shown in `.env.example`.

## Password recovery
- `POST /api/v1/auth/forgot-password` accepts `{ "email": "..." }` and always returns a generic response to prevent account enumeration.
- `POST /api/v1/auth/reset-password` accepts `{ "token": "...", "password": "...", "confirmPassword": "..." }`.
- Reset tokens are 256-bit random values, stored only as SHA-256 hashes, expire after 15 minutes, and are single-use.
- Reset email payloads are AES-256-GCM encrypted in a transactional outbox. The worker retries transient delivery failures and cancels stale links.
- Password reset increments the user's `tokenVersion`, invalidating existing JWT sessions on their next request.

### Configure email delivery
Generate an outbox encryption key:
```bash
openssl rand -hex 32
```
Set the result as `EMAIL_OUTBOX_ENCRYPTION_KEY`. Email delivery is disabled by default. To enable Resend delivery, set `EMAIL_DELIVERY_ENABLED=true`, `RESEND_API_KEY`, `EMAIL_FROM`, and `FRONTEND_URL` in `.env`. No email is sent while delivery remains disabled.

## Operational modules (expanded implementation)

All endpoints below are mounted under `/api/v1` and require the authenticated shop session. Every mutation requires a UUID `Idempotency-Key` header. `shopId` is always derived from the verified session, never accepted as a tenant selector from the client.

### Inventory
- `POST /receipts` — create a vendor receipt and one inventory batch per line.
- `POST /imports/opening-stock` — create an opening-stock receipt from validated JSON lines.
- `GET /receipts` — receipt history.
- `GET /inventory` — saleable batch and product/vendor balances (expired batches excluded from saleable stock).
- `GET /inventory/batches/:id` — tenant-scoped batch detail.
- `GET /inventory/movements` — append-only movement ledger.
- `GET /inventory/reconcile` — compare batch materialized balances with ledger totals.

Receipt line fields: `productId`, `qty` (base units), `unitPurchaseCost`, optional `batchCode`, `manufactureDate`, `expiryDate`, `mrp`, `taxInclusive`, and `packToBaseFactor`. `qty` is multiplied by `packToBaseFactor` when provided.

### Sales and returns
- `POST /sales`, `GET /sales`, `POST /sales/:id/reverse`
- `POST /returns`, `GET /returns`

Manual sales hard-block when saleable stock is insufficient. Batch allocation uses FEFO, then receipt date (FIFO). Reversals append compensating movements. Return lines support `RESALEABLE`, `DAMAGED`, and `EXPIRED`; only resaleable quantities increase saleable batch balances.

### Losses and adjustments
- `POST /losses`, `GET /losses`
- `POST /adjustments`

Loss types are `DAMAGE`, `EXPIRY`, and `THEFT`. Adjustments support `direction: INCREASE|DECREASE`; an increase must identify an existing batch. Every adjustment requires a reason.

### Imports
- `POST /imports/sales/upload` — multipart `file` (CSV/XLS/XLSX), or JSON `rows`.
- `POST /imports/opening-stock/upload` — multipart file plus `mapping.vendorId`.
- `GET /imports/:jobId/preview`, `POST /imports/:jobId/commit`, `GET /imports/:jobId`
- `GET /imports/mappings`, `POST /imports/mappings`

Standard sales columns are `code`/`barcode`/`productCode`, `qty`/`quantity`, optional `externalTxId`/`transactionId`, `unitPrice`, and `soldAt`. Opening-stock rows also require `unitPurchaseCost`/`purchaseCost`. A saved mapping profile maps source column names to these standard fields. Duplicate file checks use SHA-256. Preview classifies accepted, rejected, duplicate and unresolved rows. Sales commit runs in one MongoDB transaction and permits unallocated oversell exceptions; later receipts reconcile these exceptions into batches without rewriting the original movement.

### Alerts and reports
- `GET /alerts`, `POST /alerts/evaluate`, `POST /alerts/:id/acknowledge`
- `GET /reports/valuation`, `/reports/inventory`, `/reports/vendors`, `/reports/sales`, `/reports/losses`, `/reports/purchases`, `/reports/prices`, `/reports/oversells`, `/reports/alerts`, `/reports/imports`, `/reports/ledger`
- Append `?format=csv` to a report endpoint for CSV export.

Product/vendor thresholds use 25% of configured `parLevelQty`; section alerts use the percentage of SKUs below their own threshold. Alerts are evaluated after stock-changing API operations and by a 15-minute background evaluator. This milestone provides an in-app alert inbox; SMS, WhatsApp and email alert delivery are not included. FIFO valuation is explicitly labelled. Potential selling value and gross margin are estimates, not statutory accounting values.

### Import mapping profile example

```json
{
  "name": "Tally daily sales",
  "source": "TALLY",
  "importType": "SALES",
  "columns": {
    "code": "Item Barcode",
    "qty": "Qty",
    "unitPrice": "Rate",
    "externalTxId": "Voucher No",
    "soldAt": "Date"
  }
}
```

## Verification status

`npm run check` performs Node syntax checks and passes for the current source. `npm test` and runtime/API integration tests require dependency installation and a running MongoDB replica set. Dependency installation was not available in the current build environment, so those tests have not been reported as passing. Before production, run integration tests for concurrent stock deduction, cross-tenant access, import idempotency, batch expiry, reversals, and outbox delivery.


## Added completion workflows (v2 hardening)

- **Physical stock counts:** `GET /api/v1/counts`, `POST /api/v1/counts`, and `POST /api/v1/counts/:id/commit`. Count sessions snapshot batch balances, reject duplicate batches, and commit all quantity differences transactionally as `ADJUSTMENT` stock movements with audit records. A concurrent stock change causes the count commit to fail rather than overwrite newer stock.
- **Manual batch selection:** manual sale lines may include `batchId`. The backend validates that the selected batch belongs to the product/shop, is not expired, and has positive stock. Omitted `batchId` retains automatic FEFO/FIFO allocation.
- **Return quantity cap:** returns linked to an original sale are checked against sold quantity less all previously recorded returns, including multiple lines in the same request.
- **Import row resolution:** `POST /api/v1/imports/:jobId/rows/:rowNumber/resolve` lets an operator map an unresolved row to an active product; the change is audited.
- **Explicit failed-import reprocessing:** `POST /api/v1/imports/:jobId/reprocess` resets only a failed, rolled-back import to preview-ready. Committed imports remain locked. Failed transaction rows are reset to accepted because the MongoDB transaction was rolled back.

All new mutation routes retain the existing authenticated shop scope and idempotency-key middleware.
