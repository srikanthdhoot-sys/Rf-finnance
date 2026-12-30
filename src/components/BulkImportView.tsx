import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileSpreadsheet,
  Upload,
  Download,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  Trash2,
  Camera,
} from 'lucide-react';
import type { LenderPortfolioState } from '../types/finance.ts';
import {
  download3WLoansTemplate,
  parse3WLoansFile,
  type Parsed3WLoanRow,
} from '../lib/excelImport.ts';
import { formatINR } from '../lib/financeMath.ts';
import { cloudBulkImportLoans } from '../lib/cloudStore.ts';
import { RegisterScannerPanel } from './RegisterScannerPanel.tsx';

export type BulkImportMode = 'scan' | '3w';

interface BulkImportViewProps {
  uid: string;
  portfolio: LenderPortfolioState;
  firms: string[];
  branchCity?: string;
  existingLoanCount: number;
  initialMode?: BulkImportMode;
  onDataChanged?: () => void;
  onImportComplete: () => void;
}

type ImportMode = BulkImportMode;

interface ImportResult {
  importedCount: number;
  skippedCount: number;
  errors: string[];
}

const PREVIEW_LIMIT = 50;

export const BulkImportView: React.FC<BulkImportViewProps> = ({
  uid,
  portfolio,
  firms,
  branchCity = '',
  existingLoanCount,
  initialMode = 'scan',
  onDataChanged,
  onImportComplete,
}) => {
  const [mode, setMode] = useState<ImportMode>(initialMode);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);
  const [fileName, setFileName] = useState<string>('');
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const [parsed3W, setParsed3W] = useState<Parsed3WLoanRow[]>([]);
  const [showErrorsOnly, setShowErrorsOnly] = useState(false);

  const [replaceExisting, setReplaceExisting] = useState(false);
  const [syncFirmsFromFile, setSyncFirmsFromFile] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const defaultFirm = firms[0] || 'Rameshwari Financiers';

  const resetFileState = () => {
    setFileName('');
    setParsed3W([]);
    setParseError(null);
    setSubmitError(null);
    setResult(null);
    setShowErrorsOnly(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleModeChange = (nextMode: ImportMode) => {
    if (nextMode === mode) return;
    setMode(nextMode);
    resetFileState();
  };

  const handleFileSelected = async (file: File) => {
    setParsing(true);
    setParseError(null);
    setSubmitError(null);
    setResult(null);
    setShowErrorsOnly(false);
    setFileName(file.name);

    try {
      const rows = await parse3WLoansFile(file, defaultFirm);
      if (rows.length === 0) {
        setParseError(
          'No customer rows found in the first sheet. Make sure your file has column headers like Borrower Name, Mobile, Firm Name, and Principal Amount.',
        );
        setParsed3W([]);
      } else {
        setParsed3W(rows);
      }
    } catch {
      setParseError(
        'Could not read this file. Please upload a valid Excel (.xlsx / .xls) or CSV (.csv) spreadsheet.',
      );
      setParsed3W([]);
    } finally {
      setParsing(false);
    }
  };

  const stats = useMemo(() => {
    const valid = parsed3W.filter((r) => !r.error);
    const invalid = parsed3W.filter((r) => Boolean(r.error));
    const uniqueFirms = Array.from(
      new Set(valid.map((r) => r.firmName).filter((f) => Boolean(f))),
    );
    const totalPrincipal = valid.reduce((sum, r) => sum + r.principalAmount, 0);

    return {
      total: parsed3W.length,
      validCount: valid.length,
      invalidCount: invalid.length,
      uniqueFirms,
      totalPrincipal,
    };
  }, [parsed3W]);

  const preview3W = useMemo(() => {
    const filtered = showErrorsOnly ? parsed3W.filter((r) => Boolean(r.error)) : parsed3W;
    return filtered.slice(0, PREVIEW_LIMIT);
  }, [parsed3W, showErrorsOnly]);

  const handleImportSubmit = async () => {
    if (stats.validCount === 0) return;
    setSubmitting(true);
    setSubmitError(null);

    try {
      const validRows = parsed3W.filter((r) => !r.error);
      const data = await cloudBulkImportLoans(uid, portfolio, {
        loans: validRows,
        replaceExisting,
        syncFirmsFromFile,
      });
      setResult({
        importedCount: data.importedCount,
        skippedCount: data.skippedCount + stats.invalidCount,
        errors: data.errors,
      });
      onDataChanged?.();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Bulk import failed. Please retry.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Mode Switcher */}
      <section className="rounded-2xl sm:rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
              {mode === 'scan'
                ? 'Scan Paper Register Pages'
                : 'Bulk Excel / CSV Customer Import'}
            </h1>
            <p className="mt-1 text-xs sm:text-sm text-slate-500">
              {mode === 'scan'
                ? 'Snap photos of your handwritten or printed register pages to digitize 400+ customers in fast editable batches.'
                : 'Upload 400+ customers across multiple lending firms in one go. Existing EMI progress and simple-interest balances are calculated automatically.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1 rounded-xl sm:rounded-lg bg-slate-100 p-1 self-start lg:self-auto">
            <button
              type="button"
              onClick={() => handleModeChange('scan')}
              className={`inline-flex items-center gap-1.5 min-h-[40px] sm:min-h-0 rounded-lg sm:rounded-md px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                mode === 'scan'
                  ? 'bg-[#0d6e5d] text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Camera className="h-3.5 w-3.5" />
              Scan Register Page
            </button>
            <button
              type="button"
              onClick={() => handleModeChange('3w')}
              className={`min-h-[40px] sm:min-h-0 rounded-lg sm:rounded-md px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                mode === '3w'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Excel 3W Loans
            </button>
          </div>
        </div>
      </section>

      {mode === 'scan' ? (
        <RegisterScannerPanel
          uid={uid}
          portfolio={portfolio}
          firms={firms}
          branchCity={branchCity}
          existingLoanCount={existingLoanCount}
          onBatchSaved={() => {
            onDataChanged?.();
          }}
          onOpenPortfolio={() => onImportComplete()}
        />
      ) : (
        <>
          {/* Post-Import Success Banner */}
      {result && (
        <section className="rounded-2xl sm:rounded-xl border border-emerald-200 bg-emerald-50/70 p-5 sm:p-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-6 w-6 text-emerald-700 shrink-0" />
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Successfully Imported{' '}
                  <span className="font-mono tabular-nums text-emerald-800">
                    {result.importedCount}
                  </span>{' '}
                  3-Wheeler Loan Accounts
                </h2>
                <p className="mt-1 text-xs text-slate-600">
                  All accounts have been saved to your book with live simple-interest balances and firm filters updated.
                  {result.skippedCount > 0 && (
                    <span className="ml-1 text-amber-800 font-medium">
                      ({result.skippedCount} invalid rows skipped.)
                    </span>
                  )}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={resetFileState}
                className="min-h-[44px] rounded-xl sm:rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
              >
                Import Another File
              </button>
              <button
                type="button"
                onClick={() => onImportComplete()}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl sm:rounded-lg bg-[#0d6e5d] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0a574a] whitespace-nowrap"
              >
                Open Loan Portfolio
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Step 1 & Step 2 Grid */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Step 1: Download Template */}
        <div className="lg:col-span-5 flex flex-col justify-between rounded-2xl sm:rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
          <div>
            <div className="font-mono text-xs font-semibold text-[#0d6e5d]">STEP 1</div>
            <h2 className="mt-1 text-base font-semibold text-slate-900">
              Download Ready Excel Template
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
              Paste your 400+ customers into our ready-made Excel sheet (or upload your own existing Excel/CSV directly — we automatically match common column names).
            </p>

            <div className="mt-4 space-y-2 border-t border-slate-100 pt-4 text-xs text-slate-600">
              <div className="font-medium text-slate-800">Required columns (only 4):</div>
              <div className="font-mono text-[11px] text-slate-700 leading-relaxed">
                Firm Name · Borrower Name · Mobile · Principal Amount
              </div>
              <div className="pt-1 font-medium text-slate-800">
                Optional columns (auto-filled if blank):
              </div>
              <div className="font-mono text-[11px] text-slate-500 leading-relaxed">
                RTO Number · Make &amp; Model · Interest Rate (% p.a.) · Tenure · EMIs Paid · Next Due Date · City · Guarantor
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => download3WLoansTemplate(firms)}
            className="mt-6 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl sm:rounded-lg border border-slate-300 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-900 transition-colors hover:bg-slate-100 whitespace-nowrap"
          >
            <Download className="h-4 w-4 text-[#0d6e5d]" />
            Download 3-Wheeler Loans Template (.xlsx)
          </button>
        </div>

        {/* Step 2: Upload Excel / CSV */}
        <div className="lg:col-span-7 flex flex-col justify-between rounded-2xl sm:rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
          <div>
            <div className="font-mono text-xs font-semibold text-[#0d6e5d]">STEP 2</div>
            <h2 className="mt-1 text-base font-semibold text-slate-900">
              Upload Your Excel or CSV File
            </h2>
            <p className="mt-1.5 text-xs text-slate-600">
              Supports <span className="font-mono">.xlsx</span>, <span className="font-mono">.xls</span>, and <span className="font-mono">.csv</span> up to 2,000 rows per upload. You can preview and verify every row before saving.
            </p>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const file = e.dataTransfer.files?.[0];
              if (file) handleFileSelected(file);
            }}
            className={`mt-5 flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors ${
              dragOver
                ? 'border-[#0d6e5d] bg-emerald-50/40'
                : 'border-slate-300 bg-slate-50/60 hover:border-slate-400'
            }`}
          >
            <FileSpreadsheet className="h-9 w-9 text-[#0d6e5d]" />
            <div className="mt-3 text-sm font-semibold text-slate-900">
              {parsing
                ? 'Reading spreadsheet rows...'
                : fileName
                  ? fileName
                  : 'Drop your Excel or CSV file here'}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              {fileName
                ? `${stats.total} rows scanned · click below to pick a different file`
                : 'Works with Excel sheets exported from Tally, Google Sheets, or local registers'}
            </p>

            <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
              <label
                className={`inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl sm:rounded-lg bg-[#0d6e5d] px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#0a574a] whitespace-nowrap ${
                  parsing ? 'pointer-events-none opacity-60' : ''
                }`}
              >
                <Upload className="h-4 w-4" />
                <span>{fileName ? 'Choose Another File' : 'Select Excel / CSV File'}</span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  disabled={parsing}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) handleFileSelected(file);
                  }}
                  className="sr-only"
                />
              </label>
              {fileName && (
                <button
                  type="button"
                  onClick={resetFileState}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl sm:rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Clear
                </button>
              )}
            </div>
          </div>

          {parseError && (
            <div className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{parseError}</span>
            </div>
          )}
        </div>
      </section>

      {/* Step 3: Validation Summary, Options & Preview */}
      {stats.total > 0 && (
        <section className="rounded-2xl sm:rounded-xl border border-slate-200 bg-white overflow-hidden">
          {/* 4-Column Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-slate-200 border-b border-slate-200">
            <div className="p-4 sm:p-5">
              <div className="text-xs font-medium text-slate-500">Rows Detected</div>
              <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                {stats.total}
              </div>
              <div className="mt-0.5 text-xs text-slate-500 truncate">{fileName}</div>
            </div>

            <div className="p-4 sm:p-5">
              <div className="text-xs font-medium text-slate-500">Ready to Import</div>
              <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-emerald-800">
                {stats.validCount}
              </div>
              <div className="mt-0.5 font-mono text-xs tabular-nums text-slate-500">
                Principal: {formatINR(stats.totalPrincipal)}
              </div>
            </div>

            <div className="p-4 sm:p-5">
              <div className="text-xs font-medium text-slate-500">Rows with Issues</div>
              <div
                className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums ${
                  stats.invalidCount > 0 ? 'text-red-700' : 'text-slate-900'
                }`}
              >
                {stats.invalidCount}
              </div>
              <div className="mt-0.5 text-xs text-slate-500">
                {stats.invalidCount > 0 ? 'Skipped automatically on import' : 'All rows valid'}
              </div>
            </div>

            <div className="p-4 sm:p-5">
              <div className="text-xs font-medium text-slate-500">Lending Firms Detected</div>
              <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                {stats.uniqueFirms.length}
              </div>
              <div className="mt-0.5 text-xs text-slate-500 truncate" title={stats.uniqueFirms.join(', ')}>
                {stats.uniqueFirms.join(' · ') || defaultFirm}
              </div>
            </div>
          </div>

          {/* Import Options & Primary CTA */}
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-slate-200 bg-slate-50/70 px-5 py-4 sm:px-6">
            <div className="space-y-2.5">
              <label className="flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={replaceExisting}
                  onChange={(e) => setReplaceExisting(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#0d6e5d] focus:ring-[#0d6e5d]"
                />
                <span>
                  <span className="font-semibold">
                    Replace existing {existingLoanCount} loans
                  </span>{' '}
                  <span className="text-slate-500">
                    (Check this if you want to clear existing data and keep only this Excel file)
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={syncFirmsFromFile}
                  onChange={(e) => setSyncFirmsFromFile(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#0d6e5d] focus:ring-[#0d6e5d]"
                />
                <span>
                  <span className="font-semibold">Sync firm filter tabs from Excel</span>{' '}
                  <span className="text-slate-500">
                    (Automatically sets your lending firm filters to the Firm Names found in this sheet)
                  </span>
                </span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              {stats.invalidCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowErrorsOnly((prev) => !prev)}
                  className="min-h-[44px] rounded-xl sm:rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                >
                  {showErrorsOnly
                    ? `Show All (${stats.total})`
                    : `Show Issues Only (${stats.invalidCount})`}
                </button>
              )}
              <button
                type="button"
                disabled={submitting || stats.validCount === 0}
                onClick={handleImportSubmit}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl sm:rounded-lg bg-[#0d6e5d] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#0a574a] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
              >
                {submitting
                  ? `Importing ${stats.validCount} Customers...`
                  : `Import ${stats.validCount} Customers Now`}
              </button>
            </div>
          </div>

          {submitError && (
            <div className="mx-5 mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 sm:mx-6">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{submitError}</span>
            </div>
          )}

          {/* Preview Header */}
          <div className="flex items-center justify-between px-5 py-3.5 sm:px-6 border-b border-slate-100">
            <div className="text-xs font-semibold text-slate-900">
              STEP 3 · Live Preview
              <span className="ml-2 font-normal text-slate-500">
                Showing first {Math.min(PREVIEW_LIMIT, showErrorsOnly ? stats.invalidCount : stats.total)} of{' '}
                {showErrorsOnly ? stats.invalidCount : stats.total} rows
              </span>
            </div>
          </div>

          {/* Mobile Preview List */}
          <div className="divide-y divide-slate-100 md:hidden">
            {preview3W.map((row) => (
              <div key={row.rowNumber} className="p-4 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 truncate">
                      #{row.rowNumber} · {row.fullName || '(Blank Name)'}
                    </div>
                    <div className="text-xs text-slate-500 truncate">
                      {row.firmName} · <span className="font-mono">{row.mobile || 'No Mobile'}</span>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono text-sm font-semibold tabular-nums text-slate-900">
                      {formatINR(row.principalAmount)}
                    </div>
                    <div
                      className={`text-[11px] font-medium ${
                        row.error ? 'text-red-700' : 'text-emerald-700'
                      }`}
                    >
                      {row.error ? row.error : 'Ready'}
                    </div>
                  </div>
                </div>
                <div className="font-mono text-[11px] text-slate-500">
                  {row.rtoNumber || 'Auto RTO'} · {row.interestRatePa}% p.a. · {row.tenureMonths}m ·{' '}
                  {row.emisPaid} EMIs paid
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Preview Table */}
          <div className="hidden md:block overflow-x-auto max-h-[460px] overflow-y-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2.5 pl-6 pr-3 font-medium">Row</th>
                  <th className="px-3 py-2.5 font-medium">Firm Name</th>
                  <th className="px-3 py-2.5 font-medium">Borrower & Mobile</th>
                  <th className="px-3 py-2.5 font-medium">3-Wheeler & RTO</th>
                  <th className="px-3 py-2.5 text-right font-medium">Principal</th>
                  <th className="px-3 py-2.5 text-right font-medium">Rate / Tenure</th>
                  <th className="px-3 py-2.5 text-right font-medium">EMIs Paid</th>
                  <th className="py-2.5 pl-3 pr-6 text-right font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {preview3W.map((row) => (
                  <tr key={row.rowNumber} className={row.error ? 'bg-red-50/40' : 'hover:bg-slate-50/70'}>
                    <td className="py-2.5 pl-6 pr-3 font-mono tabular-nums text-slate-500">
                      {row.rowNumber}
                    </td>
                    <td className="px-3 py-2.5 font-medium text-slate-800">{row.firmName}</td>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-slate-900">{row.fullName || '—'}</div>
                      <div className="font-mono text-[11px] text-slate-500">{row.mobile || '—'}</div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="text-slate-800">
                        {row.make} {row.model}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {row.rtoNumber || 'Auto-assigned'} · {row.category}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-medium tabular-nums text-slate-900">
                      {formatINR(row.principalAmount)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                      {row.interestRatePa}% · {row.tenureMonths}m
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                      {row.emisPaid}
                    </td>
                    <td className="py-2.5 pl-3 pr-6 text-right whitespace-nowrap">
                      {row.error ? (
                        <span className="font-medium text-red-700">{row.error}</span>
                      ) : (
                        <span className="font-medium text-emerald-700">Ready</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
        </>
      )}
    </div>
  );
};
