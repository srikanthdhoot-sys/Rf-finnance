import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, '..', 'dist');
const port = Number(process.env.PORT || 8080);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

let cachedApiKey = null;
function readFirebaseApiKey() {
  if (cachedApiKey !== null) return cachedApiKey;
  try {
    const cfg = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '..', 'firebase-applet-config.json'), 'utf8'),
    );
    cachedApiKey = typeof cfg?.apiKey === 'string' ? cfg.apiKey.trim() : '';
  } catch {
    cachedApiKey = (process.env.FIREBASE_API_KEY || '').trim();
  }
  return cachedApiKey;
}

async function verifyBearerToken(req) {
  const header = String(req.headers.authorization || '').trim();
  const match = /^Bearer\s+(.+)$/i.exec(header);
  const idToken = match ? match[1].trim() : '';
  const apiKey = readFirebaseApiKey();
  if (!idToken || !apiKey) return null;
  try {
    const r = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      },
    );
    if (!r.ok) return null;
    const data = await r.json();
    return data?.users?.[0]?.localId || null;
  } catch {
    return null;
  }
}

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(self), microphone=(), geolocation=()',
};

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 10 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

function getIndiaTodayIso() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value || '';
  const m = parts.find((p) => p.type === 'month')?.value || '';
  const d = parts.find((p) => p.type === 'day')?.value || '';
  return y && m && d ? `${y}-${m}-${d}` : new Date().toISOString().slice(0, 10);
}

async function handleScanRegister(req, res) {
  const uid = await verifyBearerToken(req);
  if (!uid) {
    return sendJson(res, 401, {
      error: 'Please sign in with Google to use the Register Scanner.',
    });
  }
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return sendJson(res, 503, {
      error: 'Register Scanner is not active yet because GEMINI_API_KEY is not configured on Cloud Run.',
    });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    const code = err?.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
    return sendJson(res, code, { error: 'Invalid or oversized image upload.' });
  }

  const rawDataUrl = typeof body?.dataUrl === 'string' ? body.dataUrl.trim() : '';
  const match =
    /^data:(image\/jpeg|image\/png|image\/webp|application\/pdf);base64,([A-Za-z0-9+/=\r\n]+)$/.exec(
      rawDataUrl,
    );
  if (!match) {
    return sendJson(res, 400, {
      error: 'Please upload a clear register photo (JPG, PNG, WebP) or scanned PDF.',
    });
  }

  const mimeType = match[1];
  const base64Data = match[2].replace(/\s+/g, '');
  const defaults = body?.defaults || {};
  const defaultFirm = String(defaults.firmName || 'Rameshwari Financiers').slice(0, 70);
  const columnHint = String(body?.columnHint || '').slice(0, 240);
  const model = (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
  const prompt = [
    'Digitize this handwritten/printed Indian 3-wheeler auto loan register or ledger folio card for RAMESHWARI FINANCIERS.',
    'For a single-customer ledger folio card return 1 row. Transliterate Hindi/Marathi/Telugu to clean English.',
    'Parse Indian amounts (2,00,000/- -> 200000, 1.5L -> 150000, 85k -> 85000). Dates as YYYY-MM-DD. Today is ' +
      getIndiaTodayIso() +
      '.',
    columnHint ? `Column hint: ${columnHint}` : '',
    `Default firm: ${defaultFirm}`,
    'Return STRICT JSON: {"pageNotes":"","rows":[{"registerPageNo":"","fullName":"","mobile":"","rtoNumber":"","firmName":"","address":"","city":"","area":"","guarantorName":"","guarantorMobile":"","category":"","fuelType":"","make":"","model":"","principalAmount":0,"downPayment":0,"emiAmount":0,"interestRatePa":0,"tenureMonths":0,"frequency":"Monthly","emisPaid":0,"disbursementDate":"","nextDueDate":"","lateFeeDue":0,"confidenceNote":""}]}',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const geminiResp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [{ text: prompt }, { inline_data: { mime_type: mimeType, data: base64Data } }],
            },
          ],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json',
          },
        }),
      },
    );
    if (!geminiResp.ok) {
      if (geminiResp.status === 429) {
        return sendJson(res, 429, {
          error: 'Register Scanner is busy right now (rate limit reached). Please wait 30 seconds and try again.',
        });
      }
      return sendJson(res, 502, {
        error: 'Could not read this register page right now. Please try again.',
      });
    }
    const payload = await geminiResp.json();
    const text = payload?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    const parsed = JSON.parse(text);
    const rows = Array.isArray(parsed?.rows) ? parsed.rows.slice(0, 120) : [];
    return sendJson(res, 200, {
      pageNotes: String(parsed?.pageNotes || '').slice(0, 240),
      rawCount: rows.length,
      rows,
    });
  } catch {
    return sendJson(res, 502, {
      error: 'Could not read this register page right now. Please try again.',
    });
  }
}

function serveStatic(req, res, urlPath) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(urlPath);
  } catch {
    res.writeHead(400, {
      ...SECURITY_HEADERS,
      'content-type': 'text/plain; charset=utf-8',
    });
    res.end('Bad Request');
    return;
  }
  const safePath = path.normalize(decodedPath).replace(/^(\.\.[/\\])+/, '');
  let filePath = path.join(distDir, safePath === '/' ? 'index.html' : safePath);
  if (filePath !== distDir && !filePath.startsWith(distDir + path.sep)) {
    res.writeHead(403, SECURITY_HEADERS);
    res.end('Forbidden');
    return;
  }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(distDir, 'index.html');
  }
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME[ext] || 'application/octet-stream';
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'content-type': contentType,
    'cache-control': ext === '.html' || path.basename(filePath) === 'sw.js' ? 'no-cache' : 'public, max-age=31536000, immutable',
  });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer((req, res) => {
  let url;
  try {
    url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  } catch {
    res.writeHead(400, {
      ...SECURITY_HEADERS,
      'content-type': 'text/plain; charset=utf-8',
    });
    res.end('Bad Request');
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/health') {
    return sendJson(res, 200, {
      ok: true,
      service: 'rf-finnance',
      scannerConfigured: Boolean((process.env.GEMINI_API_KEY || '').trim()),
    });
  }
  if (req.method === 'POST' && url.pathname === '/api/loans/scan-register') {
    void handleScanRegister(req, res);
    return;
  }
  if (url.pathname.startsWith('/api/')) {
    return sendJson(res, 404, { error: 'API endpoint not found.' });
  }
  serveStatic(req, res, url.pathname);
});

server.listen(port, '0.0.0.0', () => {
  console.log(`Rf-finnance Cloud Run server listening on http://0.0.0.0:${port}`);
});
