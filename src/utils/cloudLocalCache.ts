import {
  Customer,
  DaybookEntry,
  DebitNoteRecord,
  Medicine,
  MedicineBatch,
  PurchaseOrderRecord,
  SalesReturnRecord,
  ScheduleH1Record,
  ShiftBillEntry,
  StockistPayable,
} from '../types/pharmacy';

const SESSION_HINT_KEY = 'marg_active_session_hint_v1';
const PAIRED_STORE_KEY = 'marg_paired_store_session_v1';
const CLOUD_MIRROR_PREFIX = 'marg_cloud_mirror_v1_';

export interface ActiveSessionHint {
  uid: string;
  email: string | null;
  storeExists: boolean;
  isPairedStaff?: boolean;
  storeName?: string;
  updatedAt: number;
}

export interface PairedStoreSession {
  storeId: string;
  pairingId: string;
  storeName: string;
  deviceName: string;
  memberUid: string;
  pairedAt: number;
}

export interface CloudMirrorSnapshot {
  uid: string;
  medicines: Medicine[];
  batches: MedicineBatch[];
  customers: Customer[];
  h1Records: ScheduleH1Record[];
  stockists: StockistPayable[];
  invoiceCounter: number;
  dailySalesLog: ShiftBillEntry[];
  salesReturns: SalesReturnRecord[];
  daybookEntries: DaybookEntry[];
  debitNotes: DebitNoteRecord[];
  purchaseOrders: PurchaseOrderRecord[];
  openingCash: number;
  openingBank: number;
  minStockOverrides: Record<string, number>;
  savedAt: number;
}

export function loadActiveSessionHint(): ActiveSessionHint | null {
  try {
    const raw = localStorage.getItem(SESSION_HINT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveSessionHint>;
    if (typeof parsed.uid !== 'string' || !parsed.uid.trim()) return null;
    return {
      uid: parsed.uid.trim(),
      email: typeof parsed.email === 'string' ? parsed.email : null,
      storeExists: Boolean(parsed.storeExists),
      isPairedStaff: Boolean(parsed.isPairedStaff),
      storeName: typeof parsed.storeName === 'string' ? parsed.storeName : undefined,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function saveActiveSessionHint(hint: ActiveSessionHint | null): void {
  try {
    if (!hint) {
      localStorage.removeItem(SESSION_HINT_KEY);
      return;
    }
    localStorage.setItem(SESSION_HINT_KEY, JSON.stringify(hint));
  } catch {
    // ignore storage quota errors
  }
}

export function loadPairedStoreSession(): PairedStoreSession | null {
  try {
    const raw = localStorage.getItem(PAIRED_STORE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PairedStoreSession>;
    if (
      typeof parsed.storeId !== 'string' ||
      !parsed.storeId.trim() ||
      typeof parsed.pairingId !== 'string' ||
      !parsed.pairingId.trim() ||
      typeof parsed.memberUid !== 'string' ||
      !parsed.memberUid.trim()
    ) {
      return null;
    }
    return {
      storeId: parsed.storeId.trim(),
      pairingId: parsed.pairingId.trim().toUpperCase(),
      storeName: typeof parsed.storeName === 'string' && parsed.storeName.trim() ? parsed.storeName.trim() : 'Pharmacy Store',
      deviceName: typeof parsed.deviceName === 'string' && parsed.deviceName.trim() ? parsed.deviceName.trim() : 'Counter Phone',
      memberUid: parsed.memberUid.trim(),
      pairedAt: typeof parsed.pairedAt === 'number' ? parsed.pairedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function savePairedStoreSession(session: PairedStoreSession | null): void {
  try {
    if (!session) {
      localStorage.removeItem(PAIRED_STORE_KEY);
      return;
    }
    localStorage.setItem(PAIRED_STORE_KEY, JSON.stringify(session));
  } catch {
    // ignore storage quota errors
  }
}

export function loadCloudMirror(uid: string): CloudMirrorSnapshot | null {
  if (!uid || !uid.trim()) return null;
  try {
    const raw = localStorage.getItem(`${CLOUD_MIRROR_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CloudMirrorSnapshot>;
    if (
      !Array.isArray(parsed.medicines) ||
      !Array.isArray(parsed.batches) ||
      !Array.isArray(parsed.customers)
    ) {
      return null;
    }
    return {
      uid,
      medicines: parsed.medicines,
      batches: parsed.batches,
      customers: parsed.customers,
      h1Records: Array.isArray(parsed.h1Records) ? parsed.h1Records : [],
      stockists: Array.isArray(parsed.stockists) ? parsed.stockists : [],
      invoiceCounter: typeof parsed.invoiceCounter === 'number' ? parsed.invoiceCounter : 1001,
      dailySalesLog: Array.isArray(parsed.dailySalesLog) ? parsed.dailySalesLog : [],
      salesReturns: Array.isArray(parsed.salesReturns) ? parsed.salesReturns : [],
      daybookEntries: Array.isArray(parsed.daybookEntries) ? parsed.daybookEntries : [],
      debitNotes: Array.isArray(parsed.debitNotes) ? parsed.debitNotes : [],
      purchaseOrders: Array.isArray(parsed.purchaseOrders) ? parsed.purchaseOrders : [],
      openingCash: typeof parsed.openingCash === 'number' ? parsed.openingCash : 2000,
      openingBank: typeof parsed.openingBank === 'number' ? parsed.openingBank : 0,
      minStockOverrides:
        parsed.minStockOverrides && typeof parsed.minStockOverrides === 'object'
          ? parsed.minStockOverrides
          : {},
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function saveCloudMirror(snapshot: CloudMirrorSnapshot): void {
  if (!snapshot.uid || !snapshot.uid.trim()) return;
  try {
    localStorage.setItem(
      `${CLOUD_MIRROR_PREFIX}${snapshot.uid}`,
      JSON.stringify({ ...snapshot, savedAt: Date.now() })
    );
  } catch {
    // If quota is tight, keep essentials without losing core stock & customers
    try {
      const compact: CloudMirrorSnapshot = {
        ...snapshot,
        dailySalesLog: snapshot.dailySalesLog.slice(-120),
        salesReturns: snapshot.salesReturns.slice(-80),
        debitNotes: snapshot.debitNotes.slice(-80),
        purchaseOrders: snapshot.purchaseOrders.slice(-80),
        daybookEntries: snapshot.daybookEntries.slice(-120),
        savedAt: Date.now(),
      };
      localStorage.setItem(`${CLOUD_MIRROR_PREFIX}${snapshot.uid}`, JSON.stringify(compact));
    } catch {
      // ignore storage quota errors
    }
  }
}
