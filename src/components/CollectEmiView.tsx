import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ArrowRight,
  Download,
  Copy,
  Check,
  MessageCircle,
  Phone,
  Printer,
} from 'lucide-react';
import type {
  CollectionMode,
  CollectionRecord,
  PaymentKind,
  ThreeWheelerLoan,
} from '../types/finance.ts';
import {
  advanceDueDate,
  buildWhatsAppReceiptText,
  buildWhatsAppReminderText,
  buildWhatsAppUrl,
  computeForeclosureAmount,
  formatINR,
  formatIndianDate,
  formatTelHref,
  getCustomerVehicles,
  getLoanEmiProgress,
  getOverdueDays,
} from '../lib/financeMath.ts';
import { downloadEmiReceiptPdf } from '../lib/pdfExport.ts';
import { cloudCollectEmi } from '../lib/cloudStore.ts';

interface CollectEmiViewProps {
  uid: string;
  loans: ThreeWheelerLoan[];
  initialLoanId?: string;
  businessName: string;
  upiHandle: string;
  isCustomerMode?: boolean;
  onPaymentRecorded: (record: CollectionRecord) => void;
  onDone: () => void;
}

const PAYMENT_KINDS: PaymentKind[] = [
  'Regular EMI',
  'Overdue + Late Fee',
  'Part Payment',
  'Foreclosure',
];

const COLLECTION_MODES: CollectionMode[] = [
  'UPI',
  'Cash',
  'IMPS / Bank',
  'e-NACH',
  'Cheque',
];

export const CollectEmiView: React.FC<CollectEmiViewProps> = ({
  uid,
  loans,
  initialLoanId,
  businessName,
  upiHandle,
  isCustomerMode = false,
  onPaymentRecorded,
  onDone,
}) => {
  const openLoans = useMemo(() => loans.filter((l) => l.status !== 'Closed'), [loans]);
  const [selectedLoanId, setSelectedLoanId] = useState<string>(
    initialLoanId && openLoans.some((l) => l.id === initialLoanId)
      ? initialLoanId
      : openLoans[0]?.id ?? '',
  );

  const activeLoan = useMemo(
    () => openLoans.find((l) => l.id === selectedLoanId) ?? openLoans[0] ?? null,
    [openLoans, selectedLoanId],
  );

  const customerOpenVehicles = useMemo(
    () => (activeLoan ? getCustomerVehicles(openLoans, activeLoan) : []),
    [openLoans, activeLoan],
  );

  const [kind, setKind] = useState<PaymentKind>('Regular EMI');
  const [mode, setMode] = useState<CollectionMode>(isCustomerMode ? 'UPI' : 'Cash');
  const [amountInput, setAmountInput] = useState<string>('');
  const [referenceId, setReferenceId] = useState<string>('');
  const [collectedBy, setCollectedBy] = useState<string>(
    isCustomerMode ? 'Customer Self-Pay (UPI)' : '',
  );
  const [waiveLateFee, setWaiveLateFee] = useState<boolean>(false);
  const [note, setNote] = useState<string>('');
  const todayIso = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }, []);
  const yesterdayIso = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }, []);
  const [paymentDate, setPaymentDate] = useState<string>(todayIso);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<CollectionRecord | null>(null);
  const [receiptMobile, setReceiptMobile] = useState<string>('');
  const [receiptCurrentDueDate, setReceiptCurrentDueDate] = useState<string>('');
  const [receiptNextDueDate, setReceiptNextDueDate] = useState<string>('');
  const [copiedWa, setCopiedWa] = useState(false);

  useEffect(() => {
    if (initialLoanId && openLoans.some((l) => l.id === initialLoanId)) {
      setSelectedLoanId(initialLoanId);
    }
  }, [initialLoanId, openLoans]);

  const foreclosure = useMemo(
    () => (activeLoan ? computeForeclosureAmount(activeLoan) : null),
    [activeLoan],
  );

  const emiProgress = useMemo(
    () => (activeLoan ? getLoanEmiProgress(activeLoan) : null),
    [activeLoan],
  );

  useEffect(() => {
    if (!activeLoan) return;
    if (!isCustomerMode) {
      setCollectedBy(activeLoan.fieldAgent || 'Branch Counter');
    }
    if (activeLoan.lateFeeDue > 0 && kind === 'Regular EMI') {
      setKind('Overdue + Late Fee');
    }
  }, [activeLoan?.id, isCustomerMode]);

  useEffect(() => {
    if (!activeLoan || !foreclosure || !emiProgress) return;
    if (kind === 'Regular EMI') {
      setAmountInput(String(Math.min(activeLoan.emiAmount, activeLoan.remainingBalance)));
    } else if (kind === 'Overdue + Late Fee') {
      const fee = waiveLateFee ? 0 : activeLoan.lateFeeDue;
      setAmountInput(
        String(Math.min(activeLoan.emiAmount, activeLoan.remainingBalance) + fee),
      );
    } else if (kind === 'Part Payment') {
      const suggestedPart =
        emiProgress.partialPaidTowardNextEmi > 0 && emiProgress.nextEmiBalanceDue > 0
          ? Math.min(emiProgress.nextEmiBalanceDue, activeLoan.remainingBalance)
          : Math.min(5000, activeLoan.remainingBalance);
      setAmountInput(String(suggestedPart));
    } else if (kind === 'Foreclosure') {
      const fcPayable = waiveLateFee
        ? Math.max(0, foreclosure.remainingScheduledBalance - foreclosure.earlyClosureRebate)
        : foreclosure.netForeclosurePayable;
      setAmountInput(String(fcPayable));
    }
    setErrorMsg(null);
  }, [kind, activeLoan, foreclosure, emiProgress, waiveLateFee]);

  const numericAmount = Math.max(0, Math.round(Number(amountInput) || 0));

  const suggestedForeclosure = useMemo(() => {
    if (!foreclosure) return 0;
    return waiveLateFee
      ? Math.max(0, foreclosure.remainingScheduledBalance - foreclosure.earlyClosureRebate)
      : foreclosure.netForeclosurePayable;
  }, [foreclosure, waiveLateFee]);

  const preview = useMemo(() => {
    if (!activeLoan || !foreclosure || !emiProgress) return null;
    if (kind === 'Foreclosure') {
      const fee = waiveLateFee ? 0 : Math.min(numericAmount, foreclosure.lateFeeDue);
      const settledTowardsBalance = Math.max(0, numericAmount - fee);
      const effectiveRebate = Math.max(0, activeLoan.remainingBalance - settledTowardsBalance);
      return {
        totalPayable: numericAmount,
        lateFeePart: fee,
        rebate: effectiveRebate,
        balanceReduction: activeLoan.remainingBalance,
        projectedBalance: 0,
        projectedEmisPaid: activeLoan.totalEmis,
        projectedPartialPaid: 0,
        projectedNextDueDate: '',
      };
    }
    const feeDue = waiveLateFee ? 0 : activeLoan.lateFeeDue;
    const lateFeePart =
      feeDue > 0 && (kind === 'Overdue + Late Fee' || numericAmount > activeLoan.emiAmount)
        ? Math.min(numericAmount, feeDue)
        : 0;
    const balanceReduction = Math.min(
      activeLoan.remainingBalance,
      Math.max(0, numericAmount - lateFeePart),
    );
    const projectedBalance = Math.max(0, activeLoan.remainingBalance - balanceReduction);
    const scheduledAfter = Math.max(0, activeLoan.totalPayable - projectedBalance);
    const excessBefore =
      activeLoan.emiAmount > 0
        ? Math.max(
            0,
            Math.max(0, activeLoan.totalPayable - activeLoan.remainingBalance) -
              activeLoan.emisPaid * activeLoan.emiAmount,
          )
        : 0;
    const emisCleared =
      activeLoan.emiAmount > 0
        ? Math.floor((excessBefore + balanceReduction) / activeLoan.emiAmount)
        : 0;
    const projectedEmisPaid =
      projectedBalance <= 0
        ? activeLoan.totalEmis
        : Math.min(activeLoan.totalEmis, activeLoan.emisPaid + emisCleared);
    const projectedPartialPaid =
      projectedBalance <= 0 || projectedEmisPaid >= activeLoan.totalEmis
        ? 0
        : Math.max(0, scheduledAfter - projectedEmisPaid * activeLoan.emiAmount);
    const projectedNextDueDate =
      projectedBalance <= 0
        ? ''
        : emisCleared > 0
          ? advanceDueDate(activeLoan.nextDueDate, activeLoan.frequency, emisCleared)
          : activeLoan.nextDueDate;

    return {
      totalPayable: balanceReduction + lateFeePart,
      lateFeePart,
      rebate: 0,
      balanceReduction,
      projectedBalance,
      projectedEmisPaid,
      projectedPartialPaid,
      projectedNextDueDate,
    };
  }, [activeLoan, foreclosure, emiProgress, kind, numericAmount, waiveLateFee]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeLoan || submitting) return;
    setErrorMsg(null);

    if (numericAmount <= 0) {
      setErrorMsg('Enter an amount greater than ₹0.');
      return;
    }

    setSubmitting(true);
    try {
      const { collection: created, loan: updatedLoan } = await cloudCollectEmi(
        uid,
        activeLoan,
        {
          kind,
          mode,
          amount: numericAmount,
          referenceId: referenceId.trim(),
          collectedBy: collectedBy.trim(),
          waiveLateFee,
          note: note.trim(),
          paymentDate: paymentDate || todayIso,
        },
      );
      setReceipt(created);
      setReceiptMobile(activeLoan.borrower.mobile);
      setReceiptCurrentDueDate(created.dueDate || activeLoan.nextDueDate);
      setReceiptNextDueDate(updatedLoan.nextDueDate || activeLoan.nextDueDate);
      setReferenceId('');
      setNote('');
      onPaymentRecorded(created);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not record payment.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyWhatsApp = async (record: CollectionRecord) => {
    try {
      await navigator.clipboard.writeText(
        buildWhatsAppReceiptText(
          record,
          businessName,
          receiptNextDueDate,
          receiptCurrentDueDate,
        ),
      );
      setCopiedWa(true);
      window.setTimeout(() => setCopiedWa(false), 2200);
    } catch {
      // Ignore if clipboard blocked
    }
  };

  const handleDownloadReceipt = (record: CollectionRecord) => {
    const text = buildWhatsAppReceiptText(
      record,
      businessName,
      receiptNextDueDate,
      receiptCurrentDueDate,
    );
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Rameshwari-Receipt-${record.receiptNumber}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (receipt) {
    const currentDueDisplay = formatIndianDate(
      receiptCurrentDueDate || receipt.dueDate || receipt.date.slice(0, 10),
    );
    const dueDateDisplay =
      receipt.balanceAfter <= 0
        ? 'Loan Closed (NOC Issued)'
        : receiptNextDueDate
          ? formatIndianDate(receiptNextDueDate)
          : '—';
    const waReceiptHref = buildWhatsAppUrl(
      receiptMobile,
      buildWhatsAppReceiptText(
        receipt,
        businessName,
        receiptNextDueDate,
        receiptCurrentDueDate,
      ),
    );
    const callHref = receiptMobile ? formatTelHref(receiptMobile) : '';

    return (
      <section className="printable-receipt mx-auto max-w-2xl rounded-2xl sm:rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-700" />
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wide text-[#0d6e5d]">
              {businessName} · Official EMI Receipt
            </p>
            <p className="mt-0.5 font-mono text-xs text-slate-500">
              Receipt {receipt.receiptNumber} · {formatIndianDate(receipt.date)}
            </p>
            <h2 className="mt-1 text-2xl font-bold text-slate-900">
              {formatINR(receipt.totalAmount)} Received ({receipt.mode})
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              {receipt.borrowerName} ({receipt.rtoNumber}) balance updated in real time.
            </p>
          </div>
        </div>

        <dl className="mt-6 divide-y divide-slate-100 border-y border-slate-200 text-sm">
          <div className="flex items-center justify-between py-2.5">
            <dt className="text-slate-500">Lending Firm</dt>
            <dd className="font-medium text-slate-900">{receipt.firmName}</dd>
          </div>
          {receiptMobile && (
            <div className="flex items-center justify-between py-2.5">
              <dt className="text-slate-500">Customer Mobile</dt>
              <dd className="font-mono text-xs text-slate-800">{receiptMobile}</dd>
            </div>
          )}
          <div className="flex items-center justify-between py-2.5">
            <dt className="text-slate-500">Loan Account</dt>
            <dd className="font-mono font-medium text-slate-900">{receipt.loanNumber}</dd>
          </div>
          <div className="flex items-center justify-between py-2.5">
            <dt className="text-slate-500">Payment Type</dt>
            <dd className="font-medium text-slate-900">{receipt.kind}</dd>
          </div>
          <div className="flex items-center justify-between py-2.5">
            <dt className="text-slate-500">UTR / Reference</dt>
            <dd className="font-mono text-xs text-slate-700">{receipt.referenceId}</dd>
          </div>
          <div className="flex items-center justify-between py-2.5">
            <dt className="text-slate-500">Current Due Date</dt>
            <dd className="font-mono text-sm font-semibold text-slate-900">
              {currentDueDisplay}
            </dd>
          </div>
          <div className="flex items-center justify-between py-2.5">
            <dt className="text-slate-500">Next EMI Due Date</dt>
            <dd className="font-mono text-sm font-semibold text-emerald-800">
              {dueDateDisplay}
            </dd>
          </div>
        </dl>

        {/* Primary WhatsApp & Call Actions */}
        <div className="no-print mt-6 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <a
            href={waReceiptHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl sm:rounded-lg bg-[#16a34a] px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#15803d] whitespace-nowrap"
          >
            <MessageCircle className="h-4 w-4" />
            Send Receipt on WhatsApp
          </a>
          {callHref && (
            <a
              href={callHref}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl sm:rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap"
            >
              <Phone className="h-4 w-4 text-[#0d6e5d]" />
              Call {receipt.borrowerName.split(' ')[0]}
            </a>
          )}
        </div>

        <div className="no-print mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                downloadEmiReceiptPdf({
                  record: receipt,
                  businessName,
                  borrowerMobile: receiptMobile,
                  currentDueDate: receiptCurrentDueDate,
                  nextDueDate: receiptNextDueDate,
                })
              }
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Printer className="h-3.5 w-3.5 text-[#0d6e5d]" />
              Save PDF
            </button>
            <button
              type="button"
              onClick={() => handleDownloadReceipt(receipt)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Save File
            </button>
            <button
              type="button"
              onClick={() => handleCopyWhatsApp(receipt)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              {copiedWa ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedWa ? 'Copied' : 'Copy Text'}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {openLoans
              .filter(
                (l) =>
                  l.id !== receipt.loanId &&
                  receiptMobile &&
                  l.borrower.mobile.replace(/\D/g, '').slice(-10) ===
                    receiptMobile.replace(/\D/g, '').slice(-10),
              )
              .map((otherVeh) => (
                <button
                  key={otherVeh.id}
                  type="button"
                  onClick={() => {
                    setSelectedLoanId(otherVeh.id);
                    setReceipt(null);
                  }}
                  className="min-h-[40px] rounded-lg border border-[#0d6e5d]/40 bg-emerald-50/70 px-3.5 py-2 text-xs font-semibold text-[#0d6e5d] hover:bg-emerald-50 whitespace-nowrap shrink-0"
                >
                  Collect {otherVeh.vehicle.rtoNumber}
                </button>
              ))}
            <button
              type="button"
              onClick={() => setReceipt(null)}
              className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              Record Another
            </button>
            <button
              type="button"
              onClick={onDone}
              className="min-h-[40px] rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              Done
            </button>
          </div>
        </div>
      </section>
    );
  }

  if (!activeLoan || !preview || !emiProgress) {
    return (
      <section className="mx-auto max-w-xl rounded-xl border border-slate-200 bg-white p-8 text-center">
        <h2 className="text-lg font-bold text-slate-900">All Active Loans Settled</h2>
        <p className="mt-2 text-sm text-slate-600">
          There are currently no open 3-wheeler loan accounts awaiting EMI payment.
        </p>
        <button
          type="button"
          onClick={onDone}
          className="mt-5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white"
        >
          Back to Dashboard
        </button>
      </section>
    );
  }

  const overdueDays = getOverdueDays(activeLoan);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <form
        onSubmit={handleSubmit}
        className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-6 sm:p-7 space-y-6"
      >
        <div className="border-b border-slate-100 pb-4">
          <p className="text-xs text-slate-500">
            {isCustomerMode
              ? `Direct Customer Payment · UPI ID ${upiHandle}`
              : 'Lender Collection Counter & Field Agent Entry'}
          </p>
          <h1 className="mt-1 text-xl font-bold text-slate-900">
            {isCustomerMode ? 'Pay Your 3-Wheeler EMI' : 'Collect 3-Wheeler EMI Payment'}
          </h1>
        </div>

        {/* Select Borrower Loan */}
        {!isCustomerMode && (
          <div>
            <label htmlFor="loan-select" className="block text-xs font-medium text-slate-600">
              Customer / 3-Wheeler Loan Account
            </label>
            <select
              id="loan-select"
              value={activeLoan.id}
              onChange={(e) => setSelectedLoanId(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
            >
              {openLoans.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.borrower.fullName} — {l.vehicle.rtoNumber} [{l.firmName}] · Bal{' '}
                  {formatINR(l.remainingBalance)}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Quick Multi-Vehicle Switcher when same customer holds 2+ active vehicles */}
        {customerOpenVehicles.length > 1 && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 px-4 py-3 space-y-2">
            <div className="text-xs font-medium text-emerald-950">
              {activeLoan.borrower.fullName} has {customerOpenVehicles.length} active vehicles — select
              which vehicle to post this EMI to:
            </div>
            <div className="flex flex-wrap gap-2">
              {customerOpenVehicles.map((veh, idx) => (
                <button
                  key={veh.id}
                  type="button"
                  onClick={() => setSelectedLoanId(veh.id)}
                  className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                    veh.id === activeLoan.id
                      ? 'border-[#0d6e5d] bg-[#0d6e5d] text-white'
                      : 'border-emerald-300 bg-white text-emerald-950 hover:bg-emerald-50'
                  }`}
                >
                  #{idx + 1} {veh.vehicle.rtoNumber} · EMI {formatINR(veh.emiAmount)}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Payment Kind Tabs */}
        <div>
          <span className="block text-xs font-medium text-slate-600 mb-2">Payment Type</span>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 rounded-lg bg-slate-100 p-1">
            {PAYMENT_KINDS.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKind(k)}
                className={`rounded-md px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  kind === k
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {k === 'Overdue + Late Fee' ? 'EMI + Late Fee' : k}
              </button>
            ))}
          </div>
        </div>

        {/* Amount Input */}
        <div>
          <div className="flex items-center justify-between">
            <label htmlFor="emi-amount-input" className="text-xs font-medium text-slate-600">
              {kind === 'Foreclosure' ? 'Foreclosure Settlement Amount (INR ₹)' : 'Collection Amount (INR ₹)'}
            </label>
            {kind === 'Foreclosure' ? (
              <div className="flex items-center gap-2 font-mono text-xs tabular-nums text-slate-500">
                <span>Suggested: {formatINR(suggestedForeclosure)}</span>
                {numericAmount !== suggestedForeclosure && (
                  <button
                    type="button"
                    onClick={() => setAmountInput(String(suggestedForeclosure))}
                    className="font-sans text-[11px] font-medium text-[#0d6e5d] underline hover:text-[#0a574a]"
                  >
                    Reset
                  </button>
                )}
              </div>
            ) : (
              <span className="font-mono text-xs tabular-nums text-slate-500">
                Standard EMI: {formatINR(activeLoan.emiAmount)}
              </span>
            )}
          </div>
          <div className="relative mt-1.5">
            <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-4 font-mono text-lg text-slate-400">
              ₹
            </span>
            <input
              id="emi-amount-input"
              type="number"
              min={1}
              step={1}
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white py-3 pl-9 pr-4 font-mono text-xl font-semibold tabular-nums text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
            />
          </div>

          {!isCustomerMode && activeLoan.lateFeeDue > 0 && (
            <label className="mt-2.5 flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={waiveLateFee}
                onChange={(e) => setWaiveLateFee(e.target.checked)}
                className="rounded border-slate-300 text-[#0d6e5d]"
              />
              Waive pending late fee ({formatINR(activeLoan.lateFeeDue)}) for this customer
            </label>
          )}
        </div>

        {/* Mode Selector */}
        <div>
          <span className="block text-xs font-medium text-slate-600 mb-2">Payment Mode</span>
          <div className="flex flex-wrap gap-2">
            {(isCustomerMode ? (['UPI', 'IMPS / Bank', 'e-NACH'] as CollectionMode[]) : COLLECTION_MODES).map(
              (m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={`rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    mode === m
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {m}
                </button>
              ),
            )}
          </div>
          {mode === 'UPI' && (
            <p className="mt-2 font-mono text-xs text-slate-500">
              Lender Verified UPI VPA: <strong className="text-slate-800">{upiHandle}</strong>
            </p>
          )}
        </div>

        {/* Payment Date (supports backdated entries) + UTR / Collector */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <div className="flex items-center justify-between gap-1">
              <label htmlFor="emi-payment-date" className="block text-xs font-medium text-slate-600">
                Payment Date
              </label>
              <div className="flex items-center gap-1.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setPaymentDate(todayIso)}
                  className={
                    paymentDate === todayIso
                      ? 'font-semibold text-[#0d6e5d]'
                      : 'text-slate-500 hover:text-slate-900'
                  }
                >
                  Today
                </button>
                <span className="text-slate-300">·</span>
                <button
                  type="button"
                  onClick={() => setPaymentDate(yesterdayIso)}
                  className={
                    paymentDate === yesterdayIso
                      ? 'font-semibold text-[#0d6e5d]'
                      : 'text-slate-500 hover:text-slate-900'
                  }
                >
                  Yesterday
                </button>
              </div>
            </div>
            <input
              id="emi-payment-date"
              type="date"
              max={todayIso}
              value={paymentDate}
              onChange={(e) => setPaymentDate(e.target.value || todayIso)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600">
              UTR / Cash Book Receipt Ref
            </label>
            <input
              type="text"
              placeholder={mode === 'UPI' ? 'e.g. UPI/6331094812' : 'Auto-generated if blank'}
              value={referenceId}
              onChange={(e) => setReferenceId(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
            />
          </div>
          {!isCustomerMode && (
            <div>
              <label className="block text-xs font-medium text-slate-600">Collected By</label>
              <input
                type="text"
                value={collectedBy}
                onChange={(e) => setCollectedBy(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
            </div>
          )}
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-600">Remarks (Optional)</label>
          <input
            type="text"
            placeholder="e.g. Paid at Hadapsar stand / GPay verified"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
          />
        </div>

        {errorMsg && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
            {errorMsg}
          </div>
        )}

        <div className="flex items-center justify-between gap-4 border-t border-slate-100 pt-5">
          <span className="text-xs text-slate-500">
            Updates both lender book and customer passbook instantly.
          </span>
          <button
            type="submit"
            disabled={submitting || preview.totalPayable <= 0}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0d6e5d] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#0a574a] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {submitting
              ? 'Posting...'
              : `Confirm ${formatINR(preview.totalPayable)}`}
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </form>

      {/* Right: Real-Time Balance Impact Preview */}
      <aside className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-6 space-y-5">
        <div className="border-b border-slate-100 pb-4">
          <div className="font-mono text-xs text-slate-500">
            {activeLoan.loanNumber} · {activeLoan.vehicle.rtoNumber}
          </div>
          <h2 className="mt-1 text-base font-semibold text-slate-900">
            {activeLoan.borrower.fullName}
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            <strong className="font-medium text-slate-800">{activeLoan.firmName}</strong> ·{' '}
            {activeLoan.vehicle.make} {activeLoan.vehicle.model} ({activeLoan.vehicle.fuelType})
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <a
              href={formatTelHref(activeLoan.borrower.mobile)}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
            >
              <Phone className="h-3.5 w-3.5 text-[#0d6e5d]" />
              Call Customer
            </a>
            <a
              href={buildWhatsAppUrl(
                activeLoan.borrower.mobile,
                buildWhatsAppReminderText(activeLoan, businessName, upiHandle),
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-[#16a34a] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#15803d] whitespace-nowrap"
            >
              <MessageCircle className="h-3.5 w-3.5" />
              WhatsApp
            </a>
          </div>
        </div>

        <dl className="divide-y divide-slate-100 text-sm">
          <div className="flex items-center justify-between py-2.5">
            <dt className="text-slate-500">Current Balance</dt>
            <dd className="font-mono tabular-nums text-slate-900">
              {formatINR(activeLoan.remainingBalance)}
            </dd>
          </div>
          <div className="flex items-center justify-between py-2.5">
            <dt className="text-slate-500">EMIs Progress</dt>
            <dd className="font-mono tabular-nums text-slate-700 text-right">
              {emiProgress.effectiveEmisPaid} of {activeLoan.totalEmis} paid
              {emiProgress.partialPaidTowardNextEmi > 0 && (
                <div className="text-[11px] font-medium text-amber-700">
                  +{formatINR(emiProgress.partialPaidTowardNextEmi)} part paid on #
                  {emiProgress.effectiveEmisPaid + 1} (Bal {formatINR(emiProgress.nextEmiBalanceDue)})
                </div>
              )}
            </dd>
          </div>
          <div className="flex items-center justify-between py-2.5">
            <dt className="text-slate-500">Next Due Date</dt>
            <dd
              className={`font-mono text-xs ${
                overdueDays > 0 ? 'font-semibold text-red-700' : 'text-slate-800'
              }`}
            >
              {formatIndianDate(emiProgress.effectiveNextDueDate)}
              {overdueDays > 0 ? ` (${overdueDays}d overdue)` : ''}
            </dd>
          </div>
          {preview.lateFeePart > 0 && (
            <div className="flex items-center justify-between py-2.5">
              <dt className="text-slate-500">Late Fee Settled</dt>
              <dd className="font-mono tabular-nums text-amber-700">
                {formatINR(preview.lateFeePart)}
              </dd>
            </div>
          )}
          {preview.rebate > 0 && (
            <div className="flex items-center justify-between py-2.5">
              <dt className="text-slate-500">Foreclosure Interest Rebate</dt>
              <dd className="font-mono tabular-nums text-emerald-700">
                -{formatINR(preview.rebate)}
              </dd>
            </div>
          )}
          <div className="flex items-center justify-between py-2.5">
            <dt className="font-medium text-slate-700">Balance Reduction</dt>
            <dd className="font-mono tabular-nums font-semibold text-emerald-800">
              -{formatINR(preview.balanceReduction)}
            </dd>
          </div>
          <div className="flex items-center justify-between py-3">
            <dt className="font-semibold text-slate-900">New Live Balance</dt>
            <dd className="font-mono text-lg font-semibold tabular-nums text-slate-900">
              {formatINR(preview.projectedBalance)}
            </dd>
          </div>
          <div className="flex items-center justify-between py-2.5">
            <dt className="text-slate-500">EMIs After Payment</dt>
            <dd className="font-mono text-xs tabular-nums text-right text-emerald-800 font-semibold">
              {preview.projectedEmisPaid} of {activeLoan.totalEmis} paid
              {preview.projectedPartialPaid > 0 && (
                <div className="text-[11px] font-medium text-amber-700">
                  +{formatINR(preview.projectedPartialPaid)} part paid toward #
                  {preview.projectedEmisPaid + 1}
                </div>
              )}
              {preview.projectedBalance > 0 && preview.projectedNextDueDate && (
                <div className="text-[11px] font-normal text-slate-500">
                  Next due {formatIndianDate(preview.projectedNextDueDate)}
                </div>
              )}
            </dd>
          </div>
        </dl>
      </aside>
    </div>
  );
};
