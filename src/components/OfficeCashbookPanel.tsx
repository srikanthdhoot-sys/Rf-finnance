import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  FileSpreadsheet,
  Plus,
  Search,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import type {
  CollectionMode,
  CollectionRecord,
  HandLoanPayment,
  OfficeCashbookEntry,
  OfficeCashbookEntryType,
  OfficeExpenseCategory,
} from '../types/finance.ts';
import { formatINR, formatIndianDate } from '../lib/financeMath.ts';
import {
  cloudCreateCashbookEntry,
  cloudDeleteCashbookEntry,
} from '../lib/cloudStore.ts';

interface OfficeCashbookPanelProps {
  uid: string;
  businessName: string;
  firms: string[];
  selectedFirm: string;
  collections: CollectionRecord[];
  handLoanPayments: HandLoanPayment[];
  officeCashbook: OfficeCashbookEntry[];
  onDataChanged: () => void;
}

const ENTRY_TYPES: { id: OfficeCashbookEntryType; label: string; hint: string }[] = [
  { id: 'Expense', label: 'Office / Field Expense', hint: 'Salary, fuel, RTO, rent, commission' },
  { id: 'Bank Deposit', label: 'Cash Deposited to Bank', hint: 'Moves office cash into firm bank' },
  { id: 'Capital Inflow', label: 'Owner Capital Added', hint: 'Cash or bank funds added to firm' },
  { id: 'Owner Drawing', label: 'Owner Drawing / Withdrawal', hint: 'Owner personal withdrawal' },
];

const EXPENSE_CATEGORIES: OfficeExpenseCategory[] = [
  'Staff / Agent Salary',
  'Field Petrol & Travel',
  'RTO / Legal / Seizure',
  'Office Rent & Electricity',
  'Dealer / Broker Commission',
  'Printing, Phone & Misc',
  'Bank Deposit / Transfer',
  'Owner Capital / Drawing',
];

const MODES: CollectionMode[] = ['Cash', 'UPI', 'IMPS / Bank', 'Cheque', 'e-NACH'];

function getTodayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const OfficeCashbookPanel: React.FC<OfficeCashbookPanelProps> = ({
  uid,
  businessName,
  firms,
  selectedFirm,
  collections,
  handLoanPayments,
  officeCashbook,
  onDataChanged,
}) => {
  const todayIso = useMemo(() => getTodayIso(), []);

  const [showAddForm, setShowAddForm] = useState(false);
  const [firmName, setFirmName] = useState<string>(
    selectedFirm !== 'All' ? selectedFirm : firms[0] ?? 'Rameshwari Financiers',
  );
  const [entryType, setEntryType] = useState<OfficeCashbookEntryType>('Expense');
  const [category, setCategory] = useState<OfficeExpenseCategory>('Field Petrol & Travel');
  const [mode, setMode] = useState<CollectionMode>('Cash');
  const [amount, setAmount] = useState('');
  const [paidToOrFrom, setPaidToOrFrom] = useState('');
  const [entryDate, setEntryDate] = useState(todayIso);
  const [referenceId, setReferenceId] = useState('');
  const [note, setNote] = useState('');

  const [typeFilter, setTypeFilter] = useState<'All' | OfficeCashbookEntryType>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const targetFirms = useMemo(
    () => (selectedFirm === 'All' ? firms : [selectedFirm]),
    [firms, selectedFirm],
  );

  // Per-firm Net Cash-in-Hand, Expenses & True Net Profit
  const firmCashSummary = useMemo(() => {
    return targetFirms.map((firm) => {
      const fCols = collections.filter((c) => c.firmName === firm);
      const fHl = handLoanPayments.filter((p) => p.firmName === firm);
      const fEntries = officeCashbook.filter((e) => e.firmName === firm);

      const cashCollections =
        fCols.filter((c) => c.mode === 'Cash').reduce((s, c) => s + c.totalAmount, 0) +
        fHl.filter((p) => p.mode === 'Cash').reduce((s, p) => s + p.totalAmount, 0);

      const cashCapitalIn = fEntries
        .filter((e) => e.entryType === 'Capital Inflow' && e.mode === 'Cash')
        .reduce((s, e) => s + e.amount, 0);

      const cashExpenses = fEntries
        .filter((e) => e.entryType === 'Expense' && e.mode === 'Cash')
        .reduce((s, e) => s + e.amount, 0);

      const cashDepositedToBank = fEntries
        .filter((e) => e.entryType === 'Bank Deposit')
        .reduce((s, e) => s + e.amount, 0);

      const cashDrawings = fEntries
        .filter((e) => e.entryType === 'Owner Drawing' && e.mode === 'Cash')
        .reduce((s, e) => s + e.amount, 0);

      const totalExpensesAllModes = fEntries
        .filter((e) => e.entryType === 'Expense')
        .reduce((s, e) => s + e.amount, 0);

      const grossInterestAndFees =
        fCols.reduce((s, c) => s + c.interestComponent + c.lateFeePaid, 0) +
        fHl.reduce((s, p) => s + p.interestPaid, 0);

      const netCashInHand =
        cashCollections + cashCapitalIn - cashExpenses - cashDepositedToBank - cashDrawings;

      const netProfitAfterExpenses = grossInterestAndFees - totalExpensesAllModes;

      return {
        firmName: firm,
        cashCollections,
        cashCapitalIn,
        cashExpenses,
        cashDepositedToBank,
        cashDrawings,
        netCashInHand,
        totalExpensesAllModes,
        grossInterestAndFees,
        netProfitAfterExpenses,
      };
    });
  }, [targetFirms, collections, handLoanPayments, officeCashbook]);

  const totals = useMemo(() => {
    return firmCashSummary.reduce(
      (acc, r) => ({
        cashCollections: acc.cashCollections + r.cashCollections,
        cashDepositedToBank: acc.cashDepositedToBank + r.cashDepositedToBank,
        totalExpensesAllModes: acc.totalExpensesAllModes + r.totalExpensesAllModes,
        netCashInHand: acc.netCashInHand + r.netCashInHand,
        grossInterestAndFees: acc.grossInterestAndFees + r.grossInterestAndFees,
        netProfitAfterExpenses: acc.netProfitAfterExpenses + r.netProfitAfterExpenses,
      }),
      {
        cashCollections: 0,
        cashDepositedToBank: 0,
        totalExpensesAllModes: 0,
        netCashInHand: 0,
        grossInterestAndFees: 0,
        netProfitAfterExpenses: 0,
      },
    );
  }, [firmCashSummary]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return officeCashbook.filter((e) => {
      if (selectedFirm !== 'All' && e.firmName !== selectedFirm) return false;
      if (typeFilter !== 'All' && e.entryType !== typeFilter) return false;
      if (!q) return true;
      return (
        e.voucherNumber.toLowerCase().includes(q) ||
        e.paidToOrFrom.toLowerCase().includes(q) ||
        e.category.toLowerCase().includes(q) ||
        e.firmName.toLowerCase().includes(q) ||
        (e.note ?? '').toLowerCase().includes(q) ||
        e.referenceId.toLowerCase().includes(q)
      );
    });
  }, [officeCashbook, selectedFirm, typeFilter, searchQuery]);

  const handleEntryTypeChange = (nextType: OfficeCashbookEntryType) => {
    setEntryType(nextType);
    if (nextType === 'Bank Deposit') {
      setCategory('Bank Deposit / Transfer');
      setMode('Cash');
    } else if (nextType === 'Capital Inflow' || nextType === 'Owner Drawing') {
      setCategory('Owner Capital / Drawing');
    } else if (
      category === 'Bank Deposit / Transfer' ||
      category === 'Owner Capital / Drawing'
    ) {
      setCategory('Field Petrol & Travel');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setErrorMsg('Enter a valid amount in INR.');
      return;
    }
    if (paidToOrFrom.trim().length < 2) {
      setErrorMsg('Enter who this amount was paid to or received from.');
      return;
    }

    setSubmitting(true);
    try {
      const entry = await cloudCreateCashbookEntry(uid, {
        firmName: selectedFirm !== 'All' ? selectedFirm : firmName,
        entryType,
        category,
        mode,
        amount: parsedAmount,
        paidToOrFrom: paidToOrFrom.trim(),
        entryDate,
        referenceId: referenceId.trim(),
        note: note.trim(),
      });

      setAmount('');
      setPaidToOrFrom('');
      setReferenceId('');
      setNote('');
      setShowAddForm(false);
      setSuccessMsg(
        `Saved voucher ${entry.voucherNumber} (${entryType} · ${formatINR(entry.amount)}) for ${entry.firmName}.`,
      );
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save entry.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (entry: OfficeCashbookEntry) => {
    setDeletingId(entry.id);
    setErrorMsg(null);
    try {
      await cloudDeleteCashbookEntry(uid, entry.id);
      setConfirmDeleteId(null);
      setSuccessMsg(`Deleted cashbook voucher ${entry.voucherNumber}.`);
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleExportExcel = () => {
    const summarySheet = firmCashSummary.map((r) => ({
      Business: businessName,
      'Firm Name': r.firmName,
      'Cash Collections (INR)': r.cashCollections,
      'Cash Capital Added (INR)': r.cashCapitalIn,
      'Cash Expenses (INR)': r.cashExpenses,
      'Cash Deposited to Bank (INR)': r.cashDepositedToBank,
      'Owner Cash Drawings (INR)': r.cashDrawings,
      'Net Cash-in-Hand (INR)': r.netCashInHand,
      'Total Deductible Expenses (All Modes)': r.totalExpensesAllModes,
      'Gross Interest & Fee Income (INR)': r.grossInterestAndFees,
      'True Net Profit After Expenses (INR)': r.netProfitAfterExpenses,
    }));

    const voucherSheet = filteredEntries.map((e) => ({
      Date: formatIndianDate(e.date),
      'Voucher No': e.voucherNumber,
      'Firm Name': e.firmName,
      'Entry Type': e.entryType,
      Category: e.category,
      Mode: e.mode,
      'Party / Paid To / From': e.paidToOrFrom,
      'Bill / Ref No': e.referenceId,
      'Amount (INR)': e.amount,
      Notes: e.note ?? '',
    }));

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(summarySheet.length > 0 ? summarySheet : [{ Message: 'No data' }]),
      'Firm Cash-in-Hand & Profit',
    );
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(
        voucherSheet.length > 0 ? voucherSheet : [{ Message: 'No cashbook entries' }],
      ),
      'Office Cashbook Vouchers',
    );
    const firmSlug =
      selectedFirm === 'All' ? 'All-Firms' : selectedFirm.replace(/[^a-zA-Z0-9]+/g, '-');
    XLSX.writeFile(wb, `Office-Cashbook-Expenses-${firmSlug}-${todayIso}.xlsx`);
  };

  return (
    <div className="space-y-6">
      {/* Header + Actions */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Wallet className="h-4 w-4 text-[#0d6e5d]" />
              <h1 className="text-lg font-bold text-slate-900">
                Office Cashbook, Expenses &amp; Net Cash-in-Hand
              </h1>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Record staff salaries, petrol, RTO/seizure costs, rent, and bank deposits — synced
              live with your <strong>Net Cash-in-Hand</strong> and <strong>CA / Tax Profit</strong>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-[#0d6e5d]" />
              Export Cashbook (.xlsx)
            </button>
            <button
              type="button"
              onClick={() => {
                if (selectedFirm !== 'All') setFirmName(selectedFirm);
                setShowAddForm((prev) => !prev);
                setErrorMsg(null);
              }}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#0d6e5d] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0a574a] whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              Add Expense / Cash Entry
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
            {errorMsg}
          </div>
        )}
        {successMsg && !errorMsg && (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
            <span>{successMsg}</span>
          </div>
        )}

        {/* Inline Add Expense / Cashbook Voucher Form */}
        {showAddForm && (
          <form
            onSubmit={handleSubmit}
            className="rounded-xl border border-[#0d6e5d]/30 bg-slate-50/80 p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">Record New Cashbook Voucher</h2>
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="rounded-md p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
                aria-label="Close voucher form"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Entry Type Quick Selector */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
              {ENTRY_TYPES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => handleEntryTypeChange(t.id)}
                  className={`rounded-lg border p-2.5 text-left transition-colors ${
                    entryType === t.id
                      ? 'border-[#0d6e5d] bg-emerald-50/70 text-slate-900'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <div className="text-xs font-semibold">{t.label}</div>
                  <div className="mt-0.5 text-[10px] text-slate-500">{t.hint}</div>
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Firm</label>
                <select
                  value={selectedFirm !== 'All' ? selectedFirm : firmName}
                  disabled={selectedFirm !== 'All'}
                  onChange={(e) => setFirmName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-[#0d6e5d] focus:outline-none disabled:bg-slate-100"
                >
                  {firms.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as OfficeExpenseCategory)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                >
                  {EXPENSE_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Amount (INR) *
                </label>
                <input
                  type="number"
                  min={1}
                  step="1"
                  required
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="e.g. 2500"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs font-semibold text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {entryType === 'Capital Inflow'
                    ? 'Received From *'
                    : entryType === 'Bank Deposit'
                      ? 'Bank Account / Branch *'
                      : 'Paid To (Staff / Vendor / Party) *'}
                </label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={paidToOrFrom}
                  onChange={(e) => setPaidToOrFrom(e.target.value)}
                  placeholder={
                    entryType === 'Bank Deposit'
                      ? 'e.g. HDFC Bank Current A/c'
                      : 'e.g. Vikram Shinde / Office Landlord'
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Payment Mode
                </label>
                <select
                  value={mode}
                  onChange={(e) => setMode(e.target.value as CollectionMode)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                >
                  {MODES.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Voucher Date
                </label>
                <input
                  type="date"
                  max={todayIso}
                  value={entryDate}
                  onChange={(e) => setEntryDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Bill / Slip / UTR Ref (Optional)
                </label>
                <input
                  type="text"
                  maxLength={48}
                  value={referenceId}
                  onChange={(e) => setReferenceId(e.target.value)}
                  placeholder="e.g. BILL-409 or Slip No"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Narration / Notes (Optional)
                </label>
                <input
                  type="text"
                  maxLength={180}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Short description for your CA / monthly audit"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#0d6e5d] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0a574a] disabled:opacity-60"
              >
                {submitting ? 'Saving Voucher...' : 'Save Cashbook Entry'}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* 4-Column Net Cash-in-Hand & True Profit Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 rounded-xl border border-slate-200 bg-white">
        <div className="p-5">
          <div className="text-xs font-medium text-amber-800">Live Net Cash-in-Hand</div>
          <div
            className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums ${
              totals.netCashInHand < 0 ? 'text-red-700' : 'text-amber-900'
            }`}
          >
            {formatINR(totals.netCashInHand)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Cash Recd {formatINR(totals.cashCollections)} minus cash out &amp; bank deposits
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-500">Total Office Expenses (All Modes)</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-red-700">
            {formatINR(totals.totalExpensesAllModes)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Deductible business expenses (CA P&amp;L)
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-500">Cash Deposited to Firm Banks</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {formatINR(totals.cashDepositedToBank)}
          </div>
          <div className="mt-1 text-xs text-slate-500">Moved from cash box to bank account</div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-emerald-800">True Net Profit (After Exp.)</div>
          <div
            className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums ${
              totals.netProfitAfterExpenses < 0 ? 'text-red-700' : 'text-emerald-800'
            }`}
          >
            {formatINR(totals.netProfitAfterExpenses)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Gross Interest {formatINR(totals.grossInterestAndFees)} − Expenses
          </div>
        </div>
      </section>

      {/* Firm-Wise Cash-in-Hand & Net Profit Table */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-[#0d6e5d]" />
            <h2 className="text-sm font-bold text-slate-900">
              Firm-Wise Cash Box Balance &amp; True Net Profit
            </h2>
          </div>
          <span className="font-mono text-xs text-slate-500">{firmCashSummary.length} firms</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 font-medium text-slate-500">
                <th className="py-3 pl-6 pr-3">Firm Name</th>
                <th className="px-3 py-3 text-right">Cash Recd</th>
                <th className="px-3 py-3 text-right">Cash Exp.</th>
                <th className="px-3 py-3 text-right">Bank Deposit</th>
                <th className="px-3 py-3 text-right">Net Cash-in-Hand</th>
                <th className="px-3 py-3 text-right">Total Exp.</th>
                <th className="py-3 pl-3 pr-6 text-right">True Net Profit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {firmCashSummary.map((r) => (
                <tr key={r.firmName} className="hover:bg-slate-50/70">
                  <td className="py-3 pl-6 pr-3 font-semibold text-slate-900">{r.firmName}</td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700">
                    {formatINR(r.cashCollections + r.cashCapitalIn)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums text-red-700">
                    {formatINR(r.cashExpenses)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-600">
                    {formatINR(r.cashDepositedToBank)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums font-semibold text-amber-900">
                    {formatINR(r.netCashInHand)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums text-red-700">
                    {formatINR(r.totalExpensesAllModes)}
                  </td>
                  <td
                    className={`py-3 pl-3 pr-6 text-right font-mono tabular-nums font-semibold ${
                      r.netProfitAfterExpenses < 0 ? 'text-red-700' : 'text-emerald-800'
                    }`}
                  >
                    {formatINR(r.netProfitAfterExpenses)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Cashbook Voucher Ledger */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-6 py-4">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
            {(['All', 'Expense', 'Bank Deposit', 'Capital Inflow', 'Owner Drawing'] as const).map(
              (t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTypeFilter(t)}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    typeFilter === t
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t}
                </button>
              ),
            )}
          </div>

          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search voucher, party, category..."
              className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 font-medium text-slate-500">
                <th className="py-3 pl-6 pr-3">Date &amp; Voucher</th>
                <th className="px-3 py-3">Firm &amp; Type</th>
                <th className="px-3 py-3">Category &amp; Party</th>
                <th className="px-3 py-3">Mode &amp; Ref</th>
                <th className="py-3 pl-3 pr-6 text-right">Amount / Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredEntries.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-6 py-10 text-center text-slate-500">
                    No office expenses or cashbook entries recorded yet. Click{' '}
                    <strong>Add Expense / Cash Entry</strong> above to log your first voucher.
                  </td>
                </tr>
              ) : (
                filteredEntries.map((entry) => {
                  const isInflow = entry.entryType === 'Capital Inflow';
                  const isConfirming = confirmDeleteId === entry.id;
                  return (
                    <tr key={entry.id} className="hover:bg-slate-50/70">
                      <td className="py-3 pl-6 pr-3 whitespace-nowrap">
                        <div className="font-medium text-slate-900">
                          {formatIndianDate(entry.date)}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                          {entry.voucherNumber}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-semibold text-slate-900">{entry.firmName}</div>
                        <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-slate-600">
                          {isInflow ? (
                            <ArrowDownLeft className="h-3 w-3 text-emerald-600" />
                          ) : (
                            <ArrowUpRight className="h-3 w-3 text-red-600" />
                          )}
                          {entry.entryType}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-medium text-slate-900">{entry.category}</div>
                        <div className="mt-0.5 text-slate-600">{entry.paidToOrFrom}</div>
                        {entry.note && (
                          <div className="mt-0.5 text-[11px] text-slate-500">{entry.note}</div>
                        )}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="font-medium text-slate-800">{entry.mode}</div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                          {entry.referenceId}
                        </div>
                      </td>
                      <td className="py-3 pl-3 pr-6 text-right whitespace-nowrap">
                        {isConfirming ? (
                          <div className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-red-50 px-2 py-1">
                            <span className="text-[11px] font-medium text-red-700">Delete?</span>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="rounded px-1.5 py-0.5 text-[11px] text-slate-600 hover:bg-white"
                            >
                              No
                            </button>
                            <button
                              type="button"
                              disabled={deletingId === entry.id}
                              onClick={() => handleDelete(entry)}
                              className="rounded bg-red-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-red-700"
                            >
                              {deletingId === entry.id ? '...' : 'Yes'}
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-2.5">
                            <span
                              className={`font-mono font-semibold tabular-nums ${
                                isInflow ? 'text-emerald-800' : 'text-red-700'
                              }`}
                            >
                              {isInflow ? '+' : '−'}
                              {formatINR(entry.amount)}
                            </span>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(entry.id)}
                              title="Delete voucher entry"
                              className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50"
                            >
                              <Trash2 className="h-3 w-3" />
                              Delete
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
