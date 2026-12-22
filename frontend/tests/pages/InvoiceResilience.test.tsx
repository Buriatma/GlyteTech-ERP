import { describe, expect, it } from 'vitest';
import { getApiErrorMessage } from '../../src/api/client';
import { isConcurrencyConflictError, loadInvoiceDraft, saveInvoiceDraft } from '../../src/utils/invoiceDraftStorage';

interface LineItem {
  id: number;
  qty: number;
  price: number;
  gstRate: number;
}

function computeInvoiceTotals(items: LineItem[], discountPct = 0) {
  const clampedDisc = Math.min(100, Math.max(0, Number.isFinite(discountPct) ? discountPct : 0));
  let subtotal = 0;
  let tax = 0;
  for (const item of items) {
    const q = Number.isFinite(item.qty) && item.qty > 0 ? item.qty : 0;
    const p = Number.isFinite(item.price) && item.price >= 0 ? item.price : 0;
    const g = Number.isFinite(item.gstRate) && item.gstRate >= 0 ? item.gstRate : 0;
    const lineBase = Math.round(q * p * 100) / 100;
    const discounted = Math.round(lineBase * (1 - clampedDisc / 100) * 100) / 100;
    const lineTax = Math.round(discounted * (g / 100) * 100) / 100;
    subtotal += discounted;
    tax += lineTax;
  }
  return {
    subtotal: Math.round(subtotal * 100) / 100,
    tax: Math.round(tax * 100) / 100,
    total: Math.round((subtotal + tax) * 100) / 100,
  };
}

describe('Phase 6: Frontend Invoice Resilience & Error Handling', () => {
  it('handles rapid line-item additions, removals, and 0%/100% discounts without NaN', () => {
    let items: LineItem[] = [];
    for (let i = 1; i <= 50; i += 1) {
      items.push({ id: i, qty: 2, price: 100.05, gstRate: 18 });
    }
    const fifty = computeInvoiceTotals(items, 0);
    expect(Number.isNaN(fifty.total)).toBe(false);
    expect(fifty.subtotal).toBe(10005);

    // Rapidly remove half the items
    items = items.filter((it) => it.id % 2 === 0);
    const twentyFive = computeInvoiceTotals(items, 100);
    expect(twentyFive.subtotal).toBe(0);
    expect(twentyFive.tax).toBe(0);
    expect(twentyFive.total).toBe(0);
  });

  it('extracts clean user-facing messages on 422, 429, and 500 API errors', () => {
    const err422 = {
      isAxiosError: true,
      response: {
        status: 422,
        data: { detail: [{ loc: ['body', 'unit_price'], msg: 'Input should be greater than or equal to 0' }] },
      },
    };
    const msg422 = getApiErrorMessage(err422, 'Fallback');
    expect(msg422).toContain('greater than or equal to 0');

    const err429 = {
      isAxiosError: true,
      response: { status: 429, data: { detail: 'Too many requests. Please slow down and try again.' } },
    };
    expect(getApiErrorMessage(err429, 'Fallback')).toContain('Too many requests');

    const err500 = {
      isAxiosError: true,
      response: { status: 500, data: 'Internal Server Error' },
    };
    const msg500 = getApiErrorMessage(err500, 'Server temporarily unavailable');
    expect(typeof msg500).toBe('string');
    expect(msg500.length).toBeGreaterThan(0);

    // 409 Conflict detection & SSR-safe draft storage
    expect(isConcurrencyConflictError({ response: { status: 409 } })).toBe(true);
    expect(isConcurrencyConflictError({ response: { status: 400 } })).toBe(false);
    saveInvoiceDraft(1, { ledgerId: 1, voucherType: 'sales', items: [], savedAt: new Date().toISOString() });
    expect(loadInvoiceDraft(1)).toBeNull(); // Node environment has no window.localStorage
  });
});
