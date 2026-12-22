import { useEffect, useMemo, useRef, useState } from 'react';
import { invoiceToastMessage } from '../utils/invoiceToast';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Download, LayoutGrid, SlidersHorizontal, Table as TableIcon, X } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import api, { getApiErrorMessage } from '../api/client';
import type { Invoice, Ledger, Product } from '../types/api';
import { useFY } from '../context/FYContext';
import InvoicesTable from '../components/InvoicesTable';
import InvoicesCompactCard from '../components/InvoicesCompactCard';
import InvoicesTotalBreakdown from '../components/InvoicesTotalBreakdown';
import InvoicePreview from '../components/InvoicePreview';
import ReceiptModal from '../components/ReceiptModal';
import StatusToasts from '../components/StatusToasts';
import DatePickerInput from '../components/DatePickerInput';
import LedgerCombobox from '../components/LedgerCombobox';
import { useInvoiceFeedViewStore } from '../store/useInvoiceFeedViewStore';
import { useInvoiceModalStore } from '../store/useInvoiceModalStore';
import { useInvoiceCancelStore } from '../store/useInvoiceCancelStore';
import { exportInvoicesCsv, fetchCompanyProfile, fetchInvoicePage, fetchLedgers, fetchProducts } from '../features/invoices/api';
import { invoiceQueryKeys } from '../features/invoices/queryKeys';
import { quotationQueryKeys } from '../features/quotations/queryKeys';
import EmptyState from '../components/EmptyState';
import PageSizeSelect, { readStoredPageSize, storePageSize } from '../components/PageSizeSelect';
import { numericParam, textParam } from '../utils/deepLink';
import { invoiceFeedSummaryLine, isInvoiceFeedFiltered } from '../utils/invoiceFeedSummary';

type Breakdown = {
  credit: number;
  debit: number;
  cancelled: number;
  total: number;
};

function calculateBreakdown(rows: Invoice[]): Breakdown {
  return {
    credit: rows
      .filter((inv) => inv.voucher_type === 'purchase' && inv.status === 'active' && inv.ledger)
      .reduce((sum, inv) => sum + inv.total_amount, 0),
    debit: rows
      .filter((inv) => inv.voucher_type === 'sales' && inv.status === 'active' && inv.ledger)
      .reduce((sum, inv) => sum + inv.total_amount, 0),
    cancelled: rows
      .filter((inv) => inv.status === 'cancelled' && inv.ledger)
      .reduce((sum, inv) => sum + inv.total_amount, 0),
    total: rows
      .filter((inv) => inv.status === 'active' || inv.status === 'cancelled')
      .reduce((sum, inv) => sum + inv.total_amount, 0),
  };
}

function toISODate(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

type DatePreset = 'today' | 'this_month' | 'prev_month';

function computePreset(preset: DatePreset): { from: string; to: string } {
  const now = new Date();
  switch (preset) {
    case 'today':
      return { from: toISODate(now), to: toISODate(now) };
    case 'this_month':
      return {
        from: toISODate(new Date(now.getFullYear(), now.getMonth(), 1)),
        to: toISODate(new Date(now.getFullYear(), now.getMonth() + 1, 0)),
      };
    case 'prev_month':
      return {
        from: toISODate(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
        to: toISODate(new Date(now.getFullYear(), now.getMonth(), 0)),
      };
  }
}

export default function InvoicesAdvancedView({ forcedVoucherType }: { forcedVoucherType?: 'sales' | 'purchase' }) {
  const { activeFY, loading: fyLoading } = useFY();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { requestCancel } = useInvoiceCancelStore();
  const [actionError, setActionError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');
  const [exporting, setExporting] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [paymentInvoice, setPaymentInvoice] = useState<Invoice | null>(null);
  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<number[]>([]);

  const restoreMutation = useMutation({
    mutationFn: ({ id }: { id: number; message: string }) => api.post(`/invoices/${id}/restore`),
    onSuccess: (_res, { message }) => {
      setActionSuccess(message);
      void queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.all });
    },
    onError: (err) => setActionError(getApiErrorMessage(err, 'Unable to restore invoice')),
  });

  const moveToQuotationMutation = useMutation({
    mutationFn: ({ invoice, documentType }: { invoice: Invoice; documentType: 'quotation' | 'proforma' }) =>
      api.post<{ quotation_id: number; quotation_number: string; cancelled_invoice_number: string; document_type: string }>(
        `/invoices/${invoice.id}/move-to-quotation`,
        { document_type: documentType },
      ),
    onSuccess: (res) => {
      const label = res.data.document_type === 'proforma' ? 'Proforma' : 'Quotation';
      setActionSuccess(
        `Moved ${res.data.cancelled_invoice_number} to ${label} ${res.data.quotation_number} (and cancelled the invoice).`,
      );
      void queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.all });
      void queryClient.invalidateQueries({ queryKey: quotationQueryKeys.all });
    },
    onError: (err) => setActionError(getApiErrorMessage(err, 'Unable to move invoice')),
  });

  const bulkMoveMutation = useMutation({
    mutationFn: ({ invoiceIds, documentType }: { invoiceIds: number[]; documentType: 'quotation' | 'proforma' }) =>
      api.post<{ count: number; document_type: string }>(
        '/invoices/bulk-move-to-quotation',
        { invoice_ids: invoiceIds, document_type: documentType },
      ),
    onSuccess: (res) => {
      const label = res.data.document_type === 'proforma' ? 'Proforma(s)' : 'Quotation(s)';
      setSelectedInvoiceIds([]);
      setActionSuccess(`Moved ${res.data.count} invoice(s) to ${label} and cancelled the original invoices.`);
      void queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.all });
      void queryClient.invalidateQueries({ queryKey: quotationQueryKeys.all });
    },
    onError: (err) => setActionError(getApiErrorMessage(err, 'Unable to move selected invoices')),
  });

  function handlePaymentRecorded(message: string) {
    setPaymentInvoice(null);
    setActionSuccess(message);
    void queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.all });
  }

  function handleEdit(invoice: Invoice) {
    navigate(`/invoices?edit=${invoice.id}`);
  }

  function handleCreditNote(invoice: Invoice) {
    const base = invoice.voucher_type === 'purchase' ? '/debit-notes' : '/credit-notes';
    navigate(`${base}?invoice=${invoice.id}`);
  }

  const duplicateMutation = useMutation({
    mutationFn: (invoiceId: number) => api.get<Invoice>(`/invoices/${invoiceId}`),
    onSuccess: (data) => {
      setActionSuccess('Invoice data loaded. Opening create page…');
      setTimeout(() => navigate(`/invoices?duplicate=${data.data.id}`), 400);
    },
    onError: (err) => setActionError(getApiErrorMessage(err, 'Unable to load invoice for duplication')),
  });

  function handleDuplicate(invoice: Invoice) {
    duplicateMutation.mutate(invoice.id);
  }

  function handleCancelRequest(invoice: Invoice) {
    requestCancel(invoice.id, invoice.invoice_number, {
      lines: invoice.items,
      products,
      voucherType: invoice.voucher_type,
    });
  }

  function handleRestore(invoice: Invoice) {
    restoreMutation.mutate({
      id: invoice.id,
      message: invoiceToastMessage({
        action: 'restore',
        voucherType: invoice.voucher_type,
        number: invoice.invoice_number,
        lines: invoice.items,
        products,
      }),
    });
  }

  async function handleFinalize(invoice: Invoice) {
    setActionError('');
    setActionSuccess('');
    try {
      const res = await api.post<Invoice>(`/invoices/${invoice.id}/finalize`);
      await queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.all });
      setActionSuccess(`Draft finalized and issued as ${res.data.invoice_number}.`);
      openPreview(res.data);
    } catch (err) {
      setActionError(getApiErrorMessage(err, 'Unable to finalize draft invoice'));
    }
  }

  async function handleMoveToDraft(invoice: Invoice) {
    setActionError('');
    setActionSuccess('');
    try {
      const res = await api.post<Invoice>(`/invoices/${invoice.id}/revert-to-draft`);
      await queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.all });
      setActionSuccess(`Moved invoice to Draft (${res.data.invoice_number}).`);
    } catch (err) {
      setActionError(getApiErrorMessage(err, 'Unable to move invoice to draft'));
    }
  }

  async function handleExportCsv() {
    setExporting(true);
    setActionError('');
    try {
      await exportInvoicesCsv({
        search: invoiceSearch,
        showCancelled,
        financialYearId: shouldUseAllFY ? undefined : activeFY?.id,
        productId: productId ?? undefined,
        includeDescription: searchDescription,
        voucherType,
        dateFrom,
        dateTo,
      });
      setActionSuccess('Invoice CSV downloaded.');
    } catch (err) {
      setActionError(getApiErrorMessage(err, 'Unable to export invoices'));
    } finally {
      setExporting(false);
    }
  }

  function handleApplyPreset(preset: 'today' | 'this_month' | 'prev_month' | 'current_fy') {
    if (preset === 'current_fy') {
      if (activeFY) {
        setDateRange(activeFY.start_date.slice(0, 10), activeFY.end_date.slice(0, 10));
      }
      return;
    }
    const { from, to } = computePreset(preset);
    setDateRange(from, to);
  }

  function handleResetFilters() {
    resetFilters();
    setSelectedLedgerId(null);
    setQuickStatusFilter('all');
    // Both halves, or Reset only half-works: the store holds the search text
    // and the URL holds the copy that survives a refresh, and a deep link left
    // in the address bar would re-apply itself on the next reload. `replace`
    // keeps the cleared feed from becoming a separate Back-button step.
    setSearchParams({}, { replace: true });
  }

  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedLedgerId, setSelectedLedgerId] = useState<number | null>(null);
  const [quickStatusFilter, setQuickStatusFilter] = useState<'all' | 'draft' | 'paid' | 'unpaid'>('all');

  const {
    viewType,
    invoiceSearch,
    searchDescription,
    showCancelled,
    allowAllFY,
    page,
    productId,
    voucherType,
    dateFrom,
    dateTo,
    setViewType,
    setInvoiceSearch,
    setSearchDescription,
    setShowCancelled,
    setAllowAllFY,
    setPage,
    resetPage,
    setProductId,
    setVoucherType,
    setDateFrom,
    setDateTo,
    setDateRange,
    applySearchDeepLink,
    resetFilters,
  } = useInvoiceFeedViewStore();

  // Sync ?product_id and ?type=purchase|sales from URL into store
  const urlType = searchParams.get('type');
  const activeVoucherType = forcedVoucherType ?? voucherType;
  useEffect(() => {
    const urlProductId = searchParams.get('product_id');
    if (urlProductId !== null) {
      const parsed = parseInt(urlProductId, 10);
      if (!isNaN(parsed)) {
        setProductId(parsed);
        setAllowAllFY(true);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (forcedVoucherType) {
      setVoucherType(forcedVoucherType);
      setPage(1);
    } else if (urlType === 'purchase') {
      setVoucherType('purchase');
      setPage(1);
    } else if (!searchParams.get('search')) {
      setVoucherType('sales');
      setPage(1);
    }
  }, [forcedVoucherType, urlType, searchParams, setVoucherType, setPage]);

  // Sync ?search= from URL into store on mount.
  //
  // InvoicesPageView builds /invoices-view?search=<invoice number> behind its
  // "Open invoice" link, so this param is a real in-app navigation, not just a
  // hand-typed URL — and until now nothing read it, which is why following that
  // link showed whatever the feed had been filtered to last instead of the
  // invoice it named. `applySearchDeepLink` deliberately overwrites the store
  // rather than deferring to it, and widens FY/cancelled the way the
  // ?invoice_id= link below does; see the store for why.
  //
  // Ref-guarded rather than relying on the empty dep array alone: the two-way
  // sync below rewrites `searchParams` as the user types, and a mount-only
  // effect that ever re-ran would replace what they were typing with the value
  // they arrived with.
  const searchDeepLinkApplied = useRef(false);
  useEffect(() => {
    if (searchDeepLinkApplied.current) return;
    searchDeepLinkApplied.current = true;
    const urlSearch = textParam(searchParams, 'search');
    if (urlSearch !== null) {
      applySearchDeepLink(urlSearch);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // …and reflect the search box back into the URL, so a feed the user has
  // filtered down is shareable and survives a refresh — the same contract the
  // inbound link already assumed. `replace` because pushing would put one
  // history entry per keystroke between the user and the Back button, and
  // debounced for the same reason (the box itself is undebounced; the query
  // refetches per keystroke already, but rewriting history that fast is worse).
  // Other params are preserved so this cannot clobber ?product_id/?invoice_id.
  const urlSearch = searchParams.get('search') ?? '';
  useEffect(() => {
    // Nothing to do when the URL already agrees — which is the case right after
    // the mount sync above, and after every write this effect makes. Comparing
    // first is what keeps the write→re-render→effect cycle from repeating.
    if (urlSearch === invoiceSearch) return undefined;
    const timer = setTimeout(() => {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        if (invoiceSearch) {
          next.set('search', invoiceSearch);
        } else {
          next.delete('search');
        }
        return next;
      }, { replace: true });
    }, 350);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoiceSearch, urlSearch]);
  const { previewInvoice, openPreview, closePreview } = useInvoiceModalStore();

  // Citation deep link: /invoices-view?invoice_id=123 has to land on that
  // invoice, not merely on the feed. Fetched by id rather than searched for,
  // because the record may be cancelled, or in a financial year this feed is
  // not currently showing — the filters are then widened to match so the row
  // behind the preview is the one the citation named.
  const deepLinkInvoiceId = numericParam(searchParams, 'invoice_id');

  useEffect(() => {
    if (deepLinkInvoiceId === null) return undefined;
    let cancelled = false;

    (async () => {
      try {
        const { data } = await api.get<Invoice>(`/invoices/${deepLinkInvoiceId}`);
        if (cancelled) return;
        setAllowAllFY(true);
        setShowCancelled(true);
        setInvoiceSearch(data.invoice_number ?? '');
        openPreview(data);
      } catch (err) {
        if (!cancelled) {
          setActionError(getApiErrorMessage(err, `Unable to open invoice #${deepLinkInvoiceId}`));
        }
      }
    })();

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deepLinkInvoiceId]);
  const [pageSize, setPageSize] = useState(() => readStoredPageSize('invoices-page-size'));
  const shouldUseAllFY = allowAllFY;
  const isFYReady = shouldUseAllFY || Boolean(activeFY);
  const financialYearId = shouldUseAllFY ? undefined : activeFY?.id;

  const statusParam = quickStatusFilter === 'draft' ? 'draft' : undefined;
  const paymentStatusParam = (quickStatusFilter === 'paid' || quickStatusFilter === 'unpaid') ? quickStatusFilter : undefined;

  const invoicesQuery = useQuery({
    queryKey: invoiceQueryKeys.list(page, pageSize, invoiceSearch, showCancelled, financialYearId, productId ?? undefined, searchDescription, activeVoucherType, dateFrom, dateTo, selectedLedgerId ?? undefined, statusParam, paymentStatusParam),
    queryFn: () => fetchInvoicePage({
      page,
      pageSize,
      search: invoiceSearch,
      showCancelled,
      financialYearId,
      productId: productId ?? undefined,
      includeDescription: searchDescription,
      voucherType: activeVoucherType,
      ledgerId: selectedLedgerId ?? undefined,
      status: statusParam,
      paymentStatus: paymentStatusParam,
      dateFrom,
      dateTo,
    }),
    enabled: isFYReady && !fyLoading,
  });

  const companyQuery = useQuery({
    queryKey: invoiceQueryKeys.company,
    queryFn: fetchCompanyProfile,
  });

  const productsQuery = useQuery<Product[]>({
    queryKey: invoiceQueryKeys.products,
    queryFn: fetchProducts,
  });

  const ledgersQuery = useQuery<Ledger[]>({
    queryKey: ['ledgers', 'lookup'],
    queryFn: fetchLedgers,
  });

  useEffect(() => {
    resetPage();
    setSelectedInvoiceIds([]);
  }, [invoiceSearch, searchDescription, showCancelled, allowAllFY, activeFY?.id, productId, voucherType, dateFrom, dateTo, selectedLedgerId, quickStatusFilter]);

  const invoices = invoicesQuery.data?.items ?? [];
  const totalPages = invoicesQuery.data?.total_pages ?? 1;
  const totalInvoices = invoicesQuery.data?.total ?? 0;
  const company = companyQuery.data ?? null;
  const activeCurrencyCode = company?.currency_code || 'INR';
  const products = productsQuery.data ?? [];

  const loading =
    fyLoading ||
    invoicesQuery.isLoading ||
    companyQuery.isLoading ||
    productsQuery.isLoading;

  const error = useMemo(() => {
    if (invoicesQuery.error) return getApiErrorMessage(invoicesQuery.error, 'Unable to load invoices');
    if (companyQuery.error) return getApiErrorMessage(companyQuery.error, 'Unable to load company profile');
    if (productsQuery.error) return getApiErrorMessage(productsQuery.error, 'Unable to load products');
    return '';
  }, [companyQuery.error, invoicesQuery.error, productsQuery.error]);

  const allPagesBreakdown = useMemo(() => {
    const summary = invoicesQuery.data?.summary;
    if (!summary) {
      return calculateBreakdown(invoices);
    }

    return {
      total: summary.total_listed,
      credit: summary.credit_total,
      debit: summary.debit_total,
      cancelled: summary.cancelled_total,
    };
  }, [invoicesQuery.data?.summary, invoices]);
  const currentPageBreakdown = useMemo(() => calculateBreakdown(invoices), [invoices]);

  if (fyLoading || companyQuery.isLoading || productsQuery.isLoading) {
    return <div className="p-8 text-center">Loading...</div>;
  }

  if (!shouldUseAllFY && !activeFY) {
    return (
      <div className="invoice-feed-view stack">
        <section className="panel">
          <div className="panel__header">
            <div>
              <p className="eyebrow">Invoices</p>
              <h1 className="page-title" style={{ margin: 0 }}>Invoice Feed</h1>
            </div>
          </div>
          <EmptyState 
            message="No active financial year is set for this company." 
            action={
              <div className="button-row" style={{ justifyContent: 'center' }}>
                <button
                  type="button"
                  className="button button--primary"
                  onClick={() => setAllowAllFY(true)}
                >
                  Search all FY
                </button>
                <button
                  type="button"
                  className="button button--ghost"
                  onClick={() => navigate('/settings/company')}
                >
                  Open Company Setup
                </button>
              </div>
            }
          />
        </section>
      </div>
    );
  }

  const defaultVoucherType = forcedVoucherType ?? (urlType === 'purchase' ? 'purchase' : 'sales');
  const activeFilterCount = [
    activeVoucherType !== defaultVoucherType,
    Boolean(dateFrom),
    Boolean(dateTo),
    allowAllFY,
    searchDescription,
    showCancelled,
    selectedLedgerId !== null,
    quickStatusFilter !== 'all',
  ].filter(Boolean).length;
  const isFiltered = isInvoiceFeedFiltered(invoiceSearch, activeFilterCount, productId);
  const isPurchasePage = activeVoucherType === 'purchase';

  return (
    <div className="invoice-feed-view stack">
      <section className="panel invoice-feed-view__header">
        <div className="panel__header">
          <div>
            <p className="eyebrow">{isPurchasePage ? 'Purchases' : 'Sales'}</p>
            <h1 className="page-title" style={{ margin: 0 }}>{isPurchasePage ? 'Purchase Feed' : 'Invoice Feed'}</h1>
          </div>

          {/* View switcher — segmented tabs, kept separate from the action buttons */}
          <div className="invoice-feed-view__view-tabs" role="tablist" aria-label="Invoice view">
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
        </div>

        {/* Toolbar: search + primary actions */}
        <div className="invoice-feed-view__toolbar">
          {/* Nobody pastes an IMEI into a box labelled "party or product", so the
              placeholder names the fields the backend actually matches; the
              full list lives in the hint under the toolbar, out of the flex row
              so it cannot shove the action buttons off the input's baseline. */}
          <input
            type="text"
            placeholder="Search customer, bill no. or item"
            aria-label="Search invoices"
            aria-describedby="invoice-feed-search-hint"
            value={invoiceSearch}
            onChange={(e) => setInvoiceSearch(e.target.value)}
            className="input invoice-feed-view__search"
          />

          <div className="invoice-feed-view__toolbar-actions">
            <button
              type="button"
              className={`button button--small ${filtersOpen || activeFilterCount > 0 ? 'button--primary' : 'button--ghost'}`}
              onClick={() => setFiltersOpen((open) => !open)}
              aria-expanded={filtersOpen}
            >
              <SlidersHorizontal size={16} />
              Filters
              {activeFilterCount > 0 && (
                <span className="invoice-feed-view__filter-badge">{activeFilterCount}</span>
              )}
              <ChevronDown
                size={16}
                className="invoice-feed-view__chevron"
                style={{ transform: filtersOpen ? 'rotate(180deg)' : 'none' }}
              />
            </button>

            <button
              type="button"
              className="button button--primary button--small"
              onClick={handleExportCsv}
              disabled={exporting}
            >
              <Download size={16} />
              {exporting ? 'Preparing…' : 'Export CSV'}
            </button>
            {isFiltered && (
              <button
                type="button"
                className="button button--ghost button--small"
                onClick={handleResetFilters}
              >
                Reset
              </button>
            )}
          </div>
        </div>

        <p className="invoice-feed-view__search-hint" id="invoice-feed-search-hint">
          Matches invoice number, ledger, product and serial/IMEI. Use Filters to
          also search item descriptions.
        </p>

        {/* Top quick-filter strip: Customer, Draft/Paid/Unpaid, and Calendar/Manual Date selector */}
        <div className="invoice-feed-top-filters">
          <div className="invoice-feed-view__field invoice-feed-top-filters__customer">
            <label className="invoice-feed-view__field-label" htmlFor="top-filter-customer">
              {isPurchasePage ? 'Supplier / Party' : 'Customer / Party'}
            </label>
            <LedgerCombobox
              id="top-filter-customer"
              ledgers={ledgersQuery.data ?? []}
              value={selectedLedgerId ? String(selectedLedgerId) : ''}
              onChange={(val) => setSelectedLedgerId(val ? Number(val) : null)}
              onClear={() => setSelectedLedgerId(null)}
              placeholder={isPurchasePage ? 'All suppliers — type to search...' : 'All customers — type to search...'}
              emptyPlaceholder={isPurchasePage ? 'All suppliers' : 'All customers'}
              keepEnabledWhenEmpty
            />
          </div>

          <div className="invoice-feed-view__field">
            <span className="invoice-feed-view__field-label">Status</span>
            <div className="invoice-feed-top-filters__pills" role="group" aria-label="Filter by status">
              {([
                { id: 'all', label: 'All' },
                { id: 'draft', label: 'Draft' },
                { id: 'paid', label: 'Paid' },
                { id: 'unpaid', label: 'Unpaid' },
              ] as const).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`button button--small ${quickStatusFilter === opt.id ? 'button--primary' : 'button--ghost'}`}
                  onClick={() => setQuickStatusFilter(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="invoice-feed-top-filters__dates">
            <div className="invoice-feed-view__field">
              <label className="invoice-feed-view__field-label" htmlFor="top-filter-from-date">From date</label>
              <DatePickerInput
                id="top-filter-from-date"
                ariaLabel="From date"
                value={dateFrom}
                max={dateTo || undefined}
                onChange={setDateFrom}
              />
            </div>
            <div className="invoice-feed-view__field">
              <label className="invoice-feed-view__field-label" htmlFor="top-filter-to-date">To date</label>
              <DatePickerInput
                id="top-filter-to-date"
                ariaLabel="To date"
                value={dateTo}
                min={dateFrom || undefined}
                onChange={setDateTo}
              />
            </div>
          </div>
        </div>

        {filtersOpen && (
        <div className="invoice-feed-view__advanced">
        {/* Filters: voucher type, date range, presets, toggles */}
        <div className="invoice-feed-view__filters">
          {!forcedVoucherType ? (
            <label className="invoice-feed-view__field">
              <span className="invoice-feed-view__field-label">Voucher type</span>
              <select
                className="input"
                value={voucherType}
                onChange={(e) => setVoucherType(e.target.value as typeof voucherType)}
              >
                <option value="all">All</option>
                <option value="sales">Sales</option>
                <option value="purchase">Purchase</option>
              </select>
            </label>
          ) : null}

          <label className="invoice-feed-view__field">
            <span className="invoice-feed-view__field-label">From date</span>
            <input
              type="date"
              className="input"
              value={dateFrom}
              max={dateTo || undefined}
              onChange={(e) => setDateFrom(e.target.value)}
            />
          </label>

          <label className="invoice-feed-view__field">
            <span className="invoice-feed-view__field-label">To date</span>
            <input
              type="date"
              className="input"
              value={dateTo}
              min={dateFrom || undefined}
              onChange={(e) => setDateTo(e.target.value)}
            />
          </label>

          <div className="invoice-feed-view__field">
            <span className="invoice-feed-view__field-label">Quick range</span>
            <div className="button-row">
              <button type="button" className="button button--ghost button--small" onClick={() => handleApplyPreset('today')}>Today</button>
              <button type="button" className="button button--ghost button--small" onClick={() => handleApplyPreset('this_month')}>This month</button>
              <button type="button" className="button button--ghost button--small" onClick={() => handleApplyPreset('prev_month')}>Prev month</button>
              {activeFY && (
                <button type="button" className="button button--ghost button--small" onClick={() => handleApplyPreset('current_fy')}>Current FY</button>
              )}
            </div>
          </div>
        </div>

        {/* Boolean toggles */}
        <div className="invoice-feed-view__toggles">
          <label className="invoice-feed-view__checkbox">
            <input
              type="checkbox"
              checked={allowAllFY}
              onChange={(e) => setAllowAllFY(e.target.checked)}
            />
            <span>Search all FY</span>
          </label>
          <label className="invoice-feed-view__checkbox">
            <input
              type="checkbox"
              checked={searchDescription}
              onChange={(e) => setSearchDescription(e.target.checked)}
            />
            <span>Include item description</span>
          </label>
          <label className="invoice-feed-view__checkbox">
            <input
              type="checkbox"
              checked={showCancelled}
              onChange={(e) => setShowCancelled(e.target.checked)}
            />
            <span>Show cancelled</span>
          </label>
        </div>
        </div>
        )}

        {/* Current FY Info */}
        {!allowAllFY && (
          <div className="invoice-feed-view__fy-label invoice-feed-view__fy-label--wide">
            Showing invoices from: <strong>{activeFY?.label}</strong>
          </div>
        )}

        {/* Phone only: one line in place of the top summary panel and the FY label */}
        <div className="invoice-feed-view__fy-label invoice-feed-view__summary-line">
          {invoiceFeedSummaryLine(allPagesBreakdown, activeCurrencyCode, allowAllFY ? null : activeFY?.label, isFiltered)}
        </div>

        {/* Product filter badge */}
        {productId !== null && (
          <div className="invoice-feed-view__fy-label" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span>
              Filtered by product: <strong>{products.find((p) => p.id === productId)?.name ?? `#${productId}`}</strong>
            </span>
            <button
              type="button"
              className="button button--ghost button--small"
              style={{ padding: '2px 6px', lineHeight: 1 }}
              title="Clear product filter"
              onClick={() => {
                setProductId(null);
                // Only this badge's own param: ?search= belongs to the search
                // box, which this button does not clear.
                setSearchParams((prev) => {
                  const next = new URLSearchParams(prev);
                  next.delete('product_id');
                  return next;
                }, { replace: true });
              }}
            >
              <X size={14} />
            </button>
          </div>
        )}
      </section>

      {/* Error Message */}
      {error && (
        <div className="invoice-feed-view__error">
          {error}
        </div>
      )}

      <InvoicesTotalBreakdown
        className="invoice-feed-breakdown--top"
        breakdown={allPagesBreakdown}
        currencyCode={activeCurrencyCode}
        title="Summary of all pages"
        note="This summary includes all invoice entries matching your current filters across every page."
      />

      {/* Content Area */}
      <section className="panel invoice-feed-view__content">
        {loading ? (
          <EmptyState message="Loading invoices..." />
        ) : invoices.length === 0 ? (
          <EmptyState
            message={
              invoiceSearch
                // The moment the searchable fields matter most: repeat them
                // here, quote the term back so a typo is visible, and offer the
                // way out, since an empty result is as often a stale filter as
                // it is a genuinely absent invoice.
                ? `No invoices match “${invoiceSearch}”. Search covers invoice number, ledger, product and serial/IMEI — check the term, or clear the filters.`
                : 'No invoices registered yet. Create your first invoice to get started.'
            }
            action={
              invoiceSearch
                ? { label: 'Reset filters', onClick: handleResetFilters }
                : { label: 'Create First Invoice', onClick: () => navigate('/invoices') }
            }
          />
        ) : viewType === 'card' ? (
          <div className="invoice-feed-view__card-list">
              {invoices.map((invoice) => (
                <InvoicesCompactCard
                  key={invoice.id}
                  invoice={invoice}
                  currencyCode={activeCurrencyCode}
                  onPreview={openPreview}
                  onEdit={handleEdit}
                  onCancel={handleCancelRequest}
                  onRestore={handleRestore}
                  onCreditNote={handleCreditNote}
                  onDuplicate={handleDuplicate}
                  onRecordPayment={setPaymentInvoice}
                  onFinalize={(inv) => void handleFinalize(inv)}
                />
              ))}
          </div>
        ) : (
          <>
            {activeVoucherType === 'sales' && selectedInvoiceIds.length > 0 ? (
              <div className="summary-box" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', marginBottom: '12px' }}>
                <div>
                  <strong>{selectedInvoiceIds.length} invoice(s) selected</strong>
                </div>
                <div className="button-row">
                  <button
                    type="button"
                    className="button button--ghost button--small"
                    onClick={() => setSelectedInvoiceIds([])}
                    disabled={bulkMoveMutation.isPending}
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    className="button button--secondary button--small"
                    disabled={bulkMoveMutation.isPending}
                    onClick={() => bulkMoveMutation.mutate({ invoiceIds: selectedInvoiceIds, documentType: 'quotation' })}
                  >
                    {bulkMoveMutation.isPending ? 'Moving…' : 'Move to Quotation'}
                  </button>
                  <button
                    type="button"
                    className="button button--secondary button--small"
                    disabled={bulkMoveMutation.isPending}
                    onClick={() => bulkMoveMutation.mutate({ invoiceIds: selectedInvoiceIds, documentType: 'proforma' })}
                  >
                    {bulkMoveMutation.isPending ? 'Moving…' : 'Move to Proforma'}
                  </button>
                </div>
              </div>
            ) : null}
            <InvoicesTable
              invoices={invoices}
              currencyCode={activeCurrencyCode}
              onRowClick={openPreview}
              onEdit={handleEdit}
              onDuplicate={handleDuplicate}
              onRecordPayment={setPaymentInvoice}
              onCreditNote={handleCreditNote}
              onMoveToQuotation={(inv) => moveToQuotationMutation.mutate({ invoice: inv, documentType: 'quotation' })}
              onMoveToProforma={(inv) => moveToQuotationMutation.mutate({ invoice: inv, documentType: 'proforma' })}
              selectedIds={selectedInvoiceIds}
              onToggleSelect={activeVoucherType === 'sales' ? (id) => {
                setSelectedInvoiceIds((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]);
              } : undefined}
              onToggleSelectAll={activeVoucherType === 'sales' ? () => {
                const selectable = invoices.filter((i) => i.status === 'active' && i.voucher_type === 'sales').map((i) => i.id);
                const allSelected = selectable.length > 0 && selectable.every((id) => selectedInvoiceIds.includes(id));
                setSelectedInvoiceIds(allSelected ? [] : selectable);
              } : undefined}
              onCancel={handleCancelRequest}
              onRestore={handleRestore}
              onFinalize={(inv) => void handleFinalize(inv)}
              onMoveToDraft={(inv) => void handleMoveToDraft(inv)}
            />
          </>
        )}
      </section>

      {/* Pagination */}
      {totalInvoices > 0 && (
        <div className="invoice-feed-view__pagination button-row">
          <button
            type="button"
            onClick={() => setPage(Math.max(1, page - 1))}
            disabled={page === 1}
            className="button button--ghost button--small"
          >
            Previous
          </button>
          <span className="invoice-feed-view__page-label">
            Page {page} of {totalPages}
          </span>
          <button
            type="button"
            onClick={() => setPage(Math.min(totalPages, page + 1))}
            disabled={page === totalPages}
            className="button button--ghost button--small"
          >
            Next
          </button>
          <PageSizeSelect
            id="invoices-page-size"
            value={pageSize}
            onChange={(nextPageSize) => {
              storePageSize('invoices-page-size', nextPageSize);
              setPageSize(nextPageSize);
              resetPage();
            }}
          />
        </div>
      )}

      <InvoicesTotalBreakdown
        breakdown={currentPageBreakdown}
        currencyCode={activeCurrencyCode}
        title="Summary of current visible page"
        note="This summary is calculated only from the invoice entries visible on this page."
      />

      {/* Invoice Preview Modal */}
      {previewInvoice && (
        <InvoicePreview
          invoice={previewInvoice}
          onClose={closePreview}
          onError={setActionError}
          onPaymentRecorded={handlePaymentRecorded}
        />
      )}

      {paymentInvoice && paymentInvoice.ledger_id ? (
        <ReceiptModal
          ledgerId={paymentInvoice.ledger_id}
          ledgerName={paymentInvoice.ledger?.name || paymentInvoice.ledger_name || (paymentInvoice.voucher_type === 'purchase' ? 'supplier' : 'customer')}
          currencyCode={paymentInvoice.company_currency_code || 'INR'}
          voucherType={paymentInvoice.voucher_type === 'purchase' ? 'payment' : 'receipt'}
          invoiceId={paymentInvoice.id}
          onClose={() => setPaymentInvoice(null)}
          onSuccess={handlePaymentRecorded}
          onError={setActionError}
        />
      ) : null}

      <StatusToasts
        success={actionSuccess}
        error={actionError}
        onClearSuccess={() => setActionSuccess('')}
        onClearError={() => setActionError('')}
      />
    </div>
  );
}
