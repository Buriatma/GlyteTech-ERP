import { useQuery } from '@tanstack/react-query';
import { CreditCard, IndianRupee } from 'lucide-react';
import api from '../../api/client';

interface PlatformBillingResponse {
  total_revenue_paise: number;
  paid_count: number;
  items: Array<{
    id: number;
    company_name: string;
    provider: string;
    provider_order_id: string | null;
    provider_payment_id: string | null;
    plan_tier: string;
    billing_cycle: string;
    amount_paise: number;
    currency: string;
    status: string;
    paid_at: string | null;
    created_at: string;
  }>;
}

export default function AdminBillingPage() {
  const query = useQuery({
    queryKey: ['super-admin', 'billing'],
    queryFn: async () => (await api.get<PlatformBillingResponse>('/super-admin/billing/orders')).data,
  });

  const data = query.data;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <p className="eyebrow">Revenue &amp; Subscriptions</p>
          <h1>SaaS Billing &amp; Orders</h1>
          <p className="page-head__sub">
            Track Razorpay and Stripe subscription checkouts, auto-renewals, and paid SaaS revenue.
          </p>
        </div>
      </div>

      {data && (
        <div className="sa-kpi-grid">
          <div className="sa-kpi-card">
            <div className="sa-kpi-card__top">
              <span>Collected Revenue</span>
              <IndianRupee size={18} aria-hidden="true" />
            </div>
            <strong>₹{(data.total_revenue_paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong>
            <p className="table-subtext">Inclusive of GST</p>
          </div>
          <div className="sa-kpi-card">
            <div className="sa-kpi-card__top">
              <span>Paid Orders</span>
              <CreditCard size={18} aria-hidden="true" />
            </div>
            <strong>{data.paid_count}</strong>
            <p className="table-subtext">{data.items.length} total checkouts</p>
          </div>
        </div>
      )}

      <div className="surface-card">
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Business</th>
                <th>Plan</th>
                <th>Gateway</th>
                <th>Amount</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {(data?.items ?? []).map((o) => (
                <tr key={o.id}>
                  <td>{new Date(o.created_at).toLocaleDateString()}</td>
                  <td><strong>{o.company_name}</strong></td>
                  <td>{o.plan_tier.toUpperCase()} ({o.billing_cycle})</td>
                  <td>{o.provider.toUpperCase()}</td>
                  <td>₹{(o.amount_paise / 100).toFixed(2)}</td>
                  <td>
                    <span className={`status-pill ${o.status === 'paid' ? 'status-pill--success' : ''}`}>
                      {o.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
