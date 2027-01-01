import React, { useMemo, useState } from 'react';
import { Copy, Check, IndianRupee, Phone, MessageCircle } from 'lucide-react';
import type { ThreeWheelerLoan } from '../types/finance.ts';
import {
  buildWhatsAppReminderText,
  buildWhatsAppUrl,
  formatINR,
  formatIndianDate,
  formatTelHref,
  getDaysDeltaFromToday,
  getLoanEmiProgress,
  getOverdueDays,
} from '../lib/financeMath.ts';

interface OverdueQueueViewProps {
  loans: ThreeWheelerLoan[];
  firms: string[];
  businessName: string;
  upiHandle: string;
  nowMs: number;
  onCollectEmi: (loanId: string) => void;
  onOpenPassbook: (loanId: string) => void;
}

export const OverdueQueueView: React.FC<OverdueQueueViewProps> = ({
  loans,
  firms,
  businessName,
  upiHandle,
  nowMs,
  onCollectEmi,
  onOpenPassbook,
}) => {
  const [selectedFirm, setSelectedFirm] = useState<string>('All');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const queue = useMemo(() => {
    return loans
      .filter((l) => l.status !== 'Closed')
      .filter((l) => selectedFirm === 'All' || l.firmName === selectedFirm)
      .map((l) => {
        const progress = getLoanEmiProgress(l);
        return {
          loan: l,
          overdueDays: getOverdueDays(l, nowMs),
          daysDelta: getDaysDeltaFromToday(l.nextDueDate, nowMs),
          emiBalanceDue:
            progress.partialPaidTowardNextEmi > 0
              ? progress.nextEmiBalanceDue
              : l.emiAmount,
        };
      })
      .filter((item) => item.overdueDays > 0 || item.daysDelta <= 10)
      .sort((a, b) => a.daysDelta - b.daysDelta);
  }, [loans, selectedFirm, nowMs]);

  const overdueOnly = queue.filter((q) => q.overdueDays > 0);
  const totalDemand = queue.reduce(
    (sum, item) => sum + item.emiBalanceDue + item.loan.lateFeeDue,
    0,
  );

  const handleCopyReminder = async (loan: ThreeWheelerLoan) => {
    const msg = buildWhatsAppReminderText(loan, businessName, upiHandle);
    try {
      await navigator.clipboard.writeText(msg);
      setCopiedId(loan.id);
      window.setTimeout(() => setCopiedId(null), 2200);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div className="space-y-6">
      <section className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 rounded-xl border border-slate-200 bg-white">
        <div className="p-5">
          <div className="text-xs text-slate-500">Overdue 3-Wheeler Accounts</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-red-700">
            {overdueOnly.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">Requires immediate field or UPI follow-up</div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-500">Upcoming Due (Next 10 Days)</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-amber-700">
            {queue.length - overdueOnly.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">Send WhatsApp reminder ahead of due date</div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-500">Total Collection Demand</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {formatINR(totalDemand)}
          </div>
          <div className="mt-1 text-xs text-slate-500">EMIs + pending late fees in queue</div>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-6 py-5">
          <div>
            <h1 className="text-lg font-bold text-slate-900">
              Overdue & Upcoming Collection Queue
            </h1>
            <p className="mt-0.5 text-xs text-slate-500">
              Copy a ready-to-send WhatsApp EMI reminder with your UPI ID ({upiHandle}) or post a collection directly.
            </p>
          </div>
          <select
            aria-label="Filter overdue queue by firm"
            value={selectedFirm}
            onChange={(e) => setSelectedFirm(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 focus:border-[#0d6e5d] focus:outline-none"
          >
            <option value="All">All 3 Firms</option>
            {firms.map((firm) => (
              <option key={firm} value={firm}>
                {firm}
              </option>
            ))}
          </select>
        </div>

        {queue.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-semibold text-emerald-800">
              All 3-wheeler accounts are current
            </p>
            <p className="mt-1 text-xs text-slate-500">
              No overdue EMIs or payments due in the next 10 days for this selection.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {queue.map(({ loan, overdueDays, daysDelta, emiBalanceDue }) => (
              <div
                key={loan.id}
                className="flex flex-col md:flex-row md:items-center justify-between gap-4 px-6 py-4 transition-colors hover:bg-slate-50/70"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 text-sm">
                    <button
                      type="button"
                      onClick={() => onOpenPassbook(loan.id)}
                      className="font-semibold text-slate-900 hover:text-[#0d6e5d] hover:underline"
                    >
                      {loan.borrower.fullName}
                    </button>
                    <span className="text-slate-400" aria-hidden="true">·</span>
                    <span className="text-xs font-medium text-slate-700">{loan.firmName}</span>
                    <span className="text-slate-400" aria-hidden="true">·</span>
                    <span
                      className={`text-xs font-semibold ${
                        overdueDays > 0 ? 'text-red-700' : 'text-amber-700'
                      }`}
                    >
                      {overdueDays > 0
                        ? `${overdueDays} Days Overdue (DPD)`
                        : daysDelta === 0
                          ? 'Due Today'
                          : `Due in ${daysDelta} days`}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500">
                    <span className="font-mono font-medium text-slate-700">
                      {loan.vehicle.rtoNumber}
                    </span>{' '}
                    · {loan.vehicle.make} {loan.vehicle.model} · {loan.borrower.mobile} · Agent:{' '}
                    {loan.fieldAgent}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4 md:justify-end shrink-0">
                  <div className="text-left md:text-right font-mono tabular-nums">
                    <div className="text-sm font-semibold text-slate-900">
                      {formatINR(emiBalanceDue + loan.lateFeeDue)}
                    </div>
                    <div className="text-xs text-slate-500">
                      Due {formatIndianDate(loan.nextDueDate)}
                      {emiBalanceDue < loan.emiAmount ? ' (part paid)' : ''}
                      {loan.lateFeeDue > 0 ? ` (+${formatINR(loan.lateFeeDue)} fee)` : ''}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={formatTelHref(loan.borrower.mobile)}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      <Phone className="h-3.5 w-3.5 text-[#0d6e5d]" />
                      Call
                    </a>
                    <a
                      href={buildWhatsAppUrl(
                        loan.borrower.mobile,
                        buildWhatsAppReminderText(loan, businessName, upiHandle),
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#16a34a] px-3 py-2 text-xs font-semibold text-white hover:bg-[#15803d] whitespace-nowrap shrink-0"
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      WhatsApp
                    </a>
                    <button
                      type="button"
                      onClick={() => handleCopyReminder(loan)}
                      title="Copy WhatsApp message text"
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      {copiedId === loan.id ? (
                        <Check className="h-3.5 w-3.5 text-emerald-700" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedId === loan.id ? 'Copied' : 'Copy'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onCollectEmi(loan.id)}
                      className="inline-flex min-h-[40px] items-center gap-1 rounded-lg bg-[#0d6e5d] px-3 py-2 text-xs font-medium text-white hover:bg-[#0a574a] whitespace-nowrap shrink-0"
                    >
                      <IndianRupee className="h-3.5 w-3.5" />
                      Collect
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
