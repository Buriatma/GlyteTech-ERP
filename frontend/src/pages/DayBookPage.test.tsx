import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DayBookRegister, dayBookEntryHref } from './DayBookPage';
import type { DayBookEntry } from '../types/api';

vi.mock('../store/useAuthStore', () => ({
  useAuthStore: {
    getState: () => ({ token: null, logout: vi.fn() }),
  },
}));

const makeEntry = (overrides: Partial<DayBookEntry>): DayBookEntry => ({
  entry_id: 1,
  entry_type: 'invoice',
  date: '2026-12-01',
  voucher_type: 'Sales',
  reference_number: 'INV-1',
  ledger_name: 'Asha Stores',
  particulars: 'Sales Invoice #1',
  debit: 118,
  credit: 0,
  ...overrides,
});

describe('dayBookEntryHref', () => {
  it('links invoice and credit_note entries with reference numbers and leaves payment, tds, and blank refs plain', () => {
    expect(dayBookEntryHref(makeEntry({ entry_type: 'invoice', entry_id: 42 }))).toBe(
      '/invoices-view?invoice_id=42',
    );
    expect(
      dayBookEntryHref(makeEntry({ entry_type: 'credit_note', entry_id: 7, reference_number: 'CN-7' })),
    ).toBe('/credit-notes?cn_id=7');
    expect(dayBookEntryHref(makeEntry({ entry_type: 'payment', entry_id: 9, reference_number: 'PAY-9' }))).toBeNull();
    expect(dayBookEntryHref(makeEntry({ entry_type: 'tds', entry_id: 10, reference_number: 'TDS-10' }))).toBeNull();
    expect(dayBookEntryHref(makeEntry({ entry_type: 'invoice', entry_id: 11, reference_number: null }))).toBeNull();
  });
});

describe('DayBookRegister', () => {
  it('renders links and row affordances on invoice/credit_note rows and leaves payment/tds plain', () => {
    const html = renderToStaticMarkup(
      <StaticRouter location="/day-book">
        <DayBookRegister
          days={[
            {
              date: '2026-12-01',
              entries: [
                makeEntry({ entry_type: 'invoice', entry_id: 117, voucher_type: 'Sales', reference_number: 'INV-117' }),
                makeEntry({
                  entry_type: 'credit_note',
                  entry_id: 12,
                  voucher_type: 'Credit Note',
                  reference_number: 'CN-12',
                }),
                makeEntry({
                  entry_type: 'payment',
                  entry_id: 5,
                  voucher_type: 'Payment',
                  reference_number: 'PAY-5',
                }),
                makeEntry({
                  entry_type: 'tds',
                  entry_id: 8,
                  voucher_type: 'TDS',
                  reference_number: 'TDS-8',
                }),
              ],
            },
          ]}
          activeCurrencyCode="INR"
          filtered={false}
          visibleTotals={{ debit: 472, credit: 0 }}
          onOpenEntry={() => {}}
        />
      </StaticRouter>,
    );

    expect(html).toContain('href="/invoices-view?invoice_id=117"');
    expect(html).toContain('>INV-117</a>');
    expect(html).toContain('href="/credit-notes?cn_id=12"');
    expect(html).toContain('>CN-12</a>');
    expect(html).not.toContain('PAY-5</a>');
    expect(html).not.toContain('TDS-8</a>');
    expect(html).toContain('<span class="register__ref">PAY-5</span>');
    expect(html).toContain('<span class="register__ref">TDS-8</span>');
    expect(html.match(/register__row--link/g)).toHaveLength(2);
    expect(html.match(/register__chevron/g)).toHaveLength(2);
  });
});
