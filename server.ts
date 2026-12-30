import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import type { Request, Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import type {
  CollectionMode,
  CollectionRecord,
  FuelType,
  HandLoan,
  HandLoanPayment,
  HandLoanPaymentKind,
  HandLoanRateUnit,
  InvestorDeposit,
  InvestorPayout,
  InvestorPayoutKind,
  InvestorRateUnit,
  InvestorRelationType,
  LenderPortfolioState,
  LoanDocument,
  LoanDocumentCategory,
  OfficeCashbookEntry,
  OfficeCashbookEntryType,
  OfficeExpenseCategory,
  PaymentKind,
  RepaymentFrequency,
  ThreeWheelerLoan,
  VehicleCategory,
} from './src/types/finance.ts';
import {
  advanceDueDate,
  buildMissingBackdatedCollectionsForLoan,
  calculateLoanQuote,
  computeForeclosureAmount,
  computeHandLoanLive,
  computeInvestorLive,
  getDaysDeltaFromToday,
  roundINR,
} from './src/lib/financeMath.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, 'data');
const STORE_PATH = path.join(DATA_DIR, 'rameshwari-3w-finance.json');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const DOCS_DIR = path.join(DATA_DIR, 'documents');
const MAX_SNAPSHOTS = 25;
const MAX_DOCS_PER_LOAN = 20;
const MAX_DOC_BYTES = Math.floor(2.5 * 1024 * 1024); // 2.5 MB decoded image cap
const MAX_PDF_DOC_BYTES = Math.floor(4.5 * 1024 * 1024); // 4.5 MB decoded PDF cap

const ALLOWED_DOC_CATEGORIES: LoanDocumentCategory[] = [
  'Aadhaar Front',
  'Aadhaar Back',
  'RC Book',
  'Insurance Copy',
  'Borrower Photo',
  'Auto / Vehicle Photo',
  'Loan Agreement / Form-34',
  'Guarantor ID',
  'Other Document',
];

function ensureDocsDir(): void {
  if (!fs.existsSync(DOCS_DIR)) {
    fs.mkdirSync(DOCS_DIR, { recursive: true });
  }
}

function resolveConfinedDocPath(fileName: string): string | null {
  if (!/^[a-zA-Z0-9_-]+\.(jpg|png|webp|pdf)$/.test(fileName)) return null;
  const resolved = path.resolve(DOCS_DIR, fileName);
  if (!resolved.startsWith(DOCS_DIR + path.sep)) return null;
  return resolved;
}

function parseAndValidateImageDataUrl(raw: unknown): {
  buffer: Buffer;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  ext: 'jpg' | 'png' | 'webp' | 'pdf';
} | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length > 6_500_000) return null;
  const match =
    /^data:(image\/jpeg|image\/png|image\/webp|application\/pdf);base64,([A-Za-z0-9+/=\r\n]+)$/.exec(
      trimmed,
    );
  if (!match) return null;

  const mimeType = match[1] as 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  const base64Body = match[2].replace(/\s+/g, '');
  const buffer = Buffer.from(base64Body, 'base64');
  const maxAllowed = mimeType === 'application/pdf' ? MAX_PDF_DOC_BYTES : MAX_DOC_BYTES;
  if (buffer.length < 16 || buffer.length > maxAllowed) return null;

  // Verify binary magic bytes match declared MIME type
  if (mimeType === 'application/pdf') {
    if (buffer.subarray(0, 5).toString('ascii') !== '%PDF-') return null;
    return { buffer, mimeType, ext: 'pdf' };
  }
  if (mimeType === 'image/jpeg') {
    if (buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) return null;
    return { buffer, mimeType, ext: 'jpg' };
  }
  if (mimeType === 'image/png') {
    if (
      buffer[0] !== 0x89 ||
      buffer[1] !== 0x50 ||
      buffer[2] !== 0x4e ||
      buffer[3] !== 0x47
    ) {
      return null;
    }
    return { buffer, mimeType, ext: 'png' };
  }
  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') !== 'RIFF' ||
    buffer.subarray(8, 12).toString('ascii') !== 'WEBP'
  ) {
    return null;
  }
  return { buffer, mimeType, ext: 'webp' };
}

let cachedGeminiClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  if (!cachedGeminiClient) {
    cachedGeminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedGeminiClient;
}

let cachedFirebaseApiKey: string | null = null;

function readFirebaseApiKey(): string {
  if (cachedFirebaseApiKey !== null) return cachedFirebaseApiKey;
  try {
    const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { apiKey?: unknown };
    cachedFirebaseApiKey = typeof cfg.apiKey === 'string' ? cfg.apiKey.trim() : '';
  } catch {
    cachedFirebaseApiKey = (process.env.FIREBASE_API_KEY || '').trim();
  }
  return cachedFirebaseApiKey;
}

async function verifyFirebaseBearerToken(req: Request): Promise<string | null> {
  const authHeader = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  const idToken = match ? match[1].trim() : '';
  if (!idToken) return null;

  const apiKey = readFirebaseApiKey();
  if (!apiKey) return null;

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      },
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as { users?: { localId?: string }[] };
    return data.users?.[0]?.localId || null;
  } catch {
    return null;
  }
}

const REGISTER_SCAN_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    pageNotes: {
      type: 'string',
      description:
        'Brief 1-sentence note about the page quality, detected columns, or anything unreadable.',
    },
    rows: {
      type: 'array',
      description: 'Every customer loan row visible on the register page (1 row for a single-customer ledger folio card).',
      items: {
        type: 'object',
        properties: {
          registerPageNo: {
            type: 'string',
            description:
              'Ledger folio or page number (e.g. "102" from "Ledger Folio 102" or "9/102") if written, else empty.',
          },
          fullName: { type: 'string', description: 'Borrower full name in clean English.' },
          mobile: {
            type: 'string',
            description: '10-digit Indian mobile number (digits only if legible, else empty).',
          },
          rtoNumber: {
            type: 'string',
            description: 'Vehicle registration / RTO number (e.g. AP 39 WB 6691) if written.',
          },
          firmName: {
            type: 'string',
            description: 'Lending firm name if explicitly written on the page, else empty.',
          },
          address: {
            type: 'string',
            description:
              'Full postal / door address (including S/O or D/N if written on a ledger card), else empty.',
          },
          city: { type: 'string', description: 'City or town if written, else empty.' },
          area: { type: 'string', description: 'Locality, stand, or village if written.' },
          guarantorName: { type: 'string', description: 'Guarantor / witness name if written.' },
          guarantorMobile: {
            type: 'string',
            description: 'Guarantor 10-digit mobile if written.',
          },
          category: {
            type: 'string',
            description:
              'One of "Passenger Auto", "E-Rickshaw", "Cargo 3-Wheeler", or empty if not specified.',
          },
          fuelType: {
            type: 'string',
            description:
              'One of "CNG", "Electric", "Diesel", "LPG", "Petrol", or empty if not specified.',
          },
          make: { type: 'string', description: 'Vehicle brand (e.g. Bajaj, Piaggio, Mahindra).' },
          model: { type: 'string', description: 'Vehicle model (e.g. RE Compact, Ape City).' },
          principalAmount: {
            type: 'number',
            description: 'Loan principal amount in INR as a plain number (0 if not readable).',
          },
          downPayment: {
            type: 'number',
            description: 'Down payment in INR if written, else 0.',
          },
          emiAmount: {
            type: 'number',
            description:
              'Installment / EMI amount per period in INR (e.g. 9800 from "@ Instalment Rs. 9800/-") if written, else 0.',
          },
          interestRatePa: {
            type: 'number',
            description:
              'Annual Simple Interest rate (% p.a.). Convert monthly % (e.g. 2% pm -> 24). 0 if not explicitly printed (server will derive from emiAmount).',
          },
          tenureMonths: {
            type: 'number',
            description: 'Loan tenure in months if written (e.g. 18, 24, 25, 36), else 0.',
          },
          frequency: {
            type: 'string',
            description: 'One of "Monthly" or "Weekly", or empty if not specified.',
          },
          emisPaid: {
            type: 'number',
            description: 'Number of EMIs already paid if shown or countable, else 0.',
          },
          disbursementDate: {
            type: 'string',
            description: 'Loan start / disbursement date in YYYY-MM-DD if written, else empty.',
          },
          firstDueDate: {
            type: 'string',
            description:
              'Row 1 installment Due Date in YYYY-MM-DD on a single-customer ledger folio card (helps verify start year/day), else empty.',
          },
          nextDueDate: {
            type: 'string',
            description: 'Next EMI due date in YYYY-MM-DD if written, else empty.',
          },
          lateFeeDue: {
            type: 'number',
            description: 'Pending penalty / late fee in INR if written, else 0.',
          },
          confidenceNote: {
            type: 'string',
            description:
              'Short flag if any digit, mobile number, RTO letter, name, or amount was smudged/unclear or converted from monthly rate. Empty string if crystal clear.',
          },
        },
        required: ['fullName', 'principalAmount'],
      },
    },
  },
  required: ['rows'],
};

interface SnapshotSummary {
  id: string;
  createdAt: string;
  reason: string;
  loanCount: number;
  collectionCount: number;
  handLoanCount: number;
  sizeBytes: number;
}

const DEFAULT_FIRMS = [
  'Rameshwari Financiers',
  'Rameshwari Auto Credit',
  'Rameshwari Mobility Finance',
];

const VEHICLE_IMAGES: Record<VehicleCategory, string> = {
  'Passenger Auto': '/src/assets/images/india_passenger_auto_1796636613471.jpg',
  'E-Rickshaw': '/src/assets/images/india_electric_erickshaw_1796636614324.jpg',
  'Cargo 3-Wheeler': '/src/assets/images/india_cargo_threewheeler_1796636614575.jpg',
};

function offsetIsoDate(daysOffset: number): string {
  const d = new Date(Date.now() + daysOffset * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

function offsetIsoTimestamp(daysOffset: number): string {
  const d = new Date(Date.now() + daysOffset * 24 * 60 * 60 * 1000);
  return d.toISOString();
}

function createSeedHandLoans(): {
  handLoans: HandLoan[];
  handLoanPayments: HandLoanPayment[];
} {
  const handLoans: HandLoan[] = [
    {
      id: 'hl-2026-101',
      loanNumber: 'RF-HL-301',
      linkedLoanId: 'ln-mh12-4821',
      firmName: DEFAULT_FIRMS[0],
      borrowerName: 'Rajeshwar Patil',
      mobile: '+91 98234 51092',
      city: 'Pune',
      linkedRtoNumber: 'MH 12 RT 4821',
      referencePerson: 'Suresh Deshmukh',
      purpose: 'CNG Cylinder Testing & Engine Overhaul',
      principalAmount: 35000,
      remainingPrincipal: 25000,
      interestRate: 2.0,
      rateUnit: 'Per Month',
      durationMonths: 6,
      disbursementDate: offsetIsoDate(-75),
      dueDate: offsetIsoDate(105),
      lastInterestSettledDate: offsetIsoDate(-32),
      totalInterestPaid: 1400,
      totalPrincipalPaid: 10000,
      status: 'Active',
      notes: 'Monthly interest paid on 5th; ₹10,000 principal returned last month.',
    },
    {
      id: 'hl-2026-102',
      loanNumber: 'RF-HL-302',
      linkedLoanId: 'ln-gj05-7731',
      firmName: DEFAULT_FIRMS[2],
      borrowerName: 'Maheshbhai Solanki',
      mobile: '+91 98792 60415',
      city: 'Surat',
      linkedRtoNumber: 'GJ 05 BX 7731',
      referencePerson: 'Nitinbhai Patel',
      purpose: 'Commercial Permit & Insurance Renewal',
      principalAmount: 50000,
      remainingPrincipal: 50000,
      interestRate: 2.5,
      rateUnit: 'Per Month',
      durationMonths: 3,
      disbursementDate: offsetIsoDate(-102),
      dueDate: offsetIsoDate(-12),
      lastInterestSettledDate: offsetIsoDate(-41),
      totalInterestPaid: 2500,
      totalPrincipalPaid: 0,
      status: 'Overdue',
      notes: 'Due date crossed — follow up for interest + principal settlement.',
    },
    {
      id: 'hl-2026-103',
      loanNumber: 'RF-HL-303',
      linkedLoanId: 'ln-ka01-9042',
      firmName: DEFAULT_FIRMS[1],
      borrowerName: 'Mohammed Irfan',
      mobile: '+91 97401 88320',
      city: 'Bengaluru',
      linkedRtoNumber: 'KA 01 AE 9042',
      referencePerson: 'Imran Pasha',
      purpose: 'Short-Term Auto Tyre & Battery Replacement',
      principalAmount: 20000,
      remainingPrincipal: 20000,
      interestRate: 18.0,
      rateUnit: 'Per Annum',
      durationMonths: 4,
      disbursementDate: offsetIsoDate(-28),
      dueDate: offsetIsoDate(92),
      lastInterestSettledDate: offsetIsoDate(-28),
      totalInterestPaid: 0,
      totalPrincipalPaid: 0,
      status: 'Active',
      notes: 'Simple interest 18% p.a. payable on closure or monthly.',
    },
  ];

  const handLoanPayments: HandLoanPayment[] = [
    {
      id: 'hlp-7001',
      receiptNumber: 'RF-HLR-4102',
      handLoanId: handLoans[0].id,
      loanNumber: handLoans[0].loanNumber,
      firmName: handLoans[0].firmName,
      borrowerName: handLoans[0].borrowerName,
      date: offsetIsoTimestamp(-32),
      kind: 'Principal + Interest',
      mode: 'UPI',
      totalAmount: 10700,
      principalPaid: 10000,
      interestPaid: 700,
      remainingPrincipalAfter: 25000,
      referenceId: 'UPI/631094827164',
      note: 'Returned ₹10,000 principal + 1 month interest',
    },
    {
      id: 'hlp-7002',
      receiptNumber: 'RF-HLR-4088',
      handLoanId: handLoans[1].id,
      loanNumber: handLoans[1].loanNumber,
      firmName: handLoans[1].firmName,
      borrowerName: handLoans[1].borrowerName,
      date: offsetIsoTimestamp(-41),
      kind: 'Interest Only',
      mode: 'Cash',
      totalAmount: 1250,
      principalPaid: 0,
      interestPaid: 1250,
      remainingPrincipalAfter: 50000,
      referenceId: 'CASH-HL-104',
      note: 'Month 2 simple interest settled in cash',
    },
  ];

  return { handLoans, handLoanPayments };
}

function createSeedPortfolio(): LenderPortfolioState {
  const q1 = calculateLoanQuote(285000, 55000, 13.5, 36, 'Monthly');
  const q2 = calculateLoanQuote(340000, 60000, 12.8, 36, 'Monthly');
  const q3 = calculateLoanQuote(315000, 65000, 14.0, 30, 'Monthly');
  const q4 = calculateLoanQuote(245000, 45000, 13.0, 24, 'Monthly');
  const q5 = calculateLoanQuote(365000, 75000, 14.5, 36, 'Monthly');
  const q6 = calculateLoanQuote(260000, 60000, 12.5, 24, 'Monthly');

  const loans: ThreeWheelerLoan[] = [
    {
      id: 'ln-mh12-4821',
      loanNumber: 'RF-2025-1042',
      firmName: DEFAULT_FIRMS[0],
      borrower: {
        fullName: 'Rajeshwar Patil',
        mobile: '+91 98234 51092',
        city: 'Pune',
        area: 'Hadapsar Auto Stand',
        aadhaarLast4: '4812',
        guarantorName: 'Suresh Deshmukh',
        guarantorMobile: '+91 98220 74119',
      },
      vehicle: {
        category: 'Passenger Auto',
        make: 'Bajaj',
        model: 'RE Compact 4S CNG',
        fuelType: 'CNG',
        year: 2025,
        rtoNumber: 'MH 12 RT 4821',
        chassisLast6: '849201',
        onRoadPrice: 285000,
        downPayment: 55000,
        hypothecationStatus: 'HP Active',
        insuranceValidTill: offsetIsoDate(210),
        imageUrl: VEHICLE_IMAGES['Passenger Auto'],
      },
      principalAmount: q1.sanctionedPrincipal,
      interestType: 'Simple Interest',
      interestRatePa: 13.5,
      tenureMonths: 36,
      frequency: 'Monthly',
      emiAmount: q1.emiAmount,
      totalPayable: q1.totalPayable,
      totalInterest: q1.totalInterest,
      remainingBalance: q1.totalPayable - q1.emiAmount * 14,
      totalCollected: q1.emiAmount * 14,
      emisPaid: 14,
      totalEmis: q1.totalEmis,
      lateFeeDue: 0,
      disbursementDate: offsetIsoDate(-425),
      nextDueDate: offsetIsoDate(4),
      lastPaymentDate: offsetIsoTimestamp(-26),
      status: 'Due Soon',
      fieldAgent: 'Vikram Shinde',
    },
    {
      id: 'ln-ka01-9042',
      loanNumber: 'RF-2025-1089',
      firmName: DEFAULT_FIRMS[1],
      borrower: {
        fullName: 'Mohammed Irfan',
        mobile: '+91 97401 88320',
        city: 'Bengaluru',
        area: 'Jayanagar 4th Block',
        aadhaarLast4: '9304',
        guarantorName: 'Imran Pasha',
        guarantorMobile: '+91 99801 44120',
      },
      vehicle: {
        category: 'E-Rickshaw',
        make: 'Mahindra',
        model: 'Treo Plus Li-Ion',
        fuelType: 'Electric',
        year: 2025,
        rtoNumber: 'KA 01 AE 9042',
        chassisLast6: '519034',
        onRoadPrice: 340000,
        downPayment: 60000,
        hypothecationStatus: 'HP Active',
        insuranceValidTill: offsetIsoDate(275),
        imageUrl: VEHICLE_IMAGES['E-Rickshaw'],
      },
      principalAmount: q2.sanctionedPrincipal,
      interestType: 'Simple Interest',
      interestRatePa: 12.8,
      tenureMonths: 36,
      frequency: 'Monthly',
      emiAmount: q2.emiAmount,
      totalPayable: q2.totalPayable,
      totalInterest: q2.totalInterest,
      remainingBalance: q2.totalPayable - q2.emiAmount * 9,
      totalCollected: q2.emiAmount * 9,
      emisPaid: 9,
      totalEmis: q2.totalEmis,
      lateFeeDue: 0,
      disbursementDate: offsetIsoDate(-285),
      nextDueDate: offsetIsoDate(15),
      lastPaymentDate: offsetIsoTimestamp(-15),
      status: 'Active',
      fieldAgent: 'Kiran Gowda',
    },
    {
      id: 'ln-gj05-7731',
      loanNumber: 'RF-2024-0918',
      firmName: DEFAULT_FIRMS[2],
      borrower: {
        fullName: 'Maheshbhai Solanki',
        mobile: '+91 98792 60415',
        city: 'Surat',
        area: 'Varachha Market Yard',
        aadhaarLast4: '2176',
        guarantorName: 'Nitinbhai Patel',
        guarantorMobile: '+91 98251 33902',
      },
      vehicle: {
        category: 'Cargo 3-Wheeler',
        make: 'Mahindra',
        model: 'Alfa Load Plus Diesel',
        fuelType: 'Diesel',
        year: 2024,
        rtoNumber: 'GJ 05 BX 7731',
        chassisLast6: '331845',
        onRoadPrice: 315000,
        downPayment: 65000,
        hypothecationStatus: 'HP Active',
        insuranceValidTill: offsetIsoDate(92),
        imageUrl: VEHICLE_IMAGES['Cargo 3-Wheeler'],
      },
      principalAmount: q3.sanctionedPrincipal,
      interestType: 'Simple Interest',
      interestRatePa: 14.0,
      tenureMonths: 30,
      frequency: 'Monthly',
      emiAmount: q3.emiAmount,
      totalPayable: q3.totalPayable,
      totalInterest: q3.totalInterest,
      remainingBalance: q3.totalPayable - q3.emiAmount * 16,
      totalCollected: q3.emiAmount * 16,
      emisPaid: 16,
      totalEmis: q3.totalEmis,
      lateFeeDue: 450,
      disbursementDate: offsetIsoDate(-518),
      nextDueDate: offsetIsoDate(-9),
      lastPaymentDate: offsetIsoTimestamp(-39),
      status: 'Overdue',
      fieldAgent: 'Pratik Parmar',
    },
    {
      id: 'ln-ts09-3120',
      loanNumber: 'RF-2025-1154',
      firmName: DEFAULT_FIRMS[0],
      borrower: {
        fullName: 'Venkatesh Goud',
        mobile: '+91 90104 22891',
        city: 'Hyderabad',
        area: 'Kukatpally Bus Depot',
        aadhaarLast4: '6640',
        guarantorName: 'Ramesh Yadav',
        guarantorMobile: '+91 98480 19234',
      },
      vehicle: {
        category: 'Passenger Auto',
        make: 'TVS',
        model: 'King Deluxe Plus CNG',
        fuelType: 'CNG',
        year: 2025,
        rtoNumber: 'TS 09 UA 3120',
        chassisLast6: '904218',
        onRoadPrice: 245000,
        downPayment: 45000,
        hypothecationStatus: 'HP Active',
        insuranceValidTill: offsetIsoDate(180),
        imageUrl: VEHICLE_IMAGES['Passenger Auto'],
      },
      principalAmount: q4.sanctionedPrincipal,
      interestType: 'Simple Interest',
      interestRatePa: 13.0,
      tenureMonths: 24,
      frequency: 'Monthly',
      emiAmount: q4.emiAmount,
      totalPayable: q4.totalPayable,
      totalInterest: q4.totalInterest,
      remainingBalance: q4.totalPayable - q4.emiAmount * 6,
      totalCollected: q4.emiAmount * 6,
      emisPaid: 6,
      totalEmis: q4.totalEmis,
      lateFeeDue: 250,
      disbursementDate: offsetIsoDate(-215),
      nextDueDate: offsetIsoDate(-4),
      lastPaymentDate: offsetIsoTimestamp(-34),
      status: 'Overdue',
      fieldAgent: 'Srinivas Rao',
    },
    {
      id: 'ln-rj14-6058',
      loanNumber: 'RF-2025-1203',
      firmName: DEFAULT_FIRMS[2],
      borrower: {
        fullName: 'Dinesh Kumar Sharma',
        mobile: '+91 94142 77810',
        city: 'Jaipur',
        area: 'Vishwakarma Industrial Area',
        aadhaarLast4: '1189',
        guarantorName: 'Gopal Lal Sharma',
        guarantorMobile: '+91 98290 61240',
      },
      vehicle: {
        category: 'Cargo 3-Wheeler',
        make: 'Piaggio',
        model: 'Ape Xtra LDX CNG',
        fuelType: 'CNG',
        year: 2025,
        rtoNumber: 'RJ 14 GC 6058',
        chassisLast6: '720519',
        onRoadPrice: 365000,
        downPayment: 75000,
        hypothecationStatus: 'HP Active',
        insuranceValidTill: offsetIsoDate(310),
        imageUrl: VEHICLE_IMAGES['Cargo 3-Wheeler'],
      },
      principalAmount: q5.sanctionedPrincipal,
      interestType: 'Simple Interest',
      interestRatePa: 14.5,
      tenureMonths: 36,
      frequency: 'Monthly',
      emiAmount: q5.emiAmount,
      totalPayable: q5.totalPayable,
      totalInterest: q5.totalInterest,
      remainingBalance: q5.totalPayable - q5.emiAmount * 5,
      totalCollected: q5.emiAmount * 5,
      emisPaid: 5,
      totalEmis: q5.totalEmis,
      lateFeeDue: 0,
      disbursementDate: offsetIsoDate(-160),
      nextDueDate: offsetIsoDate(12),
      lastPaymentDate: offsetIsoTimestamp(-18),
      status: 'Active',
      fieldAgent: 'Harish Meena',
    },
    {
      id: 'ln-mh14-2190',
      loanNumber: 'RF-2023-0612',
      firmName: DEFAULT_FIRMS[1],
      borrower: {
        fullName: 'Santosh Jadhav',
        mobile: '+91 98501 49312',
        city: 'Pune',
        area: 'Pimpri-Chinchwad',
        aadhaarLast4: '5501',
        guarantorName: 'Anil More',
        guarantorMobile: '+91 98231 82011',
      },
      vehicle: {
        category: 'E-Rickshaw',
        make: 'Piaggio',
        model: 'Ape E-City FX Max',
        fuelType: 'Electric',
        year: 2023,
        rtoNumber: 'MH 14 EV 2190',
        chassisLast6: '412098',
        onRoadPrice: 260000,
        downPayment: 60000,
        hypothecationStatus: 'NOC Issued',
        insuranceValidTill: offsetIsoDate(140),
        imageUrl: VEHICLE_IMAGES['E-Rickshaw'],
      },
      principalAmount: q6.sanctionedPrincipal,
      interestType: 'Simple Interest',
      interestRatePa: 12.5,
      tenureMonths: 24,
      frequency: 'Monthly',
      emiAmount: q6.emiAmount,
      totalPayable: q6.totalPayable,
      totalInterest: q6.totalInterest,
      remainingBalance: 0,
      totalCollected: q6.totalPayable,
      emisPaid: q6.totalEmis,
      totalEmis: q6.totalEmis,
      lateFeeDue: 0,
      disbursementDate: offsetIsoDate(-750),
      nextDueDate: offsetIsoDate(-20),
      lastPaymentDate: offsetIsoTimestamp(-20),
      status: 'Closed',
      fieldAgent: 'Vikram Shinde',
    },
  ];

  const collections: CollectionRecord[] = [
    {
      id: 'col-5018',
      receiptNumber: 'RF-RCP-8419',
      loanId: loans[1].id,
      loanNumber: loans[1].loanNumber,
      firmName: loans[1].firmName,
      borrowerName: loans[1].borrower.fullName,
      rtoNumber: loans[1].vehicle.rtoNumber,
      date: offsetIsoTimestamp(-15),
      dueDate: offsetIsoDate(-15),
      kind: 'Regular EMI',
      mode: 'UPI',
      totalAmount: loans[1].emiAmount,
      principalComponent: roundINR(loans[1].principalAmount / loans[1].totalEmis),
      interestComponent: loans[1].emiAmount - roundINR(loans[1].principalAmount / loans[1].totalEmis),
      lateFeePaid: 0,
      balanceAfter: loans[1].remainingBalance,
      referenceId: 'UPI/632819402814',
      collectedBy: 'Direct Customer UPI',
      note: 'EMI #9 received via PhonePe UPI',
    },
    {
      id: 'col-5017',
      receiptNumber: 'RF-RCP-8392',
      loanId: loans[4].id,
      loanNumber: loans[4].loanNumber,
      firmName: loans[4].firmName,
      borrowerName: loans[4].borrower.fullName,
      rtoNumber: loans[4].vehicle.rtoNumber,
      date: offsetIsoTimestamp(-18),
      dueDate: offsetIsoDate(-18),
      kind: 'Regular EMI',
      mode: 'e-NACH',
      totalAmount: loans[4].emiAmount,
      principalComponent: roundINR(loans[4].principalAmount / loans[4].totalEmis),
      interestComponent: loans[4].emiAmount - roundINR(loans[4].principalAmount / loans[4].totalEmis),
      lateFeePaid: 0,
      balanceAfter: loans[4].remainingBalance,
      referenceId: 'NACH/HDFC991042',
      collectedBy: 'Auto e-NACH Mandate',
      note: 'Monthly auto-debit cleared',
    },
    {
      id: 'col-5016',
      receiptNumber: 'RF-RCP-8374',
      loanId: loans[5].id,
      loanNumber: loans[5].loanNumber,
      firmName: loans[5].firmName,
      borrowerName: loans[5].borrower.fullName,
      rtoNumber: loans[5].vehicle.rtoNumber,
      date: offsetIsoTimestamp(-20),
      dueDate: offsetIsoDate(-20),
      kind: 'Regular EMI',
      mode: 'IMPS / Bank',
      totalAmount: loans[5].emiAmount,
      principalComponent: roundINR(loans[5].principalAmount / loans[5].totalEmis),
      interestComponent: loans[5].emiAmount - roundINR(loans[5].principalAmount / loans[5].totalEmis),
      lateFeePaid: 0,
      balanceAfter: 0,
      referenceId: 'IMPS/4910283746',
      collectedBy: 'Branch Counter',
      note: 'Final EMI #24 — Loan Closed & Form-35 NOC issued',
    },
    {
      id: 'col-5015',
      receiptNumber: 'RF-RCP-8311',
      loanId: loans[0].id,
      loanNumber: loans[0].loanNumber,
      firmName: loans[0].firmName,
      borrowerName: loans[0].borrower.fullName,
      rtoNumber: loans[0].vehicle.rtoNumber,
      date: offsetIsoTimestamp(-26),
      dueDate: offsetIsoDate(-26),
      kind: 'Regular EMI',
      mode: 'Cash',
      totalAmount: loans[0].emiAmount,
      principalComponent: roundINR(loans[0].principalAmount / loans[0].totalEmis),
      interestComponent: loans[0].emiAmount - roundINR(loans[0].principalAmount / loans[0].totalEmis),
      lateFeePaid: 0,
      balanceAfter: loans[0].remainingBalance,
      referenceId: 'CASH-VS-442',
      collectedBy: 'Vikram Shinde (Field Agent)',
      note: 'Collected at Hadapsar stand — receipt printed',
    },
    {
      id: 'col-5014',
      receiptNumber: 'RF-RCP-8240',
      loanId: loans[3].id,
      loanNumber: loans[3].loanNumber,
      firmName: loans[3].firmName,
      borrowerName: loans[3].borrower.fullName,
      rtoNumber: loans[3].vehicle.rtoNumber,
      date: offsetIsoTimestamp(-34),
      dueDate: offsetIsoDate(-34),
      kind: 'Regular EMI',
      mode: 'UPI',
      totalAmount: loans[3].emiAmount,
      principalComponent: roundINR(loans[3].principalAmount / loans[3].totalEmis),
      interestComponent: loans[3].emiAmount - roundINR(loans[3].principalAmount / loans[3].totalEmis),
      lateFeePaid: 0,
      balanceAfter: loans[3].remainingBalance,
      referenceId: 'UPI/629481029341',
      collectedBy: 'Direct Customer UPI',
      note: 'EMI #6 paid via GPay',
    },
    {
      id: 'col-5013',
      receiptNumber: 'RF-RCP-8195',
      loanId: loans[2].id,
      loanNumber: loans[2].loanNumber,
      firmName: loans[2].firmName,
      borrowerName: loans[2].borrower.fullName,
      rtoNumber: loans[2].vehicle.rtoNumber,
      date: offsetIsoTimestamp(-39),
      dueDate: offsetIsoDate(-39),
      kind: 'Regular EMI',
      mode: 'Cash',
      totalAmount: loans[2].emiAmount,
      principalComponent: roundINR(loans[2].principalAmount / loans[2].totalEmis),
      interestComponent: loans[2].emiAmount - roundINR(loans[2].principalAmount / loans[2].totalEmis),
      lateFeePaid: 0,
      balanceAfter: loans[2].remainingBalance,
      referenceId: 'CASH-PP-119',
      collectedBy: 'Pratik Parmar (Field Agent)',
      note: 'EMI #16 collected at Surat yard',
    },
  ];

  const { handLoans, handLoanPayments } = createSeedHandLoans();

  const officeCashbook: OfficeCashbookEntry[] = [
    {
      id: 'cb-9001',
      voucherNumber: 'RF-VCH-1001',
      date: offsetIsoTimestamp(-4),
      firmName: DEFAULT_FIRMS[0],
      entryType: 'Expense',
      category: 'Field Petrol & Travel',
      mode: 'Cash',
      amount: 1850,
      paidToOrFrom: 'Vikram Shinde (Field Agent)',
      referenceId: 'PETROL-WK2',
      note: 'Weekly field collection fuel & Hadapsar auto stand visit',
    },
    {
      id: 'cb-9002',
      voucherNumber: 'RF-VCH-1002',
      date: offsetIsoTimestamp(-10),
      firmName: DEFAULT_FIRMS[0],
      entryType: 'Expense',
      category: 'Office Rent & Electricity',
      mode: 'UPI',
      amount: 14500,
      paidToOrFrom: 'Shree Sai Commercial Complex',
      referenceId: 'UPI/RENT-OFFICE',
      note: 'Monthly branch office rent and electricity bill',
    },
    {
      id: 'cb-9003',
      voucherNumber: 'RF-VCH-1003',
      date: offsetIsoTimestamp(-14),
      firmName: DEFAULT_FIRMS[1],
      entryType: 'Expense',
      category: 'RTO / Legal / Seizure',
      mode: 'Cash',
      amount: 3200,
      paidToOrFrom: 'RTO Agent Desk',
      referenceId: 'RTO-HP-35',
      note: 'Form-34 / HP endorsement & documentation charges',
    },
  ];

  const investors: InvestorDeposit[] = [
    {
      id: 'inv-5001',
      accountNumber: 'RF-INV-101',
      firmName: DEFAULT_FIRMS[0],
      investorName: 'Shantilal Dhoot (Partner Capital)',
      mobile: '+91 98220 55101',
      city: 'Pune',
      relationType: 'Partner',
      principalAmount: 1000000,
      remainingPrincipal: 1000000,
      interestRate: 1.0,
      rateUnit: 'Per Month',
      depositDate: offsetIsoDate(-180),
      lastInterestPaidDate: offsetIsoDate(-28),
      totalInterestPaid: 50000,
      totalPrincipalReturned: 0,
      status: 'Active',
      notes: 'Partner working capital @ 1% simple monthly interest settled on 5th of every month.',
    },
    {
      id: 'inv-5002',
      accountNumber: 'RF-INV-102',
      firmName: DEFAULT_FIRMS[1],
      investorName: 'Prakash Kulkarni',
      mobile: '+91 98500 44219',
      city: 'Pune',
      relationType: 'Family Investor',
      principalAmount: 500000,
      remainingPrincipal: 500000,
      interestRate: 12.0,
      rateUnit: 'Per Annum',
      depositDate: offsetIsoDate(-95),
      lastInterestPaidDate: offsetIsoDate(-35),
      totalInterestPaid: 10000,
      totalPrincipalReturned: 0,
      status: 'Active',
      notes: '12% p.a. simple interest paid monthly via IMPS.',
    },
  ];

  const investorPayouts: InvestorPayout[] = [
    {
      id: 'ivp-8001',
      voucherNumber: 'RF-IVP-2101',
      investorId: investors[0].id,
      accountNumber: investors[0].accountNumber,
      firmName: investors[0].firmName,
      investorName: investors[0].investorName,
      date: offsetIsoTimestamp(-28),
      kind: 'Monthly Interest',
      mode: 'IMPS / Bank',
      totalAmount: 10000,
      principalReturned: 0,
      interestPaid: 10000,
      remainingPrincipalAfter: 1000000,
      referenceId: 'IMPS/PARTNER-M5',
      note: 'Monthly partner interest payout',
    },
    {
      id: 'ivp-8002',
      voucherNumber: 'RF-IVP-2102',
      investorId: investors[1].id,
      accountNumber: investors[1].accountNumber,
      firmName: investors[1].firmName,
      investorName: investors[1].investorName,
      date: offsetIsoTimestamp(-35),
      kind: 'Monthly Interest',
      mode: 'UPI',
      totalAmount: 5000,
      principalReturned: 0,
      interestPaid: 5000,
      remainingPrincipalAfter: 500000,
      referenceId: 'UPI/INV-M2',
      note: 'Monthly investor interest paid via UPI',
    },
  ];

  return {
    lender: {
      businessName: 'RAMESHWARI FINANCIERS',
      branchCity: '3-Wheeler Auto Finance Desk',
      supportPhone: '+91 1800 209 3939',
      upiHandle: 'rameshwarifin@okhdfcbank',
      registrationNo: 'RF-3W-IND-2021-0481',
      firms: [...DEFAULT_FIRMS],
    },
    loans,
    collections,
    handLoans,
    handLoanPayments,
    officeCashbook,
    investors,
    investorPayouts,
    serverTimestamp: new Date().toISOString(),
  };
}

function createEmptyPortfolio(firms?: string[]): LenderPortfolioState {
  const safeFirms =
    Array.isArray(firms) && firms.length > 0 ? [...firms] : [...DEFAULT_FIRMS];
  return {
    lender: {
      businessName: 'RAMESHWARI FINANCIERS',
      branchCity: '3-Wheeler Auto Finance Desk',
      supportPhone: '+91 1800 209 3939',
      upiHandle: 'rameshwarifin@okhdfcbank',
      registrationNo: 'RF-3W-IND-2021-0481',
      firms: safeFirms,
    },
    loans: [],
    collections: [],
    handLoans: [],
    handLoanPayments: [],
    officeCashbook: [],
    investors: [],
    investorPayouts: [],
    serverTimestamp: new Date().toISOString(),
  };
}

function ensureBackdatedCollectionsForPortfolio(state: LenderPortfolioState): boolean {
  const todayIso = offsetIsoDate(0);
  let added = false;
  for (const loan of state.loans) {
    if (loan.emisPaid > 0) {
      const existing = state.collections.filter((c) => c.loanId === loan.id);
      const missing = buildMissingBackdatedCollectionsForLoan(loan, existing, todayIso);
      if (missing.length > 0) {
        state.collections.push(...missing);
        added = true;
      }
    }
  }
  if (added) {
    state.collections.sort((a, b) => b.date.localeCompare(a.date));
  }
  return added;
}

function loadStore(): LenderPortfolioState {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as LenderPortfolioState;
      if (
        parsed &&
        parsed.lender &&
        Array.isArray(parsed.lender.firms) &&
        parsed.lender.firms.length >= 1 &&
        Array.isArray(parsed.loans) &&
        Array.isArray(parsed.collections)
      ) {
        let needsSave = false;
        if (!Array.isArray(parsed.handLoans) || !Array.isArray(parsed.handLoanPayments)) {
          parsed.handLoans = Array.isArray(parsed.handLoans) ? parsed.handLoans : [];
          parsed.handLoanPayments = Array.isArray(parsed.handLoanPayments)
            ? parsed.handLoanPayments
            : [];
          needsSave = true;
        }
        if (!Array.isArray(parsed.officeCashbook)) {
          parsed.officeCashbook = [];
          needsSave = true;
        }
        if (!Array.isArray(parsed.investors) || !Array.isArray(parsed.investorPayouts)) {
          parsed.investors = Array.isArray(parsed.investors) ? parsed.investors : [];
          parsed.investorPayouts = Array.isArray(parsed.investorPayouts)
            ? parsed.investorPayouts
            : [];
          needsSave = true;
        }
        // Backfill missing EMI collection ledger entries for any existing back-dated loans
        if (ensureBackdatedCollectionsForPortfolio(parsed)) {
          needsSave = true;
        }
        if (needsSave) {
          saveStore(parsed);
        }
        parsed.serverTimestamp = new Date().toISOString();
        return parsed;
      }
    }
  } catch (err) {
    console.error('Failed to read store, initializing clean portfolio:', err);
  }
  const clean = createEmptyPortfolio();
  saveStore(clean);
  return clean;
}

function ensureBackupDir(): void {
  if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
  }
}

function createSnapshot(state: LenderPortfolioState, reason: string): SnapshotSummary | null {
  try {
    ensureBackupDir();
    const createdAt = new Date().toISOString();
    const safeTag = createdAt.replace(/[:.]/g, '-');
    const safeReason = reason.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 28) || 'auto';
    const id = `snap-${safeTag}-${safeReason}`;
    const filePath = path.join(BACKUP_DIR, `${id}.json`);
    const bundle = {
      format: 'rameshwari-financiers-backup-v1',
      snapshotId: id,
      createdAt,
      reason,
      portfolio: state,
    };
    const serialized = JSON.stringify(bundle);
    fs.writeFileSync(filePath, serialized, 'utf-8');

    // Prune oldest snapshots beyond MAX_SNAPSHOTS
    const files = fs
      .readdirSync(BACKUP_DIR)
      .filter((f) => f.endsWith('.json'))
      .map((f) => ({
        name: f,
        mtime: fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs,
      }))
      .sort((a, b) => b.mtime - a.mtime);

    for (const extra of files.slice(MAX_SNAPSHOTS)) {
      try {
        fs.unlinkSync(path.join(BACKUP_DIR, extra.name));
      } catch {
        // Ignore prune errors
      }
    }

    return {
      id,
      createdAt,
      reason,
      loanCount: state.loans.length,
      collectionCount: state.collections.length,
      handLoanCount: (state.handLoans ?? []).length,
      sizeBytes: Buffer.byteLength(serialized, 'utf-8'),
    };
  } catch (err) {
    console.error('Failed to create backup snapshot:', err);
    return null;
  }
}

function listSnapshots(): SnapshotSummary[] {
  try {
    ensureBackupDir();
    const files = fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith('.json'));
    const summaries: SnapshotSummary[] = [];
    for (const file of files) {
      const fullPath = path.join(BACKUP_DIR, file);
      try {
        const stat = fs.statSync(fullPath);
        const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf-8')) as {
          snapshotId?: string;
          createdAt?: string;
          reason?: string;
          portfolio?: LenderPortfolioState;
        };
        if (parsed?.portfolio) {
          summaries.push({
            id: parsed.snapshotId || file.replace(/\.json$/, ''),
            createdAt: parsed.createdAt || new Date(stat.mtimeMs).toISOString(),
            reason: parsed.reason || 'Auto Backup',
            loanCount: Array.isArray(parsed.portfolio.loans) ? parsed.portfolio.loans.length : 0,
            collectionCount: Array.isArray(parsed.portfolio.collections)
              ? parsed.portfolio.collections.length
              : 0,
            handLoanCount: Array.isArray(parsed.portfolio.handLoans)
              ? parsed.portfolio.handLoans.length
              : 0,
            sizeBytes: stat.size,
          });
        }
      } catch {
        // Skip corrupt snapshot file
      }
    }
    return summaries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch {
    return [];
  }
}

let lastAutoDailyDate = '';

function ensureDailySnapshot(state: LenderPortfolioState): void {
  const today = offsetIsoDate(0);
  if (lastAutoDailyDate === today) return;
  try {
    ensureBackupDir();
    const existing = fs
      .readdirSync(BACKUP_DIR)
      .some((f) => f.includes(`snap-${today}`) && f.includes('daily-auto'));
    if (!existing) {
      createSnapshot(state, 'Daily Auto Backup');
    }
    lastAutoDailyDate = today;
  } catch {
    // Ignore auto snapshot check failures
  }
}

function validateBackupPortfolio(candidate: unknown): LenderPortfolioState | null {
  if (!candidate || typeof candidate !== 'object') return null;
  const obj = candidate as Record<string, unknown>;
  const p = (
    obj.portfolio && typeof obj.portfolio === 'object' ? obj.portfolio : obj
  ) as Partial<LenderPortfolioState>;

  if (
    !p.lender ||
    typeof p.lender !== 'object' ||
    !Array.isArray(p.lender.firms) ||
    p.lender.firms.length < 1 ||
    !Array.isArray(p.loans) ||
    !Array.isArray(p.collections)
  ) {
    return null;
  }

  const cleanedFirms = p.lender.firms.map((f) => cleanText(f, 70)).filter(Boolean);

  return {
    lender: {
      businessName: cleanText(p.lender.businessName, 80) || 'RAMESHWARI FINANCIERS',
      firms: cleanedFirms.length > 0 ? cleanedFirms : ['Rameshwari Financiers'],
      branchCity: cleanText(p.lender.branchCity, 60) || 'Pune, Maharashtra',
      upiHandle: cleanText(p.lender.upiHandle, 80) || 'rameshwarifinanciers@okhdfcbank',
      supportPhone: cleanText(p.lender.supportPhone, 24) || '+91 98220 11004',
      registrationNo: cleanText(p.lender.registrationNo, 60) || 'MH-NBFC-3W-2019/0482',
    },
    loans: p.loans,
    collections: p.collections,
    handLoans: Array.isArray(p.handLoans) ? p.handLoans : [],
    handLoanPayments: Array.isArray(p.handLoanPayments) ? p.handLoanPayments : [],
    officeCashbook: Array.isArray(p.officeCashbook) ? p.officeCashbook : [],
    investors: Array.isArray(p.investors) ? p.investors : [],
    investorPayouts: Array.isArray(p.investorPayouts) ? p.investorPayouts : [],
    serverTimestamp: new Date().toISOString(),
  };
}

function saveStore(state: LenderPortfolioState): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    state.serverTimestamp = new Date().toISOString();
    const tmpPath = `${STORE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf-8');
    fs.renameSync(tmpPath, STORE_PATH);
    ensureDailySnapshot(state);
  } catch (err) {
    console.error('Failed to persist store:', err);
  }
}

let portfolioState: LenderPortfolioState = loadStore();
ensureDailySnapshot(portfolioState);

const sseClients = new Set<Response>();

function broadcastState(eventType: string, meta?: Record<string, unknown>): void {
  portfolioState.serverTimestamp = new Date().toISOString();
  const payload = JSON.stringify({
    eventType,
    meta: meta ?? {},
    portfolio: portfolioState,
  });
  for (const client of sseClients) {
    try {
      client.write(`event: portfolio\ndata: ${payload}\n\n`);
    } catch {
      sseClients.delete(client);
    }
  }
}

function cleanText(input: unknown, maxLen: number): string {
  if (typeof input !== 'string') return '';
  return input.trim().replace(/[<>]/g, '').slice(0, maxLen);
}

function parsePaymentIsoDate(rawDate: unknown): { isoTimestamp: string; isoDateOnly: string } | null {
  const cleaned = cleanText(rawDate, 10);
  if (!cleaned) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) return null;
  const parsed = new Date(`${cleaned}T12:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== cleaned) return null;
  // Allow +1 UTC day so Indian Standard Time (UTC+5:30) early-morning dates are always accepted
  const maxAllowedDate = offsetIsoDate(1);
  if (cleaned < '2015-01-01' || cleaned > maxAllowedDate) return null;
  return { isoTimestamp: parsed.toISOString(), isoDateOnly: cleaned };
}

async function startServer(): Promise<void> {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '12mb' }));
  app.use(
    '/src/assets/images',
    express.static(path.resolve(__dirname, 'src/assets/images'), { maxAge: '7d' }),
  );

  app.get('/api/stream', (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    sseClients.add(res);
    if (ensureBackdatedCollectionsForPortfolio(portfolioState)) {
      saveStore(portfolioState);
    }
    portfolioState.serverTimestamp = new Date().toISOString();
    res.write(
      `event: portfolio\ndata: ${JSON.stringify({
        eventType: 'connected',
        portfolio: portfolioState,
      })}\n\n`,
    );

    const keepAlive = setInterval(() => {
      try {
        res.write(`: heartbeat ${Date.now()}\n\n`);
      } catch {
        clearInterval(keepAlive);
        sseClients.delete(res);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
  });

  app.get('/api/portfolio', (_req: Request, res: Response) => {
    if (ensureBackdatedCollectionsForPortfolio(portfolioState)) {
      saveStore(portfolioState);
    }
    portfolioState.serverTimestamp = new Date().toISOString();
    res.json(portfolioState);
  });

  // Update the 3 lending firm names and sync existing loans, collections & hand loans
  app.patch('/api/firms', (req: Request, res: Response) => {
    const incoming = req.body?.firms;
    if (!Array.isArray(incoming) || incoming.length !== 3) {
      res.status(400).json({ error: 'Please provide exactly 3 firm names.' });
      return;
    }
    const cleaned = incoming.map((name) => cleanText(name, 70));
    if (cleaned.some((n) => n.length < 2)) {
      res.status(400).json({ error: 'Each firm name must be at least 2 characters.' });
      return;
    }

    const oldFirms = portfolioState.lender.firms;
    portfolioState.lender.firms = cleaned;

    for (const loan of portfolioState.loans) {
      const idx = oldFirms.indexOf(loan.firmName);
      if (idx !== -1) loan.firmName = cleaned[idx];
    }
    for (const col of portfolioState.collections) {
      const idx = oldFirms.indexOf(col.firmName);
      if (idx !== -1) col.firmName = cleaned[idx];
    }
    for (const hl of portfolioState.handLoans) {
      const idx = oldFirms.indexOf(hl.firmName);
      if (idx !== -1) hl.firmName = cleaned[idx];
    }
    for (const hlp of portfolioState.handLoanPayments) {
      const idx = oldFirms.indexOf(hlp.firmName);
      if (idx !== -1) hlp.firmName = cleaned[idx];
    }
    for (const cb of portfolioState.officeCashbook ?? []) {
      const idx = oldFirms.indexOf(cb.firmName);
      if (idx !== -1) cb.firmName = cleaned[idx];
    }
    for (const inv of portfolioState.investors ?? []) {
      const idx = oldFirms.indexOf(inv.firmName);
      if (idx !== -1) inv.firmName = cleaned[idx];
    }
    for (const ivp of portfolioState.investorPayouts ?? []) {
      const idx = oldFirms.indexOf(ivp.firmName);
      if (idx !== -1) ivp.firmName = cleaned[idx];
    }

    saveStore(portfolioState);
    broadcastState('firms_updated');
    res.json({ firms: cleaned, portfolio: portfolioState });
  });

  // Record a 3-Wheeler EMI collection / customer payment
  app.post('/api/loans/:loanId/collections', (req: Request, res: Response) => {
    const loanId = cleanText(req.params.loanId, 64);
    const loan = portfolioState.loans.find((l) => l.id === loanId);
    if (!loan) {
      res.status(404).json({ error: '3-wheeler loan account not found.' });
      return;
    }
    if (loan.status === 'Closed' || loan.remainingBalance <= 0) {
      res.status(400).json({ error: 'This loan is already closed and settled.' });
      return;
    }

    const allowedKinds: PaymentKind[] = [
      'Regular EMI',
      'Part Payment',
      'Overdue + Late Fee',
      'Foreclosure',
    ];
    const allowedModes: CollectionMode[] = [
      'UPI',
      'Cash',
      'IMPS / Bank',
      'e-NACH',
      'Cheque',
    ];

    const kind = req.body?.kind as PaymentKind;
    const mode = req.body?.mode as CollectionMode;
    if (!allowedKinds.includes(kind)) {
      res.status(400).json({ error: 'Invalid payment type.' });
      return;
    }
    if (!allowedModes.includes(mode)) {
      res.status(400).json({ error: 'Invalid payment collection mode.' });
      return;
    }

    const rawAmount = roundINR(Number(req.body?.amount));
    if (!Number.isFinite(rawAmount) || rawAmount <= 0 || rawAmount > 1000000) {
      res.status(400).json({ error: 'Enter a valid collection amount in INR.' });
      return;
    }

    const waiveLateFee = Boolean(req.body?.waiveLateFee);
    const referenceId =
      cleanText(req.body?.referenceId, 48) ||
      `${mode === 'UPI' ? 'UPI' : mode === 'Cash' ? 'CASH' : 'REF'}/${crypto.randomInt(10000000, 99999999)}`;
    const collectedBy = cleanText(req.body?.collectedBy, 60) || loan.fieldAgent || 'Branch Desk';
    const note = cleanText(req.body?.note, 160);
    const paidDueDate = loan.nextDueDate;

    const rawPaymentDate = req.body?.paymentDate;
    let paymentTimestamp = new Date().toISOString();
    if (rawPaymentDate !== undefined && rawPaymentDate !== '') {
      const parsedDate = parsePaymentIsoDate(rawPaymentDate);
      if (!parsedDate) {
        res.status(400).json({ error: 'Payment date must be a valid date today or in the past.' });
        return;
      }
      paymentTimestamp = parsedDate.isoTimestamp;
    }

    let lateFeePaid = 0;
    let appliedToBalance = 0;
    let totalAmount = rawAmount;

    if (kind === 'Foreclosure') {
      lateFeePaid = waiveLateFee ? 0 : Math.min(rawAmount, loan.lateFeeDue);
      totalAmount = rawAmount;
      appliedToBalance = Math.max(0, totalAmount - lateFeePaid);
      loan.remainingBalance = 0;
      loan.lateFeeDue = 0;
      loan.emisPaid = loan.totalEmis;
      loan.status = 'Closed';
      loan.vehicle.hypothecationStatus = 'NOC Issued';
    } else {
      const pendingFee = waiveLateFee ? 0 : loan.lateFeeDue;
      if (waiveLateFee) {
        loan.lateFeeDue = 0;
      }
      if (pendingFee > 0 && (kind === 'Overdue + Late Fee' || rawAmount > loan.emiAmount)) {
        lateFeePaid = Math.min(rawAmount, pendingFee);
        loan.lateFeeDue = Math.max(0, loan.lateFeeDue - lateFeePaid);
      }

      appliedToBalance = Math.min(loan.remainingBalance, Math.max(0, rawAmount - lateFeePaid));
      totalAmount = appliedToBalance + lateFeePaid;
      loan.remainingBalance = Math.max(0, loan.remainingBalance - appliedToBalance);

      if (loan.remainingBalance <= 0) {
        loan.remainingBalance = 0;
        loan.lateFeeDue = 0;
        loan.emisPaid = loan.totalEmis;
        loan.status = 'Closed';
        loan.vehicle.hypothecationStatus = 'NOC Issued';
      } else if (appliedToBalance >= Math.round(loan.emiAmount * 0.9)) {
        const emisCovered = Math.max(1, Math.floor(appliedToBalance / loan.emiAmount));
        loan.emisPaid = Math.min(loan.totalEmis - 1, loan.emisPaid + emisCovered);
        loan.nextDueDate = advanceDueDate(loan.nextDueDate, loan.frequency, emisCovered);
        const daysLeft = Math.ceil(
          (new Date(`${loan.nextDueDate}T23:59:59Z`).getTime() - Date.now()) /
            (1000 * 60 * 60 * 24),
        );
        loan.status = daysLeft < 0 ? 'Overdue' : daysLeft <= 7 ? 'Due Soon' : 'Active';
      }
    }

    loan.totalCollected = roundINR(loan.totalCollected + totalAmount);
    if (!loan.lastPaymentDate || paymentTimestamp > loan.lastPaymentDate) {
      loan.lastPaymentDate = paymentTimestamp;
    }

    const principalRatio =
      loan.totalPayable > 0 ? loan.principalAmount / loan.totalPayable : 0.78;
    const principalComponent = roundINR(appliedToBalance * principalRatio);
    const interestComponent = Math.max(0, appliedToBalance - principalComponent);

    const record: CollectionRecord = {
      id: `col-${Date.now()}-${crypto.randomInt(100, 999)}`,
      receiptNumber: `RF-RCP-${crypto.randomInt(1000, 9999)}`,
      loanId: loan.id,
      loanNumber: loan.loanNumber,
      firmName: loan.firmName,
      borrowerName: loan.borrower.fullName,
      rtoNumber: loan.vehicle.rtoNumber,
      date: paymentTimestamp,
      dueDate: paidDueDate,
      kind,
      mode,
      totalAmount,
      principalComponent,
      interestComponent,
      lateFeePaid,
      balanceAfter: loan.remainingBalance,
      referenceId,
      collectedBy,
      note: note || undefined,
    };

    portfolioState.collections.unshift(record);
    portfolioState.collections.sort((a, b) => b.date.localeCompare(a.date));
    saveStore(portfolioState);
    broadcastState('collection_recorded', { loanId: loan.id, receiptNumber: record.receiptNumber });

    res.status(201).json({
      collection: record,
      loan,
      portfolio: portfolioState,
    });
  });

  // Disburse / Create a new Indian 3-wheeler loan (Simple Interest + Firm Name)
  app.post('/api/loans', (req: Request, res: Response) => {
    const firmName = cleanText(req.body?.firmName, 70) || portfolioState.lender.firms[0];
    const fullName = cleanText(req.body?.fullName, 70);
    const mobile = cleanText(req.body?.mobile, 20);
    const address = cleanText(req.body?.address, 240);
    const city = cleanText(req.body?.city, 40);
    const area = cleanText(req.body?.area, 60);
    const pincode = cleanText(req.body?.pincode, 10).replace(/\D/g, '').slice(0, 6);
    const aadhaarLast4 = cleanText(req.body?.aadhaarLast4, 4).replace(/\D/g, '') || '0000';
    const guarantorName = cleanText(req.body?.guarantorName, 70) || 'Verified Guarantor';
    const guarantorMobile = cleanText(req.body?.guarantorMobile, 20) || '+91 98000 00000';

    const category = req.body?.category as VehicleCategory;
    const allowedCategories: VehicleCategory[] = [
      'Passenger Auto',
      'E-Rickshaw',
      'Cargo 3-Wheeler',
    ];
    if (!allowedCategories.includes(category)) {
      res.status(400).json({ error: 'Select a valid 3-wheeler category.' });
      return;
    }

    const fuelType = req.body?.fuelType as FuelType;
    const allowedFuels: FuelType[] = ['CNG', 'Electric', 'Diesel', 'LPG', 'Petrol'];
    if (!allowedFuels.includes(fuelType)) {
      res.status(400).json({ error: 'Select a valid fuel type.' });
      return;
    }

    const make = cleanText(req.body?.make, 40);
    const model = cleanText(req.body?.model, 60);
    const rtoNumber = cleanText(req.body?.rtoNumber, 24).toUpperCase();
    const year = Math.floor(Number(req.body?.year) || 2026);
    const hasFinanceAmount =
      req.body?.financeAmount !== undefined && req.body?.financeAmount !== '';
    const onRoadPrice = hasFinanceAmount
      ? roundINR(Number(req.body.financeAmount))
      : roundINR(Number(req.body?.onRoadPrice));
    const downPayment = hasFinanceAmount ? 0 : roundINR(Number(req.body?.downPayment) || 0);
    const interestRatePa = Number(req.body?.interestRatePa);
    const tenureMonths = Math.floor(Number(req.body?.tenureMonths));
    const frequency = (req.body?.frequency as RepaymentFrequency) || 'Monthly';
    const fieldAgent = cleanText(req.body?.fieldAgent, 50) || 'Srikanth Dhoot';
    const registerPageNo = cleanText(req.body?.registerPageNo, 40);

    const todayIso = offsetIsoDate(0);
    const rawDisbursementDate = cleanText(req.body?.disbursementDate, 10);
    let disbursementDate = todayIso;
    if (rawDisbursementDate) {
      const parsedDisb = parsePaymentIsoDate(rawDisbursementDate);
      if (!parsedDisb) {
        res.status(400).json({
          error: 'Loan disbursement date must be a valid date (2015 or later, up to today).',
        });
        return;
      }
      disbursementDate = parsedDisb.isoDateOnly;
    }

    if (firmName.length < 2) {
      res.status(400).json({ error: 'Please select a valid lending firm name.' });
      return;
    }
    if (fullName.length < 2 || mobile.length < 10) {
      res.status(400).json({ error: 'Enter borrower full name and valid 10-digit mobile number.' });
      return;
    }
    if (make.length < 2 || model.length < 1 || rtoNumber.length < 6) {
      res.status(400).json({ error: 'Enter 3-wheeler make, model, and valid RTO registration number.' });
      return;
    }
    const normalizedNewRto = rtoNumber.replace(/[^A-Z0-9]/g, '');
    const duplicateActiveRto = portfolioState.loans.find(
      (l) =>
        l.status !== 'Closed' &&
        l.vehicle.rtoNumber.replace(/[^A-Z0-9]/g, '') === normalizedNewRto,
    );
    if (duplicateActiveRto) {
      res.status(400).json({
        error: `Active loan ${duplicateActiveRto.loanNumber} already exists for RTO ${duplicateActiveRto.vehicle.rtoNumber}. Enter a different 2nd vehicle RTO number, or use Top-Up / Refinance from the Passbook.`,
      });
      return;
    }
    if (!Number.isFinite(onRoadPrice) || onRoadPrice < 10000 || onRoadPrice > 1200000) {
      res.status(400).json({ error: 'Finance amount must be between ₹10,000 and ₹12,00,000.' });
      return;
    }
    if (downPayment < 0 || downPayment > onRoadPrice - 10000) {
      res.status(400).json({ error: 'Finance amount must be at least ₹10,000.' });
      return;
    }
    if (!Number.isFinite(interestRatePa) || interestRatePa < 0 || interestRatePa > 48) {
      res.status(400).json({ error: 'Simple interest rate must be between 0% and 48% p.a.' });
      return;
    }
    if (!Number.isFinite(tenureMonths) || tenureMonths < 1 || tenureMonths > 120) {
      res.status(400).json({ error: 'Tenure must be between 1 and 120 months.' });
      return;
    }

    const quote = calculateLoanQuote(
      onRoadPrice,
      downPayment,
      interestRatePa,
      tenureMonths,
      frequency,
    );

    const rawEmisPaid = Math.floor(Number(req.body?.emisPaid) || 0);
    if (rawEmisPaid < 0 || rawEmisPaid > quote.totalEmis) {
      res.status(400).json({
        error: `EMIs already paid must be between 0 and ${quote.totalEmis}.`,
      });
      return;
    }
    const emisPaid = rawEmisPaid;
    const totalCollected = Math.min(quote.totalPayable, roundINR(emisPaid * quote.emiAmount));
    const remainingBalance =
      emisPaid >= quote.totalEmis ? 0 : Math.max(0, quote.totalPayable - totalCollected);

    const rawNextDue = cleanText(req.body?.nextDueDate, 10);
    let nextDueDate = advanceDueDate(disbursementDate, frequency, emisPaid + 1);
    if (rawNextDue) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(rawNextDue)) {
        res.status(400).json({ error: 'Next EMI due date must be a valid YYYY-MM-DD date.' });
        return;
      }
      const parsedNext = new Date(`${rawNextDue}T12:00:00.000Z`);
      if (Number.isNaN(parsedNext.getTime()) || parsedNext.toISOString().slice(0, 10) !== rawNextDue) {
        res.status(400).json({ error: 'Next EMI due date is invalid.' });
        return;
      }
      nextDueDate = rawNextDue;
    }

    const rawLateFee = Math.max(0, roundINR(Number(req.body?.lateFeeDue) || 0));
    const lateFeeDue = remainingBalance <= 0 ? 0 : rawLateFee;

    let status: ThreeWheelerLoan['status'] = 'Active';
    if (remainingBalance <= 0) {
      status = 'Closed';
    } else {
      const daysLeft = Math.ceil(
        (new Date(`${nextDueDate}T23:59:59Z`).getTime() - Date.now()) / (1000 * 60 * 60 * 24),
      );
      status = daysLeft < 0 ? 'Overdue' : daysLeft <= 7 ? 'Due Soon' : 'Active';
    }

    const lastPaymentDateIso =
      emisPaid > 0
        ? new Date(`${advanceDueDate(disbursementDate, frequency, emisPaid)}T12:00:00.000Z`).toISOString()
        : new Date(`${disbursementDate}T12:00:00.000Z`).toISOString();

    const disbYear = disbursementDate.slice(0, 4);

    const newLoan: ThreeWheelerLoan = {
      id: `ln-${Date.now()}-${crypto.randomInt(100, 999)}`,
      loanNumber: `RF-${disbYear}-${crypto.randomInt(1300, 9999)}`,
      firmName,
      borrower: {
        fullName,
        mobile: mobile.startsWith('+91') ? mobile : `+91 ${mobile}`,
        address: address || undefined,
        city,
        area,
        pincode: pincode || undefined,
        aadhaarLast4: aadhaarLast4.padStart(4, '0'),
        guarantorName,
        guarantorMobile,
      },
      vehicle: {
        category,
        make,
        model,
        fuelType,
        year,
        rtoNumber,
        chassisLast6: String(crypto.randomInt(100000, 999999)),
        onRoadPrice,
        downPayment,
        hypothecationStatus: status === 'Closed' ? 'NOC Issued' : 'HP Active',
        insuranceValidTill: offsetIsoDate(365),
        imageUrl: VEHICLE_IMAGES[category],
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
      emisPaid,
      totalEmis: quote.totalEmis,
      lateFeeDue,
      disbursementDate,
      nextDueDate,
      lastPaymentDate: lastPaymentDateIso,
      status,
      fieldAgent,
      registerPageNo: registerPageNo || undefined,
    };

    portfolioState.loans.unshift(newLoan);
    if (newLoan.emisPaid > 0) {
      ensureBackdatedCollectionsForPortfolio(portfolioState);
    }
    saveStore(portfolioState);
    broadcastState('loan_disbursed', { loanId: newLoan.id });

    res.status(201).json({ loan: newLoan, portfolio: portfolioState });
  });

  // Create a new Hand Loan with Simple Interest (ONLY for active EMI-paying 3W customers)
  app.post('/api/handloans', (req: Request, res: Response) => {
    const linkedLoanId = cleanText(req.body?.linkedLoanId, 64);
    const linkedLoan = portfolioState.loans.find((l) => l.id === linkedLoanId);

    if (!linkedLoan) {
      res.status(400).json({
        error: 'Select an existing 3-wheeler loan customer. Hand loans are only given to customers paying EMI.',
      });
      return;
    }

    if (
      linkedLoan.status === 'Closed' ||
      linkedLoan.remainingBalance <= 0 ||
      linkedLoan.emisPaid < 1
    ) {
      res.status(400).json({
        error: `${linkedLoan.borrower.fullName} is not eligible — hand loans can only be given to active 3-wheeler customers who are paying EMIs.`,
      });
      return;
    }

    const firmName = cleanText(req.body?.firmName, 70) || linkedLoan.firmName;
    const borrowerName = linkedLoan.borrower.fullName;
    const mobile = linkedLoan.borrower.mobile;
    const city = linkedLoan.borrower.city || 'Pune';
    const linkedRtoNumber = linkedLoan.vehicle.rtoNumber;
    const referencePerson =
      cleanText(req.body?.referencePerson, 60) || linkedLoan.borrower.guarantorName || 'Direct Office';
    const purpose = cleanText(req.body?.purpose, 100) || 'Working Capital / Hand Loan';
    const notes = cleanText(req.body?.notes, 160);

    const principalAmount = roundINR(Number(req.body?.principalAmount));
    const interestRate = Number(req.body?.interestRate);
    const rateUnit = (req.body?.rateUnit as HandLoanRateUnit) || 'Per Month';
    const durationMonths = Math.floor(Number(req.body?.durationMonths) || 3);
    const disbursementDate = cleanText(req.body?.disbursementDate, 10) || offsetIsoDate(0);

    if (!Number.isFinite(principalAmount) || principalAmount < 1000 || principalAmount > 1000000) {
      res.status(400).json({ error: 'Hand loan principal must be between ₹1,000 and ₹10,00,000.' });
      return;
    }
    if (!Number.isFinite(interestRate) || interestRate < 0 || interestRate > 60) {
      res.status(400).json({ error: 'Enter a valid simple interest rate.' });
      return;
    }
    if (rateUnit !== 'Per Month' && rateUnit !== 'Per Annum') {
      res.status(400).json({ error: 'Invalid interest rate unit.' });
      return;
    }
    if (!Number.isFinite(durationMonths) || durationMonths < 1 || durationMonths > 36) {
      res.status(400).json({ error: 'Duration must be between 1 and 36 months.' });
      return;
    }

    const dueDate = advanceDueDate(disbursementDate, 'Monthly', durationMonths);
    const dueDelta = Math.ceil(
      (new Date(`${dueDate}T23:59:59Z`).getTime() - Date.now()) / (1000 * 60 * 60 * 24),
    );

    const newHandLoan: HandLoan = {
      id: `hl-${Date.now()}-${crypto.randomInt(100, 999)}`,
      loanNumber: `RF-HL-${crypto.randomInt(400, 9999)}`,
      linkedLoanId: linkedLoan.id,
      firmName,
      borrowerName,
      mobile,
      city,
      linkedRtoNumber,
      referencePerson,
      purpose,
      principalAmount,
      remainingPrincipal: principalAmount,
      interestRate,
      rateUnit,
      durationMonths,
      disbursementDate,
      dueDate,
      lastInterestSettledDate: disbursementDate,
      totalInterestPaid: 0,
      totalPrincipalPaid: 0,
      status: dueDelta < 0 ? 'Overdue' : 'Active',
      notes: notes || undefined,
    };

    portfolioState.handLoans.unshift(newHandLoan);
    saveStore(portfolioState);
    broadcastState('handloan_created', { handLoanId: newHandLoan.id });

    res.status(201).json({ handLoan: newHandLoan, portfolio: portfolioState });
  });

  // Record a Hand Loan Payment (Interest Only, Principal + Interest, or Full Settlement)
  app.post('/api/handloans/:handLoanId/payments', (req: Request, res: Response) => {
    const handLoanId = cleanText(req.params.handLoanId, 64);
    const hl = portfolioState.handLoans.find((item) => item.id === handLoanId);
    if (!hl) {
      res.status(404).json({ error: 'Hand loan account not found.' });
      return;
    }
    if (hl.status === 'Closed' || hl.remainingPrincipal <= 0) {
      res.status(400).json({ error: 'This hand loan is already closed.' });
      return;
    }

    const allowedKinds: HandLoanPaymentKind[] = [
      'Interest Only',
      'Principal + Interest',
      'Full Settlement',
    ];
    const allowedModes: CollectionMode[] = [
      'UPI',
      'Cash',
      'IMPS / Bank',
      'e-NACH',
      'Cheque',
    ];

    const kind = req.body?.kind as HandLoanPaymentKind;
    const mode = req.body?.mode as CollectionMode;
    if (!allowedKinds.includes(kind)) {
      res.status(400).json({ error: 'Invalid hand loan payment type.' });
      return;
    }
    if (!allowedModes.includes(mode)) {
      res.status(400).json({ error: 'Invalid payment mode.' });
      return;
    }

    const live = computeHandLoanLive(hl, Date.now());
    let interestPaid = Math.max(0, roundINR(Number(req.body?.interestPaid ?? 0)));
    let principalPaid = Math.max(0, roundINR(Number(req.body?.principalPaid ?? 0)));

    if (kind === 'Full Settlement') {
      interestPaid =
        req.body?.interestPaid !== undefined
          ? Math.max(0, roundINR(Number(req.body.interestPaid)))
          : live.accruedInterestDue;
      principalPaid =
        req.body?.principalPaid !== undefined
          ? Math.max(0, roundINR(Number(req.body.principalPaid)))
          : hl.remainingPrincipal;
      if (principalPaid + interestPaid <= 0) {
        res.status(400).json({ error: 'Enter a valid settlement amount greater than ₹0.' });
        return;
      }
    } else if (kind === 'Interest Only') {
      principalPaid = 0;
      if (interestPaid <= 0) {
        res.status(400).json({ error: 'Enter a valid interest amount greater than ₹0.' });
        return;
      }
    } else {
      principalPaid = Math.min(hl.remainingPrincipal, principalPaid);
      if (principalPaid + interestPaid <= 0) {
        res.status(400).json({ error: 'Enter principal and/or interest amount greater than ₹0.' });
        return;
      }
    }

    const totalAmount = principalPaid + interestPaid;
    const referenceId =
      cleanText(req.body?.referenceId, 48) ||
      `${mode === 'UPI' ? 'UPI' : mode === 'Cash' ? 'CASH' : 'REF'}/${crypto.randomInt(10000000, 99999999)}`;
    const note = cleanText(req.body?.note, 160);

    const rawPaymentDate = req.body?.paymentDate;
    let paymentTimestamp = new Date().toISOString();
    let paymentDateOnly = offsetIsoDate(0);
    if (rawPaymentDate !== undefined && rawPaymentDate !== '') {
      const parsedDate = parsePaymentIsoDate(rawPaymentDate);
      if (!parsedDate) {
        res.status(400).json({ error: 'Payment date must be a valid date today or in the past.' });
        return;
      }
      paymentTimestamp = parsedDate.isoTimestamp;
      paymentDateOnly = parsedDate.isoDateOnly;
    }

    hl.remainingPrincipal =
      kind === 'Full Settlement' ? 0 : Math.max(0, hl.remainingPrincipal - principalPaid);
    hl.totalPrincipalPaid = roundINR(hl.totalPrincipalPaid + principalPaid);
    hl.totalInterestPaid = roundINR(hl.totalInterestPaid + interestPaid);

    if (interestPaid > 0 || kind === 'Full Settlement') {
      if (!hl.lastInterestSettledDate || paymentDateOnly > hl.lastInterestSettledDate) {
        hl.lastInterestSettledDate = paymentDateOnly;
      }
    }
    if (hl.remainingPrincipal <= 0 || kind === 'Full Settlement') {
      hl.remainingPrincipal = 0;
      hl.status = 'Closed';
    }

    const payment: HandLoanPayment = {
      id: `hlp-${Date.now()}-${crypto.randomInt(100, 999)}`,
      receiptNumber: `RF-HLR-${crypto.randomInt(1000, 9999)}`,
      handLoanId: hl.id,
      loanNumber: hl.loanNumber,
      firmName: hl.firmName,
      borrowerName: hl.borrowerName,
      date: paymentTimestamp,
      kind,
      mode,
      totalAmount,
      principalPaid,
      interestPaid,
      remainingPrincipalAfter: hl.remainingPrincipal,
      referenceId,
      note: note || undefined,
    };

    portfolioState.handLoanPayments.unshift(payment);
    portfolioState.handLoanPayments.sort((a, b) => b.date.localeCompare(a.date));
    saveStore(portfolioState);
    broadcastState('handloan_payment_recorded', {
      handLoanId: hl.id,
      receiptNumber: payment.receiptNumber,
    });

    res.status(201).json({ payment, handLoan: hl, portfolio: portfolioState });
  });

  // Bulk import 3-Wheeler loans from Excel / CSV (supports 400+ customers in one upload)
  app.post('/api/loans/bulk', (req: Request, res: Response) => {
    const rows = req.body?.loans;
    const replaceExisting = Boolean(req.body?.replaceExisting);
    const syncFirmsFromFile = Boolean(req.body?.syncFirmsFromFile);

    if (!Array.isArray(rows) || rows.length === 0) {
      res.status(400).json({ error: 'Upload at least 1 valid loan row to import.' });
      return;
    }
    if (rows.length > 2000) {
      res.status(400).json({ error: 'Maximum 2,000 customers can be imported in a single upload.' });
      return;
    }

    const allowedCategories: VehicleCategory[] = [
      'Passenger Auto',
      'E-Rickshaw',
      'Cargo 3-Wheeler',
    ];
    const allowedFuels: FuelType[] = ['CNG', 'Electric', 'Diesel', 'LPG', 'Petrol'];
    const allowedFreqs: RepaymentFrequency[] = ['Monthly', 'Weekly'];

    const createdLoans: ThreeWheelerLoan[] = [];
    const errors: string[] = [];
    const discoveredFirms = new Set<string>();

    rows.forEach((row: Record<string, unknown>, idx: number) => {
      const rowNum = idx + 1;
      const firmName = cleanText(row?.firmName, 70) || portfolioState.lender.firms[0];
      const fullName = cleanText(row?.fullName, 70);
      const rawMobile = cleanText(row?.mobile, 24);
      const address = cleanText(row?.address, 240);
      const city = cleanText(row?.city, 40);
      const area = cleanText(row?.area, 60);
      const pincode = cleanText(row?.pincode, 10).replace(/\D/g, '').slice(0, 6);
      const aadhaarLast4 = cleanText(row?.aadhaarLast4, 4).replace(/\D/g, '') || '0000';
      const guarantorName = cleanText(row?.guarantorName, 70) || 'Verified Guarantor';
      const guarantorMobile = cleanText(row?.guarantorMobile, 24) || '+91 98000 00000';

      if (fullName.length < 2) {
        errors.push(`Row ${rowNum}: Borrower name is required.`);
        return;
      }
      const digitsOnly = rawMobile.replace(/\D/g, '');
      if (digitsOnly.length < 10) {
        errors.push(`Row ${rowNum} (${fullName}): Valid 10-digit mobile number is required.`);
        return;
      }

      const rawCategory = cleanText(row?.category, 30);
      const category: VehicleCategory = allowedCategories.includes(rawCategory as VehicleCategory)
        ? (rawCategory as VehicleCategory)
        : /rick|ev|elec/i.test(rawCategory)
          ? 'E-Rickshaw'
          : /cargo|load|goods/i.test(rawCategory)
            ? 'Cargo 3-Wheeler'
            : 'Passenger Auto';

      const rawFuel = cleanText(row?.fuelType, 20);
      const fuelType: FuelType = allowedFuels.includes(rawFuel as FuelType)
        ? (rawFuel as FuelType)
        : category === 'E-Rickshaw'
          ? 'Electric'
          : 'CNG';

      const make = cleanText(row?.make, 40) || 'Bajaj';
      const model = cleanText(row?.model, 60) || 'RE Compact 3W';
      const rtoNumber =
        cleanText(row?.rtoNumber, 24).toUpperCase() ||
        `MH 12 RF ${crypto.randomInt(1000, 9999)}`;
      const year = Math.min(2030, Math.max(2010, Math.floor(Number(row?.year) || 2025)));

      let principalInput = roundINR(Number(row?.principalAmount || 0));
      let onRoadPrice = roundINR(Number(row?.onRoadPrice || 0));
      let downPayment = roundINR(Number(row?.downPayment || 0));

      if (principalInput >= 5000 && onRoadPrice <= 0) {
        onRoadPrice = principalInput + Math.max(0, downPayment);
      } else if (onRoadPrice >= 10000) {
        downPayment = Math.max(0, Math.min(onRoadPrice - 5000, downPayment));
        principalInput = onRoadPrice - downPayment;
      } else {
        errors.push(`Row ${rowNum} (${fullName}): Enter valid Principal Amount or On-Road Price.`);
        return;
      }

      const interestRatePa = Number(row?.interestRatePa);
      const validRate =
        Number.isFinite(interestRatePa) && interestRatePa >= 0 && interestRatePa <= 60
          ? interestRatePa
          : 13.5;

      const rawTenure = Math.floor(Number(row?.tenureMonths) || 24);
      const tenureMonths = Math.min(84, Math.max(1, rawTenure));

      const rawFreq = cleanText(row?.frequency, 20);
      const frequency: RepaymentFrequency = allowedFreqs.includes(rawFreq as RepaymentFrequency)
        ? (rawFreq as RepaymentFrequency)
        : 'Monthly';

      const quote = calculateLoanQuote(
        onRoadPrice,
        downPayment,
        validRate,
        tenureMonths,
        frequency,
      );

      const rawEmisPaid = Math.max(0, Math.floor(Number(row?.emisPaid || 0)));
      const emisPaid = Math.min(quote.totalEmis, rawEmisPaid);
      const totalCollected =
        emisPaid >= quote.totalEmis
          ? quote.totalPayable
          : Math.min(quote.totalPayable, emisPaid * quote.emiAmount);
      const remainingBalance = Math.max(0, quote.totalPayable - totalCollected);
      const lateFeeDue = Math.max(0, roundINR(Number(row?.lateFeeDue || 0)));

      const disbInput = cleanText(row?.disbursementDate, 10);
      const disbursementDate = /^\d{4}-\d{2}-\d{2}$/.test(disbInput)
        ? disbInput
        : offsetIsoDate(0);

      const nextDueInput = cleanText(row?.nextDueDate, 10);
      const nextDueDate = /^\d{4}-\d{2}-\d{2}$/.test(nextDueInput)
        ? nextDueInput
        : advanceDueDate(disbursementDate, frequency, Math.max(1, emisPaid + 1));

      let status: ThreeWheelerLoan['status'] = 'Active';
      if (remainingBalance <= 0 || emisPaid >= quote.totalEmis) {
        status = 'Closed';
      } else {
        const daysLeft = Math.ceil(
          (new Date(`${nextDueDate}T23:59:59Z`).getTime() - Date.now()) /
            (1000 * 60 * 60 * 24),
        );
        status = daysLeft < 0 ? 'Overdue' : daysLeft <= 7 ? 'Due Soon' : 'Active';
      }

      const customLoanNo = cleanText(row?.loanNumber, 32);
      const fieldAgent = cleanText(row?.fieldAgent, 50) || 'Srikanth Dhoot';
      const registerPageNo = cleanText(row?.registerPageNo, 40);

      discoveredFirms.add(firmName);

      createdLoans.push({
        id: `ln-imp-${Date.now()}-${idx}-${crypto.randomInt(100, 999)}`,
        loanNumber: customLoanNo || `RF-${year}-${String(1400 + idx).padStart(4, '0')}`,
        firmName,
        borrower: {
          fullName,
          mobile: rawMobile.startsWith('+') ? rawMobile : `+91 ${digitsOnly.slice(-10)}`,
          address: address || undefined,
          city,
          area,
          pincode: pincode || undefined,
          aadhaarLast4: aadhaarLast4.padStart(4, '0'),
          guarantorName,
          guarantorMobile,
        },
        vehicle: {
          category,
          make,
          model,
          fuelType,
          year,
          rtoNumber,
          chassisLast6: String(crypto.randomInt(100000, 999999)),
          onRoadPrice,
          downPayment,
          hypothecationStatus: status === 'Closed' ? 'NOC Issued' : 'HP Active',
          insuranceValidTill: offsetIsoDate(300),
          imageUrl: VEHICLE_IMAGES[category],
        },
        principalAmount: quote.sanctionedPrincipal,
        interestType: 'Simple Interest',
        interestRatePa: validRate,
        tenureMonths,
        frequency,
        emiAmount: quote.emiAmount,
        totalPayable: quote.totalPayable,
        totalInterest: quote.totalInterest,
        remainingBalance,
        totalCollected,
        emisPaid,
        totalEmis: quote.totalEmis,
        lateFeeDue: status === 'Closed' ? 0 : lateFeeDue,
        disbursementDate,
        nextDueDate,
        lastPaymentDate: new Date().toISOString(),
        status,
        fieldAgent,
        registerPageNo: registerPageNo || undefined,
      });
    });

    if (createdLoans.length === 0) {
      res.status(400).json({
        error: errors[0] || 'No valid customer loan rows found in your upload.',
        errors: errors.slice(0, 20),
      });
      return;
    }

    if (replaceExisting) {
      portfolioState.loans = createdLoans;
      portfolioState.collections = [];
    } else {
      portfolioState.loans = [...createdLoans, ...portfolioState.loans];
    }
    ensureBackdatedCollectionsForPortfolio(portfolioState);

    if (syncFirmsFromFile && discoveredFirms.size > 0) {
      const mergedFirms = Array.from(discoveredFirms);
      for (const existingFirm of portfolioState.lender.firms) {
        if (mergedFirms.length >= 3) break;
        if (!mergedFirms.includes(existingFirm)) mergedFirms.push(existingFirm);
      }
      portfolioState.lender.firms = mergedFirms;
    }

    saveStore(portfolioState);
    broadcastState('loans_bulk_imported', { importedCount: createdLoans.length });

    res.status(201).json({
      importedCount: createdLoans.length,
      skippedCount: errors.length,
      errors: errors.slice(0, 20),
      portfolio: portfolioState,
    });
  });

  // Scan a paper register photo or scanned PDF using Gemini Vision and return editable customer rows
  app.post('/api/loans/scan-register', async (req: Request, res: Response) => {
    const authedUid = await verifyFirebaseBearerToken(req);
    if (!authedUid) {
      res.status(401).json({
        error: 'Please sign in with Google to use the Register Scanner.',
      });
      return;
    }

    const parsedFile = parseAndValidateImageDataUrl(req.body?.dataUrl);
    if (!parsedFile) {
      res.status(400).json({
        error:
          'Please upload a clear register photo (JPG, PNG, WebP under 2.5 MB) or scanned PDF (under 4.5 MB).',
      });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'Register Scanner is not active yet because GEMINI_API_KEY is not configured. Please add GEMINI_API_KEY in Settings > Secrets and retry.',
      });
      return;
    }

    const rawDefaults = (req.body?.defaults ?? {}) as Record<string, unknown>;
    const defaultFirm =
      cleanText(rawDefaults.firmName, 70) ||
      portfolioState.lender.firms[0] ||
      'Rameshwari Financiers';
    const defaultCity = cleanText(rawDefaults.city, 40) || portfolioState.lender.branchCity || '';
    const allowedCategories: VehicleCategory[] = [
      'Passenger Auto',
      'E-Rickshaw',
      'Cargo 3-Wheeler',
    ];
    const allowedFuels: FuelType[] = ['CNG', 'Electric', 'Diesel', 'LPG', 'Petrol'];
    const allowedFreqs: RepaymentFrequency[] = ['Monthly', 'Weekly'];

    const defaultCategory: VehicleCategory = allowedCategories.includes(
      rawDefaults.category as VehicleCategory,
    )
      ? (rawDefaults.category as VehicleCategory)
      : 'Passenger Auto';
    const defaultFuel: FuelType = allowedFuels.includes(rawDefaults.fuelType as FuelType)
      ? (rawDefaults.fuelType as FuelType)
      : 'CNG';
    const defaultFreq: RepaymentFrequency = allowedFreqs.includes(
      rawDefaults.frequency as RepaymentFrequency,
    )
      ? (rawDefaults.frequency as RepaymentFrequency)
      : 'Monthly';
    const defaultRate =
      Number.isFinite(Number(rawDefaults.interestRatePa)) &&
      Number(rawDefaults.interestRatePa) >= 1 &&
      Number(rawDefaults.interestRatePa) <= 48
        ? Number(rawDefaults.interestRatePa)
        : 18;
    const defaultTenure =
      Number.isFinite(Number(rawDefaults.tenureMonths)) &&
      Number(rawDefaults.tenureMonths) >= 3 &&
      Number(rawDefaults.tenureMonths) <= 60
        ? Math.round(Number(rawDefaults.tenureMonths))
        : 24;

    const columnHint = cleanText(req.body?.columnHint, 240);
    const todayIso = offsetIsoDate(0);

    const systemInstruction = [
      'You are an expert Indian vehicle-finance clerk digitizing handwritten and printed 3-wheeler auto loan registers and ledger folio cards for RAMESHWARI FINANCIERS.',
      'Carefully inspect the attached image or PDF. It may be EITHER:',
      '  (A) A MULTI-ROW TABULAR REGISTER (many customers on one page, one borrower per row) — extract every customer row.',
      '  (B) A SINGLE-CUSTOMER HIRE-PURCHASE LEDGER FOLIO CARD (one borrower header block at the top with fields like "Ledger Folio", "Name of the Hirer", "Total Amount", "Payable in X Month", "@ Instalment Rs.", "Commencing from", "Registration No.", and a numbered installment payment table below with rows 1..30). For a single-customer ledger folio card, return EXACTLY 1 row in "rows" representing that borrower loan — do NOT return each payment row as a separate customer!',
      'Rules:',
      '1. Skip column header rows, page grand totals, blank lines, and fully struck-out/cancelled entries.',
      '2. For single-customer ledger folio cards: put the folio number (e.g. "102") in registerPageNo; put the full S/O / door number / street address in address; put the short locality/colony in area; count the exact number of filled installment rows (where Amount Paid or Paid Date is filled) into emisPaid; put "@ Instalment Rs." into emiAmount; put "Total Amount" into principalAmount; put "Payable in X Month" into tenureMonths; put "Commencing from" into disbursementDate.',
      '3. Expand common Indian city abbreviations cleanly: "VJA" -> "Vijayawada", "HYD" -> "Hyderabad", "VSP"/"VIZAG" -> "Visakhapatnam", "GNT" -> "Guntur", "PNQ" -> "Pune", "BLR" -> "Bengaluru".',
      '4. If names, areas, cities, or guarantors are written in Hindi (Devanagari), Marathi, Telugu, Gujarati, Tamil, Kannada, or another Indian script, transliterate them accurately into clean Title Case English.',
      '5. Parse Indian number formats accurately: "2,00,000/-" -> 200000, "1.25L" or "1.25 Lakh" -> 125000, "85k" -> 85000, "9800/-" -> 9800.',
      '6. Mobile numbers: extract the 10-digit Indian mobile number (strip +91, 0 prefix, spaces, dashes). If only partial digits are readable, return what is readable and mention it in confidenceNote.',
      '7. Vehicle / RTO numbers: read EVERY letter and digit carefully in Indian format (SS DD LL NNNN, e.g. "AP 39 WB 6691", "MH 12 RT 4821") — never drop a letter. Flag cursive/ambiguous characters (B vs S, D vs O vs 0) in confidenceNote.',
      '8. Interest rate: return annual Simple Interest (% p.a.). Convert monthly rates (e.g. 2% pm -> 24) and note conversion. Return 0 if no % rate is printed (server derives it from principal, tenure, and emiAmount).',
      '9. Dates: output YYYY-MM-DD (DD/MM/YY -> 20YY-MM-DD). On ledger folio cards also extract Row 1 Due Date into firstDueDate to verify the exact start year. Today is ' +
        todayIso +
        '.',
      '10. Do NOT invent missing values — leave absent text fields as "" and absent numbers as 0.',
      '11. Add a concise warning in confidenceNote if any digit, mobile number, RTO letter, name, or amount is smudged/unclear.',
    ].join('\n');

    const userPromptParts = [
      'Extract the customer loan entry (or all customer rows if this is a multi-row register) from this paper page.',
      columnHint ? `User hint about columns on this page: "${columnHint}"` : '',
      `Known lending firms in this office: ${portfolioState.lender.firms.join(', ')}.`,
    ].filter(Boolean);

    const base64Data = parsedFile.buffer.toString('base64');
    const mediaBlock =
      parsedFile.mimeType === 'application/pdf'
        ? {
            type: 'document' as const,
            mime_type: parsedFile.mimeType,
            data: base64Data,
          }
        : {
            type: 'image' as const,
            mime_type: parsedFile.mimeType,
            data: base64Data,
          };

    const SCAN_TIMEOUT_MS = 25_000;
    const startedAt = Date.now();
    let responseText = '';
    let lastError: unknown = null;
    let timedOut = false;

    for (let attempt = 0; attempt < 2; attempt++) {
      const remainingMs = SCAN_TIMEOUT_MS - (Date.now() - startedAt);
      if (remainingMs <= 1500) {
        timedOut = true;
        break;
      }

      const controller = new AbortController();
      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          controller.abort();
          const timeoutErr = new Error('SCAN_TIMEOUT');
          timeoutErr.name = 'TimeoutError';
          reject(timeoutErr);
        }, remainingMs);
      });

      try {
        const interaction = await Promise.race([
          ai.interactions.create(
            {
              model: 'gemini-3.5-flash-lite',
              input: [
                mediaBlock,
                {
                  type: 'text',
                  text: userPromptParts.join('\n'),
                },
              ],
              system_instruction: systemInstruction,
              generation_config: {
                thinking_level: 'medium',
              },
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: REGISTER_SCAN_RESPONSE_SCHEMA,
              },
              store: false,
            },
            { signal: controller.signal },
          ),
          timeoutPromise,
        ]);
        responseText = interaction.output_text || '';
        lastError = null;
        timedOut = false;
        break;
      } catch (err: unknown) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        const isTimeout =
          (err instanceof Error && err.name === 'TimeoutError') || /SCAN_TIMEOUT/i.test(msg);
        if (isTimeout) {
          timedOut = true;
          break;
        }
        const status =
          typeof err === 'object' && err !== null && 'status' in err
            ? Number((err as { status?: unknown }).status)
            : 0;
        const isTransient =
          status === 503 ||
          status === 502 ||
          status === 504 ||
          /503|UNAVAILABLE|overloaded|ETIMEDOUT|ECONNRESET|fetch failed/i.test(msg);
        const elapsedMs = Date.now() - startedAt;
        if (isTransient && attempt < 1 && elapsedMs < 12_000) {
          await new Promise((r) => setTimeout(r, 600));
          continue;
        }
        break;
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
      }
    }

    if (timedOut) {
      res.status(504).json({
        error:
          'Scanning took longer than 25 seconds. Please check your internet signal and try uploading the photo again.',
      });
      return;
    }

    if (lastError) {
      const msg = lastError instanceof Error ? lastError.message : String(lastError);
      const status =
        typeof lastError === 'object' && lastError !== null && 'status' in lastError
          ? Number((lastError as { status?: unknown }).status)
          : 0;
      console.error('Register scan error:', msg);
      if (status === 403 || status === 401 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)) {
        res.status(403).json({
          error:
            'Gemini API key was rejected. Please verify GEMINI_API_KEY in Settings > Secrets and try again.',
        });
        return;
      }
      if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(msg)) {
        res.status(429).json({
          error:
            'Scanner is momentarily busy (rate limit reached). Please wait 20 seconds and scan this page again.',
        });
        return;
      }
      res.status(502).json({
        error:
          'Could not read this register page right now. Please ensure the photo is bright and clear, then try again.',
      });
      return;
    }

    let parsedJson: { pageNotes?: unknown; rows?: unknown[] } | null = null;
    try {
      parsedJson = JSON.parse(responseText) as { pageNotes?: unknown; rows?: unknown[] };
    } catch {
      const firstBrace = responseText.indexOf('{');
      const lastBrace = responseText.lastIndexOf('}');
      if (firstBrace !== -1 && lastBrace > firstBrace) {
        try {
          parsedJson = JSON.parse(responseText.slice(firstBrace, lastBrace + 1)) as {
            pageNotes?: unknown;
            rows?: unknown[];
          };
        } catch {
          parsedJson = null;
        }
      }
    }

    if (!parsedJson || !Array.isArray(parsedJson.rows)) {
      res.status(422).json({
        error:
          'Could not detect a readable customer table on this page. Try taking a closer, well-lit photo straight above the register.',
      });
      return;
    }

    const normalizeIso = (val: unknown): string => {
      const raw = cleanText(val, 20);
      let candidate = raw;
      const dmy = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/.exec(raw);
      if (dmy) {
        const dd = dmy[1].padStart(2, '0');
        const mm = dmy[2].padStart(2, '0');
        const yy = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
        candidate = `${yy}-${mm}-${dd}`;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(candidate)) return '';
      const d = new Date(`${candidate}T12:00:00.000Z`);
      if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== candidate) return '';
      if (candidate < '2015-01-01' || candidate > '2035-12-31') return '';
      return candidate;
    };

    const subtractOneMonthIso = (iso: string): string => {
      const [y, m, day] = iso.split('-').map(Number);
      const prevYear = m === 1 ? y - 1 : y;
      const prevMonth = m === 1 ? 12 : m - 1;
      const maxDay = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
      const clampedDay = Math.min(day, maxDay);
      return `${String(prevYear).padStart(4, '0')}-${String(prevMonth).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
    };

    const normalizeMobileInput = (val: unknown): string => {
      const digits = cleanText(val, 24).replace(/\D/g, '');
      if (digits.length >= 10) {
        return digits.slice(-10);
      }
      return digits;
    };

    const sanitizedRows = parsedJson.rows
      .slice(0, 120)
      .map((item) => {
        const row = (item ?? {}) as Record<string, unknown>;
        const registerPageNo = cleanText(row.registerPageNo, 60);
        const fullName = cleanText(row.fullName, 70);
        const mobile = normalizeMobileInput(row.mobile);
        const rtoNumber = cleanText(row.rtoNumber, 24).toUpperCase();
        const firmName = cleanText(row.firmName, 70) || defaultFirm;
        const address = cleanText(row.address, 240);
        const city = cleanText(row.city, 40) || defaultCity;
        const area = cleanText(row.area, 60);
        const guarantorName = cleanText(row.guarantorName, 70);
        const guarantorMobile = normalizeMobileInput(row.guarantorMobile);

        const rawCategory = cleanText(row.category, 30);
        const category: VehicleCategory = allowedCategories.includes(rawCategory as VehicleCategory)
          ? (rawCategory as VehicleCategory)
          : defaultCategory;

        const rawFuel = cleanText(row.fuelType, 30);
        const fuelType: FuelType = allowedFuels.includes(rawFuel as FuelType)
          ? (rawFuel as FuelType)
          : defaultFuel;

        const rawFreq = cleanText(row.frequency, 20);
        const frequency: RepaymentFrequency = allowedFreqs.includes(rawFreq as RepaymentFrequency)
          ? (rawFreq as RepaymentFrequency)
          : defaultFreq;

        const make = cleanText(row.make, 30);
        const model = cleanText(row.model, 40);

        const rawPrincipal = Number(row.principalAmount);
        const principalAmount =
          Number.isFinite(rawPrincipal) && rawPrincipal > 0 ? roundINR(rawPrincipal) : 0;

        const rawDown = Number(row.downPayment);
        const downPayment = Number.isFinite(rawDown) && rawDown > 0 ? roundINR(rawDown) : 0;

        const rawTenure = Number(row.tenureMonths);
        const tenureMonths =
          Number.isFinite(rawTenure) && rawTenure >= 3 && rawTenure <= 60
            ? Math.round(rawTenure)
            : defaultTenure;

        const rawEmi = Number(row.emiAmount);
        const emiAmount = Number.isFinite(rawEmi) && rawEmi > 0 ? roundINR(rawEmi) : 0;

        const rawRate = Number(row.interestRatePa);
        let interestRatePa = defaultRate;
        let derivedRateNote = '';
        if (Number.isFinite(rawRate) && rawRate >= 0.5 && rawRate <= 48) {
          interestRatePa = Math.round(rawRate * 100) / 100;
        } else if (principalAmount >= 5000 && emiAmount > 0) {
          const totalEmis =
            frequency === 'Weekly'
              ? Math.max(4, Math.round((tenureMonths * 52) / 12))
              : tenureMonths;
          const impliedTotalPayable = emiAmount * totalEmis;
          if (impliedTotalPayable >= principalAmount) {
            const years = tenureMonths / 12;
            const impliedInterest = impliedTotalPayable - principalAmount;
            const derivedRate = years > 0 ? (impliedInterest / principalAmount / years) * 100 : 0;
            if (Number.isFinite(derivedRate) && derivedRate >= 0 && derivedRate <= 48) {
              interestRatePa = Math.round(derivedRate * 100) / 100;
              derivedRateNote = `Rate ${interestRatePa}% p.a. derived from ₹${emiAmount.toLocaleString('en-IN')} EMI`;
            }
          }
        }

        const rawEmisPaid = Number(row.emisPaid);
        const emisPaid =
          Number.isFinite(rawEmisPaid) && rawEmisPaid > 0 ? Math.round(rawEmisPaid) : 0;

        const rawLateFee = Number(row.lateFeeDue);
        const lateFeeDue = Number.isFinite(rawLateFee) && rawLateFee > 0 ? roundINR(rawLateFee) : 0;

        let disbursementDate = normalizeIso(row.disbursementDate);
        const firstDueDate = normalizeIso(row.firstDueDate);
        let dateCheckNote = '';
        if (frequency === 'Monthly' && firstDueDate) {
          const expectedStart = subtractOneMonthIso(firstDueDate);
          if (!disbursementDate) {
            disbursementDate = expectedStart;
            dateCheckNote = 'Start date set from Row 1 due date';
          } else {
            const diffDays = Math.abs(
              (Date.parse(`${disbursementDate}T12:00:00Z`) -
                Date.parse(`${expectedStart}T12:00:00Z`)) /
                86_400_000,
            );
            if (diffDays > 15) {
              disbursementDate = expectedStart;
              dateCheckNote = 'Start date aligned to Row 1 due date; please verify';
            }
          }
        }
        const nextDueDate = normalizeIso(row.nextDueDate);
        const baseConfidenceNote = cleanText(row.confidenceNote, 180);
        const confidenceNote = cleanText(
          [baseConfidenceNote, derivedRateNote, dateCheckNote].filter(Boolean).join(' · '),
          180,
        );

        return {
          registerPageNo,
          firmName,
          fullName,
          mobile,
          rtoNumber,
          address,
          city,
          area,
          guarantorName,
          guarantorMobile,
          category,
          fuelType,
          make,
          model,
          principalAmount,
          downPayment,
          emiAmount,
          interestRatePa,
          tenureMonths,
          frequency,
          emisPaid,
          disbursementDate,
          nextDueDate,
          lateFeeDue,
          confidenceNote,
        };
      })
      .filter((r) => r.fullName.length > 0 || r.mobile.length > 0 || r.principalAmount > 0);

    res.json({
      pageNotes: cleanText(parsedJson.pageNotes, 240),
      rawCount: parsedJson.rows.length,
      rows: sanitizedRows,
    });
  });

  // Bulk import Hand Loans from Excel / CSV
  app.post('/api/handloans/bulk', (req: Request, res: Response) => {
    const rows = req.body?.handLoans;
    const replaceExisting = Boolean(req.body?.replaceExisting);

    if (!Array.isArray(rows) || rows.length === 0) {
      res.status(400).json({ error: 'Upload at least 1 valid hand loan row to import.' });
      return;
    }
    if (rows.length > 2000) {
      res.status(400).json({ error: 'Maximum 2,000 hand loans can be imported in a single upload.' });
      return;
    }

    const createdHandLoans: HandLoan[] = [];
    const errors: string[] = [];

    const eligibleLoans = portfolioState.loans.filter(
      (l) => l.status !== 'Closed' && l.remainingBalance > 0 && l.emisPaid >= 1,
    );

    rows.forEach((row: Record<string, unknown>, idx: number) => {
      const rowNum = idx + 1;
      const borrowerName = cleanText(row?.borrowerName, 70);
      const rawMobile = cleanText(row?.mobile, 24);
      const linkedRtoNumber = cleanText(row?.linkedRtoNumber, 24).toUpperCase();
      const digitsOnly = rawMobile.replace(/\D/g, '');
      const last10 = digitsOnly.slice(-10);

      if (borrowerName.length < 2) {
        errors.push(`Row ${rowNum}: Borrower name is required.`);
        return;
      }
      if (digitsOnly.length < 10) {
        errors.push(`Row ${rowNum} (${borrowerName}): Valid 10-digit mobile number is required.`);
        return;
      }

      const matchedLoan = eligibleLoans.find((l) => {
        const loanLast10 = l.borrower.mobile.replace(/\D/g, '').slice(-10);
        if (linkedRtoNumber && l.vehicle.rtoNumber.toUpperCase() === linkedRtoNumber) return true;
        if (last10 && loanLast10 === last10) return true;
        return l.borrower.fullName.toLowerCase() === borrowerName.toLowerCase();
      });

      if (!matchedLoan) {
        errors.push(
          `Row ${rowNum} (${borrowerName}): Hand loans are only allowed for active EMI-paying 3-wheeler customers.`,
        );
        return;
      }

      const firmName = cleanText(row?.firmName, 70) || matchedLoan.firmName;
      const city = cleanText(row?.city, 40) || matchedLoan.borrower.city || 'Pune';
      const referencePerson =
        cleanText(row?.referencePerson, 60) || matchedLoan.borrower.guarantorName || 'Direct Office';
      const purpose = cleanText(row?.purpose, 100) || 'Working Capital / Hand Loan';
      const notes = cleanText(row?.notes, 160);

      const principalAmount = roundINR(Number(row?.principalAmount || 0));
      if (!Number.isFinite(principalAmount) || principalAmount < 500) {
        errors.push(`Row ${rowNum} (${borrowerName}): Principal must be at least ₹500.`);
        return;
      }

      const rawRem =
        row?.remainingPrincipal !== undefined && row?.remainingPrincipal !== ''
          ? roundINR(Number(row.remainingPrincipal))
          : principalAmount;
      const remainingPrincipal = Math.max(0, Math.min(principalAmount, rawRem));
      const totalPrincipalPaid = Math.max(0, principalAmount - remainingPrincipal);

      const rawRate = Number(row?.interestRate);
      const interestRate =
        Number.isFinite(rawRate) && rawRate >= 0 && rawRate <= 60 ? rawRate : 2.0;

      const rawUnit = cleanText(row?.rateUnit, 20);
      const rateUnit: HandLoanRateUnit = /annum|year|pa|p\.a/i.test(rawUnit)
        ? 'Per Annum'
        : 'Per Month';

      const durationMonths = Math.min(60, Math.max(1, Math.floor(Number(row?.durationMonths) || 6)));

      const disbInput = cleanText(row?.disbursementDate, 10);
      const disbursementDate = /^\d{4}-\d{2}-\d{2}$/.test(disbInput)
        ? disbInput
        : offsetIsoDate(0);

      const lastIntInput = cleanText(row?.lastInterestSettledDate, 10);
      const lastInterestSettledDate = /^\d{4}-\d{2}-\d{2}$/.test(lastIntInput)
        ? lastIntInput
        : disbursementDate;

      const dueDateInput = cleanText(row?.dueDate, 10);
      const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(dueDateInput)
        ? dueDateInput
        : advanceDueDate(disbursementDate, 'Monthly', durationMonths);

      const totalInterestPaid = Math.max(0, roundINR(Number(row?.totalInterestPaid || 0)));

      const dueDelta = Math.ceil(
        (new Date(`${dueDate}T23:59:59Z`).getTime() - Date.now()) / (1000 * 60 * 60 * 24),
      );

      const status: HandLoan['status'] =
        remainingPrincipal <= 0 ? 'Closed' : dueDelta < 0 ? 'Overdue' : 'Active';

      const customLoanNo = cleanText(row?.loanNumber, 32);

      createdHandLoans.push({
        id: `hl-imp-${Date.now()}-${idx}-${crypto.randomInt(100, 999)}`,
        loanNumber: customLoanNo || `RF-HL-${String(500 + idx).padStart(4, '0')}`,
        linkedLoanId: matchedLoan.id,
        firmName,
        borrowerName: matchedLoan.borrower.fullName,
        mobile: matchedLoan.borrower.mobile,
        city,
        linkedRtoNumber: matchedLoan.vehicle.rtoNumber,
        referencePerson,
        purpose,
        principalAmount,
        remainingPrincipal,
        interestRate,
        rateUnit,
        durationMonths,
        disbursementDate,
        dueDate,
        lastInterestSettledDate,
        totalInterestPaid,
        totalPrincipalPaid,
        status,
        notes: notes || undefined,
      });
    });

    if (createdHandLoans.length === 0) {
      res.status(400).json({
        error: errors[0] || 'No valid hand loan rows found in your upload.',
        errors: errors.slice(0, 20),
      });
      return;
    }

    if (replaceExisting) {
      portfolioState.handLoans = createdHandLoans;
      portfolioState.handLoanPayments = [];
    } else {
      portfolioState.handLoans = [...createdHandLoans, ...portfolioState.handLoans];
    }

    saveStore(portfolioState);
    broadcastState('handloans_bulk_imported', { importedCount: createdHandLoans.length });

    res.status(201).json({
      importedCount: createdHandLoans.length,
      skippedCount: errors.length,
      errors: errors.slice(0, 20),
      portfolio: portfolioState,
    });
  });

  // Edit Customer & 3-Wheeler Loan Details
  app.patch('/api/loans/:loanId', (req: Request, res: Response) => {
    const loanId = cleanText(req.params.loanId, 64);
    const loan = portfolioState.loans.find((l) => l.id === loanId);
    if (!loan) {
      res.status(404).json({ error: '3-wheeler loan account not found.' });
      return;
    }

    const fullName = cleanText(req.body?.fullName, 70);
    const mobile = cleanText(req.body?.mobile, 24);
    const hasAddress = typeof req.body?.address === 'string';
    const hasCity = typeof req.body?.city === 'string';
    const hasArea = typeof req.body?.area === 'string';
    const hasPincode = typeof req.body?.pincode === 'string';
    const address = cleanText(req.body?.address, 240);
    const city = cleanText(req.body?.city, 40);
    const area = cleanText(req.body?.area, 60);
    const pincode = cleanText(req.body?.pincode, 10).replace(/\D/g, '').slice(0, 6);
    const aadhaarLast4 = cleanText(req.body?.aadhaarLast4, 4).replace(/\D/g, '');
    const guarantorName = cleanText(req.body?.guarantorName, 70);
    const guarantorMobile = cleanText(req.body?.guarantorMobile, 24);

    const rtoNumber = cleanText(req.body?.rtoNumber, 24).toUpperCase();
    const make = cleanText(req.body?.make, 40);
    const model = cleanText(req.body?.model, 48);
    const fuelType = req.body?.fuelType as FuelType | undefined;
    const chassisLast6 = cleanText(req.body?.chassisLast6, 10).toUpperCase();
    const insuranceValidTill = cleanText(req.body?.insuranceValidTill, 10);
    const hypothecationStatus = req.body?.hypothecationStatus as
      | 'HP Active'
      | 'NOC Issued'
      | undefined;

    const firmName = cleanText(req.body?.firmName, 70);
    const fieldAgent = cleanText(req.body?.fieldAgent, 60);
    const hasRegisterPageNo = typeof req.body?.registerPageNo === 'string';
    const registerPageNo = cleanText(req.body?.registerPageNo, 40);
    const nextDueDate = cleanText(req.body?.nextDueDate, 10);

    if (fullName && fullName.length < 2) {
      res.status(400).json({ error: 'Customer name must be at least 2 characters.' });
      return;
    }
    if (mobile && mobile.replace(/\D/g, '').length < 10) {
      res.status(400).json({ error: 'Enter a valid 10-digit mobile number.' });
      return;
    }
    if (rtoNumber && rtoNumber.length < 6) {
      res.status(400).json({ error: 'Enter a valid RTO vehicle number.' });
      return;
    }
    if (rtoNumber && loan.status !== 'Closed') {
      const normalizedEditRto = rtoNumber.replace(/[^A-Z0-9]/g, '');
      const conflictingLoan = portfolioState.loans.find(
        (l) =>
          l.id !== loan.id &&
          l.status !== 'Closed' &&
          l.vehicle.rtoNumber.replace(/[^A-Z0-9]/g, '') === normalizedEditRto,
      );
      if (conflictingLoan) {
        res.status(400).json({
          error: `Another active loan (${conflictingLoan.loanNumber}) already uses RTO ${conflictingLoan.vehicle.rtoNumber}.`,
        });
        return;
      }
    }
    if (nextDueDate && !/^\d{4}-\d{2}-\d{2}$/.test(nextDueDate)) {
      res.status(400).json({ error: 'Next due date must be in YYYY-MM-DD format.' });
      return;
    }
    if (insuranceValidTill && !/^\d{4}-\d{2}-\d{2}$/.test(insuranceValidTill)) {
      res.status(400).json({ error: 'Insurance validity date must be in YYYY-MM-DD format.' });
      return;
    }

    const allowedFuels: FuelType[] = ['CNG', 'Electric', 'Diesel', 'LPG', 'Petrol'];

    if (fullName) loan.borrower.fullName = fullName;
    if (mobile) loan.borrower.mobile = mobile;
    if (hasAddress) loan.borrower.address = address || undefined;
    if (hasCity) loan.borrower.city = city;
    if (hasArea) loan.borrower.area = area;
    if (hasPincode) loan.borrower.pincode = pincode || undefined;
    if (aadhaarLast4.length === 4) loan.borrower.aadhaarLast4 = aadhaarLast4;
    if (guarantorName) loan.borrower.guarantorName = guarantorName;
    if (guarantorMobile) loan.borrower.guarantorMobile = guarantorMobile;

    if (rtoNumber) loan.vehicle.rtoNumber = rtoNumber;
    if (make) loan.vehicle.make = make;
    if (model) loan.vehicle.model = model;
    if (fuelType && allowedFuels.includes(fuelType)) loan.vehicle.fuelType = fuelType;
    if (chassisLast6) loan.vehicle.chassisLast6 = chassisLast6;
    if (insuranceValidTill) loan.vehicle.insuranceValidTill = insuranceValidTill;
    if (
      hypothecationStatus === 'HP Active' ||
      hypothecationStatus === 'NOC Issued'
    ) {
      loan.vehicle.hypothecationStatus = hypothecationStatus;
    }

    if (firmName) {
      loan.firmName = firmName;
      if (!portfolioState.lender.firms.includes(firmName)) {
        portfolioState.lender.firms.push(firmName);
      }
    }
    if (fieldAgent) loan.fieldAgent = fieldAgent;
    if (hasRegisterPageNo) loan.registerPageNo = registerPageNo || undefined;

    if (nextDueDate && loan.status !== 'Closed' && loan.remainingBalance > 0) {
      loan.nextDueDate = nextDueDate;
      const daysLeft = Math.ceil(
        (new Date(`${nextDueDate}T23:59:59Z`).getTime() - Date.now()) /
          (1000 * 60 * 60 * 24),
      );
      loan.status = daysLeft < 0 ? 'Overdue' : daysLeft <= 7 ? 'Due Soon' : 'Active';
    }

    // Keep linked receipts and linked hand loans in sync
    for (const col of portfolioState.collections) {
      if (col.loanId === loan.id) {
        col.borrowerName = loan.borrower.fullName;
        col.rtoNumber = loan.vehicle.rtoNumber;
        col.firmName = loan.firmName;
      }
    }
    for (const hl of portfolioState.handLoans) {
      if (hl.linkedLoanId === loan.id) {
        hl.borrowerName = loan.borrower.fullName;
        hl.mobile = loan.borrower.mobile;
        hl.city = loan.borrower.city;
        hl.linkedRtoNumber = loan.vehicle.rtoNumber;
      }
    }

    saveStore(portfolioState);
    broadcastState('loan_updated', { loanId: loan.id });
    res.json({ loan, portfolio: portfolioState });
  });

  // Full Portable JSON Backup Download
  app.get('/api/backup/export', (_req: Request, res: Response) => {
    const exportedAt = new Date().toISOString();
    const dateTag = exportedAt.slice(0, 10);
    const bundle = {
      format: 'rameshwari-financiers-backup-v1',
      exportedAt,
      counts: {
        loans: portfolioState.loans.length,
        collections: portfolioState.collections.length,
        handLoans: portfolioState.handLoans.length,
        handLoanPayments: portfolioState.handLoanPayments.length,
        officeCashbook: (portfolioState.officeCashbook ?? []).length,
        investors: (portfolioState.investors ?? []).length,
        investorPayouts: (portfolioState.investorPayouts ?? []).length,
      },
      portfolio: portfolioState,
    };
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="Rameshwari-Financiers-Backup-${dateTag}.json"`,
    );
    res.send(JSON.stringify(bundle, null, 2));
  });

  // List Automatic & Manual Server Snapshots
  app.get('/api/backup/snapshots', (_req: Request, res: Response) => {
    res.json({ snapshots: listSnapshots() });
  });

  // Create a Manual Snapshot on the Server
  app.post('/api/backup/snapshots', (req: Request, res: Response) => {
    const reason = cleanText(req.body?.reason, 50) || 'Manual Backup Snapshot';
    const created = createSnapshot(portfolioState, reason);
    if (!created) {
      res.status(500).json({ error: 'Could not save backup snapshot.' });
      return;
    }
    res.status(201).json({ snapshot: created, snapshots: listSnapshots() });
  });

  // Restore a Specific Server Snapshot
  app.post('/api/backup/snapshots/:snapshotId/restore', (req: Request, res: Response) => {
    const snapshotId = cleanText(req.params.snapshotId, 120);
    if (!/^[a-zA-Z0-9_-]+$/.test(snapshotId)) {
      res.status(400).json({ error: 'Invalid snapshot identifier.' });
      return;
    }
    const resolvedBackupDir = path.resolve(BACKUP_DIR);
    const targetPath = path.resolve(resolvedBackupDir, `${snapshotId}.json`);
    if (!targetPath.startsWith(resolvedBackupDir + path.sep) || !fs.existsSync(targetPath)) {
      res.status(404).json({ error: 'Snapshot file not found.' });
      return;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(targetPath, 'utf-8'));
      const validated = validateBackupPortfolio(parsed);
      if (!validated) {
        res.status(400).json({ error: 'Snapshot file is corrupted or incompatible.' });
        return;
      }
      createSnapshot(portfolioState, 'Safety Before Restore');
      portfolioState = validated;
      ensureBackdatedCollectionsForPortfolio(portfolioState);
      saveStore(portfolioState);
      broadcastState('backup_restored', { snapshotId });
      res.json({ portfolio: portfolioState, snapshots: listSnapshots() });
    } catch {
      res.status(500).json({ error: 'Failed to restore snapshot.' });
    }
  });

  // Restore Full Portfolio from Uploaded JSON Backup File
  app.post('/api/backup/restore', (req: Request, res: Response) => {
    const validated = validateBackupPortfolio(req.body);
    if (!validated) {
      res.status(400).json({
        error: 'Invalid backup file. Please upload a valid RAMESHWARI FINANCIERS JSON backup.',
      });
      return;
    }
    createSnapshot(portfolioState, 'Safety Before File Restore');
    portfolioState = validated;
    ensureBackdatedCollectionsForPortfolio(portfolioState);
    saveStore(portfolioState);
    broadcastState('backup_restored', { source: 'upload' });
    res.json({
      restoredCounts: {
        loans: portfolioState.loans.length,
        collections: portfolioState.collections.length,
        handLoans: portfolioState.handLoans.length,
        handLoanPayments: portfolioState.handLoanPayments.length,
      },
      portfolio: portfolioState,
      snapshots: listSnapshots(),
    });
  });

  // Edit an existing 3-Wheeler EMI Collection Receipt
  app.patch('/api/collections/:collectionId', (req: Request, res: Response) => {
    const collectionId = cleanText(req.params.collectionId, 64);
    const record = portfolioState.collections.find((c) => c.id === collectionId);
    if (!record) {
      res.status(404).json({ error: 'EMI receipt not found.' });
      return;
    }

    const allowedModes: CollectionMode[] = ['UPI', 'Cash', 'IMPS / Bank', 'e-NACH', 'Cheque'];
    const mode = (req.body?.mode as CollectionMode) || record.mode;
    if (!allowedModes.includes(mode)) {
      res.status(400).json({ error: 'Invalid payment mode.' });
      return;
    }

    const newTotalAmount =
      req.body?.totalAmount !== undefined
        ? roundINR(Number(req.body.totalAmount))
        : record.totalAmount;
    if (!Number.isFinite(newTotalAmount) || newTotalAmount <= 0 || newTotalAmount > 1000000) {
      res.status(400).json({ error: 'Enter a valid receipt amount greater than ₹0.' });
      return;
    }

    const newLateFee =
      req.body?.lateFeePaid !== undefined
        ? Math.max(0, roundINR(Number(req.body.lateFeePaid)))
        : record.lateFeePaid;
    if (!Number.isFinite(newLateFee) || newLateFee > newTotalAmount) {
      res.status(400).json({ error: 'Late fee cannot exceed total receipt amount.' });
      return;
    }

    let nextTimestamp = record.date;
    if (req.body?.paymentDate !== undefined && req.body.paymentDate !== '') {
      const parsed = parsePaymentIsoDate(req.body.paymentDate);
      if (!parsed) {
        res.status(400).json({ error: 'Payment date must be a valid date today or in the past.' });
        return;
      }
      nextTimestamp = parsed.isoTimestamp;
    }

    const dueDateInput = cleanText(req.body?.dueDate, 10);
    if (dueDateInput && !/^\d{4}-\d{2}-\d{2}$/.test(dueDateInput)) {
      res.status(400).json({ error: 'Due date must be in YYYY-MM-DD format.' });
      return;
    }

    const referenceId = cleanText(req.body?.referenceId, 48) || record.referenceId;
    const collectedBy = cleanText(req.body?.collectedBy, 60) || record.collectedBy;
    const note = cleanText(req.body?.note, 160);

    const oldTotalAmount = record.totalAmount;
    const oldLateFee = record.lateFeePaid;

    if (newTotalAmount !== oldTotalAmount || newLateFee !== oldLateFee) {
      createSnapshot(portfolioState, `Before Edit ${record.receiptNumber}`);
    }

    const loan = portfolioState.loans.find((l) => l.id === record.loanId);
    const appliedAmount = Math.max(0, newTotalAmount - newLateFee);

    if (loan) {
      const totalDiff = newTotalAmount - oldTotalAmount;
      const appliedDiff = appliedAmount - Math.max(0, oldTotalAmount - oldLateFee);

      loan.totalCollected = Math.max(0, roundINR(loan.totalCollected + totalDiff));
      if (record.kind !== 'Foreclosure') {
        loan.remainingBalance = Math.min(
          loan.totalPayable,
          Math.max(0, roundINR(loan.remainingBalance - appliedDiff)),
        );
        if (loan.remainingBalance <= 0) {
          loan.remainingBalance = 0;
          loan.status = 'Closed';
          loan.vehicle.hypothecationStatus = 'NOC Issued';
        } else {
          const daysLeft = Math.ceil(
            (new Date(`${loan.nextDueDate}T23:59:59Z`).getTime() - Date.now()) /
              (1000 * 60 * 60 * 24),
          );
          loan.status = daysLeft < 0 ? 'Overdue' : daysLeft <= 7 ? 'Due Soon' : 'Active';
          loan.vehicle.hypothecationStatus = 'HP Active';
        }
      }

      const principalRatio =
        loan.totalPayable > 0 ? loan.principalAmount / loan.totalPayable : 0.78;
      record.principalComponent = roundINR(appliedAmount * principalRatio);
      record.interestComponent = Math.max(0, appliedAmount - record.principalComponent);
      record.balanceAfter = loan.remainingBalance;
    }

    record.mode = mode;
    record.totalAmount = newTotalAmount;
    record.lateFeePaid = newLateFee;
    record.date = nextTimestamp;
    if (dueDateInput) record.dueDate = dueDateInput;
    record.referenceId = referenceId;
    record.collectedBy = collectedBy;
    record.note = note || undefined;

    portfolioState.collections.sort((a, b) => b.date.localeCompare(a.date));
    if (loan) {
      const latestForLoan = portfolioState.collections.find((c) => c.loanId === loan.id);
      if (latestForLoan) loan.lastPaymentDate = latestForLoan.date;
    }

    saveStore(portfolioState);
    broadcastState('collection_updated', { receiptNumber: record.receiptNumber });
    res.json({ collection: record, loan, portfolio: portfolioState });
  });

  // Save/Edit a receipt record for an already-paid historical EMI row without double-charging the EMI
  app.post('/api/loans/:loanId/historical-receipt', (req: Request, res: Response) => {
    const loanId = cleanText(req.params.loanId, 64);
    const loan = portfolioState.loans.find((l) => l.id === loanId);
    if (!loan) {
      res.status(404).json({ error: '3-wheeler loan account not found.' });
      return;
    }

    const allowedModes: CollectionMode[] = ['UPI', 'Cash', 'IMPS / Bank', 'e-NACH', 'Cheque'];
    const mode = (req.body?.mode as CollectionMode) || 'Cash';
    if (!allowedModes.includes(mode)) {
      res.status(400).json({ error: 'Invalid payment mode.' });
      return;
    }

    const totalAmount = roundINR(Number(req.body?.totalAmount ?? loan.emiAmount));
    if (!Number.isFinite(totalAmount) || totalAmount <= 0 || totalAmount > 1000000) {
      res.status(400).json({ error: 'Enter a valid receipt amount greater than ₹0.' });
      return;
    }

    const lateFeePaid = Math.max(0, roundINR(Number(req.body?.lateFeePaid ?? 0)));
    if (!Number.isFinite(lateFeePaid) || lateFeePaid > totalAmount) {
      res.status(400).json({ error: 'Late fee cannot exceed total receipt amount.' });
      return;
    }

    const dueDate = cleanText(req.body?.dueDate, 10);
    if (!dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
      res.status(400).json({ error: 'Valid EMI due date is required.' });
      return;
    }

    let paymentTimestamp = `${dueDate}T12:00:00.000Z`;
    if (req.body?.paymentDate) {
      const parsed = parsePaymentIsoDate(req.body.paymentDate);
      if (!parsed) {
        res.status(400).json({ error: 'Payment date must be today or in the past.' });
        return;
      }
      paymentTimestamp = parsed.isoTimestamp;
    }

    const installmentNo = Math.max(1, Math.floor(Number(req.body?.installmentNo) || 1));
    const referenceId =
      cleanText(req.body?.referenceId, 48) ||
      `${mode === 'UPI' ? 'UPI' : mode === 'Cash' ? 'CASH' : 'REF'}/${crypto.randomInt(10000000, 99999999)}`;
    const collectedBy = cleanText(req.body?.collectedBy, 60) || loan.fieldAgent || 'Branch Desk';
    const note = cleanText(req.body?.note, 160);

    // Adjust loan totals only for any difference from the standard already-paid EMI amount
    const appliedAmount = Math.max(0, totalAmount - lateFeePaid);
    const totalDiff = totalAmount - loan.emiAmount;
    const appliedDiff = appliedAmount - loan.emiAmount;
    if (totalDiff !== 0) {
      loan.totalCollected = Math.max(0, roundINR(loan.totalCollected + totalDiff));
    }
    if (appliedDiff !== 0 && loan.status !== 'Closed') {
      loan.remainingBalance = Math.min(
        loan.totalPayable,
        Math.max(0, roundINR(loan.remainingBalance - appliedDiff)),
      );
    }

    const principalRatio =
      loan.totalPayable > 0 ? loan.principalAmount / loan.totalPayable : 0.78;
    const principalComponent = roundINR(appliedAmount * principalRatio);
    const interestComponent = Math.max(0, appliedAmount - principalComponent);

    const record: CollectionRecord = {
      id: `col-${Date.now()}-${crypto.randomInt(100, 999)}`,
      receiptNumber: `RF-RCP-E${installmentNo}-${crypto.randomInt(100, 999)}`,
      loanId: loan.id,
      loanNumber: loan.loanNumber,
      firmName: loan.firmName,
      borrowerName: loan.borrower.fullName,
      rtoNumber: loan.vehicle.rtoNumber,
      date: paymentTimestamp,
      dueDate,
      kind: lateFeePaid > 0 ? 'Overdue + Late Fee' : 'Regular EMI',
      mode,
      totalAmount,
      principalComponent,
      interestComponent,
      lateFeePaid,
      balanceAfter: loan.remainingBalance,
      referenceId,
      collectedBy,
      note: note || undefined,
    };

    portfolioState.collections.unshift(record);
    portfolioState.collections.sort((a, b) => b.date.localeCompare(a.date));
    saveStore(portfolioState);
    broadcastState('collection_updated', { receiptNumber: record.receiptNumber });
    res.status(201).json({ collection: record, loan, portfolio: portfolioState });
  });

  // Void / Undo a mistaken 3-Wheeler EMI Collection Receipt
  app.post('/api/collections/:collectionId/void', (req: Request, res: Response) => {
    const collectionId = cleanText(req.params.collectionId, 64);
    const reason = cleanText(req.body?.reason, 140);
    if (reason.length < 3) {
      res.status(400).json({ error: 'Enter a short reason (at least 3 characters) to void this receipt.' });
      return;
    }

    const idx = portfolioState.collections.findIndex((c) => c.id === collectionId);
    if (idx === -1) {
      res.status(404).json({ error: 'EMI receipt not found.' });
      return;
    }

    const record = portfolioState.collections[idx];
    createSnapshot(portfolioState, `Before Void ${record.receiptNumber}`);
    portfolioState.collections.splice(idx, 1);

    const loan = portfolioState.loans.find((l) => l.id === record.loanId);
    if (loan) {
      loan.totalCollected = Math.max(0, roundINR(loan.totalCollected - record.totalAmount));
      const reversedBalance = Math.max(0, record.totalAmount - record.lateFeePaid);

      if (record.kind === 'Foreclosure') {
        const estimatedRemaining = Math.max(
          reversedBalance,
          loan.totalPayable - loan.totalCollected,
        );
        loan.remainingBalance = Math.min(loan.totalPayable, Math.max(1, roundINR(estimatedRemaining)));
        loan.lateFeeDue = roundINR(loan.lateFeeDue + record.lateFeePaid);
        const estimatedPaid = Math.floor(loan.totalCollected / Math.max(1, loan.emiAmount));
        loan.emisPaid = Math.min(Math.max(0, loan.totalEmis - 1), Math.max(0, estimatedPaid));
        if (record.dueDate) {
          loan.nextDueDate = record.dueDate;
        }
      } else {
        loan.remainingBalance = Math.min(
          loan.totalPayable,
          roundINR(loan.remainingBalance + reversedBalance),
        );
        loan.lateFeeDue = roundINR(loan.lateFeeDue + record.lateFeePaid);

        if (reversedBalance >= Math.round(loan.emiAmount * 0.9)) {
          const emisReversed = Math.max(1, Math.floor(reversedBalance / Math.max(1, loan.emiAmount)));
          loan.emisPaid = Math.max(0, loan.emisPaid - emisReversed);
          if (record.dueDate) {
            loan.nextDueDate = record.dueDate;
          } else {
            loan.nextDueDate = advanceDueDate(loan.nextDueDate, loan.frequency, -emisReversed);
          }
        }
      }

      const remainingLoanReceipts = portfolioState.collections
        .filter((c) => c.loanId === loan.id)
        .sort((a, b) => b.date.localeCompare(a.date));
      loan.lastPaymentDate = remainingLoanReceipts[0]?.date;

      if (loan.remainingBalance > 0) {
        const daysLeft = getDaysDeltaFromToday(loan.nextDueDate);
        loan.status = daysLeft < 0 ? 'Overdue' : daysLeft <= 7 ? 'Due Soon' : 'Active';
        loan.vehicle.hypothecationStatus = 'HP Active';
      }
    }

    saveStore(portfolioState);
    broadcastState('collection_voided', { receiptNumber: record.receiptNumber, reason });
    res.json({ voidedReceipt: record, reason, loan, portfolio: portfolioState });
  });

  // Void / Undo a mistaken Hand Loan Payment Receipt
  app.post('/api/handloans/payments/:paymentId/void', (req: Request, res: Response) => {
    const paymentId = cleanText(req.params.paymentId, 64);
    const reason = cleanText(req.body?.reason, 140);
    if (reason.length < 3) {
      res.status(400).json({ error: 'Enter a short reason (at least 3 characters) to void this receipt.' });
      return;
    }

    const idx = portfolioState.handLoanPayments.findIndex((p) => p.id === paymentId);
    if (idx === -1) {
      res.status(404).json({ error: 'Hand loan receipt not found.' });
      return;
    }

    const payment = portfolioState.handLoanPayments[idx];
    createSnapshot(portfolioState, `Before Void ${payment.receiptNumber}`);
    portfolioState.handLoanPayments.splice(idx, 1);

    const hl = portfolioState.handLoans.find((h) => h.id === payment.handLoanId);
    if (hl) {
      hl.totalPrincipalPaid = Math.max(0, roundINR(hl.totalPrincipalPaid - payment.principalPaid));
      hl.totalInterestPaid = Math.max(0, roundINR(hl.totalInterestPaid - payment.interestPaid));
      hl.remainingPrincipal = Math.min(
        hl.principalAmount,
        Math.max(0, roundINR(hl.principalAmount - hl.totalPrincipalPaid)),
      );

      const remainingIntPayments = portfolioState.handLoanPayments
        .filter((p) => p.handLoanId === hl.id && p.interestPaid > 0)
        .sort((a, b) => b.date.localeCompare(a.date));
      hl.lastInterestSettledDate = remainingIntPayments[0]
        ? remainingIntPayments[0].date.slice(0, 10)
        : hl.disbursementDate;

      if (hl.remainingPrincipal > 0) {
        const dueDelta = Math.ceil(
          (new Date(`${hl.dueDate}T23:59:59Z`).getTime() - Date.now()) / (1000 * 60 * 60 * 24),
        );
        hl.status = dueDelta < 0 ? 'Overdue' : 'Active';
      }
    }

    saveStore(portfolioState);
    broadcastState('handloan_payment_voided', { receiptNumber: payment.receiptNumber, reason });
    res.json({ voidedPayment: payment, reason, handLoan: hl, portfolio: portfolioState });
  });

  // Upload a Customer / Vehicle Document Photo into the Loan Document Vault
  app.post('/api/loans/:loanId/documents', (req: Request, res: Response) => {
    const loanId = cleanText(req.params.loanId, 64);
    const loan = portfolioState.loans.find((l) => l.id === loanId);
    if (!loan) {
      res.status(404).json({ error: '3-wheeler loan account not found.' });
      return;
    }

    const existingDocs = Array.isArray(loan.documents) ? loan.documents : [];
    if (existingDocs.length >= MAX_DOCS_PER_LOAN) {
      res.status(400).json({
        error: `Maximum ${MAX_DOCS_PER_LOAN} documents allowed per customer loan. Delete an old photo first.`,
      });
      return;
    }

    const category = req.body?.category as LoanDocumentCategory;
    if (!ALLOWED_DOC_CATEGORIES.includes(category)) {
      res.status(400).json({ error: 'Select a valid document category.' });
      return;
    }

    const parsedImage = parseAndValidateImageDataUrl(req.body?.dataUrl);
    if (!parsedImage) {
      res.status(400).json({
        error: 'Upload a valid photo (JPG, PNG, WebP under 2.5 MB) or PDF document (under 4.5 MB).',
      });
      return;
    }

    const label = cleanText(req.body?.label, 70) || category;
    const note = cleanText(req.body?.note, 140);
    const setAsVehicleCover =
      Boolean(req.body?.setAsVehicleCover) && parsedImage.mimeType !== 'application/pdf';

    const docId = `doc-${Date.now()}-${crypto.randomInt(100, 999)}`;
    const fileName = `doc-${crypto.randomUUID()}.${parsedImage.ext}`;
    const targetPath = resolveConfinedDocPath(fileName);
    if (!targetPath) {
      res.status(500).json({ error: 'Could not prepare document storage path.' });
      return;
    }

    try {
      ensureDocsDir();
      fs.writeFileSync(targetPath, parsedImage.buffer);
    } catch (err) {
      console.error('Failed to write document file:', err);
      res.status(500).json({ error: 'Could not save document file on server.' });
      return;
    }

    const newDoc: LoanDocument = {
      id: docId,
      category,
      label,
      fileName,
      mimeType: parsedImage.mimeType,
      sizeBytes: parsedImage.buffer.length,
      uploadedAt: new Date().toISOString(),
      note: note || undefined,
    };

    if (!Array.isArray(loan.documents)) {
      loan.documents = [];
    }
    loan.documents.unshift(newDoc);

    if (setAsVehicleCover) {
      loan.vehicle.imageUrl = `/api/loans/${encodeURIComponent(loan.id)}/documents/${encodeURIComponent(newDoc.id)}/file`;
    }

    saveStore(portfolioState);
    broadcastState('document_uploaded', { loanId: loan.id, docId: newDoc.id });
    res.status(201).json({ document: newDoc, loan, portfolio: portfolioState });
  });

  // Serve a stored Document Vault file safely from confined DOCS_DIR
  app.get('/api/loans/:loanId/documents/:docId/file', (req: Request, res: Response) => {
    const loanId = cleanText(req.params.loanId, 64);
    const docId = cleanText(req.params.docId, 64);
    const loan = portfolioState.loans.find((l) => l.id === loanId);
    if (!loan || !Array.isArray(loan.documents)) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    const doc = loan.documents.find((d) => d.id === docId);
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }

    const filePath = resolveConfinedDocPath(doc.fileName);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Document file is missing on server.' });
      return;
    }

    res.setHeader('Content-Type', doc.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${doc.fileName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.sendFile(filePath);
  });

  // Set an uploaded document photo as the Vehicle Cover Photo on the Passbook
  app.patch('/api/loans/:loanId/documents/:docId/cover', (req: Request, res: Response) => {
    const loanId = cleanText(req.params.loanId, 64);
    const docId = cleanText(req.params.docId, 64);
    const loan = portfolioState.loans.find((l) => l.id === loanId);
    if (!loan || !Array.isArray(loan.documents)) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    const doc = loan.documents.find((d) => d.id === docId);
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    if (doc.mimeType === 'application/pdf') {
      res.status(400).json({ error: 'Only image photos can be used as the Vehicle Cover Photo.' });
      return;
    }

    loan.vehicle.imageUrl = `/api/loans/${encodeURIComponent(loan.id)}/documents/${encodeURIComponent(doc.id)}/file`;
    saveStore(portfolioState);
    broadcastState('document_cover_updated', { loanId: loan.id, docId: doc.id });
    res.json({ loan, portfolio: portfolioState });
  });

  // Delete a Document Vault photo
  app.delete('/api/loans/:loanId/documents/:docId', (req: Request, res: Response) => {
    const loanId = cleanText(req.params.loanId, 64);
    const docId = cleanText(req.params.docId, 64);
    const loan = portfolioState.loans.find((l) => l.id === loanId);
    if (!loan || !Array.isArray(loan.documents)) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }

    const idx = loan.documents.findIndex((d) => d.id === docId);
    if (idx === -1) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }

    const [removed] = loan.documents.splice(idx, 1);
    const stillReferencedElsewhere = portfolioState.loans.some(
      (otherLoan) =>
        Array.isArray(otherLoan.documents) &&
        otherLoan.documents.some((d) => d.fileName === removed.fileName),
    );
    const filePath = resolveConfinedDocPath(removed.fileName);
    if (!stillReferencedElsewhere && filePath && fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
      } catch (err) {
        console.error('Failed to delete document file:', err);
      }
    }

    // If this photo was being used as the vehicle cover photo, restore default category photo
    const docUrlPrefix = `/api/loans/${encodeURIComponent(loan.id)}/documents/${encodeURIComponent(removed.id)}/file`;
    if (loan.vehicle.imageUrl === docUrlPrefix) {
      loan.vehicle.imageUrl = VEHICLE_IMAGES[loan.vehicle.category] || VEHICLE_IMAGES['Passenger Auto'];
    }

    saveStore(portfolioState);
    broadcastState('document_deleted', { loanId: loan.id, docId: removed.id });
    res.json({ deletedId: removed.id, loan, portfolio: portfolioState });
  });

  // Record an Office Cashbook Entry (Expense, Bank Deposit, Capital Inflow, or Owner Drawing)
  app.post('/api/cashbook', (req: Request, res: Response) => {
    const allowedTypes: OfficeCashbookEntryType[] = [
      'Expense',
      'Bank Deposit',
      'Capital Inflow',
      'Owner Drawing',
    ];
    const allowedCategories: OfficeExpenseCategory[] = [
      'Staff / Agent Salary',
      'Field Petrol & Travel',
      'RTO / Legal / Seizure',
      'Office Rent & Electricity',
      'Dealer / Broker Commission',
      'Printing, Phone & Misc',
      'Bank Deposit / Transfer',
      'Owner Capital / Drawing',
    ];
    const allowedModes: CollectionMode[] = [
      'Cash',
      'UPI',
      'IMPS / Bank',
      'e-NACH',
      'Cheque',
    ];

    const firmName = cleanText(req.body?.firmName, 70) || portfolioState.lender.firms[0];
    const entryType = req.body?.entryType as OfficeCashbookEntryType;
    const category = req.body?.category as OfficeExpenseCategory;
    const mode = req.body?.mode as CollectionMode;

    if (!allowedTypes.includes(entryType)) {
      res.status(400).json({ error: 'Select a valid cashbook entry type.' });
      return;
    }
    if (!allowedCategories.includes(category)) {
      res.status(400).json({ error: 'Select a valid expense or cashbook category.' });
      return;
    }
    if (!allowedModes.includes(mode)) {
      res.status(400).json({ error: 'Select a valid payment mode.' });
      return;
    }

    const amount = roundINR(Number(req.body?.amount));
    if (!Number.isFinite(amount) || amount <= 0 || amount > 50_000_000) {
      res.status(400).json({ error: 'Enter a valid amount in INR.' });
      return;
    }

    const paidToOrFrom = cleanText(req.body?.paidToOrFrom, 80);
    if (paidToOrFrom.length < 2) {
      res.status(400).json({ error: 'Enter who this amount was paid to or received from.' });
      return;
    }

    let entryTimestamp = new Date().toISOString();
    const rawEntryDate = req.body?.entryDate;
    if (rawEntryDate !== undefined && rawEntryDate !== '') {
      const parsedDate = parsePaymentIsoDate(rawEntryDate);
      if (!parsedDate) {
        res.status(400).json({ error: 'Entry date must be today or a past date.' });
        return;
      }
      entryTimestamp = parsedDate.isoTimestamp;
    }

    const referenceId =
      cleanText(req.body?.referenceId, 48) ||
      `VCH/${crypto.randomInt(100000, 999999)}`;
    const note = cleanText(req.body?.note, 180);

    const newEntry: OfficeCashbookEntry = {
      id: `cb-${Date.now()}-${crypto.randomInt(100, 999)}`,
      voucherNumber: `RF-VCH-${crypto.randomInt(1000, 9999)}`,
      date: entryTimestamp,
      firmName,
      entryType,
      category,
      mode,
      amount,
      paidToOrFrom,
      referenceId,
      note: note || undefined,
    };

    if (!Array.isArray(portfolioState.officeCashbook)) {
      portfolioState.officeCashbook = [];
    }
    portfolioState.officeCashbook.unshift(newEntry);
    portfolioState.officeCashbook.sort((a, b) => b.date.localeCompare(a.date));
    saveStore(portfolioState);
    broadcastState('cashbook_recorded', { entryId: newEntry.id });
    res.status(201).json({ entry: newEntry, portfolio: portfolioState });
  });

  // Delete / Undo an Office Cashbook Entry
  app.delete('/api/cashbook/:entryId', (req: Request, res: Response) => {
    const entryId = cleanText(req.params.entryId, 64);
    const list = portfolioState.officeCashbook ?? [];
    const idx = list.findIndex((e) => e.id === entryId);
    if (idx === -1) {
      res.status(404).json({ error: 'Cashbook voucher entry not found.' });
      return;
    }

    const [removed] = list.splice(idx, 1);
    portfolioState.officeCashbook = list;
    saveStore(portfolioState);
    broadcastState('cashbook_deleted', { entryId: removed.id });
    res.json({ deletedEntry: removed, portfolio: portfolioState });
  });

  // Add a new Investor / Partner Capital Deposit Account
  app.post('/api/investors', (req: Request, res: Response) => {
    const allowedRelations: InvestorRelationType[] = [
      'Partner',
      'Family Investor',
      'Private Lender',
      'NBFC / Bank Line',
    ];
    const allowedRateUnits: InvestorRateUnit[] = ['Per Month', 'Per Annum'];

    const firmName = cleanText(req.body?.firmName, 70) || portfolioState.lender.firms[0];
    const investorName = cleanText(req.body?.investorName, 80);
    const mobile = cleanText(req.body?.mobile, 20);
    const city = cleanText(req.body?.city, 50) || 'Pune';
    const relationType = (req.body?.relationType as InvestorRelationType) || 'Partner';
    const rateUnit = (req.body?.rateUnit as InvestorRateUnit) || 'Per Month';
    const principalAmount = roundINR(Number(req.body?.principalAmount));
    const interestRate = Number(req.body?.interestRate);
    const depositDate = cleanText(req.body?.depositDate, 10) || offsetIsoDate(0);
    const maturityDate = cleanText(req.body?.maturityDate, 10);
    const notes = cleanText(req.body?.notes, 180);

    if (investorName.length < 2) {
      res.status(400).json({ error: 'Enter the investor or partner full name.' });
      return;
    }
    if (!allowedRelations.includes(relationType)) {
      res.status(400).json({ error: 'Select a valid investor/partner category.' });
      return;
    }
    if (!allowedRateUnits.includes(rateUnit)) {
      res.status(400).json({ error: 'Select a valid interest rate unit.' });
      return;
    }
    if (!Number.isFinite(principalAmount) || principalAmount < 1000 || principalAmount > 500_000_000) {
      res.status(400).json({ error: 'Enter a valid capital deposit amount in INR.' });
      return;
    }
    if (!Number.isFinite(interestRate) || interestRate < 0 || interestRate > 36) {
      res.status(400).json({ error: 'Enter a valid interest rate.' });
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(depositDate)) {
      res.status(400).json({ error: 'Enter a valid deposit date.' });
      return;
    }

    const newInvestor: InvestorDeposit = {
      id: `inv-${Date.now()}-${crypto.randomInt(100, 999)}`,
      accountNumber: `RF-INV-${crypto.randomInt(200, 9999)}`,
      firmName,
      investorName,
      mobile: mobile ? (mobile.startsWith('+91') ? mobile : `+91 ${mobile}`) : '+91 00000 00000',
      city,
      relationType,
      principalAmount,
      remainingPrincipal: principalAmount,
      interestRate,
      rateUnit,
      depositDate,
      maturityDate: /^\d{4}-\d{2}-\d{2}$/.test(maturityDate) ? maturityDate : undefined,
      lastInterestPaidDate: depositDate,
      totalInterestPaid: 0,
      totalPrincipalReturned: 0,
      status: 'Active',
      notes: notes || undefined,
    };

    if (!Array.isArray(portfolioState.investors)) {
      portfolioState.investors = [];
    }
    portfolioState.investors.unshift(newInvestor);
    saveStore(portfolioState);
    broadcastState('investor_created', { investorId: newInvestor.id });
    res.status(201).json({ investor: newInvestor, portfolio: portfolioState });
  });

  // Record an Investor Monthly Interest Payout or Capital Return
  app.post('/api/investors/:investorId/payouts', (req: Request, res: Response) => {
    const investorId = cleanText(req.params.investorId, 64);
    const inv = (portfolioState.investors ?? []).find((item) => item.id === investorId);
    if (!inv) {
      res.status(404).json({ error: 'Investor account not found.' });
      return;
    }
    if (inv.status === 'Returned' || inv.remainingPrincipal <= 0) {
      res.status(400).json({ error: 'This investor capital account is already fully returned.' });
      return;
    }

    const allowedKinds: InvestorPayoutKind[] = [
      'Monthly Interest',
      'Principal + Interest',
      'Full Return',
    ];
    const allowedModes: CollectionMode[] = ['IMPS / Bank', 'UPI', 'Cash', 'Cheque', 'e-NACH'];

    const kind = req.body?.kind as InvestorPayoutKind;
    const mode = req.body?.mode as CollectionMode;
    if (!allowedKinds.includes(kind)) {
      res.status(400).json({ error: 'Select a valid payout type.' });
      return;
    }
    if (!allowedModes.includes(mode)) {
      res.status(400).json({ error: 'Select a valid payment mode.' });
      return;
    }

    const live = computeInvestorLive(inv);
    let payoutTimestamp = new Date().toISOString();
    let payoutDateIso = offsetIsoDate(0);
    const rawPayoutDate = req.body?.payoutDate;
    if (rawPayoutDate !== undefined && rawPayoutDate !== '') {
      const parsedDate = parsePaymentIsoDate(rawPayoutDate);
      if (!parsedDate) {
        res.status(400).json({ error: 'Payout date must be today or a past date.' });
        return;
      }
      payoutTimestamp = parsedDate.isoTimestamp;
      payoutDateIso = parsedDate.isoDateOnly;
    }

    let interestPaid = 0;
    let principalReturned = 0;

    if (kind === 'Full Return') {
      const rawCustomInterest =
        req.body?.interestAmount !== undefined && req.body?.interestAmount !== ''
          ? roundINR(Number(req.body.interestAmount))
          : live.accruedInterestPayable;
      if (!Number.isFinite(rawCustomInterest) || rawCustomInterest < 0 || rawCustomInterest > 50_000_000) {
        res.status(400).json({ error: 'Enter a valid final interest amount in INR.' });
        return;
      }
      interestPaid = rawCustomInterest;
      principalReturned = inv.remainingPrincipal;
      inv.remainingPrincipal = 0;
      inv.status = 'Returned';
      inv.lastInterestPaidDate = payoutDateIso;
    } else if (kind === 'Monthly Interest') {
      const rawInterest = roundINR(Number(req.body?.interestAmount));
      if (!Number.isFinite(rawInterest) || rawInterest <= 0 || rawInterest > 50_000_000) {
        res.status(400).json({ error: 'Enter a valid interest payout amount in INR.' });
        return;
      }
      interestPaid = rawInterest;
      principalReturned = 0;
      if (payoutDateIso > inv.lastInterestPaidDate) {
        inv.lastInterestPaidDate = payoutDateIso;
      }
    } else {
      const rawInterest = roundINR(Number(req.body?.interestAmount || 0));
      const rawPrincipal = roundINR(Number(req.body?.principalAmount || 0));
      if (
        !Number.isFinite(rawInterest) ||
        !Number.isFinite(rawPrincipal) ||
        rawInterest < 0 ||
        rawPrincipal < 0 ||
        rawInterest + rawPrincipal <= 0
      ) {
        res.status(400).json({ error: 'Enter valid principal and/or interest payout amounts.' });
        return;
      }
      interestPaid = rawInterest;
      principalReturned = Math.min(inv.remainingPrincipal, rawPrincipal);
      inv.remainingPrincipal = Math.max(0, inv.remainingPrincipal - principalReturned);
      if (interestPaid > 0 && payoutDateIso > inv.lastInterestPaidDate) {
        inv.lastInterestPaidDate = payoutDateIso;
      }
      if (inv.remainingPrincipal <= 0) {
        inv.remainingPrincipal = 0;
        inv.status = 'Returned';
      }
    }

    inv.totalInterestPaid = roundINR(inv.totalInterestPaid + interestPaid);
    inv.totalPrincipalReturned = roundINR(inv.totalPrincipalReturned + principalReturned);

    const referenceId =
      cleanText(req.body?.referenceId, 48) ||
      `${mode === 'UPI' ? 'UPI' : mode === 'Cash' ? 'CASH' : 'IMPS'}/${crypto.randomInt(100000, 999999)}`;
    const note = cleanText(req.body?.note, 160);

    const payout: InvestorPayout = {
      id: `ivp-${Date.now()}-${crypto.randomInt(100, 999)}`,
      voucherNumber: `RF-IVP-${crypto.randomInt(1000, 9999)}`,
      investorId: inv.id,
      accountNumber: inv.accountNumber,
      firmName: inv.firmName,
      investorName: inv.investorName,
      date: payoutTimestamp,
      kind,
      mode,
      totalAmount: roundINR(interestPaid + principalReturned),
      principalReturned,
      interestPaid,
      remainingPrincipalAfter: inv.remainingPrincipal,
      referenceId,
      note: note || undefined,
    };

    if (!Array.isArray(portfolioState.investorPayouts)) {
      portfolioState.investorPayouts = [];
    }
    portfolioState.investorPayouts.unshift(payout);
    portfolioState.investorPayouts.sort((a, b) => b.date.localeCompare(a.date));
    saveStore(portfolioState);
    broadcastState('investor_payout_recorded', { investorId: inv.id, payoutId: payout.id });
    res.status(201).json({ payout, investor: inv, portfolio: portfolioState });
  });

  // Delete / Undo a mistaken Investor Payout
  app.delete('/api/investors/payouts/:payoutId', (req: Request, res: Response) => {
    const payoutId = cleanText(req.params.payoutId, 64);
    const list = portfolioState.investorPayouts ?? [];
    const idx = list.findIndex((p) => p.id === payoutId);
    if (idx === -1) {
      res.status(404).json({ error: 'Investor payout voucher not found.' });
      return;
    }

    const [removed] = list.splice(idx, 1);
    portfolioState.investorPayouts = list;

    const inv = (portfolioState.investors ?? []).find((i) => i.id === removed.investorId);
    if (inv) {
      inv.totalPrincipalReturned = Math.max(
        0,
        roundINR(inv.totalPrincipalReturned - removed.principalReturned),
      );
      inv.totalInterestPaid = Math.max(
        0,
        roundINR(inv.totalInterestPaid - removed.interestPaid),
      );
      inv.remainingPrincipal = Math.min(
        inv.principalAmount,
        Math.max(0, roundINR(inv.principalAmount - inv.totalPrincipalReturned)),
      );
      inv.status = inv.remainingPrincipal > 0 ? 'Active' : 'Returned';

      const remainingIntPayouts = list
        .filter((p) => p.investorId === inv.id && p.interestPaid > 0)
        .sort((a, b) => b.date.localeCompare(a.date));
      inv.lastInterestPaidDate = remainingIntPayouts[0]
        ? remainingIntPayouts[0].date.slice(0, 10)
        : inv.depositDate;
    }

    saveStore(portfolioState);
    broadcastState('investor_payout_deleted', { payoutId: removed.id });
    res.json({ deletedPayout: removed, investor: inv, portfolio: portfolioState });
  });

  // Top-Up / Refinance Flow: Atomically close existing 3W loan & open a linked fresh loan
  app.post('/api/loans/:loanId/refinance', (req: Request, res: Response) => {
    const loanId = cleanText(req.params.loanId, 64);
    const oldLoan = portfolioState.loans.find((l) => l.id === loanId);
    if (!oldLoan) {
      res.status(404).json({ error: 'Source 3-wheeler loan account not found.' });
      return;
    }
    if (oldLoan.status === 'Closed' || oldLoan.remainingBalance <= 0) {
      res.status(400).json({ error: 'This loan is already closed and cannot be refinanced.' });
      return;
    }

    const foreclosureQuote = computeForeclosureAmount(oldLoan);
    const settlementAmount =
      req.body?.settlementAmount !== undefined && req.body?.settlementAmount !== ''
        ? roundINR(Number(req.body.settlementAmount))
        : foreclosureQuote.netForeclosurePayable;
    if (!Number.isFinite(settlementAmount) || settlementAmount <= 0 || settlementAmount > 2_000_000) {
      res.status(400).json({ error: 'Enter a valid old-loan settlement amount in INR.' });
      return;
    }

    const freshTopUpCash = roundINR(Number(req.body?.freshTopUpCash || 0));
    if (!Number.isFinite(freshTopUpCash) || freshTopUpCash < 0 || freshTopUpCash > 1_000_000) {
      res.status(400).json({ error: 'Enter a valid fresh top-up cash amount in INR.' });
      return;
    }

    const isVehicleUpgrade = Boolean(req.body?.isVehicleUpgrade);
    const firmName = cleanText(req.body?.firmName, 70) || oldLoan.firmName;
    const interestRatePa = Number(req.body?.interestRatePa);
    const tenureMonths = Math.floor(Number(req.body?.tenureMonths));
    const frequency = (req.body?.frequency as RepaymentFrequency) || oldLoan.frequency || 'Monthly';
    const fieldAgent = cleanText(req.body?.fieldAgent, 50) || oldLoan.fieldAgent || 'Branch Desk';
    const note = cleanText(req.body?.note, 160);

    if (!Number.isFinite(interestRatePa) || interestRatePa < 0 || interestRatePa > 36) {
      res.status(400).json({ error: 'Simple interest rate must be between 0% and 36% p.a.' });
      return;
    }
    if (!Number.isFinite(tenureMonths) || tenureMonths < 6 || tenureMonths > 60) {
      res.status(400).json({ error: 'New tenure must be between 6 and 60 months.' });
      return;
    }
    if (frequency !== 'Monthly' && frequency !== 'Weekly') {
      res.status(400).json({ error: 'Invalid repayment frequency.' });
      return;
    }

    let refinanceTimestamp = new Date().toISOString();
    let refinanceDateIso = offsetIsoDate(0);
    const rawRefinanceDate = req.body?.refinanceDate;
    if (rawRefinanceDate !== undefined && rawRefinanceDate !== '') {
      const parsedDate = parsePaymentIsoDate(rawRefinanceDate);
      if (!parsedDate) {
        res.status(400).json({ error: 'Refinance date must be today or a past date.' });
        return;
      }
      refinanceTimestamp = parsedDate.isoTimestamp;
      refinanceDateIso = parsedDate.isoDateOnly;
    }

    let nextVehicle = { ...oldLoan.vehicle, hypothecationStatus: 'HP Active' as const };
    let newPrincipal = settlementAmount + freshTopUpCash;

    if (isVehicleUpgrade) {
      const allowedCategories: VehicleCategory[] = [
        'Passenger Auto',
        'E-Rickshaw',
        'Cargo 3-Wheeler',
      ];
      const allowedFuels: FuelType[] = ['CNG', 'Electric', 'Diesel', 'LPG', 'Petrol'];
      const category = (req.body?.category as VehicleCategory) || oldLoan.vehicle.category;
      const fuelType = (req.body?.fuelType as FuelType) || oldLoan.vehicle.fuelType;
      const make = cleanText(req.body?.make, 40);
      const model = cleanText(req.body?.model, 60);
      const rtoNumber = cleanText(req.body?.rtoNumber, 24).toUpperCase();
      const year = Math.floor(Number(req.body?.year) || new Date().getFullYear());
      const onRoadPrice = roundINR(Number(req.body?.onRoadPrice));
      const downPayment = roundINR(Number(req.body?.downPayment || 0));

      if (!allowedCategories.includes(category) || !allowedFuels.includes(fuelType)) {
        res.status(400).json({ error: 'Select valid upgraded vehicle category and fuel type.' });
        return;
      }
      if (make.length < 2 || model.length < 1 || rtoNumber.length < 6) {
        res.status(400).json({ error: 'Enter upgraded 3-wheeler make, model, and RTO number.' });
        return;
      }
      const normalizedUpgradeRto = rtoNumber.replace(/[^A-Z0-9]/g, '');
      const duplicateUpgradeRto = portfolioState.loans.find(
        (l) =>
          l.id !== oldLoan.id &&
          l.status !== 'Closed' &&
          l.vehicle.rtoNumber.replace(/[^A-Z0-9]/g, '') === normalizedUpgradeRto,
      );
      if (duplicateUpgradeRto) {
        res.status(400).json({
          error: `Another active loan (${duplicateUpgradeRto.loanNumber}) already exists for RTO ${duplicateUpgradeRto.vehicle.rtoNumber}.`,
        });
        return;
      }
      if (!Number.isFinite(onRoadPrice) || onRoadPrice < 60000 || onRoadPrice > 1_500_000) {
        res.status(400).json({ error: 'Enter a valid on-road price for the upgraded 3-wheeler.' });
        return;
      }
      if (!Number.isFinite(downPayment) || downPayment < 0 || downPayment >= onRoadPrice - 20000) {
        res.status(400).json({ error: 'Down payment must leave at least ₹20,000 financed principal.' });
        return;
      }

      newPrincipal = onRoadPrice - downPayment;
      nextVehicle = {
        category,
        make,
        model,
        fuelType,
        year,
        rtoNumber,
        chassisLast6: String(crypto.randomInt(100000, 999999)),
        onRoadPrice,
        downPayment,
        hypothecationStatus: 'HP Active',
        insuranceValidTill: offsetIsoDate(365),
        imageUrl: VEHICLE_IMAGES[category],
      };
    }

    if (newPrincipal < 20000 || newPrincipal > 1_500_000) {
      res.status(400).json({
        error: 'New financed principal must be between ₹20,000 and ₹15,00,000.',
      });
      return;
    }

    createSnapshot(portfolioState, `Before Refinance ${oldLoan.loanNumber}`);

    const quote = calculateLoanQuote(
      isVehicleUpgrade ? nextVehicle.onRoadPrice : newPrincipal,
      isVehicleUpgrade ? nextVehicle.downPayment : 0,
      interestRatePa,
      tenureMonths,
      frequency,
    );

    const newLoanYear = Number(refinanceDateIso.slice(0, 4)) || new Date().getFullYear();
    const newLoanId = `ln-${Date.now()}-${crypto.randomInt(100, 999)}`;
    const newLoanNumber = `RF-${newLoanYear}-${crypto.randomInt(2000, 9999)}`;
    const firstDue = advanceDueDate(refinanceDateIso, frequency, 1);

    // 1. Settle & close old loan via Refinance Foreclosure receipt
    const oldPrincipalRatio =
      oldLoan.totalPayable > 0 ? oldLoan.principalAmount / oldLoan.totalPayable : 0.78;
    const oldLatePaid = Math.min(settlementAmount, oldLoan.lateFeeDue);
    const oldApplied = Math.max(0, settlementAmount - oldLatePaid);
    const oldPrincipalPart = roundINR(oldApplied * oldPrincipalRatio);
    const oldInterestPart = Math.max(0, oldApplied - oldPrincipalPart);

    oldLoan.remainingBalance = 0;
    oldLoan.lateFeeDue = 0;
    oldLoan.emisPaid = oldLoan.totalEmis;
    oldLoan.totalCollected = roundINR(oldLoan.totalCollected + settlementAmount);
    oldLoan.lastPaymentDate = refinanceTimestamp;
    oldLoan.status = 'Closed';
    oldLoan.vehicle.hypothecationStatus = isVehicleUpgrade ? 'NOC Issued' : 'HP Active';
    oldLoan.refinancedToLoanId = newLoanId;
    oldLoan.refinancedToLoanNumber = newLoanNumber;

    const settlementReceipt: CollectionRecord = {
      id: `col-${Date.now()}-${crypto.randomInt(100, 999)}`,
      receiptNumber: `RF-REF-${crypto.randomInt(1000, 9999)}`,
      loanId: oldLoan.id,
      loanNumber: oldLoan.loanNumber,
      firmName: oldLoan.firmName,
      borrowerName: oldLoan.borrower.fullName,
      rtoNumber: oldLoan.vehicle.rtoNumber,
      date: refinanceTimestamp,
      dueDate: oldLoan.nextDueDate,
      kind: 'Foreclosure',
      mode: 'IMPS / Bank',
      totalAmount: settlementAmount,
      principalComponent: oldPrincipalPart,
      interestComponent: oldInterestPart,
      lateFeePaid: oldLatePaid,
      balanceAfter: 0,
      referenceId: `REFINANCE->${newLoanNumber}`,
      collectedBy: fieldAgent,
      note:
        note ||
        `Closed via ${isVehicleUpgrade ? 'Vehicle Upgrade Refinance' : 'Cash Top-Up Refinance'} into ${newLoanNumber}`,
    };

    // 2. Create linked fresh Top-Up / Refinance Loan
    const newLoan: ThreeWheelerLoan = {
      id: newLoanId,
      loanNumber: newLoanNumber,
      firmName,
      borrower: { ...oldLoan.borrower },
      vehicle: nextVehicle,
      principalAmount: quote.sanctionedPrincipal,
      interestType: 'Simple Interest',
      interestRatePa,
      tenureMonths,
      frequency,
      emiAmount: quote.emiAmount,
      totalPayable: quote.totalPayable,
      totalInterest: quote.totalInterest,
      remainingBalance: quote.totalPayable,
      totalCollected: 0,
      emisPaid: 0,
      totalEmis: quote.totalEmis,
      lateFeeDue: 0,
      disbursementDate: refinanceDateIso,
      nextDueDate: firstDue,
      lastPaymentDate: refinanceTimestamp,
      status: 'Active',
      fieldAgent,
      documents: !isVehicleUpgrade && oldLoan.documents ? [...oldLoan.documents] : undefined,
      refinancedFromLoanId: oldLoan.id,
      refinancedFromLoanNumber: oldLoan.loanNumber,
      topUpCashDisbursed: isVehicleUpgrade ? 0 : freshTopUpCash,
    };

    portfolioState.collections.unshift(settlementReceipt);
    portfolioState.collections.sort((a, b) => b.date.localeCompare(a.date));
    portfolioState.loans.unshift(newLoan);

    saveStore(portfolioState);
    broadcastState('loan_refinanced', { oldLoanId: oldLoan.id, newLoanId: newLoan.id });
    res.status(201).json({
      oldLoan,
      newLoan,
      settlementReceipt,
      portfolio: portfolioState,
    });
  });

  app.post('/api/reset', (_req: Request, res: Response) => {
    createSnapshot(portfolioState, 'Safety Before Clear');
    portfolioState = createEmptyPortfolio(portfolioState.lender.firms);
    saveStore(portfolioState);
    broadcastState('portfolio_reset');
    res.json(portfolioState);
  });

  if (process.env.NODE_ENV !== 'production') {
    app.get('/@vite/client', (_req: Request, res: Response) => {
      res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) {
  return url;
}
export class ErrorOverlay extends HTMLElement {}
`);
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`RAMESHWARI FINANCIERS server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
