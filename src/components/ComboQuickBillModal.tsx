import React, { useEffect, useMemo, useState } from 'react';
import { BillTier, Medicine, MedicineBatch } from '../types/pharmacy';
import { formatINR, getBatchTierRate, round2 } from '../utils/billing';
import {
  ComboSlotOverrides,
  PRESET_COMBO_GROUPS,
  loadComboSlotOverrides,
  resolveComboSlot,
  saveComboSlotOverrides,
} from '../utils/comboGroups';
import { pickBestBatchForFastAdd } from '../utils/fastMedicines';
import { PosQuickAddSeed } from './PosQuickAddModal';

export interface ComboBillItemSelection {
  med: Medicine;
  batch: MedicineBatch;
  strips: number;
  looseTabs: number;
}

interface ComboQuickBillModalProps {
  isOpen: boolean;
  initialGroupId?: string;
  storeId?: string | null;
  medicines: Medicine[];
  batches: MedicineBatch[];
  billTier: BillTier;
  blockExpiredSale: boolean;
  onClose: () => void;
  onConfirmAdd: (items: ComboBillItemSelection[], billDate: string) => void;
  onOpenQuickAdd?: (seed?: PosQuickAddSeed) => void;
}

const QUICK_LOOSE_CHOICES = [0, 2, 4, 6, 10];

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export const ComboQuickBillModal: React.FC<ComboQuickBillModalProps> = ({
  isOpen,
  initialGroupId,
  storeId,
  medicines,
  batches,
  billTier,
  blockExpiredSale,
  onClose,
  onConfirmAdd,
  onOpenQuickAdd,
}) => {
  const [activeGroupId, setActiveGroupId] = useState(
    initialGroupId && PRESET_COMBO_GROUPS.some((g) => g.id === initialGroupId)
      ? initialGroupId
      : PRESET_COMBO_GROUPS[0].id
  );
  const [billDate, setBillDate] = useState(getTodayIso);
  const [overrides, setOverrides] = useState<ComboSlotOverrides>(() =>
    loadComboSlotOverrides(storeId)
  );
  const [sessionSwaps, setSessionSwaps] = useState<Record<string, string>>({});
  const [looseQtyBySlot, setLooseQtyBySlot] = useState<Record<string, number>>({});
  const [stripsQtyBySlot, setStripsQtyBySlot] = useState<Record<string, number>>({});
  const [swappingSlotId, setSwappingSlotId] = useState<string | null>(null);
  const [swapSearch, setSwapSearch] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setOverrides(loadComboSlotOverrides(storeId));
    setBillDate(getTodayIso());
    setSessionSwaps({});
    setSwappingSlotId(null);
    setSwapSearch('');
    if (initialGroupId && PRESET_COMBO_GROUPS.some((g) => g.id === initialGroupId)) {
      setActiveGroupId(initialGroupId);
    }
  }, [isOpen, initialGroupId, storeId]);

  const activeGroup = useMemo(
    () =>
      PRESET_COMBO_GROUPS.find((g) => g.id === activeGroupId) ?? PRESET_COMBO_GROUPS[0],
    [activeGroupId]
  );

  // Merge permanent overrides + temporary session swaps
  const effectiveOverrides = useMemo(
    () => ({ ...overrides, ...sessionSwaps }),
    [overrides, sessionSwaps]
  );

  const resolvedSlots = useMemo(
    () =>
      activeGroup.slots.map((slot) =>
        resolveComboSlot(slot, medicines, batches, blockExpiredSale, effectiveOverrides)
      ),
    [activeGroup, medicines, batches, blockExpiredSale, effectiveOverrides]
  );

  // Reset default loose qtys cleanly when switching group
  useEffect(() => {
    if (!isOpen) return;
    const nextLoose: Record<string, number> = {};
    const nextStrips: Record<string, number> = {};
    for (const s of activeGroup.slots) {
      nextLoose[s.slotId] = s.defaultLooseTabs;
      nextStrips[s.slotId] = 0;
    }
    setLooseQtyBySlot(nextLoose);
    setStripsQtyBySlot(nextStrips);
    setSwappingSlotId(null);
    setSwapSearch('');
  }, [isOpen, activeGroup]);

  const swapCandidates = useMemo(() => {
    if (!swappingSlotId) return [];
    const q = swapSearch.trim().toLowerCase();
    const list = q
      ? medicines.filter(
          (m) =>
            m.name.toLowerCase().includes(q) ||
            (m.salt && m.salt.toLowerCase().includes(q))
        )
      : medicines.slice(0, 40);
    return list
      .slice(0, 40)
      .map((med) => ({
        med,
        batch: pickBestBatchForFastAdd(batches, med.id, blockExpiredSale),
      }))
      .sort((a, b) => Number(Boolean(b.batch)) - Number(Boolean(a.batch)));
  }, [swappingSlotId, swapSearch, medicines, batches, blockExpiredSale]);

  const handleSelectSwap = (slotId: string, medId: string, saveForever: boolean) => {
    setSessionSwaps((prev) => ({ ...prev, [slotId]: medId }));
    if (saveForever) {
      const next = { ...overrides, [slotId]: medId };
      setOverrides(next);
      saveComboSlotOverrides(next, storeId);
    }
    setSwappingSlotId(null);
    setSwapSearch('');
  };

  const applyAllLoose = (qty: number) => {
    const next: Record<string, number> = {};
    const nextStr: Record<string, number> = {};
    for (const slot of activeGroup.slots) {
      next[slot.slotId] = qty;
      nextStr[slot.slotId] = 0;
    }
    setLooseQtyBySlot(next);
    setStripsQtyBySlot(nextStr);
  };

  const selections = useMemo(() => {
    const items: Array<{ slotId: string; med: Medicine; batch: MedicineBatch; strips: number; looseTabs: number; estAmount: number }> = [];
    for (const rs of resolvedSlots) {
      if (!rs.med || !rs.batch) continue;
      const packSize = Math.max(1, rs.med.packSize || 1);
      const rawStrips = Math.max(0, stripsQtyBySlot[rs.slot.slotId] ?? 0);
      const rawLoose = packSize > 1 ? Math.max(0, looseQtyBySlot[rs.slot.slotId] ?? 0) : 0;
      const finalStrips = packSize === 1 && rawStrips === 0 ? 1 : rawStrips;
      if (finalStrips <= 0 && rawLoose <= 0) continue;
      const rate = getBatchTierRate(rs.batch, billTier);
      const gstPct = rs.batch.batchGstRate ?? rs.med.gstPct ?? 0;
      const baseAmt = rate * (finalStrips + rawLoose / packSize);
      const estAmount = round2(baseAmt * (1 + gstPct / 100));
      items.push({
        slotId: rs.slot.slotId,
        med: rs.med,
        batch: rs.batch,
        strips: finalStrips,
        looseTabs: rawLoose,
        estAmount,
      });
    }
    return items;
  }, [resolvedSlots, looseQtyBySlot, stripsQtyBySlot, billTier]);

  const totalEstimate = useMemo(
    () => round2(selections.reduce((sum, it) => sum + it.estAmount, 0)),
    [selections]
  );

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[120] bg-slate-900/60 flex items-center justify-center p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Quick Group Bill"
        className="bg-white border border-[#8fb2c9] shadow-2xl w-full max-w-2xl max-h-[92vh] rounded-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Clean Minimal Header */}
        <div className="px-4 py-3 bg-[#006763] text-white flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h2 className="text-[18px] font-bold leading-tight">
              Quick Group Bill
            </h2>
            <p className="text-[12.5px] text-[#d5f2ed] truncate">
              Set tablet counts, check rates, swap if needed
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[40px] min-w-[40px] rounded-xl hover:bg-white/15 flex items-center justify-center cursor-pointer"
          >
            <span className="material-symbols-outlined text-[24px]">close</span>
          </button>
        </div>

        {/* 3 Big Group Tabs */}
        <div className="px-3 pt-2.5 pb-2 bg-[#f3f8fb] border-b border-slate-200 grid grid-cols-3 gap-2 shrink-0">
          {PRESET_COMBO_GROUPS.map((grp) => {
            const active = grp.id === activeGroup.id;
            return (
              <button
                key={grp.id}
                type="button"
                onClick={() => setActiveGroupId(grp.id)}
                className={`min-h-[52px] px-2.5 py-1.5 rounded-xl border text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#0b2e4e] text-white border-[#0b2e4e]'
                    : 'bg-white text-[#171D1C] border-slate-300 hover:bg-[#e6f3f1]'
                }`}
              >
                <div className="text-[13.5px] font-extrabold leading-tight">{grp.shortLabel}</div>
                <div
                  className={`text-[11px] truncate mt-0.5 ${
                    active ? 'text-slate-200' : 'text-slate-500'
                  }`}
                >
                  {grp.title}
                </div>
              </button>
            );
          })}
        </div>

        {/* Date + Quick Loose Set All Row */}
        <div className="px-4 py-2.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <label htmlFor="combo-bill-date" className="text-[13px] font-bold text-[#0b2e4e]">
              Date:
            </label>
            <input
              id="combo-bill-date"
              type="date"
              value={billDate}
              onChange={(e) => setBillDate(e.target.value)}
              className="h-9 px-2.5 rounded-lg border border-slate-300 text-[13px] font-mono font-bold text-[#0b2e4e] focus:outline-none focus:border-[#006763]"
            />
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[12.5px] font-bold text-slate-600">Set all tabs:</span>
            {[2, 4, 6, 10].map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => applyAllLoose(q)}
                className="min-h-[34px] px-2.5 rounded-lg bg-[#e6f3f1] hover:bg-[#006763] hover:text-white border border-[#006763]/40 text-[#003734] text-[12.5px] font-mono font-bold cursor-pointer transition-colors"
              >
                {q}
              </button>
            ))}
          </div>
        </div>

        {/* Rows List */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3 flex flex-col gap-2.5 bg-[#f6faf9]">
          {resolvedSlots.map(({ slot, med, batch }) => {
            const packSize = Math.max(1, med?.packSize ?? 10);
            const canLoose = packSize > 1;
            const looseVal = looseQtyBySlot[slot.slotId] ?? slot.defaultLooseTabs;
            const stripsVal = stripsQtyBySlot[slot.slotId] ?? 0;
            const ratePerStrip = batch ? getBatchTierRate(batch, billTier) : 0;
            const perTabRate = canLoose ? round2(ratePerStrip / packSize) : ratePerStrip;
            const gstPct = batch ? (batch.batchGstRate ?? med?.gstPct ?? 0) : 0;
            const rowEst =
              batch && (stripsVal > 0 || looseVal > 0)
                ? round2(
                    ratePerStrip *
                      (stripsVal + (canLoose ? looseVal / packSize : 0)) *
                      (1 + gstPct / 100)
                  )
                : 0;
            const isSwapping = swappingSlotId === slot.slotId;

            return (
              <div
                key={slot.slotId}
                className="bg-white border border-[#bcc9c7] rounded-xl p-3 flex flex-col gap-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[15px] font-bold text-[#171D1C]">
                        {med ? med.name : slot.displayName}
                      </span>
                      {med && med.name.toLowerCase() !== slot.displayName.toLowerCase() && (
                        <span className="text-[11px] font-medium text-slate-500">
                          ({slot.displayName})
                        </span>
                      )}
                    </div>
                    {batch && med ? (
                      <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] font-mono tabular-nums text-slate-600">
                        <span className="inline-flex items-center gap-1 font-bold text-[#0b2e4e] whitespace-nowrap">
                          Rate: {formatINR(ratePerStrip)}/{canLoose ? 'str' : 'pack'}
                          {canLoose && (
                            <span className="font-semibold text-slate-500">
                              ({formatINR(perTabRate)}/tab)
                            </span>
                          )}
                        </span>
                        {batch.mrp > 0 && (
                          <span className="text-slate-500 whitespace-nowrap">
                            MRP {formatINR(batch.mrp)}
                          </span>
                        )}
                        <span className="text-slate-600 whitespace-nowrap">
                          Stock: {batch.stripsInStock} str
                          {batch.looseTabsInStock > 0 ? ` + ${batch.looseTabsInStock} tab` : ''}
                        </span>
                        {rowEst > 0 && (
                          <span className="font-bold text-[#006763] whitespace-nowrap">
                            = {formatINR(rowEst)}
                            {gstPct > 0 && (
                              <span className="ml-1 text-[10.5px] font-medium text-slate-500">
                                (incl. {gstPct}% GST)
                              </span>
                            )}
                          </span>
                        )}
                      </div>
                    ) : (
                      <div className="text-[12.5px] text-rose-600 font-semibold mt-0.5">
                        {med ? 'Out of stock' : `${slot.displayName} is not in stock yet`}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setSwappingSlotId(isSwapping ? null : slot.slotId);
                        setSwapSearch('');
                      }}
                      className={`min-h-[38px] px-3 rounded-lg border text-[12.5px] font-bold cursor-pointer inline-flex items-center gap-1 ${
                        isSwapping
                          ? 'bg-[#0b2e4e] text-white border-[#0b2e4e]'
                          : 'bg-[#f3f8fb] text-[#0b2e4e] border-[#8fb2c9] hover:bg-[#dfeef7]'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[16px]">swap_horiz</span>
                      Swap
                    </button>
                  </div>
                </div>

                {/* Inline Swap Picker */}
                {isSwapping && (
                  <div className="p-2.5 bg-[#f8fbfd] border border-[#8fb2c9] rounded-lg flex flex-col gap-2">
                    <input
                      type="text"
                      value={swapSearch}
                      onChange={(e) => setSwapSearch(e.target.value)}
                      placeholder="Search replacement medicine (e.g. Aceclo SP)..."
                      className="w-full h-10 px-3 bg-white border border-slate-300 rounded-lg text-[13.5px] focus:outline-none focus:border-[#006763]"
                      autoFocus
                    />
                    <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 border border-slate-200 bg-white rounded-lg">
                      {swapCandidates.map(({ med: cMed, batch: cBatch }) => (
                        <div
                          key={cMed.id}
                          className="px-2.5 py-2 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="text-[13.5px] font-bold text-[#0b2e4e] truncate">
                              {cMed.name}
                            </div>
                            <div className="text-[11.5px] font-mono text-slate-500 tabular-nums">
                              {cBatch
                                ? `Rate ${formatINR(getBatchTierRate(cBatch, billTier))}/str${cBatch.mrp > 0 ? ` · MRP ${formatINR(cBatch.mrp)}` : ''} · ${cBatch.stripsInStock} str`
                                : 'No stock'}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleSelectSwap(slot.slotId, cMed.id, false)}
                              className="px-2.5 py-1.5 rounded bg-[#e6f3f1] text-[#003734] text-[12px] font-bold cursor-pointer hover:bg-[#cce8e3]"
                            >
                              Just Now
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSelectSwap(slot.slotId, cMed.id, true)}
                              className="px-2.5 py-1.5 rounded bg-[#006763] text-white text-[12px] font-bold cursor-pointer hover:bg-[#00514e]"
                            >
                              Always
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Qty Controls or Quick Add Missing */}
                {!med || !batch ? (
                  onOpenQuickAdd && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenQuickAdd(
                          med ? { existingMedicine: med } : { initialName: slot.displayName }
                        );
                      }}
                      className="min-h-[42px] px-3 rounded-lg bg-[#dfeef7] text-[#0b2e4e] border border-[#8fb2c9] text-[13px] font-bold cursor-pointer hover:bg-[#cce2ef]"
                    >
                      + {med ? `Add stock for ${med.name}` : `Add ${slot.displayName} to stock`}
                    </button>
                  )
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    {/* Big Loose Qty Stepper */}
                    <div className="flex items-center gap-1.5">
                      <span className="text-[12.5px] font-bold text-[#047857]">
                        {canLoose ? 'Loose Tabs:' : 'Qty:'}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          canLoose
                            ? setLooseQtyBySlot((p) => ({
                                ...p,
                                [slot.slotId]: Math.max(0, (p[slot.slotId] ?? 0) - 1),
                              }))
                            : setStripsQtyBySlot((p) => ({
                                ...p,
                                [slot.slotId]: Math.max(0, (p[slot.slotId] ?? 0) - 1),
                              }))
                        }
                        className="w-10 h-10 rounded-lg bg-[#e6f3f1] border border-[#006763]/40 text-[#003734] text-[18px] font-bold cursor-pointer"
                      >
                        −
                      </button>
                      <input
                        type="number"
                        min={0}
                        value={canLoose ? looseVal : stripsVal}
                        onChange={(e) => {
                          const v = Math.max(0, Math.floor(Number(e.target.value) || 0));
                          if (canLoose) {
                            setLooseQtyBySlot((p) => ({ ...p, [slot.slotId]: v }));
                          } else {
                            setStripsQtyBySlot((p) => ({ ...p, [slot.slotId]: v }));
                          }
                        }}
                        className="w-14 h-10 text-center rounded-lg border-2 border-[#006763] text-[16px] font-mono font-bold text-[#0b2e4e] tabular-nums focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          canLoose
                            ? setLooseQtyBySlot((p) => ({
                                ...p,
                                [slot.slotId]: (p[slot.slotId] ?? 0) + 1,
                              }))
                            : setStripsQtyBySlot((p) => ({
                                ...p,
                                [slot.slotId]: (p[slot.slotId] ?? 0) + 1,
                              }))
                        }
                        className="w-10 h-10 rounded-lg bg-[#e6f3f1] border border-[#006763]/40 text-[#003734] text-[18px] font-bold cursor-pointer"
                      >
                        +
                      </button>
                    </div>

                    {/* Quick Tap Chips */}
                    {canLoose && (
                      <div className="flex items-center gap-1 flex-wrap">
                        {QUICK_LOOSE_CHOICES.map((q) => (
                          <button
                            key={q}
                            type="button"
                            onClick={() =>
                              setLooseQtyBySlot((p) => ({ ...p, [slot.slotId]: q }))
                            }
                            className={`min-h-[34px] min-w-[34px] px-2 rounded-lg text-[12px] font-mono font-bold border cursor-pointer ${
                              looseVal === q
                                ? 'bg-[#006763] text-white border-[#006763]'
                                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                            }`}
                          >
                            {q}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Clean Big Footer */}
        <div className="px-4 py-3 bg-white border-t border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div>
            <div className="text-[12px] font-bold text-slate-500">Est. Total</div>
            <div className="text-[24px] font-mono font-extrabold text-[#171D1C] tabular-nums leading-tight">
              {formatINR(totalEstimate)}
            </div>
          </div>

          <button
            type="button"
            disabled={selections.length === 0}
            onClick={() => {
              onConfirmAdd(
                selections.map((s) => ({
                  med: s.med,
                  batch: s.batch,
                  strips: s.strips,
                  looseTabs: s.looseTabs,
                })),
                billDate
              );
              onClose();
            }}
            className={`min-h-[50px] px-6 rounded-xl text-[15.5px] font-bold inline-flex items-center gap-2 transition-colors ${
              selections.length === 0
                ? 'bg-slate-200 text-slate-500 cursor-not-allowed'
                : 'bg-[#006763] hover:bg-[#004f4c] text-white cursor-pointer'
            }`}
          >
            <span className="material-symbols-outlined text-[20px]">receipt_long</span>
            Add to Bill ({selections.length})
          </button>
        </div>
      </div>
    </div>
  );
};
