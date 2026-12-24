# Retail Inventory Intelligence System — completion and verification status

## Implemented in this revision

### Backend
- Added transactional batch-level physical stock count sessions (`GET /counts`, `POST /counts`, `POST /counts/:id/commit`) with audit entries and append-only `ADJUSTMENT` movements.
- Added a count-specific all-batches query so zero-balance and expired batches can be counted, not just currently saleable stock.
- Added optional explicit batch selection to manual sale lines while preserving automatic FEFO/FIFO allocation when omitted.
- Added line-discount validation: non-negative and no greater than the line's selling value when a selling price is available.
- Added original-sale return caps across all previous returns and all lines in the current request.
- Added batch provenance checks for returns tied to an original sale; explicit batch returns must be from the original sale's allocation, and prior return allocations are deducted from per-batch refundable quantities.
- Added import row-to-product resolution with an audit record.
- Added explicit retry for failed imports only. Failed transaction rows are restored to accepted after rollback; committed jobs remain locked.

### Frontend
- Added Stock counts navigation and screen with batch-level physical quantity entry, count commit, and history.
- Added optional batch selector to the sales cart.
- Added per-line discount entry to the sales cart.
- Added unresolved import row product resolution and failed-import retry controls.

## Verification performed
- Backend JavaScript syntax check: passed (`npm run check`).
- Frontend JavaScript/JSX syntax check: passed (`npm run check`).
- Backend automated tests: **not executed successfully** because dependencies are not installed; the dependency installation attempt timed out, and `npm test` reports missing `zod`.
- Frontend production build: not verified because the full frontend dependencies are not installed. The TypeScript syntax checker was available globally and used for the frontend syntax check.
- MongoDB transaction, concurrency, browser, barcode-scanner, email-delivery, and end-to-end acceptance tests: not run in this environment.

## Still requiring environment-backed completion

These are not safe to mark complete without running the system against a MongoDB replica set and installing the declared dependencies:
- Integration and concurrency tests for imports, returns, count sessions, idempotency, and ledger reconciliation.
- End-to-end tests for all 12 acceptance criteria in the product blueprint.
- Tenant-isolation and authorization tests, security/dependency audit, and performance testing.
- Browser/device testing including USB HID scanners.
- Backup/restore drills, deployment configuration, production secrets/HTTPS, monitoring, metrics, and alerting.
- Real mail-provider delivery testing and external alert delivery channels (email/SMS/WhatsApp).

## Deliberately outside initial MVP scope in the source blueprint

- Direct POS integration, RFID, individual serial tracking, multi-branch operations, predictive replenishment, GST/statutory accounting, payroll, POS billing replacement, and ERP functions.
- Automatic theft or physical discrepancy detection. The application records operator-reported events and reconciles recorded stock; it cannot independently observe the shop floor.

## Important operational notes

- Run MongoDB as a replica set; the system relies on multi-document transactions.
- Configure environment variables from `.env.example`; do not commit real secrets.
- All authenticated mutation requests require an idempotency UUID header.
- The new physical count commit uses optimistic concurrency checks. If stock changes after the count is drafted, the commit fails and the operator should refresh/recreate the count rather than overwrite the newer stock state.
- Failed import retry is explicit and audited; it does not bypass unique external transaction constraints or permit reprocessing a committed job.
