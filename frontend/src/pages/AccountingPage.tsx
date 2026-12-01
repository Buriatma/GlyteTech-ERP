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
  Percent,
  Plus,
  Printer,
  Trash2,
  TrendingUp,
  Upload,
} from 'lucide-react';
import api, { getApiErrorMessage } from '../api/client';
import StatusToasts from '../components/StatusToasts';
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

let _accountingCache: {
  ts: number;
  metrics: DashboardMetrics;
  accounts: CompanyAccount[];
  expenses: Expense[];
  journals: JournalEntry[];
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

type AccountingTab = 'overview' | 'journal' | 'trial_balance' | 'balance_sheet' | 'cash_bank' | 'expenses';

const TAB_ROUTES: Record<AccountingTab, string> = {
  overview: '/accounting',
  journal: '/accounting/journal',
  trial_balance: '/accounting/trial-balance',
  balance_sheet: '/accounting/balance-sheet',
  cash_bank: '/accounting/cash-bank',
  expenses: '/accounting/expenses',
};

function tabFromPath(pathname: string): AccountingTab {
  if (pathname.startsWith('/accounting/journal')) return 'journal';
  if (pathname.startsWith('/accounting/trial-balance')) return 'trial_balance';
  if (pathname.startsWith('/accounting/balance-sheet')) return 'balance_sheet';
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
  const [payments, setPayments] = useState<MatchablePayment[]>([]);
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
  }, [location.pathname]);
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
      const [mRes, aRes, eRes, jRes, pRes] = await Promise.all([
        api.get<DashboardMetrics>('/dashboard/metrics'),
        api.get<CompanyAccount[]>('/company-accounts/'),
        api.get<Expense[]>('/expenses/'),
        api.get<JournalEntry[]>('/journal-entries/'),
        api.get<MatchablePayment[]>('/payments/').catch(() => ({ data: [] as MatchablePayment[] })),
      ]);
      const accs = Array.isArray(aRes.data) ? aRes.data : [];
      const exps = Array.isArray(eRes.data) ? eRes.data : [];
      const jrn = Array.isArray(jRes.data) ? jRes.data : [];
      setPayments(Array.isArray(pRes.data) ? pRes.data : []);
      setMetrics(mRes.data);
      setAccounts(accs);
      setExpenses(exps);
      setJournals(jrn);
      _accountingCache = { ts: Date.now(), metrics: mRes.data, accounts: accs, expenses: exps, journals: jrn };
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load accounting summary'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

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

  const currency = metrics?.currency_code || 'INR';
  const totalSales = metrics?.sales.total_sales ?? 0;
  const totalPurchases = metrics?.sales.total_purchases ?? 0;
  const grossProfit = totalSales - totalPurchases;
  const totalExpenses = expenses.reduce((sum, ex) => sum + Number(ex.amount || 0), 0);
  const netProfit = grossProfit - totalExpenses;
  const receivables = metrics?.receivables.outstanding_amount ?? 0;
  const stockAsset = metrics?.inventory.stock_value ?? 0;
  const openingCash = accounts.reduce((sum, a) => sum + Number(a.opening_balance || 0), 0);
  const netCash = openingCash + (metrics?.payments.received_total ?? 0) - (metrics?.payments.paid_total ?? 0) - totalExpenses;
  const totalAssets = receivables + stockAsset + Math.max(0, netCash);

  const trialRows = [
    { head: 'Sales Revenue', debit: 0, credit: totalSales },
    { head: 'Purchases / COGS', debit: totalPurchases, credit: 0 },
    { head: 'Operating Expenses & Overheads', debit: totalExpenses, credit: 0 },
    { head: 'Accounts Receivable (Debtors)', debit: receivables, credit: 0 },
    { head: 'Closing Inventory Asset', debit: stockAsset, credit: 0 },
    { head: 'Cash & Bank Balances', debit: Math.max(0, netCash), credit: netCash < 0 ? Math.abs(netCash) : 0 },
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
    downloadCsv('trial-balance.csv', [
      ['Account Head', `Debit (${currency})`, `Credit (${currency})`],
      ...trialRows.map((r) => [r.head, r.debit.toFixed(2), r.credit.toFixed(2)]),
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
        <div className="button-row" style={{ flexWrap: 'wrap' }}>
          <button type="button" className="button button--ghost button--small" onClick={exportPnL}>
            <Download size={14} /> P&amp;L CSV
          </button>
          <button type="button" className="button button--ghost button--small" onClick={exportTrialBalance}>
            <Download size={14} /> Trial Balance
          </button>
          <button type="button" className="button button--ghost button--small" onClick={exportBalanceSheet}>
            <Download size={14} /> Balance Sheet
          </button>
          <button type="button" className="button button--ghost button--small" onClick={() => window.print()}>
            <Printer size={14} /> Print PDF
          </button>
          <button type="button" className="button button--primary" onClick={() => setExpenseModalOpen(true)}>
            <Plus size={15} /> Log Expense
          </button>
        </div>
      </section>

      <StatusToasts error={error} success={success} onClearError={() => setError('')} onClearSuccess={() => setSuccess('')} />

      <nav className="company-tabs" role="tablist" aria-label="Accounting sections">
        {(
          [
            { id: 'overview', label: '📊 Overview & P&L' },
            { id: 'journal', label: '📓 Journal & Contra' },
            { id: 'trial_balance', label: '⚖️ Trial Balance' },
            { id: 'balance_sheet', label: '📑 Balance Sheet' },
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

      {activeTab === 'trial_balance' && (
        <section className="panel stack">
          <div className="panel__header">
            <div>
              <p className="eyebrow">⚖️ Ledger Summary</p>
              <h2 className="nav-panel__title">Trial Balance</h2>
            </div>
            <button type="button" className="button button--ghost button--small" onClick={exportTrialBalance}>
              <Download size={14} /> Export CSV
            </button>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Account Head</th>
                  <th style={{ textAlign: 'right' }}>Debit</th>
                  <th style={{ textAlign: 'right' }}>Credit</th>
                </tr>
              </thead>
              <tbody>
                {trialRows.map((r) => (
                  <tr key={r.head}>
                    <td><strong>{r.head}</strong></td>
                    <td style={{ textAlign: 'right' }}>{formatCurrency(r.debit, currency)}</td>
                    <td style={{ textAlign: 'right' }}>{formatCurrency(r.credit, currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {activeTab === 'balance_sheet' && (
        <section className="panel stack">
          <div className="panel__header">
            <div>
              <p className="eyebrow">📑 Position Statement</p>
              <h2 className="nav-panel__title">Balance Sheet</h2>
            </div>
            <button type="button" className="button button--ghost button--small" onClick={exportBalanceSheet}>
              <Download size={14} /> Export CSV
            </button>
          </div>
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
                <tr><td>Assets</td><td>Cash &amp; Bank Balances</td><td style={{ textAlign: 'right' }}>{formatCurrency(Math.max(0, netCash), currency)}</td></tr>
                <tr><td>Assets</td><td>Accounts Receivable</td><td style={{ textAlign: 'right' }}>{formatCurrency(receivables, currency)}</td></tr>
                <tr><td>Assets</td><td>Closing Inventory</td><td style={{ textAlign: 'right' }}>{formatCurrency(stockAsset, currency)}</td></tr>
                <tr><td><strong>Assets</strong></td><td><strong>Total Assets</strong></td><td style={{ textAlign: 'right' }}><strong>{formatCurrency(totalAssets, currency)}</strong></td></tr>
                <tr><td>Equity &amp; Liabilities</td><td>Retained Earnings / Net Profit</td><td style={{ textAlign: 'right' }}>{formatCurrency(netProfit, currency)}</td></tr>
                <tr><td>Equity &amp; Liabilities</td><td>Opening Capital &amp; Adjustments</td><td style={{ textAlign: 'right' }}>{formatCurrency(totalAssets - netProfit, currency)}</td></tr>
                <tr><td><strong>Equity &amp; Liabilities</strong></td><td><strong>Total Equity &amp; Liabilities</strong></td><td style={{ textAlign: 'right' }}><strong>{formatCurrency(totalAssets, currency)}</strong></td></tr>
              </tbody>
            </table>
          </div>
        </section>
      )}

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
                      <th style={{ textAlign: 'right' }}>Opening Balance</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {accounts.map((acc) => (
                      <tr key={acc.id}>
                        <td><strong>{acc.display_name}</strong></td>
                        <td style={{ textTransform: 'capitalize' }}>{acc.account_type}</td>
                        <td>{acc.bank_name || acc.upi_vpa || '—'}</td>
                        <td style={{ textAlign: 'right' }}>{formatCurrency(Number(acc.opening_balance || 0), currency)}</td>
                        <td><span className="status-badge">{acc.is_active ? 'Active' : 'Inactive'}</span></td>
                      </tr>
                    ))}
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
                            <button type="button" className="button button--ghost button--small" onClick={() => void logBankDebitAsExpense(row)}>
                              Log Expense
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
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="New journal or contra voucher" onClick={() => setJournalModalOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-card__header">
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
              <div className="modal-card__footer">
                <button type="button" className="button button--ghost" onClick={() => setJournalModalOpen(false)}>Cancel</button>
                <button type="submit" className="button button--primary" disabled={savingJournal}>{savingJournal ? 'Saving…' : 'Save Voucher'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {expenseModalOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Log expense" onClick={() => setExpenseModalOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-card__header">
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
              <div className="modal-card__footer">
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
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Add cash or bank account" onClick={() => setAccountModalOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-card__header">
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
              <div className="modal-card__footer">
                <button type="button" className="button button--ghost" onClick={() => setAccountModalOpen(false)}>Cancel</button>
                <button type="submit" className="button button--primary" disabled={savingAccount}>
                  {savingAccount ? 'Saving…' : 'Save Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
