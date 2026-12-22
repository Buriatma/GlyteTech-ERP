import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CheckCircle2, FileText, LayoutGrid, Plus, Table as TableIcon, Trash2 } from 'lucide-react';
import api, { getApiErrorMessage } from '../api/client';
import StatusToasts from '../components/StatusToasts';
import DatePickerInput from '../components/DatePickerInput';
import LedgerCombobox from '../components/LedgerCombobox';
import LedgerQuickCreateModal from './invoices/components/LedgerQuickCreateModal';
import ProductQuickCreateModal from './invoices/components/ProductQuickCreateModal';
import type { InventoryRow, Ledger, Product } from '../types/api';

interface POItem {
  product_id: number | null;
  name: string;
  qty: number;
  rate: number;
}

interface PurchaseOrder {
  id: number;
  ledger_id: number | null;
  po_number: string;
  supplier_name: string;
  supplier_phone: string | null;
  expected_date: string | null;
  notes: string | null;
  items_json: POItem[];
  total_amount: number;
  status: 'draft' | 'sent' | 'received' | 'cancelled';
}

function normalizeList<T>(data: T[] | { items?: T[] } | unknown): T[] {
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object' && 'items' in data && Array.isArray((data as { items?: T[] }).items)) {
    return (data as { items: T[] }).items;
  }
  return [];
}

export default function PurchaseOrdersPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [quickLedgerOpen, setQuickLedgerOpen] = useState(false);
  const [quickProductOpen, setQuickProductOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selectedProductId, setSelectedProductId] = useState('');
  const [poSearch, setPoSearch] = useState('');
  const [filterLedgerId, setFilterLedgerId] = useState<number | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'draft' | 'sent' | 'received'>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [viewType, setViewType] = useState<'card' | 'table'>('card');
  const [form, setForm] = useState({
    ledger_id: '',
    supplier_name: '',
    supplier_phone: '',
    expected_date: '',
    notes: '',
    items: [] as POItem[],
  });

  const loadAll = async () => {
    setLoading(true);
    try {
      const reorderMode = searchParams.get('reorder') === 'low';
      const [poRes, ledRes, prodRes] = await Promise.all([
        api.get<PurchaseOrder[]>('/purchase-orders/'),
        api.get('/ledgers/', { params: { page_size: 500, account_type: 'supplier' } }),
        api.get('/products/', { params: { page_size: 500 } }),
      ]);
      setOrders(Array.isArray(poRes.data) ? poRes.data : []);
      setLedgers(normalizeList<Ledger>(ledRes.data));
      setProducts(normalizeList<Product>(prodRes.data));
      if (reorderMode) {
        const stockRes = await api.get('/inventory/', { params: { page_size: 500 } });
        const stockRows: InventoryRow[] = normalizeList<InventoryRow>(stockRes.data);
        const lowRows = stockRows.filter((row) => row.reorder_level && Number(row.quantity) <= Number(row.reorder_level));
        const byId = new Map(normalizeList<Product>(prodRes.data).map((product) => [product.id, product]));
        setForm((prev) => ({
          ...prev,
          notes: 'Reorder draft created from low-stock inventory.',
          items: lowRows.flatMap((row) => {
            const product = byId.get(row.product_id);
            if (!product) return [];
            return [{ product_id: product.id, name: product.name, qty: Math.max(1, Number(row.reorder_level) - Number(row.quantity)), rate: Number(product.price || 0) }];
          }),
        }));
        setModalOpen(true);
        setSearchParams((params) => { params.delete('reorder'); return params; }, { replace: true });
      }
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load purchase orders'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const handleSelectVendor = (idStr: string) => {
    const found = ledgers.find((l) => String(l.id) === idStr);
    if (!found) {
      setForm((prev) => ({ ...prev, ledger_id: '' }));
      return;
    }
    setForm((prev) => ({
      ...prev,
      ledger_id: String(found.id),
      supplier_name: found.name,
      supplier_phone: found.phone_number || prev.supplier_phone,
    }));
  };

  const handleAddProduct = () => {
    const prod = products.find((p) => String(p.id) === selectedProductId);
    if (!prod) return;
    const rate = Number(prod.price ?? 0);
    setForm((prev) => ({
      ...prev,
      items: [...prev.items, { product_id: prod.id, name: prod.name, qty: 1, rate }],
    }));
    setSelectedProductId('');
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.supplier_name.trim() || form.items.length === 0) {
      setError('Supplier name and at least one item are required.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await api.post('/purchase-orders/', {
        ledger_id: form.ledger_id ? Number(form.ledger_id) : null,
        supplier_name: form.supplier_name.trim(),
        supplier_phone: form.supplier_phone.trim() || null,
        expected_date: form.expected_date.trim() || null,
        notes: form.notes.trim() || null,
        items: form.items,
        status: 'sent',
      });
      setModalOpen(false);
      setForm({ ledger_id: '', supplier_name: '', supplier_phone: '', expected_date: '', notes: '', items: [] });
      setSuccess('Purchase Order created.');
      await loadAll();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to create purchase order'));
    } finally {
      setSaving(false);
    }
  };

  const handleReceiveAndBill = async (po: PurchaseOrder, convertToBill: boolean) => {
    try {
      if (convertToBill) {
        sessionStorage.setItem(
          'job_sheet_invoice_draft',
          JSON.stringify({
            ledgerId: po.ledger_id,
            referenceNotes: `Converted from ${po.po_number}${po.notes ? ` · ${po.notes}` : ''}`,
            items: (po.items_json || []).map((it) => ({
              product_id: it.product_id,
              name: it.name,
              qty: it.qty,
              rate: it.rate,
              unit_price: it.rate,
            })),
          }),
        );
        navigate('/purchase-compose');
        return;
      }
      if (po.status !== 'received') {
        await api.post(`/purchase-orders/${po.id}/receive`);
      }
      setSuccess(`${po.po_number} marked received & stock updated.`);
      await loadAll();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to receive purchase order'));
    }
  };

  const handleDelete = async (po: PurchaseOrder) => {
    try {
      await api.delete(`/purchase-orders/${po.id}`);
      setSuccess(`Deleted ${po.po_number}.`);
      await loadAll();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to delete purchase order'));
    }
  };

  const filteredOrders = useMemo(() => {
    const q = poSearch.trim().toLowerCase();
    return orders.filter((po) => {
      if (statusFilter !== 'all' && po.status !== statusFilter) return false;
      if (filterLedgerId !== null && po.ledger_id !== filterLedgerId) return false;
      const d = (po.expected_date || '').slice(0, 10);
      if (dateFrom && (!d || d < dateFrom)) return false;
      if (dateTo && (!d || d > dateTo)) return false;
      if (q) {
        const hay = `${po.po_number} ${po.supplier_name} ${po.supplier_phone || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [orders, poSearch, filterLedgerId, statusFilter, dateFrom, dateTo]);

  return (
    <div className="page-grid">
      <section className="page-hero">
        <div>
          <p className="eyebrow">📦 Procurement</p>
          <h1 className="page-title">Purchase Orders</h1>
          <p className="section-copy">
            Order spare parts &amp; stock from vendors, receive shipments into inventory, and convert to Purchase Bills.
          </p>
        </div>
        <div className="button-row">
          <Link to="/ledgers?type=supplier" className="button button--ghost">Vendors / Suppliers</Link>
          <button type="button" className="button button--primary" onClick={() => setModalOpen(true)}>
            <Plus size={16} /> New Purchase Order
          </button>
        </div>
      </section>

      <StatusToasts error={error} success={success} onClearError={() => setError('')} onClearSuccess={() => setSuccess('')} />

      <section className="panel stack">
        <div className="invoice-feed-view__toolbar">
          <input
            type="text"
            className="input invoice-feed-view__search"
            placeholder="Search PO # or supplier..."
            aria-label="Search purchase orders"
            value={poSearch}
            onChange={(e) => setPoSearch(e.target.value)}
          />
          <div className="invoice-feed-view__toolbar-actions">
            <div role="tablist" aria-label="View format" className="invoice-feed-view__view-toggle">
              <button
                type="button"
                role="tab"
                aria-selected={viewType === 'card'}
                onClick={() => setViewType('card')}
                className={`button button--small ${viewType === 'card' ? 'button--primary' : 'button--ghost'}`}
              >
                <LayoutGrid size={16} />
                Card
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewType === 'table'}
                onClick={() => setViewType('table')}
                className={`button button--small ${viewType === 'table' ? 'button--primary' : 'button--ghost'}`}
              >
                <TableIcon size={16} />
                Table
              </button>
            </div>
            {(poSearch || filterLedgerId !== null || statusFilter !== 'all' || dateFrom || dateTo) ? (
              <button
                type="button"
                className="button button--ghost button--small"
                onClick={() => {
                  setPoSearch('');
                  setFilterLedgerId(null);
                  setStatusFilter('all');
                  setDateFrom('');
                  setDateTo('');
                }}
              >
                Reset
              </button>
            ) : null}
          </div>
        </div>

        <div className="invoice-feed-top-filters">
          <div className="invoice-feed-view__field invoice-feed-top-filters__customer">
            <label className="invoice-feed-view__field-label" htmlFor="po-filter-supplier">Supplier / Vendor</label>
            <LedgerCombobox
              id="po-filter-supplier"
              ledgers={ledgers}
              value={filterLedgerId ? String(filterLedgerId) : ''}
              onChange={(val) => setFilterLedgerId(val ? Number(val) : null)}
              onClear={() => setFilterLedgerId(null)}
              placeholder="All suppliers — type to search..."
              emptyPlaceholder="All suppliers"
              keepEnabledWhenEmpty
            />
          </div>

          <div className="invoice-feed-view__field">
            <span className="invoice-feed-view__field-label">Status</span>
            <div className="invoice-feed-top-filters__pills" role="group" aria-label="Filter by status">
              {([
                { id: 'all', label: 'All' },
                { id: 'draft', label: 'Draft' },
                { id: 'sent', label: 'Sent' },
                { id: 'received', label: 'Received' },
              ] as const).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`button button--small ${statusFilter === opt.id ? 'button--primary' : 'button--ghost'}`}
                  onClick={() => setStatusFilter(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="invoice-feed-top-filters__dates">
            <div className="invoice-feed-view__field">
              <label className="invoice-feed-view__field-label" htmlFor="po-from-date">Expected from</label>
              <DatePickerInput
                id="po-from-date"
                ariaLabel="Expected from date"
                value={dateFrom}
                max={dateTo || undefined}
                onChange={setDateFrom}
              />
            </div>
            <div className="invoice-feed-view__field">
              <label className="invoice-feed-view__field-label" htmlFor="po-to-date">Expected to</label>
              <DatePickerInput
                id="po-to-date"
                ariaLabel="Expected to date"
                value={dateTo}
                min={dateFrom || undefined}
                onChange={setDateTo}
              />
            </div>
          </div>
        </div>

        {loading ? (
          <div className="empty-state">Loading purchase orders…</div>
        ) : filteredOrders.length === 0 ? (
          <div className="empty-state">
            {orders.length === 0
              ? <>No purchase orders yet. Click <strong>New Purchase Order</strong> to order from a vendor.</>
              : 'No purchase orders match the current filters.'}
          </div>
        ) : viewType === 'card' ? (
          <div className="invoice-feed-view__card-list">
            {filteredOrders.map((po) => {
              const isDraft = po.status === 'draft';
              const isCancelled = po.status === 'cancelled';
              return (
                <article
                  key={po.id}
                  className={`invoice-compact-card invoice-compact-card--purchase ${isCancelled ? 'invoice-compact-card--cancelled' : ''}`}
                >
                  <div className="invoice-compact-card__grid">
                    <div className="invoice-compact-card__main">
                      <div className="invoice-compact-card__head">
                        <div className="invoice-compact-card__title">
                          <h3 className="invoice-compact-card__ledger">{po.supplier_name}</h3>
                          <p className="invoice-compact-card__meta invoice-compact-card__number">{po.po_number}</p>
                        </div>
                        <div className="invoice-compact-card__badges">
                          <span className={`invoice-feed-table__status ${isDraft ? 'invoice-feed-table__status--draft' : isCancelled ? 'invoice-feed-table__status--cancelled' : 'invoice-feed-table__status--active'}`}>
                            {po.status}
                          </span>
                          <span className="invoice-type-badge invoice-type-badge--purchase">PO</span>
                        </div>
                      </div>
                      <div className="invoice-compact-card__details">
                        {po.supplier_phone ? <p className="invoice-compact-card__meta">{po.supplier_phone}</p> : null}
                        <p className="invoice-compact-card__meta">Expected: {po.expected_date || '—'}</p>
                      </div>
                    </div>
                    <div className="invoice-compact-card__items">
                      <div className="invoice-compact-card__items-count">{po.items_json?.length || 0} items</div>
                      <div className="invoice-compact-card__items-list">
                        {(po.items_json ?? []).slice(0, 3).map((it, idx) => (
                          <div key={idx} className="invoice-compact-card__item">
                            {it.name} x{it.qty}
                          </div>
                        ))}
                      </div>
                    </div>
                    <div className="invoice-compact-card__side">
                      <div>
                        <div className="invoice-compact-card__meta">Total</div>
                        <div className="invoice-compact-card__amount invoice-compact-card__amount--purchase">
                          ₹{Number(po.total_amount || 0).toFixed(2)}
                        </div>
                      </div>
                      <div className="invoice-compact-card__actions">
                        {po.status !== 'received' && (
                          <button type="button" className="button button--ghost button--small" onClick={() => void handleReceiveAndBill(po, false)}>
                            <CheckCircle2 size={14} /> Receive Stock
                          </button>
                        )}
                        <button type="button" className="button button--primary button--small" onClick={() => void handleReceiveAndBill(po, true)}>
                          <FileText size={14} /> Convert to Bill
                        </button>
                        <button type="button" className="button button--ghost button--icon button--danger-text" onClick={() => void handleDelete(po)} title="Delete PO">
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>PO #</th>
                  <th>Vendor / Supplier</th>
                  <th>Items</th>
                  <th>Expected</th>
                  <th>Total</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredOrders.map((po) => (
                  <tr key={po.id}>
                    <td><strong>{po.po_number}</strong></td>
                    <td>
                      <div>{po.supplier_name}</div>
                      {po.supplier_phone && <small className="field-hint">{po.supplier_phone}</small>}
                    </td>
                    <td>{po.items_json?.length || 0} items</td>
                    <td>{po.expected_date || '—'}</td>
                    <td><strong>₹{Number(po.total_amount || 0).toFixed(2)}</strong></td>
                    <td>
                      <span className={`invoice-feed-table__status ${po.status === 'draft' ? 'invoice-feed-table__status--draft' : po.status === 'cancelled' ? 'invoice-feed-table__status--cancelled' : 'invoice-feed-table__status--active'}`}>
                        {po.status}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <div className="button-row" style={{ justifyContent: 'flex-end' }}>
                        {po.status !== 'received' && (
                          <button type="button" className="button button--ghost button--small" onClick={() => void handleReceiveAndBill(po, false)}>
                            <CheckCircle2 size={14} /> Receive Stock
                          </button>
                        )}
                        <button type="button" className="button button--primary button--small" onClick={() => void handleReceiveAndBill(po, true)}>
                          <FileText size={14} /> Convert to Bill
                        </button>
                        <button type="button" className="button button--ghost button--small button--danger-text" onClick={() => void handleDelete(po)}>
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {modalOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="New purchase order" onClick={() => setModalOpen(false)}>
          <div className="modal-card modal-card--wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-card__header">
              <h2>New Purchase Order</h2>
              <button type="button" className="button button--ghost button--small" onClick={() => setModalOpen(false)}>✕</button>
            </div>
            <form onSubmit={handleCreate} className="stack">
              <div className="field-grid">
                <div className="field field--full">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                    <label htmlFor="po-vendor">Select Official Vendor / Supplier</label>
                    <button type="button" className="button button--ghost button--small" onClick={() => setQuickLedgerOpen(true)}>
                      + New Supplier
                    </button>
                  </div>
                  <select id="po-vendor" value={form.ledger_id} onChange={(e) => handleSelectVendor(e.target.value)}>
                    <option value="">— Select or enter manually —</option>
                    {ledgers.map((l) => (
                      <option key={l.id} value={String(l.id)}>{l.name}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="po-sup-name">Supplier Name *</label>
                  <input id="po-sup-name" required value={form.supplier_name} onChange={(e) => setForm({ ...form, supplier_name: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="po-exp">Expected Delivery</label>
                  <input id="po-exp" type="date" value={form.expected_date} onChange={(e) => setForm({ ...form, expected_date: e.target.value })} />
                </div>
                <div className="field field--full">
                  <label htmlFor="po-item-pick">Add Spare Parts / Products</label>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <select id="po-item-pick" value={selectedProductId} onChange={(e) => setSelectedProductId(e.target.value)} style={{ flex: 1 }}>
                      <option value="">Select product…</option>
                      {products.map((p) => (
                        <option key={p.id} value={String(p.id)}>{p.name} (₹{Number(p.price ?? 0).toFixed(2)})</option>
                      ))}
                    </select>
                    <button type="button" className="button button--ghost" onClick={handleAddProduct}>Add</button>
                    <button type="button" className="button button--ghost" onClick={() => setQuickProductOpen(true)}>+ New Product</button>
                  </div>
                  {form.items.length > 0 && (
                    <div className="table-wrap" style={{ marginTop: '8px' }}>
                      <table className="data-table">
                        <thead><tr><th>Item</th><th>Qty</th><th>Rate</th><th>Total</th><th></th></tr></thead>
                        <tbody>
                          {form.items.map((it, idx) => (
                            <tr key={idx}>
                              <td>{it.name}</td>
                              <td style={{ width: '80px' }}>
                                <input
                                  type="number"
                                  min="1"
                                  value={it.qty}
                                  onChange={(e) => setForm((p) => ({
                                    ...p,
                                    items: p.items.map((x, i) => (i === idx ? { ...x, qty: Math.max(1, Number(e.target.value)) } : x)),
                                  }))}
                                />
                              </td>
                              <td>₹{it.rate.toFixed(2)}</td>
                              <td>₹{(it.qty * it.rate).toFixed(2)}</td>
                              <td>
                                <button
                                  type="button"
                                  className="button button--ghost button--small button--danger-text"
                                  onClick={() => setForm((p) => ({ ...p, items: p.items.filter((_, i) => i !== idx) }))}
                                >✕</button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
              <div className="modal-card__footer">
                <button type="button" className="button button--ghost" onClick={() => setModalOpen(false)}>Cancel</button>
                <button type="submit" className="button button--primary" disabled={saving}>{saving ? 'Saving…' : 'Create Purchase Order'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
      <LedgerQuickCreateModal
        voucherType="purchase"
        open={quickLedgerOpen}
        onClose={() => setQuickLedgerOpen(false)}
        onCreated={(created) => {
          setLedgers((prev) => [...prev, created as unknown as Ledger]);
          setForm((prev) => ({ ...prev, ledger_id: String(created.id), supplier_name: created.name }));
        }}
      />
      <ProductQuickCreateModal
        countsStockByDefault={false}
        open={quickProductOpen}
        onClose={() => setQuickProductOpen(false)}
        onCreated={(created) => {
          setProducts((prev) => [...prev, created]);
          setForm((prev) => ({
            ...prev,
            items: [...prev.items, { product_id: created.id, name: created.name, qty: 1, rate: Number(created.price ?? 0) }],
          }));
        }}
      />
    </div>
  );
}
