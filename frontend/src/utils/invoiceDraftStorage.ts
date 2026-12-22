/** Local draft persistence and optimistic-locking (409 Conflict) helpers for invoice forms. */

const DRAFT_PREFIX = 'glytetech_invoice_draft_v1:';

export interface StoredInvoiceDraft {
  ledgerId: number | null;
  voucherType: 'sales' | 'purchase';
  items: Array<{ product_id?: number; quantity: number; unit_price: number; gst_rate: number }>;
  savedAt: string;
}

export function saveInvoiceDraft(companyId: number | string, draft: StoredInvoiceDraft): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(`${DRAFT_PREFIX}${companyId}`, JSON.stringify(draft));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function loadInvoiceDraft(companyId: number | string): StoredInvoiceDraft | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(`${DRAFT_PREFIX}${companyId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredInvoiceDraft;
    return Array.isArray(parsed?.items) ? parsed : null;
  } catch {
    return null;
  }
}

export function clearInvoiceDraft(companyId: number | string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(`${DRAFT_PREFIX}${companyId}`);
  } catch {
    // Ignore
  }
}

export function isConcurrencyConflictError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const maybe = err as { response?: { status?: number } };
  return maybe.response?.status === 409;
}
