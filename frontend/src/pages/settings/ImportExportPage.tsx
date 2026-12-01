import { useState } from 'react';
import { Download, FileSpreadsheet, Upload } from 'lucide-react';
import api, { getApiErrorMessage } from '../../api/client';
import StatusToasts from '../../components/StatusToasts';

type EntityScope = 'all' | 'customers' | 'suppliers' | 'items';

interface ImportResult {
  created: number;
  updated: number;
  skipped: number;
  errors: string[];
}

export default function ImportExportPage() {
  const [entity, setEntity] = useState<EntityScope>('all');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [result, setResult] = useState<ImportResult | null>(null);

  async function downloadCsv(endpoint: 'template' | 'export') {
    try {
      setBusy(true);
      setError('');
      const res = await api.get(`/import-export/${endpoint}`, {
        params: { entity },
        responseType: 'blob',
      });
      const url = window.URL.createObjectURL(res.data as Blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `glytetech_erp_${entity}_${endpoint}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      setSuccess(endpoint === 'template' ? 'CSV template downloaded.' : 'CSV export downloaded.');
    } catch (err) {
      setError(getApiErrorMessage(err, `Unable to download CSV ${endpoint}`));
    } finally {
      setBusy(false);
    }
  }

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      setBusy(true);
      setError('');
      setSuccess('');
      setResult(null);
      const formData = new FormData();
      formData.append('file', file);
      const res = await api.post<ImportResult>('/import-export/import', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setResult(res.data);
      setSuccess(`Imported: ${res.data.created} created, ${res.data.updated} updated.`);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to import CSV'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page-grid">
      <section className="page-hero">
        <div>
          <p className="eyebrow">Data Management</p>
          <h1 className="page-title">Unified CSV Import &amp; Export</h1>
          <p className="section-copy">
            Import or export Customers, Suppliers, and Catalogue Items from a single CSV template.
          </p>
        </div>
      </section>

      <StatusToasts error={error} success={success} onClearError={() => setError('')} onClearSuccess={() => setSuccess('')} />

      <section className="panel stack">
        <div className="panel__header">
          <div>
            <p className="eyebrow">Step 1 · Template &amp; Export</p>
            <h2 className="nav-panel__title">Download Unified CSV Template or Existing Data</h2>
          </div>
        </div>

        <div className="field-grid">
          <div className="field">
            <label htmlFor="csv-entity-scope">Data scope</label>
            <select
              id="csv-entity-scope"
              className="select"
              value={entity}
              onChange={(e) => setEntity(e.target.value as EntityScope)}
            >
              <option value="all">All in one (Customers + Suppliers + Items)</option>
              <option value="customers">Customers only</option>
              <option value="suppliers">Suppliers / Vendors only</option>
              <option value="items">Catalogue Items &amp; Stock only</option>
            </select>
            <small className="field-hint">
              The <code>record_type</code> column accepts <code>customer</code>, <code>supplier</code>, <code>both</code>, or <code>item</code>.
            </small>
          </div>
        </div>

        <div className="button-row">
          <button type="button" className="button button--secondary" disabled={busy} onClick={() => void downloadCsv('template')}>
            <FileSpreadsheet size={16} /> Download CSV Template
          </button>
          <button type="button" className="button button--primary" disabled={busy} onClick={() => void downloadCsv('export')}>
            <Download size={16} /> Export Current Data (CSV)
          </button>
        </div>
      </section>

      <section className="panel stack">
        <div className="panel__header">
          <div>
            <p className="eyebrow">Step 2 · Bulk Import</p>
            <h2 className="nav-panel__title">Upload Filled CSV File</h2>
            <p className="section-copy">
              Existing customers/suppliers are matched by GSTIN or name; existing items are matched by SKU. New rows are created automatically.
            </p>
          </div>
        </div>

        <div>
          <label className="button button--primary" style={{ cursor: busy ? 'wait' : 'pointer', display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            <Upload size={16} />
            {busy ? 'Importing...' : 'Choose CSV File to Import'}
            <input type="file" accept=".csv,text/csv" onChange={(e) => void handleUpload(e)} disabled={busy} style={{ display: 'none' }} />
          </label>
        </div>

        {result ? (
          <div className="stack">
            <p className="section-copy">
              <strong>Result:</strong> {result.created} created · {result.updated} updated · {result.skipped} skipped
            </p>
            {result.errors.length > 0 ? (
              <div className="form-error">
                {result.errors.map((errMsg, idx) => (
                  <p key={idx} style={{ margin: '2px 0' }}>{errMsg}</p>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}
