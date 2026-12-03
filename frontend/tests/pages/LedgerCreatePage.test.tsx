import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import LedgerCreatePage from '../../src/pages/LedgerCreatePage';

/* No DOM here, so the form is read back from server-rendered markup. */
function render(path = '/ledgers/new') {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[path]}>
      <LedgerCreatePage />
    </MemoryRouter>,
  );
}

function tagFor(html: string, id: string): string {
  const match = html.match(new RegExp(`<(input|textarea)[^>]*id="${id}"[^>]*>`));
  if (!match) throw new Error(`no field ${id}`);
  return match[0];
}

describe('LedgerCreatePage (issue 955)', () => {
  it('requires only the ledger name', () => {
    const html = render();
    expect(tagFor(html, 'ledger-name')).toContain('required');
    expect(tagFor(html, 'ledger-phone')).not.toContain('required');
    expect(tagFor(html, 'ledger-address')).not.toContain('required');
    expect(html).toContain('<strong>* Required:</strong> ledger name.');
  });

  it('offers customer and supplier accounts and preselects suppliers from the supplier route', () => {
    const html = render('/ledgers/new?type=supplier');
    expect(html).toContain('Vendor / Supplier');
    expect(html).toContain('Customer and Supplier');
    expect(html).toContain('<option value="supplier" selected="">Vendor / Supplier</option>');
  });
});
