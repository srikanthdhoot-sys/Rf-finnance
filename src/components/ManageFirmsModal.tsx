import React, { useState } from 'react';
import { X } from 'lucide-react';
import type { LenderPortfolioState } from '../types/finance.ts';
import { cloudUpdateOfficeAndFirms } from '../lib/cloudStore.ts';

interface ManageFirmsModalProps {
  uid: string;
  portfolio: LenderPortfolioState;
  onSaved: () => void;
  onClose: () => void;
}

export const ManageFirmsModal: React.FC<ManageFirmsModalProps> = ({
  uid,
  portfolio,
  onSaved,
  onClose,
}) => {
  const { lender } = portfolio;
  const [businessName, setBusinessName] = useState(lender.businessName || 'RAMESHWARI FINANCIERS');
  const [branchCity, setBranchCity] = useState(lender.branchCity || '');
  const [supportPhone, setSupportPhone] = useState(lender.supportPhone || '');
  const [upiHandle, setUpiHandle] = useState(lender.upiHandle || '');
  const [registrationNo, setRegistrationNo] = useState(lender.registrationNo || '');

  const [firm1, setFirm1] = useState(lender.firms[0] ?? 'Rameshwari Financiers');
  const [firm2, setFirm2] = useState(lender.firms[1] ?? 'Rameshwari Auto Credit');
  const [firm3, setFirm3] = useState(lender.firms[2] ?? 'Rameshwari Mobility Finance');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const cleanedFirms = [firm1.trim(), firm2.trim(), firm3.trim()];
    if (businessName.trim().length < 2) {
      setErrorMsg('Please enter your business / finance office name.');
      return;
    }
    if (cleanedFirms.some((n) => n.length < 2)) {
      setErrorMsg('Please enter a valid name for all 3 lending firms.');
      return;
    }
    const extraFirms = lender.firms
      .slice(3)
      .filter((n) => n && !cleanedFirms.some((c) => c.toLowerCase() === n.toLowerCase()));
    const allFirmsToSave = [...cleanedFirms, ...extraFirms];

    setSaving(true);
    try {
      await cloudUpdateOfficeAndFirms(uid, portfolio, {
        businessName: businessName.trim(),
        branchCity: branchCity.trim(),
        supportPhone: supportPhone.trim(),
        upiHandle: upiHandle.trim(),
        registrationNo: registrationNo.trim(),
        firms: allFirmsToSave,
      });
      onSaved();
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not save office profile and firm names.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="manage-firms-title"
    >
      <form
        onSubmit={handleSubmit}
        className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
      >
        <div className="flex shrink-0 items-start justify-between border-b border-slate-200 px-6 py-4 sm:py-5">
          <div>
            <p className="text-xs text-slate-500">{lender.businessName}</p>
            <h2 id="manage-firms-title" className="mt-1 text-lg font-semibold text-slate-900">
              Office Profile &amp; 3 Lending Firms
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 space-y-5">
          <div className="space-y-3.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Your Finance Office Branding (Receipts, PDFs &amp; WhatsApp)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label htmlFor="office-business-name" className="block text-xs font-medium text-slate-600">
                  Business / Office Name *
                </label>
                <input
                  id="office-business-name"
                  type="text"
                  required
                  maxLength={80}
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="office-branch-city" className="block text-xs font-medium text-slate-600">
                  Branch City
                </label>
                <input
                  id="office-branch-city"
                  type="text"
                  maxLength={60}
                  placeholder="e.g. Pune / Nashik"
                  value={branchCity}
                  onChange={(e) => setBranchCity(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="office-support-phone" className="block text-xs font-medium text-slate-600">
                  Office / Support Phone
                </label>
                <input
                  id="office-support-phone"
                  type="tel"
                  maxLength={25}
                  placeholder="+91 98230 00000"
                  value={supportPhone}
                  onChange={(e) => setSupportPhone(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="office-upi-handle" className="block text-xs font-medium text-slate-600">
                  UPI Handle (VPA)
                </label>
                <input
                  id="office-upi-handle"
                  type="text"
                  maxLength={70}
                  placeholder="yourname@okaxis"
                  value={upiHandle}
                  onChange={(e) => setUpiHandle(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="office-reg-no" className="block text-xs font-medium text-slate-600">
                  Registration / License No.
                </label>
                <input
                  id="office-reg-no"
                  type="text"
                  maxLength={60}
                  placeholder="Optional"
                  value={registrationNo}
                  onChange={(e) => setRegistrationNo(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div className="space-y-3 border-t border-slate-100 pt-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Your 3 Lending Firms
            </h3>
            <p className="text-xs leading-relaxed text-slate-500">
              Existing loans, receipts, cashbook entries, and filters under each firm slot will automatically update when renamed.
            </p>

            <div>
              <label htmlFor="firm-1" className="block text-xs font-medium text-slate-600">
                Firm 1 Name *
              </label>
              <input
                id="firm-1"
                type="text"
                required
                maxLength={70}
                value={firm1}
                onChange={(e) => setFirm1(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="firm-2" className="block text-xs font-medium text-slate-600">
                Firm 2 Name *
              </label>
              <input
                id="firm-2"
                type="text"
                required
                maxLength={70}
                value={firm2}
                onChange={(e) => setFirm2(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="firm-3" className="block text-xs font-medium text-slate-600">
                Firm 3 Name *
              </label>
              <input
                id="firm-3"
                type="text"
                required
                maxLength={70}
                value={firm3}
                onChange={(e) => setFirm3(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
              {errorMsg}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2.5 border-t border-slate-200 bg-slate-50 px-6 py-3.5 sm:py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 whitespace-nowrap shrink-0"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-[#0d6e5d] px-4 py-2 text-xs font-medium text-white hover:bg-[#0a574a] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {saving ? 'Saving...' : 'Save Profile & Firms'}
          </button>
        </div>
      </form>
    </div>
  );
};

