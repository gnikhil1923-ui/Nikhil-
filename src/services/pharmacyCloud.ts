import {
  Timestamp,
  Unsubscribe,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromCache,
  getDocFromServer,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  INITIAL_BATCHES,
  INITIAL_CUSTOMERS,
  INITIAL_H1_REGISTER,
  INITIAL_MEDICINES,
  INITIAL_STOCKIST_PAYABLES,
} from '../data/mockPharmacyData';
import {
  OperationType,
  auth,
  buildFirestoreErrorInfo,
  db,
  handleFirestoreError,
  isAnonymousAuthDisabledError,
  isPermissionFirestoreError,
  isTransientFirestoreError,
  signInAsPairedDevice,
} from '../firebase';
import {
  AppSettings,
  Customer,
  DaybookEntry,
  DebitNoteItem,
  DebitNoteRecord,
  Medicine,
  MedicineBatch,
  PurchaseOrderItem,
  PurchaseOrderRecord,
  SalesReturnItem,
  SalesReturnRecord,
  ScheduleH1Record,
  ScheduleType,
  ShiftBillEntry,
  SoldItemEntry,
  StockistPayable,
} from '../types/pharmacy';
import { DEFAULT_APP_SETTINGS } from '../utils/settings';

export interface CloudStoreMeta {
  ownerId: string;
  ownerEmail?: string;
  storeName: string;
  invoiceCounter: number;
  demoCleared: boolean;
}

export interface CustomerTxDoc {
  id: string;
  customerId: string;
  date: string;
  type: 'bill' | 'payment';
  invoiceNo?: string;
  amount: number;
  mode: string;
}

export interface StoreConfigDoc {
  openingCash: number;
  openingBank: number;
  minStockOverrides: Record<string, number>;
  appSettings: AppSettings;
}

export interface ConnectedDeviceDoc {
  id: string;
  deviceName: string;
  platform: 'mobile' | 'tablet' | 'desktop' | 'pwa';
  browser: string;
  uiMode: 'auto' | 'mobile' | 'desktop';
  lastSeenLabel: string;
  lastSeenMs: number;
}

export interface StorePairingDoc {
  id: string;
  ownerId: string;
  storeName: string;
  label: string;
  active: boolean;
  expiresAtMs: number;
}

export interface StoreMemberDoc {
  id: string;
  ownerId: string;
  memberUid: string;
  pairingId: string;
  deviceName: string;
  role: 'staff';
  active: boolean;
  createdAtMs: number;
}

export interface ClaimPairingResult {
  storeId: string;
  pairingId: string;
  storeName: string;
  deviceName: string;
  memberUid: string;
}

function clampStr(val: unknown, fallback: string, maxLen: number): string {
  const s = typeof val === 'string' ? val.trim() : '';
  const nonEmpty = s.length > 0 ? s : fallback;
  return nonEmpty.slice(0, maxLen);
}

function safeId(raw: string, prefix = 'id'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_\-]/g, '-').slice(0, 128);
  return cleaned.length > 0 ? cleaned : `${prefix}-${Date.now()}`;
}

function nonNeg(val: unknown, fallback = 0): number {
  const n = typeof val === 'number' && Number.isFinite(val) ? val : fallback;
  return Math.max(0, n);
}

function validGst(val: unknown): 0 | 5 | 12 | 18 {
  if (val === 0 || val === 5 || val === 12 || val === 18) return val;
  return 12;
}

function validSchedule(val: unknown): ScheduleType {
  if (val === 'OTC' || val === 'H' || val === 'H1' || val === 'X') return val;
  return 'H';
}

function toMedicinePayload(uid: string, m: Medicine, includeCreatedAt = true) {
  const base: Record<string, unknown> = {
    id: safeId(m.id, 'med'),
    ownerId: uid,
    name: clampStr(m.name, 'Medicine Item', 160),
    manufacturer: clampStr(m.manufacturer, 'Generic', 120),
    salt: clampStr(m.salt, 'Standard Composition', 300),
    saltGroupKey: clampStr(m.saltGroupKey, 'generic-salt', 160),
    rack: clampStr(m.rack, 'A-01', 40),
    packSize: Math.min(10000, Math.max(1, Math.round(nonNeg(m.packSize, 10)))),
    packUnit: clampStr(m.packUnit, 'Tab', 24),
    schedule: validSchedule(m.schedule),
    hsn: clampStr(m.hsn, '3004', 20),
    gstPct: validGst(m.gstPct),
    barcode: clampStr(m.barcode, `890${Date.now()}`, 64),
    updatedAt: serverTimestamp(),
  };
  if (typeof m.coldChain === 'boolean') base.coldChain = m.coldChain;
  if (typeof m.isGenericPreferred === 'boolean') base.isGenericPreferred = m.isGenericPreferred;
  if (includeCreatedAt) base.createdAt = serverTimestamp();
  return base;
}

function toBatchPayload(uid: string, b: MedicineBatch, includeCreatedAt = true) {
  const base: Record<string, unknown> = {
    id: safeId(b.id, 'bat'),
    ownerId: uid,
    medicineId: safeId(b.medicineId, 'med'),
    batchNo: clampStr(b.batchNo, 'BATCH-01', 64),
    expiry: clampStr(b.expiry, '12/27', 16),
    expiryDate: clampStr(b.expiryDate, '2027-12-31', 32),
    mrp: nonNeg(b.mrp, 0),
    baseRate: nonNeg(b.baseRate, 0),
    ptr: nonNeg(b.ptr, 0),
    defaultDiscPct: Math.min(100, nonNeg(b.defaultDiscPct, 0)),
    stripsInStock: nonNeg(b.stripsInStock, 0),
    looseTabsInStock: nonNeg(b.looseTabsInStock, 0),
    supplierName: clampStr(b.supplierName, 'Wholesale Stockist', 160),
    status: (['active', 'clearance', 'returned', 'quarantined'].includes(b.status)
      ? b.status
      : 'active') as MedicineBatch['status'],
    updatedAt: serverTimestamp(),
  };
  if (typeof b.doctorRate === 'number' && Number.isFinite(b.doctorRate)) {
    base.doctorRate = nonNeg(b.doctorRate);
  }
  if (typeof b.netRate === 'number' && Number.isFinite(b.netRate)) {
    base.netRate = nonNeg(b.netRate);
  }
  if (typeof b.clearanceDiscPct === 'number' && Number.isFinite(b.clearanceDiscPct)) {
    base.clearanceDiscPct = nonNeg(b.clearanceDiscPct);
  }
  if (b.batchGstRate !== undefined) {
    base.batchGstRate = validGst(b.batchGstRate);
  }
  if (typeof b.scheme === 'string' && b.scheme.trim()) {
    base.scheme = clampStr(b.scheme, '', 40);
  }
  if (typeof b.freePacks === 'number' && Number.isFinite(b.freePacks)) {
    base.freePacks = nonNeg(b.freePacks);
  }
  if (b.gstMode === 'excl' || b.gstMode === 'incl') {
    base.gstMode = b.gstMode;
  }
  if (typeof b.purchaseDiscountPct === 'number' && Number.isFinite(b.purchaseDiscountPct)) {
    base.purchaseDiscountPct = nonNeg(b.purchaseDiscountPct);
  }
  if (typeof b.netPurchaseAmount === 'number' && Number.isFinite(b.netPurchaseAmount)) {
    base.netPurchaseAmount = nonNeg(b.netPurchaseAmount);
  }
  if (typeof b.purchaseInvoiceNo === 'string' && b.purchaseInvoiceNo.trim()) {
    base.purchaseInvoiceNo = clampStr(b.purchaseInvoiceNo, '', 64);
  }
  if (typeof b.purchaseDate === 'string' && b.purchaseDate.trim()) {
    base.purchaseDate = clampStr(b.purchaseDate, '', 32);
  }
  if (includeCreatedAt) base.createdAt = serverTimestamp();
  return base;
}

function toCustomerPayload(uid: string, c: Customer, includeCreatedAt = true) {
  const base: Record<string, unknown> = {
    id: safeId(c.id, 'cust'),
    ownerId: uid,
    name: clampStr(c.name, 'Customer', 120),
    phone: clampStr(c.phone, '00000-00000', 32),
    khataBalance: nonNeg(c.khataBalance, 0),
    creditLimit: nonNeg(c.creditLimit, 0),
    loyaltyPoints: nonNeg(c.loyaltyPoints, 0),
    lastVisit: clampStr(c.lastVisit, 'Today', 32),
    updatedAt: serverTimestamp(),
  };
  if (typeof c.defaultDiscPct === 'number' && Number.isFinite(c.defaultDiscPct)) {
    base.defaultDiscPct = Math.min(100, Math.max(0, c.defaultDiscPct));
  }
  if (c.defaultBillTier === 'retail' || c.defaultBillTier === 'doctor') {
    base.defaultBillTier = c.defaultBillTier;
  }
  if (typeof c.rateNote === 'string' && c.rateNote.trim().length > 0) {
    base.rateNote = c.rateNote.trim().slice(0, 160);
  }
  if (includeCreatedAt) base.createdAt = serverTimestamp();
  return base;
}

function toCustomerTxPayload(uid: string, customerId: string, tx: Customer['transactions'][number]) {
  const base: Record<string, unknown> = {
    id: safeId(tx.id, 'tx'),
    ownerId: uid,
    customerId: safeId(customerId, 'cust'),
    date: clampStr(tx.date, 'Today', 32),
    type: tx.type === 'payment' ? 'payment' : 'bill',
    amount: nonNeg(tx.amount, 0),
    mode: clampStr(tx.mode, 'Cash', 40),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (typeof tx.invoiceNo === 'string' && tx.invoiceNo.trim()) {
    base.invoiceNo = clampStr(tx.invoiceNo, '', 40);
  }
  return base;
}

function toH1Payload(uid: string, r: ScheduleH1Record) {
  return {
    id: safeId(r.id, 'h1'),
    ownerId: uid,
    invoiceNo: clampStr(r.invoiceNo, 'MP-0000', 40),
    date: clampStr(r.date, 'Today', 32),
    patientName: clampStr(r.patientName, 'Walk-in Patient', 120),
    patientPhone: clampStr(r.patientPhone, '00000-00000', 32),
    doctorName: clampStr(r.doctorName, 'Self / None', 120),
    doctorRegNo: clampStr(r.doctorRegNo, 'N/A', 48),
    medicineName: clampStr(r.medicineName, 'Medicine', 160),
    salt: clampStr(r.salt, 'Salt', 300),
    batchNo: clampStr(r.batchNo, 'BATCH', 64),
    qtyText: clampStr(r.qtyText, '1 Str', 64),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function toStockistPayload(uid: string, s: StockistPayable) {
  return {
    id: safeId(s.id, 'stk'),
    ownerId: uid,
    supplierName: clampStr(s.supplierName, 'Wholesale Stockist', 160),
    gstin: clampStr(s.gstin, 'N/A', 32),
    invoiceNo: clampStr(s.invoiceNo, 'INV-001', 64),
    invoiceDate: clampStr(s.invoiceDate, 'Today', 32),
    dueDate: clampStr(s.dueDate, 'Today', 32),
    amount: nonNeg(s.amount, 0),
    paidAmount: nonNeg(s.paidAmount, 0),
    status: (['pending', 'partial', 'settled'].includes(s.status)
      ? s.status
      : 'pending') as StockistPayable['status'],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function toSalePayload(uid: string, s: ShiftBillEntry) {
  const cleanId = safeId(s.invoiceNo, 'sale');
  const cleanItems: SoldItemEntry[] = Array.isArray(s.items)
    ? s.items.slice(0, 200).map((it) => {
        const itemPayload: SoldItemEntry = {
          medicineId: clampStr(it.medicineId, 'med', 128),
          medicineName: clampStr(it.medicineName, 'Medicine', 160),
          batchNo: clampStr(it.batchNo, 'BATCH', 64),
          rack: clampStr(it.rack, 'A-01', 40),
          strips: nonNeg(it.strips, 0),
          looseTabs: nonNeg(it.looseTabs, 0),
          packSize: Math.max(1, nonNeg(it.packSize, 10)),
          packUnit: clampStr(it.packUnit, 'Tab', 24),
          gstPct: validGst(it.gstPct),
          costPerPack: nonNeg(it.costPerPack, 0),
          totalCost: nonNeg(it.totalCost, 0),
          soldAmount: nonNeg(it.soldAmount, 0),
          profit: typeof it.profit === 'number' && Number.isFinite(it.profit) ? it.profit : 0,
        };
        if (it.batchId) itemPayload.batchId = clampStr(it.batchId, 'bat', 128);
        if (typeof it.salt === 'string' && it.salt.trim()) {
          itemPayload.salt = clampStr(it.salt, '', 240);
        }
        if (typeof it.expiry === 'string' && it.expiry.trim()) {
          itemPayload.expiry = clampStr(it.expiry, '', 20);
        }
        if (typeof it.freeStrips === 'number' && Number.isFinite(it.freeStrips) && it.freeStrips > 0) {
          itemPayload.freeStrips = nonNeg(it.freeStrips, 0);
        }
        if (typeof it.mrp === 'number' && Number.isFinite(it.mrp) && it.mrp > 0) {
          itemPayload.mrp = nonNeg(it.mrp, 0);
        }
        if (typeof it.unitRate === 'number' && Number.isFinite(it.unitRate) && it.unitRate >= 0) {
          itemPayload.unitRate = nonNeg(it.unitRate, 0);
        }
        if (typeof it.discPct === 'number' && Number.isFinite(it.discPct) && it.discPct >= 0) {
          itemPayload.discPct = Math.min(100, nonNeg(it.discPct, 0));
        }
        return itemPayload;
      })
    : [];

  const base: Record<string, unknown> = {
    id: cleanId,
    ownerId: uid,
    invoiceNo: clampStr(s.invoiceNo, 'MP-1001', 40),
    shift: s.shift === 'Counter 02' ? 'Counter 02' : 'Counter 01',
    dateKey: clampStr(s.dateKey, new Date().toISOString().slice(0, 10), 16),
    timeLabel: clampStr(s.timeLabel, '12:00 PM', 32),
    itemCount: nonNeg(s.itemCount, cleanItems.length),
    totalStrips: nonNeg(s.totalStrips, 0),
    totalLooseTabs: nonNeg(s.totalLooseTabs, 0),
    tradeDiscount: nonNeg(s.tradeDiscount, 0),
    netRevenue: nonNeg(s.netRevenue, 0),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (typeof s.customerId === 'string' && s.customerId.trim()) {
    base.customerId = clampStr(s.customerId, 'cust-walkin', 128);
  }
  if (typeof s.customerName === 'string' && s.customerName.trim()) {
    base.customerName = clampStr(s.customerName, 'Walk-in Cash Customer', 120);
  }
  if (s.billTier === 'retail' || s.billTier === 'doctor') {
    base.billTier = s.billTier;
  }
  if (s.tenderChannel === 'cash' || s.tenderChannel === 'upi' || s.tenderChannel === 'khata') {
    base.tenderChannel = s.tenderChannel;
  }
  if (typeof s.billDiscount === 'number' && Number.isFinite(s.billDiscount)) {
    base.billDiscount = nonNeg(s.billDiscount, 0);
  }
  if (typeof s.taxableTotal === 'number' && Number.isFinite(s.taxableTotal)) {
    base.taxableTotal = nonNeg(s.taxableTotal, 0);
  }
  if (typeof s.gstTotal === 'number' && Number.isFinite(s.gstTotal)) {
    base.gstTotal = nonNeg(s.gstTotal, 0);
  }
  if (typeof s.totalCost === 'number' && Number.isFinite(s.totalCost)) {
    base.totalCost = nonNeg(s.totalCost, 0);
  }
  if (typeof s.netProfit === 'number' && Number.isFinite(s.netProfit)) {
    base.netProfit = s.netProfit;
  }
  if (cleanItems.length > 0) {
    base.items = cleanItems;
  }

  return base;
}

function toSalesReturnPayload(uid: string, r: SalesReturnRecord) {
  const cleanId = safeId(r.id, 'cn');
  const cleanItems: SalesReturnItem[] = (r.items ?? []).slice(0, 100).map((it) => ({
    medicineId: clampStr(it.medicineId, 'med', 128),
    batchId: it.batchId ? clampStr(it.batchId, 'bat', 128) : undefined,
    medicineName: clampStr(it.medicineName, 'Medicine', 160),
    batchNo: clampStr(it.batchNo, 'BATCH', 64),
    strips: nonNeg(it.strips, 0),
    looseTabs: nonNeg(it.looseTabs, 0),
    packSize: Math.max(1, nonNeg(it.packSize, 10)),
    packUnit: clampStr(it.packUnit, 'Tab', 24),
    gstPct: validGst(it.gstPct),
    refundAmount: nonNeg(it.refundAmount, 0),
    costReversed: nonNeg(it.costReversed, 0),
  }));

  const base: Record<string, unknown> = {
    id: cleanId,
    ownerId: uid,
    returnNo: clampStr(r.returnNo, 'CN-1001', 40),
    originalInvoiceNo: clampStr(r.originalInvoiceNo, 'MP-1001', 40),
    dateKey: clampStr(r.dateKey, new Date().toISOString().slice(0, 10), 16),
    dateStr: clampStr(r.dateStr, 'Today', 32),
    timeStr: clampStr(r.timeStr, '12:00 PM', 32),
    customerName: clampStr(r.customerName, 'Walk-in Cash Customer', 120),
    refundMode: r.refundMode === 'upi' || r.refundMode === 'khata' ? r.refundMode : 'cash',
    reason: clampStr(r.reason, 'Extra / Unused Medicine', 160),
    items: cleanItems,
    totalRefund: nonNeg(r.totalRefund, 0),
    totalCostReversed: nonNeg(r.totalCostReversed, 0),
    profitAdjusted:
      typeof r.profitAdjusted === 'number' && Number.isFinite(r.profitAdjusted)
        ? r.profitAdjusted
        : 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (typeof r.customerId === 'string' && r.customerId.trim()) {
    base.customerId = clampStr(r.customerId, 'cust-walkin', 128);
  }
  return base;
}

function toDaybookPayload(uid: string, entry: DaybookEntry) {
  const id = safeId(entry.id, 'db');
  return {
    id,
    ownerId: uid,
    dateKey: clampStr(entry.dateKey, new Date().toISOString().slice(0, 10), 16),
    timeLabel: clampStr(entry.timeLabel, '12:00 PM', 32),
    title: clampStr(entry.title, 'Store Entry', 160),
    category:
      entry.category === 'cash-in' || entry.category === 'cash-out'
        ? entry.category
        : 'expense',
    mode: entry.mode === 'upi' ? 'upi' : 'cash',
    amount: nonNeg(entry.amount, 0),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function toDebitNotePayload(uid: string, dn: DebitNoteRecord) {
  const id = safeId(dn.id, 'dn');
  const cleanItems: DebitNoteItem[] = (dn.items ?? []).slice(0, 100).map((it) => ({
    batchId: safeId(it.batchId, 'bat'),
    medicineId: safeId(it.medicineId, 'med'),
    medicineName: clampStr(it.medicineName, 'Medicine', 160),
    batchNo: clampStr(it.batchNo, 'BATCH', 64),
    expiry: clampStr(it.expiry, '12/27', 16),
    stripsReturned: nonNeg(it.stripsReturned, 0),
    ptr: nonNeg(it.ptr, 0),
    gstPct: validGst(it.gstPct),
    amount: nonNeg(it.amount, 0),
  }));
  const validReason = ['Expired', 'Near Expiry', 'Damaged', 'Rate Diff / Excess'].includes(
    dn.reason
  )
    ? dn.reason
    : 'Expired';
  return {
    id,
    ownerId: uid,
    debitNoteNo: clampStr(dn.debitNoteNo, 'DN-1001', 40),
    supplierName: clampStr(dn.supplierName, 'Wholesale Stockist', 160),
    dateKey: clampStr(dn.dateKey, new Date().toISOString().slice(0, 10), 16),
    dateStr: clampStr(dn.dateStr, 'Today', 32),
    reason: validReason,
    items: cleanItems,
    totalAmount: nonNeg(dn.totalAmount, 0),
    deductedFromPayable: nonNeg(dn.deductedFromPayable, 0),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function toPurchaseOrderPayload(uid: string, po: PurchaseOrderRecord, includeCreatedAt = true) {
  const id = safeId(po.id, 'po');
  const cleanItems: PurchaseOrderItem[] = (po.items ?? []).slice(0, 100).map((it) => ({
    medicineId: safeId(it.medicineId, 'med'),
    medicineName: clampStr(it.medicineName, 'Medicine', 160),
    salt: clampStr(it.salt, 'Composition', 240),
    packUnit: clampStr(it.packUnit, 'Tab', 24),
    currentPacks: nonNeg(it.currentPacks, 0),
    minStock: nonNeg(it.minStock, 0),
    orderPacks: Math.max(1, nonNeg(it.orderPacks, 1)),
    estPtr: nonNeg(it.estPtr, 0),
    estAmount: nonNeg(it.estAmount, 0),
  }));
  const base: Record<string, unknown> = {
    id,
    ownerId: uid,
    poNo: clampStr(po.poNo, 'PO-1001', 40),
    dateStr: clampStr(po.dateStr, 'Today', 32),
    supplierName: clampStr(po.supplierName, 'Wholesale Stockist', 160),
    items: cleanItems,
    estTotal: nonNeg(po.estTotal, 0),
    status: po.status === 'sent' ? 'sent' : 'draft',
    updatedAt: serverTimestamp(),
  };
  if (includeCreatedAt) base.createdAt = serverTimestamp();
  return base;
}

function normalizeAppSettings(raw: Partial<AppSettings> | undefined): AppSettings {
  return {
    invoice: { ...DEFAULT_APP_SETTINGS.invoice, ...(raw?.invoice ?? {}) },
    sales: { ...DEFAULT_APP_SETTINGS.sales, ...(raw?.sales ?? {}) },
    thermal: { ...DEFAULT_APP_SETTINGS.thermal, ...(raw?.thermal ?? {}) },
    prefixes: { ...DEFAULT_APP_SETTINGS.prefixes, ...(raw?.prefixes ?? {}) },
    account: { ...DEFAULT_APP_SETTINGS.account, ...(raw?.account ?? {}) },
  };
}

function toStoreConfigPayload(
  uid: string,
  cfg: StoreConfigDoc,
  includeCreatedAt = true
): Record<string, unknown> {
  const cleanOverrides: Record<string, number> = {};
  Object.entries(cfg.minStockOverrides ?? {})
    .slice(0, 1000)
    .forEach(([k, v]) => {
      const key = safeId(k, 'med');
      if (typeof v === 'number' && Number.isFinite(v)) {
        cleanOverrides[key] = Math.max(0, Math.round(v));
      }
    });
  const base: Record<string, unknown> = {
    id: 'main',
    ownerId: uid,
    openingCash: nonNeg(cfg.openingCash, 2000),
    openingBank: nonNeg(cfg.openingBank, 0),
    minStockOverrides: cleanOverrides,
    appSettings: normalizeAppSettings(cfg.appSettings),
    updatedAt: serverTimestamp(),
  };
  if (includeCreatedAt) base.createdAt = serverTimestamp();
  return base;
}

function toDevicePayload(
  uid: string,
  dev: ConnectedDeviceDoc,
  includeCreatedAt = true
): Record<string, unknown> {
  const id = safeId(dev.id, 'dev');
  const validPlatform = ['mobile', 'tablet', 'desktop', 'pwa'].includes(dev.platform)
    ? dev.platform
    : 'desktop';
  const validUiMode = ['auto', 'mobile', 'desktop'].includes(dev.uiMode) ? dev.uiMode : 'auto';
  const base: Record<string, unknown> = {
    id,
    ownerId: uid,
    deviceName: clampStr(dev.deviceName, 'Browser Session', 80),
    platform: validPlatform,
    browser: clampStr(dev.browser, 'Web Browser', 60),
    uiMode: validUiMode,
    lastSeenLabel: clampStr(dev.lastSeenLabel, 'Just now', 40),
    lastSeenMs: nonNeg(dev.lastSeenMs, Date.now()),
    updatedAt: serverTimestamp(),
  };
  if (includeCreatedAt) base.createdAt = serverTimestamp();
  return base;
}

export type CloudSyncStatus = 'synced' | 'syncing' | 'offline' | 'error';

export interface CloudSyncStateInfo {
  status: CloudSyncStatus;
  pendingWrites: boolean;
  fromCache: boolean;
  message?: string;
}

function handleCloudWriteError(err: unknown, op: OperationType, path: string): void {
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (isOffline || isTransientFirestoreError(err)) {
    console.warn(`[CloudSync] Offline/transient write queued (${op} ${path}):`, err);
    return;
  }
  handleFirestoreError(err, op, path);
}

export function subscribeToCloudStore(
  uid: string,
  handlers: {
    hasCachedStoreHint?: boolean;
    isPairedStaff?: boolean;
    onAccessRevoked?: () => void;
    onStoreMeta: (exists: boolean, meta: CloudStoreMeta | null) => void;
    onSyncStateChange?: (info: CloudSyncStateInfo) => void;
    onMedicines: (items: Medicine[]) => void;
    onBatches: (items: MedicineBatch[]) => void;
    onCustomers: (items: Omit<Customer, 'transactions'>[]) => void;
    onCustomerTxs: (items: CustomerTxDoc[]) => void;
    onH1Records: (items: ScheduleH1Record[]) => void;
    onStockists: (items: StockistPayable[]) => void;
    onSales?: (items: ShiftBillEntry[]) => void;
    onSalesReturns?: (items: SalesReturnRecord[]) => void;
    onDaybookEntries?: (items: DaybookEntry[]) => void;
    onDebitNotes?: (items: DebitNoteRecord[]) => void;
    onPurchaseOrders?: (items: PurchaseOrderRecord[]) => void;
    onStoreConfig?: (cfg: StoreConfigDoc | null) => void;
    onDevices?: (items: ConnectedDeviceDoc[]) => void;
  }
): Unsubscribe {
  const storePath = `stores/${uid}`;
  let disposed = false;
  let subUnsubs: Unsubscribe[] = [];
  let subcollectionsAttached = false;
  let verifyingMissingStoreFromServer = false;

  const reportError = (err: unknown, op: OperationType, path: string) => {
    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isOffline || isTransientFirestoreError(err)) {
      handlers.onSyncStateChange?.({
        status: 'offline',
        pendingWrites: true,
        fromCache: true,
        message: 'Working offline from local cache — auto-syncs when online',
      });
      return;
    }
    const info = buildFirestoreErrorInfo(err, op, path);
    console.error('Firestore Error: ', JSON.stringify(info));
    if (handlers.isPairedStaff && isPermissionFirestoreError(err)) {
      handlers.onAccessRevoked?.();
      return;
    }
    handlers.onSyncStateChange?.({
      status: 'error',
      pendingWrites: false,
      fromCache: true,
      message: isPermissionFirestoreError(err)
        ? 'Cloud session verification needed — local stock is safe'
        : 'Cloud sync paused — local stock is safe',
    });
  };

  const detachSubcollections = () => {
    subUnsubs.forEach((u) => {
      try {
        u();
      } catch {
        // ignore
      }
    });
    subUnsubs = [];
    subcollectionsAttached = false;
  };

  const attachSubcollections = () => {
    if (disposed || subcollectionsAttached) return;
    subcollectionsAttached = true;

    const medPath = `${storePath}/medicines`;
    subUnsubs.push(
      onSnapshot(
        query(collection(db, 'stores', uid, 'medicines'), where('ownerId', '==', uid)),
        { includeMetadataChanges: true },
        (snap) => {
          const items = snap.docs.map((d) => {
            const data = d.data();
            return {
              id: data.id,
              name: data.name,
              manufacturer: data.manufacturer,
              salt: data.salt,
              saltGroupKey: data.saltGroupKey,
              rack: data.rack,
              packSize: data.packSize,
              packUnit: data.packUnit,
              schedule: data.schedule,
              hsn: data.hsn,
              gstPct: data.gstPct,
              barcode: data.barcode,
              coldChain: data.coldChain,
              isGenericPreferred: data.isGenericPreferred,
            } as Medicine;
          });
          handlers.onMedicines(items);
          const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
          handlers.onSyncStateChange?.({
            status: isOffline ? 'offline' : snap.metadata.hasPendingWrites ? 'syncing' : 'synced',
            pendingWrites: snap.metadata.hasPendingWrites,
            fromCache: snap.metadata.fromCache,
          });
        },
        (err) => reportError(err, OperationType.LIST, medPath)
      )
    );

    const batPath = `${storePath}/batches`;
    subUnsubs.push(
      onSnapshot(
        query(collection(db, 'stores', uid, 'batches'), where('ownerId', '==', uid)),
        { includeMetadataChanges: true },
        (snap) => {
          const items = snap.docs.map((d) => {
            const data = d.data();
            return {
              id: data.id,
              medicineId: data.medicineId,
              batchNo: data.batchNo,
              expiry: data.expiry,
              expiryDate: data.expiryDate,
              mrp: data.mrp,
              baseRate: data.baseRate,
              doctorRate: data.doctorRate,
              ptr: data.ptr,
              netRate: data.netRate,
              defaultDiscPct: data.defaultDiscPct,
              stripsInStock: data.stripsInStock,
              looseTabsInStock: data.looseTabsInStock,
              supplierName: data.supplierName,
              status: data.status,
              clearanceDiscPct: data.clearanceDiscPct,
              batchGstRate: data.batchGstRate,
              scheme: data.scheme,
              freePacks: data.freePacks,
              gstMode: data.gstMode,
              purchaseDiscountPct: data.purchaseDiscountPct,
              netPurchaseAmount: data.netPurchaseAmount,
              purchaseInvoiceNo: data.purchaseInvoiceNo,
              purchaseDate: data.purchaseDate,
            } as MedicineBatch;
          });
          handlers.onBatches(items);
          const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
          handlers.onSyncStateChange?.({
            status: isOffline ? 'offline' : snap.metadata.hasPendingWrites ? 'syncing' : 'synced',
            pendingWrites: snap.metadata.hasPendingWrites,
            fromCache: snap.metadata.fromCache,
          });
        },
        (err) => reportError(err, OperationType.LIST, batPath)
      )
    );

    const custPath = `${storePath}/customers`;
    subUnsubs.push(
      onSnapshot(
        query(collection(db, 'stores', uid, 'customers'), where('ownerId', '==', uid)),
        (snap) => {
          const items = snap.docs.map((d) => {
            const data = d.data();
            return {
              id: data.id,
              name: data.name,
              phone: data.phone,
              khataBalance: data.khataBalance,
              creditLimit: data.creditLimit,
              loyaltyPoints: data.loyaltyPoints,
              lastVisit: data.lastVisit,
              defaultDiscPct:
                typeof data.defaultDiscPct === 'number' && Number.isFinite(data.defaultDiscPct)
                  ? data.defaultDiscPct
                  : undefined,
              defaultBillTier:
                data.defaultBillTier === 'retail' || data.defaultBillTier === 'doctor'
                  ? data.defaultBillTier
                  : undefined,
              rateNote: typeof data.rateNote === 'string' ? data.rateNote : undefined,
            };
          });
          handlers.onCustomers(items);
        },
        (err) => reportError(err, OperationType.LIST, custPath)
      )
    );

    const txPath = `${storePath}/customerTransactions`;
    subUnsubs.push(
      onSnapshot(
        query(collection(db, 'stores', uid, 'customerTransactions'), where('ownerId', '==', uid)),
        (snap) => {
          const items = snap.docs.map((d) => {
            const data = d.data();
            return {
              id: data.id,
              customerId: data.customerId,
              date: data.date,
              type: data.type,
              invoiceNo: data.invoiceNo,
              amount: data.amount,
              mode: data.mode,
            } as CustomerTxDoc;
          });
          handlers.onCustomerTxs(items);
        },
        (err) => reportError(err, OperationType.LIST, txPath)
      )
    );

    const h1Path = `${storePath}/h1Records`;
    subUnsubs.push(
      onSnapshot(
        query(collection(db, 'stores', uid, 'h1Records'), where('ownerId', '==', uid)),
        (snap) => {
          const items = snap.docs.map((d) => {
            const data = d.data();
            return {
              id: data.id,
              invoiceNo: data.invoiceNo,
              date: data.date,
              patientName: data.patientName,
              patientPhone: data.patientPhone,
              doctorName: data.doctorName,
              doctorRegNo: data.doctorRegNo,
              medicineName: data.medicineName,
              salt: data.salt,
              batchNo: data.batchNo,
              qtyText: data.qtyText,
            } as ScheduleH1Record;
          });
          handlers.onH1Records(items);
        },
        (err) => reportError(err, OperationType.LIST, h1Path)
      )
    );

    const stkPath = `${storePath}/stockists`;
    subUnsubs.push(
      onSnapshot(
        query(collection(db, 'stores', uid, 'stockists'), where('ownerId', '==', uid)),
        (snap) => {
          const items = snap.docs.map((d) => {
            const data = d.data();
            return {
              id: data.id,
              supplierName: data.supplierName,
              gstin: data.gstin,
              invoiceNo: data.invoiceNo,
              invoiceDate: data.invoiceDate,
              dueDate: data.dueDate,
              amount: data.amount,
              paidAmount: data.paidAmount,
              status: data.status,
            } as StockistPayable;
          });
          handlers.onStockists(items);
        },
        (err) => reportError(err, OperationType.LIST, stkPath)
      )
    );

    if (handlers.onSales) {
      const salesPath = `${storePath}/sales`;
      subUnsubs.push(
        onSnapshot(
          query(collection(db, 'stores', uid, 'sales'), where('ownerId', '==', uid)),
          (snap) => {
            const items = snap.docs.map((d) => {
              const data = d.data();
              return {
                invoiceNo: data.invoiceNo,
                shift: data.shift,
                dateKey: data.dateKey,
                timeLabel: data.timeLabel,
                customerId: data.customerId,
                customerName: data.customerName,
                billTier: data.billTier,
                tenderChannel: data.tenderChannel,
                itemCount: data.itemCount,
                totalStrips: data.totalStrips,
                totalLooseTabs: data.totalLooseTabs,
                tradeDiscount: data.tradeDiscount,
                billDiscount: data.billDiscount,
                netRevenue: data.netRevenue,
                taxableTotal: data.taxableTotal,
                gstTotal: data.gstTotal,
                totalCost: data.totalCost,
                netProfit: data.netProfit,
                items: Array.isArray(data.items) ? data.items : [],
              } as ShiftBillEntry;
            });
            handlers.onSales?.(items);
          },
          (err) => reportError(err, OperationType.LIST, salesPath)
        )
      );
    }

    if (handlers.onSalesReturns) {
      const returnsPath = `${storePath}/salesReturns`;
      subUnsubs.push(
        onSnapshot(
          query(collection(db, 'stores', uid, 'salesReturns'), where('ownerId', '==', uid)),
          (snap) => {
            const items = snap.docs.map((d) => {
              const data = d.data();
              return {
                id: data.id,
                returnNo: data.returnNo,
                originalInvoiceNo: data.originalInvoiceNo,
                dateKey: data.dateKey,
                dateStr: data.dateStr,
                timeStr: data.timeStr,
                customerId: data.customerId,
                customerName: data.customerName,
                refundMode: data.refundMode,
                reason: data.reason,
                items: Array.isArray(data.items) ? data.items : [],
                totalRefund: data.totalRefund,
                totalCostReversed: data.totalCostReversed,
                profitAdjusted: data.profitAdjusted,
              } as SalesReturnRecord;
            });
            handlers.onSalesReturns?.(items);
          },
          (err) => reportError(err, OperationType.LIST, returnsPath)
        )
      );
    }

    if (handlers.onDaybookEntries) {
      const daybookPath = `${storePath}/daybookEntries`;
      subUnsubs.push(
        onSnapshot(
          query(collection(db, 'stores', uid, 'daybookEntries'), where('ownerId', '==', uid)),
          (snap) => {
            const items = snap.docs.map((d) => {
              const data = d.data();
              return {
                id: data.id,
                dateKey: data.dateKey,
                timeLabel: data.timeLabel,
                title: data.title,
                category: data.category,
                mode: data.mode,
                amount: data.amount,
              } as DaybookEntry;
            });
            handlers.onDaybookEntries?.(items);
          },
          (err) => reportError(err, OperationType.LIST, daybookPath)
        )
      );
    }

    if (handlers.onDebitNotes) {
      const dnPath = `${storePath}/debitNotes`;
      subUnsubs.push(
        onSnapshot(
          query(collection(db, 'stores', uid, 'debitNotes'), where('ownerId', '==', uid)),
          (snap) => {
            const items = snap.docs.map((d) => {
              const data = d.data();
              return {
                id: data.id,
                debitNoteNo: data.debitNoteNo,
                supplierName: data.supplierName,
                dateKey: data.dateKey,
                dateStr: data.dateStr,
                reason: data.reason,
                items: Array.isArray(data.items) ? data.items : [],
                totalAmount: data.totalAmount,
                deductedFromPayable: data.deductedFromPayable,
              } as DebitNoteRecord;
            });
            handlers.onDebitNotes?.(items);
          },
          (err) => reportError(err, OperationType.LIST, dnPath)
        )
      );
    }

    if (handlers.onPurchaseOrders) {
      const poPath = `${storePath}/purchaseOrders`;
      subUnsubs.push(
        onSnapshot(
          query(collection(db, 'stores', uid, 'purchaseOrders'), where('ownerId', '==', uid)),
          (snap) => {
            const items = snap.docs.map((d) => {
              const data = d.data();
              return {
                id: data.id,
                poNo: data.poNo,
                dateStr: data.dateStr,
                supplierName: data.supplierName,
                items: Array.isArray(data.items) ? data.items : [],
                estTotal: data.estTotal,
                status: data.status,
              } as PurchaseOrderRecord;
            });
            handlers.onPurchaseOrders?.(items);
          },
          (err) => reportError(err, OperationType.LIST, poPath)
        )
      );
    }

    if (handlers.onStoreConfig) {
      const cfgPath = `${storePath}/storeConfig/main`;
      subUnsubs.push(
        onSnapshot(
          doc(db, 'stores', uid, 'storeConfig', 'main'),
          (snap) => {
            if (!snap.exists()) {
              if (!snap.metadata.fromCache) {
                handlers.onStoreConfig?.(null);
              }
              return;
            }
            const data = snap.data();
            handlers.onStoreConfig?.({
              openingCash: typeof data.openingCash === 'number' ? data.openingCash : 2000,
              openingBank: typeof data.openingBank === 'number' ? data.openingBank : 0,
              minStockOverrides:
                data.minStockOverrides && typeof data.minStockOverrides === 'object'
                  ? (data.minStockOverrides as Record<string, number>)
                  : {},
              appSettings: normalizeAppSettings(data.appSettings as Partial<AppSettings> | undefined),
            });
          },
          (err) => reportError(err, OperationType.GET, cfgPath)
        )
      );
    }

    if (handlers.onDevices) {
      const devPath = `${storePath}/devices`;
      subUnsubs.push(
        onSnapshot(
          query(collection(db, 'stores', uid, 'devices'), where('ownerId', '==', uid)),
          (snap) => {
            const items = snap.docs
              .map((d) => {
                const data = d.data();
                return {
                  id: data.id,
                  deviceName: data.deviceName,
                  platform: data.platform,
                  browser: data.browser,
                  uiMode: data.uiMode,
                  lastSeenLabel: data.lastSeenLabel,
                  lastSeenMs: data.lastSeenMs,
                } as ConnectedDeviceDoc;
              })
              .sort((a, b) => b.lastSeenMs - a.lastSeenMs);
            handlers.onDevices?.(items);
          },
          (err) => reportError(err, OperationType.LIST, devPath)
        )
      );
    }
  };

  if (handlers.hasCachedStoreHint) {
    attachSubcollections();
  }

  const unsubStore = onSnapshot(
    doc(db, 'stores', uid),
    { includeMetadataChanges: true },
    (snap) => {
      if (disposed) return;
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

      if (snap.exists()) {
        const raw = snap.data() as CloudStoreMeta;
        const safeMeta: CloudStoreMeta = handlers.isPairedStaff
          ? { ...raw, ownerEmail: undefined }
          : raw;
        handlers.onStoreMeta(true, safeMeta);
        handlers.onSyncStateChange?.({
          status: isOffline ? 'offline' : snap.metadata.hasPendingWrites ? 'syncing' : 'synced',
          pendingWrites: snap.metadata.hasPendingWrites,
          fromCache: snap.metadata.fromCache,
        });
        attachSubcollections();
        return;
      }

      // Guard: Never falsely trigger "Setup New Store" from an empty/cold local cache when offline or waiting on server
      if (snap.metadata.fromCache) {
        if (handlers.hasCachedStoreHint || isOffline) {
          handlers.onSyncStateChange?.({
            status: isOffline ? 'offline' : 'syncing',
            pendingWrites: false,
            fromCache: true,
            message: isOffline
              ? 'Offline — selling from local store cache'
              : 'Connecting to cloud store...',
          });
          return;
        }
        if (!verifyingMissingStoreFromServer && !isOffline) {
          verifyingMissingStoreFromServer = true;
          void getDocFromServer(doc(db, 'stores', uid))
            .then((serverSnap) => {
              if (disposed) return;
              if (serverSnap.exists()) {
                const raw = serverSnap.data() as CloudStoreMeta;
                const safeMeta: CloudStoreMeta = handlers.isPairedStaff
                  ? { ...raw, ownerEmail: undefined }
                  : raw;
                handlers.onStoreMeta(true, safeMeta);
                attachSubcollections();
              } else {
                detachSubcollections();
                handlers.onStoreMeta(false, null);
              }
            })
            .catch(() => {
              verifyingMissingStoreFromServer = false;
              // Stay non-destructive on transient offline/network error
              if (!disposed) {
                handlers.onSyncStateChange?.({
                  status: 'offline',
                  pendingWrites: false,
                  fromCache: true,
                });
              }
            });
        }
        return;
      }

      detachSubcollections();
      handlers.onStoreMeta(false, null);
    },
    (err) => reportError(err, OperationType.GET, storePath)
  );

  return () => {
    disposed = true;
    unsubStore();
    detachSubcollections();
  };
}

async function commitOpsInChunks(
  ops: Array<(batch: ReturnType<typeof writeBatch>) => void>,
  path: string
) {
  const CHUNK_SIZE = 350;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    const slice = ops.slice(i, i + CHUNK_SIZE);
    slice.forEach((fn) => fn(batch));
    try {
      await batch.commit();
    } catch (err) {
      handleCloudWriteError(err, OperationType.WRITE, path);
    }
  }
}

export async function initializeCloudStore(
  uid: string,
  email: string | null,
  mode: 'fresh' | 'import',
  currentData: {
    invoiceCounter: number;
    medicines: Medicine[];
    batches: MedicineBatch[];
    customers: Customer[];
    h1Records: ScheduleH1Record[];
    stockists: StockistPayable[];
    sales?: ShiftBillEntry[];
    salesReturns?: SalesReturnRecord[];
    daybookEntries?: DaybookEntry[];
    debitNotes?: DebitNoteRecord[];
    purchaseOrders?: PurchaseOrderRecord[];
    storeConfig?: StoreConfigDoc;
  }
) {
  const storeRef = doc(db, 'stores', uid);
  const storePath = `stores/${uid}`;
  try {
    await setDoc(storeRef, {
      ownerId: uid,
      ownerEmail: clampStr(email ?? '', 'user@pharmacy', 160),
      storeName: 'Marg Pharma ERP',
      invoiceCounter: mode === 'fresh' ? 1001 : Math.max(1, currentData.invoiceCounter),
      demoCleared: mode === 'fresh',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, storePath);
  }

  const walkin: Customer = INITIAL_CUSTOMERS.find((c) => c.id === 'cust-walkin') ?? {
    id: 'cust-walkin',
    name: 'Walk-in Cash Customer',
    phone: '00000-00000',
    khataBalance: 0,
    creditLimit: 0,
    loyaltyPoints: 0,
    lastVisit: 'Today',
    transactions: [],
  };

  if (mode === 'fresh') {
    try {
      const wb = writeBatch(db);
      wb.set(doc(db, 'stores', uid, 'customers', walkin.id), toCustomerPayload(uid, walkin, true));
      if (currentData.storeConfig) {
        wb.set(
          doc(db, 'stores', uid, 'storeConfig', 'main'),
          toStoreConfigPayload(
            uid,
            {
              ...currentData.storeConfig,
              openingCash: 2000,
              openingBank: 0,
              minStockOverrides: {},
            },
            true
          )
        );
      }
      await wb.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `${storePath}/customers/${walkin.id}`);
    }
    return;
  }

  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
  const validMedIds = new Set<string>();
  currentData.medicines.forEach((m) => {
    const id = safeId(m.id, 'med');
    validMedIds.add(id);
    ops.push((b) => b.set(doc(db, 'stores', uid, 'medicines', id), toMedicinePayload(uid, { ...m, id }, true)));
  });
  currentData.batches.forEach((bat) => {
    const id = safeId(bat.id, 'bat');
    const medId = safeId(bat.medicineId, 'med');
    if (!validMedIds.has(medId)) return;
    ops.push((b) =>
      b.set(
        doc(db, 'stores', uid, 'batches', id),
        toBatchPayload(uid, { ...bat, id, medicineId: medId }, true)
      )
    );
  });
  const custList = currentData.customers.some((c) => c.id === 'cust-walkin')
    ? currentData.customers
    : [walkin, ...currentData.customers];
  custList.forEach((c) => {
    const cid = safeId(c.id, 'cust');
    ops.push((b) => b.set(doc(db, 'stores', uid, 'customers', cid), toCustomerPayload(uid, { ...c, id: cid }, true)));
    c.transactions.forEach((tx) => {
      const tid = safeId(tx.id, 'tx');
      ops.push((b) =>
        b.set(
          doc(db, 'stores', uid, 'customerTransactions', tid),
          toCustomerTxPayload(uid, cid, { ...tx, id: tid })
        )
      );
    });
  });
  currentData.h1Records.forEach((r) => {
    const rid = safeId(r.id, 'h1');
    ops.push((b) => b.set(doc(db, 'stores', uid, 'h1Records', rid), toH1Payload(uid, { ...r, id: rid })));
  });
  currentData.stockists.forEach((s) => {
    const sid = safeId(s.id, 'stk');
    ops.push((b) => b.set(doc(db, 'stores', uid, 'stockists', sid), toStockistPayload(uid, { ...s, id: sid })));
  });
  (currentData.sales ?? []).forEach((sale) => {
    const saleId = safeId(sale.invoiceNo, 'sale');
    ops.push((b) => b.set(doc(db, 'stores', uid, 'sales', saleId), toSalePayload(uid, sale)));
  });
  (currentData.salesReturns ?? []).forEach((ret) => {
    if (!ret.items || ret.items.length === 0) return;
    const retId = safeId(ret.id, 'cn');
    ops.push((b) =>
      b.set(doc(db, 'stores', uid, 'salesReturns', retId), toSalesReturnPayload(uid, { ...ret, id: retId }))
    );
  });
  (currentData.daybookEntries ?? []).forEach((entry) => {
    const id = safeId(entry.id, 'db');
    ops.push((b) => b.set(doc(db, 'stores', uid, 'daybookEntries', id), toDaybookPayload(uid, { ...entry, id })));
  });
  (currentData.debitNotes ?? []).forEach((dn) => {
    if (!dn.items || dn.items.length === 0) return;
    const id = safeId(dn.id, 'dn');
    ops.push((b) => b.set(doc(db, 'stores', uid, 'debitNotes', id), toDebitNotePayload(uid, { ...dn, id })));
  });
  (currentData.purchaseOrders ?? []).forEach((po) => {
    if (!po.items || po.items.length === 0) return;
    const id = safeId(po.id, 'po');
    ops.push((b) => b.set(doc(db, 'stores', uid, 'purchaseOrders', id), toPurchaseOrderPayload(uid, { ...po, id }, true)));
  });
  if (currentData.storeConfig) {
    ops.push((b) =>
      b.set(
        doc(db, 'stores', uid, 'storeConfig', 'main'),
        toStoreConfigPayload(uid, currentData.storeConfig!, true)
      )
    );
  }

  await commitOpsInChunks(ops, storePath);
}

export async function clearDemoDataInCloud(
  uid: string,
  currentData: {
    medicines: Medicine[];
    batches: MedicineBatch[];
    customers: Customer[];
    h1Records: ScheduleH1Record[];
    stockists: StockistPayable[];
    sales?: ShiftBillEntry[];
    salesReturns?: SalesReturnRecord[];
    daybookEntries?: DaybookEntry[];
    debitNotes?: DebitNoteRecord[];
    purchaseOrders?: PurchaseOrderRecord[];
  },
  wipeAll: boolean
) {
  const demoMedIds = new Set(INITIAL_MEDICINES.map((m) => m.id));
  const demoBatchIds = new Set(INITIAL_BATCHES.map((b) => b.id));
  const demoCustIds = new Set(INITIAL_CUSTOMERS.filter((c) => c.id !== 'cust-walkin').map((c) => c.id));
  const demoH1Ids = new Set(INITIAL_H1_REGISTER.map((h) => h.id));
  const demoStkIds = new Set(INITIAL_STOCKIST_PAYABLES.map((s) => s.id));

  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

  currentData.batches.forEach((b) => {
    if (wipeAll || demoBatchIds.has(b.id) || demoMedIds.has(b.medicineId)) {
      ops.push((wb) => wb.delete(doc(db, 'stores', uid, 'batches', b.id)));
    }
  });
  currentData.medicines.forEach((m) => {
    if (wipeAll || demoMedIds.has(m.id)) {
      ops.push((wb) => wb.delete(doc(db, 'stores', uid, 'medicines', m.id)));
    }
  });
  currentData.customers.forEach((c) => {
    if (c.id === 'cust-walkin') return;
    if (wipeAll || demoCustIds.has(c.id)) {
      c.transactions.forEach((tx) => {
        ops.push((wb) => wb.delete(doc(db, 'stores', uid, 'customerTransactions', tx.id)));
      });
      ops.push((wb) => wb.delete(doc(db, 'stores', uid, 'customers', c.id)));
    }
  });
  currentData.h1Records.forEach((h) => {
    if (wipeAll || demoH1Ids.has(h.id)) {
      ops.push((wb) => wb.delete(doc(db, 'stores', uid, 'h1Records', h.id)));
    }
  });
  currentData.stockists.forEach((s) => {
    if (wipeAll || demoStkIds.has(s.id)) {
      ops.push((wb) => wb.delete(doc(db, 'stores', uid, 'stockists', s.id)));
    }
  });
  if (wipeAll) {
    (currentData.sales ?? []).forEach((sale) => {
      const saleId = safeId(sale.invoiceNo, 'sale');
      ops.push((wb) => wb.delete(doc(db, 'stores', uid, 'sales', saleId)));
    });
    (currentData.salesReturns ?? []).forEach((ret) => {
      const retId = safeId(ret.id, 'cn');
      ops.push((wb) => wb.delete(doc(db, 'stores', uid, 'salesReturns', retId)));
    });
    (currentData.daybookEntries ?? []).forEach((entry) => {
      const id = safeId(entry.id, 'db');
      ops.push((wb) => wb.delete(doc(db, 'stores', uid, 'daybookEntries', id)));
    });
    (currentData.debitNotes ?? []).forEach((dn) => {
      const id = safeId(dn.id, 'dn');
      ops.push((wb) => wb.delete(doc(db, 'stores', uid, 'debitNotes', id)));
    });
    (currentData.purchaseOrders ?? []).forEach((po) => {
      const id = safeId(po.id, 'po');
      ops.push((wb) => wb.delete(doc(db, 'stores', uid, 'purchaseOrders', id)));
    });
  }

  ops.push((wb) =>
    wb.update(doc(db, 'stores', uid), {
      demoCleared: true,
      updatedAt: serverTimestamp(),
    })
  );

  await commitOpsInChunks(ops, `stores/${uid}`);
}

export async function cloudSaveMedicinesAndBatches(
  uid: string,
  newMedicines: Medicine[],
  newBatches: MedicineBatch[],
  createdStockists: StockistPayable[] = [],
  updatedStockists: StockistPayable[] = []
) {
  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
  newMedicines.forEach((m) => {
    const medId = safeId(m.id, 'med');
    ops.push((wb) => wb.set(doc(db, 'stores', uid, 'medicines', medId), toMedicinePayload(uid, { ...m, id: medId }, true)));
  });
  newBatches.forEach((b) => {
    const batId = safeId(b.id, 'bat');
    const medId = safeId(b.medicineId, 'med');
    ops.push((wb) =>
      wb.set(doc(db, 'stores', uid, 'batches', batId), toBatchPayload(uid, { ...b, id: batId, medicineId: medId }, true))
    );
  });
  createdStockists.forEach((s) => {
    const stkId = safeId(s.id, 'stk');
    ops.push((wb) => wb.set(doc(db, 'stores', uid, 'stockists', stkId), toStockistPayload(uid, { ...s, id: stkId })));
  });
  updatedStockists.forEach((s) => {
    ops.push((wb) =>
      wb.update(doc(db, 'stores', uid, 'stockists', s.id), {
        amount: nonNeg(s.amount),
        status: s.status,
        updatedAt: serverTimestamp(),
      })
    );
  });
  await commitOpsInChunks(ops, `stores/${uid}/batches`);
}

export async function cloudUpdateBatchAndRack(
  uid: string,
  batchId: string,
  medicineId: string,
  updates: {
    stripsInStock: number;
    looseTabsInStock: number;
    mrp: number;
    ptr: number;
    netRate: number;
    baseRate: number;
    doctorRate: number;
    expiry: string;
    expiryDate: string;
    rack: string;
    supplierName: string;
    purchaseInvoiceNo?: string;
    purchaseDate?: string;
  },
  currentRack?: string
) {
  const path = `stores/${uid}/batches/${batchId}`;
  try {
    const wb = writeBatch(db);
    const batchPatch: Record<string, unknown> = {
      stripsInStock: Math.max(0, updates.stripsInStock),
      looseTabsInStock: Math.max(0, updates.looseTabsInStock),
      mrp: nonNeg(updates.mrp),
      ptr: nonNeg(updates.ptr),
      netRate: nonNeg(updates.netRate),
      baseRate: nonNeg(updates.baseRate),
      doctorRate: nonNeg(updates.doctorRate),
      expiry: clampStr(updates.expiry, '12/27', 16),
      expiryDate: clampStr(updates.expiryDate, '2027-12-31', 32),
      supplierName: clampStr(updates.supplierName, 'Wholesale Stockist', 160),
      updatedAt: serverTimestamp(),
    };
    if (updates.purchaseInvoiceNo?.trim()) {
      batchPatch.purchaseInvoiceNo = clampStr(updates.purchaseInvoiceNo, '', 64);
    }
    if (updates.purchaseDate?.trim()) {
      batchPatch.purchaseDate = clampStr(updates.purchaseDate, '', 32);
    }
    wb.update(doc(db, 'stores', uid, 'batches', batchId), batchPatch);
    if (updates.rack.trim() && updates.rack.trim() !== currentRack) {
      wb.update(doc(db, 'stores', uid, 'medicines', medicineId), {
        rack: clampStr(updates.rack, 'A-01', 40),
        updatedAt: serverTimestamp(),
      });
    }
    await wb.commit();
  } catch (err) {
    handleCloudWriteError(err, OperationType.UPDATE, path);
  }
}

export async function cloudUpdateMedicineSalts(
  uid: string,
  updates: Array<{
    id: string;
    salt: string;
    saltGroupKey: string;
    manufacturer?: string;
    schedule?: ScheduleType;
    hsn?: string;
  }>
) {
  if (updates.length === 0) return;
  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = updates.map((u) => (wb) => {
    const patch: Record<string, unknown> = {
      salt: clampStr(u.salt, 'Standard Composition', 300),
      saltGroupKey: clampStr(u.saltGroupKey, 'generic-salt', 160),
      updatedAt: serverTimestamp(),
    };
    if (u.manufacturer && u.manufacturer.trim()) {
      patch.manufacturer = clampStr(u.manufacturer, 'Generic', 120);
    }
    if (u.schedule) {
      patch.schedule = validSchedule(u.schedule);
    }
    if (u.hsn && u.hsn.trim()) {
      patch.hsn = clampStr(u.hsn.trim(), '3004', 20);
    }
    wb.update(doc(db, 'stores', uid, 'medicines', safeId(u.id, 'med')), patch);
  });
  await commitOpsInChunks(ops, `stores/${uid}/medicines`);
}

export async function cloudDeleteBatch(uid: string, batchId: string) {
  const path = `stores/${uid}/batches/${batchId}`;
  try {
    await deleteDoc(doc(db, 'stores', uid, 'batches', batchId));
  } catch (err) {
    handleCloudWriteError(err, OperationType.DELETE, path);
  }
}

export async function cloudMarkBatchStatus(
  uid: string,
  batchId: string,
  status: 'clearance' | 'returned' | 'quarantined',
  existingClearancePct?: number
) {
  const path = `stores/${uid}/batches/${batchId}`;
  try {
    const payload: Record<string, unknown> = {
      status,
      updatedAt: serverTimestamp(),
    };
    if (status === 'clearance') {
      payload.clearanceDiscPct = 20;
    } else if (existingClearancePct !== undefined) {
      payload.clearanceDiscPct = nonNeg(existingClearancePct);
    }
    await updateDoc(doc(db, 'stores', uid, 'batches', batchId), payload);
  } catch (err) {
    handleCloudWriteError(err, OperationType.UPDATE, path);
  }
}

export async function cloudPostInvoice(
  uid: string,
  payload: {
    batchUpdates: Array<{ id: string; stripsInStock: number; looseTabsInStock: number }>;
    newH1Records: ScheduleH1Record[];
    newCustomer?: Customer;
    customerUpdate: {
      id: string;
      phone?: string;
      khataBalance: number;
      loyaltyPoints: number;
      lastVisit: string;
    };
    customerTx: Customer['transactions'][number];
    nextInvoiceCounter: number;
    saleEntry?: ShiftBillEntry;
  }
) {
  const path = `stores/${uid}`;
  const storeRef = doc(db, 'stores', uid);
  try {
    // Use atomic writeBatch instead of runTransaction so billing succeeds 0ms even offline
    const wb = writeBatch(db);
    payload.batchUpdates.forEach((b) => {
      wb.update(doc(db, 'stores', uid, 'batches', b.id), {
        stripsInStock: Math.max(0, b.stripsInStock),
        looseTabsInStock: Math.max(0, b.looseTabsInStock),
        updatedAt: serverTimestamp(),
      });
    });
    payload.newH1Records.forEach((r) => {
      wb.set(doc(db, 'stores', uid, 'h1Records', r.id), toH1Payload(uid, r));
    });
    if (payload.newCustomer) {
      wb.set(
        doc(db, 'stores', uid, 'customers', payload.newCustomer.id),
        toCustomerPayload(uid, payload.newCustomer, true)
      );
    } else {
      const custPatch: Record<string, unknown> = {
        khataBalance: nonNeg(payload.customerUpdate.khataBalance),
        loyaltyPoints: nonNeg(payload.customerUpdate.loyaltyPoints),
        lastVisit: clampStr(payload.customerUpdate.lastVisit, 'Today', 32),
        updatedAt: serverTimestamp(),
      };
      if (payload.customerUpdate.phone) {
        custPatch.phone = clampStr(payload.customerUpdate.phone, '', 24);
      }
      wb.update(doc(db, 'stores', uid, 'customers', payload.customerUpdate.id), custPatch);
    }
    wb.set(
      doc(db, 'stores', uid, 'customerTransactions', payload.customerTx.id),
      toCustomerTxPayload(uid, payload.customerUpdate.id, payload.customerTx)
    );
    if (payload.saleEntry) {
      const saleId = safeId(payload.saleEntry.invoiceNo, 'sale');
      wb.set(doc(db, 'stores', uid, 'sales', saleId), toSalePayload(uid, payload.saleEntry));
    }
    wb.update(storeRef, {
      invoiceCounter: Math.max(1, payload.nextInvoiceCounter),
      updatedAt: serverTimestamp(),
    });
    await wb.commit();
  } catch (err) {
    handleCloudWriteError(err, OperationType.WRITE, path);
  }
}

export async function cloudCreateSalesReturn(uid: string, ret: SalesReturnRecord) {
  if (!ret.items || ret.items.length === 0) return;
  const retId = safeId(ret.id, 'cn');
  const path = `stores/${uid}/salesReturns/${retId}`;
  try {
    await setDoc(doc(db, 'stores', uid, 'salesReturns', retId), toSalesReturnPayload(uid, { ...ret, id: retId }));
  } catch (err) {
    handleCloudWriteError(err, OperationType.CREATE, path);
  }
}

export async function cloudBackfillSales(uid: string, sales: ShiftBillEntry[]) {
  if (sales.length === 0) return;
  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
  sales.forEach((sale) => {
    const saleId = safeId(sale.invoiceNo, 'sale');
    ops.push((wb) => wb.set(doc(db, 'stores', uid, 'sales', saleId), toSalePayload(uid, sale)));
  });
  await commitOpsInChunks(ops, `stores/${uid}/sales`);
}

export async function cloudAddCustomer(uid: string, customer: Customer) {
  const path = `stores/${uid}/customers/${customer.id}`;
  try {
    await setDoc(doc(db, 'stores', uid, 'customers', customer.id), toCustomerPayload(uid, customer, true));
  } catch (err) {
    handleCloudWriteError(err, OperationType.CREATE, path);
  }
}

export async function cloudUpdateCustomerRateProfile(
  uid: string,
  customerId: string,
  profile: { defaultDiscPct: number; defaultBillTier: 'retail' | 'doctor'; rateNote: string }
) {
  const path = `stores/${uid}/customers/${customerId}`;
  try {
    await updateDoc(doc(db, 'stores', uid, 'customers', customerId), {
      defaultDiscPct: Math.min(100, Math.max(0, Number(profile.defaultDiscPct) || 0)),
      defaultBillTier: profile.defaultBillTier === 'doctor' ? 'doctor' : 'retail',
      rateNote: (profile.rateNote ?? '').trim().slice(0, 160),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleCloudWriteError(err, OperationType.UPDATE, path);
  }
}

export async function cloudAddStockist(uid: string, stockist: StockistPayable) {
  const stkId = safeId(stockist.id, 'stk');
  const path = `stores/${uid}/stockists/${stkId}`;
  try {
    await setDoc(
      doc(db, 'stores', uid, 'stockists', stkId),
      toStockistPayload(uid, { ...stockist, id: stkId })
    );
  } catch (err) {
    handleCloudWriteError(err, OperationType.CREATE, path);
  }
}

export async function cloudReceiveCustomerPayment(
  uid: string,
  customerId: string,
  nextBalance: number,
  tx: Customer['transactions'][number]
) {
  const path = `stores/${uid}/customers/${customerId}`;
  try {
    const wb = writeBatch(db);
    wb.update(doc(db, 'stores', uid, 'customers', customerId), {
      khataBalance: nonNeg(nextBalance),
      updatedAt: serverTimestamp(),
    });
    wb.set(
      doc(db, 'stores', uid, 'customerTransactions', tx.id),
      toCustomerTxPayload(uid, customerId, tx)
    );
    await wb.commit();
  } catch (err) {
    handleCloudWriteError(err, OperationType.WRITE, path);
  }
}

export async function cloudSettleStockist(
  uid: string,
  stockistId: string,
  nextPaidAmount: number,
  nextStatus: 'partial' | 'settled'
) {
  const path = `stores/${uid}/stockists/${stockistId}`;
  try {
    await updateDoc(doc(db, 'stores', uid, 'stockists', stockistId), {
      paidAmount: nonNeg(nextPaidAmount),
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleCloudWriteError(err, OperationType.UPDATE, path);
  }
}

export async function cloudUpdateStoreMeta(
  uid: string,
  updates: { storeName?: string; invoiceCounter?: number }
) {
  const path = `stores/${uid}`;
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (typeof updates.storeName === 'string' && updates.storeName.trim()) {
    payload.storeName = clampStr(updates.storeName, 'Gupta Medicals', 120);
  }
  if (typeof updates.invoiceCounter === 'number' && Number.isFinite(updates.invoiceCounter)) {
    payload.invoiceCounter = Math.max(1, Math.round(updates.invoiceCounter));
  }
  try {
    await updateDoc(doc(db, 'stores', uid), payload);
  } catch (err) {
    handleCloudWriteError(err, OperationType.UPDATE, path);
  }
}

export async function cloudAddDaybookEntry(uid: string, entry: DaybookEntry) {
  const id = safeId(entry.id, 'db');
  const path = `stores/${uid}/daybookEntries/${id}`;
  try {
    await setDoc(doc(db, 'stores', uid, 'daybookEntries', id), toDaybookPayload(uid, { ...entry, id }));
  } catch (err) {
    handleCloudWriteError(err, OperationType.CREATE, path);
  }
}

export async function cloudDeleteDaybookEntry(uid: string, entryId: string) {
  const id = safeId(entryId, 'db');
  const path = `stores/${uid}/daybookEntries/${id}`;
  try {
    await deleteDoc(doc(db, 'stores', uid, 'daybookEntries', id));
  } catch (err) {
    handleCloudWriteError(err, OperationType.DELETE, path);
  }
}

export async function cloudBackfillDaybookEntries(uid: string, entries: DaybookEntry[]) {
  if (entries.length === 0) return;
  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = entries.map((entry) => {
    const id = safeId(entry.id, 'db');
    return (wb) => wb.set(doc(db, 'stores', uid, 'daybookEntries', id), toDaybookPayload(uid, { ...entry, id }));
  });
  await commitOpsInChunks(ops, `stores/${uid}/daybookEntries`);
}

export async function cloudCreateDebitNote(
  uid: string,
  dn: DebitNoteRecord,
  batchUpdates: Array<{ id: string; stripsInStock: number }>,
  stockistUpdates: Array<{ id: string; amount: number; status: StockistPayable['status'] }>
) {
  if (!dn.items || dn.items.length === 0) return;
  const dnId = safeId(dn.id, 'dn');
  const path = `stores/${uid}/debitNotes/${dnId}`;
  try {
    const wb = writeBatch(db);
    wb.set(doc(db, 'stores', uid, 'debitNotes', dnId), toDebitNotePayload(uid, { ...dn, id: dnId }));
    batchUpdates.forEach((b) => {
      wb.update(doc(db, 'stores', uid, 'batches', b.id), {
        stripsInStock: Math.max(0, b.stripsInStock),
        looseTabsInStock: 0,
        updatedAt: serverTimestamp(),
      });
    });
    stockistUpdates.forEach((s) => {
      wb.update(doc(db, 'stores', uid, 'stockists', s.id), {
        amount: nonNeg(s.amount),
        status: s.status,
        updatedAt: serverTimestamp(),
      });
    });
    await wb.commit();
  } catch (err) {
    handleCloudWriteError(err, OperationType.WRITE, path);
  }
}

export async function cloudBackfillDebitNotes(uid: string, notes: DebitNoteRecord[]) {
  const valid = notes.filter((dn) => Array.isArray(dn.items) && dn.items.length > 0);
  if (valid.length === 0) return;
  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = valid.map((dn) => {
    const id = safeId(dn.id, 'dn');
    return (wb) => wb.set(doc(db, 'stores', uid, 'debitNotes', id), toDebitNotePayload(uid, { ...dn, id }));
  });
  await commitOpsInChunks(ops, `stores/${uid}/debitNotes`);
}

export async function cloudCreatePurchaseOrder(uid: string, po: PurchaseOrderRecord) {
  if (!po.items || po.items.length === 0) return;
  const poId = safeId(po.id, 'po');
  const path = `stores/${uid}/purchaseOrders/${poId}`;
  try {
    await setDoc(doc(db, 'stores', uid, 'purchaseOrders', poId), toPurchaseOrderPayload(uid, { ...po, id: poId }, true));
  } catch (err) {
    handleCloudWriteError(err, OperationType.CREATE, path);
  }
}

export async function cloudMarkPoSent(uid: string, poId: string) {
  const id = safeId(poId, 'po');
  const path = `stores/${uid}/purchaseOrders/${id}`;
  try {
    await updateDoc(doc(db, 'stores', uid, 'purchaseOrders', id), {
      status: 'sent',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleCloudWriteError(err, OperationType.UPDATE, path);
  }
}

export async function cloudBackfillPurchaseOrders(uid: string, orders: PurchaseOrderRecord[]) {
  const valid = orders.filter((po) => Array.isArray(po.items) && po.items.length > 0);
  if (valid.length === 0) return;
  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = valid.map((po) => {
    const id = safeId(po.id, 'po');
    return (wb) => wb.set(doc(db, 'stores', uid, 'purchaseOrders', id), toPurchaseOrderPayload(uid, { ...po, id }, true));
  });
  await commitOpsInChunks(ops, `stores/${uid}/purchaseOrders`);
}

async function getDocPreferCache(ref: ReturnType<typeof doc>) {
  try {
    return await getDocFromCache(ref);
  } catch {
    return await getDoc(ref);
  }
}

export async function cloudSaveStoreConfig(uid: string, cfg: StoreConfigDoc) {
  const ref = doc(db, 'stores', uid, 'storeConfig', 'main');
  const path = `stores/${uid}/storeConfig/main`;
  try {
    const existing = await getDocPreferCache(ref);
    if (!existing.exists()) {
      await setDoc(ref, toStoreConfigPayload(uid, cfg, true));
    } else {
      const payload = toStoreConfigPayload(uid, cfg, false);
      await updateDoc(ref, {
        openingCash: payload.openingCash,
        openingBank: payload.openingBank,
        minStockOverrides: payload.minStockOverrides,
        appSettings: payload.appSettings,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleCloudWriteError(err, OperationType.WRITE, path);
  }
}

export async function cloudRegisterDevice(uid: string, dev: ConnectedDeviceDoc) {
  const id = safeId(dev.id, 'dev');
  const ref = doc(db, 'stores', uid, 'devices', id);
  const path = `stores/${uid}/devices/${id}`;
  try {
    const existing = await getDocPreferCache(ref);
    if (!existing.exists()) {
      await setDoc(ref, toDevicePayload(uid, { ...dev, id }, true));
    } else {
      const payload = toDevicePayload(uid, { ...dev, id }, false);
      await updateDoc(ref, {
        deviceName: payload.deviceName,
        platform: payload.platform,
        browser: payload.browser,
        uiMode: payload.uiMode,
        lastSeenLabel: payload.lastSeenLabel,
        lastSeenMs: payload.lastSeenMs,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleCloudWriteError(err, OperationType.WRITE, path);
  }
}

export async function cloudRemoveDevice(uid: string, deviceId: string) {
  const id = safeId(deviceId, 'dev');
  const path = `stores/${uid}/devices/${id}`;
  try {
    await deleteDoc(doc(db, 'stores', uid, 'devices', id));
  } catch (err) {
    handleCloudWriteError(err, OperationType.DELETE, path);
  }
}

// === High-Entropy No-Gmail Staff Pairing Helpers ===

const PAIRING_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function normalizePairingCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 64);
}

export function formatPairingCode(raw: string): string {
  const clean = normalizePairingCode(raw);
  return clean.match(/.{1,4}/g)?.join('-') ?? clean;
}

export function generatePairingCode(length = 20): string {
  const safeLen = Math.max(16, Math.min(32, Math.round(length)));
  const bytes = new Uint8Array(safeLen);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < safeLen; i++) {
    out += PAIRING_ALPHABET[bytes[i] % PAIRING_ALPHABET.length];
  }
  return out;
}

export async function createStorePairingCode(
  ownerUid: string,
  storeName: string,
  label: string,
  expiryHours = 24
): Promise<StorePairingDoc> {
  const id = generatePairingCode(20);
  const clampedHours = Math.max(1, Math.min(24 * 30, Math.round(expiryHours)));
  const expiresAtMs = Date.now() + clampedHours * 60 * 60 * 1000;
  const cleanStoreName = clampStr(storeName, 'Pharmacy Store', 120);
  const cleanLabel = clampStr(label, 'Counter / Staff Phone', 80);
  const path = `storePairings/${id}`;
  try {
    await setDoc(doc(db, 'storePairings', id), {
      id,
      ownerId: ownerUid,
      storeName: cleanStoreName,
      label: cleanLabel,
      active: true,
      expiresAt: Timestamp.fromMillis(expiresAtMs),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      id,
      ownerId: ownerUid,
      storeName: cleanStoreName,
      label: cleanLabel,
      active: true,
      expiresAtMs,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export function subscribeToOwnerPairingsAndMembers(
  ownerUid: string,
  handlers: {
    onPairings: (items: StorePairingDoc[]) => void;
    onMembers: (items: StoreMemberDoc[]) => void;
  }
): Unsubscribe {
  const unsubPairings = onSnapshot(
    query(collection(db, 'storePairings'), where('ownerId', '==', ownerUid)),
    (snap) => {
      const now = Date.now();
      const items = snap.docs
        .map((d) => {
          const data = d.data();
          const exp = data.expiresAt as Timestamp | undefined;
          const expiresAtMs = exp && typeof exp.toMillis === 'function' ? exp.toMillis() : 0;
          return {
            id: String(data.id ?? d.id),
            ownerId: String(data.ownerId ?? ownerUid),
            storeName: String(data.storeName ?? 'Pharmacy Store'),
            label: String(data.label ?? 'Staff Device'),
            active: Boolean(data.active),
            expiresAtMs,
          } as StorePairingDoc;
        })
        .filter((p) => p.active && p.expiresAtMs > now)
        .sort((a, b) => b.expiresAtMs - a.expiresAtMs);
      handlers.onPairings(items);
    },
    (err) => {
      console.warn('[CloudSync] Pairing list error:', err);
    }
  );

  const unsubMembers = onSnapshot(
    query(collection(db, 'stores', ownerUid, 'members'), where('ownerId', '==', ownerUid)),
    (snap) => {
      const items = snap.docs
        .map((d) => {
          const data = d.data();
          const created = data.createdAt as Timestamp | undefined;
          const createdAtMs =
            created && typeof created.toMillis === 'function' ? created.toMillis() : 0;
          return {
            id: String(data.id ?? d.id),
            ownerId: String(data.ownerId ?? ownerUid),
            memberUid: String(data.memberUid ?? d.id),
            pairingId: String(data.pairingId ?? ''),
            deviceName: String(data.deviceName ?? 'Staff Phone'),
            role: 'staff' as const,
            active: Boolean(data.active),
            createdAtMs,
          } as StoreMemberDoc;
        })
        .filter((m) => m.active)
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      handlers.onMembers(items);
    },
    (err) => {
      console.warn('[CloudSync] Member list error:', err);
    }
  );

  return () => {
    unsubPairings();
    unsubMembers();
  };
}

export async function revokeStorePairing(pairingId: string): Promise<void> {
  const id = normalizePairingCode(pairingId);
  if (id.length < 16) return;
  const path = `storePairings/${id}`;
  try {
    await deleteDoc(doc(db, 'storePairings', id));
  } catch (err) {
    handleCloudWriteError(err, OperationType.DELETE, path);
  }
}

export async function revokeStoreMember(ownerUid: string, memberUid: string): Promise<void> {
  const id = safeId(memberUid, 'mem');
  const path = `stores/${ownerUid}/members/${id}`;
  try {
    await deleteDoc(doc(db, 'stores', ownerUid, 'members', id));
  } catch (err) {
    handleCloudWriteError(err, OperationType.DELETE, path);
  }
}

export async function disconnectPairedMember(storeId: string, memberUid: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'stores', safeId(storeId, 'store'), 'members', safeId(memberUid, 'mem')));
  } catch {
    // Ignore if owner already revoked this member
  }
}

export function subscribeToOwnMembership(
  storeId: string,
  memberUid: string,
  onRevoked: () => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'stores', storeId, 'members', memberUid),
    (snap) => {
      if (snap.metadata.fromCache) return;
      if (!snap.exists() || snap.data()?.active !== true) {
        onRevoked();
      }
    },
    (err) => {
      if (isPermissionFirestoreError(err)) {
        onRevoked();
      }
    }
  );
}

export class AnonymousAuthDisabledError extends Error {
  constructor() {
    super('ANONYMOUS_AUTH_DISABLED');
    this.name = 'AnonymousAuthDisabledError';
  }
}

export async function claimStorePairing(
  rawCode: string,
  deviceName: string
): Promise<ClaimPairingResult> {
  const pairingId = normalizePairingCode(rawCode);
  if (pairingId.length < 16) {
    throw new Error('Please enter the full 20-character Pairing Code (or open the full pairing link).');
  }

  let user = auth.currentUser;
  if (!user || !user.isAnonymous) {
    try {
      const cred = await signInAsPairedDevice();
      user = cred.user;
    } catch (err) {
      if (isAnonymousAuthDisabledError(err)) {
        throw new AnonymousAuthDisabledError();
      }
      throw new Error(
        err instanceof Error
          ? err.message
          : 'Could not start private staff session on this device.'
      );
    }
  }

  const memberUid = user.uid;
  const cleanDeviceName = clampStr(deviceName, 'Counter Phone', 80);

  let pairingSnap;
  try {
    pairingSnap = await getDocFromServer(doc(db, 'storePairings', pairingId));
  } catch (err) {
    if (isPermissionFirestoreError(err)) {
      throw new Error('Invalid, expired, or revoked pairing code. Ask the store owner for a fresh code.');
    }
    throw new Error(
      err instanceof Error ? err.message : 'Unable to verify pairing code. Check internet and try again.'
    );
  }

  if (!pairingSnap.exists()) {
    throw new Error('Pairing code not found or expired. Ask the store owner for a fresh code.');
  }

  const data = pairingSnap.data();
  const storeId = String(data.ownerId ?? '').trim();
  const storeName = clampStr(data.storeName, 'Pharmacy Store', 120);
  const exp = data.expiresAt as Timestamp | undefined;
  const expiresAtMs = exp && typeof exp.toMillis === 'function' ? exp.toMillis() : 0;

  if (!storeId || !data.active || (expiresAtMs > 0 && expiresAtMs <= Date.now())) {
    throw new Error('This pairing code has expired or been revoked.');
  }

  try {
    await setDoc(doc(db, 'stores', storeId, 'members', memberUid), {
      id: memberUid,
      ownerId: storeId,
      memberUid,
      pairingId,
      deviceName: cleanDeviceName,
      role: 'staff',
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (isPermissionFirestoreError(err)) {
      throw new Error('Pairing code is expired or revoked. Ask the store owner for a new code.');
    }
    throw new Error(err instanceof Error ? err.message : 'Could not link this phone to the store.');
  }

  return {
    storeId,
    pairingId,
    storeName,
    deviceName: cleanDeviceName,
    memberUid,
  };
}
