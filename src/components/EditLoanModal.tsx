import React, { useState } from 'react';
import { ArrowLeft, X, Save } from 'lucide-react';
import type {
  CollectionRecord,
  FuelType,
  ThreeWheelerLoan,
} from '../types/finance.ts';
import { cloudUpdateLoan } from '../lib/cloudStore.ts';
import { normalizeRtoKey } from '../lib/financeMath.ts';

interface EditLoanModalProps {
  uid: string;
  loan: ThreeWheelerLoan;
  existingLoans: ThreeWheelerLoan[];
  loanCollections: CollectionRecord[];
  firms: string[];
  onSaved: () => void;
  onClose: () => void;
}

const FUEL_TYPES: FuelType[] = ['CNG', 'Electric', 'Diesel', 'LPG', 'Petrol'];

export const EditLoanModal: React.FC<EditLoanModalProps> = ({
  uid,
  loan,
  existingLoans,
  loanCollections,
  firms,
  onSaved,
  onClose,
}) => {
  const firmOptions = firms.includes(loan.firmName) ? firms : [...firms, loan.firmName];

  const [fullName, setFullName] = useState(loan.borrower.fullName);
  const [mobile, setMobile] = useState(loan.borrower.mobile);
  const [address, setAddress] = useState(loan.borrower.address ?? '');
  const [city, setCity] = useState(loan.borrower.city);
  const [area, setArea] = useState(loan.borrower.area);
  const [pincode, setPincode] = useState(loan.borrower.pincode ?? '');
  const [aadhaarLast4, setAadhaarLast4] = useState(loan.borrower.aadhaarLast4);
  const [guarantorName, setGuarantorName] = useState(loan.borrower.guarantorName);
  const [guarantorMobile, setGuarantorMobile] = useState(loan.borrower.guarantorMobile);

  const [rtoNumber, setRtoNumber] = useState(loan.vehicle.rtoNumber);
  const [make, setMake] = useState(loan.vehicle.make);
  const [model, setModel] = useState(loan.vehicle.model);
  const [fuelType, setFuelType] = useState<FuelType>(loan.vehicle.fuelType);
  const [chassisLast6, setChassisLast6] = useState(loan.vehicle.chassisLast6);
  const [insuranceValidTill, setInsuranceValidTill] = useState(loan.vehicle.insuranceValidTill);
  const [hypothecationStatus, setHypothecationStatus] = useState<'HP Active' | 'NOC Issued'>(
    loan.vehicle.hypothecationStatus,
  );

  const [firmName, setFirmName] = useState(loan.firmName);
  const [fieldAgent, setFieldAgent] = useState(loan.fieldAgent);
  const [registerPageNo, setRegisterPageNo] = useState(loan.registerPageNo ?? '');
  const [nextDueDate, setNextDueDate] = useState(loan.nextDueDate);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setError(null);
    setSaving(true);
    try {
      await cloudUpdateLoan(uid, loan, existingLoans, loanCollections, {
        fullName: fullName.trim(),
        mobile: mobile.trim(),
        address: address.trim(),
        city: city.trim(),
        area: area.trim(),
        pincode: pincode.trim(),
        aadhaarLast4: aadhaarLast4.trim(),
        guarantorName: guarantorName.trim(),
        guarantorMobile: guarantorMobile.trim(),
        rtoNumber: normalizeRtoKey(rtoNumber),
        make: make.trim(),
        model: model.trim(),
        fuelType,
        chassisLast6: chassisLast6.trim().toUpperCase(),
        insuranceValidTill,
        hypothecationStatus,
        firmName,
        fieldAgent: fieldAgent.trim(),
        registerPageNo: registerPageNo.trim(),
        nextDueDate: loan.status !== 'Closed' ? nextDueDate : undefined,
      });
      onSaved();
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not save customer changes.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-3 sm:p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-loan-title"
    >
      <form
        onSubmit={handleSubmit}
        className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 px-4 sm:px-6 py-3.5 sm:py-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Back"
              className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back
            </button>
            <div className="min-w-0">
              <p className="truncate font-mono text-[11px] text-slate-500">
                {loan.loanNumber} · {loan.vehicle.rtoNumber}
              </p>
              <h2 id="edit-loan-title" className="truncate text-sm sm:text-base font-bold text-slate-900">
                Edit Customer & Vehicle Details
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close edit dialog"
            className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 sm:px-6 py-4 sm:py-5 space-y-6">
          {/* Customer & Guarantor */}
          <div className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Customer & Guarantor Information
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700">Customer Full Name</label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Mobile Number</label>
                <input
                  type="tel"
                  required
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700">
                  Customer Residential Address
                </label>
                <textarea
                  rows={2}
                  placeholder="House / Flat No., Street, Colony, Landmark..."
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Area / Auto Stand</label>
                <input
                  type="text"
                  value={area}
                  onChange={(e) => setArea(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700">City</label>
                  <input
                    type="text"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">PIN Code</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={pincode}
                    onChange={(e) => setPincode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Guarantor Name</label>
                <input
                  type="text"
                  value={guarantorName}
                  onChange={(e) => setGuarantorName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Guarantor Mobile</label>
                <input
                  type="tel"
                  value={guarantorMobile}
                  onChange={(e) => setGuarantorMobile(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Aadhaar Last 4 Digits</label>
                <input
                  type="text"
                  maxLength={4}
                  value={aadhaarLast4}
                  onChange={(e) => setAadhaarLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Field Agent</label>
                <input
                  type="text"
                  value={fieldAgent}
                  onChange={(e) => setFieldAgent(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* 3-Wheeler Vehicle & Account */}
          <div className="space-y-3 border-t border-slate-100 pt-5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              3-Wheeler Vehicle & Account Details
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700">RTO Vehicle Number</label>
                <input
                  type="text"
                  required
                  value={rtoNumber}
                  onChange={(e) => setRtoNumber(normalizeRtoKey(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm uppercase text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Lending Firm</label>
                <select
                  value={firmName}
                  onChange={(e) => setFirmName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                >
                  {firmOptions.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Vehicle Make</label>
                <input
                  type="text"
                  value={make}
                  onChange={(e) => setMake(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Vehicle Model</label>
                <input
                  type="text"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Fuel Type</label>
                <select
                  value={fuelType}
                  onChange={(e) => setFuelType(e.target.value as FuelType)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                >
                  {FUEL_TYPES.map((ft) => (
                    <option key={ft} value={ft}>
                      {ft}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Chassis Last 6</label>
                <input
                  type="text"
                  maxLength={10}
                  value={chassisLast6}
                  onChange={(e) => setChassisLast6(e.target.value.toUpperCase())}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm uppercase text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Insurance Valid Till</label>
                <input
                  type="date"
                  value={insuranceValidTill}
                  onChange={(e) => setInsuranceValidTill(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">HP / NOC Status</label>
                <select
                  value={hypothecationStatus}
                  onChange={(e) =>
                    setHypothecationStatus(e.target.value as 'HP Active' | 'NOC Issued')
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                >
                  <option value="HP Active">HP Active (Hypothecated)</option>
                  <option value="NOC Issued">NOC Issued</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Register Page No. / Ref
                </label>
                <input
                  type="text"
                  maxLength={40}
                  placeholder="e.g. Book 1 / Pg 42"
                  value={registerPageNo}
                  onChange={(e) => setRegisterPageNo(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
              {loan.status !== 'Closed' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700">Next EMI Due Date</label>
                  <input
                    type="date"
                    value={nextDueDate}
                    onChange={(e) => setNextDueDate(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                  />
                </div>
              )}
            </div>
          </div>

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
              {error}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-between sm:justify-end gap-2.5 border-t border-slate-200 bg-slate-50 px-4 sm:px-6 py-3.5 sm:py-4">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-[40px] flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded-lg bg-[#0d6e5d] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0a574a] disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </form>
    </div>
  );
};
