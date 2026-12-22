import { useMutation, useQuery } from '@tanstack/react-query';
import { MessageSquare, PowerOff, QrCode, RefreshCw, Send } from 'lucide-react';
import { useState } from 'react';
import api, { getApiErrorMessage } from '../../api/client';

interface WhatsAppStatus {
  configured: boolean;
  connected: boolean;
  state: string;
  phone_number?: string | null;
  qr_data_url?: string | null;
  error?: string | null;
}

export default function AdminWhatsAppPage() {
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState('Hello from GlyteTech-ERP WhatsApp Gateway!');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const statusQuery = useQuery({
    queryKey: ['super-admin', 'whatsapp-status'],
    queryFn: async () => (await api.get<WhatsAppStatus>('/super-admin/whatsapp/status')).data,
    refetchInterval: (query) => {
      const st = query.state.data?.state;
      return st === 'qr_pending' || st === 'connecting' ? 3000 : 10000;
    },
  });

  const connectMutation = useMutation({
    mutationFn: async () => (await api.post<WhatsAppStatus>('/super-admin/whatsapp/connect')).data,
    onSuccess: () => {
      setError(null);
      setNotice('WhatsApp session started. Scan the QR code when it appears.');
      void statusQuery.refetch();
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to start WhatsApp session.')),
  });

  const disconnectMutation = useMutation({
    mutationFn: async () => (await api.post('/super-admin/whatsapp/disconnect')).data,
    onSuccess: () => {
      setError(null);
      setNotice('WhatsApp session disconnected.');
      void statusQuery.refetch();
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to disconnect WhatsApp.')),
  });

  const testMutation = useMutation({
    mutationFn: async () =>
      (await api.post('/super-admin/whatsapp/test', { to: phone.trim(), message: message.trim() })).data,
    onSuccess: () => {
      setError(null);
      setNotice(`Test WhatsApp message queued to ${phone.trim()}.`);
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to send test message.')),
  });

  const status = statusQuery.data;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <p className="eyebrow">Messaging Gateway</p>
          <h1>Baileys WhatsApp Gateway</h1>
          <p className="page-head__sub">
            Connect and generate a Baileys QR code directly from this dashboard to pair your WhatsApp Business number.
          </p>
        </div>
        <div className="button-row">
          <button
            type="button"
            className="button button--primary button--small"
            disabled={!status?.configured || status?.connected || connectMutation.isPending}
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
      </div>

      {notice && <div className="banner banner--success">{notice}</div>}
      {error && <div className="banner banner--error">{error}</div>}

      <div className="surface-card stack">
        <div className="section-head">
          <div>
            <h2>Gateway Connection</h2>
            <p className="table-subtext">
              {status?.configured
                ? `State: ${status.state}${status.phone_number ? ` · Connected as ${status.phone_number}` : ''}`
                : 'Set WHATSAPP_GATEWAY_URL and WHATSAPP_GATEWAY_SECRET in backend .env to connect the Baileys sidecar.'}
            </p>
          </div>
          <span className={`status-pill ${status?.connected ? 'status-pill--success' : ''}`}>
            <MessageSquare size={13} aria-hidden="true" />
            {status?.connected ? 'Connected' : status?.configured ? status.state : 'Not Configured'}
          </span>
        </div>

        {status?.qr_data_url && !status.connected && (
          <div className="stack" style={{ alignItems: 'flex-start' }}>
            <p className="table-subtext">Scan this QR code in WhatsApp → Linked Devices:</p>
            <img src={status.qr_data_url} alt="WhatsApp Pairing QR Code" style={{ width: 220, height: 220, borderRadius: 12 }} />
          </div>
        )}

        {status?.connected && (
          <div className="button-row">
            <button
              type="button"
              className="button button--ghost button--small"
              disabled={disconnectMutation.isPending}
              onClick={() => disconnectMutation.mutate()}
            >
              <PowerOff size={14} aria-hidden="true" /> Disconnect Session
            </button>
          </div>
        )}
      </div>

      <div className="surface-card stack">
        <h2>Send Test WhatsApp Message</h2>
        <div className="sa-form-grid">
          <div className="field">
            <label htmlFor="wa-test-phone">Recipient Phone (with country code)</label>
            <input
              id="wa-test-phone"
              className="input"
              placeholder="919876543210"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="wa-test-msg">Message</label>
            <input
              id="wa-test-msg"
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
            disabled={!status?.connected || !phone.trim() || testMutation.isPending}
            onClick={() => testMutation.mutate()}
          >
            <Send size={14} aria-hidden="true" /> Send Test Message
          </button>
        </div>
      </div>
    </div>
  );
}
