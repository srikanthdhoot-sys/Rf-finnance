import * as XLSX from 'xlsx';
import type {
  FuelType,
  HandLoanRateUnit,
  RepaymentFrequency,
  VehicleCategory,
} from '../types/finance.ts';

export interface Parsed3WLoanRow {
  rowNumber: number;
  firmName: string;
  loanNumber: string;
  fullName: string;
  mobile: string;
  city: string;
  area: string;
  aadhaarLast4: string;
  guarantorName: string;
  guarantorMobile: string;
  category: VehicleCategory;
  make: string;
  model: string;
  fuelType: FuelType;
  year: number;
  rtoNumber: string;
  onRoadPrice: number;
  downPayment: number;
  principalAmount: number;
  interestRatePa: number;
  tenureMonths: number;
  frequency: RepaymentFrequency;
  emisPaid: number;
  lateFeeDue: number;
  disbursementDate: string;
  nextDueDate: string;
  fieldAgent: string;
  error?: string;
}

export interface ParsedHandLoanRow {
  rowNumber: number;
  firmName: string;
  loanNumber: string;
  borrowerName: string;
  mobile: string;
  city: string;
  linkedRtoNumber: string;
  referencePerson: string;
  purpose: string;
  principalAmount: number;
  remainingPrincipal: number;
  interestRate: number;
  rateUnit: HandLoanRateUnit;
  durationMonths: number;
  disbursementDate: string;
  dueDate: string;
  lastInterestSettledDate: string;
  totalInterestPaid: number;
  notes: string;
  error?: string;
}

function normalizeKey(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function pickCell(
  normalizedRow: Record<string, unknown>,
  aliases: string[],
): unknown {
  for (const alias of aliases) {
    const val = normalizedRow[alias];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return val;
    }
  }
  return '';
}

function parseNumber(val: unknown, fallback = 0): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const cleaned = val.replace(/[₹,\s%]/g, '').trim();
    const num = Number(cleaned);
    if (Number.isFinite(num)) return num;
  }
  return fallback;
}

function toValidIsoDate(year: number, month: number, day: number): string {
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1900 || year > 2100) return '';
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return '';
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseExcelDate(val: unknown): string {
  if (val === undefined || val === null || val === '') return '';
  if (typeof val === 'number' && val > 25000 && val < 80000) {
    // Excel serial date
    const utcDays = Math.floor(val - 25569);
    const d = new Date(utcDays * 86400 * 1000);
    if (!Number.isNaN(d.getTime())) {
      return toValidIsoDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
    }
  }
  const str = String(val).trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(str);
  if (iso) {
    return toValidIsoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }
  // Support DD/MM/YYYY or DD-MM-YYYY (common in India)
  const dmy = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    return toValidIsoDate(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]));
  }
  // Support 2-digit Indian year DD/MM/YY or DD-MM-YY
  const dmyShort = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2})$/);
  if (dmyShort) {
    return toValidIsoDate(2000 + Number(dmyShort[3]), Number(dmyShort[2]), Number(dmyShort[1]));
  }
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    return toValidIsoDate(parsed.getFullYear(), parsed.getMonth() + 1, parsed.getDate());
  }
  return '';
}

export async function parse3WLoansFile(
  file: File,
  defaultFirm: string,
): Promise<Parsed3WLoanRow[]> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const firstSheet = wb.Sheets[wb.SheetNames[0]];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet, {
    defval: '',
  });

  return rawRows
    .map((raw, idx) => {
      const norm: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(raw)) {
        norm[normalizeKey(k)] = v;
      }

      const firmName =
        String(
          pickCell(norm, ['firmname', 'firm', 'company', 'companyname', 'lenderfirm', 'branch']),
        ).trim() || defaultFirm;
      const loanNumber = String(
        pickCell(norm, ['loannumber', 'loanno', 'accountno', 'hpno', 'agreementno']),
      ).trim();
      const fullName = String(
        pickCell(norm, [
          'borrowername',
          'customername',
          'fullname',
          'name',
          'partyname',
          'customer',
          'borrower',
        ]),
      ).trim();
      const mobile = String(
        pickCell(norm, ['mobile', 'mobileno', 'phone', 'phoneno', 'contact', 'contactno']),
      ).trim();
      const city = String(pickCell(norm, ['city', 'town', 'district'])).trim();
      const area = String(pickCell(norm, ['area', 'address', 'stand', 'locality'])).trim() || 'Main Stand';
      const aadhaarLast4 = String(
        pickCell(norm, ['aadhaarlast4', 'aadhaar', 'aadhar', 'kyc']),
      )
        .replace(/\D/g, '')
        .slice(-4);
      const guarantorName = String(
        pickCell(norm, ['guarantorname', 'guarantor', 'surety', 'reference']),
      ).trim();
      const guarantorMobile = String(
        pickCell(norm, ['guarantormobile', 'guarantorphone', 'suretymobile']),
      ).trim();

      const rawCat = String(
        pickCell(norm, ['vehiclecategory', '3wcategory', 'category', 'vehicletype', 'type']),
      ).trim();
      const category: VehicleCategory = /rick|ev|elec/i.test(rawCat)
        ? 'E-Rickshaw'
        : /cargo|load|goods/i.test(rawCat)
          ? 'Cargo 3-Wheeler'
          : 'Passenger Auto';

      const make = String(pickCell(norm, ['make', 'brand', 'vehiclemake'])).trim() || 'Bajaj';
      const model =
        String(pickCell(norm, ['model', 'vehiclemodel', 'vehicle'])).trim() || 'RE Compact 3W';

      const rawFuel = String(pickCell(norm, ['fueltype', 'fuel'])).trim();
      const fuelType: FuelType = /elec|ev|bat/i.test(rawFuel)
        ? 'Electric'
        : /diesel/i.test(rawFuel)
          ? 'Diesel'
          : /lpg/i.test(rawFuel)
            ? 'LPG'
            : /petrol/i.test(rawFuel)
              ? 'Petrol'
              : category === 'E-Rickshaw'
                ? 'Electric'
                : 'CNG';

      const year = Math.floor(parseNumber(pickCell(norm, ['year', 'modelyear']), 2025));
      const rtoNumber = String(
        pickCell(norm, ['rtonumber', 'rto', 'vehicleno', 'vehiclenumber', 'regno', 'registrationno']),
      )
        .trim()
        .toUpperCase();

      const onRoadPrice = parseNumber(
        pickCell(norm, ['onroadprice', 'vehicleprice', 'price', 'cost']),
        0,
      );
      const downPayment = parseNumber(
        pickCell(norm, ['downpayment', 'margin', 'advance']),
        0,
      );
      const principalRaw = parseNumber(
        pickCell(norm, ['principalamount', 'principal', 'loanamount', 'financeamount', 'amount']),
        0,
      );
      const principalAmount =
        principalRaw > 0 ? principalRaw : Math.max(0, onRoadPrice - downPayment);
      const finalOnRoad =
        onRoadPrice > 0 ? onRoadPrice : principalAmount + Math.max(0, downPayment);

      const interestRatePa = Math.max(
        0,
        parseNumber(
          pickCell(norm, ['interestratepa', 'interestrate', 'rate', 'roi', 'interest']),
          13.5,
        ),
      );
      const tenureMonths = Math.max(
        1,
        Math.floor(parseNumber(pickCell(norm, ['tenuremonths', 'tenure', 'months', 'duration']), 24)),
      );
      const rawFreq = String(pickCell(norm, ['frequency', 'emifrequency', 'repayment'])).trim();
      const frequency: RepaymentFrequency = /week/i.test(rawFreq) ? 'Weekly' : 'Monthly';

      const emisPaid = Math.max(
        0,
        Math.floor(parseNumber(pickCell(norm, ['emispaid', 'paidemis', 'installmentspaid']), 0)),
      );
      const lateFeeDue = Math.max(
        0,
        parseNumber(pickCell(norm, ['latefeedue', 'latefee', 'penalty']), 0),
      );
      const disbursementDate = parseExcelDate(
        pickCell(norm, ['disbursementdate', 'loandate', 'startdate', 'date']),
      );
      const nextDueDate = parseExcelDate(
        pickCell(norm, ['nextduedate', 'duedate', 'emiduedate']),
      );
      const fieldAgent =
        String(pickCell(norm, ['fieldagent', 'agent', 'collector', 'executive'])).trim() ||
        'Srikanth Dhoot';

      let error: string | undefined;
      if (fullName.length < 2) {
        error = 'Missing Borrower Name';
      } else if (mobile.replace(/\D/g, '').length < 10) {
        error = 'Invalid/missing 10-digit Mobile';
      } else if (principalAmount < 5000) {
        error = 'Loan Principal must be at least ₹5,000';
      }

      return {
        rowNumber: idx + 2,
        firmName,
        loanNumber,
        fullName,
        mobile,
        city,
        area,
        aadhaarLast4,
        guarantorName,
        guarantorMobile,
        category,
        make,
        model,
        fuelType,
        year,
        rtoNumber,
        onRoadPrice: finalOnRoad,
        downPayment,
        principalAmount,
        interestRatePa,
        tenureMonths,
        frequency,
        emisPaid,
        lateFeeDue,
        disbursementDate,
        nextDueDate,
        fieldAgent,
        error,
      };
    })
    .filter((r) => r.fullName || r.mobile || r.principalAmount > 0 || r.rtoNumber);
}

export async function parseHandLoansFile(
  file: File,
  defaultFirm: string,
): Promise<ParsedHandLoanRow[]> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const firstSheet = wb.Sheets[wb.SheetNames[0]];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet, {
    defval: '',
  });

  return rawRows
    .map((raw, idx) => {
      const norm: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(raw)) {
        norm[normalizeKey(k)] = v;
      }

      const firmName =
        String(
          pickCell(norm, ['firmname', 'firm', 'company', 'companyname', 'lenderfirm']),
        ).trim() || defaultFirm;
      const loanNumber = String(
        pickCell(norm, ['loannumber', 'loanno', 'handloanno', 'refno']),
      ).trim();
      const borrowerName = String(
        pickCell(norm, ['borrowername', 'customername', 'fullname', 'name', 'partyname']),
      ).trim();
      const mobile = String(
        pickCell(norm, ['mobile', 'mobileno', 'phone', 'phoneno', 'contact']),
      ).trim();
      const city = String(pickCell(norm, ['city', 'town'])).trim() || 'Pune';
      const linkedRtoNumber = String(
        pickCell(norm, ['linkedrtonumber', 'rtonumber', 'rto', 'vehicleno']),
      )
        .trim()
        .toUpperCase();
      const referencePerson = String(
        pickCell(norm, ['referenceperson', 'reference', 'guarantor']),
      ).trim();
      const purpose =
        String(pickCell(norm, ['purpose', 'reason', 'remarks'])).trim() || 'Hand Loan';
      const principalAmount = parseNumber(
        pickCell(norm, ['principalamount', 'principal', 'loanamount', 'amount']),
        0,
      );
      const remRaw = pickCell(norm, ['remainingprincipal', 'balance', 'pendingprincipal']);
      const remainingPrincipal =
        remRaw !== '' ? parseNumber(remRaw, principalAmount) : principalAmount;
      const interestRate = parseNumber(
        pickCell(norm, ['interestrate', 'rate', 'interest']),
        2.0,
      );
      const rawUnit = String(pickCell(norm, ['rateunit', 'unit', 'interestunit'])).trim();
      const rateUnit: HandLoanRateUnit = /annum|year|pa|p\.a/i.test(rawUnit)
        ? 'Per Annum'
        : 'Per Month';
      const durationMonths = Math.max(
        1,
        Math.floor(parseNumber(pickCell(norm, ['durationmonths', 'duration', 'months']), 6)),
      );
      const disbursementDate = parseExcelDate(
        pickCell(norm, ['disbursementdate', 'loandate', 'startdate', 'date']),
      );
      const dueDate = parseExcelDate(pickCell(norm, ['duedate', 'maturitydate']));
      const lastInterestSettledDate = parseExcelDate(
        pickCell(norm, ['lastinterestpaiddate', 'lastinterestsettleddate', 'interestpaidtill']),
      );
      const totalInterestPaid = parseNumber(
        pickCell(norm, ['totalinterestpaid', 'interestpaid']),
        0,
      );
      const notes = String(pickCell(norm, ['notes', 'note'])).trim();

      let error: string | undefined;
      if (borrowerName.length < 2) {
        error = 'Missing Borrower Name';
      } else if (mobile.replace(/\D/g, '').length < 10) {
        error = 'Invalid/missing 10-digit Mobile';
      } else if (principalAmount < 500) {
        error = 'Principal must be at least ₹500';
      }

      return {
        rowNumber: idx + 2,
        firmName,
        loanNumber,
        borrowerName,
        mobile,
        city,
        linkedRtoNumber,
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
        notes,
        error,
      };
    })
    .filter((r) => r.borrowerName || r.mobile || r.principalAmount > 0);
}

export function download3WLoansTemplate(firms: string[]): void {
  const f1 = firms[0] || 'Rameshwari Financiers';
  const f2 = firms[1] || 'Rameshwari Auto Credit';
  const f3 = firms[2] || 'Rameshwari Mobility Finance';

  const sampleRows = [
    {
      'Firm Name': f1,
      'Loan Number': 'RF-2026-2001',
      'Borrower Name': 'Ramesh Pawar',
      Mobile: '9823411220',
      City: 'Pune',
      Area: 'Swargate Auto Stand',
      'Aadhaar Last 4': '4421',
      'Guarantor Name': 'Sunil Kale',
      'Guarantor Mobile': '9822055441',
      'Vehicle Category': 'Passenger Auto',
      Make: 'Bajaj',
      Model: 'RE Compact 4S CNG',
      'Fuel Type': 'CNG',
      Year: 2025,
      'RTO Number': 'MH 12 AB 4521',
      'On-Road Price': 285000,
      'Down Payment': 55000,
      'Principal Amount': 230000,
      'Interest Rate (% p.a.)': 13.5,
      'Tenure (Months)': 36,
      Frequency: 'Monthly',
      'EMIs Paid': 6,
      'Late Fee Due': 0,
      'Disbursement Date': '2026-05-10',
      'Next Due Date': '2026-12-10',
      'Field Agent': 'Vikram Shinde',
    },
    {
      'Firm Name': f2,
      'Loan Number': 'RF-2026-2002',
      'Borrower Name': 'Imran Shaikh',
      Mobile: '9765422331',
      City: 'Surat',
      Area: 'Varachha Yard',
      'Aadhaar Last 4': '8890',
      'Guarantor Name': 'Farooq Patel',
      'Guarantor Mobile': '9879011223',
      'Vehicle Category': 'E-Rickshaw',
      Make: 'Mahindra',
      Model: 'Treo Plus',
      'Fuel Type': 'Electric',
      Year: 2025,
      'RTO Number': 'GJ 05 EV 9012',
      'On-Road Price': 320000,
      'Down Payment': 60000,
      'Principal Amount': 260000,
      'Interest Rate (% p.a.)': 12.5,
      'Tenure (Months)': 24,
      Frequency: 'Monthly',
      'EMIs Paid': 10,
      'Late Fee Due': 250,
      'Disbursement Date': '2026-01-15',
      'Next Due Date': '2026-12-01',
      'Field Agent': 'Pratik Parmar',
    },
    {
      'Firm Name': f3,
      'Loan Number': 'RF-2026-2003',
      'Borrower Name': 'Sandeep Verma',
      Mobile: '9414288776',
      City: 'Jaipur',
      Area: 'Transport Nagar',
      'Aadhaar Last 4': '3109',
      'Guarantor Name': 'Mahesh Verma',
      'Guarantor Mobile': '9829033445',
      'Vehicle Category': 'Cargo 3-Wheeler',
      Make: 'Piaggio',
      Model: 'Ape Xtra LDX',
      'Fuel Type': 'Diesel',
      Year: 2024,
      'RTO Number': 'RJ 14 GC 7721',
      'On-Road Price': 350000,
      'Down Payment': 70000,
      'Principal Amount': 280000,
      'Interest Rate (% p.a.)': 14.0,
      'Tenure (Months)': 30,
      Frequency: 'Monthly',
      'EMIs Paid': 12,
      'Late Fee Due': 0,
      'Disbursement Date': '2025-12-05',
      'Next Due Date': '2026-12-18',
      'Field Agent': 'Harish Meena',
    },
  ];

  const notesSheet = [
    { Field: 'Firm Name', Required: 'Yes', Notes: `Enter firm name (e.g. ${f1}, ${f2}, ${f3})` },
    { Field: 'Borrower Name', Required: 'Yes', Notes: 'Customer full name' },
    { Field: 'Mobile', Required: 'Yes', Notes: '10-digit Indian mobile number' },
    { Field: 'Principal Amount', Required: 'Yes*', Notes: 'Financed loan amount (or fill On-Road Price + Down Payment)' },
    { Field: 'Interest Rate (% p.a.)', Required: 'Optional', Notes: 'Simple interest % per annum (default 13.5)' },
    { Field: 'Tenure (Months)', Required: 'Optional', Notes: 'Loan tenure in months (default 24)' },
    { Field: 'EMIs Paid', Required: 'Optional', Notes: 'Number of EMIs already paid by existing customer (auto-calculates live remaining balance)' },
    { Field: 'Disbursement Date / Next Due Date', Required: 'Optional', Notes: 'YYYY-MM-DD or DD/MM/YYYY format' },
  ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(sampleRows);
  ws['!cols'] = Object.keys(sampleRows[0]).map((k) => ({ wch: Math.max(k.length + 4, 18) }));
  const wsNotes = XLSX.utils.json_to_sheet(notesSheet);
  wsNotes['!cols'] = [{ wch: 30 }, { wch: 12 }, { wch: 68 }];

  XLSX.utils.book_append_sheet(wb, ws, '3W Customers');
  XLSX.utils.book_append_sheet(wb, wsNotes, 'Instructions');
  XLSX.writeFile(wb, 'Rameshwari-3W-Loans-Import-Template.xlsx');
}

export function downloadHandLoansTemplate(firms: string[]): void {
  const f1 = firms[0] || 'Rameshwari Financiers';
  const f2 = firms[1] || 'Rameshwari Auto Credit';

  const sampleRows = [
    {
      'Firm Name': f1,
      'Loan Number': 'RF-HL-501',
      'Borrower Name': 'Ganesh Jadhav',
      Mobile: '9823400112',
      City: 'Pune',
      'Linked RTO Number': 'MH 12 RT 4821',
      'Reference Person': 'Vikram Shinde',
      Purpose: 'Engine Repair Advance',
      'Principal Amount': 25000,
      'Remaining Principal': 25000,
      'Interest Rate': 2.0,
      'Rate Unit': 'Per Month',
      'Duration (Months)': 6,
      'Disbursement Date': '2026-10-01',
      'Due Date': '2027-04-01',
      'Last Interest Paid Date': '2026-11-01',
      'Total Interest Paid': 500,
      Notes: 'Monthly ₹500 interest',
    },
    {
      'Firm Name': f2,
      'Loan Number': 'RF-HL-502',
      'Borrower Name': 'Nilesh Patel',
      Mobile: '9879211223',
      City: 'Surat',
      'Linked RTO Number': 'GJ 05 BX 7731',
      'Reference Person': 'Pratik Parmar',
      Purpose: 'Insurance Renewal',
      'Principal Amount': 40000,
      'Remaining Principal': 30000,
      'Interest Rate': 18.0,
      'Rate Unit': 'Per Annum',
      'Duration (Months)': 4,
      'Disbursement Date': '2026-09-15',
      'Due Date': '2027-01-15',
      'Last Interest Paid Date': '2026-11-15',
      'Total Interest Paid': 1200,
      Notes: '₹10,000 principal returned',
    },
  ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(sampleRows);
  ws['!cols'] = Object.keys(sampleRows[0]).map((k) => ({ wch: Math.max(k.length + 4, 18) }));
  XLSX.utils.book_append_sheet(wb, ws, 'Hand Loans');
  XLSX.writeFile(wb, 'Rameshwari-HandLoans-Import-Template.xlsx');
}
