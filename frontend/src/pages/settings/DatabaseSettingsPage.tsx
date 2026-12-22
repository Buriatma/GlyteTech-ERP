import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Database, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import api, { getApiErrorMessage } from '../../api/client';

interface CompanyDbStatus {
  plan_tier: string;
  can_use_byo_db: boolean;
  db_mode: 'shared' | 'byo';
  has_custom_db: boolean;
  db_last_checked_at: string | null;
}

export default function DatabaseSettingsPage() {
  const queryClient = useQueryClient();
  const [databaseUrl, setDatabaseUrl] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const statusQuery = useQuery({
    queryKey: ['company', 'database'],
    queryFn: async () => (await api.get<CompanyDbStatus>('/company/database')).data,
  });

  const testMutation = useMutation({
    mutationFn: async () =>
      (await api.post<{ ok: boolean; dialect: string; version: string }>('/company/database/test', {
        database_url: databaseUrl.trim() || undefined,
      })).data,
    onSuccess: (res) => {
      setError(null);
      setNotice(`Connection OK (${res.dialect}) — ${res.version}`);
      void queryClient.invalidateQueries({ queryKey: ['company', 'database'] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Connection test failed.')),
  });

  const saveMutation = useMutation({
    mutationFn: async (mode: 'shared' | 'byo') =>
      (await api.put<CompanyDbStatus>('/company/database', {
        db_mode: mode,
        database_url: mode === 'byo' ? databaseUrl.trim() || undefined : undefined,
      })).data,
    onSuccess: (res) => {
      setError(null);
      setNotice(`Database mode set to ${res.db_mode.toUpperCase()}.`);
      setDatabaseUrl('');
      void queryClient.invalidateQueries({ queryKey: ['company', 'database'] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to save database settings.')),
  });

  const initMutation = useMutation({
    mutationFn: async () =>
      (await api.post<{ ok: boolean; tables: number }>('/company/database/init-schema')).data,
    onSuccess: (res) => {
      setError(null);
      setNotice(`Initialized ${res.tables} tables in your database.`);
      void queryClient.invalidateQueries({ queryKey: ['company', 'database'] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to initialize schema.')),
  });

  const migrateCleanMutation = useMutation({
    mutationFn: async () =>
      (await api.post<{ ok: boolean; copied: number; cleaned: number }>('/company/database/migrate-and-clean')).data,
    onSuccess: (res) => {
      setError(null);
      setNotice(`Transferred ${res.copied} records to your BYO DB and cleaned ${res.cleaned} rows from shared DB.`);
      void queryClient.invalidateQueries({ queryKey: ['company', 'database'] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Database migration failed.')),
  });

  const status = statusQuery.data;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <p className="eyebrow">Data Ownership</p>
          <h1>Bring Your Own Database (BYO DB)</h1>
          <p className="page-head__sub">
            Connect your own Neon or Supabase PostgreSQL database so your invoices and financial records live in your own cloud account.
          </p>
        </div>
      </div>

      {notice && <div className="banner banner--success">{notice}</div>}
      {error && <div className="banner banner--error">{error}</div>}

      {statusQuery.isLoading ? (
        <div className="surface-card">Loading database settings…</div>
      ) : status ? (
        <div className="surface-card stack">
          <div className="section-head">
            <div>
              <h2>Connection Status</h2>
              <p className="table-subtext">
                Current Plan: <strong>{status.plan_tier.toUpperCase()}</strong> · Active Mode:{' '}
                <strong>{status.db_mode.toUpperCase()}</strong>
              </p>
            </div>
            <span className={`status-pill ${status.db_mode === 'byo' ? 'status-pill--accent' : ''}`}>
              {status.db_mode === 'byo' ? 'Isolated BYO DB' : 'Managed Shared DB'}
            </span>
          </div>

          {!status.can_use_byo_db ? (
            <div className="banner">
              <ShieldCheck size={16} aria-hidden="true" />
              <span>
                Bring-Your-Own Database is available on the <strong>Enterprise</strong> plan. Upgrade your plan to connect your own Neon or Supabase database.
              </span>
            </div>
          ) : (
            <>
              <div className="field">
                <label htmlFor="tenant-byo-url">PostgreSQL Connection String (Encrypted at Rest)</label>
                <input
                  id="tenant-byo-url"
                  type="password"
                  className="input"
                  placeholder="postgresql://user:pass@ep-xxx.neon.tech/neondb?sslmode=require"
                  value={databaseUrl}
                  onChange={(e) => setDatabaseUrl(e.target.value)}
                />
                <p className="field-hint">
                  {status.has_custom_db
                    ? 'A custom database URL is already saved and encrypted. Enter a new URL to replace it.'
                    : 'Paste your Neon or Supabase PostgreSQL connection string.'}
                </p>
              </div>

              <div className="button-row">
                <button
                  type="button"
                  className="button button--ghost"
                  disabled={testMutation.isPending || (!databaseUrl.trim() && !status.has_custom_db)}
                  onClick={() => testMutation.mutate()}
                >
                  <CheckCircle2 size={14} aria-hidden="true" /> Test Connection
                </button>
                <button
                  type="button"
                  className="button button--primary"
                  disabled={saveMutation.isPending || (!databaseUrl.trim() && !status.has_custom_db)}
                  onClick={() => saveMutation.mutate('byo')}
                >
                  <Database size={14} aria-hidden="true" /> Save &amp; Switch to BYO DB
                </button>
                <button
                  type="button"
                  className="button button--ghost"
                  disabled={initMutation.isPending || !status.has_custom_db}
                  onClick={() => initMutation.mutate()}
                >
                  Initialize Schema
                </button>
                <button
                  type="button"
                  className="button button--ghost"
                  disabled={migrateCleanMutation.isPending || !status.has_custom_db}
                  onClick={() => migrateCleanMutation.mutate()}
                >
                  {migrateCleanMutation.isPending ? 'Migrating…' : 'Transfer & Clean Shared DB'}
                </button>
                {status.db_mode === 'byo' && (
                  <button
                    type="button"
                    className="button button--ghost"
                    disabled={saveMutation.isPending}
                    onClick={() => saveMutation.mutate('shared')}
                  >
                    Switch Back to Shared DB
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
