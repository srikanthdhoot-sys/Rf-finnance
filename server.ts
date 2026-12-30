import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { Request, Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import type {
  FuelType,
  RepaymentFrequency,
  VehicleCategory,
} from './src/types/finance.ts';
import { getIndiaTodayIso, roundINR } from './src/lib/financeMath.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MAX_DOC_BYTES = Math.floor(2.5 * 1024 * 1024);
const MAX_PDF_DOC_BYTES = Math.floor(4.5 * 1024 * 1024);

const DEFAULT_FIRMS = [
  'Rameshwari Financiers',
  'Rameshwari Auto Credit',
  'Rameshwari Mobility Finance',
];

function cleanText(input: unknown, maxLen: number): string {
  if (typeof input !== 'string') return '';
  return input.trim().replace(/\s+/g, ' ').slice(0, maxLen);
}

function parseAndValidateImageDataUrl(raw: unknown): {
  buffer: Buffer;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  ext: 'jpg' | 'png' | 'webp' | 'pdf';
} | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length > 6_500_000) return null;
  const match =
    /^data:(image\/jpeg|image\/png|image\/webp|application\/pdf);base64,([A-Za-z0-9+/=\r\n]+)$/.exec(
      trimmed,
    );
  if (!match) return null;

  const mimeType = match[1] as 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  const base64Body = match[2].replace(/\s+/g, '');
  const buffer = Buffer.from(base64Body, 'base64');
  const maxAllowed = mimeType === 'application/pdf' ? MAX_PDF_DOC_BYTES : MAX_DOC_BYTES;
  if (buffer.length < 16 || buffer.length > maxAllowed) return null;

  if (mimeType === 'application/pdf') {
    if (buffer.subarray(0, 5).toString('ascii') !== '%PDF-') return null;
    return { buffer, mimeType, ext: 'pdf' };
  }
  if (mimeType === 'image/jpeg') {
    if (buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) return null;
    return { buffer, mimeType, ext: 'jpg' };
  }
  if (mimeType === 'image/png') {
    if (
      buffer[0] !== 0x89 ||
      buffer[1] !== 0x50 ||
      buffer[2] !== 0x4e ||
      buffer[3] !== 0x47
    ) {
      return null;
    }
    return { buffer, mimeType, ext: 'png' };
  }
  if (
    buffer.subarray(0, 4).toString('ascii') !== 'RIFF' ||
    buffer.subarray(8, 12).toString('ascii') !== 'WEBP'
  ) {
    return null;
  }
  return { buffer, mimeType, ext: 'webp' };
}

let cachedGeminiClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  if (!cachedGeminiClient) {
    cachedGeminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedGeminiClient;
}

let cachedFirebaseApiKey: string | null = null;

function readFirebaseApiKey(): string {
  if (cachedFirebaseApiKey !== null) return cachedFirebaseApiKey;
  try {
    const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { apiKey?: unknown };
    cachedFirebaseApiKey = typeof cfg.apiKey === 'string' ? cfg.apiKey.trim() : '';
  } catch {
    cachedFirebaseApiKey = (process.env.FIREBASE_API_KEY || '').trim();
  }
  return cachedFirebaseApiKey;
}

async function verifyFirebaseBearerToken(req: Request): Promise<string | null> {
  const authHeader = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  const idToken = match ? match[1].trim() : '';
  if (!idToken) return null;

  const apiKey = readFirebaseApiKey();
  if (!apiKey) return null;

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      },
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as { users?: { localId?: string }[] };
    return data.users?.[0]?.localId || null;
  } catch {
    return null;
  }
}

const REGISTER_SCAN_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    pageNotes: {
      type: 'string',
      description:
        'Brief 1-sentence note about the page quality, detected columns, or anything unreadable.',
    },
    rows: {
      type: 'array',
      description:
        'Every customer loan row visible on the register page (1 row for a single-customer ledger folio card).',
      items: {
        type: 'object',
        properties: {
          registerPageNo: { type: 'string' },
          fullName: { type: 'string' },
          mobile: { type: 'string' },
          rtoNumber: { type: 'string' },
          firmName: { type: 'string' },
          address: { type: 'string' },
          city: { type: 'string' },
          area: { type: 'string' },
          guarantorName: { type: 'string' },
          guarantorMobile: { type: 'string' },
          category: { type: 'string' },
          fuelType: { type: 'string' },
          make: { type: 'string' },
          model: { type: 'string' },
          principalAmount: { type: 'number' },
          downPayment: { type: 'number' },
          emiAmount: { type: 'number' },
          interestRatePa: { type: 'number' },
          tenureMonths: { type: 'number' },
          frequency: { type: 'string' },
          emisPaid: { type: 'number' },
          disbursementDate: { type: 'string' },
          firstDueDate: { type: 'string' },
          nextDueDate: { type: 'string' },
          lateFeeDue: { type: 'number' },
          confidenceNote: { type: 'string' },
        },
        required: ['fullName'],
      },
    },
  },
  required: ['rows'],
};

async function startServer(): Promise<void> {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    next();
  });
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'rf-finnance',
      scannerConfigured: Boolean(getGeminiClient()),
    });
  });

  // Auth-guarded Gemini Vision endpoint for paper register photo / PDF scanning
  app.post('/api/loans/scan-register', async (req: Request, res: Response) => {
    const authedUid = await verifyFirebaseBearerToken(req);
    if (!authedUid) {
      res.status(401).json({
        error: 'Please sign in with Google to use the Register Scanner.',
      });
      return;
    }

    const parsedFile = parseAndValidateImageDataUrl(req.body?.dataUrl);
    if (!parsedFile) {
      res.status(400).json({
        error:
          'Please upload a clear register photo (JPG, PNG, WebP under 2.5 MB) or scanned PDF (under 4.5 MB).',
      });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'Register Scanner is not active yet because GEMINI_API_KEY is not configured on the server.',
      });
      return;
    }

    const rawDefaults = (req.body?.defaults ?? {}) as Record<string, unknown>;
    const defaultFirm = cleanText(rawDefaults.firmName, 70) || DEFAULT_FIRMS[0];
    const defaultCity = cleanText(rawDefaults.city, 40);
    const allowedCategories: VehicleCategory[] = [
      'Passenger Auto',
      'E-Rickshaw',
      'Cargo 3-Wheeler',
    ];
    const allowedFuels: FuelType[] = ['CNG', 'Electric', 'Diesel', 'LPG', 'Petrol'];
    const allowedFreqs: RepaymentFrequency[] = ['Monthly', 'Weekly'];

    const defaultCategory: VehicleCategory = allowedCategories.includes(
      rawDefaults.category as VehicleCategory,
    )
      ? (rawDefaults.category as VehicleCategory)
      : 'Passenger Auto';
    const defaultFuel: FuelType = allowedFuels.includes(rawDefaults.fuelType as FuelType)
      ? (rawDefaults.fuelType as FuelType)
      : 'CNG';
    const defaultFreq: RepaymentFrequency = allowedFreqs.includes(
      rawDefaults.frequency as RepaymentFrequency,
    )
      ? (rawDefaults.frequency as RepaymentFrequency)
      : 'Monthly';
    const defaultRate =
      Number.isFinite(Number(rawDefaults.interestRatePa)) &&
      Number(rawDefaults.interestRatePa) >= 1 &&
      Number(rawDefaults.interestRatePa) <= 48
        ? Number(rawDefaults.interestRatePa)
        : 18;
    const defaultTenure =
      Number.isFinite(Number(rawDefaults.tenureMonths)) &&
      Number(rawDefaults.tenureMonths) >= 3 &&
      Number(rawDefaults.tenureMonths) <= 60
        ? Math.round(Number(rawDefaults.tenureMonths))
        : 24;

    const columnHint = cleanText(req.body?.columnHint, 240);
    const todayIso = getIndiaTodayIso();

    const systemInstruction = [
      'You are an expert Indian vehicle-finance clerk digitizing handwritten and printed 3-wheeler auto loan registers and ledger folio cards for RAMESHWARI FINANCIERS.',
      'Carefully inspect the attached image or PDF. It may be EITHER a multi-row register OR a single-customer hire-purchase ledger folio card (return EXACTLY 1 row for a single-customer card).',
      'Skip headers, totals, blank rows, and struck-out entries. Transliterate Hindi/Marathi/Telugu/other scripts into Title Case English.',
      'Parse Indian numbers (2,00,000/- -> 200000, 1.25L -> 125000, 85k -> 85000). Extract 10-digit mobile numbers and full RTO numbers carefully.',
      'Return annual Simple Interest (% p.a.); convert monthly % to annual (2% pm -> 24). Use YYYY-MM-DD dates (DD/MM/YY -> 20YY-MM-DD). Today is ' +
        todayIso +
        '.',
      'Do NOT invent missing values. Leave absent text "" and absent numbers 0. Flag unclear characters in confidenceNote.',
    ].join('\n');

    const userPromptParts = [
      'Extract the customer loan entry (or all customer rows if this is a multi-row register) from this paper page.',
      columnHint ? `User hint about columns on this page: "${columnHint}"` : '',
      `Default firm if not written: ${defaultFirm}.`,
    ].filter(Boolean);

    const base64Data = parsedFile.buffer.toString('base64');
    const mediaBlock =
      parsedFile.mimeType === 'application/pdf'
        ? { type: 'document' as const, mime_type: parsedFile.mimeType, data: base64Data }
        : { type: 'image' as const, mime_type: parsedFile.mimeType, data: base64Data };

    const SCAN_TIMEOUT_MS = 25_000;
    const startedAt = Date.now();
    let responseText = '';
    let lastError: unknown = null;
    let timedOut = false;

    for (let attempt = 0; attempt < 2; attempt++) {
      const remainingMs = SCAN_TIMEOUT_MS - (Date.now() - startedAt);
      if (remainingMs <= 1500) {
        timedOut = true;
        break;
      }

      const controller = new AbortController();
      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          controller.abort();
          const timeoutErr = new Error('SCAN_TIMEOUT');
          timeoutErr.name = 'TimeoutError';
          reject(timeoutErr);
        }, remainingMs);
      });

      try {
        const interaction = await Promise.race([
          ai.interactions.create(
            {
              model: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
              input: [
                mediaBlock,
                { type: 'text', text: userPromptParts.join('\n') },
              ],
              system_instruction: systemInstruction,
              generation_config: { thinking_level: 'medium' },
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: REGISTER_SCAN_RESPONSE_SCHEMA,
              },
              store: false,
            },
            { signal: controller.signal },
          ),
          timeoutPromise,
        ]);
        responseText = interaction.output_text || '';
        lastError = null;
        timedOut = false;
        break;
      } catch (err: unknown) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        if ((err instanceof Error && err.name === 'TimeoutError') || /SCAN_TIMEOUT/i.test(msg)) {
          timedOut = true;
          break;
        }
        const status =
          typeof err === 'object' && err !== null && 'status' in err
            ? Number((err as { status?: unknown }).status)
            : 0;
        const isTransient =
          status === 503 ||
          status === 502 ||
          status === 504 ||
          /503|UNAVAILABLE|overloaded|ETIMEDOUT|ECONNRESET|fetch failed/i.test(msg);
        if (isTransient && attempt < 1 && Date.now() - startedAt < 12_000) {
          await new Promise((r) => setTimeout(r, 600));
          continue;
        }
        break;
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
      }
    }

    if (timedOut) {
      res.status(504).json({
        error: 'Scanning timed out after 25 seconds. Please retry with a clearer photo.',
      });
      return;
    }

    if (lastError) {
      const msg = lastError instanceof Error ? lastError.message : String(lastError);
      const status =
        typeof lastError === 'object' && lastError !== null && 'status' in lastError
          ? Number((lastError as { status?: unknown }).status)
          : 0;
      console.error('Register scan error:', msg);
      if (status === 403 || status === 401 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)) {
        res.status(403).json({
          error: 'Gemini API key was rejected. Please verify GEMINI_API_KEY on the server.',
        });
        return;
      }
      if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(msg)) {
        res.status(429).json({
          error: 'Scanner rate limit reached. Please wait 20 seconds and try again.',
        });
        return;
      }
      res.status(502).json({
        error: 'Could not read this register page right now. Please try again.',
      });
      return;
    }

    let parsedJson: { pageNotes?: unknown; rows?: unknown[] } | null = null;
    try {
      parsedJson = JSON.parse(responseText) as { pageNotes?: unknown; rows?: unknown[] };
    } catch {
      const firstBrace = responseText.indexOf('{');
      const lastBrace = responseText.lastIndexOf('}');
      if (firstBrace !== -1 && lastBrace > firstBrace) {
        try {
          parsedJson = JSON.parse(responseText.slice(firstBrace, lastBrace + 1)) as {
            pageNotes?: unknown;
            rows?: unknown[];
          };
        } catch {
          parsedJson = null;
        }
      }
    }

    if (!parsedJson || !Array.isArray(parsedJson.rows)) {
      res.status(422).json({
        error: 'Could not detect a readable customer table on this page.',
      });
      return;
    }

    const normalizeIso = (val: unknown): string => {
      const raw = cleanText(val, 20);
      let candidate = raw;
      const dmy = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/.exec(raw);
      if (dmy) {
        const dd = dmy[1].padStart(2, '0');
        const mm = dmy[2].padStart(2, '0');
        const yy = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
        candidate = `${yy}-${mm}-${dd}`;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(candidate)) return '';
      const d = new Date(`${candidate}T12:00:00.000Z`);
      if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== candidate) return '';
      if (candidate < '2015-01-01' || candidate > '2035-12-31') return '';
      return candidate;
    };

    const subtractOneMonthIso = (iso: string): string => {
      const [y, m, day] = iso.split('-').map(Number);
      const prevYear = m === 1 ? y - 1 : y;
      const prevMonth = m === 1 ? 12 : m - 1;
      const maxDay = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
      return `${String(prevYear).padStart(4, '0')}-${String(prevMonth).padStart(2, '0')}-${String(Math.min(day, maxDay)).padStart(2, '0')}`;
    };

    const normalizeMobile = (val: unknown): string => {
      const digits = cleanText(val, 24).replace(/\D/g, '');
      return digits.length >= 10 ? digits.slice(-10) : digits;
    };

    const sanitizedRows = parsedJson.rows
      .slice(0, 120)
      .map((item) => {
        const row = (item ?? {}) as Record<string, unknown>;
        const rawCat = cleanText(row.category, 30);
        const rawFuel = cleanText(row.fuelType, 30);
        const rawFreq = cleanText(row.frequency, 20);
        const frequency: RepaymentFrequency = allowedFreqs.includes(rawFreq as RepaymentFrequency)
          ? (rawFreq as RepaymentFrequency)
          : defaultFreq;
        const principalAmount =
          Number.isFinite(Number(row.principalAmount)) && Number(row.principalAmount) > 0
            ? roundINR(Number(row.principalAmount))
            : 0;
        const tenureMonths =
          Number.isFinite(Number(row.tenureMonths)) &&
          Number(row.tenureMonths) >= 3 &&
          Number(row.tenureMonths) <= 60
            ? Math.round(Number(row.tenureMonths))
            : defaultTenure;
        const emiAmount =
          Number.isFinite(Number(row.emiAmount)) && Number(row.emiAmount) > 0
            ? roundINR(Number(row.emiAmount))
            : 0;
        const rawRate = Number(row.interestRatePa);
        let interestRatePa = defaultRate;
        let derivedRateNote = '';
        if (Number.isFinite(rawRate) && rawRate >= 0.5 && rawRate <= 48) {
          interestRatePa = Math.round(rawRate * 100) / 100;
        } else if (principalAmount >= 5000 && emiAmount > 0) {
          const totalEmis =
            frequency === 'Weekly'
              ? Math.max(4, Math.round((tenureMonths * 52) / 12))
              : tenureMonths;
          const impliedTotalPayable = emiAmount * totalEmis;
          if (impliedTotalPayable >= principalAmount) {
            const years = tenureMonths / 12;
            const derivedRate =
              years > 0 ? ((impliedTotalPayable - principalAmount) / principalAmount / years) * 100 : 0;
            if (Number.isFinite(derivedRate) && derivedRate >= 0 && derivedRate <= 48) {
              interestRatePa = Math.round(derivedRate * 100) / 100;
              derivedRateNote = `Rate ${interestRatePa}% p.a. derived from EMI`;
            }
          }
        }

        let disbursementDate = normalizeIso(row.disbursementDate);
        const firstDueDate = normalizeIso(row.firstDueDate);
        let dateCheckNote = '';
        if (frequency === 'Monthly' && firstDueDate) {
          const expectedStart = subtractOneMonthIso(firstDueDate);
          if (!disbursementDate) {
            disbursementDate = expectedStart;
            dateCheckNote = 'Start date set from Row 1 due date';
          }
        }

        return {
          registerPageNo: cleanText(row.registerPageNo, 60),
          firmName: cleanText(row.firmName, 70) || defaultFirm,
          fullName: cleanText(row.fullName, 70),
          mobile: normalizeMobile(row.mobile),
          rtoNumber: cleanText(row.rtoNumber, 24).toUpperCase(),
          address: cleanText(row.address, 240),
          city: cleanText(row.city, 40) || defaultCity,
          area: cleanText(row.area, 60),
          guarantorName: cleanText(row.guarantorName, 70),
          guarantorMobile: normalizeMobile(row.guarantorMobile),
          category: allowedCategories.includes(rawCat as VehicleCategory)
            ? (rawCat as VehicleCategory)
            : defaultCategory,
          fuelType: allowedFuels.includes(rawFuel as FuelType)
            ? (rawFuel as FuelType)
            : defaultFuel,
          make: cleanText(row.make, 30),
          model: cleanText(row.model, 40),
          principalAmount,
          downPayment:
            Number.isFinite(Number(row.downPayment)) && Number(row.downPayment) > 0
              ? roundINR(Number(row.downPayment))
              : 0,
          emiAmount,
          interestRatePa,
          tenureMonths,
          frequency,
          emisPaid:
            Number.isFinite(Number(row.emisPaid)) && Number(row.emisPaid) > 0
              ? Math.round(Number(row.emisPaid))
              : 0,
          disbursementDate,
          nextDueDate: normalizeIso(row.nextDueDate),
          lateFeeDue:
            Number.isFinite(Number(row.lateFeeDue)) && Number(row.lateFeeDue) > 0
              ? roundINR(Number(row.lateFeeDue))
              : 0,
          confidenceNote: cleanText(
            [cleanText(row.confidenceNote, 180), derivedRateNote, dateCheckNote]
              .filter(Boolean)
              .join(' · '),
            180,
          ),
        };
      })
      .filter((r) => r.fullName.length > 0 || r.mobile.length > 0 || r.principalAmount > 0);

    res.json({
      pageNotes: cleanText(parsedJson.pageNotes, 240),
      rawCount: parsedJson.rows.length,
      rows: sanitizedRows,
    });
  });

  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`RAMESHWARI FINANCIERS server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
