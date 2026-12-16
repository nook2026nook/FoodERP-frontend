import axios from 'axios';

const API_BASE = import.meta.env.VITE_API_URL || '/api';

const api = axios.create({
  baseURL: API_BASE,
  headers: {
    'Content-Type': 'application/json'
  }
});

// Formulation vault token: kept in memory only, so a page reload locks the vault again.
let vaultToken = null;
export const setVaultToken = (token) => { vaultToken = token; };
export const hasVaultToken = () => Boolean(vaultToken);

// Request interceptor to add JWT token
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('erp_jwt_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  if (vaultToken) {
    config.headers['x-vault-token'] = vaultToken;
  }
  return config;
});

// Response interceptor to handle 401 errors
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.data?.code === 'VAULT_LOCKED') {
      vaultToken = null;
    }
    // A wrong passcode is also a 401; it must not sign the user out.
    if (error.response?.status === 401 && !error.config?.keepSessionOn401) {
      // Token expired or invalid - redirect to login
      localStorage.removeItem('erp_jwt_token');
      localStorage.removeItem('erp_current_user');
      window.location.href = '/';
    }
    // A read that failed because of the server (not a rejected input) leaves a screen looking empty.
    const status = error.response?.status;
    if (error.config?.method === 'get' && !axios.isCancel(error) && (!status || status >= 500)) {
      window.dispatchEvent(new Event('erp:server-error'));
    }
    return Promise.reject(error);
  }
);

// Auth endpoints
export const authAPI = {
  login: (email, password) =>
    api.post('/auth/login', { email, password }, { keepSessionOn401: true }),

  getCurrentUser: () =>
    api.get('/auth/me'),

  changePassword: (currentPassword, newPassword) =>
    api.post('/auth/change-password', { currentPassword, newPassword }, { keepSessionOn401: true })
};

// Future demand & material forecast (menu 'future_forecast'). params: { horizon, lookback_days, growth_pct, basis }.
export const forecastAPI = {
  get: (params) => api.get('/forecast', { params }),
  // The CSV as text (an error still arrives as JSON, parsed here so errorMessage() can read it).
  exportCsv: (params) => api.get('/forecast/export.csv', { params, responseType: 'text' }).catch((e) => {
    if (typeof e.response?.data === 'string') {
      try { e.response.data = JSON.parse(e.response.data); } catch { /* not JSON: keep the text */ }
    }
    throw e;
  })
};

// The logged-in user's own settings.
export const usersAPI = {
  // Sidebar order: an array of menu ids; null or [] goes back to the default order.
  saveMenuOrder: (menuOrder) => api.put('/users/me/menu-order', { menu_order: menuOrder })
};

/** Readable message from an API error. */
// The API sends `error` as a string; proxies/hosts (e.g. Vercel 404s) send { code, message }.
export const errorMessage = (e, fallback) => {
  const err = e?.response?.data?.error;
  if (typeof err === 'string') return err;
  if (err && typeof err.message === 'string') return err.message;
  return fallback;
};

// Formulation vault endpoints
export const vaultAPI = {
  status: () => api.get('/vault/status'),
  unlock: (passcode) => api.post('/vault/unlock', { passcode }, { keepSessionOn401: true }),
  changePasscode: (currentPasscode, newPasscode) =>
    api.post('/vault/change-passcode', { currentPasscode, newPasscode }, { keepSessionOn401: true }),
  // Forgotten passcode: an administrator confirms with their own login password.
  resetPasscode: (accountPassword, newPasscode) =>
    api.post('/vault/change-passcode', { accountPassword, newPasscode }, { keepSessionOn401: true })
};

// Suppliers endpoints
export const suppliersAPI = {
  getAll: () => api.get('/suppliers'),
  create: (data) => api.post('/suppliers', data),
  delete: (id) => api.delete(`/suppliers/${id}`)
};

// Master Items endpoints
export const itemsAPI = {
  getAll: (category) =>
    api.get('/items', { params: category ? { category } : {} }),
  create: (data) => api.post('/items', data),
  update: (id, data) => api.put(`/items/${id}`, data),
  delete: (id) => api.delete(`/items/${id}`)
};

// Warehouse Lots endpoints
export const lotsAPI = {
  getAll: (activeOnly = false) =>
    api.get('/lots', { params: { active_only: activeOnly } }),
  receive: (data) => api.post('/lots/receive', data),
  update: (id, data) => api.put(`/lots/${id}`, data),
  delete: (id) => api.delete(`/lots/${id}`)
};

// Recipes endpoints (all but options need the vault token)
export const recipesAPI = {
  options: () => api.get('/recipes/options'),
  getAll: () => api.get('/recipes'),
  getById: (id) => api.get(`/recipes/${id}`),
  preview: (data) => api.post('/recipes/preview', data),
  create: (data) => api.post('/recipes', data),
  update: (id, data) => api.put(`/recipes/${id}`, data),
  delete: (id) => api.delete(`/recipes/${id}`)
};

// Production Batches endpoints
export const batchesAPI = {
  getAll: () => api.get('/batches'),
  getById: (id) => api.get(`/batches/${id}`),
  bakingRequirements: (params) => api.get('/batches/baking-requirements', { params }),
  packagingRequirements: (id, counts) => api.get(`/batches/${id}/packaging-requirements`, { params: counts }),
  plan: (data) => api.post('/batches/plan', data),
  saveBaking: (data) => api.post('/batches/baking', data),
  saveBakingGroup: (data) => api.post('/batches/baking/group', data),
  updateBaking: (id, data) => api.put(`/batches/${id}/baking`, data),
  savePackaging: (id, data) => api.put(`/batches/${id}/packaging`, data),
  savePackagingGroup: (data) => api.post('/batches/packaging/group', data),
  setStatus: (id, status, note) => api.patch(`/batches/${id}/status`, { status, note }),
  delete: (id) => api.delete(`/batches/${id}`)
};

// Production Planning: order boxes -> batches, bins and material pull list
export const planningAPI = {
  calculate: (data) => api.post('/planning/calculate', data),
  listPlans: () => api.get('/planning/plans'),
  createPlan: (data) => api.post('/planning/plans', data),
  updatePlan: (id, data) => api.put(`/planning/plans/${id}`, data),
  deletePlan: (id) => api.delete(`/planning/plans/${id}`)
};

// Shipments endpoints
export const shipmentsAPI = {
  getAll: (params) => api.get('/shipments', { params }),
  create: (data) => api.post('/shipments', data),
  delete: (id) => api.delete(`/shipments/${id}`),
  // Map one invoice line to a production batch (format = 575g/312g stock of that batch).
  mapLineBatch: (lineId, data) => api.put(`/shipments/lines/${lineId}/batch`, data),
  allocateLine: (lineId) => api.post(`/shipments/lines/${lineId}/allocate`, {}),
  releaseLine: (lineId) => api.post(`/shipments/lines/${lineId}/release`, {}),
  // Takes a line's stock back (admin or shipping clerk); resetProduct also clears its recipe, size and unit (QuickBooks lines).
  unmapLine: (lineId, resetProduct = false) => api.post(`/shipments/lines/${lineId}/unmap`, resetProduct ? { reset_product: true } : {})
};

// Finished goods (ready-to-ship) endpoints
export const inventoryAPI = {
  readyToShip: () => api.get('/inventory/ready-to-ship'),
  batches: (params) => api.get('/inventory/batches', { params }),
  openBox: (batchId, format, boxes) => api.post('/inventory/open-box', { batch_id: batchId, format, boxes }),
  setStock: (batchId, format, boxes, bags) => api.post('/inventory/set-stock', { batch_id: batchId, format, boxes, bags })
};

// Reports endpoints
export const reportsAPI = {
  getShipments: (timeframe) =>
    api.get('/reports/shipments', { params: { timeframe } }),
  getWastage: () => api.get('/reports/wastage'),
  getInventoryValue: () => api.get('/reports/inventory-value')
};

// FSMA mock recall endpoints
export const recallAPI = {
  search: (q) => api.get('/recall/search', { params: { q } }),
  byBatch: (batchNumber) => api.get(`/recall/batch/${encodeURIComponent(batchNumber)}`),
  byLot: (lotNumber) => api.get(`/recall/lot/${encodeURIComponent(lotNumber)}`),
  traceability: (q) => api.get('/recall/traceability', { params: { q } })
};

// QuickBooks endpoints
export const qboAPI = {
  getStatus: () => api.get('/qbo/status'),
  // The server issues a one-time state; the browser then goes to Intuit's consent page.
  connect: async () => {
    const { data } = await api.post('/qbo/connect-url');
    window.location.href = data.url;
  },
  disconnect: () => api.post('/qbo/disconnect'),
  syncInvoices: () => api.post('/qbo/sync-invoices'),
  setSyncStartDate: (startDate, removeEarlier = false, endDate = null) =>
    api.put('/qbo/sync-start-date', { start_date: startDate || null, end_date: endDate || null, remove_earlier: removeEarlier }),
  getItems: () => api.get('/qbo/items'),
  getItemMappings: () => api.get('/qbo/item-mappings'),
  createMapping: (data) => api.post('/qbo/item-mappings', data),
  updateMapping: (id, data) => api.put(`/qbo/item-mappings/${id}`, data),
  deleteMapping: (id) => api.delete(`/qbo/item-mappings/${id}`),
  // Put a corrected mapping on invoice lines already synced; dryRun only reports what would change.
  reapplyMapping: (id, dryRun) => api.post(`/qbo/item-mappings/${id}/reapply`, {}, { params: { dryRun: dryRun ? 'true' : 'false' } }),
  getSyncLog: () => api.get('/qbo/sync-log'),
  openLines: () => api.get('/shipments/open-lines'),
  allocateLine: (lineId, batchId) => api.post(`/shipments/lines/${lineId}/allocate`, { batch_id: batchId || null }),
  releaseLine: (lineId) => api.post(`/shipments/lines/${lineId}/release`)
};

// Amazon Vendor Central (purchase orders) endpoints
export const amazonAPI = {
  getStatus: () => api.get('/amazon/status'),
  sync: (changedAfter) => api.post('/amazon/sync', changedAfter ? { changed_after: changedAfter } : {}),
  getPurchaseOrders: (params) => api.get('/amazon/purchase-orders', { params }),
  getPurchaseOrder: (poNumber) => api.get(`/amazon/purchase-orders/${encodeURIComponent(poNumber)}`),
  // params { unmapped: 'true' }: { mappings, unmapped } with a suggested size per unmapped SKU; else the plain list.
  getItemMap: (params) => api.get('/amazon/item-map', { params }),
  saveItemMap: (data) => api.put('/amazon/item-map', data),
  getShipments: (params) => api.get('/amazon/shipments', { params }),
  createShipment: (poNumbers) => api.post('/amazon/shipments', { po_numbers: poNumbers }),
  getShipment: (id) => api.get(`/amazon/shipments/${id}`),
  updateShipment: (id, data) => api.put(`/amazon/shipments/${id}`, data),
  saveCartons: (id, cartons) => api.put(`/amazon/shipments/${id}/cartons`, { cartons }),
  getBatchSuggestions: (id) => api.get(`/amazon/shipments/${id}/batch-suggestions`),
  autoPack: (id) => api.post(`/amazon/shipments/${id}/auto-pack`, {}),
  saveTracking: (id, cartons) => api.put(`/amazon/shipments/${id}/tracking`, cartons),
  // action: 'ready' (deducts stock) | 'draft' | 'cancel'
  moveShipment: (id, action) => api.post(`/amazon/shipments/${id}/${action}`, {}),
  getAsnPreview: (id) => api.get(`/amazon/shipments/${id}/asn-preview`),
  submitAsn: (id) => api.post(`/amazon/shipments/${id}/submit-asn`, {}),
  checkAsn: (id) => api.post(`/amazon/shipments/${id}/check-asn`, {}),
  // Printable HTML; errors still come back as JSON text, parsed here so errorMessage() can read them.
  getLabelsHtml: (id) => api.get(`/amazon/shipments/${id}/labels`, { responseType: 'text' }).catch((e) => {
    if (typeof e.response?.data === 'string') {
      try { e.response.data = JSON.parse(e.response.data); } catch { /* not JSON: keep the text */ }
    }
    throw e;
  }),
  // File mode: fill Amazon's ASN spreadsheet. prep = what to set in Vendor Central first; check = dry run; download = filled .xlsx (blob).
  getAsnSheetPrep: (id) => api.get(`/amazon/shipments/${id}/asn-sheet-prep`),
  checkAsnSheet: (id, xlsxBase64) => api.post(`/amazon/shipments/${id}/asn-spreadsheet`, { xlsx_base64: xlsxBase64 }, { params: { dryRun: 'true' } }),
  downloadAsnSheet: (id, xlsxBase64) => api.post(`/amazon/shipments/${id}/asn-spreadsheet`, { xlsx_base64: xlsxBase64 }, { params: { dryRun: 'false' }, responseType: 'blob' }).catch(async (e) => {
    if (e.response?.data instanceof Blob) {
      try { e.response.data = JSON.parse(await e.response.data.text()); } catch { /* not JSON: keep the blob */ }
    }
    throw e;
  }),
  getSettings: () => api.get('/amazon/settings'),
  saveSettings: (data) => api.put('/amazon/settings', data),
  // File mode: Vendor Central shipment details CSV. dryRun=true only reports what would change.
  // File mode: Vendor Central "Export PO items to CSV" (creates / updates POs and their items).
  importPoItems: (csv, dryRun) => api.post('/amazon/import/po-items', { csv }, { params: { dryRun: dryRun ? 'true' : 'false' } }),
  importShipmentDetails: (csv, dryRun) => api.post('/amazon/import/shipment-details', { csv }, { params: { dryRun: dryRun ? 'true' : 'false' } })
};

// Admin endpoints
export const adminAPI = {
  getUsers: () => api.get('/admin/users'),
  createUser: (data) => api.post('/admin/users', data),
  updateUser: (id, data) => api.put(`/admin/users/${id}`, data),
  deleteUser: (id) => api.delete(`/admin/users/${id}`),
  exportDatabase: () => api.get('/admin/export'),
  importDatabase: (data) => api.post('/admin/import', data)
};

export default api;
