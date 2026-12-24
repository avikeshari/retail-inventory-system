import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
    AlertTriangle,
    ClipboardList,
    FileSpreadsheet,
    PackagePlus,
    RefreshCw,
    ScanLine,
    Search,
    ShoppingCart,
    Upload,
    XCircle
} from 'lucide-react';
import { catalogueApi, operationsApi, downloadReport, downloadImportTemplate } from '../../shared/api/client';
import { formatDecimal } from '../../shared/utils/decimal';

const PageHead = ({ eyebrow, title, description, action }) => (
    <div className="page-heading">
        <div>
            <div className="eyebrow">{eyebrow}</div>
            <h1>{title}</h1>
            <p>{description}</p>
        </div>
        {action}
    </div>
);

const Notice = ({ value, kind = 'error' }) =>
    value ? <div className={`operation-notice ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>{value}</div> : null;

const Button = ({ children, ...props }) => <button className="button" {...props}>{children}</button>;
const Field = ({ label, inputRef, ...props }) => (
    <label className="operation-field">
        <span>{label}</span>
        <input ref={inputRef} {...props} />
    </label>
);
const Select = ({ label, children, ...props }) => (
    <label className="operation-field">
        <span>{label}</span>
        <select {...props}>{children}</select>
    </label>
);

function DataTable({ columns, rows }) {
    return (
        <div className="table-card">
            <div className="table-scroll">
                <table>
                    <thead>
                        <tr>{columns.map(c => <th key={c.key}>{c.label}</th>)}</tr>
                    </thead>
                    <tbody>
                        {rows?.length ? (
                            rows.map((r, i) => (
                                <tr key={r._id || i}>
                                    {columns.map(c => (
                                        <td key={c.key}>{c.render ? c.render(r) : formatDecimal(r[c.key], '—')}</td>
                                    ))}
                                </tr>
                            ))
                        ) : (
                            <tr>
                                <td colSpan={columns.length}><div className="empty-state">No records found.</div></td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
}

function useLoad(loader) {
    const [data, setData] = useState([]);
    const [error, setError] = useState('');
    const refresh = useCallback(async () => {
        try {
            const r = await loader();
            setData(r?.data ?? r ?? []);
            setError('');
        } catch (e) {
            setError(e.message);
        }
    }, []);
    useEffect(() => { refresh(); }, [refresh]);
    return { data, error, refresh };
}

async function fetchCataloguePages(fetcher, maxPages = 5) {
    const first = await fetcher({ page: 1, limit: 100 });
    const items = [...(first?.data?.items || [])];
    const total = first?.data?.total || items.length;
    const totalPages = Math.min(Math.ceil(total / 100), maxPages);
    for (let page = 2; page <= totalPages; page++) {
        const next = await fetcher({ page, limit: 100 });
        items.push(...(next?.data?.items || []));
    }
    return items;
}

function useProductsVendors() {
    const [products, setProducts] = useState([]);
    const [vendors, setVendors] = useState([]);
    useEffect(() => {
        let active = true;
        fetchCataloguePages(catalogueApi.products).then(list => { if (active) setProducts(list); }).catch(() => { });
        fetchCataloguePages(catalogueApi.vendors).then(list => { if (active) setVendors(list); }).catch(() => { });
        return () => { active = false; };
    }, []);
    return { products, vendors };
}

export function InventoryPage() {
    const { data, refresh, error } = useLoad(() => operationsApi.inventory());
    const { products, vendors } = useProductsVendors();
    const [f, setF] = useState({
        vendorId: '',
        productId: '',
        qty: '',
        unitPurchaseCost: '',
        packUom: '',
        packToBaseFactor: '1',
        batchCode: '',
        expiryDate: '',
        mrp: ''
    });
    const [notice, setNotice] = useState({ text: '', kind: 'success' });
    const [busy, setBusy] = useState(false);

    async function submit(e) {
        e.preventDefault();
        setBusy(true);
        try {
            await operationsApi.createReceipt({
                vendorId: f.vendorId,
                lines: [{
                    productId: f.productId,
                    qty: f.qty,
                    unitPurchaseCost: f.unitPurchaseCost,
                    packUom: f.packUom || undefined,
                    packToBaseFactor: f.packToBaseFactor || '1',
                    batchCode: f.batchCode || undefined,
                    expiryDate: f.expiryDate || undefined,
                    mrp: f.mrp || undefined
                }]
            });
            setNotice({ text: 'Stock receipt recorded.', kind: 'success' });
            setF(prev => ({ ...prev, qty: '', unitPurchaseCost: '', packUom: '', packToBaseFactor: '1', batchCode: '', expiryDate: '', mrp: '' }));
            await refresh();
        } catch (x) {
            setNotice({ text: x.message, kind: 'error' });
        } finally {
            setBusy(false);
        }
    }

    const batches = data?.batches || [];

    return (
        <div className="content-page">
            <PageHead eyebrow="INVENTORY" title="Stock & batches" description="Receive stock and inspect saleable quantities by batch, expiry and supplier." />
            <Notice value={error} kind="error" />
            <div className="operation-grid">
                <section className="operation-card">
                    <h2><PackagePlus size={18} /> Record stock inward</h2>
                    <form className="operation-form" onSubmit={submit}>
                        <Select label="Vendor" required value={f.vendorId} onChange={e => setF({ ...f, vendorId: e.target.value })}>
                            <option value="">Select vendor</option>
                            {vendors.map(v => <option key={v._id} value={v._id}>{v.name}</option>)}
                        </Select>
                        <Select label="Product" required value={f.productId} onChange={e => setF({ ...f, productId: e.target.value })}>
                            <option value="">Select product</option>
                            {products.map(p => <option key={p._id} value={p._id}>{p.name} · {p.internalCode}</option>)}
                        </Select>
                        <div className="form-grid">
                            <Field label="Received quantity (pack units)" type="number" min="0.000001" step="any" required value={f.qty} onChange={e => setF({ ...f, qty: e.target.value })} />
                            <Field label="Purchase cost / base unit" type="number" min="0" step="any" required value={f.unitPurchaseCost} onChange={e => setF({ ...f, unitPurchaseCost: e.target.value })} />
                            <Field label="Pack UoM (optional)" placeholder="BOX / CARTON / KG / L" value={f.packUom} onChange={e => setF({ ...f, packUom: e.target.value })} />
                            <Field label="Pack-to-base factor" type="number" min="0.000001" step="any" value={f.packToBaseFactor} onChange={e => setF({ ...f, packToBaseFactor: e.target.value })} />
                            <Field label="Batch code" value={f.batchCode} onChange={e => setF({ ...f, batchCode: e.target.value })} />
                            <Field label="Expiry date" type="date" value={f.expiryDate} onChange={e => setF({ ...f, expiryDate: e.target.value })} />
                            <Field label="Batch MRP" type="number" min="0" step="any" value={f.mrp} onChange={e => setF({ ...f, mrp: e.target.value })} />
                        </div>
                        <Button type="submit" disabled={busy || !f.vendorId || !f.productId}>{busy ? 'Saving…' : 'Record receipt'}</Button>
                        <Notice value={notice.text} kind={notice.kind} />
                    </form>
                </section>
                <section className="operation-card">
                    <h2><ClipboardList size={18} /> Inventory summary</h2>
                    <div className="operation-kpis">
                        <div><strong>{batches.length}</strong><span>Active batches</span></div>
                        <div><strong>{data?.byProduct?.length || 0}</strong><span>Products in stock</span></div>
                    </div>
                    <p className="muted">System-recorded saleable stock. Each receipt creates a separate batch and ledger movement.</p>
                </section>
            </div>
            <h2 className="operation-section-title">Batch breakdown</h2>
            <DataTable
                columns={[
                    { key: 'product', label: 'Product', render: r => <><strong>{r.productId?.name || 'Product'}</strong><small className="cell-sub">{r.productId?.internalCode}</small></> },
                    { key: 'vendor', label: 'Vendor', render: r => r.vendorId?.name || '—' },
                    { key: 'qty', label: 'Remaining', render: r => <strong>{formatDecimal(r.remainingQty, '0')} {r.productId?.baseUom || ''}</strong> },
                    { key: 'cost', label: 'Unit cost', render: r => formatDecimal(r.unitPurchaseCost, '—') },
                    { key: 'batchCode', label: 'Batch' },
                    { key: 'batchId', label: 'Batch ID', render: r => String(r._id) },
                    { key: 'expiryDate', label: 'Expiry', render: r => r.expiryDate ? new Date(r.expiryDate).toLocaleDateString('en-IN') : '—' }
                ]}
                rows={batches}
            />
        </div>
    );
}

export function SalesPage() {
    const { data, refresh, error } = useLoad(() => operationsApi.sales({ limit: 100 }));
    const [code, setCode] = useState('');
    const [qty, setQty] = useState('1');
    const [cart, setCart] = useState([]);
    const [notice, setNotice] = useState({ text: '', kind: 'success' });
    const [busy, setBusy] = useState(false);
    const input = useRef(null);

    async function add(e) {
        e.preventDefault();
        if (!code.trim()) return;
        try {
            const p = (await catalogueApi.lookup(code.trim())).data;
            const inventory = (await operationsApi.inventory({ productId: p._id })).data;
            const batches = inventory.batches || [];
            setCart(prev => {
                const i = prev.findIndex(x => x.product._id === p._id);
                return i >= 0
                    ? prev.map((x, j) => (j === i ? { ...x, qty: String(Number(x.qty) + Number(qty)) } : x))
                    : [...prev, { product: p, qty, batches, batchId: '', discountAmount: '0' }];
            });
            setCode('');
            setQty('1');
            input.current?.focus();
            setNotice({ text: '', kind: 'success' });
        } catch (x) {
            setNotice({ text: x.message, kind: 'error' });
        }
    }

    async function sell() {
        setBusy(true);
        try {
            await operationsApi.createSale({
                lines: cart.map(x => ({
                    productId: x.product._id,
                    qty: x.qty,
                    discountAmount: x.discountAmount || '0',
                    ...(x.batchId ? { batchId: x.batchId } : {})
                }))
            });
            setCart([]);
            setNotice({ text: 'Sale recorded. Automatic allocation uses FEFO/FIFO unless a batch is selected.', kind: 'success' });
            await refresh();
        } catch (x) {
            setNotice({ text: x.message, kind: 'error' });
        } finally {
            setBusy(false);
        }
    }

    async function reverse(id) {
        if (!window.confirm('Reverse this sale with a compensating ledger entry?')) return;
        try {
            await operationsApi.reverseSale(id, 'Operator requested reversal');
            setNotice({ text: 'Sale reversed.', kind: 'success' });
            await refresh();
        } catch (x) {
            setNotice({ text: x.message, kind: 'error' });
        }
    }

    return (
        <div className="content-page">
            <PageHead eyebrow="SALES" title="Scan to sell" description="Scan a product, optionally select a batch, and deduct stock using FEFO/FIFO allocation." />
            <Notice value={error} kind="error" />
            <div className="operation-grid">
                <section className="operation-card">
                    <h2><ScanLine size={18} /> Product scanner</h2>
                    <form className="operation-form" onSubmit={add}>
                        <Field label="Barcode or internal code · press Enter" value={code} onChange={e => setCode(e.target.value)} inputRef={input} autoFocus />
                        <Field label="Quantity" type="number" min="0.000001" step="any" value={qty} onChange={e => setQty(e.target.value)} />
                        <Button type="submit"><Search size={15} /> Add product</Button>
                    </form>
                    <Notice value={notice.text} kind={notice.kind} />
                </section>
                <section className="operation-card">
                    <h2><ShoppingCart size={18} /> Current sale</h2>
                    {cart.length ? (
                        <>
                            <div className="cart-list">
                                {cart.map(x => (
                                    <div className="cart-row" key={x.product._id}>
                                        <span>
                                            <strong>{x.product.name}</strong>
                                            <small>{x.product.internalCode}</small>
                                            <select
                                                aria-label={`Batch for ${x.product.name}`}
                                                value={x.batchId}
                                                onChange={e => setCart(c => c.map(y => (y.product._id === x.product._id ? { ...y, batchId: e.target.value } : y)))}
                                            >
                                                <option value="">Automatic FEFO/FIFO</option>
                                                {x.batches.map(b => (
                                                    <option key={b._id} value={b._id}>
                                                        {b.batchCode || String(b._id).slice(-6)} · {formatDecimal(b.remainingQty, '0')} available · {b.expiryDate ? `Exp ${new Date(b.expiryDate).toLocaleDateString('en-IN')}` : 'No expiry'}
                                                    </option>
                                                ))}
                                            </select>
                                        </span>
                                        <label className="operation-field">
                                            <span>Line discount (₹)</span>
                                            <input
                                                type="number"
                                                min="0"
                                                step="0.01"
                                                value={x.discountAmount || '0'}
                                                onChange={e => setCart(c => c.map(y => (y.product._id === x.product._id ? { ...y, discountAmount: e.target.value } : y)))}
                                            />
                                        </label>
                                        <strong>{x.qty} {x.product.baseUom}</strong>
                                        <button className="icon-button" onClick={() => setCart(c => c.filter(y => y.product._id !== x.product._id))} aria-label="Remove item">
                                            <XCircle size={16} />
                                        </button>
                                    </div>
                                ))}
                            </div>
                            <Button onClick={sell} disabled={busy}>{busy ? 'Processing…' : 'Confirm sale'}</Button>
                        </>
                    ) : (
                        <p className="muted">Scan a product to add it to the sale.</p>
                    )}
                </section>
            </div>
            <h2 className="operation-section-title">Recent sales</h2>
            <DataTable
                columns={[
                    { key: 'id', label: 'Sale ID', render: r => String(r._id) },
                    { key: 'date', label: 'Date', render: r => new Date(r.soldAt).toLocaleString('en-IN') },
                    { key: 'source', label: 'Source' },
                    { key: 'status', label: 'Status' },
                    { key: 'lines', label: 'Lines', render: r => r.lines?.length || 0 },
                    { key: 'action', label: 'Action', render: r => (r.status === 'CONFIRMED' ? <button className="small-action" onClick={() => reverse(r._id)}>Reverse</button> : '—') }
                ]}
                rows={data || []}
            />
        </div>
    );
}

export function StockCountsPage() {
    const { data: history, refresh, error } = useLoad(() => operationsApi.stockCounts());
    const [batches, setBatches] = useState([]);
    const [counts, setCounts] = useState({});
    const [notes, setNotes] = useState('');
    const [notice, setNotice] = useState({ text: '', kind: 'success' });
    const [busy, setBusy] = useState(false);

    async function loadBatches() {
        try {
            const r = await operationsApi.allBatches({ limit: 5000 });
            const items = r.data || [];
            setBatches(items);
            setCounts(Object.fromEntries(items.map(b => [b._id, formatDecimal(b.remainingQty, '0')])));
        } catch (e) {
            setNotice({ text: e.message, kind: 'error' });
        }
    }

    useEffect(() => { loadBatches(); }, []);

    async function create() {
        const lines = batches.map(b => ({
            productId: b.productId?._id || b.productId,
            batchId: b._id,
            countedQty: counts[b._id] ?? '0'
        }));
        if (!lines.length) {
            setNotice({ text: 'No stock batches are available to count.', kind: 'error' });
            return;
        }
        setBusy(true);
        try {
            const r = await operationsApi.createStockCount({ notes, lines });
            const committed = await operationsApi.commitStockCount(r.data._id);
            setNotice({ text: `Physical count committed for ${committed.data.lines.length} batches.`, kind: 'success' });
            setNotes('');
            await loadBatches();
            await refresh();
        } catch (e) {
            setNotice({ text: e.message, kind: 'error' });
        } finally {
            setBusy(false);
        }
    }

    return (
        <div className="content-page">
            <PageHead
                eyebrow="PHYSICAL STOCK CONTROL"
                title="Stock counts"
                description="Record batch-level physical quantities and commit audited adjustments against system stock."
                action={<Button onClick={loadBatches}><RefreshCw size={15} /> Refresh batches</Button>}
            />
            <Notice value={error || notice.text} kind={error ? 'error' : notice.kind} />
            <section className="operation-card">
                <div className="job-head">
                    <div>
                        <h2>Current batch count</h2>
                        <p className="muted">Enter the physical quantity found for each listed batch. The system records the before/after difference in the stock ledger.</p>
                    </div>
                    <Button onClick={create} disabled={busy || !batches.length}>{busy ? 'Committing…' : 'Commit physical count'}</Button>
                </div>
                <Field label="Count notes" value={notes} onChange={e => setNotes(e.target.value)} />
                <DataTable
                    columns={[
                        { key: 'product', label: 'Product', render: b => b.productId?.name || '—' },
                        { key: 'batch', label: 'Batch', render: b => b.batchCode || String(b._id).slice(-6) },
                        { key: 'system', label: 'System quantity', render: b => formatDecimal(b.remainingQty, '0') },
                        { key: 'expiry', label: 'Expiry', render: b => b.expiryDate ? new Date(b.expiryDate).toLocaleDateString('en-IN') : '—' },
                        {
                            key: 'counted',
                            label: 'Physical quantity',
                            render: b => (
                                <input
                                    aria-label={`Physical quantity ${b.batchCode || b._id}`}
                                    type="number"
                                    min="0"
                                    step="any"
                                    value={counts[b._id] ?? '0'}
                                    onChange={e => setCounts(c => ({ ...c, [b._id]: e.target.value }))}
                                />
                            )
                        }
                    ]}
                    rows={batches}
                />
            </section>
            <h2 className="operation-section-title">Count history</h2>
            <DataTable
                columns={[
                    { key: 'date', label: 'Count date', render: r => new Date(r.countedAt).toLocaleString('en-IN') },
                    { key: 'status', label: 'Status' },
                    { key: 'lines', label: 'Batches counted', render: r => r.lines?.length || 0 },
                    { key: 'notes', label: 'Notes' }
                ]}
                rows={history || []}
            />
        </div>
    );
}

export function ReturnsPage() {
    const { data, refresh, error } = useLoad(() => operationsApi.returns());
    const { products } = useProductsVendors();
    const [lines, setLines] = useState([{ productId: '', qty: '1', disposition: 'RESALEABLE' }]);
    const [refundAmount, setRefundAmount] = useState('');
    const [originalSaleId, setOriginalSaleId] = useState('');
    const [notice, setNotice] = useState({ text: '', kind: 'success' });

    function updateLine(i, key, value) {
        setLines(prev => prev.map((line, index) => (index === i ? { ...line, [key]: value } : line)));
    }

    async function submit(e) {
        e.preventDefault();
        try {
            await operationsApi.createReturn({
                originalSaleId: originalSaleId || undefined,
                refundAmount: refundAmount || undefined,
                lines
            });
            setNotice({ text: 'Return recorded.', kind: 'success' });
            setLines([{ productId: '', qty: '1', disposition: 'RESALEABLE' }]);
            setRefundAmount('');
            setOriginalSaleId('');
            await refresh();
        } catch (x) {
            setNotice({ text: x.message, kind: 'error' });
        }
    }

    return (
        <div className="content-page">
            <PageHead eyebrow="RETURNS" title="Customer returns" description="Record mixed-condition return lines and keep refund values separate from saleable-stock restoration." />
            <Notice value={error} kind="error" />
            <section className="operation-card">
                <h2>Record a return</h2>
                <form className="operation-form" onSubmit={submit}>
                    {lines.map((line, i) => (
                        <div className="return-line" key={i}>
                            <div className="form-grid">
                                <Select label={`Product · line ${i + 1}`} required value={line.productId} onChange={e => updateLine(i, 'productId', e.target.value)}>
                                    <option value="">Select product</option>
                                    {products.map(p => <option key={p._id} value={p._id}>{p.name}</option>)}
                                </Select>
                                <Field label="Quantity" type="number" min="0.000001" step="any" required value={line.qty} onChange={e => updateLine(i, 'qty', e.target.value)} />
                                <Select label="Disposition" value={line.disposition} onChange={e => updateLine(i, 'disposition', e.target.value)}>
                                    <option value="RESALEABLE">Good — resaleable</option>
                                    <option value="DAMAGED">Damaged</option>
                                    <option value="EXPIRED">Expired</option>
                                </Select>
                            </div>
                            {lines.length > 1 && (
                                <button className="small-action" type="button" onClick={() => setLines(prev => prev.filter((_, index) => index !== i))}>
                                    Remove line
                                </button>
                            )}
                        </div>
                    ))}
                    <Button type="button" onClick={() => setLines(prev => [...prev, { productId: '', qty: '1', disposition: 'RESALEABLE' }])}>
                        Add return line
                    </Button>
                    <div className="form-grid">
                        <Field label="Refund amount" type="number" min="0" step="any" value={refundAmount} onChange={e => setRefundAmount(e.target.value)} />
                        <Field label="Original sale ID (optional)" value={originalSaleId} onChange={e => setOriginalSaleId(e.target.value)} />
                    </div>
                    <Button type="submit" disabled={lines.some(l => !l.productId)}>Record return</Button>
                    <Notice value={notice.text} kind={notice.kind} />
                </form>
            </section>
            <h2 className="operation-section-title">Return history</h2>
            <DataTable
                columns={[
                    { key: 'date', label: 'Date', render: r => new Date(r.returnedAt).toLocaleString('en-IN') },
                    { key: 'sale', label: 'Original sale', render: r => r.originalSaleId || '—' },
                    { key: 'refund', label: 'Refund', render: r => formatDecimal(r.refundAmount, '—') },
                    { key: 'lines', label: 'Lines', render: r => r.lines?.map(l => `${l.disposition}: ${formatDecimal(l.qty, '0')}`).join(', ') }
                ]}
                rows={data || []}
            />
        </div>
    );
}

export function LossesPage() {
    const { data, refresh, error } = useLoad(() => operationsApi.losses());
    const { products } = useProductsVendors();
    const [f, setF] = useState({ productId: '', qty: '1', type: 'DAMAGE', reason: '' });
    const [a, setA] = useState({ productId: '', batchId: '', qty: '1', direction: 'DECREASE', reason: '' });
    const [notice, setNotice] = useState({ text: '', kind: 'success' });

    async function submitLoss(e) {
        e.preventDefault();
        try {
            await operationsApi.createLoss(f);
            setNotice({ text: 'Loss recorded and saleable stock reduced.', kind: 'success' });
            setF(prev => ({ ...prev, qty: '1', reason: '' }));
            await refresh();
        } catch (x) {
            setNotice({ text: x.message, kind: 'error' });
        }
    }

    async function submitAdjustment(e) {
        e.preventDefault();
        try {
            await operationsApi.createAdjustment({ ...a, batchId: a.batchId || undefined });
            setNotice({ text: 'Physical stock adjustment recorded.', kind: 'success' });
            setA(prev => ({ ...prev, qty: '1', reason: '' }));
            await refresh();
        } catch (x) {
            setNotice({ text: x.message, kind: 'error' });
        }
    }

    return (
        <div className="content-page">
            <PageHead eyebrow="LOSSES & ADJUSTMENTS" title="Loss register" description="Record damage, expiry, theft and physical count differences as auditable stock events." />
            <Notice value={error} kind="error" />
            <div className="operation-grid">
                <section className="operation-card">
                    <h2><AlertTriangle size={18} /> Record loss</h2>
                    <form className="operation-form" onSubmit={submitLoss}>
                        <Select label="Product" required value={f.productId} onChange={e => setF({ ...f, productId: e.target.value })}>
                            <option value="">Select product</option>
                            {products.map(p => <option key={p._id} value={p._id}>{p.name}</option>)}
                        </Select>
                        <Select label="Loss type" value={f.type} onChange={e => setF({ ...f, type: e.target.value })}>
                            <option value="DAMAGE">Damage</option>
                            <option value="EXPIRY">Expiry</option>
                            <option value="THEFT">Theft</option>
                        </Select>
                        <Field label="Quantity" type="number" min="0.000001" step="any" value={f.qty} onChange={e => setF({ ...f, qty: e.target.value })} />
                        <Field label="Reason" required value={f.reason} onChange={e => setF({ ...f, reason: e.target.value })} />
                        <Button type="submit">Record loss</Button>
                    </form>
                </section>
                <section className="operation-card">
                    <h2><ClipboardList size={18} /> Physical count adjustment</h2>
                    <form className="operation-form" onSubmit={submitAdjustment}>
                        <Select label="Product" required value={a.productId} onChange={e => setA({ ...a, productId: e.target.value })}>
                            <option value="">Select product</option>
                            {products.map(p => <option key={p._id} value={p._id}>{p.name}</option>)}
                        </Select>
                        <Select label="Adjustment direction" value={a.direction} onChange={e => setA({ ...a, direction: e.target.value })}>
                            <option value="DECREASE">Decrease recorded stock</option>
                            <option value="INCREASE">Increase recorded stock</option>
                        </Select>
                        <Field label="Batch ID (required for increase)" value={a.batchId} onChange={e => setA({ ...a, batchId: e.target.value })} />
                        <Field label="Quantity difference" type="number" min="0.000001" step="any" value={a.qty} onChange={e => setA({ ...a, qty: e.target.value })} />
                        <Field label="Reason" required value={a.reason} onChange={e => setA({ ...a, reason: e.target.value })} />
                        <Button type="submit">Record adjustment</Button>
                    </form>
                </section>
            </div>
            <Notice value={notice.text} kind={notice.kind} />
            <h2 className="operation-section-title">Loss and adjustment history</h2>
            <DataTable
                columns={[
                    { key: 'date', label: 'Date', render: r => new Date(r.occurredAt).toLocaleString('en-IN') },
                    { key: 'type', label: 'Type' },
                    { key: 'product', label: 'Product', render: r => r.productId?.name || '—' },
                    { key: 'qty', label: 'Quantity', render: r => formatDecimal(r.qty, '—') },
                    { key: 'value', label: 'Estimated value', render: r => formatDecimal(r.estimatedValue, '—') },
                    { key: 'reason', label: 'Reason' }
                ]}
                rows={data || []}
            />
        </div>
    );
}

export function ImportsPage() {
    const [file, setFile] = useState(null);
    const [type, setType] = useState('sales');
    const [vendorId, setVendorId] = useState('');
    const [profileId, setProfileId] = useState('');
    const [profiles, setProfiles] = useState([]);
    const [job, setJob] = useState(null);
    const [notice, setNotice] = useState({ text: '', kind: 'success' });
    const [busy, setBusy] = useState(false);

    const [name, setName] = useState('');
    const [source, setSource] = useState('CUSTOM');
    const [codeCol, setCodeCol] = useState('Barcode');
    const [qtyCol, setQtyCol] = useState('Quantity');
    const [txCol, setTxCol] = useState('Transaction ID');
    const [priceCol, setPriceCol] = useState('Unit Price');

    const { vendors, products } = useProductsVendors();

    const loadProfiles = () => operationsApi.mappingProfiles().then(r => setProfiles(r.data || [])).catch(() => { });
    useEffect(() => { loadProfiles(); }, []);

    async function uploadFile() {
        if (!file) return;
        setBusy(true);
        try {
            const fd = new FormData();
            fd.append('file', file);
            const mapping = {
                ...(type === 'opening-stock' && vendorId ? { vendorId } : {}),
                ...(profileId ? { profileId } : {})
            };
            if (Object.keys(mapping).length > 0) fd.append('mapping', JSON.stringify(mapping));
            const r = await operationsApi.uploadImport(type, fd);
            setJob(r.data);
            setNotice({ text: 'Uploaded. Generate a preview before committing.', kind: 'success' });
        } catch (x) {
            setNotice({ text: x.message, kind: 'error' });
        } finally {
            setBusy(false);
        }
    }

    async function preview() {
        setBusy(true);
        try {
            const r = await operationsApi.previewImport(job._id);
            setJob(r.data);
            setNotice({ text: 'Preview ready. Review row outcomes.', kind: 'success' });
        } catch (x) {
            setNotice({ text: x.message, kind: 'error' });
        } finally {
            setBusy(false);
        }
    }

    async function commit() {
        setBusy(true);
        try {
            const r = await operationsApi.commitImport(job._id);
            setJob(r.data);
            setNotice({ text: 'Import committed.', kind: 'success' });
        } catch (x) {
            setNotice({ text: x.message, kind: 'error' });
        } finally {
            setBusy(false);
        }
    }

    async function saveProfile(e) {
        e.preventDefault();
        try {
            await operationsApi.createMappingProfile({
                name,
                source,
                importType: type === 'sales' ? 'SALES' : 'OPENING_STOCK',
                columns: { code: codeCol, qty: qtyCol, unitPrice: priceCol, externalTxId: txCol, unitPurchaseCost: priceCol }
            });
            setNotice({ text: 'Mapping profile saved.', kind: 'success' });
            setName('');
            await loadProfiles();
        } catch (x) {
            setNotice({ text: x.message, kind: 'error' });
        }
    }

    return (
        <div className="content-page">
            <PageHead eyebrow="BULK IMPORTS" title="Import transactions" description="Upload CSV or Excel, inspect row validation and explicitly commit accepted records." />
            <section className="operation-card">
                <h2><FileSpreadsheet size={18} /> Upload a file</h2>
                <div className="operation-form">
                    <div className="form-grid">
                        <Select label="Import type" value={type} onChange={e => { setType(e.target.value); setJob(null); setProfileId(''); }}>
                            <option value="sales">Sales transactions</option>
                            <option value="opening-stock">Opening stock</option>
                        </Select>
                        <Select label="Saved column mapping" value={profileId} onChange={e => setProfileId(e.target.value)}>
                            <option value="">Use standard columns</option>
                            {profiles.filter(p => p.importType === (type === 'sales' ? 'SALES' : 'OPENING_STOCK')).map(p => (
                                <option key={p._id} value={p._id}>{p.name} · {p.source}</option>
                            ))}
                        </Select>
                        {type === 'opening-stock' && (
                            <Select label="Default vendor" required value={vendorId} onChange={e => setVendorId(e.target.value)}>
                                <option value="">Select vendor</option>
                                {vendors.map(v => <option key={v._id} value={v._id}>{v.name}</option>)}
                            </Select>
                        )}
                    </div>
                    <label
                        className="upload-drop"
                        onDragOver={e => e.preventDefault()}
                        onDrop={e => { e.preventDefault(); setFile(e.dataTransfer.files?.[0] || null); }}
                    >
                        <Upload size={22} />
                        <strong>{file?.name || 'Choose a CSV or Excel file'}</strong>
                        <small>Maximum file size: 8 MB</small>
                        <input type="file" accept=".csv,.xlsx,.xls" onChange={e => setFile(e.target.files?.[0] || null)} />
                    </label>
                    <div className="job-actions">
                        <Button type="button" onClick={() => downloadImportTemplate(type === 'sales' ? 'SALES' : 'OPENING_STOCK')}>
                            Download template
                        </Button>
                        <Button onClick={uploadFile} disabled={!file || busy || (type === 'opening-stock' && !vendorId)}>
                            {busy ? 'Working…' : 'Upload file'}
                        </Button>
                    </div>
                    <Notice value={notice.text} kind={notice.kind} />
                </div>
            </section>

            <section className="operation-card">
                <h2>Save a column mapping profile</h2>
                <form className="operation-form" onSubmit={saveProfile}>
                    <div className="form-grid">
                        <Field label="Profile name" required value={name} onChange={e => setName(e.target.value)} />
                        <Select label="Billing source" value={source} onChange={e => setSource(e.target.value)}>
                            <option value="CUSTOM">Custom</option>
                            <option value="TALLY">Tally</option>
                            <option value="MARG">Marg</option>
                            <option value="VYAPAR">Vyapar</option>
                        </Select>
                        <Field label="Product code column" required value={codeCol} onChange={e => setCodeCol(e.target.value)} />
                        <Field label="Quantity column" required value={qtyCol} onChange={e => setQtyCol(e.target.value)} />
                        <Field label="Transaction ID column" value={txCol} onChange={e => setTxCol(e.target.value)} />
                        <Field label="Price / purchase cost column" value={priceCol} onChange={e => setPriceCol(e.target.value)} />
                    </div>
                    <Button type="submit" disabled={!name.trim()}>Save mapping profile</Button>
                </form>
            </section>

            {job && (
                <section className="operation-card import-job">
                    <div className="job-head">
                        <div>
                            <div className="eyebrow">IMPORT JOB</div>
                            <h2>{job.fileName}</h2>
                            <p className="muted">{job.state} · SHA-256: {job.fileChecksum}</p>
                        </div>
                        <div className="job-actions">
                            <Button onClick={preview} disabled={busy || job.state === 'COMMITTED'}>Preview rows</Button>
                            <Button onClick={commit} disabled={busy || job.state !== 'PREVIEW_READY' || !job.summary?.accepted}>Commit accepted</Button>
                            {job.state === 'FAILED' && (
                                <Button
                                    onClick={async () => {
                                        setBusy(true);
                                        try {
                                            const r = await operationsApi.reprocessImport(job._id);
                                            setJob(r.data);
                                            setNotice({ text: 'Failed import reset for explicit reprocessing. Review before committing.', kind: 'success' });
                                        } catch (e) {
                                            setNotice({ text: e.message, kind: 'error' });
                                        } finally {
                                            setBusy(false);
                                        }
                                    }}
                                >
                                    Reprocess failed job
                                </Button>
                            )}
                        </div>
                    </div>
                    {job.summary && (
                        <div className="operation-kpis">
                            {['accepted', 'rejected', 'duplicates', 'unresolved'].map(k => (
                                <div key={k}><strong>{job.summary[k] || 0}</strong><span>{k}</span></div>
                            ))}
                        </div>
                    )}
                    <DataTable
                        columns={[
                            { key: 'rowNumber', label: 'Row' },
                            { key: 'code', label: 'Code' },
                            { key: 'qty', label: 'Quantity' },
                            { key: 'status', label: 'Status' },
                            { key: 'errorReason', label: 'Reason' },
                            {
                                key: 'resolve',
                                label: 'Resolve product',
                                render: r => (
                                    r.status === 'UNRESOLVED' ? (
                                        <select
                                            defaultValue=""
                                            onChange={async e => {
                                                if (!e.target.value) return;
                                                try {
                                                    const out = await operationsApi.resolveImportRow(job._id, r.rowNumber, e.target.value);
                                                    setJob(out.data);
                                                    setNotice({ text: `Row ${r.rowNumber} mapped to selected product.`, kind: 'success' });
                                                } catch (x) {
                                                    setNotice({ text: x.message, kind: 'error' });
                                                }
                                            }}
                                        >
                                            <option value="">Choose product…</option>
                                            {products.map(p => <option key={p._id} value={p._id}>{p.name} · {p.internalCode}</option>)}
                                        </select>
                                    ) : '—'
                                )
                            }
                        ]}
                        rows={job.rows || []}
                    />
                </section>
            )}
        </div>
    );
}

export function AlertsPage() {
    const { data, refresh, error } = useLoad(() => operationsApi.alerts());
    const [notice, setNotice] = useState({ text: '', kind: 'success' });

    async function evaluate() {
        try {
            await operationsApi.evaluateAlerts();
            setNotice({ text: 'Alert evaluation completed.', kind: 'success' });
            await refresh();
        } catch (x) {
            setNotice({ text: x.message, kind: 'error' });
        }
    }

    async function acknowledge(id) {
        try {
            await operationsApi.acknowledgeAlert(id);
            setNotice({ text: 'Alert acknowledged.', kind: 'success' });
            await refresh();
        } catch (x) {
            setNotice({ text: x.message, kind: 'error' });
        }
    }

    return (
        <div className="content-page">
            <PageHead
                eyebrow="ALERTS"
                title="Replenishment alerts"
                description="Review product, vendor and section alerts based on configured par levels."
                action={<Button onClick={evaluate}><RefreshCw size={15} /> Evaluate stock</Button>}
            />
            <Notice value={error || notice.text} kind={error ? 'error' : notice.kind} />
            <DataTable
                columns={[
                    { key: 'scope', label: 'Scope' },
                    { key: 'title', label: 'Alert' },
                    {
                        key: 'current',
                        label: 'Current',
                        render: r => (
                            r.scope === 'SECTION'
                                ? `${(Number(formatDecimal(r.currentQty, '0')) * 100).toFixed(0)}%`
                                : formatDecimal(r.currentQty, '—')
                        )
                    },
                    {
                        key: 'threshold',
                        label: 'Threshold',
                        render: r => (
                            r.scope === 'SECTION'
                                ? `${(Number(formatDecimal(r.threshold, '0')) * 100).toFixed(0)}%`
                                : formatDecimal(r.threshold, '—')
                        )
                    },
                    { key: 'status', label: 'Status' },
                    {
                        key: 'action',
                        label: 'Action',
                        render: r => (r.status === 'OPEN' ? <button className="small-action" onClick={() => acknowledge(r._id)}>Acknowledge</button> : '—')
                    }
                ]}
                rows={data || []}
            />
        </div>
    );
}

export function ReportsPage() {
    const [type, setType] = useState('valuation');
    const [data, setData] = useState(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);

    async function load() {
        setBusy(true);
        try {
            const r = await operationsApi.report(type);
            setData(r.data);
            setError('');
        } catch (x) {
            setError(x.message);
        } finally {
            setBusy(false);
        }
    }

    useEffect(() => { load(); }, [type]);

    const rows = Array.isArray(data) ? data : data?.items || [];

    const renderCell = v => {
        if (v == null || v === '') return '—';
        if (typeof v === 'object') {
            if ('$numberDecimal' in v) return v.$numberDecimal;
            return v.name || v._id || JSON.stringify(v);
        }
        return String(v);
    };

    return (
        <div className="content-page">
            <PageHead eyebrow="REPORTS & INTELLIGENCE" title="Operational reports" description="Explore system-recorded stock, FIFO valuation, sales, purchases, losses and ledger history." />
            <section className="operation-card">
                <div className="report-toolbar">
                    <Select label="Report" value={type} onChange={e => setType(e.target.value)}>
                        {['valuation', 'inventory', 'vendors', 'sales', 'losses', 'purchases', 'prices', 'oversells', 'alerts', 'imports', 'ledger'].map(x => (
                            <option key={x} value={x}>{x[0].toUpperCase() + x.slice(1)}</option>
                        ))}
                    </Select>
                    <Button onClick={load} disabled={busy}><RefreshCw size={15} /> Refresh</Button>
                    <Button onClick={() => downloadReport(type).catch(e => setError(e.message))}><Upload size={15} /> Export CSV</Button>
                </div>
                <Notice value={error} kind="error" />
                {type === 'valuation' && data && (
                    <div className="valuation-total">
                        <span>FIFO inventory cost value</span>
                        <strong>₹{formatDecimal(data.totalCostValue, '0')}</strong>
                        <small>Method: {data.method}. System-recorded saleable stock only.</small>
                    </div>
                )}
                <DataTable
                    columns={
                        rows.length
                            ? Object.keys(rows[0]).slice(0, 8).map(k => ({ key: k, label: k, render: r => renderCell(r[k]) }))
                            : [{ key: 'empty', label: busy ? 'Loading report…' : 'Report' }]
                    }
                    rows={rows}
                />
            </section>
        </div>
    );
}