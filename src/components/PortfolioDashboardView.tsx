import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  Search,
  ArrowUpRight,
  Building2,
  FileSpreadsheet,
  Phone,
  Upload,
  ChevronLeft,
  ChevronRight,
  MessageCircle,
  ReceiptText,
  MoreHorizontal,
  Camera,
} from 'lucide-react';
import type {
  CollectionRecord,
  LoanStatus,
  ThreeWheelerLoan,
  VehicleCategory,
} from '../types/finance.ts';
import {
  buildWhatsAppReceiptText,
  buildWhatsAppReminderText,
  buildWhatsAppUrl,
  formatINR,
  formatIndianDate,
  formatTelHref,
  getCustomerIdentityKey,
  getDaysDeltaFromToday,
  getLoanEmiProgress,
  getOverdueDays,
  normalizeRtoKey,
} from '../lib/financeMath.ts';
import { cloudStripSpacesFromAllRtoNumbers } from '../lib/cloudStore.ts';

interface PortfolioDashboardViewProps {
  uid: string;
  loans: ThreeWheelerLoan[];
  collections: CollectionRecord[];
  firms: string[];
  businessName: string;
  branchCity: string;
  upiHandle: string;
  nowMs: number;
  onDisburseNewLoan: () => void;
  onCollectEmiForLoan: (loanId: string) => void;
  onOpenCustomerPassbook: (loanId: string) => void;
  onSelectReceipt: (record: CollectionRecord) => void;
  onOpenOverdueQueue: () => void;
  onOpenManageFirms: () => void;
  onExportExcel: (firmName: string) => void;
  onOpenBulkImport: () => void;
  onOpenRegisterScanner: () => void;
  onOpenEodSummary: (firmName: string) => void;
}

const PAGE_SIZE = 50;

export const PortfolioDashboardView: React.FC<PortfolioDashboardViewProps> = ({
  uid,
  loans,
  collections,
  firms,
  businessName,
  branchCity,
  upiHandle,
  nowMs,
  onDisburseNewLoan,
  onCollectEmiForLoan,
  onOpenCustomerPassbook,
  onSelectReceipt,
  onOpenOverdueQueue,
  onOpenManageFirms,
  onExportExcel,
  onOpenBulkImport,
  onOpenRegisterScanner,
  onOpenEodSummary,
}) => {
  const [selectedFirm, setSelectedFirm] = useState<string>('All');
  const [statusFilter, setStatusFilter] = useState<'All' | LoanStatus>('All');
  const [categoryFilter, setCategoryFilter] = useState<'All' | VehicleCategory>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [cleaningRto, setCleaningRto] = useState(false);
  const [rtoCleanMessage, setRtoCleanMessage] = useState<string | null>(null);
  const toolsMenuRef = useRef<HTMLDivElement | null>(null);

  const spacedRtoLoans = useMemo(
    () =>
      loans.filter((loan) => {
        if (loan.status === 'Closed' && loan.refinancedToLoanId) return false;
        const clean = normalizeRtoKey(loan.vehicle.rtoNumber);
        return Boolean(clean) && clean !== loan.vehicle.rtoNumber;
      }),
    [loans],
  );

  const handleCleanRtoSpaces = async () => {
    if (cleaningRto || spacedRtoLoans.length === 0) return;
    setCleaningRto(true);
    setRtoCleanMessage(null);
    try {
      const res = await cloudStripSpacesFromAllRtoNumbers(uid, loans, collections);
      setRtoCleanMessage(
        `Removed spaces from ${res.updatedLoans} vehicle number${res.updatedLoans === 1 ? '' : 's'}.`,
      );
    } catch (err) {
      setRtoCleanMessage(
        err instanceof Error ? err.message : 'Could not update vehicle numbers. Please retry.',
      );
    } finally {
      setCleaningRto(false);
    }
  };

  useEffect(() => {
    if (!toolsMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (toolsMenuRef.current && !toolsMenuRef.current.contains(e.target as Node)) {
        setToolsMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [toolsMenuOpen]);

  const firmScopedLoans = useMemo(() => {
    if (selectedFirm === 'All') return loans;
    return loans.filter((l) => l.firmName === selectedFirm);
  }, [loans, selectedFirm]);

  const firmSummaries = useMemo(() => {
    const firmSet = new Set<string>(firms);
    loans.forEach((l) => {
      if (l.firmName) firmSet.add(l.firmName);
    });
    return Array.from(firmSet).map((firm) => {
      const firmLoans = loans.filter((l) => l.firmName === firm);
      const activeCount = firmLoans.filter((l) => l.status !== 'Closed').length;
      const outstanding = firmLoans.reduce((s, l) => s + l.remainingBalance, 0);
      return { firm, totalCount: firmLoans.length, activeCount, outstanding };
    });
  }, [loans, firms]);

  const metrics = useMemo(() => {
    const activeLoans = firmScopedLoans.filter((l) => l.status !== 'Closed');
    const overdueLoans = firmScopedLoans.filter(
      (l) => l.status !== 'Closed' && l.remainingBalance > 0 && (l.status === 'Overdue' || getOverdueDays(l, nowMs) > 0),
    );
    const dueSoonLoans = firmScopedLoans.filter((l) => {
      if (l.status === 'Closed' || l.remainingBalance <= 0) return false;
      if (l.status === 'Overdue' || getOverdueDays(l, nowMs) > 0) return false;
      const days = getDaysDeltaFromToday(getLoanEmiProgress(l).effectiveNextDueDate, nowMs);
      return days >= 0 && days <= 7;
    });

    const totalDisbursed = firmScopedLoans.reduce((s, l) => s + l.principalAmount, 0);
    const totalPayableBook = firmScopedLoans.reduce((s, l) => s + l.totalPayable, 0);
    const liveOutstanding = firmScopedLoans.reduce((s, l) => s + l.remainingBalance, 0);
    const totalCollected = firmScopedLoans.reduce((s, l) => s + l.totalCollected, 0);
    const overdueDueAmount = overdueLoans.reduce((s, l) => {
      const progress = getLoanEmiProgress(l);
      const emiDue = progress.partialPaidTowardNextEmi > 0 ? progress.nextEmiBalanceDue : l.emiAmount;
      return s + emiDue + l.lateFeeDue;
    }, 0);
    const recoveryPercent =
      totalPayableBook > 0 ? (totalCollected / totalPayableBook) * 100 : 0;

    return {
      totalLoans: firmScopedLoans.length,
      activeCount: activeLoans.length,
      overdueCount: overdueLoans.length,
      dueSoonCount: dueSoonLoans.length,
      totalDisbursed,
      liveOutstanding,
      totalCollected,
      overdueDueAmount,
      recoveryPercent,
    };
  }, [firmScopedLoans, nowMs]);

  const categoryCounts = useMemo(() => {
    const categories: VehicleCategory[] = ['Passenger Auto', 'E-Rickshaw', 'Cargo 3-Wheeler'];
    return categories.map((cat) => ({
      category: cat,
      count: firmScopedLoans.filter((l) => l.vehicle.category === cat).length,
    }));
  }, [firmScopedLoans]);

  const filteredLoans = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const qCompact = q.replace(/[^a-z0-9]/g, '');
    return firmScopedLoans.filter((loan) => {
      if (statusFilter !== 'All' && loan.status !== statusFilter) return false;
      if (categoryFilter !== 'All' && loan.vehicle.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        loan.borrower.fullName.toLowerCase().includes(q) ||
        loan.borrower.mobile.toLowerCase().includes(q) ||
        loan.borrower.city.toLowerCase().includes(q) ||
        loan.firmName.toLowerCase().includes(q) ||
        loan.vehicle.rtoNumber.toLowerCase().includes(q) ||
        (qCompact.length >= 2 &&
          loan.vehicle.rtoNumber.replace(/[^a-zA-Z0-9]/g, '').toLowerCase().includes(qCompact)) ||
        loan.vehicle.model.toLowerCase().includes(q) ||
        loan.loanNumber.toLowerCase().includes(q) ||
        (loan.registerPageNo ?? '').toLowerCase().includes(q)
      );
    });
  }, [firmScopedLoans, statusFilter, categoryFilter, searchQuery]);

  useEffect(() => {
    setCurrentPage(1);
  }, [selectedFirm, statusFilter, categoryFilter, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredLoans.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const pageStartIdx = (safePage - 1) * PAGE_SIZE;
  const paginatedLoans = useMemo(
    () => filteredLoans.slice(pageStartIdx, pageStartIdx + PAGE_SIZE),
    [filteredLoans, pageStartIdx],
  );

  const latestReceiptByLoanId = useMemo(() => {
    const map = new Map<string, CollectionRecord>();
    for (const rec of collections) {
      if (!map.has(rec.loanId)) {
        map.set(rec.loanId, rec);
      }
    }
    return map;
  }, [collections]);

  const customerVehicleCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const l of loans) {
      const key = getCustomerIdentityKey(l.borrower);
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    return map;
  }, [loans]);

  const singleMatchedCustomerSummary = useMemo(() => {
    if (filteredLoans.length < 2) return null;
    const firstKey = getCustomerIdentityKey(filteredLoans[0].borrower);
    const allSame = filteredLoans.every((l) => getCustomerIdentityKey(l.borrower) === firstKey);
    if (!allSame) return null;
    return {
      fullName: filteredLoans[0].borrower.fullName,
      count: filteredLoans.length,
      combinedBalance: filteredLoans.reduce((s, l) => s + l.remainingBalance, 0),
    };
  }, [filteredLoans]);

  const statusColor = (status: LoanStatus) => {
    if (status === 'Overdue') return 'text-red-700 font-semibold';
    if (status === 'Due Soon') return 'text-amber-700 font-semibold';
    if (status === 'Closed') return 'text-slate-400 font-medium';
    return 'text-emerald-700 font-medium';
  };

  return (
    <div className="space-y-6">
      {/* Clean Page Title & Controls Row (No Extra Outer Card Box) */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            {selectedFirm === 'All' ? businessName : selectedFirm}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
            <span>{branchCity}</span>
            <span aria-hidden="true">·</span>
            <span>Simple Interest Book</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {metrics.activeCount} active of {metrics.totalLoans} accounts
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Select lending firm"
            value={selectedFirm}
            onChange={(e) => setSelectedFirm(e.target.value)}
            className="min-h-[40px] flex-1 sm:flex-none sm:min-w-[210px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 transition-colors hover:border-slate-300 focus:border-[#0d6e5d] focus:outline-none"
          >
            <option value="All">All Firms ({firmSummaries.length})</option>
            {firmSummaries.map((item) => (
              <option key={item.firm} value={item.firm}>
                {item.firm} ({item.totalCount})
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={onDisburseNewLoan}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#0d6e5d] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#0a574a] whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" />
            New 3W Loan
          </button>

          <div className="relative" ref={toolsMenuRef}>
            <button
              type="button"
              onClick={() => setToolsMenuOpen((o) => !o)}
              aria-label="More portfolio actions"
              aria-expanded={toolsMenuOpen}
              className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>

            {toolsMenuOpen && (
              <div className="absolute right-0 mt-1.5 z-20 w-56 rounded-xl border border-slate-200 bg-white py-1.5 shadow-lg">
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    onOpenEodSummary(selectedFirm);
                  }}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-semibold text-emerald-800 hover:bg-emerald-50/70"
                >
                  <MessageCircle className="h-3.5 w-3.5 text-[#16a34a]" />
                  Owner EOD WhatsApp
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    onExportExcel(selectedFirm);
                  }}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-[#0d6e5d]" />
                  Download Excel (.xlsx)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    onOpenRegisterScanner();
                  }}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-semibold text-[#0d6e5d] hover:bg-emerald-50/60"
                >
                  <Camera className="h-3.5 w-3.5 text-[#0d6e5d]" />
                  Scan Paper Register Page
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    onOpenBulkImport();
                  }}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Upload className="h-3.5 w-3.5 text-[#0d6e5d]" />
                  Bulk Import Excel (400+)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    onOpenManageFirms();
                  }}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Building2 className="h-3.5 w-3.5 text-[#0d6e5d]" />
                  Manage Firm Names
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Unified Portfolio Summary Surface (Single Elevation, Zero Nested Cards) */}
      <section className="overflow-hidden rounded-xl border border-slate-200/90 bg-white">
        {/* Top Row: Primary Focal Anchor */}
        <div className="p-6 sm:p-7">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <div className="text-xs font-medium text-slate-500">
                Live Outstanding Balance
              </div>
              <div className="mt-1.5 font-mono text-3xl sm:text-4xl font-semibold tracking-tight tabular-nums text-slate-900">
                {formatINR(metrics.liveOutstanding)}
              </div>
            </div>

            <div className="w-full sm:w-72">
              <div className="flex items-baseline justify-between text-xs">
                <span className="text-slate-500">Portfolio Recovery</span>
                <span className="font-mono font-semibold tabular-nums text-emerald-800">
                  {metrics.recoveryPercent.toFixed(1)}%
                </span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-[#0d6e5d]"
                  style={{
                    width: `${Math.max(4, Math.min(100, metrics.recoveryPercent))}%`,
                  }}
                />
              </div>
              <div className="mt-2 flex items-center justify-between font-mono text-[11px] tabular-nums text-slate-500">
                <span>Disbursed {formatINR(metrics.totalDisbursed)}</span>
                <span>Collected {formatINR(metrics.totalCollected)}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Hairline 3-Metric Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-100 border-t border-slate-100 bg-slate-50/40">
          <div className="px-5 py-4 sm:px-6">
            <div className="text-xs text-slate-500">Total Collected</div>
            <div className="mt-1 font-mono text-lg sm:text-xl font-semibold tabular-nums text-emerald-800">
              {formatINR(metrics.totalCollected)}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500">
              All UPI, Cash &amp; Bank EMIs
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenOverdueQueue}
            className="group px-5 py-4 sm:px-6 text-left transition-colors hover:bg-slate-50"
          >
            <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
              <span>Overdue Due</span>
              <ArrowUpRight className="h-3.5 w-3.5 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-red-700" />
            </div>
            <div className="mt-1 font-mono text-lg sm:text-xl font-semibold tabular-nums text-red-700">
              {formatINR(metrics.overdueDueAmount)}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500">
              {metrics.overdueCount}{' '}
              {metrics.overdueCount === 1 ? 'account' : 'accounts'} past due
            </div>
          </button>

          <div className="px-5 py-4 sm:px-6">
            <div className="text-xs text-slate-500">Due Within 7 Days</div>
            <div className="mt-1 font-mono text-lg sm:text-xl font-semibold tabular-nums text-amber-700">
              {metrics.dueSoonCount}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500">
              {metrics.dueSoonCount === 1 ? 'Vehicle' : 'Vehicles'} coming up
            </div>
          </div>
        </div>
      </section>

      {/* Customer 3-Wheeler Loan Accounts */}
      <section className="overflow-hidden rounded-xl border border-slate-200/90 bg-white">
        {/* Clean Single-Row Filter Bar */}
        <div className="flex flex-col gap-3 border-b border-slate-100 px-5 py-4 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-sm font-semibold text-slate-900 whitespace-nowrap">
              Loan Accounts
              <span className="ml-1.5 font-mono text-xs font-normal tabular-nums text-slate-400">
                {filteredLoans.length}
              </span>
            </h2>

            <div className="flex flex-wrap items-center gap-0.5 rounded-lg bg-slate-100/90 p-0.5">
              {(['All', 'Overdue', 'Due Soon', 'Active', 'Closed'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setStatusFilter(tab)}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    statusFilter === tab
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by vehicle type"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as 'All' | VehicleCategory)}
              className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 focus:border-[#0d6e5d] focus:outline-none"
            >
              <option value="All">All Vehicles</option>
              {categoryCounts.map((item) => (
                <option key={item.category} value={item.category}>
                  {item.category} ({item.count})
                </option>
              ))}
            </select>

            <div className="relative flex-1 sm:w-64 sm:flex-none">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name, RTO, mobile, page no..."
                className="min-h-[38px] w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0d6e5d] focus:outline-none"
              />
            </div>
          </div>
        </div>

        {(spacedRtoLoans.length > 0 || rtoCleanMessage) && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-amber-50/70 px-5 py-2.5 text-xs text-amber-950 sm:px-6">
            <span>
              {rtoCleanMessage
                ? rtoCleanMessage
                : `${spacedRtoLoans.length} existing vehicle number${spacedRtoLoans.length === 1 ? '' : 's'} still have spaces (e.g. "${spacedRtoLoans[0].vehicle.rtoNumber}").`}
            </span>
            {spacedRtoLoans.length > 0 && (
              <button
                type="button"
                onClick={handleCleanRtoSpaces}
                disabled={cleaningRto}
                className="min-h-[32px] rounded-md bg-amber-900 px-3 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-amber-950 disabled:opacity-60"
              >
                {cleaningRto ? 'Removing spaces...' : 'Remove Spaces'}
              </button>
            )}
          </div>
        )}

        {singleMatchedCustomerSummary && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-emerald-50/50 px-5 py-2.5 text-xs text-emerald-950 sm:px-6">
            <span>
              <strong>{singleMatchedCustomerSummary.fullName}</strong> ·{' '}
              {singleMatchedCustomerSummary.count} vehicles matched
            </span>
            <span className="font-mono font-semibold tabular-nums">
              Combined Balance: {formatINR(singleMatchedCustomerSummary.combinedBalance)}
            </span>
          </div>
        )}

        {/* Mobile Clean Account List */}
        <div className="divide-y divide-slate-100 md:hidden">
          {filteredLoans.length === 0 ? (
            <div className="px-5 py-12 text-center">
              <p className="text-sm font-medium text-slate-800">
                {loans.length === 0 ? 'Ready to add your customers' : 'No matching 3-wheeler loans'}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {loans.length === 0
                  ? 'Snap photos of your paper register, upload Excel, or enter a single loan.'
                  : 'Try clearing your filters or add a new 3-wheeler loan.'}
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {loans.length === 0 && (
                  <button
                    type="button"
                    onClick={onOpenRegisterScanner}
                    className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg bg-[#0d6e5d] px-4 py-2 text-xs font-semibold text-white"
                  >
                    <Camera className="h-3.5 w-3.5" />
                    Scan Register Page
                  </button>
                )}
                <button
                  type="button"
                  onClick={onDisburseNewLoan}
                  className={`min-h-[42px] rounded-lg px-4 py-2 text-xs font-medium ${
                    loans.length === 0
                      ? 'border border-slate-300 bg-white text-slate-800'
                      : 'bg-[#0d6e5d] text-white'
                  }`}
                >
                  New 3W Loan
                </button>
              </div>
            </div>
          ) : (
            paginatedLoans.map((loan) => {
              const overdueDays = getOverdueDays(loan, nowMs);
              const progress = getLoanEmiProgress(loan);
              const latestReceipt = latestReceiptByLoanId.get(loan.id);
              const waHref = buildWhatsAppUrl(
                loan.borrower.mobile,
                latestReceipt && loan.status === 'Closed'
                  ? buildWhatsAppReceiptText(latestReceipt, businessName, loan.nextDueDate)
                  : buildWhatsAppReminderText(loan, businessName, upiHandle),
              );
              const vehicleCount = customerVehicleCountMap.get(getCustomerIdentityKey(loan.borrower)) ?? 1;
              return (
                <div key={loan.id} className="p-4 space-y-3">
                  <button
                    type="button"
                    onClick={() => onOpenCustomerPassbook(loan.id)}
                    className="flex w-full items-start justify-between gap-3 text-left"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-sm font-semibold text-slate-900 truncate">
                          {loan.borrower.fullName}
                        </span>
                        {vehicleCount > 1 && (
                          <span className="shrink-0 font-mono text-[11px] font-medium text-[#0d6e5d]">
                            · {vehicleCount} vehicles
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500 truncate">
                        <span className="font-mono text-slate-700">{loan.vehicle.rtoNumber}</span>
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        <span>{loan.firmName}</span>
                      </div>
                      <div className="mt-1 font-mono text-[11px] tabular-nums text-slate-500">
                        EMI {formatINR(loan.emiAmount)} ({progress.effectiveEmisPaid}/{loan.totalEmis}
                        {progress.partialPaidTowardNextEmi > 0 ? `+` : ''}) ·{' '}
                        {loan.status === 'Closed' ? 'Closed' : `Due ${formatIndianDate(progress.effectiveNextDueDate)}`}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono text-base font-semibold tabular-nums text-slate-900">
                        {formatINR(loan.remainingBalance)}
                      </div>
                      <div className={`mt-0.5 text-[11px] ${statusColor(loan.status)}`}>
                        {loan.status}
                        {overdueDays > 0 && ` (${overdueDays}d)`}
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-2 pt-0.5">
                    <a
                      href={formatTelHref(loan.borrower.mobile)}
                      aria-label={`Call ${loan.borrower.fullName}`}
                      className="flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 active:scale-[0.98]"
                    >
                      <Phone className="h-3.5 w-3.5 text-slate-500" />
                      Call
                    </a>
                    <a
                      href={waHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`WhatsApp ${loan.borrower.fullName}`}
                      className="flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-emerald-700 active:scale-[0.98]"
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      WhatsApp
                    </a>
                    {loan.status !== 'Closed' ? (
                      <button
                        type="button"
                        onClick={() => onCollectEmiForLoan(loan.id)}
                        className="flex min-h-[42px] flex-[1.2] items-center justify-center rounded-lg bg-[#0d6e5d] text-xs font-semibold text-white active:scale-[0.98]"
                      >
                        Collect EMI
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onOpenCustomerPassbook(loan.id)}
                        className="flex min-h-[42px] flex-[1.2] items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium text-slate-700 active:scale-[0.98]"
                      >
                        Passbook
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Desktop Clean Ledger Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/50 text-xs font-medium text-slate-500">
                <th className="py-3 pl-6 pr-3 font-medium">Customer</th>
                <th className="px-3 py-3 font-medium">Vehicle &amp; RTO</th>
                <th className="px-3 py-3 text-right font-medium">EMI</th>
                <th className="px-3 py-3 text-right font-medium">Balance</th>
                <th className="px-3 py-3 font-medium">Status</th>
                <th className="py-3 pl-3 pr-6 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredLoans.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-14 text-center">
                    <p className="text-sm font-medium text-slate-800">
                      {loans.length === 0
                        ? 'Ready to add your customers'
                        : 'No matching 3-wheeler loans'}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {loans.length === 0
                        ? 'Snap photos of your paper register pages, import an Excel sheet, or enter a single 3-wheeler loan.'
                        : 'Try clearing your search filter or disburse a new customer loan.'}
                    </p>
                    <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                      {loans.length === 0 && (
                        <>
                          <button
                            type="button"
                            onClick={onOpenRegisterScanner}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0d6e5d] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0a574a]"
                          >
                            <Camera className="h-3.5 w-3.5" />
                            Scan Register Page
                          </button>
                          <button
                            type="button"
                            onClick={onOpenBulkImport}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50"
                          >
                            <Upload className="h-3.5 w-3.5 text-[#0d6e5d]" />
                            Import Excel
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={onDisburseNewLoan}
                        className={`rounded-lg px-4 py-2 text-xs font-medium ${
                          loans.length === 0
                            ? 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                            : 'bg-[#0d6e5d] text-white hover:bg-[#0a574a]'
                        }`}
                      >
                        New 3W Loan
                      </button>
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedLoans.map((loan) => {
                  const overdueDays = getOverdueDays(loan, nowMs);
                  const progress = getLoanEmiProgress(loan);
                  const latestReceipt = latestReceiptByLoanId.get(loan.id);
                  const waHref = buildWhatsAppUrl(
                    loan.borrower.mobile,
                    latestReceipt && loan.status === 'Closed'
                      ? buildWhatsAppReceiptText(latestReceipt, businessName, loan.nextDueDate)
                      : buildWhatsAppReminderText(loan, businessName, upiHandle),
                  );
                  const vehicleCount =
                    customerVehicleCountMap.get(getCustomerIdentityKey(loan.borrower)) ?? 1;
                  return (
                    <tr
                      key={loan.id}
                      className="group transition-colors hover:bg-slate-50/70"
                    >
                      <td className="py-3.5 pl-6 pr-3">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenCustomerPassbook(loan.id)}
                            className="font-semibold text-slate-900 hover:text-[#0d6e5d] text-left"
                          >
                            {loan.borrower.fullName}
                          </button>
                          {vehicleCount > 1 && (
                            <span className="font-mono text-[11px] font-medium text-[#0d6e5d]">
                              · {vehicleCount} vehicles
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-slate-500">
                          <span>{loan.firmName}</span>
                          <span className="mx-1.5 text-slate-300" aria-hidden="true">·</span>
                          <span className="font-mono">{loan.borrower.mobile}</span>
                        </div>
                      </td>
                      <td className="px-3 py-3.5">
                        <div className="font-mono font-medium text-slate-800">
                          {loan.vehicle.rtoNumber}
                        </div>
                        <div className="mt-0.5 text-slate-500">
                          {loan.vehicle.make} {loan.vehicle.model} · {loan.vehicle.fuelType}
                        </div>
                      </td>
                      <td className="px-3 py-3.5 text-right font-mono tabular-nums">
                        <div className="font-medium text-slate-900">
                          {formatINR(loan.emiAmount)}
                        </div>
                        <div className="mt-0.5 text-slate-400">
                          {progress.effectiveEmisPaid}/{loan.totalEmis}
                          {progress.partialPaidTowardNextEmi > 0 && (
                            <span className="text-amber-700"> (+{formatINR(progress.partialPaidTowardNextEmi)})</span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-3.5 text-right font-mono tabular-nums">
                        <div className="font-semibold text-slate-900">
                          {formatINR(loan.remainingBalance)}
                        </div>
                        <div className="mt-0.5 text-slate-400">
                          of {formatINR(loan.totalPayable)}
                        </div>
                      </td>
                      <td className="px-3 py-3.5 whitespace-nowrap">
                        <div className={statusColor(loan.status)}>
                          {loan.status}
                          {overdueDays > 0 && ` (${overdueDays}d)`}
                        </div>
                        <div className="mt-0.5 font-mono text-slate-400">
                          {loan.status === 'Closed'
                            ? 'NOC Ready'
                            : formatIndianDate(progress.effectiveNextDueDate)}
                        </div>
                      </td>
                      <td className="py-3.5 pl-3 pr-6 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <a
                            href={formatTelHref(loan.borrower.mobile)}
                            title={`Call ${loan.borrower.fullName}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-800"
                          >
                            <Phone className="h-3.5 w-3.5" />
                          </a>
                          <a
                            href={waHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={`WhatsApp ${loan.borrower.fullName}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-emerald-50 hover:text-emerald-700"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />
                          </a>
                          {latestReceipt && (
                            <button
                              type="button"
                              onClick={() => onSelectReceipt(latestReceipt)}
                              title={`Latest Receipt (${latestReceipt.receiptNumber})`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-[#0d6e5d]"
                            >
                              <ReceiptText className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {loan.status !== 'Closed' ? (
                            <button
                              type="button"
                              onClick={() => onCollectEmiForLoan(loan.id)}
                              className="ml-1.5 inline-flex h-8 items-center rounded-lg bg-[#0d6e5d] px-3 text-xs font-medium text-white transition-colors hover:bg-[#0a574a] whitespace-nowrap"
                            >
                              Collect
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onOpenCustomerPassbook(loan.id)}
                              className="ml-1.5 inline-flex h-8 items-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap"
                            >
                              Passbook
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

        {/* Pagination Footer for 400+ Customer Portfolios */}
        {filteredLoans.length > PAGE_SIZE && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/50 px-4 py-3 sm:px-6">
            <div className="font-mono text-xs tabular-nums text-slate-500">
              {pageStartIdx + 1}–{Math.min(pageStartIdx + PAGE_SIZE, filteredLoans.length)} of{' '}
              {filteredLoans.length}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Prev
              </button>
              <span className="font-mono text-xs tabular-nums text-slate-600 px-2">
                {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45"
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
