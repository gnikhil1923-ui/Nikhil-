export type MargAccountGroup = 'SUNDRY DEBTORS' | 'SUNDRY CREDITORS';

export interface MargLedgerProfile {
  id: string;
  accountGroup: MargAccountGroup;
  ledgerName: string;
  station: string;
  balancingMethod: 'Bill by Bill' | 'On Account';
  openingBalance: number;
  openingDrCr: 'Dr' | 'Cr';
  creditLimit: number;
  mailTo: string;
  address1: string;
  address2: string;
  address3: string;
  pinCode: string;
  email: string;
  website: string;
  contactPerson: string;
  designation: string;
  phoneOffice: string;
  phoneRes: string;
  mobile: string;
  faxNo: string;
  freezeUpto: string;
  narcoBilling: 'Allow All' | 'Block Sch H1/X' | 'Prescription Only';
  dlNo: string;
  dlExp: string;
  gstHeading: 'Local' | 'Central' | 'Unregistered';
  gstin: string;
  gstDate: string;
  foodLicenseNo: string;
  foodLicenseExp: string;
  panNo: string;
  billExportOn: 'GSTN' | 'Mobile' | 'Email';
  eCode: string;
  mr: string;
  area: string;
  delMan: string;
  route: string;
  ledgerCategory: 'RETAIL' | 'WHOLESALE' | 'CLINIC' | 'STOCKIST' | 'OTHERS';
  state: string;
  country: string;
  ledgerType: 'REGISTERED' | 'UNREGISTERED' | 'COMPOSITION';
  color: 'NORMAL' | 'GREEN' | 'RED' | 'BLUE';
  hide: 'No' | 'Yes';
  updatedAt: string;
}

export const INDIAN_GST_STATES: string[] = [
  '07-DELHI',
  '09-UTTAR PRADESH',
  '27-MAHARASHTRA',
  '29-KARNATAKA',
  '33-TAMIL NADU',
  '06-HARYANA',
  '08-RAJASTHAN',
  '10-BIHAR',
  '19-WEST BENGAL',
  '24-GUJARAT',
  '23-MADHYA PRADESH',
  '03-PUNJAB',
  '36-TELANGANA',
  '37-ANDHRA PRADESH',
  '32-KERALA',
  '21-ODISHA',
  '22-CHHATTISGARH',
  '20-JHARKHAND',
  '05-UTTARAKHAND',
  '18-ASSAM',
];

const LEDGER_PROFILES_STORAGE_KEY = 'marg_ledger_profiles_v1';
const PARTY_META_STORAGE_KEY = 'marg_party_invoice_meta_v1';

export function createDefaultLedgerProfile(
  overrides: Partial<MargLedgerProfile> = {}
): MargLedgerProfile {
  const group: MargAccountGroup = overrides.accountGroup ?? 'SUNDRY DEBTORS';
  return {
    id: overrides.id ?? '',
    accountGroup: group,
    ledgerName: '',
    station: '',
    balancingMethod: 'Bill by Bill',
    openingBalance: 0,
    openingDrCr: group === 'SUNDRY CREDITORS' ? 'Cr' : 'Dr',
    creditLimit: group === 'SUNDRY DEBTORS' ? 5000 : 0,
    mailTo: '',
    address1: '',
    address2: '',
    address3: '',
    pinCode: '',
    email: '',
    website: '',
    contactPerson: '',
    designation: '',
    phoneOffice: '',
    phoneRes: '',
    mobile: '',
    faxNo: '',
    freezeUpto: '',
    narcoBilling: 'Allow All',
    dlNo: '',
    dlExp: '',
    gstHeading: 'Local',
    gstin: '',
    gstDate: '',
    foodLicenseNo: '',
    foodLicenseExp: '',
    panNo: '',
    billExportOn: 'GSTN',
    eCode: '0',
    mr: 'No',
    area: 'Local',
    delMan: 'No',
    route: 'Main',
    ledgerCategory: group === 'SUNDRY CREDITORS' ? 'STOCKIST' : 'OTHERS',
    state: '09-UTTAR PRADESH',
    country: 'INDIA',
    ledgerType: 'REGISTERED',
    color: 'NORMAL',
    hide: 'No',
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

export function loadAllLedgerProfiles(): Record<string, MargLedgerProfile> {
  try {
    const raw = localStorage.getItem(LEDGER_PROFILES_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, MargLedgerProfile>;
  } catch {
    return {};
  }
}

export function getLedgerProfile(id: string): MargLedgerProfile | null {
  const all = loadAllLedgerProfiles();
  return all[id] ?? null;
}

export function saveLedgerProfile(profile: MargLedgerProfile): void {
  try {
    const all = loadAllLedgerProfiles();
    all[profile.id] = {
      ...profile,
      updatedAt: new Date().toISOString(),
    };
    localStorage.setItem(LEDGER_PROFILES_STORAGE_KEY, JSON.stringify(all));

    // Also sync address / GSTIN / DL No. into invoice print metadata so A4 & Thermal bills auto-populate
    const fullAddress = [profile.address1, profile.address2, profile.address3, profile.station, profile.pinCode]
      .map((s) => s.trim())
      .filter(Boolean)
      .join(', ');

    const metaRaw = localStorage.getItem(PARTY_META_STORAGE_KEY);
    const metaParsed = metaRaw
      ? (JSON.parse(metaRaw) as Record<string, { address: string; gstin: string; dlNo: string }>)
      : {};
    metaParsed[profile.id] = {
      address: fullAddress,
      gstin: profile.gstin.trim(),
      dlNo: profile.dlNo.trim(),
    };
    localStorage.setItem(PARTY_META_STORAGE_KEY, JSON.stringify(metaParsed));
  } catch {
    // Ignore storage quota issues
  }
}
