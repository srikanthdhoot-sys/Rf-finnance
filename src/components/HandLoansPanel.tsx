import React, { useMemo, useState } from 'react';
import {
  HandCoins,
  MessageCircle,
  Phone,
  Plus,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import type {
  CollectionMode,
  HandLoan,
  HandLoanPayment,
  HandLoanPaymentKind,
  HandLoanRateUnit,
} from '../types/finance.ts';
import {
  buildHandLoanReceiptText,
  buildHandLoanWhatsAppReminder,
  buildWhatsAppUrl,
  computeHandLoanLive,
  formatINR,
  formatIndianDate,
  formatTelHref,
  getIndiaTodayIso,
} from '../lib/financeMath.ts';
import {
  cloudCreateHandLoan,
  cloudRecordHandLoanPayment,
  cloudVoidHandLoanPayment,
} from '../lib/cloudStore.ts';

interface HandLoansPanelProps {
  uid: string;
  businessName: string;
  upiHandle?: string;
  firms: string[];
  selectedFirm: string;
  handLoans: HandLoan[];
  handLoanPayments: HandLoanPayment[];
  onDataChanged: () => void;
}

const MODES: CollectionMode[] = ['Cash', 'UPI', 'IMPS / Bank', 'e-NACH', 'Cheque'];

export const HandLoansPanel: React.FC<HandLoansPanelProps> = ({
  uid,
  businessName,
  upiHandle = 'rameshwari.financiers@okaxis',
  firms,
  selectedFirm,
  handLoans,
  handLoanPayments,
  onDataChanged,
}) => {
  const defaultFirm =
    selectedFirm !== 'All' && firms.includes(selectedFirm)
      ? selectedFirm
      : firms[0] || 'Rameshwari Financiers';

  const [search, setSearch] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Add Hand Loan form state
  const [firmName, setFirmName] = useState(defaultFirm);
  const [borrowerName, setBorrowerName] = useState('');
  const [mobile, setMobile] = useState('');
  const [city, setCity] = useState('');
  const [purpose, setPurpose] = useState('');
  const [principalAmount, setPrincipalAmount] = useState('');
  const [interestRate, setInterestRate] = useState('2');
  const [rateUnit, setRateUnit] = useState<HandLoanRateUnit>('Per Month');
  const [durationMonths, setDurationMonths] = useState('6');
  const [disbursementDate, setDisbursementDate] = useState(() => getIndiaTodayIso());
  const [notes, setNotes] = useState('');

  // Record payment modal state
  const [payTarget, setPayTarget] = useState<HandLoan | null>(null);
  const [payKind, setPayKind] = useState<HandLoanPaymentKind>('Interest Only');
  const [payMode, setPayMode] = useState<CollectionMode>('Cash');
  const [payInterest, setPayInterest] = useState('0');
  const [payPrincipal, setPayPrincipal] = useState('0');
  const [payDate, setPayDate] = useState(() => getIndiaTodayIso());
  const [payRef, setPayRef] = useState('');
  const [payNote, setPayNote] = useState('');

  const filteredLoans = useMemo(() => {
    const q = search.trim().toLowerCase();
    return handLoans
      .filter((h) => selectedFirm === 'All' || h.firmName === selectedFirm)
      .filter(
        (h) =>
          !q ||
          h.borrowerName.toLowerCase().includes(q) ||
          h.loanNumber.toLowerCase().includes(q) ||
          h.mobile.toLowerCase().includes(q) ||
          (h.linkedRtoNumber || '').toLowerCase().includes(q),
      );
  }, [handLoans, selectedFirm, search]);

  const activeLoans = filteredLoans.filter((h) => h.status !== 'Closed');
  const totalPrincipalOut = activeLoans.reduce((s, h) => s + h.remainingPrincipal, 0);
  const totalAccruedToday = activeLoans.reduce(
    (s, h) => s + computeHandLoanLive(h).accruedInterestDue,
    0,
  );

  const openPaymentModal = (hl: HandLoan) => {
    const live = computeHandLoanLive(hl);
    setPayTarget(hl);
    setPayKind('Interest Only');
    setPayMode('Cash');
    setPayInterest(String(live.accruedInterestDue || live.monthlyInterestAmount));
    setPayPrincipal('0');
    setPayDate(getIndiaTodayIso());
    setPayRef('');
    setPayNote('');
    setError(null);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const created = await cloudCreateHandLoan(uid, handLoans.length, {
        firmName,
        borrowerName,
        mobile,
        city,
        purpose: purpose || 'Hand Loan',
        principalAmount: Number(principalAmount),
        interestRate: Number(interestRate),
        rateUnit,
        durationMonths: Number(durationMonths),
        disbursementDate,
        notes,
      });
      setShowAdd(false);
      setBorrowerName('');
      setMobile('');
      setPrincipalAmount('');
      setPurpose('');
      setNotes('');
      setNotice(`Added hand loan ${created.loanNumber} for ${created.borrowerName}.`);
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save hand loan.');
    } finally {
      setBusy(false);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const payment = await cloudRecordHandLoanPayment(uid, payTarget, {
        kind: payKind,
        mode: payMode,
        interestAmount: Number(payInterest) || 0,
        principalAmount: Number(payPrincipal) || 0,
        paymentDate: payDate,
        referenceId: payRef,
        note: payNote,
      });
      setPayTarget(null);
      setNotice(
        `Recorded ${formatINR(payment.totalAmount)} (${payment.receiptNumber}) for ${payment.borrowerName}.`,
      );
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record payment.');
    } finally {
      setBusy(false);
    }
  };

  const handleVoidPayment = async (hl: HandLoan, payment: HandLoanPayment) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const related = handLoanPayments.filter((p) => p.handLoanId === hl.id);
      await cloudVoidHandLoanPayment(uid, hl, payment, related);
      setNotice(`Reversed payment ${payment.receiptNumber}.`);
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not undo payment.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <section className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 rounded-xl border border-slate-200 bg-white">
        <div className="p-5">
          <div className="text-xs text-slate-500">Active Hand Loans</div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {activeLoans.length}
          </div>
          <div className="mt-0.5 text-xs text-slate-500">{filteredLoans.length} total accounts</div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-500">Remaining Principal</div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {formatINR(totalPrincipalOut)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500">Synced live in Firestore</div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-500">Accrued Interest Due Today</div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#0d6e5d]">
            {formatINR(totalAccruedToday)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500">Simple interest (IST calendar days)</div>
        </div>
      </section>

      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-800">
          {error}
        </div>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <HandCoins className="h-4 w-4 text-[#0d6e5d]" />
            <h3 className="text-sm font-semibold text-slate-900">Simple-Interest Hand Loans</h3>
          </div>
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-56">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search borrower, phone, loan..."
                className="w-full rounded-lg border border-slate-300 py-1.5 pl-8 pr-3 text-xs focus:border-[#0d6e5d] focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                setFirmName(defaultFirm);
                setShowAdd((v) => !v);
              }}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#0d6e5d] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0a574a] whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              New Hand Loan
            </button>
          </div>
        </div>

        {showAdd && (
          <form
            onSubmit={handleCreate}
            className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-[#0d6e5d]/25 bg-emerald-50/30 p-4 text-xs"
          >
            <label className="block">
              <span className="font-medium text-slate-700">Firm</span>
              <select
                value={firmName}
                onChange={(e) => setFirmName(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2"
              >
                {firms.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="font-medium text-slate-700">Borrower Name *</span>
              <input
                required
                value={borrowerName}
                onChange={(e) => setBorrowerName(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2"
              />
            </label>
            <label className="block">
              <span className="font-medium text-slate-700">Mobile</span>
              <input
                value={mobile}
                onChange={(e) => setMobile(e.target.value)}
                placeholder="10-digit mobile"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2"
              />
            </label>
            <label className="block">
              <span className="font-medium text-slate-700">Principal (₹) *</span>
              <input
                required
                type="number"
                min="1"
                value={principalAmount}
                onChange={(e) => setPrincipalAmount(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2"
              />
            </label>
            <label className="block">
              <span className="font-medium text-slate-700">Rate *</span>
              <div className="mt-1 flex gap-1.5">
                <input
                  required
                  type="number"
                  min="0"
                  step="0.01"
                  value={interestRate}
                  onChange={(e) => setInterestRate(e.target.value)}
                  className="w-20 rounded-lg border border-slate-300 bg-white px-2.5 py-2"
                />
                <select
                  value={rateUnit}
                  onChange={(e) => setRateUnit(e.target.value as HandLoanRateUnit)}
                  className="flex-1 rounded-lg border border-slate-300 bg-white px-2 py-2"
                >
                  <option value="Per Month">% / Month</option>
                  <option value="Per Annum">% / Year</option>
                </select>
              </div>
            </label>
            <label className="block">
              <span className="font-medium text-slate-700">Duration (Months)</span>
              <input
                type="number"
                min="1"
                value={durationMonths}
                onChange={(e) => setDurationMonths(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2"
              />
            </label>
            <label className="block">
              <span className="font-medium text-slate-700">Start Date</span>
              <input
                type="date"
                value={disbursementDate}
                onChange={(e) => setDisbursementDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2"
              />
            </label>
            <label className="block">
              <span className="font-medium text-slate-700">City</span>
              <input
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2"
              />
            </label>
            <label className="block">
              <span className="font-medium text-slate-700">Purpose / Notes</span>
              <input
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                placeholder="e.g. Repair advance"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2"
              />
            </label>
            <div className="sm:col-span-3 flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-[#0d6e5d] px-4 py-2 font-semibold text-white hover:bg-[#0a574a] disabled:opacity-50"
              >
                {busy ? 'Saving...' : 'Save Hand Loan'}
              </button>
            </div>
          </form>
        )}

        {filteredLoans.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 py-10 text-center text-xs text-slate-500">
            No hand loans yet. Tap <strong>New Hand Loan</strong> above to add one — it saves
            directly to Firestore and updates Daily Cash Sheet &amp; CA reports automatically.
          </div>
        ) : (
          <div className="space-y-3">
            {filteredLoans.map((hl) => {
              const live = computeHandLoanLive(hl);
              const payments = handLoanPayments.filter((p) => p.handLoanId === hl.id);
              return (
                <div
                  key={hl.id}
                  className="rounded-xl border border-slate-200 p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-slate-900">{hl.borrowerName}</span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            hl.status === 'Closed'
                              ? 'bg-slate-100 text-slate-600'
                              : hl.status === 'Overdue' || live.isOverdue
                                ? 'bg-red-100 text-red-700'
                                : 'bg-emerald-100 text-emerald-700'
                          }`}
                        >
                          {hl.status}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        {hl.loanNumber} · {hl.firmName} · {hl.interestRate}% {hl.rateUnit} · Due{' '}
                        {formatIndianDate(hl.dueDate)}
                      </div>
                    </div>
                    <div className="text-right font-mono">
                      <div className="text-sm font-bold tabular-nums text-slate-900">
                        {formatINR(hl.remainingPrincipal)}
                      </div>
                      {hl.status !== 'Closed' && (
                        <div className="text-[11px] text-[#0d6e5d]">
                          +{formatINR(live.accruedInterestDue)} interest ({live.daysElapsedSinceLastSettlement}d)
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {hl.status !== 'Closed' && (
                      <button
                        type="button"
                        onClick={() => openPaymentModal(hl)}
                        className="rounded-lg bg-[#0d6e5d] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0a574a]"
                      >
                        Record Payment
                      </button>
                    )}
                    {hl.mobile && (
                      <a
                        href={formatTelHref(hl.mobile)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
                      >
                        <Phone className="h-3.5 w-3.5" />
                        Call
                      </a>
                    )}
                    <a
                      href={buildWhatsAppUrl(
                        hl.mobile,
                        buildHandLoanWhatsAppReminder(hl, live, businessName, upiHandle),
                      )}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800"
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      WhatsApp
                    </a>
                  </div>

                  {payments.length > 0 && (
                    <div className="border-t border-slate-100 pt-2 space-y-1.5">
                      {payments.slice(0, 4).map((p) => (
                        <div
                          key={p.id}
                          className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600"
                        >
                          <span>
                            <span className="font-mono font-semibold text-slate-800">
                              {p.receiptNumber}
                            </span>{' '}
                            · {formatIndianDate(p.date)} · {p.kind} ({p.mode})
                          </span>
                          <span className="flex items-center gap-2">
                            <span className="font-mono font-semibold text-slate-900">
                              {formatINR(p.totalAmount)}
                            </span>
                            <a
                              href={buildWhatsAppUrl(
                                hl.mobile,
                                buildHandLoanReceiptText(p, businessName, hl.dueDate),
                              )}
                              target="_blank"
                              rel="noreferrer"
                              className="text-emerald-700 hover:underline"
                            >
                              Receipt
                            </a>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleVoidPayment(hl, p)}
                              className="inline-flex items-center gap-0.5 text-red-600 hover:underline disabled:opacity-50"
                            >
                              <RotateCcw className="h-3 w-3" />
                              Undo
                            </button>
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {payTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleRecordPayment}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Record Hand Loan Payment</h3>
                <p className="text-[11px] text-slate-500">
                  {payTarget.borrowerName} · Bal {formatINR(payTarget.remainingPrincipal)}
                </p>
              </div>
              <button type="button" onClick={() => setPayTarget(null)} className="p-1 text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="font-medium text-slate-700">Payment Type</span>
                  <select
                    value={payKind}
                    onChange={(e) => {
                      const next = e.target.value as HandLoanPaymentKind;
                      setPayKind(next);
                      if (next === 'Full Settlement') {
                        setPayPrincipal(String(payTarget.remainingPrincipal));
                      } else if (next === 'Interest Only') {
                        setPayPrincipal('0');
                      }
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2"
                  >
                    <option value="Interest Only">Interest Only</option>
                    <option value="Principal + Interest">Principal + Interest</option>
                    <option value="Full Settlement">Full Settlement</option>
                  </select>
                </label>
                <label className="block">
                  <span className="font-medium text-slate-700">Mode</span>
                  <select
                    value={payMode}
                    onChange={(e) => setPayMode(e.target.value as CollectionMode)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2"
                  >
                    {MODES.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="font-medium text-slate-700">Interest (₹)</span>
                  <input
                    type="number"
                    min="0"
                    value={payInterest}
                    onChange={(e) => setPayInterest(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2"
                  />
                </label>
                <label className="block">
                  <span className="font-medium text-slate-700">Principal (₹)</span>
                  <input
                    type="number"
                    min="0"
                    disabled={payKind === 'Interest Only'}
                    value={payKind === 'Full Settlement' ? payTarget.remainingPrincipal : payPrincipal}
                    onChange={(e) => setPayPrincipal(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 disabled:bg-slate-100"
                  />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="font-medium text-slate-700">Date</span>
                  <input
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2"
                  />
                </label>
                <label className="block">
                  <span className="font-medium text-slate-700">Ref / UTR</span>
                  <input
                    value={payRef}
                    onChange={(e) => setPayRef(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2"
                  />
                </label>
              </div>
              <label className="block">
                <span className="font-medium text-slate-700">Note</span>
                <input
                  value={payNote}
                  onChange={(e) => setPayNote(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
              <button
                type="button"
                onClick={() => setPayTarget(null)}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-[#0d6e5d] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#0a574a] disabled:opacity-50"
              >
                {busy ? 'Saving...' : 'Save Payment'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
