import { useEffect, useRef, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';

interface DatePickerInputProps {
  id?: string;
  value: string;
  onChange: (nextIso: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  max?: string;
  min?: string;
}

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function parseManualDate(raw: string): string | null {
  const s = raw.trim();
  if (!s) return '';
  // YYYY-MM-DD
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (iso) {
    const [, y, m, d] = iso;
    const mm = Number(m);
    const dd = Number(d);
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return `${y}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    }
  }
  // DD/MM/YYYY or DD-MM-YYYY
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (dmy) {
    const [, d, m, y] = dmy;
    const mm = Number(m);
    const dd = Number(d);
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return `${y}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    }
  }
  return null;
}

function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export default function DatePickerInput({
  id,
  value,
  onChange,
  placeholder = 'YYYY-MM-DD',
  ariaLabel = 'Date',
  max,
  min,
}: DatePickerInputProps) {
  const [draft, setDraft] = useState(value);
  const [open, setOpen] = useState(false);
  const [alignRight, setAlignRight] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const initialView = (() => {
    const parsed = parseManualDate(value);
    if (parsed) {
      const [y, m] = parsed.split('-').map(Number);
      return { year: y, month: m - 1 };
    }
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  })();

  const [viewYear, setViewYear] = useState(initialView.year);
  const [viewMonth, setViewMonth] = useState(initialView.month);

  useEffect(() => {
    setDraft(value);
    const parsed = parseManualDate(value);
    if (parsed) {
      const [y, m] = parsed.split('-').map(Number);
      setViewYear(y);
      setViewMonth(m - 1);
    }
  }, [value]);

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const handleInputChange = (text: string) => {
    setDraft(text);
    const parsed = parseManualDate(text);
    if (parsed !== null) {
      onChange(parsed);
    }
  };

  const handleBlur = () => {
    const parsed = parseManualDate(draft);
    if (parsed !== null) {
      setDraft(parsed);
      onChange(parsed);
    } else {
      setDraft(value);
    }
  };

  const firstDay = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const cells: Array<number | null> = [
    ...Array.from({ length: firstDay }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];

  const today = todayIso();

  const shiftMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  return (
    <div className="date-picker" ref={wrapRef}>
      <div className="date-picker__control">
        <input
          id={id}
          type="text"
          className="input date-picker__input"
          value={draft}
          onChange={(e) => handleInputChange(e.target.value)}
          onBlur={handleBlur}
          placeholder={placeholder}
          aria-label={ariaLabel}
          inputMode="numeric"
        />
        <button
          type="button"
          className="date-picker__btn"
          aria-label={`Open calendar for ${ariaLabel}`}
          aria-expanded={open}
          onClick={() => {
            setOpen((prev) => {
              const next = !prev;
              if (next && wrapRef.current && typeof window !== 'undefined') {
                const rect = wrapRef.current.getBoundingClientRect();
                setAlignRight(rect.left + 260 > window.innerWidth);
              }
              return next;
            });
          }}
        >
          <Calendar size={15} />
        </button>
      </div>

      {open ? (
        <div className={`date-picker__popover${alignRight ? ' date-picker__popover--right' : ''}`} role="dialog" aria-label="Calendar">
          <div className="date-picker__header">
            <button
              type="button"
              className="button button--ghost button--icon button--small"
              onClick={() => shiftMonth(-1)}
              aria-label="Previous month"
            >
              <ChevronLeft size={15} />
            </button>
            <strong className="date-picker__title">
              {MONTHS[viewMonth]} {viewYear}
            </strong>
            <button
              type="button"
              className="button button--ghost button--icon button--small"
              onClick={() => shiftMonth(1)}
              aria-label="Next month"
            >
              <ChevronRight size={15} />
            </button>
          </div>
          <div className="date-picker__weekdays">
            {WEEKDAYS.map((w) => (
              <span key={w}>{w}</span>
            ))}
          </div>
          <div className="date-picker__grid">
            {cells.map((day, idx) => {
              if (day === null) {
                return <span key={`empty-${idx}`} />;
              }
              const iso = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
              const disabled = Boolean((min && iso < min) || (max && iso > max));
              const isSelected = iso === value;
              const isToday = iso === today;
              return (
                <button
                  key={iso}
                  type="button"
                  disabled={disabled}
                  className={`date-picker__day${isSelected ? ' is-selected' : ''}${isToday ? ' is-today' : ''}`}
                  onClick={() => {
                    setDraft(iso);
                    onChange(iso);
                    setOpen(false);
                  }}
                >
                  {day}
                </button>
              );
            })}
          </div>
          <div className="date-picker__footer">
            <button
              type="button"
              className="button button--ghost button--small"
              onClick={() => {
                setDraft(today);
                onChange(today);
                setOpen(false);
              }}
            >
              Today
            </button>
            <button
              type="button"
              className="button button--ghost button--small"
              onClick={() => {
                setDraft('');
                onChange('');
                setOpen(false);
              }}
            >
              Clear
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
