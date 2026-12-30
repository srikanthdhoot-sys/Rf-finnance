import React, { useEffect, useMemo, useState } from 'react';
import { History, Search } from 'lucide-react';
import { subscribeToVoidLogs, type VoidLogEntry } from '../lib/cloudStore.ts';
import { formatINR, formatIndianDate } from '../lib/financeMath.ts';

interface VoidHistoryPanelProps {
  uid: string;
  selectedFirm: string;
}

export const VoidHistoryPanel: React.FC<VoidHistoryPanelProps> = ({ uid, selectedFirm }) => {
  const [logs, setLogs] = useState<VoidLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  useEffect(() => {
    setLoading(true);
    const unsub = subscribeToVoidLogs(uid, (rows) => {
      setLogs(rows);
      setLoading(false);
    });
    return () => unsub();
  }, [uid]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs
      .filter((l) => selectedFirm === 'All' || l.firmName === selectedFirm)
      .filter(
        (l) =>
          !q ||
          l.receiptNumber.toLowerCase().includes(q) ||
          l.borrowerName.toLowerCase().includes(q) ||
          l.loanNumber.toLowerCase().includes(q) ||
          l.reason.toLowerCase().includes(q),
      );
  }, [logs, selectedFirm, search]);

  const totalReversed = useMemo(
    () => filtered.reduce((sum, l) => sum + l.totalAmount, 0),
    [filtered],
  );

  return (
    <div className="space-y-4">
      <section className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 rounded-xl border border-slate-200 bg-white">
        <div className="p-5">
          <div className="text-xs text-slate-500">Voided Receipts</div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {filtered.length}
          </div>
          <div className="mt-0.5 text-xs text-slate-500">Immutable owner-only audit trail</div>
        </div>
        <div className="p-5">
          <div className="text-xs text-slate-500">Total Amount Reversed</div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-red-700">
            {formatINR(totalReversed)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500">Across filtered firm / search</div>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-[#0d6e5d]" />
            <h3 className="text-sm font-semibold text-slate-900">Receipt Void Audit History</h3>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search receipt, customer, reason..."
              className="w-full rounded-lg border border-slate-300 py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
            />
          </div>
        </div>

        {loading ? (
          <div className="py-10 text-center text-xs text-slate-500">Loading void history...</div>
        ) : filtered.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 py-10 text-center text-xs text-slate-500">
            No voided receipt records found. Whenever you void a receipt with a reason, it is logged
            permanently here.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-3 py-2.5 whitespace-nowrap">Voided Date</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">Receipt / Loan</th>
                  <th className="px-3 py-2.5">Borrower &amp; Firm</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">Amount</th>
                  <th className="px-3 py-2.5">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50">
                    <td className="px-3 py-3 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                      {formatIndianDate(entry.voidedAt)}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <div className="font-mono font-semibold text-slate-900">
                        {entry.receiptNumber}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">{entry.loanNumber}</div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="font-medium text-slate-900">{entry.borrowerName}</div>
                      <div className="text-[11px] text-slate-500">{entry.firmName}</div>
                    </td>
                    <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums text-red-700 whitespace-nowrap">
                      {formatINR(entry.totalAmount)}
                    </td>
                    <td className="px-3 py-3 text-slate-700">{entry.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
