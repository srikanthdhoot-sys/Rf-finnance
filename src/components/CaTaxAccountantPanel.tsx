import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calendar,
  CheckCircle2,
  FileDown,
  FileSpreadsheet,
  Landmark,
  Scale,
  ShieldCheck,
} from 'lucide-react';
import type {
  CollectionRecord,
  HandLoan,
  HandLoanPayment,
  OfficeCashbookEntry,
  ThreeWheelerLoan,
} from '../types/finance.ts';
import { formatINR, formatIndianDate, getIndiaTodayIso } from '../lib/financeMath.ts';
import {
  buildCaTaxReport,
  downloadCaTaxSummaryPdf,
  exportCaTaxExcelPack,
  getAvailableFinancialYears,
} from '../lib/taxAccountantExport.ts';

interface CaTaxAccountantPanelProps {
  businessName: string;
  branchCity: string;
  registrationNo: string;
  supportPhone: string;
  firms: string[];
  selectedFirm: string;
  loans: ThreeWheelerLoan[];
  collections: CollectionRecord[];
  handLoans: HandLoan[];
  handLoanPayments: HandLoanPayment[];
  officeCashbook: OfficeCashbookEntry[];
}

export const CaTaxAccountantPanel: React.FC<CaTaxAccountantPanelProps> = ({
  businessName,
  branchCity,
  registrationNo,
  supportPhone,
  firms,
  selectedFirm,
  loans,
  collections,
  handLoans,
  handLoanPayments,
  officeCashbook,
}) => {
  const fyOptions = useMemo(
    () => getAvailableFinancialYears(loans, collections, handLoans, handLoanPayments),
    [loans, collections, handLoans, handLoanPayments],
  );

  const [periodMode, setPeriodMode] = useState<string>(fyOptions[0]?.id ?? 'ALL');
  const [customFrom, setCustomFrom] = useState<string>(fyOptions[0]?.startDate ?? '2025-04-01');
  const [customTo, setCustomTo] = useState<string>(() => getIndiaTodayIso());
  const [exportNote, setExportNote] = useState<string | null>(null);

  const activePeriod = useMemo(() => {
    if (periodMode === 'ALL') {
      return {
        label: 'All-Time Complete Books',
        slug: 'All-Time',
        startDate: '',
        endDate: '',
        fyStartYear: null,
      };
    }
    if (periodMode === 'CUSTOM') {
      return {
        label: `Custom (${formatIndianDate(customFrom)} – ${formatIndianDate(customTo)})`,
        slug: `${customFrom}-to-${customTo}`,
        startDate: customFrom,
        endDate: customTo,
        fyStartYear: null,
      };
    }
    const found = fyOptions.find((f) => f.id === periodMode) ?? fyOptions[0];
    return {
      label: found.label,
      slug: found.id,
      startDate: found.startDate,
      endDate: found.endDate,
      fyStartYear: found.startYear,
    };
  }, [periodMode, fyOptions, customFrom, customTo]);

  const report = useMemo(
    () =>
      buildCaTaxReport({
        businessName,
        branchCity,
        registrationNo,
        supportPhone,
        firms,
        selectedFirm,
        periodLabel: activePeriod.label,
        periodSlug: activePeriod.slug,
        startDate: activePeriod.startDate,
        endDate: activePeriod.endDate,
        fyStartYear: activePeriod.fyStartYear,
        loans,
        collections,
        handLoans,
        handLoanPayments,
        officeCashbook,
      }),
    [
      businessName,
      branchCity,
      registrationNo,
      supportPhone,
      firms,
      selectedFirm,
      activePeriod,
      loans,
      collections,
      handLoans,
      handLoanPayments,
      officeCashbook,
    ],
  );

  const handleDownloadExcel = () => {
    exportCaTaxExcelPack(report);
    setExportNote(
      `Downloaded 8-sheet CA Excel Pack (including Office Expenses P&L) for ${activePeriod.label} (${selectedFirm === 'All' ? 'All Firms' : selectedFirm}).`,
    );
  };

  const handleDownloadPdf = () => {
    downloadCaTaxSummaryPdf(report);
    setExportNote(
      `Downloaded CA Tax Summary PDF for ${activePeriod.label}. Ready to print or forward on WhatsApp to your accountant.`,
    );
  };

  return (
    <div className="space-y-6">
      {/* CA / Tax Export Control Header */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Scale className="h-4 w-4 text-[#0d6e5d]" />
              <h1 className="text-lg font-bold text-slate-900">
                CA &amp; Income Tax Accountant Export Pack (Indian FY)
              </h1>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Separates <strong>Taxable Interest &amp; Late Fee Income</strong> from{' '}
              <strong>Principal Recovery</strong>, splits <strong>Cash Book vs. Bank/UPI</strong>,
              and generates Tally-ready Excel &amp; CA Summary PDF for{' '}
              <strong className="text-slate-800">
                {selectedFirm === 'All' ? 'All Firms' : selectedFirm}
              </strong>
              .
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadExcel}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#0d6e5d] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0a574a] whitespace-nowrap"
            >
              <FileSpreadsheet className="h-4 w-4" />
              Download CA Excel Pack (8 Sheets .xlsx)
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-50 whitespace-nowrap"
            >
              <FileDown className="h-4 w-4 text-[#0d6e5d]" />
              Download CA Summary PDF
            </button>
          </div>
        </div>

        {/* Financial Year & Custom Range Picker */}
        <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-600">
            <Calendar className="h-3.5 w-3.5 text-[#0d6e5d]" />
            <span>Financial Year:</span>
          </div>
          <select
            aria-label="Select Indian Financial Year"
            value={periodMode}
            onChange={(e) => {
              setPeriodMode(e.target.value);
              setExportNote(null);
            }}
            className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
          >
            {fyOptions.map((fy) => (
              <option key={fy.id} value={fy.id}>
                {fy.label}
              </option>
            ))}
            <option value="ALL">All-Time Complete Books</option>
            <option value="CUSTOM">Custom Date Range...</option>
          </select>

          {periodMode === 'CUSTOM' && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <input
                type="date"
                aria-label="From date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
              <span className="text-slate-400">to</span>
              <input
                type="date"
                aria-label="To date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
            </div>
          )}

          <span className="ml-auto font-mono text-xs text-slate-500">
            {report.totals.receiptCount} vouchers · {report.disbursedLoans.length + report.disbursedHandLoans.length}{' '}
            disbursements
          </span>
        </div>

        {exportNote && (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
            <span>{exportNote}</span>
          </div>
        )}
      </section>

      {/* 4-Column Tax P&L & Balance Sheet Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 rounded-xl border border-slate-200 bg-white">
        <div className="p-5">
          <div className="text-xs font-medium text-emerald-800">Net Taxable Profit (P&amp;L)</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-emerald-800">
            {formatINR(report.totals.netTaxableProfit)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Gross {formatINR(report.totals.totalTaxableIncome)} − Expenses{' '}
            {formatINR(report.totals.deductibleExpenses)}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-500">Cash Book vs. Bank / UPI</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {formatINR(report.totals.totalCollected)}
          </div>
          <div className="mt-1 font-mono text-xs text-slate-600">
            Cash {formatINR(report.totals.cashCollected)} · Bank{' '}
            {formatINR(report.totals.bankDigitalCollected)}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-500">Principal Disbursed vs. Recovered</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {formatINR(report.totals.totalPrincipalDisbursed)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Principal recovered in FY: {formatINR(report.totals.totalPrincipalRecovered)}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-500">Closing Sundry Debtors (Balance Sheet)</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {formatINR(report.totals.totalClosingDebtors)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {report.openLoans.length} 3W loans open
          </div>
        </div>
      </section>

      {/* Firm-Wise Taxable Income & Balance Sheet Schedule */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-[#0d6e5d]" />
            <h2 className="text-sm font-bold text-slate-900">
              Firm-Wise Income Tax P&amp;L &amp; Closing Debtors Summary
            </h2>
          </div>
          <span className="font-mono text-xs text-slate-500">{activePeriod.label}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 font-medium text-slate-500">
                <th className="py-3 pl-6 pr-3">Firm Name</th>
                <th className="px-3 py-3 text-right">3W Interest</th>
                <th className="px-3 py-3 text-right">Gross Revenue</th>
                <th className="px-3 py-3 text-right">Office Expenses</th>
                <th className="px-3 py-3 text-right">Net Taxable Profit</th>
                <th className="px-3 py-3 text-right">Cash Book</th>
                <th className="px-3 py-3 text-right">Bank / UPI</th>
                <th className="py-3 pl-3 pr-6 text-right">Closing Debtors</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {report.firmRows.map((row) => (
                <tr key={row.firmName} className="hover:bg-slate-50/70">
                  <td className="py-3 pl-6 pr-3 font-semibold text-slate-900">{row.firmName}</td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700">
                    {formatINR(row.emiInterestIncome + row.handLoanInterestIncome)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-800">
                    {formatINR(row.totalTaxableIncome)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums text-red-700">
                    {formatINR(row.deductibleExpenses)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums font-semibold text-emerald-800">
                    {formatINR(row.netTaxableProfit)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums text-amber-800">
                    {formatINR(row.cashCollected)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-800">
                    {formatINR(row.bankDigitalCollected)}
                  </td>
                  <td className="py-3 pl-3 pr-6 text-right font-mono tabular-nums font-semibold text-slate-900">
                    {formatINR(row.totalClosingDebtors)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-slate-200 bg-slate-50 font-mono text-xs font-semibold tabular-nums text-slate-900">
                <td className="py-3 pl-6 pr-3 font-sans">Consolidated Total</td>
                <td className="px-3 py-3 text-right">
                  {formatINR(report.totals.emiInterestIncome + report.totals.handLoanInterestIncome)}
                </td>
                <td className="px-3 py-3 text-right">{formatINR(report.totals.totalTaxableIncome)}</td>
                <td className="px-3 py-3 text-right text-red-700">
                  {formatINR(report.totals.deductibleExpenses)}
                </td>
                <td className="px-3 py-3 text-right text-emerald-800">
                  {formatINR(report.totals.netTaxableProfit)}
                </td>
                <td className="px-3 py-3 text-right text-amber-900">
                  {formatINR(report.totals.cashCollected)}
                </td>
                <td className="px-3 py-3 text-right">
                  {formatINR(report.totals.bankDigitalCollected)}
                </td>
                <td className="py-3 pl-3 pr-6 text-right">
                  {formatINR(report.totals.totalClosingDebtors)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      {/* Side-by-Side: Cash vs Bank Tally & Sec 269ST Compliance Check */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-6 rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <div className="flex items-center gap-2">
              <Landmark className="h-4 w-4 text-[#0d6e5d]" />
              <h2 className="text-sm font-bold text-slate-900">
                Cash Book vs. Bank Statement Tally
              </h2>
            </div>
            <span className="font-mono text-xs text-slate-500">For Tally / Bank Reco</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 font-medium text-slate-500">
                  <th className="py-2.5 pl-5 pr-3">Payment Mode</th>
                  <th className="px-3 py-2.5">Ledger Group</th>
                  <th className="px-3 py-2.5 text-right">Vouchers</th>
                  <th className="py-2.5 pl-3 pr-5 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.modeRows.map((m) => (
                  <tr key={m.mode} className="hover:bg-slate-50/60">
                    <td className="py-2.5 pl-5 pr-3 font-semibold text-slate-900">{m.mode}</td>
                    <td className="px-3 py-2.5 text-slate-600">{m.group}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">
                      {m.receiptCount}
                    </td>
                    <td className="py-2.5 pl-3 pr-5 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {formatINR(m.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="lg:col-span-6 rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#0d6e5d]" />
              <h2 className="text-sm font-bold text-slate-900">
                Section 269ST Cash Compliance Check
              </h2>
            </div>
            <span className="font-mono text-xs text-slate-500">₹2,00,000 Limit Watch</span>
          </div>
          <div className="p-5">
            {report.cashFlags.length === 0 ? (
              <div className="flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50/70 p-4 text-xs text-emerald-900">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700 mt-0.5" />
                <div>
                  <div className="font-semibold">All Clear for Section 269ST</div>
                  <p className="mt-1 text-emerald-800/90">
                    No customer has cumulative cash receipts of ₹50,000 or more during{' '}
                    {activePeriod.label}.
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                {report.cashFlags.map((flag) => (
                  <div
                    key={`${flag.firmName}-${flag.borrowerName}`}
                    className={`flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-xs ${
                      flag.totalCashInPeriod >= 200000
                        ? 'border-red-200 bg-red-50/70'
                        : 'border-amber-200 bg-amber-50/70'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <AlertTriangle
                        className={`h-4 w-4 shrink-0 mt-0.5 ${
                          flag.totalCashInPeriod >= 200000 ? 'text-red-600' : 'text-amber-600'
                        }`}
                      />
                      <div>
                        <div className="font-semibold text-slate-900">{flag.borrowerName}</div>
                        <div className="text-[11px] text-slate-600">
                          {flag.firmName} · {flag.accountRef} · {flag.cashReceiptCount} cash receipts
                        </div>
                      </div>
                    </div>
                    <div className="text-right font-mono tabular-nums shrink-0">
                      <div className="font-semibold text-slate-900">
                        {formatINR(flag.totalCashInPeriod)}
                      </div>
                      <div className="text-[10px] font-sans font-medium text-amber-800">
                        {flag.severity}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[11px] text-slate-600">
              <strong>What&apos;s inside the CA Excel Pack:</strong> Tax P&amp;L Summary,
              Apr–Mar Monthly Sheet, 3W EMI Vouchers, New FY Disbursements,
              Closing Balance Sheet Debtors, Cash/269ST Audit, and Office Expenses P&amp;L Vouchers.
            </div>
          </div>
        </section>
      </div>

      {/* 12-Month Indian Financial Year Table */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-6 py-4">
          <h2 className="text-sm font-bold text-slate-900">
            Month-by-Month Financial Year Ledger ({report.monthlyRows.length} Months)
          </h2>
          <span className="font-mono text-xs text-slate-500">
            Interest vs. Principal separated for Income Tax filing
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 font-medium text-slate-500">
                <th className="py-3 pl-6 pr-3">Month</th>
                <th className="px-3 py-3 text-right">Disbursed</th>
                <th className="px-3 py-3 text-right">3W Interest</th>
                <th className="px-3 py-3 text-right">Late Fees</th>
                <th className="px-3 py-3 text-right">Taxable Income</th>
                <th className="px-3 py-3 text-right">Principal Recd</th>
                <th className="px-3 py-3 text-right">Cash / Bank</th>
                <th className="py-3 pl-3 pr-6 text-right">Total Recd</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {report.monthlyRows.map((m) => (
                <tr key={m.monthKey} className="hover:bg-slate-50/70">
                  <td className="py-2.5 pl-6 pr-3 font-semibold text-slate-900 whitespace-nowrap">
                    {m.monthLabel}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                    {formatINR(m.disbursed3w)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                    {formatINR(m.emiInterest)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-500">
                    {formatINR(m.lateFees)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-emerald-800">
                    {formatINR(m.totalTaxableIncome)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                    {formatINR(m.principalRecovered)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[11px] text-slate-500 whitespace-nowrap">
                    {formatINR(m.cashCollected)} / {formatINR(m.bankDigitalCollected)}
                  </td>
                  <td className="py-2.5 pl-3 pr-6 text-right font-mono tabular-nums font-semibold text-slate-900">
                    {formatINR(m.totalCollected)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
