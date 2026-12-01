import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Bell,
  BellRing,
  Calendar,
  CalendarCheck2,
  CalendarClock,
  CalendarPlus,
  CheckSquare,
  ListChecks,
  Mail,
  MessageCircle,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Settings2,
  Trash2,
} from 'lucide-react';
import api, { getApiErrorMessage } from '../api/client';
import StatusToasts from '../components/StatusToasts';
import ModalCloseButton from '../components/ModalCloseButton';
import ConfirmDialog from '../components/ConfirmDialog';
import EmptyState from '../components/EmptyState';
import LoadingState from '../components/LoadingState';
import type { Ledger } from '../types/api';
import formatCurrency from '../utils/formatting';
import {
  GOOGLE_TASKS_URL,
  buildAppleCalendarIcs,
  buildAppleReminderIcs,
  buildGoogleCalendarUrl,
  buildGoogleTaskText,
  downloadIcsFile,
  type AmcVisitEventInput,
  type VisitFrequency,
} from '../utils/amcCalendar';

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
  next_visit_date: string | null;
  next_visit_time: string | null;
  visit_frequency: VisitFrequency;
  visit_notes: string | null;
  last_visit_at: string | null;
  company_name?: string;
  last_reminded_at: string | null;
  whatsapp_url: string | null;
  visit_whatsapp_url?: string | null;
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

export default function RemindersPage({ forcedTab }: { forcedTab?: TabKey }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const paramTab = searchParams.get('tab');
  const initialTab: TabKey = forcedTab ?? (paramTab === 'amc' || paramTab === 'settings' ? paramTab : 'queue');
  const [tab, setTabState] = useState<TabKey>(initialTab);

  useEffect(() => {
    const nextTab: TabKey = forcedTab ?? (paramTab === 'amc' || paramTab === 'settings' ? paramTab : 'queue');
    setTabState(nextTab);
  }, [forcedTab, paramTab]);

  function setTab(next: TabKey) {
    setTabState(next);
    if (next === 'queue') {
      searchParams.delete('tab');
      setSearchParams(searchParams, { replace: true });
    } else {
      setSearchParams({ tab: next }, { replace: true });
    }
  }
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [overdueInvoices, setOverdueInvoices] = useState<OverdueInvoiceItem[]>([]);
  const [expiringAmcs, setExpiringAmcs] = useState<AmcContractItem[]>([]);
  const [upcomingVisits, setUpcomingVisits] = useState<AmcContractItem[]>([]);
  const [visitWindow, setVisitWindow] = useState<'week' | 'month' | 'all'>('month');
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
  const [editingAmc, setEditingAmc] = useState<AmcContractItem | null>(null);
  const [deleteAmcTarget, setDeleteAmcTarget] = useState<AmcContractItem | null>(null);
  const defaultAmcForm = () => ({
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
    next_visit_date: '',
    next_visit_time: '10:00',
    visit_frequency: 'none' as VisitFrequency,
    visit_notes: '',
  });
  const [amcForm, setAmcForm] = useState(defaultAmcForm);

  async function loadAll() {
    try {
      setLoading(true);
      const [ovRes, amcRes, cfgRes, ledRes] = await Promise.all([
        api.get<{ overdue_invoices: OverdueInvoiceItem[]; expiring_amcs: AmcContractItem[]; upcoming_visits?: AmcContractItem[]; logs: ReminderLogItem[] }>('/reminders/overview'),
        api.get<AmcContractItem[]>('/reminders/amc'),
        api.get<ReminderSettingsData>('/reminders/settings'),
        api.get<{ items: Ledger[] }>('/ledgers/', { params: { page: 1, page_size: 200 } }),
      ]);
      setOverdueInvoices(ovRes.data.overdue_invoices);
      setExpiringAmcs(ovRes.data.expiring_amcs);
      setUpcomingVisits(ovRes.data.upcoming_visits || []);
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

  async function handleSendSingle(reminderType: 'overdue_invoice' | 'amc_renewal' | 'amc_visit', channel: 'email' | 'whatsapp', referenceId: number) {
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

  function openNewAmcModal() {
    setEditingAmc(null);
    setAmcForm(defaultAmcForm());
    setAmcModalOpen(true);
  }

  function openEditAmcModal(amc: AmcContractItem) {
    setEditingAmc(amc);
    setAmcForm({
      ledger_id: amc.ledger_id ? String(amc.ledger_id) : '',
      customer_name: amc.customer_name,
      customer_phone: amc.customer_phone || '',
      customer_email: amc.customer_email || '',
      contract_title: amc.contract_title,
      amount: String(amc.amount ?? 0),
      billing_cycle: amc.billing_cycle,
      start_date: amc.start_date,
      end_date: amc.end_date,
      auto_remind: amc.auto_remind,
      notes: amc.notes || '',
      next_visit_date: amc.next_visit_date || '',
      next_visit_time: amc.next_visit_time || '10:00',
      visit_frequency: amc.visit_frequency || 'none',
      visit_notes: amc.visit_notes || '',
    });
    setAmcModalOpen(true);
  }

  async function handleSaveAmc(e: React.FormEvent) {
    e.preventDefault();
    try {
      setError('');
      const payload = {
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
        next_visit_date: amcForm.next_visit_date || null,
        next_visit_time: amcForm.next_visit_date ? (amcForm.next_visit_time || null) : null,
        visit_frequency: amcForm.next_visit_date
          ? (amcForm.visit_frequency === 'none' ? 'one_time' : amcForm.visit_frequency)
          : 'none',
        visit_notes: amcForm.visit_notes || null,
      };
      if (editingAmc) {
        await api.put(`/reminders/amc/${editingAmc.id}`, { ...payload, status: editingAmc.status });
        setSuccess('AMC contract updated.');
      } else {
        await api.post('/reminders/amc', payload);
        setSuccess('AMC contract created.');
      }
      setAmcModalOpen(false);
      setEditingAmc(null);
      await loadAll();
    } catch (err) {
      setError(getApiErrorMessage(err, editingAmc ? 'Unable to update AMC contract' : 'Unable to create AMC contract'));
    }
  }

  async function handleCompleteVisit(amcId: number) {
    try {
      setError('');
      await api.post(`/reminders/amc/${amcId}/complete-visit`);
      setSuccess('Visit marked complete.');
      await loadAll();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to update visit status'));
    }
  }

  function toVisitInput(amc: AmcContractItem): AmcVisitEventInput | null {
    if (!amc.next_visit_date) return null;
    return {
      id: amc.id,
      contract_title: amc.contract_title,
      customer_name: amc.customer_name,
      customer_phone: amc.customer_phone,
      customer_email: amc.customer_email,
      company_name: amc.company_name,
      next_visit_date: amc.next_visit_date,
      next_visit_time: amc.next_visit_time,
      visit_frequency: amc.visit_frequency,
      visit_notes: amc.visit_notes,
    };
  }

  async function handleGoogleTask(amc: AmcContractItem) {
    const visit = toVisitInput(amc);
    if (!visit) return;
    const text = buildGoogleTaskText(visit);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setSuccess('Visit task copied to clipboard — paste into Google Tasks.');
      }
    } catch {
      setSuccess('Opening Google Tasks...');
    }
    window.open(GOOGLE_TASKS_URL, '_blank', 'noopener,noreferrer');
  }

  async function handleBrowserReminder(amc: AmcContractItem) {
    const visit = toVisitInput(amc);
    if (!visit) return;
    const summary = buildGoogleTaskText(visit);
    if (typeof Notification !== 'undefined') {
      const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
      if (perm === 'granted') {
        new Notification(`AMC Visit Reminder — ${amc.customer_name}`, {
          body: `${amc.contract_title} on ${amc.next_visit_date}${amc.next_visit_time ? ` at ${amc.next_visit_time}` : ''}`,
        });
        setSuccess('Reminder notification triggered.');
        return;
      }
    }
    if (amc.visit_whatsapp_url) {
      window.open(amc.visit_whatsapp_url, '_blank', 'noopener,noreferrer');
      setSuccess('Opened WhatsApp visit reminder.');
      return;
    }
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(summary);
      setSuccess('Visit reminder details copied to clipboard.');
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
          <button type="button" className="button button--secondary" onClick={openNewAmcModal}>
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

          <section className="panel stack">
            <div className="panel__header">
              <div>
                <p className="eyebrow">Service Visits</p>
                <h2 className="nav-panel__title">Upcoming AMC Visits ({upcomingVisits.length})</h2>
              </div>
            </div>
            {upcomingVisits.length === 0 ? (
              <EmptyState message="No AMC service visits due within your alert window." />
            ) : (
              <div className="table-list">
                {upcomingVisits.map((amc) => (
                  <article key={`visit-${amc.id}`} className="table-row">
                    <div className="table-row__meta">
                      <strong>{amc.contract_title} — {amc.customer_name}</strong>
                      <p className="table-subtext">
                        Visit {amc.next_visit_date}{amc.next_visit_time ? ` at ${amc.next_visit_time}` : ''}
                        {amc.visit_notes ? ` · ${amc.visit_notes}` : ''}
                      </p>
                    </div>
                    <div className="table-row__actions">
                      <button
                        type="button"
                        className="button button--secondary"
                        disabled={!amc.customer_email}
                        onClick={() => void handleSendSingle('amc_visit', 'email', amc.id)}
                      >
                        <Mail size={14} /> Email
                      </button>
                      <button
                        type="button"
                        className="button button--primary"
                        disabled={!amc.customer_phone}
                        onClick={() => void handleSendSingle('amc_visit', 'whatsapp', amc.id)}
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

      {!loading && tab === 'amc' ? (() => {
        const todayIso = new Date().toISOString().slice(0, 10);
        const cutoffDays = visitWindow === 'week' ? 7 : visitWindow === 'month' ? 30 : 36500;
        const cutoffIso = new Date(Date.now() + cutoffDays * 86400000).toISOString().slice(0, 10);
        const scheduledVisits = allAmcs
          .filter((a) => Boolean(a.next_visit_date) && (visitWindow === 'all' || (a.next_visit_date as string) <= cutoffIso))
          .sort((a, b) => (a.next_visit_date || '').localeCompare(b.next_visit_date || ''));

        return (
        <div className="stack">
          <section className="panel stack">
            <div className="panel__header">
              <div>
                <p className="eyebrow">Visit Calendar</p>
                <h2 className="nav-panel__title">Upcoming Visits Timeline ({scheduledVisits.length})</h2>
              </div>
              <div className="button-row">
                <button
                  type="button"
                  className={`button button--small ${visitWindow === 'week' ? 'button--primary' : 'button--secondary'}`}
                  onClick={() => setVisitWindow('week')}
                >
                  This Week (7d)
                </button>
                <button
                  type="button"
                  className={`button button--small ${visitWindow === 'month' ? 'button--primary' : 'button--secondary'}`}
                  onClick={() => setVisitWindow('month')}
                >
                  This Month (30d)
                </button>
                <button
                  type="button"
                  className={`button button--small ${visitWindow === 'all' ? 'button--primary' : 'button--secondary'}`}
                  onClick={() => setVisitWindow('all')}
                >
                  All Scheduled
                </button>
              </div>
            </div>
            {scheduledVisits.length === 0 ? (
              <EmptyState message="No AMC visits scheduled in this window. Edit an AMC contract to schedule a visit." />
            ) : (
              <div className="table-list">
                {scheduledVisits.map((amc) => {
                  const vDate = amc.next_visit_date as string;
                  const statusLabel = vDate < todayIso ? 'Overdue' : vDate === todayIso ? 'Today' : 'Upcoming';
                  return (
                    <article key={`timeline-${amc.id}`} className="table-row">
                      <div className="table-row__meta">
                        <strong>
                          {vDate}{amc.next_visit_time ? ` · ${amc.next_visit_time}` : ''} — {amc.contract_title}
                        </strong>
                        <p className="table-subtext">
                          [{statusLabel}] {amc.customer_name}
                          {amc.visit_frequency && amc.visit_frequency !== 'none' ? ` · ${amc.visit_frequency.replace('_', ' ')}` : ''}
                          {amc.visit_notes ? ` · ${amc.visit_notes}` : ''}
                        </p>
                      </div>
                      <div className="table-row__actions">
                        <a className="button button--secondary button--small" href={buildGoogleCalendarUrl(toVisitInput(amc)!)} target="_blank" rel="noopener noreferrer">
                          <CalendarPlus size={13} /> Google Cal
                        </a>
                        <button type="button" className="button button--secondary button--small" onClick={() => void handleCompleteVisit(amc.id)}>
                          <CalendarCheck2 size={13} /> Done
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

        <section className="panel stack">
          <div className="panel__header">
            <div>
              <p className="eyebrow">Contracts</p>
              <h2 className="nav-panel__title">All AMC Contracts</h2>
            </div>
            <button type="button" className="button button--primary" onClick={openNewAmcModal}>
              <Plus size={15} /> Add AMC
            </button>
          </div>
          {allAmcs.length === 0 ? (
            <EmptyState message="No AMC contracts yet. Add your first contract to automate renewal reminders." />
          ) : (
            <div className="table-list">
              {allAmcs.map((amc) => {
                const visit = toVisitInput(amc);
                return (
                  <article key={amc.id} className="table-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: '10px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                      <div className="table-row__meta">
                        <strong>{amc.contract_title}</strong>
                        <p className="table-subtext">
                          {amc.customer_name} · {amc.billing_cycle} · {formatCurrency(amc.amount)} · Ends {amc.end_date}
                        </p>
                        {amc.next_visit_date ? (
                          <p className="table-subtext">
                            <strong>Visit Scheduled:</strong> {amc.next_visit_date}
                            {amc.next_visit_time ? ` at ${amc.next_visit_time}` : ''}
                            {amc.visit_frequency && amc.visit_frequency !== 'none'
                              ? ` (${amc.visit_frequency.replace('_', ' ')})`
                              : ''}
                            {amc.visit_notes ? ` · ${amc.visit_notes}` : ''}
                          </p>
                        ) : (
                          <p className="table-subtext">
                            No visit scheduled{amc.last_visit_at ? ` · Last visit: ${amc.last_visit_at}` : ''}
                          </p>
                        )}
                      </div>
                      <div className="table-row__actions">
                        <button type="button" className="button button--secondary" onClick={() => openEditAmcModal(amc)}>
                          <Pencil size={14} /> Edit / Visit
                        </button>
                        {amc.next_visit_date ? (
                          <button type="button" className="button button--secondary" onClick={() => void handleCompleteVisit(amc.id)}>
                            <CalendarCheck2 size={14} /> Mark Visit Done
                          </button>
                        ) : null}
                        <button type="button" className="button button--secondary" onClick={() => void handleRenewAmc(amc.id)}>
                          <RefreshCw size={14} /> Renew
                        </button>
                        <button type="button" className="button button--danger" onClick={() => setDeleteAmcTarget(amc)}>
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                    {visit ? (
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', paddingTop: '6px', borderTop: '1px solid var(--border-subtle, var(--border-color))' }}>
                        <a
                          className="button button--secondary"
                          href={buildGoogleCalendarUrl(visit)}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <CalendarPlus size={14} /> Google Calendar
                        </a>
                        <button type="button" className="button button--secondary" onClick={() => void handleGoogleTask(amc)}>
                          <CheckSquare size={14} /> Google Tasks
                        </button>
                        <button type="button" className="button button--secondary" onClick={() => void handleBrowserReminder(amc)}>
                          <Bell size={14} /> Reminder
                        </button>
                        <button
                          type="button"
                          className="button button--secondary"
                          onClick={() => downloadIcsFile(`amc-visit-${amc.id}.ics`, buildAppleCalendarIcs(visit))}
                        >
                          <Calendar size={14} /> Apple Calendar
                        </button>
                        <button
                          type="button"
                          className="button button--secondary"
                          onClick={() => downloadIcsFile(`amc-reminder-${amc.id}.ics`, buildAppleReminderIcs(visit))}
                        >
                          <ListChecks size={14} /> Apple Reminders
                        </button>
                        {amc.visit_whatsapp_url ? (
                          <a
                            className="button button--secondary"
                            href={amc.visit_whatsapp_url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <MessageCircle size={14} /> WhatsApp Visit
                          </a>
                        ) : null}
                      </div>
                    ) : null}
                  </article>
                );
              })}
            </div>
          )}
        </section>
        </div>
        );
      })() : null}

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
                <h2 className="nav-panel__title">{editingAmc ? 'Edit AMC Contract & Visit Schedule' : 'New AMC Contract'}</h2>
                <ModalCloseButton onClick={() => setAmcModalOpen(false)} label="Close AMC modal" />
              </div>
              <form className="stack" onSubmit={(e) => void handleSaveAmc(e)}>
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
                  <div className="field">
                    <label htmlFor="amc-visit-date">Visit schedule date (optional)</label>
                    <input
                      id="amc-visit-date"
                      type="date"
                      className="input"
                      value={amcForm.next_visit_date}
                      onChange={(e) =>
                        setAmcForm((f) => ({
                          ...f,
                          next_visit_date: e.target.value,
                          visit_frequency: e.target.value && f.visit_frequency === 'none' ? 'one_time' : f.visit_frequency,
                        }))
                      }
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="amc-visit-time">Visit time</label>
                    <input
                      id="amc-visit-time"
                      type="time"
                      className="input"
                      disabled={!amcForm.next_visit_date}
                      value={amcForm.next_visit_time}
                      onChange={(e) => setAmcForm((f) => ({ ...f, next_visit_time: e.target.value }))}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="amc-visit-freq">Visit frequency</label>
                    <select
                      id="amc-visit-freq"
                      className="select"
                      disabled={!amcForm.next_visit_date}
                      value={amcForm.visit_frequency}
                      onChange={(e) => setAmcForm((f) => ({ ...f, visit_frequency: e.target.value as VisitFrequency }))}
                    >
                      <option value="one_time">One-time Visit</option>
                      <option value="monthly">Monthly Visit</option>
                      <option value="quarterly">Quarterly Visit</option>
                      <option value="half_yearly">Half Yearly Visit</option>
                      <option value="yearly">Yearly Visit</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="amc-visit-notes">Visit notes / technician instructions</label>
                    <input
                      id="amc-visit-notes"
                      className="input"
                      placeholder="e.g. Inspect DVR, clean cameras"
                      value={amcForm.visit_notes}
                      onChange={(e) => setAmcForm((f) => ({ ...f, visit_notes: e.target.value }))}
                    />
                  </div>
                </div>
                <div className="form-action-bar">
                  <button type="button" className="button button--secondary" onClick={() => setAmcModalOpen(false)}>Cancel</button>
                  <button type="submit" className="button button--primary">{editingAmc ? 'Update AMC Contract' : 'Save AMC Contract'}</button>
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
