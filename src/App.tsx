import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User, onAuthStateChanged } from 'firebase/auth';
import { BottomNav } from './components/BottomNav';
import { CloudSyncModal } from './components/CloudSyncModal';
import { CreateLedgerModal } from './components/CreateLedgerModal';
import { Header } from './components/Header';
import { HomeDashboardView } from './components/HomeDashboardView';
import { LedgerSubTab, LedgerView, PurchasedNavState } from './components/LedgerView';
import { MobileAppHome } from './components/MobileAppHome';
import {
  AddMedicineModal,
  AlertsDrawerModal,
  BarcodeScannerModal,
  EditDoctorPatientModal,
  SaltAlternateModal,
  ThermalReceiptModal,
  UpiQrModal,
} from './components/Modals';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PosBillingView } from './components/PosBillingView';
import { PosQuickAddModal, PosQuickAddSeed, InstantPosAddPayload } from './components/PosQuickAddModal';
import { PrescriptionScannerModal } from './components/PrescriptionScannerModal';
import { QuickActionId, QuickFinderModal } from './components/QuickFinderModal';
import { MonthlyAnalyticsView } from './components/MonthlyAnalyticsView';
import { ReportsView } from './components/ReportsView';
import { SaleSuccessOverlay } from './components/SaleSuccessOverlay';
import { CreateSalesReturnPayload, SalesView } from './components/SalesView';
import { SettingsView } from './components/SettingsView';
import { ActivityLogView } from './components/ActivityLogView';
import { DrugSafetyView } from './components/DrugSafetyView';
import { ExpiryReturnsView } from './components/ExpiryReturnsView';
import { PriceMarginView } from './components/PriceMarginView';
import { StockAuditView } from './components/StockAuditView';
import { ExpiryWindowFilter, StockInventoryView } from './components/StockInventoryView';
import {
  ActivityLogEntry,
  appendActivityLog,
  loadActivityLog,
} from './utils/activityLog';
import {
  DRAFT_KEYS,
  clearDraft,
  clearFlag,
  hasFlag,
  loadDraft,
  saveDraft,
  setFlag,
  usePageHideFlush,
} from './utils/draftStorage';
import {
  consumeBackPopEvent,
  triggerTopBackInterceptor,
  useBackInterceptor,
} from './utils/backNavigation';
import {
  INITIAL_BATCHES,
  INITIAL_CART,
  INITIAL_CUSTOMERS,
  INITIAL_DOCTORS,
  INITIAL_H1_REGISTER,
  INITIAL_MEDICINES,
  INITIAL_STOCKIST_PAYABLES,
} from './data/mockPharmacyData';
import { auth, forceReconnectAndFlushCloud, signInWithGoogle, signOutAccount } from './firebase';
import {
  CloudSyncStateInfo,
  ConnectedDeviceDoc,
  CustomerTxDoc,
  StoreConfigDoc,
  clearDemoDataInCloud,
  cloudAddCustomer,
  cloudAddDaybookEntry,
  cloudAddStockist,
  cloudBackfillDaybookEntries,
  cloudBackfillDebitNotes,
  StoreMemberDoc,
  StorePairingDoc,
  claimStorePairing,
  cloudBackfillPurchaseOrders,
  cloudBackfillSales,
  cloudCreateDebitNote,
  cloudCreatePurchaseOrder,
  cloudCreateSalesReturn,
  cloudDeleteBatch,
  cloudDeleteDaybookEntry,
  cloudMarkBatchStatus,
  cloudPostInvoice,
  cloudReceiveCustomerPayment,
  cloudRegisterDevice,
  cloudRemoveDevice,
  cloudSaveMedicinesAndBatches,
  cloudSaveStoreConfig,
  cloudSettleStockist,
  cloudUpdateBatchAndRack,
  cloudUpdateCustomerRateProfile,
  cloudUpdateMedicineSalts,
  cloudUpdateStoreMeta,
  createStorePairingCode,
  disconnectPairedMember,
  initializeCloudStore,
  revokeStoreMember,
  revokeStorePairing,
  subscribeToCloudStore,
  subscribeToOwnerPairingsAndMembers,
  subscribeToOwnMembership,
} from './services/pharmacyCloud';
import {
  PairedStoreSession,
  loadActiveSessionHint,
  loadCloudMirror,
  loadPairedStoreSession,
  saveActiveSessionHint,
  saveCloudMirror,
  savePairedStoreSession,
} from './utils/cloudLocalCache';
import { detectDeviceProfile, getOrCreateDeviceId } from './utils/deviceProfile';
import {
  MargAccountGroup,
  MargLedgerProfile,
  saveLedgerProfile,
} from './utils/ledgerProfiles';
import { buildSaltGroupKey, isMissingOrPlaceholderSalt } from './utils/saltLookup';
import { CustomerMedicineMemory } from './utils/customerRates';
import {
  loadLooseZeroStrDefault,
  pickBestBatchForFastAdd,
  saveLooseZeroStrDefault,
} from './utils/fastMedicines';
import { ComboBillItemSelection, ComboQuickBillModal } from './components/ComboQuickBillModal';
import {
  playAddItemPopSound,
  playSaleSuccessSound,
  triggerSuccessHaptic,
  triggerTapHaptic,
} from './utils/soundEffects';
import {
  buildWhatsAppInvoicePayload,
  extractIndianMobile10,
  formatWhatsAppDigits,
} from './utils/whatsappInvoice';
import { parseGs1PharmaBarcode, syncBatchesIntoMemory } from './utils/batchMemory';
import {
  AppSettings,
  BillDiscountConfig,
  BillTier,
  CartLineItem,
  Customer,
  DaybookEntry,
  DebitNoteItem,
  DebitNoteRecord,
  HeldBill,
  InvoiceRecord,
  Medicine,
  MedicineBatch,
  PurchaseOrderItem,
  PurchaseOrderRecord,
  SaleMode,
  SalesReturnRecord,
  ScheduleH1Record,
  ScheduleType,
  SettingsSectionId,
  ShiftBillEntry,
  SoldItemEntry,
  StockistPayable,
  TabId,
  TenderChannel,
} from './types/pharmacy';
import {
  computeBillSummary,
  computeLineMetrics,
  formatINR,
  getBatchCostPerPack,
  getDaysToExpiry,
  round2,
} from './utils/billing';
import {
  DEFAULT_APP_SETTINGS,
  formatDocSequence,
  loadAppSettings,
  saveAppSettings,
} from './utils/settings';

const WALKIN_CUSTOMER_ID = 'cust-walkin';
const NONE_DOCTOR_ID = 'doc-none';
const LOCAL_STORAGE_KEY = 'marg_pharma_local_v1';
const DAILY_SALES_STORAGE_KEY = 'marg_pharma_daily_sales_v1';
const MARGBOOKS_EXTRAS_KEY = 'marg_pharma_margbooks_extras_v1';
const OTC_MIGRATION_KEY_PREFIX = 'marg_otc_default_migrated_v1_';
const UI_MODE_STORAGE_KEY = 'marg_ui_mode_v1';

type UiMode = 'auto' | 'mobile' | 'desktop';

function getInitialUiMode(): UiMode {
  try {
    if (typeof window !== 'undefined') {
      const param = new URLSearchParams(window.location.search).get('mode');
      if (param === 'mobile' || param === 'desktop' || param === 'auto') {
        localStorage.setItem(UI_MODE_STORAGE_KEY, param);
        return param;
      }
    }
    const stored = localStorage.getItem(UI_MODE_STORAGE_KEY);
    if (stored === 'mobile' || stored === 'desktop' || stored === 'auto') {
      return stored;
    }
  } catch {
    // ignore storage/url errors
  }
  return 'auto';
}

interface MargbooksExtrasState {
  salesReturns: SalesReturnRecord[];
  debitNotes: DebitNoteRecord[];
  purchaseOrders: PurchaseOrderRecord[];
  daybookEntries: DaybookEntry[];
  openingCash: number;
  openingBank: number;
  minStockOverrides: Record<string, number>;
}

function loadMargbooksExtras(): MargbooksExtrasState {
  try {
    const raw = localStorage.getItem(MARGBOOKS_EXTRAS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<MargbooksExtrasState>;
      return {
        salesReturns: Array.isArray(parsed.salesReturns) ? parsed.salesReturns : [],
        debitNotes: Array.isArray(parsed.debitNotes) ? parsed.debitNotes : [],
        purchaseOrders: Array.isArray(parsed.purchaseOrders) ? parsed.purchaseOrders : [],
        daybookEntries: Array.isArray(parsed.daybookEntries) ? parsed.daybookEntries : [],
        openingCash: typeof parsed.openingCash === 'number' ? parsed.openingCash : 2000,
        openingBank: typeof parsed.openingBank === 'number' ? parsed.openingBank : 0,
        minStockOverrides:
          parsed.minStockOverrides && typeof parsed.minStockOverrides === 'object'
            ? parsed.minStockOverrides
            : {},
      };
    }
  } catch {
    // ignore corrupted localStorage
  }
  return {
    salesReturns: [],
    debitNotes: [],
    purchaseOrders: [],
    daybookEntries: [],
    openingCash: 2000,
    openingBank: 0,
    minStockOverrides: {},
  };
}

function getLocalDateKey(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function loadAllShiftSales(): ShiftBillEntry[] {
  try {
    const raw = localStorage.getItem(DAILY_SALES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ShiftBillEntry =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof item.dateKey === 'string' &&
        item.dateKey.trim().length > 0 &&
        typeof item.invoiceNo === 'string' &&
        item.invoiceNo.trim().length > 0 &&
        (item.shift === 'Counter 01' || item.shift === 'Counter 02') &&
        typeof item.netRevenue === 'number'
    );
  } catch {
    return [];
  }
}

const DEMO_CUSTOMER_TX_IDS = new Set(
  INITIAL_CUSTOMERS.flatMap((c) => c.transactions.map((t) => t.id))
);

const MONTH_NAME_MAP: Record<string, string> = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
};

function txDateToDateKey(dateStr: string): string {
  const trimmed = (dateStr ?? '').trim();
  if (!trimmed || trimmed.toLowerCase() === 'today') {
    return getLocalDateKey();
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  const parts = trimmed.split(/[\s\-/]+/);
  if (parts.length === 3) {
    const day = parts[0].padStart(2, '0');
    const monthToken = MONTH_NAME_MAP[parts[1].slice(0, 3).toLowerCase()];
    const year = parts[2].length === 2 ? `20${parts[2]}` : parts[2];
    if (monthToken && /^\d{2}$/.test(day) && /^\d{4}$/.test(year)) {
      return `${year}-${monthToken}-${day}`;
    }
  }
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    return getLocalDateKey(parsed);
  }
  return getLocalDateKey();
}

const WALKIN_FALLBACK: Customer =
  INITIAL_CUSTOMERS.find((c) => c.id === WALKIN_CUSTOMER_ID) ?? {
    id: WALKIN_CUSTOMER_ID,
    name: 'Walk-in Cash Customer',
    phone: '00000-00000',
    khataBalance: 0,
    creditLimit: 0,
    loyaltyPoints: 0,
    lastVisit: 'Today',
    transactions: [],
  };

interface LocalPersistedState {
  medicines: Medicine[];
  batches: MedicineBatch[];
  customers: Customer[];
  h1Records: ScheduleH1Record[];
  stockists: StockistPayable[];
  invoiceCounter: number;
}

function loadInitialLocalState(): LocalPersistedState {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalPersistedState>;
      if (
        Array.isArray(parsed.medicines) &&
        Array.isArray(parsed.batches) &&
        Array.isArray(parsed.customers)
      ) {
        let localMedicines = parsed.medicines;
        try {
          const localMigKey = `${OTC_MIGRATION_KEY_PREFIX}local`;
          if (localStorage.getItem(localMigKey) !== '1') {
            localMedicines = parsed.medicines.map((m) =>
              m.schedule === 'OTC' ? m : { ...m, schedule: 'OTC' as const }
            );
            localStorage.setItem(localMigKey, '1');
          }
        } catch {
          // ignore storage quota errors
        }
        return {
          medicines: localMedicines,
          batches: parsed.batches,
          customers:
            parsed.customers.length > 0 ? parsed.customers : [WALKIN_FALLBACK],
          h1Records: Array.isArray(parsed.h1Records) ? parsed.h1Records : [],
          stockists: Array.isArray(parsed.stockists) ? parsed.stockists : [],
          invoiceCounter:
            typeof parsed.invoiceCounter === 'number' ? parsed.invoiceCounter : 9842,
        };
      }
    }
  } catch {
    // ignore corrupted localStorage and use defaults
  }
  return {
    medicines: INITIAL_MEDICINES,
    batches: INITIAL_BATCHES,
    customers: INITIAL_CUSTOMERS,
    h1Records: INITIAL_H1_REGISTER,
    stockists: INITIAL_STOCKIST_PAYABLES,
    invoiceCounter: 9842,
  };
}

interface NavSnapshot {
  tab: TabId;
  stockViewMode: 'cards' | 'profit' | 'shortbook';
  salesSubTab: 'billing' | 'sales' | 'returns';
  reportsSubTab: 'gst' | 'daybook';
  ledgerSubTab: LedgerSubTab;
  settingsSection: SettingsSectionId | null;
  purchasedNav: PurchasedNavState;
}

const DEFAULT_NAV_SNAPSHOT: NavSnapshot = {
  tab: 'home',
  stockViewMode: 'cards',
  salesSubTab: 'billing',
  reportsSubTab: 'gst',
  ledgerSubTab: 'khata',
  settingsSection: null,
  purchasedNav: {
    purchasedTab: 'purchase-entry',
    selectedDistributorKey: null,
    selectedBillKey: null,
    distViewMode: 'bills',
    selectedDateIso: '',
  },
};

function isSameNavSnapshot(a: NavSnapshot, b: NavSnapshot): boolean {
  return (
    a.tab === b.tab &&
    a.stockViewMode === b.stockViewMode &&
    a.salesSubTab === b.salesSubTab &&
    a.reportsSubTab === b.reportsSubTab &&
    a.ledgerSubTab === b.ledgerSubTab &&
    a.settingsSection === b.settingsSection &&
    a.purchasedNav.purchasedTab === b.purchasedNav.purchasedTab &&
    a.purchasedNav.selectedDistributorKey === b.purchasedNav.selectedDistributorKey &&
    a.purchasedNav.selectedBillKey === b.purchasedNav.selectedBillKey &&
    a.purchasedNav.distViewMode === b.purchasedNav.distViewMode &&
    (a.purchasedNav.selectedDateIso ?? '') === (b.purchasedNav.selectedDateIso ?? '')
  );
}

const VALID_TAB_IDS = new Set<TabId>([
  'home',
  'pos-billing',
  'medicine-and-stock',
  'sales',
  'doctor-and-party-ledger',
  'purchased',
  'reports',
  'monthly-analytics',
  'expiry-returns',
  'stock-audit',
  'drug-safety',
  'price-alerts',
  'activity-log',
  'settings',
]);

function sanitizeNavSnapshot(raw: Partial<NavSnapshot> | null | undefined): NavSnapshot | null {
  if (!raw || !raw.tab || !VALID_TAB_IDS.has(raw.tab as TabId)) {
    return null;
  }
  return {
    tab: raw.tab as TabId,
    stockViewMode:
      raw.stockViewMode === 'profit' || raw.stockViewMode === 'shortbook'
        ? raw.stockViewMode
        : 'cards',
    salesSubTab:
      raw.salesSubTab === 'sales' || raw.salesSubTab === 'returns'
        ? raw.salesSubTab
        : 'billing',
    reportsSubTab: raw.reportsSubTab === 'daybook' ? 'daybook' : 'gst',
    ledgerSubTab:
      raw.ledgerSubTab === 'h1-register' ||
      raw.ledgerSubTab === 'stockists' ||
      raw.ledgerSubTab === 'daily-sales'
        ? raw.ledgerSubTab
        : 'khata',
    settingsSection: raw.settingsSection ?? null,
    purchasedNav:
      raw.purchasedNav && typeof raw.purchasedNav === 'object'
        ? {
            purchasedTab:
              raw.purchasedNav.purchasedTab === 'distributors' ||
              raw.purchasedNav.purchasedTab === 'all-bills' ||
              raw.purchasedNav.purchasedTab === 'debit-notes'
                ? raw.purchasedNav.purchasedTab
                : 'purchase-entry',
            selectedDistributorKey: raw.purchasedNav.selectedDistributorKey ?? null,
            selectedBillKey: raw.purchasedNav.selectedBillKey ?? null,
            distViewMode: raw.purchasedNav.distViewMode === 'products' ? 'products' : 'bills',
            selectedDateIso: raw.purchasedNav.selectedDateIso ?? '',
          }
        : DEFAULT_NAV_SNAPSHOT.purchasedNav,
  };
}

interface PersistedNavState {
  history?: Partial<NavSnapshot>[];
  index?: number;
}

function loadInitialNavState(): { history: NavSnapshot[]; index: number } {
  const saved = loadDraft<PersistedNavState & Partial<NavSnapshot>>(DRAFT_KEYS.LAST_NAV);
  if (!saved) {
    return { history: [DEFAULT_NAV_SNAPSHOT], index: 0 };
  }
  if (Array.isArray(saved.history) && saved.history.length > 0) {
    const cleaned = saved.history
      .map((item) => sanitizeNavSnapshot(item))
      .filter((item): item is NavSnapshot => Boolean(item));
    if (cleaned.length > 0) {
      const clampedIdx = Math.max(
        0,
        Math.min(cleaned.length - 1, typeof saved.index === 'number' ? saved.index : cleaned.length - 1)
      );
      return { history: cleaned, index: clampedIdx };
    }
  }
  const single = sanitizeNavSnapshot(saved);
  if (single) {
    return { history: [single], index: 0 };
  }
  return { history: [DEFAULT_NAV_SNAPSHOT], index: 0 };
}

interface PosDraftPayload {
  cart?: CartLineItem[];
  heldBills?: HeldBill[];
  selectedCustomerId?: string;
  quickPhone?: string;
  saleMode?: SaleMode;
  tenderChannel?: TenderChannel;
  billDiscount?: BillDiscountConfig;
}

export default function App() {
  const initialSessionHint = useMemo(() => loadActiveSessionHint(), []);
  const initialCloudMirror = useMemo(
    () => (initialSessionHint?.uid ? loadCloudMirror(initialSessionHint.uid) : null),
    [initialSessionHint]
  );
  const initialLocal = useMemo(() => loadInitialLocalState(), []);
  const initialExtras = useMemo(() => loadMargbooksExtras(), []);
  const initialSettings = useMemo(() => loadAppSettings(), []);
  const initialNavState = useMemo(() => loadInitialNavState(), []);
  const initialPosDraft = useMemo(() => loadDraft<PosDraftPayload>(DRAFT_KEYS.POS_DRAFT), []);

  const [appSettings, setAppSettings] = useState<AppSettings>(initialSettings);
  const [receiptOverride, setReceiptOverride] = useState<{
    format: 'thermal' | null;
    autoPrintNonce: number;
  }>({ format: null, autoPrintNonce: 0 });

  const [navHistory, setNavHistory] = useState<NavSnapshot[]>(initialNavState.history);
  const [navIndex, setNavIndex] = useState(initialNavState.index);
  const [closeModalNonce, setCloseModalNonce] = useState(0);
  const navStateRef = useRef<{ history: NavSnapshot[]; index: number }>({
    history: initialNavState.history,
    index: initialNavState.index,
  });
  const ignoreNextPopCountRef = useRef(0);
  const historySeededRef = useRef(false);

  if (!historySeededRef.current && typeof window !== 'undefined') {
    historySeededRef.current = true;
    try {
      const curState = window.history.state;
      const hasValidIdx = curState && typeof curState.margNavIndex === 'number';
      if (!hasValidIdx) {
        const { history, index } = navStateRef.current;
        if (index > 0) {
          window.history.replaceState({ margNavIndex: 0 }, '');
          for (let i = 1; i <= index; i += 1) {
            window.history.pushState({ margNavIndex: i }, '');
          }
        } else if (history[0]?.tab && history[0].tab !== 'home') {
          window.history.replaceState({ margNavIndex: -1 }, '');
          window.history.pushState({ margNavIndex: 0 }, '');
        } else {
          window.history.replaceState({ margNavIndex: 0 }, '');
        }
      }
    } catch {
      // ignore in restricted environments
    }
  }

  const currentNav = navHistory[navIndex] ?? DEFAULT_NAV_SNAPSHOT;
  const activeTab = currentNav.tab;

  // Keep short navigation stack saved so phone lock/reload preserves exact Back history
  const persistNavStateNow = useCallback(() => {
    const { history, index } = navStateRef.current;
    const maxLen = 12;
    const sliceStart = Math.max(0, history.length - maxLen);
    const trimmed = history.slice(sliceStart);
    const adjustedIndex = Math.max(0, Math.min(trimmed.length - 1, index - sliceStart));
    saveDraft<PersistedNavState>(DRAFT_KEYS.LAST_NAV, {
      history: trimmed,
      index: adjustedIndex,
    });
  }, []);

  useEffect(() => {
    navStateRef.current = { history: navHistory, index: navIndex };
    persistNavStateNow();
  }, [navHistory, navIndex, persistNavStateNow]);
  usePageHideFlush(persistNavStateNow, true);

  const [medicines, setMedicines] = useState<Medicine[]>(
    () => initialCloudMirror?.medicines ?? initialLocal.medicines
  );
  const [batches, setBatches] = useState<MedicineBatch[]>(
    () => initialCloudMirror?.batches ?? initialLocal.batches
  );
  const [customers, setCustomers] = useState<Customer[]>(
    () =>
      initialCloudMirror?.customers && initialCloudMirror.customers.length > 0
        ? initialCloudMirror.customers
        : initialLocal.customers
  );
  const [doctors] = useState(INITIAL_DOCTORS);
  const [h1Records, setH1Records] = useState<ScheduleH1Record[]>(
    () => initialCloudMirror?.h1Records ?? initialLocal.h1Records
  );
  const [stockists, setStockists] = useState<StockistPayable[]>(
    () => initialCloudMirror?.stockists ?? initialLocal.stockists
  );
  const [invoiceCounter, setInvoiceCounter] = useState(
    () => initialCloudMirror?.invoiceCounter ?? initialLocal.invoiceCounter
  );
  const [dailySalesLog, setDailySalesLog] = useState<ShiftBillEntry[]>(
    () => initialCloudMirror?.dailySalesLog ?? loadAllShiftSales()
  );
  const skipCloudSalesBackfillRef = useRef(false);

  const [salesReturns, setSalesReturns] = useState<SalesReturnRecord[]>(
    () => initialCloudMirror?.salesReturns ?? initialExtras.salesReturns
  );
  const [debitNotes, setDebitNotes] = useState<DebitNoteRecord[]>(
    () => initialCloudMirror?.debitNotes ?? initialExtras.debitNotes
  );
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrderRecord[]>(
    () => initialCloudMirror?.purchaseOrders ?? initialExtras.purchaseOrders
  );
  const [daybookEntries, setDaybookEntries] = useState<DaybookEntry[]>(
    () => initialCloudMirror?.daybookEntries ?? initialExtras.daybookEntries
  );
  const [openingCash, setOpeningCash] = useState<number>(
    () => initialCloudMirror?.openingCash ?? initialExtras.openingCash
  );
  const [openingBank, setOpeningBank] = useState<number>(
    () => initialCloudMirror?.openingBank ?? initialExtras.openingBank
  );
  const [minStockOverrides, setMinStockOverrides] = useState<Record<string, number>>(
    () => initialCloudMirror?.minStockOverrides ?? initialExtras.minStockOverrides
  );

  // UI Mode & Responsive App Frame (Desktop MargBook vs Dedicated Mobile App)
  const [uiMode, setUiMode] = useState<UiMode>(() => getInitialUiMode());
  const [isNarrowViewport, setIsNarrowViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setIsNarrowViewport(window.innerWidth < 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const isMobileApp = uiMode === 'mobile' || (uiMode === 'auto' && isNarrowViewport);

  // Firebase Auth & Cloud Sync state
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [pairedSession, setPairedSession] = useState<PairedStoreSession | null>(() =>
    loadPairedStoreSession()
  );
  const [pairings, setPairings] = useState<StorePairingDoc[]>([]);
  const [pairedMembers, setPairedMembers] = useState<StoreMemberDoc[]>([]);
  const [urlPairCode, setUrlPairCode] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    try {
      const p = new URLSearchParams(window.location.search).get('pair') ?? '';
      return p.trim().toUpperCase();
    } catch {
      return '';
    }
  });
  const [cloudStoreExists, setCloudStoreExists] = useState<boolean | null>(
    () => (initialSessionHint?.storeExists ? true : null)
  );
  const [cloudLoading, setCloudLoading] = useState(false);
  const [cloudSyncState, setCloudSyncState] = useState<CloudSyncStateInfo>(() => ({
    status: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'syncing',
    pendingWrites: false,
    fromCache: true,
  }));
  const [syncReconnectNonce, setSyncReconnectNonce] = useState(0);
  const [cloudMedicinesLoadedUid, setCloudMedicinesLoadedUid] = useState<string | null>(null);
  const [cloudCustomersLoadedUid, setCloudCustomersLoadedUid] = useState<string | null>(null);
  const [cloudModalOpen, setCloudModalOpen] = useState(() => {
    if (typeof window === 'undefined') return false;
    try {
      const p = new URLSearchParams(window.location.search).get('pair') ?? '';
      return p.replace(/[^A-Za-z0-9]/g, '').length >= 16;
    } catch {
      return false;
    }
  });
  const [cloudRawCustomers, setCloudRawCustomers] = useState<Omit<Customer, 'transactions'>[]>([]);
  const [cloudCustomerTxs, setCloudCustomerTxs] = useState<CustomerTxDoc[]>([]);
  const [connectedDevices, setConnectedDevices] = useState<ConnectedDeviceDoc[]>([]);
  const currentDeviceId = useMemo(() => getOrCreateDeviceId(), []);
  const storeConfigHydratedRef = useRef(false);
  const lastCloudStoreConfigJsonRef = useRef('');
  const hydratedForUidRef = useRef<string | null>(
    initialCloudMirror ? initialCloudMirror.uid : null
  );
  const explicitSignOutRef = useRef(false);

  const [cart, setCart] = useState<CartLineItem[]>(() => {
    const bootBatches = initialCloudMirror?.batches ?? initialLocal.batches;
    const validBatches = new Set(bootBatches.map((b) => b.id));
    if (initialPosDraft && Array.isArray(initialPosDraft.cart) && initialPosDraft.cart.length > 0) {
      return initialPosDraft.cart.filter((item) => validBatches.has(item.batchId));
    }
    if (initialCloudMirror) return [];
    return INITIAL_CART.filter((item) => validBatches.has(item.batchId));
  });
  const [selectedCustomerId, setSelectedCustomerId] = useState(() => {
    const bootCustomers =
      initialCloudMirror?.customers && initialCloudMirror.customers.length > 0
        ? initialCloudMirror.customers
        : initialLocal.customers;
    if (
      initialPosDraft?.selectedCustomerId &&
      bootCustomers.some((c) => c.id === initialPosDraft.selectedCustomerId)
    ) {
      return initialPosDraft.selectedCustomerId;
    }
    return (
      bootCustomers.find((c) => c.id === WALKIN_CUSTOMER_ID)?.id ??
      bootCustomers[0]?.id ??
      WALKIN_CUSTOMER_ID
    );
  });
  const [quickPhone, setQuickPhone] = useState(() => initialPosDraft?.quickPhone ?? '');
  const [selectedDoctorId, setSelectedDoctorId] = useState(NONE_DOCTOR_ID);
  const [saleMode, setSaleMode] = useState<SaleMode>(
    () =>
      initialPosDraft?.saleMode ??
      (initialSettings.sales.defaultPaymentMode === 'khata' ? 'credit' : 'cash')
  );
  const [billTier, setBillTier] = useState<BillTier>(initialSettings.sales.defaultBillTier);
  const [tenderChannel, setTenderChannel] = useState<TenderChannel>(
    () => initialPosDraft?.tenderChannel ?? initialSettings.sales.defaultPaymentMode
  );
  const [billDiscount, setBillDiscount] = useState<BillDiscountConfig>(
    () =>
      initialPosDraft?.billDiscount ?? {
        mode: 'pct',
        value: initialSettings.sales.defaultBillDiscountPct,
      }
  );
  const [heldBills, setHeldBills] = useState<HeldBill[]>(() =>
    Array.isArray(initialPosDraft?.heldBills) ? initialPosDraft!.heldBills : []
  );

  // Persist POS billing draft & held bills across phone locks and reloads
  const persistPosDraftNow = useCallback(() => {
    if (cart.length === 0 && heldBills.length === 0 && !quickPhone.trim()) {
      clearDraft(DRAFT_KEYS.POS_DRAFT);
      return;
    }
    saveDraft<PosDraftPayload>(DRAFT_KEYS.POS_DRAFT, {
      cart,
      heldBills,
      selectedCustomerId,
      quickPhone,
      saleMode,
      tenderChannel,
      billDiscount,
    });
  }, [cart, heldBills, selectedCustomerId, quickPhone, saleMode, tenderChannel, billDiscount]);

  useEffect(() => {
    persistPosDraftNow();
  }, [persistPosDraftNow]);

  usePageHideFlush(persistPosDraftNow, true);

  // Modal states
  const [addMedOpen, setAddMedOpen] = useState(false);
  const [addMedInitialQuery, setAddMedInitialQuery] = useState('');
  const [posQuickAddOpen, setPosQuickAddOpen] = useState(false);
  const [posQuickAddSeed, setPosQuickAddSeed] = useState<PosQuickAddSeed | null>(null);
  const [saltAltOpen, setSaltAltOpen] = useState(false);
  const [saltAltMedId, setSaltAltMedId] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [rxScannerOpen, setRxScannerOpen] = useState<boolean>(() =>
    hasFlag(DRAFT_KEYS.RX_SCANNER_OPEN)
  );
  useEffect(() => {
    if (rxScannerOpen) {
      setFlag(DRAFT_KEYS.RX_SCANNER_OPEN);
    }
  }, [rxScannerOpen]);
  const [editDocPatientOpen, setEditDocPatientOpen] = useState(false);
  const [createLedgerOpen, setCreateLedgerOpen] = useState(false);
  const [createLedgerOpts, setCreateLedgerOpts] = useState<{
    group: MargAccountGroup;
    customerId: string | null;
    supplierName: string | null;
    selectOnSaveInPos: boolean;
  }>({
    group: 'SUNDRY DEBTORS',
    customerId: null,
    supplierName: null,
    selectOnSaveInPos: false,
  });
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [upiQrOpen, setUpiQrOpen] = useState(false);
  const [quickFinderOpen, setQuickFinderOpen] = useState(false);
  const [openCashTallyNonce, setOpenCashTallyNonce] = useState(0);
  const [saleSuccessSplash, setSaleSuccessSplash] = useState<{
    invoice: InvoiceRecord;
    autoOpenBill: boolean;
  } | null>(null);
  const [completedInvoice, setCompletedInvoice] = useState<InvoiceRecord | null>(null);
  const [completedInvoiceJustSold, setCompletedInvoiceJustSold] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [stockExpiryPreset, setStockExpiryPreset] = useState<{
    window: ExpiryWindowFilter;
    nonce: number;
  } | null>(null);

  const [focusedCartLineId, setFocusedCartLineId] = useState<string | null>(null);
  const [focusLineRequest, setFocusLineRequest] = useState<{
    lineId: string;
    nonce: number;
    field?: 'strips' | 'loose';
  } | null>(null);
  const [looseZeroStrDefault, setLooseZeroStrDefault] = useState<boolean>(() =>
    loadLooseZeroStrDefault(null)
  );
  const [comboModalGroupId, setComboModalGroupId] = useState<string | null>(null);
  const [focusFieldRequest, setFocusFieldRequest] = useState<{
    field: 'bill-discount' | 'cash-given';
    nonce: number;
  } | null>(null);
  const edgeSwipeRef = useRef<{ x: number; y: number } | null>(null);
  const cartRef = useRef<CartLineItem[]>(cart);
  useEffect(() => {
    cartRef.current = cart;
  }, [cart]);

  const isPairedStaff = Boolean(
    authUser?.isAnonymous && pairedSession && pairedSession.memberUid === authUser.uid
  );
  const isOwnerSignedIn = Boolean(authUser && !authUser.isAnonymous);
  const activeStoreId = isPairedStaff
    ? pairedSession!.storeId
    : isOwnerSignedIn
    ? authUser!.uid
    : null;
  const isCloudSynced = Boolean(activeStoreId && cloudStoreExists === true);

  const [activityLog, setActivityLog] = useState<ActivityLogEntry[]>(() =>
    loadActivityLog(activeStoreId)
  );
  useEffect(() => {
    setActivityLog(loadActivityLog(activeStoreId));
  }, [activeStoreId]);

  const recordActivity = useCallback(
    (entry: Omit<ActivityLogEntry, 'id' | 'ts' | 'dateLabel' | 'timeLabel'>) => {
      const updated = appendActivityLog(entry, activeStoreId);
      setActivityLog(updated);
    },
    [activeStoreId]
  );

  const currentActorName = isPairedStaff
    ? pairedSession?.deviceName || 'Staff Device'
    : appSettings.account.counter01Operator?.trim() || 'Owner';

  const pushNavSnapshot = useCallback(
    (updater: NavSnapshot | ((cur: NavSnapshot) => NavSnapshot)) => {
      const { history, index } = navStateRef.current;
      const current = history[index] ?? DEFAULT_NAV_SNAPSHOT;
      const next = typeof updater === 'function' ? updater(current) : updater;
      if (isSameNavSnapshot(current, next)) return;

      const nextHistory = [...history.slice(0, index + 1), next];
      const nextIndex = nextHistory.length - 1;
      navStateRef.current = { history: nextHistory, index: nextIndex };
      setNavHistory(nextHistory);
      setNavIndex(nextIndex);

      try {
        window.history.pushState({ margNavIndex: nextIndex }, '');
      } catch {
        // ignore in restricted browsing contexts
      }
    },
    []
  );

  const navigateToTab = useCallback(
    (nextTab: TabId) => {
      pushNavSnapshot((cur) => {
        if (cur.tab === nextTab) return cur;
        if (nextTab === 'purchased') {
          return {
            ...cur,
            tab: nextTab,
            purchasedNav: {
              ...cur.purchasedNav,
              purchasedTab: 'purchase-entry',
              selectedDistributorKey: null,
              selectedBillKey: null,
            },
          };
        }
        return { ...cur, tab: nextTab };
      });
    },
    [pushNavSnapshot]
  );

  const navigateToSalesBilling = useCallback(() => {
    pushNavSnapshot((cur) => ({
      ...cur,
      tab: 'sales',
      salesSubTab: 'billing',
    }));
  }, [pushNavSnapshot]);

  const openCashTallyFromHome = useCallback(() => {
    pushNavSnapshot((cur) => ({
      ...cur,
      tab: 'reports',
      reportsSubTab: 'daybook',
    }));
    setOpenCashTallyNonce((n) => n + 1);
  }, [pushNavSnapshot]);

  const handleQuickAction = useCallback(
    (action: QuickActionId) => {
      switch (action) {
        case 'new-sale':
          navigateToSalesBilling();
          break;
        case 'upload-bill':
          pushNavSnapshot((cur) => ({
            ...cur,
            tab: 'purchased',
            purchasedNav: {
              ...cur.purchasedNav,
              purchasedTab: 'purchase-entry',
              selectedDistributorKey: null,
              selectedBillKey: null,
            },
          }));
          break;
        case 'customer-khata':
          pushNavSnapshot((cur) => ({
            ...cur,
            tab: 'doctor-and-party-ledger',
            ledgerSubTab: 'khata',
          }));
          break;
        case 'cash-tally':
          openCashTallyFromHome();
          break;
        case 'expiry-watch':
          setStockExpiryPreset({ window: '3m', nonce: Date.now() });
          pushNavSnapshot((cur) => ({
            ...cur,
            tab: 'medicine-and-stock',
            stockViewMode: 'cards',
          }));
          break;
        case 'gst-reports':
          pushNavSnapshot((cur) => ({
            ...cur,
            tab: 'reports',
            reportsSubTab: 'gst',
          }));
          break;
        case 'purchased-bills':
          pushNavSnapshot((cur) => ({
            ...cur,
            tab: 'purchased',
            purchasedNav: {
              ...cur.purchasedNav,
              purchasedTab: 'distributors',
              selectedDistributorKey: null,
              selectedBillKey: null,
            },
          }));
          break;
        case 'salt-finder':
          setSaltAltMedId(null);
          setSaltAltOpen(true);
          break;
        case 'expiry-returns':
          pushNavSnapshot((cur) => ({ ...cur, tab: 'expiry-returns' }));
          break;
        case 'stock-audit':
          pushNavSnapshot((cur) => ({ ...cur, tab: 'stock-audit' }));
          break;
        case 'drug-safety':
          pushNavSnapshot((cur) => ({ ...cur, tab: 'drug-safety' }));
          break;
        case 'price-alerts':
          pushNavSnapshot((cur) => ({ ...cur, tab: 'price-alerts' }));
          break;
        case 'monthly-analytics':
          pushNavSnapshot((cur) => ({ ...cur, tab: 'monthly-analytics' }));
          break;
        case 'activity-log':
          pushNavSnapshot((cur) => ({ ...cur, tab: 'activity-log' }));
          break;
      }
    },
    [navigateToSalesBilling, openCashTallyFromHome, pushNavSnapshot]
  );

  // Keep App-level overlays synced with device/browser system Back button
  useBackInterceptor(cloudModalOpen, () => setCloudModalOpen(false));
  useBackInterceptor(addMedOpen, () => setAddMedOpen(false));
  useBackInterceptor(posQuickAddOpen, () => setPosQuickAddOpen(false));
  useBackInterceptor(saltAltOpen, () => setSaltAltOpen(false));
  useBackInterceptor(scannerOpen, () => setScannerOpen(false));
  useBackInterceptor(rxScannerOpen, () => {
    clearFlag(DRAFT_KEYS.RX_SCANNER_OPEN);
    setRxScannerOpen(false);
  });
  useBackInterceptor(createLedgerOpen, () => setCreateLedgerOpen(false));
  useBackInterceptor(editDocPatientOpen, () => setEditDocPatientOpen(false));
  useBackInterceptor(alertsOpen, () => setAlertsOpen(false));
  useBackInterceptor(upiQrOpen, () => setUpiQrOpen(false));
  useBackInterceptor(Boolean(completedInvoice), () => {
    setCompletedInvoice(null);
    setCompletedInvoiceJustSold(false);
  });
  useBackInterceptor(Boolean(saleSuccessSplash), () => setSaleSuccessSplash(null));
  useBackInterceptor(quickFinderOpen, () => setQuickFinderOpen(false));

  const handleGoBack = useCallback(() => {
    // Always peel off the topmost modal/sub-step first (same order as system Back button)
    if (triggerTopBackInterceptor()) {
      return;
    }

    const { history, index } = navStateRef.current;
    if (index <= 0) {
      if (history[index]?.tab && history[index].tab !== 'home') {
        navigateToTab('home');
      }
      return;
    }

    const prevIndex = index - 1;
    navStateRef.current = { history, index: prevIndex };
    setNavIndex(prevIndex);
    setCloseModalNonce((n) => n + 1);

    try {
      if (
        window.history.state &&
        typeof window.history.state.margNavIndex === 'number' &&
        window.history.state.margNavIndex > prevIndex
      ) {
        ignoreNextPopCountRef.current += 1;
        window.history.back();
      }
    } catch {
      // ignore
    }
  }, [navigateToTab]);

  const navigateOrPopTo = useCallback(
    (updater: NavSnapshot | ((cur: NavSnapshot) => NavSnapshot)) => {
      const { history, index } = navStateRef.current;
      const current = history[index] ?? DEFAULT_NAV_SNAPSHOT;
      const next = typeof updater === 'function' ? updater(current) : updater;
      if (isSameNavSnapshot(current, next)) return;

      if (index > 0 && isSameNavSnapshot(history[index - 1], next)) {
        handleGoBack();
      } else {
        pushNavSnapshot(next);
      }
    },
    [handleGoBack, pushNavSnapshot]
  );

  // Sync browser/device hardware Back button (popstate) with in-app navigation history
  useEffect(() => {
    try {
      const { history, index } = navStateRef.current;
      const curState = window.history.state;
      const hasValidIdx = curState && typeof curState.margNavIndex === 'number';
      if (!hasValidIdx) {
        if (index > 0) {
          // Seed history behind the restored page so system Back steps to the previous screen
          window.history.replaceState({ margNavIndex: 0 }, '');
          for (let i = 1; i <= index; i += 1) {
            window.history.pushState({ margNavIndex: i }, '');
          }
        } else if (history[0]?.tab && history[0].tab !== 'home') {
          window.history.replaceState({ margNavIndex: -1 }, '');
          window.history.pushState({ margNavIndex: 0 }, '');
        } else {
          window.history.replaceState({ margNavIndex: 0 }, '');
        }
      }
    } catch {
      // ignore
    }

    const onPopState = (e: PopStateEvent) => {
      // 1) If an overlay/modal/sub-step guard handled this Back press, stay on current page!
      if (consumeBackPopEvent(e)) {
        return;
      }

      // 2) If triggered by our own in-app Back button calling history.back(), ignore duplicate pop
      if (ignoreNextPopCountRef.current > 0) {
        ignoreNextPopCountRef.current -= 1;
        return;
      }

      const { history, index } = navStateRef.current;
      const rawTarget =
        e.state && typeof e.state.margNavIndex === 'number' ? e.state.margNavIndex : index - 1;

      if (rawTarget < 0) {
        const current = history[index] ?? DEFAULT_NAV_SNAPSHOT;
        if (current.tab !== 'home') {
          const homeHistory = [DEFAULT_NAV_SNAPSHOT];
          navStateRef.current = { history: homeHistory, index: 0 };
          setNavHistory(homeHistory);
          setNavIndex(0);
          try {
            window.history.replaceState({ margNavIndex: 0 }, '');
          } catch {
            // ignore
          }
        }
        return;
      }

      // Step back at most 1 page at a time for predictable Back behavior
      const clampedIdx = Math.max(0, Math.min(history.length - 1, rawTarget));
      if (clampedIdx !== index) {
        navStateRef.current = { history, index: clampedIdx };
        setNavIndex(clampedIdx);
      } else if (index === 0 && history[0]?.tab && history[0].tab !== 'home') {
        const homeHistory = [DEFAULT_NAV_SNAPSHOT];
        navStateRef.current = { history: homeHistory, index: 0 };
        setNavHistory(homeHistory);
        setNavIndex(0);
      }
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
  }, []);

  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 3200);
    return () => clearTimeout(t);
  }, [toastMsg]);

  // Always mirror active store data locally so offline/reload opens in 0ms with zero vanished stock
  useEffect(() => {
    const activeUid = activeStoreId ?? initialSessionHint?.uid ?? null;
    if (activeUid) {
      if (hydratedForUidRef.current !== activeUid) return;
      const persistMirror = () => {
        saveCloudMirror({
          uid: activeUid,
          medicines,
          batches,
          customers,
          h1Records,
          stockists,
          invoiceCounter,
          dailySalesLog,
          salesReturns,
          daybookEntries,
          debitNotes,
          purchaseOrders,
          openingCash,
          openingBank,
          minStockOverrides,
          savedAt: Date.now(),
        });
      };
      const timer = window.setTimeout(persistMirror, 150);
      window.addEventListener('pagehide', persistMirror);
      window.addEventListener('beforeunload', persistMirror);
      return () => {
        window.clearTimeout(timer);
        window.removeEventListener('pagehide', persistMirror);
        window.removeEventListener('beforeunload', persistMirror);
      };
    }

    const persistLocal = () => {
      try {
        const snapshot: LocalPersistedState = {
          medicines,
          batches,
          customers,
          h1Records,
          stockists,
          invoiceCounter,
        };
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(snapshot));
      } catch {
        // ignore storage quota errors
      }
    };
    const timer = window.setTimeout(persistLocal, 250);
    window.addEventListener('pagehide', persistLocal);
    window.addEventListener('beforeunload', persistLocal);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', persistLocal);
      window.removeEventListener('beforeunload', persistLocal);
    };
  }, [
    activeStoreId,
    initialSessionHint,
    medicines,
    batches,
    customers,
    h1Records,
    stockists,
    invoiceCounter,
    dailySalesLog,
    salesReturns,
    daybookEntries,
    debitNotes,
    purchaseOrders,
    openingCash,
    openingBank,
    minStockOverrides,
  ]);

  useEffect(() => {
    const persistSales = () => {
      try {
        localStorage.setItem(DAILY_SALES_STORAGE_KEY, JSON.stringify(dailySalesLog));
      } catch {
        // ignore storage quota errors
      }
    };
    const timer = window.setTimeout(persistSales, 250);
    window.addEventListener('pagehide', persistSales);
    window.addEventListener('beforeunload', persistSales);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', persistSales);
      window.removeEventListener('beforeunload', persistSales);
    };
  }, [dailySalesLog]);

  useEffect(() => {
    const persistExtras = () => {
      try {
        const extras: MargbooksExtrasState = {
          salesReturns,
          debitNotes,
          purchaseOrders,
          daybookEntries,
          openingCash,
          openingBank,
          minStockOverrides,
        };
        localStorage.setItem(MARGBOOKS_EXTRAS_KEY, JSON.stringify(extras));
      } catch {
        // ignore storage quota errors
      }
    };
    const timer = window.setTimeout(persistExtras, 250);
    window.addEventListener('pagehide', persistExtras);
    window.addEventListener('beforeunload', persistExtras);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', persistExtras);
      window.removeEventListener('beforeunload', persistExtras);
    };
  }, [salesReturns, debitNotes, purchaseOrders, daybookEntries, openingCash, openingBank, minStockOverrides]);

  useEffect(() => {
    saveAppSettings(appSettings);
  }, [appSettings]);

  // Listen to Firebase Auth state (persisted in IndexedDB + localStorage)
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      setAuthReady(true);
      if (user) {
        explicitSignOutRef.current = false;
        const storedPair = loadPairedStoreSession();
        const isAnonPaired = Boolean(user.isAnonymous && storedPair && storedPair.memberUid === user.uid);
        const effectiveStoreId = isAnonPaired ? storedPair!.storeId : user.isAnonymous ? null : user.uid;
        if (!user.isAnonymous && storedPair) {
          savePairedStoreSession(null);
          setPairedSession(null);
        } else if (isAnonPaired) {
          setPairedSession(storedPair);
        }
        if (effectiveStoreId) {
          const existingHint = loadActiveSessionHint();
          saveActiveSessionHint({
            uid: effectiveStoreId,
            email: isAnonPaired ? null : user.email,
            storeExists: existingHint?.uid === effectiveStoreId ? existingHint.storeExists : false,
            isPairedStaff: isAnonPaired,
            storeName: isAnonPaired ? storedPair!.storeName : undefined,
            updatedAt: Date.now(),
          });
          if (hydratedForUidRef.current !== effectiveStoreId) {
            const mirror = loadCloudMirror(effectiveStoreId);
            if (mirror) {
              hydratedForUidRef.current = effectiveStoreId;
              setMedicines(mirror.medicines);
              setBatches(mirror.batches);
              if (mirror.customers.length > 0) setCustomers(mirror.customers);
              setH1Records(mirror.h1Records);
              setStockists(mirror.stockists);
              setInvoiceCounter(mirror.invoiceCounter);
              setDailySalesLog(mirror.dailySalesLog);
              setSalesReturns(mirror.salesReturns);
              setDaybookEntries(mirror.daybookEntries);
              setDebitNotes(mirror.debitNotes);
              setPurchaseOrders(mirror.purchaseOrders);
              setOpeningCash(mirror.openingCash);
              setOpeningBank(mirror.openingBank);
              setMinStockOverrides(mirror.minStockOverrides);
              if (existingHint?.uid === effectiveStoreId && existingHint.storeExists) {
                setCloudStoreExists(true);
              }
            }
          }
        }
      } else {
        setCloudStoreExists(null);
        setCloudLoading(false);
        setCloudMedicinesLoadedUid(null);
        setCloudCustomersLoadedUid(null);
        setPairings([]);
        setPairedMembers([]);
      }
    });
    return () => unsub();
  }, []);

  // Auto-flush offline mutations when internet returns or tab regains focus
  useEffect(() => {
    if (!authReady || !authUser) return;
    const handleOnline = () => {
      void forceReconnectAndFlushCloud(true);
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && navigator.onLine !== false) {
        void forceReconnectAndFlushCloud();
      }
    };
    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [authReady, authUser]);

  // Subscribe to owner's pairing codes & paired staff members
  useEffect(() => {
    if (!authReady || !isOwnerSignedIn || !authUser || cloudStoreExists !== true) {
      setPairings([]);
      setPairedMembers([]);
      return;
    }
    const unsub = subscribeToOwnerPairingsAndMembers(authUser.uid, {
      onPairings: setPairings,
      onMembers: setPairedMembers,
    });
    return () => unsub();
  }, [authReady, isOwnerSignedIn, authUser, cloudStoreExists]);

  // Helper to reset local state when signing out or losing paired access
  const resetAfterDisconnect = useCallback((message: string) => {
    explicitSignOutRef.current = true;
    saveActiveSessionHint(null);
    savePairedStoreSession(null);
    setPairedSession(null);
    hydratedForUidRef.current = null;
    skipCloudSalesBackfillRef.current = false;
    storeConfigHydratedRef.current = false;
    lastCloudStoreConfigJsonRef.current = '';
    setConnectedDevices([]);
    setPairings([]);
    setPairedMembers([]);
    const localState = loadInitialLocalState();
    const extras = loadMargbooksExtras();
    setMedicines(localState.medicines);
    setBatches(localState.batches);
    setCustomers(localState.customers);
    setH1Records(localState.h1Records);
    setStockists(localState.stockists);
    setInvoiceCounter(localState.invoiceCounter);
    setDailySalesLog(loadAllShiftSales());
    setSalesReturns(extras.salesReturns);
    setDaybookEntries(extras.daybookEntries);
    setDebitNotes(extras.debitNotes);
    setPurchaseOrders(extras.purchaseOrders);
    setOpeningCash(extras.openingCash);
    setOpeningBank(extras.openingBank);
    setMinStockOverrides(extras.minStockOverrides);
    showToast(message);
  }, [showToast]);

  // Watch own membership doc on paired staff devices so revocation takes effect instantly
  useEffect(() => {
    if (!authReady || !isPairedStaff || !pairedSession) return;
    const unsub = subscribeToOwnMembership(
      pairedSession.storeId,
      pairedSession.memberUid,
      () => {
        void signOutAccount().catch(() => undefined);
        resetAfterDisconnect('Access revoked by store owner');
      }
    );
    return () => unsub();
  }, [authReady, isPairedStaff, pairedSession, resetAfterDisconnect]);

  // Subscribe to Firestore store when authenticated (owner OR paired no-Gmail staff)
  useEffect(() => {
    if (!authReady || !activeStoreId) {
      storeConfigHydratedRef.current = false;
      lastCloudStoreConfigJsonRef.current = '';
      setConnectedDevices([]);
      return;
    }
    const existingHint = loadActiveSessionHint();
    const hasCachedStoreHint = Boolean(
      (existingHint?.uid === activeStoreId && existingHint.storeExists) ||
        hydratedForUidRef.current === activeStoreId
    );
    // Do NOT show blocking loading state if local mirror already booted the counter in 0ms
    setCloudLoading(!hasCachedStoreHint);
    storeConfigHydratedRef.current = false;
    lastCloudStoreConfigJsonRef.current = '';
    let storeKnownExists = hasCachedStoreHint;
    let didBackfillLocalSales = false;
    let didBackfillDaybook = false;
    let didBackfillDebitNotes = false;
    let didBackfillPurchaseOrders = false;
    let didBackfillStoreConfig = false;

    const unsub = subscribeToCloudStore(activeStoreId, {
      hasCachedStoreHint,
      isPairedStaff,
      onAccessRevoked: () => {
        void signOutAccount().catch(() => undefined);
        resetAfterDisconnect('Store pairing revoked by owner');
      },
      onSyncStateChange: (info) => {
        setCloudSyncState(info);
      },
      onStoreMeta: (exists, meta) => {
        storeKnownExists = exists;
        if (exists) {
          hydratedForUidRef.current = activeStoreId;
        }
        saveActiveSessionHint({
          uid: activeStoreId,
          email: isPairedStaff ? null : authUser?.email ?? null,
          storeExists: exists,
          isPairedStaff,
          storeName: meta?.storeName || (isPairedStaff ? pairedSession?.storeName : undefined),
          updatedAt: Date.now(),
        });
        setCloudStoreExists(exists);
        setCloudLoading(false);
        if (exists && meta) {
          setInvoiceCounter(meta.invoiceCounter);
          if (meta.storeName && meta.storeName.trim()) {
            setAppSettings((prev) =>
              prev.invoice.storeName === DEFAULT_APP_SETTINGS.invoice.storeName
                ? {
                    ...prev,
                    invoice: { ...prev.invoice, storeName: meta.storeName.trim() },
                  }
                : prev
            );
          }
        }
      },
      onMedicines: (items) => {
        if (storeKnownExists) {
          hydratedForUidRef.current = activeStoreId;
          setMedicines(items);
          setCloudMedicinesLoadedUid(activeStoreId);
          setCloudLoading(false);
        }
      },
      onBatches: (items) => {
        if (storeKnownExists) {
          hydratedForUidRef.current = activeStoreId;
          setBatches(items);
          const validBatchIds = new Set(items.map((b) => b.id));
          setCart((prev) => prev.filter((line) => validBatchIds.has(line.batchId)));
        }
      },
      onCustomers: (items) => {
        if (storeKnownExists) {
          setCloudRawCustomers(items);
          setCloudCustomersLoadedUid(activeStoreId);
        }
      },
      onCustomerTxs: (items) => {
        if (storeKnownExists) setCloudCustomerTxs(items);
      },
      onH1Records: (items) => {
        if (storeKnownExists) setH1Records(items);
      },
      onStockists: (items) => {
        if (storeKnownExists) setStockists(items);
      },
      onSales: (cloudItems) => {
        if (!storeKnownExists) return;
        const cloudMap = new Map(cloudItems.map((s) => [s.invoiceNo, s]));
        const localStored =
          isPairedStaff || skipCloudSalesBackfillRef.current ? [] : loadAllShiftSales();
        const missingInCloud = localStored.filter((s) => !cloudMap.has(s.invoiceNo));
        if (
          !isPairedStaff &&
          !didBackfillLocalSales &&
          missingInCloud.length > 0 &&
          !skipCloudSalesBackfillRef.current
        ) {
          didBackfillLocalSales = true;
          void cloudBackfillSales(activeStoreId, missingInCloud);
        }
        setDailySalesLog([...cloudItems, ...missingInCloud]);
      },
      onSalesReturns: (cloudReturns) => {
        if (!storeKnownExists) return;
        const cloudIds = new Set(cloudReturns.map((r) => r.id));
        const localReturns =
          isPairedStaff || skipCloudSalesBackfillRef.current
            ? []
            : loadMargbooksExtras().salesReturns;
        const missingReturns = localReturns.filter(
          (r) => !cloudIds.has(r.id) && Array.isArray(r.items) && r.items.length > 0
        );
        if (!isPairedStaff && missingReturns.length > 0 && !skipCloudSalesBackfillRef.current) {
          missingReturns.forEach((ret) => {
            void cloudCreateSalesReturn(activeStoreId, ret);
          });
        }
        setSalesReturns([...cloudReturns, ...missingReturns]);
      },
      onDaybookEntries: (cloudEntries) => {
        if (!storeKnownExists) return;
        const cloudIds = new Set(cloudEntries.map((e) => e.id));
        const localEntries =
          isPairedStaff || skipCloudSalesBackfillRef.current
            ? []
            : loadMargbooksExtras().daybookEntries;
        const missing = localEntries.filter((e) => !cloudIds.has(e.id));
        if (
          !isPairedStaff &&
          !didBackfillDaybook &&
          missing.length > 0 &&
          !skipCloudSalesBackfillRef.current
        ) {
          didBackfillDaybook = true;
          void cloudBackfillDaybookEntries(activeStoreId, missing);
        }
        setDaybookEntries([...cloudEntries, ...missing]);
      },
      onDebitNotes: (cloudNotes) => {
        if (!storeKnownExists) return;
        const cloudIds = new Set(cloudNotes.map((dn) => dn.id));
        const localNotes =
          isPairedStaff || skipCloudSalesBackfillRef.current
            ? []
            : loadMargbooksExtras().debitNotes;
        const missing = localNotes.filter(
          (dn) => !cloudIds.has(dn.id) && Array.isArray(dn.items) && dn.items.length > 0
        );
        if (
          !isPairedStaff &&
          !didBackfillDebitNotes &&
          missing.length > 0 &&
          !skipCloudSalesBackfillRef.current
        ) {
          didBackfillDebitNotes = true;
          void cloudBackfillDebitNotes(activeStoreId, missing);
        }
        setDebitNotes([...cloudNotes, ...missing]);
      },
      onPurchaseOrders: (cloudOrders) => {
        if (!storeKnownExists) return;
        const cloudIds = new Set(cloudOrders.map((po) => po.id));
        const localOrders =
          isPairedStaff || skipCloudSalesBackfillRef.current
            ? []
            : loadMargbooksExtras().purchaseOrders;
        const missing = localOrders.filter(
          (po) => !cloudIds.has(po.id) && Array.isArray(po.items) && po.items.length > 0
        );
        if (
          !isPairedStaff &&
          !didBackfillPurchaseOrders &&
          missing.length > 0 &&
          !skipCloudSalesBackfillRef.current
        ) {
          didBackfillPurchaseOrders = true;
          void cloudBackfillPurchaseOrders(activeStoreId, missing);
        }
        setPurchaseOrders([...cloudOrders, ...missing]);
      },
      onStoreConfig: (cfg) => {
        if (!storeKnownExists) return;
        if (!cfg) {
          storeConfigHydratedRef.current = true;
          if (!isPairedStaff && !didBackfillStoreConfig && !skipCloudSalesBackfillRef.current) {
            didBackfillStoreConfig = true;
            const extras = loadMargbooksExtras();
            const localCfg: StoreConfigDoc = {
              openingCash: extras.openingCash,
              openingBank: extras.openingBank,
              minStockOverrides: extras.minStockOverrides,
              appSettings: loadAppSettings(),
            };
            lastCloudStoreConfigJsonRef.current = JSON.stringify(localCfg);
            void cloudSaveStoreConfig(activeStoreId, localCfg);
          }
          return;
        }
        const incomingCfg: StoreConfigDoc = {
          openingCash: cfg.openingCash,
          openingBank: cfg.openingBank,
          minStockOverrides: cfg.minStockOverrides,
          appSettings: cfg.appSettings,
        };
        const serialized = JSON.stringify(incomingCfg);
        lastCloudStoreConfigJsonRef.current = serialized;
        storeConfigHydratedRef.current = true;
        setOpeningCash(incomingCfg.openingCash);
        setOpeningBank(incomingCfg.openingBank);
        setMinStockOverrides(incomingCfg.minStockOverrides);
        setAppSettings(incomingCfg.appSettings);
      },
      onDevices: (items) => {
        if (storeKnownExists) {
          setConnectedDevices(items);
        }
      },
    });

    return () => unsub();
  }, [authReady, activeStoreId, isPairedStaff, authUser, pairedSession, syncReconnectNonce, resetAfterDisconnect]);

  // Debounced StoreConfig cloud sync (prevents write loops via lastCloudStoreConfigJsonRef)
  useEffect(() => {
    if (!isCloudSynced || !activeStoreId || !storeConfigHydratedRef.current) return;
    const payload: StoreConfigDoc = {
      openingCash,
      openingBank,
      minStockOverrides,
      appSettings,
    };
    const serialized = JSON.stringify(payload);
    if (serialized === lastCloudStoreConfigJsonRef.current) return;

    const timer = window.setTimeout(() => {
      if (!storeConfigHydratedRef.current) return;
      lastCloudStoreConfigJsonRef.current = serialized;
      void cloudSaveStoreConfig(activeStoreId, payload);
    }, 700);
    return () => window.clearTimeout(timer);
  }, [isCloudSynced, activeStoreId, openingCash, openingBank, minStockOverrides, appSettings]);

  // Register current browser/device in Cloud Store so 2-device sessions show live
  useEffect(() => {
    if (!isCloudSynced || !activeStoreId) return;
    let lastPingMs = 0;

    const pingDevice = (force = false) => {
      const now = Date.now();
      if (!force && now - lastPingMs < 45_000) return;
      lastPingMs = now;
      const profile = detectDeviceProfile();
      void cloudRegisterDevice(activeStoreId, {
        ...profile,
        deviceName: isPairedStaff && pairedSession?.deviceName ? pairedSession.deviceName : profile.deviceName,
        uiMode,
        lastSeenLabel: 'Active now',
        lastSeenMs: now,
      });
    };

    pingDevice(true);

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        pingDevice(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        pingDevice(false);
      }
    }, 120_000);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.clearInterval(interval);
    };
  }, [isCloudSynced, activeStoreId, isPairedStaff, pairedSession, uiMode]);

  // Join cloud customers with their transactions ONLY once cloud customers snapshot has loaded
  useEffect(() => {
    if (!isCloudSynced || !activeStoreId) return;
    if (cloudCustomersLoadedUid !== activeStoreId) return;
    const txByCust = new Map<string, Customer['transactions']>();
    cloudCustomerTxs.forEach((tx) => {
      const list = txByCust.get(tx.customerId) ?? [];
      list.push({
        id: tx.id,
        date: tx.date,
        type: tx.type,
        invoiceNo: tx.invoiceNo,
        amount: tx.amount,
        mode: tx.mode,
      });
      txByCust.set(tx.customerId, list);
    });
    const joined: Customer[] = cloudRawCustomers.map((c) => ({
      ...c,
      transactions: txByCust.get(c.id) ?? [],
    }));
    if (joined.length > 0) {
      setCustomers(joined);
    } else {
      setCustomers([WALKIN_FALLBACK]);
    }
  }, [isCloudSynced, activeStoreId, cloudCustomersLoadedUid, cloudRawCustomers, cloudCustomerTxs]);

  // One-time migration: default all existing store medicines to OTC once per store (owner only)
  useEffect(() => {
    if (!isCloudSynced || !isOwnerSignedIn || !activeStoreId) return;
    if (cloudMedicinesLoadedUid !== activeStoreId) return;
    const migKey = `${OTC_MIGRATION_KEY_PREFIX}${activeStoreId}`;
    try {
      if (localStorage.getItem(migKey) === '1') return;
    } catch {
      // ignore storage errors
    }

    const nonOtc = medicines.filter((m) => m.schedule !== 'OTC');
    try {
      localStorage.setItem(migKey, '1');
    } catch {
      // ignore storage errors
    }
    if (nonOtc.length === 0) return;

    const nonOtcIds = new Set(nonOtc.map((m) => m.id));
    setMedicines((prev) =>
      prev.map((m) => (nonOtcIds.has(m.id) ? { ...m, schedule: 'OTC' } : m))
    );
    void cloudUpdateMedicineSalts(
      activeStoreId,
      nonOtc.map((m) => {
        const cleanSalt = m.salt?.trim() || m.name.trim() || 'Standard Composition';
        return {
          id: m.id,
          salt: cleanSalt,
          saltGroupKey: m.saltGroupKey?.trim() || buildSaltGroupKey(cleanSalt),
          schedule: 'OTC',
        };
      })
    );
    showToast(`Defaulted ${nonOtc.length} medicine${nonOtc.length > 1 ? 's' : ''} to OTC`);
  }, [isCloudSynced, isOwnerSignedIn, activeStoreId, cloudMedicinesLoadedUid, medicines, showToast]);

  const hasDemoItems = useMemo(() => {
    const demoMedIds = new Set(INITIAL_MEDICINES.map((m) => m.id));
    const demoBatchIds = new Set(INITIAL_BATCHES.map((b) => b.id));
    return (
      medicines.some((m) => demoMedIds.has(m.id)) ||
      batches.some((b) => demoBatchIds.has(b.id))
    );
  }, [medicines, batches]);

  const handleChangeUiMode = useCallback(
    (mode: UiMode) => {
      setUiMode(mode);
      try {
        localStorage.setItem(UI_MODE_STORAGE_KEY, mode);
      } catch {
        // ignore
      }
      showToast(
        mode === 'mobile'
          ? 'Mobile App layout active'
          : mode === 'desktop'
          ? 'Desktop MargBook ERP layout active'
          : 'Auto screen layout active'
      );
    },
    [showToast]
  );

  const handleRemoveDevice = useCallback(
    async (deviceId: string) => {
      if (!activeStoreId) return;
      await cloudRemoveDevice(activeStoreId, deviceId);
      showToast('Device removed from Cloud Sync list');
    },
    [activeStoreId, showToast]
  );

  const handleCreatePairing = useCallback(
    async (label: string, expiryHours: number) => {
      if (!isOwnerSignedIn || !authUser) {
        throw new Error('Only the store owner can generate pairing codes.');
      }
      const created = await createStorePairingCode(
        authUser.uid,
        appSettings.invoice.storeName,
        label,
        expiryHours
      );
      showToast('Pairing code created (no Gmail needed on 2nd phone)');
      return created;
    },
    [isOwnerSignedIn, authUser, appSettings.invoice.storeName, showToast]
  );

  const handleRevokePairing = useCallback(
    async (pairingId: string) => {
      if (!isOwnerSignedIn) return;
      await revokeStorePairing(pairingId);
      showToast('Pairing code revoked');
    },
    [isOwnerSignedIn, showToast]
  );

  const handleRevokeMember = useCallback(
    async (memberUid: string) => {
      if (!isOwnerSignedIn || !authUser) return;
      await revokeStoreMember(authUser.uid, memberUid);
      showToast('Staff phone access revoked immediately');
    },
    [isOwnerSignedIn, authUser, showToast]
  );

  const handlePairWithCode = useCallback(
    async (code: string, deviceName: string) => {
      const result = await claimStorePairing(code, deviceName);
      const nextSession: PairedStoreSession = {
        storeId: result.storeId,
        pairingId: result.pairingId,
        storeName: result.storeName,
        deviceName: result.deviceName,
        memberUid: result.memberUid,
        pairedAt: Date.now(),
      };
      skipCloudSalesBackfillRef.current = true;
      savePairedStoreSession(nextSession);
      setPairedSession(nextSession);
      setCloudStoreExists(true);
      saveActiveSessionHint({
        uid: result.storeId,
        email: null,
        storeExists: true,
        isPairedStaff: true,
        storeName: result.storeName,
        updatedAt: Date.now(),
      });
      setUrlPairCode('');
      if (typeof window !== 'undefined' && window.location.search.includes('pair=')) {
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('pair');
        window.history.replaceState(window.history.state ?? { margNavIndex: 0 }, '', cleanUrl.toString());
      }
      showToast(`Connected to ${result.storeName} without Google login!`);
    },
    [showToast]
  );

  const handleDisconnectPairedDevice = useCallback(async () => {
    if (pairedSession) {
      await disconnectPairedMember(pairedSession.storeId, pairedSession.memberUid);
    }
    await signOutAccount().catch(() => undefined);
    resetAfterDisconnect('Disconnected from store');
  }, [pairedSession, resetAfterDisconnect]);

  const handleSignIn = useCallback(async () => {
    await signInWithGoogle();
    showToast('Signed in with Google');
  }, [showToast]);

  const handleForceCloudSync = useCallback(async () => {
    await forceReconnectAndFlushCloud(true);
    setSyncReconnectNonce((n) => n + 1);
    showToast('Cloud sync refreshed');
  }, [showToast]);

  const handleSignOut = useCallback(async () => {
    if (isPairedStaff) {
      await handleDisconnectPairedDevice();
      return;
    }
    await signOutAccount();
    resetAfterDisconnect('Signed out of Cloud Sync');
  }, [isPairedStaff, handleDisconnectPairedDevice, resetAfterDisconnect]);

  const handleInitializeCloudStore = useCallback(
    async (mode: 'fresh' | 'import') => {
      if (!authUser) return;
      if (mode === 'fresh') {
        skipCloudSalesBackfillRef.current = true;
      } else {
        skipCloudSalesBackfillRef.current = false;
      }
      const cfgSnapshot: StoreConfigDoc = {
        openingCash: mode === 'fresh' ? 2000 : openingCash,
        openingBank: mode === 'fresh' ? 0 : openingBank,
        minStockOverrides: mode === 'fresh' ? {} : minStockOverrides,
        appSettings,
      };
      lastCloudStoreConfigJsonRef.current = JSON.stringify(cfgSnapshot);
      storeConfigHydratedRef.current = true;
      await initializeCloudStore(authUser.uid, authUser.email, mode, {
        invoiceCounter,
        medicines,
        batches,
        customers,
        h1Records,
        stockists,
        sales: dailySalesLog,
        salesReturns,
        daybookEntries,
        debitNotes,
        purchaseOrders,
        storeConfig: cfgSnapshot,
      });
      hydratedForUidRef.current = authUser.uid;
      saveActiveSessionHint({
        uid: authUser.uid,
        email: authUser.email,
        storeExists: true,
        updatedAt: Date.now(),
      });
      if (mode === 'fresh') {
        setMedicines([]);
        setBatches([]);
        setCustomers([WALKIN_FALLBACK]);
        setH1Records([]);
        setStockists([]);
        setDailySalesLog([]);
        setSalesReturns([]);
        setDaybookEntries([]);
        setDebitNotes([]);
        setPurchaseOrders([]);
        setOpeningCash(2000);
        setOpeningBank(0);
        setMinStockOverrides({});
        setCart([]);
        setInvoiceCounter(1001);
        showToast('Cloud Store ready (Blank catalog — zero demo data)');
      } else {
        showToast('Current stock synced to your Google Cloud Store');
      }
      setCloudStoreExists(true);
    },
    [
      authUser,
      invoiceCounter,
      medicines,
      batches,
      customers,
      h1Records,
      stockists,
      dailySalesLog,
      salesReturns,
      daybookEntries,
      debitNotes,
      purchaseOrders,
      openingCash,
      openingBank,
      minStockOverrides,
      appSettings,
      showToast,
    ]
  );

  const handleClearDemo = useCallback(
    async (wipeAll: boolean) => {
      const demoMedIds = new Set(INITIAL_MEDICINES.map((m) => m.id));
      const demoBatchIds = new Set(INITIAL_BATCHES.map((b) => b.id));
      const demoCustIds = new Set(
        INITIAL_CUSTOMERS.filter((c) => c.id !== WALKIN_CUSTOMER_ID).map((c) => c.id)
      );
      const demoH1Ids = new Set(INITIAL_H1_REGISTER.map((h) => h.id));
      const demoStkIds = new Set(INITIAL_STOCKIST_PAYABLES.map((s) => s.id));

      if (wipeAll) {
        skipCloudSalesBackfillRef.current = true;
      }

      if (isOwnerSignedIn && authUser && cloudStoreExists) {
        await clearDemoDataInCloud(
          authUser.uid,
          {
            medicines,
            batches,
            customers,
            h1Records,
            stockists,
            sales: dailySalesLog,
            salesReturns,
            daybookEntries,
            debitNotes,
            purchaseOrders,
          },
          wipeAll
        );
      }

      if (wipeAll) {
        setMedicines([]);
        setBatches([]);
        setCustomers([WALKIN_FALLBACK]);
        setH1Records([]);
        setStockists([]);
        setDailySalesLog([]);
        setSalesReturns([]);
        setDaybookEntries([]);
        setDebitNotes([]);
        setPurchaseOrders([]);
        setCart([]);
        setSelectedCustomerId(WALKIN_CUSTOMER_ID);
        showToast('All data cleared — ready for your real pharmacy stock');
      } else {
        const nextBatches = batches.filter(
          (b) => !demoBatchIds.has(b.id) && !demoMedIds.has(b.medicineId)
        );
        const keptBatchIds = new Set(nextBatches.map((b) => b.id));
        setMedicines((prev) => prev.filter((m) => !demoMedIds.has(m.id)));
        setBatches(nextBatches);
        setCustomers((prev) => prev.filter((c) => c.id === WALKIN_CUSTOMER_ID || !demoCustIds.has(c.id)));
        setH1Records((prev) => prev.filter((h) => !demoH1Ids.has(h.id)));
        setStockists((prev) => prev.filter((s) => !demoStkIds.has(s.id)));
        setCart((prev) => prev.filter((line) => keptBatchIds.has(line.batchId)));
        showToast('Sample demo data removed — your added stock is preserved');
      }
    },
    [
      authUser,
      cloudStoreExists,
      medicines,
      batches,
      customers,
      h1Records,
      stockists,
      dailySalesLog,
      salesReturns,
      daybookEntries,
      debitNotes,
      purchaseOrders,
      showToast,
    ]
  );

  const invoiceNo = formatDocSequence(appSettings.prefixes.invoicePrefix, invoiceCounter);
  const customer =
    customers.find((c) => c.id === selectedCustomerId) ?? customers[0] ?? WALKIN_FALLBACK;
  const doctor = doctors.find((d) => d.id === selectedDoctorId) ?? doctors[0];

  const summary = useMemo(
    () =>
      computeBillSummary(
        cart,
        medicines,
        batches,
        billTier,
        billDiscount,
        appSettings.sales.enableRoundOff
      ),
    [cart, medicines, batches, billTier, billDiscount, appSettings.sales.enableRoundOff]
  );

  const upiWaPayload = useMemo(() => {
    const targetPhone = quickPhone.trim()
      ? quickPhone.trim()
      : customer.id === WALKIN_CUSTOMER_ID
      ? ''
      : customer.phone;
    if (!formatWhatsAppDigits(targetPhone) || cart.length === 0) return null;
    const now = new Date();
    const dateStr = now.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
    const timeStr = now.toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
    });
    const items = cart
      .map((line) => {
        const med = medicines.find((m) => m.id === line.medicineId);
        const batch = batches.find((b) => b.id === line.batchId);
        if (!med || !batch) return null;
        const metrics = computeLineMetrics(line, med, batch, billTier);
        return {
          medicine: med,
          batch,
          strips: line.strips,
          looseTabs: line.looseTabs,
          free: line.freeStrips ?? 0,
          discPct: metrics.effectiveDisc,
          unitRate: metrics.tierRate,
          baseAmount: metrics.baseBeforeDisc,
          mrpTotal: metrics.mrpTotal,
          taxableAmount: metrics.taxableAmount,
          gstAmount: metrics.gstAmount,
          lineTotalInclTax: metrics.lineTotalInclTax,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    return buildWhatsAppInvoicePayload(
      {
        invoiceNo,
        dateStr,
        timeStr,
        customer,
        saleMode,
        billTier,
        tenderChannel,
        items,
        summary,
      },
      appSettings,
      undefined,
      targetPhone
    );
  }, [
    quickPhone,
    customer,
    cart,
    medicines,
    batches,
    billTier,
    invoiceNo,
    saleMode,
    tenderChannel,
    summary,
    appSettings,
  ]);

  const expiryAlertCount = useMemo(
    () =>
      batches.filter(
        (b) =>
          getDaysToExpiry(b.expiryDate) <= 90 &&
          b.status !== 'returned' &&
          b.status !== 'quarantined'
      ).length,
    [batches]
  );

  const handleAddToCart = useCallback(
    (
      medicineId: string,
      batchId: string,
      strips = 1,
      opts?: {
        looseTabs?: number;
        customRate?: number;
        discPct?: number;
        forceExactQty?: boolean;
      }
    ) => {
      const med = medicines.find((m) => m.id === medicineId);
      const batch = batches.find((b) => b.id === batchId);
      if (!med || !batch) return;

      if (appSettings.sales.blockExpiredBatchSale && getDaysToExpiry(batch.expiryDate) <= 0) {
        showToast(`Blocked: ${med.name} Batch #${batch.batchNo} is expired (${batch.expiry})`);
        return;
      }

      const existing = cartRef.current.find(
        (line) => line.medicineId === medicineId && line.batchId === batchId
      );
      const targetLineId =
        existing?.lineId ?? `line-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

      const canLoose = med.packSize > 1 && appSettings.sales.allowLooseTabletBilling;
      const startLooseOnlyByStock =
        !opts?.forceExactQty &&
        strips === 1 &&
        batch.stripsInStock === 0 &&
        batch.looseTabsInStock > 0 &&
        canLoose;
      const startZeroDraftByMode =
        !opts?.forceExactQty && !startLooseOnlyByStock && canLoose && looseZeroStrDefault;

      const addStrips = opts?.forceExactQty
        ? Math.max(0, strips)
        : startLooseOnlyByStock || startZeroDraftByMode
          ? 0
          : Math.max(1, strips);
      const addLooseTabs = opts?.forceExactQty
        ? canLoose
          ? Math.max(0, opts.looseTabs ?? 0)
          : 0
        : startLooseOnlyByStock
          ? 1
          : 0;

      // Priority: explicit item discPct (e.g. from customer's last bill) > customer fixed off > batch default
      const custFixedDisc =
        customer.id !== WALKIN_CUSTOMER_ID && typeof customer.defaultDiscPct === 'number'
          ? customer.defaultDiscPct
          : 0;
      const resolvedDiscPct =
        typeof opts?.discPct === 'number' && Number.isFinite(opts.discPct)
          ? Math.min(100, Math.max(0, opts.discPct))
          : custFixedDisc > 0
            ? Math.min(100, Math.max(0, custFixedDisc))
            : billTier === 'retail'
              ? batch.defaultDiscPct
              : 0;

      const resolvedCustomRate =
        typeof opts?.customRate === 'number' &&
        Number.isFinite(opts.customRate) &&
        opts.customRate > 0
          ? opts.customRate
          : undefined;

      setCart((prev) => {
        const existingIdx = prev.findIndex(
          (line) => line.medicineId === medicineId && line.batchId === batchId
        );
        if (existingIdx >= 0) {
          return prev.map((line, idx) =>
            idx === existingIdx
              ? {
                  ...line,
                  strips: line.strips + addStrips,
                  looseTabs: line.looseTabs + addLooseTabs,
                  ...(resolvedCustomRate !== undefined ? { customRate: resolvedCustomRate } : {}),
                  ...(opts?.discPct !== undefined ? { discPct: resolvedDiscPct } : {}),
                }
              : line
          );
        }
        return [
          ...prev,
          {
            lineId: targetLineId,
            medicineId,
            batchId,
            strips: addStrips,
            looseTabs: addLooseTabs,
            discPct: resolvedDiscPct,
            discMode: 'pct',
            discAmt: 0,
            ...(resolvedCustomRate !== undefined ? { customRate: resolvedCustomRate } : {}),
          },
        ];
      });
      setFocusedCartLineId(targetLineId);
      setFocusLineRequest({
        lineId: targetLineId,
        nonce: Date.now(),
        field: addStrips === 0 && canLoose ? 'loose' : 'strips',
      });
      playAddItemPopSound(appSettings.sales.saleSuccessSound !== false);
      triggerTapHaptic();
      showToast(
        resolvedCustomRate !== undefined
          ? `Added ${med.name} at last rate ₹${resolvedCustomRate}${
              resolvedDiscPct > 0 ? ` (${resolvedDiscPct}% off)` : ''
            }`
          : startZeroDraftByMode || (opts?.forceExactQty && addStrips === 0 && addLooseTabs === 0)
            ? `Added ${med.name} — Loose qty type karein (0 Str)`
            : `Added ${med.name} (Batch #${batch.batchNo})${
                resolvedDiscPct > 0 ? ` · ${resolvedDiscPct}% off` : ''
              }`
      );
    },
    [
      medicines,
      batches,
      billTier,
      customer.id,
      customer.defaultDiscPct,
      looseZeroStrDefault,
      appSettings.sales.blockExpiredBatchSale,
      appSettings.sales.allowLooseTabletBilling,
      appSettings.sales.saleSuccessSound,
      showToast,
    ]
  );

  const handleUpdateQty = useCallback(
    (lineId: string, deltaStrips: number, deltaTabs = 0) => {
      setCart((prev) =>
        prev.map((line) => {
          if (line.lineId !== lineId) return line;
          const med = medicines.find((m) => m.id === line.medicineId);
          const packSize = med?.packSize ?? 10;
          let nextStrips = line.strips + deltaStrips;
          let nextTabs = line.looseTabs + deltaTabs;

          if (nextTabs >= packSize && packSize > 1) {
            nextStrips += 1;
            nextTabs -= packSize;
          } else if (nextTabs < 0) {
            if (nextStrips > 0) {
              nextStrips -= 1;
              nextTabs += packSize;
            } else {
              nextTabs = 0;
            }
          }

          if (nextStrips < 0) nextStrips = 0;
          if (nextStrips === 0 && nextTabs === 0 && !looseZeroStrDefault) {
            nextStrips = 1;
          }

          return { ...line, strips: nextStrips, looseTabs: nextTabs };
        })
      );
    },
    [medicines, looseZeroStrDefault]
  );

  const handleSetLineQty = useCallback(
    (lineId: string, strips: number, looseTabs: number) => {
      setCart((prev) =>
        prev.map((line) => {
          if (line.lineId !== lineId) return line;
          const med = medicines.find((m) => m.id === line.medicineId);
          const packSize = Math.max(1, med?.packSize ?? 10);
          let nextStrips = Math.max(0, Math.floor(Number.isFinite(strips) ? strips : 0));
          let nextTabs = Math.max(0, Math.floor(Number.isFinite(looseTabs) ? looseTabs : 0));

          if (packSize === 1 || !appSettings.sales.allowLooseTabletBilling) {
            nextTabs = 0;
          } else if (nextTabs >= packSize) {
            nextStrips += Math.floor(nextTabs / packSize);
            nextTabs = nextTabs % packSize;
          }

          if (nextStrips === 0 && nextTabs === 0 && !looseZeroStrDefault) {
            if (packSize > 1 && appSettings.sales.allowLooseTabletBilling) {
              nextTabs = 1;
            } else {
              nextStrips = 1;
            }
          }

          return { ...line, strips: nextStrips, looseTabs: nextTabs };
        })
      );
    },
    [medicines, appSettings.sales.allowLooseTabletBilling, looseZeroStrDefault]
  );

  const handleUpdateLineRate = useCallback((lineId: string, rate: number | undefined) => {
    setCart((prev) =>
      prev.map((line) => (line.lineId === lineId ? { ...line, customRate: rate } : line))
    );
  }, []);

  const handleUpdateLineFree = useCallback((lineId: string, freeStrips: number) => {
    const cleanFree = Math.max(0, Math.floor(Number.isFinite(freeStrips) ? freeStrips : 0));
    setCart((prev) =>
      prev.map((line) => (line.lineId === lineId ? { ...line, freeStrips: cleanFree } : line))
    );
  }, []);

  const handleUpdateLineDisc = useCallback(
    (
      lineId: string,
      discPct: number,
      discMode: BillDiscountConfig['mode'] = 'pct',
      discAmt = 0
    ) => {
      const clampedPct = Math.min(100, Math.max(0, Number.isFinite(discPct) ? discPct : 0));
      const clampedAmt = Math.max(0, Number.isFinite(discAmt) ? discAmt : 0);
      setCart((prev) =>
        prev.map((line) =>
          line.lineId === lineId
            ? { ...line, discPct: clampedPct, discMode, discAmt: clampedAmt }
            : line
        )
      );
    },
    []
  );

  const handleResetWalkIn = useCallback(() => {
    setSelectedCustomerId(WALKIN_CUSTOMER_ID);
    setQuickPhone('');
    if (billTier !== 'doctor') {
      setSelectedDoctorId(NONE_DOCTOR_ID);
    }
    if (saleMode === 'credit') {
      setSaleMode('cash');
      setTenderChannel('cash');
    }
    showToast('Switched to Walk-in Cash Customer');
  }, [billTier, saleMode, showToast]);

  const handleChangeQuickPhone = useCallback(
    (cleanedPhone: string) => {
      setQuickPhone(cleanedPhone);
      const ten = extractIndianMobile10(cleanedPhone);
      if (ten) {
        const matched = customers.find(
          (c) => c.id !== WALKIN_CUSTOMER_ID && extractIndianMobile10(c.phone) === ten
        );
        if (matched) {
          setSelectedCustomerId(matched.id);
          return;
        }
        if (
          selectedCustomerId !== WALKIN_CUSTOMER_ID &&
          extractIndianMobile10(customer.phone) !== ten
        ) {
          setSelectedCustomerId(WALKIN_CUSTOMER_ID);
        }
      }
    },
    [customers, selectedCustomerId, customer.phone]
  );

  const handleSelectBillTier = useCallback(
    (tier: BillTier) => {
      setBillTier(tier);

      if (tier === 'retail') {
        if (saleMode !== 'credit') {
          setSelectedCustomerId(WALKIN_CUSTOMER_ID);
        }
        setSelectedDoctorId(NONE_DOCTOR_ID);
      } else if (tier === 'doctor') {
        setSelectedDoctorId(NONE_DOCTOR_ID);
      }

      setCart((prev) =>
        prev.map((line) => {
          const batch = batches.find((b) => b.id === line.batchId);
          return {
            ...line,
            strips: Math.max(1, line.strips),
            discPct: tier === 'retail' ? batch?.defaultDiscPct ?? 0 : 0,
            discMode: 'pct',
            discAmt: 0,
            customRate: undefined,
          };
        })
      );

      showToast(
        tier === 'doctor'
          ? 'Wholesale / Party Sale active — Wholesale Rates & Square Invoice applied'
          : 'Retail Sale active — Walk-in Cash & Retail prices applied'
      );
    },
    [batches, saleMode, showToast]
  );

  const handleChangeBatch = useCallback((lineId: string, batchId: string) => {
    setCart((prev) =>
      prev.map((line) =>
        line.lineId === lineId ? { ...line, batchId, customRate: undefined } : line
      )
    );
  }, []);

  const handleRemoveLine = useCallback((lineId: string) => {
    setCart((prev) => prev.filter((line) => line.lineId !== lineId));
  }, []);

  const handleSwitchSaltSubstitute = useCallback(
    (fromMedId: string | null, toMedId: string, toBatchId: string) => {
      const toMed = medicines.find((m) => m.id === toMedId);
      const toBatch = batches.find((b) => b.id === toBatchId);
      if (!toMed || !toBatch) return;

      if (fromMedId) {
        setCart((prev) =>
          prev.map((line) =>
            line.medicineId === fromMedId
              ? {
                  ...line,
                  medicineId: toMedId,
                  batchId: toBatchId,
                  discPct: billTier === 'retail' ? toBatch.defaultDiscPct : 0,
                  discMode: 'pct',
                  discAmt: 0,
                  customRate: undefined,
                }
              : line
          )
        );
        showToast(`Switched to bio-equivalent ${toMed.name}`);
      } else {
        handleAddToCart(toMedId, toBatchId, 1);
      }
    },
    [medicines, batches, billTier, handleAddToCart, showToast]
  );

  const handleScanBarcode = useCallback(
    (rawCode: string) => {
      const code = rawCode.trim();
      if (!code) return false;
      const parsedGs1 = parseGs1PharmaBarcode(code);
      const batchTarget = (parsedGs1?.batchNo || code).toUpperCase();

      const directBatch =
        batches.find(
          (b) =>
            b.batchNo.trim().toUpperCase() === batchTarget &&
            b.stripsInStock > 0 &&
            b.status === 'active' &&
            (!appSettings.sales.blockExpiredBatchSale || getDaysToExpiry(b.expiryDate) > 0)
        ) ??
        batches.find(
          (b) =>
            b.batchNo.trim().toUpperCase() === batchTarget &&
            b.stripsInStock > 0 &&
            b.status === 'active'
        );
      if (directBatch) {
        const directMed = medicines.find((m) => m.id === directBatch.medicineId);
        if (directMed) {
          if (appSettings.sales.blockExpiredBatchSale && getDaysToExpiry(directBatch.expiryDate) <= 0) {
            showToast(`Blocked: ${directMed.name} Batch #${directBatch.batchNo} is expired (${directBatch.expiry})`);
            return false;
          }
          handleAddToCart(directMed.id, directBatch.id, 1);
          return true;
        }
      }

      const med = medicines.find(
        (m) => m.barcode === code || (parsedGs1?.gtin && m.barcode.includes(parsedGs1.gtin))
      );
      if (!med) return false;
      const batch =
        batches.find(
          (b) =>
            b.medicineId === med.id &&
            b.stripsInStock > 0 &&
            b.status === 'active' &&
            (!appSettings.sales.blockExpiredBatchSale || getDaysToExpiry(b.expiryDate) > 0)
        ) ??
        batches.find((b) => b.medicineId === med.id && b.stripsInStock > 0 && b.status === 'active');
      if (!batch) return false;
      if (appSettings.sales.blockExpiredBatchSale && getDaysToExpiry(batch.expiryDate) <= 0) {
        showToast(`Blocked: ${med.name} Batch #${batch.batchNo} is expired (${batch.expiry})`);
        return false;
      }
      handleAddToCart(med.id, batch.id, 1);
      return true;
    },
    [medicines, batches, appSettings.sales.blockExpiredBatchSale, handleAddToCart, showToast]
  );

  const handleSetSaleMode = useCallback(
    (mode: SaleMode) => {
      setSaleMode(mode);
      if (mode === 'credit') {
        setTenderChannel('khata');
      } else if (tenderChannel === 'khata') {
        setTenderChannel('cash');
      }
    },
    [tenderChannel]
  );

  const handleSetTenderChannel = useCallback((channel: TenderChannel) => {
    setTenderChannel(channel);
    if (channel === 'khata') {
      setSaleMode('credit');
    } else {
      setSaleMode('cash');
    }
  }, []);

  const finalizeInvoice = useCallback(() => {
    if (cart.length === 0) return;
    playSaleSuccessSound(appSettings.sales.saleSuccessSound !== false);
    triggerSuccessHaptic();

    const now = new Date();
    const dateStr = now.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
    const timeStr = now.toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
    });

    const detailedItems = cart
      .map((line) => {
        const med = medicines.find((m) => m.id === line.medicineId);
        const batch = batches.find((b) => b.id === line.batchId);
        if (!med || !batch) return null;
        const metrics = computeLineMetrics(line, med, batch, billTier);
        return {
          medicine: med,
          batch,
          strips: line.strips,
          looseTabs: line.looseTabs,
          free: line.freeStrips ?? 0,
          discPct: metrics.effectiveDisc,
          unitRate: metrics.tierRate,
          baseAmount: metrics.baseBeforeDisc,
          mrpTotal: metrics.mrpTotal,
          taxableAmount: metrics.taxableAmount,
          gstAmount: metrics.gstAmount,
          lineTotalInclTax: metrics.lineTotalInclTax,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const cleanQuickTen = extractIndianMobile10(quickPhone);
    const usableQuickPhone =
      cleanQuickTen || (formatWhatsAppDigits(quickPhone) ? quickPhone.trim() : '');

    let effectiveCustomer: Customer = customer;
    let newlyCreatedCustomer: Customer | null = null;
    if (usableQuickPhone) {
      if (customer.id === WALKIN_CUSTOMER_ID) {
        const existingMatch = cleanQuickTen
          ? customers.find(
              (c) => c.id !== WALKIN_CUSTOMER_ID && extractIndianMobile10(c.phone) === cleanQuickTen
            )
          : undefined;
        if (existingMatch) {
          effectiveCustomer = existingMatch;
        } else {
          newlyCreatedCustomer = {
            id: `cust-${Date.now()}`,
            name: `Customer · ${usableQuickPhone}`,
            phone: usableQuickPhone,
            khataBalance: 0,
            creditLimit: 3000,
            loyaltyPoints: 0,
            lastVisit: 'Today',
            transactions: [],
          };
          effectiveCustomer = newlyCreatedCustomer;
        }
      } else if (
        formatWhatsAppDigits(customer.phone) !== formatWhatsAppDigits(usableQuickPhone)
      ) {
        effectiveCustomer = { ...customer, phone: usableQuickPhone };
      }
    }

    const record: InvoiceRecord = {
      invoiceNo,
      series:
        billTier === 'doctor'
          ? appSettings.prefixes.wholesaleSeriesLabel.trim() || 'GST-WHL'
          : appSettings.prefixes.retailSeriesLabel.trim() || 'GST-RTL',
      dateStr,
      timeStr,
      customer: effectiveCustomer,
      doctor,
      saleMode,
      billTier,
      tenderChannel,
      billDiscount,
      items: detailedItems,
      summary,
    };

    const updatedBatchTargets: Array<{ id: string; stripsInStock: number; looseTabsInStock: number }> = [];
    const nextBatches = batches.map((b) => {
      const billed = cart.filter((c) => c.batchId === b.id);
      if (billed.length === 0) return b;
      const med = medicines.find((m) => m.id === b.medicineId);
      const pack = med?.packSize ?? 10;
      let totalTabsUsed = 0;
      for (const item of billed) {
        totalTabsUsed += (item.strips + (item.freeStrips ?? 0)) * pack + item.looseTabs;
      }
      const totalTabsAvailable = b.stripsInStock * pack + b.looseTabsInStock;
      const remaining = Math.max(0, totalTabsAvailable - totalTabsUsed);
      const nextStrips = Math.floor(remaining / pack);
      const nextLoose = remaining % pack;
      updatedBatchTargets.push({
        id: b.id,
        stripsInStock: nextStrips,
        looseTabsInStock: nextLoose,
      });
      return {
        ...b,
        stripsInStock: nextStrips,
        looseTabsInStock: nextLoose,
      };
    });
    setBatches(nextBatches);

    const newH1Entries: ScheduleH1Record[] = detailedItems
      .filter((i) => i.medicine.schedule === 'H1' || i.medicine.schedule === 'X')
      .map((i, idx) => ({
        id: `h1-${Date.now()}-${idx}`,
        invoiceNo,
        date: dateStr,
        patientName: effectiveCustomer.name,
        patientPhone: effectiveCustomer.phone,
        doctorName: doctor.id === NONE_DOCTOR_ID ? 'Self / None' : doctor.name,
        doctorRegNo: doctor.id === NONE_DOCTOR_ID ? 'N/A' : doctor.regNo,
        medicineName: i.medicine.name,
        salt: i.medicine.salt,
        batchNo: i.batch.batchNo,
        qtyText: `${i.strips} Str${i.looseTabs > 0 ? ` + ${i.looseTabs} ${i.medicine.packUnit}` : ''}`,
      }));

    if (newH1Entries.length > 0) {
      setH1Records((prev) => [...newH1Entries, ...prev]);
    }

    const isKhata = saleMode === 'credit' || tenderChannel === 'khata';
    const earnedPts = Math.max(1, Math.floor(summary.netPayable / 50));
    const nextKhataBalance = isKhata
      ? effectiveCustomer.khataBalance + summary.netPayable
      : effectiveCustomer.khataBalance;
    const nextLoyalty = effectiveCustomer.loyaltyPoints + earnedPts;
    const newTx = {
      id: `tx-${Date.now()}`,
      date: dateStr,
      type: 'bill' as const,
      invoiceNo,
      amount: summary.netPayable,
      mode: isKhata ? 'Udhaar' : tenderChannel.toUpperCase(),
    };

    let savedNewCustomer: Customer | undefined;
    if (newlyCreatedCustomer) {
      savedNewCustomer = {
        ...newlyCreatedCustomer,
        khataBalance: nextKhataBalance,
        loyaltyPoints: nextLoyalty,
        lastVisit: 'Today',
        transactions: [newTx],
      };
      setCustomers((prev) => [savedNewCustomer!, ...prev]);
    } else {
      setCustomers((prev) =>
        prev.map((c) => {
          if (c.id !== effectiveCustomer.id) return c;
          return {
            ...c,
            phone: effectiveCustomer.phone,
            khataBalance: nextKhataBalance,
            loyaltyPoints: nextLoyalty,
            lastVisit: 'Today',
            transactions: [newTx, ...c.transactions],
          };
        })
      );
    }

    const nextCounter = invoiceCounter + 1;
    const todayKey = getLocalDateKey(now);
    const afterItemTotal = detailedItems.reduce((s, d) => s + d.lineTotalInclTax, 0);
    const shareRatio = afterItemTotal > 0 ? summary.netPayable / afterItemTotal : 1;

    const soldItems: SoldItemEntry[] = detailedItems.map((item) => {
      const safePack = Math.max(1, item.medicine.packSize);
      const qtyFactor = item.strips + item.looseTabs / safePack;
      const costPerPack = getBatchCostPerPack(item.batch, item.medicine);
      const totalCost = round2(costPerPack * qtyFactor);
      const soldAmount = round2(item.lineTotalInclTax * shareRatio);
      const profit = round2(soldAmount - totalCost);
      return {
        medicineId: item.medicine.id,
        batchId: item.batch.id,
        medicineName: item.medicine.name,
        salt: item.medicine.salt,
        batchNo: item.batch.batchNo,
        expiry: item.batch.expiry,
        rack: item.medicine.rack,
        strips: item.strips,
        looseTabs: item.looseTabs,
        freeStrips: item.free ?? 0,
        packSize: safePack,
        packUnit: item.medicine.packUnit,
        gstPct: item.batch.batchGstRate ?? item.medicine.gstPct,
        mrp: round2(item.batch.mrp),
        unitRate: round2(item.unitRate),
        discPct: round2(item.discPct ?? 0),
        costPerPack,
        totalCost,
        soldAmount,
        profit,
      };
    });

    const billTotalCost = round2(soldItems.reduce((s, x) => s + x.totalCost, 0));
    const billNetProfit = round2(summary.netPayable - billTotalCost);

    const shiftEntry: ShiftBillEntry = {
      invoiceNo,
      shift: 'Counter 01',
      dateKey: todayKey,
      timeLabel: timeStr,
      customerId: effectiveCustomer.id,
      customerName: effectiveCustomer.name,
      billTier,
      tenderChannel,
      itemCount: detailedItems.length,
      totalStrips: summary.totalStrips,
      totalLooseTabs: summary.totalLooseTabs,
      tradeDiscount: summary.tradeDiscount,
      billDiscount: summary.billDiscountAmount,
      netRevenue: summary.netPayable,
      taxableTotal: summary.taxableValue,
      gstTotal: round2(summary.cgstTotal + summary.sgstTotal),
      totalCost: billTotalCost,
      netProfit: billNetProfit,
      items: soldItems,
    };
    setDailySalesLog((prev) => {
      const deduped = prev.filter((entry) => entry.invoiceNo !== shiftEntry.invoiceNo);
      return [...deduped, shiftEntry];
    });

    setReceiptOverride({ format: null, autoPrintNonce: 0 });
    setSaleSuccessSplash({
      invoice: record,
      autoOpenBill: appSettings.sales.autoOpenReceiptAfterSave,
    });
    if (!appSettings.sales.autoOpenReceiptAfterSave) {
      showToast(`Saved Invoice #${invoiceNo} (${formatINR(summary.netPayable)})`);
    }
    setInvoiceCounter(nextCounter);
    setCart([]);
    setBillDiscount({ mode: 'pct', value: appSettings.sales.defaultBillDiscountPct });
    setSelectedCustomerId(WALKIN_CUSTOMER_ID);
    setQuickPhone('');
    setSelectedDoctorId(NONE_DOCTOR_ID);
    setSaleMode(appSettings.sales.defaultPaymentMode === 'khata' ? 'credit' : 'cash');
    setBillTier(appSettings.sales.defaultBillTier);
    setTenderChannel(appSettings.sales.defaultPaymentMode);

    if (isCloudSynced && activeStoreId) {
      void cloudPostInvoice(activeStoreId, {
        batchUpdates: updatedBatchTargets,
        newH1Records: newH1Entries,
        newCustomer: savedNewCustomer,
        customerUpdate: {
          id: effectiveCustomer.id,
          phone: effectiveCustomer.phone,
          khataBalance: nextKhataBalance,
          loyaltyPoints: nextLoyalty,
          lastVisit: 'Today',
        },
        customerTx: newTx,
        nextInvoiceCounter: nextCounter,
        saleEntry: shiftEntry,
      });
    }
    recordActivity({
      category: 'sales',
      title: `Sale Bill ${invoiceNo}`,
      detail: `${effectiveCustomer.name} · ${cart.length} items · ${tenderChannel.toUpperCase()}`,
      actor: currentActorName,
      amount: summary.netPayable,
    });
  }, [
    cart,
    medicines,
    batches,
    invoiceNo,
    invoiceCounter,
    customer,
    customers,
    quickPhone,
    doctor,
    saleMode,
    billTier,
    tenderChannel,
    billDiscount,
    summary,
    appSettings.prefixes.wholesaleSeriesLabel,
    appSettings.prefixes.retailSeriesLabel,
    appSettings.sales.autoOpenReceiptAfterSave,
    appSettings.sales.saleSuccessSound,
    appSettings.sales.defaultBillDiscountPct,
    appSettings.sales.defaultPaymentMode,
    appSettings.sales.defaultBillTier,
    showToast,
    isCloudSynced,
    activeStoreId,
    recordActivity,
    currentActorName,
  ]);

  const handleSaveCustomerRateProfile = useCallback(
    (
      customerId: string,
      profile: { defaultDiscPct: number; defaultBillTier: BillTier; rateNote: string }
    ) => {
      const cleanDisc = Math.min(100, Math.max(0, Number(profile.defaultDiscPct) || 0));
      const cleanNote = (profile.rateNote ?? '').trim().slice(0, 160);
      setCustomers((prev) =>
        prev.map((c) =>
          c.id === customerId
            ? {
                ...c,
                defaultDiscPct: cleanDisc,
                defaultBillTier: profile.defaultBillTier,
                rateNote: cleanNote,
              }
            : c
        )
      );
      if (customerId === selectedCustomerId) {
        setBillTier(profile.defaultBillTier);
        if (cleanDisc > 0) {
          setCart((prev) => prev.map((line) => ({ ...line, discPct: cleanDisc })));
        }
      }
      if (isCloudSynced && activeStoreId && customerId !== WALKIN_CUSTOMER_ID) {
        void cloudUpdateCustomerRateProfile(activeStoreId, customerId, {
          defaultDiscPct: cleanDisc,
          defaultBillTier: profile.defaultBillTier,
          rateNote: cleanNote,
        });
      }
      showToast(
        `Saved rate profile${cleanDisc > 0 ? ` (${cleanDisc}% off)` : ''}${
          isCloudSynced ? ' & synced to cloud' : ''
        }`
      );
    },
    [selectedCustomerId, isCloudSynced, activeStoreId, showToast]
  );

  const handleRepeatCustomerLastBill = useCallback(
    (items: CustomerMedicineMemory[]) => {
      let addedCount = 0;
      for (const mem of items) {
        const med = medicines.find((m) => m.id === mem.medicineId);
        if (!med) continue;
        const batch = pickBestBatchForFastAdd(
          batches,
          med.id,
          appSettings.sales.blockExpiredBatchSale
        );
        if (!batch) continue;
        handleAddToCart(med.id, batch.id, mem.lastStrips, {
          looseTabs: mem.lastLooseTabs,
          customRate: mem.lastUnitRate ?? undefined,
          discPct: mem.lastDiscPct,
          forceExactQty: true,
        });
        addedCount += 1;
      }
      if (addedCount > 0) {
        showToast(`Repeated ${addedCount} medicine(s) at ${customer.name}'s last rates`);
      } else {
        showToast('No items from last bill are currently in stock');
      }
    },
    [
      medicines,
      batches,
      appSettings.sales.blockExpiredBatchSale,
      handleAddToCart,
      customer.name,
      showToast,
    ]
  );

  const handleToggleLooseZeroStrDefault = useCallback(() => {
    setLooseZeroStrDefault((prev) => {
      const next = !prev;
      saveLooseZeroStrDefault(next, activeStoreId);
      showToast(
        next
          ? '0 Strip mode ON — tablet add karne par Strip 0 rahegi, seedha Loose type karein'
          : '0 Strip mode OFF — medicines 1 Strip se add hongi'
      );
      return next;
    });
  }, [activeStoreId, showToast]);

  const handleConfirmComboBill = useCallback(
    (items: ComboBillItemSelection[], billDate: string) => {
      for (const item of items) {
        handleAddToCart(item.med.id, item.batch.id, item.strips, {
          looseTabs: item.looseTabs,
          forceExactQty: true,
        });
      }
      navigateToSalesBilling();
      showToast(
        `Added ${items.length} group item(s)${billDate ? ` · Date ${billDate}` : ''} — payment lein & save karein`
      );
    },
    [handleAddToCart, navigateToSalesBilling, showToast]
  );

  useEffect(() => {
    setLooseZeroStrDefault(loadLooseZeroStrDefault(activeStoreId));
  }, [activeStoreId]);

  const handleSaveAndPrintClick = useCallback(() => {
    if (cart.length === 0) return;
    const zeroQtyLine = cart.find((line) => (line.strips || 0) <= 0 && (line.looseTabs || 0) <= 0);
    if (zeroQtyLine) {
      const zeroMed = medicines.find((m) => m.id === zeroQtyLine.medicineId);
      setFocusedCartLineId(zeroQtyLine.lineId);
      setFocusLineRequest({ lineId: zeroQtyLine.lineId, nonce: Date.now(), field: 'loose' });
      showToast(`Qty enter karein: ${zeroMed?.name ?? 'Item'} (Loose ya Strip 0 hai)`);
      return;
    }
    if (
      appSettings.sales.enforceCreditLimit &&
      (saleMode === 'credit' || tenderChannel === 'khata') &&
      customer.id !== WALKIN_CUSTOMER_ID &&
      customer.creditLimit > 0 &&
      customer.khataBalance + summary.netPayable > customer.creditLimit
    ) {
      showToast(
        `Credit Limit Alert: ${customer.name} limit ${formatINR(customer.creditLimit)} exceeded`
      );
      return;
    }
    if (tenderChannel === 'upi') {
      setUpiQrOpen(true);
    } else {
      finalizeInvoice();
    }
  }, [
    cart,
    medicines,
    appSettings.sales.enforceCreditLimit,
    saleMode,
    tenderChannel,
    customer,
    summary.netPayable,
    showToast,
    finalizeInvoice,
  ]);

  const handleHoldBill = useCallback(() => {
    if (cart.length === 0) return;
    const held: HeldBill = {
      id: `hold-${Date.now()}`,
      heldAt: new Date().toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
      }),
      customerId: selectedCustomerId,
      doctorId: selectedDoctorId,
      saleMode,
      billTier,
      billDiscount,
      items: cart,
      totalAmount: summary.netPayable,
    };
    setHeldBills((prev) => [held, ...prev]);
    setCart([]);
    setBillDiscount({ mode: 'pct', value: 0 });
    showToast(`Bill parked to Hold Queue (${formatINR(summary.netPayable, false)})`);
  }, [cart, selectedCustomerId, selectedDoctorId, saleMode, billTier, billDiscount, summary.netPayable, showToast]);

  const handleResumeHeldBill = useCallback(
    (heldId: string) => {
      const target = heldBills.find((h) => h.id === heldId);
      if (!target) return;
      setCart(target.items);
      setSelectedCustomerId(target.customerId);
      setSelectedDoctorId(target.doctorId);
      setSaleMode(target.saleMode);
      setBillTier(target.billTier ?? 'retail');
      setBillDiscount(target.billDiscount ?? { mode: 'pct', value: 0 });
      setHeldBills((prev) => prev.filter((h) => h.id !== heldId));
      navigateToSalesBilling();
      if (target.items[0]) {
        setFocusedCartLineId(target.items[0].lineId);
        setFocusLineRequest({ lineId: target.items[0].lineId, nonce: Date.now() });
      }
      showToast('Recalled held bill into active POS');
    },
    [heldBills, navigateToTab, showToast]
  );

  // Global POS Keyboard Shortcuts (Zero-Mouse Operation)
  useEffect(() => {
    const anyModalOpen = Boolean(
      quickFinderOpen ||
        saleSuccessSplash ||
        completedInvoice ||
        upiQrOpen ||
        alertsOpen ||
        editDocPatientOpen ||
        createLedgerOpen ||
        rxScannerOpen ||
        scannerOpen ||
        saltAltOpen ||
        posQuickAddOpen ||
        addMedOpen ||
        cloudModalOpen
    );

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setQuickFinderOpen((prev) => !prev);
        return;
      }

      // Universal Back Shortcut: Alt + Left Arrow works everywhere (even inside inputs/modals)
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        handleGoBack();
        return;
      }

      if (e.key === 'Escape' && anyModalOpen) {
        e.preventDefault();
        handleGoBack();
        return;
      }

      if (anyModalOpen) return;

      const target = e.target as HTMLElement | null;
      const inEditable = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
      );

      // Esc Back Shortcut (when no modal/child menu consumed Escape)
      if (e.key === 'Escape' && !e.defaultPrevented && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (inEditable) {
          target?.blur();
          return;
        }
        e.preventDefault();
        handleGoBack();
        return;
      }

      // Backspace Back Shortcut when not typing inside any input
      if (
        e.key === 'Backspace' &&
        !inEditable &&
        !e.defaultPrevented &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        !e.shiftKey
      ) {
        e.preventDefault();
        handleGoBack();
        return;
      }

      // Global shortcut to jump directly to Sale Billing inside Sales
      if (e.key === 'F1' || (e.altKey && (e.key === 'b' || e.key === 'B'))) {
        e.preventDefault();
        navigateToSalesBilling();
        return;
      }

      if (
        activeTab === 'home' &&
        !inEditable &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        (e.key === 's' || e.key === 'S' || e.key === 'b' || e.key === 'B')
      ) {
        e.preventDefault();
        navigateToSalesBilling();
        return;
      }

      const isPosBillingOpen =
        activeTab === 'pos-billing' ||
        (activeTab === 'sales' && currentNav.salesSubTab === 'billing');

      if (!isPosBillingOpen) return;

      if (e.key === 'F2') {
        e.preventDefault();
        setAddMedInitialQuery('');
        setAddMedOpen(true);
      } else if (e.key === 'F3') {
        e.preventDefault();
        setScannerOpen(true);
      } else if (e.key === 'F4') {
        e.preventDefault();
        const focusedLine = cart.find((c) => c.lineId === focusedCartLineId);
        setSaltAltMedId(focusedLine?.medicineId ?? cart[0]?.medicineId ?? null);
        setSaltAltOpen(true);
      } else if (e.key === 'F6') {
        e.preventDefault();
        handleHoldBill();
      } else if (e.key === 'F7') {
        e.preventDefault();
        setEditDocPatientOpen(true);
      } else if (e.key === 'F8' || (e.altKey && (e.key === 'w' || e.key === 'W'))) {
        e.preventDefault();
        handleSelectBillTier(billTier === 'retail' ? 'doctor' : 'retail');
      } else if (e.key === 'F9') {
        e.preventDefault();
        setFocusFieldRequest({ field: 'bill-discount', nonce: Date.now() });
      } else if (
        e.key === 'F10' ||
        ((e.ctrlKey || e.metaKey) && (e.key === 'Enter' || e.key.toLowerCase() === 's'))
      ) {
        e.preventDefault();
        handleSaveAndPrintClick();
      } else if (e.altKey && (e.key === 'h' || e.key === 'H')) {
        e.preventDefault();
        setAlertsOpen(true);
      } else if (e.altKey && (e.key === 'm' || e.key === 'M')) {
        e.preventDefault();
        handleSetSaleMode(saleMode === 'cash' ? 'credit' : 'cash');
      } else if (e.altKey && (e.key === 'p' || e.key === 'P')) {
        e.preventDefault();
        const order: TenderChannel[] = ['cash', 'upi', 'khata'];
        const next = order[(order.indexOf(tenderChannel) + 1) % order.length];
        handleSetTenderChannel(next);
      } else if (e.altKey && (e.key === 'c' || e.key === 'C')) {
        e.preventDefault();
        if (tenderChannel !== 'cash') {
          handleSetTenderChannel('cash');
        }
        setFocusFieldRequest({ field: 'cash-given', nonce: Date.now() });
      } else if (e.altKey && (e.key === 'x' || e.key === 'X')) {
        if (cart.length > 0) {
          e.preventDefault();
          setCart([]);
          setBillDiscount({ mode: 'pct', value: 0 });
          setFocusedCartLineId(null);
          showToast('Current bill cleared');
        }
      } else if (
        !inEditable &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        /^[a-zA-Z0-9]$/.test(e.key)
      ) {
        e.preventDefault();
        setAddMedInitialQuery(e.key);
        setAddMedOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeTab,
    currentNav.salesSubTab,
    navigateToSalesBilling,
    quickFinderOpen,
    saleSuccessSplash,
    completedInvoice,
    upiQrOpen,
    alertsOpen,
    editDocPatientOpen,
    createLedgerOpen,
    rxScannerOpen,
    scannerOpen,
    saltAltOpen,
    addMedOpen,
    posQuickAddOpen,
    cloudModalOpen,
    cart,
    focusedCartLineId,
    billTier,
    saleMode,
    tenderChannel,
    handleGoBack,
    handleHoldBill,
    handleSelectBillTier,
    handleSetSaleMode,
    handleSaveAndPrintClick,
    handleSetTenderChannel,
    showToast,
  ]);

  const handleInwardBatch = useCallback(
    (payload: {
      medicineId: string;
      batchNo: string;
      expiry: string;
      expiryDate: string;
      batchGstRate: 0 | 5 | 12 | 18;
      unitPerPack: number;
      noOfPack: number;
      looseUnit: number;
      purchaseRate: number;
      netRate: number;
      mrp?: number;
      retailRate: number;
      doctorRate: number;
      scheme: string;
      freePacks: number;
      gstMode: 'excl' | 'incl';
      discountPct: number;
      netPurchaseAmount: number;
      supplierName: string;
      invoiceNo?: string;
      invoiceDate?: string;
    }) => {
      const med = medicines.find((m) => m.id === payload.medicineId);
      const existingBatch = batches.find((b) => b.medicineId === payload.medicineId);
      const safePackSize = Math.max(1, payload.unitPerPack);
      const totalUnits =
        (payload.noOfPack + payload.freePacks) * safePackSize + payload.looseUnit;
      const totalPacks = Math.floor(totalUnits / safePackSize);
      const remLoose = totalUnits % safePackSize;

      const now = new Date();
      const todayLabel = now
        .toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
        .replace(/ /g, '-');
      const dueDateLabel = new Date(now.getTime() + 21 * 24 * 60 * 60 * 1000)
        .toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
        .replace(/ /g, '-');
      const billNo =
        payload.invoiceNo?.trim() ||
        `${appSettings.prefixes.grnPrefix.trim() || 'GRN-'}${String(now.getTime()).slice(-6)}`;
      const billDate = payload.invoiceDate?.trim() || todayLabel;
      const supplierClean = payload.supplierName.trim() || 'Wholesale Stockist';

      const derivedMrp =
        (payload.mrp && payload.mrp > 0 ? payload.mrp : undefined) ??
        existingBatch?.mrp ??
        payload.retailRate;

      const newBatch: MedicineBatch = {
        id: `bat-${Date.now()}`,
        medicineId: payload.medicineId,
        batchNo: payload.batchNo,
        expiry: payload.expiry,
        expiryDate: payload.expiryDate,
        mrp: derivedMrp,
        baseRate: payload.retailRate,
        doctorRate: payload.doctorRate,
        ptr: payload.purchaseRate,
        netRate: payload.netRate,
        defaultDiscPct: 0,
        stripsInStock: totalPacks,
        looseTabsInStock: remLoose,
        supplierName: supplierClean,
        status: 'active',
        batchGstRate: payload.batchGstRate,
        scheme: payload.scheme || undefined,
        freePacks: payload.freePacks,
        gstMode: payload.gstMode,
        purchaseDiscountPct: payload.discountPct,
        netPurchaseAmount: payload.netPurchaseAmount,
        purchaseInvoiceNo: billNo,
        purchaseDate: billDate,
      };

      const existingGstin =
        stockists.find(
          (s) =>
            s.supplierName.trim().toLowerCase() === supplierClean.toLowerCase() &&
            s.gstin &&
            s.gstin !== 'N/A'
        )?.gstin ?? 'N/A';
      const createdStockists: StockistPayable[] = [];
      const updatedStockists: StockistPayable[] = [];
      const existingStkIdx = stockists.findIndex(
        (s) =>
          s.supplierName.trim().toLowerCase() === supplierClean.toLowerCase() &&
          s.invoiceNo.trim().toLowerCase() === billNo.toLowerCase()
      );
      if (existingStkIdx >= 0 && stockists[existingStkIdx].status !== 'settled') {
        const existing = stockists[existingStkIdx];
        const nextAmt = round2(existing.amount + payload.netPurchaseAmount);
        const updated: StockistPayable = {
          ...existing,
          amount: nextAmt,
          status:
            existing.paidAmount >= nextAmt
              ? 'settled'
              : existing.paidAmount > 0
              ? 'partial'
              : 'pending',
        };
        updatedStockists.push(updated);
        setStockists((prev) => prev.map((s, idx) => (idx === existingStkIdx ? updated : s)));
      } else if (existingStkIdx < 0) {
        const newStk: StockistPayable = {
          id: `stk-${Date.now()}`,
          supplierName: supplierClean,
          gstin: existingGstin,
          invoiceNo: billNo,
          invoiceDate: billDate,
          dueDate: dueDateLabel,
          amount: round2(payload.netPurchaseAmount),
          paidAmount: 0,
          status: payload.netPurchaseAmount > 0 ? 'pending' : 'settled',
        };
        createdStockists.push(newStk);
        setStockists((prev) => [newStk, ...prev]);
      }

      setBatches((prev) => [newBatch, ...prev]);
      if (isCloudSynced && activeStoreId) {
        void cloudSaveMedicinesAndBatches(
          activeStoreId,
          [],
          [newBatch],
          createdStockists,
          updatedStockists
        );
      }
      showToast(
        `GRN Saved: +${totalPacks} Packs${remLoose > 0 ? ` + ${remLoose} Units` : ''} of ${
          med?.name ?? 'medicine'
        } · Bill #${billNo} (${formatINR(payload.netPurchaseAmount)})`
      );
    },
    [medicines, batches, stockists, appSettings.prefixes.grnPrefix, isCloudSynced, activeStoreId, showToast]
  );

  const handleUpdateBatch = useCallback(
    (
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
      }
    ) => {
      const med = medicines.find((m) => m.id === medicineId);
      const nextInvoiceNo = updates.purchaseInvoiceNo?.trim() || undefined;
      const nextPurchaseDate = updates.purchaseDate?.trim() || undefined;
      setBatches((prev) =>
        prev.map((b) =>
          b.id === batchId
            ? {
                ...b,
                stripsInStock: Math.max(0, updates.stripsInStock),
                looseTabsInStock: Math.max(0, updates.looseTabsInStock),
                mrp: updates.mrp,
                ptr: updates.ptr,
                netRate: updates.netRate,
                baseRate: updates.baseRate,
                doctorRate: updates.doctorRate,
                expiry: updates.expiry,
                expiryDate: updates.expiryDate,
                supplierName: updates.supplierName,
                ...(nextInvoiceNo ? { purchaseInvoiceNo: nextInvoiceNo } : {}),
                ...(nextPurchaseDate ? { purchaseDate: nextPurchaseDate } : {}),
              }
            : b
        )
      );
      setMedicines((prev) =>
        prev.map((m) => (m.id === medicineId ? { ...m, rack: updates.rack } : m))
      );
      if (isCloudSynced && activeStoreId) {
        void cloudUpdateBatchAndRack(
          activeStoreId,
          batchId,
          medicineId,
          {
            ...updates,
            purchaseInvoiceNo: nextInvoiceNo,
            purchaseDate: nextPurchaseDate,
          },
          med?.rack
        );
      }
      showToast(
        `Updated stock & details for ${med?.name ?? 'medicine'}: ${updates.stripsInStock} Strips`
      );
    },
    [medicines, isCloudSynced, activeStoreId, showToast]
  );

  const handleUpdateMedicineSalts = useCallback(
    (
      updates: Array<{
        id: string;
        salt: string;
        manufacturer?: string;
        schedule?: ScheduleType;
      }>,
      toastText?: string
    ) => {
      if (updates.length === 0) return;
      const updateMap = new Map(
        updates.map((u) => [
          u.id,
          {
            ...u,
            saltGroupKey: buildSaltGroupKey(u.salt),
          },
        ])
      );
      setMedicines((prev) =>
        prev.map((m) => {
          const patch = updateMap.get(m.id);
          if (!patch) return m;
          return {
            ...m,
            salt: patch.salt,
            saltGroupKey: patch.saltGroupKey,
            ...(patch.manufacturer ? { manufacturer: patch.manufacturer } : {}),
            ...(patch.schedule ? { schedule: patch.schedule } : {}),
          };
        })
      );
      if (isCloudSynced && activeStoreId) {
        void cloudUpdateMedicineSalts(
          activeStoreId,
          Array.from(updateMap.values()).map((u) => ({
            id: u.id,
            salt: u.salt,
            saltGroupKey: u.saltGroupKey,
            manufacturer: u.manufacturer,
            schedule: u.schedule,
          }))
        );
      }
      showToast(
        toastText ||
          `Updated ${updates.length} medicine${updates.length > 1 ? 's' : ''}`
      );
    },
    [isCloudSynced, activeStoreId, showToast]
  );

  const handleDeleteBatch = useCallback(
    (batchId: string) => {
      const target = batches.find((b) => b.id === batchId);
      const med = target ? medicines.find((m) => m.id === target.medicineId) : undefined;
      setBatches((prev) => prev.filter((b) => b.id !== batchId));
      setCart((prev) => prev.filter((line) => line.batchId !== batchId));
      if (isCloudSynced && activeStoreId) {
        void cloudDeleteBatch(activeStoreId, batchId);
      }
      if (target) {
        showToast(`Deleted batch #${target.batchNo}${med ? ` (${med.name})` : ''}`);
      }
    },
    [batches, medicines, isCloudSynced, activeStoreId, showToast]
  );

  const handleCreateMedicineWithBatch = useCallback(
    (payload: {
      name: string;
      manufacturer: string;
      salt: string;
      rack: string;
      packSize: number;
      packUnit: string;
      schedule: ScheduleType;
      gstPct: 0 | 5 | 12 | 18;
      batchNo: string;
      expiry: string;
      expiryDate: string;
      noOfPack: number;
      looseUnit: number;
      purchaseRate: number;
      netRate: number;
      mrp?: number;
      retailRate: number;
      doctorRate: number;
      scheme: string;
      freePacks: number;
      gstMode: 'excl' | 'incl';
      discountPct: number;
      netPurchaseAmount: number;
      supplierName: string;
      invoiceNo?: string;
      invoiceDate?: string;
    }) => {
      const normMedKey = payload.name.trim().toLowerCase().replace(/\s+/g, ' ');
      const existingMed = medicines.find(
        (m) => m.name.trim().toLowerCase().replace(/\s+/g, ' ') === normMedKey
      );
      const medId = existingMed ? existingMed.id : `med-${Date.now()}`;
      const safePackSize = Math.max(1, existingMed ? existingMed.packSize : payload.packSize);
      const totalUnits =
        (payload.noOfPack + payload.freePacks) * safePackSize + payload.looseUnit;
      const totalPacks = Math.floor(totalUnits / safePackSize);
      const remLoose = totalUnits % safePackSize;
      const derivedMrp =
        (payload.mrp && payload.mrp > 0 ? payload.mrp : undefined) ?? payload.retailRate;

      const now = new Date();
      const todayLabel = now
        .toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
        .replace(/ /g, '-');
      const dueDateLabel = new Date(now.getTime() + 21 * 24 * 60 * 60 * 1000)
        .toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
        .replace(/ /g, '-');
      const billNo =
        payload.invoiceNo?.trim() ||
        `${appSettings.prefixes.grnPrefix.trim() || 'GRN-'}${String(now.getTime()).slice(-6)}`;
      const billDate = payload.invoiceDate?.trim() || todayLabel;
      const supplierClean = payload.supplierName.trim() || 'Wholesale Stockist';

      const newMed: Medicine | null = existingMed
        ? null
        : {
            id: medId,
            name: payload.name,
            manufacturer: payload.manufacturer,
            salt: payload.salt,
            saltGroupKey: payload.salt.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
            rack: payload.rack,
            packSize: safePackSize,
            packUnit: payload.packUnit,
            schedule: payload.schedule,
            hsn: '3004',
            gstPct: payload.gstPct,
            barcode: `890${Math.floor(1000000000 + Math.random() * 8999999999)}`,
          };
      const existingSaltPatch =
        existingMed &&
        payload.salt &&
        !isMissingOrPlaceholderSalt(existingMed.name, payload.salt) &&
        isMissingOrPlaceholderSalt(existingMed.name, existingMed.salt)
          ? {
              id: existingMed.id,
              salt: payload.salt.trim(),
              saltGroupKey: buildSaltGroupKey(payload.salt.trim()),
              ...(payload.manufacturer &&
              payload.manufacturer !== 'Generic' &&
              (!existingMed.manufacturer || existingMed.manufacturer === 'Generic')
                ? { manufacturer: payload.manufacturer.trim() }
                : {}),
              schedule: payload.schedule,
            }
          : null;

      const newBatch: MedicineBatch = {
        id: `bat-${Date.now()}`,
        medicineId: medId,
        batchNo: payload.batchNo,
        expiry: payload.expiry,
        expiryDate: payload.expiryDate,
        mrp: derivedMrp,
        baseRate: payload.retailRate,
        doctorRate: payload.doctorRate,
        ptr: payload.purchaseRate,
        netRate: payload.netRate,
        defaultDiscPct: 0,
        stripsInStock: totalPacks,
        looseTabsInStock: remLoose,
        supplierName: supplierClean,
        status: 'active',
        batchGstRate: payload.gstPct,
        scheme: payload.scheme || undefined,
        freePacks: payload.freePacks,
        gstMode: payload.gstMode,
        purchaseDiscountPct: payload.discountPct,
        netPurchaseAmount: payload.netPurchaseAmount,
        purchaseInvoiceNo: billNo,
        purchaseDate: billDate,
      };

      const existingGstin =
        stockists.find(
          (s) =>
            s.supplierName.trim().toLowerCase() === supplierClean.toLowerCase() &&
            s.gstin &&
            s.gstin !== 'N/A'
        )?.gstin ?? 'N/A';
      const createdStockists: StockistPayable[] = [];
      const updatedStockists: StockistPayable[] = [];
      const existingStkIdx = stockists.findIndex(
        (s) =>
          s.supplierName.trim().toLowerCase() === supplierClean.toLowerCase() &&
          s.invoiceNo.trim().toLowerCase() === billNo.toLowerCase()
      );
      if (existingStkIdx >= 0 && stockists[existingStkIdx].status !== 'settled') {
        const existing = stockists[existingStkIdx];
        const nextAmt = round2(existing.amount + payload.netPurchaseAmount);
        const updated: StockistPayable = {
          ...existing,
          amount: nextAmt,
          status:
            existing.paidAmount >= nextAmt
              ? 'settled'
              : existing.paidAmount > 0
              ? 'partial'
              : 'pending',
        };
        updatedStockists.push(updated);
        setStockists((prev) => prev.map((s, idx) => (idx === existingStkIdx ? updated : s)));
      } else if (existingStkIdx < 0) {
        const newStk: StockistPayable = {
          id: `stk-${Date.now()}`,
          supplierName: supplierClean,
          gstin: existingGstin,
          invoiceNo: billNo,
          invoiceDate: billDate,
          dueDate: dueDateLabel,
          amount: round2(payload.netPurchaseAmount),
          paidAmount: 0,
          status: payload.netPurchaseAmount > 0 ? 'pending' : 'settled',
        };
        createdStockists.push(newStk);
        setStockists((prev) => [newStk, ...prev]);
      }

      if (newMed) {
        setMedicines((prev) => [newMed, ...prev]);
      } else if (existingSaltPatch) {
        setMedicines((prev) =>
          prev.map((m) =>
            m.id === existingSaltPatch.id
              ? {
                  ...m,
                  salt: existingSaltPatch.salt,
                  saltGroupKey: existingSaltPatch.saltGroupKey,
                  ...(existingSaltPatch.manufacturer
                    ? { manufacturer: existingSaltPatch.manufacturer }
                    : {}),
                  ...(existingSaltPatch.schedule ? { schedule: existingSaltPatch.schedule } : {}),
                }
              : m
          )
        );
      }
      setBatches((prev) => [newBatch, ...prev]);
      if (isCloudSynced && activeStoreId) {
        void cloudSaveMedicinesAndBatches(
          activeStoreId,
          newMed ? [newMed] : [],
          [newBatch],
          createdStockists,
          updatedStockists
        );
        if (existingSaltPatch) {
          void cloudUpdateMedicineSalts(activeStoreId, [existingSaltPatch]);
        }
      }
      showToast(
        `${existingMed ? 'Added Batch to ' : 'Added '}${existingMed ? existingMed.name : payload.name} (${totalPacks} Packs${
          remLoose > 0 ? ` + ${remLoose} Units` : ''
        }) · Bill #${billNo} · ${formatINR(payload.netPurchaseAmount)}`
      );
    },
    [medicines, stockists, appSettings.prefixes.grnPrefix, isCloudSynced, activeStoreId, showToast]
  );

  const openPosQuickAdd = useCallback((seed?: PosQuickAddSeed) => {
    setPosQuickAddSeed(seed ?? null);
    setPosQuickAddOpen(true);
  }, []);

  const handleInstantPosAddAndSell = useCallback(
    (payload: InstantPosAddPayload) => {
      const normMedKey = payload.name.trim().toLowerCase().replace(/\s+/g, ' ');
      const existingMed =
        (payload.existingMedicineId
          ? medicines.find((m) => m.id === payload.existingMedicineId)
          : undefined) ??
        medicines.find(
          (m) => m.name.trim().toLowerCase().replace(/\s+/g, ' ') === normMedKey
        );

      const now = Date.now();
      const randSuffix = Math.random().toString(36).slice(2, 5);
      const medId = existingMed ? existingMed.id : `med-${now}-${randSuffix}`;
      const safePackSize = Math.max(
        1,
        Math.min(10000, existingMed ? existingMed.packSize : Math.round(payload.packSize || 10))
      );
      const cleanName = payload.name.trim() || existingMed?.name || 'Counter Item';
      const cleanSalt = payload.salt.trim() || cleanName;
      const cleanMfg = payload.manufacturer.trim() || 'Generic';
      const cleanRack = payload.rack.trim() || 'COUNTER';

      const newMed: Medicine | null = existingMed
        ? null
        : {
            id: medId,
            name: cleanName,
            manufacturer: cleanMfg,
            salt: cleanSalt,
            saltGroupKey: buildSaltGroupKey(cleanSalt),
            rack: cleanRack,
            packSize: safePackSize,
            packUnit: payload.packUnit.trim() || 'Tab',
            schedule: payload.schedule || 'OTC',
            hsn: payload.hsn.trim() || '3004',
            gstPct: payload.gstPct,
            barcode: `890${Math.floor(1000000000 + Math.random() * 8999999999)}`,
          };

      const existingSaltPatch =
        existingMed &&
        payload.salt.trim() &&
        !isMissingOrPlaceholderSalt(existingMed.name, payload.salt) &&
        isMissingOrPlaceholderSalt(existingMed.name, existingMed.salt)
          ? {
              id: existingMed.id,
              salt: payload.salt.trim(),
              saltGroupKey: buildSaltGroupKey(payload.salt.trim()),
              ...(cleanMfg !== 'Generic' &&
              (!existingMed.manufacturer || existingMed.manufacturer === 'Generic')
                ? { manufacturer: cleanMfg }
                : {}),
              schedule: existingMed.schedule,
            }
          : null;

      const sellStrips = Math.max(0, Math.floor(payload.sellStrips));
      const sellLooseTabs =
        safePackSize > 1
          ? Math.max(0, Math.min(safePackSize - 1, Math.floor(payload.sellLooseTabs)))
          : 0;
      const effectiveSellStrips = sellStrips === 0 && sellLooseTabs === 0 ? 1 : sellStrips;
      const minStockPacks = Math.max(
        1,
        effectiveSellStrips + (sellLooseTabs > 0 ? 1 : 0)
      );
      const finalStockPacks = Math.max(minStockPacks, Math.floor(payload.stockPacks || minStockPacks));

      const todayLabel = new Date()
        .toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
        .replace(/ /g, '-');

      const newBatch: MedicineBatch = {
        id: `bat-${now}-${randSuffix}`,
        medicineId: medId,
        batchNo: payload.batchNo.trim().toUpperCase() || `POS${String(now).slice(-6)}`,
        expiry: payload.expiry.trim() || '12/27',
        expiryDate: payload.expiryDate || '2027-12-28',
        mrp: round2(Math.max(0.01, payload.mrp)),
        baseRate: round2(Math.max(0.01, payload.retailRate)),
        doctorRate: round2(Math.max(0.01, payload.doctorRate)),
        ptr: round2(Math.max(0.01, payload.ptr)),
        netRate: round2(Math.max(0.01, payload.ptr)),
        defaultDiscPct: 0,
        stripsInStock: finalStockPacks,
        looseTabsInStock: 0,
        supplierName: payload.supplierName.trim() || 'Direct Counter Purchase',
        status: 'active',
        batchGstRate: existingMed ? existingMed.gstPct : payload.gstPct,
        gstMode: 'incl',
        purchaseDate: todayLabel,
      };

      const targetMedForMemory: Medicine = newMed
        ? newMed
        : existingSaltPatch
        ? {
            ...existingMed!,
            salt: existingSaltPatch.salt,
            saltGroupKey: existingSaltPatch.saltGroupKey,
            ...(existingSaltPatch.manufacturer
              ? { manufacturer: existingSaltPatch.manufacturer }
              : {}),
          }
        : existingMed!;

      if (newMed) {
        setMedicines((prev) => [newMed, ...prev]);
      } else if (existingSaltPatch) {
        setMedicines((prev) =>
          prev.map((m) =>
            m.id === existingSaltPatch.id
              ? {
                  ...m,
                  salt: existingSaltPatch.salt,
                  saltGroupKey: existingSaltPatch.saltGroupKey,
                  ...(existingSaltPatch.manufacturer
                    ? { manufacturer: existingSaltPatch.manufacturer }
                    : {}),
                }
              : m
          )
        );
      }

      setBatches((prev) => [newBatch, ...prev]);
      syncBatchesIntoMemory([newBatch], [targetMedForMemory]);

      if (isCloudSynced && activeStoreId) {
        void cloudSaveMedicinesAndBatches(
          activeStoreId,
          newMed ? [newMed] : [],
          [newBatch],
          [],
          []
        );
        if (existingSaltPatch) {
          void cloudUpdateMedicineSalts(activeStoreId, [existingSaltPatch]);
        }
      }

      const targetLineId = `line-${now}-${Math.random().toString(36).slice(2, 6)}`;
      setCart((prev) => [
        ...prev,
        {
          lineId: targetLineId,
          medicineId: medId,
          batchId: newBatch.id,
          strips: effectiveSellStrips,
          looseTabs: sellLooseTabs,
          discPct: 0,
          discMode: 'pct',
          discAmt: 0,
        },
      ]);
      setFocusedCartLineId(targetLineId);
      setFocusLineRequest({ lineId: targetLineId, nonce: now });
      playAddItemPopSound(appSettings.sales.saleSuccessSound !== false);
      triggerTapHaptic();

      const qtySummary = `${effectiveSellStrips} ${targetMedForMemory.packUnit}${
        sellLooseTabs > 0 ? ` + ${sellLooseTabs} Loose` : ''
      }`;
      showToast(
        `Added ${targetMedForMemory.name} (#${newBatch.batchNo}) to Stock & Bill · ${qtySummary}`
      );
    },
    [medicines, isCloudSynced, activeStoreId, appSettings.sales.saleSuccessSound, showToast]
  );

  const handleBulkInwardGrn = useCallback(
    (
      items: Array<
        | {
            kind: 'existing';
            medicineId: string;
            salt?: string;
            manufacturer?: string;
            schedule?: ScheduleType;
            hsn?: string;
            forceMetaUpdate?: boolean;
            batchNo: string;
            expiry: string;
            expiryDate: string;
            batchGstRate: 0 | 5 | 12 | 18;
            unitPerPack: number;
            noOfPack: number;
            looseUnit: number;
            purchaseRate: number;
            netRate: number;
            mrp?: number;
            retailRate: number;
            doctorRate: number;
            scheme: string;
            freePacks: number;
            gstMode: 'excl' | 'incl';
            discountPct: number;
            netPurchaseAmount: number;
            supplierName: string;
            invoiceNo?: string;
            invoiceDate?: string;
            markBillSettled?: boolean;
          }
        | {
            kind: 'new-med';
            name: string;
            manufacturer: string;
            salt: string;
            hsn?: string;
            rack: string;
            packSize: number;
            packUnit: string;
            schedule: ScheduleType;
            gstPct: 0 | 5 | 12 | 18;
            batchNo: string;
            expiry: string;
            expiryDate: string;
            noOfPack: number;
            looseUnit: number;
            purchaseRate: number;
            netRate: number;
            mrp?: number;
            retailRate: number;
            doctorRate: number;
            scheme: string;
            freePacks: number;
            gstMode: 'excl' | 'incl';
            discountPct: number;
            netPurchaseAmount: number;
            supplierName: string;
            invoiceNo?: string;
            invoiceDate?: string;
            markBillSettled?: boolean;
          }
      >
    ) => {
      if (items.length === 0) return;

      const addedMeds: Medicine[] = [];
      const addedBatches: MedicineBatch[] = [];
      const existingMedSaltPatches: Array<{
        id: string;
        salt: string;
        saltGroupKey: string;
        manufacturer?: string;
        schedule?: ScheduleType;
        hsn?: string;
      }> = [];
      let totalAmt = 0;

      const now = new Date();
      const todayLabel = now
        .toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
        .replace(/ /g, '-');
      const dueDateLabel = new Date(now.getTime() + 21 * 24 * 60 * 60 * 1000)
        .toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
        .replace(/ /g, '-');
      const defaultBillNo = `${appSettings.prefixes.grnPrefix.trim() || 'GRN-'}${String(
        now.getTime()
      ).slice(-6)}`;

      const billAccumMap = new Map<
        string,
        {
          supplierName: string;
          invoiceNo: string;
          invoiceDate: string;
          amount: number;
          markSettled: boolean;
        }
      >();

      const medByNormName = new Map<string, Medicine>();
      medicines.forEach((m) => {
        const key = m.name.trim().toLowerCase().replace(/\s+/g, ' ');
        if (key && !medByNormName.has(key)) {
          medByNormName.set(key, m);
        }
      });

      items.forEach((item, idx) => {
        totalAmt += item.netPurchaseAmount;
        const ts = `${Date.now()}-${idx}`;
        const itemBillNo = item.invoiceNo?.trim() || defaultBillNo;
        const itemBillDate = item.invoiceDate?.trim() || todayLabel;
        const supplierClean = item.supplierName.trim() || 'Wholesale Stockist';

        const billMapKey = `${supplierClean.toLowerCase()}__${itemBillNo.toLowerCase()}`;
        const prevAcc = billAccumMap.get(billMapKey);
        if (prevAcc) {
          prevAcc.amount = round2(prevAcc.amount + item.netPurchaseAmount);
          if (item.markBillSettled) {
            prevAcc.markSettled = true;
          }
        } else {
          billAccumMap.set(billMapKey, {
            supplierName: supplierClean,
            invoiceNo: itemBillNo,
            invoiceDate: itemBillDate,
            amount: round2(item.netPurchaseAmount),
            markSettled: Boolean(item.markBillSettled),
          });
        }

        if (item.kind === 'existing') {
          const existingMed = medicines.find((m) => m.id === item.medicineId);
          if (existingMed) {
            const cleanSalt = item.salt?.trim() ?? '';
            const hasValidNewSalt = Boolean(cleanSalt && !isMissingOrPlaceholderSalt(existingMed.name, cleanSalt));
            const needsMissingSaltFill =
              hasValidNewSalt && isMissingOrPlaceholderSalt(existingMed.name, existingMed.salt);
            const saltChanged = hasValidNewSalt && cleanSalt !== existingMed.salt;
            const cleanMfg = item.manufacturer?.trim() ?? '';
            const mfgChanged =
              Boolean(cleanMfg) &&
              cleanMfg !== existingMed.manufacturer &&
              (Boolean(item.forceMetaUpdate) ||
                (cleanMfg !== 'Generic' &&
                  (!existingMed.manufacturer || existingMed.manufacturer === 'Generic')));
            const scheduleChanged =
              Boolean(item.schedule) &&
              item.schedule !== existingMed.schedule &&
              Boolean(item.forceMetaUpdate);
            const cleanHsn = item.hsn?.trim() ?? '';
            const hsnChanged =
              Boolean(cleanHsn) && cleanHsn !== (existingMed.hsn ?? '') && Boolean(item.forceMetaUpdate);

            if (
              needsMissingSaltFill ||
              (item.forceMetaUpdate && (saltChanged || mfgChanged || scheduleChanged || hsnChanged))
            ) {
              const finalSalt = hasValidNewSalt ? cleanSalt : existingMed.salt;
              existingMedSaltPatches.push({
                id: existingMed.id,
                salt: finalSalt,
                saltGroupKey: buildSaltGroupKey(finalSalt),
                ...(mfgChanged ? { manufacturer: cleanMfg } : {}),
                ...(scheduleChanged && item.schedule ? { schedule: item.schedule } : {}),
                ...(hsnChanged ? { hsn: cleanHsn } : {}),
              });
            }
          }

          const existingBatch = batches.find((b) => b.medicineId === item.medicineId);
          const safePackSize = Math.max(1, item.unitPerPack);
          const totalUnits =
            (item.noOfPack + item.freePacks) * safePackSize + item.looseUnit;
          const totalPacks = Math.floor(totalUnits / safePackSize);
          const remLoose = totalUnits % safePackSize;
          const derivedMrp =
            (item.mrp && item.mrp > 0 ? item.mrp : undefined) ??
            existingBatch?.mrp ??
            item.retailRate;

          addedBatches.push({
            id: `bat-${ts}`,
            medicineId: item.medicineId,
            batchNo: item.batchNo,
            expiry: item.expiry,
            expiryDate: item.expiryDate,
            mrp: derivedMrp,
            baseRate: item.retailRate,
            doctorRate: item.doctorRate,
            ptr: item.purchaseRate,
            netRate: item.netRate,
            defaultDiscPct: 0,
            stripsInStock: totalPacks,
            looseTabsInStock: remLoose,
            supplierName: supplierClean,
            status: 'active',
            batchGstRate: item.batchGstRate,
            scheme: item.scheme || undefined,
            freePacks: item.freePacks,
            gstMode: item.gstMode,
            purchaseDiscountPct: item.discountPct,
            netPurchaseAmount: item.netPurchaseAmount,
            purchaseInvoiceNo: itemBillNo,
            purchaseDate: itemBillDate,
          });
        } else {
          const normKey = item.name.trim().toLowerCase().replace(/\s+/g, ' ');
          const matchedExistingMed = normKey ? medByNormName.get(normKey) : undefined;
          const medId = matchedExistingMed ? matchedExistingMed.id : `med-${ts}`;
          const safePackSize = Math.max(1, matchedExistingMed ? matchedExistingMed.packSize : item.packSize);
          const totalUnits =
            (item.noOfPack + item.freePacks) * safePackSize + item.looseUnit;
          const totalPacks = Math.floor(totalUnits / safePackSize);
          const remLoose = totalUnits % safePackSize;
          const derivedMrp =
            (item.mrp && item.mrp > 0 ? item.mrp : undefined) ?? item.retailRate;

          if (!matchedExistingMed) {
            const newMed: Medicine = {
              id: medId,
              name: item.name,
              manufacturer: item.manufacturer,
              salt: item.salt,
              saltGroupKey: item.salt.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
              rack: item.rack,
              packSize: safePackSize,
              packUnit: item.packUnit,
              schedule: item.schedule,
              hsn: item.hsn?.trim() || '3004',
              gstPct: item.gstPct,
              barcode: `890${Math.floor(1000000000 + Math.random() * 8999999999)}`,
            };
            addedMeds.push(newMed);
            if (normKey) {
              medByNormName.set(normKey, newMed);
            }
          } else if (
            item.salt &&
            !isMissingOrPlaceholderSalt(matchedExistingMed.name, item.salt) &&
            isMissingOrPlaceholderSalt(matchedExistingMed.name, matchedExistingMed.salt)
          ) {
            const isAlreadyQueuedInAdded = addedMeds.some((m) => m.id === matchedExistingMed.id);
            if (!isAlreadyQueuedInAdded && !existingMedSaltPatches.some((p) => p.id === matchedExistingMed.id)) {
              existingMedSaltPatches.push({
                id: matchedExistingMed.id,
                salt: item.salt.trim(),
                saltGroupKey: buildSaltGroupKey(item.salt.trim()),
                ...(item.manufacturer &&
                item.manufacturer !== 'Generic' &&
                (!matchedExistingMed.manufacturer || matchedExistingMed.manufacturer === 'Generic')
                  ? { manufacturer: item.manufacturer.trim() }
                  : {}),
                ...(item.schedule ? { schedule: item.schedule } : {}),
              });
            }
          }

          addedBatches.push({
            id: `bat-${ts}`,
            medicineId: medId,
            batchNo: item.batchNo,
            expiry: item.expiry,
            expiryDate: item.expiryDate,
            mrp: derivedMrp,
            baseRate: item.retailRate,
            doctorRate: item.doctorRate,
            ptr: item.purchaseRate,
            netRate: item.netRate,
            defaultDiscPct: 0,
            stripsInStock: totalPacks,
            looseTabsInStock: remLoose,
            supplierName: supplierClean,
            status: 'active',
            batchGstRate: item.gstPct,
            scheme: item.scheme || undefined,
            freePacks: item.freePacks,
            gstMode: item.gstMode,
            purchaseDiscountPct: item.discountPct,
            netPurchaseAmount: item.netPurchaseAmount,
            purchaseInvoiceNo: itemBillNo,
            purchaseDate: itemBillDate,
          });
        }
      });

      const createdStockists: StockistPayable[] = [];
      const updatedStockistsForCloudAmt: StockistPayable[] = [];
      const settledUpdatedStockists: StockistPayable[] = [];
      let settledBillCount = 0;

      let nextStockistsList = [...stockists];
      billAccumMap.forEach((billInfo, idxKey) => {
        const existingIdx = nextStockistsList.findIndex(
          (s) =>
            s.supplierName.trim().toLowerCase() === billInfo.supplierName.toLowerCase() &&
            s.invoiceNo.trim().toLowerCase() === billInfo.invoiceNo.toLowerCase()
        );
        const settledDaybookEntries: DaybookEntry[] = [];
        const nowForPaid = new Date();
        const paidDateKey = getLocalDateKey(nowForPaid);
        const paidTimeLabel = nowForPaid.toLocaleTimeString('en-IN', {
          hour: '2-digit',
          minute: '2-digit',
        });
        if (existingIdx >= 0 && nextStockistsList[existingIdx].status !== 'settled') {
          const existing = nextStockistsList[existingIdx];
          const updatedAmount = round2(existing.amount + billInfo.amount);
          const nextPaidAmount = billInfo.markSettled
            ? updatedAmount
            : existing.paidAmount;
          const nextStatus: StockistPayable['status'] =
            nextPaidAmount >= updatedAmount
              ? 'settled'
              : nextPaidAmount > 0
              ? 'partial'
              : 'pending';
          const needsStep2PaidUpdate =
            billInfo.markSettled &&
            nextStatus === 'settled' &&
            existing.paidAmount !== nextPaidAmount;
          const step1Status: StockistPayable['status'] = needsStep2PaidUpdate
            ? existing.paidAmount > 0
              ? 'partial'
              : 'pending'
            : nextStatus;
          const updated: StockistPayable = {
            ...existing,
            amount: updatedAmount,
            paidAmount: nextPaidAmount,
            status: nextStatus,
          };
          nextStockistsList[existingIdx] = updated;
          updatedStockistsForCloudAmt.push({
            ...existing,
            amount: updatedAmount,
            status: step1Status,
          });
          if (needsStep2PaidUpdate) {
            settledUpdatedStockists.push(updated);
            settledBillCount += 1;
            const deltaPaid = round2(Math.max(0, nextPaidAmount - existing.paidAmount));
            if (deltaPaid > 0) {
              settledDaybookEntries.push({
                id: `db-stk-${Date.now()}-${settledDaybookEntries.length}`,
                dateKey: paidDateKey,
                timeLabel: paidTimeLabel,
                title: `Paid Distributor: ${billInfo.supplierName} (#${billInfo.invoiceNo})`.slice(0, 160),
                category: 'cash-out',
                mode: 'upi',
                amount: deltaPaid,
              });
            }
          } else if (billInfo.markSettled && nextStatus === 'settled') {
            settledBillCount += 1;
          }
        } else if (existingIdx < 0) {
          const existingGstin =
            nextStockistsList.find(
              (s) =>
                s.supplierName.trim().toLowerCase() === billInfo.supplierName.toLowerCase() &&
                s.gstin &&
                s.gstin !== 'N/A'
            )?.gstin ?? 'N/A';
          const isSettledNow = billInfo.markSettled || billInfo.amount <= 0;
          const newStk: StockistPayable = {
            id: `stk-${Date.now()}-${createdStockists.length}-${idxKey.length}`,
            supplierName: billInfo.supplierName,
            gstin: existingGstin,
            invoiceNo: billInfo.invoiceNo,
            invoiceDate: billInfo.invoiceDate,
            dueDate: dueDateLabel,
            amount: billInfo.amount,
            paidAmount: isSettledNow ? billInfo.amount : 0,
            status: isSettledNow ? 'settled' : 'pending',
          };
          nextStockistsList = [newStk, ...nextStockistsList];
          createdStockists.push(newStk);
          if (billInfo.markSettled && billInfo.amount > 0) {
            settledBillCount += 1;
            settledDaybookEntries.push({
              id: `db-stk-${Date.now()}-${settledDaybookEntries.length}-new`,
              dateKey: paidDateKey,
              timeLabel: paidTimeLabel,
              title: `Paid Distributor: ${billInfo.supplierName} (#${billInfo.invoiceNo})`.slice(0, 160),
              category: 'cash-out',
              mode: 'upi',
              amount: round2(billInfo.amount),
            });
          }
        }
        if (settledDaybookEntries.length > 0) {
          setDaybookEntries((prev) => [...settledDaybookEntries, ...prev]);
          if (isCloudSynced && activeStoreId) {
            settledDaybookEntries.forEach((entry) => {
              void cloudAddDaybookEntry(activeStoreId, entry);
            });
          }
        }
      });

      if (addedMeds.length > 0 || existingMedSaltPatches.length > 0) {
        const patchMap = new Map(existingMedSaltPatches.map((p) => [p.id, p]));
        setMedicines((prev) => [
          ...addedMeds,
          ...prev.map((m) => {
            const p = patchMap.get(m.id);
            if (!p) return m;
            return {
              ...m,
              salt: p.salt,
              saltGroupKey: p.saltGroupKey,
              ...(p.manufacturer ? { manufacturer: p.manufacturer } : {}),
              ...(p.schedule ? { schedule: p.schedule } : {}),
              ...(p.hsn ? { hsn: p.hsn } : {}),
            };
          }),
        ]);
      }
      setBatches((prev) => [...addedBatches, ...prev]);
      if (createdStockists.length > 0 || updatedStockistsForCloudAmt.length > 0) {
        setStockists(nextStockistsList);
      }
      if (isCloudSynced && activeStoreId) {
        void cloudSaveMedicinesAndBatches(
          activeStoreId,
          addedMeds,
          addedBatches,
          createdStockists,
          updatedStockistsForCloudAmt
        ).then(() => {
          settledUpdatedStockists.forEach((s) => {
            void cloudSettleStockist(activeStoreId, s.id, s.paidAmount, 'settled');
          });
        });
        if (existingMedSaltPatches.length > 0) {
          void cloudUpdateMedicineSalts(activeStoreId, existingMedSaltPatches);
        }
      }
      showToast(
        `GRN Submitted: ${addedBatches.length} item${
          addedBatches.length > 1 ? 's' : ''
        } added to stock (${formatINR(totalAmt)})${
          settledBillCount > 0 ? ' · Bill Settled (Paid ✓)' : ''
        }`
      );
    },
    [medicines, batches, stockists, appSettings.prefixes.grnPrefix, isCloudSynced, activeStoreId, showToast]
  );

  const handleMarkBatchStatus = useCallback(
    (batchId: string, status: 'clearance' | 'returned' | 'quarantined') => {
      const target = batches.find((b) => b.id === batchId);
      setBatches((prev) =>
        prev.map((b) =>
          b.id === batchId
            ? {
                ...b,
                status,
                clearanceDiscPct: status === 'clearance' ? 20 : b.clearanceDiscPct,
              }
            : b
        )
      );
      if (isCloudSynced && activeStoreId) {
        void cloudMarkBatchStatus(activeStoreId, batchId, status, target?.clearanceDiscPct);
      }
      showToast(
        status === 'clearance'
          ? '20% Clearance Discount activated for near-expiry batch'
          : status === 'returned'
          ? 'Return Debit Note raised to stockist'
          : 'Expired batch moved to quarantine bin'
      );
    },
    [batches, isCloudSynced, activeStoreId, showToast]
  );

  const handleReceiveCustomerPayment = useCallback(
    (customerId: string, amount: number, mode: string) => {
      const target = customers.find((c) => c.id === customerId);
      const nextBal = Math.max(0, (target?.khataBalance ?? 0) - amount);
      const dateStr = new Date().toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });
      const newTx = {
        id: `tx-${Date.now()}`,
        date: dateStr,
        type: 'payment' as const,
        amount,
        mode,
      };
      setCustomers((prev) =>
        prev.map((c) => {
          if (c.id !== customerId) return c;
          return {
            ...c,
            khataBalance: Math.max(0, c.khataBalance - amount),
            transactions: [newTx, ...c.transactions],
          };
        })
      );
      if (isCloudSynced && activeStoreId) {
        void cloudReceiveCustomerPayment(activeStoreId, customerId, nextBal, newTx);
      }
      showToast(`Received ${formatINR(amount)} into Khata ledger`);
    },
    [customers, isCloudSynced, activeStoreId, showToast]
  );

  const handleSettleStockist = useCallback(
    (stockistId: string, amount: number, mode: 'cash' | 'upi' = 'upi') => {
      const cleanAmt = round2(Math.max(0, amount));
      if (cleanAmt <= 0) return;
      const target = stockists.find((s) => s.id === stockistId);
      const nextPaid = round2((target?.paidAmount ?? 0) + cleanAmt);
      const nextStatus: 'partial' | 'settled' =
        target && nextPaid >= target.amount ? 'settled' : 'partial';

      setStockists((prev) =>
        prev.map((s) =>
          s.id === stockistId
            ? {
                ...s,
                paidAmount: round2(s.paidAmount + cleanAmt),
                status: s.paidAmount + cleanAmt >= s.amount ? 'settled' : 'partial',
              }
            : s
        )
      );

      const now = new Date();
      const supplierLabel = target?.supplierName?.trim() || 'Distributor';
      const invSuffix = target?.invoiceNo?.trim() ? ` (#${target.invoiceNo.trim()})` : '';
      const outEntry: DaybookEntry = {
        id: `db-stk-${Date.now()}`,
        dateKey: getLocalDateKey(now),
        timeLabel: now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
        title: `Paid Distributor: ${supplierLabel}${invSuffix}`.slice(0, 160),
        category: 'cash-out',
        mode,
        amount: cleanAmt,
      };
      setDaybookEntries((prev) => [outEntry, ...prev]);

      if (isCloudSynced && activeStoreId) {
        void cloudSettleStockist(activeStoreId, stockistId, nextPaid, nextStatus);
        void cloudAddDaybookEntry(activeStoreId, outEntry);
      }
      showToast(
        `Paid ${formatINR(cleanAmt)} (${mode === 'cash' ? 'Cash' : 'Bank/UPI'}) · Added to Daybook`
      );
    },
    [stockists, isCloudSynced, activeStoreId, showToast]
  );

  const openCreateLedger = useCallback(
    (opts?: {
      group?: MargAccountGroup;
      customerId?: string;
      supplierName?: string;
      selectOnSaveInPos?: boolean;
    }) => {
      setCreateLedgerOpts({
        group: opts?.group ?? 'SUNDRY DEBTORS',
        customerId: opts?.customerId ?? null,
        supplierName: opts?.supplierName ?? null,
        selectOnSaveInPos: Boolean(opts?.selectOnSaveInPos),
      });
      setCreateLedgerOpen(true);
    },
    []
  );

  const handleSaveMargLedger = useCallback(
    (profile: MargLedgerProfile, isExistingEdit: boolean) => {
      saveLedgerProfile(profile);
      const primaryPhone =
        profile.mobile.trim() || profile.phoneOffice.trim() || '00000-00000';

      if (profile.accountGroup === 'SUNDRY DEBTORS') {
        if (isExistingEdit) {
          setCustomers((prev) =>
            prev.map((c) =>
              c.id === profile.id
                ? {
                    ...c,
                    name: profile.ledgerName,
                    phone: primaryPhone,
                    creditLimit: profile.creditLimit,
                  }
                : c
            )
          );
          showToast(`Updated ledger: ${profile.ledgerName}`);
        } else {
          const openingAmt =
            profile.openingDrCr === 'Dr' ? Math.max(0, profile.openingBalance) : 0;
          const newCust: Customer = {
            id: profile.id,
            name: profile.ledgerName,
            phone: primaryPhone,
            khataBalance: openingAmt,
            creditLimit: profile.creditLimit > 0 ? profile.creditLimit : 3000,
            loyaltyPoints: 0,
            lastVisit: 'Today',
            transactions: [],
          };
          setCustomers((prev) => [newCust, ...prev]);
          if (createLedgerOpts.selectOnSaveInPos) {
            setSelectedCustomerId(newCust.id);
          }
          if (isCloudSynced && activeStoreId) {
            void cloudAddCustomer(activeStoreId, newCust);
          }
          showToast(`Created ledger: ${profile.ledgerName}`);
        }
        return;
      }

      // SUNDRY CREDITORS (Supplier / Stockist)
      const existingSupplier = stockists.some(
        (s) =>
          s.supplierName.trim().toLowerCase() ===
          profile.ledgerName.trim().toLowerCase()
      );
      if (!existingSupplier) {
        const openingCr =
          profile.openingDrCr === 'Cr' ? Math.max(0, profile.openingBalance) : 0;
        const todayStr = new Date().toLocaleDateString('en-GB', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        });
        const newStockist: StockistPayable = {
          id: `stk-${Date.now()}`,
          supplierName: profile.ledgerName,
          gstin: profile.gstin.trim() || 'UNREGISTERED',
          invoiceNo: openingCr > 0 ? 'OPENING-BAL' : 'LEDGER-MASTER',
          invoiceDate: todayStr,
          dueDate: todayStr,
          amount: openingCr,
          paidAmount: 0,
          status: openingCr > 0 ? 'pending' : 'settled',
        };
        setStockists((prev) => [newStockist, ...prev]);
        if (isCloudSynced && activeStoreId) {
          void cloudAddStockist(activeStoreId, newStockist);
        }
        showToast(`Created supplier ledger: ${profile.ledgerName}`);
      } else {
        showToast(`Updated supplier ledger: ${profile.ledgerName}`);
      }
    },
    [createLedgerOpts.selectOnSaveInPos, stockists, isCloudSynced, activeStoreId, showToast]
  );

  const handleCreateSalesReturn = useCallback(
    (payload: CreateSalesReturnPayload) => {
      if (payload.items.length === 0) return;
      const now = new Date();
      const dateKey = getLocalDateKey(now);
      const dateStr = now.toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });
      const timeStr = now.toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
      });

      const totalRefund = round2(
        payload.items.reduce((s, it) => s + it.refundAmount, 0)
      );
      const totalCostReversed = round2(
        payload.items.reduce((s, it) => s + it.costReversed, 0)
      );
      const profitAdjusted = round2(totalRefund - totalCostReversed);
      const returnNo = formatDocSequence(
        appSettings.prefixes.creditNotePrefix,
        appSettings.prefixes.creditNoteNextNo
      );

      const record: SalesReturnRecord = {
        id: `cn-${Date.now()}`,
        returnNo,
        originalInvoiceNo: payload.originalInvoiceNo,
        dateKey,
        dateStr,
        timeStr,
        customerId: payload.customerId,
        customerName: payload.customerName,
        refundMode: payload.refundMode,
        reason: payload.reason,
        items: payload.items,
        totalRefund,
        totalCostReversed,
        profitAdjusted,
      };

      // Restore stock into batches
      const updatedBatches: MedicineBatch[] = [];
      const nextBatches = batches.map((b) => {
        const retMatches = payload.items.filter(
          (it) =>
            (it.batchId && it.batchId === b.id) ||
            (!it.batchId && it.medicineId === b.medicineId && it.batchNo === b.batchNo)
        );
        if (retMatches.length === 0) return b;
        const med = medicines.find((m) => m.id === b.medicineId);
        const pack = Math.max(1, med?.packSize ?? 10);
        let addUnits = 0;
        retMatches.forEach((it) => {
          addUnits += it.strips * pack + it.looseTabs;
        });
        const totalUnits = b.stripsInStock * pack + b.looseTabsInStock + addUnits;
        const nextStrips = Math.floor(totalUnits / pack);
        const nextLoose = totalUnits % pack;
        const updated: MedicineBatch = {
          ...b,
          stripsInStock: nextStrips,
          looseTabsInStock: nextLoose,
        };
        updatedBatches.push(updated);
        return updated;
      });
      setBatches(nextBatches);

      if (isCloudSynced && activeStoreId) {
        updatedBatches.forEach((ub) => {
          const med = medicines.find((m) => m.id === ub.medicineId);
          const rack = med?.rack ?? 'A-01';
          void cloudUpdateBatchAndRack(
            activeStoreId,
            ub.id,
            ub.medicineId,
            {
              stripsInStock: ub.stripsInStock,
              looseTabsInStock: ub.looseTabsInStock,
              mrp: ub.mrp,
              ptr: ub.ptr,
              netRate: ub.netRate ?? ub.ptr,
              baseRate: ub.baseRate,
              doctorRate: ub.doctorRate ?? ub.ptr,
              expiry: ub.expiry,
              expiryDate: ub.expiryDate,
              rack,
              supplierName: ub.supplierName,
            },
            rack
          );
        });
      }

      if (payload.refundMode === 'khata' && payload.customerId) {
        const target = customers.find((c) => c.id === payload.customerId);
        if (target) {
          const nextBal = Math.max(0, round2(target.khataBalance - totalRefund));
          const cnTx = {
            id: `tx-cn-${Date.now()}`,
            date: dateStr,
            type: 'payment' as const,
            invoiceNo: returnNo,
            amount: totalRefund,
            mode: `Credit Note (${payload.originalInvoiceNo})`,
          };
          setCustomers((prev) =>
            prev.map((c) =>
              c.id === target.id
                ? {
                    ...c,
                    khataBalance: nextBal,
                    transactions: [cnTx, ...c.transactions],
                  }
                : c
            )
          );
          if (isCloudSynced && activeStoreId) {
            void cloudReceiveCustomerPayment(activeStoreId, target.id, nextBal, cnTx);
          }
        }
      }

      setSalesReturns((prev) => [...prev, record]);
      setAppSettings((prev) => ({
        ...prev,
        prefixes: {
          ...prev.prefixes,
          creditNoteNextNo: prev.prefixes.creditNoteNextNo + 1,
        },
      }));
      if (isCloudSynced && activeStoreId) {
        void cloudCreateSalesReturn(activeStoreId, record);
      }
      showToast(
        `Credit Note ${returnNo} saved (${formatINR(totalRefund)} refunded · stock restored)`
      );
    },
    [
      appSettings.prefixes.creditNotePrefix,
      appSettings.prefixes.creditNoteNextNo,
      batches,
      medicines,
      customers,
      isCloudSynced,
      activeStoreId,
      showToast,
    ]
  );

  const handleUpdateMinStock = useCallback((medicineId: string, minStock: number) => {
    setMinStockOverrides((prev) => ({ ...prev, [medicineId]: Math.max(1, minStock) }));
  }, []);

  const handleCreatePurchaseOrder = useCallback(
    (supplierName: string, items: PurchaseOrderItem[]) => {
      if (items.length === 0) return;
      const poNo = formatDocSequence(appSettings.prefixes.poPrefix, appSettings.prefixes.poNextNo);
      const dateStr = new Date().toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });
      const estTotal = round2(items.reduce((s, it) => s + it.estAmount, 0));
      const newPo: PurchaseOrderRecord = {
        id: `po-${Date.now()}`,
        poNo,
        dateStr,
        supplierName,
        items,
        estTotal,
        status: 'sent',
      };
      setPurchaseOrders((prev) => [...prev, newPo]);
      setAppSettings((prev) => ({
        ...prev,
        prefixes: {
          ...prev.prefixes,
          poNextNo: prev.prefixes.poNextNo + 1,
        },
      }));
      if (isCloudSynced && activeStoreId) {
        void cloudCreatePurchaseOrder(activeStoreId, newPo);
      }
      showToast(`Purchase Order ${poNo} created for ${supplierName} (${items.length} items)`);
    },
    [appSettings.prefixes.poPrefix, appSettings.prefixes.poNextNo, isCloudSynced, activeStoreId, showToast]
  );

  const handleCreateDebitNote = useCallback(
    (supplierName: string, reason: DebitNoteRecord['reason'], items: DebitNoteItem[]) => {
      if (items.length === 0) return;
      const now = new Date();
      const dateKey = getLocalDateKey(now);
      const dateStr = now.toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });
      const debitNoteNo = formatDocSequence(
        appSettings.prefixes.debitNotePrefix,
        appSettings.prefixes.debitNoteNextNo
      );
      const totalAmount = round2(items.reduce((s, it) => s + it.amount, 0));

      // Deduct returned stock from batches synchronously
      const itemMap = new Map(items.map((it) => [it.batchId, it]));
      const updatedBatches: MedicineBatch[] = [];
      const nextBatches = batches.map((b) => {
        const ret = itemMap.get(b.id);
        if (!ret) return b;
        const nextStrips = Math.max(0, b.stripsInStock - ret.stripsReturned);
        const nextStatus: MedicineBatch['status'] =
          nextStrips === 0 ? 'returned' : b.status;
        const updated: MedicineBatch = {
          ...b,
          stripsInStock: nextStrips,
          status: nextStatus,
        };
        updatedBatches.push(updated);
        return updated;
      });
      setBatches(nextBatches);

      // Deduct from pending StockistPayable bills for this supplier synchronously
      let remainingCredit = totalAmount;
      let deductedFromPayable = 0;
      const settledSyncs: Array<{ id: string; nextPaid: number; nextStatus: 'partial' | 'settled' }> = [];

      const nextStockists = stockists.map((s) => {
        if (
          remainingCredit <= 0 ||
          s.supplierName.trim().toLowerCase() !== supplierName.trim().toLowerCase()
        ) {
          return s;
        }
        const due = Math.max(0, round2(s.amount - s.paidAmount));
        if (due <= 0) return s;
        const apply = Math.min(due, remainingCredit);
        remainingCredit = round2(remainingCredit - apply);
        deductedFromPayable = round2(deductedFromPayable + apply);
        const nextPaid = round2(s.paidAmount + apply);
        const nextStatus: 'partial' | 'settled' =
          nextPaid >= s.amount ? 'settled' : 'partial';
        settledSyncs.push({ id: s.id, nextPaid, nextStatus });
        return {
          ...s,
          paidAmount: nextPaid,
          status: nextStatus,
        };
      });
      setStockists(nextStockists);

      if (isCloudSynced && activeStoreId) {
        updatedBatches.forEach((ub) => {
          const med = medicines.find((m) => m.id === ub.medicineId);
          const rack = med?.rack ?? 'A-01';
          void cloudUpdateBatchAndRack(
            activeStoreId,
            ub.id,
            ub.medicineId,
            {
              stripsInStock: ub.stripsInStock,
              looseTabsInStock: ub.looseTabsInStock,
              mrp: ub.mrp,
              ptr: ub.ptr,
              netRate: ub.netRate ?? ub.ptr,
              baseRate: ub.baseRate,
              doctorRate: ub.doctorRate ?? ub.ptr,
              expiry: ub.expiry,
              expiryDate: ub.expiryDate,
              rack,
              supplierName: ub.supplierName,
            },
            rack
          );
          if (ub.status === 'returned') {
            void cloudMarkBatchStatus(activeStoreId, ub.id, 'returned', ub.clearanceDiscPct);
          }
        });
        settledSyncs.forEach((sy) => {
          void cloudSettleStockist(activeStoreId, sy.id, sy.nextPaid, sy.nextStatus);
        });
      }

      const dnRecord: DebitNoteRecord = {
        id: `dn-${Date.now()}`,
        debitNoteNo,
        supplierName,
        dateKey,
        dateStr,
        reason,
        items,
        totalAmount,
        deductedFromPayable,
      };
      setDebitNotes((prev) => [...prev, dnRecord]);
      setAppSettings((prev) => ({
        ...prev,
        prefixes: {
          ...prev.prefixes,
          debitNoteNextNo: prev.prefixes.debitNoteNextNo + 1,
        },
      }));
      if (isCloudSynced && activeStoreId) {
        void cloudCreateDebitNote(activeStoreId, dnRecord, [], []);
      }
      showToast(
        `Debit Note ${debitNoteNo} issued (${formatINR(totalAmount)} · Payable adjusted ${formatINR(
          deductedFromPayable
        )})`
      );
      recordActivity({
        category: 'returns',
        title: `Debit Note ${debitNoteNo}`,
        detail: `${supplierName} · ${reason} · ${items.length} batch`,
        actor: currentActorName,
        amount: totalAmount,
      });
    },
    [
      appSettings.prefixes.debitNotePrefix,
      appSettings.prefixes.debitNoteNextNo,
      batches,
      stockists,
      medicines,
      isCloudSynced,
      activeStoreId,
      showToast,
    ]
  );

  const handleAddDaybookEntry = useCallback(
    (entry: Omit<DaybookEntry, 'id' | 'dateKey' | 'timeLabel'>) => {
      const now = new Date();
      const newEntry: DaybookEntry = {
        ...entry,
        id: `db-${Date.now()}`,
        dateKey: getLocalDateKey(now),
        timeLabel: now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
      };
      setDaybookEntries((prev) => [newEntry, ...prev]);
      if (isCloudSynced && activeStoreId) {
        void cloudAddDaybookEntry(activeStoreId, newEntry);
      }
      showToast(`Daybook entry added: ${entry.title} (${formatINR(entry.amount)})`);
    },
    [isCloudSynced, activeStoreId, showToast]
  );

  const handleDeleteDaybookEntry = useCallback(
    (id: string) => {
      setDaybookEntries((prev) => prev.filter((e) => e.id !== id));
      if (isCloudSynced && activeStoreId) {
        void cloudDeleteDaybookEntry(activeStoreId, id);
      }
    },
    [isCloudSynced, activeStoreId]
  );

  const mergedSalesHistory = useMemo(() => {
    const byInvoice = new Map<string, ShiftBillEntry>();
    dailySalesLog.forEach((sale) => {
      if (sale && sale.invoiceNo) {
        byInvoice.set(sale.invoiceNo, sale);
      }
    });

    customers.forEach((cust) => {
      cust.transactions.forEach((tx) => {
        if (tx.type !== 'bill' || !tx.invoiceNo || DEMO_CUSTOMER_TX_IDS.has(tx.id)) return;
        if (byInvoice.has(tx.invoiceNo)) return;
        const modeLower = (tx.mode ?? '').toLowerCase();
        const tender: TenderChannel = modeLower.includes('udhaar')
          ? 'khata'
          : modeLower.includes('upi')
            ? 'upi'
            : 'cash';
        byInvoice.set(tx.invoiceNo, {
          invoiceNo: tx.invoiceNo,
          shift: 'Counter 01',
          dateKey: txDateToDateKey(tx.date),
          timeLabel: tx.date,
          customerId: cust.id,
          customerName: cust.name,
          tenderChannel: tender,
          itemCount: 0,
          totalStrips: 0,
          totalLooseTabs: 0,
          tradeDiscount: 0,
          netRevenue: tx.amount,
          items: [],
        });
      });
    });

    return Array.from(byInvoice.values());
  }, [dailySalesLog, customers]);

  const todayDateKey = getLocalDateKey();
  const todayDailySales = useMemo(
    () => dailySalesLog.filter((entry) => entry.dateKey === todayDateKey),
    [dailySalesLog, todayDateKey]
  );
  const todaySalesReturns = useMemo(
    () => salesReturns.filter((r) => r.dateKey === todayDateKey),
    [salesReturns, todayDateKey]
  );
  const todayDaybookEntries = useMemo(
    () => daybookEntries.filter((e) => e.dateKey === todayDateKey),
    [daybookEntries, todayDateKey]
  );

  const handleViewSavedBill = useCallback(
    (bill: ShiftBillEntry) => {
      const matchedCustomer =
        customers.find((c) => c.id === bill.customerId) ??
        (bill.customerName
          ? {
              ...WALKIN_FALLBACK,
              id: bill.customerId ?? WALKIN_CUSTOMER_ID,
              name: bill.customerName,
            }
          : WALKIN_FALLBACK);

      const fallbackDoctor =
        doctors.find((d) => d.id === NONE_DOCTOR_ID) ??
        doctors[0] ?? {
          id: NONE_DOCTOR_ID,
          name: 'Self / Over-the-Counter',
          qualification: 'OTC',
          regNo: 'N/A',
          clinic: 'Walk-in',
        };

      const billTierForRecord: BillTier = bill.billTier ?? 'retail';
      const billDateParts = /^\d{4}-\d{2}-\d{2}$/.test(bill.dateKey)
        ? bill.dateKey.split('-').map(Number)
        : null;
      const formattedDateStr = billDateParts
        ? new Date(billDateParts[0], billDateParts[1] - 1, billDateParts[2]).toLocaleDateString(
            'en-GB',
            { day: '2-digit', month: 'short', year: 'numeric' }
          )
        : bill.dateKey;

      const reconstructedItems: InvoiceRecord['items'] = (bill.items ?? []).map((it) => {
        const med =
          medicines.find((m) => m.id === it.medicineId) ??
          ({
            id: it.medicineId,
            name: it.medicineName,
            manufacturer: '',
            salt: it.salt ?? '',
            saltGroupKey: '',
            rack: it.rack || 'A-01',
            packSize: Math.max(1, it.packSize || 10),
            packUnit: it.packUnit || 'Tab',
            schedule: 'OTC',
            hsn: '3004',
            gstPct: it.gstPct ?? 12,
            barcode: '',
          } as Medicine);

        const safePack = Math.max(1, it.packSize || med.packSize || 10);
        const qtyFactor = Math.max(0.01, it.strips + it.looseTabs / safePack);
        const matchedBatch = batches.find(
          (b) => (it.batchId && b.id === it.batchId) || (b.medicineId === med.id && b.batchNo === it.batchNo)
        );
        const effectiveRate = round2(
          typeof it.unitRate === 'number' && it.unitRate > 0
            ? it.unitRate
            : it.soldAmount / qtyFactor
        );
        const effectiveMrp = round2(
          typeof it.mrp === 'number' && it.mrp > 0
            ? it.mrp
            : matchedBatch?.mrp ?? effectiveRate
        );
        const gstPct = it.gstPct ?? matchedBatch?.batchGstRate ?? med.gstPct ?? 12;
        const taxableAmount = round2(it.soldAmount / (1 + gstPct / 100));
        const gstAmount = round2(it.soldAmount - taxableAmount);
        const batchObj: MedicineBatch = matchedBatch ?? {
          id: it.batchId ?? `bat-${it.batchNo}`,
          medicineId: med.id,
          batchNo: it.batchNo,
          expiry: it.expiry ?? '—',
          expiryDate: '',
          mrp: effectiveMrp,
          baseRate: effectiveRate,
          doctorRate: effectiveRate,
          ptr: it.costPerPack,
          netRate: it.costPerPack,
          defaultDiscPct: it.discPct ?? 0,
          stripsInStock: 0,
          looseTabsInStock: 0,
          supplierName: '',
          status: 'active',
          batchGstRate: gstPct,
        };
        const baseAmount = round2(effectiveRate * qtyFactor);
        return {
          medicine: med,
          batch: batchObj,
          strips: it.strips,
          looseTabs: it.looseTabs,
          free: it.freeStrips ?? 0,
          discPct: it.discPct ?? 0,
          unitRate: effectiveRate,
          baseAmount,
          mrpTotal: round2(effectiveMrp * qtyFactor),
          taxableAmount,
          gstAmount,
          lineTotalInclTax: it.soldAmount,
        };
      });

      const gstSlabMap = new Map<number, { cgst: number; sgst: number }>();
      let computedTaxable = 0;
      let computedMrp = 0;
      let computedBase = 0;
      for (const item of reconstructedItems) {
        computedTaxable = round2(computedTaxable + item.taxableAmount);
        computedMrp = round2(computedMrp + item.mrpTotal);
        computedBase = round2(computedBase + (item.baseAmount ?? item.lineTotalInclTax));
        const rate = item.batch.batchGstRate ?? item.medicine.gstPct;
        const half = round2(item.gstAmount / 2);
        const cur = gstSlabMap.get(rate) ?? { cgst: 0, sgst: 0 };
        gstSlabMap.set(rate, {
          cgst: round2(cur.cgst + half),
          sgst: round2(cur.sgst + round2(item.gstAmount - half)),
        });
      }

      const taxableTotal =
        typeof bill.taxableTotal === 'number' && bill.taxableTotal > 0
          ? bill.taxableTotal
          : computedTaxable || round2(bill.netRevenue / 1.12);
      const gstTotal =
        typeof bill.gstTotal === 'number'
          ? bill.gstTotal
          : round2(Math.max(0, bill.netRevenue - taxableTotal));
      const cgstTotal = round2(gstTotal / 2);
      const sgstTotal = round2(gstTotal - cgstTotal);

      const record: InvoiceRecord = {
        invoiceNo: bill.invoiceNo,
        series:
          billTierForRecord === 'doctor'
            ? appSettings.prefixes.wholesaleSeriesLabel.trim() || 'GST-WHL'
            : appSettings.prefixes.retailSeriesLabel.trim() || 'GST-RTL',
        dateStr: formattedDateStr,
        timeStr: bill.timeLabel || '',
        customer: matchedCustomer,
        doctor: fallbackDoctor,
        saleMode: bill.tenderChannel === 'khata' ? 'credit' : 'cash',
        billTier: billTierForRecord,
        tenderChannel: bill.tenderChannel ?? 'cash',
        billDiscount: bill.billDiscount ? { mode: 'amt', value: bill.billDiscount } : undefined,
        items: reconstructedItems,
        summary: {
          itemCount: reconstructedItems.length || bill.itemCount,
          totalStrips: bill.totalStrips,
          totalLooseTabs: bill.totalLooseTabs,
          subtotalMrp: computedMrp || bill.netRevenue,
          baseAmountBeforeDisc: computedBase || bill.netRevenue,
          itemDiscountTotal: round2(Math.max(0, bill.tradeDiscount - (bill.billDiscount ?? 0))),
          billDiscountAmount: bill.billDiscount ?? 0,
          tradeDiscount: bill.tradeDiscount ?? 0,
          taxableValue: taxableTotal,
          cgstTotal,
          sgstTotal,
          gstBreakdown:
            gstSlabMap.size > 0
              ? Array.from(gstSlabMap.entries()).map(([rate, g]) => ({
                  rate,
                  cgst: g.cgst,
                  sgst: g.sgst,
                }))
              : [{ rate: 12, cgst: cgstTotal, sgst: sgstTotal }],
          exactGrandTotal: bill.netRevenue,
          roundOff: 0,
          netPayable: bill.netRevenue,
        },
      };

      setReceiptOverride({ format: null, autoPrintNonce: 0 });
      setCompletedInvoiceJustSold(false);
      setCompletedInvoice(record);
    },
    [
      customers,
      doctors,
      medicines,
      batches,
      appSettings.prefixes.wholesaleSeriesLabel,
      appSettings.prefixes.retailSeriesLabel,
    ]
  );

  const handleUpdateSettings = useCallback(
    (updater: (prev: AppSettings) => AppSettings) => {
      setAppSettings((prev) => {
        const next = updater(prev);
        if (
          isCloudSynced &&
          isOwnerSignedIn && authUser &&
          next.invoice.storeName.trim() &&
          next.invoice.storeName.trim() !== prev.invoice.storeName.trim()
        ) {
          void cloudUpdateStoreMeta(authUser.uid, { storeName: next.invoice.storeName.trim() });
        }
        return next;
      });
    },
    [isCloudSynced, isOwnerSignedIn, authUser]
  );

  const handleUpdateInvoiceCounterFromSettings = useCallback(
    (nextVal: number) => {
      const safe = Math.max(1, Math.round(nextVal));
      setInvoiceCounter(safe);
      if (isCloudSynced && activeStoreId) {
        void cloudUpdateStoreMeta(activeStoreId, { invoiceCounter: safe });
      }
      showToast(
        `Next invoice number set to ${formatDocSequence(appSettings.prefixes.invoicePrefix, safe)}`
      );
    },
    [isCloudSynced, activeStoreId, appSettings.prefixes.invoicePrefix, showToast]
  );

  const handlePrintTestThermal = useCallback(() => {
    const now = new Date();
    const dateStr = now.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
    const timeStr = now.toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
    });
    const fallbackItems = medicines
      .slice(0, 2)
      .map((med) => {
        const batch =
          batches.find((b) => b.medicineId === med.id && b.stripsInStock > 0) ??
          batches.find((b) => b.medicineId === med.id);
        if (!batch) return null;
        const unitRate = batch.baseRate;
        const baseAmount = unitRate;
        const gstPct = batch.batchGstRate ?? med.gstPct;
        const taxableAmount = round2(baseAmount / (1 + gstPct / 100));
        const gstAmount = round2(baseAmount - taxableAmount);
        return {
          medicine: med,
          batch,
          strips: 1,
          looseTabs: 0,
          free: 0,
          discPct: 0,
          unitRate,
          baseAmount,
          mrpTotal: batch.mrp,
          taxableAmount,
          gstAmount,
          lineTotalInclTax: baseAmount,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const testItems =
      cart.length > 0
        ? cart
            .map((line) => {
              const med = medicines.find((m) => m.id === line.medicineId);
              const batch = batches.find((b) => b.id === line.batchId);
              if (!med || !batch) return null;
              const metrics = computeLineMetrics(line, med, batch, billTier);
              return {
                medicine: med,
                batch,
                strips: line.strips,
                looseTabs: line.looseTabs,
                free: line.freeStrips ?? 0,
                discPct: metrics.effectiveDisc,
                unitRate: metrics.tierRate,
                baseAmount: metrics.baseBeforeDisc,
                mrpTotal: metrics.mrpTotal,
                taxableAmount: metrics.taxableAmount,
                gstAmount: metrics.gstAmount,
                lineTotalInclTax: metrics.lineTotalInclTax,
              };
            })
            .filter((x): x is NonNullable<typeof x> => x !== null)
        : fallbackItems;

    const testSummary =
      cart.length > 0
        ? summary
        : computeBillSummary(
            testItems.map((it, idx) => ({
              lineId: `test-${idx}`,
              medicineId: it.medicine.id,
              batchId: it.batch.id,
              strips: 1,
              looseTabs: 0,
              discPct: 0,
              discMode: 'pct',
              discAmt: 0,
            })),
            medicines,
            batches,
            'retail',
            { mode: 'pct', value: 0 },
            appSettings.sales.enableRoundOff
          );

    setReceiptOverride({ format: 'thermal', autoPrintNonce: Date.now() });
    setCompletedInvoiceJustSold(false);
    setCompletedInvoice({
      invoiceNo: `${invoiceNo}-TEST`,
      series: appSettings.prefixes.retailSeriesLabel.trim() || 'GST-RTL',
      dateStr,
      timeStr,
      customer,
      doctor,
      saleMode: 'cash',
      billTier: 'retail',
      tenderChannel: 'cash',
      billDiscount: { mode: 'pct', value: 0 },
      items: testItems,
      summary: testSummary,
    });
  }, [
    medicines,
    batches,
    cart,
    billTier,
    summary,
    appSettings.sales.enableRoundOff,
    appSettings.prefixes.retailSeriesLabel,
    invoiceNo,
    customer,
    doctor,
  ]);

  const handleExportBackup = useCallback(() => {
    const payload = {
      exportedAt: new Date().toISOString(),
      storeName: appSettings.invoice.storeName,
      invoiceCounter,
      settings: appSettings,
      medicines,
      batches,
      customers,
      h1Records,
      stockists,
      dailySalesLog,
      salesReturns,
      debitNotes,
      purchaseOrders,
      daybookEntries,
      openingCash,
      minStockOverrides,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `marg-pharma-backup-${getLocalDateKey()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('Exported complete pharmacy backup JSON');
  }, [
    appSettings,
    invoiceCounter,
    medicines,
    batches,
    customers,
    h1Records,
    stockists,
    dailySalesLog,
    salesReturns,
    debitNotes,
    purchaseOrders,
    daybookEntries,
    openingCash,
    minStockOverrides,
    showToast,
  ]);

  const handleApplySalesDefaultsToCurrentBill = useCallback(() => {
    setBillTier(appSettings.sales.defaultBillTier);
    setTenderChannel(appSettings.sales.defaultPaymentMode);
    setSaleMode(appSettings.sales.defaultPaymentMode === 'khata' ? 'credit' : 'cash');
    setBillDiscount({ mode: 'pct', value: appSettings.sales.defaultBillDiscountPct });
    showToast('Applied Sales defaults to current POS bill');
  }, [
    appSettings.sales.defaultBillTier,
    appSettings.sales.defaultPaymentMode,
    appSettings.sales.defaultBillDiscountPct,
    showToast,
  ]);

  const handleResetSettings = useCallback(() => {
    setAppSettings(DEFAULT_APP_SETTINGS);
    showToast('All settings restored to factory defaults');
  }, [showToast]);

  const needsInitialSetup = Boolean(
    authReady &&
      isOwnerSignedIn &&
      cloudStoreExists === false &&
      (typeof navigator === 'undefined' || navigator.onLine !== false)
  );
  const displayCloudEmail = isPairedStaff
    ? `${pairedSession?.storeName || 'Store'} (No Google)`
    : authUser?.email ??
      (!authReady
        ? initialSessionHint?.isPairedStaff
          ? `${initialSessionHint.storeName || 'Store'} (No Google)`
          : initialSessionHint?.email ?? null
        : null);

  return (
    <div
      className={
        isMobileApp
          ? 'min-h-screen bg-slate-100 text-on-surface flex flex-col'
          : 'min-h-screen bg-surface text-on-surface flex flex-col'
      }
    >
      <Header
        activeTab={activeTab}
        onSelectTab={navigateToTab}
        onOpenSettings={(section = null) =>
          pushNavSnapshot((cur) => ({
            ...cur,
            tab: 'settings',
            settingsSection: section,
          }))
        }
        canGoBack={
          navIndex > 0 ||
          activeTab !== 'home' ||
          Boolean(
            quickFinderOpen ||
              saleSuccessSplash ||
              completedInvoice ||
              upiQrOpen ||
              alertsOpen ||
              editDocPatientOpen ||
              createLedgerOpen ||
              scannerOpen ||
              saltAltOpen ||
              addMedOpen ||
              posQuickAddOpen ||
              cloudModalOpen
          )
        }
        onGoBack={handleGoBack}
        expiryAlertCount={expiryAlertCount}
        onOpenExpiryWatch={() => {
          setStockExpiryPreset({ window: '3m', nonce: Date.now() });
          pushNavSnapshot((cur) => ({
            ...cur,
            tab: 'medicine-and-stock',
            stockViewMode: 'cards',
          }));
        }}
        onOpenScanner={() => setScannerOpen(true)}
        onOpenRxScanner={() => setRxScannerOpen(true)}
        onOpenQuickFinder={() => setQuickFinderOpen(true)}
        cloudUserEmail={displayCloudEmail}
        cloudSyncStatus={cloudSyncState.status}
        onOpenCloudSync={() => setCloudModalOpen(true)}
        storeDlNo={appSettings.invoice.dlNo}
        storeName={appSettings.invoice.storeName}
        onOpenCreateLedger={() => openCreateLedger({ group: 'SUNDRY DEBTORS' })}
        onOpenSaltFinder={() => {
          setSaltAltMedId(null);
          setSaltAltOpen(true);
        }}
        isMobileApp={isMobileApp}
        uiMode={uiMode}
        onChangeUiMode={handleChangeUiMode}
        connectedDevicesCount={connectedDevices.length}
      />

      {/* Toast Notification */}
      {toastMsg && (
        <div className="no-print fixed top-16 md:top-18 left-3 right-3 sm:left-auto sm:right-4 z-50 sm:max-w-sm px-4 py-2.5 rounded-xl bg-slate-900 text-white font-mono text-[12px] font-semibold shadow-xl flex items-center gap-2">
          <span className="material-symbols-outlined text-[18px] text-emerald-400 shrink-0">
            check_circle
          </span>
          <span className="truncate">{toastMsg}</span>
        </div>
      )}

      <main
        onTouchStart={(e) => {
          if (e.touches.length === 1 && e.touches[0].clientX <= 28) {
            edgeSwipeRef.current = {
              x: e.touches[0].clientX,
              y: e.touches[0].clientY,
            };
          } else {
            edgeSwipeRef.current = null;
          }
        }}
        onTouchEnd={(e) => {
          const start = edgeSwipeRef.current;
          edgeSwipeRef.current = null;
          if (!start || e.changedTouches.length !== 1) return;
          const dx = e.changedTouches[0].clientX - start.x;
          const dy = Math.abs(e.changedTouches[0].clientY - start.y);
          if (dx >= 64 && dy <= 48 && dx > dy * 1.4 && (navIndex > 0 || activeTab !== 'home')) {
            handleGoBack();
          }
        }}
        className={
          isMobileApp
            ? `flex-1 w-full max-w-[480px] mx-auto ${
                activeTab === 'home' ? 'bg-[#F6FAF9]' : 'bg-slate-50'
              } md:shadow-xl md:border-x md:border-slate-200/80 pt-[52px] pb-20 overflow-x-clip ${
                completedInvoice ? 'no-print' : ''
              }`
            : `flex-1 ${
                activeTab === 'home' ? 'bg-[#F6FAF9]' : ''
              } pt-14 md:pt-15 pb-20 ${
                activeTab === 'pos-billing' ||
                (activeTab === 'sales' && currentNav.salesSubTab === 'billing')
                  ? 'md:pb-1'
                  : 'md:pb-8'
              } overflow-x-clip ${
                completedInvoice ? 'no-print' : ''
              }`
        }
      >
        {activeTab === 'home' &&
          (isMobileApp ? (
            <MobileAppHome
              storeName={appSettings.invoice.storeName}
              medicines={medicines}
              batches={batches}
              sales={mergedSalesHistory}
              salesReturns={salesReturns}
              stockists={stockists}
              debitNotes={debitNotes}
              customers={customers}
              daybookEntries={daybookEntries}
              h1Records={h1Records}
              minStockOverrides={minStockOverrides}
              openingCash={openingCash}
              openingBank={openingBank}
              cloudUserEmail={displayCloudEmail}
              connectedDevicesCount={connectedDevices.length}
              onUpdateOpeningBalances={(cash, bank) => {
                setOpeningCash(cash);
                setOpeningBank(bank);
                showToast('Updated opening Cash & Bank balances');
              }}
              onAddDaybookEntry={handleAddDaybookEntry}
              onGoToSaleBilling={navigateToSalesBilling}
              onOpenAddPurchase={() =>
                pushNavSnapshot((cur) => ({
                  ...cur,
                  tab: 'purchased',
                  purchasedNav: {
                    ...cur.purchasedNav,
                    purchasedTab: 'purchase-entry',
                    selectedDistributorKey: null,
                    selectedBillKey: null,
                  },
                }))
              }
              onNavigateTab={navigateToTab}
              onOpenExpiryWatch={() => {
                setStockExpiryPreset({ window: '3m', nonce: Date.now() });
                pushNavSnapshot((cur) => ({
                  ...cur,
                  tab: 'medicine-and-stock',
                  stockViewMode: 'cards',
                }));
              }}
              onOpenCustomerKhata={() =>
                pushNavSnapshot((cur) => ({
                  ...cur,
                  tab: 'doctor-and-party-ledger',
                  ledgerSubTab: 'khata',
                }))
              }
              onOpenH1Register={() =>
                pushNavSnapshot((cur) => ({
                  ...cur,
                  tab: 'doctor-and-party-ledger',
                  ledgerSubTab: 'h1-register',
                }))
              }
              onOpenStockPayables={() =>
                pushNavSnapshot((cur) => ({
                  ...cur,
                  tab: 'purchased',
                  purchasedNav: {
                    ...cur.purchasedNav,
                    purchasedTab: 'distributors',
                    selectedDistributorKey: null,
                    selectedBillKey: null,
                  },
                }))
              }
              onOpenAllSales={() =>
                pushNavSnapshot((cur) => ({
                  ...cur,
                  tab: 'sales',
                  salesSubTab: 'sales',
                }))
              }
              onViewBill={handleViewSavedBill}
              onOpenCloudSync={() => setCloudModalOpen(true)}
              onOpenCashTally={openCashTallyFromHome}
              onOpenRxScanner={() => setRxScannerOpen(true)}
              onOpenMonthlyAnalytics={() => navigateToTab('monthly-analytics')}
              onOpenComboGroup={(grpId) => setComboModalGroupId(grpId)}
            />
          ) : (
            <HomeDashboardView
              storeName={appSettings.invoice.storeName}
              medicines={medicines}
              batches={batches}
              sales={mergedSalesHistory}
              salesReturns={salesReturns}
              stockists={stockists}
              debitNotes={debitNotes}
              customers={customers}
              daybookEntries={daybookEntries}
              h1Records={h1Records}
              minStockOverrides={minStockOverrides}
              openingCash={openingCash}
              openingBank={openingBank}
              onUpdateOpeningBalances={(cash, bank) => {
                setOpeningCash(cash);
                setOpeningBank(bank);
                showToast('Updated opening Cash & Bank balances');
              }}
              onAddDaybookEntry={handleAddDaybookEntry}
              onGoToSaleBilling={navigateToSalesBilling}
              onOpenAddPurchase={() =>
                pushNavSnapshot((cur) => ({
                  ...cur,
                  tab: 'purchased',
                  purchasedNav: {
                    ...cur.purchasedNav,
                    purchasedTab: 'purchase-entry',
                    selectedDistributorKey: null,
                    selectedBillKey: null,
                  },
                }))
              }
              onNavigateTab={navigateToTab}
              onOpenExpiryWatch={() => {
                setStockExpiryPreset({ window: '3m', nonce: Date.now() });
                pushNavSnapshot((cur) => ({
                  ...cur,
                  tab: 'medicine-and-stock',
                  stockViewMode: 'cards',
                }));
              }}
              onOpenCustomerKhata={() =>
                pushNavSnapshot((cur) => ({
                  ...cur,
                  tab: 'doctor-and-party-ledger',
                  ledgerSubTab: 'khata',
                }))
              }
              onOpenH1Register={() =>
                pushNavSnapshot((cur) => ({
                  ...cur,
                  tab: 'doctor-and-party-ledger',
                  ledgerSubTab: 'h1-register',
                }))
              }
              onOpenStockPayables={() =>
                pushNavSnapshot((cur) => ({
                  ...cur,
                  tab: 'purchased',
                  purchasedNav: {
                    ...cur.purchasedNav,
                    purchasedTab: 'distributors',
                    selectedDistributorKey: null,
                    selectedBillKey: null,
                  },
                }))
              }
              onOpenAllSales={() =>
                pushNavSnapshot((cur) => ({
                  ...cur,
                  tab: 'sales',
                  salesSubTab: 'sales',
                }))
              }
              onViewBill={handleViewSavedBill}
              onOpenCashTally={openCashTallyFromHome}
              onOpenRxScanner={() => setRxScannerOpen(true)}
              onOpenMonthlyAnalytics={() => navigateToTab('monthly-analytics')}
              onOpenComboGroup={(grpId) => setComboModalGroupId(grpId)}
            />
          ))}

        {(activeTab === 'pos-billing' ||
          (activeTab === 'sales' && currentNav.salesSubTab === 'billing')) && (
          <>
            <div className="bg-white border-b border-slate-200/80">
              <div className="max-w-[1440px] mx-auto px-3 md:px-5 py-1.5 flex items-center justify-between gap-2">
                <div className="inline-flex p-0.5 rounded-xl bg-slate-100 border border-slate-200/80">
                  <button
                    type="button"
                    onClick={navigateToSalesBilling}
                    className="min-h-[34px] sm:min-h-0 px-3 py-1 rounded-lg font-mono text-[11px] font-bold bg-[#006c49] text-white shadow-xs whitespace-nowrap cursor-pointer flex items-center gap-1"
                  >
                    <span className="material-symbols-outlined text-[15px]">point_of_sale</span>
                    <span>New Sale (Billing)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      navigateOrPopTo((cur) => ({ ...cur, tab: 'sales', salesSubTab: 'sales' }))
                    }
                    className="min-h-[34px] sm:min-h-0 px-3 py-1 rounded-lg font-mono text-[11px] font-bold text-slate-600 hover:text-[#0b2e4e] whitespace-nowrap cursor-pointer"
                  >
                    Bills ({mergedSalesHistory.length})
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      navigateOrPopTo((cur) => ({ ...cur, tab: 'sales', salesSubTab: 'returns' }))
                    }
                    className="min-h-[34px] sm:min-h-0 px-3 py-1 rounded-lg font-mono text-[11px] font-bold text-slate-600 hover:text-[#0b2e4e] whitespace-nowrap cursor-pointer"
                  >
                    Returns / CN ({salesReturns.length})
                  </button>
                </div>
                {!isMobileApp && (
                  <span className="hidden md:inline font-mono text-[11px] text-slate-500">
                    F2 Add · F3 Scan · F9 Disc · F10 Save · Esc / Alt+← Back
                  </span>
                )}
              </div>
            </div>
            <PosBillingView
              invoiceNo={invoiceNo}
              medicines={medicines}
              batches={batches}
              cart={cart}
              summary={summary}
              customer={customer}
              doctor={doctor}
              saleMode={saleMode}
              billTier={billTier}
              tenderChannel={tenderChannel}
              billDiscount={billDiscount}
              heldBillsCount={heldBills.length}
              salesHistoryCount={mergedSalesHistory.length}
              onOpenSalesHistory={() =>
                navigateOrPopTo((cur) => ({ ...cur, tab: 'sales', salesSubTab: 'sales' }))
              }
              focusedLineId={focusedCartLineId}
              focusLineRequest={focusLineRequest}
              focusFieldRequest={focusFieldRequest}
              onFocusLine={setFocusedCartLineId}
              onSetSaleMode={handleSetSaleMode}
              onSelectBillTier={handleSelectBillTier}
              onSetTenderChannel={handleSetTenderChannel}
              onUpdateQty={handleUpdateQty}
              onSetLineQty={handleSetLineQty}
              onUpdateLineRate={handleUpdateLineRate}
              onUpdateLineFree={handleUpdateLineFree}
              onUpdateLineDisc={handleUpdateLineDisc}
              onSetBillDiscount={setBillDiscount}
              onChangeBatch={handleChangeBatch}
              onRemoveLine={handleRemoveLine}
              onSwitchSaltSubstitute={(fromId, toId, toBatchId) =>
                handleSwitchSaltSubstitute(fromId, toId, toBatchId)
              }
              onResetWalkIn={handleResetWalkIn}
              onOpenAddMed={() => {
                setAddMedInitialQuery('');
                setAddMedOpen(true);
              }}
              onOpenSaltAlt={(medId) => {
                setSaltAltMedId(medId ?? null);
                setSaltAltOpen(true);
              }}
              onOpenScanner={() => setScannerOpen(true)}
              onOpenRxScanner={() => setRxScannerOpen(true)}
              onOpenEditDoctorPatient={() => setEditDocPatientOpen(true)}
              onOpenHeldBills={() => setAlertsOpen(true)}
              onHoldBill={handleHoldBill}
              onDiscardBill={() => {
                setCart([]);
                setBillDiscount({ mode: 'pct', value: 0 });
                setFocusedCartLineId(null);
                showToast('Current bill cleared');
              }}
              onSaveAndPrint={handleSaveAndPrintClick}
              onSaveAndWhatsApp={handleSaveAndPrintClick}
              quickPhone={quickPhone}
              onChangeQuickPhone={handleChangeQuickPhone}
              onAddToCart={handleAddToCart}
              onOpenQuickAdd={openPosQuickAdd}
              onScanBarcode={handleScanBarcode}
              appSettings={appSettings}
              forceMobileView={isMobileApp}
              storeId={activeStoreId}
              salesHistory={mergedSalesHistory}
              looseZeroStrDefault={looseZeroStrDefault}
              onToggleLooseZeroStrDefault={handleToggleLooseZeroStrDefault}
              onSaveCustomerRateProfile={handleSaveCustomerRateProfile}
              onRepeatCustomerLastBill={handleRepeatCustomerLastBill}
              onOpenComboGroup={(grpId) => setComboModalGroupId(grpId)}
            />
          </>
        )}

        {activeTab === 'sales' && currentNav.salesSubTab !== 'billing' && (
          <SalesView
            sales={mergedSalesHistory}
            salesReturns={salesReturns}
            medicines={medicines}
            batches={batches}
            onCreateSalesReturn={handleCreateSalesReturn}
            onViewBill={handleViewSavedBill}
            onGoToPos={navigateToSalesBilling}
            controlledSubTab={currentNav.salesSubTab === 'returns' ? 'returns' : 'sales'}
            onChangeSubTab={(salesSubTab) =>
              navigateOrPopTo((cur) => ({ ...cur, salesSubTab }))
            }
            closeModalNonce={closeModalNonce}
            storeName={appSettings.invoice.storeName}
          />
        )}

        {activeTab === 'medicine-and-stock' && (
          <StockInventoryView
            medicines={medicines}
            batches={batches}
            stockists={stockists}
            onAddToBill={(medId, batId) => {
              handleAddToCart(medId, batId, 1);
              navigateToSalesBilling();
            }}
            onOpenSaltAlt={(medId) => {
              setSaltAltMedId(medId);
              setSaltAltOpen(true);
            }}
            onInwardBatch={handleInwardBatch}
            onUpdateBatch={handleUpdateBatch}
            onDeleteBatch={handleDeleteBatch}
            onCreateMedicineWithBatch={handleCreateMedicineWithBatch}
            onBulkInwardGrn={handleBulkInwardGrn}
            onMarkBatchStatus={handleMarkBatchStatus}
            onUpdateMedicineSalts={handleUpdateMedicineSalts}
            minStockOverrides={minStockOverrides}
            purchaseOrders={purchaseOrders}
            onUpdateMinStock={handleUpdateMinStock}
            onCreatePurchaseOrder={handleCreatePurchaseOrder}
            expiryPreset={stockExpiryPreset}
            controlledViewMode={currentNav.stockViewMode}
            onChangeViewMode={(stockViewMode) =>
              navigateOrPopTo((cur) => ({ ...cur, stockViewMode }))
            }
            closeModalNonce={closeModalNonce}
            storeName={appSettings.invoice.storeName}
            storeAddress={appSettings.invoice.address}
            storePhone={appSettings.invoice.phone}
            forceMobileView={isMobileApp}
          />
        )}

        {activeTab === 'doctor-and-party-ledger' && (
          <LedgerView
            mode="ledger"
            customers={customers}
            h1Records={h1Records}
            stockists={stockists}
            medicines={medicines}
            batches={batches}
            debitNotes={debitNotes}
            dailySales={todayDailySales}
            controlledSubTab={currentNav.ledgerSubTab}
            onChangeSubTab={(ledgerSubTab) =>
              navigateOrPopTo((cur) => ({ ...cur, ledgerSubTab }))
            }
            onGoBack={handleGoBack}
            closeModalNonce={closeModalNonce}
            onReceiveCustomerPayment={handleReceiveCustomerPayment}
            onSettleStockist={handleSettleStockist}
            onStartBillForCustomer={(custId) => {
              setSelectedCustomerId(custId);
              const target = customers.find((c) => c.id === custId);
              setQuickPhone(
                target && target.id !== WALKIN_CUSTOMER_ID
                  ? extractIndianMobile10(target.phone) || ''
                  : ''
              );
              navigateToSalesBilling();
            }}
            onAddBatchToBill={(medId, batId) => {
              handleAddToCart(medId, batId, 1);
              navigateToSalesBilling();
            }}
            onCreateDebitNote={handleCreateDebitNote}
            onOpenCreateLedger={(opts) => openCreateLedger(opts)}
            storeName={appSettings.invoice.storeName}
            storeAddress={appSettings.invoice.address}
            storePhone={appSettings.invoice.phone}
          />
        )}

        {activeTab === 'purchased' && (
          <LedgerView
            mode="purchased"
            customers={customers}
            h1Records={h1Records}
            stockists={stockists}
            medicines={medicines}
            batches={batches}
            debitNotes={debitNotes}
            dailySales={todayDailySales}
            controlledPurchasedNav={currentNav.purchasedNav}
            onChangePurchasedNav={(purchasedNav) =>
              navigateOrPopTo((cur) => ({ ...cur, purchasedNav }))
            }
            onGoBack={handleGoBack}
            closeModalNonce={closeModalNonce}
            onReceiveCustomerPayment={handleReceiveCustomerPayment}
            onSettleStockist={handleSettleStockist}
            onStartBillForCustomer={(custId) => {
              setSelectedCustomerId(custId);
              navigateToSalesBilling();
            }}
            onAddBatchToBill={(medId, batId) => {
              handleAddToCart(medId, batId, 1);
              navigateToSalesBilling();
            }}
            onCreateDebitNote={handleCreateDebitNote}
            onBulkInwardGrn={handleBulkInwardGrn}
            onOpenCreateLedger={(opts) =>
              openCreateLedger({ group: 'SUNDRY CREDITORS', ...opts })
            }
            storeName={appSettings.invoice.storeName}
            storeAddress={appSettings.invoice.address}
            storePhone={appSettings.invoice.phone}
            forceMobileView={isMobileApp}
          />
        )}

        {activeTab === 'reports' && (
          <ReportsView
            sales={todayDailySales}
            salesReturns={todaySalesReturns}
            medicines={medicines}
            batches={batches}
            debitNotes={debitNotes}
            customers={customers}
            stockists={stockists}
            daybookEntries={todayDaybookEntries}
            openingCash={openingCash}
            onUpdateOpeningCash={setOpeningCash}
            onAddDaybookEntry={handleAddDaybookEntry}
            onDeleteDaybookEntry={handleDeleteDaybookEntry}
            controlledSubTab={currentNav.reportsSubTab}
            onChangeSubTab={(reportsSubTab) =>
              navigateOrPopTo((cur) => ({ ...cur, reportsSubTab }))
            }
            openCashTallyNonce={openCashTallyNonce}
          />
        )}

        {activeTab === 'monthly-analytics' && (
          <MonthlyAnalyticsView
            storeName={appSettings.invoice.storeName}
            medicines={medicines}
            batches={batches}
            sales={mergedSalesHistory}
            salesReturns={salesReturns}
            stockists={stockists}
            debitNotes={debitNotes}
            customers={customers}
            daybookEntries={daybookEntries}
            openingCash={openingCash}
            openingBank={openingBank}
            onOpenCashTally={openCashTallyFromHome}
            onOpenDaybook={() =>
              pushNavSnapshot((cur) => ({
                ...cur,
                tab: 'reports',
                reportsSubTab: 'daybook',
              }))
            }
            onOpenAllSales={() =>
              pushNavSnapshot((cur) => ({
                ...cur,
                tab: 'sales',
                salesSubTab: 'sales',
              }))
            }
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            settings={appSettings}
            onUpdateSettings={handleUpdateSettings}
            activeSection={currentNav.settingsSection}
            onSelectSection={(settingsSection) =>
              navigateOrPopTo((cur) => ({ ...cur, settingsSection }))
            }
            invoiceCounter={invoiceCounter}
            onUpdateInvoiceCounter={handleUpdateInvoiceCounterFromSettings}
            authUser={authUser}
            isPairedStaff={isPairedStaff}
            pairedStoreName={pairedSession?.storeName || appSettings.invoice.storeName}
            cloudStoreExists={cloudStoreExists}
            onOpenCloudSync={() => setCloudModalOpen(true)}
            onSignIn={handleSignIn}
            onSignOut={handleSignOut}
            onPrintTestThermal={handlePrintTestThermal}
            onExportBackup={handleExportBackup}
            onApplySalesDefaultsToCurrentBill={handleApplySalesDefaultsToCurrentBill}
            onResetSettings={handleResetSettings}
            uiMode={uiMode}
            onChangeUiMode={handleChangeUiMode}
            connectedDevicesCount={connectedDevices.length}
          />
        )}

        {activeTab === 'expiry-returns' && (
          <ExpiryReturnsView
            medicines={medicines}
            batches={batches}
            debitNotes={debitNotes}
            storeName={appSettings.invoice.storeName}
            storeId={activeStoreId}
            isMobileApp={isMobileApp}
            onCreateDebitNote={handleCreateDebitNote}
          />
        )}

        {activeTab === 'stock-audit' && (
          <StockAuditView
            medicines={medicines}
            batches={batches}
            storeId={activeStoreId}
            actorName={currentActorName}
            isMobileApp={isMobileApp}
            onUpdateBatch={handleUpdateBatch}
            onLogAction={(title, detail, amount) =>
              recordActivity({
                category: 'stock',
                title,
                detail,
                actor: currentActorName,
                amount,
              })
            }
          />
        )}

        {activeTab === 'drug-safety' && (
          <DrugSafetyView medicines={medicines} isMobileApp={isMobileApp} />
        )}

        {activeTab === 'price-alerts' && (
          <PriceMarginView
            medicines={medicines}
            batches={batches}
            sales={todayDailySales}
            isMobileApp={isMobileApp}
            onOpenStock={() => navigateToTab('medicine-and-stock')}
          />
        )}

        {activeTab === 'activity-log' && (
          <ActivityLogView
            entries={activityLog}
            storeId={activeStoreId}
            isOwner={!isPairedStaff}
            isMobileApp={isMobileApp}
            onCleared={() => setActivityLog([])}
          />
        )}
      </main>

      <BottomNav
        activeTab={activeTab}
        onSelectTab={navigateToTab}
        onOpenSettings={(section = null) =>
          pushNavSnapshot((cur) => ({
            ...cur,
            tab: 'settings',
            settingsSection: section,
          }))
        }
        expiryAlertCount={expiryAlertCount}
        onOpenExpiryWatch={() => {
          setStockExpiryPreset({ window: '3m', nonce: Date.now() });
          pushNavSnapshot((cur) => ({
            ...cur,
            tab: 'medicine-and-stock',
            stockViewMode: 'cards',
          }));
        }}
        onOpenScanner={() => setScannerOpen(true)}
        onOpenRxScanner={() => setRxScannerOpen(true)}
        cloudUserEmail={displayCloudEmail}
        onOpenCloudSync={() => setCloudModalOpen(true)}
        isMobileApp={isMobileApp}
        uiMode={uiMode}
        onChangeUiMode={handleChangeUiMode}
        connectedDevicesCount={connectedDevices.length}
      />

      <OfflineIndicator />

      {/* Modals (mounted conditionally to avoid closed-modal hook/render overhead on mobile) */}
      {cloudModalOpen && (
        <CloudSyncModal
          isOpen={cloudModalOpen}
          onClose={() => setCloudModalOpen(false)}
          user={authUser}
          authReady={authReady}
          isPairedStaff={isPairedStaff}
          pairedSession={pairedSession}
          initialPairCode={urlPairCode}
          storeName={appSettings.invoice.storeName}
          cloudStoreExists={cloudStoreExists}
          cloudLoading={cloudLoading}
          cloudSyncState={cloudSyncState}
          onForceSync={handleForceCloudSync}
          needsInitialSetup={needsInitialSetup}
          onSignIn={handleSignIn}
          onSignOut={handleSignOut}
          onPairWithCode={handlePairWithCode}
          onDisconnectPairedDevice={handleDisconnectPairedDevice}
          onInitializeStore={handleInitializeCloudStore}
          onClearDemo={handleClearDemo}
          hasDemoItems={hasDemoItems}
          connectedDevices={connectedDevices}
          currentDeviceId={currentDeviceId}
          onRemoveDevice={handleRemoveDevice}
          pairings={pairings}
          pairedMembers={pairedMembers}
          onCreatePairing={handleCreatePairing}
          onRevokePairing={handleRevokePairing}
          onRevokeMember={handleRevokeMember}
        />
      )}

      {addMedOpen && (
        <AddMedicineModal
          isOpen={addMedOpen}
          onClose={() => {
            setAddMedOpen(false);
            setAddMedInitialQuery('');
          }}
          medicines={medicines}
          batches={batches}
          billTier={billTier}
          initialQuery={addMedInitialQuery}
          defaultSearchMode={appSettings.sales.defaultPosSearchMode}
          blockExpiredBatchSale={appSettings.sales.blockExpiredBatchSale}
          onAddToCart={handleAddToCart}
          onOpenQuickAdd={(seed) => {
            setAddMedOpen(false);
            setAddMedInitialQuery('');
            openPosQuickAdd(seed);
          }}
          isMobileApp={isMobileApp}
        />
      )}

      {posQuickAddOpen && (
        <PosQuickAddModal
          isOpen={posQuickAddOpen}
          seed={posQuickAddSeed}
          medicines={medicines}
          batches={batches}
          billTier={billTier}
          allowLooseTabletBilling={appSettings.sales.allowLooseTabletBilling}
          onClose={() => {
            setPosQuickAddOpen(false);
            setPosQuickAddSeed(null);
          }}
          onSubmit={handleInstantPosAddAndSell}
        />
      )}

      {saltAltOpen && (
        <SaltAlternateModal
          isOpen={saltAltOpen}
          onClose={() => setSaltAltOpen(false)}
          medicines={medicines}
          batches={batches}
          cart={cart}
          focusedMedicineId={saltAltMedId}
          onSwapOrAdd={handleSwitchSaltSubstitute}
          isMobileApp={isMobileApp}
        />
      )}

      {scannerOpen && (
        <BarcodeScannerModal
          isOpen={scannerOpen}
          onClose={() => setScannerOpen(false)}
          medicines={medicines}
          batches={batches}
          onScanBarcode={handleScanBarcode}
          onAddToCart={handleAddToCart}
          onApplyRxPreset={() => {
            const validBatches = new Set(batches.map((b) => b.id));
            setCart(INITIAL_CART.filter((item) => validBatches.has(item.batchId)));
            setSelectedDoctorId('doc-gupta');
            navigateToSalesBilling();
            showToast('Loaded Dr. Gupta Rx #RX-DEL-98402');
          }}
          isMobileApp={isMobileApp}
        />
      )}

      {rxScannerOpen && (
        <PrescriptionScannerModal
          isOpen={rxScannerOpen}
          onClose={() => {
            clearFlag(DRAFT_KEYS.RX_SCANNER_OPEN);
            setRxScannerOpen(false);
          }}
          medicines={medicines}
          batches={batches}
          onAddToCart={handleAddToCart}
          onGoToBilling={navigateToSalesBilling}
          onOpenSaltFinderWithQuery={(q) => {
            clearFlag(DRAFT_KEYS.RX_SCANNER_OPEN);
            setRxScannerOpen(false);
            setSaltAltMedId(null);
            setSaltAltOpen(true);
            showToast(`Lookup composition: ${q}`);
          }}
          isMobileApp={isMobileApp}
        />
      )}

      {editDocPatientOpen && (
        <EditDoctorPatientModal
          isOpen={editDocPatientOpen}
          onClose={() => setEditDocPatientOpen(false)}
          customers={customers}
          doctors={doctors}
          selectedCustomerId={selectedCustomerId}
          selectedDoctorId={selectedDoctorId}
          onSaveSelection={(custId, docId) => {
            setSelectedCustomerId(custId);
            setSelectedDoctorId(docId);
            const target = customers.find((c) => c.id === custId);
            setQuickPhone(
              target && target.id !== WALKIN_CUSTOMER_ID
                ? extractIndianMobile10(target.phone) || ''
                : ''
            );
            if (target && target.id !== WALKIN_CUSTOMER_ID) {
              if (target.defaultBillTier === 'doctor' || target.defaultBillTier === 'retail') {
                setBillTier(target.defaultBillTier);
              }
              const fixedOff =
                typeof target.defaultDiscPct === 'number' ? target.defaultDiscPct : 0;
              showToast(
                `${target.name}${fixedOff > 0 ? ` · ${fixedOff}% Fixed Off` : ''}${
                  target.rateNote ? ` · ${target.rateNote}` : ''
                }`
              );
            } else {
              showToast('Updated buyer / party on bill');
            }
          }}
          onAddCustomer={(name, phone) => {
            const newCust: Customer = {
              id: `cust-${Date.now()}`,
              name,
              phone,
              khataBalance: 0,
              creditLimit: 3000,
              loyaltyPoints: 0,
              lastVisit: 'Today',
              transactions: [],
            };
            setCustomers((prev) => [newCust, ...prev]);
            setSelectedCustomerId(newCust.id);
            setQuickPhone(extractIndianMobile10(phone) || '');
            if (isCloudSynced && activeStoreId) {
              void cloudAddCustomer(activeStoreId, newCust);
            }
            showToast(`Created patient account: ${name}`);
          }}
          onOpenCreateLedger={() =>
            openCreateLedger({ group: 'SUNDRY DEBTORS', selectOnSaveInPos: true })
          }
          isMobileApp={isMobileApp}
        />
      )}

      {createLedgerOpen && (
        <CreateLedgerModal
          isOpen={createLedgerOpen}
          onClose={() => setCreateLedgerOpen(false)}
          defaultGroup={createLedgerOpts.group}
          editCustomerId={createLedgerOpts.customerId}
          editSupplierName={createLedgerOpts.supplierName}
          customers={customers}
          stockists={stockists}
          sales={mergedSalesHistory}
          onSaveLedger={handleSaveMargLedger}
          isMobileApp={isMobileApp}
        />
      )}

      {alertsOpen && (
        <AlertsDrawerModal
          isOpen={alertsOpen}
          onClose={() => setAlertsOpen(false)}
          heldBills={heldBills}
          customers={customers}
          onResumeHeldBill={handleResumeHeldBill}
          onDeleteHeldBill={(id) =>
            setHeldBills((prev) => prev.filter((hb) => hb.id !== id))
          }
          expiryAlertCount={expiryAlertCount}
          onGoToExpiry={() => {
            setStockExpiryPreset({ window: '3m', nonce: Date.now() });
            pushNavSnapshot((cur) => ({
              ...cur,
              tab: 'medicine-and-stock',
              stockViewMode: 'cards',
            }));
          }}
          isMobileApp={isMobileApp}
        />
      )}

      {upiQrOpen && (
        <UpiQrModal
          isOpen={upiQrOpen}
          amount={summary.netPayable}
          invoiceNo={invoiceNo}
          upiId={appSettings.invoice.upiId}
          waHref={upiWaPayload?.waHref}
          waDisplayPhone={upiWaPayload?.displayPhone}
          onClose={() => setUpiQrOpen(false)}
          onConfirmPaid={() => {
            setUpiQrOpen(false);
            finalizeInvoice();
          }}
          isMobileApp={isMobileApp}
        />
      )}

      {saleSuccessSplash && (
        <SaleSuccessOverlay
          invoice={saleSuccessSplash.invoice}
          appSettings={appSettings}
          autoOpenBill={saleSuccessSplash.autoOpenBill}
          soundEnabled={appSettings.sales.saleSuccessSound !== false}
          onToggleSound={() =>
            handleUpdateSettings((prev) => ({
              ...prev,
              sales: {
                ...prev.sales,
                saleSuccessSound: !(prev.sales.saleSuccessSound !== false),
              },
            }))
          }
          onProceedToBill={() => {
            const target = saleSuccessSplash?.invoice ?? null;
            setSaleSuccessSplash(null);
            if (target) {
              setCompletedInvoiceJustSold(true);
              setCompletedInvoice(target);
            }
          }}
          onDismissOnly={() => setSaleSuccessSplash(null)}
        />
      )}

      {completedInvoice && (
        <ThermalReceiptModal
          invoice={completedInvoice}
          appSettings={appSettings}
          forcePrintFormat={receiptOverride.format}
          autoPrintTriggerNonce={receiptOverride.autoPrintNonce}
          justSold={completedInvoiceJustSold}
          onClose={() => {
            setCompletedInvoice(null);
            setCompletedInvoiceJustSold(false);
            setReceiptOverride({ format: null, autoPrintNonce: 0 });
          }}
        />
      )}

      {quickFinderOpen && (
        <QuickFinderModal
          isOpen={quickFinderOpen}
          onClose={() => setQuickFinderOpen(false)}
          medicines={medicines}
          batches={batches}
          customers={customers}
          stockists={stockists}
          blockExpiredBatchSale={appSettings.sales.blockExpiredBatchSale}
          onAddToBill={(medId, batId) => {
            handleAddToCart(medId, batId, 1);
            navigateToSalesBilling();
          }}
          onNavigateTab={navigateToTab}
          onTriggerAction={handleQuickAction}
        />
      )}

      <ComboQuickBillModal
        isOpen={Boolean(comboModalGroupId)}
        initialGroupId={comboModalGroupId ?? undefined}
        storeId={activeStoreId}
        medicines={medicines}
        batches={batches}
        billTier={billTier}
        blockExpiredSale={appSettings.sales.blockExpiredBatchSale}
        onClose={() => setComboModalGroupId(null)}
        onConfirmAdd={handleConfirmComboBill}
        onOpenQuickAdd={openPosQuickAdd}
      />
    </div>
  );
}
