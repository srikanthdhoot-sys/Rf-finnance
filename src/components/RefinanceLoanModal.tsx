import React, { useMemo, useState } from 'react';
import { ArrowRight, RefreshCw, Truck, Wallet, X } from 'lucide-react';
import type {
  FuelType,
  RepaymentFrequency,
  ThreeWheelerLoan,
  VehicleCategory,
} from '../types/finance.ts';
import {
  calculateLoanQuote,
  computeForeclosureAmount,
  formatINR,
} from '../lib/financeMath.ts';
import { cloudRefinanceLoan } from '../lib/cloudStore.ts';

interface RefinanceLoanModalProps {
  uid: string;
  loan: ThreeWheelerLoan;
  existingLoans: ThreeWheelerLoan[];
  firms: string[];
  onRefinanced: (newLoanId: string) => void;
  onClose: () => void;
}

function getTodayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const RefinanceLoanModal: React.FC<RefinanceLoanModalProps> = ({
  uid,
  loan,
  existingLoans,
  firms,
  onRefinanced,
  onClose,
}) => {
  const todayIso = useMemo(() => getTodayIso(), []);
  const foreclosure = useMemo(() => computeForeclosureAmount(loan), [loan]);

  const [isVehicleUpgrade, setIsVehicleUpgrade] = useState(false);
  const [firmName, setFirmName] = useState(loan.firmName);
  const [settlementAmount, setSettlementAmount] = useState(
    String(foreclosure.netForeclosurePayable),
  );
  const [freshTopUpCash, setFreshTopUpCash] = useState('50000');

  // Upgraded vehicle fields (used when isVehicleUpgrade === true)
  const [category, setCategory] = useState<VehicleCategory>(loan.vehicle.category);
  const [fuelType, setFuelType] = useState<FuelType>(loan.vehicle.fuelType);
  const [make, setMake] = useState(loan.vehicle.make);
  const [model, setModel] = useState('');
  const [rtoNumber, setRtoNumber] = useState('');
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [onRoadPrice, setOnRoadPrice] = useState('320000');
  const [downPayment, setDownPayment] = useState('60000');

  // New simple interest terms
  const [interestRatePa, setInterestRatePa] = useState(String(loan.interestRatePa));
  const [tenureMonths, setTenureMonths] = useState('24');
  const [frequency, setFrequency] = useState<RepaymentFrequency>(loan.frequency);
  const [fieldAgent, setFieldAgent] = useState(loan.fieldAgent || 'Branch Desk');
  const [refinanceDate, setRefinanceDate] = useState(todayIso);
  const [note, setNote] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const liveQuote = useMemo(() => {
    const rate = Number(interestRatePa) || 0;
    const months = Math.max(6, Math.floor(Number(tenureMonths) || 24));
    if (isVehicleUpgrade) {
      const price = Math.max(0, Number(onRoadPrice) || 0);
      const dp = Math.max(0, Number(downPayment) || 0);
      return calculateLoanQuote(price, dp, rate, months, frequency);
    }
    const settle = Math.max(0, Number(settlementAmount) || 0);
    const cash = Math.max(0, Number(freshTopUpCash) || 0);
    return calculateLoanQuote(settle + cash, 0, rate, months, frequency);
  }, [
    isVehicleUpgrade,
    settlementAmount,
    freshTopUpCash,
    onRoadPrice,
    downPayment,
    interestRatePa,
    tenureMonths,
    frequency,
  ]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const newLoan = await cloudRefinanceLoan(uid, loan, existingLoans, {
        isVehicleUpgrade,
        firmName,
        settlementAmount: Number(settlementAmount),
        freshTopUpCash: isVehicleUpgrade ? 0 : Number(freshTopUpCash || 0),
        category,
        fuelType,
        make: make.trim(),
        model: model.trim(),
        rtoNumber: rtoNumber.trim().toUpperCase(),
        year: Number(year),
        onRoadPrice: Number(onRoadPrice),
        downPayment: Number(downPayment),
        interestRatePa: Number(interestRatePa),
        tenureMonths: Number(tenureMonths),
        frequency,
        fieldAgent: fieldAgent.trim(),
        refinanceDate,
        note: note.trim(),
      });
      onRefinanced(newLoan.id);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Refinance failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="my-auto w-full max-w-2xl rounded-2xl bg-white shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <RefreshCw className="h-5 w-5 text-[#0d6e5d]" />
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Top-Up / Refinance Loan ({loan.loanNumber})
              </h2>
              <p className="text-xs text-slate-500">
                Closes old balance for <strong>{loan.borrower.fullName}</strong> (
                {loan.vehicle.rtoNumber}) and issues a linked fresh loan in 1 step.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
            aria-label="Close refinance modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto p-6 space-y-5">
          {errorMsg && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
              {errorMsg}
            </div>
          )}

          {/* Mode Toggle: Same Auto Top-Up vs. Upgrade Auto */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setIsVehicleUpgrade(false)}
              className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition-colors ${
                !isVehicleUpgrade
                  ? 'border-[#0d6e5d] bg-emerald-50/70'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <Wallet className="h-5 w-5 shrink-0 text-[#0d6e5d] mt-0.5" />
              <div>
                <div className="text-xs font-bold text-slate-900">
                  Cash Top-Up (Same 3-Wheeler)
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  Keep {loan.vehicle.rtoNumber}, adjust old balance &amp; hand over extra cash.
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => setIsVehicleUpgrade(true)}
              className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition-colors ${
                isVehicleUpgrade
                  ? 'border-[#0d6e5d] bg-emerald-50/70'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <Truck className="h-5 w-5 shrink-0 text-[#0d6e5d] mt-0.5" />
              <div>
                <div className="text-xs font-bold text-slate-900">
                  Upgrade / Exchange 3-Wheeler
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  Close old loan (NOC) and finance a new/upgraded 3-wheeler for this driver.
                </div>
              </div>
            </button>
          </div>

          {/* Step 1: Old Loan Settlement */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900">
                1. Old Loan Settlement ({loan.loanNumber})
              </span>
              <span className="font-mono text-[11px] text-slate-500">
                Remaining Balance: {formatINR(loan.remainingBalance)} · Foreclosure Quote:{' '}
                {formatINR(foreclosure.netForeclosurePayable)}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Old Loan Closure Amount (INR, Editable) *
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  step="1"
                  value={settlementAmount}
                  onChange={(e) => setSettlementAmount(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs font-semibold text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
              {!isVehicleUpgrade ? (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Fresh Top-Up Cash Given in Hand (INR)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="500"
                    value={freshTopUpCash}
                    onChange={(e) => setFreshTopUpCash(e.target.value)}
                    placeholder="e.g. 50000"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs font-semibold text-emerald-800 focus:border-[#0d6e5d] focus:outline-none"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Refinance / Disbursement Date
                  </label>
                  <input
                    type="date"
                    max={todayIso}
                    value={refinanceDate}
                    onChange={(e) => setRefinanceDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                  />
                </div>
              )}
            </div>
          </div>

          {/* Upgraded Vehicle Fields (if upgrading auto) */}
          {isVehicleUpgrade && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="text-xs font-bold text-slate-900">
                2. Upgraded 3-Wheeler Details
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as VehicleCategory)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                  >
                    <option value="Passenger Auto">Passenger Auto</option>
                    <option value="E-Rickshaw">E-Rickshaw</option>
                    <option value="Cargo 3-Wheeler">Cargo 3-Wheeler</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Fuel</label>
                  <select
                    value={fuelType}
                    onChange={(e) => setFuelType(e.target.value as FuelType)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                  >
                    <option value="CNG">CNG</option>
                    <option value="Electric">Electric</option>
                    <option value="Diesel">Diesel</option>
                    <option value="LPG">LPG</option>
                    <option value="Petrol">Petrol</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Year</label>
                  <input
                    type="number"
                    min={2015}
                    max={2030}
                    value={year}
                    onChange={(e) => setYear(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Make *</label>
                  <input
                    type="text"
                    required
                    value={make}
                    onChange={(e) => setMake(e.target.value)}
                    placeholder="Bajaj / Mahindra / TVS"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Model *</label>
                  <input
                    type="text"
                    required
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder="e.g. Maxima Z CNG"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    New RTO Number *
                  </label>
                  <input
                    type="text"
                    required
                    value={rtoNumber}
                    onChange={(e) => setRtoNumber(e.target.value.toUpperCase())}
                    placeholder="MH 12 XX 9999"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs uppercase text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    On-Road Price (INR) *
                  </label>
                  <input
                    type="number"
                    required
                    min={60000}
                    value={onRoadPrice}
                    onChange={(e) => setOnRoadPrice(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs font-semibold text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Down Payment / Exchange Credit (INR)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={downPayment}
                    onChange={(e) => setDownPayment(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs font-semibold text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                  />
                </div>
              </div>
            </div>
          )}

          {/* New Simple Interest Loan Terms */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Lending Firm</label>
              <select
                value={firmName}
                onChange={(e) => setFirmName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              >
                {firms.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Simple Interest (% p.a.) *
              </label>
              <input
                type="number"
                required
                min={0}
                max={36}
                step="0.1"
                value={interestRatePa}
                onChange={(e) => setInterestRatePa(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs font-semibold text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                New Tenure (Months) *
              </label>
              <input
                type="number"
                required
                min={6}
                max={60}
                value={tenureMonths}
                onChange={(e) => setTenureMonths(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs font-semibold text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Frequency</label>
              <select
                value={frequency}
                onChange={(e) => setFrequency(e.target.value as RepaymentFrequency)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              >
                <option value="Monthly">Monthly EMI</option>
                <option value="Weekly">Weekly EMI</option>
              </select>
            </div>
            {!isVehicleUpgrade && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Refinance Date
                </label>
                <input
                  type="date"
                  max={todayIso}
                  value={refinanceDate}
                  onChange={(e) => setRefinanceDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Field Agent</label>
              <input
                type="text"
                maxLength={50}
                value={fieldAgent}
                onChange={(e) => setFieldAgent(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Notes / Remarks (Optional)
              </label>
              <input
                type="text"
                maxLength={160}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. Loyal customer top-up for engine/body work"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
            </div>
          </div>

          {/* Live Before -> After Refinance Quote Summary */}
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-emerald-900">Live Refinance Summary</span>
              <span className="font-mono text-emerald-800">
                Old {loan.loanNumber} Closed → Fresh Simple Interest Loan
              </span>
            </div>
            <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono text-xs tabular-nums">
              <div>
                <div className="font-sans text-[11px] text-slate-500">New Principal</div>
                <div className="mt-0.5 text-sm font-bold text-slate-900">
                  {formatINR(liveQuote.sanctionedPrincipal)}
                </div>
              </div>
              <div>
                <div className="font-sans text-[11px] text-slate-500">New {frequency} EMI</div>
                <div className="mt-0.5 text-sm font-bold text-emerald-800">
                  {formatINR(liveQuote.emiAmount)}
                </div>
              </div>
              <div>
                <div className="font-sans text-[11px] text-slate-500">Total Interest</div>
                <div className="mt-0.5 text-sm font-semibold text-slate-800">
                  {formatINR(liveQuote.totalInterest)}
                </div>
              </div>
              <div>
                <div className="font-sans text-[11px] text-slate-500">New Agreement Total</div>
                <div className="mt-0.5 text-sm font-semibold text-slate-900">
                  {formatINR(liveQuote.totalPayable)}
                </div>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#0d6e5d] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0a574a] disabled:opacity-60"
            >
              {submitting ? 'Processing Refinance...' : 'Close Old & Issue Fresh Loan'}
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
