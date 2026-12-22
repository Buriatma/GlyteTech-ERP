import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Database, Plus, Trash2 } from 'lucide-react';
import { FormEvent, useState } from 'react';
import api, { getApiErrorMessage } from '../../api/client';
import {
  fetchTenants,
  initTenantDatabaseSchema,
  revertTenantToSharedDb,
  runTenantDbMigrations,
  testTenantDatabase,
  updateTenantDatabase,
} from '../../api/superAdmin';

interface PlatformShard {
  id: number;
  name: string;
  is_active: boolean;
  max_tenants: number | null;
  assigned_tenants: number;
  created_at: string;
}

export default function AdminByoDbPage() {
  const queryClient = useQueryClient();
  const [byoCompanyId, setByoCompanyId] = useState<number>(0);
  const [byoUrl, setByoUrl] = useState('');
  const [shardName, setShardName] = useState('');
  const [shardUrl, setShardUrl] = useState('');
  const [shardMax, setShardMax] = useState('50');
  const [assignShardId, setAssignShardId] = useState<number>(0);
  const [migrateDataOnSwitch, setMigrateDataOnSwitch] = useState<boolean>(true);
  const [cleanSourceOnSwitch, setCleanSourceOnSwitch] = useState<boolean>(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const tenantsQuery = useQuery({
    queryKey: ['super-admin', 'tenants', '', 'all', 'all'],
    queryFn: () => fetchTenants({}),
  });

  const shardsQuery = useQuery({
    queryKey: ['super-admin', 'shards'],
    queryFn: async () => (await api.get<{ items: PlatformShard[] }>('/super-admin/shards')).data,
  });

  const createShardMutation = useMutation({
    mutationFn: async () =>
      (await api.post<PlatformShard>('/super-admin/shards', {
        name: shardName.trim(),
        database_url: shardUrl.trim(),
        max_tenants: shardMax ? Number(shardMax) : null,
      })).data,
    onSuccess: (s) => {
      setError(null);
      setNotice(`Registered Neon shard "${s.name}".`);
      setShardName('');
      setShardUrl('');
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'shards'] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to register shard.')),
  });

  const deleteShardMutation = useMutation({
    mutationFn: async (id: number) => (await api.delete(`/super-admin/shards/${id}`)).data,
    onSuccess: () => {
      setError(null);
      setNotice('Removed Neon shard.');
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'shards'] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to remove shard.')),
  });

  const assignShardMutation = useMutation({
    mutationFn: async ({ shardId, companyId }: { shardId: number; companyId: number }) =>
      (
        await api.post(`/super-admin/shards/${shardId}/assign/${companyId}`, null, {
          params: { migrate_data: migrateDataOnSwitch, clean_source: cleanSourceOnSwitch },
        })
      ).data,
    onSuccess: () => {
      setError(null);
      setNotice(
        migrateDataOnSwitch
          ? 'Assigned tenant to Neon shard and ran full schema + data migration.'
          : 'Assigned tenant to Neon shard and initialized schema.',
      );
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'shards'] });
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'tenants'] });
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'system-health'] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to assign tenant to shard.')),
  });

  const revertMutation = useMutation({
    mutationFn: (id: number) => revertTenantToSharedDb(id),
    onSuccess: (updated) => {
      setError(null);
      setNotice(`Reverted ${updated.name} back to Shared Control-Plane DB.`);
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'shards'] });
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'tenants'] });
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'system-health'] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to revert tenant to shared DB.')),
  });

  const fullMigrateMutation = useMutation({
    mutationFn: (id: number) =>
      runTenantDbMigrations(id, { migrateData: migrateDataOnSwitch, cleanSource: cleanSourceOnSwitch }),
    onSuccess: (res) => {
      setError(null);
      setNotice(`Full DB migration complete (copied=${res.copied ?? 0}, cleaned=${res.cleaned ?? 0}).`);
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'tenants'] });
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'system-health'] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Full DB migration failed.')),
  });

  const saveMutation = useMutation({
    mutationFn: ({ id, db_mode, database_url }: { id: number; db_mode: 'shared' | 'byo'; database_url?: string }) =>
      updateTenantDatabase(id, { db_mode, database_url }),
    onSuccess: (updated) => {
      setError(null);
      setNotice(`Saved DB mode (${updated.db_mode.toUpperCase()}) for ${updated.name}.`);
      setByoUrl('');
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'tenants'] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to save database configuration.')),
  });

  const testMutation = useMutation({
    mutationFn: ({ id, database_url }: { id: number; database_url?: string }) =>
      testTenantDatabase(id, database_url),
    onSuccess: (res) => {
      setError(null);
      setNotice(`Connection OK (${res.dialect}) — ${res.version}`);
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Connection test failed.')),
  });

  const initMutation = useMutation({
    mutationFn: (id: number) => initTenantDatabaseSchema(id),
    onSuccess: (res) => {
      setError(null);
      setNotice(`Initialized ${res.tables} tables in tenant BYO database.`);
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'tenants'] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Schema initialization failed.')),
  });

  const rebalanceMutation = useMutation({
    mutationFn: async () =>
      (
        await api.post('/super-admin/shards/rebalance-shared', null, {
          params: { clean_source: cleanSourceOnSwitch },
        })
      ).data as { ok: boolean; moved: number },
    onSuccess: (res) => {
      setError(null);
      setNotice(`Auto-balanced ${res.moved} shared tenant(s) across the Shared DB Pool.`);
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'shards'] });
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'tenants'] });
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'system-health'] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to auto-balance shared tenants.')),
  });

  const tenants = tenantsQuery.data?.items ?? [];
  const shards = shardsQuery.data?.items ?? [];

  const handleAddShard = (e: FormEvent) => {
    e.preventDefault();
    createShardMutation.mutate();
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <p className="eyebrow">Scale &amp; Isolation</p>
          <h1>Multi-Shared DB Pool &amp; BYO Databases</h1>
          <p className="page-head__sub">
            Register multiple Neon/PostgreSQL databases to auto-scale Shared Plan tenants, or connect Enterprise tenants to their own dedicated database.
          </p>
        </div>
      </div>

      {notice && <div className="banner banner--success">{notice}</div>}
      {error && <div className="banner banner--error">{error}</div>}

      <form className="surface-card stack" onSubmit={handleAddShard}>
        <div className="section-head">
          <div>
            <h2>Platform Multi-Shared DB Pool (Auto-Scaled)</h2>
            <p className="table-subtext">
              New Shared/Free/Pro businesses automatically land on the least-loaded active shard below.
            </p>
          </div>
          {shards.length > 0 && (
            <button
              type="button"
              className="button button--ghost button--small"
              disabled={rebalanceMutation.isPending}
              onClick={() => rebalanceMutation.mutate()}
            >
              {rebalanceMutation.isPending ? 'Balancing…' : 'Auto-Balance Shared Tenants'}
            </button>
          )}
        </div>
        <div className="sa-form-grid">
          <div className="field">
            <label htmlFor="shard-name">Shard Name</label>
            <input id="shard-name" className="input" required placeholder="Neon Mumbai Shard 2" value={shardName} onChange={(e) => setShardName(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="shard-url">Pooled PostgreSQL URL</label>
            <input id="shard-url" type="password" className="input" required placeholder="postgresql://...pooler.neon.tech/neondb?sslmode=require" value={shardUrl} onChange={(e) => setShardUrl(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="shard-max">Max Tenants (optional)</label>
            <input id="shard-max" type="number" min={1} className="input" value={shardMax} onChange={(e) => setShardMax(e.target.value)} />
          </div>
        </div>
        <div className="button-row">
          <button type="submit" className="button button--primary button--small" disabled={createShardMutation.isPending}>
            <Plus size={14} aria-hidden="true" /> {createShardMutation.isPending ? 'Testing & Saving…' : 'Register Neon Shard'}
          </button>
        </div>

        {shards.length > 0 && (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Shard</th>
                  <th>Assigned Tenants</th>
                  <th>Capacity</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {shards.map((s) => (
                  <tr key={s.id}>
                    <td><strong>{s.name}</strong></td>
                    <td>{s.assigned_tenants}</td>
                    <td>{s.max_tenants ?? 'Unlimited'}</td>
                    <td>
                      <button
                        type="button"
                        className="button button--ghost button--small"
                        onClick={() => deleteShardMutation.mutate(s.id)}
                      >
                        <Trash2 size={13} aria-hidden="true" /> Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </form>

      <div className="surface-card stack">
        <h2>Assign Tenant to Shard or Custom BYO DB</h2>
        <div className="sa-form-grid">
          <div className="field">
            <label htmlFor="byo-tenant">Select Tenant</label>
            <select
              id="byo-tenant"
              className="input"
              value={byoCompanyId || ''}
              onChange={(e) => setByoCompanyId(Number(e.target.value))}
            >
              <option value="">Choose a business…</option>
              {tenants.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.plan_tier.toUpperCase()} · {t.db_mode.toUpperCase()})
                </option>
              ))}
            </select>
          </div>
          {shards.length > 0 && (
            <div className="field">
              <label htmlFor="assign-shard">Assign to Platform Shard</label>
              <div className="sa-toolbar">
                <select
                  id="assign-shard"
                  className="input"
                  value={assignShardId || ''}
                  onChange={(e) => setAssignShardId(Number(e.target.value))}
                >
                  <option value="">Choose shard…</option>
                  {shards.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.assigned_tenants} tenants)
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="button button--primary button--small"
                  disabled={!byoCompanyId || !assignShardId || assignShardMutation.isPending}
                  onClick={() => assignShardMutation.mutate({ shardId: assignShardId, companyId: byoCompanyId })}
                >
                  Assign Shard
                </button>
              </div>
            </div>
          )}
          <div className="field">
            <label htmlFor="byo-url">Or Custom Enterprise URL (Encrypted at Rest)</label>
            <input
              id="byo-url"
              type="password"
              className="input"
              placeholder="postgresql://user:pass@ep-xxx.neon.tech/neondb?sslmode=require"
              value={byoUrl}
              onChange={(e) => setByoUrl(e.target.value)}
            />
          </div>
        </div>
        <div className="sa-health-controls">
          <label className="checkbox-inline">
            <input
              type="checkbox"
              checked={migrateDataOnSwitch}
              onChange={(e) => setMigrateDataOnSwitch(e.target.checked)}
            />
            <span>Run full schema &amp; data migration on DB switch</span>
          </label>
          <label className="checkbox-inline">
            <input
              type="checkbox"
              checked={cleanSourceOnSwitch}
              onChange={(e) => setCleanSourceOnSwitch(e.target.checked)}
            />
            <span>Purge control-plane rows after verified copy</span>
          </label>
        </div>

        <div className="button-row">
          <button
            type="button"
            className="button button--ghost"
            disabled={!byoCompanyId || testMutation.isPending}
            onClick={() => testMutation.mutate({ id: byoCompanyId, database_url: byoUrl.trim() || undefined })}
          >
            Test Connection
          </button>
          <button
            type="button"
            className="button button--primary"
            disabled={!byoCompanyId || !byoUrl.trim() || saveMutation.isPending}
            onClick={() => saveMutation.mutate({ id: byoCompanyId, db_mode: 'byo', database_url: byoUrl.trim() })}
          >
            <Database size={14} aria-hidden="true" /> Save &amp; Enable BYO DB
          </button>
          <button
            type="button"
            className="button button--ghost"
            disabled={!byoCompanyId || fullMigrateMutation.isPending}
            onClick={() => fullMigrateMutation.mutate(byoCompanyId)}
          >
            {fullMigrateMutation.isPending ? 'Migrating…' : 'Run Full Migrations'}
          </button>
          <button
            type="button"
            className="button button--ghost"
            disabled={!byoCompanyId || initMutation.isPending}
            onClick={() => initMutation.mutate(byoCompanyId)}
          >
            Initialize Schema Only
          </button>
          <button
            type="button"
            className="button button--ghost"
            disabled={!byoCompanyId || revertMutation.isPending}
            onClick={() => revertMutation.mutate(byoCompanyId)}
          >
            Revert to Shared DB
          </button>
        </div>
      </div>

      <div className="surface-card stack">
        <h2>Tenant Database Inventory &amp; Quick Controls</h2>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Business</th>
                <th>Plan</th>
                <th>DB Mode</th>
                <th>Invoices</th>
                <th>Last Checked</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {tenants.map((t) => (
                <tr key={t.id}>
                  <td><strong>{t.name}</strong></td>
                  <td>{t.plan_tier.toUpperCase()}</td>
                  <td><code>{t.db_mode.toUpperCase()}</code></td>
                  <td>{t.invoice_count}</td>
                  <td>{t.db_last_checked_at ? new Date(t.db_last_checked_at).toLocaleString() : '—'}</td>
                  <td>
                    <div className="sa-health-controls">
                      {(t.db_mode === 'byo' || t.db_mode === 'shard') && (
                        <>
                          <button
                            type="button"
                            className="button button--ghost button--small"
                            onClick={() => fullMigrateMutation.mutate(t.id)}
                            disabled={fullMigrateMutation.isPending}
                          >
                            Run Migrations
                          </button>
                          <button
                            type="button"
                            className="button button--ghost button--small"
                            onClick={() => revertMutation.mutate(t.id)}
                            disabled={revertMutation.isPending}
                          >
                            Revert Shared
                          </button>
                        </>
                      )}
                      {t.db_mode === 'shared' && (
                        <span className="table-subtext">Using Control-Plane DB</span>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="surface-card">
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Business</th>
                <th>Plan</th>
                <th>DB Mode</th>
                <th>Custom URL</th>
                <th>Last Checked</th>
              </tr>
            </thead>
            <tbody>
              {tenants.map((t) => (
                <tr key={t.id}>
                  <td><strong>{t.name}</strong></td>
                  <td>{t.plan_tier.toUpperCase()}</td>
                  <td>
                    <span className={`status-pill ${t.db_mode === 'byo' ? 'status-pill--accent' : ''}`}>
                      {t.db_mode.toUpperCase()}
                    </span>
                  </td>
                  <td>{t.has_custom_db ? 'Configured (Encrypted)' : '—'}</td>
                  <td>{t.db_last_checked_at ? new Date(t.db_last_checked_at).toLocaleString() : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
