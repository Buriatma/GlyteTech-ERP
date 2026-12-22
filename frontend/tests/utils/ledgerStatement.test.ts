import { describe, expect, it } from 'vitest';
import type { LedgerStatementEntry, OutstandingInvoice } from '../../src/types/api';
import {
  buildLedgerDatePresets,
  buildStatementVisibilityParams,
  computeDueAgingBuckets,
  filterStatementEntries,
  formatBalanceSide,
  statementEntryKey,
  summarizeVisibleTotals,
} from '../../src/utils/ledgerStatement';

describe('ledgerStatement utilities', () => {
  it('builds quick date presets using activeFY and shifts Last FY by 1 year', () => {
    const today = new Date(2026, 7, 15); // 2026-08-15
    const presets = buildLedgerDatePresets(
      { start_date: '2026-04-01', end_date: '2027-03-31' },
      today,
    );
    expect(presets.map((p) => p.label)).toEqual([
      'This Month',
      'Last Month',
      'This Quarter',
      'This FY',
      'Last FY',
    ]);
    expect(presets.find((p) => p.key === 'this_month')).toMatchObject({
      fromDate: '2026-08-01',
      toDate: '2026-08-15',
    });
    expect(presets.find((p) => p.key === 'last_month')).toMatchObject({
      fromDate: '2026-07-01',
      toDate: '2026-07-31',
    });
    expect(presets.find((p) => p.key === 'this_quarter')).toMatchObject({
      fromDate: '2026-07-01',
      toDate: '2026-08-15',
    });
    expect(presets.find((p) => p.key === 'this_fy')).toMatchObject({
      fromDate: '2026-04-01',
      toDate: '2027-03-31',
    });
    expect(presets.find((p) => p.key === 'last_fy')).toMatchObject({
      fromDate: '2025-04-01',
      toDate: '2026-03-31',
    });
  });

  it('formats Dr/Cr side labels accurately', () => {
    expect(formatBalanceSide(100)).toBe('Dr');
    expect(formatBalanceSide(-250)).toBe('Cr');
    expect(formatBalanceSide(0)).toBe('');
    expect(formatBalanceSide(0.001)).toBe('');
  });

  it('computes due aging buckets from outstanding invoices', () => {
    const invoices: OutstandingInvoice[] = [
      { id: 1, invoice_number: 'INV-1', invoice_date: '2026-08-01', due_date: '2026-09-01', total_amount: 1000, paid_amount: 0, remaining_amount: 1000, outstanding_amount: 1000, payment_status: 'unpaid', due_in_days: 5, suggested_allocation_amount: null },
      { id: 2, invoice_number: 'INV-2', invoice_date: '2026-07-01', due_date: '2026-07-20', total_amount: 500, paid_amount: 0, remaining_amount: 500, outstanding_amount: 500, payment_status: 'unpaid', due_in_days: -15, suggested_allocation_amount: null },
      { id: 3, invoice_number: 'INV-3', invoice_date: '2026-06-01', due_date: '2026-06-15', total_amount: 750, paid_amount: 0, remaining_amount: 750, outstanding_amount: 750, payment_status: 'unpaid', due_in_days: -45, suggested_allocation_amount: null },
      { id: 4, invoice_number: 'INV-4', invoice_date: '2026-05-01', due_date: '2026-05-10', total_amount: 300, paid_amount: 0, remaining_amount: 300, outstanding_amount: 300, payment_status: 'unpaid', due_in_days: -75, suggested_allocation_amount: null },
      { id: 5, invoice_number: 'INV-5', invoice_date: '2026-03-01', due_date: '2026-03-10', total_amount: 200, paid_amount: 0, remaining_amount: 200, outstanding_amount: 200, payment_status: 'unpaid', due_in_days: -120, suggested_allocation_amount: null },
    ];
    const aging = computeDueAgingBuckets(invoices);
    expect(aging).toEqual({
      notDue: 1000,
      d0_30: 500,
      d31_60: 750,
      d61_90: 300,
      d90Plus: 200,
      totalOverdue: 1750,
      totalOutstanding: 2750,
    });
  });

  it('preserves running balance when hiding invoices or payments Tally-style', () => {
    const entries: LedgerStatementEntry[] = [
      { entry_type: 'invoice', entry_id: 1, date: '2026-08-01', reference_number: 'INV-1', voucher_type: 'Sales', particulars: 'Sale A', debit: 1000, credit: 0 },
      { entry_type: 'payment', entry_id: 2, date: '2026-08-02', reference_number: 'REC-1', voucher_type: 'Receipt', particulars: 'Cash', debit: 0, credit: 400 },
    ];

    const onlyPayments = filterStatementEntries(entries, 100, {
      entrySearch: '',
      entryTypeFilter: 'all',
      hideInvoices: true,
      hidePayments: false,
    });
    expect(onlyPayments).toHaveLength(1);
    expect(onlyPayments[0].entry.entry_type).toBe('payment');
    expect(onlyPayments[0].runningBalance).toBe(700);

    const onlyInvoices = filterStatementEntries(entries, 100, {
      entrySearch: '',
      entryTypeFilter: 'all',
      hideInvoices: false,
      hidePayments: true,
    });
    expect(onlyInvoices).toHaveLength(1);
    expect(onlyInvoices[0].entry.entry_type).toBe('invoice');
    expect(onlyInvoices[0].runningBalance).toBe(1100);

    const hiddenSingle = filterStatementEntries(entries, 100, {
      entrySearch: '',
      entryTypeFilter: 'all',
      hideInvoices: false,
      hidePayments: false,
      hiddenEntryKeys: new Set([statementEntryKey(entries[0])]),
    });
    expect(hiddenSingle).toHaveLength(1);
    expect(hiddenSingle[0].entry.entry_id).toBe(2);
    expect(hiddenSingle[0].runningBalance).toBe(700);

    expect(summarizeVisibleTotals(hiddenSingle)).toEqual({
      debit: 0,
      credit: 400,
      net: -400,
    });

    expect(
      buildStatementVisibilityParams({
        entrySearch: ' REC ',
        entryTypeFilter: 'receipt',
        hideInvoices: true,
        hidePayments: false,
        hiddenEntryKeys: new Set(['invoice:1']),
      }),
    ).toEqual({
      exclude_keys: 'invoice:1',
      entry_type: 'receipt',
      hide_invoices: true,
      search: 'REC',
    });
  });
});
