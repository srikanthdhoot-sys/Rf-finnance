import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import {
  advanceDueDate,
  buildEmiSchedule,
  buildHandLoanReceiptText,
  buildHandLoanWhatsAppReminder,
  buildInvestorPayoutWhatsAppText,
  buildMissingBackdatedCollectionsForLoan,
  buildWhatsAppReceiptText,
  buildWhatsAppReminderText,
  buildWhatsAppUrl,
  calculateHandLoanQuote,
  calculateLoanQuote,
  computeForeclosureAmount,
  computeHandLoanLive,
  computeInvestorLive,
  computeVoidedRemainingBalance,
  formatINR,
  formatIndianDate,
  formatTelHref,
  getCustomerIdentityKey,
  getDaysDeltaFromToday,
  getLoanEmiProgress,
  getOverdueDays,
  normalizeIndianPhoneDigits,
  normalizeRtoKey,
  roundINR,
} from '../lib/financeMath.ts';
import { getCurrentIndianFyStartYear } from '../lib/taxAccountantExport.ts';
import { parse3WLoansFile, parseHandLoansFile } from '../lib/excelImport.ts';
import {
  WEEKLY_BACKUP_INTERVAL_MS,
  evaluateBackupReminder,
} from '../lib/backupReminder.ts';
import type {
  CollectionRecord,
  HandLoan,
  InvestorDeposit,
  InvestorPayout,
  ThreeWheelerLoan,
} from '../types/finance.ts';

const NOW_IST_MS = Date.parse('2026-12-30T06:30:00Z'); // 2026-12-30 12:00 IST

function makeLoan(overrides: Partial<ThreeWheelerLoan> = {}): ThreeWheelerLoan {
  return {
    id: 'l-edge',
    loanNumber: 'RF-2026-0099',
    firmName: 'Rameshwari Financiers',
    borrower: {
      fullName: 'Suresh Naik',
      mobile: '9876543210',
      city: 'Pune',
      area: 'Katraj',
      aadhaarLast4: '5678',
      guarantorName: 'Mahesh Naik',
      guarantorMobile: '9123456780',
    },
    vehicle: {
      category: 'Passenger Auto',
      make: 'Bajaj',
      model: 'RE Compact',
      fuelType: 'CNG',
      year: 2026,
      rtoNumber: 'MH12AB1234',
      chassisLast6: '123456',
      onRoadPrice: 200000,
      downPayment: 50000,
      hypothecationStatus: 'HP Active',
      insuranceValidTill: '2027-06-30',
      imageUrl: '',
    },
    principalAmount: 100000,
    interestType: 'Simple Interest',
    interestRatePa: 20,
    tenureMonths: 12,
    frequency: 'Monthly',
    emiAmount: 10000,
    totalPayable: 120000,
    totalInterest: 20000,
    remainingBalance: 120000,
    totalCollected: 0,
    emisPaid: 0,
    totalEmis: 12,
    lateFeeDue: 0,
    disbursementDate: '2026-01-10',
    nextDueDate: '2026-12-30',
    lastPaymentDate: '',
    status: 'Active',
    fieldAgent: 'Srikanth Dhoot',
    ...overrides,
  };
}

function makeCollection(overrides: Partial<CollectionRecord> = {}): CollectionRecord {
  return {
    id: 'col-1',
    receiptNumber: 'RF-0099-01',
    loanId: 'l-edge',
    loanNumber: 'RF-2026-0099',
    firmName: 'Rameshwari Financiers',
    borrowerName: 'Suresh Naik',
    rtoNumber: 'MH12AB1234',
    date: '2026-02-10T10:00:00.000Z',
    dueDate: '2026-02-10',
    kind: 'Regular EMI',
    mode: 'UPI',
    totalAmount: 10000,
    principalComponent: 8333,
    interestComponent: 1667,
    lateFeePaid: 0,
    balanceAfter: 110000,
    referenceId: 'UTR123456',
    collectedBy: 'Agent',
    note: '',
    ...overrides,
  };
}

describe('Formatting & normalization edge cases', () => {
  it('formats INR amounts with Indian grouping and handles rounding', () => {
    expect(roundINR(1234.5)).toBe(1235);
    expect(roundINR(1234.49)).toBe(1234);
    expect(formatINR(150000)).toContain('1,50,000');
    expect(formatINR(1500.5, true)).toContain('1,500.50');
    expect(formatIndianDate('2026-12-30')).toBe('30 Dec 2026');
    expect(formatIndianDate('')).toBe('—');
  });

  it('normalizes RTO registration numbers consistently', () => {
    expect(normalizeRtoKey('MH 12 AB 1234')).toBe('MH12AB1234');
    expect(normalizeRtoKey('mh-12 / ab.1234')).toBe('MH12AB1234');
    expect(normalizeRtoKey('  ka 01  z 9999 ')).toBe('KA01Z9999');
    expect(normalizeRtoKey('---')).toBe('');
    expect(normalizeRtoKey('')).toBe('');
  });

  it('normalizes Indian mobile numbers, tel links, and WhatsApp links', () => {
    expect(normalizeIndianPhoneDigits('9876543210')).toBe('919876543210');
    expect(normalizeIndianPhoneDigits('098765 43210')).toBe('919876543210');
    expect(normalizeIndianPhoneDigits('+91-98765-43210')).toBe('919876543210');
    expect(normalizeIndianPhoneDigits('')).toBe('');
    expect(formatTelHref('9876543210')).toBe('tel:+919876543210');
    expect(formatTelHref('')).toBe('#');
    expect(buildWhatsAppUrl('', 'Hello')).toBe('https://wa.me/?text=Hello');
  });

  it('builds customer identity keys falling back cleanly to normalized name when phone is short', () => {
    expect(getCustomerIdentityKey({ fullName: 'A', mobile: '+91 98765-43210' })).toBe(
      'ph:9876543210',
    );
    expect(getCustomerIdentityKey({ fullName: '  Ramesh   Pawar ', mobile: '123' })).toBe(
      'nm:ramesh pawar',
    );
  });

  it('handles invalid dates without throwing', () => {
    expect(Number.isFinite(getDaysDeltaFromToday('not-a-date', NOW_IST_MS))).toBe(true);
    expect(advanceDueDate('invalid', 'Monthly', 1)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('3W Loan lifecycle edge cases', () => {
  it('handles single-EMI 1-month loan cleanly', () => {
    const q = calculateLoanQuote(100000, 0, 12, 1, 'Monthly');
    expect(q.totalEmis).toBe(1);
    expect(q.emiAmount).toBe(q.totalPayable);
    const sched = buildEmiSchedule(
      makeLoan({
        principalAmount: q.sanctionedPrincipal,
        interestRatePa: 12,
        tenureMonths: 1,
        emiAmount: q.emiAmount,
        totalPayable: q.totalPayable,
        totalInterest: q.totalInterest,
        remainingBalance: q.totalPayable,
        totalEmis: 1,
      }),
      NOW_IST_MS,
    );
    expect(sched).toHaveLength(1);
    expect(sched[0].principalPart).toBe(100000);
    expect(sched[0].closingBalance).toBe(0);
  });

  it('returns 0 overdue days for Closed or zero-balance loans', () => {
    const closedOld = makeLoan({
      status: 'Closed',
      nextDueDate: '2025-01-01',
      remainingBalance: 5000,
    });
    const zeroBal = makeLoan({
      status: 'Overdue',
      nextDueDate: '2025-01-01',
      remainingBalance: 0,
    });
    expect(getOverdueDays(closedOld, NOW_IST_MS)).toBe(0);
    expect(getOverdueDays(zeroBal, NOW_IST_MS)).toBe(0);
  });

  it('clamps overpaid loans and reports zero remaining balance due', () => {
    const overpaid = makeLoan({
      totalCollected: 125000,
      remainingBalance: 0,
      emisPaid: 12,
      status: 'Closed',
    });
    const prog = getLoanEmiProgress(overpaid);
    expect(prog.effectiveEmisPaid).toBe(12);
    expect(prog.nextEmiBalanceDue).toBe(0);
    expect(prog.partialPaidTowardNextEmi).toBe(0);
  });

  it('computes foreclosure accurately for closed, zero-interest, and late-fee loans', () => {
    const closed = computeForeclosureAmount(
      makeLoan({ status: 'Closed', remainingBalance: 0, lateFeeDue: 0 }),
    );
    expect(closed.netForeclosurePayable).toBe(0);
    expect(closed.earlyClosureRebate).toBe(0);

    const zeroInt = computeForeclosureAmount(
      makeLoan({
        interestRatePa: 0,
        totalInterest: 0,
        totalPayable: 100000,
        remainingBalance: 50000,
        totalCollected: 50000,
        emisPaid: 6,
        lateFeeDue: 250,
      }),
    );
    expect(zeroInt.earlyClosureRebate).toBe(0);
    expect(zeroInt.netForeclosurePayable).toBe(50250);
  });

  it('skips generating phantom backdated receipts when foreclosed, zero-paid, or lump-sum covered', () => {
    const zeroPaid = makeLoan({ emisPaid: 0 });
    expect(buildMissingBackdatedCollectionsForLoan(zeroPaid, [], '2026-12-30')).toHaveLength(0);

    const foreclosed = makeLoan({ emisPaid: 5, remainingBalance: 0, status: 'Closed' });
    const fcRec = makeCollection({
      id: 'col-fc',
      kind: 'Foreclosure',
      totalAmount: 115000,
    });
    expect(buildMissingBackdatedCollectionsForLoan(foreclosed, [fcRec], '2026-12-30')).toHaveLength(
      0,
    );

    const lumpSumLoan = makeLoan({ emisPaid: 3, remainingBalance: 90000, totalCollected: 30000 });
    const lumpRec = makeCollection({
      id: 'col-lump',
      kind: 'Regular EMI',
      totalAmount: 30000,
      dueDate: '2026-02-10',
    });
    expect(
      buildMissingBackdatedCollectionsForLoan(lumpSumLoan, [lumpRec], '2026-12-30'),
    ).toHaveLength(0);
  });

  it('does not duplicate a backdated EMI that already has a matching due-date receipt', () => {
    const loan = makeLoan({ emisPaid: 3, remainingBalance: 90000, totalCollected: 30000 });
    const existing = makeCollection({
      id: 'col-e2',
      dueDate: '2026-03-10',
      totalAmount: 10000,
    });
    const missing = buildMissingBackdatedCollectionsForLoan(loan, [existing], '2026-12-30');
    expect(missing).toHaveLength(2);
    expect(missing.some((r) => r.dueDate === '2026-03-10')).toBe(false);
  });
});

describe('Hand loans, investors, and WhatsApp message builders', () => {
  it('returns zero live interest for Closed hand loans and Returned investor deposits', () => {
    const hl: HandLoan = {
      id: 'hl-closed',
      loanNumber: 'HL-9',
      firmName: 'Rameshwari Financiers',
      borrowerName: 'Ajay',
      mobile: '9876543210',
      city: 'Pune',
      referencePerson: '',
      purpose: '',
      principalAmount: 50000,
      remainingPrincipal: 0,
      interestRate: 2,
      rateUnit: 'Per Month',
      durationMonths: 6,
      disbursementDate: '2026-01-01',
      dueDate: '2026-07-01',
      lastInterestSettledDate: '2026-07-01',
      totalInterestPaid: 6000,
      totalPrincipalPaid: 50000,
      status: 'Closed',
    };
    const hlLive = computeHandLoanLive(hl, NOW_IST_MS);
    expect(hlLive.accruedInterestDue).toBe(0);
    expect(hlLive.isOverdue).toBe(false);
    expect(hlLive.overdueDays).toBe(0);

    expect(calculateHandLoanQuote(100000, 18, 'Per Annum', 12).monthlyInterest).toBe(1500);

    const inv: InvestorDeposit = {
      id: 'inv-ret',
      accountNumber: 'INV-2',
      firmName: 'Rameshwari Financiers',
      investorName: 'Partner A',
      mobile: '9876543210',
      city: 'Pune',
      relationType: 'Partner',
      principalAmount: 300000,
      remainingPrincipal: 0,
      interestRate: 1,
      rateUnit: 'Per Month',
      depositDate: '2026-01-01',
      lastInterestPaidDate: '2026-10-01',
      totalInterestPaid: 27000,
      totalPrincipalReturned: 300000,
      status: 'Returned',
    };
    expect(computeInvestorLive(inv, NOW_IST_MS).totalPayableToday).toBe(0);
    expect(computeInvestorLive(inv, NOW_IST_MS).monthlyInterestAmount).toBe(0);
  });

  it('generates clean WhatsApp reminder and receipt texts for 3W, hand loans, and investors', () => {
    const loan = makeLoan({ status: 'Closed', remainingBalance: 0 });
    const rec = makeCollection({ balanceAfter: 0, kind: 'Foreclosure' });
    expect(buildWhatsAppReceiptText(rec, 'Rameshwari Financiers')).toContain('Loan Closed');
    expect(buildWhatsAppReminderText(makeLoan(), 'Rameshwari Financiers', 'rf@okaxis')).toContain(
      'MH12AB1234',
    );
    expect(
      buildHandLoanReceiptText(
        {
          receiptNumber: 'HL-R1',
          firmName: 'RF',
          borrowerName: 'Ajay',
          loanNumber: 'HL-1',
          kind: 'Full Settlement',
          mode: 'UPI',
          totalAmount: 51000,
          principalPaid: 50000,
          interestPaid: 1000,
          remainingPrincipalAfter: 0,
          referenceId: 'UTR1',
          date: '2026-12-30',
        },
        'Rameshwari Financiers',
      ),
    ).toContain('Loan Closed');
    const activeHl: HandLoan = {
      id: 'hl-1',
      loanNumber: 'HL-1',
      firmName: 'RF',
      borrowerName: 'Ajay',
      mobile: '9876543210',
      city: 'Pune',
      referencePerson: '',
      purpose: '',
      principalAmount: 50000,
      remainingPrincipal: 50000,
      interestRate: 2,
      rateUnit: 'Per Month',
      durationMonths: 6,
      disbursementDate: '2026-12-01',
      dueDate: '2027-06-01',
      lastInterestSettledDate: '2026-12-01',
      totalInterestPaid: 0,
      totalPrincipalPaid: 0,
      status: 'Active',
    };
    const activeHlLive = computeHandLoanLive(activeHl, NOW_IST_MS);
    expect(
      buildHandLoanWhatsAppReminder(activeHl, activeHlLive, 'Rameshwari Financiers', 'rf@okaxis'),
    ).toContain('HL-1');
    const payout: InvestorPayout = {
      id: 'p1',
      voucherNumber: 'IV-1',
      investorId: 'inv-1',
      accountNumber: 'INV-1',
      firmName: 'RF',
      investorName: 'Partner A',
      date: '2026-12-30',
      kind: 'Monthly Interest',
      mode: 'IMPS / Bank',
      totalAmount: 5000,
      interestPaid: 5000,
      principalReturned: 0,
      remainingPrincipalAfter: 500000,
      referenceId: 'NEFT1',
      note: '',
    };
    expect(buildInvestorPayoutWhatsAppText(payout, 'Rameshwari Financiers')).toContain('IV-1');
    expect(loan.status).toBe('Closed');
  });
});

describe('Excel import edge cases', () => {
  it('normalizes spaced RTO numbers, handles Excel serial dates, and validates required fields', async () => {
    const wb = XLSX.utils.book_new();
    // Excel serial 46023 == 2026-01-01
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet([
        {
          'Borrower Name': 'Vikram Shinde',
          Mobile: '098765-43210',
          'RTO Number': 'mh 12 - xy 4321',
          'Principal Amount': '1,50,000',
          'Interest Rate': 18,
          Tenure: 12,
          'Disbursement Date': 46023,
          'EMIs Paid': 2,
        },
      ]),
      '3W',
    );
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const file = new File([buf], 'edge.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const rows = await parse3WLoansFile(file, 'Rameshwari Financiers');
    expect(rows).toHaveLength(1);
    expect(rows[0].error).toBeUndefined();
    expect(rows[0].principalAmount).toBe(150000);
    expect(rows[0].disbursementDate).toBe('2026-01-01');
    expect(normalizeRtoKey(rows[0].rtoNumber)).toBe('MH12XY4321');
  });

  it('rejects hand loan rows with missing principal or bad mobile', async () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet([
        { 'Borrower Name': 'No Amt', Mobile: '9876543210', 'Principal Amount': 0 },
        { 'Borrower Name': 'Bad Mob', Mobile: '12', 'Principal Amount': 25000 },
      ]),
      'HL',
    );
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const file = new File([buf], 'bad-hl.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const rows = await parseHandLoansFile(file, 'Rameshwari Financiers');
    expect(rows).toHaveLength(2);
    expect(rows[0].error).toBeTruthy();
    expect(rows[1].error).toBeTruthy();
  });
});

describe('Weekly backup reminder boundary cases', () => {
  it('handles corrupt timestamps, exact 7-day boundary, and exact snooze expiry', () => {
    expect(
      evaluateBackupReminder({
        lastJsonBackupAt: 'not-a-date',
        lastExcelBackupAt: '',
        snoozedUntil: 'bad-snooze',
        recordCount: 1,
        nowMs: NOW_IST_MS,
      }),
    ).toMatchObject({ shouldShow: true, reason: 'never' });

    // 1 ms before 7 days -> hidden
    expect(
      evaluateBackupReminder({
        lastJsonBackupAt: new Date(NOW_IST_MS - WEEKLY_BACKUP_INTERVAL_MS + 1).toISOString(),
        lastExcelBackupAt: '',
        snoozedUntil: '',
        recordCount: 1,
        nowMs: NOW_IST_MS,
      }),
    ).toMatchObject({ shouldShow: false, reason: 'recent' });

    // Snooze expiring exactly now -> shown
    expect(
      evaluateBackupReminder({
        lastJsonBackupAt: '',
        lastExcelBackupAt: '',
        snoozedUntil: new Date(NOW_IST_MS).toISOString(),
        recordCount: 1,
        nowMs: NOW_IST_MS,
      }),
    ).toMatchObject({ shouldShow: true, reason: 'never' });
  });
});

describe('Foreclosure void rebate & IST financial year regressions', () => {
  it('restores the full pre-foreclosure balance (including early-closure rebate) on void', () => {
    // Loan totalPayable ₹1,20,000; 10 EMIs (₹1,00,000) paid earlier; remaining ₹20,000
    // Foreclosed for ₹17,500 (₹2,500 rebate) + ₹500 late fee = ₹18,000 receipt -> balance now 0
    const loanAfterForeclosure = makeLoan({
      totalPayable: 120000,
      remainingBalance: 0,
      status: 'Closed',
    });
    const priorReceipts = [makeCollection({ id: 'c-prev', totalAmount: 100000, lateFeePaid: 0 })];
    const foreclosureReceipt = makeCollection({
      id: 'c-fc',
      kind: 'Foreclosure',
      totalAmount: 18000,
      lateFeePaid: 500,
    });
    expect(
      computeVoidedRemainingBalance(loanAfterForeclosure, foreclosureReceipt, priorReceipts),
    ).toBe(20000);

    // Regular EMI void adds back only applied amount (clamped to totalPayable)
    const activeLoan = makeLoan({ totalPayable: 120000, remainingBalance: 110000 });
    const regularReceipt = makeCollection({
      kind: 'Regular EMI',
      totalAmount: 10500,
      lateFeePaid: 500,
    });
    expect(computeVoidedRemainingBalance(activeLoan, regularReceipt, [])).toBe(120000);
  });

  it('uses Asia/Kolkata date for Indian Financial Year start year across midnight IST', () => {
    // 2026-03-31 18:00 UTC == 2026-03-31 23:30 IST -> FY 2025-26 (startYear 2025)
    expect(getCurrentIndianFyStartYear(new Date('2026-03-31T18:00:00Z'))).toBe(2025);
    // 2026-03-31 19:00 UTC == 2026-04-01 00:30 IST -> FY 2026-27 (startYear 2026)
    expect(getCurrentIndianFyStartYear(new Date('2026-03-31T19:00:00Z'))).toBe(2026);
  });
});
