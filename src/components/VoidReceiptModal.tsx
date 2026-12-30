import React, { useState } from 'react';
import { X, RotateCcw, AlertTriangle } from 'lucide-react';
import type { CollectionRecord, ThreeWheelerLoan } from '../types/finance.ts';
import { formatINR, formatIndianDate } from '../lib/financeMath.ts';
import { cloudVoidCollection } from '../lib/cloudStore.ts';

export interface VoidReceiptTarget {
  type: 'emi';
  id: string;
  receiptNumber: string;
  borrowerName: string;
  amount: number;
  date: string;
  kind: string;
  loan: ThreeWheelerLoan;
  collectionRecord: CollectionRecord;
}

interface VoidReceiptModalProps {
  uid: string;
  target: VoidReceiptTarget;
  allLoanCollections: CollectionRecord[];
  onVoided: () => void;
  onClose: () => void;
}

const QUICK_REASONS = [
  'Entered wrong amount',
  'Posted to wrong customer',
  'Duplicate receipt entry',
  'Payment bounced / failed',
];

export const VoidReceiptModal: React.FC<VoidReceiptModalProps> = ({
  uid,
  target,
  allLoanCollections,
  onVoided,
  onClose,
}) => {
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (reason.trim().length < 3) {
      setError('Enter a short reason (at least 3 characters) before voiding this receipt.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await cloudVoidCollection(
        uid,
        target.loan,
        target.collectionRecord,
        allLoanCollections,
        reason.trim(),
      );
      onVoided();
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not void this receipt.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-3 sm:p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="void-receipt-title"
    >
      <form
        onSubmit={handleSubmit}
        className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
      >
        <div className="flex shrink-0 items-start justify-between border-b border-slate-200 px-5 sm:px-6 py-4">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
            <div>
              <h2 id="void-receipt-title" className="text-base font-bold text-slate-900">
                Void / Undo Receipt Entry
              </h2>
              <p className="mt-0.5 font-mono text-xs text-slate-500">
                {target.receiptNumber} · {formatIndianDate(target.date)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close void modal"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 sm:px-6 py-4 sm:py-5 space-y-4">
          <div className="rounded-lg border border-red-200 bg-red-50/70 p-3.5 text-xs text-red-900 space-y-1">
            <div className="flex items-center justify-between">
              <span className="font-semibold">{target.borrowerName}</span>
              <span className="font-mono font-bold tabular-nums">{formatINR(target.amount)}</span>
            </div>
            <div className="text-red-800">
              {target.kind} — Removing this entry will automatically reverse the customer&apos;s
              balance, EMI count, and due date in your cloud book.
            </div>
          </div>

          <div>
            <label htmlFor="void-reason-input" className="block text-xs font-medium text-slate-700">
              Reason for Voiding Receipt *
            </label>
            <input
              id="void-reason-input"
              type="text"
              required
              placeholder="e.g. Entered wrong amount or wrong customer"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-red-600 focus:outline-none"
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {QUICK_REASONS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setReason(preset)}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
              {error}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2.5 border-t border-slate-200 bg-slate-50 px-5 sm:px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || reason.trim().length < 3}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-red-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {submitting ? 'Reversing...' : 'Confirm Void Receipt'}
          </button>
        </div>
      </form>
    </div>
  );
};
