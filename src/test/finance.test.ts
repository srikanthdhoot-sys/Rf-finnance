import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import {
  advanceDueDate,
  buildEmiSchedule,
  buildMissingBackdatedCollectionsForLoan,
  buildWhatsAppUrl,
  calculateHandLoanQuote,
  calculateLoanQuote,
  computeForeclosureAmount,
  computeHandLoanLive,
  computeInvestorLive,
  getBorrowerRepeatHistory,
  getCustomerExposureSummary,
  getDaysDeltaFromToday,
  getIndiaTodayIso,
  getLoanEmiProgress,
  getOverdueDays,
  getUniqueCustomers,
  mergeBackdatedLoanCollections,
  normalizeIndianPhoneDigits,
  normalizeRtoKey,
} from '../lib/financeMath.ts';
import { parse3WLoansFile, parseHandLoansFile } from '../lib/excelImport.ts';
import type { CollectionRecord, ThreeWheelerLoan } from '../types/finance.ts';

// 2026-12-29T19:00:00Z == 2026-12-30 00:30 IST
const IST_JUST_AFTER_MIDNIGHT = Date.parse('2026-12-29T19:00:00Z');

function makeLoan(overrides: Partial<ThreeWheelerLoan> = {}): ThreeWheelerLoan {
  return {
    id: 'l-test',
    loanNumber: 'RF-2026-0001',
    firmName: 'Rameshwari Financiers',
    borrower: {
      fullName: 'Ramesh Pawar',
      mobile: '9876543210',
      city: 'Pune',
      area: 'Swargate Stand',
      aadhaarLast4: '1234',
      guarantorName: '',
      guarantorMobile: '',
    },
    vehicle: {
      category: 'Passenger Auto',
      make: 'Bajaj',
      model: 'RE Compact',
      fuelType: 'CNG',
      year: 2026,
      rtoNumber: 'MH 12 AB 1234',
      chassisLast6: '',
      onRoadPrice: 120000,
      downPayment: 0,
      hypothecationStatus: 'HP Active',
      insuranceValidTill: '',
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
    remainingBalance: 96000,
    totalCollected: 24000,
    emisPaid: 2,
    totalEmis: 12,
    lateFeeDue: 500,
    disbursementDate: '2026-01-10',
    nextDueDate: '2026-04-10',
    lastPaymentDate: '',
    status: 'Overdue',
    fieldAgent: 'Srikanth Dhoot',
    ...overrides,
  };
}

describe('IST calendar-day date helpers', () => {
  it('uses Asia/Kolkata date cleanly after midnight IST', () => {
    expect(getIndiaTodayIso(IST_JUST_AFTER_MIDNIGHT)).toBe('2026-12-30');
    expect(getDaysDeltaFromToday('2026-12-30', IST_JUST_AFTER_MIDNIGHT)).toBe(0);
    expect(getDaysDeltaFromToday('2026-12-29', IST_JUST_AFTER_MIDNIGHT)).toBe(-1);
    expect(getDaysDeltaFromToday('2027-01-05', IST_JUST_AFTER_MIDNIGHT)).toBe(6);
  });

  it('clamps month-end and leap-year due dates accurately', () => {
    expect(advanceDueDate('2024-01-31', 'Monthly', 1)).toBe('2024-02-29');
    expect(advanceDueDate('2025-01-31', 'Monthly', 1)).toBe('2025-02-28');
    expect(advanceDueDate('2025-01-31', 'Monthly', 2)).toBe('2025-03-31');
    expect(advanceDueDate('2026-01-01', 'Weekly', 2)).toBe('2026-01-15');
  });
});

describe('3W Simple Interest quotes & EMI schedule', () => {
  it('computes monthly, weekly, and zero-principal loan quotes', () => {
    expect(calculateLoanQuote(50000, 50000, 12, 12, 'Monthly')).toMatchObject({
      sanctionedPrincipal: 0,
      emiAmount: 0,
      totalPayable: 0,
    });
    const monthly = calculateLoanQuote(200000, 50000, 12, 24, 'Monthly');
    expect(monthly.sanctionedPrincipal).toBe(150000);
    expect(monthly.totalEmis).toBe(24);
    expect(monthly.totalPayable).toBe(monthly.emiAmount * 24);
    expect(monthly.totalInterest).toBe(monthly.totalPayable - 150000);

    const weekly = calculateLoanQuote(100000, 0, 15, 12, 'Weekly');
    expect(weekly.totalEmis).toBe(52);
    expect(weekly.totalPayable).toBe(weekly.emiAmount * 52);
  });

  it('reconciles principal, interest, and EMI totals exactly across odd cases and 0% rate', () => {
    const cases = [
      [100001, 13.5, 7, 'Monthly'],
      [230000, 13.5, 36, 'Monthly'],
      [85000, 0, 11, 'Monthly'],
      [10000, 0, 3, 'Monthly'],
      [175000, 18.25, 12, 'Weekly'],
    ] as const;

    for (const [principal, rate, months, freq] of cases) {
      const q = calculateLoanQuote(principal, 0, rate, months, freq);
      const sched = buildEmiSchedule(
        makeLoan({
          principalAmount: q.sanctionedPrincipal,
          interestRatePa: rate,
          tenureMonths: months,
          frequency: freq,
          emiAmount: q.emiAmount,
          totalPayable: q.totalPayable,
          totalInterest: q.totalInterest,
          remainingBalance: q.totalPayable,
          totalCollected: 0,
          emisPaid: 0,
          totalEmis: q.totalEmis,
          lateFeeDue: 0,
          status: 'Active',
        }),
        IST_JUST_AFTER_MIDNIGHT,
      );
      expect(sched).toHaveLength(q.totalEmis);
      expect(sched.reduce((s, r) => s + r.principalPart, 0)).toBe(q.sanctionedPrincipal);
      expect(sched.reduce((s, r) => s + r.interestPart, 0)).toBe(q.totalInterest);
      expect(sched.reduce((s, r) => s + r.emiAmount, 0)).toBe(q.totalPayable);
      expect(sched[sched.length - 1].closingBalance).toBe(0);
    }
  });

  it('tracks partial payments, overdue days, and foreclosure rebates', () => {
    const loan = makeLoan();
    const prog = getLoanEmiProgress(loan);
    expect(prog.effectiveEmisPaid).toBe(2);
    expect(prog.partialPaidTowardNextEmi).toBe(4000);
    expect(prog.nextEmiBalanceDue).toBe(6000);
    expect(getOverdueDays(loan, IST_JUST_AFTER_MIDNIGHT)).toBeGreaterThan(200);

    const fc = computeForeclosureAmount(loan);
    expect(fc.earlyClosureRebate).toBeGreaterThan(0);
    expect(fc.netForeclosurePayable).toBe(96000 - fc.earlyClosureRebate + 500);
  });

  it('generates backdated collection records idempotently', () => {
    const loan = makeLoan({ emisPaid: 3, remainingBalance: 90000, totalCollected: 30000 });
    const generated = buildMissingBackdatedCollectionsForLoan(loan, [], '2026-12-30');
    expect(generated).toHaveLength(3);
    expect(buildMissingBackdatedCollectionsForLoan(loan, generated, '2026-12-30')).toHaveLength(0);
    expect(mergeBackdatedLoanCollections([loan], generated, '2026-12-30')).toHaveLength(3);
  });
});

describe('Hand loans, investors, and contact utilities', () => {
  it('computes hand loan and investor interest using IST calendar days', () => {
    expect(calculateHandLoanQuote(100000, 2, 'Per Month', 6)).toMatchObject({
      annualizedRate: 24,
      monthlyInterest: 2000,
      expectedTotalInterest: 12000,
    });
    const hl = computeHandLoanLive(
      {
        id: 'h1',
        loanNumber: 'HL-1',
        firmName: 'RF',
        borrowerName: 'A',
        mobile: '9999999999',
        city: 'Pune',
        referencePerson: '',
        purpose: '',
        principalAmount: 100000,
        remainingPrincipal: 100000,
        interestRate: 2,
        rateUnit: 'Per Month',
        durationMonths: 6,
        disbursementDate: '2026-12-01',
        dueDate: '2026-12-29',
        lastInterestSettledDate: '2026-12-20',
        totalInterestPaid: 0,
        totalPrincipalPaid: 0,
        status: 'Active',
      },
      IST_JUST_AFTER_MIDNIGHT,
    );
    expect(hl.daysElapsedSinceLastSettlement).toBe(10);
    expect(hl.isOverdue).toBe(true);
    expect(hl.overdueDays).toBe(1);

    const inv = computeInvestorLive(
      {
        id: 'i1',
        accountNumber: 'INV-1',
        firmName: 'RF',
        investorName: 'I',
        mobile: '9999999999',
        city: 'Pune',
        relationType: 'Partner',
        principalAmount: 500000,
        remainingPrincipal: 500000,
        interestRate: 1.5,
        rateUnit: 'Per Month',
        depositDate: '2026-12-01',
        lastInterestPaidDate: '2026-12-20',
        totalInterestPaid: 0,
        totalPrincipalReturned: 0,
        status: 'Active',
      },
      IST_JUST_AFTER_MIDNIGHT,
    );
    expect(inv.daysElapsedSinceLastPayout).toBe(10);
    expect(inv.monthlyInterestAmount).toBe(7500);
  });

  it('normalizes phone numbers, WhatsApp links, RTOs, and customer exposure', () => {
    expect(normalizeIndianPhoneDigits('098765-43210')).toBe('919876543210');
    expect(buildWhatsAppUrl('9876543210', 'Hi')).toBe('https://wa.me/919876543210?text=Hi');
    expect(normalizeRtoKey('mh 12-ab 1234')).toBe('MH12AB1234');

    const l1 = makeLoan();
    const l2 = makeLoan({
      id: 'l-test-2',
      vehicle: { ...l1.vehicle, rtoNumber: 'MH12XY9999' },
    });
    const unique = getUniqueCustomers([l1, l2]);
    expect(unique).toHaveLength(1);
    expect(getCustomerExposureSummary(unique[0].vehicles, IST_JUST_AFTER_MIDNIGHT).activeVehicles).toBe(2);
  });

  it('classifies borrower repeat history across all four risk ratings', () => {
    // New Customer: active, on-time, < 3 EMIs paid, 0 late fees
    const newLoan = makeLoan({
      id: 'l-new',
      status: 'Active',
      nextDueDate: '2027-01-10',
      emisPaid: 1,
      lateFeeDue: 0,
    });
    expect(getBorrowerRepeatHistory([newLoan], [], IST_JUST_AFTER_MIDNIGHT)).toMatchObject({
      rating: 'New Customer',
      totalEmisPaid: 1,
      overdueLoans: 0,
      totalLateFees: 0,
    });

    // Good Payer via >= 3 EMIs paid on time
    const goodActive = makeLoan({
      id: 'l-good-a',
      status: 'Active',
      nextDueDate: '2027-01-10',
      emisPaid: 3,
      lateFeeDue: 0,
    });
    expect(getBorrowerRepeatHistory([goodActive], [], IST_JUST_AFTER_MIDNIGHT)).toMatchObject({
      rating: 'Good Payer',
      totalEmisPaid: 3,
      overdueLoans: 0,
    });

    // Good Payer via closed loan with 0 late fees
    const goodClosed = makeLoan({
      id: 'l-good-c',
      status: 'Closed',
      emisPaid: 1,
      lateFeeDue: 0,
    });
    expect(getBorrowerRepeatHistory([goodClosed], [], IST_JUST_AFTER_MIDNIGHT)).toMatchObject({
      rating: 'Good Payer',
      closedLoans: 1,
    });

    // Occasional Delay: <= 30d overdue or minor late fee (< ₹2,000)
    const minorDelay = makeLoan({
      id: 'l-delay',
      status: 'Overdue',
      nextDueDate: '2026-12-20', // 10 days overdue vs 2026-12-30 IST
      lateFeeDue: 500,
    });
    expect(getBorrowerRepeatHistory([minorDelay], [], IST_JUST_AFTER_MIDNIGHT)).toMatchObject({
      rating: 'Occasional Delay',
      overdueLoans: 1,
      maxOverdueDays: 10,
      totalLateFees: 500,
    });

    // Occasional Delay via historical paid late fee on a closed loan
    const paidFeeCollection: CollectionRecord = {
      id: 'c-late-1',
      receiptNumber: 'RF-1',
      loanId: 'l-good-c',
      loanNumber: 'RF-2026-0001',
      firmName: 'Rameshwari Financiers',
      borrowerName: 'Ramesh Pawar',
      rtoNumber: 'MH 12 AB 1234',
      date: '2026-05-10T10:00:00.000Z',
      dueDate: '2026-05-01',
      kind: 'Regular EMI',
      mode: 'Cash',
      totalAmount: 10300,
      principalComponent: 8000,
      interestComponent: 2000,
      lateFeePaid: 300,
      balanceAfter: 0,
      referenceId: 'REF',
      collectedBy: 'Agent',
      note: '',
    };
    expect(
      getBorrowerRepeatHistory([goodClosed], [paidFeeCollection], IST_JUST_AFTER_MIDNIGHT),
    ).toMatchObject({
      rating: 'Occasional Delay',
      totalLateFees: 300,
    });

    // High Risk: > 30d overdue
    const severeOverdue = makeLoan({
      id: 'l-risk-1',
      status: 'Overdue',
      nextDueDate: '2026-11-20', // 40 days overdue
      lateFeeDue: 0,
    });
    expect(getBorrowerRepeatHistory([severeOverdue], [], IST_JUST_AFTER_MIDNIGHT)).toMatchObject({
      rating: 'High Risk',
      maxOverdueDays: 40,
    });

    // High Risk: >= 2 overdue loans even if each is < 30d overdue
    const twoOverdue = [
      makeLoan({ id: 'l-o1', status: 'Overdue', nextDueDate: '2026-12-25', lateFeeDue: 0 }),
      makeLoan({ id: 'l-o2', status: 'Overdue', nextDueDate: '2026-12-24', lateFeeDue: 0 }),
    ];
    expect(getBorrowerRepeatHistory(twoOverdue, [], IST_JUST_AFTER_MIDNIGHT)).toMatchObject({
      rating: 'High Risk',
      overdueLoans: 2,
    });

    // High Risk: combined unpaid + paid late fees >= ₹2,000
    const feeLoan = makeLoan({
      id: 'l-risk-fee',
      status: 'Active',
      nextDueDate: '2027-01-10',
      lateFeeDue: 1500,
    });
    const feeCol: CollectionRecord = { ...paidFeeCollection, loanId: 'l-risk-fee', lateFeePaid: 500 };
    expect(getBorrowerRepeatHistory([feeLoan], [feeCol], IST_JUST_AFTER_MIDNIGHT)).toMatchObject({
      rating: 'High Risk',
      totalLateFees: 2000,
    });
  });
});

describe('Excel import parsers', () => {
  it('parses DD/MM/YY dates, clamps negative rates, and rejects invalid dates', async () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet([
        {
          'Borrower Name': 'Ajay Rao',
          Mobile: '9876543210',
          'On-Road Price': 250000,
          'Down Payment': 50000,
          'Interest Rate': -5,
          'Disbursement Date': '15/06/26',
          'Next Due Date': '32/13/2026',
          'EMIs Paid': 3,
        },
        {
          'Borrower Name': '',
          Mobile: '123',
          'Principal Amount': 2000,
        },
      ]),
      '3W',
    );
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const file = new File([buf], 'test.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const parsed = await parse3WLoansFile(file, 'Rameshwari Financiers');
    expect(parsed).toHaveLength(2);
    expect(parsed[0].principalAmount).toBe(200000);
    expect(parsed[0].interestRatePa).toBe(0);
    expect(parsed[0].disbursementDate).toBe('2026-06-15');
    expect(parsed[0].nextDueDate).toBe('');
    expect(parsed[0].error).toBeUndefined();
    expect(parsed[1].error).toBeTruthy();
  });

  it('parses hand loan sheets accurately', async () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet([
        {
          'Borrower Name': 'Kiran',
          Mobile: '9988776655',
          'Principal Amount': 30000,
          'Rate Unit': 'Per Annum',
          'Interest Rate': 18,
          'Disbursement Date': '05/03/26',
        },
      ]),
      'HL',
    );
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const file = new File([buf], 'hl.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const parsed = await parseHandLoansFile(file, 'Rameshwari Financiers');
    expect(parsed).toHaveLength(1);
    expect(parsed[0].rateUnit).toBe('Per Annum');
    expect(parsed[0].disbursementDate).toBe('2026-03-05');
  });
});
