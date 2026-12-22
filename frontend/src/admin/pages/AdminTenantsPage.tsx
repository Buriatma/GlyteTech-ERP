import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, EyeOff, Plus, Search, SlidersHorizontal, X } from 'lucide-react';
import { FormEvent, useState } from 'react';
import api, { getApiErrorMessage } from '../../api/client';
import { GSTIN_LENGTH, gstinError } from '../../utils/gstin';
import {
  createTenantManually,
  fetchTenants,
  impersonateTenant,
  updateTenant,
  type PlanTier,
  type TenantSummary,
} from '../../api/superAdmin';
import { useAuth } from '../../context/AuthContext';

function maskText(value: string | null | undefined): string {
  if (!value) return '—';
  if (value.includes('@')) {
    const [local, domain] = value.split('@');
    return `${local.slice(0, 2)}***@${domain}`;
  }
  if (value.length <= 4) return '****';
  return `${value.slice(0, 2)}••••${value.slice(-2)}`;
}

function toDateInputValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

function addMonthsIso(currentIso: string | null | undefined, months: number): string {
  const base = currentIso ? new Date(currentIso) : new Date();
  const effective = Number.isNaN(base.getTime()) || base < new Date() ? new Date() : base;
  effective.setMonth(effective.getMonth() + months);
  return effective.toISOString();
}

export default function AdminTenantsPage() {
  const queryClient = useQueryClient();
  const { platformRole, platformPermissions } = useAuth();
  const [privacyMode, setPrivacyMode] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'suspended'>('all');
  const [planFilter, setPlanFilter] = useState<'all' | PlanTier>('all');
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [selectedTenantId, setSelectedTenantId] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [adminGstNote, setAdminGstNote] = useState('');
  const [adminGstLoading, setAdminGstLoading] = useState(false);
  const [lastAdminGst, setLastAdminGst] = useState('');

  const runAdminGstLookup = async (rawGst: string) => {
    const normalized = rawGst.trim().toUpperCase();
    if (!normalized || normalized.length !== GSTIN_LENGTH || gstinError(normalized) || normalized === lastAdminGst) {
      return;
    }
    try {
      setAdminGstLoading(true);
      setLastAdminGst(normalized);
      const res = await api.get<{
        trade_name?: string | null;
        legal_name?: string | null;
        address?: string | null;
        state_name?: string | null;
      }>(`/ledgers/gstin-lookup/${encodeURIComponent(normalized)}`);
      const fetchedName = (res.data.trade_name || res.data.legal_name || '').trim();
      const fetchedAddr = (res.data.address || '').trim();
      if (fetchedName && !newName.trim()) setNewName(fetchedName);
      if (fetchedAddr && !newAddress.trim()) setNewAddress(fetchedAddr);
      if (fetchedName) {
        setAdminGstNote(`Fetched from GST Portal: ${fetchedName}${res.data.state_name ? ` (${res.data.state_name})` : ''}`);
      } else if (res.data.state_name) {
        setAdminGstNote(`Valid GSTIN · State: ${res.data.state_name}`);
      }
    } catch {
      setAdminGstNote('');
    } finally {
      setAdminGstLoading(false);
    }
  };
  const [error, setError] = useState<string | null>(null);

  const [newName, setNewName] = useState('');
  const [newAddress, setNewAddress] = useState('');
  const [newGst, setNewGst] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newOwnerName, setNewOwnerName] = useState('');
  const [newOwnerEmail, setNewOwnerEmail] = useState('');
  const [newOwnerPassword, setNewOwnerPassword] = useState('');
  const [newPlanTier, setNewPlanTier] = useState<PlanTier>('free');
  const [newExpiryDate, setNewExpiryDate] = useState('');
  const [newMaxUsers, setNewMaxUsers] = useState('1');
  const [newMaxInvoices, setNewMaxInvoices] = useState('50');
  const [newAllowGlyteTech, setNewAllowGlyteTech] = useState(false);

  const canWriteTenants = platformRole === 'super_admin' || platformPermissions.includes('tenants:write');
  const canCreateTenants = platformRole === 'super_admin' || platformPermissions.includes('tenants:create');
  const canGateTemplates = platformRole === 'super_admin' || platformPermissions.includes('tenants:templates');

  const tenantsQuery = useQuery({
    queryKey: ['super-admin', 'tenants', search, statusFilter, planFilter],
    queryFn: () =>
      fetchTenants({
        q: search || undefined,
        status: statusFilter,
        plan: planFilter,
      }),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, payload }: { id: number; payload: Parameters<typeof updateTenant>[1] }) =>
      updateTenant(id, payload),
    onSuccess: (updated) => {
      setError(null);
      setNotice(`Updated ${updated.name}.`);
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'tenants'] });
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'overview'] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to update tenant.')),
  });

  const createMutation = useMutation({
    mutationFn: createTenantManually,
    onSuccess: (created) => {
      setError(null);
      setNotice(`Created business "${created.name}".`);
      setShowCreateForm(false);
      setNewName('');
      setNewAddress('');
      setNewGst('');
      setNewPhone('');
      setNewOwnerName('');
      setNewOwnerEmail('');
      setNewOwnerPassword('');
      setNewExpiryDate('');
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'tenants'] });
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'overview'] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to create business.')),
  });

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    createMutation.mutate({
      name: newName.trim(),
      address: newAddress.trim(),
      gst: newGst.trim() || null,
      phone_number: newPhone.trim() || null,
      owner_name: newOwnerName.trim(),
      owner_email: newOwnerEmail.trim(),
      owner_password: newOwnerPassword.trim() || null,
      plan_tier: newPlanTier,
      plan_expires_at: newExpiryDate ? new Date(`${newExpiryDate}T23:59:59Z`).toISOString() : null,
      max_users: newMaxUsers ? Number(newMaxUsers) : null,
      max_invoices_per_month: newMaxInvoices ? Number(newMaxInvoices) : null,
      allow_glytetech_templates: newAllowGlyteTech,
    });
  };

  const tenants = tenantsQuery.data?.items ?? [];
  const selectedTenant = tenants.find((t) => t.id === selectedTenantId) ?? null;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <p className="eyebrow">Tenants &amp; Subscriptions</p>
          <h1>Businesses &amp; Plans</h1>
          <p className="page-head__sub">
            Click any business row to open the Tenant Inspector drawer for plan, quotas, validity calendar, and template controls.
          </p>
        </div>
        <div className="button-row">
          <button
            type="button"
            className="button button--ghost button--small"
            onClick={() => setPrivacyMode((prev) => !prev)}
          >
            {privacyMode ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
            {privacyMode ? 'Privacy Mode: Masked' : 'Privacy Mode: Revealed'}
          </button>
          {canCreateTenants && (
            <button
              type="button"
              className="button button--primary button--small"
              onClick={() => setShowCreateForm((v) => !v)}
            >
              <Plus size={15} aria-hidden="true" /> Add Business
            </button>
          )}
        </div>
      </div>

      {notice && <div className="banner banner--success">{notice}</div>}
      {error && <div className="banner banner--error">{error}</div>}

      {showCreateForm && canCreateTenants && (
        <form className="surface-card stack" onSubmit={handleCreate}>
          <h2>Manually Provision Business</h2>
          <div className="sa-form-grid">
            <div className="field">
              <label htmlFor="sa-new-name">Business Name</label>
              <input id="sa-new-name" className="input" required value={newName} onChange={(e) => setNewName(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="sa-new-address">Address</label>
              <input id="sa-new-address" className="input" required value={newAddress} onChange={(e) => setNewAddress(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="sa-new-gst">GSTIN (optional)</label>
              <input
                id="sa-new-gst"
                className="input"
                value={newGst}
                onChange={(e) => {
                  const val = e.target.value.toUpperCase();
                  setNewGst(val);
                  if (val.trim().length === GSTIN_LENGTH && !gstinError(val)) {
                    void runAdminGstLookup(val);
                  } else {
                    setAdminGstNote('');
                  }
                }}
              />
              {(adminGstLoading || adminGstNote) && (
                <small className="field-hint">{adminGstLoading ? 'Fetching GSTIN details…' : adminGstNote}</small>
              )}
            </div>
            <div className="field">
              <label htmlFor="sa-new-phone">Phone (optional)</label>
              <input id="sa-new-phone" className="input" value={newPhone} onChange={(e) => setNewPhone(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="sa-owner-name">Owner Name</label>
              <input id="sa-owner-name" className="input" required value={newOwnerName} onChange={(e) => setNewOwnerName(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="sa-owner-email">Owner Email</label>
              <input id="sa-owner-email" type="email" className="input" required value={newOwnerEmail} onChange={(e) => setNewOwnerEmail(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="sa-owner-pw">Owner Password (optional)</label>
              <input id="sa-owner-pw" type="password" className="input" value={newOwnerPassword} onChange={(e) => setNewOwnerPassword(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="sa-plan-tier">Plan Tier</label>
              <select id="sa-plan-tier" className="input" value={newPlanTier} onChange={(e) => setNewPlanTier(e.target.value as PlanTier)}>
                <option value="free">Free</option>
                <option value="pro">Pro</option>
                <option value="enterprise">Enterprise</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="sa-new-expiry">Validity Date</label>
              <input id="sa-new-expiry" type="date" className="input" value={newExpiryDate} onChange={(e) => setNewExpiryDate(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="sa-max-users">Max Users</label>
              <input id="sa-max-users" type="number" min={1} className="input" value={newMaxUsers} onChange={(e) => setNewMaxUsers(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="sa-max-inv">Max Invoices / Month</label>
              <input id="sa-max-inv" type="number" min={1} className="input" value={newMaxInvoices} onChange={(e) => setNewMaxInvoices(e.target.value)} />
            </div>
          </div>
          {canGateTemplates && (
            <label className="sa-checkbox">
              <input type="checkbox" checked={newAllowGlyteTech} onChange={(e) => setNewAllowGlyteTech(e.target.checked)} />
              <span>Allow GlyteTech Exclusive Invoice Templates</span>
            </label>
          )}
          <div className="button-row">
            <button type="submit" className="button button--primary" disabled={createMutation.isPending}>
              {createMutation.isPending ? 'Creating…' : 'Create Business'}
            </button>
            <button type="button" className="button button--ghost" onClick={() => setShowCreateForm(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="surface-card stack">
        <div className="sa-toolbar">
          <div className="sa-search">
            <Search size={15} aria-hidden="true" />
            <input
              type="search"
              className="input"
              placeholder="Search business name, GSTIN, or email…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <select
            className="input sa-filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'suspended')}
            aria-label="Filter by status"
          >
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
          </select>
          <select
            className="input sa-filter"
            value={planFilter}
            onChange={(e) => setPlanFilter(e.target.value as 'all' | PlanTier)}
            aria-label="Filter by plan"
          >
            <option value="all">All plans</option>
            <option value="free">Free</option>
            <option value="pro">Pro</option>
            <option value="enterprise">Enterprise</option>
          </select>
        </div>

        {tenantsQuery.isLoading ? (
          <div className="stack" aria-label="Loading businesses">
            <div className="sa-skeleton-line" />
            <div className="sa-skeleton-line" />
            <div className="sa-skeleton-line" />
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Business</th>
                  <th>Plan</th>
                  <th>Usage</th>
                  <th>Expires</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {tenants.map((t: TenantSummary) => (
                  <tr
                    key={t.id}
                    className="sa-row-clickable"
                    onClick={() => setSelectedTenantId(t.id)}
                  >
                    <td>
                      <strong>{t.name}</strong>
                      <div className="table-subtext">
                        {privacyMode ? maskText(t.owner_email) : t.owner_email || '—'} ·{' '}
                        {privacyMode ? maskText(t.gst) : t.gst || 'No GSTIN'}
                      </div>
                    </td>
                    <td>
                      <span className="status-pill status-pill--accent">{t.plan_tier.toUpperCase()}</span>
                      <div className="table-subtext">{t.db_mode.toUpperCase()} DB</div>
                    </td>
                    <td>
                      <div>{t.member_count} / {t.max_users ?? '∞'} users</div>
                      <div className="table-subtext">{t.invoice_count} invoices</div>
                    </td>
                    <td>{t.plan_expires_at ? new Date(t.plan_expires_at).toLocaleDateString() : 'Never'}</td>
                    <td>
                      <div className="button-row">
                        <span className={`status-pill ${t.is_suspended ? 'status-pill--danger' : 'status-pill--success'}`}>
                          {t.is_suspended ? 'Suspended' : 'Active'}
                        </span>
                        <button
                          type="button"
                          className="button button--ghost button--small"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedTenantId(t.id);
                          }}
                        >
                          <SlidersHorizontal size={13} aria-hidden="true" /> Manage
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selectedTenant && (
        <div
          className="sa-drawer-backdrop"
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setSelectedTenantId(null);
          }}
        >
          <aside className="sa-drawer" role="dialog" aria-modal="true" aria-label={`Manage ${selectedTenant.name}`}>
            <header className="sa-drawer__head">
              <div>
                <p className="eyebrow">Tenant Inspector</p>
                <h2>{selectedTenant.name}</h2>
                <p className="table-subtext">
                  {privacyMode ? maskText(selectedTenant.owner_email) : selectedTenant.owner_email || '—'}
                </p>
              </div>
              <button
                type="button"
                className="button button--ghost button--small"
                onClick={() => setSelectedTenantId(null)}
                aria-label="Close tenant inspector"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </header>

            <div className="sa-drawer__body stack">
              <div className="field">
                <label htmlFor="drawer-plan">Subscription Plan</label>
                <select
                  id="drawer-plan"
                  className="input"
                  value={selectedTenant.plan_tier}
                  disabled={!canWriteTenants || updateMutation.isPending}
                  onChange={(e) =>
                    updateMutation.mutate({
                      id: selectedTenant.id,
                      payload: { plan_tier: e.target.value as PlanTier },
                    })
                  }
                >
                  <option value="free">Free</option>
                  <option value="pro">Pro</option>
                  <option value="enterprise">Enterprise</option>
                </select>
              </div>

              <div className="sa-form-grid">
                <div className="field">
                  <label htmlFor="drawer-max-users">Max Users</label>
                  <input
                    id="drawer-max-users"
                    type="number"
                    min={1}
                    className="input"
                    defaultValue={selectedTenant.max_users ?? ''}
                    key={`u-${selectedTenant.id}-${selectedTenant.max_users ?? ''}`}
                    placeholder="Unlimited"
                    disabled={!canWriteTenants}
                    onBlur={(e) => {
                      const val = e.target.value.trim() ? Number(e.target.value) : null;
                      if (val !== selectedTenant.max_users) {
                        updateMutation.mutate({ id: selectedTenant.id, payload: { max_users: val } });
                      }
                    }}
                  />
                </div>
                <div className="field">
                  <label htmlFor="drawer-max-inv">Max Invoices / Month</label>
                  <input
                    id="drawer-max-inv"
                    type="number"
                    min={1}
                    className="input"
                    defaultValue={selectedTenant.max_invoices_per_month ?? ''}
                    key={`i-${selectedTenant.id}-${selectedTenant.max_invoices_per_month ?? ''}`}
                    placeholder="Unlimited"
                    disabled={!canWriteTenants}
                    onBlur={(e) => {
                      const val = e.target.value.trim() ? Number(e.target.value) : null;
                      if (val !== selectedTenant.max_invoices_per_month) {
                        updateMutation.mutate({ id: selectedTenant.id, payload: { max_invoices_per_month: val } });
                      }
                    }}
                  />
                </div>
              </div>

              <div className="field">
                <label htmlFor="drawer-expiry">Plan Validity Calendar</label>
                <input
                  id="drawer-expiry"
                  type="date"
                  className="input"
                  value={toDateInputValue(selectedTenant.plan_expires_at)}
                  disabled={!canWriteTenants || updateMutation.isPending}
                  onChange={(e) => {
                    const val = e.target.value;
                    updateMutation.mutate({
                      id: selectedTenant.id,
                      payload: {
                        plan_expires_at: val ? new Date(`${val}T23:59:59Z`).toISOString() : null,
                      },
                    });
                  }}
                />
                {canWriteTenants && (
                  <div className="button-row" style={{ marginTop: '8px' }}>
                    <button
                      type="button"
                      className="button button--ghost button--small"
                      disabled={updateMutation.isPending}
                      onClick={() =>
                        updateMutation.mutate({
                          id: selectedTenant.id,
                          payload: { plan_expires_at: addMonthsIso(selectedTenant.plan_expires_at, 3) },
                        })
                      }
                    >
                      +3 Months
                    </button>
                    <button
                      type="button"
                      className="button button--ghost button--small"
                      disabled={updateMutation.isPending}
                      onClick={() =>
                        updateMutation.mutate({
                          id: selectedTenant.id,
                          payload: { plan_expires_at: addMonthsIso(selectedTenant.plan_expires_at, 12) },
                        })
                      }
                    >
                      +1 Year
                    </button>
                    <button
                      type="button"
                      className="button button--ghost button--small"
                      disabled={updateMutation.isPending}
                      onClick={() =>
                        updateMutation.mutate({
                          id: selectedTenant.id,
                          payload: { plan_expires_at: addMonthsIso(selectedTenant.plan_expires_at, 24) },
                        })
                      }
                    >
                      +2 Years
                    </button>
                  </div>
                )}
              </div>

              <div className="sa-drawer__section stack">
                <label className="sa-checkbox">
                  <input
                    type="checkbox"
                    checked={selectedTenant.allow_glytetech_templates}
                    disabled={!canGateTemplates || updateMutation.isPending}
                    onChange={(e) =>
                      updateMutation.mutate({
                        id: selectedTenant.id,
                        payload: { allow_glytetech_templates: e.target.checked },
                      })
                    }
                  />
                  <span>Allow GlyteTech Exclusive Invoice Templates</span>
                </label>

                <p className="table-subtext">
                  Database Mode: <strong>{selectedTenant.db_mode.toUpperCase()}</strong>
                  {selectedTenant.has_custom_db ? ' (Custom PostgreSQL configured)' : ''}
                </p>
              </div>

              <div className="sa-drawer__section stack">
                <strong>Feature Flags (Overrides Plan Defaults)</strong>
                <div className="sa-form-grid">
                  {(
                    [
                      ['bom', 'BOM / Manufacturing'],
                      ['job_sheets', 'Repair Job Sheets'],
                      ['whatsapp_bot', 'WhatsApp Reminders'],
                      ['mcp_ai', 'MCP AI Assistant'],
                      ['byo_db', 'BYO Database'],
                      ['marketplace', 'Marketplace'],
                      ['eway_bill', 'E-Way Bill'],
                    ] as const
                  ).map(([flagKey, label]) => {
                    const effective = selectedTenant.effective_features?.[flagKey] ?? false;
                    return (
                      <label key={flagKey} className="sa-checkbox">
                        <input
                          type="checkbox"
                          checked={effective}
                          disabled={!canWriteTenants || updateMutation.isPending}
                          onChange={(e) =>
                            updateMutation.mutate({
                              id: selectedTenant.id,
                              payload: {
                                feature_flags: {
                                  ...(selectedTenant.feature_flags ?? {}),
                                  [flagKey]: e.target.checked,
                                },
                              },
                            })
                          }
                        />
                        <span>{label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {canWriteTenants && (
                <div className="sa-drawer__section stack">
                  <div className="button-row">
                    <button
                      type="button"
                      className={`button ${selectedTenant.is_suspended ? 'button--primary' : 'button--ghost'}`}
                      disabled={updateMutation.isPending}
                      onClick={() =>
                        updateMutation.mutate({
                          id: selectedTenant.id,
                          payload: { is_suspended: !selectedTenant.is_suspended },
                        })
                      }
                    >
                      {selectedTenant.is_suspended ? 'Reactivate Business' : 'Suspend Business'}
                    </button>
                    {selectedTenant.support_access_until &&
                      new Date(selectedTenant.support_access_until) > new Date() && (
                        <button
                          type="button"
                          className="button button--primary"
                          onClick={async () => {
                            try {
                              const res = await impersonateTenant(selectedTenant.id);
                              sessionStorage.setItem('support_impersonation_token', res.access_token);
                              setNotice(
                                `Support View ready for ${res.company_name} (${res.support_scope}, ${res.expires_in_minutes}m).`,
                              );
                            } catch (err) {
                              setError(getApiErrorMessage(err, 'Unable to start Support View.'));
                            }
                          }}
                        >
                          Launch Support View
                        </button>
                      )}
                  </div>
                  <p className="table-subtext">
                    Support Access:{' '}
                    {selectedTenant.support_access_until &&
                    new Date(selectedTenant.support_access_until) > new Date()
                      ? `Granted until ${new Date(selectedTenant.support_access_until).toLocaleString()} (${selectedTenant.support_access_scope})`
                      : 'Not granted by tenant'}
                  </p>
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
