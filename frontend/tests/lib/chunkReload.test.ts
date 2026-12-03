import { describe, expect, it } from 'vitest';
import { isChunkLoadError, shouldReload } from '../../src/lib/chunkReload';

describe('shouldReload', () => {
  it('reloads when there was no earlier automatic reload', () => {
    expect(shouldReload(null, 1_000_000)).toBe(true);
  });
  it('does not reload again within 10 seconds', () => {
    expect(shouldReload(1_000_000, 1_000_000)).toBe(false);
    expect(shouldReload(1_000_000, 1_009_999)).toBe(false);
  });
  it('reloads again once 10 seconds have passed', () => {
    expect(shouldReload(1_000_000, 1_010_000)).toBe(true);
  });
  it('treats an unreadable timestamp as no earlier reload', () => {
    expect(shouldReload(Number.NaN, 5)).toBe(true);
  });
});

describe('isChunkLoadError', () => {
  it('recognises the browser messages for a missing page file', () => {
    expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://x/a.js'))).toBe(true);
    expect(isChunkLoadError(new TypeError('error loading dynamically imported module'))).toBe(true);
    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true);
  });
  it('ignores other errors', () => {
    expect(isChunkLoadError(new Error('x is undefined'))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
  });
});
