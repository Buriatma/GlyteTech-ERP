/**
 * Whether a route change should start the new page at the top.
 *
 * BrowserRouter keeps window.scrollY across route changes, so on a phone a page opened from a scrolled
 * list started near the bottom (the composer opened at its totals, with the Customer box off screen).
 * A new pathname reached by a link or navigate() goes to the top. A search-only change (filters, tabs)
 * stays put, a #hash lets the page scroll to its own anchor, and Back/Forward (POP) is left to the
 * browser so a list keeps its place. The first render (no previous pathname) is left alone too.
 */
export function shouldScrollToTop(
  prevPathname: string | null,
  location: { pathname: string; hash: string },
  navigationType: 'POP' | 'PUSH' | 'REPLACE',
): boolean {
  if (prevPathname === null) return false;
  if (navigationType === 'POP') return false;
  if (location.hash) return false;
  return location.pathname !== prevPathname;
}
