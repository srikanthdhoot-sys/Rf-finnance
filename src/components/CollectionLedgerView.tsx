import React, { useEffect, useMemo, useState } from 'react';
import {
  Download,
  FileSpreadsheet,
  Search,
  MessageCircle,
  Phone,
  ReceiptText,
  Calendar,
  Users,
  Building2,
  Banknote,
  TrendingUp,
  RotateCcw,
  Scale,
  Wallet,
  HandCoins,
  History,
} from 'lucide-react';
import type {
  CollectionMode,
  CollectionRecord,
  HandLoan,
  HandLoanPayment,
  OfficeCashbookEntry,
  ThreeWheelerLoan,
} from '../types/finance.ts';
import {
  buildWhatsAppReceiptText,
  buildWhatsAppUrl,
  formatINR,
  formatIndianDate,
  formatTelHref,
  mergeBackdatedLoanCollections,
} from '../lib/financeMath.ts';
import {
  exportCollectionsExcel,
  exportDailyCashSheetExcel,
  exportMonthlyProfitExcel,
  type DailyCashSheetEntry,
  type FirmProfitSummaryRow,
  type MonthlyProfitRow,
} from '../lib/excelExport.ts';
import { VoidReceiptModal, type VoidReceiptTarget } from './VoidReceiptModal.tsx';
import { CaTaxAccountantPanel } from './CaTaxAccountantPanel.tsx';
import { OfficeCashbookPanel } from './OfficeCashbookPanel.tsx';
import { HandLoansPanel } from './HandLoansPanel.tsx';
import { VoidHistoryPanel } from './VoidHistoryPanel.tsx';

export type LedgerSubTab =
  | 'cash-sheet'
  | 'cashbook'
  | 'hand-loans'
  | 'profit'
  | 'tax-ca'
  | 'register'
  | 'void-logs';

interface CollectionLedgerViewProps {
  uid: string;
  collections: CollectionRecord[];
  handLoans: HandLoan[];
  handLoanPayments: HandLoanPayment[];
  officeCashbook: OfficeCashbookEntry[];
  loans: ThreeWheelerLoan[];
  firms: string[];
  businessName: string;
  branchCity: string;
  registrationNo: string;
  supportPhone: string;
  upiHandle?: string;
  initialTab?: LedgerSubTab;
  onSelectReceipt: (record: CollectionRecord) => void;
  onOpenEodSummary: (firmName: string) => void;
  onDataChanged: () => void;
}

type DateRangePreset = 'today' | 'yesterday' | 'last7' | 'thisMonth' | 'range' | 'all';

function getLocalIsoDate(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-');
  if (!y || !m) return monthKey;
  const d = new Date(Number(y), Number(m) - 1, 1);
  if (Number.isNaN(d.getTime())) return monthKey;
  return new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric' }).format(d);
}

export const CollectionLedgerView: React.FC<CollectionLedgerViewProps> = ({
  uid,
  collections: rawCollections,
  handLoans,
  handLoanPayments,
  officeCashbook,
  loans,
  firms,
  businessName,
  branchCity,
  registrationNo,
  supportPhone,
  upiHandle,
  initialTab,
  onSelectReceipt,
  onOpenEodSummary,
  onDataChanged,
}) => {
  const [ledgerTab, setLedgerTab] = useState<LedgerSubTab>(initialTab ?? 'cash-sheet');
  const [selectedFirm, setSelectedFirm] = useState<string>('All');
  const [modeFilter, setModeFilter] = useState<'All' | CollectionMode>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [voidTarget, setVoidTarget] = useState<VoidReceiptTarget | null>(null);

  useEffect(() => {
    if (initialTab) {
      setLedgerTab(initialTab);
    }
  }, [initialTab]);

  // Daily Cash Sheet date filter state
  const todayIso = useMemo(() => getLocalIsoDate(0), []);
  const yesterdayIso = useMemo(() => getLocalIsoDate(-1), []);
  const last7Iso = useMemo(() => getLocalIsoDate(-6), []);
  const monthStartIso = useMemo(() => `${todayIso.slice(0, 7)}-01`, [todayIso]);

  // Ensure any back-dated loan EMIs are always reflected even from cached/restored portfolios
  const collections = useMemo(
    () => mergeBackdatedLoanCollections(loans, rawCollections, todayIso),
    [loans, rawCollections, todayIso],
  );

  const [datePreset, setDatePreset] = useState<DateRangePreset>('last7');
  const [fromDate, setFromDate] = useState<string>(last7Iso);
  const [toDate, setToDate] = useState<string>(todayIso);
  const [userPickedDatePreset, setUserPickedDatePreset] = useState<boolean>(false);

  // All Receipts Register date filter state
  const [regFromDate, setRegFromDate] = useState<string>('');
  const [regToDate, setRegToDate] = useState<string>('');

  const applyCashSheetPreset = (preset: Exclude<DateRangePreset, 'range'>) => {
    setUserPickedDatePreset(true);
    setDatePreset(preset);
    if (preset === 'today') {
      setFromDate(todayIso);
      setToDate(todayIso);
    } else if (preset === 'yesterday') {
      setFromDate(yesterdayIso);
      setToDate(yesterdayIso);
    } else if (preset === 'last7') {
      setFromDate(last7Iso);
      setToDate(todayIso);
    } else if (preset === 'thisMonth') {
      setFromDate(monthStartIso);
      setToDate(todayIso);
    } else {
      setFromDate('');
      setToDate('');
    }
  };

  // If the user has only older/back-dated receipts outside Last 7 Days, auto-show All Dates initially
  useEffect(() => {
    if (userPickedDatePreset || datePreset !== 'last7') return;
    const totalAvailable = collections.length + handLoanPayments.length;
    if (totalAvailable === 0) return;
    const hasRecent =
      collections.some((c) => {
        const d = c.date.slice(0, 10);
        return d >= last7Iso && d <= todayIso;
      }) ||
      handLoanPayments.some((p) => {
        const d = p.date.slice(0, 10);
        return d >= last7Iso && d <= todayIso;
      });
    if (!hasRecent) {
      setDatePreset('all');
      setFromDate('');
      setToDate('');
    }
  }, [collections, handLoanPayments, userPickedDatePreset, datePreset, last7Iso, todayIso]);

  const loanById = useMemo(() => {
    const map = new Map<string, ThreeWheelerLoan>();
    for (const l of loans) {
      map.set(l.id, l);
    }
    return map;
  }, [loans]);

  const allFirmOptions = useMemo(() => {
    const set = new Set<string>(firms);
    for (const l of loans) if (l.firmName) set.add(l.firmName);
    for (const c of collections) if (c.firmName) set.add(c.firmName);
    for (const h of handLoanPayments) if (h.firmName) set.add(h.firmName);
    return Array.from(set);
  }, [firms, loans, collections, handLoanPayments]);

  // Unified daily cash sheet entries (3W EMI + Hand Loan Payments)
  const cashSheetPeriodLabel = useMemo(() => {
    if (datePreset === 'today') return `Today (${formatIndianDate(todayIso)})`;
    if (datePreset === 'yesterday') return `Yesterday (${formatIndianDate(yesterdayIso)})`;
    if (datePreset === 'last7')
      return `Last 7 Days (${formatIndianDate(last7Iso)} – ${formatIndianDate(todayIso)})`;
    if (datePreset === 'thisMonth')
      return `This Month (${formatIndianDate(monthStartIso)} – ${formatIndianDate(todayIso)})`;
    if (datePreset === 'range') {
      if (fromDate && toDate) {
        return fromDate === toDate
          ? formatIndianDate(fromDate)
          : `${formatIndianDate(fromDate)} – ${formatIndianDate(toDate)}`;
      }
      if (fromDate) return `From ${formatIndianDate(fromDate)}`;
      if (toDate) return `Up to ${formatIndianDate(toDate)}`;
      return 'All Dates';
    }
    return 'All Dates';
  }, [datePreset, todayIso, yesterdayIso, last7Iso, monthStartIso, fromDate, toDate]);

  const cashSheetEntries = useMemo<DailyCashSheetEntry[]>(() => {
    const matchesDate = (isoTs: string) => {
      const day = isoTs.slice(0, 10);
      if (datePreset === 'all') return true;
      if (datePreset === 'today') return day === todayIso;
      if (datePreset === 'yesterday') return day === yesterdayIso;
      if (datePreset === 'thisMonth') return day >= monthStartIso && day <= todayIso;
      if (datePreset === 'range') {
        if (fromDate && day < fromDate) return false;
        if (toDate && day > toDate) return false;
        return true;
      }
      return day >= last7Iso && day <= todayIso;
    };

    const items: DailyCashSheetEntry[] = [];
    for (const c of collections) {
      if (selectedFirm !== 'All' && c.firmName !== selectedFirm) continue;
      if (!matchesDate(c.date)) continue;
      items.push({
        date: c.date,
        receiptNumber: c.receiptNumber,
        source: '3W EMI',
        firmName: c.firmName,
        borrowerName: c.borrowerName,
        accountRef: `${c.loanNumber} · ${c.rtoNumber}`,
        kind: c.kind,
        mode: c.mode,
        referenceId: c.referenceId,
        collectedBy: c.collectedBy || 'Office Counter',
        amount: c.totalAmount,
      });
    }
    for (const p of handLoanPayments) {
      if (selectedFirm !== 'All' && p.firmName !== selectedFirm) continue;
      if (!matchesDate(p.date)) continue;
      items.push({
        date: p.date,
        receiptNumber: p.receiptNumber,
        source: 'Hand Loan',
        firmName: p.firmName,
        borrowerName: p.borrowerName,
        accountRef: p.loanNumber,
        kind: p.kind,
        mode: p.mode,
        referenceId: p.referenceId,
        collectedBy: 'Office Desk (Hand Loan)',
        amount: p.totalAmount,
      });
    }
    return items.sort((a, b) => b.date.localeCompare(a.date));
  }, [
    collections,
    handLoanPayments,
    selectedFirm,
    datePreset,
    todayIso,
    yesterdayIso,
    last7Iso,
    monthStartIso,
    fromDate,
    toDate,
  ]);

  const cashSheetTotals = useMemo(() => {
    let total = 0;
    let cash = 0;
    let digital = 0;
    let cheque = 0;
    let emiTotal = 0;
    let handLoanTotal = 0;
    const customerKeys = new Set<string>();

    for (const e of cashSheetEntries) {
      total += e.amount;
      if (e.mode === 'Cash') cash += e.amount;
      else if (e.mode === 'Cheque') cheque += e.amount;
      else digital += e.amount;
      if (e.source === '3W EMI') emiTotal += e.amount;
      else handLoanTotal += e.amount;
      customerKeys.add(`${e.borrowerName.trim().toLowerCase()}|${e.accountRef}`);
    }

    return {
      total,
      cash,
      digital,
      cheque,
      emiTotal,
      handLoanTotal,
      uniqueCustomers: customerKeys.size,
    };
  }, [cashSheetEntries]);

  const firmWiseTally = useMemo(() => {
    const map = new Map<
      string,
      {
        firmName: string;
        receipts: number;
        cash: number;
        digital: number;
        cheque: number;
        emiTotal: number;
        handLoanTotal: number;
        grandTotal: number;
      }
    >();

    for (const firm of selectedFirm === 'All' ? allFirmOptions : [selectedFirm]) {
      map.set(firm, {
        firmName: firm,
        receipts: 0,
        cash: 0,
        digital: 0,
        cheque: 0,
        emiTotal: 0,
        handLoanTotal: 0,
        grandTotal: 0,
      });
    }

    for (const e of cashSheetEntries) {
      const row = map.get(e.firmName) ?? {
        firmName: e.firmName,
        receipts: 0,
        cash: 0,
        digital: 0,
        cheque: 0,
        emiTotal: 0,
        handLoanTotal: 0,
        grandTotal: 0,
      };
      row.receipts += 1;
      if (e.mode === 'Cash') row.cash += e.amount;
      else if (e.mode === 'Cheque') row.cheque += e.amount;
      else row.digital += e.amount;
      if (e.source === '3W EMI') row.emiTotal += e.amount;
      else row.handLoanTotal += e.amount;
      row.grandTotal += e.amount;
      map.set(e.firmName, row);
    }

    return Array.from(map.values()).sort((a, b) => b.grandTotal - a.grandTotal);
  }, [cashSheetEntries, allFirmOptions, selectedFirm]);

  const agentWiseTally = useMemo(() => {
    const map = new Map<
      string,
      {
        agentName: string;
        receipts: number;
        cash: number;
        digital: number;
        cheque: number;
        grandTotal: number;
      }
    >();

    for (const e of cashSheetEntries) {
      const agent = e.collectedBy || 'Office Counter';
      const row = map.get(agent) ?? {
        agentName: agent,
        receipts: 0,
        cash: 0,
        digital: 0,
        cheque: 0,
        grandTotal: 0,
      };
      row.receipts += 1;
      if (e.mode === 'Cash') row.cash += e.amount;
      else if (e.mode === 'Cheque') row.cheque += e.amount;
      else row.digital += e.amount;
      row.grandTotal += e.amount;
      map.set(agent, row);
    }

    return Array.from(map.values()).sort(
      (a, b) => b.cash - a.cash || b.grandTotal - a.grandTotal,
    );
  }, [cashSheetEntries]);

  // Monthly Firm-Wise Profit & Interest Report data
  const monthlyProfitRows = useMemo<MonthlyProfitRow[]>(() => {
    const map = new Map<string, MonthlyProfitRow>();
    const ensureMonth = (monthKey: string): MonthlyProfitRow => {
      let row = map.get(monthKey);
      if (!row) {
        row = {
          monthKey,
          monthLabel: formatMonthLabel(monthKey),
          disbursed3w: 0,
          disbursedHandLoan: 0,
          emiInterestEarned: 0,
          handLoanInterestEarned: 0,
          lateFeesEarned: 0,
          totalInterestIncome: 0,
          totalCollected: 0,
          receiptCount: 0,
        };
        map.set(monthKey, row);
      }
      return row;
    };

    for (const l of loans) {
      if (selectedFirm !== 'All' && l.firmName !== selectedFirm) continue;
      const mk = (l.disbursementDate || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(mk)) {
        ensureMonth(mk).disbursed3w += l.principalAmount;
      }
    }

    for (const hl of handLoans) {
      if (selectedFirm !== 'All' && hl.firmName !== selectedFirm) continue;
      const mk = (hl.disbursementDate || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(mk)) {
        ensureMonth(mk).disbursedHandLoan += hl.principalAmount;
      }
    }

    for (const c of collections) {
      if (selectedFirm !== 'All' && c.firmName !== selectedFirm) continue;
      const mk = (c.date || '').slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(mk)) continue;
      const row = ensureMonth(mk);
      row.emiInterestEarned += c.interestComponent;
      row.lateFeesEarned += c.lateFeePaid;
      row.totalInterestIncome += c.interestComponent + c.lateFeePaid;
      row.totalCollected += c.totalAmount;
      row.receiptCount += 1;
    }

    for (const p of handLoanPayments) {
      if (selectedFirm !== 'All' && p.firmName !== selectedFirm) continue;
      const mk = (p.date || '').slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(mk)) continue;
      const row = ensureMonth(mk);
      row.handLoanInterestEarned += p.interestPaid;
      row.totalInterestIncome += p.interestPaid;
      row.totalCollected += p.totalAmount;
      row.receiptCount += 1;
    }

    return Array.from(map.values()).sort((a, b) => b.monthKey.localeCompare(a.monthKey));
  }, [loans, handLoans, collections, handLoanPayments, selectedFirm]);

  const firmProfitSummary = useMemo<FirmProfitSummaryRow[]>(() => {
    const targetFirms = selectedFirm === 'All' ? allFirmOptions : [selectedFirm];
    return targetFirms.map((firm) => {
      const fLoans = loans.filter((l) => l.firmName === firm);
      const fHandLoans = handLoans.filter((h) => h.firmName === firm);
      const fCols = collections.filter((c) => c.firmName === firm);
      const fHlPays = handLoanPayments.filter((p) => p.firmName === firm);

      const totalDisbursed =
        fLoans.reduce((s, l) => s + l.principalAmount, 0) +
        fHandLoans.reduce((s, h) => s + h.principalAmount, 0);
      const totalScheduledPayable = fLoans.reduce((s, l) => s + l.totalPayable, 0);
      const totalCollected =
        fLoans.reduce((s, l) => s + l.totalCollected, 0) +
        fHlPays.reduce((s, p) => s + p.totalAmount, 0);

      // Earned interest from recorded EMI receipts + hand loan interest collected
      const emiInterestFromReceipts = fCols.reduce((s, c) => s + c.interestComponent, 0);
      const lateFeesEarned = fCols.reduce((s, c) => s + c.lateFeePaid, 0);
      const handLoanInterestEarned = fHandLoans.reduce((s, h) => s + h.totalInterestPaid, 0);
      // Estimate earned interest on historical EMIs already paid before app start if receipts < collected
      const estimatedBookEmiInterest = fLoans.reduce((s, l) => {
        const ratio = l.totalPayable > 0 ? l.totalInterest / l.totalPayable : 0;
        return s + Math.round(l.totalCollected * ratio);
      }, 0);
      const emiInterestEarned = Math.max(emiInterestFromReceipts, estimatedBookEmiInterest);
      const totalInterestIncome = emiInterestEarned + handLoanInterestEarned + lateFeesEarned;

      const total3wCollected = fLoans.reduce((s, l) => s + l.totalCollected, 0);
      const collectionPercent =
        totalScheduledPayable > 0
          ? Math.min(100, (total3wCollected / totalScheduledPayable) * 100)
          : 0;

      return {
        firmName: firm,
        loanCount: fLoans.length,
        totalDisbursed,
        totalScheduledPayable,
        totalCollected,
        emiInterestEarned,
        handLoanInterestEarned,
        lateFeesEarned,
        totalInterestIncome,
        collectionPercent,
      };
    });
  }, [loans, handLoans, collections, handLoanPayments, allFirmOptions, selectedFirm]);

  const profitTotals = useMemo(() => {
    const totalDisbursed = firmProfitSummary.reduce((s, f) => s + f.totalDisbursed, 0);
    const totalInterest = firmProfitSummary.reduce((s, f) => s + f.totalInterestIncome, 0);
    const totalCollected = firmProfitSummary.reduce((s, f) => s + f.totalCollected, 0);
    const totalScheduled = firmProfitSummary.reduce((s, f) => s + f.totalScheduledPayable, 0);
    const total3wCollected = loans
      .filter((l) => selectedFirm === 'All' || l.firmName === selectedFirm)
      .reduce((s, l) => s + l.totalCollected, 0);
    const avgCollectionPct =
      totalScheduled > 0 ? Math.min(100, (total3wCollected / totalScheduled) * 100) : 0;

    return { totalDisbursed, totalInterest, totalCollected, avgCollectionPct };
  }, [firmProfitSummary, loans, selectedFirm]);

  // All Receipts Register filtered list
  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return collections
      .filter((c) => {
        if (selectedFirm !== 'All' && c.firmName !== selectedFirm) return false;
        if (modeFilter !== 'All' && c.mode !== modeFilter) return false;
        const day = c.date.slice(0, 10);
        if (regFromDate && day < regFromDate) return false;
        if (regToDate && day > regToDate) return false;
        if (!q) return true;
        return (
          c.receiptNumber.toLowerCase().includes(q) ||
          c.borrowerName.toLowerCase().includes(q) ||
          c.firmName.toLowerCase().includes(q) ||
          c.rtoNumber.toLowerCase().includes(q) ||
          c.loanNumber.toLowerCase().includes(q) ||
          c.referenceId.toLowerCase().includes(q) ||
          c.collectedBy.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [collections, selectedFirm, modeFilter, regFromDate, regToDate, searchQuery]);

  const regPeriodLabel = useMemo(() => {
    if (regFromDate && regToDate) {
      return regFromDate === regToDate
        ? formatIndianDate(regFromDate)
        : `${formatIndianDate(regFromDate)} – ${formatIndianDate(regToDate)}`;
    }
    if (regFromDate) return `From ${formatIndianDate(regFromDate)}`;
    if (regToDate) return `Up to ${formatIndianDate(regToDate)}`;
    return 'All Dates';
  }, [regFromDate, regToDate]);

  const totals = useMemo(() => {
    const uniqueLoanIds = new Set<string>();
    const res = filtered.reduce(
      (acc, c) => {
        uniqueLoanIds.add(c.loanId || c.borrowerName.trim().toLowerCase());
        return {
          total: acc.total + c.totalAmount,
          upiAndBank:
            acc.upiAndBank + (c.mode !== 'Cash' && c.mode !== 'Cheque' ? c.totalAmount : 0),
          cash: acc.cash + (c.mode === 'Cash' ? c.totalAmount : 0),
        };
      },
      { total: 0, upiAndBank: 0, cash: 0 },
    );
    return { ...res, uniqueCustomers: uniqueLoanIds.size };
  }, [filtered]);

  const handleExportCsv = () => {
    const csvCell = (raw: string | number): string => {
      const str = String(raw ?? '');
      const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
      return `"${neutralized.replace(/"/g, '""')}"`;
    };
    const header = [
      'Date',
      'Receipt No',
      'Firm Name',
      'Borrower',
      'Loan No',
      'RTO Number',
      'Type',
      'Mode',
      'UTR / Ref',
      'Amount (INR)',
      'Late Fee (INR)',
      'Balance After (INR)',
      'Collected By',
    ];
    const rows = [
      header.map(csvCell).join(','),
      ...filtered.map((c) =>
        [
          csvCell(c.date.slice(0, 10)),
          csvCell(c.receiptNumber),
          csvCell(c.firmName),
          csvCell(c.borrowerName),
          csvCell(c.loanNumber),
          csvCell(c.rtoNumber),
          csvCell(c.kind),
          csvCell(c.mode),
          csvCell(c.referenceId),
          c.totalAmount,
          c.lateFeePaid,
          c.balanceAfter,
          csvCell(c.collectedBy),
        ].join(','),
      ),
    ];
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Rameshwari-Financiers-Collections.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Top Mode Switcher + Firm Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-4">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setLedgerTab('cash-sheet')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              ledgerTab === 'cash-sheet'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Banknote className="h-3.5 w-3.5 text-[#0d6e5d]" />
            Daily Cash Sheet
          </button>
          <button
            type="button"
            onClick={() => setLedgerTab('cashbook')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              ledgerTab === 'cashbook'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Wallet className="h-3.5 w-3.5 text-[#0d6e5d]" />
            Office Cashbook &amp; Expenses ({officeCashbook.length})
          </button>
          <button
            type="button"
            onClick={() => setLedgerTab('hand-loans')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              ledgerTab === 'hand-loans'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <HandCoins className="h-3.5 w-3.5 text-[#0d6e5d]" />
            Hand Loans ({handLoans.length})
          </button>
          <button
            type="button"
            onClick={() => setLedgerTab('profit')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              ledgerTab === 'profit'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <TrendingUp className="h-3.5 w-3.5 text-[#0d6e5d]" />
            Monthly Profit & Interest
          </button>
          <button
            type="button"
            onClick={() => setLedgerTab('tax-ca')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              ledgerTab === 'tax-ca'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Scale className="h-3.5 w-3.5 text-[#0d6e5d]" />
            CA / Tax Export
          </button>
          <button
            type="button"
            onClick={() => setLedgerTab('register')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              ledgerTab === 'register'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ReceiptText className="h-3.5 w-3.5 text-[#0d6e5d]" />
            All Receipts ({collections.length})
          </button>
          <button
            type="button"
            onClick={() => setLedgerTab('void-logs')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              ledgerTab === 'void-logs'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <History className="h-3.5 w-3.5 text-[#0d6e5d]" />
            Void History
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter collections by firm"
            value={selectedFirm}
            onChange={(e) => setSelectedFirm(e.target.value)}
            className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-[#0d6e5d] focus:outline-none"
          >
            <option value="All">All Firms ({allFirmOptions.length})</option>
            {allFirmOptions.map((firm) => (
              <option key={firm} value={firm}>
                {firm}
              </option>
            ))}
          </select>

          {ledgerTab === 'cash-sheet' && (
            <>
              <button
                type="button"
                onClick={() => onOpenEodSummary(selectedFirm)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#16a34a] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#15803d] whitespace-nowrap shrink-0"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                Owner EOD WhatsApp
              </button>
              <button
                type="button"
                onClick={() =>
                  exportDailyCashSheetExcel({
                    entries: cashSheetEntries,
                    periodLabel: cashSheetPeriodLabel,
                    selectedFirm,
                    businessName,
                  })
                }
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#0d6e5d] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0a574a] whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Export Closing Sheet (.xlsx)
              </button>
            </>
          )}

          {ledgerTab === 'profit' && (
            <button
              type="button"
              onClick={() =>
                exportMonthlyProfitExcel({
                  monthlyRows: monthlyProfitRows,
                  firmSummaryRows: firmProfitSummary,
                  selectedFirm,
                  businessName,
                })
              }
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#0d6e5d] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0a574a] whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Export Profit Report (.xlsx)
            </button>
          )}
        </div>
      </div>

      {ledgerTab === 'cashbook' ? (
        <OfficeCashbookPanel
          uid={uid}
          businessName={businessName}
          firms={allFirmOptions}
          selectedFirm={selectedFirm}
          collections={collections}
          handLoanPayments={handLoanPayments}
          officeCashbook={officeCashbook}
          onDataChanged={onDataChanged}
        />
      ) : ledgerTab === 'hand-loans' ? (
        <HandLoansPanel
          uid={uid}
          businessName={businessName}
          upiHandle={upiHandle}
          firms={allFirmOptions}
          selectedFirm={selectedFirm}
          handLoans={handLoans}
          handLoanPayments={handLoanPayments}
          onDataChanged={onDataChanged}
        />
      ) : ledgerTab === 'void-logs' ? (
        <VoidHistoryPanel uid={uid} selectedFirm={selectedFirm} />
      ) : ledgerTab === 'tax-ca' ? (
        <CaTaxAccountantPanel
          businessName={businessName}
          branchCity={branchCity}
          registrationNo={registrationNo}
          supportPhone={supportPhone}
          firms={allFirmOptions}
          selectedFirm={selectedFirm}
          loans={loans}
          collections={collections}
          handLoans={handLoans}
          handLoanPayments={handLoanPayments}
          officeCashbook={officeCashbook}
        />
      ) : ledgerTab === 'cash-sheet' ? (
        <>
          {/* Date Selector Bar */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-lg font-bold text-slate-900">
                  Daily Cash Sheet & Office Closing Tally
                </h1>
                <p className="mt-0.5 text-xs text-slate-500">
                  Cash vs. UPI/Bank totals grouped by firm and field agent · Period:{' '}
                  <strong className="text-slate-800">{cashSheetPeriodLabel}</strong>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
                  {(
                    [
                      { id: 'today', label: 'Today' },
                      { id: 'yesterday', label: 'Yesterday' },
                      { id: 'last7', label: 'Last 7 Days' },
                      { id: 'thisMonth', label: 'This Month' },
                      { id: 'all', label: 'All Dates' },
                    ] as const
                  ).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => applyCashSheetPreset(p.id)}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                        datePreset === p.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="relative flex items-center">
                    <Calendar className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
                    <input
                      type="date"
                      aria-label="From date"
                      max={toDate || todayIso}
                      value={fromDate}
                      onChange={(e) => {
                        setUserPickedDatePreset(true);
                        setFromDate(e.target.value);
                        setDatePreset('range');
                      }}
                      className={`min-h-[34px] rounded-lg border pl-8 pr-2 py-1 font-mono text-xs focus:border-[#0d6e5d] focus:outline-none ${
                        datePreset === 'range' && fromDate
                          ? 'border-[#0d6e5d] bg-emerald-50/40 font-semibold text-slate-900'
                          : 'border-slate-300 bg-white text-slate-700'
                      }`}
                    />
                  </div>
                  <span className="text-xs text-slate-400">to</span>
                  <div className="relative flex items-center">
                    <Calendar className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
                    <input
                      type="date"
                      aria-label="To date"
                      min={fromDate || undefined}
                      max={todayIso}
                      value={toDate}
                      onChange={(e) => {
                        setUserPickedDatePreset(true);
                        setToDate(e.target.value);
                        setDatePreset('range');
                      }}
                      className={`min-h-[34px] rounded-lg border pl-8 pr-2 py-1 font-mono text-xs focus:border-[#0d6e5d] focus:outline-none ${
                        datePreset === 'range' && toDate
                          ? 'border-[#0d6e5d] bg-emerald-50/40 font-semibold text-slate-900'
                          : 'border-slate-300 bg-white text-slate-700'
                      }`}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* 4-Column End-of-Day Summary */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 rounded-lg border border-slate-200 bg-slate-50/50">
              <div className="p-4">
                <div className="text-xs text-slate-500">Total Collection</div>
                <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                  {formatINR(cashSheetTotals.total)}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {cashSheetEntries.length} receipt{cashSheetEntries.length === 1 ? '' : 's'} ·{' '}
                  {cashSheetTotals.uniqueCustomers} customer
                  {cashSheetTotals.uniqueCustomers === 1 ? '' : 's'}
                </div>
              </div>
              <div className="p-4">
                <div className="text-xs font-medium text-amber-800">Cash in Hand (Office Tally)</div>
                <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-amber-900">
                  {formatINR(cashSheetTotals.cash)}
                </div>
                <div className="mt-1 text-xs text-slate-500">Physical cash from agents & counter</div>
              </div>
              <div className="p-4">
                <div className="text-xs text-slate-500">Digital (UPI / IMPS / e-NACH)</div>
                <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-emerald-800">
                  {formatINR(cashSheetTotals.digital)}
                </div>
                <div className="mt-1 text-xs text-slate-500">Direct firm bank credits</div>
              </div>
              <div className="p-4">
                <div className="text-xs text-slate-500">Cheque / Clearing</div>
                <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                  {formatINR(cashSheetTotals.cheque)}
                </div>
                <div className="mt-1 text-xs text-slate-500">Pending or cleared cheques</div>
              </div>
            </div>
          </section>

          {/* Firm-Wise Tally + Agent-Wise Cash Sheet Side-by-Side */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <section className="lg:col-span-7 rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                <div className="flex items-center gap-2">
                  <Building2 className="h-4 w-4 text-[#0d6e5d]" />
                  <h2 className="text-sm font-bold text-slate-900">Firm-Wise Closing Summary</h2>
                </div>
                <span className="font-mono text-xs text-slate-500">
                  {firmWiseTally.length} firms
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 font-medium text-slate-500">
                      <th className="py-2.5 pl-5 pr-3">Firm Name</th>
                      <th className="px-3 py-2.5 text-right">Receipts</th>
                      <th className="px-3 py-2.5 text-right">Cash</th>
                      <th className="px-3 py-2.5 text-right">UPI / Bank</th>
                      <th className="py-2.5 pl-3 pr-5 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {firmWiseTally.map((row) => (
                      <tr key={row.firmName} className="hover:bg-slate-50/60">
                        <td className="py-3 pl-5 pr-3">
                          <div className="font-semibold text-slate-900">{row.firmName}</div>
                          {row.handLoanTotal > 0 && (
                            <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                              3W {formatINR(row.emiTotal)} · Hand Loan {formatINR(row.handLoanTotal)}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-600">
                          {row.receipts}
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums font-medium text-amber-800">
                          {formatINR(row.cash)}
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums text-emerald-800">
                          {formatINR(row.digital)}
                        </td>
                        <td className="py-3 pl-3 pr-5 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatINR(row.grandTotal)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-slate-200 bg-slate-50 font-mono text-xs font-semibold tabular-nums text-slate-900">
                      <td className="py-3 pl-5 pr-3 font-sans">Grand Total</td>
                      <td className="px-3 py-3 text-right">{cashSheetEntries.length}</td>
                      <td className="px-3 py-3 text-right text-amber-900">
                        {formatINR(cashSheetTotals.cash)}
                      </td>
                      <td className="px-3 py-3 text-right text-emerald-800">
                        {formatINR(cashSheetTotals.digital)}
                      </td>
                      <td className="py-3 pl-3 pr-5 text-right">
                        {formatINR(cashSheetTotals.total)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </section>

            <section className="lg:col-span-5 rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-[#0d6e5d]" />
                  <h2 className="text-sm font-bold text-slate-900">Agent-Wise Cash Tally</h2>
                </div>
                <span className="font-mono text-xs text-slate-500">
                  {agentWiseTally.length} collectors
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 font-medium text-slate-500">
                      <th className="py-2.5 pl-5 pr-3">Agent / Counter</th>
                      <th className="px-2 py-2.5 text-right">Cash Due</th>
                      <th className="px-2 py-2.5 text-right">Digital</th>
                      <th className="py-2.5 pl-2 pr-5 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {agentWiseTally.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-5 py-8 text-center text-slate-500">
                          No collections in this period.
                        </td>
                      </tr>
                    ) : (
                      agentWiseTally.map((row) => (
                        <tr key={row.agentName} className="hover:bg-slate-50/60">
                          <td className="py-3 pl-5 pr-3">
                            <div className="font-semibold text-slate-900">{row.agentName}</div>
                            <div className="mt-0.5 text-[11px] text-slate-500">
                              {row.receipts} receipt{row.receipts === 1 ? '' : 's'}
                            </div>
                          </td>
                          <td className="px-2 py-3 text-right font-mono tabular-nums font-semibold text-amber-800">
                            {formatINR(row.cash)}
                          </td>
                          <td className="px-2 py-3 text-right font-mono tabular-nums text-emerald-800">
                            {formatINR(row.digital)}
                          </td>
                          <td className="py-3 pl-2 pr-5 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {formatINR(row.grandTotal)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          {/* Period Transactions List */}
          <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 sm:px-6 py-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Customers Who Paid ({cashSheetTotals.uniqueCustomers} customer
                  {cashSheetTotals.uniqueCustomers === 1 ? '' : 's'} · {cashSheetEntries.length}{' '}
                  receipt{cashSheetEntries.length === 1 ? '' : 's'})
                </h2>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  All EMI payments received in the selected date range
                </p>
              </div>
              <span className="font-mono text-xs text-slate-600">{cashSheetPeriodLabel}</span>
            </div>

            {/* Mobile Card List for Customers Who Paid */}
            <div className="divide-y divide-slate-100 md:hidden">
              {cashSheetEntries.length === 0 ? (
                <div className="px-5 py-10 text-center text-xs text-slate-500 space-y-2.5">
                  <div>No EMI collections recorded for {cashSheetPeriodLabel}.</div>
                  {datePreset !== 'all' && collections.length + handLoanPayments.length > 0 && (
                    <button
                      type="button"
                      onClick={() => applyCashSheetPreset('all')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#0d6e5d] bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-900"
                    >
                      Show All Dates ({collections.length + handLoanPayments.length} receipts)
                    </button>
                  )}
                </div>
              ) : (
                cashSheetEntries.map((entry) => {
                  const matchingCol = collections.find(
                    (c) => c.receiptNumber === entry.receiptNumber,
                  );
                  return (
                    <div
                      key={`mobile-${entry.source}-${entry.receiptNumber}`}
                      className="p-4 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-900 truncate">
                            {entry.borrowerName}
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500 truncate">
                            {entry.firmName} · <span className="font-mono">{entry.accountRef}</span>
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                            {formatIndianDate(entry.date)} · {entry.source} · {entry.mode}
                          </div>
                        </div>
                        <div className="text-right shrink-0 font-mono tabular-nums">
                          <div className="text-sm font-bold text-emerald-800">
                            {formatINR(entry.amount)}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {entry.collectedBy}
                          </div>
                        </div>
                      </div>
                      {matchingCol && (
                        <div className="flex items-center gap-2 pt-0.5">
                          <button
                            type="button"
                            onClick={() => onSelectReceipt(matchingCol)}
                            className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-800"
                          >
                            <ReceiptText className="h-3.5 w-3.5 text-[#0d6e5d]" />
                            View Receipt
                          </button>
                          {!matchingCol.id.startsWith('backdate-emi-') &&
                            loanById.has(matchingCol.loanId) && (
                              <button
                                type="button"
                                onClick={() => {
                                  const matchedLoan = loanById.get(matchingCol.loanId);
                                  if (!matchedLoan) return;
                                  setVoidTarget({
                                    type: 'emi',
                                    id: matchingCol.id,
                                    receiptNumber: matchingCol.receiptNumber,
                                    borrowerName: matchingCol.borrowerName,
                                    amount: matchingCol.totalAmount,
                                    date: matchingCol.date,
                                    kind: matchingCol.kind,
                                    loan: matchedLoan,
                                    collectionRecord: matchingCol,
                                  });
                                }}
                                className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg border border-red-200 bg-red-50/50 px-3 text-xs font-medium text-red-700"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                Void
                              </button>
                            )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 font-medium text-slate-500">
                    <th className="py-2.5 pl-6 pr-3">Date & Receipt</th>
                    <th className="px-3 py-2.5">Customer & Firm</th>
                    <th className="px-3 py-2.5">Category & Mode</th>
                    <th className="px-3 py-2.5">Collected By</th>
                    <th className="py-2.5 pl-3 pr-6 text-right">Amount / Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cashSheetEntries.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-6 py-10 text-center text-slate-500">
                        <div>No EMI collections recorded for {cashSheetPeriodLabel}.</div>
                        {datePreset !== 'all' && collections.length + handLoanPayments.length > 0 && (
                          <button
                            type="button"
                            onClick={() => applyCashSheetPreset('all')}
                            className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg border border-[#0d6e5d] bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100"
                          >
                            Show All Dates ({collections.length + handLoanPayments.length} receipts)
                          </button>
                        )}
                      </td>
                    </tr>
                  ) : (
                    cashSheetEntries.map((entry) => {
                      const matchingCol = collections.find(
                        (c) => c.receiptNumber === entry.receiptNumber,
                      );
                      return (
                        <tr
                          key={`${entry.source}-${entry.receiptNumber}`}
                          className="hover:bg-slate-50/70"
                        >
                          <td className="py-3 pl-6 pr-3 whitespace-nowrap">
                            <div className="font-medium text-slate-900">
                              {formatIndianDate(entry.date)}
                            </div>
                            <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                              {entry.receiptNumber}
                            </div>
                          </td>
                          <td className="px-3 py-3">
                            <div className="font-medium text-slate-900">{entry.borrowerName}</div>
                            <div className="mt-0.5 text-slate-500">
                              {entry.firmName} ·{' '}
                              <span className="font-mono">{entry.accountRef}</span>
                            </div>
                          </td>
                          <td className="px-3 py-3">
                            <div className="font-medium text-slate-800">
                              {entry.source} · {entry.mode}
                            </div>
                            <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                              {entry.kind} · {entry.referenceId}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-slate-700">{entry.collectedBy}</td>
                          <td className="py-3 pl-3 pr-6 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-2">
                              <span className="font-mono font-semibold tabular-nums text-emerald-800">
                                {formatINR(entry.amount)}
                              </span>
                              {matchingCol && (
                                <button
                                  type="button"
                                  onClick={() => onSelectReceipt(matchingCol)}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  <ReceiptText className="h-3 w-3 text-[#0d6e5d]" />
                                  Receipt
                                </button>
                              )}
                              {matchingCol &&
                                !matchingCol.id.startsWith('backdate-emi-') &&
                                loanById.has(matchingCol.loanId) && (
                                  <button
                                    type="button"
                                    title="Void / Undo this receipt entry"
                                    onClick={() => {
                                      const matchedLoan = loanById.get(matchingCol.loanId);
                                      if (!matchedLoan) return;
                                      setVoidTarget({
                                        type: 'emi',
                                        id: matchingCol.id,
                                        receiptNumber: matchingCol.receiptNumber,
                                        borrowerName: matchingCol.borrowerName,
                                        amount: matchingCol.totalAmount,
                                        date: matchingCol.date,
                                        kind: matchingCol.kind,
                                        loan: matchedLoan,
                                        collectionRecord: matchingCol,
                                      });
                                    }}
                                    className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50"
                                  >
                                    <RotateCcw className="h-3 w-3" />
                                    Void
                                  </button>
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
        </>
      ) : ledgerTab === 'profit' ? (
        <>
          {/* Monthly Profit & Interest Summary Strip */}
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 rounded-xl border border-slate-200 bg-white">
            <div className="p-5">
              <div className="text-xs text-slate-500">Total Principal Disbursed</div>
              <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                {formatINR(profitTotals.totalDisbursed)}
              </div>
              <div className="mt-1 text-xs text-slate-500">3-Wheeler Auto Finance principal</div>
            </div>
            <div className="p-5">
              <div className="text-xs font-medium text-emerald-800">Total Interest & Fee Income</div>
              <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-emerald-800">
                {formatINR(profitTotals.totalInterest)}
              </div>
              <div className="mt-1 text-xs text-slate-500">3W Simple Interest + Late Fees</div>
            </div>
            <div className="p-5">
              <div className="text-xs text-slate-500">Total Collections Received</div>
              <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                {formatINR(profitTotals.totalCollected)}
              </div>
              <div className="mt-1 text-xs text-slate-500">All posted EMI receipts</div>
            </div>
            <div className="p-5">
              <div className="text-xs text-slate-500">Overall 3W Collection %</div>
              <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                {profitTotals.avgCollectionPct.toFixed(1)}%
              </div>
              <div className="mt-1 text-xs text-slate-500">Collected vs. total agreement value</div>
            </div>
          </section>

          {/* Firm-Wise Profit & Collection Ratio Table */}
          <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-6 py-4">
              <div>
                <h1 className="text-base font-bold text-slate-900">
                  Firm-Wise Profit, Interest & Collection Performance
                </h1>
                <p className="mt-0.5 text-xs text-slate-500">
                  Disbursement, interest earned (3W EMI + Late Fees), and recovery % by firm.
                </p>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 font-medium text-slate-500">
                    <th className="py-3 pl-6 pr-3">Firm Name</th>
                    <th className="px-3 py-3 text-right">3W Loans</th>
                    <th className="px-3 py-3 text-right">Disbursed</th>
                    <th className="px-3 py-3 text-right">3W Interest</th>
                    <th className="px-3 py-3 text-right">Total Interest</th>
                    <th className="px-3 py-3 text-right">Collected</th>
                    <th className="py-3 pl-3 pr-6 text-right">Collection %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {firmProfitSummary.map((row) => (
                    <tr key={row.firmName} className="hover:bg-slate-50/70">
                      <td className="py-3 pl-6 pr-3 font-semibold text-slate-900">
                        {row.firmName}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-600">
                        {row.loanCount}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-900">
                        {formatINR(row.totalDisbursed)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700">
                        {formatINR(row.emiInterestEarned)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums font-semibold text-emerald-800">
                        {formatINR(row.totalInterestIncome)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums font-medium text-slate-900">
                        {formatINR(row.totalCollected)}
                      </td>
                      <td className="py-3 pl-3 pr-6 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {row.collectionPercent.toFixed(1)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Month-by-Month Profit & Disbursement Ledger */}
          <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-6 py-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Month-by-Month Disbursement & Interest Earned
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Tracks posted receipts and loan disbursements by calendar month.
                </p>
              </div>
              <span className="font-mono text-xs text-slate-500">
                {monthlyProfitRows.length} months
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 font-medium text-slate-500">
                    <th className="py-3 pl-6 pr-3">Month</th>
                    <th className="px-3 py-3 text-right">3W Disbursed</th>
                    <th className="px-3 py-3 text-right">3W Interest Recd</th>
                    <th className="px-3 py-3 text-right">Late Fees</th>
                    <th className="px-3 py-3 text-right">Total Interest</th>
                    <th className="py-3 pl-3 pr-6 text-right">Total Collected</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {monthlyProfitRows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-6 py-10 text-center text-slate-500">
                        No monthly records found for this selection.
                      </td>
                    </tr>
                  ) : (
                    monthlyProfitRows.map((m) => (
                      <tr key={m.monthKey} className="hover:bg-slate-50/70">
                        <td className="py-3 pl-6 pr-3 font-semibold text-slate-900 whitespace-nowrap">
                          {m.monthLabel}
                          <span className="ml-2 font-mono text-[11px] font-normal text-slate-400">
                            ({m.receiptCount})
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-800">
                          {formatINR(m.disbursed3w)}
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700">
                          {formatINR(m.emiInterestEarned)}
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums text-amber-800">
                          {formatINR(m.lateFeesEarned)}
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums font-semibold text-emerald-800">
                          {formatINR(m.totalInterestIncome)}
                        </td>
                        <td className="py-3 pl-3 pr-6 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatINR(m.totalCollected)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : (
        <>
          <section className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 rounded-xl border border-slate-200 bg-white">
            <div className="p-5">
              <div className="text-xs text-slate-500">Total Collections Shown</div>
              <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                {formatINR(totals.total)}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                {totals.uniqueCustomers} customer{totals.uniqueCustomers === 1 ? '' : 's'} paid ·{' '}
                {filtered.length} receipt{filtered.length === 1 ? '' : 's'}
              </div>
            </div>
            <div className="p-5">
              <div className="text-xs text-slate-500">Digital (UPI / IMPS / e-NACH)</div>
              <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-emerald-800">
                {formatINR(totals.upiAndBank)}
              </div>
              <div className="mt-1 text-xs text-slate-500">Direct bank settlement</div>
            </div>
            <div className="p-5">
              <div className="text-xs text-slate-500">Field Cash Collections</div>
              <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                {formatINR(totals.cash)}
              </div>
              <div className="mt-1 text-xs text-slate-500">Collected by field agents</div>
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="flex flex-col gap-4 border-b border-slate-200 px-6 py-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-lg font-bold text-slate-900">EMI Collection Register</h1>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Showing <strong className="text-slate-800">{totals.uniqueCustomers}</strong>{' '}
                    customer{totals.uniqueCustomers === 1 ? '' : 's'} who paid EMIs · Period:{' '}
                    <strong className="text-slate-800">{regPeriodLabel}</strong>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => exportCollectionsExcel(filtered, selectedFirm)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0d6e5d] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0a574a] whitespace-nowrap shrink-0"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    Download Excel (.xlsx)
                  </button>
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export CSV
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
                  {(['All', 'UPI', 'Cash', 'IMPS / Bank', 'e-NACH'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setModeFilter(m)}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        modeFilter === m
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-64">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search receipt, firm, RTO, UTR..."
                    className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0d6e5d] focus:outline-none"
                  />
                </div>
              </div>

              {/* Date Range Filter Strip for EMI Collection Register */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-100 pt-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-medium text-slate-500 mr-1">Filter by Date:</span>
                  {[
                    {
                      label: 'All Dates',
                      active: !regFromDate && !regToDate,
                      onClick: () => {
                        setRegFromDate('');
                        setRegToDate('');
                      },
                    },
                    {
                      label: 'Today',
                      active: regFromDate === todayIso && regToDate === todayIso,
                      onClick: () => {
                        setRegFromDate(todayIso);
                        setRegToDate(todayIso);
                      },
                    },
                    {
                      label: 'Last 7 Days',
                      active: regFromDate === last7Iso && regToDate === todayIso,
                      onClick: () => {
                        setRegFromDate(last7Iso);
                        setRegToDate(todayIso);
                      },
                    },
                    {
                      label: 'This Month',
                      active: regFromDate === monthStartIso && regToDate === todayIso,
                      onClick: () => {
                        setRegFromDate(monthStartIso);
                        setRegToDate(todayIso);
                      },
                    },
                  ].map((btn) => (
                    <button
                      key={btn.label}
                      type="button"
                      onClick={btn.onClick}
                      className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                        btn.active
                          ? 'border-[#0d6e5d] bg-emerald-50 text-emerald-900 font-semibold'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {btn.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="relative flex items-center">
                    <Calendar className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
                    <input
                      type="date"
                      aria-label="Filter collections from date"
                      max={regToDate || todayIso}
                      value={regFromDate}
                      onChange={(e) => setRegFromDate(e.target.value)}
                      className={`min-h-[34px] rounded-lg border pl-8 pr-2 py-1 font-mono text-xs focus:border-[#0d6e5d] focus:outline-none ${
                        regFromDate
                          ? 'border-[#0d6e5d] bg-emerald-50/40 font-semibold text-slate-900'
                          : 'border-slate-300 bg-white text-slate-700'
                      }`}
                    />
                  </div>
                  <span className="text-xs text-slate-400">to</span>
                  <div className="relative flex items-center">
                    <Calendar className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
                    <input
                      type="date"
                      aria-label="Filter collections to date"
                      min={regFromDate || undefined}
                      max={todayIso}
                      value={regToDate}
                      onChange={(e) => setRegToDate(e.target.value)}
                      className={`min-h-[34px] rounded-lg border pl-8 pr-2 py-1 font-mono text-xs focus:border-[#0d6e5d] focus:outline-none ${
                        regToDate
                          ? 'border-[#0d6e5d] bg-emerald-50/40 font-semibold text-slate-900'
                          : 'border-slate-300 bg-white text-slate-700'
                      }`}
                    />
                  </div>
                  {(regFromDate || regToDate) && (
                    <button
                      type="button"
                      onClick={() => {
                        setRegFromDate('');
                        setRegToDate('');
                      }}
                      className="rounded-md px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Mobile Tappable Receipt List */}
            <div className="divide-y divide-slate-100 md:hidden">
              {filtered.length === 0 ? (
                <div className="px-5 py-10 text-center text-xs text-slate-500">
                  No collections match your filter.
                </div>
              ) : (
                filtered.map((rec) => {
                  const loan = loanById.get(rec.loanId);
                  const mobile = loan?.borrower.mobile || '';
                  const waHref = buildWhatsAppUrl(
                    mobile,
                    buildWhatsAppReceiptText(rec, businessName, loan?.nextDueDate, rec.dueDate),
                  );
                  return (
                    <div key={rec.id} className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-900 truncate">
                            {rec.borrowerName}
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500 truncate">
                            {rec.firmName} · <span className="font-mono">{rec.rtoNumber}</span>
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-slate-500 truncate">
                            {formatIndianDate(rec.date)} · {rec.mode} · {rec.receiptNumber}
                          </div>
                        </div>
                        <div className="text-right shrink-0 font-mono tabular-nums">
                          <div className="text-sm font-bold text-emerald-800">
                            {formatINR(rec.totalAmount)}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {rec.collectedBy}
                          </div>
                        </div>
                      </div>
                      <div className="grid grid-cols-4 gap-1.5">
                        <button
                          type="button"
                          onClick={() => onSelectReceipt(rec)}
                          className="flex min-h-[42px] items-center justify-center gap-1 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-800 active:scale-[0.98]"
                        >
                          <ReceiptText className="h-3.5 w-3.5 text-[#0d6e5d]" />
                          Receipt
                        </button>
                        <a
                          href={waHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex min-h-[42px] items-center justify-center gap-1 rounded-xl bg-[#16a34a] text-xs font-semibold text-white active:scale-[0.98]"
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                          WA
                        </a>
                        {mobile ? (
                          <a
                            href={formatTelHref(mobile)}
                            className="flex min-h-[42px] items-center justify-center gap-1 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium text-slate-700 active:scale-[0.98]"
                          >
                            <Phone className="h-3.5 w-3.5 text-[#0d6e5d]" />
                            Call
                          </a>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onSelectReceipt(rec)}
                            className="flex min-h-[42px] items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium text-slate-600"
                          >
                            View
                          </button>
                        )}
                        {!rec.id.startsWith('backdate-emi-') && loan && (
                          <button
                            type="button"
                            onClick={() =>
                              setVoidTarget({
                                type: 'emi',
                                id: rec.id,
                                receiptNumber: rec.receiptNumber,
                                borrowerName: rec.borrowerName,
                                amount: rec.totalAmount,
                                date: rec.date,
                                kind: rec.kind,
                                loan,
                                collectionRecord: rec,
                              })
                            }
                            className="flex min-h-[42px] items-center justify-center gap-1 rounded-xl border border-red-200 bg-red-50/60 text-xs font-medium text-red-700 active:scale-[0.98]"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Void
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                    <th className="py-3 pl-6 pr-3">Date & Receipt</th>
                    <th className="px-3 py-3">Borrower & Firm</th>
                    <th className="px-3 py-3">Mode & Reference</th>
                    <th className="px-3 py-3 text-right">Amount Paid</th>
                    <th className="px-3 py-3 text-right">Balance After</th>
                    <th className="py-3 pl-3 pr-6 text-right">Receipt / Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filtered.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-6 py-10 text-center text-slate-500">
                        No collections match your filter.
                      </td>
                    </tr>
                  ) : (
                    filtered.map((rec) => {
                      const loan = loanById.get(rec.loanId);
                      const mobile = loan?.borrower.mobile || '';
                      const waHref = buildWhatsAppUrl(
                        mobile,
                        buildWhatsAppReceiptText(rec, businessName, loan?.nextDueDate, rec.dueDate),
                      );
                      return (
                        <tr key={rec.id} className="transition-colors hover:bg-slate-50">
                          <td className="py-3 pl-6 pr-3 whitespace-nowrap">
                            <div className="font-medium text-slate-900">
                              {formatIndianDate(rec.date)}
                            </div>
                            <div className="mt-0.5 font-mono text-slate-500">
                              {rec.receiptNumber}
                            </div>
                          </td>
                          <td className="px-3 py-3">
                            <div className="font-medium text-slate-900">{rec.borrowerName}</div>
                            <div className="mt-0.5 text-slate-500">
                              <span className="font-medium text-slate-700">{rec.firmName}</span> ·{' '}
                              <span className="font-mono">{rec.rtoNumber}</span>
                            </div>
                          </td>
                          <td className="px-3 py-3">
                            <div className="font-medium text-slate-800">
                              {rec.mode} · {rec.kind}
                            </div>
                            <div className="mt-0.5 font-mono text-slate-500">
                              {rec.referenceId} · {rec.collectedBy}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums font-semibold text-emerald-800">
                            {formatINR(rec.totalAmount)}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-900">
                            {formatINR(rec.balanceAfter)}
                          </td>
                          <td className="py-3 pl-3 pr-6 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onSelectReceipt(rec)}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                              >
                                <ReceiptText className="h-3.5 w-3.5 text-[#0d6e5d]" />
                                Receipt
                              </button>
                              <a
                                href={waHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                title="Send EMI Receipt on WhatsApp"
                                className="inline-flex items-center gap-1 rounded-md bg-[#16a34a] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#15803d] whitespace-nowrap"
                              >
                                <MessageCircle className="h-3.5 w-3.5" />
                                WhatsApp
                              </a>
                              {mobile && (
                                <a
                                  href={formatTelHref(mobile)}
                                  title={`Call ${rec.borrowerName}`}
                                  className="inline-flex items-center justify-center rounded-md border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-50 hover:text-[#0d6e5d]"
                                >
                                  <Phone className="h-3.5 w-3.5" />
                                </a>
                              )}
                              {!rec.id.startsWith('backdate-emi-') && loan && (
                                <button
                                  type="button"
                                  title="Void / Undo wrong receipt"
                                  onClick={() =>
                                    setVoidTarget({
                                      type: 'emi',
                                      id: rec.id,
                                      receiptNumber: rec.receiptNumber,
                                      borrowerName: rec.borrowerName,
                                      amount: rec.totalAmount,
                                      date: rec.date,
                                      kind: rec.kind,
                                      loan,
                                      collectionRecord: rec,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                  Void
                                </button>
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
        </>
      )}

      {voidTarget && (
        <VoidReceiptModal
          uid={uid}
          target={voidTarget}
          allLoanCollections={rawCollections.filter(
            (c) => c.loanId === voidTarget.loan.id,
          )}
          onVoided={onDataChanged}
          onClose={() => setVoidTarget(null)}
        />
      )}
    </div>
  );
};
