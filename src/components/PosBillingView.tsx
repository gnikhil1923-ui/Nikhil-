import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppSettings,
  BillDiscountConfig,
  BillSummary,
  BillTier,
  CartLineItem,
  Customer,
  Doctor,
  Medicine,
  MedicineBatch,
  SaleMode,
  ShiftBillEntry,
  TenderChannel,
} from '../types/pharmacy';
import {
  computeLineMetrics,
  formatINR,
  getBatchTierRate,
  getDaysToExpiry,
  getExpirySeverity,
  round2,
} from '../utils/billing';
import { DEFAULT_APP_SETTINGS } from '../utils/settings';
import { parseGs1PharmaBarcode } from '../utils/batchMemory';
import { PosQuickAddSeed } from './PosQuickAddModal';
import { FastMedsBar } from './FastMedsBar';
import { CustomerRateCard } from './CustomerRateCard';
import { CustomerMedicineMemory } from '../utils/customerRates';
import { unlockAudioContext } from '../utils/soundEffects';
import { buildWhatsAppInvoicePayload } from '../utils/whatsappInvoice';
import { analyzeDrugSafety } from '../utils/drugSafety';

interface PosBillingViewProps {
  invoiceNo: string;
  medicines: Medicine[];
  batches: MedicineBatch[];
  cart: CartLineItem[];
  summary: BillSummary;
  customer: Customer;
  doctor: Doctor;
  saleMode: SaleMode;
  billTier: BillTier;
  tenderChannel: TenderChannel;
  billDiscount: BillDiscountConfig;
  heldBillsCount: number;
  focusedLineId?: string | null;
  focusLineRequest?: { lineId: string; nonce: number; field?: 'strips' | 'loose' } | null;
  focusFieldRequest?: { field: 'bill-discount' | 'cash-given'; nonce: number } | null;
  onFocusLine?: (lineId: string | null) => void;
  onSetSaleMode: (mode: SaleMode) => void;
  onSelectBillTier: (tier: BillTier) => void;
  onSetTenderChannel: (channel: TenderChannel) => void;
  onUpdateQty: (lineId: string, deltaStrips: number, deltaTabs?: number) => void;
  onSetLineQty: (lineId: string, strips: number, looseTabs: number) => void;
  onUpdateLineRate: (lineId: string, rate: number | undefined) => void;
  onUpdateLineFree?: (lineId: string, freeStrips: number) => void;
  onUpdateLineDisc: (
    lineId: string,
    discPct: number,
    discMode?: BillDiscountConfig['mode'],
    discAmt?: number
  ) => void;
  onSetBillDiscount: (discount: BillDiscountConfig) => void;
  onChangeBatch: (lineId: string, batchId: string) => void;
  onRemoveLine: (lineId: string) => void;
  onSwitchSaltSubstitute: (fromMedId: string, toMedId: string, toBatchId: string) => void;
  onResetWalkIn: () => void;
  onOpenAddMed: () => void;
  onOpenSaltAlt: (medicineId?: string) => void;
  onOpenScanner: () => void;
  onOpenRxScanner?: () => void;
  onOpenEditDoctorPatient: () => void;
  onOpenHeldBills: () => void;
  onHoldBill: () => void;
  onDiscardBill: () => void;
  onSaveAndPrint: () => void;
  onAddToCart?: (
    medicineId: string,
    batchId: string,
    strips?: number,
    opts?: {
      looseTabs?: number;
      customRate?: number;
      discPct?: number;
      forceExactQty?: boolean;
    }
  ) => void;
  onOpenQuickAdd?: (seed?: PosQuickAddSeed) => void;
  onScanBarcode?: (barcode: string) => boolean;
  salesHistoryCount?: number;
  onOpenSalesHistory?: () => void;
  quickPhone?: string;
  onChangeQuickPhone?: (phone: string) => void;
  onSaveAndWhatsApp?: () => void;
  appSettings?: AppSettings;
  forceMobileView?: boolean;
  storeId?: string | null;
  salesHistory?: ShiftBillEntry[];
  looseZeroStrDefault?: boolean;
  onToggleLooseZeroStrDefault?: () => void;
  onSaveCustomerRateProfile?: (
    customerId: string,
    profile: { defaultDiscPct: number; defaultBillTier: BillTier; rateNote: string }
  ) => void;
  onRepeatCustomerLastBill?: (items: CustomerMedicineMemory[]) => void;
  onOpenComboGroup?: (groupId: string) => void;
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

const PosLiveDateTime: React.FC<{ isDesktop: boolean }> = React.memo(({ isDesktop }) => {
  const [nowClock, setNowClock] = useState(() => new Date());

  useEffect(() => {
    if (!isDesktop) return;
    const id = window.setInterval(() => setNowClock(new Date()), 1000);
    return () => window.clearInterval(id);
  }, [isDesktop]);

  const { dateSlash, dayShort, timeStr } = formatMargDateTime(nowClock);
  return <>{isDesktop ? `${dateSlash} | ${dayShort} | ${timeStr}` : dateSlash}</>;
});

interface PosSpeechRecLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

function getPosSpeechRecCtor(): (new () => PosSpeechRecLike) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => PosSpeechRecLike;
    webkitSpeechRecognition?: new () => PosSpeechRecLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const PosBillingView: React.FC<PosBillingViewProps> = ({
  invoiceNo,
  medicines,
  batches,
  cart,
  summary,
  customer,
  doctor,
  saleMode,
  billTier,
  tenderChannel,
  billDiscount,
  heldBillsCount,
  focusedLineId,
  focusLineRequest,
  focusFieldRequest,
  onFocusLine,
  onSetSaleMode,
  onSelectBillTier,
  onSetTenderChannel,
  onUpdateQty,
  onSetLineQty,
  onUpdateLineRate,
  onUpdateLineFree,
  onUpdateLineDisc,
  onSetBillDiscount,
  onChangeBatch,
  onRemoveLine,
  onSwitchSaltSubstitute,
  onResetWalkIn,
  onOpenAddMed,
  onOpenSaltAlt,
  onOpenScanner,
  onOpenRxScanner,
  onOpenEditDoctorPatient,
  onOpenHeldBills,
  onHoldBill,
  onDiscardBill,
  onSaveAndPrint,
  onAddToCart,
  onOpenQuickAdd,
  onScanBarcode,
  salesHistoryCount,
  onOpenSalesHistory,
  quickPhone = '',
  onChangeQuickPhone,
  onSaveAndWhatsApp,
  appSettings = DEFAULT_APP_SETTINGS,
  forceMobileView = false,
  storeId = null,
  salesHistory = [],
  looseZeroStrDefault = false,
  onToggleLooseZeroStrDefault,
  onSaveCustomerRateProfile,
  onRepeatCustomerLastBill,
  onOpenComboGroup,
}) => {
  const isDesktop = useIsDesktop() && !forceMobileView;
  const isDoctorSale = billTier === 'doctor';
  const allowLooseTabs = appSettings.sales.allowLooseTabletBilling;
  const showFreeColumn = appSettings.sales.showFreeQtyColumn;
  const showGenericSwap = appSettings.sales.showGenericSwapBanner;
  const blockExpiredSale = appSettings.sales.blockExpiredBatchSale;

  const [cashTendered, setCashTendered] = useState('');
  const [showMoreOptions, setShowMoreOptions] = useState(false);
  const [inlineQuery, setInlineQuery] = useState('');
  const [searchMode, setSearchMode] = useState<'medicine' | 'salt'>(
    appSettings.sales.defaultPosSearchMode
  );
  const [searchFocused, setSearchFocused] = useState(false);
  const [highlightedResultIdx, setHighlightedResultIdx] = useState(0);
  const [recentlyAddedLineId, setRecentlyAddedLineId] = useState<string | null>(null);
  const [netAmountBumpTick, setNetAmountBumpTick] = useState(0);
  const prevNetPayableRef = useRef<number>(summary.netPayable);
  const deferredInlineQuery = useDeferredValue(inlineQuery);
  const [voiceListening, setVoiceListening] = useState(false);
  const voiceRecRef = useRef<PosSpeechRecLike | null>(null);
  const voiceSupported = useMemo(() => Boolean(getPosSpeechRecCtor()), []);

  const medById = useMemo(() => {
    const map = new Map<string, Medicine>();
    for (const m of medicines) map.set(m.id, m);
    return map;
  }, [medicines]);

  const batchById = useMemo(() => {
    const map = new Map<string, MedicineBatch>();
    for (const b of batches) map.set(b.id, b);
    return map;
  }, [batches]);

  const activeBatchesByMedId = useMemo(() => {
    const map = new Map<string, MedicineBatch[]>();
    for (const b of batches) {
      if (b.stripsInStock > 0 && b.status !== 'returned' && b.status !== 'quarantined') {
        const list = map.get(b.medicineId);
        if (list) list.push(b);
        else map.set(b.medicineId, [b]);
      }
    }
    return map;
  }, [batches]);

  useEffect(() => {
    return () => {
      voiceRecRef.current?.stop();
    };
  }, []);

  const togglePosVoice = useCallback(() => {
    if (voiceListening) {
      voiceRecRef.current?.stop();
      setVoiceListening(false);
      return;
    }
    const Ctor = getPosSpeechRecCtor();
    if (!Ctor) return;
    try {
      const rec = new Ctor();
      rec.lang = 'hi-IN';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (ev) => {
        const spoken = ev.results?.[0]?.[0]?.transcript?.trim() ?? '';
        if (spoken) {
          setInlineQuery(spoken);
          setSearchFocused(true);
          setHighlightedResultIdx(0);
          window.setTimeout(() => inlineSearchRef.current?.focus(), 20);
        }
        setVoiceListening(false);
      };
      rec.onerror = () => setVoiceListening(false);
      rec.onend = () => setVoiceListening(false);
      voiceRecRef.current = rec;
      setVoiceListening(true);
      rec.start();
    } catch {
      setVoiceListening(false);
    }
  }, [voiceListening]);

  useEffect(() => {
    setSearchMode(appSettings.sales.defaultPosSearchMode);
  }, [appSettings.sales.defaultPosSearchMode]);

  const fieldRefs = useRef<Map<string, HTMLElement>>(new Map());
  const inlineSearchRef = useRef<HTMLInputElement>(null);
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const checkoutSectionRef = useRef<HTMLElement>(null);

  const dateSlash = useMemo(() => formatMargDateTime(new Date()).dateSlash, []);

  useEffect(() => {
    setCashTendered('');
  }, [invoiceNo]);

  // Close inline search popover when clicking outside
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

  const rowFieldKeys = useMemo(() => {
    const keys: string[] = [];
    for (const line of cart) {
      const med = medicines.find((m) => m.id === line.medicineId);
      keys.push(`${line.lineId}:strips`);
      if (allowLooseTabs && med && med.packSize > 1) {
        keys.push(`${line.lineId}:loose`);
      }
      if (showFreeColumn && onUpdateLineFree && (isDesktop || isDoctorSale)) {
        keys.push(`${line.lineId}:free`);
      }
      keys.push(`${line.lineId}:rate`);
      keys.push(`${line.lineId}:disc`);
    }
    return keys;
  }, [cart, medicines, isDesktop, isDoctorSale, onUpdateLineFree, allowLooseTabs, showFreeColumn]);

  const advanceAfterKey = useCallback(
    (currentKey: string) => {
      if (currentKey === 'bill:discount') {
        if (tenderChannel === 'cash' && focusFieldKey('bill:cashGiven', true)) {
          return;
        }
        focusFieldKey('bill:saveBtn', false);
        return;
      }
      if (currentKey === 'bill:cashGiven') {
        focusFieldKey('bill:saveBtn', false);
        return;
      }

      const idx = rowFieldKeys.indexOf(currentKey);
      if (idx < 0) return;

      const currentLineId = currentKey.split(':')[0];
      const nextKey = rowFieldKeys[idx + 1];
      if (!nextKey || !nextKey.startsWith(`${currentLineId}:`)) {
        // Finished this item row -> jump right back to inline Product entry (Marg Sale Entry flow)
        if (inlineSearchRef.current) {
          inlineSearchRef.current.focus();
          inlineSearchRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          return;
        }
      }
      if (nextKey) {
        focusFieldKey(nextKey, true);
      }
    },
    [rowFieldKeys, tenderChannel, focusFieldKey]
  );

  const moveRowVertical = useCallback(
    (lineId: string, fieldSuffix: string, delta: -1 | 1) => {
      const idx = cart.findIndex((c) => c.lineId === lineId);
      if (idx < 0) return;
      const targetIdx = idx + delta;
      if (targetIdx < 0) return;
      if (targetIdx >= cart.length) {
        inlineSearchRef.current?.focus();
        return;
      }
      const targetLineId = cart[targetIdx].lineId;
      onFocusLine?.(targetLineId);
      if (!focusFieldKey(`${targetLineId}:${fieldSuffix}`, true)) {
        focusFieldKey(`${targetLineId}:strips`, true);
      }
    },
    [cart, onFocusLine, focusFieldKey]
  );

  const removeRowByKeyboard = useCallback(
    (lineId: string) => {
      const idx = cart.findIndex((c) => c.lineId === lineId);
      const nextLine = cart[idx + 1] ?? cart[idx - 1];
      onRemoveLine(lineId);
      window.requestAnimationFrame(() => {
        if (nextLine) {
          onFocusLine?.(nextLine.lineId);
          focusFieldKey(`${nextLine.lineId}:strips`, true);
        } else {
          onFocusLine?.(null);
          inlineSearchRef.current?.focus();
        }
      });
    },
    [cart, onRemoveLine, onFocusLine, focusFieldKey]
  );

  // Focus newly added / updated line's Qty input & trigger tactile row highlight
  useEffect(() => {
    if (!focusLineRequest) return;
    setRecentlyAddedLineId(focusLineRequest.lineId);
    const raf = window.requestAnimationFrame(() => {
      onFocusLine?.(focusLineRequest.lineId);
      const targetField = focusLineRequest.field === 'loose' ? 'loose' : 'strips';
      focusFieldKey(`${focusLineRequest.lineId}:${targetField}`, true);
    });
    const timer = window.setTimeout(() => {
      setRecentlyAddedLineId((cur) => (cur === focusLineRequest.lineId ? null : cur));
    }, 1150);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [focusLineRequest, onFocusLine, focusFieldKey]);

  // Subtle bump animation on Net Payable whenever cart total updates
  useEffect(() => {
    if (cart.length > 0 && prevNetPayableRef.current !== summary.netPayable) {
      setNetAmountBumpTick((t) => t + 1);
    }
    prevNetPayableRef.current = summary.netPayable;
  }, [summary.netPayable, cart.length]);

  // Focus ledger/checkout fields on F9 / Alt+C
  useEffect(() => {
    if (!focusFieldRequest) return;
    const key =
      focusFieldRequest.field === 'bill-discount' ? 'bill:discount' : 'bill:cashGiven';
    const raf = window.requestAnimationFrame(() => {
      focusFieldKey(key, true);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [focusFieldRequest, focusFieldKey]);

  // Inline search results (live match by Medicine Name/Rack/Barcode/Batch # OR Salt Formula)
  const searchResults = useMemo(() => {
    const q = deferredInlineQuery.trim().toLowerCase();
    if (!q) return [];
    const grouped = new Map<
      string,
      {
        med: Medicine;
        batch: MedicineBatch | undefined;
        totalStock: number;
        totalLoose: number;
        rate: number;
        matchedByBatch: boolean;
      }
    >();

    const medIdsByNorm = new Map<string, Set<string>>();
    const canonicalMedByNorm = new Map<string, Medicine>();
    for (const m of medicines) {
      const key = m.name.trim().toLowerCase().replace(/\s+/g, ' ') || m.id;
      const set = medIdsByNorm.get(key) ?? new Set<string>();
      set.add(m.id);
      medIdsByNorm.set(key, set);
      if (!canonicalMedByNorm.has(key)) {
        canonicalMedByNorm.set(key, m);
      }
    }

    const batchMatchedMedIds = new Set<string>();
    if (searchMode === 'medicine') {
      for (const b of batches) {
        if (b.batchNo.toLowerCase().includes(q)) {
          batchMatchedMedIds.add(b.medicineId);
        }
      }
    }

    for (const med of medicines) {
      const matchedByBatch = searchMode === 'medicine' && batchMatchedMedIds.has(med.id);
      const match =
        searchMode === 'salt'
          ? med.salt.toLowerCase().includes(q) ||
            med.saltGroupKey.toLowerCase().includes(q)
          : med.name.toLowerCase().includes(q) ||
            med.manufacturer.toLowerCase().includes(q) ||
            med.barcode.toLowerCase().includes(q) ||
            med.rack.toLowerCase().includes(q) ||
            matchedByBatch;
      if (!match) continue;

      const key = med.name.trim().toLowerCase().replace(/\s+/g, ' ') || med.id;
      if (grouped.has(key)) continue;

      const groupMedIds = medIdsByNorm.get(key) ?? new Set([med.id]);
      const canonicalMed = canonicalMedByNorm.get(key) ?? med;
      const availableBatches = batches
        .filter(
          (b) =>
            groupMedIds.has(b.medicineId) &&
            b.status !== 'returned' &&
            b.status !== 'quarantined' &&
            (b.stripsInStock > 0 || b.looseTabsInStock > 0) &&
            (!blockExpiredSale || getDaysToExpiry(b.expiryDate) > 0)
        )
        .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));

      const specificBatchMatch =
        searchMode === 'medicine'
          ? availableBatches.find((b) => b.batchNo.toLowerCase().includes(q))
          : undefined;
      const bestBatch = specificBatchMatch ?? availableBatches[0];
      const totalStock = availableBatches.reduce((sum, b) => sum + b.stripsInStock, 0);
      const totalLoose = availableBatches.reduce((sum, b) => sum + b.looseTabsInStock, 0);
      const rate = bestBatch ? getBatchTierRate(bestBatch, billTier) : 0;
      const batchMed = bestBatch
        ? medicines.find((m) => m.id === bestBatch.medicineId) ?? canonicalMed
        : canonicalMed;

      grouped.set(key, {
        med: batchMed,
        batch: bestBatch,
        totalStock,
        totalLoose,
        rate,
        matchedByBatch: Boolean(specificBatchMatch),
      });
    }

    const results = Array.from(grouped.values());

    if (searchMode === 'salt') {
      results.sort((a, b) => {
        const aIn = a.totalStock > 0 ? 0 : 1;
        const bIn = b.totalStock > 0 ? 0 : 1;
        if (aIn !== bIn) return aIn - bIn;
        return a.rate - b.rate;
      });
      return results.slice(0, 15);
    }

    return results.slice(0, 12);
  }, [deferredInlineQuery, searchMode, medicines, batches, billTier, blockExpiredSale]);

  useEffect(() => {
    setHighlightedResultIdx(0);
  }, [inlineQuery, searchMode]);

  const handleSelectSearchItem = useCallback(
    (med: Medicine, batch: MedicineBatch | undefined) => {
      if (!batch) {
        if (onOpenQuickAdd) {
          onOpenQuickAdd({ existingMedicine: med });
          setInlineQuery('');
          setSearchFocused(false);
        } else {
          onOpenAddMed();
        }
        return;
      }
      if (onAddToCart) {
        onAddToCart(med.id, batch.id, 1);
      } else {
        onOpenAddMed();
      }
      setInlineQuery('');
      setSearchFocused(false);
    },
    [onAddToCart, onOpenAddMed, onOpenQuickAdd]
  );

  const handleFastAddMedicine = useCallback(
    (med: Medicine, batch: MedicineBatch, strips: number, looseTabs = 0) => {
      unlockAudioContext();
      if (onAddToCart) {
        onAddToCart(med.id, batch.id, Math.max(0, strips), {
          looseTabs: Math.max(0, looseTabs),
          forceExactQty: true,
        });
      } else {
        onOpenAddMed();
      }
    },
    [onAddToCart, onOpenAddMed]
  );

  const handleAddWithCustomerRate = useCallback(
    (
      med: Medicine,
      batch: MedicineBatch,
      opts: { strips: number; looseTabs: number; customRate?: number; discPct?: number }
    ) => {
      unlockAudioContext();
      if (onAddToCart) {
        onAddToCart(med.id, batch.id, Math.max(0, opts.strips), {
          looseTabs: Math.max(0, opts.looseTabs),
          customRate: opts.customRate,
          discPct: opts.discPct,
          forceExactQty: true,
        });
      } else {
        onOpenAddMed();
      }
    },
    [onAddToCart, onOpenAddMed]
  );

  // Detect any branded item in cart with a lower-MRP bio-equivalent generic in stock
  const suggestedSwap = useMemo(() => {
    for (const line of cart) {
      const med = medicines.find((m) => m.id === line.medicineId);
      const currentBatch = batches.find((b) => b.id === line.batchId);
      if (!med || !currentBatch) continue;

      const altMed = medicines.find(
        (m) =>
          m.saltGroupKey === med.saltGroupKey &&
          m.id !== med.id &&
          m.isGenericPreferred
      );
      if (!altMed) continue;

      const altBatch = batches.find(
        (b) => b.medicineId === altMed.id && b.stripsInStock > 0 && b.status === 'active'
      );
      if (!altBatch) continue;

      const savingsPerStrip = currentBatch.mrp - altBatch.mrp;
      if (savingsPerStrip > 5) {
        return {
          fromMed: med,
          toMed: altMed,
          toBatch: altBatch,
          totalSavings: savingsPerStrip * Math.max(1, line.strips),
        };
      }
    }
    return null;
  }, [cart, medicines, batches]);

  const hasScheduleH1OrX = useMemo(() => {
    return cart.some((line) => {
      const med = medicines.find((m) => m.id === line.medicineId);
      return med?.schedule === 'H1' || med?.schedule === 'X';
    });
  }, [cart, medicines]);

  const creditExceeded =
    (saleMode === 'credit' || tenderChannel === 'khata') &&
    customer.id !== 'cust-walkin' &&
    customer.khataBalance + summary.netPayable > customer.creditLimit;

  const gstHalfRateLabel = useMemo(() => {
    if (summary.gstBreakdown.length === 1) {
      const half = round2(summary.gstBreakdown[0].rate / 2);
      return `${half}%`;
    }
    return 'Incl.';
  }, [summary.gstBreakdown]);

  const validCartLines = useMemo(
    () =>
      cart
        .map((line) => {
          const med = medById.get(line.medicineId);
          const batch = batchById.get(line.batchId);
          return med && batch ? { line, med, batch } : null;
        })
        .filter(
          (item): item is { line: CartLineItem; med: Medicine; batch: MedicineBatch } =>
            item !== null
        ),
    [cart, medById, batchById]
  );

  const cartSafetyAlerts = useMemo(
    () => analyzeDrugSafety(validCartLines.map((c) => c.med)),
    [validCartLines]
  );

  const lossMarginLines = useMemo(() => {
    return validCartLines.filter(({ line, batch, med }) => {
      const costPerPack = batch.netRate && batch.netRate > 0 ? batch.netRate : batch.ptr;
      if (costPerPack <= 0) return false;
      const metrics = computeLineMetrics(line, med, batch, billTier);
      const packUnits = Math.max(1, med.packSize || 1);
      const eqPacks = line.strips + line.looseTabs / packUnits;
      if (eqPacks <= 0) return false;
      const lineCost = eqPacks * costPerPack;
      return metrics.taxableAmount + 0.01 < lineCost;
    });
  }, [validCartLines, billTier]);

  // Active item shown in bottom-left Marg Inspector Box (focused row, or last item)
  const inspectedEntry = useMemo(() => {
    if (validCartLines.length === 0) return null;
    if (focusedLineId) {
      const match = validCartLines.find((c) => c.line.lineId === focusedLineId);
      if (match) return match;
    }
    return validCartLines[validCartLines.length - 1];
  }, [validCartLines, focusedLineId]);

  const isWalkIn = customer.id === 'cust-walkin';
  const partyTitle = isWalkIn
    ? isDoctorSale
      ? 'Wholesale Customer'
      : 'Walk-in Customer'
    : customer.name;

  const effectivePhoneForWa = quickPhone.trim()
    ? quickPhone.trim()
    : isWalkIn
    ? ''
    : customer.phone;

  const liveWaPayload = useMemo(() => {
    if (!effectivePhoneForWa.trim() || validCartLines.length === 0) {
      return { waPhone: '', displayPhone: '', waText: '', waHref: '' };
    }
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
    return buildWhatsAppInvoicePayload(
      {
        invoiceNo,
        dateStr,
        timeStr,
        customer,
        saleMode,
        billTier,
        tenderChannel,
        items: validCartLines.map(({ line, med, batch }) => {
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
        }),
        summary,
      },
      appSettings,
      undefined,
      effectivePhoneForWa
    );
  }, [
    invoiceNo,
    customer,
    saleMode,
    billTier,
    tenderChannel,
    validCartLines,
    summary,
    appSettings,
    effectivePhoneForWa,
  ]);

  const fillerRowCount = Math.max(0, 7 - validCartLines.length);

  const renderSearchPopover = (direction: 'down' | 'up' = 'down') => {
    if (!searchFocused || inlineQuery.trim().length === 0) return null;
    return (
      <div
        className={`absolute left-0 right-0 ${
          direction === 'up' ? 'bottom-full mb-0.5' : 'top-full mt-0.5'
        } bg-white border border-[#5e879c] shadow-xl z-40 max-h-72 overflow-y-auto divide-y divide-slate-200`}
      >
        {searchResults.length === 0 ? (
          <div className="px-3.5 py-3 flex flex-wrap items-center justify-between gap-2 text-[13.5px] text-slate-700 bg-[#f6fbfe]">
            <span>
              Not in stock: &ldquo;<strong className="text-[#0b2e4e]">{inlineQuery.trim()}</strong>&rdquo;
            </span>
            <div className="flex items-center gap-2">
              {onOpenQuickAdd && (
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onOpenQuickAdd({ initialName: inlineQuery.trim() });
                    setInlineQuery('');
                    setSearchFocused(false);
                  }}
                  className="h-9 px-3 rounded-lg bg-[#047857] hover:bg-[#065f46] text-white text-[12.5px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <span className="material-symbols-outlined text-[16px]">add_circle</span>
                  <span>Add to Stock</span>
                </button>
              )}
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={onOpenAddMed}
                className="text-[12.5px] font-bold text-[#0b3b60] hover:underline cursor-pointer whitespace-nowrap"
              >
                View List
              </button>
            </div>
          </div>
        ) : (
          <>
            {searchResults.map(({ med, batch, totalStock, totalLoose, rate, matchedByBatch }, idx) => {
              const active = idx === highlightedResultIdx;
              return (
                <button
                  key={med.id}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setHighlightedResultIdx(idx)}
                  onClick={() => handleSelectSearchItem(med, batch)}
                  className={`w-full px-3 py-1.5 text-left flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                    active ? 'bg-[#1d6fd6] text-white' : 'hover:bg-[#eef6fb] text-slate-900'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`text-[12.5px] font-bold truncate ${
                          active ? 'text-white' : 'text-[#0b2e4e]'
                        }`}
                      >
                        {med.name}
                      </span>
                      {matchedByBatch && batch && (
                        <span
                          className={`font-mono text-[10px] font-bold ${
                            active ? 'text-amber-200' : 'text-[#047857]'
                          }`}
                        >
                          · Batch #{batch.batchNo}
                        </span>
                      )}
                      {med.schedule !== 'OTC' && (
                        <span
                          className={`font-mono text-[10px] font-bold ${
                            active
                              ? 'text-amber-200'
                              : med.schedule === 'H1' || med.schedule === 'X'
                              ? 'text-red-600'
                              : 'text-amber-700'
                          }`}
                        >
                          · Sch {med.schedule}
                        </span>
                      )}
                      <span
                        className={`font-mono text-[10.5px] ${
                          active ? 'text-white/80' : 'text-slate-500'
                        }`}
                      >
                        · Rack {med.rack}
                      </span>
                    </div>
                    <div
                      className={`text-[11.5px] truncate ${
                        active
                          ? 'text-white/85'
                          : searchMode === 'salt'
                          ? 'text-[#006b53] font-bold'
                          : 'text-slate-500'
                      }`}
                    >
                      {med.salt} · {med.packSize} {med.packUnit}
                    </div>
                  </div>
                  <div className="text-right shrink-0 font-mono tabular-nums">
                    {batch ? (
                      <>
                        <div
                          className={`text-[13.5px] font-bold ${
                            active ? 'text-white' : 'text-[#006b53]'
                          }`}
                        >
                          {formatINR(rate)}
                        </div>
                        <div
                          className={`text-[11px] ${
                            active ? 'text-white/85' : 'text-slate-500'
                          }`}
                        >
                          Stock: <strong className={active ? 'text-white' : 'text-[#0b3b60]'}>
                            {totalStock} str{totalLoose > 0 ? ` + ${totalLoose} tab` : ''}
                          </strong>
                        </div>
                      </>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[11px] font-bold">
                        Out of stock · Add
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
            {onOpenQuickAdd && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onOpenQuickAdd({ initialName: inlineQuery.trim() });
                  setInlineQuery('');
                  setSearchFocused(false);
                }}
                className="w-full px-3.5 py-2.5 bg-emerald-50 hover:bg-emerald-100 text-left flex items-center justify-between gap-2 text-[12.5px] font-bold text-[#006b53] cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5 truncate">
                  <span className="material-symbols-outlined text-[16px]">add_circle</span>
                  <span className="truncate">
                    Add &ldquo;{inlineQuery.trim()}&rdquo; to stock
                  </span>
                </span>
                <span className="shrink-0">+ Add</span>
              </button>
            )}
          </>
        )}
      </div>
    );
  };

  return (
    <div
      className={
        isDesktop
          ? 'flex flex-col w-full bg-[#f4f7f6] h-[calc(100dvh-106px)] min-h-[520px] overflow-hidden'
          : 'flex flex-col w-full bg-[#f4f7f6] min-h-[calc(100vh-110px)]'
      }
    >
      <div
        className={`max-w-[1160px] w-full mx-auto px-2 sm:px-4 ${
          isDesktop ? 'py-3 flex-1 min-h-0' : 'py-2'
        } flex flex-col`}
      >
        <div
          className={
            isDesktop
              ? 'rounded-2xl border border-slate-200 bg-white shadow-sm flex flex-col flex-1 min-h-0 overflow-hidden'
              : 'rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden flex flex-col'
          }
        >
          {/* 1. CALM MINIMAL HEADER */}
          <div className="shrink-0 px-4 py-2.5 bg-white border-b border-slate-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <h1 className="text-[19px] font-bold text-[#171D1C] whitespace-nowrap leading-tight">
                New Bill
              </h1>
              <span className="text-[12.5px] font-mono text-slate-500 tabular-nums whitespace-nowrap">
                #{invoiceNo}
              </span>
              {!isWalkIn && (
                <button
                  type="button"
                  onClick={onOpenEditDoctorPatient}
                  className="hidden sm:inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-[12px] font-bold truncate max-w-[180px] cursor-pointer"
                >
                  {customer.name}
                </button>
              )}
              {hasScheduleH1OrX && (
                <span className="px-2 py-0.5 rounded bg-red-600 text-white text-[11px] font-bold whitespace-nowrap">
                  Schedule H1
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {heldBillsCount > 0 && !showMoreOptions && (
                <button
                  type="button"
                  onClick={onOpenHeldBills}
                  className="min-h-[36px] px-2.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 text-[12px] font-bold cursor-pointer whitespace-nowrap"
                >
                  {heldBillsCount} held
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowMoreOptions((v) => !v)}
                className={`min-h-[38px] px-3.5 rounded-xl border text-[13px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                  showMoreOptions
                    ? 'bg-[#0b2e4e] text-white border-[#0b2e4e]'
                    : 'bg-slate-50 hover:bg-slate-100 text-[#0b2e4e] border-slate-300'
                }`}
              >
                <span className="material-symbols-outlined text-[18px]">
                  {showMoreOptions ? 'expand_less' : 'tune'}
                </span>
                <span>{showMoreOptions ? 'Less' : 'More Options'}</span>
              </button>
            </div>
          </div>

          {/* COLLAPSIBLE EXTRA OPTIONS (Party, Phone, Date, Type, Scanners, Bills) */}
          {showMoreOptions && (
            <div className="shrink-0 bg-[#f6faf9] border-b border-slate-200 px-4 py-3 flex flex-col gap-2.5 text-[13px]">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 items-center">
                {/* Party Selector */}
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[12.5px] font-bold text-slate-600 shrink-0 w-16">
                    Customer:
                  </span>
                  <button
                    type="button"
                    onClick={onOpenEditDoctorPatient}
                    className="flex-1 min-w-0 h-10 px-3 rounded-xl bg-white border border-slate-300 hover:border-[#006763] text-left flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="font-bold text-[#0b2e4e] truncate">{partyTitle}</span>
                    <span className="text-[11.5px] font-semibold text-[#006763] shrink-0">
                      {isWalkIn ? 'Select' : `Due ${formatINR(customer.khataBalance, false)}`}
                    </span>
                  </button>
                  {!isWalkIn && (
                    <button
                      type="button"
                      onClick={onResetWalkIn}
                      title="Switch to Walk-in Customer"
                      className="w-9 h-9 rounded-xl bg-white border border-slate-300 text-slate-600 hover:text-red-600 font-bold cursor-pointer shrink-0"
                    >
                      ×
                    </button>
                  )}
                </div>

                {/* WhatsApp Number */}
                {onChangeQuickPhone && (
                  <div className="flex items-center gap-2 min-w-0">
                    <label
                      htmlFor="pos-quick-wa-phone"
                      className="text-[12.5px] font-bold text-slate-600 shrink-0 w-16"
                    >
                      Phone:
                    </label>
                    <input
                      id="pos-quick-wa-phone"
                      type="tel"
                      inputMode="numeric"
                      maxLength={12}
                      placeholder="WhatsApp number"
                      value={quickPhone}
                      onChange={(e) => {
                        const cleaned = e.target.value.replace(/\D/g, '').slice(0, 12);
                        onChangeQuickPhone(cleaned);
                      }}
                      className="flex-1 min-w-0 h-10 px-3 rounded-xl bg-white border border-slate-300 font-mono text-[13px] font-bold text-[#0b2e4e] focus:border-[#006763] focus:outline-none"
                    />
                  </div>
                )}

                {/* Date & Tier */}
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[12px] font-mono font-bold text-slate-600 bg-white px-2.5 py-1.5 rounded-lg border border-slate-200 tabular-nums">
                    <PosLiveDateTime isDesktop={false} />
                  </span>
                  <div className="inline-flex border border-slate-300 bg-white rounded-lg overflow-hidden">
                    {[
                      { id: 'retail' as BillTier, label: 'Retail' },
                      { id: 'doctor' as BillTier, label: 'Wholesale' },
                    ].map((tier) => {
                      const active = billTier === tier.id;
                      return (
                        <button
                          key={tier.id}
                          type="button"
                          onClick={() => onSelectBillTier(tier.id)}
                          className={`px-2.5 py-1.5 text-[12px] font-bold cursor-pointer ${
                            active
                              ? 'bg-[#006763] text-white'
                              : 'text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {tier.label}
                        </button>
                      );
                    })}
                  </div>
                  <div className="inline-flex border border-slate-300 bg-white rounded-lg overflow-hidden">
                    <button
                      type="button"
                      onClick={() => onSetSaleMode('cash')}
                      className={`px-2.5 py-1.5 text-[12px] font-bold cursor-pointer ${
                        saleMode === 'cash'
                          ? 'bg-[#0b2e4e] text-white'
                          : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      Cash
                    </button>
                    <button
                      type="button"
                      onClick={() => onSetSaleMode('credit')}
                      className={`px-2.5 py-1.5 text-[12px] font-bold cursor-pointer ${
                        saleMode === 'credit'
                          ? 'bg-amber-600 text-white'
                          : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      Credit
                    </button>
                  </div>
                </div>
              </div>

              {/* Quick Secondary Action Row */}
              <div className="flex items-center gap-2 flex-wrap pt-1 border-t border-slate-200/80">
                <button
                  type="button"
                  onClick={onOpenAddMed}
                  className="min-h-[36px] px-3 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-[#0b2e4e] text-[12.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">add_box</span>
                  Add Med
                </button>
                {onOpenQuickAdd && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenQuickAdd({ initialName: inlineQuery.trim() || undefined })
                    }
                    className="min-h-[36px] px-3 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-[#047857] text-[12.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px]">bolt</span>
                    Quick Add Med
                  </button>
                )}
                {onOpenRxScanner && (
                  <button
                    type="button"
                    onClick={onOpenRxScanner}
                    className="min-h-[36px] px-3 rounded-lg bg-[#e6f3f1] border border-[#006763]/35 text-[#003734] text-[12.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px]">document_scanner</span>
                    Scan Rx
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenScanner}
                  className="min-h-[36px] px-3 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-[#0b2e4e] text-[12.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">qr_code_scanner</span>
                  Scan
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const focusedLine = validCartLines.find((c) => c.line.lineId === focusedLineId);
                    onOpenSaltAlt(
                      focusedLine?.line.medicineId ?? validCartLines[0]?.line.medicineId
                    );
                  }}
                  className="min-h-[36px] px-3 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-[#0b2e4e] text-[12.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">swap_horiz</span>
                  Substitutes
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSearchMode((prev) => (prev === 'medicine' ? 'salt' : 'medicine'))
                  }
                  className={`min-h-[36px] px-3 rounded-lg border text-[12.5px] font-bold cursor-pointer ${
                    searchMode === 'salt'
                      ? 'bg-[#047857] text-white border-[#047857]'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  {searchMode === 'salt' ? 'Searching by Salt' : 'Search by Salt'}
                </button>
                <button
                  type="button"
                  onClick={onOpenHeldBills}
                  className="min-h-[36px] px-3 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-[12.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">folder_open</span>
                  Held Bills ({heldBillsCount})
                </button>
                <button
                  type="button"
                  disabled={validCartLines.length === 0}
                  onClick={onHoldBill}
                  className="min-h-[36px] px-3 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 disabled:opacity-40 text-[12.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">pause_circle</span>
                  Hold Bill
                </button>
                <button
                  type="button"
                  disabled={validCartLines.length === 0}
                  onClick={onDiscardBill}
                  className="min-h-[36px] px-3 rounded-lg bg-white border border-red-200 hover:bg-red-50 text-red-700 disabled:opacity-40 text-[12.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">delete</span>
                  Clear Bill
                </button>
                {onOpenSalesHistory && (
                  <button
                    type="button"
                    onClick={onOpenSalesHistory}
                    className="min-h-[36px] px-3 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-[#0b2e4e] text-[12.5px] font-bold inline-flex items-center gap-1 cursor-pointer ml-auto"
                  >
                    <span className="material-symbols-outlined text-[16px]">receipt_long</span>
                    Past Bills
                    {typeof salesHistoryCount === 'number' ? ` (${salesHistoryCount})` : ''}
                  </button>
                )}
              </div>
              {doctor.id !== 'doc-none' && (
                <div className="text-[12px] text-slate-600">
                  Doctor: <strong className="text-[#0b2e4e]">{doctor.name}</strong>
                </div>
              )}
              <span className="hidden">{dateSlash}</span>
            </div>
          )}

          {/* 2. ONE BIG CALM SEARCH BAR (BOTH DESKTOP & MOBILE) */}
          <div className="shrink-0 px-3 sm:px-4 pt-3 pb-2 bg-white">
            <div ref={searchContainerRef} className="relative">
              <div className="flex items-center h-13 rounded-2xl border-2 border-[#006763]/40 focus-within:border-[#006763] bg-[#f8fbfa] px-3 gap-2 transition-colors">
                <span className="material-symbols-outlined text-[24px] text-[#006763] shrink-0">
                  search
                </span>
                <input
                  ref={inlineSearchRef}
                  type="text"
                  value={inlineQuery}
                  onFocus={() => setSearchFocused(true)}
                  onChange={(e) => {
                    const raw = e.target.value;
                    const parsedGs1 = parseGs1PharmaBarcode(raw);
                    setInlineQuery(parsedGs1?.batchNo ? parsedGs1.batchNo : raw);
                    setSearchFocused(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      e.stopPropagation();
                      setInlineQuery('');
                      setSearchFocused(false);
                      inlineSearchRef.current?.blur();
                      return;
                    }
                    if (
                      isDesktop &&
                      e.key === 'ArrowUp' &&
                      !inlineQuery.trim() &&
                      validCartLines.length > 0
                    ) {
                      e.preventDefault();
                      const lastId = validCartLines[validCartLines.length - 1].line.lineId;
                      onFocusLine?.(lastId);
                      focusFieldKey(`${lastId}:strips`, true);
                      return;
                    }
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setHighlightedResultIdx((prev) =>
                        searchResults.length > 0
                          ? Math.min(searchResults.length - 1, prev + 1)
                          : 0
                      );
                      return;
                    }
                    if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setHighlightedResultIdx((prev) => Math.max(0, prev - 1));
                      return;
                    }
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const trimmed = inlineQuery.trim();
                      if (!trimmed) {
                        onOpenAddMed();
                        return;
                      }
                      if (onScanBarcode && onScanBarcode(trimmed)) {
                        setInlineQuery('');
                        setSearchFocused(false);
                        return;
                      }
                      const chosen = searchResults[highlightedResultIdx] ?? searchResults[0];
                      if (chosen) {
                        handleSelectSearchItem(chosen.med, chosen.batch);
                      } else if (onOpenQuickAdd) {
                        onOpenQuickAdd({ initialName: trimmed });
                        setInlineQuery('');
                        setSearchFocused(false);
                      }
                    }
                  }}
                  placeholder={
                    searchMode === 'salt'
                      ? 'Search by salt name...'
                      : 'Search medicine or speak...'
                  }
                  aria-label="Search medicine"
                  className="w-full h-full bg-transparent text-[16px] font-medium text-[#171D1C] placeholder:text-slate-400 focus:outline-none"
                />
                {inlineQuery && (
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => {
                      setInlineQuery('');
                      inlineSearchRef.current?.focus();
                    }}
                    className="w-9 h-9 rounded-full flex items-center justify-center text-slate-400 hover:bg-slate-200 cursor-pointer shrink-0"
                    aria-label="Clear search"
                  >
                    <span className="material-symbols-outlined text-[20px]">close</span>
                  </button>
                )}
                {voiceSupported && (
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={togglePosVoice}
                    title={voiceListening ? 'Listening...' : 'Voice search'}
                    aria-label="Search medicine by voice"
                    className={`h-10 px-3 rounded-xl flex items-center gap-1.5 text-[13px] font-bold cursor-pointer transition-colors shrink-0 ${
                      voiceListening
                        ? 'bg-red-600 text-white'
                        : 'bg-[#e6f3f1] text-[#003734] hover:bg-[#cce8e3]'
                    }`}
                  >
                    <span className="material-symbols-outlined text-[20px]">
                      {voiceListening ? 'graphic_eq' : 'mic'}
                    </span>
                    <span className="hidden sm:inline">
                      {voiceListening ? 'Listening...' : 'Speak'}
                    </span>
                  </button>
                )}
              </div>
              {renderSearchPopover('down')}
            </div>
          </div>

          {/* 3. CUSTOMER RATE CARD (only if a regular customer/doctor is chosen) */}
          {!isWalkIn && (
            <div className="shrink-0 px-3 sm:px-4">
              <CustomerRateCard
                customer={customer}
                salesHistory={salesHistory}
                medicines={medicines}
                batches={batches}
                blockExpiredSale={blockExpiredSale}
                compact={!isDesktop}
                onSaveRateProfile={(custId, profile) =>
                  onSaveCustomerRateProfile?.(custId, profile)
                }
                onAddWithCustomerRate={handleAddWithCustomerRate}
                onRepeatLastBill={(items) => onRepeatCustomerLastBill?.(items)}
              />
            </div>
          )}

          {/* 4. 3 SIMPLE COMBO GROUP BUTTONS (+ quiet "More Meds" toggle) */}
          <div className="shrink-0">
            <FastMedsBar
              storeId={storeId}
              medicines={medicines}
              batches={batches}
              cart={cart}
              salesHistory={salesHistory}
              billTier={billTier}
              blockExpiredSale={blockExpiredSale}
              allowLooseTabs={allowLooseTabs}
              looseZeroStrDefault={looseZeroStrDefault}
              onToggleLooseZeroStrDefault={onToggleLooseZeroStrDefault}
              compact={!isDesktop}
              onAddMedicine={handleFastAddMedicine}
              onOpenQuickAdd={onOpenQuickAdd}
              onOpenComboGroup={onOpenComboGroup}
            />
          </div>

          {/* 5. ULTRA-CLEAN CART LIST */}
          {isDesktop ? (
            <div className="flex-1 min-h-0 overflow-y-auto bg-white">
              {validCartLines.length === 0 ? (
                <div className="h-full min-h-[200px] flex flex-col items-center justify-center text-center px-6 py-10 gap-2">
                  <span className="material-symbols-outlined text-[42px] text-slate-300">
                    receipt_long
                  </span>
                  <p className="text-[18px] font-bold text-slate-700">
                    No medicines in bill yet
                  </p>
                  <p className="text-[13.5px] text-slate-500">
                    Type, speak, or pick a group above
                  </p>
                </div>
              ) : (
                <table className="w-full border-collapse text-left">
                  <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200">
                    <tr className="text-[12.5px] font-bold text-slate-600">
                      <th className="py-2.5 px-3 w-10 text-center">#</th>
                      <th className="py-2.5 px-3">Medicine</th>
                      {showMoreOptions && (
                        <th className="py-2.5 px-2 w-24 text-right">MRP</th>
                      )}
                      <th className="py-2.5 px-2 w-32 text-center">Strip</th>
                      {allowLooseTabs && (
                        <th className="py-2.5 px-2 w-32 text-center text-[#047857]">
                          Loose (Tab)
                        </th>
                      )}
                      {showMoreOptions && showFreeColumn && (
                        <th className="py-2.5 px-2 w-20 text-center">Free</th>
                      )}
                      <th className="py-2.5 px-2 w-24 text-right">Rate</th>
                      {showMoreOptions && (
                        <th className="py-2.5 px-2 w-24 text-center">Disc %</th>
                      )}
                      <th className="py-2.5 px-3 w-28 text-right">Amount</th>
                      <th className="py-2.5 px-2 w-12 text-center">Remove</th>
                    </tr>
                  </thead>
                  <tbody>
                    {validCartLines.map(({ line, med, batch }, index) => {
                      const medBatches = activeBatchesByMedId.get(med.id) ?? [];
                      const metrics = computeLineMetrics(line, med, batch, billTier);
                      const expSeverity = getExpirySeverity(batch.expiryDate);
                      const isNearOrExpired =
                        expSeverity === 'expired' ||
                        expSeverity === 'critical' ||
                        expSeverity === 'warning';
                      const isLineFocused = focusedLineId === line.lineId;
                      const isJustAdded = recentlyAddedLineId === line.lineId;
                      const canLoose = allowLooseTabs && med.packSize > 1;

                      return (
                        <tr
                          key={line.lineId}
                          onFocusCapture={() => onFocusLine?.(line.lineId)}
                          onClick={() => onFocusLine?.(line.lineId)}
                          className={`border-b border-slate-100 transition-colors ${
                            isJustAdded
                              ? 'sale-row-added'
                              : isLineFocused
                              ? 'bg-[#f1f9f7]'
                              : 'hover:bg-slate-50/70'
                          }`}
                        >
                          <td className="py-3 px-3 text-center text-[13px] font-mono text-slate-400">
                            {index + 1}
                          </td>
                          <td className="py-3 px-3">
                            <div className="text-[15.5px] font-bold text-[#171D1C] leading-snug">
                              {med.name}
                            </div>
                            {(showMoreOptions || isNearOrExpired) && (
                              <div className="flex items-center gap-2 flex-wrap mt-0.5 text-[11.5px] text-slate-500 font-mono">
                                {showMoreOptions && medBatches.length > 1 ? (
                                  <select
                                    aria-label={`Select batch for ${med.name}`}
                                    value={batch.id}
                                    onChange={(e) => onChangeBatch(line.lineId, e.target.value)}
                                    className="h-6 px-1.5 rounded bg-white border border-slate-300 text-[#0b3b60] font-bold text-[11px]"
                                  >
                                    {medBatches.map((b) => (
                                      <option key={b.id} value={b.id}>
                                        #{b.batchNo} ({b.stripsInStock} str)
                                      </option>
                                    ))}
                                  </select>
                                ) : (
                                  showMoreOptions && <span>Batch #{batch.batchNo}</span>
                                )}
                                <span
                                  className={
                                    isNearOrExpired ? 'text-red-600 font-bold' : ''
                                  }
                                >
                                  Exp {batch.expiry}
                                </span>
                                {showMoreOptions && (
                                  <button
                                    type="button"
                                    tabIndex={-1}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onOpenSaltAlt(med.id);
                                    }}
                                    className="text-[#006763] font-bold hover:underline cursor-pointer"
                                  >
                                    Swap
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                          {showMoreOptions && (
                            <td className="py-3 px-2 text-right font-mono text-[13px] text-slate-600 tabular-nums">
                              {formatINR(batch.mrp)}
                            </td>
                          )}
                          <td className="py-2.5 px-2">
                            <div className="flex items-center justify-center gap-1">
                              <button
                                type="button"
                                tabIndex={-1}
                                onClick={() => onUpdateQty(line.lineId, -1, 0)}
                                className="w-8 h-9 rounded-lg bg-slate-100 hover:bg-slate-200 text-[#0b2e4e] font-bold text-[16px] cursor-pointer"
                              >
                                −
                              </button>
                              <QtyNumericInput
                                inputRefCallback={registerField(`${line.lineId}:strips`)}
                                ariaLabel={`Strips for ${med.name}`}
                                value={line.strips}
                                minValue={canLoose ? 0 : 1}
                                onCommit={(nextVal) =>
                                  onSetLineQty(line.lineId, nextVal, line.looseTabs)
                                }
                                onStep={(delta) => onUpdateQty(line.lineId, delta, 0)}
                                onEnter={() => advanceAfterKey(`${line.lineId}:strips`)}
                                onVerticalMove={(d) => moveRowVertical(line.lineId, 'strips', d)}
                                onRemoveRow={() => removeRowByKeyboard(line.lineId)}
                                className="w-12 h-9 text-center rounded-lg border border-slate-300 font-mono text-[15px] font-bold text-[#0b2e4e] tabular-nums focus:border-[#006763] focus:outline-none"
                              />
                              <button
                                type="button"
                                tabIndex={-1}
                                onClick={() => onUpdateQty(line.lineId, 1, 0)}
                                className="w-8 h-9 rounded-lg bg-slate-100 hover:bg-slate-200 text-[#0b2e4e] font-bold text-[16px] cursor-pointer"
                              >
                                +
                              </button>
                            </div>
                          </td>
                          {allowLooseTabs && (
                            <td className="py-2.5 px-2">
                              {canLoose ? (
                                <div className="flex items-center justify-center gap-1">
                                  <button
                                    type="button"
                                    tabIndex={-1}
                                    onClick={() => onUpdateQty(line.lineId, 0, -1)}
                                    className="w-8 h-9 rounded-lg bg-[#e6f3f1] hover:bg-[#cce8e3] text-[#003734] font-bold text-[16px] cursor-pointer"
                                  >
                                    −
                                  </button>
                                  <QtyNumericInput
                                    inputRefCallback={registerField(`${line.lineId}:loose`)}
                                    ariaLabel={`Loose tabs for ${med.name}`}
                                    value={line.looseTabs}
                                    minValue={
                                      looseZeroStrDefault ? 0 : line.strips === 0 ? 1 : 0
                                    }
                                    onCommit={(nextTabs) =>
                                      onSetLineQty(line.lineId, line.strips, nextTabs)
                                    }
                                    onStep={(delta) => onUpdateQty(line.lineId, 0, delta)}
                                    onEnter={() => advanceAfterKey(`${line.lineId}:loose`)}
                                    onVerticalMove={(d) =>
                                      moveRowVertical(line.lineId, 'loose', d)
                                    }
                                    onRemoveRow={() => removeRowByKeyboard(line.lineId)}
                                    className="w-12 h-9 text-center rounded-lg border border-[#006763]/60 font-mono text-[15px] font-bold text-[#047857] tabular-nums focus:border-[#006763] focus:outline-none"
                                  />
                                  <button
                                    type="button"
                                    tabIndex={-1}
                                    onClick={() => onUpdateQty(line.lineId, 0, 1)}
                                    className="w-8 h-9 rounded-lg bg-[#e6f3f1] hover:bg-[#cce8e3] text-[#003734] font-bold text-[16px] cursor-pointer"
                                  >
                                    +
                                  </button>
                                </div>
                              ) : (
                                <div className="text-center text-slate-300">—</div>
                              )}
                            </td>
                          )}
                          {showMoreOptions && showFreeColumn && (
                            <td className="py-2.5 px-2 text-center">
                              {onUpdateLineFree ? (
                                <QtyNumericInput
                                  inputRefCallback={registerField(`${line.lineId}:free`)}
                                  ariaLabel={`Free strips for ${med.name}`}
                                  value={line.freeStrips ?? 0}
                                  minValue={0}
                                  onCommit={(nextFree) =>
                                    onUpdateLineFree(line.lineId, nextFree)
                                  }
                                  onStep={(delta) =>
                                    onUpdateLineFree(
                                      line.lineId,
                                      Math.max(0, (line.freeStrips ?? 0) + delta)
                                    )
                                  }
                                  onEnter={() => advanceAfterKey(`${line.lineId}:free`)}
                                  onVerticalMove={(d) => moveRowVertical(line.lineId, 'free', d)}
                                  onRemoveRow={() => removeRowByKeyboard(line.lineId)}
                                  className="w-12 h-8 px-1 text-center rounded-lg border border-slate-300 font-mono text-[13px] font-bold text-[#047857]"
                                />
                              ) : (
                                '0'
                              )}
                            </td>
                          )}
                          <td className="py-2.5 px-2 text-right tabular-nums">
                            {showMoreOptions ? (
                              <div className="flex justify-end">
                                <SellingRateInput
                                  inputRefCallback={registerField(`${line.lineId}:rate`)}
                                  medName={med.name}
                                  resetKey={`${line.batchId}-${billTier}`}
                                  customRate={line.customRate}
                                  defaultRate={metrics.tierRate}
                                  onChangeRate={(val) => onUpdateLineRate(line.lineId, val)}
                                  onEnter={() => advanceAfterKey(`${line.lineId}:rate`)}
                                  onVerticalMove={(d) => moveRowVertical(line.lineId, 'rate', d)}
                                  onRemoveRow={() => removeRowByKeyboard(line.lineId)}
                                  compact
                                />
                              </div>
                            ) : (
                              <span className="font-mono text-[14px] text-slate-600">
                                {formatINR(metrics.tierRate)}
                              </span>
                            )}
                          </td>
                          {showMoreOptions && (
                            <td className="py-2.5 px-2 text-center">
                              <div className="flex justify-center">
                                <ItemDiscountInput
                                  inputRefCallback={registerField(`${line.lineId}:disc`)}
                                  medName={med.name}
                                  mode={line.discMode ?? 'pct'}
                                  discPct={line.discPct}
                                  discAmt={line.discAmt ?? 0}
                                  baseAmount={metrics.baseBeforeDisc}
                                  effectiveDiscPct={metrics.effectiveDisc}
                                  effectiveDiscAmt={metrics.tradeDiscount}
                                  onChange={(pct, mode, amt) =>
                                    onUpdateLineDisc(line.lineId, pct, mode, amt)
                                  }
                                  onEnter={() => advanceAfterKey(`${line.lineId}:disc`)}
                                  onVerticalMove={(d) => moveRowVertical(line.lineId, 'disc', d)}
                                  onRemoveRow={() => removeRowByKeyboard(line.lineId)}
                                  compact
                                />
                              </div>
                            </td>
                          )}
                          <td className="py-3 px-3 text-right font-mono text-[16px] font-extrabold text-[#171D1C] tabular-nums whitespace-nowrap">
                            {formatINR(metrics.lineTotalInclTax)}
                          </td>
                          <td className="py-2.5 px-2 text-center">
                            <button
                              type="button"
                              tabIndex={-1}
                              onClick={(e) => {
                                e.stopPropagation();
                                removeRowByKeyboard(line.lineId);
                              }}
                              aria-label={`Remove ${med.name}`}
                              className="w-9 h-9 rounded-lg inline-flex items-center justify-center text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[20px]">close</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
              <span className="hidden">{fillerRowCount}</span>
            </div>
          ) : (
            /* MOBILE ULTRA-CLEAN CARDS */
            <div className="px-3 py-2 flex flex-col gap-2.5 bg-white">
              {validCartLines.length === 0 ? (
                <div className="py-10 px-4 text-center rounded-2xl bg-slate-50 border border-dashed border-slate-200 flex flex-col items-center gap-1.5">
                  <span className="material-symbols-outlined text-[38px] text-slate-300">
                    receipt_long
                  </span>
                  <p className="text-[16.5px] font-bold text-slate-700">
                    No medicines in bill yet
                  </p>
                  <p className="text-[13px] text-slate-500">
                    Type, speak, or pick a group above
                  </p>
                </div>
              ) : (
                validCartLines.map(({ line, med, batch }) => {
                  const medBatches = activeBatchesByMedId.get(med.id) ?? [];
                  const metrics = computeLineMetrics(line, med, batch, billTier);
                  const expSeverity = getExpirySeverity(batch.expiryDate);
                  const isNearOrExpired =
                    expSeverity === 'expired' ||
                    expSeverity === 'critical' ||
                    expSeverity === 'warning';
                  const isJustAdded = recentlyAddedLineId === line.lineId;
                  const canLoose = allowLooseTabs && med.packSize > 1;

                  return (
                    <div
                      key={line.lineId}
                      onFocusCapture={() => onFocusLine?.(line.lineId)}
                      onClick={() => onFocusLine?.(line.lineId)}
                      className={`p-3 rounded-2xl border bg-white flex flex-col gap-2.5 transition-colors ${
                        isJustAdded ? 'sale-row-added border-[#059669]' : 'border-slate-200'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="text-[16px] font-bold text-[#171D1C] leading-snug">
                            {med.name}
                          </div>
                          <p className="font-mono text-[12px] text-slate-600 mt-0.5 tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="font-semibold text-[#0b2e4e] whitespace-nowrap">
                              Rate: {formatINR(metrics.tierRate)}/{canLoose ? 'str' : 'pack'}
                              {canLoose && med.packSize > 1 && (
                                <span className="font-normal text-slate-500">
                                  {' '}({formatINR(round2(metrics.tierRate / med.packSize))}/tab)
                                </span>
                              )}
                            </span>
                            {showMoreOptions && (
                              <span className="text-slate-500 whitespace-nowrap">
                                #{batch.batchNo} · MRP {formatINR(batch.mrp)}
                              </span>
                            )}
                            {(showMoreOptions || isNearOrExpired) && (
                              <span className={isNearOrExpired ? 'text-red-600 font-bold whitespace-nowrap' : 'text-slate-500 whitespace-nowrap'}>
                                Exp {batch.expiry}
                              </span>
                            )}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="font-mono text-[17px] font-extrabold text-[#171D1C] tabular-nums">
                            {formatINR(metrics.lineTotalInclTax)}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeRowByKeyboard(line.lineId)}
                            aria-label={`Remove ${med.name}`}
                            className="w-9 h-9 rounded-xl flex items-center justify-center bg-slate-100 text-slate-500 hover:text-red-600"
                          >
                            <span className="material-symbols-outlined text-[20px]">close</span>
                          </button>
                        </div>
                      </div>

                      {/* ONLY 2 BIG CLEAN STEPPERS BY DEFAULT: Strip & Loose */}
                      <div className={`grid gap-2.5 ${canLoose ? 'grid-cols-2' : 'grid-cols-1 max-w-[200px]'}`}>
                        <div>
                          <span className="text-[11.5px] font-bold text-slate-500 block mb-1">
                            Strip
                          </span>
                          <div className="flex items-center border border-slate-300 bg-white rounded-xl overflow-hidden">
                            <button
                              type="button"
                              onClick={() => onUpdateQty(line.lineId, -1, 0)}
                              className="w-10 h-11 flex items-center justify-center font-bold text-[19px] text-[#0b2e4e] bg-slate-100 active:bg-slate-200"
                            >
                              −
                            </button>
                            <QtyNumericInput
                              inputRefCallback={registerField(`${line.lineId}:strips`)}
                              ariaLabel={`Strips for ${med.name}`}
                              value={line.strips}
                              minValue={canLoose ? 0 : 1}
                              onCommit={(nextVal) =>
                                onSetLineQty(line.lineId, nextVal, line.looseTabs)
                              }
                              onStep={(delta) => onUpdateQty(line.lineId, delta, 0)}
                              onEnter={() => advanceAfterKey(`${line.lineId}:strips`)}
                              onVerticalMove={(d) => moveRowVertical(line.lineId, 'strips', d)}
                              onRemoveRow={() => removeRowByKeyboard(line.lineId)}
                              className="w-full h-11 text-center font-mono text-[16px] font-bold text-[#0b2e4e] tabular-nums focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => onUpdateQty(line.lineId, 1, 0)}
                              className="w-10 h-11 flex items-center justify-center font-bold text-[19px] text-[#0b2e4e] bg-slate-100 active:bg-slate-200"
                            >
                              +
                            </button>
                          </div>
                        </div>

                        {canLoose && (
                          <div>
                            <span className="text-[11.5px] font-bold text-[#047857] block mb-1">
                              Loose (Tab)
                            </span>
                            <div className="flex items-center border border-[#006763]/60 bg-white rounded-xl overflow-hidden">
                              <button
                                type="button"
                                onClick={() => onUpdateQty(line.lineId, 0, -1)}
                                className="w-10 h-11 flex items-center justify-center font-bold text-[19px] text-[#003734] bg-[#e6f3f1] active:bg-[#cce8e3]"
                              >
                                −
                              </button>
                              <QtyNumericInput
                                inputRefCallback={registerField(`${line.lineId}:loose`)}
                                ariaLabel={`Loose tabs for ${med.name}`}
                                value={line.looseTabs}
                                minValue={looseZeroStrDefault ? 0 : line.strips === 0 ? 1 : 0}
                                onCommit={(nextTabs) =>
                                  onSetLineQty(line.lineId, line.strips, nextTabs)
                                }
                                onStep={(delta) => onUpdateQty(line.lineId, 0, delta)}
                                onEnter={() => advanceAfterKey(`${line.lineId}:loose`)}
                                onVerticalMove={(d) => moveRowVertical(line.lineId, 'loose', d)}
                                onRemoveRow={() => removeRowByKeyboard(line.lineId)}
                                className="w-full h-11 text-center font-mono text-[16px] font-bold text-[#047857] tabular-nums focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => onUpdateQty(line.lineId, 0, 1)}
                                className="w-10 h-11 flex items-center justify-center font-bold text-[19px] text-[#003734] bg-[#e6f3f1] active:bg-[#cce8e3]"
                              >
                                +
                              </button>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Advanced line controls only when More Options is open */}
                      {showMoreOptions && (
                        <div className="pt-2 border-t border-slate-100 flex flex-col gap-2">
                          <div className="flex items-center gap-2 flex-wrap">
                            {medBatches.length > 1 && (
                              <select
                                value={batch.id}
                                onChange={(e) => onChangeBatch(line.lineId, e.target.value)}
                                className="flex-1 min-w-[140px] h-9 px-2 rounded-lg bg-slate-50 border border-slate-300 text-[#0b2e4e] font-mono text-[12px] font-bold"
                              >
                                {medBatches.map((b) => (
                                  <option key={b.id} value={b.id}>
                                    Batch #{b.batchNo} ({b.stripsInStock} str)
                                  </option>
                                ))}
                              </select>
                            )}
                            <button
                              type="button"
                              onClick={() => onOpenSaltAlt(med.id)}
                              className="h-9 px-3 rounded-lg bg-[#dfeef7] text-[#0b2e4e] text-[12px] font-bold inline-flex items-center gap-1"
                            >
                              <span className="material-symbols-outlined text-[16px]">swap_horiz</span>
                              Substitute
                            </button>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                            {showFreeColumn && onUpdateLineFree && (
                              <div>
                                <span className="text-[11px] font-bold text-[#047857] block mb-0.5">
                                  Free
                                </span>
                                <QtyNumericInput
                                  inputRefCallback={registerField(`${line.lineId}:free`)}
                                  ariaLabel={`Free strips for ${med.name}`}
                                  value={line.freeStrips ?? 0}
                                  minValue={0}
                                  onCommit={(nextFree) =>
                                    onUpdateLineFree(line.lineId, nextFree)
                                  }
                                  onStep={(delta) =>
                                    onUpdateLineFree(
                                      line.lineId,
                                      Math.max(0, (line.freeStrips ?? 0) + delta)
                                    )
                                  }
                                  onEnter={() => advanceAfterKey(`${line.lineId}:free`)}
                                  onVerticalMove={(d) => moveRowVertical(line.lineId, 'free', d)}
                                  onRemoveRow={() => removeRowByKeyboard(line.lineId)}
                                  className="w-full h-9 px-2 text-center font-bold text-[#047857] bg-white border border-slate-300 rounded-lg tabular-nums"
                                />
                              </div>
                            )}

                            <div>
                              <span className="text-[11px] font-bold text-slate-500 block mb-0.5">
                                Rate (₹)
                              </span>
                              <SellingRateInput
                                inputRefCallback={registerField(`${line.lineId}:rate`)}
                                medName={med.name}
                                resetKey={`${line.batchId}-${billTier}`}
                                customRate={line.customRate}
                                defaultRate={metrics.tierRate}
                                onChangeRate={(val) => onUpdateLineRate(line.lineId, val)}
                                onEnter={() => advanceAfterKey(`${line.lineId}:rate`)}
                                onVerticalMove={(d) => moveRowVertical(line.lineId, 'rate', d)}
                                onRemoveRow={() => removeRowByKeyboard(line.lineId)}
                              />
                            </div>

                            <div>
                              <span className="text-[11px] font-bold text-slate-500 block mb-0.5">
                                Disc % / ₹
                              </span>
                              <ItemDiscountInput
                                inputRefCallback={registerField(`${line.lineId}:disc`)}
                                medName={med.name}
                                mode={line.discMode ?? 'pct'}
                                discPct={line.discPct}
                                discAmt={line.discAmt ?? 0}
                                baseAmount={metrics.baseBeforeDisc}
                                effectiveDiscPct={metrics.effectiveDisc}
                                effectiveDiscAmt={metrics.tradeDiscount}
                                onChange={(pct, mode, amt) =>
                                  onUpdateLineDisc(line.lineId, pct, mode, amt)
                                }
                                onEnter={() => advanceAfterKey(`${line.lineId}:disc`)}
                                onVerticalMove={(d) => moveRowVertical(line.lineId, 'disc', d)}
                                onRemoveRow={() => removeRowByKeyboard(line.lineId)}
                              />
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* Optional Generic Substitute Banner (only inside More Options) */}
          {showMoreOptions && showGenericSwap && suggestedSwap && billTier === 'retail' && (
            <div className="shrink-0 bg-amber-50 border-t border-amber-300 px-4 py-2 flex items-center justify-between gap-2 text-[12.5px]">
              <span className="text-amber-950 truncate">
                Cheaper option: <strong>{suggestedSwap.toMed.name}</strong> (save {formatINR(suggestedSwap.totalSavings)})
              </span>
              <button
                type="button"
                onClick={() =>
                  onSwitchSaltSubstitute(
                    suggestedSwap.fromMed.id,
                    suggestedSwap.toMed.id,
                    suggestedSwap.toBatch.id
                  )
                }
                className="px-3 py-1 rounded-lg bg-white border border-amber-400 text-[#0b2e4e] font-bold hover:bg-[#0b2e4e] hover:text-white cursor-pointer shrink-0"
              >
                Swap
              </button>
            </div>
          )}

          {/* Real Safety Warnings (always visible when triggered) */}
          {(cartSafetyAlerts.some((a) => a.kind !== 'schedule-h1') ||
            lossMarginLines.length > 0 ||
            creditExceeded) && (
            <div className="shrink-0 bg-[#FEF3C7] border-t border-[#F59E0B]/60 px-4 py-2 flex flex-col gap-1 text-[12.5px] text-[#78350F]">
              {cartSafetyAlerts
                .filter((a) => a.kind !== 'schedule-h1')
                .slice(0, 2)
                .map((al) => (
                  <div
                    key={al.id}
                    className={`flex items-start gap-1.5 leading-tight ${
                      al.severity === 'high' ? 'text-[#93000A] font-bold' : 'font-semibold'
                    }`}
                  >
                    <span className="shrink-0">⚠</span>
                    <span>
                      <strong>{al.title}:</strong> {al.detail}
                    </span>
                  </div>
                ))}
              {lossMarginLines.length > 0 && (
                <div className="flex items-start gap-1.5 leading-tight text-[#93000A] font-bold">
                  <span className="shrink-0">₹</span>
                  <span>
                    Loss margin: {lossMarginLines.map((l) => l.med.name).slice(0, 2).join(', ')} — check rate.
                  </span>
                </div>
              )}
              {creditExceeded && (
                <div className="flex items-start gap-1.5 leading-tight text-red-800 font-bold">
                  <span>
                    Credit limit exceeded ({formatINR(customer.creditLimit, false)})
                    {appSettings.sales.enforceCreditLimit ? ' — bill blocked.' : ''}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Extra Details Inspector & Discount (only when More Options is ON) */}
          {showMoreOptions && (
            <div className="shrink-0 bg-[#f8fbfa] border-t border-slate-200 px-4 py-2.5 grid grid-cols-1 md:grid-cols-2 gap-3 text-[12.5px]">
              <div className="flex flex-col gap-0.5 text-slate-600 font-mono">
                <div className="font-sans font-bold text-[#0b2e4e] truncate">
                  {inspectedEntry ? inspectedEntry.med.name : 'No medicine selected'}
                </div>
                {inspectedEntry && (
                  <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11.5px]">
                    <span>MRP {formatINR(inspectedEntry.batch.mrp)}</span>
                    <span>PTR {formatINR(inspectedEntry.batch.ptr)}</span>
                    <span>Batch #{inspectedEntry.batch.batchNo}</span>
                    <span>Stock {inspectedEntry.batch.stripsInStock} str</span>
                    <span>Rack {inspectedEntry.med.rack}</span>
                  </div>
                )}
              </div>

              {(() => {
                const afterItemTotal = Math.max(
                  0,
                  round2(summary.baseAmountBeforeDisc - summary.itemDiscountTotal)
                );
                const billDiscPctEquiv =
                  afterItemTotal > 0
                    ? round2((summary.billDiscountAmount / afterItemTotal) * 100)
                    : 0;
                return (
                  <div className="flex flex-wrap items-center justify-between md:justify-end gap-3 tabular-nums font-mono">
                    <div className="flex items-center gap-1.5">
                      <span className="font-sans font-bold text-slate-700">Disc:</span>
                      <div className="inline-flex border border-slate-300 bg-white rounded-lg overflow-hidden">
                        {(['pct', 'amt'] as const).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => {
                              if (billDiscount.mode === m) return;
                              if (m === 'amt') {
                                onSetBillDiscount({
                                  mode: 'amt',
                                  value: summary.billDiscountAmount,
                                });
                              } else {
                                onSetBillDiscount({
                                  mode: 'pct',
                                  value: billDiscPctEquiv,
                                });
                              }
                            }}
                            className={`px-2 py-1 text-[11.5px] font-bold cursor-pointer ${
                              billDiscount.mode === m
                                ? 'bg-[#0b2e4e] text-white'
                                : 'text-slate-500'
                            }`}
                          >
                            {m === 'pct' ? '%' : '₹'}
                          </button>
                        ))}
                      </div>
                      <input
                        ref={registerField('bill:discount')}
                        type="text"
                        inputMode="decimal"
                        aria-label="Bill discount"
                        value={billDiscount.value === 0 ? '' : String(billDiscount.value)}
                        placeholder="0"
                        onFocus={(e) => e.target.select()}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            advanceAfterKey('bill:discount');
                          }
                        }}
                        onChange={(e) => {
                          const raw = e.target.value;
                          if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
                            const num = raw === '' || raw === '.' ? 0 : parseFloat(raw);
                            const clamped =
                              billDiscount.mode === 'pct'
                                ? Math.min(100, Math.max(0, num))
                                : Math.max(0, num);
                            onSetBillDiscount({
                              mode: billDiscount.mode,
                              value: Number.isFinite(clamped) ? clamped : 0,
                            });
                          }
                        }}
                        className="w-16 h-8 px-2 bg-white border border-slate-300 rounded-lg text-right font-bold text-[#047857] focus:border-[#006763] focus:outline-none"
                      />
                    </div>
                    <div className="text-[11.5px] text-slate-500">
                      Items: {formatINR(summary.subtotalMrp)} · GST ({gstHalfRateLabel}×2):{' '}
                      {formatINR(round2(summary.cgstTotal + summary.sgstTotal))}
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {/* 6. ULTRA-SIMPLE BOTTOM CHECKOUT BAR */}
          <section
            ref={checkoutSectionRef}
            aria-label="Payment and bill total"
            className="shrink-0 bg-[#f6faf9] border-t border-slate-200 px-3 sm:px-4 py-3 flex flex-col gap-3"
          >
            {/* Row 1: 3 Big Payment Buttons + Cash Given */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="grid grid-cols-3 gap-1.5 bg-white p-1 rounded-xl border border-slate-200 sm:w-[270px] shrink-0">
                {[
                  { id: 'cash' as TenderChannel, label: 'Cash' },
                  { id: 'upi' as TenderChannel, label: 'Online' },
                  { id: 'khata' as TenderChannel, label: 'Credit' },
                ].map((ch) => {
                  const active = tenderChannel === ch.id;
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => onSetTenderChannel(ch.id)}
                      className={`min-h-[40px] rounded-lg text-[14px] font-bold cursor-pointer transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-[#0b2e4e] text-white'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {ch.label}
                    </button>
                  );
                })}
              </div>

              {tenderChannel === 'cash' &&
                (() => {
                  const tenderedNum = parseFloat(cashTendered) || 0;
                  const diff = round2(tenderedNum - summary.netPayable);
                  return (
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[13px] font-bold text-slate-700">Received ₹</span>
                        <input
                          ref={registerField('bill:cashGiven')}
                          type="text"
                          inputMode="decimal"
                          aria-label="Cash received from customer"
                          placeholder={String(summary.netPayable || 0)}
                          value={cashTendered}
                          onFocus={(e) => e.target.select()}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              advanceAfterKey('bill:cashGiven');
                            }
                          }}
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
                              setCashTendered(raw);
                            }
                          }}
                          className="w-24 h-10 px-2.5 bg-white border border-slate-300 rounded-xl text-right font-mono text-[15px] font-bold text-[#0b2e4e] focus:border-[#006763] focus:outline-none"
                        />
                      </div>
                      <div className="flex items-center gap-1 flex-wrap">
                        <button
                          type="button"
                          tabIndex={-1}
                          onClick={() => setCashTendered(String(summary.netPayable))}
                          className="min-h-[36px] px-2.5 rounded-lg bg-white hover:bg-[#0b2e4e] hover:text-white border border-slate-300 text-[12px] font-bold text-[#0b2e4e] cursor-pointer"
                        >
                          Exact
                        </button>
                        {[100, 200, 500].map((note) => (
                          <button
                            key={note}
                            type="button"
                            tabIndex={-1}
                            onClick={() => setCashTendered(String(note))}
                            className="min-h-[36px] px-2.5 rounded-lg bg-white hover:bg-[#0b2e4e] hover:text-white border border-slate-300 text-[12px] font-mono font-bold text-slate-700 cursor-pointer"
                          >
                            ₹{note}
                          </button>
                        ))}
                      </div>
                      {validCartLines.length > 0 && tenderedNum > 0 && (
                        <div
                          className={`px-3 py-1.5 rounded-xl font-bold text-[13.5px] tabular-nums ${
                            diff >= 0
                              ? 'bg-emerald-100 text-[#047857]'
                              : 'bg-red-100 text-red-700'
                          }`}
                        >
                          {diff >= 0 ? 'Return' : 'Due'} {formatINR(Math.abs(diff))}
                        </div>
                      )}
                    </div>
                  );
                })()}
            </div>

            {/* Row 2: BIG TOTAL + ONE BIG PRIMARY BUTTON */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2.5 border-t border-slate-200">
              <div className="flex items-baseline justify-between sm:justify-start gap-3">
                <span className="text-[14.5px] font-bold text-slate-600">Total</span>
                <span
                  key={netAmountBumpTick}
                  className={`text-[30px] font-mono font-extrabold text-[#171D1C] tabular-nums leading-none ${
                    netAmountBumpTick > 0 ? 'sale-amount-bump' : ''
                  }`}
                >
                  {formatINR(summary.netPayable)}
                </span>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                {validCartLines.length > 0 && liveWaPayload.waPhone && tenderChannel !== 'upi' && (
                  <a
                    href={liveWaPayload.waHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    onPointerDown={unlockAudioContext}
                    onClick={(e) => {
                      if (creditExceeded && appSettings.sales.enforceCreditLimit) {
                        e.preventDefault();
                        onSaveAndPrint();
                        return;
                      }
                      (onSaveAndWhatsApp ?? onSaveAndPrint)();
                    }}
                    className="min-h-[52px] px-5 rounded-xl bg-[#006763] hover:bg-[#004d4a] text-white font-bold text-[15px] inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined text-[20px]">chat</span>
                    <span>Save + WhatsApp</span>
                  </a>
                )}

                <button
                  ref={registerField('bill:saveBtn')}
                  type="button"
                  disabled={validCartLines.length === 0}
                  onPointerDown={unlockAudioContext}
                  onClick={onSaveAndPrint}
                  className="min-h-[54px] px-7 rounded-xl bg-[#047857] hover:bg-[#065f46] active:scale-[0.98] transition-all disabled:opacity-45 text-white font-bold text-[17px] inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap shadow-sm"
                >
                  <span className="material-symbols-outlined text-[22px]">task_alt</span>
                  <span>
                    {validCartLines.length > 0
                      ? `Save Bill · ${formatINR(summary.netPayable)}`
                      : 'Save Bill'}
                  </span>
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};

interface QtyNumericInputProps {
  inputRefCallback?: (el: HTMLInputElement | null) => void;
  ariaLabel: string;
  value: number;
  minValue: number;
  className?: string;
  onCommit: (nextValue: number) => void;
  onStep: (delta: number) => void;
  onEnter: () => void;
  onVerticalMove: (delta: -1 | 1) => void;
  onRemoveRow: () => void;
}

const QtyNumericInput: React.FC<QtyNumericInputProps> = ({
  inputRefCallback,
  ariaLabel,
  value,
  minValue,
  className,
  onCommit,
  onStep,
  onEnter,
  onVerticalMove,
  onRemoveRow,
}) => {
  const [text, setText] = useState<string>(String(value));

  useEffect(() => {
    setText(String(value));
  }, [value]);

  return (
    <input
      ref={inputRefCallback}
      type="text"
      inputMode="numeric"
      aria-label={ariaLabel}
      value={text}
      onFocus={(e) => e.target.select()}
      onKeyDown={(e) => {
        if (e.key === '+' || e.key === '=') {
          e.preventDefault();
          onStep(1);
        } else if (e.key === '-') {
          e.preventDefault();
          onStep(-1);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          onVerticalMove(-1);
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          onVerticalMove(1);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          onEnter();
        } else if (
          (e.altKey && e.key === 'Backspace') ||
          ((e.ctrlKey || e.metaKey) && e.key === 'Delete')
        ) {
          e.preventDefault();
          onRemoveRow();
        }
      }}
      onChange={(e) => {
        const raw = e.target.value;
        if (raw === '' || /^\d*$/.test(raw)) {
          setText(raw);
          if (raw !== '') {
            const parsed = parseInt(raw, 10);
            if (!Number.isNaN(parsed)) {
              onCommit(Math.max(minValue, parsed));
            }
          }
        }
      }}
      onBlur={() => {
        const parsed = parseInt(text, 10);
        const safeVal = Number.isNaN(parsed) ? minValue : Math.max(minValue, parsed);
        setText(String(safeVal));
        onCommit(safeVal);
      }}
      className={className}
    />
  );
};

interface SellingRateInputProps {
  inputRefCallback?: (el: HTMLInputElement | null) => void;
  medName: string;
  resetKey: string;
  customRate: number | undefined;
  defaultRate: number;
  compact?: boolean;
  onChangeRate: (rate: number | undefined) => void;
  onEnter?: () => void;
  onVerticalMove?: (delta: -1 | 1) => void;
  onRemoveRow?: () => void;
}

const SellingRateInput: React.FC<SellingRateInputProps> = ({
  inputRefCallback,
  medName,
  resetKey,
  customRate,
  defaultRate,
  compact = false,
  onChangeRate,
  onEnter,
  onVerticalMove,
  onRemoveRow,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState<string>(() => String(customRate ?? defaultRate));

  useEffect(() => {
    setText(String(customRate ?? defaultRate));
  }, [resetKey, customRate, defaultRate]);

  return (
    <div className="flex items-center gap-0.5">
      <input
        ref={(el) => {
          inputRef.current = el;
          inputRefCallback?.(el);
        }}
        type="text"
        inputMode="decimal"
        aria-label={`Selling rate for ${medName}`}
        value={text}
        placeholder={String(defaultRate)}
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => {
          if (e.key.toLowerCase() === 'r') {
            e.preventDefault();
            onChangeRate(undefined);
            setText(String(defaultRate));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            onVerticalMove?.(-1);
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            onVerticalMove?.(1);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            onEnter?.();
          } else if (
            (e.altKey && e.key === 'Backspace') ||
            ((e.ctrlKey || e.metaKey) && e.key === 'Delete')
          ) {
            e.preventDefault();
            onRemoveRow?.();
          }
        }}
        onChange={(e) => {
          const raw = e.target.value;
          if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
            setText(raw);
            if (raw === '') {
              onChangeRate(undefined);
              return;
            }
            if (raw === '.') {
              return;
            }
            const parsed = parseFloat(raw);
            if (!Number.isNaN(parsed) && parsed >= 0) {
              onChangeRate(parsed);
            }
          }
        }}
        onBlur={() => {
          const trimmed = text.trim();
          if (trimmed === '' || trimmed === '.') {
            setText(String(defaultRate));
            onChangeRate(undefined);
            return;
          }
          const parsed = parseFloat(trimmed);
          if (Number.isNaN(parsed) || parsed < 0) {
            setText(String(defaultRate));
            onChangeRate(undefined);
          } else {
            onChangeRate(parsed);
            setText(String(parsed));
          }
        }}
        className={`${
          compact ? 'w-[70px] h-6 px-1 text-right rounded-xs' : 'w-full flex-1 h-9 px-2 text-right rounded'
        } bg-white border font-mono text-[12px] font-bold tabular-nums focus:outline-none ${
          customRate !== undefined
            ? 'border-[#1d6fd6] text-[#0b2e4e]'
            : 'border-[#9ab6c9] text-[#047857]'
        } focus:border-[#1d6fd6]`}
      />
      {customRate !== undefined && (
        <button
          type="button"
          tabIndex={-1}
          onClick={() => {
            onChangeRate(undefined);
            setText(String(defaultRate));
          }}
          title="Reset to tier rate"
          className="text-[11px] font-mono text-[#0b2e4e] hover:text-red-600 cursor-pointer px-0.5"
        >
          ↺
        </button>
      )}
    </div>
  );
};

interface ItemDiscountInputProps {
  inputRefCallback?: (el: HTMLInputElement | null) => void;
  medName: string;
  mode: BillDiscountConfig['mode'];
  discPct: number;
  discAmt: number;
  baseAmount: number;
  effectiveDiscPct: number;
  effectiveDiscAmt: number;
  compact?: boolean;
  onChange: (discPct: number, mode: BillDiscountConfig['mode'], discAmt: number) => void;
  onEnter?: () => void;
  onVerticalMove?: (delta: -1 | 1) => void;
  onRemoveRow?: () => void;
}

const ItemDiscountInput: React.FC<ItemDiscountInputProps> = ({
  inputRefCallback,
  medName,
  mode,
  discPct,
  discAmt,
  baseAmount,
  effectiveDiscPct,
  effectiveDiscAmt,
  compact = false,
  onChange,
  onEnter,
  onVerticalMove,
  onRemoveRow,
}) => {
  const activeVal = mode === 'amt' ? discAmt : discPct;
  const [text, setText] = useState<string>(() => (activeVal === 0 ? '' : String(activeVal)));

  useEffect(() => {
    const numericText = parseFloat(text);
    if (activeVal === 0 && (text === '' || text === '.')) return;
    if (!Number.isNaN(numericText) && numericText === activeVal) return;
    setText(activeVal === 0 ? '' : String(activeVal));
  }, [activeVal, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSwitchMode = (nextMode: BillDiscountConfig['mode']) => {
    if (nextMode === mode) return;
    if (nextMode === 'amt') {
      const nextAmt = round2(effectiveDiscAmt);
      setText(nextAmt === 0 ? '' : String(nextAmt));
      onChange(discPct, 'amt', nextAmt);
    } else {
      const nextPct = round2(effectiveDiscPct);
      setText(nextPct === 0 ? '' : String(nextPct));
      onChange(nextPct, 'pct', discAmt);
    }
  };

  return (
    <div className="flex items-center gap-0.5">
      <button
        type="button"
        tabIndex={-1}
        title="Toggle % / ₹ discount"
        aria-label={`Toggle discount mode for ${medName}`}
        onClick={() => handleSwitchMode(mode === 'pct' ? 'amt' : 'pct')}
        className={`${
          compact ? 'h-6 px-1 text-[10px] rounded-xs' : 'h-9 px-2 text-[11.5px] rounded'
        } bg-[#dfeef7] border border-[#9ab6c9] font-mono font-bold text-[#0b2e4e] hover:bg-[#0b2e4e] hover:text-white cursor-pointer transition-colors shrink-0`}
      >
        {mode === 'pct' ? '%' : '₹'}
      </button>
      <input
        ref={inputRefCallback}
        type="text"
        inputMode="decimal"
        aria-label={`Item discount ${mode === 'pct' ? '%' : '₹'} for ${medName}`}
        value={text}
        placeholder="0"
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => {
          if (e.key === '%' || e.key.toLowerCase() === 'p') {
            e.preventDefault();
            handleSwitchMode('pct');
          } else if (e.key === '₹' || e.key.toLowerCase() === 'r') {
            e.preventDefault();
            handleSwitchMode('amt');
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            onVerticalMove?.(-1);
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            onVerticalMove?.(1);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            onEnter?.();
          } else if (
            (e.altKey && e.key === 'Backspace') ||
            ((e.ctrlKey || e.metaKey) && e.key === 'Delete')
          ) {
            e.preventDefault();
            onRemoveRow?.();
          }
        }}
        onChange={(e) => {
          const raw = e.target.value;
          if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
            setText(raw);
            const parsed = raw === '' || raw === '.' ? 0 : parseFloat(raw);
            if (Number.isNaN(parsed)) return;
            if (mode === 'amt') {
              const clampedAmt = Math.min(baseAmount, Math.max(0, parsed));
              const derivedPct =
                baseAmount > 0 ? round2((clampedAmt / baseAmount) * 100) : 0;
              onChange(derivedPct, 'amt', clampedAmt);
            } else {
              const clampedPct = Math.min(100, Math.max(0, parsed));
              const derivedAmt = round2(baseAmount * (clampedPct / 100));
              onChange(clampedPct, 'pct', derivedAmt);
            }
          }
        }}
        onBlur={() => {
          const parsed = parseFloat(text);
          if (mode === 'amt') {
            const clampedAmt = Number.isNaN(parsed)
              ? 0
              : round2(Math.min(baseAmount, Math.max(0, parsed)));
            const derivedPct =
              baseAmount > 0 ? round2((clampedAmt / baseAmount) * 100) : 0;
            onChange(derivedPct, 'amt', clampedAmt);
            setText(clampedAmt === 0 ? '' : String(clampedAmt));
          } else {
            const clampedPct = Number.isNaN(parsed)
              ? 0
              : round2(Math.min(100, Math.max(0, parsed)));
            const derivedAmt = round2(baseAmount * (clampedPct / 100));
            onChange(clampedPct, 'pct', derivedAmt);
            setText(clampedPct === 0 ? '' : String(clampedPct));
          }
        }}
        className={`${
          compact ? 'w-11 h-6 px-1 rounded-xs' : 'w-full flex-1 h-9 px-2 rounded'
        } bg-white border border-[#9ab6c9] focus:border-[#1d6fd6] focus:outline-none font-mono text-[12px] font-bold text-[#0b2e4e] text-center tabular-nums`}
      />
    </div>
  );
};
