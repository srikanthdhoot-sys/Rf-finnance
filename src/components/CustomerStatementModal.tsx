import React, { useState } from 'react';
import { X, Download, MessageCircle, FileSpreadsheet, FileText } from 'lucide-react';
import * as XLSX from 'xlsx';
import type {
  CollectionRecord,
  EmiScheduleInstallment,
  ThreeWheelerLoan,
} from '../types/finance.ts';
import {
  buildWhatsAppUrl,
  formatINR,
  formatIndianDate,
  getIndiaTodayIso,
  getLoanEmiProgress,
} from '../lib/financeMath.ts';
import { downloadCustomerStatementPdf } from '../lib/pdfExport.ts';

interface CustomerStatementModalProps {
  loan: ThreeWheelerLoan;
  schedule: EmiScheduleInstallment[];
  receipts: CollectionRecord[];
  businessName: string;
  branchCity: string;
  registrationNo: string;
  supportPhone: string;
  onClose: () => void;
}

export const CustomerStatementModal: React.FC<CustomerStatementModalProps> = ({
  loan,
  schedule,
  receipts,
  businessName,
  branchCity,
  registrationNo,
  supportPhone,
  onClose,
}) => {
  const [includeSchedule, setIncludeSchedule] = useState(true);
  const [includeReceipts, setIncludeReceipts] = useState(true);

  const todayIso = getIndiaTodayIso();
  const sortedReceipts = [...receipts].sort((a, b) => a.date.localeCompare(b.date));
  const totalReceiptAmount = sortedReceipts.reduce((s, r) => s + r.totalAmount, 0);
  const emiProgress = getLoanEmiProgress(loan);
  const partialSummarySuffix =
    emiProgress.partialPaidTowardNextEmi > 0
      ? ` + ${formatINR(emiProgress.partialPaidTowardNextEmi)} part paid`
      : '';

  const waStatementSummary = [
    `*${businessName}* (${loan.firmName})`,
    `Loan Account Statement — ${formatIndianDate(todayIso)}`,
    `--------------------------------`,
    `Customer: ${loan.borrower.fullName}`,
    `Loan No: ${loan.loanNumber}`,
    `Vehicle RTO: ${loan.vehicle.rtoNumber} (${loan.vehicle.make} ${loan.vehicle.model})`,
    `Sanctioned Loan: ${formatINR(loan.principalAmount)} @ ${loan.interestRatePa}% p.a. (Simple)`,
    `Agreement Total: ${formatINR(loan.totalPayable)}`,
    `EMIs Paid: ${emiProgress.effectiveEmisPaid} of ${loan.totalEmis}${partialSummarySuffix} (${formatINR(loan.emiAmount)}/${loan.frequency})`,
    `Total Paid: ${formatINR(loan.totalCollected)}`,
    `Remaining Balance: ${formatINR(loan.remainingBalance)}`,
    loan.status !== 'Closed' ? `Next Due Date: ${formatIndianDate(emiProgress.effectiveNextDueDate)}` : `Status: CLOSED IN FULL`,
    `--------------------------------`,
    `Contact office: ${supportPhone}`,
  ].join('\n');

  const handleDownloadExcelStatement = () => {
    const wb = XLSX.utils.book_new();
    const summarySheet = XLSX.utils.json_to_sheet([
      { Field: 'Business', Value: businessName },
      { Field: 'Firm Name', Value: loan.firmName },
      { Field: 'Statement Date', Value: formatIndianDate(todayIso) },
      { Field: 'Loan Number', Value: loan.loanNumber },
      { Field: 'Customer Name', Value: loan.borrower.fullName },
      { Field: 'Mobile', Value: loan.borrower.mobile },
      { Field: 'Address', Value: `${loan.borrower.area}, ${loan.borrower.city}` },
      { Field: 'Guarantor', Value: `${loan.borrower.guarantorName} (${loan.borrower.guarantorMobile})` },
      { Field: 'Vehicle RTO', Value: loan.vehicle.rtoNumber },
      { Field: 'Vehicle', Value: `${loan.vehicle.year} ${loan.vehicle.make} ${loan.vehicle.model} (${loan.vehicle.fuelType})` },
      { Field: 'Sanctioned Principal (INR)', Value: loan.principalAmount },
      { Field: 'Simple Interest Rate', Value: `${loan.interestRatePa}% p.a.` },
      { Field: 'Total Simple Interest (INR)', Value: loan.totalInterest },
      { Field: 'Total Agreement Payable (INR)', Value: loan.totalPayable },
      { Field: 'EMI Amount (INR)', Value: loan.emiAmount },
      { Field: 'EMIs Paid', Value: `${emiProgress.effectiveEmisPaid} / ${loan.totalEmis}${partialSummarySuffix}` },
      { Field: 'Total Paid (INR)', Value: loan.totalCollected },
      { Field: 'Remaining Balance (INR)', Value: loan.remainingBalance },
      { Field: 'Next Due Date', Value: loan.status === 'Closed' ? 'Closed' : formatIndianDate(emiProgress.effectiveNextDueDate) },
      { Field: 'Status', Value: loan.status },
    ]);
    summarySheet['!cols'] = [{ wch: 30 }, { wch: 42 }];
    XLSX.utils.book_append_sheet(wb, summarySheet, 'Loan Summary');

    const scheduleRows = schedule.map((row) => ({
      'EMI #': row.installmentNo,
      'Due Date': formatIndianDate(row.dueDate),
      'EMI Amount (INR)': row.emiAmount,
      'Principal (INR)': row.principalPart,
      'Interest (INR)': row.interestPart,
      'Closing Balance (INR)': row.closingBalance,
      Status:
        row.status === 'Partially Paid'
          ? `Partially Paid (${formatINR(row.paidAmount)} paid / ${formatINR(row.balanceDue)} bal)`
          : row.status,
    }));
    const schedSheet = XLSX.utils.json_to_sheet(scheduleRows);
    schedSheet['!cols'] = [
      { wch: 8 },
      { wch: 15 },
      { wch: 16 },
      { wch: 15 },
      { wch: 15 },
      { wch: 18 },
      { wch: 12 },
    ];
    XLSX.utils.book_append_sheet(wb, schedSheet, 'EMI Schedule');

    const receiptRows =
      sortedReceipts.length > 0
        ? sortedReceipts.map((r) => ({
            Date: formatIndianDate(r.date),
            'Receipt No': r.receiptNumber,
            'Due Date': r.dueDate ? formatIndianDate(r.dueDate) : '—',
            Type: r.kind,
            Mode: r.mode,
            'UTR / Ref': r.referenceId,
            'Amount Paid (INR)': r.totalAmount,
            'Late Fee (INR)': r.lateFeePaid,
            'Collected By': r.collectedBy,
          }))
        : [{ Message: 'No individual receipts posted yet' }];
    const recSheet = XLSX.utils.json_to_sheet(receiptRows);
    recSheet['!cols'] = [
      { wch: 14 },
      { wch: 16 },
      { wch: 14 },
      { wch: 18 },
      { wch: 12 },
      { wch: 18 },
      { wch: 16 },
      { wch: 14 },
      { wch: 18 },
    ];
    XLSX.utils.book_append_sheet(wb, recSheet, 'Posted Receipts');

    const safeName = loan.borrower.fullName.replace(/[^a-zA-Z0-9]+/g, '-');
    XLSX.writeFile(wb, `Statement-${safeName}-${loan.loanNumber}-${todayIso}.xlsx`);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-4 backdrop-blur-xs overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="statement-modal-title"
    >
      <div className="my-auto flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Non-Printable Action Bar */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-[#0d6e5d]" />
            <h2 id="statement-modal-title" className="text-sm font-bold text-slate-900">
              Printable Full Customer Passbook Statement
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                downloadCustomerStatementPdf({
                  loan,
                  schedule,
                  receipts,
                  businessName,
                  branchCity,
                  registrationNo,
                  supportPhone,
                  includeReceipts,
                  includeSchedule,
                })
              }
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#0d6e5d] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0a574a] whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Save / Print PDF
            </button>
            <button
              type="button"
              onClick={handleDownloadExcelStatement}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-[#0d6e5d]" />
              Excel (.xlsx)
            </button>
            <a
              href={buildWhatsAppUrl(loan.borrower.mobile, waStatementSummary)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#16a34a] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#15803d] whitespace-nowrap"
            >
              <MessageCircle className="h-3.5 w-3.5" />
              WhatsApp Summary
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close statement"
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Non-Printable Section Toggles */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-2.5 text-xs text-slate-700">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={includeReceipts}
                onChange={(e) => setIncludeReceipts(e.target.checked)}
                className="rounded border-slate-300 text-[#0d6e5d]"
              />
              Include Posted Receipts ({sortedReceipts.length})
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={includeSchedule}
                onChange={(e) => setIncludeSchedule(e.target.checked)}
                className="rounded border-slate-300 text-[#0d6e5d]"
              />
              Include Full EMI Schedule ({schedule.length} installments)
            </label>
          </div>
          <span className="font-mono text-[11px] text-slate-500">
            A4 Multi-Page Print Ready
          </span>
        </div>

        {/* Printable Statement Body */}
        <div className="overflow-y-auto p-5 sm:p-8">
          <article className="printable-receipt mx-auto max-w-3xl rounded-lg border border-slate-300 bg-white p-6 sm:p-8 text-slate-900 space-y-6">
            {/* Letterhead */}
            <header className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-slate-900 pb-4">
              <div>
                <div className="font-display text-lg font-extrabold uppercase tracking-tight text-slate-900">
                  {businessName}
                </div>
                <div className="text-xs font-semibold text-[#0d6e5d]">
                  Firm: {loan.firmName}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-600">
                  {branchCity} · Reg: <span className="font-mono">{registrationNo}</span> · Phone:{' '}
                  <span className="font-mono">{supportPhone}</span>
                </div>
              </div>
              <div className="text-left sm:text-right">
                <div className="text-sm font-bold uppercase tracking-wide text-slate-900">
                  Customer Loan Statement
                </div>
                <div className="mt-0.5 font-mono text-xs text-slate-600">
                  Loan No: <strong className="text-slate-900">{loan.loanNumber}</strong>
                </div>
                <div className="font-mono text-[11px] text-slate-500">
                  Statement Date: {formatIndianDate(todayIso)}
                </div>
              </div>
            </header>

            {/* Borrower & Vehicle Details */}
            <section className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="rounded-md border border-slate-200 p-3.5 space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Borrower &amp; Guarantor
                </div>
                <div className="text-sm font-bold text-slate-900">{loan.borrower.fullName}</div>
                <div className="font-mono text-slate-700">{loan.borrower.mobile}</div>
                <div className="text-slate-600">
                  {loan.borrower.area}, {loan.borrower.city}
                </div>
                <div className="text-slate-600">
                  KYC Aadhaar: <span className="font-mono">XXXX-{loan.borrower.aadhaarLast4}</span>
                </div>
                <div className="pt-1 border-t border-slate-100 text-slate-600">
                  Guarantor: <strong className="text-slate-800">{loan.borrower.guarantorName}</strong>{' '}
                  (<span className="font-mono">{loan.borrower.guarantorMobile}</span>)
                </div>
              </div>

              <div className="rounded-md border border-slate-200 p-3.5 space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  3-Wheeler Vehicle &amp; Account
                </div>
                <div className="font-mono text-sm font-bold text-slate-900">
                  {loan.vehicle.rtoNumber}
                </div>
                <div className="text-slate-700">
                  {loan.vehicle.year} {loan.vehicle.make} {loan.vehicle.model} ({loan.vehicle.fuelType})
                </div>
                <div className="text-slate-600">
                  Category: {loan.vehicle.category} · Chassis:{' '}
                  <span className="font-mono">••••{loan.vehicle.chassisLast6}</span>
                </div>
                <div className="text-slate-600">
                  HP Status: <strong className="text-slate-800">{loan.vehicle.hypothecationStatus}</strong> ·
                  Ins. till {formatIndianDate(loan.vehicle.insuranceValidTill)}
                </div>
                <div className="pt-1 border-t border-slate-100 text-slate-600">
                  Disbursed: <span className="font-mono">{formatIndianDate(loan.disbursementDate)}</span> ·
                  Agent: {loan.fieldAgent}
                </div>
              </div>
            </section>

            {/* Financial Summary Grid */}
            <section className="grid grid-cols-2 sm:grid-cols-4 border border-slate-300 divide-y sm:divide-y-0 sm:divide-x divide-slate-300 text-xs">
              <div className="p-3">
                <div className="text-[11px] text-slate-500">Principal &amp; Rate</div>
                <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-slate-900">
                  {formatINR(loan.principalAmount)}
                </div>
                <div className="font-mono text-[11px] text-slate-600">
                  {loan.interestRatePa}% p.a. Simple ({loan.tenureMonths}m)
                </div>
              </div>
              <div className="p-3">
                <div className="text-[11px] text-slate-500">Agreement Total</div>
                <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-slate-900">
                  {formatINR(loan.totalPayable)}
                </div>
                <div className="font-mono text-[11px] text-slate-600">
                  EMI: {formatINR(loan.emiAmount)} ({loan.frequency})
                </div>
              </div>
              <div className="p-3">
                <div className="text-[11px] text-slate-500">Total Paid</div>
                <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-emerald-800">
                  {formatINR(loan.totalCollected)}
                </div>
                <div className="font-mono text-[11px] text-slate-600">
                  {emiProgress.effectiveEmisPaid} of {loan.totalEmis} EMIs paid
                  {partialSummarySuffix}
                </div>
              </div>
              <div className="p-3">
                <div className="text-[11px] text-slate-500">Live Balance</div>
                <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-slate-900">
                  {formatINR(loan.remainingBalance)}
                </div>
                <div className="font-mono text-[11px] text-slate-600">
                  {loan.status === 'Closed'
                    ? 'CLOSED IN FULL'
                    : `Next Due: ${formatIndianDate(emiProgress.effectiveNextDueDate)}`}
                </div>
              </div>
            </section>

            {/* Posted Receipts Table */}
            {includeReceipts && (
              <section className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Posted EMI Receipts ({sortedReceipts.length})
                </h3>
                {sortedReceipts.length === 0 ? (
                  <div className="rounded-md border border-slate-200 px-3 py-4 text-center text-xs text-slate-500">
                    No individual receipts posted in the register yet.
                  </div>
                ) : (
                  <table className="w-full border-collapse border border-slate-300 text-[11px]">
                    <thead>
                      <tr className="bg-slate-100 text-left font-semibold text-slate-700">
                        <th className="border border-slate-300 px-2.5 py-1.5">Date</th>
                        <th className="border border-slate-300 px-2.5 py-1.5">Receipt No</th>
                        <th className="border border-slate-300 px-2.5 py-1.5">Due Date</th>
                        <th className="border border-slate-300 px-2.5 py-1.5">Mode &amp; Ref</th>
                        <th className="border border-slate-300 px-2.5 py-1.5 text-right">Amount</th>
                        <th className="border border-slate-300 px-2.5 py-1.5 text-right">Late Fee</th>
                      </tr>
                    </thead>
                    <tbody className="font-mono tabular-nums">
                      {sortedReceipts.map((r) => (
                        <tr key={r.id}>
                          <td className="border border-slate-300 px-2.5 py-1.5 font-sans">
                            {formatIndianDate(r.date)}
                          </td>
                          <td className="border border-slate-300 px-2.5 py-1.5">{r.receiptNumber}</td>
                          <td className="border border-slate-300 px-2.5 py-1.5 font-sans">
                            {r.dueDate ? formatIndianDate(r.dueDate) : '—'}
                          </td>
                          <td className="border border-slate-300 px-2.5 py-1.5 font-sans">
                            {r.mode} · <span className="font-mono text-slate-600">{r.referenceId}</span>
                          </td>
                          <td className="border border-slate-300 px-2.5 py-1.5 text-right font-semibold text-emerald-800">
                            {formatINR(r.totalAmount)}
                          </td>
                          <td className="border border-slate-300 px-2.5 py-1.5 text-right text-slate-600">
                            {r.lateFeePaid > 0 ? formatINR(r.lateFeePaid) : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-50 font-mono font-bold tabular-nums">
                        <td colSpan={4} className="border border-slate-300 px-2.5 py-1.5 font-sans">
                          Total Posted Receipts ({sortedReceipts.length})
                        </td>
                        <td className="border border-slate-300 px-2.5 py-1.5 text-right">
                          {formatINR(totalReceiptAmount)}
                        </td>
                        <td className="border border-slate-300 px-2.5 py-1.5 text-right">
                          {formatINR(sortedReceipts.reduce((s, r) => s + r.lateFeePaid, 0))}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                )}
              </section>
            )}

            {/* Full EMI Schedule Table */}
            {includeSchedule && (
              <section className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Complete EMI Schedule ({schedule.length} Installments)
                </h3>
                <table className="w-full border-collapse border border-slate-300 text-[11px]">
                  <thead>
                    <tr className="bg-slate-100 text-left font-semibold text-slate-700">
                      <th className="border border-slate-300 px-2 py-1.5">EMI #</th>
                      <th className="border border-slate-300 px-2 py-1.5">Due Date</th>
                      <th className="border border-slate-300 px-2 py-1.5 text-right">EMI Amount</th>
                      <th className="border border-slate-300 px-2 py-1.5 text-right">Principal</th>
                      <th className="border border-slate-300 px-2 py-1.5 text-right">Interest</th>
                      <th className="border border-slate-300 px-2 py-1.5 text-right">Closing Bal</th>
                      <th className="border border-slate-300 px-2 py-1.5 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="font-mono tabular-nums">
                    {schedule.map((row) => (
                      <tr key={row.installmentNo}>
                        <td className="border border-slate-300 px-2 py-1 text-slate-600">
                          {row.installmentNo}
                        </td>
                        <td className="border border-slate-300 px-2 py-1 font-sans">
                          {formatIndianDate(row.dueDate)}
                        </td>
                        <td className="border border-slate-300 px-2 py-1 text-right font-medium">
                          {formatINR(row.emiAmount)}
                        </td>
                        <td className="border border-slate-300 px-2 py-1 text-right text-slate-700">
                          {formatINR(row.principalPart)}
                        </td>
                        <td className="border border-slate-300 px-2 py-1 text-right text-slate-600">
                          {formatINR(row.interestPart)}
                        </td>
                        <td className="border border-slate-300 px-2 py-1 text-right">
                          {formatINR(row.closingBalance)}
                        </td>
                        <td className="border border-slate-300 px-2 py-1 text-right font-sans font-medium">
                          <span
                            className={
                              row.status === 'Paid'
                                ? 'text-emerald-700'
                                : row.status === 'Partially Paid'
                                  ? 'text-amber-700'
                                  : row.status === 'Overdue'
                                    ? 'text-red-700'
                                    : row.status === 'Due Next'
                                      ? 'text-amber-700'
                                      : 'text-slate-500'
                            }
                          >
                            {row.status === 'Partially Paid'
                              ? `Part Paid (${formatINR(row.paidAmount)} / Bal ${formatINR(row.balanceDue)})`
                              : row.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}

            {/* Statement Footer */}
            <footer className="flex flex-wrap items-end justify-between gap-4 border-t border-slate-300 pt-5 text-[11px] text-slate-600">
              <div>
                <div>Computer-generated passbook statement from {businessName}.</div>
                <div>Generated on {formatIndianDate(todayIso)} · E.&amp;O.E.</div>
              </div>
              <div className="text-right">
                <div className="h-8 w-44 border-b border-dashed border-slate-400" />
                <div className="mt-1 font-semibold text-slate-900">For {loan.firmName}</div>
              </div>
            </footer>
          </article>
        </div>
      </div>
    </div>
  );
};
