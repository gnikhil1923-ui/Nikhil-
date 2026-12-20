import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  Medicine,
  MedicineBatch,
  PurchaseOrderItem,
  PurchaseOrderRecord,
  ScheduleType,
  StockistPayable,
} from '../types/pharmacy';
import {
  calculateSchemePurchase,
  formatExpiryInput,
  formatINR,
  getDaysToExpiry,
  getExpirySeverity,
  round2,
} from '../utils/billing';
import {
  isMissingOrPlaceholderSalt,
  lookupMedicineMasterApi,
  lookupMedicineSaltsApi,
  scanMedicineStripApi,
} from '../utils/saltLookup';
import {
  findInstantMedicineMatch,
  MasterSearchMatch,
  normAlphaNumName,
  saveLearnedMedicines,
  searchMedicineMaster,
  subscribeMedicineMasterUpdates,
} from '../data/indianMedicineMaster';
import {
  BatchMemoryRecord,
  loadBatchMemory,
  lookupBatchMatches,
  parseGs1PharmaBarcode,
  syncBatchesIntoMemory,
} from '../utils/batchMemory';
import { DistributorAutocomplete, buildDistributorSuggestions } from './DistributorAutocomplete';
import { SaltAutocompleteInput, buildSimilarSaltSuggestions } from './SaltAutocompleteInput';
import { prepareRawImageForCropper, rotateImageUrl90 } from '../utils/documentScanner';
import {
  MobileAddItemScreen,
  MobileScannedReviewDraft,
  MobileScannedReviewScreen,
  MobileScannerFlowModal,
} from './MobileStockOverlays';

const normalizeMedGroupKey = (name: string) =>
  name.trim().toLowerCase().replace(/\s+/g, ' ');

const normalizeMedLooseKey = (name: string) =>
  name
    .toLowerCase()
    .replace(/\b(tablets?|tabs?|capsules?|caps?|syrups?|syps?|suspensions?|susps?|injections?|injs?|drops?|drps?|ointments?|oints?|creams?|gels?)\b/g, ' ')
    .replace(/[^a-z0-9]/g, '');

const PACK_UNIT_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'Tab', label: 'Tab (Tablet)' },
  { value: 'Cap', label: 'Cap (Capsule)' },
  { value: 'Syp', label: 'Syp (Syrup)' },
  { value: 'Susp', label: 'Susp (Suspension)' },
  { value: 'Drop', label: 'Drop (Drops)' },
  { value: 'Inj', label: 'Inj (Injection)' },
  { value: 'Vial', label: 'Vial' },
  { value: 'Amp', label: 'Amp (Ampoule)' },
  { value: 'Oint', label: 'Oint (Ointment / Cream)' },
  { value: 'Gel', label: 'Gel' },
  { value: 'Lotion', label: 'Lotion' },
  { value: 'Spray', label: 'Spray' },
  { value: 'Powder', label: 'Powder' },
  { value: 'Sachet', label: 'Sachet' },
  { value: 'Inhaler', label: 'Inhaler / Rotacap' },
  { value: 'Pen', label: 'Pen (Insulin / Prefilled)' },
  { value: 'ml', label: 'ml (Liquid)' },
  { value: 'gm', label: 'gm (Gram)' },
  { value: 'Bottle', label: 'Bottle' },
  { value: 'Tube', label: 'Tube' },
  { value: 'Pack', label: 'Pack / Kit' },
  { value: 'Pcs', label: 'Pcs (Pieces)' },
];

function isEditableDomTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return Boolean(
    el.tagName === 'INPUT' ||
      el.tagName === 'TEXTAREA' ||
      el.tagName === 'SELECT' ||
      el.isContentEditable
  );
}

function focusAndScrollElement(el: HTMLElement | null | undefined, selectText = false) {
  if (!el) return;
  el.focus({ preventScroll: false });
  if (
    selectText &&
    el instanceof HTMLInputElement &&
    el.type !== 'checkbox' &&
    el.type !== 'date'
  ) {
    el.select();
  }
}

function advanceFormFieldFocus(
  container: HTMLElement | null,
  current: HTMLElement,
  selector: string,
  direction: 1 | -1
) {
  if (!container) return;
  const fields = Array.from(container.querySelectorAll<HTMLElement>(selector)).filter(
    (node) => !node.hasAttribute('disabled') && node.offsetParent !== null
  );
  const idx = fields.indexOf(current);
  if (idx < 0) return;
  const nextIdx = idx + direction;
  if (nextIdx >= 0 && nextIdx < fields.length) {
    focusAndScrollElement(fields[nextIdx], true);
  }
}

function getVisibleGridColumns(gridEl: HTMLElement | null): number {
  if (!gridEl) return 1;
  const cards = Array.from(gridEl.querySelectorAll<HTMLElement>('[data-stock-card-index]'));
  if (cards.length <= 1) return 1;
  const firstTop = cards[0].getBoundingClientRect().top;
  let cols = 1;
  for (let i = 1; i < cards.length; i += 1) {
    if (Math.abs(cards[i].getBoundingClientRect().top - firstTop) <= 8) {
      cols += 1;
    } else {
      break;
    }
  }
  return Math.max(1, cols);
}

function parseSaltIngredients(rawSalt: string): Array<{ name: string; strength: string }> {
  const cleaned = rawSalt.trim();
  if (!cleaned) return [];
  const parts = cleaned
    .split(/\s*\+\s*|\s*,\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.map((part) => {
    const match = part.match(
      /^(.+?)\s+(\d+(?:\.\d+)?\s*(?:mg|mcg|g|kg|ml|l|iu|%|w\/v|w\/w|million|bil|crore|billion)(?:\s*\/\s*\d*(?:\.\d+)?\s*(?:mg|mcg|g|ml|l))?)(?:\s+(?:tab|tabs|tablet|cap|caps|capsule|inj|injection|syp|syrup|susp|suspension|gel|cream|oint|ointment|drops|drop|spray|powder))?$/i
    );
    if (match) {
      return { name: match[1].trim(), strength: match[2].trim() };
    }
    const numMatch = part.match(/^(.+?)\s+(\d+(?:\.\d+)?\s*[a-zA-Z%]+)$/);
    if (numMatch) {
      return { name: numMatch[1].trim(), strength: numMatch[2].trim() };
    }
    return { name: part, strength: 'Active' };
  });
}

export interface InwardBatchPayload {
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

export interface NewMedicinePayload {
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

type GrnQueueItem = (InwardBatchPayload | NewMedicinePayload) & {
  queueId: string;
  displayName: string;
  totalPacksIntoStock: number;
  remLooseUnits: number;
  grossAmount: number;
  schemeDiscountAmount: number;
  discountAmount: number;
  taxableValue: number;
  gstAmount: number;
  schemeLabel: string;
};

export type ExpiryWindowFilter = 'all' | 'expired' | '1m' | '3m' | '6m' | '12m' | 'returned';

interface StockInventoryViewProps {
  medicines: Medicine[];
  batches: MedicineBatch[];
  stockists?: StockistPayable[];
  onAddToBill: (medicineId: string, batchId: string) => void;
  onOpenSaltAlt: (medicineId: string) => void;
  onInwardBatch: (payload: Omit<InwardBatchPayload, 'kind'>) => void;
  onUpdateBatch: (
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
  ) => void;
  onDeleteBatch: (batchId: string) => void;
  onCreateMedicineWithBatch: (payload: Omit<NewMedicinePayload, 'kind'>) => void;
  onBulkInwardGrn: (items: Array<InwardBatchPayload | NewMedicinePayload>) => void;
  onMarkBatchStatus: (
    batchId: string,
    status: 'clearance' | 'returned' | 'quarantined'
  ) => void;
  onUpdateMedicineSalts?: (
    updates: Array<{
      id: string;
      salt: string;
      manufacturer?: string;
      schedule?: ScheduleType;
    }>,
    toastText?: string
  ) => void;
  minStockOverrides?: Record<string, number>;
  purchaseOrders?: PurchaseOrderRecord[];
  onUpdateMinStock?: (medicineId: string, minStock: number) => void;
  onCreatePurchaseOrder?: (supplierName: string, items: PurchaseOrderItem[]) => void;
  expiryPreset?: { window: ExpiryWindowFilter; nonce: number } | null;
  controlledViewMode?: 'cards' | 'profit' | 'shortbook';
  onChangeViewMode?: (mode: 'cards' | 'profit' | 'shortbook') => void;
  closeModalNonce?: number;
  storeName?: string;
  storeAddress?: string;
  storePhone?: string;
  forceMobileView?: boolean;
}

type StockFilter = 'all' | 'sch-h1-x' | 'low-stock' | 'cold-chain' | 'otc' | 'clearance';
type InwardMode = 'existing' | 'new-med';

function parseExpiryToIso(mmYy: string): string {
  const cleaned = mmYy.trim();
  const digits = cleaned.replace(/\D/g, '');
  if (!cleaned.includes('/') && digits.length === 4) {
    const mm = Math.min(12, Math.max(1, parseInt(digits.slice(0, 2), 10) || 9));
    const yy = digits.slice(2, 4);
    return `20${yy}-${String(mm).padStart(2, '0')}-28`;
  }
  const [mm, yy] = cleaned.split('/');
  if (mm && yy && mm.length <= 2 && yy.length === 2) {
    const mmNum = Math.min(12, Math.max(1, parseInt(mm, 10) || 9));
    return `20${yy}-${String(mmNum).padStart(2, '0')}-28`;
  }
  return '2028-09-28';
}

function getEffectiveNetRate(batch: MedicineBatch, med: Medicine): number {
  if (batch.netRate !== undefined) return batch.netRate;
  const gstRate = batch.batchGstRate ?? med.gstPct;
  const afterDisc = batch.ptr * (1 - (batch.purchaseDiscountPct ?? 0) / 100);
  if (batch.gstMode === 'incl') return round2(afterDisc);
  return round2(afterDisc * (1 + gstRate / 100));
}

function getBatchProfitability(batch: MedicineBatch): {
  ratio: number;
  pct: number;
  isLowMargin: boolean;
  marginAmount: number;
} {
  const mrp = batch.mrp;
  const ptr = batch.ptr;
  const ratio = mrp > 0 ? (mrp - ptr) / mrp : 0;
  const pct = round2(ratio * 100);
  return {
    ratio,
    pct,
    isLowMargin: ratio < 0.15,
    marginAmount: round2(mrp - ptr),
  };
}

function computeStandardPtrFromMrp(
  mrp: number,
  gstPct: number,
  gstMode: 'excl' | 'incl',
  marginPct = 20
): number {
  if (!(mrp > 0)) return 0;
  const targetLanding = mrp * (1 - marginPct / 100);
  if (gstMode === 'incl') return round2(targetLanding);
  return round2(targetLanding / (1 + Math.max(0, gstPct) / 100));
}

export const StockInventoryView: React.FC<StockInventoryViewProps> = ({
  medicines,
  batches,
  stockists = [],
  onAddToBill,
  onOpenSaltAlt,
  onUpdateBatch,
  onDeleteBatch,
  onBulkInwardGrn,
  onMarkBatchStatus,
  onUpdateMedicineSalts,
  minStockOverrides = {},
  purchaseOrders = [],
  onUpdateMinStock,
  onCreatePurchaseOrder,
  expiryPreset,
  controlledViewMode,
  onChangeViewMode,
  closeModalNonce,
  storeName = 'Gupta Medicals',
  storeAddress = 'Madanpur, Deoria',
  storePhone = '8181811923',
  forceMobileView = false,
}) => {
  const distributorSuggestions = useMemo(
    () => buildDistributorSuggestions(stockists, batches),
    [stockists, batches]
  );
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [searchMode, setSearchMode] = useState<'medicine' | 'salt'>('medicine');
  const [cardRenderLimit, setCardRenderLimit] = useState(48);
  const loadMoreCardsRef = useRef<HTMLDivElement | null>(null);
  const medById = useMemo(() => {
    const map = new Map<string, Medicine>();
    for (const m of medicines) map.set(m.id, m);
    return map;
  }, [medicines]);
  const [saltBackfillLoading, setSaltBackfillLoading] = useState(false);
  const [saltBackfillMessage, setSaltBackfillMessage] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [autoFetchingMedInfo, setAutoFetchingMedInfo] = useState(false);
  const [stripScanLoading, setStripScanLoading] = useState(false);
  const [stripScanStatus, setStripScanStatus] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [showMedMasterDrop, setShowMedMasterDrop] = useState(false);
  const [medMasterHighlightIdx, setMedMasterHighlightIdx] = useState(-1);
  const [masterCatalogTick, setMasterCatalogTick] = useState(0);
  const [appliedBatchHint, setAppliedBatchHint] = useState<string | null>(null);
  const [inwPtrManuallyEdited, setInwPtrManuallyEdited] = useState(false);
  const [showQuickScanCamera, setShowQuickScanCamera] = useState(false);
  const [quickScanStreamError, setQuickScanStreamError] = useState<string | null>(null);
  const [quickScanVideoReady, setQuickScanVideoReady] = useState(false);
  const [quickScanAutoMode, setQuickScanAutoMode] = useState(true);
  const [quickScanStability, setQuickScanStability] = useState(0);
  const [quickScanLiveHint, setQuickScanLiveHint] = useState(
    'Point camera at medicine strip — auto-detecting...'
  );
  const [quickScanCapturedUrl, setQuickScanCapturedUrl] = useState<string | null>(null);
  const [quickScanPhotoError, setQuickScanPhotoError] = useState<string | null>(null);
  const [isNarrowViewport, setIsNarrowViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onResize = () => setIsNarrowViewport(window.innerWidth < 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const isMobileView = forceMobileView || isNarrowViewport;
  const isMobileViewRef = useRef(isMobileView);
  isMobileViewRef.current = isMobileView;
  const [mobileSummaryOpen, setMobileSummaryOpen] = useState(true);
  const [inwMfgDate, setInwMfgDate] = useState('');
  const [mobileScanCompleted, setMobileScanCompleted] = useState(false);
  const [pendingMobileReviewDraft, setPendingMobileReviewDraft] =
    useState<MobileScannedReviewDraft | null>(null);
  const [mobileReviewDraft, setMobileReviewDraft] =
    useState<MobileScannedReviewDraft | null>(null);

  const [cameraRetryNonce, setCameraRetryNonce] = useState(0);
  const [stripLastPhotoUrl, setStripLastPhotoUrl] = useState<string | null>(null);
  const stripFileInputRef = useRef<HTMLInputElement>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement>(null);
  const quickScanVideoRef = useRef<HTMLVideoElement | null>(null);
  const quickScanCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const quickScanMotionCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const prevFrameLumaRef = useRef<Uint8Array | null>(null);
  const lastScannedLumaRef = useRef<Uint8Array | null>(null);
  const lastScanCompletedAtRef = useRef<number>(0);
  const scanInFlightRef = useRef(false);
  const quickScanSessionRef = useRef(0);
  const autoCapturedOnceRef = useRef(false);
  const quickScanStreamRef = useRef<MediaStream | null>(null);

  type LiveMultiScanDraft = {
    medicineName: string;
    manufacturer: string;
    salt: string;
    batchNo: string;
    expiry: string;
    mfgDate: string;
    mrp: number;
    packSize: number;
    packUnit: string;
    schedule: ScheduleType;
    hsn: string;
    gstPct: 0 | 5 | 12 | 18;
    barcode: string;
    sidesScanned: number;
  };
  const emptyLiveMultiScan: LiveMultiScanDraft = {
    medicineName: '',
    manufacturer: '',
    salt: '',
    batchNo: '',
    expiry: '',
    mfgDate: '',
    mrp: 0,
    packSize: 10,
    packUnit: 'Tab',
    schedule: 'OTC',
    hsn: '3004',
    gstPct: 12,
    barcode: '',
    sidesScanned: 0,
  };
  const [liveMultiScan, setLiveMultiScan] = useState<LiveMultiScanDraft>(emptyLiveMultiScan);
  const liveMultiScanRef = useRef<LiveMultiScanDraft>(emptyLiveMultiScan);
  const [lastScanDeltaNote, setLastScanDeltaNote] = useState<string | null>(null);

  const stopQuickScanStream = useCallback(() => {
    if (quickScanStreamRef.current) {
      quickScanStreamRef.current.getTracks().forEach((track) => track.stop());
      quickScanStreamRef.current = null;
    }
    if (quickScanVideoRef.current) {
      quickScanVideoRef.current.srcObject = null;
    }
    setQuickScanVideoReady(false);
  }, []);

  useEffect(() => {
    if (!showQuickScanCamera || quickScanCapturedUrl) {
      stopQuickScanStream();
      if (!showQuickScanCamera) {
        setQuickScanStreamError(null);
      }
      return undefined;
    }
    let cancelled = false;
    setQuickScanStreamError(null);
    setQuickScanVideoReady(false);
    setQuickScanStability(0);
    setQuickScanLiveHint(
      quickScanAutoMode
        ? 'Hold medicine front for Name & Company, then rotate for Batch, Exp & MRP'
        : 'Align box or strip inside frame & tap Scan Now'
    );
    prevFrameLumaRef.current = null;

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setQuickScanStreamError(
        'Live camera preview is not supported in this browser. Tap Snap Camera or choose a photo.'
      );
      return undefined;
    }

    navigator.mediaDevices
      .getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        quickScanStreamRef.current = stream;
        if (quickScanVideoRef.current) {
          quickScanVideoRef.current.srcObject = stream;
          quickScanVideoRef.current.play().catch(() => {});
          if (quickScanVideoRef.current.videoWidth > 0) {
            setQuickScanVideoReady(true);
          }
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const msg =
          err instanceof Error &&
          (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')
            ? 'Camera permission blocked. Browser address bar mein Camera allow karein aur "Allow Camera" dabayein, ya "Snap Camera" use karein.'
            : 'Camera open nahi ho paaya. "Allow Camera" retry karein ya "Snap Camera" use karein.';
        setQuickScanStreamError(msg);
      });

    return () => {
      cancelled = true;
      stopQuickScanStream();
    };
  }, [showQuickScanCamera, quickScanCapturedUrl, quickScanAutoMode, cameraRetryNonce, stopQuickScanStream]);

  useEffect(() => {
    syncBatchesIntoMemory(batches, medicines);
  }, [batches, medicines]);
  const [filter, setFilter] = useState<StockFilter>('all');
  const [rackFilter, setRackFilter] = useState<string>('all');
  const [stockSortBy, setStockSortBy] = useState<
    'default' | 'name-asc' | 'stock-asc' | 'expiry-asc' | 'value-desc' | 'margin-desc'
  >('default');
  const [catalogLayout, setCatalogLayout] = useState<'cards' | 'table'>(() => {
    try {
      return localStorage.getItem('marg_stock_layout') === 'table' ? 'table' : 'cards';
    } catch {
      return 'cards';
    }
  });
  const handleChangeCatalogLayout = (next: 'cards' | 'table') => {
    setCatalogLayout(next);
    try {
      localStorage.setItem('marg_stock_layout', next);
    } catch {
      // ignore storage quota errors
    }
  };
  const [expiryFilter, setExpiryFilter] = useState<ExpiryWindowFilter>('all');
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const [internalViewMode, setInternalViewMode] = useState<'cards' | 'profit' | 'shortbook'>('cards');
  const stockViewMode = controlledViewMode ?? internalViewMode;
  const setStockViewMode = (next: 'cards' | 'profit' | 'shortbook') => {
    if (onChangeViewMode) onChangeViewMode(next);
    else setInternalViewMode(next);
  };
  const [shortbookShowAll, setShortbookShowAll] = useState(false);
  const [poSelectedMeds, setPoSelectedMeds] = useState<Record<string, boolean>>({});
  const [poOrderQtys, setPoOrderQtys] = useState<Record<string, number>>({});
  const [poSupplierFilter, setPoSupplierFilter] = useState<string>('all');
  const [profitTierFilter, setProfitTierFilter] = useState<'all' | 'high' | 'standard' | 'minimal'>('all');
  const [profitSortBy, setProfitSortBy] = useState<'margin-desc' | 'margin-asc' | 'profit-desc'>('margin-desc');
  const [showInwardModal, setShowInwardModal] = useState(false);
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [inwardMode, setInwardMode] = useState<InwardMode>('new-med');
  const [grnQueue, setGrnQueue] = useState<GrnQueueItem[]>([]);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (expiryPreset) {
      setExpiryFilter(expiryPreset.window);
      setShowMoreFilters(true);
    }
  }, [expiryPreset]);

  // Keyboard navigation refs
  const searchInputRef = useRef<HTMLInputElement>(null);
  const stockCardsGridRef = useRef<HTMLDivElement>(null);
  const stockTableBodyRef = useRef<HTMLTableSectionElement>(null);
  const profitTableBodyRef = useRef<HTMLTableSectionElement>(null);
  const shortbookTableBodyRef = useRef<HTMLTableSectionElement>(null);
  const detailModalRef = useRef<HTMLDivElement>(null);
  const editFormRef = useRef<HTMLFormElement>(null);
  const deleteModalRef = useRef<HTMLDivElement>(null);
  const inwardFormRef = useRef<HTMLFormElement>(null);
  const addMenuRef = useRef<HTMLDivElement>(null);
  const lastFocusedElementRef = useRef<HTMLElement | null>(null);

  const captureReturnFocus = useCallback(() => {
    const active = document.activeElement as HTMLElement | null;
    if (active && active !== document.body) {
      lastFocusedElementRef.current = active;
    }
  }, []);

  const restoreReturnFocus = useCallback(() => {
    const target = lastFocusedElementRef.current;
    window.setTimeout(() => {
      if (target && document.contains(target)) {
        target.focus();
      } else if (window.innerWidth >= 768) {
        searchInputRef.current?.focus();
      }
    }, 0);
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.innerWidth >= 768) {
      const timer = window.setTimeout(() => {
        searchInputRef.current?.focus({ preventScroll: true });
      }, 40);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, []);

  // Selected medicine detail modal + Edit & Delete existing batch modal state
  const [detailBatchId, setDetailBatchId] = useState<string | null>(null);
  const [editingItem, setEditingItem] = useState<{
    med: Medicine;
    batch: MedicineBatch;
  } | null>(null);
  const [deletingItem, setDeletingItem] = useState<{
    med: Medicine;
    batch: MedicineBatch;
  } | null>(null);

  useEffect(() => {
    if (closeModalNonce) {
      setShowAddMenu(false);
      setShowQuickScanCamera(false);
      setShowInwardModal(false);
      setMobileScanCompleted(false);
      setPendingMobileReviewDraft(null);
      setMobileReviewDraft(null);
      setDetailBatchId(null);
      setEditingItem(null);
      setDeletingItem(null);
    }
  }, [closeModalNonce]);
  const [editStrips, setEditStrips] = useState('0');
  const [editLooseTabs, setEditLooseTabs] = useState('0');
  const [editMrp, setEditMrp] = useState('0');
  const [editPtr, setEditPtr] = useState('0');
  const [editNetRate, setEditNetRate] = useState('0');
  const [editRetailRate, setEditRetailRate] = useState('0');
  const [editDoctorRate, setEditDoctorRate] = useState('0');
  const [editExpiry, setEditExpiry] = useState('');
  const [editRack, setEditRack] = useState('');
  const [editSupplier, setEditSupplier] = useState('');
  const [editInvoiceNo, setEditInvoiceNo] = useState('');
  const [editPurchaseDateIso, setEditPurchaseDateIso] = useState('');
  const [editSalt, setEditSalt] = useState('');
  const [editSchedule, setEditSchedule] = useState<ScheduleType>('OTC');
  const [inlineSaltEditing, setInlineSaltEditing] = useState(false);
  const [inlineSaltDraft, setInlineSaltDraft] = useState('');

  useEffect(() => {
    setInlineSaltEditing(false);
    setInlineSaltDraft('');
  }, [detailBatchId]);

  // Inward GRN modal state
  const defaultMed = medicines[0];
  const defaultBatch = batches.find((b) => b.medicineId === defaultMed?.id);
  const [inwMedId, setInwMedId] = useState(defaultMed?.id ?? '');
  const [inwBatchNo, setInwBatchNo] = useState('');
  const [inwExpiry, setInwExpiry] = useState('09/28');
  const [inwBatchGstRate, setInwBatchGstRate] = useState<0 | 5 | 12 | 18>(defaultMed?.gstPct ?? 12);
  const [inwUnitPerPack, setInwUnitPerPack] = useState(String(defaultMed?.packSize ?? 10));
  const [inwNoOfPack, setInwNoOfPack] = useState('11');
  const [inwLooseUnit, setInwLooseUnit] = useState('0');
  const [inwMrp, setInwMrp] = useState('');
  const [inwPurchaseRate, setInwPurchaseRate] = useState('');
  const [inwRetailRate, setInwRetailRate] = useState('');
  const [inwDoctorRate, setInwDoctorRate] = useState('');
  const [inwRatesEdited, setInwRatesEdited] = useState(false);
  const [inwSchemeA, setInwSchemeA] = useState('');
  const [inwSchemeB, setInwSchemeB] = useState('');
  const inwScheme = useMemo(() => {
    const aNum = parseFloat(inwSchemeA);
    const bNum = parseFloat(inwSchemeB);
    const hasA = inwSchemeA.trim() !== '' && !Number.isNaN(aNum) && aNum > 0;
    const hasB = inwSchemeB.trim() !== '' && !Number.isNaN(bNum) && bNum > 0;
    if (!hasA && !hasB) return '';
    return `${hasA ? inwSchemeA.trim() : '0'}+${hasB ? inwSchemeB.trim() : '0'}`;
  }, [inwSchemeA, inwSchemeB]);
  const [inwGstMode, setInwGstMode] = useState<'excl' | 'incl'>('excl');
  const [inwDiscountPct, setInwDiscountPct] = useState('0');
  const [inwSupplier, setInwSupplier] = useState('Apollo Pharma Distributors');
  const [inwInvoiceNo, setInwInvoiceNo] = useState('');
  const [inwInvoiceDate, setInwInvoiceDate] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );

  // New medicine state
  const [newMedName, setNewMedName] = useState('');
  const [newManufacturer, setNewManufacturer] = useState('');
  const [newSalt, setNewSalt] = useState('');
  const [newHsn, setNewHsn] = useState('3004');
  const [newRack, setNewRack] = useState('A-10');
  const [newPackUnit, setNewPackUnit] = useState('Tab');
  const [newSchedule, setNewSchedule] = useState<ScheduleType>('OTC');
  const autoFilledMasterRef = useRef<{
    medName: string;
    manufacturer: string;
    salt: string;
  } | null>(null);
  const latestNewMedNameRef = useRef(newMedName);
  latestNewMedNameRef.current = newMedName;
  const newManufacturerRef = useRef(newManufacturer);
  newManufacturerRef.current = newManufacturer;
  const newSaltRef = useRef(newSalt);
  newSaltRef.current = newSalt;
  const inwMrpRef = useRef(inwMrp);
  inwMrpRef.current = inwMrp;
  const inwRatesEditedRef = useRef(inwRatesEdited);
  inwRatesEditedRef.current = inwRatesEdited;
  const attemptedOnlineNamesRef = useRef<Set<string>>(new Set());
  const onlineLookupSeqRef = useRef(0);

  useEffect(() => {
    return subscribeMedicineMasterUpdates(() => {
      setMasterCatalogTick((t) => t + 1);
    });
  }, []);

  const medMasterMatches = useMemo(() => {
    void masterCatalogTick;
    return searchMedicineMaster(newMedName, medicines, 20);
  }, [newMedName, medicines, masterCatalogTick]);

  const inwBatchMatches = useMemo(
    () => lookupBatchMatches(inwBatchNo, batches, medicines, 5),
    [inwBatchNo, batches, medicines]
  );

  const stockSearchBatchHistory = useMemo(
    () => lookupBatchMatches(search, batches, medicines, 4),
    [search, batches, medicines]
  );

  const handlePurchaseRateChange = (val: string) => {
    if (val !== '' && !/^\d*\.?\d*$/.test(val)) return;
    setInwPurchaseRate(val);
    setInwPtrManuallyEdited(val.trim() !== '');
    if (val.trim() === '') {
      setAppliedBatchHint(null);
    }
    if (!inwRatesEdited) {
      if (val.trim() === '') {
        setInwDoctorRate('');
      } else {
        const ptr = Math.max(0, parseFloat(val) || 0);
        setInwDoctorRate(String(round2(ptr * 1.1)));
      }
    }
  };

  const applyMarginPresetPtr = (marginPct: number) => {
    const mrpVal = parseFloat(inwMrp);
    if (!Number.isFinite(mrpVal) || mrpVal <= 0) return;
    const computedPtr = computeStandardPtrFromMrp(mrpVal, inwBatchGstRate, inwGstMode, marginPct);
    setInwPurchaseRate(String(computedPtr));
    setInwPtrManuallyEdited(true);
    if (!inwRatesEdited) {
      setInwDoctorRate(String(round2(computedPtr * 1.1)));
    }
    setAppliedBatchHint(
      `Applied ${marginPct}% margin · Purchase Rate ₹${computedPtr} on MRP ₹${mrpVal}`
    );
  };

  const findLatestMedicinePurchaseHistory = (
    medId?: string,
    medName?: string
  ): BatchMemoryRecord | null => {
    if (medId) {
      const activeMatch = batches.find((b) => b.medicineId === medId && b.ptr > 0);
      const med = medicines.find((m) => m.id === medId);
      if (activeMatch && med) {
        return {
          batchNo: activeMatch.batchNo,
          medicineId: med.id,
          medicineName: med.name,
          manufacturer: med.manufacturer,
          salt: med.salt,
          rack: med.rack,
          packSize: med.packSize,
          packUnit: med.packUnit,
          schedule: med.schedule,
          hsn: med.hsn || '3004',
          gstPct: activeMatch.batchGstRate ?? med.gstPct,
          expiry: activeMatch.expiry,
          expiryDate: activeMatch.expiryDate,
          ptr: activeMatch.ptr,
          netRate: activeMatch.netRate ?? activeMatch.ptr,
          mrp: activeMatch.mrp,
          baseRate: activeMatch.baseRate,
          doctorRate: activeMatch.doctorRate ?? round2(activeMatch.ptr * 1.1),
          supplierName: activeMatch.supplierName,
          lastUpdatedIso: '',
        };
      }
    }

    const normTarget = medName ? normalizeMedGroupKey(medName) : '';
    if (normTarget) {
      const mem = loadBatchMemory().find(
        (rec) => normalizeMedGroupKey(rec.medicineName) === normTarget && rec.ptr > 0
      );
      if (mem) return mem;
    }
    return null;
  };

  const recomputeAutoPtrFromMrpAndGst = (
    batchNoVal: string,
    mrpNum: number,
    gstRate: 0 | 5 | 12 | 18,
    gstModeVal: 'excl' | 'incl'
  ) => {
    const cleanBatch = batchNoVal.trim().toUpperCase();
    if (cleanBatch.length < 2 || inwPtrManuallyEdited || !(mrpNum > 0)) return;
    const exactMatch = lookupBatchMatches(cleanBatch, batches, medicines, 6).find(
      (rec) => rec.batchNo.toUpperCase() === cleanBatch
    );
    if (exactMatch) return;

    const autoPtr = computeStandardPtrFromMrp(mrpNum, gstRate, gstModeVal, 20);
    if (autoPtr > 0) {
      setInwPurchaseRate(String(autoPtr));
      if (!inwRatesEdited) {
        setInwDoctorRate(String(round2(autoPtr * 1.1)));
      }
      setAppliedBatchHint(
        `Batch #${cleanBatch} · Auto PTR ₹${autoPtr} (20% margin on MRP ₹${mrpNum})`
      );
    }
  };

  const handleMrpChange = (val: string) => {
    if (val !== '' && !/^\d*\.?\d*$/.test(val)) return;
    setInwMrp(val);
    if (!inwRatesEdited) {
      setInwRetailRate(val);
    }
    const mrpNum = parseFloat(val);
    if (Number.isFinite(mrpNum) && mrpNum > 0 && inwBatchNo.trim().length >= 2) {
      recomputeAutoPtrFromMrpAndGst(inwBatchNo, mrpNum, inwBatchGstRate, inwGstMode);
    }
  };

  // Live GRN Purchase & Scheme Calculator
  const grnCalc = useMemo(() => {
    const unitPerPack = Math.max(1, parseInt(inwUnitPerPack, 10) || 1);
    const noOfPack = Math.max(0, parseInt(inwNoOfPack, 10) || 0);
    const looseUnit = Math.max(0, parseInt(inwLooseUnit, 10) || 0);
    const purchaseRate = Math.max(0, parseFloat(inwPurchaseRate) || 0);
    const discountPct = Math.min(100, Math.max(0, parseFloat(inwDiscountPct) || 0));
    const gstRate = inwBatchGstRate;

    const result = calculateSchemePurchase({
      schemeRaw: inwScheme,
      schemeMode: 'free-qty',
      noOfPack,
      looseUnit,
      unitPerPack,
      purchaseRate,
      discountPct,
      gstRate,
      gstMode: inwGstMode,
    });

    return {
      unitPerPack,
      noOfPack,
      looseUnit,
      purchaseRate,
      discountPct,
      gstRate,
      freePacks: result.freePacks,
      schemePct: result.schemePct,
      schemeDiscountAmount: result.schemeDiscountAmount,
      schemeLabel: result.schemeLabel,
      isValidScheme: result.isValidScheme,
      totalPacksIntoStock: result.totalStockPacks,
      remLooseUnits: result.remLooseUnits,
      grossAmount: result.grossAmount,
      discountAmount: result.discountAmount,
      taxableValue: result.taxableValue,
      gstAmount: result.gstAmount,
      netPayable: result.netPayable,
      effectiveRatePerPack: result.effectiveRatePerPack,
    };
  }, [
    inwUnitPerPack,
    inwNoOfPack,
    inwLooseUnit,
    inwPurchaseRate,
    inwDiscountPct,
    inwBatchGstRate,
    inwScheme,
    inwGstMode,
  ]);

  const queueTotalAmount = useMemo(
    () => round2(grnQueue.reduce((sum, item) => sum + item.netPurchaseAmount, 0)),
    [grnQueue]
  );
  const queueTaxableAmount = useMemo(
    () => round2(grnQueue.reduce((sum, item) => sum + item.taxableValue, 0)),
    [grnQueue]
  );
  const queueGstAmount = useMemo(
    () => round2(grnQueue.reduce((sum, item) => sum + item.gstAmount, 0)),
    [grnQueue]
  );

  const openEditModal = (med: Medicine, batch: MedicineBatch) => {
    setEditingItem({ med, batch });
    setEditStrips(String(batch.stripsInStock));
    setEditLooseTabs(String(batch.looseTabsInStock));
    setEditMrp(String(batch.mrp));
    setEditPtr(String(batch.ptr));
    setEditNetRate(String(getEffectiveNetRate(batch, med)));
    setEditRetailRate(String(batch.baseRate));
    setEditDoctorRate(String(batch.doctorRate ?? round2(batch.ptr * 1.1)));
    setEditExpiry(batch.expiry);
    setEditRack(med.rack);
    setEditSalt(med.salt);
    setEditSchedule(med.schedule);
    setEditSupplier(batch.supplierName);
    setEditInvoiceNo(batch.purchaseInvoiceNo ?? '');
    const rawDate = (batch.purchaseDate ?? '').trim();
    const mMatch = rawDate.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
    if (mMatch) {
      const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
      const monIdx = months.indexOf(mMatch[2].toLowerCase());
      if (monIdx >= 0) {
        setEditPurchaseDateIso(
          `${mMatch[3]}-${String(monIdx + 1).padStart(2, '0')}-${mMatch[1].padStart(2, '0')}`
        );
      } else {
        setEditPurchaseDateIso('');
      }
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
      setEditPurchaseDateIso(rawDate);
    } else {
      setEditPurchaseDateIso('');
    }
  };

  const handleOpenAddBatchForMedicine = (med: Medicine, refBatch?: MedicineBatch) => {
    setInwardMode('existing');
    setInwMedId(med.id);
    setInwBatchNo('');
    setInwBatchGstRate(refBatch?.batchGstRate ?? med.gstPct);
    setInwUnitPerPack(String(med.packSize));
    if (refBatch) {
      setInwMrp(String(refBatch.mrp));
      setInwPurchaseRate(String(refBatch.ptr));
      setInwRetailRate(String(refBatch.baseRate));
      setInwDoctorRate(String(refBatch.doctorRate ?? round2(refBatch.ptr * 1.1)));
      setInwSupplier(refBatch.supplierName);
    }
    setInwRatesEdited(false);
    setInwPtrManuallyEdited(false);
    setAppliedBatchHint(null);
    setFormError(null);
    setShowInwardModal(true);
  };

  const expiryStats = useMemo(() => {
    let expired = 0;
    let m1 = 0;
    let m3 = 0;
    let m6 = 0;
    let m12 = 0;
    let returned = 0;
    let expiredVal = 0;
    let windowVal = 0;
    let debitNoteVal = 0;

    for (const b of batches) {
      const days = getDaysToExpiry(b.expiryDate);
      const val = b.ptr * b.stripsInStock;
      if (b.status === 'returned' || b.status === 'quarantined') {
        returned += 1;
        debitNoteVal += val;
        continue;
      }
      if (days <= 0) {
        expired += 1;
        expiredVal += val;
      }
      if (days <= 30) m1 += 1;
      if (days <= 90) {
        m3 += 1;
        if (days > 0) windowVal += val;
      }
      if (days <= 180) m6 += 1;
      if (days <= 365) m12 += 1;
    }

    return { expired, m1, m3, m6, m12, returned, expiredVal, windowVal, debitNoteVal };
  }, [batches]);

  const availableRacks = useMemo(() => {
    const rackSet = new Set<string>();
    medicines.forEach((m) => {
      const r = m.rack?.trim();
      if (r) rackSet.add(r);
    });
    return Array.from(rackSet).sort((a, b) => a.localeCompare(b));
  }, [medicines]);

  const rows = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    const mapped = batches
      .filter((b) =>
        expiryFilter === 'returned'
          ? b.status === 'returned' || b.status === 'quarantined'
          : b.status === 'active' || b.status === 'clearance'
      )
      .map((batch) => {
        const med = medById.get(batch.medicineId);
        if (!med) return null;
        const days = getDaysToExpiry(batch.expiryDate);
        return { med, batch, days };
      })
      .filter((item): item is { med: Medicine; batch: MedicineBatch; days: number } => item !== null)
      .filter(({ med, batch }) => {
        if (rackFilter !== 'all' && med.rack.trim() !== rackFilter) return false;
        if (filter === 'sch-h1-x') return med.schedule === 'H1' || med.schedule === 'X';
        if (filter === 'low-stock') return batch.stripsInStock < 10;
        if (filter === 'cold-chain') return Boolean(med.coldChain);
        if (filter === 'otc') return med.schedule === 'OTC';
        if (filter === 'clearance') return batch.status === 'clearance';
        return true;
      })
      .filter(({ days }) => {
        if (expiryFilter === 'expired') return days <= 0;
        if (expiryFilter === '1m') return days <= 30;
        if (expiryFilter === '3m') return days <= 90;
        if (expiryFilter === '6m') return days <= 180;
        if (expiryFilter === '12m') return days <= 365;
        return true;
      })
      .filter(({ med, batch }) => {
        if (!q) return true;
        if (searchMode === 'salt') {
          return (
            med.salt.toLowerCase().includes(q) ||
            med.saltGroupKey.toLowerCase().includes(q)
          );
        }
        return (
          med.name.toLowerCase().includes(q) ||
          med.rack.toLowerCase().includes(q) ||
          batch.batchNo.toLowerCase().includes(q) ||
          med.manufacturer.toLowerCase().includes(q) ||
          batch.supplierName.toLowerCase().includes(q) ||
          med.barcode.toLowerCase().includes(q)
        );
      });

    if (expiryFilter !== 'all') {
      return mapped.sort((a, b) => a.days - b.days);
    }
    return mapped;
  }, [batches, medById, deferredSearch, searchMode, filter, rackFilter, expiryFilter]);

  const groupedRows = useMemo(() => {
    const groups = new Map<
      string,
      {
        key: string;
        med: Medicine;
        entries: Array<{ med: Medicine; batch: MedicineBatch; days: number }>;
      }
    >();

    for (const row of rows) {
      const key = normalizeMedGroupKey(row.med.name) || row.med.id;
      const existing = groups.get(key);
      if (!existing) {
        groups.set(key, { key, med: row.med, entries: [row] });
      } else {
        existing.entries.push(row);
        if (
          isMissingOrPlaceholderSalt(existing.med.name, existing.med.salt) &&
          !isMissingOrPlaceholderSalt(row.med.name, row.med.salt)
        ) {
          existing.med = row.med;
        }
      }
    }

    const mappedGroups = Array.from(groups.values()).map((g) => {
      const sortedEntries = [...g.entries].sort((a, b) => {
        if (expiryFilter !== 'all') return a.days - b.days;
        const aIn = a.batch.stripsInStock > 0 || a.batch.looseTabsInStock > 0 ? 0 : 1;
        const bIn = b.batch.stripsInStock > 0 || b.batch.looseTabsInStock > 0 ? 0 : 1;
        if (aIn !== bIn) return aIn - bIn;
        return a.days - b.days;
      });
      const packSize = Math.max(1, g.med.packSize);
      const totalUnits = sortedEntries.reduce(
        (sum, e) =>
          sum + Math.max(0, e.batch.stripsInStock) * Math.max(1, e.med.packSize) + Math.max(0, e.batch.looseTabsInStock),
        0
      );
      const totalPacks = Math.floor(totalUnits / packSize);
      const totalLoose = totalUnits % packSize;
      const anyInStock = sortedEntries.some(
        (e) => e.batch.stripsInStock > 0 || e.batch.looseTabsInStock > 0
      );
      const totalPtrValue = round2(
        sortedEntries.reduce(
          (sum, e) => sum + e.batch.ptr * Math.max(0, e.batch.stripsInStock),
          0
        )
      );
      const minDays = sortedEntries.reduce((min, e) => Math.min(min, e.days), Infinity);
      const primaryMargin = getBatchProfitability(sortedEntries[0].batch).pct;

      return {
        key: g.key,
        med: g.med,
        entries: sortedEntries,
        primary: sortedEntries[0],
        totalPacks,
        totalLoose,
        totalUnits,
        totalPtrValue,
        minDays,
        primaryMargin,
        anyInStock,
      };
    });

    if (stockSortBy === 'name-asc') {
      return mappedGroups.sort((a, b) => a.med.name.localeCompare(b.med.name));
    }
    if (stockSortBy === 'stock-asc') {
      return mappedGroups.sort((a, b) => a.totalUnits - b.totalUnits);
    }
    if (stockSortBy === 'expiry-asc') {
      return mappedGroups.sort((a, b) => a.minDays - b.minDays);
    }
    if (stockSortBy === 'value-desc') {
      return mappedGroups.sort((a, b) => b.totalPtrValue - a.totalPtrValue);
    }
    if (stockSortBy === 'margin-desc') {
      return mappedGroups.sort((a, b) => b.primaryMargin - a.primaryMargin);
    }
    return mappedGroups;
  }, [rows, expiryFilter, stockSortBy]);

  useEffect(() => {
    setCardRenderLimit(48);
  }, [deferredSearch, searchMode, filter, rackFilter, expiryFilter, stockSortBy, stockViewMode]);

  const visibleGroupedRows = useMemo(
    () =>
      groupedRows.length > cardRenderLimit ? groupedRows.slice(0, cardRenderLimit) : groupedRows,
    [groupedRows, cardRenderLimit]
  );

  useEffect(() => {
    if (stockViewMode !== 'cards' || visibleGroupedRows.length >= groupedRows.length) {
      return undefined;
    }
    const target = loadMoreCardsRef.current;
    if (!target || typeof IntersectionObserver === 'undefined') return undefined;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setCardRenderLimit((prev) => Math.min(groupedRows.length, prev + 48));
        }
      },
      { rootMargin: '420px 0px' }
    );
    obs.observe(target);
    return () => obs.disconnect();
  }, [stockViewMode, visibleGroupedRows.length, groupedRows.length]);

  const handleExportStockCsv = () => {
    if (rows.length === 0) return;
    const esc = (v: unknown) => {
      const s = String(v ?? '');
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const headers = [
      'Medicine Name',
      'Salt Composition',
      'Manufacturer',
      'Rack',
      'Batch No',
      'Expiry',
      'Packs',
      'Loose Units',
      'Pack Size',
      'PTR',
      'Net Rate',
      'MRP',
      'Retail Rate',
      'Wholesale Rate',
      'Stock Value (PTR)',
      'Distributor',
      'Supplier Bill #',
    ];
    const csvLines = [
      headers.join(','),
      ...rows.map(({ med, batch }) =>
        [
          esc(med.name),
          esc(med.salt),
          esc(med.manufacturer),
          esc(med.rack),
          esc(batch.batchNo),
          esc(batch.expiry),
          batch.stripsInStock,
          batch.looseTabsInStock,
          `${med.packSize} ${med.packUnit}`,
          batch.ptr.toFixed(2),
          getEffectiveNetRate(batch, med).toFixed(2),
          batch.mrp.toFixed(2),
          batch.baseRate.toFixed(2),
          (batch.doctorRate ?? round2(batch.ptr * 1.1)).toFixed(2),
          round2(batch.ptr * batch.stripsInStock).toFixed(2),
          esc(batch.supplierName),
          esc(batch.purchaseInvoiceNo || ''),
        ].join(',')
      ),
    ];
    const blob = new Blob([`\uFEFF${csvLines.join('\n')}`], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `marg-stock-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const profitBreakdownData = useMemo(() => {
    const analyzed = rows.map(({ med, batch, days }) => {
      const costPerPack = getEffectiveNetRate(batch, med);
      const sellRate = batch.baseRate;
      const profitPerPack = round2(sellRate - costPerPack);
      const marginPct = sellRate > 0 ? round2((profitPerPack / sellRate) * 100) : 0;
      const markupPct = costPerPack > 0 ? round2((profitPerPack / costPerPack) * 100) : 0;
      const qtyPacks = batch.stripsInStock + batch.looseTabsInStock / Math.max(1, med.packSize);
      const stockCostVal = round2(costPerPack * qtyPacks);
      const stockSellVal = round2(sellRate * qtyPacks);
      const stockPotentialProfit = round2(profitPerPack * qtyPacks);

      const tier: 'high' | 'standard' | 'minimal' =
        marginPct >= 20 ? 'high' : marginPct >= 10 ? 'standard' : 'minimal';

      return {
        med,
        batch,
        days,
        costPerPack,
        sellRate,
        profitPerPack,
        marginPct,
        markupPct,
        stockCostVal,
        stockSellVal,
        stockPotentialProfit,
        tier,
      };
    });

    let highCount = 0;
    let standardCount = 0;
    let minimalCount = 0;
    let totalCostVal = 0;
    let totalSellVal = 0;
    let totalPotentialProfit = 0;
    let marginSum = 0;

    analyzed.forEach((item) => {
      if (item.tier === 'high') highCount += 1;
      else if (item.tier === 'standard') standardCount += 1;
      else minimalCount += 1;

      totalCostVal = round2(totalCostVal + item.stockCostVal);
      totalSellVal = round2(totalSellVal + item.stockSellVal);
      totalPotentialProfit = round2(totalPotentialProfit + item.stockPotentialProfit);
      marginSum += item.marginPct;
    });

    const avgMarginPct =
      totalSellVal > 0
        ? round2((totalPotentialProfit / totalSellVal) * 100)
        : analyzed.length > 0
        ? round2(marginSum / analyzed.length)
        : 0;

    const filtered = analyzed
      .filter((item) => profitTierFilter === 'all' || item.tier === profitTierFilter)
      .sort((a, b) => {
        if (profitSortBy === 'margin-asc') return a.marginPct - b.marginPct;
        if (profitSortBy === 'profit-desc') return b.stockPotentialProfit - a.stockPotentialProfit;
        return b.marginPct - a.marginPct;
      });

    return {
      items: filtered,
      totalBatches: analyzed.length,
      highCount,
      standardCount,
      minimalCount,
      avgMarginPct,
      totalCostVal,
      totalSellVal,
      totalPotentialProfit,
    };
  }, [rows, profitTierFilter, profitSortBy]);

  const totalValuation = useMemo(
    () => rows.reduce((acc, { batch }) => acc + batch.ptr * batch.stripsInStock, 0),
    [rows]
  );

  const lowStockCount = useMemo(
    () => batches.filter((b) => b.status === 'active' && b.stripsInStock < 10).length,
    [batches]
  );

  const clearanceCount = useMemo(
    () => batches.filter((b) => b.status === 'clearance').length,
    [batches]
  );

  const activeSkuCount = useMemo(
    () => new Set(medicines.map((m) => normalizeMedGroupKey(m.name) || m.id)).size,
    [medicines]
  );

  const totalMrpValuation = useMemo(
    () =>
      batches
        .filter((b) => b.status === 'active' || b.status === 'clearance')
        .reduce((acc, b) => acc + b.mrp * Math.max(0, b.stripsInStock), 0),
    [batches]
  );

  // Shortbook: aggregate stock per Medicine, detect below reorder level, group by preferred Distributor
  const shortbookData = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    const suppliersSet = new Set<string>();

    const medGroups = new Map<string, Medicine[]>();
    medicines.forEach((med) => {
      const key = normalizeMedGroupKey(med.name) || med.id;
      const arr = medGroups.get(key);
      if (arr) arr.push(med);
      else medGroups.set(key, [med]);
    });

    const entries = Array.from(medGroups.values()).map((groupMeds) => {
      const med =
        groupMeds.find((m) => !isMissingOrPlaceholderSalt(m.name, m.salt)) ?? groupMeds[0];
      const medIds = new Set(groupMeds.map((m) => m.id));
      const medBatches = batches.filter(
        (b) => medIds.has(b.medicineId) && (b.status === 'active' || b.status === 'clearance')
      );
      const currentPacks = medBatches.reduce((sum, b) => sum + Math.max(0, b.stripsInStock), 0);
      const minStock = minStockOverrides[med.id] ?? med.minStock ?? 10;
      const latestBatch = medBatches[0] ?? batches.find((b) => medIds.has(b.medicineId));
      const supplierName = latestBatch?.supplierName?.trim() || 'Wholesale Stockist';
      suppliersSet.add(supplierName);
      const estPtr = latestBatch?.ptr ?? 0;
      const suggestedQty = Math.max(5, minStock * 2 - currentPacks);
      const isShort = currentPacks < minStock;
      const isOut = currentPacks === 0;
      const orderQty = poOrderQtys[med.id] ?? suggestedQty;

      return {
        med,
        currentPacks,
        minStock,
        supplierName,
        estPtr,
        suggestedQty,
        orderQty,
        isShort,
        isOut,
      };
    });

    const totalShortCount = entries.filter((e) => e.isShort).length;
    const outOfStockCount = entries.filter((e) => e.isOut).length;

    const visible = entries
      .filter((e) => (shortbookShowAll ? true : e.isShort))
      .filter((e) => poSupplierFilter === 'all' || e.supplierName === poSupplierFilter)
      .filter((e) => {
        if (!q) return true;
        if (searchMode === 'salt') {
          return (
            e.med.salt.toLowerCase().includes(q) ||
            e.med.saltGroupKey.toLowerCase().includes(q)
          );
        }
        return (
          e.med.name.toLowerCase().includes(q) ||
          e.med.rack.toLowerCase().includes(q) ||
          e.supplierName.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => Number(b.isOut) - Number(a.isOut) || a.currentPacks - b.currentPacks);

    return {
      entries,
      visible,
      suppliers: Array.from(suppliersSet).sort(),
      totalShortCount,
      outOfStockCount,
    };
  }, [medicines, batches, minStockOverrides, poOrderQtys, shortbookShowAll, poSupplierFilter, deferredSearch, searchMode]);

  const detailEntry = useMemo(() => {
    if (!detailBatchId) return null;
    const batch = batches.find((b) => b.id === detailBatchId);
    if (!batch) return null;
    const med = medicines.find((m) => m.id === batch.medicineId);
    if (!med) return null;
    const normKey = normalizeMedGroupKey(med.name);
    const matchingMedIds = new Set(
      medicines
        .filter((m) => (normalizeMedGroupKey(m.name) || m.id) === (normKey || med.id))
        .map((m) => m.id)
    );
    const isReturnedScope = batch.status === 'returned' || batch.status === 'quarantined';
    const siblings = batches
      .filter((b) => {
        if (!matchingMedIds.has(b.medicineId)) return false;
        const bRet = b.status === 'returned' || b.status === 'quarantined';
        return isReturnedScope ? bRet : !bRet;
      })
      .map((b) => ({
        batch: b,
        med: medicines.find((m) => m.id === b.medicineId) ?? med,
        days: getDaysToExpiry(b.expiryDate),
      }))
      .sort((a, b) => a.days - b.days);

    return { med, batch, days: getDaysToExpiry(batch.expiryDate), siblings };
  }, [detailBatchId, batches, medicines]);

  const buildCurrentDraftItem = (): GrnQueueItem | null => {
    setFormError(null);
    if (!inwBatchNo.trim()) {
      setFormError('Please enter Batch No before adding this item.');
      return null;
    }
    const iso = parseExpiryToIso(inwExpiry);
    const queueId = `grn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    const parsedMrp = parseFloat(inwMrp);
    const parsedRetail = parseFloat(inwRetailRate);
    const parsedDoctor = parseFloat(inwDoctorRate);
    const retailRate =
      Number.isFinite(parsedRetail) && parsedRetail > 0
        ? round2(parsedRetail)
        : Number.isFinite(parsedMrp) && parsedMrp > 0
        ? round2(parsedMrp)
        : 0;
    if (retailRate <= 0) {
      setFormError('Please enter Print MRP or Retail Rate (Incl. GST) before adding this item.');
      return null;
    }
    const mrpVal = Number.isFinite(parsedMrp) && parsedMrp > 0 ? round2(parsedMrp) : retailRate;
    const effectivePtr =
      grnCalc.purchaseRate > 0
        ? grnCalc.purchaseRate
        : mrpVal > 0
        ? computeStandardPtrFromMrp(mrpVal, inwBatchGstRate, inwGstMode, 20)
        : 0;
    const effectiveCalc =
      grnCalc.purchaseRate > 0 || effectivePtr <= 0
        ? grnCalc
        : (() => {
            const res = calculateSchemePurchase({
              schemeRaw: inwScheme,
              schemeMode: 'free-qty',
              noOfPack: grnCalc.noOfPack,
              looseUnit: grnCalc.looseUnit,
              unitPerPack: grnCalc.unitPerPack,
              purchaseRate: effectivePtr,
              discountPct: grnCalc.discountPct,
              gstRate: inwBatchGstRate,
              gstMode: inwGstMode,
            });
            return {
              ...grnCalc,
              purchaseRate: effectivePtr,
              freePacks: res.freePacks,
              schemeDiscountAmount: res.schemeDiscountAmount,
              schemeLabel: res.schemeLabel,
              totalPacksIntoStock: res.totalStockPacks,
              remLooseUnits: res.remLooseUnits,
              grossAmount: res.grossAmount,
              discountAmount: res.discountAmount,
              taxableValue: res.taxableValue,
              gstAmount: res.gstAmount,
              netPayable: res.netPayable,
              effectiveRatePerPack: res.effectiveRatePerPack,
            };
          })();
    const doctorRate =
      Number.isFinite(parsedDoctor) && parsedDoctor > 0
        ? round2(parsedDoctor)
        : round2(effectiveCalc.purchaseRate * 1.1);

    const formattedBillDate = inwInvoiceDate
      ? new Date(`${inwInvoiceDate}T00:00:00`)
          .toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
          .replace(/ /g, '-')
      : new Date()
          .toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
          .replace(/ /g, '-');

    if (inwardMode === 'existing') {
      const med = medicines.find((m) => m.id === inwMedId);
      if (!med) {
        setFormError('Please select a medicine.');
        return null;
      }
      return {
        queueId,
        kind: 'existing',
        displayName: med.name,
        medicineId: inwMedId,
        batchNo: inwBatchNo.trim().toUpperCase(),
        expiry: inwExpiry,
        expiryDate: iso,
        batchGstRate: inwBatchGstRate,
        unitPerPack: effectiveCalc.unitPerPack,
        noOfPack: effectiveCalc.noOfPack,
        looseUnit: effectiveCalc.looseUnit,
        purchaseRate: effectiveCalc.purchaseRate,
        netRate: effectiveCalc.effectiveRatePerPack,
        mrp: mrpVal,
        retailRate,
        doctorRate,
        scheme: inwScheme.trim(),
        freePacks: effectiveCalc.freePacks,
        gstMode: inwGstMode,
        discountPct: effectiveCalc.discountPct,
        netPurchaseAmount: effectiveCalc.netPayable,
        supplierName: inwSupplier.trim() || 'Wholesale Stockist',
        invoiceNo: inwInvoiceNo.trim() || undefined,
        invoiceDate: formattedBillDate,
        totalPacksIntoStock: effectiveCalc.totalPacksIntoStock,
        remLooseUnits: effectiveCalc.remLooseUnits,
        grossAmount: effectiveCalc.grossAmount,
        schemeDiscountAmount: effectiveCalc.schemeDiscountAmount,
        discountAmount: effectiveCalc.discountAmount,
        taxableValue: effectiveCalc.taxableValue,
        gstAmount: effectiveCalc.gstAmount,
        schemeLabel: effectiveCalc.schemeLabel,
      };
    }

    if (!newMedName.trim() || !newSalt.trim()) {
      setFormError('Please enter Medicine Name and Salt Composition.');
      return null;
    }
    return {
      queueId,
      kind: 'new-med',
      displayName: newMedName.trim(),
      name: newMedName.trim(),
      manufacturer: newManufacturer.trim() || 'Generic',
      salt: newSalt.trim(),
      hsn: newHsn.trim() || '3004',
      rack: newRack.trim() || 'A-01',
      packSize: effectiveCalc.unitPerPack,
      packUnit: newPackUnit,
      schedule: newSchedule,
      gstPct: inwBatchGstRate,
      batchNo: inwBatchNo.trim().toUpperCase(),
      expiry: inwExpiry,
      expiryDate: iso,
      noOfPack: effectiveCalc.noOfPack,
      looseUnit: effectiveCalc.looseUnit,
      purchaseRate: effectiveCalc.purchaseRate,
      netRate: effectiveCalc.effectiveRatePerPack,
      mrp: mrpVal,
      retailRate,
      doctorRate,
      scheme: inwScheme.trim(),
      freePacks: effectiveCalc.freePacks,
      gstMode: inwGstMode,
      discountPct: effectiveCalc.discountPct,
      netPurchaseAmount: effectiveCalc.netPayable,
      supplierName: inwSupplier.trim() || 'Wholesale Stockist',
      invoiceNo: inwInvoiceNo.trim() || undefined,
      invoiceDate: formattedBillDate,
      totalPacksIntoStock: effectiveCalc.totalPacksIntoStock,
      remLooseUnits: effectiveCalc.remLooseUnits,
      grossAmount: effectiveCalc.grossAmount,
      schemeDiscountAmount: effectiveCalc.schemeDiscountAmount,
      discountAmount: effectiveCalc.discountAmount,
      taxableValue: effectiveCalc.taxableValue,
      gstAmount: effectiveCalc.gstAmount,
      schemeLabel: effectiveCalc.schemeLabel,
    };
  };

  const resetCurrentRowFields = () => {
    setInwBatchNo('');
    setInwMfgDate('');
    setInwLooseUnit('0');
    setInwSchemeA('');
    setInwSchemeB('');
    setInwMrp('');
    setInwPurchaseRate('');
    setInwRetailRate('');
    setInwDoctorRate('');
    setInwRatesEdited(false);
    setInwPtrManuallyEdited(false);
    setNewMedName('');
    setNewManufacturer('');
    setNewSalt('');
    setNewHsn('3004');
    setNewSchedule('OTC');
    setAutoFetchingMedInfo(false);
    setAppliedBatchHint(null);
    setStripScanStatus(null);
    setShowMedMasterDrop(false);
    setFormError(null);
  };

  const openAddItemModal = useCallback(() => {
    captureReturnFocus();
    setShowAddMenu(false);
    setShowQuickScanCamera(false);
    setInwardMode('new-med');
    setInwBatchNo('');
    setInwMfgDate('');
    setInwLooseUnit('0');
    setInwSchemeA('');
    setInwSchemeB('');
    setInwMrp('');
    setInwPurchaseRate('');
    setInwRetailRate('');
    setInwDoctorRate('');
    setInwRatesEdited(false);
    setInwPtrManuallyEdited(false);
    setNewMedName('');
    setNewManufacturer('');
    setNewSalt('');
    setNewHsn('3004');
    setNewSchedule('OTC');
    setAutoFetchingMedInfo(false);
    setAppliedBatchHint(null);
    setStripScanStatus(null);
    setShowMedMasterDrop(false);
    setFormError(null);
    setShowInwardModal(true);
  }, [captureReturnFocus]);

  const resetQuickScanMultiState = useCallback(() => {
    quickScanSessionRef.current += 1;
    scanInFlightRef.current = false;
    autoCapturedOnceRef.current = false;
    prevFrameLumaRef.current = null;
    lastScannedLumaRef.current = null;
    lastScanCompletedAtRef.current = 0;
    const blank: LiveMultiScanDraft = {
      medicineName: '',
      manufacturer: '',
      salt: '',
      batchNo: '',
      expiry: '',
      mfgDate: '',
      mrp: 0,
      packSize: 10,
      packUnit: 'Tab',
      schedule: 'OTC',
      hsn: '3004',
      gstPct: 12,
      barcode: '',
      sidesScanned: 0,
    };
    liveMultiScanRef.current = blank;
    setLiveMultiScan(blank);
    setLastScanDeltaNote(null);
    setQuickScanCapturedUrl(null);
    setQuickScanPhotoError(null);
    setQuickScanStability(0);
    setMobileScanCompleted(false);
    setPendingMobileReviewDraft(null);
    setInwardMode('new-med');
    setInwMedId('');
    setInwMfgDate('');
    setInwBatchNo('');
    setInwExpiry('');
    setInwMrp('');
    setInwRetailRate('');
    setInwPurchaseRate('');
    setInwDoctorRate('');
    setAppliedBatchHint(null);
    setNewMedName('');
    setNewManufacturer('');
    setNewSalt('');
  }, []);

  const openQuickScanCamera = useCallback(() => {
    captureReturnFocus();
    setShowAddMenu(false);
    setStripScanStatus(null);
    setFormError(null);
    resetQuickScanMultiState();
    setCameraRetryNonce((n) => n + 1);
    setShowQuickScanCamera(true);
  }, [captureReturnFocus, resetQuickScanMultiState]);

  const handleAddToQueue = () => {
    const draft = buildCurrentDraftItem();
    if (!draft) return;
    setGrnQueue((prev) => [...prev, draft]);
    resetCurrentRowFields();
  };

  const handleSubmitAllGrn = (e: React.FormEvent) => {
    e.preventDefault();
    let finalItems = [...grnQueue];

    // If user also typed a Batch No in the active row, include it automatically
    if (inwBatchNo.trim()) {
      const draft = buildCurrentDraftItem();
      if (!draft) return;
      finalItems = [...finalItems, draft];
    }

    if (finalItems.length === 0) {
      setFormError('Add at least 1 medicine item (fill Batch No and click + Add Item).');
      return;
    }

    onBulkInwardGrn(
      finalItems.map(
        ({
          queueId: _q,
          displayName: _d,
          totalPacksIntoStock: _tp,
          remLooseUnits: _rl,
          grossAmount: _ga,
          schemeDiscountAmount: _sda,
          discountAmount: _da,
          gstAmount: _gsta,
          schemeLabel: _sl,
          ...rest
        }) => rest
      )
    );
    const newlyFedEntries = finalItems
      .filter((item): item is Extract<GrnQueueItem, { kind: 'new-med' }> => item.kind === 'new-med')
      .map((item) => ({
        name: item.name,
        manufacturer: item.manufacturer,
        salt: item.salt,
        packSize: item.packSize,
        packUnit: item.packUnit,
        schedule: item.schedule,
        hsn: item.hsn || '30049099',
        gstPct: item.gstPct,
        approxMrp: item.mrp,
      }));
    if (newlyFedEntries.length > 0) {
      saveLearnedMedicines(newlyFedEntries);
    }
    autoFilledMasterRef.current = null;
    setGrnQueue([]);
    setInwInvoiceNo('');
    resetCurrentRowFields();
    setShowInwardModal(false);
  };

  const handleEditSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem) return;
    const parsedPtr = parseFloat(editPtr);
    const parsedMrp = parseFloat(editMrp);
    const parsedNet = parseFloat(editNetRate);
    const parsedRetail = parseFloat(editRetailRate);
    const parsedDoctor = parseFloat(editDoctorRate);
    const nextPtr = Number.isFinite(parsedPtr) && parsedPtr >= 0 ? parsedPtr : editingItem.batch.ptr;
    const nextMrp = Number.isFinite(parsedMrp) && parsedMrp >= 0 ? parsedMrp : editingItem.batch.mrp;
    const nextNetRate =
      Number.isFinite(parsedNet) && parsedNet >= 0
        ? parsedNet
        : getEffectiveNetRate(editingItem.batch, editingItem.med);
    const formattedPurchaseDate = editPurchaseDateIso
      ? new Date(`${editPurchaseDateIso}T00:00:00`)
          .toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
          .replace(/ /g, '-')
      : editingItem.batch.purchaseDate;

    onUpdateBatch(editingItem.batch.id, editingItem.med.id, {
      stripsInStock: Math.max(0, parseInt(editStrips, 10) || 0),
      looseTabsInStock: Math.max(0, parseInt(editLooseTabs, 10) || 0),
      mrp: nextMrp,
      ptr: nextPtr,
      netRate: nextNetRate,
      baseRate:
        Number.isFinite(parsedRetail) && parsedRetail >= 0
          ? parsedRetail
          : editingItem.batch.baseRate,
      doctorRate:
        Number.isFinite(parsedDoctor) && parsedDoctor >= 0
          ? parsedDoctor
          : round2(nextPtr * 1.1),
      expiry: editExpiry.trim() || editingItem.batch.expiry,
      expiryDate: parseExpiryToIso(editExpiry.trim() || editingItem.batch.expiry),
      rack: editRack.trim() || editingItem.med.rack,
      supplierName: editSupplier.trim() || editingItem.batch.supplierName,
      purchaseInvoiceNo: editInvoiceNo.trim() || undefined,
      purchaseDate: formattedPurchaseDate || undefined,
    });

    const trimmedSalt = editSalt.trim();
    const saltChanged = Boolean(trimmedSalt && trimmedSalt !== editingItem.med.salt);
    const scheduleChanged = editSchedule !== editingItem.med.schedule;
    if ((saltChanged || scheduleChanged) && onUpdateMedicineSalts) {
      const targetNorm = normalizeMedGroupKey(editingItem.med.name);
      const matchingIds = medicines
        .filter((m) => m.id === editingItem.med.id || normalizeMedGroupKey(m.name) === targetNorm)
        .map((m) => m.id);
      const nextSaltValue = trimmedSalt || editingItem.med.salt || editingItem.med.name;
      onUpdateMedicineSalts(
        matchingIds.map((id) => ({
          id,
          salt: nextSaltValue,
          ...(scheduleChanged ? { schedule: editSchedule } : {}),
        })),
        scheduleChanged && !saltChanged
          ? `Set ${editingItem.med.name} to ${
              editSchedule === 'OTC' ? 'OTC' : `Schedule ${editSchedule}`
            }`
          : undefined
      );
    }

    setEditingItem(null);
  };

  const pendingSubmitCount = grnQueue.length + (inwBatchNo.trim() ? 1 : 0);
  const pendingSubmitTotal = round2(
    queueTotalAmount + (inwBatchNo.trim() ? grnCalc.netPayable : 0)
  );

  const nonOtcMedicines = useMemo(
    () => medicines.filter((m) => m.schedule !== 'OTC'),
    [medicines]
  );

  const handleResetAllMedicinesToOtc = () => {
    if (!onUpdateMedicineSalts || nonOtcMedicines.length === 0) return;
    onUpdateMedicineSalts(
      nonOtcMedicines.map((m) => ({
        id: m.id,
        salt: m.salt?.trim() || m.name.trim() || 'Standard Composition',
        schedule: 'OTC' as const,
      })),
      `Defaulted ${nonOtcMedicines.length} medicine${nonOtcMedicines.length > 1 ? 's' : ''} to OTC`
    );
  };

  const medicinesMissingSalt = useMemo(
    () => medicines.filter((m) => isMissingOrPlaceholderSalt(m.name, m.salt)),
    [medicines]
  );

  const handleBackfillCatalogSalts = async (targets: Medicine[]) => {
    if (targets.length === 0 || saltBackfillLoading) return;
    setSaltBackfillLoading(true);
    setSaltBackfillMessage(null);
    try {
      const results = await lookupMedicineSaltsApi(
        targets.map((m) => ({
          key: m.id,
          medicineName: m.name,
          manufacturer:
            m.manufacturer && m.manufacturer !== 'Generic' ? m.manufacturer : undefined,
        }))
      );
      const medMap = new Map(targets.map((m) => [m.id, m]));
      const updates: Array<{
        id: string;
        salt: string;
        manufacturer?: string;
        schedule?: ScheduleType;
      }> = [];

      results.forEach((res) => {
        const med = medMap.get(res.key);
        if (!med) return;
        if (!res.salt || isMissingOrPlaceholderSalt(med.name, res.salt)) return;
        updates.push({
          id: med.id,
          salt: res.salt,
          manufacturer:
            res.manufacturer && (!med.manufacturer || med.manufacturer === 'Generic')
              ? res.manufacturer
              : undefined,
        });
      });

      const unverifiedSkipped = results.filter(
        (r) => !r.salt || isMissingOrPlaceholderSalt(r.medicineName, r.salt)
      ).length;

      if (updates.length > 0) {
        onUpdateMedicineSalts?.(
          updates,
          `Verified & updated salt for ${updates.length} medicine${updates.length > 1 ? 's' : ''}${
            unverifiedSkipped > 0 ? ` (${unverifiedSkipped} unverified skipped)` : ''
          }`
        );
        setSaltBackfillMessage({
          type: 'ok',
          text: `Verified & updated Salt/Formula for ${updates.length} medicine${
            updates.length > 1 ? 's' : ''
          }.${
            unverifiedSkipped > 0
              ? ` ${unverifiedSkipped} brand(s) could not be verified online so they were skipped instead of guessing.`
              : ''
          }`,
        });
      } else {
        setSaltBackfillMessage({
          type: 'ok',
          text:
            unverifiedSkipped > 0
              ? `Could not verify ${unverifiedSkipped} brand(s) reliably — skipped instead of guessing. Please check the strip and enter manually.`
              : 'All checked medicines already have verified generic salt compositions.',
        });
      }
    } catch (err: unknown) {
      setSaltBackfillMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to lookup medicine salts.',
      });
    } finally {
      setSaltBackfillLoading(false);
    }
  };

  const applyMasterSuggestion = (match: MasterSearchMatch, preserveTypedName = false) => {
    onlineLookupSeqRef.current += 1;
    setAutoFetchingMedInfo(false);
    if (!preserveTypedName) {
      setNewMedName(match.name);
    }
    if (match.manufacturer) setNewManufacturer(match.manufacturer);
    if (match.salt) {
      setNewSalt(match.salt);
    }
    autoFilledMasterRef.current = {
      medName: preserveTypedName ? newMedName.trim() : match.name,
      manufacturer: match.manufacturer,
      salt: match.salt,
    };
    if (match.packSize > 0) setInwUnitPerPack(String(match.packSize));
    if (match.packUnit) setNewPackUnit(match.packUnit);
    if (match.hsn) setNewHsn(match.hsn);
    setInwBatchGstRate(match.gstPct);
    if (!inwMrp.trim() && match.approxMrp && match.approxMrp > 0) {
      setInwMrp(String(match.approxMrp));
      if (!inwRatesEdited) setInwRetailRate(String(match.approxMrp));
    }
    if (inwBatchNo.trim().length >= 2) {
      resolveBatchNoPurchaseRate(
        inwBatchNo,
        match.approxMrp || (parseFloat(inwMrp) || 0),
        match.gstPct,
        undefined,
        match.name
      );
    }
    if (!preserveTypedName) {
      setShowMedMasterDrop(false);
    }
  };

  const applyBatchMemoryToInward = (rec: BatchMemoryRecord, isAuto = false) => {
    setInwBatchNo(rec.batchNo);
    if (rec.expiry) setInwExpiry(rec.expiry);
    setInwBatchGstRate(rec.gstPct);
    setInwUnitPerPack(String(Math.max(1, rec.packSize)));
    if (rec.ptr > 0) setInwPurchaseRate(String(rec.ptr));
    if (rec.mrp > 0) setInwMrp(String(rec.mrp));
    if (rec.baseRate > 0) setInwRetailRate(String(rec.baseRate));
    if (rec.doctorRate > 0) setInwDoctorRate(String(rec.doctorRate));
    if (rec.supplierName) setInwSupplier(rec.supplierName);
    setInwRatesEdited(!isAuto);
    setInwPtrManuallyEdited(!isAuto);

    const matchedMed =
      (rec.medicineId ? medicines.find((m) => m.id === rec.medicineId) : undefined) ??
      medicines.find(
        (m) => normalizeMedGroupKey(m.name) === normalizeMedGroupKey(rec.medicineName)
      );
    if (matchedMed) {
      setInwardMode('existing');
      setInwMedId(matchedMed.id);
    } else if (inwardMode === 'new-med' || !newMedName.trim()) {
      setInwardMode('new-med');
      setNewMedName(rec.medicineName);
      setNewManufacturer(rec.manufacturer);
      setNewSalt(rec.salt);
      if (rec.rack) setNewRack(rec.rack);
      if (rec.packUnit) setNewPackUnit(rec.packUnit);
      if (rec.hsn) setNewHsn(rec.hsn);
    }
    setAppliedBatchHint(
      `${isAuto ? 'Auto-detected' : 'Loaded'} Batch #${rec.batchNo} · PTR ₹${rec.ptr} · MRP ₹${rec.mrp} · Ret ₹${rec.baseRate}`
    );
  };

  const resolveBatchNoPurchaseRate = (
    rawBatchNo: string,
    overrideMrp?: number,
    overrideGst?: 0 | 5 | 12 | 18,
    overrideMedId?: string,
    overrideMedName?: string
  ) => {
    const cleanBatch = rawBatchNo.trim().toUpperCase();
    if (cleanBatch.length < 2) {
      if (appliedBatchHint) setAppliedBatchHint(null);
      return;
    }

    const candidates = lookupBatchMatches(cleanBatch, batches, medicines, 6);
    const exactMatches = candidates.filter((rec) => rec.batchNo.toUpperCase() === cleanBatch);
    const preferredMedId =
      overrideMedId ?? (inwardMode === 'existing' ? inwMedId : undefined);
    const preferredMedNorm = normalizeMedGroupKey(overrideMedName ?? newMedName);

    const exactMatch =
      (preferredMedId
        ? exactMatches.find((rec) => rec.medicineId === preferredMedId)
        : undefined) ??
      (preferredMedNorm
        ? exactMatches.find(
            (rec) => normalizeMedGroupKey(rec.medicineName) === preferredMedNorm
          )
        : undefined) ??
      exactMatches[0];

    if (exactMatch) {
      applyBatchMemoryToInward(exactMatch, true);
      return;
    }

    if (cleanBatch.length >= 3 && !inwPtrManuallyEdited) {
      const targetMedId =
        overrideMedId ?? (inwardMode === 'existing' ? inwMedId : undefined);
      const targetMedName =
        overrideMedName ??
        (inwardMode === 'existing'
          ? medicines.find((m) => m.id === targetMedId)?.name
          : newMedName);

      const medHistory = findLatestMedicinePurchaseHistory(targetMedId, targetMedName);
      if (medHistory && medHistory.ptr > 0) {
        setInwPurchaseRate(String(medHistory.ptr));
        if (!(overrideMrp && overrideMrp > 0) && !inwMrp.trim() && medHistory.mrp > 0) {
          setInwMrp(String(medHistory.mrp));
          if (!inwRatesEdited) setInwRetailRate(String(medHistory.baseRate || medHistory.mrp));
        }
        if (!inwRatesEdited) {
          setInwDoctorRate(String(medHistory.doctorRate || round2(medHistory.ptr * 1.1)));
        }
        if (medHistory.supplierName && inwSupplier === 'Apollo Pharma Distributors') {
          setInwSupplier(medHistory.supplierName);
        }
        setAppliedBatchHint(
          `Batch #${cleanBatch} · Purchase Rate ₹${medHistory.ptr} from ${medHistory.medicineName} history`
        );
        return;
      }

      const activeMrp = overrideMrp ?? (parseFloat(inwMrp) || 0);
      const activeGst = overrideGst ?? inwBatchGstRate;
      if (activeMrp > 0) {
        const autoPtr = computeStandardPtrFromMrp(activeMrp, activeGst, inwGstMode, 20);
        if (autoPtr > 0) {
          setInwPurchaseRate(String(autoPtr));
          if (!inwRatesEdited) {
            setInwDoctorRate(String(round2(autoPtr * 1.1)));
          }
          setAppliedBatchHint(
            `Batch #${cleanBatch} · Auto PTR ₹${autoPtr} (20% margin on MRP ₹${activeMrp})`
          );
          return;
        }
      }
    }

    if (appliedBatchHint) setAppliedBatchHint(null);
  };

  const handleInwBatchNoInput = (rawVal: string) => {
    const parsedGs1 = parseGs1PharmaBarcode(rawVal);
    if (parsedGs1?.batchNo) {
      setInwBatchNo(parsedGs1.batchNo);
      if (parsedGs1.expiryMmYy) {
        setInwExpiry(parsedGs1.expiryMmYy);
      }
      resolveBatchNoPurchaseRate(parsedGs1.batchNo);
      if (formError) setFormError(null);
      return;
    }
    const upper = rawVal.toUpperCase();
    setInwBatchNo(upper);
    resolveBatchNoPurchaseRate(upper);
    if (formError) setFormError(null);
  };

  const scanStripBase64 = async (
    base64: string,
    mimeType: string,
    previewUrl?: string,
    source: 'live' | 'photo' = 'photo'
  ) => {
    const sessionToken = quickScanSessionRef.current;
    scanInFlightRef.current = true;
    setStripScanLoading(true);
    setStripScanStatus(null);
    setQuickScanPhotoError(null);
    setFormError(null);
    if (previewUrl) {
      setStripLastPhotoUrl(previewUrl);
    }
    try {
      const scanned = await scanMedicineStripApi({ imageBase64: base64, mimeType });
      if (sessionToken !== quickScanSessionRef.current) return;

      const scannedComp =
        scanned.manufacturer && scanned.manufacturer.toLowerCase() !== 'generic'
          ? scanned.manufacturer.trim()
          : '';
      const hasUsefulData = Boolean(
        scanned.medicineName.trim() ||
          scannedComp ||
          scanned.salt.trim() ||
          scanned.batchNo.trim() ||
          scanned.expiry.trim() ||
          (scanned.mfgDate ?? '').trim() ||
          scanned.mrp > 0
      );

      if (!hasUsefulData) {
        if (source === 'live') {
          setQuickScanLiveHint('Text clearly read nahi hua — medicine ko seedha light mein dikhayein...');
        } else {
          if (previewUrl) {
            setQuickScanCapturedUrl(previewUrl);
          }
          setQuickScanPhotoError(
            'Text clearly read nahi hua — photo ko Rotate (↺ / ↻) karke dubara Detect dabayein ya clearer photo lein.'
          );
          setShowQuickScanCamera(true);
        }
        return;
      }

      const prev =
        source === 'live'
          ? liveMultiScanRef.current
          : {
              medicineName: '',
              manufacturer: '',
              salt: '',
              batchNo: '',
              expiry: '',
              mfgDate: '',
              mrp: 0,
              packSize: 10,
              packUnit: 'Tab',
              schedule: 'OTC' as ScheduleType,
              hsn: '3004',
              gstPct: 12 as 0 | 5 | 12 | 18,
              barcode: '',
              sidesScanned: 0,
            };

      const prevComp =
        prev.manufacturer && prev.manufacturer.toLowerCase() !== 'generic'
          ? prev.manufacturer.trim()
          : '';
      const nextName = prev.medicineName || scanned.medicineName.trim();
      const prevSalt =
        prev.salt && !isMissingOrPlaceholderSalt(nextName, prev.salt) ? prev.salt.trim() : '';
      const nextSalt =
        scanned.salt && !isMissingOrPlaceholderSalt(nextName, scanned.salt)
          ? scanned.salt.trim()
          : '';

      const merged: LiveMultiScanDraft = {
        medicineName: nextName,
        manufacturer: prevComp || scannedComp,
        salt: prevSalt || nextSalt,
        batchNo: prev.batchNo || scanned.batchNo.trim().toUpperCase(),
        expiry: prev.expiry || scanned.expiry.trim(),
        mfgDate: prev.mfgDate || (scanned.mfgDate ?? '').trim(),
        mrp: prev.mrp > 0 ? prev.mrp : scanned.mrp > 0 ? scanned.mrp : 0,
        packSize: prev.sidesScanned > 0 && prev.packSize !== 10 ? prev.packSize : scanned.packSize || 10,
        packUnit:
          prev.sidesScanned > 0 && prev.packUnit !== 'Tab'
            ? prev.packUnit
            : scanned.packUnit || prev.packUnit || 'Tab',
        schedule: prev.schedule !== 'OTC' ? prev.schedule : scanned.schedule ?? 'OTC',
        hsn: prev.hsn && prev.hsn !== '3004' ? prev.hsn : scanned.hsn || '3004',
        gstPct: prev.sidesScanned > 0 ? prev.gstPct : scanned.gstPct ?? 12,
        barcode: prev.barcode || scanned.barcode.trim(),
        sidesScanned: prev.sidesScanned + 1,
      };

      const addedLabels: string[] = [];
      if (!prev.medicineName && merged.medicineName) addedLabels.push('Name');
      if (!prevComp && merged.manufacturer) addedLabels.push('Company');
      if (!prev.batchNo && merged.batchNo) addedLabels.push('Batch');
      if (!prev.expiry && merged.expiry) addedLabels.push('Expiry');
      if (prev.mrp <= 0 && merged.mrp > 0) addedLabels.push('MRP');
      if (!prevSalt && merged.salt && !addedLabels.includes('Name')) addedLabels.push('Salt');

      liveMultiScanRef.current = merged;
      setLiveMultiScan(merged);
      if (addedLabels.length > 0) {
        setLastScanDeltaNote(`+ ${addedLabels.join(', ')} fetched`);
      }

      const scannedLoose = normalizeMedLooseKey(merged.medicineName);
      const matchedExisting = merged.medicineName
        ? medicines.find(
            (m) =>
              normalizeMedGroupKey(m.name) === normalizeMedGroupKey(merged.medicineName) ||
              (scannedLoose.length >= 4 && normalizeMedLooseKey(m.name) === scannedLoose) ||
              (merged.barcode && m.barcode === merged.barcode)
          )
        : undefined;

      const resolvedGst = (merged.gstPct ?? matchedExisting?.gstPct ?? 12) as 0 | 5 | 12 | 18;
      if (matchedExisting) {
        setInwardMode('existing');
        setInwMedId(matchedExisting.id);
        setInwUnitPerPack(String(merged.packSize || matchedExisting.packSize || 10));
        setInwBatchGstRate(resolvedGst);
      } else {
        setInwardMode('new-med');
        if (merged.medicineName) setNewMedName(merged.medicineName);
        if (merged.manufacturer) setNewManufacturer(merged.manufacturer);
        if (merged.salt) setNewSalt(merged.salt);
        if (merged.packSize > 0) setInwUnitPerPack(String(merged.packSize));
        if (merged.packUnit) setNewPackUnit(merged.packUnit);
        if (merged.hsn) setNewHsn(merged.hsn);
        setNewSchedule(merged.schedule ?? 'OTC');
        setInwBatchGstRate(resolvedGst);
      }

      const nextBatchNo = merged.batchNo ? merged.batchNo.toUpperCase() : '';
      if (nextBatchNo) setInwBatchNo(nextBatchNo);
      if (merged.expiry) setInwExpiry(merged.expiry);
      const nextMfgDate = merged.mfgDate ? merged.mfgDate.trim() : '';
      if (nextMfgDate) setInwMfgDate(nextMfgDate);
      setInwPtrManuallyEdited(false);
      setInwRatesEdited(false);

      if (merged.mrp > 0) {
        setInwMrp(String(merged.mrp));
        setInwRetailRate(String(merged.mrp));
      } else {
        setInwMrp('');
        setInwRetailRate('');
      }

      let historyApplied = false;
      let resolvedPtrStr = '';
      let resolvedRetailStr = merged.mrp > 0 ? String(merged.mrp) : '';
      let resolvedWholesaleStr = '';
      let resolvedSupplier = inwSupplier;
      let resolvedHint: string | null = null;
      let resolvedMrpStr = merged.mrp > 0 ? String(merged.mrp) : '';

      if (nextBatchNo) {
        const hist = lookupBatchMatches(nextBatchNo, batches, medicines, 6).find(
          (rec) => rec.batchNo.toUpperCase() === nextBatchNo
        );
        if (hist) {
          if (hist.ptr > 0) {
            resolvedPtrStr = String(hist.ptr);
            setInwPurchaseRate(resolvedPtrStr);
          }
          if (hist.doctorRate > 0) {
            resolvedWholesaleStr = String(hist.doctorRate);
            setInwDoctorRate(resolvedWholesaleStr);
          }
          if (hist.baseRate > 0) {
            resolvedRetailStr = String(hist.baseRate);
            setInwRetailRate(resolvedRetailStr);
          }
          if (!resolvedMrpStr && hist.mrp > 0) {
            resolvedMrpStr = String(hist.mrp);
            setInwMrp(resolvedMrpStr);
          }
          if (hist.supplierName) {
            resolvedSupplier = hist.supplierName;
            setInwSupplier(resolvedSupplier);
          }
          resolvedHint = `Auto-detected Batch #${hist.batchNo} · PTR ₹${hist.ptr} · MRP ₹${hist.mrp}`;
          setAppliedBatchHint(resolvedHint);
          historyApplied = true;
        }
      }

      if (!historyApplied) {
        const medHistory = findLatestMedicinePurchaseHistory(
          matchedExisting?.id,
          merged.medicineName
        );
        if (medHistory && medHistory.ptr > 0) {
          resolvedPtrStr = String(medHistory.ptr);
          resolvedWholesaleStr = String(medHistory.doctorRate || round2(medHistory.ptr * 1.1));
          if (!resolvedRetailStr && medHistory.baseRate > 0) {
            resolvedRetailStr = String(medHistory.baseRate);
            setInwRetailRate(resolvedRetailStr);
          }
          if (!resolvedMrpStr && medHistory.mrp > 0) {
            resolvedMrpStr = String(medHistory.mrp);
            setInwMrp(resolvedMrpStr);
          }
          setInwPurchaseRate(resolvedPtrStr);
          setInwDoctorRate(resolvedWholesaleStr);
          if (medHistory.supplierName) {
            resolvedSupplier = medHistory.supplierName;
            setInwSupplier(resolvedSupplier);
          }
          resolvedHint = `Purchase Rate ₹${medHistory.ptr} loaded from ${medHistory.medicineName} history`;
          setAppliedBatchHint(resolvedHint);
          historyApplied = true;
        } else if (merged.mrp > 0) {
          const autoPtr = computeStandardPtrFromMrp(merged.mrp, resolvedGst, inwGstMode, 20);
          if (autoPtr > 0) {
            resolvedPtrStr = String(autoPtr);
            resolvedWholesaleStr = String(round2(autoPtr * 1.1));
            setInwPurchaseRate(resolvedPtrStr);
            setInwDoctorRate(resolvedWholesaleStr);
            resolvedHint = `${nextBatchNo ? `Batch #${nextBatchNo} · ` : ''}Auto PTR ₹${autoPtr} (20% margin on MRP ₹${merged.mrp})`;
            setAppliedBatchHint(resolvedHint);
          }
        }
      }

      setStripScanStatus({
        type: 'ok',
        text: `Strip detected: ${merged.medicineName || 'Medicine'}${
          merged.salt ? ` (${merged.salt})` : ''
        }${nextBatchNo ? ` · #${nextBatchNo}` : ''}${
          merged.expiry ? ` · Exp ${merged.expiry}` : ''
        }${merged.mrp > 0 ? ` · MRP ₹${merged.mrp}` : ''}${
          historyApplied ? ' · Past PTR matched!' : ''
        }`,
      });

      const resolvedCompany =
        merged.manufacturer ||
        (matchedExisting?.manufacturer && matchedExisting.manufacturer !== 'Generic'
          ? matchedExisting.manufacturer
          : '');
      const hasName = Boolean(merged.medicineName || matchedExisting?.name);
      const hasComp = Boolean(resolvedCompany);
      const hasBatch = Boolean(nextBatchNo);
      const hasExp = Boolean(merged.expiry);
      const hasMrp = merged.mrp > 0;

      if (source === 'live') {
        if (hasName && hasComp && hasBatch && hasExp && hasMrp) {
          setQuickScanLiveHint('Sab details fetch ho gayi! Review & Save dabayein.');
        } else if ((hasName || hasComp) && (!hasBatch || !hasExp || !hasMrp)) {
          setQuickScanLiveHint(
            'Name & Company mil gaya — Batch, Expiry, MRP ke liye dabba ya patta ghumayein'
          );
        } else if ((hasBatch || hasExp || hasMrp) && (!hasName || !hasComp)) {
          setQuickScanLiveHint(
            'Batch/Exp/MRP mil gaya — Name & Company ke liye front dikhayein'
          );
        } else {
          setQuickScanLiveHint('Dusri side ghumayein ya Review & Save dabayein');
        }
      }

      if (isMobileViewRef.current) {
        const nextDraft: MobileScannedReviewDraft = {
          matchedMedicineId: matchedExisting?.id,
          medicineName: merged.medicineName || matchedExisting?.name || '',
          manufacturer: resolvedCompany,
          salt: merged.salt || matchedExisting?.salt || '',
          schedule: (merged.schedule ?? matchedExisting?.schedule ?? 'OTC') as ScheduleType,
          batchNo: nextBatchNo,
          expiry: merged.expiry || '',
          mfgDate: nextMfgDate,
          packSize: String(merged.packSize || matchedExisting?.packSize || 10),
          packUnit: merged.packUnit || matchedExisting?.packUnit || 'Tab',
          qtyStrips: '11',
          looseUnits: '0',
          mrp: resolvedMrpStr,
          retailRate: resolvedRetailStr || resolvedMrpStr,
          wholesaleRate: resolvedWholesaleStr,
          purchaseRate: resolvedPtrStr,
          gstPct: resolvedGst,
          hsn: merged.hsn || matchedExisting?.hsn || '3004',
          rack: matchedExisting?.rack || newRack || 'A-10',
          supplierName: resolvedSupplier || 'Wholesale Stockist',
          barcode: merged.barcode || '',
          photoUrl: previewUrl ?? stripLastPhotoUrl,
          hintText: resolvedHint,
        };
        if (source === 'photo' && previewUrl) {
          setQuickScanCapturedUrl(previewUrl);
        }
        setPendingMobileReviewDraft(nextDraft);
        setMobileScanCompleted(true);
        setShowQuickScanCamera(true);
      } else if (source === 'photo') {
        setQuickScanCapturedUrl(null);
        setShowQuickScanCamera(false);
        setShowInwardModal(true);
      }
    } catch (err: unknown) {
      if (sessionToken !== quickScanSessionRef.current) return;
      const msg = err instanceof Error ? err.message : 'Failed to read strip image.';
      if (source === 'live') {
        setQuickScanPhotoError(msg);
      } else {
        setMobileScanCompleted(false);
        setPendingMobileReviewDraft(null);
        if (previewUrl) {
          setQuickScanCapturedUrl(previewUrl);
          setQuickScanPhotoError(msg);
          setShowQuickScanCamera(true);
        } else {
          setStripScanStatus({ type: 'err', text: msg });
          setShowQuickScanCamera(false);
          setShowInwardModal(true);
        }
      }
    } finally {
      lastScanCompletedAtRef.current = Date.now();
      scanInFlightRef.current = false;
      setStripScanLoading(false);
    }
  };

  const handleMobileBarcodeDetected = (rawCode: string) => {
    const clean = rawCode.trim();
    const gs1 = parseGs1PharmaBarcode(clean);
    const matchedMed =
      medicines.find(
        (m) =>
          (m.barcode && m.barcode.trim() === clean) ||
          normalizeMedGroupKey(m.name) === normalizeMedGroupKey(clean)
      ) ?? undefined;
    const batchHist = gs1?.batchNo
      ? lookupBatchMatches(gs1.batchNo, batches, medicines, 3)[0]
      : matchedMed
      ? findLatestMedicinePurchaseHistory(matchedMed.id, matchedMed.name)
      : null;
    const latestBatch = matchedMed
      ? batches.find((b) => b.medicineId === matchedMed.id)
      : undefined;

    const mrpVal = batchHist?.mrp || latestBatch?.mrp || 0;
    const ptrVal =
      batchHist?.ptr ||
      latestBatch?.ptr ||
      (mrpVal > 0
        ? computeStandardPtrFromMrp(mrpVal, matchedMed?.gstPct ?? 12, 'excl', 20)
        : 0);

    setShowQuickScanCamera(false);
    setQuickScanCapturedUrl(null);
    setMobileReviewDraft({
      matchedMedicineId: matchedMed?.id ?? batchHist?.medicineId,
      medicineName: matchedMed?.name ?? batchHist?.medicineName ?? '',
      manufacturer: matchedMed?.manufacturer ?? batchHist?.manufacturer ?? '',
      salt: matchedMed?.salt ?? batchHist?.salt ?? '',
      schedule: (matchedMed?.schedule ?? batchHist?.schedule ?? 'OTC') as ScheduleType,
      batchNo: gs1?.batchNo || batchHist?.batchNo || '',
      expiry: gs1?.expiryMmYy || batchHist?.expiry || latestBatch?.expiry || '09/28',
      mfgDate: '',
      packSize: String(matchedMed?.packSize ?? batchHist?.packSize ?? 10),
      packUnit: matchedMed?.packUnit ?? batchHist?.packUnit ?? 'Tab',
      qtyStrips: '11',
      looseUnits: '0',
      mrp: mrpVal > 0 ? String(mrpVal) : '',
      retailRate:
        batchHist?.baseRate || latestBatch?.baseRate
          ? String(batchHist?.baseRate || latestBatch?.baseRate)
          : mrpVal > 0
          ? String(mrpVal)
          : '',
      wholesaleRate:
        batchHist?.doctorRate || latestBatch?.doctorRate
          ? String(batchHist?.doctorRate || latestBatch?.doctorRate)
          : ptrVal > 0
          ? String(round2(ptrVal * 1.1))
          : '',
      purchaseRate: ptrVal > 0 ? String(ptrVal) : '',
      gstPct: (matchedMed?.gstPct ?? batchHist?.gstPct ?? 12) as 0 | 5 | 12 | 18,
      hsn: matchedMed?.hsn ?? batchHist?.hsn ?? '3004',
      rack: matchedMed?.rack ?? batchHist?.rack ?? 'A-10',
      supplierName:
        batchHist?.supplierName || latestBatch?.supplierName || inwSupplier || 'Wholesale Stockist',
      barcode: clean,
      photoUrl: null,
      hintText: `Barcode matched: ${clean}`,
    });
  };

  const handleOpenReviewFromMobileScanner = () => {
    quickScanSessionRef.current += 1;
    scanInFlightRef.current = false;
    setStripScanLoading(false);
    setShowQuickScanCamera(false);
    setQuickScanCapturedUrl(null);
    setMobileScanCompleted(false);
    if (pendingMobileReviewDraft) {
      setMobileReviewDraft(pendingMobileReviewDraft);
      setPendingMobileReviewDraft(null);
      return;
    }
    const matchedMed = inwMedId ? medicines.find((m) => m.id === inwMedId) : undefined;
    setMobileReviewDraft({
      matchedMedicineId: inwardMode === 'existing' ? matchedMed?.id : undefined,
      medicineName:
        (inwardMode === 'existing' ? matchedMed?.name : newMedName) || '',
      manufacturer:
        (inwardMode === 'existing' ? matchedMed?.manufacturer : newManufacturer) || '',
      salt: (inwardMode === 'existing' ? matchedMed?.salt : newSalt) || '',
      schedule: (inwardMode === 'existing' ? matchedMed?.schedule : newSchedule) || 'OTC',
      batchNo: inwBatchNo,
      expiry: inwExpiry || '09/28',
      mfgDate: inwMfgDate,
      packSize: inwUnitPerPack || '10',
      packUnit: (inwardMode === 'existing' ? matchedMed?.packUnit : newPackUnit) || 'Tab',
      qtyStrips: inwNoOfPack || '11',
      looseUnits: inwLooseUnit || '0',
      mrp: inwMrp,
      retailRate: inwRetailRate || inwMrp,
      wholesaleRate: inwDoctorRate,
      purchaseRate: inwPurchaseRate,
      gstPct: inwBatchGstRate,
      hsn: (inwardMode === 'existing' ? matchedMed?.hsn : newHsn) || '3004',
      rack: (inwardMode === 'existing' ? matchedMed?.rack : newRack) || 'A-10',
      supplierName: inwSupplier || 'Wholesale Stockist',
      barcode: '',
      photoUrl: stripLastPhotoUrl,
      hintText: appliedBatchHint,
    });
  };

  const handleSubmitMobileReview = (finalDraft: MobileScannedReviewDraft) => {
    const parsedMrp = parseFloat(finalDraft.mrp);
    const parsedRetail = parseFloat(finalDraft.retailRate);
    const retailRate =
      Number.isFinite(parsedRetail) && parsedRetail > 0
        ? round2(parsedRetail)
        : Number.isFinite(parsedMrp) && parsedMrp > 0
        ? round2(parsedMrp)
        : 0;
    const mrpVal = Number.isFinite(parsedMrp) && parsedMrp > 0 ? round2(parsedMrp) : retailRate;
    const parsedPtr = parseFloat(finalDraft.purchaseRate);
    const purchaseRate =
      Number.isFinite(parsedPtr) && parsedPtr > 0
        ? round2(parsedPtr)
        : computeStandardPtrFromMrp(mrpVal, finalDraft.gstPct, 'excl', 20);
    const parsedWhl = parseFloat(finalDraft.wholesaleRate);
    const doctorRate =
      Number.isFinite(parsedWhl) && parsedWhl > 0 ? round2(parsedWhl) : round2(purchaseRate * 1.1);
    const packSize = Math.max(1, parseInt(finalDraft.packSize, 10) || 10);
    const noOfPack = Math.max(0, parseInt(finalDraft.qtyStrips, 10) || 0);
    const looseUnit = Math.max(0, parseInt(finalDraft.looseUnits, 10) || 0);
    const expiryIso = parseExpiryToIso(finalDraft.expiry || '09/28');

    const calc = calculateSchemePurchase({
      schemeRaw: '',
      schemeMode: 'free-qty',
      noOfPack,
      looseUnit,
      unitPerPack: packSize,
      purchaseRate,
      discountPct: 0,
      gstRate: finalDraft.gstPct,
      gstMode: 'excl',
    });

    const formattedBillDate = new Date()
      .toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
      .replace(/ /g, '-');

    const cleanName = finalDraft.medicineName.trim();
    const cleanSalt = finalDraft.salt.trim() || cleanName;
    const cleanMfg = finalDraft.manufacturer.trim() || 'Generic';

    if (finalDraft.matchedMedicineId) {
      const payload: InwardBatchPayload = {
        kind: 'existing',
        medicineId: finalDraft.matchedMedicineId,
        salt: cleanSalt,
        manufacturer: cleanMfg,
        schedule: finalDraft.schedule,
        hsn: finalDraft.hsn.trim() || '3004',
        forceMetaUpdate: true,
        batchNo: finalDraft.batchNo.trim().toUpperCase(),
        expiry: finalDraft.expiry.trim() || '09/28',
        expiryDate: expiryIso,
        batchGstRate: finalDraft.gstPct,
        unitPerPack: packSize,
        noOfPack,
        looseUnit,
        purchaseRate,
        netRate: calc.effectiveRatePerPack,
        mrp: mrpVal,
        retailRate,
        doctorRate,
        scheme: '',
        freePacks: 0,
        gstMode: 'excl',
        discountPct: 0,
        netPurchaseAmount: calc.netPayable,
        supplierName: finalDraft.supplierName.trim() || 'Wholesale Stockist',
        invoiceDate: formattedBillDate,
      };
      onBulkInwardGrn([payload]);
    } else {
      const payload: NewMedicinePayload = {
        kind: 'new-med',
        name: cleanName,
        manufacturer: cleanMfg,
        salt: cleanSalt,
        hsn: finalDraft.hsn.trim() || '3004',
        rack: finalDraft.rack.trim() || 'A-10',
        packSize,
        packUnit: finalDraft.packUnit || 'Tab',
        schedule: finalDraft.schedule,
        gstPct: finalDraft.gstPct,
        batchNo: finalDraft.batchNo.trim().toUpperCase(),
        expiry: finalDraft.expiry.trim() || '09/28',
        expiryDate: expiryIso,
        noOfPack,
        looseUnit,
        purchaseRate,
        netRate: calc.effectiveRatePerPack,
        mrp: mrpVal,
        retailRate,
        doctorRate,
        scheme: '',
        freePacks: 0,
        gstMode: 'excl',
        discountPct: 0,
        netPurchaseAmount: calc.netPayable,
        supplierName: finalDraft.supplierName.trim() || 'Wholesale Stockist',
        invoiceDate: formattedBillDate,
      };
      onBulkInwardGrn([payload]);
      saveLearnedMedicines([
        {
          name: cleanName,
          manufacturer: cleanMfg,
          salt: cleanSalt,
          packSize,
          packUnit: finalDraft.packUnit || 'Tab',
          schedule: finalDraft.schedule,
          hsn: finalDraft.hsn.trim() || '3004',
          gstPct: finalDraft.gstPct,
          approxMrp: mrpVal,
        },
      ]);
    }

    setMobileReviewDraft(null);
    setStripLastPhotoUrl(null);
    resetCurrentRowFields();
  };

  const handleQuickScanCapture = useCallback(async () => {
    const video = quickScanVideoRef.current;
    const canvas = quickScanCanvasRef.current;
    if (!video || !canvas || scanInFlightRef.current || video.videoWidth <= 0) return;

    // Record low-res grayscale signature of the captured frame so continuous scan detects box rotation
    let motionCanvas = quickScanMotionCanvasRef.current;
    if (!motionCanvas) {
      motionCanvas = document.createElement('canvas');
      motionCanvas.width = 120;
      motionCanvas.height = 90;
      quickScanMotionCanvasRef.current = motionCanvas;
    }
    const mCtx = motionCanvas.getContext('2d', { willReadFrequently: true });
    if (mCtx) {
      mCtx.drawImage(video, 0, 0, 120, 90);
      const { data } = mCtx.getImageData(0, 0, 120, 90);
      const snap = new Uint8Array(120 * 90);
      for (let i = 0; i < snap.length; i++) {
        const idx = i * 4;
        snap[i] = Math.round(0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]);
      }
      lastScannedLumaRef.current = snap;
    }

    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
    const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    await scanStripBase64(base64, 'image/jpeg', dataUrl, 'live');
  }, []);

  // Continuous Live Multi-Side Auto-Detect Loop: scans front (Name & Company), waits for box/strip turn, then scans Batch/Exp/MRP without freezing video
  useEffect(() => {
    if (
      !showQuickScanCamera ||
      !quickScanAutoMode ||
      !quickScanVideoReady ||
      Boolean(quickScanCapturedUrl) ||
      Boolean(quickScanStreamError)
    ) {
      return undefined;
    }

    let steadyStreak = 0;
    const loopStartedAt = Date.now();
    const timer = window.setInterval(() => {
      const video = quickScanVideoRef.current;
      if (!video || video.videoWidth <= 0 || video.readyState < 2 || scanInFlightRef.current) {
        return;
      }

      if (Date.now() - loopStartedAt < 1100) {
        return;
      }

      const cur = liveMultiScanRef.current;
      const hasCoreName = Boolean(cur.medicineName.trim());
      const hasCoreComp =
        Boolean(cur.manufacturer.trim()) &&
        cur.manufacturer.trim().toLowerCase() !== 'generic';
      const hasCoreBatch = Boolean(cur.batchNo.trim());
      const hasCoreExpiry = Boolean(cur.expiry.trim());
      const hasCoreMrp = cur.mrp > 0;
      const isCoreDone =
        hasCoreName && hasCoreComp && hasCoreBatch && hasCoreExpiry && hasCoreMrp;

      if (isCoreDone) {
        steadyStreak = 0;
        setQuickScanStability(0);
        return;
      }

      if (cur.sidesScanned > 0 && Date.now() - lastScanCompletedAtRef.current < 1600) {
        return;
      }

      let motionCanvas = quickScanMotionCanvasRef.current;
      if (!motionCanvas) {
        motionCanvas = document.createElement('canvas');
        motionCanvas.width = 120;
        motionCanvas.height = 90;
        quickScanMotionCanvasRef.current = motionCanvas;
      }
      const ctx = motionCanvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      ctx.drawImage(video, 0, 0, 120, 90);
      const { data } = ctx.getImageData(0, 0, 120, 90);
      const n = 120 * 90;
      const curLuma = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        const idx = i * 4;
        curLuma[i] = Math.round(0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]);
      }

      // Check edge/detail texture in center region (ignore blank wall/dark table/blurry room)
      let edgeSum = 0;
      let edgeSamples = 0;
      for (let y = 18; y < 72; y += 2) {
        for (let x = 20; x < 100; x += 2) {
          const i = y * 120 + x;
          edgeSum += Math.abs(curLuma[i] - curLuma[i - 1]) + Math.abs(curLuma[i] - curLuma[i - 120]);
          edgeSamples++;
        }
      }
      const avgTexture = edgeSum / Math.max(1, edgeSamples);

      const prev = prevFrameLumaRef.current;
      prevFrameLumaRef.current = curLuma;
      if (!prev) return;

      let diffSum = 0;
      for (let i = 0; i < n; i += 3) {
        diffSum += Math.abs(curLuma[i] - prev[i]);
      }
      const avgMotion = diffSum / Math.max(1, Math.ceil(n / 3));

      if (avgTexture < 10) {
        steadyStreak = 0;
        setQuickScanStability(0);
        setQuickScanLiveHint(
          cur.sidesScanned > 0
            ? 'Next side frame mein laayein...'
            : 'Medicine box ya patta camera ke saamne laayein...'
        );
        return;
      }

      if (cur.sidesScanned > 0 && lastScannedLumaRef.current) {
        let angleDiffSum = 0;
        const lastSnap = lastScannedLumaRef.current;
        for (let i = 0; i < n; i += 3) {
          angleDiffSum += Math.abs(curLuma[i] - lastSnap[i]);
        }
        const diffFromLast = angleDiffSum / Math.max(1, Math.ceil(n / 3));
        const elapsedSinceLast = Date.now() - lastScanCompletedAtRef.current;
        if (diffFromLast < 9 && elapsedSinceLast < 5000) {
          steadyStreak = 0;
          setQuickScanStability(0);
          return;
        }
      }

      if (avgMotion < 12) {
        steadyStreak = Math.min(4, steadyStreak + 1);
        setQuickScanStability(steadyStreak);
        if (steadyStreak >= 4) {
          steadyStreak = 0;
          setQuickScanStability(0);
          setQuickScanLiveHint('Steady — fetching details...');
          void handleQuickScanCapture();
        } else {
          setQuickScanLiveHint('Steady rakhein — auto-scanning...');
        }
      } else {
        steadyStreak = 0;
        setQuickScanStability(0);
        if (cur.sidesScanned > 0) {
          setQuickScanLiveHint('Ghumate rahein, phir 1 sec seedha rakhein...');
        } else {
          setQuickScanLiveHint('Thoda sthir rakhein — focus ho raha hai...');
        }
      }
    }, 280);

    return () => window.clearInterval(timer);
  }, [
    showQuickScanCamera,
    quickScanAutoMode,
    quickScanVideoReady,
    quickScanCapturedUrl,
    quickScanStreamError,
    handleQuickScanCapture,
  ]);

  const handleRotateQuickScanPhoto = async (degrees: 90 | -90 | 180, autoRescan = false) => {
    const targetUrl = quickScanCapturedUrl ?? stripLastPhotoUrl;
    if (!targetUrl || stripScanLoading) return;
    setQuickScanPhotoError(null);
    setMobileScanCompleted(false);
    setPendingMobileReviewDraft(null);
    try {
      let rotated = await rotateImageUrl90(targetUrl, degrees !== -90);
      if (degrees === 180) {
        rotated = await rotateImageUrl90(rotated.dataUrl, true);
      }
      setQuickScanCapturedUrl(rotated.dataUrl);
      setStripLastPhotoUrl(rotated.dataUrl);
      if (autoRescan) {
        const commaIdx = rotated.dataUrl.indexOf(',');
        const b64 = commaIdx >= 0 ? rotated.dataUrl.slice(commaIdx + 1) : rotated.dataUrl;
        await scanStripBase64(b64, 'image/jpeg', rotated.dataUrl, 'photo');
      }
    } catch {
      setQuickScanPhotoError('Could not rotate strip photo.');
    }
  };

  const handleDetectCapturedQuickScan = async () => {
    if (!quickScanCapturedUrl || stripScanLoading) return;
    setMobileScanCompleted(false);
    setPendingMobileReviewDraft(null);
    const commaIdx = quickScanCapturedUrl.indexOf(',');
    const b64 =
      commaIdx >= 0 ? quickScanCapturedUrl.slice(commaIdx + 1) : quickScanCapturedUrl;
    await scanStripBase64(b64, 'image/jpeg', quickScanCapturedUrl, 'photo');
  };

  const handleStripPhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setStripScanLoading(true);
    setStripScanStatus(null);
    setQuickScanPhotoError(null);
    setFormError(null);
    setShowAddMenu(false);
    setMobileScanCompleted(false);
    setPendingMobileReviewDraft(null);
    try {
      const prepared = await prepareRawImageForCropper(file, 1600, 0.9);
      setQuickScanCapturedUrl(prepared.dataUrl);
      setShowQuickScanCamera(true);
      await scanStripBase64(prepared.base64, prepared.mimeType, prepared.dataUrl, 'photo');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to read strip image.';
      setQuickScanPhotoError(msg);
      setStripScanStatus({ type: 'err', text: msg });
      setStripScanLoading(false);
    }
  };

  // Silent instant auto-fill (local match first, then automatic online lookup when missing)
  useEffect(() => {
    if (!showInwardModal || inwardMode !== 'new-med') {
      onlineLookupSeqRef.current += 1;
      setAutoFetchingMedInfo(false);
      return undefined;
    }
    const cleanName = newMedName.trim();
    const curMfg = newManufacturerRef.current;
    const curSalt = newSaltRef.current;

    if (cleanName.length < 2) {
      onlineLookupSeqRef.current += 1;
      setAutoFetchingMedInfo(false);
      if (autoFilledMasterRef.current) {
        if (curMfg === autoFilledMasterRef.current.manufacturer) {
          setNewManufacturer('');
        }
        if (curSalt === autoFilledMasterRef.current.salt) {
          setNewSalt('');
        }
        autoFilledMasterRef.current = null;
      }
      return undefined;
    }

    let onlineTimer: number | undefined;
    const localTimer = window.setTimeout(() => {
      const qAlpha = normAlphaNumName(cleanName);
      const instant =
        findInstantMedicineMatch(cleanName, medicines) ??
        (cleanName.length >= 4
          ? (() => {
              const prefixHits = searchMedicineMaster(cleanName, medicines, 4).filter((m) =>
                normAlphaNumName(m.name).startsWith(qAlpha)
              );
              return prefixHits.length === 1 ? prefixHits[0] : undefined;
            })()
          : undefined);

      const liveMfg = newManufacturerRef.current;
      const liveSalt = newSaltRef.current;

      if (instant) {
        onlineLookupSeqRef.current += 1;
        setAutoFetchingMedInfo(false);
        const prevAuto = autoFilledMasterRef.current;
        const canUpdateMfg =
          !liveMfg.trim() ||
          (prevAuto !== null && liveMfg.trim() === prevAuto.manufacturer.trim());
        const canUpdateSalt =
          isMissingOrPlaceholderSalt(cleanName, liveSalt) ||
          (prevAuto !== null && liveSalt.trim() === prevAuto.salt.trim());

        if (canUpdateMfg && instant.manufacturer) {
          setNewManufacturer(instant.manufacturer);
        }
        if (canUpdateSalt && instant.salt) {
          setNewSalt(instant.salt);
        }
        if (instant.packSize > 0) setInwUnitPerPack(String(instant.packSize));
        if (instant.packUnit) setNewPackUnit(instant.packUnit);
        if (instant.hsn) setNewHsn(instant.hsn);
        setInwBatchGstRate(instant.gstPct);
        if (!inwMrpRef.current.trim() && instant.approxMrp && instant.approxMrp > 0) {
          setInwMrp(String(instant.approxMrp));
          if (!inwRatesEditedRef.current) setInwRetailRate(String(instant.approxMrp));
        }

        autoFilledMasterRef.current = {
          medName: cleanName,
          manufacturer: instant.manufacturer,
          salt: instant.salt,
        };
        return;
      }

      const prevAuto = autoFilledMasterRef.current;
      if (prevAuto) {
        if (liveMfg.trim() === prevAuto.manufacturer.trim()) {
          setNewManufacturer('');
        }
        if (liveSalt.trim() === prevAuto.salt.trim()) {
          setNewSalt('');
        }
        autoFilledMasterRef.current = null;
      }

      if (cleanName.length < 3 || qAlpha.length < 3) {
        setAutoFetchingMedInfo(false);
        return;
      }

      if (attemptedOnlineNamesRef.current.has(qAlpha)) {
        setAutoFetchingMedInfo(false);
        return;
      }

      onlineTimer = window.setTimeout(async () => {
        if (normAlphaNumName(latestNewMedNameRef.current) !== qAlpha) return;
        attemptedOnlineNamesRef.current.add(qAlpha);
        const seq = ++onlineLookupSeqRef.current;
        setAutoFetchingMedInfo(true);
        try {
          const result = await lookupMedicineMasterApi({
            medicineName: cleanName,
            manufacturer: newManufacturerRef.current.trim() || undefined,
          });
          if (
            seq !== onlineLookupSeqRef.current ||
            normAlphaNumName(latestNewMedNameRef.current) !== qAlpha
          ) {
            return;
          }
          const resolvedSalt =
            result.verified !== false &&
            result.salt &&
            !isMissingOrPlaceholderSalt(cleanName, result.salt)
              ? result.salt.trim()
              : '';
          const resolvedMfg =
            result.manufacturer &&
            result.manufacturer.trim() &&
            result.manufacturer.trim().toLowerCase() !== 'generic'
              ? result.manufacturer.trim()
              : result.manufacturer?.trim() || '';

          if (!resolvedSalt && !resolvedMfg) return;

          const curLiveMfg = newManufacturerRef.current;
          const curLiveSalt = newSaltRef.current;
          const prevRef = autoFilledMasterRef.current;
          const canUpdateMfg =
            !curLiveMfg.trim() ||
            (prevRef !== null && curLiveMfg.trim() === prevRef.manufacturer.trim());
          const canUpdateSalt =
            isMissingOrPlaceholderSalt(cleanName, curLiveSalt) ||
            (prevRef !== null && curLiveSalt.trim() === prevRef.salt.trim());

          if (canUpdateMfg && resolvedMfg) {
            setNewManufacturer(resolvedMfg);
          }
          if (canUpdateSalt && resolvedSalt) {
            setNewSalt(resolvedSalt);
          }
          if (result.packSize > 0) setInwUnitPerPack(String(result.packSize));
          if (result.packUnit) setNewPackUnit(result.packUnit);
          if (result.hsn) setNewHsn(result.hsn);
          if (result.gstPct !== undefined) setInwBatchGstRate(result.gstPct);
          if (!inwMrpRef.current.trim() && result.approxMrp && result.approxMrp > 0) {
            setInwMrp(String(result.approxMrp));
            if (!inwRatesEditedRef.current) setInwRetailRate(String(result.approxMrp));
          }

          autoFilledMasterRef.current = {
            medName: cleanName,
            manufacturer: resolvedMfg,
            salt: resolvedSalt,
          };
          setMasterCatalogTick((t) => t + 1);
        } catch {
          // Silent fallback: leave boxes editable if online search unavailable
        } finally {
          if (seq === onlineLookupSeqRef.current) {
            setAutoFetchingMedInfo(false);
          }
        }
      }, 480);
    }, 180);

    return () => {
      window.clearTimeout(localTimer);
      if (onlineTimer !== undefined) {
        window.clearTimeout(onlineTimer);
      }
    };
  }, [showInwardModal, inwardMode, newMedName, medicines]);

  const openDetailModal = useCallback(
    (batchId: string) => {
      captureReturnFocus();
      setDetailBatchId(batchId);
    },
    [captureReturnFocus]
  );

  const closeDetailModal = useCallback(() => {
    setDetailBatchId(null);
    restoreReturnFocus();
  }, [restoreReturnFocus]);

  const focusFirstStockListItem = useCallback(() => {
    if (stockViewMode === 'cards') {
      if (catalogLayout === 'table') {
        const firstRow = stockTableBodyRef.current?.querySelector<HTMLElement>(
          '[data-stock-row-index="0"]'
        );
        focusAndScrollElement(firstRow);
      } else {
        const firstCard = stockCardsGridRef.current?.querySelector<HTMLElement>(
          '[data-stock-card-index="0"]'
        );
        focusAndScrollElement(firstCard);
      }
      return;
    }
    if (stockViewMode === 'profit') {
      const firstRow = profitTableBodyRef.current?.querySelector<HTMLElement>(
        '[data-profit-row-index="0"]'
      );
      focusAndScrollElement(firstRow);
      return;
    }
    if (stockViewMode === 'shortbook') {
      const firstSb = shortbookTableBodyRef.current?.querySelector<HTMLElement>(
        '[data-sb-row="0"][data-sb-col="check"]'
      );
      focusAndScrollElement(firstSb);
    }
  }, [stockViewMode, catalogLayout]);

  // Auto-focus modal surfaces on open for instant zero-mouse operation
  useEffect(() => {
    if (detailBatchId) {
      const timer = window.setTimeout(() => {
        detailModalRef.current?.focus({ preventScroll: true });
      }, 20);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [detailBatchId]);

  useEffect(() => {
    if (editingItem) {
      const timer = window.setTimeout(() => {
        const firstInput = editFormRef.current?.querySelector<HTMLElement>('[data-edit-nav="true"]');
        focusAndScrollElement(firstInput, true);
      }, 20);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [editingItem]);

  useEffect(() => {
    if (deletingItem) {
      const timer = window.setTimeout(() => {
        const cancelBtn = deleteModalRef.current?.querySelector<HTMLElement>(
          '[data-delete-cancel="true"]'
        );
        cancelBtn?.focus();
      }, 20);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [deletingItem]);

  useEffect(() => {
    if (showInwardModal) {
      const timer = window.setTimeout(() => {
        const firstInput = inwardFormRef.current?.querySelector<HTMLElement>(
          '[data-inward-nav="true"]'
        );
        focusAndScrollElement(firstInput, true);
      }, 25);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [showInwardModal, inwardMode]);

  useEffect(() => {
    if (showAddMenu) {
      const timer = window.setTimeout(() => {
        const firstBtn = addMenuRef.current?.querySelector<HTMLElement>('button');
        firstBtn?.focus();
      }, 20);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [showAddMenu]);

  // Comprehensive Keyboard Shortcuts for Stocks Screen & Modals
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;

      if (showQuickScanCamera) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setShowQuickScanCamera(false);
          restoreReturnFocus();
        }
        return;
      }

      // 1. Delete Batch Modal
      if (deletingItem) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setDeletingItem(null);
          restoreReturnFocus();
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          const btns = Array.from(
            deleteModalRef.current?.querySelectorAll<HTMLElement>('button[data-delete-btn="true"]') ?? []
          );
          const idx = btns.indexOf(document.activeElement as HTMLElement);
          if (btns.length > 0) {
            const next = btns[(idx + 1 + btns.length) % btns.length];
            next?.focus();
          }
        }
        return;
      }

      // 2. Edit Batch Modal
      if (editingItem) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setEditingItem(null);
          restoreReturnFocus();
        } else if (e.key === 'F10' || ((e.ctrlKey || e.metaKey) && e.key === 'Enter')) {
          e.preventDefault();
          editFormRef.current?.requestSubmit();
        }
        return;
      }

      // 3. Manual Inward GRN Modal
      if (showInwardModal) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setShowInwardModal(false);
          restoreReturnFocus();
        } else if (e.key === 'F4' || (e.altKey && (e.key === 'a' || e.key === 'A'))) {
          e.preventDefault();
          handleAddToQueue();
        } else if (e.key === 'F10' || ((e.ctrlKey || e.metaKey) && e.key === 'Enter')) {
          e.preventDefault();
          inwardFormRef.current?.requestSubmit();
        }
        return;
      }

      // 4. Medicine Detail Modal
      if (detailEntry) {
        if (e.key === 'Escape') {
          e.preventDefault();
          if (inlineSaltEditing) {
            setInlineSaltEditing(false);
          } else {
            closeDetailModal();
          }
          return;
        }
        if (isEditableDomTarget(e.target)) return;

        const { med, batch, siblings } = detailEntry;
        const inStock = batch.stripsInStock > 0 || batch.looseTabsInStock > 0;
        const expSev = getExpirySeverity(batch.expiryDate);
        const netRate = getEffectiveNetRate(batch, med);
        const docRate = batch.doctorRate ?? round2(batch.ptr * 1.1);
        const isRetOrQuar = batch.status === 'returned' || batch.status === 'quarantined';
        const canBill = inStock && expSev !== 'expired' && !isRetOrQuar;

        if ((e.key === '+' || e.key === '=') && !e.ctrlKey && !e.metaKey) {
          e.preventDefault();
          onUpdateBatch(batch.id, med.id, {
            stripsInStock: batch.stripsInStock + 1,
            looseTabsInStock: batch.looseTabsInStock,
            mrp: batch.mrp,
            ptr: batch.ptr,
            netRate,
            baseRate: batch.baseRate,
            doctorRate: docRate,
            expiry: batch.expiry,
            expiryDate: batch.expiryDate,
            rack: med.rack,
            supplierName: batch.supplierName,
            purchaseInvoiceNo: batch.purchaseInvoiceNo,
            purchaseDate: batch.purchaseDate,
          });
        } else if ((e.key === '-' || e.key === '_') && batch.stripsInStock > 0 && !e.ctrlKey && !e.metaKey) {
          e.preventDefault();
          onUpdateBatch(batch.id, med.id, {
            stripsInStock: Math.max(0, batch.stripsInStock - 1),
            looseTabsInStock: batch.looseTabsInStock,
            mrp: batch.mrp,
            ptr: batch.ptr,
            netRate,
            baseRate: batch.baseRate,
            doctorRate: docRate,
            expiry: batch.expiry,
            expiryDate: batch.expiryDate,
            rack: med.rack,
            supplierName: batch.supplierName,
            purchaseInvoiceNo: batch.purchaseInvoiceNo,
            purchaseDate: batch.purchaseDate,
          });
        } else if ((e.key === 'b' || e.key === 'B' || e.key === 'F2') && !e.ctrlKey && !e.metaKey && !e.altKey) {
          if (canBill) {
            e.preventDefault();
            onAddToBill(med.id, batch.id);
            closeDetailModal();
          }
        } else if ((e.key === 'e' || e.key === 'E') && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          setDetailBatchId(null);
          openEditModal(med, batch);
        } else if ((e.key === 'a' || e.key === 'A') && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          setDetailBatchId(null);
          handleOpenAddBatchForMedicine(med, batch);
        } else if ((e.key === 's' || e.key === 'S') && !e.ctrlKey && !e.metaKey && !e.altKey) {
          if (onUpdateMedicineSalts) {
            e.preventDefault();
            setInlineSaltDraft(med.salt);
            setInlineSaltEditing(true);
          }
        } else if ((e.key === 'l' || e.key === 'L') && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          setDetailBatchId(null);
          onOpenSaltAlt(med.id);
        } else if (e.key === 'Delete') {
          e.preventDefault();
          setDetailBatchId(null);
          setDeletingItem({ med, batch });
        } else if (
          siblings.length > 1 &&
          (e.key === '[' || e.key === ']' || (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')))
        ) {
          e.preventDefault();
          const curIdx = siblings.findIndex((s) => s.batch.id === batch.id);
          if (curIdx >= 0) {
            const step = e.key === '[' || e.key === 'ArrowLeft' ? -1 : 1;
            const nextSib = siblings[(curIdx + step + siblings.length) % siblings.length];
            if (nextSib) setDetailBatchId(nextSib.batch.id);
          }
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          const footerBtns = Array.from(
            detailModalRef.current?.querySelectorAll<HTMLElement>(
              '[data-detail-footer-btn="true"]:not(:disabled)'
            ) ?? []
          );
          if (footerBtns.length > 0) {
            const activeIdx = footerBtns.indexOf(document.activeElement as HTMLElement);
            if (activeIdx >= 0) {
              e.preventDefault();
              const dir = e.key === 'ArrowRight' ? 1 : -1;
              footerBtns[(activeIdx + dir + footerBtns.length) % footerBtns.length]?.focus();
            } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
              e.preventDefault();
              footerBtns[e.key === 'ArrowRight' ? footerBtns.length - 1 : 0]?.focus();
            }
          }
        }
        return;
      }

      // 5. FAB Speed-Dial Add Menu
      if (showAddMenu) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setShowAddMenu(false);
          restoreReturnFocus();
          return;
        }
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          const btns = Array.from(addMenuRef.current?.querySelectorAll<HTMLElement>('button') ?? []);
          if (btns.length > 0) {
            const idx = btns.indexOf(document.activeElement as HTMLElement);
            const nextIdx =
              idx < 0 ? 0 : (idx + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length;
            btns[nextIdx]?.focus();
          }
          return;
        }
      }

      // 6. Main Stocks Workspace Global Shortcuts
      const target = e.target as HTMLElement | null;
      const inEditable = isEditableDomTarget(target);
      const onStockItem = Boolean(
        target?.closest('[data-stock-card-index], [data-stock-row-index], [data-profit-row-index]')
      );

      if (e.key === 'Escape') {
        if (document.activeElement === searchInputRef.current) {
          e.preventDefault();
          if (search.trim()) {
            setSearch('');
          } else {
            searchInputRef.current?.blur();
          }
          return;
        } else if (onStockItem || inEditable) {
          e.preventDefault();
          focusAndScrollElement(searchInputRef.current, true);
          return;
        }
        // Let Escape bubble to global Back navigation when nothing local is focused
        return;
      }

      if (e.key === 'F2' || (e.key === '/' && !inEditable && !e.ctrlKey && !e.metaKey && !e.altKey)) {
        e.preventDefault();
        focusAndScrollElement(searchInputRef.current, true);
        return;
      }

      if (e.key === 'F3' || (e.altKey && (e.key === 's' || e.key === 'S'))) {
        e.preventDefault();
        setSearchMode((prev) => (prev === 'medicine' ? 'salt' : 'medicine'));
        focusAndScrollElement(searchInputRef.current);
        return;
      }

      if (e.key === 'F4' || (e.altKey && (e.key === 'n' || e.key === 'N'))) {
        e.preventDefault();
        openAddItemModal();
        return;
      }

      if (e.altKey && (e.key === 'q' || e.key === 'Q')) {
        e.preventDefault();
        openQuickScanCamera();
        return;
      }

      if (e.altKey && (e.key === 'm' || e.key === 'M')) {
        e.preventDefault();
        captureReturnFocus();
        setShowAddMenu((prev) => !prev);
        return;
      }

      if ((e.key === 'F6' || (e.altKey && (e.key === 'v' || e.key === 'V'))) && stockViewMode === 'cards') {
        e.preventDefault();
        handleChangeCatalogLayout(catalogLayout === 'cards' ? 'table' : 'cards');
        return;
      }

      if (e.altKey && e.key === '1') {
        e.preventDefault();
        setStockViewMode('cards');
        return;
      }
      if (e.altKey && e.key === '2') {
        e.preventDefault();
        setStockViewMode('profit');
        return;
      }
      if (e.altKey && e.key === '3') {
        e.preventDefault();
        setStockViewMode('shortbook');
        return;
      }
      if (e.altKey && (e.key === 'l' || e.key === 'L')) {
        e.preventDefault();
        setFilter((prev) => (prev === 'low-stock' ? 'all' : 'low-stock'));
        return;
      }
      if (e.altKey && (e.key === 'e' || e.key === 'E')) {
        e.preventDefault();
        setShowMoreFilters((prev) => !prev);
        return;
      }

      if (
        e.key === 'F10' &&
        stockViewMode === 'shortbook' &&
        onCreatePurchaseOrder &&
        shortbookData.visible.length > 0
      ) {
        const chosen = shortbookData.visible.filter((row) => poSelectedMeds[row.med.id] ?? row.isShort);
        if (chosen.length > 0) {
          e.preventDefault();
          const targetSup =
            poSupplierFilter !== 'all'
              ? poSupplierFilter
              : chosen[0]?.supplierName ?? 'Wholesale Stockist';
          const poItems: PurchaseOrderItem[] = chosen.map((row) => ({
            medicineId: row.med.id,
            medicineName: row.med.name,
            salt: row.med.salt,
            packUnit: row.med.packUnit,
            currentPacks: row.currentPacks,
            minStock: row.minStock,
            orderPacks: row.orderQty,
            estPtr: row.estPtr,
            estAmount: round2(row.orderQty * row.estPtr),
          }));
          onCreatePurchaseOrder(targetSup, poItems);
          return;
        }
      }

      // If focus is loose on body (neither in input nor on an item), typing letter/number starts searching immediately
      if (
        !inEditable &&
        !onStockItem &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        /^[a-zA-Z0-9]$/.test(e.key)
      ) {
        e.preventDefault();
        setSearch((prev) => `${prev}${e.key}`);
        searchInputRef.current?.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleStockItemHotkey = (
    e: React.KeyboardEvent,
    med: Medicine,
    batch: MedicineBatch,
    canBill: boolean
  ): boolean => {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openDetailModal(batch.id);
      return true;
    }
    if (e.key === 'b' || e.key === 'B' || e.key === '+') {
      if (canBill) {
        e.preventDefault();
        onAddToBill(med.id, batch.id);
      }
      return true;
    }
    if (e.key === 'e' || e.key === 'E') {
      e.preventDefault();
      captureReturnFocus();
      openEditModal(med, batch);
      return true;
    }
    if (e.key === 'a' || e.key === 'A') {
      e.preventDefault();
      captureReturnFocus();
      handleOpenAddBatchForMedicine(med, batch);
      return true;
    }
    if (e.key === 's' || e.key === 'S') {
      e.preventDefault();
      onOpenSaltAlt(med.id);
      return true;
    }
    if (e.key === 'Delete') {
      e.preventDefault();
      captureReturnFocus();
      setDeletingItem({ med, batch });
      return true;
    }
    return false;
  };

  return (
    <div
      className={
        isMobileView
          ? "max-w-[480px] w-full mx-auto px-4 pt-4 pb-24 flex flex-col gap-5 font-['Recursive',sans-serif] text-[#171D1C]"
          : 'max-w-[1440px] w-full mx-auto px-2.5 sm:px-3 md:px-6 pt-2 sm:pt-3.5 pb-24 flex flex-col gap-2 sm:gap-2.5'
      }
    >
      {isMobileView ? (
        <>
          {/* Stitch Mobile Page Title & Actions */}
          <section className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="font-['Ubuntu',sans-serif] text-[20px] leading-[26px] font-bold text-[#171D1C] truncate">
                  Stock &amp; Expiry
                </h2>
                <p className="text-[12px] leading-[16px] text-[#3D4948] truncate">
                  FEFO batches, racks &amp; alerts
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    setStockViewMode(stockViewMode === 'shortbook' ? 'cards' : 'shortbook')
                  }
                  className={`inline-flex items-center gap-1 px-2.5 min-h-[40px] rounded-lg border text-[12px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                    stockViewMode === 'shortbook'
                      ? 'bg-[#37608F] text-white border-[#37608F]'
                      : 'bg-white text-[#171D1C] border-[#BCC9C7] hover:bg-[#F0F5F3]'
                  }`}
                >
                  <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                    assignment
                  </span>
                  <span>PO</span>
                </button>
                <button
                  type="button"
                  onClick={openAddItemModal}
                  className="inline-flex items-center gap-1 px-3 min-h-[40px] rounded-lg bg-[#006763] text-white hover:bg-[#003734] text-[12px] font-semibold whitespace-nowrap cursor-pointer transition-colors"
                >
                  <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                    add
                  </span>
                  <span>Add Batch</span>
                </button>
              </div>
            </div>

            {/* Compact Mode Switcher & Salt Utilities */}
            <div className="flex items-center justify-between gap-2">
              <div className="grid grid-cols-3 flex-1 p-0.5 rounded-lg bg-[#EAEFED] border border-[#BCC9C7]/60">
                <button
                  type="button"
                  onClick={() => setStockViewMode('cards')}
                  className={`min-h-[34px] px-2 rounded-md text-[11.5px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                    stockViewMode === 'cards'
                      ? 'bg-white text-[#006763] shadow-2xs'
                      : 'text-[#3D4948]'
                  }`}
                >
                  Stock
                </button>
                <button
                  type="button"
                  onClick={() => setStockViewMode('profit')}
                  className={`min-h-[34px] px-2 rounded-md text-[11.5px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                    stockViewMode === 'profit'
                      ? 'bg-[#006763] text-white shadow-2xs'
                      : 'text-[#3D4948]'
                  }`}
                >
                  Margin
                </button>
                <button
                  type="button"
                  onClick={() => setStockViewMode('shortbook')}
                  className={`min-h-[34px] px-2 rounded-md text-[11.5px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                    stockViewMode === 'shortbook'
                      ? 'bg-[#BA1A1A] text-white shadow-2xs'
                      : 'text-[#3D4948]'
                  }`}
                >
                  Short ({shortbookData.totalShortCount})
                </button>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onOpenSaltAlt('')}
                  aria-label="Salt Finder"
                  className="min-h-[36px] px-2.5 rounded-lg bg-[#E6F3F1] text-[#003734] text-[11.5px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <span className="material-symbols-outlined text-[15px]">biotech</span>
                  <span>Salts</span>
                </button>
                {onUpdateMedicineSalts && medicinesMissingSalt.length > 0 && (
                  <button
                    type="button"
                    disabled={saltBackfillLoading}
                    onClick={() => void handleBackfillCatalogSalts(medicinesMissingSalt)}
                    className="min-h-[36px] px-2.5 rounded-lg bg-[#DCFCE7] text-[#14532D] text-[11.5px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined text-[15px]">science</span>
                    <span>
                      {saltBackfillLoading ? 'Feeding...' : `Feed (${medicinesMissingSalt.length})`}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </section>

          {saltBackfillMessage && (
            <div
              className={`px-3 py-2 rounded-lg border text-[12px] font-medium flex items-center justify-between gap-2 ${
                saltBackfillMessage.type === 'err'
                  ? 'bg-[#FFDAD6] border-[#BA1A1A]/30 text-[#93000A]'
                  : 'bg-[#DCFCE7] border-[#15803D]/30 text-[#14532D]'
              }`}
            >
              <span>{saltBackfillMessage.text}</span>
              <button
                type="button"
                onClick={() => setSaltBackfillMessage(null)}
                className="text-current opacity-75 hover:opacity-100 cursor-pointer shrink-0"
              >
                <span className="material-symbols-outlined text-[16px]">close</span>
              </button>
            </div>
          )}

          {/* Collapsible Stock Overview Summary Section */}
          {stockViewMode === 'cards' && (
            <section aria-label="Inventory summary" className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold text-[#3D4948]">Stock Overview</span>
                <button
                  type="button"
                  aria-expanded={mobileSummaryOpen}
                  aria-controls="stock-summary-grid"
                  onClick={() => setMobileSummaryOpen((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#F0F5F3] text-[#3D4948] hover:text-[#171D1C] text-[12px] font-semibold cursor-pointer transition-colors"
                >
                  <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                    {mobileSummaryOpen ? 'visibility_off' : 'visibility'}
                  </span>
                  <span>{mobileSummaryOpen ? 'Hide Summary' : 'Show Summary'}</span>
                </button>
              </div>

              {mobileSummaryOpen && (
                <div id="stock-summary-grid" className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setFilter('all');
                      setExpiryFilter('all');
                      setRackFilter('all');
                    }}
                    className="bg-white border border-[#BCC9C7] rounded-xl p-3.5 text-left cursor-pointer hover:bg-[#F0F5F3] transition-colors"
                  >
                    <p className="text-[12px] font-semibold text-[#3D4948]">Active SKUs</p>
                    <p className="font-['Ubuntu',sans-serif] text-[20px] leading-[26px] font-bold text-[#171D1C] tabular-nums mt-0.5">
                      {activeSkuCount.toLocaleString('en-IN')}
                    </p>
                  </button>
                  <div className="bg-white border border-[#BCC9C7] rounded-xl p-3.5">
                    <p className="text-[12px] font-semibold text-[#3D4948]">Stock Value (MRP)</p>
                    <p className="font-['Ubuntu',sans-serif] text-[20px] leading-[26px] font-bold text-[#171D1C] tabular-nums mt-0.5">
                      {formatINR(totalMrpValuation, false)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setExpiryFilter((prev) => (prev === '3m' ? 'all' : '3m'));
                      setShowMoreFilters(true);
                    }}
                    className={`border rounded-xl p-3.5 text-left cursor-pointer transition-colors ${
                      expiryFilter === '3m'
                        ? 'bg-[#FEF3C7] border-[#B45309]/50'
                        : 'bg-white border-[#BCC9C7] hover:bg-[#F0F5F3]'
                    }`}
                  >
                    <p className="text-[12px] font-semibold text-[#3D4948]">Expiring &lt; 90d</p>
                    <p className="font-['Ubuntu',sans-serif] text-[20px] leading-[26px] font-bold text-[#B45309] tabular-nums mt-0.5">
                      {expiryStats.m3} {expiryStats.m3 === 1 ? 'batch' : 'batches'}
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setFilter((prev) => (prev === 'low-stock' ? 'all' : 'low-stock'))
                    }
                    className={`border rounded-xl p-3.5 text-left cursor-pointer transition-colors ${
                      filter === 'low-stock'
                        ? 'bg-[#FFDAD6] border-[#BA1A1A]/50'
                        : 'bg-white border-[#BCC9C7] hover:bg-[#F0F5F3]'
                    }`}
                  >
                    <p className="text-[12px] font-semibold text-[#3D4948]">Low Stock</p>
                    <p className="font-['Ubuntu',sans-serif] text-[20px] leading-[26px] font-bold text-[#BA1A1A] tabular-nums mt-0.5">
                      {lowStockCount} {lowStockCount === 1 ? 'item' : 'items'}
                    </p>
                  </button>
                </div>
              )}
            </section>
          )}

          {/* Mobile Search & Filter Chips */}
          <section className="flex flex-col gap-2.5">
            <div className="relative flex items-center bg-white border border-[#BCC9C7] rounded-xl min-h-[46px] pl-9 pr-1 focus-within:border-[#006763]">
              <span
                className="material-symbols-outlined text-[18px] text-[#3D4948] absolute left-3 pointer-events-none"
                aria-hidden="true"
              >
                search
              </span>
              <input
                ref={searchInputRef}
                type="search"
                value={search}
                onChange={(e) => {
                  const raw = e.target.value;
                  const parsedGs1 = parseGs1PharmaBarcode(raw);
                  setSearch(parsedGs1?.batchNo ? parsedGs1.batchNo : raw);
                }}
                placeholder={
                  searchMode === 'salt'
                    ? 'Search salt / composition...'
                    : 'Search medicine, salt, batch, or rack...'
                }
                className="flex-1 min-w-0 bg-transparent py-2 text-[13px] text-[#171D1C] placeholder:text-[#6D7A78]/70 focus:outline-none"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Clear search"
                  className="p-1.5 text-[#3D4948] cursor-pointer shrink-0"
                >
                  <span className="material-symbols-outlined text-[16px]">close</span>
                </button>
              )}
              <div
                role="group"
                aria-label="Search mode toggle"
                className="inline-flex p-0.5 rounded-lg bg-[#F0F5F3] border border-[#BCC9C7]/60 shrink-0 ml-1"
              >
                <button
                  type="button"
                  onClick={() => setSearchMode('medicine')}
                  className={`min-h-[32px] px-2.5 rounded-md text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                    searchMode === 'medicine' ? 'bg-[#006763] text-white' : 'text-[#3D4948]'
                  }`}
                >
                  Med
                </button>
                <button
                  type="button"
                  onClick={() => setSearchMode('salt')}
                  className={`min-h-[32px] px-2.5 rounded-md text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                    searchMode === 'salt' ? 'bg-[#37608F] text-white' : 'text-[#3D4948]'
                  }`}
                >
                  Salt
                </button>
              </div>
            </div>

            {stockViewMode === 'cards' && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                <button
                  type="button"
                  onClick={() => {
                    setFilter('all');
                    setExpiryFilter('all');
                    setShowMoreFilters(false);
                  }}
                  className={`px-3.5 min-h-[36px] rounded-full text-[12px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    filter === 'all' && expiryFilter === 'all'
                      ? 'bg-[#006763] text-white'
                      : 'bg-white border border-[#BCC9C7] text-[#3D4948]'
                  }`}
                >
                  All Stock
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (expiryFilter === 'all') {
                      setExpiryFilter('3m');
                      setShowMoreFilters(true);
                    } else {
                      setShowMoreFilters((v) => !v);
                    }
                  }}
                  className={`px-3.5 min-h-[36px] rounded-full text-[12px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    expiryFilter !== 'all' || showMoreFilters
                      ? 'bg-[#B45309] text-white'
                      : 'bg-white border border-[#BCC9C7] text-[#3D4948]'
                  }`}
                >
                  Expiry ({expiryStats.m3})
                </button>
                <button
                  type="button"
                  onClick={() => setFilter((prev) => (prev === 'low-stock' ? 'all' : 'low-stock'))}
                  className={`px-3.5 min-h-[36px] rounded-full text-[12px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    filter === 'low-stock'
                      ? 'bg-[#BA1A1A] text-white'
                      : 'bg-white border border-[#BCC9C7] text-[#3D4948]'
                  }`}
                >
                  Low Stock ({lowStockCount})
                </button>
                <button
                  type="button"
                  onClick={() => setFilter((prev) => (prev === 'clearance' ? 'all' : 'clearance'))}
                  className={`px-3.5 min-h-[36px] rounded-full text-[12px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    filter === 'clearance'
                      ? 'bg-[#914724] text-white'
                      : 'bg-white border border-[#BCC9C7] text-[#3D4948]'
                  }`}
                >
                  Clearance{clearanceCount > 0 ? ` (${clearanceCount})` : ''}
                </button>
                <button
                  type="button"
                  onClick={() => setFilter((prev) => (prev === 'sch-h1-x' ? 'all' : 'sch-h1-x'))}
                  className={`px-3.5 min-h-[36px] rounded-full text-[12px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    filter === 'sch-h1-x'
                      ? 'bg-[#37608F] text-white'
                      : 'bg-white border border-[#BCC9C7] text-[#3D4948]'
                  }`}
                >
                  H1 / X
                </button>
                {availableRacks.length > 0 && (
                  <select
                    aria-label="Filter by Rack"
                    value={rackFilter}
                    onChange={(e) => setRackFilter(e.target.value)}
                    className="min-h-[36px] px-2.5 rounded-full border border-[#BCC9C7] bg-white text-[12px] font-semibold text-[#171D1C] shrink-0"
                  >
                    <option value="all">Rack: All</option>
                    {availableRacks.map((rk) => (
                      <option key={rk} value={rk}>
                        Rack {rk}
                      </option>
                    ))}
                  </select>
                )}
                <select
                  aria-label="Sort stock items"
                  value={stockSortBy}
                  onChange={(e) =>
                    setStockSortBy(
                      e.target.value as
                        | 'default'
                        | 'name-asc'
                        | 'stock-asc'
                        | 'expiry-asc'
                        | 'value-desc'
                        | 'margin-desc'
                    )
                  }
                  className="min-h-[36px] px-2.5 rounded-full border border-[#BCC9C7] bg-white text-[12px] font-semibold text-[#171D1C] shrink-0"
                >
                  <option value="default">Sort: FEFO</option>
                  <option value="name-asc">Name A–Z</option>
                  <option value="stock-asc">Lowest Stock</option>
                  <option value="expiry-asc">Nearest Expiry</option>
                  <option value="value-desc">Highest Value</option>
                  <option value="margin-desc">Highest Margin</option>
                </select>
              </div>
            )}

            {(showMoreFilters || expiryFilter !== 'all') && stockViewMode === 'cards' && (
              <div className="pt-1.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {[
                  { id: 'all' as ExpiryWindowFilter, label: 'All Expiry' },
                  { id: 'expired' as ExpiryWindowFilter, label: `Expired (${expiryStats.expired})` },
                  { id: '1m' as ExpiryWindowFilter, label: `1 Mo (${expiryStats.m1})` },
                  { id: '3m' as ExpiryWindowFilter, label: `3 Mo (${expiryStats.m3})` },
                  { id: '6m' as ExpiryWindowFilter, label: `6 Mo (${expiryStats.m6})` },
                  { id: '12m' as ExpiryWindowFilter, label: `12 Mo (${expiryStats.m12})` },
                  { id: 'returned' as ExpiryWindowFilter, label: `Returned (${expiryStats.returned})` },
                ].map((win) => {
                  const active = expiryFilter === win.id;
                  return (
                    <button
                      key={win.id}
                      type="button"
                      onClick={() => setExpiryFilter(win.id)}
                      className={`px-3 min-h-[34px] rounded-lg text-[11.5px] font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-[#006763] text-white'
                          : 'bg-[#F0F5F3] text-[#3D4948] border border-[#BCC9C7]/60'
                      }`}
                    >
                      {win.label}
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </>
      ) : (
        <>
          {/* Desktop Top Header & Compact KPI Strip */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center justify-between gap-2">
                <h1 className="text-[16px] sm:text-[20px] font-bold text-primary leading-tight truncate">
                  Medicine &amp; Batch Stock
                </h1>
              </div>
              <p className="font-mono text-[10.5px] sm:text-[11px] text-on-surface-variant tabular-nums truncate mt-0.5">
                {groupedRows.length} Items ({rows.length}B) · PTR {formatINR(totalValuation)} ·{' '}
                {lowStockCount} Low
              </p>
            </div>
            <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
              {onUpdateMedicineSalts && nonOtcMedicines.length > 0 && (
                <button
                  type="button"
                  onClick={handleResetAllMedicinesToOtc}
                  title="Default all remaining Schedule H/H1/X medicines to OTC"
                  className="hidden sm:flex h-9 px-3 rounded-lg font-mono text-[11px] font-bold items-center justify-center gap-1.5 cursor-pointer bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 whitespace-nowrap"
                >
                  All OTC ({nonOtcMedicines.length})
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenSaltAlt('')}
                title="Instant Medicine Composition & Salt Finder [F4]"
                className="hidden sm:flex h-9 px-3 rounded-lg font-mono text-[11px] font-bold items-center justify-center gap-1.5 cursor-pointer bg-[#eef7f4] hover:bg-emerald-100 text-[#006b53] border border-emerald-200 whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-[16px]">biotech</span>
                <span>Salt Finder [F4]</span>
              </button>
              {onUpdateMedicineSalts && medicines.length > 0 && (
                <button
                  type="button"
                  disabled={saltBackfillLoading}
                  onClick={() =>
                    void handleBackfillCatalogSalts(
                      medicinesMissingSalt.length > 0 ? medicinesMissingSalt : medicines
                    )
                  }
                  title="Automatically fill Salt / Formula for medicines in your stock using AI"
                  className={`hidden sm:flex h-9 px-3 rounded-lg font-mono text-[11px] font-bold items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap disabled:opacity-50 ${
                    medicinesMissingSalt.length > 0
                      ? 'bg-emerald-50 hover:bg-emerald-100 text-[#006c49] border border-emerald-300 shadow-2xs'
                      : 'bg-surface-container-lowest hover:bg-surface-container text-primary border border-outline-variant/60'
                  }`}
                >
                  <span className="material-symbols-outlined text-[16px]">
                    {saltBackfillLoading ? 'hourglass_top' : 'science'}
                  </span>
                  <span>
                    {saltBackfillLoading
                      ? 'Feeding Salts...'
                      : medicinesMissingSalt.length > 0
                      ? `Auto-Feed Salts (${medicinesMissingSalt.length})`
                      : 'Auto-Feed All Salts'}
                  </span>
                </button>
              )}
              <div className="grid grid-cols-3 sm:inline-flex w-full sm:w-auto p-0.5 rounded-lg bg-slate-100 border border-slate-200/80">
                <button
                  type="button"
                  onClick={() => setStockViewMode('cards')}
                  className={`h-8 sm:h-[34px] px-2 sm:px-3 rounded-md font-mono text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                    stockViewMode === 'cards'
                      ? 'bg-white text-[#0b2e4e] shadow-xs'
                      : 'text-slate-600 hover:text-[#0b2e4e]'
                  }`}
                >
                  <span className="material-symbols-outlined text-[15px]">grid_view</span>
                  <span>Stock Cards</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStockViewMode('profit')}
                  className={`h-8 sm:h-[34px] px-2 sm:px-3 rounded-md font-mono text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                    stockViewMode === 'profit'
                      ? 'bg-[#047857] text-white shadow-xs'
                      : 'text-slate-600 hover:text-[#0b2e4e]'
                  }`}
                >
                  <span className="material-symbols-outlined text-[15px]">trending_up</span>
                  <span>Profit Breakdown</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStockViewMode('shortbook')}
                  className={`h-8 sm:h-[34px] px-2 sm:px-3 rounded-md font-mono text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                    stockViewMode === 'shortbook'
                      ? 'bg-red-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-[#0b2e4e]'
                  }`}
                >
                  <span className="material-symbols-outlined text-[15px]">shopping_cart_checkout</span>
                  <span>Shortbook &amp; PO ({shortbookData.totalShortCount})</span>
                </button>
              </div>
            </div>
          </div>

          {saltBackfillMessage && (
            <div
              className={`px-3 py-1.5 rounded-lg border font-mono text-[11px] font-semibold flex items-center justify-between gap-2 ${
                saltBackfillMessage.type === 'err'
                  ? 'bg-red-50 border-red-200 text-red-700'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              }`}
            >
              <span>{saltBackfillMessage.text}</span>
              <button
                type="button"
                onClick={() => setSaltBackfillMessage(null)}
                className="text-current opacity-75 hover:opacity-100 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[15px]">close</span>
              </button>
            </div>
          )}

          {/* Full-Width Search Bar + Compact Single-Row Filter & Tools Strip */}
          <div className="p-2 sm:p-2.5 rounded-xl bg-white border border-slate-200/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col gap-1.5 sm:gap-2">
            <div className="flex items-center gap-2 w-full">
              <div
                className={`flex items-center flex-1 min-w-0 h-11 sm:h-10 pl-3 pr-1 rounded-lg bg-slate-50 border transition-colors focus-within:bg-white ${
                  searchMode === 'salt'
                    ? 'border-emerald-300 focus-within:border-[#047857]'
                    : 'border-slate-200 focus-within:border-[#0b2e4e]'
                }`}
              >
                <span className="material-symbols-outlined text-[18px] text-outline shrink-0 mr-2">
                  search
                </span>
                <input
                  ref={searchInputRef}
                  type="text"
                  value={search}
                  onChange={(e) => {
                    const raw = e.target.value;
                    const parsedGs1 = parseGs1PharmaBarcode(raw);
                    setSearch(parsedGs1?.batchNo ? parsedGs1.batchNo : raw);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      focusFirstStockListItem();
                    } else if (e.key === 'Enter') {
                      if (e.shiftKey && stockViewMode === 'cards' && groupedRows[0]) {
                        const first = groupedRows[0];
                        const b = first.primary.batch;
                        const expSev = getExpirySeverity(b.expiryDate);
                        const canBill =
                          first.anyInStock &&
                          expSev !== 'expired' &&
                          b.status !== 'returned' &&
                          b.status !== 'quarantined';
                        if (canBill) {
                          e.preventDefault();
                          onAddToBill(first.med.id, b.id);
                        }
                      } else {
                        e.preventDefault();
                        focusFirstStockListItem();
                      }
                    }
                  }}
                  placeholder={
                    searchMode === 'salt'
                      ? 'Search by Salt / Formula (e.g. Paracetamol)... [↓ Navigate · / Focus]'
                      : 'Search Medicine, Batch #, Rack... [↓ Navigate · / Focus]'
                  }
                  className="flex-1 min-w-0 h-full bg-transparent text-[13.5px] text-on-surface placeholder:text-on-surface-variant/70 focus:outline-none"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    aria-label="Clear search"
                    className="p-1 mr-1 text-on-surface-variant hover:text-primary cursor-pointer shrink-0"
                  >
                    <span className="material-symbols-outlined text-[16px]">close</span>
                  </button>
                )}
                <div
                  role="group"
                  aria-label="Search mode toggle"
                  className="inline-flex p-0.5 rounded-md bg-white border border-outline-variant/60 shrink-0"
                >
                  <button
                    type="button"
                    onClick={() => setSearchMode('medicine')}
                    className={`h-7 px-2 rounded font-mono text-[10.5px] font-bold cursor-pointer transition-colors whitespace-nowrap ${
                      searchMode === 'medicine'
                        ? 'bg-[#0b3b60] text-white'
                        : 'text-on-surface-variant hover:text-[#0b3b60]'
                    }`}
                  >
                    Med
                  </button>
                  <button
                    type="button"
                    onClick={() => setSearchMode('salt')}
                    className={`h-7 px-2 rounded font-mono text-[10.5px] font-bold cursor-pointer transition-colors whitespace-nowrap ${
                      searchMode === 'salt'
                        ? 'bg-[#006c49] text-white'
                        : 'text-on-surface-variant hover:text-[#006c49]'
                    }`}
                  >
                    Salt
                  </button>
                </div>
              </div>

              {stockViewMode === 'cards' && (
                <div className="hidden md:flex items-center gap-1.5 shrink-0">
                  <div
                    role="group"
                    aria-label="Stock layout"
                    className="inline-flex p-0.5 rounded-lg bg-surface-container border border-outline-variant/60"
                  >
                    <button
                      type="button"
                      onClick={() => handleChangeCatalogLayout('cards')}
                      title="Card Grid View"
                      aria-label="Card Grid View"
                      className={`h-8 px-2.5 rounded-md flex items-center gap-1 font-mono text-[11px] font-bold cursor-pointer transition-colors ${
                        catalogLayout === 'cards'
                          ? 'bg-[#0b3b60] text-white'
                          : 'text-on-surface-variant hover:text-[#0b3b60]'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[15px]">grid_view</span>
                      <span>Cards</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleChangeCatalogLayout('table')}
                      title="Register Table View"
                      aria-label="Register Table View"
                      className={`h-8 px-2.5 rounded-md flex items-center gap-1 font-mono text-[11px] font-bold cursor-pointer transition-colors ${
                        catalogLayout === 'table'
                          ? 'bg-[#0b3b60] text-white'
                          : 'text-on-surface-variant hover:text-[#0b3b60]'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[15px]">table_rows</span>
                      <span>Table</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={handleExportStockCsv}
                    disabled={rows.length === 0}
                    title="Download current stock list as CSV (Excel)"
                    aria-label="Export Stock CSV"
                    className="h-9 px-2.5 rounded-lg border border-outline-variant/70 bg-surface-container-low hover:bg-surface-container text-primary font-mono text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined text-[15px]">download</span>
                    <span>CSV</span>
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {[
                { id: 'all' as StockFilter, label: 'All' },
                { id: 'sch-h1-x' as StockFilter, label: 'H1 / X' },
                { id: 'low-stock' as StockFilter, label: `Low (${lowStockCount})` },
                { id: 'cold-chain' as StockFilter, label: 'Cold' },
                { id: 'otc' as StockFilter, label: 'OTC' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`px-2.5 py-1.5 rounded-md font-mono text-[10.5px] sm:text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    filter === tab.id
                      ? 'bg-primary text-on-primary'
                      : 'bg-surface-container text-on-surface-variant hover:text-primary'
                  }`}
                >
                  {tab.label}
                </button>
              ))}

              <button
                type="button"
                onClick={() => setShowMoreFilters((v) => !v)}
                className={`px-2.5 py-1.5 rounded-md font-mono text-[10.5px] sm:text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1 ${
                  showMoreFilters || expiryFilter !== 'all'
                    ? 'bg-secondary text-on-secondary'
                    : 'bg-surface-container text-primary hover:bg-surface-container-high'
                }`}
              >
                <span className="material-symbols-outlined text-[14px]">tune</span>
                <span>Expiry{expiryFilter !== 'all' ? ' •' : ''}</span>
                <span className="material-symbols-outlined text-[14px]">
                  {showMoreFilters ? 'expand_less' : 'expand_more'}
                </span>
              </button>

              {stockViewMode === 'cards' && (
                <>
                  {availableRacks.length > 0 && (
                    <select
                      aria-label="Filter by Rack"
                      value={rackFilter}
                      onChange={(e) => setRackFilter(e.target.value)}
                      className="h-7 px-2 rounded-md border border-outline-variant/70 bg-surface-container-low font-mono text-[10.5px] font-semibold text-primary shrink-0"
                    >
                      <option value="all">All Racks</option>
                      {availableRacks.map((rk) => (
                        <option key={rk} value={rk}>
                          Rack {rk}
                        </option>
                      ))}
                    </select>
                  )}
                  <select
                    aria-label="Sort stock items"
                    value={stockSortBy}
                    onChange={(e) =>
                      setStockSortBy(
                        e.target.value as
                          | 'default'
                          | 'name-asc'
                          | 'stock-asc'
                          | 'expiry-asc'
                          | 'value-desc'
                          | 'margin-desc'
                      )
                    }
                    className="h-7 px-2 rounded-md border border-outline-variant/70 bg-surface-container-low font-mono text-[10.5px] font-semibold text-primary shrink-0"
                  >
                    <option value="default">Sort: Default</option>
                    <option value="name-asc">Name A–Z</option>
                    <option value="stock-asc">Lowest Stock</option>
                    <option value="expiry-asc">Nearest Expiry</option>
                    <option value="value-desc">Highest Value</option>
                    <option value="margin-desc">Highest Margin</option>
                  </select>
                </>
              )}
            </div>

        {/* Integrated Expiry Window Filter & Return Watch (inside More toggle) */}
        {(showMoreFilters || expiryFilter !== 'all') && (
          <div className="pt-2 border-t border-outline-variant/30 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <span className="font-mono text-[11px] font-bold text-primary whitespace-nowrap shrink-0 mr-1 flex items-center gap-1">
              <span className="material-symbols-outlined text-[16px]">event_busy</span>
              Expiry Filter:
            </span>
            {[
              { id: 'all' as ExpiryWindowFilter, label: 'All Expiry' },
              { id: 'expired' as ExpiryWindowFilter, label: `Expired (${expiryStats.expired})` },
              { id: '1m' as ExpiryWindowFilter, label: `1 Month (${expiryStats.m1})` },
              { id: '3m' as ExpiryWindowFilter, label: `3 Months (${expiryStats.m3})` },
              { id: '6m' as ExpiryWindowFilter, label: `6 Months (${expiryStats.m6})` },
              { id: '12m' as ExpiryWindowFilter, label: `12 Months (${expiryStats.m12})` },
              { id: 'returned' as ExpiryWindowFilter, label: `Returned / Quarantine (${expiryStats.returned})` },
            ].map((win) => {
              const active = expiryFilter === win.id;
              const isAlertWin = win.id === 'expired' || win.id === '1m' || win.id === '3m';
              return (
                <button
                  key={win.id}
                  type="button"
                  onClick={() => setExpiryFilter(win.id)}
                  className={`px-2.5 py-1.5 rounded-lg font-mono text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    active
                      ? isAlertWin
                        ? 'bg-error text-on-error'
                        : 'bg-secondary text-on-secondary'
                      : 'bg-surface-container-low text-on-surface-variant hover:text-primary border border-outline-variant/40'
                  }`}
                >
                  {win.label}
                </button>
              );
            })}
          </div>
        )}

        {/* Compact Desktop Zero-Mouse Keyboard Bar */}
        {!forceMobileView && (
          <div className="hidden md:flex items-center justify-between gap-2 pt-1.5 border-t border-outline-variant/30 font-mono text-[10.5px] text-on-surface-variant">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
              <span>
                <strong className="text-[#0b3b60]">/ or F2</strong> Search
              </span>
              <span>
                <strong className="text-[#0b3b60]">F3</strong> Med/Salt
              </span>
              <span>
                <strong className="text-[#0b3b60]">↓↑←→</strong> Navigate
              </span>
              <span>
                <strong className="text-[#0b3b60]">Enter</strong> Details
              </span>
              <span>
                <strong className="text-[#006c49]">B</strong> +Bill
              </span>
              <span>
                <strong className="text-[#0b3b60]">E</strong> Edit
              </span>
              <span>
                <strong className="text-[#0b3b60]">A</strong> +Batch
              </span>
              <span>
                <strong className="text-[#0b3b60]">F4</strong> Add Stock
              </span>
              <span>
                <strong className="text-[#0b3b60]">F6</strong> Cards/Table
              </span>
            </div>
            <span className="shrink-0 text-on-surface-variant/80">
              <strong className="text-[#0b3b60]">Alt+1/2/3</strong> Views · <strong className="text-[#0b3b60]">Esc / Alt+←</strong> Back
            </span>
          </div>
        )}
      </div>
      </>
      )}

      {/* Embedded Near-Expiry & Stockist Return KPI Strip (Desktop when Expiry filter is selected) */}
      {!isMobileView && expiryFilter !== 'all' && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div className="p-3 rounded-xl bg-surface-container-lowest border border-outline-variant/50">
            <span className="font-mono text-[10px] text-on-surface-variant font-semibold uppercase">
              Matching Batches
            </span>
            <div className="font-mono text-[20px] font-bold text-primary tabular-nums mt-0.5">
              {rows.length} Batches
            </div>
          </div>
          <div className="p-3 rounded-xl bg-error-container/45 border border-error/25">
            <span className="font-mono text-[10px] text-on-error-container font-semibold uppercase">
              Expired Stock Value
            </span>
            <div className="font-mono text-[20px] font-bold text-error tabular-nums mt-0.5">
              {formatINR(expiryStats.expiredVal)}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-tertiary-fixed/50 border border-tertiary-fixed-dim/40">
            <span className="font-mono text-[10px] text-on-tertiary-fixed-variant font-semibold uppercase">
              Near-Expiry (&lt;3 Mo)
            </span>
            <div className="font-mono text-[20px] font-bold text-tertiary tabular-nums mt-0.5">
              {formatINR(expiryStats.windowVal)}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-secondary-container/50 border border-secondary/25">
            <span className="font-mono text-[10px] text-on-secondary-container font-semibold uppercase">
              Debit Notes Raised
            </span>
            <div className="font-mono text-[20px] font-bold text-secondary tabular-nums mt-0.5">
              {formatINR(expiryStats.debitNoteVal)}
            </div>
          </div>
        </div>
      )}

      {/* Stock Cards Grid OR Profit Breakdown View */}
      {stockViewMode === 'profit' ? (
        <div className="flex flex-col gap-3 pb-4">
          {/* Profit Margin Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 font-mono tabular-nums">
            <div className="p-3 rounded-xl bg-surface-container-lowest border border-outline-variant/60">
              <span className="block text-[10px] text-on-surface-variant font-bold uppercase">
                Avg Profit Margin
              </span>
              <div className="text-[20px] font-bold text-primary mt-0.5">
                {profitBreakdownData.avgMarginPct.toFixed(1)}%
              </div>
              <span className="text-[10px] text-on-surface-variant">
                Across {profitBreakdownData.totalBatches} matching batches
              </span>
            </div>

            <button
              type="button"
              onClick={() =>
                setProfitTierFilter((prev) => (prev === 'high' ? 'all' : 'high'))
              }
              className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                profitTierFilter === 'high'
                  ? 'bg-secondary-container/50 border-secondary'
                  : 'bg-secondary-container/20 border-secondary/30 hover:bg-secondary-container/35'
              }`}
            >
              <span className="block text-[10px] text-secondary font-bold uppercase">
                High Return (≥20%)
              </span>
              <div className="text-[20px] font-bold text-secondary mt-0.5">
                {profitBreakdownData.highCount} Batches
              </div>
              <span className="text-[10px] text-on-surface-variant">
                Click to filter high-yield stock
              </span>
            </button>

            <button
              type="button"
              onClick={() =>
                setProfitTierFilter((prev) => (prev === 'minimal' ? 'all' : 'minimal'))
              }
              className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                profitTierFilter === 'minimal'
                  ? 'bg-error-container/50 border-error'
                  : 'bg-tertiary-fixed/35 border-tertiary-fixed-dim/60 hover:bg-tertiary-fixed/55'
              }`}
            >
              <span className="block text-[10px] text-amber-900 font-bold uppercase">
                Minimal Markup (&lt;10%)
              </span>
              <div className="text-[20px] font-bold text-error mt-0.5">
                {profitBreakdownData.minimalCount} Batches
              </div>
              <span className="text-[10px] text-on-surface-variant">
                Low margin / minimal markup alert
              </span>
            </button>

            <div className="p-3 rounded-xl bg-surface-container-lowest border border-outline-variant/60">
              <span className="block text-[10px] text-on-surface-variant font-bold uppercase">
                Est. Stock Profit Potential
              </span>
              <div
                className={`text-[20px] font-bold mt-0.5 ${
                  profitBreakdownData.totalPotentialProfit >= 0 ? 'text-secondary' : 'text-error'
                }`}
              >
                {profitBreakdownData.totalPotentialProfit >= 0 ? '+' : ''}
                {formatINR(profitBreakdownData.totalPotentialProfit)}
              </div>
              <span className="text-[10px] text-on-surface-variant">
                Sell {formatINR(profitBreakdownData.totalSellVal, false)} vs Cost{' '}
                {formatINR(profitBreakdownData.totalCostVal, false)}
              </span>
            </div>
          </div>

          {/* Tier Filter Pills & Sort Controls */}
          <div className="p-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/50 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {[
                { id: 'all' as const, label: `All (${profitBreakdownData.totalBatches})` },
                { id: 'high' as const, label: `High ≥20% (${profitBreakdownData.highCount})` },
                { id: 'standard' as const, label: `Standard 10–20% (${profitBreakdownData.standardCount})` },
                { id: 'minimal' as const, label: `Minimal <10% (${profitBreakdownData.minimalCount})` },
              ].map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setProfitTierFilter(pill.id)}
                  className={`px-3 py-1.5 rounded-lg font-mono text-[11px] font-bold whitespace-nowrap cursor-pointer ${
                    profitTierFilter === pill.id
                      ? pill.id === 'minimal'
                        ? 'bg-error text-on-error'
                        : pill.id === 'high'
                        ? 'bg-secondary text-on-secondary'
                        : 'bg-primary text-on-primary'
                      : 'bg-surface-container-low text-on-surface-variant hover:text-primary'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 font-mono text-[11px] w-full sm:w-auto">
              <span className="text-on-surface-variant font-semibold shrink-0">Sort:</span>
              <select
                value={profitSortBy}
                onChange={(e) =>
                  setProfitSortBy(e.target.value as 'margin-desc' | 'margin-asc' | 'profit-desc')
                }
                className="flex-1 sm:flex-initial h-10 md:h-8 px-2.5 rounded-lg border border-outline-variant bg-surface-container-low text-on-surface font-semibold"
              >
                <option value="margin-desc">Highest Margin % First</option>
                <option value="margin-asc">Lowest Margin % (Minimal Markup)</option>
                <option value="profit-desc">Highest Total Stock Profit ₹</option>
              </select>
            </div>
          </div>

          {/* Batch Profit Breakdown Table */}
          {profitBreakdownData.items.length === 0 ? (
            <div className="p-8 rounded-xl bg-surface-container-lowest border border-outline-variant/60 text-center text-[13px] text-on-surface-variant">
              No batches match the selected Profit Breakdown &amp; Stock filter.
            </div>
          ) : (
            <div className="bg-surface-container-lowest rounded-xl border border-outline-variant/60 overflow-hidden">
              {/* Mobile Margin Cards */}
              <div className="md:hidden divide-y divide-outline-variant/40">
                {profitBreakdownData.items.map((item) => {
                  const barWidth = Math.min(100, Math.max(4, item.marginPct * 2));
                  const isLoss = item.marginPct <= 0;
                  const tierBadge =
                    item.tier === 'high'
                      ? 'bg-secondary-container text-on-secondary-container'
                      : item.tier === 'standard'
                      ? 'bg-primary-fixed text-primary'
                      : isLoss
                      ? 'bg-error text-on-error'
                      : 'bg-tertiary-fixed text-amber-900';
                  const tierLabel =
                    item.tier === 'high'
                      ? 'High Return'
                      : item.tier === 'standard'
                      ? 'Standard'
                      : isLoss
                      ? 'Loss / Cost'
                      : 'Minimal';

                  return (
                    <button
                      key={`m-prof-${item.batch.id}`}
                      type="button"
                      onClick={() => setDetailBatchId(item.batch.id)}
                      className="w-full text-left p-3.5 flex flex-col gap-2 hover:bg-surface-container-low active:bg-surface-container cursor-pointer"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold text-[14px] text-primary truncate">
                            {item.med.name}
                          </div>
                          <div className="font-mono text-[10.5px] text-on-surface-variant">
                            #{item.batch.batchNo} · Exp {item.batch.expiry} · Rack {item.med.rack} ·{' '}
                            {item.batch.stripsInStock}P
                            {item.batch.looseTabsInStock > 0
                              ? `+${item.batch.looseTabsInStock}`
                              : ''}
                          </div>
                        </div>
                        <div className="shrink-0 text-right font-mono tabular-nums">
                          <div
                            className={`text-[15px] font-extrabold ${
                              item.tier === 'high'
                                ? 'text-secondary'
                                : item.tier === 'minimal'
                                ? 'text-error'
                                : 'text-primary'
                            }`}
                          >
                            {item.marginPct.toFixed(1)}%
                          </div>
                          <span
                            className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${tierBadge}`}
                          >
                            {tierLabel}
                          </span>
                        </div>
                      </div>

                      <div className="h-1.5 w-full rounded-full bg-surface-container overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            item.tier === 'high'
                              ? 'bg-secondary'
                              : item.tier === 'minimal'
                              ? 'bg-error'
                              : 'bg-primary'
                          }`}
                          style={{ width: `${barWidth}%` }}
                        />
                      </div>

                      <div className="grid grid-cols-4 gap-1.5 font-mono text-[11px] tabular-nums bg-surface-container-low rounded-lg p-2">
                        <div>
                          <span className="block text-[9px] text-on-surface-variant">Cost</span>
                          <span className="font-semibold">{formatINR(item.costPerPack, false)}</span>
                        </div>
                        <div>
                          <span className="block text-[9px] text-on-surface-variant">Retail</span>
                          <span className="font-bold text-on-surface">{formatINR(item.sellRate, false)}</span>
                        </div>
                        <div>
                          <span className="block text-[9px] text-on-surface-variant">MRP</span>
                          <span>{formatINR(item.batch.mrp, false)}</span>
                        </div>
                        <div className="text-right">
                          <span className="block text-[9px] text-on-surface-variant">Stock Profit</span>
                          <span
                            className={`font-bold ${
                              item.stockPotentialProfit >= 0 ? 'text-secondary' : 'text-error'
                            }`}
                          >
                            {item.stockPotentialProfit >= 0 ? '+' : ''}
                            {formatINR(item.stockPotentialProfit, false)}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-primary text-on-primary font-mono text-[11px]">
                      <th className="py-2.5 px-3">Medicine / Batch</th>
                      <th className="py-2.5 px-3 text-right">Stock</th>
                      <th className="py-2.5 px-3 text-right">Net Cost</th>
                      <th className="py-2.5 px-3 text-right">Retail Rate</th>
                      <th className="py-2.5 px-3 text-right">MRP</th>
                      <th className="py-2.5 px-3 text-right">Profit / Pack</th>
                      <th className="py-2.5 px-3 text-right">Stock Profit</th>
                      <th className="py-2.5 px-3">Profit Margin %</th>
                    </tr>
                  </thead>
                  <tbody ref={profitTableBodyRef} className="divide-y divide-outline-variant/40 text-[12px] tabular-nums">
                    {profitBreakdownData.items.map((item, idx) => {
                      const barWidth = Math.min(100, Math.max(4, item.marginPct * 2));
                      const isLoss = item.marginPct <= 0;
                      const tierBadge =
                        item.tier === 'high'
                          ? 'bg-secondary-container text-on-secondary-container'
                          : item.tier === 'standard'
                          ? 'bg-primary-fixed text-primary'
                          : isLoss
                          ? 'bg-error text-on-error'
                          : 'bg-tertiary-fixed text-amber-900';
                      const tierLabel =
                        item.tier === 'high'
                          ? 'High Return'
                          : item.tier === 'standard'
                          ? 'Standard'
                          : isLoss
                          ? 'Loss / At Cost'
                          : 'Minimal Markup';
                      const canBill =
                        (item.batch.stripsInStock > 0 || item.batch.looseTabsInStock > 0) &&
                        getExpirySeverity(item.batch.expiryDate) !== 'expired' &&
                        item.batch.status !== 'returned' &&
                        item.batch.status !== 'quarantined';

                      return (
                        <tr
                          key={item.batch.id}
                          tabIndex={0}
                          data-profit-row-index={idx}
                          onClick={() => openDetailModal(item.batch.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'ArrowDown') {
                              e.preventDefault();
                              const next = profitTableBodyRef.current?.querySelector<HTMLElement>(
                                `[data-profit-row-index="${idx + 1}"]`
                              );
                              focusAndScrollElement(next);
                              return;
                            }
                            if (e.key === 'ArrowUp') {
                              e.preventDefault();
                              if (idx === 0) {
                                focusAndScrollElement(searchInputRef.current, true);
                              } else {
                                const prev = profitTableBodyRef.current?.querySelector<HTMLElement>(
                                  `[data-profit-row-index="${idx - 1}"]`
                                );
                                focusAndScrollElement(prev);
                              }
                              return;
                            }
                            if (e.key === 'Home') {
                              e.preventDefault();
                              const first = profitTableBodyRef.current?.querySelector<HTMLElement>(
                                '[data-profit-row-index="0"]'
                              );
                              focusAndScrollElement(first);
                              return;
                            }
                            if (e.key === 'End') {
                              e.preventDefault();
                              const last = profitTableBodyRef.current?.querySelector<HTMLElement>(
                                `[data-profit-row-index="${profitBreakdownData.items.length - 1}"]`
                              );
                              focusAndScrollElement(last);
                              return;
                            }
                            handleStockItemHotkey(e, item.med, item.batch, canBill);
                          }}
                          className="hover:bg-surface-container-low focus:bg-primary-fixed/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0b3b60] cursor-pointer transition-colors"
                        >
                          <td className="py-2.5 px-3">
                            <div className="font-bold text-primary">{item.med.name}</div>
                            <div className="font-mono text-[10px] text-on-surface-variant">
                              Batch #{item.batch.batchNo} · Exp {item.batch.expiry} · Rack{' '}
                              {item.med.rack}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-right font-semibold whitespace-nowrap">
                            {item.batch.stripsInStock}P
                            {item.batch.looseTabsInStock > 0
                              ? `+${item.batch.looseTabsInStock}`
                              : ''}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-right text-on-surface-variant whitespace-nowrap">
                            {formatINR(item.costPerPack)}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-right font-bold text-on-surface whitespace-nowrap">
                            {formatINR(item.sellRate)}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-right text-on-surface-variant whitespace-nowrap">
                            {formatINR(item.batch.mrp)}
                          </td>
                          <td
                            className={`py-2.5 px-3 font-mono text-right font-bold whitespace-nowrap ${
                              item.profitPerPack > 0 ? 'text-secondary' : 'text-error'
                            }`}
                          >
                            {item.profitPerPack >= 0 ? '+' : ''}
                            {formatINR(item.profitPerPack)}
                          </td>
                          <td
                            className={`py-2.5 px-3 font-mono text-right font-bold whitespace-nowrap ${
                              item.stockPotentialProfit >= 0 ? 'text-primary' : 'text-error'
                            }`}
                          >
                            {item.stockPotentialProfit >= 0 ? '+' : ''}
                            {formatINR(item.stockPotentialProfit)}
                          </td>
                          <td className="py-2.5 px-3 min-w-[170px]">
                            <div className="flex items-center justify-between gap-2 font-mono">
                              <span
                                className={`text-[13px] font-extrabold ${
                                  item.tier === 'high'
                                    ? 'text-secondary'
                                    : item.tier === 'minimal'
                                    ? 'text-error'
                                    : 'text-primary'
                                }`}
                              >
                                {item.marginPct.toFixed(1)}%
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${tierBadge}`}
                              >
                                {tierLabel}
                              </span>
                            </div>
                            <div className="mt-1 h-1.5 w-full rounded-full bg-surface-container overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  item.tier === 'high'
                                    ? 'bg-secondary'
                                    : item.tier === 'minimal'
                                    ? 'bg-error'
                                    : 'bg-primary'
                                }`}
                                style={{ width: `${barWidth}%` }}
                              />
                            </div>
                            <div className="font-mono text-[9px] text-on-surface-variant mt-0.5">
                              Markup over cost: {item.markupPct.toFixed(1)}%
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : stockViewMode === 'shortbook' ? (
        <div className="flex flex-col gap-3 pb-6">
          {/* Shortbook Summary KPIs + Supplier PO Filter */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 font-mono tabular-nums">
            <div className="p-3 rounded-xl bg-red-50 border border-red-200">
              <span className="block text-[10px] font-bold uppercase text-red-800">
                Out of Stock (0)
              </span>
              <strong className="text-[20px] text-red-700 mt-0.5 block">
                {shortbookData.outOfStockCount} Items
              </strong>
              <span className="text-[10px] text-red-800">Immediate reorder needed</span>
            </div>

            <div className="p-3 rounded-xl bg-tertiary-fixed/40 border border-tertiary-fixed-dim">
              <span className="block text-[10px] font-bold uppercase text-amber-900">
                Below Min Level
              </span>
              <strong className="text-[20px] text-primary mt-0.5 block">
                {shortbookData.totalShortCount} Items
              </strong>
              <span className="text-[10px] text-on-surface-variant">Auto-shortlisted by min qty</span>
            </div>

            <div className="p-3 rounded-xl bg-surface-container-lowest border border-outline-variant/60">
              <span className="block text-[10px] font-bold uppercase text-on-surface-variant">
                Distributor Filter
              </span>
              <select
                value={poSupplierFilter}
                onChange={(e) => setPoSupplierFilter(e.target.value)}
                className="mt-1 w-full h-10 md:h-8 px-2 rounded border border-outline-variant bg-surface-container-low text-[11px] font-bold text-primary"
              >
                <option value="all">All Distributors ({shortbookData.suppliers.length})</option>
                {shortbookData.suppliers.map((sup) => (
                  <option key={sup} value={sup}>
                    {sup}
                  </option>
                ))}
              </select>
            </div>

            <div className="p-3 rounded-xl bg-surface-container-lowest border border-outline-variant/60 flex flex-col justify-between gap-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase text-on-surface-variant">
                  View Mode
                </span>
                <button
                  type="button"
                  onClick={() => setShortbookShowAll((v) => !v)}
                  className="text-[10px] font-bold text-secondary underline cursor-pointer"
                >
                  {shortbookShowAll ? 'Only Short Items' : 'Show All Medicines'}
                </button>
              </div>
              {(() => {
                const chosen = shortbookData.visible.filter((e) =>
                  poSelectedMeds[e.med.id] ?? e.isShort
                );
                const estTotal = round2(
                  chosen.reduce((s, e) => s + e.orderQty * e.estPtr, 0)
                );
                const targetSup =
                  poSupplierFilter !== 'all'
                    ? poSupplierFilter
                    : chosen[0]?.supplierName ?? 'Wholesale Stockist';
                return (
                  <button
                    type="button"
                    disabled={chosen.length === 0 || !onCreatePurchaseOrder}
                    onClick={() => {
                      if (!onCreatePurchaseOrder || chosen.length === 0) return;
                      const poItems: PurchaseOrderItem[] = chosen.map((e) => ({
                        medicineId: e.med.id,
                        medicineName: e.med.name,
                        salt: e.med.salt,
                        packUnit: e.med.packUnit,
                        currentPacks: e.currentPacks,
                        minStock: e.minStock,
                        orderPacks: e.orderQty,
                        estPtr: e.estPtr,
                        estAmount: round2(e.orderQty * e.estPtr),
                      }));
                      onCreatePurchaseOrder(targetSup, poItems);
                    }}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg bg-secondary text-on-secondary font-bold text-[11px] flex items-center justify-center gap-1 disabled:opacity-45 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px]">send</span>
                    <span>
                      Generate PO ({chosen.length} · {formatINR(estTotal, false)})
                    </span>
                  </button>
                );
              })()}
            </div>
          </div>

          {/* Shortbook Items Table */}
          {shortbookData.visible.length === 0 ? (
            <div className="p-8 rounded-xl bg-surface-container-lowest border border-outline-variant/60 text-center text-[13px] text-on-surface-variant">
              All medicines are above their Min Stock level! Click &quot;Show All Medicines&quot; above to adjust reorder thresholds.
            </div>
          ) : (
            <div className="bg-surface-container-lowest rounded-xl border border-outline-variant/60 overflow-hidden">
              {/* Mobile Shortbook Cards */}
              <div className="md:hidden divide-y divide-outline-variant/40 font-mono text-[12px] tabular-nums">
                {shortbookData.visible.map((row) => {
                  const checked = poSelectedMeds[row.med.id] ?? row.isShort;
                  return (
                    <div key={`m-sb-${row.med.id}`} className="p-3.5 flex flex-col gap-2.5">
                      <div className="flex items-start justify-between gap-2.5">
                        <label className="flex items-start gap-2.5 min-w-0 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setPoSelectedMeds((prev) => ({
                                ...prev,
                                [row.med.id]: e.target.checked,
                              }))
                            }
                            className="w-5 h-5 mt-0.5 accent-secondary cursor-pointer shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="font-sans font-bold text-[14px] text-primary leading-snug">
                              {row.med.name}
                            </div>
                            <div className="text-[10.5px] text-on-surface-variant truncate">
                              {row.med.salt} · Rack {row.med.rack}
                            </div>
                            <div className="text-[10.5px] text-primary/80 mt-0.5 truncate">
                              {row.supplierName}
                            </div>
                          </div>
                        </label>
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-bold shrink-0 ${
                            row.isOut
                              ? 'bg-red-600 text-white'
                              : row.isShort
                              ? 'bg-tertiary-fixed text-amber-900'
                              : 'bg-emerald-100 text-emerald-900'
                          }`}
                        >
                          {row.currentPacks}P
                        </span>
                      </div>

                      <div className="grid grid-cols-3 gap-2 items-end pt-1">
                        <div>
                          <label className="block text-[9.5px] text-on-surface-variant mb-1">
                            Min Level
                          </label>
                          <input
                            type="number"
                            min={1}
                            value={row.minStock}
                            onChange={(e) => {
                              const val = Math.max(1, parseInt(e.target.value, 10) || 1);
                              onUpdateMinStock?.(row.med.id, val);
                            }}
                            className="w-full h-10 px-2 rounded-lg border border-outline-variant bg-surface-container-low text-center font-bold"
                          />
                        </div>
                        <div>
                          <label className="block text-[9.5px] text-primary font-bold mb-1">
                            Order Qty
                          </label>
                          <input
                            type="number"
                            min={1}
                            value={row.orderQty}
                            onChange={(e) => {
                              const val = Math.max(1, parseInt(e.target.value, 10) || 1);
                              setPoOrderQtys((prev) => ({
                                ...prev,
                                [row.med.id]: val,
                              }));
                            }}
                            className="w-full h-10 px-2 rounded-lg border border-primary/50 bg-surface-container-lowest text-center font-bold text-primary"
                          />
                        </div>
                        <div className="text-right pb-1">
                          <span className="block text-[9.5px] text-on-surface-variant">Est. PTR</span>
                          <strong className="text-[14px] text-secondary">
                            {formatINR(round2(row.orderQty * row.estPtr))}
                          </strong>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse font-mono text-[12px] tabular-nums">
                  <thead>
                    <tr className="bg-primary text-on-primary text-[11px]">
                      <th className="py-2.5 px-3">Pick</th>
                      <th className="py-2.5 px-3">Medicine &amp; Salt</th>
                      <th className="py-2.5 px-3">Distributor</th>
                      <th className="py-2.5 px-3 text-right">Stock</th>
                      <th className="py-2.5 px-3 text-right">Min Level</th>
                      <th className="py-2.5 px-3 text-right">Order Qty</th>
                      <th className="py-2.5 px-3 text-right">Est. PTR Val</th>
                    </tr>
                  </thead>
                  <tbody ref={shortbookTableBodyRef} className="divide-y divide-outline-variant/40">
                    {shortbookData.visible.map((row, idx) => {
                      const checked = poSelectedMeds[row.med.id] ?? row.isShort;
                      const handleSbCellKeyDown = (
                        e: React.KeyboardEvent<HTMLInputElement>,
                        col: 'check' | 'min' | 'qty'
                      ) => {
                        const cols: Array<'check' | 'min' | 'qty'> = ['check', 'min', 'qty'];
                        const cIdx = cols.indexOf(col);
                        const body = shortbookTableBodyRef.current;
                        if (!body) return;

                        if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          const next = body.querySelector<HTMLElement>(
                            `[data-sb-row="${idx + 1}"][data-sb-col="${col}"]`
                          );
                          focusAndScrollElement(next, true);
                        } else if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          if (idx === 0) {
                            focusAndScrollElement(searchInputRef.current, true);
                          } else {
                            const prev = body.querySelector<HTMLElement>(
                              `[data-sb-row="${idx - 1}"][data-sb-col="${col}"]`
                            );
                            focusAndScrollElement(prev, true);
                          }
                        } else if (e.key === 'ArrowRight' && col === 'check') {
                          e.preventDefault();
                          const next = body.querySelector<HTMLElement>(
                            `[data-sb-row="${idx}"][data-sb-col="min"]`
                          );
                          focusAndScrollElement(next, true);
                        } else if (e.key === 'ArrowLeft' && col !== 'check') {
                          const input = e.currentTarget;
                          if (input.selectionStart === 0 && input.selectionEnd === 0) {
                            e.preventDefault();
                            const prevCol = cols[Math.max(0, cIdx - 1)];
                            const prev = body.querySelector<HTMLElement>(
                              `[data-sb-row="${idx}"][data-sb-col="${prevCol}"]`
                            );
                            focusAndScrollElement(prev, true);
                          }
                        } else if (e.key === 'Enter') {
                          e.preventDefault();
                          if (cIdx < cols.length - 1) {
                            const nextCol = cols[cIdx + 1];
                            const next = body.querySelector<HTMLElement>(
                              `[data-sb-row="${idx}"][data-sb-col="${nextCol}"]`
                            );
                            focusAndScrollElement(next, true);
                          } else {
                            const nextRow = body.querySelector<HTMLElement>(
                              `[data-sb-row="${idx + 1}"][data-sb-col="check"]`
                            );
                            focusAndScrollElement(nextRow, true);
                          }
                        }
                      };
                      return (
                        <tr key={row.med.id} className="hover:bg-surface-container-low focus-within:bg-primary-fixed/15">
                          <td className="py-2 px-3">
                            <input
                              type="checkbox"
                              data-sb-row={idx}
                              data-sb-col="check"
                              checked={checked}
                              onKeyDown={(e) => handleSbCellKeyDown(e, 'check')}
                              onChange={(e) =>
                                setPoSelectedMeds((prev) => ({
                                  ...prev,
                                  [row.med.id]: e.target.checked,
                                }))
                              }
                              className="w-4 h-4 accent-secondary cursor-pointer"
                            />
                          </td>
                          <td className="py-2 px-3">
                            <div className="font-sans font-bold text-primary">
                              {row.med.name}
                            </div>
                            <div className="text-[10px] text-on-surface-variant">
                              {row.med.salt} · Rack {row.med.rack}
                            </div>
                          </td>
                          <td className="py-2 px-3 text-[11px] text-on-surface-variant">
                            {row.supplierName}
                          </td>
                          <td className="py-2 px-3 text-right font-bold">
                            <span
                              className={`px-2 py-0.5 rounded text-[11px] ${
                                row.isOut
                                  ? 'bg-red-600 text-white'
                                  : row.isShort
                                  ? 'bg-tertiary-fixed text-amber-900'
                                  : 'bg-emerald-100 text-emerald-900'
                              }`}
                            >
                              {row.currentPacks}P
                            </span>
                          </td>
                          <td className="py-2 px-3 text-right">
                            <input
                              type="text"
                              inputMode="numeric"
                              data-sb-row={idx}
                              data-sb-col="min"
                              value={row.minStock}
                              onKeyDown={(e) => handleSbCellKeyDown(e, 'min')}
                              onChange={(e) => {
                                const digits = e.target.value.replace(/\D/g, '');
                                const val = Math.max(1, parseInt(digits || '1', 10) || 1);
                                onUpdateMinStock?.(row.med.id, val);
                              }}
                              className="w-16 h-8 px-2 rounded border border-outline-variant bg-surface-container-low text-right font-bold focus:border-primary focus:outline-none"
                            />
                          </td>
                          <td className="py-2 px-3 text-right">
                            <input
                              type="text"
                              inputMode="numeric"
                              data-sb-row={idx}
                              data-sb-col="qty"
                              value={row.orderQty}
                              onKeyDown={(e) => handleSbCellKeyDown(e, 'qty')}
                              onChange={(e) => {
                                const digits = e.target.value.replace(/\D/g, '');
                                const val = Math.max(1, parseInt(digits || '1', 10) || 1);
                                setPoOrderQtys((prev) => ({
                                  ...prev,
                                  [row.med.id]: val,
                                }));
                              }}
                              className="w-16 h-8 px-2 rounded border border-primary/50 bg-surface-container-lowest text-right font-bold text-primary focus:border-primary focus:outline-none"
                            />
                          </td>
                          <td className="py-2 px-3 text-right font-bold text-secondary">
                            {formatINR(round2(row.orderQty * row.estPtr))}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Generated Purchase Orders History */}
          {purchaseOrders.length > 0 && (
            <div className="flex flex-col gap-2">
              <div className="font-mono text-[12px] font-bold text-primary">
                Generated Purchase Orders ({purchaseOrders.length})
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {[...purchaseOrders].reverse().map((po) => {
                  const poWaText = [
                    `*Purchase Order ${po.poNo} - ${storeName}*`,
                    `${storeAddress} · Mob. ${storePhone}`,
                    `To: ${po.supplierName} (${po.dateStr})`,
                    ``,
                    ...po.items.map(
                      (it, idx) => `${idx + 1}. ${it.medicineName} — ${it.orderPacks} Packs`
                    ),
                    ``,
                    `Est. Order Value: Rs.${po.estTotal.toFixed(2)}`,
                    `Please confirm availability & dispatch.`,
                  ].join('\n');

                  return (
                    <div
                      key={po.id}
                      className="p-3.5 rounded-xl bg-surface-container-lowest border border-outline-variant/60 flex flex-col gap-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-mono text-[14px] font-extrabold text-primary">
                            {po.poNo} · {po.supplierName}
                          </div>
                          <div className="font-mono text-[10px] text-on-surface-variant">
                            {po.dateStr} · {po.items.length} Items
                          </div>
                        </div>
                        <strong className="font-mono text-[14px] text-secondary tabular-nums">
                          {formatINR(po.estTotal)}
                        </strong>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {po.items.map((it) => (
                          <span
                            key={it.medicineId}
                            className="px-2 py-0.5 rounded bg-surface-container-low border border-outline-variant/40 font-mono text-[10px]"
                          >
                            {it.medicineName} × {it.orderPacks}P
                          </span>
                        ))}
                      </div>
                      <div className="flex justify-end">
                        <a
                          href={`https://wa.me/?text=${encodeURIComponent(poWaText)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-1.5 rounded-lg bg-secondary text-on-secondary font-mono text-[11px] font-bold flex items-center gap-1"
                        >
                          <span className="material-symbols-outlined text-[15px]">chat</span>
                          <span>Send PO on WhatsApp</span>
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="pb-4">
          {groupedRows.length === 0 ? (
            <div className="p-6 sm:p-8 rounded-xl bg-surface-container-lowest border border-outline-variant/60 flex flex-col items-center gap-3">
              <div className="text-[13px] text-on-surface-variant text-center">
                No active batches match the current filter.
              </div>
              {stockSearchBatchHistory.length > 0 && (
                <div className="w-full max-w-2xl text-left rounded-xl border border-emerald-300 bg-emerald-50/70 p-3 flex flex-col gap-2">
                  <div className="flex items-center gap-1.5 font-mono text-[11px] font-bold text-[#006c49] uppercase">
                    <span className="material-symbols-outlined text-[16px]">history</span>
                    <span>Batch Rate History Found ({stockSearchBatchHistory.length})</span>
                  </div>
                  <div className="divide-y divide-emerald-200/80">
                    {stockSearchBatchHistory.map((rec) => (
                      <div
                        key={`${rec.batchNo}-${rec.medicineName}`}
                        className="py-2 flex flex-wrap items-center justify-between gap-2 text-[12px]"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-primary truncate">
                            {rec.medicineName}{' '}
                            <span className="font-mono text-[11px] text-secondary">
                              #{rec.batchNo}
                            </span>
                          </div>
                          <div className="font-mono text-[10.5px] text-on-surface-variant tabular-nums">
                            {rec.manufacturer} · {rec.salt} · Exp {rec.expiry} · Supplier:{' '}
                            {rec.supplierName}
                          </div>
                          <div className="font-mono text-[11px] font-bold text-on-surface mt-0.5 tabular-nums">
                            PTR {formatINR(rec.ptr)} · Net {formatINR(rec.netRate)} · MRP{' '}
                            {formatINR(rec.mrp)} · Retail {formatINR(rec.baseRate)} · Whl{' '}
                            {formatINR(rec.doctorRate)}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            captureReturnFocus();
                            applyBatchMemoryToInward(rec);
                            setShowInwardModal(true);
                          }}
                          className="h-8 px-3 rounded-lg bg-[#006c49] text-white font-mono text-[11px] font-bold cursor-pointer shrink-0"
                        >
                          + Re-Stock Batch
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {(search || filter !== 'all' || rackFilter !== 'all' || expiryFilter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setFilter('all');
                    setRackFilter('all');
                    setExpiryFilter('all');
                    setStockSortBy('default');
                  }}
                  className="px-3.5 py-1.5 rounded-lg bg-[#0b3b60] text-white font-mono text-[11px] font-bold cursor-pointer"
                >
                  Reset Filters
                </button>
              )}
            </div>
          ) : !isMobileView && catalogLayout === 'table' ? (
            /* High-Density MargBooks Stock Register Table */
            <div className="bg-surface-container-lowest rounded-xl border border-outline-variant/60 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse font-mono text-[12px] tabular-nums">
                  <thead>
                    <tr className="bg-[#0b3b60] text-white text-[10.5px] uppercase tracking-wider">
                      <th className="py-2.5 px-3 font-semibold">#</th>
                      <th className="py-2.5 px-3 font-semibold">Medicine &amp; Salt</th>
                      <th className="py-2.5 px-3 font-semibold">Rack</th>
                      <th className="py-2.5 px-3 font-semibold">Expiry</th>
                      <th className="py-2.5 px-3 text-right font-semibold">Stock</th>
                      <th className="py-2.5 px-3 text-right font-semibold">PTR / Net</th>
                      <th className="py-2.5 px-3 text-right font-semibold">MRP / Retail</th>
                      <th className="py-2.5 px-3 text-right font-semibold">Value (PTR)</th>
                      <th className="py-2.5 px-3 text-right font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody ref={stockTableBodyRef} className="divide-y divide-outline-variant/40">
                    {groupedRows.map((group, idx) => {
                      const {
                        med,
                        entries,
                        primary,
                        totalPacks,
                        totalLoose,
                        totalPtrValue,
                        anyInStock,
                        primaryMargin,
                      } = group;
                      const { batch, days } = primary;
                      const expSev = getExpirySeverity(batch.expiryDate);
                      const netRate = getEffectiveNetRate(batch, med);
                      const isReturnedOrQuarantined =
                        batch.status === 'returned' || batch.status === 'quarantined';
                      const canBill = anyInStock && expSev !== 'expired' && !isReturnedOrQuarantined;

                      return (
                        <tr
                          key={group.key}
                          tabIndex={0}
                          data-stock-row-index={idx}
                          onClick={() => openDetailModal(batch.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'ArrowDown') {
                              e.preventDefault();
                              const next = stockTableBodyRef.current?.querySelector<HTMLElement>(
                                `[data-stock-row-index="${idx + 1}"]`
                              );
                              focusAndScrollElement(next);
                              return;
                            }
                            if (e.key === 'ArrowUp') {
                              e.preventDefault();
                              if (idx === 0) {
                                focusAndScrollElement(searchInputRef.current, true);
                              } else {
                                const prev = stockTableBodyRef.current?.querySelector<HTMLElement>(
                                  `[data-stock-row-index="${idx - 1}"]`
                                );
                                focusAndScrollElement(prev);
                              }
                              return;
                            }
                            if (e.key === 'Home') {
                              e.preventDefault();
                              const first = stockTableBodyRef.current?.querySelector<HTMLElement>(
                                '[data-stock-row-index="0"]'
                              );
                              focusAndScrollElement(first);
                              return;
                            }
                            if (e.key === 'End') {
                              e.preventDefault();
                              const last = stockTableBodyRef.current?.querySelector<HTMLElement>(
                                `[data-stock-row-index="${groupedRows.length - 1}"]`
                              );
                              focusAndScrollElement(last);
                              return;
                            }
                            handleStockItemHotkey(e, med, batch, canBill);
                          }}
                          className="hover:bg-primary-fixed/15 focus:bg-primary-fixed/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0b3b60] cursor-pointer transition-colors"
                        >
                          <td className="py-2 px-3 text-on-surface-variant text-[11px]">
                            {idx + 1}
                          </td>
                          <td className="py-2 px-3 max-w-[260px]">
                            <div className="font-sans font-extrabold text-[15px] text-[#0b3b60] truncate">
                              {med.name}
                            </div>
                            <div
                              className={`text-[11px] truncate ${
                                searchMode === 'salt'
                                  ? 'text-[#006c49] font-bold'
                                  : isMissingOrPlaceholderSalt(med.name, med.salt)
                                  ? 'text-amber-700'
                                  : 'text-on-surface-variant'
                              }`}
                            >
                              {med.salt}
                            </div>
                          </td>
                          <td className="py-2 px-3 text-[11.5px] font-semibold text-primary whitespace-nowrap">
                            {med.rack || '—'}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            <div
                              className={`text-[12px] font-semibold ${
                                expSev === 'expired'
                                  ? 'text-red-700 font-bold'
                                  : days <= 90
                                  ? 'text-amber-800 font-bold'
                                  : 'text-on-surface-variant'
                              }`}
                            >
                              Exp {batch.expiry}
                            </div>
                          </td>
                          <td className="py-2 px-3 text-right whitespace-nowrap">
                            <span
                              className={`font-bold ${
                                !anyInStock
                                  ? 'text-red-600'
                                  : totalPacks < 10
                                  ? 'text-amber-800'
                                  : 'text-[#006c49]'
                              }`}
                            >
                              {totalPacks}P{totalLoose > 0 ? `+${totalLoose}` : ''}
                            </span>
                            <div className="text-[10px] text-on-surface-variant">
                              {primaryMargin.toFixed(1)}% margin
                            </div>
                          </td>
                          <td className="py-2 px-3 text-right whitespace-nowrap">
                            <div className="text-on-surface">{formatINR(batch.ptr)}</div>
                            <div className="text-[10px] text-on-surface-variant">
                              Net {formatINR(netRate)}
                            </div>
                          </td>
                          <td className="py-2 px-3 text-right whitespace-nowrap">
                            <div className="text-on-surface text-[11.5px]">MRP {formatINR(batch.mrp)}</div>
                            <div className="inline-block mt-1 px-2.5 py-0.5 rounded-md bg-[#DCFCE7] border border-emerald-300 font-extrabold text-[14px] text-[#14532D] tabular-nums">
                              Ret {formatINR(batch.baseRate)}
                            </div>
                          </td>
                          <td className="py-2 px-3 text-right font-bold text-[#0b3b60] whitespace-nowrap">
                            {formatINR(totalPtrValue)}
                          </td>
                          <td className="py-2 px-3 text-right whitespace-nowrap">
                            <button
                              type="button"
                              disabled={!canBill}
                              onClick={(e) => {
                                e.stopPropagation();
                                onAddToBill(med.id, batch.id);
                              }}
                              className="h-7 px-2.5 rounded-md bg-secondary text-on-secondary text-[11px] font-bold hover:brightness-110 disabled:opacity-35 cursor-pointer"
                            >
                              + Bill
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : isMobileView ? (
            /* Clean Stitch Mobile Batch / Medicine Cards */
            <section aria-label="Medicine stock list" className="flex flex-col gap-3">
              {visibleGroupedRows.map((group) => {
                const { med, primary, totalPacks, totalLoose, anyInStock } = group;
                const { batch, days } = primary;
                const expSev = getExpirySeverity(batch.expiryDate);
                const isReturnedOrQuarantined =
                  batch.status === 'returned' || batch.status === 'quarantined';
                const canBill = anyInStock && expSev !== 'expired' && !isReturnedOrQuarantined;
                const isLow = anyInStock && totalPacks < 10;
                const isNearExpiry = expSev !== 'expired' && days <= 90;

                const statusBadge = !anyInStock
                  ? { label: 'Out of Stock', cls: 'bg-[#FFDAD6] text-[#93000A]' }
                  : expSev === 'expired'
                  ? { label: 'Expired', cls: 'bg-[#FFDAD6] text-[#93000A]' }
                  : batch.status === 'clearance'
                  ? { label: 'Clearance', cls: 'bg-[#FEF3C7] text-[#78350F]' }
                  : isNearExpiry
                  ? { label: 'Exp < 90d', cls: 'bg-[#FEF3C7] text-[#78350F]' }
                  : isLow
                  ? { label: 'Low Stock', cls: 'bg-[#FFDAD6] text-[#93000A]' }
                  : { label: 'In Stock', cls: 'bg-[#DCFCE7] text-[#14532D]' };

                const scheduleLabel =
                  med.schedule === 'H1'
                    ? 'Sch H1'
                    : med.schedule === 'X'
                    ? 'Sch X'
                    : med.schedule === 'H'
                    ? 'Sch H'
                    : null;

                return (
                  <article
                    key={group.key}
                    onClick={() => openDetailModal(batch.id)}
                    className="cv-card bg-white border border-[#BCC9C7] rounded-xl p-4 flex flex-col gap-3 cursor-pointer active:bg-[#F0F5F3]"
                  >
                    <header className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="font-['Ubuntu',sans-serif] text-[18px] leading-[24px] font-extrabold text-[#0b3b60]">
                            {med.name}
                          </h3>
                          {scheduleLabel && (
                            <span className="px-2 py-0.5 rounded-full bg-[#FFDAD6] text-[#93000A] text-[11px] font-semibold whitespace-nowrap">
                              {scheduleLabel}
                            </span>
                          )}
                        </div>
                        <p
                          className={`text-[12.5px] leading-[17px] mt-0.5 line-clamp-1 ${
                            searchMode === 'salt'
                              ? 'text-[#006763] font-semibold'
                              : 'text-[#3D4948]'
                          }`}
                        >
                          {med.salt} · {med.manufacturer}
                        </p>
                      </div>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11.5px] font-semibold whitespace-nowrap shrink-0 ${statusBadge.cls}`}
                      >
                        {statusBadge.label}
                      </span>
                    </header>

                    <div className="grid grid-cols-3 gap-2 p-2.5 rounded-lg bg-[#F0F5F3]">
                      <div className="min-w-0">
                        <p className="text-[11px] text-[#3D4948]">Expiry</p>
                        <p
                          className={`font-mono text-[13px] font-semibold tabular-nums truncate ${
                            expSev === 'expired'
                              ? 'text-[#BA1A1A]'
                              : isNearExpiry
                              ? 'text-[#B45309]'
                              : 'text-[#171D1C]'
                          }`}
                        >
                          {batch.expiry}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-[#3D4948]">Rack</p>
                        <p className="font-mono text-[12.5px] font-semibold text-[#171D1C]">
                          {med.rack || '—'}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-[11px] text-[#3D4948]">Available</p>
                        <p
                          className={`text-[13.5px] font-bold tabular-nums ${
                            !anyInStock || isLow ? 'text-[#BA1A1A]' : 'text-[#171D1C]'
                          }`}
                        >
                          {totalPacks} {totalPacks === 1 ? 'Strip' : 'Strips'}
                          {totalLoose > 0 ? ` · ${totalLoose} ${med.packUnit}` : ''}
                        </p>
                      </div>
                    </div>

                    <footer className="flex items-center justify-between gap-2 text-[12px]">
                      <div className="flex items-center gap-2 flex-wrap min-w-0">
                        <span className="inline-flex items-center px-3 py-1 rounded-md bg-[#DCFCE7] border border-emerald-300 text-[#14532D] font-mono text-[15px] font-extrabold tabular-nums">
                          Ret {formatINR(batch.baseRate)}
                        </span>
                        <span className="text-[#3D4948] text-[12.5px] tabular-nums">
                          MRP {formatINR(batch.mrp)}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {isNearExpiry && batch.status === 'active' ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onMarkBatchStatus(batch.id, 'clearance');
                            }}
                            className="min-h-[34px] px-2.5 rounded-lg bg-[#FEF3C7] text-[#78350F] font-semibold text-[12px] cursor-pointer whitespace-nowrap"
                          >
                            Clearance
                          </button>
                        ) : isLow || !anyInStock ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setStockViewMode('shortbook');
                            }}
                            className="min-h-[34px] px-2.5 rounded-lg bg-[#006763] text-white font-semibold text-[12px] cursor-pointer whitespace-nowrap"
                          >
                            Reorder
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              captureReturnFocus();
                              openEditModal(med, batch);
                            }}
                            className="min-h-[34px] px-2.5 rounded-lg bg-[#F0F5F3] text-[#171D1C] font-semibold text-[12px] cursor-pointer whitespace-nowrap"
                          >
                            Edit
                          </button>
                        )}
                        {canBill && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onAddToBill(med.id, batch.id);
                            }}
                            className="min-h-[34px] px-2.5 rounded-lg bg-[#006763]/12 text-[#006763] font-semibold text-[12px] cursor-pointer whitespace-nowrap"
                          >
                            + Bill
                          </button>
                        )}
                      </div>
                    </footer>
                  </article>
                );
              })}
            </section>
          ) : (
            /* Clean Flat Stock Cards (Desktop) */
            <div ref={stockCardsGridRef} className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
              {visibleGroupedRows.map((group, idx) => {
                const { med, primary, totalPacks, totalLoose, anyInStock } = group;
                const { batch, days } = primary;
                const expSev = getExpirySeverity(batch.expiryDate);
                const profitability = getBatchProfitability(batch);
                const isReturnedOrQuarantined =
                  batch.status === 'returned' || batch.status === 'quarantined';
                const canBill = anyInStock && expSev !== 'expired' && !isReturnedOrQuarantined;

                return (
                  <div
                    key={group.key}
                    role="button"
                    tabIndex={0}
                    data-stock-card-index={idx}
                    onClick={() => openDetailModal(batch.id)}
                    onKeyDown={(e) => {
                      const cols = getVisibleGridColumns(stockCardsGridRef.current);
                      if (e.key === 'ArrowRight') {
                        e.preventDefault();
                        const next = stockCardsGridRef.current?.querySelector<HTMLElement>(
                          `[data-stock-card-index="${idx + 1}"]`
                        );
                        focusAndScrollElement(next);
                        return;
                      }
                      if (e.key === 'ArrowLeft') {
                        e.preventDefault();
                        if (idx === 0) {
                          focusAndScrollElement(searchInputRef.current, true);
                        } else {
                          const prev = stockCardsGridRef.current?.querySelector<HTMLElement>(
                            `[data-stock-card-index="${idx - 1}"]`
                          );
                          focusAndScrollElement(prev);
                        }
                        return;
                      }
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        const targetIdx = Math.min(groupedRows.length - 1, idx + cols);
                        const next = stockCardsGridRef.current?.querySelector<HTMLElement>(
                          `[data-stock-card-index="${targetIdx}"]`
                        );
                        focusAndScrollElement(next);
                        return;
                      }
                      if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        if (idx < cols) {
                          focusAndScrollElement(searchInputRef.current, true);
                        } else {
                          const prev = stockCardsGridRef.current?.querySelector<HTMLElement>(
                            `[data-stock-card-index="${idx - cols}"]`
                          );
                          focusAndScrollElement(prev);
                        }
                        return;
                      }
                      if (e.key === 'Home') {
                        e.preventDefault();
                        const first = stockCardsGridRef.current?.querySelector<HTMLElement>(
                          '[data-stock-card-index="0"]'
                        );
                        focusAndScrollElement(first);
                        return;
                      }
                      if (e.key === 'End') {
                        e.preventDefault();
                        const last = stockCardsGridRef.current?.querySelector<HTMLElement>(
                          `[data-stock-card-index="${groupedRows.length - 1}"]`
                        );
                        focusAndScrollElement(last);
                        return;
                      }
                      handleStockItemHotkey(e, med, batch, canBill);
                    }}
                    className={`cv-card w-full text-left p-3.5 rounded-xl border cursor-pointer flex flex-col justify-between gap-2.5 focus:outline-none focus:ring-2 focus:ring-[#0b3b60] focus:border-[#0b3b60] ${
                      profitability.isLowMargin
                        ? 'bg-amber-50/45 border-amber-300/80 hover:bg-amber-50/75 focus:bg-amber-50/90'
                        : 'bg-surface-container-lowest border-outline-variant/60 hover:border-primary/45 hover:bg-primary-fixed/10 focus:bg-primary-fixed/20'
                    }`}
                  >
                    {/* Header: Medicine Name + Unboxed Salt + Margin % */}
                    <div className="flex items-start justify-between gap-2 w-full">
                      <div className="min-w-0 flex-1">
                        <h2 className="text-[17.5px] sm:text-[18px] font-extrabold text-[#0b3b60] leading-snug line-clamp-1">
                          {med.name}
                        </h2>
                        <div
                          className={`mt-0.5 font-mono text-[11.5px] truncate ${
                            searchMode === 'salt'
                              ? 'text-[#006c49] font-bold'
                              : isMissingOrPlaceholderSalt(med.name, med.salt)
                              ? 'text-amber-700'
                              : 'text-on-surface-variant'
                          }`}
                        >
                          {med.salt}
                        </div>
                      </div>
                      <span
                        title="(MRP - Purchase Rate) / MRP"
                        className={`font-mono text-[11.5px] tabular-nums shrink-0 whitespace-nowrap ${
                          profitability.isLowMargin
                            ? 'font-bold text-amber-800'
                            : 'text-on-surface-variant'
                        }`}
                      >
                        {profitability.pct.toFixed(1)}%
                        {profitability.isLowMargin ? ' Low' : ''}
                      </span>
                    </div>

                    {/* Status + Rack + Combined Qty Row */}
                    <div className="flex items-center justify-between gap-2 w-full">
                      <div className="flex items-center gap-1.5 font-mono text-[11.5px] min-w-0">
                        <span
                          className={`font-bold whitespace-nowrap ${
                            anyInStock ? 'text-[#007a1f]' : 'text-red-600'
                          }`}
                        >
                          {anyInStock ? 'In Stock' : 'Out of Stock'}
                        </span>
                        <span className="text-outline-variant" aria-hidden="true">·</span>
                        <span className="text-primary font-semibold truncate">
                          {med.rack ? `Rack ${med.rack}` : 'No Rack'}
                        </span>
                      </div>

                      <span
                        className={`font-sans text-[15.5px] font-extrabold tabular-nums leading-tight whitespace-nowrap ${
                          anyInStock ? 'text-on-surface' : 'text-red-700'
                        }`}
                      >
                        {totalPacks} {totalPacks === 1 ? 'Pack' : 'Packs'}
                        {totalLoose > 0 ? ` + ${totalLoose}${med.packUnit}` : ''}
                      </span>
                    </div>

                    {/* Rate & Expiry Footer (Single unified row; click card for batch details) */}
                    <div className="pt-2 border-t border-outline-variant/35 flex items-center justify-between gap-2 font-mono text-[12px] tabular-nums">
                      <span
                        className={`whitespace-nowrap font-semibold ${
                          expSev === 'expired'
                            ? 'text-red-700 font-bold'
                            : days <= 90
                            ? 'text-amber-800 font-bold'
                            : 'text-on-surface-variant'
                        }`}
                      >
                        Exp {batch.expiry}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[12px] text-on-surface-variant whitespace-nowrap">
                          MRP {formatINR(batch.mrp, false)}
                        </span>
                        <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-[#DCFCE7] border border-emerald-300 text-[#14532D] text-[15px] font-extrabold leading-none whitespace-nowrap">
                          Ret {formatINR(batch.baseRate, false)}
                        </span>
                        {canBill && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onAddToBill(med.id, batch.id);
                            }}
                            title="Add directly to POS Bill"
                            className="h-8 px-2.5 rounded-md bg-secondary/12 hover:bg-secondary text-secondary hover:text-white font-bold text-[11.5px] transition-colors cursor-pointer whitespace-nowrap"
                          >
                            + Bill
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {stockViewMode === 'cards' &&
            catalogLayout === 'cards' &&
            visibleGroupedRows.length < groupedRows.length && (
              <div
                ref={loadMoreCardsRef}
                className="flex flex-col items-center justify-center py-3 gap-2"
              >
                <button
                  type="button"
                  onClick={() =>
                    setCardRenderLimit((prev) => Math.min(groupedRows.length, prev + 48))
                  }
                  className="min-h-[40px] px-4 rounded-xl border border-[#BCC9C7] bg-white text-[#0b3b60] font-mono text-[12px] font-bold cursor-pointer active:bg-[#F0F5F3]"
                >
                  Load More ({groupedRows.length - visibleGroupedRows.length} remaining)
                </button>
              </div>
            )}
        </div>
      )}

      {/* Medicine Stock & Rate Detail Modal */}
      {detailEntry && (() => {
        const { med, batch, days, siblings } = detailEntry;
        const inStock = batch.stripsInStock > 0 || batch.looseTabsInStock > 0;
        const expSev = getExpirySeverity(batch.expiryDate);
        const gstRate = batch.batchGstRate ?? med.gstPct;
        const docRate = batch.doctorRate ?? round2(batch.ptr * 1.1);
        const netRate = getEffectiveNetRate(batch, med);
        const profitability = getBatchProfitability(batch);
        const isReturnedOrQuarantined =
          batch.status === 'returned' || batch.status === 'quarantined';
        const showExpiryActions =
          !isReturnedOrQuarantined && (expiryFilter !== 'all' || days <= 90);
        const canBill = inStock && expSev !== 'expired' && !isReturnedOrQuarantined;
        const totalSiblingPacks = siblings.reduce(
          (sum, s) => sum + Math.max(0, s.batch.stripsInStock),
          0
        );
        const totalSiblingUnits = siblings.reduce(
          (sum, s) =>
            sum +
            Math.max(0, s.batch.stripsInStock) * Math.max(1, s.med.packSize) +
            Math.max(0, s.batch.looseTabsInStock),
          0
        );
        const clampedMarginPct = Math.max(0, Math.min(100, profitability.pct));
        const clampedCostPct = Math.max(0, round2(100 - clampedMarginPct));
        const stockValuePtr = round2(Math.max(0, batch.stripsInStock) * batch.ptr);
        const parsedIngredients = parseSaltIngredients(med.salt);
        const approxMonths = Math.max(0, Math.round(days / 30));
        const expiryRemainingLabel =
          days <= 0
            ? `Expired ${Math.abs(days)}d ago`
            : approxMonths >= 2
            ? `${approxMonths} mos remaining`
            : `${days} days remaining`;

        return (
          <div
            ref={detailModalRef}
            tabIndex={-1}
            className="fixed inset-0 z-40 bg-[#FAF9FB] text-[#1B1C1E] overflow-y-auto flex flex-col focus:outline-none"
          >
            {/* Sticky Deep-Navy Top Contextual Header */}
            <header className="sticky top-0 z-30 bg-[#0A2540] text-white border-b border-[#C4C6CE]/35 shrink-0">
              <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={closeDetailModal}
                    aria-label="Go back to stocks"
                    title="Back to Stocks (Esc)"
                    className="inline-flex items-center justify-center w-10 h-10 rounded-lg bg-white border border-[#C4C6CE] text-[#1B1C1E] hover:bg-[#F5F3F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white cursor-pointer transition-colors shrink-0"
                  >
                    <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                      arrow_back
                    </span>
                  </button>

                  <div className="flex flex-col min-w-0">
                    <div className="flex items-center gap-2 font-mono text-[11px] sm:text-[12px] font-semibold truncate">
                      <span className="text-[#D2E4FF] truncate">{storeName.toUpperCase()}</span>
                      <span className="text-[#D2E4FF]/70">/</span>
                      <span className="text-white">Stocks</span>
                    </div>
                    <span className="text-[11.5px] text-[#D2E4FF] truncate">
                      Item Inspection
                      {!forceMobileView && (
                        <span className="hidden md:inline"> · Esc Back · B +Bill · E Edit</span>
                      )}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    data-detail-footer-btn="true"
                    onClick={() => {
                      setDetailBatchId(null);
                      handleOpenAddBatchForMedicine(med, batch);
                    }}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 sm:px-5 py-2.5 rounded-lg bg-white text-[#000F22] font-mono text-[12px] sm:text-[13px] font-bold hover:bg-[#F5F3F6] cursor-pointer transition-colors whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                      add
                    </span>
                    <span>Add Batch</span>
                    <span className="hidden sm:inline opacity-60">(A)</span>
                  </button>

                  {!isReturnedOrQuarantined && (
                    <button
                      type="button"
                      data-detail-footer-btn="true"
                      disabled={!canBill}
                      onClick={() => {
                        onAddToBill(med.id, batch.id);
                        closeDetailModal();
                      }}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 sm:px-5 py-2.5 rounded-lg bg-[#006C4E] text-white font-mono text-[12px] sm:text-[13px] font-bold hover:opacity-95 disabled:opacity-40 cursor-pointer transition-opacity whitespace-nowrap"
                    >
                      <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                        add_shopping_cart
                      </span>
                      <span>Add to Bill</span>
                      <span className="hidden sm:inline opacity-80">(B)</span>
                    </button>
                  )}
                </div>
              </div>
            </header>

            {/* Main Full-Page Workspace */}
            <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-6 flex flex-col gap-5 sm:gap-6 pb-20">
              {/* Item Identity & Action Bar */}
              <section className="bg-white border border-[#C4C6CE] rounded-2xl p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
                <div className="flex flex-col gap-2.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h1 className="text-[24px] sm:text-[34px] font-bold tracking-tight text-[#1B1C1E] leading-tight">
                      {med.name}
                    </h1>
                    <span
                      role="status"
                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full font-mono text-[12px] font-bold ${
                        inStock
                          ? 'bg-[#BDFFDF] text-[#003827]'
                          : 'bg-[#FFDAD6] text-[#410002]'
                      }`}
                    >
                      {inStock ? `In Stock · ${batch.stripsInStock} Packs` : 'Out of Stock'}
                    </span>
                    <span
                      role="status"
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FFDCBE] text-[#2D1600] font-mono text-[12px] font-bold"
                    >
                      {med.schedule === 'OTC' ? 'OTC' : `Schedule ${med.schedule}`}
                      {med.coldChain ? ' · Cold' : ''}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[#43474D] text-[13.5px]">
                    <div className="flex items-center gap-1.5">
                      <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                        factory
                      </span>
                      <span>{med.manufacturer}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                        qr_code_2
                      </span>
                      <span className="font-mono font-semibold text-[#1B1C1E]">
                        Batch #{batch.batchNo}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                        inventory_2
                      </span>
                      <span>
                        Rack {med.rack} · {med.packSize} {med.packUnit}/Pack · GST {gstRate}%
                      </span>
                    </div>
                  </div>
                </div>

                {/* Secondary Item Actions */}
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    data-detail-footer-btn="true"
                    onClick={() => {
                      setDetailBatchId(null);
                      openEditModal(med, batch);
                    }}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-white border border-[#C4C6CE] text-[#1B1C1E] font-mono text-[12.5px] font-bold hover:bg-[#F5F3F6] cursor-pointer transition-colors whitespace-nowrap focus:ring-2 focus:ring-[#0A2540] focus:outline-none"
                  >
                    <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                      edit
                    </span>
                    <span>Edit Stock / Rates (E)</span>
                  </button>

                  <button
                    type="button"
                    data-detail-footer-btn="true"
                    onClick={() => {
                      setDetailBatchId(null);
                      onOpenSaltAlt(med.id);
                    }}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#F5F3F6] text-[#1B1C1E] font-mono text-[12.5px] font-bold hover:bg-[#EFEDF0] cursor-pointer transition-colors whitespace-nowrap focus:ring-2 focus:ring-[#0A2540] focus:outline-none"
                  >
                    <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                      science
                    </span>
                    <span>Salt Alts (L)</span>
                  </button>

                  {showExpiryActions && (
                    <>
                      <button
                        type="button"
                        data-detail-footer-btn="true"
                        onClick={() => onMarkBatchStatus(batch.id, 'returned')}
                        className="inline-flex items-center justify-center px-3.5 py-2.5 rounded-lg bg-[#0A2540] text-white font-mono text-[12px] font-bold cursor-pointer whitespace-nowrap"
                      >
                        Return / Debit Note
                      </button>
                      {expSev === 'expired' ? (
                        <button
                          type="button"
                          data-detail-footer-btn="true"
                          onClick={() => onMarkBatchStatus(batch.id, 'quarantined')}
                          className="inline-flex items-center justify-center px-3.5 py-2.5 rounded-lg bg-[#FFDAD6] text-[#410002] font-mono text-[12px] font-bold cursor-pointer whitespace-nowrap"
                        >
                          Quarantine
                        </button>
                      ) : (
                        <button
                          type="button"
                          data-detail-footer-btn="true"
                          disabled={batch.status === 'clearance'}
                          onClick={() => onMarkBatchStatus(batch.id, 'clearance')}
                          className="inline-flex items-center justify-center px-3.5 py-2.5 rounded-lg bg-[#BDFFDF] text-[#003827] font-mono text-[12px] font-bold disabled:opacity-50 cursor-pointer whitespace-nowrap"
                        >
                          {batch.status === 'clearance' ? '20% Clearance Applied' : '20% Clearance'}
                        </button>
                      )}
                    </>
                  )}

                  <button
                    type="button"
                    data-detail-footer-btn="true"
                    onClick={() => {
                      setDetailBatchId(null);
                      setDeletingItem({ med, batch });
                    }}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#FFDAD6] text-[#410002] font-mono text-[12.5px] font-bold hover:opacity-90 cursor-pointer transition-opacity whitespace-nowrap focus:ring-2 focus:ring-[#BA1A1A] focus:outline-none"
                  >
                    <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                      delete
                    </span>
                    <span>Delete Batch</span>
                  </button>
                </div>
              </section>

              {/* 12-Column Detail Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                {/* Left 8 Columns: Rates, Salts, Batches */}
                <div className="lg:col-span-8 flex flex-col gap-6">
                  {/* Pricing & Rate Structure Card */}
                  <article className="bg-white border border-[#C4C6CE] rounded-2xl p-5 sm:p-6 flex flex-col gap-4">
                    <header className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-col gap-0.5">
                        <h2 className="text-[18px] font-bold text-[#1B1C1E]">
                          Pricing &amp; Rate Structure
                        </h2>
                        <p className="text-[12.5px] text-[#43474D]">
                          Per-pack rates for active batch{' '}
                          <span className="font-mono font-semibold text-[#1B1C1E]">
                            #{batch.batchNo}
                          </span>
                        </p>
                      </div>
                      <span className="inline-flex items-center px-3 py-1 rounded-full bg-[#F5F3F6] text-[#43474D] font-mono text-[11.5px] font-semibold">
                        GST {gstRate}% {batch.gstMode === 'incl' ? 'Included' : 'in Net Rate'}
                      </span>
                    </header>

                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 sm:gap-4">
                      <article className="bg-[#F5F3F6] rounded-xl p-4 flex flex-col gap-1">
                        <span className="font-mono text-[11px] font-semibold text-[#43474D]">
                          PR (Purc Rate)
                        </span>
                        <p className="font-mono text-[19px] font-bold text-[#1B1C1E] tabular-nums">
                          {formatINR(batch.ptr)}
                        </p>
                        <span className="text-[11.5px] text-[#43474D]">
                          {batch.gstMode === 'incl' ? 'Incl. GST' : 'Excl. GST'}
                        </span>
                      </article>

                      <article className="bg-[#F5F3F6] rounded-xl p-4 flex flex-col gap-1">
                        <span className="font-mono text-[11px] font-semibold text-[#43474D]">
                          NR (Net Rate)
                        </span>
                        <p className="font-mono text-[19px] font-bold text-[#1B1C1E] tabular-nums">
                          {formatINR(netRate)}
                        </p>
                        <span className="text-[11.5px] text-[#43474D]">Landing cost</span>
                      </article>

                      <article className="bg-[#F5F3F6] rounded-xl p-4 flex flex-col gap-1">
                        <span className="font-mono text-[11px] font-semibold text-[#43474D]">
                          WR (Wholesale)
                        </span>
                        <p className="font-mono text-[19px] font-bold text-[#1B1C1E] tabular-nums">
                          {formatINR(docRate)}
                        </p>
                        <span className="text-[11.5px] text-[#43474D]">B2B billing</span>
                      </article>

                      <article className="bg-[#F5F3F6] rounded-xl p-4 flex flex-col gap-1">
                        <span className="font-mono text-[11px] font-bold text-[#006C4E]">
                          RR (Ret Rate)
                        </span>
                        <p className="font-mono text-[19px] font-extrabold text-[#006C4E] tabular-nums">
                          {formatINR(batch.baseRate)}
                        </p>
                        <span className="text-[11.5px] text-[#43474D]">Counter sale</span>
                      </article>

                      <article className="bg-[#F5F3F6] rounded-xl p-4 flex flex-col gap-1 col-span-2 sm:col-span-1">
                        <span className="font-mono text-[11px] font-semibold text-[#43474D]">
                          MRP
                        </span>
                        <p className="font-mono text-[19px] font-bold text-[#1B1C1E] tabular-nums">
                          {formatINR(batch.mrp)}
                        </p>
                        <span className="text-[11.5px] text-[#43474D]">Max retail price</span>
                      </article>
                    </div>
                  </article>

                  {/* Composition & Salt Formula Card */}
                  <article className="bg-white border border-[#C4C6CE] rounded-2xl p-5 sm:p-6 flex flex-col gap-4">
                    <header className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-col gap-0.5">
                        <h2 className="text-[18px] font-bold text-[#1B1C1E]">
                          Composition &amp; Salt Formula
                        </h2>
                        <p className="text-[12.5px] text-[#43474D]">
                          Active pharmaceutical ingredients &amp; strength
                        </p>
                      </div>
                      {onUpdateMedicineSalts && !inlineSaltEditing && (
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setInlineSaltDraft(med.salt);
                              setInlineSaltEditing(true);
                            }}
                            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-white border border-[#C4C6CE] text-[#1B1C1E] font-mono text-[12px] font-bold hover:bg-[#F5F3F6] cursor-pointer transition-colors whitespace-nowrap"
                          >
                            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                              edit
                            </span>
                            <span>Edit Salt (S)</span>
                          </button>

                          <button
                            type="button"
                            disabled={saltBackfillLoading}
                            onClick={() => void handleBackfillCatalogSalts([med])}
                            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#BDFFDF] text-[#003827] font-mono text-[12px] font-bold hover:opacity-90 cursor-pointer disabled:opacity-50 transition-opacity whitespace-nowrap"
                          >
                            <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                              science
                            </span>
                            <span>{saltBackfillLoading ? 'Feeding...' : 'AI Feed'}</span>
                          </button>
                        </div>
                      )}
                    </header>

                    <div className="bg-[#F5F3F6] rounded-xl p-4 flex flex-col gap-3.5">
                      {!inlineSaltEditing ? (
                        <>
                          <p className="text-[17px] font-bold text-[#1B1C1E] leading-snug">
                            {med.salt}
                          </p>
                          {parsedIngredients.length > 0 && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              {parsedIngredients.map((ing, i) => (
                                <div
                                  key={`${ing.name}-${i}`}
                                  className="bg-white border border-[#C4C6CE] rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-2"
                                >
                                  <div className="flex flex-col min-w-0">
                                    <span className="font-semibold text-[13.5px] text-[#1B1C1E] truncate">
                                      {ing.name}
                                    </span>
                                    <span className="text-[11px] text-[#43474D]">
                                      Active Salt #{i + 1}
                                    </span>
                                  </div>
                                  <span className="font-mono text-[13px] font-bold text-[#000F22] shrink-0">
                                    {ing.strength}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </>
                      ) : (
                        onUpdateMedicineSalts &&
                        (() => {
                          const quickSimilar = buildSimilarSaltSuggestions(
                            inlineSaltDraft,
                            medicines,
                            med.name,
                            6
                          );
                          const saveInlineSalt = () => {
                            const clean = inlineSaltDraft.trim();
                            if (!clean) return;
                            const targetNorm = normalizeMedGroupKey(med.name);
                            const targetIds = medicines
                              .filter(
                                (m) =>
                                  m.id === med.id || normalizeMedGroupKey(m.name) === targetNorm
                              )
                              .map((m) => m.id);
                            onUpdateMedicineSalts(targetIds.map((id) => ({ id, salt: clean })));
                            setInlineSaltEditing(false);
                          };
                          return (
                            <div className="flex flex-col gap-2.5">
                              <div className="flex items-center gap-2">
                                <SaltAutocompleteInput
                                  autoFocus
                                  value={inlineSaltDraft}
                                  onChange={setInlineSaltDraft}
                                  medicines={medicines}
                                  medicineNameHint={med.name}
                                  placeholder="Type or select similar / external salt formula..."
                                  ariaLabel={`Edit salt formula for ${med.name}`}
                                  inputClassName="w-full h-10 px-3 rounded-lg border border-[#0A2540] bg-white text-[13px] font-semibold focus:outline-none"
                                  onEnterKey={saveInlineSalt}
                                />
                                <button
                                  type="button"
                                  onClick={saveInlineSalt}
                                  className="h-10 px-4 rounded-lg bg-[#006C4E] text-white font-mono text-[12px] font-bold cursor-pointer shrink-0"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setInlineSaltEditing(false)}
                                  className="h-10 px-3.5 rounded-lg border border-[#C4C6CE] bg-white text-[#43474D] font-mono text-[12px] font-bold cursor-pointer shrink-0"
                                >
                                  Cancel
                                </button>
                              </div>
                              {quickSimilar.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-mono text-[10.5px] font-bold text-[#43474D] mr-0.5">
                                    Similar:
                                  </span>
                                  {quickSimilar.slice(0, 5).map((s) => (
                                    <button
                                      key={s.salt}
                                      type="button"
                                      onClick={() => setInlineSaltDraft(s.salt)}
                                      className={`px-2.5 py-1 rounded-md border text-[11px] font-medium cursor-pointer truncate max-w-[260px] ${
                                        s.catalogCount === 0
                                          ? 'bg-sky-50 hover:bg-sky-100 border-sky-200 text-[#0A2540]'
                                          : 'bg-white hover:bg-emerald-50 border-[#C4C6CE] text-[#006C4E]'
                                      }`}
                                    >
                                      {s.salt}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })()
                      )}
                    </div>
                  </article>

                  {/* All Batches & Expiry Table */}
                  <section className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <h2 className="text-[18px] font-bold text-[#1B1C1E]">
                          All Batches &amp; Expiry
                        </h2>
                        <span
                          role="status"
                          className="inline-flex items-center justify-center px-2.5 py-0.5 rounded-full bg-[#E9E8EA] text-[#1B1C1E] font-mono text-[11.5px] font-bold"
                        >
                          {siblings.length} {siblings.length === 1 ? 'Batch' : 'Batches'}
                        </span>
                      </div>
                      <span className="text-[12px] text-[#43474D]">
                        Click a batch row (or press [ / ]) to inspect its rates
                      </span>
                    </div>

                    <div className="w-full bg-white border border-[#C4C6CE] rounded-2xl overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead className="bg-[#F5F3F6] border-b border-[#C4C6CE]">
                          <tr className="font-mono text-[11.5px] font-semibold text-[#43474D]">
                            <th scope="col" className="px-4 py-3">Batch #</th>
                            <th scope="col" className="px-4 py-3">Expiry</th>
                            <th scope="col" className="px-4 py-3">Stock</th>
                            <th scope="col" className="px-4 py-3 text-right">Purc Rate</th>
                            <th scope="col" className="px-4 py-3 text-right">Net Rate</th>
                            <th scope="col" className="px-4 py-3 text-right">MRP</th>
                            <th scope="col" className="px-4 py-3 text-right">Ret Rate</th>
                            <th scope="col" className="px-4 py-3 text-right">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#C4C6CE]/70 tabular-nums">
                          {siblings.map((sib) => {
                            const isSelected = sib.batch.id === batch.id;
                            const sExpSev = getExpirySeverity(sib.batch.expiryDate);
                            const sInStock =
                              sib.batch.stripsInStock > 0 || sib.batch.looseTabsInStock > 0;
                            const sNet = getEffectiveNetRate(sib.batch, sib.med);
                            const statusChip =
                              sExpSev === 'expired'
                                ? {
                                    text: 'Expired',
                                    cls: 'bg-[#FFDAD6] text-[#410002]',
                                  }
                                : sib.days <= 90
                                ? {
                                    text: 'Near Expiry',
                                    cls: 'bg-[#FFDAD6] text-[#410002]',
                                  }
                                : isSelected
                                ? {
                                    text: 'Active',
                                    cls: 'bg-[#BDFFDF] text-[#003827]',
                                  }
                                : sInStock
                                ? {
                                    text: 'In Stock',
                                    cls: 'bg-[#E9E8EA] text-[#1B1C1E]',
                                  }
                                : {
                                    text: 'Empty',
                                    cls: 'bg-[#FFDAD6] text-[#410002]',
                                  };

                            return (
                              <tr
                                key={sib.batch.id}
                                tabIndex={0}
                                onClick={() => setDetailBatchId(sib.batch.id)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    setDetailBatchId(sib.batch.id);
                                  }
                                }}
                                className={`cursor-pointer transition-colors focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[#0A2540] ${
                                  isSelected
                                    ? 'bg-[#F5F3F6] font-semibold'
                                    : 'hover:bg-[#F5F3F6]/70'
                                }`}
                              >
                                <td className="px-4 py-3.5 font-mono text-[13px] text-[#1B1C1E] whitespace-nowrap">
                                  #{sib.batch.batchNo}
                                </td>
                                <td
                                  className={`px-4 py-3.5 font-mono text-[13px] whitespace-nowrap ${
                                    sExpSev === 'expired' || sib.days <= 90
                                      ? 'text-[#BA1A1A] font-bold'
                                      : 'text-[#1B1C1E]'
                                  }`}
                                >
                                  {sib.batch.expiry}
                                </td>
                                <td className="px-4 py-3.5 text-[13.5px] text-[#1B1C1E] whitespace-nowrap">
                                  {sib.batch.stripsInStock}{' '}
                                  {sib.batch.stripsInStock === 1 ? 'Pack' : 'Packs'}
                                  {sib.batch.looseTabsInStock > 0
                                    ? ` +${sib.batch.looseTabsInStock}`
                                    : ''}
                                </td>
                                <td className="px-4 py-3.5 text-right font-mono text-[13px] text-[#1B1C1E] whitespace-nowrap">
                                  {formatINR(sib.batch.ptr)}
                                </td>
                                <td className="px-4 py-3.5 text-right font-mono text-[13px] text-[#1B1C1E] whitespace-nowrap">
                                  {formatINR(sNet)}
                                </td>
                                <td className="px-4 py-3.5 text-right font-mono text-[13px] text-[#1B1C1E] whitespace-nowrap">
                                  {formatINR(sib.batch.mrp)}
                                </td>
                                <td className="px-4 py-3.5 text-right font-mono text-[13px] font-bold text-[#006C4E] whitespace-nowrap">
                                  {formatINR(sib.batch.baseRate)}
                                </td>
                                <td className="px-4 py-3.5 text-right whitespace-nowrap">
                                  <span
                                    className={`inline-flex items-center px-2.5 py-0.5 rounded-full font-mono text-[11px] font-bold ${statusChip.cls}`}
                                  >
                                    {statusChip.text}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </section>
                </div>

                {/* Right 4 Columns: Profitability, Expiry Health & Supplier Provenance */}
                <aside className="lg:col-span-4 flex flex-col gap-6">
                  {/* Profitability Score Card */}
                  <article className="bg-white border border-[#C4C6CE] rounded-2xl p-5 sm:p-6 flex flex-col gap-4">
                    <header className="flex items-center justify-between gap-2">
                      <div className="flex flex-col gap-0.5">
                        <h2 className="text-[18px] font-bold text-[#1B1C1E]">
                          Profitability Score
                        </h2>
                        <p className="text-[12px] text-[#43474D]">Margin on Retail Rate</p>
                      </div>
                      <span
                        className="material-symbols-outlined text-[24px] text-[#006C4E]"
                        aria-hidden="true"
                      >
                        trending_up
                      </span>
                    </header>

                    <div
                      className={`rounded-xl p-4 flex items-center justify-between gap-2 tabular-nums ${
                        profitability.isLowMargin
                          ? 'bg-[#FFDCBE] text-[#2D1600]'
                          : 'bg-[#BDFFDF] text-[#003827]'
                      }`}
                    >
                      <span className="font-mono text-[30px] sm:text-[34px] font-bold leading-none">
                        {profitability.pct.toFixed(1)}%
                      </span>
                      <span className="font-mono text-[13px] font-bold text-right">
                        {profitability.marginAmount >= 0 ? '+' : ''}
                        {formatINR(profitability.marginAmount)} / Pack
                      </span>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <svg
                        viewBox="0 0 100 3"
                        preserveAspectRatio="none"
                        aria-hidden="true"
                        className="w-full h-2.5 rounded-full overflow-hidden"
                      >
                        <rect x="0" y="0" width={clampedCostPct} height="3" fill="#0A2540" />
                        <rect
                          x={clampedCostPct}
                          y="0"
                          width={clampedMarginPct}
                          height="3"
                          fill={profitability.isLowMargin ? '#D97706' : '#006C4E'}
                        />
                      </svg>
                      <div className="flex items-center justify-between text-[11.5px] text-[#43474D] font-mono tabular-nums">
                        <span>Purchase Cost ({clampedCostPct.toFixed(1)}%)</span>
                        <span>Net Margin ({clampedMarginPct.toFixed(1)}%)</span>
                      </div>
                    </div>
                  </article>

                  {/* Expiry & Stock Health Card */}
                  <article className="bg-white border border-[#C4C6CE] rounded-2xl p-5 sm:p-6 flex flex-col gap-4">
                    <header className="flex items-center justify-between gap-2">
                      <h2 className="text-[18px] font-bold text-[#1B1C1E]">
                        Expiry &amp; Stock Health
                      </h2>
                      <span
                        className="material-symbols-outlined text-[22px] text-[#000F22]"
                        aria-hidden="true"
                      >
                        event_available
                      </span>
                    </header>

                    <div className="grid grid-cols-2 gap-3.5">
                      <div className="bg-[#F5F3F6] rounded-xl p-3.5 flex flex-col gap-1">
                        <span className="font-mono text-[11px] font-semibold text-[#43474D]">
                          Active Expiry
                        </span>
                        <span
                          className={`font-mono text-[19px] font-bold tabular-nums ${
                            expSev === 'expired' ? 'text-[#BA1A1A]' : 'text-[#1B1C1E]'
                          }`}
                        >
                          {batch.expiry}
                        </span>
                        <span
                          className={`text-[11.5px] font-semibold ${
                            expSev === 'expired'
                              ? 'text-[#BA1A1A]'
                              : days <= 90
                              ? 'text-[#7C5731]'
                              : 'text-[#006C4E]'
                          }`}
                        >
                          {expiryRemainingLabel}
                        </span>
                      </div>
                      <div className="bg-[#F5F3F6] rounded-xl p-3.5 flex flex-col gap-1">
                        <span className="font-mono text-[11px] font-semibold text-[#43474D]">
                          Total Inventory
                        </span>
                        <span className="font-mono text-[19px] font-bold text-[#1B1C1E] tabular-nums">
                          {totalSiblingPacks} Packs
                        </span>
                        <span className="text-[11.5px] text-[#43474D]">
                          {totalSiblingUnits} {med.packUnit} total
                        </span>
                      </div>
                    </div>

                    {/* Quick Pack Counter */}
                    <div className="flex items-center justify-between gap-2 bg-[#F5F3F6] px-3.5 py-2.5 rounded-xl border border-[#C4C6CE]/70">
                      <span className="font-mono text-[11px] font-bold text-[#43474D]">
                        Quick Adjust (+/-):
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={batch.stripsInStock <= 0}
                          onClick={() =>
                            onUpdateBatch(batch.id, med.id, {
                              stripsInStock: Math.max(0, batch.stripsInStock - 1),
                              looseTabsInStock: batch.looseTabsInStock,
                              mrp: batch.mrp,
                              ptr: batch.ptr,
                              netRate,
                              baseRate: batch.baseRate,
                              doctorRate: docRate,
                              expiry: batch.expiry,
                              expiryDate: batch.expiryDate,
                              rack: med.rack,
                              supplierName: batch.supplierName,
                              purchaseInvoiceNo: batch.purchaseInvoiceNo,
                              purchaseDate: batch.purchaseDate,
                            })
                          }
                          aria-label="Decrease 1 pack"
                          className="w-8 h-8 rounded-lg bg-white hover:bg-[#EFEDF0] border border-[#C4C6CE] text-[#0A2540] font-mono text-[16px] font-bold flex items-center justify-center cursor-pointer disabled:opacity-40"
                        >
                          −
                        </button>
                        <span className="font-mono text-[13.5px] font-extrabold text-[#1B1C1E] tabular-nums min-w-[74px] text-center">
                          {batch.stripsInStock} {batch.stripsInStock === 1 ? 'Pack' : 'Packs'}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateBatch(batch.id, med.id, {
                              stripsInStock: batch.stripsInStock + 1,
                              looseTabsInStock: batch.looseTabsInStock,
                              mrp: batch.mrp,
                              ptr: batch.ptr,
                              netRate,
                              baseRate: batch.baseRate,
                              doctorRate: docRate,
                              expiry: batch.expiry,
                              expiryDate: batch.expiryDate,
                              rack: med.rack,
                              supplierName: batch.supplierName,
                              purchaseInvoiceNo: batch.purchaseInvoiceNo,
                              purchaseDate: batch.purchaseDate,
                            })
                          }
                          aria-label="Increase 1 pack"
                          className="w-8 h-8 rounded-lg bg-white hover:bg-[#EFEDF0] border border-[#C4C6CE] text-[#0A2540] font-mono text-[16px] font-bold flex items-center justify-center cursor-pointer"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  </article>

                  {/* Supplier & Bill Details Card */}
                  <article className="bg-white border border-[#C4C6CE] rounded-2xl p-5 sm:p-6 flex flex-col gap-4">
                    <header className="flex items-center justify-between gap-2">
                      <h2 className="text-[18px] font-bold text-[#1B1C1E]">
                        Supplier &amp; Bill Details
                      </h2>
                      <span
                        className="material-symbols-outlined text-[22px] text-[#43474D]"
                        aria-hidden="true"
                      >
                        receipt_long
                      </span>
                    </header>

                    <dl className="flex flex-col divide-y divide-[#C4C6CE]/70 text-[13.5px]">
                      <div className="py-2.5 first:pt-0 flex items-center justify-between gap-2">
                        <dt className="font-mono text-[12px] text-[#43474D]">Distributor</dt>
                        <dd className="font-bold text-[#1B1C1E] text-right truncate max-w-[200px]">
                          {batch.supplierName}
                        </dd>
                      </div>
                      <div className="py-2.5 flex items-center justify-between gap-2">
                        <dt className="font-mono text-[12px] text-[#43474D]">Supplier Bill #</dt>
                        <dd className="font-mono font-semibold text-[#1B1C1E] text-right">
                          {batch.purchaseInvoiceNo ? `Bill #${batch.purchaseInvoiceNo}` : 'Not recorded'}
                        </dd>
                      </div>
                      <div className="py-2.5 flex items-center justify-between gap-2">
                        <dt className="font-mono text-[12px] text-[#43474D]">Purchase Date</dt>
                        <dd className="font-mono text-[#1B1C1E] text-right tabular-nums">
                          {batch.purchaseDate || 'Not recorded'}
                        </dd>
                      </div>
                      <div className="py-2.5 flex items-center justify-between gap-2">
                        <dt className="font-mono text-[12px] text-[#43474D]">Stock Value (PTR)</dt>
                        <dd className="font-mono font-bold text-[#1B1C1E] text-right tabular-nums">
                          {formatINR(stockValuePtr)}
                        </dd>
                      </div>
                      <div className="py-2.5 flex items-center justify-between gap-2">
                        <dt className="font-mono text-[12px] text-[#43474D]">Drug Schedule</dt>
                        <dd className="text-[#1B1C1E] text-right">
                          {onUpdateMedicineSalts ? (
                            <select
                              aria-label={`Schedule for ${med.name}`}
                              value={med.schedule}
                              onChange={(e) => {
                                const nextSch = e.target.value as ScheduleType;
                                const targetNorm = normalizeMedGroupKey(med.name);
                                const matchingMeds = medicines.filter(
                                  (m) => m.id === med.id || normalizeMedGroupKey(m.name) === targetNorm
                                );
                                onUpdateMedicineSalts(
                                  matchingMeds.map((m) => ({
                                    id: m.id,
                                    salt: m.salt?.trim() || m.name.trim() || 'Standard Composition',
                                    schedule: nextSch,
                                  })),
                                  `Set ${med.name} to ${nextSch === 'OTC' ? 'OTC' : `Schedule ${nextSch}`}`
                                );
                              }}
                              className="h-8 px-2 rounded-md border border-[#C4C6CE] bg-[#F5F3F6] font-mono text-[12px] font-bold text-[#1B1C1E] focus:border-[#0A2540] focus:outline-none cursor-pointer"
                            >
                              <option value="OTC">OTC (Default)</option>
                              <option value="H">Schedule H</option>
                              <option value="H1">Schedule H1</option>
                              <option value="X">Schedule X</option>
                            </select>
                          ) : (
                            <span>{med.schedule === 'OTC' ? 'OTC' : `Schedule ${med.schedule}`}</span>
                          )}
                        </dd>
                      </div>
                      <div className="py-2.5 flex items-center justify-between gap-2">
                        <dt className="font-mono text-[12px] text-[#43474D]">Pack Size</dt>
                        <dd className="text-[#1B1C1E] text-right">
                          {med.packSize} {med.packUnit}/Pack
                        </dd>
                      </div>
                      <div className="py-2.5 last:pb-0 flex items-center justify-between gap-2">
                        <dt className="font-mono text-[12px] text-[#43474D]">Tax Slab</dt>
                        <dd className="font-mono font-semibold text-[#1B1C1E] text-right">
                          GST {gstRate}%
                        </dd>
                      </div>
                      {(batch.scheme || (batch.purchaseDiscountPct ?? 0) > 0) && (
                        <div className="pt-2.5 flex items-center justify-between gap-2">
                          <dt className="font-mono text-[12px] text-[#43474D]">Scheme / Disc</dt>
                          <dd className="font-mono font-bold text-[#006C4E] text-right">
                            {[
                              batch.scheme ? `Sch ${batch.scheme}` : '',
                              (batch.purchaseDiscountPct ?? 0) > 0
                                ? `${batch.purchaseDiscountPct}% Disc`
                                : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </dd>
                        </div>
                      )}
                    </dl>
                  </article>
                </aside>
              </div>
            </main>
          </div>
        );
      })()}

      {/* Edit Existing Batch Stock & Price Modal */}
      {editingItem && (
        <div
          onClick={() => {
            setEditingItem(null);
            restoreReturnFocus();
          }}
          className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-primary/45 md:backdrop-blur-xs p-0 md:p-4"
        >
          <form
            ref={editFormRef}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleEditSubmit}
            onKeyDown={(e) => {
              if (e.defaultPrevented) return;
              const target = e.target as HTMLElement | null;
              const navSelector =
                'input:not([type="hidden"]):not([type="checkbox"]), select, button[type="submit"]';
              if (!target || !target.matches(navSelector)) return;
              if (target.getAttribute('aria-expanded') === 'true') return;
              if (e.key === 'Enter' && !e.shiftKey && target.tagName !== 'BUTTON') {
                e.preventDefault();
                advanceFormFieldFocus(editFormRef.current, target, navSelector, 1);
              } else if (e.key === 'ArrowDown' && (target as HTMLInputElement).type !== 'date') {
                e.preventDefault();
                advanceFormFieldFocus(editFormRef.current, target, navSelector, 1);
              } else if (e.key === 'ArrowUp' && (target as HTMLInputElement).type !== 'date') {
                e.preventDefault();
                advanceFormFieldFocus(editFormRef.current, target, navSelector, -1);
              }
            }}
            className="w-full md:max-w-md bg-surface-container-lowest rounded-t-2xl md:rounded-xl border border-outline-variant shadow-xl overflow-hidden max-h-[92vh] flex flex-col"
          >
            <div className="px-4 py-3 bg-primary text-on-primary flex items-center justify-between shrink-0">
              <div className="min-w-0">
                <div className="font-bold text-[15px] truncate">
                  Update Stock: {editingItem.med.name}
                </div>
                <div className="font-mono text-[11px] opacity-80">
                  Batch #{editingItem.batch.batchNo}
                  {!forceMobileView && (
                    <span className="hidden md:inline"> · Enter/↑↓ Move · F10 Save · Esc Close</span>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingItem(null);
                  restoreReturnFocus();
                }}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center cursor-pointer shrink-0"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            <div className="p-4 flex flex-col gap-3 overflow-y-auto flex-1">
              <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-surface-container-low">
                <span className="font-mono text-[11px] font-bold text-on-surface-variant">
                  Quick Adjust Packs:
                </span>
                <div className="flex items-center gap-1.5">
                  {[-1, 5, 10, 25].map((delta) => (
                    <button
                      key={delta}
                      type="button"
                      onClick={() =>
                        setEditStrips((prev) =>
                          String(Math.max(0, (parseInt(prev, 10) || 0) + delta))
                        )
                      }
                      className="px-2.5 py-1 rounded bg-surface-container-lowest border border-outline-variant font-mono text-[11px] font-bold text-primary hover:bg-primary hover:text-on-primary cursor-pointer"
                    >
                      {delta > 0 ? `+${delta}` : delta}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-mono font-bold text-on-surface-variant mb-1">
                  Composition / Salt Formula (Edit or pick similar)
                </label>
                <SaltAutocompleteInput
                  value={editSalt}
                  onChange={setEditSalt}
                  medicines={medicines}
                  medicineNameHint={editingItem.med.name}
                  placeholder="Type salt / formula..."
                  ariaLabel={`Edit salt for ${editingItem.med.name}`}
                  inputClassName="w-full h-10 px-3 rounded-lg border border-outline-variant bg-surface-container-lowest text-[13px] font-semibold focus:border-primary focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-mono font-bold text-on-surface-variant mb-1">
                    No. of Pack in Stock
                  </label>
                  <input
                    data-edit-nav="true"
                    type="text"
                    inputMode="numeric"
                    value={editStrips}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw === '' || /^\d*$/.test(raw)) setEditStrips(raw);
                    }}
                    className="w-full h-10 px-3 rounded-lg border border-outline-variant font-mono text-[14px] font-bold text-primary focus:border-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono font-bold text-on-surface-variant mb-1">
                    Loose {editingItem.med.packUnit}
                  </label>
                  <input
                    data-edit-nav="true"
                    type="text"
                    inputMode="numeric"
                    value={editLooseTabs}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw === '' || /^\d*$/.test(raw)) setEditLooseTabs(raw);
                    }}
                    className="w-full h-10 px-3 rounded-lg border border-outline-variant font-mono text-[14px] focus:border-primary focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[10px] font-mono font-bold text-on-surface-variant mb-1">
                    Rate / PTR (₹)
                  </label>
                  <input
                    data-edit-nav="true"
                    type="text"
                    inputMode="decimal"
                    value={editPtr}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw === '' || /^\d*\.?\d*$/.test(raw)) setEditPtr(raw);
                    }}
                    className="w-full h-10 px-2.5 rounded-lg border border-outline-variant font-mono text-[13px] focus:border-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-mono font-bold text-primary mb-1">
                    Net Rate (₹)
                  </label>
                  <input
                    data-edit-nav="true"
                    type="text"
                    inputMode="decimal"
                    value={editNetRate}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw === '' || /^\d*\.?\d*$/.test(raw)) setEditNetRate(raw);
                    }}
                    className="w-full h-10 px-2.5 rounded-lg border border-outline-variant font-mono text-[13px] font-bold text-primary focus:border-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-mono font-bold text-on-surface-variant mb-1">
                    Print MRP (₹)
                  </label>
                  <input
                    data-edit-nav="true"
                    type="text"
                    inputMode="decimal"
                    value={editMrp}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw === '' || /^\d*\.?\d*$/.test(raw)) setEditMrp(raw);
                    }}
                    className="w-full h-10 px-2.5 rounded-lg border border-outline-variant font-mono text-[13px] focus:border-primary focus:outline-none"
                  />
                </div>
              </div>

              <div className="p-2.5 rounded-lg bg-surface-container-low border border-outline-variant/50">
                <div className="text-[10px] font-mono font-bold text-primary mb-1.5 uppercase tracking-wider">
                  Tiered Selling Prices (₹ / Pack)
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] font-mono font-bold text-on-surface-variant mb-1">
                      Retail Rate
                    </label>
                    <input
                      data-edit-nav="true"
                      type="text"
                      inputMode="decimal"
                      value={editRetailRate}
                      onChange={(e) => {
                        const raw = e.target.value;
                        if (raw === '' || /^\d*\.?\d*$/.test(raw)) setEditRetailRate(raw);
                      }}
                      className="w-full h-10 md:h-9 px-2 rounded-lg border border-outline-variant bg-surface-container-lowest font-mono text-[13px] font-bold text-primary focus:border-primary focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono font-bold text-secondary mb-1">
                      Wholesale Rate
                    </label>
                    <input
                      data-edit-nav="true"
                      type="text"
                      inputMode="decimal"
                      value={editDoctorRate}
                      onChange={(e) => {
                        const raw = e.target.value;
                        if (raw === '' || /^\d*\.?\d*$/.test(raw)) setEditDoctorRate(raw);
                      }}
                      className="w-full h-10 md:h-9 px-2 rounded-lg border border-secondary/40 bg-surface-container-lowest font-mono text-[13px] font-bold text-secondary focus:border-primary focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-mono font-bold text-on-surface-variant mb-1">
                  Distributor / Stockist
                </label>
                <DistributorAutocomplete
                  required
                  value={editSupplier}
                  onChange={setEditSupplier}
                  distributors={distributorSuggestions}
                  placeholder="Type distributor name..."
                  inputClassName="w-full h-10 px-3 rounded-lg border border-outline-variant bg-surface-container-lowest text-[13px] font-semibold"
                  ariaLabel="Distributor / Stockist"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-mono font-bold text-on-surface-variant mb-1">
                    Supplier Bill / Inv #
                  </label>
                  <input
                    data-edit-nav="true"
                    type="text"
                    value={editInvoiceNo}
                    onChange={(e) => setEditInvoiceNo(e.target.value)}
                    placeholder="e.g. INV-0064"
                    className="w-full h-10 px-3 rounded-lg border border-outline-variant font-mono text-[13px] focus:border-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono font-bold text-on-surface-variant mb-1">
                    Purchase / Bill Date
                  </label>
                  <input
                    data-edit-nav="true"
                    type="date"
                    value={editPurchaseDateIso}
                    onChange={(e) => setEditPurchaseDateIso(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-outline-variant font-mono text-[13px] focus:border-primary focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-mono font-bold text-on-surface-variant mb-1">
                    Expiry (MM/YY)
                  </label>
                  <input
                    required
                    data-edit-nav="true"
                    type="text"
                    inputMode="numeric"
                    maxLength={5}
                    placeholder="MM/YY"
                    value={editExpiry}
                    onChange={(e) => setEditExpiry(formatExpiryInput(e.target.value, editExpiry))}
                    className="w-full h-10 px-3 rounded-lg border border-outline-variant font-mono text-[13px] focus:border-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono font-bold text-on-surface-variant mb-1">
                    Rack Location
                  </label>
                  <input
                    required
                    data-edit-nav="true"
                    type="text"
                    value={editRack}
                    onChange={(e) => setEditRack(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-outline-variant font-mono text-[13px] focus:border-primary focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-mono font-bold text-on-surface-variant mb-1">
                  Drug Schedule (Default OTC · Select H / H1 / X if needed)
                </label>
                <select
                  data-edit-nav="true"
                  value={editSchedule}
                  onChange={(e) => setEditSchedule(e.target.value as ScheduleType)}
                  className="w-full h-10 px-3 rounded-lg border border-outline-variant bg-surface-container-lowest font-mono text-[13px] font-bold text-primary focus:border-primary focus:outline-none"
                >
                  <option value="OTC">OTC (Default — Over The Counter)</option>
                  <option value="H">Schedule H</option>
                  <option value="H1">Schedule H1</option>
                  <option value="X">Schedule X</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    const target = editingItem;
                    setEditingItem(null);
                    handleOpenAddBatchForMedicine(target.med, target.batch);
                  }}
                  className="min-h-[42px] rounded-lg bg-primary text-on-primary font-mono text-[12px] font-bold cursor-pointer"
                >
                  + Add New Batch
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = editingItem;
                    setEditingItem(null);
                    setDeletingItem(target);
                  }}
                  className="min-h-[42px] rounded-lg bg-error-container text-on-error-container font-mono text-[12px] font-bold cursor-pointer"
                >
                  Delete Batch
                </button>
              </div>

              <button
                data-edit-nav="true"
                type="submit"
                className="w-full min-h-[44px] rounded-lg bg-secondary text-on-secondary font-bold text-[14px] cursor-pointer focus:ring-2 focus:ring-[#006c49] focus:outline-none"
              >
                Save Stock Update{!forceMobileView && <span className="hidden md:inline"> (F10)</span>}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Batch Confirmation Modal */}
      {deletingItem && (
        <div
          onClick={() => {
            setDeletingItem(null);
            restoreReturnFocus();
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-primary/45 md:backdrop-blur-xs p-4"
        >
          <div
            ref={deleteModalRef}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-surface-container-lowest rounded-xl border border-outline-variant shadow-xl overflow-hidden"
          >
            <div className="px-4 py-3 bg-error text-on-error flex items-center justify-between">
              <div className="font-bold text-[15px]">Delete Batch from Stock?</div>
              <button
                type="button"
                onClick={() => {
                  setDeletingItem(null);
                  restoreReturnFocus();
                }}
                className="min-w-[32px] min-h-[32px] flex items-center justify-center cursor-pointer"
              >
                <span className="material-symbols-outlined text-[19px]">close</span>
              </button>
            </div>
            <div className="p-4 flex flex-col gap-3">
              <div className="p-3 rounded-lg bg-surface-container-low font-mono text-[12px] flex flex-col gap-1">
                <div className="font-sans font-bold text-[14px] text-on-surface">
                  {deletingItem.med.name}
                </div>
                <div className="text-on-surface-variant">
                  Batch: <strong className="text-on-surface">#{deletingItem.batch.batchNo}</strong> ·{' '}
                  Exp {deletingItem.batch.expiry}
                </div>
                <div className="text-on-surface-variant">
                  Distributor: <strong className="text-primary">{deletingItem.batch.supplierName}</strong>
                </div>
                <div className="text-on-surface-variant">
                  Qty: <strong className="text-error">{deletingItem.batch.stripsInStock} Pack</strong>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  data-delete-btn="true"
                  data-delete-cancel="true"
                  onClick={() => {
                    setDeletingItem(null);
                    restoreReturnFocus();
                  }}
                  className="min-h-[42px] rounded-lg border border-outline-variant font-mono text-[12px] font-bold text-on-surface cursor-pointer focus:ring-2 focus:ring-primary focus:outline-none"
                >
                  Cancel{!forceMobileView && <span className="hidden md:inline"> (Esc)</span>}
                </button>
                <button
                  type="button"
                  data-delete-btn="true"
                  onClick={() => {
                    onDeleteBatch(deletingItem.batch.id);
                    setDeletingItem(null);
                    restoreReturnFocus();
                  }}
                  className="min-h-[42px] rounded-lg bg-error text-on-error font-mono text-[12px] font-bold cursor-pointer focus:ring-2 focus:ring-red-700 focus:outline-none"
                >
                  Confirm Delete
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Full-Page Add Item / Stock Workspace (Stitch Mobile OR Desktop GRN) */}
      {showInwardModal && isMobileView && (
        <MobileAddItemScreen
          storeName={storeName}
          medicines={medicines}
          batches={batches}
          inwardMode={inwardMode}
          onChangeInwardMode={setInwardMode}
          inwMedId={inwMedId}
          onSelectExistingMed={(nextId) => {
            setInwMedId(nextId);
            const nextMed = medicines.find((m) => m.id === nextId);
            const refB = batches.find((b) => b.medicineId === nextId);
            if (nextMed) {
              setInwBatchGstRate(refB?.batchGstRate ?? nextMed.gstPct);
              setInwUnitPerPack(String(nextMed.packSize));
            }
            if (refB) {
              setInwMrp(String(refB.mrp));
              setInwPurchaseRate(String(refB.ptr));
              setInwRetailRate(String(refB.baseRate));
              setInwDoctorRate(String(refB.doctorRate ?? round2(refB.ptr * 1.1)));
              setInwSupplier(refB.supplierName);
              setInwPtrManuallyEdited(false);
            }
            if (inwBatchNo.trim().length >= 2) {
              resolveBatchNoPurchaseRate(
                inwBatchNo,
                refB?.mrp,
                refB?.batchGstRate ?? nextMed?.gstPct,
                nextId,
                nextMed?.name
              );
            }
          }}
          newMedName={newMedName}
          onChangeNewMedName={setNewMedName}
          newManufacturer={newManufacturer}
          onChangeNewManufacturer={(val) => {
            setNewManufacturer(val);
            if (autoFilledMasterRef.current) {
              autoFilledMasterRef.current = {
                ...autoFilledMasterRef.current,
                manufacturer: '__MANUAL__',
              };
            }
          }}
          newSalt={newSalt}
          onChangeNewSalt={(val) => {
            setNewSalt(val);
            if (autoFilledMasterRef.current) {
              autoFilledMasterRef.current = {
                ...autoFilledMasterRef.current,
                salt: '__MANUAL__',
              };
            }
          }}
          newRack={newRack}
          onChangeNewRack={setNewRack}
          newPackUnit={newPackUnit}
          onChangeNewPackUnit={setNewPackUnit}
          newSchedule={newSchedule}
          onChangeNewSchedule={setNewSchedule}
          newHsn={newHsn}
          onChangeNewHsn={setNewHsn}
          inwBatchNo={inwBatchNo}
          onChangeInwBatchNo={handleInwBatchNoInput}
          inwExpiry={inwExpiry}
          onChangeInwExpiry={setInwExpiry}
          inwBatchGstRate={inwBatchGstRate}
          onChangeInwBatchGstRate={(nextGst) => {
            setInwBatchGstRate(nextGst);
            const mrpNum = parseFloat(inwMrp);
            if (Number.isFinite(mrpNum) && mrpNum > 0) {
              recomputeAutoPtrFromMrpAndGst(inwBatchNo, mrpNum, nextGst, inwGstMode);
            }
          }}
          inwUnitPerPack={inwUnitPerPack}
          onChangeInwUnitPerPack={setInwUnitPerPack}
          inwNoOfPack={inwNoOfPack}
          onChangeInwNoOfPack={setInwNoOfPack}
          inwLooseUnit={inwLooseUnit}
          onChangeInwLooseUnit={setInwLooseUnit}
          inwMrp={inwMrp}
          onChangeInwMrp={handleMrpChange}
          inwRetailRate={inwRetailRate}
          onChangeInwRetailRate={(val) => {
            setInwRetailRate(val);
            setInwRatesEdited(true);
          }}
          inwDoctorRate={inwDoctorRate}
          onChangeInwDoctorRate={(val) => {
            setInwDoctorRate(val);
            setInwRatesEdited(true);
          }}
          inwPurchaseRate={inwPurchaseRate}
          onChangeInwPurchaseRate={handlePurchaseRateChange}
          inwGstMode={inwGstMode}
          onChangeInwGstMode={(mode) => {
            setInwGstMode(mode);
            const mrpNum = parseFloat(inwMrp);
            if (Number.isFinite(mrpNum) && mrpNum > 0) {
              recomputeAutoPtrFromMrpAndGst(inwBatchNo, mrpNum, inwBatchGstRate, mode);
            }
          }}
          inwSupplier={inwSupplier}
          onChangeInwSupplier={setInwSupplier}
          inwInvoiceNo={inwInvoiceNo}
          onChangeInwInvoiceNo={setInwInvoiceNo}
          distributorSuggestions={distributorSuggestions}
          medMasterMatches={medMasterMatches}
          onApplyMasterSuggestion={(match) => applyMasterSuggestion(match)}
          inwBatchMatches={inwBatchMatches}
          onApplyBatchMemory={(rec) => applyBatchMemoryToInward(rec)}
          autoFetchingMedInfo={autoFetchingMedInfo}
          appliedBatchHint={appliedBatchHint}
          stripScanStatus={stripScanStatus}
          formError={formError}
          onOpenQuickScan={() => {
            setShowInwardModal(false);
            openQuickScanCamera();
          }}
          onClose={() => {
            setShowInwardModal(false);
            restoreReturnFocus();
          }}
          onSubmit={handleSubmitAllGrn}
        />
      )}

      {showInwardModal && !isMobileView && (
        <div className="fixed inset-0 z-50 bg-[#f4f7fa] flex flex-col">
          <form
            ref={inwardFormRef}
            onSubmit={handleSubmitAllGrn}
            onKeyDown={(e) => {
              if (e.defaultPrevented) return;
              const target = e.target as HTMLElement | null;
              const navSelector =
                'input:not([type="hidden"]):not([type="checkbox"]), select, button[type="submit"]';
              if (!target || !target.matches(navSelector)) return;
              if (target.getAttribute('aria-expanded') === 'true') return;
              if (e.key === 'Enter' && !e.shiftKey && target.tagName !== 'BUTTON') {
                e.preventDefault();
                advanceFormFieldFocus(inwardFormRef.current, target, navSelector, 1);
              } else if (
                e.key === 'ArrowDown' &&
                target.tagName !== 'SELECT' &&
                (target as HTMLInputElement).type !== 'date'
              ) {
                e.preventDefault();
                advanceFormFieldFocus(inwardFormRef.current, target, navSelector, 1);
              } else if (
                e.key === 'ArrowUp' &&
                target.tagName !== 'SELECT' &&
                (target as HTMLInputElement).type !== 'date'
              ) {
                e.preventDefault();
                advanceFormFieldFocus(inwardFormRef.current, target, navSelector, -1);
              }
            }}
            className="w-full h-full flex flex-col overflow-hidden"
          >
            {/* Top Full-Page Workspace Header */}
            <div className="px-3 sm:px-6 py-2.5 sm:py-3 bg-primary text-on-primary flex items-center justify-between gap-3 shrink-0 shadow-xs">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    setShowInwardModal(false);
                    restoreReturnFocus();
                  }}
                  aria-label="Back to Stock"
                  className="min-h-[40px] sm:h-9 px-3 rounded-lg bg-primary-container/70 hover:bg-primary-container font-mono text-[11.5px] font-bold flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <span className="material-symbols-outlined text-[17px]">arrow_back</span>
                  <span>Back to Stock</span>
                </button>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h1 className="font-bold text-[15px] sm:text-[17px] truncate">
                      Add Item / Stock (GRN)
                    </h1>
                    {grnQueue.length > 0 && (
                      <span className="px-2 py-0.5 rounded bg-secondary text-on-secondary font-mono text-[10.5px] font-bold shrink-0">
                        {grnQueue.length} queued
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {medicines.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setInwardMode((m) => (m === 'existing' ? 'new-med' : 'existing'))
                    }
                    className="h-9 px-3 rounded-lg bg-white/12 hover:bg-white/20 text-white border border-white/20 font-mono text-[11px] font-bold cursor-pointer whitespace-nowrap"
                  >
                    {inwardMode === 'existing' ? '+ New Medicine' : 'Existing Medicine'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShowInwardModal(false);
                    restoreReturnFocus();
                  }}
                  aria-label="Close Add Item"
                  className="min-w-[40px] min-h-[40px] rounded-lg hover:bg-white/10 flex items-center justify-center cursor-pointer shrink-0"
                >
                  <span className="material-symbols-outlined text-[21px]">close</span>
                </button>
              </div>
            </div>

            {/* Full-Page Scrollable 2-Column Body */}
            <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 sm:py-5">
              <div className="max-w-[1380px] w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-start">
                {/* LEFT COLUMN: Medicine Identity + Batch + Qty & Rates */}
                <div className="lg:col-span-7 flex flex-col gap-4">
                  {inwardMode === 'existing' ? (
                    (() => {
                      const targetMed = medicines.find((m) => m.id === inwMedId);
                      return (
                        <div className="p-4 rounded-xl bg-white border border-outline-variant/70 shadow-2xs flex flex-col gap-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-mono text-[10.5px] font-bold text-secondary uppercase">
                                Adding New Batch For Existing Stock Item
                              </div>
                              <div className="font-bold text-[15px] text-primary truncate mt-0.5">
                                {targetMed?.name ?? 'Selected Medicine'}
                              </div>
                              {targetMed && (
                                <div className="font-mono text-[11.5px] text-on-surface-variant truncate">
                                  {targetMed.manufacturer} · {targetMed.salt}
                                </div>
                              )}
                            </div>
                          </div>
                          <select
                            aria-label="Select existing medicine"
                            value={inwMedId}
                            onChange={(e) => {
                              const nextId = e.target.value;
                              setInwMedId(nextId);
                              const nextMed = medicines.find((m) => m.id === nextId);
                              const refB = batches.find((b) => b.medicineId === nextId);
                              if (nextMed) {
                                setInwBatchGstRate(refB?.batchGstRate ?? nextMed.gstPct);
                                setInwUnitPerPack(String(nextMed.packSize));
                              }
                              if (refB) {
                                setInwMrp(String(refB.mrp));
                                setInwPurchaseRate(String(refB.ptr));
                                setInwRetailRate(String(refB.baseRate));
                                setInwDoctorRate(
                                  String(refB.doctorRate ?? round2(refB.ptr * 1.1))
                                );
                                setInwSupplier(refB.supplierName);
                                setInwPtrManuallyEdited(false);
                              }
                              if (inwBatchNo.trim().length >= 2) {
                                resolveBatchNoPurchaseRate(
                                  inwBatchNo,
                                  refB?.mrp,
                                  refB?.batchGstRate ?? nextMed?.gstPct,
                                  nextId,
                                  nextMed?.name
                                );
                              }
                            }}
                            className="w-full h-11 px-3 rounded-lg border border-outline-variant bg-surface-container-lowest font-mono text-[13px] font-semibold text-primary focus:border-primary focus:outline-none"
                          >
                            {medicines.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.name} ({m.manufacturer}) · {m.salt}
                              </option>
                            ))}
                          </select>
                        </div>
                      );
                    })()
                  ) : (
                    <div className="p-4 sm:p-5 rounded-xl bg-white border border-outline-variant/70 shadow-2xs flex flex-col gap-3.5">
                      {/* 1. MEDICINE NAME FIRST */}
                      <div className="relative">
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <label className="block text-[12px] font-mono font-bold text-primary uppercase tracking-wide">
                            1. Medicine Name
                          </label>
                          {autoFetchingMedInfo && (
                            <span className="font-mono text-[10.5px] font-semibold text-secondary">
                              Auto-filling details...
                            </span>
                          )}
                        </div>
                        <input
                          data-inward-nav="true"
                          type="text"
                          aria-expanded={
                            showMedMasterDrop &&
                            newMedName.trim().length >= 2 &&
                            medMasterMatches.length > 0
                          }
                          value={newMedName}
                          onFocus={() => setShowMedMasterDrop(true)}
                          onBlur={() => {
                            window.setTimeout(() => setShowMedMasterDrop(false), 180);
                          }}
                          onKeyDown={(e) => {
                            if (!showMedMasterDrop || medMasterMatches.length === 0) return;
                            if (e.key === 'ArrowDown') {
                              e.preventDefault();
                              setMedMasterHighlightIdx((p) =>
                                p < 0 ? 0 : Math.min(medMasterMatches.length - 1, p + 1)
                              );
                            } else if (e.key === 'ArrowUp') {
                              e.preventDefault();
                              setMedMasterHighlightIdx((p) => Math.max(-1, p - 1));
                            } else if (e.key === 'Enter' && medMasterHighlightIdx >= 0) {
                              e.preventDefault();
                              const picked = medMasterMatches[medMasterHighlightIdx];
                              if (picked) applyMasterSuggestion(picked);
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              setShowMedMasterDrop(false);
                            }
                          }}
                          onChange={(e) => {
                            setNewMedName(e.target.value);
                            setShowMedMasterDrop(true);
                            setMedMasterHighlightIdx(-1);
                          }}
                          placeholder="Type medicine name (e.g. Dolo 650, Zenflox-OZ, Pan-D)..."
                          className="w-full h-11 px-3.5 rounded-lg border-2 border-primary/30 bg-surface-container-lowest text-[14.5px] font-bold text-[#0b2e4e] placeholder:font-normal placeholder:text-slate-400 focus:border-primary focus:outline-none"
                        />
                        {showMedMasterDrop &&
                          newMedName.trim().length >= 2 &&
                          medMasterMatches.length > 0 && (
                            <div className="absolute left-0 right-0 top-full mt-1 z-30 rounded-xl border border-outline-variant bg-surface-container-lowest shadow-xl max-h-80 overflow-y-auto divide-y divide-outline-variant/30">
                              {medMasterMatches.map((m, idx) => (
                                <button
                                  key={`${m.source}-${m.name}-${idx}`}
                                  type="button"
                                  onMouseDown={(ev) => {
                                    ev.preventDefault();
                                    applyMasterSuggestion(m);
                                  }}
                                  className={`w-full px-3.5 py-2.5 text-left cursor-pointer flex items-start justify-between gap-3 ${
                                    idx === medMasterHighlightIdx
                                      ? 'bg-primary-fixed/45'
                                      : 'hover:bg-surface-container-low'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <div className="text-[13.5px] font-bold text-primary truncate">
                                      {m.name}
                                    </div>
                                    <div className="font-mono text-[11px] text-on-surface-variant truncate mt-0.5">
                                      {m.manufacturer} · {m.salt}
                                    </div>
                                  </div>
                                  <div className="font-mono text-[11px] text-right shrink-0 tabular-nums">
                                    <div className="font-bold text-[#006c49]">
                                      {m.source === 'store'
                                        ? `In Stock · GST ${m.gstPct}%`
                                        : `GST ${m.gstPct}%`}
                                    </div>
                                    <div className="text-on-surface-variant mt-0.5">
                                      {m.packSize} {m.packUnit}
                                      {m.approxMrp ? ` · ~₹${m.approxMrp}` : ''}
                                    </div>
                                  </div>
                                </button>
                              ))}
                            </div>
                          )}
                      </div>

                      {/* 2. COMPANY & SALT COMPOSITION RIGHT BELOW NAME */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-mono font-bold text-on-surface-variant mb-1">
                            2. COMPANY / MFG
                          </label>
                          <input
                            data-inward-nav="true"
                            type="text"
                            value={newManufacturer}
                            onChange={(e) => {
                              setNewManufacturer(e.target.value);
                              if (autoFilledMasterRef.current) {
                                autoFilledMasterRef.current = {
                                  ...autoFilledMasterRef.current,
                                  manufacturer: '__MANUAL__',
                                };
                              }
                            }}
                            placeholder="Company name (e.g. Micro Labs)"
                            className="w-full h-11 px-3 rounded-lg border border-outline-variant bg-surface-container-lowest text-[13.5px] font-semibold focus:border-primary focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-mono font-bold text-on-surface-variant mb-1">
                            3. SALT COMPOSITION
                          </label>
                          <SaltAutocompleteInput
                            value={newSalt}
                            onChange={(val) => {
                              setNewSalt(val);
                              if (autoFilledMasterRef.current) {
                                autoFilledMasterRef.current = {
                                  ...autoFilledMasterRef.current,
                                  salt: '__MANUAL__',
                                };
                              }
                            }}
                            medicines={medicines}
                            medicineNameHint={newMedName}
                            placeholder="Generic salt composition"
                            ariaLabel="Salt composition for new medicine"
                            inputClassName="w-full h-11 px-3 rounded-lg border border-outline-variant bg-surface-container-lowest text-[13.5px] font-semibold"
                          />
                        </div>
                      </div>

                      {/* Rack, Unit Type, Schedule, HSN */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        <div>
                          <label className="block text-[10.5px] font-mono font-bold text-on-surface-variant mb-1">
                            RACK
                          </label>
                          <input
                            data-inward-nav="true"
                            type="text"
                            value={newRack}
                            onChange={(e) => setNewRack(e.target.value)}
                            className="w-full h-10 px-2.5 rounded-lg border border-outline-variant bg-surface-container-lowest font-mono text-[12.5px] focus:border-primary focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[10.5px] font-mono font-bold text-on-surface-variant mb-1">
                            UNIT TYPE
                          </label>
                          <select
                            data-inward-nav="true"
                            value={newPackUnit}
                            onChange={(e) => setNewPackUnit(e.target.value)}
                            className="w-full h-10 px-2 rounded-lg border border-outline-variant bg-surface-container-lowest font-mono text-[12.5px] focus:border-primary focus:outline-none"
                          >
                            {!PACK_UNIT_OPTIONS.some((u) => u.value === newPackUnit) && newPackUnit && (
                              <option value={newPackUnit}>{newPackUnit}</option>
                            )}
                            {PACK_UNIT_OPTIONS.map((unit) => (
                              <option key={unit.value} value={unit.value}>
                                {unit.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[10.5px] font-mono font-bold text-on-surface-variant mb-1">
                            SCHEDULE
                          </label>
                          <select
                            data-inward-nav="true"
                            value={newSchedule}
                            onChange={(e) => setNewSchedule(e.target.value as ScheduleType)}
                            className="w-full h-10 px-2 rounded-lg border border-outline-variant bg-surface-container-lowest font-mono text-[12.5px] focus:border-primary focus:outline-none"
                          >
                            <option value="OTC">OTC</option>
                            <option value="H">Sch H</option>
                            <option value="H1">Sch H1</option>
                            <option value="X">Sch X</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[10.5px] font-mono font-bold text-on-surface-variant mb-1">
                            HSN
                          </label>
                          <input
                            data-inward-nav="true"
                            type="text"
                            value={newHsn}
                            onChange={(e) => setNewHsn(e.target.value)}
                            placeholder="3004"
                            className="w-full h-10 px-2.5 rounded-lg border border-outline-variant bg-surface-container-lowest font-mono text-[12.5px] focus:border-primary focus:outline-none"
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Quick Strip Camera Scan Strip (Optional helper card below Medicine Identity) */}
                  <div className="p-3 rounded-xl bg-emerald-50/75 border border-emerald-300/80 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {stripLastPhotoUrl ? (
                        <img
                          src={stripLastPhotoUrl}
                          alt="Scanned strip"
                          className="w-10 h-10 rounded-lg object-cover border border-emerald-300 shrink-0"
                        />
                      ) : (
                        <span className="material-symbols-outlined text-[20px] text-[#006c49] shrink-0">
                          photo_camera
                        </span>
                      )}
                      <div className="min-w-0">
                        <div className="text-[12px] font-bold text-[#006c49] leading-tight">
                          Quick Scan Strip (Optional)
                        </div>
                        <div className="font-mono text-[10.5px] text-on-surface-variant truncate">
                          Camera detects Name, Batch, Exp &amp; MRP · Batch # auto-fills PTR
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {stripLastPhotoUrl && (
                        <button
                          type="button"
                          disabled={stripScanLoading}
                          onClick={() => void handleRotateQuickScanPhoto(90, true)}
                          title="Rotate strip photo 90° and Re-detect"
                          className="h-9 px-2.5 rounded-lg border border-sky-300 bg-white hover:bg-sky-50 text-[#0b3b60] font-mono text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          <span className="material-symbols-outlined text-[15px]">
                            rotate_90_degrees_cw
                          </span>
                          <span>Rotate</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={stripScanLoading}
                        onClick={openQuickScanCamera}
                        className="h-9 px-3 rounded-lg bg-[#006c49] hover:bg-[#00573a] text-white font-mono text-[11px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <span className="material-symbols-outlined text-[16px]">
                          {stripScanLoading ? 'hourglass_top' : 'photo_camera'}
                        </span>
                        <span>{stripScanLoading ? 'Scanning...' : 'Live Camera'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={stripScanLoading}
                        onClick={() => stripFileInputRef.current?.click()}
                        className="h-9 px-3 rounded-lg border border-emerald-300 bg-white hover:bg-emerald-50 text-[#006c49] font-mono text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <span className="material-symbols-outlined text-[15px]">upload</span>
                        <span>Photo</span>
                      </button>
                    </div>
                  </div>

                  {stripScanStatus && (
                    <div
                      className={`px-3 py-2 rounded-lg border font-mono text-[11.5px] font-semibold flex items-center justify-between gap-2 ${
                        stripScanStatus.type === 'err'
                          ? 'bg-error-container/70 border-error/40 text-on-error-container'
                          : 'bg-emerald-50 border-emerald-300 text-[#006c49]'
                      }`}
                    >
                      <span className="truncate">{stripScanStatus.text}</span>
                      <button
                        type="button"
                        onClick={() => setStripScanStatus(null)}
                        className="cursor-pointer opacity-70 hover:opacity-100"
                      >
                        <span className="material-symbols-outlined text-[15px]">close</span>
                      </button>
                    </div>
                  )}

                  {/* Batch, Expiry, GST, Qty & Rates Card */}
                  <div className="p-4 sm:p-5 rounded-xl bg-white border border-outline-variant/70 shadow-2xs flex flex-col gap-3.5">
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] font-mono font-bold text-on-surface-variant mb-1">
                    Batch No (or Scan QR)
                  </label>
                  <input
                    data-inward-nav="true"
                    type="text"
                    value={inwBatchNo}
                    onChange={(e) => handleInwBatchNoInput(e.target.value)}
                    placeholder="CT26297 / Scan QR"
                    className="w-full h-10 px-2.5 rounded-lg border border-outline-variant font-mono text-[13px] focus:border-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono font-bold text-on-surface-variant mb-1">
                    Expiry (MM/YY)
                  </label>
                  <input
                    data-inward-nav="true"
                    type="text"
                    inputMode="numeric"
                    maxLength={5}
                    value={inwExpiry}
                    onChange={(e) => setInwExpiry(formatExpiryInput(e.target.value, inwExpiry))}
                    placeholder="MM/YY"
                    className="w-full h-10 px-2.5 rounded-lg border border-outline-variant font-mono text-[13px] focus:border-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono font-bold text-on-surface-variant mb-1">
                    Batch GST Rate
                  </label>
                  <select
                    data-inward-nav="true"
                    value={inwBatchGstRate}
                    onChange={(e) => {
                      const nextGst = parseInt(e.target.value, 10) as 0 | 5 | 12 | 18;
                      setInwBatchGstRate(nextGst);
                      const mrpNum = parseFloat(inwMrp);
                      if (Number.isFinite(mrpNum) && mrpNum > 0) {
                        recomputeAutoPtrFromMrpAndGst(inwBatchNo, mrpNum, nextGst, inwGstMode);
                      }
                    }}
                    className="w-full h-10 px-2 rounded-lg border border-outline-variant bg-surface-container-lowest font-mono text-[13px] font-semibold focus:border-primary focus:outline-none"
                  >
                    <option value={0}>0% GST</option>
                    <option value={5}>5% GST</option>
                    <option value={12}>12% GST</option>
                    <option value={18}>18% GST</option>
                  </select>
                </div>
              </div>

              {appliedBatchHint && (
                <div className="px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-300 font-mono text-[11px] font-semibold text-[#006c49] flex items-center justify-between gap-2">
                  <span>{appliedBatchHint}</span>
                  <button
                    type="button"
                    onClick={() => setAppliedBatchHint(null)}
                    className="cursor-pointer opacity-75 hover:opacity-100"
                  >
                    <span className="material-symbols-outlined text-[14px]">close</span>
                  </button>
                </div>
              )}

              {inwBatchMatches.length > 0 && (
                <div className="p-2.5 rounded-xl bg-primary-fixed/25 border border-primary/30 flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-2 font-mono text-[10px] font-bold text-primary uppercase">
                    <span className="flex items-center gap-1">
                      <span className="material-symbols-outlined text-[14px]">bolt</span>
                      Batch Rate Memory Match ({inwBatchMatches.length})
                    </span>
                    <span className="text-on-surface-variant normal-case font-medium">
                      Click to auto-fill PTR, MRP, Retail, Wholesale &amp; Supplier
                    </span>
                  </div>
                  <div className="flex flex-col gap-1 max-h-36 overflow-y-auto">
                    {inwBatchMatches.map((rec, idx) => (
                      <button
                        key={`${rec.batchNo}-${rec.medicineName}-${idx}`}
                        type="button"
                        onClick={() => applyBatchMemoryToInward(rec)}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-white hover:bg-emerald-50 border border-outline-variant/60 text-left flex flex-wrap items-center justify-between gap-2 cursor-pointer transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="text-[11.5px] font-bold text-primary truncate">
                            #{rec.batchNo} · {rec.medicineName}{' '}
                            <span className="font-mono text-[10px] text-on-surface-variant font-normal">
                              ({rec.manufacturer})
                            </span>
                          </div>
                          <div className="font-mono text-[10px] text-on-surface-variant truncate tabular-nums">
                            Exp {rec.expiry} · PTR ₹{rec.ptr} · MRP ₹{rec.mrp} · Ret ₹{rec.baseRate} · Whl ₹{rec.doctorRate} · {rec.supplierName}
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded bg-[#006c49] text-white font-mono text-[10px] font-bold shrink-0">
                          Use Rates
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* UNIT PER PACK, NO. OF PACK, LOOSE UNIT IF ANY */}
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[10px] font-mono font-bold text-on-surface-variant mb-1">
                    UNIT PER PACK
                  </label>
                  <input
                    data-inward-nav="true"
                    type="text"
                    inputMode="numeric"
                    value={inwUnitPerPack}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw === '' || /^\d*$/.test(raw)) setInwUnitPerPack(raw);
                    }}
                    className="w-full h-10 px-2.5 rounded-lg border border-outline-variant font-mono text-[13px] font-semibold focus:border-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-mono font-bold text-on-surface-variant mb-1">
                    NO. OF PACK
                  </label>
                  <input
                    data-inward-nav="true"
                    type="text"
                    inputMode="numeric"
                    value={inwNoOfPack}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw === '' || /^\d*$/.test(raw)) setInwNoOfPack(raw);
                    }}
                    className="w-full h-10 px-2.5 rounded-lg border border-outline-variant font-mono text-[13px] font-bold text-primary focus:border-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-mono font-bold text-on-surface-variant mb-1">
                    LOOSE UNIT IF ANY
                  </label>
                  <input
                    data-inward-nav="true"
                    type="text"
                    inputMode="numeric"
                    value={inwLooseUnit}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw === '' || /^\d*$/.test(raw)) setInwLooseUnit(raw);
                    }}
                    className="w-full h-10 px-2.5 rounded-lg border border-outline-variant font-mono text-[13px] focus:border-primary focus:outline-none"
                  />
                </div>
              </div>

              {/* Purchase Rate, Free/Scheme, Discount */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                <div>
                  <label className="block text-[10px] font-mono font-bold text-on-surface-variant mb-1">
                    PURCHASE RATE (₹)
                  </label>
                  <input
                    data-inward-nav="true"
                    type="text"
                    inputMode="decimal"
                    value={inwPurchaseRate}
                    onChange={(e) => handlePurchaseRateChange(e.target.value)}
                    placeholder="Auto on Batch / MRP"
                    className="w-full h-10 px-2.5 rounded-lg border border-outline-variant font-mono text-[13px] font-bold text-primary focus:border-primary focus:outline-none"
                  />
                  {parseFloat(inwMrp) > 0 && (
                    <div className="mt-1 flex items-center gap-1 flex-wrap">
                      {[16, 20, 25, 30].map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          onClick={() => applyMarginPresetPtr(pct)}
                          title={`Auto-calculate PTR at ${pct}% margin below MRP`}
                          className="px-1.5 py-0.5 rounded border border-outline-variant/80 bg-surface-container-low hover:bg-emerald-50 hover:border-emerald-300 hover:text-[#006c49] font-mono text-[9.5px] font-bold text-on-surface-variant cursor-pointer transition-colors"
                        >
                          -{pct}%
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-mono font-bold text-secondary mb-1">
                    Free/Scheme
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      data-inward-nav="true"
                      type="text"
                      inputMode="decimal"
                      value={inwSchemeA}
                      onChange={(e) => {
                        const raw = e.target.value;
                        if (raw === '' || /^\d*\.?\d*$/.test(raw)) setInwSchemeA(raw);
                      }}
                      placeholder="0"
                      aria-label="Free or Scheme Base"
                      className="w-full min-w-0 h-10 px-2.5 rounded-lg border border-outline-variant bg-surface-container-lowest font-mono text-[13px] font-bold text-secondary text-center placeholder:text-on-surface-variant/45 focus:border-primary focus:outline-none"
                    />
                    <span className="font-mono font-bold text-[14px] text-on-surface shrink-0">+</span>
                    <input
                      data-inward-nav="true"
                      type="text"
                      inputMode="decimal"
                      value={inwSchemeB}
                      onChange={(e) => {
                        const raw = e.target.value;
                        if (raw === '' || /^\d*\.?\d*$/.test(raw)) setInwSchemeB(raw);
                      }}
                      placeholder="0"
                      aria-label="Free or Scheme Extra"
                      className="w-full min-w-0 h-10 px-2.5 rounded-lg border border-outline-variant bg-surface-container-lowest font-mono text-[13px] font-bold text-secondary text-center placeholder:text-on-surface-variant/45 focus:border-primary focus:outline-none"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[10px] font-mono font-bold text-on-surface-variant mb-1">
                    DISCOUNT (%)
                  </label>
                  <input
                    data-inward-nav="true"
                    type="text"
                    inputMode="decimal"
                    value={inwDiscountPct}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw === '' || /^\d*\.?\d*$/.test(raw)) setInwDiscountPct(raw);
                    }}
                    className="w-full h-10 px-2.5 rounded-lg border border-outline-variant font-mono text-[13px] focus:border-primary focus:outline-none"
                  />
                </div>
              </div>

              {/* Custom Selling Rates per Price Tier (MRP / Retail / Doctor) */}
              <div className="p-2.5 rounded-lg bg-surface-container-low border border-outline-variant/50">
                <div className="text-[10px] font-mono font-bold text-primary uppercase tracking-wider">
                  MRP &amp; Selling Prices (₹ / Pack) — Used Directly on POS Billing
                </div>
                <div className="font-mono text-[10px] text-on-surface-variant mb-1.5">
                  All GST is included in Retail Rate (defaults to Print MRP if not customized).
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10px] font-mono font-bold text-on-surface-variant mb-1">
                      PRINT MRP (₹)
                    </label>
                    <input
                      data-inward-nav="true"
                      type="text"
                      inputMode="decimal"
                      value={inwMrp}
                      onChange={(e) => handleMrpChange(e.target.value)}
                      placeholder="e.g. 165"
                      className="w-full h-10 md:h-9 px-2 rounded-lg border border-outline-variant bg-surface-container-lowest font-mono text-[13px] font-bold text-on-surface focus:border-primary focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono font-bold text-primary mb-1">
                      RETAIL RATE (₹) · INCL. GST
                    </label>
                    <input
                      data-inward-nav="true"
                      type="text"
                      inputMode="decimal"
                      value={inwRetailRate}
                      onChange={(e) => {
                        const raw = e.target.value;
                        if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
                          setInwRetailRate(raw);
                          setInwRatesEdited(true);
                        }
                      }}
                      placeholder="Same as MRP"
                      className="w-full h-10 md:h-9 px-2 rounded-lg border border-primary/50 bg-surface-container-lowest font-mono text-[13px] font-bold text-primary focus:border-primary focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono font-bold text-secondary mb-1">
                      DOCTOR RATE (₹) · INCL. GST
                    </label>
                    <input
                      data-inward-nav="true"
                      type="text"
                      inputMode="decimal"
                      value={inwDoctorRate}
                      onChange={(e) => {
                        const raw = e.target.value;
                        if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
                          setInwDoctorRate(raw);
                          setInwRatesEdited(true);
                        }
                      }}
                      className="w-full h-10 md:h-9 px-2 rounded-lg border border-secondary/40 bg-surface-container-lowest font-mono text-[13px] font-bold text-secondary focus:border-primary focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* GST (Inc/Excl) + Stockist */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-mono font-bold text-on-surface-variant mb-1">
                    GST (INC / EXCL)
                  </label>
                  <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-surface-container h-10">
                    <button
                      type="button"
                      onClick={() => {
                        setInwGstMode('excl');
                        const mrpNum = parseFloat(inwMrp);
                        if (Number.isFinite(mrpNum) && mrpNum > 0) {
                          recomputeAutoPtrFromMrpAndGst(inwBatchNo, mrpNum, inwBatchGstRate, 'excl');
                        }
                      }}
                      className={`rounded font-mono text-[11px] font-bold cursor-pointer ${
                        inwGstMode === 'excl'
                          ? 'bg-primary text-on-primary'
                          : 'text-on-surface-variant'
                      }`}
                    >
                      Exclusive
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setInwGstMode('incl');
                        const mrpNum = parseFloat(inwMrp);
                        if (Number.isFinite(mrpNum) && mrpNum > 0) {
                          recomputeAutoPtrFromMrpAndGst(inwBatchNo, mrpNum, inwBatchGstRate, 'incl');
                        }
                      }}
                      className={`rounded font-mono text-[11px] font-bold cursor-pointer ${
                        inwGstMode === 'incl'
                          ? 'bg-primary text-on-primary'
                          : 'text-on-surface-variant'
                      }`}
                    >
                      Inclusive
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-[10px] font-mono font-bold text-on-surface-variant mb-1">
                    STOCKIST / DISTRIBUTOR
                  </label>
                  <DistributorAutocomplete
                    value={inwSupplier}
                    onChange={setInwSupplier}
                    distributors={distributorSuggestions}
                    placeholder="Type distributor name..."
                    inputClassName="w-full h-10 px-3 rounded-lg border border-outline-variant bg-surface-container-lowest text-[13px] font-semibold"
                    ariaLabel="Stockist / Distributor"
                  />
                </div>
              </div>

              {/* Supplier Bill # & Bill Date */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-mono font-bold text-on-surface-variant mb-1">
                    SUPPLIER BILL / INV #
                  </label>
                  <input
                    data-inward-nav="true"
                    type="text"
                    value={inwInvoiceNo}
                    onChange={(e) => setInwInvoiceNo(e.target.value)}
                    placeholder="e.g. INV-2026-441 (auto if blank)"
                    className="w-full h-10 px-3 rounded-lg border border-outline-variant font-mono text-[13px] focus:border-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-mono font-bold text-on-surface-variant mb-1">
                    BILL DATE
                  </label>
                  <input
                    data-inward-nav="true"
                    type="date"
                    value={inwInvoiceDate}
                    onChange={(e) => setInwInvoiceDate(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-outline-variant font-mono text-[13px] focus:border-primary focus:outline-none"
                  />
                </div>
              </div>

                  </div>
                </div>

                {/* RIGHT COLUMN: Live Calculation Summary + Queued Multi-Item List */}
                <div className="lg:col-span-5 flex flex-col gap-4 lg:sticky lg:top-4">
                  {/* Live Scheme & Purchase Calculation Summary for Current Row */}
                  <div className="p-4 rounded-xl bg-white border border-outline-variant/70 shadow-2xs flex flex-col gap-2.5 font-mono text-[11.5px] tabular-nums">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-primary font-bold text-[12.5px]">
                      <span>Current Item Calculation</span>
                      <span className="text-[11px] text-secondary font-semibold">
                        {grnCalc.isValidScheme ? grnCalc.schemeLabel : 'No Scheme'}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-on-surface-variant pt-2 border-t border-outline-variant/40">
                      <div className="flex justify-between">
                        <span>Gross ({grnCalc.noOfPack}P):</span>
                        <strong className="text-on-surface">{formatINR(grnCalc.grossAmount)}</strong>
                      </div>
                      <div className="flex justify-between">
                        <span>
                          {grnCalc.schemeDiscountAmount > 0
                            ? `Scheme (${grnCalc.schemeLabel}):`
                            : 'Scheme:'}
                        </span>
                        <strong className="text-secondary">
                          {grnCalc.schemeDiscountAmount > 0
                            ? `-${formatINR(grnCalc.schemeDiscountAmount)}`
                            : '₹0.00'}
                        </strong>
                      </div>
                      <div className="flex justify-between">
                        <span>Discount ({grnCalc.discountPct}%):</span>
                        <strong className="text-secondary">
                          -{formatINR(grnCalc.discountAmount)}
                        </strong>
                      </div>
                      <div className="flex justify-between">
                        <span>
                          GST {grnCalc.gstRate}% ({inwGstMode === 'incl' ? 'Inc' : 'Excl'}):
                        </span>
                        <strong className="text-on-surface">{formatINR(grnCalc.gstAmount)}</strong>
                      </div>
                      <div className="flex justify-between">
                        <span>Stock Added:</span>
                        <strong className="text-on-surface">
                          {grnCalc.totalPacksIntoStock} Pack
                          {grnCalc.remLooseUnits > 0 ? ` + ${grnCalc.remLooseUnits}U` : ''}
                        </strong>
                      </div>
                      <div className="flex justify-between">
                        <span>Net Rate / Pack:</span>
                        <strong className="text-primary">
                          {formatINR(grnCalc.effectiveRatePerPack)}
                        </strong>
                      </div>
                    </div>
                    <div className="pt-2 border-t border-outline-variant/40 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-primary">
                        Before GST: {formatINR(grnCalc.taxableValue)}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-primary">With GST:</span>
                        <strong className="text-[16px] font-extrabold text-secondary">
                          {formatINR(grnCalc.netPayable)}
                        </strong>
                      </div>
                    </div>
                  </div>

                  {formError && (
                    <div className="px-3.5 py-2.5 rounded-xl bg-error-container text-on-error-container font-mono text-[11.5px] font-semibold">
                      {formError}
                    </div>
                  )}

                  {/* Queued Multi-Item GRN List */}
                  {grnQueue.length > 0 ? (
                    <div className="rounded-xl border border-outline-variant/70 bg-white shadow-2xs overflow-hidden">
                      <div className="px-4 py-2.5 bg-surface-container flex flex-wrap items-center justify-between gap-2 font-mono text-[11.5px] font-bold text-primary">
                        <span>Added GRN Items ({grnQueue.length})</span>
                        <span className="text-secondary tabular-nums">
                          Total: {formatINR(queueTotalAmount)}
                        </span>
                      </div>
                      <div className="divide-y divide-outline-variant/30 max-h-80 overflow-y-auto">
                        {grnQueue.map((item, idx) => (
                          <div key={item.queueId} className="px-3.5 py-2.5 flex flex-col gap-1.5">
                            <div className="flex items-start justify-between gap-2 text-[12.5px]">
                              <div className="min-w-0 flex-1">
                                <div className="font-bold text-on-surface truncate">
                                  {idx + 1}. {item.displayName}
                                </div>
                                <div className="font-mono text-[10.5px] text-on-surface-variant tabular-nums">
                                  #{item.batchNo} · Exp {item.expiry} · {item.totalPacksIntoStock}{' '}
                                  Pack
                                  {item.remLooseUnits > 0 ? `+${item.remLooseUnits}U` : ''}
                                  {item.scheme ? ` · Sch ${item.scheme}` : ''}
                                  {` · Rtl ₹${item.retailRate} / Whl ₹${item.doctorRate}`}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  setGrnQueue((prev) =>
                                    prev.filter((q) => q.queueId !== item.queueId)
                                  )
                                }
                                aria-label={`Remove ${item.displayName}`}
                                className="min-w-[36px] min-h-[36px] flex items-center justify-center p-1 rounded text-error hover:bg-error-container cursor-pointer shrink-0"
                              >
                                <span className="material-symbols-outlined text-[18px]">close</span>
                              </button>
                            </div>
                            <div className="px-2.5 py-1.5 rounded-lg bg-surface-container-low border border-outline-variant/40 flex flex-wrap items-center justify-between gap-2 font-mono text-[10.5px] tabular-nums">
                              <span className="text-on-surface-variant">
                                Gross {formatINR(item.grossAmount)} · Net/P {formatINR(item.netRate)}
                              </span>
                              <span className="font-extrabold text-[12px] text-primary">
                                {formatINR(item.netPurchaseAmount)}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="p-4 rounded-xl border border-dashed border-outline-variant bg-white/80 text-center flex flex-col gap-1">
                      <p className="font-mono text-[11.5px] font-bold text-primary">
                        Multi-Item Bill Queue Empty
                      </p>
                      <p className="text-[12px] text-on-surface-variant">
                        Fill one medicine and click <strong>Submit GRN</strong> directly, or click{' '}
                        <strong>+ Add Item</strong> to queue multiple items from the same invoice.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Bottom Sticky Full-Width Dual Action Bar */}
            <div className="px-3 sm:px-6 py-3 border-t border-outline-variant/60 bg-white shrink-0">
              <div className="max-w-[1380px] w-full mx-auto grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={handleAddToQueue}
                  className="min-h-[44px] px-4 rounded-lg bg-primary text-on-primary font-mono text-[12.5px] font-bold flex items-center justify-center gap-1.5 hover:bg-primary-container cursor-pointer focus:ring-2 focus:ring-primary focus:outline-none"
                >
                  <span className="material-symbols-outlined text-[18px]">add_circle</span>
                  <span>
                    + Add Item ({grnQueue.length} in list)
                    {!forceMobileView && <span className="hidden md:inline"> · F4</span>}
                  </span>
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] px-4 rounded-lg bg-secondary text-on-secondary font-mono text-[12.5px] font-bold flex items-center justify-center gap-1.5 cursor-pointer focus:ring-2 focus:ring-[#006c49] focus:outline-none"
                >
                  <span className="material-symbols-outlined text-[18px]">check_circle</span>
                  <span>
                    Submit {pendingSubmitCount > 1 ? `All (${pendingSubmitCount})` : 'GRN'} ·{' '}
                    {formatINR(pendingSubmitTotal)}
                    {!forceMobileView && <span className="hidden md:inline"> · F10</span>}
                  </span>
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Shared hidden strip file input for Quick Scan & Add Item (allows Gallery & Camera choice) */}
      <input
        ref={stripFileInputRef}
        type="file"
        accept="image/*"
        onChange={(e) => void handleStripPhotoChange(e)}
        className="hidden"
      />
      <input
        ref={nativeCameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => void handleStripPhotoChange(e)}
        className="hidden"
      />

      {/* Quick Scan Live Camera + Rotate Review Modal (Stitch Mobile OR Desktop) */}
      {showQuickScanCamera && isMobileView && (
        <MobileScannerFlowModal
          videoRef={quickScanVideoRef}
          canvasRef={quickScanCanvasRef}
          streamRef={quickScanStreamRef}
          videoReady={quickScanVideoReady}
          onVideoReady={() => setQuickScanVideoReady(true)}
          streamError={quickScanStreamError}
          onRetryCamera={() => {
            setQuickScanStreamError(null);
            setCameraRetryNonce((n) => n + 1);
          }}
          onOpenNativeCamera={() => nativeCameraInputRef.current?.click()}
          capturedUrl={quickScanCapturedUrl}
          onRescan={() => resetQuickScanMultiState()}
          photoError={quickScanPhotoError}
          scanLoading={stripScanLoading}
          scanCompleted={mobileScanCompleted}
          sidesScanned={liveMultiScan.sidesScanned}
          lastScanDeltaNote={lastScanDeltaNote}
          autoMode={quickScanAutoMode}
          onToggleAutoMode={() => {
            autoCapturedOnceRef.current = false;
            setQuickScanStability(0);
            setQuickScanAutoMode((prev) => !prev);
          }}
          stability={quickScanStability}
          liveHint={quickScanLiveHint}
          checklistPreview={{
            medicineName:
              liveMultiScan.medicineName ||
              pendingMobileReviewDraft?.medicineName ||
              (inwardMode === 'existing'
                ? medicines.find((m) => m.id === inwMedId)?.name ?? ''
                : newMedName),
            manufacturer:
              liveMultiScan.manufacturer ||
              pendingMobileReviewDraft?.manufacturer ||
              (inwardMode === 'existing'
                ? medicines.find((m) => m.id === inwMedId)?.manufacturer ?? ''
                : newManufacturer),
            salt:
              liveMultiScan.salt ||
              pendingMobileReviewDraft?.salt ||
              (inwardMode === 'existing'
                ? medicines.find((m) => m.id === inwMedId)?.salt ?? ''
                : newSalt),
            batchNo:
              liveMultiScan.batchNo ||
              pendingMobileReviewDraft?.batchNo ||
              inwBatchNo,
            expiry:
              liveMultiScan.expiry ||
              pendingMobileReviewDraft?.expiry ||
              (inwExpiry && inwBatchNo ? inwExpiry : ''),
            mfgDate:
              liveMultiScan.mfgDate ||
              pendingMobileReviewDraft?.mfgDate ||
              inwMfgDate,
            mrpText:
              liveMultiScan.mrp > 0
                ? `₹${liveMultiScan.mrp}`
                : pendingMobileReviewDraft?.mrp
                ? `₹${pendingMobileReviewDraft.mrp}`
                : inwMrp
                ? `₹${inwMrp}`
                : '',
          }}
          onCaptureNow={() => void handleQuickScanCapture()}
          onDetectCaptured={() => void handleDetectCapturedQuickScan()}
          onRotatePhoto={(deg) => void handleRotateQuickScanPhoto(deg, false)}
          onOpenGallery={() => stripFileInputRef.current?.click()}
          onManualAdd={openAddItemModal}
          onBarcodeDetected={handleMobileBarcodeDetected}
          onReviewStrip={handleOpenReviewFromMobileScanner}
          onClose={() => {
            quickScanSessionRef.current += 1;
            scanInFlightRef.current = false;
            setStripScanLoading(false);
            setQuickScanCapturedUrl(null);
            setQuickScanPhotoError(null);
            setMobileScanCompleted(false);
            setPendingMobileReviewDraft(null);
            setShowQuickScanCamera(false);
            restoreReturnFocus();
          }}
        />
      )}

      {showQuickScanCamera && !isMobileView && (() => {
        const matchedMedDesktop =
          inwardMode === 'existing' && inwMedId
            ? medicines.find((m) => m.id === inwMedId)
            : undefined;
        const dName = liveMultiScan.medicineName || matchedMedDesktop?.name || newMedName;
        const rawDComp =
          liveMultiScan.manufacturer ||
          matchedMedDesktop?.manufacturer ||
          newManufacturer;
        const dComp =
          rawDComp && rawDComp.trim().toLowerCase() !== 'generic' ? rawDComp.trim() : '';
        const dSalt = liveMultiScan.salt || matchedMedDesktop?.salt || newSalt;
        const dBatch = liveMultiScan.batchNo || inwBatchNo;
        const dExp = liveMultiScan.expiry || inwExpiry;
        const dMrp = liveMultiScan.mrp > 0 ? `₹${liveMultiScan.mrp}` : inwMrp ? `₹${inwMrp}` : '';
        const desktopFetchedCount = [dName, dComp, dBatch, dExp, dMrp, dSalt].filter(
          (v) => Boolean(v && v.trim())
        ).length;
        const desktopHasAny = desktopFetchedCount > 0;

        return (
        <div className="fixed inset-0 z-50 bg-slate-950/80 md:backdrop-blur-xs flex items-end md:items-center justify-center p-0 md:p-4">
          <div className="w-full md:max-w-2xl bg-white rounded-t-2xl md:rounded-2xl border border-outline-variant shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="px-4 py-3 bg-[#0b2e4e] text-white flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="material-symbols-outlined text-[20px] text-emerald-300 shrink-0">
                  photo_camera
                </span>
                <div className="min-w-0">
                  <div className="text-[14px] font-bold truncate">
                    Quick Scan · Live Box &amp; Strip Camera
                  </div>
                  <div className="font-mono text-[10px] text-slate-200 truncate">
                    Front dikhayein (Name, Company) · phir box ghumayein (Batch, Exp, MRP)
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="px-2 py-0.5 rounded-full bg-white/15 font-mono text-[10.5px] font-bold tabular-nums">
                  {desktopFetchedCount}/6
                </span>
                {!quickScanCapturedUrl && !quickScanStreamError && (
                  <button
                    type="button"
                    onClick={() => {
                      autoCapturedOnceRef.current = false;
                      setQuickScanStability(0);
                      setQuickScanAutoMode((prev) => !prev);
                    }}
                    className={`h-8 px-2.5 rounded-lg font-mono text-[10.5px] font-bold cursor-pointer border ${
                      quickScanAutoMode
                        ? 'bg-emerald-500/25 border-emerald-300/60 text-emerald-100'
                        : 'bg-white/10 border-white/25 text-slate-200'
                    }`}
                  >
                    {quickScanAutoMode ? 'Auto: ON' : 'Manual Mode'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    quickScanSessionRef.current += 1;
                    scanInFlightRef.current = false;
                    setStripScanLoading(false);
                    setQuickScanCapturedUrl(null);
                    setQuickScanPhotoError(null);
                    setShowQuickScanCamera(false);
                    restoreReturnFocus();
                  }}
                  aria-label="Close Quick Scan"
                  className="w-9 h-9 rounded-lg hover:bg-white/10 flex items-center justify-center cursor-pointer shrink-0"
                >
                  <span className="material-symbols-outlined text-[20px]">close</span>
                </button>
              </div>
            </div>

            <div className="relative bg-slate-950 aspect-[16/10] w-full overflow-hidden flex items-center justify-center shrink-0">
              {quickScanCapturedUrl ? (
                <div className="relative w-full h-full flex items-center justify-center p-2 bg-slate-900">
                  <img
                    src={quickScanCapturedUrl}
                    alt="Captured strip preview"
                    className="max-w-full max-h-full object-contain rounded-lg"
                  />
                  {/* Quick Rotate Floating Strip Bar */}
                  {!stripScanLoading && (
                    <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-950/85 border border-white/20 shadow-lg">
                      <button
                        type="button"
                        onClick={() => void handleRotateQuickScanPhoto(-90, false)}
                        className="h-8 px-2.5 rounded-lg bg-white/15 hover:bg-white/25 text-white font-mono text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[16px]">rotate_90_degrees_ccw</span>
                        <span>Left</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRotateQuickScanPhoto(90, false)}
                        className="h-8 px-2.5 rounded-lg bg-white/15 hover:bg-white/25 text-white font-mono text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[16px]">rotate_90_degrees_cw</span>
                        <span>Right</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRotateQuickScanPhoto(180, false)}
                        className="h-8 px-2.5 rounded-lg bg-white/15 hover:bg-white/25 text-white font-mono text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[16px]">flip_camera_android</span>
                        <span>180°</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : quickScanStreamError ? (
                <div className="p-6 text-center max-w-sm flex flex-col items-center gap-3">
                  <span className="material-symbols-outlined text-[36px] text-amber-300">
                    no_photography
                  </span>
                  <p className="text-[12.5px] text-slate-200 font-medium leading-snug">
                    {quickScanStreamError}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      disabled={stripScanLoading}
                      onClick={() => {
                        setQuickScanStreamError(null);
                        setCameraRetryNonce((n) => n + 1);
                      }}
                      className="min-h-[40px] px-4 rounded-xl bg-[#006c49] hover:bg-[#00573a] text-white font-mono text-[12px] font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <span className="material-symbols-outlined text-[18px]">videocam</span>
                      <span>Allow Camera</span>
                    </button>
                    <button
                      type="button"
                      disabled={stripScanLoading}
                      onClick={() => stripFileInputRef.current?.click()}
                      className="min-h-[40px] px-3.5 rounded-xl bg-white/15 hover:bg-white/25 text-white font-mono text-[12px] font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <span className="material-symbols-outlined text-[18px]">add_photo_alternate</span>
                      <span>Choose Photo</span>
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <video
                    ref={quickScanVideoRef}
                    playsInline
                    muted
                    autoPlay
                    onLoadedMetadata={() => {
                      if (quickScanVideoRef.current && quickScanVideoRef.current.videoWidth > 0) {
                        setQuickScanVideoReady(true);
                      }
                    }}
                    onCanPlay={() => setQuickScanVideoReady(true)}
                    onPlaying={() => setQuickScanVideoReady(true)}
                    className="absolute inset-0 w-full h-full object-cover"
                  />
                  {/* Non-blocking live scan badge */}
                  {stripScanLoading && (
                    <div className="absolute top-3 left-3 z-20 px-3 py-1 rounded-full bg-slate-950/85 border border-emerald-400/60 text-emerald-200 font-mono text-[11px] font-bold flex items-center gap-1.5">
                      <span className="material-symbols-outlined text-[15px] animate-spin">
                        progress_activity
                      </span>
                      <span>Reading current side...</span>
                    </div>
                  )}
                  {!stripScanLoading && lastScanDeltaNote && (
                    <div className="absolute top-3 left-3 z-10 px-3 py-1 rounded-full bg-emerald-900/90 border border-emerald-400/50 text-emerald-100 font-mono text-[11px] font-bold">
                      {lastScanDeltaNote}
                    </div>
                  )}
                  {/* Framing guide reticle with Auto-Detect stability bar */}
                  <div
                    className={`pointer-events-none absolute inset-3 sm:inset-5 border-2 rounded-xl flex flex-col items-center justify-end pb-2 px-2 transition-colors ${
                      quickScanStability >= 3
                        ? 'border-emerald-400 shadow-[0_0_0_9999px_rgba(2,6,23,0.22)]'
                        : 'border-dashed border-emerald-400/80'
                    }`}
                  >
                    {quickScanAutoMode && quickScanStability > 0 && !stripScanLoading && (
                      <div className="w-36 h-1.5 rounded-full bg-slate-900/70 overflow-hidden mb-1.5 border border-white/20">
                        <div
                          className="h-full bg-emerald-400 transition-all duration-200"
                          style={{ width: `${(quickScanStability / 4) * 100}%` }}
                        />
                      </div>
                    )}
                    <span className="max-w-full px-2.5 py-1 rounded-md bg-slate-950/80 text-emerald-200 font-mono text-[10.5px] font-semibold text-center leading-tight break-words">
                      {quickScanLiveHint}
                    </span>
                  </div>
                </>
              )}

              {stripScanLoading && quickScanCapturedUrl && (
                <div className="absolute inset-0 bg-slate-950/75 flex flex-col items-center justify-center gap-2.5 text-white px-4 text-center">
                  <span className="material-symbols-outlined text-[34px] text-emerald-300 animate-spin">
                    progress_activity
                  </span>
                  <div className="text-[14px] font-bold">Detecting Name, Company, Batch, Exp &amp; MRP...</div>
                </div>
              )}
              <canvas ref={quickScanCanvasRef} className="hidden" />
            </div>

            {/* Live Multi-Side Checklist Grid */}
            <div className="px-4 py-2.5 bg-white border-t border-slate-200 grid grid-cols-2 sm:grid-cols-3 gap-2 shrink-0">
              {[
                { label: 'Medicine Name', value: dName },
                { label: 'Company', value: dComp },
                { label: 'Batch No.', value: dBatch },
                { label: 'Expiry Date', value: dExp },
                { label: 'MRP', value: dMrp },
                { label: 'Salt / Formula', value: dSalt },
              ].map((cell) => {
                const ok = Boolean(cell.value && cell.value.trim());
                return (
                  <div
                    key={cell.label}
                    className={`px-2.5 py-1.5 rounded-lg border text-left ${
                      ok
                        ? 'bg-emerald-50/70 border-emerald-200'
                        : 'bg-slate-50 border-slate-200/80'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-mono text-[9.5px] uppercase tracking-wider text-slate-500 font-bold">
                        {cell.label}
                      </span>
                      <span
                        className={`material-symbols-outlined text-[14px] ${
                          ok ? 'text-[#006c49]' : 'text-slate-300'
                        }`}
                      >
                        {ok ? 'check_circle' : 'schedule'}
                      </span>
                    </div>
                    <div
                      className={`text-[12px] font-mono truncate mt-0.5 ${
                        ok ? 'font-bold text-[#0b2e4e]' : 'text-slate-400'
                      }`}
                    >
                      {ok ? cell.value : 'Pending...'}
                    </div>
                  </div>
                );
              })}
            </div>

            {quickScanPhotoError && (
              <div className="px-4 py-2 bg-amber-50 border-t border-amber-300 text-amber-950 font-mono text-[11px] font-semibold flex items-center gap-2 shrink-0">
                <span className="material-symbols-outlined text-[16px] text-amber-700 shrink-0">warning</span>
                <span>{quickScanPhotoError}</span>
              </div>
            )}

            <div className="p-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <button
                type="button"
                disabled={stripScanLoading && Boolean(quickScanCapturedUrl)}
                onClick={() => stripFileInputRef.current?.click()}
                className="min-h-[40px] px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-[#0b2e4e] font-mono text-[11.5px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-[17px]">photo_library</span>
                <span>Photo</span>
              </button>
              <div className="flex flex-wrap items-center gap-2 ml-auto">
                {quickScanCapturedUrl ? (
                  <>
                    <button
                      type="button"
                      disabled={stripScanLoading}
                      onClick={() => resetQuickScanMultiState()}
                      className="min-h-[40px] px-3.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-mono text-[11.5px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <span className="material-symbols-outlined text-[17px]">photo_camera</span>
                      <span>Retake</span>
                    </button>
                    <button
                      type="button"
                      disabled={stripScanLoading}
                      onClick={() => void handleDetectCapturedQuickScan()}
                      className="min-h-[40px] px-4 rounded-xl bg-[#006c49] hover:bg-[#00573a] text-white font-mono text-[12px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-sm whitespace-nowrap"
                    >
                      <span className="material-symbols-outlined text-[18px]">document_scanner</span>
                      <span>{stripScanLoading ? 'Detecting...' : 'Detect Strip'}</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => resetQuickScanMultiState()}
                      className="min-h-[40px] px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-mono text-[11.5px] font-bold cursor-pointer whitespace-nowrap"
                    >
                      Reset
                    </button>
                    {!quickScanStreamError && (
                      <button
                        type="button"
                        disabled={stripScanLoading || !quickScanVideoReady}
                        onClick={() => void handleQuickScanCapture()}
                        className="min-h-[40px] px-3.5 rounded-xl border border-[#006c49]/40 bg-emerald-50 hover:bg-emerald-100 text-[#006c49] font-mono text-[11.5px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <span className="material-symbols-outlined text-[17px]">shutter_speed</span>
                        <span>
                          {stripScanLoading
                            ? 'Reading...'
                            : desktopHasAny
                            ? '+ Scan Side'
                            : 'Scan Now'}
                        </span>
                      </button>
                    )}
                    {desktopHasAny ? (
                      <button
                        type="button"
                        onClick={() => {
                          quickScanSessionRef.current += 1;
                          scanInFlightRef.current = false;
                          setStripScanLoading(false);
                          setQuickScanCapturedUrl(null);
                          setShowQuickScanCamera(false);
                          setShowInwardModal(true);
                        }}
                        className="min-h-[40px] px-4 rounded-xl bg-[#006c49] hover:bg-[#00573a] text-white font-mono text-[12px] font-bold flex items-center gap-1.5 cursor-pointer shadow-sm whitespace-nowrap"
                      >
                        <span className="material-symbols-outlined text-[18px]">check_circle</span>
                        <span>Use Details ({desktopFetchedCount}/6)</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={stripScanLoading}
                        onClick={openAddItemModal}
                        className="min-h-[40px] px-3.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-mono text-[11.5px] font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        Manual Add
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
        );
      })()}

      {/* Stitch Scanned Item Review Screen (Mobile) */}
      {mobileReviewDraft && (
        <MobileScannedReviewScreen
          draft={mobileReviewDraft}
          medicines={medicines}
          distributorSuggestions={distributorSuggestions}
          scanLoading={stripScanLoading}
          onChangeDraft={setMobileReviewDraft}
          onRotateRedetect={() => {
            if (!mobileReviewDraft.photoUrl) return;
            void (async () => {
              try {
                const rotated = await rotateImageUrl90(mobileReviewDraft.photoUrl!, true);
                setMobileReviewDraft((prev) =>
                  prev ? { ...prev, photoUrl: rotated.dataUrl } : prev
                );
                const commaIdx = rotated.dataUrl.indexOf(',');
                const b64 =
                  commaIdx >= 0 ? rotated.dataUrl.slice(commaIdx + 1) : rotated.dataUrl;
                await scanStripBase64(b64, 'image/jpeg', rotated.dataUrl);
              } catch {
                // ignore rotation failure
              }
            })();
          }}
          onRescan={() => {
            setMobileReviewDraft(null);
            openQuickScanCamera();
          }}
          onSubmit={handleSubmitMobileReview}
        />
      )}

      {/* Bottom-Right Floating + Speed-Dial Action Button */}
      {showAddMenu && (
        <div
          onClick={() => {
            setShowAddMenu(false);
            restoreReturnFocus();
          }}
          className={`fixed inset-0 z-20 ${
            isMobileView ? 'bg-[#171D1C]/25' : 'bg-primary/20 backdrop-blur-[1px]'
          }`}
          aria-hidden="true"
        />
      )}
      <div className="fixed bottom-20 md:bottom-6 right-4 md:right-6 z-30 flex flex-col items-end gap-2.5">
        {showAddMenu && (
          <div ref={addMenuRef} className="flex flex-col items-end gap-2 mb-1">
            {isMobileView ? (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={openQuickScanCamera}
                  className="flex items-center gap-3 pl-3.5 pr-4 py-2.5 rounded-full bg-white border border-[#BCC9C7] text-[#171D1C] shadow-md hover:bg-[#F0F5F3] cursor-pointer transition-colors"
                >
                  <span className="w-8 h-8 rounded-full bg-[#EAF1FF] text-[#00325A] flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                      photo_camera
                    </span>
                  </span>
                  <span className="text-left">
                    <span className="block text-[13px] font-semibold text-[#171D1C] leading-tight whitespace-nowrap">
                      Quick Scan Camera
                    </span>
                    <span className="block text-[11.5px] text-[#3D4948] leading-tight whitespace-nowrap">
                      Scan strip or barcode
                    </span>
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={openAddItemModal}
                  className="flex items-center gap-3 pl-3.5 pr-4 py-2.5 rounded-full bg-white border border-[#BCC9C7] text-[#171D1C] shadow-md hover:bg-[#F0F5F3] cursor-pointer transition-colors"
                >
                  <span className="w-8 h-8 rounded-full bg-[#E6F3F1] text-[#003734] flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                      medication
                    </span>
                  </span>
                  <span className="text-left">
                    <span className="block text-[13px] font-semibold text-[#171D1C] leading-tight whitespace-nowrap">
                      Add New Item
                    </span>
                    <span className="block text-[11.5px] text-[#3D4948] leading-tight whitespace-nowrap">
                      Enter medicine &amp; MRP
                    </span>
                  </span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={openQuickScanCamera}
                  className="min-h-[46px] px-4 py-2.5 rounded-xl bg-secondary text-on-secondary shadow-lg font-mono text-[12px] font-bold flex items-center gap-2 cursor-pointer hover:brightness-110 whitespace-nowrap border border-on-secondary/15 focus:ring-2 focus:ring-white focus:outline-none"
                >
                  <span className="material-symbols-outlined text-[19px]">photo_camera</span>
                  <span>Quick Scan · Camera</span>
                </button>
                <button
                  type="button"
                  onClick={openAddItemModal}
                  className="min-h-[46px] px-4 py-2.5 rounded-xl bg-primary text-on-primary shadow-lg font-mono text-[12px] font-bold flex items-center gap-2 cursor-pointer hover:bg-primary-container whitespace-nowrap border border-on-primary/15 focus:ring-2 focus:ring-white focus:outline-none"
                >
                  <span className="material-symbols-outlined text-[19px]">inventory_2</span>
                  <span>
                    Add Item{!forceMobileView && <span className="hidden md:inline"> · F4</span>}
                  </span>
                </button>
              </>
            )}
          </div>
        )}
        <button
          type="button"
          onClick={() => setShowAddMenu((prev) => !prev)}
          aria-expanded={showAddMenu}
          aria-label={showAddMenu ? 'Close stock actions' : 'Quick Scan or Add Item'}
          title="Quick Scan / Add Item"
          className={
            isMobileView
              ? `w-14 h-14 rounded-full shadow-lg flex items-center justify-center cursor-pointer transition-transform ${
                  showAddMenu
                    ? 'bg-[#003734] text-white rotate-45'
                    : 'bg-[#006763] text-white hover:bg-[#003734]'
                }`
              : `w-14 h-14 rounded-2xl shadow-xl flex items-center justify-center cursor-pointer transition-all ${
                  showAddMenu
                    ? 'bg-primary text-on-primary rotate-45'
                    : 'bg-secondary text-on-secondary hover:scale-105'
                }`
          }
        >
          <span className="material-symbols-outlined text-[28px]">add</span>
        </button>
      </div>
    </div>
  );
};
