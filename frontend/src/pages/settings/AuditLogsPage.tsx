import { useEffect, useState } from 'react';
import api, { getApiErrorMessage } from '../../api/client';
import LoadingState from '../../components/LoadingState';
import StatusToasts from '../../components/StatusToasts';

type AuditEntry = {
  id: number;
  created_at: string;
  actor_name: string | null;
  action: 'created' | 'updated' | 'deleted';
  entity_type: string;
  entity_id: number | null;
  summary: string;
  changes: Record<string, unknown>;
};

export default function AuditLogsPage() {
  const [items, setItems] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [action, setAction] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api.get<AuditEntry[]>('/audit-logs/', { params: { limit: 100, action: action || undefined } })
      .then((response) => { if (!cancelled) setItems(response.data); })
      .catch((err) => { if (!cancelled) setError(getApiErrorMessage(err, 'Unable to load audit history')); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [action]);

  return (
    <div className="page-grid">
      <section className="page-hero">
        <div>
          <p className="eyebrow">Settings · Organisation</p>
          <h1 className="page-title">Audit history</h1>
          <p className="section-copy">A company-scoped record of invoice, payment, stock, product, and access changes.</p>
        </div>
        <label className="field">
          <span>Action</span>
          <select className="select" value={action} onChange={(event) => setAction(event.target.value)} aria-label="Filter audit actions">
            <option value="">All activity</option>
            <option value="created">Created</option>
            <option value="updated">Updated</option>
            <option value="deleted">Deleted</option>
          </select>
        </label>
      </section>
      <StatusToasts error={error} onClearError={() => setError('')} onClearSuccess={() => {}} />
      <section className="content-grid content-grid--single">
        <article className="panel stack">
          {loading ? <LoadingState message="Loading audit history..." /> : null}
          {!loading && items.length === 0 ? <div className="empty-state">No recorded changes yet.</div> : null}
          {!loading && items.length > 0 ? (
            <div className="table-wrap">
              <table className="invoice-feed-table">
                <caption className="sr-only">Recent company audit activity</caption>
                <thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">Change</th><th scope="col">Details</th></tr></thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item.id}>
                      <td>{new Date(item.created_at).toLocaleString()}</td>
                      <td>{item.actor_name || 'Former user'}</td>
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
