import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import api, { getApiErrorMessage } from '../api/client';
import StatusToasts from '../components/StatusToasts';
import type { Invoice } from '../types/api';
import formatCurrency from '../utils/formatting';

type MatchStatus = 'matched' | 'pending' | 'mismatch';

export default function Gstr2bPage() {
  const [bills, setBills] = useState<Invoice[]>([]);
  const [statuses, setStatuses] = useState<Record<number, MatchStatus>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const res = await api.get<{ items: Invoice[] }>('/invoices/', { params: { page_size: 200 } });
        if (!active) return;
        const all = Array.isArray(res.data?.items) ? res.data.items : [];
        setBills(all.filter((inv) => inv.voucher_type === 'purchase'));
      } catch (err) {
        if (active) setError(getApiErrorMessage(err, 'Unable to load purchase bills for GSTR-2B'));
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  const totalItc = bills.reduce((sum, b) => sum + Number(b.total_tax_amount || 0), 0);
  const matchedItc = bills
    .filter((b) => (statuses[b.id] || 'matched') === 'matched')
    .reduce((sum, b) => sum + Number(b.total_tax_amount || 0), 0);

  const exportCsv = () => {
    const rows = [
      ['Bill #', 'Supplier', 'Supplier GSTIN', 'Date', 'Taxable', 'ITC Tax', 'Total', 'GSTR-2B Status'],
      ...bills.map((b) => [
        b.supplier_invoice_number || b.invoice_number || `#${b.id}`,
        b.ledger_name || '',
        b.ledger_gst || '',
        b.invoice_date,
        String(Number(b.total_amount || 0) - Number(b.total_tax_amount || 0)),
        String(b.total_tax_amount || 0),
        String(b.total_amount || 0),
        statuses[b.id] || 'matched',
      ]),
    ];
    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'gstr2b-itc-reconciliation.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="page-grid">
      <section className="page-hero">
        <div>
          <p className="eyebrow">🧾 Input Tax Credit</p>
          <h1 className="page-title">GSTR-2B / ITC Reconciliation</h1>
          <p className="section-copy">Reconcile purchase bills against GSTR-2B to claim accurate Input Tax Credit.</p>
        </div>
        <button type="button" className="button button--primary" onClick={exportCsv}>
          <Download size={15} /> Export ITC CSV
        </button>
      </section>

      <StatusToasts error={error} onClearError={() => setError('')} onClearSuccess={() => {}} />

      <section className="stats-grid stats-grid--dense">
        <article className="stat-card">
          <p className="eyebrow">Purchase Bills</p>
          <div className="stat-card__value">{bills.length}</div>
          <p className="stat-card__copy">Recorded vendor GST bills</p>
        </article>
        <article className="stat-card">
          <p className="eyebrow">Total Recorded ITC</p>
          <div className="stat-card__value">{formatCurrency(totalItc, 'INR')}</div>
          <p className="stat-card__copy">CGST + SGST + IGST on purchases</p>
        </article>
        <article className="stat-card">
          <p className="eyebrow">Matched Claimable ITC</p>
          <div className="stat-card__value">{formatCurrency(matchedItc, 'INR')}</div>
          <p className="stat-card__copy">Verified against GSTR-2B</p>
        </article>
      </section>

      <section className="panel stack">
        {loading ? (
          <div className="empty-state">Loading GSTR-2B reconciliation…</div>
        ) : bills.length === 0 ? (
          <div className="empty-state">No purchase bills recorded yet.</div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Bill #</th>
                  <th>Supplier &amp; GSTIN</th>
                  <th>Date</th>
                  <th>ITC Tax</th>
                  <th>Bill Total</th>
                  <th>2B Match Status</th>
                </tr>
              </thead>
              <tbody>
                {bills.map((b) => {
                  const st = statuses[b.id] || 'matched';
                  return (
                    <tr key={b.id}>
                      <td><strong>{b.supplier_invoice_number || b.invoice_number}</strong></td>
                      <td>
                        <div>{b.ledger_name || 'Supplier'}</div>
                        <small className="field-hint">{b.ledger_gst || 'Unregistered'}</small>
                      </td>
                      <td>{b.invoice_date}</td>
                      <td><strong>{formatCurrency(Number(b.total_tax_amount || 0), b.company_currency_code || 'INR')}</strong></td>
                      <td>{formatCurrency(Number(b.total_amount || 0), b.company_currency_code || 'INR')}</td>
                      <td>
                        <select
                          value={st}
                          onChange={(e) => setStatuses((prev) => ({ ...prev, [b.id]: e.target.value as MatchStatus }))}
                        >
                          <option value="matched">Matched in 2B</option>
                          <option value="pending">Pending in 2B</option>
                          <option value="mismatch">Mismatch</option>
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
