import React from 'react';
import { AlertTriangle, CheckCircle2, Clock, ShieldAlert } from 'lucide-react';
import type { BorrowerHistorySummary } from '../lib/financeMath.ts';

interface BorrowerHistoryBadgeProps {
  history: BorrowerHistorySummary;
  compact?: boolean;
}

export const BorrowerHistoryBadge: React.FC<BorrowerHistoryBadgeProps> = ({
  history,
  compact = false,
}) => {
  const styles =
    history.rating === 'Good Payer'
      ? {
          wrap: 'border-emerald-200 bg-emerald-50 text-emerald-800',
          Icon: CheckCircle2,
        }
      : history.rating === 'High Risk'
        ? {
            wrap: 'border-red-200 bg-red-50 text-red-800',
            Icon: ShieldAlert,
          }
        : history.rating === 'Occasional Delay'
          ? {
              wrap: 'border-amber-200 bg-amber-50 text-amber-800',
              Icon: AlertTriangle,
            }
          : {
              wrap: 'border-slate-200 bg-slate-100 text-slate-700',
              Icon: Clock,
            };

  const { Icon } = styles;

  return (
    <span
      title={history.reason}
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${styles.wrap}`}
    >
      <Icon className="h-3 w-3 shrink-0" />
      <span>{history.rating}</span>
      {!compact && history.reason && (
        <span className="font-normal opacity-80">· {history.reason}</span>
      )}
    </span>
  );
};
