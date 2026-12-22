import { CheckCircle2, Copy, FileMinus, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import type { Invoice } from '../types/api';
import formatCurrency, { plural } from '../utils/formatting';
import { formatInvoiceDateLabel } from '../utils/invoiceDueDate.ts';
import OverdueBadge from './OverdueBadge';
import { canRecordPayment, canRecordSupplierPayment } from '../utils/invoicePayment';

interface InvoicesCompactCardProps {
  invoice: Invoice;
  currencyCode: string;
  onPreview: (invoice: Invoice) => void;
  onEdit?: (invoice: Invoice) => void;
  onCancel?: (invoice: Invoice) => void;
  onRestore?: (invoice: Invoice) => void;
  onCreditNote?: (invoice: Invoice) => void;
  onDuplicate?: (invoice: Invoice) => void;
  onRecordPayment?: (invoice: Invoice) => void;
  onFinalize?: (invoice: Invoice) => void;
}

  export default function InvoicesCompactCard({ invoice, currencyCode, onPreview, onEdit, onCancel, onRestore, onCreditNote, onDuplicate, onRecordPayment, onFinalize }: InvoicesCompactCardProps) {
  const isCredit = invoice.voucher_type === 'purchase';
  const isCancelled = invoice.status === 'cancelled';
  const isDraft = invoice.status === 'draft';

  return (
      <article className={`invoice-compact-card invoice-compact-card--${invoice.voucher_type} ${isCancelled ? 'invoice-compact-card--cancelled' : ''}`}>
        <div className="invoice-compact-card__grid">
        {/* Main Info */}
          <div className="invoice-compact-card__main">
            <div className="invoice-compact-card__head">
            <div className="invoice-compact-card__title">
                <h3 className="invoice-compact-card__ledger">
                {invoice.ledger?.name || 'Unknown Ledger'}
              </h3>
                <p className="invoice-compact-card__meta invoice-compact-card__number">
                Bill {invoice.invoice_number}
              </p>
              {invoice.supplier_invoice_number && (
                  <p className="invoice-compact-card__meta">
                  Ref: {invoice.supplier_invoice_number}
                </p>
              )}
            </div>
              <div className="invoice-compact-card__badges">
              <OverdueBadge invoice={invoice} />
              {isDraft && (
                <span className="invoice-feed-table__status invoice-feed-table__status--draft">
                  Draft
                </span>
              )}
              {isCancelled && (
                  <span className="invoice-compact-card__cancelled-badge">
                  Cancelled
                </span>
              )}
                <span className={`invoice-type-badge invoice-type-badge--${invoice.voucher_type}`}>
                {isCredit ? 'Purchase' : 'Sales'}
              </span>
            </div>
          </div>

          {/* Address and Date */}
            <div className="invoice-compact-card__details">
            {invoice.ledger?.address && (
                <p className="invoice-compact-card__address">{invoice.ledger.address}</p>
            )}
            {invoice.ledger?.phone_number && (
                <p className="invoice-compact-card__meta">{invoice.ledger.phone_number}</p>
            )}
              <p className="invoice-compact-card__meta">
              Invoice date: {formatInvoiceDateLabel(invoice.invoice_date)}
            </p>
            {invoice.due_date ? (
              <p className="invoice-compact-card__meta">
                Due date: {formatInvoiceDateLabel(invoice.due_date)}
              </p>
            ) : null}
          </div>
        </div>

        {/* Items Summary */}
          <div className="invoice-compact-card__items">
            <div>
              <div className="invoice-compact-card__items-count">{plural(invoice.items.length, 'item')}</div>
              <div className="invoice-compact-card__items-list">
              {invoice.items.map((item, idx) => (
                  <div key={idx} className="invoice-compact-card__item">
                  {item.product_name || `Product #${item.product_id}`} x{item.quantity}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Amount and Actions */}
          <div className="invoice-compact-card__side">
            <div>
              <div className="invoice-compact-card__meta">
              Bill total
            </div>
              <div className={`invoice-compact-card__amount invoice-compact-card__amount--${invoice.voucher_type}`}>
              {formatCurrency(invoice.total_amount, invoice.company_currency_code || currencyCode)}
            </div>
            {invoice.total_tax_amount > 0 && (
                <div className="invoice-compact-card__meta">
                Tax: {formatCurrency(invoice.total_tax_amount, invoice.company_currency_code || currencyCode)}
              </div>
            )}
          </div>

          {/* Action Buttons */}
            <div className="invoice-compact-card__actions">
            {isDraft && onFinalize ? (
              <button
                type="button"
                className="button button--secondary button--small"
                onClick={() => onFinalize(invoice)}
                aria-label={`Finalize draft invoice ${invoice.invoice_number || `#${invoice.id}`}`}
              >
                <CheckCircle2 size={14} aria-hidden="true" /> Finalize &amp; Issue
              </button>
            ) : null}
            {!isDraft && onRecordPayment && (canRecordPayment(invoice) || canRecordSupplierPayment(invoice)) ? (
              <button
                type="button"
                className="button button--secondary button--small"
                onClick={() => onRecordPayment(invoice)}
                aria-label={`${invoice.voucher_type === 'purchase' ? 'Pay bill' : 'Record payment for invoice'} ${invoice.invoice_number || `#${invoice.id}`}`}
              >
                {invoice.voucher_type === 'purchase' ? 'Pay bill' : 'Record payment'}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => onPreview(invoice)}
              className="button button--ghost button--small"
              aria-label={`View invoice ${invoice.invoice_number}`}
            >
              View
            </button>
            {!isCancelled && (
              <>
                {!isDraft ? (
                  <button
                    type="button"
                    className="button button--ghost button--icon"
                    title="Create credit note (reduce this invoice, for a return or correction)"
                    aria-label={`Create credit note for invoice ${invoice.invoice_number}`}
                    onClick={() => onCreditNote?.(invoice)}
                  >
                    <FileMinus size={16} aria-hidden="true" />
                  </button>
                ) : null}
                <button
                    type="button"
                    className="button button--ghost button--icon"
                  title="Edit"
              aria-label={`Edit invoice ${invoice.invoice_number}`}
                  onClick={() => onEdit?.(invoice)}
                >
                  <Pencil size={16} aria-hidden="true" />
                </button>
              </>
            )}
            {isCancelled && (
              <button
                  type="button"
                  className="button button--ghost button--icon"
                title="Restore"
              aria-label={`Restore invoice ${invoice.invoice_number}`}
                onClick={() => onRestore?.(invoice)}
              >
                <RotateCcw size={16} aria-hidden="true" />
              </button>
            )}
            {!isCancelled && (
              <>
                <button
                    type="button"
                    className="button button--ghost button--icon"
                  title="Duplicate invoice"
                  aria-label={`Duplicate invoice ${invoice.invoice_number}`}
                  onClick={() => onDuplicate?.(invoice)}
                >
                  <Copy size={16} aria-hidden="true" />
                </button>
                <button
                    type="button"
                    className="button button--ghost button--icon"
                  title="Cancel"
              aria-label={`Cancel invoice ${invoice.invoice_number}`}
                  onClick={() => onCancel?.(invoice)}
                >
                  <Trash2 size={16} aria-hidden="true" />
                </button>
              </>
            )}
          </div>
        </div>
      </div>
      </article>
  );
}
