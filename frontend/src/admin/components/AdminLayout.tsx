import { type ReactNode, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Building2,
  CreditCard,
  Database,
  LayoutDashboard,
  LifeBuoy,
  Mail,
  Megaphone,
  Menu,
  MessageSquare,
  ScrollText,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { Link, NavLink } from 'react-router-dom';
import ThemeToggle from '../../components/ThemeToggle';
import { useAuth } from '../../context/AuthContext';
import '../admin.css';

interface AdminNavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  end?: boolean;
  permission?: string;
}

const ADMIN_NAV_GROUPS: Array<{ label: string; items: AdminNavItem[] }> = [
  {
    label: 'Platform',
    items: [
      { to: '/admin', label: 'Overview', icon: LayoutDashboard, end: true },
      { to: '/admin/health', label: 'System Health & DB', icon: Activity },
      { to: '/admin/audit-logs', label: 'Audit Log', icon: ScrollText, permission: 'audit' },
    ],
  },
  {
    label: 'Tenants & Growth',
    items: [
      { to: '/admin/tenants', label: 'Tenants & Plans', icon: Building2, permission: 'tenants:read' },
      { to: '/admin/billing', label: 'SaaS Billing', icon: CreditCard, permission: 'overview' },
      { to: '/admin/byo-db', label: 'BYO Databases', icon: Database, permission: 'tenants:byodb' },
    ],
  },
  {
    label: 'Access & Operations',
    items: [
      { to: '/admin/support', label: 'Support Tickets', icon: LifeBuoy, permission: 'tenants:read' },
      { to: '/admin/whatsapp', label: 'WhatsApp Gateway', icon: MessageSquare, permission: 'platform_settings' },
      { to: '/admin/team', label: 'Platform Team', icon: Users, permission: 'team' },
      { to: '/admin/broadcast', label: 'Broadcast & Maintenance', icon: Megaphone, permission: 'platform_settings' },
      { to: '/admin/mail', label: 'Platform Mail', icon: Mail, permission: 'mail' },
    ],
  },
];

export default function AdminLayout({ children }: { children: ReactNode }) {
  const { platformRole, platformPermissions, userEmail } = useAuth();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const canAccess = (perm?: string) => {
    if (!perm) return true;
    if (platformRole === 'super_admin') return true;
    return platformPermissions.includes(perm);
  };

  return (
    <div className="admin-shell">
      {drawerOpen && (
        <div
          className="admin-backdrop"
          onClick={() => setDrawerOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        className={`admin-sidebar${drawerOpen ? ' is-open' : ''}`}
        aria-label="Platform Admin Navigation"
      >
        <div className="admin-sidebar__top-row">
          <div className="admin-sidebar__brand">
            <div className="admin-sidebar__brand-icon">
              <ShieldCheck size={20} aria-hidden="true" />
            </div>
            <div>
              <strong>GlyteTech Console</strong>
              <span>SaaS Control Plane</span>
            </div>
          </div>
          <button
            type="button"
            className="button button--ghost button--small admin-sidebar__close"
            onClick={() => setDrawerOpen(false)}
            aria-label="Close admin menu"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <nav className="admin-sidebar__nav">
          {ADMIN_NAV_GROUPS.map((group) => {
            const visible = group.items.filter((item) => canAccess(item.permission));
            if (visible.length === 0) return null;
            return (
              <div key={group.label} className="admin-sidebar__group">
                <span className="admin-sidebar__group-label">{group.label}</span>
                {visible.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.end}
                      onClick={() => setDrawerOpen(false)}
                      className={({ isActive }) =>
                        `admin-sidebar__link${isActive ? ' is-active' : ''}`
                      }
                    >
                      <Icon size={16} aria-hidden="true" />
                      <span>{item.label}</span>
                    </NavLink>
                  );
                })}
              </div>
            );
          })}
        </nav>

        <div className="admin-sidebar__footer">
          <Link to="/" className="admin-sidebar__back">
            <ArrowLeft size={15} aria-hidden="true" />
            <span>Back to ERP App</span>
          </Link>
        </div>
      </aside>

      <div className="admin-main">
        <header className="admin-topbar">
          <div className="admin-topbar__left">
            <button
              type="button"
              className="button button--ghost button--small admin-topbar__menu-btn"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open admin navigation"
            >
              <Menu size={18} aria-hidden="true" />
            </button>
            <div className="admin-topbar__meta">
              <span className="status-pill status-pill--accent">
                {(platformRole || 'super_admin').replace('_', ' ').toUpperCase()}
              </span>
              <span className="table-subtext">{userEmail}</span>
            </div>
          </div>
          <div className="admin-topbar__actions">
            <ThemeToggle />
          </div>
        </header>
        <main className="admin-content">{children}</main>
      </div>
    </div>
  );
}
