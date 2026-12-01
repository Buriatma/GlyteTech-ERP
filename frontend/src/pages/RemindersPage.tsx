import { useEffect, useState } from 'react';
import { BellRing, CalendarClock, Mail, MessageCircle, Play, Plus, RefreshCw, Settings2, Trash2 } from 'lucide-react';
import api, { getApiErrorMessage } from '../api/client';
import StatusToasts from '../components/StatusToasts';
import ModalCloseButton from '../components/ModalCloseButton';
import ConfirmDialog from '../components/ConfirmDialog';
import EmptyState from '../components/EmptyState';
import LoadingState from '../components/LoadingState';
import type { Ledger } from '../types/api';
import formatCurrency from '../utils/formatting';

type TabKey = 'queue' | 'amc' | 'settings';

interface OverdueInvoiceItem {
  invoice_id: number;
  invoice_number: string;
  customer_name: string;
  customer_phone: string | null;
  customer_email: string | null;
  due_date: string | null;
  days_overdue: number;
  total_amount: number;
  remaining_amount: number;
  whatsapp_url: string | null;
}

interface AmcContractItem {
  id: number;
  ledger_id: number | null;
  customer_name: string;
  customer_phone: string | null;
  customer_email: string | null;
  contract_title: string;
  amount: number;
  billing_cycle: 'monthly' | 'quarterly' | 'half_yearly' | 'yearly';
  start_date: string;
  end_date: string;
  days_left: number;
  status: 'active' | 'renewed' | 'expired' | 'cancelled';
  auto_remind: boolean;
  notes: string | null;
  last_reminded_at: string | null;
  whatsapp_url: string | null;
}

interface ReminderLogItem {
  id: number;
  reminder_type: string;
  channel: string;
  reference_id: number;
  reference_label: string;
  recipient_name: string;
  recipient_contact: string | null;
  amount: number;
  due_date: string | null;
  status: string;
  detail: string | null;
  whatsapp_url: string | null;
  created_at: string;
}

interface ReminderSettingsData {
  enabled: boolean;
  email_enabled: boolean;
  whatsapp_enabled: boolean;
  overdue_repeat_days: number;
  amc_days_before: number;
  daily_run_time: string;
  whatsapp_webhook_url: string;
  whatsapp_api_token: string;
  last_run_at: string | null;
}

export default function RemindersPage() {
  const [tab, setTab] = useState<TabKey>('queue');
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [overdueInvoices, setOverdueInvoices] = useState<OverdueInvoiceItem[]>([]);
  const [expiringAmcs, setExpiringAmcs] = useState<AmcContractItem[]>([]);
  const [allAmcs, setAllAmcs] = useState<AmcContractItem[]>([]);
  const [logs, setLogs] = useState<ReminderLogItem[]>([]);
  const [ledgers, setLedgers] = useState<Ledger[]>([]);

  const [settings, setSettings] = useState<ReminderSettingsData>({
    enabled: true,
    email_enabled: true,
    whatsapp_enabled: true,
    overdue_repeat_days: 3,
    amc_days_before: 15,
    daily_run_time: '09:00',
    whatsapp_webhook_url: '',
    whatsapp_api_token: '',
    last_run_at: null,
  });

  const [amcModalOpen, setAmcModalOpen] = useState(false);
  const [deleteAmcTarget, setDeleteAmcTarget] = useState<AmcContractItem | null>(null);
  const [amcForm, setAmcForm] = useState({
    ledger_id: '',
    customer_name: '',
    customer_phone: '',
    customer_email: '',
    contract_title: '',
    amount: '0',
    billing_cycle: 'yearly' as AmcContractItem['billing_cycle'],
    start_date: new Date().toISOString().slice(0, 10),
    end_date: new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10),
    auto_remind: true,
    notes: '',
  });

  async function loadAll() {
    try {
      setLoading(true);
      const [ovRes, amcRes, cfgRes, ledRes] = await Promise.all([
        api.get<{ overdue_invoices: OverdueInvoiceItem[]; expiring_amcs: AmcContractItem[]; logs: ReminderLogItem[] }>('/reminders/overview'),
        api.get<AmcContractItem[]>('/reminders/amc'),
        api.get<ReminderSettingsData>('/reminders/settings'),
        api.get<{ items: Ledger[] }>('/ledgers/', { params: { page: 1, page_size: 200 } }),
      ]);
      setOverdueInvoices(ovRes.data.overdue_invoices);
      setExpiringAmcs(ovRes.data.expiring_amcs);
      setLogs(ovRes.data.logs);
      setAllAmcs(amcRes.data);
      setSettings(cfgRes.data);
      setLedgers(ledRes.data.items || []);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load reminders and AMC contracts'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function handleRunNow() {
    try {
      setRunning(true);
      setError('');
      const res = await api.post<{ emails_sent: number; whatsapp_processed: number; errors: number }>('/reminders/run-now');
      setSuccess(`Reminder run complete: ${res.data.emails_sent} email(s) sent, ${res.data.whatsapp_processed} WhatsApp reminder(s) processed.`);
      await loadAll();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to run scheduled reminders'));
    } finally {
      setRunning(false);
    }
  }

  async function handleSendSingle(reminderType: 'overdue_invoice' | 'amc_renewal', channel: 'email' | 'whatsapp', referenceId: number) {
    try {
      setError('');
      const res = await api.post<{ status: string; detail: string; whatsapp_url: string | null }>('/reminders/send-single', {
        reminder_type: reminderType,
        channel,
        reference_id: referenceId,
      });
      if (channel === 'whatsapp' && res.data.whatsapp_url && res.data.status === 'whatsapp_ready') {
        window.open(res.data.whatsapp_url, '_blank', 'noopener,noreferrer');
      }
      setSuccess(res.data.detail || 'Reminder processed.');
      await loadAll();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to send reminder'));
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    try {
      setError('');
      await api.put('/reminders/settings', settings);
      setSuccess('Automation settings saved.');
      await loadAll();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to save settings'));
    }
  }

  async function handleCreateAmc(e: React.FormEvent) {
    e.preventDefault();
    try {
      setError('');
      await api.post('/reminders/amc', {
        ledger_id: amcForm.ledger_id ? Number(amcForm.ledger_id) : null,
        customer_name: amcForm.customer_name,
        customer_phone: amcForm.customer_phone,
        customer_email: amcForm.customer_email,
        contract_title: amcForm.contract_title,
        amount: Number(amcForm.amount || 0),
        billing_cycle: amcForm.billing_cycle,
        start_date: amcForm.start_date,
        end_date: amcForm.end_date,
        auto_remind: amcForm.auto_remind,
        notes: amcForm.notes,
      });
      setAmcModalOpen(false);
      setSuccess('AMC contract created.');
      await loadAll();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to create AMC contract'));
    }
  }

  async function handleRenewAmc(amcId: number) {
    try {
      await api.post(`/reminders/amc/${amcId}/renew`);
      setSuccess('AMC contract renewed for the next cycle.');
      await loadAll();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to renew AMC contract'));
    }
  }

  async function handleDeleteAmc() {
    if (!deleteAmcTarget) return;
    try {
      await api.delete(`/reminders/amc/${deleteAmcTarget.id}`);
      setDeleteAmcTarget(null);
      setSuccess('AMC contract deleted.');
      await loadAll();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to delete AMC contract'));
    }
  }

  return (
    <div className="page-grid">
      <section className="page-hero">
        <div>
          <p className="eyebrow">Automation</p>
          <h1 className="page-title">Payment Reminders &amp; AMC Renewals</h1>
          <p className="section-copy">
            Automated WhatsApp &amp; Email follow-ups for overdue invoices and recurring Annual Maintenance Contracts.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button type="button" className="button button--secondary" onClick={() => setAmcModalOpen(true)}>
            <Plus size={16} /> New AMC Contract
          </button>
          <button type="button" className="button button--primary" disabled={running} onClick={() => void handleRunNow()}>
            <Play size={16} /> {running ? 'Running...' : 'Run Scheduled Reminders Now'}
          </button>
        </div>
      </section>

      <StatusToasts error={error} success={success} onClearError={() => setError('')} onClearSuccess={() => setSuccess('')} />

      <div className="company-tabs" role="tablist" aria-label="Reminders sections">
        <button type="button" className={`company-tab${tab === 'queue' ? ' company-tab--active' : ''}`} onClick={() => setTab('queue')}>
          <BellRing size={15} /> Due Queue ({overdueInvoices.length + expiringAmcs.length})
        </button>
        <button type="button" className={`company-tab${tab === 'amc' ? ' company-tab--active' : ''}`} onClick={() => setTab('amc')}>
          <CalendarClock size={15} /> AMC Contracts ({allAmcs.length})
        </button>
        <button type="button" className={`company-tab${tab === 'settings' ? ' company-tab--active' : ''}`} onClick={() => setTab('settings')}>
          <Settings2 size={15} /> Schedule &amp; Logs ({logs.length})
        </button>
      </div>

      {loading ? (
        <section className="panel"><LoadingState message="Loading reminders..." /></section>
      ) : null}

      {!loading && tab === 'queue' ? (
        <div className="stack">
          <section className="panel stack">
            <div className="panel__header">
              <div>
                <p className="eyebrow">Receivables</p>
                <h2 className="nav-panel__title">Overdue Invoices ({overdueInvoices.length})</h2>
              </div>
            </div>
            {overdueInvoices.length === 0 ? (
              <EmptyState message="No overdue invoices right now." />
            ) : (
              <div className="table-list">
                {overdueInvoices.map((inv) => (
                  <article key={inv.invoice_id} className="table-row">
                    <div className="table-row__meta">
                      <strong>{inv.invoice_number} — {inv.customer_name}</strong>
                      <p className="table-subtext">
                        Due {inv.due_date} ({inv.days_overdue} days overdue) · Balance {formatCurrency(inv.remaining_amount)}
                      </p>
                      <p className="table-subtext">
                        {inv.customer_email || 'No email'} · {inv.customer_phone || 'No phone'}
                      </p>
                    </div>
                    <div className="table-row__actions">
                      <button
                        type="button"
                        className="button button--secondary"
                        disabled={!inv.customer_email}
                        onClick={() => void handleSendSingle('overdue_invoice', 'email', inv.invoice_id)}
                      >
                        <Mail size={14} /> Email
                      </button>
                      <button
                        type="button"
                        className="button button--primary"
                        disabled={!inv.customer_phone}
                        onClick={() => void handleSendSingle('overdue_invoice', 'whatsapp', inv.invoice_id)}
                      >
                        <MessageCircle size={14} /> WhatsApp
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          <section className="panel stack">
            <div className="panel__header">
              <div>
                <p className="eyebrow">Renewals</p>
                <h2 className="nav-panel__title">Expiring &amp; Due AMC Contracts ({expiringAmcs.length})</h2>
              </div>
            </div>
            {expiringAmcs.length === 0 ? (
              <EmptyState message="No AMC renewals due within your alert window." />
            ) : (
              <div className="table-list">
                {expiringAmcs.map((amc) => (
                  <article key={amc.id} className="table-row">
                    <div className="table-row__meta">
                      <strong>{amc.contract_title} — {amc.customer_name}</strong>
                      <p className="table-subtext">
                        Renewal due {amc.end_date} ({amc.days_left < 0 ? `${Math.abs(amc.days_left)} days overdue` : `in ${amc.days_left} days`}) · {formatCurrency(amc.amount)}
                      </p>
                    </div>
                    <div className="table-row__actions">
                      <button
                        type="button"
                        className="button button--secondary"
                        disabled={!amc.customer_email}
                        onClick={() => void handleSendSingle('amc_renewal', 'email', amc.id)}
                      >
                        <Mail size={14} /> Email
                      </button>
                      <button
                        type="button"
                        className="button button--primary"
                        disabled={!amc.customer_phone}
                        onClick={() => void handleSendSingle('amc_renewal', 'whatsapp', amc.id)}
                      >
                        <MessageCircle size={14} /> WhatsApp
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : null}

      {!loading && tab === 'amc' ? (
        <section className="panel stack">
          <div className="panel__header">
            <div>
              <p className="eyebrow">Contracts</p>
              <h2 className="nav-panel__title">All AMC Contracts</h2>
            </div>
            <button type="button" className="button button--primary" onClick={() => setAmcModalOpen(true)}>
              <Plus size={15} /> Add AMC
            </button>
          </div>
          {allAmcs.length === 0 ? (
            <EmptyState message="No AMC contracts yet. Add your first contract to automate renewal reminders." />
          ) : (
            <div className="table-list">
              {allAmcs.map((amc) => (
                <article key={amc.id} className="table-row">
                  <div className="table-row__meta">
                    <strong>{amc.contract_title}</strong>
                    <p className="table-subtext">
                      {amc.customer_name} · {amc.billing_cycle} · {formatCurrency(amc.amount)} · Ends {amc.end_date}
                    </p>
                  </div>
                  <div className="table-row__actions">
                    <button type="button" className="button button--secondary" onClick={() => void handleRenewAmc(amc.id)}>
                      <RefreshCw size={14} /> Renew
                    </button>
                    <button type="button" className="button button--danger" onClick={() => setDeleteAmcTarget(amc)}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {!loading && tab === 'settings' ? (
        <div className="stack">
          <section className="panel stack">
            <div className="panel__header">
              <div>
                <p className="eyebrow">Configuration</p>
                <h2 className="nav-panel__title">Scheduler &amp; Channel Settings</h2>
              </div>
            </div>
            <form className="stack" onSubmit={(e) => void handleSaveSettings(e)}>
              <div className="field-grid">
                <div className="field">
                  <label>
                    <input
                      type="checkbox"
                      checked={settings.enabled}
                      onChange={(e) => setSettings((s) => ({ ...s, enabled: e.target.checked }))}
                    />{' '}
                    Enable automated daily reminder scheduler
                  </label>
                </div>
                <div className="field">
                  <label>
                    <input
                      type="checkbox"
                      checked={settings.email_enabled}
                      onChange={(e) => setSettings((s) => ({ ...s, email_enabled: e.target.checked }))}
                    />{' '}
                    Send Email reminders
                  </label>
                </div>
                <div className="field">
                  <label>
                    <input
                      type="checkbox"
                      checked={settings.whatsapp_enabled}
                      onChange={(e) => setSettings((s) => ({ ...s, whatsapp_enabled: e.target.checked }))}
                    />{' '}
                    Enable WhatsApp reminders
                  </label>
                </div>
                <div className="field">
                  <label htmlFor="rem-repeat-days">Repeat overdue reminder every (days)</label>
                  <input
                    id="rem-repeat-days"
                    type="number"
                    min={1}
                    className="input"
                    value={settings.overdue_repeat_days}
                    onChange={(e) => setSettings((s) => ({ ...s, overdue_repeat_days: Number(e.target.value || 3) }))}
                  />
                </div>
                <div className="field">
                  <label htmlFor="rem-amc-days">AMC alert window (days before expiry)</label>
                  <input
                    id="rem-amc-days"
                    type="number"
                    min={1}
                    className="input"
                    value={settings.amc_days_before}
                    onChange={(e) => setSettings((s) => ({ ...s, amc_days_before: Number(e.target.value || 15) }))}
                  />
                </div>
                <div className="field">
                  <label htmlFor="rem-webhook">WhatsApp API / Webhook URL (optional)</label>
                  <input
                    id="rem-webhook"
                    className="input"
                    value={settings.whatsapp_webhook_url}
                    onChange={(e) => setSettings((s) => ({ ...s, whatsapp_webhook_url: e.target.value }))}
                    placeholder="https://your-whatsapp-gateway.example/send"
                  />
                  <small className="field-hint">Leave blank to generate 1-click WhatsApp links automatically.</small>
                </div>
                <div className="field">
                  <label htmlFor="rem-token">WhatsApp API Bearer Token (optional)</label>
                  <input
                    id="rem-token"
                    type="password"
                    className="input"
                    value={settings.whatsapp_api_token}
                    onChange={(e) => setSettings((s) => ({ ...s, whatsapp_api_token: e.target.value }))}
                    placeholder="Optional bearer token"
                  />
                </div>
              </div>
              <div className="form-action-bar">
                <span className="form-action-bar__meta">
                  {settings.last_run_at ? `Last automated run: ${new Date(settings.last_run_at).toLocaleString()}` : 'Not run yet'}
                </span>
                <button type="submit" className="button button--primary">Save Settings</button>
              </div>
            </form>
          </section>

          <section className="panel stack">
            <div className="panel__header">
              <div>
                <p className="eyebrow">Audit Trail</p>
                <h2 className="nav-panel__title">Recent Reminder Logs</h2>
              </div>
            </div>
            {logs.length === 0 ? (
              <EmptyState message="No reminders have been triggered yet." />
            ) : (
              <div className="table-list">
                {logs.map((log) => (
                  <article key={log.id} className="table-row">
                    <div className="table-row__meta">
                      <strong>[{log.channel.toUpperCase()}] {log.reference_label} — {log.recipient_name}</strong>
                      <p className="table-subtext">
                        {log.status} · {log.detail} · {new Date(log.created_at).toLocaleString()}
                      </p>
                    </div>
                    {log.whatsapp_url ? (
                      <div className="table-row__actions">
                        <a className="button button--secondary" href={log.whatsapp_url} target="_blank" rel="noopener noreferrer">
                          Open WhatsApp
                        </a>
                      </div>
                    ) : null}
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : null}

      {amcModalOpen ? (
        <div className="modal-overlay" role="dialog" aria-modal="true" onClick={() => setAmcModalOpen(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="panel stack">
              <div className="panel__header">
                <h2 className="nav-panel__title">New AMC Contract</h2>
                <ModalCloseButton onClick={() => setAmcModalOpen(false)} label="Close AMC modal" />
              </div>
              <form className="stack" onSubmit={(e) => void handleCreateAmc(e)}>
                <div className="field">
                  <label htmlFor="amc-ledger">Link Customer (optional)</label>
                  <select
                    id="amc-ledger"
                    className="select"
                    value={amcForm.ledger_id}
                    onChange={(e) => {
                      const lid = e.target.value;
                      const found = ledgers.find((l) => String(l.id) === lid);
                      setAmcForm((f) => ({
                        ...f,
                        ledger_id: lid,
                        customer_name: found ? found.name : f.customer_name,
                        customer_phone: found ? (found.phone_number || '') : f.customer_phone,
                        customer_email: found ? (found.email || '') : f.customer_email,
                      }));
                    }}
                  >
                    <option value="">Select customer...</option>
                    {ledgers.map((l) => (
                      <option key={l.id} value={l.id}>{l.name}</option>
                    ))}
                  </select>
                </div>
                <div className="field-grid">
                  <div className="field">
                    <label htmlFor="amc-customer">Customer name *</label>
                    <input id="amc-customer" className="input" required value={amcForm.customer_name} onChange={(e) => setAmcForm((f) => ({ ...f, customer_name: e.target.value }))} />
                  </div>
                  <div className="field">
                    <label htmlFor="amc-title">Contract title *</label>
                    <input id="amc-title" className="input" required placeholder="Annual CCTV & Server AMC" value={amcForm.contract_title} onChange={(e) => setAmcForm((f) => ({ ...f, contract_title: e.target.value }))} />
                  </div>
                  <div className="field">
                    <label htmlFor="amc-phone">Phone / WhatsApp</label>
                    <input id="amc-phone" className="input" value={amcForm.customer_phone} onChange={(e) => setAmcForm((f) => ({ ...f, customer_phone: e.target.value }))} />
                  </div>
                  <div className="field">
                    <label htmlFor="amc-email">Email</label>
                    <input id="amc-email" type="email" className="input" value={amcForm.customer_email} onChange={(e) => setAmcForm((f) => ({ ...f, customer_email: e.target.value }))} />
                  </div>
                  <div className="field">
                    <label htmlFor="amc-amount">Contract amount</label>
                    <input id="amc-amount" type="number" step="0.01" className="input" value={amcForm.amount} onChange={(e) => setAmcForm((f) => ({ ...f, amount: e.target.value }))} />
                  </div>
                  <div className="field">
                    <label htmlFor="amc-cycle">Billing cycle</label>
                    <select id="amc-cycle" className="select" value={amcForm.billing_cycle} onChange={(e) => setAmcForm((f) => ({ ...f, billing_cycle: e.target.value as AmcContractItem['billing_cycle'] }))}>
                      <option value="monthly">Monthly</option>
                      <option value="quarterly">Quarterly</option>
                      <option value="half_yearly">Half Yearly</option>
                      <option value="yearly">Yearly</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="amc-start">Start date</label>
                    <input id="amc-start" type="date" className="input" required value={amcForm.start_date} onChange={(e) => setAmcForm((f) => ({ ...f, start_date: e.target.value }))} />
                  </div>
                  <div className="field">
                    <label htmlFor="amc-end">Renewal due date</label>
                    <input id="amc-end" type="date" className="input" required value={amcForm.end_date} onChange={(e) => setAmcForm((f) => ({ ...f, end_date: e.target.value }))} />
                  </div>
                </div>
                <div className="form-action-bar">
                  <button type="button" className="button button--secondary" onClick={() => setAmcModalOpen(false)}>Cancel</button>
                  <button type="submit" className="button button--primary">Save AMC Contract</button>
                </div>
              </form>
            </div>
          </div>
        </div>
      ) : null}

      {deleteAmcTarget ? (
        <ConfirmDialog
          title="Delete AMC Contract"
          message={`Delete "${deleteAmcTarget.contract_title}"?`}
          confirmText="Delete"
          danger
          onConfirm={() => void handleDeleteAmc()}
          onCancel={() => setDeleteAmcTarget(null)}
        />
      ) : null}
    </div>
  );
}
