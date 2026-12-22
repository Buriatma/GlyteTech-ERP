import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import api from '../api/client';
import { searchHsnCodes, type HsnEntry } from '../utils/hsnCodes';

interface HsnLookupFieldProps {
  onSelect: (entry: HsnEntry) => void;
}

interface RemoteHsnItem {
  code: string;
  description: string;
  gst_rate: number;
  source?: string;
}

export default function HsnLookupField({ onSelect }: HsnLookupFieldProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [remoteResults, setRemoteResults] = useState<HsnEntry[] | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setRemoteResults(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const res = await api.get<{ items: RemoteHsnItem[] }>('/products/hsn-search', {
          params: { q: trimmed, limit: 12 },
        });
        if (!cancelled) {
          setRemoteResults(
            (res.data.items || []).map((item) => ({
              code: item.code,
              description: item.description,
              gstRate: item.gst_rate,
            })),
          );
        }
      } catch {
        if (!cancelled) setRemoteResults(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  if (!open) {
    return (
      <button
        type="button"
        className="link-button"
        onClick={() => setOpen(true)}
        style={{ fontSize: '0.82rem', marginTop: '4px' }}
      >
        <Search size={12} aria-hidden="true" /> Search HSN / SAC code
      </button>
    );
  }

  const localResults = searchHsnCodes(query);
  const results = remoteResults && remoteResults.length > 0 ? remoteResults : localResults;

  return (
    <div
      className="summary-box stack"
      style={{ marginTop: '6px', padding: '10px', gap: '8px', background: 'var(--bg-card-strong, var(--bg))' }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        <input
          type="search"
          className="input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search product or code (e.g. solar panel, cctv, shirt, repair, 8471)…"
          aria-label="Search HSN or SAC code"
          autoFocus
        />
        <button type="button" className="button button--ghost button--small" onClick={() => setOpen(false)}>
          Close
        </button>
      </div>
      {loading && <p className="table-subtext" style={{ margin: 0 }}>Searching official GST HSN directory…</p>}
      {!loading && results.length === 0 ? (
        <p className="table-subtext" style={{ margin: 0 }}>No HSN/SAC matches found. Type the 4/6/8-digit code directly above.</p>
      ) : (
        <div className="stack" style={{ gap: '4px', maxHeight: '200px', overflowY: 'auto' }}>
          {results.map((entry) => (
            <button
              key={entry.code}
              type="button"
              className="button button--ghost button--small"
              style={{ justifyContent: 'space-between', textAlign: 'left', height: 'auto', padding: '6px 8px' }}
              onClick={() => {
                onSelect(entry);
                setOpen(false);
              }}
            >
              <span>
                <strong>{entry.code}</strong> — {entry.description}
              </span>
              <span className="table-subtext">{entry.gstRate}% GST</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
