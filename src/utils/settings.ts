import { AppSettings } from '../types/pharmacy';

export const APP_SETTINGS_STORAGE_KEY = 'marg_pharma_settings_v1';

export const DEFAULT_APP_SETTINGS: AppSettings = {
  invoice: {
    storeName: 'Gupta Medicals',
    tagline: 'Wholesale & Retail Chemist & Druggist',
    address: 'Madanpur, Deoria (U.P.) - 274205',
    phone: '8181811923',
    gstin: '09AABCG8921K1ZX',
    dlNo: 'UP-52/20B/21B-4921',
    stateLabel: '09 - Uttar Pradesh',
    upiId: '8181811923@upi',
    termsAndConditions:
      '1. Goods once sold will not be taken back after seal break or cold-chain dispatch. 2. Schedule H/H1 drugs dispensed strictly as per law. 3. Subject to local jurisdiction. E.&O.E.',
    defaultRetailFormat: 'thermal',
    defaultWholesaleFormat: 'a6',
    defaultCopyType: 'Original for Buyer',
    showMrpSavings: true,
    showPartyGstinOnPrint: true,
    showSignatory: true,
  },
  sales: {
    defaultBillTier: 'retail',
    defaultPaymentMode: 'cash',
    defaultPosSearchMode: 'medicine',
    defaultBillDiscountPct: 0,
    enableRoundOff: true,
    allowLooseTabletBilling: true,
    showFreeQtyColumn: true,
    showGenericSwapBanner: true,
    blockExpiredBatchSale: true,
    enforceCreditLimit: false,
    autoOpenReceiptAfterSave: true,
    saleSuccessSound: true,
  },
  thermal: {
    paperWidth: '80mm',
    fontSize: 'standard',
    headerStyle: 'bold',
    showStoreGstinAndDl: true,
    showBatchAndExpiry: true,
    showGstBreakup: true,
    showDiscountLines: true,
    showMrpColumn: true,
    showQrOnReceipt: false,
    footerNote: 'Schedule H1/X drugs dispensed strictly against Rx. Get Well Soon!',
    autoTriggerPrintDialog: false,
  },
  prefixes: {
    invoicePrefix: 'MP-',
    retailSeriesLabel: 'GST-RTL',
    wholesaleSeriesLabel: 'GST-WHL',
    creditNotePrefix: 'CN-',
    creditNoteNextNo: 1001,
    debitNotePrefix: 'DN-',
    debitNoteNextNo: 1001,
    poPrefix: 'PO-',
    poNextNo: 1001,
    grnPrefix: 'GRN-',
  },
  account: {},
};

export function loadAppSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(APP_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_APP_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      invoice: { ...DEFAULT_APP_SETTINGS.invoice, ...(parsed.invoice ?? {}) },
      sales: { ...DEFAULT_APP_SETTINGS.sales, ...(parsed.sales ?? {}) },
      thermal: { ...DEFAULT_APP_SETTINGS.thermal, ...(parsed.thermal ?? {}) },
      prefixes: { ...DEFAULT_APP_SETTINGS.prefixes, ...(parsed.prefixes ?? {}) },
      account: { ...DEFAULT_APP_SETTINGS.account, ...(parsed.account ?? {}) },
    };
  } catch {
    return DEFAULT_APP_SETTINGS;
  }
}

export function saveAppSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}

export function formatDocSequence(prefix: string, num: number): string {
  const cleanPrefix = prefix.trim() || 'MP-';
  const safeNum = Math.max(1, Math.floor(Number.isFinite(num) ? num : 1));
  return `${cleanPrefix}${safeNum}`;
}
