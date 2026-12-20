import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MasterSearchMatch, searchMedicineMaster } from '../data/indianMedicineMaster';
import { BillTier, Medicine, MedicineBatch, ScheduleType } from '../types/pharmacy';
import { BatchMemoryRecord, lookupBatchMatches } from '../utils/batchMemory';
import { formatExpiryInput, formatINR, round2 } from '../utils/billing';
import {
  isMissingOrPlaceholderSalt,
  lookupMedicineMasterApi,
} from '../utils/saltLookup';

export const POS_PACK_UNIT_OPTIONS: Array<{ value: string; label: string }> = [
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

const SINGLE_UNIT_PACK_TYPES = new Set([
  'Syp',
  'Susp',
  'Drop',
  'Inj',
  'Vial',
  'Amp',
  'Oint',
  'Gel',
  'Lotion',
  'Spray',
  'Powder',
  'Inhaler',
  'Pen',
  'Bottle',
  'Tube',
  'Pack',
  'Pcs',
]);

export interface InstantPosAddPayload {
  existingMedicineId?: string;
  name: string;
  manufacturer: string;
  salt: string;
  rack: string;
  packSize: number;
  packUnit: string;
  schedule: ScheduleType;
  gstPct: 0 | 5 | 12 | 18;
  hsn: string;
  batchNo: string;
  expiry: string;
  expiryDate: string;
  stockPacks: number;
  sellStrips: number;
  sellLooseTabs: number;
  mrp: number;
  retailRate: number;
  doctorRate: number;
  ptr: number;
  supplierName: string;
}

export interface PosQuickAddSeed {
  initialName?: string;
  existingMedicine?: Medicine | null;
}

interface PosQuickAddModalProps {
  isOpen: boolean;
  seed: PosQuickAddSeed | null;
  medicines: Medicine[];
  batches: MedicineBatch[];
  billTier: BillTier;
  allowLooseTabletBilling: boolean;
  onClose: () => void;
  onSubmit: (payload: InstantPosAddPayload) => void;
}

function parseExpiryToIso(mmYy: string): string {
  const cleaned = mmYy.trim();
  const digits = cleaned.replace(/\D/g, '');
  if (!cleaned.includes('/') && digits.length === 4) {
    const mm = Math.min(12, Math.max(1, parseInt(digits.slice(0, 2), 10) || 12));
    const yy = digits.slice(2, 4);
    return `20${yy}-${String(mm).padStart(2, '0')}-28`;
  }
  const [mm, yy] = cleaned.split('/');
  if (mm && yy && mm.length <= 2 && yy.length === 2) {
    const mmNum = Math.min(12, Math.max(1, parseInt(mm, 10) || 12));
    return `20${yy}-${String(mmNum).padStart(2, '0')}-28`;
  }
  return '2027-12-28';
}

function makeDefaultCounterBatchNo(): string {
  const now = new Date();
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `POS${yy}${mm}${dd}`;
}

export const PosQuickAddModal: React.FC<PosQuickAddModalProps> = ({
  isOpen,
  seed,
  medicines,
  batches,
  billTier,
  allowLooseTabletBilling,
  onClose,
  onSubmit,
}) => {
  const [linkedMedId, setLinkedMedId] = useState<string | undefined>(undefined);
  const [name, setName] = useState('');
  const [salt, setSalt] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [packSize, setPackSize] = useState('10');
  const [packUnit, setPackUnit] = useState('Tab');
  const [schedule, setSchedule] = useState<ScheduleType>('OTC');
  const [gstPct, setGstPct] = useState<0 | 5 | 12 | 18>(12);
  const [hsn, setHsn] = useState('3004');
  const [rack, setRack] = useState('COUNTER');

  const [mrp, setMrp] = useState('');
  const [sellRate, setSellRate] = useState('');
  const [sellRateTouched, setSellRateTouched] = useState(false);
  const [ptr, setPtr] = useState('');

  const [sellStrips, setSellStrips] = useState('1');
  const [sellLooseTabs, setSellLooseTabs] = useState('0');
  const [stockPacks, setStockPacks] = useState('1');
  const [stockManual, setStockManual] = useState(false);

  const [batchNo, setBatchNo] = useState('');
  const [expiry, setExpiry] = useState('12/27');
  const [supplierName, setSupplierName] = useState('Direct Counter Purchase');

  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showMasterDropdown, setShowMasterDropdown] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiStatusMsg, setAiStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const nameInputRef = useRef<HTMLInputElement>(null);
  const mrpInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const existingMed = seed?.existingMedicine ?? null;
    const seedName = (existingMed?.name ?? seed?.initialName ?? '').trim();

    setErrorMsg(null);
    setAiStatusMsg(null);
    setAiLoading(false);
    setShowMasterDropdown(false);
    setSellRateTouched(false);
    setStockManual(false);
    setSellStrips('1');
    setSellLooseTabs('0');
    setStockPacks('1');
    setBatchNo('');
    setExpiry('12/27');
    setSupplierName('Direct Counter Purchase');

    if (existingMed) {
      setLinkedMedId(existingMed.id);
      setName(existingMed.name);
      setSalt(isMissingOrPlaceholderSalt(existingMed.name, existingMed.salt) ? '' : existingMed.salt);
      setManufacturer(existingMed.manufacturer === 'Generic' ? '' : existingMed.manufacturer);
      setPackSize(String(existingMed.packSize || 10));
      setPackUnit(existingMed.packUnit || 'Tab');
      setSchedule(existingMed.schedule || 'OTC');
      setGstPct(existingMed.gstPct);
      setHsn(existingMed.hsn || '3004');
      setRack(existingMed.rack || 'COUNTER');
      setShowAdvanced(false);

      // Try pulling historical price hints from prior batches of this medicine
      const priorBatch = [...batches]
        .filter((b) => b.medicineId === existingMed.id)
        .sort((a, b) => b.expiryDate.localeCompare(a.expiryDate))[0];

      if (priorBatch) {
        const tierRate =
          billTier === 'doctor'
            ? priorBatch.doctorRate ?? round2(priorBatch.mrp * 0.85)
            : priorBatch.baseRate || priorBatch.mrp;
        setMrp(priorBatch.mrp > 0 ? String(priorBatch.mrp) : '');
        setSellRate(tierRate > 0 ? String(tierRate) : '');
        setPtr(priorBatch.ptr > 0 ? String(priorBatch.ptr) : '');
      } else {
        setMrp('');
        setSellRate('');
        setPtr('');
      }
    } else {
      // Check if user's typed name matches an existing local master or catalog item cleanly
      const masterMatch = seedName ? searchMedicineMaster(seedName, medicines, 1)[0] : undefined;
      const isStrongMasterMatch =
        masterMatch &&
        masterMatch.name.trim().toLowerCase() === seedName.toLowerCase();

      setLinkedMedId(isStrongMasterMatch ? masterMatch?.storeMedicineId : undefined);
      setName(seedName);
      setSchedule('OTC');
      setRack('COUNTER');
      setShowAdvanced(false);

      if (isStrongMasterMatch && masterMatch) {
        setSalt(masterMatch.salt);
        setManufacturer(masterMatch.manufacturer);
        setPackSize(String(masterMatch.packSize));
        setPackUnit(masterMatch.packUnit);
        setGstPct(masterMatch.gstPct);
        setHsn(masterMatch.hsn || '3004');
        const mMrp = masterMatch.approxMrp ?? 0;
        setMrp(mMrp > 0 ? String(mMrp) : '');
        setSellRate(
          mMrp > 0
            ? String(billTier === 'doctor' ? round2(mMrp * 0.85) : mMrp)
            : ''
        );
        setPtr(mMrp > 0 ? String(round2(mMrp * 0.78)) : '');
      } else {
        setSalt('');
        setManufacturer('');
        setPackSize('10');
        setPackUnit('Tab');
        setGstPct(12);
        setHsn('3004');
        setMrp('');
        setSellRate('');
        setPtr('');
      }
    }

    const raf = window.requestAnimationFrame(() => {
      if (seedName) {
        mrpInputRef.current?.focus();
        mrpInputRef.current?.select();
      } else {
        nameInputRef.current?.focus();
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isOpen, seed, medicines, batches, billTier]);

  const masterMatches: MasterSearchMatch[] = useMemo(() => {
    if (linkedMedId) return [];
    const q = name.trim();
    if (q.length < 2) return [];
    return searchMedicineMaster(q, medicines, 6);
  }, [name, medicines, linkedMedId]);

  const batchMemoryMatches: BatchMemoryRecord[] = useMemo(() => {
    const q = batchNo.trim();
    if (q.length < 2) return [];
    return lookupBatchMatches(q, batches, medicines, 4);
  }, [batchNo, batches, medicines]);

  const activeLinkedMed = useMemo(
    () => (linkedMedId ? medicines.find((m) => m.id === linkedMedId) ?? null : null),
    [linkedMedId, medicines]
  );

  if (!isOpen) return null;

  const parsedPackSize = Math.max(1, parseInt(packSize, 10) || 1);
  const parsedSellStrips = Math.max(0, parseInt(sellStrips, 10) || 0);
  const parsedSellLoose =
    allowLooseTabletBilling && parsedPackSize > 1
      ? Math.max(0, Math.min(parsedPackSize - 1, parseInt(sellLooseTabs, 10) || 0))
      : 0;
  const minRequiredPacks = Math.max(1, parsedSellStrips + (parsedSellLoose > 0 ? 1 : 0));
  const parsedStockPacks = Math.max(minRequiredPacks, parseInt(stockPacks, 10) || minRequiredPacks);
  const parsedMrp = Math.max(0, parseFloat(mrp) || 0);
  const parsedSellRate = Math.max(0, parseFloat(sellRate) || 0);
  const effectiveSellRate = parsedSellRate > 0 ? parsedSellRate : parsedMrp;
  const effectivePtr =
    parseFloat(ptr) > 0
      ? Math.max(0, parseFloat(ptr))
      : parsedMrp > 0
      ? round2(parsedMrp * 0.78)
      : round2(effectiveSellRate * 0.78);

  const estimatedBillLineTotal = round2(
    (parsedSellStrips + parsedSellLoose / parsedPackSize) * effectiveSellRate
  );
  const remainingAfterBill = Math.max(0, parsedStockPacks - parsedSellStrips - (parsedSellLoose > 0 ? 1 : 0));

  const applyMasterMatch = (match: MasterSearchMatch) => {
    setName(match.name);
    setSalt(match.salt);
    setManufacturer(match.manufacturer);
    setPackSize(String(match.packSize));
    setPackUnit(match.packUnit);
    setGstPct(match.gstPct);
    setHsn(match.hsn || '3004');
    if (match.storeMedicineId) {
      setLinkedMedId(match.storeMedicineId);
    }
    const mMrp = match.approxMrp ?? 0;
    if (mMrp > 0 && !mrp.trim()) {
      setMrp(String(mMrp));
      if (!sellRateTouched) {
        setSellRate(String(billTier === 'doctor' ? round2(mMrp * 0.85) : mMrp));
      }
      if (!ptr.trim()) {
        setPtr(String(round2(mMrp * 0.78)));
      }
    }
    setShowMasterDropdown(false);
    mrpInputRef.current?.focus();
    mrpInputRef.current?.select();
  };

  const applyBatchMemory = (rec: BatchMemoryRecord) => {
    setBatchNo(rec.batchNo);
    setExpiry(rec.expiry || '12/27');
    if (!name.trim()) setName(rec.medicineName);
    if (!salt.trim()) setSalt(rec.salt);
    if (!manufacturer.trim()) setManufacturer(rec.manufacturer);
    if (rec.mrp > 0) setMrp(String(rec.mrp));
    if (!sellRateTouched) {
      const r = billTier === 'doctor' ? rec.doctorRate : rec.baseRate;
      if (r > 0) setSellRate(String(r));
    }
    if (rec.ptr > 0) setPtr(String(rec.ptr));
    if (rec.supplierName) setSupplierName(rec.supplierName);
  };

  const handleAiLookup = async () => {
    const cleanName = name.trim();
    if (cleanName.length < 2) {
      setErrorMsg('Enter medicine name first to fetch salt & MRP.');
      return;
    }
    setAiLoading(true);
    setErrorMsg(null);
    setAiStatusMsg(null);
    try {
      const res = await lookupMedicineMasterApi({
        medicineName: cleanName,
        manufacturer: manufacturer.trim() || undefined,
      });
      if (res.salt) {
        setSalt(res.salt);
      }
      if (res.manufacturer && res.manufacturer !== 'Generic') {
        setManufacturer(res.manufacturer);
      }
      if (res.packSize > 0) {
        setPackSize(String(res.packSize));
      }
      if (res.packUnit) {
        setPackUnit(res.packUnit);
      }
      if (res.hsn) {
        setHsn(res.hsn);
      }
      setGstPct(res.gstPct);
      if (res.approxMrp > 0 && !mrp.trim()) {
        setMrp(String(res.approxMrp));
        if (!sellRateTouched) {
          setSellRate(
            String(billTier === 'doctor' ? round2(res.approxMrp * 0.85) : res.approxMrp)
          );
        }
        if (!ptr.trim()) {
          setPtr(String(round2(res.approxMrp * 0.78)));
        }
      }
      setAiStatusMsg(
        res.verified && res.salt
          ? `Verified: ${res.salt}${res.sourceTitle ? ` (${res.sourceTitle})` : ''}`
          : res.salt
          ? `Fetched: ${res.salt}`
          : 'Could not verify exact salt online — please check or enter manually.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Lookup failed');
    } finally {
      setAiLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setErrorMsg('Medicine / Item name is required.');
      nameInputRef.current?.focus();
      return;
    }
    const finalMrp = parsedMrp > 0 ? parsedMrp : effectiveSellRate;
    const finalSellRate = effectiveSellRate > 0 ? effectiveSellRate : finalMrp;
    if (finalMrp <= 0 || finalSellRate <= 0) {
      setErrorMsg('Please enter MRP or Selling Rate (₹).');
      mrpInputRef.current?.focus();
      return;
    }
    if (parsedSellStrips === 0 && parsedSellLoose === 0) {
      setErrorMsg('Sell quantity must be at least 1.');
      return;
    }

    const cleanExpiry = expiry.trim() || '12/27';
    const cleanBatch = batchNo.trim().toUpperCase() || makeDefaultCounterBatchNo();
    const retailRate =
      billTier === 'retail'
        ? finalSellRate
        : finalMrp > 0
        ? finalMrp
        : finalSellRate;
    const doctorRate =
      billTier === 'doctor'
        ? finalSellRate
        : round2(Math.min(finalSellRate, finalMrp) * 0.88);

    onSubmit({
      existingMedicineId: activeLinkedMed?.id,
      name: cleanName,
      manufacturer: manufacturer.trim() || 'Generic',
      salt: salt.trim() || cleanName,
      rack: rack.trim() || 'COUNTER',
      packSize: parsedPackSize,
      packUnit: packUnit.trim() || 'Tab',
      schedule,
      gstPct,
      hsn: hsn.trim() || '3004',
      batchNo: cleanBatch,
      expiry: cleanExpiry,
      expiryDate: parseExpiryToIso(cleanExpiry),
      stockPacks: parsedStockPacks,
      sellStrips: parsedSellStrips,
      sellLooseTabs: parsedSellLoose,
      mrp: round2(Math.max(finalMrp, finalSellRate)),
      retailRate: round2(retailRate),
      doctorRate: round2(doctorRate),
      ptr: round2(effectivePtr),
      supplierName: supplierName.trim() || 'Direct Counter Purchase',
    });
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Instant Add Item to Stock and Sale"
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-primary/45 md:backdrop-blur-xs p-0 md:p-4"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full md:max-w-xl bg-surface-container-lowest rounded-t-2xl md:rounded-xl border border-outline-variant/60 shadow-2xl flex flex-col max-h-[92vh]"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-outline-variant/40 flex items-center justify-between bg-[#006b53] text-white rounded-t-2xl md:rounded-t-xl shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="material-symbols-outlined text-[20px] shrink-0">bolt</span>
            <div className="min-w-0">
              <h2 className="text-[15px] font-bold truncate">
                {activeLinkedMed
                  ? `Instant Stock & Sell: ${activeLinkedMed.name}`
                  : 'Instant Add & Sell on POS'}
              </h2>
              <p className="font-mono text-[10.5px] text-emerald-100 truncate">
                {activeLinkedMed
                  ? 'Currently out of stock · adds batch to stock & puts straight on bill'
                  : 'Saves new item to Stock (OTC default) & adds directly to current bill'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Instant Add"
            className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg hover:bg-white/15 cursor-pointer shrink-0"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Body */}
        <div className="p-4 overflow-y-auto space-y-3.5">
          {errorMsg && (
            <div className="px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-red-700 text-[12px] font-medium flex items-center gap-2">
              <span className="material-symbols-outlined text-[16px] shrink-0">error</span>
              <span>{errorMsg}</span>
            </div>
          )}

          {aiStatusMsg && (
            <div className="px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[#006b53] text-[11.5px] font-medium">
              {aiStatusMsg}
            </div>
          )}

          {/* Item Name + AI Fetch */}
          <div className="relative">
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] font-mono font-bold uppercase tracking-wider text-on-surface-variant">
                Medicine / Item Name *
              </label>
              <button
                type="button"
                disabled={aiLoading || Boolean(activeLinkedMed)}
                onClick={handleAiLookup}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#0b3b60]/10 hover:bg-[#0b3b60]/15 text-[#0b3b60] font-mono text-[10.5px] font-bold disabled:opacity-45 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[13px]">
                  {aiLoading ? 'hourglass_top' : 'auto_awesome'}
                </span>
                <span>{aiLoading ? 'Fetching...' : 'Fetch Salt & MRP'}</span>
              </button>
            </div>
            <input
              ref={nameInputRef}
              type="text"
              value={name}
              readOnly={Boolean(activeLinkedMed)}
              onFocus={() => setShowMasterDropdown(true)}
              onChange={(e) => {
                setName(e.target.value);
                setShowMasterDropdown(true);
                setErrorMsg(null);
              }}
              placeholder="e.g. Dolo Drops, Pan D Cap, Vicks Vaporub..."
              className={`w-full h-10 px-3 rounded-lg border text-[13.5px] font-semibold focus:outline-none ${
                activeLinkedMed
                  ? 'bg-surface-container text-on-surface-variant border-outline-variant/60'
                  : 'bg-white text-on-surface border-outline-variant focus:border-[#006b53]'
              }`}
            />

            {showMasterDropdown && masterMatches.length > 0 && !activeLinkedMed && (
              <div className="absolute left-0 right-0 top-full mt-1 rounded-lg bg-white border border-outline-variant shadow-xl z-20 max-h-44 overflow-y-auto divide-y divide-outline-variant/30">
                {masterMatches.map((m) => (
                  <button
                    key={`${m.name}-${m.packUnit}-${m.source}`}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => applyMasterMatch(m)}
                    className="w-full px-3 py-1.5 text-left hover:bg-emerald-50/70 flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-bold text-[#0b3b60] truncate">
                        {m.name}
                        {m.storeMedicineId && (
                          <span className="ml-1.5 px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 font-mono text-[9.5px]">
                            In Catalog
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-on-surface-variant truncate">
                        {m.salt} · {m.packSize} {m.packUnit}
                      </div>
                    </div>
                    {typeof m.approxMrp === 'number' && m.approxMrp > 0 && (
                      <span className="font-mono text-[11px] font-bold text-[#006b53] shrink-0">
                        MRP ₹{m.approxMrp}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Pricing + Sell Qty + Stock Qty */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 bg-[#f7fafd] p-3 rounded-xl border border-outline-variant/50">
            <div>
              <label className="block text-[10.5px] font-mono font-bold uppercase text-on-surface-variant mb-1">
                MRP (₹) *
              </label>
              <input
                ref={mrpInputRef}
                type="number"
                step="0.01"
                min="0"
                value={mrp}
                onChange={(e) => {
                  const next = e.target.value;
                  setMrp(next);
                  setErrorMsg(null);
                  const n = parseFloat(next);
                  if (!sellRateTouched) {
                    setSellRate(
                      Number.isFinite(n) && n > 0
                        ? String(billTier === 'doctor' ? round2(n * 0.85) : n)
                        : ''
                    );
                  }
                }}
                placeholder="0.00"
                className="w-full h-10 px-2.5 rounded-lg bg-white border border-outline-variant focus:border-[#006b53] focus:outline-none font-mono text-[14px] font-bold text-[#0b3b60] tabular-nums"
              />
            </div>

            <div>
              <label className="block text-[10.5px] font-mono font-bold uppercase text-on-surface-variant mb-1">
                {billTier === 'doctor' ? 'Wholesale Rate' : 'Sale Rate (₹)'}
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={sellRate}
                onChange={(e) => {
                  setSellRateTouched(true);
                  setSellRate(e.target.value);
                  setErrorMsg(null);
                }}
                placeholder={mrp || '0.00'}
                className="w-full h-10 px-2.5 rounded-lg bg-white border border-outline-variant focus:border-[#006b53] focus:outline-none font-mono text-[14px] font-bold text-[#006b53] tabular-nums"
              />
            </div>

            <div>
              <label className="block text-[10.5px] font-mono font-bold uppercase text-[#006b53] mb-1">
                Sell Qty ({packUnit})
              </label>
              <input
                type="number"
                min="1"
                step="1"
                value={sellStrips}
                onChange={(e) => {
                  const raw = e.target.value;
                  setSellStrips(raw);
                  const val = Math.max(1, parseInt(raw, 10) || 1);
                  if (!stockManual || (parseInt(stockPacks, 10) || 0) < val) {
                    setStockPacks(String(val));
                  }
                }}
                className="w-full h-10 px-2.5 rounded-lg bg-white border-2 border-[#006b53]/50 focus:border-[#006b53] focus:outline-none font-mono text-[14px] font-bold text-on-surface tabular-nums"
              />
            </div>

            <div>
              <label className="block text-[10.5px] font-mono font-bold uppercase text-on-surface-variant mb-1">
                Add to Stock
              </label>
              <input
                type="number"
                min={minRequiredPacks}
                step="1"
                value={stockPacks}
                onChange={(e) => {
                  setStockManual(true);
                  setStockPacks(e.target.value);
                }}
                className="w-full h-10 px-2.5 rounded-lg bg-white border border-outline-variant focus:border-[#0b3b60] focus:outline-none font-mono text-[14px] font-bold text-[#0b3b60] tabular-nums"
              />
            </div>

            {allowLooseTabletBilling && parsedPackSize > 1 && (
              <div className="col-span-2 sm:col-span-4 flex items-center justify-between gap-3 pt-1 border-t border-outline-variant/40 text-[11.5px]">
                <label className="font-mono text-on-surface-variant">
                  Loose {packUnit} in current bill (0 to {parsedPackSize - 1}):
                </label>
                <input
                  type="number"
                  min="0"
                  max={parsedPackSize - 1}
                  value={sellLooseTabs}
                  onChange={(e) => setSellLooseTabs(e.target.value)}
                  className="w-24 h-8 px-2 rounded border border-outline-variant bg-white font-mono text-[12.5px] font-bold text-right"
                />
              </div>
            )}
          </div>

          {/* Unit + Pack Size + Batch + Expiry + Schedule */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            <div>
              <label className="block text-[10.5px] font-mono font-bold uppercase text-on-surface-variant mb-1">
                Unit
              </label>
              <select
                value={packUnit}
                disabled={Boolean(activeLinkedMed)}
                onChange={(e) => {
                  const nextUnit = e.target.value;
                  setPackUnit(nextUnit);
                  if (SINGLE_UNIT_PACK_TYPES.has(nextUnit) && packSize === '10') {
                    setPackSize('1');
                  } else if (
                    (nextUnit === 'Tab' || nextUnit === 'Cap') &&
                    packSize === '1'
                  ) {
                    setPackSize('10');
                  }
                }}
                className="w-full h-9 px-2 rounded-lg bg-white border border-outline-variant text-[12px] font-semibold text-on-surface focus:border-[#0b3b60] focus:outline-none disabled:bg-surface-container"
              >
                {!POS_PACK_UNIT_OPTIONS.some((u) => u.value === packUnit) && packUnit && (
                  <option value={packUnit}>{packUnit}</option>
                )}
                {POS_PACK_UNIT_OPTIONS.map((unit) => (
                  <option key={unit.value} value={unit.value}>
                    {unit.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[10.5px] font-mono font-bold uppercase text-on-surface-variant mb-1">
                Units / Pack
              </label>
              <input
                type="number"
                min="1"
                max="10000"
                disabled={Boolean(activeLinkedMed)}
                value={packSize}
                onChange={(e) => setPackSize(e.target.value)}
                className="w-full h-9 px-2.5 rounded-lg bg-white border border-outline-variant font-mono text-[12.5px] font-bold text-on-surface disabled:bg-surface-container"
              />
            </div>

            <div className="relative">
              <label className="block text-[10.5px] font-mono font-bold uppercase text-on-surface-variant mb-1">
                Batch #
              </label>
              <input
                type="text"
                value={batchNo}
                onChange={(e) => setBatchNo(e.target.value.toUpperCase())}
                placeholder="Auto"
                className="w-full h-9 px-2.5 rounded-lg bg-white border border-outline-variant font-mono text-[12px] font-bold uppercase text-on-surface"
              />
              {batchMemoryMatches.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {batchMemoryMatches.slice(0, 2).map((rec) => (
                    <button
                      key={`${rec.batchNo}-${rec.medicineName}`}
                      type="button"
                      onClick={() => applyBatchMemory(rec)}
                      className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 font-mono text-[9.5px] font-bold text-[#006b53] cursor-pointer"
                    >
                      #{rec.batchNo} ({rec.expiry})
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label className="block text-[10.5px] font-mono font-bold uppercase text-on-surface-variant mb-1">
                Exp (MM/YY)
              </label>
              <input
                type="text"
                maxLength={5}
                value={expiry}
                onChange={(e) => setExpiry((prev) => formatExpiryInput(e.target.value, prev))}
                placeholder="12/27"
                className="w-full h-9 px-2.5 rounded-lg bg-white border border-outline-variant font-mono text-[12.5px] font-bold text-on-surface"
              />
            </div>

            <div className="col-span-2 sm:col-span-1">
              <label className="block text-[10.5px] font-mono font-bold uppercase text-on-surface-variant mb-1">
                Schedule
              </label>
              <select
                value={schedule}
                disabled={Boolean(activeLinkedMed)}
                onChange={(e) => setSchedule(e.target.value as ScheduleType)}
                className="w-full h-9 px-2 rounded-lg bg-white border border-outline-variant font-mono text-[12px] font-bold text-[#0b3b60] disabled:bg-surface-container"
              >
                <option value="OTC">OTC (Default)</option>
                <option value="H">Sch H</option>
                <option value="H1">Sch H1</option>
                <option value="X">Sch X</option>
              </select>
            </div>
          </div>

          {/* Toggle Optional Salt / PTR / GST / Rack */}
          <div>
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-[#0b3b60] hover:underline cursor-pointer"
            >
              <span className="material-symbols-outlined text-[15px]">
                {showAdvanced ? 'expand_less' : 'tune'}
              </span>
              <span>
                {showAdvanced
                  ? 'Hide Salt, PTR, GST & Rack'
                  : 'Optional: Edit Salt, PTR (Cost), GST %, Rack, Company'}
              </span>
            </button>

            {showAdvanced && (
              <div className="mt-2.5 grid grid-cols-2 sm:grid-cols-3 gap-2.5 p-3 rounded-xl bg-surface-container-low border border-outline-variant/50">
                <div className="col-span-2 sm:col-span-2">
                  <label className="block text-[10.5px] font-mono font-bold uppercase text-on-surface-variant mb-1">
                    Salt / Composition
                  </label>
                  <input
                    type="text"
                    value={salt}
                    onChange={(e) => setSalt(e.target.value)}
                    placeholder="e.g. Paracetamol 650mg"
                    className="w-full h-9 px-2.5 rounded-lg bg-white border border-outline-variant text-[12.5px] text-on-surface"
                  />
                </div>

                <div>
                  <label className="block text-[10.5px] font-mono font-bold uppercase text-on-surface-variant mb-1">
                    PTR / Cost (₹)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={ptr}
                    onChange={(e) => setPtr(e.target.value)}
                    placeholder={
                      parsedMrp > 0 ? String(round2(parsedMrp * 0.78)) : 'Auto 78%'
                    }
                    className="w-full h-9 px-2.5 rounded-lg bg-white border border-outline-variant font-mono text-[12.5px] font-bold text-on-surface"
                  />
                </div>

                <div>
                  <label className="block text-[10.5px] font-mono font-bold uppercase text-on-surface-variant mb-1">
                    Company / Mfg
                  </label>
                  <input
                    type="text"
                    value={manufacturer}
                    onChange={(e) => setManufacturer(e.target.value)}
                    placeholder="Generic"
                    className="w-full h-9 px-2.5 rounded-lg bg-white border border-outline-variant text-[12.5px] text-on-surface"
                  />
                </div>

                <div>
                  <label className="block text-[10.5px] font-mono font-bold uppercase text-on-surface-variant mb-1">
                    GST %
                  </label>
                  <select
                    value={gstPct}
                    disabled={Boolean(activeLinkedMed)}
                    onChange={(e) =>
                      setGstPct(Number(e.target.value) as 0 | 5 | 12 | 18)
                    }
                    className="w-full h-9 px-2 rounded-lg bg-white border border-outline-variant font-mono text-[12.5px] font-bold text-on-surface disabled:bg-surface-container"
                  >
                    <option value={0}>0%</option>
                    <option value={5}>5%</option>
                    <option value={12}>12%</option>
                    <option value={18}>18%</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[10.5px] font-mono font-bold uppercase text-on-surface-variant mb-1">
                    Rack / Shelf
                  </label>
                  <input
                    type="text"
                    value={rack}
                    onChange={(e) => setRack(e.target.value.toUpperCase())}
                    placeholder="COUNTER"
                    className="w-full h-9 px-2.5 rounded-lg bg-white border border-outline-variant font-mono text-[12.5px] uppercase text-on-surface"
                  />
                </div>

                <div className="col-span-2 sm:col-span-2">
                  <label className="block text-[10.5px] font-mono font-bold uppercase text-on-surface-variant mb-1">
                    Supplier / Source
                  </label>
                  <input
                    type="text"
                    value={supplierName}
                    onChange={(e) => setSupplierName(e.target.value)}
                    placeholder="Direct Counter Purchase"
                    className="w-full h-9 px-2.5 rounded-lg bg-white border border-outline-variant text-[12.5px] text-on-surface"
                  />
                </div>

                <div>
                  <label className="block text-[10.5px] font-mono font-bold uppercase text-on-surface-variant mb-1">
                    HSN Code
                  </label>
                  <input
                    type="text"
                    value={hsn}
                    disabled={Boolean(activeLinkedMed)}
                    onChange={(e) => setHsn(e.target.value)}
                    placeholder="3004"
                    className="w-full h-9 px-2.5 rounded-lg bg-white border border-outline-variant font-mono text-[12.5px] text-on-surface disabled:bg-surface-container"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer Summary + Submit */}
        <div className="px-4 py-3 border-t border-outline-variant/40 bg-surface-container-low rounded-b-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0">
          <div className="font-mono text-[11px] text-on-surface-variant flex flex-wrap items-center gap-x-3 gap-y-0.5 tabular-nums">
            <span>
              Bill Add:{' '}
              <strong className="text-[#006b53] text-[12.5px]">
                {formatINR(estimatedBillLineTotal)}
              </strong>
            </span>
            <span>
              Balance in Stock after Bill:{' '}
              <strong className="text-[#0b3b60]">
                {remainingAfterBill} {packUnit}
              </strong>
            </span>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 rounded-lg border border-outline-variant bg-white font-mono text-[12px] font-semibold text-on-surface-variant hover:text-on-surface cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="h-10 px-4 rounded-lg bg-[#006b53] hover:bg-[#005844] text-white font-mono text-[12.5px] font-bold inline-flex items-center gap-1.5 shadow-sm active:scale-95 transition-transform cursor-pointer"
            >
              <span className="material-symbols-outlined text-[17px]">add_shopping_cart</span>
              <span>Add to Stock &amp; Bill Now</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
