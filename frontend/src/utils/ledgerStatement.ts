import type { LedgerStatementEntry, OutstandingInvoice } from '../types/api';
import { toIsoDate, type DateRange } from './dateRanges';

export type LedgerDatePreset = {
  key: 'this_month' | 'last_month' | 'this_quarter' | 'this_fy' | 'last_fy';
  label: string;
} & DateRange;

function shiftIsoYear(isoDate: string, deltaYears: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  return toIsoDate(new Date(y + deltaYears, m - 1, d));
}

function defaultIndianFyRange(today: Date): DateRange {
  const fyStartYear = today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1;
  return {
    fromDate: toIsoDate(new Date(fyStartYear, 3, 1)),
    toDate: toIsoDate(new Date(fyStartYear + 1, 2, 31)),
  };
}

/** Build Tally-style quick date range presets for a party ledger statement. */
export function buildLedgerDatePresets(
  fy?: { start_date: string; end_date: string } | null,
  today: Date = new Date(),
): LedgerDatePreset[] {
  const isoToday = toIsoDate(today);
  const year = today.getFullYear();
  const month = today.getMonth();
  const quarterStartMonth = Math.floor(month / 3) * 3;

  const thisFy: DateRange = fy?.start_date && fy?.end_date
    ? { fromDate: fy.start_date, toDate: fy.end_date }
    : defaultIndianFyRange(today);

  const lastFy: DateRange = {
    fromDate: shiftIsoYear(thisFy.fromDate, -1),
    toDate: shiftIsoYear(thisFy.toDate, -1),
  };

  return [
    {
      key: 'this_month',
      label: 'This Month',
      fromDate: toIsoDate(new Date(year, month, 1)),
      toDate: isoToday,
    },
    {
      key: 'last_month',
      label: 'Last Month',
      fromDate: toIsoDate(new Date(year, month - 1, 1)),
      toDate: toIsoDate(new Date(year, month, 0)),
    },
    {
      key: 'this_quarter',
      label: 'This Quarter',
      fromDate: toIsoDate(new Date(year, quarterStartMonth, 1)),
      toDate: isoToday,
    },
    {
      key: 'this_fy',
      label: 'This FY',
      fromDate: thisFy.fromDate,
      toDate: thisFy.toDate,
    },
    {
      key: 'last_fy',
      label: 'Last FY',
      fromDate: lastFy.fromDate,
      toDate: lastFy.toDate,
    },
  ];
}

export type BalanceSideLabel = 'Dr' | 'Cr' | '';

/** Return Dr for positive, Cr for negative, or empty string for zero. */
export function formatBalanceSide(amount: number): BalanceSideLabel {
  if (amount > 0.004) return 'Dr';
  if (amount < -0.004) return 'Cr';
  return '';
}

export type DueAgingSummary = {
  notDue: number;
  d0_30: number;
  d31_60: number;
  d61_90: number;
  d90Plus: number;
  totalOverdue: number;
  totalOutstanding: number;
};

/** Group outstanding invoices into standard aging buckets based on due_in_days. */
export function computeDueAgingBuckets(invoices: OutstandingInvoice[]): DueAgingSummary {
  const summary: DueAgingSummary = {
    notDue: 0,
    d0_30: 0,
    d31_60: 0,
    d61_90: 0,
    d90Plus: 0,
    totalOverdue: 0,
    totalOutstanding: 0,
  };

  for (const inv of invoices) {
    const remaining = Number(inv.remaining_amount ?? inv.outstanding_amount ?? 0);
    if (remaining <= 0) continue;
    summary.totalOutstanding += remaining;

    const overdueDays = inv.due_in_days != null ? -inv.due_in_days : 0;
    if (overdueDays <= 0) {
      summary.notDue += remaining;
    } else {
      summary.totalOverdue += remaining;
      if (overdueDays <= 30) {
        summary.d0_30 += remaining;
      } else if (overdueDays <= 60) {
        summary.d31_60 += remaining;
      } else if (overdueDays <= 90) {
        summary.d61_90 += remaining;
      } else {
        summary.d90Plus += remaining;
      }
    }
  }

  return summary;
}

export type StatementFilterOptions = {
  entrySearch: string;
  entryTypeFilter: 'all' | 'sales' | 'purchase' | 'payment' | 'receipt' | 'credit_note' | 'debit_note';
  hideInvoices: boolean;
  hidePayments: boolean;
  hiddenEntryKeys?: ReadonlySet<string>;
};

export function statementEntryKey(entry: Pick<LedgerStatementEntry, 'entry_type' | 'entry_id'>): string {
  return `${entry.entry_type}:${entry.entry_id}`;
}

export type StatementEntryWithBalance = {
  entry: LedgerStatementEntry;
  runningBalance: number;
};

/**
 * Compute running balances across all entries first, then apply Tally-style
 * visibility toggles (Hide Invoices / Hide Payments) and search/type filters.
 */
export function filterStatementEntries(
  entries: LedgerStatementEntry[],
  openingBalance: number,
  options: StatementFilterOptions,
): StatementEntryWithBalance[] {
  let running = openingBalance;
  const withBalance: StatementEntryWithBalance[] = entries.map((entry) => {
    running += (entry.debit || 0) - (entry.credit || 0);
    return { entry, runningBalance: running };
  });

  const q = options.entrySearch.trim().toLowerCase();
  return withBalance.filter(({ entry }) => {
    const vtype = (entry.voucher_type || entry.entry_type || '').toLowerCase();
    if (options.hiddenEntryKeys?.has(statementEntryKey(entry))) return false;
    if (options.hideInvoices && entry.entry_type === 'invoice') return false;
    if (options.hidePayments && entry.entry_type === 'payment') return false;

    if (options.entryTypeFilter !== 'all' && !vtype.includes(options.entryTypeFilter)) {
      return false;
    }

    if (q) {
      const hay = [
        entry.reference_number,
        entry.voucher_type,
        entry.particulars,
        entry.notes,
        entry.payment_reference,
        entry.account_display_name,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }

    return true;
  });
}

export type StatementVisibilityParams = {
  exclude_keys?: string;
  entry_type?: string;
  hide_invoices?: boolean;
  hide_payments?: boolean;
  search?: string;
};

/** Build query/body params so PDF preview, download, and email match visible rows. */
export function buildStatementVisibilityParams(
  options: StatementFilterOptions & { hiddenEntryKeys?: ReadonlySet<string> },
): StatementVisibilityParams {
  const params: StatementVisibilityParams = {};
  if (options.hiddenEntryKeys && options.hiddenEntryKeys.size > 0) {
    params.exclude_keys = Array.from(options.hiddenEntryKeys).join(',');
  }
  if (options.entryTypeFilter !== 'all') {
    params.entry_type = options.entryTypeFilter;
  }
  if (options.hideInvoices) {
    params.hide_invoices = true;
  }
  if (options.hidePayments) {
    params.hide_payments = true;
  }
  const q = options.entrySearch.trim();
  if (q) {
    params.search = q;
  }
  return params;
}

export type VisibleTotals = {
  debit: number;
  credit: number;
  net: number;
};

/** Sum debit, credit, and net movement across the currently visible rows. */
export function summarizeVisibleTotals(rows: StatementEntryWithBalance[]): VisibleTotals {
  let debit = 0;
  let credit = 0;
  for (const { entry } of rows) {
    debit += Number(entry.debit || 0);
    credit += Number(entry.credit || 0);
  }
  return {
    debit,
    credit,
    net: debit - credit,
  };
}
