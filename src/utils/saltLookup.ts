import { ScheduleType } from '../types/pharmacy';
import { findInstantMedicineMatch, saveLearnedMedicines } from '../data/indianMedicineMaster';

export function normAlphaNumSalt(raw: unknown): string {
  return String(raw ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function isMissingOrPlaceholderSalt(medicineName: string, salt?: string): boolean {
  const cleanSalt = String(salt ?? '').trim();
  if (!cleanSalt) return true;
  const ns = normAlphaNumSalt(cleanSalt);
  if (
    !ns ||
    ns === 'generic' ||
    ns === 'standardcomposition' ||
    ns === 'unknown' ||
    ns === 'na' ||
    ns === 'salt'
  ) {
    return true;
  }
  const nm = normAlphaNumSalt(medicineName);
  return Boolean(nm) && ns === nm;
}

export function buildSaltGroupKey(salt: string): string {
  return (
    salt
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 150) || 'generic-salt'
  );
}

export interface SaltLookupRequestItem {
  key: string;
  medicineName: string;
  manufacturer?: string;
}

export interface SaltLookupResultItem {
  key: string;
  medicineName: string;
  salt: string;
  manufacturer: string;
  schedule: ScheduleType;
  verified?: boolean;
  sourceTitle?: string;
  sourceUrl?: string;
}

export async function lookupMedicineSaltsApi(
  items: SaltLookupRequestItem[]
): Promise<SaltLookupResultItem[]> {
  const clean = items.filter((i) => i.medicineName.trim().length >= 2);
  if (clean.length === 0) return [];

  const collectedMap = new Map<string, SaltLookupResultItem>();
  const pending: SaltLookupRequestItem[] = [];

  for (const item of clean) {
    const local = findInstantMedicineMatch(item.medicineName);
    if (local && !isMissingOrPlaceholderSalt(item.medicineName, local.salt)) {
      collectedMap.set(item.key, {
        key: item.key,
        medicineName: item.medicineName,
        salt: local.salt,
        manufacturer:
          item.manufacturer && item.manufacturer !== 'Generic'
            ? item.manufacturer
            : local.manufacturer,
        schedule: local.schedule ?? 'OTC',
        verified: true,
        sourceTitle: 'Verified Composition',
      });
    } else {
      pending.push(item);
    }
  }

  const CHUNK_SIZE = 35;
  for (let i = 0; i < pending.length; i += CHUNK_SIZE) {
    const slice = pending.slice(i, i + CHUNK_SIZE);
    const res = await fetch('/api/stock/lookup-salts', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: slice }),
    });

    const rawText = await res.text();
    let data: { error?: string; results?: SaltLookupResultItem[] } | null = null;
    try {
      data = JSON.parse(rawText) as { error?: string; results?: SaltLookupResultItem[] };
    } catch {
      throw new Error(`Unexpected response from salt lookup server (HTTP ${res.status}).`);
    }

    if (!res.ok) {
      throw new Error(data?.error || `Failed to lookup medicine salts (HTTP ${res.status}).`);
    }

    if (Array.isArray(data?.results)) {
      const toLearn = data.results
        .filter((r) => r.salt && !isMissingOrPlaceholderSalt(r.medicineName, r.salt))
        .map((r) => ({
          name: r.medicineName,
          manufacturer: r.manufacturer || 'Generic',
          salt: r.salt,
          packSize: 10,
          packUnit: 'Tab',
          schedule: r.schedule || ('OTC' as ScheduleType),
          hsn: '3004',
          gstPct: 12 as const,
        }));
      if (toLearn.length > 0) saveLearnedMedicines(toLearn);
      for (const r of data.results) {
        collectedMap.set(r.key, r);
      }
    }
  }

  return clean
    .map((c) => collectedMap.get(c.key))
    .filter((r): r is SaltLookupResultItem => Boolean(r));
}

export interface ExternalSaltSuggestion {
  salt: string;
  category?: string;
}

export async function suggestExternalSaltsApi(
  params: {
    query: string;
    medicineName?: string;
    existingSalts?: string[];
  },
  signal?: AbortSignal
): Promise<ExternalSaltSuggestion[]> {
  const res = await fetch('/api/stock/suggest-salts', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });

  const rawText = await res.text();
  let data: { error?: string; results?: ExternalSaltSuggestion[] } | null = null;
  try {
    data = JSON.parse(rawText) as { error?: string; results?: ExternalSaltSuggestion[] };
  } catch {
    throw new Error(`Unexpected response from salt suggestion server (HTTP ${res.status}).`);
  }

  if (!res.ok) {
    throw new Error(data?.error || `Failed to fetch external salts (HTTP ${res.status}).`);
  }

  return Array.isArray(data?.results) ? data.results : [];
}

export interface MedicineMasterApiResult {
  medicineName: string;
  manufacturer: string;
  salt: string;
  packSize: number;
  packUnit: string;
  schedule: ScheduleType;
  hsn: string;
  gstPct: 0 | 5 | 12 | 18;
  approxMrp: number;
  verified?: boolean;
  sourceTitle?: string;
  sourceUrl?: string;
}

export async function lookupMedicineMasterApi(params: {
  medicineName: string;
  manufacturer?: string;
}): Promise<MedicineMasterApiResult> {
  const local = findInstantMedicineMatch(params.medicineName);
  if (local && !isMissingOrPlaceholderSalt(params.medicineName, local.salt)) {
    return {
      medicineName: local.name,
      manufacturer: params.manufacturer?.trim() || local.manufacturer,
      salt: local.salt,
      packSize: local.packSize,
      packUnit: local.packUnit,
      schedule: local.schedule ?? 'OTC',
      hsn: local.hsn || '3004',
      gstPct: local.gstPct,
      approxMrp: local.approxMrp ?? 0,
      verified: true,
      sourceTitle: 'Verified Composition',
    };
  }

  const res = await fetch('/api/stock/lookup-master', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });

  const rawText = await res.text();
  let data: (MedicineMasterApiResult & { error?: string }) | null = null;
  try {
    data = JSON.parse(rawText) as MedicineMasterApiResult & { error?: string };
  } catch {
    throw new Error(`Unexpected response from master lookup server (HTTP ${res.status}).`);
  }

  if (!res.ok || !data) {
    throw new Error(data?.error || `Failed to lookup medicine master (HTTP ${res.status}).`);
  }

  if (data.salt && !isMissingOrPlaceholderSalt(data.medicineName || params.medicineName, data.salt)) {
    saveLearnedMedicines([
      {
        name: data.medicineName || params.medicineName,
        manufacturer: data.manufacturer || params.manufacturer || 'Generic',
        salt: data.salt,
        packSize: data.packSize || 10,
        packUnit: data.packUnit || 'Tab',
        schedule: data.schedule || 'OTC',
        hsn: data.hsn || '3004',
        gstPct: data.gstPct ?? 12,
        approxMrp: data.approxMrp || undefined,
      },
    ]);
  }

  return data;
}

export async function searchExternalMedicinesApi(
  query: string
): Promise<MedicineMasterApiResult[]> {
  const clean = query.trim();
  if (clean.length < 2) return [];

  const res = await fetch('/api/stock/search-external-medicines', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: clean }),
  });

  const rawText = await res.text();
  let data: { error?: string; items?: MedicineMasterApiResult[] } | null = null;
  try {
    data = JSON.parse(rawText) as { error?: string; items?: MedicineMasterApiResult[] };
  } catch {
    throw new Error(`Unexpected response from medicine search server (HTTP ${res.status}).`);
  }

  if (!res.ok) {
    throw new Error(data?.error || `Failed to search online medicines (HTTP ${res.status}).`);
  }

  const items = Array.isArray(data?.items) ? data.items : [];
  const toLearn = items
    .filter((m) => m.medicineName && m.salt && !isMissingOrPlaceholderSalt(m.medicineName, m.salt))
    .map((m) => ({
      name: m.medicineName,
      manufacturer: m.manufacturer || 'Generic',
      salt: m.salt,
      packSize: m.packSize || 10,
      packUnit: m.packUnit || 'Tab',
      schedule: m.schedule || ('OTC' as ScheduleType),
      hsn: m.hsn || '3004',
      gstPct: m.gstPct ?? 12,
      approxMrp: m.approxMrp || undefined,
    }));
  if (toLearn.length > 0) {
    saveLearnedMedicines(toLearn);
  }

  return items;
}

export interface StripScanApiResult {
  medicineName: string;
  manufacturer: string;
  salt: string;
  batchNo: string;
  expiry: string;
  mfgDate?: string;
  mrp: number;
  packSize: number;
  packUnit: string;
  schedule: ScheduleType;
  hsn: string;
  gstPct: 0 | 5 | 12 | 18;
  barcode: string;
}

export async function scanMedicineStripApi(params: {
  imageBase64: string;
  mimeType: string;
}): Promise<StripScanApiResult> {
  const res = await fetch('/api/stock/scan-strip', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });

  const rawText = await res.text();
  let data: (StripScanApiResult & { error?: string }) | null = null;
  try {
    data = JSON.parse(rawText) as StripScanApiResult & { error?: string };
  } catch {
    throw new Error(`Unexpected response from strip scanner server (HTTP ${res.status}).`);
  }

  if (!res.ok || !data) {
    throw new Error(data?.error || `Failed to scan strip photo (HTTP ${res.status}).`);
  }

  return data;
}


