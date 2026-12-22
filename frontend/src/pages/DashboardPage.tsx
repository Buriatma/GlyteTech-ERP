import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, CalendarClock, PackageCheck } from 'lucide-react';
import api, { getApiErrorMessage } from '../api/client';
import StatusToasts from '../components/StatusToasts';
import EmptyState from '../components/EmptyState';
import FirstInvoiceTourOffer from '../components/FirstInvoiceTourOffer';
import GetStartedChecklist from '../components/GetStartedChecklist';
import InvoicePreview from '../components/InvoicePreview';
import { MonthlyTrendChart, PaymentStatusDonut, TopProductsBars } from '../components/DashboardCharts';
import type { DashboardMetrics, InventoryRow, Invoice, PaginatedInventoryOut } from '../types/api';
import formatCurrency, { formatCompactCurrency, plural } from '../utils/formatting';
import { formatInvoiceDateLabel } from '../utils/invoiceDueDate.ts';
import { lowStockCard, needsStockAttention } from '../utils/stockAttention';

function normalizeInventoryRows(payload: PaginatedInventoryOut | InventoryRow[] | unknown): InventoryRow[] {
  if (Array.isArray(payload)) {
    return payload;
  }
  if (payload && typeof payload === 'object' && 'items' in payload) {
    const items = (payload as PaginatedInventoryOut).items;
    return Array.isArray(items) ? items : [];
  }
  return [];
}

/** Keep the dashboard usable during rolling deploys where API nodes may return
 * metrics from the previous response shape (before today_sales/top_customers). */
function normalizeDashboardMetrics(value: DashboardMetrics): DashboardMetrics {
  const raw = value as DashboardMetrics & { charts?: Partial<DashboardMetrics['charts']> };
  return {
    currency_code: raw.currency_code || 'INR',
    catalog: {
      total_products: raw.catalog?.total_products ?? 0,
      producible_products: raw.catalog?.producible_products ?? 0,
    },
    inventory: {
      tracked_products: raw.inventory?.tracked_products ?? 0,
      total_units: raw.inventory?.total_units ?? 0,
      low_stock_count: raw.inventory?.low_stock_count ?? 0,
      out_of_stock_count: raw.inventory?.out_of_stock_count ?? 0,
      stock_value: raw.inventory?.stock_value ?? 0,
    },
    sales: {
      sales_invoice_count: raw.sales?.sales_invoice_count ?? 0,
      purchase_invoice_count: raw.sales?.purchase_invoice_count ?? 0,
      total_sales: raw.sales?.total_sales ?? 0,
      total_purchases: raw.sales?.total_purchases ?? 0,
      this_month_sales: raw.sales?.this_month_sales ?? 0,
      today_sales: raw.sales?.today_sales ?? 0,
      average_invoice_value: raw.sales?.average_invoice_value ?? 0,
    },
    receivables: {
      outstanding_amount: raw.receivables?.outstanding_amount ?? 0,
      overdue_amount: raw.receivables?.overdue_amount ?? 0,
      overdue_count: raw.receivables?.overdue_count ?? 0,
      paid_count: raw.receivables?.paid_count ?? 0,
      partial_count: raw.receivables?.partial_count ?? 0,
      unpaid_count: raw.receivables?.unpaid_count ?? 0,
    },
    payments: {
      received_total: raw.payments?.received_total ?? 0,
      paid_total: raw.payments?.paid_total ?? 0,
      this_month_received: raw.payments?.this_month_received ?? 0,
    },
    charts: {
      monthly: Array.isArray(raw.charts?.monthly) ? raw.charts.monthly : [],
      top_products: Array.isArray(raw.charts?.top_products) ? raw.charts.top_products : [],
      top_customers: Array.isArray(raw.charts?.top_customers) ? raw.charts.top_customers : [],
    },
  };
}

/* The API's raw values ("unpaid") read as a field name in a row of prose. */
const PAYMENT_STATUS_LABEL: Record<Invoice['payment_status'], string> = {
  paid: 'Paid',
  partial: 'Part paid',
  unpaid: 'Unpaid',
};

function nextGstDeadline() {
  const now = new Date();
  const day = now.getDate();
  if (day <= 11) {
    return {
      label: 'GSTR-1 Filing',
      daysLeft: 11 - day,
      to: '/gstr1',
      dueText: day === 11 ? 'Due today (11th)' : `Due in ${11 - day}d (11th)`,
    };
  }
  if (day <= 20) {
    return {
      label: 'GSTR-3B Worksheet',
      daysLeft: 20 - day,
      to: '/gstr3b',
      dueText: day === 20 ? 'Due today (20th)' : `Due in ${20 - day}d (20th)`,
    };
  }
  const nextMonth11 = new Date(now.getFullYear(), now.getMonth() + 1, 11);
  const diffDays = Math.ceil((nextMonth11.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
  return {
    label: 'GSTR-1 Filing',
    daysLeft: diffDays,
    to: '/gstr1',
    dueText: `Due in ${diffDays}d (11th)`,
  };
}

type DashboardCacheEntry = {
  ts: number;
  metrics: DashboardMetrics;
  lowStock: InventoryRow[];
  recentInvoices: Invoice[];
};

const _dashboardMemoryCache = new Map<string, DashboardCacheEntry>();

function dashboardCacheKey(): string {
  try {
    return localStorage.getItem('active_company_id') || 'default';
  } catch {
    return 'default';
  }
}

function readDashboardCache(): DashboardCacheEntry | null {
  const key = dashboardCacheKey();
  const mem = _dashboardMemoryCache.get(key);
  if (mem) return mem;
  try {
    const raw = sessionStorage.getItem(`glytetech_dashboard_cache_${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DashboardCacheEntry;
    if (parsed && parsed.metrics) {
      _dashboardMemoryCache.set(key, parsed);
      return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeDashboardCache(entry: DashboardCacheEntry): void {
  const key = dashboardCacheKey();
  _dashboardMemoryCache.set(key, entry);
  try {
    sessionStorage.setItem(`glytetech_dashboard_cache_${key}`, JSON.stringify(entry));
  } catch {
    // ignore storage quota errors
  }
}

export default function DashboardPage() {
  const cached = readDashboardCache();
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(
    cached?.metrics ? normalizeDashboardMetrics(cached.metrics) : null,
  );
  const [lowStock, setLowStock] = useState<InventoryRow[]>(cached?.lowStock ?? []);
  const [recentInvoices, setRecentInvoices] = useState<Invoice[]>(cached?.recentInvoices ?? []);
  // The list already holds whole invoices, so previewing one costs no refetch.
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState('');
  // Kept apart from `error`: dismissing the toast clears the error string,
  // but a failed load must still not look like an empty business.
  const [loadFailed, setLoadFailed] = useState(false);
  const currencyCode = metrics?.currency_code || 'INR';

  useEffect(() => {
    let active = true;

    async function loadDashboard() {
      const currentCached = readDashboardCache();
      try {
        // Stale-while-revalidate: never flash the skeleton when cached data is already on screen.
        if (!currentCached) setLoading(true);
        setError('');
        setLoadFailed(false);
        const [metricsRes, inventoryRes, invoicesRes] = await Promise.all([
          api.get<DashboardMetrics>('/dashboard/metrics'),
          api.get<PaginatedInventoryOut>('/inventory/', {
            params: { maintain_inventory: true, sort_by: 'attention', sort_order: 'asc', page_size: 5 },
          }),
          api.get<{ items: Invoice[] }>('/invoices/', { params: { page_size: 6 } }),
        ]);

        if (!active) {
          return;
        }

        const normLow = normalizeInventoryRows(inventoryRes.data);
        const normMetrics = normalizeDashboardMetrics(metricsRes.data);
        setMetrics(normMetrics);
        setLowStock(normLow);
        setRecentInvoices(invoicesRes.data.items);
        writeDashboardCache({
          ts: Date.now(),
          metrics: normMetrics,
          lowStock: normLow,
          recentInvoices: invoicesRes.data.items,
        });
      } catch (err) {
        if (active && !currentCached) {
          setError(getApiErrorMessage(err, 'Unable to load dashboard data'));
          setLoadFailed(true);
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void loadDashboard();

    return () => {
      active = false;
    };
  }, []);

  const skeleton = (width: string) => (
    <span className="skeleton" style={{ width, height: '38px', display: 'inline-block' }} />
  );

  const money = (value: number) => ({
    value: formatCompactCurrency(value, currencyCode),
    title: formatCurrency(value, currencyCode),
  });

  const statCards: Array<{
    eyebrow: string;
    value: string | null;
    title?: string;
    width: string;
    copy: string;
    tone?: 'danger' | 'warning';
    /* Name of the destination, used for the link's accessible name. */
    toLabel?: string;
    /* Where the figure is actionable. "30 invoices past their due date" is a
       worklist, not a readout, and the only way to act on it used to be to
       find the matching page in the sidebar yourself. Cards without an
       obvious destination stay plain rather than inventing one. */
    to?: string;
  }> = [
    {
      eyebrow: 'Today’s sales',
      ...(metrics ? money(metrics.sales.today_sales) : { value: null }),
      width: '120px',
      copy: 'Sales invoices dated today.',
    },
    {
      eyebrow: 'Net sales',
      ...(metrics ? money(metrics.sales.total_sales) : { value: null }),
      width: '120px',
      copy: `${metrics?.sales.sales_invoice_count ?? 0} active sales ${(metrics?.sales.sales_invoice_count ?? 0) === 1 ? 'invoice' : 'invoices'}.`,
    },
    {
      eyebrow: 'Outstanding',
      to: '/invoice-dues',
      toLabel: 'Invoice Dues',
      ...(metrics ? money(metrics.receivables.outstanding_amount) : { value: null }),
      width: '120px',
      copy: `${plural((metrics?.receivables.unpaid_count ?? 0) + (metrics?.receivables.partial_count ?? 0), 'invoice')} awaiting payment.`,
    },
    {
      eyebrow: 'Overdue',
      to: '/invoice-dues',
      toLabel: 'Invoice Dues',
      ...(metrics ? money(metrics.receivables.overdue_amount) : { value: null }),
      width: '110px',
      copy: `${plural(metrics?.receivables.overdue_count ?? 0, 'invoice')} past their due date.`,
      tone: (metrics?.receivables.overdue_amount ?? 0) > 0 ? 'danger' : undefined,
    },
    {
      eyebrow: 'This month',
      ...(metrics ? money(metrics.sales.this_month_sales) : { value: null }),
      width: '120px',
      copy: `${formatCompactCurrency(metrics?.payments.this_month_received ?? 0, currencyCode)} received this month.`,
    },
    {
      eyebrow: 'Catalog',
      to: '/catalogue',
      toLabel: 'the catalogue',
      value: metrics ? String(metrics.catalog.total_products) : null,
      width: '60px',
      copy: 'Products available for quoting and invoicing.',
    },
    {
      eyebrow: 'Stock value',
      to: '/catalogue',
      toLabel: 'the catalogue',
      ...(metrics ? money(metrics.inventory.stock_value) : { value: null }),
      width: '120px',
      copy: `${plural(metrics?.inventory.total_units ?? 0, 'unit')} across ${metrics?.inventory.tracked_products ?? 0} tracked ${(metrics?.inventory.tracked_products ?? 0) === 1 ? 'product' : 'products'}.`,
    },
    {
      eyebrow: 'Low stock',
      /* Straight to the filtered view rather than the whole list. */
      to: '/catalogue?view=low',
      toLabel: 'products to refill',
      width: '50px',
      ...(metrics
        ? lowStockCard(metrics.inventory.out_of_stock_count, metrics.inventory.low_stock_count)
        : { value: null, copy: 'All products are in stock.' }),
    },
    {
      eyebrow: 'Avg invoice',
      ...(metrics ? money(metrics.sales.average_invoice_value) : { value: null }),
      width: '110px',
      copy: `${formatCompactCurrency(metrics?.payments.received_total ?? 0, currencyCode)} received all-time.`,
    },
    {
      eyebrow: 'Expenses',
      to: '/accounting/expenses',
      toLabel: 'Expenses',
      ...(metrics ? money(metrics.expenses?.total_expenses ?? 0) : { value: null }),
      width: '110px',
      copy: `${formatCompactCurrency(metrics?.expenses?.this_month_expenses ?? 0, currencyCode)} this month · ${metrics?.expenses?.expense_count ?? 0} entries.`,
    },
  ];

  return (
    <div className="page-grid">
      <section className="page-hero">
        <div>
          <p className="eyebrow">📊 Overview</p>
          <h1 className="page-title">Operations dashboard</h1>
          <p className="section-copy">A live snapshot of revenue, receivables, and stock position.</p>
        </div>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          <Link to="/accounting/expenses" className="button button--secondary button--small">
            + Record Expense
          </Link>
          <div className="status-chip">🟢 Backend synced</div>
        </div>
      </section>

      <StatusToasts error={error} onClearError={() => setError('')} onClearSuccess={() => {}} />
      <GetStartedChecklist metrics={metrics} />
      <FirstInvoiceTourOffer metrics={metrics} />

      {!loading && metrics && (() => {
        const gstDue = nextGstDeadline();
        const overdueCount = metrics.receivables.overdue_count ?? 0;
        const unpaidCount = metrics.receivables.unpaid_count ?? 0;
        const attentionInvoices = overdueCount || unpaidCount;
        const lowCount = metrics.inventory.low_stock_count ?? 0;
        const outCount = metrics.inventory.out_of_stock_count ?? 0;
        return (
          <section className="focus-strip" aria-label="Today's Focus">
            <div className="focus-strip__card focus-strip__card--overdue">
              <div className="focus-strip__icon"><AlertCircle size={18} /></div>
              <div className="focus-strip__body">
                <span className="focus-strip__eyebrow">Receivables</span>
                <strong className="focus-strip__title">
                  {overdueCount > 0
                    ? `${plural(overdueCount, 'overdue invoice')}`
                    : attentionInvoices > 0
                      ? `${plural(attentionInvoices, 'unpaid invoice')}`
                      : 'All invoices settled'}
                </strong>
                <span className="focus-strip__meta">
                  {overdueCount > 0
                    ? `${formatCompactCurrency(metrics.receivables.overdue_amount ?? 0, currencyCode)} overdue`
                    : attentionInvoices > 0
                      ? `${formatCompactCurrency(metrics.receivables.outstanding_amount ?? 0, currencyCode)} pending`
                      : 'No overdue reminders needed'}
                </span>
              </div>
              <Link to="/invoice-dues" className="button button--ghost button--small">
                {attentionInvoices > 0 ? 'Send reminder' : 'View dues'}
              </Link>
            </div>

            <div className="focus-strip__card focus-strip__card--stock">
              <div className="focus-strip__icon"><PackageCheck size={18} /></div>
              <div className="focus-strip__body">
                <span className="focus-strip__eyebrow">Inventory</span>
                <strong className="focus-strip__title">
                  {lowCount + outCount > 0 ? `${lowCount + outCount} stock alerts` : 'Stock levels healthy'}
                </strong>
                <span className="focus-strip__meta">
                  {lowCount + outCount > 0 ? `${outCount} out of stock · ${lowCount} low` : 'All tracked items above reorder'}
                </span>
              </div>
              <Link to="/catalogue?view=low" className="button button--ghost button--small">
                {lowCount + outCount > 0 ? 'Restock' : 'Catalogue'}
              </Link>
            </div>

            <div className="focus-strip__card focus-strip__card--gst">
              <div className="focus-strip__icon"><CalendarClock size={18} /></div>
              <div className="focus-strip__body">
                <span className="focus-strip__eyebrow">GST Compliance</span>
                <strong className="focus-strip__title">{gstDue.label}</strong>
                <span className="focus-strip__meta">{gstDue.dueText}</span>
              </div>
              <Link to={gstDue.to} className="button button--ghost button--small">
                Open filing
              </Link>
            </div>
          </section>
        );
      })()}

      <section className="stats-grid stats-grid--dense">
        {statCards.map((card) => {
          const body = (
            <>
              <p className="eyebrow">{card.eyebrow}</p>
              <p
                className={`stat-card__value${card.tone ? ` stat-card__value--${card.tone}` : ''}`}
                title={!loading && metrics ? card.title : undefined}
              >
                {loading || !metrics ? skeleton(card.width) : card.value}
              </p>
              <p className="muted-text">{card.copy}</p>
            </>
          );

          return card.to ? (
            <Link
              key={card.eyebrow}
              to={card.to}
              className="stat-card stat-card--link"
              /* Without this the link's accessible name is the card's whole
                 text — "Catalog 377 Products available for quoting and
                 invoicing" — which is what a screen reader announces on focus.
                 Name it for where it goes; the figure is still read from the
                 card body. */
              aria-label={`${card.eyebrow}: open ${card.toLabel}`}
            >
              {body}
            </Link>
          ) : (
            <article key={card.eyebrow} className="stat-card">{body}</article>
          );
        })}
      </section>

      <section className="content-grid">
        <article className="panel stack">
          <div className="panel__header">
            <div>
              <p className="eyebrow">Trend</p>
              <h2 className="nav-panel__title">Sales, purchases & receipts</h2>
            </div>
            <div className="status-chip">Last 12 months</div>
          </div>
          {loading || !metrics ? (
            <div className="skeleton" role="status" aria-label="Loading chart" style={{ height: '240px', borderRadius: '18px' }} />
          ) : (
            <MonthlyTrendChart data={metrics.charts.monthly} currencyCode={currencyCode} />
          )}
        </article>

        <article className="panel stack">
          <div className="panel__header">
            <div>
              <p className="eyebrow">Receivables</p>
              <h2 className="nav-panel__title">Payment status</h2>
            </div>
          </div>
          {loading || !metrics ? (
            <div className="skeleton" role="status" aria-label="Loading chart" style={{ height: '200px', borderRadius: '18px' }} />
          ) : (
            <PaymentStatusDonut
              paid={metrics.receivables.paid_count}
              partial={metrics.receivables.partial_count}
              unpaid={metrics.receivables.unpaid_count}
            />
          )}
        </article>
      </section>

      <section className="content-grid">
        <article className="panel stack">
          <div className="panel__header">
            <div>
              <p className="eyebrow">Stock watch</p>
              <h2 className="nav-panel__title">Inventory pressure points</h2>
            </div>
            {metrics ? <div className="status-chip">{metrics.inventory.tracked_products} tracked</div> : null}
          </div>

          <div className="table-list">
            {loading ? (
              <>
                <div className="table-row skeleton" role="status" aria-label="Loading" style={{ height: '76px', borderColor: 'transparent' }}></div>
                <div className="table-row skeleton" role="status" aria-label="Loading" style={{ height: '76px', borderColor: 'transparent' }}></div>
                <div className="table-row skeleton" role="status" aria-label="Loading" style={{ height: '76px', borderColor: 'transparent' }}></div>
              </>
            ) : null}
            {!loading && !loadFailed && lowStock.length === 0 ? (
              <EmptyState
                message="No inventory rows yet. Add products to track their stock."
                action={<Link to="/products" className="button button--secondary button--small">Go to Products &amp; Stock</Link>}
              />
            ) : null}
            {!loading
              ? lowStock.map((row) => (
                  <div key={row.product_id} className="table-row">
                    <div className="table-row__meta">
                      <strong>{row.product_name}</strong>
                      <span className="table-subtext">Product ID #{row.product_id}</span>
                    </div>
                    <span className={`pill ${needsStockAttention(row.quantity, row.reorder_level) ? 'pill--low' : 'pill--ok'}`}>{plural(row.quantity, 'unit')}</span>
                    <span className="table-subtext text-right">{needsStockAttention(row.quantity, row.reorder_level) ? 'Needs attention' : 'Stable'}</span>
                  </div>
                ))
              : null}
          </div>
        </article>

        <article className="panel stack">
          <div className="panel__header">
            <div>
              <p className="eyebrow">Best sellers</p>
              <h2 className="nav-panel__title">Top products by revenue</h2>
            </div>
          </div>
          {loading || !metrics ? (
            <div className="skeleton" role="status" aria-label="Loading" style={{ height: '160px', borderRadius: '18px' }} />
          ) : (
            <TopProductsBars data={metrics.charts.top_products} currencyCode={currencyCode} />
          )}
        </article>
      </section>

      <section className="content-grid content-grid--single">
        <article className="panel stack">
          <div className="panel__header">
            <div>
              <p className="eyebrow">Customer relationships</p>
              <h2 className="nav-panel__title">Top customers by revenue</h2>
            </div>
            <Link to="/ledgers" className="button button--secondary button--small">View ledgers</Link>
          </div>
          {!loading && (metrics?.charts.top_customers?.length ?? 0) === 0 ? (
            <EmptyState message="Customer rankings appear after you record sales invoices." />
          ) : null}
          {loading || !metrics ? (
            <div className="skeleton" role="status" aria-label="Loading top customers" style={{ height: '160px', borderRadius: '18px' }} />
          ) : (
            <div className="table-list">
              {(metrics.charts.top_customers ?? []).map((customer) => (
                <div className="table-row" key={`${customer.ledger_id ?? 'walk-in'}-${customer.name}`}>
                  <div className="table-row__meta">
                    <strong>{customer.name}</strong>
                    <span className="table-subtext">{plural(customer.invoice_count, 'invoice')}</span>
                  </div>
                  <span className="text-right">{formatCurrency(customer.revenue, currencyCode)}</span>
                </div>
              ))}
            </div>
          )}
        </article>
      </section>

      <section className="content-grid content-grid--single">
        <article className="panel stack">
          <div className="panel__header">
            <div>
              <p className="eyebrow">Recent invoices</p>
              <h2 className="nav-panel__title">Latest activity</h2>
            </div>
            <Link to="/invoices" className="button button--secondary button--small">View all</Link>
          </div>

          <div className="invoice-list">
            {loading ? (
              <>
                <div className="invoice-row skeleton" role="status" aria-label="Loading" style={{ height: '88px', borderColor: 'transparent' }}></div>
                <div className="invoice-row skeleton" role="status" aria-label="Loading" style={{ height: '88px', borderColor: 'transparent' }}></div>
                <div className="invoice-row skeleton" role="status" aria-label="Loading" style={{ height: '88px', borderColor: 'transparent' }}></div>
              </>
            ) : null}
            {!loading && !loadFailed && recentInvoices.length === 0 ? (
              <EmptyState
                message="No invoices yet. Create your first invoice to get started."
                action={<Link to="/invoices" className="button button--primary button--small">Create Invoice</Link>}
              />
            ) : null}
            {!loading
              ? recentInvoices.map((invoice) => (
                  <button
                    key={invoice.id}
                    type="button"
                    className={`invoice-row invoice-row--${invoice.voucher_type}`}
                    onClick={() => setPreviewInvoice(invoice)}
                    title={`Preview invoice ${invoice.invoice_number || `#${invoice.id}`}`}
                  >
                    <div className="invoice-row__meta">
                      <strong>{invoice.ledger?.name || invoice.ledger_name || 'Unknown ledger'}</strong>
                      <span className="table-subtext">
                        {invoice.invoice_number || `#${invoice.id}`}
                        {' · '}
                        {formatInvoiceDateLabel(invoice.invoice_date)}
                        {' · '}
                        {PAYMENT_STATUS_LABEL[invoice.payment_status]}
                      </span>
                    </div>
                    <span className="invoice-row__price">{formatCurrency(invoice.total_amount, currencyCode)}</span>
                  </button>
                ))
              : null}
          </div>
        </article>
      </section>

      {previewInvoice ? (
        <InvoicePreview
          invoice={previewInvoice}
          onClose={() => setPreviewInvoice(null)}
          onError={(message) => setError(message)}
        />
      ) : null}
    </div>
  );
}
