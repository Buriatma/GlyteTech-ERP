import { useEffect, useState } from 'react';
import api, { getApiErrorMessage } from '../../api/client';
import LoadingState from '../../components/LoadingState';
import StatusToasts from '../../components/StatusToasts';

type AuditEntry = {
  id: number;
  created_at: string;
  actor_user_id: number | null;
  actor_name: string | null;
  action: 'created' | 'updated' | 'deleted';
  entity_type: string;
  entity_id: number | null;
  summary: string;
  changes: Record<string, unknown>;
};

type AuditFilters = {
  categories: string[];
  users: Array<{ id: number; name: string; email: string }>;
};

function formatCategory(cat: string): string {
  return cat.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function AuditLogsPage() {
  const [items, setItems] = useState<AuditEntry[]>([]);
  const [filters, setFilters] = useState<AuditFilters>({ categories: [], users: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [action, setAction] = useState('');
  const [category, setCategory] = useState('');
  const [actorUserId, setActorUserId] = useState('');

  useEffect(() => {
    let cancelled = false;
    api.get<AuditFilters>('/audit-logs/filters')
      .then((res) => { if (!cancelled) setFilters(res.data); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api.get<AuditEntry[]>('/audit-logs/', {
      params: {
        limit: 500,
        action: action || undefined,
        entity_type: category || undefined,
        actor_user_id: actorUserId ? Number(actorUserId) : undefined,
      },
    })
      .then((response) => { if (!cancelled) setItems(response.data); })
      .catch((err) => { if (!cancelled) setError(getApiErrorMessage(err, 'Unable to load audit history')); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [action, category, actorUserId]);

  return (
    <div className="page-grid">
      <section className="page-hero">
        <div>
          <p className="eyebrow">Settings · Organisation</p>
          <h1 className="page-title">Audit history</h1>
          <p className="section-copy">
            Full company-scoped activity log (latest 500 entries) across invoices, payments, ledgers, stock, repairs, accounting, and users.
          </p>
        </div>
        <div className="status-chip">{items.length} / 500 logs</div>
      </section>
      <StatusToasts error={error} onClearError={() => setError('')} onClearSuccess={() => {}} />
      <section className="content-grid content-grid--single">
        <article className="panel stack">
          <div className="field-grid">
            <label className="field">
              <span>Category</span>
              <select className="select" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filter by category">
                <option value="">All categories</option>
                {filters.categories.map((cat) => (
                  <option key={cat} value={cat}>{formatCategory(cat)}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>User</span>
              <select className="select" value={actorUserId} onChange={(e) => setActorUserId(e.target.value)} aria-label="Filter by user">
                <option value="">All users</option>
                {filters.users.map((u) => (
                  <option key={u.id} value={u.id}>{u.name}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Action</span>
              <select className="select" value={action} onChange={(e) => setAction(e.target.value)} aria-label="Filter audit actions">
                <option value="">All actions</option>
                <option value="created">Created</option>
                <option value="updated">Updated</option>
                <option value="deleted">Deleted</option>
              </select>
            </label>
          </div>

          {loading ? <LoadingState message="Loading audit history..." /> : null}
          {!loading && items.length === 0 ? <div className="empty-state">No recorded changes match your filters.</div> : null}
          {!loading && items.length > 0 ? (
            <div className="table-wrap">
              <table className="invoice-feed-table">
                <caption className="sr-only">Recent company audit activity</caption>
                <thead>
                  <tr>
                    <th scope="col">When</th>
                    <th scope="col">User</th>
                    <th scope="col">Category</th>
                    <th scope="col">Change</th>
                    <th scope="col">Details</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item.id}>
                      <td>{new Date(item.created_at).toLocaleString()}</td>
                      <td>{item.actor_name || 'System / Former user'}</td>
                      <td><span className="pill">{formatCategory(item.entity_type)}</span></td>
                      <td><span className={`pill pill--${item.action === 'deleted' ? 'low' : item.action === 'created' ? 'ok' : 'warning'}`}>{item.action}</span></td>
                      <td>
                        <strong>{item.summary}</strong>
                        <details className="audit-log__details">
                          <summary>Changed fields</summary>
                          <pre>{JSON.stringify(item.changes, null, 2)}</pre>
                        </details>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </article>
      </section>
    </div>
  );
}
