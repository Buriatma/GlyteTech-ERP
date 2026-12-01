import { describe, expect, it } from 'vitest';
import { shouldScrollToTop } from './scrollToTop';

const at = (pathname: string, hash = '') => ({ pathname, hash });

describe('shouldScrollToTop', () => {
  it('scrolls to the top for a new pathname reached by a link or navigate()', () => {
    expect(shouldScrollToTop('/invoices-view', at('/invoices'), 'PUSH')).toBe(true);
    expect(shouldScrollToTop('/invoices-view', at('/customers'), 'REPLACE')).toBe(true);
  });

  it('stays put when only the search changes on the same pathname', () => {
    expect(shouldScrollToTop('/invoices-view', at('/invoices-view'), 'PUSH')).toBe(false);
    expect(shouldScrollToTop('/invoices-view', at('/invoices-view'), 'REPLACE')).toBe(false);
  });

  it('leaves a #hash to scroll to its own anchor', () => {
    expect(shouldScrollToTop('/invoices', at('/invoices-view', '#bills-due-to-repeat'), 'PUSH')).toBe(false);
  });

  it('leaves Back and Forward to the browser', () => {
    expect(shouldScrollToTop('/invoices', at('/invoices-view'), 'POP')).toBe(false);
  });

  it('does nothing on the first render', () => {
    expect(shouldScrollToTop(null, at('/invoices'), 'POP')).toBe(false);
    expect(shouldScrollToTop(null, at('/invoices'), 'PUSH')).toBe(false);
  });
});
