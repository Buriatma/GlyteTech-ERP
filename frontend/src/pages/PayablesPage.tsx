import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api, { getApiErrorMessage } from '../api/client';
import StatusToasts from '../components/StatusToasts';
import type { Invoice } from '../types/api';
import formatCurrency from '../utils/formatting';

export default function PayablesPage() {
  const [bills, setBills] = useState<Invoice[]>([]);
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
        setBills(all.filter((inv) => inv.voucher_type === 'purchase' && inv.payment_status !== 'paid'));
      } catch (err) {
        if (active) setError(getApiErrorMessage(err, 'Unable to load supplier payables'));
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  const totalPayable = bills.reduce((sum, b) => sum + Number(b.total_amount ?? 0), 0);

  return (
    <div className="page-grid">
      <section className="page-hero">
        <div>
          <p className="eyebrow">💳 Accounts Payable</p>
          <h1 className="page-title">Supplier Bills &amp; Payables</h1>
          <p className="section-copy">Track unpaid and overdue vendor purchase bills and settle supplier balances.</p>
        </div>
        <Link to="/payments" className="button button--primary">+ Pay Supplier</Link>
      </section>

      <StatusToasts error={error} onClearError={() => setError('')} onClearSuccess={() => {}} />

      <section className="stats-grid stats-grid--dense">
        <article className="stat-card">
          <p className="eyebrow">Unpaid Supplier Bills</p>
          <div className="stat-card__value">{bills.length}</div>
          <p className="stat-card__copy">Purchase bills awaiting settlement</p>
        </article>
        <article className="stat-card">
          <p className="eyebrow">Total Payable</p>
          <div className="stat-card__value">{formatCurrency(totalPayable, 'INR')}</div>
          <p className="stat-card__copy">Outstanding vendor balance</p>
        </article>
      </section>

      <section className="panel stack">
        {loading ? (
          <div className="empty-state">Loading payables…</div>
        ) : bills.length === 0 ? (
          <div className="empty-state">All supplier purchase bills are paid!</div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Bill #</th>
                  <th>Supplier</th>
                  <th>Date</th>
                  <th>Due Date</th>
                  <th>Balance Due</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {bills.map((b) => (
                  <tr key={b.id}>
                    <td><strong>{b.supplier_invoice_number || b.invoice_number}</strong></td>
                    <td>{b.ledger_name || 'Supplier'}</td>
                    <td>{b.invoice_date}</td>
                    <td>{b.due_date || '—'}</td>
                    <td><strong>{formatCurrency(Number(b.total_amount ?? 0), b.company_currency_code || 'INR')}</strong></td>
                    <td><span className="status-badge">{b.payment_status}</span></td>
                    <td style={{ textAlign: 'right' }}>
                      <Link to="/payments" className="button button--primary button--small">Pay Supplier</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
