import type { LenderPortfolioState } from '../types/finance.ts';
import { buildPortableBackupPayload } from './cloudStore.ts';
import { getIndiaTodayIso } from './financeMath.ts';

export const WEEKLY_BACKUP_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
export const BACKUP_SNOOZE_MS = 24 * 60 * 60 * 1000;
export const BACKUP_UPDATED_EVENT = 'rf-backup-updated';

export function getLastJsonBackupKey(uid: string): string {
  // Matches the existing key used by BackupRestoreModal so prior downloads carry over.
  return `rameshwari_last_backup_download_at_${uid}`;
}

export function getLastExcelBackupKey(uid: string): string {
  return `rameshwari_last_excel_backup_at_${uid}`;
}

export function getBackupSnoozeUntilKey(uid: string): string {
  return `rameshwari_backup_reminder_snooze_until_${uid}`;
}

export interface BackupReminderInput {
  lastJsonBackupAt: string;
  lastExcelBackupAt: string;
  snoozedUntil: string;
  recordCount: number;
  nowMs?: number;
  intervalMs?: number;
}

export interface BackupReminderStatus {
  shouldShow: boolean;
  hasEverBackedUp: boolean;
  daysSinceLastBackup: number | null;
  lastBackupAt: string;
  lastJsonBackupAt: string;
  lastExcelBackupAt: string;
  reason: 'never' | 'stale' | 'recent' | 'snoozed' | 'empty';
}

function parseIsoMs(iso: string): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Determines whether to show the non-intrusive weekly backup reminder banner.
 */
export function evaluateBackupReminder({
  lastJsonBackupAt,
  lastExcelBackupAt,
  snoozedUntil,
  recordCount,
  nowMs = Date.now(),
  intervalMs = WEEKLY_BACKUP_INTERVAL_MS,
}: BackupReminderInput): BackupReminderStatus {
  const jsonMs = parseIsoMs(lastJsonBackupAt);
  const excelMs = parseIsoMs(lastExcelBackupAt);
  const latestMs = Math.max(jsonMs, excelMs);
  const lastBackupAt =
    latestMs === 0 ? '' : jsonMs >= excelMs ? lastJsonBackupAt : lastExcelBackupAt;
  const hasEverBackedUp = latestMs > 0;
  const daysSinceLastBackup = hasEverBackedUp
    ? Math.max(0, Math.floor((nowMs - latestMs) / (24 * 60 * 60 * 1000)))
    : null;

  if (recordCount <= 0) {
    return {
      shouldShow: false,
      hasEverBackedUp,
      daysSinceLastBackup,
      lastBackupAt,
      lastJsonBackupAt,
      lastExcelBackupAt,
      reason: 'empty',
    };
  }

  const snoozeMs = parseIsoMs(snoozedUntil);
  if (snoozeMs > nowMs) {
    return {
      shouldShow: false,
      hasEverBackedUp,
      daysSinceLastBackup,
      lastBackupAt,
      lastJsonBackupAt,
      lastExcelBackupAt,
      reason: 'snoozed',
    };
  }

  if (!hasEverBackedUp) {
    return {
      shouldShow: true,
      hasEverBackedUp: false,
      daysSinceLastBackup: null,
      lastBackupAt: '',
      lastJsonBackupAt,
      lastExcelBackupAt,
      reason: 'never',
    };
  }

  if (nowMs - latestMs >= intervalMs) {
    return {
      shouldShow: true,
      hasEverBackedUp: true,
      daysSinceLastBackup,
      lastBackupAt,
      lastJsonBackupAt,
      lastExcelBackupAt,
      reason: 'stale',
    };
  }

  return {
    shouldShow: false,
    hasEverBackedUp: true,
    daysSinceLastBackup,
    lastBackupAt,
    lastJsonBackupAt,
    lastExcelBackupAt,
    reason: 'recent',
  };
}

function safeReadItem(key: string): string {
  try {
    return window.localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

function safeWriteItem(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or private-browsing errors
  }
}

function emitBackupUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(BACKUP_UPDATED_EVENT));
  }
}

export function readBackupReminderStatus(
  uid: string,
  recordCount: number,
  nowMs: number = Date.now(),
): BackupReminderStatus {
  return evaluateBackupReminder({
    lastJsonBackupAt: safeReadItem(getLastJsonBackupKey(uid)),
    lastExcelBackupAt: safeReadItem(getLastExcelBackupKey(uid)),
    snoozedUntil: safeReadItem(getBackupSnoozeUntilKey(uid)),
    recordCount,
    nowMs,
  });
}

export function recordJsonBackupDownloaded(uid: string, iso: string = new Date().toISOString()): void {
  safeWriteItem(getLastJsonBackupKey(uid), iso);
  safeWriteItem(getBackupSnoozeUntilKey(uid), '');
  emitBackupUpdated();
}

export function recordExcelBackupDownloaded(uid: string, iso: string = new Date().toISOString()): void {
  safeWriteItem(getLastExcelBackupKey(uid), iso);
  safeWriteItem(getBackupSnoozeUntilKey(uid), '');
  emitBackupUpdated();
}

export function snoozeBackupReminder(uid: string, durationMs: number = BACKUP_SNOOZE_MS): void {
  const untilIso = new Date(Date.now() + durationMs).toISOString();
  safeWriteItem(getBackupSnoozeUntilKey(uid), untilIso);
  emitBackupUpdated();
}

export function downloadPortfolioJsonBackup(uid: string, portfolio: LenderPortfolioState): string {
  const text = buildPortableBackupPayload(portfolio);
  const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const safeBiz = (portfolio.lender.businessName || 'Finance-Book')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  a.download = `${safeBiz}-Backup-${getIndiaTodayIso()}.json`;
  a.click();
  URL.revokeObjectURL(url);

  const nowIso = new Date().toISOString();
  recordJsonBackupDownloaded(uid, nowIso);
  return nowIso;
}
