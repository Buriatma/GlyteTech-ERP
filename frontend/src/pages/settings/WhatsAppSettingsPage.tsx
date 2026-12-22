import { useMutation, useQuery } from '@tanstack/react-query';
import { MessageSquare, PowerOff, QrCode, RefreshCw, Send, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import api, { getApiErrorMessage } from '../../api/client';
import '../../admin/admin.css';

interface CompanyWhatsAppStatus {
  allowed: boolean;
  configured: boolean;
  connected: boolean;
  state: string;
  phone_number?: string | null;
  qr_data_url?: string | null;
  error?: string | null;
  auto_send_invoice?: boolean;
  auto_send_receipt?: boolean;
}

export default function WhatsAppSettingsPage() {
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState('Hello! Your invoice and payment link from our business.');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const statusQuery = useQuery({
    queryKey: ['company', 'whatsapp-status'],
    queryFn: async () => (await api.get<CompanyWhatsAppStatus>('/company/whatsapp/status')).data,
    refetchInterval: (query) => {
      const st = query.state.data?.state;
      return st === 'qr_pending' || st === 'connecting' ? 3000 : 10000;
    },
  });

  const connectMutation = useMutation({
    mutationFn: async () => (await api.post<CompanyWhatsAppStatus>('/company/whatsapp/connect')).data,
    onSuccess: () => {
      setError(null);
      setNotice('QR session started. Scan the QR code with WhatsApp → Linked Devices.');
      void statusQuery.refetch();
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to generate QR code.')),
  });

  const disconnectMutation = useMutation({
    mutationFn: async () => (await api.post('/company/whatsapp/disconnect')).data,
    onSuccess: () => {
      setError(null);
      setNotice('Disconnected WhatsApp number.');
      void statusQuery.refetch();
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to disconnect.')),
  });

  const testMutation = useMutation({
    mutationFn: async () =>
      (await api.post('/company/whatsapp/test', { to: phone.trim(), message: message.trim() })).data,
    onSuccess: () => {
      setError(null);
      setNotice(`Test message sent to ${phone.trim()}.`);
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to send test message.')),
  });

  const prefsMutation = useMutation({
    mutationFn: async (prefs: { auto_send_invoice?: boolean; auto_send_receipt?: boolean }) =>
      (await api.put('/company/whatsapp/preferences', prefs)).data,
    onSuccess: () => {
      setError(null);
      setNotice('WhatsApp automation preferences updated.');
      void statusQuery.refetch();
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to update preferences.')),
  });

  const status = statusQuery.data;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <p className="eyebrow">Automation</p>
          <h1>WhatsApp Business Connection (Baileys QR)</h1>
          <p className="page-head__sub">
            Connect your own WhatsApp number to send automated invoice links, payment receipts, and overdue reminders seamlessly.
          </p>
        </div>
        {status?.allowed && (
          <div className="button-row">
            <button
              type="button"
              className="button button--primary button--small"
              disabled={!status.configured || status.connected || connectMutation.isPending}
              onClick={() => connectMutation.mutate()}
            >
              <QrCode size={14} aria-hidden="true" />{' '}
              {connectMutation.isPending ? 'Generating QR…' : 'Connect & Generate QR'}
            </button>
            <button
              type="button"
              className="button button--ghost button--small"
              onClick={() => void statusQuery.refetch()}
            >
              <RefreshCw size={14} aria-hidden="true" /> Refresh
            </button>
          </div>
        )}
      </div>

      {notice && <div className="banner banner--success">{notice}</div>}
      {error && <div className="banner banner--error">{error}</div>}

      {statusQuery.isLoading ? (
        <div className="surface-card">Loading WhatsApp connection…</div>
      ) : status && !status.allowed ? (
        <div className="surface-card stack">
          <div className="banner">
            <ShieldCheck size={16} aria-hidden="true" />
            <span>
              Seamless WhatsApp QR integration is included in <strong>Pro</strong> and <strong>Enterprise</strong> plans.
            </span>
          </div>
          <div className="button-row">
            <Link to="/settings/billing" className="button button--primary button--small">
              Upgrade Plan
            </Link>
          </div>
        </div>
      ) : status ? (
        <>
          <div className="surface-card stack">
            <div className="section-head">
              <div>
                <h2>Connection Status</h2>
                <p className="table-subtext">
                  {status.configured
                    ? `State: ${status.state}${status.phone_number ? ` · Connected as ${status.phone_number}` : ''}`
                    : 'WhatsApp Gateway URL is not configured on the platform server yet.'}
                </p>
              </div>
              <span className={`status-pill ${status.connected ? 'status-pill--success' : ''}`}>
                <MessageSquare size={13} aria-hidden="true" />
                {status.connected ? 'Connected' : status.state}
              </span>
            </div>

            {status.qr_data_url && !status.connected && (
              <div className="stack" style={{ alignItems: 'flex-start' }}>
                <p className="table-subtext">Open WhatsApp on your phone → Linked Devices → Link a Device:</p>
                <img src={status.qr_data_url} alt="Company WhatsApp QR Code" style={{ width: 220, height: 220, borderRadius: 12 }} />
              </div>
            )}

            {status.connected && (
              <div className="button-row">
                <button
                  type="button"
                  className="button button--ghost button--small"
                  disabled={disconnectMutation.isPending}
                  onClick={() => disconnectMutation.mutate()}
                >
                  <PowerOff size={14} aria-hidden="true" /> Disconnect WhatsApp
                </button>
              </div>
            )}
          </div>

          <div className="surface-card stack">
            <h2>Auto-Send Preferences</h2>
            <p className="table-subtext">
              Choose whether to automatically send WhatsApp notifications when you save a sales invoice or payment receipt.
            </p>
            <label className="sa-checkbox">
              <input
                type="checkbox"
                checked={Boolean(status.auto_send_invoice)}
                disabled={prefsMutation.isPending}
                onChange={(e) => prefsMutation.mutate({ auto_send_invoice: e.target.checked })}
              />
              <span>Auto-send Invoice notification on WhatsApp when created</span>
            </label>
            <label className="sa-checkbox">
              <input
                type="checkbox"
                checked={Boolean(status.auto_send_receipt)}
                disabled={prefsMutation.isPending}
                onChange={(e) => prefsMutation.mutate({ auto_send_receipt: e.target.checked })}
              />
              <span>Auto-send Payment Receipt on WhatsApp when recorded</span>
            </label>
          </div>

          <div className="surface-card stack">
            <h2>Send Test Message</h2>
            <div className="sa-form-grid">
              <div className="field">
                <label htmlFor="co-wa-phone">Phone Number (with country code)</label>
                <input
                  id="co-wa-phone"
                  className="input"
                  placeholder="919876543210"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="co-wa-msg">Message</label>
                <input
                  id="co-wa-msg"
                  className="input"
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                />
              </div>
            </div>
            <div className="button-row">
              <button
                type="button"
                className="button button--primary"
                disabled={!status.connected || !phone.trim() || testMutation.isPending}
                onClick={() => testMutation.mutate()}
              >
                <Send size={14} aria-hidden="true" /> Send Test
              </button>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
