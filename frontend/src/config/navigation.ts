import {
  AlarmClock,
  BellRing,
  BookOpen,
  BookUser,
  Boxes,
  Building2,
  CalendarClock,
  ChartColumn,
  ClipboardList,
  Clock3,
  DatabaseBackup,
  Factory,
  FileCheck2,
  FileMinus2,
  FileSignature,
  FileText,
  KeyRound,
  Keyboard,
  Palette,
  Plug,
  LayoutDashboard,
  LayoutList,
  History,
  Mail,
  MailCheck,
  Package,
  Percent,
  ReceiptText,
  Settings,
  Settings2,
  ShieldCheck,
  ShoppingCart,
  Truck,
  Users,
  Wallet,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { ActionKey } from '../utils/shortcutDefaults';

/**
 * Single source of truth for navigation.
 *
 * Sidebar links, document titles, and keyboard-shortcut nav targets all derive
 * from the tables below. Before this existed the three lived in three files and
 * had already drifted — /produce-items and /email-history had no title at all,
 * and '/' was "Dashboard" in the title bar but "Overview" in the sidebar.
 *
 * The shape is deliberately two-level. A flat list had grown to 22 links in six
 * groups, which is more than a rail can be scanned for, so:
 *
 *   - PRIMARY_NAV is at most a handful of rows: a few plain links plus sections
 *     that disclose their children (the sidebar opens one section at a time).
 *   - SETTINGS_GROUPS is everything a user touches once a quarter. Those pages
 *     left the rail entirely and live behind a single /settings entry with
 *     their own sub-navigation.
 *   - HIDDEN_ROUTES is routed-but-unlinked: titled, shortcut-able, never drawn.
 *
 * Routes and guards deliberately stay in App.tsx: it composes four guards in
 * five different combinations, which costs more to express as data than it
 * saves. `adminOnly` here therefore duplicates <AdminOnly> there — it only
 * controls whether a link is *shown*; the route guard remains authoritative.
 */

export type NavLeaf = {
  to: string;
  /** Sidebar label. */
  label: string;
  /** document.title, when it should differ from the sidebar label. */
  title?: string;
  icon: LucideIcon;
  /** NavLink `end` — needed by '/' and by any item with routed children. */
  end?: boolean;
  /** Hide the link from non-admins. Visibility only; see file header. */
  adminOnly?: boolean;
  /**
   * Hide the link unless the user runs the platform (`canManagePlatform`).
   * For surfaces the backend gates with require_platform_admin: in shared
   * hosting this capability is independent of the active company's admin role.
   */
  platformOnly?: boolean;
  /** Hide the link unless the active company has TCS switched on (`enable_tcs`). */
  tcsOnly?: boolean;
  shortcutAction?: ActionKey;
  /** Child paths that share this item's identity for titling purposes. */
  alsoTitles?: { path: string; title: string }[];
  /** One line of copy. Rendered on the settings overview cards. */
  description?: string;
};

/** A top-level rail row: either a leaf link, or a section that discloses one. */
export type NavEntry =
  | ({ kind: 'link' } & NavLeaf)
  | {
      kind: 'section';
      id: string;
      label: string;
      icon: LucideIcon;
      children: NavLeaf[];
    };

export type SettingsGroup = {
  id: string;
  label: string;
  items: NavLeaf[];
};

export const SETTINGS_ROOT = '/settings';

export const PRIMARY_NAV: NavEntry[] = [
  {
    kind: 'link',
    to: '/',
    label: 'Overview',
    title: 'Dashboard',
    icon: LayoutDashboard,
    end: true,
    shortcutAction: 'go_dashboard',
  },
  {
    kind: 'link',
    to: '/ledgers',
    label: 'Customers & Suppliers',
    icon: BookUser,
    shortcutAction: 'go_ledgers',
  },
  {
    kind: 'section',
    id: 'sales',
    label: 'Sales',
    icon: ReceiptText,
    children: [
      { to: '/invoices', label: 'Invoice composer', icon: FileText, shortcutAction: 'go_invoices' },
      {
        to: '/invoices-view',
        label: 'Invoice Feed',
        title: 'Advanced Invoice View',
        icon: LayoutList,
      },
      {
        to: '/quotations',
        label: 'Quotations',
        icon: FileSignature,
        shortcutAction: 'go_quotations',
        alsoTitles: [{ path: '/quotations/new', title: 'New Quotation' }],
      },
      {
        to: '/proforma-invoices',
        label: 'Proforma Invoices',
        title: 'Proforma Invoices',
        icon: FileText,
        alsoTitles: [{ path: '/proforma-invoices/new', title: 'New Proforma Invoice' }],
      },
      {
        to: '/delivery-challans',
        label: 'Delivery Challans',
        icon: Truck,
        alsoTitles: [{ path: '/delivery-challans/new', title: 'New Delivery Challan' }],
      },
      { to: '/invoice-dues', label: 'Invoice Dues', icon: AlarmClock, shortcutAction: 'go_invoice_dues' },
      { to: '/credit-notes', label: 'Credit Notes', title: 'Credit Notes', icon: FileMinus2, shortcutAction: 'go_credit_notes' },
    ],
  },
  {
    kind: 'section',
    id: 'purchase',
    label: 'Purchases',
    icon: ShoppingCart,
    children: [
      { to: '/purchase-compose', label: 'Purchase Compose', title: 'Purchase Compose', icon: FileText },
      { to: '/purchase-view', label: 'Purchase Feed', title: 'Purchase Feed', icon: LayoutList },
      { to: '/purchase-orders', label: 'Purchase Order', title: 'Purchase Orders', icon: ClipboardList },
      { to: '/payables', label: 'Payable & Due', title: 'Supplier Payables', icon: AlarmClock },
      { to: '/debit-notes', label: 'Debit Notes', title: 'Debit Notes', icon: FileMinus2 },
    ],
  },
  {
    kind: 'section',
    id: 'job-sheets',
    label: 'Job Sheets',
    icon: Wrench,
    children: [
      { to: '/job-sheets', end: true, label: 'All Job Sheets', title: 'Repair Job Sheets', icon: Wrench },
      { to: '/job-sheets/received', label: 'Received', title: 'Received Job Sheets', icon: ClipboardList },
      { to: '/job-sheets/diagnosing', label: 'Diagnosing', title: 'Diagnosing Job Sheets', icon: Clock3 },
      { to: '/job-sheets/waiting_parts', label: 'Waiting Parts', title: 'Waiting Parts Job Sheets', icon: Package },
      { to: '/job-sheets/repaired', label: 'Repaired & Ready', title: 'Repaired Job Sheets', icon: FileCheck2 },
      { to: '/job-sheets/delivered', label: 'Delivered', title: 'Delivered Job Sheets', icon: ReceiptText },
    ],
  },
  {
    kind: 'section',
    id: 'amc-reminders',
    label: 'AMC & Reminders',
    icon: BellRing,
    children: [
      { to: '/reminders', end: true, label: 'Due Queue', title: 'Payment Reminders & AMC', icon: BellRing },
      { to: '/amc', label: 'AMC Contracts', title: 'AMC Contracts & Visits', icon: CalendarClock },
      { to: '/reminders/settings', label: 'Schedule & Logs', title: 'Reminder Schedule & Logs', icon: Settings2 },
    ],
  },
  {
    kind: 'section',
    id: 'catalogue',
    label: 'Catalogue / Items',
    icon: Boxes,
    children: [
      { to: '/catalogue', label: 'Products & Stock', icon: Package, shortcutAction: 'go_products' },
      { to: '/produce-items', label: 'Produce Items', icon: Factory },
    ],
  },
  {
    kind: 'section',
    id: 'accounting',
    label: 'Accounting',
    icon: Wallet,
    children: [
      { to: '/accounting', end: true, label: 'Overview & P&L', title: 'Accounting Overview & P&L', icon: ChartColumn },
      { to: '/accounting/payments', label: 'Payments & Receipts', title: 'Payments & Receipts Register', icon: ReceiptText },
      { to: '/accounting/journal', label: 'Journal & Contra', title: 'Journal & Contra Entries', icon: BookOpen },
      { to: '/accounting/trial-balance', label: 'Trial Balance', title: 'Trial Balance', icon: ClipboardList },
      { to: '/accounting/balance-sheet', label: 'Balance Sheet', title: 'Balance Sheet', icon: FileCheck2 },
      { to: '/accounting/party-ledgers', label: 'Party Ledgers', title: 'Party Ledgers', icon: BookUser },
      {
        to: '/accounting/cash-bank',
        label: 'Cash & Bank',
        title: 'Cash, Bank & Reconcile',
        icon: Wallet,
        alsoTitles: [
          { path: '/cash-bank', title: 'Cash & Bank' },
          { path: '/cash-bank/accounts', title: 'Bank Accounts' },
        ],
      },
      { to: '/accounting/expenses', label: 'Expenses', title: 'Expense & Overhead Tracker', icon: ReceiptText },
    ],
  },
  {
    kind: 'section',
    id: 'reports',
    label: 'Reports',
    icon: ChartColumn,
    children: [
      { to: '/analytics', label: 'Analytics', icon: ChartColumn, shortcutAction: 'open_reports' },
      { to: '/day-book', label: 'Day Book', icon: BookOpen, shortcutAction: 'go_day_book' },
      { to: '/tax-ledger', label: 'Tax Ledger', icon: Percent, shortcutAction: 'go_tax_ledger' },
      { to: '/gstr1', label: 'GSTR-1 Filing', icon: FileCheck2, shortcutAction: 'go_gstr1' },
      { to: '/gstr3b', label: 'GSTR-3B Worksheet', icon: ClipboardList, shortcutAction: 'go_gstr3b' },
      { to: '/gstr2b', label: 'GSTR-2B / ITC', title: 'GSTR-2B / ITC Reconciliation', icon: FileCheck2 },
      { to: '/tds', label: 'TDS', icon: Percent },
      { to: '/reports/tcs-collected', label: 'TCS Collected', icon: Percent, tcsOnly: true },
    ],
  },
];

/**
 * The one rail row for everything below. Pinned to the footer, not the nav.
 *
 * No `end`: the rail says which *area* you are in, so this stays lit on every
 * /settings/* page. It is the sub-nav's own "All settings" link that needs the
 * exact match, since that one is a sibling of the pages beside it.
 */
export const SETTINGS_ENTRY: NavLeaf = {
  to: SETTINGS_ROOT,
  label: 'Settings',
  icon: Settings,
};

export const SETTINGS_GROUPS: SettingsGroup[] = [
  {
    id: 'organisation',
    label: 'Organisation',
    items: [
      {
        to: '/settings/company',
        label: 'Company',
        title: 'Company Profile',
        icon: Building2,
        description: 'Legal name, GSTIN, address, logo, invoice series and default terms.',
      },
      {
        to: '/settings/users',
        label: 'Users & Permissions',
        title: 'Users & Permissions',
        icon: Users,
        adminOnly: true,
        description: 'Add or remove team members and manage module permissions.',
      },
      {
        to: '/settings/audit-log',
        label: 'Audit History',
        icon: History,
        adminOnly: true,
        description: 'Review invoice, payment, stock, product, and access changes made in this company.',
      },
    ],
  },
  {
    id: 'communication',
    label: 'Communication',
    items: [
      {
        to: '/settings/email',
        label: 'Email',
        title: 'Email Settings',
        icon: Mail,
        adminOnly: true,
        platformOnly: true,
        description: 'SMTP server, sender identity, and a send test before you rely on it.',
      },
      {
        to: '/settings/email-history',
        label: 'Email History',
        icon: MailCheck,
        adminOnly: true,
        description: 'Every message this instance has sent, with its delivery status.',
      },
    ],
  },
  {
    id: 'account',
    label: 'Your account',
    items: [
      {
        to: '/settings/security',
        label: 'Security',
        title: 'Security',
        icon: ShieldCheck,
        description: 'Change the password you sign in with.',
      },
      {
        to: '/settings/shortcuts',
        label: 'Keyboard Shortcuts',
        icon: Keyboard,
        description: 'Rebind the shortcuts you reach for most, or reset them all.',
      },
      {
        to: '/settings/appearance',
        label: 'Appearance',
        icon: Palette,
        description: 'Follow your device, or always use the light or dark theme.',
      },
    ],
  },
  {
    id: 'data',
    label: 'Data & access',
    items: [
      {
        to: '/settings/api-keys',
        label: 'API Keys',
        icon: KeyRound,
        adminOnly: true,
        description: 'Long-lived keys for the MCP server and other integrations.',
      },
      {
        // No `adminOnly`: a grant belongs to the user who consented to it, and
        // every user needs to be able to cut off their own connectors. See the
        // file header — this controls the link only; App.tsx guards the route.
        to: '/settings/connected-apps',
        label: 'Connected Apps',
        icon: Plug,
        description: 'Assistants and apps you have connected, and the access each one holds.',
      },
      {
        to: '/settings/backups',
        label: 'Backups',
        title: 'Database Backups',
        icon: DatabaseBackup,
        adminOnly: true,
        platformOnly: true,
        description: 'Take a snapshot of the database, or restore one you took earlier.',
      },
      {
        to: '/settings/import-export',
        label: 'CSV Import / Export',
        title: 'Unified CSV Import & Export',
        icon: FileText,
        adminOnly: true,
        description: 'Import or export customers, suppliers, and items from one CSV template.',
      },
      {
        to: '/settings/database',
        label: 'BYO Database',
        icon: DatabaseBackup,
        adminOnly: true,
        description: 'Connect your own Neon or Supabase PostgreSQL database (Enterprise).',
      },
      {
        to: '/settings/storage',
        label: 'BYO R2 / B2 Storage',
        icon: DatabaseBackup,
        adminOnly: true,
        description: 'Connect your own Cloudflare R2 or Backblaze B2 bucket (Enterprise).',
      },
      {
        to: '/settings/branches',
        label: 'Branches & Warehouses',
        icon: Building2,
        adminOnly: true,
        description: 'Manage multiple business branches, warehouses, and state GSTINs.',
      },
      {
        to: '/settings/enterprise',
        label: 'Enterprise Controls',
        title: 'Enterprise Controls, Security & Reconciliation',
        icon: ShieldCheck,
        adminOnly: true,
        description: 'Maker-Checker approvals, Bank/UPI reconciliation, 2FA/SSO, IRP/GSP, Stock Transfers & DR.',
      },
      {
        to: '/settings/billing',
        label: 'Plan & Billing',
        icon: FileText,
        adminOnly: true,
        description: 'View plan usage, upgrade via Razorpay or Stripe, and download payment receipts.',
      },
      {
        to: '/settings/whatsapp',
        label: 'WhatsApp QR',
        icon: Mail,
        adminOnly: true,
        description: 'Connect your WhatsApp Business number via Baileys QR (Pro & Enterprise).',
      },
      {
        to: '/settings/support',
        label: 'Help & Support',
        icon: Mail,
        description: 'Submit a support ticket and track replies from the GlyteTech team.',
      },
    ],
  },
];

/** Routed and titled, but never drawn in any navigation. */
export const HIDDEN_ROUTES: NavLeaf[] = [
  { to: '/ledgers/new', label: 'New Ledger', icon: BookUser, shortcutAction: 'new_customer' },
];

/**
 * Paths this app used to serve, and where they went. Rendered as redirects in
 * App.tsx so bookmarks, the marketplace's own deep links, and anything a user
 * pasted into a chat before the move all still land.
 */
export const LEGACY_REDIRECTS: Record<string, string> = {
  '/company': '/settings/company',
  '/smtp-settings': '/settings/email',
  '/email-history': '/settings/email-history',
  '/api-keys': '/settings/api-keys',
  '/backups': '/settings/backups',
  '/change-password': '/settings/security',
  '/shortcuts': '/settings/shortcuts',
};

/** Every registered item, including hidden and settings ones. */
export const NAV_ITEMS: NavLeaf[] = [
  ...PRIMARY_NAV.flatMap((entry) => (entry.kind === 'link' ? [entry] : entry.children)),
  SETTINGS_ENTRY,
  ...SETTINGS_GROUPS.flatMap((group) => group.items),
  ...HIDDEN_ROUTES,
];

/** Whether a nav item may be shown to a user with these capabilities. */
export function isNavItemVisible(item: NavLeaf, isAdmin: boolean, canManagePlatform: boolean, tcsEnabled = false): boolean {
  if (item.tcsOnly && !tcsEnabled) return false;
  if (item.platformOnly) return canManagePlatform;
  return !item.adminOnly || isAdmin;
}

/** PRIMARY_NAV with unauthorised items — and any section thereby emptied — dropped. */
export function visiblePrimaryNav(isAdmin: boolean, canManagePlatform = false, tcsEnabled = false): NavEntry[] {
  return PRIMARY_NAV.flatMap<NavEntry>((entry) => {
    if (entry.kind === 'link') {
      return isNavItemVisible(entry, isAdmin, canManagePlatform, tcsEnabled) ? [entry] : [];
    }
    const children = entry.children.filter((item) => isNavItemVisible(item, isAdmin, canManagePlatform, tcsEnabled));
    return children.length > 0 ? [{ ...entry, children }] : [];
  });
}

/** SETTINGS_GROUPS with unauthorised items — and any group thereby emptied — dropped. */
export function visibleSettingsGroups(
  isAdmin: boolean,
  canManagePlatform = false,
  canViewUsers = isAdmin,
): SettingsGroup[] {
  return SETTINGS_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => item.to === '/settings/users'
      ? isAdmin || canViewUsers
      : isNavItemVisible(item, isAdmin, canManagePlatform)),
  })).filter((group) => group.items.length > 0);
}

/**
 * Which rail section owns a path, so the sidebar can open it on arrival.
 *
 * Longest match wins: /marketplace/listings has to beat /marketplace, which is
 * a prefix of it. Returns null for the plain links and for /settings.
 */
export function sectionIdForPath(pathname: string, search = ''): string | null {
  let bestId: string | null = null;
  let bestLength = 0;
  const fullPath = `${pathname}${search}`;

  for (const entry of PRIMARY_NAV) {
    if (entry.kind !== 'section') continue;
    for (const child of entry.children) {
      const [childPath, childQuery] = child.to.split('?');
      if (childQuery && fullPath === child.to && child.to.length >= bestLength) {
        bestId = entry.id;
        bestLength = child.to.length;
        continue;
      }
      const matches = child.end
        ? pathname === childPath
        : pathname === childPath || pathname.startsWith(`${childPath}/`);
      if (matches && !childQuery && childPath.length >= bestLength) {
        bestId = entry.id;
        bestLength = childPath.length;
      }
      for (const also of child.alsoTitles ?? []) {
        const alsoMatches = pathname === also.path || pathname.startsWith(`${also.path}/`);
        if (alsoMatches && also.path.length >= bestLength) {
          bestId = entry.id;
          bestLength = also.path.length;
        }
      }
    }
  }

  return bestId;
}

/** Static path -> document title. Hidden and settings items are titled too. */
export const ROUTE_TITLES: Record<string, string> = NAV_ITEMS.reduce<Record<string, string>>(
  (titles, item) => {
    titles[item.to] = item.title ?? item.label;
    for (const child of item.alsoTitles ?? []) {
      titles[child.path] = child.title;
    }
    return titles;
  },
  {},
);

/** Titles for paths with params, which can't be keyed statically. */
const DYNAMIC_TITLES: { test: (pathname: string) => boolean; title: string }[] = [
  { test: (p) => /^\/delivery-challans\/\d+\/edit$/.test(p), title: 'Edit Delivery Challan' },
  { test: (p) => p.startsWith('/ledgers/') && p.endsWith('/edit'), title: 'Edit Ledger' },
  { test: (p) => p.startsWith('/ledgers/'), title: 'View Ledger' },
];

export const FALLBACK_TITLE = 'GlyteTech-ERP';

export function resolveDocumentTitle(pathname: string): string {
  // Exact registered paths win over the patterns, so /ledgers/new titles as
  // "New Ledger" rather than being caught by the /ledgers/:id rule.
  const exact = ROUTE_TITLES[pathname];
  if (exact) return exact;

  const dynamic = DYNAMIC_TITLES.find((entry) => entry.test(pathname));
  return dynamic ? dynamic.title : FALLBACK_TITLE;
}

/** Nav targets for the keyboard shortcut actions that navigate. */
export const NAV_SHORTCUTS: { action: ActionKey; to: string }[] = NAV_ITEMS.filter(
  (item): item is NavLeaf & { shortcutAction: ActionKey } => item.shortcutAction !== undefined,
).map((item) => ({ action: item.shortcutAction, to: item.to }));
