import React, { useMemo, useState } from 'react';
import {
  Calendar,
  Check,
  Copy,
  MessageCircle,
  X,
} from 'lucide-react';
import type { LenderPortfolioState } from '../types/finance.ts';
import {
  buildWhatsAppUrl,
  formatINR,
  formatIndianDate,
  getOverdueDays,
} from '../lib/financeMath.ts';

interface OwnerEodSummaryModalProps {
  portfolio: LenderPortfolioState;
  nowMs: number;
  initialFirm?: string;
  onClose: () => void;
}

const OWNER_WA_STORAGE_KEY = 'rameshwari_owner_whatsapp_phone_v1';

function getLocalIsoDate(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export const OwnerEodSummaryModal: React.FC<OwnerEodSummaryModalProps> = ({
  portfolio,
  nowMs,
  initialFirm = 'All',
  onClose,
}) => {
  const todayIso = useMemo(() => getLocalIsoDate(0), []);
  const yesterdayIso = useMemo(() => getLocalIsoDate(-1), []);

  const [reportDate, setReportDate] = useState<string>(todayIso);
  const [selectedFirm, setSelectedFirm] = useState<string>(initialFirm);
  const [includeFirmSplit, setIncludeFirmSplit] = useState<boolean>(true);
  const [includeTopOverdue, setIncludeTopOverdue] = useState<boolean>(true);
  const [copied, setCopied] = useState<boolean>(false);

  const [ownerMobile, setOwnerMobile] = useState<string>(() => {
    try {
      return window.localStorage.getItem(OWNER_WA_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });

  const handleOwnerMobileChange = (val: string) => {
    setOwnerMobile(val);
    try {
      window.localStorage.setItem(OWNER_WA_STORAGE_KEY, val);
    } catch {
      // Ignore storage error
    }
  };

  const allFirms = useMemo(() => {
    const set = new Set<string>(portfolio.lender.firms);
    portfolio.loans.forEach((l) => l.firmName && set.add(l.firmName));
    (portfolio.handLoans ?? []).forEach((h) => h.firmName && set.add(h.firmName));
    return Array.from(set);
  }, [portfolio]);

  const summary = useMemo(() => {
    const matchesFirm = (firm: string) => selectedFirm === 'All' || firm === selectedFirm;
    const matchesDate = (iso: string) => (iso || '').slice(0, 10) === reportDate;

    const dayCollections = portfolio.collections.filter(
      (c) => matchesFirm(c.firmName) && matchesDate(c.date),
    );
    const dayHandPayments = (portfolio.handLoanPayments ?? []).filter(
      (p) => matchesFirm(p.firmName) && matchesDate(p.date),
    );
    const dayCashbook = (portfolio.officeCashbook ?? []).filter(
      (e) => matchesFirm(e.firmName) && matchesDate(e.date),
    );
    const dayInvestorPayouts = (portfolio.investorPayouts ?? []).filter(
      (p) => matchesFirm(p.firmName) && matchesDate(p.date),
    );
    const dayNewLoans = portfolio.loans.filter(
      (l) => matchesFirm(l.firmName) && matchesDate(l.disbursementDate),
    );
    const dayNewHandLoans = (portfolio.handLoans ?? []).filter(
      (h) => matchesFirm(h.firmName) && matchesDate(h.disbursementDate),
    );

    const emiCash = dayCollections
      .filter((c) => c.mode === 'Cash')
      .reduce((s, c) => s + c.totalAmount, 0);
    const emiDigital = dayCollections
      .filter((c) => c.mode !== 'Cash')
      .reduce((s, c) => s + c.totalAmount, 0);
    const emiTotal = emiCash + emiDigital;

    const handCash = dayHandPayments
      .filter((p) => p.mode === 'Cash')
      .reduce((s, p) => s + p.totalAmount, 0);
    const handDigital = dayHandPayments
      .filter((p) => p.mode !== 'Cash')
      .reduce((s, p) => s + p.totalAmount, 0);
    const handTotal = handCash + handDigital;

    const totalCollected = emiTotal + handTotal;
    const totalCashCollected = emiCash + handCash;
    const totalDigitalCollected = emiDigital + handDigital;

    const newLoanPrincipal = dayNewLoans.reduce((s, l) => s + l.principalAmount, 0);
    const newHandPrincipal = dayNewHandLoans.reduce((s, h) => s + h.principalAmount, 0);
    const totalDisbursed = newLoanPrincipal + newHandPrincipal;

    const officeExpenses = dayCashbook
      .filter((e) => e.entryType === 'Expense' || e.entryType === 'Owner Drawing')
      .reduce((s, e) => s + e.amount, 0);
    const cashExpenses = dayCashbook
      .filter(
        (e) =>
          (e.entryType === 'Expense' ||
            e.entryType === 'Owner Drawing' ||
            e.entryType === 'Bank Deposit') &&
          e.mode === 'Cash',
      )
      .reduce((s, e) => s + e.amount, 0);
    const cashCapitalIn = dayCashbook
      .filter((e) => e.entryType === 'Capital Inflow' && e.mode === 'Cash')
      .reduce((s, e) => s + e.amount, 0);

    const investorPayoutTotal = dayInvestorPayouts.reduce((s, p) => s + p.totalAmount, 0);
    const cashInvestorPayout = dayInvestorPayouts
      .filter((p) => p.mode === 'Cash')
      .reduce((s, p) => s + p.totalAmount, 0);

    const netCashInDrawer =
      totalCashCollected + cashCapitalIn - cashExpenses - cashInvestorPayout;

    // Firm-wise collections
    const firmRows = allFirms
      .filter((f) => selectedFirm === 'All' || f === selectedFirm)
      .map((firm) => {
        const fEmi = dayCollections.filter((c) => c.firmName === firm);
        const fHand = dayHandPayments.filter((p) => p.firmName === firm);
        const cash =
          fEmi.filter((c) => c.mode === 'Cash').reduce((s, c) => s + c.totalAmount, 0) +
          fHand.filter((p) => p.mode === 'Cash').reduce((s, p) => s + p.totalAmount, 0);
        const digital =
          fEmi.filter((c) => c.mode !== 'Cash').reduce((s, c) => s + c.totalAmount, 0) +
          fHand.filter((p) => p.mode !== 'Cash').reduce((s, p) => s + p.totalAmount, 0);
        return {
          firm,
          cash,
          digital,
          total: cash + digital,
          receipts: fEmi.length + fHand.length,
        };
      });

    // Top 5 Overdue Accounts (scoped by selectedFirm)
    const overdueList = portfolio.loans
      .filter((l) => matchesFirm(l.firmName) && l.status !== 'Closed')
      .map((l) => ({
        loan: l,
        dpd: getOverdueDays(l, nowMs),
        dueNow: l.emiAmount + l.lateFeeDue,
      }))
      .filter((x) => x.loan.status === 'Overdue' || x.dpd > 0)
      .sort((a, b) => b.dpd - a.dpd || b.dueNow - a.dueNow);

    const totalOverdueCount = overdueList.length;
    const totalOverdueAmount = overdueList.reduce((s, x) => s + x.dueNow, 0);

    const scopedActiveLoans = portfolio.loans.filter(
      (l) => matchesFirm(l.firmName) && l.status !== 'Closed',
    );
    const liveOutstanding = scopedActiveLoans.reduce((s, l) => s + l.remainingBalance, 0);

    return {
      emiReceipts: dayCollections.length,
      handReceipts: dayHandPayments.length,
      emiTotal,
      emiCash,
      emiDigital,
      handTotal,
      handCash,
      handDigital,
      totalCollected,
      totalCashCollected,
      totalDigitalCollected,
      newLoansCount: dayNewLoans.length,
      newLoanPrincipal,
      newHandCount: dayNewHandLoans.length,
      newHandPrincipal,
      totalDisbursed,
      officeExpenses,
      investorPayoutTotal,
      netCashInDrawer,
      firmRows,
      topOverdue: overdueList.slice(0, 5),
      totalOverdueCount,
      totalOverdueAmount,
      liveOutstanding,
    };
  }, [portfolio, reportDate, selectedFirm, allFirms, nowMs]);

  const whatsappText = useMemo(() => {
    const scopeTitle =
      selectedFirm === 'All' ? `All ${allFirms.length} Firms` : selectedFirm;
    const lines: string[] = [
      `*${portfolio.lender.businessName} — Daily Closing Report*`,
      `Date: ${formatIndianDate(reportDate)} | Scope: ${scopeTitle}`,
      ``,
      `*1. TOTAL COLLECTION: ${formatINR(summary.totalCollected)}*`,
      `- Cash Collected: ${formatINR(summary.totalCashCollected)}`,
      `- UPI / Bank / e-NACH: ${formatINR(summary.totalDigitalCollected)}`,
      `- 3W EMIs: ${formatINR(summary.emiTotal)} (${summary.emiReceipts} receipts)`,
    ];

    if (includeFirmSplit && summary.firmRows.length > 1) {
      lines.push(``);
      lines.push(`*2. FIRM-WISE COLLECTION*`);
      for (const row of summary.firmRows) {
        lines.push(
          `- ${row.firm}: ${formatINR(row.total)} (Cash ${formatINR(row.cash)} | UPI/Bank ${formatINR(row.digital)})`,
        );
      }
    }

    lines.push(``);
    lines.push(`*DISBURSEMENTS & OUTFLOWS*`);
    lines.push(
      `- New 3W Loans: ${summary.newLoansCount} (${formatINR(summary.newLoanPrincipal)})`,
    );
    lines.push(`- Office Expenses / Drawings: ${formatINR(summary.officeExpenses)}`);
    if (summary.investorPayoutTotal > 0) {
      lines.push(`- Investor Payouts: ${formatINR(summary.investorPayoutTotal)}`);
    }
    lines.push(`- *Net Cash in Drawer Today: ${formatINR(summary.netCashInDrawer)}*`);

    lines.push(``);
    lines.push(`*PORTFOLIO SNAPSHOT*`);
    lines.push(`- Live 3W Outstanding: ${formatINR(summary.liveOutstanding)}`);
    lines.push(
      `- Overdue Accounts: ${summary.totalOverdueCount} (${formatINR(summary.totalOverdueAmount)} due)`,
    );

    if (includeTopOverdue && summary.topOverdue.length > 0) {
      lines.push(``);
      lines.push(`*TOP OVERDUE FOLLOW-UPS*`);
      summary.topOverdue.forEach((item, idx) => {
        lines.push(
          `${idx + 1}. ${item.loan.borrower.fullName} (${item.loan.vehicle.rtoNumber}) — ${item.dpd}d DPD | Due ${formatINR(item.dueNow)}`,
        );
      });
    }

    lines.push(``);
    lines.push(`— Sent from ${portfolio.lender.businessName}`);
    return lines.join('\n');
  }, [
    portfolio.lender.businessName,
    reportDate,
    selectedFirm,
    allFirms.length,
    summary,
    includeFirmSplit,
    includeTopOverdue,
  ]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(whatsappText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      // Clipboard blocked
    }
  };

  const waHref = buildWhatsAppUrl(ownerMobile, whatsappText);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="my-auto w-full max-w-2xl rounded-2xl bg-white shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              End-of-Day Owner WhatsApp Summary
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Send nightly Cash, UPI, Disbursements, Expenses &amp; Overdue summary to owner or partners.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close EOD summary modal"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="overflow-y-auto p-6 space-y-5">
          {/* Date, Firm & Owner Number Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600">Report Date</label>
              <div className="mt-1 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setReportDate(todayIso)}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    reportDate === todayIso
                      ? 'bg-slate-900 text-white'
                      : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => setReportDate(yesterdayIso)}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    reportDate === yesterdayIso
                      ? 'bg-slate-900 text-white'
                      : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Yesterday
                </button>
              </div>
              <div className="relative mt-1.5">
                <Calendar className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="date"
                  value={reportDate}
                  max={todayIso}
                  onChange={(e) => setReportDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-8 pr-2.5 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="eod-firm-select"
                className="block text-xs font-medium text-slate-600"
              >
                Firm Scope
              </label>
              <select
                id="eod-firm-select"
                value={selectedFirm}
                onChange={(e) => setSelectedFirm(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              >
                <option value="All">All {allFirms.length} Firms</option>
                {allFirms.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>

              <div className="mt-2.5 space-y-1.5">
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeFirmSplit}
                    onChange={(e) => setIncludeFirmSplit(e.target.checked)}
                    className="rounded border-slate-300 text-[#0d6e5d] focus:ring-[#0d6e5d]"
                  />
                  Include firm-wise split
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeTopOverdue}
                    onChange={(e) => setIncludeTopOverdue(e.target.checked)}
                    className="rounded border-slate-300 text-[#0d6e5d] focus:ring-[#0d6e5d]"
                  />
                  Include Top 5 Overdue
                </label>
              </div>
            </div>

            <div>
              <label
                htmlFor="owner-wa-mobile"
                className="block text-xs font-medium text-slate-600"
              >
                Owner / Partner WhatsApp
              </label>
              <input
                id="owner-wa-mobile"
                type="tel"
                value={ownerMobile}
                onChange={(e) => handleOwnerMobileChange(e.target.value)}
                placeholder="Optional (+91 98...)"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0d6e5d] focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Saved automatically. Leave blank to pick a WhatsApp group or contact.
              </p>
            </div>
          </div>

          {/* 4-Column Quick Closing Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 divide-x divide-slate-200 rounded-xl border border-slate-200 bg-slate-50/50">
            <div className="p-3.5">
              <div className="text-[11px] text-slate-500">Total Collected</div>
              <div className="mt-1 font-mono text-base font-semibold tabular-nums text-emerald-800">
                {formatINR(summary.totalCollected)}
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                Cash {formatINR(summary.totalCashCollected)}
              </div>
            </div>
            <div className="p-3.5">
              <div className="text-[11px] text-slate-500">UPI / Bank</div>
              <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900">
                {formatINR(summary.totalDigitalCollected)}
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                {summary.emiReceipts + summary.handReceipts} receipts
              </div>
            </div>
            <div className="p-3.5">
              <div className="text-[11px] text-slate-500">Disbursed / Exp.</div>
              <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900">
                {formatINR(summary.totalDisbursed)}
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                Exp {formatINR(summary.officeExpenses)}
              </div>
            </div>
            <div className="p-3.5">
              <div className="text-[11px] text-slate-500">Net Cash Drawer</div>
              <div
                className={`mt-1 font-mono text-base font-semibold tabular-nums ${
                  summary.netCashInDrawer < 0 ? 'text-red-700' : 'text-[#0d6e5d]'
                }`}
              >
                {formatINR(summary.netCashInDrawer)}
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                {summary.totalOverdueCount} overdue
              </div>
            </div>
          </div>

          {/* Live WhatsApp Message Preview */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-semibold text-slate-700">
                WhatsApp Message Preview
              </span>
              <span className="text-[11px] text-slate-400">
                Formatted for WhatsApp bold headings
              </span>
            </div>
            <pre className="max-h-60 overflow-y-auto whitespace-pre-wrap rounded-xl border border-slate-200 bg-slate-50 p-4 font-mono text-xs leading-relaxed text-slate-800">
              {whatsappText}
            </pre>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-200 bg-slate-50/70 px-6 py-4">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
          >
            {copied ? (
              <>
                <Check className="h-4 w-4 text-emerald-700" />
                Copied Summary
              </>
            ) : (
              <>
                <Copy className="h-4 w-4 text-slate-600" />
                Copy Text
              </>
            )}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] rounded-lg px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100"
            >
              Close
            </button>
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#16a34a] px-4 py-2 text-xs font-semibold text-white hover:bg-[#15803d] whitespace-nowrap"
            >
              <MessageCircle className="h-4 w-4" />
              Send on WhatsApp
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};
