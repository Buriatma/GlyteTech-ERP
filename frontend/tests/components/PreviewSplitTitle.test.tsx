import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeliveryChallan, Invoice, Quotation } from '../../src/types/api';
import CreditNotePreview from '../../src/components/CreditNotePreview';
import DeliveryChallanPreview from '../../src/components/DeliveryChallanPreview';
import InvoicePreview from '../../src/components/InvoicePreview';
import PaymentReceiptPreview from '../../src/components/PaymentReceiptPreview';
import QuotationPreview from '../../src/components/QuotationPreview';

vi.mock('../../src/context/AuthContext', () => ({ useAuth: () => ({ isAdmin: false }) }));

const noop = () => {};

function renderOnPhone(ui: JSX.Element) {
  return renderToString(
    <QueryClientProvider client={new QueryClient()}>
      <StaticRouter location="/">{ui}</StaticRouter>
    </QueryClientProvider>,
  );
}

function expectSplitTitle(html: string, fullTitle: string, noun: string, number: string) {
  expect(html).toContain('class="nav-panel__title nav-panel__title--split"');
  expect(html).toContain(`aria-label="${fullTitle}"`);
  expect(html).toContain(`<span class="nav-panel__title-noun">${noun}</span>`);
  expect(html).toContain(`<span class="nav-panel__title-number">${number}</span>`);
}

describe('document previews split the title on phones', () => {
  beforeEach(() => {
    vi.stubGlobal('window', {
      matchMedia: (query: string) => ({
        matches: query === '(max-width: 640px)',
        addEventListener: noop,
        removeEventListener: noop,
      }),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses "Challan" on DeliveryChallanPreview and keeps the full aria-label', () => {
    const challan = { id: 1, challan_number: 'DC-2026-001', status: 'open' } as DeliveryChallan;
    const html = renderOnPhone(<DeliveryChallanPreview challan={challan} onClose={noop} />);
    expectSplitTitle(html, 'Delivery Challan DC-2026-001', 'Challan', 'DC-2026-001');
  });

  it('uses "Quotation" and "Proforma" on QuotationPreview', () => {
    const quotation = { id: 1, document_type: 'quotation', quotation_number: 'QT-2026-001', status: 'open' } as Quotation;
    expectSplitTitle(
      renderOnPhone(<QuotationPreview quotation={quotation} onClose={noop} />),
      'Quotation QT-2026-001',
      'Quotation',
      'QT-2026-001',
    );

    const proforma = { id: 2, document_type: 'proforma', quotation_number: 'PI-2026-001', status: 'open' } as Quotation;
    expectSplitTitle(
      renderOnPhone(<QuotationPreview quotation={proforma} onClose={noop} />),
      'Proforma invoice PI-2026-001',
      'Proforma',
      'PI-2026-001',
    );
  });

  it('uses "Credit note" and "Debit note" on CreditNotePreview', () => {
    expectSplitTitle(
      renderOnPhone(<CreditNotePreview creditNoteId={1} creditNoteNumber="CN-2026-001" onClose={noop} />),
      'Credit Note CN-2026-001',
      'Credit note',
      'CN-2026-001',
    );

    expectSplitTitle(
      renderOnPhone(
        <CreditNotePreview creditNoteId={2} creditNoteNumber="DN-2026-001" documentLabel="Debit Note" onClose={noop} />,
      ),
      'Debit Note DN-2026-001',
      'Debit note',
      'DN-2026-001',
    );
  });

  it('uses "Receipt" on PaymentReceiptPreview', () => {
    const html = renderOnPhone(<PaymentReceiptPreview paymentId={1} paymentNumber="RCP-2026-001" onClose={noop} />);
    expectSplitTitle(html, 'Receipt RCP-2026-001', 'Receipt', 'RCP-2026-001');
  });

  it('uses "Purchase" and "Invoice" on InvoicePreview', () => {
    const purchase = {
      id: 1, invoice_number: 'PINV-2026-001', invoice_date: '2026-11-29',
      status: 'active', voucher_type: 'purchase', total_amount: 100, paid_amount: 0,
    } as Invoice;
    expectSplitTitle(
      renderOnPhone(<InvoicePreview invoice={purchase} onClose={noop} />),
      'Purchase invoice PINV-2026-001',
      'Purchase',
      'PINV-2026-001',
    );

    const sales = { ...purchase, id: 2, invoice_number: 'SI/2026-27/000123456', voucher_type: 'sales' } as Invoice;
    expectSplitTitle(
      renderOnPhone(<InvoicePreview invoice={sales} onClose={noop} />),
      'Invoice SI/2026-27/000123456',
      'Invoice',
      'SI/2026-27/000123456',
    );
  });
});
