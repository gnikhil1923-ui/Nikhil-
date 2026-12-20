import { Medicine, MedicineBatch } from '../types/pharmacy';
import { getExpirySeverity } from './billing';
import { buildSaltGroupKey } from './saltLookup';

export interface RxExtractedItem {
  id: string;
  writtenText: string;
  medicineName: string;
  salt: string;
  manufacturer?: string;
  dosage: string;
  duration: string;
  packUnit: string;
  confidence: 'high' | 'medium' | 'low';
  possibleAlternatives: string[];
}

export interface RxAnalysisResult {
  doctorName: string;
  patientName: string;
  prescriptionDate: string;
  notes: string;
  needsRotation?: boolean;
  rotationAngleHint?: number;
  readQuality?: 'clear' | 'moderate' | 'difficult';
  readMode?: 'standard' | 'deep';
  items: RxExtractedItem[];
}

export type RxMatchStatus =
  | 'exact-brand-in-stock'
  | 'salt-match-in-stock'
  | 'partial-salt-in-stock'
  | 'out-of-stock'
  | 'not-in-stock';

export interface RxStockCandidate {
  medicine: Medicine;
  bestBatch: MedicineBatch | null;
  totalStrips: number;
  totalLooseTabs: number;
  inStock: boolean;
  matchType: 'brand' | 'exact-salt' | 'partial-salt';
  matchReason: string;
  score: number;
}

export interface RxMatchResult {
  status: RxMatchStatus;
  candidates: RxStockCandidate[];
  bestInStock: RxStockCandidate | null;
}

const MOLECULE_ALIASES: Record<string, string> = {
  amoxycillin: 'amoxicillin',
  amoxycilin: 'amoxicillin',
  amoxicilin: 'amoxicillin',
  acetaminophen: 'paracetamol',
  pcm: 'paracetamol',
  clavulanate: 'clavulanic',
  clav: 'clavulanic',
  azithromycine: 'azithromycin',
  cefexime: 'cefixime',
  cefpodoxim: 'cefpodoxime',
  ceftriaxon: 'ceftriaxone',
  diclofenec: 'diclofenac',
  aceclofenec: 'aceclofenac',
  pantoprazol: 'pantoprazole',
  omeprazol: 'omeprazole',
  rabeprazol: 'rabeprazole',
  esomeprazol: 'esomeprazole',
  domperidon: 'domperidone',
  levocetrizine: 'levocetirizine',
  levocetrizin: 'levocetirizine',
  cetrizine: 'cetirizine',
  cetrizin: 'cetirizine',
  montelukast: 'montelukast',
  monteleukast: 'montelukast',
  fexofenadin: 'fexofenadine',
  metformine: 'metformin',
  glimepirid: 'glimepiride',
  glimipiride: 'glimepiride',
  telmisarton: 'telmisartan',
  amlodipin: 'amlodipine',
  atorvastatine: 'atorvastatin',
  rosuvastatine: 'rosuvastatin',
  serratiopeptidas: 'serratiopeptidase',
  thiocolchicosid: 'thiocolchicoside',
  cholecalciferol: 'vitamind3',
  colecalciferol: 'vitamind3',
  d3: 'vitamind3',
  methylcobalamin: 'mecobalamin',
  vitaminb12: 'mecobalamin',
  ondansetrone: 'ondansetron',
  ranitidin: 'ranitidine',
  famotidin: 'famotidine',
  ciprofloxacine: 'ciprofloxacin',
  ofloxacine: 'ofloxacin',
  levofloxacine: 'levofloxacin',
  ornidazol: 'ornidazole',
  tinidazol: 'tinidazole',
  metronidazol: 'metronidazole',
  albendazol: 'albendazole',
  ivermectine: 'ivermectin',
  ambroxol: 'ambroxol',
  terbutalin: 'terbutaline',
  guaifenesine: 'guaifenesin',
  guaiphenesin: 'guaifenesin',
  dextromethorphon: 'dextromethorphan',
  phenylephrin: 'phenylephrine',
  chlorpheniramin: 'cpm',
  chlorpheniramine: 'cpm',
  cpm: 'cpm',
  mefenamic: 'mefenamic',
  dicyclomin: 'dicyclomine',
  drotaverin: 'drotaverine',
  tramadol: 'tramadol',
  ibuprofene: 'ibuprofen',
  nimesulid: 'nimesulide',
  etoricoxibe: 'etoricoxib',
  deflezacort: 'deflazacort',
  prednisolon: 'prednisolone',
  methylprednisolon: 'methylprednisolone',
  fluconazol: 'fluconazole',
  itraconazol: 'itraconazole',
  clotrimazol: 'clotrimazole',
  ketoconazol: 'ketoconazole',
  mupirocine: 'mupirocin',
  betamethason: 'betamethasone',
  clobetasol: 'clobetasol',
  hydrocortison: 'hydrocortisone',
  neomycine: 'neomycin',
  cefuroxim: 'cefuroxime',
  cefuroxime: 'cefuroxime',
  cefixim: 'cefixime',
  linezolid: 'linezolid',
  linezolide: 'linezolid',
  doxycyclin: 'doxycycline',
  doxycycline: 'doxycycline',
  clarithromycin: 'clarithromycin',
  acarbose: 'acarbose',
  voglibose: 'voglibose',
  sitagliptin: 'sitagliptin',
  vildagliptin: 'vildagliptin',
  teneligliptin: 'teneligliptin',
  empagliflozin: 'empagliflozin',
  dapagliflozin: 'dapagliflozin',
  etodolac: 'etodolac',
  acebrophyllin: 'acebrophylline',
  acebrophylline: 'acebrophylline',
  levosalbutamol: 'levosalbutamol',
  salbutamol: 'salbutamol',
  budesonide: 'budesonide',
  bilastin: 'bilastine',
  bilastine: 'bilastine',
  rupatadin: 'rupatadine',
  hydroxyzine: 'hydroxyzine',
  ebastine: 'ebastine',
  levosulpiride: 'levosulpiride',
  itopride: 'itopride',
  sucralfate: 'sucralfate',
  ursodeoxycholic: 'udca',
  udca: 'udca',
  silodosin: 'silodosin',
  tamsulosin: 'tamsulosin',
  pregabalin: 'pregabalin',
  gabapentin: 'gabapentin',
  amitriptyline: 'amitriptyline',
  escitalopram: 'escitalopram',
  clonazepam: 'clonazepam',
  alprazolam: 'alprazolam',
  sertraline: 'sertraline',
  duloxetine: 'duloxetine',
  betahistine: 'betahistine',
  cinnarizine: 'cinnarizine',
  flunarizine: 'flunarizine',
  pantaprazole: 'pantoprazole',
  rabiprazole: 'rabeprazole',
  esomoprazole: 'esomeprazole',
  aspirin: 'aspirin',
  clopidogrel: 'clopidogrel',
  levothyroxine: 'levothyroxine',
  thyroxine: 'levothyroxine',
  lactobacillus: 'probiotic',
  pyridoxine: 'vitaminb6',
  vitaminb6: 'vitaminb6',
  ascorbic: 'vitaminc',
  vitaminc: 'vitaminc',
  zinc: 'zinc',
  ferrous: 'iron',
  folate: 'folic',
};

const BRAND_NOISE_WORDS = new Set([
  'tab',
  'tabs',
  'tablet',
  'tablets',
  'cap',
  'caps',
  'capsule',
  'capsules',
  'syp',
  'syrup',
  'susp',
  'suspension',
  'inj',
  'injection',
  'drop',
  'drops',
  'drp',
  'oint',
  'ointment',
  'cream',
  'crm',
  'gel',
  'lotion',
  'spray',
  'powder',
  'pwd',
  'sachet',
  'inhaler',
  'respule',
  'rotacap',
  'bottle',
  'btl',
  'tube',
  'pack',
  'strip',
  'ip',
  'bp',
  'usp',
  'mg',
  'ml',
  'gm',
  'mcg',
]);

const SALT_NOISE_WORDS = new Set([
  'ip',
  'bp',
  'usp',
  'eq',
  'equivalent',
  'to',
  'as',
  'and',
  'with',
  'plus',
  'of',
  'acid',
  'hydrochloride',
  'hcl',
  'sodium',
  'potassium',
  'calcium',
  'magnesium',
  'trihydrate',
  'dihydrate',
  'monohydrate',
  'maleate',
  'besylate',
  'besilate',
  'tartrate',
  'succinate',
  'fumarate',
  'sulfate',
  'sulphate',
  'phosphate',
  'acetate',
  'nitrate',
  'citrate',
  'propionate',
  'valerate',
  'furoate',
  'axetil',
  'proxetil',
  'medoxomil',
  'cilexetil',
  'sustained',
  'extended',
  'modified',
  'controlled',
  'release',
  'dispersible',
  'chewable',
  'enteric',
  'coated',
  'film',
  'tablet',
  'tablets',
  'tab',
  'capsule',
  'capsules',
  'cap',
  'syrup',
  'suspension',
  'injection',
  'cream',
  'ointment',
  'gel',
  'drops',
  'solution',
  'oral',
  'topical',
  'ww',
  'wv',
  'mg',
  'mcg',
  'gm',
  'ml',
  'iu',
  'g',
  'sr',
  'er',
  'xr',
  'xl',
  'mr',
  'dt',
  'md',
  'od',
  'bd',
  'tds',
  'cr',
  'pr',
  'forte',
  'ds',
]);

function normalizeAlphaNum(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function normalizeOcrConfusions(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/rn/g, 'm')
    .replace(/vv/g, 'w')
    .replace(/0/g, 'o')
    .replace(/5/g, 's')
    .replace(/1/g, 'l')
    .replace(/[^a-z]/g, '');
}

function levenshteinDistance(a: string, b: string, maxAllowed = 2): number {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxAllowed) return maxAllowed + 1;
  if (la === 0) return lb;
  if (lb === 0) return la;

  let prev = new Array<number>(lb + 1);
  let curr = new Array<number>(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;

  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      const val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxAllowed) return maxAllowed + 1;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[lb];
}

function tokenizeBrand(raw: string): string[] {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !BRAND_NOISE_WORDS.has(t));
}

function extractStrengthTokens(raw: string): string[] {
  const matches = raw
    .toLowerCase()
    .match(/\b\d+(?:\.\d+)?\s*(?:mg|mcg|gm|g|ml|iu|%)?\b/g);
  if (!matches) return [];
  return Array.from(
    new Set(
      matches
        .map((m) => m.replace(/\s+/g, ''))
        .filter((m) => {
          const num = parseFloat(m);
          return Number.isFinite(num) && num > 0 && num <= 10000;
        })
        .map((m) => m.replace(/(?:mg|mcg|gm|g|ml|iu|%)$/, ''))
    )
  ).sort();
}

export function extractSaltMolecules(rawSalt: string): string[] {
  if (!rawSalt.trim()) return [];
  const parts = rawSalt
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\bvitamin\s*d\s*3\b/g, 'vitamind3')
    .replace(/\bvitamin\s*b\s*12\b/g, 'vitaminb12')
    .replace(/[^a-z\s+/,]/g, ' ')
    .split(/[+/,]+|\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !SALT_NOISE_WORDS.has(t))
    .map((t) => MOLECULE_ALIASES[t] ?? t);

  return Array.from(new Set(parts)).sort();
}

function selectBestBatch(batches: MedicineBatch[]): {
  bestBatch: MedicineBatch | null;
  totalStrips: number;
  totalLooseTabs: number;
  inStock: boolean;
} {
  let totalStrips = 0;
  let totalLooseTabs = 0;

  const activeBatches = batches.filter(
    (b) =>
      (b.status === 'active' || b.status === 'clearance') &&
      (b.stripsInStock > 0 || b.looseTabsInStock > 0)
  );

  for (const b of activeBatches) {
    totalStrips += Math.max(0, b.stripsInStock);
    totalLooseTabs += Math.max(0, b.looseTabsInStock);
  }

  const nonExpired = activeBatches.filter(
    (b) => getExpirySeverity(b.expiryDate) !== 'expired'
  );
  const pool = nonExpired.length > 0 ? nonExpired : activeBatches;

  if (pool.length === 0) {
    const latestAny =
      batches.length > 0
        ? [...batches].sort((a, b) => (b.expiryDate || '').localeCompare(a.expiryDate || ''))[0]
        : null;
    return {
      bestBatch: latestAny,
      totalStrips: 0,
      totalLooseTabs: 0,
      inStock: false,
    };
  }

  const fefo = [...pool].sort((a, b) =>
    (a.expiryDate || '9999-12-31').localeCompare(b.expiryDate || '9999-12-31')
  );

  return {
    bestBatch: fefo[0],
    totalStrips,
    totalLooseTabs,
    inStock: true,
  };
}

export function matchRxItemToStock(
  item: Pick<RxExtractedItem, 'medicineName' | 'salt'>,
  medicines: Medicine[],
  batches: MedicineBatch[]
): RxMatchResult {
  const rxNameClean = item.medicineName.trim();
  const rxSaltClean = item.salt.trim();

  const rxNameNorm = normalizeAlphaNum(rxNameClean);
  const rxBrandTokens = tokenizeBrand(rxNameClean);
  const rxSaltKey = rxSaltClean ? buildSaltGroupKey(rxSaltClean) : '';
  const rxMolecules = extractSaltMolecules(rxSaltClean);
  const rxStrengths = extractStrengthTokens(rxSaltClean || rxNameClean);

  const batchesByMed = new Map<string, MedicineBatch[]>();
  for (const b of batches) {
    const list = batchesByMed.get(b.medicineId) ?? [];
    list.push(b);
    batchesByMed.set(b.medicineId, list);
  }

  const scored: RxStockCandidate[] = [];

  for (const med of medicines) {
    const medBatches = batchesByMed.get(med.id) ?? [];
    const medNameNorm = normalizeAlphaNum(med.name);
    const medBrandTokens = tokenizeBrand(med.name);
    const medSaltKey = med.saltGroupKey || (med.salt ? buildSaltGroupKey(med.salt) : '');
    const medMolecules = extractSaltMolecules(med.salt || '');
    const medStrengths = extractStrengthTokens(med.salt || med.name);

    let matchType: RxStockCandidate['matchType'] | null = null;
    let matchReason = '';
    let score = 0;

    // 1. Direct brand match
    if (rxNameNorm && medNameNorm) {
      if (rxNameNorm === medNameNorm) {
        matchType = 'brand';
        matchReason = 'Exact brand match';
        score = 100;
      } else if (
        rxBrandTokens.length >= 1 &&
        medBrandTokens.length >= 1 &&
        rxBrandTokens[0].length >= 3 &&
        rxBrandTokens[0] === medBrandTokens[0]
      ) {
        const rxNums = extractStrengthTokens(rxNameClean);
        const medNums = extractStrengthTokens(med.name);
        const numsMatch =
          rxNums.length === 0 ||
          medNums.length === 0 ||
          rxNums.every((n) => medNums.includes(n));
        if (numsMatch && (rxBrandTokens.length === 1 || rxBrandTokens.every((t) => medBrandTokens.includes(t)) || medBrandTokens.every((t) => rxBrandTokens.includes(t)))) {
          matchType = 'brand';
          matchReason = 'Same brand & strength';
          score = 92;
        }
      } else if (
        rxNameNorm.length >= 5 &&
        medNameNorm.length >= 5 &&
        (medNameNorm.startsWith(rxNameNorm) || rxNameNorm.startsWith(medNameNorm))
      ) {
        matchType = 'brand';
        matchReason = 'Close brand match';
        score = 84;
      } else if (rxBrandTokens.length >= 1 && medBrandTokens.length >= 1) {
        // 1B. Bounded edit-distance fuzzy match for 1-2 character handwriting/OCR typos
        const rxRoot = normalizeOcrConfusions(rxBrandTokens[0]);
        const medRoot = normalizeOcrConfusions(medBrandTokens[0]);
        if (rxRoot.length >= 4 && medRoot.length >= 4) {
          const maxDist = Math.min(rxRoot.length, medRoot.length) >= 7 ? 2 : 1;
          const dist = levenshteinDistance(rxRoot, medRoot, maxDist);
          if (dist <= maxDist) {
            const rxNums = extractStrengthTokens(rxNameClean);
            const medNums = extractStrengthTokens(med.name);
            const strengthConflict =
              rxNums.length > 0 &&
              medNums.length > 0 &&
              !rxNums.some((n) => medNums.includes(n));
            if (!strengthConflict) {
              matchType = 'partial-salt';
              matchReason = 'Close spelling · verify strip';
              score = dist === 0 ? 74 : 68 - dist * 4;
            }
          }
        }
      }
    }

    // 2. Exact composition / salt match (same set of active molecules)
    if (!matchType && rxSaltKey && medSaltKey && rxSaltKey === medSaltKey) {
      matchType = 'exact-salt';
      matchReason = 'Exact composition match';
      score = 82;
    }

    if (!matchType && rxMolecules.length > 0 && medMolecules.length > 0) {
      const common = rxMolecules.filter((m) => medMolecules.includes(m));
      if (common.length > 0) {
        const exactMoleculeSet =
          common.length === rxMolecules.length && common.length === medMolecules.length;
        if (exactMoleculeSet) {
          const strengthConflict =
            rxStrengths.length > 0 &&
            medStrengths.length > 0 &&
            !rxStrengths.every((s) => medStrengths.includes(s));
          if (strengthConflict) {
            matchType = 'partial-salt';
            matchReason = 'Same salt · verify strength';
            score = 62;
          } else {
            matchType = 'exact-salt';
            matchReason = 'Same composition substitute';
            score = 80;
          }
        } else if (
          common.length === rxMolecules.length ||
          common.length / Math.max(rxMolecules.length, medMolecules.length) >= 0.5
        ) {
          matchType = 'partial-salt';
          matchReason = `Matches ${common.length}/${Math.max(rxMolecules.length, medMolecules.length)} salt(s) · verify`;
          score = 45 + Math.round((common.length / Math.max(rxMolecules.length, medMolecules.length)) * 18);
        }
      }
    }

    if (!matchType) continue;

    const stockInfo = selectBestBatch(medBatches);
    const totalScore = score + (stockInfo.inStock ? 20 : 0);

    scored.push({
      medicine: med,
      bestBatch: stockInfo.bestBatch,
      totalStrips: stockInfo.totalStrips,
      totalLooseTabs: stockInfo.totalLooseTabs,
      inStock: stockInfo.inStock,
      matchType,
      matchReason,
      score: totalScore,
    });
  }

  scored.sort((a, b) => {
    if (a.inStock !== b.inStock) return a.inStock ? -1 : 1;
    if (b.score !== a.score) return b.score - a.score;
    return a.medicine.name.localeCompare(b.medicine.name);
  });

  const topCandidates = scored.slice(0, 6);
  const bestInStock = topCandidates.find((c) => c.inStock) ?? null;

  let status: RxMatchStatus = 'not-in-stock';
  if (bestInStock) {
    if (bestInStock.matchType === 'brand') {
      status = 'exact-brand-in-stock';
    } else if (bestInStock.matchType === 'exact-salt') {
      status = 'salt-match-in-stock';
    } else {
      status = 'partial-salt-in-stock';
    }
  } else if (topCandidates.length > 0) {
    status = 'out-of-stock';
  }

  return {
    status,
    candidates: topCandidates,
    bestInStock,
  };
}

export function checkAlternativesInStock(
  possibleAlternatives: string[],
  medicines: Medicine[],
  batches: MedicineBatch[]
): Record<string, { inStock: boolean; stockName?: string }> {
  const map: Record<string, { inStock: boolean; stockName?: string }> = {};
  for (const alt of possibleAlternatives) {
    const res = matchRxItemToStock({ medicineName: alt, salt: '' }, medicines, batches);
    if (res.bestInStock) {
      map[alt] = { inStock: true, stockName: res.bestInStock.medicine.name };
    } else {
      map[alt] = { inStock: false };
    }
  }
  return map;
}

export async function analyzePrescriptionApi(params: {
  imageBase64: string;
  mimeType: string;
  enhancedImageBase64?: string;
  enhancedMimeType?: string;
  mode?: 'standard' | 'deep';
  catalogHints?: string[];
}): Promise<RxAnalysisResult> {
  const res = await fetch('/api/prescription/analyze', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });

  const rawText = await res.text();
  let data: (RxAnalysisResult & { error?: string }) | null = null;
  try {
    data = JSON.parse(rawText) as RxAnalysisResult & { error?: string };
  } catch {
    throw new Error(`Unexpected response from prescription scanner (HTTP ${res.status}).`);
  }

  if (!res.ok || !data) {
    throw new Error(data?.error || `Failed to read prescription photo (HTTP ${res.status}).`);
  }

  return data;
}
