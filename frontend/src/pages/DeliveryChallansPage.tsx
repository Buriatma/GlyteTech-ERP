import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Ban, FileText, LayoutGrid, Pencil, Plus, Table as TableIcon, Trash2, Truck } from 'lucide-react';
import api, { getApiErrorMessage } from '../api/client';
import ConfirmDialog from '../components/ConfirmDialog';
import DeliveryChallanPreview from '../components/DeliveryChallanPreview';
import DeliveryChallansTable from '../components/DeliveryChallansTable';
import EmptyState from '../components/EmptyState';
import EwayBillModal from '../components/EwayBillModal';
import LoadingState from '../components/LoadingState';
import type { PreviewAction } from '../components/PreviewToolbar';
import SearchInput from '../components/SearchInput';
import StatusToasts from '../components/StatusToasts';
import DatePickerInput from '../components/DatePickerInput';
import LedgerCombobox from '../components/LedgerCombobox';
import { fetchLedgers } from '../features/invoices/api';
import {
  cancelDeliveryChallan,
  fetchDeliveryChallanById,
  fetchDeliveryChallans,
} from '../features/deliveryChallans/api';
import { deliveryChallanQueryKeys } from '../features/deliveryChallans/queryKeys';
import type { DeliveryChallan, DeliveryChallanStatus } from '../types/api';
import {
  CHALLAN_STATUS_FILTERS,
  CHALLAN_STATUS_LABELS,
  allowedChallanActions,
  challanCancelledMessage,
  readChallanListState,
  showChallansEmptyState,
} from '../utils/deliveryChallan';
import { formatDate } from '../utils/formatting';

const PAGE_SIZE = 20;

function readStatus(value: string | null): DeliveryChallanStatus | undefined {
  return CHALLAN_STATUS_FILTERS.some((chip) => chip.value === value) ? (value as DeliveryChallanStatus) : undefined;
}

export default function DeliveryChallansPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const status = readStatus(searchParams.get('status'));
  const search = searchParams.get('search') ?? '';
  const page = Math.max(1, Number(searchParams.get('page')) || 1);

  const [previewing, setPreviewing] = useState<DeliveryChallan | null>(null);
  const [cancelling, setCancelling] = useState<DeliveryChallan | null>(null);
  const [selectedLedgerId, setSelectedLedgerId] = useState<number | null>(null);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [viewType, setViewType] = useState<'card' | 'table'>('card');

  const ledgersQuery = useQuery({
    queryKey: ['ledgers', 'lookup'],
    queryFn: fetchLedgers,
  });
  const [deleting, setDeleting] = useState<DeliveryChallan | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [ewayFor, setEwayFor] = useState<DeliveryChallan | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const filters = useMemo(() => ({ page, pageSize: PAGE_SIZE, search, status }), [page, search, status]);
  const listQuery = useQuery({
    queryKey: deliveryChallanQueryKeys.list(filters),
    queryFn: () => fetchDeliveryChallans(filters),
    // Cancelling or restoring an invoice, on another page, changes these statuses.
    refetchOnMount: 'always',
  });
  const counts = listQuery.data?.status_counts ?? {};

  // The form page hands over a success message and the challan it just saved. Read it
  // once, then clear it so a refresh does not show the toast again.
  const handedOver = useRef(false);
  useEffect(() => {
    if (handedOver.current) return;
    const { success: message, openId } = readChallanListState(location.state);
    if (message === undefined && openId === undefined) return;
    handedOver.current = true;
    if (message) setSuccess(message);
    navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
    if (openId !== undefined) {
      fetchDeliveryChallanById(openId)
        .then(setPreviewing)
        .catch((err) => setError(getApiErrorMessage(err, 'Unable to open the delivery challan')));
    }
  }, [location.state, location.pathname, location.search, navigate]);

  function setFilter(key: string, value: string | undefined) {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      if (value) next.set(key, value);
      else next.delete(key);
      if (key !== 'page') next.delete('page');
      return next;
    }, { replace: true });
  }

  const cancelMutation = useMutation({
    mutationFn: (challan: DeliveryChallan) => cancelDeliveryChallan(challan.id),
    onSuccess: async (updated) => {
      setCancelling(null);
      setError('');
      setSuccess(challanCancelledMessage(updated.challan_number));
      setPreviewing((current) => (current && current.id === updated.id ? updated : current));
      await queryClient.invalidateQueries({ queryKey: deliveryChallanQueryKeys.all });
    },
    onError: (err) => {
      setCancelling(null);
      setError(getApiErrorMessage(err, 'Unable to cancel the delivery challan'));
    },
  });

  function convert(challan: DeliveryChallan) {
    navigate(`/invoices?from_challan=${challan.id}`);
  }

  function menuActionsFor(challan: DeliveryChallan): PreviewAction[] {
    const allowed = allowedChallanActions(challan);
    const actions: PreviewAction[] = [];
    if (allowed.includes('convert')) {
      actions.push({
        label: 'Convert to invoice',
        icon: <FileText size={16} aria-hidden="true" />,
        onClick: () => convert(challan),
      });
    }
    if (allowed.includes('edit')) {
      actions.push({
        label: 'Edit',
        icon: <Pencil size={16} aria-hidden="true" />,
        onClick: () => navigate(`/delivery-challans/${challan.id}/edit`),
      });
    }
    if (allowed.includes('eway')) {
      actions.push({
        label: 'E-Way Bill',
        icon: <Truck size={16} aria-hidden="true" />,
        onClick: () => setEwayFor(challan),
      });
    }
    if (allowed.includes('cancel')) {
      actions.push({
        label: 'Cancel challan',
        icon: <Ban size={16} aria-hidden="true" />,
        onClick: () => setCancelling(challan),
      });
    }
    return actions;
  }

  const allRows = listQuery.data?.items ?? [];
  const rows = useMemo(() => {
    return allRows.filter((dc) => {
      if (selectedLedgerId !== null && dc.ledger_id !== selectedLedgerId) return false;
      const d = (dc.challan_date || '').slice(0, 10);
      if (dateFrom && d && d < dateFrom) return false;
      if (dateTo && d && d > dateTo) return false;
      return true;
    });
  }, [allRows, selectedLedgerId, dateFrom, dateTo]);
  const noFilters = !status && !search && selectedLedgerId === null && !dateFrom && !dateTo;

  return (
    <div className="page-grid">
      <section className="page-hero">
        <div>
          <p className="eyebrow">Sales</p>
          <h1 className="page-title">Delivery Challans</h1>
          <p className="section-copy">
            Goods sent to a customer before the bill. Saving a challan takes the goods out of stock; converting it makes the tax invoice.
          </p>
        </div>
        <div className="button-row">
          <Link className="button button--primary" to="/delivery-challans/new">
            <Plus size={14} /> New delivery challan
          </Link>
        </div>
      </section>

      <StatusToasts
        error={error || (listQuery.error ? getApiErrorMessage(listQuery.error, 'Unable to load delivery challans') : '')}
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
            {CHALLAN_STATUS_FILTERS.map((chip) => (
              <button
                key={chip.value}
                type="button"
                className={`button ${status === chip.value ? 'button--secondary' : 'button--ghost'}`}
                aria-pressed={status === chip.value}
                data-testid={`challan-filter-${chip.value}`}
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
                id="challan-search"
                label="Search delivery challans"
                wrapperClassName="ledger-search"
                inputClassName="input ledger-search__input"
                iconClassName="ledger-search__icon"
                clearClassName="ledger-search__clear"
                value={search}
                onChange={(value) => setFilter('search', value || undefined)}
                placeholder="Number or party"
              />
            </div>
          </div>

          <div className="invoice-feed-top-filters">
            <div className="invoice-feed-view__field invoice-feed-top-filters__customer">
              <label className="invoice-feed-view__field-label" htmlFor="challan-filter-customer">Customer / Party</label>
              <LedgerCombobox
                id="challan-filter-customer"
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
                <label className="invoice-feed-view__field-label" htmlFor="challan-from-date">From date</label>
                <DatePickerInput
                  id="challan-from-date"
                  ariaLabel="From date"
                  value={dateFrom}
                  max={dateTo || undefined}
                  onChange={setDateFrom}
                />
              </div>
              <div className="invoice-feed-view__field">
                <label className="invoice-feed-view__field-label" htmlFor="challan-to-date">To date</label>
                <DatePickerInput
                  id="challan-to-date"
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

          {listQuery.isLoading ? <LoadingState message="Loading delivery challans…" /> : null}

          {showChallansEmptyState({ isLoading: listQuery.isLoading, isError: listQuery.isError, rowCount: rows.length }) ? (
            <EmptyState
              message={noFilters
                ? 'No delivery challans yet. A challan records goods sent to a customer before the bill; it takes them out of stock until you invoice or cancel it.'
                : 'Nothing matches these filters. Try a different status or search.'}
            />
          ) : null}

          {rows.length > 0 ? (
            viewType === 'card' ? (
              <div className="invoice-feed-view__card-list">
                {rows.map((dc) => {
                  const isCancelled = dc.status === 'cancelled';
                  const allowed = allowedChallanActions(dc);
                  return (
                    <article
                      key={dc.id}
                      className={`invoice-compact-card invoice-compact-card--sales ${isCancelled ? 'invoice-compact-card--cancelled' : ''}`}
                    >
                      <div className="invoice-compact-card__grid">
                        <div className="invoice-compact-card__main">
                          <div className="invoice-compact-card__head">
                            <div className="invoice-compact-card__title">
                              <h3 className="invoice-compact-card__ledger">{dc.ledger_name || 'Unknown Party'}</h3>
                              <p className="invoice-compact-card__meta invoice-compact-card__number">{dc.challan_number}</p>
                            </div>
                            <div className="invoice-compact-card__badges">
                              <span className={`invoice-feed-table__status ${isCancelled ? 'invoice-feed-table__status--cancelled' : 'invoice-feed-table__status--active'}`}>
                                {CHALLAN_STATUS_LABELS[dc.status]}
                              </span>
                              <span className="invoice-type-badge invoice-type-badge--sales">
                                {dc.purpose_label || 'Challan'}
                              </span>
                            </div>
                          </div>
                          <div className="invoice-compact-card__details">
                            <p className="invoice-compact-card__meta">Date: {formatDate(dc.challan_date)}</p>
                            {dc.invoice_number ? <p className="invoice-compact-card__meta">Invoice: {dc.invoice_number}</p> : null}
                          </div>
                        </div>
                        <div className="invoice-compact-card__items">
                          <div className="invoice-compact-card__items-count">{dc.items?.length ?? 0} {(dc.items?.length ?? 0) === 1 ? 'item' : 'items'}</div>
                          <div className="invoice-compact-card__items-list">
                            {(dc.items ?? []).slice(0, 3).map((it, idx) => (
                              <div key={idx} className="invoice-compact-card__item">
                                {it.product_name || `Product #${it.product_id}`} x{it.quantity}
                              </div>
                            ))}
                          </div>
                        </div>
                        <div className="invoice-compact-card__side">
                          <div className="invoice-compact-card__actions">
                            {allowed.includes('convert') ? (
                              <button type="button" className="button button--secondary button--small" onClick={() => convert(dc)}>
                                Convert to invoice
                              </button>
                            ) : null}
                            <button type="button" className="button button--ghost button--small" onClick={() => setPreviewing(dc)}>
                              View
                            </button>
                            {allowed.includes('edit') ? (
                              <button
                                type="button"
                                className="button button--ghost button--icon"
                                title="Edit"
                                aria-label={`Edit ${dc.challan_number}`}
                                onClick={() => navigate(`/delivery-challans/${dc.id}/edit`)}
                              >
                                <Pencil size={16} aria-hidden="true" />
                              </button>
                            ) : null}
                            {!dc.invoice_id ? (
                              <button
                                type="button"
                                className="button button--ghost button--icon"
                                title="Delete"
                                aria-label={`Delete ${dc.challan_number}`}
                                onClick={() => setDeleting(dc)}
                              >
                                <Trash2 size={16} aria-hidden="true" />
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
              <DeliveryChallansTable
                challans={rows}
                onOpen={setPreviewing}
                onConvert={convert}
                onEdit={(challan) => navigate(`/delivery-challans/${challan.id}/edit`)}
                onCancel={setCancelling}
                onDelete={setDeleting}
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
        <DeliveryChallanPreview
          challan={previewing}
          menuActions={menuActionsFor(previewing)}
          meta={
            <>
              {formatDate(previewing.challan_date)}
              {' · '}
              {previewing.purpose_label}
              {' · '}
              {CHALLAN_STATUS_LABELS[previewing.status]}
              {previewing.invoice_number ? ` · Invoice ${previewing.invoice_number}` : ''}
            </>
          }
          onClose={() => setPreviewing(null)}
          onError={setError}
        />
      ) : null}

      {ewayFor ? (
        <EwayBillModal
          challan={{ id: ewayFor.id, challan_number: ewayFor.challan_number }}
          onClose={() => setEwayFor(null)}
        />
      ) : null}

      {cancelling ? (
        <ConfirmDialog
          title={`Cancel ${cancelling.challan_number}?`}
          message="Its goods are added back to stock. It stays on the list as cancelled and keeps its number. This cannot be undone."
          confirmText="Cancel challan"
          cancelText="Keep it"
          danger
          confirmDisabled={cancelMutation.isPending}
          onConfirm={() => cancelMutation.mutate(cancelling)}
          onCancel={() => setCancelling(null)}
        />
      ) : null}

      {deleting ? (
        <ConfirmDialog
          title={`Delete ${deleting.challan_number}?`}
          message={`Permanently delete delivery challan ${deleting.challan_number}? Any held stock will be returned first.`}
          confirmText={deletingBusy ? 'Deleting…' : 'Delete challan'}
          cancelText="Keep it"
          danger
          confirmDisabled={deletingBusy}
          onConfirm={async () => {
            try {
              setDeletingBusy(true);
              await api.delete(`/delivery-challans/${deleting.id}`);
              setSuccess(`Deleted ${deleting.challan_number}.`);
              setDeleting(null);
              setPreviewing((cur) => (cur && cur.id === deleting.id ? null : cur));
              await queryClient.invalidateQueries({ queryKey: deliveryChallanQueryKeys.all });
            } catch (err) {
              setError(getApiErrorMessage(err, 'Unable to delete delivery challan'));
              setDeleting(null);
            } finally {
              setDeletingBusy(false);
            }
          }}
          onCancel={() => setDeleting(null)}
        />
      ) : null}
    </div>
  );
}
