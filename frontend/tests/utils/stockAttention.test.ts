import { describe, expect, it } from 'vitest';
import { lowStockCard, needsStockAttention } from '../../src/utils/stockAttention';

describe('needsStockAttention', () => {
  const cases: [number, number, boolean][] = [
    [-1, 0, true],
    [0, 0, true],
    [1, 0, false],
    [5, 0, false],
    [20, 50, true],
    [50, 50, true],
    [51, 50, false],
    [3, 2, false],
    [0.5, 1, true],
    [0.5, 0, false],
  ];
  it.each(cases)('quantity %s with reorder level %s needs attention: %s', (quantity, reorder, expected) => {
    expect(needsStockAttention(quantity, reorder)).toBe(expected);
  });

  it('treats a missing reorder level as zero', () => {
    expect(needsStockAttention(1)).toBe(false);
    expect(needsStockAttention(0)).toBe(true);
  });
});

describe('lowStockCard', () => {
  it('shows both counts when products are out of stock and running low', () => {
    expect(lowStockCard(3, 2)).toEqual({
      value: '5',
      copy: '3 out of stock \u00b7 2 running low',
      tone: 'warning',
    });
  });

  it('shows only out of stock when none are running low', () => {
    expect(lowStockCard(3, 0)).toEqual({
      value: '3',
      copy: '3 out of stock',
      tone: 'warning',
    });
  });

  it('shows only running low when none are out of stock', () => {
    expect(lowStockCard(0, 2)).toEqual({
      value: '2',
      copy: '2 running low',
      tone: 'warning',
    });
  });

  it('shows 0 without warning tone when all products are in stock', () => {
    expect(lowStockCard(0, 0)).toEqual({
      value: '0',
      copy: 'All products are in stock.',
      tone: undefined,
    });
  });
});
