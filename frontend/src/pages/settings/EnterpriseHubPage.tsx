import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, CheckCircle2, DatabaseBackup, FileCheck2, Landmark, ShieldCheck, XCircle } from 'lucide-react';
import api, { getApiErrorMessage } from '../../api/client';
import '../../admin/admin.css';

type TabKey = 'approvals' | 'reconcile' | 'security' | 'gsp_dr' | 'transfers';

export default function EnterpriseHubPage() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<TabKey>('approvals');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Maker-Checker
  const approvalSettingsQ = useQuery({
    queryKey: ['enterprise', 'approval-settings'],
    queryFn: async () => (await api.get('/enterprise/approval-settings')).data,
  });
  const approvalsQ = useQuery({
    queryKey: ['enterprise', 'approvals'],
    queryFn: async () => (await api.get('/enterprise/approvals')).data,
  });
  const [mcEnabled, setMcEnabled] = useState<boolean | null>(null);
  const [mcThreshold, setMcThreshold] = useState<string>('');

  const saveApprovalSettings = useMutation({
    mutationFn: async () =>
      (await api.put('/enterprise/approval-settings', {
        maker_checker_enabled: mcEnabled ?? approvalSettingsQ.data?.maker_checker_enabled ?? false,
        approval_threshold_amount: Number(mcThreshold || approvalSettingsQ.data?.approval_threshold_amount || 50000),
      })).data,
    onSuccess: () => {
      setNotice('Maker-Checker policy saved.');
      setError(null);
      void qc.invalidateQueries({ queryKey: ['enterprise', 'approval-settings'] });
    },
    onError: (e) => setError(getApiErrorMessage(e, 'Failed to save approval settings')),
  });

  const decideApproval = useMutation({
    mutationFn: async ({ id, decision }: { id: number; decision: 'approved' | 'rejected' }) =>
      (await api.post(`/enterprise/approvals/${id}/decision`, { decision })).data,
    onSuccess: () => {
      setNotice('Approval decision recorded.');
      setError(null);
      void qc.invalidateQueries({ queryKey: ['enterprise', 'approvals'] });
    },
    onError: (e) => setError(getApiErrorMessage(e, 'Could not process decision')),
  });

  // Bank Feed & UPI Reconciliation
  const bankFeedQ = useQuery({
    queryKey: ['enterprise', 'bank-feed'],
    queryFn: async () => (await api.get('/enterprise/bank-feed')).data,
  });
  const [csvText, setCsvText] = useState(
    'date,reference,description,amount,type\n2026-12-04,UPI/409122,Payment INV-001,1180.00,credit',
  );
  const importBankCsv = useMutation({
    mutationFn: async () => (await api.post('/enterprise/bank-feed/import-csv', { csv_text: csvText, source: 'csv' })).data,
    onSuccess: (d) => {
      setNotice(`Imported ${d.imported} bank feed transaction(s).`);
      setError(null);
      void qc.invalidateQueries({ queryKey: ['enterprise', 'bank-feed'] });
    },
    onError: (e) => setError(getApiErrorMessage(e, 'CSV import failed')),
  });
  const autoReconcile = useMutation({
    mutationFn: async () => (await api.post('/enterprise/bank-feed/auto-reconcile', {})).data,
    onSuccess: (d) => {
      setNotice(`Auto-reconciled ${d.matched} transaction(s) against unpaid invoices.`);
      setError(null);
      void qc.invalidateQueries({ queryKey: ['enterprise', 'bank-feed'] });
    },
    onError: (e) => setError(getApiErrorMessage(e, 'Auto-reconcile failed')),
  });

  // Security (2FA, SSO, IP Allowlist)
  const securityQ = useQuery({
    queryKey: ['enterprise', 'security-settings'],
    queryFn: async () => (await api.get('/enterprise/security-settings')).data,
  });
  const [req2fa, setReq2fa] = useState<boolean | null>(null);
  const [ipAllow, setIpAllow] = useState<string | null>(null);
  const [ssoProvider, setSsoProvider] = useState<string | null>(null);
  const [ssoIssuer, setSsoIssuer] = useState<string | null>(null);
  const [ssoClientId, setSsoClientId] = useState<string | null>(null);
  const [ssoEnabled, setSsoEnabled] = useState<boolean | null>(null);
  const [totpSetup, setTotpSetup] = useState<{ secret: string; otpauth_uri: string } | null>(null);
  const [totpCode, setTotpCode] = useState('');

  const saveSecurity = useMutation({
    mutationFn: async () =>
      (await api.put('/enterprise/security-settings', {
        require_2fa: req2fa ?? securityQ.data?.require_2fa ?? false,
        ip_allowlist: ipAllow ?? securityQ.data?.ip_allowlist ?? '',
        sso_provider: ssoProvider ?? securityQ.data?.sso_provider ?? '',
        sso_issuer_url: ssoIssuer ?? securityQ.data?.sso_issuer_url ?? '',
        sso_client_id: ssoClientId ?? securityQ.data?.sso_client_id ?? '',
        sso_enabled: ssoEnabled ?? securityQ.data?.sso_enabled ?? false,
      })).data,
    onSuccess: () => {
      setNotice('Enterprise security policy saved.');
      setError(null);
      void qc.invalidateQueries({ queryKey: ['enterprise', 'security-settings'] });
    },
    onError: (e) => setError(getApiErrorMessage(e, 'Failed to save security policy')),
  });

  const setup2fa = useMutation({
    mutationFn: async () => (await api.post('/enterprise/2fa/setup')).data,
    onSuccess: (d) => setTotpSetup(d),
    onError: (e) => setError(getApiErrorMessage(e, 'Could not initialize 2FA')),
  });
  const verify2fa = useMutation({
    mutationFn: async () => (await api.post('/enterprise/2fa/verify', { code: totpCode })).data,
    onSuccess: () => {
      setNotice('TOTP 2FA enabled on your account.');
      setTotpSetup(null);
      setTotpCode('');
      void qc.invalidateQueries({ queryKey: ['enterprise', 'security-settings'] });
    },
    onError: (e) => setError(getApiErrorMessage(e, 'Invalid TOTP code')),
  });
  const disable2fa = useMutation({
    mutationFn: async () => (await api.post('/enterprise/2fa/disable')).data,
    onSuccess: () => {
      setNotice('TOTP 2FA disabled.');
      void qc.invalidateQueries({ queryKey: ['enterprise', 'security-settings'] });
    },
  });

  // GSP / E-Invoice & DR Backups
  const gspQ = useQuery({
    queryKey: ['enterprise', 'gsp-settings'],
    queryFn: async () => (await api.get('/enterprise/gsp-settings')).data,
  });
  const backupsQ = useQuery({
    queryKey: ['enterprise', 'backups'],
    queryFn: async () => (await api.get('/enterprise/backups/snapshots')).data,
  });
  const [gspProvider, setGspProvider] = useState<string | null>(null);
  const [gspClientId, setGspClientId] = useState<string | null>(null);
  const [gspSecret, setGspSecret] = useState('');
  const [gspSandbox, setGspSandbox] = useState<boolean | null>(null);

  const saveGsp = useMutation({
    mutationFn: async () =>
      (await api.put('/enterprise/gsp-settings', {
        gsp_provider: gspProvider ?? gspQ.data?.gsp_provider ?? 'sandbox_demo',
        gsp_client_id: gspClientId ?? gspQ.data?.gsp_client_id ?? '',
        gsp_client_secret: gspSecret || undefined,
        gsp_sandbox: gspSandbox ?? gspQ.data?.gsp_sandbox ?? true,
      })).data,
    onSuccess: () => {
      setNotice('GSP / IRP E-Invoice settings saved.');
      setGspSecret('');
      void qc.invalidateQueries({ queryKey: ['enterprise', 'gsp-settings'] });
    },
    onError: (e) => setError(getApiErrorMessage(e, 'Failed to save GSP settings')),
  });

  const runSnapshot = useMutation({
    mutationFn: async () => (await api.post('/enterprise/backups/snapshot')).data,
    onSuccess: (d) => {
      setNotice(`DR snapshot created (${d.storage_target.toUpperCase()}, ${d.size_bytes} bytes).`);
      void qc.invalidateQueries({ queryKey: ['enterprise', 'backups'] });
    },
    onError: (e) => setError(getApiErrorMessage(e, 'Backup snapshot failed')),
  });

  // Branch Stock Transfers
  const branchesQ = useQuery({
    queryKey: ['company', 'branches'],
    queryFn: async () => (await api.get('/branches')).data,
  });
  const productsQ = useQuery({
    queryKey: ['enterprise', 'products-lite'],
    queryFn: async () => (await api.get('/products/?limit=100')).data,
  });
  const transfersQ = useQuery({
    queryKey: ['enterprise', 'stock-transfers'],
    queryFn: async () => (await api.get('/enterprise/stock-transfers')).data,
  });
  const branchStocksQ = useQuery({
    queryKey: ['enterprise', 'branch-stocks'],
    queryFn: async () => (await api.get('/enterprise/branch-stocks')).data,
  });
  const [fromBranch, setFromBranch] = useState('');
  const [toBranch, setToBranch] = useState('');
  const [productId, setProductId] = useState('');
  const [qty, setQty] = useState('1');

  const createTransfer = useMutation({
    mutationFn: async () =>
      (await api.post('/enterprise/stock-transfers', {
        from_branch_id: Number(fromBranch),
        to_branch_id: Number(toBranch),
        product_id: Number(productId),
        quantity: Number(qty),
      })).data,
    onSuccess: () => {
      setNotice('Branch stock transfer recorded.');
      void qc.invalidateQueries({ queryKey: ['enterprise', 'stock-transfers'] });
      void qc.invalidateQueries({ queryKey: ['enterprise', 'branch-stocks'] });
    },
    onError: (e) => setError(getApiErrorMessage(e, 'Stock transfer failed')),
  });

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <p className="eyebrow">Enterprise Suite</p>
          <h1>Enterprise Controls, Security &amp; Reconciliation</h1>
          <p className="page-head__sub">
            Maker-Checker approvals, Bank/UPI auto-reconciliation, TOTP 2FA &amp; SSO, Live IRP/GSP E-Invoicing, Branch Stock Transfers, and DR Snapshots.
          </p>
        </div>
      </div>

      {notice && <div className="banner banner--success">{notice}</div>}
      {error && <div className="banner banner--error">{error}</div>}

      <div className="sa-actions-row" style={{ gap: '8px', flexWrap: 'wrap' }}>
        <button type="button" className={`button ${tab === 'approvals' ? 'button--primary' : 'button--secondary'}`} onClick={() => setTab('approvals')}>
          <CheckCircle2 size={15} /> Maker-Checker
        </button>
        <button type="button" className={`button ${tab === 'reconcile' ? 'button--primary' : 'button--secondary'}`} onClick={() => setTab('reconcile')}>
          <Landmark size={15} /> Bank &amp; UPI Recon
        </button>
        <button type="button" className={`button ${tab === 'security' ? 'button--primary' : 'button--secondary'}`} onClick={() => setTab('security')}>
          <ShieldCheck size={15} /> 2FA, SSO &amp; IP
        </button>
        <button type="button" className={`button ${tab === 'gsp_dr' ? 'button--primary' : 'button--secondary'}`} onClick={() => setTab('gsp_dr')}>
          <FileCheck2 size={15} /> IRP / GSP &amp; DR Backups
        </button>
        <button type="button" className={`button ${tab === 'transfers' ? 'button--primary' : 'button--secondary'}`} onClick={() => setTab('transfers')}>
          <ArrowLeftRight size={15} /> Stock Transfers
        </button>
      </div>

      {tab === 'approvals' && (
        <div className="stack">
          <div className="surface-card stack">
            <h2>Maker-Checker Approval Policy</h2>
            <div className="sa-form-grid">
              <label className="field">
                <span>Require Approval Above Amount (₹)</span>
                <input className="input"
                  type="number"
                  value={mcThreshold || String(approvalSettingsQ.data?.approval_threshold_amount ?? 50000)}
                  onChange={(e) => setMcThreshold(e.target.value)}
                />
              </label>
              <label className="checkbox-row" style={{ alignSelf: 'end' }}>
                <input className="input"
                  type="checkbox"
                  checked={mcEnabled ?? approvalSettingsQ.data?.maker_checker_enabled ?? false}
                  onChange={(e) => setMcEnabled(e.target.checked)}
                />
                <span>Enable Maker-Checker workflow</span>
              </label>
            </div>
            <div>
              <button type="button" className="button button--primary" onClick={() => saveApprovalSettings.mutate()}>
                Save Policy
              </button>
            </div>
          </div>

          <div className="surface-card stack">
            <h2>Approval Queue</h2>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Document</th>
                    <th>Amount</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {(approvalsQ.data?.items || []).map((a: any) => (
                    <tr key={a.id}>
                      <td>{a.entity_type}</td>
                      <td>{a.entity_label}</td>
                      <td>₹{Number(a.amount).toFixed(2)}</td>
                      <td><span className="badge">{a.status}</span></td>
                      <td>
                        {a.status === 'pending' ? (
                          <div className="sa-actions-row" style={{ gap: '6px' }}>
                            <button type="button" className="button button--primary btn--sm" onClick={() => decideApproval.mutate({ id: a.id, decision: 'approved' })}>
                              <CheckCircle2 size={14} /> Approve
                            </button>
                            <button type="button" className="button button--secondary btn--sm" onClick={() => decideApproval.mutate({ id: a.id, decision: 'rejected' })}>
                              <XCircle size={14} /> Reject
                            </button>
                          </div>
                        ) : '—'}
                      </td>
                    </tr>
                  ))}
                  {(!approvalsQ.data?.items || approvalsQ.data.items.length === 0) && (
                    <tr><td colSpan={5} className="muted-text">No approval requests yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'reconcile' && (
        <div className="stack">
          <div className="surface-card stack">
            <h2>Import Bank / UPI Statement (CSV)</h2>
            <textarea className="input" rows={4} value={csvText} onChange={(e) => setCsvText(e.target.value)} />
            <div className="sa-actions-row" style={{ gap: '8px' }}>
              <button type="button" className="button button--primary" onClick={() => importBankCsv.mutate()}>
                Import CSV
              </button>
              <button type="button" className="button button--secondary" onClick={() => autoReconcile.mutate()}>
                Auto-Reconcile Open Invoices
              </button>
            </div>
          </div>
          <div className="surface-card stack">
            <h2>Bank Feed Transactions</h2>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Reference</th>
                    <th>Description</th>
                    <th>Amount</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {(bankFeedQ.data?.items || []).map((t: any) => (
                    <tr key={t.id}>
                      <td>{t.txn_date}</td>
                      <td>{t.reference_number || '—'}</td>
                      <td>{t.description}</td>
                      <td>₹{Number(t.amount).toFixed(2)} ({t.txn_type})</td>
                      <td><span className="badge">{t.status}</span></td>
                    </tr>
                  ))}
                  {(!bankFeedQ.data?.items || bankFeedQ.data.items.length === 0) && (
                    <tr><td colSpan={5} className="muted-text">No bank feed transactions imported yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'security' && (
        <div className="stack">
          <div className="surface-card stack">
            <h2>Personal TOTP Two-Factor Authentication (2FA)</h2>
            <p className="muted-text">
              Status: <strong>{securityQ.data?.user_totp_enabled ? 'Enabled' : 'Not enabled'}</strong>
            </p>
            {!securityQ.data?.user_totp_enabled && !totpSetup && (
              <div>
                <button type="button" className="button button--primary" onClick={() => setup2fa.mutate()}>
                  Setup Authenticator App (TOTP)
                </button>
              </div>
            )}
            {totpSetup && (
              <div className="stack">
                <p>Secret key: <code>{totpSetup.secret}</code></p>
                <div className="sa-actions-row" style={{ gap: '8px' }}>
                  <input className="input" placeholder="6-digit code" value={totpCode} onChange={(e) => setTotpCode(e.target.value)} />
                  <button type="button" className="button button--primary" onClick={() => verify2fa.mutate()}>
                    Verify &amp; Enable
                  </button>
                </div>
              </div>
            )}
            {securityQ.data?.user_totp_enabled && (
              <div>
                <button type="button" className="button button--secondary" onClick={() => disable2fa.mutate()}>
                  Disable 2FA
                </button>
              </div>
            )}
          </div>

          <div className="surface-card stack">
            <h2>Tenant IP Allowlist &amp; SAML/OIDC SSO</h2>
            <div className="sa-form-grid">
              <label className="field">
                <span>IP Allowlist (comma-separated IPs/CIDRs)</span>
                <input className="input"
                  value={ipAllow ?? securityQ.data?.ip_allowlist ?? ''}
                  onChange={(e) => setIpAllow(e.target.value)}
                  placeholder="203.0.113.10, 10.0.0.0/24"
                />
              </label>
              <label className="field">
                <span>SSO Provider</span>
                <select className="input" value={ssoProvider ?? securityQ.data?.sso_provider ?? ''} onChange={(e) => setSsoProvider(e.target.value)}>
                  <option value="">None</option>
                  <option value="oidc">OIDC (Okta / Google / Azure AD)</option>
                  <option value="saml">SAML 2.0</option>
                </select>
              </label>
              <label className="field">
                <span>SSO Issuer / Metadata URL</span>
                <input className="input"
                  value={ssoIssuer ?? securityQ.data?.sso_issuer_url ?? ''}
                  onChange={(e) => setSsoIssuer(e.target.value)}
                  placeholder="https://company.okta.com/oauth2/default"
                />
              </label>
              <label className="field">
                <span>SSO Client ID</span>
                <input className="input"
                  value={ssoClientId ?? securityQ.data?.sso_client_id ?? ''}
                  onChange={(e) => setSsoClientId(e.target.value)}
                />
              </label>
              <label className="checkbox-row">
                <input type="checkbox" checked={req2fa ?? securityQ.data?.require_2fa ?? false} onChange={(e) => setReq2fa(e.target.checked)} />
                <span>Enforce 2FA for all company members</span>
              </label>
              <label className="checkbox-row">
                <input type="checkbox" checked={ssoEnabled ?? securityQ.data?.sso_enabled ?? false} onChange={(e) => setSsoEnabled(e.target.checked)} />
                <span>Enable SSO Login</span>
              </label>
            </div>
            <div>
              <button type="button" className="button button--primary" onClick={() => saveSecurity.mutate()}>
                Save Security Policy
              </button>
            </div>
          </div>
        </div>
      )}

      {tab === 'gsp_dr' && (
        <div className="stack">
          <div className="surface-card stack">
            <h2>Live E-Invoice (IRP / GSP) Credentials</h2>
            <div className="sa-form-grid">
              <label className="field">
                <span>GSP Provider</span>
                <select className="input" value={gspProvider ?? gspQ.data?.gsp_provider ?? 'sandbox_demo'} onChange={(e) => setGspProvider(e.target.value)}>
                  <option value="sandbox_demo">Sandbox Demo (Offline NIC-format IRN)</option>
                  <option value="cleartax">ClearTax GSP</option>
                  <option value="mastersindia">Masters India GSP</option>
                  <option value="nic_direct">NIC Direct IRP</option>
                </select>
              </label>
              <label className="field">
                <span>GSP Client ID</span>
                <input className="input" value={gspClientId ?? gspQ.data?.gsp_client_id ?? ''} onChange={(e) => setGspClientId(e.target.value)} />
              </label>
              <label className="field">
                <span>GSP Client Secret</span>
                <input className="input" type="password" value={gspSecret} onChange={(e) => setGspSecret(e.target.value)} placeholder="Leave blank to keep existing" />
              </label>
              <label className="checkbox-row" style={{ alignSelf: 'end' }}>
                <input type="checkbox" checked={gspSandbox ?? gspQ.data?.gsp_sandbox ?? true} onChange={(e) => setGspSandbox(e.target.checked)} />
                <span>Use Sandbox Environment</span>
              </label>
            </div>
            <div>
              <button type="button" className="button button--primary" onClick={() => saveGsp.mutate()}>
                Save GSP Settings
              </button>
            </div>
          </div>

          <div className="surface-card stack">
            <div className="sa-actions-row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <h2>Disaster Recovery (DR) Snapshots &amp; Prometheus Metrics</h2>
              <button type="button" className="button button--primary" onClick={() => runSnapshot.mutate()}>
                <DatabaseBackup size={15} /> Create DR Snapshot Now
              </button>
            </div>
            <p className="muted-text">Prometheus endpoint: <code>GET /metrics</code></p>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Target</th>
                    <th>Object Key</th>
                    <th>Size</th>
                    <th>SHA-256</th>
                  </tr>
                </thead>
                <tbody>
                  {(backupsQ.data?.items || []).map((b: any) => (
                    <tr key={b.id}>
                      <td>{b.storage_target.toUpperCase()}</td>
                      <td><code>{b.object_key}</code></td>
                      <td>{b.size_bytes} B</td>
                      <td><code>{String(b.checksum_sha256 || '').slice(0, 16)}…</code></td>
                    </tr>
                  ))}
                  {(!backupsQ.data?.items || backupsQ.data.items.length === 0) && (
                    <tr><td colSpan={4} className="muted-text">No snapshots created yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'transfers' && (
        <div className="stack">
          <div className="surface-card stack">
            <h2>Branch-Wise Stock Transfer</h2>
            <div className="sa-form-grid">
              <label className="field">
                <span>From Branch</span>
                <select className="input" value={fromBranch} onChange={(e) => setFromBranch(e.target.value)}>
                  <option value="">Select branch…</option>
                  {(branchesQ.data?.items || []).map((b: any) => (
                    <option key={b.id} value={b.id}>{b.name} ({b.code})</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>To Branch</span>
                <select className="input" value={toBranch} onChange={(e) => setToBranch(e.target.value)}>
                  <option value="">Select branch…</option>
                  {(branchesQ.data?.items || []).map((b: any) => (
                    <option key={b.id} value={b.id}>{b.name} ({b.code})</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Product</span>
                <select className="input" value={productId} onChange={(e) => setProductId(e.target.value)}>
                  <option value="">Select product…</option>
                  {(Array.isArray(productsQ.data) ? productsQ.data : productsQ.data?.items || []).map((p: any) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Quantity</span>
                <input className="input" type="number" min="0.001" step="0.001" value={qty} onChange={(e) => setQty(e.target.value)} />
              </label>
            </div>
            <div>
              <button type="button" className="button button--primary" onClick={() => createTransfer.mutate()}>
                Record Stock Transfer
              </button>
            </div>
          </div>

          <div className="surface-card stack">
            <h2>Transfer History</h2>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>From Branch</th>
                    <th>To Branch</th>
                    <th>Product</th>
                    <th>Quantity</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {(transfersQ.data?.items || []).map((t: any) => (
                    <tr key={t.id}>
                      <td>#{t.id}</td>
                      <td>#{t.from_branch_id}</td>
                      <td>#{t.to_branch_id}</td>
                      <td>#{t.product_id}</td>
                      <td>{t.quantity}</td>
                      <td><span className="badge">{t.status}</span></td>
                    </tr>
                  ))}
                  {(!transfersQ.data?.items || transfersQ.data.items.length === 0) && (
                    <tr><td colSpan={6} className="muted-text">No branch stock transfers yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="surface-card stack">
            <h2>Branch Stock Balances</h2>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Branch</th>
                    <th>Product</th>
                    <th>On-Hand Quantity</th>
                  </tr>
                </thead>
                <tbody>
                  {(branchStocksQ.data?.items || []).map((s: any) => (
                    <tr key={s.id}>
                      <td>{s.branch_name}</td>
                      <td>{s.product_name}</td>
                      <td><strong>{s.quantity}</strong></td>
                    </tr>
                  ))}
                  {(!branchStocksQ.data?.items || branchStocksQ.data.items.length === 0) && (
                    <tr><td colSpan={3} className="muted-text">No branch-specific stock balances yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
