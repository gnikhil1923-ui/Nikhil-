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
  focusLineRequest?: { lineId: string; nonce: number } | null;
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
  onAddToCart?: (medicineId: string, batchId: string, strips?: number) => void;
  onOpenQuickAdd?: (seed?: PosQuickAddSeed) => void;
  onScanBarcode?: (barcode: string) => boolean;
  salesHistoryCount?: number;
  onOpenSalesHistory?: () => void;
  quickPhone?: string;
  onChangeQuickPhone?: (phone: string) => void;
  onSaveAndWhatsApp?: () => void;
  appSettings?: AppSettings;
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
}) => {
  const isDesktop = useIsDesktop() && !forceMobileView;
  const isDoctorSale = billTier === 'doctor';
  const allowLooseTabs = appSettings.sales.allowLooseTabletBilling;
  const showFreeColumn = appSettings.sales.showFreeQtyColumn;
  const showGenericSwap = appSettings.sales.showGenericSwapBanner;
  const blockExpiredSale = appSettings.sales.blockExpiredBatchSale;

  const [cashTendered, setCashTendered] = useState('');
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
      rec.lang = 'en-IN';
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
      focusFieldKey(`${focusLineRequest.lineId}:strips`, true);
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
      ? 'Cash Wholesale Party'
      : 'Walk-in Cash Customer'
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
          <div className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12px] text-slate-700 bg-[#f6fbfe]">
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
                  className="h-7 px-2.5 rounded bg-[#047857] hover:bg-[#065f46] text-white font-mono text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <span className="material-symbols-outlined text-[14px]">bolt</span>
                  <span>{isDesktop ? 'Instant Add & Sell (Enter)' : 'Instant Add & Sell'}</span>
                </button>
              )}
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={onOpenAddMed}
                className="font-mono text-[11px] font-bold text-[#0b3b60] hover:underline cursor-pointer whitespace-nowrap"
              >
                {isDesktop ? 'Catalog [F2]' : 'Browse Catalog'}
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
                        className={`font-mono text-[10px] ${
                          active ? 'text-white/80' : 'text-slate-500'
                        }`}
                      >
                        · Rack {med.rack}
                      </span>
                    </div>
                    <div
                      className={`text-[11px] truncate ${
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
                          className={`text-[12px] font-bold ${
                            active ? 'text-white' : 'text-[#006b53]'
                          }`}
                        >
                          {formatINR(rate)}
                          <span
                            className={`text-[10px] font-normal ml-1.5 ${
                              active ? 'text-white/80' : 'text-slate-500'
                            }`}
                          >
                            MRP {formatINR(batch.mrp)}
                          </span>
                        </div>
                        <div
                          className={`text-[10px] ${
                            active ? 'text-white/85' : 'text-slate-500'
                          }`}
                        >
                          #{batch.batchNo} · Exp {batch.expiry} ·{' '}
                          <strong className={active ? 'text-white' : 'text-[#0b3b60]'}>
                            {totalStock}S{totalLoose > 0 ? `+${totalLoose}T` : ''}
                          </strong>
                        </div>
                      </>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                        Out of Stock · + Add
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
                className="w-full px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-left flex items-center justify-between gap-2 font-mono text-[11px] font-bold text-[#006b53] cursor-pointer"
              >
                <span className="inline-flex items-center gap-1 truncate">
                  <span className="material-symbols-outlined text-[15px]">bolt</span>
                  <span className="truncate">
                    Instant Add &ldquo;{inlineQuery.trim()}&rdquo; to Stock &amp; Bill
                  </span>
                </span>
                <span className="shrink-0">+ Add New</span>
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
          ? 'flex flex-col w-full bg-[#e9eff4] h-[calc(100dvh-106px)] min-h-[500px] overflow-hidden'
          : 'flex flex-col w-full bg-[#e9eff4] min-h-[calc(100vh-110px)]'
      }
    >
      <div
        className={`max-w-[1440px] w-full mx-auto px-1.5 sm:px-3 ${
          isDesktop ? 'py-1.5 flex-1 min-h-0' : 'py-2'
        } flex flex-col`}
      >
        {/* MARG SALE ENTRY SHEET (DESKTOP) / CLEAN TOUCH BILL CARD (MOBILE) */}
        <div
          className={
            isDesktop
              ? 'border border-[#587c82] bg-white shadow-sm flex flex-col flex-1 min-h-0'
              : 'rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden flex flex-col'
          }
        >
          {/* 1. TOP TITLE STRIP */}
          <div
            className={`shrink-0 ${
              isDesktop ? 'bg-[#294d50] px-3 py-1.5 font-mono' : 'bg-[#0b3b60] px-3.5 py-2.5'
            } text-white flex items-center justify-between gap-2`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="text-[13.5px] font-bold tracking-wider uppercase whitespace-nowrap">
                {isDesktop ? 'SALE ENTRY' : 'Quick Sale Bill'}
              </span>
              <span className="hidden sm:inline text-[11px] text-teal-100/80 whitespace-nowrap">
                {isDoctorSale
                  ? appSettings.prefixes.wholesaleSeriesLabel
                  : appSettings.prefixes.retailSeriesLabel}
              </span>
              {heldBillsCount > 0 && (
                <button
                  type="button"
                  onClick={onOpenHeldBills}
                  className="px-2 py-0.5 rounded-md bg-amber-400/95 hover:bg-amber-300 text-slate-900 text-[10.5px] font-bold cursor-pointer whitespace-nowrap"
                >
                  {heldBillsCount} Held
                </button>
              )}
              {hasScheduleH1OrX && (
                <span className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[10px] font-bold whitespace-nowrap">
                  Sch H1/X
                </span>
              )}
            </div>

            <div className="flex items-center gap-2.5 text-[11.5px] tabular-nums shrink-0 font-mono">
              <span className="text-white/90 font-medium whitespace-nowrap">
                <PosLiveDateTime isDesktop={isDesktop} />
              </span>
              {onOpenSalesHistory && (
                <button
                  type="button"
                  onClick={onOpenSalesHistory}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold cursor-pointer whitespace-nowrap"
                >
                  <span className="material-symbols-outlined text-[15px]">receipt_long</span>
                  <span>
                    Bills{typeof salesHistoryCount === 'number' ? ` (${salesHistoryCount})` : ''}
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* 2. PARTY / BILL HEADER */}
          <div
            className={`shrink-0 ${
              isDesktop
                ? 'bg-[#dfeef7] border-b border-[#6f94aa] px-3 py-2 font-mono text-[12px]'
                : 'bg-[#f4f8fc] border-b border-slate-200 px-3 py-2.5 text-[12.5px]'
            }`}
          >
            <div className={`grid gap-y-2 items-center ${isDesktop ? 'grid-cols-1 lg:grid-cols-12 lg:gap-x-6' : 'grid-cols-1'}`}>
              {/* Left Block: Name & Bill No */}
              <div className={`${isDesktop ? 'lg:col-span-7' : ''} flex flex-col gap-2 min-w-0`}>
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`${isDesktop ? 'w-20 font-bold' : 'w-16 font-semibold text-slate-600'} shrink-0 text-[#0b2e4e]`}>
                    {isDesktop ? 'Name     :' : 'Party:'}
                  </span>
                  <div className="flex items-center gap-1.5 min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={onOpenEditDoctorPatient}
                      title={isDesktop ? 'Select Party / Patient & Doctor (F7)' : 'Select Customer or Party'}
                      className={`min-w-0 flex items-center gap-2 ${
                        isDesktop
                          ? 'px-2 py-0.5 rounded bg-white/85 hover:bg-white border border-[#9ab6c9]'
                          : 'min-h-[38px] px-3 py-1 rounded-xl bg-white border border-slate-300 shadow-2xs flex-1 justify-between'
                      } text-left cursor-pointer transition-colors max-w-full`}
                    >
                      <span className="font-bold text-[#0b2e4e] truncate text-[12.5px]">
                        {partyTitle}
                      </span>
                      <span className="text-[11px] text-[#047857] font-semibold whitespace-nowrap shrink-0">
                        {isWalkIn
                          ? isDesktop
                            ? '[F7 Select]'
                            : 'Tap to Select'
                          : `Bal ${formatINR(customer.khataBalance, false)}`}
                      </span>
                    </button>
                    {!isWalkIn && (
                      <button
                        type="button"
                        onClick={onResetWalkIn}
                        title="Reset to Walk-in"
                        className="w-8 h-8 rounded-lg bg-white hover:bg-red-100 border border-slate-300 text-slate-600 hover:text-red-700 font-bold flex items-center justify-center cursor-pointer shrink-0"
                      >
                        ×
                      </button>
                    )}
                    {doctor.id !== 'doc-none' && (
                      <button
                        type="button"
                        onClick={onOpenEditDoctorPatient}
                        className="hidden sm:inline-flex text-[10.5px] font-semibold text-[#0b3b60] hover:underline truncate cursor-pointer"
                      >
                        Rx: {doctor.name}
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                  <span className={`${isDesktop ? 'w-20 font-bold' : 'w-16 font-semibold text-slate-600'} shrink-0 text-[#0b2e4e]`}>
                    {isDesktop ? 'Bill No. :' : 'Bill #:'}
                  </span>
                  <span className="font-extrabold text-[#0b2e4e] tabular-nums font-mono">
                    {invoiceNo}
                  </span>
                  <div className="flex items-center gap-1.5 ml-auto lg:ml-3">
                    <button
                      type="button"
                      onClick={onOpenAddMed}
                      className={`${
                        isDesktop ? 'px-2 py-0.5 rounded' : 'min-h-[34px] px-3 py-1 rounded-lg'
                      } bg-[#047857] hover:bg-[#065f46] text-white text-[11px] font-bold cursor-pointer whitespace-nowrap`}
                    >
                      {isDesktop ? '+ Catalog [F2]' : '+ Catalog'}
                    </button>
                    {onOpenQuickAdd && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenQuickAdd({
                            initialName: inlineQuery.trim() || undefined,
                          })
                        }
                        className={`${
                          isDesktop ? 'px-2 py-0.5 rounded' : 'min-h-[34px] px-3 py-1 rounded-lg'
                        } bg-white hover:bg-emerald-50 border border-[#7ea7bc] text-[#047857] text-[11px] font-bold cursor-pointer whitespace-nowrap`}
                      >
                        ⚡ Quick Add
                      </button>
                    )}
                  </div>
                </div>

                {onChangeQuickPhone && (
                  <div className="flex items-center gap-2 min-w-0 flex-wrap">
                    <label
                      htmlFor="pos-quick-wa-phone"
                      className={`${isDesktop ? 'w-20 font-bold' : 'w-16 font-semibold text-slate-600'} shrink-0 text-[#0b2e4e]`}
                    >
                      {isDesktop ? 'Mob / WA :' : 'WhatsApp:'}
                    </label>
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <input
                        id="pos-quick-wa-phone"
                        type="tel"
                        inputMode="numeric"
                        maxLength={12}
                        aria-label="Customer mobile number for WhatsApp invoice"
                        placeholder="10-digit WhatsApp no."
                        value={quickPhone}
                        onChange={(e) => {
                          const cleaned = e.target.value.replace(/\D/g, '').slice(0, 12);
                          onChangeQuickPhone(cleaned);
                        }}
                        className={`${
                          isDesktop
                            ? 'w-44 h-6 px-2 rounded bg-white border border-[#9ab6c9]'
                            : 'flex-1 max-w-[200px] h-9 px-2.5 rounded-xl bg-white border border-slate-300 shadow-2xs'
                        } font-mono text-[12px] font-bold text-[#0b2e4e] tabular-nums focus:border-[#047857] focus:outline-none`}
                      />
                      {liveWaPayload.waPhone && (
                        <span className="text-[11px] font-semibold text-[#047857] tabular-nums whitespace-nowrap">
                          ✓ WA Ready
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Right Block: Date & Type */}
              <div className={`${isDesktop ? 'lg:col-span-5' : ''} flex flex-col gap-1.5`}>
                <div className="flex items-center gap-2">
                  <span className={`${isDesktop ? 'w-16 font-bold' : 'w-14 font-semibold text-slate-600'} shrink-0 text-[#0b2e4e]`}>
                    Date :
                  </span>
                  <span className={`${isDesktop ? 'px-2 py-0.5 bg-[#1d6fd6] text-white' : 'px-2.5 py-1 rounded-lg bg-[#e6eef6] text-[#0b3b60]'} font-bold tracking-wide text-[12px] tabular-nums font-mono`}>
                    {dateSlash}
                  </span>
                  <div className="ml-auto flex items-center gap-1.5">
                    {onOpenRxScanner && (
                      <button
                        type="button"
                        onClick={onOpenRxScanner}
                        title="Upload prescription photo — AI reads medicines & checks stock"
                        className={`inline-flex items-center gap-1 ${
                          isDesktop
                            ? 'px-2 py-0.5 rounded border-[#006763]/40'
                            : 'min-h-[34px] px-2.5 py-1 rounded-lg border-[#006763]/40 shadow-2xs'
                        } bg-[#E6F3F1] hover:bg-[#D5ECE8] border text-[#003734] text-[11px] font-bold cursor-pointer whitespace-nowrap`}
                      >
                        <span className="material-symbols-outlined text-[15px]">document_scanner</span>
                        <span>Rx AI</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={onOpenScanner}
                      title={isDesktop ? 'Scan Barcode / Prescription (F3)' : 'Scan Barcode or Strip Photo'}
                      className={`inline-flex items-center gap-1 ${
                        isDesktop
                          ? 'px-2 py-0.5 rounded border-[#9ab6c9]'
                          : 'min-h-[34px] px-3 py-1 rounded-lg border-slate-300 shadow-2xs'
                      } bg-white hover:bg-slate-50 border text-[#0b2e4e] text-[11px] font-bold cursor-pointer whitespace-nowrap`}
                    >
                      <span className="material-symbols-outlined text-[15px]">qr_code_scanner</span>
                      <span>{isDesktop ? 'Scan [F3]' : 'Scan'}</span>
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <span className="w-16 shrink-0 text-[#0b2e4e] font-bold">Type :</span>
                  <div className="inline-flex border border-[#8fb2c9] bg-white/80 rounded overflow-hidden">
                    {[
                      { id: 'retail' as BillTier, label: 'Retail' },
                      { id: 'doctor' as BillTier, label: 'Wholesale' },
                    ].map((tier) => {
                      const active = billTier === tier.id;
                      return (
                        <button
                          key={tier.id}
                          type="button"
                          tabIndex={-1}
                          onClick={() => onSelectBillTier(tier.id)}
                          className={`px-2 py-0.5 text-[11px] font-bold cursor-pointer whitespace-nowrap transition-colors ${
                            active
                              ? tier.id === 'retail'
                                ? 'bg-[#0b2e4e] text-white'
                                : 'bg-[#047857] text-white'
                              : 'text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {tier.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="inline-flex border border-[#8fb2c9] bg-white/80 rounded overflow-hidden">
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => onSetSaleMode('cash')}
                      className={`px-2 py-0.5 text-[11px] font-bold cursor-pointer whitespace-nowrap transition-colors ${
                        saleMode === 'cash'
                          ? 'bg-[#047857] text-white'
                          : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      Cash
                    </button>
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => onSetSaleMode('credit')}
                      className={`px-2 py-0.5 text-[11px] font-bold cursor-pointer whitespace-nowrap transition-colors ${
                        saleMode === 'credit'
                          ? 'bg-amber-600 text-white'
                          : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      Udhaar
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 3. MARG RULED PRODUCT TABLE (DESKTOP) + TOUCH LIST (MOBILE) */}
          {isDesktop ? (
            <div className="flex-1 min-h-0 flex flex-col bg-white overflow-visible">
              <div className="flex-1 min-h-0 overflow-y-auto">
                <table className="w-full border-collapse text-left font-mono">
                  <thead className="sticky top-0 z-10 shadow-[0_1px_0_#6f94aa]">
                    <tr className="bg-[#dfeef7] border-b border-[#6f94aa] text-[#0b2e4e] text-[12px] font-bold uppercase tracking-wider">
                    <th className="py-1.5 px-2 w-8 text-center border-r border-[#b8cedc]">#</th>
                    <th className="py-1.5 px-2.5 min-w-[300px] border-r border-[#b8cedc]">
                      PRODUCT
                    </th>
                    <th className="py-1.5 px-2.5 w-24 text-right border-r border-[#b8cedc]">
                      MRP
                    </th>
                    <th className={`py-1.5 px-2 text-center border-r border-[#b8cedc] ${allowLooseTabs ? 'w-40' : 'w-28'}`}>
                      {allowLooseTabs ? 'STR + LOOSE' : 'QTY'}
                    </th>
                    {showFreeColumn && (
                      <th className="py-1.5 px-2 w-16 text-center border-r border-[#b8cedc]">
                        FREE
                      </th>
                    )}
                    <th className="py-1.5 px-2.5 w-24 text-right border-r border-[#b8cedc]">
                      RATE
                    </th>
                    <th className="py-1.5 px-2 w-24 text-center border-r border-[#b8cedc]">
                      DIS%
                    </th>
                    <th className="py-1.5 px-2.5 w-32 text-right">
                      AMOUNT
                    </th>
                  </tr>
                </thead>
                <tbody className="text-[12.5px]">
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
                    const gstRate = batch.batchGstRate ?? med.gstPct;

                    return (
                      <tr
                        key={line.lineId}
                        onFocusCapture={() => onFocusLine?.(line.lineId)}
                        onClick={() => onFocusLine?.(line.lineId)}
                        className={`border-b border-[#c5d6e2] transition-colors ${
                          isJustAdded
                            ? 'sale-row-added'
                            : isLineFocused
                            ? 'bg-[#eaf4fc]'
                            : 'hover:bg-[#f5fafd]'
                        }`}
                      >
                        {/* # */}
                        <td className="py-1.5 px-2 text-center text-[11px] font-bold text-slate-500 border-r border-[#d5e2eb] tabular-nums">
                          {index + 1}
                        </td>

                        {/* PRODUCT */}
                        <td className="py-1.5 px-2.5 border-r border-[#d5e2eb]">
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-sans text-[13px] font-bold text-[#0b2e4e] leading-tight">
                                  {med.name}
                                </span>
                                {isJustAdded && (
                                  <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-[#047857]">
                                    <span className="material-symbols-outlined text-[13px]">check_circle</span>
                                    Added
                                  </span>
                                )}
                                {medBatches.length > 1 ? (
                                  <select
                                    aria-label={`Select batch for ${med.name}`}
                                    value={batch.id}
                                    onChange={(e) => onChangeBatch(line.lineId, e.target.value)}
                                    className="h-5 px-1 rounded bg-white border border-[#9ab6c9] text-[#0b3b60] font-bold text-[10.5px] focus:outline-none"
                                  >
                                    {medBatches.map((b) => (
                                      <option key={b.id} value={b.id}>
                                        #{b.batchNo} ({b.stripsInStock}S)
                                      </option>
                                    ))}
                                  </select>
                                ) : (
                                  <span className="text-[10.5px] text-slate-500">
                                    #{batch.batchNo}
                                  </span>
                                )}
                                <span
                                  className={`text-[10.5px] font-semibold tabular-nums ${
                                    isNearOrExpired ? 'text-red-600 font-bold' : 'text-slate-500'
                                  }`}
                                >
                                  · Exp {batch.expiry}
                                </span>
                                <span className="text-[10.5px] text-slate-500">
                                  · {med.packSize}
                                  {med.packUnit[0]} · GST {gstRate}%
                                </span>
                              </div>
                            </div>
                            <div className="flex items-center gap-0.5 shrink-0">
                              <button
                                type="button"
                                tabIndex={-1}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenSaltAlt(med.id);
                                }}
                                title="Salt Substitute (F4)"
                                aria-label={`Find salt substitute for ${med.name}`}
                                className="w-6 h-6 flex items-center justify-center rounded text-slate-400 hover:text-[#0b2e4e] hover:bg-slate-200/70 cursor-pointer"
                              >
                                <span className="material-symbols-outlined text-[15px]">
                                  swap_horiz
                                </span>
                              </button>
                              <button
                                type="button"
                                tabIndex={-1}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  removeRowByKeyboard(line.lineId);
                                }}
                                title="Delete Line (Alt+Backspace)"
                                aria-label={`Remove ${med.name}`}
                                className="w-6 h-6 flex items-center justify-center rounded text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                              >
                                <span className="material-symbols-outlined text-[15px]">delete</span>
                              </button>
                            </div>
                          </div>
                        </td>

                        {/* MRP */}
                        <td className="py-1.5 px-2.5 text-right text-[12px] text-slate-700 border-r border-[#d5e2eb] tabular-nums whitespace-nowrap">
                          {formatINR(batch.mrp)}
                        </td>

                        {/* QTY (STRIP + LOOSE) */}
                        <td className="py-1 px-1.5 border-r border-[#d5e2eb] whitespace-nowrap">
                          <div className="flex flex-col items-center gap-0.5">
                            <div className="flex items-center justify-center gap-1">
                              <QtyNumericInput
                                inputRefCallback={registerField(`${line.lineId}:strips`)}
                                ariaLabel={`Strips for ${med.name}`}
                                value={line.strips}
                                minValue={allowLooseTabs && med.packSize > 1 ? 0 : 1}
                                onCommit={(nextVal) =>
                                  onSetLineQty(line.lineId, nextVal, line.looseTabs)
                                }
                                onStep={(delta) => onUpdateQty(line.lineId, delta, 0)}
                                onEnter={() => advanceAfterKey(`${line.lineId}:strips`)}
                                onVerticalMove={(d) => moveRowVertical(line.lineId, 'strips', d)}
                                onRemoveRow={() => removeRowByKeyboard(line.lineId)}
                                className="w-11 h-6 px-1 text-center text-[12px] font-bold text-[#0b2e4e] bg-white border border-[#9ab6c9] rounded-xs tabular-nums focus:border-[#1d6fd6] focus:ring-1 focus:ring-[#1d6fd6] focus:outline-none"
                              />
                              {allowLooseTabs && med.packSize > 1 && (
                                <>
                                  <span className="text-[10px] text-slate-400">+</span>
                                  <QtyNumericInput
                                    inputRefCallback={registerField(`${line.lineId}:loose`)}
                                    ariaLabel={`Loose units for ${med.name}`}
                                    value={line.looseTabs}
                                    minValue={line.strips === 0 ? 1 : 0}
                                    onCommit={(nextTabs) =>
                                      onSetLineQty(line.lineId, line.strips, nextTabs)
                                    }
                                    onStep={(delta) => onUpdateQty(line.lineId, 0, delta)}
                                    onEnter={() => advanceAfterKey(`${line.lineId}:loose`)}
                                    onVerticalMove={(d) => moveRowVertical(line.lineId, 'loose', d)}
                                    onRemoveRow={() => removeRowByKeyboard(line.lineId)}
                                    className={`w-10 h-6 px-1 text-center text-[11px] font-bold border rounded-xs tabular-nums focus:border-[#1d6fd6] focus:outline-none ${
                                      line.looseTabs > 0
                                        ? 'bg-emerald-50 border-[#047857] text-[#047857]'
                                        : 'bg-slate-50 border-[#b8cedc] text-slate-700'
                                    }`}
                                  />
                                  <button
                                    type="button"
                                    tabIndex={-1}
                                    title={
                                      line.strips > 0
                                        ? `Sell Loose ${med.packUnit} Only (0 Str)`
                                        : 'Switch back to Full Strip'
                                    }
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (line.strips > 0) {
                                        onSetLineQty(line.lineId, 0, Math.max(1, line.looseTabs));
                                        window.setTimeout(() => {
                                          focusFieldKey(`${line.lineId}:loose`, true);
                                        }, 20);
                                      } else {
                                        onSetLineQty(line.lineId, 1, 0);
                                      }
                                    }}
                                    className={`h-6 px-1.5 rounded-xs font-mono text-[9.5px] font-bold cursor-pointer border transition-colors ${
                                      line.strips === 0
                                        ? 'bg-[#047857] border-[#047857] text-white'
                                        : 'bg-white border-[#9ab6c9] text-[#0b3b60] hover:bg-[#047857] hover:text-white hover:border-[#047857]'
                                    }`}
                                  >
                                    {line.strips === 0 ? 'Loose' : 'L'}
                                  </button>
                                </>
                              )}
                            </div>
                            {allowLooseTabs && med.packSize > 1 && line.looseTabs > 0 && (
                              <div className="text-[9.5px] text-[#047857] font-semibold tabular-nums">
                                {line.strips > 0 ? `${line.strips}S+` : ''}
                                {line.looseTabs} {med.packUnit} (₹{round2(metrics.tierRate / med.packSize)}/pc)
                              </div>
                            )}
                          </div>
                        </td>

                        {/* FREE */}
                        {showFreeColumn && (
                          <td className="py-1 px-1.5 text-center border-r border-[#d5e2eb] whitespace-nowrap">
                            {onUpdateLineFree ? (
                              <QtyNumericInput
                                inputRefCallback={registerField(`${line.lineId}:free`)}
                                ariaLabel={`Free strips for ${med.name}`}
                                value={line.freeStrips ?? 0}
                                minValue={0}
                                onCommit={(nextFree) => onUpdateLineFree(line.lineId, nextFree)}
                                onStep={(delta) =>
                                  onUpdateLineFree(
                                    line.lineId,
                                    Math.max(0, (line.freeStrips ?? 0) + delta)
                                  )
                                }
                                onEnter={() => advanceAfterKey(`${line.lineId}:free`)}
                                onVerticalMove={(d) => moveRowVertical(line.lineId, 'free', d)}
                                onRemoveRow={() => removeRowByKeyboard(line.lineId)}
                                className="w-11 h-6 px-1 text-center text-[12px] font-bold text-[#047857] bg-white border border-[#9ab6c9] rounded-xs tabular-nums focus:border-[#1d6fd6] focus:outline-none"
                              />
                            ) : (
                              <span className="text-[11px] text-slate-500 tabular-nums">
                                {line.freeStrips ?? 0}
                              </span>
                            )}
                          </td>
                        )}

                        {/* RATE */}
                        <td className="py-1 px-1.5 text-right border-r border-[#d5e2eb] whitespace-nowrap">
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
                        </td>

                        {/* DIS% */}
                        <td className="py-1 px-1.5 text-center border-r border-[#d5e2eb] whitespace-nowrap">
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

                        {/* AMOUNT */}
                        <td className="py-1.5 px-2.5 text-right tabular-nums whitespace-nowrap">
                          <span className="text-[13px] font-extrabold text-[#0b2e4e]">
                            {formatINR(metrics.lineTotalInclTax)}
                          </span>
                        </td>
                      </tr>
                    );
                  })}

                  {/* BLANK RULED FILLER ROWS (Classic Marg Ledger Sheet Grid) */}
                  {Array.from({ length: fillerRowCount }).map((_, idx) => (
                    <tr
                      key={`filler-${idx}`}
                      onClick={() => inlineSearchRef.current?.focus()}
                      className="h-8 border-b border-[#d5e2eb] bg-white hover:bg-[#fafcfe] cursor-text"
                    >
                      <td className="border-r border-[#e4edf4]" />
                      <td className="border-r border-[#e4edf4]" />
                      <td className="border-r border-[#e4edf4]" />
                      <td className="border-r border-[#e4edf4]" />
                      {showFreeColumn && <td className="border-r border-[#e4edf4]" />}
                      <td className="border-r border-[#e4edf4]" />
                      <td className="border-r border-[#e4edf4]" />
                      <td />
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>

              {/* PINNED INLINE PRODUCT ENTRY BAR (Always visible above Bottom Summary) */}
              <div className="shrink-0 border-t border-[#6f94aa] bg-[#f8fcff] relative z-30 flex items-center font-mono">
                <div className="w-8 py-1.5 px-2 text-center text-[11px] font-bold text-[#047857] border-r border-[#d5e2eb] shrink-0">
                  {validCartLines.length + 1}
                </div>
                <div ref={searchContainerRef} className="relative flex items-center flex-1 min-w-0">
                  <div className="flex items-center gap-0.5 pl-2 pr-1 shrink-0">
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => {
                        setSearchMode('medicine');
                        inlineSearchRef.current?.focus();
                      }}
                      className={`px-1.5 py-0.5 rounded-xs text-[10px] font-bold cursor-pointer ${
                        searchMode === 'medicine'
                          ? 'bg-[#0b2e4e] text-white'
                          : 'bg-slate-200/70 text-slate-600'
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
                      className={`px-1.5 py-0.5 rounded-xs text-[10px] font-bold cursor-pointer ${
                        searchMode === 'salt'
                          ? 'bg-[#047857] text-white'
                          : 'bg-slate-200/70 text-slate-600'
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
                      if (e.key === 'ArrowUp' && !inlineQuery.trim() && validCartLines.length > 0) {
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
                        ? 'Type salt / composition & press Enter...'
                        : 'Type medicine name, batch # or scan barcode (Enter to add, F2 for list)...'
                    }
                    aria-label="Inline product entry"
                    className="w-full h-9 px-2 bg-transparent font-sans text-[13px] font-medium text-[#0b2e4e] placeholder:text-slate-400 focus:outline-none"
                  />

                  {inlineQuery && (
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => {
                        setInlineQuery('');
                        inlineSearchRef.current?.focus();
                      }}
                      className="px-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                      aria-label="Clear search"
                    >
                      <span className="material-symbols-outlined text-[15px]">close</span>
                    </button>
                  )}
                  {voiceSupported && (
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={togglePosVoice}
                      title={voiceListening ? 'Listening... Tap to stop' : 'Bolkar dawai dhoondhein (Voice Search)'}
                      aria-label="Voice search medicine"
                      className={`h-7 px-2 mr-1 rounded flex items-center gap-1 text-[11px] font-bold cursor-pointer transition-colors shrink-0 ${
                        voiceListening
                          ? 'bg-red-600 text-white'
                          : 'text-[#0b2e4e] hover:bg-[#dfeef7]'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[16px]">
                        {voiceListening ? 'graphic_eq' : 'mic'}
                      </span>
                      <span className="hidden xl:inline">{voiceListening ? 'Bolein...' : 'Mic'}</span>
                    </button>
                  )}
                  <span className="hidden xl:inline pr-2.5 text-[10.5px] text-slate-400 whitespace-nowrap shrink-0">
                    Enter = Add · ↑ = Prev Row
                  </span>

                  {renderSearchPopover('up')}
                </div>
              </div>
            </div>
          ) : (
            /* MOBILE COMPACT MARG ENTRY + TOUCH CARDS (< 1024px) */
            <div className="bg-white p-2.5 flex flex-col gap-2.5">
              {/* Inline Mobile Search */}
              <div ref={searchContainerRef} className="relative">
                <div className="flex items-center h-11 rounded border border-[#7ea7bc] bg-[#f8fcff]">
                  <button
                    type="button"
                    onClick={() => {
                      setSearchMode((prev) => (prev === 'medicine' ? 'salt' : 'medicine'));
                      inlineSearchRef.current?.focus();
                    }}
                    className={`h-8 ml-1.5 px-2.5 rounded text-[11px] font-mono font-bold shrink-0 cursor-pointer ${
                      searchMode === 'salt'
                        ? 'bg-[#047857] text-white'
                        : 'bg-[#0b2e4e] text-white'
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
                      const raw = e.target.value;
                      const parsedGs1 = parseGs1PharmaBarcode(raw);
                      setInlineQuery(parsedGs1?.batchNo ? parsedGs1.batchNo : raw);
                      setSearchFocused(true);
                    }}
                    onKeyDown={(e) => {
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
                    placeholder="Type medicine, batch # or scan..."
                    className="w-full h-10 px-2.5 bg-transparent text-[13.5px] font-medium text-[#0b2e4e] focus:outline-none"
                  />
                  {inlineQuery && (
                    <button
                      type="button"
                      onClick={() => setInlineQuery('')}
                      className="px-2 text-slate-400"
                      aria-label="Clear search"
                    >
                      <span className="material-symbols-outlined text-[18px]">close</span>
                    </button>
                  )}
                  {voiceSupported && (
                    <button
                      type="button"
                      onClick={togglePosVoice}
                      title={voiceListening ? 'Listening... Tap to stop' : 'Bolkar dawai dhoondhein'}
                      aria-label="Voice search medicine"
                      className={`min-h-[36px] min-w-[36px] mr-1 rounded-lg flex items-center justify-center cursor-pointer transition-colors shrink-0 ${
                        voiceListening
                          ? 'bg-red-600 text-white'
                          : 'text-[#0b2e4e] hover:bg-[#dfeef7]'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[19px]">
                        {voiceListening ? 'graphic_eq' : 'mic'}
                      </span>
                    </button>
                  )}
                </div>
                {renderSearchPopover()}
              </div>

              {validCartLines.length === 0 ? (
                <div className="py-6 px-3 text-center border border-dashed border-[#9ab6c9] bg-[#f8fcff] flex flex-col items-center gap-2.5">
                  <p className="text-[13.5px] font-bold text-[#0b2e4e]">
                    No items in Sale Entry yet
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={onOpenAddMed}
                      className="min-h-[42px] px-4 py-2 rounded bg-[#047857] text-white font-mono text-[12px] font-bold cursor-pointer"
                    >
                      + Add Medicine
                    </button>
                    {onOpenQuickAdd && (
                      <button
                        type="button"
                        onClick={() => onOpenQuickAdd()}
                        className="min-h-[42px] px-3.5 py-2 rounded bg-[#dfeef7] border border-[#8fb2c9] text-[#0b2e4e] font-mono text-[12px] font-bold cursor-pointer"
                      >
                        ⚡ Quick Add
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                validCartLines.map(({ line, med, batch }, index) => {
                  const medBatches = activeBatchesByMedId.get(med.id) ?? [];
                  const metrics = computeLineMetrics(line, med, batch, billTier);
                  const expSeverity = getExpirySeverity(batch.expiryDate);
                  const isNearOrExpired =
                    expSeverity === 'expired' ||
                    expSeverity === 'critical' ||
                    expSeverity === 'warning';
                  const isLineFocused = focusedLineId === line.lineId;
                  const isJustAdded = recentlyAddedLineId === line.lineId;

                  return (
                    <div
                      key={line.lineId}
                      onFocusCapture={() => onFocusLine?.(line.lineId)}
                      onClick={() => onFocusLine?.(line.lineId)}
                      className={`p-2.5 border bg-white flex flex-col gap-2 transition-colors ${
                        isJustAdded
                          ? 'sale-row-added border-[#059669]'
                          : isLineFocused
                          ? 'border-[#1d6fd6] bg-[#f4faff]'
                          : 'border-[#9ab6c9]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono text-[11px] font-bold text-slate-400">
                              #{index + 1}
                            </span>
                            <span className="text-[14px] font-bold text-[#0b2e4e]">
                              {med.name}
                            </span>
                            {isJustAdded && (
                              <span className="inline-flex items-center gap-0.5 text-[10.5px] font-mono font-bold text-[#047857]">
                                <span className="material-symbols-outlined text-[13px]">check_circle</span>
                                Added
                              </span>
                            )}
                          </div>
                          <p className="font-mono text-[11px] text-slate-500 mt-0.5">
                            #{batch.batchNo} ·{' '}
                            <span className={isNearOrExpired ? 'text-red-600 font-bold' : ''}>
                              Exp {batch.expiry}
                            </span>{' '}
                            · MRP {formatINR(batch.mrp)}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <span className="font-mono text-[14.5px] font-extrabold text-[#0b2e4e] tabular-nums mr-1">
                            {formatINR(metrics.lineTotalInclTax)}
                          </span>
                          <button
                            type="button"
                            onClick={() => onOpenSaltAlt(med.id)}
                            aria-label={`Salt alternatives for ${med.name}`}
                            className="w-9 h-9 flex items-center justify-center rounded bg-[#dfeef7] text-[#0b2e4e]"
                          >
                            <span className="material-symbols-outlined text-[18px]">swap_horiz</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => removeRowByKeyboard(line.lineId)}
                            aria-label={`Remove ${med.name}`}
                            className="w-9 h-9 flex items-center justify-center rounded bg-slate-100 text-slate-600 hover:text-red-600"
                          >
                            <span className="material-symbols-outlined text-[18px]">delete</span>
                          </button>
                        </div>
                      </div>

                      {medBatches.length > 1 && (
                        <select
                          value={batch.id}
                          onChange={(e) => onChangeBatch(line.lineId, e.target.value)}
                          className="h-9 px-2 rounded bg-[#f8fcff] border border-[#9ab6c9] text-[#0b2e4e] font-mono text-[11.5px] font-bold"
                        >
                          {medBatches.map((b) => (
                            <option key={b.id} value={b.id}>
                              Batch #{b.batchNo} ({b.stripsInStock}S · Exp {b.expiry})
                            </option>
                          ))}
                        </select>
                      )}

                      {allowLooseTabs && med.packSize > 1 && (
                        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#f4f9fc] border border-[#cde0ec] font-mono">
                          <span className="text-[10.5px] text-slate-600 tabular-nums">
                            1 Strip = {med.packSize} {med.packUnit} · ₹{round2(metrics.tierRate / med.packSize)}/{med.packUnit}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              if (line.strips > 0) {
                                onSetLineQty(line.lineId, 0, Math.max(1, line.looseTabs));
                              } else {
                                onSetLineQty(line.lineId, 1, 0);
                              }
                            }}
                            className={`px-2.5 py-1 rounded text-[10.5px] font-bold cursor-pointer border transition-colors whitespace-nowrap ${
                              line.strips === 0
                                ? 'bg-[#047857] border-[#047857] text-white'
                                : 'bg-white border-[#9ab6c9] text-[#0b3b60] hover:bg-[#047857] hover:text-white hover:border-[#047857]'
                            }`}
                          >
                            {line.strips === 0 ? 'Loose Active · Switch Strip' : 'Sell Loose Only'}
                          </button>
                        </div>
                      )}

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono">
                        <div>
                          <span className="text-[10px] font-bold text-slate-500 block mb-0.5">
                            {allowLooseTabs && med.packSize > 1 ? 'STRIP / PACK' : `QTY (${med.packUnit})`}
                          </span>
                          <div className="flex items-center border border-[#9ab6c9] bg-white rounded overflow-hidden">
                            <button
                              type="button"
                              onClick={() => onUpdateQty(line.lineId, -1, 0)}
                              className="w-8 h-9 flex items-center justify-center font-bold text-[#0b2e4e] bg-[#dfeef7]"
                            >
                              −
                            </button>
                            <QtyNumericInput
                              inputRefCallback={registerField(`${line.lineId}:strips`)}
                              ariaLabel={`Strips for ${med.name}`}
                              value={line.strips}
                              minValue={allowLooseTabs && med.packSize > 1 ? 0 : 1}
                              onCommit={(nextVal) =>
                                onSetLineQty(line.lineId, nextVal, line.looseTabs)
                              }
                              onStep={(delta) => onUpdateQty(line.lineId, delta, 0)}
                              onEnter={() => advanceAfterKey(`${line.lineId}:strips`)}
                              onVerticalMove={(d) => moveRowVertical(line.lineId, 'strips', d)}
                              onRemoveRow={() => removeRowByKeyboard(line.lineId)}
                              className="w-full h-9 text-center font-bold text-[#0b2e4e] tabular-nums focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => onUpdateQty(line.lineId, 1, 0)}
                              className="w-8 h-9 flex items-center justify-center font-bold text-[#0b2e4e] bg-[#dfeef7]"
                            >
                              +
                            </button>
                          </div>
                        </div>

                        {allowLooseTabs && med.packSize > 1 && (
                          <div>
                            <span className="text-[10px] font-bold text-[#047857] block mb-0.5">
                              LOOSE ({med.packUnit})
                            </span>
                            <div className="flex items-center border border-[#047857]/60 bg-white rounded overflow-hidden">
                              <button
                                type="button"
                                onClick={() => onUpdateQty(line.lineId, 0, -1)}
                                className="w-8 h-9 flex items-center justify-center font-bold text-[#047857] bg-emerald-50"
                              >
                                −
                              </button>
                              <QtyNumericInput
                                inputRefCallback={registerField(`${line.lineId}:loose`)}
                                ariaLabel={`Loose ${med.packUnit} for ${med.name}`}
                                value={line.looseTabs}
                                minValue={line.strips === 0 ? 1 : 0}
                                onCommit={(nextTabs) =>
                                  onSetLineQty(line.lineId, line.strips, nextTabs)
                                }
                                onStep={(delta) => onUpdateQty(line.lineId, 0, delta)}
                                onEnter={() => advanceAfterKey(`${line.lineId}:loose`)}
                                onVerticalMove={(d) => moveRowVertical(line.lineId, 'loose', d)}
                                onRemoveRow={() => removeRowByKeyboard(line.lineId)}
                                className="w-full h-9 text-center font-bold text-[#047857] tabular-nums focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => onUpdateQty(line.lineId, 0, 1)}
                                className="w-8 h-9 flex items-center justify-center font-bold text-[#047857] bg-emerald-50"
                              >
                                +
                              </button>
                            </div>
                          </div>
                        )}

                        {showFreeColumn && onUpdateLineFree && (
                          <div>
                            <span className="text-[10px] font-bold text-[#047857] block mb-0.5">
                              FREE
                            </span>
                            <QtyNumericInput
                              inputRefCallback={registerField(`${line.lineId}:free`)}
                              ariaLabel={`Free strips for ${med.name}`}
                              value={line.freeStrips ?? 0}
                              minValue={0}
                              onCommit={(nextFree) => onUpdateLineFree(line.lineId, nextFree)}
                              onStep={(delta) =>
                                onUpdateLineFree(
                                  line.lineId,
                                  Math.max(0, (line.freeStrips ?? 0) + delta)
                                )
                              }
                              onEnter={() => advanceAfterKey(`${line.lineId}:free`)}
                              onVerticalMove={(d) => moveRowVertical(line.lineId, 'free', d)}
                              onRemoveRow={() => removeRowByKeyboard(line.lineId)}
                              className="w-full h-9 px-2 text-center font-bold text-[#047857] bg-white border border-[#9ab6c9] rounded tabular-nums"
                            />
                          </div>
                        )}

                        <div>
                          <span className="text-[10px] font-bold text-slate-500 block mb-0.5">
                            RATE (₹)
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
                          <span className="text-[10px] font-bold text-slate-500 block mb-0.5">
                            DIS% / ₹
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
                  );
                })
              )}
            </div>
          )}

          {/* Bio-equivalent Generic Substitute Banner (if applicable) */}
          {showGenericSwap && suggestedSwap && billTier === 'retail' && (
            <div className="shrink-0 bg-amber-50 border-y border-amber-300 px-3 py-1.5 flex items-center justify-between gap-2 font-mono text-[11px]">
              <span className="text-amber-950 truncate">
                Generic Substitute: <strong>{suggestedSwap.toMed.name}</strong> saves patient{' '}
                <strong>{formatINR(suggestedSwap.totalSavings)}</strong>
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
                className="px-2.5 py-0.5 rounded bg-white border border-amber-400 text-[#0b2e4e] font-bold hover:bg-[#0b2e4e] hover:text-white cursor-pointer shrink-0"
              >
                Switch
              </button>
            </div>
          )}

          {/* Live Drug Safety (Duplicate Salt / Interaction) & Below-Cost Loss Warning */}
          {(cartSafetyAlerts.some((a) => a.kind !== 'schedule-h1') ||
            lossMarginLines.length > 0) && (
            <div className="shrink-0 bg-[#FEF3C7] border-t border-[#F59E0B]/60 px-3 py-1.5 flex flex-col gap-1 font-mono text-[11px] text-[#78350F]">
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
                    <span className="shrink-0">{al.severity === 'high' ? '⚠' : '•'}</span>
                    <span>
                      <strong>{al.title}:</strong> {al.detail}
                    </span>
                  </div>
                ))}
              {lossMarginLines.length > 0 && (
                <div className="flex items-start gap-1.5 leading-tight text-[#93000A] font-bold">
                  <span className="shrink-0">₹</span>
                  <span>
                    Low/Loss Margin on {lossMarginLines.map((l) => l.med.name).slice(0, 2).join(', ')}
                    {lossMarginLines.length > 2 ? ` +${lossMarginLines.length - 2}` : ''} — rate/discount check karein.
                  </span>
                </div>
              )}
            </div>
          )}

          {/* 4. MARG BOTTOM 3-BOX INSPECTOR + TENDER + FINANCIAL TOTALS */}
          <section
            ref={checkoutSectionRef}
            aria-label="Marg Sale Summary and Tender"
            className={`shrink-0 bg-[#dfeef7] border-t border-[#587c82] grid font-mono text-[12px] ${
              isDesktop ? 'grid-cols-1 lg:grid-cols-12' : 'grid-cols-1'
            }`}
          >
            {/* LEFT PANEL (5 cols): Item / MRP / Stock / Batch Inspector */}
            <div className={`${isDesktop ? 'lg:col-span-5 lg:border-r lg:border-b-0' : ''} p-3 border-b border-[#587c82] flex flex-col justify-between gap-1.5`}>
              <div className="grid grid-cols-[72px_1fr] gap-y-1 gap-x-2 items-baseline">
                <span className="text-[#0b2e4e] font-bold">Item   :</span>
                <span className="font-sans text-[13px] font-bold text-[#0b2e4e] truncate">
                  {inspectedEntry
                    ? `${inspectedEntry.med.name} (${inspectedEntry.med.salt})`
                    : '—'}
                </span>

                <span className="text-[#0b2e4e] font-bold">MRP    :</span>
                <div className="flex items-center justify-between gap-4 tabular-nums">
                  <span className="font-bold text-slate-900">
                    {inspectedEntry ? formatINR(inspectedEntry.batch.mrp) : '—'}
                  </span>
                  <span className="text-slate-600">
                    PTR :{' '}
                    <strong className="text-[#0b2e4e]">
                      {inspectedEntry ? formatINR(inspectedEntry.batch.ptr) : '—'}
                    </strong>
                  </span>
                </div>

                <span className="text-[#0b2e4e] font-bold">Batch  :</span>
                <div className="flex items-center justify-between gap-4 tabular-nums">
                  <span className="font-semibold text-slate-900">
                    {inspectedEntry ? `#${inspectedEntry.batch.batchNo}` : '—'}
                  </span>
                  <span className="text-slate-600">
                    Stock:{' '}
                    <strong className="text-[#047857]">
                      {inspectedEntry
                        ? `${inspectedEntry.batch.stripsInStock}S${
                            inspectedEntry.batch.looseTabsInStock > 0
                              ? `+${inspectedEntry.batch.looseTabsInStock}T`
                              : ''
                          }`
                        : '—'}
                    </strong>
                  </span>
                </div>

                <span className="text-[#0b2e4e] font-bold">Exp    :</span>
                <div className="flex items-center justify-between gap-4 tabular-nums">
                  <span className="text-slate-900">
                    {inspectedEntry ? inspectedEntry.batch.expiry : '—'}
                  </span>
                  <span className="text-slate-600">
                    Rack:{' '}
                    <strong className="text-[#0b2e4e]">
                      {inspectedEntry ? inspectedEntry.med.rack : '—'}
                    </strong>
                  </span>
                </div>
              </div>

              <div className="pt-1 border-t border-[#b8cedc] flex items-center justify-between text-[10.5px] text-slate-600">
                <span>Items: {validCartLines.length} · Qty: {summary.totalStrips}S</span>
                {isDesktop && (
                  <span className="hidden xl:inline">F2 Catalog · F4 Salt Alt · F9 Disc · F10 Save</span>
                )}
              </div>
            </div>

            {/* MIDDLE PANEL (3 cols): Payment / Tender Channel & Cash Given */}
            <div className={`${isDesktop ? 'lg:col-span-3 lg:border-r lg:border-b-0' : ''} p-3 border-b border-[#587c82] flex flex-col justify-between gap-2`}>
              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] font-bold text-[#0b2e4e] uppercase tracking-wide">
                  Payment Mode
                </span>
                <div className="grid grid-cols-3 border border-[#8fb2c9] bg-white rounded overflow-hidden">
                  {[
                    { id: 'cash' as TenderChannel, label: 'Cash' },
                    { id: 'upi' as TenderChannel, label: 'UPI/QR' },
                    { id: 'khata' as TenderChannel, label: 'Khata' },
                  ].map((ch) => {
                    const active = tenderChannel === ch.id;
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => onSetTenderChannel(ch.id)}
                        className={`min-h-[34px] lg:min-h-0 lg:h-7 px-1.5 text-[11px] font-bold cursor-pointer transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-[#0b2e4e] text-white'
                            : 'text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {ch.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {tenderChannel === 'cash' ? (
                (() => {
                  const tenderedNum = parseFloat(cashTendered) || 0;
                  const diff = round2(tenderedNum - summary.netPayable);
                  return (
                    <div className="flex flex-col gap-1.5 tabular-nums text-[11px]">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="font-bold text-[#0b2e4e]">Cash :</span>
                        <input
                          ref={registerField('bill:cashGiven')}
                          type="text"
                          inputMode="decimal"
                          aria-label="Cash received from customer"
                          placeholder={String(summary.netPayable)}
                          value={cashTendered}
                          onFocus={(e) => e.target.select()}
                          onKeyDown={(e) => {
                            if (e.key.toLowerCase() === 'e') {
                              e.preventDefault();
                              setCashTendered(String(summary.netPayable));
                            } else if (e.key === 'Enter') {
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
                          className="w-24 h-7 px-1.5 bg-white border border-[#8fb2c9] text-right font-bold text-[#0b2e4e] focus:border-[#1d6fd6] focus:outline-none"
                        />
                      </div>
                      <div className="flex items-center gap-1 flex-wrap">
                        <button
                          type="button"
                          tabIndex={-1}
                          onClick={() => setCashTendered(String(summary.netPayable))}
                          className="px-1.5 py-0.5 bg-white hover:bg-[#0b2e4e] hover:text-white border border-[#9ab6c9] text-[10px] font-bold text-[#0b2e4e] cursor-pointer"
                        >
                          Exact
                        </button>
                        {[100, 200, 500].map((note) => (
                          <button
                            key={note}
                            type="button"
                            tabIndex={-1}
                            onClick={() => setCashTendered(String(note))}
                            className="px-1.5 py-0.5 bg-white hover:bg-[#0b2e4e] hover:text-white border border-[#9ab6c9] text-[10px] font-semibold text-slate-700 cursor-pointer"
                          >
                            ₹{note}
                          </button>
                        ))}
                      </div>
                      {validCartLines.length > 0 && tenderedNum > 0 && (
                        <div
                          className={`flex items-center justify-between px-2 py-0.5 font-bold ${
                            diff >= 0
                              ? 'bg-emerald-100 text-[#047857]'
                              : 'bg-red-100 text-red-700'
                          }`}
                        >
                          <span>{diff >= 0 ? 'Return :' : 'Due :'}</span>
                          <span>{formatINR(Math.abs(diff))}</span>
                        </div>
                      )}
                    </div>
                  );
                })()
              ) : (
                <div className="text-[11px] text-slate-600 py-1">
                  {tenderChannel === 'upi'
                    ? isDesktop
                      ? 'Dynamic UPI QR opens on Save [F10].'
                      : 'UPI QR opens when you tap Save & Print.'
                    : `Khata Ledger · ${partyTitle}`}
                </div>
              )}

              {creditExceeded && (
                <div className="p-1.5 bg-red-100 border border-red-300 text-red-800 text-[10.5px] font-bold">
                  Credit limit exceeded ({formatINR(customer.creditLimit, false)})
                  {appSettings.sales.enforceCreditLimit ? ' — Save blocked.' : ''}
                </div>
              )}
            </div>

            {/* RIGHT PANEL (4 cols): Classic Marg Financial Totals */}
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
                <div className={`${isDesktop ? 'lg:col-span-4' : ''} p-3 flex flex-col justify-between gap-1.5 tabular-nums`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#0b2e4e] font-bold">VALUE OF GOODS :</span>
                    <span className="font-bold text-slate-900">
                      {formatINR(summary.subtotalMrp)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[#0b2e4e] font-bold">DISCOUNT :</span>
                      <div className="inline-flex border border-[#8fb2c9] bg-white rounded-xs overflow-hidden">
                        {(['pct', 'amt'] as const).map((m) => (
                          <button
                            key={m}
                            type="button"
                            tabIndex={-1}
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
                            className={`px-1.5 py-0.5 text-[10px] font-bold cursor-pointer ${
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
                        aria-label="Bill discount value"
                        value={billDiscount.value === 0 ? '' : String(billDiscount.value)}
                        placeholder="0"
                        onFocus={(e) => e.target.select()}
                        onKeyDown={(e) => {
                          if (e.key === '%' || e.key.toLowerCase() === 'p') {
                            e.preventDefault();
                            if (billDiscount.mode !== 'pct') {
                              onSetBillDiscount({ mode: 'pct', value: billDiscPctEquiv });
                            }
                          } else if (e.key === '₹' || e.key.toLowerCase() === 'r') {
                            e.preventDefault();
                            if (billDiscount.mode !== 'amt') {
                              onSetBillDiscount({ mode: 'amt', value: summary.billDiscountAmount });
                            }
                          } else if (e.key === 'Enter') {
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
                        className="w-12 h-6 px-1 bg-white border border-[#8fb2c9] text-right font-bold text-[#047857] focus:border-[#1d6fd6] focus:outline-none"
                      />
                    </div>
                    <span className="font-bold text-[#047857]">
                      - {formatINR(round2(summary.itemDiscountTotal + summary.billDiscountAmount))}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#0b2e4e] font-bold">
                      GST ({gstHalfRateLabel}×2) :
                    </span>
                    <span className="text-slate-800 font-semibold">
                      {formatINR(round2(summary.cgstTotal + summary.sgstTotal))}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                    <span>ROUND OFF :</span>
                    <span>
                      {summary.roundOff >= 0 ? '+' : ''}
                      {formatINR(summary.roundOff)}
                    </span>
                  </div>

                  <div className="pt-1.5 mt-0.5 border-t border-[#6f94aa] flex items-center justify-between gap-2">
                    <span className="text-[13px] font-extrabold text-[#0b2e4e]">
                      NET AMOUNT :
                    </span>
                    <span
                      key={netAmountBumpTick}
                      className={`text-[20px] font-extrabold text-[#0b2e4e] tracking-tight inline-block ${
                        netAmountBumpTick > 0 ? 'sale-amount-bump' : ''
                      }`}
                    >
                      {formatINR(summary.netPayable)}
                    </span>
                  </div>
                </div>
              );
            })()}
          </section>

          {/* 5. BOTTOM COMMAND TOOLBAR */}
          {isDesktop ? (
            <div className="shrink-0 bg-[#294d50] text-white px-3 py-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={onOpenAddMed}
                  className="px-2.5 py-1 rounded bg-white/12 hover:bg-white/20 text-white font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <span className="material-symbols-outlined text-[15px]">add_box</span>
                  <span>Add [F2]</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const focusedLine = validCartLines.find((c) => c.line.lineId === focusedLineId);
                    onOpenSaltAlt(
                      focusedLine?.line.medicineId ?? validCartLines[0]?.line.medicineId
                    );
                  }}
                  className="px-2.5 py-1 rounded bg-white/12 hover:bg-white/20 text-white font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <span className="material-symbols-outlined text-[15px]">swap_horiz</span>
                  <span>Salt Alt [F4]</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenEditDoctorPatient}
                  className="px-2.5 py-1 rounded bg-white/12 hover:bg-white/20 text-white font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <span className="material-symbols-outlined text-[15px]">person_search</span>
                  <span>Party [F7]</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenHeldBills}
                  className="px-2.5 py-1 rounded bg-white/12 hover:bg-white/20 text-white font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <span className="material-symbols-outlined text-[15px]">folder_open</span>
                  <span>Held ({heldBillsCount})</span>
                </button>
              </div>

              <div className="flex items-center gap-1.5 flex-wrap ml-auto">
                <button
                  type="button"
                  disabled={validCartLines.length === 0}
                  onClick={onHoldBill}
                  className="px-2.5 py-1 rounded bg-white/12 hover:bg-white/20 disabled:opacity-40 text-white font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <span className="material-symbols-outlined text-[15px]">pause_circle</span>
                  <span>Hold [F6]</span>
                </button>
                <button
                  type="button"
                  disabled={validCartLines.length === 0}
                  onClick={onDiscardBill}
                  className="px-2.5 py-1 rounded bg-white/12 hover:bg-red-600/90 disabled:opacity-40 text-white font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <span className="material-symbols-outlined text-[15px]">delete</span>
                  <span>Clear</span>
                </button>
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
                    className="py-1.5 px-3.5 rounded bg-[#006763] hover:bg-[#004d4a] active:scale-[0.97] transition-all text-white font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-xs"
                  >
                    <span className="material-symbols-outlined text-[17px]">chat</span>
                    <span className="tabular-nums">
                      Save &amp; WhatsApp ({liveWaPayload.displayPhone})
                    </span>
                  </a>
                )}
                <button
                  ref={registerField('bill:saveBtn')}
                  type="button"
                  disabled={validCartLines.length === 0}
                  onPointerDown={unlockAudioContext}
                  onClick={onSaveAndPrint}
                  className="py-1.5 px-4 rounded bg-[#059669] hover:bg-[#047857] active:scale-[0.97] transition-all disabled:opacity-45 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-xs"
                >
                  <span className="material-symbols-outlined text-[18px]">task_alt</span>
                  <span>
                    Save Sale &amp; Bill
                    {validCartLines.length > 0 ? ` · ${formatINR(summary.netPayable)}` : ''} [F10]
                  </span>
                </button>
              </div>
            </div>
          ) : (
            <div className="bg-slate-50 border-t border-slate-200 p-3 flex flex-col gap-2.5">
              <div className="grid grid-cols-3 gap-1.5 text-[11.5px] font-bold">
                <button
                  type="button"
                  onClick={onOpenAddMed}
                  className="min-h-[40px] px-2 rounded-xl bg-white border border-slate-300 text-[#0b3b60] inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">add_box</span>
                  <span>Add Med</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const focusedLine = validCartLines.find((c) => c.line.lineId === focusedLineId);
                    onOpenSaltAlt(
                      focusedLine?.line.medicineId ?? validCartLines[0]?.line.medicineId
                    );
                  }}
                  className="min-h-[40px] px-2 rounded-xl bg-white border border-slate-300 text-[#0b3b60] inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">swap_horiz</span>
                  <span>Salt Alt</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenEditDoctorPatient}
                  className="min-h-[40px] px-2 rounded-xl bg-white border border-slate-300 text-[#0b3b60] inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">person_search</span>
                  <span>Party</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenHeldBills}
                  className="min-h-[40px] px-2 rounded-xl bg-white border border-slate-300 text-slate-700 inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">folder_open</span>
                  <span>Held ({heldBillsCount})</span>
                </button>
                <button
                  type="button"
                  disabled={validCartLines.length === 0}
                  onClick={onHoldBill}
                  className="min-h-[40px] px-2 rounded-xl bg-white border border-slate-300 text-slate-700 disabled:opacity-40 inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">pause_circle</span>
                  <span>Hold Bill</span>
                </button>
                <button
                  type="button"
                  disabled={validCartLines.length === 0}
                  onClick={onDiscardBill}
                  className="min-h-[40px] px-2 rounded-xl bg-white border border-red-200 text-red-700 disabled:opacity-40 inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">delete</span>
                  <span>Clear</span>
                </button>
              </div>
              <div className="flex flex-col gap-2">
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
                    className="w-full min-h-[46px] py-2.5 px-4 rounded-xl bg-[#006763] hover:bg-[#004d4a] active:scale-[0.98] transition-all text-white font-bold text-[14px] inline-flex items-center justify-center gap-2 cursor-pointer shadow-sm whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined text-[19px]">chat</span>
                    <span className="tabular-nums">
                      Save &amp; Send WhatsApp · {liveWaPayload.displayPhone}
                    </span>
                  </a>
                )}
                <button
                  ref={registerField('bill:saveBtn')}
                  type="button"
                  disabled={validCartLines.length === 0}
                  onPointerDown={unlockAudioContext}
                  onClick={onSaveAndPrint}
                  className="w-full min-h-[48px] py-2.5 px-5 rounded-xl bg-[#047857] hover:bg-[#065f46] active:scale-[0.98] transition-all disabled:opacity-45 text-white font-bold text-[14.5px] inline-flex items-center justify-center gap-2 cursor-pointer shadow-md shadow-emerald-950/15"
                >
                  <span className="material-symbols-outlined text-[20px]">task_alt</span>
                  <span>
                    {validCartLines.length > 0
                      ? `Complete Sale & View Bill · ${formatINR(summary.netPayable)}`
                      : 'Complete Sale & View Bill'}
                  </span>
                </button>
              </div>
            </div>
          )}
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
