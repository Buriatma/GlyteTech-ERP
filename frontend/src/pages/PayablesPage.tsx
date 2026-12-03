import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Printer } from 'lucide-react';
import api, { getApiErrorMessage } from '../api/client';
import { fetchCompanyProfile } from '../features/invoices/api';
import ReceiptModal from '../components/ReceiptModal';
import StatusToasts from '../components/StatusToasts';
import type { Invoice, Payment } from '../types/api';
import formatCurrency, { formatDate } from '../utils/formatting';

type PayablesTab = 'bills' | 'payments';

export default function PayablesPage() {
  const [activeTab, setActiveTab] = useState<PayablesTab>('bills');
  const [bills, setBills] = useState<Invoice[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingPayments, setLoadingPayments] = useState(false);
  const [printingId, setPrintingId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [payingBill, setPayingBill] = useState<Invoice | null>(null);
  const [selectedBillIds, setSelectedBillIds] = useState<number[]>([]);
  const [bulkPayingBills, setBulkPayingBills] = useState<Invoice[] | null>(null);
  const [currencyCode, setCurrencyCode] = useState('INR');

  const loadBills = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<{ items: Invoice[] }>('/invoices/', { params: { voucher_type: 'purchase', page_size: 200 } });
      const all = Array.isArray(res.data?.items) ? res.data.items : [];
      setBills(all.filter((inv) => inv.voucher_type === 'purchase' && inv.status === 'active' && inv.payment_status !== 'paid'));
      setSelectedBillIds([]);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load supplier payables'));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadPayments = useCallback(async () => {
    setLoadingPayments(true);
    try {
      const res = await api.get<Payment[]>('/payments/', { params: { voucher_type: 'payment' } });
      setPayments(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load supplier payment history'));
    } finally {
      setLoadingPayments(false);
    }
  }, []);

  useEffect(() => {
    void loadBills();
    void loadPayments();
    void fetchCompanyProfile().then((c) => {
      if (c?.currency_code) setCurrencyCode(c.currency_code);
    }).catch(() => {});
  }, [loadBills, loadPayments]);

  const billBalance = (b: Invoice) => Number(b.remaining_amount ?? b.outstanding_amount ?? b.total_amount ?? 0);
  const totalPayable = bills.reduce((sum, b) => sum + billBalance(b), 0);
  const totalPaid = payments.reduce((sum, p) => sum + Number(p.amount || 0), 0);

  const selectedBills = bills.filter((b) => selectedBillIds.includes(b.id));
  const selectedLedgerId = selectedBills[0]?.ledger_id ?? null;
  const selectedSupplierName = selectedBills[0]?.ledger?.name || selectedBills[0]?.ledger_name || 'Supplier';
  const selectedTotal = selectedBills.reduce((sum, b) => sum + billBalance(b), 0);

  function toggleBillSelection(bill: Invoice) {
    if (!bill.ledger_id) return;
    if (selectedBillIds.includes(bill.id)) {
      setSelectedBillIds((prev) => prev.filter((id) => id !== bill.id));
      return;
    }
    if (selectedLedgerId !== null && bill.ledger_id !== selectedLedgerId) {
      setError('Select purchase bills for the same supplier to settle them together.');
      return;
    }
    setSelectedBillIds((prev) => [...prev, bill.id]);
  }

  async function handlePrintPaymentPdf(payment: Payment) {
    setPrintingId(payment.id);
    try {
      const res = await api.get<Blob>(`/payments/${payment.id}/pdf`, { responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      window.open(url, '_blank', 'noopener,noreferrer');
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to open payment voucher PDF'));
    } finally {
      setPrintingId(null);
    }
  }

  return (
    <div className="page-grid">
      <section className="page-hero">
        <div>
          <p className="eyebrow">💳 Accounts Payable</p>
          <h1 className="page-title">Supplier Bills &amp; Payables</h1>
          <p className="section-copy">Track unpaid and overdue vendor purchase bills, settle multiple bills together, and print payment vouchers.</p>
        </div>
        <Link to="/purchase-compose" className="button button--primary">+ New Purchase Bill</Link>
      </section>

      <StatusToasts error={error} success={success} onClearError={() => setError('')} onClearSuccess={() => setSuccess('')} />

      <section className="stats-grid stats-grid--dense">
        <article className="stat-card">
          <p className="eyebrow">Unpaid Supplier Bills</p>
          <div className="stat-card__value">{bills.length}</div>
          <p className="stat-card__copy">Purchase bills awaiting settlement</p>
        </article>
        <article className="stat-card">
          <p className="eyebrow">Total Payable</p>
          <div className="stat-card__value">{formatCurrency(totalPayable, currencyCode)}</div>
          <p className="stat-card__copy">Outstanding vendor balance</p>
        </article>
        <article className="stat-card">
          <p className="eyebrow">Payments Made</p>
          <div className="stat-card__value">{formatCurrency(totalPaid, currencyCode)}</div>
          <p className="stat-card__copy">{payments.length} supplier payment voucher(s)</p>
        </article>
      </section>

      <section className="panel stack">
        <div className="button-row" role="tablist" aria-label="Payables sections">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'bills'}
            className={`button ${activeTab === 'bills' ? 'button--primary' : 'button--ghost'}`}
            onClick={() => setActiveTab('bills')}
          >
            Unpaid Bills ({bills.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'payments'}
            className={`button ${activeTab === 'payments' ? 'button--primary' : 'button--ghost'}`}
            onClick={() => setActiveTab('payments')}
          >
            Payments Made ({payments.length})
          </button>
        </div>

        {activeTab === 'bills' ? (
          <>
            {selectedBills.length > 0 ? (
              <div className="summary-box" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
                <div>
                  <strong>{selectedBills.length} bill(s) selected</strong> for {selectedSupplierName} · Total Due:{' '}
                  <strong>{formatCurrency(selectedTotal, selectedBills[0]?.company_currency_code || 'INR')}</strong>
                </div>
                <div className="button-row">
                  <button type="button" className="button button--ghost button--small" onClick={() => setSelectedBillIds([])}>
                    Clear
                  </button>
                  <button
                    type="button"
                    className="button button--primary button--small"
                    onClick={() => setBulkPayingBills(selectedBills)}
                  >
                    Settle Selected Bills
                  </button>
                </div>
              </div>
            ) : null}

            {loading ? (
              <div className="empty-state">Loading payables…</div>
            ) : bills.length === 0 ? (
              <div className="empty-state">All supplier purchase bills are paid!</div>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th style={{ width: '36px' }} aria-label="Select" />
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
                    {bills.map((b) => {
                      const isSelected = selectedBillIds.includes(b.id);
                      const disabledOtherSupplier = !b.ledger_id || (selectedLedgerId !== null && b.ledger_id !== selectedLedgerId);
                      return (
                        <tr key={b.id}>
                          <td>
                            <input
                              type="checkbox"
                              checked={isSelected}
                              disabled={disabledOtherSupplier}
                              aria-label={`Select bill ${b.supplier_invoice_number || b.invoice_number}`}
                              onChange={() => toggleBillSelection(b)}
                            />
                          </td>
                          <td><strong>{b.supplier_invoice_number || b.invoice_number}</strong></td>
                          <td>{b.ledger_name || 'Supplier'}</td>
                          <td>{b.invoice_date}</td>
                          <td>{b.due_date || '—'}</td>
                          <td><strong>{formatCurrency(billBalance(b), b.company_currency_code || 'INR')}</strong></td>
                          <td><span className="status-badge">{b.payment_status}</span></td>
                          <td style={{ textAlign: 'right' }}>
                            {b.ledger_id ? (
                              <button type="button" className="button button--primary button--small" onClick={() => setPayingBill(b)}>
                                Pay Supplier
                              </button>
                            ) : (
                              <Link to={`/invoices/edit/${b.id}`} className="button button--secondary button--small">Open Bill</Link>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : (
          loadingPayments ? (
            <div className="empty-state">Loading supplier payments…</div>
          ) : payments.length === 0 ? (
            <div className="empty-state">No supplier payment vouchers recorded yet.</div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Voucher #</th>
                    <th>Date</th>
                    <th>Supplier</th>
                    <th>Account / Mode</th>
                    <th>Bills Settled</th>
                    <th style={{ textAlign: 'right' }}>Amount Paid</th>
                    <th style={{ textAlign: 'right' }}>Voucher PDF</th>
                  </tr>
                </thead>
                <tbody>
                  {payments.map((p) => {
                    const tdsTotal = (p.invoice_allocations ?? []).reduce((s, a) => s + Number(a.tds_amount || 0), 0);
                    const billList = (p.invoice_allocations ?? [])
                      .map((a) => a.invoice_number || `#${a.invoice_id}`)
                      .join(', ');
                    return (
                      <tr key={p.id}>
                        <td><strong>{p.payment_number || `#${p.id}`}</strong></td>
                        <td>{formatDate(p.date)}</td>
                        <td>{p.ledger_name || 'Supplier'}</td>
                        <td>
                          {[p.account_display_name, p.mode, p.reference].filter(Boolean).join(' · ') || '—'}
                        </td>
                        <td>{billList || 'On account'}</td>
                        <td style={{ textAlign: 'right' }}>
                          <strong>{formatCurrency(p.amount, currencyCode)}</strong>
                          {tdsTotal > 0 ? (
                            <div className="table-subtext">TDS: {formatCurrency(tdsTotal, currencyCode)}</div>
                          ) : null}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            type="button"
                            className="button button--secondary button--small"
                            disabled={printingId === p.id}
                            onClick={() => void handlePrintPaymentPdf(p)}
                            title="Print or download payment voucher PDF"
                          >
                            <Printer size={14} aria-hidden="true" />{' '}
                            {printingId === p.id ? 'Opening…' : 'Print Voucher'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        )}
      </section>

      {payingBill && payingBill.ledger_id ? (
        <ReceiptModal
          ledgerId={payingBill.ledger_id}
          ledgerName={payingBill.ledger?.name || payingBill.ledger_name || 'Supplier'}
          currencyCode={payingBill.company_currency_code || 'INR'}
          voucherType="payment"
          invoiceId={payingBill.id}
          onClose={() => setPayingBill(null)}
          onSuccess={(message) => {
            setPayingBill(null);
            setSuccess(message);
            void loadBills();
            void loadPayments();
          }}
          onError={(message) => setError(message)}
        />
      ) : null}

      {bulkPayingBills && bulkPayingBills.length > 0 && bulkPayingBills[0].ledger_id ? (
        <ReceiptModal
          ledgerId={bulkPayingBills[0].ledger_id}
          ledgerName={bulkPayingBills[0].ledger?.name || bulkPayingBills[0].ledger_name || 'Supplier'}
          currencyCode={bulkPayingBills[0].company_currency_code || 'INR'}
          voucherType="payment"
          initialBillIds={bulkPayingBills.map((b) => b.id)}
          onClose={() => setBulkPayingBills(null)}
          onSuccess={(message) => {
            setBulkPayingBills(null);
            setSelectedBillIds([]);
            setSuccess(message);
            void loadBills();
            void loadPayments();
          }}
          onError={(message) => setError(message)}
        />
      ) : null}
    </div>
  );
}
