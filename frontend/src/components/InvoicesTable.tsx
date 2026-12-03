import { useEffect, useRef, useState } from 'react';
import { Copy, CreditCard, FileMinus2, FileSignature, FileText, MoreVertical, Pencil, Printer, RotateCcw, XCircle } from 'lucide-react';
import type { Invoice } from '../types/api';
import formatCurrency from '../utils/formatting';
import { formatInvoiceDateLabel } from '../utils/invoiceDueDate.ts';
import { canRecordPayment, canRecordSupplierPayment } from '../utils/invoicePayment';
import OverdueBadge from './OverdueBadge';

interface InvoicesTableProps {
  invoices: Invoice[];
  currencyCode: string;
  onRowClick: (invoice: Invoice) => void;
  onEdit?: (invoice: Invoice) => void;
  onDuplicate?: (invoice: Invoice) => void;
  onRecordPayment?: (invoice: Invoice) => void;
  onCreditNote?: (invoice: Invoice) => void;
  onMoveToQuotation?: (invoice: Invoice) => void;
  onMoveToProforma?: (invoice: Invoice) => void;
  selectedIds?: number[];
  onToggleSelect?: (invoiceId: number) => void;
  onToggleSelectAll?: () => void;
  onCancel?: (invoice: Invoice) => void;
  onRestore?: (invoice: Invoice) => void;
}

export default function InvoicesTable({
  invoices,
  currencyCode,
  onRowClick,
  onEdit,
  onDuplicate,
  onRecordPayment,
  onCreditNote,
  onMoveToQuotation,
  onMoveToProforma,
  selectedIds = [],
  onToggleSelect,
  onToggleSelectAll,
  onCancel,
  onRestore,
}: InvoicesTableProps) {
  const [openMenuId, setOpenMenuId] = useState<number | null>(null);
  const menuWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (openMenuId === null) return;
    function handleOutsideClick(event: MouseEvent) {
      if (menuWrapRef.current && !menuWrapRef.current.contains(event.target as Node)) {
        setOpenMenuId(null);
      }
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpenMenuId(null);
    }
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [openMenuId]);

  const hasActions = Boolean(onEdit || onDuplicate || onRecordPayment || onCreditNote || onCancel || onRestore);

  return (
    <div className="invoice-feed-table-wrap">
      <table className="invoice-feed-table">
        <caption className="sr-only">Invoices</caption>
        <thead>
          <tr>
            {onToggleSelect ? (
              <th scope="col" style={{ width: '36px' }}>
                <input
                  type="checkbox"
                  aria-label="Select all invoices on page"
                  checked={invoices.some((i) => i.status === 'active' && i.voucher_type === 'sales') && invoices.filter((i) => i.status === 'active' && i.voucher_type === 'sales').every((i) => selectedIds.includes(i.id))}
                  onChange={() => onToggleSelectAll?.()}
                />
              </th>
            ) : null}
            <th scope="col">Invoice #</th>
            <th scope="col">Date</th>
            <th scope="col">Due</th>
            <th scope="col">Buyer / Supplier</th>
            <th scope="col">Amount</th>
            <th scope="col">Type</th>
            <th scope="col">Status</th>
            {hasActions ? <th scope="col" className="text-right">Actions</th> : null}
          </tr>
        </thead>
        <tbody>
          {invoices.map((invoice) => {
            const isCredit = invoice.voucher_type === 'purchase';
            const isCancelled = invoice.status === 'cancelled';
            const typeLabel = isCredit ? 'Purchase' : 'Sales';
            const isOpen = openMenuId === invoice.id;

            return (
              <tr
                key={invoice.id}
                onClick={() => onRowClick(invoice)}
                className={isCancelled ? 'is-cancelled' : ''}
              >
                {onToggleSelect ? (
                  <td onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      aria-label={`Select ${invoice.invoice_number}`}
                      disabled={isCancelled || invoice.voucher_type !== 'sales'}
                      checked={selectedIds.includes(invoice.id)}
                      onChange={() => onToggleSelect(invoice.id)}
                    />
                  </td>
                ) : null}
                <td className="invoice-feed-table__invoice-number">
                  {invoice.invoice_number}
                </td>
                <td>
                  {formatInvoiceDateLabel(invoice.invoice_date)}
                </td>
                <td className="invoice-feed-table__due">
                  <div>{formatInvoiceDateLabel(invoice.due_date)}</div>
                  <OverdueBadge invoice={invoice} />
                </td>
                <td>
                  <div className="invoice-feed-table__ledger">{invoice.ledger?.name || invoice.ledger_name || 'Unknown'}</div>
                  {invoice.supplier_invoice_number && (
                    <div className="invoice-feed-table__meta">Ref: {invoice.supplier_invoice_number}</div>
                  )}
                </td>
                <td className="invoice-feed-table__amount">
                  {formatCurrency(invoice.total_amount, invoice.company_currency_code || currencyCode)}
                </td>
                <td>
                  <span className={`invoice-type-badge invoice-type-badge--${invoice.voucher_type}`}>
                    {typeLabel}
                  </span>
                </td>
                <td>
                  <span className={`invoice-feed-table__status ${isCancelled ? 'invoice-feed-table__status--cancelled' : 'invoice-feed-table__status--active'}`}>
                    {isCancelled ? 'Cancelled' : 'Active'}
                  </span>
                </td>
                {hasActions ? (
                  <td className="text-right" onClick={(e) => e.stopPropagation()}>
                    <div className="table-action-menu" ref={isOpen ? menuWrapRef : undefined} style={isOpen ? { zIndex: 80 } : undefined}>
                      <button
                        type="button"
                        className="button button--ghost button--icon"
                        aria-label={`Actions for ${invoice.invoice_number}`}
                        aria-expanded={isOpen}
                        aria-haspopup="menu"
                        onClick={() => setOpenMenuId((cur) => (cur === invoice.id ? null : invoice.id))}
                      >
                        <MoreVertical size={16} />
                      </button>
                      {isOpen ? (
                        <div className="table-action-menu__dropdown" role="menu">
                          <button
                            type="button"
                            role="menuitem"
                            className="table-action-menu__item"
                            onClick={() => {
                              setOpenMenuId(null);
                              onRowClick(invoice);
                            }}
                          >
                            <Printer size={14} /> Preview / Print / PDF
                          </button>
                          {!isCancelled && onEdit ? (
                            <button
                              type="button"
                              role="menuitem"
                              className="table-action-menu__item"
                              onClick={() => {
                                setOpenMenuId(null);
                                onEdit(invoice);
                              }}
                            >
                              <Pencil size={14} /> Edit
                            </button>
                          ) : null}
                          {onDuplicate ? (
                            <button
                              type="button"
                              role="menuitem"
                              className="table-action-menu__item"
                              onClick={() => {
                                setOpenMenuId(null);
                                onDuplicate(invoice);
                              }}
                            >
                              <Copy size={14} /> Duplicate
                            </button>
                          ) : null}
                          {onRecordPayment && (canRecordPayment(invoice) || canRecordSupplierPayment(invoice)) ? (
                            <button
                              type="button"
                              role="menuitem"
                              className="table-action-menu__item"
                              onClick={() => {
                                setOpenMenuId(null);
                                onRecordPayment(invoice);
                              }}
                            >
                              <CreditCard size={14} /> {invoice.voucher_type === 'purchase' ? 'Pay Bill' : 'Record Payment'}
                            </button>
                          ) : null}
                          {!isCancelled && onCreditNote ? (
                            <button
                              type="button"
                              role="menuitem"
                              className="table-action-menu__item"
                              onClick={() => {
                                setOpenMenuId(null);
                                onCreditNote(invoice);
                              }}
                            >
                              <FileMinus2 size={14} /> {invoice.voucher_type === 'purchase' ? 'Debit Note' : 'Credit Note'}
                            </button>
                          ) : null}
                          {!isCancelled && invoice.voucher_type === 'sales' && onMoveToQuotation ? (
                            <button
                              type="button"
                              role="menuitem"
                              className="table-action-menu__item"
                              onClick={() => {
                                setOpenMenuId(null);
                                onMoveToQuotation(invoice);
                              }}
                            >
                              <FileSignature size={14} /> Move to Quotation
                            </button>
                          ) : null}
                          {!isCancelled && invoice.voucher_type === 'sales' && onMoveToProforma ? (
                            <button
                              type="button"
                              role="menuitem"
                              className="table-action-menu__item"
                              onClick={() => {
                                setOpenMenuId(null);
                                onMoveToProforma(invoice);
                              }}
                            >
                              <FileText size={14} /> Move to Proforma
                            </button>
                          ) : null}
                          {!isCancelled && onCancel ? (
                            <button
                              type="button"
                              role="menuitem"
                              className="table-action-menu__item table-action-menu__item--danger"
                              onClick={() => {
                                setOpenMenuId(null);
                                onCancel(invoice);
                              }}
                            >
                              <XCircle size={14} /> Cancel Invoice
                            </button>
                          ) : null}
                          {isCancelled && onRestore ? (
                            <button
                              type="button"
                              role="menuitem"
                              className="table-action-menu__item"
                              onClick={() => {
                                setOpenMenuId(null);
                                onRestore(invoice);
                              }}
                            >
                              <RotateCcw size={14} /> Restore Invoice
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
