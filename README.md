# Stockwise — Retail Inventory Intelligence System

**Stockwise** is a full-stack, multi-tenant retail inventory and operations platform built for independent retail stores and grocery/FMCG businesses. It replaces error-prone spreadsheets and unverified stock edits with an **append-only inventory movement ledger**, **batch-level FEFO/FIFO allocation**, **multi-vendor FIFO cost tracking**, and **transactional bulk billing imports**.

---

## Features & Functionality

### 1. Authentication & Multi-Tenancy

* **Shop Workspace Onboarding:** Register a shop and its initial owner account with rate-limited endpoints and strong password enforcement.
* **Cookie-Based Sessions:** Uses HTTP-only, HS256-signed JWT cookies (`credentials: 'include'`) with `tokenVersion` revocation—no bearer tokens stored in `localStorage`.
* **Strict Tenant Isolation:** `shopId` and `operatorId` are always derived from the verified session on the server and never accepted from client payloads.
* **Encrypted Password Recovery:** Single-use, 15-minute SHA-256 hashed reset tokens delivered via an AES-256-GCM encrypted transactional email outbox worker.

### 2. Shop Catalogue

* **Categories:** Organize products and optionally enforce mandatory batch expiry tracking (`requiresExpiry`).
* **Vendors:** Maintain supplier directories with GSTIN, contact details, and addresses.
* **Products:** Manage items with immutable base units (`PCS`, `G`, `ML`), auto-generated internal SKUs (`SKU-...`), unique manufacturer barcodes, and configurable par levels (`parLevelQty`).
* **Vendor-Product Pack Mappings:** Define pack-to-base conversion factors (e.g., `BOX`, `CARTON`, `KG`, `L`).
* **Effective-Dated Price History:** Track `PURCHASE`, `SELLING`, and `MRP` prices over time; new prices automatically close prior records and block backdated overwrites.

### 3. Inventory & Stock Receipts

* **Stock Inward & Batch Tracking:** Record vendor receipts with pack-to-base conversion, purchase cost, MRP, batch codes, manufacture dates, and expiry dates.
* **Append-Only Ledger & Reconciliation:** Every stock change writes a `StockMovement` record inside a MongoDB transaction. Built-in reconciliation (`GET /api/v1/inventory/reconcile`) verifies batch balances against ledger sums.
* **Automatic Oversell Reconciliation:** New receipts automatically reconcile outstanding unallocated oversells from prior POS imports without mutating historical movements.

### 4. Scan-to-Sell & Sale Reversals

* **Barcode & SKU Scanner:** Keyboard-wedge scanner-ready lookup by manufacturer barcode or internal code.
* **FEFO / FIFO Allocation:** Automatically deducts earliest-expiry batches first, then FIFO among non-expiring stock, while blocking expired batches from being sold.
* **Manual Batch Override & Hard Oversell Block:** Optional per-line batch selection; manual sales hard-block (`409 INSUFFICIENT_STOCK`) if saleable stock is insufficient.
* **Compensating Reversals:** Reverse confirmed sales atomically with compensating `REVERSAL` ledger entries.

### 5. Physical Stock Counts

* **Audited Count Sessions:** Snapshot current batch quantities, record physical counts, and commit all variances transactionally as `ADJUSTMENT` movements.
* **Optimistic Concurrency:** Commits fail safely if stock changed between snapshot creation and commit.

### 6. Customer Returns, Losses & Adjustments

* **Mixed-Disposition Returns:** Support `RESALEABLE`, `DAMAGED`, and `EXPIRED` lines in a single return with independent refund tracking and cumulative return-quantity caps against the original sale.
* **Loss Register & Adjustments:** Record `DAMAGE`, `EXPIRY`, and `THEFT` losses with FIFO cost estimates, plus positive/negative physical adjustments with mandatory reasons and before/after snapshots.

### 7. Bulk CSV / Excel Imports

* **Sales & Opening Stock Uploads:** Upload CSV, XLS, or XLSX files (up to 8 MB) or JSON rows with SHA-256 duplicate file detection.
* **Saved Column Mapping Profiles:** Map billing exports from **Tally**, **Marg**, **Vyapar**, or custom formats to standard fields.
* **Preview, Resolve & Commit:** Inspect `ACCEPTED`, `REJECTED`, `DUPLICATE`, and `UNRESOLVED` rows before committing, map unresolved codes inline to active products, and explicitly reprocess rolled-back failed jobs.

### 8. Replenishment Alerts & Operational Reports

* **Automated Alerts:** Product, vendor, and section low-stock alerts (25% par threshold) evaluated after stock mutations and on a 15-minute background schedule, with acknowledgement and auto-resolution on restock.
* **11 Operational Reports & Safe CSV Export:** FIFO valuation, current inventory, vendor stock, sales, losses, purchases, price history, oversell exceptions, alerts, imports, and ledger history—all exportable to CSV with formula-injection escaping (`=`, `+`, `-`, `@`).

---

## Technologies Used

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 18, Vite 6 (`@vitejs/plugin-react`), React Router v6, Lucide React, Responsive CSS |
| **Backend** | Node.js 20+ (ESM), Express 4, Mongoose 8, Zod, Decimal.js, Multer, SheetJS (`xlsx`), Pino & `pino-http`, Helmet, CORS, `express-rate-limit`, `jsonwebtoken`, `bcryptjs` |
| **Database** | MongoDB 7 (Replica Set with WiredTiger for multi-document ACID transactions & `Decimal128` precision) |
| **Testing & Tooling** | Node built-in test runner (`node:test`), Supertest, `mongodb-memory-server`, Docker Compose, TypeScript (JSX syntax verification) |

---

## Application Architecture

```text
retail-inventory-system/
├── retail-inventory-backend/
│   ├── docker-compose.yml            # Single-node MongoDB 7 replica set (rs0)
│   ├── .env.example                  # Backend environment template
│   ├── src/
│   │   ├── app.js                    # Express app, security middleware, routes, error handler
│   │   ├── server.js                 # DB connection, index registration, workers, graceful shutdown
│   │   ├── config/                   # Env validation (Zod), MongoDB connection, Pino logger
│   │   ├── shared/
│   │   │   ├── middleware/           # authenticate, idempotency (UUID + SHA-256), validate, error-handler
│   │   │   ├── security/             # AES-256-GCM encrypted payload helper
│   │   │   └── utils/                # AppError, asyncHandler
│   │   └── features/
│   │       ├── auth/                 # Shop, User, AuditLog, IdempotencyKey, PasswordResetToken, EmailOutbox
│   │       ├── catalogue/            # Category, Vendor, VendorProduct, Product, PriceHistory
│   │       ├── inventory/            # StockReceipt, InventoryBatch, StockMovement, StockCount, OversellReconciliation
│   │       ├── sales/                # Sale model & FEFO/FIFO + reversal service
│   │       ├── returns/              # CustomerReturn model & mixed-disposition service
│   │       ├── losses/               # LossRecord model & loss/adjustment service
│   │       ├── imports/              # ImportJob, ImportMappingProfile & preview/commit service
│   │       ├── alerts/               # Alert model, grouped aggregation evaluator & 15m worker
│   │       ├── reports/              # 11 operational reports & formula-safe CSV serializer
│   │       └── operations.routes.js  # Consolidated operational REST API router (/api/v1)
│   └── tests/
│       ├── validation.test.js        # Zod schema unit tests
│       ├── utils.test.js             # CSV escaping & AES-256-GCM unit tests
│       ├── operations.integration.test.js # Full 16-scenario replica-set integration suite
│       └── operations-acceptance.md  # Acceptance test specification
│
└── retail-inventory-frontend/
    ├── vite.config.js                # Vite + React plugin configuration
    ├── .env.example                  # Frontend environment template
    ├── scripts/check-syntax.mjs      # JS/JSX syntax checker via TypeScript transpiler
    ├── src/
    │   ├── main.jsx                  # BrowserRouter & AuthProvider bootstrap
    │   ├── app/                      # App.jsx (routes), Layout.jsx (sidebar, reactive breadcrumb)
    │   ├── features/
    │   │   ├── auth/                 # AuthContext & Login/Register/Forgot/Reset pages
    │   │   ├── dashboard/            # DashboardPage (KPI tiles & quick actions)
    │   │   ├── catalogue/            # CataloguePage (Products, Categories, Vendors, Mappings, Prices)
    │   │   └── operations/           # OperationsPage (Inventory, Counts, Sales, Imports, Returns, Losses, Alerts, Reports)
    │   └── shared/
    │       ├── api/client.js         # Centralized fetch client, auto UUID Idempotency-Key, CSV downloads
    │       ├── components/Field.jsx  # Reusable Field, Button, Notice components
    │       └── utils/decimal.js      # Decimal128 JSON formatter
    └── tests/
        └── frontend.test.js          # Decimal128 & API client unit tests
```

### Key Architectural Guarantees

* **Idempotent Writes:** Every authenticated write request (`POST`/`PATCH`/`DELETE`) requires a UUID `Idempotency-Key` header, automatically attached by the frontend API client. Identical retries replay the exact stored response; mismatched payloads return `409`.
* **ACID Transactions:** Stock-changing workflows execute inside MongoDB replica-set transactions with conditional atomic updates (`remainingQty >= take`) so concurrent checkouts never produce negative stock.
* **Exact Decimal Arithmetic:** All quantities and currency values are stored as MongoDB `Decimal128` and computed with `decimal.js` to avoid floating-point rounding errors.

---

## Setup & Installation Instructions

### Prerequisites

* **Node.js** `>= 20.0.0`
* **npm** `>= 10.0.0`
* **Docker & Docker Compose** (recommended for running a local MongoDB 7 replica set; a standalone MongoDB server will not support multi-document transactions)

### 1. Start MongoDB Replica Set

```bash
cd retail-inventory-backend
docker compose up -d mongo
# Initialize the single-node replica set (first time only):
docker compose run --rm mongo-init
```

### 2. Configure & Install Backend

```bash
cd retail-inventory-backend
cp .env.example .env
```

Open `retail-inventory-backend/.env` and set:

* `JWT_SECRET`: A random secret of at least 32 characters.
* `EMAIL_OUTBOX_ENCRYPTION_KEY`: A 64-character hex string (generate via `openssl rand -hex 32`).
* *(Optional)* To enable Resend password-reset emails, set `EMAIL_DELIVERY_ENABLED=true`, `RESEND_API_KEY`, and `EMAIL_FROM`.

Install backend dependencies:

```bash
npm install
```

### 3. Configure & Install Frontend

```bash
cd ../retail-inventory-frontend
cp .env.example .env
npm install
```

Verify `retail-inventory-frontend/.env` points to your backend API:

```env
VITE_API_BASE_URL=http://localhost:4000/api/v1
```

---

## Instructions to Run the Application

### Development Mode

1. **Start the Backend API** (from `retail-inventory-backend/`):

   ```bash
   npm run dev
   ```

   * API base URL: `http://localhost:4000/api/v1`
   * Health checks: `http://localhost:4000/health/live` and `http://localhost:4000/health/ready`

2. **Start the Frontend App** (from `retail-inventory-frontend/`):

   ```bash
   npm run dev
   ```

   * Application URL: `http://localhost:5173`

3. Open `http://localhost:5173/register` to create your first shop workspace and owner account.

### Production Build

* **Backend:**

  ```bash
  cd retail-inventory-backend
  NODE_ENV=production npm start
  ```
* **Frontend:**

  ```bash
  cd retail-inventory-frontend
  npm run build
  npm run preview
  ```

  *(Note: In production, serve over HTTPS with `COOKIE_SECURE=true`, configure `CORS_ORIGIN` and `FRONTEND_URL` to your production domain, and configure your static host to rewrite SPA routes to `index.html`.)*

---

## Testing Instructions

### Backend Tests (`retail-inventory-backend/`)

* **Syntax check across all source and test files:**

  ```bash
  npm run check
  ```
* **Fast unit tests (Zod validation, CSV formula escaping, AES-256-GCM encryption — no MongoDB required):**

  ```bash
  node --test tests/validation.test.js tests/utils.test.js
  ```
* **Full test suite (includes 16-scenario replica-set integration tests using `mongodb-memory-server`):**

  ```bash
  npm test
  ```

  *(First run downloads the MongoDB binary for `mongodb-memory-server`. You can also point integration tests to a running local replica set via `TEST_MONGODB_URI`.)*

### Frontend Tests (`retail-inventory-frontend/`)

* **Unit tests (`formatDecimal` & `apiRequest` client):**

  ```bash
  node --test tests/frontend.test.js
  ```
* **JavaScript/JSX syntax verification:**

  ```bash
  npm run check
  ```
* **Production bundle verification:**

  ```bash
  npm run build
  ```