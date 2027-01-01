import React, { useState } from 'react';
import { X, Download, MessageCircle, FileCheck2 } from 'lucide-react';
import type { ThreeWheelerLoan } from '../types/finance.ts';
import {
  buildWhatsAppUrl,
  formatINR,
  formatIndianDate,
  getIndiaTodayIso,
} from '../lib/financeMath.ts';
import { downloadNocClosureLetterPdf } from '../lib/pdfExport.ts';

interface NocClosureLetterModalProps {
  loan: ThreeWheelerLoan;
  businessName: string;
  branchCity: string;
  registrationNo: string;
  supportPhone: string;
  onClose: () => void;
}

export const NocClosureLetterModal: React.FC<NocClosureLetterModalProps> = ({
  loan,
  businessName,
  branchCity,
  registrationNo,
  supportPhone,
  onClose,
}) => {
  const [rtoOffice, setRtoOffice] = useState(
    `Regional Transport Office (RTO), ${loan.borrower.city || branchCity}`,
  );
  const [nocDate, setNocDate] = useState(() => getIndiaTodayIso());

  const nocRefNumber = `NOC/${loan.loanNumber}/${nocDate.replace(/-/g, '').slice(2)}`;
  const closureDate = loan.lastPaymentDate || nocDate;

  const waNocText = [
    `*${businessName}* (${loan.firmName})`,
    `No Objection Certificate (NOC) & Loan Closure Confirmation`,
    `--------------------------------`,
    `NOC Ref: ${nocRefNumber}`,
    `Customer: ${loan.borrower.fullName}`,
    `Loan No: ${loan.loanNumber}`,
    `Vehicle RTO: ${loan.vehicle.rtoNumber} (${loan.vehicle.make} ${loan.vehicle.model})`,
    `Closure Date: ${formatIndianDate(closureDate)}`,
    `Loan Status: CLOSED IN FULL (NIL DUES)`,
    `Hypothecation: NOC Issued / Form-35 Ready for RTO HP Termination`,
    `--------------------------------`,
    `Please collect your signed NOC & Form-35 copy from ${loan.firmName} office.`,
  ].join('\n');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-4 backdrop-blur-xs overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="noc-modal-title"
    >
      <div className="my-auto flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Non-Printable Toolbar */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <FileCheck2 className="h-4 w-4 text-[#0d6e5d]" />
            <h2 id="noc-modal-title" className="text-sm font-bold text-slate-900">
              Printable NOC & RTO Form-35 Closure Letter
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                downloadNocClosureLetterPdf({
                  loan,
                  businessName,
                  branchCity,
                  registrationNo,
                  supportPhone,
                  rtoOffice,
                  nocDate,
                })
              }
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#0d6e5d] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0a574a] whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Save / Print PDF
            </button>
            <a
              href={buildWhatsAppUrl(loan.borrower.mobile, waNocText)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#16a34a] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#15803d] whitespace-nowrap"
            >
              <MessageCircle className="h-3.5 w-3.5" />
              WhatsApp NOC Info
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close NOC letter"
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Non-Printable Quick Customize Bar */}
        <div className="no-print grid grid-cols-1 sm:grid-cols-3 gap-3 border-b border-slate-200 bg-white px-5 py-3">
          <div className="sm:col-span-2">
            <label className="block text-[11px] font-medium text-slate-500">
              Addressed RTO Office (editable before print)
            </label>
            <input
              type="text"
              value={rtoOffice}
              onChange={(e) => setRtoOffice(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500">NOC Issue Date</label>
            <input
              type="date"
              value={nocDate}
              onChange={(e) => setNocDate(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
            />
          </div>
        </div>

        {/* Printable A4 NOC Document */}
        <div className="overflow-y-auto p-6 sm:p-8">
          <article className="printable-receipt mx-auto max-w-2xl rounded-lg border border-slate-300 bg-white p-6 sm:p-8 text-slate-900 space-y-6">
            {/* Official Letterhead */}
            <header className="border-b-2 border-slate-900 pb-4 text-center">
              <div className="font-display text-xl font-extrabold tracking-tight text-slate-900 uppercase">
                {businessName}
              </div>
              <div className="mt-0.5 text-sm font-semibold text-[#0d6e5d]">
                Financier Firm: {loan.firmName}
              </div>
              <div className="mt-1 text-xs text-slate-600">
                {branchCity} · Reg. No: <span className="font-mono">{registrationNo}</span> · Office:{' '}
                <span className="font-mono">{supportPhone}</span>
              </div>
            </header>

            {/* Reference & Date */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <span className="text-slate-500">Ref No: </span>
                <strong className="font-mono text-slate-900">{nocRefNumber}</strong>
              </div>
              <div>
                <span className="text-slate-500">Date: </span>
                <strong className="font-mono text-slate-900">{formatIndianDate(nocDate)}</strong>
              </div>
            </div>

            {/* Title */}
            <div className="text-center">
              <h1 className="text-base font-bold uppercase tracking-wide text-slate-900 underline underline-offset-4">
                No Objection Certificate (NOC) &amp; Loan Closure Letter
              </h1>
              <p className="mt-1 text-xs font-medium text-slate-600">
                For Termination of Hypothecation Agreement (RTO Form-35 Reference)
              </p>
            </div>

            {/* Addressee */}
            <div className="text-xs leading-relaxed text-slate-800">
              <div className="font-semibold">To,</div>
              <div>The Registering Authority,</div>
              <div className="font-medium">{rtoOffice}</div>
            </div>

            {/* Subject & Body */}
            <div className="space-y-3 text-xs leading-relaxed text-slate-800">
              <p>
                <strong>Subject:</strong> No Objection Certificate for cancellation of Hypothecation
                endorsement in respect of 3-Wheeler Vehicle No.{' '}
                <strong className="font-mono">{loan.vehicle.rtoNumber}</strong> (Loan Account{' '}
                <strong className="font-mono">{loan.loanNumber}</strong>).
              </p>
              <p>
                Sir / Madam,
              </p>
              <p>
                This is to certify that <strong>{loan.borrower.fullName}</strong>, residing at{' '}
                <strong>
                  {loan.borrower.area}, {loan.borrower.city}
                </strong>
                , has repaid in full all dues, installments, and closure charges under the Hire
                Purchase / Hypothecation Loan Agreement executed with{' '}
                <strong>{loan.firmName}</strong> ({businessName}). As of{' '}
                <strong>{formatIndianDate(closureDate)}</strong>, the loan account stands{' '}
                <strong>CLOSED WITH NIL BALANCE</strong>.
              </p>
              <p>
                We have <strong>no objection</strong> to the termination/deletion of our
                Hypothecation endorsement from the Registration Certificate (RC) of the vehicle
                detailed below in accordance with Form-35 of the Central Motor Vehicles Rules.
              </p>
            </div>

            {/* Structured Vehicle & Loan Closure Table */}
            <table className="w-full border-collapse border border-slate-300 text-xs">
              <tbody className="divide-y divide-slate-300">
                <tr>
                  <td className="w-2/5 bg-slate-50 px-3 py-2 font-medium text-slate-600 border-r border-slate-300">
                    Borrower / Registered Owner
                  </td>
                  <td className="px-3 py-2 font-semibold text-slate-900">
                    {loan.borrower.fullName} ({loan.borrower.mobile})
                  </td>
                </tr>
                <tr>
                  <td className="bg-slate-50 px-3 py-2 font-medium text-slate-600 border-r border-slate-300">
                    Loan Agreement Number
                  </td>
                  <td className="px-3 py-2 font-mono font-semibold text-slate-900">
                    {loan.loanNumber} · {loan.firmName}
                  </td>
                </tr>
                <tr>
                  <td className="bg-slate-50 px-3 py-2 font-medium text-slate-600 border-r border-slate-300">
                    Vehicle Registration (RTO) No.
                  </td>
                  <td className="px-3 py-2 font-mono font-bold text-slate-900">
                    {loan.vehicle.rtoNumber}
                  </td>
                </tr>
                <tr>
                  <td className="bg-slate-50 px-3 py-2 font-medium text-slate-600 border-r border-slate-300">
                    Vehicle Make, Model &amp; Category
                  </td>
                  <td className="px-3 py-2 text-slate-900">
                    {loan.vehicle.year} {loan.vehicle.make} {loan.vehicle.model} ({loan.vehicle.fuelType}) —{' '}
                    {loan.vehicle.category}
                  </td>
                </tr>
                <tr>
                  <td className="bg-slate-50 px-3 py-2 font-medium text-slate-600 border-r border-slate-300">
                    Chassis Number (Last 6)
                  </td>
                  <td className="px-3 py-2 font-mono text-slate-900">
                    ••••••{loan.vehicle.chassisLast6}
                  </td>
                </tr>
                <tr>
                  <td className="bg-slate-50 px-3 py-2 font-medium text-slate-600 border-r border-slate-300">
                    Sanctioned Principal / Disbursed
                  </td>
                  <td className="px-3 py-2 font-mono tabular-nums text-slate-900">
                    {formatINR(loan.principalAmount)} (Disbursed {formatIndianDate(loan.disbursementDate)})
                  </td>
                </tr>
                <tr>
                  <td className="bg-slate-50 px-3 py-2 font-medium text-slate-600 border-r border-slate-300">
                    Settlement Status &amp; Closure Date
                  </td>
                  <td className="px-3 py-2 font-semibold text-emerald-800">
                    CLOSED — NIL DUES ({formatIndianDate(closureDate)})
                  </td>
                </tr>
              </tbody>
            </table>

            {/* Form-35 Checklist Note */}
            <div className="rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[11px] text-slate-700">
              <strong>Enclosures for RTO Submission:</strong> (1) Original Signed NOC, (2) Two
              signed copies of Form-35 (Notice of Termination of Agreement), (3) Copy of RC &amp;
              Valid Insurance (valid till {formatIndianDate(loan.vehicle.insuranceValidTill)}).
            </div>

            {/* Signatory & Stamp Block */}
            <footer className="grid grid-cols-2 gap-6 pt-8 text-xs">
              <div>
                <div className="h-12 border-b border-dashed border-slate-400" />
                <div className="mt-1.5 font-semibold text-slate-900">{loan.borrower.fullName}</div>
                <div className="text-[11px] text-slate-500">
                  Borrower Signature &amp; NOC Receipt Acknowledgment
                </div>
              </div>
              <div className="text-right">
                <div className="h-12 border-b border-dashed border-slate-400" />
                <div className="mt-1.5 font-semibold text-slate-900">
                  For {loan.firmName}
                </div>
                <div className="text-[11px] text-slate-500">
                  Authorized Signatory &amp; Office Stamp ({businessName})
                </div>
              </div>
            </footer>
          </article>
        </div>
      </div>
    </div>
  );
};
