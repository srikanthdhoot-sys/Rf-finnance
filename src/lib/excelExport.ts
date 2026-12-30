import * as XLSX from 'xlsx';
import type {
  CollectionRecord,
  HandLoan,
  HandLoanPayment,
  LenderPortfolioState,
  ThreeWheelerLoan,
} from '../types/finance.ts';
import {
  computeHandLoanLive,
  formatIndianDate,
  getOverdueDays,
} from './financeMath.ts';

function autoFitSheet(rows: Record<string, unknown>[]): XLSX.WorkSheet {
  const sheet = XLSX.utils.json_to_sheet(rows);
  if (rows.length === 0) return sheet;
  const headers = Object.keys(rows[0]);
  sheet['!cols'] = headers.map((key) => {
    let maxLen = key.length;
    for (const row of rows) {
      const val = row[key];
      const str = val === null || val === undefined ? '' : String(val);
      if (str.length > maxLen) maxLen = str.length;
    }
    return { wch: Math.min(Math.max(maxLen + 3, 12), 42) };
  });
  return sheet;
}

function build3WLoanRows(loans: ThreeWheelerLoan[], nowMs: number) {
  return loans.map((l) => ({
    'Firm Name': l.firmName,
    'Loan Number': l.loanNumber,
    'Borrower Name': l.borrower.fullName,
    Mobile: l.borrower.mobile,
    City: l.borrower.city,
    Area: l.borrower.area,
    'Guarantor Name': l.borrower.guarantorName,
    '3W Category': l.vehicle.category,
    Vehicle: `${l.vehicle.year} ${l.vehicle.make} ${l.vehicle.model}`,
    Fuel: l.vehicle.fuelType,
    'RTO Number': l.vehicle.rtoNumber,
    'HP Status': l.vehicle.hypothecationStatus,
    'On-Road Price (INR)': l.vehicle.onRoadPrice,
    'Down Payment (INR)': l.vehicle.downPayment,
    'Principal Disbursed (INR)': l.principalAmount,
    'Interest Type': l.interestType,
    'Interest Rate (% p.a.)': l.interestRatePa,
    'Tenure (Months)': l.tenureMonths,
    Frequency: l.frequency,
    'EMI Amount (INR)': l.emiAmount,
    'Total Simple Interest (INR)': l.totalInterest,
    'Total Payable (INR)': l.totalPayable,
    'EMIs Paid': `${l.emisPaid}/${l.totalEmis}`,
    'Total Collected (INR)': l.totalCollected,
    'Remaining Balance (INR)': l.remainingBalance,
    'Late Fee Due (INR)': l.lateFeeDue,
    'Next Due Date': formatIndianDate(l.nextDueDate),
    'Overdue Days (DPD)': getOverdueDays(l, nowMs),
    Status: l.status,
    'Field Agent': l.fieldAgent,
  }));
}

function buildCollectionRows(collections: CollectionRecord[]) {
  return collections.map((c) => ({
    Date: formatIndianDate(c.date),
    'Receipt No': c.receiptNumber,
    'Firm Name': c.firmName,
    'Loan Number': c.loanNumber,
    'Borrower Name': c.borrowerName,
    'RTO Number': c.rtoNumber,
    'Payment Type': c.kind,
    'Payment Mode': c.mode,
    'UTR / Reference': c.referenceId,
    'Amount Received (INR)': c.totalAmount,
    'Principal Part (INR)': c.principalComponent,
    'Interest Part (INR)': c.interestComponent,
    'Late Fee Paid (INR)': c.lateFeePaid,
    'Balance After (INR)': c.balanceAfter,
    'Collected By': c.collectedBy,
    Remarks: c.note ?? '',
  }));
}

function buildHandLoanRows(handLoans: HandLoan[], nowMs: number) {
  return handLoans.map((hl) => {
    const live = computeHandLoanLive(hl, nowMs);
    return {
      'Firm Name': hl.firmName,
      'Hand Loan No': hl.loanNumber,
      'Borrower Name': hl.borrowerName,
      Mobile: hl.mobile,
      City: hl.city,
      'Linked RTO': hl.linkedRtoNumber ?? '',
      'Reference Person': hl.referencePerson,
      Purpose: hl.purpose,
      'Original Principal (INR)': hl.principalAmount,
      'Remaining Principal (INR)': hl.remainingPrincipal,
      'Simple Interest Rate': `${hl.interestRate}% ${hl.rateUnit}`,
      'Annualized Rate (% p.a.)': live.annualizedRatePercent,
      'Monthly Interest (INR)': live.monthlyInterestAmount,
      'Disbursement Date': formatIndianDate(hl.disbursementDate),
      'Due Date': formatIndianDate(hl.dueDate),
      'Interest Settled Till': formatIndianDate(hl.lastInterestSettledDate),
      'Accrued Days': live.daysElapsedSinceLastSettlement,
      'Accrued Interest Due Today (INR)': live.accruedInterestDue,
      'Total Payable Today (INR)': live.totalPayableToday,
      'Total Principal Returned (INR)': hl.totalPrincipalPaid,
      'Total Interest Paid (INR)': hl.totalInterestPaid,
      'Overdue Days': live.overdueDays,
      Status: hl.status,
      Notes: hl.notes ?? '',
    };
  });
}

function buildHandLoanPaymentRows(payments: HandLoanPayment[]) {
  return payments.map((p) => ({
    Date: formatIndianDate(p.date),
    'Receipt No': p.receiptNumber,
    'Firm Name': p.firmName,
    'Hand Loan No': p.loanNumber,
    'Borrower Name': p.borrowerName,
    'Payment Type': p.kind,
    Mode: p.mode,
    'UTR / Reference': p.referenceId,
    'Principal Paid (INR)': p.principalPaid,
    'Interest Paid (INR)': p.interestPaid,
    'Total Received (INR)': p.totalAmount,
    'Remaining Principal (INR)': p.remainingPrincipalAfter,
    Remarks: p.note ?? '',
  }));
}

export function exportFullBusinessExcel(
  portfolio: LenderPortfolioState,
  selectedFirm = 'All',
): void {
  const nowMs = Date.now();
  const loans =
    selectedFirm === 'All'
      ? portfolio.loans
      : portfolio.loans.filter((l) => l.firmName === selectedFirm);
  const collections =
    selectedFirm === 'All'
      ? portfolio.collections
      : portfolio.collections.filter((c) => c.firmName === selectedFirm);
  const handLoans =
    selectedFirm === 'All'
      ? portfolio.handLoans
      : portfolio.handLoans.filter((h) => h.firmName === selectedFirm);
  const handLoanPayments =
    selectedFirm === 'All'
      ? portfolio.handLoanPayments
      : portfolio.handLoanPayments.filter((p) => p.firmName === selectedFirm);

  const firmsToSummarize =
    selectedFirm === 'All' ? portfolio.lender.firms : [selectedFirm];

  const summaryRows = firmsToSummarize.map((firm) => {
    const fLoans = loans.filter((l) => l.firmName === firm);
    const fHandLoans = handLoans.filter((h) => h.firmName === firm);
    const f3wOutstanding = fLoans.reduce((s, l) => s + l.remainingBalance, 0);
    const f3wDisbursed = fLoans.reduce((s, l) => s + l.principalAmount, 0);
    const f3wCollected = fLoans.reduce((s, l) => s + l.totalCollected, 0);
    const fHlPrincipalOut = fHandLoans.reduce((s, h) => s + h.remainingPrincipal, 0);
    const fHlAccruedInt = fHandLoans.reduce(
      (s, h) => s + computeHandLoanLive(h, nowMs).accruedInterestDue,
      0,
    );
    const fHlInterestPaid = fHandLoans.reduce((s, h) => s + h.totalInterestPaid, 0);

    return {
      Business: portfolio.lender.businessName,
      'Firm Name': firm,
      '3W Loans Count': fLoans.length,
      '3W Principal Disbursed (INR)': f3wDisbursed,
      '3W Total Collected (INR)': f3wCollected,
      '3W Live Outstanding (INR)': f3wOutstanding,
      'Hand Loans Count': fHandLoans.length,
      'Hand Loan Principal Outstanding (INR)': fHlPrincipalOut,
      'Hand Loan Accrued Interest Due (INR)': fHlAccruedInt,
      'Hand Loan Interest Collected (INR)': fHlInterestPaid,
      'Combined Live Exposure (INR)': f3wOutstanding + fHlPrincipalOut + fHlAccruedInt,
    };
  });

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, autoFitSheet(summaryRows), 'Firm Summary');
  XLSX.utils.book_append_sheet(
    wb,
    autoFitSheet(
      loans.length > 0
        ? build3WLoanRows(loans, nowMs)
        : [{ Message: 'No 3-Wheeler loans in this selection' }],
    ),
    '3W Auto Loans',
  );
  XLSX.utils.book_append_sheet(
    wb,
    autoFitSheet(
      collections.length > 0
        ? buildCollectionRows(collections)
        : [{ Message: 'No 3-Wheeler EMI collections in this selection' }],
    ),
    '3W EMI Collections',
  );
  XLSX.utils.book_append_sheet(
    wb,
    autoFitSheet(
      handLoans.length > 0
        ? buildHandLoanRows(handLoans, nowMs)
        : [{ Message: 'No Hand Loans in this selection' }],
    ),
    'Hand Loans',
  );
  XLSX.utils.book_append_sheet(
    wb,
    autoFitSheet(
      handLoanPayments.length > 0
        ? buildHandLoanPaymentRows(handLoanPayments)
        : [{ Message: 'No Hand Loan payments in this selection' }],
    ),
    'Hand Loan Receipts',
  );

  const dateTag = new Date().toISOString().slice(0, 10);
  const firmSlug =
    selectedFirm === 'All'
      ? 'All-Firms'
      : selectedFirm.replace(/[^a-zA-Z0-9]+/g, '-');
  XLSX.writeFile(wb, `Rameshwari-Financiers-Report-${firmSlug}-${dateTag}.xlsx`);
}

export function exportHandLoansExcel(
  handLoans: HandLoan[],
  handLoanPayments: HandLoanPayment[],
  selectedFirm = 'All',
): void {
  const nowMs = Date.now();
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    autoFitSheet(
      handLoans.length > 0
        ? buildHandLoanRows(handLoans, nowMs)
        : [{ Message: 'No Hand Loans found' }],
    ),
    'Hand Loans',
  );
  XLSX.utils.book_append_sheet(
    wb,
    autoFitSheet(
      handLoanPayments.length > 0
        ? buildHandLoanPaymentRows(handLoanPayments)
        : [{ Message: 'No Hand Loan receipts found' }],
    ),
    'Hand Loan Receipts',
  );
  const dateTag = new Date().toISOString().slice(0, 10);
  const firmSlug =
    selectedFirm === 'All'
      ? 'All-Firms'
      : selectedFirm.replace(/[^a-zA-Z0-9]+/g, '-');
  XLSX.writeFile(wb, `Rameshwari-HandLoans-${firmSlug}-${dateTag}.xlsx`);
}

export function exportCollectionsExcel(
  collections: CollectionRecord[],
  selectedFirm = 'All',
): void {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    autoFitSheet(
      collections.length > 0
        ? buildCollectionRows(collections)
        : [{ Message: 'No collections found' }],
    ),
    '3W EMI Collections',
  );
  const dateTag = new Date().toISOString().slice(0, 10);
  const firmSlug =
    selectedFirm === 'All'
      ? 'All-Firms'
      : selectedFirm.replace(/[^a-zA-Z0-9]+/g, '-');
  XLSX.writeFile(wb, `Rameshwari-Collections-${firmSlug}-${dateTag}.xlsx`);
}

export interface DailyCashSheetEntry {
  date: string;
  receiptNumber: string;
  source: '3W EMI' | 'Hand Loan';
  firmName: string;
  borrowerName: string;
  accountRef: string;
  kind: string;
  mode: string;
  referenceId: string;
  collectedBy: string;
  amount: number;
}

export function exportDailyCashSheetExcel(params: {
  entries: DailyCashSheetEntry[];
  periodLabel: string;
  selectedFirm: string;
  businessName: string;
}): void {
  const { entries, periodLabel, selectedFirm, businessName } = params;
  const isCash = (m: string) => m === 'Cash';
  const isCheque = (m: string) => m === 'Cheque';
  const isDigital = (m: string) => !isCash(m) && !isCheque(m);

  // 1. Firm-Wise Summary
  const firmMap = new Map<
    string,
    {
      receipts: number;
      cash: number;
      digital: number;
      cheque: number;
      emiTotal: number;
      handLoanTotal: number;
      grandTotal: number;
    }
  >();

  // 2. Agent-Wise Cash Tally
  const agentMap = new Map<
    string,
    {
      receipts: number;
      cash: number;
      digital: number;
      cheque: number;
      grandTotal: number;
    }
  >();

  for (const e of entries) {
    const f = firmMap.get(e.firmName) ?? {
      receipts: 0,
      cash: 0,
      digital: 0,
      cheque: 0,
      emiTotal: 0,
      handLoanTotal: 0,
      grandTotal: 0,
    };
    f.receipts += 1;
    if (isCash(e.mode)) f.cash += e.amount;
    else if (isCheque(e.mode)) f.cheque += e.amount;
    else if (isDigital(e.mode)) f.digital += e.amount;
    if (e.source === '3W EMI') f.emiTotal += e.amount;
    else f.handLoanTotal += e.amount;
    f.grandTotal += e.amount;
    firmMap.set(e.firmName, f);

    const agentName = e.collectedBy || 'Office Counter';
    const a = agentMap.get(agentName) ?? {
      receipts: 0,
      cash: 0,
      digital: 0,
      cheque: 0,
      grandTotal: 0,
    };
    a.receipts += 1;
    if (isCash(e.mode)) a.cash += e.amount;
    else if (isCheque(e.mode)) a.cheque += e.amount;
    else if (isDigital(e.mode)) a.digital += e.amount;
    a.grandTotal += e.amount;
    agentMap.set(agentName, a);
  }

  const firmRows = Array.from(firmMap.entries()).map(([firm, v]) => ({
    Business: businessName,
    Period: periodLabel,
    'Firm Name': firm,
    'Total Receipts': v.receipts,
    'Cash in Hand (INR)': v.cash,
    'UPI / Bank Digital (INR)': v.digital,
    'Cheque (INR)': v.cheque,
    '3W EMI Collected (INR)': v.emiTotal,
    'Hand Loan Collected (INR)': v.handLoanTotal,
    'Grand Total (INR)': v.grandTotal,
  }));

  if (firmRows.length > 0) {
    firmRows.push({
      Business: businessName,
      Period: periodLabel,
      'Firm Name': 'TOTAL ALL FIRMS',
      'Total Receipts': firmRows.reduce((s, r) => s + r['Total Receipts'], 0),
      'Cash in Hand (INR)': firmRows.reduce((s, r) => s + r['Cash in Hand (INR)'], 0),
      'UPI / Bank Digital (INR)': firmRows.reduce((s, r) => s + r['UPI / Bank Digital (INR)'], 0),
      'Cheque (INR)': firmRows.reduce((s, r) => s + r['Cheque (INR)'], 0),
      '3W EMI Collected (INR)': firmRows.reduce((s, r) => s + r['3W EMI Collected (INR)'], 0),
      'Hand Loan Collected (INR)': firmRows.reduce((s, r) => s + r['Hand Loan Collected (INR)'], 0),
      'Grand Total (INR)': firmRows.reduce((s, r) => s + r['Grand Total (INR)'], 0),
    });
  }

  const agentRows = Array.from(agentMap.entries())
    .sort((a, b) => b[1].cash - a[1].cash || b[1].grandTotal - a[1].grandTotal)
    .map(([agent, v]) => ({
      'Field Agent / Counter': agent,
      Period: periodLabel,
      Receipts: v.receipts,
      'Cash to Deposit (INR)': v.cash,
      'UPI / Bank Digital (INR)': v.digital,
      'Cheque (INR)': v.cheque,
      'Total Collected (INR)': v.grandTotal,
    }));

  const txRows = entries.map((e) => ({
    Date: formatIndianDate(e.date),
    'Receipt No': e.receiptNumber,
    Category: e.source,
    'Firm Name': e.firmName,
    Customer: e.borrowerName,
    'Loan / RTO Ref': e.accountRef,
    'Payment Type': e.kind,
    Mode: e.mode,
    'UTR / Ref': e.referenceId,
    'Collected By': e.collectedBy,
    'Amount (INR)': e.amount,
  }));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    autoFitSheet(
      firmRows.length > 0 ? firmRows : [{ Message: `No collections recorded for ${periodLabel}` }],
    ),
    'Firm-Wise Cash Tally',
  );
  XLSX.utils.book_append_sheet(
    wb,
    autoFitSheet(
      agentRows.length > 0 ? agentRows : [{ Message: `No agent collections for ${periodLabel}` }],
    ),
    'Agent-Wise Cash Sheet',
  );
  XLSX.utils.book_append_sheet(
    wb,
    autoFitSheet(
      txRows.length > 0 ? txRows : [{ Message: `No transactions for ${periodLabel}` }],
    ),
    'Day Transactions',
  );

  const safePeriod = periodLabel.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '');
  const firmSlug =
    selectedFirm === 'All'
      ? 'All-Firms'
      : selectedFirm.replace(/[^a-zA-Z0-9]+/g, '-');
  XLSX.writeFile(wb, `Rameshwari-Daily-Cash-Sheet-${firmSlug}-${safePeriod}.xlsx`);
}

export interface MonthlyProfitRow {
  monthKey: string;
  monthLabel: string;
  disbursed3w: number;
  disbursedHandLoan: number;
  emiInterestEarned: number;
  handLoanInterestEarned: number;
  lateFeesEarned: number;
  totalInterestIncome: number;
  totalCollected: number;
  receiptCount: number;
}

export interface FirmProfitSummaryRow {
  firmName: string;
  loanCount: number;
  totalDisbursed: number;
  totalScheduledPayable: number;
  totalCollected: number;
  emiInterestEarned: number;
  handLoanInterestEarned: number;
  lateFeesEarned: number;
  totalInterestIncome: number;
  collectionPercent: number;
}

export function exportMonthlyProfitExcel(params: {
  monthlyRows: MonthlyProfitRow[];
  firmSummaryRows: FirmProfitSummaryRow[];
  selectedFirm: string;
  businessName: string;
}): void {
  const { monthlyRows, firmSummaryRows, selectedFirm, businessName } = params;

  const monthSheetRows = monthlyRows.map((m) => ({
    Business: businessName,
    Firm: selectedFirm === 'All' ? 'All Firms' : selectedFirm,
    Month: m.monthLabel,
    '3W Disbursed (INR)': m.disbursed3w,
    'Hand Loans Disbursed (INR)': m.disbursedHandLoan,
    'Total Disbursed (INR)': m.disbursed3w + m.disbursedHandLoan,
    '3W EMI Interest Earned (INR)': m.emiInterestEarned,
    'Hand Loan Interest Earned (INR)': m.handLoanInterestEarned,
    'Late Fees Earned (INR)': m.lateFeesEarned,
    'Total Interest & Fee Income (INR)': m.totalInterestIncome,
    'Total Cash/Digital Collected (INR)': m.totalCollected,
    Receipts: m.receiptCount,
  }));

  const firmSheetRows = firmSummaryRows.map((f) => ({
    Business: businessName,
    'Firm Name': f.firmName,
    '3W Accounts': f.loanCount,
    'Total Principal Disbursed (INR)': f.totalDisbursed,
    'Total Scheduled Payable (INR)': f.totalScheduledPayable,
    'Total Collected (INR)': f.totalCollected,
    '3W Interest Earned (INR)': f.emiInterestEarned,
    'Hand Loan Interest Earned (INR)': f.handLoanInterestEarned,
    'Late Fees Earned (INR)': f.lateFeesEarned,
    'Total Interest & Fee Income (INR)': f.totalInterestIncome,
    'Collection %': `${f.collectionPercent.toFixed(1)}%`,
  }));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    autoFitSheet(
      monthSheetRows.length > 0
        ? monthSheetRows
        : [{ Message: 'No monthly disbursement or collection data available' }],
    ),
    'Monthly Profit & Interest',
  );
  XLSX.utils.book_append_sheet(
    wb,
    autoFitSheet(
      firmSheetRows.length > 0 ? firmSheetRows : [{ Message: 'No firm summary available' }],
    ),
    'Firm-Wise Profit Summary',
  );

  const dateTag = new Date().toISOString().slice(0, 10);
  const firmSlug =
    selectedFirm === 'All'
      ? 'All-Firms'
      : selectedFirm.replace(/[^a-zA-Z0-9]+/g, '-');
  XLSX.writeFile(wb, `Rameshwari-Monthly-Profit-Report-${firmSlug}-${dateTag}.xlsx`);
}
