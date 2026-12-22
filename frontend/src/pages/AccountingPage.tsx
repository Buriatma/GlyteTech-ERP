import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  BookOpen,
  BookUser,
  Calculator,
  ClipboardList,
  Download,
  FileCheck2,
  FileMinus2,
  Landmark,
  ArrowLeftRight,
  Pencil,
  Percent,
  Plus,
  Printer,
  Trash2,
  TrendingUp,
  Upload,
} from 'lucide-react';
import api, { getApiErrorMessage } from '../api/client';
import StatusToasts from '../components/StatusToasts';
import LedgersPage from './LedgersPage';
import type { CompanyAccount, DashboardMetrics } from '../types/api';
import formatCurrency from '../utils/formatting';
import { parseAndMatchBankStatement, type MatchablePayment } from '../utils/bankStatementParser';

interface Expense {
  id: number;
  category: string;
  description: string;
  amount: number;
  expense_date: string;
  payment_mode: string;
  reference_no: string | null;
}

interface JournalEntry {
  id: number;
  voucher_number: string;
  entry_type: 'journal' | 'contra';
  entry_date: string;
  debit_account: string;
  credit_account: string;
  amount: number;
  narration: string | null;
}

interface BankCsvRow {
  date: string;
  narration: string;
  debit: number;
  credit: number;
  matchedLabel: string | null;
}

const EXPENSE_CATEGORIES = [
  'Shop Rent',
  'Electricity & Utilities',
  'Staff Salaries',
  'Technician Payouts',
  'Courier & Shipping',
  'Internet & Phone',
  'Tools & Equipment',
  'Other',
];

const JOURNAL_PRESETS = [
  { label: 'Cash → Bank Deposit (Contra)', entry_type: 'contra' as const, debit: 'Bank Account', credit: 'Cash in Hand' },
  { label: 'Bank → Cash Withdrawal (Contra)', entry_type: 'contra' as const, debit: 'Cash in Hand', credit: 'Bank Account' },
  { label: 'Owner Capital Introduced', entry_type: 'journal' as const, debit: 'Bank Account', credit: 'Owner Capital' },
  { label: 'Bank Charges', entry_type: 'journal' as const, debit: 'Bank Charges', credit: 'Bank Account' },
  { label: 'Depreciation', entry_type: 'journal' as const, debit: 'Depreciation Expense', credit: 'Fixed Assets' },
];

interface AccountingBooks {
  currency_code: string;
  pnl: {
    sales_taxable: number;
    sales_gst: number;
    sales_gross: number;
    purchase_taxable: number;
    purchase_gst: number;
    purchase_gross: number;
    gross_profit: number;
    total_expenses: number;
    expenses_by_category: Array<{ category: string; amount: number }>;
    net_profit: number;
  };
  trial_balance: Array<{
    group: string;
    head: string;
    opening_debit?: number;
    opening_credit?: number;
    period_debit?: number;
    period_credit?: number;
    debit: number;
    credit: number;
    closing_debit?: number;
    closing_credit?: number;
    drill_to: string | null;
  }>;
  trial_totals: {
    opening_debit?: number;
    opening_credit?: number;
    period_debit?: number;
    period_credit?: number;
    debit: number;
    credit: number;
    balanced: boolean;
  };
  balance_sheet: {
    liabilities: Array<{ head: string; amount: number; drill_to: string | null }>;
    assets: Array<{ head: string; amount: number; drill_to: string | null }>;
    total_liabilities: number;
    total_assets: number;
  };
  cash_bank_accounts: Array<{
    id: number;
    name: string;
    account_type: string;
    upi_vpa: string | null;
    opening_balance: number;
    total_in: number;
    total_out: number;
    closing_balance: number;
  }>;
  total_cash_bank: number;
  total_debtors: number;
  total_creditors: number;
  closing_stock: number;
}

interface PaymentRegisterRow extends MatchablePayment {
  voucher_type: string;
  payment_number?: string | null;
  date: string;
  ledger_id?: number | null;
  ledger_name?: string | null;
  account_id?: number | null;
  mode?: string | null;
  reference?: string | null;
  notes?: string | null;
  account_display_name?: string | null;
  status?: string;
}

interface PartyLedgerOption {
  id: number;
  name: string;
}

let _accountingCache: {
  ts: number;
  metrics: DashboardMetrics;
  accounts: CompanyAccount[];
  expenses: Expense[];
  journals: JournalEntry[];
  books: AccountingBooks | null;
} | null = null;

const ACCOUNTING_MODULES = [
  { to: '/day-book', icon: BookOpen, title: '📖 Day Book', desc: 'Daily journal of all sales, purchases, receipts & payments' },
  { to: '/tax-ledger', icon: Percent, title: '🧾 Tax Ledger (Sales & Purchase)', desc: 'Output GST vs Input Tax Credit (ITC) reconciliation' },
  { to: '/gstr1', icon: FileCheck2, title: '📊 GSTR-1 Filing', desc: 'Outward supplies B2B/B2C summary and JSON export' },
  { to: '/gstr2b', icon: FileCheck2, title: '🧾 GSTR-2B / ITC', desc: 'Purchase tax credit matching & ITC export' },
  { to: '/gstr3b', icon: ClipboardList, title: '📋 GSTR-3B Worksheet', desc: 'Monthly GST liability & ITC offset summary' },
  { to: '/cash-bank', icon: Landmark, title: '🏦 Cash & Bank', desc: 'Manage bank accounts, cash-in-hand & UPI IDs' },
  { to: '/ledgers', icon: BookUser, title: '👥 Party Ledgers', desc: 'Customer & supplier statements, receivables & payables' },
  { to: '/credit-notes', icon: FileMinus2, title: '↩️ Credit & Debit Notes', desc: 'Sales returns, price adjustments & supplier notes' },
  { to: '/tds', icon: Calculator, title: '🏛️ TDS Register', desc: 'Tax deducted at source on bills & allocations' },
  { to: '/settings/company#invoice-series-settings', icon: ClipboardList, title: '🔢 Document Prefixes', desc: 'Customize prefixes & numbering for invoices, bills, quotes & receipts' },
];

function downloadCsv(filename: string, rows: string[][]) {
  const csv = rows
    .map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(','))
    .join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

type AccountingTab = 'overview' | 'payments' | 'journal' | 'trial_balance' | 'balance_sheet' | 'party_ledgers' | 'cash_bank' | 'expenses';

const TAB_ROUTES: Record<AccountingTab, string> = {
  overview: '/accounting',
  payments: '/accounting/payments',
  journal: '/accounting/journal',
  trial_balance: '/accounting/trial-balance',
  balance_sheet: '/accounting/balance-sheet',
  party_ledgers: '/accounting/party-ledgers',
  cash_bank: '/accounting/cash-bank',
  expenses: '/accounting/expenses',
};

function tabFromPath(pathname: string): AccountingTab {
  if (pathname.startsWith('/accounting/payments')) return 'payments';
  if (pathname.startsWith('/accounting/journal')) return 'journal';
  if (pathname.startsWith('/accounting/trial-balance')) return 'trial_balance';
  if (pathname.startsWith('/accounting/balance-sheet')) return 'balance_sheet';
  if (pathname.startsWith('/accounting/party-ledgers')) return 'party_ledgers';
  if (pathname.startsWith('/accounting/cash-bank')) return 'cash_bank';
  if (pathname.startsWith('/accounting/expenses')) return 'expenses';
  return 'overview';
}

export default function AccountingPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const cached = _accountingCache;
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(cached?.metrics ?? null);
  const [accounts, setAccounts] = useState<CompanyAccount[]>(cached?.accounts ?? []);
  const [expenses, setExpenses] = useState<Expense[]>(cached?.expenses ?? []);
  const [journals, setJournals] = useState<JournalEntry[]>(cached?.journals ?? []);
  const [books, setBooks] = useState<AccountingBooks | null>(cached?.books ?? null);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [showOpeningClosingTb, setShowOpeningClosingTb] = useState(true);
  const [balanceSheetView, setBalanceSheetView] = useState<'table' | 't_form'>('table');
  const [exportingPdf, setExportingPdf] = useState<string | null>(null);
  const [payments, setPayments] = useState<PaymentRegisterRow[]>([]);
  const [paymentFilter, setPaymentFilter] = useState<'all' | 'receipt' | 'payment'>('all');
  const [paymentSearch, setPaymentSearch] = useState('');
  const [bankRows, setBankRows] = useState<BankCsvRow[]>([]);
  const [selectedStmtAccountId, setSelectedStmtAccountId] = useState<string>('');
  const [stmtLoading, setStmtLoading] = useState(false);
  const [stmtData, setStmtData] = useState<{
    display_name: string;
    opening_balance: number;
    total_inflow: number;
    total_outflow: number;
    closing_balance: number;
    entries: Array<{ date: string; voucher_type: string; reference: string; description: string; credit: number; debit: number; balance: number }>;
  } | null>(null);

  async function loadAccountStatement(accId: string) {
    setSelectedStmtAccountId(accId);
    if (!accId) {
      setStmtData(null);
      return;
    }
    try {
      setStmtLoading(true);
      const res = await api.get(`/company-accounts/${accId}/statement`);
      setStmtData(res.data);
    } catch {
      setStmtData(null);
    } finally {
      setStmtLoading(false);
    }
  }
  const [activeTab, setActiveTab] = useState<AccountingTab>(() => tabFromPath(location.pathname));

  useEffect(() => {
    setActiveTab(tabFromPath(location.pathname));
    const params = new URLSearchParams(location.search);
    const entryType = params.get('entry_type');
    if (entryType === 'contra' || entryType === 'journal') {
      setJrnForm((p) => ({ ...p, entry_type: entryType }));
      setJournalModalOpen(true);
    }
    const action = params.get('action');
    if (action === 'payment' || action === 'receipt') {
      void openPaymentModal(undefined, {
        voucher_type: action,
        amount: 0,
        date: new Date().toISOString().slice(0, 10),
        mode: 'UPI',
        notes: '',
      });
    }
  }, [location.pathname, location.search]);
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [savingExpense, setSavingExpense] = useState(false);
  const [expForm, setExpForm] = useState({
    category: 'Shop Rent',
    description: '',
    amount: '',
    expense_date: new Date().toISOString().slice(0, 10),
    payment_mode: 'UPI',
    reference_no: '',
  });

  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [savingTransfer, setSavingTransfer] = useState(false);
  const [transferForm, setTransferForm] = useState({
    from_account_id: '',
    to_account_id: '',
    amount: '',
    entry_date: new Date().toISOString().slice(0, 10),
    narration: '',
  });
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [editingPayment, setEditingPayment] = useState<PaymentRegisterRow | null>(null);
  const [savingPayment, setSavingPayment] = useState(false);
  const [partyLedgers, setPartyLedgers] = useState<PartyLedgerOption[]>([]);
  const [allocInvoices, setAllocInvoices] = useState<Array<{ id: number; invoice_number: string; invoice_date: string; total_amount: number; remaining_amount: number }>>([]);
  const [allocAmounts, setAllocAmounts] = useState<Record<number, string>>({});
  const [pendingBankRowIdx, setPendingBankRowIdx] = useState<number | null>(null);
  const [fyModalOpen, setFyModalOpen] = useState(false);
  const [fyList, setFyList] = useState<Array<{ id: number; label: string; start_date: string; end_date: string; is_active: boolean }>>([]);
  const [selectedFyId, setSelectedFyId] = useState('');
  const [closingFy, setClosingFy] = useState(false);
  const [fyResult, setFyResult] = useState<{
    closed_fy: { label: string };
    next_fy: { label: string; start_date: string; end_date: string };
    net_profit: number;
    closing_voucher_number: string | null;
    carried_forward: { total_cash_bank: number; closing_stock: number; total_debtors: number; total_creditors: number };
  } | null>(null);

  const openFyCloseWizard = async () => {
    setFyResult(null);
    try {
      const res = await api.get<Array<{ id: number; label: string; start_date: string; end_date: string; is_active: boolean }>>('/financial-years/');
      const list = Array.isArray(res.data) ? res.data : [];
      setFyList(list);
      const active = list.find((f) => f.is_active) ?? list[0];
      setSelectedFyId(active ? String(active.id) : '');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load financial years'));
    }
    setFyModalOpen(true);
  };

  const handleCloseAndCarryForward = async () => {
    if (!selectedFyId) return;
    try {
      setClosingFy(true);
      setError('');
      const res = await api.post(`/financial-years/${selectedFyId}/close-and-carry-forward`);
      setFyResult(res.data);
      setSuccess(`Closed FY ${res.data.closed_fy.label} and activated FY ${res.data.next_fy.label}.`);
      await loadData(true);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to close financial year'));
    } finally {
      setClosingFy(false);
    }
  };
  const [payForm, setPayForm] = useState({
    voucher_type: 'receipt' as 'receipt' | 'payment',
    ledger_id: '',
    account_id: '',
    amount: '',
    date: new Date().toISOString().slice(0, 10),
    mode: 'UPI',
    reference: '',
    notes: '',
  });

  const loadPartyOpenInvoices = async (ledgerId: string, voucherType: 'receipt' | 'payment', existingPaymentId?: number) => {
    if (!ledgerId) {
      setAllocInvoices([]);
      setAllocAmounts({});
      return;
    }
    try {
      const targetVoucher = voucherType === 'receipt' ? 'sales' : 'purchase';
      const [invRes, payDetailRes] = await Promise.all([
        api.get<{ items?: Array<{ id: number; invoice_number: string; invoice_date: string; voucher_type: string; status: string; total_amount: number; remaining_amount?: number }> } | Array<{ id: number; invoice_number: string; invoice_date: string; voucher_type: string; status: string; total_amount: number; remaining_amount?: number }>>('/invoices/', {
          params: { ledger_id: Number(ledgerId), limit: 100 },
        }),
        existingPaymentId
          ? api.get<{ invoice_allocations?: Array<{ invoice_id: number; allocated_amount: number }> }>(`/payments/${existingPaymentId}`).catch(() => ({ data: { invoice_allocations: [] } }))
          : Promise.resolve({ data: { invoice_allocations: [] as Array<{ invoice_id: number; allocated_amount: number }> } }),
      ]);
      const rawInv = Array.isArray(invRes.data) ? invRes.data : (invRes.data?.items ?? []);
      const existingMap: Record<number, number> = {};
      for (const a of (payDetailRes.data?.invoice_allocations ?? [])) {
        existingMap[a.invoice_id] = Number(a.allocated_amount || 0);
      }
      const eligible = rawInv
        .filter((inv) => inv.status === 'active' && (inv.voucher_type || 'sales') === targetVoucher)
        .map((inv) => ({
          id: inv.id,
          invoice_number: inv.invoice_number,
          invoice_date: String(inv.invoice_date || '').slice(0, 10),
          total_amount: Number(inv.total_amount || 0),
          remaining_amount: Number(inv.remaining_amount ?? inv.total_amount ?? 0) + (existingMap[inv.id] ?? 0),
        }))
        .filter((inv) => inv.remaining_amount > 0.005 || (existingMap[inv.id] ?? 0) > 0);
      setAllocInvoices(eligible);
      const nextMap: Record<number, string> = {};
      for (const inv of eligible) {
        if (existingMap[inv.id]) nextMap[inv.id] = String(existingMap[inv.id]);
      }
      setAllocAmounts(nextMap);
    } catch {
      setAllocInvoices([]);
    }
  };

  const openPaymentModal = async (
    existing?: PaymentRegisterRow,
    prefill?: { voucher_type: 'receipt' | 'payment'; amount: number; date: string; mode: string; notes: string; bankRowIdx?: number }
  ) => {
    if (partyLedgers.length === 0) {
      try {
        const res = await api.get<{ items?: PartyLedgerOption[] } | PartyLedgerOption[]>('/ledgers/', { params: { limit: 250 } });
        const list = Array.isArray(res.data) ? res.data : (res.data?.items ?? []);
        setPartyLedgers(list);
      } catch {
        // ignore; user can still edit existing payment without changing ledger
      }
    }
    if (existing) {
      setPendingBankRowIdx(null);
      setEditingPayment(existing);
      const vType = existing.voucher_type === 'payment' ? 'payment' : 'receipt';
      setPayForm({
        voucher_type: vType,
        ledger_id: existing.ledger_id ? String(existing.ledger_id) : '',
        account_id: existing.account_id ? String(existing.account_id) : '',
        amount: String(existing.amount ?? ''),
        date: existing.date ? String(existing.date).slice(0, 10) : new Date().toISOString().slice(0, 10),
        mode: existing.mode || 'UPI',
        reference: existing.reference || '',
        notes: existing.notes || '',
      });
      void loadPartyOpenInvoices(existing.ledger_id ? String(existing.ledger_id) : '', vType, existing.id);
    } else {
      setEditingPayment(null);
      setPendingBankRowIdx(prefill?.bankRowIdx ?? null);
      setAllocInvoices([]);
      setAllocAmounts({});
      setPayForm({
        voucher_type: prefill?.voucher_type ?? 'receipt',
        ledger_id: '',
        account_id: accounts[0] ? String(accounts[0].id) : '',
        amount: prefill ? String(prefill.amount) : '',
        date: prefill?.date ? prefill.date.slice(0, 10) : new Date().toISOString().slice(0, 10),
        mode: prefill?.mode ?? 'UPI',
        reference: '',
        notes: prefill?.notes ?? '',
      });
    }
    setPaymentModalOpen(true);
  };

  const handleSavePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(payForm.amount);
    if (!(amt > 0)) {
      setError('Enter a valid positive amount.');
      return;
    }
    if (!editingPayment && !payForm.ledger_id) {
      setError('Select a party ledger.');
      return;
    }
    const invoice_allocations = Object.entries(allocAmounts)
      .map(([invId, val]) => ({ invoice_id: Number(invId), allocated_amount: Number(val || 0) }))
      .filter((a) => a.allocated_amount > 0);
    const totalAllocated = invoice_allocations.reduce((s, a) => s + a.allocated_amount, 0);
    if (totalAllocated > amt + 0.01) {
      setError('Total allocated across bills cannot exceed voucher amount.');
      return;
    }
    try {
      setSavingPayment(true);
      setError('');
      if (editingPayment) {
        await api.put(`/payments/${editingPayment.id}`, {
          voucher_type: payForm.voucher_type,
          amount: amt,
          account_id: payForm.account_id ? Number(payForm.account_id) : null,
          date: `${payForm.date}T00:00:00`,
          mode: payForm.mode,
          reference: payForm.reference.trim() || null,
          notes: payForm.notes.trim() || null,
          ...(allocInvoices.length > 0 ? { invoice_allocations } : {}),
        });
        setSuccess('Payment voucher updated.');
      } else {
        await api.post('/payments/', {
          ledger_id: Number(payForm.ledger_id),
          voucher_type: payForm.voucher_type,
          amount: amt,
          account_id: payForm.account_id ? Number(payForm.account_id) : null,
          date: `${payForm.date}T00:00:00`,
          mode: payForm.mode,
          reference: payForm.reference.trim() || null,
          notes: payForm.notes.trim() || null,
          invoice_allocations,
        });
        setSuccess('Payment voucher recorded.');
      }
      if (pendingBankRowIdx !== null) {
        setBankRows((prev) =>
          prev.map((r, i) => (i === pendingBankRowIdx ? { ...r, matchedLabel: 'Matched: Recorded Voucher' } : r))
        );
        setPendingBankRowIdx(null);
      }
      setPaymentModalOpen(false);
      await loadData(true);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to save payment voucher'));
    } finally {
      setSavingPayment(false);
    }
  };

  const handleDeletePayment = async (p: PaymentRegisterRow) => {
    if (!window.confirm(`Delete voucher ${p.payment_number || `PAY-${p.id}`}?`)) return;
    try {
      setError('');
      await api.delete(`/payments/${p.id}`);
      setSuccess('Payment voucher deleted.');
      await loadData(true);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to delete payment voucher'));
    }
  };

  const openTransferModal = () => {
    const first = accounts[0]?.id ? String(accounts[0].id) : '';
    const second = accounts[1]?.id ? String(accounts[1].id) : '';
    setTransferForm({
      from_account_id: first,
      to_account_id: second,
      amount: '',
      entry_date: new Date().toISOString().slice(0, 10),
      narration: '',
    });
    setTransferModalOpen(true);
  };

  const handleBankTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    const fromAcc = accounts.find((a) => String(a.id) === transferForm.from_account_id);
    const toAcc = accounts.find((a) => String(a.id) === transferForm.to_account_id);
    const amt = Number(transferForm.amount);
    if (!fromAcc || !toAcc) {
      setError('Select both source and destination accounts.');
      return;
    }
    if (fromAcc.id === toAcc.id) {
      setError('Source and destination accounts must be different.');
      return;
    }
    if (!(amt > 0)) {
      setError('Transfer amount must be positive.');
      return;
    }
    try {
      setSavingTransfer(true);
      setError('');
      await api.post('/journal-entries/', {
        entry_type: 'contra',
        entry_date: transferForm.entry_date,
        debit_account: toAcc.display_name,
        credit_account: fromAcc.display_name,
        amount: amt,
        narration: transferForm.narration.trim() || `Bank transfer: ${fromAcc.display_name} -> ${toAcc.display_name}`,
      });
      setTransferModalOpen(false);
      setSuccess(`Transferred ${formatCurrency(amt, currency)} from ${fromAcc.display_name} to ${toAcc.display_name}.`);
      await loadData(true);
      if (selectedStmtAccountId) {
        void loadAccountStatement(selectedStmtAccountId);
      }
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to record bank transfer'));
    } finally {
      setSavingTransfer(false);
    }
  };
  const [savingAccount, setSavingAccount] = useState(false);
  const [accForm, setAccForm] = useState({
    account_type: 'bank' as 'bank' | 'cash',
    display_name: '',
    bank_name: '',
    account_number: '',
    ifsc_code: '',
    upi_vpa: '',
    opening_balance: '0',
  });

  const [journalModalOpen, setJournalModalOpen] = useState(false);
  const [savingJournal, setSavingJournal] = useState(false);
  const [jrnForm, setJrnForm] = useState({
    entry_type: 'contra' as 'journal' | 'contra',
    entry_date: new Date().toISOString().slice(0, 10),
    debit_account: 'Bank Account',
    credit_account: 'Cash in Hand',
    amount: '',
    narration: '',
  });

  const loadData = async (force = false) => {
    try {
      if (!force && (!_accountingCache || Date.now() - _accountingCache.ts >= 120_000)) setLoading(true);
      const [mRes, aRes, eRes, jRes, pRes, bRes] = await Promise.all([
        api.get<DashboardMetrics>('/dashboard/metrics'),
        api.get<CompanyAccount[]>('/company-accounts/'),
        api.get<Expense[]>('/expenses/'),
        api.get<JournalEntry[]>('/journal-entries/'),
        api.get<PaymentRegisterRow[]>('/payments/').catch(() => ({ data: [] as PaymentRegisterRow[] })),
        api
          .get<AccountingBooks>('/ledgers/accounting-books', {
            params: {
              from_date: fromDate || undefined,
              to_date: toDate || undefined,
            },
          })
          .catch(() => ({ data: null as AccountingBooks | null })),
      ]);
      const accs = Array.isArray(aRes.data) ? aRes.data : [];
      const exps = Array.isArray(eRes.data) ? eRes.data : [];
      const jrn = Array.isArray(jRes.data) ? jRes.data : [];
      setPayments(Array.isArray(pRes.data) ? pRes.data : []);
      setMetrics(mRes.data);
      setAccounts(accs);
      setExpenses(exps);
      setJournals(jrn);
      setBooks(bRes.data);
      _accountingCache = { ts: Date.now(), metrics: mRes.data, accounts: accs, expenses: exps, journals: jrn, books: bRes.data };
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load accounting summary'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [fromDate, toDate]);

  const exportBooksPdf = async (report: 'all' | 'trial_balance' | 'pnl' | 'balance_sheet') => {
    try {
      setExportingPdf(report);
      const res = await api.get('/ledgers/accounting-books/pdf', {
        params: {
          report,
          from_date: fromDate || undefined,
          to_date: toDate || undefined,
        },
        responseType: 'blob',
      });
      const blob = new Blob([res.data], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `accounting-${report}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to export PDF report'));
    } finally {
      setExportingPdf(null);
    }
  };

  const handleCreateExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!expForm.description.trim() || !(Number(expForm.amount) > 0)) {
      setError('Description and a positive amount are required.');
      return;
    }
    setSavingExpense(true);
    setError('');
    try {
      await api.post('/expenses/', {
        category: expForm.category,
        description: expForm.description.trim(),
        amount: Number(expForm.amount),
        expense_date: expForm.expense_date,
        payment_mode: expForm.payment_mode,
        reference_no: expForm.reference_no.trim() || null,
      });
      setExpenseModalOpen(false);
      setExpForm({
        category: 'Shop Rent',
        description: '',
        amount: '',
        expense_date: new Date().toISOString().slice(0, 10),
        payment_mode: 'UPI',
        reference_no: '',
      });
      setSuccess('Expense logged.');
      await loadData(true);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to log expense'));
    } finally {
      setSavingExpense(false);
    }
  };

  const handleDeleteExpense = async (id: number) => {
    try {
      await api.delete(`/expenses/${id}`);
      setSuccess('Expense deleted.');
      await loadData(true);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to delete expense'));
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accForm.display_name.trim()) {
      setError('Account display name is required.');
      return;
    }
    setSavingAccount(true);
    setError('');
    try {
      await api.post('/company-accounts/', {
        account_type: accForm.account_type,
        display_name: accForm.display_name.trim(),
        bank_name: accForm.bank_name.trim() || null,
        account_number: accForm.account_number.trim() || null,
        ifsc_code: accForm.ifsc_code.trim().toUpperCase() || null,
        upi_vpa: accForm.upi_vpa.trim() || null,
        opening_balance: Number(accForm.opening_balance) || 0,
        display_on_invoice: accForm.account_type === 'bank',
      });
      setAccountModalOpen(false);
      setAccForm({
        account_type: 'bank',
        display_name: '',
        bank_name: '',
        account_number: '',
        ifsc_code: '',
        upi_vpa: '',
        opening_balance: '0',
      });
      setSuccess('Cash / Bank account added.');
      await loadData(true);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to create account'));
    } finally {
      setSavingAccount(false);
    }
  };

  const handleCreateJournal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!jrnForm.debit_account.trim() || !jrnForm.credit_account.trim() || !(Number(jrnForm.amount) > 0)) {
      setError('Debit account, credit account, and a positive amount are required.');
      return;
    }
    setSavingJournal(true);
    setError('');
    try {
      await api.post('/journal-entries/', {
        entry_type: jrnForm.entry_type,
        entry_date: jrnForm.entry_date,
        debit_account: jrnForm.debit_account.trim(),
        credit_account: jrnForm.credit_account.trim(),
        amount: Number(jrnForm.amount),
        narration: jrnForm.narration.trim() || null,
      });
      setJournalModalOpen(false);
      setJrnForm((p) => ({ ...p, amount: '', narration: '' }));
      setSuccess('Journal / Contra voucher saved.');
      await loadData(true);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to save voucher'));
    } finally {
      setSavingJournal(false);
    }
  };

  const handleDeleteJournal = async (id: number) => {
    try {
      await api.delete(`/journal-entries/${id}`);
      setSuccess('Voucher deleted.');
      await loadData(true);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to delete voucher'));
    }
  };

  const handleBankCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseAndMatchBankStatement(file.name, text, { payments, expenses, journals });
      if (parsed.length === 0) {
        setError('No transactions found in statement file (CSV or OFX/QFX).');
        return;
      }
      setBankRows(parsed);
      const matchedCount = parsed.filter((r) => Boolean(r.matchedLabel)).length;
      setSuccess(`Parsed ${parsed.length} bank transactions (${matchedCount} auto-matched).`);
    } catch {
      setError('Could not parse bank statement file.');
    } finally {
      e.target.value = '';
    }
  };

  const logBankDebitAsExpense = async (row: BankCsvRow) => {
    try {
      await api.post('/expenses/', {
        category: 'Other',
        description: row.narration || 'Bank statement debit',
        amount: row.debit,
        expense_date: /^\d{4}-\d{2}-\d{2}$/.test(row.date) ? row.date : new Date().toISOString().slice(0, 10),
        payment_mode: 'Bank Transfer',
      });
      setSuccess('Logged bank debit as expense.');
      await loadData(true);
      setBankRows((prev) =>
        prev.map((r) => (r === row ? { ...r, matchedLabel: 'Expense: Logged' } : r)),
      );
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to log expense'));
    }
  };

  const currency = books?.currency_code || metrics?.currency_code || 'INR';
  const totalSales = books?.pnl.sales_taxable ?? metrics?.sales.total_sales ?? 0;
  const totalPurchases = books?.pnl.purchase_taxable ?? metrics?.sales.total_purchases ?? 0;
  const grossProfit = books?.pnl.gross_profit ?? (totalSales - totalPurchases);
  const totalExpenses = books?.pnl.total_expenses ?? expenses.reduce((sum, ex) => sum + Number(ex.amount || 0), 0);
  const netProfit = books?.pnl.net_profit ?? (grossProfit - totalExpenses);
  const receivables = books?.total_debtors ?? metrics?.receivables.outstanding_amount ?? 0;
  const stockAsset = books?.closing_stock ?? metrics?.inventory.stock_value ?? 0;
  const openingCash = accounts.reduce((sum, a) => sum + Number(a.opening_balance || 0), 0);
  const netCash = books?.total_cash_bank ?? (openingCash + (metrics?.payments.received_total ?? 0) - (metrics?.payments.paid_total ?? 0) - totalExpenses);
  const totalAssets = books?.balance_sheet.total_assets ?? (receivables + stockAsset + Math.max(0, netCash));

  const trialRows = books?.trial_balance ?? [
    { group: 'Sales Accounts', head: 'Sales Revenue', debit: 0, credit: totalSales, drill_to: '/day-book' },
    { group: 'Purchase Accounts', head: 'Purchases / COGS', debit: totalPurchases, credit: 0, drill_to: '/day-book' },
    { group: 'Indirect Expenses', head: 'Operating Expenses & Overheads', debit: totalExpenses, credit: 0, drill_to: '/accounting/expenses' },
    { group: 'Sundry Debtors', head: 'Accounts Receivable (Debtors)', debit: receivables, credit: 0, drill_to: '/ledgers' },
    { group: 'Current Assets', head: 'Closing Inventory Asset', debit: stockAsset, credit: 0, drill_to: '/catalogue' },
    { group: 'Cash & Bank', head: 'Cash & Bank Balances', debit: Math.max(0, netCash), credit: netCash < 0 ? Math.abs(netCash) : 0, drill_to: '/cash-bank' },
  ];

  const exportPnL = () => {
    downloadCsv('profit-and-loss.csv', [
      ['Account', `Amount (${currency})`],
      ['Total Sales Revenue', totalSales.toFixed(2)],
      ['Less: Cost of Purchases', (-totalPurchases).toFixed(2)],
      ['Gross Profit', grossProfit.toFixed(2)],
      ['Less: Operating Expenses & Overheads', (-totalExpenses).toFixed(2)],
      ['Net Profit / (Loss)', netProfit.toFixed(2)],
    ]);
  };

  const exportTrialBalance = () => {
    if (showOpeningClosingTb) {
      downloadCsv('trial-balance.csv', [
        [
          'Group',
          'Account Head',
          `Opening Dr (${currency})`,
          `Opening Cr (${currency})`,
          `Period Dr (${currency})`,
          `Period Cr (${currency})`,
          `Closing Dr (${currency})`,
          `Closing Cr (${currency})`,
        ],
        ...trialRows.map((r) => [
          r.group,
          r.head,
          (r.opening_debit ?? 0).toFixed(2),
          (r.opening_credit ?? 0).toFixed(2),
          (r.period_debit ?? r.debit).toFixed(2),
          (r.period_credit ?? r.credit).toFixed(2),
          (r.closing_debit ?? r.debit).toFixed(2),
          (r.closing_credit ?? r.credit).toFixed(2),
        ]),
      ]);
      return;
    }
    downloadCsv('trial-balance.csv', [
      ['Group', 'Account Head', `Debit (${currency})`, `Credit (${currency})`],
      ...trialRows.map((r) => [r.group, r.head, r.debit.toFixed(2), r.credit.toFixed(2)]),
    ]);
  };

  const exportBalanceSheet = () => {
    downloadCsv('balance-sheet.csv', [
      ['Section', 'Particulars', `Amount (${currency})`],
      ['Assets', 'Cash & Bank Balances', Math.max(0, netCash).toFixed(2)],
      ['Assets', 'Accounts Receivable', receivables.toFixed(2)],
      ['Assets', 'Closing Inventory', stockAsset.toFixed(2)],
      ['Assets', 'Total Assets', totalAssets.toFixed(2)],
      ['Equity & Liabilities', 'Retained Earnings / Net Profit', netProfit.toFixed(2)],
      ['Equity & Liabilities', 'Opening Capital / Adjustments', (totalAssets - netProfit).toFixed(2)],
      ['Equity & Liabilities', 'Total Equity & Liabilities', totalAssets.toFixed(2)],
    ]);
  };

  return (
    <div className="page-grid">
      <section className="page-hero">
        <div>
          <p className="eyebrow">📚 Full Accounting</p>
          <h1 className="page-title">Accounting &amp; Financial Books</h1>
          <p className="section-copy">
            P&amp;L, Journal &amp; Contra vouchers, Trial Balance, Balance Sheet, Bank CSV Reconciliation, and Expenses.
          </p>
        </div>
        <div className="page-hero__actions">
          <div className="button-row">
            <button
              type="button"
              className="button button--ghost button--small"
              disabled={exportingPdf !== null}
              onClick={() => void exportBooksPdf(activeTab === 'trial_balance' ? 'trial_balance' : activeTab === 'balance_sheet' ? 'balance_sheet' : 'all')}
            >
              <Printer size={14} /> {exportingPdf ? 'Exporting...' : 'Export PDF'}
            </button>
            <button
              type="button"
              className="button button--ghost button--small"
              onClick={async () => {
                try {
                  const res = await api.get('/ledgers/tally-xml', {
                    params: { from_date: fromDate || undefined, to_date: toDate || undefined },
                    responseType: 'blob',
                  });
                  const url = URL.createObjectURL(res.data as Blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = 'tally_vouchers.xml';
                  a.click();
                  URL.revokeObjectURL(url);
                } catch (err) {
                  setError(getApiErrorMessage(err, 'Unable to export Tally XML'));
                }
              }}
            >
              <Download size={14} /> Tally XML
            </button>
            <button type="button" className="button button--ghost button--small" onClick={() => void openFyCloseWizard()}>
              📅 FY Close &amp; Rollover
            </button>
            <button type="button" className="button button--primary" onClick={() => setExpenseModalOpen(true)}>
              <Plus size={15} /> Log Expense
            </button>
          </div>
        </div>
      </section>

      <StatusToasts error={error} success={success} onClearError={() => setError('')} onClearSuccess={() => setSuccess('')} />

      <section className="panel">
        <div className="panel__header" style={{ flexWrap: 'wrap', gap: '12px' }}>
          <div className="button-row" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
            <label className="eyebrow" htmlFor="acc-from-date" style={{ margin: 0 }}>Period</label>
            <input
              id="acc-from-date"
              type="date"
              aria-label="From date"
              className="input"
              style={{ width: 'auto', minWidth: '140px' }}
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
            />
            <span className="table-subtext">to</span>
            <input
              id="acc-to-date"
              type="date"
              aria-label="To date"
              className="input"
              style={{ width: 'auto', minWidth: '140px' }}
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
            />
            {(fromDate || toDate) && (
              <button
                type="button"
                className="button button--ghost button--small"
                onClick={() => {
                  setFromDate('');
                  setToDate('');
                }}
              >
                Clear Dates
              </button>
            )}
          </div>
          <div className="button-row" style={{ flexWrap: 'wrap' }}>
            <button type="button" className="button button--ghost button--small" onClick={exportPnL}>
              <Download size={14} /> P&amp;L CSV
            </button>
            <button type="button" className="button button--ghost button--small" onClick={exportTrialBalance}>
              <Download size={14} /> Trial Balance CSV
            </button>
            <button type="button" className="button button--ghost button--small" onClick={exportBalanceSheet}>
              <Download size={14} /> Balance Sheet CSV
            </button>
          </div>
        </div>
      </section>

      <nav className="company-tabs" role="tablist" aria-label="Accounting sections">
        {(
          [
            { id: 'overview', label: '📊 Overview & P&L' },
            { id: 'payments', label: '💳 Payments & Receipts' },
            { id: 'journal', label: '📓 Journal & Contra' },
            { id: 'trial_balance', label: '⚖️ Trial Balance' },
            { id: 'balance_sheet', label: '📑 Balance Sheet' },
            { id: 'party_ledgers', label: '👥 Party Ledgers' },
            { id: 'cash_bank', label: '🏦 Cash & Bank' },
            { id: 'expenses', label: '💸 Expenses' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            className={`company-tab${activeTab === tab.id ? ' company-tab--active' : ''}`}
            onClick={() => {
              setActiveTab(tab.id);
              navigate(TAB_ROUTES[tab.id]);
            }}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {activeTab === 'overview' && (
        <>
          <section className="stats-grid stats-grid--dense">
            <article className="stat-card">
              <p className="eyebrow">💰 Total Revenue</p>
              <div className="stat-card__value">{loading && !metrics ? '—' : formatCurrency(totalSales, currency)}</div>
              <p className="stat-card__copy">{metrics?.sales.sales_invoice_count ?? 0} sales invoices</p>
            </article>
            <article className="stat-card">
              <p className="eyebrow">🛒 Purchases</p>
              <div className="stat-card__value">{loading && !metrics ? '—' : formatCurrency(totalPurchases, currency)}</div>
              <p className="stat-card__copy">{metrics?.sales.purchase_invoice_count ?? 0} purchase bills</p>
            </article>
            <article className="stat-card">
              <p className="eyebrow">🧾 Operating Expenses</p>
              <div className="stat-card__value">{loading && !metrics ? '—' : formatCurrency(totalExpenses, currency)}</div>
              <p className="stat-card__copy">{expenses.length} overhead entries</p>
            </article>
            <article className="stat-card">
              <p className="eyebrow">📈 True Net Profit</p>
              <div className="stat-card__value">{loading && !metrics ? '—' : formatCurrency(netProfit, currency)}</div>
              <p className="stat-card__copy">Gross profit minus expenses</p>
            </article>
            <article className="stat-card">
              <p className="eyebrow">🏦 Cash &amp; Bank</p>
              <div className="stat-card__value">{loading && !metrics ? '—' : formatCurrency(netCash, currency)}</div>
              <p className="stat-card__copy">{accounts.length} active accounts</p>
            </article>
            <article className="stat-card">
              <p className="eyebrow">📦 Stock Asset</p>
              <div className="stat-card__value">{loading && !metrics ? '—' : formatCurrency(stockAsset, currency)}</div>
              <p className="stat-card__copy">Current inventory valuation</p>
            </article>
          </section>

          <section className="panel stack">
            <div className="panel__header">
              <div>
                <p className="eyebrow">🧭 Books &amp; Registers</p>
                <h2 className="nav-panel__title">Accounting Modules</h2>
              </div>
              <TrendingUp size={18} style={{ opacity: 0.6 }} />
            </div>
            <div className="settings-overview__grid">
              {ACCOUNTING_MODULES.map((mod) => {
                const Icon = mod.icon;
                return (
                  <Link to={mod.to} key={mod.to} className="settings-card">
                    <span className="settings-card__icon" aria-hidden="true">
                      <Icon size={18} />
                    </span>
                    <span className="settings-card__body">
                      <span className="settings-card__title">{mod.title}</span>
                      <span className="settings-card__copy">{mod.desc}</span>
                    </span>
                  </Link>
                );
              })}
            </div>
          </section>
        </>
      )}

      {activeTab === 'payments' && (
        <section className="panel stack">
          <div className="panel__header">
            <div>
              <p className="eyebrow">💳 Vouchers</p>
              <h2 className="nav-panel__title">Payments &amp; Receipts Register</h2>
            </div>
            <div className="button-row" style={{ flexWrap: 'wrap' }}>
              <select
                className="select"
                aria-label="Filter voucher type"
                value={paymentFilter}
                onChange={(e) => setPaymentFilter(e.target.value as 'all' | 'receipt' | 'payment')}
              >
                <option value="all">All Vouchers</option>
                <option value="receipt">Customer Receipts</option>
                <option value="payment">Supplier Payments</option>
              </select>
              <input
                type="search"
                className="input"
                aria-label="Search payment vouchers"
                placeholder="Search party, voucher #, ref…"
                value={paymentSearch}
                onChange={(e) => setPaymentSearch(e.target.value)}
              />
              <button type="button" className="button button--primary button--small" onClick={() => void openPaymentModal()}>
                <Plus size={14} /> Record Voucher
              </button>
            </div>
          </div>
          {(() => {
            const q = paymentSearch.trim().toLowerCase();
            const filtered = payments.filter((p) => {
              if (paymentFilter !== 'all' && p.voucher_type !== paymentFilter) return false;
              if (!q) return true;
              return (
                (p.payment_number || `PAY-${p.id}`).toLowerCase().includes(q) ||
                (p.ledger_name || '').toLowerCase().includes(q) ||
                (p.reference || '').toLowerCase().includes(q)
              );
            });
            if (filtered.length === 0) {
              return <div className="empty-state">No receipt or payment vouchers match your filter.</div>;
            }
            return (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Voucher #</th>
                      <th>Type</th>
                      <th>Date</th>
                      <th>Party Ledger</th>
                      <th>Mode &amp; Account / Ref</th>
                      <th style={{ textAlign: 'right' }}>Amount</th>
                      <th>Status</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((p) => (
                      <tr key={p.id}>
                        <td><strong>{p.payment_number || `PAY-${p.id}`}</strong></td>
                        <td><span className="status-badge">{p.voucher_type === 'payment' ? 'Payment' : 'Receipt'}</span></td>
                        <td>{p.date ? String(p.date).slice(0, 10) : '—'}</td>
                        <td>
                          {p.ledger_id ? (
                            <Link to={`/ledgers/${p.ledger_id}`}>{p.ledger_name || `Ledger #${p.ledger_id}`}</Link>
                          ) : (
                            p.ledger_name || '—'
                          )}
                        </td>
                        <td>
                          {p.mode || '—'}
                          {p.account_display_name ? ` (${p.account_display_name})` : ''}
                          {p.reference ? ` · ${p.reference}` : ''}
                        </td>
                        <td style={{ textAlign: 'right' }}><strong>{formatCurrency(Number(p.amount || 0), currency)}</strong></td>
                        <td><span className="status-badge">{p.status || 'active'}</span></td>
                        <td style={{ textAlign: 'right' }}>
                          <div className="button-row" style={{ justifyContent: 'flex-end' }}>
                            <button
                              type="button"
                              className="button button--ghost button--small"
                              onClick={() => void openPaymentModal(p)}
                              title="Edit payment voucher"
                            >
                              <Pencil size={13} /> Edit
                            </button>
                            <button
                              type="button"
                              className="button button--ghost button--small"
                              onClick={() => void handleDeletePayment(p)}
                              title="Delete payment voucher"
                            >
                              <Trash2 size={13} />
                            </button>
                            <button
                              type="button"
                              className="button button--ghost button--small"
                              onClick={async () => {
                                try {
                                  const r = await api.get(`/payments/${p.id}/pdf`, { responseType: 'blob' });
                                  window.open(URL.createObjectURL(r.data), '_blank', 'noopener,noreferrer');
                                } catch (err) {
                                  setError(getApiErrorMessage(err, 'Could not open payment PDF'));
                                }
                              }}
                            >
                              <Download size={13} /> PDF
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })()}
        </section>
      )}

      {activeTab === 'journal' && (
        <section className="panel stack">
          <div className="panel__header">
            <div>
              <p className="eyebrow">📓 Double-Entry Vouchers</p>
              <h2 className="nav-panel__title">Journal Entries &amp; Contra Transfers</h2>
            </div>
            <button type="button" className="button button--primary button--small" onClick={() => setJournalModalOpen(true)}>
              <Plus size={14} /> New Voucher
            </button>
          </div>
          {journals.length === 0 ? (
            <div className="empty-state">No journal or contra vouchers yet. Record cash-to-bank deposits, capital, or adjustments.</div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Voucher #</th>
                    <th>Type</th>
                    <th>Date</th>
                    <th>Debit Account</th>
                    <th>Credit Account</th>
                    <th>Narration</th>
                    <th style={{ textAlign: 'right' }}>Amount</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {journals.map((j) => (
                    <tr key={j.id}>
                      <td><strong>{j.voucher_number}</strong></td>
                      <td><span className="status-badge">{j.entry_type}</span></td>
                      <td>{j.entry_date}</td>
                      <td>{j.debit_account}</td>
                      <td>{j.credit_account}</td>
                      <td>{j.narration || '—'}</td>
                      <td style={{ textAlign: 'right' }}><strong>{formatCurrency(Number(j.amount), currency)}</strong></td>
                      <td style={{ textAlign: 'right' }}>
                        <button type="button" className="button button--ghost button--small button--danger-text" onClick={() => void handleDeleteJournal(j.id)}>
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {activeTab === 'party_ledgers' && <LedgersPage embedded />}

      {activeTab === 'trial_balance' && (
        <section className="panel stack">
          <div className="panel__header">
            <div>
              <p className="eyebrow">⚖️ Ledger Summary</p>
              <h2 className="nav-panel__title">Trial Balance</h2>
            </div>
            <div className="button-row">
              <button
                type="button"
                className={`button button--small ${showOpeningClosingTb ? 'button--primary' : 'button--ghost'}`}
                onClick={() => setShowOpeningClosingTb((v) => !v)}
              >
                {showOpeningClosingTb ? 'Opening & Closing: On' : 'Opening & Closing: Off'}
              </button>
              <button type="button" className="button button--ghost button--small" onClick={exportTrialBalance}>
                <Download size={14} /> Export CSV
              </button>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Tally Group</th>
                  <th>Account Head</th>
                  {showOpeningClosingTb ? (
                    <>
                      <th style={{ textAlign: 'right' }}>Opening Dr</th>
                      <th style={{ textAlign: 'right' }}>Opening Cr</th>
                      <th style={{ textAlign: 'right' }}>Period Dr</th>
                      <th style={{ textAlign: 'right' }}>Period Cr</th>
                      <th style={{ textAlign: 'right' }}>Closing Dr</th>
                      <th style={{ textAlign: 'right' }}>Closing Cr</th>
                    </>
                  ) : (
                    <>
                      <th style={{ textAlign: 'right' }}>Debit</th>
                      <th style={{ textAlign: 'right' }}>Credit</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {trialRows.map((r) => (
                  <tr key={`${r.group}-${r.head}`}>
                    <td className="table-subtext">{r.group}</td>
                    <td>
                      {r.drill_to ? (
                        <Link to={r.drill_to}><strong>{r.head}</strong></Link>
                      ) : (
                        <strong>{r.head}</strong>
                      )}
                    </td>
                    {showOpeningClosingTb ? (
                      <>
                        <td style={{ textAlign: 'right' }}>{formatCurrency(r.opening_debit ?? 0, currency)}</td>
                        <td style={{ textAlign: 'right' }}>{formatCurrency(r.opening_credit ?? 0, currency)}</td>
                        <td style={{ textAlign: 'right' }}>{formatCurrency(r.period_debit ?? r.debit, currency)}</td>
                        <td style={{ textAlign: 'right' }}>{formatCurrency(r.period_credit ?? r.credit, currency)}</td>
                        <td style={{ textAlign: 'right' }}>{formatCurrency(r.closing_debit ?? r.debit, currency)}</td>
                        <td style={{ textAlign: 'right' }}>{formatCurrency(r.closing_credit ?? r.credit, currency)}</td>
                      </>
                    ) : (
                      <>
                        <td style={{ textAlign: 'right' }}>{formatCurrency(r.debit, currency)}</td>
                        <td style={{ textAlign: 'right' }}>{formatCurrency(r.credit, currency)}</td>
                      </>
                    )}
                  </tr>
                ))}
                {books?.trial_totals && (
                  <tr>
                    <td></td>
                    <td><strong>Total ({books.trial_totals.balanced ? 'Balanced' : 'Unbalanced'})</strong></td>
                    {showOpeningClosingTb ? (
                      <>
                        <td style={{ textAlign: 'right' }}><strong>{formatCurrency(books.trial_totals.opening_debit ?? 0, currency)}</strong></td>
                        <td style={{ textAlign: 'right' }}><strong>{formatCurrency(books.trial_totals.opening_credit ?? 0, currency)}</strong></td>
                        <td style={{ textAlign: 'right' }}><strong>{formatCurrency(books.trial_totals.period_debit ?? books.trial_totals.debit, currency)}</strong></td>
                        <td style={{ textAlign: 'right' }}><strong>{formatCurrency(books.trial_totals.period_credit ?? books.trial_totals.credit, currency)}</strong></td>
                        <td style={{ textAlign: 'right' }}><strong>{formatCurrency(books.trial_totals.debit, currency)}</strong></td>
                        <td style={{ textAlign: 'right' }}><strong>{formatCurrency(books.trial_totals.credit, currency)}</strong></td>
                      </>
                    ) : (
                      <>
                        <td style={{ textAlign: 'right' }}><strong>{formatCurrency(books.trial_totals.debit, currency)}</strong></td>
                        <td style={{ textAlign: 'right' }}><strong>{formatCurrency(books.trial_totals.credit, currency)}</strong></td>
                      </>
                    )}
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {activeTab === 'balance_sheet' && (() => {
        const bsAssets = books?.balance_sheet.assets ?? [
          { head: 'Cash & Bank Balances', amount: Math.max(0, netCash), drill_to: '/cash-bank' },
          { head: 'Accounts Receivable (Debtors)', amount: receivables, drill_to: '/ledgers' },
          { head: 'Closing Inventory', amount: stockAsset, drill_to: '/catalogue' },
        ];
        const bsLiabilities = books?.balance_sheet.liabilities ?? [
          { head: 'Retained Earnings / Net Profit', amount: netProfit, drill_to: '/accounting' },
          { head: 'Opening Capital & Adjustments', amount: totalAssets - netProfit, drill_to: '/accounting/journal' },
        ];
        const bsTotalAssets = books?.balance_sheet.total_assets ?? totalAssets;
        const bsTotalLiabilities = books?.balance_sheet.total_liabilities ?? totalAssets;
        return (
        <section className="panel stack">
          <div className="panel__header">
            <div>
              <p className="eyebrow">📑 Position Statement</p>
              <h2 className="nav-panel__title">Balance Sheet</h2>
            </div>
            <div className="button-row">
              <button
                type="button"
                className={`button button--small ${balanceSheetView === 'table' ? 'button--primary' : 'button--ghost'}`}
                onClick={() => setBalanceSheetView('table')}
              >
                Table Form
              </button>
              <button
                type="button"
                className={`button button--small ${balanceSheetView === 't_form' ? 'button--primary' : 'button--ghost'}`}
                onClick={() => setBalanceSheetView('t_form')}
              >
                T-Format
              </button>
              <button type="button" className="button button--ghost button--small" onClick={exportBalanceSheet}>
                <Download size={14} /> Export CSV
              </button>
            </div>
          </div>
          {balanceSheetView === 'table' ? (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Section</th>
                  <th>Particulars</th>
                  <th style={{ textAlign: 'right' }}>Amount</th>
                </tr>
              </thead>
              <tbody>
                {bsAssets.map((a) => (
                  <tr key={`asset-${a.head}`}>
                    <td>Assets</td>
                    <td>{a.drill_to ? <Link to={a.drill_to}>{a.head}</Link> : a.head}</td>
                    <td style={{ textAlign: 'right' }}>{formatCurrency(a.amount, currency)}</td>
                  </tr>
                ))}
                <tr>
                  <td><strong>Assets</strong></td>
                  <td><strong>Total Assets</strong></td>
                  <td style={{ textAlign: 'right' }}><strong>{formatCurrency(bsTotalAssets, currency)}</strong></td>
                </tr>
                {bsLiabilities.map((l) => (
                  <tr key={`liab-${l.head}`}>
                    <td>Equity &amp; Liabilities</td>
                    <td>{l.drill_to ? <Link to={l.drill_to}>{l.head}</Link> : l.head}</td>
                    <td style={{ textAlign: 'right' }}>{formatCurrency(l.amount, currency)}</td>
                  </tr>
                ))}
                <tr>
                  <td><strong>Equity &amp; Liabilities</strong></td>
                  <td><strong>Total Equity &amp; Liabilities</strong></td>
                  <td style={{ textAlign: 'right' }}><strong>{formatCurrency(bsTotalLiabilities, currency)}</strong></td>
                </tr>
              </tbody>
            </table>
          </div>
          ) : (
            <div className="field-grid">
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Equity &amp; Liabilities</th>
                      <th style={{ textAlign: 'right' }}>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bsLiabilities.map((l) => (
                      <tr key={`t-liab-${l.head}`}>
                        <td>{l.drill_to ? <Link to={l.drill_to}>{l.head}</Link> : l.head}</td>
                        <td style={{ textAlign: 'right' }}>{formatCurrency(l.amount, currency)}</td>
                      </tr>
                    ))}
                    <tr>
                      <td><strong>Total Equity &amp; Liabilities</strong></td>
                      <td style={{ textAlign: 'right' }}><strong>{formatCurrency(bsTotalLiabilities, currency)}</strong></td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Assets</th>
                      <th style={{ textAlign: 'right' }}>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bsAssets.map((a) => (
                      <tr key={`t-asset-${a.head}`}>
                        <td>{a.drill_to ? <Link to={a.drill_to}>{a.head}</Link> : a.head}</td>
                        <td style={{ textAlign: 'right' }}>{formatCurrency(a.amount, currency)}</td>
                      </tr>
                    ))}
                    <tr>
                      <td><strong>Total Assets</strong></td>
                      <td style={{ textAlign: 'right' }}><strong>{formatCurrency(bsTotalAssets, currency)}</strong></td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
        );
      })()}

      {activeTab === 'cash_bank' && (
        <div className="stack">
          <section className="panel stack">
            <div className="panel__header">
              <div>
                <p className="eyebrow">🏦 Treasury</p>
                <h2 className="nav-panel__title">Cash &amp; Bank Accounts</h2>
              </div>
              <div className="button-row">
                <Link to="/cash-bank" className="button button--ghost button--small">Full Register</Link>
                {accounts.length >= 2 && (
                  <button type="button" className="button button--ghost button--small" onClick={openTransferModal}>
                    <ArrowLeftRight size={14} /> Transfer Between Accounts
                  </button>
                )}
                <button type="button" className="button button--primary button--small" onClick={() => setAccountModalOpen(true)}>
                  <Plus size={14} /> Add Account
                </button>
              </div>
            </div>
            {accounts.length === 0 ? (
              <div className="empty-state">No cash or bank accounts configured yet.</div>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Account Name</th>
                      <th>Type</th>
                      <th>Bank / UPI</th>
                      <th style={{ textAlign: 'right' }}>Opening</th>
                      <th style={{ textAlign: 'right' }}>Total In</th>
                      <th style={{ textAlign: 'right' }}>Total Out</th>
                      <th style={{ textAlign: 'right' }}>Closing Balance</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {accounts.map((acc) => {
                      const bookAcc = books?.cash_bank_accounts.find((b) => b.id === acc.id);
                      return (
                        <tr key={acc.id}>
                          <td><strong>{acc.display_name}</strong></td>
                          <td style={{ textTransform: 'capitalize' }}>{acc.account_type}</td>
                          <td>{acc.bank_name || acc.upi_vpa || '—'}</td>
                          <td style={{ textAlign: 'right' }}>{formatCurrency(bookAcc?.opening_balance ?? Number(acc.opening_balance || 0), currency)}</td>
                          <td style={{ textAlign: 'right' }}>{formatCurrency(bookAcc?.total_in ?? 0, currency)}</td>
                          <td style={{ textAlign: 'right' }}>{formatCurrency(bookAcc?.total_out ?? 0, currency)}</td>
                          <td style={{ textAlign: 'right' }}><strong>{formatCurrency(bookAcc?.closing_balance ?? Number(acc.opening_balance || 0), currency)}</strong></td>
                          <td style={{ textAlign: 'right' }}>
                            <button
                              type="button"
                              className="button button--ghost button--small"
                              onClick={() => void loadAccountStatement(String(acc.id))}
                            >
                              Statement
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="panel stack">
            <div className="panel__header">
              <div>
                <p className="eyebrow">🏦 Account Statement</p>
                <h2 className="nav-panel__title">Check Bank &amp; Cash Account Statement</h2>
              </div>
              <select
                className="select"
                style={{ maxWidth: '280px' }}
                aria-label="Select bank or cash account for statement"
                value={selectedStmtAccountId}
                onChange={(e) => void loadAccountStatement(e.target.value)}
              >
                <option value="">Select account to check statement...</option>
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>{acc.display_name} ({acc.account_type})</option>
                ))}
              </select>
            </div>
            {stmtLoading ? <div className="empty-state">Loading account statement...</div> : null}
            {!stmtLoading && stmtData ? (
              <div className="stack">
                <div className="field-grid">
                  <div className="summary-box">
                    <span className="summary-box__label">Opening</span>
                    <strong className="summary-box__value">{formatCurrency(stmtData.opening_balance, currency)}</strong>
                  </div>
                  <div className="summary-box">
                    <span className="summary-box__label">Total Inflow (+)</span>
                    <strong className="summary-box__value">{formatCurrency(stmtData.total_inflow, currency)}</strong>
                  </div>
                  <div className="summary-box">
                    <span className="summary-box__label">Total Outflow (-)</span>
                    <strong className="summary-box__value">{formatCurrency(stmtData.total_outflow, currency)}</strong>
                  </div>
                  <div className="summary-box">
                    <span className="summary-box__label">Closing Balance</span>
                    <strong className="summary-box__value">{formatCurrency(stmtData.closing_balance, currency)}</strong>
                  </div>
                </div>
                {stmtData.entries.length === 0 ? (
                  <div className="empty-state">No transactions recorded on {stmtData.display_name} yet.</div>
                ) : (
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Ref #</th>
                          <th>Type</th>
                          <th>Description</th>
                          <th style={{ textAlign: 'right' }}>Inflow</th>
                          <th style={{ textAlign: 'right' }}>Outflow</th>
                          <th style={{ textAlign: 'right' }}>Balance</th>
                        </tr>
                      </thead>
                      <tbody>
                        {stmtData.entries.map((entry, idx) => (
                          <tr key={`${entry.reference}-${idx}`}>
                            <td>{entry.date}</td>
                            <td>{entry.reference}</td>
                            <td style={{ textTransform: 'capitalize' }}>{entry.voucher_type}</td>
                            <td>{entry.description}</td>
                            <td style={{ textAlign: 'right' }}>{entry.credit > 0 ? formatCurrency(entry.credit, currency) : '—'}</td>
                            <td style={{ textAlign: 'right' }}>{entry.debit > 0 ? formatCurrency(entry.debit, currency) : '—'}</td>
                            <td style={{ textAlign: 'right' }}><strong>{formatCurrency(entry.balance, currency)}</strong></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ) : null}
          </section>

          <section className="panel stack">
            <div className="panel__header">
              <div>
                <p className="eyebrow">🔄 Auto-Reconcile</p>
                <h2 className="nav-panel__title">Bank Statement CSV / OFX Import (AU / HDFC / Generic)</h2>
              </div>
              <label className="button button--primary button--small" style={{ cursor: 'pointer' }}>
                <Upload size={14} /> Upload CSV / OFX
                <input type="file" accept=".csv,.ofx,.qfx,text/csv" onChange={handleBankCsvUpload} style={{ display: 'none' }} />
              </label>
            </div>
            {bankRows.length === 0 ? (
              <div className="empty-state">Upload a CSV or OFX/QFX bank statement to auto-match against recorded invoice payments, expenses &amp; vouchers.</div>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Narration</th>
                      <th style={{ textAlign: 'right' }}>Debit</th>
                      <th style={{ textAlign: 'right' }}>Credit</th>
                      <th>Match Status</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {bankRows.map((row, idx) => (
                      <tr key={idx}>
                        <td>{row.date || '—'}</td>
                        <td>{row.narration}</td>
                        <td style={{ textAlign: 'right' }}>{row.debit > 0 ? formatCurrency(row.debit, currency) : '—'}</td>
                        <td style={{ textAlign: 'right' }}>{row.credit > 0 ? formatCurrency(row.credit, currency) : '—'}</td>
                        <td>
                          <span className="status-badge">{row.matchedLabel || 'Unmatched'}</span>
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          {!row.matchedLabel && row.debit > 0 && (
                            <div className="button-row" style={{ justifyContent: 'flex-end' }}>
                              <button type="button" className="button button--ghost button--small" onClick={() => void logBankDebitAsExpense(row)}>
                                Log Expense
                              </button>
                              <button
                                type="button"
                                className="button button--ghost button--small"
                                onClick={() =>
                                  void openPaymentModal(undefined, {
                                    voucher_type: 'payment',
                                    amount: row.debit,
                                    date: row.date || new Date().toISOString().slice(0, 10),
                                    mode: 'Bank Transfer',
                                    notes: row.narration,
                                    bankRowIdx: idx,
                                  })
                                }
                              >
                                Record Payment
                              </button>
                            </div>
                          )}
                          {!row.matchedLabel && row.credit > 0 && (
                            <button
                              type="button"
                              className="button button--ghost button--small"
                              onClick={() =>
                                void openPaymentModal(undefined, {
                                  voucher_type: 'receipt',
                                  amount: row.credit,
                                  date: row.date || new Date().toISOString().slice(0, 10),
                                  mode: 'Bank Transfer',
                                  notes: row.narration,
                                  bankRowIdx: idx,
                                })
                              }
                            >
                              Record Receipt
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {activeTab === 'expenses' && (
        <section className="panel stack">
          <div className="panel__header">
            <div>
              <p className="eyebrow">💸 Overheads</p>
              <h2 className="nav-panel__title">Expenses &amp; Operating Overheads</h2>
            </div>
            <button type="button" className="button button--primary button--small" onClick={() => setExpenseModalOpen(true)}>
              <Plus size={14} /> Add Expense
            </button>
          </div>
          {expenses.length === 0 ? (
            <div className="empty-state">No expenses logged yet. Log shop rent, electricity, salaries, or courier bills.</div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Category</th>
                    <th>Description</th>
                    <th>Mode</th>
                    <th style={{ textAlign: 'right' }}>Amount</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {expenses.map((ex) => (
                    <tr key={ex.id}>
                      <td>{ex.expense_date}</td>
                      <td><strong>{ex.category}</strong></td>
                      <td>{ex.description}</td>
                      <td>{ex.payment_mode}</td>
                      <td style={{ textAlign: 'right' }}><strong>{formatCurrency(Number(ex.amount), currency)}</strong></td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          className="button button--ghost button--small button--danger-text"
                          onClick={() => void handleDeleteExpense(ex.id)}
                          title="Delete expense"
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {journalModalOpen && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="New journal or contra voucher" onClick={() => setJournalModalOpen(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="panel__header">
              <h2>New Journal / Contra Voucher</h2>
              <button type="button" className="button button--ghost button--small" onClick={() => setJournalModalOpen(false)}>✕</button>
            </div>
            <form onSubmit={handleCreateJournal} className="stack">
              <div className="field">
                <label>Quick Preset</label>
                <div className="button-row" style={{ flexWrap: 'wrap' }}>
                  {JOURNAL_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      className="button button--ghost button--small"
                      onClick={() => setJrnForm((cur) => ({ ...cur, entry_type: p.entry_type, debit_account: p.debit, credit_account: p.credit }))}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="field-grid">
                <div className="field">
                  <label htmlFor="jrn-type">Voucher Type</label>
                  <select id="jrn-type" value={jrnForm.entry_type} onChange={(e) => setJrnForm({ ...jrnForm, entry_type: e.target.value as 'journal' | 'contra' })}>
                    <option value="contra">Contra (Cash ↔ Bank)</option>
                    <option value="journal">Journal Entry</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="jrn-date">Date</label>
                  <input id="jrn-date" type="date" required value={jrnForm.entry_date} onChange={(e) => setJrnForm({ ...jrnForm, entry_date: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="jrn-dr">Debit Account *</label>
                  <input id="jrn-dr" required value={jrnForm.debit_account} onChange={(e) => setJrnForm({ ...jrnForm, debit_account: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="jrn-cr">Credit Account *</label>
                  <input id="jrn-cr" required value={jrnForm.credit_account} onChange={(e) => setJrnForm({ ...jrnForm, credit_account: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="jrn-amt">Amount (₹) *</label>
                  <input id="jrn-amt" type="number" min="0.01" step="0.01" required value={jrnForm.amount} onChange={(e) => setJrnForm({ ...jrnForm, amount: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="jrn-nar">Narration</label>
                  <input id="jrn-nar" placeholder="e.g. Cash deposited to AU Bank" value={jrnForm.narration} onChange={(e) => setJrnForm({ ...jrnForm, narration: e.target.value })} />
                </div>
              </div>
              <div className="form-action-bar">
                <button type="button" className="button button--ghost" onClick={() => setJournalModalOpen(false)}>Cancel</button>
                <button type="submit" className="button button--primary" disabled={savingJournal}>{savingJournal ? 'Saving…' : 'Save Voucher'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {expenseModalOpen && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Log expense" onClick={() => setExpenseModalOpen(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="panel__header">
              <h2>Log Operating Expense</h2>
              <button type="button" className="button button--ghost button--small" onClick={() => setExpenseModalOpen(false)}>✕</button>
            </div>
            <form onSubmit={handleCreateExpense} className="stack">
              <div className="field-grid">
                <div className="field">
                  <label htmlFor="exp-cat">Category</label>
                  <select id="exp-cat" value={expForm.category} onChange={(e) => setExpForm({ ...expForm, category: e.target.value })}>
                    {EXPENSE_CATEGORIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="exp-date">Date</label>
                  <input id="exp-date" type="date" required value={expForm.expense_date} onChange={(e) => setExpForm({ ...expForm, expense_date: e.target.value })} />
                </div>
                <div className="field field--full">
                  <label htmlFor="exp-desc">Description *</label>
                  <input id="exp-desc" required placeholder="e.g. November shop rent" value={expForm.description} onChange={(e) => setExpForm({ ...expForm, description: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="exp-amt">Amount (₹) *</label>
                  <input id="exp-amt" type="number" min="0.01" step="0.01" required value={expForm.amount} onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="exp-mode">Payment Mode</label>
                  <select id="exp-mode" value={expForm.payment_mode} onChange={(e) => setExpForm({ ...expForm, payment_mode: e.target.value })}>
                    <option value="UPI">UPI</option>
                    <option value="Cash">Cash</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                    <option value="Card">Card</option>
                  </select>
                </div>
              </div>
              <div className="form-action-bar">
                <button type="button" className="button button--ghost" onClick={() => setExpenseModalOpen(false)}>Cancel</button>
                <button type="submit" className="button button--primary" disabled={savingExpense}>
                  {savingExpense ? 'Saving…' : 'Save Expense'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {accountModalOpen && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Add cash or bank account" onClick={() => setAccountModalOpen(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="panel__header">
              <h2>Add Cash / Bank Account</h2>
              <button type="button" className="button button--ghost button--small" onClick={() => setAccountModalOpen(false)}>✕</button>
            </div>
            <form onSubmit={handleCreateAccount} className="stack">
              <div className="field-grid">
                <div className="field">
                  <label htmlFor="acc-type">Account Type</label>
                  <select id="acc-type" value={accForm.account_type} onChange={(e) => setAccForm({ ...accForm, account_type: e.target.value as 'bank' | 'cash' })}>
                    <option value="bank">Bank Account</option>
                    <option value="cash">Cash in Hand</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="acc-name">Display Name *</label>
                  <input id="acc-name" required placeholder="e.g. AU Small Finance" value={accForm.display_name} onChange={(e) => setAccForm({ ...accForm, display_name: e.target.value })} />
                </div>
                {accForm.account_type === 'bank' && (
                  <>
                    <div className="field">
                      <label htmlFor="acc-bank">Bank Name</label>
                      <input id="acc-bank" value={accForm.bank_name} onChange={(e) => setAccForm({ ...accForm, bank_name: e.target.value })} />
                    </div>
                    <div className="field">
                      <label htmlFor="acc-num">Account Number</label>
                      <input id="acc-num" value={accForm.account_number} onChange={(e) => setAccForm({ ...accForm, account_number: e.target.value })} />
                    </div>
                    <div className="field">
                      <label htmlFor="acc-ifsc">IFSC Code</label>
                      <input id="acc-ifsc" value={accForm.ifsc_code} onChange={(e) => setAccForm({ ...accForm, ifsc_code: e.target.value })} />
                    </div>
                    <div className="field">
                      <label htmlFor="acc-upi">UPI ID</label>
                      <input id="acc-upi" placeholder="glytetech@aubank" value={accForm.upi_vpa} onChange={(e) => setAccForm({ ...accForm, upi_vpa: e.target.value })} />
                    </div>
                  </>
                )}
                <div className="field">
                  <label htmlFor="acc-open">Opening Balance (₹)</label>
                  <input id="acc-open" type="number" step="0.01" value={accForm.opening_balance} onChange={(e) => setAccForm({ ...accForm, opening_balance: e.target.value })} />
                </div>
              </div>
              <div className="form-action-bar">
                <button type="button" className="button button--ghost" onClick={() => setAccountModalOpen(false)}>Cancel</button>
                <button type="submit" className="button button--primary" disabled={savingAccount}>
                  {savingAccount ? 'Saving…' : 'Save Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {transferModalOpen && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="transfer-modal-title">
          <div className="modal-panel" style={{ maxWidth: '480px' }}>
            <div className="panel__header">
              <h2 id="transfer-modal-title" className="nav-panel__title">🔄 Transfer Between Bank / Cash Accounts</h2>
              <button type="button" className="button button--ghost button--small" onClick={() => setTransferModalOpen(false)}>✕</button>
            </div>
            <form onSubmit={handleBankTransfer} className="stack">
              <div className="field-grid">
                <div className="field">
                  <label htmlFor="tx-from">From Account (Credit) *</label>
                  <select
                    id="tx-from"
                    required
                    value={transferForm.from_account_id}
                    onChange={(e) => setTransferForm({ ...transferForm, from_account_id: e.target.value })}
                  >
                    <option value="">Select source account…</option>
                    {accounts.map((a) => {
                      const bal = books?.cash_bank_accounts.find((b) => b.id === a.id)?.closing_balance ?? Number(a.opening_balance || 0);
                      return (
                        <option key={a.id} value={String(a.id)}>
                          {a.display_name} ({formatCurrency(bal, currency)})
                        </option>
                      );
                    })}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="tx-to">To Account (Debit) *</label>
                  <select
                    id="tx-to"
                    required
                    value={transferForm.to_account_id}
                    onChange={(e) => setTransferForm({ ...transferForm, to_account_id: e.target.value })}
                  >
                    <option value="">Select destination account…</option>
                    {accounts.map((a) => {
                      const bal = books?.cash_bank_accounts.find((b) => b.id === a.id)?.closing_balance ?? Number(a.opening_balance || 0);
                      return (
                        <option key={a.id} value={String(a.id)}>
                          {a.display_name} ({formatCurrency(bal, currency)})
                        </option>
                      );
                    })}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="tx-amt">Amount *</label>
                  <input
                    id="tx-amt"
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={transferForm.amount}
                    onChange={(e) => setTransferForm({ ...transferForm, amount: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor="tx-date">Transfer Date *</label>
                  <input
                    id="tx-date"
                    type="date"
                    required
                    value={transferForm.entry_date}
                    onChange={(e) => setTransferForm({ ...transferForm, entry_date: e.target.value })}
                  />
                </div>
              </div>
              <div className="field">
                <label htmlFor="tx-narr">Narration / Reference</label>
                <input
                  id="tx-narr"
                  placeholder="e.g. NEFT / IMPS / Cash deposit to bank"
                  value={transferForm.narration}
                  onChange={(e) => setTransferForm({ ...transferForm, narration: e.target.value })}
                />
              </div>
              <div className="form-action-bar">
                <button type="button" className="button button--ghost" onClick={() => setTransferModalOpen(false)}>Cancel</button>
                <button type="submit" className="button button--primary" disabled={savingTransfer}>
                  {savingTransfer ? 'Transferring…' : 'Confirm Transfer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {paymentModalOpen && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="payment-modal-title">
          <div className="modal-panel" style={{ maxWidth: '520px' }}>
            <div className="panel__header">
              <h2 id="payment-modal-title" className="nav-panel__title">
                {editingPayment ? `Edit Voucher ${editingPayment.payment_number || `PAY-${editingPayment.id}`}` : 'Record Payment / Receipt Voucher'}
              </h2>
              <button type="button" className="button button--ghost button--small" onClick={() => setPaymentModalOpen(false)}>✕</button>
            </div>
            <form onSubmit={handleSavePayment} className="stack">
              <div className="field-grid">
                <div className="field">
                  <label htmlFor="pay-type">Voucher Type *</label>
                  <select
                    id="pay-type"
                    value={payForm.voucher_type}
                    onChange={(e) => {
                      const nextType = e.target.value as 'receipt' | 'payment';
                      setPayForm({ ...payForm, voucher_type: nextType });
                      void loadPartyOpenInvoices(payForm.ledger_id, nextType, editingPayment?.id);
                    }}
                  >
                    <option value="receipt">Receipt (Money In)</option>
                    <option value="payment">Payment (Money Out)</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="pay-ledger">Party Ledger *</label>
                  <select
                    id="pay-ledger"
                    disabled={Boolean(editingPayment)}
                    required={!editingPayment}
                    value={payForm.ledger_id}
                    onChange={(e) => {
                      const nextLedger = e.target.value;
                      setPayForm({ ...payForm, ledger_id: nextLedger });
                      void loadPartyOpenInvoices(nextLedger, payForm.voucher_type, editingPayment?.id);
                    }}
                  >
                    <option value="">{editingPayment ? (editingPayment.ledger_name || `Ledger #${editingPayment.ledger_id}`) : 'Select party ledger…'}</option>
                    {partyLedgers.map((l) => (
                      <option key={l.id} value={String(l.id)}>{l.name}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="pay-acc">Cash / Bank Account</label>
                  <select
                    id="pay-acc"
                    value={payForm.account_id}
                    onChange={(e) => setPayForm({ ...payForm, account_id: e.target.value })}
                  >
                    <option value="">Default / Unspecified</option>
                    {accounts.map((a) => (
                      <option key={a.id} value={String(a.id)}>{a.display_name}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="pay-amt">Amount *</label>
                  <input
                    id="pay-amt"
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={payForm.amount}
                    onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor="pay-date">Date *</label>
                  <input
                    id="pay-date"
                    type="date"
                    required
                    value={payForm.date}
                    onChange={(e) => setPayForm({ ...payForm, date: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor="pay-mode">Payment Mode</label>
                  <select
                    id="pay-mode"
                    value={payForm.mode}
                    onChange={(e) => setPayForm({ ...payForm, mode: e.target.value })}
                  >
                    <option value="UPI">UPI</option>
                    <option value="Bank Transfer">Bank Transfer (NEFT/IMPS/RTGS)</option>
                    <option value="Cash">Cash</option>
                    <option value="Cheque">Cheque</option>
                    <option value="Card">Card</option>
                  </select>
                </div>
              </div>
              <div className="field">
                <label htmlFor="pay-ref">Reference / UTR / Cheque #</label>
                <input
                  id="pay-ref"
                  value={payForm.reference}
                  onChange={(e) => setPayForm({ ...payForm, reference: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="pay-notes">Notes</label>
                <input
                  id="pay-notes"
                  value={payForm.notes}
                  onChange={(e) => setPayForm({ ...payForm, notes: e.target.value })}
                />
              </div>
              {allocInvoices.length > 0 && (
                <div className="stack" style={{ gap: '6px' }}>
                  <div className="panel__header" style={{ padding: 0 }}>
                    <span className="eyebrow">Bill-by-Bill Allocation ({allocInvoices.length} open bills)</span>
                    <button
                      type="button"
                      className="button button--ghost button--small"
                      onClick={() => {
                        let rem = Number(payForm.amount || 0);
                        const next: Record<number, string> = {};
                        for (const inv of allocInvoices) {
                          if (rem <= 0) break;
                          const take = Math.min(rem, inv.remaining_amount);
                          if (take > 0) {
                            next[inv.id] = take.toFixed(2);
                            rem = Math.max(0, rem - take);
                          }
                        }
                        setAllocAmounts(next);
                      }}
                    >
                      Auto-Allocate FIFO
                    </button>
                  </div>
                  <div className="table-wrap" style={{ maxHeight: '180px', overflowY: 'auto' }}>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Bill #</th>
                          <th>Date</th>
                          <th style={{ textAlign: 'right' }}>Due</th>
                          <th style={{ textAlign: 'right' }}>Allocate</th>
                        </tr>
                      </thead>
                      <tbody>
                        {allocInvoices.map((inv) => (
                          <tr key={inv.id}>
                            <td>{inv.invoice_number}</td>
                            <td>{inv.invoice_date}</td>
                            <td style={{ textAlign: 'right' }}>{formatCurrency(inv.remaining_amount, currency)}</td>
                            <td style={{ textAlign: 'right' }}>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                max={inv.remaining_amount}
                                style={{ width: '100px', textAlign: 'right' }}
                                value={allocAmounts[inv.id] ?? ''}
                                onChange={(e) => setAllocAmounts({ ...allocAmounts, [inv.id]: e.target.value })}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
              <div className="form-action-bar">
                <button type="button" className="button button--ghost" onClick={() => setPaymentModalOpen(false)}>Cancel</button>
                <button type="submit" className="button button--primary" disabled={savingPayment}>
                  {savingPayment ? 'Saving…' : editingPayment ? 'Update Voucher' : 'Record Voucher'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {fyModalOpen && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="fy-close-modal-title">
          <div className="modal-panel" style={{ maxWidth: '540px' }}>
            <div className="panel__header">
              <h2 id="fy-close-modal-title" className="nav-panel__title">📅 Financial Year Closing &amp; Carry-Forward</h2>
              <button type="button" className="button button--ghost button--small" onClick={() => setFyModalOpen(false)}>✕</button>
            </div>
            <div className="stack">
              <p className="section-copy">
                Transfers Net Profit / (Loss) from Profit &amp; Loss A/c to Reserves &amp; Surplus, creates/activates the next Financial Year with reset document counters, and carries forward closing Cash/Bank, Stock, Debtors, and Creditors.
              </p>
              <div className="field">
                <label htmlFor="fy-close-select">Select Financial Year to Close</label>
                <select
                  id="fy-close-select"
                  value={selectedFyId}
                  onChange={(e) => setSelectedFyId(e.target.value)}
                >
                  {fyList.map((f) => (
                    <option key={f.id} value={String(f.id)}>
                      {f.label} ({f.start_date} to {f.end_date}){f.is_active ? ' — Active' : ''}
                    </option>
                  ))}
                </select>
              </div>
              {books && (
                <div className="table-wrap">
                  <table className="data-table">
                    <tbody>
                      <tr><td>Current Period Net Profit / (Loss)</td><td style={{ textAlign: 'right' }}><strong>{formatCurrency(books.pnl.net_profit, currency)}</strong></td></tr>
                      <tr><td>Cash &amp; Bank Balances (Carry Forward)</td><td style={{ textAlign: 'right' }}>{formatCurrency(books.total_cash_bank, currency)}</td></tr>
                      <tr><td>Closing Stock Valuation (Carry Forward)</td><td style={{ textAlign: 'right' }}>{formatCurrency(books.closing_stock, currency)}</td></tr>
                      <tr><td>Sundry Debtors (Carry Forward)</td><td style={{ textAlign: 'right' }}>{formatCurrency(books.total_debtors, currency)}</td></tr>
                      <tr><td>Sundry Creditors (Carry Forward)</td><td style={{ textAlign: 'right' }}>{formatCurrency(books.total_creditors, currency)}</td></tr>
                    </tbody>
                  </table>
                </div>
              )}
              {fyResult && (
                <div className="panel" style={{ padding: '10px 12px' }}>
                  <strong>✅ Closed FY {fyResult.closed_fy.label} → Activated FY {fyResult.next_fy.label}</strong>
                  <div className="table-subtext">
                    {fyResult.closing_voucher_number ? `Closing Journal: ${fyResult.closing_voucher_number} · ` : ''}
                    Net Profit Transferred: {formatCurrency(fyResult.net_profit, currency)}
                  </div>
                </div>
              )}
              <div className="form-action-bar">
                <button type="button" className="button button--ghost" onClick={() => setFyModalOpen(false)}>Close</button>
                <button
                  type="button"
                  className="button button--primary"
                  disabled={closingFy || !selectedFyId}
                  onClick={() => void handleCloseAndCarryForward()}
                >
                  {closingFy ? 'Closing & Rolling Over…' : 'Close FY & Carry Forward'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
