import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { FileText, MessageCircle, Pencil, Plus, Printer, Search, Trash2, Wrench } from 'lucide-react';
import api, { getApiErrorMessage } from '../api/client';
import StatusToasts from '../components/StatusToasts';
import ConfirmDialog from '../components/ConfirmDialog';
import type { CompanyProfile, Ledger, Product } from '../types/api';

type JobStatus = 'received' | 'diagnosing' | 'waiting_parts' | 'repaired' | 'delivered' | 'cancelled';

interface JobSheetItem {
  product_id: number | null;
  name: string;
  qty: number;
  rate: number;
}

interface JobSheet {
  id: number;
  ledger_id: number | null;
  job_number: string;
  customer_name: string;
  customer_phone: string | null;
  device_type: string;
  brand_model: string;
  serial_number: string | null;
  device_pin_password: string | null;
  accessories: string | null;
  reported_issue: string;
  diagnosis_notes: string | null;
  items_json: JobSheetItem[];
  estimated_cost: number;
  advance_paid: number;
  technician_name: string | null;
  technician_commission: number;
  status: JobStatus;
  promised_date: string | null;
}

const STATUS_OPTIONS: Array<{ value: JobStatus; label: string }> = [
  { value: 'received', label: 'Received' },
  { value: 'diagnosing', label: 'Diagnosing' },
  { value: 'waiting_parts', label: 'Waiting Parts' },
  { value: 'repaired', label: 'Repaired' },
  { value: 'delivered', label: 'Delivered' },
  { value: 'cancelled', label: 'Cancelled' },
];

const EMPTY_FORM = {
  ledger_id: '' as string,
  customer_name: '',
  customer_phone: '',
  device_type: 'Laptop',
  brand_model: '',
  serial_number: '',
  device_pin_password: '',
  accessories: '',
  reported_issue: '',
  diagnosis_notes: '',
  items: [] as JobSheetItem[],
  estimated_cost: '0',
  advance_paid: '0',
  technician_name: '',
  technician_commission: '0',
  status: 'received' as JobStatus,
  promised_date: '',
};

function normalizeList<T>(data: T[] | { items?: T[] } | unknown): T[] {
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object' && 'items' in data && Array.isArray((data as { items?: T[] }).items)) {
    return (data as { items: T[] }).items;
  }
  return [];
}

function statusFromPath(pathname: string): string {
  const seg = pathname.replace(/\/+$/, '').split('/')[2];
  if (seg && STATUS_OPTIONS.some((o) => o.value === seg)) return seg;
  return 'all';
}

export default function JobSheetsPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [jobs, setJobs] = useState<JobSheet[]>([]);
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [company, setCompany] = useState<CompanyProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>(() => statusFromPath(location.pathname));

  useEffect(() => {
    setStatusFilter(statusFromPath(location.pathname));
  }, [location.pathname]);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingJob, setEditingJob] = useState<JobSheet | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [selectedProductId, setSelectedProductId] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<JobSheet | null>(null);
  const [printJob, setPrintJob] = useState<JobSheet | null>(null);

  const loadJobs = async () => {
    setLoading(true);
    try {
      const res = await api.get<JobSheet[]>('/job-sheets/', {
        params: { status: statusFilter !== 'all' ? statusFilter : undefined, search: search.trim() || undefined },
      });
      setJobs(res.data);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load job sheets'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadJobs();
  }, [statusFilter]);

  useEffect(() => {
    let active = true;
    Promise.allSettled([
      api.get('/ledgers/', { params: { page_size: 500 } }),
      api.get('/products/', { params: { page_size: 500 } }),
      api.get<CompanyProfile>('/company/'),
    ]).then(([ledRes, prodRes, compRes]) => {
      if (!active) return;
      if (ledRes.status === 'fulfilled') setLedgers(normalizeList<Ledger>(ledRes.value.data));
      if (prodRes.status === 'fulfilled') setProducts(normalizeList<Product>(prodRes.value.data));
      if (compRes.status === 'fulfilled') setCompany(compRes.value.data);
    });
    return () => {
      active = false;
    };
  }, []);

  const openCreate = () => {
    setEditingJob(null);
    setForm(EMPTY_FORM);
    setSelectedProductId('');
    setModalOpen(true);
  };

  const openEdit = (job: JobSheet) => {
    setEditingJob(job);
    setForm({
      ledger_id: job.ledger_id ? String(job.ledger_id) : '',
      customer_name: job.customer_name,
      customer_phone: job.customer_phone ?? '',
      device_type: job.device_type,
      brand_model: job.brand_model,
      serial_number: job.serial_number ?? '',
      device_pin_password: job.device_pin_password ?? '',
      accessories: job.accessories ?? '',
      reported_issue: job.reported_issue,
      diagnosis_notes: job.diagnosis_notes ?? '',
      items: Array.isArray(job.items_json) ? job.items_json : [],
      estimated_cost: String(job.estimated_cost ?? 0),
      advance_paid: String(job.advance_paid ?? 0),
      technician_name: job.technician_name ?? '',
      technician_commission: String(job.technician_commission ?? 0),
      status: job.status,
      promised_date: job.promised_date ?? '',
    });
    setSelectedProductId('');
    setModalOpen(true);
  };

  const handleSelectLedger = (ledgerIdStr: string) => {
    const found = ledgers.find((l) => String(l.id) === ledgerIdStr);
    if (!found) {
      setForm((prev) => ({ ...prev, ledger_id: '' }));
      return;
    }
    setForm((prev) => ({
      ...prev,
      ledger_id: String(found.id),
      customer_name: found.name,
      customer_phone: found.phone_number || prev.customer_phone,
    }));
  };

  const handleAddProduct = () => {
    const prod = products.find((p) => String(p.id) === selectedProductId);
    if (!prod) return;
    const rate = Number(prod.price ?? 0);
    setForm((prev) => {
      const nextItems = [...prev.items, { product_id: prod.id, name: prod.name, qty: 1, rate }];
      const sum = nextItems.reduce((acc, it) => acc + it.qty * it.rate, 0);
      return { ...prev, items: nextItems, estimated_cost: String(sum) };
    });
    setSelectedProductId('');
  };

  const updateItemQty = (idx: number, qty: number) => {
    setForm((prev) => {
      const nextItems = prev.items.map((it, i) => (i === idx ? { ...it, qty: Math.max(1, qty) } : it));
      const sum = nextItems.reduce((acc, it) => acc + it.qty * it.rate, 0);
      return { ...prev, items: nextItems, estimated_cost: String(sum) };
    });
  };

  const removeItem = (idx: number) => {
    setForm((prev) => {
      const nextItems = prev.items.filter((_, i) => i !== idx);
      const sum = nextItems.reduce((acc, it) => acc + it.qty * it.rate, 0);
      return { ...prev, items: nextItems, estimated_cost: String(sum) };
    });
  };

  const handlePrint = (job: JobSheet) => {
    setPrintJob(job);
    document.body.classList.add('printing-job-sheet');
    setTimeout(() => {
      window.print();
      document.body.classList.remove('printing-job-sheet');
    }, 80);
  };

  const handleConvertToInvoice = (job: JobSheet) => {
    const draft = {
      ledgerId: job.ledger_id,
      advancePaid: Number(job.advance_paid || 0),
      referenceNotes: `Job ${job.job_number} · ${job.device_type} ${job.brand_model}${job.serial_number ? ` (S/N: ${job.serial_number})` : ''}${job.advance_paid > 0 ? ` · Advance deducted: ₹${job.advance_paid}` : ''}`,
      items: (job.items_json || []).map((it) => ({
        product_id: it.product_id,
        name: it.name,
        qty: it.qty,
        rate: it.rate,
      })),
    };
    sessionStorage.setItem('job_sheet_invoice_draft', JSON.stringify(draft));
    navigate('/invoices');
  };

  const handleWhatsAppAlert = (job: JobSheet) => {
    const digits = (job.customer_phone || '').replace(/\D/g, '');
    if (!digits) {
      setError(`No phone number saved for ${job.customer_name}. Edit the job sheet to add one.`);
      return;
    }
    const phone = digits.length === 10 ? `91${digits}` : digits;
    const balance = Math.max(0, Number(job.estimated_cost || 0) - Number(job.advance_paid || 0));
    const statusText =
      job.status === 'repaired'
        ? 'REPAIRED & READY FOR PICKUP'
        : job.status.replace('_', ' ').toUpperCase();
    const msg = `Hi ${job.customer_name}, update on your ${job.brand_model} (Job ${job.job_number}): Status is now *${statusText}*. Estimated Total: ₹${Number(job.estimated_cost || 0).toFixed(0)}, Advance: ₹${Number(job.advance_paid || 0).toFixed(0)}, Balance Due: ₹${balance.toFixed(0)}. — ${company?.name || 'GlyteTech'}`;
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
  };

  const handlePayCommission = async (job: JobSheet) => {
    if (!(job.technician_commission > 0)) return;
    try {
      await api.post('/expenses/', {
        category: 'Technician Payouts',
        description: `Commission for ${job.job_number} (${job.technician_name || 'Technician'})`,
        amount: Number(job.technician_commission),
        expense_date: new Date().toISOString().slice(0, 10),
        payment_mode: 'Cash',
      });
      setSuccess(`Logged ₹${job.technician_commission} technician payout to Expenses.`);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to log technician payout'));
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.customer_name.trim() || !form.brand_model.trim() || !form.reported_issue.trim()) {
      setError('Customer name, device brand/model, and reported problem are required.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const payload = {
        ledger_id: form.ledger_id ? Number(form.ledger_id) : null,
        customer_name: form.customer_name.trim(),
        customer_phone: form.customer_phone.trim() || null,
        device_type: form.device_type,
        brand_model: form.brand_model.trim(),
        serial_number: form.serial_number.trim() || null,
        device_pin_password: form.device_pin_password.trim() || null,
        accessories: form.accessories.trim() || null,
        reported_issue: form.reported_issue.trim(),
        diagnosis_notes: form.diagnosis_notes.trim() || null,
        items: form.items,
        estimated_cost: Number(form.estimated_cost) || 0,
        advance_paid: Number(form.advance_paid) || 0,
        technician_name: form.technician_name.trim() || null,
        technician_commission: Number(form.technician_commission) || 0,
        status: form.status,
        promised_date: form.promised_date.trim() || null,
      };
      if (editingJob) {
        await api.put(`/job-sheets/${editingJob.id}`, payload);
        setSuccess(`Updated ${editingJob.job_number}.`);
      } else {
        await api.post('/job-sheets/', payload);
        setSuccess('Job sheet created.');
      }
      setModalOpen(false);
      await loadJobs();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to save job sheet'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await api.delete(`/job-sheets/${deleteTarget.id}`);
      setSuccess(`Deleted ${deleteTarget.job_number}.`);
      setDeleteTarget(null);
      await loadJobs();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to delete job sheet'));
    }
  };

  return (
    <div className="page-grid">
      <section className="page-hero">
        <div>
          <p className="eyebrow">Service Desk</p>
          <h1 className="page-title">Computer &amp; Laptop Job Sheets</h1>
          <p className="section-copy">
            Track repair intake, device PIN/password, reported problems, official parts/items, and print customer slips.
          </p>
        </div>
        <button type="button" className="button button--primary" onClick={openCreate}>
          <Plus size={16} /> New Job Sheet
        </button>
      </section>

      <StatusToasts error={error} success={success} onClearError={() => setError('')} onClearSuccess={() => setSuccess('')} />

      <section className="panel stack">
        <div className="panel__header" style={{ flexWrap: 'wrap', gap: '10px' }}>
          <div className="company-tabs" role="tablist" aria-label="Job status filter">
            {[{ value: 'all', label: 'All' }, ...STATUS_OPTIONS].map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`company-tab${statusFilter === opt.value ? ' company-tab--active' : ''}`}
                onClick={() => {
                  setStatusFilter(opt.value);
                  navigate(opt.value === 'all' ? '/job-sheets' : `/job-sheets/${opt.value}`);
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadJobs();
            }}
            style={{ display: 'flex', gap: '8px', alignItems: 'center' }}
          >
            <div className="field" style={{ margin: 0 }}>
              <input
                type="text"
                placeholder="Search job #, customer, serial…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <button type="submit" className="button button--ghost">
              <Search size={15} /> Search
            </button>
          </form>
        </div>

        {loading ? (
          <div className="empty-state">Loading job sheets…</div>
        ) : jobs.length === 0 ? (
          <div className="empty-state">
            <Wrench size={24} style={{ opacity: 0.6, marginBottom: '8px' }} />
            <p>No repair job sheets found. Click <strong>New Job Sheet</strong> to log a device.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Job #</th>
                  <th>Customer</th>
                  <th>Device &amp; PIN</th>
                  <th>Reported Problem</th>
                  <th>Est. / Adv.</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((job) => (
                  <tr key={job.id}>
                    <td><strong>{job.job_number}</strong></td>
                    <td>
                      <div>{job.customer_name}</div>
                      {job.customer_phone && <small className="field-hint">{job.customer_phone}</small>}
                    </td>
                    <td>
                      <div>{job.device_type} · {job.brand_model}</div>
                      <small className="field-hint">
                        {job.serial_number ? `S/N: ${job.serial_number}` : ''}
                        {job.device_pin_password ? ` · PIN: ${job.device_pin_password}` : ''}
                      </small>
                    </td>
                    <td style={{ maxWidth: '240px' }}>{job.reported_issue}</td>
                    <td>
                      <div>₹{Number(job.estimated_cost || 0).toFixed(0)}</div>
                      {job.advance_paid > 0 && <small className="field-hint">Adv: ₹{Number(job.advance_paid).toFixed(0)}</small>}
                      {job.technician_commission > 0 && (
                        <div>
                          <button type="button" className="link-button" style={{ fontSize: '0.72rem' }} onClick={() => void handlePayCommission(job)}>
                            Pay {job.technician_name || 'Tech'} ₹{Number(job.technician_commission).toFixed(0)}
                          </button>
                        </div>
                      )}
                    </td>
                    <td>
                      <span className="status-badge">{job.status.replace('_', ' ')}</span>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <div className="button-row" style={{ justifyContent: 'flex-end' }}>
                        <button type="button" className="button button--ghost button--small" onClick={() => handleWhatsAppAlert(job)} title="Send WhatsApp status alert">
                          <MessageCircle size={14} /> Alert
                        </button>
                        <button type="button" className="button button--ghost button--small" onClick={() => handlePrint(job)} title="Print Job Sheet">
                          <Printer size={14} /> Print
                        </button>
                        <button type="button" className="button button--primary button--small" onClick={() => handleConvertToInvoice(job)} title="Convert Job Sheet to GST Invoice">
                          <FileText size={14} /> Invoice
                        </button>
                        <button type="button" className="button button--ghost button--small" onClick={() => openEdit(job)} title="Edit">
                          <Pencil size={14} />
                        </button>
                        <button type="button" className="button button--ghost button--small button--danger-text" onClick={() => setDeleteTarget(job)} title="Delete">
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
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Job sheet form" onClick={() => setModalOpen(false)}>
          <div className="modal-card modal-card--wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-card__header">
              <h2>{editingJob ? `Edit ${editingJob.job_number}` : 'New Repair Job Sheet'}</h2>
              <button type="button" className="button button--ghost button--small" onClick={() => setModalOpen(false)}>✕</button>
            </div>
            <form onSubmit={handleSave} className="stack">
              <div className="field-grid">
                <div className="field field--full">
                  <label htmlFor="job-ledger">Select Official Customer (optional)</label>
                  <select id="job-ledger" value={form.ledger_id} onChange={(e) => handleSelectLedger(e.target.value)}>
                    <option value="">— Walk-in / Manual Customer —</option>
                    {ledgers.map((l) => (
                      <option key={l.id} value={String(l.id)}>
                        {l.name}{l.phone_number ? ` (${l.phone_number})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="job-customer">Customer Name *</label>
                  <input id="job-customer" required value={form.customer_name} onChange={(e) => setForm({ ...form, customer_name: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="job-phone">Phone Number</label>
                  <input id="job-phone" value={form.customer_phone} onChange={(e) => setForm({ ...form, customer_phone: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="job-type">Device Type</label>
                  <select id="job-type" value={form.device_type} onChange={(e) => setForm({ ...form, device_type: e.target.value })}>
                    <option value="Laptop">Laptop</option>
                    <option value="Desktop">Desktop</option>
                    <option value="Printer">Printer</option>
                    <option value="Monitor">Monitor</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="job-brand">Brand &amp; Model *</label>
                  <input id="job-brand" required placeholder="e.g. MacBook Pro A2338" value={form.brand_model} onChange={(e) => setForm({ ...form, brand_model: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="job-serial">Serial Number</label>
                  <input id="job-serial" value={form.serial_number} onChange={(e) => setForm({ ...form, serial_number: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="job-pin">Device PIN / Password</label>
                  <input id="job-pin" placeholder="BIOS / OS login PIN or password" value={form.device_pin_password} onChange={(e) => setForm({ ...form, device_pin_password: e.target.value })} />
                </div>
                <div className="field field--full">
                  <label htmlFor="job-accessories">Accessories Received</label>
                  <input id="job-accessories" placeholder="e.g. Charger, Bag, Mouse" value={form.accessories} onChange={(e) => setForm({ ...form, accessories: e.target.value })} />
                </div>
                <div className="field field--full">
                  <label htmlFor="job-issue">Reported Problem *</label>
                  <textarea id="job-issue" rows={2} required placeholder="Describe customer-reported problem…" value={form.reported_issue} onChange={(e) => setForm({ ...form, reported_issue: e.target.value })} />
                </div>
                <div className="field field--full">
                  <label htmlFor="job-diag">Technician Diagnosis Notes</label>
                  <textarea id="job-diag" rows={2} value={form.diagnosis_notes} onChange={(e) => setForm({ ...form, diagnosis_notes: e.target.value })} />
                </div>

                <div className="field field--full">
                  <label htmlFor="job-product-pick">Parts / Service Items (from Official Catalogue)</label>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <select id="job-product-pick" value={selectedProductId} onChange={(e) => setSelectedProductId(e.target.value)} style={{ flex: 1 }}>
                      <option value="">Select item or spare part…</option>
                      {products.map((p) => (
                        <option key={p.id} value={String(p.id)}>
                          {p.name} — ₹{Number(p.price ?? 0).toFixed(2)}
                        </option>
                      ))}
                    </select>
                    <button type="button" className="button button--ghost" onClick={handleAddProduct}>
                      Add Item
                    </button>
                  </div>
                  {form.items.length > 0 && (
                    <div className="table-wrap" style={{ marginTop: '8px' }}>
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>Item</th>
                            <th>Qty</th>
                            <th>Rate</th>
                            <th>Total</th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {form.items.map((it, idx) => (
                            <tr key={`${it.name}-${idx}`}>
                              <td>{it.name}</td>
                              <td style={{ width: '80px' }}>
                                <input type="number" min="1" value={it.qty} onChange={(e) => updateItemQty(idx, Number(e.target.value))} />
                              </td>
                              <td>₹{it.rate.toFixed(2)}</td>
                              <td>₹{(it.qty * it.rate).toFixed(2)}</td>
                              <td>
                                <button type="button" className="button button--ghost button--small button--danger-text" onClick={() => removeItem(idx)}>✕</button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="field">
                  <label htmlFor="job-est">Estimated Cost (₹)</label>
                  <input id="job-est" type="number" min="0" step="0.01" value={form.estimated_cost} onChange={(e) => setForm({ ...form, estimated_cost: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="job-adv">Advance Paid (₹)</label>
                  <input id="job-adv" type="number" min="0" step="0.01" value={form.advance_paid} onChange={(e) => setForm({ ...form, advance_paid: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="job-tech">Assigned Technician</label>
                  <input id="job-tech" placeholder="e.g. Rahul" value={form.technician_name} onChange={(e) => setForm({ ...form, technician_name: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="job-comm">Technician Payout / Commission (₹)</label>
                  <input id="job-comm" type="number" min="0" step="0.01" value={form.technician_commission} onChange={(e) => setForm({ ...form, technician_commission: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="job-status">Status</label>
                  <select id="job-status" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as JobStatus })}>
                    {STATUS_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="job-promised">Promised Date</label>
                  <input id="job-promised" type="date" value={form.promised_date} onChange={(e) => setForm({ ...form, promised_date: e.target.value })} />
                </div>
              </div>
              <div className="modal-card__footer">
                <button type="button" className="button button--ghost" onClick={() => setModalOpen(false)}>Cancel</button>
                <button type="submit" className="button button--primary" disabled={saving}>
                  {saving ? 'Saving…' : editingJob ? 'Save Changes' : 'Create Job Sheet'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {deleteTarget && (
        <ConfirmDialog
          title={`Delete ${deleteTarget.job_number}?`}
          message={`Remove the repair job sheet for ${deleteTarget.customer_name} (${deleteTarget.brand_model})?`}
          confirmText="Delete"
          onCancel={() => setDeleteTarget(null)}
          onConfirm={handleDelete}
        />
      )}

      {printJob && (
        <div className="job-print-only" aria-hidden="true">
          <div className="job-print-sheet__header">
            <div>
              <h2 style={{ margin: 0 }}>{company?.name || 'GlyteTech-ERP Service Center'}</h2>
              {company?.address && <div>{company.address}</div>}
              {company?.phone_number && <div>Phone: {company.phone_number}</div>}
              {company?.gst && <div>GSTIN: {company.gst}</div>}
            </div>
            <div style={{ textAlign: 'right' }}>
              <h3 style={{ margin: 0 }}>REPAIR JOB SHEET</h3>
              <div><strong>{printJob.job_number}</strong></div>
              <div>Status: {printJob.status.replace('_', ' ').toUpperCase()}</div>
              {printJob.promised_date && <div>Promised: {printJob.promised_date}</div>}
            </div>
          </div>

          <div className="job-print-sheet__grid">
            <div className="job-print-sheet__box">
              <strong>Customer Details</strong>
              <div>Name: {printJob.customer_name}</div>
              <div>Phone: {printJob.customer_phone || '—'}</div>
            </div>
            <div className="job-print-sheet__box">
              <strong>Device Details</strong>
              <div>Device: {printJob.device_type} · {printJob.brand_model}</div>
              <div>Serial No: {printJob.serial_number || '—'}</div>
              <div>PIN / Password: {printJob.device_pin_password || '—'}</div>
              <div>Accessories: {printJob.accessories || 'None'}</div>
            </div>
          </div>

          <div className="job-print-sheet__box" style={{ marginBottom: '14px' }}>
            <div><strong>Reported Problem:</strong> {printJob.reported_issue}</div>
            {printJob.diagnosis_notes && <div style={{ marginTop: '6px' }}><strong>Diagnosis Notes:</strong> {printJob.diagnosis_notes}</div>}
          </div>

          {printJob.items_json?.length > 0 && (
            <table className="job-print-sheet__table">
              <thead>
                <tr>
                  <th>Part / Service</th>
                  <th>Qty</th>
                  <th>Rate</th>
                  <th>Total</th>
                </tr>
              </thead>
              <tbody>
                {printJob.items_json.map((it, idx) => (
                  <tr key={idx}>
                    <td>{it.name}</td>
                    <td>{it.qty}</td>
                    <td>₹{Number(it.rate).toFixed(2)}</td>
                    <td>₹{(Number(it.qty) * Number(it.rate)).toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <div className="job-print-sheet__box" style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span><strong>Estimated Cost:</strong> ₹{Number(printJob.estimated_cost || 0).toFixed(2)}</span>
            <span><strong>Advance Paid:</strong> ₹{Number(printJob.advance_paid || 0).toFixed(2)}</span>
            <span><strong>Balance Due:</strong> ₹{Math.max(0, Number(printJob.estimated_cost || 0) - Number(printJob.advance_paid || 0)).toFixed(2)}</span>
          </div>

          <div className="job-print-sheet__sigs">
            <div>_________________________<br />Customer Signature</div>
            <div>_________________________<br />Authorised Technician</div>
          </div>
        </div>
      )}
    </div>
  );
}
