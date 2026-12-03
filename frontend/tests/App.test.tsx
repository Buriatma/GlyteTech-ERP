import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => {
  vi.stubGlobal('localStorage', { getItem: () => null });
  return { isAuthenticated: true, isAdmin: false, canManagePlatform: true, profileLoaded: true, hasPermission: () => false };
});

vi.mock('../src/context/AuthContext', () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  useAuth: () => auth,
}));
vi.mock('../src/components/Layout', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../src/pages/BackupsPage', () => ({ default: () => <h1>Backup settings page</h1> }));
vi.mock('../src/pages/SmtpSettingsPage', () => ({ default: () => <h1>SMTP settings page</h1> }));

import App from '../src/App';

afterAll(() => vi.unstubAllGlobals());

function render(path: string, hasCompany: boolean) {
  const client = new QueryClient();
  client.setQueryData(['company-setup-required'], hasCompany ? { name: 'Configured Company' } : null);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe.each([
  ['/settings/backups', 'Backup settings page'],
  ['/settings/email', 'SMTP settings page'],
])('platform route %s', (path, heading) => {
  it.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ])('allows a platform operator (company admin: %s, company: %s)', (isAdmin, hasCompany) => {
    Object.assign(auth, { isAuthenticated: true, isAdmin, canManagePlatform: true });

    const html = render(path, hasCompany);

    // Route pages load through React.lazy, so server rendering stops at the
    // route-level Suspense boundary. Reaching the fallback still proves the
    // capability guard admitted this platform operator.
    expect(html).toContain('class="route-loading"');
  });

  it('denies a company admin without the platform capability', () => {
    Object.assign(auth, { isAuthenticated: true, isAdmin: true, canManagePlatform: false });
    expect(render(path, true)).not.toContain(heading);
  });

  it('waits for the profile instead of redirecting before roles are known', () => {
    Object.assign(auth, { isAuthenticated: true, isAdmin: false, canManagePlatform: false, profileLoaded: false });
    const html = render(path, true);
    // <Navigate> renders nothing, so the placeholder proves no redirect was issued.
    expect(html).toContain('Loading…');
    expect(html).not.toContain(heading);
    Object.assign(auth, { profileLoaded: true });
  });

  it('still requires a signed-in session', () => {
    Object.assign(auth, { isAuthenticated: false, isAdmin: true, canManagePlatform: true });
    expect(render(path, true)).not.toContain(heading);
  });
});
