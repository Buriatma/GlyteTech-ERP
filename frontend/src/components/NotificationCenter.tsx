import { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { Link } from 'react-router-dom';
import api from '../api/client';
import type { DashboardMetrics } from '../types/api';

export default function NotificationCenter() {
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    api.get<DashboardMetrics>('/dashboard/metrics')
      .then(({ data }) => { if (active) setMetrics(data); })
      .catch(() => { if (active) setMetrics(null); });
    return () => { active = false; };
  }, [open]);

  const overdue = metrics?.receivables.overdue_count ?? 0;
  const lowStock = metrics?.inventory.low_stock_count ?? 0;
  const outOfStock = metrics?.inventory.out_of_stock_count ?? 0;
  const count = overdue + lowStock + outOfStock;

  return (
    <div className="notification-center">
      <button
        type="button"
        className="notification-center__trigger"
        aria-label={`Alerts${count ? `, ${count} items need attention` : ', none'}`}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Bell size={16} aria-hidden="true" />
        <span className="notification-center__label">Alerts</span>
        {count > 0 ? <span className="notification-center__count">{count > 99 ? '99+' : count}</span> : null}
      </button>
      {open ? (
        <section className="notification-center__panel" aria-label="Business alerts">
          <div className="notification-center__heading">
            <strong>Needs attention</strong>
            <button type="button" className="button button--ghost button--small" onClick={() => setOpen(false)}>Close</button>
          </div>
          {metrics ? (
            <>
              <Link to="/invoice-dues" className="notification-center__item" onClick={() => setOpen(false)}>
                <span><strong>Overdue invoices</strong><small>{overdue} bills · {Number(metrics.receivables.overdue_amount ?? 0).toLocaleString(undefined, { style: 'currency', currency: metrics.currency_code || 'INR' })}</small></span>
                <span aria-hidden="true">›</span>
              </Link>
              <Link to="/products" className="notification-center__item" onClick={() => setOpen(false)}>
                <span><strong>Low inventory</strong><small>{lowStock} low stock · {outOfStock} out of stock</small></span>
                <span aria-hidden="true">›</span>
              </Link>
              {count === 0 ? <p className="notification-center__empty">You’re all caught up.</p> : null}
            </>
          ) : <p className="notification-center__empty">Alerts are temporarily unavailable.</p>}
        </section>
      ) : null}
    </div>
  );
}
