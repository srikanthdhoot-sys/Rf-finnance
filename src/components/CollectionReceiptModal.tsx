import React, { useState } from 'react';
import {
  X,
  Download,
  Copy,
  Check,
  MessageCircle,
  Phone,
  Printer,
} from 'lucide-react';
import type { CollectionRecord } from '../types/finance.ts';
import {
  buildWhatsAppReceiptText,
  buildWhatsAppUrl,
  formatINR,
  formatIndianDate,
  formatTelHref,
} from '../lib/financeMath.ts';
import { downloadEmiReceiptPdf } from '../lib/pdfExport.ts';

interface CollectionReceiptModalProps {
  record: CollectionRecord;
  businessName: string;
  borrowerMobile?: string;
  currentDueDate?: string;
  nextDueDate?: string;
  onClose: () => void;
}

export const CollectionReceiptModal: React.FC<CollectionReceiptModalProps> = ({
  record,
  businessName,
  borrowerMobile,
  currentDueDate,
  nextDueDate,
  onClose,
}) => {
  const [copied, setCopied] = useState(false);

  const resolvedCurrentDue = currentDueDate || record.dueDate || record.date.slice(0, 10);
  const currentDueDisplay = formatIndianDate(resolvedCurrentDue);
  const dueDateDisplay =
    record.balanceAfter <= 0
      ? 'Loan Closed (NOC Issued)'
      : nextDueDate
        ? formatIndianDate(nextDueDate)
        : '—';

  const receiptText = buildWhatsAppReceiptText(
    record,
    businessName,
    nextDueDate,
    resolvedCurrentDue,
  );
  const waHref = buildWhatsAppUrl(borrowerMobile || '', receiptText);
  const telHref = borrowerMobile ? formatTelHref(borrowerMobile) : '';

  const handleCopyWhatsApp = async () => {
    try {
      await navigator.clipboard.writeText(receiptText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      // Fallback ignored if clipboard unavailable
    }
  };

  const handleDownload = () => {
    const lines = [
      `${businessName.toUpperCase()} — OFFICIAL EMI RECEIPT`,
      '==================================================',
      `Lending Firm:       ${record.firmName}`,
      `Receipt Number:     ${record.receiptNumber}`,
      `Date:               ${formatIndianDate(record.date)}`,
      `Borrower Name:      ${record.borrowerName}`,
      borrowerMobile ? `Mobile Number:      ${borrowerMobile}` : '',
      `Loan Account No:    ${record.loanNumber}`,
      `3-Wheeler RTO No:   ${record.rtoNumber}`,
      '--------------------------------------------------',
      `Payment Type:       ${record.kind}`,
      `Collection Mode:    ${record.mode}`,
      `Ref / UTR No:       ${record.referenceId}`,
      `Collected By:       ${record.collectedBy}`,
      '--------------------------------------------------',
      `Amount Received:    ${formatINR(record.totalAmount)}`,
      `Principal Component:${formatINR(record.principalComponent)}`,
      `Interest Component: ${formatINR(record.interestComponent)}`,
      `Late Fee Paid:      ${formatINR(record.lateFeePaid)}`,
      `Current Due Date:   ${currentDueDisplay}`,
      `Next EMI Due Date:  ${dueDateDisplay}`,
      record.note ? `Remarks:            ${record.note}` : '',
    ].filter(Boolean);

    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Rameshwari-Receipt-${record.receiptNumber}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSavePdf = () => {
    downloadEmiReceiptPdf({
      record,
      businessName,
      borrowerMobile,
      currentDueDate: resolvedCurrentDue,
      nextDueDate,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="receipt-title"
    >
      <div className="printable-receipt flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl sm:rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex shrink-0 items-start justify-between border-b border-slate-200 px-5 sm:px-6 py-4 sm:py-5">
          <div>
            <p className="text-[11px] font-bold tracking-wide text-[#0d6e5d] uppercase">
              {businessName}
            </p>
            <h2 id="receipt-title" className="mt-0.5 text-lg font-bold text-slate-900">
              Official EMI Receipt
            </h2>
            <p className="mt-0.5 font-mono text-xs text-slate-500">
              {record.receiptNumber} · {formatIndianDate(record.date)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close receipt"
            className="no-print rounded-lg p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-5">
          <div className="border-b border-slate-100 pb-4">
            <div className="text-xs text-slate-500">Total Amount Received</div>
            <div className="mt-1 font-mono text-3xl font-semibold tabular-nums text-slate-900">
              {formatINR(record.totalAmount)}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              {record.kind} · Paid via {record.mode}
            </div>
          </div>

          <dl className="divide-y divide-slate-100 text-sm">
            <div className="flex items-center justify-between gap-2 py-2.5">
              <dt className="text-slate-500">Lending Firm</dt>
              <dd className="font-medium text-slate-900 text-right">{record.firmName}</dd>
            </div>
            <div className="flex items-center justify-between gap-2 py-2.5">
              <dt className="text-slate-500">Borrower</dt>
              <dd className="font-medium text-slate-900 text-right">
                <div>{record.borrowerName}</div>
                {borrowerMobile && (
                  <div className="font-mono text-xs text-slate-500">{borrowerMobile}</div>
                )}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2 py-2.5">
              <dt className="text-slate-500">3-Wheeler RTO / Loan</dt>
              <dd className="font-mono text-xs font-medium text-slate-800 text-right">
                {record.rtoNumber} · {record.loanNumber}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2 py-2.5">
              <dt className="text-slate-500">Ref / UTR Number</dt>
              <dd className="font-mono text-xs text-slate-700 text-right">{record.referenceId}</dd>
            </div>
            <div className="flex items-center justify-between gap-2 py-2.5">
              <dt className="text-slate-500">Collected By</dt>
              <dd className="text-slate-800 text-right">{record.collectedBy}</dd>
            </div>
            {record.lateFeePaid > 0 && (
              <div className="flex items-center justify-between gap-2 py-2.5">
                <dt className="text-slate-500">Late Fee Included</dt>
                <dd className="font-mono tabular-nums text-amber-700">
                  {formatINR(record.lateFeePaid)}
                </dd>
              </div>
            )}
            <div className="flex items-center justify-between gap-2 py-2.5">
              <dt className="text-slate-500">Current Due Date</dt>
              <dd className="font-mono text-xs font-semibold text-slate-900">
                {currentDueDisplay}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2 py-2.5">
              <dt className="text-slate-500">Next EMI Due Date</dt>
              <dd className="font-mono text-xs font-semibold text-emerald-800">
                {dueDateDisplay}
              </dd>
            </div>
            {record.note && (
              <div className="py-2.5">
                <dt className="text-xs text-slate-500">Remarks</dt>
                <dd className="mt-1 text-xs text-slate-700">{record.note}</dd>
              </div>
            )}
          </dl>
        </div>

        {/* Direct WhatsApp, Call & Receipt Actions */}
        <div className="no-print shrink-0 border-t border-slate-200 bg-slate-50/70 px-5 sm:px-6 py-4 space-y-2.5">
          <div className="grid grid-cols-2 gap-2">
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl sm:rounded-lg bg-[#16a34a] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#15803d] whitespace-nowrap"
            >
              <MessageCircle className="h-4 w-4" />
              Send WhatsApp
            </a>
            {telHref ? (
              <a
                href={telHref}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl sm:rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap"
              >
                <Phone className="h-4 w-4 text-[#0d6e5d]" />
                Call Customer
              </a>
            ) : (
              <button
                type="button"
                onClick={handleSavePdf}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl sm:rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap"
              >
                <Printer className="h-4 w-4 text-[#0d6e5d]" />
                Save PDF
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {telHref && (
                <button
                  type="button"
                  onClick={handleSavePdf}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Printer className="h-3.5 w-3.5 text-[#0d6e5d]" />
                  Save PDF
                </button>
              )}
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Save File
              </button>
              <button
                type="button"
                onClick={handleCopyWhatsApp}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-emerald-700" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[38px] rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
