import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// #1235: iOS Safari drew date inputs ~28 px wider than `width: 100%` and centred the value,
// so the Invoice date box ran past the card on iPhones. These checks keep the fix in place.
const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');

const DATE_SELECTORS = [
  ".input[type='date']",
  ".input[type='month']",
  ".input[type='time']",
  ".input[type='datetime-local']",
];

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Declarations of the first rule whose selector list is exactly `selectors` (any indentation). */
function ruleFor(selectors: string[], source = css): string {
  const list = selectors.map(escape).join(',\\s*');
  const match = source.match(new RegExp(`(?:^|\\n)\\s*${list}\\s*\\{([^}]*)\\}`));
  return match?.[1] ?? '';
}

describe('date input styles (#1235)', () => {
  it('keeps every date-like .input inside its field', () => {
    const rule = ruleFor(DATE_SELECTORS);
    expect(rule).toMatch(/display:\s*block/);
    expect(rule).toMatch(/min-width:\s*0/);
    expect(rule).toMatch(/max-width:\s*100%/);
  });

  it('drops the native control box only on iOS, so desktop and Android keep the calendar button', () => {
    const iosBlock = css.match(/@supports \(-webkit-touch-callout: none\) \{([\s\S]*?)\n\}/)?.[1] ?? '';
    const rule = ruleFor(DATE_SELECTORS, iosBlock);
    expect(rule).toMatch(/-webkit-appearance:\s*none/);
    expect(rule).toMatch(/(^|[^-])appearance:\s*none/);

    // Outside that block, no rule for these inputs removes the native appearance.
    const outside = css.replace(iosBlock, '');
    expect(ruleFor(DATE_SELECTORS, outside)).not.toMatch(/appearance/);
  });

  it('puts the date on the left like the other fields', () => {
    const rule = ruleFor(['.input::-webkit-date-and-time-value']);
    expect(rule).toMatch(/text-align:\s*left/);
    expect(rule).toMatch(/margin:\s*0/);
  });

  it('keeps the 44 px phone height that stops an empty iOS date field from collapsing', () => {
    expect(css).toMatch(
      /@media \(max-width: 767px\) \{[\s\S]*?\.input,\s*\.select \{\s*min-height: 44px;\s*\}/,
    );
  });
});
