import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Megaphone } from 'lucide-react';
import { FormEvent, useEffect, useState } from 'react';
import { getApiErrorMessage } from '../../api/client';
import {
  fetchPlatformBroadcastSettings,
  updatePlatformBroadcastSettings,
} from '../../api/superAdmin';

export default function AdminBroadcastPage() {
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [annEnabled, setAnnEnabled] = useState(false);
  const [annMessage, setAnnMessage] = useState('');
  const [annLevel, setAnnLevel] = useState<'info' | 'warning' | 'success'>('info');
  const [maintMode, setMaintMode] = useState(false);
  const [maintMessage, setMaintMessage] = useState('');

  const query = useQuery({
    queryKey: ['super-admin', 'platform-settings'],
    queryFn: fetchPlatformBroadcastSettings,
  });

  useEffect(() => {
    if (!query.data) return;
    setAnnEnabled(query.data.announcement_enabled);
    setAnnMessage(query.data.announcement_message || '');
    setAnnLevel(query.data.announcement_level || 'info');
    setMaintMode(query.data.maintenance_mode);
    setMaintMessage(query.data.maintenance_message || '');
  }, [query.data]);

  const mutation = useMutation({
    mutationFn: updatePlatformBroadcastSettings,
    onSuccess: () => {
      setError(null);
      setNotice('Broadcast and maintenance settings saved.');
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'platform-settings'] });
      void queryClient.invalidateQueries({ queryKey: ['platform-notice'] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to save broadcast settings.')),
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    mutation.mutate({
      announcement_enabled: annEnabled,
      announcement_message: annMessage.trim() || null,
      announcement_level: annLevel,
      maintenance_mode: maintMode,
      maintenance_message: maintMessage.trim() || null,
    });
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <p className="eyebrow">Operations</p>
          <h1>Broadcast &amp; Maintenance Mode</h1>
          <p className="page-head__sub">
            Publish a global banner across all tenants or enable Maintenance Mode during database upgrades.
          </p>
        </div>
      </div>

      {notice && <div className="banner banner--success">{notice}</div>}
      {error && <div className="banner banner--error">{error}</div>}

      <form className="surface-card stack" onSubmit={handleSubmit}>
        <label className="sa-checkbox">
          <input type="checkbox" checked={annEnabled} onChange={(e) => setAnnEnabled(e.target.checked)} />
          <span>Show Global Announcement Banner to All Users</span>
        </label>
        <div className="sa-form-grid">
          <div className="field">
            <label htmlFor="ann-level">Banner Style</label>
            <select id="ann-level" className="input" value={annLevel} onChange={(e) => setAnnLevel(e.target.value as 'info' | 'warning' | 'success')}>
              <option value="info">Info (Blue)</option>
              <option value="warning">Warning (Amber)</option>
              <option value="success">Success / Promo (Green)</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="ann-msg">Announcement Message</label>
            <input
              id="ann-msg"
              className="input"
              placeholder="e.g. Scheduled upgrade tonight at 11:30 PM IST (10 mins)."
              value={annMessage}
              onChange={(e) => setAnnMessage(e.target.value)}
            />
          </div>
        </div>

        <hr />

        <label className="sa-checkbox">
          <input type="checkbox" checked={maintMode} onChange={(e) => setMaintMode(e.target.checked)} />
          <span>Enable Maintenance Mode (blocks tenant API requests with 503; Super Admin stays online)</span>
        </label>
        <div className="field">
          <label htmlFor="maint-msg">Maintenance Message</label>
          <input
            id="maint-msg"
            className="input"
            placeholder="System is undergoing scheduled maintenance. Please check back in 10 minutes."
            value={maintMessage}
            onChange={(e) => setMaintMessage(e.target.value)}
          />
        </div>

        <div className="button-row">
          <button type="submit" className="button button--primary" disabled={mutation.isPending}>
            <Megaphone size={14} aria-hidden="true" /> {mutation.isPending ? 'Saving…' : 'Save Broadcast Settings'}
          </button>
        </div>
      </form>
    </div>
  );
}
