import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentReference,
  type Unsubscribe,
  type WriteBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebase.ts';
import type {
  CollectionMode,
  CollectionRecord,
  FuelType,
  HandLoan,
  HandLoanPayment,
  HandLoanPaymentKind,
  HandLoanRateUnit,
  HandLoanStatus,
  InvestorDeposit,
  InvestorPayout,
  InvestorPayoutKind,
  InvestorRateUnit,
  InvestorRelationType,
  LenderPortfolioState,
  LoanDocument,
  LoanDocumentCategory,
  LoanStatus,
  OfficeCashbookEntry,
  OfficeCashbookEntryType,
  OfficeExpenseCategory,
  PaymentKind,
  RepaymentFrequency,
  ThreeWheelerLoan,
  VehicleCategory,
} from '../types/finance.ts';
import {
  advanceDueDate,
  buildMissingBackdatedCollectionsForLoan,
  calculateLoanQuote,
  computeForeclosureAmount,
  computeVoidedRemainingBalance,
  getDaysDeltaFromToday,
  getIndiaTodayIso,
  mergeBackdatedLoanCollections,
  normalizeRtoKey,
  roundINR,
} from './financeMath.ts';

export const DEFAULT_BUSINESS_NAME = 'RAMESHWARI FINANCIERS';
export const DEFAULT_FIRMS = [
  'Rameshwari Financiers',
  'Rameshwari Auto Credit',
  'Rameshwari Mobility Finance',
];

const CATEGORY_IMG: Record<VehicleCategory, string> = {
  'Passenger Auto': '/src/assets/images/india_passenger_auto_1796636613471.jpg',
  'E-Rickshaw': '/src/assets/images/india_electric_erickshaw_1796636614324.jpg',
  'Cargo 3-Wheeler': '/src/assets/images/india_cargo_threewheeler_1796636614575.jpg',
};

const VALID_CATEGORIES: VehicleCategory[] = ['Passenger Auto', 'E-Rickshaw', 'Cargo 3-Wheeler'];
const VALID_FUELS: FuelType[] = ['CNG', 'Electric', 'Diesel', 'LPG', 'Petrol'];
const VALID_MODES: CollectionMode[] = ['UPI', 'Cash', 'IMPS / Bank', 'e-NACH', 'Cheque'];
const VALID_KINDS: PaymentKind[] = [
  'Regular EMI',
  'Part Payment',
  'Overdue + Late Fee',
  'Foreclosure',
];
const VALID_CASHBOOK_TYPES: OfficeCashbookEntryType[] = [
  'Expense',
  'Bank Deposit',
  'Capital Inflow',
  'Owner Drawing',
];
const VALID_RELATIONS: InvestorRelationType[] = [
  'Partner',
  'Family Investor',
  'Private Lender',
  'NBFC / Bank Line',
];
const VALID_PAYOUT_KINDS: InvestorPayoutKind[] = [
  'Monthly Interest',
  'Principal + Interest',
  'Full Return',
];

const docDataUrlCache = new Map<string, string>();
const CLOUD_DOC_PREFIX = 'cloud-doc://';

function clampStr(val: unknown, maxLen: number, fallback = ''): string {
  const s = typeof val === 'string' ? val.trim() : val == null ? '' : String(val).trim();
  const out = s || fallback;
  return out.slice(0, maxLen);
}

function clampNum(val: unknown, min: number, max: number, fallback = min): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  const ts = Date.now().toString(36);
  return `${prefix}-${ts}-${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120);
}

function sanitizeExistingId(raw: unknown, prefix: string): string {
  const s = typeof raw === 'string' ? raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120) : '';
  return s.length >= 1 ? s : makeSafeId(prefix);
}

function getTodayIso(): string {
  return getIndiaTodayIso();
}

function computeLoanStatus(remainingBalance: number, nextDueDate: string): LoanStatus {
  if (remainingBalance <= 0) return 'Closed';
  const days = getDaysDeltaFromToday(nextDueDate);
  if (days < 0) return 'Overdue';
  if (days <= 7) return 'Due Soon';
  return 'Active';
}

function generateReceiptNumber(prefix = 'RF'): string {
  const now = new Date();
  const yymmdd = `${String(now.getFullYear()).slice(-2)}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  const rnd = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}-${yymmdd}-${rnd}`;
}

function generateLoanNumber(existingCount: number): string {
  const yr = new Date().getFullYear();
  const seq = String(existingCount + 1).padStart(4, '0');
  const rnd = Math.floor(10 + Math.random() * 89);
  return `RF-${yr}-${seq}${rnd}`;
}

function generateAutoRtoFallback(seq: number): string {
  const suffix = String(1000 + ((seq * 137 + Math.floor(Math.random() * 900)) % 8999));
  return `PEND-${suffix}`;
}

// ==================== BATCHED WRITER HELPER (<= 350 OPS / BATCH) ====================

class ChunkedBatchWriter {
  private batch: WriteBatch = writeBatch(db);
  private ops = 0;
  private readonly maxOps: number;

  constructor(maxOps = 1) {
    this.maxOps = Math.max(1, Math.min(350, maxOps));
  }

  private async ensureRoom(): Promise<void> {
    if (this.ops >= this.maxOps) {
      await this.batch.commit();
      this.batch = writeBatch(db);
      this.ops = 0;
    }
  }

  async set(ref: DocumentReference, data: Record<string, unknown>): Promise<void> {
    await this.ensureRoom();
    this.batch.set(ref, data);
    this.ops += 1;
  }

  async update(ref: DocumentReference, data: Record<string, unknown>): Promise<void> {
    await this.ensureRoom();
    this.batch.update(ref, data);
    this.ops += 1;
  }

  async delete(ref: DocumentReference): Promise<void> {
    await this.ensureRoom();
    this.batch.delete(ref);
    this.ops += 1;
  }

  async flush(): Promise<void> {
    if (this.ops > 0) {
      await this.batch.commit();
      this.batch = writeBatch(db);
      this.ops = 0;
    }
  }
}

/**
 * Runs per-document Firestore operations with bounded parallelism so each
 * individual request stays well below Firestore's 1,000-expression security
 * rules evaluation cap while keeping bulk restores and imports fast.
 */
async function runWithConcurrency<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  let nextIdx = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= items.length) return;
      await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
}

// ==================== BLUEPRINT SANITIZERS ====================

function sanitizeBorrower(b: Partial<ThreeWheelerLoan['borrower']>) {
  return {
    fullName: clampStr(b.fullName, 120, 'Customer'),
    mobile: clampStr(b.mobile, 30, ''),
    address: clampStr(b.address, 240, ''),
    city: clampStr(b.city, 60, ''),
    area: clampStr(b.area, 80, ''),
    pincode: clampStr(b.pincode, 12, ''),
    aadhaarLast4: clampStr(b.aadhaarLast4, 8, ''),
    guarantorName: clampStr(b.guarantorName, 120, ''),
    guarantorMobile: clampStr(b.guarantorMobile, 30, ''),
  };
}

function sanitizeVehicle(v: Partial<ThreeWheelerLoan['vehicle']>) {
  const category: VehicleCategory = VALID_CATEGORIES.includes(v.category as VehicleCategory)
    ? (v.category as VehicleCategory)
    : 'Passenger Auto';
  const fuelType: FuelType = VALID_FUELS.includes(v.fuelType as FuelType)
    ? (v.fuelType as FuelType)
    : 'CNG';
  const rawImageUrl = typeof v.imageUrl === 'string' ? v.imageUrl.trim() : '';
  const imageUrl =
    !rawImageUrl || rawImageUrl.startsWith('data:') || rawImageUrl.length > 500
      ? CATEGORY_IMG[category]
      : clampStr(rawImageUrl, 500, CATEGORY_IMG[category]);
  return {
    category,
    make: clampStr(v.make, 60, 'Bajaj'),
    model: clampStr(v.model, 80, '3-Wheeler'),
    fuelType,
    year: Math.round(clampNum(v.year, 1995, 2040, new Date().getFullYear())),
    rtoNumber: normalizeRtoKey(clampStr(v.rtoNumber, 30, '')).slice(0, 30),
    chassisLast6: clampStr(v.chassisLast6, 16, '').toUpperCase().slice(0, 16),
    onRoadPrice: roundINR(clampNum(v.onRoadPrice, 0, 5000000, 0)),
    downPayment: roundINR(clampNum(v.downPayment, 0, 5000000, 0)),
    hypothecationStatus:
      v.hypothecationStatus === 'NOC Issued' ? ('NOC Issued' as const) : ('HP Active' as const),
    insuranceValidTill: clampStr(v.insuranceValidTill, 20, ''),
    imageUrl,
  };
}

function sanitizeLoanForCreate(uid: string, loan: ThreeWheelerLoan): Record<string, unknown> {
  const safeId = sanitizeExistingId(loan.id, 'loan');
  const payload: Record<string, unknown> = {
    id: safeId,
    ownerId: uid,
    loanNumber: clampStr(loan.loanNumber, 40, generateLoanNumber(0)),
    firmName: clampStr(loan.firmName, 100, DEFAULT_FIRMS[0]),
    borrower: sanitizeBorrower(loan.borrower || {}),
    vehicle: sanitizeVehicle(loan.vehicle || {}),
    principalAmount: roundINR(clampNum(loan.principalAmount, 1, 5000000, 10000)),
    interestType: 'Simple Interest',
    interestRatePa: clampNum(loan.interestRatePa, 0, 60, 13.5),
    tenureMonths: Math.round(clampNum(loan.tenureMonths, 1, 120, 24)),
    frequency: loan.frequency === 'Weekly' ? 'Weekly' : 'Monthly',
    emiAmount: roundINR(clampNum(loan.emiAmount, 1, 5000000, 1)),
    totalPayable: roundINR(clampNum(loan.totalPayable, 1, 10000000, 1)),
    totalInterest: roundINR(clampNum(loan.totalInterest, 0, 10000000, 0)),
    remainingBalance: roundINR(clampNum(loan.remainingBalance, 0, 10000000, 0)),
    totalCollected: roundINR(clampNum(loan.totalCollected, 0, 10000000, 0)),
    emisPaid: Math.round(clampNum(loan.emisPaid, 0, 600, 0)),
    totalEmis: Math.round(clampNum(loan.totalEmis, 1, 600, 1)),
    lateFeeDue: roundINR(clampNum(loan.lateFeeDue, 0, 1000000, 0)),
    disbursementDate: clampStr(loan.disbursementDate, 20, getTodayIso()),
    nextDueDate: clampStr(loan.nextDueDate, 20, getTodayIso()),
    lastPaymentDate: clampStr(loan.lastPaymentDate, 40, ''),
    status: (['Active', 'Due Soon', 'Overdue', 'Closed'] as LoanStatus[]).includes(loan.status)
      ? loan.status
      : 'Active',
    fieldAgent: clampStr(loan.fieldAgent, 80, 'Srikanth Dhoot'),
    registerPageNo: clampStr(loan.registerPageNo, 60, ''),
    documents: Array.isArray(loan.documents)
      ? loan.documents.filter((d) => d && typeof d === 'object' && !Array.isArray(d)).slice(0, 20)
      : [],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (loan.refinancedFromLoanId) {
    payload.refinancedFromLoanId = clampStr(loan.refinancedFromLoanId, 128);
  }
  if (loan.refinancedFromLoanNumber) {
    payload.refinancedFromLoanNumber = clampStr(loan.refinancedFromLoanNumber, 40);
  }
  if (loan.refinancedToLoanId) {
    payload.refinancedToLoanId = clampStr(loan.refinancedToLoanId, 128);
  }
  if (loan.refinancedToLoanNumber) {
    payload.refinancedToLoanNumber = clampStr(loan.refinancedToLoanNumber, 40);
  }
  if (typeof loan.topUpCashDisbursed === 'number' && loan.topUpCashDisbursed >= 0) {
    payload.topUpCashDisbursed = roundINR(clampNum(loan.topUpCashDisbursed, 0, 5000000, 0));
  }

  return payload;
}

function sanitizeCollectionForCreate(
  uid: string,
  col: CollectionRecord,
): Record<string, unknown> {
  const safeId = sanitizeExistingId(col.id, 'col');
  return {
    id: safeId,
    ownerId: uid,
    receiptNumber: clampStr(col.receiptNumber, 40, generateReceiptNumber()),
    loanId: sanitizeExistingId(col.loanId, 'loan'),
    loanNumber: clampStr(col.loanNumber, 40, 'RF-LOAN'),
    firmName: clampStr(col.firmName, 100, DEFAULT_FIRMS[0]),
    borrowerName: clampStr(col.borrowerName, 120, 'Customer'),
    rtoNumber: clampStr(col.rtoNumber, 30, ''),
    date: clampStr(col.date, 40, new Date().toISOString()),
    dueDate: clampStr(col.dueDate, 20, ''),
    kind: VALID_KINDS.includes(col.kind) ? col.kind : 'Regular EMI',
    mode: VALID_MODES.includes(col.mode) ? col.mode : 'Cash',
    totalAmount: roundINR(clampNum(col.totalAmount, 1, 10000000, 1)),
    principalComponent: roundINR(clampNum(col.principalComponent, 0, 10000000, 0)),
    interestComponent: roundINR(clampNum(col.interestComponent, 0, 10000000, 0)),
    lateFeePaid: roundINR(clampNum(col.lateFeePaid, 0, 1000000, 0)),
    balanceAfter: roundINR(clampNum(col.balanceAfter, 0, 10000000, 0)),
    referenceId: clampStr(col.referenceId, 64, ''),
    collectedBy: clampStr(col.collectedBy, 80, 'Office Counter'),
    note: clampStr(col.note, 200, ''),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function sanitizeCashbookForCreate(
  uid: string,
  entry: OfficeCashbookEntry,
): Record<string, unknown> {
  const safeId = sanitizeExistingId(entry.id, 'cb');
  return {
    id: safeId,
    ownerId: uid,
    voucherNumber: clampStr(entry.voucherNumber, 40, generateReceiptNumber('CB')),
    date: clampStr(entry.date, 40, new Date().toISOString()),
    firmName: clampStr(entry.firmName, 100, DEFAULT_FIRMS[0]),
    entryType: VALID_CASHBOOK_TYPES.includes(entry.entryType) ? entry.entryType : 'Expense',
    category: clampStr(entry.category, 80, 'Printing, Phone & Misc'),
    mode: VALID_MODES.includes(entry.mode) ? entry.mode : 'Cash',
    amount: roundINR(clampNum(entry.amount, 1, 50000000, 1)),
    paidToOrFrom: clampStr(entry.paidToOrFrom, 100, 'Office'),
    referenceId: clampStr(entry.referenceId, 64, ''),
    note: clampStr(entry.note, 200, ''),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function sanitizeInvestorForCreate(
  uid: string,
  inv: InvestorDeposit,
): Record<string, unknown> {
  const safeId = sanitizeExistingId(inv.id, 'inv');
  return {
    id: safeId,
    ownerId: uid,
    accountNumber: clampStr(inv.accountNumber, 40, generateReceiptNumber('INV')),
    firmName: clampStr(inv.firmName, 100, DEFAULT_FIRMS[0]),
    investorName: clampStr(inv.investorName, 100, 'Partner'),
    mobile: clampStr(inv.mobile, 30, ''),
    city: clampStr(inv.city, 60, ''),
    relationType: VALID_RELATIONS.includes(inv.relationType) ? inv.relationType : 'Partner',
    principalAmount: roundINR(clampNum(inv.principalAmount, 1, 100000000, 1000)),
    remainingPrincipal: roundINR(clampNum(inv.remainingPrincipal, 0, 100000000, 0)),
    interestRate: clampNum(inv.interestRate, 0, 60, 1),
    rateUnit: inv.rateUnit === 'Per Annum' ? 'Per Annum' : 'Per Month',
    depositDate: clampStr(inv.depositDate, 20, getTodayIso()),
    maturityDate: clampStr(inv.maturityDate, 20, ''),
    lastInterestPaidDate: clampStr(inv.lastInterestPaidDate, 20, inv.depositDate || getTodayIso()),
    totalInterestPaid: roundINR(clampNum(inv.totalInterestPaid, 0, 100000000, 0)),
    totalPrincipalReturned: roundINR(clampNum(inv.totalPrincipalReturned, 0, 100000000, 0)),
    status: inv.status === 'Returned' ? 'Returned' : 'Active',
    notes: clampStr(inv.notes, 200, ''),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function sanitizeInvestorPayoutForCreate(
  uid: string,
  payout: InvestorPayout,
): Record<string, unknown> {
  const safeId = sanitizeExistingId(payout.id, 'invp');
  return {
    id: safeId,
    ownerId: uid,
    voucherNumber: clampStr(payout.voucherNumber, 40, generateReceiptNumber('IP')),
    investorId: sanitizeExistingId(payout.investorId, 'inv'),
    accountNumber: clampStr(payout.accountNumber, 40, 'INV'),
    firmName: clampStr(payout.firmName, 100, DEFAULT_FIRMS[0]),
    investorName: clampStr(payout.investorName, 100, 'Partner'),
    date: clampStr(payout.date, 40, new Date().toISOString()),
    kind: VALID_PAYOUT_KINDS.includes(payout.kind) ? payout.kind : 'Monthly Interest',
    mode: VALID_MODES.includes(payout.mode) ? payout.mode : 'IMPS / Bank',
    totalAmount: roundINR(clampNum(payout.totalAmount, 1, 100000000, 1)),
    principalReturned: roundINR(clampNum(payout.principalReturned, 0, 100000000, 0)),
    interestPaid: roundINR(clampNum(payout.interestPaid, 0, 100000000, 0)),
    remainingPrincipalAfter: roundINR(clampNum(payout.remainingPrincipalAfter, 0, 100000000, 0)),
    referenceId: clampStr(payout.referenceId, 64, ''),
    note: clampStr(payout.note, 200, ''),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

// ==================== PROFILE BOOTSTRAP & REAL-TIME SYNC ====================

export async function ensureUserOfficeProfile(user: User): Promise<void> {
  const userPath = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);

  // Ensure the freshly minted Firebase Auth ID token is ready before Firestore requests
  try {
    await user.getIdToken();
  } catch {
    // Continue and let Firestore surface auth errors if any
  }

  let exists = false;
  try {
    const snap = await getDocFromServer(ref);
    exists = snap.exists();
  } catch (serverErr) {
    const msg = serverErr instanceof Error ? serverErr.message.toLowerCase() : '';
    if (msg.includes('offline') || msg.includes('unavailable') || msg.includes('failed-precondition')) {
      try {
        const cachedSnap = await getDoc(ref);
        exists = cachedSnap.exists();
      } catch (cacheErr) {
        handleFirestoreError(cacheErr, OperationType.GET, userPath);
      }
    } else {
      handleFirestoreError(serverErr, OperationType.GET, userPath);
    }
  }

  if (exists) return;

  try {
    await setDoc(ref, {
      ownerId: user.uid,
      email: clampStr(user.email, 160, `${user.uid}@users.local`),
      displayName: clampStr(user.displayName, 120, ''),
      businessName: DEFAULT_BUSINESS_NAME,
      branchCity: '',
      supportPhone: '',
      upiHandle: 'rameshwari.financiers@okaxis',
      registrationNo: '',
      firms: [...DEFAULT_FIRMS],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (createErr) {
    // Handle concurrent creation race (e.g. second tab or rapid reload): if profile now exists, continue cleanly
    try {
      const recheck = await getDocFromServer(ref);
      if (recheck.exists()) return;
    } catch {
      // Fall through to report the original create error
    }
    handleFirestoreError(createErr, OperationType.CREATE, userPath);
  }
}

export function subscribeToPortfolio(
  user: User,
  onData: (state: LenderPortfolioState) => void,
  onError: (err: Error) => void,
): Unsubscribe {
  const uid = user.uid;
  let lender: LenderPortfolioState['lender'] = {
    businessName: DEFAULT_BUSINESS_NAME,
    branchCity: '',
    supportPhone: '',
    upiHandle: 'rameshwari.financiers@okaxis',
    registrationNo: '',
    firms: [...DEFAULT_FIRMS],
  };
  let loans: ThreeWheelerLoan[] = [];
  let rawCollections: CollectionRecord[] = [];
  let handLoans: HandLoan[] = [];
  let handLoanPayments: HandLoanPayment[] = [];
  let officeCashbook: OfficeCashbookEntry[] = [];
  let investors: InvestorDeposit[] = [];
  let investorPayouts: InvestorPayout[] = [];

  const ready = {
    profile: false,
    loans: false,
    collections: false,
    handLoans: false,
    handLoanPayments: false,
    cashbook: false,
    investors: false,
    investorPayouts: false,
  };

  const emitIfReady = () => {
    if (
      !ready.profile ||
      !ready.loans ||
      !ready.collections ||
      !ready.handLoans ||
      !ready.handLoanPayments ||
      !ready.cashbook ||
      !ready.investors ||
      !ready.investorPayouts
    ) {
      return;
    }

    const sortedLoans = [...loans].sort((a, b) =>
      (b.disbursementDate || '').localeCompare(a.disbursementDate || ''),
    );
    const mergedCollections = mergeBackdatedLoanCollections(sortedLoans, rawCollections);
    const sortedHandLoans = [...handLoans].sort((a, b) =>
      (b.disbursementDate || '').localeCompare(a.disbursementDate || ''),
    );
    const sortedHandLoanPayments = [...handLoanPayments].sort((a, b) =>
      (b.date || '').localeCompare(a.date || ''),
    );
    const sortedCashbook = [...officeCashbook].sort((a, b) =>
      (b.date || '').localeCompare(a.date || ''),
    );
    const sortedInvestors = [...investors].sort((a, b) =>
      (b.depositDate || '').localeCompare(a.depositDate || ''),
    );
    const sortedPayouts = [...investorPayouts].sort((a, b) =>
      (b.date || '').localeCompare(a.date || ''),
    );

    onData({
      lender,
      loans: sortedLoans,
      collections: mergedCollections,
      handLoans: sortedHandLoans,
      handLoanPayments: sortedHandLoanPayments,
      officeCashbook: sortedCashbook,
      investors: sortedInvestors,
      investorPayouts: sortedPayouts,
      serverTimestamp: new Date().toISOString(),
    });
  };

  const reportError = (error: unknown, op: OperationType, path: string) => {
    try {
      handleFirestoreError(error, op, path);
    } catch (wrapped) {
      onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
    }
  };

  const unsubs: Unsubscribe[] = [];

  unsubs.push(
    onSnapshot(
      doc(db, 'users', uid),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data();
          const firms =
            Array.isArray(d.firms) && d.firms.length > 0
              ? d.firms.map((f: unknown) => String(f || '').trim()).filter(Boolean)
              : [...DEFAULT_FIRMS];
          lender = {
            businessName: String(d.businessName || DEFAULT_BUSINESS_NAME),
            branchCity: String(d.branchCity || ''),
            supportPhone: String(d.supportPhone || ''),
            upiHandle: String(d.upiHandle || ''),
            registrationNo: String(d.registrationNo || ''),
            firms: firms.length > 0 ? firms : [...DEFAULT_FIRMS],
          };
        }
        ready.profile = true;
        emitIfReady();
      },
      (err) => reportError(err, OperationType.GET, `users/${uid}`),
    ),
  );

  const loansQuery = query(
    collection(db, 'users', uid, 'loans'),
    where('ownerId', '==', uid),
    limit(1000),
  );
  unsubs.push(
    onSnapshot(
      loansQuery,
      (snap) => {
        loans = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          const remaining = Number(d.remainingBalance ?? 0);
          const nextDue = String(d.nextDueDate || '');
          const computedStatus =
            d.status === 'Closed' ? 'Closed' : computeLoanStatus(remaining, nextDue);
          return {
            id: docSnap.id,
            loanNumber: String(d.loanNumber || ''),
            firmName: String(d.firmName || DEFAULT_FIRMS[0]),
            borrower: {
              fullName: String(d.borrower?.fullName || ''),
              mobile: String(d.borrower?.mobile || ''),
              address: String(d.borrower?.address || ''),
              city: String(d.borrower?.city || ''),
              area: String(d.borrower?.area || ''),
              pincode: String(d.borrower?.pincode || ''),
              aadhaarLast4: String(d.borrower?.aadhaarLast4 || ''),
              guarantorName: String(d.borrower?.guarantorName || ''),
              guarantorMobile: String(d.borrower?.guarantorMobile || ''),
            },
            vehicle: {
              category: (d.vehicle?.category || 'Passenger Auto') as VehicleCategory,
              make: String(d.vehicle?.make || ''),
              model: String(d.vehicle?.model || ''),
              fuelType: (d.vehicle?.fuelType || 'CNG') as FuelType,
              year: Number(d.vehicle?.year || new Date().getFullYear()),
              rtoNumber: String(d.vehicle?.rtoNumber || ''),
              chassisLast6: String(d.vehicle?.chassisLast6 || ''),
              onRoadPrice: Number(d.vehicle?.onRoadPrice || 0),
              downPayment: Number(d.vehicle?.downPayment || 0),
              hypothecationStatus:
                d.vehicle?.hypothecationStatus === 'NOC Issued' ? 'NOC Issued' : 'HP Active',
              insuranceValidTill: String(d.vehicle?.insuranceValidTill || ''),
              imageUrl: String(
                d.vehicle?.imageUrl ||
                  CATEGORY_IMG[(d.vehicle?.category as VehicleCategory) || 'Passenger Auto'],
              ),
            },
            principalAmount: Number(d.principalAmount || 0),
            interestType: 'Simple Interest',
            interestRatePa: Number(d.interestRatePa || 0),
            tenureMonths: Number(d.tenureMonths || 12),
            frequency: d.frequency === 'Weekly' ? 'Weekly' : 'Monthly',
            emiAmount: Number(d.emiAmount || 0),
            totalPayable: Number(d.totalPayable || 0),
            totalInterest: Number(d.totalInterest || 0),
            remainingBalance: remaining,
            totalCollected: Number(d.totalCollected || 0),
            emisPaid: Number(d.emisPaid || 0),
            totalEmis: Number(d.totalEmis || 1),
            lateFeeDue: Number(d.lateFeeDue || 0),
            disbursementDate: String(d.disbursementDate || ''),
            nextDueDate: nextDue,
            lastPaymentDate: String(d.lastPaymentDate || ''),
            status: computedStatus,
            fieldAgent: String(d.fieldAgent || ''),
            registerPageNo: String(d.registerPageNo || ''),
            documents: Array.isArray(d.documents) ? (d.documents as LoanDocument[]) : [],
            refinancedFromLoanId: d.refinancedFromLoanId ? String(d.refinancedFromLoanId) : undefined,
            refinancedFromLoanNumber: d.refinancedFromLoanNumber
              ? String(d.refinancedFromLoanNumber)
              : undefined,
            refinancedToLoanId: d.refinancedToLoanId ? String(d.refinancedToLoanId) : undefined,
            refinancedToLoanNumber: d.refinancedToLoanNumber
              ? String(d.refinancedToLoanNumber)
              : undefined,
            topUpCashDisbursed:
              typeof d.topUpCashDisbursed === 'number' ? d.topUpCashDisbursed : undefined,
          };
        });
        ready.loans = true;
        emitIfReady();
      },
      (err) => reportError(err, OperationType.LIST, `users/${uid}/loans`),
    ),
  );

  const collectionsQuery = query(
    collection(db, 'users', uid, 'collections'),
    where('ownerId', '==', uid),
    limit(2000),
  );
  unsubs.push(
    onSnapshot(
      collectionsQuery,
      (snap) => {
        rawCollections = snap.docs
          .map((docSnap) => {
            const d = docSnap.data();
            return {
              id: docSnap.id,
              receiptNumber: String(d.receiptNumber || ''),
              loanId: String(d.loanId || ''),
              loanNumber: String(d.loanNumber || ''),
              firmName: String(d.firmName || DEFAULT_FIRMS[0]),
              borrowerName: String(d.borrowerName || ''),
              rtoNumber: String(d.rtoNumber || ''),
              date: String(d.date || ''),
              dueDate: String(d.dueDate || ''),
              kind: (d.kind || 'Regular EMI') as PaymentKind,
              mode: (d.mode || 'Cash') as CollectionMode,
              totalAmount: Number(d.totalAmount || 0),
              principalComponent: Number(d.principalComponent || 0),
              interestComponent: Number(d.interestComponent || 0),
              lateFeePaid: Number(d.lateFeePaid || 0),
              balanceAfter: Number(d.balanceAfter || 0),
              referenceId: String(d.referenceId || ''),
              collectedBy: String(d.collectedBy || ''),
              note: String(d.note || ''),
            };
          })
          .sort((a, b) => b.date.localeCompare(a.date));
        ready.collections = true;
        emitIfReady();
      },
      (err) => reportError(err, OperationType.LIST, `users/${uid}/collections`),
    ),
  );

  const cashbookQuery = query(
    collection(db, 'users', uid, 'cashbook'),
    where('ownerId', '==', uid),
    limit(1000),
  );
  unsubs.push(
    onSnapshot(
      cashbookQuery,
      (snap) => {
        officeCashbook = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            voucherNumber: String(d.voucherNumber || ''),
            date: String(d.date || ''),
            firmName: String(d.firmName || DEFAULT_FIRMS[0]),
            entryType: (d.entryType || 'Expense') as OfficeCashbookEntryType,
            category: (d.category || 'Printing, Phone & Misc') as OfficeExpenseCategory,
            mode: (d.mode || 'Cash') as CollectionMode,
            amount: Number(d.amount || 0),
            paidToOrFrom: String(d.paidToOrFrom || ''),
            referenceId: String(d.referenceId || ''),
            note: String(d.note || ''),
          };
        });
        ready.cashbook = true;
        emitIfReady();
      },
      (err) => reportError(err, OperationType.LIST, `users/${uid}/cashbook`),
    ),
  );

  const investorsQuery = query(
    collection(db, 'users', uid, 'investors'),
    where('ownerId', '==', uid),
    limit(500),
  );
  unsubs.push(
    onSnapshot(
      investorsQuery,
      (snap) => {
        investors = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            accountNumber: String(d.accountNumber || ''),
            firmName: String(d.firmName || DEFAULT_FIRMS[0]),
            investorName: String(d.investorName || ''),
            mobile: String(d.mobile || ''),
            city: String(d.city || ''),
            relationType: (d.relationType || 'Partner') as InvestorRelationType,
            principalAmount: Number(d.principalAmount || 0),
            remainingPrincipal: Number(d.remainingPrincipal || 0),
            interestRate: Number(d.interestRate || 0),
            rateUnit: (d.rateUnit === 'Per Annum' ? 'Per Annum' : 'Per Month') as InvestorRateUnit,
            depositDate: String(d.depositDate || ''),
            maturityDate: String(d.maturityDate || ''),
            lastInterestPaidDate: String(d.lastInterestPaidDate || d.depositDate || ''),
            totalInterestPaid: Number(d.totalInterestPaid || 0),
            totalPrincipalReturned: Number(d.totalPrincipalReturned || 0),
            status: d.status === 'Returned' ? 'Returned' : 'Active',
            notes: String(d.notes || ''),
          };
        });
        ready.investors = true;
        emitIfReady();
      },
      (err) => reportError(err, OperationType.LIST, `users/${uid}/investors`),
    ),
  );

  const payoutsQuery = query(
    collection(db, 'users', uid, 'investorPayouts'),
    where('ownerId', '==', uid),
    limit(1000),
  );
  unsubs.push(
    onSnapshot(
      payoutsQuery,
      (snap) => {
        investorPayouts = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            voucherNumber: String(d.voucherNumber || ''),
            investorId: String(d.investorId || ''),
            accountNumber: String(d.accountNumber || ''),
            firmName: String(d.firmName || DEFAULT_FIRMS[0]),
            investorName: String(d.investorName || ''),
            date: String(d.date || ''),
            kind: (d.kind || 'Monthly Interest') as InvestorPayoutKind,
            mode: (d.mode || 'IMPS / Bank') as CollectionMode,
            totalAmount: Number(d.totalAmount || 0),
            principalReturned: Number(d.principalReturned || 0),
            interestPaid: Number(d.interestPaid || 0),
            remainingPrincipalAfter: Number(d.remainingPrincipalAfter || 0),
            referenceId: String(d.referenceId || ''),
            note: String(d.note || ''),
          };
        });
        ready.investorPayouts = true;
        emitIfReady();
      },
      (err) => reportError(err, OperationType.LIST, `users/${uid}/investorPayouts`),
    ),
  );

  const handLoansQuery = query(
    collection(db, 'users', uid, 'handLoans'),
    where('ownerId', '==', uid),
    limit(1000),
  );
  unsubs.push(
    onSnapshot(
      handLoansQuery,
      (snap) => {
        handLoans = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          const remaining = Number(d.remainingPrincipal ?? 0);
          const dueDate = String(d.dueDate || '');
          const status: HandLoanStatus =
            d.status === 'Closed' || remaining <= 0
              ? 'Closed'
              : dueDate && getDaysDeltaFromToday(dueDate) < 0
                ? 'Overdue'
                : 'Active';
          return {
            id: docSnap.id,
            loanNumber: String(d.loanNumber || ''),
            firmName: String(d.firmName || DEFAULT_FIRMS[0]),
            borrowerName: String(d.borrowerName || ''),
            mobile: String(d.mobile || ''),
            city: String(d.city || ''),
            linkedRtoNumber: String(d.linkedRtoNumber || ''),
            referencePerson: String(d.referencePerson || ''),
            purpose: String(d.purpose || ''),
            principalAmount: Number(d.principalAmount || 0),
            remainingPrincipal: remaining,
            interestRate: Number(d.interestRate || 0),
            rateUnit: (d.rateUnit === 'Per Annum' ? 'Per Annum' : 'Per Month') as HandLoanRateUnit,
            durationMonths: Number(d.durationMonths || 6),
            disbursementDate: String(d.disbursementDate || ''),
            dueDate,
            lastInterestSettledDate: String(d.lastInterestSettledDate || d.disbursementDate || ''),
            totalInterestPaid: Number(d.totalInterestPaid || 0),
            totalPrincipalPaid: Number(d.totalPrincipalPaid || 0),
            status,
            notes: String(d.notes || ''),
          };
        });
        ready.handLoans = true;
        emitIfReady();
      },
      () => {
        // Fallback gracefully if updated firestore.rules aren't deployed yet
        handLoans = [];
        ready.handLoans = true;
        emitIfReady();
      },
    ),
  );

  const handLoanPaymentsQuery = query(
    collection(db, 'users', uid, 'handLoanPayments'),
    where('ownerId', '==', uid),
    limit(2000),
  );
  unsubs.push(
    onSnapshot(
      handLoanPaymentsQuery,
      (snap) => {
        handLoanPayments = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            receiptNumber: String(d.receiptNumber || ''),
            handLoanId: String(d.handLoanId || ''),
            loanNumber: String(d.loanNumber || ''),
            firmName: String(d.firmName || DEFAULT_FIRMS[0]),
            borrowerName: String(d.borrowerName || ''),
            date: String(d.date || ''),
            kind: (d.kind || 'Interest Only') as HandLoanPaymentKind,
            mode: (d.mode || 'Cash') as CollectionMode,
            totalAmount: Number(d.totalAmount || 0),
            principalPaid: Number(d.principalPaid || 0),
            interestPaid: Number(d.interestPaid || 0),
            remainingPrincipalAfter: Number(d.remainingPrincipalAfter || 0),
            referenceId: String(d.referenceId || ''),
            note: String(d.note || ''),
          };
        });
        ready.handLoanPayments = true;
        emitIfReady();
      },
      () => {
        handLoanPayments = [];
        ready.handLoanPayments = true;
        emitIfReady();
      },
    ),
  );

  return () => {
    for (const u of unsubs) u();
  };
}

// ==================== OFFICE PROFILE & FIRMS ====================

export async function cloudUpdateOfficeAndFirms(
  uid: string,
  portfolio: LenderPortfolioState,
  payload: {
    businessName?: string;
    branchCity?: string;
    supportPhone?: string;
    upiHandle?: string;
    registrationNo?: string;
    firms: string[];
  },
): Promise<void> {
  const cleanedFirms = payload.firms.map((f) => clampStr(f, 100)).filter(Boolean);
  if (cleanedFirms.length === 0) {
    throw new Error('At least one valid firm name is required.');
  }

  const renames = new Map<string, string>();
  portfolio.lender.firms.forEach((oldName, idx) => {
    const newName = cleanedFirms[idx];
    if (oldName && newName && oldName !== newName) {
      renames.set(oldName, newName);
    }
  });

  const userRef = doc(db, 'users', uid);

  try {
    await updateDoc(userRef, {
      businessName: clampStr(payload.businessName ?? portfolio.lender.businessName, 120, DEFAULT_BUSINESS_NAME),
      branchCity: clampStr(payload.branchCity ?? portfolio.lender.branchCity, 80, ''),
      supportPhone: clampStr(payload.supportPhone ?? portfolio.lender.supportPhone, 30, ''),
      upiHandle: clampStr(payload.upiHandle ?? portfolio.lender.upiHandle, 80, ''),
      registrationNo: clampStr(payload.registrationNo ?? portfolio.lender.registrationNo, 80, ''),
      firms: cleanedFirms.slice(0, 10),
      updatedAt: serverTimestamp(),
    });

    if (renames.size > 0) {
      const loansToUpdate = portfolio.loans.filter(
        (loan) => renames.has(loan.firmName) && !(loan.status === 'Closed' && loan.refinancedToLoanId),
      );
      await runWithConcurrency(loansToUpdate, 6, async (loan) => {
        await updateDoc(doc(db, 'users', uid, 'loans', loan.id), {
          firmName: renames.get(loan.firmName)!,
          updatedAt: serverTimestamp(),
        });
      });

      const colsToUpdate = portfolio.collections.filter((col) => renames.has(col.firmName));
      await runWithConcurrency(colsToUpdate, 6, async (col) => {
        const ref = doc(db, 'users', uid, 'collections', col.id);
        const snap = await getDoc(ref);
        if (snap.exists()) {
          await updateDoc(ref, {
            firmName: renames.get(col.firmName)!,
            updatedAt: serverTimestamp(),
          });
        }
      });

      const cashToUpdate = (portfolio.officeCashbook ?? []).filter((cb) => renames.has(cb.firmName));
      await runWithConcurrency(cashToUpdate, 6, async (cb) => {
        await updateDoc(doc(db, 'users', uid, 'cashbook', cb.id), {
          firmName: renames.get(cb.firmName)!,
          updatedAt: serverTimestamp(),
        });
      });

      const invToUpdate = (portfolio.investors ?? []).filter((inv) => renames.has(inv.firmName));
      await runWithConcurrency(invToUpdate, 6, async (inv) => {
        await updateDoc(doc(db, 'users', uid, 'investors', inv.id), {
          firmName: renames.get(inv.firmName)!,
          updatedAt: serverTimestamp(),
        });
      });

      const payoutsToUpdate = (portfolio.investorPayouts ?? []).filter((p) => renames.has(p.firmName));
      await runWithConcurrency(payoutsToUpdate, 6, async (p) => {
        await updateDoc(doc(db, 'users', uid, 'investorPayouts', p.id), {
          firmName: renames.get(p.firmName)!,
          updatedAt: serverTimestamp(),
        });
      });

      const handLoansToUpdate = (portfolio.handLoans ?? []).filter((hl) => renames.has(hl.firmName));
      await runWithConcurrency(handLoansToUpdate, 6, async (hl) => {
        await updateDoc(doc(db, 'users', uid, 'handLoans', hl.id), {
          firmName: renames.get(hl.firmName)!,
          updatedAt: serverTimestamp(),
        });
      });

      const handLoanPaymentsToUpdate = (portfolio.handLoanPayments ?? []).filter((hp) =>
        renames.has(hp.firmName),
      );
      await runWithConcurrency(handLoanPaymentsToUpdate, 6, async (hp) => {
        await updateDoc(doc(db, 'users', uid, 'handLoanPayments', hp.id), {
          firmName: renames.get(hp.firmName)!,
          updatedAt: serverTimestamp(),
        });
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

// ==================== 3-WHEELER LOANS ====================

export interface CreateLoanInput {
  firmName: string;
  fullName: string;
  mobile: string;
  address?: string;
  city?: string;
  area?: string;
  pincode?: string;
  aadhaarLast4?: string;
  guarantorName?: string;
  guarantorMobile?: string;
  category: VehicleCategory;
  make: string;
  model: string;
  fuelType: FuelType;
  year: number;
  rtoNumber: string;
  financeAmount: number;
  interestRatePa: number;
  tenureMonths: number;
  frequency: RepaymentFrequency;
  disbursementDate: string;
  emisPaid: number;
  nextDueDate?: string;
  lateFeeDue?: number;
  fieldAgent?: string;
  registerPageNo?: string;
}

export async function cloudCreateLoan(
  uid: string,
  existingLoans: ThreeWheelerLoan[],
  input: CreateLoanInput,
): Promise<ThreeWheelerLoan> {
  const fullName = clampStr(input.fullName, 120);
  if (fullName.length < 2) throw new Error('Enter borrower full name.');

  const rtoUpper = normalizeRtoKey(clampStr(input.rtoNumber, 30));
  const rtoKey = rtoUpper;
  if (rtoKey.length < 4) throw new Error('Enter a valid RTO registration number.');

  const duplicate = existingLoans.find(
    (l) => l.status !== 'Closed' && normalizeRtoKey(l.vehicle.rtoNumber) === rtoKey,
  );
  if (duplicate) {
    throw new Error(
      `An active loan (${duplicate.loanNumber}) already exists for RTO ${duplicate.vehicle.rtoNumber}.`,
    );
  }

  const financeAmount = roundINR(clampNum(input.financeAmount, 1000, 5000000, 0));
  if (financeAmount < 1000) throw new Error('Enter a valid finance amount.');

  const tenureMonths = Math.round(clampNum(input.tenureMonths, 1, 120, 0));
  if (tenureMonths < 1) throw new Error('Enter valid loan tenure in months.');

  const interestRatePa = clampNum(input.interestRatePa, 0, 60, 0);
  const frequency: RepaymentFrequency = input.frequency === 'Weekly' ? 'Weekly' : 'Monthly';
  const quote = calculateLoanQuote(financeAmount, 0, interestRatePa, tenureMonths, frequency);

  const safeEmisPaid = Math.max(0, Math.min(quote.totalEmis, Math.floor(Number(input.emisPaid) || 0)));
  const totalCollected = Math.min(quote.totalPayable, safeEmisPaid * quote.emiAmount);
  const remainingBalance =
    safeEmisPaid >= quote.totalEmis ? 0 : Math.max(0, quote.totalPayable - totalCollected);

  const todayIso = getTodayIso();
  const disbDate = /^\d{4}-\d{2}-\d{2}$/.test(input.disbursementDate || '')
    ? input.disbursementDate
    : todayIso;
  const computedNextDue =
    input.nextDueDate && /^\d{4}-\d{2}-\d{2}$/.test(input.nextDueDate)
      ? input.nextDueDate
      : advanceDueDate(disbDate, frequency, safeEmisPaid + 1);

  const status = computeLoanStatus(remainingBalance, computedNextDue);
  const loanId = makeSafeId('loan');
  const loanNumber = generateLoanNumber(existingLoans.length);
  const category: VehicleCategory = VALID_CATEGORIES.includes(input.category)
    ? input.category
    : 'Passenger Auto';

  const loan: ThreeWheelerLoan = {
    id: loanId,
    loanNumber,
    firmName: clampStr(input.firmName, 100, DEFAULT_FIRMS[0]),
    borrower: {
      fullName,
      mobile: clampStr(input.mobile, 30, ''),
      address: clampStr(input.address, 240, ''),
      city: clampStr(input.city, 60, ''),
      area: clampStr(input.area, 80, ''),
      pincode: clampStr(input.pincode, 12, ''),
      aadhaarLast4: clampStr(input.aadhaarLast4, 8, ''),
      guarantorName: clampStr(input.guarantorName, 120, ''),
      guarantorMobile: clampStr(input.guarantorMobile, 30, ''),
    },
    vehicle: {
      category,
      make: clampStr(input.make, 60, 'Bajaj'),
      model: clampStr(input.model, 80, '3-Wheeler'),
      fuelType: VALID_FUELS.includes(input.fuelType) ? input.fuelType : 'CNG',
      year: Math.round(clampNum(input.year, 1995, 2040, new Date().getFullYear())),
      rtoNumber: rtoUpper,
      chassisLast6: '',
      onRoadPrice: financeAmount,
      downPayment: 0,
      hypothecationStatus: status === 'Closed' ? 'NOC Issued' : 'HP Active',
      insuranceValidTill: '',
      imageUrl: CATEGORY_IMG[category],
    },
    principalAmount: quote.sanctionedPrincipal,
    interestType: 'Simple Interest',
    interestRatePa,
    tenureMonths,
    frequency,
    emiAmount: quote.emiAmount,
    totalPayable: quote.totalPayable,
    totalInterest: quote.totalInterest,
    remainingBalance,
    totalCollected,
    emisPaid: safeEmisPaid,
    totalEmis: quote.totalEmis,
    lateFeeDue: roundINR(clampNum(input.lateFeeDue, 0, 1000000, 0)),
    disbursementDate: disbDate,
    nextDueDate: computedNextDue,
    lastPaymentDate: safeEmisPaid > 0 ? `${advanceDueDate(disbDate, frequency, safeEmisPaid)}T12:00:00.000Z` : '',
    status,
    fieldAgent: clampStr(input.fieldAgent, 80, 'Srikanth Dhoot'),
    registerPageNo: clampStr(input.registerPageNo, 60, ''),
    documents: [],
  };

  const backdatedCols = buildMissingBackdatedCollectionsForLoan(loan, [], todayIso);
  if (backdatedCols.length > 0) {
    loan.lastPaymentDate = backdatedCols[backdatedCols.length - 1].date;
  }

  try {
    await setDoc(doc(db, 'users', uid, 'loans', loan.id), sanitizeLoanForCreate(uid, loan));
    await runWithConcurrency(backdatedCols, 6, async (col) => {
      await setDoc(
        doc(db, 'users', uid, 'collections', col.id),
        sanitizeCollectionForCreate(uid, col),
      );
    });
    return loan;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/loans/${loan.id}`);
  }
}

export async function cloudUpdateLoan(
  uid: string,
  loan: ThreeWheelerLoan,
  existingLoans: ThreeWheelerLoan[],
  loanCollections: CollectionRecord[],
  patch: {
    fullName: string;
    mobile: string;
    address: string;
    city: string;
    area: string;
    pincode: string;
    aadhaarLast4: string;
    guarantorName: string;
    guarantorMobile: string;
    rtoNumber: string;
    make: string;
    model: string;
    fuelType: FuelType;
    chassisLast6: string;
    insuranceValidTill: string;
    hypothecationStatus: 'HP Active' | 'NOC Issued';
    firmName: string;
    fieldAgent: string;
    registerPageNo: string;
    nextDueDate?: string;
  },
): Promise<void> {
  if (loan.status === 'Closed' && loan.refinancedToLoanId) {
    throw new Error('This loan was closed via Refinance / Top-Up and is locked for audit safety.');
  }

  const nextRto = normalizeRtoKey(clampStr(patch.rtoNumber, 30));
  const nextRtoKey = nextRto;
  if (nextRtoKey.length >= 4 && loan.status !== 'Closed') {
    const dup = existingLoans.find(
      (l) =>
        l.id !== loan.id &&
        l.status !== 'Closed' &&
        normalizeRtoKey(l.vehicle.rtoNumber) === nextRtoKey,
    );
    if (dup) {
      throw new Error(`Another active loan (${dup.loanNumber}) already uses RTO ${dup.vehicle.rtoNumber}.`);
    }
  }

  const nextBorrower = sanitizeBorrower({
    fullName: patch.fullName,
    mobile: patch.mobile,
    address: patch.address,
    city: patch.city,
    area: patch.area,
    pincode: patch.pincode,
    aadhaarLast4: patch.aadhaarLast4,
    guarantorName: patch.guarantorName,
    guarantorMobile: patch.guarantorMobile,
  });

  const nextVehicle = sanitizeVehicle({
    ...loan.vehicle,
    rtoNumber: nextRto,
    make: patch.make || loan.vehicle.make,
    model: patch.model || loan.vehicle.model,
    fuelType: patch.fuelType,
    chassisLast6: patch.chassisLast6,
    insuranceValidTill: patch.insuranceValidTill,
    hypothecationStatus: patch.hypothecationStatus,
  });

  const nextFirm = clampStr(patch.firmName, 100, loan.firmName);
  const nextDue =
    loan.status !== 'Closed' && patch.nextDueDate && /^\d{4}-\d{2}-\d{2}$/.test(patch.nextDueDate)
      ? patch.nextDueDate
      : loan.nextDueDate;
  const nextStatus =
    loan.status === 'Closed' ? 'Closed' : computeLoanStatus(loan.remainingBalance, nextDue);

  try {
    await updateDoc(doc(db, 'users', uid, 'loans', loan.id), {
      firmName: nextFirm,
      borrower: nextBorrower,
      vehicle: nextVehicle,
      fieldAgent: clampStr(patch.fieldAgent, 80, loan.fieldAgent),
      registerPageNo: clampStr(patch.registerPageNo, 60, ''),
      nextDueDate: nextDue,
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });

    const needsCollectionSync =
      nextFirm !== loan.firmName ||
      nextBorrower.fullName !== loan.borrower.fullName ||
      nextVehicle.rtoNumber !== loan.vehicle.rtoNumber;

    if (needsCollectionSync) {
      await runWithConcurrency(loanCollections, 6, async (col) => {
        const ref = doc(db, 'users', uid, 'collections', col.id);
        const snap = await getDoc(ref);
        if (snap.exists()) {
          await updateDoc(ref, {
            firmName: nextFirm,
            borrowerName: nextBorrower.fullName,
            rtoNumber: nextVehicle.rtoNumber,
            updatedAt: serverTimestamp(),
          });
        }
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/loans/${loan.id}`);
  }
}

export async function cloudStripSpacesFromAllRtoNumbers(
  uid: string,
  loans: ThreeWheelerLoan[],
  collections: CollectionRecord[],
): Promise<{ updatedLoans: number; updatedCollections: number }> {
  const loansToClean = loans.filter((loan) => {
    if (loan.status === 'Closed' && loan.refinancedToLoanId) return false;
    const clean = normalizeRtoKey(loan.vehicle.rtoNumber);
    return Boolean(clean) && clean !== loan.vehicle.rtoNumber;
  });

  const colsToClean = collections.filter((col) => {
    const clean = normalizeRtoKey(col.rtoNumber);
    return Boolean(clean) && clean !== col.rtoNumber;
  });

  let updatedLoans = 0;
  let updatedCollections = 0;

  try {
    await runWithConcurrency(loansToClean, 6, async (loan) => {
      const cleanRto = normalizeRtoKey(loan.vehicle.rtoNumber);
      await updateDoc(doc(db, 'users', uid, 'loans', loan.id), {
        vehicle: sanitizeVehicle({
          ...loan.vehicle,
          rtoNumber: cleanRto,
        }),
        updatedAt: serverTimestamp(),
      });
      updatedLoans += 1;
    });

    await runWithConcurrency(colsToClean, 6, async (col) => {
      const ref = doc(db, 'users', uid, 'collections', col.id);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        await updateDoc(ref, {
          rtoNumber: normalizeRtoKey(col.rtoNumber),
          updatedAt: serverTimestamp(),
        });
        updatedCollections += 1;
      }
    });

    return { updatedLoans, updatedCollections };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/loans`);
  }
}

// ==================== EMI COLLECTION, EDIT & VOID ====================

export async function cloudCollectEmi(
  uid: string,
  loan: ThreeWheelerLoan,
  payload: {
    kind: PaymentKind;
    mode: CollectionMode;
    amount: number;
    referenceId?: string;
    collectedBy?: string;
    waiveLateFee?: boolean;
    note?: string;
    paymentDate?: string;
  },
): Promise<{ collection: CollectionRecord; loan: ThreeWheelerLoan }> {
  if (loan.status === 'Closed') {
    throw new Error('This loan account is already closed.');
  }
  const amount = roundINR(clampNum(payload.amount, 1, 10000000, 0));
  if (amount <= 0) throw new Error('Enter a payment amount greater than ₹0.');

  const kind: PaymentKind = VALID_KINDS.includes(payload.kind) ? payload.kind : 'Regular EMI';
  const mode: CollectionMode = VALID_MODES.includes(payload.mode) ? payload.mode : 'Cash';
  const waiveLateFee = Boolean(payload.waiveLateFee);
  const effectiveLateFeeDue = waiveLateFee ? 0 : Math.max(0, loan.lateFeeDue);

  let lateFeePaid = 0;
  let balanceReduction = 0;
  let newRemaining = loan.remainingBalance;
  let newEmisPaid = loan.emisPaid;
  let newNextDueDate = loan.nextDueDate;
  let newLateFeeDue = waiveLateFee ? 0 : loan.lateFeeDue;

  if (kind === 'Foreclosure') {
    lateFeePaid = Math.min(amount, effectiveLateFeeDue);
    balanceReduction = loan.remainingBalance;
    newRemaining = 0;
    newEmisPaid = loan.totalEmis;
    newLateFeeDue = 0;
  } else {
    lateFeePaid =
      effectiveLateFeeDue > 0 && (kind === 'Overdue + Late Fee' || amount > loan.emiAmount)
        ? Math.min(amount, effectiveLateFeeDue)
        : 0;
    const towardSchedule = Math.max(0, amount - lateFeePaid);
    balanceReduction = Math.min(loan.remainingBalance, towardSchedule);
    newRemaining = Math.max(0, loan.remainingBalance - balanceReduction);
    newLateFeeDue = Math.max(0, effectiveLateFeeDue - lateFeePaid);

    const scheduledPaidBefore = Math.max(0, roundINR(loan.totalPayable - loan.remainingBalance));
    const excessBefore =
      loan.emiAmount > 0
        ? Math.max(0, scheduledPaidBefore - loan.emisPaid * loan.emiAmount)
        : 0;
    const emisCleared =
      loan.emiAmount > 0
        ? Math.floor((excessBefore + balanceReduction) / loan.emiAmount)
        : 0;

    if (newRemaining <= 0) {
      newEmisPaid = loan.totalEmis;
    } else if (emisCleared > 0) {
      newEmisPaid = Math.min(loan.totalEmis, loan.emisPaid + emisCleared);
      newNextDueDate = advanceDueDate(loan.nextDueDate, loan.frequency, emisCleared);
    }
  }

  const interestRatio = loan.totalPayable > 0 ? loan.totalInterest / loan.totalPayable : 0;
  const appliedCash = Math.max(0, amount - lateFeePaid);
  const interestComponent = Math.min(appliedCash, roundINR(appliedCash * interestRatio));
  const principalComponent = Math.max(0, appliedCash - interestComponent);

  const todayIso = getTodayIso();
  const payDay =
    payload.paymentDate && /^\d{4}-\d{2}-\d{2}$/.test(payload.paymentDate)
      ? payload.paymentDate
      : todayIso;
  const isoTimestamp =
    payDay === todayIso ? new Date().toISOString() : `${payDay}T12:00:00.000Z`;

  const receiptNumber = generateReceiptNumber('RF');
  const referenceId =
    clampStr(payload.referenceId, 64) ||
    `${mode === 'Cash' ? 'CASH' : mode === 'UPI' ? 'UPI' : 'REF'}/${receiptNumber.slice(-6)}`;

  const scheduledPaidBeforeRecord = Math.max(0, roundINR(loan.totalPayable - loan.remainingBalance));
  const catchupSteps =
    loan.emiAmount > 0
      ? Math.max(
          0,
          Math.floor((scheduledPaidBeforeRecord - loan.emisPaid * loan.emiAmount) / loan.emiAmount),
        )
      : 0;
  const recordDueDate =
    catchupSteps > 0
      ? advanceDueDate(loan.nextDueDate, loan.frequency, catchupSteps)
      : loan.nextDueDate;

  const record: CollectionRecord = {
    id: makeSafeId('col'),
    receiptNumber,
    loanId: loan.id,
    loanNumber: loan.loanNumber,
    firmName: loan.firmName,
    borrowerName: loan.borrower.fullName,
    rtoNumber: loan.vehicle.rtoNumber,
    date: isoTimestamp,
    dueDate: recordDueDate,
    kind,
    mode,
    totalAmount: amount,
    principalComponent,
    interestComponent,
    lateFeePaid,
    balanceAfter: newRemaining,
    referenceId,
    collectedBy: clampStr(payload.collectedBy, 80, loan.fieldAgent || 'Office Counter'),
    note: clampStr(payload.note, 200, ''),
  };

  const newStatus = computeLoanStatus(newRemaining, newNextDueDate);
  const updatedVehicle = {
    ...loan.vehicle,
    hypothecationStatus: newStatus === 'Closed' ? ('NOC Issued' as const) : loan.vehicle.hypothecationStatus,
  };
  const updatedTotalCollected = roundINR(loan.totalCollected + amount);

  const updatedLoan: ThreeWheelerLoan = {
    ...loan,
    remainingBalance: newRemaining,
    totalCollected: updatedTotalCollected,
    emisPaid: newEmisPaid,
    lateFeeDue: newLateFeeDue,
    nextDueDate: newNextDueDate,
    lastPaymentDate: isoTimestamp,
    status: newStatus,
    vehicle: updatedVehicle,
  };

  const writer = new ChunkedBatchWriter(2);
  try {
    await writer.set(
      doc(db, 'users', uid, 'collections', record.id),
      sanitizeCollectionForCreate(uid, record),
    );
    await writer.update(doc(db, 'users', uid, 'loans', loan.id), {
      remainingBalance: newRemaining,
      totalCollected: updatedTotalCollected,
      emisPaid: newEmisPaid,
      lateFeeDue: newLateFeeDue,
      nextDueDate: newNextDueDate,
      lastPaymentDate: isoTimestamp,
      status: newStatus,
      vehicle: sanitizeVehicle(updatedVehicle),
      updatedAt: serverTimestamp(),
    });
    await writer.flush();
    return { collection: record, loan: updatedLoan };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/collections/${record.id}`);
  }
}

export async function cloudEditCollection(
  uid: string,
  loan: ThreeWheelerLoan,
  existingRecord: CollectionRecord,
  payload: {
    paymentDate: string;
    dueDate: string;
    totalAmount: number;
    lateFeePaid: number;
    mode: CollectionMode;
    referenceId: string;
    collectedBy: string;
    note: string;
  },
): Promise<CollectionRecord> {
  if (loan.status === 'Closed' && loan.refinancedToLoanId) {
    throw new Error('Receipts on a refinanced-closed loan cannot be edited.');
  }
  const newAmount = roundINR(clampNum(payload.totalAmount, 1, 10000000, 0));
  if (newAmount <= 0) throw new Error('Amount must be greater than ₹0.');
  const newLateFee = roundINR(clampNum(payload.lateFeePaid, 0, Math.min(newAmount, 1000000), 0));

  const oldLateFee = existingRecord.lateFeePaid || 0;
  const lateFeeDiff = newLateFee - oldLateFee;
  const newLateFeeDue = Math.max(0, roundINR(loan.lateFeeDue - lateFeeDiff));

  const oldNetApplied = Math.max(0, existingRecord.totalAmount - oldLateFee);
  const newNetApplied = Math.max(0, newAmount - newLateFee);
  const netDiff = newNetApplied - oldNetApplied;
  const grossDiff = newAmount - existingRecord.totalAmount;

  const interestRatio = loan.totalPayable > 0 ? loan.totalInterest / loan.totalPayable : 0;
  const interestComponent = Math.min(newNetApplied, roundINR(newNetApplied * interestRatio));
  const principalComponent = Math.max(0, newNetApplied - interestComponent);

  const newRemaining = Math.max(0, roundINR(loan.remainingBalance - netDiff));
  const newTotalCollected = Math.max(0, roundINR(loan.totalCollected + grossDiff));

  let newEmisPaid = loan.emisPaid;
  let newNextDueDate = loan.nextDueDate;
  if (netDiff !== 0) {
    if (newRemaining <= 0) {
      newEmisPaid = loan.totalEmis;
    } else if (loan.emiAmount > 0) {
      const scheduledPaidBefore = Math.max(0, roundINR(loan.totalPayable - loan.remainingBalance));
      const scheduledPaidAfter = Math.max(0, roundINR(loan.totalPayable - newRemaining));
      const beforeEmis = Math.min(loan.totalEmis, Math.floor(scheduledPaidBefore / loan.emiAmount));
      const afterEmis = Math.min(loan.totalEmis, Math.floor(scheduledPaidAfter / loan.emiAmount));

      if (loan.remainingBalance <= 0) {
        newEmisPaid = Math.min(Math.max(0, loan.totalEmis - 1), afterEmis);
        const stepFromLastEmi = newEmisPaid - (loan.totalEmis - 1);
        if (stepFromLastEmi !== 0) {
          newNextDueDate = advanceDueDate(loan.nextDueDate, loan.frequency, stepFromLastEmi);
        }
      } else if (netDiff > 0) {
        newEmisPaid = Math.max(loan.emisPaid, afterEmis);
        const step = newEmisPaid - loan.emisPaid;
        if (step > 0) {
          newNextDueDate = advanceDueDate(loan.nextDueDate, loan.frequency, step);
        }
      } else {
        const delta = afterEmis - beforeEmis;
        newEmisPaid = Math.max(0, Math.min(loan.totalEmis, loan.emisPaid + delta));
        const step = newEmisPaid - loan.emisPaid;
        if (step !== 0) {
          newNextDueDate = advanceDueDate(loan.nextDueDate, loan.frequency, step);
        }
      }
    }
  }
  const newStatus = computeLoanStatus(newRemaining, newNextDueDate);

  const payDay = /^\d{4}-\d{2}-\d{2}$/.test(payload.paymentDate)
    ? payload.paymentDate
    : existingRecord.date.slice(0, 10);
  const nextDateIso = `${payDay}T12:00:00.000Z`;
  const nextDue = /^\d{4}-\d{2}-\d{2}$/.test(payload.dueDate)
    ? payload.dueDate
    : existingRecord.dueDate || '';
  const nextMode: CollectionMode = VALID_MODES.includes(payload.mode) ? payload.mode : 'Cash';
  const nextRef = clampStr(payload.referenceId, 64, existingRecord.referenceId || 'REF');
  const nextCollectedBy = clampStr(payload.collectedBy, 80, loan.fieldAgent || 'Office Counter');
  const nextNote = clampStr(payload.note, 200, '');
  const nextBalanceAfter = Math.max(0, roundINR(existingRecord.balanceAfter - netDiff));

  const updatedRecord: CollectionRecord = {
    ...existingRecord,
    date: nextDateIso,
    dueDate: nextDue,
    mode: nextMode,
    totalAmount: newAmount,
    principalComponent,
    interestComponent,
    lateFeePaid: newLateFee,
    balanceAfter: nextBalanceAfter,
    referenceId: nextRef,
    collectedBy: nextCollectedBy,
    note: nextNote,
  };

  const colRef = doc(db, 'users', uid, 'collections', existingRecord.id);
  const writer = new ChunkedBatchWriter(2);
  try {
    const existingSnap = await getDoc(colRef);
    if (existingSnap.exists()) {
      await writer.update(colRef, {
        date: nextDateIso,
        dueDate: nextDue,
        mode: nextMode,
        totalAmount: newAmount,
        principalComponent,
        interestComponent,
        lateFeePaid: newLateFee,
        balanceAfter: nextBalanceAfter,
        referenceId: nextRef,
        collectedBy: nextCollectedBy,
        note: nextNote,
        updatedAt: serverTimestamp(),
      });
    } else {
      // Back-dated virtual record being customized for the first time -> persist it!
      await writer.set(colRef, sanitizeCollectionForCreate(uid, updatedRecord));
    }

    const updatedVehicle = {
      ...loan.vehicle,
      hypothecationStatus: newStatus === 'Closed' ? ('NOC Issued' as const) : ('HP Active' as const),
    };
    await writer.update(doc(db, 'users', uid, 'loans', loan.id), {
      remainingBalance: newRemaining,
      totalCollected: newTotalCollected,
      emisPaid: newEmisPaid,
      lateFeeDue: newLateFeeDue,
      nextDueDate: newNextDueDate,
      lastPaymentDate: loan.lastPaymentDate || nextDateIso,
      status: newStatus,
      vehicle: sanitizeVehicle(updatedVehicle),
      updatedAt: serverTimestamp(),
    });
    await writer.flush();
    return updatedRecord;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/collections/${existingRecord.id}`);
  }
}

export async function cloudCreateHistoricalReceipt(
  uid: string,
  loan: ThreeWheelerLoan,
  payload: {
    installmentNo?: number;
    paymentDate: string;
    dueDate: string;
    totalAmount: number;
    lateFeePaid: number;
    mode: CollectionMode;
    referenceId: string;
    collectedBy: string;
    note: string;
  },
): Promise<CollectionRecord> {
  const instNo = Math.max(1, Math.floor(Number(payload.installmentNo) || 1));
  const amount = roundINR(clampNum(payload.totalAmount, 1, 10000000, loan.emiAmount || 1));
  const lateFeePaid = roundINR(clampNum(payload.lateFeePaid, 0, Math.min(amount, 1000000), 0));
  const applied = Math.max(0, amount - lateFeePaid);
  const interestRatio = loan.totalPayable > 0 ? loan.totalInterest / loan.totalPayable : 0;
  const interestComponent = Math.min(applied, roundINR(applied * interestRatio));
  const principalComponent = Math.max(0, applied - interestComponent);

  const shortCode = loan.loanNumber.replace(/[^A-Z0-9]/gi, '').slice(-5) || loan.id.slice(-5);
  const recId = sanitizeExistingId(`col-hist-${loan.id}-e${instNo}`, 'col-hist');
  const payDay = /^\d{4}-\d{2}-\d{2}$/.test(payload.paymentDate)
    ? payload.paymentDate
    : getTodayIso();

  const colRef = doc(db, 'users', uid, 'collections', recId);
  const writer = new ChunkedBatchWriter(2);
  try {
    const existingSnap = await getDoc(colRef);
    const prevData = existingSnap.exists() ? existingSnap.data() : null;
    const prevTotal = prevData ? Number(prevData.totalAmount ?? loan.emiAmount) : loan.emiAmount;
    const prevLateFee = prevData ? Number(prevData.lateFeePaid ?? 0) : 0;
    const prevApplied = Math.max(0, prevTotal - prevLateFee);

    const amountDiff = applied - prevApplied;
    const grossDiff = amount - prevTotal;
    const lateFeeDiff = lateFeePaid - prevLateFee;
    const newRemaining = Math.max(0, roundINR(loan.remainingBalance - amountDiff));
    const newTotalCollected = Math.max(0, roundINR(loan.totalCollected + grossDiff));
    const newLateFeeDue = Math.max(0, roundINR(loan.lateFeeDue - lateFeeDiff));

    let newEmisPaid = loan.emisPaid;
    let newNextDueDate = loan.nextDueDate;
    if (amountDiff !== 0) {
      if (newRemaining <= 0) {
        newEmisPaid = loan.totalEmis;
      } else if (loan.emiAmount > 0) {
        const scheduledPaidBefore = Math.max(0, roundINR(loan.totalPayable - loan.remainingBalance));
        const scheduledPaidAfter = Math.max(0, roundINR(loan.totalPayable - newRemaining));
        const beforeEmis = Math.min(loan.totalEmis, Math.floor(scheduledPaidBefore / loan.emiAmount));
        const afterEmis = Math.min(loan.totalEmis, Math.floor(scheduledPaidAfter / loan.emiAmount));

        if (loan.remainingBalance <= 0) {
          newEmisPaid = Math.min(Math.max(0, loan.totalEmis - 1), afterEmis);
          const stepFromLastEmi = newEmisPaid - (loan.totalEmis - 1);
          if (stepFromLastEmi !== 0) {
            newNextDueDate = advanceDueDate(loan.nextDueDate, loan.frequency, stepFromLastEmi);
          }
        } else if (amountDiff > 0) {
          newEmisPaid = Math.max(loan.emisPaid, afterEmis);
          const step = newEmisPaid - loan.emisPaid;
          if (step > 0) {
            newNextDueDate = advanceDueDate(loan.nextDueDate, loan.frequency, step);
          }
        } else {
          const delta = afterEmis - beforeEmis;
          newEmisPaid = Math.max(0, Math.min(loan.totalEmis, loan.emisPaid + delta));
          const step = newEmisPaid - loan.emisPaid;
          if (step !== 0) {
            newNextDueDate = advanceDueDate(loan.nextDueDate, loan.frequency, step);
          }
        }
      }
    }
    const newStatus = computeLoanStatus(newRemaining, newNextDueDate);

    const record: CollectionRecord = {
      id: recId,
      receiptNumber: `RF-${shortCode}-E${String(instNo).padStart(2, '0')}`,
      loanId: loan.id,
      loanNumber: loan.loanNumber,
      firmName: loan.firmName,
      borrowerName: loan.borrower.fullName,
      rtoNumber: loan.vehicle.rtoNumber,
      date: `${payDay}T12:00:00.000Z`,
      dueDate: clampStr(payload.dueDate, 20, ''),
      kind: 'Regular EMI',
      mode: VALID_MODES.includes(payload.mode) ? payload.mode : 'Cash',
      totalAmount: amount,
      principalComponent,
      interestComponent,
      lateFeePaid,
      balanceAfter: Math.max(0, loan.totalPayable - instNo * loan.emiAmount),
      referenceId: clampStr(payload.referenceId, 64, `EMI-${instNo}/${loan.totalEmis}`),
      collectedBy: clampStr(payload.collectedBy, 80, loan.fieldAgent || 'Office Counter'),
      note: clampStr(payload.note, 200, `EMI #${instNo} of ${loan.totalEmis}`),
    };

    if (existingSnap.exists()) {
      await writer.update(colRef, {
        date: record.date,
        dueDate: record.dueDate,
        mode: record.mode,
        totalAmount: record.totalAmount,
        principalComponent: record.principalComponent,
        interestComponent: record.interestComponent,
        lateFeePaid: record.lateFeePaid,
        balanceAfter: record.balanceAfter,
        referenceId: record.referenceId,
        collectedBy: record.collectedBy,
        note: record.note,
        updatedAt: serverTimestamp(),
      });
    } else {
      await writer.set(colRef, sanitizeCollectionForCreate(uid, record));
    }
    if (grossDiff !== 0 || amountDiff !== 0 || lateFeeDiff !== 0) {
      await writer.update(doc(db, 'users', uid, 'loans', loan.id), {
        remainingBalance: newRemaining,
        totalCollected: newTotalCollected,
        emisPaid: newEmisPaid,
        lateFeeDue: newLateFeeDue,
        nextDueDate: newNextDueDate,
        lastPaymentDate: loan.lastPaymentDate || record.date,
        status: newStatus,
        vehicle: sanitizeVehicle({
          ...loan.vehicle,
          hypothecationStatus: newStatus === 'Closed' ? 'NOC Issued' : 'HP Active',
        }),
        updatedAt: serverTimestamp(),
      });
    }
    await writer.flush();
    return record;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/collections/${recId}`);
  }
}

export async function cloudVoidCollection(
  uid: string,
  loan: ThreeWheelerLoan,
  collectionRecord: CollectionRecord,
  allLoanCollections: CollectionRecord[],
  reason?: string,
): Promise<void> {
  if (loan.status === 'Closed' && loan.refinancedToLoanId) {
    throw new Error('Receipts on a refinanced-closed loan cannot be voided.');
  }

  const remainingCols = allLoanCollections
    .filter((c) => c.id !== collectionRecord.id)
    .sort((a, b) => b.date.localeCompare(a.date));

  const newTotalCollected = Math.max(0, roundINR(loan.totalCollected - collectionRecord.totalAmount));
  const newRemaining = computeVoidedRemainingBalance(loan, collectionRecord, remainingCols);
  const newLateFeeDue = roundINR(loan.lateFeeDue + (collectionRecord.lateFeePaid || 0));

  const scheduledPaidBefore = Math.max(0, roundINR(loan.totalPayable - loan.remainingBalance));
  const scheduledPaidAfter = Math.max(0, roundINR(loan.totalPayable - newRemaining));
  const beforeEmis =
    loan.emiAmount > 0 ? Math.min(loan.totalEmis, Math.floor(scheduledPaidBefore / loan.emiAmount)) : loan.emisPaid;
  const afterEmis =
    loan.emiAmount > 0 ? Math.min(loan.totalEmis, Math.floor(scheduledPaidAfter / loan.emiAmount)) : 0;

  let newEmisPaid = loan.emisPaid;
  let newNextDueDate = loan.nextDueDate;

  if (collectionRecord.kind === 'Foreclosure') {
    newEmisPaid = Math.min(Math.max(0, loan.totalEmis - 1), afterEmis);
    const stepFromLastEmi = newEmisPaid - (loan.totalEmis - 1);
    if (stepFromLastEmi !== 0) {
      newNextDueDate = advanceDueDate(loan.nextDueDate, loan.frequency, stepFromLastEmi);
    }
  } else {
    const emisReversed = Math.max(0, beforeEmis - afterEmis);
    if (loan.remainingBalance <= 0 && newRemaining > 0) {
      newEmisPaid = Math.min(Math.max(0, loan.totalEmis - 1), afterEmis);
      const stepFromLastEmi = newEmisPaid - (loan.totalEmis - 1);
      if (stepFromLastEmi !== 0) {
        newNextDueDate = advanceDueDate(loan.nextDueDate, loan.frequency, stepFromLastEmi);
      }
    } else if (emisReversed > 0) {
      newEmisPaid = Math.max(0, loan.emisPaid - emisReversed);
      newNextDueDate = advanceDueDate(loan.nextDueDate, loan.frequency, -emisReversed);
    }
  }

  const newLastPaymentDate = remainingCols[0]?.date || '';
  const newStatus = computeLoanStatus(newRemaining, newNextDueDate);

  const writer = new ChunkedBatchWriter(2);
  try {
    const colRef = doc(db, 'users', uid, 'collections', collectionRecord.id);
    const snap = await getDoc(colRef);
    if (snap.exists()) {
      await writer.delete(colRef);
    }

    await writer.update(doc(db, 'users', uid, 'loans', loan.id), {
      remainingBalance: newRemaining,
      totalCollected: newTotalCollected,
      emisPaid: newEmisPaid,
      lateFeeDue: newLateFeeDue,
      nextDueDate: newNextDueDate,
      lastPaymentDate: newLastPaymentDate,
      status: newStatus,
      vehicle: sanitizeVehicle({
        ...loan.vehicle,
        hypothecationStatus: newStatus === 'Closed' ? 'NOC Issued' : 'HP Active',
      }),
      updatedAt: serverTimestamp(),
    });
    await writer.flush();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/collections/${collectionRecord.id}`);
  }

  const cleanReason = clampStr(reason, 200, '');
  const auditReason = cleanReason.length >= 3 ? cleanReason : 'Receipt voided by owner';
  const logId = makeSafeId('void');
  try {
    await setDoc(doc(db, 'users', uid, 'voidLogs', logId), {
      id: logId,
      ownerId: uid,
      collectionId: sanitizeExistingId(collectionRecord.id, 'col'),
      receiptNumber: clampStr(collectionRecord.receiptNumber, 40, 'UNKNOWN'),
      loanId: sanitizeExistingId(loan.id, 'loan'),
      loanNumber: clampStr(loan.loanNumber, 40, 'UNKNOWN'),
      borrowerName: clampStr(collectionRecord.borrowerName || loan.borrower.fullName, 120, 'Borrower'),
      firmName: clampStr(collectionRecord.firmName || loan.firmName, 100, DEFAULT_FIRMS[0]),
      totalAmount: Math.max(0, roundINR(collectionRecord.totalAmount)),
      reason: auditReason,
      voidedAt: new Date().toISOString(),
      createdAt: serverTimestamp(),
    });
  } catch (logErr) {
    // Non-blocking so voiding still succeeds if updated firestore.rules aren't deployed yet.
    console.warn('Could not persist void audit log:', logErr);
  }
}

// ==================== REFINANCE / TOP-UP ====================

export async function cloudRefinanceLoan(
  uid: string,
  oldLoan: ThreeWheelerLoan,
  existingLoans: ThreeWheelerLoan[],
  payload: {
    isVehicleUpgrade: boolean;
    firmName: string;
    settlementAmount: number;
    freshTopUpCash: number;
    category: VehicleCategory;
    fuelType: FuelType;
    make: string;
    model: string;
    rtoNumber: string;
    year: number;
    onRoadPrice: number;
    downPayment: number;
    interestRatePa: number;
    tenureMonths: number;
    frequency: RepaymentFrequency;
    fieldAgent: string;
    refinanceDate: string;
    note: string;
  },
): Promise<ThreeWheelerLoan> {
  if (oldLoan.status === 'Closed') {
    throw new Error('This loan is already closed.');
  }

  const settlement = roundINR(clampNum(payload.settlementAmount, 1, 10000000, 0));
  const freshCash = payload.isVehicleUpgrade
    ? 0
    : roundINR(clampNum(payload.freshTopUpCash, 0, 5000000, 0));
  const rate = clampNum(payload.interestRatePa, 0, 60, oldLoan.interestRatePa);
  const tenure = Math.round(clampNum(payload.tenureMonths, 1, 120, 24));
  const freq: RepaymentFrequency = payload.frequency === 'Weekly' ? 'Weekly' : 'Monthly';

  const onRoad = payload.isVehicleUpgrade
    ? roundINR(clampNum(payload.onRoadPrice, 10000, 5000000, 250000))
    : settlement + freshCash;
  const downPay = payload.isVehicleUpgrade
    ? roundINR(clampNum(payload.downPayment, 0, onRoad - 1000, 0))
    : 0;

  const quote = calculateLoanQuote(onRoad, downPay, rate, tenure, freq);
  if (quote.sanctionedPrincipal <= 0) {
    throw new Error('New sanctioned principal must be greater than ₹0.');
  }

  const refDate = /^\d{4}-\d{2}-\d{2}$/.test(payload.refinanceDate)
    ? payload.refinanceDate
    : getTodayIso();
  const refIso = `${refDate}T12:00:00.000Z`;

  const newLoanId = makeSafeId('loan');
  const newLoanNumber = generateLoanNumber(existingLoans.length);
  const nextDue = advanceDueDate(refDate, freq, 1);

  const newCategory: VehicleCategory = payload.isVehicleUpgrade
    ? VALID_CATEGORIES.includes(payload.category)
      ? payload.category
      : oldLoan.vehicle.category
    : oldLoan.vehicle.category;

  const newVehicle: ThreeWheelerLoan['vehicle'] = payload.isVehicleUpgrade
    ? {
        category: newCategory,
        make: clampStr(payload.make, 60, oldLoan.vehicle.make),
        model: clampStr(payload.model, 80, '3-Wheeler'),
        fuelType: VALID_FUELS.includes(payload.fuelType) ? payload.fuelType : oldLoan.vehicle.fuelType,
        year: Math.round(clampNum(payload.year, 1995, 2040, new Date().getFullYear())),
        rtoNumber: normalizeRtoKey(clampStr(payload.rtoNumber, 30, oldLoan.vehicle.rtoNumber)),
        chassisLast6: '',
        onRoadPrice: onRoad,
        downPayment: downPay,
        hypothecationStatus: 'HP Active',
        insuranceValidTill: '',
        imageUrl: CATEGORY_IMG[newCategory],
      }
    : {
        ...oldLoan.vehicle,
        onRoadPrice: quote.sanctionedPrincipal,
        downPayment: 0,
        hypothecationStatus: 'HP Active',
      };

  const newLoan: ThreeWheelerLoan = {
    id: newLoanId,
    loanNumber: newLoanNumber,
    firmName: clampStr(payload.firmName, 100, oldLoan.firmName),
    borrower: { ...oldLoan.borrower },
    vehicle: newVehicle,
    principalAmount: quote.sanctionedPrincipal,
    interestType: 'Simple Interest',
    interestRatePa: rate,
    tenureMonths: tenure,
    frequency: freq,
    emiAmount: quote.emiAmount,
    totalPayable: quote.totalPayable,
    totalInterest: quote.totalInterest,
    remainingBalance: quote.totalPayable,
    totalCollected: 0,
    emisPaid: 0,
    totalEmis: quote.totalEmis,
    lateFeeDue: 0,
    disbursementDate: refDate,
    nextDueDate: nextDue,
    lastPaymentDate: '',
    status: computeLoanStatus(quote.totalPayable, nextDue),
    fieldAgent: clampStr(payload.fieldAgent, 80, oldLoan.fieldAgent || 'Srikanth Dhoot'),
    registerPageNo: '',
    documents: [],
    refinancedFromLoanId: oldLoan.id,
    refinancedFromLoanNumber: oldLoan.loanNumber,
    topUpCashDisbursed: freshCash,
  };

  const fc = computeForeclosureAmount(oldLoan);
  const lateFeePaid = Math.min(settlement, fc.lateFeeDue);
  const appliedCash = Math.max(0, settlement - lateFeePaid);
  const interestRatio = oldLoan.totalPayable > 0 ? oldLoan.totalInterest / oldLoan.totalPayable : 0;
  const interestPart = Math.min(appliedCash, roundINR(appliedCash * interestRatio));
  const principalPart = Math.max(0, appliedCash - interestPart);

  const closureReceipt: CollectionRecord = {
    id: makeSafeId('col'),
    receiptNumber: generateReceiptNumber('RF'),
    loanId: oldLoan.id,
    loanNumber: oldLoan.loanNumber,
    firmName: oldLoan.firmName,
    borrowerName: oldLoan.borrower.fullName,
    rtoNumber: oldLoan.vehicle.rtoNumber,
    date: refIso,
    dueDate: oldLoan.nextDueDate,
    kind: 'Foreclosure',
    mode: 'IMPS / Bank',
    totalAmount: settlement,
    principalComponent: principalPart,
    interestComponent: interestPart,
    lateFeePaid,
    balanceAfter: 0,
    referenceId: `REFIN-${newLoanNumber}`,
    collectedBy: clampStr(payload.fieldAgent, 80, oldLoan.fieldAgent || 'Office Counter'),
    note: clampStr(
      payload.note ||
        `Closed via ${payload.isVehicleUpgrade ? 'Vehicle Upgrade' : 'Cash Top-Up'} into ${newLoanNumber}`,
      200,
    ),
  };

  const writer = new ChunkedBatchWriter(2);
  try {
    await setDoc(doc(db, 'users', uid, 'loans', newLoan.id), sanitizeLoanForCreate(uid, newLoan));
    await writer.set(
      doc(db, 'users', uid, 'collections', closureReceipt.id),
      sanitizeCollectionForCreate(uid, closureReceipt),
    );
    await writer.update(doc(db, 'users', uid, 'loans', oldLoan.id), {
      remainingBalance: 0,
      totalCollected: roundINR(oldLoan.totalCollected + settlement),
      emisPaid: oldLoan.totalEmis,
      lateFeeDue: 0,
      lastPaymentDate: refIso,
      status: 'Closed',
      vehicle: sanitizeVehicle({ ...oldLoan.vehicle, hypothecationStatus: 'NOC Issued' }),
      refinancedToLoanId: newLoan.id,
      refinancedToLoanNumber: newLoan.loanNumber,
      updatedAt: serverTimestamp(),
    });
    await writer.flush();
    return newLoan;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/loans/${oldLoan.id}`);
  }
}

// ==================== BULK IMPORT (EXCEL / REGISTER SCANNER) ====================

export interface BulkImportRowInput {
  firmName?: string;
  fullName: string;
  mobile?: string;
  address?: string;
  city?: string;
  area?: string;
  pincode?: string;
  aadhaarLast4?: string;
  fieldAgent?: string;
  registerPageNo?: string;
  guarantorName?: string;
  guarantorMobile?: string;
  category?: VehicleCategory;
  fuelType?: FuelType;
  make?: string;
  model?: string;
  year?: number;
  rtoNumber?: string;
  principalAmount: number;
  downPayment?: number;
  interestRatePa?: number;
  tenureMonths?: number;
  frequency?: RepaymentFrequency;
  emisPaid?: number;
  disbursementDate?: string;
  nextDueDate?: string;
  lateFeeDue?: number;
}

export async function cloudBulkImportLoans(
  uid: string,
  portfolio: LenderPortfolioState,
  payload: {
    loans: BulkImportRowInput[];
    replaceExisting?: boolean;
    syncFirmsFromFile?: boolean;
  },
): Promise<{ importedCount: number; skippedCount: number; errors: string[] }> {
  const rows = Array.isArray(payload.loans) ? payload.loans : [];
  if (rows.length === 0) throw new Error('No rows to import.');

  const todayIso = getTodayIso();
  const defaultFirm = portfolio.lender.firms[0] || DEFAULT_FIRMS[0];

  try {
    if (payload.replaceExisting) {
      // Delete existing collections and loans first
      const existingColsSnap = await getDocs(
        query(collection(db, 'users', uid, 'collections'), where('ownerId', '==', uid), limit(2000)),
      );
      await runWithConcurrency(existingColsSnap.docs, 10, async (d) => {
        await deleteDoc(d.ref);
      });
      const existingLoansSnap = await getDocs(
        query(collection(db, 'users', uid, 'loans'), where('ownerId', '==', uid), limit(1000)),
      );
      await runWithConcurrency(existingLoansSnap.docs, 10, async (d) => {
        await deleteDoc(d.ref);
      });
    }

    let importedCount = 0;
    let skippedCount = 0;
    const errors: string[] = [];
    const seenFirms = new Set<string>();
    const baseSeq = payload.replaceExisting ? 0 : portfolio.loans.length;

    const createdLoans: { loan: ThreeWheelerLoan; backdated: CollectionRecord[] }[] = [];

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const fullName = clampStr(r.fullName, 120);
      const principal = roundINR(clampNum(r.principalAmount, 0, 5000000, 0));
      if (fullName.length < 2 || principal < 1000) {
        skippedCount += 1;
        errors.push(`Row ${i + 1}: Missing valid borrower name or principal.`);
        continue;
      }

      const firm = clampStr(r.firmName, 100, defaultFirm);
      seenFirms.add(firm);

      const rate = clampNum(r.interestRatePa, 0, 60, 15);
      const tenure = Math.round(clampNum(r.tenureMonths, 1, 120, 24));
      const freq: RepaymentFrequency = r.frequency === 'Weekly' ? 'Weekly' : 'Monthly';
      const downPay = roundINR(clampNum(r.downPayment, 0, 5000000, 0));
      const quote = calculateLoanQuote(principal + downPay, downPay, rate, tenure, freq);

      const safeEmisPaid = Math.max(0, Math.min(quote.totalEmis, Math.floor(Number(r.emisPaid) || 0)));
      const collected = Math.min(quote.totalPayable, safeEmisPaid * quote.emiAmount);
      const remaining =
        safeEmisPaid >= quote.totalEmis ? 0 : Math.max(0, quote.totalPayable - collected);
      const disbDate =
        r.disbursementDate && /^\d{4}-\d{2}-\d{2}$/.test(r.disbursementDate)
          ? r.disbursementDate
          : todayIso;
      const nextDue =
        r.nextDueDate && /^\d{4}-\d{2}-\d{2}$/.test(r.nextDueDate)
          ? r.nextDueDate
          : advanceDueDate(disbDate, freq, safeEmisPaid + 1);
      const status = computeLoanStatus(remaining, nextDue);
      const category: VehicleCategory = VALID_CATEGORIES.includes(r.category as VehicleCategory)
        ? (r.category as VehicleCategory)
        : 'Passenger Auto';
      const loanId = makeSafeId('loan');
      const rto = normalizeRtoKey(clampStr(r.rtoNumber, 30)) || generateAutoRtoFallback(baseSeq + i + 1);

      const loan: ThreeWheelerLoan = {
        id: loanId,
        loanNumber: generateLoanNumber(baseSeq + importedCount),
        firmName: firm,
        borrower: {
          fullName,
          mobile: clampStr(r.mobile, 30, ''),
          address: clampStr(r.address, 240, ''),
          city: clampStr(r.city, 60, ''),
          area: clampStr(r.area, 80, ''),
          pincode: clampStr(r.pincode, 12, ''),
          aadhaarLast4: clampStr(r.aadhaarLast4, 8, ''),
          guarantorName: clampStr(r.guarantorName, 120, ''),
          guarantorMobile: clampStr(r.guarantorMobile, 30, ''),
        },
        vehicle: {
          category,
          make: clampStr(r.make, 60, 'Bajaj'),
          model: clampStr(r.model, 80, '3-Wheeler'),
          fuelType: VALID_FUELS.includes(r.fuelType as FuelType) ? (r.fuelType as FuelType) : 'CNG',
          year: Math.round(clampNum(r.year, 1995, 2040, new Date().getFullYear())),
          rtoNumber: rto,
          chassisLast6: '',
          onRoadPrice: principal + downPay,
          downPayment: downPay,
          hypothecationStatus: status === 'Closed' ? 'NOC Issued' : 'HP Active',
          insuranceValidTill: '',
          imageUrl: CATEGORY_IMG[category],
        },
        principalAmount: quote.sanctionedPrincipal,
        interestType: 'Simple Interest',
        interestRatePa: rate,
        tenureMonths: tenure,
        frequency: freq,
        emiAmount: quote.emiAmount,
        totalPayable: quote.totalPayable,
        totalInterest: quote.totalInterest,
        remainingBalance: remaining,
        totalCollected: collected,
        emisPaid: safeEmisPaid,
        totalEmis: quote.totalEmis,
        lateFeeDue: roundINR(clampNum(r.lateFeeDue, 0, 1000000, 0)),
        disbursementDate: disbDate,
        nextDueDate: nextDue,
        lastPaymentDate: '',
        status,
        fieldAgent: clampStr(r.fieldAgent, 80, 'Srikanth Dhoot'),
        registerPageNo: clampStr(r.registerPageNo, 60, ''),
        documents: [],
      };

      const backdated = buildMissingBackdatedCollectionsForLoan(loan, [], todayIso);
      if (backdated.length > 0) {
        loan.lastPaymentDate = backdated[backdated.length - 1].date;
      }

      createdLoans.push({ loan, backdated });
      importedCount += 1;
    }

    // Write ALL parent loans first (1 doc per request so rules stay well below 1,000 expressions), then child collections
    await runWithConcurrency(createdLoans, 6, async (item) => {
      await setDoc(
        doc(db, 'users', uid, 'loans', item.loan.id),
        sanitizeLoanForCreate(uid, item.loan),
      );
    });

    const allBackdated = createdLoans.flatMap((item) => item.backdated);
    await runWithConcurrency(allBackdated, 6, async (col) => {
      await setDoc(
        doc(db, 'users', uid, 'collections', col.id),
        sanitizeCollectionForCreate(uid, col),
      );
    });

    if (payload.syncFirmsFromFile && seenFirms.size > 0) {
      const mergedFirms = Array.from(new Set([...seenFirms, ...portfolio.lender.firms])).slice(0, 10);
      await updateDoc(doc(db, 'users', uid), {
        firms: mergedFirms,
        updatedAt: serverTimestamp(),
      });
    }

    return { importedCount, skippedCount, errors };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/loans`);
  }
}

// ==================== OFFICE CASHBOOK ====================

export async function cloudCreateCashbookEntry(
  uid: string,
  payload: {
    firmName: string;
    entryType: OfficeCashbookEntryType;
    category: OfficeExpenseCategory;
    mode: CollectionMode;
    amount: number;
    paidToOrFrom: string;
    entryDate: string;
    referenceId?: string;
    note?: string;
  },
): Promise<OfficeCashbookEntry> {
  const amount = roundINR(clampNum(payload.amount, 1, 50000000, 0));
  if (amount <= 0) throw new Error('Enter a valid amount in INR.');
  const party = clampStr(payload.paidToOrFrom, 100);
  if (party.length < 2) throw new Error('Enter who this amount was paid to or received from.');

  const day = /^\d{4}-\d{2}-\d{2}$/.test(payload.entryDate) ? payload.entryDate : getTodayIso();
  const entry: OfficeCashbookEntry = {
    id: makeSafeId('cb'),
    voucherNumber: generateReceiptNumber('CB'),
    date: `${day}T12:00:00.000Z`,
    firmName: clampStr(payload.firmName, 100, DEFAULT_FIRMS[0]),
    entryType: VALID_CASHBOOK_TYPES.includes(payload.entryType) ? payload.entryType : 'Expense',
    category: payload.category || 'Printing, Phone & Misc',
    mode: VALID_MODES.includes(payload.mode) ? payload.mode : 'Cash',
    amount,
    paidToOrFrom: party,
    referenceId: clampStr(payload.referenceId, 64, `CB/${Date.now().toString().slice(-6)}`),
    note: clampStr(payload.note, 200, ''),
  };

  try {
    await setDoc(
      doc(db, 'users', uid, 'cashbook', entry.id),
      sanitizeCashbookForCreate(uid, entry),
    );
    return entry;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/cashbook/${entry.id}`);
  }
}

export async function cloudDeleteCashbookEntry(uid: string, entryId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'cashbook', entryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/cashbook/${entryId}`);
  }
}

// ==================== INVESTORS & PAYOUTS ====================

export async function cloudCreateInvestor(
  uid: string,
  existingCount: number,
  payload: {
    firmName: string;
    investorName: string;
    mobile?: string;
    city?: string;
    relationType: InvestorRelationType;
    principalAmount: number;
    interestRate: number;
    rateUnit: InvestorRateUnit;
    depositDate: string;
    maturityDate?: string;
    notes?: string;
  },
): Promise<InvestorDeposit> {
  const name = clampStr(payload.investorName, 100);
  if (name.length < 2) throw new Error('Enter investor or partner name.');
  const principal = roundINR(clampNum(payload.principalAmount, 100, 100000000, 0));
  if (principal < 100) throw new Error('Enter a valid capital principal amount.');

  const depDate = /^\d{4}-\d{2}-\d{2}$/.test(payload.depositDate)
    ? payload.depositDate
    : getTodayIso();

  const inv: InvestorDeposit = {
    id: makeSafeId('inv'),
    accountNumber: `INV-${new Date().getFullYear()}-${String(existingCount + 1).padStart(3, '0')}`,
    firmName: clampStr(payload.firmName, 100, DEFAULT_FIRMS[0]),
    investorName: name,
    mobile: clampStr(payload.mobile, 30, ''),
    city: clampStr(payload.city, 60, ''),
    relationType: VALID_RELATIONS.includes(payload.relationType) ? payload.relationType : 'Partner',
    principalAmount: principal,
    remainingPrincipal: principal,
    interestRate: clampNum(payload.interestRate, 0, 60, 1),
    rateUnit: payload.rateUnit === 'Per Annum' ? 'Per Annum' : 'Per Month',
    depositDate: depDate,
    maturityDate: clampStr(payload.maturityDate, 20, ''),
    lastInterestPaidDate: depDate,
    totalInterestPaid: 0,
    totalPrincipalReturned: 0,
    status: 'Active',
    notes: clampStr(payload.notes, 200, ''),
  };

  try {
    await setDoc(doc(db, 'users', uid, 'investors', inv.id), sanitizeInvestorForCreate(uid, inv));
    return inv;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/investors/${inv.id}`);
  }
}

export async function cloudRecordInvestorPayout(
  uid: string,
  investor: InvestorDeposit,
  payload: {
    kind: InvestorPayoutKind;
    mode: CollectionMode;
    interestAmount: number;
    principalAmount: number;
    payoutDate: string;
    referenceId?: string;
    note?: string;
  },
): Promise<InvestorPayout> {
  if (investor.status === 'Returned') {
    throw new Error('This investor capital account is already closed.');
  }
  const kind: InvestorPayoutKind = VALID_PAYOUT_KINDS.includes(payload.kind)
    ? payload.kind
    : 'Monthly Interest';
  const interestPaid = roundINR(clampNum(payload.interestAmount, 0, 100000000, 0));
  const rawPrincipal =
    kind === 'Full Return'
      ? investor.remainingPrincipal
      : kind === 'Monthly Interest'
        ? 0
        : roundINR(clampNum(payload.principalAmount, 0, investor.remainingPrincipal, 0));
  const principalReturned = Math.min(investor.remainingPrincipal, rawPrincipal);
  const totalAmount = interestPaid + principalReturned;
  if (totalAmount <= 0) {
    throw new Error('Enter an interest or principal payout amount greater than ₹0.');
  }

  const nextRemaining = Math.max(0, investor.remainingPrincipal - principalReturned);
  const nextStatus = nextRemaining <= 0 ? 'Returned' : 'Active';
  const payDay = /^\d{4}-\d{2}-\d{2}$/.test(payload.payoutDate)
    ? payload.payoutDate
    : getTodayIso();

  const payout: InvestorPayout = {
    id: makeSafeId('invp'),
    voucherNumber: generateReceiptNumber('IP'),
    investorId: investor.id,
    accountNumber: investor.accountNumber,
    firmName: investor.firmName,
    investorName: investor.investorName,
    date: `${payDay}T12:00:00.000Z`,
    kind,
    mode: VALID_MODES.includes(payload.mode) ? payload.mode : 'IMPS / Bank',
    totalAmount,
    principalReturned,
    interestPaid,
    remainingPrincipalAfter: nextRemaining,
    referenceId: clampStr(payload.referenceId, 64, `IP/${Date.now().toString().slice(-6)}`),
    note: clampStr(payload.note, 200, ''),
  };

  const writer = new ChunkedBatchWriter(2);
  try {
    await writer.set(
      doc(db, 'users', uid, 'investorPayouts', payout.id),
      sanitizeInvestorPayoutForCreate(uid, payout),
    );
    await writer.update(doc(db, 'users', uid, 'investors', investor.id), {
      remainingPrincipal: nextRemaining,
      lastInterestPaidDate: interestPaid > 0 ? payDay : investor.lastInterestPaidDate,
      totalInterestPaid: roundINR(investor.totalInterestPaid + interestPaid),
      totalPrincipalReturned: roundINR(investor.totalPrincipalReturned + principalReturned),
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
    await writer.flush();
    return payout;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/investorPayouts/${payout.id}`);
  }
}

export async function cloudUndoInvestorPayout(
  uid: string,
  investor: InvestorDeposit,
  payout: InvestorPayout,
  remainingInvestorPayouts: InvestorPayout[],
): Promise<void> {
  const nextRemaining = Math.min(
    investor.principalAmount,
    roundINR(investor.remainingPrincipal + payout.principalReturned),
  );
  const nextTotalInterest = Math.max(0, roundINR(investor.totalInterestPaid - payout.interestPaid));
  const nextTotalPrincipal = Math.max(
    0,
    roundINR(investor.totalPrincipalReturned - payout.principalReturned),
  );
  const latestInterestPayout = remainingInvestorPayouts
    .filter((p) => p.id !== payout.id && p.interestPaid > 0)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  const nextLastDate = latestInterestPayout
    ? latestInterestPayout.date.slice(0, 10)
    : investor.depositDate;

  const writer = new ChunkedBatchWriter(2);
  try {
    await writer.delete(doc(db, 'users', uid, 'investorPayouts', payout.id));
    await writer.update(doc(db, 'users', uid, 'investors', investor.id), {
      remainingPrincipal: nextRemaining,
      lastInterestPaidDate: nextLastDate,
      totalInterestPaid: nextTotalInterest,
      totalPrincipalReturned: nextTotalPrincipal,
      status: nextRemaining <= 0 ? 'Returned' : 'Active',
      updatedAt: serverTimestamp(),
    });
    await writer.flush();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/investorPayouts/${payout.id}`);
  }
}

// ==================== PRIVATE KYC DOCUMENT VAULT ====================

export function isCloudDocUrl(url: string | undefined): boolean {
  return typeof url === 'string' && url.startsWith(CLOUD_DOC_PREFIX);
}

export function getCloudDocIdFromUrl(url: string): string {
  return url.slice(CLOUD_DOC_PREFIX.length);
}

export function buildCloudDocUrl(docId: string): string {
  return `${CLOUD_DOC_PREFIX}${docId}`;
}

export async function cloudGetLoanDocumentDataUrl(
  uid: string,
  docId: string,
): Promise<string | null> {
  const cacheKey = `${uid}:${docId}`;
  const cached = docDataUrlCache.get(cacheKey);
  if (cached) return cached;

  try {
    const snap = await getDoc(doc(db, 'users', uid, 'documents', docId));
    if (!snap.exists()) return null;
    const dataUrl = String(snap.data().dataUrl || '');
    if (dataUrl) {
      docDataUrlCache.set(cacheKey, dataUrl);
      return dataUrl;
    }
    return null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${uid}/documents/${docId}`);
  }
}

async function shrinkDataUrlIfNeeded(dataUrl: string): Promise<string> {
  if (dataUrl.length <= 740000) return dataUrl;
  if (!dataUrl.startsWith('data:image/')) {
    throw new Error(
      'PDF file is too large for cloud document storage (max ~550 KB). Please compress the PDF or upload a photo.',
    );
  }
  return new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      let scale = 0.8;
      let quality = 0.72;
      let attempt = dataUrl;
      for (let i = 0; i < 6 && attempt.length > 740000; i++) {
        canvas.width = Math.max(320, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(240, Math.round(img.naturalHeight * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) break;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        attempt = canvas.toDataURL('image/jpeg', quality);
        scale *= 0.82;
        quality = Math.max(0.45, quality - 0.08);
      }
      if (attempt.length > 745000) {
        reject(new Error('Image is still too large after compression. Please use a smaller photo.'));
      } else {
        resolve(attempt);
      }
    };
    img.onerror = () => reject(new Error('Could not compress image for cloud upload.'));
    img.src = dataUrl;
  });
}

export async function cloudUploadLoanDocument(
  uid: string,
  loan: ThreeWheelerLoan,
  payload: {
    category: LoanDocumentCategory;
    label: string;
    note?: string;
    dataUrl: string;
    setAsVehicleCover?: boolean;
  },
): Promise<LoanDocument> {
  const existingDocs = loan.documents ?? [];
  if (existingDocs.length >= 20) {
    throw new Error('Maximum 20 documents per loan account reached.');
  }

  const finalDataUrl = await shrinkDataUrlIfNeeded(payload.dataUrl);
  const mimeMatch = /^data:(image\/jpeg|image\/png|image\/webp|application\/pdf);base64,/.exec(
    finalDataUrl,
  );
  if (!mimeMatch) {
    throw new Error('Only JPG, PNG, WebP, and PDF files are supported.');
  }
  const mimeType = mimeMatch[1] as LoanDocument['mimeType'];
  const base64Body = finalDataUrl.slice(mimeMatch[0].length);
  const approxBytes = Math.max(1, Math.min(750000, Math.round((base64Body.length * 3) / 4)));
  const ext =
    mimeType === 'application/pdf'
      ? 'pdf'
      : mimeType === 'image/png'
        ? 'png'
        : mimeType === 'image/webp'
          ? 'webp'
          : 'jpg';

  const docId = makeSafeId('doc');
  const uploadedAt = new Date().toISOString();
  const cleanLabel = clampStr(payload.label, 100, payload.category);
  const cleanNote = clampStr(payload.note, 200, '');
  const fileName = `${docId}.${ext}`;

  const docMeta: LoanDocument = {
    id: docId,
    category: payload.category,
    label: cleanLabel,
    fileName,
    mimeType,
    sizeBytes: approxBytes,
    uploadedAt,
    note: cleanNote,
  };

  const nextDocs = [...existingDocs, docMeta];
  const nextVehicle =
    payload.setAsVehicleCover && mimeType !== 'application/pdf'
      ? { ...loan.vehicle, imageUrl: buildCloudDocUrl(docId) }
      : loan.vehicle;

  const writer = new ChunkedBatchWriter(2);
  try {
    await writer.set(doc(db, 'users', uid, 'documents', docId), {
      id: docId,
      ownerId: uid,
      loanId: loan.id,
      category: payload.category,
      label: cleanLabel,
      fileName,
      mimeType,
      sizeBytes: approxBytes,
      uploadedAt,
      note: cleanNote,
      dataUrl: finalDataUrl,
      createdAt: serverTimestamp(),
    });
    await writer.update(doc(db, 'users', uid, 'loans', loan.id), {
      documents: nextDocs,
      vehicle: sanitizeVehicle(nextVehicle),
      updatedAt: serverTimestamp(),
    });
    await writer.flush();
    docDataUrlCache.set(`${uid}:${docId}`, finalDataUrl);
    return docMeta;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/documents/${docId}`);
  }
}

export async function cloudSetLoanCoverDocument(
  uid: string,
  loan: ThreeWheelerLoan,
  docId: string,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid, 'loans', loan.id), {
      vehicle: sanitizeVehicle({
        ...loan.vehicle,
        imageUrl: buildCloudDocUrl(docId),
      }),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/loans/${loan.id}`);
  }
}

export async function cloudDeleteLoanDocument(
  uid: string,
  loan: ThreeWheelerLoan,
  docId: string,
): Promise<void> {
  const nextDocs = (loan.documents ?? []).filter((d) => d.id !== docId);
  const coverUrl = buildCloudDocUrl(docId);
  const nextVehicle =
    loan.vehicle.imageUrl === coverUrl
      ? { ...loan.vehicle, imageUrl: CATEGORY_IMG[loan.vehicle.category] }
      : loan.vehicle;

  const writer = new ChunkedBatchWriter(2);
  try {
    await writer.delete(doc(db, 'users', uid, 'documents', docId));
    await writer.update(doc(db, 'users', uid, 'loans', loan.id), {
      documents: nextDocs,
      vehicle: sanitizeVehicle(nextVehicle),
      updatedAt: serverTimestamp(),
    });
    await writer.flush();
    docDataUrlCache.delete(`${uid}:${docId}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/documents/${docId}`);
  }
}

// ==================== BACKUP EXPORT & CLOUD RESTORE ====================

export function buildPortableBackupPayload(portfolio: LenderPortfolioState): string {
  return JSON.stringify(
    {
      version: 2,
      exportedAt: new Date().toISOString(),
      source: 'RAMESHWARI FINANCIERS Cloud Edition',
      portfolio: {
        lender: portfolio.lender,
        loans: portfolio.loans,
        collections: portfolio.collections,
        officeCashbook: portfolio.officeCashbook ?? [],
        investors: portfolio.investors ?? [],
        investorPayouts: portfolio.investorPayouts ?? [],
        handLoans: portfolio.handLoans ?? [],
        handLoanPayments: portfolio.handLoanPayments ?? [],
      },
    },
    null,
    2,
  );
}

export async function cloudRestoreBackupJson(
  uid: string,
  rawPayload: Record<string, unknown>,
): Promise<{ loans: number; collections: number; handLoans: number; handLoanPayments: number }> {
  const p = (
    rawPayload?.portfolio && typeof rawPayload.portfolio === 'object'
      ? rawPayload.portfolio
      : rawPayload
  ) as Partial<LenderPortfolioState>;

  if (!p?.lender || !Array.isArray(p.loans) || !Array.isArray(p.collections)) {
    throw new Error('Invalid backup JSON file.');
  }

  let activePath = `users/${uid}`;
  let activeOp: OperationType = OperationType.WRITE;

  const allocUniqueId = (raw: unknown, prefix: string, used: Set<string>): string => {
    let candidate = sanitizeExistingId(raw, prefix);
    while (used.has(candidate)) {
      candidate = makeSafeId(prefix);
    }
    used.add(candidate);
    return candidate;
  };

  try {
    // 1. Delete existing child collections first, then parent collections (per-doc so rules never exceed 1,000 expressions).
    // Note: immutable voidLogs are intentionally preserved for audit integrity.
    activeOp = OperationType.DELETE;
    for (const sub of [
      'collections',
      'handLoanPayments',
      'investorPayouts',
      'cashbook',
      'documents',
      'handLoans',
      'loans',
      'investors',
    ] as const) {
      activePath = `users/${uid}/${sub}`;
      const snap = await getDocs(
        query(collection(db, 'users', uid, sub), where('ownerId', '==', uid), limit(2000)),
      );
      await runWithConcurrency(snap.docs, 10, async (d) => {
        await deleteDoc(d.ref);
      });
    }

    // 2. Update office profile & firms
    activeOp = OperationType.UPDATE;
    activePath = `users/${uid}`;
    const firms =
      Array.isArray(p.lender.firms) && p.lender.firms.length > 0
        ? p.lender.firms.map((f) => clampStr(f, 100)).filter(Boolean).slice(0, 10)
        : [...DEFAULT_FIRMS];
    await updateDoc(doc(db, 'users', uid), {
      businessName: clampStr(p.lender.businessName, 120, DEFAULT_BUSINESS_NAME),
      branchCity: clampStr(p.lender.branchCity, 80, ''),
      supportPhone: clampStr(p.lender.supportPhone, 30, ''),
      upiHandle: clampStr(p.lender.upiHandle, 80, ''),
      registrationNo: clampStr(p.lender.registrationNo, 80, ''),
      firms: firms.length > 0 ? firms : [...DEFAULT_FIRMS],
      updatedAt: serverTimestamp(),
    });

    // 3a. Write parent loans (1 doc per request -> stays well under Firestore's 1,000-expression cap)
    activeOp = OperationType.CREATE;
    activePath = `users/${uid}/loans`;
    const loanIdMap = new Map<string, string>();
    const usedLoanIds = new Set<string>();
    const preparedLoans: { safeId: string; payload: Record<string, unknown> }[] = [];
    for (const rawLoan of p.loans) {
      if (!rawLoan || typeof rawLoan !== 'object') continue;
      const safeId = allocUniqueId(rawLoan.id, 'loan', usedLoanIds);
      if (typeof rawLoan.id === 'string' && rawLoan.id) {
        loanIdMap.set(rawLoan.id, safeId);
      }
      const loanToSave: ThreeWheelerLoan = {
        ...rawLoan,
        id: safeId,
        documents: [],
      };
      preparedLoans.push({
        safeId,
        payload: sanitizeLoanForCreate(uid, loanToSave),
      });
    }
    await runWithConcurrency(preparedLoans, 4, async ({ safeId, payload }) => {
      try {
        await setDoc(doc(db, 'users', uid, 'loans', safeId), payload);
      } catch (docErr) {
        handleFirestoreError(docErr, OperationType.CREATE, `users/${uid}/loans/${safeId}`);
      }
    });

    // 3b. Write parent investors
    activePath = `users/${uid}/investors`;
    const investorIdMap = new Map<string, string>();
    const usedInvestorIds = new Set<string>();
    const preparedInvestors: { safeId: string; payload: Record<string, unknown> }[] = [];
    for (const rawInv of p.investors ?? []) {
      if (!rawInv || typeof rawInv !== 'object') continue;
      const safeId = allocUniqueId(rawInv.id, 'inv', usedInvestorIds);
      if (typeof rawInv.id === 'string' && rawInv.id) {
        investorIdMap.set(rawInv.id, safeId);
      }
      preparedInvestors.push({
        safeId,
        payload: sanitizeInvestorForCreate(uid, { ...rawInv, id: safeId }),
      });
    }
    await runWithConcurrency(preparedInvestors, 4, async ({ safeId, payload }) => {
      try {
        await setDoc(doc(db, 'users', uid, 'investors', safeId), payload);
      } catch (docErr) {
        handleFirestoreError(docErr, OperationType.CREATE, `users/${uid}/investors/${safeId}`);
      }
    });

    // 4a. Write collections
    activePath = `users/${uid}/collections`;
    const usedCollectionIds = new Set<string>();
    const preparedCollections: { safeId: string; payload: Record<string, unknown> }[] = [];
    for (const rawCol of p.collections) {
      if (!rawCol || typeof rawCol !== 'object') continue;
      const mappedLoanId = loanIdMap.get(rawCol.loanId);
      if (!mappedLoanId) continue;
      const safeColId = allocUniqueId(rawCol.id, 'col', usedCollectionIds);
      preparedCollections.push({
        safeId: safeColId,
        payload: sanitizeCollectionForCreate(uid, { ...rawCol, id: safeColId, loanId: mappedLoanId }),
      });
    }
    await runWithConcurrency(preparedCollections, 4, async ({ safeId, payload }) => {
      try {
        await setDoc(doc(db, 'users', uid, 'collections', safeId), payload);
      } catch (docErr) {
        handleFirestoreError(docErr, OperationType.CREATE, `users/${uid}/collections/${safeId}`);
      }
    });

    // 4b. Write cashbook entries
    activePath = `users/${uid}/cashbook`;
    const usedCashbookIds = new Set<string>();
    const preparedCashbook: { safeId: string; payload: Record<string, unknown> }[] = [];
    for (const rawCb of p.officeCashbook ?? []) {
      if (!rawCb || typeof rawCb !== 'object') continue;
      const safeId = allocUniqueId(rawCb.id, 'cb', usedCashbookIds);
      preparedCashbook.push({
        safeId,
        payload: sanitizeCashbookForCreate(uid, { ...rawCb, id: safeId }),
      });
    }
    await runWithConcurrency(preparedCashbook, 4, async ({ safeId, payload }) => {
      try {
        await setDoc(doc(db, 'users', uid, 'cashbook', safeId), payload);
      } catch (docErr) {
        handleFirestoreError(docErr, OperationType.CREATE, `users/${uid}/cashbook/${safeId}`);
      }
    });

    // 4c. Write investor payouts
    activePath = `users/${uid}/investorPayouts`;
    const usedPayoutIds = new Set<string>();
    const preparedPayouts: { safeId: string; payload: Record<string, unknown> }[] = [];
    for (const rawPayout of p.investorPayouts ?? []) {
      if (!rawPayout || typeof rawPayout !== 'object') continue;
      const mappedInvId = investorIdMap.get(rawPayout.investorId);
      if (!mappedInvId) continue;
      const safeId = allocUniqueId(rawPayout.id, 'invp', usedPayoutIds);
      preparedPayouts.push({
        safeId,
        payload: sanitizeInvestorPayoutForCreate(uid, {
          ...rawPayout,
          id: safeId,
          investorId: mappedInvId,
        }),
      });
    }
    await runWithConcurrency(preparedPayouts, 4, async ({ safeId, payload }) => {
      try {
        await setDoc(doc(db, 'users', uid, 'investorPayouts', safeId), payload);
      } catch (docErr) {
        handleFirestoreError(docErr, OperationType.CREATE, `users/${uid}/investorPayouts/${safeId}`);
      }
    });

    // 4d. Write parent hand loans
    activePath = `users/${uid}/handLoans`;
    const handLoanIdMap = new Map<string, string>();
    const usedHandLoanIds = new Set<string>();
    const preparedHandLoans: { safeId: string; payload: Record<string, unknown> }[] = [];
    for (const rawHl of p.handLoans ?? []) {
      if (!rawHl || typeof rawHl !== 'object') continue;
      const safeId = allocUniqueId(rawHl.id, 'hl', usedHandLoanIds);
      if (typeof rawHl.id === 'string' && rawHl.id) {
        handLoanIdMap.set(rawHl.id, safeId);
      }
      preparedHandLoans.push({
        safeId,
        payload: sanitizeHandLoanForCreate(uid, { ...rawHl, id: safeId }),
      });
    }
    await runWithConcurrency(preparedHandLoans, 4, async ({ safeId, payload }) => {
      try {
        await setDoc(doc(db, 'users', uid, 'handLoans', safeId), payload);
      } catch (docErr) {
        handleFirestoreError(docErr, OperationType.CREATE, `users/${uid}/handLoans/${safeId}`);
      }
    });

    // 4e. Write child hand loan payments
    activePath = `users/${uid}/handLoanPayments`;
    const usedHandLoanPaymentIds = new Set<string>();
    const preparedHandLoanPayments: { safeId: string; payload: Record<string, unknown> }[] = [];
    for (const rawHlp of p.handLoanPayments ?? []) {
      if (!rawHlp || typeof rawHlp !== 'object') continue;
      const mappedHlId = handLoanIdMap.get(rawHlp.handLoanId);
      if (!mappedHlId) continue;
      const safeId = allocUniqueId(rawHlp.id, 'hlp', usedHandLoanPaymentIds);
      preparedHandLoanPayments.push({
        safeId,
        payload: sanitizeHandLoanPaymentForCreate(uid, {
          ...rawHlp,
          id: safeId,
          handLoanId: mappedHlId,
        }),
      });
    }
    await runWithConcurrency(preparedHandLoanPayments, 4, async ({ safeId, payload }) => {
      try {
        await setDoc(doc(db, 'users', uid, 'handLoanPayments', safeId), payload);
      } catch (docErr) {
        handleFirestoreError(docErr, OperationType.CREATE, `users/${uid}/handLoanPayments/${safeId}`);
      }
    });

    return {
      loans: preparedLoans.length,
      collections: preparedCollections.length,
      handLoans: preparedHandLoans.length,
      handLoanPayments: preparedHandLoanPayments.length,
    };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('{"error":')) {
      throw error;
    }
    handleFirestoreError(error, activeOp, activePath);
  }
}

// ==================== HAND LOANS (SIMPLE INTEREST) ====================

const VALID_HAND_LOAN_KINDS: HandLoanPaymentKind[] = [
  'Interest Only',
  'Principal + Interest',
  'Full Settlement',
];

function sanitizeHandLoanForCreate(uid: string, hl: HandLoan): Record<string, unknown> {
  return {
    id: sanitizeExistingId(hl.id, 'hl'),
    ownerId: uid,
    loanNumber: clampStr(hl.loanNumber, 40, 'HL-001'),
    firmName: clampStr(hl.firmName, 100, DEFAULT_FIRMS[0]),
    borrowerName: clampStr(hl.borrowerName, 120, 'Borrower'),
    mobile: clampStr(hl.mobile, 30, ''),
    city: clampStr(hl.city, 60, ''),
    linkedRtoNumber: clampStr(hl.linkedRtoNumber, 30, '').toUpperCase(),
    referencePerson: clampStr(hl.referencePerson, 120, ''),
    purpose: clampStr(hl.purpose, 140, 'Hand Loan'),
    principalAmount: Math.max(1, roundINR(clampNum(hl.principalAmount, 1, 50000000, 1))),
    remainingPrincipal: Math.max(0, roundINR(clampNum(hl.remainingPrincipal, 0, 50000000, 0))),
    interestRate: clampNum(hl.interestRate, 0, 60, 0),
    rateUnit: hl.rateUnit === 'Per Annum' ? 'Per Annum' : 'Per Month',
    durationMonths: Math.round(clampNum(hl.durationMonths, 1, 120, 6)),
    disbursementDate: clampStr(hl.disbursementDate, 20, getTodayIso()),
    dueDate: clampStr(hl.dueDate, 20, getTodayIso()),
    lastInterestSettledDate: clampStr(
      hl.lastInterestSettledDate,
      20,
      clampStr(hl.disbursementDate, 20, getTodayIso()),
    ),
    totalInterestPaid: Math.max(0, roundINR(clampNum(hl.totalInterestPaid, 0, 100000000, 0))),
    totalPrincipalPaid: Math.max(0, roundINR(clampNum(hl.totalPrincipalPaid, 0, 100000000, 0))),
    status: hl.status === 'Closed' ? 'Closed' : hl.status === 'Overdue' ? 'Overdue' : 'Active',
    notes: clampStr(hl.notes, 240, ''),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function sanitizeHandLoanPaymentForCreate(
  uid: string,
  p: HandLoanPayment,
): Record<string, unknown> {
  return {
    id: sanitizeExistingId(p.id, 'hlp'),
    ownerId: uid,
    receiptNumber: clampStr(p.receiptNumber, 40, 'HL-RCP'),
    handLoanId: sanitizeExistingId(p.handLoanId, 'hl'),
    loanNumber: clampStr(p.loanNumber, 40, 'HL-001'),
    firmName: clampStr(p.firmName, 100, DEFAULT_FIRMS[0]),
    borrowerName: clampStr(p.borrowerName, 120, 'Borrower'),
    date: clampStr(p.date, 40, new Date().toISOString()),
    kind: VALID_HAND_LOAN_KINDS.includes(p.kind) ? p.kind : 'Interest Only',
    mode: VALID_MODES.includes(p.mode) ? p.mode : 'Cash',
    totalAmount: Math.max(1, roundINR(clampNum(p.totalAmount, 1, 100000000, 1))),
    principalPaid: Math.max(0, roundINR(clampNum(p.principalPaid, 0, 100000000, 0))),
    interestPaid: Math.max(0, roundINR(clampNum(p.interestPaid, 0, 100000000, 0))),
    remainingPrincipalAfter: Math.max(0, roundINR(clampNum(p.remainingPrincipalAfter, 0, 100000000, 0))),
    referenceId: clampStr(p.referenceId, 64, ''),
    note: clampStr(p.note, 200, ''),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

export async function cloudCreateHandLoan(
  uid: string,
  existingCount: number,
  input: {
    firmName: string;
    borrowerName: string;
    mobile: string;
    city?: string;
    linkedRtoNumber?: string;
    referencePerson?: string;
    purpose?: string;
    principalAmount: number;
    interestRate: number;
    rateUnit: HandLoanRateUnit;
    durationMonths: number;
    disbursementDate?: string;
    dueDate?: string;
    notes?: string;
  },
): Promise<HandLoan> {
  const borrowerName = clampStr(input.borrowerName, 120);
  if (borrowerName.length < 2) throw new Error('Enter borrower name.');
  const principal = roundINR(clampNum(input.principalAmount, 1, 50000000, 0));
  if (principal < 1) throw new Error('Enter a valid principal amount.');
  const durationMonths = Math.round(clampNum(input.durationMonths, 1, 120, 6));
  const todayIso = getTodayIso();
  const disbDate =
    input.disbursementDate && /^\d{4}-\d{2}-\d{2}$/.test(input.disbursementDate)
      ? input.disbursementDate
      : todayIso;
  const dueDate =
    input.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(input.dueDate)
      ? input.dueDate
      : advanceDueDate(disbDate, 'Monthly', durationMonths);
  const status: HandLoanStatus = getDaysDeltaFromToday(dueDate) < 0 ? 'Overdue' : 'Active';

  const hl: HandLoan = {
    id: makeSafeId('hl'),
    loanNumber: `HL-${new Date().getFullYear()}-${String(existingCount + 1).padStart(3, '0')}${Math.floor(10 + Math.random() * 89)}`,
    firmName: clampStr(input.firmName, 100, DEFAULT_FIRMS[0]),
    borrowerName,
    mobile: clampStr(input.mobile, 30, ''),
    city: clampStr(input.city, 60, ''),
    linkedRtoNumber: clampStr(input.linkedRtoNumber, 30, '').toUpperCase(),
    referencePerson: clampStr(input.referencePerson, 120, ''),
    purpose: clampStr(input.purpose, 140, 'Hand Loan'),
    principalAmount: principal,
    remainingPrincipal: principal,
    interestRate: clampNum(input.interestRate, 0, 60, 2),
    rateUnit: input.rateUnit === 'Per Annum' ? 'Per Annum' : 'Per Month',
    durationMonths,
    disbursementDate: disbDate,
    dueDate,
    lastInterestSettledDate: disbDate,
    totalInterestPaid: 0,
    totalPrincipalPaid: 0,
    status,
    notes: clampStr(input.notes, 240, ''),
  };

  try {
    await setDoc(doc(db, 'users', uid, 'handLoans', hl.id), sanitizeHandLoanForCreate(uid, hl));
    return hl;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/handLoans/${hl.id}`);
  }
}

export async function cloudRecordHandLoanPayment(
  uid: string,
  handLoan: HandLoan,
  payload: {
    kind: HandLoanPaymentKind;
    mode: CollectionMode;
    interestAmount: number;
    principalAmount: number;
    paymentDate?: string;
    referenceId?: string;
    note?: string;
  },
): Promise<HandLoanPayment> {
  if (handLoan.status === 'Closed' || handLoan.remainingPrincipal <= 0) {
    throw new Error('This hand loan is already closed.');
  }
  const kind: HandLoanPaymentKind = VALID_HAND_LOAN_KINDS.includes(payload.kind)
    ? payload.kind
    : 'Interest Only';
  const interestPaid = Math.max(0, roundINR(clampNum(payload.interestAmount, 0, 100000000, 0)));
  const rawPrincipal =
    kind === 'Full Settlement'
      ? handLoan.remainingPrincipal
      : kind === 'Interest Only'
        ? 0
        : roundINR(clampNum(payload.principalAmount, 0, handLoan.remainingPrincipal, 0));
  const principalPaid = Math.min(handLoan.remainingPrincipal, rawPrincipal);
  const totalAmount = interestPaid + principalPaid;
  if (totalAmount <= 0) {
    throw new Error('Enter an interest or principal amount greater than ₹0.');
  }

  const nextRemaining = Math.max(0, handLoan.remainingPrincipal - principalPaid);
  const nextStatus: HandLoanStatus =
    nextRemaining <= 0
      ? 'Closed'
      : getDaysDeltaFromToday(handLoan.dueDate) < 0
        ? 'Overdue'
        : 'Active';
  const payDay =
    payload.paymentDate && /^\d{4}-\d{2}-\d{2}$/.test(payload.paymentDate)
      ? payload.paymentDate
      : getTodayIso();

  const payment: HandLoanPayment = {
    id: makeSafeId('hlp'),
    receiptNumber: generateReceiptNumber('HL'),
    handLoanId: handLoan.id,
    loanNumber: handLoan.loanNumber,
    firmName: handLoan.firmName,
    borrowerName: handLoan.borrowerName,
    date: `${payDay}T12:00:00.000Z`,
    kind,
    mode: VALID_MODES.includes(payload.mode) ? payload.mode : 'Cash',
    totalAmount,
    principalPaid,
    interestPaid,
    remainingPrincipalAfter: nextRemaining,
    referenceId: clampStr(payload.referenceId, 64, `HL/${Date.now().toString().slice(-6)}`),
    note: clampStr(payload.note, 200, ''),
  };

  const writer = new ChunkedBatchWriter(2);
  try {
    await writer.set(
      doc(db, 'users', uid, 'handLoanPayments', payment.id),
      sanitizeHandLoanPaymentForCreate(uid, payment),
    );
    await writer.update(doc(db, 'users', uid, 'handLoans', handLoan.id), {
      remainingPrincipal: nextRemaining,
      lastInterestSettledDate:
        interestPaid > 0 &&
        (!handLoan.lastInterestSettledDate || payDay > handLoan.lastInterestSettledDate)
          ? payDay
          : handLoan.lastInterestSettledDate,
      totalInterestPaid: roundINR(handLoan.totalInterestPaid + interestPaid),
      totalPrincipalPaid: roundINR(handLoan.totalPrincipalPaid + principalPaid),
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
    await writer.flush();
    return payment;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/handLoanPayments/${payment.id}`);
  }
}

export async function cloudVoidHandLoanPayment(
  uid: string,
  handLoan: HandLoan,
  payment: HandLoanPayment,
  allPaymentsForLoan: HandLoanPayment[],
  reason?: string,
): Promise<void> {
  const nextRemaining = Math.min(
    handLoan.principalAmount,
    roundINR(handLoan.remainingPrincipal + payment.principalPaid),
  );
  const nextTotalInterest = Math.max(0, roundINR(handLoan.totalInterestPaid - payment.interestPaid));
  const nextTotalPrincipal = Math.max(
    0,
    roundINR(handLoan.totalPrincipalPaid - payment.principalPaid),
  );
  const latestInterest = allPaymentsForLoan
    .filter((p) => p.id !== payment.id && p.interestPaid > 0)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  const nextLastDate = latestInterest
    ? latestInterest.date.slice(0, 10)
    : handLoan.disbursementDate;
  const nextStatus: HandLoanStatus =
    nextRemaining <= 0
      ? 'Closed'
      : getDaysDeltaFromToday(handLoan.dueDate) < 0
        ? 'Overdue'
        : 'Active';

  const writer = new ChunkedBatchWriter(2);
  try {
    await writer.delete(doc(db, 'users', uid, 'handLoanPayments', payment.id));
    await writer.update(doc(db, 'users', uid, 'handLoans', handLoan.id), {
      remainingPrincipal: nextRemaining,
      lastInterestSettledDate: nextLastDate,
      totalInterestPaid: nextTotalInterest,
      totalPrincipalPaid: nextTotalPrincipal,
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
    await writer.flush();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/handLoanPayments/${payment.id}`);
  }

  const cleanReason = clampStr(reason, 200, '');
  const auditReason = cleanReason.length >= 3 ? cleanReason : 'Hand loan payment voided by owner';
  const logId = makeSafeId('void');
  try {
    await setDoc(doc(db, 'users', uid, 'voidLogs', logId), {
      id: logId,
      ownerId: uid,
      collectionId: sanitizeExistingId(payment.id, 'hlp'),
      receiptNumber: clampStr(payment.receiptNumber, 40, 'HL-RCP'),
      loanId: sanitizeExistingId(handLoan.id, 'hl'),
      loanNumber: clampStr(handLoan.loanNumber, 40, 'HL-001'),
      borrowerName: clampStr(payment.borrowerName || handLoan.borrowerName, 120, 'Borrower'),
      firmName: clampStr(payment.firmName || handLoan.firmName, 100, DEFAULT_FIRMS[0]),
      totalAmount: Math.max(0, roundINR(payment.totalAmount)),
      reason: auditReason,
      voidedAt: new Date().toISOString(),
      createdAt: serverTimestamp(),
    });
  } catch (logErr) {
    console.warn('Could not persist hand loan void audit log:', logErr);
  }
}

// ==================== VOID AUDIT LOGS ====================

export interface VoidLogEntry {
  id: string;
  collectionId: string;
  receiptNumber: string;
  loanId: string;
  loanNumber: string;
  borrowerName: string;
  firmName: string;
  totalAmount: number;
  reason: string;
  voidedAt: string;
}

export function subscribeToVoidLogs(
  uid: string,
  onData: (logs: VoidLogEntry[]) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'users', uid, 'voidLogs'),
    where('ownerId', '==', uid),
    limit(500),
  );
  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs
        .map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            collectionId: String(d.collectionId || ''),
            receiptNumber: String(d.receiptNumber || ''),
            loanId: String(d.loanId || ''),
            loanNumber: String(d.loanNumber || ''),
            borrowerName: String(d.borrowerName || ''),
            firmName: String(d.firmName || DEFAULT_FIRMS[0]),
            totalAmount: Number(d.totalAmount || 0),
            reason: String(d.reason || ''),
            voidedAt: String(d.voidedAt || ''),
          };
        })
        .sort((a, b) => b.voidedAt.localeCompare(a.voidedAt));
      onData(rows);
    },
    () => onData([]),
  );
}
