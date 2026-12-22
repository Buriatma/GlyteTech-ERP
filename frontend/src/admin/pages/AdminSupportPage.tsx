import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LifeBuoy, Search, Send } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { getApiErrorMessage } from '../../api/client';
import {
  fetchPlatformTicket,
  fetchPlatformTickets,
  replyPlatformTicket,
  updatePlatformTicket,
  type SupportTicket,
} from '../../api/superAdmin';

export default function AdminSupportPage() {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [replyText, setReplyText] = useState('');
  const [replyStatus, setReplyStatus] = useState<'waiting_user' | 'in_progress' | 'resolved'>('waiting_user');
  const [error, setError] = useState<string | null>(null);

  const listQuery = useQuery({
    queryKey: ['super-admin', 'tickets', statusFilter, priorityFilter, search],
    queryFn: () =>
      fetchPlatformTickets({
        status: statusFilter,
        priority: priorityFilter,
        q: search || undefined,
      }),
  });

  const detailQuery = useQuery({
    queryKey: ['super-admin', 'ticket', selectedId],
    queryFn: () => fetchPlatformTicket(selectedId!),
    enabled: selectedId !== null,
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, payload }: { id: number; payload: Parameters<typeof updatePlatformTicket>[1] }) =>
      updatePlatformTicket(id, payload),
    onSuccess: () => {
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'tickets'] });
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'ticket', selectedId] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to update ticket.')),
  });

  const replyMutation = useMutation({
    mutationFn: ({ id, message, status }: { id: number; message: string; status: 'waiting_user' | 'in_progress' | 'resolved' }) =>
      replyPlatformTicket(id, { message, status }),
    onSuccess: () => {
      setError(null);
      setReplyText('');
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'tickets'] });
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'ticket', selectedId] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to send reply.')),
  });

  const tickets = listQuery.data?.items ?? [];
  const activeTicket = detailQuery.data;

  const handleReply = (e: FormEvent) => {
    e.preventDefault();
    if (!selectedId || !replyText.trim()) return;
    replyMutation.mutate({ id: selectedId, message: replyText.trim(), status: replyStatus });
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <p className="eyebrow">Customer Support</p>
          <h1>Support Tickets &amp; Inbox</h1>
          <p className="page-head__sub">
            Triage tenant billing, technical, and BYO database requests in one unified support queue.
          </p>
        </div>
      </div>

      {error && <div className="banner banner--error">{error}</div>}

      <div className="sa-support-split">
        <section className="surface-card stack sa-support-list">
          <div className="sa-toolbar">
            <div className="sa-search">
              <Search size={15} aria-hidden="true" />
              <input
                type="search"
                className="input"
                placeholder="Search subject…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <select className="input sa-filter" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="all">All statuses</option>
              <option value="open">Open</option>
              <option value="in_progress">In Progress</option>
              <option value="waiting_user">Waiting User</option>
              <option value="resolved">Resolved</option>
              <option value="closed">Closed</option>
            </select>
            <select className="input sa-filter" value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)}>
              <option value="all">All priorities</option>
              <option value="urgent">Urgent</option>
              <option value="high">High</option>
              <option value="normal">Normal</option>
              <option value="low">Low</option>
            </select>
          </div>

          {tickets.length === 0 ? (
            <div className="empty-state">
              <LifeBuoy size={28} aria-hidden="true" />
              <p>No support tickets match the current filter.</p>
            </div>
          ) : (
            <div className="sa-ticket-items">
              {tickets.map((t: SupportTicket) => (
                <button
                  key={t.id}
                  type="button"
                  className={`sa-ticket-row${selectedId === t.id ? ' is-selected' : ''}`}
                  onClick={() => setSelectedId(t.id)}
                >
                  <div className="sa-ticket-row__top">
                    <strong>#{t.id} · {t.subject}</strong>
                    <span className={`status-pill ${t.status === 'resolved' || t.status === 'closed' ? 'status-pill--success' : 'status-pill--accent'}`}>
                      {t.status.replace('_', ' ')}
                    </span>
                  </div>
                  <div className="sa-ticket-row__meta">
                    <span>{t.company_name || t.user_email || 'Tenant'}</span>
                    <span>{t.priority.toUpperCase()} · {t.category.toUpperCase()}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="surface-card stack sa-support-detail">
          {!activeTicket ? (
            <div className="empty-state">
              <LifeBuoy size={28} aria-hidden="true" />
              <p>Select a ticket from the inbox to inspect the conversation and reply.</p>
            </div>
          ) : (
            <>
              <div className="section-head">
                <div>
                  <h2>#{activeTicket.id} — {activeTicket.subject}</h2>
                  <p className="table-subtext">
                    {activeTicket.company_name || 'No company'} · {activeTicket.user_name || activeTicket.user_email}
                  </p>
                </div>
                <div className="button-row">
                  <select
                    className="input input--compact"
                    value={activeTicket.status}
                    onChange={(e) =>
                      updateMutation.mutate({
                        id: activeTicket.id,
                        payload: { status: e.target.value as SupportTicket['status'] },
                      })
                    }
                  >
                    <option value="open">Open</option>
                    <option value="in_progress">In Progress</option>
                    <option value="waiting_user">Waiting User</option>
                    <option value="resolved">Resolved</option>
                    <option value="closed">Closed</option>
                  </select>
                  <select
                    className="input input--compact"
                    value={activeTicket.priority}
                    onChange={(e) =>
                      updateMutation.mutate({
                        id: activeTicket.id,
                        payload: { priority: e.target.value as SupportTicket['priority'] },
                      })
                    }
                  >
                    <option value="low">Low</option>
                    <option value="normal">Normal</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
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
                  rows={3}
                  required
                  placeholder="Write a reply to the tenant…"
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                />
                <div className="sa-toolbar">
                  <select
                    className="input sa-filter"
                    value={replyStatus}
                    onChange={(e) => setReplyStatus(e.target.value as 'waiting_user' | 'in_progress' | 'resolved')}
                  >
                    <option value="waiting_user">Mark: Waiting User</option>
                    <option value="in_progress">Mark: In Progress</option>
                    <option value="resolved">Mark: Resolved</option>
                  </select>
                  <button type="submit" className="button button--primary" disabled={replyMutation.isPending}>
                    <Send size={14} aria-hidden="true" /> {replyMutation.isPending ? 'Sending…' : 'Send Reply'}
                  </button>
                </div>
              </form>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
