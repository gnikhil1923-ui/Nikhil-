import React, { useEffect, useMemo, useState } from 'react';
import {
  BillTier,
  Customer,
  Medicine,
  MedicineBatch,
  ShiftBillEntry,
} from '../types/pharmacy';
import { formatINR } from '../utils/billing';
import {
  CustomerMedicineMemory,
  computeCustomerPurchaseMemory,
  formatQtySummary,
  formatShortDateKey,
} from '../utils/customerRates';
import { formatFastMedLabel, pickBestBatchForFastAdd } from '../utils/fastMedicines';

interface CustomerRateCardProps {
  customer: Customer;
  salesHistory: ShiftBillEntry[];
  medicines: Medicine[];
  batches: MedicineBatch[];
  blockExpiredSale: boolean;
  compact?: boolean;
  onSaveRateProfile: (
    customerId: string,
    profile: { defaultDiscPct: number; defaultBillTier: BillTier; rateNote: string }
  ) => void;
  onAddWithCustomerRate: (
    med: Medicine,
    batch: MedicineBatch,
    opts: {
      strips: number;
      looseTabs: number;
      customRate?: number;
      discPct?: number;
    }
  ) => void;
  onRepeatLastBill: (items: CustomerMedicineMemory[]) => void;
}

export const CustomerRateCard: React.FC<CustomerRateCardProps> = ({
  customer,
  salesHistory,
  medicines,
  batches,
  blockExpiredSale,
  compact = false,
  onSaveRateProfile,
  onAddWithCustomerRate,
  onRepeatLastBill,
}) => {
  const [expanded, setExpanded] = useState(true);
  const [editing, setEditing] = useState(false);
  const [filterQuery, setFilterQuery] = useState('');
  const [draftDisc, setDraftDisc] = useState(String(customer.defaultDiscPct ?? 0));
  const [draftTier, setDraftTier] = useState<BillTier>(customer.defaultBillTier ?? 'retail');
  const [draftNote, setDraftNote] = useState(customer.rateNote ?? '');

  useEffect(() => {
    setDraftDisc(String(customer.defaultDiscPct ?? 0));
    setDraftTier(customer.defaultBillTier ?? 'retail');
    setDraftNote(customer.rateNote ?? '');
    setEditing(false);
    setFilterQuery('');
  }, [customer.id, customer.defaultDiscPct, customer.defaultBillTier, customer.rateNote]);

  const memory = useMemo(
    () => computeCustomerPurchaseMemory(salesHistory, customer),
    [salesHistory, customer]
  );

  const medById = useMemo(() => {
    const map = new Map<string, Medicine>();
    for (const m of medicines) map.set(m.id, m);
    return map;
  }, [medicines]);

  const lastBillMemories = useMemo(() => {
    if (!memory.lastBill?.items?.length) return [];
    const ids = new Set(memory.lastBill.items.map((it) => it.medicineId));
    return memory.medicines.filter((m) => ids.has(m.medicineId));
  }, [memory]);

  const visibleMedicines = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    const list = q
      ? memory.medicines.filter((m) => m.medicineName.toLowerCase().includes(q))
      : memory.medicines;
    return list.slice(0, expanded ? 24 : 6);
  }, [memory.medicines, filterQuery, expanded]);

  const fixedDisc = typeof customer.defaultDiscPct === 'number' ? customer.defaultDiscPct : 0;
  const effectiveTierLabel =
    customer.defaultBillTier === 'doctor' ? 'Doctor Rate' : 'Retail';

  const handleSave = () => {
    const parsedDisc = Math.min(100, Math.max(0, Number(draftDisc) || 0));
    onSaveRateProfile(customer.id, {
      defaultDiscPct: parsedDisc,
      defaultBillTier: draftTier,
      rateNote: draftNote.trim().slice(0, 160),
    });
    setEditing(false);
  };

  return (
    <div
      className={`border-b border-[#b59d65] bg-[#fffbeb] text-[#3b2f13] ${
        compact ? 'px-2 py-1.5 mb-1.5 rounded border border-[#d6c289]' : 'px-2.5 py-1.5'
      }`}
    >
      {/* Summary Header */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
          <span className="material-symbols-outlined text-[16px] text-[#92400e] shrink-0">
            person_check
          </span>
          <span className="text-[12px] font-bold text-[#451a03] truncate">
            {customer.name}
          </span>
          <span className="px-1.5 py-0.5 text-[10px] font-mono font-bold bg-[#fef3c7] border border-[#d97706]/50 text-[#92400e]">
            {effectiveTierLabel}
          </span>
          {fixedDisc > 0 && (
            <span className="px-1.5 py-0.5 text-[10.5px] font-mono font-bold bg-[#047857] text-white tabular-nums rounded">
              {fixedDisc}% fixed disc
            </span>
          )}
          {memory.totalBills > 0 && (
            <span className="text-[11px] font-mono text-[#78350f]">
              · {memory.totalBills} bills
              {memory.lastDateKey ? ` (last ${formatShortDateKey(memory.lastDateKey)})` : ''}
            </span>
          )}
          {customer.rateNote && !editing && (
            <span className="text-[11.5px] font-semibold text-[#92400e] italic">
              — “{customer.rateNote}”
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {lastBillMemories.length > 0 && (
            <button
              type="button"
              tabIndex={-1}
              onClick={() => onRepeatLastBill(lastBillMemories)}
              className={`px-2.5 py-1 rounded-lg text-[11.5px] font-bold bg-[#006763] text-white border border-[#00514e] hover:bg-[#00514e] cursor-pointer inline-flex items-center gap-1 whitespace-nowrap ${
                compact ? 'min-h-[32px]' : 'min-h-[28px]'
              }`}
              title="Add all items from last bill at their last rate"
            >
              <span className="material-symbols-outlined text-[14px]">replay</span>
              Repeat Last Bill ({lastBillMemories.length})
            </button>
          )}
          <button
            type="button"
            tabIndex={-1}
            onClick={() => setEditing((v) => !v)}
            className={`px-2.5 py-1 rounded-lg text-[11.5px] font-bold bg-white text-[#78350f] border border-[#d6c289] hover:bg-[#fef3c7] cursor-pointer whitespace-nowrap ${
              compact ? 'min-h-[32px]' : 'min-h-[28px]'
            }`}
          >
            {editing ? 'Close' : fixedDisc > 0 || customer.rateNote ? 'Edit Rate' : '+ Disc / Note'}
          </button>
          {memory.medicines.length > 0 && (
            <button
              type="button"
              tabIndex={-1}
              onClick={() => setExpanded((v) => !v)}
              className="px-1 py-0.5 min-h-[28px] text-[#78350f] hover:bg-[#fef3c7] cursor-pointer rounded"
              title={expanded ? 'Hide' : 'View past medicines'}
            >
              <span className="material-symbols-outlined text-[16px]">
                {expanded ? 'expand_less' : 'expand_more'}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Inline Rate & Note Editor (syncs to cloud for owner + staff!) */}
      {editing && (
        <div className="mt-2 p-2.5 bg-white rounded-xl border border-[#d6c289] flex flex-wrap items-end gap-2">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-0.5">
              Rate Type
            </label>
            <div className="inline-flex border border-slate-300 rounded-lg overflow-hidden">
              <button
                type="button"
                onClick={() => setDraftTier('retail')}
                className={`px-2.5 py-1 text-[11.5px] font-bold cursor-pointer ${
                  draftTier === 'retail' ? 'bg-[#0b2e4e] text-white' : 'bg-white text-slate-700'
                }`}
              >
                Retail
              </button>
              <button
                type="button"
                onClick={() => setDraftTier('doctor')}
                className={`px-2.5 py-1 text-[11.5px] font-bold cursor-pointer ${
                  draftTier === 'doctor' ? 'bg-[#006763] text-white' : 'bg-white text-slate-700'
                }`}
              >
                Doctor Rate
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-0.5">
              Fixed Disc %
            </label>
            <input
              type="number"
              min={0}
              max={100}
              step={0.5}
              value={draftDisc}
              onChange={(e) => setDraftDisc(e.target.value)}
              className="w-20 px-2 py-1 text-[12.5px] font-mono font-bold border border-slate-300 rounded-lg focus:outline-none focus:border-[#006763]"
              placeholder="0"
            />
          </div>

          <div className="flex-1 min-w-[160px]">
            <label className="block text-[11px] font-bold text-slate-600 mb-0.5">
              Staff Note (visible on all devices)
            </label>
            <input
              type="text"
              maxLength={160}
              value={draftNote}
              onChange={(e) => setDraftNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSave();
              }}
              placeholder="e.g. Bengali Doctor — wholesale rate, cash"
              className="w-full px-2.5 py-1 text-[12.5px] border border-slate-300 rounded-lg focus:outline-none focus:border-[#006763]"
            />
          </div>

          <button
            type="button"
            onClick={handleSave}
            className="px-3.5 py-1.5 rounded-lg bg-[#047857] text-white text-[12px] font-bold cursor-pointer hover:bg-[#065f46]"
          >
            Save
          </button>
        </div>
      )}

      {/* Past medicines & exact last rates */}
      {memory.medicines.length > 0 && expanded && (
        <div className="mt-1.5">
          {memory.medicines.length > 6 && (
            <div className="mb-1 flex items-center gap-1.5">
              <input
                type="text"
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
                placeholder={`Search ${customer.name}'s ${memory.medicines.length} past medicines...`}
                className="w-full max-w-xs px-2.5 py-1 text-[11.5px] bg-white border border-[#d6c289] rounded-lg focus:outline-none focus:border-[#006763]"
              />
            </div>
          )}
          <div className="flex items-stretch gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:thin]">
            {visibleMedicines.map((mem) => {
              const med = medById.get(mem.medicineId);
              const batch = med ? pickBestBatchForFastAdd(batches, med.id, blockExpiredSale) : null;
              const disabled = !med || !batch;
              return (
                <button
                  key={mem.medicineId}
                  type="button"
                  tabIndex={-1}
                  disabled={disabled}
                  onClick={() => {
                    if (!med || !batch) return;
                    onAddWithCustomerRate(med, batch, {
                      strips: mem.lastStrips,
                      looseTabs: mem.lastLooseTabs,
                      customRate: mem.lastUnitRate ?? undefined,
                      discPct: mem.lastDiscPct,
                    });
                  }}
                  title={
                    disabled
                      ? `${mem.medicineName} — Out of stock`
                      : `Add ${mem.medicineName} at last rate given to ${customer.name}`
                  }
                  className={`shrink-0 min-w-[146px] max-w-[195px] text-left px-2 py-1 border transition-colors ${
                    disabled
                      ? 'bg-slate-50 border-slate-200 text-slate-400 cursor-not-allowed'
                      : 'bg-white border-[#d6c289] hover:bg-[#e6f3f1] hover:border-[#006763] text-[#0b2e4e] cursor-pointer'
                  }`}
                >
                  <div className="text-[11px] font-bold truncate leading-tight">
                    {formatFastMedLabel(mem.medicineName)}
                  </div>
                  <div className="flex items-center justify-between gap-1 mt-0.5 text-[10.5px] font-mono tabular-nums">
                    <span className="font-bold text-[#047857]">
                      {mem.lastUnitRate ? `${formatINR(mem.lastUnitRate)}/str` : '—'}
                      {mem.lastDiscPct > 0 ? ` · ${mem.lastDiscPct}%` : ''}
                    </span>
                    <span className="text-slate-500">
                      {formatQtySummary(mem.lastStrips, mem.lastLooseTabs, mem.packUnit)}
                    </span>
                  </div>
                  <div className="text-[10px] font-mono text-slate-500 truncate">
                    {formatShortDateKey(mem.lastDateKey)}
                    {mem.billCount > 1 ? ` · ${mem.billCount}×` : ''}
                    {disabled ? ' · Out of stock' : ''}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
