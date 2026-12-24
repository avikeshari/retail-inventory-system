# Operations acceptance test plan

These are integration scenarios to execute against a disposable MongoDB replica set after installing dependencies. They are not claimed as passing automated tests in this delivery.

1. **Tenant isolation:** create shops A and B; create product/receipt in A; verify B cannot list, read, sell, return, adjust, acknowledge, import, or export A's records by guessing IDs.
2. **Repeated receipts:** receive the same product twice from different vendors at different costs; verify two batches remain traceable and aggregate stock is the sum of remaining batch balances.
3. **Dual identifiers:** verify internal code and manufacturer barcode resolve to the same product; duplicate barcode creation returns a conflict.
4. **FEFO/FIFO:** create expiring batches with different expiry dates plus a non-expiring batch; sell a quantity and verify earliest-expiry stock is consumed first, then FIFO among non-expiring stock; expired batches must not be sold.
5. **Manual oversell:** request more stock than available; expect `409 INSUFFICIENT_STOCK` and no sale or movement committed.
6. **Import duplicate file:** upload identical bytes twice; second upload must return `409 DUPLICATE_IMPORT_FILE`.
7. **Import transaction IDs:** import a multi-line bill sharing one external transaction ID; it must create one sale with multiple lines; re-importing the transaction must mark it duplicate.
8. **Unresolved imports:** unknown product codes must remain unresolved in preview and must not create stock movements.
9. **Import soft oversell and reconciliation:** import a sale exceeding stock; verify an unallocated oversell movement; receive the delayed product; verify reconciliation allocation, batch cost attribution, and no mutation of the original movement.
10. **Sale reversal:** reverse an allocated sale and an unallocated/reconciled imported sale; verify compensating movements restore only the relevant batch balances and repeated reversal is rejected.
11. **Mixed returns:** submit resaleable, damaged and expired lines; verify only resaleable quantities restore saleable stock, all dispositions are retained, and refund amount is independent.
12. **Losses and adjustments:** record damage, expiry and theft; verify stock deductions and estimated cost. Verify positive and negative physical-count adjustments retain before/after quantities.
13. **Alert lifecycle:** configure par levels; evaluate low product/vendor/section stock; acknowledge; verify no duplicate open alert; replenish; verify auto-resolution.
14. **Price history:** add a new effective-dated purchase price; verify the previous price closes and remains queryable.
15. **FIFO valuation and CSV safety:** verify valuation sums remaining batch quantities at their batch costs; export CSV containing values beginning with `=`, `+`, `-`, or `@` and verify formula-leading values are escaped.
16. **Concurrency:** submit concurrent sales against the same batch; verify no batch becomes negative and conflicting transactions retry/fail safely.
