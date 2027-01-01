import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type {
  CollectionRecord,
  HandLoan,
  HandLoanPayment,
  OfficeCashbookEntry,
  ThreeWheelerLoan,
} from '../types/finance.ts';
import {
  computeHandLoanLive,
  formatIndianDate,
  getIndiaTodayIso,
  getOverdueDays,
} from './financeMath.ts';

export interface FinancialYearOption {
  id: string; // e.g. 'FY2025-26' or 'ALL' or 'CUSTOM'
  label: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  startYear: number | null;
}

export interface CaFirmTaxRow {
  firmName: string;
  emiInterestIncome: number;
  handLoanInterestIncome: number;
  lateFeeIncome: number;
  totalTaxableIncome: number;
  deductibleExpenses: number;
  netTaxableProfit: number;
  principal3wDisbursed: number;
  principal3wRecovered: number;
  principalHlDisbursed: number;
  principalHlRecovered: number;
  cashCollected: number;
  bankDigitalCollected: number;
  chequeCollected: number;
  totalReceiptsCollected: number;
  receiptCount: number;
  closing3wDebtors: number;
  closingHlDebtors: number;
  totalClosingDebtors: number;
}

export interface CaMonthlyFyRow {
  monthKey: string; // YYYY-MM
  monthLabel: string;
  disbursed3w: number;
  disbursedHl: number;
  emiInterest: number;
  hlInterest: number;
  lateFees: number;
  totalTaxableIncome: number;
  principalRecovered: number;
  cashCollected: number;
  bankDigitalCollected: number;
  chequeCollected: number;
  totalCollected: number;
  receiptCount: number;
}

export interface CaModeTallyRow {
  mode: string;
  group: 'Cash Book' | 'Bank Statement' | 'Cheque Clearing';
  receiptCount: number;
  amount: number;
}

export interface CashComplianceFlag {
  borrowerName: string;
  firmName: string;
  accountRef: string;
  totalCashInPeriod: number;
  largestSingleCash: number;
  cashReceiptCount: number;
  severity: 'Sec 269ST Limit (>= ₹2L)' | 'High Cash Watch (>= ₹50k)';
}

export interface CaTaxReportData {
  businessName: string;
  branchCity: string;
  registrationNo: string;
  supportPhone: string;
  selectedFirm: string;
  periodLabel: string;
  periodSlug: string;
  startDate: string;
  endDate: string;
  generatedIso: string;
  firmRows: CaFirmTaxRow[];
  monthlyRows: CaMonthlyFyRow[];
  modeRows: CaModeTallyRow[];
  cashFlags: CashComplianceFlag[];
  filteredCollections: CollectionRecord[];
  filteredHandLoanPayments: HandLoanPayment[];
  filteredCashbookEntries: OfficeCashbookEntry[];
  disbursedLoans: ThreeWheelerLoan[];
  disbursedHandLoans: HandLoan[];
  openLoans: ThreeWheelerLoan[];
  openHandLoans: HandLoan[];
  totals: {
    emiInterestIncome: number;
    handLoanInterestIncome: number;
    lateFeeIncome: number;
    totalTaxableIncome: number;
    deductibleExpenses: number;
    netTaxableProfit: number;
    totalPrincipalDisbursed: number;
    totalPrincipalRecovered: number;
    cashCollected: number;
    bankDigitalCollected: number;
    chequeCollected: number;
    totalCollected: number;
    receiptCount: number;
    closing3wDebtors: number;
    closingHlDebtors: number;
    totalClosingDebtors: number;
    npa90Exposure: number;
    npa90Count: number;
  };
}

export function getCurrentIndianFyStartYear(nowDate = new Date()): number {
  const istIso = getIndiaTodayIso(nowDate.getTime());
  const year = Number(istIso.slice(0, 4));
  const month = Number(istIso.slice(5, 7)); // 1-12
  return month >= 4 ? year : year - 1;
}

export function makeFyOption(startYear: number): FinancialYearOption {
  const shortNext = String(startYear + 1).slice(-2);
  return {
    id: `FY${startYear}-${shortNext}`,
    label: `FY ${startYear}-${shortNext} (01 Apr ${startYear} – 31 Mar ${startYear + 1})`,
    startDate: `${startYear}-04-01`,
    endDate: `${startYear + 1}-03-31`,
    startYear,
  };
}

export function getAvailableFinancialYears(
  loans: ThreeWheelerLoan[],
  collections: CollectionRecord[],
  handLoans: HandLoan[],
  handLoanPayments: HandLoanPayment[],
): FinancialYearOption[] {
  const currentFy = getCurrentIndianFyStartYear();
  const years = new Set<number>([currentFy, currentFy - 1, currentFy - 2]);

  const addDateYear = (iso?: string) => {
    if (!iso || iso.length < 7) return;
    const y = Number(iso.slice(0, 4));
    const m = Number(iso.slice(5, 7));
    if (!Number.isFinite(y) || !Number.isFinite(m) || y < 2015 || y > 2040) return;
    years.add(m >= 4 ? y : y - 1);
  };

  for (const l of loans) addDateYear(l.disbursementDate);
  for (const c of collections) addDateYear(c.date);
  for (const h of handLoans) addDateYear(h.disbursementDate);
  for (const p of handLoanPayments) addDateYear(p.date);

  return Array.from(years)
    .sort((a, b) => b - a)
    .map(makeFyOption);
}

function isDateInRange(iso: string | undefined, startDate: string, endDate: string): boolean {
  if (!iso) return false;
  const d = iso.slice(0, 10);
  if (startDate && d < startDate) return false;
  if (endDate && d > endDate) return false;
  return true;
}

function formatMonthShort(monthKey: string): string {
  const [y, m] = monthKey.split('-');
  const d = new Date(Number(y), Number(m) - 1, 1);
  if (Number.isNaN(d.getTime())) return monthKey;
  return new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric' }).format(d);
}

function buildFyMonthKeys(startYear: number): string[] {
  const keys: string[] = [];
  for (let m = 4; m <= 12; m++) {
    keys.push(`${startYear}-${String(m).padStart(2, '0')}`);
  }
  for (let m = 1; m <= 3; m++) {
    keys.push(`${startYear + 1}-${String(m).padStart(2, '0')}`);
  }
  return keys;
}

export function buildCaTaxReport(params: {
  businessName: string;
  branchCity: string;
  registrationNo: string;
  supportPhone: string;
  firms: string[];
  selectedFirm: string;
  periodLabel: string;
  periodSlug: string;
  startDate: string;
  endDate: string;
  fyStartYear: number | null;
  loans: ThreeWheelerLoan[];
  collections: CollectionRecord[];
  handLoans: HandLoan[];
  handLoanPayments: HandLoanPayment[];
  officeCashbook?: OfficeCashbookEntry[];
  nowMs?: number;
}): CaTaxReportData {
  const {
    businessName,
    branchCity,
    registrationNo,
    supportPhone,
    firms,
    selectedFirm,
    periodLabel,
    periodSlug,
    startDate,
    endDate,
    fyStartYear,
    loans,
    collections,
    handLoans,
    handLoanPayments,
    officeCashbook = [],
    nowMs = Date.now(),
  } = params;

  const matchesFirm = (firmName: string) => selectedFirm === 'All' || firmName === selectedFirm;

  const firmLoansAll = loans.filter((l) => matchesFirm(l.firmName));
  const firmHandLoansAll = handLoans.filter((h) => matchesFirm(h.firmName));

  const filteredCollections = collections
    .filter((c) => matchesFirm(c.firmName) && isDateInRange(c.date, startDate, endDate))
    .sort((a, b) => a.date.localeCompare(b.date));

  const filteredHandLoanPayments = handLoanPayments
    .filter((p) => matchesFirm(p.firmName) && isDateInRange(p.date, startDate, endDate))
    .sort((a, b) => a.date.localeCompare(b.date));

  const filteredCashbookEntries = officeCashbook
    .filter((e) => matchesFirm(e.firmName) && isDateInRange(e.date, startDate, endDate))
    .sort((a, b) => a.date.localeCompare(b.date));

  const disbursedLoans = firmLoansAll
    .filter((l) => isDateInRange(l.disbursementDate, startDate, endDate))
    .sort((a, b) => a.disbursementDate.localeCompare(b.disbursementDate));

  const disbursedHandLoans = firmHandLoansAll
    .filter((h) => isDateInRange(h.disbursementDate, startDate, endDate))
    .sort((a, b) => a.disbursementDate.localeCompare(b.disbursementDate));

  const openLoans = firmLoansAll.filter((l) => l.status !== 'Closed' && l.remainingBalance > 0);
  const openHandLoans = firmHandLoansAll.filter(
    (h) => h.status !== 'Closed' && h.remainingPrincipal > 0,
  );

  // Determine target firm list
  const firmSet = new Set<string>(selectedFirm === 'All' ? firms : [selectedFirm]);
  if (selectedFirm === 'All') {
    for (const l of firmLoansAll) if (l.firmName) firmSet.add(l.firmName);
    for (const c of filteredCollections) if (c.firmName) firmSet.add(c.firmName);
    for (const p of filteredHandLoanPayments) if (p.firmName) firmSet.add(p.firmName);
  }
  const targetFirms = Array.from(firmSet);

  // Build Firm-Wise Tax Summary
  const firmRows: CaFirmTaxRow[] = targetFirms.map((firm) => {
    const fCols = filteredCollections.filter((c) => c.firmName === firm);
    const fHlPays = filteredHandLoanPayments.filter((p) => p.firmName === firm);
    const fCashbook = filteredCashbookEntries.filter((e) => e.firmName === firm);
    const fDisbLoans = disbursedLoans.filter((l) => l.firmName === firm);
    const fDisbHl = disbursedHandLoans.filter((h) => h.firmName === firm);
    const fOpenLoans = openLoans.filter((l) => l.firmName === firm);
    const fOpenHl = openHandLoans.filter((h) => h.firmName === firm);

    const emiInterestIncome = fCols.reduce((s, c) => s + c.interestComponent, 0);
    const lateFeeIncome = fCols.reduce((s, c) => s + c.lateFeePaid, 0);
    const handLoanInterestIncome = fHlPays.reduce((s, p) => s + p.interestPaid, 0);
    const totalTaxableIncome = emiInterestIncome + handLoanInterestIncome + lateFeeIncome;
    const deductibleExpenses = fCashbook
      .filter((e) => e.entryType === 'Expense')
      .reduce((s, e) => s + e.amount, 0);
    const netTaxableProfit = totalTaxableIncome - deductibleExpenses;

    const principal3wDisbursed = fDisbLoans.reduce((s, l) => s + l.principalAmount, 0);
    const principal3wRecovered = fCols.reduce((s, c) => s + c.principalComponent, 0);
    const principalHlDisbursed = fDisbHl.reduce((s, h) => s + h.principalAmount, 0);
    const principalHlRecovered = fHlPays.reduce((s, p) => s + p.principalPaid, 0);

    let cashCollected = 0;
    let bankDigitalCollected = 0;
    let chequeCollected = 0;

    for (const c of fCols) {
      if (c.mode === 'Cash') cashCollected += c.totalAmount;
      else if (c.mode === 'Cheque') chequeCollected += c.totalAmount;
      else bankDigitalCollected += c.totalAmount;
    }
    for (const p of fHlPays) {
      if (p.mode === 'Cash') cashCollected += p.totalAmount;
      else if (p.mode === 'Cheque') chequeCollected += p.totalAmount;
      else bankDigitalCollected += p.totalAmount;
    }

    const closing3wDebtors = fOpenLoans.reduce((s, l) => s + l.remainingBalance, 0);
    const closingHlDebtors = fOpenHl.reduce((s, h) => s + h.remainingPrincipal, 0);

    return {
      firmName: firm,
      emiInterestIncome,
      handLoanInterestIncome,
      lateFeeIncome,
      totalTaxableIncome,
      deductibleExpenses,
      netTaxableProfit,
      principal3wDisbursed,
      principal3wRecovered,
      principalHlDisbursed,
      principalHlRecovered,
      cashCollected,
      bankDigitalCollected,
      chequeCollected,
      totalReceiptsCollected: cashCollected + bankDigitalCollected + chequeCollected,
      receiptCount: fCols.length + fHlPays.length,
      closing3wDebtors,
      closingHlDebtors,
      totalClosingDebtors: closing3wDebtors + closingHlDebtors,
    };
  });

  // Build 12-Month FY or Date-Range Monthly Summary
  const monthMap = new Map<string, CaMonthlyFyRow>();
  const ensureMonth = (mk: string): CaMonthlyFyRow => {
    let row = monthMap.get(mk);
    if (!row) {
      row = {
        monthKey: mk,
        monthLabel: formatMonthShort(mk),
        disbursed3w: 0,
        disbursedHl: 0,
        emiInterest: 0,
        hlInterest: 0,
        lateFees: 0,
        totalTaxableIncome: 0,
        principalRecovered: 0,
        cashCollected: 0,
        bankDigitalCollected: 0,
        chequeCollected: 0,
        totalCollected: 0,
        receiptCount: 0,
      };
      monthMap.set(mk, row);
    }
    return row;
  };

  if (fyStartYear !== null) {
    for (const mk of buildFyMonthKeys(fyStartYear)) {
      ensureMonth(mk);
    }
  }

  for (const l of disbursedLoans) {
    const mk = l.disbursementDate.slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(mk)) ensureMonth(mk).disbursed3w += l.principalAmount;
  }
  for (const h of disbursedHandLoans) {
    const mk = h.disbursementDate.slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(mk)) ensureMonth(mk).disbursedHl += h.principalAmount;
  }
  for (const c of filteredCollections) {
    const mk = c.date.slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(mk)) continue;
    const row = ensureMonth(mk);
    row.emiInterest += c.interestComponent;
    row.lateFees += c.lateFeePaid;
    row.totalTaxableIncome += c.interestComponent + c.lateFeePaid;
    row.principalRecovered += c.principalComponent;
    if (c.mode === 'Cash') row.cashCollected += c.totalAmount;
    else if (c.mode === 'Cheque') row.chequeCollected += c.totalAmount;
    else row.bankDigitalCollected += c.totalAmount;
    row.totalCollected += c.totalAmount;
    row.receiptCount += 1;
  }
  for (const p of filteredHandLoanPayments) {
    const mk = p.date.slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(mk)) continue;
    const row = ensureMonth(mk);
    row.hlInterest += p.interestPaid;
    row.totalTaxableIncome += p.interestPaid;
    row.principalRecovered += p.principalPaid;
    if (p.mode === 'Cash') row.cashCollected += p.totalAmount;
    else if (p.mode === 'Cheque') row.chequeCollected += p.totalAmount;
    else row.bankDigitalCollected += p.totalAmount;
    row.totalCollected += p.totalAmount;
    row.receiptCount += 1;
  }

  const monthlyRows = Array.from(monthMap.values()).sort((a, b) =>
    a.monthKey.localeCompare(b.monthKey),
  );

  // Mode-wise Cash vs Bank reconciliation
  const modeOrder: { mode: string; group: 'Cash Book' | 'Bank Statement' | 'Cheque Clearing' }[] = [
    { mode: 'Cash', group: 'Cash Book' },
    { mode: 'UPI', group: 'Bank Statement' },
    { mode: 'IMPS / Bank', group: 'Bank Statement' },
    { mode: 'e-NACH', group: 'Bank Statement' },
    { mode: 'Cheque', group: 'Cheque Clearing' },
  ];
  const modeMap = new Map<string, CaModeTallyRow>();
  for (const m of modeOrder) {
    modeMap.set(m.mode, { mode: m.mode, group: m.group, receiptCount: 0, amount: 0 });
  }
  const addMode = (mode: string, amount: number) => {
    const existing = modeMap.get(mode) ?? {
      mode,
      group: mode === 'Cash' ? 'Cash Book' : mode === 'Cheque' ? 'Cheque Clearing' : 'Bank Statement',
      receiptCount: 0,
      amount: 0,
    };
    existing.receiptCount += 1;
    existing.amount += amount;
    modeMap.set(mode, existing);
  };
  for (const c of filteredCollections) addMode(c.mode, c.totalAmount);
  for (const p of filteredHandLoanPayments) addMode(p.mode, p.totalAmount);
  const modeRows = Array.from(modeMap.values());

  // Section 269ST Cash Compliance Check (cumulative cash per customer/firm in period >= ₹50k or >= ₹2L)
  const cashByCustomer = new Map<
    string,
    {
      borrowerName: string;
      firmName: string;
      accountRef: string;
      totalCashInPeriod: number;
      largestSingleCash: number;
      cashReceiptCount: number;
    }
  >();

  const recordCashTx = (
    key: string,
    borrowerName: string,
    firmName: string,
    accountRef: string,
    amount: number,
  ) => {
    const cur = cashByCustomer.get(key) ?? {
      borrowerName,
      firmName,
      accountRef,
      totalCashInPeriod: 0,
      largestSingleCash: 0,
      cashReceiptCount: 0,
    };
    cur.totalCashInPeriod += amount;
    if (amount > cur.largestSingleCash) cur.largestSingleCash = amount;
    cur.cashReceiptCount += 1;
    cashByCustomer.set(key, cur);
  };

  for (const c of filteredCollections) {
    if (c.mode === 'Cash') {
      recordCashTx(
        `${c.firmName}::${c.borrowerName.toLowerCase()}`,
        c.borrowerName,
        c.firmName,
        `${c.loanNumber} (${c.rtoNumber})`,
        c.totalAmount,
      );
    }
  }
  for (const p of filteredHandLoanPayments) {
    if (p.mode === 'Cash') {
      recordCashTx(
        `${p.firmName}::${p.borrowerName.toLowerCase()}`,
        p.borrowerName,
        p.firmName,
        p.loanNumber,
        p.totalAmount,
      );
    }
  }

  const cashFlags: CashComplianceFlag[] = Array.from(cashByCustomer.values())
    .filter((entry) => entry.totalCashInPeriod >= 50000 || entry.largestSingleCash >= 50000)
    .map((entry) => ({
      ...entry,
      severity: (entry.totalCashInPeriod >= 200000
        ? 'Sec 269ST Limit (>= ₹2L)'
        : 'High Cash Watch (>= ₹50k)') as CashComplianceFlag['severity'],
    }))
    .sort((a, b) => b.totalCashInPeriod - a.totalCashInPeriod);

  // NPA 90+ DPD calculation
  let npa90Exposure = 0;
  let npa90Count = 0;
  for (const l of openLoans) {
    if (getOverdueDays(l, nowMs) >= 90) {
      npa90Exposure += l.remainingBalance;
      npa90Count += 1;
    }
  }
  for (const h of openHandLoans) {
    if (computeHandLoanLive(h, nowMs).overdueDays >= 90) {
      npa90Exposure += h.remainingPrincipal;
      npa90Count += 1;
    }
  }

  const totals = {
    emiInterestIncome: firmRows.reduce((s, r) => s + r.emiInterestIncome, 0),
    handLoanInterestIncome: firmRows.reduce((s, r) => s + r.handLoanInterestIncome, 0),
    lateFeeIncome: firmRows.reduce((s, r) => s + r.lateFeeIncome, 0),
    totalTaxableIncome: firmRows.reduce((s, r) => s + r.totalTaxableIncome, 0),
    deductibleExpenses: firmRows.reduce((s, r) => s + r.deductibleExpenses, 0),
    netTaxableProfit: firmRows.reduce((s, r) => s + r.netTaxableProfit, 0),
    totalPrincipalDisbursed: firmRows.reduce(
      (s, r) => s + r.principal3wDisbursed + r.principalHlDisbursed,
      0,
    ),
    totalPrincipalRecovered: firmRows.reduce(
      (s, r) => s + r.principal3wRecovered + r.principalHlRecovered,
      0,
    ),
    cashCollected: firmRows.reduce((s, r) => s + r.cashCollected, 0),
    bankDigitalCollected: firmRows.reduce((s, r) => s + r.bankDigitalCollected, 0),
    chequeCollected: firmRows.reduce((s, r) => s + r.chequeCollected, 0),
    totalCollected: firmRows.reduce((s, r) => s + r.totalReceiptsCollected, 0),
    receiptCount: firmRows.reduce((s, r) => s + r.receiptCount, 0),
    closing3wDebtors: firmRows.reduce((s, r) => s + r.closing3wDebtors, 0),
    closingHlDebtors: firmRows.reduce((s, r) => s + r.closingHlDebtors, 0),
    totalClosingDebtors: firmRows.reduce((s, r) => s + r.totalClosingDebtors, 0),
    npa90Exposure,
    npa90Count,
  };

  return {
    businessName,
    branchCity,
    registrationNo,
    supportPhone,
    selectedFirm,
    periodLabel,
    periodSlug,
    startDate,
    endDate,
    generatedIso: getIndiaTodayIso(),
    firmRows,
    monthlyRows,
    modeRows,
    cashFlags,
    filteredCollections,
    filteredHandLoanPayments,
    filteredCashbookEntries,
    disbursedLoans,
    disbursedHandLoans,
    openLoans,
    openHandLoans,
    totals,
  };
}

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

export function exportCaTaxExcelPack(report: CaTaxReportData): void {
  const nowMs = Date.now();
  const wb = XLSX.utils.book_new();

  // Sheet 1: Tax P&L Summary (Firm-Wise)
  const pnlRows = report.firmRows.map((r) => ({
    Business: report.businessName,
    Period: report.periodLabel,
    'Firm Name': r.firmName,
    '3W Interest Income (INR)': r.emiInterestIncome,
    'Hand Loan Interest Income (INR)': r.handLoanInterestIncome,
    'Late Fee / Penalty Income (INR)': r.lateFeeIncome,
    'Total Gross Revenue (INR)': r.totalTaxableIncome,
    'Deductible Office Expenses (INR)': r.deductibleExpenses,
    'Net Taxable Profit (INR)': r.netTaxableProfit,
    '3W Principal Disbursed (INR)': r.principal3wDisbursed,
    '3W Principal Recovered (INR)': r.principal3wRecovered,
    'Hand Loan Principal Disbursed (INR)': r.principalHlDisbursed,
    'Hand Loan Principal Recovered (INR)': r.principalHlRecovered,
    'Cash Receipts (INR)': r.cashCollected,
    'Bank / UPI / e-NACH Receipts (INR)': r.bankDigitalCollected,
    'Cheque Receipts (INR)': r.chequeCollected,
    'Total Gross Receipts (INR)': r.totalReceiptsCollected,
    'Closing 3W Debtors (INR)': r.closing3wDebtors,
    'Closing Hand Loan Debtors (INR)': r.closingHlDebtors,
    'Total Closing Debtors (INR)': r.totalClosingDebtors,
  }));

  if (pnlRows.length > 1) {
    pnlRows.push({
      Business: report.businessName,
      Period: report.periodLabel,
      'Firm Name': 'CONSOLIDATED TOTAL',
      '3W Interest Income (INR)': report.totals.emiInterestIncome,
      'Hand Loan Interest Income (INR)': report.totals.handLoanInterestIncome,
      'Late Fee / Penalty Income (INR)': report.totals.lateFeeIncome,
      'Total Gross Revenue (INR)': report.totals.totalTaxableIncome,
      'Deductible Office Expenses (INR)': report.totals.deductibleExpenses,
      'Net Taxable Profit (INR)': report.totals.netTaxableProfit,
      '3W Principal Disbursed (INR)': report.firmRows.reduce((s, r) => s + r.principal3wDisbursed, 0),
      '3W Principal Recovered (INR)': report.firmRows.reduce((s, r) => s + r.principal3wRecovered, 0),
      'Hand Loan Principal Disbursed (INR)': report.firmRows.reduce((s, r) => s + r.principalHlDisbursed, 0),
      'Hand Loan Principal Recovered (INR)': report.firmRows.reduce((s, r) => s + r.principalHlRecovered, 0),
      'Cash Receipts (INR)': report.totals.cashCollected,
      'Bank / UPI / e-NACH Receipts (INR)': report.totals.bankDigitalCollected,
      'Cheque Receipts (INR)': report.totals.chequeCollected,
      'Total Gross Receipts (INR)': report.totals.totalCollected,
      'Closing 3W Debtors (INR)': report.totals.closing3wDebtors,
      'Closing Hand Loan Debtors (INR)': report.totals.closingHlDebtors,
      'Total Closing Debtors (INR)': report.totals.totalClosingDebtors,
    });
  }
  XLSX.utils.book_append_sheet(wb, autoFitSheet(pnlRows), '1. Tax P&L Summary');

  // Sheet 2: Monthly Financial Year Breakdown (Apr - Mar)
  const monthlySheet = report.monthlyRows.map((m) => ({
    Month: m.monthLabel,
    '3W Principal Disbursed (INR)': m.disbursed3w,
    'Hand Loan Disbursed (INR)': m.disbursedHl,
    '3W Interest Income (INR)': m.emiInterest,
    'Hand Loan Interest Income (INR)': m.hlInterest,
    'Late Fee Income (INR)': m.lateFees,
    'Total Taxable Income (INR)': m.totalTaxableIncome,
    'Principal Recovered (INR)': m.principalRecovered,
    'Cash Book Receipts (INR)': m.cashCollected,
    'Bank / UPI Receipts (INR)': m.bankDigitalCollected,
    'Cheque Receipts (INR)': m.chequeCollected,
    'Total Receipts (INR)': m.totalCollected,
    'Voucher Count': m.receiptCount,
  }));
  XLSX.utils.book_append_sheet(
    wb,
    autoFitSheet(
      monthlySheet.length > 0 ? monthlySheet : [{ Message: 'No monthly transactions in this period' }],
    ),
    '2. Monthly FY Summary',
  );

  // Sheet 3: 3W EMI Receipt Voucher Register
  const emiVoucherRows = report.filteredCollections.map((c) => ({
    'Voucher Date': formatIndianDate(c.date),
    'ISO Date': c.date.slice(0, 10),
    'Receipt No': c.receiptNumber,
    'Firm Name': c.firmName,
    'Loan Account No': c.loanNumber,
    'Borrower Name': c.borrowerName,
    'Vehicle RTO No': c.rtoNumber,
    'Receipt Type': c.kind,
    'Payment Mode': c.mode,
    'Book Ledger': c.mode === 'Cash' ? 'Cash Book' : c.mode === 'Cheque' ? 'Cheque' : 'Bank Book',
    'UTR / Reference': c.referenceId,
    'Principal Recovered (INR)': c.principalComponent,
    'Interest Income (INR)': c.interestComponent,
    'Late Fee Income (INR)': c.lateFeePaid,
    'Total Amount Received (INR)': c.totalAmount,
    'Collected By': c.collectedBy,
    Narration: c.note ?? '',
  }));
  XLSX.utils.book_append_sheet(
    wb,
    autoFitSheet(
      emiVoucherRows.length > 0
        ? emiVoucherRows
        : [{ Message: `No 3W EMI receipts found for ${report.periodLabel}` }],
    ),
    '3. 3W EMI Vouchers',
  );

  // Sheet 4: Hand Loan Receipt Voucher Register
  const hlVoucherRows = report.filteredHandLoanPayments.map((p) => ({
    'Voucher Date': formatIndianDate(p.date),
    'ISO Date': p.date.slice(0, 10),
    'Receipt No': p.receiptNumber,
    'Firm Name': p.firmName,
    'Hand Loan No': p.loanNumber,
    'Borrower Name': p.borrowerName,
    'Payment Type': p.kind,
    'Payment Mode': p.mode,
    'Book Ledger': p.mode === 'Cash' ? 'Cash Book' : p.mode === 'Cheque' ? 'Cheque' : 'Bank Book',
    'UTR / Reference': p.referenceId,
    'Principal Recovered (INR)': p.principalPaid,
    'Interest Income (INR)': p.interestPaid,
    'Total Amount Received (INR)': p.totalAmount,
    'Balance Principal After (INR)': p.remainingPrincipalAfter,
    Narration: p.note ?? '',
  }));
  XLSX.utils.book_append_sheet(
    wb,
    autoFitSheet(
      hlVoucherRows.length > 0
        ? hlVoucherRows
        : [{ Message: `No Hand Loan receipts found for ${report.periodLabel}` }],
    ),
    '4. Hand Loan Vouchers',
  );

  // Sheet 5: New Loan Disbursements (Capital Outflow during FY)
  const disbRows: Record<string, unknown>[] = [
    ...report.disbursedLoans.map((l) => ({
      'Disbursement Date': formatIndianDate(l.disbursementDate),
      'Firm Name': l.firmName,
      'Loan Category': '3-Wheeler Auto Loan',
      'Loan Number': l.loanNumber,
      'Borrower Name': l.borrower.fullName,
      Mobile: l.borrower.mobile,
      'KYC Aadhaar Last 4': `XXXX-${l.borrower.aadhaarLast4}`,
      'Vehicle RTO No': l.vehicle.rtoNumber,
      'Principal Disbursed (INR)': l.principalAmount,
      'Simple Interest Rate': `${l.interestRatePa}% p.a.`,
      'Tenure (Months)': l.tenureMonths,
      'Total Agreement Value (INR)': l.totalPayable,
      Status: l.status,
    })),
    ...report.disbursedHandLoans.map((h) => ({
      'Disbursement Date': formatIndianDate(h.disbursementDate),
      'Firm Name': h.firmName,
      'Loan Category': 'Hand Loan',
      'Loan Number': h.loanNumber,
      'Borrower Name': h.borrowerName,
      Mobile: h.mobile,
      'KYC Aadhaar Last 4': 'Linked 3W Customer',
      'Vehicle RTO No': h.linkedRtoNumber ?? '-',
      'Principal Disbursed (INR)': h.principalAmount,
      'Simple Interest Rate': `${h.interestRate}% ${h.rateUnit}`,
      'Tenure (Months)': h.durationMonths,
      'Total Agreement Value (INR)': h.principalAmount,
      Status: h.status,
    })),
  ];
  XLSX.utils.book_append_sheet(
    wb,
    autoFitSheet(
      disbRows.length > 0
        ? disbRows
        : [{ Message: `No new loans disbursed in ${report.periodLabel}` }],
    ),
    '5. New Disbursements',
  );

  // Sheet 6: Closing Sundry Debtors Schedule (Balance Sheet Assets)
  const debtorRows: Record<string, unknown>[] = [
    ...report.openLoans.map((l) => {
      const dpd = getOverdueDays(l, nowMs);
      return {
        'Firm Name': l.firmName,
        'Account Type': '3-Wheeler Auto Loan',
        'Loan Number': l.loanNumber,
        'Borrower Name': l.borrower.fullName,
        Mobile: l.borrower.mobile,
        'Vehicle RTO No': l.vehicle.rtoNumber,
        'Disbursement Date': formatIndianDate(l.disbursementDate),
        'Principal Sanctioned (INR)': l.principalAmount,
        'Total Collected Till Date (INR)': l.totalCollected,
        'Closing Receivable Balance (INR)': l.remainingBalance,
        'Overdue Days (DPD)': dpd,
        'Asset Classification': dpd >= 90 ? 'NPA (90+ DPD)' : dpd > 0 ? 'Overdue' : 'Standard',
      };
    }),
    ...report.openHandLoans.map((h) => {
      const live = computeHandLoanLive(h, nowMs);
      return {
        'Firm Name': h.firmName,
        'Account Type': 'Hand Loan',
        'Loan Number': h.loanNumber,
        'Borrower Name': h.borrowerName,
        Mobile: h.mobile,
        'Vehicle RTO No': h.linkedRtoNumber ?? '-',
        'Disbursement Date': formatIndianDate(h.disbursementDate),
        'Principal Sanctioned (INR)': h.principalAmount,
        'Total Collected Till Date (INR)': h.totalPrincipalPaid + h.totalInterestPaid,
        'Closing Receivable Balance (INR)': h.remainingPrincipal,
        'Overdue Days (DPD)': live.overdueDays,
        'Asset Classification':
          live.overdueDays >= 90
            ? 'NPA (90+ DPD)'
            : live.overdueDays > 0
              ? 'Overdue'
              : 'Standard',
      };
    }),
  ];
  XLSX.utils.book_append_sheet(
    wb,
    autoFitSheet(
      debtorRows.length > 0 ? debtorRows : [{ Message: 'No open/active debtors found' }],
    ),
    '6. Closing Debtors BS',
  );

  // Sheet 7: Cash vs Bank Tally & Sec 269ST Compliance
  const cashAuditRows: Record<string, unknown>[] = [
    ...report.modeRows.map((m) => ({
      Section: 'Mode-Wise Reconciliation',
      'Payment Mode / Customer': m.mode,
      'Accounting Book / Firm': m.group,
      'Account Ref': '-',
      'Voucher Count': m.receiptCount,
      'Amount (INR)': m.amount,
      'Compliance Status': 'Reconciled',
    })),
    ...(report.cashFlags.length > 0
      ? report.cashFlags.map((f) => ({
          Section: 'Sec 269ST Cash Audit Flag',
          'Payment Mode / Customer': f.borrowerName,
          'Accounting Book / Firm': f.firmName,
          'Account Ref': f.accountRef,
          'Voucher Count': f.cashReceiptCount,
          'Amount (INR)': f.totalCashInPeriod,
          'Compliance Status': `${f.severity} (Max single: Rs. ${f.largestSingleCash})`,
        }))
      : [
          {
            Section: 'Sec 269ST Cash Audit Flag',
            'Payment Mode / Customer': 'No customer cash receipts >= Rs. 50,000 in this period',
            'Accounting Book / Firm': '-',
            'Account Ref': '-',
            'Voucher Count': 0,
            'Amount (INR)': 0,
            'Compliance Status': 'All Clear',
          },
        ]),
  ];
  XLSX.utils.book_append_sheet(wb, autoFitSheet(cashAuditRows), '7. Cash & 269ST Audit');

  // Sheet 8: Office Expenses & Cashbook Vouchers (P&L Deductions)
  const expenseVoucherRows = report.filteredCashbookEntries.map((e) => ({
    'Voucher Date': formatIndianDate(e.date),
    'ISO Date': e.date.slice(0, 10),
    'Voucher No': e.voucherNumber,
    'Firm Name': e.firmName,
    'Entry Type': e.entryType,
    'Expense / Ledger Head': e.category,
    'Payment Mode': e.mode,
    'Tax Deductible': e.entryType === 'Expense' ? 'Yes (P&L Expense)' : 'No (Balance Sheet)',
    'Party / Paid To / From': e.paidToOrFrom,
    'Bill / Ref No': e.referenceId,
    'Amount (INR)': e.amount,
    Narration: e.note ?? '',
  }));
  XLSX.utils.book_append_sheet(
    wb,
    autoFitSheet(
      expenseVoucherRows.length > 0
        ? expenseVoucherRows
        : [{ Message: `No office expense or cashbook vouchers found for ${report.periodLabel}` }],
    ),
    '8. Office Expenses P&L',
  );

  const firmSlug =
    report.selectedFirm === 'All'
      ? 'All-Firms'
      : report.selectedFirm.replace(/[^a-zA-Z0-9]+/g, '-');
  XLSX.writeFile(wb, `CA-Tax-Pack-${firmSlug}-${report.periodSlug}.xlsx`);
}

function formatRs(value: number): string {
  const safe = Number.isFinite(value) ? Math.round(value) : 0;
  return `Rs. ${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(safe)}`;
}

function getLastTableY(doc: jsPDF, fallbackY: number): number {
  const withTable = doc as jsPDF & { lastAutoTable?: { finalY?: number } };
  return withTable.lastAutoTable?.finalY ?? fallbackY;
}

export function downloadCaTaxSummaryPdf(report: CaTaxReportData): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Letterhead
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42);
  doc.text(report.businessName.toUpperCase(), 14, 15);

  doc.setFontSize(9.5);
  doc.setTextColor(13, 110, 93);
  doc.text(
    `CA / INCOME TAX ACCOUNTANT SUMMARY  |  ${report.selectedFirm === 'All' ? 'All Firms Consolidated' : report.selectedFirm}`,
    14,
    21,
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `${report.branchCity}  |  Reg: ${report.registrationNo}  |  Phone: ${report.supportPhone}`,
    14,
    26,
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(report.periodLabel, pageWidth - 14, 15, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(`Prepared on: ${formatIndianDate(report.generatedIso)}`, pageWidth - 14, 21, {
    align: 'right',
  });

  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.5);
  doc.line(14, 29, pageWidth - 14, 29);

  // Executive KPI Table
  autoTable(doc, {
    startY: 33,
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 2.5, textColor: [15, 23, 42] },
    headStyles: { fillColor: [13, 110, 93], textColor: [255, 255, 255], fontStyle: 'bold' },
    head: [
      [
        'Net Taxable Profit (P&L)',
        'Cash vs. Bank Receipts',
        'Capital Disbursed (FY)',
        'Closing Sundry Debtors (BS)',
      ],
    ],
    body: [
      [
        `${formatRs(report.totals.netTaxableProfit)}\nGross Rev: ${formatRs(report.totals.totalTaxableIncome)}\nLess Exp: ${formatRs(report.totals.deductibleExpenses)}`,
        `${formatRs(report.totals.totalCollected)}\nCash: ${formatRs(report.totals.cashCollected)}\nBank/UPI: ${formatRs(report.totals.bankDigitalCollected)}`,
        `${formatRs(report.totals.totalPrincipalDisbursed)}\nPrincipal Recd: ${formatRs(report.totals.totalPrincipalRecovered)}\n${report.disbursedLoans.length} 3W + ${report.disbursedHandLoans.length} HL loans`,
        `${formatRs(report.totals.totalClosingDebtors)}\n3W Book: ${formatRs(report.totals.closing3wDebtors)}\nHL Book: ${formatRs(report.totals.closingHlDebtors)}`,
      ],
    ],
    margin: { left: 14, right: 14 },
  });

  // Table 1: Firm-Wise P&L Income & Debtors Summary
  let nextY = getLastTableY(doc, 65) + 7;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('1. FIRM-WISE TAXABLE REVENUE & BALANCE SHEET SUMMARY', 14, nextY);

  autoTable(doc, {
    startY: nextY + 2,
    theme: 'grid',
    styles: { fontSize: 7.8, cellPadding: 2, textColor: [15, 23, 42] },
    headStyles: { fillColor: [241, 245, 249], textColor: [51, 65, 85], fontStyle: 'bold' },
    footStyles: { fillColor: [248, 250, 252], textColor: [15, 23, 42], fontStyle: 'bold' },
    head: [
      [
        'Firm Name',
        '3W Int.',
        'HL Int.',
        'Gross Rev.',
        'Office Exp.',
        'Net Profit',
        'Cash / Bank',
        'Closing Debtors',
      ],
    ],
    body: report.firmRows.map((r) => [
      r.firmName,
      formatRs(r.emiInterestIncome),
      formatRs(r.handLoanInterestIncome),
      formatRs(r.totalTaxableIncome),
      formatRs(r.deductibleExpenses),
      formatRs(r.netTaxableProfit),
      `${formatRs(r.cashCollected)} / ${formatRs(r.bankDigitalCollected)}`,
      formatRs(r.totalClosingDebtors),
    ]),
    foot: [
      [
        'TOTAL',
        formatRs(report.totals.emiInterestIncome),
        formatRs(report.totals.handLoanInterestIncome),
        formatRs(report.totals.totalTaxableIncome),
        formatRs(report.totals.deductibleExpenses),
        formatRs(report.totals.netTaxableProfit),
        `${formatRs(report.totals.cashCollected)} / ${formatRs(report.totals.bankDigitalCollected)}`,
        formatRs(report.totals.totalClosingDebtors),
      ],
    ],
    columnStyles: {
      1: { halign: 'right' },
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right', fontStyle: 'bold' },
      6: { halign: 'right' },
      7: { halign: 'right' },
    },
    margin: { left: 14, right: 14 },
  });

  // Table 2: Mode-Wise Cash vs Bank Statement Tally
  nextY = getLastTableY(doc, 115) + 7;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('2. CASH BOOK VS. BANK STATEMENT RECONCILIATION', 14, nextY);

  autoTable(doc, {
    startY: nextY + 2,
    theme: 'grid',
    styles: { fontSize: 8, cellPadding: 2, textColor: [15, 23, 42] },
    headStyles: { fillColor: [241, 245, 249], textColor: [51, 65, 85], fontStyle: 'bold' },
    head: [['Payment Mode', 'Accounting Ledger', 'Voucher Count', 'Total Amount (INR)']],
    body: report.modeRows.map((m) => [
      m.mode,
      m.group,
      String(m.receiptCount),
      formatRs(m.amount),
    ]),
    columnStyles: {
      2: { halign: 'right' },
      3: { halign: 'right', fontStyle: 'bold' },
    },
    margin: { left: 14, right: 14 },
  });

  // Table 3: Monthly Financial Year Breakdown
  nextY = getLastTableY(doc, 165) + 7;
  if (nextY > 235) {
    doc.addPage();
    nextY = 18;
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('3. MONTH-BY-MONTH FINANCIAL YEAR INCOME & RECEIPTS', 14, nextY);

  autoTable(doc, {
    startY: nextY + 2,
    theme: 'grid',
    styles: { fontSize: 7.5, cellPadding: 1.8, textColor: [15, 23, 42] },
    headStyles: { fillColor: [241, 245, 249], textColor: [51, 65, 85], fontStyle: 'bold' },
    head: [
      [
        'Month',
        'Disbursed',
        '3W Int.',
        'HL Int.',
        'Late Fees',
        'Taxable Inc.',
        'Cash Recd',
        'Bank/UPI',
        'Total Recd',
      ],
    ],
    body: report.monthlyRows.map((m) => [
      m.monthLabel,
      formatRs(m.disbursed3w + m.disbursedHl),
      formatRs(m.emiInterest),
      formatRs(m.hlInterest),
      formatRs(m.lateFees),
      formatRs(m.totalTaxableIncome),
      formatRs(m.cashCollected),
      formatRs(m.bankDigitalCollected),
      formatRs(m.totalCollected),
    ]),
    columnStyles: {
      1: { halign: 'right' },
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right', fontStyle: 'bold' },
      6: { halign: 'right' },
      7: { halign: 'right' },
      8: { halign: 'right' },
    },
    margin: { left: 14, right: 14, bottom: 18 },
  });

  // Section 269ST Compliance & NPA Note
  nextY = getLastTableY(doc, 220) + 7;
  if (nextY > 255) {
    doc.addPage();
    nextY = 18;
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text('4. AUDIT NOTES (SECTION 269ST CASH LIMIT & NPA 90+ DPD)', 14, nextY);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(71, 85, 105);
  const note1 =
    report.cashFlags.length === 0
      ? '- Section 269ST Cash Check: No customer crossed Rs. 50,000 cumulative cash receipts during this period.'
      : `- Section 269ST Cash Check: ${report.cashFlags.length} customer account(s) had high cash receipts (>= Rs. 50,000). Detailed customer list is included in Sheet 7 of the CA Excel Pack.`;
  const note2 = `- Overdue / NPA (90+ Days Past Due): ${report.totals.npa90Count} open account(s) totaling ${formatRs(report.totals.npa90Exposure)}.`;
  const note3 =
    '- Accounting Basis: Cash-basis receipt register (Simple Interest component separated from Principal recovery on each voucher).';
  doc.text(doc.splitTextToSize(note1, pageWidth - 28), 14, nextY + 5);
  doc.text(note2, 14, nextY + 13);
  doc.text(note3, 14, nextY + 18);

  // Page numbers footer
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `${report.businessName} - CA Tax Summary (${report.periodLabel}) - E. & O.E.`,
      14,
      pageHeight - 9,
    );
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - 14, pageHeight - 9, { align: 'right' });
  }

  const firmSlug =
    report.selectedFirm === 'All'
      ? 'All-Firms'
      : report.selectedFirm.replace(/[^a-zA-Z0-9]+/g, '-');
  doc.save(`CA-Tax-Summary-${firmSlug}-${report.periodSlug}.pdf`);
}
