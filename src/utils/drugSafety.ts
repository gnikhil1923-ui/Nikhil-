import { Medicine } from '../types/pharmacy';
import { extractSaltMolecules } from './rxMatcher';

export type SafetySeverity = 'high' | 'moderate' | 'info';

export interface DrugSafetyAlert {
  id: string;
  severity: SafetySeverity;
  kind: 'duplicate-salt' | 'interaction' | 'schedule-h1';
  title: string;
  detail: string;
  medicines: string[];
}

interface InteractionRule {
  id: string;
  severity: SafetySeverity;
  groupA: string[];
  groupB: string[];
  title: string;
  detail: string;
}

const INTERACTION_RULES: InteractionRule[] = [
  {
    id: 'nsaid-aspirin',
    severity: 'high',
    groupA: ['ibuprofen', 'diclofenac', 'aceclofenac', 'nimesulide', 'mefenamic', 'etoricoxib', 'ketorolac', 'naproxen', 'piroxicam'],
    groupB: ['aspirin', 'warfarin', 'clopidogrel', 'apixaban', 'rivaroxaban'],
    title: 'Bleeding risk (NSAID + Blood Thinner)',
    detail: 'Do alag painkiller/blood-thinner ek saath pet mein bleeding ka khatra badha sakte hain. Doctor se verify karein.',
  },
  {
    id: 'nsaid-steroid',
    severity: 'high',
    groupA: ['ibuprofen', 'diclofenac', 'aceclofenac', 'nimesulide', 'mefenamic', 'etoricoxib', 'naproxen'],
    groupB: ['prednisolone', 'methylprednisolone', 'deflazacort', 'dexamethasone', 'betamethasone'],
    title: 'GI Ulcer / Bleeding risk (Painkiller + Steroid)',
    detail: 'NSAID aur steroid saath lene se acidity/ulcer ka risk badhta hai. Gas ki dawai/doctor advice check karein.',
  },
  {
    id: 'fluoro-chelation',
    severity: 'moderate',
    groupA: ['ciprofloxacin', 'ofloxacin', 'levofloxacin', 'norfloxacin', 'moxifloxacin'],
    groupB: ['calcium', 'iron', 'zinc', 'magnesium', 'aluminium', 'sucralfate'],
    title: 'Absorption kam ho sakta hai (Gap rakhein)',
    detail: 'Antibiotic aur Calcium/Iron/Antacid mein kam se kam 2 ghante ka gap rakhna chahiye.',
  },
  {
    id: 'macrolide-statin',
    severity: 'moderate',
    groupA: ['clarithromycin', 'erythromycin', 'azithromycin'],
    groupB: ['atorvastatin', 'simvastatin', 'rosuvastatin'],
    title: 'Muscle pain / Statin interaction',
    detail: 'Macrolide antibiotic aur cholesterol ki dawai saath dene se muscle side-effect ka risk badh sakta hai.',
  },
  {
    id: 'sedative-combo',
    severity: 'high',
    groupA: ['clonazepam', 'alprazolam', 'diazepam', 'lorazepam', 'zolpidem'],
    groupB: ['hydroxyzine', 'cetirizine', 'levocetirizine', 'cpm', 'promethazine', 'tramadol'],
    title: 'Zyada neend / sedation risk',
    detail: 'Do neend laane wali dawaiyan ek saath tez chakkar/behoshi de sakti hain. Driving avoid karein.',
  },
  {
    id: 'antifungal-warfarin',
    severity: 'high',
    groupA: ['fluconazole', 'itraconazole', 'ketoconazole', 'metronidazole', 'ornidazole', 'tinidazole'],
    groupB: ['warfarin', 'acenocoumarol'],
    title: 'Strong blood-thinner interaction',
    detail: 'INR / bleeding risk kaafi badh sakta hai — doctor confirmation zaroori hai.',
  },
  {
    id: 'ppi-clopidogrel',
    severity: 'moderate',
    groupA: ['omeprazole', 'esomeprazole'],
    groupB: ['clopidogrel'],
    title: 'Clopidogrel ka asar kam ho sakta hai',
    detail: 'Clopidogrel ke saath Omeprazole ki jagah Pantoprazole/Rabeprazole zyada safe maana jaata hai.',
  },
  {
    id: 'arb-nsaid',
    severity: 'moderate',
    groupA: ['telmisartan', 'losartan', 'olmesartan', 'ramipril', 'enalapril'],
    groupB: ['ibuprofen', 'diclofenac', 'aceclofenac', 'nimesulide', 'mefenamic', 'etoricoxib'],
    title: 'BP & kidney strain risk',
    detail: 'BP ki dawai ke saath regular painkiller kidney par zor daal sakti hai aur BP badha sakti hai.',
  },
  {
    id: 'tramadol-ssri',
    severity: 'high',
    groupA: ['tramadol'],
    groupB: ['escitalopram', 'sertraline', 'fluoxetine', 'duloxetine', 'venlafaxine', 'amitriptyline'],
    title: 'Serotonin reaction risk',
    detail: 'Tramadol aur mood/nerve medicines ek saath ghabrahat/tremor ka risk badha sakti hain.',
  },
  {
    id: 'double-nsaid',
    severity: 'moderate',
    groupA: ['ibuprofen', 'diclofenac', 'aceclofenac', 'nimesulide', 'mefenamic', 'etoricoxib', 'naproxen'],
    groupB: ['ibuprofen', 'diclofenac', 'aceclofenac', 'nimesulide', 'mefenamic', 'etoricoxib', 'naproxen'],
    title: 'Two painkillers (NSAID) on same bill',
    detail: 'Ek hi bill mein do alag NSAID painkiller hain — verify karein ki patient dono ek saath na le.',
  },
];

const SALT_DISPLAY_HINTS: Record<string, string> = {
  paracetamol: 'Paracetamol',
  amoxicillin: 'Amoxycillin',
  clavulanic: 'Clavulanic Acid',
  pantoprazole: 'Pantoprazole',
  omeprazole: 'Omeprazole',
  rabeprazole: 'Rabeprazole',
  domperidone: 'Domperidone',
  azithromycin: 'Azithromycin',
  cefixime: 'Cefixime',
  cefpodoxime: 'Cefpodoxime',
  diclofenac: 'Diclofenac',
  aceclofenac: 'Aceclofenac',
  ibuprofen: 'Ibuprofen',
  nimesulide: 'Nimesulide',
  levocetirizine: 'Levocetirizine',
  cetirizine: 'Cetirizine',
  montelukast: 'Montelukast',
  metformin: 'Metformin',
  glimepiride: 'Glimepiride',
  telmisartan: 'Telmisartan',
  amlodipine: 'Amlodipine',
  atorvastatin: 'Atorvastatin',
  rosuvastatin: 'Rosuvastatin',
  ofloxacin: 'Ofloxacin',
  ornidazole: 'Ornidazole',
  ondansetron: 'Ondansetron',
  dicyclomine: 'Dicyclomine',
  tramadol: 'Tramadol',
  cpm: 'Chlorpheniramine',
  vitamind3: 'Vitamin D3',
  mecobalamin: 'Methylcobalamin',
  udca: 'Ursodeoxycholic Acid',
};

function prettySalt(key: string): string {
  return SALT_DISPLAY_HINTS[key] ?? key.charAt(0).toUpperCase() + key.slice(1);
}

/**
 * Checks a list of medicines for:
 * 1) Duplicate active salts across two different brands (overdose risk)
 * 2) Common high-alert drug-drug interactions in Indian retail pharmacy
 * 3) Schedule H1 / X prescription reminders
 */
export function analyzeDrugSafety(meds: Medicine[]): DrugSafetyAlert[] {
  if (meds.length === 0) return [];
  const alerts: DrugSafetyAlert[] = [];

  // Deduplicate medicines by ID
  const uniqueMap = new Map<string, Medicine>();
  for (const m of meds) {
    if (!uniqueMap.has(m.id)) uniqueMap.set(m.id, m);
  }
  const uniqueMeds = Array.from(uniqueMap.values());

  const medMolecules = uniqueMeds.map((m) => ({
    med: m,
    mols: extractSaltMolecules(m.salt || ''),
  }));

  // 1. Duplicate salt molecules across >=2 different medicines
  const molOwners = new Map<string, Medicine[]>();
  for (const entry of medMolecules) {
    for (const mol of entry.mols) {
      // Ignore very generic benign helper words
      if (['vitaminc', 'zinc', 'probiotic', 'vitaminb6', 'folic'].includes(mol)) continue;
      const list = molOwners.get(mol) ?? [];
      list.push(entry.med);
      molOwners.set(mol, list);
    }
  }
  for (const [mol, owners] of molOwners.entries()) {
    if (owners.length >= 2) {
      const names = owners.map((o) => o.name);
      const isHighRisk = ['paracetamol', 'diclofenac', 'aceclofenac', 'ibuprofen', 'nimesulide', 'domperidone', 'tramadol', 'clonazepam', 'alprazolam', 'amlodipine', 'telmisartan', 'glimepiride', 'metformin'].includes(mol);
      alerts.push({
        id: `dup-${mol}`,
        severity: isHighRisk ? 'high' : 'moderate',
        kind: 'duplicate-salt',
        title: `Duplicate Salt: ${prettySalt(mol)}`,
        detail: `${names.join(' + ')} — dono mein ${prettySalt(mol)} hai. Overdose se bachne ke liye verify karein.`,
        medicines: names,
      });
    }
  }

  // 2. Pairwise interaction rules
  const seenRulePairs = new Set<string>();
  for (let i = 0; i < medMolecules.length; i++) {
    for (let j = i + 1; j < medMolecules.length; j++) {
      const a = medMolecules[i];
      const b = medMolecules[j];
      for (const rule of INTERACTION_RULES) {
        const aInA = a.mols.some((m) => rule.groupA.includes(m));
        const bInB = b.mols.some((m) => rule.groupB.includes(m));
        const bInA = b.mols.some((m) => rule.groupA.includes(m));
        const aInB = a.mols.some((m) => rule.groupB.includes(m));
        if ((aInA && bInB) || (bInA && aInB)) {
          // Skip double-nsaid if both already flagged as duplicate identical salt
          if (rule.id === 'double-nsaid') {
            const commonNsaid = a.mols.filter(
              (m) => rule.groupA.includes(m) && b.mols.includes(m)
            );
            if (commonNsaid.length > 0) continue;
          }
          const key = `${rule.id}:${a.med.id}:${b.med.id}`;
          if (seenRulePairs.has(key)) continue;
          seenRulePairs.add(key);
          alerts.push({
            id: key,
            severity: rule.severity,
            kind: 'interaction',
            title: rule.title,
            detail: `${a.med.name} + ${b.med.name}: ${rule.detail}`,
            medicines: [a.med.name, b.med.name],
          });
        }
      }
    }
  }

  // 3. Schedule H1 / X warning
  const h1Meds = uniqueMeds.filter((m) => m.schedule === 'H1' || m.schedule === 'X');
  if (h1Meds.length > 0) {
    alerts.push({
      id: 'sch-h1-alert',
      severity: 'info',
      kind: 'schedule-h1',
      title: `Schedule ${h1Meds.some((m) => m.schedule === 'X') ? 'X / H1' : 'H1'} Register Required`,
      detail: `${h1Meds.map((m) => m.name).join(', ')} — valid doctor prescription & patient details zaroori hain.`,
      medicines: h1Meds.map((m) => m.name),
    });
  }

  // Sort high -> moderate -> info
  const order: Record<SafetySeverity, number> = { high: 0, moderate: 1, info: 2 };
  alerts.sort((x, y) => order[x.severity] - order[y.severity]);
  return alerts;
}
