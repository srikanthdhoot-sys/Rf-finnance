import type {
  CollectionRecord,
  EmiScheduleInstallment,
  HandLoan,
  HandLoanLiveBreakdown,
  HandLoanRateUnit,
  InvestorDeposit,
  InvestorLiveBreakdown,
  InvestorPayout,
  LoanQuoteCalculation,
  RepaymentFrequency,
  ThreeWheelerLoan,
} from '../types/finance.ts';

export function roundINR(value: number): number {
  return Math.round(Number.isFinite(value) ? value : 0);
}

export function formatINR(value: number, showPaise = false): string {
  const safe = Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: showPaise ? 2 : 0,
    maximumFractionDigits: showPaise ? 2 : 0,
  }).format(safe);
}

export function formatIndianDate(iso: string): string {
  if (!iso) return '—';
  const normalized = iso.length === 10 ? `${iso}T12:00:00Z` : iso;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

/**
 * Simple Interest Loan Calculation:
 * Simple Interest = (Principal * Rate% p.a. * (TenureMonths / 12)) / 100
 * Total Payable   = Principal + Simple Interest
 * EMI             = ceil(Total Payable / Total Installments)
 */
export function calculateLoanQuote(
  onRoadPrice: number,
  downPayment: number,
  interestRatePa: number,
  tenureMonths: number,
  frequency: RepaymentFrequency,
): LoanQuoteCalculation {
  const sanctionedPrincipal = Math.max(0, roundINR(onRoadPrice - downPayment));
  const safeTenure = Math.max(1, Math.floor(tenureMonths));
  const totalEmis =
    frequency === 'Weekly' ? Math.max(4, Math.round((safeTenure * 52) / 12)) : safeTenure;
  const ltvPercent =
    onRoadPrice > 0 ? Math.min(100, Math.round((sanctionedPrincipal / onRoadPrice) * 100)) : 0;

  if (sanctionedPrincipal <= 0) {
    return {
      sanctionedPrincipal: 0,
      totalEmis,
      emiAmount: 0,
      totalInterest: 0,
      totalPayable: 0,
      ltvPercent: 0,
    };
  }

  const years = safeTenure / 12;
  const totalInterest = roundINR((sanctionedPrincipal * interestRatePa * years) / 100);
  const rawTotalPayable = sanctionedPrincipal + totalInterest;
  const emiAmount = Math.ceil(rawTotalPayable / totalEmis);
  const totalPayable = emiAmount * totalEmis;

  return {
    sanctionedPrincipal,
    totalEmis,
    emiAmount,
    totalInterest: Math.max(0, totalPayable - sanctionedPrincipal),
    totalPayable,
    ltvPercent,
  };
}

/**
 * Simple Interest quote for a Hand Loan (supports % Per Month or % Per Annum)
 */
export function calculateHandLoanQuote(
  principal: number,
  interestRate: number,
  rateUnit: HandLoanRateUnit,
  durationMonths: number,
): {
  monthlyInterest: number;
  expectedTotalInterest: number;
  expectedTotalPayable: number;
  annualizedRate: number;
} {
  const cleanPrincipal = Math.max(0, roundINR(principal));
  const cleanRate = Math.max(0, Number.isFinite(interestRate) ? interestRate : 0);
  const cleanMonths = Math.max(1, Math.floor(durationMonths));
  const annualizedRate = rateUnit === 'Per Month' ? cleanRate * 12 : cleanRate;
  const monthlyRateDecimal = annualizedRate / 12 / 100;
  const monthlyInterest = roundINR(cleanPrincipal * monthlyRateDecimal);
  const expectedTotalInterest = roundINR(cleanPrincipal * monthlyRateDecimal * cleanMonths);
  return {
    monthlyInterest,
    expectedTotalInterest,
    expectedTotalPayable: cleanPrincipal + expectedTotalInterest,
    annualizedRate,
  };
}

/**
 * Real-time accrued Simple Interest on an active Hand Loan
 */
export function computeHandLoanLive(
  handLoan: HandLoan,
  nowMs: number = Date.now(),
): HandLoanLiveBreakdown {
  const annualizedRatePercent =
    handLoan.rateUnit === 'Per Month' ? handLoan.interestRate * 12 : handLoan.interestRate;

  if (handLoan.status === 'Closed' || handLoan.remainingPrincipal <= 0) {
    return {
      monthlyInterestAmount: 0,
      dailyInterestAmount: 0,
      daysElapsedSinceLastSettlement: 0,
      accruedInterestDue: 0,
      totalPayableToday: 0,
      annualizedRatePercent,
      isOverdue: false,
      overdueDays: 0,
    };
  }

  const monthlyInterestAmount = roundINR(
    (handLoan.remainingPrincipal * (annualizedRatePercent / 12)) / 100,
  );
  const dailyInterestAmount =
    (handLoan.remainingPrincipal * (annualizedRatePercent / 100)) / 365;

  const daysElapsedSinceLastSettlement = handLoan.lastInterestSettledDate
    ? Math.max(0, -getDaysDeltaFromToday(handLoan.lastInterestSettledDate, nowMs))
    : 0;

  const accruedInterestDue = roundINR(dailyInterestAmount * daysElapsedSinceLastSettlement);
  const totalPayableToday = handLoan.remainingPrincipal + accruedInterestDue;

  const dueDelta = getDaysDeltaFromToday(handLoan.dueDate, nowMs);
  const isOverdue = dueDelta < 0;
  const overdueDays = isOverdue ? Math.abs(dueDelta) : 0;

  return {
    monthlyInterestAmount,
    dailyInterestAmount,
    daysElapsedSinceLastSettlement,
    accruedInterestDue,
    totalPayableToday,
    annualizedRatePercent,
    isOverdue,
    overdueDays,
  };
}

/** Returns YYYY-MM-DD in India Standard Time (Asia/Kolkata). */
export function getIndiaTodayIso(nowMs: number = Date.now()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(nowMs));
  const y = parts.find((p) => p.type === 'year')?.value ?? '';
  const m = parts.find((p) => p.type === 'month')?.value ?? '';
  const d = parts.find((p) => p.type === 'day')?.value ?? '';
  return y && m && d ? `${y}-${m}-${d}` : new Date(nowMs).toISOString().slice(0, 10);
}

function isoToUtcMidnightMs(isoDate: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec((isoDate || '').trim());
  if (!m) return Number.NaN;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function getDaysDeltaFromToday(isoDate: string, nowMs: number = Date.now()): number {
  const targetMs = isoToUtcMidnightMs(isoDate);
  const todayMs = isoToUtcMidnightMs(getIndiaTodayIso(nowMs));
  if (!Number.isFinite(targetMs) || !Number.isFinite(todayMs)) return 0;
  return Math.round((targetMs - todayMs) / (1000 * 60 * 60 * 24));
}

export function getOverdueDays(loan: ThreeWheelerLoan, nowMs: number = Date.now()): number {
  if (loan.status === 'Closed' || loan.remainingBalance <= 0) return 0;
  const effectiveDue = getLoanEmiProgress(loan).effectiveNextDueDate;
  const delta = getDaysDeltaFromToday(effectiveDue, nowMs);
  return delta < 0 ? Math.abs(delta) : 0;
}

export function advanceDueDate(
  isoDate: string,
  frequency: RepaymentFrequency,
  steps = 1,
): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) {
    return new Date().toISOString().slice(0, 10);
  }
  if (frequency === 'Weekly') {
    d.setUTCDate(d.getUTCDate() + 7 * steps);
  } else {
    const origDay = d.getUTCDate();
    const totalMonths = d.getUTCFullYear() * 12 + d.getUTCMonth() + steps;
    const targetYear = Math.floor(totalMonths / 12);
    const targetMonth = ((totalMonths % 12) + 12) % 12;
    const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
    d.setUTCFullYear(targetYear, targetMonth, Math.min(origDay, lastDayOfTargetMonth));
  }
  return d.toISOString().slice(0, 10);
}

export interface LoanEmiProgress {
  scheduledPaid: number;
  effectiveEmisPaid: number;
  partialPaidTowardNextEmi: number;
  nextEmiAmount: number;
  nextEmiBalanceDue: number;
  effectiveNextDueDate: string;
}

export function getLoanEmiProgress(loan: ThreeWheelerLoan): LoanEmiProgress {
  if (loan.status === 'Closed' || loan.remainingBalance <= 0) {
    return {
      scheduledPaid: Math.max(0, roundINR(loan.totalPayable)),
      effectiveEmisPaid: loan.totalEmis,
      partialPaidTowardNextEmi: 0,
      nextEmiAmount: 0,
      nextEmiBalanceDue: 0,
      effectiveNextDueDate: loan.nextDueDate,
    };
  }

  const scheduledPaidFromBalance = Math.max(
    0,
    roundINR(loan.totalPayable - loan.remainingBalance),
  );
  const baselineFromEmisPaid =
    loan.emiAmount > 0
      ? Math.min(loan.totalPayable, Math.max(0, loan.emisPaid) * loan.emiAmount)
      : 0;
  const scheduledPaid = Math.max(baselineFromEmisPaid, scheduledPaidFromBalance);

  const fullEmisFromBalance =
    loan.emiAmount > 0
      ? Math.min(loan.totalEmis, Math.floor(scheduledPaid / loan.emiAmount))
      : loan.emisPaid;
  const effectiveEmisPaid = Math.min(
    loan.totalEmis,
    Math.max(loan.emisPaid, fullEmisFromBalance),
  );

  const dueAdvance = Math.max(0, effectiveEmisPaid - loan.emisPaid);
  const effectiveNextDueDate =
    dueAdvance > 0
      ? advanceDueDate(loan.nextDueDate, loan.frequency, dueAdvance)
      : loan.nextDueDate;

  if (effectiveEmisPaid >= loan.totalEmis) {
    return {
      scheduledPaid,
      effectiveEmisPaid: loan.totalEmis,
      partialPaidTowardNextEmi: 0,
      nextEmiAmount: 0,
      nextEmiBalanceDue: 0,
      effectiveNextDueDate,
    };
  }

  const nextEmiAmount = Math.min(
    loan.emiAmount,
    Math.max(0, roundINR(loan.totalPayable - effectiveEmisPaid * loan.emiAmount)),
  );
  const creditTowardNext = Math.max(0, roundINR(scheduledPaid - effectiveEmisPaid * loan.emiAmount));
  const partialPaidTowardNextEmi = Math.min(nextEmiAmount, creditTowardNext);
  const nextEmiBalanceDue = Math.max(0, nextEmiAmount - partialPaidTowardNextEmi);

  return {
    scheduledPaid,
    effectiveEmisPaid,
    partialPaidTowardNextEmi,
    nextEmiAmount,
    nextEmiBalanceDue,
    effectiveNextDueDate,
  };
}

export function computeForeclosureAmount(loan: ThreeWheelerLoan): {
  remainingScheduledBalance: number;
  earlyClosureRebate: number;
  lateFeeDue: number;
  netForeclosurePayable: number;
} {
  const remainingScheduledBalance = Math.max(0, roundINR(loan.remainingBalance));
  if (remainingScheduledBalance === 0) {
    return {
      remainingScheduledBalance: 0,
      earlyClosureRebate: 0,
      lateFeeDue: 0,
      netForeclosurePayable: 0,
    };
  }
  const effectiveEmisPaid = getLoanEmiProgress(loan).effectiveEmisPaid;
  const remainingEmis = Math.max(0, loan.totalEmis - effectiveEmisPaid);
  const interestPerEmi = loan.totalEmis > 0 ? loan.totalInterest / loan.totalEmis : 0;
  const unearnedInterest = Math.max(0, roundINR(interestPerEmi * remainingEmis));
  const earlyClosureRebate =
    remainingEmis > 2 ? roundINR(unearnedInterest * 0.55) : 0;
  const lateFeeDue = Math.max(0, roundINR(loan.lateFeeDue));
  const netForeclosurePayable = Math.max(
    0,
    remainingScheduledBalance - earlyClosureRebate + lateFeeDue,
  );

  return {
    remainingScheduledBalance,
    earlyClosureRebate,
    lateFeeDue,
    netForeclosurePayable,
  };
}

/**
 * Computes the restored loan remainingBalance when voiding a collection receipt.
 * For Foreclosure receipts, compares against totalPayable minus remaining applied
 * receipts so any early-closure rebate is fully restored instead of permanently lost.
 */
export function computeVoidedRemainingBalance(
  loan: Pick<ThreeWheelerLoan, 'totalPayable' | 'remainingBalance'>,
  voided: Pick<CollectionRecord, 'kind' | 'totalAmount' | 'lateFeePaid'>,
  remainingCollections: Pick<CollectionRecord, 'totalAmount' | 'lateFeePaid'>[],
): number {
  const appliedVoided = Math.max(0, voided.totalAmount - (voided.lateFeePaid || 0));
  const additive = roundINR(loan.remainingBalance + appliedVoided);
  if (voided.kind !== 'Foreclosure') {
    return Math.min(loan.totalPayable, additive);
  }
  const appliedRemaining = remainingCollections.reduce(
    (sum, c) => sum + Math.max(0, c.totalAmount - (c.lateFeePaid || 0)),
    0,
  );
  const fromLedger = Math.max(0, roundINR(loan.totalPayable - appliedRemaining));
  return Math.min(loan.totalPayable, Math.max(additive, fromLedger));
}

export function buildEmiSchedule(
  loan: ThreeWheelerLoan,
  nowMs: number = Date.now(),
): EmiScheduleInstallment[] {
  const rows: EmiScheduleInstallment[] = [];
  const principalPerEmi =
    loan.totalEmis > 0 ? roundINR(loan.principalAmount / loan.totalEmis) : 0;
  const progress = getLoanEmiProgress(loan);
  const isClosed = loan.status === 'Closed' || loan.remainingBalance <= 0;
  let runningBalance = loan.totalPayable;
  let remainingPrincipal = Math.max(0, roundINR(loan.principalAmount));

  for (let i = 1; i <= loan.totalEmis; i++) {
    const isoDue = advanceDueDate(loan.disbursementDate, loan.frequency, i);
    const emi =
      i === loan.totalEmis
        ? Math.max(0, runningBalance)
        : Math.min(loan.emiAmount, runningBalance);
    const nextRunningBalance = Math.max(0, runningBalance - emi);
    const minPrincipalNeeded = Math.max(0, remainingPrincipal - nextRunningBalance);
    const pPart =
      i === loan.totalEmis
        ? Math.min(emi, remainingPrincipal)
        : Math.min(emi, remainingPrincipal, Math.max(principalPerEmi, minPrincipalNeeded));
    const iPart = Math.max(0, emi - pPart);
    remainingPrincipal = Math.max(0, remainingPrincipal - pPart);
    runningBalance = nextRunningBalance;

    let paidAmount = 0;
    let balanceDue = emi;
    let status: EmiScheduleInstallment['status'] = 'Upcoming';

    if (isClosed || i <= progress.effectiveEmisPaid) {
      paidAmount = emi;
      balanceDue = 0;
      status = 'Paid';
    } else if (i === progress.effectiveEmisPaid + 1) {
      paidAmount = Math.min(emi, progress.partialPaidTowardNextEmi);
      balanceDue = Math.max(0, emi - paidAmount);
      if (paidAmount > 0 && balanceDue > 0) {
        status = 'Partially Paid';
      } else {
        status = getDaysDeltaFromToday(isoDue, nowMs) < 0 ? 'Overdue' : 'Due Next';
      }
    } else if (getDaysDeltaFromToday(isoDue, nowMs) < 0) {
      status = 'Overdue';
    }

    rows.push({
      installmentNo: i,
      dueDate: isoDue,
      emiAmount: emi,
      principalPart: pPart,
      interestPart: iPart,
      closingBalance: runningBalance,
      paidAmount,
      balanceDue,
      status,
    });
  }

  return rows;
}

export function buildWhatsAppReminderText(
  loan: ThreeWheelerLoan,
  businessName: string,
  upiHandle: string,
): string {
  const overdueDays = getOverdueDays(loan);
  const progress = getLoanEmiProgress(loan);
  const currentEmiDue =
    progress.partialPaidTowardNextEmi > 0 ? progress.nextEmiBalanceDue : loan.emiAmount;
  const dueTotal = currentEmiDue + loan.lateFeeDue;
  const statusLine =
    overdueDays > 0
      ? `Your EMI for ${loan.vehicle.rtoNumber} is overdue by ${overdueDays} days.`
      : `Reminder: Your upcoming EMI for ${loan.vehicle.rtoNumber} is due on ${formatIndianDate(progress.effectiveNextDueDate)}.`;

  const emiDueLine =
    progress.partialPaidTowardNextEmi > 0
      ? `EMI Balance Due: ${formatINR(currentEmiDue)} (after ${formatINR(progress.partialPaidTowardNextEmi)} part paid of ${formatINR(progress.nextEmiAmount)})${loan.lateFeeDue > 0 ? ` + Late Fee ${formatINR(loan.lateFeeDue)} = ${formatINR(dueTotal)}` : ''}`
      : `EMI Due: ${formatINR(loan.emiAmount)}${loan.lateFeeDue > 0 ? ` + Late Fee ${formatINR(loan.lateFeeDue)} = ${formatINR(dueTotal)}` : ''}`;

  return [
    `Namaste ${loan.borrower.fullName} ji,`,
    statusLine,
    `Firm: ${loan.firmName} (${businessName})`,
    `Vehicle: ${loan.vehicle.make} ${loan.vehicle.model} (${loan.vehicle.rtoNumber})`,
    `Loan A/C: ${loan.loanNumber}`,
    emiDueLine,
    `Remaining Balance: ${formatINR(loan.remainingBalance)}`,
    `Pay via UPI: ${upiHandle}`,
    `— ${businessName}`,
  ].join('\n');
}

export function buildHandLoanWhatsAppReminder(
  handLoan: HandLoan,
  live: HandLoanLiveBreakdown,
  businessName: string,
  upiHandle: string,
): string {
  return [
    `Namaste ${handLoan.borrowerName} ji,`,
    `Hand Loan Balance Update — ${handLoan.firmName} (${businessName})`,
    `Hand Loan No: ${handLoan.loanNumber}`,
    `Principal Balance: ${formatINR(handLoan.remainingPrincipal)}`,
    `Simple Interest Rate: ${handLoan.interestRate}% ${handLoan.rateUnit}`,
    `Accrued Interest Due (${live.daysElapsedSinceLastSettlement} days): ${formatINR(live.accruedInterestDue)}`,
    `Total Payable Today: ${formatINR(live.totalPayableToday)}`,
    `Due Date: ${formatIndianDate(handLoan.dueDate)}`,
    `Pay via UPI: ${upiHandle}`,
    `— ${businessName}`,
  ].join('\n');
}

export function buildWhatsAppReceiptText(
  record: CollectionRecord,
  businessName: string,
  nextDueDate?: string,
  currentDueDate?: string,
): string {
  const resolvedCurrentDue = currentDueDate || record.dueDate || record.date.slice(0, 10);
  const nextDueDateLine =
    record.balanceAfter <= 0
      ? `Next EMI Due Date: Loan Closed (NOC Issued)`
      : `Next EMI Due Date: ${nextDueDate ? formatIndianDate(nextDueDate) : '—'}`;

  return [
    `${businessName} — EMI Payment Receipt`,
    `Firm: ${record.firmName}`,
    `Receipt No: ${record.receiptNumber}`,
    `Customer: ${record.borrowerName}`,
    `Vehicle RTO: ${record.rtoNumber} | Loan: ${record.loanNumber}`,
    `Amount Paid: ${formatINR(record.totalAmount)} (${record.mode})`,
    `Ref / UTR: ${record.referenceId}`,
    `Current Due Date: ${formatIndianDate(resolvedCurrentDue)}`,
    nextDueDateLine,
    `Payment Date: ${formatIndianDate(record.date)}`,
    `Thank you for your timely payment!`,
  ].join('\n');
}

export function buildHandLoanReceiptText(
  payment: {
    receiptNumber: string;
    firmName: string;
    borrowerName: string;
    loanNumber: string;
    kind: string;
    mode: string;
    totalAmount: number;
    principalPaid: number;
    interestPaid: number;
    remainingPrincipalAfter: number;
    referenceId: string;
    date: string;
  },
  businessName: string,
  dueDate?: string,
): string {
  const dueLine =
    payment.remainingPrincipalAfter <= 0
      ? `Due Date: Loan Closed`
      : `Due Date: ${dueDate ? formatIndianDate(dueDate) : '—'}`;

  return [
    `${businessName} — Hand Loan Payment Receipt`,
    `Firm: ${payment.firmName}`,
    `Receipt No: ${payment.receiptNumber}`,
    `Customer: ${payment.borrowerName} | Loan: ${payment.loanNumber}`,
    `Payment Type: ${payment.kind} (${payment.mode})`,
    `Total Paid: ${formatINR(payment.totalAmount)} (Principal ${formatINR(payment.principalPaid)} + Interest ${formatINR(payment.interestPaid)})`,
    `Ref / UTR: ${payment.referenceId}`,
    dueLine,
    `Date: ${formatIndianDate(payment.date)}`,
    `Thank you!`,
  ].join('\n');
}

export function normalizeIndianPhoneDigits(mobile: string): string {
  const digits = (mobile || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  return digits;
}

export function formatTelHref(mobile: string): string {
  const digits = normalizeIndianPhoneDigits(mobile);
  return digits ? `tel:+${digits}` : '#';
}

export function buildWhatsAppUrl(mobile: string, message: string): string {
  const digits = normalizeIndianPhoneDigits(mobile);
  const encoded = encodeURIComponent(message);
  return digits ? `https://wa.me/${digits}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export function computeInvestorLive(
  investor: InvestorDeposit,
  nowMs: number = Date.now(),
): InvestorLiveBreakdown {
  const annualizedRatePercent =
    investor.rateUnit === 'Per Month' ? investor.interestRate * 12 : investor.interestRate;

  if (investor.status === 'Returned' || investor.remainingPrincipal <= 0) {
    return {
      monthlyInterestAmount: 0,
      dailyInterestAmount: 0,
      daysElapsedSinceLastPayout: 0,
      accruedInterestPayable: 0,
      totalPayableToday: 0,
      annualizedRatePercent,
    };
  }

  const monthlyRate =
    investor.rateUnit === 'Per Month'
      ? investor.interestRate / 100
      : investor.interestRate / 100 / 12;
  const monthlyInterestAmount = roundINR(investor.remainingPrincipal * monthlyRate);
  const dailyInterestAmount = (investor.remainingPrincipal * (annualizedRatePercent / 100)) / 365;

  const baseDate = investor.lastInterestPaidDate || investor.depositDate;
  const daysElapsedSinceLastPayout = baseDate
    ? Math.max(0, -getDaysDeltaFromToday(baseDate, nowMs))
    : 0;

  const accruedInterestPayable = roundINR(dailyInterestAmount * daysElapsedSinceLastPayout);
  const totalPayableToday = investor.remainingPrincipal + accruedInterestPayable;

  return {
    monthlyInterestAmount,
    dailyInterestAmount: Math.round(dailyInterestAmount * 100) / 100,
    daysElapsedSinceLastPayout,
    accruedInterestPayable,
    totalPayableToday,
    annualizedRatePercent,
  };
}

export function buildInvestorPayoutWhatsAppText(
  payout: InvestorPayout,
  businessName: string,
): string {
  return [
    `${businessName} — Investor Interest / Capital Payout Slip`,
    `Firm: ${payout.firmName}`,
    `Voucher No: ${payout.voucherNumber}`,
    `Investor / Partner: ${payout.investorName} (${payout.accountNumber})`,
    `Payout Type: ${payout.kind} (${payout.mode})`,
    `Total Paid: ${formatINR(payout.totalAmount)} (Interest ${formatINR(payout.interestPaid)} + Principal ${formatINR(payout.principalReturned)})`,
    `Remaining Capital Balance: ${formatINR(payout.remainingPrincipalAfter)}`,
    `Ref / UTR: ${payout.referenceId}`,
    `Date: ${formatIndianDate(payout.date)}`,
    `— ${businessName}`,
  ].join('\n');
}

export function normalizeRtoKey(rto: string): string {
  return (rto || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
}

export function getCustomerIdentityKey(borrower: {
  fullName: string;
  mobile: string;
}): string {
  const digits = (borrower.mobile || '').replace(/\D/g, '');
  if (digits.length >= 10) {
    return `ph:${digits.slice(-10)}`;
  }
  return `nm:${(borrower.fullName || '').trim().toLowerCase().replace(/\s+/g, ' ')}`;
}

export function getCustomerVehicles(
  loans: ThreeWheelerLoan[],
  targetLoan: ThreeWheelerLoan,
): ThreeWheelerLoan[] {
  const targetKey = getCustomerIdentityKey(targetLoan.borrower);
  return loans.filter((l) => getCustomerIdentityKey(l.borrower) === targetKey);
}

export interface CustomerExposureSummary {
  totalVehicles: number;
  activeVehicles: number;
  overdueVehicles: number;
  combinedBalance: number;
  combinedMonthlyEmi: number;
}

export function getCustomerExposureSummary(
  customerLoans: ThreeWheelerLoan[],
  nowMs: number = Date.now(),
): CustomerExposureSummary {
  let activeVehicles = 0;
  let overdueVehicles = 0;
  let combinedBalance = 0;
  let combinedMonthlyEmi = 0;

  for (const l of customerLoans) {
    if (l.status !== 'Closed') {
      activeVehicles += 1;
      combinedBalance += l.remainingBalance;
      combinedMonthlyEmi += l.frequency === 'Weekly' ? roundINR(l.emiAmount * 4.33) : l.emiAmount;
      if (l.status === 'Overdue' || getOverdueDays(l, nowMs) > 0) {
        overdueVehicles += 1;
      }
    }
  }

  return {
    totalVehicles: customerLoans.length,
    activeVehicles,
    overdueVehicles,
    combinedBalance,
    combinedMonthlyEmi,
  };
}

export type BorrowerHistoryRating = 'Good Payer' | 'Occasional Delay' | 'High Risk' | 'New Customer';

export interface BorrowerHistorySummary {
  rating: BorrowerHistoryRating;
  totalLoans: number;
  closedLoans: number;
  totalEmisPaid: number;
  overdueLoans: number;
  maxOverdueDays: number;
  totalLateFees: number;
  reason: string;
}

/**
 * Classifies a returning borrower's repayment track record across all of their loans.
 */
export function getBorrowerRepeatHistory(
  customerLoans: ThreeWheelerLoan[],
  allCollections: CollectionRecord[] = [],
  nowMs: number = Date.now(),
): BorrowerHistorySummary {
  const loanIds = new Set(customerLoans.map((l) => l.id));
  const closedLoans = customerLoans.filter((l) => l.status === 'Closed').length;
  const totalEmisPaid = customerLoans.reduce((s, l) => s + Math.max(0, l.emisPaid || 0), 0);

  let overdueLoans = 0;
  let maxOverdueDays = 0;
  let unpaidLateFees = 0;
  for (const l of customerLoans) {
    if (l.status !== 'Closed') {
      const days = getOverdueDays(l, nowMs);
      if (l.status === 'Overdue' || days > 0) {
        overdueLoans += 1;
        if (days > maxOverdueDays) maxOverdueDays = days;
      }
      unpaidLateFees += Math.max(0, l.lateFeeDue || 0);
    }
  }

  const paidLateFees = allCollections
    .filter((c) => loanIds.has(c.loanId))
    .reduce((s, c) => s + Math.max(0, c.lateFeePaid || 0), 0);
  const totalLateFees = roundINR(unpaidLateFees + paidLateFees);

  if (overdueLoans >= 2 || maxOverdueDays > 30 || totalLateFees >= 2000) {
    const parts: string[] = [];
    if (overdueLoans >= 2) parts.push(`${overdueLoans} overdue loans`);
    else if (maxOverdueDays > 30) parts.push(`${maxOverdueDays}d overdue`);
    if (totalLateFees >= 2000) parts.push(`${formatINR(totalLateFees)} late fees`);
    return {
      rating: 'High Risk',
      totalLoans: customerLoans.length,
      closedLoans,
      totalEmisPaid,
      overdueLoans,
      maxOverdueDays,
      totalLateFees,
      reason: parts.join(' · ') || 'High delinquency history',
    };
  }

  if (overdueLoans > 0 || totalLateFees > 0) {
    const parts: string[] = [];
    if (maxOverdueDays > 0) parts.push(`${maxOverdueDays}d overdue`);
    else if (overdueLoans > 0) parts.push(`${overdueLoans} overdue`);
    if (totalLateFees > 0) parts.push(`${formatINR(totalLateFees)} late fee`);
    return {
      rating: 'Occasional Delay',
      totalLoans: customerLoans.length,
      closedLoans,
      totalEmisPaid,
      overdueLoans,
      maxOverdueDays,
      totalLateFees,
      reason: parts.join(' · '),
    };
  }

  if (closedLoans >= 1 || totalEmisPaid >= 3) {
    const parts: string[] = [];
    if (closedLoans >= 1) parts.push(`${closedLoans} closed`);
    parts.push(`${totalEmisPaid} EMIs paid`);
    return {
      rating: 'Good Payer',
      totalLoans: customerLoans.length,
      closedLoans,
      totalEmisPaid,
      overdueLoans: 0,
      maxOverdueDays: 0,
      totalLateFees: 0,
      reason: `${parts.join(' · ')} · 0 late`,
    };
  }

  return {
    rating: 'New Customer',
    totalLoans: customerLoans.length,
    closedLoans,
    totalEmisPaid,
    overdueLoans: 0,
    maxOverdueDays: 0,
    totalLateFees: 0,
    reason: `${totalEmisPaid} EMI${totalEmisPaid === 1 ? '' : 's'} paid so far`,
  };
}

export interface UniqueCustomerProfile {
  customerKey: string;
  latestLoan: ThreeWheelerLoan;
  vehicles: ThreeWheelerLoan[];
  activeVehicles: number;
  combinedBalance: number;
}

export function getUniqueCustomers(loans: ThreeWheelerLoan[]): UniqueCustomerProfile[] {
  const map = new Map<string, ThreeWheelerLoan[]>();
  for (const l of loans) {
    const key = getCustomerIdentityKey(l.borrower);
    const list = map.get(key) ?? [];
    list.push(l);
    map.set(key, list);
  }
  return Array.from(map.entries())
    .map(([customerKey, vehicles]) => {
      const sorted = [...vehicles].sort((a, b) =>
        b.disbursementDate.localeCompare(a.disbursementDate),
      );
      const activeList = vehicles.filter((v) => v.status !== 'Closed');
      return {
        customerKey,
        latestLoan: sorted[0],
        vehicles,
        activeVehicles: activeList.length,
        combinedBalance: activeList.reduce((sum, v) => sum + v.remainingBalance, 0),
      };
    })
    .sort((a, b) =>
      a.latestLoan.borrower.fullName.localeCompare(b.latestLoan.borrower.fullName),
    );
}

/**
 * Generates missing historical CollectionRecord entries for a back-dated loan
 * whose `emisPaid` is greater than the number of EMIs already covered by posted receipts.
 * Preserves all existing posted/collected receipts (matching by dueDate or reserving latest slots)
 * and never duplicates lump-sum multi-EMI payments or foreclosures.
 */
export function buildMissingBackdatedCollectionsForLoan(
  loan: ThreeWheelerLoan,
  existingLoanReceipts: CollectionRecord[],
  todayIso: string = getIndiaTodayIso(),
): CollectionRecord[] {
  if (!loan.emisPaid || loan.emisPaid <= 0) return [];
  const safeStart = /^\d{4}-\d{2}-\d{2}$/.test(loan.disbursementDate || '')
    ? loan
    : { ...loan, disbursementDate: todayIso };
  const schedule = buildEmiSchedule(safeStart);
  const paidCount = Math.min(loan.emisPaid, schedule.length);
  if (paidCount <= 0) return [];

  const hasForeclosure = existingLoanReceipts.some((rec) => rec.kind === 'Foreclosure');
  const totalAppliedByReceipts = existingLoanReceipts.reduce(
    (sum, rec) => sum + Math.max(0, rec.totalAmount - (rec.lateFeePaid || 0)),
    0,
  );
  const emisCoveredByReceipts = hasForeclosure
    ? loan.totalEmis
    : loan.emiAmount > 0
      ? Math.max(
          Math.floor(totalAppliedByReceipts / loan.emiAmount),
          existingLoanReceipts.reduce((sum, rec) => {
            if (rec.kind === 'Part Payment') return sum;
            const applied = Math.max(0, rec.totalAmount - (rec.lateFeePaid || 0));
            if (applied >= Math.round(loan.emiAmount * 0.9)) {
              return sum + Math.max(1, Math.floor(applied / loan.emiAmount));
            }
            return sum;
          }, 0),
        )
      : 0;

  const missingCount = Math.max(0, paidCount - emisCoveredByReceipts);
  if (missingCount <= 0) return [];

  const paidRows = schedule.slice(0, paidCount);
  const existingIds = new Set(existingLoanReceipts.map((r) => r.id));
  const matchedInstallments = new Set<number>();
  const unmatchedReceipts = [...existingLoanReceipts];

  // Pass 1: match existing posted receipts to paid rows by exact dueDate
  for (const row of paidRows) {
    const idx = unmatchedReceipts.findIndex((r) => r.dueDate === row.dueDate);
    if (idx !== -1) {
      matchedInstallments.add(row.installmentNo);
      unmatchedReceipts.splice(idx, 1);
    }
  }

  // Pass 2: pick the earliest unmatched paid rows up to missingCount
  // (leaving the most recent slots for any already-collected receipts without exact dueDate match)
  const candidateRows = paidRows.filter((row) => !matchedInstallments.has(row.installmentNo));
  const rowsToCreate = candidateRows.slice(0, missingCount);
  const shortLoanCode =
    loan.loanNumber.replace(/[^A-Z0-9]/gi, '').slice(-5) || loan.id.slice(-5).toUpperCase();

  const generated: CollectionRecord[] = [];
  for (const row of rowsToCreate) {
    const id = `col-hist-${loan.id}-e${row.installmentNo}`;
    if (existingIds.has(id)) continue;
    const paymentDay = row.dueDate <= todayIso ? row.dueDate : todayIso;
    generated.push({
      id,
      receiptNumber: `RF-${shortLoanCode}-E${String(row.installmentNo).padStart(2, '0')}`,
      loanId: loan.id,
      loanNumber: loan.loanNumber,
      firmName: loan.firmName,
      borrowerName: loan.borrower.fullName,
      rtoNumber: loan.vehicle.rtoNumber,
      date: `${paymentDay}T12:00:00.000Z`,
      dueDate: row.dueDate,
      kind: 'Regular EMI',
      mode: 'Cash',
      totalAmount: row.emiAmount,
      principalComponent: row.principalPart,
      interestComponent: row.interestPart,
      lateFeePaid: 0,
      balanceAfter: row.closingBalance,
      referenceId: `EMI-${row.installmentNo}/${loan.totalEmis}`,
      collectedBy: loan.fieldAgent || 'Srikanth Dhoot',
      note: `Back-dated EMI #${row.installmentNo} of ${loan.totalEmis}`,
    });
  }

  return generated;
}

export function mergeBackdatedLoanCollections(
  loans: ThreeWheelerLoan[],
  collections: CollectionRecord[],
  todayIso: string = getIndiaTodayIso(),
): CollectionRecord[] {
  const byLoan = new Map<string, CollectionRecord[]>();
  for (const c of collections) {
    const arr = byLoan.get(c.loanId) ?? [];
    arr.push(c);
    byLoan.set(c.loanId, arr);
  }
  const extra: CollectionRecord[] = [];
  for (const loan of loans) {
    if (loan.emisPaid > 0) {
      const missing = buildMissingBackdatedCollectionsForLoan(
        loan,
        byLoan.get(loan.id) ?? [],
        todayIso,
      );
      if (missing.length > 0) extra.push(...missing);
    }
  }
  if (extra.length === 0) return collections;
  return [...collections, ...extra].sort((a, b) => b.date.localeCompare(a.date));
}
