import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import api, { getApiErrorMessage } from '../api/client';
import GstinInput from '../components/GstinInput';
import StatusToasts from '../components/StatusToasts';
import type { CompanyProfile, GstinLookupResult, Ledger, LedgerAddress, LedgerCreate } from '../types/api';
import { GSTIN_LENGTH, describeGstin, gstinError, normalizeGstinInput } from '../utils/gstin';
import {
  applyOpeningBalanceSide,
  openingBalanceMagnitude,
  openingBalanceSideFromValue,
  parseOpeningBalanceInput,
  type OpeningBalanceSide,
} from '../utils/openingBalance';

export default function   LedgerCreatePage() {
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const editingLedgerId = id ? Number(id) : null;

  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(!!editingLedgerId);
  const [error, setError] = useState('');
  const [openingBalanceSide, setOpeningBalanceSide] = useState<OpeningBalanceSide>('debit');
  // A half-typed GSTIN is not wrong yet, so the error waits for all 15
  // characters or for the user to leave the field.
  const [gstTouched, setGstTouched] = useState(false);
  const [gstLookupLoading, setGstLookupLoading] = useState(false);
  const [gstLookupNote, setGstLookupNote] = useState('');
  const [lastLookedUpGstin, setLastLookedUpGstin] = useState('');
  const [shippingSameAsBilling, setShippingSameAsBilling] = useState(true);
  const [shippingAddressId, setShippingAddressId] = useState<number | null>(null);
  const [shippingLabel, setShippingLabel] = useState('Shipping Address');
  const [shippingAddress, setShippingAddress] = useState('');
  // The TCS declaration only matters to a company that collects TCS (#769).
  const [companyCollectsTcs, setCompanyCollectsTcs] = useState(false);
  useEffect(() => {
    let cancelled = false;
    api.get<CompanyProfile>('/company/')
      .then((res) => { if (!cancelled) setCompanyCollectsTcs(Boolean(res.data?.enable_tcs)); })
      .catch(() => { /* the checkbox just stays hidden */ });
    return () => { cancelled = true; };
  }, []);
  const [form, setForm] = useState<LedgerCreate>({
    name: '',
    contact_person: '',
    address: '',
    gst: '',
    pan: '',
    party_type: null,
    account_type: searchParams.get('type') === 'supplier' ? 'supplier' : 'customer',
    customer_segment: null,
    tcs_declaration_received: false,
    opening_balance: null,
    phone_number: '',
    email: '',
    website: '',
    bank_name: '',
    branch_name: '',
    account_name: '',
    account_number: '',
    ifsc_code: '',
  });

  useEffect(() => {
    if (!editingLedgerId) return;
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        const [res, addrRes] = await Promise.all([
          api.get<Ledger>(`/ledgers/${editingLedgerId}`),
          api.get<LedgerAddress[]>(`/ledgers/${editingLedgerId}/addresses/`).catch(() => ({ data: [] as LedgerAddress[] })),
        ]);
        if (cancelled) return;
        const l = res.data;
        setOpeningBalanceSide(openingBalanceSideFromValue(l.opening_balance));
        setForm({
          name: l.name,
          contact_person: l.contact_person || '',
          address: l.address || '',
          gst: l.gst || '',
          pan: l.pan || (l.gst ? l.gst.slice(2, 12) : ''),
          party_type: l.party_type || null,
          account_type: l.account_type || 'both',
          customer_segment: l.customer_segment || null,
          tcs_declaration_received: Boolean(l.tcs_declaration_received),
          opening_balance: l.opening_balance,
          phone_number: l.phone_number || '',
          email: l.email || '',
          website: l.website || '',
          bank_name: l.bank_name || '',
          branch_name: l.branch_name || '',
          account_name: l.account_name || '',
          account_number: l.account_number || '',
          ifsc_code: l.ifsc_code || '',
        });
        const defaultShip = addrRes.data.find((a) => a.is_default) || addrRes.data[0];
        if (defaultShip) {
          setShippingSameAsBilling(false);
          setShippingAddressId(defaultShip.id);
          setShippingLabel(defaultShip.label || 'Shipping Address');
          setShippingAddress(defaultShip.address || '');
        }
      } catch (err) {
        if (!cancelled) setError(getApiErrorMessage(err, 'Unable to load ledger'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [editingLedgerId]);

  async function lookupGstinDetails(rawGstin: string, overwriteNameAndAddress = false) {
    const normalized = normalizeGstinInput(rawGstin);
    if (!normalized || normalized.length !== GSTIN_LENGTH || gstinError(normalized)) return;
    if (!overwriteNameAndAddress && normalized === lastLookedUpGstin) return;
    try {
      setGstLookupLoading(true);
      setGstLookupNote('');
      const res = await api.get<GstinLookupResult>(`/ledgers/gstin-lookup/${encodeURIComponent(normalized)}`);
      const info = res.data;
      setLastLookedUpGstin(normalized);
      setForm((prev) => ({
        ...prev,
        pan: prev.pan || info.pan || '',
        party_type: prev.party_type || info.party_type || null,
        name: (overwriteNameAndAddress || !prev.name.trim()) && (info.trade_name || info.legal_name)
          ? (info.trade_name || info.legal_name || prev.name)
          : prev.name,
        address: (overwriteNameAndAddress || !prev.address.trim()) && info.address
          ? info.address
          : prev.address,
      }));
      if (info.source === 'gst_portal' || info.source === 'company_ledger') {
        setGstLookupNote(`Fetched details for ${info.trade_name || info.legal_name || normalized} (${info.state_name || info.state_code || ''}).`);
      } else {
        setGstLookupNote(`Valid GSTIN · ${info.state_name || `State ${info.state_code}`} · PAN ${info.pan} auto-filled.`);
      }
    } catch {
      setGstLookupNote('');
    } finally {
      setGstLookupLoading(false);
    }
  }

  useEffect(() => {
    const normalized = normalizeGstinInput(form.gst);
    if (!editingLedgerId && normalized.length === GSTIN_LENGTH && !gstinError(normalized) && normalized !== lastLookedUpGstin) {
      void lookupGstinDetails(normalized, false);
    }
  }, [form.gst, editingLedgerId, lastLookedUpGstin]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (gstinError(form.gst)) {
      setGstTouched(true);
      document.getElementById('ledger-gst')?.focus();
      return;
    }
    try {
      setSubmitting(true);
      setError('');

      const payload: LedgerCreate = {
        name: form.name.trim(),
        contact_person: (form.contact_person || '').trim() || null,
        address: form.address.trim(),
        gst: normalizeGstinInput(form.gst),
        pan: form.pan.trim().toUpperCase(),
        party_type: form.party_type || null,
        account_type: form.account_type,
        customer_segment: form.customer_segment || null,
        tcs_declaration_received: Boolean(form.tcs_declaration_received),
        opening_balance: form.opening_balance,
        phone_number: form.phone_number.trim(),
        email: form.email.trim(),
        website: form.website.trim(),
        bank_name: form.bank_name.trim(),
        branch_name: form.branch_name.trim(),
        account_name: form.account_name.trim(),
        account_number: form.account_number.trim(),
        ifsc_code: form.ifsc_code.trim().toUpperCase(),
      };

      let savedLedgerId = editingLedgerId;
      if (editingLedgerId) {
        await api.put<Ledger>(`/ledgers/${editingLedgerId}`, payload);
      } else {
        const created = await api.post<Ledger>('/ledgers/', payload);
        savedLedgerId = created.data.id;
      }

      if (savedLedgerId && !shippingSameAsBilling && shippingAddress.trim()) {
        const addrPayload = {
          label: shippingLabel.trim() || 'Shipping Address',
          address: shippingAddress.trim(),
          is_default: true,
        };
        if (shippingAddressId) {
          await api.put(`/ledgers/${savedLedgerId}/addresses/${shippingAddressId}`, addrPayload);
        } else {
          await api.post(`/ledgers/${savedLedgerId}/addresses/`, addrPayload);
        }
      }

      navigate('/ledgers', {
        state: { success: editingLedgerId ? 'Ledger updated successfully.' : 'Ledger created successfully.' },
      });
    } catch (err) {
      setError(getApiErrorMessage(err, editingLedgerId ? 'Unable to update ledger' : 'Unable to create ledger'));
    } finally {
      setSubmitting(false);
    }
  }

  const gstError = gstTouched || form.gst.length >= GSTIN_LENGTH ? gstinError(form.gst) : null;
  const gstDetails = describeGstin(form.gst);

  if (loading) {
    return (
      <div className="page-grid">
        <section className="page-hero">
          <div>
            <p className="eyebrow">Ledgers</p>
            <h1 className="page-title">Loading ledger...</h1>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="page-grid">
      <section className="page-hero">
        <div>
          <p className="eyebrow">Ledgers</p>
          <h1 className="page-title">{editingLedgerId ? `Edit ledger #${editingLedgerId}` : 'Create ledger'}</h1>
          <p className="section-copy">{editingLedgerId ? 'Update ledger details below.' : 'A ledger is a customer or supplier account. Fill in their details to create one.'}</p>
        </div>
      </section>

      <StatusToasts error={error} onClearError={() => setError('')} onClearSuccess={() => {}} />

      <section className="content-grid">
        <article className="panel stack">
          <div className="panel__header">
            <div>
              <p className="eyebrow">Ledger form</p>
              <h2 className="nav-panel__title">{editingLedgerId ? 'Update ledger details' : 'New ledger details'}</h2>
              <p className="section-copy" style={{ marginTop: '8px' }}>
                Start with the billing details you always need. Contact and bank fields are optional and can be added now or later.
              </p>
            </div>
          </div>
          <form className="stack" onSubmit={handleSubmit}>
            <section className="form-section">
              <div className="form-section__header">
                <div>
                  <p className="form-section__eyebrow">Required first</p>
                  <h3 className="form-section__title">Primary details</h3>
                  <p className="form-section__copy">Use the information that identifies this ledger on invoices, statements, and payment tracking.</p>
                </div>
              </div>
              <div className="field-grid">
                <div className="field">
                  <label htmlFor="ledger-account-type">Account type *</label>
                  <select
                    id="ledger-account-type"
                    className="select"
                    value={form.account_type}
                    onChange={(e) => setForm((c) => ({ ...c, account_type: e.target.value as LedgerCreate['account_type'] }))}
                  >
                    <option value="customer">Customer</option>
                    <option value="supplier">Vendor / Supplier</option>
                    <option value="both">Customer and Supplier</option>
                  </select>
                  <small className="field-hint">This controls where the contact appears in customer and purchase workflows.</small>
                </div>
                <div className="field">
                  <label htmlFor="ledger-name">Trade / Business name *</label>
                  <input
                    id="ledger-name"
                    className="input"
                    value={form.name}
                    onChange={(e) => setForm((c) => ({ ...c, name: e.target.value }))}
                    placeholder="Sharma Traders"
                    required
                  />
                  <small className="field-hint">Official trade name (auto-filled from GSTIN when available).</small>
                </div>
                <div className="field">
                  <label htmlFor="ledger-contact-person">Contact person name (optional)</label>
                  <input
                    id="ledger-contact-person"
                    className="input"
                    value={form.contact_person || ''}
                    onChange={(e) => setForm((c) => ({ ...c, contact_person: e.target.value }))}
                    placeholder="e.g. Rajesh Sharma"
                  />
                  <small className="field-hint">Individual contact person at this business, separate from the trade name.</small>
                </div>
                <div className="field">
                  <label htmlFor="ledger-phone">Phone number</label>
                  <input
                    id="ledger-phone"
                    className="input"
                    value={form.phone_number}
                    onChange={(e) => setForm((c) => ({ ...c, phone_number: e.target.value }))}
                    placeholder="+91 9876543210"
                  />
                  <small className="field-hint">e.g. +91 98765 43210</small>
                </div>
                <div className="field">
                  <label htmlFor="ledger-gst">GSTIN</label>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <GstinInput
                      id="ledger-gst"
                      className="input"
                      value={form.gst}
                      onValueChange={(gst) => setForm((c) => ({ ...c, gst }))}
                      onBlur={() => setGstTouched(true)}
                      placeholder="27ABCDE1234F1Z0"
                      aria-invalid={gstError ? true : undefined}
                      aria-describedby={gstError ? 'ledger-gst-hint ledger-gst-error' : 'ledger-gst-hint'}
                    />
                    <button
                      type="button"
                      className="button button--secondary"
                      disabled={gstLookupLoading || form.gst.trim().length !== GSTIN_LENGTH || Boolean(gstinError(form.gst))}
                      onClick={() => void lookupGstinDetails(form.gst, true)}
                      title="Auto-fill name, address, PAN & party type from GSTIN"
                      style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
                    >
                      {gstLookupLoading ? 'Fetching...' : 'Fetch'}
                    </button>
                  </div>
                  <small id="ledger-gst-hint" className="field-hint">
                    {gstLookupNote
                      ? gstLookupNote
                      : gstDetails
                        ? `PAN ${gstDetails.pan} · State code ${gstDetails.stateCode}`
                        : 'Optional. Enter 15-char GSTIN to auto-fill PAN, state, and business details.'}
                  </small>
                  {gstError ? (
                    <small id="ledger-gst-error" className="field-error" role="alert">
                      {gstError}
                    </small>
                  ) : null}
                </div>
                <div className="field">
                  <label htmlFor="ledger-pan">PAN</label>
                  <input
                    id="ledger-pan"
                    className="input"
                    value={form.pan}
                    onChange={(e) => setForm((c) => ({ ...c, pan: e.target.value.toUpperCase() }))}
                    placeholder="ABCDE1234F"
                    maxLength={10}
                  />
                  <small className="field-hint">If GSTIN is entered, PAN is filled from it when left blank.</small>
                </div>
                <div className="field">
                  <label htmlFor="ledger-party-type">Party type</label>
                  <select
                    id="ledger-party-type"
                    className="select"
                    value={form.party_type || ''}
                    onChange={(e) => setForm((c) => ({ ...c, party_type: e.target.value || null }))}
                  >
                    <option value="">Select party type</option>
                    <option value="individual">Individual</option>
                    <option value="huf">HUF</option>
                    <option value="company">Company</option>
                    <option value="firm">Firm</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="ledger-customer-segment">Customer / Vendor segment</label>
                  <select
                    id="ledger-customer-segment"
                    className="select"
                    value={form.customer_segment || ''}
                    onChange={(e) => setForm((c) => ({ ...c, customer_segment: e.target.value || null }))}
                  >
                    <option value="">Unassigned</option>
                    <option value="Retail">Retail</option>
                    <option value="Wholesale">Wholesale</option>
                    <option value="Enterprise">Enterprise / B2B</option>
                    <option value="Dealer">Dealer / Distributor</option>
                    <option value="VIP">VIP / Priority</option>
                    <option value="Walk-in">Walk-in</option>
                    <option value="Government">Government / PSU</option>
                    <option value="Export">Export / International</option>
                  </select>
                  <small className="field-hint">Segregate customers &amp; vendors for filtering and targeted pricing.</small>
                </div>
                {companyCollectsTcs || form.tcs_declaration_received ? (
                  <div className="field field--full">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <input
                        id="ledger-tcs-declaration"
                        type="checkbox"
                        checked={Boolean(form.tcs_declaration_received)}
                        onChange={(e) => setForm((c) => ({ ...c, tcs_declaration_received: e.target.checked }))}
                      />
                      <label htmlFor="ledger-tcs-declaration" style={{ marginBottom: 0, cursor: 'pointer' }}>
                        TCS declaration received (s.394(2)) - buyer uses the goods for manufacturing
                      </label>
                    </div>
                  </div>
                ) : null}
                <div className="field field--full">
                  <label htmlFor="ledger-opening-balance">Opening balance</label>
                  <div className="opening-balance-group">
                    <div className="opening-balance-group__amount">
                      <input
                        id="ledger-opening-balance"
                        className="input"
                        type="number"
                        step="0.01"
                        min="0"
                        value={openingBalanceMagnitude(form.opening_balance) ?? ''}
                        onChange={(e) => setForm((c) => ({ ...c, opening_balance: parseOpeningBalanceInput(e.target.value, openingBalanceSide) }))}
                        placeholder="0.00"
                      />
                    </div>
                    <div className="opening-balance-group__type">
                      <label htmlFor="ledger-opening-balance-side">Type</label>
                      <select
                        id="ledger-opening-balance-side"
                        className="select"
                        value={openingBalanceSide}
                        onChange={(e) => {
                          const nextSide = e.target.value as OpeningBalanceSide;
                          setOpeningBalanceSide(nextSide);
                          setForm((c) => ({ ...c, opening_balance: applyOpeningBalanceSide(c.opening_balance, nextSide) }));
                        }}
                      >
                        <option value="debit">Debit (they owe you)</option>
                        <option value="credit">Credit (you owe them)</option>
                      </select>
                    </div>
                  </div>
                  <small className="field-hint">Enter the amount only. Choose debit or credit separately. Leave blank for none.</small>
                </div>
                <div className="field field--full">
                  <label htmlFor="ledger-address">Billing address</label>
                  <textarea
                    id="ledger-address"
                    className="textarea"
                    value={form.address}
                    onChange={(e) => setForm((c) => ({ ...c, address: e.target.value }))}
                    placeholder="12 MG Road, Pune, Maharashtra 411001"
                  />
                </div>
                <div className="field field--full">
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <input
                      id="ledger-shipping-same"
                      type="checkbox"
                      checked={shippingSameAsBilling}
                      onChange={(e) => setShippingSameAsBilling(e.target.checked)}
                    />
                    <label htmlFor="ledger-shipping-same" style={{ marginBottom: 0, cursor: 'pointer' }}>
                      Shipping address same as billing address
                    </label>
                  </div>
                </div>
                {!shippingSameAsBilling ? (
                  <>
                    <div className="field">
                      <label htmlFor="ledger-shipping-label">Shipping address label</label>
                      <input
                        id="ledger-shipping-label"
                        className="input"
                        value={shippingLabel}
                        onChange={(e) => setShippingLabel(e.target.value)}
                        placeholder="Warehouse / Site / Branch"
                      />
                    </div>
                    <div className="field field--full">
                      <label htmlFor="ledger-shipping-address">Shipping address</label>
                      <textarea
                        id="ledger-shipping-address"
                        className="textarea"
                        value={shippingAddress}
                        onChange={(e) => setShippingAddress(e.target.value)}
                        placeholder="Plot 42, MIDC Industrial Area, Navi Mumbai 400705"
                      />
                    </div>
                  </>
                ) : null}
              </div>
            </section>

            <section className="form-section">
              <div className="form-section__header">
                <div>
                  <p className="form-section__eyebrow">Optional</p>
                  <h3 className="form-section__title">Contact details</h3>
                  <p className="form-section__copy">Add direct communication details if you email invoices or want faster follow-up later.</p>
                </div>
              </div>
              <div className="field-grid">
                <div className="field">
                  <label htmlFor="ledger-email">Email</label>
                  <input
                    id="ledger-email"
                    className="input"
                    value={form.email}
                    onChange={(e) => setForm((c) => ({ ...c, email: e.target.value }))}
                    placeholder="accounts@example.com"
                  />
                </div>
                <div className="field">
                  <label htmlFor="ledger-website">Website</label>
                  <input
                    id="ledger-website"
                    className="input"
                    value={form.website}
                    onChange={(e) => setForm((c) => ({ ...c, website: e.target.value }))}
                    placeholder="https://www.example.com"
                  />
                </div>
              </div>
            </section>

            <section className="form-section">
              <div className="form-section__header">
                <div>
                  <p className="form-section__eyebrow">Optional</p>
                  <h3 className="form-section__title">Banking details</h3>
                  <p className="form-section__copy">Useful when this ledger needs payment instructions on statements, reminders, or exported documents.</p>
                </div>
              </div>
              <div className="field-grid">
                <div className="field">
                  <label htmlFor="ledger-bank-name">Bank name</label>
                  <input
                    id="ledger-bank-name"
                    className="input"
                    value={form.bank_name}
                    onChange={(e) => setForm((c) => ({ ...c, bank_name: e.target.value }))}
                    placeholder="HDFC Bank"
                  />
                </div>
                <div className="field">
                  <label htmlFor="ledger-branch-name">Branch</label>
                  <input
                    id="ledger-branch-name"
                    className="input"
                    value={form.branch_name}
                    onChange={(e) => setForm((c) => ({ ...c, branch_name: e.target.value }))}
                    placeholder="Bandra West"
                  />
                </div>
                <div className="field">
                  <label htmlFor="ledger-account-name">Account holder</label>
                  <input
                    id="ledger-account-name"
                    className="input"
                    value={form.account_name}
                    onChange={(e) => setForm((c) => ({ ...c, account_name: e.target.value }))}
                    placeholder="Sharma Traders"
                  />
                </div>
                <div className="field">
                  <label htmlFor="ledger-account-number">Account number</label>
                  <input
                    id="ledger-account-number"
                    className="input"
                    value={form.account_number}
                    onChange={(e) => setForm((c) => ({ ...c, account_number: e.target.value }))}
                    placeholder="123456789012"
                  />
                </div>
                <div className="field">
                  <label htmlFor="ledger-ifsc">IFSC</label>
                  <input
                    id="ledger-ifsc"
                    className="input"
                    value={form.ifsc_code}
                    onChange={(e) => setForm((c) => ({ ...c, ifsc_code: e.target.value }))}
                    placeholder="HDFC0001234"
                  />
                  <small className="field-hint">Format: SBIN0001234</small>
                </div>
              </div>
            </section>

            <div className="form-action-bar">
              <div className="form-action-bar__meta">
                <strong>* Required:</strong> ledger name.
              </div>
              <button type="button" className="button button--secondary" onClick={() => navigate('/ledgers')} title="Cancel and return to ledgers" aria-label="Cancel and return to ledgers">
                Cancel
              </button>
              <button className="button button--primary" disabled={submitting} title={editingLedgerId ? "Update ledger" : "Create ledger"} aria-label={editingLedgerId ? "Update ledger" : "Create ledger"}>
                {submitting
                  ? (editingLedgerId ? 'Updating ledger...' : 'Saving ledger...')
                  : (editingLedgerId ? 'Update ledger' : 'Create ledger')}
              </button>
            </div>
          </form>
        </article>
      </section>
    </div>
  );
}
