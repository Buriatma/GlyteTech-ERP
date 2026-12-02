/** Match the dashboard's out-of-stock and low-stock metrics. */
export function needsStockAttention(quantity: number, reorderLevel = 0): boolean {
  return quantity <= 0 || (reorderLevel > 0 && quantity <= reorderLevel);
}

export type LowStockCardState = {
  value: string;
  copy: string;
  tone?: 'warning';
};

/** Build the dashboard's Low stock card value, copy, and warning tone. */
export function lowStockCard(outOfStock: number, low: number): LowStockCardState {
  const total = outOfStock + low;
  let copy: string;
  if (outOfStock > 0 && low > 0) {
    copy = `${outOfStock} out of stock \u00b7 ${low} running low`;
  } else if (outOfStock > 0) {
    copy = `${outOfStock} out of stock`;
  } else if (low > 0) {
    copy = `${low} running low`;
  } else {
    copy = 'All products are in stock.';
  }
  return {
    value: String(total),
    copy,
    tone: total > 0 ? 'warning' : undefined,
  };
}
