import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  CheckCircle2,
  FileSpreadsheet,
  HandCoins,
  IndianRupee,
  Landmark,
  MessageCircle,
  Phone,
  Plus,
  RotateCcw,
  X,
} from 'lucide-react';
import type {
  CollectionMode,
  CollectionRecord,
  HandLoanPayment,
  InvestorDeposit,
  InvestorPayout,
  InvestorPayoutKind,
  InvestorRateUnit,
  InvestorRelationType,
} from '../types/finance.ts';
import {
  buildInvestorPayoutWhatsAppText,
  buildWhatsAppUrl,
  computeInvestorLive,
  formatINR,
  formatIndianDate,
  formatTelHref,
} from '../lib/financeMath.ts';
import {
  cloudCreateInvestor,
  cloudRecordInvestorPayout,
  cloudUndoInvestorPayout,
} from '../lib/cloudStore.ts';

interface InvestorsPanelProps {
  uid: string;
  businessName: string;
  firms: string[];
  selectedFirm: string;
  investors: InvestorDeposit[];
  investorPayouts: InvestorPayout[];
  collections: CollectionRecord[];
  handLoanPayments: HandLoanPayment[];
  nowMs: number;
  onDataChanged: () => void;
}

const RELATION_TYPES: InvestorRelationType[] = [
  'Partner',
  'Family Investor',
  'Private Lender',
  'NBFC / Bank Line',
];

const PAYOUT_MODES: CollectionMode[] = ['IMPS / Bank', 'UPI', 'Cash', 'Cheque', 'e-NACH'];

function getTodayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const InvestorsPanel: React.FC<InvestorsPanelProps> = ({
  uid,
  businessName,
  firms,
  selectedFirm,
  investors,
  investorPayouts,
  collections,
  handLoanPayments,
  nowMs,
  onDataChanged,
}) => {
  const todayIso = useMemo(() => getTodayIso(), []);

  // Add Investor form state
  const [showAddForm, setShowAddForm] = useState(false);
  const [firmName, setFirmName] = useState<string>(
    selectedFirm !== 'All' ? selectedFirm : firms[0] ?? 'Rameshwari Financiers',
  );
  const [investorName, setInvestorName] = useState('');
  const [mobile, setMobile] = useState('');
  const [city, setCity] = useState('Pune');
  const [relationType, setRelationType] = useState<InvestorRelationType>('Partner');
  const [principalAmount, setPrincipalAmount] = useState('');
  const [interestRate, setInterestRate] = useState('1.0');
  const [rateUnit, setRateUnit] = useState<InvestorRateUnit>('Per Month');
  const [depositDate, setDepositDate] = useState(todayIso);
  const [maturityDate, setMaturityDate] = useState('');
  const [notes, setNotes] = useState('');

  // Record Payout modal state
  const [payingInvestor, setPayingInvestor] = useState<InvestorDeposit | null>(null);
  const [payoutKind, setPayoutKind] = useState<InvestorPayoutKind>('Monthly Interest');
  const [payoutMode, setPayoutMode] = useState<CollectionMode>('IMPS / Bank');
  const [payoutInterest, setPayoutInterest] = useState('');
  const [payoutPrincipal, setPayoutPrincipal] = useState('');
  const [payoutDate, setPayoutDate] = useState(todayIso);
  const [payoutRef, setPayoutRef] = useState('');
  const [payoutNote, setPayoutNote] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [confirmUndoId, setConfirmUndoId] = useState<string | null>(null);
  const [undoBusyId, setUndoBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const filteredInvestors = useMemo(
    () =>
      investors.filter((inv) => selectedFirm === 'All' || inv.firmName === selectedFirm),
    [investors, selectedFirm],
  );

  const filteredPayouts = useMemo(
    () =>
      investorPayouts.filter((p) => selectedFirm === 'All' || p.firmName === selectedFirm),
    [investorPayouts, selectedFirm],
  );

  const metrics = useMemo(() => {
    let activeCapital = 0;
    let monthlyInterestOutflow = 0;
    let accruedPayableToday = 0;
    let totalInvestorInterestPaid = 0;

    for (const inv of filteredInvestors) {
      totalInvestorInterestPaid += inv.totalInterestPaid;
      if (inv.status === 'Active' && inv.remainingPrincipal > 0) {
        activeCapital += inv.remainingPrincipal;
        const live = computeInvestorLive(inv, nowMs);
        monthlyInterestOutflow += live.monthlyInterestAmount;
        accruedPayableToday += live.accruedInterestPayable;
      }
    }

    const borrowerInterestEarned =
      collections
        .filter((c) => selectedFirm === 'All' || c.firmName === selectedFirm)
        .reduce((s, c) => s + c.interestComponent + c.lateFeePaid, 0) +
      handLoanPayments
        .filter((p) => selectedFirm === 'All' || p.firmName === selectedFirm)
        .reduce((s, p) => s + p.interestPaid, 0);

    const netInterestSpread = borrowerInterestEarned - totalInvestorInterestPaid;

    return {
      activeCapital,
      monthlyInterestOutflow,
      accruedPayableToday,
      totalInvestorInterestPaid,
      borrowerInterestEarned,
      netInterestSpread,
    };
  }, [filteredInvestors, collections, handLoanPayments, selectedFirm, nowMs]);

  const openPayoutModal = (inv: InvestorDeposit) => {
    const live = computeInvestorLive(inv, nowMs);
    setPayingInvestor(inv);
    setPayoutKind('Monthly Interest');
    setPayoutMode('IMPS / Bank');
    setPayoutInterest(String(live.monthlyInterestAmount || live.accruedInterestPayable || 0));
    setPayoutPrincipal('');
    setPayoutDate(todayIso);
    setPayoutRef('');
    setPayoutNote('');
    setErrorMsg(null);
  };

  const handlePayoutKindChange = (nextKind: InvestorPayoutKind) => {
    setPayoutKind(nextKind);
    if (!payingInvestor) return;
    const live = computeInvestorLive(payingInvestor, nowMs);
    if (nextKind === 'Monthly Interest') {
      setPayoutInterest(String(live.monthlyInterestAmount || live.accruedInterestPayable || 0));
      setPayoutPrincipal('');
    } else if (nextKind === 'Full Return') {
      setPayoutInterest(String(live.accruedInterestPayable));
      setPayoutPrincipal(String(payingInvestor.remainingPrincipal));
    } else {
      setPayoutInterest(String(live.accruedInterestPayable));
      setPayoutPrincipal('');
    }
  };

  const handleAddInvestor = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      const created = await cloudCreateInvestor(uid, investors.length, {
        firmName: selectedFirm !== 'All' ? selectedFirm : firmName,
        investorName: investorName.trim(),
        mobile: mobile.trim(),
        city: city.trim(),
        relationType,
        principalAmount: Number(principalAmount),
        interestRate: Number(interestRate),
        rateUnit,
        depositDate,
        maturityDate: maturityDate.trim(),
        notes: notes.trim(),
      });

      setShowAddForm(false);
      setInvestorName('');
      setMobile('');
      setPrincipalAmount('');
      setMaturityDate('');
      setNotes('');
      setSuccessMsg(
        `Added ${created.investorName} (${formatINR(created.principalAmount)}) under ${created.firmName}.`,
      );
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to add investor.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecordPayout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingInvestor) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      const payout = await cloudRecordInvestorPayout(uid, payingInvestor, {
        kind: payoutKind,
        mode: payoutMode,
        interestAmount: Number(payoutInterest || 0),
        principalAmount: Number(payoutPrincipal || 0),
        payoutDate,
        referenceId: payoutRef.trim(),
        note: payoutNote.trim(),
      });

      setPayingInvestor(null);
      setSuccessMsg(
        `Recorded ${payout.kind} voucher ${payout.voucherNumber} (${formatINR(payout.totalAmount)}) for ${payout.investorName}.`,
      );
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Payout failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUndoPayout = async (payout: InvestorPayout) => {
    const inv = investors.find((i) => i.id === payout.investorId);
    if (!inv) {
      setErrorMsg('Parent investor account not found.');
      return;
    }
    setUndoBusyId(payout.id);
    setErrorMsg(null);
    try {
      const remaining = investorPayouts.filter(
        (p) => p.investorId === inv.id && p.id !== payout.id,
      );
      await cloudUndoInvestorPayout(uid, inv, payout, remaining);
      setConfirmUndoId(null);
      setSuccessMsg(`Reversed investor payout ${payout.voucherNumber}.`);
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Undo failed.');
    } finally {
      setUndoBusyId(null);
    }
  };

  const handleExportExcel = () => {
    const accountRows = filteredInvestors.map((inv) => {
      const live = computeInvestorLive(inv, nowMs);
      return {
        Business: businessName,
        'Account No': inv.accountNumber,
        'Firm Name': inv.firmName,
        'Investor / Partner Name': inv.investorName,
        Type: inv.relationType,
        Mobile: inv.mobile,
        'Original Capital (INR)': inv.principalAmount,
        'Active Principal Balance (INR)': inv.remainingPrincipal,
        'Interest Rate': `${inv.interestRate}% ${inv.rateUnit}`,
        'Monthly Interest Payable (INR)': live.monthlyInterestAmount,
        'Accrued Interest Today (INR)': live.accruedInterestPayable,
        'Total Interest Paid Till Date (INR)': inv.totalInterestPaid,
        'Total Principal Returned (INR)': inv.totalPrincipalReturned,
        'Deposit Date': formatIndianDate(inv.depositDate),
        'Last Interest Paid': formatIndianDate(inv.lastInterestPaidDate),
        Status: inv.status,
        Notes: inv.notes ?? '',
      };
    });

    const payoutRows = filteredPayouts.map((p) => ({
      Date: formatIndianDate(p.date),
      'Voucher No': p.voucherNumber,
      'Firm Name': p.firmName,
      'Account No': p.accountNumber,
      'Investor / Partner': p.investorName,
      'Payout Type': p.kind,
      Mode: p.mode,
      'Interest Paid (INR)': p.interestPaid,
      'Principal Returned (INR)': p.principalReturned,
      'Total Paid (INR)': p.totalAmount,
      'Remaining Capital After (INR)': p.remainingPrincipalAfter,
      'UTR / Reference': p.referenceId,
      Notes: p.note ?? '',
    }));

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(accountRows.length > 0 ? accountRows : [{ Message: 'No accounts' }]),
      'Investor Capital Accounts',
    );
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(payoutRows.length > 0 ? payoutRows : [{ Message: 'No payouts' }]),
      'Interest & Capital Payouts',
    );
    const firmSlug =
      selectedFirm === 'All' ? 'All-Firms' : selectedFirm.replace(/[^a-zA-Z0-9]+/g, '-');
    XLSX.writeFile(wb, `Investor-Partner-Capital-Ledger-${firmSlug}-${todayIso}.xlsx`);
  };

  return (
    <div className="space-y-6">
      {/* Header & Add Action */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Landmark className="h-4 w-4 text-[#0d6e5d]" />
              <h1 className="text-lg font-bold text-slate-900">
                Investor / Partner Capital &amp; Monthly Interest Ledger
              </h1>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Track working capital received from partners, family investors, or private lenders,
              record monthly interest payouts, and compare your net interest spread.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-[#0d6e5d]" />
              Export Investor Ledger (.xlsx)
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
              Add Investor / Partner Capital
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

        {/* Inline Add Investor Capital Form */}
        {showAddForm && (
          <form
            onSubmit={handleAddInvestor}
            className="rounded-xl border border-[#0d6e5d]/30 bg-slate-50/80 p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">
                Add New Investor / Partner Capital Account
              </h2>
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="rounded-md p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
              >
                <X className="h-4 w-4" />
              </button>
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
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Investor / Partner Name *
                </label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={investorName}
                  onChange={(e) => setInvestorName(e.target.value)}
                  placeholder="e.g. Rameshwarji Agarwal"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                <select
                  value={relationType}
                  onChange={(e) => setRelationType(e.target.value as InvestorRelationType)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                >
                  {RELATION_TYPES.map((rt) => (
                    <option key={rt} value={rt}>
                      {rt}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Capital Principal (INR) *
                </label>
                <input
                  type="number"
                  required
                  min={1000}
                  step="100"
                  value={principalAmount}
                  onChange={(e) => setPrincipalAmount(e.target.value)}
                  placeholder="e.g. 500000"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs font-semibold text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Simple Interest Rate *
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    required
                    min={0}
                    max={36}
                    step="0.05"
                    value={interestRate}
                    onChange={(e) => setInterestRate(e.target.value)}
                    className="w-24 rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs font-semibold text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                  />
                  <select
                    value={rateUnit}
                    onChange={(e) => setRateUnit(e.target.value as InvestorRateUnit)}
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                  >
                    <option value="Per Month">% Per Month</option>
                    <option value="Per Annum">% Per Annum</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Deposit Date
                </label>
                <input
                  type="date"
                  max={todayIso}
                  value={depositDate}
                  onChange={(e) => setDepositDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Mobile No</label>
                <input
                  type="text"
                  maxLength={20}
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value)}
                  placeholder="98220 XXXXX"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
                <input
                  type="text"
                  maxLength={50}
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Notes (Optional)
                </label>
                <input
                  type="text"
                  maxLength={180}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g. Monthly interest paid on 5th"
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
                {submitting ? 'Saving...' : 'Save Investor Account'}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* 4-Column Investor KPI & Net Interest Margin Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 rounded-xl border border-slate-200 bg-white">
        <div className="p-5">
          <div className="text-xs text-slate-500">Active Investor / Partner Capital</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {formatINR(metrics.activeCapital)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {filteredInvestors.filter((i) => i.status === 'Active').length} active accounts
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-500">Monthly Interest Outflow</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-amber-900">
            {formatINR(metrics.monthlyInterestOutflow)}
          </div>
          <div className="mt-1 text-xs text-slate-500">Fixed monthly simple interest payable</div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-500">Accrued Interest Due Today</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-red-700">
            {formatINR(metrics.accruedPayableToday)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Total paid till date: {formatINR(metrics.totalInvestorInterestPaid)}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-emerald-800">Net Interest Margin Spread</div>
          <div
            className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums ${
              metrics.netInterestSpread < 0 ? 'text-red-700' : 'text-emerald-800'
            }`}
          >
            {formatINR(metrics.netInterestSpread)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Earned {formatINR(metrics.borrowerInterestEarned)} − Paid{' '}
            {formatINR(metrics.totalInvestorInterestPaid)}
          </div>
        </div>
      </section>

      {/* Investor Accounts Table */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <h2 className="text-sm font-bold text-slate-900">
            Investor &amp; Partner Capital Accounts ({filteredInvestors.length})
          </h2>
          <span className="font-mono text-xs text-slate-500">Simple Interest Basis</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 font-medium text-slate-500">
                <th className="py-3 pl-6 pr-3">Investor / Firm</th>
                <th className="px-3 py-3 text-right">Active Capital</th>
                <th className="px-3 py-3 text-right">Rate &amp; Monthly</th>
                <th className="px-3 py-3 text-right">Accrued Today</th>
                <th className="px-3 py-3 text-right">Paid Till Date</th>
                <th className="py-3 pl-3 pr-6 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredInvestors.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-10 text-center text-slate-500">
                    No investor or partner capital accounts added yet.
                  </td>
                </tr>
              ) : (
                filteredInvestors.map((inv) => {
                  const live = computeInvestorLive(inv, nowMs);
                  return (
                    <tr key={inv.id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 pl-6 pr-3">
                        <div className="font-semibold text-slate-900">{inv.investorName}</div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {inv.firmName} · <span className="font-mono">{inv.accountNumber}</span> ·{' '}
                          {inv.relationType}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-400">
                          Deposited {formatIndianDate(inv.depositDate)} · Last paid{' '}
                          {formatIndianDate(inv.lastInterestPaidDate)}
                        </div>
                      </td>
                      <td className="px-3 py-3.5 text-right font-mono tabular-nums">
                        <div className="font-semibold text-slate-900">
                          {formatINR(inv.remainingPrincipal)}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          of {formatINR(inv.principalAmount)}
                        </div>
                      </td>
                      <td className="px-3 py-3.5 text-right font-mono tabular-nums">
                        <div className="font-medium text-slate-800">
                          {inv.interestRate}% {inv.rateUnit === 'Per Month' ? '/mo' : 'p.a.'}
                        </div>
                        <div className="text-[11px] text-amber-800">
                          {formatINR(live.monthlyInterestAmount)}/mo
                        </div>
                      </td>
                      <td className="px-3 py-3.5 text-right font-mono tabular-nums">
                        <div className="font-semibold text-red-700">
                          {formatINR(live.accruedInterestPayable)}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {live.daysElapsedSinceLastPayout} days
                        </div>
                      </td>
                      <td className="px-3 py-3.5 text-right font-mono tabular-nums text-emerald-800">
                        <div>{formatINR(inv.totalInterestPaid)}</div>
                        <div className="text-[11px] text-slate-400">
                          {inv.status === 'Returned' ? 'Returned in Full' : 'Active'}
                        </div>
                      </td>
                      <td className="py-3.5 pl-3 pr-6 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <a
                            href={formatTelHref(inv.mobile)}
                            title={`Call ${inv.investorName}`}
                            className="inline-flex items-center justify-center rounded-md border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-50"
                          >
                            <Phone className="h-3.5 w-3.5 text-[#0d6e5d]" />
                          </a>
                          {inv.status === 'Active' ? (
                            <button
                              type="button"
                              onClick={() => openPayoutModal(inv)}
                              className="inline-flex items-center gap-1 rounded-md bg-[#0d6e5d] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#0a574a]"
                            >
                              <IndianRupee className="h-3 w-3" />
                              Pay Interest / Return
                            </button>
                          ) : (
                            <span className="font-medium text-emerald-700">Closed</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Payout Voucher Register */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2">
            <HandCoins className="h-4 w-4 text-[#0d6e5d]" />
            <h2 className="text-sm font-bold text-slate-900">
              Investor Interest &amp; Capital Payout History ({filteredPayouts.length})
            </h2>
          </div>
          <span className="font-mono text-xs text-slate-500">WhatsApp Slip &amp; Undo</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 font-medium text-slate-500">
                <th className="py-3 pl-6 pr-3">Date &amp; Voucher</th>
                <th className="px-3 py-3">Investor &amp; Firm</th>
                <th className="px-3 py-3">Type &amp; Mode</th>
                <th className="px-3 py-3 text-right">Interest / Principal</th>
                <th className="py-3 pl-3 pr-6 text-right">Total &amp; Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredPayouts.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-6 py-8 text-center text-slate-500">
                    No investor interest payouts recorded yet.
                  </td>
                </tr>
              ) : (
                filteredPayouts.map((p) => {
                  const inv = investors.find((i) => i.id === p.investorId);
                  const waHref = buildWhatsAppUrl(
                    inv?.mobile || '',
                    buildInvestorPayoutWhatsAppText(p, businessName),
                  );
                  const isConfirming = confirmUndoId === p.id;
                  return (
                    <tr key={p.id} className="hover:bg-slate-50/70">
                      <td className="py-3 pl-6 pr-3 whitespace-nowrap">
                        <div className="font-medium text-slate-900">{formatIndianDate(p.date)}</div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {p.voucherNumber}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-semibold text-slate-900">{p.investorName}</div>
                        <div className="text-[11px] text-slate-500">
                          {p.firmName} · <span className="font-mono">{p.accountNumber}</span>
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-medium text-slate-800">
                          {p.kind} · {p.mode}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">{p.referenceId}</div>
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-[11px] text-slate-600">
                        <div>Int: {formatINR(p.interestPaid)}</div>
                        {p.principalReturned > 0 && (
                          <div>Prin: {formatINR(p.principalReturned)}</div>
                        )}
                      </td>
                      <td className="py-3 pl-3 pr-6 text-right whitespace-nowrap">
                        {isConfirming ? (
                          <div className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-red-50 px-2 py-1">
                            <span className="text-[11px] font-medium text-red-700">Undo?</span>
                            <button
                              type="button"
                              onClick={() => setConfirmUndoId(null)}
                              className="rounded px-1.5 py-0.5 text-[11px] text-slate-600 hover:bg-white"
                            >
                              No
                            </button>
                            <button
                              type="button"
                              disabled={undoBusyId === p.id}
                              onClick={() => handleUndoPayout(p)}
                              className="rounded bg-red-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-red-700"
                            >
                              {undoBusyId === p.id ? '...' : 'Yes'}
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-2">
                            <span className="font-mono font-semibold tabular-nums text-slate-900">
                              {formatINR(p.totalAmount)}
                            </span>
                            <a
                              href={waHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-md bg-[#16a34a] px-2 py-1 text-[11px] font-semibold text-white hover:bg-[#15803d]"
                            >
                              <MessageCircle className="h-3 w-3" />
                              WhatsApp
                            </a>
                            <button
                              type="button"
                              onClick={() => setConfirmUndoId(p.id)}
                              className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50"
                            >
                              <RotateCcw className="h-3 w-3" />
                              Undo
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

      {/* Record Investor Payout Modal */}
      {payingInvestor && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          onClick={() => setPayingInvestor(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-white shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Pay Investor Interest / Return Capital
                </h3>
                <p className="text-xs text-slate-500">
                  {payingInvestor.investorName} · Active Principal{' '}
                  <strong className="font-mono text-slate-800">
                    {formatINR(payingInvestor.remainingPrincipal)}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPayingInvestor(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleRecordPayout} className="p-5 space-y-4">
              <div className="grid grid-cols-3 gap-2">
                {(['Monthly Interest', 'Principal + Interest', 'Full Return'] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => handlePayoutKindChange(k)}
                    className={`rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors ${
                      payoutKind === k
                        ? 'border-[#0d6e5d] bg-emerald-50 text-[#0d6e5d]'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {k}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Interest Paid (INR)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="1"
                    required
                    value={payoutInterest}
                    onChange={(e) => setPayoutInterest(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs font-semibold text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                  />
                </div>

                {payoutKind !== 'Monthly Interest' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Principal Returned (INR)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={payingInvestor.remainingPrincipal}
                      step="1"
                      required={payoutKind === 'Full Return'}
                      disabled={payoutKind === 'Full Return'}
                      value={
                        payoutKind === 'Full Return'
                          ? String(payingInvestor.remainingPrincipal)
                          : payoutPrincipal
                      }
                      onChange={(e) => setPayoutPrincipal(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs font-semibold text-slate-900 focus:border-[#0d6e5d] focus:outline-none disabled:bg-slate-100"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Payment Mode
                  </label>
                  <select
                    value={payoutMode}
                    onChange={(e) => setPayoutMode(e.target.value as CollectionMode)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                  >
                    {PAYOUT_MODES.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Payout Date
                  </label>
                  <input
                    type="date"
                    max={todayIso}
                    value={payoutDate}
                    onChange={(e) => setPayoutDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    UTR / Cheque / Reference No
                  </label>
                  <input
                    type="text"
                    maxLength={48}
                    value={payoutRef}
                    onChange={(e) => setPayoutRef(e.target.value)}
                    placeholder="Optional — auto-generated if left blank"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Remarks (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={160}
                    value={payoutNote}
                    onChange={(e) => setPayoutNote(e.target.value)}
                    placeholder="e.g. Monthly interest for March"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={() => setPayingInvestor(null)}
                  className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#0d6e5d] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0a574a] disabled:opacity-60"
                >
                  {submitting ? 'Saving Payout...' : 'Confirm Investor Payout'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
