import { Medicine, MedicineBatch, ScheduleType } from '../types/pharmacy';

const BATCH_MEMORY_STORAGE_KEY = 'marg_pharma_batch_history_v1';
const MAX_BATCH_HISTORY_ENTRIES = 600;

export interface BatchMemoryRecord {
  batchNo: string;
  medicineId?: string;
  medicineName: string;
  manufacturer: string;
  salt: string;
  rack: string;
  packSize: number;
  packUnit: string;
  schedule: ScheduleType;
  hsn: string;
  gstPct: 0 | 5 | 12 | 18;
  expiry: string;
  expiryDate: string;
  ptr: number;
  netRate: number;
  mrp: number;
  baseRate: number;
  doctorRate: number;
  supplierName: string;
  scheme?: string;
  purchaseDiscountPct?: number;
  lastUpdatedIso: string;
  inActiveStock?: boolean;
  stripsInStock?: number;
  looseTabsInStock?: number;
  activeBatchId?: string;
}

export function loadBatchMemory(): BatchMemoryRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(BATCH_MEMORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is BatchMemoryRecord =>
        Boolean(item && typeof item === 'object' && typeof item.batchNo === 'string' && item.batchNo.trim())
    );
  } catch {
    return [];
  }
}

export function saveBatchMemory(records: BatchMemoryRecord[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      BATCH_MEMORY_STORAGE_KEY,
      JSON.stringify(records.slice(0, MAX_BATCH_HISTORY_ENTRIES))
    );
  } catch {
    // Ignore quota errors
  }
}

export function syncBatchesIntoMemory(batches: MedicineBatch[], medicines: Medicine[]): void {
  if (batches.length === 0 || medicines.length === 0) return;
  const medById = new Map(medicines.map((m) => [m.id, m]));
  const existing = loadBatchMemory();
  const map = new Map<string, BatchMemoryRecord>();

  for (const rec of existing) {
    const key = `${rec.batchNo.trim().toUpperCase()}__${rec.medicineName.trim().toLowerCase()}`;
    map.set(key, rec);
  }

  const nowIso = new Date().toISOString();
  for (const b of batches) {
    const med = medById.get(b.medicineId);
    if (!med || !b.batchNo.trim()) continue;
    const key = `${b.batchNo.trim().toUpperCase()}__${med.name.trim().toLowerCase()}`;
    map.set(key, {
      batchNo: b.batchNo.trim().toUpperCase(),
      medicineId: med.id,
      medicineName: med.name,
      manufacturer: med.manufacturer,
      salt: med.salt,
      rack: med.rack,
      packSize: med.packSize,
      packUnit: med.packUnit,
      schedule: med.schedule,
      hsn: med.hsn || '3004',
      gstPct: b.batchGstRate ?? med.gstPct,
      expiry: b.expiry,
      expiryDate: b.expiryDate,
      ptr: b.ptr,
      netRate: b.netRate ?? b.ptr,
      mrp: b.mrp,
      baseRate: b.baseRate,
      doctorRate: b.doctorRate ?? Math.round(b.ptr * 1.1 * 100) / 100,
      supplierName: b.supplierName,
      scheme: b.scheme,
      purchaseDiscountPct: b.purchaseDiscountPct,
      lastUpdatedIso: nowIso,
    });
  }

  const nextList = Array.from(map.values()).sort((a, b) =>
    b.lastUpdatedIso.localeCompare(a.lastUpdatedIso)
  );
  saveBatchMemory(nextList);
}

/**
 * Look up matching batch records from live inventory batches first,
 * then fallback to persistent localStorage batch history.
 */
export function lookupBatchMatches(
  batchQuery: string,
  batches: MedicineBatch[],
  medicines: Medicine[],
  limit = 6
): BatchMemoryRecord[] {
  const q = batchQuery.trim().toUpperCase();
  if (q.length < 2) return [];

  const medById = new Map(medicines.map((m) => [m.id, m]));
  const matches: Array<{ score: number; record: BatchMemoryRecord }> = [];
  const seenKeys = new Set<string>();

  for (const b of batches) {
    const bNo = b.batchNo.trim().toUpperCase();
    if (!bNo.includes(q)) continue;
    const med = medById.get(b.medicineId);
    if (!med) continue;
    const dedupKey = `${bNo}__${med.name.trim().toLowerCase()}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);
    const exact = bNo === q ? 0 : bNo.startsWith(q) ? 1 : 2;
    matches.push({
      score: exact,
      record: {
        batchNo: bNo,
        medicineId: med.id,
        medicineName: med.name,
        manufacturer: med.manufacturer,
        salt: med.salt,
        rack: med.rack,
        packSize: med.packSize,
        packUnit: med.packUnit,
        schedule: med.schedule,
        hsn: med.hsn || '3004',
        gstPct: b.batchGstRate ?? med.gstPct,
        expiry: b.expiry,
        expiryDate: b.expiryDate,
        ptr: b.ptr,
        netRate: b.netRate ?? b.ptr,
        mrp: b.mrp,
        baseRate: b.baseRate,
        doctorRate: b.doctorRate ?? Math.round(b.ptr * 1.1 * 100) / 100,
        supplierName: b.supplierName,
        scheme: b.scheme,
        purchaseDiscountPct: b.purchaseDiscountPct,
        lastUpdatedIso: new Date().toISOString(),
        inActiveStock: true,
        stripsInStock: b.stripsInStock,
        looseTabsInStock: b.looseTabsInStock,
        activeBatchId: b.id,
      },
    });
  }

  const history = loadBatchMemory();
  for (const rec of history) {
    const bNo = rec.batchNo.trim().toUpperCase();
    if (!bNo.includes(q)) continue;
    const dedupKey = `${bNo}__${rec.medicineName.trim().toLowerCase()}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);
    const exact = bNo === q ? 0.5 : bNo.startsWith(q) ? 1.5 : 2.5;
    matches.push({
      score: exact,
      record: {
        ...rec,
        inActiveStock: false,
      },
    });
  }

  return matches
    .sort((a, b) => a.score - b.score || b.record.lastUpdatedIso.localeCompare(a.record.lastUpdatedIso))
    .slice(0, limit)
    .map((m) => m.record);
}

export interface ParsedGs1Data {
  gtin?: string;
  batchNo?: string;
  expiryMmYy?: string;
  expiryIso?: string;
  serialNo?: string;
}

/**
 * Parses Indian Pharma 2D GS1 DataMatrix / QR codes such as:
 * (01)08901234567890(10)CT26297(17)270831(21)12345
 * or FNC1 (\x1D) delimited GS1 strings: 01089012345678901727083110CT26297\x1D211234
 */
export function parseGs1PharmaBarcode(raw: string): ParsedGs1Data | null {
  const input = raw.trim();
  if (!input || input.length < 10) return null;

  const result: ParsedGs1Data = {};

  // Format 1: Parenthesized HRI e.g. (01)0890...(10)BATCH123(17)270930
  if (/\((01|10|17|21)\)/.test(input)) {
    const gtinMatch = input.match(/\(01\)(\d{8,14})/);
    const batchMatch = input.match(/\(10\)([^\(\x1D]{1,24})/);
    const expMatch = input.match(/\(17\)(\d{6})/);
    const serMatch = input.match(/\(21\)([^\(\x1D]{1,24})/);
    if (gtinMatch) result.gtin = gtinMatch[1];
    if (batchMatch) result.batchNo = batchMatch[1].trim().toUpperCase();
    if (expMatch) {
      const yymmdd = expMatch[1];
      const yy = yymmdd.slice(0, 2);
      const mm = yymmdd.slice(2, 4);
      const dd = yymmdd.slice(4, 6) === '00' ? '28' : yymmdd.slice(4, 6);
      if (Number(mm) >= 1 && Number(mm) <= 12) {
        result.expiryMmYy = `${mm}/${yy}`;
        result.expiryIso = `20${yy}-${mm}-${dd}`;
      }
    }
    if (serMatch) result.serialNo = serMatch[1].trim();
    return result.gtin || result.batchNo || result.expiryMmYy ? result : null;
  }

  // Format 2: Raw GS1 AI stream starting with 01 + 14-digit GTIN
  const cleaned = input.replace(/^\]d2/i, '');
  if (cleaned.startsWith('01') && /^01\d{14}/.test(cleaned)) {
    result.gtin = cleaned.slice(2, 16);
    let cursor = 16;
    while (cursor < cleaned.length) {
      if (cleaned[cursor] === '\x1D') {
        cursor += 1;
        continue;
      }
      const ai = cleaned.slice(cursor, cursor + 2);
      if (ai === '17' && /^\d{6}/.test(cleaned.slice(cursor + 2, cursor + 8))) {
        const yymmdd = cleaned.slice(cursor + 2, cursor + 8);
        const yy = yymmdd.slice(0, 2);
        const mm = yymmdd.slice(2, 4);
        const dd = yymmdd.slice(4, 6) === '00' ? '28' : yymmdd.slice(4, 6);
        if (Number(mm) >= 1 && Number(mm) <= 12) {
          result.expiryMmYy = `${mm}/${yy}`;
          result.expiryIso = `20${yy}-${mm}-${dd}`;
        }
        cursor += 8;
      } else if (ai === '10') {
        const rest = cleaned.slice(cursor + 2);
        const gsIdx = rest.indexOf('\x1D');
        const val = (gsIdx >= 0 ? rest.slice(0, gsIdx) : rest).slice(0, 20).trim();
        if (val) result.batchNo = val.toUpperCase();
        cursor += 2 + (gsIdx >= 0 ? gsIdx + 1 : rest.length);
      } else if (ai === '21') {
        const rest = cleaned.slice(cursor + 2);
        const gsIdx = rest.indexOf('\x1D');
        const val = (gsIdx >= 0 ? rest.slice(0, gsIdx) : rest).slice(0, 20).trim();
        if (val) result.serialNo = val;
        cursor += 2 + (gsIdx >= 0 ? gsIdx + 1 : rest.length);
      } else {
        break;
      }
    }
    return result.gtin || result.batchNo || result.expiryMmYy ? result : null;
  }

  return null;
}
