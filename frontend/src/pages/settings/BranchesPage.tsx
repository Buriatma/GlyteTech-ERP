import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building, Plus, Trash2 } from 'lucide-react';
import { FormEvent, useState } from 'react';
import api, { getApiErrorMessage } from '../../api/client';
import '../../admin/admin.css';

interface Branch {
  id: number;
  name: string;
  code: string;
  gstin: string | null;
  address: string | null;
  state_code: string | null;
  is_default: boolean;
}

export default function BranchesPage() {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [gstin, setGstin] = useState('');
  const [address, setAddress] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ['company', 'branches'],
    queryFn: async () => (await api.get<{ items: Branch[] }>('/branches')).data,
  });

  const createMutation = useMutation({
    mutationFn: async () =>
      (await api.post<Branch>('/branches', {
        name: name.trim(),
        code: code.trim(),
        gstin: gstin.trim() || null,
        address: address.trim() || null,
        is_default: isDefault,
      })).data,
    onSuccess: (b) => {
      setError(null);
      setNotice(`Added branch "${b.name}" (${b.code}).`);
      setName('');
      setCode('');
      setGstin('');
      setAddress('');
      setIsDefault(false);
      void queryClient.invalidateQueries({ queryKey: ['company', 'branches'] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to create branch.')),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => (await api.delete(`/branches/${id}`)).data,
    onSuccess: () => {
      setError(null);
      setNotice('Branch removed.');
      void queryClient.invalidateQueries({ queryKey: ['company', 'branches'] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to delete branch.')),
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    createMutation.mutate();
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <p className="eyebrow">Enterprise Locations</p>
          <h1>Branches &amp; Warehouses</h1>
          <p className="page-head__sub">
            Manage multiple office branches, warehouses, and state GSTINs under your business.
          </p>
        </div>
      </div>

      {notice && <div className="banner banner--success">{notice}</div>}
      {error && <div className="banner banner--error">{error}</div>}

      <form className="surface-card stack" onSubmit={handleSubmit}>
        <h2>Add Branch / Warehouse</h2>
        <div className="sa-form-grid">
          <div className="field">
            <label htmlFor="br-name">Branch Name</label>
            <input id="br-name" className="input" required placeholder="Mumbai Warehouse" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="br-code">Code</label>
            <input id="br-code" className="input" required placeholder="MUM-01" value={code} onChange={(e) => setCode(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="br-gstin">Branch GSTIN (optional)</label>
            <input id="br-gstin" className="input" placeholder="27ABCDE1234F1Z5" value={gstin} onChange={(e) => setGstin(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="br-addr">Address</label>
            <input id="br-addr" className="input" value={address} onChange={(e) => setAddress(e.target.value)} />
          </div>
        </div>
        <label className="sa-checkbox">
          <input type="checkbox" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} />
          <span>Set as Default Branch</span>
        </label>
        <div className="button-row">
          <button type="submit" className="button button--primary button--small" disabled={createMutation.isPending}>
            <Plus size={14} aria-hidden="true" /> Add Branch
          </button>
        </div>
      </form>

      <div className="surface-card">
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Branch</th>
                <th>Code</th>
                <th>GSTIN</th>
                <th>Address</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {(query.data?.items ?? []).map((b) => (
                <tr key={b.id}>
                  <td>
                    <div className="sa-checkbox">
                      <Building size={14} aria-hidden="true" />
                      <strong>{b.name}</strong>
                      {b.is_default && <span className="status-pill status-pill--accent">Default</span>}
                    </div>
                  </td>
                  <td><code>{b.code}</code></td>
                  <td>{b.gstin || '—'}</td>
                  <td>{b.address || '—'}</td>
                  <td>
                    <button
                      type="button"
                      className="button button--ghost button--small"
                      onClick={() => deleteMutation.mutate(b.id)}
                    >
                      <Trash2 size={13} aria-hidden="true" /> Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
