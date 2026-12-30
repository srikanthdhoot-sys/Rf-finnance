export interface CompressedImageResult {
  dataUrl: string;
  originalBytes: number;
  compressedBytes: number;
  width: number;
  height: number;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  isPdf: boolean;
}

const MAX_DIMENSION = 1400;
const JPEG_QUALITY = 0.78;
const MAX_PDF_BYTES = 4 * 1024 * 1024; // 4 MB PDF cap

function estimateBase64Bytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return 0;
  const b64 = dataUrl.slice(commaIdx + 1);
  return Math.round((b64.length * 3) / 4);
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the selected file from your device.'));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Could not decode this image file. Please try JPG or PNG.'));
    el.src = src;
  });
}

function isPdfFile(file: File): boolean {
  const nameLower = (file.name || '').toLowerCase();
  return file.type === 'application/pdf' || nameLower.endsWith('.pdf');
}

function looksLikeImageFile(file: File): boolean {
  if (file.type && file.type.startsWith('image/')) return true;
  const nameLower = (file.name || '').toLowerCase();
  // Mobile browsers & WhatsApp downloads sometimes provide empty file.type
  if (!file.type) {
    if (!nameLower || /\.(jpe?g|png|webp|gif|bmp|heic|heif|jfif|avif)$/i.test(nameLower)) {
      return true;
    }
  }
  return false;
}

export interface CompressImageOptions {
  maxDimension?: number;
  jpegQuality?: number;
  maxCompressedBytes?: number;
}

/**
 * Prepares a browser File (camera photo, gallery image, or PDF document) for upload.
 * Images are auto-compressed via canvas to JPEGs; PDFs up to 4 MB are preserved as-is.
 */
export async function compressImageFile(
  file: File,
  options?: CompressImageOptions,
): Promise<CompressedImageResult> {
  const maxDim = options?.maxDimension ?? MAX_DIMENSION;
  const initialQuality = options?.jpegQuality ?? JPEG_QUALITY;
  const maxBytes = options?.maxCompressedBytes ?? 1_800_000;

  if (isPdfFile(file)) {
    if (file.size > MAX_PDF_BYTES) {
      throw new Error('Selected PDF is larger than 4 MB. Please choose a smaller PDF file.');
    }
    const rawDataUrl = await readFileAsDataUrl(file);
    const dataUrl = rawDataUrl.startsWith('data:application/pdf;base64,')
      ? rawDataUrl
      : rawDataUrl.replace(/^data:[^;]*;base64,/, 'data:application/pdf;base64,');
    return {
      dataUrl,
      originalBytes: file.size,
      compressedBytes: file.size,
      width: 0,
      height: 0,
      mimeType: 'application/pdf',
      isPdf: true,
    };
  }

  if (!looksLikeImageFile(file)) {
    throw new Error('Please choose a photo (JPG, PNG, WebP) or a PDF document.');
  }
  if (file.size > 20 * 1024 * 1024) {
    throw new Error('Selected photo is larger than 20 MB. Please choose a smaller photo.');
  }

  let img: HTMLImageElement;
  let objectUrl: string | null = null;
  try {
    objectUrl = URL.createObjectURL(file);
    try {
      img = await loadImageElement(objectUrl);
    } catch {
      // Fallback via FileReader in case blob URL loading fails in a restricted WebView/iframe
      const fallbackDataUrl = await readFileAsDataUrl(file);
      img = await loadImageElement(fallbackDataUrl);
    }

    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (!srcW || !srcH) {
      throw new Error('Invalid image dimensions.');
    }

    let targetW = srcW;
    let targetH = srcH;
    if (srcW > maxDim || srcH > maxDim) {
      const ratio = Math.min(maxDim / srcW, maxDim / srcH);
      targetW = Math.max(1, Math.round(srcW * ratio));
      targetH = Math.max(1, Math.round(srcH * ratio));
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser canvas unavailable for image compression.');
    }

    // White background so transparent PNGs flatten cleanly into JPEG
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    let quality = initialQuality;
    let dataUrl = canvas.toDataURL('image/jpeg', quality);
    let compressedBytes = estimateBase64Bytes(dataUrl);

    // Step down quality if still above target cap
    while (compressedBytes > maxBytes && quality > 0.45) {
      quality -= 0.08;
      dataUrl = canvas.toDataURL('image/jpeg', quality);
      compressedBytes = estimateBase64Bytes(dataUrl);
    }

    return {
      dataUrl,
      originalBytes: file.size,
      compressedBytes,
      width: targetW,
      height: targetH,
      mimeType: 'image/jpeg',
      isPdf: false,
    };
  } finally {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
