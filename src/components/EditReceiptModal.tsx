import React, { useState } from 'react';
import { ArrowLeft, X, Save } from 'lucide-react';
import type {
  CollectionMode,
  CollectionRecord,
  ThreeWheelerLoan,
} from '../types/finance.ts';
import { formatINR } from '../lib/financeMath.ts';
import {
  cloudCreateHistoricalReceipt,
  cloudEditCollection,
} from '../lib/cloudStore.ts';

export interface EditReceiptTarget {
  existingRecord?: CollectionRecord;
  loan: ThreeWheelerLoan;
  installmentNo?: number;
  defaultDueDate: string;
  defaultAmount: number;
}

interface EditReceiptModalProps {
  uid: string;
  target: EditReceiptTarget;
  onSaved: (updatedRecord: CollectionRecord) => void;
  onClose: () => void;
}

const MODES: CollectionMode[] = ['UPI', 'Cash', 'IMPS / Bank', 'e-NACH', 'Cheque'];

export const EditReceiptModal: React.FC<EditReceiptModalProps> = ({
  uid,
  target,
  onSaved,
  onClose,
}) => {
  const { existingRecord, loan, installmentNo, defaultDueDate, defaultAmount } = target;
  const todayIso = new Date().toISOString().slice(0, 10);

  const initialDate = existingRecord
    ? existingRecord.date.slice(0, 10)
    : defaultDueDate <= todayIso
      ? defaultDueDate
      : todayIso;

  const [paymentDate, setPaymentDate] = useState(initialDate);
  const [dueDate, setDueDate] = useState(existingRecord?.dueDate || defaultDueDate);
  const [totalAmount, setTotalAmount] = useState(
    String(existingRecord?.totalAmount ?? defaultAmount),
  );
  const [lateFeePaid, setLateFeePaid] = useState(String(existingRecord?.lateFeePaid ?? 0));
  const [mode, setMode] = useState<CollectionMode>(existingRecord?.mode ?? 'Cash');
  const [referenceId, setReferenceId] = useState(existingRecord?.referenceId ?? '');
  const [collectedBy, setCollectedBy] = useState(
    existingRecord?.collectedBy ?? loan.fieldAgent ?? 'Branch Desk',
  );
  const [note, setNote] = useState(existingRecord?.note ?? '');

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsedAmount = Math.max(0, Math.round(Number(totalAmount) || 0));
  const originalAmount = existingRecord?.totalAmount ?? defaultAmount;
  const amountDiff = parsedAmount - originalAmount;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (parsedAmount <= 0) {
      setError('Enter a valid receipt amount greater than ₹0.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const payload = {
        paymentDate,
        dueDate,
        totalAmount: parsedAmount,
        lateFeePaid: Math.max(0, Math.round(Number(lateFeePaid) || 0)),
        mode,
        referenceId: referenceId.trim(),
        collectedBy: collectedBy.trim(),
        note: note.trim(),
      };
      const saved = existingRecord
        ? await cloudEditCollection(uid, loan, existingRecord, payload)
        : await cloudCreateHistoricalReceipt(uid, loan, {
            installmentNo,
            ...payload,
          });
      onSaved(saved);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not save receipt changes.',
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
      aria-labelledby="edit-receipt-title"
    >
      <form
        onSubmit={handleSubmit}
        className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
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
                {existingRecord
                  ? `${existingRecord.receiptNumber} · ${loan.loanNumber}`
                  : `EMI #${installmentNo ?? ''} · ${loan.loanNumber} · ${loan.vehicle.rtoNumber}`}
              </p>
              <h2 id="edit-receipt-title" className="truncate text-sm sm:text-base font-bold text-slate-900">
                {existingRecord ? 'Edit EMI Receipt' : `Edit Paid EMI #${installmentNo ?? ''} Receipt`}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close edit receipt modal"
            className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 sm:px-6 py-4 sm:py-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700">Payment Date</label>
              <input
                type="date"
                max={todayIso}
                required
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">EMI Due Date</label>
              <input
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Amount Received (INR ₹)
              </label>
              <input
                type="number"
                min={1}
                step={1}
                required
                value={totalAmount}
                onChange={(e) => setTotalAmount(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm font-semibold tabular-nums text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Late Fee Included (INR ₹)
              </label>
              <input
                type="number"
                min={0}
                step={1}
                value={lateFeePaid}
                onChange={(e) => setLateFeePaid(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Payment Mode</label>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as CollectionMode)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              >
                {MODES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Collected By</label>
              <input
                type="text"
                value={collectedBy}
                onChange={(e) => setCollectedBy(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700">UTR / Cash Ref</label>
              <input
                type="text"
                placeholder="Auto-generated if blank"
                value={referenceId}
                onChange={(e) => setReferenceId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Remarks</label>
              <input
                type="text"
                placeholder="Optional note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
            </div>
          </div>

          {amountDiff !== 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900">
              Receipt amount changed by{' '}
              <strong className="font-mono">
                {amountDiff > 0 ? `+${formatINR(amountDiff)}` : `-${formatINR(Math.abs(amountDiff))}`}
              </strong>
              . The customer&apos;s live balance will update automatically.
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
              {error}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-between sm:justify-end gap-2.5 border-t border-slate-200 bg-slate-50 px-4 sm:px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-[40px] flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded-lg bg-[#0d6e5d] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#0a574a] disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </form>
    </div>
  );
};
