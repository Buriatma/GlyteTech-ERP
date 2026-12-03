import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import api from '../api/client';
import type { Product } from '../types/api';
import { createOption, labelForValueChange } from './productComboboxCreate';

type ProductComboboxProps = {
  id: string;
  products: Product[];
  value: string; // product id as string
  onChange: (productId: string, product: Product) => void;
  onQueryChange?: (query: string) => void;
  /**
   * Opt-in clear button, shown only once a product is selected. Omit it where
   * the selection is required (invoice line items).
   */
  onClear?: () => void;
  /**
   * Opt-in: when nothing matches the typed text, offer "Create product" and call this
   * with the typed name. Omit it where creating a product from here makes no sense.
   */
  onCreateNew?: (name: string) => void;
  required?: boolean;
};

export default function ProductCombobox({ id, products, value, onChange, onQueryChange, onClear, onCreateNew, required }: ProductComboboxProps) {
  const selectedProduct = products.find((p) => String(p.id) === value);
  const [query, setQuery] = useState(selectedProduct ? `${selectedProduct.name} (${selectedProduct.sku})` : '');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [searching, setSearching] = useState(false);
  const [serverResults, setServerResults] = useState<Product[] | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestRequest = useRef(0);

  // Sync label when external value changes (e.g. default product on load, or the
  // form resetting after an invoice is saved, which keeps the same line id).
  const previousValue = useRef(value);
  useEffect(() => {
    const next = labelForValueChange(previousValue.current, value, products.find((prod) => String(prod.id) === value));
    previousValue.current = value;
    if (next !== null) setQuery(next);
  }, [value, products]);

  // Typed text is not a selection. Without this, `required` passes as soon as
  // the box holds any text, and the line is submitted with no product.
  useEffect(() => {
    inputRef.current?.setCustomValidity(required && !value ? 'Pick a product from the list.' : '');
  }, [required, value]);

  // On blur, a typed name or SKU that exactly matches one product selects it.
  function handleBlur() {
    if (value) return;
    const typed = query.trim().toLowerCase();
    if (!typed) return;
    const pool = [...(serverResults ?? []), ...products];
    const matches = pool.filter((p) =>
      p.name.trim().toLowerCase() === typed
      || p.sku.trim().toLowerCase() === typed
      || `${p.name} (${p.sku})`.toLowerCase() === typed,
    );
    const unique = new Map(matches.map((p) => [p.id, p]));
    if (unique.size === 1) handleSelect([...unique.values()][0]);
  }

  // Cleanup debounce timer on unmount
  useEffect(() => () => {
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    latestRequest.current += 1;
  }, []);

  // When typing: use server results (already filtered). When not typing: show full prop list.
  const suggestions = open
    ? serverResults !== null
      ? serverResults
      : searching && query.trim() !== ''
        ? products.filter((p) => `${p.name} ${p.sku} ${p.hsn_sac ?? ''}`.toLowerCase().includes(query.toLowerCase()))
        : products
    : [];

  const create = open
    ? createOption({ query, matchCount: suggestions.length, settled: serverResults !== null, canCreate: Boolean(onCreateNew) })
    : null;

  function handleCreate() {
    if (!create || !onCreateNew) return;
    latestRequest.current += 1;
    setOpen(false);
    setActiveIndex(-1);
    setSearching(false);
    setServerResults(null);
    onCreateNew(create.name);
  }

  function handleInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const val = e.target.value;
    setQuery(val);
    setSearching(true);
    setOpen(true);
    setActiveIndex(-1);
    onQueryChange?.(val);

    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    if (val.trim() === '') {
      latestRequest.current += 1;
      setServerResults(null);
      return;
    }
    const requestId = latestRequest.current + 1;
    latestRequest.current = requestId;
    searchTimerRef.current = setTimeout(() => {
      void (async () => {
        try {
          const res = await api.get<{ items: Product[] }>('/products/', {
            params: { page: 1, page_size: 30, search: val.trim() },
          });
          if (latestRequest.current !== requestId) return;
          setServerResults(res.data.items);
        } catch {
          if (latestRequest.current !== requestId) return;
          // silently ignore search errors
        }
      })();
    }, 250);
  }

  function handleSelect(product: Product) {
    latestRequest.current += 1;
    setQuery(`${product.name} (${product.sku})`);
    setOpen(false);
    setActiveIndex(-1);
    setSearching(false);
    setServerResults(null);
    onChange(String(product.id), product);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'Enter') {
        setOpen(true);
        setActiveIndex(0);
        e.preventDefault();
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, Math.max(suggestions.length, create ? 1 : 0) - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (activeIndex >= 0 && suggestions[activeIndex]) {
        handleSelect(suggestions[activeIndex]);
      } else if (create) {
        handleCreate();
      }
    } else if (e.key === 'Escape') {
      latestRequest.current += 1;
      setOpen(false);
      setActiveIndex(-1);
      setSearching(false);
      setServerResults(null);
      const p = products.find((prod) => String(prod.id) === value);
      if (p) setQuery(`${p.name} (${p.sku})`);
    }
  }

  // Scroll active item into view
  useEffect(() => {
    if (activeIndex >= 0 && listRef.current) {
      const item = listRef.current.children[activeIndex] as HTMLElement | undefined;
      item?.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex]);

  // Close on outside click
  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        latestRequest.current += 1;
        setOpen(false);
        setSearching(false);
        setServerResults(null);
        const p = products.find((prod) => String(prod.id) === value);
        if (p) setQuery(`${p.name} (${p.sku})`);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [value, products]);

  const listboxId = `${id}-listbox`;
  const showClear = Boolean(onClear && value);

  function handleClear() {
    latestRequest.current += 1;
    setQuery('');
    setOpen(false);
    setSearching(false);
    setActiveIndex(-1);
    setServerResults(null);
    onQueryChange?.('');
    onClear?.();
    inputRef.current?.focus();
  }

  return (
    <div ref={containerRef} className="combobox" style={{ position: 'relative' }}>
      <input
        ref={inputRef}
        id={id}
        className={`input${showClear ? ' input--clearable' : ''}`}
        type="text"
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        aria-controls={listboxId}
        aria-activedescendant={activeIndex >= 0 ? `${id}-option-${activeIndex}` : undefined}
        value={query}
        onChange={handleInputChange}
        onFocus={() => { setOpen(true); setSearching(false); inputRef.current?.select(); }}
        onKeyDown={handleKeyDown}
        onBlur={handleBlur}
        placeholder="Search by name or SKU…"
        required={required}
      />
      {showClear && (
        <button
          type="button"
          className="combobox__clear"
          aria-label="Clear selection"
          // mousedown would fire before the outside-click handler re-syncs the
          // old label back in.
          onMouseDown={(e) => { e.preventDefault(); handleClear(); }}
        >
          <X size={14} aria-hidden="true" />
        </button>
      )}
      {open && suggestions.length > 0 && (
        <ul
          ref={listRef}
          id={listboxId}
          role="listbox"
          className="combobox__list"
          style={{
            position: 'absolute',
            top: '100%',
            left: 0,
            right: 0,
            zIndex: 50,
            maxHeight: '200px',
            overflowY: 'auto',
            margin: 0,
            padding: 0,
            listStyle: 'none',
            border: '1px solid var(--border)',
            borderRadius: '6px',
            background: 'var(--surface)',
            boxShadow: '0 4px 12px rgb(var(--rgb-shadow) / 0.12)',
          }}
        >
          {suggestions.map((p, i) => (
            <li
              key={p.id}
              id={`${id}-option-${i}`}
              role="option"
              aria-selected={String(p.id) === value}
              onMouseDown={(e) => { e.preventDefault(); handleSelect(p); }}
              style={{
                padding: '8px 12px',
                cursor: 'pointer',
                background: i === activeIndex ? 'var(--accent)' : String(p.id) === value ? 'var(--surface-subtle)' : 'transparent',
                color: i === activeIndex ? 'var(--on-accent)' : 'var(--text)',
              }}
            >
              {p.name}{' '}
              <span style={{ opacity: 0.75, fontSize: '0.85em', color: i === activeIndex ? 'var(--on-accent)' : 'var(--muted)' }}>
                ({p.sku}{p.hsn_sac ? ` · HSN ${p.hsn_sac}` : ''})
              </span>
            </li>
          ))}
          {onCreateNew && (
            <li
              role="option"
              aria-selected={false}
              onMouseDown={(e) => {
                e.preventDefault();
                latestRequest.current += 1;
                setOpen(false);
                setActiveIndex(-1);
                setSearching(false);
                setServerResults(null);
                onCreateNew(query.trim());
              }}
              style={{
                padding: '8px 12px',
                cursor: 'pointer',
                fontWeight: 600,
                borderTop: '1px solid var(--border)',
                color: 'var(--accent)',
              }}
            >
              + {query.trim() ? `Create "${query.trim()}"` : 'New product'}
            </li>
          )}
        </ul>
      )}
      {open && suggestions.length === 0 && searching && query.trim() !== '' && (
        <div
          style={{
            position: 'absolute',
            top: '100%',
            left: 0,
            right: 0,
            zIndex: 50,
            padding: '8px 12px',
            border: '1px solid var(--border)',
            borderRadius: '6px',
            background: 'var(--surface)',
            color: 'var(--text-muted)',
            fontSize: '0.9em',
          }}
        >
          No products matching "{query}"
          {create && (
            <ul id={listboxId} role="listbox" style={{ margin: '6px -12px -8px', padding: 0, listStyle: 'none', borderTop: '1px solid var(--border)' }}>
              <li
                id={`${id}-option-0`}
                role="option"
                aria-selected={activeIndex === 0}
                onMouseDown={(e) => { e.preventDefault(); handleCreate(); }}
                style={{
                  padding: '8px 12px',
                  cursor: 'pointer',
                  fontWeight: 600,
                  background: activeIndex === 0 ? 'var(--accent)' : 'transparent',
                  color: activeIndex === 0 ? 'var(--on-accent)' : 'var(--accent)',
                }}
              >
                + {create.label}
              </li>
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
