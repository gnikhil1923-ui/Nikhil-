import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { INDIAN_MEDICINE_MASTER } from './src/data/indianMedicineMaster.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function normalizeGstRate(raw: unknown): 0 | 5 | 12 | 18 {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return 12;
  if (num === 0) return 0;
  // Handle single-column CGST/SGST half-rates (2.5% -> 5%, 6% -> 12%, 9% -> 18%)
  if (num === 2.5 || num === 5) return 5;
  if (num === 6 || num === 12) return 12;
  if (num === 9 || num === 18) return 18;
  const slabs: Array<0 | 5 | 12 | 18> = [0, 5, 12, 18];
  let best: 0 | 5 | 12 | 18 = 12;
  let bestDiff = Number.POSITIVE_INFINITY;
  for (const s of slabs) {
    const d = Math.abs(num - s);
    if (d < bestDiff) {
      bestDiff = d;
      best = s;
    }
  }
  return best;
}

function normalizeExpiry(raw: unknown): string {
  const str = String(raw ?? '').trim();
  const mmYy = str.match(/(\d{1,2})\s*[/-]\s*(\d{2,4})/);
  if (mmYy) {
    const mmNum = Math.min(12, Math.max(1, parseInt(mmYy[1], 10)));
    const mm = String(mmNum).padStart(2, '0');
    const yy = mmYy[2].length === 4 ? mmYy[2].slice(2) : mmYy[2].padStart(2, '0');
    return `${mm}/${yy}`;
  }
  return '09/28';
}

function normalizeSchedule(raw: unknown): 'OTC' | 'H' | 'H1' | 'X' {
  const val = String(raw ?? '').trim().toUpperCase();
  if (val === 'H') return 'H';
  if (val === 'H1') return 'H1';
  if (val === 'X') return 'X';
  return 'OTC';
}

function normalizePackUnit(raw: unknown): string {
  const val = String(raw ?? '').trim().toLowerCase();
  if (!val) return 'Tab';
  if (val.startsWith('tab')) return 'Tab';
  if (val.startsWith('cap')) return 'Cap';
  if (val === 'syp' || val.includes('syrup')) return 'Syp';
  if (val === 'susp' || val.includes('susp')) return 'Susp';
  if (val.startsWith('drop') || val === 'drp') return 'Drop';
  if (val.startsWith('inj')) return 'Inj';
  if (val.startsWith('vial')) return 'Vial';
  if (val.startsWith('amp')) return 'Amp';
  if (val.startsWith('oint') || val.includes('cream') || val === 'crm') return 'Oint';
  if (val === 'gel') return 'Gel';
  if (val.startsWith('lot')) return 'Lotion';
  if (val.startsWith('spray')) return 'Spray';
  if (val.startsWith('pow') || val === 'pwd') return 'Powder';
  if (val.startsWith('sac')) return 'Sachet';
  if (val.startsWith('inh') || val.includes('rotacap') || val.includes('resp')) return 'Inhaler';
  if (val === 'pen') return 'Pen';
  if (val === 'ml') return 'ml';
  if (val === 'gm' || val === 'g' || val === 'gms' || val === 'gram') return 'gm';
  if (val.startsWith('bot') || val === 'btl') return 'Bottle';
  if (val.startsWith('tube')) return 'Tube';
  if (val.startsWith('pack') || val === 'kit') return 'Pack';
  if (val.startsWith('pc')) return 'Pcs';
  return 'Tab';
}

function normAlphaNum(raw: unknown): string {
  return String(raw ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function needsSaltLookup(medicineName: string, salt: string): boolean {
  const cleanSalt = salt.trim();
  if (!cleanSalt) return true;
  const ns = normAlphaNum(cleanSalt);
  if (!ns || ns === 'generic' || ns === 'standardcomposition' || ns === 'unknown' || ns === 'na') {
    return true;
  }
  const nm = normAlphaNum(medicineName);
  return Boolean(nm) && ns === nm;
}

function normalizeBrandLookupKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\b(tablets?|tabs?|capsules?|caps?|syrups?|syps?|suspensions?|susps?|injections?|injs?|ointments?|oints?|creams?|gels?|lotions?|drops?|drps?|sprays?|powders?|sachets?|inhalers?|respules?|rotacaps?|pens?|bottles?|tubes?|packs?|pcs?)\b/g, ' ')
    .replace(/[^a-z0-9]/g, '');
}

const LOCAL_MASTER_BY_KEY = (() => {
  const map = new Map<string, (typeof INDIAN_MEDICINE_MASTER)[number]>();
  for (const item of INDIAN_MEDICINE_MASTER) {
    const exact = normAlphaNum(item.name);
    if (exact && !map.has(exact)) map.set(exact, item);
    const brandOnly = normalizeBrandLookupKey(item.name);
    if (brandOnly && !map.has(brandOnly)) map.set(brandOnly, item);
  }
  return map;
})();

function findLocalMasterMatch(medicineName: string) {
  const exact = normAlphaNum(medicineName);
  if (exact && LOCAL_MASTER_BY_KEY.has(exact)) {
    return LOCAL_MASTER_BY_KEY.get(exact);
  }
  const brandOnly = normalizeBrandLookupKey(medicineName);
  if (brandOnly && LOCAL_MASTER_BY_KEY.has(brandOnly)) {
    return LOCAL_MASTER_BY_KEY.get(brandOnly);
  }
  return undefined;
}

interface CachedSaltRecord {
  salt: string;
  manufacturer: string;
  sourceTitle?: string;
  sourceUrl?: string;
}

const SERVER_SALT_CACHE = new Map<string, CachedSaltRecord>();

function getCachedServerSalt(medicineName: string): CachedSaltRecord | undefined {
  const exact = normAlphaNum(medicineName);
  if (exact && SERVER_SALT_CACHE.has(exact)) {
    return SERVER_SALT_CACHE.get(exact);
  }
  return undefined;
}

function setCachedServerSalt(medicineName: string, entry: CachedSaltRecord): void {
  const exact = normAlphaNum(medicineName);
  if (!exact || !entry.salt || needsSaltLookup(medicineName, entry.salt)) return;
  if (SERVER_SALT_CACHE.size > 2000) {
    const firstKey = SERVER_SALT_CACHE.keys().next().value;
    if (firstKey) SERVER_SALT_CACHE.delete(firstKey);
  }
  SERVER_SALT_CACHE.set(exact, entry);
}

function extractGroundingWebSource(response: unknown): { sourceTitle?: string; sourceUrl?: string } {
  const resObj = response as {
    candidates?: Array<{
      groundingMetadata?: {
        groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
      };
    }>;
  };
  const chunks = resObj?.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return {};
  for (const c of chunks) {
    const uri = String(c?.web?.uri ?? '').trim();
    const title = String(c?.web?.title ?? '').trim();
    if (uri && (uri.startsWith('https://') || uri.startsWith('http://'))) {
      return {
        sourceUrl: uri,
        sourceTitle: title || uri.replace(/^https?:\/\/(www\.)?/, '').split('/')[0],
      };
    }
  }
  return {};
}

function extractSafeJsonObject(rawText: string): Record<string, unknown> | null {
  const cleaned = rawText
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  if (!cleaned) return null;

  const tryParse = (s: string): Record<string, unknown> | null => {
    try {
      const obj = JSON.parse(s);
      return obj && typeof obj === 'object' && !Array.isArray(obj)
        ? (obj as Record<string, unknown>)
        : null;
    } catch {
      try {
        const obj = JSON.parse(s.replace(/,\s*([}\]])/g, '$1'));
        return obj && typeof obj === 'object' && !Array.isArray(obj)
          ? (obj as Record<string, unknown>)
          : null;
      } catch {
        return null;
      }
    }
  };

  const direct = tryParse(cleaned);
  if (direct) return direct;

  const first = cleaned.indexOf('{');
  const last = cleaned.lastIndexOf('}');
  if (first >= 0 && last > first) {
    return tryParse(cleaned.slice(first, last + 1));
  }
  return null;
}

function parseRetryAfterSeconds(err: unknown): number | undefined {
  const errObj = err as { status?: number; message?: string };
  const msg = String(errObj?.message || '');

  // Check JSON RetryInfo ("retryDelay": "25s")
  const retryDelayJson = msg.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i);
  if (retryDelayJson) {
    return Math.ceil(Number(retryDelayJson[1]));
  }

  // Check text ("Please retry in 25.374556661s.")
  const retryText = msg.match(/retry in\s+(\d+(?:\.\d+)?)s/i);
  if (retryText) {
    return Math.ceil(Number(retryText[1]));
  }

  return undefined;
}

function getGeminiErrorStatus(err: unknown): number {
  const errObj = err as { status?: number; message?: string };
  if (typeof errObj?.status === 'number' && errObj.status >= 400) {
    return errObj.status;
  }
  const msg = String(errObj?.message || '').trim();
  if (msg.startsWith('{')) {
    try {
      const parsed = JSON.parse(msg) as { error?: { code?: number } };
      if (typeof parsed?.error?.code === 'number' && parsed.error.code >= 400) {
        return parsed.error.code;
      }
    } catch {
      // ignore parse failure
    }
  }
  return 500;
}

interface ParsedBillPayload {
  distributorName?: string;
  invoiceNo?: string;
  invoiceDate?: string;
  billNetAmount?: number;
  billDiscountAmount?: number;
  roundOff?: number;
  items?: Array<Record<string, unknown>>;
}

function safeParseExtractedBillJson(rawText: string): ParsedBillPayload | null {
  let cleaned = rawText
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();

  if (!cleaned) return null;

  // Collapse pathological whitespace runs (e.g., 65KB space padding loops)
  cleaned = cleaned.replace(/[ \t]{12,}/g, ' ');

  const tryParseJson = (text: string): unknown => {
    try {
      return JSON.parse(text);
    } catch {
      const noTrailingCommas = text.replace(/,\s*([}\]])/g, '$1');
      try {
        return JSON.parse(noTrailingCommas);
      } catch {
        return null;
      }
    }
  };

  const direct = tryParseJson(cleaned);
  if (direct && typeof direct === 'object') {
    if (Array.isArray(direct)) {
      return { items: direct as Array<Record<string, unknown>> };
    }
    return direct as ParsedBillPayload;
  }

  // Try extracting JSON object bounded by first '{' and last '}'
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const sliced = tryParseJson(cleaned.slice(firstBrace, lastBrace + 1));
    if (sliced && typeof sliced === 'object' && !Array.isArray(sliced)) {
      return sliced as ParsedBillPayload;
    }
  }

  const extractStringProp = (key: string): string => {
    const re = new RegExp(`"${key}"\\s*:\\s*"((?:\\\\.|[^"\\\\]){0,200})"`);
    const m = cleaned.match(re);
    if (!m) return '';
    try {
      return JSON.parse(`"${m[1]}"`) as string;
    } catch {
      return m[1];
    }
  };

  const itemsMatch = cleaned.match(/"items"\s*:\s*\[/);
  const arrayStart =
    itemsMatch && itemsMatch.index !== undefined
      ? itemsMatch.index + itemsMatch[0].length
      : cleaned.startsWith('[')
      ? 1
      : -1;
  if (arrayStart < 0) {
    return null;
  }

  const recoveredItems: Array<Record<string, unknown>> = [];
  let inString = false;
  let escaped = false;
  let depth = 0;
  let objStart = -1;

  for (let i = arrayStart; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inString) {
      if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      if (depth === 0) {
        objStart = i;
      }
      depth += 1;
    } else if (ch === '}') {
      if (depth > 0) {
        depth -= 1;
        if (depth === 0 && objStart >= 0) {
          const objSlice = cleaned.slice(objStart, i + 1);
          if (objSlice.length <= 16000) {
            const parsedObj = tryParseJson(objSlice);
            if (
              parsedObj &&
              typeof parsedObj === 'object' &&
              !Array.isArray(parsedObj) &&
              String((parsedObj as Record<string, unknown>).medicineName ?? '').trim()
            ) {
              recoveredItems.push(parsedObj as Record<string, unknown>);
            }
          }
          objStart = -1;
        }
      }
    } else if (ch === ']' && depth === 0) {
      break;
    }
  }

  if (recoveredItems.length === 0) {
    return null;
  }

  const extractNumProp = (key: string): number | undefined => {
    const re = new RegExp(`"${key}"\\s*:\\s*(-?\\d+(?:\\.\\d+)?)`);
    const m = cleaned.match(re);
    if (!m) return undefined;
    const n = Number(m[1]);
    return Number.isFinite(n) ? n : undefined;
  };

  return {
    distributorName: extractStringProp('distributorName'),
    invoiceNo: extractStringProp('invoiceNo'),
    invoiceDate: extractStringProp('invoiceDate'),
    billNetAmount: extractNumProp('billNetAmount'),
    billDiscountAmount: extractNumProp('billDiscountAmount'),
    roundOff: extractNumProp('roundOff'),
    items: recoveredItems,
  };
}

function formatGeminiErrorMessage(err: unknown): {
  status: number;
  message: string;
  retryAfterSeconds?: number;
} {
  if (err instanceof SyntaxError) {
    return {
      status: 422,
      message: 'Could not completely parse the AI response for this bill. Please retry or upload a clearer / cropped photo.',
    };
  }

  const errObj = err as { status?: number; message?: string };
  const status = getGeminiErrorStatus(err);
  const retryAfterSeconds = parseRetryAfterSeconds(err);
  let rawMsg =
    errObj?.message ||
    'Could not read the uploaded bill. Please try a clearer photo or PDF.';

  // Unwrap nested JSON error string returned by @google/genai if present
  if (rawMsg.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(rawMsg) as { error?: { message?: string; code?: number } };
      if (parsed?.error?.message) {
        rawMsg = parsed.error.message;
      }
    } catch {
      // Keep rawMsg as-is
    }
  }

  if (status === 422 || /incomplete_bill_json/i.test(rawMsg)) {
    return {
      status: 422,
      message: 'Could not completely read this bill image. Please tap Retry or upload a clearer / cropped photo.',
    };
  }

  if (status === 503 || /high demand|unavailable|overloaded/i.test(rawMsg)) {
    return {
      status: 503,
      message: 'AI bill scanner is temporarily busy (high demand). Please tap Retry in a few seconds.',
      retryAfterSeconds: retryAfterSeconds ?? 5,
    };
  }
  if (status === 429 || /resource_exhausted|quota|rate limit/i.test(rawMsg)) {
    const waitHint = retryAfterSeconds
      ? ` Please wait ~${retryAfterSeconds}s and retry`
      : ' Please wait a few seconds and retry';
    return {
      status: 429,
      retryAfterSeconds: retryAfterSeconds ?? 25,
      message: `Gemini API rate limit reached for this minute.${waitHint}, or check Settings > Secrets to use a billing-enabled API key for higher limits.`,
    };
  }
  if (status === 400 && /api_key_invalid|api key/i.test(rawMsg)) {
    return {
      status: 400,
      message: 'GEMINI_API_KEY appears invalid. Please verify it in Settings > Secrets.',
    };
  }
  if (status === 403 || /permission_denied/i.test(rawMsg)) {
    return {
      status: 403,
      message: 'Permission denied by Gemini API. Please check your key in Settings > Secrets.',
    };
  }
  return { status, message: rawMsg };
}

function isRetryableGeminiError(err: unknown): boolean {
  if (err instanceof SyntaxError) return true;
  const status = getGeminiErrorStatus(err);
  const msg = String((err as { message?: string })?.message || '');
  return (
    status === 503 ||
    status === 429 ||
    status === 502 ||
    status === 504 ||
    status === 422 ||
    status === 408 ||
    /resource_exhausted|quota|rate limit|high demand|unavailable|overloaded|timeout|timed out|aborted|econnreset|etimedout|incomplete_bill_json/i.test(
      msg
    )
  );
}

async function runWithTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      fn(controller.signal),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(
            Object.assign(new Error(`Gemini request timed out after ${timeoutMs}ms`), {
              status: 504,
            })
          );
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '50mb' }));
  let hydrogenCooldownUntil = 0;

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/stock/extract-bill', async (req, res) => {
    try {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        res.status(500).json({
          error:
            'GEMINI_API_KEY is not configured. Please check your key in Settings > Secrets.',
        });
        return;
      }

      const { fileBase64, mimeType, existingMedicines } = req.body as {
        fileBase64?: string;
        mimeType?: string;
        existingMedicines?: Array<{
          id: string;
          name: string;
          salt: string;
          packSize: number;
        }>;
      };

      if (!fileBase64 || typeof fileBase64 !== 'string') {
        res.status(400).json({ error: 'Uploaded file data is missing.' });
        return;
      }

      const normalizedMime = String(mimeType || '').toLowerCase();
      if (!ALLOWED_MIME_TYPES.has(normalizedMime)) {
        res.status(400).json({
          error: 'Unsupported file format. Please upload a PDF or a photo (JPG/PNG/WEBP/HEIC).',
        });
        return;
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const cleanCatalog = Array.isArray(existingMedicines)
        ? existingMedicines
            .filter((m) => m && typeof m.id === 'string' && typeof m.name === 'string' && m.name.trim())
            .slice(0, 160)
            .map((m) => ({
              id: m.id.trim().slice(0, 64),
              name: m.name.trim().slice(0, 60),
              salt: String(m.salt ?? '').trim().slice(0, 60),
              packSize: Math.max(1, Math.round(Number(m.packSize) || 1)),
            }))
        : [];
      const validCatalogIds = new Set(cleanCatalog.map((m) => m.id));
      const catalogText =
        cleanCatalog.length > 0
          ? `\n\nStore Medicine Catalog (match abbreviated bill names ONLY when confident, otherwise return ""):\n${cleanCatalog
              .map((m) => `${m.id} | ${m.name} | ${m.packSize} | ${m.salt}`)
              .join('\n')}`
          : '';

      const systemInstruction =
        'You are an expert Indian wholesale pharmacy invoice OCR & Marg ERP data-entry auditor. Read EVERY printed line item accurately without skipping rows, never swap columns (especially PTR vs MRP, QTY vs FREE, Batch vs Expiry, CGST/SGST vs total GST%), and cross-check row math against printed AMOUNT. Return strict valid JSON only.';

      const promptText = `Extract the wholesale invoice header and ALL medicine line items from this Indian pharmacy bill (Marg / Vyapar / Medivision / GST format).

Header Rules:
- distributorName: seller/distributor firm name printed in header (not the buyer/retail shop name).
- invoiceNo: exact bill/invoice number (Inv No / Bill No).
- invoiceDate: header bill date (YYYY-MM-DD or printed DD/MM/YYYY).
- billNetAmount: printed FINAL PARTY TOTAL / Grand Total / Net Payable (0 if absent, or if page says "Continued..." without final grand total).
- billDiscountAmount: ONLY extra bill-level Cash/Special Disc NOT already in row DIS%; 0 if bottom DISC is sum of row DIS%.
- roundOff: printed Round Off (signed number, 0 if none).

Line Item Rules (CRITICAL — verify row by row top to bottom):
1. Do NOT skip any row near the top, bottom, or margins. Keep rows in exact printed order.
2. matchedMedicineId: exact "id" from the Store Medicine Catalog below ONLY if the bill product is clearly the same medicine & strength (e.g. "DOLO 650 T" -> "Dolo 650 Tablet", "PAN D CAP" -> "Pan-D Capsule PR", "AUG 625" -> "Augmentin 625 Duo"). Return "" if unsure or new item.
3. medicineName: clean printed product/brand name with strength (strip trailing noise like "1*10" or "STRIP").
4. manufacturer: short company name if printed (e.g. "MICRO", "ALKEM", "CIPLA", "GSK").
5. salt: active generic composition with strengths if known (e.g. "Paracetamol 650mg"). Never copy the brand name into salt.
6. hsn: exact printed HSN code (usually 4-8 digits like "3004" or "30049099").
7. batchNo: exact uppercase alphanumeric batch number. Carefully distinguish O vs 0, I vs 1, S vs 5, B vs 8.
8. expiry: normalized "MM/YY" (e.g. "05/27", "12/28").
9. unitPerPack & packUnit: e.g. 10 for "1*10"/"10S", 15 for "1*15"/"15S", 1 for bottle/tube/vial/inhaler/pack. packUnit one of "Tab","Cap","Syp","Susp","Drop","Inj","Vial","Oint","Gel","Cream","Lotion","Spray","Powder","Sachet","Inhaler","ml","gm","Pack".
10. noOfPack: billed PAID quantity (integer; use 0 if the line is purely FREE/bonus).
11. looseUnit: loose tablets/units (0 if none).
12. scheme & freePacks:
    - If FREE/SCH is "A+B" (e.g. "10+1", "14+1") where printed AMOUNT ≈ noOfPack * RATE * (A/(A+B)), set scheme="A+B" and freePacks=0.
    - If FREE is a separate bonus qty where printed AMOUNT ≈ noOfPack * RATE, set freePacks=N and scheme="".
13. purchaseRate: printed RATE / PTR per pack (BEFORE GST when GST column exists).
14. mrp: printed MRP per pack. MRP is almost always >= purchaseRate (if you read PTR > MRP, re-check which column is MRP vs PTR!).
15. discountPct: printed DIS% / CD% (0 if none or rate already net).
16. gstRate: TOTAL GST% = CGST% + SGST% (e.g. 2.5+2.5 -> 5, 6+6 -> 12, 9+9 -> 18, exempt -> 0). Never report only half-tax (6% or 2.5%) when both CGST and SGST apply.
17. gstMode: "excl" whenever a GST%/CGST/SGST column or bottom tax summary is printed (standard Marg ERP wholesale bill); "incl" ONLY when rates already include GST and no tax is added below.
18. printedRowAmount: exact printed AMOUNT / Taxable Value column for that row. Cross-check that noOfPack * purchaseRate * (1 - discountPct/100) reasonably matches printedRowAmount (watch decimal points carefully!).${catalogText}`;

      const cleanNormalizedMime = normalizedMime === 'image/jpg' ? 'image/jpeg' : normalizedMime;
      const isPdf = cleanNormalizedMime === 'application/pdf';
      const billInputParts: Array<
        | { type: 'image'; mime_type: string; data: string }
        | { type: 'document'; mime_type: string; data: string }
        | { type: 'text'; text: string }
      > = [
        isPdf
          ? {
              type: 'document',
              mime_type: 'application/pdf',
              data: fileBase64,
            }
          : {
              type: 'image',
              mime_type: cleanNormalizedMime,
              data: fileBase64,
            },
        {
          type: 'text',
          text: promptText,
        },
      ];

      const jsonSchema = {
        type: 'object',
        properties: {
          distributorName: { type: 'string' },
          invoiceNo: { type: 'string' },
          invoiceDate: { type: 'string' },
          billNetAmount: { type: 'number' },
          billDiscountAmount: { type: 'number' },
          roundOff: { type: 'number' },
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                matchedMedicineId: { type: 'string' },
                medicineName: { type: 'string' },
                manufacturer: { type: 'string' },
                salt: { type: 'string' },
                hsn: { type: 'string' },
                batchNo: { type: 'string' },
                expiry: { type: 'string' },
                gstRate: { type: 'number' },
                unitPerPack: { type: 'number' },
                packUnit: { type: 'string' },
                noOfPack: { type: 'number' },
                looseUnit: { type: 'number' },
                scheme: { type: 'string' },
                freePacks: { type: 'number' },
                purchaseRate: { type: 'number' },
                discountPct: { type: 'number' },
                gstMode: { type: 'string' },
                mrp: { type: 'number' },
                printedRowAmount: { type: 'number' },
              },
              required: ['medicineName', 'noOfPack', 'purchaseRate', 'mrp'],
            },
          },
        },
        required: ['items'],
      };

      const allModels: Array<{
        model: string;
        thinkingLevel: 'minimal' | 'low' | 'medium' | 'high';
        timeoutMs: number;
      }> = [
        { model: 'gemini-4-hydrogen', thinkingLevel: 'high', timeoutMs: 48000 },
        { model: 'gemini-helium', thinkingLevel: 'high', timeoutMs: 36000 },
        { model: 'gemini-helium', thinkingLevel: 'medium', timeoutMs: 28000 },
        { model: 'gemini-3.5-flash-lite', thinkingLevel: 'low', timeoutMs: 20000 },
      ];
      const modelSequence =
        Date.now() < hydrogenCooldownUntil
          ? allModels.filter((m) => m.model !== 'gemini-4-hydrogen')
          : allModels;

      let parsed: ParsedBillPayload | null = null;
      let lastErr: unknown = null;
      for (let i = 0; i < modelSequence.length; i++) {
        const candidate = modelSequence[i];
        try {
          const interaction = await runWithTimeout(
            () =>
              ai.interactions.create({
                model: candidate.model,
                input: billInputParts,
                system_instruction: systemInstruction,
                generation_config: {
                  thinking_level: candidate.thinkingLevel,
                },
                response_format: {
                  type: 'text',
                  mime_type: 'application/json',
                  schema: jsonSchema,
                },
                store: false,
              }),
            candidate.timeoutMs
          );
          const candidateParsed = safeParseExtractedBillJson(interaction?.output_text ?? '');
          if (!candidateParsed) {
            throw Object.assign(
              new Error('INCOMPLETE_BILL_JSON: Could not parse JSON output for this bill.'),
              { status: 422 }
            );
          }
          parsed = candidateParsed;
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          const errStatus = getGeminiErrorStatus(err);
          if (
            candidate.model === 'gemini-4-hydrogen' &&
            (errStatus === 429 || errStatus === 503 || errStatus === 504)
          ) {
            const waitSec = Math.max(45, parseRetryAfterSeconds(err) ?? 90);
            hydrogenCooldownUntil = Date.now() + waitSec * 1000;
          }
          if (i < modelSequence.length - 1 && isRetryableGeminiError(err)) {
            console.log(
              `Bill extraction switching from ${candidate.model}/${candidate.thinkingLevel} (${errStatus}) to ${modelSequence[i + 1].model}/${modelSequence[i + 1].thinkingLevel}.`
            );
            await new Promise((resolve) => setTimeout(resolve, 220));
            continue;
          }
          throw err;
        }
      }

      if (!parsed) {
        throw lastErr ?? new SyntaxError('Incomplete bill JSON response.');
      }

      const billNetAmount = round2(Math.max(0, Number(parsed.billNetAmount) || 0));
      let billDiscountAmount = round2(Math.max(0, Number(parsed.billDiscountAmount) || 0));
      const parsedRoundOff = Number(parsed.roundOff);
      const roundOff = Number.isFinite(parsedRoundOff) ? round2(parsedRoundOff) : 0;

      const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
      const sanitizedItems = rawItems
        .map((row, idx) => {
          const medicineName = String(row.medicineName ?? '').trim();
          if (!medicineName) return null;

          const unitPerPack = Math.max(1, Math.round(Number(row.unitPerPack) || 10));
          const looseUnit = Math.max(0, Math.round(Number(row.looseUnit) || 0));
          let schemeText = String(row.scheme ?? '').trim();
          let freePacks = Math.max(0, round2(Number(row.freePacks) || 0));
          const rawQty = Number(row.noOfPack);
          const noOfPack =
            Number.isFinite(rawQty) && rawQty >= 0
              ? Math.round(rawQty) === 0 && freePacks <= 0 && looseUnit <= 0
                ? 1
                : Math.round(rawQty)
              : freePacks > 0 || looseUnit > 0
              ? 0
              : 1;
          const rawMatchId = String(row.matchedMedicineId ?? '').trim();
          row.matchedMedicineId = validCatalogIds.has(rawMatchId) ? rawMatchId : '';
          const gstRate = normalizeGstRate(row.gstRate);
          const gstMode: 'excl' | 'incl' =
            String(row.gstMode ?? 'excl').toLowerCase() === 'incl' ? 'incl' : 'excl';
          const discountPct = Math.min(100, Math.max(0, Number(row.discountPct) || 0));
          const ptrRaw = Math.max(0, Number(row.purchaseRate) || 0);
          const mrpRaw = Math.max(0, Number(row.mrp) || 0);
          const purchaseRate = ptrRaw > 0 ? round2(ptrRaw) : mrpRaw > 0 ? round2(mrpRaw * 0.72) : 100;
          const mrp = mrpRaw > 0 ? round2(mrpRaw) : round2(purchaseRate * 1.35);

          const billedPacks = noOfPack + looseUnit / unitPerPack;
          const rawPrintedRowAmt = round2(Math.max(0, Number(row.printedRowAmount) || 0));
          const rawNetAmount = round2(Math.max(0, Number(row.netAmount) || 0));
          const rowEvidenceAmt = rawPrintedRowAmt > 0 ? rawPrintedRowAmt : rawNetAmount;

          let schemeRateFactor = 1;
          if (schemeText.includes('+')) {
            const parts = schemeText.replace(/\s+/g, '').split('+');
            const sa = parseFloat(parts[0] || '0');
            const sb = parseFloat(parts[1] || '0');
            if (!Number.isNaN(sa) && !Number.isNaN(sb)) {
              if (sa > 0 && sb > 0) {
                const candidateSchemePreDisc = round2(
                  billedPacks * purchaseRate * (sa / (sa + sb))
                );
                const candidateSchemeAmt = round2(
                  candidateSchemePreDisc * (1 - discountPct / 100)
                );
                const candidatePaidPreDisc = round2(billedPacks * purchaseRate);
                const candidatePaidOnlyAmt = round2(
                  candidatePaidPreDisc * (1 - discountPct / 100)
                );
                // Test against pre-disc (Marg AMOUNT), post-disc (Taxable), and post-GST amounts
                const distToPaidOnly =
                  rowEvidenceAmt > 0
                    ? Math.min(
                        Math.abs(rowEvidenceAmt - candidatePaidPreDisc),
                        Math.abs(rowEvidenceAmt - candidatePaidOnlyAmt),
                        Math.abs(rowEvidenceAmt - round2(candidatePaidOnlyAmt * (1 + gstRate / 100)))
                      )
                    : Number.POSITIVE_INFINITY;
                const distToSchemeFactor =
                  rowEvidenceAmt > 0
                    ? Math.min(
                        Math.abs(rowEvidenceAmt - candidateSchemePreDisc),
                        Math.abs(rowEvidenceAmt - candidateSchemeAmt),
                        Math.abs(rowEvidenceAmt - round2(candidateSchemeAmt * (1 + gstRate / 100)))
                      )
                    : 0;
                if (
                  rowEvidenceAmt > 0 &&
                  noOfPack > 0 &&
                  Math.abs(noOfPack - sa) < 0.01 &&
                  distToPaidOnly + 0.5 < distToSchemeFactor
                ) {
                  freePacks = round2(sb);
                  schemeText = '';
                  schemeRateFactor = 1;
                } else {
                  schemeRateFactor = sa / (sa + sb);
                  freePacks = 0;
                }
              } else if (freePacks === 0) {
                if (sa > 0 && sb === 0) freePacks = round2(sa);
                else if (sa === 0 && sb > 0) freePacks = round2(sb);
              }
            }
          }

          const grossAfterScheme = round2(billedPacks * purchaseRate * schemeRateFactor);
          const rowDiscAmt = round2(grossAfterScheme * (discountPct / 100));
          const grossAfterDisc = round2(Math.max(0, grossAfterScheme - rowDiscAmt));

          const computedNetAmount =
            gstMode === 'excl' ? round2(grossAfterDisc * (1 + gstRate / 100)) : round2(grossAfterDisc);
          const totalStockPacks = Math.max(1, noOfPack + freePacks + looseUnit / unitPerPack);
          const netAmount = computedNetAmount;
          const netRate = round2(netAmount / totalStockPacks);

          const retailRate =
            Number(row.retailRate) > 0 ? round2(Number(row.retailRate)) : mrp;
          const doctorRate =
            Number(row.doctorRate) > 0
              ? round2(Number(row.doctorRate))
              : round2(purchaseRate * 1.1);

          return {
            matchedMedicineId: String(row.matchedMedicineId ?? '').trim(),
            medicineName,
            manufacturer: String(row.manufacturer ?? 'Generic').trim() || 'Generic',
            salt: String(row.salt ?? medicineName).trim() || medicineName,
            hsn: String(row.hsn ?? '3004').trim() || '3004',
            batchNo:
              String(row.batchNo ?? '')
                .trim()
                .toUpperCase() || `B-${Date.now().toString().slice(-4)}-${idx + 1}`,
            expiry: normalizeExpiry(row.expiry),
            gstRate,
            unitPerPack,
            packUnit: String(row.packUnit ?? 'Tab').trim() || 'Tab',
            noOfPack,
            looseUnit,
            scheme: schemeText,
            freePacks,
            purchaseRate,
            discountPct,
            gstMode,
            mrp,
            retailRate,
            doctorRate,
            netRate,
            printedRowAmount: rawPrintedRowAmt > 0 ? rawPrintedRowAmt : undefined,
            netAmount,
            rowDiscAmt,
            schedule: 'OTC' as const,
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);

      // Guard against double-counting row-level DIS% when the bill footer prints DISC = sum of row discounts
      if (billDiscountAmount > 0 && sanitizedItems.length > 0) {
        const sumRowDiscounts = round2(sanitizedItems.reduce((s, r) => s + r.rowDiscAmt, 0));
        const itemsNetSum = round2(sanitizedItems.reduce((s, r) => s + r.netAmount, 0));
        if (sumRowDiscounts > 0 && Math.abs(billDiscountAmount - sumRowDiscounts) <= Math.max(1.5, sumRowDiscounts * 0.03)) {
          billDiscountAmount = 0;
        } else if (billNetAmount > 0) {
          const diffWithoutExtra = Math.abs(billNetAmount - (itemsNetSum + roundOff));
          const diffWithExtra = Math.abs(billNetAmount - (itemsNetSum - billDiscountAmount + roundOff));
          if (diffWithoutExtra + 1 < diffWithExtra) {
            billDiscountAmount = 0;
          }
        }
      }

      // Instant 0ms local master + server cache salt enrichment (never block bill mapping on slow web search)
      for (const item of sanitizedItems) {
        if (!needsSaltLookup(item.medicineName, item.salt)) {
          setCachedServerSalt(item.medicineName, {
            salt: item.salt,
            manufacturer: item.manufacturer,
          });
          continue;
        }
        const localMatch = findLocalMasterMatch(item.medicineName);
        if (localMatch && !needsSaltLookup(item.medicineName, localMatch.salt)) {
          item.salt = localMatch.salt;
          if ((!item.manufacturer || item.manufacturer === 'Generic') && localMatch.manufacturer) {
            item.manufacturer = localMatch.manufacturer;
          }
          if ((!item.hsn || item.hsn === '3004') && localMatch.hsn) {
            item.hsn = localMatch.hsn;
          }
          continue;
        }
        const cached = getCachedServerSalt(item.medicineName);
        if (cached && !needsSaltLookup(item.medicineName, cached.salt)) {
          item.salt = cached.salt;
          if ((!item.manufacturer || item.manufacturer === 'Generic') && cached.manufacturer) {
            item.manufacturer = cached.manufacturer;
          }
        }
      }

      const responseItems = sanitizedItems.map(({ rowDiscAmt: _rowDiscAmt, ...rest }) => rest);

      res.json({
        distributorName: String(parsed.distributorName ?? '').trim() || 'Wholesale Stockist',
        invoiceNo: String(parsed.invoiceNo ?? '').trim(),
        invoiceDate: String(parsed.invoiceDate ?? '').trim(),
        billNetAmount,
        billDiscountAmount,
        roundOff,
        items: responseItems,
      });
    } catch (err: unknown) {
      const { status, message, retryAfterSeconds } = formatGeminiErrorMessage(err);
      if (status === 429 || status === 503 || status === 422) {
        console.log(`Bill extraction incomplete/limited (HTTP ${status}): ${message}`);
      } else {
        console.error('Bill extraction error:', err);
      }
      if (retryAfterSeconds) {
        res.setHeader('Retry-After', String(retryAfterSeconds));
      }
      res.status(status).json({ error: message, retryAfterSeconds });
    }
  });

  app.post('/api/stock/lookup-salts', async (req, res) => {
    try {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        res.status(500).json({
          error:
            'GEMINI_API_KEY is not configured. Please check your key in Settings > Secrets.',
        });
        return;
      }

      const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
      const queryItems = rawItems
        .slice(0, 60)
        .map((row: Record<string, unknown>, idx: number) => ({
          key: String(row.key ?? idx),
          medicineName: String(row.medicineName ?? '').trim(),
          manufacturer: String(row.manufacturer ?? '').trim() || undefined,
        }))
        .filter((r: { medicineName: string }) => r.medicineName.length >= 2);

      if (queryItems.length === 0) {
        res.status(400).json({ error: 'Please provide at least one medicine name to lookup salt.' });
        return;
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const results = await lookupSaltsWithGemini(ai, queryItems);
      res.json({ results });
    } catch (err: unknown) {
      const { status, message, retryAfterSeconds } = formatGeminiErrorMessage(err);
      if (retryAfterSeconds) {
        res.setHeader('Retry-After', String(retryAfterSeconds));
      }
      res.status(status).json({ error: message, retryAfterSeconds });
    }
  });

  app.post('/api/stock/suggest-salts', async (req, res) => {
    try {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        res.status(500).json({
          error:
            'GEMINI_API_KEY is not configured. Please check your key in Settings > Secrets.',
        });
        return;
      }

      const query = String(req.body?.query ?? '').trim().slice(0, 120);
      const medicineName = String(req.body?.medicineName ?? '').trim().slice(0, 120);
      const existingSalts = Array.isArray(req.body?.existingSalts)
        ? req.body.existingSalts
            .slice(0, 40)
            .map((s: unknown) => String(s ?? '').trim())
            .filter(Boolean)
        : [];

      if (query.length < 2 && medicineName.length < 2) {
        res.status(400).json({ error: 'Provide at least 2 characters to suggest external salts.' });
        return;
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const suggestPrompt = `You are an Indian clinical pharmacist and CDSCO pharmacology database.
Suggest up to 10 accurate external Indian pharmaceutical generic salt compositions & fixed-dose combinations (with common Indian strengths, separated by " + ") that match or are clinically related to the user's input.
IMPORTANT:
- Include salts and market combinations from across Indian pharmacy practice EVEN IF they are NOT in the store's current stock.
- If the input is a partial molecule (e.g., "paracet", "aceclo", "vogli", "cilni", "sacub"), suggest single strengths and popular Indian FDC combinations.
- If the input looks like a brand name (or medicineName hint is given), include the exact generic salt(s) for that brand first, followed by closely related therapeutic/salt-group external combinations.
- Never return brand names as salt names. Keep each salt concise (< 100 chars).

User salt query: "${query || '(none)'}"
Medicine name hint: "${medicineName || '(none)'}"
Existing salts to avoid duplicating blindly (suggest broader external variants too): ${existingSalts.slice(0, 15).join(' | ') || 'None'}`;

      const suggestSchema = {
        type: Type.OBJECT,
        properties: {
          suggestions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                salt: { type: Type.STRING },
                category: { type: Type.STRING },
              },
            },
          },
        },
      };

      const allModels: Array<{
        model: string;
        thinkingLevel: ThinkingLevel;
        useSchema: boolean;
      }> = [
        { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, useSchema: true },
        { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, useSchema: true },
      ];
      const modelSequence = Date.now() < hydrogenCooldownUntil ? allModels.slice(1) : allModels;

      let rawSuggestions: Array<Record<string, unknown>> | null = null;
      let lastErr: unknown = null;

      for (let i = 0; i < modelSequence.length; i++) {
        const candidate = modelSequence[i];
        try {
          const response = await ai.models.generateContent({
            model: candidate.model,
            contents: suggestPrompt,
            config: {
              systemInstruction:
                'Return compact JSON object {"suggestions":[{"salt":"...","category":"..."}]} containing 6 to 10 real Indian pharmaceutical generic salt formulas with strengths.',
              thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
              responseMimeType: 'application/json',
              ...(candidate.useSchema ? { responseSchema: suggestSchema } : {}),
            },
          });

          const rawText = (response.text ?? '').trim();
          const cleaned = rawText
            .replace(/^```json\s*/i, '')
            .replace(/^```\s*/i, '')
            .replace(/```$/i, '')
            .trim();
          const parsedObj = JSON.parse(cleaned) as {
            suggestions?: Array<Record<string, unknown>>;
          };
          if (!Array.isArray(parsedObj?.suggestions)) {
            throw new SyntaxError('Incomplete external salt suggestions JSON.');
          }
          rawSuggestions = parsedObj.suggestions;
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          const errStatus = getGeminiErrorStatus(err);
          if (candidate.model === 'gemini-4-hydrogen' && errStatus === 429) {
            const waitSec = Math.max(30, parseRetryAfterSeconds(err) ?? 60);
            hydrogenCooldownUntil = Date.now() + waitSec * 1000;
          }
          if (i < modelSequence.length - 1 && isRetryableGeminiError(err)) {
            await new Promise((resolve) => setTimeout(resolve, 250));
            continue;
          }
          throw err;
        }
      }

      if (!rawSuggestions) {
        throw lastErr ?? new SyntaxError('No external salt suggestions generated.');
      }

      const seen = new Set<string>();
      const results: Array<{ salt: string; category: string }> = [];
      for (const row of rawSuggestions) {
        const salt = String(row.salt ?? '').trim();
        const category = String(row.category ?? '').trim();
        if (!salt || salt.length < 3) continue;
        const key = salt.toLowerCase().replace(/\s+/g, ' ');
        if (seen.has(key)) continue;
        seen.add(key);
        results.push({ salt, category });
      }

      res.json({ results: results.slice(0, 12) });
    } catch (err: unknown) {
      const { status, message, retryAfterSeconds } = formatGeminiErrorMessage(err);
      if (retryAfterSeconds) {
        res.setHeader('Retry-After', String(retryAfterSeconds));
      }
      res.status(status).json({ error: message, retryAfterSeconds });
    }
  });

  async function lookupSaltsWithGemini(
    ai: GoogleGenAI,
    queryItems: Array<{ key: string; medicineName: string; manufacturer?: string }>
  ): Promise<
    Array<{
      key: string;
      medicineName: string;
      salt: string;
      manufacturer: string;
      schedule: 'OTC' | 'H' | 'H1' | 'X';
      verified: boolean;
      sourceTitle?: string;
      sourceUrl?: string;
    }>
  > {
    if (queryItems.length === 0) return [];

    type SaltResolvedItem = {
      key: string;
      medicineName: string;
      salt: string;
      manufacturer: string;
      schedule: 'OTC' | 'H' | 'H1' | 'X';
      verified: boolean;
      sourceTitle?: string;
      sourceUrl?: string;
    };

    const resolvedMap = new Map<string, SaltResolvedItem>();
    const pendingItems: Array<{ key: string; medicineName: string; manufacturer?: string }> = [];

    for (const q of queryItems) {
      const localMatch = findLocalMasterMatch(q.medicineName);
      if (localMatch && !needsSaltLookup(q.medicineName, localMatch.salt)) {
        resolvedMap.set(q.key, {
          key: q.key,
          medicineName: q.medicineName,
          salt: localMatch.salt,
          manufacturer:
            q.manufacturer && q.manufacturer !== 'Generic'
              ? q.manufacturer
              : localMatch.manufacturer,
          schedule: 'OTC',
          verified: true,
          sourceTitle: 'Verified Indian Pharma Master',
        });
        continue;
      }
      const cached = getCachedServerSalt(q.medicineName);
      if (cached && !needsSaltLookup(q.medicineName, cached.salt)) {
        resolvedMap.set(q.key, {
          key: q.key,
          medicineName: q.medicineName,
          salt: cached.salt,
          manufacturer:
            q.manufacturer && q.manufacturer !== 'Generic'
              ? q.manufacturer
              : cached.manufacturer,
          schedule: 'OTC',
          verified: true,
          ...(cached.sourceTitle ? { sourceTitle: cached.sourceTitle } : {}),
          ...(cached.sourceUrl ? { sourceUrl: cached.sourceUrl } : {}),
        });
        continue;
      }
      pendingItems.push(q);
    }

    const saltSchema = {
      type: Type.OBJECT,
      properties: {
        items: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              key: { type: Type.STRING },
              medicineName: { type: Type.STRING },
              salt: { type: Type.STRING },
              manufacturer: { type: Type.STRING },
              verified: { type: Type.BOOLEAN },
            },
          },
        },
      },
    };

    const CHUNK_SIZE = 15;
    const chunks: Array<Array<{ key: string; medicineName: string; manufacturer?: string }>> = [];
    for (let start = 0; start < pendingItems.length; start += CHUNK_SIZE) {
      chunks.push(pendingItems.slice(start, start + CHUNK_SIZE));
    }

    const processChunk = async (
      slice: Array<{ key: string; medicineName: string; manufacturer?: string }>
    ) => {
      const saltPrompt = `You are a strict Indian clinical pharmacist verifying Indian medicine compositions using Google Search.
For each Indian medicine brand below:
1. Search Google for the EXACT Indian brand name + company + dosage form/suffix (for example, differentiate "Pan 40" vs "Pan-D", "Zerodol-P" vs "Zerodol-SP" vs "Zerodol-TH", "Augmentin 625" vs "Augmentin 375", "Telma 40" vs "Telma-H" vs "Telma-AM", "Taxim-O" vs "Taxim").
2. Provide:
- key: exact key from input
- medicineName: exact medicineName from input
- salt: verified active generic pharmaceutical salt composition with exact strengths separated by " + " (e.g. "Amoxycillin 500mg + Clavulanic Acid 125mg"). NEVER return the brand name as salt. Keep under 140 chars.
- manufacturer: short Indian pharmaceutical company name (e.g. "GSK", "Cipla", "Sun Pharma", "Mankind", "Alkem", "Micro Labs").
- verified: boolean — set to true ONLY if you verified the exact brand composition from Google Search or 100% certain CDSCO knowledge.
3. CRITICAL ANTI-HALLUCINATION RULE: If a regional/PCD/uncommon brand is NOT found reliably or you are even slightly unsure about the exact ingredients or strengths, set "salt": "" and "verified": false. NEVER guess, approximate, or invent a salt!

Return ONLY a valid JSON object: {"items":[...]} with no extra prose.

Medicines list:
${slice
  .map((it) => `- key="${it.key}" | medicineName="${it.medicineName}"${it.manufacturer ? ` | manufacturer="${it.manufacturer}"` : ''}`)
  .join('\n')}`;

      const attempts: Array<{
        model: string;
        thinkingLevel: ThinkingLevel;
        useGoogleSearch: boolean;
        useSchema: boolean;
        timeoutMs: number;
      }> = [
        {
          model: 'gemini-3.5-flash-lite',
          thinkingLevel: ThinkingLevel.MINIMAL,
          useGoogleSearch: false,
          useSchema: true,
          timeoutMs: 12000,
        },
        {
          model: 'gemini-4-hydrogen',
          thinkingLevel: ThinkingLevel.LOW,
          useGoogleSearch: true,
          useSchema: false,
          timeoutMs: 15000,
        },
        {
          model: 'gemini-3.5-flash-lite',
          thinkingLevel: ThinkingLevel.LOW,
          useGoogleSearch: false,
          useSchema: true,
          timeoutMs: 14000,
        },
      ];
      const modelSequence =
        Date.now() < hydrogenCooldownUntil
          ? attempts.filter((a) => a.model !== 'gemini-4-hydrogen')
          : attempts;

      let parsed: { items?: Array<Record<string, unknown>> } | null = null;
      let groundingSource: { sourceTitle?: string; sourceUrl?: string } = {};
      let lastErr: unknown = null;

      for (let i = 0; i < modelSequence.length; i++) {
        const candidate = modelSequence[i];
        try {
          const response = await runWithTimeout(
            (abortSignal) =>
              ai.models.generateContent({
                model: candidate.model,
                contents: saltPrompt,
                config: {
                  abortSignal,
                  systemInstruction:
                    'Return JSON object {"items":[...]} only. Set salt="" and verified=false if uncertain.',
                  thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
                  ...(candidate.useGoogleSearch
                    ? { tools: [{ googleSearch: {} }] }
                    : {
                        responseMimeType: 'application/json',
                        ...(candidate.useSchema ? { responseSchema: saltSchema } : {}),
                      }),
                },
              }),
            candidate.timeoutMs
          );
          const candidateParsed = safeParseExtractedBillJson(response?.text ?? '');
          if (!candidateParsed || !Array.isArray(candidateParsed.items)) {
            throw new SyntaxError('Incomplete salt lookup JSON response.');
          }
          parsed = candidateParsed;
          groundingSource = candidate.useGoogleSearch ? extractGroundingWebSource(response) : {};
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          const errStatus = getGeminiErrorStatus(err);
          if (
            candidate.model === 'gemini-4-hydrogen' &&
            (errStatus === 429 || errStatus === 503 || errStatus === 504)
          ) {
            const waitSec = Math.max(45, parseRetryAfterSeconds(err) ?? 90);
            hydrogenCooldownUntil = Date.now() + waitSec * 1000;
          }
          const shouldRetry =
            i < modelSequence.length - 1 &&
            (isRetryableGeminiError(err) || candidate.useGoogleSearch || err instanceof SyntaxError);
          if (shouldRetry) {
            await new Promise((resolve) => setTimeout(resolve, 180));
            continue;
          }
          throw err;
        }
      }

      if (!parsed || !Array.isArray(parsed.items)) {
        throw lastErr ?? new SyntaxError('Incomplete salt lookup JSON response.');
      }

      const byKey = new Map<string, Record<string, unknown>>();
      const byName = new Map<string, Record<string, unknown>>();
      for (const row of parsed.items) {
        const k = String(row.key ?? '').trim();
        const n = normAlphaNum(row.medicineName);
        if (k) byKey.set(k, row);
        if (n) byName.set(n, row);
      }

      for (const q of slice) {
        const matched = byKey.get(q.key) ?? byName.get(normAlphaNum(q.medicineName));
        const rawSalt = String(matched?.salt ?? '').trim();
        const isExplicitlyUnverified = matched?.verified === false;
        const acceptedSalt =
          !isExplicitlyUnverified && rawSalt && !needsSaltLookup(q.medicineName, rawSalt)
            ? rawSalt
            : '';
        const mfg = String(matched?.manufacturer ?? q.manufacturer ?? 'Generic').trim() || 'Generic';
        if (acceptedSalt) {
          setCachedServerSalt(q.medicineName, {
            salt: acceptedSalt,
            manufacturer: mfg,
            ...(groundingSource.sourceTitle ? { sourceTitle: groundingSource.sourceTitle } : {}),
            ...(groundingSource.sourceUrl ? { sourceUrl: groundingSource.sourceUrl } : {}),
          });
        }
        resolvedMap.set(q.key, {
          key: q.key,
          medicineName: q.medicineName,
          salt: acceptedSalt,
          manufacturer: mfg,
          schedule: 'OTC',
          verified: Boolean(acceptedSalt),
          ...(acceptedSalt && groundingSource.sourceTitle
            ? { sourceTitle: groundingSource.sourceTitle }
            : {}),
          ...(acceptedSalt && groundingSource.sourceUrl
            ? { sourceUrl: groundingSource.sourceUrl }
            : {}),
        });
      }
    };

    const CONCURRENCY = 3;
    for (let idx = 0; idx < chunks.length; idx += CONCURRENCY) {
      await Promise.all(chunks.slice(idx, idx + CONCURRENCY).map(processChunk));
    }

    return queryItems.map(
      (q) =>
        resolvedMap.get(q.key) ?? {
          key: q.key,
          medicineName: q.medicineName,
          salt: '',
          manufacturer: q.manufacturer ?? 'Generic',
          schedule: 'OTC',
          verified: false,
        }
    );
  }

  app.post('/api/stock/lookup-master', async (req, res) => {
    try {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        res.status(500).json({
          error: 'GEMINI_API_KEY is not configured. Please check your key in Settings > Secrets.',
        });
        return;
      }

      const medicineName = String(req.body?.medicineName ?? '').trim().slice(0, 140);
      const manufacturer = String(req.body?.manufacturer ?? '').trim().slice(0, 100);
      if (medicineName.length < 2) {
        res.status(400).json({ error: 'Please enter at least 2 characters of medicine name.' });
        return;
      }

      const localMaster = findLocalMasterMatch(medicineName);
      if (localMaster) {
        res.json({
          medicineName: localMaster.name,
          manufacturer: manufacturer || localMaster.manufacturer,
          salt: localMaster.salt,
          packSize: localMaster.packSize,
          packUnit: localMaster.packUnit,
          schedule: 'OTC',
          hsn: localMaster.hsn || '3004',
          gstPct: localMaster.gstPct,
          approxMrp: localMaster.approxMrp ?? 0,
          verified: true,
          sourceTitle: 'Verified Indian Pharma Master',
        });
        return;
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const prompt = `You are an expert Indian pharmacy Product Master verifier using Google Search.
Search Google for the exact Indian retail medicine product "${medicineName}"${manufacturer ? ` by "${manufacturer}"` : ''} (check trusted Indian sources like 1mg, Apollo Pharmacy, PharmEasy, Netmeds, Truemeds, CDSCO).
Pay strict attention to suffixes/variants (e.g. -P vs -SP vs -TH, -D vs -DSR vs plain, 200 vs 500 vs 625).

Return ONLY a single raw JSON object with these fields:
- medicineName: Clean standardized Indian brand name
- manufacturer: Short Indian pharmaceutical company name (e.g. "Micro Labs", "GSK", "Cipla", "Alkem", "Sun Pharma", "Ipca", "Mankind", "Abbott")
- salt: Exact verified generic salt composition with strengths separated by " + " (never return the brand name as salt). IMPORTANT: If you cannot verify the exact composition from search results or confident pharmacology, return "" (empty string) — NEVER guess!
- verified: boolean — true ONLY if exact brand salt composition is verified, false if uncertain or not found
- packSize: Typical Indian strip/bottle pack size (integer, e.g. 10, 15, 20, 100)
- packUnit: One of "Tab", "Cap", "Syp", "Susp", "Drop", "Inj", "Vial", "Amp", "Oint", "Gel", "Lotion", "Spray", "Powder", "Sachet", "Inhaler", "Pen", "ml", "gm", "Bottle", "Tube", "Pack", "Pcs"
- schedule: "OTC"
- hsn: Indian GST HSN code ("3004" for medicines, "2106" for nutraceuticals/vitamins if applicable)
- gstPct: Indian GST rate (0, 5, 12, or 18)
- approxMrp: Typical Indian strip MRP in INR (number, 0 if uncertain)`;

      const masterSchema = {
        type: Type.OBJECT,
        properties: {
          medicineName: { type: Type.STRING },
          manufacturer: { type: Type.STRING },
          salt: { type: Type.STRING },
          verified: { type: Type.BOOLEAN },
          packSize: { type: Type.INTEGER },
          packUnit: { type: Type.STRING },
          schedule: { type: Type.STRING },
          hsn: { type: Type.STRING },
          gstPct: { type: Type.NUMBER },
          approxMrp: { type: Type.NUMBER },
        },
      };

      const attempts: Array<{
        model: string;
        thinkingLevel: ThinkingLevel;
        useGoogleSearch: boolean;
      }> = [
        { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.MEDIUM, useGoogleSearch: true },
        { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, useGoogleSearch: false },
        { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, useGoogleSearch: false },
      ];
      const modelSequence = Date.now() < hydrogenCooldownUntil ? attempts.slice(2) : attempts;

      let parsedObj: Record<string, unknown> | null = null;
      let groundingSource: { sourceTitle?: string; sourceUrl?: string } = {};
      let lastErr: unknown = null;

      for (let i = 0; i < modelSequence.length; i++) {
        const candidate = modelSequence[i];
        try {
          const response = await ai.models.generateContent({
            model: candidate.model,
            contents: prompt,
            config: {
              systemInstruction:
                'Return a single raw JSON object only. Never guess an unknown brand salt; return salt="" and verified=false if uncertain.',
              thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
              ...(candidate.useGoogleSearch
                ? { tools: [{ googleSearch: {} }] }
                : {
                    responseMimeType: 'application/json',
                    responseSchema: masterSchema,
                  }),
            },
          });
          const parsed = extractSafeJsonObject(response.text ?? '');
          if (!parsed) {
            throw new SyntaxError('Incomplete medicine master JSON.');
          }
          parsedObj = parsed;
          groundingSource = candidate.useGoogleSearch ? extractGroundingWebSource(response) : {};
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          const errStatus = getGeminiErrorStatus(err);
          if (candidate.model === 'gemini-4-hydrogen' && errStatus === 429) {
            const waitSec = Math.max(30, parseRetryAfterSeconds(err) ?? 60);
            hydrogenCooldownUntil = Date.now() + waitSec * 1000;
          }
          const shouldRetry =
            i < modelSequence.length - 1 &&
            (isRetryableGeminiError(err) || candidate.useGoogleSearch || err instanceof SyntaxError);
          if (shouldRetry) {
            await new Promise((resolve) => setTimeout(resolve, 250));
            continue;
          }
          throw err;
        }
      }

      if (!parsedObj) {
        throw lastErr ?? new SyntaxError('Failed to fetch medicine master details.');
      }

      const packUnit = normalizePackUnit(parsedObj.packUnit);
      const rawPack = Number(parsedObj.packSize);
      const packSize = Number.isFinite(rawPack) && rawPack >= 1 ? Math.min(1000, Math.round(rawPack)) : 10;
      const rawHsn = String(parsedObj.hsn ?? '3004').replace(/[^0-9]/g, '').slice(0, 8) || '3004';
      const rawMrp = Number(parsedObj.approxMrp);
      const rawSalt = String(parsedObj.salt ?? '').trim();
      const verified =
        parsedObj.verified !== false && Boolean(rawSalt) && !needsSaltLookup(medicineName, rawSalt);

      res.json({
        medicineName: String(parsedObj.medicineName ?? medicineName).trim() || medicineName,
        manufacturer: String(parsedObj.manufacturer ?? manufacturer).trim() || 'Generic',
        salt: verified ? rawSalt : '',
        packSize,
        packUnit,
        schedule: 'OTC',
        hsn: rawHsn,
        gstPct: normalizeGstRate(parsedObj.gstPct),
        approxMrp: Number.isFinite(rawMrp) && rawMrp > 0 ? round2(rawMrp) : 0,
        verified,
        ...(verified && groundingSource.sourceTitle ? { sourceTitle: groundingSource.sourceTitle } : {}),
        ...(verified && groundingSource.sourceUrl ? { sourceUrl: groundingSource.sourceUrl } : {}),
      });
    } catch (err: unknown) {
      const { status, message, retryAfterSeconds } = formatGeminiErrorMessage(err);
      if (retryAfterSeconds) {
        res.setHeader('Retry-After', String(retryAfterSeconds));
      }
      res.status(status).json({ error: message, retryAfterSeconds });
    }
  });

  app.post('/api/stock/search-external-medicines', async (req, res) => {
    try {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        res.status(500).json({
          error: 'GEMINI_API_KEY is not configured. Please check your key in Settings > Secrets.',
        });
        return;
      }

      const query = String(req.body?.query ?? '').trim().slice(0, 100);
      if (query.length < 2) {
        res.status(400).json({ error: 'Please enter at least 2 characters to search.' });
        return;
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const prompt = `Search Indian retail pharmacies (1mg, PharmEasy, Apollo Pharmacy, Netmeds) for real Indian medicine brands matching "${query}".
Include popular strength/dosage variants (e.g., Tablet, Capsule, Syrup, Drops, Gel, Injection) sold in Indian medical stores.
Return ONLY JSON with an "items" array of up to 8 matching real Indian products:
{
  "items": [
    {
      "medicineName": "Exact Brand Name + Strength + Form",
      "manufacturer": "Short Indian Pharma Company Name",
      "salt": "Verified generic salt composition with strengths",
      "packSize": 10,
      "packUnit": "Tab",
      "hsn": "3004",
      "gstPct": 12,
      "approxMrp": 85
    }
  ]
}
Never invent fake brands. Only return verified Indian medicines with real composition.`;

      const schema = {
        type: Type.OBJECT,
        properties: {
          items: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                medicineName: { type: Type.STRING },
                manufacturer: { type: Type.STRING },
                salt: { type: Type.STRING },
                packSize: { type: Type.INTEGER },
                packUnit: { type: Type.STRING },
                hsn: { type: Type.STRING },
                gstPct: { type: Type.NUMBER },
                approxMrp: { type: Type.NUMBER },
              },
            },
          },
        },
      };

      const attempts: Array<{ model: string; thinkingLevel: ThinkingLevel; useGoogleSearch: boolean }> = [
        { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, useGoogleSearch: true },
        { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, useGoogleSearch: false },
      ];
      const modelSequence = Date.now() < hydrogenCooldownUntil ? attempts.slice(1) : attempts;

      let parsedObj: Record<string, unknown> | null = null;
      let lastErr: unknown = null;
      for (let i = 0; i < modelSequence.length; i++) {
        const candidate = modelSequence[i];
        try {
          const response = await ai.models.generateContent({
            model: candidate.model,
            contents: prompt,
            config: {
              temperature: 0.1,
              maxOutputTokens: 2048,
              thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
              ...(candidate.useGoogleSearch
                ? { tools: [{ googleSearch: {} }] }
                : { responseMimeType: 'application/json', responseSchema: schema }),
            },
          });
          const parsed = extractSafeJsonObject(response.text ?? '');
          if (!parsed || !Array.isArray(parsed.items)) {
            throw new SyntaxError('Incomplete external medicine list JSON.');
          }
          parsedObj = parsed;
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          if (i < modelSequence.length - 1 && (isRetryableGeminiError(err) || candidate.useGoogleSearch || err instanceof SyntaxError)) {
            await new Promise((resolve) => setTimeout(resolve, 200));
            continue;
          }
          throw err;
        }
      }

      if (!parsedObj || !Array.isArray(parsedObj.items)) {
        throw lastErr ?? new SyntaxError('Failed to fetch matching medicines.');
      }

      const cleanItems = (parsedObj.items as Array<Record<string, unknown>>)
        .map((r) => {
          const medicineName = String(r.medicineName ?? '').trim();
          const salt = String(r.salt ?? '').trim();
          if (!medicineName || !salt || needsSaltLookup(medicineName, salt)) return null;
          const packSize = Number(r.packSize);
          const approxMrp = Number(r.approxMrp);
          return {
            medicineName,
            manufacturer: String(r.manufacturer ?? '').trim() || 'Generic',
            salt,
            packSize: Number.isFinite(packSize) && packSize >= 1 ? Math.min(1000, Math.round(packSize)) : 10,
            packUnit: normalizePackUnit(r.packUnit),
            schedule: 'OTC' as const,
            hsn: String(r.hsn ?? '3004').replace(/[^0-9]/g, '').slice(0, 8) || '3004',
            gstPct: normalizeGstRate(r.gstPct),
            approxMrp: Number.isFinite(approxMrp) && approxMrp > 0 ? round2(approxMrp) : 0,
            verified: true,
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x))
        .slice(0, 8);

      res.json({ items: cleanItems });
    } catch (err: unknown) {
      const { status, message, retryAfterSeconds } = formatGeminiErrorMessage(err);
      if (retryAfterSeconds) {
        res.setHeader('Retry-After', String(retryAfterSeconds));
      }
      res.status(status).json({ error: message, retryAfterSeconds });
    }
  });

  app.post('/api/stock/scan-strip', async (req, res) => {
    try {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        res.status(500).json({
          error: 'GEMINI_API_KEY is not configured. Please check your key in Settings > Secrets.',
        });
        return;
      }

      const rawBase64 = String(req.body?.imageBase64 ?? '').trim();
      const mimeType = String(req.body?.mimeType ?? 'image/jpeg').trim().toLowerCase();
      if (!rawBase64) {
        res.status(400).json({ error: 'Please capture or upload a medicine strip photo.' });
        return;
      }
      if (!ALLOWED_MIME_TYPES.has(mimeType) || mimeType === 'application/pdf') {
        res.status(400).json({ error: 'Please upload a valid strip image (JPG, PNG, WEBP, or HEIC).' });
        return;
      }

      const cleanBase64 = rawBase64.includes(',') ? rawBase64.split(',').pop() || '' : rawBase64;
      if (!cleanBase64 || cleanBase64.length > 15 * 1024 * 1024) {
        res.status(400).json({ error: 'Strip image is empty or too large (max ~10 MB).' });
        return;
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const stripPrompt = `You are an expert Indian pharmacist AI medicine strip, blister-pack, bottle, and carton scanner (QuikScan).
IMPORTANT:
1. The user may be holding ONLY ONE SIDE of a medicine box or strip in front of a live camera (e.g., front side showing Brand Name & Company, OR back/side flap showing Batch No., Mfg Date, Expiry Date & MRP).
2. Extract ONLY what is ACTUALLY visible in THIS frame. Never invent or guess Batch No., Expiry, Mfg Date, MRP, Brand Name, or Company if not visible in this frame — return "" (or 0 for mrp).
3. The photo may be rotated (0, 90, 180, or 270 degrees), upside-down, or have vertical dot-matrix / embossed printing along the silver foil crimp edge. Read text in EVERY orientation carefully.
Inspect this photo and extract every readable printed field:
- medicineName: Brand name + strength ONLY if visibly printed in this frame (e.g. "Dolo 650 Tablet", "Augmentin 625 Duo", "Pan-D Capsule", "Azithral 500"), else ""
- manufacturer: Company / Mfd By / Marketed By short name or recognizable company logo printed in this frame (e.g. "Micro Labs", "GSK", "Alkem", "Sun Pharma", "Cipla", "Abbott", "Mankind", "Torrent", "Lupin", "Dr. Reddy's"), else ""
- salt: Active generic pharmaceutical composition + strengths separated by " + " (e.g. "Paracetamol 650mg", "Aceclofenac 100mg + Paracetamol 325mg"). Use exact printed composition if visible; if only the brand name is clearly printed and you know the exact verified Indian brand composition, fill it accurately, else return "".
- batchNo: Exact printed Batch No. / B.No. / B. / Lot No. in UPPERCASE without spaces (look closely at foil crimp & stamped areas; empty string "" if genuinely not visible)
- expiry: Expiry date (EXP / Exp. Date / Use Before) formatted strictly as MM/YY (e.g. "08/27"; empty string "" if genuinely not visible)
- mfgDate: Manufacturing date (MFD / Mfg. Date) formatted strictly as MM/YY (e.g. "09/25"; empty string "" if genuinely not visible)
- mrp: Printed M.R.P. Rs. / ₹ per strip/pack (number, 0 if not visible; ignore "per tab" unless that is the only MRP — prefer full strip/pack MRP)
- packSize: Units per strip/pack (integer >= 1, e.g. 10, 15, or 1 for a bottle/tube; default 10 if unclear)
- packUnit: One of "Tab", "Cap", "Syp", "Susp", "Drop", "Inj", "Vial", "Amp", "Oint", "Gel", "Lotion", "Spray", "Powder", "Sachet", "Inhaler", "Pen", "ml", "gm", "Bottle", "Tube", "Pack", "Pcs"
- schedule: Indian schedule ("OTC", "H", "H1", or "X" — look for Red vertical/top line / Rx / NRx / Schedule H1 warning box if visible, else "OTC")
- hsn: "3004" (or "2106" if clearly a nutraceutical)
- gstPct: 0, 5, 12, or 18 (standard Indian pharma GST slab, typically 12)
- barcode: Printed EAN-13 / barcode digits if clearly readable, else ""`;

      const stripSchema = {
        type: Type.OBJECT,
        properties: {
          medicineName: { type: Type.STRING },
          manufacturer: { type: Type.STRING },
          salt: { type: Type.STRING },
          batchNo: { type: Type.STRING },
          expiry: { type: Type.STRING },
          mfgDate: { type: Type.STRING },
          mrp: { type: Type.NUMBER },
          packSize: { type: Type.INTEGER },
          packUnit: { type: Type.STRING },
          schedule: { type: Type.STRING },
          hsn: { type: Type.STRING },
          gstPct: { type: Type.NUMBER },
          barcode: { type: Type.STRING },
        },
      };

      const imagePart = {
        inlineData: {
          mimeType: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType,
          data: cleanBase64,
        },
      };

      const allModels: Array<{
        model: string;
        thinkingLevel: ThinkingLevel;
        useSchema: boolean;
      }> = [
        { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, useSchema: true },
        { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, useSchema: true },
        { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.LOW, useSchema: false },
      ];
      const modelSequence = Date.now() < hydrogenCooldownUntil ? allModels.slice(1) : allModels;

      let parsedObj: Record<string, unknown> | null = null;
      let lastErr: unknown = null;

      for (let i = 0; i < modelSequence.length; i++) {
        const candidate = modelSequence[i];
        try {
          const response = await ai.models.generateContent({
            model: candidate.model,
            contents: { parts: [imagePart, { text: stripPrompt }] },
            config: {
              systemInstruction:
                'Extract printed Indian medicine strip or box fields strictly as a compact JSON object. Never guess unseen batch/expiry/MRP or unseen brand/company.',
              thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
              responseMimeType: 'application/json',
              ...(candidate.useSchema ? { responseSchema: stripSchema } : {}),
            },
          });
          const parsed = extractSafeJsonObject(response.text ?? '');
          if (!parsed) {
            throw new SyntaxError('Incomplete strip scan JSON.');
          }
          parsedObj = parsed;
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          const errStatus = getGeminiErrorStatus(err);
          if (candidate.model === 'gemini-4-hydrogen' && errStatus === 429) {
            const waitSec = Math.max(30, parseRetryAfterSeconds(err) ?? 60);
            hydrogenCooldownUntil = Date.now() + waitSec * 1000;
          }
          if (i < modelSequence.length - 1 && isRetryableGeminiError(err)) {
            await new Promise((resolve) => setTimeout(resolve, 250));
            continue;
          }
          throw err;
        }
      }

      if (!parsedObj) {
        throw lastErr ?? new SyntaxError('Could not read strip photo.');
      }

      const medicineName = String(parsedObj.medicineName ?? '').trim();
      const rawMfgCo = String(parsedObj.manufacturer ?? '').trim();
      let manufacturer =
        rawMfgCo && rawMfgCo.toLowerCase() !== 'generic' ? rawMfgCo : '';
      let salt = String(parsedObj.salt ?? '').trim();
      let schedule = normalizeSchedule(parsedObj.schedule);
      const rawExp = String(parsedObj.expiry ?? '').trim();
      const hasExp = /\d{1,2}\s*[/-]\s*\d{2,4}/.test(rawExp);
      const rawMfg = String(parsedObj.mfgDate ?? '').trim();
      const hasMfg = /\d{1,2}\s*[/-]\s*\d{2,4}/.test(rawMfg);
      let packUnit = normalizePackUnit(parsedObj.packUnit);
      const rawPack = Number(parsedObj.packSize);
      let packSize = Number.isFinite(rawPack) && rawPack >= 1 ? Math.min(1000, Math.round(rawPack)) : 10;
      const rawMrp = Number(parsedObj.mrp);
      let gstPct = normalizeGstRate(parsedObj.gstPct);

      if (medicineName && needsSaltLookup(medicineName, salt)) {
        const localMatch = findLocalMasterMatch(medicineName);
        if (localMatch && !needsSaltLookup(medicineName, localMatch.salt)) {
          salt = localMatch.salt;
          if (!manufacturer && localMatch.manufacturer) {
            manufacturer = localMatch.manufacturer;
          }
          if (!parsedObj.packSize && localMatch.packSize) {
            packSize = localMatch.packSize;
          }
          if (!parsedObj.packUnit && localMatch.packUnit) {
            packUnit = localMatch.packUnit;
          }
          if (parsedObj.gstPct === undefined) {
            gstPct = localMatch.gstPct;
          }
        } else {
          try {
            const enriched = await lookupSaltsWithGemini(ai, [
              {
                key: 'strip',
                medicineName,
                manufacturer: manufacturer || undefined,
              },
            ]);
            const found = enriched[0];
            if (found && found.salt && !needsSaltLookup(medicineName, found.salt)) {
              salt = found.salt;
              if (!manufacturer && found.manufacturer) {
                manufacturer = found.manufacturer;
              }
              if (schedule === 'OTC' && found.schedule) {
                schedule = found.schedule;
              }
            }
          } catch {
            // keep best-effort vision output if grounding lookup skips
          }
        }
      }

      res.json({
        medicineName,
        manufacturer,
        salt,
        batchNo: String(parsedObj.batchNo ?? '').trim().toUpperCase().replace(/\s+/g, ''),
        expiry: hasExp ? normalizeExpiry(rawExp) : '',
        mfgDate: hasMfg ? normalizeExpiry(rawMfg) : '',
        mrp: Number.isFinite(rawMrp) && rawMrp > 0 ? round2(rawMrp) : 0,
        packSize,
        packUnit,
        schedule,
        hsn: String(parsedObj.hsn ?? '3004').replace(/[^0-9]/g, '').slice(0, 8) || '3004',
        gstPct,
        barcode: String(parsedObj.barcode ?? '').trim(),
      });
    } catch (err: unknown) {
      const { status, message, retryAfterSeconds } = formatGeminiErrorMessage(err);
      if (retryAfterSeconds) {
        res.setHeader('Retry-After', String(retryAfterSeconds));
      }
      res.status(status).json({ error: message, retryAfterSeconds });
    }
  });

  app.post('/api/prescription/analyze', async (req, res) => {
    try {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        res.status(500).json({
          error: 'GEMINI_API_KEY is not configured. Please check your key in Settings > Secrets.',
        });
        return;
      }

      const rawBase64 = String(req.body?.imageBase64 ?? '').trim();
      const rawMime = String(req.body?.mimeType ?? 'image/jpeg').trim().toLowerCase();
      if (!rawBase64) {
        res.status(400).json({ error: 'Please upload or capture a prescription photo.' });
        return;
      }
      if (!ALLOWED_MIME_TYPES.has(rawMime) || rawMime === 'application/pdf') {
        res.status(400).json({
          error: 'Unsupported format. Please upload a prescription photo (JPG, PNG, WEBP, or HEIC).',
        });
        return;
      }

      const cleanBase64 = rawBase64.includes(',') ? rawBase64.split(',').pop() || '' : rawBase64;
      if (!cleanBase64 || cleanBase64.length > 18 * 1024 * 1024) {
        res.status(400).json({ error: 'Prescription photo is empty or too large (max ~12 MB).' });
        return;
      }

      const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;

      // Optional second image: shadow-removed, ink-enhanced high-contrast copy of the same Rx
      const rawEnhancedBase64 = String(req.body?.enhancedImageBase64 ?? '').trim();
      const rawEnhancedMime = String(req.body?.enhancedMimeType ?? 'image/jpeg').trim().toLowerCase();
      let cleanEnhancedBase64 = '';
      let enhancedMimeType = 'image/jpeg';
      if (
        rawEnhancedBase64 &&
        ALLOWED_MIME_TYPES.has(rawEnhancedMime) &&
        rawEnhancedMime !== 'application/pdf'
      ) {
        const candidateEnh = rawEnhancedBase64.includes(',')
          ? rawEnhancedBase64.split(',').pop() || ''
          : rawEnhancedBase64;
        if (candidateEnh && candidateEnh.length <= 16 * 1024 * 1024) {
          cleanEnhancedBase64 = candidateEnh;
          enhancedMimeType = rawEnhancedMime === 'image/jpg' ? 'image/jpeg' : rawEnhancedMime;
        }
      }

      const readMode: 'standard' | 'deep' =
        String(req.body?.mode ?? 'standard').toLowerCase() === 'deep' ? 'deep' : 'standard';

      // Optional capped store medicine list strictly for spelling disambiguation of ambiguous ink
      const rawHints = Array.isArray(req.body?.catalogHints) ? req.body.catalogHints : [];
      const seenHints = new Set<string>();
      const catalogHints: string[] = [];
      for (const h of rawHints) {
        const cleaned = String(h ?? '')
          .replace(/[\r\n\t]+/g, ' ')
          .replace(/[<>`]/g, '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 60);
        if (!cleaned || cleaned.length < 2) continue;
        const key = cleaned.toLowerCase();
        if (seenHints.has(key)) continue;
        seenHints.add(key);
        catalogHints.push(cleaned);
        if (catalogHints.length >= 140) break;
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const rxSystemInstruction =
        'You are a veteran Indian retail pharmacist with 20+ years of experience accurately deciphering messy, cursive, and faded handwritten Indian doctor prescriptions (OPD/clinic parcha). Read carefully line by line before answering. NEVER invent medicines that are not physically written on the page. Never silently guess unclear handwriting — when strokes are ambiguous, pick the most visually and clinically accurate Indian brand/strength, set confidence to "low" or "medium", and list 2-4 realistic alternative readings in possibleAlternatives. Output strictly valid compact JSON matching the schema.';

      const dualImageNote = cleanEnhancedBase64
        ? `Two views of the EXACT SAME prescription are attached:
- Image 1: Original color photo (use color to separate blue/black/purple doctor ink from printed clinic letterhead, red stamps, ruled lines, and margins).
- Image 2: Shadow-removed, high-contrast ink-enhanced copy of Image 1 (use this to decipher faint strokes, cursive tails, digits like 250/500/625/650, decimal points, and bottom lines).
Cross-check BOTH images for every single medicine line before finalizing.`
        : 'Examine the prescription image carefully, zooming mentally into every handwritten line, digit, suffix, and margin note.';

      const hintsBlock =
        catalogHints.length > 0
          ? `\nOptional spelling reference — medicines currently stocked at this retail store (use ONLY to disambiguate genuinely unclear handwriting whose pen strokes closely resemble a listed brand; NEVER substitute or hallucinate an item from this list if the handwriting clearly reads something else):\n${catalogHints.join(' | ')}\n`
          : '';

      const rxPrompt = `${dualImageNote}

Follow this careful pharmacist reading process:
1. Orientation check: Check whether the page is upright (0), rotated sideways (90 or 270), or upside down (180). Still read the entire prescription properly if rotated, and report needsRotation=true + rotationAngleHint (the clockwise degrees needed to make text upright: 0, 90, 180, or 270).
2. Filter non-Rx text: Ignore clinic phone numbers, addresses, doctor registration numbers, lab tests/investigations (CBC, ESR, X-Ray, USG, RBS, ECG, LFT, KFT), and vitals (BP, PR, SpO2, Temp, Wt) — put brief useful diagnosis/complaints/advice into "notes" only.
3. Extract EVERY prescribed medicine line in top-to-bottom order (look closely for "Rx", "Tab", "T.", "Cap", "C.", "Syp", "Syr", "Susp", "Inj", "I/V", "I/M", "Oint", "Cr", "Gel", "Lot", "Drop", "Drp", "Spray", "Sachet", "Pow", "Inh", "Resp", "Rotacap", "Gargle", "Mouthwash", "IVF", numbered lines 1/2/3/4/5, and faded lines near the bottom or next to stamps). Do NOT skip any medicine line and do NOT merge two medicines into one item.
4. Clinical & cursive disambiguation:
   - Use the doctor's specialty/diagnosis (Pediatric, Ortho, Gynae, ENT, Dental, Derm, Eye, Physician, Cardiac, Diabetic, Gastro, Chest) and companion drugs (e.g., antibiotic + antacid/PPI + painkiller/antipyretic + probiotic) to distinguish look-alike cursive words.
   - Inspect suffixes & strengths carefully: 250 vs 500 vs 625 vs 650 vs 1000, DS, Forte, Plus, SP, P, CV, TZ, OZ, LC, FX, D, L, H, AM, SR, ER, XL, DT, MD, CR, Kid, Jr, Trio, GP, M.
   - Common Indian brand examples & exact salts to cross-check: Augmentin 625 / Moxikind-CV 625 (Amoxycillin 500mg + Clavulanic Acid 125mg), Pan-D / Pantocid-D (Pantoprazole 40mg + Domperidone 30mg), Pan 40 / Pantocid 40 (Pantoprazole 40mg), Omez-D (Omeprazole 20mg + Domperidone 30mg), Rabekind-DSR / Razo-D (Rabeprazole 20mg + Domperidone 30mg), Zerodol-SP (Aceclofenac 100mg + Paracetamol 325mg + Serratiopeptidase 15mg), Zerodol-P (Aceclofenac 100mg + Paracetamol 325mg), Dolo 650 / Calpol 650 (Paracetamol 650mg), Combiflam (Ibuprofen 400mg + Paracetamol 325mg), Azee 500 / Azithral 500 (Azithromycin 500mg), Taxim-O 200 / Zifi 200 (Cefixime 200mg), Monocef-O 200 / Gudcef 200 (Cefpodoxime 200mg), Ceftum 500 (Cefuroxime 500mg), Oflox-OZ / Zenflox-OZ (Ofloxacin 200mg + Ornidazole 500mg), Norflox-TZ (Norfloxacin 400mg + Tinidazole 600mg), Montair-LC / Montek-LC (Montelukast 10mg + Levocetirizine 5mg), Allegra 120 (Fexofenadine 120mg), Atarax 25 (Hydroxyzine 25mg), Ondem 4 / Vomikind 4 (Ondansetron 4mg), Meftal-Spas (Mefenamic Acid 250mg + Dicyclomine 10mg), Cyclopam (Dicyclomine 20mg + Paracetamol 500mg), Defcort 6 (Deflazacort 6mg), Shelcal 500 (Calcium Carbonate 500mg + Vitamin D3 250IU), Becosules (B-Complex + Vitamin C), Udiliv 300 (Ursodeoxycholic Acid 300mg), Telma 40 (Telmisartan 40mg), Amlong 5 (Amlodipine 5mg), Glycomet-GP 1 (Glimepiride 1mg + Metformin 500mg), Ecosprin 75 (Aspirin 75mg), Atorva 10 (Atorvastatin 10mg), Rosuvas 10 (Rosuvastatin 10mg).
5. Decode Indian dosing shorthand accurately:
   - OD / 1-0-0 / 0-0-1 = 1x daily | BD / BID / 1-0-1 = twice daily (subah-shaam) | TDS / TID / 1-1-1 = thrice daily | QID / QDS = 4x daily | HS = bedtime (raat ko) | SOS / PRN = when needed | AC / BBF = before food | PC / AF = after food | STAT = immediately | x3d / x5d / x1w / x10d / x1m = duration | 5 ml / 2 tsp / 1/2 tab = exact dose.
${hintsBlock}
Return JSON with:
- doctorName: Doctor name from letterhead/signature if visible, else ""
- patientName: Patient name if visible, else ""
- prescriptionDate: Date written if visible, else ""
- notes: Short diagnosis/complaint/advice if readable, else ""
- needsRotation: true ONLY if text is noticeably rotated sideways or upside-down
- rotationAngleHint: 0, 90, 180, or 270 (clockwise rotation needed so text becomes upright)
- readQuality: "clear" (easy printed/neat writing), "moderate" (typical cursive, mostly readable), or "difficult" (very messy/faded/blurred)
- items: Array of every prescribed item in order:
  - writtenText: Exact short transcription of the handwritten/printed strokes on that line (e.g. "T. Aug 625 BD x 5d PC")
  - medicineName: Best decoded Indian brand name + strength (or generic name if prescribed generically)
  - salt: Exact active generic pharmaceutical composition with strengths separated by " + " (never copy brand name into salt). Return "" only if genuinely unreadable.
  - dosage: Clear human-friendly dosing instruction (e.g. "1 tab twice daily (subah-shaam) · After food")
  - duration: Duration if written (e.g. "5 days", "3 days", "SOS"), else ""
  - packUnit: One of "Tab", "Cap", "Syp", "Susp", "Drop", "Inj", "Vial", "Amp", "Oint", "Gel", "Lotion", "Spray", "Powder", "Sachet", "Inhaler", "Bottle", "Tube", "Pack"
  - confidence: "high" (unambiguous strokes), "medium" (likely correct, pharmacist double-check), or "low" (messy/ambiguous handwriting — pharmacist MUST verify)
  - possibleAlternatives: 2 to 4 plausible Indian brand/strength readings whenever confidence is "low" or "medium" (empty [] only if completely unambiguous printed/clear text)`;

      const rxSchema = {
        type: 'object',
        properties: {
          doctorName: { type: 'string' },
          patientName: { type: 'string' },
          prescriptionDate: { type: 'string' },
          notes: { type: 'string' },
          needsRotation: { type: 'boolean' },
          rotationAngleHint: { type: 'number' },
          readQuality: { type: 'string', enum: ['clear', 'moderate', 'difficult'] },
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                writtenText: { type: 'string' },
                medicineName: { type: 'string' },
                salt: { type: 'string' },
                dosage: { type: 'string' },
                duration: { type: 'string' },
                packUnit: { type: 'string' },
                confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
                possibleAlternatives: {
                  type: 'array',
                  items: { type: 'string' },
                },
              },
              required: ['writtenText', 'medicineName', 'salt', 'confidence'],
            },
          },
        },
        required: ['items'],
      };

      const attempts: Array<{
        model: string;
        thinkingLevel: 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';
        timeoutMs: number;
      }> =
        readMode === 'deep'
          ? [
              { model: 'gemini-4-hydrogen', thinkingLevel: 'xhigh', timeoutMs: 65000 },
              { model: 'gemini-4-hydrogen', thinkingLevel: 'high', timeoutMs: 45000 },
              { model: 'gemini-helium', thinkingLevel: 'high', timeoutMs: 36000 },
              { model: 'gemini-helium', thinkingLevel: 'medium', timeoutMs: 28000 },
            ]
          : [
              { model: 'gemini-4-hydrogen', thinkingLevel: 'high', timeoutMs: 45000 },
              { model: 'gemini-helium', thinkingLevel: 'high', timeoutMs: 32000 },
              { model: 'gemini-helium', thinkingLevel: 'medium', timeoutMs: 24000 },
              { model: 'gemini-3.5-flash-lite', thinkingLevel: 'low', timeoutMs: 20000 },
            ];

      const inputParts: Array<
        | { type: 'image'; mime_type: string; data: string }
        | { type: 'text'; text: string }
      > = [
        {
          type: 'image',
          mime_type: mimeType,
          data: cleanBase64,
        },
      ];

      if (cleanEnhancedBase64) {
        inputParts.push({
          type: 'image',
          mime_type: enhancedMimeType,
          data: cleanEnhancedBase64,
        });
      }

      inputParts.push({
        type: 'text',
        text: rxPrompt,
      });

      let parsedObj: Record<string, unknown> | null = null;
      let lastErr: unknown = null;

      for (let i = 0; i < attempts.length; i++) {
        const candidate = attempts[i];
        try {
          const interaction = await runWithTimeout(
            () =>
              ai.interactions.create({
                model: candidate.model,
                input: inputParts,
                system_instruction: rxSystemInstruction,
                generation_config: {
                  thinking_level: candidate.thinkingLevel,
                },
                response_format: {
                  type: 'text',
                  mime_type: 'application/json',
                  schema: rxSchema,
                },
                store: false,
              }),
            candidate.timeoutMs
          );

          const rawText = (interaction.output_text ?? '').trim();
          const parsed = extractSafeJsonObject(rawText);
          if (!parsed || !Array.isArray(parsed.items)) {
            throw new SyntaxError('Incomplete prescription analysis JSON.');
          }
          parsedObj = parsed;
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          if (i < attempts.length - 1 && isRetryableGeminiError(err)) {
            console.log(
              `Prescription analysis switching from ${candidate.model}/${candidate.thinkingLevel} (${getGeminiErrorStatus(err)}) to ${attempts[i + 1].model}/${attempts[i + 1].thinkingLevel}.`
            );
            await new Promise((resolve) => setTimeout(resolve, 250));
            continue;
          }
          throw err;
        }
      }

      if (!parsedObj || !Array.isArray(parsedObj.items)) {
        throw lastErr ?? new SyntaxError('Could not read this prescription photo.');
      }

      const rawItems = parsedObj.items as Array<Record<string, unknown>>;
      const cleanItems = rawItems
        .map((row, idx) => {
          const medicineName = String(row.medicineName ?? '').trim();
          const writtenText = String(row.writtenText ?? '').trim();
          let salt = String(row.salt ?? '').trim();
          if (!medicineName && !writtenText && !salt) return null;

          const displayName = medicineName || writtenText || 'Unclear Medicine';
          let manufacturer = '';
          const localMatch = findLocalMasterMatch(displayName);
          if (displayName && needsSaltLookup(displayName, salt)) {
            if (localMatch && !needsSaltLookup(displayName, localMatch.salt)) {
              salt = localMatch.salt;
              manufacturer = localMatch.manufacturer || '';
            } else {
              const cached = getCachedServerSalt(displayName);
              if (cached && !needsSaltLookup(displayName, cached.salt)) {
                salt = cached.salt;
                manufacturer = cached.manufacturer || '';
              }
            }
          } else {
            if (localMatch?.manufacturer) {
              manufacturer = localMatch.manufacturer;
            }
            if (salt && !needsSaltLookup(displayName, salt)) {
              setCachedServerSalt(displayName, {
                salt,
                manufacturer,
              });
            }
          }

          const rawConf = String(row.confidence ?? 'medium').toLowerCase();
          const confidence: 'high' | 'medium' | 'low' =
            rawConf === 'high' ? 'high' : rawConf === 'low' ? 'low' : 'medium';

          const possibleAlternatives = Array.isArray(row.possibleAlternatives)
            ? Array.from(
                new Set(
                  row.possibleAlternatives
                    .map((alt) => String(alt ?? '').trim())
                    .filter((alt) => alt && alt.toLowerCase() !== displayName.toLowerCase())
                )
              ).slice(0, 4)
            : [];

          return {
            id: `rx-item-${idx + 1}`,
            writtenText: writtenText || displayName,
            medicineName: displayName,
            salt,
            manufacturer,
            dosage: String(row.dosage ?? '').trim(),
            duration: String(row.duration ?? '').trim(),
            packUnit: normalizePackUnit(row.packUnit),
            confidence,
            possibleAlternatives,
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
        .slice(0, 30);

      const rawAngle = Number(parsedObj.rotationAngleHint ?? 0);
      const rotationAngleHint =
        rawAngle === 90 || rawAngle === 180 || rawAngle === 270 ? rawAngle : 0;
      const rawQuality = String(parsedObj.readQuality ?? 'moderate').toLowerCase();
      const readQuality: 'clear' | 'moderate' | 'difficult' =
        rawQuality === 'clear' ? 'clear' : rawQuality === 'difficult' ? 'difficult' : 'moderate';

      res.json({
        doctorName: String(parsedObj.doctorName ?? '').trim(),
        patientName: String(parsedObj.patientName ?? '').trim(),
        prescriptionDate: String(parsedObj.prescriptionDate ?? '').trim(),
        notes: String(parsedObj.notes ?? '').trim(),
        needsRotation: Boolean(parsedObj.needsRotation) && rotationAngleHint !== 0,
        rotationAngleHint,
        readQuality,
        readMode,
        items: cleanItems,
      });
    } catch (err: unknown) {
      const { status, message, retryAfterSeconds } = formatGeminiErrorMessage(err);
      if (retryAfterSeconds) {
        res.setHeader('Retry-After', String(retryAfterSeconds));
      }
      res.status(status).json({ error: message, retryAfterSeconds });
    }
  });

  // Always return JSON for unmatched /api/* routes instead of HTML SPA fallback
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Ensure Express body-parser/payload errors on /api/* return JSON instead of HTML <!doctype>
  app.use(
    (
      err: { status?: number; statusCode?: number; type?: string; message?: string },
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (!req.path.startsWith('/api')) {
        next(err);
        return;
      }
      if (err?.type === 'entity.too.large' || err?.status === 413) {
        res.status(413).json({
          error: 'Bill image/PDF is too large. Please compress or upload smaller pages.',
        });
        return;
      }
      const status = err?.status || err?.statusCode || 500;
      res.status(status).json({
        error: err?.message || 'Unexpected server error while processing API request.',
      });
    }
  );

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
