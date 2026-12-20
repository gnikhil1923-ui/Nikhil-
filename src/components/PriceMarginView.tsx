import React, { useMemo, useState } from 'react';
import { ArrowRightLeft, Package, TrendingDown } from 'lucide-react';
import { Medicine, MedicineBatch, ShiftBillEntry } from '../types/pharmacy';
import { formatINR, round2 } from '../utils/billing';

interface PriceMarginViewProps {
  medicines: Medicine[];
  batches: MedicineBatch[];
  sales: ShiftBillEntry[];
  isMobileApp?: boolean;
  onOpenStock?: () => void;
}

export const PriceMarginView: React.FC<PriceMarginViewProps> = ({
  medicines,
  batches,
  sales,
  isMobileApp = false,
  onOpenStock,
}) => {
  const [tab, setTab] = useState<'risk' | 'swaps' | 'dead'>('risk');

  const medById = useMemo(() => {
    const map = new Map<string, Medicine>();
    for (const m of medicines) map.set(m.id, m);
    return map;
  }, [medicines]);

  const activeBatches = useMemo(
    () =>
      batches.filter(
        (b) =>
          (b.status === 'active' || b.status === 'clearance') &&
          (b.stripsInStock > 0 || b.looseTabsInStock > 0)
      ),
    [batches]
  );

  // 1. Margin Risk (<8% margin or selling below net purchase cost)
  const marginRiskRows = useMemo(() => {
    return activeBatches
      .map((b) => {
        const med = medById.get(b.medicineId);
        if (!med) return null;
        const cost = b.netRate && b.netRate > 0 ? b.netRate : b.ptr;
        const sell = b.baseRate > 0 ? b.baseRate : b.mrp;
        if (cost <= 0 || sell <= 0) return null;
        const profit = round2(sell - cost);
        const marginPct = round2((profit / sell) * 100);
        if (marginPct >= 10) return null;
        return { batch: b, med, cost, sell, profit, marginPct };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => a.marginPct - b.marginPct);
  }, [activeBatches, medById]);

  // 2. Better-Margin Same-Salt Swaps
  const betterMarginSwaps = useMemo(() => {
    const bySalt = new Map<
      string,
      Array<{ med: Medicine; batch: MedicineBatch; marginPct: number; profit: number }>
    >();

    for (const b of activeBatches) {
      const med = medById.get(b.medicineId);
      if (!med || !med.saltGroupKey) continue;
      const cost = b.netRate && b.netRate > 0 ? b.netRate : b.ptr;
      const sell = b.baseRate > 0 ? b.baseRate : b.mrp;
      if (cost <= 0 || sell <= 0) continue;
      const profit = round2(sell - cost);
      const marginPct = round2((profit / sell) * 100);
      const list = bySalt.get(med.saltGroupKey) ?? [];
      list.push({ med, batch: b, marginPct, profit });
      bySalt.set(med.saltGroupKey, list);
    }

    const swaps: Array<{
      salt: string;
      lower: { med: Medicine; marginPct: number; profit: number };
      higher: { med: Medicine; marginPct: number; profit: number };
      extraPct: number;
    }> = [];

    for (const list of bySalt.values()) {
      if (list.length < 2) continue;
      // Pick one representative batch per medicine
      const bestByMed = new Map<string, (typeof list)[number]>();
      for (const item of list) {
        const cur = bestByMed.get(item.med.id);
        if (!cur || item.marginPct > cur.marginPct) bestByMed.set(item.med.id, item);
      }
      const unique = Array.from(bestByMed.values()).sort((a, b) => a.marginPct - b.marginPct);
      if (unique.length < 2) continue;
      const low = unique[0];
      const high = unique[unique.length - 1];
      const diff = round2(high.marginPct - low.marginPct);
      if (diff >= 5) {
        swaps.push({
          salt: low.med.salt || high.med.salt,
          lower: { med: low.med, marginPct: low.marginPct, profit: low.profit },
          higher: { med: high.med, marginPct: high.marginPct, profit: high.profit },
          extraPct: diff,
        });
      }
    }

    return swaps.sort((a, b) => b.extraPct - a.extraPct);
  }, [activeBatches, medById]);

  // 3. Dead / Slow Stock (0 units sold across recorded sales)
  const deadStockRows = useMemo(() => {
    const soldMedIds = new Set<string>();
    for (const s of sales) {
      for (const it of s.items ?? []) {
        soldMedIds.add(it.medicineId);
      }
    }
    const grouped = new Map<string, { med: Medicine; packs: number; value: number }>();
    for (const b of activeBatches) {
      if (soldMedIds.has(b.medicineId)) continue;
      const med = medById.get(b.medicineId);
      if (!med) continue;
      const cost = b.netRate && b.netRate > 0 ? b.netRate : b.ptr;
      const val = round2(b.stripsInStock * cost);
      const cur = grouped.get(med.id) ?? { med, packs: 0, value: 0 };
      cur.packs += b.stripsInStock;
      cur.value = round2(cur.value + val);
      grouped.set(med.id, cur);
    }
    return Array.from(grouped.values()).sort((a, b) => b.value - a.value);
  }, [activeBatches, medById, sales]);

  const deadCapital = useMemo(
    () => round2(deadStockRows.reduce((s, r) => s + r.value, 0)),
    [deadStockRows]
  );

  return (
    <div
      className={`mx-auto w-full ${
        isMobileApp ? 'max-w-[480px] px-3 py-3' : 'max-w-[1120px] px-4 py-5 md:px-6'
      } flex flex-col gap-5 text-[#171D1C]`}
    >
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-['Ubuntu',sans-serif] text-[22px] font-bold tracking-tight text-[#003734]">
            Margins &amp; Dead Stock
          </h1>
          <p className="text-[13px] text-[#3D4948] mt-0.5">
            Kam margin wale batch, behtar margin same-salt options, aur bina bike atka hua paisa dekhein.
          </p>
        </div>

        {onOpenStock && (
          <button
            type="button"
            onClick={onOpenStock}
            className="min-h-[38px] px-3.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-[12.5px] font-semibold text-[#003734] self-start cursor-pointer"
          >
            Open Stock
          </button>
        )}
      </div>

      {/* 3 Calm Summary Stats */}
      <div className="grid grid-cols-3 gap-2.5 sm:gap-4 tabular-nums">
        <div className="rounded-2xl bg-white border border-slate-200 p-3.5">
          <div className="text-[11px] font-semibold text-[#3D4948]">Low Margin</div>
          <div className="font-['Ubuntu',sans-serif] text-[20px] sm:text-[24px] font-bold text-[#93000A]">
            {marginRiskRows.length}
          </div>
        </div>
        <div className="rounded-2xl bg-white border border-slate-200 p-3.5">
          <div className="text-[11px] font-semibold text-[#3D4948]">Better Swaps</div>
          <div className="font-['Ubuntu',sans-serif] text-[20px] sm:text-[24px] font-bold text-[#006763]">
            {betterMarginSwaps.length}
          </div>
        </div>
        <div className="rounded-2xl bg-white border border-slate-200 p-3.5">
          <div className="text-[11px] font-semibold text-[#3D4948]">Idle Capital</div>
          <div className="font-['Ubuntu',sans-serif] text-[20px] sm:text-[24px] font-bold text-[#171D1C]">
            {formatINR(deadCapital, false)}
          </div>
        </div>
      </div>

      {/* Clean Segment Tabs */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: 'risk', label: `Margin Risk (${marginRiskRows.length})`, icon: TrendingDown },
            { id: 'swaps', label: `Better Swaps (${betterMarginSwaps.length})`, icon: ArrowRightLeft },
            { id: 'dead', label: `Slow / Dead (${deadStockRows.length})`, icon: Package },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`min-h-[38px] px-3.5 rounded-xl text-[12.5px] font-semibold border inline-flex items-center gap-1.5 cursor-pointer ${
                active
                  ? 'bg-[#003734] text-white border-[#003734]'
                  : 'bg-white text-[#3D4948] border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon size={14} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {tab === 'risk' && (
        <div className="rounded-2xl bg-white border border-slate-200 divide-y divide-slate-100 overflow-hidden">
          {marginRiskRows.length === 0 ? (
            <div className="p-8 text-center text-[13px] text-[#3D4948]">
              Badhiya! Koi active batch 10% se kam margin par nahi hai.
            </div>
          ) : (
            marginRiskRows.map((r) => (
              <div
                key={r.batch.id}
                className="px-4 py-3 flex items-center justify-between gap-3 tabular-nums"
              >
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold text-[#171D1C] truncate">
                    {r.med.name}
                  </div>
                  <div className="font-mono text-[11px] text-[#3D4948]">
                    Batch {r.batch.batchNo} · Cost {formatINR(r.cost, true)} → Sell{' '}
                    {formatINR(r.sell, true)}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div
                    className={`font-mono text-[13.5px] font-bold ${
                      r.profit < 0 ? 'text-[#93000A]' : 'text-[#B45309]'
                    }`}
                  >
                    {r.marginPct}% margin
                  </div>
                  <div className="text-[11px] text-[#3D4948]">
                    {r.profit < 0 ? 'Loss ' : '+'}
                    {formatINR(Math.abs(r.profit), true)}/pack
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'swaps' && (
        <div className="flex flex-col gap-3">
          {betterMarginSwaps.length === 0 ? (
            <div className="rounded-2xl bg-white border border-slate-200 p-8 text-center text-[13px] text-[#3D4948]">
              Abhi koi same-salt brand comparison available nahi hai (1 salt ke 2+ brand stock mein chahiye).
            </div>
          ) : (
            betterMarginSwaps.map((sw, idx) => (
              <div
                key={`${sw.salt}-${idx}`}
                className="rounded-2xl bg-white border border-slate-200 p-4 flex flex-col gap-2 tabular-nums"
              >
                <div className="text-[11.5px] font-semibold text-[#006763] truncate">
                  {sw.salt}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                  <span className="text-[#3D4948]">
                    {sw.lower.med.name} ({sw.lower.marginPct}%)
                  </span>
                  <span className="font-bold text-[#15803D]">
                    → {sw.higher.med.name} ({sw.higher.marginPct}%) · +{sw.extraPct}% extra
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'dead' && (
        <div className="rounded-2xl bg-white border border-slate-200 divide-y divide-slate-100 overflow-hidden">
          {deadStockRows.length === 0 ? (
            <div className="p-8 text-center text-[13px] text-[#3D4948]">
              Sabhi active medicines mein sales movement hai.
            </div>
          ) : (
            deadStockRows.slice(0, 100).map((r) => (
              <div
                key={r.med.id}
                className="px-4 py-3 flex items-center justify-between gap-3 tabular-nums"
              >
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold text-[#171D1C] truncate">
                    {r.med.name}
                  </div>
                  <div className="text-[11.5px] text-[#3D4948] truncate">
                    Rack {r.med.rack || 'N/A'} · {r.packs} pack in stock
                  </div>
                </div>
                <div className="text-right shrink-0 font-mono text-[13px] font-bold text-[#171D1C]">
                  {formatINR(r.value, false)}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
