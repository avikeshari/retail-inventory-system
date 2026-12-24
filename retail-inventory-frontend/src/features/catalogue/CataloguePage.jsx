import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Search, Package, Tags, Truck, X, RefreshCw } from 'lucide-react';
import { catalogueApi } from '../../shared/api/client';
import { Button, Field, Notice } from '../../shared/components/Field';
import { formatDecimal } from '../../shared/utils/decimal';

const INITIAL_FORM = {
  name: '',
  categoryId: '',
  brand: '',
  variant: '',
  baseUom: 'PCS',
  manufacturerBarcode: '',
  parLevelQty: '',
  requiresExpiry: false,
  gstin: '',
  contactName: '',
  phone: '',
  email: '',
  address: ''
};

function Modal({ title, onClose, children }) {
  return (
    <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="modal">
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="icon-button" onClick={onClose} aria-label="Close"><X size={19} /></button>
        </div>
        {children}
      </section>
    </div>
  );
}

export function CataloguePage({ type = 'products' }) {
  const config = {
    products: { title: 'Products', description: 'Manage the items your shop sells.', icon: Package, empty: 'No products added yet.', create: 'Add product' },
    categories: { title: 'Categories', description: 'Organise products and expiry requirements.', icon: Tags, empty: 'No categories added yet.', create: 'Add category' },
    vendors: { title: 'Vendors', description: 'Keep your supplier directory up to date.', icon: Truck, empty: 'No vendors added yet.', create: 'Add vendor' }
  }[type];

  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modal, setModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [form, setForm] = useState(INITIAL_FORM);

  const [categories, setCategories] = useState([]);
  const [vendors, setVendors] = useState([]);
  const [vendorMappings, setVendorMappings] = useState([]);
  const [mappingForm, setMappingForm] = useState({ productId: '', vendorId: '', vendorItemCode: '', packUom: 'BOX', packToBaseFactor: '1' });

  const [priceProduct, setPriceProduct] = useState(null);
  const [priceRows, setPriceRows] = useState([]);
  const [priceForm, setPriceForm] = useState({
    priceType: 'PURCHASE',
    unitPrice: '',
    taxInclusive: true,
    effectiveFrom: new Date().toISOString().slice(0, 10)
  });
  const [priceError, setPriceError] = useState('');

  async function load() {
    setLoading(true);
    setError('');
    try {
      const result = await catalogueApi[type]({ page: 1, limit: 100 });
      setItems(result.data?.items || []);
      setTotal(result.data?.total || 0);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setQuery('');
    load();
    if (type === 'products') {
      catalogueApi.categories({ page: 1, limit: 100 }).then(r => setCategories(r.data?.items || [])).catch(() => { });
      catalogueApi.vendors({ page: 1, limit: 100 }).then(r => setVendors(r.data?.items || [])).catch(() => { });
      catalogueApi.vendorProducts({ page: 1, limit: 100 }).then(r => setVendorMappings(r.data?.items || [])).catch(() => { });
    }
  }, [type]);

  const filtered = useMemo(
    () => items.filter(item =>
      [item.name, item.brand, item.internalCode, item.manufacturerBarcode, item.email]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(query.toLowerCase())
    ),
    [items, query]
  );

  function update(key, value) {
    setForm(current => ({ ...current, [key]: value }));
  }

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    setFormError('');
    try {
      if (type === 'products') {
        const body = { name: form.name, baseUom: form.baseUom };
        if (form.categoryId) body.categoryId = form.categoryId;
        if (form.brand) body.brand = form.brand;
        if (form.variant) body.variant = form.variant;
        if (form.manufacturerBarcode) body.manufacturerBarcode = form.manufacturerBarcode;
        if (form.parLevelQty) body.parLevelQty = form.parLevelQty;
        await catalogueApi.createProduct(body);
      } else if (type === 'categories') {
        await catalogueApi.createCategory({ name: form.name, requiresExpiry: form.requiresExpiry });
      } else {
        const body = { name: form.name };
        for (const key of ['gstin', 'contactName', 'phone', 'email', 'address']) {
          if (form[key]) body[key] = form[key];
        }
        await catalogueApi.createVendor(body);
      }
      setModal(false);
      setForm(INITIAL_FORM);
      await load();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function saveVendorMapping(e) {
    e.preventDefault();
    setError('');
    try {
      await catalogueApi.createVendorProduct({
        productId: mappingForm.productId,
        vendorId: mappingForm.vendorId,
        packUom: mappingForm.packUom,
        packToBaseFactor: mappingForm.packToBaseFactor,
        ...(mappingForm.vendorItemCode ? { vendorItemCode: mappingForm.vendorItemCode } : {})
      });
      const r = await catalogueApi.vendorProducts({ page: 1, limit: 100 });
      setVendorMappings(r.data?.items || []);
      setMappingForm({ productId: '', vendorId: '', vendorItemCode: '', packUom: 'BOX', packToBaseFactor: '1' });
    } catch (err) {
      setError(err.message);
    }
  }

  async function openPrices(item) {
    setPriceProduct(item);
    setPriceError('');
    try {
      const r = await catalogueApi.prices(item._id);
      setPriceRows(r.data || []);
    } catch (err) {
      setPriceError(err.message);
    }
  }

  async function savePrice(e) {
    e.preventDefault();
    setPriceError('');
    try {
      await catalogueApi.createPrice({
        productId: priceProduct._id,
        priceType: priceForm.priceType,
        unitPrice: priceForm.unitPrice,
        taxInclusive: priceForm.taxInclusive,
        effectiveFrom: new Date(priceForm.effectiveFrom).toISOString()
      });
      const r = await catalogueApi.prices(priceProduct._id);
      setPriceRows(r.data || []);
      setPriceForm(prev => ({ ...prev, unitPrice: '' }));
    } catch (err) {
      setPriceError(err.message);
    }
  }

  const Icon = config.icon;

  return (
    <div className="content-page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">SHOP CATALOGUE</div>
          <h1>{config.title}</h1>
          <p>{config.description}</p>
        </div>
        <Button onClick={() => { setFormError(''); setModal(true); }}>
          <Plus size={17} />{config.create}
        </Button>
      </div>

      <div className="table-card">
        <div className="table-toolbar">
          <div className="table-count"><strong>{total}</strong> {config.title.toLowerCase()} in this shop</div>
          <div className="search-box">
            <Search size={16} />
            <input placeholder={`Search ${config.title.toLowerCase()}…`} value={query} onChange={e => setQuery(e.target.value)} />
          </div>
          <button className="icon-button" onClick={load} title="Refresh"><RefreshCw size={17} /></button>
        </div>

        {error && <div className="table-message"><Notice type="error">{error}</Notice></div>}

        {loading ? (
          <div className="table-message"><span className="spinner spinner-dark" /> Loading {config.title.toLowerCase()}…</div>
        ) : filtered.length === 0 ? (
          <div className="empty-state">
            <span className="empty-icon"><Icon size={25} /></span>
            <h3>{query ? 'No matching records' : config.empty}</h3>
            <p>{query ? 'Try another search term.' : `Create your first ${type === 'products' ? 'product' : type.slice(0, -1)} to get started.`}</p>
            {!query && <Button variant="secondary" onClick={() => setModal(true)}><Plus size={16} />{config.create}</Button>}
          </div>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  {type === 'products' ? (
                    <><th>Product</th><th>Internal code</th><th>Barcode</th><th>Base unit</th><th>Price history</th><th>Status</th></>
                  ) : type === 'categories' ? (
                    <><th>Category</th><th>Expiry tracking</th><th>Status</th></>
                  ) : (
                    <><th>Vendor</th><th>Contact</th><th>Email</th><th>Status</th></>
                  )}
                </tr>
              </thead>
              <tbody>
                {filtered.map(item => (
                  <tr key={item._id}>
                    {type === 'products' ? (
                      <>
                        <td>
                          <div className="primary-cell">{item.name}</div>
                          <div className="secondary-cell">{[item.brand, item.variant].filter(Boolean).join(' · ') || '—'}</div>
                        </td>
                        <td><span className="code-pill">{item.internalCode || '—'}</span></td>
                        <td>{item.manufacturerBarcode || '—'}</td>
                        <td>{item.baseUom || '—'}</td>
                        <td><button className="small-action" onClick={() => openPrices(item)}>View prices</button></td>
                        <td><span className={`status-pill ${item.status === 'ACTIVE' ? 'status-active' : 'status-muted'}`}>{item.status || 'ACTIVE'}</span></td>
                      </>
                    ) : type === 'categories' ? (
                      <>
                        <td><div className="primary-cell">{item.name}</div></td>
                        <td>{item.requiresExpiry ? 'Required' : 'Not required'}</td>
                        <td><span className={`status-pill ${item.status === 'ACTIVE' ? 'status-active' : 'status-muted'}`}>{item.status || 'ACTIVE'}</span></td>
                      </>
                    ) : (
                      <>
                        <td>
                          <div className="primary-cell">{item.name}</div>
                          {item.gstin && <div className="secondary-cell">GSTIN: {item.gstin}</div>}
                        </td>
                        <td>{item.contactName || item.phone || '—'}</td>
                        <td>{item.email || '—'}</td>
                        <td><span className={`status-pill ${item.status === 'ACTIVE' ? 'status-active' : 'status-muted'}`}>{item.status || 'ACTIVE'}</span></td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {type === 'products' && (
        <section className="operation-card catalogue-mapping">
          <h2>Vendor product mappings</h2>
          <form className="operation-form" onSubmit={saveVendorMapping}>
            <div className="form-grid">
              <label className="field">
                <span className="field-label">Product</span>
                <select className="input" required value={mappingForm.productId} onChange={e => setMappingForm({ ...mappingForm, productId: e.target.value })}>
                  <option value="">Select product</option>
                  {items.map(p => <option key={p._id} value={p._id}>{p.name}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Vendor</span>
                <select className="input" required value={mappingForm.vendorId} onChange={e => setMappingForm({ ...mappingForm, vendorId: e.target.value })}>
                  <option value="">Select vendor</option>
                  {vendors.map(v => <option key={v._id} value={v._id}>{v.name}</option>)}
                </select>
              </label>
            </div>
            <div className="form-grid">
              <Field label="Vendor SKU / code" value={mappingForm.vendorItemCode} onChange={e => setMappingForm({ ...mappingForm, vendorItemCode: e.target.value })} />
              <label className="field">
                <span className="field-label">Pack UoM</span>
                <select className="input" value={mappingForm.packUom} onChange={e => setMappingForm({ ...mappingForm, packUom: e.target.value })}>
                  <option>PCS</option><option>G</option><option>ML</option><option>KG</option><option>L</option><option>PACK</option><option>BOX</option><option>CARTON</option>
                </select>
              </label>
              <Field label="Pack to base factor" type="number" min="0.000001" step="any" value={mappingForm.packToBaseFactor} onChange={e => setMappingForm({ ...mappingForm, packToBaseFactor: e.target.value })} />
            </div>
            <Button type="submit" disabled={!mappingForm.productId || !mappingForm.vendorId}>Save vendor mapping</Button>
          </form>
          <div className="table-scroll">
            <table>
              <thead><tr><th>Product</th><th>Vendor</th><th>Pack</th><th>Conversion</th></tr></thead>
              <tbody>
                {vendorMappings.map(m => (
                  <tr key={m._id}>
                    <td>{m.productId?.name || '—'}</td>
                    <td>{m.vendorId?.name || '—'}</td>
                    <td>{m.packUom || '—'}</td>
                    <td>{formatDecimal(m.packToBaseFactor, '—')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {modal && (
        <Modal title={config.create} onClose={() => setModal(false)}>
          <form className="modal-form" onSubmit={submit}>
            {formError && <Notice type="error">{formError}</Notice>}
            <Field
              label={type === 'products' ? 'Product name' : type === 'categories' ? 'Category name' : 'Vendor name'}
              value={form.name}
              onChange={e => update('name', e.target.value)}
              required
              minLength={2}
              maxLength={type === 'products' ? 160 : 120}
              placeholder="Enter name"
            />
            {type === 'products' && (
              <>
                <div className="form-grid">
                  <Field label="Brand (optional)" value={form.brand} onChange={e => update('brand', e.target.value)} maxLength={100} />
                  <Field label="Variant (optional)" value={form.variant} onChange={e => update('variant', e.target.value)} maxLength={120} />
                </div>
                <div className="form-grid">
                  <label className="field">
                    <span className="field-label">Category</span>
                    <select className="input" value={form.categoryId} onChange={e => update('categoryId', e.target.value)}>
                      <option value="">No category</option>
                      {categories.map(c => <option key={c._id} value={c._id}>{c.name}</option>)}
                    </select>
                  </label>
                  <label className="field">
                    <span className="field-label">Base unit</span>
                    <select className="input" value={form.baseUom} onChange={e => update('baseUom', e.target.value)}>
                      <option value="PCS">Pieces (PCS)</option>
                      <option value="G">Grams (G)</option>
                      <option value="ML">Millilitres (ML)</option>
                    </select>
                  </label>
                  <Field label="Par level quantity" value={form.parLevelQty} onChange={e => update('parLevelQty', e.target.value)} placeholder="e.g. 10" inputMode="decimal" />
                </div>
                <Field label="Manufacturer barcode (optional)" value={form.manufacturerBarcode} onChange={e => update('manufacturerBarcode', e.target.value)} maxLength={80} />
              </>
            )}
            {type === 'categories' && (
              <label className="check-row">
                <input type="checkbox" checked={form.requiresExpiry} onChange={e => update('requiresExpiry', e.target.checked)} />
                Require batch expiry tracking for this category
              </label>
            )}
            {type === 'vendors' && (
              <>
                <div className="form-grid">
                  <Field label="Contact person" value={form.contactName} onChange={e => update('contactName', e.target.value)} maxLength={100} />
                  <Field label="Phone" value={form.phone} onChange={e => update('phone', e.target.value)} maxLength={20} />
                </div>
                <div className="form-grid">
                  <Field label="Email" type="email" value={form.email} onChange={e => update('email', e.target.value)} />
                  <Field label="GSTIN" value={form.gstin} onChange={e => update('gstin', e.target.value.toUpperCase())} minLength={15} maxLength={15} />
                </div>
                <label className="field">
                  <span className="field-label">Address</span>
                  <textarea className="input textarea" value={form.address} onChange={e => update('address', e.target.value)} maxLength={500} />
                </label>
              </>
            )}
            <div className="modal-actions">
              <Button type="button" variant="ghost" onClick={() => setModal(false)}>Cancel</Button>
              <Button type="submit" loading={saving}>Save {type === 'products' ? 'product' : type === 'categories' ? 'category' : 'vendor'}</Button>
            </div>
          </form>
        </Modal>
      )}

      {priceProduct && (
        <Modal title={`Price history · ${priceProduct.name}`} onClose={() => setPriceProduct(null)}>
          {priceError && <Notice type="error">{priceError}</Notice>}
          <form className="modal-form" onSubmit={savePrice}>
            <div className="form-grid">
              <label className="field">
                <span className="field-label">Price type</span>
                <select className="input" value={priceForm.priceType} onChange={e => setPriceForm({ ...priceForm, priceType: e.target.value })}>
                  <option value="PURCHASE">Purchase</option>
                  <option value="SELLING">Selling</option>
                  <option value="MRP">MRP</option>
                </select>
              </label>
              <Field label="Unit price" type="number" min="0" step="any" required value={priceForm.unitPrice} onChange={e => setPriceForm({ ...priceForm, unitPrice: e.target.value })} />
              <Field label="Effective from" type="date" required value={priceForm.effectiveFrom} onChange={e => setPriceForm({ ...priceForm, effectiveFrom: e.target.value })} />
            </div>
            <label className="check-row">
              <input type="checkbox" checked={priceForm.taxInclusive} onChange={e => setPriceForm({ ...priceForm, taxInclusive: e.target.checked })} />
              Tax-inclusive price
            </label>
            <Button type="submit">Add price record</Button>
          </form>
          <div className="table-scroll">
            <table>
              <thead><tr><th>Type</th><th>Price</th><th>Tax</th><th>From</th><th>To</th></tr></thead>
              <tbody>
                {priceRows.map(row => (
                  <tr key={row._id}>
                    <td>{row.priceType}</td>
                    <td>{formatDecimal(row.unitPrice, '—')}</td>
                    <td>{row.taxInclusive ? 'Inclusive' : 'Exclusive'}</td>
                    <td>{new Date(row.effectiveFrom).toLocaleDateString('en-IN')}</td>
                    <td>{row.effectiveTo ? new Date(row.effectiveTo).toLocaleDateString('en-IN') : 'Current'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Modal>
      )}
    </div>
  );
}