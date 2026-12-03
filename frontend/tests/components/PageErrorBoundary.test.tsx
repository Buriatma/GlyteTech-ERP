import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import PageErrorBoundary, { PageErrorCard, pageErrorKind } from '../../src/components/PageErrorBoundary';

function card(kind: Parameters<typeof PageErrorCard>[0]['kind']) {
  return renderToStaticMarkup(
    <MemoryRouter>
      <PageErrorCard kind={kind} />
    </MemoryRouter>,
  );
}

describe('PageErrorCard', () => {
  it('says the app was updated for a chunk error', () => {
    const html = card('chunk');
    expect(html).toContain("This page didn&#x27;t load");
    expect(html).toContain('GlyteTech-ERP was updated while this tab was open. Reload to get the new version. Your saved bills are safe.');
    expect(html).toContain('button button--primary');
    expect(html).toContain('Reload page');
    expect(html).toContain('button button--ghost');
    expect(html).toContain('Go to dashboard');
  });
  it('says the user is offline', () => {
    expect(card('offline')).toContain('You seem to be offline. Check your internet, then reload.');
  });
  it('uses the generic words for any other error', () => {
    const html = card('other');
    expect(html).toContain('Something went wrong on this page');
    expect(html).toContain('Reload to try again. Your saved bills are safe.');
  });
});

describe('pageErrorKind', () => {
  const chunk = new TypeError('Failed to fetch dynamically imported module: /a.js');
  it('picks the card for the error and connection', () => {
    expect(pageErrorKind(chunk, true)).toBe('chunk');
    expect(pageErrorKind(chunk, false)).toBe('offline');
    expect(pageErrorKind(new Error('boom'), false)).toBe('other');
  });
});

describe('PageErrorBoundary', () => {
  it('renders its children when nothing failed', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <PageErrorBoundary>
          <p>page body</p>
        </PageErrorBoundary>
      </MemoryRouter>,
    );
    expect(html).toContain('page body');
  });
});
