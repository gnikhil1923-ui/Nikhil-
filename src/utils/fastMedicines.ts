import { Medicine, MedicineBatch, ShiftBillEntry } from '../types/pharmacy';
import { getExpirySeverity } from './billing';

export interface FastGroupItem {
  medicineId: string;
  defaultStrips: number;
  defaultLooseTabs?: number;
}

export interface FastMedicineGroup {
  id: string;
  name: string;
  items: FastGroupItem[];
}

export interface FastGroupsState {
  groups: FastMedicineGroup[];
}

const STORAGE_PREFIX = 'marg_pharma_fast_groups_v1';
const LOOSE_ZERO_PREFIX = 'marg_pharma_loose_zero_str_v1';

export const DEFAULT_FAST_GROUP_ID = 'grp-common';
export const AUTO_TOP_GROUP_ID = 'grp-auto-top';

export function loadLooseZeroStrDefault(storeId?: string | null): boolean {
  try {
    const safeStore = storeId && storeId.trim() ? storeId.trim() : 'local';
    return localStorage.getItem(`${LOOSE_ZERO_PREFIX}_${safeStore}`) === '1';
  } catch {
    return false;
  }
}

export function saveLooseZeroStrDefault(enabled: boolean, storeId?: string | null): void {
  try {
    const safeStore = storeId && storeId.trim() ? storeId.trim() : 'local';
    localStorage.setItem(`${LOOSE_ZERO_PREFIX}_${safeStore}`, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

export function getFastGroupsStorageKey(storeId?: string | null): string {
  const safeStore = storeId && storeId.trim() ? storeId.trim() : 'local';
  return `${STORAGE_PREFIX}_${safeStore}`;
}

export function loadFastGroups(storeId?: string | null): FastMedicineGroup[] {
  try {
    const raw = localStorage.getItem(getFastGroupsStorageKey(storeId));
    if (!raw) {
      return [
        {
          id: DEFAULT_FAST_GROUP_ID,
          name: 'Common / Daily',
          items: [],
        },
      ];
    }
    const parsed = JSON.parse(raw) as Partial<FastGroupsState>;
    if (!Array.isArray(parsed.groups) || parsed.groups.length === 0) {
      return [
        {
          id: DEFAULT_FAST_GROUP_ID,
          name: 'Common / Daily',
          items: [],
        },
      ];
    }
    const sanitized: FastMedicineGroup[] = parsed.groups
      .filter((g) => g && typeof g.id === 'string' && typeof g.name === 'string')
      .map((g) => ({
        id: g.id,
        name: g.name.trim().slice(0, 40) || 'Common Group',
        items: Array.isArray(g.items)
          ? g.items
              .filter((it) => it && typeof it.medicineId === 'string')
              .map((it) => {
                const rawStrips = Number(it.defaultStrips);
                const rawLoose = Number(it.defaultLooseTabs ?? 0);
                return {
                  medicineId: it.medicineId,
                  defaultStrips: Number.isFinite(rawStrips)
                    ? Math.min(20, Math.max(0, Math.round(rawStrips)))
                    : 1,
                  defaultLooseTabs: Number.isFinite(rawLoose)
                    ? Math.min(100, Math.max(0, Math.round(rawLoose)))
                    : 0,
                };
              })
          : [],
      }));
    return sanitized.length > 0
      ? sanitized
      : [{ id: DEFAULT_FAST_GROUP_ID, name: 'Common / Daily', items: [] }];
  } catch {
    return [{ id: DEFAULT_FAST_GROUP_ID, name: 'Common / Daily', items: [] }];
  }
}

export function saveFastGroups(groups: FastMedicineGroup[], storeId?: string | null): void {
  try {
    const payload: FastGroupsState = { groups };
    localStorage.setItem(getFastGroupsStorageKey(storeId), JSON.stringify(payload));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Picks the best available batch for 1-click billing (FEFO — earliest expiry first).
 * Respects `blockExpiredSale` preference.
 */
export function pickBestBatchForFastAdd(
  batches: MedicineBatch[],
  medicineId: string,
  blockExpiredSale: boolean
): MedicineBatch | null {
  const candidates = batches.filter((b) => {
    if (b.medicineId !== medicineId) return false;
    if (b.status === 'returned' || b.status === 'quarantined') return false;
    if (b.stripsInStock <= 0 && b.looseTabsInStock <= 0) return false;
    if (blockExpiredSale && getExpirySeverity(b.expiryDate) === 'expired') return false;
    return true;
  });
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));
  return candidates[0];
}

/**
 * Automatically ranks the store's top fast-selling medicines from real sales history
 * so every device gets instant 1-click buttons even before manual pinning.
 */
export function computeAutoFastMedicineIds(
  sales: ShiftBillEntry[],
  medicines: Medicine[],
  batches: MedicineBatch[],
  blockExpiredSale: boolean,
  maxItems = 12
): string[] {
  const medSet = new Set(medicines.map((m) => m.id));
  const counts = new Map<string, number>();

  for (const bill of sales) {
    for (const it of bill.items ?? []) {
      if (!medSet.has(it.medicineId)) continue;
      counts.set(it.medicineId, (counts.get(it.medicineId) ?? 0) + Math.max(1, it.strips || 1));
    }
  }

  const ranked = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => id);

  // If store has little/no sales history yet, fill remaining slots with available in-stock medicines
  if (ranked.length < maxItems) {
    const seen = new Set(ranked);
    for (const med of medicines) {
      if (ranked.length >= maxItems) break;
      if (seen.has(med.id)) continue;
      if (pickBestBatchForFastAdd(batches, med.id, blockExpiredSale)) {
        ranked.push(med.id);
        seen.add(med.id);
      }
    }
  }

  return ranked.slice(0, maxItems);
}

/**
 * Compact display label for fast-billing buttons (keeps dosage/strength, drops verbose suffix).
 */
export function formatFastMedLabel(name: string): string {
  return name
    .replace(/\s+(Tablet|Tablets|Capsule|Capsules|Syrup|Injection|Suspension|Drops|Strip)$/i, '')
    .trim();
}
