import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CheckCircle2, FileText, Plus, Trash2 } from 'lucide-react';
import api, { getApiErrorMessage } from '../api/client';
import StatusToasts from '../components/StatusToasts';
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
  const [saving, setSaving] = useState(false);
  const [selectedProductId, setSelectedProductId] = useState('');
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
        {loading ? (
          <div className="empty-state">Loading purchase orders…</div>
        ) : orders.length === 0 ? (
          <div className="empty-state">No purchase orders yet. Click <strong>New Purchase Order</strong> to order from a vendor.</div>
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
                {orders.map((po) => (
                  <tr key={po.id}>
                    <td><strong>{po.po_number}</strong></td>
                    <td>
                      <div>{po.supplier_name}</div>
                      {po.supplier_phone && <small className="field-hint">{po.supplier_phone}</small>}
                    </td>
                    <td>{po.items_json?.length || 0} items</td>
                    <td>{po.expected_date || '—'}</td>
                    <td><strong>₹{Number(po.total_amount || 0).toFixed(2)}</strong></td>
                    <td><span className="status-badge">{po.status}</span></td>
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
                  <label htmlFor="po-vendor">Select Official Vendor / Supplier</label>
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
    </div>
  );
}
