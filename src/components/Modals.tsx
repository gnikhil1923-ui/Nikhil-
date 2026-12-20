import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AppSettings,
  BillTier,
  CartLineItem,
  Customer,
  Doctor,
  HeldBill,
  InvoiceRecord,
  Medicine,
  MedicineBatch,
  PrintFormatOption,
} from '../types/pharmacy';
import { formatINR, getBatchTierRate, getDaysToExpiry, getEffectiveQty, round2 } from '../utils/billing';
import { DEFAULT_APP_SETTINGS } from '../utils/settings';
import { lookupBatchMatches, parseGs1PharmaBarcode } from '../utils/batchMemory';
import { prepareRawImageForCropper, rotateImageUrl90 } from '../utils/documentScanner';
import {
  findInstantMedicineMatch,
  findSameSaltMasterBrands,
  MasterSearchMatch,
  normalizeSaltCompareKey,
  searchMedicineMaster,
} from '../data/indianMedicineMaster';
import {
  buildSaltGroupKey,
  lookupMedicineMasterApi,
  scanMedicineStripApi,
  StripScanApiResult,
} from '../utils/saltLookup';
import {
  buildWhatsAppInvoicePayload,
  extractIndianMobile10,
  formatDoseLabel,
} from '../utils/whatsappInvoice';
import { PosQuickAddSeed } from './PosQuickAddModal';

/* 1. Add Medicine Modal (F2) */
interface AddMedicineModalProps {
  isOpen: boolean;
  onClose: () => void;
  medicines: Medicine[];
  batches: MedicineBatch[];
  billTier: BillTier;
  initialQuery?: string;
  defaultSearchMode?: 'medicine' | 'salt';
  blockExpiredBatchSale?: boolean;
  onAddToCart: (medicineId: string, batchId: string, strips?: number) => void;
  onOpenQuickAdd?: (seed?: PosQuickAddSeed) => void;
  isMobileApp?: boolean;
}

const SCHEDULE_OPTIONS = ['ALL', 'OTC', 'H', 'H1', 'X'] as const;

export const AddMedicineModal: React.FC<AddMedicineModalProps> = ({
  isOpen,
  onClose,
  medicines,
  batches,
  billTier,
  initialQuery = '',
  defaultSearchMode = 'medicine',
  blockExpiredBatchSale = true,
  onAddToCart,
  onOpenQuickAdd,
  isMobileApp = false,
}) => {
  const [query, setQuery] = useState('');
  const [searchMode, setSearchMode] = useState<'medicine' | 'salt'>(defaultSearchMode);
  const [scheduleFilter, setScheduleFilter] = useState<'ALL' | 'OTC' | 'H' | 'H1' | 'X'>('ALL');
  const [activeIndex, setActiveIndex] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const getPrimaryBatch = (medId: string, batchQuery?: string) => {
    const valid = batches.filter(
      (b) =>
        b.medicineId === medId &&
        b.stripsInStock > 0 &&
        b.status !== 'returned' &&
        b.status !== 'quarantined' &&
        (!blockExpiredBatchSale || getDaysToExpiry(b.expiryDate) > 0)
    );
    const q = (batchQuery ?? '').trim().toLowerCase();
    if (q && searchMode === 'medicine') {
      const exactBatch = valid.find((b) => b.batchNo.toLowerCase().includes(q));
      if (exactBatch) return exactBatch;
    }
    return valid[0];
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const batchMedIds = new Set<string>();
    if (q && searchMode === 'medicine') {
      for (const b of batches) {
        if (b.batchNo.toLowerCase().includes(q)) {
          batchMedIds.add(b.medicineId);
        }
      }
    }
    return medicines
      .filter((m) => scheduleFilter === 'ALL' || m.schedule === scheduleFilter)
      .filter((m) => {
        if (!q) return true;
        if (searchMode === 'salt') {
          return (
            m.salt.toLowerCase().includes(q) ||
            m.saltGroupKey.toLowerCase().includes(q)
          );
        }
        return (
          m.name.toLowerCase().includes(q) ||
          m.rack.toLowerCase().includes(q) ||
          m.barcode.includes(q) ||
          m.manufacturer.toLowerCase().includes(q) ||
          batchMedIds.has(m.id)
        );
      });
  }, [medicines, batches, query, searchMode, scheduleFilter]);

  useEffect(() => {
    if (!isOpen) return;
    setScheduleFilter('ALL');
    setSearchMode(defaultSearchMode);
    setQuery(initialQuery);
    setActiveIndex(0);
    const raf = window.requestAnimationFrame(() => {
      const inp = searchInputRef.current;
      if (inp) {
        inp.focus();
        const len = inp.value.length;
        inp.setSelectionRange(len, len);
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isOpen, initialQuery]);

  // Keep activeIndex pointing to a valid (prefer in-stock) row when filter changes
  useEffect(() => {
    if (filtered.length === 0) {
      setActiveIndex(0);
      return;
    }
    const firstInStockIdx = filtered.findIndex((m) => Boolean(getPrimaryBatch(m.id, query)));
    setActiveIndex(firstInStockIdx >= 0 ? firstInStockIdx : 0);
  }, [query, scheduleFilter, filtered.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // Scroll highlighted row into view
  useEffect(() => {
    if (!isOpen) return;
    const activeMed = filtered[activeIndex];
    if (!activeMed) return;
    const node = rowRefs.current.get(activeMed.id);
    node?.scrollIntoView({ block: 'nearest' });
  }, [isOpen, activeIndex, filtered]);

  if (!isOpen) return null;

  const commitSelectedMed = (med: Medicine | undefined, keepOpen: boolean) => {
    if (!med) return;
    const primaryBatch = getPrimaryBatch(med.id, query);
    if (!primaryBatch) return;
    onAddToCart(med.id, primaryBatch.id, 1);
    if (keepOpen) {
      setQuery('');
      searchInputRef.current?.focus();
    } else {
      onClose();
    }
  };

  const handleModalKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filtered.length > 0) {
        setActiveIndex((prev) => Math.min(filtered.length - 1, prev + 1));
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filtered.length > 0) {
        setActiveIndex((prev) => Math.max(0, prev - 1));
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filtered[activeIndex];
      if (target && getPrimaryBatch(target.id)) {
        commitSelectedMed(target, e.shiftKey || e.ctrlKey);
      } else {
        const fallback = filtered.find((m) => Boolean(getPrimaryBatch(m.id)));
        if (fallback) {
          commitSelectedMed(fallback, e.shiftKey || e.ctrlKey);
        } else if (onOpenQuickAdd) {
          if (target) {
            onOpenQuickAdd({ existingMedicine: target });
          } else if (query.trim()) {
            onOpenQuickAdd({ initialName: query.trim() });
          }
        }
      }
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const idx = SCHEDULE_OPTIONS.indexOf(scheduleFilter);
      const nextIdx = e.shiftKey
        ? (idx - 1 + SCHEDULE_OPTIONS.length) % SCHEDULE_OPTIONS.length
        : (idx + 1) % SCHEDULE_OPTIONS.length;
      setScheduleFilter(SCHEDULE_OPTIONS[nextIdx]);
      searchInputRef.current?.focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (query.trim().length > 0 && !e.shiftKey) {
        setQuery('');
        searchInputRef.current?.focus();
      } else {
        onClose();
      }
    }
  };

  return (
    <div
      onKeyDown={handleModalKeyDown}
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-primary/45 md:backdrop-blur-xs p-0 md:p-4"
    >
      <div className="w-full md:max-w-2xl bg-surface-container-lowest rounded-t-2xl md:rounded-xl border border-outline-variant/60 shadow-xl flex flex-col max-h-[88vh]">
        <div className="px-4 py-3 border-b border-outline-variant/40 flex items-center justify-between bg-primary text-on-primary rounded-t-2xl md:rounded-t-xl">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Back"
              className="min-h-[40px] md:h-8 px-2.5 rounded-lg bg-primary-container/60 hover:bg-primary-container font-mono text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
            >
              <span className="material-symbols-outlined text-[16px]">arrow_back</span>
              <span>Back</span>
            </button>
            <span className="material-symbols-outlined text-[20px] hidden sm:inline">add_circle</span>
            <h2 className="text-[15px] sm:text-[16px] font-bold truncate">
              Add Medicine ({billTier === 'doctor' ? 'Wholesale' : 'Retail'}){' '}
              {!isMobileApp && <span className="hidden md:inline">[F2]</span>}
            </h2>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenQuickAdd && (
              <button
                type="button"
                onClick={() =>
                  onOpenQuickAdd({ initialName: query.trim() || undefined })
                }
                className="min-h-[36px] px-2.5 rounded-lg bg-emerald-400/20 hover:bg-emerald-400/30 border border-emerald-200/40 text-white font-mono text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-[15px]">bolt</span>
                <span>Instant Add &amp; Sell</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Add Medicine"
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg hover:bg-primary-container cursor-pointer shrink-0"
            >
              <span className="material-symbols-outlined text-[20px]">close</span>
            </button>
          </div>
        </div>

        <div className="p-3 border-b border-outline-variant/40 bg-surface-container-low flex flex-col gap-2">
          <div className="flex items-center gap-1.5">
            <div
              role="group"
              aria-label="Catalog search mode"
              className="inline-flex p-0.5 rounded-lg bg-surface-container border border-outline-variant/60 shrink-0"
            >
              <button
                type="button"
                tabIndex={-1}
                onClick={() => {
                  setSearchMode('medicine');
                  searchInputRef.current?.focus();
                }}
                className={`h-9 md:h-8 px-2.5 rounded-md font-mono text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                  searchMode === 'medicine'
                    ? 'bg-primary text-on-primary shadow-2xs'
                    : 'text-on-surface-variant hover:text-primary'
                }`}
              >
                <span className="material-symbols-outlined text-[14px]">medication</span>
                <span>Medicine</span>
              </button>
              <button
                type="button"
                tabIndex={-1}
                onClick={() => {
                  setSearchMode('salt');
                  searchInputRef.current?.focus();
                }}
                className={`h-9 md:h-8 px-2.5 rounded-md font-mono text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                  searchMode === 'salt'
                    ? 'bg-secondary text-on-secondary shadow-2xs'
                    : 'text-on-surface-variant hover:text-secondary'
                }`}
              >
                <span className="material-symbols-outlined text-[14px]">science</span>
                <span>Salt</span>
              </button>
            </div>
            <div className="relative flex-1 min-w-0">
              <span className="material-symbols-outlined text-[18px] text-outline absolute left-3 top-1/2 -translate-y-1/2">
                search
              </span>
              <input
                ref={searchInputRef}
                type="text"
                autoFocus
                value={query}
                onChange={(e) => {
                  const raw = e.target.value;
                  const parsedGs1 = parseGs1PharmaBarcode(raw);
                  setQuery(parsedGs1?.batchNo ? parsedGs1.batchNo : raw);
                }}
                placeholder={
                  searchMode === 'salt'
                    ? 'Search active Salt / Formula (e.g. Paracetamol, Cefixime)...'
                    : 'Search Medicine, Batch #, Rack, or Barcode...'
                }
                className={`w-full h-11 md:h-10 pl-9 pr-14 rounded-lg bg-surface-container-lowest border text-[13px] text-on-surface focus:outline-none ${
                  searchMode === 'salt'
                    ? 'border-secondary/60 focus:border-secondary'
                    : 'border-outline-variant focus:border-primary'
                }`}
              />
              {query && (
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => {
                    setQuery('');
                    searchInputRef.current?.focus();
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[32px] px-2 py-0.5 rounded bg-surface-container text-[11px] font-mono text-on-surface-variant cursor-pointer"
                >
                  <span className={isMobileApp ? '' : 'md:hidden'}>Clear</span>
                  {!isMobileApp && <span className="hidden md:inline">Esc</span>}
                </button>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {SCHEDULE_OPTIONS.map((sch) => (
              <button
                key={sch}
                type="button"
                tabIndex={-1}
                onClick={() => {
                  setScheduleFilter(sch);
                  searchInputRef.current?.focus();
                }}
                className={`min-h-[36px] md:min-h-0 px-3 py-1 rounded text-[11px] font-mono font-semibold whitespace-nowrap cursor-pointer ${
                  scheduleFilter === sch
                    ? 'bg-primary text-on-primary'
                    : 'bg-surface-container text-on-surface-variant hover:text-primary'
                }`}
              >
                {sch === 'ALL' ? 'All Schedules' : `Sch ${sch}`}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-outline-variant/30">
          {filtered.length === 0 ? (
            <div className="p-8 text-center text-on-surface-variant text-[13px] space-y-3">
              <p>No matching medicines found for &quot;{query}&quot;.</p>
              {onOpenQuickAdd && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenQuickAdd({ initialName: query.trim() || undefined })
                  }
                  className="h-10 px-4 rounded-lg bg-[#006b53] hover:bg-[#005844] text-white font-mono text-[12px] font-bold inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[17px]">bolt</span>
                  <span>
                    Instant Add &ldquo;{query.trim() || 'New Item'}&rdquo; to Stock &amp; Bill
                  </span>
                </button>
              )}
            </div>
          ) : (
            filtered.map((med, idx) => {
              const primaryBatch = getPrimaryBatch(med.id, query);
              const isRowActive = idx === activeIndex;
              return (
                <div
                  key={med.id}
                  ref={(el) => {
                    if (el) rowRefs.current.set(med.id, el);
                    else rowRefs.current.delete(med.id);
                  }}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => {
                    setActiveIndex(idx);
                    if (primaryBatch) {
                      commitSelectedMed(med, false);
                    } else if (onOpenQuickAdd) {
                      onOpenQuickAdd({ existingMedicine: med });
                    }
                  }}
                  className={`p-3 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2 cursor-pointer ${
                    isRowActive
                      ? 'bg-primary-fixed/35 ring-2 ring-inset ring-primary/60'
                      : 'hover:bg-surface-container-low'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-[14px] text-on-surface">{med.name}</span>
                      <span className="font-mono text-[11px] text-on-surface-variant">({med.manufacturer})</span>
                      <span
                        className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-bold ${
                          med.schedule === 'X' || med.schedule === 'H1'
                            ? 'bg-error-container text-on-error-container'
                            : 'bg-surface-container text-on-surface-variant'
                        }`}
                      >
                        Sch {med.schedule}
                      </span>
                      <span className="font-mono text-[10px] text-primary-container font-semibold">
                        Rack {med.rack}
                      </span>
                    </div>
                    <p
                      className={`text-[12px] truncate mt-0.5 ${
                        searchMode === 'salt'
                          ? 'text-secondary font-bold'
                          : 'text-on-surface-variant'
                      }`}
                    >
                      Salt: {med.salt} · Pack: {med.packSize} {med.packUnit} · GST {med.gstPct}%
                    </p>
                    {primaryBatch ? (
                      <div className="flex items-center gap-3 mt-1 font-mono text-[11px] tabular-nums flex-wrap">
                        <span className="text-on-surface-variant">
                          Batch <strong className="text-on-surface">#{primaryBatch.batchNo}</strong>
                        </span>
                        <span className="text-primary font-semibold">Exp {primaryBatch.expiry}</span>
                        <span className="text-on-surface-variant">PTR {formatINR(primaryBatch.ptr)}</span>
                        <span className="text-secondary font-semibold">
                          Stock: {primaryBatch.stripsInStock} Str
                        </span>
                      </div>
                    ) : (
                      <span className="text-[11px] font-mono text-error font-semibold">Out of stock</span>
                    )}
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                    {primaryBatch && (
                      <div className="text-right font-mono tabular-nums">
                        <div className="text-[13px] font-bold text-primary">
                          {formatINR(
                            billTier === 'retail'
                              ? primaryBatch.baseRate * (1 - primaryBatch.defaultDiscPct / 100)
                              : getBatchTierRate(primaryBatch, billTier)
                          )}
                        </div>
                        <div className="text-[10px] text-secondary">
                          {billTier === 'doctor'
                            ? 'Wholesale Rate (Incl. GST)'
                            : `MRP ${formatINR(primaryBatch.mrp)} · Incl. GST`}
                        </div>
                      </div>
                    )}
                    {primaryBatch ? (
                      <button
                        type="button"
                        tabIndex={-1}
                        onClick={(e) => {
                          e.stopPropagation();
                          commitSelectedMed(med, false);
                        }}
                        className="min-h-[40px] px-3.5 py-2 rounded-lg bg-secondary text-on-secondary font-mono text-[12px] font-bold hover:opacity-95 active:scale-95 transition-transform cursor-pointer whitespace-nowrap"
                      >
                        {isRowActive ? '↵ Add Strip' : '+ Add Strip'}
                      </button>
                    ) : onOpenQuickAdd ? (
                      <button
                        type="button"
                        tabIndex={-1}
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenQuickAdd({ existingMedicine: med });
                        }}
                        className="min-h-[40px] px-3.5 py-2 rounded-lg bg-amber-100 hover:bg-amber-200 border border-amber-300 text-amber-900 font-mono text-[12px] font-bold inline-flex items-center gap-1 active:scale-95 transition-transform cursor-pointer whitespace-nowrap"
                      >
                        <span className="material-symbols-outlined text-[15px]">bolt</span>
                        <span>+ Stock &amp; Sell</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        tabIndex={-1}
                        disabled
                        className="min-h-[40px] px-3.5 py-2 rounded-lg bg-secondary text-on-secondary font-mono text-[12px] font-bold opacity-40 whitespace-nowrap"
                      >
                        + Add Strip
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {!isMobileApp && (
          <div className="hidden md:flex px-3 py-2 border-t border-outline-variant/40 bg-surface-container-low font-mono text-[10.5px] text-on-surface-variant flex-wrap items-center justify-between gap-2 rounded-b-xl">
            <span>↑↓ Select · Enter Add &amp; Close · Shift+Enter Add More</span>
            <span>Tab Schedule · Esc Clear/Close</span>
          </div>
        )}
      </div>
    </div>
  );
};

/* 2. Instant Medicine Composition & Salt Alternate Finder (F4) */
interface SaltAlternateModalProps {
  isOpen: boolean;
  onClose: () => void;
  medicines: Medicine[];
  batches: MedicineBatch[];
  cart: CartLineItem[];
  focusedMedicineId: string | null;
  onSwapOrAdd: (fromMedicineId: string | null, toMedicineId: string, toBatchId: string) => void;
  isMobileApp?: boolean;
}

interface InspectedCompositionItem {
  name: string;
  salt: string;
  manufacturer: string;
  packSize: number;
  packUnit: string;
  hsn: string;
  gstPct: 0 | 5 | 12 | 18;
  approxMrp?: number;
  source: 'store' | 'learned' | 'imported' | 'master' | 'online';
  storeMedicine?: Medicine;
}

export const SaltAlternateModal: React.FC<SaltAlternateModalProps> = ({
  isOpen,
  onClose,
  medicines,
  batches,
  cart,
  focusedMedicineId,
  onSwapOrAdd,
  isMobileApp = false,
}) => {
  const initialMedId = focusedMedicineId ?? cart[0]?.medicineId ?? medicines[0]?.id ?? '';
  const [selectedMedId, setSelectedMedId] = useState<string>(initialMedId);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedMaster, setSelectedMaster] = useState<InspectedCompositionItem | null>(null);
  const [onlineLoading, setOnlineLoading] = useState(false);
  const [onlineError, setOnlineError] = useState<string | null>(null);
  const [copiedSalt, setCopiedSalt] = useState(false);
  const [activeEqIdx, setActiveEqIdx] = useState(0);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      const nextId = focusedMedicineId ?? cart[0]?.medicineId ?? medicines[0]?.id ?? '';
      setSelectedMedId(nextId);
      setSearchQuery('');
      setSelectedMaster(null);
      setOnlineError(null);
      setCopiedSalt(false);
      window.requestAnimationFrame(() => {
        if (!focusedMedicineId && searchInputRef.current) {
          searchInputRef.current.focus();
        } else {
          panelRef.current?.focus();
        }
      });
    }
  }, [isOpen, focusedMedicineId, cart, medicines]);

  const instantMatches = useMemo<MasterSearchMatch[]>(() => {
    if (searchQuery.trim().length < 2) return [];
    return searchMedicineMaster(searchQuery, medicines, 10);
  }, [searchQuery, medicines]);

  const exactMatch = useMemo(() => {
    if (searchQuery.trim().length < 2) return undefined;
    return findInstantMedicineMatch(searchQuery, medicines);
  }, [searchQuery, medicines]);

  // Determine the currently inspected medicine (explicitly chosen > exact typed match > store selection)
  const inspected = useMemo<InspectedCompositionItem | null>(() => {
    if (selectedMaster) return selectedMaster;
    if (exactMatch) {
      const storeMed = exactMatch.storeMedicineId
        ? medicines.find((m) => m.id === exactMatch.storeMedicineId)
        : undefined;
      return {
        name: exactMatch.name,
        salt: exactMatch.salt,
        manufacturer: exactMatch.manufacturer,
        packSize: exactMatch.packSize,
        packUnit: exactMatch.packUnit,
        hsn: exactMatch.hsn,
        gstPct: exactMatch.gstPct,
        approxMrp: exactMatch.approxMrp,
        source: exactMatch.source,
        storeMedicine: storeMed,
      };
    }
    if (searchQuery.trim().length >= 2 && instantMatches.length > 0) {
      const top = instantMatches[0];
      const storeMed = top.storeMedicineId
        ? medicines.find((m) => m.id === top.storeMedicineId)
        : undefined;
      return {
        name: top.name,
        salt: top.salt,
        manufacturer: top.manufacturer,
        packSize: top.packSize,
        packUnit: top.packUnit,
        hsn: top.hsn,
        gstPct: top.gstPct,
        approxMrp: top.approxMrp,
        source: top.source,
        storeMedicine: storeMed,
      };
    }
    const storeMed = medicines.find((m) => m.id === selectedMedId) ?? medicines[0];
    if (!storeMed) return null;
    return {
      name: storeMed.name,
      salt: storeMed.salt,
      manufacturer: storeMed.manufacturer,
      packSize: storeMed.packSize,
      packUnit: storeMed.packUnit,
      hsn: storeMed.hsn || '3004',
      gstPct: storeMed.gstPct,
      source: 'store',
      storeMedicine: storeMed,
    };
  }, [selectedMaster, exactMatch, searchQuery, instantMatches, medicines, selectedMedId]);

  const activeStoreMed = inspected?.storeMedicine;
  const activeInCart = Boolean(
    activeStoreMed && cart.some((c) => c.medicineId === activeStoreMed.id)
  );

  const equivalents = useMemo(() => {
    if (!inspected?.salt?.trim()) return [];
    const targetSaltKey = buildSaltGroupKey(inspected.salt);
    const targetNormSalt = normalizeSaltCompareKey(inspected.salt);
    return medicines
      .filter((m) => {
        if (activeStoreMed && m.saltGroupKey && m.saltGroupKey === activeStoreMed.saltGroupKey) {
          return true;
        }
        if (m.saltGroupKey === targetSaltKey) return true;
        const mNorm = normalizeSaltCompareKey(m.salt);
        return Boolean(targetNormSalt && mNorm && mNorm === targetNormSalt);
      })
      .map((m) => {
        const batch = batches.find(
          (b) => b.medicineId === m.id && b.stripsInStock > 0 && b.status === 'active'
        );
        return { med: m, batch };
      });
  }, [inspected, activeStoreMed, medicines, batches]);

  const otherMasterBrands = useMemo(() => {
    if (!inspected?.salt?.trim()) return [];
    return findSameSaltMasterBrands(inspected.salt, medicines, inspected.name, 14);
  }, [inspected, medicines]);

  useEffect(() => {
    if (!isOpen) return;
    const firstValid = equivalents.findIndex(
      (eq) => eq.med.id !== activeStoreMed?.id && Boolean(eq.batch)
    );
    setActiveEqIdx(firstValid >= 0 ? firstValid : 0);
  }, [isOpen, selectedMedId, inspected?.name, equivalents.length]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInputOrSelect = target?.tagName === 'SELECT' || target?.tagName === 'INPUT';
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (!isInputOrSelect && e.key === 'ArrowDown' && equivalents.length > 0) {
        e.preventDefault();
        setActiveEqIdx((p) => Math.min(equivalents.length - 1, p + 1));
      } else if (!isInputOrSelect && e.key === 'ArrowUp' && equivalents.length > 0) {
        e.preventDefault();
        setActiveEqIdx((p) => Math.max(0, p - 1));
      } else if (!isInputOrSelect && e.key === 'Enter') {
        const chosen = equivalents[activeEqIdx];
        if (chosen && chosen.med.id !== activeStoreMed?.id && chosen.batch) {
          e.preventDefault();
          onSwapOrAdd(activeInCart && activeStoreMed ? activeStoreMed.id : null, chosen.med.id, chosen.batch.id);
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, equivalents, activeEqIdx, activeStoreMed, activeInCart, onSwapOrAdd, onClose]);

  if (!isOpen) return null;

  const currentBatch = activeStoreMed
    ? batches.find((b) => b.medicineId === activeStoreMed.id)
    : undefined;

  const handleSelectSuggestion = (match: MasterSearchMatch) => {
    const storeMed = match.storeMedicineId
      ? medicines.find((m) => m.id === match.storeMedicineId)
      : undefined;
    setSelectedMaster({
      name: match.name,
      salt: match.salt,
      manufacturer: match.manufacturer,
      packSize: match.packSize,
      packUnit: match.packUnit,
      hsn: match.hsn || '3004',
      gstPct: match.gstPct,
      approxMrp: match.approxMrp,
      source: match.source,
      storeMedicine: storeMed,
    });
    if (storeMed) setSelectedMedId(storeMed.id);
    setOnlineError(null);
  };

  const handleFetchOnlineComposition = async () => {
    const clean = searchQuery.trim();
    if (clean.length < 2 || onlineLoading) return;
    setOnlineLoading(true);
    setOnlineError(null);
    try {
      const res = await lookupMedicineMasterApi({ medicineName: clean });
      if (res.salt) {
        setSelectedMaster({
          name: res.medicineName || clean,
          salt: res.salt,
          manufacturer: res.manufacturer || 'Generic',
          packSize: res.packSize || 10,
          packUnit: res.packUnit || 'Tab',
          hsn: res.hsn || '3004',
          gstPct: res.gstPct ?? 12,
          approxMrp: res.approxMrp || undefined,
          source: 'online',
        });
      } else {
        setOnlineError('Exact composition could not be verified online for this brand.');
      }
    } catch (err) {
      setOnlineError(err instanceof Error ? err.message : 'Online lookup failed.');
    } finally {
      setOnlineLoading(false);
    }
  };

  const handleCopySalt = () => {
    if (!inspected?.salt) return;
    navigator.clipboard?.writeText(inspected.salt).then(() => {
      setCopiedSalt(true);
      setTimeout(() => setCopiedSalt(false), 1800);
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-[#171D1C]/45 md:backdrop-blur-xs p-0 md:p-4">
      <div
        ref={panelRef}
        tabIndex={-1}
        className="w-full md:max-w-3xl bg-white rounded-t-2xl md:rounded-2xl border border-[#BCC9C7] shadow-xl flex flex-col max-h-[90vh] focus:outline-none overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#BCC9C7] flex items-center justify-between bg-[#006763] text-white shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="material-symbols-outlined text-[20px] shrink-0">medication_liquid</span>
            <div className="min-w-0">
              <h2 className="font-['Ubuntu',sans-serif] text-[15px] sm:text-[16px] font-bold truncate leading-tight">
                Medicine Composition &amp; Salt Finder{' '}
                {!isMobileApp && <span className="hidden md:inline font-normal opacity-80">[F4]</span>}
              </h2>
              <p className="text-[11px] text-white/80 truncate">
                Instant salt composition lookup &amp; generic substitutes
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Salt Finder"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg hover:bg-white/15 cursor-pointer shrink-0"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Instant Search Bar + Optional Store Picker */}
        <div className="p-3.5 bg-[#F6FAF9] border-b border-[#BCC9C7] flex flex-col gap-2.5 shrink-0">
          <div className="flex items-center gap-2 h-11 px-3 rounded-xl bg-white border border-[#BCC9C7] focus-within:border-[#006763]">
            <span className="material-symbols-outlined text-[19px] text-[#006763] shrink-0">
              search
            </span>
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setSelectedMaster(null);
                setOnlineError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && instantMatches.length > 0) {
                  e.preventDefault();
                  handleSelectSuggestion(instantMatches[0]);
                }
              }}
              placeholder="Type any medicine or salt (e.g. Dolo 650, Pan-D, Augmentin, Azithral)..."
              className="flex-1 min-w-0 h-full bg-transparent text-[13.5px] text-[#171D1C] placeholder:text-[#6D7A78] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSelectedMaster(null);
                  setOnlineError(null);
                  searchInputRef.current?.focus();
                }}
                aria-label="Clear search"
                className="p-1 text-[#3D4948] hover:text-[#171D1C] cursor-pointer"
              >
                <span className="material-symbols-outlined text-[17px]">close</span>
              </button>
            )}
          </div>

          {/* Instant Live Matches Strip (Shows composition immediately as you type!) */}
          {searchQuery.trim().length >= 2 && (
            <div className="rounded-xl bg-white border border-[#BCC9C7] max-h-48 overflow-y-auto divide-y divide-[#BCC9C7]/50">
              {instantMatches.length > 0 ? (
                instantMatches.map((m, idx) => {
                  const isInspected =
                    inspected?.name.toLowerCase() === m.name.toLowerCase();
                  return (
                    <button
                      key={`${m.source}-${m.name}-${idx}`}
                      type="button"
                      onClick={() => handleSelectSuggestion(m)}
                      className={`w-full px-3 py-2 text-left flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                        isInspected ? 'bg-[#E6F3F1]' : 'hover:bg-[#F0F5F3]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-semibold text-[#171D1C] truncate">
                          {m.name}
                        </div>
                        <div className="text-[12px] font-medium text-[#006763] truncate">
                          {m.salt}
                        </div>
                      </div>
                      <div className="text-right shrink-0 text-[11px] text-[#3D4948] tabular-nums">
                        <div>{m.manufacturer}</div>
                        <div>
                          {m.source === 'store'
                            ? 'In Store'
                            : m.approxMrp
                            ? `MRP ${formatINR(m.approxMrp)}`
                            : `${m.packSize} ${m.packUnit}`}
                        </div>
                      </div>
                    </button>
                  );
                })
              ) : (
                <div className="p-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[12px] text-[#3D4948]">
                    Find salt composition for &ldquo;{searchQuery.trim()}&rdquo;
                  </span>
                  <button
                    type="button"
                    disabled={onlineLoading}
                    onClick={() => void handleFetchOnlineComposition()}
                    className="min-h-[36px] px-3.5 rounded-lg bg-[#006763] hover:bg-[#003734] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined text-[16px]">
                      {onlineLoading ? 'hourglass_top' : 'travel_explore'}
                    </span>
                    <span>{onlineLoading ? 'Searching...' : 'Fetch Online & Save'}</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {onlineError && (
            <div className="text-[12px] text-[#BA1A1A] font-medium px-1">{onlineError}</div>
          )}

          {/* Store Stock Quick Picker when search is empty */}
          {searchQuery.trim().length < 2 && medicines.length > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <label className="text-[11.5px] font-semibold text-[#3D4948] shrink-0">
                Or pick from store stock:
              </label>
              <select
                value={activeStoreMed?.id ?? ''}
                onChange={(e) => {
                  setSelectedMedId(e.target.value);
                  setSelectedMaster(null);
                }}
                className="flex-1 min-w-0 h-9 px-3 rounded-lg bg-white border border-[#BCC9C7] text-[12.5px] font-medium text-[#171D1C]"
              >
                {medicines.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} — {m.salt}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Scrollable Composition & Substitutes Body */}
        <div className="flex-1 overflow-y-auto p-3.5 flex flex-col gap-4 bg-white">
          {inspected ? (
            <>
              {/* Active Medicine Composition Card */}
              <div className="p-4 rounded-xl bg-[#E6F3F1]/70 border border-[#006763]/30 flex flex-col gap-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="font-['Ubuntu',sans-serif] text-[16px] font-bold text-[#171D1C] truncate">
                      {inspected.name}
                    </h3>
                    <div className="text-[12px] text-[#3D4948] flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums mt-0.5">
                      <span>{inspected.manufacturer}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        Pack {inspected.packSize} {inspected.packUnit}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>GST {inspected.gstPct}%</span>
                      {inspected.approxMrp ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Approx MRP {formatINR(inspected.approxMrp)}</span>
                        </>
                      ) : null}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopySalt}
                    className="min-h-[36px] px-3 rounded-lg border border-[#006763]/35 bg-white hover:bg-[#F0F5F3] text-[#006763] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined text-[15px]">
                      {copiedSalt ? 'check' : 'content_copy'}
                    </span>
                    <span>{copiedSalt ? 'Copied' : 'Copy Salt'}</span>
                  </button>
                </div>

                <div className="pt-2 border-t border-[#006763]/20">
                  <div className="text-[11px] font-semibold text-[#3D4948]">
                    Active Salt Composition
                  </div>
                  <div className="text-[14.5px] font-bold text-[#003734] mt-0.5 leading-snug">
                    {inspected.salt || 'Composition not specified'}
                  </div>
                </div>
              </div>

              {/* Section 1: In-Stock Store Substitutes */}
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-[13px] font-bold text-[#171D1C]">
                    Available in Your Store ({equivalents.length})
                  </h4>
                  <span className="text-[11.5px] text-[#3D4948]">
                    Same salt composition
                  </span>
                </div>

                {equivalents.length > 0 ? (
                  <div className="flex flex-col gap-2">
                    {equivalents.map(({ med, batch }, idx) => {
                      const isSame = activeStoreMed?.id === med.id;
                      const mrpDiff = currentBatch && batch ? currentBatch.mrp - batch.mrp : 0;
                      const isActiveRow = idx === activeEqIdx;
                      return (
                        <div
                          key={med.id}
                          onMouseEnter={() => setActiveEqIdx(idx)}
                          className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                            isActiveRow && !isSame
                              ? 'bg-[#E6F3F1]/40 border-[#006763]'
                              : isSame
                              ? 'bg-[#F0F5F3] border-[#006763]/40'
                              : 'bg-white border-[#BCC9C7]'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-[14px] font-bold text-[#171D1C] truncate">
                              {med.name}{' '}
                              <span className="font-normal text-[12px] text-[#3D4948]">
                                · {med.manufacturer}
                                {isSame ? ' · Current' : ''}
                              </span>
                            </div>
                            {batch ? (
                              <div className="flex items-center flex-wrap gap-x-2.5 gap-y-0.5 mt-1 font-mono text-[11px] text-[#3D4948] tabular-nums">
                                <span>Rack {med.rack}</span>
                                <span aria-hidden="true">·</span>
                                <span>Batch #{batch.batchNo}</span>
                                <span aria-hidden="true">·</span>
                                <span>Exp {batch.expiry}</span>
                                <span aria-hidden="true">·</span>
                                <span className="text-[#15803D] font-semibold">
                                  {batch.stripsInStock} Strips
                                </span>
                              </div>
                            ) : (
                              <span className="text-[11px] font-mono text-[#BA1A1A]">
                                No active batch in stock
                              </span>
                            )}
                          </div>

                          <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                            {batch && (
                              <div className="text-right font-mono tabular-nums">
                                <div className="text-[13.5px] font-bold text-[#171D1C]">
                                  {formatINR(batch.mrp)} / Strip
                                </div>
                                {mrpDiff > 0 && (
                                  <div className="text-[11px] text-[#15803D] font-bold">
                                    Saves {formatINR(mrpDiff)}
                                  </div>
                                )}
                              </div>
                            )}
                            {!isSame && batch && (
                              <button
                                type="button"
                                onClick={() => {
                                  onSwapOrAdd(
                                    activeInCart && activeStoreMed ? activeStoreMed.id : null,
                                    med.id,
                                    batch.id
                                  );
                                  onClose();
                                }}
                                className="min-h-[40px] px-3.5 py-2 rounded-lg bg-[#006763] hover:bg-[#003734] text-white text-[12px] font-semibold cursor-pointer whitespace-nowrap"
                              >
                                {activeInCart ? 'Switch in Bill' : '+ Add to Bill'}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="p-3 rounded-xl bg-[#F6FAF9] border border-[#BCC9C7] text-[12px] text-[#3D4948]">
                    No in-stock brands with this composition right now. Check other Indian market brands below.
                  </div>
                )}
              </div>

              {/* Section 2: Other Indian Market Brands with Same Composition */}
              {otherMasterBrands.length > 0 && (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-[13px] font-bold text-[#171D1C]">
                      Other Indian Brands with Same Salt ({otherMasterBrands.length})
                    </h4>
                    <span className="text-[11.5px] text-[#3D4948]">Tap to inspect</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {otherMasterBrands.map((alt) => (
                      <button
                        key={alt.name}
                        type="button"
                        onClick={() =>
                          setSelectedMaster({
                            name: alt.name,
                            salt: alt.salt,
                            manufacturer: alt.manufacturer,
                            packSize: alt.packSize,
                            packUnit: alt.packUnit,
                            hsn: alt.hsn,
                            gstPct: alt.gstPct,
                            approxMrp: alt.approxMrp,
                            source: 'master',
                          })
                        }
                        className="p-2.5 rounded-xl border border-[#BCC9C7] bg-white hover:border-[#006763] hover:bg-[#F6FAF9] text-left flex items-center justify-between gap-2 cursor-pointer transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold text-[#171D1C] truncate">
                            {alt.name}
                          </div>
                          <div className="text-[11px] text-[#3D4948] truncate">
                            {alt.manufacturer} · {alt.packSize} {alt.packUnit}
                          </div>
                        </div>
                        {alt.approxMrp ? (
                          <span className="font-mono text-[12px] font-bold text-[#006763] tabular-nums shrink-0">
                            {formatINR(alt.approxMrp)}
                          </span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="p-6 text-center text-[13px] text-[#3D4948]">
              Type any medicine name above (like <strong>Dolo 650</strong>, <strong>Pan-D</strong>,{' '}
              <strong>Augmentin 625</strong>, <strong>Telma 40</strong>) to see its exact salt
              composition instantly.
            </div>
          )}
        </div>

        {!isMobileApp && (
          <div className="hidden md:flex px-4 py-2 border-t border-[#BCC9C7] bg-[#F6FAF9] text-[11px] text-[#3D4948] items-center justify-between shrink-0">
            <span>↑↓ Highlight In-Stock Brand · Enter Select / Switch</span>
            <span>Esc Close</span>
          </div>
        )}
      </div>
    </div>
  );
};

/* 3. Barcode & Prescription Scanner Modal (F3) */
interface BarcodeScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  medicines: Medicine[];
  batches: MedicineBatch[];
  onScanBarcode: (barcode: string) => boolean;
  onAddToCart?: (medicineId: string, batchId: string, strips?: number) => void;
  onApplyRxPreset: () => void;
  isMobileApp?: boolean;
}

export const BarcodeScannerModal: React.FC<BarcodeScannerModalProps> = ({
  isOpen,
  onClose,
  medicines,
  batches,
  onScanBarcode,
  onAddToCart,
  onApplyRxPreset,
  isMobileApp = false,
}) => {
  const [code, setCode] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [stripLoading, setStripLoading] = useState(false);
  const [stripError, setStripError] = useState('');
  const [stripResult, setStripResult] = useState<StripScanApiResult | null>(null);
  const [stripPreviewUrl, setStripPreviewUrl] = useState<string | null>(null);
  const scanInputRef = useRef<HTMLInputElement>(null);
  const stripInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setCode('');
    setErrorMsg('');
    setStripError('');
    setStripResult(null);
    setStripPreviewUrl(null);
    window.requestAnimationFrame(() => scanInputRef.current?.focus());
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.altKey && (e.key === 'r' || e.key === 'R')) {
        e.preventDefault();
        onApplyRxPreset();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onClose, onApplyRxPreset]);

  const parsedGs1 = useMemo(() => parseGs1PharmaBarcode(code), [code]);
  const liveBatchMatches = useMemo(() => {
    const q = parsedGs1?.batchNo || code.trim();
    return lookupBatchMatches(q, batches, medicines, 4);
  }, [parsedGs1, code, batches, medicines]);

  const stripMatchedStore = useMemo(() => {
    if (!stripResult) return null;
    const targetBatch = stripResult.batchNo.trim().toUpperCase();
    const normName = stripResult.medicineName.trim().toLowerCase().replace(/\s+/g, ' ');
    const matchedBatch = targetBatch
      ? batches.find(
          (b) =>
            b.batchNo.trim().toUpperCase() === targetBatch &&
            b.status === 'active' &&
            b.stripsInStock > 0
        )
      : undefined;
    const matchedMed =
      (matchedBatch ? medicines.find((m) => m.id === matchedBatch.medicineId) : undefined) ??
      medicines.find(
        (m) =>
          (stripResult.barcode && m.barcode === stripResult.barcode) ||
          (normName && m.name.trim().toLowerCase().replace(/\s+/g, ' ') === normName)
      );
    const fallbackBatch =
      matchedBatch ??
      (matchedMed
        ? batches.find(
            (b) => b.medicineId === matchedMed.id && b.status === 'active' && b.stripsInStock > 0
          )
        : undefined);
    const memMatch = targetBatch
      ? lookupBatchMatches(targetBatch, batches, medicines, 1)[0]
      : undefined;
    return { matchedMed, activeBatch: fallbackBatch, memMatch };
  }, [stripResult, batches, medicines]);

  if (!isOpen) return null;

  const scanStripDataUrl = async (dataUrl: string) => {
    setStripLoading(true);
    setStripError('');
    setStripResult(null);
    setStripPreviewUrl(dataUrl);
    try {
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      const scanned = await scanMedicineStripApi({
        imageBase64: base64,
        mimeType: 'image/jpeg',
      });
      setStripResult(scanned);
      if (
        !scanned.medicineName.trim() &&
        !scanned.batchNo.trim() &&
        !scanned.expiry.trim() &&
        scanned.mrp <= 0
      ) {
        setStripError('Text clearly read nahi hua — Rotate karke dubara scan karein.');
      }
      if (scanned.batchNo) {
        setCode(scanned.batchNo.toUpperCase());
      }
    } catch (err: unknown) {
      setStripError(err instanceof Error ? err.message : 'Failed to scan strip photo.');
    } finally {
      setStripLoading(false);
    }
  };

  const handleStripPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setStripLoading(true);
    setStripError('');
    setStripResult(null);
    try {
      const prepared = await prepareRawImageForCropper(file, 1600, 0.9);
      await scanStripDataUrl(prepared.dataUrl);
    } catch (err: unknown) {
      setStripError(err instanceof Error ? err.message : 'Failed to scan strip photo.');
      setStripLoading(false);
    }
  };

  const handleRotateModalStripPhoto = async (clockwise: boolean) => {
    if (!stripPreviewUrl || stripLoading) return;
    try {
      const rotated = await rotateImageUrl90(stripPreviewUrl, clockwise);
      await scanStripDataUrl(rotated.dataUrl);
    } catch {
      setStripError('Could not rotate photo.');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const ok = onScanBarcode(code.trim());
    if (ok) {
      setCode('');
      setErrorMsg('');
      onClose();
    } else {
      setErrorMsg('Barcode or active batch not found. Check batch rate memory below or scan a strip photo.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-primary/45 md:backdrop-blur-xs p-0 md:p-4">
      <div className="w-full md:max-w-lg bg-surface-container-lowest rounded-t-2xl md:rounded-xl border border-outline-variant/60 shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="px-4 py-3 bg-primary text-on-primary flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="material-symbols-outlined text-[20px] shrink-0">qr_code_scanner</span>
            <h2 className="text-[15px] sm:text-[16px] font-bold truncate">
              Barcode, Batch &amp; Strip Scanner{' '}
              {!isMobileApp && <span className="hidden md:inline">[F3]</span>}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Scanner"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg hover:bg-primary-container cursor-pointer"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        <div className="p-4 flex flex-col gap-3.5 overflow-y-auto">
          <form onSubmit={handleSubmit} className="flex flex-col gap-2">
            <label className="text-[12px] font-semibold text-on-surface-variant">
              Scan EAN-13 Barcode, 2D GS1 QR, or Type Batch No. (Check Rate / Add to Bill)
            </label>
            <div className="flex gap-2">
              <input
                ref={scanInputRef}
                type="text"
                autoFocus
                value={code}
                onChange={(e) => {
                  setCode(e.target.value);
                  setErrorMsg('');
                }}
                placeholder="e.g. 8904091103321 or CT26297"
                className="flex-1 h-11 px-3 rounded-lg border border-outline-variant font-mono text-[13px] bg-surface-container-low focus:bg-surface-container-lowest focus:border-primary focus:outline-none"
              />
              <button
                type="submit"
                className="h-11 px-4 rounded-lg bg-secondary text-on-secondary font-mono text-[12px] font-bold cursor-pointer"
              >
                Lookup
              </button>
            </div>
            {errorMsg && <p className="text-[12px] text-error font-medium">{errorMsg}</p>}
          </form>

          {/* Live Batch Rate Lookup Card */}
          {liveBatchMatches.length > 0 && (
            <div className="p-2.5 rounded-xl bg-emerald-50/75 border border-emerald-300 flex flex-col gap-1.5">
              <div className="font-mono text-[10px] font-bold text-[#006c49] uppercase flex items-center gap-1">
                <span className="material-symbols-outlined text-[14px]">bolt</span>
                Batch Rate Lookup ({liveBatchMatches.length})
              </div>
              <div className="divide-y divide-emerald-200/70">
                {liveBatchMatches.map((rec, idx) => (
                  <div
                    key={`${rec.batchNo}-${rec.medicineName}-${idx}`}
                    className="py-1.5 flex items-center justify-between gap-2 text-[11.5px]"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-primary truncate">
                        {rec.medicineName} · <span className="font-mono">#{rec.batchNo}</span>
                      </div>
                      <div className="font-mono text-[10px] text-on-surface-variant tabular-nums">
                        Exp {rec.expiry} · PTR {formatINR(rec.ptr)} · MRP {formatINR(rec.mrp)} · Retail{' '}
                        {formatINR(rec.baseRate)} · Whl {formatINR(rec.doctorRate)}
                      </div>
                    </div>
                    {rec.inActiveStock &&
                    rec.medicineId &&
                    rec.activeBatchId &&
                    (rec.stripsInStock ?? 0) > 0 &&
                    onAddToCart ? (
                      <button
                        type="button"
                        onClick={() => {
                          onAddToCart(rec.medicineId!, rec.activeBatchId!, 1);
                          onClose();
                        }}
                        className="h-8 px-2.5 rounded-lg bg-[#006c49] text-white font-mono text-[10.5px] font-bold cursor-pointer shrink-0"
                      >
                        + Bill ({rec.stripsInStock}S)
                      </button>
                    ) : (
                      <span className="px-2 py-0.5 rounded bg-surface-container font-mono text-[10px] text-on-surface-variant shrink-0">
                        History Only
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Strip Camera Scan (QuikScan AI) */}
          <div className="p-3 rounded-xl bg-primary-fixed/30 border border-primary/25 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[12.5px] font-bold text-primary flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[17px]">photo_camera</span>
                  <span>QuikScan Strip Photo (AI)</span>
                </div>
                <div className="text-[10.5px] text-on-surface-variant">
                  Take photo of tablet strip/box to read Batch #, Exp, MRP &amp; find store rate
                </div>
              </div>
              <input
                ref={stripInputRef}
                type="file"
                accept="image/*"
                onChange={(e) => void handleStripPhotoUpload(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={stripLoading}
                onClick={() => stripInputRef.current?.click()}
                className="h-9 px-3 rounded-lg bg-primary text-on-primary font-mono text-[11px] font-bold shrink-0 cursor-pointer disabled:opacity-50"
              >
                {stripLoading ? 'Scanning...' : 'Photo Scan'}
              </button>
            </div>
            {stripPreviewUrl && (
              <div className="flex items-center justify-between gap-2 p-1.5 rounded-lg bg-white/80 border border-outline-variant/50">
                <img
                  src={stripPreviewUrl}
                  alt="Strip scan preview"
                  className="w-12 h-10 rounded object-contain bg-slate-900 border border-outline-variant/40 shrink-0"
                />
                <div className="flex items-center gap-1.5 ml-auto">
                  <button
                    type="button"
                    disabled={stripLoading}
                    onClick={() => void handleRotateModalStripPhoto(false)}
                    className="h-7 px-2 rounded border border-outline-variant bg-white text-primary font-mono text-[10px] font-bold inline-flex items-center gap-0.5 cursor-pointer disabled:opacity-50"
                  >
                    <span className="material-symbols-outlined text-[13px]">rotate_90_degrees_ccw</span>
                    <span>Left</span>
                  </button>
                  <button
                    type="button"
                    disabled={stripLoading}
                    onClick={() => void handleRotateModalStripPhoto(true)}
                    className="h-7 px-2 rounded border border-outline-variant bg-white text-primary font-mono text-[10px] font-bold inline-flex items-center gap-0.5 cursor-pointer disabled:opacity-50"
                  >
                    <span className="material-symbols-outlined text-[13px]">rotate_90_degrees_cw</span>
                    <span>Rotate &amp; Rescan</span>
                  </button>
                </div>
              </div>
            )}
            {stripError && <p className="text-[11px] text-error font-medium">{stripError}</p>}
            {stripResult && (
              <div className="p-2.5 rounded-lg bg-white border border-outline-variant/60 flex flex-col gap-1.5 text-[11.5px]">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-primary truncate">
                      {stripResult.medicineName || 'Detected Strip'}
                    </div>
                    <div className="font-mono text-[10px] text-on-surface-variant truncate">
                      {stripResult.manufacturer || 'Generic'} · {stripResult.salt}
                    </div>
                    <div className="font-mono text-[10.5px] font-semibold text-on-surface mt-0.5 tabular-nums">
                      Batch #{stripResult.batchNo || '—'} · Exp {stripResult.expiry || '—'} · Print MRP{' '}
                      {stripResult.mrp > 0 ? formatINR(stripResult.mrp) : '—'}
                    </div>
                  </div>
                  {stripMatchedStore?.matchedMed && stripMatchedStore.activeBatch && onAddToCart && (
                    <button
                      type="button"
                      onClick={() => {
                        onAddToCart(
                          stripMatchedStore.matchedMed!.id,
                          stripMatchedStore.activeBatch!.id,
                          1
                        );
                        onClose();
                      }}
                      className="h-8 px-2.5 rounded-lg bg-[#006c49] text-white font-mono text-[10.5px] font-bold shrink-0 cursor-pointer"
                    >
                      + Add to Bill
                    </button>
                  )}
                </div>
                {stripMatchedStore?.activeBatch ? (
                  <div className="px-2 py-1 rounded bg-emerald-50 font-mono text-[10px] font-bold text-[#006c49] tabular-nums">
                    In Stock ({stripMatchedStore.activeBatch.stripsInStock} Packs) · PTR{' '}
                    {formatINR(stripMatchedStore.activeBatch.ptr)} · Retail{' '}
                    {formatINR(stripMatchedStore.activeBatch.baseRate)} · Whl{' '}
                    {formatINR(
                      stripMatchedStore.activeBatch.doctorRate ??
                        round2(stripMatchedStore.activeBatch.ptr * 1.1)
                    )}
                  </div>
                ) : stripMatchedStore?.memMatch ? (
                  <div className="px-2 py-1 rounded bg-amber-50 font-mono text-[10px] font-bold text-amber-900 tabular-nums">
                    Out of live stock · Last PTR {formatINR(stripMatchedStore.memMatch.ptr)} · Retail{' '}
                    {formatINR(stripMatchedStore.memMatch.baseRate)} ({stripMatchedStore.memMatch.supplierName})
                  </div>
                ) : null}
              </div>
            )}
          </div>

          <div className="border-t border-outline-variant/40 pt-3">
            <p className="font-mono text-[11px] font-semibold text-on-surface-variant mb-2">
              Quick-Test Barcodes:
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {medicines.slice(0, 6).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    onScanBarcode(m.barcode);
                    onClose();
                  }}
                  className="p-2.5 rounded-lg border border-outline-variant/50 bg-surface-container-low hover:bg-surface-container focus:ring-2 focus:ring-primary text-left cursor-pointer"
                >
                  <div className="text-[12px] font-bold text-on-surface truncate">{m.name}</div>
                  <div className="font-mono text-[10px] text-primary-container">{m.barcode} · Rack {m.rack}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-secondary/10 border border-secondary/30 flex items-center justify-between gap-3">
            <div>
              <div className="text-[13px] font-bold text-secondary">Sync Rx #RX-DEL-98402</div>
              <div className="text-[11px] text-on-surface-variant">
                Load Dr. Gupta&apos;s linked 3-item prescription directly into active bill
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                onApplyRxPreset();
                onClose();
              }}
              className="min-h-[40px] px-3 py-2 rounded-lg bg-secondary text-on-secondary font-mono text-[11px] font-bold shrink-0 cursor-pointer"
            >
              Load Rx {!isMobileApp && <span className="hidden md:inline">[Alt+R]</span>}
            </button>
          </div>

          {!isMobileApp && (
            <div className="hidden md:flex text-[10.5px] font-mono text-on-surface-variant items-center justify-between pt-1 border-t border-outline-variant/30">
              <span>Enter Lookup · Alt+R Load Rx</span>
              <span>Esc Close</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/* 4. Select Buyer / Party / Customer Modal (F7) */
interface EditDoctorPatientModalProps {
  isOpen: boolean;
  onClose: () => void;
  customers: Customer[];
  doctors: Doctor[];
  selectedCustomerId: string;
  selectedDoctorId: string;
  onSaveSelection: (customerId: string, doctorId: string) => void;
  onAddCustomer: (name: string, phone: string) => void;
  onOpenCreateLedger?: () => void;
  isMobileApp?: boolean;
}

export const EditDoctorPatientModal: React.FC<EditDoctorPatientModalProps> = ({
  isOpen,
  onClose,
  customers,
  selectedCustomerId,
  selectedDoctorId,
  onSaveSelection,
  onAddCustomer,
  onOpenCreateLedger,
  isMobileApp = false,
}) => {
  const [custId, setCustId] = useState(selectedCustomerId);
  const [partySearch, setPartySearch] = useState('');
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [showNewCust, setShowNewCust] = useState(false);

  const searchRef = useRef<HTMLInputElement>(null);
  const newNameRef = useRef<HTMLInputElement>(null);
  const newPhoneRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const filteredCustomers = useMemo(() => {
    const q = partySearch.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) => c.name.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q)
    );
  }, [customers, partySearch]);

  useEffect(() => {
    if (isOpen) {
      setCustId(selectedCustomerId);
      setPartySearch('');
      setShowNewCust(false);
      setNewName('');
      setNewPhone('');
      window.requestAnimationFrame(() => searchRef.current?.focus());
    }
  }, [isOpen, selectedCustomerId]);

  useEffect(() => {
    if (showNewCust) {
      window.requestAnimationFrame(() => newNameRef.current?.focus());
    } else if (isOpen) {
      window.requestAnimationFrame(() => searchRef.current?.focus());
    }
  }, [showNewCust, isOpen]);

  useEffect(() => {
    if (!isOpen || filteredCustomers.length === 0) return;
    if (!filteredCustomers.some((c) => c.id === custId)) {
      setCustId(filteredCustomers[0].id);
    }
  }, [isOpen, filteredCustomers, custId]);

  useEffect(() => {
    if (!isOpen || showNewCust) return;
    itemRefs.current.get(custId)?.scrollIntoView({ block: 'nearest' });
  }, [isOpen, showNewCust, custId]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (showNewCust) {
          setShowNewCust(false);
        } else {
          onClose();
        }
      } else if (e.altKey && (e.key === 'n' || e.key === 'N')) {
        e.preventDefault();
        setShowNewCust((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, showNewCust, onClose]);

  if (!isOpen) return null;

  const handleApplyCust = (id: string) => {
    onSaveSelection(id, selectedDoctorId);
    onClose();
  };

  const handleCreateNewParty = () => {
    if (newName.trim() && newPhone.trim()) {
      onAddCustomer(newName.trim(), newPhone.trim());
      setShowNewCust(false);
      setNewName('');
      setNewPhone('');
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-primary/45 md:backdrop-blur-xs p-0 md:p-4">
      <div className="w-full md:max-w-lg bg-surface-container-lowest rounded-t-2xl md:rounded-xl border border-outline-variant/60 shadow-xl overflow-hidden">
        <div className="px-4 py-3 bg-primary text-on-primary flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <span className="material-symbols-outlined text-[20px] shrink-0">storefront</span>
            <h2 className="text-[15px] sm:text-[16px] font-bold truncate">
              Select Buyer / Party Account{' '}
              {!isMobileApp && <span className="hidden md:inline">[F7]</span>}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Party Selection"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg hover:bg-primary-container cursor-pointer shrink-0"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        <div className="p-4 flex flex-col gap-3">
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[12px] font-bold text-primary">
                Party / Chemist / Customer
              </label>
              <div className="flex items-center gap-1.5 shrink-0">
                {onOpenCreateLedger && (
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => {
                      onClose();
                      onOpenCreateLedger();
                    }}
                    className="min-h-[36px] px-2.5 rounded-lg bg-[#294d50] hover:bg-[#1e3a3d] text-[11px] font-mono font-bold text-white cursor-pointer shrink-0"
                  >
                    + Create Ledger
                  </button>
                )}
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => setShowNewCust(!showNewCust)}
                  className="min-h-[36px] px-2.5 rounded-lg bg-secondary-container/40 text-[11px] font-mono font-bold text-secondary cursor-pointer shrink-0"
                >
                  {showNewCust ? 'Back to List' : '+ Quick Party'}
                </button>
              </div>
            </div>
            {showNewCust ? (
              <div className="p-3 rounded-lg bg-surface-container-low border border-outline-variant/50 flex flex-col gap-2">
                <input
                  ref={newNameRef}
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      newPhoneRef.current?.focus();
                    }
                  }}
                  placeholder="Party / Shop / Buyer Name"
                  className="h-10 md:h-9 px-3 rounded border border-outline-variant bg-surface-container-lowest text-[13px] focus:border-primary focus:outline-none"
                />
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    ref={newPhoneRef}
                    type="text"
                    value={newPhone}
                    onChange={(e) => setNewPhone(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleCreateNewParty();
                      }
                    }}
                    placeholder="Mobile (e.g. 98100-11223)"
                    className="flex-1 h-10 md:h-9 px-3 rounded border border-outline-variant bg-surface-container-lowest text-[13px] font-mono focus:border-primary focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleCreateNewParty}
                    className="px-3 h-10 md:h-9 rounded bg-secondary text-on-secondary font-mono text-[12px] font-bold cursor-pointer shrink-0"
                  >
                    Create &amp; Select
                  </button>
                </div>
              </div>
            ) : (
              <>
                <input
                  ref={searchRef}
                  type="text"
                  value={partySearch}
                  onChange={(e) => setPartySearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown' && filteredCustomers.length > 0) {
                      e.preventDefault();
                      const curIdx = filteredCustomers.findIndex((c) => c.id === custId);
                      const nextIdx = curIdx < 0 ? 0 : Math.min(filteredCustomers.length - 1, curIdx + 1);
                      setCustId(filteredCustomers[nextIdx].id);
                    } else if (e.key === 'ArrowUp' && filteredCustomers.length > 0) {
                      e.preventDefault();
                      const curIdx = filteredCustomers.findIndex((c) => c.id === custId);
                      const prevIdx = curIdx <= 0 ? 0 : curIdx - 1;
                      setCustId(filteredCustomers[prevIdx].id);
                    } else if (e.key === 'Enter' && custId) {
                      e.preventDefault();
                      handleApplyCust(custId);
                    }
                  }}
                  placeholder="Type party name or mobile number to search..."
                  className="h-10 px-3 rounded-lg border border-outline-variant bg-surface-container-lowest text-[13px] focus:border-primary focus:outline-none"
                />
                <div className="max-h-56 overflow-y-auto rounded-lg border border-outline-variant/50 divide-y divide-outline-variant/30 bg-surface-container-low">
                  {filteredCustomers.length === 0 ? (
                    <div className="p-4 text-center text-[12px] text-on-surface-variant">
                      {isMobileApp
                        ? 'No matching party found. Tap + Quick Party above to create new.'
                        : 'No matching party found. Press Alt+N to create new.'}
                    </div>
                  ) : (
                    filteredCustomers.map((c) => {
                      const active = c.id === custId;
                      return (
                        <button
                          key={c.id}
                          ref={(el) => {
                            if (el) itemRefs.current.set(c.id, el);
                            else itemRefs.current.delete(c.id);
                          }}
                          type="button"
                          onClick={() => handleApplyCust(c.id)}
                          className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                            active
                              ? 'bg-primary-fixed/45 text-primary ring-1 ring-inset ring-primary/50'
                              : 'hover:bg-surface-container'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-[13px] font-bold truncate">{c.name}</div>
                            <div className="font-mono text-[10.5px] text-on-surface-variant">
                              {c.phone}
                            </div>
                          </div>
                          <div className="text-right font-mono text-[11px] shrink-0">
                            <div className="font-bold">Bal {formatINR(c.khataBalance)}</div>
                            {active && (
                              <span className="text-[9.5px] text-secondary font-bold">↵ Select</span>
                            )}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            {!isMobileApp && (
              <span className="hidden md:inline font-mono text-[10.5px] text-on-surface-variant">
                {showNewCust ? 'Enter Next/Save · Esc Back' : '↑↓ Move · Enter Apply · Alt+N New'}
              </span>
            )}
            <div className="flex items-center gap-2 w-full md:w-auto">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 md:flex-initial min-h-[44px] md:min-h-0 px-4 py-2 rounded-lg border border-outline-variant text-[13px] font-semibold text-on-surface-variant cursor-pointer"
              >
                Cancel
              </button>
              {!showNewCust && (
                <button
                  type="button"
                  onClick={() => handleApplyCust(custId)}
                  className="flex-1 md:flex-initial min-h-[44px] md:min-h-0 px-4 py-2 rounded-lg bg-primary text-on-primary text-[13px] font-bold cursor-pointer"
                >
                  Apply to Invoice
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

/* 5. Invoice & Receipt Print Modal (A4 GST / A6 Wholesale Form / 3-Inch Thermal) */
function numberToIndianWords(num: number): string {
  const n = Math.round(Math.max(0, num));
  if (n === 0) return 'Zero Rupees Only';
  const ones = [
    '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
    'Seventeen', 'Eighteen', 'Nineteen',
  ];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const twoDigits = (x: number): string => {
    if (x < 20) return ones[x];
    return `${tens[Math.floor(x / 10)]}${x % 10 > 0 ? ' ' + ones[x % 10] : ''}`.trim();
  };
  const threeDigits = (x: number): string => {
    if (x >= 100) {
      return `${ones[Math.floor(x / 100)]} Hundred${x % 100 > 0 ? ' ' + twoDigits(x % 100) : ''}`.trim();
    }
    return twoDigits(x);
  };
  const parts: string[] = [];
  const crore = Math.floor(n / 10000000);
  const lakh = Math.floor((n % 10000000) / 100000);
  const thousand = Math.floor((n % 100000) / 1000);
  const rest = n % 1000;
  if (crore > 0) parts.push(`${twoDigits(crore)} Crore`);
  if (lakh > 0) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand > 0) parts.push(`${twoDigits(thousand)} Thousand`);
  if (rest > 0) parts.push(threeDigits(rest));
  return `Rupees ${parts.join(' ')} Only`;
}

type PrintCopyType = 'Original for Buyer' | 'Duplicate for Transporter' | 'Supplier Copy';

interface PartyExtraMeta {
  address: string;
  gstin: string;
  dlNo: string;
}

const PARTY_META_STORAGE_KEY = 'marg_party_invoice_meta_v1';

function loadPartyExtraMeta(customerId: string): PartyExtraMeta {
  try {
    const raw = localStorage.getItem(PARTY_META_STORAGE_KEY);
    if (!raw) return { address: '', gstin: '', dlNo: '' };
    const parsed = JSON.parse(raw) as Record<string, Partial<PartyExtraMeta>>;
    const entry = parsed[customerId];
    return {
      address: entry?.address ?? '',
      gstin: entry?.gstin ?? '',
      dlNo: entry?.dlNo ?? '',
    };
  } catch {
    return { address: '', gstin: '', dlNo: '' };
  }
}

function savePartyExtraMeta(customerId: string, meta: PartyExtraMeta): void {
  try {
    const raw = localStorage.getItem(PARTY_META_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, PartyExtraMeta>) : {};
    parsed[customerId] = meta;
    localStorage.setItem(PARTY_META_STORAGE_KEY, JSON.stringify(parsed));
  } catch {
    // Ignore storage quota issues
  }
}

interface ThermalReceiptModalProps {
  invoice: InvoiceRecord | null;
  appSettings?: AppSettings;
  forcePrintFormat?: PrintFormatOption | null;
  autoPrintTriggerNonce?: number;
  justSold?: boolean;
  onClose: () => void;
}

export const ThermalReceiptModal: React.FC<ThermalReceiptModalProps> = ({
  invoice,
  appSettings = DEFAULT_APP_SETTINGS,
  forcePrintFormat = null,
  autoPrintTriggerNonce = 0,
  justSold = false,
  onClose,
}) => {
  const invCfg = appSettings.invoice;
  const thCfg = appSettings.thermal;
  const storeName = invCfg.storeName.trim() || DEFAULT_APP_SETTINGS.invoice.storeName;
  const storeTagline = invCfg.tagline.trim() || DEFAULT_APP_SETTINGS.invoice.tagline;
  const storeAddress = invCfg.address.trim() || DEFAULT_APP_SETTINGS.invoice.address;
  const storePhone = invCfg.phone.trim() || DEFAULT_APP_SETTINGS.invoice.phone;
  const storeGstin = invCfg.gstin.trim() || DEFAULT_APP_SETTINGS.invoice.gstin;
  const storeDlNo = invCfg.dlNo.trim() || DEFAULT_APP_SETTINGS.invoice.dlNo;
  const storeState = invCfg.stateLabel.trim() || DEFAULT_APP_SETTINGS.invoice.stateLabel;
  const storeUpiId = invCfg.upiId.trim() || DEFAULT_APP_SETTINGS.invoice.upiId;
  const storeTerms = invCfg.termsAndConditions.trim() || DEFAULT_APP_SETTINGS.invoice.termsAndConditions;

  const [whatsAppSent, setWhatsAppSent] = useState(false);
  const [waTargetPhone, setWaTargetPhone] = useState('');
  const [copiedBillText, setCopiedBillText] = useState(false);
  const [showDoseEditor, setShowDoseEditor] = useState(false);
  const [doseMap, setDoseMap] = useState<
    Record<number, { pattern: string; meal: 'after' | 'before' }>
  >({});
  const [printFormat, setPrintFormat] = useState<PrintFormatOption>(
    forcePrintFormat ??
      (invoice?.billTier === 'doctor'
        ? invCfg.defaultWholesaleFormat
        : invCfg.defaultRetailFormat)
  );
  const [copyType, setCopyType] = useState<PrintCopyType>(invCfg.defaultCopyType);
  const [showBuyerMetaEditor, setShowBuyerMetaEditor] = useState(false);
  const [buyerMeta, setBuyerMeta] = useState<PartyExtraMeta>({ address: '', gstin: '', dlNo: '' });

  useEffect(() => {
    if (invoice) {
      const nextFmt =
        forcePrintFormat ??
        (invoice.billTier === 'doctor'
          ? invCfg.defaultWholesaleFormat
          : invCfg.defaultRetailFormat);
      setPrintFormat(nextFmt);
      setCopyType(invCfg.defaultCopyType);
      setWhatsAppSent(false);
      const rawDigits = invoice.customer.phone.replace(/\D/g, '');
      setWaTargetPhone(
        extractIndianMobile10(invoice.customer.phone) ||
          (rawDigits.length >= 11 && !/^0+$/.test(rawDigits) ? rawDigits : '')
      );
      setCopiedBillText(false);
      setShowDoseEditor(false);
      setDoseMap({});
      setShowBuyerMetaEditor(false);
      setBuyerMeta(loadPartyExtraMeta(invoice.customer.id));

      if (
        autoPrintTriggerNonce > 0 ||
        (nextFmt === 'thermal' && thCfg.autoTriggerPrintDialog)
      ) {
        const timer = window.setTimeout(() => {
          window.print();
        }, 180);
        return () => window.clearTimeout(timer);
      }
    }
  }, [
    invoice,
    forcePrintFormat,
    autoPrintTriggerNonce,
    invCfg.defaultWholesaleFormat,
    invCfg.defaultRetailFormat,
    invCfg.defaultCopyType,
    thCfg.autoTriggerPrintDialog,
  ]);

  useEffect(() => {
    if (!invoice) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT';

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        window.print();
      } else if (!inEditable && e.key === 'Enter' && target?.tagName !== 'A' && target?.tagName !== 'BUTTON') {
        e.preventDefault();
        window.print();
      } else if (!inEditable && e.key === '1') {
        e.preventDefault();
        setPrintFormat('a4');
      } else if (!inEditable && e.key === '2') {
        e.preventDefault();
        setPrintFormat('a6');
      } else if (!inEditable && e.key === '3') {
        e.preventDefault();
        setPrintFormat('thermal');
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [invoice, onClose]);

  const computedSlabs = useMemo(() => {
    if (!invoice) return [];
    const rawTaxableTotal = invoice.items.reduce((s, it) => s + it.taxableAmount, 0);
    const scale =
      rawTaxableTotal > 0 ? invoice.summary.taxableValue / rawTaxableTotal : 1;

    const slabTaxableMap = new Map<number, number>();
    for (const item of invoice.items) {
      const rate = item.batch.batchGstRate ?? item.medicine.gstPct;
      slabTaxableMap.set(rate, (slabTaxableMap.get(rate) ?? 0) + item.taxableAmount * scale);
    }

    return invoice.summary.gstBreakdown.map((g) => ({
      rate: g.rate,
      taxable: round2(slabTaxableMap.get(g.rate) ?? 0),
      cgst: g.cgst,
      sgst: g.sgst,
      totalTax: round2(g.cgst + g.sgst),
    }));
  }, [invoice]);

  if (!invoice) return null;

  const updateBuyerMeta = (patch: Partial<PartyExtraMeta>) => {
    setBuyerMeta((prev) => {
      const next = { ...prev, ...patch };
      savePartyExtraMeta(invoice.customer.id, next);
      return next;
    });
  };

  const suggestItemDose = (medName: string, salt: string): { pattern: string; meal: 'after' | 'before' } => {
    const text = `${medName} ${salt}`.toLowerCase();
    if (/(pantoprazole|rabeprazole|omeprazole|esomeprazole|\bpan[-\s]?d?\b|\brab[ei]|\bomez)/.test(text)) {
      return { pattern: '1-0-0', meal: 'before' };
    }
    if (/(montelukast|montair|cetirizine|levocetirizine|atorvastatin|rosuvastatin|alprazolam)/.test(text)) {
      return { pattern: '0-0-1', meal: 'after' };
    }
    return { pattern: '1-0-1', meal: 'after' };
  };

  const handleAutoFillDoses = () => {
    const next: Record<number, { pattern: string; meal: 'after' | 'before' }> = {};
    invoice.items.forEach((it, idx) => {
      next[idx] = suggestItemDose(it.medicine.name, it.medicine.salt);
    });
    setDoseMap(next);
  };

  const activeDoseEntries = invoice.items
    .map((it, idx) => ({ item: it, idx, dose: doseMap[idx] }))
    .filter((x) => Boolean(x.dose?.pattern));

  const partyDisplayName =
    invoice.customer.id === 'cust-walkin' && invoice.billTier === 'doctor'
      ? 'Cash Wholesale Party'
      : invoice.customer.name;

  const { waPhone, displayPhone: waDisplayPhone, waText, waHref } = buildWhatsAppInvoicePayload(
    invoice,
    appSettings,
    doseMap,
    waTargetPhone
  );

  const tenderLabel =
    invoice.saleMode === 'credit' || invoice.tenderChannel === 'khata'
      ? 'KHATA / CREDIT'
      : invoice.tenderChannel.toUpperCase();

  const totalFreeQty = invoice.items.reduce((s, it) => s + (it.free ?? 0), 0);
  const totalGrossAmount = round2(
    invoice.items.reduce((s, it) => {
      const unitRate = it.unitRate ?? getBatchTierRate(it.batch, invoice.billTier ?? 'retail');
      const qtyFactor = getEffectiveQty(it.strips, it.looseTabs, it.medicine.packSize);
      return s + (it.baseAmount ?? round2(unitRate * qtyFactor));
    }, 0)
  );
  const mrpSavings = round2(
    Math.max(0, invoice.summary.subtotalMrp - invoice.summary.netPayable)
  );
  const totalGstTax = round2(invoice.summary.cgstTotal + invoice.summary.sgstTotal);
  const isWholesale = invoice.billTier === 'doctor';

  return (
    <div className="print-receipt-overlay fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 md:backdrop-blur-xs p-2 sm:p-4">
      <div
        className={`print-receipt-dialog sale-bill-enter w-full ${
          printFormat === 'a4'
            ? 'max-w-[920px]'
            : printFormat === 'a6'
            ? 'max-w-[900px]'
            : 'max-w-md'
        } bg-surface-container-lowest rounded-xl border border-outline-variant shadow-2xl flex flex-col max-h-[94vh]`}
      >
        {/* Top Modal Action Bar */}
        <div className="no-print px-3 sm:px-4 py-2.5 bg-[#002541] text-white flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-t-xl">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="material-symbols-outlined text-[19px] text-emerald-300 shrink-0">
                verified
              </span>
              <span className="font-bold text-[14px] tracking-tight truncate">
                Invoice #{invoice.invoiceNo}
              </span>
              <span className="text-[11px] font-mono text-white/70 shrink-0">
                · {invoice.dateStr}
              </span>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Receipt"
              className="sm:hidden min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg hover:bg-white/15 cursor-pointer shrink-0"
            >
              <span className="material-symbols-outlined text-[20px]">close</span>
            </button>
          </div>
          <div className="flex items-center gap-2">
            <div className="grid grid-cols-3 sm:inline-flex w-full sm:w-auto rounded-lg bg-white/10 p-0.5 font-mono text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setPrintFormat('a4')}
                className={`min-h-[36px] sm:min-h-0 px-2.5 sm:px-3 py-1 rounded-md cursor-pointer transition-colors whitespace-nowrap text-center ${
                  printFormat === 'a4'
                    ? 'bg-white text-[#002541] font-bold shadow-xs'
                    : 'text-white/85 hover:text-white'
                }`}
              >
                <span className="sm:hidden">A4</span>
                <span className="hidden sm:inline">A4 Tax Invoice</span>
              </button>
              <button
                type="button"
                onClick={() => setPrintFormat('a6')}
                className={`min-h-[36px] sm:min-h-0 px-2.5 sm:px-3 py-1 rounded-md cursor-pointer transition-colors whitespace-nowrap text-center ${
                  printFormat === 'a6'
                    ? 'bg-white text-[#002541] font-bold shadow-xs'
                    : 'text-white/85 hover:text-white'
                }`}
              >
                <span className="sm:hidden">A6 Whl</span>
                <span className="hidden sm:inline">A6 Wholesale</span>
              </button>
              <button
                type="button"
                onClick={() => setPrintFormat('thermal')}
                className={`min-h-[36px] sm:min-h-0 px-2.5 sm:px-3 py-1 rounded-md cursor-pointer transition-colors whitespace-nowrap text-center ${
                  printFormat === 'thermal'
                    ? 'bg-white text-[#002541] font-bold shadow-xs'
                    : 'text-white/85 hover:text-white'
                }`}
              >
                <span className="sm:hidden">3&quot; POS</span>
                <span className="hidden sm:inline">3&quot; Thermal</span>
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Receipt"
              className="hidden sm:flex min-w-[36px] min-h-[36px] items-center justify-center rounded-lg hover:bg-white/15 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[20px]">close</span>
            </button>
          </div>
        </div>

        {/* Live Sale Confirmation Ribbon + 1-Tap Khuraak / Dose Toggle */}
        {(justSold || !isWholesale) && (
          <div className="no-print px-3.5 sm:px-4 py-2 bg-emerald-50 border-b border-emerald-200 flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <div className="flex items-center gap-2 text-[#065f46] font-semibold">
              <span className="material-symbols-outlined text-[18px] text-[#059669] shrink-0">
                {justSold ? 'check_circle' : 'medication'}
              </span>
              {justSold ? (
                <span>
                  Sale Saved &amp; Stock Updated ·{' '}
                  <strong className="font-mono text-[#0b2e4e] tabular-nums">
                    {formatINR(invoice.summary.netPayable)}
                  </strong>{' '}
                  ({tenderLabel})
                </span>
              ) : (
                <span className="text-[#0b2e4e]">
                  Patient Khuraak / Dose Slip (Subah-Dopahar-Raat)
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {!isWholesale && (
                <button
                  type="button"
                  onClick={() => setShowDoseEditor((v) => !v)}
                  className={`min-h-[32px] px-2.5 py-1 rounded-md border font-mono text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                    showDoseEditor || activeDoseEntries.length > 0
                      ? 'bg-[#006763] border-[#003734] text-white'
                      : 'bg-white border-emerald-400 text-[#065f46] hover:bg-emerald-100'
                  }`}
                >
                  <span className="material-symbols-outlined text-[15px]">schedule</span>
                  <span>
                    {activeDoseEntries.length > 0
                      ? `Khuraak (${activeDoseEntries.length})`
                      : '+ Khuraak / Dose'}
                  </span>
                </button>
              )}
              {justSold && (
                <span className="font-mono text-[10.5px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-[#047857] text-white shrink-0">
                  {invoice.saleMode === 'credit' || invoice.tenderChannel === 'khata'
                    ? 'BILLED · KHATA'
                    : 'PAID · BILLED'}
                </span>
              )}
            </div>
          </div>
        )}

        {/* Inline Patient Khuraak / Dose Selector Panel */}
        {showDoseEditor && (
          <div className="no-print px-3.5 sm:px-4 py-2.5 bg-[#F6FAF9] border-b border-slate-200 flex flex-col gap-2 max-h-56 overflow-y-auto">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11.5px] font-bold text-[#0b2e4e]">
                Mareez ko batane ke liye Khuraak chunein (Print &amp; WhatsApp mein dikhega):
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleAutoFillDoses}
                  className="px-2.5 py-1 rounded bg-[#006763] text-white font-mono text-[10.5px] font-bold cursor-pointer"
                >
                  Auto-Suggest
                </button>
                {activeDoseEntries.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setDoseMap({})}
                    className="px-2 py-1 rounded border border-slate-300 bg-white text-slate-600 font-mono text-[10.5px] font-semibold cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              {invoice.items.map((it, idx) => {
                const current = doseMap[idx] ?? { pattern: '', meal: 'after' as const };
                return (
                  <div
                    key={idx}
                    className="p-2 rounded-lg bg-white border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                  >
                    <span className="font-bold text-[#0b2e4e] min-w-[140px] truncate">
                      {idx + 1}. {it.medicine.name}
                    </span>
                    <div className="flex flex-wrap items-center gap-1 font-mono">
                      {(['1-0-1', '1-1-1', '0-0-1', '1-0-0', 'SOS'] as const).map((pat) => (
                        <button
                          key={pat}
                          type="button"
                          onClick={() =>
                            setDoseMap((prev) => ({
                              ...prev,
                              [idx]: {
                                pattern: current.pattern === pat ? '' : pat,
                                meal: prev[idx]?.meal ?? suggestItemDose(it.medicine.name, it.medicine.salt).meal,
                              },
                            }))
                          }
                          className={`px-2 py-1 rounded border text-[10.5px] font-bold cursor-pointer ${
                            current.pattern === pat
                              ? 'bg-[#0b2e4e] border-[#0b2e4e] text-white'
                              : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {pat}
                        </button>
                      ))}
                      {current.pattern && (
                        <button
                          type="button"
                          onClick={() =>
                            setDoseMap((prev) => ({
                              ...prev,
                              [idx]: {
                                pattern: current.pattern,
                                meal: current.meal === 'after' ? 'before' : 'after',
                              },
                            }))
                          }
                          className={`px-2 py-1 rounded border text-[10.5px] font-bold cursor-pointer ${
                            current.meal === 'before'
                              ? 'bg-amber-100 border-amber-300 text-amber-900'
                              : 'bg-emerald-50 border-emerald-300 text-emerald-900'
                          }`}
                        >
                          {current.meal === 'before' ? 'Khane Se Pehle' : 'Khane Ke Baad'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Print Copy & Party GST/DL Toolbar (A4 & A6) */}
        {(printFormat === 'a4' || printFormat === 'a6') && (
          <div className="no-print px-4 py-2 bg-slate-100 border-b border-slate-200 flex flex-col gap-2 text-[11px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-3 font-mono">
                <span className="font-bold text-slate-600">Copy:</span>
                {(
                  [
                    'Original for Buyer',
                    'Duplicate for Transporter',
                    'Supplier Copy',
                  ] as PrintCopyType[]
                ).map((label) => (
                  <label
                    key={label}
                    className="inline-flex items-center gap-1.5 cursor-pointer text-slate-800 font-medium"
                  >
                    <input
                      type="radio"
                      name="invoiceCopyType"
                      checked={copyType === label}
                      onChange={() => setCopyType(label)}
                      className="accent-[#002541] cursor-pointer"
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowBuyerMetaEditor((v) => !v)}
                  className="min-h-[36px] md:min-h-0 px-2.5 py-1 rounded border border-slate-300 bg-white text-slate-700 font-mono text-[11px] font-semibold hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                >
                  {showBuyerMetaEditor ? 'Hide Party GST/DL' : '+ Party GSTIN / Address'}
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="min-h-[36px] md:min-h-0 px-3 py-1 rounded bg-[#002541] text-white font-mono text-[11px] font-bold flex items-center gap-1 cursor-pointer hover:bg-[#0b3b60] whitespace-nowrap"
                >
                  <span className="material-symbols-outlined text-[15px]">print</span>
                  <span>
                    Print <span className="hidden md:inline">[Ctrl+P]</span>
                  </span>
                </button>
              </div>
            </div>

            {showBuyerMetaEditor && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1.5 border-t border-slate-200">
                <input
                  type="text"
                  value={buyerMeta.address}
                  onChange={(e) => updateBuyerMeta({ address: e.target.value })}
                  placeholder="Buyer Address / Town (e.g. Rudrapur, Deoria)"
                  className="h-10 md:h-8 px-2.5 rounded border border-slate-300 bg-white text-[11px] text-slate-900"
                />
                <input
                  type="text"
                  value={buyerMeta.gstin}
                  onChange={(e) => updateBuyerMeta({ gstin: e.target.value.toUpperCase() })}
                  placeholder="Buyer GSTIN (optional)"
                  className="h-10 md:h-8 px-2.5 rounded border border-slate-300 bg-white font-mono text-[11px] text-slate-900 uppercase"
                />
                <input
                  type="text"
                  value={buyerMeta.dlNo}
                  onChange={(e) => updateBuyerMeta({ dlNo: e.target.value.toUpperCase() })}
                  placeholder="Buyer D.L. No. (optional)"
                  className="h-10 md:h-8 px-2.5 rounded border border-slate-300 bg-white font-mono text-[11px] text-slate-900 uppercase"
                />
              </div>
            )}
          </div>
        )}

        {/* Paper Sheet Preview Desk */}
        <div className="print-receipt-body flex-1 overflow-y-auto p-3 sm:p-5 bg-slate-200/75">
          {printFormat === 'a4' ? (
            /* =========================================================
               AUTHENTIC A4 GST TAX INVOICE (Continuous Framed Grid)
               ========================================================= */
            <div className="print-a4-invoice bg-white border-[1.5px] border-slate-900 text-slate-900 shadow-md mx-auto w-full max-w-[840px] flex flex-col">
              {/* Top Statutory Strip */}
              <div className="grid grid-cols-3 items-center px-3 py-1 bg-[#f1f5f9] border-b border-slate-800 text-[10px] font-mono">
                <span className="font-semibold text-slate-700">
                  GSTIN: {storeGstin}
                </span>
                <span className="text-center font-bold text-[12px] tracking-[0.14em] text-[#002541] uppercase font-sans">
                  GST Tax Invoice
                </span>
                <span className="text-right font-semibold text-slate-700 uppercase">
                  {copyType}
                </span>
              </div>

              {/* Seller Masthead + Invoice Metadata Grid */}
              <div className="grid grid-cols-12 border-b border-slate-800">
                <div className="col-span-12 sm:col-span-7 px-3.5 py-2.5 sm:border-r border-slate-800">
                  <div className="font-bold text-[21px] text-[#002541] uppercase tracking-tight leading-none">
                    {storeName}
                  </div>
                  <div className="text-[11px] font-semibold text-slate-600 mt-1">
                    {storeTagline} · {storeAddress}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-0.5 font-mono text-[10px] text-slate-800">
                    <span>
                      Mob: <strong>{storePhone}</strong>
                    </span>
                    <span>
                      D.L. No.: <strong>{storeDlNo}</strong>
                    </span>
                    <span>
                      State: <strong>{storeState}</strong>
                    </span>
                  </div>
                </div>

                <div className="col-span-12 sm:col-span-5 border-t sm:border-t-0 border-slate-800 font-mono text-[10.5px] tabular-nums divide-y divide-slate-300">
                  <div className="grid grid-cols-2 px-3 py-1.5 bg-slate-50/70">
                    <span className="text-slate-600">Invoice No.</span>
                    <span className="text-right font-bold text-[#002541] text-[12px]">
                      #{invoice.invoiceNo}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 px-3 py-1.5">
                    <span className="text-slate-600">Date &amp; Time</span>
                    <span className="text-right font-semibold">
                      {invoice.dateStr} · {invoice.timeStr}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 px-3 py-1.5">
                    <span className="text-slate-600">Bill Type</span>
                    <span className="text-right font-bold uppercase text-[#002541]">
                      {isWholesale ? 'Wholesale / B2B' : 'Retail Counter'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 px-3 py-1.5">
                    <span className="text-slate-600">Payment Mode</span>
                    <span className="text-right font-bold text-[#006b53]">
                      {tenderLabel}
                    </span>
                  </div>
                </div>
              </div>

              {/* Buyer / Billed To Partition */}
              <div className="grid grid-cols-12 border-b border-slate-800 px-3.5 py-2 bg-slate-50/50 text-[11px]">
                <div className="col-span-12 sm:col-span-8">
                  <div className="text-[9.5px] font-mono font-bold uppercase tracking-wider text-slate-500">
                    Billed To (Party / Buyer)
                  </div>
                  <div className="flex flex-wrap items-baseline gap-x-3 mt-0.5">
                    <span className="font-bold text-[14px] text-[#002541]">
                      M/s {partyDisplayName}
                    </span>
                    <span className="font-mono text-[10.5px] text-slate-700">
                      Mob: <strong>{invoice.customer.phone}</strong>
                    </span>
                  </div>
                  {invCfg.showPartyGstinOnPrint && (buyerMeta.address || buyerMeta.gstin || buyerMeta.dlNo) && (
                    <div className="mt-0.5 font-mono text-[10px] text-slate-700 flex flex-wrap gap-x-3">
                      {buyerMeta.address && <span>Addr: {buyerMeta.address}</span>}
                      {buyerMeta.gstin && <span>GSTIN: {buyerMeta.gstin}</span>}
                      {buyerMeta.dlNo && <span>D.L.: {buyerMeta.dlNo}</span>}
                    </div>
                  )}
                </div>
                <div className="col-span-12 sm:col-span-4 sm:text-right font-mono text-[10px] text-slate-700 flex flex-col justify-center mt-1 sm:mt-0">
                  <div>
                    Series: <strong>{invoice.series}</strong> · Items:{' '}
                    <strong>{invoice.items.length}</strong>
                  </div>
                  <div>
                    Place of Supply: <strong>{storeState}</strong>
                  </div>
                </div>
              </div>

              {/* Itemized GST Medicine Grid */}
              <div className="w-full overflow-x-auto">
                <table className="w-full table-fixed text-[10px] tabular-nums border-collapse">
                  <colgroup>
                    <col className="w-[4%]" />
                    <col className="w-[23%]" />
                    <col className="w-[5.5%]" />
                    <col className="w-[6%]" />
                    <col className="w-[8.5%]" />
                    <col className="w-[5.5%]" />
                    <col className="w-[5.5%]" />
                    <col className="w-[4.5%]" />
                    <col className="w-[6.5%]" />
                    <col className="w-[7%]" />
                    <col className="w-[5%]" />
                    <col className="w-[7.5%]" />
                    <col className="w-[4.5%]" />
                    <col className="w-[7%]" />
                  </colgroup>
                  <thead>
                    <tr className="bg-[#eaf0f6] border-b border-slate-800 font-mono text-[9px] text-[#002541] uppercase">
                      <th className="py-1.5 px-1 border-r border-slate-400 text-center">S.No</th>
                      <th className="py-1.5 px-1.5 border-r border-slate-400 text-left">
                        Item Description
                      </th>
                      <th className="py-1.5 px-1 border-r border-slate-400 text-left">HSN</th>
                      <th className="py-1.5 px-1 border-r border-slate-400 text-left">Pack</th>
                      <th className="py-1.5 px-1 border-r border-slate-400 text-left">Batch</th>
                      <th className="py-1.5 px-1 border-r border-slate-400 text-left">Exp</th>
                      <th className="py-1.5 px-1 border-r border-slate-400 text-right">Qty</th>
                      <th className="py-1.5 px-1 border-r border-slate-400 text-right">Free</th>
                      <th className="py-1.5 px-1 border-r border-slate-400 text-right">MRP</th>
                      <th className="py-1.5 px-1 border-r border-slate-400 text-right">Rate</th>
                      <th className="py-1.5 px-1 border-r border-slate-400 text-right">Dis%</th>
                      <th className="py-1.5 px-1 border-r border-slate-400 text-right">Taxable</th>
                      <th className="py-1.5 px-1 border-r border-slate-400 text-right">GST</th>
                      <th className="py-1.5 px-1.5 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoice.items.map((item, idx) => {
                      const gstSlab = item.batch.batchGstRate ?? item.medicine.gstPct;
                      const unitRate =
                        item.unitRate ?? getBatchTierRate(item.batch, invoice.billTier ?? 'retail');
                      return (
                        <tr
                          key={idx}
                          className="border-b border-slate-200 even:bg-slate-50/60"
                        >
                          <td className="py-1.5 px-1 border-r border-slate-300 text-center font-mono text-slate-600 align-top">
                            {idx + 1}
                          </td>
                          <td className="py-1.5 px-1.5 border-r border-slate-300 align-top">
                            <div className="font-bold text-slate-900 leading-tight">
                              {item.medicine.name}
                            </div>
                            <div className="text-[8.5px] text-slate-500 leading-tight truncate">
                              {item.medicine.salt} · {item.medicine.manufacturer}
                            </div>
                          </td>
                          <td className="py-1.5 px-1 border-r border-slate-300 font-mono text-slate-700 align-top whitespace-nowrap">
                            {item.medicine.hsn || '3004'}
                          </td>
                          <td className="py-1.5 px-1 border-r border-slate-300 font-mono align-top whitespace-nowrap">
                            {item.medicine.packSize}
                            {item.medicine.packUnit}
                          </td>
                          <td className="py-1.5 px-1 border-r border-slate-300 font-mono align-top truncate">
                            {item.batch.batchNo}
                          </td>
                          <td className="py-1.5 px-1 border-r border-slate-300 font-mono align-top whitespace-nowrap">
                            {item.batch.expiry}
                          </td>
                          <td className="py-1.5 px-1 border-r border-slate-300 text-right font-mono font-bold align-top whitespace-nowrap">
                            {item.strips}
                            {item.looseTabs > 0 ? `+${item.looseTabs}T` : ''}
                          </td>
                          <td className="py-1.5 px-1 border-r border-slate-300 text-right font-mono align-top">
                            {item.free ?? 0}
                          </td>
                          <td className="py-1.5 px-1 border-r border-slate-300 text-right font-mono text-slate-700 align-top">
                            {item.batch.mrp.toFixed(2)}
                          </td>
                          <td className="py-1.5 px-1 border-r border-slate-300 text-right font-mono font-semibold align-top">
                            {unitRate.toFixed(2)}
                          </td>
                          <td className="py-1.5 px-1 border-r border-slate-300 text-right font-mono align-top">
                            {item.discPct > 0 ? `${round2(item.discPct)}%` : '0%'}
                          </td>
                          <td className="py-1.5 px-1 border-r border-slate-300 text-right font-mono align-top">
                            {item.taxableAmount.toFixed(2)}
                          </td>
                          <td className="py-1.5 px-1 border-r border-slate-300 text-right font-mono align-top">
                            {gstSlab}%
                          </td>
                          <td className="py-1.5 px-1.5 text-right font-mono font-bold text-slate-900 align-top">
                            {item.lineTotalInclTax.toFixed(2)}
                          </td>
                        </tr>
                      );
                    })}

                    {/* Continuous Vertical Grid Spacer for Shorter Invoices */}
                    {invoice.items.length < 8 && (
                      <tr className="h-28 print:h-44">
                        <td className="border-r border-slate-300" />
                        <td className="border-r border-slate-300" />
                        <td className="border-r border-slate-300" />
                        <td className="border-r border-slate-300" />
                        <td className="border-r border-slate-300" />
                        <td className="border-r border-slate-300" />
                        <td className="border-r border-slate-300" />
                        <td className="border-r border-slate-300" />
                        <td className="border-r border-slate-300" />
                        <td className="border-r border-slate-300" />
                        <td className="border-r border-slate-300" />
                        <td className="border-r border-slate-300" />
                        <td className="border-r border-slate-300" />
                        <td />
                      </tr>
                    )}
                  </tbody>
                  <tfoot>
                    <tr className="bg-[#f1f5f9] border-t border-b border-slate-800 font-mono text-[10px] font-bold text-[#002541]">
                      <td colSpan={6} className="py-1.5 px-2 border-r border-slate-400 text-right uppercase">
                        Total ({invoice.items.length} Items)
                      </td>
                      <td className="py-1.5 px-1 border-r border-slate-400 text-right whitespace-nowrap">
                        {invoice.summary.totalStrips}
                        {invoice.summary.totalLooseTabs > 0
                          ? `+${invoice.summary.totalLooseTabs}T`
                          : ''}
                      </td>
                      <td className="py-1.5 px-1 border-r border-slate-400 text-right">
                        {totalFreeQty}
                      </td>
                      <td colSpan={3} className="py-1.5 px-1 border-r border-slate-400 text-right text-slate-600 font-normal">
                        MRP {formatINR(invoice.summary.subtotalMrp)}
                      </td>
                      <td className="py-1.5 px-1 border-r border-slate-400 text-right">
                        {invoice.summary.taxableValue.toFixed(2)}
                      </td>
                      <td className="py-1.5 px-1 border-r border-slate-400 text-right">
                        —
                      </td>
                      <td className="py-1.5 px-1.5 text-right">
                        {invoice.summary.exactGrandTotal.toFixed(2)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* Statutory Bottom Grid: GST Breakdown + Totals + Signatory */}
              <div className="grid grid-cols-12">
                {/* Left 7 Cols: Slab-Wise GST Table + Amount in Words + Terms */}
                <div className="col-span-12 sm:col-span-7 sm:border-r border-slate-800 flex flex-col justify-between">
                  <div className="p-2.5 border-b border-slate-300">
                    <div className="font-mono text-[9.5px] font-bold uppercase text-[#002541] mb-1">
                      GST Slab Summary (Tax Included in Rate)
                    </div>
                    <table className="w-full font-mono text-[9.5px] tabular-nums border-collapse border border-slate-300">
                      <thead>
                        <tr className="bg-slate-100 text-slate-700 border-b border-slate-300">
                          <th className="py-1 px-1.5 border-r border-slate-300 text-left">GST %</th>
                          <th className="py-1 px-1.5 border-r border-slate-300 text-right">Taxable</th>
                          <th className="py-1 px-1.5 border-r border-slate-300 text-right">CGST</th>
                          <th className="py-1 px-1.5 border-r border-slate-300 text-right">SGST</th>
                          <th className="py-1 px-1.5 text-right">Total Tax</th>
                        </tr>
                      </thead>
                      <tbody>
                        {computedSlabs.map((g) => (
                          <tr key={g.rate} className="border-b border-slate-200">
                            <td className="py-0.5 px-1.5 border-r border-slate-300 font-bold">
                              {g.rate}%
                            </td>
                            <td className="py-0.5 px-1.5 border-r border-slate-300 text-right">
                              {g.taxable.toFixed(2)}
                            </td>
                            <td className="py-0.5 px-1.5 border-r border-slate-300 text-right">
                              {g.cgst.toFixed(2)}
                            </td>
                            <td className="py-0.5 px-1.5 border-r border-slate-300 text-right">
                              {g.sgst.toFixed(2)}
                            </td>
                            <td className="py-0.5 px-1.5 text-right font-semibold">
                              {g.totalTax.toFixed(2)}
                            </td>
                          </tr>
                        ))}
                        <tr className="bg-slate-50 font-bold text-[#002541]">
                          <td className="py-1 px-1.5 border-r border-slate-300">Total</td>
                          <td className="py-1 px-1.5 border-r border-slate-300 text-right">
                            {invoice.summary.taxableValue.toFixed(2)}
                          </td>
                          <td className="py-1 px-1.5 border-r border-slate-300 text-right">
                            {invoice.summary.cgstTotal.toFixed(2)}
                          </td>
                          <td className="py-1 px-1.5 border-r border-slate-300 text-right">
                            {invoice.summary.sgstTotal.toFixed(2)}
                          </td>
                          <td className="py-1 px-1.5 text-right">
                            {totalGstTax.toFixed(2)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  <div className="px-2.5 py-2 border-b border-slate-300 bg-slate-50/60">
                    <div className="text-[9px] font-mono uppercase text-slate-500 font-bold">
                      Amount Chargeable (In Words)
                    </div>
                    <div className="text-[11px] font-bold text-[#002541] mt-0.5">
                      INR {numberToIndianWords(invoice.summary.netPayable)}
                    </div>
                  </div>

                  <div className="p-2.5 text-[9px] text-slate-600 leading-snug">
                    <div className="font-mono font-bold text-slate-800 mb-0.5">
                      UPI / Bank: {storeName} · UPI: {storeUpiId}
                    </div>
                    <div>Terms: {storeTerms}</div>
                  </div>
                </div>

                {/* Right 5 Cols: Financial Totals & Signatory */}
                <div className="col-span-12 sm:col-span-5 border-t sm:border-t-0 border-slate-800 flex flex-col justify-between">
                  <div className="p-2.5 font-mono text-[10.5px] tabular-nums flex flex-col gap-1">
                    <div className="flex justify-between">
                      <span className="text-slate-600">Sub Total (Rate × Qty):</span>
                      <span className="font-semibold">{formatINR(totalGrossAmount)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Less: Item Discount:</span>
                      <span className="text-emerald-700 font-semibold">
                        -{formatINR(invoice.summary.itemDiscountTotal)}
                      </span>
                    </div>
                    {invoice.summary.billDiscountAmount > 0 && (
                      <div className="flex justify-between">
                        <span className="text-slate-600">
                          Less: Bill Discount
                          {invoice.billDiscount?.mode === 'pct' && invoice.billDiscount.value > 0
                            ? ` (${invoice.billDiscount.value}%)`
                            : ''}
                          :
                        </span>
                        <span className="text-emerald-700 font-semibold">
                          -{formatINR(invoice.summary.billDiscountAmount)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between border-t border-slate-200 pt-1">
                      <span className="text-slate-600">Taxable Value:</span>
                      <span>{formatINR(invoice.summary.taxableValue)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">CGST + SGST (Incl.):</span>
                      <span>{formatINR(totalGstTax)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Round Off:</span>
                      <span>
                        {invoice.summary.roundOff >= 0 ? '+' : ''}
                        {invoice.summary.roundOff.toFixed(2)}
                      </span>
                    </div>
                  </div>

                  <div>
                    <div className="px-3 py-2 bg-[#eaf0f6] border-y border-slate-800 flex items-center justify-between font-mono tabular-nums">
                      <span className="text-[12px] font-bold uppercase text-[#002541]">
                        Net Payable
                      </span>
                      <span className="text-[17px] font-bold text-[#002541]">
                        {formatINR(invoice.summary.netPayable)}
                      </span>
                    </div>
                    {invCfg.showMrpSavings && mrpSavings > 0 && !isWholesale && (
                      <div className="px-3 py-1 bg-emerald-50 border-b border-slate-300 font-mono text-[9.5px] font-bold text-emerald-800 text-right">
                        Total Savings on MRP: {formatINR(mrpSavings)}
                      </div>
                    )}
                    {invCfg.showSignatory && (
                      <div className="grid grid-cols-2 px-2.5 pt-8 pb-2 text-[9.5px] font-mono text-slate-700">
                        <div className="flex items-end">
                          <span className="border-t border-slate-400 pt-0.5 pr-2">
                            Receiver&apos;s Sign
                          </span>
                        </div>
                        <div className="text-right">
                          <div className="font-bold text-[#002541] mb-4 text-[9.5px]">
                            For {storeName}
                          </div>
                          <span className="border-t border-slate-400 pt-0.5 pl-2">
                            Authorised Signatory
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {activeDoseEntries.length > 0 && (
                <div className="border-t border-slate-800 px-3 py-2 bg-[#f8fafc] text-[10px]">
                  <div className="font-bold text-[#002541] uppercase tracking-wide mb-1">
                    Patient Khuraak / Dose Guide (☀️ Subah · 🌤️ Dopahar · 🌙 Raat)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 font-mono">
                    {activeDoseEntries.map(({ item, idx, dose }) => (
                      <div key={idx} className="flex items-center justify-between gap-2 border border-slate-200 bg-white px-2 py-1 rounded">
                        <span className="font-sans font-bold text-slate-900 truncate">
                          {item.medicine.name}
                        </span>
                        <span className="text-[#006763] font-bold shrink-0">
                          {formatDoseLabel(dose.pattern, dose.meal)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : printFormat === 'a6' ? (
            /* =========================================================
               AUTHENTIC A6 WHOLESALE FORM (148mm × 105mm, Exact 14 Cols)
               ========================================================= */
            <div className="print-a6-invoice bg-white border-[1.5px] border-slate-900 text-slate-900 shadow-md mx-auto w-full max-w-[840px] flex flex-col">
              {/* Top Bar */}
              <div className="grid grid-cols-3 items-center px-2.5 py-0.5 bg-[#f1f5f9] border-b border-slate-800 text-[9px] print:text-[7.5px] font-mono">
                <span className="font-semibold text-slate-700">
                  GSTIN: {storeGstin}
                </span>
                <span className="text-center font-bold text-[10.5px] print:text-[8.5px] tracking-[0.12em] text-[#002541] uppercase font-sans">
                  {isWholesale ? 'Wholesale Tax Invoice' : 'Tax Invoice'}
                </span>
                <span className="text-right font-semibold text-slate-700 uppercase">
                  {copyType}
                </span>
              </div>

              {/* Compact Unified Supplier + Buyer + Invoice Info Header */}
              <div className="grid grid-cols-12 border-b border-slate-800 text-[10px] print:text-[7.5px]">
                <div className="col-span-6 px-2.5 py-1.5 border-r border-slate-800">
                  <div className="font-bold text-[15px] print:text-[11px] text-[#002541] uppercase tracking-tight leading-none">
                    {storeName}
                  </div>
                  <div className="text-[9.5px] print:text-[7px] text-slate-700 mt-0.5 leading-tight">
                    {storeAddress} · Mob: <strong>{storePhone}</strong>
                  </div>
                  <div className="font-mono text-[9px] print:text-[6.8px] text-slate-600 mt-0.5">
                    D.L. No.: {storeDlNo} · {storeState}
                  </div>
                </div>

                <div className="col-span-6 px-2.5 py-1.5 flex flex-col justify-between bg-slate-50/40">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono text-[8.5px] print:text-[6.5px] uppercase text-slate-500 mr-1">
                        Party:
                      </span>
                      <strong className="text-[11px] print:text-[8.5px] text-[#002541]">
                        {partyDisplayName}
                      </strong>
                      <div className="font-mono text-[9px] print:text-[6.8px] text-slate-600 truncate">
                        Mob: {invoice.customer.phone}
                        {invCfg.showPartyGstinOnPrint && buyerMeta.address ? ` · ${buyerMeta.address}` : ''}
                        {invCfg.showPartyGstinOnPrint && buyerMeta.gstin ? ` · GSTIN: ${buyerMeta.gstin}` : ''}
                      </div>
                    </div>
                    <div className="text-right font-mono shrink-0 leading-tight">
                      <div className="text-[10.5px] print:text-[8px] font-bold text-[#002541]">
                        #{invoice.invoiceNo}
                      </div>
                      <div className="text-[8.5px] print:text-[6.5px] text-slate-600">
                        {invoice.dateStr} {invoice.timeStr}
                      </div>
                      <div className="text-[8.5px] print:text-[6.5px] font-bold text-[#006b53]">
                        {tenderLabel}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Exact 14-Column Wholesale Table: Srno., Description, Qty, Free, MRP, Pack, Batch, Exp, HSN, Rate, Dis, GST, Amount, Net */}
              <div className="w-full overflow-x-auto">
                <table className="w-full table-fixed text-[9.5px] print:text-[6.8px] tabular-nums border-collapse">
                  <colgroup>
                    <col className="w-[3.5%]" />
                    <col className="w-[20.5%]" />
                    <col className="w-[5%]" />
                    <col className="w-[4%]" />
                    <col className="w-[6.5%]" />
                    <col className="w-[5.5%]" />
                    <col className="w-[8.5%]" />
                    <col className="w-[5.5%]" />
                    <col className="w-[5.5%]" />
                    <col className="w-[7%]" />
                    <col className="w-[5%]" />
                    <col className="w-[4.5%]" />
                    <col className="w-[9.5%]" />
                    <col className="w-[9.5%]" />
                  </colgroup>
                  <thead>
                    <tr className="bg-[#eaf0f6] border-b border-slate-800 font-mono text-[8.5px] print:text-[6.4px] text-[#002541]">
                      <th className="py-1 px-0.5 border-r border-slate-400 text-center">Srno.</th>
                      <th className="py-1 px-1 border-r border-slate-400 text-left">Description</th>
                      <th className="py-1 px-0.5 border-r border-slate-400 text-right">Qty</th>
                      <th className="py-1 px-0.5 border-r border-slate-400 text-right">Free</th>
                      <th className="py-1 px-0.5 border-r border-slate-400 text-right">MRP</th>
                      <th className="py-1 px-0.5 border-r border-slate-400 text-left">Pack</th>
                      <th className="py-1 px-0.5 border-r border-slate-400 text-left">Batch</th>
                      <th className="py-1 px-0.5 border-r border-slate-400 text-left">Exp</th>
                      <th className="py-1 px-0.5 border-r border-slate-400 text-left">HSN</th>
                      <th className="py-1 px-0.5 border-r border-slate-400 text-right">Rate</th>
                      <th className="py-1 px-0.5 border-r border-slate-400 text-right">Dis</th>
                      <th className="py-1 px-0.5 border-r border-slate-400 text-right">GST</th>
                      <th className="py-1 px-0.5 border-r border-slate-400 text-right">Amount</th>
                      <th className="py-1 px-1 text-right">Net</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoice.items.map((item, idx) => {
                      const gstSlab = item.batch.batchGstRate ?? item.medicine.gstPct;
                      const unitRate =
                        item.unitRate ?? getBatchTierRate(item.batch, invoice.billTier ?? 'retail');
                      const qtyFactor = getEffectiveQty(
                        item.strips,
                        item.looseTabs,
                        item.medicine.packSize
                      );
                      const grossAmount = item.baseAmount ?? round2(unitRate * qtyFactor);
                      const freeQty = item.free ?? 0;
                      return (
                        <tr
                          key={idx}
                          className="border-b border-slate-200 even:bg-slate-50/60"
                        >
                          <td className="py-1 px-0.5 border-r border-slate-300 text-center font-mono text-slate-600">
                            {idx + 1}
                          </td>
                          <td className="py-1 px-1 border-r border-slate-300 font-bold text-slate-900 truncate">
                            {item.medicine.name}
                          </td>
                          <td className="py-1 px-0.5 border-r border-slate-300 text-right font-mono font-bold whitespace-nowrap">
                            {item.strips}
                            {item.looseTabs > 0 ? `+${item.looseTabs}T` : ''}
                          </td>
                          <td className="py-1 px-0.5 border-r border-slate-300 text-right font-mono">
                            {freeQty}
                          </td>
                          <td className="py-1 px-0.5 border-r border-slate-300 text-right font-mono text-slate-700">
                            {item.batch.mrp.toFixed(2)}
                          </td>
                          <td className="py-1 px-0.5 border-r border-slate-300 font-mono whitespace-nowrap">
                            {item.medicine.packSize}
                            {item.medicine.packUnit}
                          </td>
                          <td className="py-1 px-0.5 border-r border-slate-300 font-mono truncate">
                            {item.batch.batchNo}
                          </td>
                          <td className="py-1 px-0.5 border-r border-slate-300 font-mono whitespace-nowrap">
                            {item.batch.expiry}
                          </td>
                          <td className="py-1 px-0.5 border-r border-slate-300 font-mono text-slate-700 whitespace-nowrap">
                            {item.medicine.hsn || '3004'}
                          </td>
                          <td className="py-1 px-0.5 border-r border-slate-300 text-right font-mono font-semibold">
                            {unitRate.toFixed(2)}
                          </td>
                          <td className="py-1 px-0.5 border-r border-slate-300 text-right font-mono">
                            {item.discPct > 0 ? `${round2(item.discPct)}%` : '0%'}
                          </td>
                          <td className="py-1 px-0.5 border-r border-slate-300 text-right font-mono">
                            {gstSlab}%
                          </td>
                          <td className="py-1 px-0.5 border-r border-slate-300 text-right font-mono">
                            {grossAmount.toFixed(2)}
                          </td>
                          <td className="py-1 px-1 text-right font-mono font-bold text-slate-900">
                            {item.lineTotalInclTax.toFixed(2)}
                          </td>
                        </tr>
                      );
                    })}

                    {/* Continuous Vertical Grid Spacer for A6 Proportion */}
                    {invoice.items.length < 5 && (
                      <tr className="h-20 print:h-16">
                        <td className="border-r border-slate-300" />
                        <td className="border-r border-slate-300" />
                        <td className="border-r border-slate-300" />
                        <td className="border-r border-slate-300" />
                        <td className="border-r border-slate-300" />
                        <td className="border-r border-slate-300" />
                        <td className="border-r border-slate-300" />
                        <td className="border-r border-slate-300" />
                        <td className="border-r border-slate-300" />
                        <td className="border-r border-slate-300" />
                        <td className="border-r border-slate-300" />
                        <td className="border-r border-slate-300" />
                        <td className="border-r border-slate-300" />
                        <td />
                      </tr>
                    )}
                  </tbody>
                  <tfoot>
                    <tr className="bg-[#f1f5f9] border-t border-b border-slate-800 font-mono text-[9px] print:text-[6.8px] font-bold text-[#002541]">
                      <td colSpan={2} className="py-1 px-1.5 border-r border-slate-400 text-right uppercase">
                        Total ({invoice.items.length} Items)
                      </td>
                      <td className="py-1 px-0.5 border-r border-slate-400 text-right whitespace-nowrap">
                        {invoice.summary.totalStrips}
                        {invoice.summary.totalLooseTabs > 0
                          ? `+${invoice.summary.totalLooseTabs}T`
                          : ''}
                      </td>
                      <td className="py-1 px-0.5 border-r border-slate-400 text-right">
                        {totalFreeQty}
                      </td>
                      <td colSpan={8} className="py-1 px-1 border-r border-slate-400 text-right text-slate-600 font-normal">
                        Taxable {invoice.summary.taxableValue.toFixed(2)} · GST {totalGstTax.toFixed(2)}
                      </td>
                      <td className="py-1 px-0.5 border-r border-slate-400 text-right">
                        {totalGrossAmount.toFixed(2)}
                      </td>
                      <td className="py-1 px-1 text-right">
                        {invoice.summary.exactGrandTotal.toFixed(2)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* Compact Unified A6 Footer */}
              <div className="grid grid-cols-12 text-[9px] print:text-[6.8px]">
                <div className="col-span-7 border-r border-slate-800 px-2.5 py-1.5 flex flex-col justify-between gap-1">
                  <div>
                    <div className="font-mono font-bold text-[#002541]">
                      GST Breakup (Incl.): Taxable {formatINR(invoice.summary.taxableValue)} · CGST{' '}
                      {formatINR(invoice.summary.cgstTotal)} + SGST{' '}
                      {formatINR(invoice.summary.sgstTotal)}
                    </div>
                    <div className="font-semibold text-slate-800 mt-0.5">
                      In Words: INR {numberToIndianWords(invoice.summary.netPayable)}
                    </div>
                  </div>
                  <div className="flex items-end justify-between gap-2 pt-2 border-t border-slate-200 text-slate-600">
                    <span className="leading-tight">
                      E.&amp;O.E. · Subject to Deoria Jurisdiction · Goods checked before delivery.
                    </span>
                    <span className="font-mono border-t border-slate-400 pt-0.5 shrink-0 text-slate-700">
                      Receiver&apos;s Sign
                    </span>
                  </div>
                </div>

                <div className="col-span-5 flex flex-col justify-between">
                  <div className="px-2.5 py-1.5 font-mono tabular-nums flex flex-col gap-0.5">
                    <div className="flex justify-between">
                      <span className="text-slate-600">Gross Amount:</span>
                      <span>{formatINR(totalGrossAmount)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Total Discount:</span>
                      <span className="text-emerald-700 font-semibold">
                        -{formatINR(round2(invoice.summary.itemDiscountTotal + invoice.summary.billDiscountAmount))}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Round Off:</span>
                      <span>
                        {invoice.summary.roundOff >= 0 ? '+' : ''}
                        {invoice.summary.roundOff.toFixed(2)}
                      </span>
                    </div>
                  </div>
                  <div className="px-2.5 py-1 bg-[#eaf0f6] border-y border-slate-800 flex items-center justify-between font-mono tabular-nums">
                    <span className="font-bold uppercase text-[#002541]">Net Payable</span>
                    <span className="text-[13px] print:text-[10px] font-bold text-[#002541]">
                      {formatINR(invoice.summary.netPayable)}
                    </span>
                  </div>
                  <div className="px-2.5 pt-3 pb-1 text-right font-mono font-bold text-[#002541]">
                    {invCfg.showSignatory ? `For ${storeName} (Auth. Sign.)` : storeName}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* =========================================================
               THERMAL POS RECEIPT (Configurable 58mm / 80mm Roll Format)
               ========================================================= */
            <div
              className={`print-thermal-invoice bg-white border border-slate-300 font-mono text-slate-900 shadow-md mx-auto ${
                thCfg.paperWidth === '58mm'
                  ? 'print-thermal-58 max-w-[244px] p-2.5'
                  : 'max-w-[330px] p-4'
              } ${
                thCfg.fontSize === 'compact'
                  ? 'text-[9.5px]'
                  : thCfg.fontSize === 'large'
                  ? 'text-[12.5px]'
                  : 'text-[11px]'
              }`}
            >
              <div
                className={`border-b border-dashed border-slate-400 pb-2 mb-2 ${
                  thCfg.headerStyle === 'bold' ? 'text-center' : 'text-left'
                }`}
              >
                <div
                  className={`font-bold text-[#002541] uppercase tracking-wide ${
                    thCfg.headerStyle === 'bold' ? 'text-[15px]' : 'text-[13px]'
                  }`}
                >
                  {storeName}
                </div>
                <div className="text-[10px]">
                  {storeAddress} · Mob. {storePhone}
                </div>
                {thCfg.showStoreGstinAndDl && (
                  <div className="text-[9.5px] text-slate-600">
                    DL: {storeDlNo} · GSTIN: {storeGstin}
                  </div>
                )}
                <div className="mt-1 font-bold text-[11px] tracking-wider uppercase">
                  Tax Invoice ({isWholesale ? 'Wholesale' : 'Retail'})
                </div>
              </div>

              <div className="flex justify-between text-[10px] mb-1 tabular-nums">
                <span>
                  Inv: <strong>#{invoice.invoiceNo}</strong>
                </span>
                <span>
                  {invoice.dateStr} {invoice.timeStr}
                </span>
              </div>
              <div className="text-[10px] border-b border-dashed border-slate-400 pb-2 mb-2">
                Party: <strong>{partyDisplayName}</strong> ({invoice.customer.phone})
              </div>

              <table className="w-full text-[10px] tabular-nums mb-2">
                <thead>
                  <tr className="border-b border-dashed border-slate-400 text-left">
                    <th className="py-1">{thCfg.showBatchAndExpiry ? 'Item / Batch' : 'Item'}</th>
                    <th className="py-1 text-right">Qty</th>
                    {thCfg.showMrpColumn && <th className="py-1 text-right">MRP</th>}
                    <th className="py-1 text-right">Amt</th>
                  </tr>
                </thead>
                <tbody>
                  {invoice.items.map((item, idx) => (
                    <tr key={idx} className="border-b border-dotted border-slate-300">
                      <td className="py-1 pr-1.5">
                        <div className="font-bold text-slate-900">{item.medicine.name}</div>
                        {thCfg.showBatchAndExpiry && (
                          <div className="text-[8.5px] text-slate-500">
                            {item.batch.batchNo} · Exp:{item.batch.expiry} · GST{' '}
                            {item.batch.batchGstRate ?? item.medicine.gstPct}%
                          </div>
                        )}
                      </td>
                      <td className="py-1 text-right align-top whitespace-nowrap">
                        {item.strips}S{item.looseTabs > 0 ? `+${item.looseTabs}T` : ''}
                        {item.free && item.free > 0 ? `+${item.free}F` : ''}
                      </td>
                      {thCfg.showMrpColumn && (
                        <td className="py-1 text-right align-top text-slate-600">
                          {item.batch.mrp.toFixed(0)}
                        </td>
                      )}
                      <td className="py-1 text-right align-top font-bold">
                        {item.lineTotalInclTax.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="border-t border-dashed border-slate-400 pt-2 flex flex-col gap-0.5 text-[10px] tabular-nums">
                {thCfg.showDiscountLines && (
                  <>
                    <div className="flex justify-between">
                      <span>Item Discount:</span>
                      <span>-{formatINR(invoice.summary.itemDiscountTotal)}</span>
                    </div>
                    {invoice.summary.billDiscountAmount > 0 && (
                      <div className="flex justify-between">
                        <span>
                          Bill Discount
                          {invoice.billDiscount?.mode === 'pct' && invoice.billDiscount.value > 0
                            ? ` (${invoice.billDiscount.value}%)`
                            : ''}
                          :
                        </span>
                        <span>-{formatINR(invoice.summary.billDiscountAmount)}</span>
                      </div>
                    )}
                  </>
                )}
                {thCfg.showGstBreakup && (
                  <>
                    <div className="flex justify-between">
                      <span>Taxable Value:</span>
                      <span>{formatINR(invoice.summary.taxableValue)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>CGST + SGST (Incl.):</span>
                      <span>{formatINR(totalGstTax)}</span>
                    </div>
                  </>
                )}
                {invoice.summary.roundOff !== 0 && (
                  <div className="flex justify-between">
                    <span>Round Off:</span>
                    <span>
                      {invoice.summary.roundOff >= 0 ? '+' : ''}
                      {invoice.summary.roundOff.toFixed(2)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between text-[13px] font-bold border-y border-dashed border-slate-500 py-1 my-1 text-[#002541]">
                  <span>NET PAYABLE:</span>
                  <span>{formatINR(invoice.summary.netPayable)}</span>
                </div>
                {invCfg.showMrpSavings && mrpSavings > 0 && !isWholesale && (
                  <div className="text-center font-bold text-[10px] text-emerald-800 pb-0.5">
                    You Saved {formatINR(mrpSavings)} on MRP!
                  </div>
                )}
                <div className="flex justify-between text-[10px]">
                  <span>Tender Mode:</span>
                  <span className="uppercase font-bold">{tenderLabel}</span>
                </div>
              </div>

              {thCfg.showQrOnReceipt && (
                <div className="mt-2 pt-2 border-t border-dashed border-slate-300 flex flex-col items-center gap-1">
                  <svg width="72" height="72" viewBox="0 0 36 36" className="text-[#002541]">
                    <rect x="0" y="0" width="36" height="36" fill="#ffffff" />
                    <path
                      fill="currentColor"
                      d="M2 2h10v10H2V2zm2 2v6h6V4H4zm2 2h2v2H6V6zM24 2h10v10H24V2zm2 2v6h6V4h-6zm2 2h2v2h-2V6zM2 24h10v10H2V24zm2 2v6h6v-6H4zm2 2h2v2H6v-2zM14 2h2v4h-2V2zm4 0h4v2h-4V2zm-4 6h4v2h-4V8zm4 4h4v2h-4v-2zm-4 2h2v4h-2v-4zm6 0h2v2h-2v-2zm4 2h4v2h-4v-2zm-10 4h4v2h-4v-2zm6 0h2v4h-2v-4zm4 2h2v2h-2v-2zm4-4h4v4h-4v-4zm-2 6h6v2h-6v-2zm-10 4h4v2h-4v-2zm6 2h2v4h-2v-4zm4 0h4v2h-4v-2zm-12 4h2v2h-2v-2zm4 0h2v2h-2v-2zm10 0h6v2h-6v-2zM2 14h2v4H2v-4zm4 2h4v2H6v-2zm-4 4h6v2H2v-2z"
                    />
                  </svg>
                  <div className="text-[8.5px] text-slate-700 font-bold">
                    UPI: {storeUpiId}
                  </div>
                </div>
              )}

              {activeDoseEntries.length > 0 && (
                <div className="mt-2 pt-2 border-t border-dashed border-slate-400 text-[9.5px]">
                  <div className="font-bold text-[#002541] text-center mb-1 uppercase">
                    Khuraak / Dose Guide
                  </div>
                  <div className="flex flex-col gap-1">
                    {activeDoseEntries.map(({ item, idx, dose }) => (
                      <div key={idx} className="border-b border-dotted border-slate-200 pb-0.5">
                        <div className="font-bold text-slate-900 truncate">{item.medicine.name}</div>
                        <div className="text-[9px] text-[#006763] font-bold">
                          {formatDoseLabel(dose.pattern, dose.meal)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {thCfg.footerNote.trim() && (
                <div className="text-center text-[9px] text-slate-600 border-t border-dashed border-slate-400 mt-2.5 pt-2">
                  {thCfg.footerNote}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="no-print p-3 border-t border-outline-variant/40 flex flex-col gap-2 bg-surface-container-lowest rounded-b-xl">
          <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#F6FAF9] border border-slate-200">
            <label
              htmlFor="receipt-wa-phone-input"
              className="flex items-center gap-1.5 font-mono text-[11px] font-bold text-[#0b2e4e] shrink-0"
            >
              <span className="material-symbols-outlined text-[16px] text-[#047857]">chat</span>
              <span>Customer WhatsApp No.:</span>
            </label>
            <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-end">
              <input
                id="receipt-wa-phone-input"
                type="tel"
                inputMode="numeric"
                maxLength={12}
                placeholder="10-digit mobile"
                value={waTargetPhone}
                onChange={(e) => {
                  const cleaned = e.target.value.replace(/\D/g, '').slice(0, 12);
                  setWaTargetPhone(cleaned);
                  setWhatsAppSent(false);
                }}
                className="w-40 sm:w-44 h-8 px-2.5 rounded-md border border-slate-300 bg-white font-mono text-[12px] font-bold text-[#0b2e4e] tabular-nums focus:border-[#047857] focus:outline-none"
              />
              {waDisplayPhone && (
                <span className="font-mono text-[11px] font-semibold text-[#047857] tabular-nums whitespace-nowrap">
                  ✓ {waDisplayPhone}
                </span>
              )}
            </div>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="w-full sm:flex-1 min-h-[44px] px-3 py-2 rounded-lg bg-[#002541] hover:bg-[#0b3b60] text-white font-mono text-[12px] font-bold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-[18px]">print</span>
              <span>
                {printFormat === 'a4'
                  ? 'Print A4 GST Invoice'
                  : printFormat === 'a6'
                  ? 'Print A6 Wholesale'
                  : `Print ${thCfg.paperWidth} Thermal Slip`}
                <span className="hidden md:inline"> [Ctrl+P]</span>
              </span>
            </button>
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setWhatsAppSent(true)}
              className="w-full sm:flex-1 min-h-[44px] px-3 py-2 rounded-lg bg-[#047857] hover:bg-[#065f46] text-white font-mono text-[12px] font-bold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-[18px]">
                {whatsAppSent ? 'done_all' : 'chat'}
              </span>
              <span className="tabular-nums">
                {whatsAppSent
                  ? 'WhatsApp Opened'
                  : waPhone
                  ? `Send WhatsApp (${waDisplayPhone})`
                  : 'Send WhatsApp'}
              </span>
            </a>
            <button
              type="button"
              onClick={() => {
                if (navigator.clipboard?.writeText) {
                  void navigator.clipboard.writeText(waText);
                  setCopiedBillText(true);
                  window.setTimeout(() => setCopiedBillText(false), 1800);
                }
              }}
              title="Copy Bill Text"
              className="min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-[#0b2e4e] font-mono text-[12px] font-bold flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
            >
              <span className="material-symbols-outlined text-[17px]">
                {copiedBillText ? 'check' : 'content_copy'}
              </span>
              <span>{copiedBillText ? 'Copied' : 'Copy'}</span>
            </button>
            {justSold && (
              <button
                type="button"
                onClick={onClose}
                className="w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-lg bg-[#0b2e4e] hover:bg-[#0b3b60] active:scale-[0.98] transition-all text-white font-mono text-[12px] font-bold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <span className="material-symbols-outlined text-[18px]">add_shopping_cart</span>
                <span>Done · Next Sale</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

/* 6. Dynamic UPI QR & Held Bills / Notifications Modal */
interface UpiQrModalProps {
  isOpen: boolean;
  amount: number;
  invoiceNo: string;
  upiId?: string;
  waHref?: string;
  waDisplayPhone?: string;
  onClose: () => void;
  onConfirmPaid: () => void;
  isMobileApp?: boolean;
}

export const UpiQrModal: React.FC<UpiQrModalProps> = ({
  isOpen,
  amount,
  invoiceNo,
  upiId = DEFAULT_APP_SETTINGS.invoice.upiId,
  waHref,
  waDisplayPhone,
  onClose,
  onConfirmPaid,
  isMobileApp = false,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        onConfirmPaid();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onConfirmPaid, onClose]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-primary/50 md:backdrop-blur-xs p-4">
      <div className="w-full max-w-sm bg-surface-container-lowest rounded-xl border border-outline-variant shadow-xl overflow-hidden">
        <div className="px-4 py-3 bg-primary text-on-primary flex items-center justify-between">
          <span className="font-bold text-[15px]">Dynamic UPI QR · {invoiceNo}</span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close UPI QR"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg hover:bg-primary-container cursor-pointer"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>
        <div className="p-5 flex flex-col items-center text-center gap-3">
          <div className="font-mono text-[26px] font-bold text-primary tabular-nums">
            {formatINR(amount)}
          </div>
          {/* Clean SVG QR Pattern */}
          <div className="p-3 bg-white border-2 border-primary rounded-xl">
            <svg width="144" height="144" viewBox="0 0 36 36" className="text-primary">
              <rect x="0" y="0" width="36" height="36" fill="#ffffff" />
              <path
                fill="currentColor"
                d="M2 2h10v10H2V2zm2 2v6h6V4H4zm2 2h2v2H6V6zM24 2h10v10H24V2zm2 2v6h6V4h-6zm2 2h2v2h-2V6zM2 24h10v10H2V24zm2 2v6h6v-6H4zm2 2h2v2H6v-2zM14 2h2v4h-2V2zm4 0h4v2h-4V2zm-4 6h4v2h-4V8zm4 4h4v2h-4v-2zm-4 2h2v4h-2v-4zm6 0h2v2h-2v-2zm4 2h4v2h-4v-2zm-10 4h4v2h-4v-2zm6 0h2v4h-2v-4zm4 2h2v2h-2v-2zm4-4h4v4h-4v-4zm-2 6h6v2h-6v-2zm-10 4h4v2h-4v-2zm6 2h2v4h-2v-4zm4 0h4v2h-4v-2zm-12 4h2v2h-2v-2zm4 0h2v2h-2v-2zm10 0h6v2h-6v-2zM2 14h2v4H2v-4zm4 2h4v2H6v-2zm-4 4h6v2H2v-2z"
              />
            </svg>
          </div>
          <div className="text-[12px] text-on-surface-variant font-mono">
            UPI ID: {upiId}
          </div>
          <button
            type="button"
            onClick={onConfirmPaid}
            className="w-full min-h-[44px] py-2.5 rounded-lg bg-secondary text-on-secondary font-bold text-[14px] cursor-pointer"
          >
            Payment Received · Save &amp; Print{' '}
            {!isMobileApp && <span className="hidden md:inline">[Enter]</span>}
          </button>
          {waHref && waDisplayPhone && (
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              onClick={onConfirmPaid}
              className="w-full min-h-[44px] py-2.5 px-3 rounded-lg bg-[#047857] hover:bg-[#065f46] text-white font-bold text-[13.5px] flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-[18px]">chat</span>
              <span className="tabular-nums">Paid · Save &amp; WhatsApp ({waDisplayPhone})</span>
            </a>
          )}
          {!isMobileApp && (
            <span className="hidden md:inline font-mono text-[10.5px] text-on-surface-variant">
              Enter Confirm &amp; Print · Esc Cancel
            </span>
          )}
        </div>
      </div>
    </div>
  );
};

interface AlertsDrawerModalProps {
  isOpen: boolean;
  onClose: () => void;
  heldBills: HeldBill[];
  customers: Customer[];
  onResumeHeldBill: (heldId: string) => void;
  onDeleteHeldBill: (heldId: string) => void;
  expiryAlertCount: number;
  onGoToExpiry: () => void;
  isMobileApp?: boolean;
}

export const AlertsDrawerModal: React.FC<AlertsDrawerModalProps> = ({
  isOpen,
  onClose,
  heldBills,
  customers,
  onResumeHeldBill,
  onDeleteHeldBill,
  expiryAlertCount,
  onGoToExpiry,
  isMobileApp = false,
}) => {
  const [selectedIdx, setSelectedIdx] = useState(0);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedIdx(0);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === 'ArrowDown' && heldBills.length > 0) {
        e.preventDefault();
        setSelectedIdx((p) => Math.min(heldBills.length - 1, p + 1));
      } else if (e.key === 'ArrowUp' && heldBills.length > 0) {
        e.preventDefault();
        setSelectedIdx((p) => Math.max(0, p - 1));
      } else if (e.key === 'Enter' && heldBills[selectedIdx]) {
        e.preventDefault();
        onResumeHeldBill(heldBills[selectedIdx].id);
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, heldBills, selectedIdx, onResumeHeldBill, onClose]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-primary/45 md:backdrop-blur-xs p-0 md:p-4">
      <div className="w-full md:max-w-md bg-surface-container-lowest rounded-t-2xl md:rounded-xl border border-outline-variant shadow-xl overflow-hidden">
        <div className="px-4 py-3 bg-primary text-on-primary flex items-center justify-between">
          <span className="font-bold text-[15px]">
            Counter Alerts &amp; Held Bills{' '}
            {!isMobileApp && <span className="hidden md:inline">[Alt+H]</span>}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close alerts"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg hover:bg-primary-container cursor-pointer"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>
        <div className="p-4 flex flex-col gap-3 max-h-[75vh] overflow-y-auto">
          <div className="p-3 rounded-lg bg-error-container/50 border border-error/20 flex items-center justify-between gap-2">
            <div>
              <div className="text-[13px] font-bold text-on-error-container">
                {expiryAlertCount} Batches Expiring or Expired
              </div>
              <div className="text-[11px] text-on-surface-variant">
                Review returnable stockist credit notes
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                onGoToExpiry();
                onClose();
              }}
              className="min-h-[40px] md:min-h-0 px-3 py-1.5 rounded bg-error text-on-error font-mono text-[11px] font-bold cursor-pointer shrink-0"
            >
              Inspect
            </button>
          </div>

          <div className="border-t border-outline-variant/40 pt-2">
            <div className="font-mono text-[11px] font-bold text-on-surface-variant mb-2 flex items-center justify-between">
              <span>Held Bills ({heldBills.length})</span>
              {heldBills.length > 0 && !isMobileApp && (
                <span className="hidden md:inline text-[10px]">↑↓ Select · Enter Recall · Esc Close</span>
              )}
            </div>
            {heldBills.length === 0 ? (
              <p className="text-[12px] text-on-surface-variant py-3 text-center bg-surface-container-low rounded-lg">
                No bills on hold. Tap Hold Bill to park a customer cart.
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {heldBills.map((hb, idx) => {
                  const cust = customers.find((c) => c.id === hb.customerId);
                  const active = idx === selectedIdx;
                  return (
                    <div
                      key={hb.id}
                      onMouseEnter={() => setSelectedIdx(idx)}
                      className={`p-3 rounded-lg border flex items-center justify-between gap-2 ${
                        active
                          ? 'bg-primary-fixed/35 border-primary ring-1 ring-primary/50'
                          : 'bg-surface-container-low border-outline-variant/50'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[13px] font-bold text-primary truncate">
                          {cust?.name ?? 'Walk-in'} · {hb.items.length} items
                        </div>
                        <div className="font-mono text-[11px] text-on-surface-variant">
                          Held at {hb.heldAt} · {formatINR(hb.totalAmount)}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            onResumeHeldBill(hb.id);
                            onClose();
                          }}
                          className="min-h-[40px] md:min-h-0 px-3 md:px-2.5 py-1.5 rounded bg-primary text-on-primary font-mono text-[11px] font-bold cursor-pointer"
                        >
                          {active ? '↵ Recall' : 'Recall'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteHeldBill(hb.id)}
                          aria-label="Discard held bill"
                          className="min-w-[40px] min-h-[40px] md:min-w-0 md:min-h-0 flex items-center justify-center p-1.5 rounded text-error hover:bg-error-container cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[18px] md:text-[16px]">delete</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export function formatExpiryHint(expiryDateIso: string): string {
  const days = getDaysToExpiry(expiryDateIso);
  if (days <= 0) return 'EXPIRED';
  if (days <= 90) return `${days}d left`;
  return 'OK';
}
