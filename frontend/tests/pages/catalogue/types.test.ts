import { describe, expect, it } from 'vitest';
import { isLowStock, isSerialFilter, type CatalogueRow } from '../../../src/pages/catalogue/types';

function makeRow(overrides: Partial<CatalogueRow> = {}): CatalogueRow {
  return {
    id: 1,
    sku: 'SKU-1',
    name: 'Widget',
    description: null,
    hsn_sac: null,
    purchase_price: 50,
    selling_price: 100,
    current_stock: 10,
    reorder_level: 0,
    status: 'active',
    unit: 'pcs',
    gst_rate: 18,
    track_serials: false,
    maintain_inventory: true,
    allow_decimal: false,
    is_producable: false,
    production_cost: null,
    date_added: null,
    last_sold_at: null,
    ...overrides,
  };
}

describe('isSerialFilter', () => {
  it('accepts the two filtered states', () => {
    expect(isSerialFilter('tracked')).toBe(true);
    expect(isSerialFilter('untracked')).toBe(true);
  });

  it('treats anything else as no filter', () => {
    // These arrive straight from the URL bar, so every one has to fall back to
    // the unfiltered list rather than to an empty one.
    for (const raw of [null, '', 'all', 'true', 'TRACKED', 'serialised', '1']) {
      expect(isSerialFilter(raw)).toBe(false);
    }
  });
});

describe('isLowStock', () => {
  it('flags tracked products at or below zero even without a reorder level', () => {
    expect(isLowStock(makeRow({ current_stock: 0, reorder_level: 0 }))).toBe(true);
    expect(isLowStock(makeRow({ current_stock: -2, reorder_level: 0 }))).toBe(true);
  });

  it('does not flag tracked products with positive stock and no reorder level', () => {
    expect(isLowStock(makeRow({ current_stock: 1, reorder_level: 0 }))).toBe(false);
  });

  it('flags tracked products at or below a positive reorder level', () => {
    expect(isLowStock(makeRow({ current_stock: 2, reorder_level: 5 }))).toBe(true);
    expect(isLowStock(makeRow({ current_stock: 5, reorder_level: 5 }))).toBe(true);
    expect(isLowStock(makeRow({ current_stock: 6, reorder_level: 5 }))).toBe(false);
  });

  it('never flags products with maintain_inventory off', () => {
    expect(isLowStock(makeRow({ maintain_inventory: false, current_stock: 0, reorder_level: 0 }))).toBe(false);
    expect(isLowStock(makeRow({ maintain_inventory: false, current_stock: 0, reorder_level: 5 }))).toBe(false);
  });
});
