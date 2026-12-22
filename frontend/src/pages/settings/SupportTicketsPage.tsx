import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LifeBuoy, Plus, Send } from 'lucide-react';
import { FormEvent, useState } from 'react';
import api, { getApiErrorMessage } from '../../api/client';
import type { SupportTicket } from '../../api/superAdmin';
import '../../admin/admin.css';

export default function SupportTicketsPage() {
  const queryClient = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState<SupportTicket['category']>('technical');
  const [priority, setPriority] = useState<SupportTicket['priority']>('normal');
  const [message, setMessage] = useState('');
  const [replyText, setReplyText] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const listQuery = useQuery({
    queryKey: ['support-tickets'],
    queryFn: async () => (await api.get<{ items: SupportTicket[] }>('/support-tickets')).data,
  });

  const detailQuery = useQuery({
    queryKey: ['support-ticket', selectedId],
    queryFn: async () => (await api.get<SupportTicket>(`/support-tickets/${selectedId}`)).data,
    enabled: selectedId !== null,
  });

  const supportAccessQuery = useQuery({
    queryKey: ['company', 'support-access'],
    queryFn: async () =>
      (await api.get<{ active: boolean; support_access_until: string | null; support_access_scope: string | null }>('/company/support-access')).data,
  });

  const grantSupportMutation = useMutation({
    mutationFn: async () =>
      (await api.post('/company/support-access', { hours: 2, scope: 'read_only' })).data,
    onSuccess: () => {
      setError(null);
      setNotice('Granted 2-hour read-only Support Access.');
      void queryClient.invalidateQueries({ queryKey: ['company', 'support-access'] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to grant support access.')),
  });

  const revokeSupportMutation = useMutation({
    mutationFn: async () => (await api.delete('/company/support-access')).data,
    onSuccess: () => {
      setError(null);
      setNotice('Revoked Support Access.');
      void queryClient.invalidateQueries({ queryKey: ['company', 'support-access'] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to revoke support access.')),
  });

  const createMutation = useMutation({
    mutationFn: async () =>
      (await api.post<SupportTicket>('/support-tickets', {
        subject: subject.trim(),
        category,
        priority,
        message: message.trim(),
      })).data,
    onSuccess: (created) => {
      setError(null);
      setNotice(`Ticket #${created.id} submitted. Our support team will reply soon.`);
      setShowForm(false);
      setSubject('');
      setMessage('');
      setSelectedId(created.id);
      void queryClient.invalidateQueries({ queryKey: ['support-tickets'] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to submit ticket.')),
  });

  const replyMutation = useMutation({
    mutationFn: async () =>
      (await api.post<SupportTicket>(`/support-tickets/${selectedId}/reply`, {
        message: replyText.trim(),
      })).data,
    onSuccess: () => {
      setError(null);
      setReplyText('');
      void queryClient.invalidateQueries({ queryKey: ['support-tickets'] });
      void queryClient.invalidateQueries({ queryKey: ['support-ticket', selectedId] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to send reply.')),
  });

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    createMutation.mutate();
  };

  const handleReply = (e: FormEvent) => {
    e.preventDefault();
    if (!replyText.trim() || !selectedId) return;
    replyMutation.mutate();
  };

  const tickets = listQuery.data?.items ?? [];
  const activeTicket = detailQuery.data;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <p className="eyebrow">Help &amp; Support</p>
          <h1>Support Tickets</h1>
          <p className="page-head__sub">
            Raise a ticket for billing, GST help, BYO database setup, or technical assistance.
          </p>
        </div>
        <button type="button" className="button button--primary button--small" onClick={() => setShowForm((v) => !v)}>
          <Plus size={14} aria-hidden="true" /> New Ticket
        </button>
      </div>

      {notice && <div className="banner banner--success">{notice}</div>}
      {error && <div className="banner banner--error">{error}</div>}

      <div className="surface-card section-head">
        <div>
          <h2>Remote Support Access</h2>
          <p className="table-subtext">
            {supportAccessQuery.data?.active
              ? `Active (${supportAccessQuery.data.support_access_scope}) until ${new Date(supportAccessQuery.data.support_access_until || '').toLocaleString()}`
              : 'Support team cannot view your workspace unless you grant temporary consent.'}
          </p>
        </div>
        <div className="button-row">
          {supportAccessQuery.data?.active ? (
            <button
              type="button"
              className="button button--ghost button--small"
              disabled={revokeSupportMutation.isPending}
              onClick={() => revokeSupportMutation.mutate()}
            >
              Revoke Access
            </button>
          ) : (
            <button
              type="button"
              className="button button--primary button--small"
              disabled={grantSupportMutation.isPending}
              onClick={() => grantSupportMutation.mutate()}
            >
              Grant 2-Hour Read-Only Access
            </button>
          )}
        </div>
      </div>

      {showForm && (
        <form className="surface-card stack" onSubmit={handleCreate}>
          <h2>Submit a Support Request</h2>
          <div className="sa-form-grid">
            <div className="field">
              <label htmlFor="st-subject">Subject</label>
              <input id="st-subject" className="input" required value={subject} onChange={(e) => setSubject(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="st-category">Category</label>
              <select id="st-category" className="input" value={category} onChange={(e) => setCategory(e.target.value as SupportTicket['category'])}>
                <option value="technical">Technical Issue</option>
                <option value="billing">Billing &amp; Plan</option>
                <option value="byo_db">BYO Database</option>
                <option value="feature">Feature Request</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="st-priority">Priority</label>
              <select id="st-priority" className="input" value={priority} onChange={(e) => setPriority(e.target.value as SupportTicket['priority'])}>
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>
          </div>
          <div className="field">
            <label htmlFor="st-message">Details</label>
            <textarea id="st-message" className="input" rows={4} required value={message} onChange={(e) => setMessage(e.target.value)} />
          </div>
          <div className="button-row">
            <button type="submit" className="button button--primary" disabled={createMutation.isPending}>
              {createMutation.isPending ? 'Submitting…' : 'Submit Ticket'}
            </button>
            <button type="button" className="button button--ghost" onClick={() => setShowForm(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="sa-support-split">
        <div className="surface-card stack sa-support-list">
          {tickets.length === 0 ? (
            <div className="empty-state">
              <LifeBuoy size={28} aria-hidden="true" />
              <p>No support tickets yet. Click &ldquo;New Ticket&rdquo; if you need help.</p>
            </div>
          ) : (
            <div className="sa-ticket-items">
              {tickets.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`sa-ticket-row${selectedId === t.id ? ' is-selected' : ''}`}
                  onClick={() => setSelectedId(t.id)}
                >
                  <div className="sa-ticket-row__top">
                    <strong>#{t.id} · {t.subject}</strong>
                    <span className="status-pill">{t.status.replace('_', ' ')}</span>
                  </div>
                  <div className="sa-ticket-row__meta">
                    <span>{t.category.toUpperCase()}</span>
                    <span>{new Date(t.updated_at).toLocaleDateString()}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="surface-card stack sa-support-detail">
          {!activeTicket ? (
            <div className="empty-state">
              <LifeBuoy size={28} aria-hidden="true" />
              <p>Select a ticket to view updates and replies.</p>
            </div>
          ) : (
            <>
              <div className="section-head">
                <div>
                  <h2>#{activeTicket.id} — {activeTicket.subject}</h2>
                  <p className="table-subtext">Status: {activeTicket.status.replace('_', ' ')} · Priority: {activeTicket.priority.toUpperCase()}</p>
                </div>
              </div>
              <div className="sa-ticket-thread">
                {(activeTicket.messages ?? []).map((msg) => (
                  <div
                    key={msg.id}
                    className={`sa-ticket-msg ${msg.sender_type === 'platform' ? 'sa-ticket-msg--platform' : 'sa-ticket-msg--tenant'}`}
                  >
                    <div className="sa-ticket-msg__head">
                      <strong>{msg.sender_name}</strong>
                      <span className="table-subtext">{new Date(msg.created_at).toLocaleString()}</span>
                    </div>
                    <p>{msg.message}</p>
                  </div>
                ))}
              </div>
              <form className="stack" onSubmit={handleReply}>
                <textarea
                  className="input"
                  rows={2}
                  required
                  placeholder="Write a follow-up message…"
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                />
                <div className="button-row">
                  <button type="submit" className="button button--primary button--small" disabled={replyMutation.isPending}>
                    <Send size={13} aria-hidden="true" /> Send Reply
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
