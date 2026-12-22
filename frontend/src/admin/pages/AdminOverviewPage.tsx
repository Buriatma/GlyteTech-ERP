import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  ArrowRight,
  Building2,
  Database,
  FileText,
  LifeBuoy,
  RefreshCw,
  TrendingUp,
  Users,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { getApiErrorMessage } from '../../api/client';
import { fetchPlatformOverview, updateTenant } from '../../api/superAdmin';

function addDaysIso(currentIso: string | null | undefined, days: number): string {
  const base = currentIso ? new Date(currentIso) : new Date();
  const effective = Number.isNaN(base.getTime()) || base < new Date() ? new Date() : base;
  effective.setDate(effective.getDate() + days);
  return effective.toISOString();
}

export default function AdminOverviewPage() {
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const overviewQuery = useQuery({
    queryKey: ['super-admin', 'overview'],
    queryFn: fetchPlatformOverview,
  });

  const renewMutation = useMutation({
    mutationFn: ({ id, days }: { id: number; days: number }) =>
      updateTenant(id, {
        plan_expires_at: addDaysIso(
          overviewQuery.data?.expiring_tenants.find((t) => t.id === id)?.plan_expires_at,
          days,
        ),
      }),
    onSuccess: (updated) => {
      setError(null);
      setNotice(`Renewed ${updated.name} validity.`);
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'overview'] });
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'tenants'] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to renew tenant plan.')),
  });

  const overview = overviewQuery.data;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <p className="eyebrow">SaaS Control Plane</p>
          <h1>Platform Overview</h1>
          <p className="page-head__sub">
            Monitor tenant growth, subscription tiers, upcoming renewals, and platform readiness.
          </p>
        </div>
        <div className="button-row">
          <button
            type="button"
            className="button button--ghost button--small"
            onClick={() => void overviewQuery.refetch()}
            disabled={overviewQuery.isFetching}
          >
            <RefreshCw size={14} aria-hidden="true" /> {overviewQuery.isFetching ? 'Refreshing…' : 'Refresh'}
          </button>
          <Link to="/admin/tenants" className="button button--primary button--small">
            Manage Tenants <ArrowRight size={14} aria-hidden="true" />
          </Link>
          <Link to="/admin/health" className="button button--ghost button--small">
            <Activity size={14} aria-hidden="true" /> System Health
          </Link>
        </div>
      </div>

      {notice && <div className="banner banner--success">{notice}</div>}
      {error && <div className="banner banner--error">{error}</div>}

      {overviewQuery.isLoading ? (
        <div className="stack" aria-label="Loading platform overview">
          <div className="sa-skeleton-grid">
            <div className="sa-skeleton-card" />
            <div className="sa-skeleton-card" />
            <div className="sa-skeleton-card" />
            <div className="sa-skeleton-card" />
          </div>
          <div className="surface-card stack">
            <div className="sa-skeleton-line" style={{ width: '40%' }} />
            <div className="sa-skeleton-line" />
            <div className="sa-skeleton-line" />
          </div>
        </div>
      ) : overview ? (
        <>
          <div className="sa-kpi-grid">
            <div className="sa-kpi-card">
              <div className="sa-kpi-card__top">
                <span>Total Businesses</span>
                <Building2 size={18} aria-hidden="true" />
              </div>
              <strong>{overview.total_tenants}</strong>
              <p className="table-subtext">
                {overview.active_tenants} active · {overview.suspended_tenants} suspended
              </p>
            </div>

            <div className="sa-kpi-card">
              <div className="sa-kpi-card__top">
                <span>Plan Breakdown</span>
                <TrendingUp size={18} aria-hidden="true" />
              </div>
              <strong>
                {overview.plan_counts.pro ?? 0} Pro · {overview.plan_counts.enterprise ?? 0} Ent
              </strong>
              <p className="table-subtext">{overview.plan_counts.free ?? 0} on Free tier</p>
            </div>

            <div className="sa-kpi-card">
              <div className="sa-kpi-card__top">
                <span>Platform Users</span>
                <Users size={18} aria-hidden="true" />
              </div>
              <strong>{overview.total_users}</strong>
              <p className="table-subtext">{overview.verified_users} verified accounts</p>
            </div>

            <div className="sa-kpi-card">
              <div className="sa-kpi-card__top">
                <span>Platform Volume</span>
                <FileText size={18} aria-hidden="true" />
              </div>
              <strong>{overview.total_invoices.toLocaleString()} invoices</strong>
              <p className="table-subtext">
                {overview.invoices_this_month.toLocaleString()} this month
                {overview.total_invoice_value != null
                  ? ` · ₹${overview.total_invoice_value.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
                  : ''}
              </p>
            </div>

            <div className="sa-kpi-card">
              <div className="sa-kpi-card__top">
                <span>Open Support &amp; Renewals</span>
                <LifeBuoy size={18} aria-hidden="true" />
              </div>
              <strong>{overview.open_tickets ?? 0} tickets · {overview.expiring_soon_count} expiring</strong>
              <p className="table-subtext">
                <Link to="/admin/support">Open Support Desk</Link>
              </p>
            </div>

            <div className="sa-kpi-card">
              <div className="sa-kpi-card__top">
                <span>DB Shards &amp; Storage</span>
                <Database size={18} aria-hidden="true" />
              </div>
              <strong>
                {overview.db_and_storage?.shard_count ?? 0} shards · {overview.db_and_storage?.storage_bucket_count ?? 0} buckets
              </strong>
              <p className="table-subtext">
                {overview.db_and_storage?.byo_db_tenants ?? 0} BYO/Shard DB · {overview.db_and_storage?.byo_storage_tenants ?? 0} BYO Storage
              </p>
            </div>
          </div>

          <section className="surface-card stack">
            <div className="section-head">
              <div>
                <h2>Platform Services &amp; Infrastructure Readiness</h2>
                <p className="table-subtext">Live control-plane service status across database, messaging, AI, and storage.</p>
              </div>
              <div className="button-row">
                <Link to="/admin/byodb" className="button button--ghost button--small">
                  Shards &amp; BYO DB
                </Link>
                <Link to="/admin/whatsapp" className="button button--ghost button--small">
                  WhatsApp Gateway
                </Link>
                <Link to="/admin/health" className="button button--ghost button--small">
                  Full Telemetry
                </Link>
              </div>
            </div>
            <div className="sa-health-strip">
              <div className={`sa-health-chip ${overview.system_health.database_ok ? 'sa-health-chip--ok' : 'sa-health-chip--down'}`}>
                Database: {overview.system_health.database_ok ? 'Healthy' : 'Error'}
              </div>
              <div className={`sa-health-chip ${overview.system_health.redis_configured ? 'sa-health-chip--ok' : 'sa-health-chip--warn'}`}>
                Redis: {overview.system_health.redis_configured ? 'Connected' : 'In-Memory Fallback'}
              </div>
              <div className={`sa-health-chip ${overview.system_health.whatsapp_configured ? 'sa-health-chip--ok' : 'sa-health-chip--warn'}`}>
                WhatsApp QR: {overview.system_health.whatsapp_configured ? 'Configured' : 'Unconfigured'}
              </div>
              <div className={`sa-health-chip ${overview.system_health.mail_configured ? 'sa-health-chip--ok' : 'sa-health-chip--warn'}`}>
                Mail: {overview.system_health.mail_configured ? `Ready (${overview.system_health.mail_source})` : 'Unconfigured'}
              </div>
              <div className={`sa-health-chip ${overview.system_health.mcp_enabled ? 'sa-health-chip--ok' : 'sa-health-chip--warn'}`}>
                MCP AI: {overview.system_health.mcp_enabled ? 'Enabled' : 'Disabled'}
              </div>
              <div className={`sa-health-chip ${overview.system_health.maintenance_mode ? 'sa-health-chip--down' : 'sa-health-chip--ok'}`}>
                Maintenance: {overview.system_health.maintenance_mode ? 'ON' : 'OFF'}
              </div>
            </div>
          </section>

          <section className="surface-card stack">
            <div className="section-head">
              <div>
                <h2>Recent Businesses</h2>
                <p className="table-subtext">Newest tenant workspaces, their active plans, DB isolation mode, and usage.</p>
              </div>
              <Link to="/admin/tenants" className="button button--ghost button--small">
                All Businesses
              </Link>
            </div>
            {overview.recent_tenants.length === 0 ? (
              <p className="table-subtext">No businesses registered yet.</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Business</th>
                      <th>Owner</th>
                      <th>Plan</th>
                      <th>DB Mode</th>
                      <th>Members</th>
                      <th>Invoices</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.recent_tenants.map((t) => (
                      <tr key={t.id}>
                        <td>
                          <strong>{t.name}</strong>
                          <div className="table-subtext">{t.gst || 'No GSTIN'}</div>
                        </td>
                        <td>{t.owner_email || t.email || '—'}</td>
                        <td><span className="status-pill">{t.plan_tier.toUpperCase()}</span></td>
                        <td><code>{t.db_mode.toUpperCase()}</code></td>
                        <td>{t.member_count}</td>
                        <td>{t.invoice_count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="surface-card stack">
            <div className="section-head">
              <div>
                <h2>Recent Platform Audit Activity</h2>
                <p className="table-subtext">Latest administrative, DB, billing, and security events across the platform.</p>
              </div>
              <Link to="/admin/audit-log" className="button button--ghost button--small">
                Full Audit Log
              </Link>
            </div>
            {(overview.recent_audit_logs?.length ?? 0) === 0 ? (
              <p className="table-subtext">No recent audit events.</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Action</th>
                      <th>Entity</th>
                      <th>Summary</th>
                      <th>Time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.recent_audit_logs!.map((log) => (
                      <tr key={log.id}>
                        <td><code>{log.action}</code></td>
                        <td>{log.entity_type}</td>
                        <td>{log.summary}</td>
                        <td>{log.created_at ? new Date(log.created_at).toLocaleString() : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="surface-card stack">
            <div className="section-head">
              <div>
                <h2>Upcoming Renewals &amp; Expiring Plans</h2>
                <p className="table-subtext">
                  Paid or trial tenants expiring within the next 14 days. Renew in 1 click or edit custom dates in Tenants.
                </p>
              </div>
              <Link to="/admin/tenants" className="button button--ghost button--small">
                View All Tenants
              </Link>
            </div>
            {overview.expiring_tenants.length === 0 ? (
              <p className="table-subtext">No tenants expiring within 14 days.</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Business</th>
                      <th>Plan</th>
                      <th>Expires On</th>
                      <th>Quick Renew</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.expiring_tenants.map((t) => (
                      <tr key={t.id}>
                        <td>
                          <strong>{t.name}</strong>
                          <div className="table-subtext">{t.owner_email || '—'}</div>
                        </td>
                        <td>
                          <span className="status-pill">{t.plan_tier.toUpperCase()}</span>
                        </td>
                        <td>{t.plan_expires_at ? new Date(t.plan_expires_at).toLocaleDateString() : '—'}</td>
                        <td>
                          <div className="button-row">
                            <button
                              type="button"
                              className="button button--ghost button--small"
                              disabled={renewMutation.isPending}
                              onClick={() => renewMutation.mutate({ id: t.id, days: 30 })}
                            >
                              +30 Days
                            </button>
                            <button
                              type="button"
                              className="button button--primary button--small"
                              disabled={renewMutation.isPending}
                              onClick={() => renewMutation.mutate({ id: t.id, days: 365 })}
                            >
                              +1 Year
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
