import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ACTION_KEYS, ACTION_LABELS, DEFAULT_SHORTCUTS, type ActionKey } from '../../src/utils/shortcutDefaults';
import ShortcutCheatSheet from '../../src/components/ShortcutCheatSheet';

// The user has moved two actions off their defaults.
const custom: Partial<Record<ActionKey, string>> = {
  go_invoices: 'Ctrl+Shift+I',
  save_invoice: 'Alt+Enter',
};

vi.mock('../../src/context/ShortcutsContext', () => ({
  useShortcuts: () => ({
    shortcutFor: (key: ActionKey) => custom[key] ?? DEFAULT_SHORTCUTS[key],
  }),
}));

function render() {
  return renderToStaticMarkup(
    <MemoryRouter>
      <ShortcutCheatSheet onClose={() => {}} />
    </MemoryRouter>,
  );
}

function keyFor(html: string, label: string) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/&/g, '&amp;');
  return html.match(new RegExp(`<dt>${escaped}</dt><dd><kbd>([^<]*)</kbd></dd>`))?.[1];
}

function onPlatform(platform: string) {
  vi.stubGlobal('navigator', { ...globalThis.navigator, platform, userAgent: '', userAgentData: undefined });
}

describe('ShortcutCheatSheet', () => {
  // Node reports the host's platform, so pin it: the keys read differently on a Mac.
  beforeEach(() => onPlatform('Win32'));
  afterEach(() => vi.unstubAllGlobals());

  test('is a modal dialog named by its heading', () => {
    const html = render();

    expect(html).toMatch(/role="dialog"[^>]*aria-modal="true"[^>]*aria-labelledby="shortcut-cheat-sheet-title"/);
    expect(html).toContain('<h2 id="shortcut-cheat-sheet-title" class="nav-panel__title">Keyboard shortcuts</h2>');
    expect(html).toContain('aria-label="Close keyboard shortcuts"');
  });

  test('lists every action once', () => {
    const html = render();

    expect(html.match(/<dt>/g)).toHaveLength(ACTION_KEYS.length);
    for (const key of ACTION_KEYS) {
      expect(keyFor(html, ACTION_LABELS[key])).toBeDefined();
    }
  });

  test("shows the user's own keys where they changed them, and defaults elsewhere", () => {
    const html = render();

    expect(keyFor(html, 'Go to Invoice composer')).toBe('Ctrl+Shift+I');
    expect(keyFor(html, 'Save Invoice')).toBe('Alt+Enter');
    expect(keyFor(html, 'New Invoice')).toBe(DEFAULT_SHORTCUTS.create_invoice);
    expect(html).not.toContain(`<kbd>${DEFAULT_SHORTCUTS.go_invoices}</kbd>`);
  });

  test('shows Mac symbols on a Mac, where Option and ⌘ stand in for Alt and Ctrl', () => {
    onPlatform('MacIntel');
    const html = render();

    expect(keyFor(html, 'Go to Ledgers')).toBe('⌥L');
    expect(keyFor(html, 'New Customer')).toBe('⇧⌘C');
    expect(keyFor(html, 'Go to Invoice composer')).toBe('⇧⌘I');
  });

  test('links to the Keyboard Shortcuts page for changing them', () => {
    expect(render()).toContain('href="/settings/shortcuts"');
  });
});
