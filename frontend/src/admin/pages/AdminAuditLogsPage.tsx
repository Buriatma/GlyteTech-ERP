import { useQuery } from '@tanstack/react-query';
import { fetchPlatformAuditLogs } from '../../api/superAdmin';

export default function AdminAuditLogsPage() {
  const logsQuery = useQuery({
    queryKey: ['super-admin', 'audit-logs'],
    queryFn: fetchPlatformAuditLogs,
  });

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <p className="eyebrow">Compliance &amp; Security</p>
          <h1>Platform Audit Log</h1>
          <p className="page-head__sub">
            Every plan change, quota edit, team role update, BYO DB action, and mail change recorded with actor and diff.
          </p>
        </div>
      </div>

      <div className="surface-card">
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Actor</th>
                <th>Action</th>
                <th>Summary</th>
                <th>Changes</th>
              </tr>
            </thead>
            <tbody>
              {(logsQuery.data?.items ?? []).map((log) => (
                <tr key={log.id}>
                  <td>{new Date(log.created_at).toLocaleString()}</td>
                  <td>{log.actor_email || 'System'}</td>
                  <td><span className="status-pill">{log.entity_type}</span></td>
                  <td>{log.summary}</td>
                  <td><code>{JSON.stringify(log.changes)}</code></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
