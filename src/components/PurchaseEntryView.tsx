import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Medicine, MedicineBatch, ScheduleType, StockistPayable } from '../types/pharmacy';
import { calculateSchemePurchase, formatExpiryInput, formatINR, round2 } from '../utils/billing';
import { BatchMemoryRecord, lookupBatchMatches, parseGs1PharmaBarcode } from '../utils/batchMemory';
import { loadAllLedgerProfiles, MargAccountGroup } from '../utils/ledgerProfiles';
import { isMissingOrPlaceholderSalt, lookupMedicineSaltsApi } from '../utils/saltLookup';
import {
  findInstantMedicineMatch,
  MasterSearchMatch,
  searchMedicineMaster,
} from '../data/indianMedicineMaster';
import { DistributorAutocomplete, buildDistributorSuggestions } from './DistributorAutocomplete';
import { SaltAutocompleteInput } from './SaltAutocompleteInput';
import { InwardBatchPayload, NewMedicinePayload } from './StockInventoryView';
import { TableColumnSpec, useAdjustableTableColumns } from '../utils/tableColumnSizing';
import { TableSizeControls } from './TableSizeControls';
import { useScreenWakeLock } from '../hooks/useScreenWakeLock';
import { DRAFT_KEYS, clearDraft, saveDraft, usePageHideFlush } from '../utils/draftStorage';

const PURCHASE_ENTRY_DRAFT_KEY = DRAFT_KEYS.PURCHASE_ENTRY_DRAFT;

const PURCHASE_TABLE_COLS: readonly TableColumnSpec[] = [
  { key: 'idx', label: '#', defaultWidth: 38, minWidth: 32, maxWidth: 56 },
  { key: 'product', label: 'PRODUCT & MAPPING', defaultWidth: 240, minWidth: 160, maxWidth: 480 },
  { key: 'batch', label: 'BATCH', defaultWidth: 96, minWidth: 70, maxWidth: 190 },
  { key: 'exp', label: 'EXP', defaultWidth: 68, minWidth: 56, maxWidth: 115 },
  { key: 'qty', label: 'QTY', defaultWidth: 62, minWidth: 48, maxWidth: 115 },
  { key: 'free', label: 'FREE', defaultWidth: 60, minWidth: 46, maxWidth: 110 },
  { key: 'ptr', label: 'P.RATE', defaultWidth: 82, minWidth: 62, maxWidth: 150 },
  { key: 'disc', label: 'DIS%', defaultWidth: 58, minWidth: 46, maxWidth: 110 },
  { key: 'mrp', label: 'MRP', defaultWidth: 82, minWidth: 62, maxWidth: 150 },
  { key: 'retail', label: 'RETAIL', defaultWidth: 82, minWidth: 62, maxWidth: 150 },
  { key: 'whl', label: 'WHL', defaultWidth: 82, minWidth: 62, maxWidth: 150 },
  { key: 'amount', label: 'AMOUNT', defaultWidth: 98, minWidth: 76, maxWidth: 180 },
];

const PACK_UNIT_OPTIONS = [
  'Tab',
  'Cap',
  'Syp',
  'Susp',
  'Drop',
  'Inj',
  'Oint',
  'Gel',
  'Powder',
  'Sachet',
  'Bottle',
  'Tube',
  'Pack',
  'Pcs',
];

export interface ExtractedBillTransferPayload {
  supplierName: string;
  invoiceNo: string;
  billDateIso: string;
  gstIncludedInPtr: boolean;
  billDiscountAmt?: string;
  roundOffAmt?: string;
  printedBillNetAmt?: string;
  markBillSettled?: boolean;
  items: Array<{
    matchedMedicineId: string;
    medicineName: string;
    manufacturer: string;
    salt: string;
    hsn: string;
    batchNo: string;
    expiry: string;
    gstRate: 0 | 5 | 12 | 18;
    unitPerPack: number;
    packUnit: string;
    noOfPack: number;
    looseUnit: number;
    freePacks: number;
    scheme: string;
    purchaseRate: number;
    discountPct: number;
    mrp: number;
    retailRate: number;
    doctorRate: number;
    schedule: ScheduleType;
  }>;
}

export interface PurchaseSheetRow {
  rowId: string;
  matchedMedicineId: string;
  medicineName: string;
  manufacturer: string;
  salt: string;
  hsn: string;
  rack: string;
  packSize: number;
  packUnit: string;
  schedule: ScheduleType;
  batchNo: string;
  expiry: string;
  noOfPack: number;
  looseUnit: number;
  freePacks: number;
  scheme: string;
  purchaseRate: number;
  discountPct: number;
  gstRate: 0 | 5 | 12 | 18;
  mrp: number;
  retailRate: number;
  doctorRate: number;
  metaEdited?: boolean;
}

interface PurchaseEntryViewProps {
  medicines: Medicine[];
  batches: MedicineBatch[];
  stockists: StockistPayable[];
  totalBillsCount?: number;
  incomingTransfer?: { payload: ExtractedBillTransferPayload; nonce: number } | null;
  onBulkInwardGrn: (items: Array<InwardBatchPayload | NewMedicinePayload>) => void;
  onOpenBillUpload: () => void;
  onOpenCreateLedger?: (opts?: { group?: MargAccountGroup; supplierName?: string }) => void;
  onOpenAllBills?: () => void;
  forceMobileView?: boolean;
}

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = () => setIsDesktop(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return isDesktop;
}

function getTodayIsoDate(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function formatIsoToDisplayDate(iso: string): string {
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  const [yyyy, mm, dd] = parts;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthLabel = months[Math.max(0, Math.min(11, parseInt(mm, 10) - 1))] ?? mm;
  return `${dd}-${monthLabel}-${yyyy}`;
}

function formatMargDateTime(now: Date): { dateSlash: string; dayShort: string; timeStr: string } {
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yyyy = now.getFullYear();
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const hh = String(now.getHours()).padStart(2, '0');
  const min = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  return {
    dateSlash: `${dd}/${mm}/${yyyy}`,
    dayShort: days[now.getDay()],
    timeStr: `${hh}:${min}:${ss}`,
  };
}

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

function makeDefaultExpiryMmYy(): string {
  const d = new Date();
  d.setFullYear(d.getFullYear() + 2);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yy = String(d.getFullYear()).slice(-2);
  return `${mm}/${yy}`;
}

function parseSchemeFreePacks(schemeRaw: string, fallbackFree: number): number {
  const cleaned = schemeRaw.trim().replace(/\s+/g, '');
  if (cleaned.includes('+')) {
    const [, b = ''] = cleaned.split('+');
    const bNum = parseFloat(b);
    return Number.isFinite(bNum) && bNum >= 0 ? bNum : fallbackFree;
  }
  return fallbackFree;
}

function createRowId(): string {
  return `pr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

interface ComputedRowMetrics {
  grossAmount: number;
  discountAmount: number;
  taxableValue: number;
  gstAmount: number;
  netPayable: number;
  effectiveRatePerPack: number;
  schemeLabel: string;
}

function computePurchaseRowMetrics(row: PurchaseSheetRow, gstMode: 'excl' | 'incl'): ComputedRowMetrics {
  const packSize = Math.max(1, Math.round(row.packSize || 10));
  const schemeRaw = row.scheme.trim() || (row.freePacks > 0 ? `+${row.freePacks}` : '');
  const calc = calculateSchemePurchase({
    schemeRaw,
    schemeMode: 'free-qty',
    unitPerPack: packSize,
    noOfPack: Math.max(0, row.noOfPack || 0),
    looseUnit: Math.max(0, row.looseUnit || 0),
    purchaseRate: Math.max(0, row.purchaseRate || 0),
    discountPct: Math.min(100, Math.max(0, row.discountPct || 0)),
    gstRate: row.gstRate,
    gstMode,
  });
  return {
    grossAmount: calc.grossAmount,
    discountAmount: calc.discountAmount,
    taxableValue: calc.taxableValue,
    gstAmount: calc.gstAmount,
    netPayable: calc.netPayable,
    effectiveRatePerPack: calc.effectiveRatePerPack,
    schemeLabel: calc.schemeLabel,
  };
}

export const PurchaseEntryView: React.FC<PurchaseEntryViewProps> = ({
  medicines,
  batches,
  stockists,
  totalBillsCount,
  incomingTransfer,
  onBulkInwardGrn,
  onOpenBillUpload,
  onOpenCreateLedger,
  onOpenAllBills,
  forceMobileView = false,
}) => {
  const isDesktop = useIsDesktop() && !forceMobileView;
  const [nowClock, setNowClock] = useState(() => new Date());

  // Header bill fields
  const [supplierName, setSupplierName] = useState('');
  const [invoiceNo, setInvoiceNo] = useState('');
  const [billDateIso, setBillDateIso] = useState<string>(getTodayIsoDate);
  const [gstMode, setGstMode] = useState<'excl' | 'incl'>('excl');
  const [paymentTerms, setPaymentTerms] = useState<'credit' | 'cash'>('credit');
  const [billDiscountPct, setBillDiscountPct] = useState('');
  const [printedBillTotalStr, setPrintedBillTotalStr] = useState('');
  const [roundOffOverrideStr, setRoundOffOverrideStr] = useState('');

  // Purchase rows & selection
  const [rows, setRows] = useState<PurchaseSheetRow[]>([]);
  const [focusedRowId, setFocusedRowId] = useState<string | null>(null);
  const [mappingFilter, setMappingFilter] = useState<'all' | 'mapped' | 'new'>('all');

  // Inline product entry bar (Marg spreadsheet style)
  const [inlineQuery, setInlineQuery] = useState('');
  const [searchMode, setSearchMode] = useState<'medicine' | 'salt'>('medicine');
  const [searchFocused, setSearchFocused] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(0);

  // Catalog mapping popover for an existing row
  const [mapperRowId, setMapperRowId] = useState<string | null>(null);
  const [mapperQuery, setMapperQuery] = useState('');

  // Batch memory popup for focused row
  const [batchDropRowId, setBatchDropRowId] = useState<string | null>(null);
  const [batchSuggestions, setBatchSuggestions] = useState<BatchMemoryRecord[]>([]);

  // Feedback & salt lookup
  const [saltLookupLoadingId, setSaltLookupLoadingId] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  const fieldRefs = useRef<Map<string, HTMLElement>>(new Map());
  const inlineSearchRef = useRef<HTMLInputElement>(null);
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const desktopTableWrapperRef = useRef<HTMLDivElement>(null);
  const lastTransferNonceRef = useRef<number>(-1);
  const saltRequestedKeysRef = useRef<Set<string>>(new Set());

  const {
    colWidths,
    density,
    totalTableWidth,
    updateDensity,
    setSingleColWidth,
    fitToScreen,
    resetWidths,
    startResize,
  } = useAdjustableTableColumns(
    'marg_purchase_entry_cols_v1',
    PURCHASE_TABLE_COLS,
    desktopTableWrapperRef,
    isDesktop
  );

  const cellInputSizeCls =
    density === 'compact'
      ? 'h-8 text-[13px]'
      : density === 'large'
      ? 'h-11 text-[16.5px]'
      : 'h-9 text-[14.5px]';
  const productInputSizeCls =
    density === 'compact'
      ? 'h-8 text-[13.5px]'
      : density === 'large'
      ? 'h-11 text-[17px]'
      : 'h-9 text-[15.5px]';
  const thSizeCls =
    density === 'compact'
      ? 'py-1.5 text-[11.5px]'
      : density === 'large'
      ? 'py-2.5 text-[13.5px]'
      : 'py-2 text-[12.5px]';
  const tdPadCls =
    density === 'compact' ? 'py-1 px-1' : density === 'large' ? 'py-2.5 px-2' : 'py-1.5 px-1.5';

  useEffect(() => {
    const id = window.setInterval(() => setNowClock(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const { dateSlash, dayShort, timeStr } = useMemo(() => formatMargDateTime(nowClock), [nowClock]);

  // Restore saved draft on mount if present
  useEffect(() => {
    try {
      const raw = localStorage.getItem(PURCHASE_ENTRY_DRAFT_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as {
        supplierName?: string;
        invoiceNo?: string;
        billDateIso?: string;
        gstMode?: 'excl' | 'incl';
        paymentTerms?: 'credit' | 'cash';
        billDiscountPct?: string;
        printedBillTotalStr?: string;
        roundOffOverrideStr?: string;
        focusedRowId?: string | null;
        rows?: PurchaseSheetRow[];
      };
      if (Array.isArray(parsed.rows) && parsed.rows.length > 0) {
        setSupplierName(parsed.supplierName ?? '');
        setInvoiceNo(parsed.invoiceNo ?? '');
        if (parsed.billDateIso) setBillDateIso(parsed.billDateIso);
        if (parsed.gstMode) setGstMode(parsed.gstMode);
        if (parsed.paymentTerms) setPaymentTerms(parsed.paymentTerms);
        if (parsed.billDiscountPct) setBillDiscountPct(parsed.billDiscountPct);
        if (parsed.printedBillTotalStr) setPrintedBillTotalStr(parsed.printedBillTotalStr);
        if (parsed.roundOffOverrideStr) setRoundOffOverrideStr(parsed.roundOffOverrideStr);
        setRows(parsed.rows);
        setFocusedRowId(
          parsed.focusedRowId && parsed.rows.some((r) => r.rowId === parsed.focusedRowId)
            ? parsed.focusedRowId
            : parsed.rows[0].rowId
        );
      } else if (parsed.supplierName || parsed.invoiceNo) {
        setSupplierName(parsed.supplierName ?? '');
        setInvoiceNo(parsed.invoiceNo ?? '');
        if (parsed.billDateIso) setBillDateIso(parsed.billDateIso);
        if (parsed.gstMode) setGstMode(parsed.gstMode);
        if (parsed.paymentTerms) setPaymentTerms(parsed.paymentTerms);
        if (parsed.billDiscountPct) setBillDiscountPct(parsed.billDiscountPct);
      }
    } catch {
      // ignore corrupted draft
    }
  }, []);

  // Keep phone screen awake while actively entering/mapping purchase rows
  useScreenWakeLock(rows.length > 0);

  const persistPurchaseDraftNow = useCallback(() => {
    if (
      rows.length === 0 &&
      !supplierName.trim() &&
      !invoiceNo.trim() &&
      !printedBillTotalStr.trim()
    ) {
      clearDraft(PURCHASE_ENTRY_DRAFT_KEY);
      return;
    }
    saveDraft(PURCHASE_ENTRY_DRAFT_KEY, {
      supplierName,
      invoiceNo,
      billDateIso,
      gstMode,
      paymentTerms,
      billDiscountPct,
      printedBillTotalStr,
      roundOffOverrideStr,
      focusedRowId,
      rows,
      savedAt: new Date().toISOString(),
    });
  }, [
    supplierName,
    invoiceNo,
    billDateIso,
    gstMode,
    paymentTerms,
    billDiscountPct,
    printedBillTotalStr,
    roundOffOverrideStr,
    focusedRowId,
    rows,
  ]);

  // Auto-persist working rows so navigating tabs or reloading doesn't lose work
  useEffect(() => {
    persistPurchaseDraftNow();
  }, [persistPurchaseDraftNow]);

  // Synchronous flush on screen lock, tab switch, or browser kill
  usePageHideFlush(persistPurchaseDraftNow, true);

  // Accept incoming OCR transfer from BillUploadModal
  useEffect(() => {
    if (!incomingTransfer || incomingTransfer.nonce === lastTransferNonceRef.current) return;
    lastTransferNonceRef.current = incomingTransfer.nonce;
    const { payload } = incomingTransfer;

    if (payload.supplierName.trim()) setSupplierName(payload.supplierName.trim());
    if (payload.invoiceNo.trim()) setInvoiceNo(payload.invoiceNo.trim());
    if (payload.billDateIso.trim()) setBillDateIso(payload.billDateIso.trim());
    setGstMode(payload.gstIncludedInPtr ? 'incl' : 'excl');
    if (typeof payload.markBillSettled === 'boolean') {
      setPaymentTerms(payload.markBillSettled ? 'cash' : 'credit');
    }
    if (payload.printedBillNetAmt) setPrintedBillTotalStr(payload.printedBillNetAmt);
    if (payload.roundOffAmt) setRoundOffOverrideStr(payload.roundOffAmt);

    const mappedRows: PurchaseSheetRow[] = payload.items.map((it) => {
      const catMed =
        (it.matchedMedicineId && medicines.find((m) => m.id === it.matchedMedicineId)) ||
        medicines.find(
          (m) => m.name.trim().toLowerCase() === it.medicineName.trim().toLowerCase()
        );
      return {
        rowId: createRowId(),
        matchedMedicineId: catMed?.id ?? '',
        medicineName: catMed?.name ?? it.medicineName,
        manufacturer: it.manufacturer || catMed?.manufacturer || '',
        salt: it.salt || catMed?.salt || '',
        hsn: it.hsn || catMed?.hsn || '3004',
        rack: catMed?.rack ?? 'A-10',
        packSize: Math.max(1, it.unitPerPack || catMed?.packSize || 10),
        packUnit: it.packUnit || catMed?.packUnit || 'Tab',
        schedule: it.schedule || catMed?.schedule || 'OTC',
        batchNo: it.batchNo.trim().toUpperCase(),
        expiry: formatExpiryInput(it.expiry) || makeDefaultExpiryMmYy(),
        noOfPack: Math.max(0, it.noOfPack),
        looseUnit: Math.max(0, it.looseUnit),
        freePacks: Math.max(0, it.freePacks),
        scheme: it.scheme || '',
        purchaseRate: round2(it.purchaseRate),
        discountPct: round2(it.discountPct),
        gstRate: it.gstRate ?? catMed?.gstPct ?? 12,
        mrp: round2(it.mrp),
        retailRate: round2(it.retailRate > 0 ? it.retailRate : it.mrp),
        doctorRate: round2(it.doctorRate > 0 ? it.doctorRate : round2(it.purchaseRate * 1.1)),
      };
    });

    setRows(mappedRows);
    setFocusedRowId(mappedRows[0]?.rowId ?? null);
    setStatusNotice({
      type: 'ok',
      msg: isDesktop
        ? `Bill scan se ${mappedRows.length} item(s) sheet mein load ho gaye — mapping check karke Save [F10] dabaiye.`
        : `Bill scan se ${mappedRows.length} item(s) load ho gaye — verify karke Save Purchase dabaiye.`,
    });
  }, [incomingTransfer, medicines, isDesktop]);

  // Close popovers on outside click
  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
        setSearchFocused(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const registerField = useCallback(
    (key: string) => (el: HTMLElement | null) => {
      if (el) fieldRefs.current.set(key, el);
      else fieldRefs.current.delete(key);
    },
    []
  );

  const focusFieldKey = useCallback((key: string, selectText = true) => {
    const el = fieldRefs.current.get(key);
    if (!el) return false;
    el.focus();
    if (selectText && el instanceof HTMLInputElement) {
      el.select();
    }
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    return true;
  }, []);

  const rowColumnOrder = ['batch', 'exp', 'qty', 'free', 'ptr', 'disc', 'mrp', 'retail', 'whl'] as const;

  const advanceCell = useCallback(
    (rowId: string, col: (typeof rowColumnOrder)[number]) => {
      const idx = rowColumnOrder.indexOf(col);
      if (idx >= 0 && idx < rowColumnOrder.length - 1) {
        const nextCol = rowColumnOrder[idx + 1];
        focusFieldKey(`${rowId}:${nextCol}`, true);
        return;
      }
      const rIdx = rows.findIndex((r) => r.rowId === rowId);
      if (rIdx >= 0 && rIdx < rows.length - 1) {
        const nextRowId = rows[rIdx + 1].rowId;
        setFocusedRowId(nextRowId);
        focusFieldKey(`${nextRowId}:batch`, true);
      } else {
        inlineSearchRef.current?.focus();
        inlineSearchRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    },
    [rows, focusFieldKey]
  );

  const moveRowVertical = useCallback(
    (rowId: string, col: (typeof rowColumnOrder)[number], delta: -1 | 1) => {
      const idx = rows.findIndex((r) => r.rowId === rowId);
      if (idx < 0) return;
      const nextIdx = idx + delta;
      if (nextIdx < 0) return;
      if (nextIdx >= rows.length) {
        inlineSearchRef.current?.focus();
        return;
      }
      const targetId = rows[nextIdx].rowId;
      setFocusedRowId(targetId);
      focusFieldKey(`${targetId}:${col}`, true);
    },
    [rows, focusFieldKey]
  );

  const distributorSuggestions = useMemo(
    () => buildDistributorSuggestions(stockists, batches),
    [stockists, batches]
  );

  const activeSupplierInfo = useMemo(() => {
    const clean = supplierName.trim().toLowerCase();
    const profiles = loadAllLedgerProfiles();
    const profileList = Object.values(profiles);
    const matchedProfile = clean
      ? profileList.find((p) => p.ledgerName.trim().toLowerCase() === clean)
      : undefined;
    const matchedSuggestion = clean
      ? distributorSuggestions.find((d) => d.name.trim().toLowerCase() === clean)
      : undefined;
    const pendingDue = clean
      ? round2(
          stockists
            .filter((s) => s.supplierName.trim().toLowerCase() === clean)
            .reduce((sum, s) => sum + Math.max(0, s.amount - s.paidAmount), 0)
        )
      : 0;
    return {
      gstin: matchedProfile?.gstin || matchedSuggestion?.gstin || '',
      pendingDue,
    };
  }, [supplierName, distributorSuggestions, stockists]);

  const catalogMatches = useMemo(() => {
    const q = inlineQuery.trim().toLowerCase();
    if (!q) return [];
    const seen = new Set<string>();
    const results: Array<{
      med: Medicine;
      latestBatch?: MedicineBatch;
      totalStock: number;
    }> = [];

    for (const med of medicines) {
      const match =
        searchMode === 'salt'
          ? med.salt.toLowerCase().includes(q) || med.saltGroupKey.toLowerCase().includes(q)
          : med.name.toLowerCase().includes(q) ||
            med.manufacturer.toLowerCase().includes(q) ||
            med.barcode.toLowerCase().includes(q) ||
            med.rack.toLowerCase().includes(q);
      if (!match) continue;
      const norm = med.name.trim().toLowerCase();
      if (seen.has(norm)) continue;
      seen.add(norm);

      const medBatches = batches
        .filter((b) => b.medicineId === med.id && b.status !== 'returned')
        .sort((a, b) => (b.purchaseDate ?? '').localeCompare(a.purchaseDate ?? ''));
      const totalStock = medBatches.reduce((sum, b) => sum + b.stripsInStock, 0);
      results.push({ med, latestBatch: medBatches[0], totalStock });
    }
    return results.slice(0, 12);
  }, [inlineQuery, searchMode, medicines, batches]);

  const masterInlineMatches = useMemo(() => {
    const q = inlineQuery.trim();
    if (!q || q.length < 2) return [];
    const storeNames = new Set(catalogMatches.map((c) => c.med.name.toLowerCase()));
    return searchMedicineMaster(q, medicines, 8)
      .filter((m) => m.source !== 'store' && !storeNames.has(m.name.toLowerCase()))
      .slice(0, 6);
  }, [inlineQuery, catalogMatches, medicines]);

  useEffect(() => {
    setHighlightedIdx(0);
  }, [inlineQuery, searchMode]);

  const triggerAutoSaltLookup = useCallback(
    (rowId: string, medName: string) => {
      const clean = medName.trim();
      if (clean.length < 3) return;
      const instant = findInstantMedicineMatch(clean, medicines);
      if (instant && instant.salt) {
        setRows((prev) =>
          prev.map((r) => {
            if (r.rowId !== rowId) return r;
            return {
              ...r,
              salt: isMissingOrPlaceholderSalt(r.medicineName, r.salt) ? instant.salt : r.salt,
              manufacturer:
                !r.manufacturer.trim() && instant.manufacturer && instant.manufacturer !== 'Generic'
                  ? instant.manufacturer
                  : r.manufacturer,
              hsn: (!r.hsn.trim() || r.hsn === '3004') && instant.hsn ? instant.hsn : r.hsn,
              packSize: r.packSize === 10 && instant.packSize > 0 ? instant.packSize : r.packSize,
              packUnit: r.packUnit === 'Tab' && instant.packUnit ? instant.packUnit : r.packUnit,
              gstRate: instant.gstPct ?? r.gstRate,
            };
          })
        );
        return;
      }

      const key = clean.toLowerCase();
      if (saltRequestedKeysRef.current.has(key)) return;
      saltRequestedKeysRef.current.add(key);

      lookupMedicineSaltsApi([{ key: rowId, medicineName: clean }])
        .then((res) => {
          const match = res[0];
          if (!match) return;
          setRows((prev) =>
            prev.map((r) => {
              if (r.rowId !== rowId) return r;
              const nextSalt =
                isMissingOrPlaceholderSalt(r.medicineName, r.salt) && match.salt
                  ? match.salt
                  : r.salt;
              const nextMfg =
                !r.manufacturer.trim() && match.manufacturer ? match.manufacturer : r.manufacturer;
              const nextSchedule =
                r.schedule === 'OTC' && match.schedule ? match.schedule : r.schedule;
              return {
                ...r,
                salt: nextSalt,
                manufacturer: nextMfg,
                schedule: nextSchedule,
              };
            })
          );
        })
        .catch(() => {
          // non-blocking
        });
    },
    [medicines]
  );

  const addExistingCatalogRow = useCallback(
    (med: Medicine, latestBatch?: MedicineBatch) => {
      const ptr = latestBatch?.ptr ?? 0;
      const mrp = latestBatch?.mrp ?? 0;
      const rowId = createRowId();
      const newRow: PurchaseSheetRow = {
        rowId,
        matchedMedicineId: med.id,
        medicineName: med.name,
        manufacturer: med.manufacturer,
        salt: med.salt,
        hsn: med.hsn || '3004',
        rack: med.rack || 'A-10',
        packSize: Math.max(1, med.packSize || 10),
        packUnit: med.packUnit || 'Tab',
        schedule: med.schedule || 'OTC',
        batchNo: '',
        expiry: makeDefaultExpiryMmYy(),
        noOfPack: 1,
        looseUnit: 0,
        freePacks: 0,
        scheme: '',
        purchaseRate: round2(ptr),
        discountPct: 0,
        gstRate: latestBatch?.batchGstRate ?? med.gstPct ?? 12,
        mrp: round2(mrp),
        retailRate: round2(latestBatch?.baseRate ?? mrp),
        doctorRate: round2(latestBatch?.doctorRate ?? round2(ptr * 1.1)),
      };
      setRows((prev) => [...prev, newRow]);
      setFocusedRowId(rowId);
      setInlineQuery('');
      setSearchFocused(false);
      setStatusNotice(null);
      window.requestAnimationFrame(() => {
        focusFieldKey(`${rowId}:batch`, true);
      });
    },
    [focusFieldKey]
  );

  const addMasterCatalogRow = useCallback(
    (master: MasterSearchMatch) => {
      const mrp = round2(master.approxMrp || 0);
      const estPtr = mrp > 0 ? round2(mrp * 0.78) : 0;
      const rowId = createRowId();
      const newRow: PurchaseSheetRow = {
        rowId,
        matchedMedicineId: '',
        medicineName: master.name,
        manufacturer: master.manufacturer || '',
        salt: master.salt || '',
        hsn: master.hsn || '3004',
        rack: 'A-10',
        packSize: Math.max(1, master.packSize || 10),
        packUnit: master.packUnit || 'Tab',
        schedule: 'OTC',
        batchNo: '',
        expiry: makeDefaultExpiryMmYy(),
        noOfPack: 1,
        looseUnit: 0,
        freePacks: 0,
        scheme: '',
        purchaseRate: estPtr,
        discountPct: 0,
        gstRate: master.gstPct ?? 12,
        mrp,
        retailRate: mrp,
        doctorRate: estPtr > 0 ? round2(estPtr * 1.1) : 0,
      };
      setRows((prev) => [...prev, newRow]);
      setFocusedRowId(rowId);
      setInlineQuery('');
      setSearchFocused(false);
      setStatusNotice(null);
      window.requestAnimationFrame(() => {
        focusFieldKey(`${rowId}:batch`, true);
      });
    },
    [focusFieldKey]
  );

  const addNewUnmappedRow = useCallback(
    (rawName: string) => {
      const cleanName = rawName.trim() || 'New Medicine';
      const instant = findInstantMedicineMatch(cleanName, medicines);
      const mrp = round2(instant?.approxMrp || 0);
      const rowId = createRowId();
      const newRow: PurchaseSheetRow = {
        rowId,
        matchedMedicineId: '',
        medicineName: cleanName,
        manufacturer:
          instant?.manufacturer && instant.manufacturer !== 'Generic' ? instant.manufacturer : '',
        salt: instant?.salt || '',
        hsn: instant?.hsn || '3004',
        rack: 'A-10',
        packSize: Math.max(1, instant?.packSize || 10),
        packUnit: instant?.packUnit || 'Tab',
        schedule: 'OTC',
        batchNo: '',
        expiry: makeDefaultExpiryMmYy(),
        noOfPack: 1,
        looseUnit: 0,
        freePacks: 0,
        scheme: '',
        purchaseRate: 0,
        discountPct: 0,
        gstRate: instant?.gstPct ?? 12,
        mrp,
        retailRate: mrp,
        doctorRate: 0,
      };
      setRows((prev) => [...prev, newRow]);
      setFocusedRowId(rowId);
      setInlineQuery('');
      setSearchFocused(false);
      setStatusNotice(null);
      if (!instant?.salt) {
        triggerAutoSaltLookup(rowId, cleanName);
      }
      window.requestAnimationFrame(() => {
        focusFieldKey(`${rowId}:batch`, true);
      });
    },
    [focusFieldKey, medicines, triggerAutoSaltLookup]
  );

  const mapRowToMedicine = useCallback(
    (rowId: string, med: Medicine) => {
      const latestBatch = batches
        .filter((b) => b.medicineId === med.id)
        .sort((a, b) => (b.purchaseDate ?? '').localeCompare(a.purchaseDate ?? ''))[0];

      setRows((prev) =>
        prev.map((r) => {
          if (r.rowId !== rowId) return r;
          return {
            ...r,
            matchedMedicineId: med.id,
            medicineName: med.name,
            manufacturer: med.manufacturer || r.manufacturer,
            salt: !isMissingOrPlaceholderSalt(med.name, med.salt) ? med.salt : r.salt,
            hsn: med.hsn || r.hsn || '3004',
            rack: med.rack || r.rack || 'A-10',
            packSize: Math.max(1, med.packSize || r.packSize),
            packUnit: med.packUnit || r.packUnit || 'Tab',
            schedule: med.schedule || r.schedule,
            gstRate: latestBatch?.batchGstRate ?? med.gstPct ?? r.gstRate,
            purchaseRate: r.purchaseRate > 0 ? r.purchaseRate : round2(latestBatch?.ptr ?? 0),
            mrp: r.mrp > 0 ? r.mrp : round2(latestBatch?.mrp ?? 0),
            retailRate:
              r.retailRate > 0
                ? r.retailRate
                : round2(latestBatch?.baseRate ?? (r.mrp > 0 ? r.mrp : latestBatch?.mrp ?? 0)),
            doctorRate:
              r.doctorRate > 0
                ? r.doctorRate
                : round2(
                    latestBatch?.doctorRate ??
                      round2((r.purchaseRate || latestBatch?.ptr || 0) * 1.1)
                  ),
          };
        })
      );
      setMapperRowId(null);
      setMapperQuery('');
    },
    [batches]
  );

  const unmapRowToNew = useCallback((rowId: string) => {
    setRows((prev) => prev.map((r) => (r.rowId === rowId ? { ...r, matchedMedicineId: '' } : r)));
    setMapperRowId(null);
  }, []);

  const applyBatchMemoryRecord = useCallback(
    (rowId: string, rec: BatchMemoryRecord) => {
      const matchedCat =
        (rec.medicineId && medicines.find((m) => m.id === rec.medicineId)) ||
        medicines.find(
          (m) => m.name.trim().toLowerCase() === rec.medicineName.trim().toLowerCase()
        );
      setRows((prev) =>
        prev.map((r) => {
          if (r.rowId !== rowId) return r;
          return {
            ...r,
            matchedMedicineId: matchedCat?.id ?? r.matchedMedicineId,
            medicineName: matchedCat?.name ?? (r.medicineName || rec.medicineName),
            manufacturer: rec.manufacturer || r.manufacturer,
            salt: !isMissingOrPlaceholderSalt(rec.medicineName, rec.salt) ? rec.salt : r.salt,
            rack: rec.rack || r.rack,
            packSize: rec.packSize || r.packSize,
            packUnit: rec.packUnit || r.packUnit,
            schedule: rec.schedule || r.schedule,
            hsn: rec.hsn || r.hsn,
            gstRate: rec.gstPct ?? r.gstRate,
            batchNo: rec.batchNo,
            expiry: rec.expiry || r.expiry,
            purchaseRate: round2(rec.ptr),
            mrp: round2(rec.mrp),
            retailRate: round2(rec.baseRate > 0 ? rec.baseRate : rec.mrp),
            doctorRate: round2(rec.doctorRate > 0 ? rec.doctorRate : rec.ptr * 1.1),
            discountPct: rec.purchaseDiscountPct ?? r.discountPct,
            scheme: rec.scheme ?? r.scheme,
          };
        })
      );
      if (!supplierName.trim() && rec.supplierName) {
        setSupplierName(rec.supplierName);
      }
      setBatchDropRowId(null);
      setBatchSuggestions([]);
    },
    [medicines, supplierName]
  );

  const updateRow = useCallback((rowId: string, patch: Partial<PurchaseSheetRow>) => {
    setRows((prev) => prev.map((r) => (r.rowId === rowId ? { ...r, ...patch } : r)));
  }, []);

  const deleteRow = useCallback(
    (rowId: string) => {
      const idx = rows.findIndex((r) => r.rowId === rowId);
      const next = rows[idx + 1] ?? rows[idx - 1];
      setRows((prev) => prev.filter((r) => r.rowId !== rowId));
      setFocusedRowId(next?.rowId ?? null);
    },
    [rows]
  );

  const rowsWithMetrics = useMemo(
    () =>
      rows.map((row) => ({
        row,
        metrics: computePurchaseRowMetrics(row, gstMode),
        catalogMed: row.matchedMedicineId
          ? medicines.find((m) => m.id === row.matchedMedicineId)
          : undefined,
      })),
    [rows, gstMode, medicines]
  );

  const visibleRowsWithMetrics = useMemo(() => {
    if (mappingFilter === 'mapped') {
      return rowsWithMetrics.filter((r) => Boolean(r.row.matchedMedicineId));
    }
    if (mappingFilter === 'new') {
      return rowsWithMetrics.filter((r) => !r.row.matchedMedicineId);
    }
    return rowsWithMetrics;
  }, [rowsWithMetrics, mappingFilter]);

  const billTotals = useMemo(() => {
    let grossTotal = 0;
    let itemDiscTotal = 0;
    let taxableTotal = 0;
    let gstTotal = 0;
    let rawNetSum = 0;
    let totalPaidPacks = 0;
    let totalFreePacks = 0;
    let mappedCount = 0;
    let newCount = 0;

    for (const { row, metrics } of rowsWithMetrics) {
      grossTotal = round2(grossTotal + metrics.grossAmount);
      itemDiscTotal = round2(itemDiscTotal + metrics.discountAmount);
      taxableTotal = round2(taxableTotal + metrics.taxableValue);
      gstTotal = round2(gstTotal + metrics.gstAmount);
      rawNetSum = round2(rawNetSum + metrics.netPayable);
      totalPaidPacks += Math.max(0, row.noOfPack || 0);
      totalFreePacks += Math.max(0, row.freePacks || 0);
      if (row.matchedMedicineId) mappedCount += 1;
      else newCount += 1;
    }

    const billDiscPctNum = Math.min(100, Math.max(0, parseFloat(billDiscountPct) || 0));
    const billDiscAmount = round2((rawNetSum * billDiscPctNum) / 100);
    const afterBillDisc = Math.max(0, round2(rawNetSum - billDiscAmount));
    const manualRoundOff = parseFloat(roundOffOverrideStr);
    const autoRoundOff = round2(Math.round(afterBillDisc) - afterBillDisc);
    const roundOff =
      roundOffOverrideStr.trim() !== '' && Number.isFinite(manualRoundOff)
        ? round2(manualRoundOff)
        : autoRoundOff;
    const netBillPayable = Math.max(0, round2(afterBillDisc + roundOff));
    const printedNet = parseFloat(printedBillTotalStr) || 0;
    const diffFromPrinted = printedNet > 0 ? round2(netBillPayable - printedNet) : 0;

    return {
      grossTotal,
      itemDiscTotal,
      billDiscAmount,
      totalDiscount: round2(itemDiscTotal + billDiscAmount),
      taxableTotal,
      gstTotal,
      rawNetSum,
      roundOff,
      netBillPayable,
      printedNet,
      diffFromPrinted,
      totalPaidPacks,
      totalFreePacks,
      mappedCount,
      newCount,
    };
  }, [rowsWithMetrics, billDiscountPct, roundOffOverrideStr, printedBillTotalStr]);

  const inspectedEntry = useMemo(() => {
    if (rowsWithMetrics.length === 0) return null;
    if (focusedRowId) {
      const found = rowsWithMetrics.find((r) => r.row.rowId === focusedRowId);
      if (found) return found;
    }
    return rowsWithMetrics[rowsWithMetrics.length - 1];
  }, [rowsWithMetrics, focusedRowId]);

  const mapperMatches = useMemo(() => {
    const q = mapperQuery.trim().toLowerCase();
    if (!q) return medicines.slice(0, 15);
    return medicines
      .filter(
        (m) =>
          m.name.toLowerCase().includes(q) ||
          m.salt.toLowerCase().includes(q) ||
          m.manufacturer.toLowerCase().includes(q)
      )
      .slice(0, 20);
  }, [mapperQuery, medicines]);

  const handleSavePurchase = useCallback(() => {
    if (rows.length === 0) {
      setStatusNotice({ type: 'err', msg: 'Add at least 1 medicine row before saving purchase.' });
      return;
    }
    const invalidName = rows.find((r) => !r.medicineName.trim() && !r.matchedMedicineId);
    if (invalidName) {
      setStatusNotice({ type: 'err', msg: 'Every purchase row needs a Medicine Name.' });
      return;
    }
    const zeroQty = rows.find(
      (r) => (r.noOfPack || 0) <= 0 && (r.freePacks || 0) <= 0 && (r.looseUnit || 0) <= 0
    );
    if (zeroQty) {
      setStatusNotice({
        type: 'err',
        msg: `Enter Qty or Free packs for "${zeroQty.medicineName || 'row'}".`,
      });
      return;
    }

    const cleanSupplier = supplierName.trim() || 'Wholesale Stockist';
    const cleanInvoiceNo = invoiceNo.trim() || undefined;
    const invoiceDate = formatIsoToDisplayDate(billDateIso);

    const delta = round2(billTotals.netBillPayable - billTotals.rawNetSum);
    let remainingDelta = delta;

    const payloads: Array<InwardBatchPayload | NewMedicinePayload> = rowsWithMetrics.map(
      ({ row, metrics }, idx) => {
        let finalRowAmt = metrics.netPayable;
        if (Math.abs(delta) >= 0.01 && billTotals.rawNetSum > 0) {
          if (idx === rowsWithMetrics.length - 1) {
            finalRowAmt = Math.max(0, round2(metrics.netPayable + remainingDelta));
          } else {
            const share = round2((metrics.netPayable / billTotals.rawNetSum) * delta);
            remainingDelta = round2(remainingDelta - share);
            finalRowAmt = Math.max(0, round2(metrics.netPayable + share));
          }
        }

        const unitPerPack = Math.max(1, Math.round(row.packSize || 10));
        const totalStockPacks = Math.max(
          1,
          (row.noOfPack || 0) + (row.freePacks || 0) + (row.looseUnit || 0) / unitPerPack
        );
        const netRate =
          Math.abs(delta) >= 0.01
            ? round2(finalRowAmt / totalStockPacks)
            : metrics.effectiveRatePerPack;
        const resolvedMedId =
          row.matchedMedicineId ||
          medicines.find(
            (m) => m.name.trim().toLowerCase() === row.medicineName.trim().toLowerCase()
          )?.id ||
          '';
        const expiryIso = parseExpiryToIso(row.expiry || makeDefaultExpiryMmYy());
        const mrp = round2(row.mrp);
        const retailRate = round2(row.retailRate > 0 ? row.retailRate : mrp);
        const doctorRate = round2(
          row.doctorRate > 0 ? row.doctorRate : round2(row.purchaseRate * 1.1)
        );
        const batchNo = row.batchNo.trim().toUpperCase() || 'NEW-BATCH';
        const effectiveScheme =
          row.scheme.trim() || (row.freePacks > 0 ? `${row.noOfPack}+${row.freePacks}` : '');

        if (resolvedMedId) {
          return {
            kind: 'existing',
            medicineId: resolvedMedId,
            salt: row.salt.trim() || undefined,
            manufacturer: row.manufacturer.trim() || undefined,
            schedule: row.schedule,
            hsn: row.hsn.trim() || undefined,
            forceMetaUpdate: Boolean(row.metaEdited),
            batchNo,
            expiry: row.expiry || makeDefaultExpiryMmYy(),
            expiryDate: expiryIso,
            batchGstRate: row.gstRate,
            unitPerPack,
            noOfPack: Math.max(0, Math.round(row.noOfPack)),
            looseUnit: Math.max(0, Math.round(row.looseUnit)),
            purchaseRate: round2(row.purchaseRate),
            netRate,
            mrp,
            retailRate,
            doctorRate,
            scheme: effectiveScheme,
            freePacks: Math.max(0, row.freePacks),
            gstMode,
            discountPct: round2(row.discountPct),
            netPurchaseAmount: finalRowAmt,
            supplierName: cleanSupplier,
            invoiceNo: cleanInvoiceNo,
            invoiceDate,
            markBillSettled: paymentTerms === 'cash',
          };
        }

        return {
          kind: 'new-med',
          name: row.medicineName.trim(),
          manufacturer: row.manufacturer.trim() || 'Generic',
          salt: row.salt.trim() || row.medicineName.trim(),
          hsn: row.hsn.trim() || '3004',
          rack: row.rack.trim() || 'A-10',
          packSize: unitPerPack,
          packUnit: row.packUnit || 'Tab',
          schedule: row.schedule,
          gstPct: row.gstRate,
          batchNo,
          expiry: row.expiry || makeDefaultExpiryMmYy(),
          expiryDate: expiryIso,
          noOfPack: Math.max(0, Math.round(row.noOfPack)),
          looseUnit: Math.max(0, Math.round(row.looseUnit)),
          purchaseRate: round2(row.purchaseRate),
          netRate,
          mrp,
          retailRate,
          doctorRate,
          scheme: effectiveScheme,
          freePacks: Math.max(0, row.freePacks),
          gstMode,
          discountPct: round2(row.discountPct),
          netPurchaseAmount: finalRowAmt,
          supplierName: cleanSupplier,
          invoiceNo: cleanInvoiceNo,
          invoiceDate,
          markBillSettled: paymentTerms === 'cash',
        };
      }
    );

    onBulkInwardGrn(payloads);
    try {
      localStorage.removeItem(PURCHASE_ENTRY_DRAFT_KEY);
    } catch {
      // ignore
    }
    setRows([]);
    setFocusedRowId(null);
    setInvoiceNo('');
    setBillDiscountPct('');
    setPrintedBillTotalStr('');
    setRoundOffOverrideStr('');
    setStatusNotice({
      type: 'ok',
      msg: `Purchase saved! ${payloads.length} batch(es) inwarded from ${cleanSupplier}.`,
    });
  }, [
    rows,
    rowsWithMetrics,
    supplierName,
    invoiceNo,
    billDateIso,
    billTotals,
    gstMode,
    paymentTerms,
    medicines,
    onBulkInwardGrn,
  ]);

  const handleClearSheet = useCallback(() => {
    setRows([]);
    setFocusedRowId(null);
    setSupplierName('');
    setInvoiceNo('');
    setBillDiscountPct('');
    setPrintedBillTotalStr('');
    setRoundOffOverrideStr('');
    setStatusNotice(null);
    try {
      localStorage.removeItem(PURCHASE_ENTRY_DRAFT_KEY);
    } catch {
      // ignore
    }
    inlineSearchRef.current?.focus();
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        inlineSearchRef.current?.focus();
      } else if (e.key === 'F3') {
        e.preventDefault();
        onOpenBillUpload();
      } else if (e.key === 'F4' && inspectedEntry) {
        e.preventDefault();
        const target = inspectedEntry.row;
        const instant = findInstantMedicineMatch(target.medicineName, medicines);
        if (instant?.salt) {
          updateRow(target.rowId, {
            salt: instant.salt,
            manufacturer:
              instant.manufacturer && instant.manufacturer !== 'Generic'
                ? instant.manufacturer
                : target.manufacturer,
            hsn: instant.hsn || target.hsn,
            gstRate: instant.gstPct ?? target.gstRate,
            metaEdited: true,
          });
          return;
        }
        setSaltLookupLoadingId(target.rowId);
        lookupMedicineSaltsApi([{ key: target.rowId, medicineName: target.medicineName }])
          .then((res) => {
            const m = res[0];
            if (m) {
              updateRow(target.rowId, {
                salt: m.salt || target.salt,
                manufacturer: m.manufacturer || target.manufacturer,
                schedule: m.schedule || target.schedule,
                metaEdited: true,
              });
            }
          })
          .finally(() => setSaltLookupLoadingId(null));
      } else if (e.key === 'F7' && onOpenCreateLedger) {
        e.preventDefault();
        onOpenCreateLedger({
          group: 'SUNDRY CREDITORS',
          supplierName: supplierName.trim() || undefined,
        });
      } else if (e.key === 'F10' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's')) {
        e.preventDefault();
        handleSavePurchase();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onOpenBillUpload, onOpenCreateLedger, supplierName, handleSavePurchase, inspectedEntry, updateRow]);

  const fillerRowCount = Math.max(0, 6 - visibleRowsWithMetrics.length);

  const renderInlineProductPopover = () => {
    if (!searchFocused || inlineQuery.trim().length === 0) return null;
    return (
      <div className="absolute left-0 right-0 top-full mt-0.5 bg-white border border-[#5e879c] shadow-xl z-40 max-h-80 overflow-y-auto divide-y divide-slate-200">
        {catalogMatches.map(({ med, latestBatch, totalStock }, idx) => {
          const active = idx === highlightedIdx;
          return (
            <button
              key={med.id}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setHighlightedIdx(idx)}
              onClick={() => addExistingCatalogRow(med, latestBatch)}
              className={`w-full px-4 py-2.5 text-left flex items-center justify-between gap-4 cursor-pointer transition-colors ${
                active ? 'bg-[#1d6fd6] text-white' : 'hover:bg-[#eef6fb] text-slate-900'
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`px-2 py-0.5 rounded-xs font-mono text-[10.5px] font-bold ${
                      active ? 'bg-white/20 text-white' : 'bg-emerald-100 text-[#047857]'
                    }`}
                  >
                    MAP STOCK
                  </span>
                  <span
                    className={`text-[14px] font-bold truncate ${
                      active ? 'text-white' : 'text-[#0b2e4e]'
                    }`}
                  >
                    {med.name}
                  </span>
                  <span
                    className={`font-mono text-[11.5px] ${
                      active ? 'text-white/80' : 'text-slate-500'
                    }`}
                  >
                    · {med.packSize} {med.packUnit} · Rack {med.rack}
                  </span>
                </div>
                <div
                  className={`text-[12px] mt-0.5 truncate ${
                    active ? 'text-white/85' : 'text-slate-500'
                  }`}
                >
                  {med.salt} · {med.manufacturer}
                </div>
              </div>
              <div className="text-right shrink-0 font-mono tabular-nums text-[12px]">
                <div className={`font-bold ${active ? 'text-white' : 'text-[#006b53]'}`}>
                  PTR {formatINR(latestBatch?.ptr ?? 0)} · MRP {formatINR(latestBatch?.mrp ?? 0)}
                </div>
                <div className={`text-[11px] ${active ? 'text-white/85' : 'text-slate-500'}`}>
                  Stock: <strong>{totalStock}P</strong> · GST {med.gstPct}%
                </div>
              </div>
            </button>
          );
        })}

        {masterInlineMatches.map((m, mIdx) => {
          const totalIdx = catalogMatches.length + mIdx;
          const active = totalIdx === highlightedIdx;
          return (
            <button
              key={`master-${m.name}-${mIdx}`}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setHighlightedIdx(totalIdx)}
              onClick={() => addMasterCatalogRow(m)}
              className={`w-full px-4 py-2.5 text-left flex items-center justify-between gap-4 cursor-pointer transition-colors ${
                active ? 'bg-[#1d6fd6] text-white' : 'bg-[#f6fbff] hover:bg-[#eaf4fc] text-slate-900'
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`px-2 py-0.5 rounded-xs font-mono text-[10.5px] font-bold ${
                      active ? 'bg-white/20 text-white' : 'bg-sky-100 text-[#0b3b60]'
                    }`}
                  >
                    MEDICINE DB · AUTO SALT
                  </span>
                  <span
                    className={`text-[14px] font-bold truncate ${
                      active ? 'text-white' : 'text-[#0b2e4e]'
                    }`}
                  >
                    {m.name}
                  </span>
                  <span
                    className={`font-mono text-[11.5px] ${
                      active ? 'text-white/80' : 'text-slate-500'
                    }`}
                  >
                    · {m.packSize} {m.packUnit} · HSN {m.hsn}
                  </span>
                </div>
                <div
                  className={`text-[12px] mt-0.5 truncate font-medium ${
                    active ? 'text-white/90' : 'text-[#047857]'
                  }`}
                >
                  {m.salt} · {m.manufacturer}
                </div>
              </div>
              <div className="text-right shrink-0 font-mono tabular-nums text-[12px]">
                <div className={`font-bold ${active ? 'text-white' : 'text-[#0b2e4e]'}`}>
                  MRP ~{formatINR(m.approxMrp || 0)}
                </div>
                <div className={`text-[11px] ${active ? 'text-white/85' : 'text-slate-500'}`}>
                  GST {m.gstPct}% · + New Item
                </div>
              </div>
            </button>
          );
        })}

        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => addNewUnmappedRow(inlineQuery)}
          className="w-full px-4 py-3 bg-amber-50 hover:bg-amber-100 text-left flex items-center justify-between gap-2 font-mono text-[12.5px] font-bold text-amber-900 cursor-pointer"
        >
          <span className="inline-flex items-center gap-2 truncate">
            <span className="material-symbols-outlined text-[18px]">add_circle</span>
            <span className="truncate">
              Add as New Stock Item: &ldquo;{inlineQuery.trim()}&rdquo;
            </span>
          </span>
          <span className="shrink-0 px-2.5 py-0.5 rounded bg-amber-200/80 text-[11px]">
            + New Item (Enter)
          </span>
        </button>
      </div>
    );
  };

  return (
    <div
      className={
        isDesktop
          ? 'flex flex-col w-full bg-[#d8e3d6] min-h-[calc(100vh-108px)] lg:h-[max(650px,calc(100vh-108px))]'
          : 'flex flex-col w-full bg-[#e9eff4] min-h-[calc(100vh-110px)]'
      }
    >
      <div
        className={
          isDesktop
            ? 'max-w-[1600px] w-full flex-1 min-h-0 mx-auto px-2 py-1 flex flex-col'
            : 'max-w-[1440px] w-full mx-auto px-2 sm:px-4 py-3 sm:py-4 flex flex-col'
        }
      >
        {/* SPACIOUS MARG PURCHASE ENTRY & MAPPING SHEET */}
        <div
          className={
            isDesktop
              ? 'border-2 border-[#587c82] bg-white shadow-sm flex flex-col flex-1 min-h-0 overflow-hidden'
              : 'rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden flex flex-col'
          }
        >
          {/* 1. TOP TITLE BAR */}
          <div
            className={`${
              isDesktop ? 'bg-[#294d50] px-4 py-1.5 font-mono shrink-0' : 'bg-[#0b3b60] px-3.5 py-2.5'
            } text-white flex items-center justify-between gap-3`}
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
              <span className="text-[15px] sm:text-[16px] font-bold tracking-wider uppercase whitespace-nowrap">
                {isDesktop ? 'PURCHASE ENTRY & STOCK MAPPING' : 'Purchase & Stock In'}
              </span>
              <span className="hidden sm:inline text-[12.5px] text-teal-100/85 whitespace-nowrap">
                GRN &amp; Stock Mapping · {gstMode === 'excl' ? 'Tax Extra' : 'Tax Inclusive'}
              </span>
              {rows.length > 0 && (
                <span className="px-2.5 py-0.5 rounded-sm bg-white/15 text-[12px] font-bold tabular-nums whitespace-nowrap font-mono">
                  {billTotals.mappedCount} Mapped · {billTotals.newCount} New
                </span>
              )}
            </div>

            <div className="flex items-center gap-3 text-[13px] tabular-nums shrink-0 font-mono">
              <span className="text-white/95 font-semibold whitespace-nowrap">
                {isDesktop ? `${dateSlash} | ${dayShort} | ${timeStr}` : dateSlash}
              </span>
              {onOpenAllBills && (
                <button
                  type="button"
                  onClick={onOpenAllBills}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-sm bg-white/15 hover:bg-white/25 border border-white/25 text-white text-[12px] font-bold cursor-pointer whitespace-nowrap"
                >
                  <span className="material-symbols-outlined text-[16px]">receipt_long</span>
                  <span>
                    Bills{typeof totalBillsCount === 'number' ? ` (${totalBillsCount})` : ''}
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* 2. SUPPLIER / BILL HEADER */}
          <div
            className={`${
              isDesktop
                ? 'bg-[#dcebd0] border-b-2 border-[#587c82] px-4 py-1.5 font-mono text-[13.5px] shrink-0'
                : 'bg-[#f4f8fc] border-b border-slate-200 px-3 py-3 text-[13px]'
            }`}
          >
            <div className={`grid gap-y-1.5 items-center ${isDesktop ? 'grid-cols-1 lg:grid-cols-12 lg:gap-x-6' : 'grid-cols-1'}`}>
              {/* Left Block: Supplier & Bill No */}
              <div className={`${isDesktop ? 'lg:col-span-7' : ''} flex flex-col gap-1.5 min-w-0`}>
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className={`${isDesktop ? 'w-24 text-[14px]' : 'w-20 text-[12.5px] text-slate-600'} shrink-0 text-[#0b2e4e] font-bold`}>
                    Name :
                  </span>
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <div className="min-w-0 flex-1 max-w-md">
                      <DistributorAutocomplete
                        value={supplierName}
                        onChange={setSupplierName}
                        distributors={distributorSuggestions}
                        placeholder="Type Distributor / Stockist Name..."
                        inputClassName={`w-full ${isDesktop ? 'h-8 rounded-xs border-[#7d9978] text-[14.5px] text-black' : 'h-10 rounded-xl border-[#9ab6c9] text-[13.5px] text-[#0b2e4e]'} px-3 bg-white border font-bold focus:border-[#1f3b36] focus:outline-none`}
                      />
                    </div>
                    {activeSupplierInfo.pendingDue > 0 && (
                      <span className="hidden sm:inline-block text-[12px] font-bold text-amber-900 bg-amber-100 border border-amber-400 px-2 py-0.5 rounded-xs tabular-nums whitespace-nowrap">
                        Due {formatINR(activeSupplierInfo.pendingDue, false)}
                      </span>
                    )}
                    {onOpenCreateLedger && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenCreateLedger({
                            group: 'SUNDRY CREDITORS',
                            supplierName: supplierName.trim() || undefined,
                          })
                        }
                        title={isDesktop ? 'Create or Edit Supplier Ledger [F7]' : 'Create or Edit Supplier Ledger'}
                        className={`${
                          isDesktop ? 'h-8 rounded-xs border-[#7d9978] text-[12px]' : 'h-10 rounded-xl border-[#9ab6c9] text-[12px]'
                        } px-3 bg-white hover:bg-[#1f3b36] hover:text-white border text-[#0b2e4e] font-bold cursor-pointer whitespace-nowrap shrink-0 transition-colors`}
                      >
                        {isDesktop ? '+ Supplier [F7]' : '+ Supplier'}
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
                  <span className={`${isDesktop ? 'w-24 text-[14px]' : 'w-20 text-[12.5px] text-slate-600'} shrink-0 text-[#0b2e4e] font-bold`}>
                    Entry/Bill :
                  </span>
                  <input
                    type="text"
                    value={invoiceNo}
                    onChange={(e) => setInvoiceNo(e.target.value.toUpperCase())}
                    placeholder="INV / GST Bill #"
                    className={`${
                      isDesktop ? 'w-44 sm:w-52 h-8 rounded-xs border-[#7d9978] text-[14.5px] text-black' : 'flex-1 min-w-[140px] h-10 rounded-xl border-[#9ab6c9] text-[13.5px] text-[#0b2e4e]'
                    } px-3 bg-white border font-extrabold uppercase focus:bg-[#1f3b36] focus:text-white focus:border-[#1f3b36] focus:outline-none`}
                  />

                  <div className={`flex items-center gap-2 ${isDesktop ? 'ml-auto lg:ml-3' : 'w-full sm:w-auto sm:ml-auto'} flex-wrap`}>
                    <button
                      type="button"
                      onClick={onOpenBillUpload}
                      className={`${
                        isDesktop
                          ? 'h-8 px-3 rounded-xs text-[12.5px]'
                          : 'w-full sm:w-auto min-h-[44px] px-4 rounded-xl text-[13px] justify-center'
                      } bg-[#1f3b36] hover:bg-[#294d50] text-white font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-xs border border-[#142925]`}
                    >
                      <span className="material-symbols-outlined text-[17px]">document_scanner</span>
                      <span>{isDesktop ? 'Scan / Upload Bill [F3]' : 'Scan / Upload Bill (Photo / PDF)'}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Right Block: Date, Tax Mode, Terms & Filter */}
              <div className={`${isDesktop ? 'lg:col-span-5' : ''} flex flex-col gap-1.5`}>
                <div className="flex items-center gap-3 flex-wrap">
                  <span className="w-20 shrink-0 text-[#0b2e4e] font-bold text-[14px]">
                    Date :
                  </span>
                  <input
                    type="date"
                    aria-label="Purchase Bill Date"
                    value={billDateIso}
                    onChange={(e) => setBillDateIso(e.target.value || getTodayIsoDate())}
                    className="h-8 px-3 rounded-xs bg-[#1f3b36] text-white font-bold text-[13.5px] tabular-nums border border-[#142925] focus:outline-none"
                  />
                  {activeSupplierInfo.gstin && (
                    <span className="ml-auto text-[12px] text-[#0b3b60] font-bold tabular-nums">
                      GSTIN: {activeSupplierInfo.gstin}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-3 flex-wrap">
                  <span className="w-20 shrink-0 text-[#0b2e4e] font-bold text-[13.5px]">
                    Type :
                  </span>
                  <div className="inline-flex border border-[#8fb2c9] bg-white rounded-xs overflow-hidden">
                    {(
                      [
                        { id: 'excl', label: 'Tax Excl.' },
                        { id: 'incl', label: 'Tax Incl.' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        tabIndex={-1}
                        onClick={() => setGstMode(m.id)}
                        className={`h-8 px-3 text-[12px] font-bold cursor-pointer whitespace-nowrap transition-colors ${
                          gstMode === m.id
                            ? 'bg-[#0b2e4e] text-white'
                            : 'text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>

                  <div className="inline-flex border border-[#8fb2c9] bg-white rounded-xs overflow-hidden">
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => setPaymentTerms('credit')}
                      className={`h-8 px-3 text-[12px] font-bold cursor-pointer whitespace-nowrap ${
                        paymentTerms === 'credit'
                          ? 'bg-amber-600 text-white'
                          : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      Credit
                    </button>
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => setPaymentTerms('cash')}
                      className={`h-8 px-3 text-[12px] font-bold cursor-pointer whitespace-nowrap ${
                        paymentTerms === 'cash'
                          ? 'bg-[#047857] text-white'
                          : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      Cash
                    </button>
                  </div>

                  {rows.length > 0 && (
                    <div className="inline-flex border border-[#8fb2c9] bg-white rounded-xs overflow-hidden ml-auto">
                      {(
                        [
                          { id: 'all', label: `All (${rows.length})` },
                          { id: 'mapped', label: `Map (${billTotals.mappedCount})` },
                          { id: 'new', label: `New (${billTotals.newCount})` },
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setMappingFilter(f.id)}
                          className={`h-8 px-2.5 text-[11px] font-bold cursor-pointer whitespace-nowrap ${
                            mappingFilter === f.id
                              ? 'bg-[#294d50] text-white'
                              : 'text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {statusNotice && (
            <div
              className={`px-4 py-2 border-b font-mono text-[12.5px] font-bold flex items-center justify-between gap-2 ${
                statusNotice.type === 'err'
                  ? 'bg-red-50 border-red-300 text-red-800'
                  : 'bg-emerald-50 border-emerald-300 text-[#047857]'
              }`}
            >
              <span>{statusNotice.msg}</span>
              <button
                type="button"
                onClick={() => setStatusNotice(null)}
                className="text-current text-[16px] leading-none hover:opacity-70 cursor-pointer"
                aria-label="Dismiss notice"
              >
                ×
              </button>
            </div>
          )}

          {/* 3. SPACIOUS & CLEAN MARG RULED PURCHASE TABLE (DESKTOP) + TOUCH LIST (MOBILE) */}
          {isDesktop ? (
            <div ref={desktopTableWrapperRef} className="relative bg-white flex-1 min-h-[280px] overflow-auto">
              <table
                className="table-fixed border-collapse text-left font-mono"
                style={{ width: `${totalTableWidth}px`, minWidth: '100%' }}
              >
                <colgroup>
                  {PURCHASE_TABLE_COLS.map((c) => (
                    <col key={c.key} style={{ width: `${colWidths[c.key] ?? c.defaultWidth}px` }} />
                  ))}
                </colgroup>
                <thead className="sticky top-0 z-20">
                  <tr className="bg-[#dcebd0] border-b-2 border-[#587c82] text-[#0b2e4e] font-extrabold uppercase tracking-wider">
                    {PURCHASE_TABLE_COLS.map((col, colIdx) => {
                      const alignCls =
                        col.key === 'idx' || col.key === 'exp' || col.key === 'qty' || col.key === 'free' || col.key === 'disc'
                          ? 'text-center'
                          : col.key === 'ptr' || col.key === 'mrp' || col.key === 'retail' || col.key === 'whl' || col.key === 'amount'
                          ? 'text-right'
                          : 'text-left';
                      const isLast = colIdx === PURCHASE_TABLE_COLS.length - 1;
                      return (
                        <th
                          key={col.key}
                          className={`relative select-none px-1.5 ${thSizeCls} ${alignCls} ${
                            isLast ? '' : 'border-r border-[#9db497]'
                          }`}
                        >
                          <span className="block overflow-hidden text-ellipsis whitespace-nowrap">
                            {col.label}
                          </span>
                          {!isLast && (
                            <div
                              onMouseDown={(e) => startResize(col.key, e)}
                              title="Drag to resize column"
                              className="absolute right-0 top-0 bottom-0 w-1.5 cursor-col-resize hover:bg-[#1f3b36]/50 z-10"
                            />
                          )}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody className="text-[14.5px]">
                  {visibleRowsWithMetrics.map(({ row, metrics, catalogMed }, index) => {
                    const isFocused = focusedRowId === row.rowId;
                    const isMapperOpen = mapperRowId === row.rowId;
                    const isBatchDropOpen =
                      batchDropRowId === row.rowId && batchSuggestions.length > 0;
                    const totalStockForMapped = catalogMed
                      ? batches
                          .filter((b) => b.medicineId === catalogMed.id && b.status !== 'returned')
                          .reduce((s, b) => s + b.stripsInStock, 0)
                      : 0;

                    return (
                      <tr
                        key={row.rowId}
                        onFocusCapture={() => setFocusedRowId(row.rowId)}
                        onClick={() => setFocusedRowId(row.rowId)}
                        className={`border-b border-[#cbd5e1] transition-colors ${
                          isFocused ? 'bg-[#eef6ea]' : 'hover:bg-[#f6faf4]'
                        }`}
                      >
                        <td className={`${tdPadCls} text-center text-[13.5px] font-bold text-slate-600 border-r border-[#d7e2ea] tabular-nums`}>
                          {index + 1}
                        </td>

                        {/* PRODUCT & STOCK MAPPING (Large Bold Marg cell) */}
                        <td className={`${tdPadCls} border-r border-[#d7e2ea] relative`}>
                          <div className="flex items-center justify-between gap-1.5 min-w-0">
                            <div className="min-w-0 flex-1">
                              <input
                                type="text"
                                aria-label={`Medicine name row ${index + 1}`}
                                value={row.medicineName}
                                onChange={(e) =>
                                  updateRow(row.rowId, { medicineName: e.target.value })
                                }
                                onBlur={() => {
                                  if (
                                    !row.matchedMedicineId &&
                                    isMissingOrPlaceholderSalt(row.medicineName, row.salt)
                                  ) {
                                    triggerAutoSaltLookup(row.rowId, row.medicineName);
                                  }
                                }}
                                className={`w-full min-w-0 ${productInputSizeCls} px-1.5 font-sans font-extrabold text-black bg-transparent border-b border-transparent focus:border-[#1f3b36] focus:bg-[#1f3b36] focus:text-white focus:outline-none leading-snug tracking-tight`}
                              />
                              <div className="flex items-center gap-1.5 flex-wrap mt-0.5 text-[11.5px] min-w-0">
                                <button
                                  type="button"
                                  tabIndex={-1}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setMapperRowId(isMapperOpen ? null : row.rowId);
                                    setMapperQuery(row.medicineName);
                                  }}
                                  className={`font-bold cursor-pointer hover:underline truncate max-w-full ${
                                    catalogMed ? 'text-[#047857]' : 'text-amber-800'
                                  }`}
                                >
                                  {catalogMed
                                    ? `✓ Mapped (${totalStockForMapped}S)`
                                    : '+ New Item · Map Stock'}
                                </button>
                                <span className="text-slate-400">·</span>
                                <span className="text-slate-700 font-semibold truncate">
                                  {row.packSize} {row.packUnit} · {row.gstRate}%
                                </span>
                              </div>
                            </div>

                            <button
                              type="button"
                              tabIndex={-1}
                              onClick={(e) => {
                                e.stopPropagation();
                                deleteRow(row.rowId);
                              }}
                              title="Remove row"
                              className="w-7 h-7 flex items-center justify-center rounded text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer shrink-0"
                            >
                              <span className="material-symbols-outlined text-[18px]">delete</span>
                            </button>
                          </div>

                          {/* Clean Catalog Mapper Popover */}
                          {isMapperOpen && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className="absolute left-2 top-full mt-0.5 w-96 bg-white border border-[#294d50] shadow-xl z-50 p-3 flex flex-col gap-2"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[12px] font-bold text-[#0b2e4e] uppercase">
                                  Map to Existing Stock Item
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setMapperRowId(null)}
                                  className="text-slate-500 hover:text-slate-900 font-bold text-[16px] leading-none cursor-pointer"
                                >
                                  ×
                                </button>
                              </div>
                              <input
                                type="text"
                                autoFocus
                                value={mapperQuery}
                                onChange={(e) => setMapperQuery(e.target.value)}
                                placeholder="Search medicine or salt..."
                                className="w-full h-9 px-2.5 border border-[#9ab6c9] text-[13px] text-[#0b2e4e] focus:border-[#1d6fd6] focus:outline-none"
                              />
                              <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 border border-slate-200">
                                {mapperMatches.map((m) => (
                                  <button
                                    key={m.id}
                                    type="button"
                                    onClick={() => mapRowToMedicine(row.rowId, m)}
                                    className="w-full px-2.5 py-2 text-left hover:bg-[#dfeef7] cursor-pointer"
                                  >
                                    <div className="text-[13px] font-bold text-[#0b2e4e] truncate">
                                      {m.name}
                                    </div>
                                    <div className="text-[11px] text-slate-500 truncate">
                                      {m.salt} · {m.packSize} {m.packUnit} · Rack {m.rack}
                                    </div>
                                  </button>
                                ))}
                              </div>
                              {row.matchedMedicineId && (
                                <button
                                  type="button"
                                  onClick={() => unmapRowToNew(row.rowId)}
                                  className="w-full py-1.5 bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-[11.5px] font-bold cursor-pointer"
                                >
                                  Unmap (Save as New Stock Item)
                                </button>
                              )}
                            </div>
                          )}
                        </td>

                        {/* BATCH */}
                        <td className={`${tdPadCls} border-r border-[#d5e2eb] relative`}>
                          <input
                            ref={registerField(`${row.rowId}:batch`)}
                            type="text"
                            aria-label={`Batch number row ${index + 1}`}
                            value={row.batchNo}
                            placeholder="BATCH"
                            onFocus={(e) => {
                              e.target.select();
                              if (row.batchNo.trim().length >= 2) {
                                const matches = lookupBatchMatches(
                                  row.batchNo,
                                  batches,
                                  medicines,
                                  5
                                );
                                setBatchSuggestions(matches);
                                setBatchDropRowId(matches.length > 0 ? row.rowId : null);
                              }
                            }}
                            onBlur={() => {
                              window.setTimeout(() => {
                                setBatchDropRowId((cur) => (cur === row.rowId ? null : cur));
                              }, 150);
                            }}
                            onChange={(e) => {
                              const raw = e.target.value;
                              const gs1 = parseGs1PharmaBarcode(raw);
                              const nextBatch = (gs1?.batchNo ?? raw).toUpperCase();
                              updateRow(row.rowId, {
                                batchNo: nextBatch,
                                ...(gs1?.expiryMmYy ? { expiry: gs1.expiryMmYy } : {}),
                              });
                              if (nextBatch.length >= 2) {
                                const matches = lookupBatchMatches(
                                  nextBatch,
                                  batches,
                                  medicines,
                                  5
                                );
                                setBatchSuggestions(matches);
                                setBatchDropRowId(matches.length > 0 ? row.rowId : null);
                              } else {
                                setBatchDropRowId(null);
                              }
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                if (isBatchDropOpen && batchSuggestions[0]) {
                                  applyBatchMemoryRecord(row.rowId, batchSuggestions[0]);
                                }
                                advanceCell(row.rowId, 'batch');
                              } else if (e.key === 'ArrowUp') {
                                e.preventDefault();
                                moveRowVertical(row.rowId, 'batch', -1);
                              } else if (e.key === 'ArrowDown') {
                                e.preventDefault();
                                moveRowVertical(row.rowId, 'batch', 1);
                              }
                            }}
                            className={`w-full min-w-0 ${cellInputSizeCls} px-1.5 bg-white border border-[#9cb397] rounded-xs font-bold text-black uppercase focus:bg-[#1f3b36] focus:text-white focus:border-[#1f3b36] focus:outline-none`}
                          />
                          {isBatchDropOpen && (
                            <div className="absolute left-0 top-full mt-0.5 w-80 bg-white border border-[#294d50] shadow-xl z-50 divide-y divide-slate-100">
                              <div className="px-2.5 py-1.5 bg-[#dcebd0] text-[12px] font-bold text-[#0b2e4e]">
                                Batch Memory Auto-Fill
                              </div>
                              {batchSuggestions.map((rec) => (
                                <button
                                  key={`${rec.batchNo}-${rec.medicineName}`}
                                  type="button"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={() => applyBatchMemoryRecord(row.rowId, rec)}
                                  className="w-full px-2.5 py-2 text-left hover:bg-[#eef6ea] cursor-pointer"
                                >
                                  <div className="flex items-center justify-between gap-2 text-[12.5px] font-bold text-[#0b2e4e]">
                                    <span>#{rec.batchNo}</span>
                                    <span className="text-[#047857] tabular-nums">
                                      PTR {formatINR(rec.ptr)} · MRP {formatINR(rec.mrp)}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-slate-500 truncate">
                                    {rec.medicineName} · Exp {rec.expiry}
                                  </div>
                                </button>
                              ))}
                            </div>
                          )}
                        </td>

                        {/* EXP */}
                        <td className={`${tdPadCls} border-r border-[#d7e2ea]`}>
                          <input
                            ref={registerField(`${row.rowId}:exp`)}
                            type="text"
                            aria-label={`Expiry row ${index + 1}`}
                            value={row.expiry}
                            placeholder="MM/YY"
                            maxLength={5}
                            onFocus={(e) => e.target.select()}
                            onChange={(e) =>
                              updateRow(row.rowId, { expiry: formatExpiryInput(e.target.value) })
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                advanceCell(row.rowId, 'exp');
                              } else if (e.key === 'ArrowUp') {
                                e.preventDefault();
                                moveRowVertical(row.rowId, 'exp', -1);
                              } else if (e.key === 'ArrowDown') {
                                e.preventDefault();
                                moveRowVertical(row.rowId, 'exp', 1);
                              }
                            }}
                            className={`w-full min-w-0 ${cellInputSizeCls} px-1 text-center bg-white border border-[#9cb397] rounded-xs font-bold text-[#1e3a8a] tabular-nums focus:bg-[#1f3b36] focus:text-white focus:border-[#1f3b36] focus:outline-none`}
                          />
                        </td>

                        {/* QTY */}
                        <td className={`${tdPadCls} border-r border-[#d7e2ea]`}>
                          <input
                            ref={registerField(`${row.rowId}:qty`)}
                            type="number"
                            min={0}
                            aria-label={`Quantity row ${index + 1}`}
                            value={row.noOfPack === 0 ? '' : row.noOfPack}
                            onFocus={(e) => e.target.select()}
                            onChange={(e) =>
                              updateRow(row.rowId, {
                                noOfPack: Math.max(0, parseInt(e.target.value, 10) || 0),
                              })
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                advanceCell(row.rowId, 'qty');
                              } else if (e.key === 'ArrowUp') {
                                e.preventDefault();
                                moveRowVertical(row.rowId, 'qty', -1);
                              } else if (e.key === 'ArrowDown') {
                                e.preventDefault();
                                moveRowVertical(row.rowId, 'qty', 1);
                              }
                            }}
                            className={`w-full min-w-0 ${cellInputSizeCls} px-1 text-center bg-white border border-[#9cb397] rounded-xs font-extrabold text-[#1e3a8a] tabular-nums focus:bg-[#1f3b36] focus:text-white focus:border-[#1f3b36] focus:outline-none`}
                          />
                        </td>

                        {/* FREE */}
                        <td className={`${tdPadCls} border-r border-[#d7e2ea]`}>
                          <input
                            ref={registerField(`${row.rowId}:free`)}
                            type="number"
                            min={0}
                            step="any"
                            aria-label={`Free qty row ${index + 1}`}
                            value={row.freePacks === 0 ? '' : row.freePacks}
                            placeholder="0"
                            onFocus={(e) => e.target.select()}
                            onChange={(e) =>
                              updateRow(row.rowId, {
                                freePacks: Math.max(0, parseFloat(e.target.value) || 0),
                              })
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                advanceCell(row.rowId, 'free');
                              } else if (e.key === 'ArrowUp') {
                                e.preventDefault();
                                moveRowVertical(row.rowId, 'free', -1);
                              } else if (e.key === 'ArrowDown') {
                                e.preventDefault();
                                moveRowVertical(row.rowId, 'free', 1);
                              }
                            }}
                            className={`w-full min-w-0 ${cellInputSizeCls} px-1 text-center bg-white border border-[#9cb397] rounded-xs font-extrabold text-[#1e3a8a] tabular-nums focus:bg-[#1f3b36] focus:text-white focus:border-[#1f3b36] focus:outline-none`}
                          />
                        </td>

                        {/* P.RATE */}
                        <td className={`${tdPadCls} border-r border-[#d7e2ea]`}>
                          <input
                            ref={registerField(`${row.rowId}:ptr`)}
                            type="number"
                            min={0}
                            step="0.01"
                            aria-label={`Purchase rate row ${index + 1}`}
                            value={row.purchaseRate === 0 ? '' : row.purchaseRate}
                            placeholder="0.00"
                            onFocus={(e) => e.target.select()}
                            onChange={(e) =>
                              updateRow(row.rowId, {
                                purchaseRate: Math.max(0, parseFloat(e.target.value) || 0),
                              })
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                advanceCell(row.rowId, 'ptr');
                              } else if (e.key === 'ArrowUp') {
                                e.preventDefault();
                                moveRowVertical(row.rowId, 'ptr', -1);
                              } else if (e.key === 'ArrowDown') {
                                e.preventDefault();
                                moveRowVertical(row.rowId, 'ptr', 1);
                              }
                            }}
                            className={`w-full min-w-0 ${cellInputSizeCls} px-1.5 text-right bg-white border border-[#9cb397] rounded-xs font-extrabold text-[#1e3a8a] tabular-nums focus:bg-[#1f3b36] focus:text-white focus:border-[#1f3b36] focus:outline-none`}
                          />
                        </td>

                        {/* DIS% */}
                        <td className={`${tdPadCls} border-r border-[#d7e2ea]`}>
                          <input
                            ref={registerField(`${row.rowId}:disc`)}
                            type="number"
                            min={0}
                            max={100}
                            step="0.1"
                            aria-label={`Discount percent row ${index + 1}`}
                            value={row.discountPct === 0 ? '' : row.discountPct}
                            placeholder="0"
                            onFocus={(e) => e.target.select()}
                            onChange={(e) =>
                              updateRow(row.rowId, {
                                discountPct: Math.min(
                                  100,
                                  Math.max(0, parseFloat(e.target.value) || 0)
                                ),
                              })
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                advanceCell(row.rowId, 'disc');
                              } else if (e.key === 'ArrowUp') {
                                e.preventDefault();
                                moveRowVertical(row.rowId, 'disc', -1);
                              } else if (e.key === 'ArrowDown') {
                                e.preventDefault();
                                moveRowVertical(row.rowId, 'disc', 1);
                              }
                            }}
                            className={`w-full min-w-0 ${cellInputSizeCls} px-1 text-center bg-white border border-[#9cb397] rounded-xs font-extrabold text-[#1e3a8a] tabular-nums focus:bg-[#1f3b36] focus:text-white focus:border-[#1f3b36] focus:outline-none`}
                          />
                        </td>

                        {/* MRP */}
                        <td className={`${tdPadCls} border-r border-[#d7e2ea]`}>
                          <input
                            ref={registerField(`${row.rowId}:mrp`)}
                            type="number"
                            min={0}
                            step="0.01"
                            aria-label={`MRP row ${index + 1}`}
                            value={row.mrp === 0 ? '' : row.mrp}
                            placeholder="0.00"
                            onFocus={(e) => e.target.select()}
                            onChange={(e) => {
                              const nextMrp = Math.max(0, parseFloat(e.target.value) || 0);
                              updateRow(row.rowId, {
                                mrp: nextMrp,
                                retailRate:
                                  row.retailRate === 0 || row.retailRate === row.mrp
                                    ? nextMrp
                                    : row.retailRate,
                              });
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                advanceCell(row.rowId, 'mrp');
                              } else if (e.key === 'ArrowUp') {
                                e.preventDefault();
                                moveRowVertical(row.rowId, 'mrp', -1);
                              } else if (e.key === 'ArrowDown') {
                                e.preventDefault();
                                moveRowVertical(row.rowId, 'mrp', 1);
                              }
                            }}
                            className={`w-full min-w-0 ${cellInputSizeCls} px-1 text-right bg-white border border-[#9cb397] rounded-xs font-extrabold text-black tabular-nums focus:bg-[#1f3b36] focus:text-white focus:border-[#1f3b36] focus:outline-none`}
                          />
                        </td>

                        {/* RETAIL RATE */}
                        <td className={`${tdPadCls} border-r border-[#d7e2ea]`}>
                          <input
                            ref={registerField(`${row.rowId}:retail`)}
                            type="number"
                            min={0}
                            step="0.01"
                            aria-label={`Retail rate row ${index + 1}`}
                            value={row.retailRate === 0 ? '' : row.retailRate}
                            placeholder="Ret"
                            onFocus={(e) => e.target.select()}
                            onChange={(e) =>
                              updateRow(row.rowId, {
                                retailRate: Math.max(0, parseFloat(e.target.value) || 0),
                              })
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                advanceCell(row.rowId, 'retail');
                              } else if (e.key === 'ArrowUp') {
                                e.preventDefault();
                                moveRowVertical(row.rowId, 'retail', -1);
                              } else if (e.key === 'ArrowDown') {
                                e.preventDefault();
                                moveRowVertical(row.rowId, 'retail', 1);
                              }
                            }}
                            className={`w-full min-w-0 ${cellInputSizeCls} px-1 text-right bg-white border border-[#9cb397] rounded-xs font-extrabold text-[#047857] tabular-nums focus:bg-[#1f3b36] focus:text-white focus:border-[#1f3b36] focus:outline-none`}
                          />
                        </td>

                        {/* WHOLESALE RATE */}
                        <td className={`${tdPadCls} border-r border-[#d7e2ea]`}>
                          <input
                            ref={registerField(`${row.rowId}:whl`)}
                            type="number"
                            min={0}
                            step="0.01"
                            aria-label={`Wholesale rate row ${index + 1}`}
                            value={row.doctorRate === 0 ? '' : row.doctorRate}
                            placeholder="Whl"
                            onFocus={(e) => e.target.select()}
                            onChange={(e) =>
                              updateRow(row.rowId, {
                                doctorRate: Math.max(0, parseFloat(e.target.value) || 0),
                              })
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                advanceCell(row.rowId, 'whl');
                              } else if (e.key === 'ArrowUp') {
                                e.preventDefault();
                                moveRowVertical(row.rowId, 'whl', -1);
                              } else if (e.key === 'ArrowDown') {
                                e.preventDefault();
                                moveRowVertical(row.rowId, 'whl', 1);
                              }
                            }}
                            className={`w-full min-w-0 ${cellInputSizeCls} px-1 text-right bg-white border border-[#9cb397] rounded-xs font-extrabold text-[#1e3a8a] tabular-nums focus:bg-[#1f3b36] focus:text-white focus:border-[#1f3b36] focus:outline-none`}
                          />
                        </td>

                        {/* AMOUNT */}
                        <td className={`${tdPadCls} text-right tabular-nums whitespace-nowrap overflow-hidden text-ellipsis`}>
                          <span className="text-[14.5px] font-extrabold text-[#0b2e4e]">
                            {formatINR(metrics.netPayable)}
                          </span>
                        </td>
                      </tr>
                    );
                  })}

                  {/* ACTIVE INLINE PRODUCT ENTRY ROW (Spacious Marg Book Flow) */}
                  <tr className="border-b-2 border-[#7d9978] bg-[#f1f8ed]">
                    <td className="py-2 px-2 text-center text-[13px] font-extrabold text-[#1f3b36] border-r border-[#c5d6c0]">
                      {rows.length + 1}
                    </td>
                    <td colSpan={11} className="p-0 relative">
                      <div ref={searchContainerRef} className="relative flex items-center w-full">
                        <div className="flex items-center gap-1 pl-2.5 pr-1.5 shrink-0">
                          <span className="px-2 py-0.5 rounded-xs bg-[#047857] text-white text-[10.5px] font-extrabold tracking-wide whitespace-nowrap">
                            + ADD STOCK
                          </span>
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={() => {
                              setSearchMode('medicine');
                              inlineSearchRef.current?.focus();
                            }}
                            className={`px-2 py-1 rounded-xs text-[11px] font-bold cursor-pointer ${
                              searchMode === 'medicine'
                                ? 'bg-[#1f3b36] text-white'
                                : 'bg-white border border-[#9cb397] text-slate-700'
                            }`}
                          >
                            Med
                          </button>
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={() => {
                              setSearchMode('salt');
                              inlineSearchRef.current?.focus();
                            }}
                            className={`px-2 py-1 rounded-xs text-[11px] font-bold cursor-pointer ${
                              searchMode === 'salt'
                                ? 'bg-[#047857] text-white'
                                : 'bg-white border border-[#9cb397] text-slate-700'
                            }`}
                          >
                            Salt
                          </button>
                        </div>

                        <input
                          ref={inlineSearchRef}
                          type="text"
                          value={inlineQuery}
                          onFocus={() => setSearchFocused(true)}
                          onChange={(e) => {
                            setInlineQuery(e.target.value);
                            setSearchFocused(true);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.preventDefault();
                              setInlineQuery('');
                              setSearchFocused(false);
                              return;
                            }
                            if (e.key === 'ArrowDown') {
                              e.preventDefault();
                              const totalOptions = catalogMatches.length + masterInlineMatches.length;
                              setHighlightedIdx((prev) =>
                                totalOptions > 0
                                  ? Math.min(totalOptions - 1, prev + 1)
                                  : 0
                              );
                              return;
                            }
                            if (e.key === 'ArrowUp') {
                              if (!inlineQuery.trim() && rows.length > 0) {
                                e.preventDefault();
                                const lastId = rows[rows.length - 1].rowId;
                                setFocusedRowId(lastId);
                                focusFieldKey(`${lastId}:batch`, true);
                                return;
                              }
                              e.preventDefault();
                              setHighlightedIdx((prev) => Math.max(0, prev - 1));
                              return;
                            }
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              const trimmed = inlineQuery.trim();
                              if (!trimmed) return;
                              if (highlightedIdx < catalogMatches.length && catalogMatches[highlightedIdx]) {
                                const chosen = catalogMatches[highlightedIdx];
                                addExistingCatalogRow(chosen.med, chosen.latestBatch);
                              } else if (
                                highlightedIdx >= catalogMatches.length &&
                                masterInlineMatches[highlightedIdx - catalogMatches.length]
                              ) {
                                addMasterCatalogRow(
                                  masterInlineMatches[highlightedIdx - catalogMatches.length]
                                );
                              } else if (catalogMatches[0]) {
                                addExistingCatalogRow(
                                  catalogMatches[0].med,
                                  catalogMatches[0].latestBatch
                                );
                              } else if (masterInlineMatches[0]) {
                                addMasterCatalogRow(masterInlineMatches[0]);
                              } else {
                                addNewUnmappedRow(trimmed);
                              }
                            }
                          }}
                          placeholder="Yahan medicine ka naam type karein (Stock Map / New Item) — ya Enter dabayein..."
                          aria-label="Inline purchase product entry"
                          className="w-full h-11 px-3 bg-transparent font-sans text-[15px] font-bold text-black placeholder:text-slate-500 focus:outline-none"
                        />

                        {inlineQuery && (
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={() => {
                              setInlineQuery('');
                              inlineSearchRef.current?.focus();
                            }}
                            className="px-2 text-slate-400 hover:text-slate-700 cursor-pointer"
                            aria-label="Clear product query"
                          >
                            <span className="material-symbols-outlined text-[18px]">close</span>
                          </button>
                        )}
                        <div className="flex items-center gap-2 pr-3 shrink-0">
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={() => addNewUnmappedRow(inlineQuery.trim() || 'New Medicine')}
                            className="h-7 px-2.5 rounded-xs bg-white hover:bg-[#1f3b36] hover:text-white border border-[#7d9978] text-[#0b2e4e] text-[11.5px] font-bold cursor-pointer whitespace-nowrap transition-colors"
                          >
                            + Blank Row
                          </button>
                          <span className="hidden xl:inline text-[11.5px] text-slate-500 whitespace-nowrap">
                            Enter = Add · F3 Scan Bill
                          </span>
                        </div>

                        {renderInlineProductPopover()}
                      </div>
                    </td>
                  </tr>

                  {/* BLANK RULED FILLER ROWS (Tall Spacious Marg Grid) */}
                  {Array.from({ length: fillerRowCount }).map((_, idx) => (
                    <tr
                      key={`filler-${idx}`}
                      onClick={() => inlineSearchRef.current?.focus()}
                      className="h-11 border-b border-[#d5e2eb] bg-white hover:bg-[#fafcfe] cursor-text"
                    >
                      <td className="border-r border-[#e4edf4]" />
                      <td className="border-r border-[#e4edf4]" />
                      <td className="border-r border-[#e4edf4]" />
                      <td className="border-r border-[#e4edf4]" />
                      <td className="border-r border-[#e4edf4]" />
                      <td className="border-r border-[#e4edf4]" />
                      <td className="border-r border-[#e4edf4]" />
                      <td className="border-r border-[#e4edf4]" />
                      <td className="border-r border-[#e4edf4]" />
                      <td className="border-r border-[#e4edf4]" />
                      <td className="border-r border-[#e4edf4]" />
                      <td />
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            /* MOBILE RESPONSIVE PURCHASE ENTRY (< 1024px) */
            <div className="bg-white p-3 flex flex-col gap-3">
              <div ref={searchContainerRef} className="relative">
                <div className="flex items-center h-12 rounded border border-[#7ea7bc] bg-[#f8fcff]">
                  <button
                    type="button"
                    onClick={() =>
                      setSearchMode((prev) => (prev === 'medicine' ? 'salt' : 'medicine'))
                    }
                    className={`h-9 ml-1.5 px-3 rounded text-[12px] font-mono font-bold shrink-0 cursor-pointer ${
                      searchMode === 'salt' ? 'bg-[#047857] text-white' : 'bg-[#0b2e4e] text-white'
                    }`}
                  >
                    {searchMode === 'salt' ? 'Salt' : 'Med'}
                  </button>
                  <input
                    ref={inlineSearchRef}
                    type="text"
                    value={inlineQuery}
                    onFocus={() => setSearchFocused(true)}
                    onChange={(e) => {
                      setInlineQuery(e.target.value);
                      setSearchFocused(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && inlineQuery.trim()) {
                        e.preventDefault();
                        if (catalogMatches[highlightedIdx]) {
                          addExistingCatalogRow(
                            catalogMatches[highlightedIdx].med,
                            catalogMatches[highlightedIdx].latestBatch
                          );
                        } else if (
                          highlightedIdx >= catalogMatches.length &&
                          masterInlineMatches[highlightedIdx - catalogMatches.length]
                        ) {
                          addMasterCatalogRow(
                            masterInlineMatches[highlightedIdx - catalogMatches.length]
                          );
                        } else if (catalogMatches[0]) {
                          addExistingCatalogRow(
                            catalogMatches[0].med,
                            catalogMatches[0].latestBatch
                          );
                        } else if (masterInlineMatches[0]) {
                          addMasterCatalogRow(masterInlineMatches[0]);
                        } else {
                          addNewUnmappedRow(inlineQuery);
                        }
                      }
                    }}
                    placeholder="Type medicine to map or add new..."
                    className="w-full h-11 px-3 bg-transparent text-[14.5px] font-medium text-[#0b2e4e] focus:outline-none"
                  />
                </div>
                {renderInlineProductPopover()}
              </div>

              {visibleRowsWithMetrics.length === 0 ? (
                <div className="py-8 px-4 text-center border border-dashed border-[#9ab6c9] bg-[#f8fcff] flex flex-col items-center gap-3">
                  <p className="text-[14.5px] font-bold text-[#0b2e4e]">
                    Add medicines above or scan supplier PDF / Photo bill
                  </p>
                  <button
                    type="button"
                    onClick={onOpenBillUpload}
                    className="min-h-[44px] px-5 py-2.5 rounded bg-[#047857] text-white font-mono text-[13px] font-bold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[20px]">document_scanner</span>
                    <span>Scan / Upload Supplier Bill</span>
                  </button>
                </div>
              ) : (
                visibleRowsWithMetrics.map(({ row, metrics, catalogMed }, index) => (
                  <div
                    key={row.rowId}
                    onClick={() => setFocusedRowId(row.rowId)}
                    className={`p-3 border bg-white flex flex-col gap-2.5 ${
                      focusedRowId === row.rowId
                        ? 'border-[#1d6fd6] bg-[#f4faff]'
                        : 'border-[#9ab6c9]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-[12px] font-bold text-slate-400">
                            #{index + 1}
                          </span>
                          <input
                            type="text"
                            value={row.medicineName}
                            onChange={(e) =>
                              updateRow(row.rowId, { medicineName: e.target.value })
                            }
                            className="font-bold text-[15px] text-[#0b2e4e] bg-transparent border-b border-slate-200 focus:border-[#1d6fd6] focus:outline-none min-w-0 flex-1"
                          />
                        </div>
                        <div className="mt-1 font-mono text-[11.5px] font-bold">
                          <span className={catalogMed ? 'text-[#047857]' : 'text-amber-700'}>
                            {catalogMed ? `✓ Mapped → ${catalogMed.name}` : '+ New Stock Item'}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono text-[15px] font-extrabold text-[#0b2e4e] tabular-nums">
                          {formatINR(metrics.netPayable)}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteRow(row.rowId);
                          }}
                          className="w-9 h-9 flex items-center justify-center rounded bg-slate-100 text-slate-600 hover:text-red-600"
                          aria-label={`Remove ${row.medicineName}`}
                        >
                          <span className="material-symbols-outlined text-[19px]">delete</span>
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono text-[12px]">
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-bold text-slate-500">BATCH</span>
                        <input
                          type="text"
                          value={row.batchNo}
                          onChange={(e) =>
                            updateRow(row.rowId, { batchNo: e.target.value.toUpperCase() })
                          }
                          className="h-10 px-2 border border-[#9ab6c9] rounded bg-white font-bold text-[#0b2e4e] uppercase"
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-bold text-slate-500">EXP (MM/YY)</span>
                        <input
                          type="text"
                          value={row.expiry}
                          maxLength={5}
                          onChange={(e) =>
                            updateRow(row.rowId, { expiry: formatExpiryInput(e.target.value) })
                          }
                          className="h-10 px-2 border border-[#9ab6c9] rounded bg-white text-center font-semibold"
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-bold text-slate-500">QTY + FREE</span>
                        <div className="flex gap-1.5">
                          <input
                            type="number"
                            min={0}
                            value={row.noOfPack}
                            onChange={(e) =>
                              updateRow(row.rowId, {
                                noOfPack: Math.max(0, parseInt(e.target.value, 10) || 0),
                              })
                            }
                            className="w-full h-10 px-1 border border-[#9ab6c9] rounded text-center font-bold"
                          />
                          <input
                            type="number"
                            min={0}
                            value={row.freePacks}
                            onChange={(e) =>
                              updateRow(row.rowId, {
                                freePacks: Math.max(0, parseFloat(e.target.value) || 0),
                              })
                            }
                            className="w-16 h-10 px-1 border border-[#9ab6c9] rounded text-center font-bold text-[#047857]"
                          />
                        </div>
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-bold text-slate-500">PTR / MRP</span>
                        <div className="flex gap-1.5">
                          <input
                            type="number"
                            step="0.01"
                            value={row.purchaseRate || ''}
                            placeholder="PTR"
                            onChange={(e) =>
                              updateRow(row.rowId, {
                                purchaseRate: Math.max(0, parseFloat(e.target.value) || 0),
                              })
                            }
                            className="w-full h-10 px-1.5 border border-[#9ab6c9] rounded text-right font-bold"
                          />
                          <input
                            type="number"
                            step="0.01"
                            value={row.mrp || ''}
                            placeholder="MRP"
                            onChange={(e) =>
                              updateRow(row.rowId, {
                                mrp: Math.max(0, parseFloat(e.target.value) || 0),
                              })
                            }
                            className="w-full h-10 px-1.5 border border-[#9ab6c9] rounded text-right font-bold"
                          />
                        </div>
                      </label>
                      <label className="flex flex-col gap-1 col-span-2 sm:col-span-4">
                        <span className="text-[11px] font-bold text-slate-500">RETAIL RATE / WHL RATE</span>
                        <div className="flex gap-1.5">
                          <input
                            type="number"
                            step="0.01"
                            value={row.retailRate || ''}
                            placeholder="Retail ₹"
                            onChange={(e) =>
                              updateRow(row.rowId, {
                                retailRate: Math.max(0, parseFloat(e.target.value) || 0),
                              })
                            }
                            className="w-full h-10 px-2 border border-[#9ab6c9] rounded text-right font-bold text-[#047857]"
                          />
                          <input
                            type="number"
                            step="0.01"
                            value={row.doctorRate || ''}
                            placeholder="Whl ₹"
                            onChange={(e) =>
                              updateRow(row.rowId, {
                                doctorRate: Math.max(0, parseFloat(e.target.value) || 0),
                              })
                            }
                            className="w-full h-10 px-2 border border-[#9ab6c9] rounded text-right font-bold text-[#1e3a8a]"
                          />
                        </div>
                      </label>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* 4. MARG BOTTOM 3-BOX INSPECTOR + BILL CHECK + FINANCIAL TOTALS */}
          <section
            aria-label="Purchase Item Inspector and Totals"
            className={`${
              isDesktop ? 'bg-[#dcebd0] border-t-2 border-[#587c82] shrink-0' : 'bg-[#dfeef7] border-t border-[#587c82]'
            } grid font-mono text-[13.5px] ${
              isDesktop ? 'grid-cols-1 lg:grid-cols-12' : 'grid-cols-1'
            }`}
          >
            {/* LEFT PANEL (5 cols): Active Row Mapping & Item Master */}
            <div className={`${isDesktop ? 'lg:col-span-5 lg:border-r lg:border-b-0' : ''} p-2.5 border-b border-[#587c82] flex flex-col justify-between gap-1.5`}>
              {inspectedEntry ? (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12.5px] font-bold text-[#0b2e4e] uppercase tracking-wide truncate">
                      {inspectedEntry.catalogMed
                        ? `Mapped → ${inspectedEntry.catalogMed.name}`
                        : `New Item: ${inspectedEntry.row.medicineName}`}
                    </span>
                    <button
                      type="button"
                      disabled={saltLookupLoadingId === inspectedEntry.row.rowId}
                      onClick={() => {
                        const target = inspectedEntry.row;
                        setSaltLookupLoadingId(target.rowId);
                        lookupMedicineSaltsApi([
                          { key: target.rowId, medicineName: target.medicineName },
                        ])
                          .then((res) => {
                            const m = res[0];
                            if (m) {
                              updateRow(target.rowId, {
                                salt: m.salt || target.salt,
                                manufacturer: m.manufacturer || target.manufacturer,
                                schedule: m.schedule || target.schedule,
                                metaEdited: true,
                              });
                            }
                          })
                          .finally(() => setSaltLookupLoadingId(null));
                      }}
                      className="px-2 py-0.5 rounded-xs bg-white hover:bg-[#0b2e4e] hover:text-white border border-[#8fb2c9] text-[#0b2e4e] text-[11px] font-bold cursor-pointer whitespace-nowrap"
                    >
                      {saltLookupLoadingId === inspectedEntry.row.rowId
                        ? 'Finding...'
                        : isDesktop
                        ? 'Auto Salt [F4]'
                        : 'Auto Salt'}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[12px]">
                    <div className="sm:col-span-2">
                      <SaltAutocompleteInput
                        value={inspectedEntry.row.salt}
                        onChange={(val) =>
                          updateRow(inspectedEntry.row.rowId, { salt: val, metaEdited: true })
                        }
                        medicines={medicines}
                        placeholder="Salt / Composition (e.g. Paracetamol 500mg)"
                        inputClassName="w-full h-7 px-2 rounded-xs bg-white border border-[#9ab6c9] text-[12px] font-semibold text-[#0b2e4e] focus:border-[#1f3b36] focus:outline-none"
                      />
                    </div>

                    <div className="flex items-center gap-1.5">
                      <span className="w-11 text-[#0b2e4e] font-bold shrink-0">Pack:</span>
                      <input
                        type="number"
                        min={1}
                        value={inspectedEntry.row.packSize}
                        onChange={(e) =>
                          updateRow(inspectedEntry.row.rowId, {
                            packSize: Math.max(1, parseInt(e.target.value, 10) || 1),
                          })
                        }
                        className="w-14 h-7 px-1.5 bg-white border border-[#9ab6c9] text-center font-bold tabular-nums"
                      />
                      <select
                        value={inspectedEntry.row.packUnit}
                        onChange={(e) =>
                          updateRow(inspectedEntry.row.rowId, { packUnit: e.target.value })
                        }
                        className="flex-1 h-7 px-1.5 bg-white border border-[#9ab6c9] text-[12px] font-bold"
                      >
                        {PACK_UNIT_OPTIONS.map((u) => (
                          <option key={u} value={u}>
                            {u}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <span className="w-11 text-[#0b2e4e] font-bold shrink-0">GST %:</span>
                      <select
                        value={inspectedEntry.row.gstRate}
                        onChange={(e) =>
                          updateRow(inspectedEntry.row.rowId, {
                            gstRate: Number(e.target.value) as 0 | 5 | 12 | 18,
                          })
                        }
                        className="w-16 h-7 px-1 bg-white border border-[#9ab6c9] font-bold text-[#0b2e4e]"
                      >
                        {[0, 5, 12, 18].map((r) => (
                          <option key={r} value={r}>
                            {r}%
                          </option>
                        ))}
                      </select>
                      <span className="text-[11px] text-slate-600 shrink-0 ml-0.5">Rack:</span>
                      <input
                        type="text"
                        value={inspectedEntry.row.rack}
                        onChange={(e) =>
                          updateRow(inspectedEntry.row.rowId, {
                            rack: e.target.value.toUpperCase(),
                          })
                        }
                        className="flex-1 min-w-0 h-7 px-1.5 bg-white border border-[#9ab6c9] text-center font-bold uppercase"
                      />
                    </div>

                    <div className="flex items-center gap-1.5">
                      <span className="w-11 text-[#0b2e4e] font-bold shrink-0">Ret ₹:</span>
                      <input
                        type="number"
                        step="0.01"
                        value={inspectedEntry.row.retailRate || ''}
                        onChange={(e) =>
                          updateRow(inspectedEntry.row.rowId, {
                            retailRate: Math.max(0, parseFloat(e.target.value) || 0),
                          })
                        }
                        className="w-20 h-7 px-1.5 bg-white border border-[#9ab6c9] text-right font-bold text-[#047857] tabular-nums"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          updateRow(inspectedEntry.row.rowId, {
                            retailRate: round2(inspectedEntry.row.mrp * 0.9),
                          })
                        }
                        className="px-1.5 h-7 bg-white border border-[#9ab6c9] text-[10.5px] font-bold hover:bg-[#0b2e4e] hover:text-white cursor-pointer"
                      >
                        -10%
                      </button>
                      <span className="text-[11px] text-[#0b2e4e] font-bold shrink-0 ml-1">Whl:</span>
                      <input
                        type="number"
                        step="0.01"
                        value={inspectedEntry.row.doctorRate || ''}
                        onChange={(e) =>
                          updateRow(inspectedEntry.row.rowId, {
                            doctorRate: Math.max(0, parseFloat(e.target.value) || 0),
                          })
                        }
                        className="flex-1 min-w-0 h-7 px-1.5 bg-white border border-[#9ab6c9] text-right font-bold text-[#1e3a8a] tabular-nums"
                      />
                    </div>

                    <div className="flex items-center gap-1.5">
                      <span className="w-11 text-[#0b2e4e] font-bold shrink-0">Schm:</span>
                      <input
                        type="text"
                        value={inspectedEntry.row.scheme}
                        placeholder="10+1"
                        onChange={(e) => {
                          const schemeVal = e.target.value;
                          updateRow(inspectedEntry.row.rowId, {
                            scheme: schemeVal,
                            freePacks: parseSchemeFreePacks(schemeVal, inspectedEntry.row.freePacks),
                          });
                        }}
                        className="w-16 h-7 px-1.5 bg-white border border-[#9ab6c9] text-center font-bold"
                      />
                      <span className="text-[11.5px] text-[#047857] font-bold whitespace-nowrap ml-auto tabular-nums">
                        Net: {formatINR(inspectedEntry.metrics.effectiveRatePerPack)}
                      </span>
                    </div>
                  </div>
                </>
              ) : (
                <div className="text-[12.5px] text-[#0b2e4e] py-1.5 leading-snug">
                  Select a medicine row above to verify Stock Mapping, Salt, Pack Size, GST%, Scheme
                  &amp; Sale Margin — or click{' '}
                  <strong>{isDesktop ? 'Scan / Upload Bill [F3]' : 'Scan / Upload Bill'}</strong>.
                </div>
              )}

              <div className="pt-1.5 border-t border-[#9db497] flex items-center justify-between text-[11px] text-slate-700 font-semibold tabular-nums">
                <span>
                  Packs: {billTotals.totalPaidPacks} Paid + {billTotals.totalFreePacks} Free
                </span>
                {isDesktop && (
                  <span className="hidden xl:inline">F2 Row · F3 Scan · F7 Supplier · F10 Save</span>
                )}
              </div>
            </div>

            {/* MIDDLE PANEL (3 cols): Paper Bill Cross-Check & Extras */}
            <div className={`${isDesktop ? 'lg:col-span-3 lg:border-r lg:border-b-0' : ''} p-2.5 border-b border-[#587c82] flex flex-col justify-between gap-1.5 tabular-nums text-[12px]`}>
              <div className="flex flex-col gap-1.5">
                <span className="text-[11.5px] font-extrabold text-[#0b2e4e] uppercase tracking-wide">
                  Bill Cross-Check
                </span>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-700 font-semibold">Bill Disc % :</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="0.1"
                    value={billDiscountPct}
                    placeholder="0"
                    onChange={(e) => setBillDiscountPct(e.target.value)}
                    className="w-24 h-7 px-2 bg-white border border-[#7d9978] text-right font-bold text-[#047857] focus:border-[#1f3b36] focus:outline-none"
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-700 font-semibold">Paper Bill ₹ :</span>
                  <input
                    type="number"
                    step="0.01"
                    value={printedBillTotalStr}
                    placeholder="Verify amt"
                    onChange={(e) => setPrintedBillTotalStr(e.target.value)}
                    className="w-24 h-7 px-2 bg-white border border-[#7d9978] text-right font-bold text-[#0b2e4e] focus:border-[#1f3b36] focus:outline-none"
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-700 font-semibold">Round Off :</span>
                  <input
                    type="number"
                    step="0.01"
                    value={roundOffOverrideStr}
                    placeholder={String(billTotals.roundOff)}
                    onChange={(e) => setRoundOffOverrideStr(e.target.value)}
                    className="w-24 h-7 px-2 bg-white border border-[#7d9978] text-right font-semibold text-slate-700 focus:border-[#1f3b36] focus:outline-none"
                  />
                </div>
              </div>

              {billTotals.printedNet > 0 && (
                <div
                  className={`px-2 py-1 text-[11.5px] font-bold flex items-center justify-between ${
                    Math.abs(billTotals.diffFromPrinted) < 0.01
                      ? 'bg-emerald-100 text-[#047857]'
                      : 'bg-red-100 text-red-700'
                  }`}
                >
                  <span>Match Diff :</span>
                  <span>
                    {billTotals.diffFromPrinted >= 0 ? '+' : ''}
                    {formatINR(billTotals.diffFromPrinted)}
                  </span>
                </div>
              )}
            </div>

            {/* RIGHT PANEL (4 cols): Classic Marg Purchase Totals */}
            <div className={`${isDesktop ? 'lg:col-span-4' : ''} p-2.5 flex flex-col justify-between gap-1 tabular-nums text-[14px]`}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#0b2e4e] font-bold">VALUE OF GOODS :</span>
                <span className="font-bold text-black text-[15px]">
                  {formatINR(billTotals.grossTotal)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#0b2e4e] font-bold">DISCOUNT :</span>
                <span className="font-bold text-[#047857] text-[15px]">
                  - {formatINR(billTotals.totalDiscount)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#0b2e4e] font-bold">CGST + SGST :</span>
                <span className="font-bold text-[#1e3a8a] text-[14.5px]">
                  {formatINR(billTotals.gstTotal)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-[12.5px] text-slate-700 font-semibold">
                <span>ROUND OFF :</span>
                <span>
                  {billTotals.roundOff >= 0 ? '+' : ''}
                  {formatINR(billTotals.roundOff)}
                </span>
              </div>
              <div className="pt-1.5 mt-0.5 border-t-2 border-[#587c82] flex items-center justify-between gap-2">
                <span className="text-[15.5px] font-extrabold text-[#0b2e4e]">NET AMOUNT :</span>
                <span className="text-[24px] font-extrabold text-black tracking-tight">
                  {formatINR(billTotals.netBillPayable)}
                </span>
              </div>
            </div>
          </section>

          {/* 5. BOTTOM COMMAND TOOLBAR */}
          {isDesktop ? (
            <div className="bg-[#294d50] text-white px-4 py-1.5 flex flex-wrap items-center justify-between gap-2.5 font-mono text-[13px] shrink-0">
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={onOpenBillUpload}
                  className="min-h-[38px] px-3 py-1.5 rounded-xs border border-white/25 bg-white/10 hover:bg-white/20 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <span className="material-symbols-outlined text-[17px]">document_scanner</span>
                  <span>Scan Bill [F3]</span>
                </button>
                <button
                  type="button"
                  onClick={() => inlineSearchRef.current?.focus()}
                  className="min-h-[38px] px-3 py-1.5 rounded-xs border border-white/25 bg-white/10 hover:bg-white/20 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <span className="material-symbols-outlined text-[17px]">add_box</span>
                  <span>Add Row [F2]</span>
                </button>
                {onOpenCreateLedger && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenCreateLedger({
                        group: 'SUNDRY CREDITORS',
                        supplierName: supplierName.trim() || undefined,
                      })
                    }
                    className="min-h-[38px] px-3 py-1.5 rounded-xs border border-white/25 bg-white/10 hover:bg-white/20 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined text-[17px]">person_add</span>
                    <span>Supplier [F7]</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2 flex-wrap ml-auto">
                <TableSizeControls
                  theme="dark"
                  specs={PURCHASE_TABLE_COLS}
                  colWidths={colWidths}
                  density={density}
                  onChangeDensity={updateDensity}
                  onSetColWidth={setSingleColWidth}
                  onFitToScreen={fitToScreen}
                  onReset={resetWidths}
                />
                <button
                  type="button"
                  disabled={rows.length === 0}
                  onClick={handleClearSheet}
                  className="min-h-[38px] px-3 py-1.5 rounded-xs border border-white/25 bg-white/10 hover:bg-red-700 disabled:opacity-40 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <span className="material-symbols-outlined text-[17px]">delete</span>
                  <span>Clear</span>
                </button>
                <button
                  type="button"
                  disabled={rows.length === 0}
                  onClick={handleSavePurchase}
                  className="min-h-[40px] px-5 py-1.5 rounded-xs bg-[#6b141c] hover:bg-[#851a24] border border-white/45 disabled:opacity-45 text-white font-extrabold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap shadow-xs tracking-wide"
                >
                  <span className="material-symbols-outlined text-[19px]">inventory</span>
                  <span>SAVE PURCHASE [F10]</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="bg-slate-50 border-t border-slate-200 p-3 flex flex-col gap-2.5">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[12px] font-bold">
                <button
                  type="button"
                  onClick={onOpenBillUpload}
                  className="min-h-[42px] px-2.5 rounded-xl bg-white border border-slate-300 text-[#0b3b60] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[17px]">document_scanner</span>
                  <span>Scan Bill</span>
                </button>
                <button
                  type="button"
                  onClick={() => inlineSearchRef.current?.focus()}
                  className="min-h-[42px] px-2.5 rounded-xl bg-white border border-slate-300 text-[#0b3b60] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[17px]">add_box</span>
                  <span>Add Medicine</span>
                </button>
                {onOpenCreateLedger && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenCreateLedger({
                        group: 'SUNDRY CREDITORS',
                        supplierName: supplierName.trim() || undefined,
                      })
                    }
                    className="min-h-[42px] px-2.5 rounded-xl bg-white border border-slate-300 text-[#0b3b60] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[17px]">person_add</span>
                    <span>+ Supplier</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={rows.length === 0}
                  onClick={handleClearSheet}
                  className="min-h-[42px] px-2.5 rounded-xl bg-white border border-red-200 text-red-700 disabled:opacity-40 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[17px]">delete</span>
                  <span>Clear Sheet</span>
                </button>
              </div>
              <button
                type="button"
                disabled={rows.length === 0}
                onClick={handleSavePurchase}
                className="w-full min-h-[48px] px-5 py-2.5 rounded-xl bg-[#059669] hover:bg-[#047857] disabled:opacity-45 text-white font-bold text-[14px] inline-flex items-center justify-center gap-2 cursor-pointer shadow-sm"
              >
                <span className="material-symbols-outlined text-[20px]">inventory</span>
                <span>Save Purchase &amp; Update Stock</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
