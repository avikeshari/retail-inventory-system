# Retail Inventory Intelligence System — Frontend

React 18 + Vite SPA for the Retail Inventory Intelligence System Blueprint v2.0. The frontend uses the versioned Express API and HTTP-only session cookies (`credentials: include`). It does not store bearer tokens in localStorage.

## Run

```bash
npm install
cp .env.example .env
npm run dev
```

The default API base is `http://localhost:4000/api/v1`; the default Vite origin is `http://localhost:5173`. Configure the backend CORS origin to match the frontend origin. Production must use HTTPS and secure cookies.

## Implemented screens

- Authentication: login, registration, forgot password and reset password.
- Catalogue: products, categories and vendors; category assignment, vendor-product pack mappings and effective-dated price history.
- Inventory: stock receipt, pack-to-base conversion, batch/expiry breakdown and recorded saleable stock.
- Sales: USB HID keyboard-wedge barcode/internal-code input, sale cart, FEFO/FIFO sale confirmation and reversal.
- Imports: CSV/Excel upload, SHA-256 duplicate detection, preview, accepted/rejected/duplicate/unresolved rows, commit, saved Tally/Marg/Vyapar/custom column mapping profiles.
- Returns: resaleable/damaged/expired disposition and refund amount entry.
- Losses and adjustments: damage/expiry/theft and positive/negative physical-count adjustments.
- Alerts: product/vendor/section alert inbox, evaluation and acknowledgement.
- Reports: inventory, vendor stock, sales, purchases, losses, alerts, imports, ledger and FIFO valuation with CSV export.

## Important workflow notes

- The stock receipt form enters quantity in the product's immutable base unit. Pack conversion can be supplied through the API.
- A positive physical adjustment requires a batch ID so the increased stock remains attributable to an existing lot.
- Return form currently supports one return line per submission; the API supports multiple lines.
- Import mapping profiles support source column names. Verify the exact column headings in a POS export before committing a live file.
- Reports reflect system-recorded events and are not a substitute for physical stock counts or statutory accounting.

## Verification

`npm run check` parses all frontend JavaScript and JSX using the TypeScript transpiler. `npm run build` requires installed dependencies. A production build and browser integration test were not run in the current environment because dependency installation timed out.


## Added v2 workflows

- Sales cart supports optional per-line batch selection; automatic FEFO/FIFO remains the default.
- A Stock counts screen captures batch-level physical quantities and commits a single audited count session.
- Import preview supports row-level product resolution for unresolved codes and an explicit retry action for failed rolled-back jobs.
