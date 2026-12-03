import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import AuthLayout from '../../src/components/AuthLayout';

describe('AuthLayout', () => {
  it('speaks to a shop owner, not to a developer', () => {
    const html = renderToStaticMarkup(<AuthLayout title="Login">form</AuthLayout>);
    expect(html).toContain('GST Invoices &amp; E-Way');
    expect(html).toContain('WhatsApp &amp; Email');
    expect(html).toContain('Stock, BOM &amp; Serials');
    expect(html).toContain('Double-Entry Books');
    expect(html).toContain('GlyteTech');
    expect(html).toContain('https://glyte.tech');
    expect(html).not.toContain('Star Simple Invoicing on GitHub');
    expect(html).not.toMatch(/JWT|Bearer|backend|frontend|API\b/);
  });
});
