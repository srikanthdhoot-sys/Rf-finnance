import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Download,
  FileDown,
  FileText,
  FolderLock,
  Image as ImageIcon,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  X,
  ZoomIn,
} from 'lucide-react';
import type { LoanDocument, LoanDocumentCategory, ThreeWheelerLoan } from '../types/finance.ts';
import { formatIndianDate } from '../lib/financeMath.ts';
import { compressImageFile, formatFileSize } from '../lib/imageCompress.ts';
import { downloadKycDocumentsPdf } from '../lib/pdfExport.ts';
import {
  buildCloudDocUrl,
  cloudDeleteLoanDocument,
  cloudGetLoanDocumentDataUrl,
  cloudSetLoanCoverDocument,
  cloudUploadLoanDocument,
} from '../lib/cloudStore.ts';

interface CustomerDocumentVaultProps {
  uid: string;
  loan: ThreeWheelerLoan;
  businessName: string;
  branchCity: string;
  supportPhone: string;
  onDocumentsChanged: () => void;
}

const CORE_KYC_SLOTS: LoanDocumentCategory[] = [
  'Aadhaar Front',
  'Aadhaar Back',
  'RC Book',
  'Insurance Copy',
  'Borrower Photo',
  'Auto / Vehicle Photo',
];

const ALL_CATEGORIES: LoanDocumentCategory[] = [
  'Aadhaar Front',
  'Aadhaar Back',
  'RC Book',
  'Insurance Copy',
  'Borrower Photo',
  'Auto / Vehicle Photo',
  'Loan Agreement / Form-34',
  'Guarantor ID',
  'Other Document',
];

function getFileExtension(mimeType: LoanDocument['mimeType']): string {
  if (mimeType === 'application/pdf') return 'pdf';
  if (mimeType === 'image/png') return 'png';
  if (mimeType === 'image/webp') return 'webp';
  return 'jpg';
}

export const CustomerDocumentVault: React.FC<CustomerDocumentVaultProps> = ({
  uid,
  loan,
  businessName,
  branchCity,
  supportPhone,
  onDocumentsChanged,
}) => {
  const docs = loan.documents ?? [];
  const imageDocsCount = docs.filter((d) => d.mimeType !== 'application/pdf').length;
  const [docUrls, setDocUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    const ids = (loan.documents ?? []).map((d) => d.id);
    if (ids.length === 0) return;

    void Promise.all(
      ids.map(async (id) => {
        const dataUrl = await cloudGetLoanDocumentDataUrl(uid, id);
        return [id, dataUrl] as const;
      }),
    ).then((pairs) => {
      if (!active) return;
      setDocUrls((prev) => {
        const next = { ...prev };
        for (const [id, dataUrl] of pairs) {
          if (dataUrl) next[id] = dataUrl;
        }
        return next;
      });
    });

    return () => {
      active = false;
    };
  }, [uid, loan.documents]);

  const [showUploadForm, setShowUploadForm] = useState(false);
  const [category, setCategory] = useState<LoanDocumentCategory>('Aadhaar Front');
  const [label, setLabel] = useState('Aadhaar Front');
  const [note, setNote] = useState('');
  const [setAsVehicleCover, setSetAsVehicleCover] = useState(false);

  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [previewIsPdf, setPreviewIsPdf] = useState(false);
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [compressionSummary, setCompressionSummary] = useState<string | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [viewerDoc, setViewerDoc] = useState<LoanDocument | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyDocId, setBusyDocId] = useState<string | null>(null);

  const uploadFormRef = useRef<HTMLFormElement | null>(null);

  const completedCoreCount = CORE_KYC_SLOTS.filter((slot) =>
    docs.some((d) => d.category === slot),
  ).length;

  const openSlotUpload = (slot: LoanDocumentCategory) => {
    setCategory(slot);
    setLabel(slot);
    setNote('');
    setSetAsVehicleCover(slot === 'Auto / Vehicle Photo');
    setPreviewDataUrl(null);
    setPreviewIsPdf(false);
    setSelectedFileName(null);
    setCompressionSummary(null);
    setErrorMsg(null);
    setStatusMsg(null);
    setShowUploadForm(true);
    window.requestAnimationFrame(() => {
      uploadFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  const handleCategoryChange = (next: LoanDocumentCategory) => {
    setCategory(next);
    if (!label.trim() || ALL_CATEGORIES.includes(label as LoanDocumentCategory)) {
      setLabel(next);
    }
    setSetAsVehicleCover(!previewIsPdf && next === 'Auto / Vehicle Photo');
  };

  const processSelectedFile = async (file: File | undefined | null) => {
    if (!file) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setCompressing(true);
    try {
      const result = await compressImageFile(file);
      setPreviewDataUrl(result.dataUrl);
      setPreviewIsPdf(result.isPdf);
      setSelectedFileName(file.name || (result.isPdf ? 'document.pdf' : 'photo.jpg'));
      if (result.isPdf) {
        setSetAsVehicleCover(false);
        setCompressionSummary(`PDF Document ready · ${formatFileSize(result.originalBytes)}`);
      } else {
        setCompressionSummary(
          `Auto-compressed ${formatFileSize(result.originalBytes)} → ${formatFileSize(result.compressedBytes)} (${result.width}×${result.height}px)`,
        );
      }
    } catch (err) {
      setPreviewDataUrl(null);
      setPreviewIsPdf(false);
      setSelectedFileName(null);
      setCompressionSummary(null);
      setErrorMsg(err instanceof Error ? err.message : 'Could not process the selected file.');
    } finally {
      setCompressing(false);
    }
  };

  const handleFileChosen = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    await processSelectedFile(file);
  };

  const handleDropFile = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const file = e.dataTransfer?.files?.[0];
    await processSelectedFile(file);
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!previewDataUrl) {
      setErrorMsg('Please take a photo or choose a photo/PDF file first.');
      return;
    }

    setUploading(true);
    setErrorMsg(null);
    setStatusMsg(null);

    try {
      const savedDoc = await cloudUploadLoanDocument(uid, loan, {
        category,
        label: label.trim() || category,
        note: note.trim(),
        dataUrl: previewDataUrl,
        setAsVehicleCover: !previewIsPdf && setAsVehicleCover,
      });

      setDocUrls((prev) => ({ ...prev, [savedDoc.id]: previewDataUrl }));
      setShowUploadForm(false);
      setPreviewDataUrl(null);
      setPreviewIsPdf(false);
      setSelectedFileName(null);
      setCompressionSummary(null);
      setNote('');
      setStatusMsg(
        `Saved "${savedDoc.label}" to ${loan.borrower.fullName}'s Document Vault.`,
      );
      onDocumentsChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleSetVehicleCover = async (doc: LoanDocument) => {
    if (doc.mimeType === 'application/pdf') return;
    setBusyDocId(doc.id);
    setErrorMsg(null);
    try {
      await cloudSetLoanCoverDocument(uid, loan, doc.id);
      setStatusMsg(`Updated passbook vehicle photo to "${doc.label}".`);
      onDocumentsChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update cover photo.');
    } finally {
      setBusyDocId(null);
    }
  };

  const handleDeleteDoc = async (doc: LoanDocument) => {
    setBusyDocId(doc.id);
    setErrorMsg(null);
    try {
      await cloudDeleteLoanDocument(uid, loan, doc.id);
      setConfirmDeleteId(null);
      if (viewerDoc?.id === doc.id) {
        setViewerDoc(null);
      }
      setStatusMsg(`Deleted "${doc.label}" from Document Vault.`);
      onDocumentsChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setBusyDocId(null);
    }
  };

  const handleExportPdf = async () => {
    if (imageDocsCount === 0) {
      setErrorMsg('PDF Pack combines uploaded photo documents. Use Save on individual PDF files.');
      return;
    }
    setExportingPdf(true);
    setErrorMsg(null);
    try {
      const count = await downloadKycDocumentsPdf({
        uid,
        loan,
        businessName,
        branchCity,
        supportPhone,
      });
      if (count === 0) {
        setErrorMsg('No readable document photos were available to export.');
      } else {
        setStatusMsg(`Downloaded KYC Document Pack PDF (${count} photo${count > 1 ? 's' : ''}).`);
      }
    } catch {
      setErrorMsg('Could not export KYC Document PDF.');
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div className="min-w-0 max-w-full p-4 sm:p-6 space-y-5 sm:space-y-6">
      {/* Header & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 min-w-0">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <FolderLock className="h-4 w-4 text-[#0d6e5d] shrink-0" />
            <h3 className="text-sm font-semibold text-slate-900">
              Customer &amp; Vehicle KYC Document Vault
            </h3>
            <span className="font-mono text-[11px] sm:text-xs text-slate-500">
              ({completedCoreCount}/{CORE_KYC_SLOTS.length} core KYC uploaded · {docs.length}/20 files)
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Upload photos (JPG, PNG, WebP) or PDF files (Aadhaar, RC, Insurance). Photos are auto-compressed before saving.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {imageDocsCount > 0 && (
            <button
              type="button"
              onClick={handleExportPdf}
              disabled={exportingPdf}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
            >
              <FileDown className="h-3.5 w-3.5 text-[#0d6e5d]" />
              {exportingPdf ? 'Building PDF...' : 'Download Photos as PDF'}
            </button>
          )}
          <button
            type="button"
            onClick={() => openSlotUpload('Aadhaar Front')}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#0d6e5d] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0a574a] whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Upload Document
          </button>
        </div>
      </div>

      {/* Inline Feedback Banner */}
      {errorMsg && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
          {errorMsg}
        </div>
      )}
      {statusMsg && !errorMsg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
          {statusMsg}
        </div>
      )}

      {/* 6-Slot Core KYC Checklist */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {CORE_KYC_SLOTS.map((slot) => {
          const matched = docs.find((d) => d.category === slot);
          return (
            <button
              key={slot}
              type="button"
              onClick={() => (matched ? setViewerDoc(matched) : openSlotUpload(slot))}
              className={`flex flex-col items-start justify-between rounded-lg border p-3 text-left transition-colors ${
                matched
                  ? 'border-emerald-200 bg-emerald-50/50 hover:bg-emerald-50'
                  : 'border-dashed border-slate-300 bg-slate-50/50 hover:border-[#0d6e5d] hover:bg-white'
              }`}
            >
              <div className="flex w-full items-center justify-between gap-1">
                <span className="text-[11px] font-semibold text-slate-800 leading-tight">
                  {slot}
                </span>
                {matched ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                ) : (
                  <Plus className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                )}
              </div>
              <div className="mt-2 text-[11px] text-slate-500">
                {matched ? 'Uploaded · Tap to view' : 'Tap to upload'}
              </div>
            </button>
          );
        })}
      </div>

      {/* Upload Document Form Panel */}
      {showUploadForm && (
        <form
          ref={uploadFormRef}
          onSubmit={handleUploadSubmit}
          className="rounded-xl border border-[#0d6e5d]/30 bg-slate-50/80 p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold text-slate-900">
              Add Document to {loan.borrower.fullName}&apos;s Vault
            </h4>
            <button
              type="button"
              onClick={() => {
                setShowUploadForm(false);
                setPreviewDataUrl(null);
                setPreviewIsPdf(false);
                setSelectedFileName(null);
                setCompressionSummary(null);
                setErrorMsg(null);
              }}
              className="rounded-md p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
              aria-label="Close upload form"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Document Category
              </label>
              <select
                value={category}
                onChange={(e) => handleCategoryChange(e.target.value as LoanDocumentCategory)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              >
                {ALL_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Document Label
              </label>
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                maxLength={70}
                placeholder="e.g. RC Book Smart Card Front"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
              />
            </div>
          </div>

          {/* Native Label Camera & File Pickers + Drag-and-Drop Zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDropFile}
            className={`rounded-xl border-2 border-dashed p-4 transition-colors ${
              isDragging
                ? 'border-[#0d6e5d] bg-emerald-50/70'
                : 'border-slate-300 bg-white/80'
            }`}
          >
            <div className="flex flex-wrap items-center gap-2.5">
              <label
                className={`inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg border border-[#0d6e5d] bg-white px-3.5 py-2 text-xs font-semibold text-[#0d6e5d] hover:bg-emerald-50 ${
                  compressing ? 'pointer-events-none opacity-60' : ''
                }`}
              >
                <Camera className="h-4 w-4" />
                <span>Take Photo (Camera)</span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handleFileChosen}
                  disabled={compressing}
                  className="sr-only"
                />
              </label>

              <label
                className={`inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-100 ${
                  compressing ? 'pointer-events-none opacity-60' : ''
                }`}
              >
                <Upload className="h-4 w-4 text-slate-600" />
                <span>Choose Photo or PDF</span>
                <input
                  type="file"
                  accept="image/*,application/pdf,.pdf,.jpg,.jpeg,.png,.webp"
                  onChange={handleFileChosen}
                  disabled={compressing}
                  className="sr-only"
                />
              </label>

              {compressing ? (
                <span className="text-xs font-medium text-[#0d6e5d]">Preparing file...</span>
              ) : (
                <span className="text-[11px] text-slate-500">
                  Or drag &amp; drop an image or PDF here
                </span>
              )}
            </div>
          </div>

          {/* Preview Box */}
          {previewDataUrl && (
            <div className="flex flex-col sm:flex-row items-start gap-4 rounded-lg border border-slate-200 bg-white p-3 min-w-0">
              {previewIsPdf ? (
                <div className="flex h-32 w-full sm:w-44 shrink-0 flex-col items-center justify-center rounded-md border border-slate-200 bg-slate-50 p-3 text-center">
                  <FileText className="h-9 w-9 text-[#0d6e5d]" />
                  <span className="mt-1.5 text-[11px] font-semibold text-slate-800 line-clamp-2 break-all">
                    {selectedFileName || 'Document.pdf'}
                  </span>
                </div>
              ) : (
                <img
                  src={previewDataUrl}
                  alt="Document preview"
                  className="h-36 sm:h-32 w-full sm:w-44 rounded-md border border-slate-200 object-cover bg-slate-100 shrink-0"
                />
              )}
              <div className="space-y-2 text-xs text-slate-600 flex-1 w-full">
                <div className="font-semibold text-slate-900">Ready to save</div>
                {compressionSummary && (
                  <div className="font-mono text-[11px] text-emerald-700">
                    {compressionSummary}
                  </div>
                )}
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Note (Optional)
                  </label>
                  <input
                    type="text"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    maxLength={140}
                    placeholder="e.g. Verified original at office / Policy valid till Dec 2027"
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0d6e5d] focus:outline-none"
                  />
                </div>
                {!previewIsPdf && (
                  <label className="inline-flex items-center gap-2 pt-1 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={setAsVehicleCover}
                      onChange={(e) => setSetAsVehicleCover(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-[#0d6e5d] focus:ring-[#0d6e5d]"
                    />
                    <span className="text-xs text-slate-700">
                      Also display this photo as the Vehicle Cover Photo on Passbook
                    </span>
                  </label>
                )}
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setShowUploadForm(false);
                setPreviewDataUrl(null);
                setPreviewIsPdf(false);
                setSelectedFileName(null);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!previewDataUrl || uploading || compressing}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#0d6e5d] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0a574a] disabled:opacity-50"
            >
              {uploading ? 'Saving Document...' : 'Save to Document Vault'}
            </button>
          </div>
        </form>
      )}

      {/* Uploaded Documents Gallery */}
      {docs.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/50 px-6 py-10 text-center">
          <ImageIcon className="mx-auto h-8 w-8 text-slate-400" />
          <div className="mt-2 text-sm font-medium text-slate-800">
            No KYC or vehicle documents uploaded yet
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Tap any slot above (Aadhaar, RC Book, Insurance, Borrower or Auto photo) to snap a camera
            photo or upload a photo / PDF file.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {docs.map((doc) => {
            const url = docUrls[doc.id] || '';
            const isPdf = doc.mimeType === 'application/pdf';
            const ext = getFileExtension(doc.mimeType);
            const isCover = !isPdf && loan.vehicle.imageUrl === buildCloudDocUrl(doc.id);
            const isDeleting = confirmDeleteId === doc.id;
            const isBusy = busyDocId === doc.id;

            return (
              <div
                key={doc.id}
                className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white"
              >
                <button
                  type="button"
                  onClick={() => setViewerDoc(doc)}
                  className="group relative aspect-[4/3] w-full overflow-hidden bg-slate-100 text-left"
                >
                  {isPdf ? (
                    <div className="flex h-full w-full flex-col items-center justify-center bg-slate-50 px-4 text-center">
                      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-50 text-[#0d6e5d] border border-emerald-200">
                        <FileText className="h-6 w-6" />
                      </div>
                      <span className="mt-2.5 text-xs font-semibold text-slate-800 line-clamp-1">
                        {doc.label}
                      </span>
                      <span className="mt-0.5 font-mono text-[11px] text-slate-500">
                        PDF Document · {formatFileSize(doc.sizeBytes)}
                      </span>
                    </div>
                  ) : url ? (
                    <img
                      src={url}
                      alt={`${doc.category} - ${doc.label}`}
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center bg-slate-100 text-xs text-slate-400">
                      Loading preview...
                    </div>
                  )}
                  <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-slate-950/80 via-slate-950/35 to-transparent px-3 pb-2.5 pt-8 text-white">
                    <span className="text-[11px] font-semibold tracking-wide">{doc.category}</span>
                    <span className="inline-flex items-center gap-1 text-[11px] text-slate-200">
                      <ZoomIn className="h-3 w-3" />
                      View
                    </span>
                  </div>
                  {isCover && (
                    <span className="absolute left-2.5 top-2.5 rounded-md bg-[#0d6e5d] px-2 py-0.5 text-[10px] font-semibold text-white">
                      Vehicle Cover
                    </span>
                  )}
                  {isPdf && (
                    <span className="absolute left-2.5 top-2.5 rounded-md bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-white">
                      PDF
                    </span>
                  )}
                </button>

                <div className="flex flex-1 flex-col justify-between p-3.5 space-y-3">
                  <div>
                    <div className="text-xs font-semibold text-slate-900 truncate">{doc.label}</div>
                    <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                      {formatIndianDate(doc.uploadedAt)} · {formatFileSize(doc.sizeBytes)}
                    </div>
                    {doc.note && (
                      <p className="mt-1 text-[11px] text-slate-600 line-clamp-2">{doc.note}</p>
                    )}
                  </div>

                  {isDeleting ? (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5">
                      <span className="text-[11px] font-medium text-red-700">Delete file?</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          disabled={isBusy}
                          className="rounded px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-white"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteDoc(doc)}
                          disabled={isBusy}
                          className="rounded bg-red-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                        >
                          {isBusy ? '...' : 'Confirm'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-slate-100 pt-2.5">
                      <div className="flex items-center gap-1.5">
                        {url && (
                          <a
                            href={url}
                            download={`${loan.vehicle.rtoNumber.replace(/\s+/g, '-')}-${doc.category.replace(/\s+/g, '-')}.${ext}`}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Download className="h-3 w-3 text-[#0d6e5d]" />
                            Save
                          </a>
                        )}
                        {!isPdf && !isCover && doc.category === 'Auto / Vehicle Photo' && (
                          <button
                            type="button"
                            onClick={() => handleSetVehicleCover(doc)}
                            disabled={isBusy}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                          >
                            <Sparkles className="h-3 w-3 text-[#0d6e5d]" />
                            Use as Cover
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(doc.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50"
                      >
                        <Trash2 className="h-3 w-3" />
                        Delete
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Full-Screen Lightbox Modal */}
      {viewerDoc && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs"
          onClick={() => setViewerDoc(null)}
        >
          <div
            className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
              <div>
                <div className="text-sm font-semibold text-slate-900">
                  {viewerDoc.category} · {viewerDoc.label}
                </div>
                <div className="font-mono text-xs text-slate-500">
                  {loan.borrower.fullName} ({loan.vehicle.rtoNumber}) · Uploaded{' '}
                  {formatIndianDate(viewerDoc.uploadedAt)} · {formatFileSize(viewerDoc.sizeBytes)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setViewerDoc(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                aria-label="Close document preview"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-auto bg-slate-900 p-4 flex items-center justify-center">
              {!docUrls[viewerDoc.id] ? (
                <div className="py-12 text-xs text-slate-300">Loading document from cloud...</div>
              ) : viewerDoc.mimeType === 'application/pdf' ? (
                <iframe
                  src={docUrls[viewerDoc.id]}
                  title={viewerDoc.label}
                  className="h-[68vh] w-full rounded-lg bg-white"
                />
              ) : (
                <img
                  src={docUrls[viewerDoc.id]}
                  alt={viewerDoc.label}
                  className="max-h-[68vh] w-auto rounded-lg object-contain"
                />
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
              <div className="text-xs text-slate-600 truncate max-w-md">
                {viewerDoc.note || 'Stored securely in your cloud document vault.'}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {viewerDoc.mimeType !== 'application/pdf' &&
                  loan.vehicle.imageUrl !== buildCloudDocUrl(viewerDoc.id) && (
                    <button
                      type="button"
                      onClick={() => handleSetVehicleCover(viewerDoc)}
                      disabled={busyDocId === viewerDoc.id}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-[#0d6e5d]" />
                      Set as Vehicle Photo
                    </button>
                  )}
                {docUrls[viewerDoc.id] && (
                  <a
                    href={docUrls[viewerDoc.id]}
                    download={`${loan.vehicle.rtoNumber.replace(/\s+/g, '-')}-${viewerDoc.category.replace(/\s+/g, '-')}.${getFileExtension(viewerDoc.mimeType)}`}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#0d6e5d] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0a574a]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {viewerDoc.mimeType === 'application/pdf' ? 'Download PDF' : 'Download Photo'}
                  </a>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
