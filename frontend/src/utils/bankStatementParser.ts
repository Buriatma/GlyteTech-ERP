export interface ParsedBankRow {
  date: string;
  narration: string;
  debit: number;
  credit: number;
  matchedLabel: string | null;
}

export interface MatchableExpense {
  id: number;
  category: string;
  description?: string | null;
  amount: number | string;
  expense_date?: string | null;
}

export interface MatchableJournal {
  id: number;
  voucher_number: string;
  amount: number | string;
  entry_date?: string | null;
}

export interface MatchablePayment {
  id: number;
  voucher_type: string;
  amount: number;
  date: string;
  payment_number?: string | null;
  reference?: string | null;
  notes?: string | null;
}

function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function extractOfxTag(block: string, tag: string): string {
  const xmlRegex = new RegExp(`<${tag}>([^<\\r\\n]+)`, 'i');
  const match = block.match(xmlRegex);
  return match ? match[1].trim() : '';
}

function formatOfxDate(raw: string): string {
  const digits = raw.replace(/[^0-9]/g, '');
  if (digits.length >= 8) {
    return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
  }
  return raw;
}

export function parseOfxStatement(text: string): Omit<ParsedBankRow, 'matchedLabel'>[] {
  const blocks = text.split(/<STMTTRN>/i).slice(1);
  const rows: Omit<ParsedBankRow, 'matchedLabel'>[] = [];
  for (const rawBlock of blocks) {
    const endIdx = rawBlock.search(/<\/STMTTRN>/i);
    const block = endIdx >= 0 ? rawBlock.slice(0, endIdx) : rawBlock;
    const amtRaw = Number(extractOfxTag(block, 'TRNAMT').replace(/[^0-9.-]/g, '') || 0);
    if (!amtRaw) continue;
    const trnType = extractOfxTag(block, 'TRNTYPE').toUpperCase();
    const dt = formatOfxDate(extractOfxTag(block, 'DTPOSTED'));
    const name = extractOfxTag(block, 'NAME');
    const memo = extractOfxTag(block, 'MEMO');
    const narration = [name, memo].filter(Boolean).join(' · ') || trnType || 'OFX Transaction';
    const isDebit = amtRaw < 0 || (amtRaw > 0 && trnType === 'DEBIT');
    rows.push({
      date: dt,
      narration,
      debit: isDebit ? Math.abs(amtRaw) : 0,
      credit: !isDebit ? Math.abs(amtRaw) : 0,
    });
  }
  return rows;
}

export function parseCsvStatement(text: string): Omit<ParsedBankRow, 'matchedLabel'>[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];
  const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const dateIdx = headers.findIndex((h) => h.includes('date'));
  const descIdx = headers.findIndex((h) => h.includes('desc') || h.includes('narr') || h.includes('partic') || h.includes('remark'));
  const debIdx = headers.findIndex((h) => h.includes('debit') || h.includes('withdraw') || /\bdr\b/.test(h));
  const credIdx = headers.findIndex((h) => h.includes('credit') || h.includes('deposit') || /\bcr\b/.test(h));

  const rows: Omit<ParsedBankRow, 'matchedLabel'>[] = [];
  for (const line of lines.slice(1, 200)) {
    const cols = splitCsvLine(line);
    const debit = debIdx >= 0 ? Math.abs(Number((cols[debIdx] || '').replace(/[^0-9.-]/g, '')) || 0) : 0;
    const credit = credIdx >= 0 ? Math.abs(Number((cols[credIdx] || '').replace(/[^0-9.-]/g, '')) || 0) : 0;
    if (debit === 0 && credit === 0) continue;
    rows.push({
      date: dateIdx >= 0 ? cols[dateIdx] || '' : '',
      narration: descIdx >= 0 ? cols[descIdx] || '' : cols.join(' '),
      debit,
      credit,
    });
  }
  return rows;
}

export function matchBankTransactions(
  rawRows: Omit<ParsedBankRow, 'matchedLabel'>[],
  options: {
    payments: MatchablePayment[];
    expenses: MatchableExpense[];
    journals: MatchableJournal[];
  },
): ParsedBankRow[] {
  return rawRows.map((row) => {
    const amt = row.debit || row.credit;
    const narrationLower = row.narration.toLowerCase();

    const payMatch = options.payments.find((p) => {
      if (Math.abs(Number(p.amount) - amt) >= 0.01) return false;
      const isReceipt = p.voucher_type === 'receipt';
      if (row.credit > 0 && !isReceipt) return false;
      if (row.debit > 0 && isReceipt) return false;
      return true;
    });
    if (payMatch) {
      const ref = payMatch.payment_number || payMatch.reference || `#${payMatch.id}`;
      return {
        ...row,
        matchedLabel: `${payMatch.voucher_type === 'receipt' ? 'Invoice Receipt' : 'Supplier Payment'}: ${ref}`,
      };
    }

    const expMatch = options.expenses.find((ex) => {
      if (Math.abs(Number(ex.amount) - amt) >= 0.01) return false;
      if (ex.description && narrationLower.includes(ex.description.toLowerCase())) return true;
      return row.debit > 0;
    });
    if (expMatch) {
      return { ...row, matchedLabel: `Expense: ${expMatch.category}` };
    }

    const jrnMatch = options.journals.find((j) => Math.abs(Number(j.amount) - amt) < 0.01);
    if (jrnMatch) {
      return { ...row, matchedLabel: `Voucher: ${jrnMatch.voucher_number}` };
    }

    return { ...row, matchedLabel: null };
  });
}

export function parseAndMatchBankStatement(
  filename: string,
  text: string,
  options: {
    payments: MatchablePayment[];
    expenses: MatchableExpense[];
    journals: MatchableJournal[];
  },
): ParsedBankRow[] {
  const isOfx = /\.(ofx|qfx)$/i.test(filename) || text.includes('<OFX>') || text.includes('<STMTTRN>');
  const rawRows = isOfx ? parseOfxStatement(text) : parseCsvStatement(text);
  return matchBankTransactions(rawRows, options);
}
