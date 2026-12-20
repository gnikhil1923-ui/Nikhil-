import type { MedicineMasterEntry } from '../data/indianMedicineMaster';

const IDB_NAME = 'marg_medicine_master_idb_v1';
const IDB_STORE = 'catalog';
const IDB_KEY = 'imported_master_v1';

// Compact tuple storage keeps 250k+ records lightweight in IndexedDB & RAM:
// [name, manufacturer, salt, packSize, packUnit, hsn, gstPct, approxMrp]
export type CompactMedicineTuple = [
  string,
  string,
  string,
  number,
  string,
  string,
  0 | 5 | 12 | 18,
  number,
];

export interface ImportedCatalogStats {
  count: number;
  sourceName: string;
  updatedAt: string;
  loaded: boolean;
}

export interface ImportProgress {
  phase: 'reading' | 'parsing' | 'indexing' | 'saving';
  pct: number;
  parsedCount: number;
}

interface StoredCatalogPayload {
  id: string;
  sourceName: string;
  updatedAt: string;
  entries: CompactMedicineTuple[];
}

let cachedEntries: CompactMedicineTuple[] = [];
let cachedStats: ImportedCatalogStats = {
  count: 0,
  sourceName: '',
  updatedAt: '',
  loaded: false,
};
let prefixBuckets: Map<string, number[]> = new Map();
let exactIndex: Map<string, number> = new Map();
let initPromise: Promise<void> | null = null;
const listeners = new Set<() => void>();

function notifyListeners() {
  listeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // ignore subscriber errors
    }
  });
}

export function subscribeMedicineMasterUpdates(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function normAlphaNum(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function normBrandOnly(raw: string): string {
  return raw
    .toLowerCase()
    .replace(
      /\b(tablets?|tabs?|capsules?|caps?|syrups?|syps?|suspensions?|susps?|injections?|injs?|ointments?|oints?|creams?|gels?|lotions?|drops?|drps?|sprays?|powders?|sachets?|inhalers?|respules?|rotacaps?|pens?|bottles?|tubes?|packs?|pcs?|solutions?|oral|liquid|chewable|pr|sr|er|dt)\b/g,
      ' '
    )
    .replace(/[^a-z0-9]/g, '');
}

function tupleToEntry(t: CompactMedicineTuple): MedicineMasterEntry {
  return {
    name: t[0],
    manufacturer: t[1],
    salt: t[2],
    packSize: t[3],
    packUnit: t[4],
    schedule: 'OTC',
    hsn: t[5],
    gstPct: t[6],
    approxMrp: t[7] > 0 ? t[7] : undefined,
  };
}

function rebuildSearchIndexes(entries: CompactMedicineTuple[]): void {
  const nextBuckets = new Map<string, number[]>();
  const nextExact = new Map<string, number>();

  for (let idx = 0; idx < entries.length; idx++) {
    const [name, , salt] = entries[idx];
    const ex = normAlphaNum(name);
    if (ex && !nextExact.has(ex)) nextExact.set(ex, idx);
    const br = normBrandOnly(name);
    if (br && !nextExact.has(br)) nextExact.set(br, idx);

    // Index every 2-char word prefix of brand name + first 2 words of salt for <2ms lookup across 250k+ rows
    const wordSource = `${name} ${salt.slice(0, 60)}`.toLowerCase();
    const words = wordSource.split(/[^a-z0-9]+/);
    const seenKeysForRow = new Set<string>();
    for (let w = 0; w < words.length; w++) {
      const word = words[w];
      if (word.length < 2) continue;
      const key = word.slice(0, 2);
      if (seenKeysForRow.has(key)) continue;
      seenKeysForRow.add(key);
      let arr = nextBuckets.get(key);
      if (!arr) {
        arr = [];
        nextBuckets.set(key, arr);
      }
      arr.push(idx);
    }
  }

  prefixBuckets = nextBuckets;
  exactIndex = nextExact;
}

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || typeof window.indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = window.indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open medicine database'));
  });
}

async function writeCatalogToIdb(payload: StoredCatalogPayload): Promise<void> {
  const db = await openIdb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    const store = tx.objectStore(IDB_STORE);
    store.put(payload);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to write medicine database'));
    };
  });
}

async function readCatalogFromIdb(): Promise<StoredCatalogPayload | null> {
  const db = await openIdb();
  return new Promise<StoredCatalogPayload | null>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const store = tx.objectStore(IDB_STORE);
    const req = store.get(IDB_KEY);
    req.onsuccess = () => {
      db.close();
      resolve((req.result as StoredCatalogPayload | undefined) ?? null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error ?? new Error('Failed to read medicine database'));
    };
  });
}

export function initImportedMedicineDb(): Promise<void> {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    try {
      const payload = await readCatalogFromIdb();
      if (payload && Array.isArray(payload.entries) && payload.entries.length > 0) {
        cachedEntries = payload.entries;
        rebuildSearchIndexes(cachedEntries);
        cachedStats = {
          count: cachedEntries.length,
          sourceName: payload.sourceName || 'Imported CSV',
          updatedAt: payload.updatedAt || '',
          loaded: true,
        };
      } else {
        cachedStats = { ...cachedStats, loaded: true };
      }
    } catch {
      cachedStats = { ...cachedStats, loaded: true };
    }
    notifyListeners();
  })();
  return initPromise;
}

// Kick off background hydration cleanly in the browser
if (typeof window !== 'undefined') {
  void initImportedMedicineDb();
}

export function getImportedMedicineDbStats(): ImportedCatalogStats {
  return cachedStats;
}

export async function clearImportedMedicineDb(): Promise<void> {
  cachedEntries = [];
  prefixBuckets = new Map();
  exactIndex = new Map();
  cachedStats = {
    count: 0,
    sourceName: '',
    updatedAt: '',
    loaded: true,
  };
  try {
    const db = await openIdb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(IDB_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // ignore
  }
  notifyListeners();
}

export function findImportedMedicineMatch(medicineName: string): MedicineMasterEntry | undefined {
  if (cachedEntries.length === 0) return undefined;
  const ex = normAlphaNum(medicineName);
  if (ex && exactIndex.has(ex)) {
    const t = cachedEntries[exactIndex.get(ex)!];
    if (t) return tupleToEntry(t);
  }
  const br = normBrandOnly(medicineName);
  if (br && exactIndex.has(br)) {
    const t = cachedEntries[exactIndex.get(br)!];
    if (t) return tupleToEntry(t);
  }
  return undefined;
}

export function searchImportedMedicineMaster(
  query: string,
  limit = 16
): MedicineMasterEntry[] {
  if (cachedEntries.length === 0) return [];
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];

  const tokens = q.split(/[^a-z0-9]+/).filter((t) => t.length >= 1);
  if (tokens.length === 0) return [];
  const qAlpha = normAlphaNum(q);

  // Pick smallest bucket matching any >=2 char token for O(bucket) speed
  let candidateIndices: number[] | undefined;
  for (const tok of tokens) {
    if (tok.length < 2) continue;
    const b = prefixBuckets.get(tok.slice(0, 2));
    if (!b || b.length === 0) return [];
    if (!candidateIndices || b.length < candidateIndices.length) {
      candidateIndices = b;
    }
  }
  if (!candidateIndices) return [];

  const scored: Array<{ score: number; entry: MedicineMasterEntry }> = [];
  const maxInspect = 12000;
  let inspected = 0;

  for (let i = 0; i < candidateIndices.length; i++) {
    const t = cachedEntries[candidateIndices[i]];
    if (!t) continue;
    const nameLower = t[0].toLowerCase();
    const mfgLower = t[1].toLowerCase();
    const saltLower = t[2].toLowerCase();
    const combined = `${nameLower} ${mfgLower} ${saltLower}`;

    let matched = tokens.every((tok) => combined.includes(tok));
    if (!matched && qAlpha.length >= 3) {
      matched = normAlphaNum(t[0]).includes(qAlpha) || normAlphaNum(t[2]).includes(qAlpha);
    }
    if (!matched) continue;

    let score = 2;
    if (nameLower.startsWith(q) || normAlphaNum(t[0]).startsWith(qAlpha)) score = 0;
    else if (nameLower.includes(q)) score = 1;

    scored.push({ score, entry: tupleToEntry(t) });
    inspected++;
    if (inspected >= maxInspect && scored.length >= limit * 4) break;
  }

  return scored
    .sort((a, b) => a.score - b.score || a.entry.name.localeCompare(b.entry.name))
    .slice(0, limit)
    .map((x) => x.entry);
}

// Fast RFC-4180 CSV line splitter supporting comma/tab/semicolon & quoted fields
function detectDelimiter(headerLine: string): string {
  const comma = (headerLine.match(/,/g) ?? []).length;
  const tab = (headerLine.match(/\t/g) ?? []).length;
  const semi = (headerLine.match(/;/g) ?? []).length;
  if (tab > comma && tab >= semi) return '\t';
  if (semi > comma && semi > tab) return ';';
  return ',';
}

function splitDelimitedLine(line: string, delim: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delim && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function normalizeUnitFromText(rawTypeOrLabel: string): string {
  const s = rawTypeOrLabel.toLowerCase();
  if (s.includes('syrup') || s.includes('syp')) return 'Syp';
  if (s.includes('susp')) return 'Susp';
  if (s.includes('drop')) return 'Drop';
  if (s.includes('caps')) return 'Cap';
  if (s.includes('inj')) return 'Inj';
  if (s.includes('vial')) return 'Vial';
  if (s.includes('amp')) return 'Amp';
  if (s.includes('oint')) return 'Oint';
  if (s.includes('cream') || s.includes('gel')) return 'gm';
  if (s.includes('lotion')) return 'Lotion';
  if (s.includes('spray')) return 'Spray';
  if (s.includes('powder') || s.includes('sachet')) return 'Sachet';
  if (s.includes('inhaler') || s.includes('rotacap')) return 'Inhaler';
  if (s.includes('ml')) return 'ml';
  if (s.includes('gm') || s.includes('gram')) return 'gm';
  return 'Tab';
}

function parsePackLabel(label: string, fallbackType = ''): { packSize: number; packUnit: string } {
  const numMatch = label.match(/(\d+(?:\.\d+)?)/);
  const packSize = numMatch ? Math.max(1, Math.round(parseFloat(numMatch[1]))) : 10;
  const packUnit = normalizeUnitFromText(`${label} ${fallbackType}`);
  return { packSize, packUnit };
}

function normalizeGstPct(raw: string): 0 | 5 | 12 | 18 {
  const n = parseFloat(raw.replace(/[^\d.]/g, ''));
  if (n === 0) return 0;
  if (n === 5) return 5;
  if (n === 18) return 18;
  return 12;
}

export async function importMedicineCatalogFile(
  file: File,
  mode: 'replace' | 'merge',
  onProgress?: (p: ImportProgress) => void
): Promise<ImportedCatalogStats> {
  await initImportedMedicineDb();

  onProgress?.({ phase: 'reading', pct: 8, parsedCount: 0 });
  const text = await file.text();
  const ext = file.name.toLowerCase();

  const incoming: CompactMedicineTuple[] = [];

  if (ext.endsWith('.json') || text.trimStart().startsWith('[') || text.trimStart().startsWith('{')) {
    onProgress?.({ phase: 'parsing', pct: 35, parsedCount: 0 });
    const parsed = JSON.parse(text) as unknown;
    const rows: Record<string, unknown>[] = Array.isArray(parsed)
      ? (parsed as Record<string, unknown>[])
      : Array.isArray((parsed as Record<string, unknown>)?.medicines)
        ? ((parsed as Record<string, unknown>).medicines as Record<string, unknown>[])
        : [];
    for (const r of rows) {
      if (!r || typeof r !== 'object') continue;
      const name = String(r.name ?? r.medicineName ?? r.item_name ?? r.product_name ?? '').trim();
      if (!name) continue;
      const salt = String(
        r.salt ??
          r.composition ??
          [r.short_composition1, r.short_composition2].filter(Boolean).join(' + ') ??
          ''
      ).trim();
      const mfg = String(r.manufacturer ?? r.manufacturer_name ?? r.company ?? 'Generic').trim() || 'Generic';
      const packInfo = parsePackLabel(String(r.pack_size_label ?? r.packSize ?? '10'), String(r.type ?? r.packUnit ?? ''));
      const mrp = Math.max(0, parseFloat(String(r.approxMrp ?? r.mrp ?? r['price(₹)'] ?? r.price ?? 0)) || 0);
      const gst = normalizeGstPct(String(r.gstPct ?? r.gst ?? '12'));
      const hsn = String(r.hsn ?? '3004').trim() || '3004';
      incoming.push([name, mfg, salt || name, packInfo.packSize, String(r.packUnit ?? packInfo.packUnit), hsn, gst, Math.round(mrp * 100) / 100]);
    }
  } else {
    const lines = text.split(/\r?\n/);
    const headerLine = lines.find((l) => l.trim().length > 0);
    if (!headerLine) {
      throw new Error('Selected CSV file is empty.');
    }
    const delim = detectDelimiter(headerLine);
    const headers = splitDelimitedLine(headerLine, delim).map((h) => h.toLowerCase().replace(/\s+/g, '_'));
    const headerIdx = lines.indexOf(headerLine);

    const findCol = (candidates: string[]): number => {
      for (const c of candidates) {
        const exact = headers.indexOf(c);
        if (exact !== -1) return exact;
      }
      for (const c of candidates) {
        const partial = headers.findIndex((h) => h.includes(c));
        if (partial !== -1) return partial;
      }
      return -1;
    };

    const colName = findCol(['name', 'medicine_name', 'item_name', 'product_name', 'drug_name', 'brand', 'item', 'medicine', 'product']);
    const colMfg = findCol(['manufacturer_name', 'manufacturer', 'company_name', 'company', 'mfg', 'marketer']);
    const colSalt1 = findCol(['short_composition1', 'salt', 'composition', 'generic_name', 'generic', 'ingredient', 'salts', 'formula']);
    const colSalt2 = findCol(['short_composition2', 'composition2']);
    const colPackLabel = findCol(['pack_size_label', 'pack_size', 'packing', 'pack']);
    const colType = findCol(['type', 'pack_unit', 'unit', 'form', 'dosage_form']);
    const colMrp = findCol(['price(₹)', 'price', 'mrp', 'rate']);
    const colHsn = findCol(['hsn', 'hsn_code']);
    const colGst = findCol(['gst', 'gst_pct', 'tax']);

    if (colName === -1) {
      throw new Error(
        'Could not detect Medicine Name column. Make sure the CSV header has "name", "medicine_name", or "item_name".'
      );
    }

    const totalLines = lines.length;
    for (let i = headerIdx + 1; i < totalLines; i++) {
      const line = lines[i];
      if (!line || !line.trim()) continue;
      const cols = splitDelimitedLine(line, delim);
      const name = (cols[colName] ?? '').trim();
      if (name.length < 2) continue;

      const s1 = colSalt1 >= 0 ? (cols[colSalt1] ?? '').trim() : '';
      const s2 = colSalt2 >= 0 ? (cols[colSalt2] ?? '').trim() : '';
      const salt = [s1, s2].filter(Boolean).join(' + ').trim();
      const mfg = (colMfg >= 0 ? (cols[colMfg] ?? '').trim() : '') || 'Generic';
      const packLabel = colPackLabel >= 0 ? cols[colPackLabel] ?? '' : '';
      const typeLabel = colType >= 0 ? cols[colType] ?? '' : '';
      const { packSize, packUnit } = parsePackLabel(packLabel, typeLabel);
      const mrpRaw = colMrp >= 0 ? parseFloat((cols[colMrp] ?? '').replace(/[^\d.]/g, '')) : 0;
      const approxMrp = Number.isFinite(mrpRaw) && mrpRaw > 0 ? Math.round(mrpRaw * 100) / 100 : 0;
      const gstPct = colGst >= 0 ? normalizeGstPct(cols[colGst] ?? '12') : 12;
      const hsn = (colHsn >= 0 ? (cols[colHsn] ?? '').trim() : '') || '3004';

      incoming.push([
        name,
        mfg,
        salt || 'Composition not listed in CSV',
        packSize,
        packUnit,
        hsn,
        gstPct,
        approxMrp,
      ]);

      if (i % 25000 === 0) {
        onProgress?.({
          phase: 'parsing',
          pct: Math.min(75, Math.round(15 + (i / totalLines) * 60)),
          parsedCount: incoming.length,
        });
        await new Promise((r) => window.setTimeout(r, 0));
      }
    }
  }

  if (incoming.length === 0) {
    throw new Error('No valid medicine rows found in the selected file.');
  }

  onProgress?.({ phase: 'indexing', pct: 82, parsedCount: incoming.length });

  let merged: CompactMedicineTuple[];
  if (mode === 'merge' && cachedEntries.length > 0) {
    const map = new Map<string, CompactMedicineTuple>();
    for (const item of cachedEntries) {
      map.set(item[0].trim().toLowerCase(), item);
    }
    for (const item of incoming) {
      map.set(item[0].trim().toLowerCase(), item);
    }
    merged = Array.from(map.values());
  } else {
    const map = new Map<string, CompactMedicineTuple>();
    for (const item of incoming) {
      const k = item[0].trim().toLowerCase();
      if (!map.has(k)) map.set(k, item);
    }
    merged = Array.from(map.values());
  }

  cachedEntries = merged;
  rebuildSearchIndexes(cachedEntries);

  onProgress?.({ phase: 'saving', pct: 92, parsedCount: cachedEntries.length });
  const updatedAt = new Date().toISOString();
  const payload: StoredCatalogPayload = {
    id: IDB_KEY,
    sourceName: file.name,
    updatedAt,
    entries: cachedEntries,
  };
  await writeCatalogToIdb(payload);

  cachedStats = {
    count: cachedEntries.length,
    sourceName: file.name,
    updatedAt,
    loaded: true,
  };
  onProgress?.({ phase: 'saving', pct: 100, parsedCount: cachedEntries.length });
  notifyListeners();
  return cachedStats;
}
