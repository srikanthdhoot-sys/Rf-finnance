export type VehicleCategory = 'Passenger Auto' | 'E-Rickshaw' | 'Cargo 3-Wheeler';

export type FuelType = 'CNG' | 'Electric' | 'Diesel' | 'LPG' | 'Petrol';

export type InterestType = 'Simple Interest';

export type RepaymentFrequency = 'Monthly' | 'Weekly';

export type CollectionMode = 'UPI' | 'Cash' | 'IMPS / Bank' | 'e-NACH' | 'Cheque';

export type PaymentKind =
  | 'Regular EMI'
  | 'Part Payment'
  | 'Overdue + Late Fee'
  | 'Foreclosure';

export type LoanStatus = 'Active' | 'Due Soon' | 'Overdue' | 'Closed';

export type HandLoanRateUnit = 'Per Month' | 'Per Annum';

export type HandLoanPaymentKind =
  | 'Interest Only'
  | 'Principal + Interest'
  | 'Full Settlement';

export type HandLoanStatus = 'Active' | 'Overdue' | 'Closed';

export type LoanDocumentCategory =
  | 'Aadhaar Front'
  | 'Aadhaar Back'
  | 'RC Book'
  | 'Insurance Copy'
  | 'Borrower Photo'
  | 'Auto / Vehicle Photo'
  | 'Loan Agreement / Form-34'
  | 'Guarantor ID'
  | 'Other Document';

export interface LoanDocument {
  id: string;
  category: LoanDocumentCategory;
  label: string;
  fileName: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  sizeBytes: number;
  uploadedAt: string; // ISO timestamp
  note?: string;
}

export interface ThreeWheelerLoan {
  id: string;
  loanNumber: string;
  firmName: string;
  borrower: {
    fullName: string;
    mobile: string;
    address?: string;
    city: string;
    area: string;
    pincode?: string;
    aadhaarLast4: string;
    guarantorName: string;
    guarantorMobile: string;
  };
  vehicle: {
    category: VehicleCategory;
    make: string;
    model: string;
    fuelType: FuelType;
    year: number;
    rtoNumber: string;
    chassisLast6: string;
    onRoadPrice: number;
    downPayment: number;
    hypothecationStatus: 'HP Active' | 'NOC Issued';
    insuranceValidTill: string; // YYYY-MM-DD
    imageUrl: string;
  };
  principalAmount: number;
  interestType: InterestType;
  interestRatePa: number; // % per annum (Simple Interest)
  tenureMonths: number;
  frequency: RepaymentFrequency;
  emiAmount: number;
  totalPayable: number;
  totalInterest: number;
  remainingBalance: number;
  totalCollected: number;
  emisPaid: number;
  totalEmis: number;
  lateFeeDue: number;
  disbursementDate: string; // YYYY-MM-DD
  nextDueDate: string; // YYYY-MM-DD
  lastPaymentDate: string; // ISO timestamp
  status: LoanStatus;
  fieldAgent: string;
  registerPageNo?: string;
  documents?: LoanDocument[];
  refinancedFromLoanId?: string;
  refinancedFromLoanNumber?: string;
  refinancedToLoanId?: string;
  refinancedToLoanNumber?: string;
  topUpCashDisbursed?: number;
}

export interface CollectionRecord {
  id: string;
  receiptNumber: string;
  loanId: string;
  loanNumber: string;
  firmName: string;
  borrowerName: string;
  rtoNumber: string;
  date: string; // ISO timestamp
  dueDate?: string; // YYYY-MM-DD current EMI due date paid for
  kind: PaymentKind;
  mode: CollectionMode;
  totalAmount: number;
  principalComponent: number;
  interestComponent: number;
  lateFeePaid: number;
  balanceAfter: number;
  referenceId: string;
  collectedBy: string;
  note?: string;
}

export interface HandLoan {
  id: string;
  loanNumber: string;
  linkedLoanId?: string;
  firmName: string;
  borrowerName: string;
  mobile: string;
  city: string;
  linkedRtoNumber?: string;
  referencePerson: string;
  purpose: string;
  principalAmount: number;
  remainingPrincipal: number;
  interestRate: number; // numeric rate according to rateUnit
  rateUnit: HandLoanRateUnit;
  durationMonths: number;
  disbursementDate: string; // YYYY-MM-DD
  dueDate: string; // YYYY-MM-DD
  lastInterestSettledDate: string; // YYYY-MM-DD
  totalInterestPaid: number;
  totalPrincipalPaid: number;
  status: HandLoanStatus;
  notes?: string;
}

export interface HandLoanPayment {
  id: string;
  receiptNumber: string;
  handLoanId: string;
  loanNumber: string;
  firmName: string;
  borrowerName: string;
  date: string; // ISO timestamp
  kind: HandLoanPaymentKind;
  mode: CollectionMode;
  totalAmount: number;
  principalPaid: number;
  interestPaid: number;
  remainingPrincipalAfter: number;
  referenceId: string;
  note?: string;
}

export type OfficeCashbookEntryType =
  | 'Expense'
  | 'Bank Deposit'
  | 'Capital Inflow'
  | 'Owner Drawing';

export type OfficeExpenseCategory =
  | 'Staff / Agent Salary'
  | 'Field Petrol & Travel'
  | 'RTO / Legal / Seizure'
  | 'Office Rent & Electricity'
  | 'Dealer / Broker Commission'
  | 'Printing, Phone & Misc'
  | 'Bank Deposit / Transfer'
  | 'Owner Capital / Drawing';

export interface OfficeCashbookEntry {
  id: string;
  voucherNumber: string;
  date: string; // ISO timestamp
  firmName: string;
  entryType: OfficeCashbookEntryType;
  category: OfficeExpenseCategory;
  mode: CollectionMode;
  amount: number;
  paidToOrFrom: string;
  referenceId: string;
  note?: string;
}

export type InvestorStatus = 'Active' | 'Returned';

export type InvestorRateUnit = 'Per Month' | 'Per Annum';

export type InvestorRelationType =
  | 'Partner'
  | 'Family Investor'
  | 'Private Lender'
  | 'NBFC / Bank Line';

export type InvestorPayoutKind =
  | 'Monthly Interest'
  | 'Principal + Interest'
  | 'Full Return';

export interface InvestorDeposit {
  id: string;
  accountNumber: string;
  firmName: string;
  investorName: string;
  mobile: string;
  city: string;
  relationType: InvestorRelationType;
  principalAmount: number;
  remainingPrincipal: number;
  interestRate: number;
  rateUnit: InvestorRateUnit;
  depositDate: string; // YYYY-MM-DD
  maturityDate?: string; // YYYY-MM-DD
  lastInterestPaidDate: string; // YYYY-MM-DD
  totalInterestPaid: number;
  totalPrincipalReturned: number;
  status: InvestorStatus;
  notes?: string;
}

export interface InvestorPayout {
  id: string;
  voucherNumber: string;
  investorId: string;
  accountNumber: string;
  firmName: string;
  investorName: string;
  date: string; // ISO timestamp
  kind: InvestorPayoutKind;
  mode: CollectionMode;
  totalAmount: number;
  principalReturned: number;
  interestPaid: number;
  remainingPrincipalAfter: number;
  referenceId: string;
  note?: string;
}

export interface InvestorLiveBreakdown {
  monthlyInterestAmount: number;
  dailyInterestAmount: number;
  daysElapsedSinceLastPayout: number;
  accruedInterestPayable: number;
  totalPayableToday: number;
  annualizedRatePercent: number;
}

export interface LenderPortfolioState {
  lender: {
    businessName: string;
    branchCity: string;
    supportPhone: string;
    upiHandle: string;
    registrationNo: string;
    firms: string[];
  };
  loans: ThreeWheelerLoan[];
  collections: CollectionRecord[];
  handLoans: HandLoan[];
  handLoanPayments: HandLoanPayment[];
  officeCashbook?: OfficeCashbookEntry[];
  investors?: InvestorDeposit[];
  investorPayouts?: InvestorPayout[];
  serverTimestamp: string;
}

export interface LoanQuoteCalculation {
  sanctionedPrincipal: number;
  totalEmis: number;
  emiAmount: number;
  totalInterest: number;
  totalPayable: number;
  ltvPercent: number;
}

export interface EmiScheduleInstallment {
  installmentNo: number;
  dueDate: string;
  emiAmount: number;
  principalPart: number;
  interestPart: number;
  closingBalance: number;
  paidAmount: number;
  balanceDue: number;
  status: 'Paid' | 'Partially Paid' | 'Overdue' | 'Due Next' | 'Upcoming';
}

export interface HandLoanLiveBreakdown {
  monthlyInterestAmount: number;
  dailyInterestAmount: number;
  daysElapsedSinceLastSettlement: number;
  accruedInterestDue: number;
  totalPayableToday: number;
  annualizedRatePercent: number;
  isOverdue: boolean;
  overdueDays: number;
}
