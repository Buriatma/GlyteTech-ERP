import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import PdfTemplatePickerCard from '../../src/components/PdfTemplatePickerCard';
import AdminHealthPage from '../../src/admin/pages/AdminHealthPage';
import AdminTenantsPage from '../../src/admin/pages/AdminTenantsPage';
import SuperAdminPage from '../../src/admin/pages/SuperAdminPage';

vi.mock('../../src/context/AuthContext', () => ({
  useAuth: () => ({
    platformRole: 'super_admin',
    platformPermissions: [],
    userEmail: 'admin@glyte.tech',
    hasPlatformPermission: () => true,
  }),
}));

describe('SuperAdminPage multi-page console', () => {
  it('renders dedicated /admin console sidebar and overview', () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/']}>
        <QueryClientProvider client={queryClient}>
          <SuperAdminPage />
        </QueryClientProvider>
      </MemoryRouter>,
    );
    expect(html).toContain('GlyteTech Console');
    expect(html).toContain('Overview');
    expect(html).toContain('System Health &amp; DB');
    expect(html).toContain('Tenants &amp; Plans');
    expect(html).toContain('SaaS Billing');
    expect(html).toContain('BYO Databases');
    expect(html).toContain('Support Tickets');
    expect(html).toContain('WhatsApp Gateway');
    expect(html).toContain('Platform Team');
    expect(html).toContain('Broadcast &amp; Maintenance');
    expect(html).toContain('Platform Mail');
    expect(html).toContain('Audit Log');
  });

  it('renders System Health & DB Usage page', () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <QueryClientProvider client={queryClient}>
          <AdminHealthPage />
        </QueryClientProvider>
      </MemoryRouter>,
    );
    expect(html).toContain('System Health &amp; Database Usage');
  });

  it('renders Tenants page with Privacy Mode masked by default', () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <QueryClientProvider client={queryClient}>
          <AdminTenantsPage />
        </QueryClientProvider>
      </MemoryRouter>,
    );
    expect(html).toContain('Privacy Mode: Masked');
  });
});

describe('PdfTemplatePickerCard GlyteTech template gating', () => {
  it('hides GlyteTech templates unless allowGlyteTechTemplates is true', () => {
    const hiddenHtml = renderToStaticMarkup(
      <PdfTemplatePickerCard
        companyName="Client Biz"
        logoUrl={null}
        signatureUrl={null}
        template="classic_gst"
        accentColor="#0f766e"
        onTemplateChange={() => {}}
        onAccentChange={() => {}}
        onSaveTemplate={async () => {}}
        onSignatureChanged={() => {}}
      />,
    );
    expect(hiddenHtml).not.toContain('GlyteTech Inovations');
    expect(hiddenHtml).toContain('Classic GST');

    const shownHtml = renderToStaticMarkup(
      <PdfTemplatePickerCard
        companyName="GlyteTech"
        logoUrl={null}
        signatureUrl={null}
        template="glytetech_innovations"
        accentColor="#0f766e"
        allowGlyteTechTemplates
        onTemplateChange={() => {}}
        onAccentChange={() => {}}
        onSaveTemplate={async () => {}}
        onSignatureChanged={() => {}}
      />,
    );
    expect(shownHtml).toContain('GlyteTech Inovations');
  });
});
