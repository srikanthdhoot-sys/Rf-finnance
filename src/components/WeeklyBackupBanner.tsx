import React from 'react';
import { Download, HardDriveDownload, X } from 'lucide-react';
import type { BackupReminderStatus } from '../lib/backupReminder.ts';
import { formatIndianDate } from '../lib/financeMath.ts';

interface WeeklyBackupBannerProps {
  status: BackupReminderStatus;
  downloading: boolean;
  onDownloadBoth: () => void;
  onOpenBackupCenter: () => void;
  onSnooze: () => void;
}

export const WeeklyBackupBanner: React.FC<WeeklyBackupBannerProps> = ({
  status,
  downloading,
  onDownloadBoth,
  onOpenBackupCenter,
  onSnooze,
}) => {
  if (!status.shouldShow) return null;

  const message = status.hasEverBackedUp
    ? `Last offline backup was ${status.daysSinceLastBackup} day${status.daysSinceLastBackup === 1 ? '' : 's'} ago (${formatIndianDate(status.lastBackupAt)}).`
    : 'You haven’t saved an offline Excel + JSON backup yet.';

  return (
    <div
      role="status"
      className="mb-4 flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-amber-950 shadow-2xs sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <HardDriveDownload className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
        <div className="min-w-0">
          <div className="text-xs font-semibold text-amber-950">Weekly Backup Reminder</div>
          <p className="mt-0.5 text-[11px] leading-snug text-amber-900">
            {message} Save an Excel + JSON snapshot to Google Drive or your phone for extra safety.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onDownloadBoth}
          disabled={downloading}
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#0d6e5d] px-3 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-[#0a574a] disabled:opacity-60 whitespace-nowrap"
        >
          <Download className="h-3.5 w-3.5" />
          {downloading ? 'Saving...' : 'Download Excel + JSON'}
        </button>
        <button
          type="button"
          onClick={onOpenBackupCenter}
          className="inline-flex min-h-[34px] items-center rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-amber-950 transition-colors hover:bg-amber-100/70 whitespace-nowrap"
        >
          Backup Center
        </button>
        <button
          type="button"
          onClick={onSnooze}
          aria-label="Remind me tomorrow"
          title="Remind me tomorrow"
          className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg text-amber-800 transition-colors hover:bg-amber-200/60"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
};
