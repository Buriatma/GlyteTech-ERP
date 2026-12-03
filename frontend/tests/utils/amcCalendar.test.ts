import { describe, expect, it } from 'vitest';
import {
  buildAppleCalendarIcs,
  buildAppleReminderIcs,
  buildGoogleCalendarUrl,
  buildGoogleTaskText,
  getVisitRRule,
} from '../../src/utils/amcCalendar';

const sampleVisit = {
  id: 42,
  contract_title: 'Annual CCTV AMC',
  customer_name: 'Acme Retail',
  customer_phone: '9876543210',
  customer_email: 'ops@acme.in',
  company_name: 'GlyteTech',
  next_visit_date: '2026-12-20',
  next_visit_time: '10:30',
  visit_frequency: 'quarterly',
  visit_notes: 'Check DVR & cameras',
};

describe('amcCalendar utilities', () => {
  it('maps visit frequency to RRULE', () => {
    expect(getVisitRRule('monthly')).toBe('FREQ=MONTHLY');
    expect(getVisitRRule('quarterly')).toBe('FREQ=MONTHLY;INTERVAL=3');
    expect(getVisitRRule('half_yearly')).toBe('FREQ=MONTHLY;INTERVAL=6');
    expect(getVisitRRule('yearly')).toBe('FREQ=YEARLY');
    expect(getVisitRRule('one_time')).toBeNull();
  });

  it('builds a Google Calendar template URL with time and recurrence', () => {
    const url = buildGoogleCalendarUrl(sampleVisit);
    expect(url).toContain('https://calendar.google.com/calendar/render?');
    expect(url).toContain('action=TEMPLATE');
    expect(url).toContain('20261220T103000%2F20261220T113000');
    expect(url).toContain('RRULE%3AFREQ%3DMONTHLY%3BINTERVAL%3D3');
    expect(url).toContain('Acme+Retail');
  });

  it('builds a Google Tasks summary string', () => {
    const text = buildGoogleTaskText(sampleVisit);
    expect(text).toContain('AMC Visit: Annual CCTV AMC — Acme Retail');
    expect(text).toContain('Due: 2026-12-20 at 10:30');
    expect(text).toContain('Check DVR & cameras');
  });

  it('builds a valid VEVENT .ics for Apple Calendar', () => {
    const ics = buildAppleCalendarIcs(sampleVisit);
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('BEGIN:VEVENT');
    expect(ics).toContain('DTSTART:20261220T103000');
    expect(ics).toContain('DTEND:20261220T113000');
    expect(ics).toContain('RRULE:FREQ=MONTHLY;INTERVAL=3');
    expect(ics).toContain('BEGIN:VALARM');
  });

  it('builds a valid VTODO .ics for Apple Reminders', () => {
    const ics = buildAppleReminderIcs(sampleVisit);
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('BEGIN:VTODO');
    expect(ics).toContain('DUE:20261220T103000');
    expect(ics).toContain('STATUS:NEEDS-ACTION');
    expect(ics).toContain('BEGIN:VALARM');
  });
});
