import { Medicine, MedicineBatch } from '../types/pharmacy';
import { pickBestBatchForFastAdd } from './fastMedicines';

export interface ComboSlotDef {
  slotId: string;
  displayName: string;
  hindiName: string;
  matchTerms: string[];
  saltTerms?: string[];
  defaultLooseTabs: number;
}

export interface ComboGroupDef {
  id: string;
  shortLabel: string;
  title: string;
  subtitle: string;
  slots: ComboSlotDef[];
}

export const PRESET_COMBO_GROUPS: ComboGroupDef[] = [
  {
    id: 'combo-1',
    shortLabel: 'Group 1',
    title: 'Zuracef · Aceclo · Betnesol',
    subtitle: 'Zuracef 200, Aceclo SP, Betnesol',
    slots: [
      {
        slotId: 'g1-zuracef',
        displayName: 'Zuracef 200',
        hindiName: 'Zuracef 200',
        matchTerms: ['zuracef 200', 'zuracef', 'zuracek', 'juracef', 'zurocef'],
        saltTerms: ['cefpodoxime'],
        defaultLooseTabs: 4,
      },
      {
        slotId: 'g1-aceclo-sp',
        displayName: 'Aceclo SP',
        hindiName: 'Aceclo SP',
        matchTerms: ['aceclo sp', 'aceclo-sp', 'aceclosp', 'acelo sp'],
        saltTerms: ['aceclofenac', 'serratiopeptidase'],
        defaultLooseTabs: 4,
      },
      {
        slotId: 'g1-betnesol',
        displayName: 'Betnesol',
        hindiName: 'Betnesol',
        matchTerms: ['betnesol', 'betnisol', 'betnasol'],
        saltTerms: ['betamethasone'],
        defaultLooseTabs: 4,
      },
    ],
  },
  {
    id: 'combo-2',
    shortLabel: 'Group 2',
    title: 'Acec SMR · Pirox · Wysolone',
    subtitle: 'Acec SMR, Pirox 20, Wysolone 10mg',
    slots: [
      {
        slotId: 'g2-acec-smr',
        displayName: 'Acec SMR',
        hindiName: 'Acec SMR',
        matchTerms: ['acec smr', 'aceclo smr', 'acec-smr', 'aceclosmr', 'smr'],
        saltTerms: ['aceclofenac', 'thiocolchicoside'],
        defaultLooseTabs: 4,
      },
      {
        slotId: 'g2-pirox-20',
        displayName: 'Pirox 20',
        hindiName: 'Pirox 20',
        matchTerms: ['pirox 20', 'pirox', 'pirox dt', 'piroxicam 20'],
        saltTerms: ['piroxicam'],
        defaultLooseTabs: 4,
      },
      {
        slotId: 'g2-wysolone-10',
        displayName: 'Wysolone 10mg',
        hindiName: 'Wysolone 10mg',
        matchTerms: ['wysolone 10', 'wysolone', 'wisolone 10', 'wisolone'],
        saltTerms: ['prednisolone'],
        defaultLooseTabs: 4,
      },
    ],
  },
  {
    id: 'combo-3',
    shortLabel: 'Group 3',
    title: 'Reflux OZ · Entroquinol · Lopamide · Ome',
    subtitle: 'Reflux OZ, Entroquinol, Lopamide, Omepure 20',
    slots: [
      {
        slotId: 'g3-reflux-oz',
        displayName: 'Reflux OZ',
        hindiName: 'Reflux OZ',
        matchTerms: ['reflux oz', 'reflux-oz', 'refluxoz', 'oflox oz', 'oflox-oz', 'ornof'],
        saltTerms: ['ofloxacin', 'ornidazole'],
        defaultLooseTabs: 4,
      },
      {
        slotId: 'g3-entroquinol',
        displayName: 'Entroquinol',
        hindiName: 'Entroquinol',
        matchTerms: ['entroquinol', 'endroquinol', 'indroquinol', 'enteroquinol'],
        saltTerms: ['quiniodochlor', 'clioquinol'],
        defaultLooseTabs: 4,
      },
      {
        slotId: 'g3-lopamide',
        displayName: 'Lopamide',
        hindiName: 'Lopamide',
        matchTerms: ['lopamide', 'loperamide', 'imodium', 'rocort'],
        saltTerms: ['loperamide'],
        defaultLooseTabs: 4,
      },
      {
        slotId: 'g3-omepure-20',
        displayName: 'Omepure 20',
        hindiName: 'Omepure 20',
        matchTerms: ['omepure 20', 'omepure', 'omez 20', 'omee 20', 'omez', 'omee'],
        saltTerms: ['omeprazole'],
        defaultLooseTabs: 4,
      },
    ],
  },
];

const OVERRIDES_KEY_PREFIX = 'marg_pharma_combo_slot_overrides_v1';

export type ComboSlotOverrides = Record<string, string>; // slotId -> medicineId

export function loadComboSlotOverrides(storeId?: string | null): ComboSlotOverrides {
  try {
    const safe = storeId && storeId.trim() ? storeId.trim() : 'local';
    const raw = localStorage.getItem(`${OVERRIDES_KEY_PREFIX}_${safe}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as ComboSlotOverrides) : {};
  } catch {
    return {};
  }
}

export function saveComboSlotOverrides(
  overrides: ComboSlotOverrides,
  storeId?: string | null
): void {
  try {
    const safe = storeId && storeId.trim() ? storeId.trim() : 'local';
    localStorage.setItem(`${OVERRIDES_KEY_PREFIX}_${safe}`, JSON.stringify(overrides));
  } catch {
    // ignore storage quota errors
  }
}

function norm(s?: string | null): string {
  return (s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export interface ResolvedComboSlot {
  slot: ComboSlotDef;
  med: Medicine | null;
  batch: MedicineBatch | null;
  isOverridden: boolean;
}

/**
 * Matches a preset combo slot against the shop's REAL catalog & batches.
 * Priority: explicit user override -> exact/phrase name match -> salt match.
 * Prefers medicines that currently have available unexpired stock.
 */
export function resolveComboSlot(
  slot: ComboSlotDef,
  medicines: Medicine[],
  batches: MedicineBatch[],
  blockExpiredSale: boolean,
  overrides: ComboSlotOverrides = {}
): ResolvedComboSlot {
  const overrideId = overrides[slot.slotId];
  if (overrideId) {
    const ovMed = medicines.find((m) => m.id === overrideId) ?? null;
    if (ovMed) {
      return {
        slot,
        med: ovMed,
        batch: pickBestBatchForFastAdd(batches, ovMed.id, blockExpiredSale),
        isOverridden: true,
      };
    }
  }

  let bestMed: Medicine | null = null;
  let bestBatch: MedicineBatch | null = null;
  let bestScore = 0;

  for (const med of medicines) {
    const medName = norm(med.name);
    const medSalt = norm(med.salt);
    let score = 0;

    for (let i = 0; i < slot.matchTerms.length; i += 1) {
      const term = norm(slot.matchTerms[i]);
      if (!term) continue;
      if (medName === term || medName.startsWith(`${term} `)) {
        score = Math.max(score, 100 - i);
      } else if (medName.includes(term)) {
        score = Math.max(score, 75 - i);
      }
    }

    if (score === 0 && slot.saltTerms && slot.saltTerms.length > 0) {
      const allPresent = slot.saltTerms.every((st) => medSalt.includes(norm(st)));
      if (allPresent) score = 45;
    }

    if (score === 0) continue;

    const batch = pickBestBatchForFastAdd(batches, med.id, blockExpiredSale);
    const finalScore = score + (batch ? 15 : 0);
    if (finalScore > bestScore) {
      bestScore = finalScore;
      bestMed = med;
      bestBatch = batch;
    }
  }

  return {
    slot,
    med: bestMed,
    batch: bestBatch,
    isOverridden: false,
  };
}
