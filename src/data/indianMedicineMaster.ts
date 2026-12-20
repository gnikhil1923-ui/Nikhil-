import { Medicine, ScheduleType } from '../types/pharmacy';
import { PAIN_ANTIBIOTICS_GASTRO_MASTER } from './medicineMasterParts/painAntibioticsGastro';
import { CARDIAC_DIABETES_NEURO_MASTER } from './medicineMasterParts/cardiacDiabetesNeuro';
import { RESPIRATORY_DERMA_SUPPLEMENTS_MASTER } from './medicineMasterParts/respiratoryDermaSupplements';
import { EXTRA_RETAIL_BRANDS_MASTER } from './medicineMasterParts/extraRetailBrands';
import { BASIC_INDIAN_CHEMIST_ESSENTIALS } from './medicineMasterParts/basicIndianChemistEssentials';
import {
  findImportedMedicineMatch,
  getImportedMedicineDbStats,
  ImportedCatalogStats,
  searchImportedMedicineMaster,
  subscribeMedicineMasterUpdates,
} from '../utils/importedMedicineDb';

export interface MedicineMasterEntry {
  name: string;
  manufacturer: string;
  salt: string;
  packSize: number;
  packUnit: string;
  schedule: ScheduleType;
  hsn: string;
  gstPct: 0 | 5 | 12 | 18;
  approxMrp?: number;
}

const RAW_MASTER_ENTRIES: MedicineMasterEntry[] = [
  ...BASIC_INDIAN_CHEMIST_ESSENTIALS,
  ...PAIN_ANTIBIOTICS_GASTRO_MASTER,
  ...CARDIAC_DIABETES_NEURO_MASTER,
  ...RESPIRATORY_DERMA_SUPPLEMENTS_MASTER,
  ...EXTRA_RETAIL_BRANDS_MASTER,
];

export const INDIAN_MEDICINE_MASTER: MedicineMasterEntry[] = (() => {
  const seen = new Set<string>();
  const deduped: MedicineMasterEntry[] = [];
  for (const item of RAW_MASTER_ENTRIES) {
    const key = item.name.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }
  return deduped;
})();

export function getMasterCatalogSummary(): {
  builtinCount: number;
  learnedCount: number;
  imported: ImportedCatalogStats;
  totalCount: number;
} {
  const learnedCount = getLearnedMedicineMaster().length;
  const imported = getImportedMedicineDbStats();
  return {
    builtinCount: INDIAN_MEDICINE_MASTER.length,
    learnedCount,
    imported,
    totalCount: INDIAN_MEDICINE_MASTER.length + learnedCount + imported.count,
  };
}

export { subscribeMedicineMasterUpdates };

const LEARNED_MASTER_STORAGE_KEY = 'marg_learned_medicine_master_v1';

function canUseLocalStorage(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
  } catch {
    return false;
  }
}

export function getLearnedMedicineMaster(): MedicineMasterEntry[] {
  if (!canUseLocalStorage()) return [];
  try {
    const raw = window.localStorage.getItem(LEARNED_MASTER_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is MedicineMasterEntry =>
        Boolean(x && typeof x.name === 'string' && typeof x.salt === 'string' && x.salt.trim())
    );
  } catch {
    return [];
  }
}

export function saveLearnedMedicines(entries: MedicineMasterEntry[]): void {
  if (!canUseLocalStorage() || entries.length === 0) return;
  try {
    const existing = getLearnedMedicineMaster();
    const map = new Map<string, MedicineMasterEntry>();
    for (const item of existing) {
      map.set(item.name.trim().toLowerCase(), item);
    }
    for (const entry of entries) {
      const cleanName = entry.name.trim();
      const cleanSalt = entry.salt.trim();
      if (!cleanName || !cleanSalt) continue;
      if (cleanSalt.toLowerCase() === cleanName.toLowerCase()) continue;
      map.set(cleanName.toLowerCase(), {
        ...entry,
        name: cleanName,
        salt: cleanSalt,
        manufacturer: entry.manufacturer?.trim() || 'Generic',
        packSize: Math.max(1, Math.round(entry.packSize || 10)),
        packUnit: entry.packUnit?.trim() || 'Tab',
        schedule: 'OTC',
        hsn: entry.hsn?.trim() || '3004',
        gstPct: entry.gstPct ?? 12,
      });
    }
    const trimmed = Array.from(map.values()).slice(-800);
    window.localStorage.setItem(LEARNED_MASTER_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage quota errors
  }
}

export function normAlphaNumName(raw: unknown): string {
  return String(raw ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function normPhoneticSearch(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/amoxy/g, 'amoxi')
    .replace(/cetrizine/g, 'cetirizine')
    .replace(/paracetmol/g, 'paracetamol')
    .replace(/acetaminophen/g, 'paracetamol')
    .replace(/sulph/g, 'sulf')
    .replace(/ph/g, 'f')
    .replace(/[^a-z0-9]/g, '');
}

export function normalizeBrandLookupKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(
      /\b(tablets?|tabs?|capsules?|caps?|syrups?|syps?|suspensions?|susps?|injections?|injs?|ointments?|oints?|creams?|gels?|lotions?|drops?|drps?|sprays?|powders?|sachets?|inhalers?|respules?|rotacaps?|pens?|bottles?|tubes?|packs?|pcs?|solutions?|oral|liquid|chewable|pr)\b/g,
      ' '
    )
    .replace(/[^a-z0-9]/g, '');
}

export function normalizeSaltCompareKey(salt: string): string {
  return salt
    .toLowerCase()
    .replace(/amoxy/g, 'amoxi')
    .replace(/guaiphenesin/g, 'guaifenesin')
    .replace(/acetaminophen/g, 'paracetamol')
    .replace(/methylcobalamin/g, 'mecobalamin')
    .replace(/sulph/g, 'sulf')
    .replace(/\b(tablets?|tabs?|capsules?|caps?|syrup|suspension|injection|oral|solution|sr|er|pr|mr|cr|dr|md|dt)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const BUILTIN_EXACT_MAP = (() => {
  const map = new Map<string, MedicineMasterEntry>();
  for (const item of INDIAN_MEDICINE_MASTER) {
    const exact = normAlphaNumName(item.name);
    if (exact && !map.has(exact)) map.set(exact, item);
    const brandOnly = normalizeBrandLookupKey(item.name);
    if (brandOnly && !map.has(brandOnly)) map.set(brandOnly, item);
  }
  return map;
})();

export interface MasterSearchMatch extends MedicineMasterEntry {
  source: 'store' | 'learned' | 'imported' | 'master';
  storeMedicineId?: string;
}

export function findInstantMedicineMatch(
  medicineName: string,
  storeMedicines: Medicine[] = []
): MasterSearchMatch | undefined {
  const clean = medicineName.trim();
  if (clean.length < 2) return undefined;
  const exact = normAlphaNumName(clean);
  const brandOnly = normalizeBrandLookupKey(clean);

  // 1. Check store medicines first
  for (const m of storeMedicines) {
    if (!m.salt?.trim()) continue;
    const mExact = normAlphaNumName(m.name);
    const mBrand = normalizeBrandLookupKey(m.name);
    if ((exact && mExact === exact) || (brandOnly && mBrand === brandOnly)) {
      return {
        name: m.name,
        manufacturer: m.manufacturer,
        salt: m.salt,
        packSize: Math.max(1, m.packSize),
        packUnit: m.packUnit?.trim() || 'Tab',
        schedule: m.schedule,
        hsn: m.hsn || '3004',
        gstPct: m.gstPct,
        source: 'store',
        storeMedicineId: m.id,
      };
    }
  }

  // 2. Check learned medicines cache
  const learned = getLearnedMedicineMaster();
  for (const item of learned) {
    const lExact = normAlphaNumName(item.name);
    const lBrand = normalizeBrandLookupKey(item.name);
    if ((exact && lExact === exact) || (brandOnly && lBrand === brandOnly)) {
      return { ...item, source: 'learned' };
    }
  }

  // 3. Check built-in Indian Medicine Master (O(1) lookup)
  if (exact && BUILTIN_EXACT_MAP.has(exact)) {
    const found = BUILTIN_EXACT_MAP.get(exact)!;
    return { ...found, source: 'master' };
  }
  if (brandOnly && BUILTIN_EXACT_MAP.has(brandOnly)) {
    const found = BUILTIN_EXACT_MAP.get(brandOnly)!;
    return { ...found, source: 'master' };
  }

  // 4. Check user-imported 2.5L CSV/JSON database in IndexedDB (O(1) lookup)
  const importedMatch = findImportedMedicineMatch(clean);
  if (importedMatch) {
    return { ...importedMatch, source: 'imported' };
  }

  return undefined;
}

export function searchMedicineMaster(
  query: string,
  storeMedicines: Medicine[] = [],
  limit = 16
): MasterSearchMatch[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];

  const qAlpha = normAlphaNumName(q);
  const qPhonetic = normPhoneticSearch(q);
  const tokens = q.split(/\s+/).filter(Boolean);
  const results: Array<{ score: number; entry: MasterSearchMatch }> = [];
  const seenNames = new Set<string>();

  const matchesTokens = (text: string) => {
    const lower = text.toLowerCase();
    if (tokens.every((t) => lower.includes(t))) return true;
    const alpha = normAlphaNumName(text);
    if (qAlpha.length >= 3 && alpha.includes(qAlpha)) return true;
    return qPhonetic.length >= 3 && normPhoneticSearch(text).includes(qPhonetic);
  };

  for (const m of storeMedicines) {
    const combined = `${m.name} ${m.manufacturer} ${m.salt}`;
    if (!matchesTokens(combined)) continue;
    const norm = m.name.trim().toLowerCase();
    if (seenNames.has(norm)) continue;
    seenNames.add(norm);
    const nameAlpha = normAlphaNumName(m.name);
    const starts = norm.startsWith(q) || nameAlpha.startsWith(qAlpha) ? 0 : 1;
    const validUnit = m.packUnit?.trim() || 'Tab';
    results.push({
      score: starts,
      entry: {
        name: m.name,
        manufacturer: m.manufacturer,
        salt: m.salt,
        packSize: Math.max(1, m.packSize),
        packUnit: validUnit,
        schedule: m.schedule,
        hsn: m.hsn || '3004',
        gstPct: m.gstPct,
        source: 'store',
        storeMedicineId: m.id,
      },
    });
  }

  for (const item of getLearnedMedicineMaster()) {
    const combined = `${item.name} ${item.manufacturer} ${item.salt}`;
    if (!matchesTokens(combined)) continue;
    const norm = item.name.trim().toLowerCase();
    if (seenNames.has(norm)) continue;
    seenNames.add(norm);
    const nameAlpha = normAlphaNumName(item.name);
    const starts = norm.startsWith(q) || nameAlpha.startsWith(qAlpha) ? 0.1 : 1.1;
    results.push({
      score: starts,
      entry: {
        ...item,
        source: 'learned',
      },
    });
  }

  for (const item of INDIAN_MEDICINE_MASTER) {
    const combined = `${item.name} ${item.manufacturer} ${item.salt}`;
    if (!matchesTokens(combined)) continue;
    const norm = item.name.trim().toLowerCase();
    if (seenNames.has(norm)) continue;
    seenNames.add(norm);
    const nameAlpha = normAlphaNumName(item.name);
    const starts = norm.startsWith(q) || nameAlpha.startsWith(qAlpha) ? 0.2 : 1.2;
    results.push({
      score: starts,
      entry: {
        ...item,
        source: 'master',
      },
    });
  }

  // Also search user-imported IndexedDB master (supports 2,50,000+ medicines in <2ms!)
  const importedHits = searchImportedMedicineMaster(q, limit);
  for (const item of importedHits) {
    const norm = item.name.trim().toLowerCase();
    if (seenNames.has(norm)) continue;
    seenNames.add(norm);
    const nameAlpha = normAlphaNumName(item.name);
    const starts = norm.startsWith(q) || nameAlpha.startsWith(qAlpha) ? 0.15 : 1.15;
    results.push({
      score: starts,
      entry: {
        ...item,
        source: 'imported',
      },
    });
  }

  return results
    .sort((a, b) => a.score - b.score || a.entry.name.localeCompare(b.entry.name))
    .slice(0, limit)
    .map((r) => r.entry);
}

export function findSameSaltMasterBrands(
  salt: string,
  storeMedicines: Medicine[] = [],
  excludeName = '',
  limit = 15
): MedicineMasterEntry[] {
  const targetNorm = normalizeSaltCompareKey(salt);
  if (!targetNorm) return [];

  const targetTokens = targetNorm.split(/\s+/).filter((t) => t.length >= 2);
  if (targetTokens.length === 0) return [];

  const excludeKey = normAlphaNumName(excludeName);
  const storeNames = new Set(storeMedicines.map((m) => normAlphaNumName(m.name)));
  const matches: MedicineMasterEntry[] = [];
  const seen = new Set<string>();

  const combinedCatalog = [...getLearnedMedicineMaster(), ...INDIAN_MEDICINE_MASTER];

  for (const item of combinedCatalog) {
    const key = normAlphaNumName(item.name);
    if (!key || key === excludeKey || storeNames.has(key) || seen.has(key)) continue;

    const itemNorm = normalizeSaltCompareKey(item.salt);
    if (!itemNorm) continue;

    const exactSaltMatch = itemNorm === targetNorm;
    if (!exactSaltMatch) continue;

    seen.add(key);
    matches.push(item);
    if (matches.length >= limit) break;
  }

  return matches;
}
