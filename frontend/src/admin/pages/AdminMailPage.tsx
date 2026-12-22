import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Mail, Send, Trash2 } from 'lucide-react';
import { FormEvent, useEffect, useState } from 'react';
import { getApiErrorMessage } from '../../api/client';
import {
  clearPlatformMailConfig,
  fetchPlatformMailStatus,
  savePlatformMailConfig,
  sendPlatformTestMail,
} from '../../api/superAdmin';

export default function AdminMailPage() {
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [host, setHost] = useState('');
  const [port, setPort] = useState('587');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fromEmail, setFromEmail] = useState('');
  const [fromName, setFromName] = useState('GlyteTech-ERP');
  const [useTls, setUseTls] = useState(true);
  const [testToEmail, setTestToEmail] = useState('');

  const mailQuery = useQuery({
    queryKey: ['super-admin', 'mail-status'],
    queryFn: fetchPlatformMailStatus,
  });

  useEffect(() => {
    if (!mailQuery.data) return;
    setHost(mailQuery.data.host || '');
    setPort(String(mailQuery.data.port || 587));
    setUsername(mailQuery.data.username || '');
    setFromEmail(mailQuery.data.from_email || '');
    setFromName(mailQuery.data.from_name || 'GlyteTech-ERP');
    setUseTls(mailQuery.data.use_tls);
  }, [mailQuery.data]);

  const saveMutation = useMutation({
    mutationFn: savePlatformMailConfig,
    onSuccess: () => {
      setError(null);
      setNotice('Global platform SMTP server saved.');
      setPassword('');
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'mail-status'] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to save SMTP settings.')),
  });

  const clearMutation = useMutation({
    mutationFn: clearPlatformMailConfig,
    onSuccess: () => {
      setError(null);
      setNotice('Cleared database SMTP override.');
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'mail-status'] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to clear SMTP override.')),
  });

  const testMutation = useMutation({
    mutationFn: sendPlatformTestMail,
    onSuccess: (res) => {
      setError(null);
      setNotice(`Test email sent to ${res.to_email}.`);
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Test email failed.')),
  });

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    saveMutation.mutate({
      host: host.trim(),
      port: Number(port) || 587,
      username: username.trim(),
      password: password || undefined,
      from_email: fromEmail.trim(),
      from_name: fromName.trim() || 'GlyteTech-ERP',
      use_tls: useTls,
    });
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <p className="eyebrow">Email Delivery</p>
          <h1>Platform Mail Server (SMTP)</h1>
          <p className="page-head__sub">
            Configure the global transactional SMTP relay for OTPs, password resets, and platform notifications.
          </p>
        </div>
      </div>

      {notice && <div className="banner banner--success">{notice}</div>}
      {error && <div className="banner banner--error">{error}</div>}

      <form className="surface-card stack" onSubmit={handleSave}>
        <div className="section-head">
          <div>
            <h2>SMTP Configuration</h2>
            <p className="table-subtext">
              Active source: <strong>{mailQuery.data?.source ?? 'env'}</strong> · Status:{' '}
              <strong>{mailQuery.data?.configured ? 'Configured' : 'Not configured'}</strong>
            </p>
          </div>
          {mailQuery.data?.source === 'database' && (
            <button
              type="button"
              className="button button--ghost button--small"
              disabled={clearMutation.isPending}
              onClick={() => clearMutation.mutate()}
            >
              <Trash2 size={14} aria-hidden="true" /> Clear DB Override
            </button>
          )}
        </div>

        <div className="sa-form-grid">
          <div className="field">
            <label htmlFor="smtp-host">SMTP Host</label>
            <input id="smtp-host" className="input" required placeholder="smtp.zoho.in" value={host} onChange={(e) => setHost(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="smtp-port">Port</label>
            <input id="smtp-port" type="number" className="input" required value={port} onChange={(e) => setPort(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="smtp-user">Username</label>
            <input id="smtp-user" className="input" required value={username} onChange={(e) => setUsername(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="smtp-pass">
              Password {mailQuery.data?.configured ? '(leave blank to keep existing)' : ''}
            </label>
            <input id="smtp-pass" type="password" className="input" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="smtp-from-email">From Email</label>
            <input id="smtp-from-email" type="email" className="input" required value={fromEmail} onChange={(e) => setFromEmail(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="smtp-from-name">From Name</label>
            <input id="smtp-from-name" className="input" value={fromName} onChange={(e) => setFromName(e.target.value)} />
          </div>
        </div>
        <label className="sa-checkbox">
          <input type="checkbox" checked={useTls} onChange={(e) => setUseTls(e.target.checked)} />
          <span>Use STARTTLS / TLS encryption</span>
        </label>
        <div className="button-row">
          <button type="submit" className="button button--primary" disabled={saveMutation.isPending}>
            <Mail size={14} aria-hidden="true" /> {saveMutation.isPending ? 'Saving…' : 'Save Platform SMTP'}
          </button>
        </div>
      </form>

      <div className="surface-card stack">
        <h2>Send Test Email</h2>
        <div className="sa-toolbar">
          <input
            type="email"
            className="input"
            placeholder="recipient@example.com"
            value={testToEmail}
            onChange={(e) => setTestToEmail(e.target.value)}
          />
          <button
            type="button"
            className="button button--primary"
            disabled={!testToEmail.trim() || testMutation.isPending}
            onClick={() => testMutation.mutate(testToEmail.trim())}
          >
            <Send size={14} aria-hidden="true" /> {testMutation.isPending ? 'Sending…' : 'Send Test'}
          </button>
        </div>
      </div>
    </div>
  );
}
