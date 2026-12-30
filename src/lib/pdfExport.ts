import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type {
  CollectionRecord,
  EmiScheduleInstallment,
  ThreeWheelerLoan,
} from '../types/finance.ts';
import { formatIndianDate, getLoanEmiProgress } from './financeMath.ts';
import { cloudGetLoanDocumentDataUrl } from './cloudStore.ts';

function formatRs(value: number): string {
  const safe = Number.isFinite(value) ? Math.round(value) : 0;
  return `Rs. ${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(safe)}`;
}

function getLastTableY(doc: jsPDF, fallbackY: number): number {
  const withTable = doc as jsPDF & { lastAutoTable?: { finalY?: number } };
  return withTable.lastAutoTable?.finalY ?? fallbackY;
}

function addPageNumbers(doc: jsPDF, footerNote: string): void {
  const pageCount = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(footerNote, 14, pageHeight - 10);
    doc.text(`Page ${i} of ${pageCount}`, pageWidth - 14, pageHeight - 10, { align: 'right' });
  }
}

export function downloadCustomerStatementPdf(params: {
  loan: ThreeWheelerLoan;
  schedule: EmiScheduleInstallment[];
  receipts: CollectionRecord[];
  businessName: string;
  branchCity: string;
  registrationNo: string;
  supportPhone: string;
  includeReceipts: boolean;
  includeSchedule: boolean;
}): void {
  const {
    loan,
    schedule,
    receipts,
    businessName,
    branchCity,
    registrationNo,
    supportPhone,
    includeReceipts,
    includeSchedule,
  } = params;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const todayIso = new Date().toISOString().slice(0, 10);

  // Letterhead
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(15, 23, 42);
  doc.text(businessName.toUpperCase(), 14, 16);

  doc.setFontSize(10);
  doc.setTextColor(13, 110, 93);
  doc.text(`Financier Firm: ${loan.firmName}`, 14, 22);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`${branchCity}  |  Reg: ${registrationNo}  |  Phone: ${supportPhone}`, 14, 27);

  // Right header block
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('CUSTOMER LOAN STATEMENT', pageWidth - 14, 16, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`Loan No: ${loan.loanNumber}`, pageWidth - 14, 22, { align: 'right' });
  doc.text(`Statement Date: ${formatIndianDate(todayIso)}`, pageWidth - 14, 27, { align: 'right' });

  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.5);
  doc.line(14, 30, pageWidth - 14, 30);

  // Borrower & Vehicle Details Table
  autoTable(doc, {
    startY: 34,
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 2.5, textColor: [15, 23, 42] },
    headStyles: { fillColor: [241, 245, 249], textColor: [51, 65, 85], fontStyle: 'bold' },
    head: [['Borrower & Guarantor Details', '3-Wheeler Vehicle & Account Details']],
    body: [
      [
        `Name: ${loan.borrower.fullName}\nMobile: ${loan.borrower.mobile}\nAddress: ${loan.borrower.area}, ${loan.borrower.city}\nKYC Aadhaar: XXXX-${loan.borrower.aadhaarLast4}\nGuarantor: ${loan.borrower.guarantorName} (${loan.borrower.guarantorMobile})`,
        `RTO No: ${loan.vehicle.rtoNumber}\nVehicle: ${loan.vehicle.year} ${loan.vehicle.make} ${loan.vehicle.model} (${loan.vehicle.fuelType})\nCategory: ${loan.vehicle.category}  |  Chassis: ****${loan.vehicle.chassisLast6}\nHP Status: ${loan.vehicle.hypothecationStatus}  |  Ins. till: ${formatIndianDate(loan.vehicle.insuranceValidTill)}\nDisbursed: ${formatIndianDate(loan.disbursementDate)}  |  Agent: ${loan.fieldAgent}`,
      ],
    ],
    margin: { left: 14, right: 14 },
  });

  // Financial Summary Strip
  const summaryStartY = getLastTableY(doc, 65) + 4;
  const emiProgress = getLoanEmiProgress(loan);
  const partialLine =
    emiProgress.partialPaidTowardNextEmi > 0
      ? ` (+${formatRs(emiProgress.partialPaidTowardNextEmi)} part)`
      : '';
  autoTable(doc, {
    startY: summaryStartY,
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 2.5, halign: 'left' },
    headStyles: { fillColor: [13, 110, 93], textColor: [255, 255, 255], fontStyle: 'bold' },
    head: [['Principal & Rate', 'Agreement Total', 'Total Paid', 'Live Balance']],
    body: [
      [
        `${formatRs(loan.principalAmount)}\n${loan.interestRatePa}% p.a. Simple (${loan.tenureMonths}m)`,
        `${formatRs(loan.totalPayable)}\nEMI: ${formatRs(loan.emiAmount)} (${loan.frequency})`,
        `${formatRs(loan.totalCollected)}\n${emiProgress.effectiveEmisPaid} of ${loan.totalEmis} EMIs${partialLine}`,
        `${formatRs(loan.remainingBalance)}\n${loan.status === 'Closed' ? 'CLOSED IN FULL' : `Next Due: ${formatIndianDate(emiProgress.effectiveNextDueDate)}`}`,
      ],
    ],
    margin: { left: 14, right: 14 },
  });

  let nextY = getLastTableY(doc, 92) + 6;

  // Posted Receipts Section
  if (includeReceipts) {
    const sortedReceipts = [...receipts].sort((a, b) => a.date.localeCompare(b.date));
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(`POSTED EMI RECEIPTS (${sortedReceipts.length})`, 14, nextY);

    if (sortedReceipts.length === 0) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(100, 116, 139);
      doc.text('No individual receipts posted in the register yet.', 14, nextY + 5);
      nextY += 11;
    } else {
      const totalPaid = sortedReceipts.reduce((s, r) => s + r.totalAmount, 0);
      const totalLate = sortedReceipts.reduce((s, r) => s + r.lateFeePaid, 0);
      autoTable(doc, {
        startY: nextY + 2,
        theme: 'grid',
        styles: { fontSize: 8, cellPadding: 2, textColor: [15, 23, 42] },
        headStyles: { fillColor: [241, 245, 249], textColor: [51, 65, 85], fontStyle: 'bold' },
        footStyles: { fillColor: [248, 250, 252], textColor: [15, 23, 42], fontStyle: 'bold' },
        head: [['Date', 'Receipt No', 'Due Date', 'Mode & Ref', 'Amount', 'Late Fee']],
        body: sortedReceipts.map((r) => [
          formatIndianDate(r.date),
          r.receiptNumber,
          r.dueDate ? formatIndianDate(r.dueDate) : '-',
          `${r.mode} / ${r.referenceId}`,
          formatRs(r.totalAmount),
          r.lateFeePaid > 0 ? formatRs(r.lateFeePaid) : '-',
        ]),
        foot: [['Total Posted', `${sortedReceipts.length} receipts`, '', '', formatRs(totalPaid), formatRs(totalLate)]],
        columnStyles: {
          4: { halign: 'right' },
          5: { halign: 'right' },
        },
        margin: { left: 14, right: 14 },
      });
      nextY = getLastTableY(doc, nextY + 20) + 7;
    }
  }

  // Full EMI Schedule Section
  if (includeSchedule) {
    if (nextY > 250) {
      doc.addPage();
      nextY = 18;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(`COMPLETE EMI SCHEDULE (${schedule.length} INSTALLMENTS)`, 14, nextY);

    autoTable(doc, {
      startY: nextY + 2,
      theme: 'grid',
      styles: { fontSize: 7.8, cellPadding: 1.8, textColor: [15, 23, 42] },
      headStyles: { fillColor: [241, 245, 249], textColor: [51, 65, 85], fontStyle: 'bold' },
      head: [['EMI #', 'Due Date', 'EMI Amount', 'Principal', 'Interest', 'Closing Bal', 'Status']],
      body: schedule.map((row) => [
        String(row.installmentNo),
        formatIndianDate(row.dueDate),
        formatRs(row.emiAmount),
        formatRs(row.principalPart),
        formatRs(row.interestPart),
        formatRs(row.closingBalance),
        row.status === 'Partially Paid'
          ? `Part Paid (${formatRs(row.paidAmount)} / Bal ${formatRs(row.balanceDue)})`
          : row.status,
      ]),
      columnStyles: {
        0: { halign: 'center', cellWidth: 14 },
        2: { halign: 'right' },
        3: { halign: 'right' },
        4: { halign: 'right' },
        5: { halign: 'right' },
        6: { halign: 'right' },
      },
      margin: { left: 14, right: 14, bottom: 18 },
    });
    nextY = getLastTableY(doc, nextY + 30) + 10;
  }

  // Authorized Signatory block
  if (nextY > 268) {
    doc.addPage();
    nextY = 24;
  }
  doc.setDrawColor(148, 163, 184);
  doc.line(pageWidth - 68, nextY + 10, pageWidth - 14, nextY + 10);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`For ${loan.firmName}`, pageWidth - 14, nextY + 15, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('Authorized Signatory (E. & O.E.)', pageWidth - 14, nextY + 19, { align: 'right' });

  addPageNumbers(doc, `${businessName} (${loan.firmName}) - Generated on ${formatIndianDate(todayIso)}`);

  const safeName = loan.borrower.fullName.replace(/[^a-zA-Z0-9]+/g, '-');
  doc.save(`Statement-${safeName}-${loan.loanNumber}-${todayIso}.pdf`);
}

export function downloadNocClosureLetterPdf(params: {
  loan: ThreeWheelerLoan;
  businessName: string;
  branchCity: string;
  registrationNo: string;
  supportPhone: string;
  rtoOffice: string;
  nocDate: string;
}): void {
  const { loan, businessName, branchCity, registrationNo, supportPhone, rtoOffice, nocDate } =
    params;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const nocRefNumber = `NOC/${loan.loanNumber}/${nocDate.replace(/-/g, '').slice(2)}`;
  const closureDate = loan.lastPaymentDate || nocDate;

  // Centered Letterhead
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text(businessName.toUpperCase(), pageWidth / 2, 18, { align: 'center' });

  doc.setFontSize(10.5);
  doc.setTextColor(13, 110, 93);
  doc.text(`Financier Firm: ${loan.firmName}`, pageWidth / 2, 24, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `${branchCity}  |  Reg. No: ${registrationNo}  |  Office: ${supportPhone}`,
    pageWidth / 2,
    29,
    { align: 'center' },
  );

  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.6);
  doc.line(16, 33, pageWidth - 16, 33);

  // Ref & Date
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.text(`Ref No: ${nocRefNumber}`, 16, 41);
  doc.text(`Date: ${formatIndianDate(nocDate)}`, pageWidth - 16, 41, { align: 'right' });

  // Document Heading
  doc.setFontSize(12);
  doc.text('NO OBJECTION CERTIFICATE (NOC) & LOAN CLOSURE LETTER', pageWidth / 2, 52, {
    align: 'center',
  });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text('For Termination of Hypothecation Agreement (RTO Form-35 Reference)', pageWidth / 2, 58, {
    align: 'center',
  });

  // Addressee
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'bold');
  doc.text('To,', 16, 68);
  doc.setFont('helvetica', 'normal');
  doc.text('The Registering Authority,', 16, 73);
  doc.text(rtoOffice, 16, 78);

  // Body paragraphs
  const subjectText = `Subject: No Objection Certificate for cancellation of Hypothecation endorsement in respect of 3-Wheeler Vehicle No. ${loan.vehicle.rtoNumber} (Loan Account ${loan.loanNumber}).`;
  const subjectLines = doc.splitTextToSize(subjectText, pageWidth - 32);
  doc.setFont('helvetica', 'bold');
  doc.text(subjectLines, 16, 88);

  let y = 88 + subjectLines.length * 5 + 4;
  doc.setFont('helvetica', 'normal');
  doc.text('Sir / Madam,', 16, y);
  y += 6;

  const p1 = `This is to certify that ${loan.borrower.fullName}, residing at ${loan.borrower.area}, ${loan.borrower.city}, has repaid in full all dues, installments, and closure charges under the Hire Purchase / Hypothecation Loan Agreement executed with ${loan.firmName} (${businessName}). As of ${formatIndianDate(closureDate)}, the loan account stands CLOSED WITH NIL BALANCE.`;
  const p1Lines = doc.splitTextToSize(p1, pageWidth - 32);
  doc.text(p1Lines, 16, y);
  y += p1Lines.length * 4.8 + 4;

  const p2 = `We have no objection to the termination/deletion of our Hypothecation endorsement from the Registration Certificate (RC) of the vehicle detailed below in accordance with Form-35 of the Central Motor Vehicles Rules.`;
  const p2Lines = doc.splitTextToSize(p2, pageWidth - 32);
  doc.text(p2Lines, 16, y);
  y += p2Lines.length * 4.8 + 6;

  // Vehicle & Loan Schedule Table
  autoTable(doc, {
    startY: y,
    theme: 'grid',
    styles: { fontSize: 9, cellPadding: 3, textColor: [15, 23, 42] },
    columnStyles: {
      0: { cellWidth: 68, fillColor: [248, 250, 252], fontStyle: 'bold', textColor: [51, 65, 85] },
    },
    body: [
      ['Borrower / Registered Owner', `${loan.borrower.fullName} (${loan.borrower.mobile})`],
      ['Loan Agreement Number', `${loan.loanNumber}  (${loan.firmName})`],
      ['Vehicle Registration (RTO) No.', loan.vehicle.rtoNumber],
      [
        'Vehicle Make, Model & Category',
        `${loan.vehicle.year} ${loan.vehicle.make} ${loan.vehicle.model} (${loan.vehicle.fuelType}) - ${loan.vehicle.category}`,
      ],
      ['Chassis Number (Last 6)', `******${loan.vehicle.chassisLast6}`],
      [
        'Sanctioned Principal / Disbursed',
        `${formatRs(loan.principalAmount)}  (Disbursed ${formatIndianDate(loan.disbursementDate)})`,
      ],
      ['Settlement Status & Closure Date', `CLOSED - NIL DUES (${formatIndianDate(closureDate)})`],
    ],
    margin: { left: 16, right: 16 },
  });

  const afterTableY = getLastTableY(doc, y + 60) + 7;

  // Enclosures box
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.rect(16, afterTableY, pageWidth - 32, 14, 'FD');
  doc.setFontSize(8.2);
  doc.setTextColor(51, 65, 85);
  const encLines = doc.splitTextToSize(
    `Enclosures for RTO Submission: (1) Original Signed NOC, (2) Two signed copies of Form-35 (Notice of Termination of Agreement), (3) Copy of RC & Valid Insurance (valid till ${formatIndianDate(loan.vehicle.insuranceValidTill)}).`,
    pageWidth - 38,
  );
  doc.text(encLines, 19, afterTableY + 5);

  // Signatures
  const sigY = afterTableY + 36;
  doc.setDrawColor(148, 163, 184);
  doc.line(16, sigY, 82, sigY);
  doc.line(pageWidth - 82, sigY, pageWidth - 16, sigY);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(loan.borrower.fullName, 16, sigY + 5);
  doc.text(`For ${loan.firmName}`, pageWidth - 16, sigY + 5, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text('Borrower Signature & NOC Acknowledgment', 16, sigY + 10);
  doc.text(`Authorized Signatory & Office Stamp (${businessName})`, pageWidth - 16, sigY + 10, {
    align: 'right',
  });

  const safeRto = loan.vehicle.rtoNumber.replace(/[^a-zA-Z0-9]+/g, '-');
  doc.save(`NOC-${loan.loanNumber}-${safeRto}.pdf`);
}

export function downloadEmiReceiptPdf(params: {
  record: CollectionRecord;
  businessName: string;
  borrowerMobile?: string;
  currentDueDate?: string;
  nextDueDate?: string;
}): void {
  const { record, businessName, borrowerMobile, currentDueDate, nextDueDate } = params;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a5' });
  const pageWidth = doc.internal.pageSize.getWidth();

  const resolvedCurrentDue = currentDueDate || record.dueDate || record.date.slice(0, 10);
  const currentDueDisplay = formatIndianDate(resolvedCurrentDue);
  const nextDueDisplay =
    record.balanceAfter <= 0
      ? 'Loan Closed (NOC Issued)'
      : nextDueDate
        ? formatIndianDate(nextDueDate)
        : '-';

  // Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(13, 110, 93);
  doc.text(businessName.toUpperCase(), 12, 15);

  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('OFFICIAL EMI PAYMENT RECEIPT', 12, 22);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text(`Receipt No: ${record.receiptNumber}   |   Date: ${formatIndianDate(record.date)}`, 12, 27);

  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.5);
  doc.line(12, 30, pageWidth - 12, 30);

  // Highlight Amount Box
  doc.setFillColor(240, 253, 244);
  doc.setDrawColor(13, 110, 93);
  doc.rect(12, 35, pageWidth - 24, 18, 'FD');

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text('TOTAL AMOUNT RECEIVED', 16, 41);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text(formatRs(record.totalAmount), 16, 49);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(13, 110, 93);
  doc.text(`${record.kind}  |  ${record.mode}`, pageWidth - 16, 48, { align: 'right' });

  // Receipt Details Table (NO remaining balance — includes Current & Next Due Dates)
  const rows: [string, string][] = [
    ['Lending Firm', record.firmName],
    ['Customer Name', borrowerMobile ? `${record.borrowerName} (${borrowerMobile})` : record.borrowerName],
    ['3-Wheeler RTO / Loan No', `${record.rtoNumber}  |  ${record.loanNumber}`],
    ['UTR / Reference No', record.referenceId],
    ['Collected By', record.collectedBy],
  ];

  if (record.lateFeePaid > 0) {
    rows.push(['Late Fee Included', formatRs(record.lateFeePaid)]);
  }
  rows.push(['Current Due Date', currentDueDisplay]);
  rows.push(['Next EMI Due Date', nextDueDisplay]);
  if (record.note) {
    rows.push(['Remarks', record.note]);
  }

  autoTable(doc, {
    startY: 58,
    theme: 'grid',
    styles: { fontSize: 8.8, cellPadding: 3, textColor: [15, 23, 42] },
    columnStyles: {
      0: { cellWidth: 46, fillColor: [248, 250, 252], fontStyle: 'bold', textColor: [71, 85, 105] },
    },
    body: rows,
    margin: { left: 12, right: 12 },
  });

  const endY = getLastTableY(doc, 130) + 18;
  doc.setDrawColor(148, 163, 184);
  doc.line(pageWidth - 58, endY, pageWidth - 12, endY);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`For ${record.firmName}`, pageWidth - 12, endY + 5, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('Authorized Collector / Cashier', pageWidth - 12, endY + 9, { align: 'right' });

  doc.text(`Thank you for paying on time - ${businessName}`, 12, endY + 9);

  doc.save(`Rameshwari-Receipt-${record.receiptNumber}.pdf`);
}

async function loadCloudImageWithDims(
  uid: string,
  docId: string,
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  try {
    const dataUrl = await cloudGetLoanDocumentDataUrl(uid, docId);
    if (!dataUrl) return null;
    const dims = await new Promise<{ width: number; height: number }>((resolve) => {
      const img = new Image();
      img.onload = () =>
        resolve({ width: img.naturalWidth || 800, height: img.naturalHeight || 600 });
      img.onerror = () => resolve({ width: 800, height: 600 });
      img.src = dataUrl;
    });
    return { dataUrl, ...dims };
  } catch {
    return null;
  }
}

export async function downloadKycDocumentsPdf(params: {
  uid: string;
  loan: ThreeWheelerLoan;
  businessName: string;
  branchCity: string;
  supportPhone: string;
}): Promise<number> {
  const { uid, loan, businessName, branchCity, supportPhone } = params;
  const docs = (loan.documents ?? []).filter((d) => d.mimeType !== 'application/pdf');
  if (docs.length === 0) return 0;

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const todayIso = new Date().toISOString().slice(0, 10);

  const drawHeader = () => {
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(13);
    pdf.setTextColor(15, 23, 42);
    pdf.text(businessName.toUpperCase(), 14, 14);

    pdf.setFontSize(9.5);
    pdf.setTextColor(13, 110, 93);
    pdf.text(`KYC & VEHICLE DOCUMENT FILE  |  ${loan.firmName}`, 14, 19.5);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.2);
    pdf.setTextColor(71, 85, 105);
    pdf.text(
      `${loan.borrower.fullName} (${loan.borrower.mobile})  |  RTO: ${loan.vehicle.rtoNumber}  |  Loan: ${loan.loanNumber}`,
      14,
      24.5,
    );
    pdf.text(`${branchCity}  |  ${supportPhone}`, pageWidth - 14, 14, { align: 'right' });

    pdf.setDrawColor(15, 23, 42);
    pdf.setLineWidth(0.4);
    pdf.line(14, 27.5, pageWidth - 14, 27.5);
  };

  let renderedCount = 0;
  const slotBoxWidth = pageWidth - 28;
  const slotBoxHeight = 112;

  for (let i = 0; i < docs.length; i++) {
    const item = docs[i];
    const loaded = await loadCloudImageWithDims(uid, item.id);
    if (!loaded) continue;

    const slotIndexOnPage = renderedCount % 2;
    if (renderedCount > 0 && slotIndexOnPage === 0) {
      pdf.addPage();
    }
    if (slotIndexOnPage === 0) {
      drawHeader();
    }

    const topY = slotIndexOnPage === 0 ? 33 : 156;

    // Card frame
    pdf.setDrawColor(203, 213, 225);
    pdf.setFillColor(248, 250, 252);
    pdf.rect(14, topY, slotBoxWidth, 11, 'FD');

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9);
    pdf.setTextColor(15, 23, 42);
    pdf.text(`${item.category}  —  ${item.label}`, 17, topY + 5);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.5);
    pdf.setTextColor(100, 116, 139);
    const metaRight = `Uploaded ${formatIndianDate(item.uploadedAt)}`;
    pdf.text(metaRight, pageWidth - 17, topY + 5, { align: 'right' });
    if (item.note) {
      pdf.text(item.note.slice(0, 95), 17, topY + 9.2);
    }

    // Image box below header bar
    const imgAreaY = topY + 13;
    const maxImgW = slotBoxWidth - 4;
    const maxImgH = slotBoxHeight - 16;
    const ratio = Math.min(maxImgW / loaded.width, maxImgH / loaded.height);
    const drawW = loaded.width * ratio;
    const drawH = loaded.height * ratio;
    const drawX = 14 + (slotBoxWidth - drawW) / 2;
    const drawY = imgAreaY + (maxImgH - drawH) / 2;

    pdf.setDrawColor(226, 232, 240);
    pdf.rect(14, topY + 11, slotBoxWidth, slotBoxHeight - 11, 'S');

    const imgFormat = item.mimeType === 'image/png' ? 'PNG' : item.mimeType === 'image/webp' ? 'WEBP' : 'JPEG';
    pdf.addImage(loaded.dataUrl, imgFormat, drawX, drawY, drawW, drawH);

    renderedCount += 1;
  }

  if (renderedCount === 0) return 0;

  // Footer with page numbers
  const totalPages = pdf.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    pdf.setPage(p);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
    pdf.setTextColor(100, 116, 139);
    pdf.text(
      `${businessName} - KYC Document Vault (${loan.vehicle.rtoNumber})`,
      14,
      pageHeight - 9,
    );
    pdf.text(`Page ${p} of ${totalPages}`, pageWidth - 14, pageHeight - 9, { align: 'right' });
  }

  const safeName = loan.borrower.fullName.replace(/[^a-zA-Z0-9]+/g, '-');
  pdf.save(`KYC-Documents-${safeName}-${loan.loanNumber}-${todayIso}.pdf`);
  return renderedCount;
}

