import { useCallback, useEffect, useState } from 'react';
import { FileText, LayoutDashboard, Menu, Search, Wallet, Wrench } from 'lucide-react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { NAV_SHORTCUTS, resolveDocumentTitle } from '../config/navigation';
import { useShortcuts } from '../context/ShortcutsContext';
import { useEscapeClose } from '../hooks/useEscapeClose';
import { isCheatSheetKey } from '../utils/keyboard';
import { useSidebarStore } from '../store/useSidebarStore';
import { useInvoiceComposerStore } from '../store/useInvoiceComposerStore';
import Sidebar from './Sidebar';
import CommandPalette from './CommandPalette';
import FirstInvoiceTourCoach from './FirstInvoiceTourCoach';
import InvoiceCancelDialog from './InvoiceCancelDialog';
import PageErrorBoundary from './PageErrorBoundary';
import ShortcutCheatSheet from './ShortcutCheatSheet';
import ThemeToggle from './ThemeToggle';
import UpdateAvailableToast from './UpdateAvailableToast';
import NotificationCenter from './NotificationCenter';
import PlatformNoticeBanner from './PlatformNoticeBanner';
import ProfileMenu from './ProfileMenu';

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
      // TallyPrime global voucher shortcuts (F4-F9 & Alt+C)
      if (!e.ctrlKey && !e.metaKey && !e.shiftKey) {
        if (e.altKey && e.key.toLowerCase() === 'c') {
          e.preventDefault();
          if (location.pathname.startsWith('/invoices')) {
            useInvoiceComposerStore.getState().openLedgerCreateModal();
          } else {
            navigate('/ledgers/new');
          }
          return;
        }
        if (!e.altKey) {
          const tallyRoutes: Record<string, string> = {
            F4: '/accounting/journal?entry_type=contra',
            F5: '/accounting/payments?action=payment',
            F6: '/accounting/payments?action=receipt',
            F7: '/accounting/journal?entry_type=journal',
            F8: '/invoices',
            F9: '/purchase-compose',
          };
          const target = tallyRoutes[e.key];
          if (target) {
            e.preventDefault();
            navigate(target);
            return;
          }
        }
      }
      if (e.defaultPrevented || !isCheatSheetKey(e, Object.values(shortcutsMap))) return;
      // A dialog that is already open keeps the keyboard; this one included.
      if (document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      setCheatSheetOpen(true);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [shortcutsMap, location.pathname, navigate]);

  const pageTitle = resolveDocumentTitle(location.pathname);

  useEffect(() => {
    document.title = `${pageTitle} | GlyteTech-ERP`;
  }, [pageTitle]);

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
            type="button"
            className="sidebar-toggle"
            onClick={() => setSidebarOpen(true)}
            aria-label="Open navigation"
          >
            <span className="sidebar-toggle__bar" />
            <span className="sidebar-toggle__bar" />
            <span className="sidebar-toggle__bar" />
          </button>
          <ProfileMenu />
          <span className="page-header__mobile-title" aria-hidden="true">{pageTitle}</span>
          <button
            type="button"
            className="page-header__search-trigger"
            onClick={() => setCmdkOpen(true)}
            title="Open Command Palette (⌘K / Ctrl+K)"
            aria-label="Search"
          >
            <Search size={16} aria-hidden="true" />
            <span className="page-header__search-label">Search</span>
            <kbd className="page-header__search-kbd">⌘K</kbd>
          </button>
          <button
            type="button"
            className="page-header__keyboard-hint"
            onClick={() => setCheatSheetOpen(true)}
          >
            Press <kbd>?</kbd> for shortcuts
          </button>
          <NotificationCenter />
          <ThemeToggle />
        </header>

        <PlatformNoticeBanner />
        <main className="page-frame">
          <PageErrorBoundary key={location.pathname}>{children}</PageErrorBoundary>
        </main>
        <nav className="mobile-bottom-nav" aria-label="Mobile quick navigation">
          <NavLink to="/" end className={({ isActive }) => `mobile-bottom-nav__item${isActive ? ' is-active' : ''}`}>
            <LayoutDashboard size={19} aria-hidden="true" />
            <span>Home</span>
          </NavLink>
          <NavLink to="/invoices" className={({ isActive }) => `mobile-bottom-nav__item${isActive ? ' is-active' : ''}`}>
            <FileText size={19} aria-hidden="true" />
            <span>Invoices</span>
          </NavLink>
          <NavLink to="/job-sheets" className={({ isActive }) => `mobile-bottom-nav__item${isActive ? ' is-active' : ''}`}>
            <Wrench size={19} aria-hidden="true" />
            <span>Repairs</span>
          </NavLink>
          <NavLink to="/accounting" className={({ isActive }) => `mobile-bottom-nav__item${isActive ? ' is-active' : ''}`}>
            <Wallet size={19} aria-hidden="true" />
            <span>Books</span>
          </NavLink>
          <button type="button" className="mobile-bottom-nav__item" onClick={() => setSidebarOpen(true)}>
            <Menu size={19} aria-hidden="true" />
            <span>Menu</span>
          </button>
        </nav>
      </div>
      {cheatSheetOpen && <ShortcutCheatSheet onClose={closeCheatSheet} />}
      <CommandPalette open={cmdkOpen} onClose={() => setCmdkOpen(false)} />
      <InvoiceCancelDialog />
      <UpdateAvailableToast />
      <FirstInvoiceTourCoach />
    </div>
  );
}
