export type VisitFrequency = 'none' | 'one_time' | 'monthly' | 'quarterly' | 'half_yearly' | 'yearly';

export interface AmcVisitEventInput {
  id: number;
  contract_title: string;
  customer_name: string;
  customer_phone?: string | null;
  customer_email?: string | null;
  company_name?: string | null;
  next_visit_date: string; // YYYY-MM-DD
  next_visit_time?: string | null; // HH:MM
  visit_frequency?: VisitFrequency | string;
  visit_notes?: string | null;
}

export const GOOGLE_TASKS_URL = 'https://tasks.google.com/';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

export function getVisitRRule(frequency?: string | null): string | null {
  switch (frequency) {
    case 'monthly':
      return 'FREQ=MONTHLY';
    case 'quarterly':
      return 'FREQ=MONTHLY;INTERVAL=3';
    case 'half_yearly':
      return 'FREQ=MONTHLY;INTERVAL=6';
    case 'yearly':
      return 'FREQ=YEARLY';
    default:
      return null;
  }
}

function formatDateCompact(dateStr: string): string {
  return dateStr.replace(/-/g, '');
}

function addDaysToDateStr(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

function addMinutesToTimeStr(timeStr: string, minutesToAdd: number): { time: string; dayOffset: number } {
  const [hh, mm] = timeStr.split(':').map((x) => Number(x) || 0);
  const total = hh * 60 + mm + minutesToAdd;
  const dayOffset = Math.floor(total / 1440);
  const rem = ((total % 1440) + 1440) % 1440;
  return {
    time: `${pad2(Math.floor(rem / 60))}${pad2(rem % 60)}00`,
    dayOffset,
  };
}

export function buildVisitTitle(item: AmcVisitEventInput): string {
  return `AMC Visit: ${item.contract_title} — ${item.customer_name}`;
}

export function buildVisitDescription(item: AmcVisitEventInput): string {
  const lines = [
    `AMC Contract: ${item.contract_title}`,
    `Customer: ${item.customer_name}`,
  ];
  if (item.customer_phone) lines.push(`Phone: ${item.customer_phone}`);
  if (item.customer_email) lines.push(`Email: ${item.customer_email}`);
  if (item.visit_frequency && item.visit_frequency !== 'none') {
    lines.push(`Visit Frequency: ${item.visit_frequency.replace('_', ' ')}`);
  }
  if (item.visit_notes) lines.push(`Visit Notes: ${item.visit_notes}`);
  if (item.company_name) lines.push(`Scheduled via ${item.company_name}`);
  return lines.join('\n');
}

export function buildGoogleCalendarUrl(item: AmcVisitEventInput): string {
  const params = new URLSearchParams();
  params.set('action', 'TEMPLATE');
  params.set('text', buildVisitTitle(item));
  params.set('details', buildVisitDescription(item));

  const startCompact = formatDateCompact(item.next_visit_date);
  if (item.next_visit_time && /^\d{2}:\d{2}/.test(item.next_visit_time)) {
    const startTime = `${item.next_visit_time.slice(0, 2)}${item.next_visit_time.slice(3, 5)}00`;
    const end = addMinutesToTimeStr(item.next_visit_time, 60);
    const endCompact = formatDateCompact(addDaysToDateStr(item.next_visit_date, end.dayOffset));
    params.set('dates', `${startCompact}T${startTime}/${endCompact}T${end.time}`);
  } else {
    const nextDay = formatDateCompact(addDaysToDateStr(item.next_visit_date, 1));
    params.set('dates', `${startCompact}/${nextDay}`);
  }

  const rrule = getVisitRRule(item.visit_frequency);
  if (rrule) {
    params.set('recur', `RRULE:${rrule}`);
  }

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export function buildGoogleTaskText(item: AmcVisitEventInput): string {
  const timePart = item.next_visit_time ? ` at ${item.next_visit_time}` : '';
  const parts = [
    `${buildVisitTitle(item)}`,
    `Due: ${item.next_visit_date}${timePart}`,
  ];
  if (item.customer_phone) parts.push(`Phone: ${item.customer_phone}`);
  if (item.visit_notes) parts.push(`Notes: ${item.visit_notes}`);
  return parts.join(' | ');
}

export function buildAppleCalendarIcs(item: AmcVisitEventInput): string {
  const startCompact = formatDateCompact(item.next_visit_date);
  const uid = `amc-visit-${item.id}-${startCompact}@glytetech-erp`;
  const nowStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const rrule = getVisitRRule(item.visit_frequency);

  let dtStartLine: string;
  let dtEndLine: string;
  if (item.next_visit_time && /^\d{2}:\d{2}/.test(item.next_visit_time)) {
    const startTime = `${item.next_visit_time.slice(0, 2)}${item.next_visit_time.slice(3, 5)}00`;
    const end = addMinutesToTimeStr(item.next_visit_time, 60);
    const endCompact = formatDateCompact(addDaysToDateStr(item.next_visit_date, end.dayOffset));
    dtStartLine = `DTSTART:${startCompact}T${startTime}`;
    dtEndLine = `DTEND:${endCompact}T${end.time}`;
  } else {
    const nextDay = formatDateCompact(addDaysToDateStr(item.next_visit_date, 1));
    dtStartLine = `DTSTART;VALUE=DATE:${startCompact}`;
    dtEndLine = `DTEND;VALUE=DATE:${nextDay}`;
  }

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//GlyteTech ERP//AMC Visit Schedule//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${nowStamp}`,
    dtStartLine,
    dtEndLine,
    `SUMMARY:${escapeIcsText(buildVisitTitle(item))}`,
    `DESCRIPTION:${escapeIcsText(buildVisitDescription(item))}`,
    ...(rrule ? [`RRULE:${rrule}`] : []),
    'BEGIN:VALARM',
    'TRIGGER:-PT30M',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeIcsText(buildVisitTitle(item))}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return `${lines.join('\r\n')}\r\n`;
}

export function buildAppleReminderIcs(item: AmcVisitEventInput): string {
  const startCompact = formatDateCompact(item.next_visit_date);
  const uid = `amc-reminder-${item.id}-${startCompact}@glytetech-erp`;
  const nowStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const rrule = getVisitRRule(item.visit_frequency);

  let dueLine: string;
  if (item.next_visit_time && /^\d{2}:\d{2}/.test(item.next_visit_time)) {
    const startTime = `${item.next_visit_time.slice(0, 2)}${item.next_visit_time.slice(3, 5)}00`;
    dueLine = `DUE:${startCompact}T${startTime}`;
  } else {
    dueLine = `DUE;VALUE=DATE:${startCompact}`;
  }

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//GlyteTech ERP//AMC Visit Reminder//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VTODO',
    `UID:${uid}`,
    `DTSTAMP:${nowStamp}`,
    dueLine,
    `SUMMARY:${escapeIcsText(buildVisitTitle(item))}`,
    `DESCRIPTION:${escapeIcsText(buildVisitDescription(item))}`,
    'STATUS:NEEDS-ACTION',
    'PRIORITY:5',
    ...(rrule ? [`RRULE:${rrule}`] : []),
    'BEGIN:VALARM',
    'TRIGGER:-PT30M',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeIcsText(buildVisitTitle(item))}`,
    'END:VALARM',
    'END:VTODO',
    'END:VCALENDAR',
  ];

  return `${lines.join('\r\n')}\r\n`;
}

export function downloadIcsFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
