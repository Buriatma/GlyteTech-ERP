import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, CheckCircle2, HardDrive, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import api, { getApiErrorMessage } from '../../api/client';
import '../../admin/admin.css';

interface CompanyStorageStatus {
  plan_tier: string;
  can_use_byo_storage: boolean;
  storage_mode: 'shared' | 'byo';
  has_custom_storage: boolean;
  storage_last_checked_at: string | null;
}

export default function StorageSettingsPage() {
  const queryClient = useQueryClient();
  const [endpointUrl, setEndpointUrl] = useState('');
  const [bucketName, setBucketName] = useState('');
  const [accessKeyId, setAccessKeyId] = useState('');
  const [secretAccessKey, setSecretAccessKey] = useState('');
  const [region, setRegion] = useState('auto');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const statusQuery = useQuery({
    queryKey: ['company', 'storage'],
    queryFn: async () => (await api.get<CompanyStorageStatus>('/company/storage')).data,
  });

  const testMutation = useMutation({
    mutationFn: async () =>
      (await api.post<{ ok: boolean; bucket: string }>('/company/storage/test', {
        storage_mode: 'byo',
        endpoint_url: endpointUrl.trim() || undefined,
        bucket_name: bucketName.trim() || undefined,
        access_key_id: accessKeyId.trim() || undefined,
        secret_access_key: secretAccessKey.trim() || undefined,
        region: region.trim() || 'auto',
      })).data,
    onSuccess: (res) => {
      setError(null);
      setNotice(`Storage bucket "${res.bucket}" connected successfully.`);
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Storage connection failed.')),
  });

  const saveMutation = useMutation({
    mutationFn: async (mode: 'shared' | 'byo') =>
      (await api.put<CompanyStorageStatus>('/company/storage', {
        storage_mode: mode,
        endpoint_url: endpointUrl.trim() || undefined,
        bucket_name: bucketName.trim() || undefined,
        access_key_id: accessKeyId.trim() || undefined,
        secret_access_key: secretAccessKey.trim() || undefined,
        region: region.trim() || 'auto',
      })).data,
    onSuccess: (res) => {
      setError(null);
      setNotice(`Storage mode set to ${res.storage_mode.toUpperCase()}.`);
      setSecretAccessKey('');
      void queryClient.invalidateQueries({ queryKey: ['company', 'storage'] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to save storage settings.')),
  });

  const migrateMutation = useMutation({
    mutationFn: async () =>
      (await api.post<{ ok: boolean; transferred: number; cleaned: number }>('/company/storage/migrate-and-clean')).data,
    onSuccess: (res) => {
      setError(null);
      setNotice(`Transferred ${res.transferred} assets to your R2/B2 bucket and cleaned ${res.cleaned} platform objects.`);
      void queryClient.invalidateQueries({ queryKey: ['company', 'storage'] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Storage migration failed.')),
  });

  const status = statusQuery.data;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <p className="eyebrow">Object Storage</p>
          <h1>BYO Cloudflare R2 / Backblaze B2</h1>
          <p className="page-head__sub">
            Store your logos, signatures, and archived invoice PDFs in your own S3-compatible R2/B2 bucket, and migrate existing assets off platform storage.
          </p>
        </div>
      </div>

      {notice && <div className="banner banner--success">{notice}</div>}
      {error && <div className="banner banner--error">{error}</div>}

      {status && !status.can_use_byo_storage ? (
        <div className="surface-card">
          <div className="banner">
            <ShieldCheck size={16} aria-hidden="true" />
            <span>Bring-Your-Own R2 / B2 Storage is available on the <strong>Enterprise</strong> plan.</span>
          </div>
        </div>
      ) : status ? (
        <div className="surface-card stack">
          <div className="section-head">
            <div>
              <h2>Bucket Configuration</h2>
              <p className="table-subtext">Active mode: <strong>{status.storage_mode.toUpperCase()}</strong></p>
            </div>
            <span className={`status-pill ${status.storage_mode === 'byo' ? 'status-pill--accent' : ''}`}>
              {status.storage_mode === 'byo' ? 'BYO R2 / B2' : 'Platform Storage'}
            </span>
          </div>

          <div className="sa-form-grid">
            <div className="field">
              <label htmlFor="r2-endpoint">S3 / R2 / B2 Endpoint URL</label>
              <input id="r2-endpoint" className="input" placeholder="https://<account_id>.r2.cloudflarestorage.com" value={endpointUrl} onChange={(e) => setEndpointUrl(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="r2-bucket">Bucket Name</label>
              <input id="r2-bucket" className="input" placeholder="my-company-erp-assets" value={bucketName} onChange={(e) => setBucketName(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="r2-ak">Access Key ID</label>
              <input id="r2-ak" className="input" value={accessKeyId} onChange={(e) => setAccessKeyId(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="r2-sk">Secret Access Key</label>
              <input id="r2-sk" type="password" className="input" value={secretAccessKey} onChange={(e) => setSecretAccessKey(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="r2-reg">Region</label>
              <input id="r2-reg" className="input" value={region} onChange={(e) => setRegion(e.target.value)} />
            </div>
          </div>

          <div className="button-row">
            <button type="button" className="button button--ghost" disabled={testMutation.isPending} onClick={() => testMutation.mutate()}>
              <CheckCircle2 size={14} aria-hidden="true" /> Test Bucket
            </button>
            <button type="button" className="button button--primary" disabled={saveMutation.isPending} onClick={() => saveMutation.mutate('byo')}>
              <HardDrive size={14} aria-hidden="true" /> Save &amp; Enable BYO Storage
            </button>
            <button
              type="button"
              className="button button--ghost"
              disabled={!status.has_custom_storage || migrateMutation.isPending}
              onClick={() => migrateMutation.mutate()}
            >
              <ArrowRightLeft size={14} aria-hidden="true" /> Transfer &amp; Clean Platform Assets
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
