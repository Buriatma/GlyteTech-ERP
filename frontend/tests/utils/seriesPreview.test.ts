import { describe, expect, test } from 'vitest';
import type { InvoiceSeries, InvoiceSeriesUpdate } from '../../src/types/api';
import { buildSeriesPreview, clampNextSequenceInput, gstr1SeriesFormatError, parseNextSequenceInput } from '../../src/utils/seriesPreview';

const format: Required<InvoiceSeriesUpdate> = {
  prefix: 'INV', suffix: '', include_year: true, year_format: 'YYYY',
  separator: '-', pad_digits: 3, next_sequence: 1,
};
const now = new Date('2026-04-15T12:00:00Z');

describe('buildSeriesPreview matches server formatting', () => {
  test.each<[Partial<InvoiceSeriesUpdate>, number, string | null, string]>([
    [{}, 1, null, 'INV-2026-001'],
    [{ year_format: 'MM-YYYY', separator: '//' }, 2, null, 'INV//04//2026//002'],
    [{ year_format: 'FY' }, 3, '2025-26', 'INV-2025-26-003'],
    [{ year_format: 'FY' }, 3, null, 'INV-FY-003'],
    [{ include_year: false }, 4, null, 'INV-004'],
    [{ include_year: false, separator: '' }, 4, null, 'INV004'],
    [{ include_year: false }, 1000, null, 'INV-1000'],
    [{ prefix: ' inv ', suffix: ' /a ' }, 1, null, 'INV-2026-001/A'],
  ])('%j, counter %i', (patch, counter, label, expected) => {
    expect(buildSeriesPreview({ ...format, ...patch }, counter, label, now)).toBe(expected);
  });

  test.each<[InvoiceSeriesUpdate['year_format'], string]>([
    ['YYYY', 'INV-2027-001'],
    ['MM-YYYY', 'INV-01-2027-001'],
  ])('uses the local date for %s, as a document dated today would', (year_format, expected) => {
    expect(buildSeriesPreview(
      { ...format, year_format }, 1, null, new Date(2027, 0, 1, 0, 30),
    )).toBe(expected);
  });
});

describe('year part follows the financial year', () => {
  test.each<[string, Date, number | null, string]>([
    ['YYYY', new Date(2027, 0, 5), 2026, 'INV-2026-001'],
    ['YYYY', new Date(2027, 1, 14), 2026, 'INV-2026-001'],
    ['YYYY', new Date(2027, 2, 31), 2026, 'INV-2026-001'],
    ['YYYY', new Date(2027, 3, 1), 2027, 'INV-2027-001'],
    ['YYYY', new Date(2027, 0, 5), null, 'INV-2027-001'],
    ['MM-YYYY', new Date(2027, 0, 5), 2026, 'INV-01-2027-001'],
    ['MM-YYYY', new Date(2027, 1, 14), 2026, 'INV-02-2027-001'],
    ['MM-YYYY', new Date(2027, 2, 31), 2026, 'INV-03-2027-001'],
    ['MM-YYYY', new Date(2027, 3, 1), 2027, 'INV-04-2027-001'],
  ])('%s on %s with FY start %s', (year_format, date, fyStartYear, expected) => {
    expect(buildSeriesPreview(
      { ...format, year_format: year_format as InvoiceSeriesUpdate['year_format'] },
      1, null, date, fyStartYear,
    )).toBe(expected);
  });

  test('the GSTR-1 check sees the FY year, so a long prefix is judged as issued', () => {
    const gst = '27ABCDE1234F1Z0';
    const original: InvoiceSeries = { ...format, id: 1, voucher_type: 'sales', created_at: null };
    expect(gstr1SeriesFormatError({ ...original, prefix: 'ABCDEF' }, original, gst, null, new Date(2027, 0, 5), 2026)).toBeNull();
  });
});

const saved: InvoiceSeries = { ...format, id: 1, voucher_type: 'sales', created_at: null };
const gstin = '27ABCDE1234F1Z0';
const errorFor = (patch: Partial<InvoiceSeriesUpdate>, original = saved, gst = gstin) =>
  gstr1SeriesFormatError({ ...original, ...patch }, original, gst, null, now);

describe('GSTR-1 format validation', () => {
  test('accepts 16 characters and rejects 17, reserving four counter digits', () => {
    expect(buildSeriesPreview({ ...format, prefix: 'ABCDEF' }, 9999, null, now)).toHaveLength(16);
    expect(errorFor({ prefix: 'ABCDEF' })).toBeNull();
    expect(buildSeriesPreview({ ...format, prefix: 'ABCDEFG' }, 1, null, now)).toHaveLength(16);
    expect(errorFor({ prefix: 'ABCDEFG' })).toContain('16 characters');
  });

  test('checks a counter larger than 9999', () => {
    expect(errorFor({ prefix: 'ABCDEF', next_sequence: 10000 })).toContain('16 characters');
  });

  test.each(['IN V', 'INV_', 'INV.', 'INV\nX', 'INVé'])('rejects disallowed prefix %j', prefix => {
    expect(errorFor({ prefix, include_year: false })).toContain('only contain');
  });

  test.each(['-', '/', ''])('rejects a non-alphanumeric first character with prefix %j', prefix => {
    expect(errorFor({ prefix, include_year: false })).toContain('start with');
  });

  test('validates suffixes and separators too', () => {
    expect(errorFor({ suffix: '_', include_year: false })).toContain('only contain');
    expect(errorFor({ separator: ' ', include_year: false })).toContain('only contain');
    expect(errorFor({ suffix: '/A', separator: '/', include_year: false })).toBeNull();
  });

  test.each(['sales', 'credit_note', 'delivery_challan'])('checks registered %s series', voucher_type => {
    expect(errorFor({ prefix: 'INVALID_' }, { ...saved, voucher_type })).not.toBeNull();
  });

  test.each(['purchase', 'debit_note', 'payment', 'quotation', 'proforma'])('exempts %s series', voucher_type => {
    expect(errorFor({ prefix: 'INVALID_' }, { ...saved, voucher_type })).toBeNull();
  });

  test.each(['', '   '])('exempts companies without a saved GSTIN (%j)', gst => {
    expect(errorFor({ prefix: 'INVALID_' }, saved, gst)).toBeNull();
  });

  test('permits a counter-only edit of an already invalid format', () => {
    const legacy = { ...saved, prefix: 'LEGACY_' };
    expect(errorFor({ next_sequence: 100000 }, legacy)).toBeNull();
    expect(errorFor({ prefix: ' legacy_ ', next_sequence: 42 }, legacy)).toBeNull();
  });

  test.each<Partial<InvoiceSeriesUpdate>>([
    { prefix: 'OTHER_' }, { suffix: '/A' }, { include_year: false },
    { year_format: 'FY' }, { separator: '/' }, { pad_digits: 4 },
  ])('checks every changed format field: %j', patch => {
    expect(errorFor(patch, { ...saved, prefix: 'LEGACY_' })).not.toBeNull();
  });
});

describe('parseNextSequenceInput', () => {
  test('accepts the API ceiling and refuses larger or non-finite values', () => {
    expect(parseNextSequenceInput('999999999')).toBe(999999999);
    for (const raw of ['1000000000', '9007199254740992', '9'.repeat(400)]) {
      expect(parseNextSequenceInput(raw)).toBeNull();
      expect(clampNextSequenceInput(raw)).toBe('999999999');
    }
  });

  test('clamping preserves clearing, normal editing and invalid-text feedback', () => {
    for (const raw of ['', ' ', '1', '300', '000125', '0', '-5', '2.5', '1e3', 'abc']) {
      expect(clampNextSequenceInput(raw)).toBe(raw);
    }
    expect(clampNextSequenceInput(' 1000000000 ')).toBe('999999999');
  });

  test('a blank box is empty, not 1, so a new number can be typed after backspacing (#922)', () => {
    expect(parseNextSequenceInput('')).toBeNull();
    expect(parseNextSequenceInput('  ')).toBeNull();
  });

  test('reads a whole number of 1 or more', () => {
    expect(parseNextSequenceInput('300')).toBe(300);
    expect(parseNextSequenceInput(' 125 ')).toBe(125);
    expect(parseNextSequenceInput('1')).toBe(1);
  });

  test('refuses zero, negatives, decimals and other text', () => {
    expect(parseNextSequenceInput('0')).toBeNull();
    expect(parseNextSequenceInput('-5')).toBeNull();
    expect(parseNextSequenceInput('2.5')).toBeNull();
    expect(parseNextSequenceInput('1e3')).toBeNull();
    expect(parseNextSequenceInput('abc')).toBeNull();
  });
});
