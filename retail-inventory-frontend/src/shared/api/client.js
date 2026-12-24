//const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000/api/v1').replace(/\/$/, '');
const API_BASE = (import.meta.env?.VITE_API_BASE_URL || 'http://localhost:4000/api/v1').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export async function apiRequest(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.body !== undefined && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  if (options.mutation) headers.set('Idempotency-Key', crypto.randomUUID());

  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers,
      credentials: 'include',
      body: options.body === undefined || options.body instanceof FormData
        ? options.body
        : JSON.stringify(options.body)
    });
  } catch {
    throw new ApiError('Cannot reach the backend. Check that the API is running and the URL is correct.', 0, 'NETWORK_ERROR');
  }

  if (response.status === 204) return null;
  let payload;
  try { payload = await response.json(); }
  catch { throw new ApiError('The server returned an unreadable response.', response.status, 'INVALID_RESPONSE'); }

  if (!response.ok || payload?.success === false) {
    throw new ApiError(payload?.error?.message || payload?.message || 'The request could not be completed.', response.status, payload?.error?.code || 'REQUEST_FAILED');
  }
  return payload;
}

export const authApi = {
  register: body => apiRequest('/auth/register', { method: 'POST', body, mutation: true }),
  login: body => apiRequest('/auth/login', { method: 'POST', body }),
  logout: () => apiRequest('/auth/logout', { method: 'POST', mutation: true }),
  me: () => apiRequest('/auth/me'),
  forgotPassword: body => apiRequest('/auth/forgot-password', { method: 'POST', body }),
  resetPassword: body => apiRequest('/auth/reset-password', { method: 'POST', body })
};

export const catalogueApi = {
  products: params => apiRequest(`/products?${new URLSearchParams(params)}`),
  categories: params => apiRequest(`/categories?${new URLSearchParams(params)}`),
  vendors: params => apiRequest(`/vendors?${new URLSearchParams(params)}`),
  createProduct: body => apiRequest('/products', { method: 'POST', body, mutation: true }),
  createCategory: body => apiRequest('/categories', { method: 'POST', body, mutation: true }),
  createVendor: body => apiRequest('/vendors', { method: 'POST', body, mutation: true }),
  prices: productId => apiRequest(`/products/${productId}/prices`),
  createPrice: body => apiRequest('/prices', { method: 'POST', body, mutation: true }),
  vendorProducts: params => apiRequest(`/vendor-products?${new URLSearchParams(params || {})}`),
  createVendorProduct: body => apiRequest('/vendor-products', { method: 'POST', body, mutation: true })
};

export const operationsApi = {
  inventory: params => apiRequest(`/inventory?${new URLSearchParams(params || {})}`),
  allBatches: params => apiRequest(`/inventory/batches?${new URLSearchParams(params || {})}`),
  stockCounts: () => apiRequest('/counts'),
  createStockCount: body => apiRequest('/counts', { method: 'POST', body, mutation: true }),
  commitStockCount: id => apiRequest(`/counts/${id}/commit`, { method: 'POST', body: {}, mutation: true }),
  receipts: params => apiRequest(`/receipts?${new URLSearchParams(params || {})}`),
  createReceipt: body => apiRequest('/receipts', { method: 'POST', body, mutation: true }),
  movements: params => apiRequest(`/inventory/movements?${new URLSearchParams(params || {})}`),
  sales: params => apiRequest(`/sales?${new URLSearchParams(params || {})}`),
  createSale: body => apiRequest('/sales', { method: 'POST', body, mutation: true }),
  reverseSale: (id, reason) => apiRequest(`/sales/${id}/reverse`, { method: 'POST', body: { reason }, mutation: true }),
  returns: params => apiRequest(`/returns?${new URLSearchParams(params || {})}`),
  createReturn: body => apiRequest('/returns', { method: 'POST', body, mutation: true }),
  losses: params => apiRequest(`/losses?${new URLSearchParams(params || {})}`),
  createLoss: body => apiRequest('/losses', { method: 'POST', body, mutation: true }),
  createAdjustment: body => apiRequest('/adjustments', { method: 'POST', body, mutation: true }),
  mappingProfiles: () => apiRequest('/imports/mappings'),
  createMappingProfile: body => apiRequest('/imports/mappings', { method: 'POST', body, mutation: true }),
  uploadImport: (type, formData) => apiRequest(`/imports/${type}/upload`, { method: 'POST', body: formData, mutation: true }),
  previewImport: id => apiRequest(`/imports/${id}/preview`),
  commitImport: id => apiRequest(`/imports/${id}/commit`, { method: 'POST', body: {}, mutation: true }),
  resolveImportRow: (id, rowNumber, productId) => apiRequest(`/imports/${id}/rows/${rowNumber}/resolve`, { method: 'POST', body: { productId }, mutation: true }),
  reprocessImport: id => apiRequest(`/imports/${id}/reprocess`, { method: 'POST', body: {}, mutation: true }),
  alerts: params => apiRequest(`/alerts?${new URLSearchParams(params || {})}`),
  evaluateAlerts: () => apiRequest('/alerts/evaluate', { method: 'POST', body: {}, mutation: true }),
  acknowledgeAlert: id => apiRequest(`/alerts/${id}/acknowledge`, { method: 'POST', body: {}, mutation: true }),
  report: (name, params) => apiRequest(`/reports/${name}?${new URLSearchParams(params || {})}`)
};

catalogueApi.lookup = code => apiRequest(`/products/lookup?${new URLSearchParams({ code })}`);

export async function downloadReport(name) {
  const response = await fetch(`${API_BASE}/reports/${name}?format=csv`, { credentials: 'include' });
  if (!response.ok) { let message = 'Could not export report.'; try { const p = await response.json(); message = p?.error?.message || message; } catch { } throw new ApiError(message, response.status, 'REPORT_EXPORT_FAILED'); }
  const blob = await response.blob(); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `${name}-report.csv`; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}

export async function downloadImportTemplate(type) {
  const response = await fetch(`${API_BASE}/imports/template?type=${encodeURIComponent(type)}`, { credentials: 'include' });
  if (!response.ok) throw new ApiError('Could not download import template.', response.status, 'TEMPLATE_DOWNLOAD_FAILED');
  const blob = await response.blob(); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `${type.toLowerCase()}-import-template.csv`; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}
