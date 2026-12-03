import { useEffect, useRef, useState } from 'react';
import api, { getApiErrorMessage } from '../api/client';
import type { CompanyAccount, CreditNote, OutstandingInvoice, Payment, PaymentCreate, PaymentInvoiceAllocation } from '../types/api';
import { fetchOutstandingInvoices } from '../features/invoices/api';
import formatCurrency from '../utils/formatting';
import { dueBadgeLabel, formatInvoiceDateLabel } from '../utils/invoiceDueDate';
import { remainingAmount } from '../utils/validateAllocations';
import { totalTds, validateTdsAllocations } from '../utils/tds';
import TdsAllocationFields from './TdsAllocationFields';
import EmptyState from './EmptyState';
import ModalCloseButton from './ModalCloseButton';
import { useFY } from '../context/FYContext';
import FYDateWarning from './FYDateWarning';
import { useEscapeClose } from '../hooks/useEscapeClose';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { toLocalDateTimeInput } from '../utils/dateRanges';
import { defaultPaymentAccountId } from '../utils/cashBank';

interface ReceiptModalProps {
  ledgerId: number;
  ledgerName: string;
  currencyCode?: string;
  /** 'receipt' for customer sales receipts, 'payment' for supplier purchase bill payments. */
  voucherType?: 'receipt' | 'payment';
  /** Opens with this invoice ticked and its remaining amount filled in. */
  invoiceId?: number;
  /** Opens with multiple bills pre-selected for bulk supplier settlement. */
  initialBillIds?: number[];
  /** Links an advance customer receipt to a Proforma Invoice (carries forward on conversion). */
  proformaQuotationId?: number;
  defaultAmount?: number;
  defaultNotes?: string;
  onClose: () => void;
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
}

function sumAllocatedAmount(allocations: PaymentInvoiceAllocation[] | undefined): number {
  return (allocations ?? []).reduce((total, allocation) => total + Number(allocation.allocated_amount || 0), 0);
}

function buildSuggestedAllocations(invoices: OutstandingInvoice[]): PaymentInvoiceAllocation[] {
  return invoices
    .filter((invoice) => (invoice.suggested_allocation_amount || 0) > 0)
    .map((invoice) => ({
      invoice_id: invoice.id,
      invoice_number: invoice.invoice_number,
      invoice_date: invoice.invoice_date,
      due_date: invoice.due_date,
      allocated_amount: invoice.suggested_allocation_amount || 0,
    }));
}

function upsertAllocation(
  allocations: PaymentInvoiceAllocation[] | undefined,
  invoice: OutstandingInvoice,
  allocatedAmount: number,
): PaymentInvoiceAllocation[] {
  const nextAllocations = [...(allocations ?? [])];
  const existingIndex = nextAllocations.findIndex((allocation) => allocation.invoice_id === invoice.id);
  const nextAllocation: PaymentInvoiceAllocation = {
    invoice_id: invoice.id,
    invoice_number: invoice.invoice_number,
    invoice_date: invoice.invoice_date,
    due_date: invoice.due_date,
    allocated_amount: allocatedAmount,
  };

  if (existingIndex >= 0) {
    nextAllocations[existingIndex] = { ...nextAllocations[existingIndex], ...nextAllocation };
    return nextAllocations;
  }

  return [...nextAllocations, nextAllocation];
}

function removeAllocation(allocations: PaymentInvoiceAllocation[] | undefined, invoiceId: number): PaymentInvoiceAllocation[] {
  return (allocations ?? []).filter((allocation) => allocation.invoice_id !== invoiceId);
}

export default function ReceiptModal({
  ledgerId,
  ledgerName,
  currencyCode = 'INR',
  voucherType = 'receipt',
  invoiceId,
  initialBillIds,
  proformaQuotationId,
  defaultAmount,
  defaultNotes,
  onClose,
  onSuccess,
  onError,
}: ReceiptModalProps) {
  const isSupplierPayment = voucherType === 'payment';
  const { activeFY } = useFY();

  const panelRef = useRef<HTMLDivElement>(null);
  const amountInputRef = useRef<HTMLInputElement>(null);

  useEscapeClose(onClose);
  useDialogFocus(panelRef, { initialFocus: amountInputRef });

  const [form, setForm] = useState<PaymentCreate>({
    ledger_id: ledgerId,
    voucher_type: voucherType,
    amount: defaultAmount && defaultAmount > 0 ? Math.round(defaultAmount * 100) / 100 : 0,
    account_id: null,
    date: toLocalDateTimeInput(new Date()),
    mode: '',
    reference: '',
    notes: defaultNotes ?? '',
    proforma_quotation_id: proformaQuotationId ?? null,
    invoice_allocations: [],
  });
  const [companyAccounts, setCompanyAccounts] = useState<CompanyAccount[]>([]);
  const [outstandingInvoices, setOutstandingInvoices] = useState<OutstandingInvoice[]>([]);
  const [loadingOutstanding, setLoadingOutstanding] = useState(false);
  const [debitNotes, setDebitNotes] = useState<CreditNote[]>([]);
  const [selectedDebitNoteIds, setSelectedDebitNoteIds] = useState<number[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const preselected = useRef(false);
  // True while the only allocation is the preselected invoice and the owner has
  // not touched allocations: it then follows min(amount, remaining).
  const followAmount = useRef(false);

  // Load company accounts
  useEffect(() => {
    let cancelled = false;
    api.get<CompanyAccount[]>('/company-accounts/')
      .then((res) => {
        if (cancelled) return;
        setCompanyAccounts(res.data);
        // Start on the company's Cash account rather than Unallocated.
        setForm((f) => (f.account_id == null ? { ...f, account_id: defaultPaymentAccountId(res.data) } : f));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  // Load outstanding invoices when amount or voucher type changes
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setLoadingOutstanding(true);
        const invoices = await fetchOutstandingInvoices({
          ledgerId,
          voucherType,
          amount: form.amount > 0 ? form.amount : undefined,
        });
        if (!cancelled) {
          setOutstandingInvoices(invoices);
        }
      } catch (err) {
        if (!cancelled) {
          onError(getApiErrorMessage(err, 'Unable to load outstanding invoices'));
        }
      } finally {
        if (!cancelled) {
          setLoadingOutstanding(false);
        }
      }
    })();
    return () => { cancelled = true; };
  }, [ledgerId, form.amount]);

  // Load open inward Debit Notes for supplier payment adjustment
  useEffect(() => {
    if (!isSupplierPayment) return;
    let cancelled = false;
    api
      .get<{ items: CreditNote[] }>('/credit-notes/', {
        params: { ledger_id: ledgerId, direction: 'inward', status: 'active', page_size: 100 },
      })
      .then((res) => {
        if (!cancelled) {
          const items = Array.isArray(res.data?.items) ? res.data.items : [];
          setDebitNotes(items);
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [isSupplierPayment, ledgerId]);

  // Once the ledger's open invoices arrive, tick the one(s) we were opened for and
  // fill the amount with what is left on them. Done once, so later edits stick.
  useEffect(() => {
    if (preselected.current || outstandingInvoices.length === 0) return;
    const ids = initialBillIds && initialBillIds.length > 0
      ? initialBillIds
      : invoiceId !== undefined
        ? [invoiceId]
        : [];
    if (ids.length === 0) return;

    const targets = outstandingInvoices.filter((invoice) => ids.includes(invoice.id));
    if (targets.length === 0) return;

    preselected.current = true;
    followAmount.current = targets.length === 1;
    const initialAllocations: PaymentInvoiceAllocation[] = targets.map((inv) => ({
      invoice_id: inv.id,
      invoice_number: inv.invoice_number,
      invoice_date: inv.invoice_date,
      due_date: inv.due_date,
      allocated_amount: inv.remaining_amount,
    }));
    const total = Math.round(targets.reduce((s, inv) => s + Number(inv.remaining_amount || 0), 0) * 100) / 100;
    setForm((f) => ({
      ...f,
      amount: total,
      invoice_allocations: initialAllocations,
    }));
  }, [invoiceId, initialBillIds, outstandingInvoices]);

  // Reset search when closing
  useEffect(() => {
    return () => setSearchQuery('');
  }, []);

  async function submitReceipt(andPrint: boolean) {
    if (form.amount <= 0) {
      onError('Amount must be greater than 0');
      return;
    }
    const tdsError = validateTdsAllocations(form.invoice_allocations, outstandingInvoices);
    if (tdsError) {
      onError(tdsError);
      return;
    }
    try {
      setSubmitting(true);
      const selectedNotes = debitNotes.filter((dn) => selectedDebitNoteIds.includes(dn.id));
      const dnNote = selectedNotes.length > 0
        ? `Adjusted Debit Note(s): ${selectedNotes.map((dn) => `${dn.credit_note_number} (${formatCurrency(dn.total_amount, currencyCode)})`).join(', ')}`
        : '';
      const combinedNotes = [form.notes?.trim(), dnNote].filter(Boolean).join(' | ');
      const res = await api.post<Payment>('/payments/', {
        ...form,
        notes: combinedNotes || undefined,
        proforma_quotation_id: proformaQuotationId ?? form.proforma_quotation_id ?? undefined,
        voucher_type: voucherType,
      });
      if (andPrint && res.data?.id) {
        try {
          const pdfRes = await api.get<Blob>(`/payments/${res.data.id}/pdf`, { responseType: 'blob' });
          const url = URL.createObjectURL(pdfRes.data);
          window.open(url, '_blank', 'noopener,noreferrer');
          window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
        } catch {
          /* receipt was saved; PDF open failure shouldn't block success */
        }
      }
      const warningMsg = res.data.warnings?.includes('invoice_date_outside_fy') && activeFY
        ? ` ⚠️ This date is outside the active financial year (${activeFY.label}). The receipt was still recorded.`
        : '';
      onSuccess(`${invoiceId !== undefined ? 'Payment' : 'Receipt'} recorded against ${ledgerName}` + warningMsg);
      onClose();
    } catch (err) {
      onError(getApiErrorMessage(err, 'Unable to record receipt'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    await submitReceipt(false);
  }

  const allocatedTotal = sumAllocatedAmount(form.invoice_allocations);
  const remainingUnallocated = remainingAmount(form.amount, allocatedTotal);
  const tdsTotal = totalTds(form.invoice_allocations);
  const selectedDebitNoteTotal = Math.round(
    debitNotes
      .filter((dn) => selectedDebitNoteIds.includes(dn.id))
      .reduce((sum, dn) => sum + Number(dn.total_amount || 0), 0) * 100,
  ) / 100;

  function toggleDebitNote(dnId: number) {
    const nextIds = selectedDebitNoteIds.includes(dnId)
      ? selectedDebitNoteIds.filter((id) => id !== dnId)
      : [...selectedDebitNoteIds, dnId];
    setSelectedDebitNoteIds(nextIds);
    const nextDnTotal = Math.round(
      debitNotes
        .filter((dn) => nextIds.includes(dn.id))
        .reduce((sum, dn) => sum + Number(dn.total_amount || 0), 0) * 100,
    ) / 100;
    // Recompute net cash/bank payout from selected bills' (remaining - tds) minus debit note credit
    setForm((f) => {
      const allocs = f.invoice_allocations ?? [];
      if (allocs.length === 0) return f;
      let creditLeft = nextDnTotal;
      const updatedAllocs = allocs.map((alloc) => {
        const inv = outstandingInvoices.find((i) => i.id === alloc.invoice_id);
        const maxSettle = Math.max(0, Number(inv?.remaining_amount ?? alloc.allocated_amount) - Number(alloc.tds_amount || 0));
        const deduct = Math.min(maxSettle, creditLeft);
        creditLeft = Math.round((creditLeft - deduct) * 100) / 100;
        return { ...alloc, allocated_amount: Math.max(0, Math.round((maxSettle - deduct) * 100) / 100) };
      });
      const nextCash = Math.round(updatedAllocs.reduce((s, a) => s + Number(a.allocated_amount || 0), 0) * 100) / 100;
      return { ...f, amount: nextCash, invoice_allocations: updatedAllocs };
    });
  }
  const filteredInvoices = searchQuery.trim()
    ? outstandingInvoices.filter((inv) =>
        (inv.invoice_number ?? '').toLowerCase().includes(searchQuery.trim().toLowerCase())
      )
    : outstandingInvoices;

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" onClick={onClose}>
      <div
        ref={panelRef}
        tabIndex={-1}
        className="modal-panel"
        onClick={(e) => e.stopPropagation()}
        style={{ outline: 'none' }}
      >
        <div className="panel stack">
          <div className="panel__header">
            <div>
              <p className="eyebrow">Receipt</p>
              <h2 className="nav-panel__title">
                {isSupplierPayment ? 'Pay Supplier' : invoiceId !== undefined ? 'Record payment' : 'Record Receipt'} — {ledgerName}
              </h2>
            </div>
            <ModalCloseButton onClick={onClose} label="Close record receipt" />
          </div>
          <form onSubmit={(e) => void handleSubmit(e)} className="stack">
            <div className="field">
              <label htmlFor="rcpt-amount">Amount *</label>
              <input
                ref={amountInputRef}
                id="rcpt-amount"
                className="input"
                type="number"
                min="0.01"
                step="0.01"
                value={form.amount || ''}
                onChange={(e) => {
                  const nextAmount = parseFloat(e.target.value) || 0;
                  setForm((f) => {
                    const only = f.invoice_allocations ?? [];
                    const target = outstandingInvoices.find((invoice) => invoice.id === invoiceId);
                    if (followAmount.current && target && only.length === 1 && only[0].invoice_id === target.id) {
                      return {
                        ...f,
                        amount: nextAmount,
                        invoice_allocations: upsertAllocation(only, target, Math.min(nextAmount, target.remaining_amount)),
                      };
                    }
                    return { ...f, amount: nextAmount };
                  });
                }}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="rcpt-account">Account</label>
              <select
                id="rcpt-account"
                className="input"
                value={form.account_id ?? ''}
                onChange={(e) => setForm((f) => ({ ...f, account_id: e.target.value ? Number(e.target.value) : null }))}
              >
                <option value="">Unallocated</option>
                {companyAccounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.display_name} ({account.account_type})
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="rcpt-date">Date</label>
              <input
                id="rcpt-date"
                className="input"
                type="datetime-local"
                value={form.date}
                onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
              />
              <FYDateWarning date={form.date} outcome="The receipt will still be recorded." />
            </div>
            <div className="field">
              <label htmlFor="rcpt-mode">Mode</label>
              <select
                id="rcpt-mode"
                className="input"
                value={form.mode}
                onChange={(e) => setForm((f) => ({ ...f, mode: e.target.value }))}
              >
                <option value="">Select mode</option>
                <option value="cash">Cash</option>
                <option value="bank">Bank Transfer</option>
                <option value="upi">UPI</option>
                <option value="cheque">Cheque</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="rcpt-ref">Reference (optional)</label>
              <input
                id="rcpt-ref"
                className="input"
                type="text"
                placeholder="Cheque no, txn ID..."
                value={form.reference}
                onChange={(e) => setForm((f) => ({ ...f, reference: e.target.value }))}
              />
            </div>
            <div className="field">
              <label htmlFor="rcpt-notes">Notes (optional)</label>
              <input
                id="rcpt-notes"
                className="input"
                type="text"
                value={form.notes}
                onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              />
            </div>

            {/* Debit Note Adjustment (Supplier Payments only) */}
            {isSupplierPayment && debitNotes.length > 0 ? (
              <div className="summary-box stack" style={{ gap: '8px' }}>
                <div>
                  <p className="eyebrow">Debit Note Adjustment</p>
                  <p className="muted-text" style={{ margin: 0 }}>
                    Select open debit notes to deduct from the net cash/bank payout:
                  </p>
                </div>
                <div className="stack" style={{ gap: '6px', maxHeight: '140px', overflowY: 'auto' }}>
                  {debitNotes.map((dn) => {
                    const checked = selectedDebitNoteIds.includes(dn.id);
                    const linkedCount = dn.invoice_ids?.length ?? 0;
                    return (
                      <label key={dn.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', cursor: 'pointer' }}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleDebitNote(dn.id)}
                          />
                          <span>
                            <strong>{dn.credit_note_number}</strong>
                            {linkedCount > 0 ? ` (linked to ${linkedCount} bill${linkedCount === 1 ? '' : 's'})` : ' (unlinked)'}
                          </span>
                        </span>
                        <strong>{formatCurrency(dn.total_amount, currencyCode)}</strong>
                      </label>
                    );
                  })}
                </div>
                {selectedDebitNoteTotal > 0 ? (
                  <p className="table-subtext" style={{ margin: 0 }}>
                    Debit note credit applied: <strong>{formatCurrency(selectedDebitNoteTotal, currencyCode)}</strong>
                    {form.amount <= 0 ? ' · Net payout must be > 0 for a payment voucher.' : ''}
                  </p>
                ) : null}
              </div>
            ) : null}

            {/* Invoice Allocation Section */}
            <div className="summary-box stack" style={{ gap: '12px' }}>
              <div className="panel__header" style={{ marginBottom: 0 }}>
                <div>
                  <p className="eyebrow">Invoice Allocation</p>
                  <h3 className="nav-panel__title" style={{ margin: 0 }}>Allocate against invoices</h3>
                </div>
                <button
                  type="button"
                  className="button button--secondary button--small"
                  onClick={() => { followAmount.current = false; setForm((f) => ({ ...f, invoice_allocations: buildSuggestedAllocations(outstandingInvoices) })); }}
                  disabled={loadingOutstanding || outstandingInvoices.length === 0 || form.amount <= 0}
                >
                  Auto Select Oldest
                </button>
              </div>

              <p className="muted-text" style={{ margin: 0 }}>
                Allocated {formatCurrency(allocatedTotal, currencyCode)}
                {' · '}
                {remainingUnallocated >= 0
                  ? `Unallocated ${formatCurrency(remainingUnallocated, currencyCode)}`
                  : `Over-allocated by ${formatCurrency(Math.abs(remainingUnallocated), currencyCode)}`}
                {tdsTotal > 0 ? ` · TDS ${formatCurrency(tdsTotal, currencyCode)}` : ''}
              </p>

              {!loadingOutstanding && outstandingInvoices.length > 0 ? (
                <input
                  type="search"
                  className="input"
                  placeholder="Search by invoice number…"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  aria-label="Search invoices by number"
                />
              ) : null}

              {loadingOutstanding ? <EmptyState message="Loading invoice options..." /> : null}
              {!loadingOutstanding && outstandingInvoices.length === 0 ? (
                <EmptyState message="No outstanding invoices are available for this ledger." />
              ) : null}
              {!loadingOutstanding && outstandingInvoices.length > 0 && filteredInvoices.length === 0 ? (
                <p className="muted-text" style={{ margin: 0 }}>No invoices match your search.</p>
              ) : null}

              {!loadingOutstanding && filteredInvoices.length > 0 ? (
                <div className="stack" style={{ gap: '10px', maxHeight: '320px', overflowY: 'auto', paddingRight: '4px' }}>
                  {filteredInvoices.map((invoice) => {
                    const existingAllocation = (form.invoice_allocations ?? []).find(
                      (allocation) => allocation.invoice_id === invoice.id
                    );
                    const isSelected = Boolean(existingAllocation);

                    return (
                      <div key={invoice.id} className="summary-box" style={{ padding: '14px' }}>
                        <div style={{ display: 'grid', gap: '10px' }}>
                          <label style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', cursor: 'pointer' }}>
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={(event) => {
                                followAmount.current = false;
                                if (!event.target.checked) {
                                  setForm((f) => ({ ...f, invoice_allocations: removeAllocation(f.invoice_allocations, invoice.id) }));
                                  return;
                                }
                                const defaultAmount = invoice.suggested_allocation_amount || invoice.remaining_amount;
                                setForm((f) => ({ ...f, invoice_allocations: upsertAllocation(f.invoice_allocations, invoice, defaultAmount) }));
                              }}
                            />
                            <div style={{ display: 'grid', gap: '4px', flex: 1 }}>
                              <strong>{invoice.invoice_number || `#${invoice.id}`}</strong>
                              <span className="table-subtext">
                                Invoice {formatInvoiceDateLabel(invoice.invoice_date)}
                                {' · '}
                                Due {formatInvoiceDateLabel(invoice.due_date)}
                                {' · '}
                                Remaining {formatCurrency(invoice.remaining_amount, currencyCode)}
                              </span>
                              <span className="table-subtext">
                                Status {invoice.payment_status}
                                {typeof invoice.due_in_days === 'number' ? ` · ${dueBadgeLabel(invoice.due_in_days)}` : ''}
                              </span>
                            </div>
                          </label>

                          {isSelected ? (
                            <div className="field" style={{ marginLeft: '28px' }}>
                              <label htmlFor={`rcpt-allocation-${invoice.id}`}>Allocated amount</label>
                              <input
                                id={`rcpt-allocation-${invoice.id}`}
                                className="input"
                                type="number"
                                min={Number(existingAllocation?.tds_amount || 0) > 0 ? '0' : '0.01'}
                                step="0.01"
                                value={existingAllocation?.allocated_amount || ''}
                                onChange={(event) => {
                                  followAmount.current = false;
                                  const nextAmount = parseFloat(event.target.value) || 0;
                                  setForm((f) => ({ ...f, invoice_allocations: upsertAllocation(f.invoice_allocations, invoice, nextAmount) }));
                                }}
                              />
                            </div>
                          ) : null}
                          {existingAllocation ? (
                            <TdsAllocationFields
                              allocation={existingAllocation}
                              invoice={invoice}
                              paymentDate={form.date}
                              currencyCode={currencyCode}
                              idPrefix={`rcpt-${invoice.id}`}
                              onChange={(patch) => {
                                followAmount.current = false;
                                setForm((f) => {
                                  const nextAllocs = (f.invoice_allocations ?? []).map((allocation) => {
                                    if (allocation.invoice_id !== invoice.id) return allocation;
                                    const nextTds = Number(patch.tds_amount ?? allocation.tds_amount ?? 0);
                                    const maxCash = Math.max(0, Math.round((invoice.remaining_amount - nextTds) * 100) / 100);
                                    const nextCash = Number(allocation.allocated_amount || 0) + nextTds > invoice.remaining_amount
                                      ? maxCash
                                      : allocation.allocated_amount;
                                    return { ...allocation, ...patch, allocated_amount: nextCash };
                                  });
                                  const nextTotal = Math.max(
                                    0,
                                    Math.round((sumAllocatedAmount(nextAllocs) - selectedDebitNoteTotal) * 100) / 100,
                                  );
                                  return {
                                    ...f,
                                    amount: nextAllocs.length > 0 ? nextTotal : f.amount,
                                    invoice_allocations: nextAllocs,
                                  };
                                });
                              }}
                            />
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>

            <div className="button-row" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="button button--secondary"
                disabled={submitting}
                onClick={() => void submitReceipt(true)}
                title={isSupplierPayment ? 'Save and open payment voucher PDF' : 'Save and open payment receipt PDF'}
              >
                {submitting ? 'Saving...' : isSupplierPayment ? 'Save & Print Voucher' : 'Save & Print Receipt'}
              </button>
              <button type="submit" className="button button--primary" disabled={submitting} title={isSupplierPayment ? 'Save payment' : 'Save receipt'} aria-label={isSupplierPayment ? 'Save payment' : 'Save receipt'}>
                {submitting ? 'Saving...' : isSupplierPayment ? 'Save Payment' : 'Save Receipt'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
