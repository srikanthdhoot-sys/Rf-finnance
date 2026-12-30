import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  IndianRupee,
  Phone,
  MessageCircle,
  ReceiptText,
  Pencil,
  FileCheck2,
  RotateCcw,
  Printer,
  FolderLock,
  RefreshCw,
  Plus,
} from 'lucide-react';
import type { CollectionRecord, ThreeWheelerLoan } from '../types/finance.ts';
import {
  buildEmiSchedule,
  buildWhatsAppReceiptText,
  buildWhatsAppReminderText,
  buildWhatsAppUrl,
  computeForeclosureAmount,
  formatINR,
  formatIndianDate,
  formatTelHref,
  getBorrowerRepeatHistory,
  getCustomerExposureSummary,
  getCustomerVehicles,
  getLoanEmiProgress,
  getOverdueDays,
} from '../lib/financeMath.ts';
import { BorrowerHistoryBadge } from './BorrowerHistoryBadge.tsx';
import {
  cloudGetLoanDocumentDataUrl,
  getCloudDocIdFromUrl,
  isCloudDocUrl,
} from '../lib/cloudStore.ts';
import { EditLoanModal } from './EditLoanModal.tsx';
import { NocClosureLetterModal } from './NocClosureLetterModal.tsx';
import { VoidReceiptModal, type VoidReceiptTarget } from './VoidReceiptModal.tsx';
import { EditReceiptModal, type EditReceiptTarget } from './EditReceiptModal.tsx';
import { CustomerStatementModal } from './CustomerStatementModal.tsx';
import { CustomerDocumentVault } from './CustomerDocumentVault.tsx';
import { RefinanceLoanModal } from './RefinanceLoanModal.tsx';

const CATEGORY_FALLBACK_IMG: Record<string, string> = {
  'Passenger Auto': '/src/assets/images/india_passenger_auto_1796636613471.jpg',
  'E-Rickshaw': '/src/assets/images/india_electric_erickshaw_1796636614324.jpg',
  'Cargo 3-Wheeler': '/src/assets/images/india_cargo_threewheeler_1796636614575.jpg',
};

interface CustomerPassbookViewProps {
  uid: string;
  loans: ThreeWheelerLoan[];
  firms: string[];
  selectedLoanId: string;
  collections: CollectionRecord[];
  businessName: string;
  branchCity: string;
  registrationNo: string;
  supportPhone: string;
  upiHandle: string;
  nowMs: number;
  onSelectLoan: (loanId: string) => void;
  onPayNow: (loanId: string) => void;
  onSelectReceipt: (record: CollectionRecord) => void;
  onAddAnotherVehicle: (sourceLoan: ThreeWheelerLoan) => void;
  onLoanUpdated: () => void;
}

export const CustomerPassbookView: React.FC<CustomerPassbookViewProps> = ({
  uid,
  loans,
  firms,
  selectedLoanId,
  collections,
  businessName,
  branchCity,
  registrationNo,
  supportPhone,
  upiHandle,
  nowMs,
  onSelectLoan,
  onPayNow,
  onSelectReceipt,
  onAddAnotherVehicle,
  onLoanUpdated,
}) => {
  const [activeTab, setActiveTab] = useState<'schedule' | 'receipts' | 'documents'>('schedule');
  const tabsSectionRef = useRef<HTMLElement | null>(null);
  const [editingLoan, setEditingLoan] = useState(false);
  const [showNocModal, setShowNocModal] = useState(false);
  const [showStatementModal, setShowStatementModal] = useState(false);
  const [voidTarget, setVoidTarget] = useState<VoidReceiptTarget | null>(null);
  const [editReceiptTarget, setEditReceiptTarget] = useState<EditReceiptTarget | null>(null);
  const [showRefinanceModal, setShowRefinanceModal] = useState(false);

  const openDocumentsTab = () => {
    setActiveTab('documents');
    window.requestAnimationFrame(() => {
      tabsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const loan = useMemo(
    () => loans.find((l) => l.id === selectedLoanId) ?? loans[0] ?? null,
    [loans, selectedLoanId],
  );

  const [resolvedCoverUrl, setResolvedCoverUrl] = useState<string>('');

  useEffect(() => {
    let active = true;
    const rawUrl = loan?.vehicle.imageUrl || '';
    const fallback =
      CATEGORY_FALLBACK_IMG[loan?.vehicle.category || 'Passenger Auto'] ||
      CATEGORY_FALLBACK_IMG['Passenger Auto'];

    if (!rawUrl) {
      setResolvedCoverUrl(fallback);
      return;
    }

    if (!isCloudDocUrl(rawUrl)) {
      setResolvedCoverUrl(rawUrl);
      return;
    }

    setResolvedCoverUrl(fallback);
    const docId = getCloudDocIdFromUrl(rawUrl);
    void cloudGetLoanDocumentDataUrl(uid, docId).then((dataUrl) => {
      if (active && dataUrl) {
        setResolvedCoverUrl(dataUrl);
      }
    });

    return () => {
      active = false;
    };
  }, [uid, loan?.vehicle.imageUrl, loan?.vehicle.category]);

  const schedule = useMemo(
    () => (loan ? buildEmiSchedule(loan, nowMs) : []),
    [loan, nowMs],
  );

  const emiProgress = useMemo(
    () => (loan ? getLoanEmiProgress(loan) : null),
    [loan],
  );

  const foreclosure = useMemo(
    () => (loan ? computeForeclosureAmount(loan) : null),
    [loan],
  );

  const loanReceipts = useMemo(
    () => (loan ? collections.filter((c) => c.loanId === loan.id) : []),
    [collections, loan],
  );

  const customerVehicles = useMemo(
    () => (loan ? getCustomerVehicles(loans, loan) : []),
    [loans, loan],
  );

  const customerExposure = useMemo(
    () => getCustomerExposureSummary(customerVehicles, nowMs),
    [customerVehicles, nowMs],
  );

  // Map each Paid or Partially Paid EMI installment number to its matching posted receipt(s)
  const receiptsByInstallment = useMemo(() => {
    const map = new Map<number, CollectionRecord[]>();
    if (!loan || loanReceipts.length === 0) return map;

    const coveredRows = schedule.filter(
      (r) => r.status === 'Paid' || r.status === 'Partially Paid',
    );
    const unmatchedReceipts = [...loanReceipts].sort((a, b) => b.date.localeCompare(a.date));

    // Pass 1: exact dueDate match (allows multiple part-payment receipts on the same installment)
    for (const row of coveredRows) {
      const matchedForRow: CollectionRecord[] = [];
      for (let i = unmatchedReceipts.length - 1; i >= 0; i--) {
        if (unmatchedReceipts[i].dueDate === row.dueDate) {
          matchedForRow.unshift(unmatchedReceipts[i]);
          unmatchedReceipts.splice(i, 1);
        }
      }
      if (matchedForRow.length > 0) {
        map.set(row.installmentNo, matchedForRow);
      }
    }

    // Pass 2a: attach any remaining unmatched receipts (newest first) to Partially Paid row if unmatched
    const partialRow = coveredRows.find(
      (r) => r.status === 'Partially Paid' && !map.has(r.installmentNo),
    );
    if (partialRow && unmatchedReceipts.length > 0) {
      const partialIdx = unmatchedReceipts.findIndex((r) => r.kind === 'Part Payment');
      const pickIdx = partialIdx !== -1 ? partialIdx : 0;
      map.set(partialRow.installmentNo, [unmatchedReceipts[pickIdx]]);
      unmatchedReceipts.splice(pickIdx, 1);
    }

    // Pass 2b: assign any remaining posted receipts (newest first) to latest unmatched Paid rows
    const remainingPaidDesc = coveredRows
      .filter((r) => r.status === 'Paid' && !map.has(r.installmentNo))
      .sort((a, b) => b.installmentNo - a.installmentNo);
    for (let i = 0; i < Math.min(remainingPaidDesc.length, unmatchedReceipts.length); i++) {
      map.set(remainingPaidDesc[i].installmentNo, [unmatchedReceipts[i]]);
    }

    return map;
  }, [loan, schedule, loanReceipts]);

  const buildFallbackReceiptForRow = (
    activeLoan: ThreeWheelerLoan,
    row: { installmentNo: number; dueDate: string; emiAmount: number; principalPart: number; interestPart: number; closingBalance: number },
  ): CollectionRecord => ({
    id: `col-hist-${activeLoan.id}-e${row.installmentNo}`,
    receiptNumber: `RF-${activeLoan.loanNumber.replace(/[^A-Z0-9]/gi, '').slice(-5)}-E${String(row.installmentNo).padStart(2, '0')}`,
    loanId: activeLoan.id,
    loanNumber: activeLoan.loanNumber,
    firmName: activeLoan.firmName,
    borrowerName: activeLoan.borrower.fullName,
    rtoNumber: activeLoan.vehicle.rtoNumber,
    date: `${row.dueDate}T12:00:00.000Z`,
    dueDate: row.dueDate,
    kind: 'Regular EMI',
    mode: 'Cash',
    totalAmount: row.emiAmount,
    principalComponent: row.principalPart,
    interestComponent: row.interestPart,
    lateFeePaid: 0,
    balanceAfter: row.closingBalance,
    referenceId: `EMI-${row.installmentNo}/${activeLoan.totalEmis}`,
    collectedBy: activeLoan.fieldAgent || 'Branch Desk',
    note: `EMI #${row.installmentNo} of ${activeLoan.totalEmis} paid`,
  });

  if (!loan || !foreclosure || !emiProgress) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
        No customer loan account selected.
      </div>
    );
  }

  const overdueDays = getOverdueDays(loan, nowMs);
  const paidPercent =
    loan.totalPayable > 0
      ? Math.min(100, Math.max(0, (loan.totalCollected / loan.totalPayable) * 100))
      : 100;

  return (
    <div className="min-w-0 max-w-full space-y-5 sm:space-y-6">
      {/* Customer Switcher Toolbar (lets lender preview any borrower's real-time passbook) */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200 bg-white px-4 sm:px-5 py-3.5 min-w-0">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 min-w-0">
          <span>
            <strong className="font-semibold text-slate-900">Customer Live Passbook</strong> ·
            Viewing real-time balance &amp; EMI schedule
          </span>
          <BorrowerHistoryBadge
            history={getBorrowerRepeatHistory(customerVehicles, collections, nowMs)}
          />
        </div>
        <select
          aria-label="Select customer passbook"
          value={loan.id}
          onChange={(e) => onSelectLoan(e.target.value)}
          className="w-full sm:w-auto sm:max-w-sm min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
        >
          {loans.map((item) => (
            <option key={item.id} value={item.id}>
              {item.borrower.fullName} — {item.vehicle.rtoNumber} [{item.firmName}] ({item.status})
            </option>
          ))}
        </select>
      </div>

      {/* Multi-Vehicle Customer Switcher & Combined Exposure Bar */}
      {customerVehicles.length > 1 && (
        <section className="rounded-xl border border-slate-200 bg-white px-5 py-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-slate-600">
              <strong className="font-semibold text-slate-900">
                {loan.borrower.fullName} · {customerVehicles.length} Vehicles on Book
              </strong>
              <span className="mx-1.5 text-slate-300" aria-hidden="true">·</span>
              <span>
                Combined Balance:{' '}
                <strong className="font-mono tabular-nums text-slate-900">
                  {formatINR(customerExposure.combinedBalance)}
                </strong>
              </span>
              <span className="mx-1.5 text-slate-300" aria-hidden="true">·</span>
              <span>
                Active Monthly EMI:{' '}
                <strong className="font-mono tabular-nums text-slate-900">
                  {formatINR(customerExposure.combinedMonthlyEmi)}
                </strong>
              </span>
            </div>
            <button
              type="button"
              onClick={() => onAddAnotherVehicle(loan)}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0d6e5d] hover:underline whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Vehicle #{customerVehicles.length + 1}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {customerVehicles.map((veh, idx) => {
              const isCurrent = veh.id === loan.id;
              return (
                <button
                  key={veh.id}
                  type="button"
                  onClick={() => onSelectLoan(veh.id)}
                  className={`flex items-center gap-2.5 rounded-lg border px-3.5 py-2 text-left text-xs transition-colors ${
                    isCurrent
                      ? 'border-[#0d6e5d] bg-emerald-50/70 text-slate-900'
                      : 'border-slate-200 bg-slate-50/60 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <span className="font-mono font-semibold text-slate-900">
                    #{idx + 1} {veh.vehicle.rtoNumber}
                  </span>
                  <span className="text-slate-400" aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {formatINR(veh.remainingBalance)}
                  </span>
                  <span
                    className={
                      veh.status === 'Overdue'
                        ? 'font-semibold text-red-700'
                        : veh.status === 'Closed'
                          ? 'text-slate-400'
                          : 'text-emerald-700 font-medium'
                    }
                  >
                    {veh.status}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Linked Refinance / Top-Up Navigation Banner */}
      {(loan.refinancedFromLoanId || loan.refinancedToLoanId) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-5 py-3 text-xs text-emerald-950">
          <div className="flex items-center gap-2">
            <RefreshCw className="h-4 w-4 text-[#0d6e5d] shrink-0" />
            <div>
              {loan.refinancedFromLoanId && (
                <span>
                  Refinanced / Top-Up Loan created from{' '}
                  <strong className="font-mono">{loan.refinancedFromLoanNumber || 'previous loan'}</strong>
                  {typeof loan.topUpCashDisbursed === 'number' && loan.topUpCashDisbursed > 0
                    ? ` (Fresh top-up cash disbursed: ${formatINR(loan.topUpCashDisbursed)})`
                    : ''}
                  .
                </span>
              )}
              {loan.refinancedFromLoanId && loan.refinancedToLoanId ? ' ' : ''}
              {loan.refinancedToLoanId && (
                <span>
                  Closed via Top-Up / Refinance into fresh loan{' '}
                  <strong className="font-mono">{loan.refinancedToLoanNumber || 'new loan'}</strong>.
                </span>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {loan.refinancedFromLoanId && (
              <button
                type="button"
                onClick={() => onSelectLoan(loan.refinancedFromLoanId!)}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-emerald-300 bg-white px-3 py-1 text-xs font-semibold text-emerald-900 hover:bg-emerald-50 whitespace-nowrap"
              >
                View Old Loan ({loan.refinancedFromLoanNumber})
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            )}
            {loan.refinancedToLoanId && (
              <button
                type="button"
                onClick={() => onSelectLoan(loan.refinancedToLoanId!)}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#0d6e5d] px-3 py-1 text-xs font-semibold text-white hover:bg-[#0a574a] whitespace-nowrap"
              >
                View New Loan ({loan.refinancedToLoanNumber})
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Borrower Live Balance Hero + 3-Wheeler Photo */}
      <section className="grid grid-cols-1 lg:grid-cols-12 items-stretch overflow-hidden rounded-xl border border-slate-200 bg-white min-w-0">
        <div className="lg:col-span-7 flex flex-col justify-between p-4 sm:p-8 min-w-0">
          <div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
              <span
                className={
                  loan.status === 'Overdue'
                    ? 'font-semibold text-red-700'
                    : loan.status === 'Due Soon'
                      ? 'font-semibold text-amber-700'
                      : 'font-semibold text-emerald-700'
                }
              >
                {loan.status}
                {overdueDays > 0 ? ` (${overdueDays}d DPD)` : ''}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-semibold text-slate-800">{loan.firmName}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{loan.loanNumber}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{loan.vehicle.rtoNumber}</span>
              {loan.registerPageNo && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono font-semibold text-[#0d6e5d]">
                    Page Ref: {loan.registerPageNo}
                  </span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>{loan.vehicle.hypothecationStatus}</span>
            </div>

            <h1 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              {loan.borrower.fullName}
            </h1>
            <p className="mt-0.5 text-sm text-slate-600">
              {loan.vehicle.year} {loan.vehicle.make} {loan.vehicle.model} ({loan.vehicle.fuelType})
              {[loan.borrower.area, loan.borrower.city].filter(Boolean).length > 0 && (
                <>
                  {' '}
                  · {[loan.borrower.area, loan.borrower.city].filter(Boolean).join(', ')}
                </>
              )}
            </p>
            {(loan.borrower.address || loan.borrower.pincode) && (
              <p className="mt-1 text-xs text-slate-500">
                Address:{' '}
                {[
                  loan.borrower.address,
                  loan.borrower.pincode ? `PIN ${loan.borrower.pincode}` : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            )}

            <div className="mt-6">
              <div className="flex items-baseline justify-between gap-4">
                <span className="text-xs font-medium text-slate-500">
                  Real-Time Remaining Loan Balance
                </span>
                <span className="font-mono text-xs tabular-nums text-slate-600">
                  {emiProgress.effectiveEmisPaid} of {loan.totalEmis} EMIs paid
                  {emiProgress.partialPaidTowardNextEmi > 0
                    ? ` (+ ${formatINR(emiProgress.partialPaidTowardNextEmi)} part paid)`
                    : ''}{' '}
                  ({paidPercent.toFixed(0)}%)
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap items-baseline gap-x-4">
                <div className="font-mono text-4xl sm:text-5xl font-semibold tracking-tight tabular-nums text-slate-900">
                  {formatINR(loan.remainingBalance)}
                </div>
                {loan.lateFeeDue > 0 && (
                  <span className="font-mono text-xs font-medium text-red-700">
                    + {formatINR(loan.lateFeeDue)} late fee due
                  </span>
                )}
              </div>

              <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-[#0d6e5d]"
                  style={{ width: `${Math.max(3, paidPercent)}%` }}
                />
              </div>

              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 font-mono text-xs tabular-nums text-slate-500">
                <span>Total Paid: {formatINR(loan.totalCollected)}</span>
                <span>Agreement Total: {formatINR(loan.totalPayable)}</span>
              </div>
            </div>
          </div>

          <div className="mt-7 space-y-3 border-t border-slate-100 pt-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {loan.status !== 'Closed' ? (
                <>
                  <div className="text-xs text-slate-600">
                    {emiProgress.partialPaidTowardNextEmi > 0 ? (
                      <>
                        EMI #{emiProgress.effectiveEmisPaid + 1} Bal:{' '}
                        <strong className="font-mono text-amber-800">
                          {formatINR(emiProgress.nextEmiBalanceDue)}
                        </strong>{' '}
                        due {formatIndianDate(emiProgress.effectiveNextDueDate)}{' '}
                        <span className="text-slate-500">
                          ({formatINR(emiProgress.partialPaidTowardNextEmi)} part paid of{' '}
                          {formatINR(emiProgress.nextEmiAmount)})
                        </span>
                      </>
                    ) : (
                      <>
                        Next EMI:{' '}
                        <strong className="font-mono text-slate-900">
                          {formatINR(loan.emiAmount)}
                        </strong>{' '}
                        due {formatIndianDate(emiProgress.effectiveNextDueDate)}
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onPayNow(loan.id)}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#0d6e5d] px-4 py-2 text-sm font-medium text-white hover:bg-[#0a574a] whitespace-nowrap shrink-0"
                  >
                    <IndianRupee className="h-4 w-4" />
                    Pay EMI Now
                    <ArrowUpRight className="h-4 w-4" />
                  </button>
                </>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3 w-full">
                  <div className="text-sm font-medium text-emerald-800">
                    Loan settled in full. Form-35 Hypothecation Termination NOC ready for{' '}
                    {loan.vehicle.rtoNumber}.
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowNocModal(true)}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#0d6e5d] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0a574a] whitespace-nowrap shrink-0"
                  >
                    <FileCheck2 className="h-4 w-4" />
                    Print NOC &amp; Closure Letter
                  </button>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <a
                href={formatTelHref(loan.borrower.mobile)}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
              >
                <Phone className="h-3.5 w-3.5 text-[#0d6e5d]" />
                Call {loan.borrower.mobile}
              </a>
              <a
                href={buildWhatsAppUrl(
                  loan.borrower.mobile,
                  buildWhatsAppReminderText(loan, businessName, upiHandle),
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#16a34a] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#15803d] whitespace-nowrap"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                WhatsApp Message
              </a>
              {loanReceipts.length > 0 && (
                <button
                  type="button"
                  onClick={() => onSelectReceipt(loanReceipts[0])}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                >
                  <ReceiptText className="h-3.5 w-3.5 text-[#0d6e5d]" />
                  Latest EMI Receipt
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowStatementModal(true)}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
              >
                <Printer className="h-3.5 w-3.5 text-[#0d6e5d]" />
                Print Statement
              </button>
              <button
                type="button"
                onClick={openDocumentsTab}
                className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  activeTab === 'documents'
                    ? 'border-[#0d6e5d] bg-emerald-50 text-[#0d6e5d]'
                    : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                }`}
              >
                <FolderLock className="h-3.5 w-3.5 text-[#0d6e5d]" />
                Documents ({loan.documents?.length ?? 0})
              </button>
              <button
                type="button"
                onClick={() => setEditingLoan(true)}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
              >
                <Pencil className="h-3.5 w-3.5 text-[#0d6e5d]" />
                Edit Details
              </button>
              <button
                type="button"
                onClick={() => onAddAnotherVehicle(loan)}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5 text-[#0d6e5d]" />
                {customerVehicles.length > 1
                  ? `Add Vehicle #${customerVehicles.length + 1}`
                  : 'Add 2nd Vehicle'}
              </button>
              {loan.status !== 'Closed' && (
                <button
                  type="button"
                  onClick={() => setShowRefinanceModal(true)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[#0d6e5d]/40 bg-emerald-50/70 px-3 py-1.5 text-xs font-semibold text-[#0d6e5d] hover:bg-emerald-50 whitespace-nowrap"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Top-Up / Refinance
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Right: 3-Wheeler Studio Photo */}
        <div className="lg:col-span-5 relative min-h-[240px] lg:min-h-full border-t lg:border-t-0 lg:border-l border-slate-200 bg-slate-100">
          <img
            src={
              resolvedCoverUrl ||
              CATEGORY_FALLBACK_IMG[loan.vehicle.category] ||
              CATEGORY_FALLBACK_IMG['Passenger Auto']
            }
            alt={`${loan.vehicle.make} ${loan.vehicle.model}`}
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover"
          />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/90 via-slate-950/45 to-transparent px-5 pb-4 pt-12 text-white">
            <div className="font-mono text-sm font-semibold">{loan.vehicle.rtoNumber}</div>
            <div className="mt-0.5 text-xs text-slate-200">
              {loan.vehicle.category} · Chassis ••••{loan.vehicle.chassisLast6} · Insurance till{' '}
              {formatIndianDate(loan.vehicle.insuranceValidTill)}
            </div>
          </div>
        </div>
      </section>

      {/* 4-Column Loan & Foreclosure Terms Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 rounded-xl border border-slate-200 bg-white">
        <div className="p-5">
          <div className="text-xs text-slate-500">Sanctioned Loan / Down Payment</div>
          <div className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-slate-900">
            {formatINR(loan.principalAmount)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Down payment {formatINR(loan.vehicle.downPayment)} on {formatINR(loan.vehicle.onRoadPrice)}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-500">Simple Interest Rate & Frequency</div>
          <div className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-slate-900">
            {loan.interestRatePa}% p.a.
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Simple Interest · {loan.frequency} ({loan.tenureMonths}m)
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-500">Early Foreclosure Quote Today</div>
          <div className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-emerald-800">
            {formatINR(foreclosure.netForeclosurePayable)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {foreclosure.earlyClosureRebate > 0
              ? `Includes ${formatINR(foreclosure.earlyClosureRebate)} interest rebate`
              : 'Exact remaining settlement'}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-500">Guarantor & UPI Handle</div>
          <div className="mt-1.5 text-sm font-semibold text-slate-900 truncate">
            {loan.borrower.guarantorName}
          </div>
          <div className="mt-1 font-mono text-xs text-slate-500 truncate">
            UPI: {upiHandle}
          </div>
        </div>
      </section>

      {/* EMI Schedule & Payment Receipts Tabs */}
      <section
        ref={tabsSectionRef}
        className="scroll-mt-4 rounded-xl border border-slate-200 bg-white overflow-hidden min-w-0 max-w-full"
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 px-4 sm:px-6 py-3.5 sm:py-4 min-w-0">
          <div className="flex w-full sm:w-auto max-w-full items-center gap-1 overflow-x-auto no-scrollbar rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setActiveTab('schedule')}
              className={`shrink-0 rounded-md px-3 sm:px-3.5 py-2 sm:py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                activeTab === 'schedule'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              EMI Schedule ({schedule.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('receipts')}
              className={`shrink-0 rounded-md px-3 sm:px-3.5 py-2 sm:py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                activeTab === 'receipts'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Posted Receipts ({loanReceipts.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('documents')}
              className={`shrink-0 inline-flex items-center gap-1.5 rounded-md px-3 sm:px-3.5 py-2 sm:py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                activeTab === 'documents'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FolderLock className="h-3.5 w-3.5 text-[#0d6e5d]" />
              Document Vault ({loan.documents?.length ?? 0})
            </button>
          </div>
          <span className="font-mono text-[11px] sm:text-xs text-slate-500 break-words">
            Disbursed {formatIndianDate(loan.disbursementDate)} · KYC Aadhaar XXXX-{loan.borrower.aadhaarLast4}
          </span>
        </div>

        {activeTab === 'documents' ? (
          <CustomerDocumentVault
            key={loan.id}
            uid={uid}
            loan={loan}
            businessName={businessName}
            branchCity={branchCity}
            supportPhone={supportPhone}
            onDocumentsChanged={onLoanUpdated}
          />
        ) : activeTab === 'schedule' ? (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 pl-6 pr-3">EMI #</th>
                  <th className="px-3 py-3">Due Date</th>
                  <th className="px-3 py-3 text-right">EMI Amount</th>
                  <th className="px-3 py-3 text-right">Principal</th>
                  <th className="px-3 py-3 text-right">Interest</th>
                  <th className="px-3 py-3 text-right">Closing Balance</th>
                  <th className="py-3 pl-3 pr-6 text-right">Status / Receipt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono text-xs tabular-nums">
                {schedule.map((row) => {
                  const rowReceipts = receiptsByInstallment.get(row.installmentNo) ?? [];
                  const matchedReceipt = rowReceipts[0];
                  const displayReceipt =
                    row.status === 'Paid'
                      ? matchedReceipt ?? buildFallbackReceiptForRow(loan, row)
                      : matchedReceipt ?? null;
                  return (
                    <tr
                      key={row.installmentNo}
                      className={
                        row.status === 'Overdue'
                          ? 'bg-red-50/40'
                          : row.status === 'Partially Paid'
                            ? 'bg-amber-50/40'
                            : 'hover:bg-slate-50/70'
                      }
                    >
                      <td className="py-2.5 pl-6 pr-3 text-slate-500">{row.installmentNo}</td>
                      <td className="px-3 py-2.5 font-sans text-slate-800 whitespace-nowrap">
                        {formatIndianDate(row.dueDate)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-medium text-slate-900">
                        {formatINR(row.emiAmount)}
                      </td>
                      <td className="px-3 py-2.5 text-right text-slate-700">
                        {formatINR(row.principalPart)}
                      </td>
                      <td className="px-3 py-2.5 text-right text-slate-500">
                        {formatINR(row.interestPart)}
                      </td>
                      <td className="px-3 py-2.5 text-right text-slate-900">
                        {formatINR(row.closingBalance)}
                      </td>
                      <td className="py-2.5 pl-3 pr-6 text-right font-sans whitespace-nowrap">
                        {row.status === 'Paid' && displayReceipt ? (
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <span className="font-medium text-emerald-700 mr-1">
                              Paid{rowReceipts.length > 1 ? ` (${rowReceipts.length}x)` : ''}
                            </span>
                            <button
                              type="button"
                              onClick={() => onSelectReceipt(displayReceipt)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50"
                            >
                              <ReceiptText className="h-3 w-3 text-[#0d6e5d]" />
                              Receipt
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setEditReceiptTarget({
                                  existingRecord: matchedReceipt,
                                  loan,
                                  installmentNo: row.installmentNo,
                                  defaultDueDate: row.dueDate,
                                  defaultAmount: row.emiAmount,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <Pencil className="h-3 w-3 text-[#0d6e5d]" />
                              Edit
                            </button>
                          </div>
                        ) : row.status === 'Partially Paid' ? (
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            <span className="font-semibold text-amber-700 mr-1">
                              Part Paid {formatINR(row.paidAmount)} · Bal {formatINR(row.balanceDue)}
                            </span>
                            <button
                              type="button"
                              onClick={() => onPayNow(loan.id)}
                              className="inline-flex items-center gap-1 rounded-md bg-[#0d6e5d] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#0a574a] whitespace-nowrap"
                            >
                              <Plus className="h-3 w-3" />
                              Add EMI Paid
                            </button>
                            {displayReceipt && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onSelectReceipt(displayReceipt)}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50"
                                >
                                  <ReceiptText className="h-3 w-3 text-[#0d6e5d]" />
                                  Receipt
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditReceiptTarget({
                                      existingRecord: displayReceipt,
                                      loan,
                                      installmentNo: row.installmentNo,
                                      defaultDueDate: row.dueDate,
                                      defaultAmount: row.emiAmount,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  <Pencil className="h-3 w-3 text-[#0d6e5d]" />
                                  Edit
                                </button>
                              </>
                            )}
                          </div>
                        ) : row.status === 'Overdue' ||
                          row.status === 'Due Next' ||
                          row.installmentNo === emiProgress.effectiveEmisPaid + 1 ? (
                          <div className="inline-flex items-center justify-end gap-2">
                            <span
                              className={
                                row.status === 'Overdue'
                                  ? 'font-semibold text-red-700'
                                  : row.status === 'Due Next'
                                    ? 'font-semibold text-amber-700'
                                    : 'text-slate-500'
                              }
                            >
                              {row.status}
                            </span>
                            {loan.status !== 'Closed' && (
                              <button
                                type="button"
                                onClick={() => onPayNow(loan.id)}
                                className="inline-flex items-center gap-1 rounded-md bg-[#0d6e5d] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#0a574a] whitespace-nowrap"
                              >
                                <Plus className="h-3 w-3" />
                                Add EMI Paid
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-500">{row.status}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : loanReceipts.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-slate-500">
            No EMI receipts posted yet for this 3-wheeler loan.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {loanReceipts.map((rec) => {
              const waHref = buildWhatsAppUrl(
                loan.borrower.mobile,
                buildWhatsAppReceiptText(rec, businessName, loan.nextDueDate, rec.dueDate),
              );
              return (
                <div
                  key={rec.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-6 py-4 hover:bg-slate-50/70"
                >
                  <div>
                    <div className="text-sm font-medium text-slate-900">
                      {rec.kind} · {rec.mode}
                    </div>
                    <div className="mt-0.5 font-mono text-xs text-slate-500">
                      {rec.receiptNumber} · {formatIndianDate(rec.date)} · {rec.referenceId}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 sm:justify-end">
                    <div className="text-left sm:text-right font-mono tabular-nums">
                      <div className="text-sm font-semibold text-emerald-800">
                        {formatINR(rec.totalAmount)}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        {rec.dueDate ? `Due ${formatIndianDate(rec.dueDate)}` : rec.collectedBy}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onSelectReceipt(rec)}
                        className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <ReceiptText className="h-3.5 w-3.5 text-[#0d6e5d]" />
                        Receipt
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setEditReceiptTarget({
                            existingRecord: rec,
                            loan,
                            defaultDueDate: rec.dueDate || loan.nextDueDate,
                            defaultAmount: rec.totalAmount,
                          })
                        }
                        className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <Pencil className="h-3.5 w-3.5 text-[#0d6e5d]" />
                        Edit
                      </button>
                      <a
                        href={waHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[38px] items-center gap-1 rounded-lg bg-[#16a34a] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#15803d] whitespace-nowrap"
                      >
                        <MessageCircle className="h-3.5 w-3.5" />
                        WhatsApp
                      </a>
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
                        className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Void
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {editingLoan && (
        <EditLoanModal
          uid={uid}
          loan={loan}
          existingLoans={loans}
          loanCollections={loanReceipts}
          firms={firms}
          onSaved={onLoanUpdated}
          onClose={() => setEditingLoan(false)}
        />
      )}

      {showNocModal && (
        <NocClosureLetterModal
          loan={loan}
          businessName={businessName}
          branchCity={branchCity}
          registrationNo={registrationNo}
          supportPhone={supportPhone}
          onClose={() => setShowNocModal(false)}
        />
      )}

      {voidTarget && (
        <VoidReceiptModal
          uid={uid}
          target={voidTarget}
          allLoanCollections={loanReceipts}
          onVoided={onLoanUpdated}
          onClose={() => setVoidTarget(null)}
        />
      )}

      {editReceiptTarget && (
        <EditReceiptModal
          uid={uid}
          target={editReceiptTarget}
          onSaved={() => {
            onLoanUpdated();
          }}
          onClose={() => setEditReceiptTarget(null)}
        />
      )}

      {showStatementModal && (
        <CustomerStatementModal
          loan={loan}
          schedule={schedule}
          receipts={loanReceipts}
          businessName={businessName}
          branchCity={branchCity}
          registrationNo={registrationNo}
          supportPhone={supportPhone}
          onClose={() => setShowStatementModal(false)}
        />
      )}

      {showRefinanceModal && loan.status !== 'Closed' && (
        <RefinanceLoanModal
          uid={uid}
          loan={loan}
          existingLoans={loans}
          firms={firms}
          onRefinanced={(newLoanId) => {
            setShowRefinanceModal(false);
            onLoanUpdated();
            onSelectLoan(newLoanId);
          }}
          onClose={() => setShowRefinanceModal(false)}
        />
      )}
    </div>
  );
};
