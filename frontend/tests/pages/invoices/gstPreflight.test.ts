import { describe, expect, it } from 'vitest';
import type { CompanyProfile, Ledger, Product } from '../../../src/types/api';
import { buildGstPreflight } from '../../../src/pages/invoices/gstPreflight';
import { createItem } from '../../../src/pages/invoices/types';

const company = { gst: '27ABCDE1234F1Z0' } as CompanyProfile;
const customer = { id: 1, gst: '27ABCDE1234F1Z0' } as Ledger;
const product = (overrides: Partial<Product> = {}) => ({
  id: 2, hsn_sac: '84713010', gst_rate: 18, ...overrides,
}) as Product;

describe('GST preflight checklist', () => {
  it('passes the basic company, buyer, place of supply and line checks', () => {
    const checks = buildGstPreflight({
      voucherType: 'sales', company, ledger: customer, placeOfSupply: '27',
      supplierInvoiceNumber: '', items: [{ ...createItem(1, '2') }], products: [product()],
    });
    expect(checks.every((check) => check.status === 'ready')).toBe(true);
  });

  it('flags an invalid counterparty GSTIN and missing HSN/SAC without blocking the draft', () => {
    const checks = buildGstPreflight({
      voucherType: 'sales', company, ledger: { ...customer, gst: 'not-a-gstin' }, placeOfSupply: null,
      supplierInvoiceNumber: '', items: [createItem(1, '2')], products: [product({ hsn_sac: '' })],
    });
    expect(checks.find((check) => check.key === 'counterparty-gstin')?.status).toBe('error');
    expect(checks.find((check) => check.key === 'hsn-tax')?.status).toBe('warning');
    expect(checks.find((check) => check.key === 'place-of-supply')?.status).toBe('warning');
  });

  it('asks for supplier invoice reference on purchases', () => {
    const checks = buildGstPreflight({
      voucherType: 'purchase', company, ledger: customer, placeOfSupply: null,
      supplierInvoiceNumber: '', items: [createItem(1, '2')], products: [product()],
    });
    expect(checks.find((check) => check.key === 'supplier-reference')?.status).toBe('warning');
  });
});
