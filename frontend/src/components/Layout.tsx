import { useCallback, useEffect, useState } from 'react';
import { CircleHelp, Search } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { NAV_SHORTCUTS, resolveDocumentTitle } from '../config/navigation';
import { useShortcuts } from '../context/ShortcutsContext';
import { useEscapeClose } from '../hooks/useEscapeClose';
import { isCheatSheetKey } from '../utils/keyboard';
import { useSidebarStore } from '../store/useSidebarStore';
import Sidebar from './Sidebar';
import CommandPalette from './CommandPalette';
import FirstInvoiceTourCoach from './FirstInvoiceTourCoach';
import InvoiceCancelDialog from './InvoiceCancelDialog';
import PageErrorBoundary from './PageErrorBoundary';
import ShortcutCheatSheet from './ShortcutCheatSheet';
import ThemeToggle from './ThemeToggle';
import { GUIDE_URL } from './SetupLayout';
import UpdateAvailableToast from './UpdateAvailableToast';

export default function Layout({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const { registerAction, shortcutsMap } = useShortcuts();
  const navigate = useNavigate();
  const collapsed = useSidebarStore((state) => state.collapsed);

  // The mobile drawer is ephemeral; only the desktop rail persists.
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const closeSidebar = useCallback(() => setSidebarOpen(false), []);
  useEscapeClose(closeSidebar);

  useEffect(() => {
    const cleanups = NAV_SHORTCUTS.map(({ action, to }) =>
      registerAction(action, () => navigate(to)),
    );
    return () => cleanups.forEach(fn => fn());
  }, [registerAction, navigate]);

  const [cheatSheetOpen, setCheatSheetOpen] = useState(false);
  const closeCheatSheet = useCallback(() => setCheatSheetOpen(false), []);
  const [cmdkOpen, setCmdkOpen] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdkOpen((open) => !open);
        return;
      }
      if (e.defaultPrevented || !isCheatSheetKey(e, Object.values(shortcutsMap))) return;
      // A dialog that is already open keeps the keyboard; this one included.
      if (document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      setCheatSheetOpen(true);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [shortcutsMap]);

  useEffect(() => {
    document.title = `${resolveDocumentTitle(location.pathname)} | GlyteTech-POS`;
  }, [location.pathname]);

  return (
    <div className={`app-shell${collapsed ? ' app-shell--rail' : ''}`}>
      <div className="app-shell__sidebar">
        <Sidebar isOpen={sidebarOpen} onClose={closeSidebar} onOpen={() => setSidebarOpen(true)} />
      </div>
      {sidebarOpen && (
        <div
          className="sidebar-backdrop"
          onClick={closeSidebar}
          aria-hidden="true"
        />
      )}
      <div className="app-shell__main">
        <div className="app-shell__backdrop app-shell__backdrop--left" />
        <div className="app-shell__backdrop app-shell__backdrop--right" />
        <header className="page-header">
          <button
            className="sidebar-toggle"
            onClick={() => setSidebarOpen(true)}
            aria-label="Open navigation"
          >
            <span className="sidebar-toggle__bar" />
            <span className="sidebar-toggle__bar" />
            <span className="sidebar-toggle__bar" />
          </button>
          <button
            type="button"
            className="page-header__shortcut-hint"
            onClick={() => setCmdkOpen(true)}
            title="Open Command Palette (⌘K / Ctrl+K)"
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', whiteSpace: 'nowrap' }}
          >
            <Search size={13} aria-hidden="true" /> Search <kbd>⌘K</kbd>
          </button>
          <button
            type="button"
            className="page-header__shortcut-hint"
            onClick={() => setCheatSheetOpen(true)}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', whiteSpace: 'nowrap' }}
          >
            Press <kbd>?</kbd> for shortcuts
          </button>
          <a
            className="button button--ghost button--small page-header__help"
            href={GUIDE_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open the user guide"
            title="Open the user guide"
          >
            <CircleHelp size={16} aria-hidden="true" />
            <span className="page-header__help-label">Help</span>
          </a>
          <ThemeToggle />
        </header>

        <main className="page-frame">
          <PageErrorBoundary key={location.pathname}>{children}</PageErrorBoundary>
        </main>
      </div>
      {cheatSheetOpen && <ShortcutCheatSheet onClose={closeCheatSheet} />}
      <CommandPalette open={cmdkOpen} onClose={() => setCmdkOpen(false)} />
      <InvoiceCancelDialog />
      <UpdateAvailableToast />
      <FirstInvoiceTourCoach />
    </div>
  );
}
