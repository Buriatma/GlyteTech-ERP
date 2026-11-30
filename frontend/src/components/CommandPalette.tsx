import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, FileText, Plus, Search, UserCheck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import api from '../api/client';
import { visiblePrimaryNav, visibleSettingsGroups } from '../config/navigation';
import { useAuth } from '../context/AuthContext';

interface CommandItem {
  id: string;
  label: string;
  subtitle?: string;
  group: 'Quick Actions' | 'Pages' | 'Customers & Ledgers' | 'Invoices';
  to: string;
  kind: 'action' | 'page' | 'ledger' | 'invoice';
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

const QUICK_ACTIONS: CommandItem[] = [
  { id: 'act-new-inv', label: 'New Invoice', subtitle: 'Create a GST sales or purchase invoice', group: 'Quick Actions', to: '/invoices', kind: 'action' },
  { id: 'act-new-quote', label: 'New Quotation', subtitle: 'Create a customer estimate or quote', group: 'Quick Actions', to: '/quotations/new', kind: 'action' },
  { id: 'act-rec-pay', label: 'Record Payment', subtitle: 'Log a customer receipt or supplier payment', group: 'Quick Actions', to: '/payments', kind: 'action' },
  { id: 'act-new-cn', label: 'New Credit / Debit Note', subtitle: 'Issue a return or adjustment note', group: 'Quick Actions', to: '/credit-notes/new', kind: 'action' },
];

export default function CommandPalette({ open, onClose }: CommandPaletteProps) {
  const navigate = useNavigate();
  const { isAdmin, canManagePlatform } = useAuth();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [remoteItems, setRemoteItems] = useState<CommandItem[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  const pageItems = useMemo<CommandItem[]>(() => {
    const items: CommandItem[] = [];
    for (const entry of visiblePrimaryNav(isAdmin)) {
      if (entry.kind === 'link') {
        items.push({ id: `nav-${entry.to}`, label: entry.title || entry.label, group: 'Pages', to: entry.to, kind: 'page' });
      } else {
        for (const child of entry.children) {
          items.push({ id: `nav-${child.to}`, label: child.title || child.label, subtitle: entry.label, group: 'Pages', to: child.to, kind: 'page' });
        }
      }
    }
    for (const grp of visibleSettingsGroups(isAdmin, canManagePlatform)) {
      for (const item of grp.items) {
        items.push({ id: `set-${item.to}`, label: item.title || item.label, subtitle: `Settings · ${grp.label}`, group: 'Pages', to: item.to, kind: 'page' });
      }
    }
    return items;
  }, [isAdmin, canManagePlatform]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setRemoteItems([]);
      setActiveIndex(0);
      return;
    }
    setTimeout(() => inputRef.current?.focus(), 10);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (q.length < 2) {
      setRemoteItems([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const [ledgersRes, invoicesRes] = await Promise.allSettled([
          api.get<Array<{ id: number; name: string; gstin?: string | null }>>('/ledgers/', { params: { search: q, limit: 5 } }),
          api.get<Array<{ id: number; invoice_number: string; buyer_name?: string | null; total?: number }>>('/invoices/', { params: { search: q, limit: 5 } }),
        ]);
        if (cancelled) return;
        const next: CommandItem[] = [];
        if (ledgersRes.status === 'fulfilled' && Array.isArray(ledgersRes.value.data)) {
          for (const l of ledgersRes.value.data.slice(0, 5)) {
            next.push({
              id: `led-${l.id}`,
              label: l.name,
              subtitle: l.gstin ? `GSTIN ${l.gstin}` : 'Ledger / Party',
              group: 'Customers & Ledgers',
              to: `/ledgers/${l.id}`,
              kind: 'ledger',
            });
          }
        }
        if (invoicesRes.status === 'fulfilled' && Array.isArray(invoicesRes.value.data)) {
          for (const inv of invoicesRes.value.data.slice(0, 5)) {
            next.push({
              id: `inv-${inv.id}`,
              label: inv.invoice_number,
              subtitle: inv.buyer_name ? `${inv.buyer_name}` : 'Invoice',
              group: 'Invoices',
              to: `/invoices/${inv.id}`,
              kind: 'invoice',
            });
          }
        }
        setRemoteItems(next);
      } catch {
        // Ignore transient search errors
      }
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, query]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = [...QUICK_ACTIONS, ...pageItems];
    const matchedBase = q
      ? base.filter((item) => item.label.toLowerCase().includes(q) || (item.subtitle?.toLowerCase().includes(q) ?? false))
      : base.slice(0, 12);
    return [...remoteItems, ...matchedBase].slice(0, 16);
  }, [query, pageItems, remoteItems]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, remoteItems.length]);

  if (!open) return null;

  const selectItem = (item: CommandItem) => {
    onClose();
    navigate(item.to);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => (filtered.length ? (i + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === 'Enter' && filtered[activeIndex]) {
      e.preventDefault();
      selectItem(filtered[activeIndex]);
    }
  };

  return (
    <div className="modal-backdrop cmdk-backdrop" role="dialog" aria-modal="true" aria-label="Command palette" onClick={onClose}>
      <div className="modal-card cmdk-card" onClick={(e) => e.stopPropagation()} onKeyDown={handleKeyDown}>
        <div className="cmdk-input-row">
          <Search size={18} className="cmdk-search-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            className="cmdk-input"
            placeholder="Jump to a page, search customers or invoices, or run an action…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <kbd className="cmdk-kbd">Esc</kbd>
        </div>

        <div className="cmdk-list" role="listbox">
          {filtered.length === 0 ? (
            <div className="cmdk-empty">No matching pages, customers, or invoices.</div>
          ) : (
            filtered.map((item, idx) => {
              const active = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  className={`cmdk-item${active ? ' cmdk-item--active' : ''}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => selectItem(item)}
                >
                  <span className="cmdk-item__icon">
                    {item.kind === 'action' && <Plus size={15} />}
                    {item.kind === 'page' && <ArrowRight size={15} />}
                    {item.kind === 'ledger' && <UserCheck size={15} />}
                    {item.kind === 'invoice' && <FileText size={15} />}
                  </span>
                  <span className="cmdk-item__text">
                    <span className="cmdk-item__title">{item.label}</span>
                    {item.subtitle && <span className="cmdk-item__sub">{item.subtitle}</span>}
                  </span>
                  <span className="cmdk-item__group">{item.group}</span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
