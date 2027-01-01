import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Upload,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Plus,
  Trash2,
  ArrowRight,
  Eye,
  X,
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
  FileText,
  Sparkles,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import type {
  FuelType,
  LenderPortfolioState,
  RepaymentFrequency,
  VehicleCategory,
} from '../types/finance.ts';
import { calculateLoanQuote, formatINR, normalizeRtoKey } from '../lib/financeMath.ts';
import { compressImageFile, formatFileSize } from '../lib/imageCompress.ts';
import { cloudBulkImportLoans } from '../lib/cloudStore.ts';
import { auth } from '../lib/firebase.ts';

interface RegisterScannerPanelProps {
  uid: string;
  portfolio: LenderPortfolioState;
  firms: string[];
  branchCity: string;
  existingLoanCount: number;
  onBatchSaved: () => void;
  onOpenPortfolio: () => void;
}

interface BatchDefaults {
  firmName: string;
  city: string;
  category: VehicleCategory;
  fuelType: FuelType;
  interestRatePa: number;
  tenureMonths: number;
  frequency: RepaymentFrequency;
  columnHint: string;
}

interface ScannedRow {
  uid: string;
  selected: boolean;
  pageLabel: string;
  registerPageNo: string;
  firmName: string;
  fullName: string;
  mobile: string;
  rtoNumber: string;
  address: string;
  city: string;
  area: string;
  guarantorName: string;
  guarantorMobile: string;
  category: VehicleCategory;
  fuelType: FuelType;
  make: string;
  model: string;
  principalAmount: number;
  downPayment: number;
  emiAmount: number;
  interestRatePa: number;
  tenureMonths: number;
  frequency: RepaymentFrequency;
  emisPaid: number;
  disbursementDate: string;
  nextDueDate: string;
  lateFeeDue: number;
  confidenceNote: string;
  expanded?: boolean;
}

interface ScannedPagePreview {
  id: string;
  label: string;
  fileName: string;
  dataUrl: string;
  isPdf: boolean;
  sizeLabel: string;
  rowCount: number;
  pageNotes: string;
}

const DEFAULTS_STORAGE_KEY = 'rameshwari_register_scanner_defaults_v1';

const VEHICLE_CATEGORIES: VehicleCategory[] = ['Passenger Auto', 'E-Rickshaw', 'Cargo 3-Wheeler'];
const FUEL_TYPES: FuelType[] = ['CNG', 'Electric', 'Diesel', 'LPG', 'Petrol'];
const FREQUENCIES: RepaymentFrequency[] = ['Monthly', 'Weekly'];

function makeRowUid(): string {
  return `scan-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function validateScannedRow(row: ScannedRow): string | null {
  if (row.fullName.trim().length < 2) return 'Enter borrower name';
  const digits = row.mobile.replace(/\D/g, '');
  if (digits.length !== 10) return `Mobile needs 10 digits (${digits.length}/10)`;
  if (!Number.isFinite(row.principalAmount) || row.principalAmount < 5000) {
    return 'Principal must be ₹5,000+';
  }
  if (!Number.isFinite(row.interestRatePa) || row.interestRatePa < 0 || row.interestRatePa > 48) {
    return 'Rate must be 0–48% p.a.';
  }
  if (!Number.isFinite(row.tenureMonths) || row.tenureMonths < 3 || row.tenureMonths > 60) {
    return 'Tenure must be 3–60 mo';
  }
  return null;
}

function computeRowEmi(row: ScannedRow): number {
  if (!Number.isFinite(row.principalAmount) || row.principalAmount < 5000) return 0;
  const safeRate = Math.min(48, Math.max(0, Number(row.interestRatePa) || 0));
  const safeTenure = Math.min(60, Math.max(3, Math.round(Number(row.tenureMonths) || 24)));
  const quote = calculateLoanQuote(
    row.principalAmount + Math.max(0, row.downPayment || 0),
    Math.max(0, row.downPayment || 0),
    safeRate,
    safeTenure,
    row.frequency,
  );
  return quote.emiAmount;
}

export const RegisterScannerPanel: React.FC<RegisterScannerPanelProps> = ({
  uid,
  portfolio,
  firms,
  branchCity,
  existingLoanCount,
  onBatchSaved,
  onOpenPortfolio,
}) => {
  const defaultFirm = firms[0] || 'Rameshwari Financiers';

  const [defaults, setDefaults] = useState<BatchDefaults>(() => {
    const fallback: BatchDefaults = {
      firmName: defaultFirm,
      city: '',
      category: 'Passenger Auto',
      fuelType: 'CNG',
      interestRatePa: 18,
      tenureMonths: 24,
      frequency: 'Monthly',
      columnHint: '',
    };
    try {
      const saved = window.localStorage.getItem(DEFAULTS_STORAGE_KEY);
      if (!saved) return fallback;
      const parsed = JSON.parse(saved) as Partial<BatchDefaults>;
      return {
        firmName: parsed.firmName && firms.includes(parsed.firmName) ? parsed.firmName : defaultFirm,
        city: typeof parsed.city === 'string' ? parsed.city : fallback.city,
        category: VEHICLE_CATEGORIES.includes(parsed.category as VehicleCategory)
          ? (parsed.category as VehicleCategory)
          : fallback.category,
        fuelType: FUEL_TYPES.includes(parsed.fuelType as FuelType)
          ? (parsed.fuelType as FuelType)
          : fallback.fuelType,
        interestRatePa:
          Number.isFinite(Number(parsed.interestRatePa)) && Number(parsed.interestRatePa) >= 1
            ? Number(parsed.interestRatePa)
            : fallback.interestRatePa,
        tenureMonths:
          Number.isFinite(Number(parsed.tenureMonths)) && Number(parsed.tenureMonths) >= 3
            ? Math.round(Number(parsed.tenureMonths))
            : fallback.tenureMonths,
        frequency: FREQUENCIES.includes(parsed.frequency as RepaymentFrequency)
          ? (parsed.frequency as RepaymentFrequency)
          : fallback.frequency,
        columnHint: typeof parsed.columnHint === 'string' ? parsed.columnHint : '',
      };
    } catch {
      return fallback;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(DEFAULTS_STORAGE_KEY, JSON.stringify(defaults));
    } catch {
      // Ignore storage errors
    }
  }, [defaults]);

  const [showDefaults, setShowDefaults] = useState(true);
  const [appendMode, setAppendMode] = useState(true);
  const [dragOver, setDragOver] = useState(false);

  const [scanning, setScanning] = useState(false);
  const [scanStageText, setScanStageText] = useState('');
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const [pages, setPages] = useState<ScannedPagePreview[]>([]);
  const [zoomPage, setZoomPage] = useState<ScannedPagePreview | null>(null);

  const [rows, setRows] = useState<ScannedRow[]>([]);
  const [filterMode, setFilterMode] = useState<'all' | 'attention'>('all');

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [sessionSavedCount, setSessionSavedCount] = useState(0);
  const [lastSavedBatchCount, setLastSavedBatchCount] = useState<number | null>(null);
  const [lastScanNotice, setLastScanNotice] = useState<{
    count: number;
    pageLabel: string;
    folioNo: string;
  } | null>(null);
  const reviewRef = useRef<HTMLElement | null>(null);
  const scanAbortRef = useRef<AbortController | null>(null);
  const timeoutTriggeredRef = useRef(false);
  const userCancelledRef = useRef(false);

  useEffect(() => {
    if (!scanning) {
      setElapsedSeconds(0);
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - started) / 1000));
    }, 500);
    return () => window.clearInterval(timer);
  }, [scanning]);

  useEffect(() => {
    return () => {
      scanAbortRef.current?.abort();
    };
  }, []);

  const handleCancelScan = () => {
    userCancelledRef.current = true;
    scanAbortRef.current?.abort();
  };

  const handleScanFile = async (file: File) => {
    scanAbortRef.current?.abort();
    const controller = new AbortController();
    scanAbortRef.current = controller;
    userCancelledRef.current = false;
    timeoutTriggeredRef.current = false;

    setScanning(true);
    setScanError(null);
    setScanNotice(null);
    setSaveError(null);
    setLastSavedBatchCount(null);
    setLastScanNotice(null);
    setElapsedSeconds(0);
    setScanStageText('Optimizing photo for fast mobile upload...');

    const timeoutId = window.setTimeout(() => {
      timeoutTriggeredRef.current = true;
      controller.abort();
    }, 30_000);

    try {
      const prepared = await compressImageFile(file, {
        maxDimension: 1400,
        jpegQuality: 0.76,
        maxCompressedBytes: 650_000,
      });

      if (controller.signal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      const compactSize = formatFileSize(prepared.compressedBytes);
      setScanStageText(`Uploading photo (${compactSize}) & reading details...`);

      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        throw new Error('Please sign in with Google before scanning a register page.');
      }

      const res = await fetch('/api/loans/scan-register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          dataUrl: prepared.dataUrl,
          defaults: {
            firmName: defaults.firmName,
            city: defaults.city,
            category: defaults.category,
            fuelType: defaults.fuelType,
            interestRatePa: defaults.interestRatePa,
            tenureMonths: defaults.tenureMonths,
            frequency: defaults.frequency,
          },
          columnHint: defaults.columnHint,
        }),
      });

      const rawText = await res.text();
      let data: { error?: string; rows?: Record<string, unknown>[]; pageNotes?: string } = {};
      try {
        data = rawText ? (JSON.parse(rawText) as typeof data) : {};
      } catch {
        throw new Error(
          res.ok
            ? 'Scanner returned an unreadable response. Please retry.'
            : `Scanner service temporarily unavailable (HTTP ${res.status}). Please retry in a moment.`,
        );
      }
      if (!res.ok) {
        throw new Error(data.error || 'Could not scan this register page.');
      }

      const nextPageNumber = appendMode ? pages.length + 1 : 1;
      const pageLabel = `Page ${nextPageNumber}`;
      const rawRows = Array.isArray(data.rows) ? data.rows : [];

      const extracted: ScannedRow[] = rawRows.map((item: Record<string, unknown>) => ({
        uid: makeRowUid(),
        selected: true,
        pageLabel,
        registerPageNo: String(item.registerPageNo || ''),
        firmName: String(item.firmName || defaults.firmName),
        fullName: String(item.fullName || ''),
        mobile: String(item.mobile || ''),
        rtoNumber: normalizeRtoKey(String(item.rtoNumber || '')),
        address: String(item.address || ''),
        city: String(item.city || defaults.city),
        area: String(item.area || ''),
        guarantorName: String(item.guarantorName || ''),
        guarantorMobile: String(item.guarantorMobile || ''),
        category: VEHICLE_CATEGORIES.includes(item.category as VehicleCategory)
          ? (item.category as VehicleCategory)
          : defaults.category,
        fuelType: FUEL_TYPES.includes(item.fuelType as FuelType)
          ? (item.fuelType as FuelType)
          : defaults.fuelType,
        make: String(item.make || ''),
        model: String(item.model || ''),
        principalAmount: Number(item.principalAmount) || 0,
        downPayment: Number(item.downPayment) || 0,
        emiAmount: Number(item.emiAmount) || 0,
        interestRatePa:
          item.interestRatePa !== undefined &&
          item.interestRatePa !== null &&
          Number.isFinite(Number(item.interestRatePa)) &&
          Number(item.interestRatePa) >= 0
            ? Number(item.interestRatePa)
            : defaults.interestRatePa,
        tenureMonths: Number(item.tenureMonths) || defaults.tenureMonths,
        frequency: FREQUENCIES.includes(item.frequency as RepaymentFrequency)
          ? (item.frequency as RepaymentFrequency)
          : defaults.frequency,
        emisPaid: Number(item.emisPaid) || 0,
        disbursementDate: String(item.disbursementDate || ''),
        nextDueDate: String(item.nextDueDate || ''),
        lateFeeDue: Number(item.lateFeeDue) || 0,
        confidenceNote: String(item.confidenceNote || ''),
        expanded: false,
      }));

      const preview: ScannedPagePreview = {
        id: makeRowUid(),
        label: pageLabel,
        fileName: file.name || `${pageLabel}.jpg`,
        dataUrl: prepared.dataUrl,
        isPdf: prepared.isPdf,
        sizeLabel: formatFileSize(prepared.compressedBytes),
        rowCount: extracted.length,
        pageNotes: String(data.pageNotes || ''),
      };

      if (appendMode) {
        setPages((prev) => [preview, ...prev]);
        setRows((prev) => [...prev, ...extracted]);
      } else {
        setPages([preview]);
        setRows(extracted);
      }

      if (extracted.length === 0) {
        setScanError(
          'No customer loan rows were found on this page. Try a closer, well-lit photo or add a short Column Hint above.',
        );
      } else {
        setShowDefaults(false);
        setLastScanNotice({
          count: extracted.length,
          pageLabel,
          folioNo: extracted.length === 1 ? extracted[0].registerPageNo : '',
        });
        window.setTimeout(() => {
          reviewRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 120);
      }
    } catch (err) {
      if (userCancelledRef.current) {
        setScanNotice('Scan cancelled. You can upload another photo whenever ready.');
      } else if (timeoutTriggeredRef.current) {
        setScanError(
          'Scanning timed out after 30 seconds on this connection. Please check your mobile signal and try again.',
        );
      } else if (err instanceof Error && err.name === 'AbortError') {
        setScanNotice('Scan stopped. You can retry whenever ready.');
      } else {
        setScanError(
          err instanceof Error
            ? err.message
            : 'Failed to scan this register page. Please try another photo.',
        );
      }
    } finally {
      window.clearTimeout(timeoutId);
      if (scanAbortRef.current === controller) {
        scanAbortRef.current = null;
      }
      setScanning(false);
      setScanStageText('');
    }
  };

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) {
      handleScanFile(file);
    }
  };

  const updateRow = <K extends keyof ScannedRow>(uid: string, field: K, value: ScannedRow[K]) => {
    setRows((prev) => prev.map((r) => (r.uid === uid ? { ...r, [field]: value } : r)));
  };

  const removeRow = (uid: string) => {
    setRows((prev) => prev.filter((r) => r.uid !== uid));
  };

  const addBlankRow = () => {
    setRows((prev) => [
      ...prev,
      {
        uid: makeRowUid(),
        selected: true,
        pageLabel: 'Manual',
        registerPageNo: '',
        firmName: defaults.firmName,
        fullName: '',
        mobile: '',
        rtoNumber: '',
        address: '',
        city: defaults.city,
        area: '',
        guarantorName: '',
        guarantorMobile: '',
        category: defaults.category,
        fuelType: defaults.fuelType,
        make: '',
        model: '',
        principalAmount: 0,
        downPayment: 0,
        emiAmount: 0,
        interestRatePa: defaults.interestRatePa,
        tenureMonths: defaults.tenureMonths,
        frequency: defaults.frequency,
        emisPaid: 0,
        disbursementDate: '',
        nextDueDate: '',
        lateFeeDue: 0,
        confidenceNote: '',
        expanded: false,
      },
    ]);
  };

  const applyDefaultsToBlankCells = () => {
    setRows((prev) =>
      prev.map((r) => ({
        ...r,
        firmName: r.firmName.trim() ? r.firmName : defaults.firmName,
        city: r.city.trim() ? r.city : defaults.city,
        interestRatePa: r.interestRatePa > 0 ? r.interestRatePa : defaults.interestRatePa,
        tenureMonths: r.tenureMonths >= 3 ? r.tenureMonths : defaults.tenureMonths,
      })),
    );
  };

  const rowStatuses = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const r of rows) {
      map.set(r.uid, validateScannedRow(r));
    }
    return map;
  }, [rows]);

  const summary = useMemo(() => {
    let validSelected = 0;
    let invalidSelected = 0;
    let flaggedCount = 0;
    let totalPrincipal = 0;

    for (const r of rows) {
      const err = rowStatuses.get(r.uid);
      if (err || r.confidenceNote) flaggedCount++;
      if (r.selected) {
        if (!err) {
          validSelected++;
          totalPrincipal += r.principalAmount;
        } else {
          invalidSelected++;
        }
      }
    }

    return {
      total: rows.length,
      validSelected,
      invalidSelected,
      flaggedCount,
      totalPrincipal,
    };
  }, [rows, rowStatuses]);

  const visibleRows = useMemo(() => {
    if (filterMode === 'all') return rows;
    return rows.filter((r) => Boolean(rowStatuses.get(r.uid)) || Boolean(r.confidenceNote));
  }, [rows, rowStatuses, filterMode]);

  const allSelected = rows.length > 0 && rows.every((r) => r.selected);

  const toggleSelectAll = () => {
    const next = !allSelected;
    setRows((prev) => prev.map((r) => ({ ...r, selected: next })));
  };

  const handleSaveBatch = async () => {
    const readyRows = rows.filter((r) => r.selected && !rowStatuses.get(r.uid));
    if (readyRows.length === 0) return;

    setSaving(true);
    setSaveError(null);
    setLastSavedBatchCount(null);

    try {
      const payloadLoans = readyRows.map((r) => ({
        registerPageNo: r.registerPageNo.trim(),
        firmName: r.firmName.trim() || defaults.firmName,
        fullName: r.fullName.trim(),
        mobile: r.mobile.replace(/\D/g, '').slice(-10),
        address: r.address.trim(),
        city: r.city.trim() || defaults.city.trim(),
        area: r.area.trim(),
        fieldAgent: 'Srikanth Dhoot',
        guarantorName: r.guarantorName.trim(),
        guarantorMobile: r.guarantorMobile.replace(/\D/g, '').slice(-10),
        category: r.category,
        fuelType: r.fuelType,
        make: r.make.trim(),
        model: r.model.trim(),
        rtoNumber: normalizeRtoKey(r.rtoNumber),
        principalAmount: r.principalAmount,
        downPayment: Math.max(0, r.downPayment || 0),
        interestRatePa: r.interestRatePa,
        tenureMonths: r.tenureMonths,
        frequency: r.frequency,
        emisPaid: Math.max(0, Math.round(r.emisPaid || 0)),
        disbursementDate: r.disbursementDate || undefined,
        nextDueDate: r.nextDueDate || undefined,
        lateFeeDue: Math.max(0, r.lateFeeDue || 0),
      }));

      const data = await cloudBulkImportLoans(uid, portfolio, {
        loans: payloadLoans,
        replaceExisting: false,
        syncFirmsFromFile: false,
      });

      const savedUids = new Set(readyRows.map((r) => r.uid));
      const imported = Number(data.importedCount ?? readyRows.length);

      setRows((prev) => prev.filter((r) => !savedUids.has(r.uid)));
      setSessionSavedCount((prev) => prev + imported);
      setLastSavedBatchCount(imported);
      setLastScanNotice(null);
      onBatchSaved();
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : 'Failed to save scanned rows. Please retry.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Session Progress & Saved Confirmation Banner */}
      {(sessionSavedCount > 0 || existingLoanCount > 0) && (
        <section className="rounded-2xl sm:rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 sm:p-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-5 w-5 text-emerald-700 shrink-0" />
              <div>
                <div className="text-sm font-bold text-slate-900">
                  {lastSavedBatchCount
                    ? `Saved ${lastSavedBatchCount} customer${lastSavedBatchCount === 1 ? '' : 's'} to your book!`
                    : `Portfolio Progress: ${existingLoanCount} customer${existingLoanCount === 1 ? '' : 's'} saved`}
                </div>
                <p className="mt-0.5 text-xs text-slate-600">
                  {sessionSavedCount > 0 && (
                    <span className="font-mono font-semibold text-emerald-800">
                      +{sessionSavedCount} added in this scanning session ·{' '}
                    </span>
                  )}
                  Total in book:{' '}
                  <span className="font-mono font-semibold tabular-nums text-slate-900">
                    {existingLoanCount}
                  </span>{' '}
                  accounts. Snap the next register page whenever you are ready.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onOpenPortfolio}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl sm:rounded-lg bg-[#0d6e5d] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0a574a] whitespace-nowrap shrink-0"
            >
              Open Loan Portfolio
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </section>
      )}

      {/* Sticky Batch Defaults (Pre-fills missing columns on handwritten pages) */}
      <section className="rounded-2xl sm:rounded-xl border border-slate-200 bg-white overflow-hidden">
        <button
          type="button"
          onClick={() => setShowDefaults((v) => !v)}
          className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left hover:bg-slate-50/70 transition-colors"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <SlidersHorizontal className="h-4 w-4 text-[#0d6e5d] shrink-0" />
            <div className="min-w-0">
              <span className="text-xs font-semibold text-slate-900">
                Page Defaults (Auto-filled when not written on paper)
              </span>
              <div className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                {defaults.firmName} · {defaults.interestRatePa}% p.a. · {defaults.tenureMonths} mo ·{' '}
                {defaults.category} ({defaults.fuelType})
              </div>
            </div>
          </div>
          {showDefaults ? (
            <ChevronUp className="h-4 w-4 text-slate-400 shrink-0" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" />
          )}
        </button>

        {showDefaults && (
          <div className="border-t border-slate-100 px-5 py-4 space-y-3.5 bg-slate-50/40">
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
              <label className="col-span-2 sm:col-span-2 block">
                <span className="text-[11px] font-medium text-slate-600">Default Firm</span>
                <select
                  value={defaults.firmName}
                  onChange={(e) => setDefaults((d) => ({ ...d, firmName: e.target.value }))}
                  className="mt-1 w-full min-h-[38px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                >
                  {firms.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">Default City</span>
                <input
                  type="text"
                  value={defaults.city}
                  onChange={(e) => setDefaults((d) => ({ ...d, city: e.target.value }))}
                  placeholder="e.g. Pune"
                  className="mt-1 w-full min-h-[38px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">Rate (% p.a.)</span>
                <input
                  type="number"
                  min={0}
                  max={48}
                  step="any"
                  value={defaults.interestRatePa}
                  onChange={(e) =>
                    setDefaults((d) => ({
                      ...d,
                      interestRatePa: Math.max(0, Math.min(48, Number(e.target.value) || 0)),
                    }))
                  }
                  className="mt-1 w-full min-h-[38px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">Tenure (Mo)</span>
                <input
                  type="number"
                  min={3}
                  max={60}
                  value={defaults.tenureMonths}
                  onChange={(e) =>
                    setDefaults((d) => ({
                      ...d,
                      tenureMonths: Math.max(3, Math.min(60, Number(e.target.value) || 24)),
                    }))
                  }
                  className="mt-1 w-full min-h-[38px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">Vehicle Type</span>
                <select
                  value={defaults.category}
                  onChange={(e) =>
                    setDefaults((d) => ({ ...d, category: e.target.value as VehicleCategory }))
                  }
                  className="mt-1 w-full min-h-[38px] rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                >
                  {VEHICLE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="text-[11px] font-medium text-slate-600">Fuel</span>
                <select
                  value={defaults.fuelType}
                  onChange={(e) =>
                    setDefaults((d) => ({ ...d, fuelType: e.target.value as FuelType }))
                  }
                  className="mt-1 w-full min-h-[38px] rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                >
                  {FUEL_TYPES.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-end gap-3">
              <label className="flex-1 block">
                <span className="text-[11px] font-medium text-slate-600">
                  Optional Column Hint (helps with custom handwritten registers)
                </span>
                <input
                  type="text"
                  value={defaults.columnHint}
                  onChange={(e) => setDefaults((d) => ({ ...d, columnHint: e.target.value }))}
                  placeholder="e.g. Name, Mobile, Auto No, Loan Amt, Monthly Rate %, EMIs Paid"
                  className="mt-1 w-full min-h-[38px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0d6e5d] focus:outline-none"
                />
              </label>

              {rows.length > 0 && (
                <button
                  type="button"
                  onClick={applyDefaultsToBlankCells}
                  className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="h-3.5 w-3.5 text-[#0d6e5d]" />
                  Fill Blank Cells
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Camera / Upload Register Page Dropzone */}
      <section className="rounded-2xl sm:rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-4">
          <div>
            <div className="flex items-center gap-1.5 font-mono text-xs font-semibold text-[#0d6e5d]">
              <Sparkles className="h-3.5 w-3.5" />
              PHOTO-TO-TABLE REGISTER SCANNER
            </div>
            <h2 className="mt-1 text-base font-semibold text-slate-900">
              Snap or Upload a Paper Register Page
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Reads handwritten or printed registers (English, Hindi, Marathi, Telugu, Gujarati) into an editable table. Snap 15–25 rows per page, check highlighted digits, and save in one tap.
            </p>
          </div>

          {rows.length > 0 && (
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer shrink-0 select-none">
              <input
                type="checkbox"
                checked={appendMode}
                onChange={(e) => setAppendMode(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-[#0d6e5d] focus:ring-[#0d6e5d]"
              />
              Append next page to table
            </label>
          )}
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!scanning) setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            if (scanning) return;
            const file = e.dataTransfer.files?.[0];
            if (file) handleScanFile(file);
          }}
          className={`rounded-xl border-2 border-dashed p-6 sm:p-7 text-center transition-colors ${
            dragOver
              ? 'border-[#0d6e5d] bg-emerald-50/50'
              : 'border-slate-300 bg-slate-50/50 hover:border-slate-400'
          }`}
        >
          {scanning ? (
            <div className="py-4 flex flex-col items-center justify-center">
              <Loader2 className="h-8 w-8 animate-spin text-[#0d6e5d]" />
              <div className="mt-3 flex items-center gap-2 text-sm font-semibold text-slate-900">
                <span>Scanning Paper Register Page...</span>
                <span className="font-mono text-xs font-semibold tabular-nums text-[#0d6e5d]">
                  {elapsedSeconds}s
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-500">{scanStageText}</p>
              {elapsedSeconds >= 10 && (
                <p className="mt-2 max-w-sm text-[11px] text-amber-800">
                  Taking longer than usual on this mobile connection — you can wait a moment or tap Cancel to retry.
                </p>
              )}
              <button
                type="button"
                onClick={handleCancelScan}
                className="mt-4 inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <X className="h-3.5 w-3.5" />
                Cancel Scan
              </button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-center gap-3">
                <label className="inline-flex min-h-[46px] cursor-pointer items-center justify-center gap-2 rounded-xl sm:rounded-lg bg-[#0d6e5d] px-5 py-2.5 text-xs sm:text-sm font-semibold text-white transition-colors hover:bg-[#0a574a] active:scale-[0.98] whitespace-nowrap">
                  <Camera className="h-4 w-4" />
                  <span>{rows.length > 0 ? 'Snap Next Page (Camera)' : 'Snap Register Page'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={handleFileInput}
                    className="sr-only"
                  />
                </label>

                <label className="inline-flex min-h-[46px] cursor-pointer items-center justify-center gap-2 rounded-xl sm:rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-xs sm:text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-50 active:scale-[0.98] whitespace-nowrap">
                  <Upload className="h-4 w-4 text-[#0d6e5d]" />
                  <span>Choose Photo / PDF</span>
                  <input
                    type="file"
                    accept="image/*,application/pdf,.pdf"
                    onChange={handleFileInput}
                    className="sr-only"
                  />
                </label>
              </div>

              <p className="mt-3 text-[11px] text-slate-500">
                Tip: Hold the phone flat above the page in bright daylight. Supports JPG, PNG, WebP, or scanned PDF (auto-optimized for fast mobile upload).
              </p>
            </>
          )}
        </div>

        {scanNotice && !scanError && (
          <div className="mt-4 flex items-center justify-between gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
            <span>{scanNotice}</span>
            <button
              type="button"
              onClick={() => setScanNotice(null)}
              aria-label="Dismiss notice"
              className="rounded p-0.5 text-slate-400 hover:text-slate-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {scanError && (
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            <span>{scanError}</span>
          </div>
        )}

        {lastScanNotice && rows.length > 0 && (
          <div className="mt-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3.5">
            <div className="flex items-start gap-2.5 text-xs text-emerald-950">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
              <div>
                <div className="font-bold">
                  Extracted {lastScanNotice.count} customer{lastScanNotice.count === 1 ? '' : 's'}
                  {lastScanNotice.folioNo ? ` (Folio #${lastScanNotice.folioNo})` : ''} — not saved yet
                </div>
                <p className="mt-0.5 text-emerald-800">
                  Review the digits below, then tap Save to create the loan
                  {lastScanNotice.count === 1 ? '' : 's'} in your book.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={saving || summary.validSelected === 0}
              onClick={handleSaveBatch}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-[#0d6e5d] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0a574a] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {saving ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Save {summary.validSelected} Customer{summary.validSelected === 1 ? '' : 's'} to Book
                </>
              )}
            </button>
          </div>
        )}

        {/* Scanned Pages Strip (Click to Zoom & Cross-Check Handwriting) */}
        {pages.length > 0 && (
          <div className="mt-4 border-t border-slate-100 pt-4">
            <div className="text-[11px] font-medium text-slate-500 mb-2">
              Scanned Pages ({pages.length}) — tap any page to zoom &amp; cross-check digits
            </div>
            <div className="flex flex-wrap gap-2.5">
              {pages.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setZoomPage(p)}
                  className="group flex items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-2 pr-3 text-left transition-colors hover:border-[#0d6e5d] hover:bg-emerald-50/40"
                >
                  {p.isPdf ? (
                    <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-red-50 border border-red-100 text-red-700 shrink-0">
                      <FileText className="h-5 w-5" />
                    </div>
                  ) : (
                    <img
                      src={p.dataUrl}
                      alt={p.label}
                      className="h-11 w-11 rounded-lg object-cover border border-slate-200 shrink-0"
                    />
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                      <span>{p.label}</span>
                      <span className="font-mono text-[11px] text-[#0d6e5d]">
                        · {p.rowCount} rows
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-500">
                      <Eye className="h-3 w-3 text-slate-400 group-hover:text-[#0d6e5d]" />
                      <span className="truncate max-w-[180px]">
                        {p.pageNotes || `View original (${p.sizeLabel})`}
                      </span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Inline Editable Review Grid */}
      {rows.length > 0 && (
        <section
          ref={reviewRef}
          className="scroll-mt-4 rounded-2xl sm:rounded-xl border border-slate-200 bg-white overflow-hidden"
        >
          {/* Review Toolbar */}
          <div className="flex flex-col gap-3 border-b border-slate-200 bg-slate-50/70 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                Review &amp; Fix Extracted Customers
              </h2>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                <span>
                  <strong className="font-mono tabular-nums text-emerald-800">
                    {summary.validSelected}
                  </strong>{' '}
                  ready to save
                </span>
                {summary.invalidSelected > 0 && (
                  <span className="text-red-700 font-medium">
                    <strong className="font-mono tabular-nums">{summary.invalidSelected}</strong>{' '}
                    need quick fix
                  </span>
                )}
                {summary.totalPrincipal > 0 && (
                  <span>
                    Principal:{' '}
                    <strong className="font-mono tabular-nums text-slate-900">
                      {formatINR(summary.totalPrincipal)}
                    </strong>
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {summary.flaggedCount > 0 && (
                <div className="flex items-center rounded-lg bg-slate-200/70 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setFilterMode('all')}
                    className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                      filterMode === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    All ({rows.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterMode('attention')}
                    className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                      filterMode === 'attention'
                        ? 'bg-white text-amber-800 shadow-xs'
                        : 'text-slate-600'
                    }`}
                  >
                    Needs Check ({summary.flaggedCount})
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={addBlankRow}
                className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5 text-[#0d6e5d]" />
                Add Row
              </button>

              <button
                type="button"
                onClick={() => {
                  setRows([]);
                  setPages([]);
                  setSaveError(null);
                }}
                className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-red-50 hover:text-red-700 whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear
              </button>
            </div>
          </div>

          {saveError && (
            <div className="mx-5 mt-4 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <span>{saveError}</span>
            </div>
          )}

          {/* Mobile Card-Form List */}
          <div className="divide-y divide-slate-200 lg:hidden">
            {visibleRows.map((row, idx) => {
              const rowErr = rowStatuses.get(row.uid);
              const liveEmi = computeRowEmi(row);
              return (
                <div
                  key={row.uid}
                  className={`p-4 space-y-3 ${
                    rowErr ? 'bg-red-50/35' : row.confidenceNote ? 'bg-amber-50/35' : 'bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                      <input
                        type="checkbox"
                        checked={row.selected}
                        onChange={(e) => updateRow(row.uid, 'selected', e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-[#0d6e5d] focus:ring-[#0d6e5d]"
                      />
                      <span className="font-mono text-slate-500">#{idx + 1}</span>
                      <span className="text-[11px] font-medium text-slate-500">
                        {row.registerPageNo ? `Folio ${row.registerPageNo}` : row.pageLabel}
                      </span>
                    </label>
                    <div className="flex items-center gap-2">
                      {liveEmi > 0 && (
                        <span className="font-mono text-xs font-semibold tabular-nums text-[#0d6e5d]">
                          EMI {formatINR(liveEmi)}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => removeRow(row.uid)}
                        aria-label="Remove row"
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {(rowErr || row.confidenceNote) && (
                    <div className="space-y-1">
                      {rowErr && (
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-red-700">
                          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                          <span>{rowErr}</span>
                        </div>
                      )}
                      {row.confidenceNote && (
                        <div className="flex items-center gap-1.5 text-[11px] font-medium text-amber-800">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          <span>Check scan: {row.confidenceNote}</span>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="col-span-2 block">
                      <span className="text-[11px] text-slate-500">Borrower Name *</span>
                      <input
                        type="text"
                        value={row.fullName}
                        onChange={(e) => updateRow(row.uid, 'fullName', e.target.value)}
                        placeholder="Full name"
                        className="mt-0.5 w-full min-h-[38px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[11px] text-slate-500">10-Digit Mobile *</span>
                      <input
                        type="tel"
                        value={row.mobile}
                        onChange={(e) =>
                          updateRow(
                            row.uid,
                            'mobile',
                            e.target.value.replace(/\D/g, '').slice(0, 10),
                          )
                        }
                        placeholder="98XXXXXXXX"
                        className="mt-0.5 w-full min-h-[38px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[11px] text-slate-500">RTO / Auto No</span>
                      <input
                        type="text"
                        value={row.rtoNumber}
                        onChange={(e) =>
                          updateRow(row.uid, 'rtoNumber', normalizeRtoKey(e.target.value))
                        }
                        placeholder="MH12RT1234"
                        className="mt-0.5 w-full min-h-[38px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[11px] text-slate-500">Loan Principal (₹) *</span>
                      <input
                        type="number"
                        min={0}
                        step={500}
                        value={row.principalAmount || ''}
                        onChange={(e) =>
                          updateRow(row.uid, 'principalAmount', Number(e.target.value) || 0)
                        }
                        placeholder="150000"
                        className="mt-0.5 w-full min-h-[38px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[11px] text-slate-500">EMIs Paid</span>
                      <input
                        type="number"
                        min={0}
                        max={200}
                        value={row.emisPaid}
                        onChange={(e) =>
                          updateRow(row.uid, 'emisPaid', Math.max(0, Number(e.target.value) || 0))
                        }
                        className="mt-0.5 w-full min-h-[38px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[11px] text-slate-500">Rate (% p.a.)</span>
                      <input
                        type="number"
                        min={0}
                        max={48}
                        step="any"
                        value={row.interestRatePa}
                        onChange={(e) =>
                          updateRow(row.uid, 'interestRatePa', Number(e.target.value) || 0)
                        }
                        className="mt-0.5 w-full min-h-[38px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[11px] text-slate-500">Tenure (Mo)</span>
                      <input
                        type="number"
                        min={3}
                        max={60}
                        value={row.tenureMonths}
                        onChange={(e) =>
                          updateRow(row.uid, 'tenureMonths', Number(e.target.value) || 0)
                        }
                        className="mt-0.5 w-full min-h-[38px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                      />
                    </label>
                  </div>

                  <button
                    type="button"
                    onClick={() => updateRow(row.uid, 'expanded', !row.expanded)}
                    className="text-[11px] font-medium text-[#0d6e5d] hover:underline"
                  >
                    {row.expanded
                      ? 'Hide firm, dates, city & guarantor'
                      : 'Edit firm, dates, city & guarantor'}
                  </button>

                  {row.expanded && (
                    <div className="grid grid-cols-2 gap-2.5 border-t border-slate-100 pt-2.5">
                      <label className="col-span-2 block">
                        <span className="text-[11px] text-slate-500">Lending Firm</span>
                        <select
                          value={row.firmName}
                          onChange={(e) => updateRow(row.uid, 'firmName', e.target.value)}
                          className="mt-0.5 w-full min-h-[36px] rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900"
                        >
                          {firms.map((f) => (
                            <option key={f} value={f}>
                              {f}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="block">
                        <span className="text-[11px] text-slate-500">Disbursed Date</span>
                        <input
                          type="date"
                          value={row.disbursementDate}
                          onChange={(e) => updateRow(row.uid, 'disbursementDate', e.target.value)}
                          className="mt-0.5 w-full min-h-[36px] rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono text-xs text-slate-900"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] text-slate-500">Next Due Date</span>
                        <input
                          type="date"
                          value={row.nextDueDate}
                          onChange={(e) => updateRow(row.uid, 'nextDueDate', e.target.value)}
                          className="mt-0.5 w-full min-h-[36px] rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono text-xs text-slate-900"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] text-slate-500">Folio / Page No</span>
                        <input
                          type="text"
                          value={row.registerPageNo}
                          onChange={(e) => updateRow(row.uid, 'registerPageNo', e.target.value)}
                          placeholder="e.g. 102"
                          className="mt-0.5 w-full min-h-[36px] rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono text-xs text-slate-900"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] text-slate-500">City</span>
                        <input
                          type="text"
                          value={row.city}
                          onChange={(e) => updateRow(row.uid, 'city', e.target.value)}
                          className="mt-0.5 w-full min-h-[36px] rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900"
                        />
                      </label>
                      <label className="col-span-2 block">
                        <span className="text-[11px] text-slate-500">Address</span>
                        <input
                          type="text"
                          value={row.address}
                          onChange={(e) => updateRow(row.uid, 'address', e.target.value)}
                          placeholder="Door No, Street, S/O"
                          className="mt-0.5 w-full min-h-[36px] rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900"
                        />
                      </label>
                      <label className="col-span-2 block">
                        <span className="text-[11px] text-slate-500">Area / Stand</span>
                        <input
                          type="text"
                          value={row.area}
                          onChange={(e) => updateRow(row.uid, 'area', e.target.value)}
                          className="mt-0.5 w-full min-h-[36px] rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] text-slate-500">Guarantor Name</span>
                        <input
                          type="text"
                          value={row.guarantorName}
                          onChange={(e) => updateRow(row.uid, 'guarantorName', e.target.value)}
                          className="mt-0.5 w-full min-h-[36px] rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] text-slate-500">Guarantor Mobile</span>
                        <input
                          type="tel"
                          value={row.guarantorMobile}
                          onChange={(e) =>
                            updateRow(
                              row.uid,
                              'guarantorMobile',
                              e.target.value.replace(/\D/g, '').slice(0, 10),
                            )
                          }
                          className="mt-0.5 w-full min-h-[36px] rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono text-xs text-slate-900"
                        />
                      </label>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Desktop Inline Editable Spreadsheet Table */}
          <div className="hidden lg:block overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 pl-4 pr-2 w-8">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={toggleSelectAll}
                      aria-label="Select all rows"
                      className="h-4 w-4 rounded border-slate-300 text-[#0d6e5d] focus:ring-[#0d6e5d]"
                    />
                  </th>
                  <th className="px-2 py-2.5 w-10">#</th>
                  <th className="px-2 py-2.5 min-w-[160px]">Borrower Name *</th>
                  <th className="px-2 py-2.5 w-[124px]">Mobile (10d) *</th>
                  <th className="px-2 py-2.5 w-[128px]">RTO / Auto No</th>
                  <th className="px-2 py-2.5 w-[114px]">Principal (₹) *</th>
                  <th className="px-2 py-2.5 w-[72px]">Rate %</th>
                  <th className="px-2 py-2.5 w-[68px]">Tenure</th>
                  <th className="px-2 py-2.5 w-[66px]">Paid</th>
                  <th className="px-2 py-2.5 w-[96px] text-right">Live EMI</th>
                  <th className="px-2 py-2.5 min-w-[130px]">Firm</th>
                  <th className="py-2.5 pl-2 pr-4 w-[72px] text-right">Row</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleRows.map((row, idx) => {
                  const rowErr = rowStatuses.get(row.uid);
                  const liveEmi = computeRowEmi(row);
                  return (
                    <React.Fragment key={row.uid}>
                      <tr
                        className={`align-top transition-colors ${
                          rowErr
                            ? 'bg-red-50/40'
                            : row.confidenceNote
                              ? 'bg-amber-50/35'
                              : 'hover:bg-slate-50/70'
                        }`}
                      >
                        <td className="py-2.5 pl-4 pr-2 pt-3.5">
                          <input
                            type="checkbox"
                            checked={row.selected}
                            onChange={(e) => updateRow(row.uid, 'selected', e.target.checked)}
                            aria-label={`Select row ${idx + 1}`}
                            className="h-4 w-4 rounded border-slate-300 text-[#0d6e5d] focus:ring-[#0d6e5d]"
                          />
                        </td>
                        <td className="px-2 py-2.5 pt-3.5 font-mono text-[11px] text-slate-400">
                          <div>{idx + 1}</div>
                          {row.registerPageNo && (
                            <div className="text-[10px] text-[#0d6e5d]">#{row.registerPageNo}</div>
                          )}
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="text"
                            value={row.fullName}
                            onChange={(e) => updateRow(row.uid, 'fullName', e.target.value)}
                            placeholder="Borrower full name"
                            className={`w-full rounded-md border px-2 py-1.5 text-xs font-medium text-slate-900 focus:border-[#0d6e5d] focus:outline-none ${
                              row.fullName.trim().length < 2
                                ? 'border-red-300 bg-red-50/50'
                                : 'border-slate-200 bg-white'
                            }`}
                          />
                          {(rowErr || row.confidenceNote) && (
                            <div className="mt-1 space-y-0.5">
                              {rowErr && (
                                <div className="text-[11px] font-semibold text-red-700">
                                  {rowErr}
                                </div>
                              )}
                              {row.confidenceNote && (
                                <div className="text-[11px] text-amber-800">
                                  Check: {row.confidenceNote}
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="tel"
                            value={row.mobile}
                            onChange={(e) =>
                              updateRow(
                                row.uid,
                                'mobile',
                                e.target.value.replace(/\D/g, '').slice(0, 10),
                              )
                            }
                            placeholder="98XXXXXXXX"
                            className={`w-full rounded-md border px-2 py-1.5 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none ${
                              row.mobile.replace(/\D/g, '').length !== 10
                                ? 'border-red-300 bg-red-50/50'
                                : 'border-slate-200 bg-white'
                            }`}
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="text"
                            value={row.rtoNumber}
                            onChange={(e) =>
                              updateRow(row.uid, 'rtoNumber', normalizeRtoKey(e.target.value))
                            }
                            placeholder="MH12RT1234"
                            className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min={0}
                            step={500}
                            value={row.principalAmount || ''}
                            onChange={(e) =>
                              updateRow(row.uid, 'principalAmount', Number(e.target.value) || 0)
                            }
                            placeholder="150000"
                            className={`w-full rounded-md border px-2 py-1.5 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none ${
                              row.principalAmount < 5000
                                ? 'border-red-300 bg-red-50/50'
                                : 'border-slate-200 bg-white'
                            }`}
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min={0}
                            max={48}
                            step="any"
                            value={row.interestRatePa}
                            onChange={(e) =>
                              updateRow(row.uid, 'interestRatePa', Number(e.target.value) || 0)
                            }
                            className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min={3}
                            max={60}
                            value={row.tenureMonths}
                            onChange={(e) =>
                              updateRow(row.uid, 'tenureMonths', Number(e.target.value) || 0)
                            }
                            className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min={0}
                            max={200}
                            value={row.emisPaid}
                            onChange={(e) =>
                              updateRow(
                                row.uid,
                                'emisPaid',
                                Math.max(0, Number(e.target.value) || 0),
                              )
                            }
                            className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 font-mono text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                          />
                        </td>
                        <td className="px-2 py-2.5 pt-3.5 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                          {liveEmi > 0 ? formatINR(liveEmi) : '—'}
                        </td>
                        <td className="px-2 py-2">
                          <select
                            value={row.firmName}
                            onChange={(e) => updateRow(row.uid, 'firmName', e.target.value)}
                            className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800 focus:border-[#0d6e5d] focus:outline-none"
                          >
                            {firms.map((f) => (
                              <option key={f} value={f}>
                                {f}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2 pl-2 pr-4 pt-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => updateRow(row.uid, 'expanded', !row.expanded)}
                              title="Edit dates, city, vehicle & guarantor"
                              className={`rounded-md p-1.5 transition-colors ${
                                row.expanded
                                  ? 'bg-emerald-50 text-[#0d6e5d]'
                                  : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
                              }`}
                            >
                              {row.expanded ? (
                                <ChevronUp className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => removeRow(row.uid)}
                              title="Remove row"
                              className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>

                      {row.expanded && (
                        <tr className="bg-slate-50/70">
                          <td colSpan={12} className="px-6 py-3">
                            <div className="grid grid-cols-6 gap-2.5">
                              <label className="block">
                                <span className="text-[10px] font-medium text-slate-500">
                                  Disbursed Date
                                </span>
                                <input
                                  type="date"
                                  value={row.disbursementDate}
                                  onChange={(e) =>
                                    updateRow(row.uid, 'disbursementDate', e.target.value)
                                  }
                                  className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-xs"
                                />
                              </label>
                              <label className="block">
                                <span className="text-[10px] font-medium text-slate-500">
                                  Next Due Date
                                </span>
                                <input
                                  type="date"
                                  value={row.nextDueDate}
                                  onChange={(e) =>
                                    updateRow(row.uid, 'nextDueDate', e.target.value)
                                  }
                                  className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-xs"
                                />
                              </label>
                              <label className="block">
                                <span className="text-[10px] font-medium text-slate-500">
                                  City
                                </span>
                                <input
                                  type="text"
                                  value={row.city}
                                  onChange={(e) => updateRow(row.uid, 'city', e.target.value)}
                                  className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs"
                                />
                              </label>
                              <label className="block">
                                <span className="text-[10px] font-medium text-slate-500">
                                  Folio / Page No
                                </span>
                                <input
                                  type="text"
                                  value={row.registerPageNo}
                                  onChange={(e) =>
                                    updateRow(row.uid, 'registerPageNo', e.target.value)
                                  }
                                  placeholder="e.g. 102"
                                  className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-xs"
                                />
                              </label>
                              <label className="col-span-2 block">
                                <span className="text-[10px] font-medium text-slate-500">
                                  Address
                                </span>
                                <input
                                  type="text"
                                  value={row.address}
                                  onChange={(e) => updateRow(row.uid, 'address', e.target.value)}
                                  placeholder="Door No, Street, S/O"
                                  className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs"
                                />
                              </label>
                              <label className="block">
                                <span className="text-[10px] font-medium text-slate-500">
                                  Area / Stand
                                </span>
                                <input
                                  type="text"
                                  value={row.area}
                                  onChange={(e) => updateRow(row.uid, 'area', e.target.value)}
                                  className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs"
                                />
                              </label>
                              <label className="block">
                                <span className="text-[10px] font-medium text-slate-500">
                                  Guarantor Name
                                </span>
                                <input
                                  type="text"
                                  value={row.guarantorName}
                                  onChange={(e) =>
                                    updateRow(row.uid, 'guarantorName', e.target.value)
                                  }
                                  className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs"
                                />
                              </label>
                              <label className="block">
                                <span className="text-[10px] font-medium text-slate-500">
                                  Guarantor Mobile
                                </span>
                                <input
                                  type="tel"
                                  value={row.guarantorMobile}
                                  onChange={(e) =>
                                    updateRow(
                                      row.uid,
                                      'guarantorMobile',
                                      e.target.value.replace(/\D/g, '').slice(0, 10),
                                    )
                                  }
                                  className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-xs"
                                />
                              </label>
                              <label className="block">
                                <span className="text-[10px] font-medium text-slate-500">
                                  Vehicle Type
                                </span>
                                <select
                                  value={row.category}
                                  onChange={(e) =>
                                    updateRow(row.uid, 'category', e.target.value as VehicleCategory)
                                  }
                                  className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs"
                                >
                                  {VEHICLE_CATEGORIES.map((c) => (
                                    <option key={c} value={c}>
                                      {c}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <label className="block">
                                <span className="text-[10px] font-medium text-slate-500">
                                  Fuel Type
                                </span>
                                <select
                                  value={row.fuelType}
                                  onChange={(e) =>
                                    updateRow(row.uid, 'fuelType', e.target.value as FuelType)
                                  }
                                  className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs"
                                >
                                  {FUEL_TYPES.map((f) => (
                                    <option key={f} value={f}>
                                      {f}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <label className="block">
                                <span className="text-[10px] font-medium text-slate-500">
                                  Make
                                </span>
                                <input
                                  type="text"
                                  value={row.make}
                                  onChange={(e) => updateRow(row.uid, 'make', e.target.value)}
                                  placeholder="Bajaj / Piaggio"
                                  className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs"
                                />
                              </label>
                              <label className="block">
                                <span className="text-[10px] font-medium text-slate-500">
                                  Model
                                </span>
                                <input
                                  type="text"
                                  value={row.model}
                                  onChange={(e) => updateRow(row.uid, 'model', e.target.value)}
                                  placeholder="RE Compact"
                                  className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs"
                                />
                              </label>
                              <label className="block">
                                <span className="text-[10px] font-medium text-slate-500">
                                  Frequency
                                </span>
                                <select
                                  value={row.frequency}
                                  onChange={(e) =>
                                    updateRow(
                                      row.uid,
                                      'frequency',
                                      e.target.value as RepaymentFrequency,
                                    )
                                  }
                                  className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs"
                                >
                                  {FREQUENCIES.map((fq) => (
                                    <option key={fq} value={fq}>
                                      {fq}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <label className="block">
                                <span className="text-[10px] font-medium text-slate-500">
                                  Late Fee Due (₹)
                                </span>
                                <input
                                  type="number"
                                  min={0}
                                  value={row.lateFeeDue}
                                  onChange={(e) =>
                                    updateRow(
                                      row.uid,
                                      'lateFeeDue',
                                      Math.max(0, Number(e.target.value) || 0),
                                    )
                                  }
                                  className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-xs"
                                />
                              </label>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Sticky Bottom Save Action Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-4">
            <div className="text-xs text-slate-600">
              {summary.invalidSelected > 0 ? (
                <span>
                  Saving will add the{' '}
                  <strong className="text-slate-900">{summary.validSelected} valid rows</strong>{' '}
                  now and keep the{' '}
                  <strong className="text-red-700">{summary.invalidSelected} unfixed rows</strong>{' '}
                  here so you never lose work.
                </span>
              ) : (
                <span>
                  All{' '}
                  <strong className="text-slate-900">{summary.validSelected} selected rows</strong>{' '}
                  are valid and ready to save with Simple Interest EMI balances.
                </span>
              )}
            </div>

            <button
              type="button"
              disabled={saving || summary.validSelected === 0}
              onClick={handleSaveBatch}
              className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl sm:rounded-lg bg-[#0d6e5d] px-6 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#0a574a] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {saving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Saving {summary.validSelected} Customers...
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-4 w-4" />
                  Save {summary.validSelected} Customer
                  {summary.validSelected === 1 ? '' : 's'} to Book
                </>
              )}
            </button>
          </div>
        </section>
      )}

      {/* Fullscreen Zoom Modal to Cross-Check Original Register Photo */}
      {zoomPage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs">
          <div className="relative flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900">
                  {zoomPage.label} · {zoomPage.fileName}
                </div>
                {zoomPage.pageNotes && (
                  <div className="mt-0.5 text-xs text-slate-500">{zoomPage.pageNotes}</div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setZoomPage(null)}
                aria-label="Close preview"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-auto bg-slate-100 p-4 text-center">
              {zoomPage.isPdf ? (
                <iframe
                  src={zoomPage.dataUrl}
                  title={zoomPage.label}
                  className="h-[75vh] w-full rounded-lg border border-slate-200 bg-white"
                />
              ) : (
                <img
                  src={zoomPage.dataUrl}
                  alt={zoomPage.label}
                  className="mx-auto max-w-full rounded-lg border border-slate-200 bg-white shadow-sm"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
