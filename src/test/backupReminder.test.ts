import { describe, expect, it } from 'vitest';
import {
  WEEKLY_BACKUP_INTERVAL_MS,
  evaluateBackupReminder,
} from '../lib/backupReminder.ts';

const NOW_MS = Date.parse('2026-12-30T12:00:00.000Z');
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

describe('evaluateBackupReminder', () => {
  it('hides reminder when portfolio has no records yet', () => {
    const res = evaluateBackupReminder({
      lastJsonBackupAt: '',
      lastExcelBackupAt: '',
      snoozedUntil: '',
      recordCount: 0,
      nowMs: NOW_MS,
    });
    expect(res.shouldShow).toBe(false);
    expect(res.reason).toBe('empty');
  });

  it('shows reminder when user has records and has never backed up', () => {
    const res = evaluateBackupReminder({
      lastJsonBackupAt: '',
      lastExcelBackupAt: '',
      snoozedUntil: '',
      recordCount: 12,
      nowMs: NOW_MS,
    });
    expect(res.shouldShow).toBe(true);
    expect(res.reason).toBe('never');
    expect(res.hasEverBackedUp).toBe(false);
    expect(res.daysSinceLastBackup).toBeNull();
  });

  it('hides reminder when snoozed in the future', () => {
    const res = evaluateBackupReminder({
      lastJsonBackupAt: '',
      lastExcelBackupAt: '',
      snoozedUntil: new Date(NOW_MS + ONE_DAY_MS).toISOString(),
      recordCount: 5,
      nowMs: NOW_MS,
    });
    expect(res.shouldShow).toBe(false);
    expect(res.reason).toBe('snoozed');
  });

  it('hides reminder when either JSON or Excel backup is under 7 days old', () => {
    const threeDaysAgo = new Date(NOW_MS - 3 * ONE_DAY_MS).toISOString();
    const tenDaysAgo = new Date(NOW_MS - 10 * ONE_DAY_MS).toISOString();
    const res = evaluateBackupReminder({
      lastJsonBackupAt: tenDaysAgo,
      lastExcelBackupAt: threeDaysAgo,
      snoozedUntil: '',
      recordCount: 8,
      nowMs: NOW_MS,
    });
    expect(res.shouldShow).toBe(false);
    expect(res.reason).toBe('recent');
    expect(res.daysSinceLastBackup).toBe(3);
    expect(res.lastBackupAt).toBe(threeDaysAgo);
  });

  it('shows reminder again once the latest backup reaches 7+ days old', () => {
    const sevenDaysAgo = new Date(NOW_MS - WEEKLY_BACKUP_INTERVAL_MS).toISOString();
    const res = evaluateBackupReminder({
      lastJsonBackupAt: sevenDaysAgo,
      lastExcelBackupAt: '',
      snoozedUntil: new Date(NOW_MS - 1000).toISOString(),
      recordCount: 8,
      nowMs: NOW_MS,
    });
    expect(res.shouldShow).toBe(true);
    expect(res.reason).toBe('stale');
    expect(res.daysSinceLastBackup).toBe(7);
  });
});
