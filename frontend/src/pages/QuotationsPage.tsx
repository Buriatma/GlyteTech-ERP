import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Ban, Check, Copy, CreditCard, FileText, LayoutGrid, Pencil, Plus, RotateCcw, Table as TableIcon, X } from 'lucide-react';
import { getApiErrorMessage } from '../api/client';
import ConfirmDialog from '../components/ConfirmDialog';
import EmptyState from '../components/EmptyState';
import LoadingState from '../components/LoadingState';
import ModalCloseButton from '../components/ModalCloseButton';
import type { PreviewAction } from '../components/PreviewToolbar';
import QuotationPreview from '../components/QuotationPreview';
import QuotationsTable from '../components/QuotationsTable';
import ReceiptModal from '../components/ReceiptModal';
import SearchInput from '../components/SearchInput';
import StatusToasts from '../components/StatusToasts';
import DatePickerInput from '../components/DatePickerInput';
import LedgerCombobox from '../components/LedgerCombobox';
import { fetchLedgers } from '../features/invoices/api';
import {
  cancelQuotation,
  duplicateQuotation,
  fetchQuotations,
  setQuotationStatus,
  upgradeQuotationToProforma,
} from '../features/quotations/api';
import { useCompanyHasInvoice } from '../features/firstInvoiceTour/useCompanyHasInvoice';
import { QuotationsFirstRunNote } from '../components/ComposerFirstRun';
import { isFirstRun } from '../utils/getStarted';
import { quotationQueryKeys } from '../features/quotations/queryKeys';
import type {
  Quotation,
  QuotationDisplayStatus,
  QuotationDocumentType,
  QuotationSettableStatus,
} from '../types/api';
import formatCurrency, { formatDate } from '../utils/formatting';
import { copiedDiscountSentence } from './invoices/composerTotalsText';
import {
  QUOTATION_DOCUMENT_LABELS,
  QUOTATION_STATUS_FILTERS,
  QUOTATION_STATUS_LABELS,
  allowedQuotationActions,
  showQuotationsEmptyState,
} from '../utils/quotationStatus';

const PAGE_SIZE = 20;

function readStatus(value: string | null): QuotationDisplayStatus | undefined {
  return QUOTATION_STATUS_FILTERS.some((chip) => chip.value === value) ? (value as QuotationDisplayStatus) : undefined;
}

function readDocumentType(value: string | null): QuotationDocumentType | undefined {
  return value === 'quotation' || value === 'proforma' ? value : undefined;
}

type StatusAction = { quotation: Quotation; status: QuotationSettableStatus };

const STATUS_ACTION_TITLES: Record<QuotationSettableStatus, string> = {
  accepted: 'Mark accepted',
  declined: 'Mark declined',
  open: 'Reopen',
};

export default function QuotationsPage({ forcedDocumentType }: { forcedDocumentType?: QuotationDocumentType } = {}) {
  const companyHasInvoice = useCompanyHasInvoice();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const status = readStatus(searchParams.get('status'));
  const documentType = forcedDocumentType ?? readDocumentType(searchParams.get('type'));
  const isProformaOnly = forcedDocumentType === 'proforma';
  const isQuotationOnly = forcedDocumentType === 'quotation';
  const docPluralLabel = isProformaOnly ? 'Proforma Invoices' : isQuotationOnly ? 'Quotations' : 'Quotations';
  const docSingularLabel = isProformaOnly ? 'proforma invoice' : isQuotationOnly ? 'quotation' : 'quotation';
  const search = searchParams.get('search') ?? '';
  const page = Math.max(1, Number(searchParams.get('page')) || 1);

  const [previewing, setPreviewing] = useState<Quotation | null>(null);
  const [statusAction, setStatusAction] = useState<StatusAction | null>(null);
  const [statusNote, setStatusNote] = useState('');
  const [selectedLedgerId, setSelectedLedgerId] = useState<number | null>(null);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [viewType, setViewType] = useState<'card' | 'table'>('card');

  const ledgersQuery = useQuery({
    queryKey: ['ledgers', 'lookup'],
    queryFn: fetchLedgers,
  });
  const [cancelling, setCancelling] = useState<Quotation | null>(null);
  const [advanceProforma, setAdvanceProforma] = useState<Quotation | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const filters = useMemo(
    () => ({ page, pageSize: PAGE_SIZE, search, status, documentType }),
    [page, search, status, documentType],
  );
  const listQuery = useQuery({
    queryKey: quotationQueryKeys.list(filters),
    queryFn: () => fetchQuotations(filters),
    // Cancelling or restoring an invoice, on another page, changes these statuses.
    refetchOnMount: 'always',
  });
  const counts = listQuery.data?.status_counts ?? {};

  function setFilter(key: string, value: string | undefined) {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      if (value) next.set(key, value);
      else next.delete(key);
      if (key !== 'page') next.delete('page');
      return next;
    }, { replace: true });
  }

  function closeStatusDialog() {
    setStatusAction(null);
    setStatusNote('');
  }

  /** After any change: refresh the list, and keep an open preview showing the truth. */
  function applied(updated: Quotation, message: string) {
    setError('');
    setSuccess(message);
    setPreviewing((current) => (current && current.id === updated.id ? updated : current));
    return queryClient.invalidateQueries({ queryKey: quotationQueryKeys.all });
  }

  const statusMutation = useMutation({
    mutationFn: ({ quotation, status: target, note }: StatusAction & { note: string }) =>
      setQuotationStatus(quotation.id, target, note),
    onSuccess: async (updated, { status: target }) => {
      closeStatusDialog();
      await applied(updated, `${updated.quotation_number} is now ${QUOTATION_STATUS_LABELS[target].toLowerCase()}.`);
    },
    onError: (err) => {
      closeStatusDialog();
      setError(getApiErrorMessage(err, 'Unable to change the status'));
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (quotation: Quotation) => cancelQuotation(quotation.id),
    onSuccess: async (updated) => {
      setCancelling(null);
      await applied(updated, `${updated.quotation_number} cancelled. It keeps its number.`);
    },
    onError: (err) => {
      setCancelling(null);
      setError(getApiErrorMessage(err, 'Unable to cancel'));
    },
  });

  const duplicateMutation = useMutation({
    mutationFn: (quotation: Quotation) => duplicateQuotation(quotation.id),
    onSuccess: async (created, original) => {
      setPreviewing(null);
      // The copy takes the discount before GST (#1154): an old flat one above the subtotal came down to it.
      const currency = created.company_currency_code || 'INR';
      const cut = Number(created.discount_value) < Number(original.discount_value)
        ? ` ${copiedDiscountSentence(formatCurrency(Number(original.discount_value), currency), formatCurrency(Number(created.discount_value), currency))}`
        : '';
      await applied(created, `Created ${created.quotation_number}. Review it before sending.${cut}`);
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Unable to duplicate')),
  });

  const upgradeMutation = useMutation({
    mutationFn: (quotation: Quotation) => upgradeQuotationToProforma(quotation.id),
    onSuccess: async (created) => {
      setPreviewing(null);
      await applied(created, `Created Proforma Invoice ${created.quotation_number}.`);
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Unable to upgrade quotation to proforma')),
  });

  function convert(quotation: Quotation) {
    navigate(`/invoices?from_quotation=${quotation.id}`);
  }

  function handleInlineStatusChange(quotation: Quotation, target: QuotationSettableStatus | 'cancelled') {
    if (target === 'cancelled') {
      setCancelling(quotation);
      return;
    }
    statusMutation.mutate({ quotation, status: target, note: '' });
  }

  function menuActionsFor(quotation: Quotation): PreviewAction[] {
    const allowed = allowedQuotationActions(quotation);
    const actions: PreviewAction[] = [];
    const add = (condition: boolean, action: PreviewAction) => {
      if (condition) actions.push(action);
    };
    add(allowed.includes('convert'), {
      label: 'Convert to invoice',
      icon: <FileText size={16} aria-hidden="true" />,
      onClick: () => convert(quotation),
    });
    add(allowed.includes('convert') && quotation.document_type === 'quotation', {
      label: 'Convert to Proforma',
      icon: <FileText size={16} aria-hidden="true" />,
      onClick: () => upgradeMutation.mutate(quotation),
    });
    add(allowed.includes('convert') && quotation.document_type === 'proforma', {
      label: 'Record Advance Receipt',
      icon: <CreditCard size={16} aria-hidden="true" />,
      onClick: () => {
        setPreviewing(null);
        setAdvanceProforma(quotation);
      },
    });
    add(allowed.includes('edit'), {
      label: 'Edit',
      icon: <Pencil size={16} aria-hidden="true" />,
      onClick: () => navigate(`/invoices?edit_quotation=${quotation.id}`),
    });
    add(allowed.includes('accept'), {
      label: STATUS_ACTION_TITLES.accepted,
      icon: <Check size={16} aria-hidden="true" />,
      onClick: () => setStatusAction({ quotation, status: 'accepted' }),
    });
    add(allowed.includes('decline'), {
      label: STATUS_ACTION_TITLES.declined,
      icon: <X size={16} aria-hidden="true" />,
      onClick: () => setStatusAction({ quotation, status: 'declined' }),
    });
    add(allowed.includes('reopen'), {
      label: STATUS_ACTION_TITLES.open,
      icon: <RotateCcw size={16} aria-hidden="true" />,
      onClick: () => setStatusAction({ quotation, status: 'open' }),
    });
    add(allowed.includes('duplicate'), {
      label: 'Duplicate',
      icon: <Copy size={16} aria-hidden="true" />,
      onClick: () => duplicateMutation.mutate(quotation),
    });
    add(allowed.includes('cancel'), {
      label: 'Cancel document',
      icon: <Ban size={16} aria-hidden="true" />,
      onClick: () => setCancelling(quotation),
    });
    return actions;
  }

  const allRows = listQuery.data?.items ?? [];
  const rows = useMemo(() => {
    return allRows.filter((q) => {
      if (selectedLedgerId !== null && q.ledger_id !== selectedLedgerId) return false;
      const d = (q.quotation_date || '').slice(0, 10);
      if (dateFrom && d && d < dateFrom) return false;
      if (dateTo && d && d > dateTo) return false;
      return true;
    });
  }, [allRows, selectedLedgerId, dateFrom, dateTo]);
  const noFilters = !status && !documentType && !search && selectedLedgerId === null && !dateFrom && !dateTo;

  return (
    <div className="page-grid">
      <section className="page-hero">
        <div>
          <p className="eyebrow">Sales</p>
          <h1 className="page-title">{docPluralLabel}</h1>
          <p className="section-copy">
            {isProformaOnly
              ? 'Proforma invoices for customer confirmation or advance billing. Offers only: nothing here affects stock, ledgers, reports or returns until you convert it to an invoice.'
              : isQuotationOnly
                ? 'Sales quotations and estimates. Offers only: nothing here affects stock, ledgers, reports or returns until you convert it to an invoice.'
                : 'Quotations and proforma invoices. Offers only: nothing here affects stock, ledgers, reports or returns until you convert it to an invoice.'}
          </p>
          {isFirstRun(companyHasInvoice) ? <QuotationsFirstRunNote /> : null}
        </div>
        <div className="button-row">
          {!isProformaOnly ? (
            <Link className="button button--primary" to="/quotations/new">
              <Plus size={14} /> New quotation
            </Link>
          ) : null}
          {!isQuotationOnly ? (
            <Link className={`button ${isProformaOnly ? 'button--primary' : 'button--secondary'}`} to="/proforma-invoices/new">
              <Plus size={14} /> New proforma
            </Link>
          ) : null}
        </div>
      </section>

      <StatusToasts
        error={error || (listQuery.error ? getApiErrorMessage(listQuery.error, 'Unable to load quotations') : '')}
        success={success}
        onClearError={() => setError('')}
        onClearSuccess={() => setSuccess('')}
      />

      <section className="content-grid content-grid--single">
        <article className="panel stack">
          <div className="panel__header">
            <div className="button-row" style={{ flexWrap: 'wrap' }} role="group" aria-label="Filter by status">
            <button
              type="button"
              className={`button ${!status ? 'button--secondary' : 'button--ghost'}`}
              aria-pressed={!status}
              onClick={() => setFilter('status', undefined)}
            >
              All
            </button>
            {QUOTATION_STATUS_FILTERS.map((chip) => (
              <button
                key={chip.value}
                type="button"
                className={`button ${status === chip.value ? 'button--secondary' : 'button--ghost'}`}
                aria-pressed={status === chip.value}
                data-testid={`quotation-filter-${chip.value}`}
                onClick={() => setFilter('status', chip.value)}
              >
                {chip.label}{counts[chip.value] ? ` (${counts[chip.value]})` : ''}
              </button>
            ))}
            </div>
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
          </div>

          <div className="field-grid">
            <div className="field">
              <SearchInput
                id="quotation-search"
                label={`Search ${docPluralLabel.toLowerCase()}`}
                wrapperClassName="ledger-search"
                inputClassName="input ledger-search__input"
                iconClassName="ledger-search__icon"
                clearClassName="ledger-search__clear"
                value={search}
                onChange={(value) => setFilter('search', value || undefined)}
                placeholder="Number or party"
              />
            </div>
            {!forcedDocumentType ? (
              <div className="field">
                <label htmlFor="quotation-type" className="sr-only">Document type</label>
                <select
                  id="quotation-type"
                  className="select"
                  value={documentType ?? ''}
                  onChange={(event) => setFilter('type', event.target.value || undefined)}
                >
                  <option value="">Quotations and proformas</option>
                  <option value="quotation">{QUOTATION_DOCUMENT_LABELS.quotation}</option>
                  <option value="proforma">{QUOTATION_DOCUMENT_LABELS.proforma}</option>
                </select>
              </div>
            ) : null}
          </div>

          <div className="invoice-feed-top-filters">
            <div className="invoice-feed-view__field invoice-feed-top-filters__customer">
              <label className="invoice-feed-view__field-label" htmlFor="quotation-filter-customer">Customer / Party</label>
              <LedgerCombobox
                id="quotation-filter-customer"
                ledgers={ledgersQuery.data ?? []}
                value={selectedLedgerId ? String(selectedLedgerId) : ''}
                onChange={(val) => setSelectedLedgerId(val ? Number(val) : null)}
                onClear={() => setSelectedLedgerId(null)}
                placeholder="All customers — type to search..."
                emptyPlaceholder="All customers"
                keepEnabledWhenEmpty
              />
            </div>

            <div className="invoice-feed-top-filters__dates">
              <div className="invoice-feed-view__field">
                <label className="invoice-feed-view__field-label" htmlFor="quotation-from-date">From date</label>
                <DatePickerInput
                  id="quotation-from-date"
                  ariaLabel="From date"
                  value={dateFrom}
                  max={dateTo || undefined}
                  onChange={setDateFrom}
                />
              </div>
              <div className="invoice-feed-view__field">
                <label className="invoice-feed-view__field-label" htmlFor="quotation-to-date">To date</label>
                <DatePickerInput
                  id="quotation-to-date"
                  ariaLabel="To date"
                  value={dateTo}
                  min={dateFrom || undefined}
                  onChange={setDateTo}
                />
              </div>
            </div>

            {(selectedLedgerId !== null || dateFrom || dateTo || status || search) ? (
              <button
                type="button"
                className="button button--ghost button--small"
                onClick={() => {
                  setSelectedLedgerId(null);
                  setDateFrom('');
                  setDateTo('');
                  setSearchParams({}, { replace: true });
                }}
              >
                Reset
              </button>
            ) : null}
          </div>

          {listQuery.isLoading ? <LoadingState message={`Loading ${docPluralLabel.toLowerCase()}…`} /> : null}

          {showQuotationsEmptyState({ isLoading: listQuery.isLoading, isError: listQuery.isError, rowCount: rows.length }) ? (
            <EmptyState
              message={noFilters
                ? `No ${docPluralLabel.toLowerCase()} yet. A ${docSingularLabel} is an offer: it moves no stock and reaches no report until you convert it to an invoice.`
                : 'Nothing matches these filters. Try a different status or search.'}
            />
          ) : null}

          {rows.length > 0 ? (
            viewType === 'card' ? (
              <div className="invoice-feed-view__card-list">
                {rows.map((q) => {
                  const isCancelled = q.display_status === 'cancelled';
                  const allowed = allowedQuotationActions(q);
                  return (
                    <article
                      key={q.id}
                      className={`invoice-compact-card invoice-compact-card--sales ${isCancelled ? 'invoice-compact-card--cancelled' : ''}`}
                    >
                      <div className="invoice-compact-card__grid">
                        <div className="invoice-compact-card__main">
                          <div className="invoice-compact-card__head">
                            <div className="invoice-compact-card__title">
                              <h3 className="invoice-compact-card__ledger">{q.ledger_name || 'Unknown Party'}</h3>
                              <p className="invoice-compact-card__meta invoice-compact-card__number">{q.quotation_number}</p>
                            </div>
                            <div className="invoice-compact-card__badges">
                              {q.status === 'open' || q.status === 'accepted' || q.status === 'declined' ? (
                                <select
                                  className="select"
                                  aria-label={`Status for ${q.quotation_number}`}
                                  value={q.status}
                                  disabled={statusMutation.isPending && statusMutation.variables?.quotation.id === q.id}
                                  onChange={(event) => handleInlineStatusChange(q, event.target.value as QuotationSettableStatus | 'cancelled')}
                                  style={{ minWidth: '115px', padding: '4px 8px', fontSize: '0.82rem' }}
                                >
                                  <option value="open">
                                    {q.display_status === 'expired' ? 'Open (Expired)' : QUOTATION_STATUS_LABELS.open}
                                  </option>
                                  <option value="accepted">{QUOTATION_STATUS_LABELS.accepted}</option>
                                  <option value="declined">{QUOTATION_STATUS_LABELS.declined}</option>
                                  {allowed.includes('cancel') ? (
                                    <option value="cancelled">{QUOTATION_STATUS_LABELS.cancelled}</option>
                                  ) : null}
                                </select>
                              ) : (
                                <span className={`invoice-feed-table__status ${isCancelled ? 'invoice-feed-table__status--cancelled' : 'invoice-feed-table__status--active'}`}>
                                  {QUOTATION_STATUS_LABELS[q.display_status]}
                                </span>
                              )}
                              <span className="invoice-type-badge invoice-type-badge--sales">
                                {QUOTATION_DOCUMENT_LABELS[q.document_type]}
                              </span>
                            </div>
                          </div>
                          <div className="invoice-compact-card__details">
                            <p className="invoice-compact-card__meta">Date: {formatDate(q.quotation_date)}</p>
                            {q.valid_until ? <p className="invoice-compact-card__meta">Valid until: {formatDate(q.valid_until)}</p> : null}
                          </div>
                        </div>
                        <div className="invoice-compact-card__items">
                          <div className="invoice-compact-card__items-count">{q.items?.length ?? 0} {(q.items?.length ?? 0) === 1 ? 'item' : 'items'}</div>
                          <div className="invoice-compact-card__items-list">
                            {(q.items ?? []).slice(0, 3).map((it, idx) => (
                              <div key={idx} className="invoice-compact-card__item">
                                {it.product_name || `Product #${it.product_id}`} x{it.quantity}
                              </div>
                            ))}
                          </div>
                        </div>
                        <div className="invoice-compact-card__side">
                          <div>
                            <div className="invoice-compact-card__meta">Total</div>
                            <div className="invoice-compact-card__amount invoice-compact-card__amount--sales">
                              {formatCurrency(q.total_amount, q.company_currency_code || 'INR')}
                            </div>
                          </div>
                          <div className="invoice-compact-card__actions">
                            {allowed.includes('convert') ? (
                              <button type="button" className="button button--secondary button--small" onClick={() => convert(q)}>
                                Convert to invoice
                              </button>
                            ) : null}
                            <button type="button" className="button button--ghost button--small" onClick={() => setPreviewing(q)}>
                              View
                            </button>
                            {allowed.includes('edit') ? (
                              <button
                                type="button"
                                className="button button--ghost button--icon"
                                title="Edit"
                                aria-label={`Edit ${q.quotation_number}`}
                                onClick={() => navigate(`/invoices?edit_quotation=${q.id}`)}
                              >
                                <Pencil size={16} aria-hidden="true" />
                              </button>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <QuotationsTable
                quotations={rows}
                onOpen={setPreviewing}
                onConvert={convert}
                onUpgradeToProforma={(q) => upgradeMutation.mutate(q)}
                onRecordAdvance={(q) => setAdvanceProforma(q)}
                onStatusChange={handleInlineStatusChange}
                statusChangingId={statusMutation.isPending ? statusMutation.variables?.quotation.id ?? null : null}
                hideTypeColumn={Boolean(forcedDocumentType)}
              />
            )
          ) : null}

          {listQuery.data && listQuery.data.total_pages > 1 ? (
            <div className="button-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="button button--ghost" disabled={page <= 1} onClick={() => setFilter('page', String(page - 1))}>
                Previous
              </button>
              <span className="muted-text">Page {page} of {listQuery.data.total_pages}</span>
              <button type="button" className="button button--ghost" disabled={page >= listQuery.data.total_pages} onClick={() => setFilter('page', String(page + 1))}>
                Next
              </button>
            </div>
          ) : null}
        </article>
      </section>

      {previewing ? (
        <QuotationPreview
          quotation={previewing}
          menuActions={menuActionsFor(previewing)}
          meta={
            <>
              {formatCurrency(previewing.total_amount, previewing.company_currency_code || 'INR')}
              {' · '}
              {QUOTATION_STATUS_LABELS[previewing.display_status]}
              {previewing.valid_until ? ` · Valid until ${formatDate(previewing.valid_until)}` : ''}
            </>
          }
          onClose={() => setPreviewing(null)}
          onError={setError}
        />
      ) : null}

      {advanceProforma && advanceProforma.ledger_id ? (
        <ReceiptModal
          ledgerId={advanceProforma.ledger_id}
          ledgerName={advanceProforma.ledger_name || 'Customer'}
          currencyCode={advanceProforma.company_currency_code || 'INR'}
          voucherType="receipt"
          proformaQuotationId={advanceProforma.id}
          defaultAmount={Math.max(0, advanceProforma.total_amount - (advanceProforma.advance_received ?? 0))}
          defaultNotes={`Advance against Proforma ${advanceProforma.quotation_number}`}
          onClose={() => setAdvanceProforma(null)}
          onSuccess={(message) => {
            setAdvanceProforma(null);
            setSuccess(`${message} It will auto-apply when converted to a Tax Invoice.`);
            void queryClient.invalidateQueries({ queryKey: quotationQueryKeys.all });
          }}
          onError={(message) => setError(message)}
        />
      ) : null}

      {statusAction ? (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="quotation-status-title">
          <div className="modal-panel stack">
            <div className="panel__header">
              <h2 id="quotation-status-title" className="nav-panel__title">
                {STATUS_ACTION_TITLES[statusAction.status]}: {statusAction.quotation.quotation_number}
              </h2>
              <ModalCloseButton onClick={closeStatusDialog} label="Close" />
            </div>
            <div className="field">
              <label htmlFor="quotation-status-note">Note (optional)</label>
              <input
                id="quotation-status-note"
                className="input"
                type="text"
                value={statusNote}
                onChange={(event) => setStatusNote(event.target.value)}
                placeholder={statusAction.status === 'declined' ? 'Why they said no' : 'For example: PO 123 by email'}
              />
            </div>
            <div className="button-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="button button--ghost" onClick={closeStatusDialog}>
                Back
              </button>
              <button
                type="button"
                className="button button--primary"
                disabled={statusMutation.isPending}
                onClick={() => statusMutation.mutate({ ...statusAction, note: statusNote })}
              >
                {STATUS_ACTION_TITLES[statusAction.status]}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {cancelling ? (
        <ConfirmDialog
          title={`Cancel ${cancelling.quotation_number}?`}
          message="It stays on the list as cancelled and keeps its number. This cannot be undone. Duplicate it if you need it again."
          confirmText="Cancel document"
          cancelText="Keep it"
          danger
          confirmDisabled={cancelMutation.isPending}
          onConfirm={() => cancelMutation.mutate(cancelling)}
          onCancel={() => setCancelling(null)}
        />
      ) : null}
    </div>
  );
}
