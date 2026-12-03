import { isAnalyticsReady, posthog } from './analytics';

/** A reload within this many ms of the last automatic one is not repeated. */
export const RELOAD_GUARD_MS = 10_000;

const STORAGE_KEY = 'si:chunk-reload-at';

/**
 * Whether a missing page file should reload the tab. False when the last
 * automatic reload was under 10 seconds ago, so a file that is really gone
 * can never cause a reload loop.
 */
export function shouldReload(lastReloadAt: number | null, now: number): boolean {
  if (lastReloadAt === null || !Number.isFinite(lastReloadAt)) {
    return true;
  }
  return now - lastReloadAt >= RELOAD_GUARD_MS;
}

/**
 * True for the errors a browser raises when a lazily loaded page's file no
 * longer exists on the server (Chrome, Firefox and Safari word it differently).
 */
export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const name = error instanceof Error ? error.name : '';
  return (
    name === 'ChunkLoadError' ||
    /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS/i.test(
      message,
    )
  );
}

function readLastReload(): number | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (raw === null) {
      return null;
    }
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

function writeLastReload(now: number) {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, String(now));
  } catch {
    // Storage blocked: the reload still happens once; the next failure shows the card
    // only if storage works, so without it we accept one extra reload per failure.
  }
}

/** Keeps a chunk error visible in PostHog; a handled error no longer reaches its automatic capture. */
export function reportError(error: unknown) {
  if (isAnalyticsReady()) {
    posthog.captureException(error);
  }
}

/**
 * Forces the browser to bypass disk-cached index.html before reloading so a
 * stale SPA HTML entry never loops on missing chunks after a deploy.
 */
export async function hardReloadPage() {
  try {
    await fetch(window.location.href, { cache: 'reload', credentials: 'same-origin' });
  } catch {
    // Offline or blocked: still fall back to a standard reload below.
  }
  window.location.reload();
}

/**
 * Listens for Vite's `vite:preloadError`. Reloads once so the user lands on the
 * page they tapped; if a reload just happened, leaves the error to the page
 * error boundary instead.
 */
export function installPreloadErrorHandler() {
  window.addEventListener('vite:preloadError', (event) => {
    // Offline, a reload would only show the browser's own offline page, so the card is better.
    if (navigator.onLine === false || !shouldReload(readLastReload(), Date.now())) {
      // Do not preventDefault: Vite then rethrows, and the boundary shows the card
      // and reports the error (reporting here too would count it twice).
      return;
    }
    // The reload hides the error from PostHog's automatic capture, so report it first.
    reportError((event as Event & { payload?: unknown }).payload ?? new Error('vite:preloadError'));
    event.preventDefault();
    writeLastReload(Date.now());
    void hardReloadPage();
  });
}
