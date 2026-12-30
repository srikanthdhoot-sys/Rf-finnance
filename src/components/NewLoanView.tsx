import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Building2, Check, UserCheck, UserPlus, Search } from 'lucide-react';
import type {
  FuelType,
  RepaymentFrequency,
  ThreeWheelerLoan,
  VehicleCategory,
} from '../types/finance.ts';
import {
  advanceDueDate,
  calculateLoanQuote,
  formatINR,
  formatIndianDate,
  getBorrowerRepeatHistory,
  getCustomerIdentityKey,
  getDaysDeltaFromToday,
  getIndiaTodayIso,
  getUniqueCustomers,
  normalizeRtoKey,
} from '../lib/financeMath.ts';
import { BorrowerHistoryBadge } from './BorrowerHistoryBadge.tsx';

import { cloudCreateLoan } from '../lib/cloudStore.ts';

interface NewLoanViewProps {
  uid: string;
  firms: string[];
  existingLoans: ThreeWheelerLoan[];
  prefillFromLoan?: ThreeWheelerLoan | null;
  onLoanDisbursed: (loanId: string) => void;
  onOpenManageFirms: () => void;
  onCancel: () => void;
}

const VEHICLE_PRESETS: {
  label: string;
  category: VehicleCategory;
  make: string;
  model: string;
  fuelType: FuelType;
  financeAmount: number;
}[] = [
  {
    label: 'Bajaj RE Compact CNG',
    category: 'Passenger Auto',
    make: 'Bajaj',
    model: 'RE Compact 4S CNG',
    fuelType: 'CNG',
    financeAmount: 230000,
  },
  {
    label: 'Mahindra Treo Plus EV',
    category: 'E-Rickshaw',
    make: 'Mahindra',
    model: 'Treo Plus Li-Ion',
    fuelType: 'Electric',
    financeAmount: 280000,
  },
  {
    label: 'Piaggio Ape Xtra Cargo',
    category: 'Cargo 3-Wheeler',
    make: 'Piaggio',
    model: 'Ape Xtra LDX Diesel',
    fuelType: 'Diesel',
    financeAmount: 260000,
  },
  {
    label: 'TVS King Deluxe CNG',
    category: 'Passenger Auto',
    make: 'TVS',
    model: 'King Deluxe Plus CNG',
    fuelType: 'CNG',
    financeAmount: 205000,
  },
];

const CATEGORY_IMG: Record<VehicleCategory, string> = {
  'Passenger Auto': '/src/assets/images/india_passenger_auto_1796636613471.jpg',
  'E-Rickshaw': '/src/assets/images/india_electric_erickshaw_1796636614324.jpg',
  'Cargo 3-Wheeler': '/src/assets/images/india_cargo_threewheeler_1796636614575.jpg',
};

export const NewLoanView: React.FC<NewLoanViewProps> = ({
  uid,
  firms,
  existingLoans,
  prefillFromLoan,
  onLoanDisbursed,
  onOpenManageFirms,
  onCancel,
}) => {
  const uniqueCustomers = useMemo(() => getUniqueCustomers(existingLoans), [existingLoans]);

  const [customerMode, setCustomerMode] = useState<'new' | 'existing'>(
    prefillFromLoan ? 'existing' : 'new',
  );
  const [customerSearch, setCustomerSearch] = useState('');
  const [selectedCustomerKey, setSelectedCustomerKey] = useState<string>(
    prefillFromLoan ? getCustomerIdentityKey(prefillFromLoan.borrower) : '',
  );

  // Lending Firm Selection
  const [firmName, setFirmName] = useState(
    prefillFromLoan?.firmName ?? firms[0] ?? 'Rameshwari Financiers',
  );

  useEffect(() => {
    if (firms.length > 0 && !firms.includes(firmName)) {
      setFirmName(firms[0]);
    }
  }, [firms, firmName]);

  // Borrower KYC
  const [fullName, setFullName] = useState(prefillFromLoan?.borrower.fullName ?? '');
  const [mobile, setMobile] = useState(prefillFromLoan?.borrower.mobile ?? '');
  const [address, setAddress] = useState(prefillFromLoan?.borrower.address ?? '');
  const [city, setCity] = useState(prefillFromLoan?.borrower.city ?? '');
  const [area, setArea] = useState(prefillFromLoan?.borrower.area ?? '');
  const [pincode, setPincode] = useState(prefillFromLoan?.borrower.pincode ?? '');
  const [aadhaarLast4, setAadhaarLast4] = useState(
    prefillFromLoan?.borrower.aadhaarLast4 ?? '',
  );
  const [guarantorName, setGuarantorName] = useState(
    prefillFromLoan?.borrower.guarantorName ?? '',
  );
  const [guarantorMobile, setGuarantorMobile] = useState(
    prefillFromLoan?.borrower.guarantorMobile ?? '',
  );
  const [fieldAgent, setFieldAgent] = useState(
    prefillFromLoan?.fieldAgent || 'Srikanth Dhoot',
  );
  const [registerPageNo, setRegisterPageNo] = useState('');

  const applyExistingCustomer = (sourceLoan: ThreeWheelerLoan) => {
    setCustomerMode('existing');
    setSelectedCustomerKey(getCustomerIdentityKey(sourceLoan.borrower));
    if (firms.includes(sourceLoan.firmName)) {
      setFirmName(sourceLoan.firmName);
    }
    setFullName(sourceLoan.borrower.fullName);
    setMobile(sourceLoan.borrower.mobile);
    setAddress(sourceLoan.borrower.address ?? '');
    setCity(sourceLoan.borrower.city);
    setArea(sourceLoan.borrower.area);
    setPincode(sourceLoan.borrower.pincode ?? '');
    setAadhaarLast4(sourceLoan.borrower.aadhaarLast4);
    setGuarantorName(sourceLoan.borrower.guarantorName);
    setGuarantorMobile(sourceLoan.borrower.guarantorMobile);
    setFieldAgent(sourceLoan.fieldAgent || 'Srikanth Dhoot');
  };

  useEffect(() => {
    if (prefillFromLoan) {
      applyExistingCustomer(prefillFromLoan);
    }
  }, [prefillFromLoan?.id]);

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return uniqueCustomers;
    return uniqueCustomers.filter(
      (c) =>
        c.latestLoan.borrower.fullName.toLowerCase().includes(q) ||
        c.latestLoan.borrower.mobile.toLowerCase().includes(q) ||
        c.vehicles.some((v) => v.vehicle.rtoNumber.toLowerCase().includes(q)),
    );
  }, [uniqueCustomers, customerSearch]);

  const matchedCustomerProfile = useMemo(() => {
    if (customerMode === 'existing' && selectedCustomerKey) {
      return uniqueCustomers.find((c) => c.customerKey === selectedCustomerKey) ?? null;
    }
    const digits = mobile.replace(/\D/g, '');
    if (digits.length >= 10) {
      const key = `ph:${digits.slice(-10)}`;
      return uniqueCustomers.find((c) => c.customerKey === key) ?? null;
    }
    return null;
  }, [customerMode, selectedCustomerKey, uniqueCustomers, mobile]);

  // 3-Wheeler Vehicle Details
  const [category, setCategory] = useState<VehicleCategory>('Passenger Auto');
  const [make, setMake] = useState('Bajaj');
  const [model, setModel] = useState('RE Compact 4S CNG');
  const [fuelType, setFuelType] = useState<FuelType>('CNG');
  const [year, setYear] = useState('2026');
  const [rtoNumber, setRtoNumber] = useState('');

  const duplicateActiveRtoLoan = useMemo(() => {
    const key = normalizeRtoKey(rtoNumber);
    if (key.length < 6) return null;
    return (
      existingLoans.find(
        (l) => l.status !== 'Closed' && normalizeRtoKey(l.vehicle.rtoNumber) === key,
      ) ?? null
    );
  }, [existingLoans, rtoNumber]);

  // Simple Interest Loan Terms & Back-Dated Loan Support
  const todayIso = useMemo(() => getIndiaTodayIso(), []);
  const [disbursementDate, setDisbursementDate] = useState(todayIso);
  const [financeAmount, setFinanceAmount] = useState('');
  const [interestRatePa, setInterestRatePa] = useState('13.5');
  const [tenureMonths, setTenureMonths] = useState('');
  const [frequency, setFrequency] = useState<RepaymentFrequency>('Monthly');
  const [emisPaid, setEmisPaid] = useState('0');
  const [customNextDueDate, setCustomNextDueDate] = useState('');
  const [lateFeeDue, setLateFeeDue] = useState('0');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const parsedFinanceAmount = Math.max(0, Math.round(Number(financeAmount) || 0));
  const parsedTenureMonths = Math.floor(Number(tenureMonths) || 0);

  const quote = useMemo(
    () =>
      calculateLoanQuote(
        parsedFinanceAmount,
        0,
        Number(interestRatePa) || 0,
        parsedTenureMonths > 0 ? parsedTenureMonths : 1,
        frequency,
      ),
    [parsedFinanceAmount, interestRatePa, parsedTenureMonths, frequency],
  );

  const tenureYears = parsedTenureMonths > 0 ? parsedTenureMonths / 12 : 0;

  const safeEmisPaid = Math.max(0, Math.min(quote.totalEmis, Math.floor(Number(emisPaid) || 0)));
  const openingCollected = Math.min(quote.totalPayable, safeEmisPaid * quote.emiAmount);
  const openingRemainingBalance =
    safeEmisPaid >= quote.totalEmis ? 0 : Math.max(0, quote.totalPayable - openingCollected);

  const autoNextDueDate = useMemo(
    () => advanceDueDate(disbursementDate || todayIso, frequency, safeEmisPaid + 1),
    [disbursementDate, todayIso, frequency, safeEmisPaid],
  );

  const effectiveNextDueDate = customNextDueDate || autoNextDueDate;
  const isBackDated = Boolean(disbursementDate && disbursementDate < todayIso);

  const liveOpeningStatus = useMemo(() => {
    if (openingRemainingBalance <= 0) return 'Closed' as const;
    const daysLeft = getDaysDeltaFromToday(effectiveNextDueDate);
    if (daysLeft < 0) return 'Overdue' as const;
    if (daysLeft <= 7) return 'Due Soon' as const;
    return 'Active' as const;
  }, [openingRemainingBalance, effectiveNextDueDate]);

  const [lastAppliedPreset, setLastAppliedPreset] = useState<string | null>(null);
  const vehicleSectionRef = useRef<HTMLDivElement | null>(null);

  const matchedPresetLabel = useMemo(() => {
    const match = VEHICLE_PRESETS.find(
      (p) =>
        p.category === category &&
        p.make === make &&
        p.model === model &&
        p.fuelType === fuelType,
    );
    return match?.label ?? null;
  }, [category, make, model, fuelType]);

  const applyPreset = (preset: (typeof VEHICLE_PRESETS)[number]) => {
    setCategory(preset.category);
    setMake(preset.make);
    setModel(preset.model);
    setFuelType(preset.fuelType);
    setFinanceAmount(String(preset.financeAmount));
    setLastAppliedPreset(preset.label);
  };

  const scrollToVehicleSection = () => {
    vehicleSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);

    try {
      const created = await cloudCreateLoan(uid, existingLoans, {
        firmName,
        fullName,
        mobile,
        address,
        city,
        area,
        pincode,
        aadhaarLast4,
        guarantorName,
        guarantorMobile,
        category,
        make,
        model,
        fuelType,
        year: Number(year),
        rtoNumber,
        financeAmount: parsedFinanceAmount,
        interestRatePa: Number(interestRatePa),
        tenureMonths: Number(tenureMonths),
        frequency,
        disbursementDate: disbursementDate || todayIso,
        emisPaid: safeEmisPaid,
        nextDueDate: customNextDueDate || undefined,
        lateFeeDue: Math.max(0, Number(lateFeeDue) || 0),
        fieldAgent,
        registerPageNo: registerPageNo.trim() || undefined,
      });
      onLoanDisbursed(created.id);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Could not sanction loan. Check all required fields.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <form
        onSubmit={handleSubmit}
        className="lg:col-span-8 rounded-xl border border-slate-200 bg-white p-6 sm:p-7 space-y-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <p className="text-xs text-slate-500">
              RAMESHWARI FINANCIERS · Simple Interest 3-Wheeler Loan Origination
            </p>
            <h1 className="mt-1 text-xl font-bold text-slate-900">
              {customerMode === 'existing'
                ? 'Add 2nd / Additional 3-Wheeler Loan'
                : 'Disburse New 3-Wheeler Vehicle Loan'}
            </h1>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="text-xs font-medium text-slate-500 hover:text-slate-900"
          >
            Back to Portfolio
          </button>
        </div>

        {/* New Customer vs Existing Customer (Add 2nd Vehicle) Toggle */}
        {uniqueCustomers.length > 0 && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => {
                  setCustomerMode('new');
                  setSelectedCustomerKey('');
                }}
                className={`inline-flex items-center justify-center gap-2 rounded-md px-3 py-2 text-xs font-semibold transition-colors ${
                  customerMode === 'new'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <UserPlus className="h-3.5 w-3.5 text-[#0d6e5d]" />
                New Customer
              </button>
              <button
                type="button"
                onClick={() => {
                  setCustomerMode('existing');
                  if (!selectedCustomerKey && uniqueCustomers[0]) {
                    applyExistingCustomer(uniqueCustomers[0].latestLoan);
                  }
                }}
                className={`inline-flex items-center justify-center gap-2 rounded-md px-3 py-2 text-xs font-semibold transition-colors ${
                  customerMode === 'existing'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <UserCheck className="h-3.5 w-3.5 text-[#0d6e5d]" />
                Existing Customer (Add 2nd / Extra Vehicle)
              </button>
            </div>

            {customerMode === 'existing' && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                  <div className="relative sm:w-56">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="search"
                      value={customerSearch}
                      onChange={(e) => setCustomerSearch(e.target.value)}
                      placeholder="Filter customer / mobile..."
                      className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                    />
                  </div>
                  <select
                    aria-label="Select existing customer"
                    value={selectedCustomerKey}
                    onChange={(e) => {
                      const picked = uniqueCustomers.find((c) => c.customerKey === e.target.value);
                      if (picked) applyExistingCustomer(picked.latestLoan);
                    }}
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                  >
                    {filteredCustomers.map((c) => (
                      <option key={c.customerKey} value={c.customerKey}>
                        {c.latestLoan.borrower.fullName} ({c.latestLoan.borrower.mobile}) —{' '}
                        {c.vehicles.length} {c.vehicles.length === 1 ? 'vehicle' : 'vehicles'} · Bal{' '}
                        {formatINR(c.combinedBalance)}
                      </option>
                    ))}
                  </select>
                </div>

                {matchedCustomerProfile && (
                  <div className="text-xs text-emerald-950 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">
                        KYC auto-filled for{' '}
                        <strong>{matchedCustomerProfile.latestLoan.borrower.fullName}</strong> ·{' '}
                        <strong className="font-mono">
                          {matchedCustomerProfile.vehicles.length}{' '}
                          {matchedCustomerProfile.vehicles.length === 1 ? 'vehicle' : 'vehicles'}
                        </strong>{' '}
                        (Active balance{' '}
                        <strong className="font-mono tabular-nums">
                          {formatINR(matchedCustomerProfile.combinedBalance)}
                        </strong>
                        )
                      </span>
                      <BorrowerHistoryBadge
                        history={getBorrowerRepeatHistory(matchedCustomerProfile.vehicles)}
                      />
                    </div>
                    <div className="text-[11px] text-emerald-900/80">
                      Existing RTOs:{' '}
                      {matchedCustomerProfile.vehicles
                        .map((v) => `${v.vehicle.rtoNumber} (${v.status})`)
                        .join(' · ')}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Lending Firm Selector (3 Firms) */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <label htmlFor="firm-name-select" className="text-xs font-semibold text-slate-800">
              Lending Firm Name *
            </label>
            <button
              type="button"
              onClick={onOpenManageFirms}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#0d6e5d] hover:underline"
            >
              <Building2 className="h-3.5 w-3.5" />
              Rename My 3 Firms
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {firms.map((firm) => (
              <button
                key={firm}
                type="button"
                onClick={() => setFirmName(firm)}
                className={`rounded-lg border px-3.5 py-2.5 text-left text-xs font-medium transition-colors ${
                  firmName === firm
                    ? 'border-[#0d6e5d] bg-emerald-50/70 text-emerald-950'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <div className="truncate font-semibold">{firm}</div>
              </button>
            ))}
          </div>
        </div>

        {/* Quick 3-Wheeler Model Presets */}
        <div className="border-t border-slate-100 pt-5 space-y-2.5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-xs font-semibold text-slate-700">
              Quick-Fill Popular Indian 3-Wheeler Models
            </span>
            <span className="text-[11px] text-slate-500">
              Auto-fills Vehicle &amp; Finance Amount below
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {VEHICLE_PRESETS.map((preset) => {
              const isSelected = matchedPresetLabel === preset.label;
              return (
                <button
                  key={preset.label}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => applyPreset(preset)}
                  className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 active:scale-[0.98] ${
                    isSelected
                      ? 'border-[#0d6e5d] bg-emerald-50 text-emerald-950 font-semibold'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  {isSelected && <Check className="h-3.5 w-3.5 text-[#0d6e5d] shrink-0" />}
                  <span>{preset.label}</span>
                </button>
              );
            })}
          </div>
          {(lastAppliedPreset || matchedPresetLabel) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200/80 bg-emerald-50/60 px-3 py-2 text-xs text-emerald-950">
              <span>
                <strong>
                  {make} {model}
                </strong>{' '}
                ({category} · {fuelType})
                {parsedFinanceAmount > 0 && (
                  <>
                    {' '}
                    · Finance{' '}
                    <span className="font-mono font-semibold tabular-nums text-[#0d6e5d]">
                      {formatINR(parsedFinanceAmount)}
                    </span>
                  </>
                )}
              </span>
              <button
                type="button"
                onClick={scrollToVehicleSection}
                className="font-semibold text-[#0d6e5d] hover:underline whitespace-nowrap shrink-0"
              >
                View Vehicle &amp; Terms ↓
              </button>
            </div>
          )}
        </div>

        {/* Section 1: Borrower & Guarantor KYC */}
        <div className="space-y-4 border-t border-slate-100 pt-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">01. Borrower & Guarantor KYC</h2>
            {customerMode === 'new' && matchedCustomerProfile && (
              <button
                type="button"
                onClick={() => applyExistingCustomer(matchedCustomerProfile.latestLoan)}
                className="text-xs font-semibold text-[#0d6e5d] hover:underline"
              >
                Existing customer ({matchedCustomerProfile.latestLoan.borrower.fullName},{' '}
                {matchedCustomerProfile.vehicles.length} vehicle
                {matchedCustomerProfile.vehicles.length === 1 ? '' : 's'}) — Auto-fill KYC
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600">
                Borrower Full Name *
              </label>
              <input
                type="text"
                required
                placeholder="e.g. Rameshwar Pawar"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">
                Mobile Number (+91) *
              </label>
              <input
                type="tel"
                required
                placeholder="98230 44120"
                value={mobile}
                onChange={(e) => setMobile(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600">
                Customer Residential Address
              </label>
              <textarea
                rows={2}
                placeholder="House / Flat No., Street, Colony, Landmark..."
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">
                Auto Stand / Locality
              </label>
              <input
                type="text"
                placeholder="e.g. Main Stand / Market Yard"
                value={area}
                onChange={(e) => setArea(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600">City</label>
                <input
                  type="text"
                  placeholder="City / Town"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600">PIN Code</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="6 digits"
                  value={pincode}
                  onChange={(e) => setPincode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">
                Aadhaar Last 4 Digits
              </label>
              <input
                type="text"
                maxLength={4}
                placeholder="4812"
                value={aadhaarLast4}
                onChange={(e) => setAadhaarLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">
                Register Page No. / Reference
              </label>
              <input
                type="text"
                maxLength={40}
                placeholder="e.g. Book 1 / Pg 42"
                value={registerPageNo}
                onChange={(e) => setRegisterPageNo(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">
                Assigned Collection Agent
              </label>
              <input
                type="text"
                value={fieldAgent}
                onChange={(e) => setFieldAgent(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">Guarantor Name</label>
              <input
                type="text"
                placeholder="e.g. Prakash Kulkarni"
                value={guarantorName}
                onChange={(e) => setGuarantorName(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">Guarantor Mobile</label>
              <input
                type="tel"
                placeholder="+91 98221 00912"
                value={guarantorMobile}
                onChange={(e) => setGuarantorMobile(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* Section 2: 3-Wheeler Vehicle & RTO Details */}
        <div
          ref={vehicleSectionRef}
          className="space-y-4 border-t border-slate-100 pt-5 scroll-mt-20"
        >
          <h2 className="text-sm font-semibold text-slate-900">
            02. 3-Wheeler Vehicle & RTO Registration
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600">Vehicle Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as VehicleCategory)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                <option value="Passenger Auto">Passenger Auto</option>
                <option value="E-Rickshaw">E-Rickshaw / E-Auto</option>
                <option value="Cargo 3-Wheeler">Cargo 3-Wheeler</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">Fuel Type</label>
              <select
                value={fuelType}
                onChange={(e) => setFuelType(e.target.value as FuelType)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                <option value="CNG">CNG</option>
                <option value="Electric">Electric</option>
                <option value="Diesel">Diesel</option>
                <option value="LPG">LPG</option>
                <option value="Petrol">Petrol</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">Model Year</label>
              <input
                type="number"
                min={2010}
                max={2027}
                value={year}
                onChange={(e) => setYear(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">Make *</label>
              <input
                type="text"
                required
                value={make}
                onChange={(e) => setMake(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">Model *</label>
              <input
                type="text"
                required
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">
                RTO Registration No. *
              </label>
              <input
                type="text"
                required
                placeholder="MH12RT5521"
                value={rtoNumber}
                onChange={(e) => setRtoNumber(normalizeRtoKey(e.target.value))}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm uppercase"
              />
              {duplicateActiveRtoLoan && (
                <p className="mt-1 text-[11px] font-medium text-red-700">
                  Active loan ({duplicateActiveRtoLoan.loanNumber}) already exists for this RTO.
                  Enter the 2nd vehicle&apos;s RTO number.
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Section 3: Simple Interest Terms & EMI Structure */}
        <div className="space-y-4 border-t border-slate-100 pt-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">
              03. Simple Interest Loan Terms
            </h2>
            <span className="font-mono text-xs text-slate-500">
              SI = (P × R × T) ÷ 100
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600">
                Loan Disbursement Date *
              </label>
              <input
                type="date"
                required
                min="2015-01-01"
                max={todayIso}
                value={disbursementDate}
                onChange={(e) => {
                  setDisbursementDate(e.target.value);
                  setCustomNextDueDate('');
                }}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                {isBackDated
                  ? 'Back-dated loan — enter EMIs already paid below'
                  : 'Pick any past date for an existing/old loan'}
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">
                Finance Amount (₹) *
              </label>
              <input
                type="number"
                inputMode="numeric"
                min={10000}
                max={1200000}
                step={1000}
                required
                placeholder="e.g. 200000"
                value={financeAmount}
                onChange={(e) => setFinanceAmount(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums focus:border-[#0d6e5d] focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Loan principal financed (₹10,000 – ₹12,00,000)
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">
                Simple Interest Rate (% p.a.) *
              </label>
              <input
                type="number"
                step="0.1"
                min={0}
                max={48}
                required
                value={interestRatePa}
                onChange={(e) => setInterestRatePa(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">Tenure (Months) *</label>
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={120}
                step={1}
                required
                placeholder="e.g. 24, 29, 36"
                value={tenureMonths}
                onChange={(e) => {
                  const cleaned = e.target.value.replace(/\D/g, '').slice(0, 3);
                  setTenureMonths(cleaned);
                }}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                {parsedTenureMonths > 0
                  ? `${parsedTenureMonths} months (${tenureYears.toFixed(parsedTenureMonths % 12 === 0 ? 0 : 2)} yrs)`
                  : 'Enter exact number of months'}
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">
                Collection Frequency
              </label>
              <select
                value={frequency}
                onChange={(e) => {
                  setFrequency(e.target.value as RepaymentFrequency);
                  setCustomNextDueDate('');
                }}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="Monthly">Monthly EMI</option>
                <option value="Weekly">Weekly EMI</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">
                EMIs Already Paid (0–{quote.totalEmis})
              </label>
              <input
                type="number"
                min={0}
                max={quote.totalEmis}
                value={emisPaid}
                onChange={(e) => {
                  setEmisPaid(e.target.value);
                  setCustomNextDueDate('');
                }}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums focus:border-[#0d6e5d] focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Keep 0 for a fresh loan today
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">
                Next EMI Due Date
              </label>
              <input
                type="date"
                value={effectiveNextDueDate}
                onChange={(e) => setCustomNextDueDate(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                {customNextDueDate ? 'Custom due date set' : 'Auto-calculated from start date'}
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">
                Pending Late Fee (₹)
              </label>
              <input
                type="number"
                min={0}
                step={50}
                value={lateFeeDue}
                onChange={(e) => setLateFeeDue(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums focus:border-[#0d6e5d] focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">Optional opening penalty due</p>
            </div>
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
            {errorMsg}
          </div>
        )}

        <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-5">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-100 whitespace-nowrap shrink-0"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={
              submitting ||
              parsedTenureMonths < 1 ||
              quote.sanctionedPrincipal < 10000 ||
              Boolean(duplicateActiveRtoLoan)
            }
            className="inline-flex items-center gap-2 rounded-lg bg-[#0d6e5d] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#0a574a] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {submitting
              ? 'Saving Loan...'
              : matchedCustomerProfile
                ? `Add Vehicle #${matchedCustomerProfile.vehicles.length + 1} (${formatINR(quote.sanctionedPrincipal)})`
                : isBackDated
                  ? `Save Back-Dated Loan (${formatINR(quote.sanctionedPrincipal)})`
                  : `Disburse ${formatINR(quote.sanctionedPrincipal)} Loan`}
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </form>

      {/* Right: Live Instant Simple Interest & Sanction Preview */}
      <aside className="lg:col-span-4 rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="relative h-44 bg-slate-100">
          <img
            src={CATEGORY_IMG[category]}
            alt={category}
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover"
          />
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/85 via-slate-950/40 to-transparent px-5 pb-3.5 pt-10 text-white">
            <div className="text-xs text-emerald-300 font-medium">{firmName}</div>
            <div className="mt-0.5 text-sm font-semibold">
              {make || '3-Wheeler'} {model}
            </div>
            <div className="mt-0.5 font-mono text-xs text-slate-200">
              {category} · {fuelType} · {rtoNumber || 'RTO Pending'}
            </div>
          </div>
        </div>

        <div className="p-6 space-y-5">
          <div>
            <div className="text-xs text-slate-500">
              {parsedFinanceAmount >= 10000 && parsedTenureMonths > 0
                ? `Calculated ${frequency} EMI (${quote.totalEmis} installments)`
                : `Enter Finance Amount & Tenure to calculate ${frequency} EMI`}
            </div>
            <div className="mt-1 font-mono text-3xl font-semibold tabular-nums text-emerald-800">
              {parsedFinanceAmount >= 10000 && parsedTenureMonths > 0
                ? formatINR(quote.emiAmount)
                : '—'}
              {parsedFinanceAmount >= 10000 && parsedTenureMonths > 0 && (
                <span className="ml-1 font-sans text-xs font-normal text-slate-500">
                  / {frequency === 'Weekly' ? 'week' : 'month'}
                </span>
              )}
            </div>
          </div>

          <dl className="divide-y divide-slate-100 border-t border-slate-100 text-sm">
            <div className="flex items-center justify-between py-2.5">
              <dt className="text-slate-500">Lending Firm</dt>
              <dd className="font-medium text-slate-900 text-right">{firmName}</dd>
            </div>
            {registerPageNo.trim() && (
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-slate-500">Register Page Ref</dt>
                <dd className="font-mono text-xs font-semibold text-slate-900 text-right">
                  {registerPageNo.trim()}
                </dd>
              </div>
            )}
            <div className="flex items-center justify-between py-2.5">
              <dt className="text-slate-500">Finance Amount</dt>
              <dd className="font-mono tabular-nums font-medium text-slate-900">
                {formatINR(quote.sanctionedPrincipal)}
              </dd>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <dt className="text-slate-500">
                Simple Interest ({interestRatePa}% × {tenureYears.toFixed(tenureYears % 1 === 0 ? 0 : 1)}y)
              </dt>
              <dd className="font-mono tabular-nums text-slate-700">
                {formatINR(quote.totalInterest)}
              </dd>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <dt className="font-semibold text-slate-900">Total Payable</dt>
              <dd className="font-mono tabular-nums font-semibold text-slate-900">
                {formatINR(quote.totalPayable)}
              </dd>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <dt className="text-slate-500">Disbursement Date</dt>
              <dd className="font-mono text-xs text-slate-800">
                {formatIndianDate(disbursementDate || todayIso)}
              </dd>
            </div>
            {safeEmisPaid > 0 && (
              <>
                <div className="flex items-center justify-between py-2.5">
                  <dt className="text-slate-500">
                    Already Paid ({safeEmisPaid}/{quote.totalEmis} EMIs)
                  </dt>
                  <dd className="font-mono tabular-nums text-emerald-700 font-medium">
                    {formatINR(openingCollected)}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <dt className="font-semibold text-slate-900">Opening Remaining Balance</dt>
                  <dd className="font-mono tabular-nums font-semibold text-[#0d6e5d]">
                    {formatINR(openingRemainingBalance)}
                  </dd>
                </div>
              </>
            )}
            <div className="flex items-center justify-between py-2.5">
              <dt className="text-slate-500">
                {safeEmisPaid > 0 ? 'Next EMI Due Date' : 'First EMI Due Date'}
              </dt>
              <dd className="text-right">
                <span className="font-mono text-xs text-slate-800">
                  {liveOpeningStatus === 'Closed'
                    ? 'Fully Paid (Closed)'
                    : formatIndianDate(effectiveNextDueDate)}
                </span>
                {(isBackDated || safeEmisPaid > 0) && (
                  <span
                    className={`ml-2 text-[11px] font-semibold ${
                      liveOpeningStatus === 'Overdue'
                        ? 'text-red-700'
                        : liveOpeningStatus === 'Due Soon'
                          ? 'text-amber-700'
                          : liveOpeningStatus === 'Closed'
                            ? 'text-slate-500'
                            : 'text-emerald-700'
                    }`}
                  >
                    · {liveOpeningStatus}
                  </span>
                )}
              </dd>
            </div>
            {matchedCustomerProfile && (
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-slate-600 font-medium">
                  Combined Balance ({matchedCustomerProfile.activeVehicles + 1} Vehicles)
                </dt>
                <dd className="font-mono tabular-nums font-semibold text-[#0d6e5d]">
                  {formatINR(matchedCustomerProfile.combinedBalance + quote.totalPayable)}
                </dd>
              </div>
            )}
          </dl>
        </div>
      </aside>
    </div>
  );
};
