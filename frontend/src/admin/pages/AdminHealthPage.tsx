import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Activity,
  ArrowUpDown,
  Cpu,
  Database,
  ExternalLink,
  HardDrive,
  Layers,
  RefreshCw,
  Search,
  Server,
  Zap,
} from 'lucide-react';
import api, { getApiErrorMessage } from '../../api/client';
import {
  fetchSystemHealth,
  probePlatformShard,
  revertTenantToSharedDb,
  runTenantDbMigrations,
  type ShardProbeResult,
} from '../../api/superAdmin';

function formatBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(val >= 10 || idx === 0 ? 1 : 2)} ${units[idx]}`;
}

function formatUptime(seconds: number): string {
  if (!seconds || seconds <= 0) return '—';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function meterToneClass(pct: number | null | undefined): string {
  if (pct == null) return 'sa-meter__fill--ok';
  if (pct >= 85) return 'sa-meter__fill--crit';
  if (pct >= 65) return 'sa-meter__fill--warn';
  return 'sa-meter__fill--ok';
}

export default function AdminHealthPage() {
  const [refreshMs, setRefreshMs] = useState<number>(30000);
  const [tableSearch, setTableSearch] = useState('');
  const [tableSort, setTableSort] = useState<'size' | 'rows'>('size');
  const [probeResults, setProbeResults] = useState<Record<number, ShardProbeResult>>({});
  const [probingId, setProbingId] = useState<number | null>(null);
  const [probingAll, setProbingAll] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const healthQuery = useQuery({
    queryKey: ['super-admin', 'system-health'],
    queryFn: fetchSystemHealth,
    refetchInterval: refreshMs > 0 ? refreshMs : false,
  });

  const migrateAllMutation = useMutation({
    mutationFn: async () => (await api.post('/super-admin/shards/migrate-all')).data,
    onSuccess: (res: { results?: unknown[] }) => {
      setActionError(null);
      setActionNotice(`Migrated schema across ${res.results?.length ?? 0} active Neon shard(s).`);
      void healthQuery.refetch();
    },
    onError: (err) => {
      setActionNotice(null);
      setActionError(getApiErrorMessage(err, 'Failed to migrate active shards.'));
    },
  });

  const revertTenantMutation = useMutation({
    mutationFn: (companyId: number) => revertTenantToSharedDb(companyId),
    onSuccess: (updated) => {
      setActionError(null);
      setActionNotice(`Reverted ${updated.name} back to Shared Control-Plane DB.`);
      void healthQuery.refetch();
    },
    onError: (err) => {
      setActionNotice(null);
      setActionError(getApiErrorMessage(err, 'Failed to revert tenant DB.'));
    },
  });

  const migrateTenantMutation = useMutation({
    mutationFn: (companyId: number) => runTenantDbMigrations(companyId, { migrateData: true, cleanSource: false }),
    onSuccess: (res) => {
      setActionError(null);
      setActionNotice(`Ran full DB migration for company #${res.company_id} (copied ${res.copied ?? 0} rows).`);
      void healthQuery.refetch();
    },
    onError: (err) => {
      setActionNotice(null);
      setActionError(getApiErrorMessage(err, 'Failed to migrate tenant DB.'));
    },
  });

  const handleProbeShard = async (shardId: number) => {
    setProbingId(shardId);
    setActionError(null);
    try {
      const result = await probePlatformShard(shardId);
      setProbeResults((prev) => ({ ...prev, [shardId]: result }));
    } catch (err) {
      setActionError(getApiErrorMessage(err, `Failed to probe shard #${shardId}.`));
    } finally {
      setProbingId(null);
    }
  };

  const handleProbeAll = async () => {
    const shards = healthQuery.data?.shard_pool ?? [];
    if (shards.length === 0) return;
    setProbingAll(true);
    setActionError(null);
    try {
      const settled = await Promise.all(shards.map((s) => probePlatformShard(s.id)));
      const next: Record<number, ShardProbeResult> = {};
      for (const r of settled) {
        next[r.id] = r;
      }
      setProbeResults((prev) => ({ ...prev, ...next }));
      setActionNotice(`Probed ${settled.length} Neon shard(s) live.`);
    } catch (err) {
      setActionError(getApiErrorMessage(err, 'Failed to probe shards.'));
    } finally {
      setProbingAll(false);
    }
  };

  const data = healthQuery.data;

  const filteredTables = useMemo(() => {
    const rows = [...(data?.top_tables ?? [])];
    const q = tableSearch.trim().toLowerCase();
    const matched = q ? rows.filter((r) => r.table.toLowerCase().includes(q)) : rows;
    matched.sort((a, b) =>
      tableSort === 'size' ? b.size_bytes - a.size_bytes : b.row_estimate - a.row_estimate,
    );
    return matched;
  }, [data?.top_tables, tableSearch, tableSort]);

  const totalDbConns = (data?.active_connections ?? 0) + (data?.idle_connections ?? 0);
  const connPct =
    data?.max_connections && data.max_connections > 0
      ? Math.min(100, Math.round((totalDbConns / data.max_connections) * 100))
      : null;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <p className="eyebrow">Infrastructure &amp; Telemetry</p>
          <h1>System Health &amp; Database Usage</h1>
          <p className="page-head__sub">
            Live control-plane PostgreSQL metrics, connection pools, Redis &amp; WhatsApp gateway probes, and Platform Neon Shard Pool limits.
          </p>
        </div>
        <div className="sa-health-controls">
          <select
            aria-label="Auto refresh interval"
            className="input"
            value={refreshMs}
            onChange={(e) => setRefreshMs(Number(e.target.value))}
          >
            <option value={10000}>Auto: 10s</option>
            <option value={30000}>Auto: 30s</option>
            <option value={60000}>Auto: 60s</option>
            <option value={0}>Auto: Paused</option>
          </select>
          <button
            type="button"
            className="button button--ghost button--small"
            onClick={() => void healthQuery.refetch()}
            disabled={healthQuery.isFetching}
          >
            <RefreshCw size={14} aria-hidden="true" /> {healthQuery.isFetching ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>

      {actionNotice && <div className="alert alert--success">{actionNotice}</div>}
      {actionError && <div className="alert alert--error">{actionError}</div>}

      {healthQuery.isLoading ? (
        <div className="stack" aria-label="Loading system health">
          <div className="sa-skeleton-grid">
            <div className="sa-skeleton-card" />
            <div className="sa-skeleton-card" />
            <div className="sa-skeleton-card" />
            <div className="sa-skeleton-card" />
          </div>
          <div className="surface-card stack">
            <div className="sa-skeleton-line" />
            <div className="sa-skeleton-line" />
            <div className="sa-skeleton-line" />
          </div>
        </div>
      ) : data ? (
        <>
          <div className="sa-kpi-grid">
            <div className="sa-kpi-card">
              <div className="sa-kpi-card__top">
                <span>Control-Plane DB</span>
                <Database size={18} aria-hidden="true" />
              </div>
              <strong>{data.db_ok ? `Healthy · ${data.db_latency_ms ?? 0} ms` : 'Error'}</strong>
              <p className="table-subtext">{data.db_version || data.dialect}</p>
            </div>

            <div className="sa-kpi-card">
              <div className="sa-kpi-card__top">
                <span>Storage &amp; Cache Hit</span>
                <HardDrive size={18} aria-hidden="true" />
              </div>
              <strong>{data.db_size_pretty || formatBytes(data.db_size_bytes)}</strong>
              <p className="table-subtext">
                {data.db_size_bytes.toLocaleString()} bytes
                {data.cache_hit_ratio != null ? ` · Cache hit ${data.cache_hit_ratio}%` : ''}
              </p>
            </div>

            <div className="sa-kpi-card">
              <div className="sa-kpi-card__top">
                <span>Connections &amp; Uptime</span>
                <Activity size={18} aria-hidden="true" />
              </div>
              <strong>
                {data.active_connections} active
                {data.max_connections ? ` / ${data.max_connections} max` : ''}
              </strong>
              <p className="table-subtext">
                {data.idle_connections} idle{connPct != null ? ` (${connPct}% used)` : ''} · Up {formatUptime(data.uptime_seconds)}
              </p>
            </div>

            <div className="sa-kpi-card">
              <div className="sa-kpi-card__top">
                <span>Tenant DB Distribution</span>
                <Layers size={18} aria-hidden="true" />
              </div>
              <strong>{data.tenant_db_breakdown?.total ?? 0} tenants</strong>
              <p className="table-subtext">
                Platform: {data.tenant_db_breakdown?.platform ?? 0} · Shard: {data.tenant_db_breakdown?.shard ?? 0} · BYO: {data.tenant_db_breakdown?.byo ?? 0}
              </p>
            </div>
          </div>

          <section className="surface-card stack">
            <div className="section-head">
              <div>
                <h2>Service &amp; Pool Health Matrix</h2>
                <p className="table-subtext">
                  Real-time connectivity for SQLAlchemy connection pool, Redis locks/rate-limits, WhatsApp Baileys gateway, Mail, and MCP.
                </p>
              </div>
              <span className={`sa-health-chip ${data.services.maintenance_mode ? 'sa-health-chip--warn' : 'sa-health-chip--ok'}`}>
                Mode: {data.services.deployment_mode} {data.services.maintenance_mode ? '· MAINTENANCE ON' : ''}
              </span>
            </div>

            <div className="sa-service-grid">
              <div className="sa-service-card">
                <div className="sa-service-card__head">
                  <span>SQLAlchemy Pool</span>
                  <span className={`sa-dot ${data.db_ok ? 'sa-dot--ok' : 'sa-dot--down'}`} />
                </div>
                <p className="table-subtext">
                  Size {data.pool?.size ?? 0} · In {data.pool?.checked_in ?? 0} · Out {data.pool?.checked_out ?? 0} · Overflow {data.pool?.overflow ?? 0}
                </p>
              </div>

              <div className="sa-service-card">
                <div className="sa-service-card__head">
                  <span>Redis Cache &amp; Locks</span>
                  <span
                    className={`sa-dot ${
                      data.services.redis?.configured
                        ? data.services.redis.ok
                          ? 'sa-dot--ok'
                          : 'sa-dot--down'
                        : 'sa-dot--warn'
                    }`}
                  />
                </div>
                <p className="table-subtext">
                  {data.services.redis?.configured
                    ? data.services.redis.ok
                      ? `Connected · ${data.services.redis.latency_ms ?? 0} ms`
                      : `Error: ${data.services.redis.error || 'Unreachable'}`
                    : 'In-memory fallback (REDIS_URL unset)'}
                </p>
              </div>

              <div className="sa-service-card">
                <div className="sa-service-card__head">
                  <span>WhatsApp Gateway</span>
                  <span
                    className={`sa-dot ${
                      data.services.whatsapp_gateway?.configured
                        ? data.services.whatsapp_gateway.ok
                          ? 'sa-dot--ok'
                          : 'sa-dot--down'
                        : 'sa-dot--warn'
                    }`}
                  />
                </div>
                <p className="table-subtext">
                  {data.services.whatsapp_gateway?.configured
                    ? data.services.whatsapp_gateway.ok
                      ? `Online · ${data.services.whatsapp_gateway.latency_ms ?? 0} ms`
                      : 'Unreachable'
                    : 'Not configured'}
                </p>
              </div>

              <div className="sa-service-card">
                <div className="sa-service-card__head">
                  <span>Platform Mail &amp; MCP</span>
                  <span className="sa-dot sa-dot--ok" />
                </div>
                <p className="table-subtext">
                  Mail: {data.services.mail} · MCP AI: {data.services.mcp}
                </p>
              </div>
            </div>
          </section>

          <section className="surface-card stack">
            <div className="section-head">
              <div>
                <h2>Platform Neon Shard Pool &amp; Limits</h2>
                <p className="table-subtext">
                  Live tenant capacity, utilization limits, and interactive shard latency/storage probes.
                </p>
              </div>
              <div className="sa-health-controls">
                {(data.shard_pool?.length ?? 0) > 0 && (
                  <>
                    <button
                      type="button"
                      className="button button--ghost button--small"
                      onClick={() => void handleProbeAll()}
                      disabled={probingAll}
                    >
                      <Zap size={14} aria-hidden="true" /> {probingAll ? 'Probing All…' : 'Probe All Shards'}
                    </button>
                    <button
                      type="button"
                      className="button button--ghost button--small"
                      onClick={() => migrateAllMutation.mutate()}
                      disabled={migrateAllMutation.isPending}
                    >
                      <Cpu size={14} aria-hidden="true" /> {migrateAllMutation.isPending ? 'Migrating…' : 'Migrate All Active'}
                    </button>
                  </>
                )}
                <Link to="/admin/byodb" className="button button--primary button--small">
                  <ExternalLink size={14} aria-hidden="true" /> Manage Shards
                </Link>
              </div>
            </div>

            <div className="sa-health-strip">
              <div className="sa-health-chip sa-health-chip--ok">
                Shards: {data.shard_summary?.active_shards ?? 0} active / {data.shard_summary?.total_shards ?? 0} total
              </div>
              <div className="sa-health-chip sa-health-chip--ok">
                Assigned Tenants: {data.shard_summary?.total_assigned ?? 0}
              </div>
              <div className="sa-health-chip sa-health-chip--ok">
                Capped Pool Capacity: {data.shard_summary?.total_capacity ? `${data.shard_summary.total_capacity} max` : '—'}
                {(data.shard_summary?.unlimited_shards ?? 0) > 0 ? ` (+${data.shard_summary?.unlimited_shards} unlimited)` : ''}
              </div>
              {data.shard_summary?.utilization_pct != null && (
                <div
                  className={`sa-health-chip ${
                    data.shard_summary.utilization_pct >= 85
                      ? 'sa-health-chip--down'
                      : data.shard_summary.utilization_pct >= 65
                        ? 'sa-health-chip--warn'
                        : 'sa-health-chip--ok'
                  }`}
                >
                  Pool Utilization: {data.shard_summary.utilization_pct}%
                </div>
              )}
            </div>

            {(data.shard_pool?.length ?? 0) === 0 ? (
              <p className="table-subtext">
                No Neon shards registered yet. Add shards in <Link to="/admin/byodb">Neon Shards &amp; BYO DB</Link> to distribute Free/Pro tenants across multiple Neon databases.
              </p>
            ) : (
              <div className="sa-shard-grid">
                {data.shard_pool!.map((shard) => {
                  const probe = probeResults[shard.id];
                  const pct = shard.utilization_pct;
                  return (
                    <div key={shard.id} className="sa-shard-card">
                      <div className="sa-shard-card__head">
                        <div>
                          <strong>{shard.name}</strong>
                          <div className="table-subtext">
                            Shard #{shard.id} · {shard.is_active ? 'Active' : 'Paused'}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="button button--ghost button--small"
                          onClick={() => void handleProbeShard(shard.id)}
                          disabled={probingId === shard.id || probingAll}
                        >
                          <Zap size={13} aria-hidden="true" /> {probingId === shard.id ? 'Probing…' : 'Probe Live'}
                        </button>
                      </div>

                      <div>
                        <div className="sa-shard-card__meta">
                          <span>
                            Tenants: <strong>{shard.assigned_tenants}</strong> / {shard.max_tenants ?? 'Unlimited'}
                          </span>
                          {pct != null && <span>{pct}% capacity</span>}
                        </div>
                        {pct != null && (
                          <div className="sa-meter" aria-label={`${shard.name} capacity`}>
                            <div
                              className={`sa-meter__fill ${meterToneClass(pct)}`}
                              style={{ width: `${Math.min(100, pct)}%` }}
                            />
                          </div>
                        )}
                      </div>

                      {probe && (
                        <div className="sa-shard-card__meta">
                          <span className={`sa-dot ${probe.ok ? 'sa-dot--ok' : 'sa-dot--down'}`} />
                          {probe.ok ? (
                            <>
                              <span>RTT: <strong>{probe.latency_ms} ms</strong></span>
                              <span>Size: <strong>{probe.db_size_pretty}</strong></span>
                              <span>
                                Conns: <strong>{probe.active_connections}</strong> active / {probe.idle_connections} idle / {probe.max_connections} max
                              </span>
                            </>
                          ) : (
                            <span>Probe failed ({probe.latency_ms} ms): {probe.error}</span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="surface-card stack">
            <div className="section-head">
              <div>
                <h2>Actual Users of Database &amp; Storage</h2>
                <p className="table-subtext">
                  {data.user_summary
                    ? `${data.user_summary.total_users} total users (${data.user_summary.active_users} active · ${data.user_summary.verified_users} verified) across ${data.user_summary.total_companies} businesses.`
                    : 'Per-tenant database routing, storage mode, user counts, and quick DB controls.'}
                </p>
              </div>
              <Link to="/admin/byodb" className="button button--ghost button--small">
                <ExternalLink size={14} aria-hidden="true" /> DB &amp; Shard Controls
              </Link>
            </div>
            {(data.tenant_db_users?.length ?? 0) === 0 ? (
              <p className="table-subtext">No businesses registered yet.</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Business</th>
                      <th>Plan</th>
                      <th>Users</th>
                      <th>Invoices / Items</th>
                      <th>Database Target</th>
                      <th>Storage Mode</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.tenant_db_users!.map((t) => (
                      <tr key={t.id}>
                        <td><strong>{t.name}</strong></td>
                        <td>{t.plan_tier.toUpperCase()}</td>
                        <td>{t.user_count}</td>
                        <td>{t.invoice_count} inv · {t.product_count} items</td>
                        <td>
                          <code>{t.db_mode.toUpperCase()}</code>
                          <div className="table-subtext">{t.shard_name || 'Custom BYO DB'}</div>
                        </td>
                        <td><code>{t.storage_mode.toUpperCase()}</code></td>
                        <td>
                          <div className="sa-health-controls">
                            {t.db_mode === 'byo' || t.db_mode === 'shard' ? (
                              <>
                                <button
                                  type="button"
                                  className="button button--ghost button--small"
                                  onClick={() => migrateTenantMutation.mutate(t.id)}
                                  disabled={migrateTenantMutation.isPending}
                                >
                                  Migrate DB
                                </button>
                                <button
                                  type="button"
                                  className="button button--ghost button--small"
                                  onClick={() => revertTenantMutation.mutate(t.id)}
                                  disabled={revertTenantMutation.isPending}
                                >
                                  Revert Shared
                                </button>
                              </>
                            ) : (
                              <span className="table-subtext">Shared Pool</span>
                            )}
                          </div>
                        </td>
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
                <h2>Cloud Storage Buckets (R2 / B2) &amp; Limits</h2>
                <p className="table-subtext">
                  Platform storage buckets, tenant capacity limits, and BYO storage usage.
                </p>
              </div>
            </div>
            <div className="sa-health-strip">
              <div className="sa-health-chip sa-health-chip--ok">
                Buckets: {data.storage_summary?.active_buckets ?? 0} active / {data.storage_summary?.total_buckets ?? 0} total
              </div>
              <div className="sa-health-chip sa-health-chip--ok">
                Platform Storage Tenants: {data.storage_summary?.platform_tenants ?? 0}
              </div>
              <div className="sa-health-chip sa-health-chip--ok">
                BYO Storage Tenants: {data.storage_summary?.byo_tenants ?? 0}
              </div>
              <div className="sa-health-chip sa-health-chip--ok">
                Bucket Capacity: {data.storage_summary?.total_capacity ? `${data.storage_summary.total_assigned} / ${data.storage_summary.total_capacity}` : 'Unlimited / Local'}
              </div>
            </div>
            {(data.storage_buckets?.length ?? 0) > 0 && (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Bucket</th>
                      <th>Provider</th>
                      <th>Status</th>
                      <th>Assigned / Max</th>
                      <th>Utilization</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.storage_buckets!.map((b) => (
                      <tr key={b.id}>
                        <td>
                          <strong>{b.name}</strong>
                          <div className="table-subtext"><code>{b.bucket_name}</code></div>
                        </td>
                        <td>{b.provider.toUpperCase()}</td>
                        <td>{b.is_active ? 'Active' : 'Paused'}</td>
                        <td>{b.assigned_tenants} / {b.max_tenants ?? 'Unlimited'}</td>
                        <td>
                          {b.utilization_pct != null ? (
                            <div className="sa-health-controls">
                              <div className="sa-meter sa-meter--sm">
                                <div
                                  className={`sa-meter__fill ${meterToneClass(b.utilization_pct)}`}
                                  style={{ width: `${Math.min(100, b.utilization_pct)}%` }}
                                />
                              </div>
                              <span className="table-subtext">{b.utilization_pct}%</span>
                            </div>
                          ) : (
                            <span className="table-subtext">Unlimited</span>
                          )}
                        </td>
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
                <h2>Top Database Tables by Storage</h2>
                <p className="table-subtext">Live size, share of database, and estimated row counts from <code>pg_stat_user_tables</code>.</p>
              </div>
              <div className="sa-table-toolbar">
                <div className="sa-health-controls">
                  <Search size={14} aria-hidden="true" />
                  <input
                    type="search"
                    className="input"
                    aria-label="Filter tables"
                    placeholder="Filter tables…"
                    value={tableSearch}
                    onChange={(e) => setTableSearch(e.target.value)}
                  />
                </div>
                <button
                  type="button"
                  className="button button--ghost button--small"
                  onClick={() => setTableSort((prev) => (prev === 'size' ? 'rows' : 'size'))}
                >
                  <ArrowUpDown size={14} aria-hidden="true" /> Sort by: {tableSort === 'size' ? 'Storage Size' : 'Row Count'}
                </button>
              </div>
            </div>
            {filteredTables.length === 0 ? (
              <p className="table-subtext">
                {data.top_tables.length === 0
                  ? 'Table breakdown is available when connected to PostgreSQL.'
                  : 'No tables match your filter.'}
              </p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Table</th>
                      <th>Storage Size</th>
                      <th>DB Share</th>
                      <th>Estimated Rows</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredTables.map((tbl) => (
                      <tr key={tbl.table}>
                        <td><code>{tbl.table}</code></td>
                        <td><strong>{tbl.size_pretty}</strong></td>
                        <td>
                          <div className="sa-health-controls">
                            <div className="sa-meter sa-meter--sm">
                              <div
                                className="sa-meter__fill sa-meter__fill--ok"
                                style={{ width: `${Math.min(100, tbl.pct_of_db ?? 0)}%` }}
                              />
                            </div>
                            <span className="table-subtext">{tbl.pct_of_db ?? 0}%</span>
                          </div>
                        </td>
                        <td>{tbl.row_estimate.toLocaleString()}</td>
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
                <h2>Neon Cloud Bandwidth &amp; Compute</h2>
                <p className="table-subtext">
                  PostgreSQL tracks internal storage &amp; rows; cloud egress bandwidth and compute hours come from the Neon API.
                </p>
              </div>
              <Server size={18} aria-hidden="true" />
            </div>
            {data.neon_metrics.configured ? (
              <div className="sa-health-strip">
                <div className="sa-health-chip sa-health-chip--ok">
                  Project: {data.neon_metrics.project_name || 'Connected'}
                </div>
                <div className="sa-health-chip sa-health-chip--ok">
                  Cloud Storage: {formatBytes(data.neon_metrics.synthetic_storage_size)}
                </div>
                <div className="sa-health-chip sa-health-chip--ok">
                  Bandwidth / Transfer: {formatBytes(data.neon_metrics.data_transfer_bytes)}
                </div>
                <div className="sa-health-chip sa-health-chip--ok">
                  Written Data: {formatBytes(data.neon_metrics.written_data_bytes)}
                </div>
                <div className="sa-health-chip sa-health-chip--ok">
                  Compute Time: {formatUptime(data.neon_metrics.compute_time_seconds || 0)}
                </div>
              </div>
            ) : (
              <p className="table-subtext">
                Optional: set <code>NEON_API_KEY</code> and <code>NEON_PROJECT_ID</code> in your backend <code>.env</code> to display live Neon egress bandwidth, written data, and compute hours here.
              </p>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
