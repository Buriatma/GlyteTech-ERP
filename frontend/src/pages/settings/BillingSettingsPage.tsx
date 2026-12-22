import { useMutation, useQuery } from '@tanstack/react-query';
import { Check, CreditCard } from 'lucide-react';
import { useState } from 'react';
import api, { getApiErrorMessage } from '../../api/client';
import '../../admin/admin.css';

interface PlanSpec {
  tier: 'free' | 'pro' | 'enterprise';
  name: string;
  monthly_inr: number;
  yearly_inr: number;
  max_users: number | null;
  max_invoices_per_month: number | null;
  features: string[];
}

interface BillingPlansResponse {
  plans: PlanSpec[];
  current: {
    plan_tier: string;
    plan_expires_at: string | null;
    users_used: number;
    max_users: number | null;
    invoices_this_month: number;
    max_invoices_per_month: number | null;
  };
  gateways: {
    razorpay_configured: boolean;
    razorpay_key_id: string | null;
    stripe_configured: boolean;
  };
}

interface BillingOrder {
  id: number;
  provider: string;
  plan_tier: string;
  billing_cycle: string;
  amount_paise: number;
  currency: string;
  status: string;
  created_at: string;
}

export default function BillingSettingsPage() {
  const [cycle, setCycle] = useState<'monthly' | 'yearly'>('monthly');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const plansQuery = useQuery({
    queryKey: ['billing', 'plans'],
    queryFn: async () => (await api.get<BillingPlansResponse>('/billing/plans')).data,
  });

  const ordersQuery = useQuery({
    queryKey: ['billing', 'orders'],
    queryFn: async () => (await api.get<{ items: BillingOrder[] }>('/billing/orders')).data,
  });

  const checkoutMutation = useMutation({
    mutationFn: async ({ plan_tier, provider }: { plan_tier: 'pro' | 'enterprise'; provider: 'razorpay' | 'stripe' }) =>
      (await api.post<{ checkout_url?: string; provider_order_id?: string; order_id: number }>('/billing/checkout', {
        plan_tier,
        billing_cycle: cycle,
        provider,
      })).data,
    onSuccess: (res) => {
      setError(null);
      if (res.checkout_url) {
        window.location.href = res.checkout_url;
        return;
      }
      setNotice(`Order #${res.order_id} created (${res.provider_order_id}). Complete payment in Razorpay checkout.`);
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Checkout failed.')),
  });

  const data = plansQuery.data;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <p className="eyebrow">Subscription</p>
          <h1>Plan &amp; Billing</h1>
          <p className="page-head__sub">
            Monitor monthly invoice &amp; team usage, upgrade your plan via Razorpay or Stripe, and view payment history.
          </p>
        </div>
        <div className="button-row">
          <button
            type="button"
            className={`button button--small ${cycle === 'monthly' ? 'button--primary' : 'button--ghost'}`}
            onClick={() => setCycle('monthly')}
          >
            Monthly
          </button>
          <button
            type="button"
            className={`button button--small ${cycle === 'yearly' ? 'button--primary' : 'button--ghost'}`}
            onClick={() => setCycle('yearly')}
          >
            Yearly (Save ~17%)
          </button>
        </div>
      </div>

      {notice && <div className="banner banner--success">{notice}</div>}
      {error && <div className="banner banner--error">{error}</div>}

      {data && (
        <>
          <div className="sa-kpi-grid">
            <div className="sa-kpi-card">
              <div className="sa-kpi-card__top">
                <span>Current Plan</span>
                <CreditCard size={18} aria-hidden="true" />
              </div>
              <strong>{data.current.plan_tier.toUpperCase()}</strong>
              <p className="table-subtext">
                {data.current.plan_expires_at
                  ? `Valid until ${new Date(data.current.plan_expires_at).toLocaleDateString()}`
                  : 'No expiry set'}
              </p>
            </div>
            <div className="sa-kpi-card">
              <div className="sa-kpi-card__top">
                <span>Team Seats</span>
              </div>
              <strong>{data.current.users_used} / {data.current.max_users ?? '∞'}</strong>
              <p className="table-subtext">Active company members</p>
            </div>
            <div className="sa-kpi-card">
              <div className="sa-kpi-card__top">
                <span>Invoices This Month</span>
              </div>
              <strong>{data.current.invoices_this_month} / {data.current.max_invoices_per_month ?? '∞'}</strong>
              <p className="table-subtext">Resets on the 1st of every month</p>
            </div>
          </div>

          <div className="sa-kpi-grid">
            {data.plans.map((plan) => {
              const price = cycle === 'yearly' ? plan.yearly_inr : plan.monthly_inr;
              const isCurrent = data.current.plan_tier === plan.tier;
              return (
                <div key={plan.tier} className="surface-card stack">
                  <div className="section-head">
                    <h2>{plan.name}</h2>
                    {isCurrent && <span className="status-pill status-pill--accent">Current</span>}
                  </div>
                  <strong>
                    ₹{price.toLocaleString()} <span className="table-subtext">/ {cycle === 'yearly' ? 'year' : 'month'} + 18% GST</span>
                  </strong>
                  <div className="stack" style={{ gap: '6px' }}>
                    {plan.features.map((f) => (
                      <div key={f} className="sa-checkbox">
                        <Check size={14} aria-hidden="true" />
                        <span>{f}</span>
                      </div>
                    ))}
                  </div>
                  {plan.tier !== 'free' && (
                    <div className="button-row">
                      <button
                        type="button"
                        className="button button--primary button--small"
                        disabled={checkoutMutation.isPending}
                        onClick={() =>
                          checkoutMutation.mutate({
                            plan_tier: plan.tier as 'pro' | 'enterprise',
                            provider: data.gateways.razorpay_configured ? 'razorpay' : 'stripe',
                          })
                        }
                      >
                        {isCurrent ? 'Renew Plan' : `Upgrade to ${plan.name}`}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      <section className="surface-card stack">
        <h2>Payment History</h2>
        {(ordersQuery.data?.items ?? []).length === 0 ? (
          <p className="table-subtext">No subscription orders yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Plan</th>
                  <th>Gateway</th>
                  <th>Amount</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {(ordersQuery.data?.items ?? []).map((o) => (
                  <tr key={o.id}>
                    <td>{new Date(o.created_at).toLocaleDateString()}</td>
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
        )}
      </section>
    </div>
  );
}
