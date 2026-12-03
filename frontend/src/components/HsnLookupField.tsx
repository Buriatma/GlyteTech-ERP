import { useState } from 'react';
import { Search } from 'lucide-react';
import { searchHsnCodes, type HsnEntry } from '../utils/hsnCodes';

interface HsnLookupFieldProps {
  onSelect: (entry: HsnEntry) => void;
}

export default function HsnLookupField({ onSelect }: HsnLookupFieldProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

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

  const results = searchHsnCodes(query);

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
          placeholder="Search item or code (e.g. laptop, repair, 8471)…"
          aria-label="Search HSN or SAC code"
          autoFocus
        />
        <button type="button" className="button button--ghost button--small" onClick={() => setOpen(false)}>
          Close
        </button>
      </div>
      {results.length === 0 ? (
        <p className="table-subtext" style={{ margin: 0 }}>No common HSN/SAC matches. Type the code directly above.</p>
      ) : (
        <div className="stack" style={{ gap: '4px', maxHeight: '160px', overflowY: 'auto' }}>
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
