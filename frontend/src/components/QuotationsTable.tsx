import { Link } from 'react-router-dom';
import type { Quotation, QuotationSettableStatus } from '../types/api';
import formatCurrency, { formatDate } from '../utils/formatting';
import {
  QUOTATION_DOCUMENT_LABELS,
  QUOTATION_STATUS_LABELS,
  allowedQuotationActions,
  quotationStatusBadgeClass,
} from '../utils/quotationStatus';

type QuotationsTableProps = {
  quotations: Quotation[];
  onOpen: (quotation: Quotation) => void;
  onConvert: (quotation: Quotation) => void;
  onUpgradeToProforma?: (quotation: Quotation) => void;
  onRecordAdvance?: (quotation: Quotation) => void;
  onStatusChange?: (quotation: Quotation, status: QuotationSettableStatus | 'cancelled') => void;
  statusChangingId?: number | null;
  hideTypeColumn?: boolean;
};

export default function QuotationsTable({
  quotations,
  onOpen,
  onConvert,
  onUpgradeToProforma,
  onRecordAdvance,
  onStatusChange,
  statusChangingId = null,
  hideTypeColumn = false,
}: QuotationsTableProps) {
  return (
    <div className="invoice-feed-table-wrap">
      <table className="invoice-feed-table" data-testid="quotations-table">
        <thead>
          <tr>
            <th scope="col">Number</th>
            {!hideTypeColumn ? <th scope="col">Type</th> : null}
            <th scope="col">Date</th>
            <th scope="col">Party</th>
            <th scope="col" style={{ textAlign: 'right' }}>Amount</th>
            <th scope="col">Valid until</th>
            <th scope="col">Status</th>
            <th scope="col">Invoice</th>
            <th scope="col" aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {quotations.map((quotation) => {
            const canConvert = allowedQuotationActions(quotation).includes('convert');
            return (
              <tr key={quotation.id} data-testid={`quotation-row-${quotation.id}`}>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button type="button" className="link-button" onClick={() => onOpen(quotation)}>
                    {quotation.quotation_number}
                  </button>
                </td>
                {!hideTypeColumn ? <td>{QUOTATION_DOCUMENT_LABELS[quotation.document_type]}</td> : null}
                <td style={{ whiteSpace: 'nowrap' }}>{formatDate(quotation.quotation_date)}</td>
                <td>{quotation.ledger_name || '—'}</td>
                <td style={{ textAlign: 'right' }}>
                  <div>{formatCurrency(quotation.total_amount, quotation.company_currency_code || 'INR')}</div>
                  {quotation.document_type === 'proforma' && (quotation.advance_received ?? 0) > 0 ? (
                    <div className="table-subtext">
                      Advance: {formatCurrency(quotation.advance_received ?? 0, quotation.company_currency_code || 'INR')}
                    </div>
                  ) : null}
                </td>
                <td style={{ whiteSpace: 'nowrap' }} className={quotation.is_expired ? 'error-text' : undefined}>
                  {quotation.valid_until ? formatDate(quotation.valid_until) : 'No expiry'}
                </td>
                <td>
                  {onStatusChange && (quotation.status === 'open' || quotation.status === 'accepted' || quotation.status === 'declined') ? (
                    <select
                      className="select"
                      aria-label={`Status for ${quotation.quotation_number}`}
                      value={quotation.status}
                      disabled={statusChangingId === quotation.id}
                      onChange={(event) => onStatusChange(quotation, event.target.value as QuotationSettableStatus)}
                      style={{ minWidth: '115px', padding: '4px 8px', fontSize: '0.85rem' }}
                    >
                      <option value="open">
                        {quotation.display_status === 'expired' ? 'Open (Expired)' : QUOTATION_STATUS_LABELS.open}
                      </option>
                      <option value="accepted">{QUOTATION_STATUS_LABELS.accepted}</option>
                      <option value="declined">{QUOTATION_STATUS_LABELS.declined}</option>
                      {allowedQuotationActions(quotation).includes('cancel') ? (
                        <option value="cancelled">{QUOTATION_STATUS_LABELS.cancelled}</option>
                      ) : null}
                    </select>
                  ) : (
                    <span className={quotationStatusBadgeClass(quotation.display_status)}>
                      {QUOTATION_STATUS_LABELS[quotation.display_status]}
                    </span>
                  )}
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {quotation.converted_invoice_number ? (
                    <Link to={`/invoices-view?search=${encodeURIComponent(quotation.converted_invoice_number)}`}>
                      {quotation.converted_invoice_number}
                    </Link>
                  ) : '—'}
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <div className="button-row" style={{ gap: '6px' }}>
                    <button
                      type="button"
                      className="button button--ghost button--small"
                      aria-label={`View ${quotation.quotation_number}`}
                      title={`View ${quotation.quotation_number}`}
                      onClick={() => onOpen(quotation)}
                    >
                      View
                    </button>
                    {canConvert && onRecordAdvance && quotation.document_type === 'proforma' && (quotation.advance_received ?? 0) < quotation.total_amount ? (
                      <button
                        type="button"
                        className="button button--secondary button--small"
                        aria-label="Record advance receipt"
                        title="Record advance payment against this proforma"
                        onClick={() => onRecordAdvance(quotation)}
                      >
                        + Advance
                      </button>
                    ) : null}
                    {canConvert && onUpgradeToProforma && quotation.document_type === 'quotation' ? (
                      <button
                        type="button"
                        className="button button--secondary button--small"
                        aria-label="Upgrade to proforma"
                        title="Create Proforma Invoice from this quotation"
                        onClick={() => onUpgradeToProforma(quotation)}
                      >
                        → Proforma
                      </button>
                    ) : null}
                    {canConvert ? (
                      <button
                        type="button"
                        className="button button--ghost button--small"
                        aria-label="Convert to invoice"
                        title="Convert to invoice"
                        onClick={() => onConvert(quotation)}
                      >
                        Convert
                      </button>
                    ) : null}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
