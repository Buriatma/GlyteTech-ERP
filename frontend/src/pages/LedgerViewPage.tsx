import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ChevronDown, ChevronUp, Download, Eye, EyeOff, FileText, FilePlus, Link2, Mail, MessageCircle, Pencil, ReceiptText, Share2, Trash2 } from 'lucide-react';
import api, { getApiErrorMessage } from '../api/client';
import type { CompanyAccount, CompanyProfile, Invoice, Ledger, LedgerAddress, LedgerStatement, OutstandingInvoice, Payment, PaymentCreate, PaymentInvoiceAllocation, PaymentUpdate, Product } from '../types/api';
import InvoicePreview from '../components/InvoicePreview';
import CreditNotePreview from '../components/CreditNotePreview';
import { noteDocumentLabelForVoucher, type NoteDocumentLabel } from '../utils/noteDocument';
import PaymentReceiptPreview from '../components/PaymentReceiptPreview';
import StatementPreview from '../components/StatementPreview';
import ShareModal from '../components/ShareModal';
import PublicLinksDialog from '../components/PublicLinksDialog';
import StatusToasts from '../components/StatusToasts';
import CreateInvoiceModal from '../components/CreateInvoiceModal';
import SendEmailModal from '../components/SendEmailModal';
import ConfirmDialog from '../components/ConfirmDialog';
import ModalCloseButton from '../components/ModalCloseButton';
import formatCurrency, { formatDate } from '../utils/formatting';
import { remainingAmount, validateAllocations } from '../utils/validateAllocations';
import { showTdsFields, totalTds, validateTdsAllocations } from '../utils/tds';
import { domIdPart } from '../utils/domId';
import TdsAllocationFields from '../components/TdsAllocationFields';
import { useFY } from '../context/FYContext';
import FYDateWarning from '../components/FYDateWarning';
import { useEscapeClose } from '../hooks/useEscapeClose';
import { fetchOutstandingInvoices, fetchLedgerAddresses, createLedgerAddress, updateLedgerAddress, deleteLedgerAddress } from '../features/invoices/api';
import { dueBadgeLabel, formatInvoiceDateLabel } from '../utils/invoiceDueDate.ts';
import EmptyState from '../components/EmptyState';
import LedgerPhoneLinks from '../components/LedgerPhoneLinks';
import { toIsoDate, toLocalDateTimeInput } from '../utils/dateRanges';
import { defaultPaymentAccountId } from '../utils/cashBank';
import { downloadCsv, type CsvValue } from '../utils/csv';
import { buildLedgerDatePresets, buildStatementVisibilityParams, computeDueAgingBuckets, filterStatementEntries, formatBalanceSide, statementEntryKey, summarizeVisibleTotals, type StatementEntryWithBalance } from '../utils/ledgerStatement';

function defaultDateRange() {
  const today = new Date();
  const firstDay = new Date(today.getFullYear(), today.getMonth(), 1);
  return { fromDate: toIsoDate(firstDay), toDate: toIsoDate(today) };
}

function createDefaultPaymentForm(ledgerId: number, accountId: number | null = null): PaymentCreate {
  return {
    ledger_id: ledgerId,
    voucher_type: 'receipt',
    amount: 0,
    account_id: accountId,
    date: toLocalDateTimeInput(new Date()),
    mode: '',
    reference: '',
    notes: '',
    invoice_allocations: [],
  };
}

function createDefaultEditPaymentForm(): PaymentUpdate {
  return {
    voucher_type: 'receipt',
    amount: 0,
    account_id: null,
    date: toLocalDateTimeInput(new Date()),
    mode: '',
    reference: '',
    notes: '',
    invoice_allocations: [],
  };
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

export default function LedgerViewPage() {
  const { id } = useParams<{ id: string }>();
  const ledgerId = Number(id);
  const navigate = useNavigate();
  const { activeFY } = useFY();

  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [statement, setStatement] = useState<LedgerStatement | null>(null);
  const [company, setCompany] = useState<CompanyProfile | null>(null);
  const [companyAccounts, setCompanyAccounts] = useState<CompanyAccount[]>([]);
    // Products are loaded with ledger data for future allocation/product flows.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [products, setProducts] = useState<Product[]>([]);
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);
  const [previewReceiptId, setPreviewReceiptId] = useState<number | null>(null);
  const [previewReceiptNumber, setPreviewReceiptNumber] = useState<string | null>(null);
  const [previewCreditNote, setPreviewCreditNote] = useState<{ id: number; number: string | null; label: NoteDocumentLabel } | null>(null);
  const [loadingLedger, setLoadingLedger] = useState(true);
  const [loadingStatement, setLoadingStatement] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [period, setPeriod] = useState(() => ({
    fromDate: activeFY?.start_date ?? defaultDateRange().fromDate,
    toDate: activeFY?.end_date ?? defaultDateRange().toDate,
  }));
  const [refreshKey, setRefreshKey] = useState(0);
  const [showPaymentForm, setShowPaymentForm] = useState(false);
  const [paymentForm, setPaymentForm] = useState<PaymentCreate>(() => createDefaultPaymentForm(ledgerId));
  const [outstandingInvoices, setOutstandingInvoices] = useState<OutstandingInvoice[]>([]);
  const [loadingOutstandingInvoices, setLoadingOutstandingInvoices] = useState(false);
  const [submittingPayment, setSubmittingPayment] = useState(false);
  const [showStatementPreview, setShowStatementPreview] = useState(false);
  const [entrySearch, setEntrySearch] = useState('');
  const [entryTypeFilter, setEntryTypeFilter] = useState<'all' | 'sales' | 'purchase' | 'payment' | 'receipt' | 'credit_note' | 'debit_note'>('all');
  const [ledgerViewMode, setLedgerViewMode] = useState<'table' | 'cards' | 'bills'>('table');
  const [hideTransactions, setHideTransactions] = useState(false);
  const [hideInvoices, setHideInvoices] = useState(false);
  const [hidePayments, setHidePayments] = useState(false);
  const [hiddenEntryKeys, setHiddenEntryKeys] = useState<Set<string>>(() => new Set());
  const [selectedEntryKeys, setSelectedEntryKeys] = useState<Set<string>>(() => new Set());
  const [selectedBillIds, setSelectedBillIds] = useState<Set<number>>(() => new Set());
  const [ledgerOptions, setLedgerOptions] = useState<Ledger[]>([]);
  const [compactAccountHeader, setCompactAccountHeader] = useState(false);
  const [ledgerAgingInvoices, setLedgerAgingInvoices] = useState<OutstandingInvoice[]>([]);
  const [showShareModal, setShowShareModal] = useState(false);
  const [showPublicLinksDialog, setShowPublicLinksDialog] = useState(false);
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [showEmailModal, setShowEmailModal] = useState(false);
  const [showStatementEmailModal, setShowStatementEmailModal] = useState(false);
  const [showActionsDropdown, setShowActionsDropdown] = useState(false);
  const actionsDropdownRef = useRef<HTMLDivElement>(null);
  const [editingPayment, setEditingPayment] = useState<Payment | null>(null);

  // Both payment dialogs are long enough to scroll; Escape is the way out that
  // does not depend on where the user has scrolled to.
  useEscapeClose(useCallback(() => {
    setShowPaymentForm(false);
    setEditingPayment(null);
  }, []));
  const [editPaymentForm, setEditPaymentForm] = useState<PaymentUpdate>(() => createDefaultEditPaymentForm());
  const [editOutstandingInvoices, setEditOutstandingInvoices] = useState<OutstandingInvoice[]>([]);
  const [loadingEditOutstandingInvoices, setLoadingEditOutstandingInvoices] = useState(false);
  const [submittingEditPayment, setSubmittingEditPayment] = useState(false);
  const [confirmDeletePaymentId, setConfirmDeletePaymentId] = useState<number | null>(null);
  const [deletingPayment, setDeletingPayment] = useState(false);
  const [allocationCreateSearch, setAllocationCreateSearch] = useState('');
  const [allocationEditSearch, setAllocationEditSearch] = useState('');
  // Address management state
  const [addresses, setAddresses] = useState<LedgerAddress[]>([]);
  const [addressFormLabel, setAddressFormLabel] = useState('');
  const [addressFormText, setAddressFormText] = useState('');
  const [editingAddressId, setEditingAddressId] = useState<number | null>(null);
  const [showAddressForm, setShowAddressForm] = useState(false);
  const [submittingAddress, setSubmittingAddress] = useState(false);

  // Reset the create form on every close, not just after a successful save.
  // The voucher type is otherwise sticky: an abandoned "Payment" entry becomes
  // the default for the next receipt, which then books to the wrong side.
  useEffect(() => {
    if (showPaymentForm) return;
    setAllocationCreateSearch('');
    // Start on the company's Cash account rather than Unallocated.
    setPaymentForm(createDefaultPaymentForm(ledgerId, defaultPaymentAccountId(companyAccounts)));
    setOutstandingInvoices([]);
  }, [showPaymentForm, ledgerId, companyAccounts]);

  useEffect(() => {
    if (!editingPayment) setAllocationEditSearch('');
  }, [editingPayment]);

  // Load ledger addresses
  useEffect(() => {
    if (!ledgerId) return;
    let cancelled = false;
    fetchLedgerAddresses(ledgerId)
      .then((addrs) => { if (!cancelled) setAddresses(addrs); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [ledgerId, refreshKey]);

  async function handleAddressSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!addressFormText.trim()) return;
    setSubmittingAddress(true);
    try {
      if (editingAddressId !== null) {
        const updated = await updateLedgerAddress(ledgerId, editingAddressId, {
          label: addressFormLabel.trim() || 'Address',
          address: addressFormText.trim(),
        });
        setAddresses((prev) => prev.map((a) => (a.id === editingAddressId ? updated : a)));
      } else {
        const created = await createLedgerAddress(ledgerId, {
          label: addressFormLabel.trim() || 'Address',
          address: addressFormText.trim(),
        });
        setAddresses((prev) => [...prev, created]);
      }
      setShowAddressForm(false);
      setEditingAddressId(null);
      setAddressFormLabel('');
      setAddressFormText('');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to save address'));
    } finally {
      setSubmittingAddress(false);
    }
  }

  async function handleAddressDelete(addressId: number) {
    try {
      await deleteLedgerAddress(ledgerId, addressId);
      setAddresses((prev) => prev.filter((a) => a.id !== addressId));
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to delete address'));
    }
  }

  function startEditingAddress(addr: LedgerAddress) {
    setEditingAddressId(addr.id);
    setAddressFormLabel(addr.label);
    setAddressFormText(addr.address);
    setShowAddressForm(true);
  }

  function cancelAddressForm() {
    setShowAddressForm(false);
    setEditingAddressId(null);
    setAddressFormLabel('');
    setAddressFormText('');
  }

  useEffect(() => {
    if (!showActionsDropdown) return;
    function handleClickOutside(e: MouseEvent) {
      if (actionsDropdownRef.current && !actionsDropdownRef.current.contains(e.target as Node)) {
        setShowActionsDropdown(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showActionsDropdown]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setLoadingLedger(true);
        const [ledgerRes, companyRes, accountsRes, productsRes] = await Promise.all([
          api.get<Ledger>(`/ledgers/${ledgerId}`),
          api.get<CompanyProfile>('/company/'),
          api.get<CompanyAccount[]>('/company-accounts/'),
          api.get<{ items: Product[] }>('/products/', { params: { page_size: 500 } }),
        ]);
        if (cancelled) return;
        setLedger(ledgerRes.data);
        setCompany(companyRes.data);
        setCompanyAccounts(accountsRes.data);
        setProducts(productsRes.data.items);
      } catch (err) {
        if (!cancelled) setError(getApiErrorMessage(err, 'Unable to load ledger'));
      } finally {
        if (!cancelled) setLoadingLedger(false);
      }
    })();
    return () => { cancelled = true; };
  }, [ledgerId]);

  useEffect(() => {
    if (!ledgerId || !period.fromDate || !period.toDate) return;
    let cancelled = false;
    (async () => {
      try {
        setLoadingStatement(true);
        setError('');
        const res = await api.get<LedgerStatement>(`/ledgers/${ledgerId}/statement`, {
          params: { from_date: period.fromDate, to_date: period.toDate },
        });
        if (!cancelled) setStatement(res.data);
      } catch (err) {
        if (!cancelled) {
          setStatement(null);
          setError(getApiErrorMessage(err, 'Unable to load ledger statement'));
        }
      } finally {
        if (!cancelled) setLoadingStatement(false);
      }
    })();
    return () => { cancelled = true; };
  }, [ledgerId, period.fromDate, period.toDate, refreshKey]);

  // Re-initialise date range when active FY changes
  useEffect(() => {
    setPeriod({
      fromDate: activeFY?.start_date ?? defaultDateRange().fromDate,
      toDate: activeFY?.end_date ?? defaultDateRange().toDate,
    });
  }, [activeFY]);

  // Load outstanding invoices for the ledger's Due Aging strip & Pending Bills tab
  useEffect(() => {
    if (!ledgerId || !ledger) return;
    let cancelled = false;
    fetchOutstandingInvoices({
      ledgerId,
      voucherType: ledger.account_type === 'supplier' ? 'payment' : 'receipt',
    })
      .then((invoices) => {
        if (!cancelled) setLedgerAgingInvoices(invoices);
      })
      .catch(() => {
        if (!cancelled) setLedgerAgingInvoices([]);
      });
    return () => {
      cancelled = true;
    };
  }, [ledgerId, ledger, refreshKey]);

  // Load party list for the header Quick Ledger Switcher
  useEffect(() => {
    let cancelled = false;
    api.get<{ items: Ledger[] } | Ledger[]>('/ledgers', { params: { page_size: 200 } })
      .then((res) => {
        if (cancelled) return;
        const items = Array.isArray(res.data) ? res.data : (res.data?.items ?? []);
        setLedgerOptions([...items].sort((a, b) => a.name.localeCompare(b.name)));
      })
      .catch(() => {
        if (!cancelled) setLedgerOptions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  // Clear per-ledger transient selection/hidden state when switching ledgers
  useEffect(() => {
    setHiddenEntryKeys(new Set());
    setSelectedEntryKeys(new Set());
    setSelectedBillIds(new Set());
  }, [ledgerId]);

  const statementVisibilityParams = buildStatementVisibilityParams({
    entrySearch,
    entryTypeFilter,
    hideInvoices,
    hidePayments,
    hiddenEntryKeys,
  });

  function openPaymentForInvoices(invoicesToSettle: OutstandingInvoice[]) {
    if (invoicesToSettle.length === 0) return;
    const total = Number(
      invoicesToSettle.reduce((sum, inv) => sum + Number(inv.remaining_amount ?? inv.outstanding_amount ?? 0), 0).toFixed(2),
    );
    const defaultVoucherType = ledger?.account_type === 'supplier' ? 'payment' : 'receipt';
    setPaymentForm({
      ...createDefaultPaymentForm(ledgerId, defaultPaymentAccountId(companyAccounts)),
      voucher_type: defaultVoucherType,
      amount: total,
      invoice_allocations: invoicesToSettle.map((inv) => ({
        invoice_id: inv.id,
        invoice_number: inv.invoice_number,
        invoice_date: inv.invoice_date,
        due_date: inv.due_date,
        allocated_amount: Number((inv.remaining_amount ?? inv.outstanding_amount ?? 0).toFixed(2)),
      })),
    });
    setShowPaymentForm(true);
  }

  function handleExportSelectedCsv(rowsToExport: StatementEntryWithBalance[]) {
    if (!ledger || rowsToExport.length === 0) return;
    const rows: CsvValue[][] = rowsToExport.map(({ entry, runningBalance }) => {
      const side = formatBalanceSide(runningBalance);
      return [
        entry.date,
        entry.reference_number || `#${entry.entry_id}`,
        entry.voucher_type,
        entry.notes ? `${entry.particulars} — ${entry.notes}` : entry.particulars,
        entry.debit > 0 ? entry.debit : 0,
        entry.credit > 0 ? entry.credit : 0,
        `${Math.abs(runningBalance).toFixed(2)}${side ? ` ${side}` : ''}`,
      ];
    });
    const safeName = ledger.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `ledger-${ledger.id}`;
    downloadCsv(
      `${safeName}-selected-${period.fromDate}-to-${period.toDate}.csv`,
      ['Date', 'Voucher #', 'Type', 'Particulars', 'Debit', 'Credit', 'Balance'],
      rows,
    );
  }

  function renderBalanceWithSide(amount: number) {
    const side = formatBalanceSide(amount);
    return (
      <>
        {formatCurrency(Math.abs(amount), activeCurrencyCode)}
        {side ? (
          <span className={`ledger-drcr-badge ledger-drcr-badge--${side.toLowerCase()}`}>
            {side}
          </span>
        ) : null}
      </>
    );
  }

  function handleExportStatementCsv() {
    if (!statement || !ledger) return;
    const filtered = filterStatementEntries(statement.entries, statement.opening_balance, {
      entrySearch,
      entryTypeFilter,
      hideInvoices,
      hidePayments,
      hiddenEntryKeys,
    });
    const rows: CsvValue[][] = [];
    if (Math.abs(statement.opening_balance) > 0.004) {
      const openSide = formatBalanceSide(statement.opening_balance);
      rows.push([
        period.fromDate,
        '—',
        'Opening',
        'Opening Balance brought forward',
        statement.opening_balance > 0 ? statement.opening_balance : 0,
        statement.opening_balance < 0 ? Math.abs(statement.opening_balance) : 0,
        `${Math.abs(statement.opening_balance).toFixed(2)}${openSide ? ` ${openSide}` : ''}`,
      ]);
    }
    for (const { entry, runningBalance } of filtered) {
      const side = formatBalanceSide(runningBalance);
      rows.push([
        entry.date,
        entry.reference_number || `#${entry.entry_id}`,
        entry.voucher_type,
        entry.notes ? `${entry.particulars} — ${entry.notes}` : entry.particulars,
        entry.debit > 0 ? entry.debit : 0,
        entry.credit > 0 ? entry.credit : 0,
        `${Math.abs(runningBalance).toFixed(2)}${side ? ` ${side}` : ''}`,
      ]);
    }
    const closeSide = formatBalanceSide(statement.closing_balance);
    rows.push([
      period.toDate,
      '',
      'Totals',
      `Period Totals (${filtered.length} entries)`,
      statement.period_debit,
      statement.period_credit,
      `${Math.abs(statement.closing_balance).toFixed(2)}${closeSide ? ` ${closeSide}` : ''}`,
    ]);
    const safeName = ledger.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `ledger-${ledger.id}`;
    downloadCsv(
      `${safeName}-statement-${period.fromDate}-to-${period.toDate}.csv`,
      ['Date', 'Voucher #', 'Type', 'Particulars', 'Debit', 'Credit', 'Balance'],
      rows,
    );
  }

  useEffect(() => {
    if (!showPaymentForm) return;

    let cancelled = false;
    (async () => {
      try {
        setLoadingOutstandingInvoices(true);
        const invoices = await fetchOutstandingInvoices({
          ledgerId,
          voucherType: paymentForm.voucher_type as 'receipt' | 'payment',
          amount: paymentForm.amount > 0 ? paymentForm.amount : undefined,
        });
        if (!cancelled) {
          setOutstandingInvoices(invoices);
        }
      } catch (err) {
        if (!cancelled) {
          setError(getApiErrorMessage(err, 'Unable to load outstanding invoices'));
        }
      } finally {
        if (!cancelled) {
          setLoadingOutstandingInvoices(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [ledgerId, paymentForm.amount, paymentForm.voucher_type, showPaymentForm]);

  useEffect(() => {
    if (!editingPayment) return;

    let cancelled = false;
    (async () => {
      try {
        setLoadingEditOutstandingInvoices(true);
        const invoices = await fetchOutstandingInvoices({
          ledgerId,
          voucherType: editPaymentForm.voucher_type as 'receipt' | 'payment',
          amount: editPaymentForm.amount > 0 ? editPaymentForm.amount : undefined,
          paymentId: editingPayment.id,
        });
        if (!cancelled) {
          setEditOutstandingInvoices(invoices);
        }
      } catch (err) {
        if (!cancelled) {
          setError(getApiErrorMessage(err, 'Unable to load invoice allocations'));
        }
      } finally {
        if (!cancelled) {
          setLoadingEditOutstandingInvoices(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [editPaymentForm.amount, editPaymentForm.voucher_type, editingPayment, ledgerId]);

  const activeCurrencyCode = company?.currency_code || 'INR';

  function renderAllocationSection(input: {
    allocations: PaymentInvoiceAllocation[] | undefined;
    amount: number;
    outstanding: OutstandingInvoice[];
    loading: boolean;
    voucherType: PaymentCreate['voucher_type'] | PaymentUpdate['voucher_type'];
    onChange: (allocations: PaymentInvoiceAllocation[]) => void;
    title: string;
    searchQuery: string;
    onSearchChange: (q: string) => void;
    paymentDate?: string;
  }) {
    if (input.voucherType !== 'receipt' && input.voucherType !== 'payment') {
      return null;
    }

    const allocatedTotal = sumAllocatedAmount(input.allocations);
    const remainingUnallocated = remainingAmount(input.amount, allocatedTotal);
    const tdsTotal = totalTds(input.allocations);
    const filteredInvoices = input.searchQuery.trim()
      ? input.outstanding.filter((inv) =>
          (inv.invoice_number ?? '').toLowerCase().includes(input.searchQuery.trim().toLowerCase())
        )
      : input.outstanding;

    return (
      <div className="summary-box stack" style={{ gap: '12px' }}>
        <div className="panel__header" style={{ marginBottom: 0 }}>
          <div>
            <p className="eyebrow">Invoice Allocation</p>
            <h3 className="nav-panel__title" style={{ margin: 0 }}>{input.title}</h3>
          </div>
          <button
            type="button"
            className="button button--secondary button--small"
            onClick={() => input.onChange(buildSuggestedAllocations(input.outstanding))}
            disabled={input.loading || input.outstanding.length === 0 || input.amount <= 0}
          >
            Auto Select Oldest
          </button>
        </div>

        <p className="muted-text" style={{ margin: 0 }}>
          Allocated {formatCurrency(allocatedTotal, activeCurrencyCode)}
          {' · '}
          {remainingUnallocated >= 0
            ? `Unallocated ${formatCurrency(remainingUnallocated, activeCurrencyCode)}`
            : `Over-allocated by ${formatCurrency(Math.abs(remainingUnallocated), activeCurrencyCode)}`}
          {tdsTotal > 0 ? ` · TDS ${formatCurrency(tdsTotal, activeCurrencyCode)}` : ''}
        </p>

        {!input.loading && input.outstanding.length > 0 ? (
          <input
            type="search"
            className="input"
            placeholder="Search by invoice number…"
            value={input.searchQuery}
            onChange={(e) => input.onSearchChange(e.target.value)}
            aria-label="Search invoices by number"
          />
        ) : null}

        {input.loading ? <EmptyState message="Loading invoice options..." /> : null}
        {!input.loading && input.outstanding.length === 0 ? (
          <EmptyState message="No outstanding invoices are available for this ledger." />
        ) : null}
        {!input.loading && input.outstanding.length > 0 && filteredInvoices.length === 0 ? (
          <p className="muted-text" style={{ margin: 0 }}>No invoices match your search.</p>
        ) : null}

        {!input.loading && filteredInvoices.length > 0 ? (
          <div className="stack" style={{ gap: '10px', maxHeight: '320px', overflowY: 'auto', paddingRight: '4px' }}>
            {filteredInvoices.map((invoice) => {
              const existingAllocation = (input.allocations ?? []).find((allocation) => allocation.invoice_id === invoice.id);
              const isSelected = Boolean(existingAllocation);

              return (
                <div key={invoice.id} className="summary-box" style={{ padding: '14px' }}>
                  <div style={{ display: 'grid', gap: '10px' }}>
                    <label style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={(event) => {
                          if (!event.target.checked) {
                            input.onChange(removeAllocation(input.allocations, invoice.id));
                            return;
                          }

                          const defaultAmount = invoice.suggested_allocation_amount || invoice.remaining_amount;
                          input.onChange(upsertAllocation(input.allocations, invoice, defaultAmount));
                        }}
                      />
                      <div style={{ display: 'grid', gap: '4px', flex: 1 }}>
                        <strong>{invoice.invoice_number || `#${invoice.id}`}</strong>
                        <span className="table-subtext">
                          Invoice {formatInvoiceDateLabel(invoice.invoice_date)}
                          {' · '}
                          Due {formatInvoiceDateLabel(invoice.due_date)}
                          {' · '}
                          Remaining {formatCurrency(invoice.remaining_amount, activeCurrencyCode)}
                        </span>
                        <span className="table-subtext">
                          Status {invoice.payment_status}
                          {typeof invoice.due_in_days === 'number' ? ` · ${dueBadgeLabel(invoice.due_in_days)}` : ''}
                        </span>
                      </div>
                    </label>

                    {isSelected ? (
                      <div className="field" style={{ marginLeft: '28px' }}>
                        <label htmlFor={`allocation-${domIdPart(input.title)}-${invoice.id}`}>Allocated amount</label>
                        <input
                          id={`allocation-${domIdPart(input.title)}-${invoice.id}`}
                          className="input"
                          type="number"
                          min={Number(existingAllocation?.tds_amount || 0) > 0 ? '0' : '0.01'}
                          step="0.01"
                          value={existingAllocation?.allocated_amount || ''}
                          onChange={(event) => {
                            const nextAmount = parseFloat(event.target.value) || 0;
                            input.onChange(upsertAllocation(input.allocations, invoice, nextAmount));
                          }}
                        />
                      </div>
                    ) : null}
                    {existingAllocation && showTdsFields(input.voucherType, company?.enable_purchase_tds, existingAllocation) ? (
                      <TdsAllocationFields
                        allocation={existingAllocation}
                        invoice={invoice}
                        paymentDate={input.paymentDate}
                        currencyCode={activeCurrencyCode}
                        idPrefix={`allocation-${domIdPart(input.title)}-${invoice.id}`}
                        onChange={(patch) => input.onChange(
                          (input.allocations ?? []).map((allocation) =>
                            allocation.invoice_id === invoice.id ? { ...allocation, ...patch } : allocation,
                          ),
                        )}
                      />
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
    );
  }

  async function handleViewInvoice(invoiceId: number) {
    try {
      setError('');
      const res = await api.get<Invoice>(`/invoices/${invoiceId}`);
      setPreviewInvoice(res.data);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load invoice'));
    }
  }

  async function handleSubmitPayment(e: React.FormEvent) {
    e.preventDefault();
    if (paymentForm.amount <= 0) {
      setError('Amount must be greater than 0');
      return;
    }
    const allocationError = validateAllocations(paymentForm.invoice_allocations, paymentForm.amount);
    if (allocationError) {
      setError(allocationError);
      return;
    }
    const tdsError = validateTdsAllocations(paymentForm.invoice_allocations, outstandingInvoices);
    if (tdsError) {
      setError(tdsError);
      return;
    }
    try {
      setSubmittingPayment(true);
      setError('');
      const res = await api.post<Payment>('/payments/', paymentForm);
      setShowPaymentForm(false);
      // Refresh statement
      setRefreshKey((k) => k + 1);
      if (res.data.warnings?.includes('invoice_date_outside_fy') && activeFY) {
        setSuccess(
          `⚠️ This date is outside the active financial year (${activeFY.label}). The payment was still recorded.`,
        );
      }
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to record payment'));
    } finally {
      setSubmittingPayment(false);
    }
  }

  async function handleLoadEditPayment(paymentId: number) {
    try {
      setError('');
      const res = await api.get<Payment>(`/payments/${paymentId}`);
      setEditingPayment(res.data);
      setEditPaymentForm({
        voucher_type: res.data.voucher_type,
        amount: res.data.amount,
        account_id: res.data.account_id ?? null,
        date: res.data.date.slice(0, 16),
        mode: res.data.mode || '',
        reference: res.data.reference || '',
        notes: res.data.notes || '',
        invoice_allocations: (res.data.invoice_allocations ?? []).map((allocation) => ({
          id: allocation.id,
          invoice_id: allocation.invoice_id,
          invoice_number: allocation.invoice_number,
          invoice_date: allocation.invoice_date,
          due_date: allocation.due_date,
          allocated_amount: allocation.allocated_amount,
          tds_amount: allocation.tds_amount ?? 0,
          tds_section_id: allocation.tds_section_id ?? null,
        })),
      });
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load payment'));
    }
  }

  async function handleUpdatePayment(e: React.FormEvent) {
    e.preventDefault();
    if (!editingPayment) return;
    if ((editPaymentForm.amount ?? 0) <= 0) {
      setError('Amount must be greater than 0');
      return;
    }
    const editAllocationError = validateAllocations(editPaymentForm.invoice_allocations, editPaymentForm.amount ?? 0);
    if (editAllocationError) {
      setError(editAllocationError);
      return;
    }
    const editTdsError = validateTdsAllocations(editPaymentForm.invoice_allocations, editOutstandingInvoices);
    if (editTdsError) {
      setError(editTdsError);
      return;
    }
    try {
      setSubmittingEditPayment(true);
      setError('');
      await api.put<Payment>(`/payments/${editingPayment.id}`, editPaymentForm);
      setEditingPayment(null);
      setEditOutstandingInvoices([]);
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to update payment'));
    } finally {
      setSubmittingEditPayment(false);
    }
  }

  async function handleConfirmDeletePayment() {
    if (confirmDeletePaymentId === null) return;
    try {
      setDeletingPayment(true);
      setError('');
      await api.delete(`/payments/${confirmDeletePaymentId}`);
      setConfirmDeletePaymentId(null);
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to cancel payment'));
    } finally {
      setDeletingPayment(false);
    }
  }

  if (loadingLedger) {
    return (
      <div className="page-grid">
        <section className="page-hero">
          <div>
            <p className="eyebrow">Ledgers</p>
            <h1 className="page-title">Loading ledger...</h1>
          </div>
        </section>
      </div>
    );
  }

  if (!ledger) {
    return (
      <div className="page-grid">
        <section className="page-hero">
          <div>
            <p className="eyebrow">Ledgers</p>
            <h1 className="page-title">Ledger not found</h1>
          </div>
        </section>
        <StatusToasts error={error} onClearError={() => setError('')} onClearSuccess={() => {}} />
      </div>
    );
  }

  return (
    <div className="page-grid">
      <section className="page-hero">
        <div>
          <p className="eyebrow">Ledger statement</p>
          <h1 className="page-title">{ledger.name}</h1>
          <p className="section-copy">
            {ledger.gst ? `GSTIN: ${ledger.gst}` : null}
            {ledger.gst && ledger.phone_number?.trim() ? ' · ' : null}
            <LedgerPhoneLinks phone={ledger.phone_number} />
            {ledger.email ? ` · ${ledger.email}` : ''}
          </p>
        </div>
        <div className="page-hero__actions">
          {ledgerOptions.length > 1 ? (
            <select
              className="input ledger-switcher"
              aria-label="Quick switch ledger"
              title="Jump to another ledger"
              value={String(ledgerId)}
              onChange={(e) => {
                const nextId = Number(e.target.value);
                if (nextId && nextId !== ledgerId) navigate(`/ledgers/${nextId}`);
              }}
            >
              {ledgerOptions.map((item) => (
                <option key={item.id} value={String(item.id)}>
                  {item.name} ({item.account_type === 'supplier' ? 'Supplier' : 'Customer'})
                </option>
              ))}
            </select>
          ) : null}
          <button
            type="button"
            className="button button--ghost"
            onClick={() => navigate('/ledgers')}
            title="Back to ledgers"
            aria-label="Back to ledgers"
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
          >
            <ArrowLeft size={16} />
            Back
          </button>

          <div className="split-button">
            <button
              type="button"
              className="button button--primary split-button__main"
              onClick={() => setShowPaymentForm(true)}
              title="Record receipt or payment"
              aria-label="Record Receipt / Payment"
            >
              <ReceiptText size={16} />
              Record Receipt / Payment
            </button>
            <div className="action-dropdown" ref={actionsDropdownRef}>
              <button
                type="button"
                className="button button--primary split-button__caret"
                onClick={() => setShowActionsDropdown((v) => !v)}
                aria-label="More ledger actions"
                aria-haspopup="true"
                aria-expanded={showActionsDropdown}
                title="More actions"
              >
                <ChevronDown size={14} />
              </button>
              {showActionsDropdown ? (
                <div className="action-dropdown__menu" role="menu">
                  <button
                    type="button"
                    className="action-dropdown__item"
                    role="menuitem"
                    aria-label="Send Reminder"
                    onClick={() => { setShowActionsDropdown(false); setShowEmailModal(true); }}
                  >
                    <Mail size={16} />
                    Send Reminder
                  </button>
                  <button
                    type="button"
                    className="action-dropdown__item"
                    role="menuitem"
                    aria-label="Create Invoice"
                    onClick={() => { setShowActionsDropdown(false); setShowInvoiceModal(true); }}
                  >
                    <FilePlus size={16} />
                    Create Invoice
                  </button>
                  <button
                    type="button"
                    className="action-dropdown__item"
                    role="menuitem"
                    aria-label="New credit note"
                    onClick={() => { setShowActionsDropdown(false); navigate(`/credit-notes?ledger=${ledgerId}`); }}
                  >
                    <FileText size={16} />
                    New credit note
                  </button>
                  <button
                    type="button"
                    className="action-dropdown__item"
                    role="menuitem"
                    aria-label="Share Statement"
                    onClick={() => { setShowActionsDropdown(false); setShowShareModal(true); }}
                  >
                    <Share2 size={16} />
                    Share Statement
                  </button>
                  <button
                    type="button"
                    className="action-dropdown__item"
                    role="menuitem"
                    aria-label="Public Links"
                    onClick={() => { setShowActionsDropdown(false); setShowPublicLinksDialog(true); }}
                  >
                    <Link2 size={16} />
                    Public Links
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </section>

      <StatusToasts
        error={error}
        success={success}
        onClearError={() => setError('')}
        onClearSuccess={() => setSuccess('')}
      />

      <div className="ledger-compact-header">
        <div className="ledger-compact-header__facts">
          <strong>{ledger.name}</strong>
          {ledger.gst ? <span>GSTIN: {ledger.gst}</span> : null}
          {ledger.address ? <span>{ledger.address}</span> : null}
          {addresses.length > 0 ? <span>{addresses.length} saved {addresses.length === 1 ? 'address' : 'addresses'}</span> : null}
        </div>
        <button
          type="button"
          className="button button--ghost button--small"
          onClick={() => setCompactAccountHeader((v) => !v)}
          aria-expanded={!compactAccountHeader}
          title={compactAccountHeader ? 'Show account info & addresses' : 'Compact header'}
        >
          {compactAccountHeader ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
          {compactAccountHeader ? 'Show Account Details' : 'Hide Account Details'}
        </button>
      </div>

      {!compactAccountHeader ? (
      <section className="content-grid">
        <article className="panel stack">
          <div className="panel__header">
            <div>
              <p className="eyebrow">Ledger details</p>
              <h2 className="nav-panel__title">Account info</h2>
            </div>
            <button
              type="button"
              className="button button--ghost button--icon"
              onClick={() => navigate(`/ledgers/${ledgerId}/edit`)}
              title="Edit ledger"
              aria-label="Edit ledger"
            >
              <Pencil size={16} />
            </button>
          </div>

          <div className="summary-box">
            {ledger.address ? <p><strong>Address:</strong> {ledger.address}</p> : null}
            {ledger.website ? <p><strong>Website:</strong> {ledger.website}</p> : null}
            {(ledger.bank_name || ledger.account_number) ? (
              <p>
                <strong>Bank:</strong> {ledger.bank_name || 'N/A'}
                {ledger.branch_name ? ` (${ledger.branch_name})` : ''} · A/C: {ledger.account_number || 'N/A'}
                {ledger.ifsc_code ? ` · IFSC: ${ledger.ifsc_code}` : ''}
              </p>
            ) : null}
          </div>
        </article>

        <article className="panel stack">
          <div className="panel__header">
            <div>
              <p className="eyebrow">Saved addresses</p>
              <h2 className="nav-panel__title">Shipping / delivery addresses</h2>
            </div>
            {!showAddressForm ? (
              <button
                type="button"
                className="button button--secondary"
                onClick={() => { cancelAddressForm(); setShowAddressForm(true); }}
                title="Add address"
                aria-label="Add address"
              >
                Add address
              </button>
            ) : null}
          </div>

          {showAddressForm ? (
            <form className="stack" onSubmit={handleAddressSubmit}>
              <div className="field-grid">
                <div className="field">
                  <label htmlFor="addr-label">Label</label>
                  <input
                    id="addr-label"
                    className="input"
                    type="text"
                    value={addressFormLabel}
                    onChange={(e) => setAddressFormLabel(e.target.value)}
                    placeholder="e.g. Warehouse, Site A"
                  />
                </div>
                <div className="field" style={{ gridColumn: '1 / -1' }}>
                  <label htmlFor="addr-text">Address</label>
                  <textarea
                    id="addr-text"
                    className="input"
                    rows={3}
                    value={addressFormText}
                    onChange={(e) => setAddressFormText(e.target.value)}
                    placeholder="Full shipping address"
                    required
                  />
                </div>
              </div>
              <div className="button-row">
                <button type="submit" className="button button--primary" disabled={submittingAddress || !addressFormText.trim()}>
                  {submittingAddress ? 'Saving…' : editingAddressId !== null ? 'Update address' : 'Save address'}
                </button>
                <button type="button" className="button button--secondary" onClick={cancelAddressForm}>
                  Cancel
                </button>
              </div>
            </form>
          ) : null}

          {addresses.length === 0 && !showAddressForm ? (
            <p className="muted-text">No saved addresses yet. Add one to use it as a shipping address when invoicing.</p>
          ) : null}

          {addresses.map((addr) => (
            <div key={addr.id} className="summary-box" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
              <div>
                <p style={{ fontWeight: 600, marginBottom: '2px' }}>{addr.label}</p>
                <p className="muted-text" style={{ whiteSpace: 'pre-wrap' }}>{addr.address}</p>
              </div>
              <div className="button-row" style={{ flexShrink: 0 }}>
                <button
                  type="button"
                  className="button button--ghost button--icon"
                  onClick={() => startEditingAddress(addr)}
                  title="Edit address"
                  aria-label="Edit address"
                >
                  <Pencil size={14} />
                </button>
                <button
                  type="button"
                  className="button button--danger button--icon"
                  onClick={() => handleAddressDelete(addr.id)}
                  title="Delete address"
                  aria-label="Delete address"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
        </article>
      </section>
      ) : null}

      <section className="content-grid content-grid--single">
        <article className="panel stack">
          <div className="panel__header">
            <div>
              <p className="eyebrow">Period statement</p>
              <h2 className="nav-panel__title">Period view</h2>
            </div>
            {statement ? (
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="button button--secondary"
                  onClick={() => setShowShareModal(true)}
                  title="Send statement via WhatsApp"
                  aria-label="Send statement via WhatsApp"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                >
                  <MessageCircle size={15} />
                  WhatsApp
                </button>
                <button
                  type="button"
                  className="button button--secondary"
                  onClick={handleExportStatementCsv}
                  title="Export statement as CSV / Excel"
                  aria-label="Export statement as CSV"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                >
                  <Download size={15} />
                  Export CSV
                </button>
                <button
                  type="button"
                  className="button button--secondary"
                  onClick={() => setShowStatementEmailModal(true)}
                  title="Email ledger statement PDF"
                  aria-label="Email ledger statement PDF"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                >
                  <Mail size={15} />
                  Email Ledger
                </button>
                <button
                  type="button"
                  className="button button--secondary"
                  onClick={() => setShowStatementPreview(true)}
                  title="Preview statement PDF"
                  aria-label="Preview statement PDF"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                >
                  <FileText size={15} />
                  Preview / PDF
                </button>
              </div>
            ) : null}
          </div>

          <div className="ledger-preset-pills" role="group" aria-label="Quick date presets">
            {buildLedgerDatePresets(activeFY).map((preset) => {
              const isActive = period.fromDate === preset.fromDate && period.toDate === preset.toDate;
              return (
                <button
                  key={preset.key}
                  type="button"
                  className={`button button--small ${isActive ? 'button--primary' : 'button--ghost'}`}
                  aria-pressed={isActive}
                  onClick={() => setPeriod({ fromDate: preset.fromDate, toDate: preset.toDate })}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <div className="ledger-statement-filters">
            <div className="field">
              <label htmlFor="statement-from">From</label>
              <input
                id="statement-from"
                className="input"
                type="date"
                value={period.fromDate}
                onChange={(e) => setPeriod((c) => ({ ...c, fromDate: e.target.value }))}
              />
            </div>
            <div className="field">
              <label htmlFor="statement-to">To</label>
              <input
                id="statement-to"
                className="input"
                type="date"
                value={period.toDate}
                onChange={(e) => setPeriod((c) => ({ ...c, toDate: e.target.value }))}
              />
            </div>
            <div className="field">
              <label htmlFor="statement-search">Filter transactions</label>
              <input
                id="statement-search"
                className="input"
                type="search"
                placeholder="Search voucher #, particulars, notes..."
                value={entrySearch}
                onChange={(e) => setEntrySearch(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="statement-type">Voucher type</label>
              <select
                id="statement-type"
                className="input"
                value={entryTypeFilter}
                onChange={(e) => setEntryTypeFilter(e.target.value as typeof entryTypeFilter)}
              >
                <option value="all">All types</option>
                <option value="sales">Sales</option>
                <option value="purchase">Purchase</option>
                <option value="receipt">Receipt</option>
                <option value="payment">Payment</option>
                <option value="credit_note">Credit Note</option>
                <option value="debit_note">Debit Note</option>
              </select>
            </div>
          </div>

          <div className="button-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <div className="button-row" style={{ flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`button button--small ${ledgerViewMode === 'table' ? 'button--primary' : 'button--ghost'}`}
                onClick={() => setLedgerViewMode('table')}
              >
                Table View
              </button>
              <button
                type="button"
                className={`button button--small ${ledgerViewMode === 'cards' ? 'button--primary' : 'button--ghost'}`}
                onClick={() => setLedgerViewMode('cards')}
              >
                Cards View
              </button>
              <button
                type="button"
                className={`button button--small ${ledgerViewMode === 'bills' ? 'button--primary' : 'button--ghost'}`}
                onClick={() => setLedgerViewMode('bills')}
              >
                Pending Bills{ledgerAgingInvoices.length > 0 ? ` (${ledgerAgingInvoices.length})` : ''}
              </button>
            </div>
            <div className="button-row" style={{ flexWrap: 'wrap' }}>
              {hiddenEntryKeys.size > 0 ? (
                <button
                  type="button"
                  className="button button--secondary button--small"
                  onClick={() => setHiddenEntryKeys(new Set())}
                  title="Restore all individually hidden entries"
                >
                  Show Hidden ({hiddenEntryKeys.size})
                </button>
              ) : null}
              <button
                type="button"
                className={`button button--small ${hideInvoices ? 'button--primary' : 'button--ghost'}`}
                aria-pressed={hideInvoices}
                onClick={() => setHideInvoices((v) => !v)}
              >
                {hideInvoices ? 'Show Invoices' : 'Hide Invoices'}
              </button>
              <button
                type="button"
                className={`button button--small ${hidePayments ? 'button--primary' : 'button--ghost'}`}
                aria-pressed={hidePayments}
                onClick={() => setHidePayments((v) => !v)}
              >
                {hidePayments ? 'Show Payments' : 'Hide Payments'}
              </button>
              <button
                type="button"
                className={`button button--small ${hideTransactions ? 'button--primary' : 'button--ghost'}`}
                aria-pressed={hideTransactions}
                onClick={() => setHideTransactions((v) => !v)}
              >
                {hideTransactions ? 'Show Transactions' : 'Hide Transactions'}
              </button>
            </div>
          </div>

          {hiddenEntryKeys.size > 0 && statement ? (
            <div className="ledger-hidden-strip" role="region" aria-label="Hidden entries">
              <span className="ledger-hidden-strip__label">Hidden ({hiddenEntryKeys.size}) — click to unhide:</span>
              {statement.entries
                .filter((entry) => hiddenEntryKeys.has(statementEntryKey(entry)))
                .map((entry, idx) => {
                  const key = statementEntryKey(entry);
                  const amount = entry.debit > 0 ? entry.debit : entry.credit;
                  return (
                    <button
                      key={`hidden-${key}-${idx}`}
                      type="button"
                      className="ledger-hidden-chip"
                      onClick={() => {
                        setHiddenEntryKeys((prev) => {
                          const next = new Set(prev);
                          next.delete(key);
                          return next;
                        });
                      }}
                      title={`Unhide ${entry.reference_number || entry.voucher_type}`}
                    >
                      <Eye size={13} aria-hidden="true" />
                      <span>{entry.reference_number || `${entry.voucher_type} #${entry.entry_id}`}</span>
                      <span className="muted-text">({formatCurrency(amount, activeCurrencyCode)})</span>
                    </button>
                  );
                })}
              <button
                type="button"
                className="button button--ghost button--small"
                onClick={() => setHiddenEntryKeys(new Set())}
              >
                Unhide All
              </button>
            </div>
          ) : null}

          {(() => {
            const filteredForSummary = filterStatementEntries(statement?.entries ?? [], statement?.opening_balance ?? 0, {
              entrySearch,
              entryTypeFilter,
              hideInvoices,
              hidePayments,
              hiddenEntryKeys,
            });
            const isFiltered = hiddenEntryKeys.size > 0 || hideInvoices || hidePayments || entryTypeFilter !== 'all' || entrySearch.trim().length > 0;
            const visibleTotals = summarizeVisibleTotals(filteredForSummary);
            return (
          <div className="summary-box">
            <p className="eyebrow">Tally-style summary</p>
            <p className="summary-box__value">
              {statement ? renderBalanceWithSide(statement.closing_balance) : formatCurrency(0, activeCurrencyCode)}
            </p>
            <dl className="muted-text summary-box__breakdown">
              <div className="summary-box__stat">
                <dt>Opening</dt>
                <dd>{statement ? renderBalanceWithSide(statement.opening_balance) : formatCurrency(0, activeCurrencyCode)}</dd>
              </div>
              <div className="summary-box__stat">
                <dt>Period Debit</dt>
                <dd>{formatCurrency(statement ? statement.period_debit : 0, activeCurrencyCode)}</dd>
              </div>
              <div className="summary-box__stat">
                <dt>Period Credit</dt>
                <dd>{formatCurrency(statement ? statement.period_credit : 0, activeCurrencyCode)}</dd>
              </div>
              {isFiltered ? (
                <>
                  <div className="summary-box__stat">
                    <dt>Visible Debit</dt>
                    <dd>{formatCurrency(visibleTotals.debit, activeCurrencyCode)}</dd>
                  </div>
                  <div className="summary-box__stat">
                    <dt>Visible Credit</dt>
                    <dd>{formatCurrency(visibleTotals.credit, activeCurrencyCode)}</dd>
                  </div>
                  <div className="summary-box__stat">
                    <dt>Visible Net</dt>
                    <dd>{renderBalanceWithSide(visibleTotals.net)}</dd>
                  </div>
                </>
              ) : null}
            </dl>
          </div>
            );
          })()}

          {hiddenEntryKeys.size > 0 && statement ? (
            <div className="ledger-hidden-strip" role="region" aria-label="Hidden entries">
              <span className="ledger-hidden-strip__label">Hidden ({hiddenEntryKeys.size}) — click to unhide:</span>
              {statement.entries
                .filter((entry) => hiddenEntryKeys.has(statementEntryKey(entry)))
                .map((entry, idx) => {
                  const key = statementEntryKey(entry);
                  const amount = entry.debit > 0 ? entry.debit : entry.credit;
                  return (
                    <button
                      key={`hidden-${key}-${idx}`}
                      type="button"
                      className="ledger-hidden-chip"
                      onClick={() => {
                        setHiddenEntryKeys((prev) => {
                          const next = new Set(prev);
                          next.delete(key);
                          return next;
                        });
                      }}
                      title={`Unhide ${entry.reference_number || entry.voucher_type}`}
                    >
                      <Eye size={13} aria-hidden="true" />
                      <span>{entry.reference_number || `${entry.voucher_type} #${entry.entry_id}`}</span>
                      <span className="muted-text">({formatCurrency(amount, activeCurrencyCode)})</span>
                    </button>
                  );
                })}
              <button
                type="button"
                className="button button--ghost button--small"
                onClick={() => setHiddenEntryKeys(new Set())}
              >
                Unhide All
              </button>
            </div>
          ) : null}

          {(() => {
            const aging = computeDueAgingBuckets(ledgerAgingInvoices);
            if (aging.totalOutstanding <= 0) return null;
            return (
              <div className="ledger-aging-strip" aria-label="Due aging breakdown">
                <div className="ledger-aging-strip__bucket">
                  <span className="ledger-aging-strip__label">Not Due</span>
                  <span className="ledger-aging-strip__value">{formatCurrency(aging.notDue, activeCurrencyCode)}</span>
                </div>
                <div className="ledger-aging-strip__bucket">
                  <span className="ledger-aging-strip__label">0–30 Days</span>
                  <span className="ledger-aging-strip__value">{formatCurrency(aging.d0_30, activeCurrencyCode)}</span>
                </div>
                <div className="ledger-aging-strip__bucket">
                  <span className="ledger-aging-strip__label">31–60 Days</span>
                  <span className="ledger-aging-strip__value">{formatCurrency(aging.d31_60, activeCurrencyCode)}</span>
                </div>
                <div className="ledger-aging-strip__bucket">
                  <span className="ledger-aging-strip__label">61–90 Days</span>
                  <span className="ledger-aging-strip__value">{formatCurrency(aging.d61_90, activeCurrencyCode)}</span>
                </div>
                <div className="ledger-aging-strip__bucket">
                  <span className="ledger-aging-strip__label">90+ Days</span>
                  <span className="ledger-aging-strip__value">{formatCurrency(aging.d90Plus, activeCurrencyCode)}</span>
                </div>
                <div className="ledger-aging-strip__bucket">
                  <span className="ledger-aging-strip__label">Total Overdue</span>
                  <span className="ledger-aging-strip__value">{formatCurrency(aging.totalOverdue, activeCurrencyCode)}</span>
                </div>
              </div>
            );
          })()}

          {ledgerViewMode === 'bills' ? (
            ledgerAgingInvoices.length === 0 ? (
              <EmptyState message="No unpaid or partially paid bills for this ledger." />
            ) : (
              <div className="stack">
                {selectedBillIds.size > 0 ? (
                  <div className="ledger-selection-bar">
                    <strong>{selectedBillIds.size} {selectedBillIds.size === 1 ? 'bill' : 'bills'} selected</strong>
                    <div className="button-row">
                      <button
                        type="button"
                        className="button button--primary button--small"
                        onClick={() => {
                          const bills = ledgerAgingInvoices.filter((inv) => selectedBillIds.has(inv.id));
                          openPaymentForInvoices(bills);
                        }}
                      >
                        Settle Selected ({selectedBillIds.size})
                      </button>
                      <button
                        type="button"
                        className="button button--ghost button--small"
                        onClick={() => setSelectedBillIds(new Set())}
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                ) : null}
                <div className="table-wrap">
                  <table className="data-table ledger-statement-table">
                    <thead>
                      <tr>
                        <th style={{ width: '36px' }}>
                          <input
                            type="checkbox"
                            aria-label="Select all pending bills"
                            checked={ledgerAgingInvoices.length > 0 && selectedBillIds.size === ledgerAgingInvoices.length}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedBillIds(new Set(ledgerAgingInvoices.map((inv) => inv.id)));
                              } else {
                                setSelectedBillIds(new Set());
                              }
                            }}
                          />
                        </th>
                        <th>Invoice #</th>
                        <th>Date</th>
                        <th>Due Date</th>
                        <th>Status</th>
                        <th className="ledger-statement-table__num">Total</th>
                        <th className="ledger-statement-table__num">Paid</th>
                        <th className="ledger-statement-table__num">Remaining</th>
                        <th className="ledger-statement-table__actions">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ledgerAgingInvoices.map((inv) => {
                        const overdueDays = inv.due_in_days != null ? -inv.due_in_days : 0;
                        const remaining = Number(inv.remaining_amount ?? inv.outstanding_amount ?? 0);
                        return (
                          <tr key={inv.id}>
                            <td>
                              <input
                                type="checkbox"
                                aria-label={`Select ${inv.invoice_number || `Invoice #${inv.id}`}`}
                                checked={selectedBillIds.has(inv.id)}
                                onChange={(e) => {
                                  setSelectedBillIds((prev) => {
                                    const next = new Set(prev);
                                    if (e.target.checked) next.add(inv.id);
                                    else next.delete(inv.id);
                                    return next;
                                  });
                                }}
                              />
                            </td>
                            <td className="ledger-statement-table__nowrap">
                              <button
                                type="button"
                                className="button button--ghost button--small"
                                onClick={() => void handleViewInvoice(inv.id)}
                              >
                                {inv.invoice_number || `#${inv.id}`}
                              </button>
                            </td>
                            <td className="ledger-statement-table__nowrap">{formatDate(inv.invoice_date)}</td>
                            <td className="ledger-statement-table__nowrap">{inv.due_date ? formatDate(inv.due_date) : '—'}</td>
                            <td className="ledger-statement-table__nowrap">
                              {overdueDays > 0 ? (
                                <span className="ledger-overdue-badge ledger-overdue-badge--overdue">
                                  Overdue {overdueDays}d
                                </span>
                              ) : (
                                <span className="ledger-overdue-badge ledger-overdue-badge--due">
                                  {inv.due_in_days === 0 ? 'Due today' : inv.due_in_days != null ? `Due in ${inv.due_in_days}d` : 'Open'}
                                </span>
                              )}
                            </td>
                            <td className="ledger-statement-table__num">{formatCurrency(inv.total_amount, activeCurrencyCode)}</td>
                            <td className="ledger-statement-table__num">{formatCurrency(inv.paid_amount, activeCurrencyCode)}</td>
                            <td className="ledger-statement-table__num"><strong>{formatCurrency(remaining, activeCurrencyCode)}</strong></td>
                            <td className="ledger-statement-table__actions">
                              <button
                                type="button"
                                className="button button--primary button--small"
                                onClick={() => openPaymentForInvoices([inv])}
                              >
                                Settle
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )
          ) : hideTransactions ? (
            <EmptyState message="Transactions hidden. Click 'Show Transactions' to view voucher entries." />
          ) : (() => {
            const filtered = filterStatementEntries(statement?.entries ?? [], statement?.opening_balance ?? 0, {
              entrySearch,
              entryTypeFilter,
              hideInvoices,
              hidePayments,
              hiddenEntryKeys,
            });
            const hasOpeningRow = Boolean(statement && Math.abs(statement.opening_balance) > 0.004);
            const isFiltered = hiddenEntryKeys.size > 0 || hideInvoices || hidePayments || entryTypeFilter !== 'all' || entrySearch.trim().length > 0;
            const visibleTotals = summarizeVisibleTotals(filtered);
            const selectedRows = filtered.filter(({ entry }) => selectedEntryKeys.has(statementEntryKey(entry)));
            const selectedInvoiceRows = selectedRows.filter(({ entry }) => entry.entry_type === 'invoice');

            if (loadingStatement) {
              return <EmptyState message="Loading statement..." />;
            }
            if (statement && statement.entries.length === 0) {
              return <EmptyState message="No voucher entries in the selected period." />;
            }
            if (statement && filtered.length === 0) {
              return <EmptyState message="No transactions match the current filter." />;
            }

            const selectionBar = selectedRows.length > 0 ? (
              <div className="ledger-selection-bar">
                <strong>{selectedRows.length} {selectedRows.length === 1 ? 'row' : 'rows'} selected</strong>
                <div className="button-row" style={{ flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="button button--secondary button--small"
                    onClick={() => {
                      setHiddenEntryKeys((prev) => {
                        const next = new Set(prev);
                        for (const { entry } of selectedRows) next.add(statementEntryKey(entry));
                        return next;
                      });
                      setSelectedEntryKeys(new Set());
                    }}
                  >
                    Hide Selected
                  </button>
                  <button
                    type="button"
                    className="button button--secondary button--small"
                    onClick={() => handleExportSelectedCsv(selectedRows)}
                  >
                    Export Selected CSV
                  </button>
                  {selectedInvoiceRows.length > 0 ? (
                    <button
                      type="button"
                      className="button button--primary button--small"
                      onClick={() => {
                        const invoiceIds = new Set(selectedInvoiceRows.map(({ entry }) => entry.entry_id));
                        const matchedBills = ledgerAgingInvoices.filter((inv) => invoiceIds.has(inv.id));
                        if (matchedBills.length > 0) {
                          openPaymentForInvoices(matchedBills);
                        } else {
                          const totalAmt = Number(selectedInvoiceRows.reduce((s, { entry }) => s + Number(entry.debit || entry.credit || 0), 0).toFixed(2));
                          setPaymentForm({
                            ...createDefaultPaymentForm(ledgerId, defaultPaymentAccountId(companyAccounts)),
                            voucher_type: ledger?.account_type === 'supplier' ? 'payment' : 'receipt',
                            amount: totalAmt,
                          });
                          setShowPaymentForm(true);
                        }
                      }}
                    >
                      Record Bulk Payment ({selectedInvoiceRows.length})
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="button button--ghost button--small"
                    onClick={() => setSelectedEntryKeys(new Set())}
                  >
                    Clear
                  </button>
                </div>
              </div>
            ) : null;

            if (ledgerViewMode === 'table') {
              const allVisibleSelected = filtered.length > 0 && filtered.every(({ entry }) => selectedEntryKeys.has(statementEntryKey(entry)));
              return (
                <div className="stack">
                  {selectionBar}
                <div className="table-wrap">
                  <table className="data-table ledger-statement-table">
                    <thead>
                      <tr>
                        <th style={{ width: '36px' }}>
                          <input
                            type="checkbox"
                            aria-label="Select all visible rows"
                            checked={allVisibleSelected}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedEntryKeys(new Set(filtered.map(({ entry }) => statementEntryKey(entry))));
                              } else {
                                setSelectedEntryKeys(new Set());
                              }
                            }}
                          />
                        </th>
                        <th>Date</th>
                        <th>Voucher #</th>
                        <th>Type</th>
                        <th>Particulars</th>
                        <th className="ledger-statement-table__num">Debit</th>
                        <th className="ledger-statement-table__num">Credit</th>
                        <th className="ledger-statement-table__num">Balance</th>
                        <th className="ledger-statement-table__actions">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {hasOpeningRow && statement ? (
                        <tr className="ledger-statement-table__opening">
                          <td />
                          <td className="ledger-statement-table__nowrap">{formatDate(period.fromDate)}</td>
                          <td className="ledger-statement-table__nowrap">—</td>
                          <td className="table-subtext ledger-statement-table__nowrap">Opening</td>
                          <td>Opening Balance brought forward</td>
                          <td className="ledger-statement-table__num">
                            {statement.opening_balance > 0 ? formatCurrency(statement.opening_balance, activeCurrencyCode) : '—'}
                          </td>
                          <td className="ledger-statement-table__num">
                            {statement.opening_balance < 0 ? formatCurrency(Math.abs(statement.opening_balance), activeCurrencyCode) : '—'}
                          </td>
                          <td className="ledger-statement-table__num">
                            <strong>{renderBalanceWithSide(statement.opening_balance)}</strong>
                          </td>
                          <td className="ledger-statement-table__actions" />
                        </tr>
                      ) : null}
                      {filtered.map(({ entry, runningBalance }, idx) => {
                        const rowKey = statementEntryKey(entry);
                        return (
                        <tr key={`tbl-${entry.entry_type}-${entry.entry_id}-${idx}`}>
                          <td>
                            <input
                              type="checkbox"
                              aria-label={`Select ${entry.reference_number || entry.voucher_type}`}
                              checked={selectedEntryKeys.has(rowKey)}
                              onChange={(e) => {
                                setSelectedEntryKeys((prev) => {
                                  const next = new Set(prev);
                                  if (e.target.checked) next.add(rowKey);
                                  else next.delete(rowKey);
                                  return next;
                                });
                              }}
                            />
                          </td>
                          <td className="ledger-statement-table__nowrap">{formatDate(entry.date)}</td>
                          <td className="ledger-statement-table__nowrap"><strong>{entry.reference_number || `#${entry.entry_id}`}</strong></td>
                          <td className="table-subtext ledger-statement-table__nowrap">{entry.voucher_type}</td>
                          <td>
                            <div>{entry.particulars}</div>
                            {entry.notes ? <div className="table-subtext">{entry.notes}</div> : null}
                          </td>
                          <td className="ledger-statement-table__num">{entry.debit > 0 ? formatCurrency(entry.debit, activeCurrencyCode) : '—'}</td>
                          <td className="ledger-statement-table__num">{entry.credit > 0 ? formatCurrency(entry.credit, activeCurrencyCode) : '—'}</td>
                          <td className="ledger-statement-table__num"><strong>{renderBalanceWithSide(runningBalance)}</strong></td>
                          <td className="ledger-statement-table__actions">
                            <div className="button-row" style={{ justifyContent: 'flex-end' }}>
                            {entry.entry_type === 'tds' ? null : entry.entry_type === 'invoice' ? (
                              <button
                                type="button"
                                className="button button--ghost button--small"
                                onClick={() => void handleViewInvoice(entry.entry_id)}
                                title="View invoice"
                                aria-label="View invoice"
                              >
                                View
                              </button>
                            ) : entry.entry_type === 'credit_note' ? (
                              <button
                                type="button"
                                className="button button--ghost button--small"
                                onClick={() => setPreviewCreditNote({
                                  id: entry.entry_id,
                                  number: entry.reference_number ?? null,
                                  label: noteDocumentLabelForVoucher(entry.voucher_type),
                                })}
                                title={`View ${noteDocumentLabelForVoucher(entry.voucher_type).toLowerCase()}`}
                                aria-label={`View ${noteDocumentLabelForVoucher(entry.voucher_type).toLowerCase()}`}
                              >
                                View
                              </button>
                            ) : entry.voucher_type === 'Opening Balance' ? (
                              <button
                                type="button"
                                className="button button--ghost button--small"
                                onClick={() => navigate(`/ledgers/${ledgerId}/edit`)}
                                title="Edit ledger opening balance"
                                aria-label="Edit ledger opening balance"
                              >
                                Edit
                              </button>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  className="button button--ghost button--small"
                                  onClick={() => { setPreviewReceiptId(entry.entry_id); setPreviewReceiptNumber(null); }}
                                  title="View receipt PDF"
                                  aria-label="View receipt PDF"
                                >
                                  Receipt
                                </button>
                                <button
                                  type="button"
                                  className="button button--ghost button--icon"
                                  onClick={() => void handleLoadEditPayment(entry.entry_id)}
                                  title="Edit payment"
                                  aria-label="Edit payment"
                                >
                                  <Pencil size={14} />
                                </button>
                                <button
                                  type="button"
                                  className="button button--ghost button--icon"
                                  onClick={() => setConfirmDeletePaymentId(entry.entry_id)}
                                  title="Cancel payment"
                                  aria-label="Cancel payment"
                                >
                                  <Trash2 size={14} />
                                </button>
                              </>
                            )}
                              <button
                                type="button"
                                className="button button--ghost button--icon"
                                onClick={() => setHiddenEntryKeys((prev) => new Set(prev).add(statementEntryKey(entry)))}
                                title="Hide this row from ledger view"
                                aria-label="Hide row"
                              >
                                <EyeOff size={14} />
                              </button>
                            </div>
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                    {statement ? (
                      <tfoot>
                        {isFiltered ? (
                          <tr>
                            <td colSpan={5}>Visible Totals ({filtered.length} {filtered.length === 1 ? 'entry' : 'entries'})</td>
                            <td className="ledger-statement-table__num">{formatCurrency(visibleTotals.debit, activeCurrencyCode)}</td>
                            <td className="ledger-statement-table__num">{formatCurrency(visibleTotals.credit, activeCurrencyCode)}</td>
                            <td className="ledger-statement-table__num">{renderBalanceWithSide(visibleTotals.net)}</td>
                            <td />
                          </tr>
                        ) : null}
                        <tr>
                          <td colSpan={5}>Full Period Totals ({statement.entries.length} {statement.entries.length === 1 ? 'entry' : 'entries'})</td>
                          <td className="ledger-statement-table__num">{formatCurrency(statement.period_debit, activeCurrencyCode)}</td>
                          <td className="ledger-statement-table__num">{formatCurrency(statement.period_credit, activeCurrencyCode)}</td>
                          <td className="ledger-statement-table__num">{renderBalanceWithSide(statement.closing_balance)}</td>
                          <td />
                        </tr>
                      </tfoot>
                    ) : null}
                  </table>
                </div>
                </div>
              );
            }

            return (
              <div className="stack">
                {selectionBar}
              <div className="invoice-list">
                {filtered.map(({ entry }, idx) => {
                  const rowKey = statementEntryKey(entry);
                  return (
                  <div key={`${entry.entry_type}-${entry.entry_id}-${idx}`} className="invoice-row">
                    <input
                      type="checkbox"
                      aria-label={`Select ${entry.reference_number || entry.voucher_type}`}
                      checked={selectedEntryKeys.has(rowKey)}
                      onChange={(e) => {
                        setSelectedEntryKeys((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) next.add(rowKey);
                          else next.delete(rowKey);
                          return next;
                        });
                      }}
                    />
                    <div className="invoice-row__meta">
                      <strong>{entry.reference_number || `${entry.voucher_type} #${entry.entry_id}`}</strong>
                      <span className="table-subtext">{formatDate(entry.date)} · {entry.particulars}</span>
                      {entry.entry_type === 'payment' ? (
                        <>
                          <span className="table-subtext">
                            Account: {entry.account_display_name || 'Unallocated'}
                            {entry.account_type ? ` (${entry.account_type})` : ''}
                          </span>
                          {entry.payment_reference ? (
                            <span className="table-subtext">Ref: {entry.payment_reference}</span>
                          ) : null}
                          {entry.notes ? (
                            <span className="voucher-note">
                              <span className="voucher-note__label">Note</span>
                              <span className="voucher-note__text">{entry.notes}</span>
                            </span>
                          ) : null}
                          {entry.invoice_allocations && entry.invoice_allocations.length > 0 ? (
                            <div className="receipt-allocation-strip">
                              <div className="receipt-allocation-strip__header">
                                <span className="receipt-allocation-strip__title">
                                  Allocated invoices ({entry.invoice_allocations.length})
                                </span>
                                <span className="receipt-allocation-strip__total">
                                  {formatCurrency(sumAllocatedAmount(entry.invoice_allocations as PaymentInvoiceAllocation[]), activeCurrencyCode)}
                                </span>
                              </div>
                              <div className="receipt-allocation-strip__chips">
                                {entry.invoice_allocations.map((allocation) => (
                                  <span
                                    key={`${entry.entry_id}-${allocation.invoice_id}`}
                                    className="receipt-allocation-chip"
                                  >
                                    <span className="receipt-allocation-chip__invoice">
                                      {allocation.invoice_number || `#${allocation.invoice_id}`}
                                    </span>
                                    <span
                                      className={`receipt-allocation-chip__status receipt-allocation-chip__status--${
                                        allocation.payment_status === 'paid'
                                          ? 'full'
                                          : allocation.payment_status === 'partial'
                                            ? 'partial'
                                            : 'unpaid'
                                      }`}
                                    >
                                      {allocation.payment_status === 'paid'
                                        ? 'Full'
                                        : allocation.payment_status === 'partial'
                                          ? 'Partial'
                                          : 'Unpaid'}
                                    </span>
                                    <span className="receipt-allocation-chip__amount">
                                      {formatCurrency(allocation.allocated_amount || 0, activeCurrencyCode)}
                                      {(allocation.tds_amount ?? 0) > 0
                                        ? ` + TDS ${formatCurrency(allocation.tds_amount ?? 0, activeCurrencyCode)}`
                                        : ''}
                                    </span>
                                  </span>
                                ))}
                              </div>
                            </div>
                          ) : null}
                        </>
                      ) : null}
                    </div>
                    <span className="invoice-row__price">
                      {entry.debit > 0 ? `Dr ${formatCurrency(entry.debit, activeCurrencyCode)}` : `Cr ${formatCurrency(entry.credit, activeCurrencyCode)}`}
                    </span>
                    <div className="invoice-row__actions">
                    {entry.entry_type === 'tds' ? null : entry.entry_type === 'invoice' ? (
                      <button
                        type="button"
                        className="button button--ghost button--small"
                        onClick={() => void handleViewInvoice(entry.entry_id)}
                        title="View invoice"
                        aria-label="View invoice"
                      >
                        View
                      </button>
                    ) : entry.entry_type === 'credit_note' ? (
                      <button
                        type="button"
                        className="button button--ghost button--small"
                        onClick={() => setPreviewCreditNote({
                          id: entry.entry_id,
                          number: entry.reference_number ?? null,
                          label: noteDocumentLabelForVoucher(entry.voucher_type),
                        })}
                        title={`View ${noteDocumentLabelForVoucher(entry.voucher_type).toLowerCase()}`}
                        aria-label={`View ${noteDocumentLabelForVoucher(entry.voucher_type).toLowerCase()}`}
                      >
                        View
                      </button>
                    ) : entry.voucher_type === 'Opening Balance' ? (
                      <button
                        type="button"
                        className="button button--ghost button--small"
                        onClick={() => navigate(`/ledgers/${ledgerId}/edit`)}
                        title="Edit ledger opening balance"
                        aria-label="Edit ledger opening balance"
                      >
                        Edit Ledger
                      </button>
                    ) : (
                      <div className="invoice-row__actions-group">
                        <button
                          type="button"
                          className="button button--ghost button--small"
                          onClick={() => { setPreviewReceiptId(entry.entry_id); setPreviewReceiptNumber(null); }}
                          title="View receipt PDF"
                          aria-label="View receipt PDF"
                        >
                          Receipt
                        </button>
                        <button
                          type="button"
                          className="button button--ghost button--small"
                          onClick={() => void handleLoadEditPayment(entry.entry_id)}
                          title="Edit payment"
                          aria-label="Edit payment"
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          className="button button--ghost button--small"
                          onClick={() => setConfirmDeletePaymentId(entry.entry_id)}
                          title="Cancel payment"
                          aria-label="Cancel payment"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    )}
                      <button
                        type="button"
                        className="button button--ghost button--small"
                        onClick={() => setHiddenEntryKeys((prev) => new Set(prev).add(statementEntryKey(entry)))}
                        title="Hide this row from ledger view"
                        aria-label="Hide row"
                      >
                        <EyeOff size={14} />
                      </button>
                    </div>
                  </div>
                  );
                })}
              </div>
              </div>
            );
          })()}
        </article>
      </section>

      {showStatementPreview && statement ? (
        <StatementPreview
          ledger={ledger}
          statement={statement}
          company={company}
          currencyCode={activeCurrencyCode}
          filterParams={statementVisibilityParams}
          onClose={() => setShowStatementPreview(false)}
          onError={(msg) => setError(msg)}
        />
      ) : null}

      {showPublicLinksDialog ? (
        <PublicLinksDialog
          ledgerId={ledger.id}
          ledgerName={ledger.name}
          onClose={() => setShowPublicLinksDialog(false)}
        />
      ) : null}

      {showShareModal ? (
        <ShareModal
          resourceType="ledger_statement"
          /* The ledger id, and the period currently on screen: a statement link
             without its dates is a different document. */
          resourceId={ledger.id}
          fromDate={period.fromDate}
          toDate={period.toDate}
          label={`Statement — ${formatDate(period.fromDate)} to ${formatDate(period.toDate)}`}
          messageLead={`Account statement${company?.name ? ` from ${company.name}` : ''} (${formatDate(period.fromDate)} to ${formatDate(period.toDate)})${statement ? ` — closing balance ${formatCurrency(statement.closing_balance, activeCurrencyCode)}` : ''}`}
          phone={ledger.phone_number}
          onClose={() => setShowShareModal(false)}
        />
      ) : null}

      {showPaymentForm ? (
        <div className="modal-overlay" role="dialog" aria-modal="true" onClick={() => setShowPaymentForm(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="panel stack">
              <div className="panel__header">
                <h2 className="nav-panel__title">Record Receipt / Payment</h2>
                <ModalCloseButton onClick={() => setShowPaymentForm(false)} label="Close payment dialog" />
              </div>
              <form onSubmit={(e) => void handleSubmitPayment(e)} className="stack">
                <div className="field">
                  <label htmlFor="pay-type">Type</label>
                  <select
                    id="pay-type"
                    className="input"
                    value={paymentForm.voucher_type}
                    onChange={(e) => setPaymentForm((f) => ({ ...f, voucher_type: e.target.value as 'receipt' | 'payment' }))}
                  >
                    <option value="receipt">Receipt (money received)</option>
                    <option value="payment">Payment (money paid)</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="pay-amount">Amount</label>
                  <input
                    id="pay-amount"
                    className="input"
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={paymentForm.amount || ''}
                    onChange={(e) => setPaymentForm((f) => ({ ...f, amount: parseFloat(e.target.value) || 0 }))}
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="pay-account">Account</label>
                  <select
                    id="pay-account"
                    className="input"
                    value={paymentForm.account_id ?? ''}
                    onChange={(e) => setPaymentForm((f) => ({ ...f, account_id: e.target.value ? Number(e.target.value) : null }))}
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
                  <label htmlFor="pay-date">Date</label>
                  <input
                    id="pay-date"
                    className="input"
                    type="datetime-local"
                    value={paymentForm.date}
                    onChange={(e) => setPaymentForm((f) => ({ ...f, date: e.target.value }))}
                  />
                  <FYDateWarning date={paymentForm.date} outcome="The payment will still be recorded." />
                </div>
                <div className="field">
                  <label htmlFor="pay-mode">Mode</label>
                  <select
                    id="pay-mode"
                    className="input"
                    value={paymentForm.mode}
                    onChange={(e) => setPaymentForm((f) => ({ ...f, mode: e.target.value }))}
                  >
                    <option value="">Select mode</option>
                    <option value="cash">Cash</option>
                    <option value="bank">Bank Transfer</option>
                    <option value="upi">UPI</option>
                    <option value="cheque">Cheque</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="pay-ref">Reference (optional)</label>
                  <input
                    id="pay-ref"
                    className="input"
                    type="text"
                    placeholder="Cheque no, txn ID..."
                    value={paymentForm.reference}
                    onChange={(e) => setPaymentForm((f) => ({ ...f, reference: e.target.value }))}
                  />
                </div>
                <div className="field">
                  <label htmlFor="pay-notes">Notes (optional)</label>
                  <input
                    id="pay-notes"
                    className="input"
                    type="text"
                    value={paymentForm.notes}
                    onChange={(e) => setPaymentForm((f) => ({ ...f, notes: e.target.value }))}
                  />
                </div>
                {renderAllocationSection({
                  allocations: paymentForm.invoice_allocations,
                  amount: paymentForm.amount,
                  outstanding: outstandingInvoices,
                  loading: loadingOutstandingInvoices,
                  voucherType: paymentForm.voucher_type,
                  onChange: (invoice_allocations) => setPaymentForm((current) => ({ ...current, invoice_allocations })),
                  title: 'Allocate against invoices',
                  searchQuery: allocationCreateSearch,
                  onSearchChange: setAllocationCreateSearch,
                  paymentDate: paymentForm.date,
                })}
                <button type="submit" className="button button--primary" disabled={submittingPayment} title="Save payment" aria-label="Save payment">
                  {submittingPayment ? 'Saving...' : 'Save'}
                </button>
              </form>
            </div>
          </div>
        </div>
      ) : null}

      {previewInvoice ? (
        <InvoicePreview
          invoice={previewInvoice}
          onClose={() => setPreviewInvoice(null)}
          onError={(msg) => setError(msg)}
        />
      ) : null}

      {previewCreditNote ? (
        <CreditNotePreview
          creditNoteId={previewCreditNote.id}
          creditNoteNumber={previewCreditNote.number}
          documentLabel={previewCreditNote.label}
          ledgerPhone={ledger.phone_number}
          companyName={company?.name}
          onClose={() => setPreviewCreditNote(null)}
          onError={(msg) => setError(msg)}
        />
      ) : null}

      {previewReceiptId !== null ? (
        <PaymentReceiptPreview
          paymentId={previewReceiptId}
          paymentNumber={previewReceiptNumber}
          ledgerPhone={ledger.phone_number}
          companyName={company?.name}
          onClose={() => { setPreviewReceiptId(null); setPreviewReceiptNumber(null); }}
          onError={(msg) => setError(msg)}
        />
      ) : null}

      {showInvoiceModal ? (
        <CreateInvoiceModal
          preselectedLedgerId={ledgerId}
          onClose={() => setShowInvoiceModal(false)}
          onCreated={(msg, warningMsg, createdInvoice) => {
            setShowInvoiceModal(false);
            setPreviewInvoice(createdInvoice);
            setRefreshKey((k) => k + 1);
            setError('');
            setSuccess(warningMsg ?? msg);
          }}
          onError={(msg) => setError(msg)}
        />
      ) : null}

      {showEmailModal && (
        <SendEmailModal
          type="reminder"
          entityId={ledgerId}
          defaultTo={ledger?.email || ''}
          defaultSubject={`Payment Reminder from ${company?.name || 'Company'}`}
          onClose={() => setShowEmailModal(false)}
          onSuccess={(msg) => {
            setShowEmailModal(false);
            setError('');
            setSuccess(msg);
          }}
          onError={(message) => setError(message)}
        />
      )}

      {showStatementEmailModal && (
        <SendEmailModal
          type="statement"
          entityId={ledgerId}
          fromDate={period.fromDate}
          toDate={period.toDate}
          statementFilters={statementVisibilityParams}
          defaultTo={ledger?.email || ''}
          defaultSubject={`Account Statement (${formatDate(period.fromDate)} to ${formatDate(period.toDate)}) from ${company?.name || 'Company'}`}
          onClose={() => setShowStatementEmailModal(false)}
          onSuccess={(msg) => {
            setShowStatementEmailModal(false);
            setError('');
            setSuccess(msg);
          }}
          onError={(message) => setError(message)}
        />
      )}

      {editingPayment ? (
        <div className="modal-overlay" role="dialog" aria-modal="true" onClick={() => setEditingPayment(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="panel stack">
              <div className="panel__header">
                <h2 className="nav-panel__title">Edit Payment #{editingPayment.id}</h2>
                <ModalCloseButton onClick={() => setEditingPayment(null)} label="Close edit payment" />
              </div>
              <form onSubmit={(e) => void handleUpdatePayment(e)} className="stack">
                <div className="field">
                  <label htmlFor="edit-pay-type">Type</label>
                  <select
                    id="edit-pay-type"
                    className="input"
                    value={editPaymentForm.voucher_type}
                    onChange={(e) => setEditPaymentForm((f) => ({ ...f, voucher_type: e.target.value as 'receipt' | 'payment' }))}
                  >
                    <option value="receipt">Receipt (money received)</option>
                    <option value="payment">Payment (money paid)</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="edit-pay-amount">Amount</label>
                  <input
                    id="edit-pay-amount"
                    className="input"
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={editPaymentForm.amount || ''}
                    onChange={(e) => setEditPaymentForm((f) => ({ ...f, amount: parseFloat(e.target.value) || 0 }))}
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="edit-pay-account">Account</label>
                  <select
                    id="edit-pay-account"
                    className="input"
                    value={editPaymentForm.account_id ?? ''}
                    onChange={(e) => setEditPaymentForm((f) => ({ ...f, account_id: e.target.value ? Number(e.target.value) : null }))}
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
                  <label htmlFor="edit-pay-date">Date</label>
                  <input
                    id="edit-pay-date"
                    className="input"
                    type="datetime-local"
                    value={editPaymentForm.date}
                    onChange={(e) => setEditPaymentForm((f) => ({ ...f, date: e.target.value }))}
                  />
                  <FYDateWarning date={editPaymentForm.date} outcome="The payment will still be saved." />
                </div>
                <div className="field">
                  <label htmlFor="edit-pay-mode">Mode</label>
                  <select
                    id="edit-pay-mode"
                    className="input"
                    value={editPaymentForm.mode}
                    onChange={(e) => setEditPaymentForm((f) => ({ ...f, mode: e.target.value }))}
                  >
                    <option value="">Select mode</option>
                    <option value="cash">Cash</option>
                    <option value="bank">Bank Transfer</option>
                    <option value="upi">UPI</option>
                    <option value="cheque">Cheque</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="edit-pay-ref">Reference (optional)</label>
                  <input
                    id="edit-pay-ref"
                    className="input"
                    type="text"
                    placeholder="Cheque no, txn ID..."
                    value={editPaymentForm.reference}
                    onChange={(e) => setEditPaymentForm((f) => ({ ...f, reference: e.target.value }))}
                  />
                </div>
                <div className="field">
                  <label htmlFor="edit-pay-notes">Notes (optional)</label>
                  <input
                    id="edit-pay-notes"
                    className="input"
                    type="text"
                    value={editPaymentForm.notes}
                    onChange={(e) => setEditPaymentForm((f) => ({ ...f, notes: e.target.value }))}
                  />
                </div>
                {renderAllocationSection({
                  allocations: editPaymentForm.invoice_allocations,
                  amount: editPaymentForm.amount ?? 0,
                  outstanding: editOutstandingInvoices,
                  loading: loadingEditOutstandingInvoices,
                  voucherType: editPaymentForm.voucher_type,
                  onChange: (invoice_allocations) => setEditPaymentForm((current) => ({ ...current, invoice_allocations })),
                  title: 'Edit invoice allocations',
                  searchQuery: allocationEditSearch,
                  onSearchChange: setAllocationEditSearch,
                  paymentDate: editPaymentForm.date,
                })}
                <button type="submit" className="button button--primary" disabled={submittingEditPayment} title="Update payment" aria-label="Update payment">
                  {submittingEditPayment ? 'Saving...' : 'Update'}
                </button>
              </form>
            </div>
          </div>
        </div>
      ) : null}

      {confirmDeletePaymentId !== null ? (
        <ConfirmDialog
          title="Cancel payment?"
          message="This will mark the payment as cancelled and remove it from the ledger balance. This cannot be undone."
          confirmText={deletingPayment ? 'Cancelling...' : 'Cancel Payment'}
          cancelText="Keep"
          danger
          onConfirm={() => void handleConfirmDeletePayment()}
          onCancel={() => setConfirmDeletePaymentId(null)}
        />
      ) : null}
    </div>
  );
}
