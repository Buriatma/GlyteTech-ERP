import { describe, expect, it } from 'vitest';
import { parseAndMatchBankStatement } from '../../src/utils/bankStatementParser';

const samplePayments = [
  { id: 1, voucher_type: 'receipt', amount: 11800, date: '2026-12-01', payment_number: 'RCPT-001', reference: 'UTR123' },
  { id: 2, voucher_type: 'payment', amount: 4500, date: '2026-12-01', payment_number: 'PAY-004' },
];
const sampleExpenses = [
  { id: 10, category: 'Shop Rent', description: 'December rent', amount: 15000, expense_date: '2026-12-01' },
];
const sampleJournals = [
  { id: 20, voucher_number: 'CNTR-002', amount: 5000, entry_date: '2026-12-01' },
];

describe('bankStatementParser', () => {
  it('parses CSV and auto-matches invoice receipts, expenses, and vouchers', () => {
    const csv = [
      'Date,Description,Debit,Credit',
      '2026-12-01,"NEFT Acme Retail UTR123",,11800',
      '2026-12-01,"December rent transfer",15000,',
      '2026-12-01,"ATM cash deposit",5000,',
      '2026-12-01,"Unmatched bank fee",295,',
    ].join('\n');

    const rows = parseAndMatchBankStatement('statement.csv', csv, {
      payments: samplePayments,
      expenses: sampleExpenses,
      journals: sampleJournals,
    });

    expect(rows).toHaveLength(4);
    expect(rows[0].matchedLabel).toBe('Invoice Receipt: RCPT-001');
    expect(rows[1].matchedLabel).toBe('Expense: Shop Rent');
    expect(rows[2].matchedLabel).toBe('Voucher: CNTR-002');
    expect(rows[3].matchedLabel).toBeNull();
  });

  it('parses OFX/QFX statements and matches against recorded payments and expenses', () => {
    const ofx = `
      <OFX>
        <BANKMSGSRSV1>
          <STMTTRNRS>
            <STMTRS>
              <BANKTRANLIST>
                <STMTTRN>
                  <TRNTYPE>CREDIT
                  <DTPOSTED>20261201120000
                  <TRNAMT>11800.00
                  <NAME>ACME RETAIL
                  <MEMO>NEFT UTR123
                </STMTTRN>
                <STMTTRN>
                  <TRNTYPE>DEBIT
                  <DTPOSTED>20261201120000
                  <TRNAMT>-4500.00
                  <NAME>SUPPLIER PAY
                </STMTTRN>
              </BANKTRANLIST>
            </STMTRS>
          </STMTTRNRS>
        </BANKMSGSRSV1>
      </OFX>
    `;

    const rows = parseAndMatchBankStatement('bank.ofx', ofx, {
      payments: samplePayments,
      expenses: sampleExpenses,
      journals: sampleJournals,
    });

    expect(rows).toHaveLength(2);
    expect(rows[0].credit).toBe(11800);
    expect(rows[0].matchedLabel).toBe('Invoice Receipt: RCPT-001');
    expect(rows[1].debit).toBe(4500);
    expect(rows[1].matchedLabel).toBe('Supplier Payment: PAY-004');
  });
});
