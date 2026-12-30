import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  X,
  Download,
  Upload,
  History,
  CheckCircle2,
  ShieldCheck,
  RotateCcw,
  Plus,
} from 'lucide-react';
import type { LenderPortfolioState } from '../types/finance.ts';
import { formatIndianDate } from '../lib/financeMath.ts';
import {
  buildPortableBackupPayload,
  cloudRestoreBackupJson,
} from '../lib/cloudStore.ts';

interface LocalSnapshotRecord {
  id: string;
  createdAt: string;
  reason: string;
  loanCount: number;
  collectionCount: number;
  sizeBytes: number;
  payloadJson: string;
}

interface BackupRestoreModalProps {
  uid: string;
  portfolio: LenderPortfolioState;
  onRestored: () => void;
  onClose: () => void;
}

const MAX_LOCAL_SNAPSHOTS = 5;

function getSnapshotsKey(uid: string): string {
  return `rameshwari_cloud_snapshots_${uid}`;
}

function getLastDownloadKey(uid: string): string {
  return `rameshwari_last_backup_download_at_${uid}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatSnapshotTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${formatIndianDate(iso)} · ${d.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  })}`;
}

function readLocalSnapshots(uid: string): LocalSnapshotRecord[] {
  try {
    const raw = window.localStorage.getItem(getSnapshotsKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LocalSnapshotRecord[]) : [];
  } catch {
    return [];
  }
}

function saveLocalSnapshot(
  uid: string,
  portfolio: LenderPortfolioState,
  reason: string,
): LocalSnapshotRecord[] {
  const payloadJson = buildPortableBackupPayload(portfolio);
  const entry: LocalSnapshotRecord = {
    id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toISOString(),
    reason,
    loanCount: portfolio.loans.length,
    collectionCount: portfolio.collections.length,
    sizeBytes: new Blob([payloadJson]).size,
    payloadJson,
  };
  const existing = readLocalSnapshots(uid);
  const next = [entry, ...existing].slice(0, MAX_LOCAL_SNAPSHOTS);
  try {
    window.localStorage.setItem(getSnapshotsKey(uid), JSON.stringify(next));
  } catch {
    // Keep at least the newest snapshot if quota is tight
    try {
      window.localStorage.setItem(getSnapshotsKey(uid), JSON.stringify([entry]));
      return [entry];
    } catch {
      return existing;
    }
  }
  return next;
}

export const BackupRestoreModal: React.FC<BackupRestoreModalProps> = ({
  uid,
  portfolio,
  onRestored,
  onClose,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [snapshots, setSnapshots] = useState<LocalSnapshotRecord[]>([]);
  const [creatingSnapshot, setCreatingSnapshot] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  const [pendingUpload, setPendingUpload] = useState<{
    fileName: string;
    payload: Record<string, unknown>;
    loans: number;
    collections: number;
  } | null>(null);
  const [restoringUpload, setRestoringUpload] = useState(false);

  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null,
  );
  const [lastDownloadAt, setLastDownloadAt] = useState<string>(() => {
    try {
      return window.localStorage.getItem(getLastDownloadKey(uid)) || '';
    } catch {
      return '';
    }
  });

  const loadSnapshots = useCallback(() => {
    setSnapshots(readLocalSnapshots(uid));
  }, [uid]);

  useEffect(() => {
    loadSnapshots();
  }, [loadSnapshots]);

  const handleDownloadBackup = async () => {
    setDownloading(true);
    setFeedback(null);
    try {
      const text = buildPortableBackupPayload(portfolio);
      const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const safeBiz = (portfolio.lender.businessName || 'Finance-Book')
        .replace(/[^a-zA-Z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      a.download = `${safeBiz}-Backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);

      const nowIso = new Date().toISOString();
      setLastDownloadAt(nowIso);
      try {
        window.localStorage.setItem(getLastDownloadKey(uid), nowIso);
      } catch {
        // Ignore storage error
      }
      setFeedback({
        type: 'success',
        text: 'Full backup file downloaded. You can store it in Google Drive or WhatsApp as an offline copy.',
      });
    } catch {
      setFeedback({ type: 'error', text: 'Could not download backup file. Please try again.' });
    } finally {
      setDownloading(false);
    }
  };

  const handleFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFeedback(null);
    setPendingUpload(null);
    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const p = (
        parsed?.portfolio && typeof parsed.portfolio === 'object' ? parsed.portfolio : parsed
      ) as Partial<LenderPortfolioState>;

      if (!p?.lender || !Array.isArray(p.loans) || !Array.isArray(p.collections)) {
        setFeedback({
          type: 'error',
          text: 'This file is not a valid finance book backup JSON file.',
        });
        return;
      }

      setPendingUpload({
        fileName: file.name,
        payload: parsed,
        loans: p.loans.length,
        collections: p.collections.length,
      });
    } catch {
      setFeedback({
        type: 'error',
        text: 'Could not read JSON file. Please select a valid .json backup.',
      });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleConfirmFileRestore = async () => {
    if (!pendingUpload || restoringUpload) return;
    setRestoringUpload(true);
    setFeedback(null);
    try {
      const updatedSnaps = saveLocalSnapshot(uid, portfolio, 'Auto-Backup Before Restore');
      setSnapshots(updatedSnaps);

      const counts = await cloudRestoreBackupJson(uid, pendingUpload.payload);
      setPendingUpload(null);
      onRestored();
      setFeedback({
        type: 'success',
        text: `Restored ${counts.loans} loans and ${counts.collections} EMI receipts to your cloud book. A safety snapshot of your previous data was saved first.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Restore failed.',
      });
    } finally {
      setRestoringUpload(false);
    }
  };

  const handleCreateSnapshot = async () => {
    if (creatingSnapshot) return;
    setCreatingSnapshot(true);
    setFeedback(null);
    try {
      const updated = saveLocalSnapshot(uid, portfolio, 'Manual Office Snapshot');
      setSnapshots(updated);
      setFeedback({ type: 'success', text: 'New local recovery snapshot saved on this device.' });
    } catch {
      setFeedback({ type: 'error', text: 'Could not save snapshot on this device.' });
    } finally {
      setCreatingSnapshot(false);
    }
  };

  const handleRestoreSnapshot = async (snap: LocalSnapshotRecord) => {
    if (restoringId) return;
    setRestoringId(snap.id);
    setFeedback(null);
    try {
      const parsed = JSON.parse(snap.payloadJson) as Record<string, unknown>;
      const updatedSnaps = saveLocalSnapshot(uid, portfolio, 'Auto-Backup Before Snapshot Restore');
      setSnapshots(updatedSnaps);

      const counts = await cloudRestoreBackupJson(uid, parsed);
      onRestored();
      setFeedback({
        type: 'success',
        text: `Restored "${snap.reason}" (${counts.loans} loans, ${counts.collections} receipts) to your cloud book.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not restore snapshot.',
      });
    } finally {
      setRestoringId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="backup-restore-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-start justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <p className="text-xs font-medium text-slate-500">
              {portfolio.lender.businessName} · Cloud Sync &amp; Portable Backup
            </p>
            <h2 id="backup-restore-title" className="mt-1 text-base font-bold text-slate-900">
              Backup &amp; Restore Finance Book
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close backup center"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="overflow-y-auto px-6 py-5 space-y-6">
          {/* Live Book Summary */}
          <div className="grid grid-cols-2 divide-x divide-slate-200 rounded-lg border border-slate-200 bg-slate-50/60">
            <div className="p-3.5">
              <div className="text-[11px] text-slate-500">3W Loans in Cloud</div>
              <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-slate-900">
                {portfolio.loans.length}
              </div>
            </div>
            <div className="p-3.5">
              <div className="text-[11px] text-slate-500">EMI Receipts in Cloud</div>
              <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-slate-900">
                {portfolio.collections.length}
              </div>
            </div>
          </div>

          {feedback && (
            <div
              className={`flex items-start gap-2 rounded-lg border px-4 py-3 text-xs ${
                feedback.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-red-200 bg-red-50 text-red-800'
              }`}
            >
              {feedback.type === 'success' && (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          {/* Portable File Backup & Restore */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="rounded-lg border border-slate-200 p-4 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Download className="h-4 w-4 text-[#0d6e5d]" />
                  Download Full Backup (.json)
                </div>
                <p className="mt-1 text-xs text-slate-600">
                  Saves all 3-wheeler accounts, EMI receipts, cashbook, and firm names
                  into one portable offline copy.
                </p>
                {lastDownloadAt && (
                  <p className="mt-2 font-mono text-[11px] text-emerald-800">
                    Last downloaded: {formatSnapshotTime(lastDownloadAt)}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={handleDownloadBackup}
                disabled={downloading}
                className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg bg-[#0d6e5d] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0a574a] disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                {downloading ? 'Preparing Backup...' : 'Download Full Backup'}
              </button>
            </div>

            <div className="rounded-lg border border-slate-200 p-4 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Upload className="h-4 w-4 text-[#0d6e5d]" />
                  Restore from Backup File
                </div>
                <p className="mt-1 text-xs text-slate-600">
                  Load a previously downloaded <span className="font-mono">.json</span> backup file
                  into your cloud account. Current data is snapshotted locally first.
                </p>
              </div>
              <label className="inline-flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50">
                <Upload className="h-3.5 w-3.5 text-[#0d6e5d]" />
                <span>Choose .json Backup File</span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,application/json"
                  onChange={handleFilePicked}
                  className="sr-only"
                />
              </label>
            </div>
          </div>

          {pendingUpload && (
            <div className="rounded-lg border border-amber-300 bg-amber-50/70 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-amber-950">
                  Ready to restore: <span className="font-mono">{pendingUpload.fileName}</span>
                </div>
                <div className="font-mono text-xs text-amber-900">
                  {pendingUpload.loans} loans · {pendingUpload.collections} receipts
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPendingUpload(null)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmFileRestore}
                  disabled={restoringUpload}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  {restoringUpload ? 'Restoring to Cloud...' : 'Confirm & Restore Data'}
                </button>
              </div>
            </div>
          )}

          {/* Device Recovery Snapshots */}
          <div className="space-y-3 border-t border-slate-100 pt-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <History className="h-4 w-4 text-[#0d6e5d]" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Quick Recovery Snapshots (This Device)
                  </h3>
                  <p className="text-xs text-slate-500">
                    Your live data is synced to the cloud automatically. Keep up to{' '}
                    {MAX_LOCAL_SNAPSHOTS} quick rollback points here before major edits.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCreateSnapshot}
                disabled={creatingSnapshot}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5 text-[#0d6e5d]" />
                {creatingSnapshot ? 'Saving...' : 'Save Snapshot Now'}
              </button>
            </div>

            <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 overflow-hidden">
              {snapshots.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-slate-500">
                  No local snapshots yet. Click &quot;Save Snapshot Now&quot; to create a quick
                  recovery point.
                </div>
              ) : (
                snapshots.map((snap) => (
                  <div
                    key={snap.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50/70"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900">{snap.reason}</div>
                      <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                        {formatSnapshotTime(snap.createdAt)} · {snap.loanCount} loans ·{' '}
                        {snap.collectionCount} receipts ({formatBytes(snap.sizeBytes)})
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRestoreSnapshot(snap)}
                      disabled={restoringId !== null}
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
                    >
                      <RotateCcw className="h-3 w-3 text-[#0d6e5d]" />
                      {restoringId === snap.id ? 'Restoring...' : 'Restore'}
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end border-t border-slate-200 bg-slate-50 px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};

