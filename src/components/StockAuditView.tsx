import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  ClipboardCheck,
  Download,
  Minus,
  Plus,
  Search,
} from 'lucide-react';
import { Medicine, MedicineBatch } from '../types/pharmacy';
import { formatINR, round2 } from '../utils/billing';
import {
  StockAuditSnapshot,
  loadStockAudits,
  saveStockAuditSnapshot,
} from '../utils/activityLog';
import { useScreenWakeLock } from '../hooks/useScreenWakeLock';
import {
  DRAFT_KEYS,
  clearDraft,
  loadDraft,
  saveDraft,
  usePageHideFlush,
} from '../utils/draftStorage';

interface StockAuditDraft {
  subTab?: 'count' | 'history';
  rackFilter?: string;
  search?: string;
  physicalCounts?: Record<string, number>;
  savedAt?: string;
}

interface StockAuditViewProps {
  medicines: Medicine[];
  batches: MedicineBatch[];
  storeId?: string | null;
  actorName?: string;
  isMobileApp?: boolean;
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
  onLogAction?: (title: string, detail: string, amount?: number) => void;
}

export const StockAuditView: React.FC<StockAuditViewProps> = ({
  medicines,
  batches,
  storeId,
  actorName = 'Owner',
  isMobileApp = false,
  onUpdateBatch,
  onLogAction,
}) => {
  const draftKey = DRAFT_KEYS.stockAuditDraft(storeId);
  const initialDraft = useMemo(() => loadDraft<StockAuditDraft>(draftKey), [draftKey]);

  const [subTab, setSubTab] = useState<'count' | 'history'>(
    () => (initialDraft?.subTab === 'history' ? 'history' : 'count')
  );
  const [rackFilter, setRackFilter] = useState<string>(
    () => initialDraft?.rackFilter || 'ALL'
  );
  const [search, setSearch] = useState(() => initialDraft?.search || '');
  const [physicalCounts, setPhysicalCounts] = useState<Record<string, number>>(
    () => (initialDraft?.physicalCounts && typeof initialDraft.physicalCounts === 'object' ? initialDraft.physicalCounts : {})
  );
  const [feedback, setFeedback] = useState<string | null>(() => {
    const count = initialDraft?.physicalCounts ? Object.keys(initialDraft.physicalCounts).length : 0;
    return count > 0 ? `Restored ${count} counted item(s).` : null;
  });
  const [audits, setAudits] = useState<StockAuditSnapshot[]>(() =>
    loadStockAudits(storeId)
  );

  // Keep phone screen awake while counting racks
  useScreenWakeLock(subTab === 'count' && Object.keys(physicalCounts).length > 0);

  const persistAuditDraftNow = useCallback(() => {
    const hasCounts = Object.keys(physicalCounts).length > 0;
    if (!hasCounts && rackFilter === 'ALL' && !search.trim() && subTab === 'count') {
      clearDraft(draftKey);
      return;
    }
    saveDraft<StockAuditDraft>(draftKey, {
      subTab,
      rackFilter,
      search,
      physicalCounts,
      savedAt: new Date().toISOString(),
    });
  }, [draftKey, subTab, rackFilter, search, physicalCounts]);

  useEffect(() => {
    persistAuditDraftNow();
  }, [persistAuditDraftNow]);

  usePageHideFlush(persistAuditDraftNow, true);

  useEffect(() => {
    if (!feedback) return;
    const t = window.setTimeout(() => setFeedback(null), 3200);
    return () => window.clearTimeout(t);
  }, [feedback]);

  const medById = useMemo(() => {
    const map = new Map<string, Medicine>();
    for (const m of medicines) map.set(m.id, m);
    return map;
  }, [medicines]);

  const racks = useMemo(() => {
    const set = new Set<string>();
    for (const m of medicines) {
      if (m.rack?.trim()) set.add(m.rack.trim().toUpperCase());
    }
    return Array.from(set).sort();
  }, [medicines]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return batches
      .filter((b) => b.status === 'active' || b.status === 'clearance')
      .map((b) => {
        const med = medById.get(b.medicineId);
        if (!med) return null;
        return { batch: b, med };
      })
      .filter((r): r is { batch: MedicineBatch; med: Medicine } => {
        if (!r) return false;
        if (rackFilter !== 'ALL' && (r.med.rack || '').trim().toUpperCase() !== rackFilter) {
          return false;
        }
        if (q) {
          const hit =
            r.med.name.toLowerCase().includes(q) ||
            r.batch.batchNo.toLowerCase().includes(q) ||
            r.med.salt.toLowerCase().includes(q) ||
            (r.med.rack || '').toLowerCase().includes(q);
          if (!hit) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const rCmp = (a.med.rack || '').localeCompare(b.med.rack || '');
        if (rCmp !== 0) return rCmp;
        return a.med.name.localeCompare(b.med.name);
      });
  }, [batches, medById, rackFilter, search]);

  const stats = useMemo(() => {
    let countedCount = 0;
    let matchedCount = 0;
    let shortCount = 0;
    let extraCount = 0;
    let netVarianceValue = 0;

    for (const { batch } of rows) {
      if (!(batch.id in physicalCounts)) continue;
      countedCount += 1;
      const phys = physicalCounts[batch.id];
      const diff = phys - batch.stripsInStock;
      const rate = batch.netRate && batch.netRate > 0 ? batch.netRate : batch.ptr;
      netVarianceValue += diff * rate;
      if (diff === 0) matchedCount += 1;
      else if (diff < 0) shortCount += 1;
      else extraCount += 1;
    }

    return {
      countedCount,
      matchedCount,
      shortCount,
      extraCount,
      netVarianceValue: round2(netVarianceValue),
    };
  }, [rows, physicalCounts]);

  const setCount = (batchId: string, next: number) => {
    setPhysicalCounts((prev) => ({
      ...prev,
      [batchId]: Math.max(0, Math.floor(Number.isFinite(next) ? next : 0)),
    }));
  };

  const handleApplyAdjustments = () => {
    const changed = rows.filter(
      ({ batch }) =>
        batch.id in physicalCounts && physicalCounts[batch.id] !== batch.stripsInStock
    );
    if (changed.length === 0) {
      const next = saveStockAuditSnapshot(
        {
          rackFilter,
          countedCount: stats.countedCount,
          matchedCount: stats.matchedCount,
          shortCount: stats.shortCount,
          extraCount: stats.extraCount,
          netVarianceValue: stats.netVarianceValue,
          actor: actorName,
        },
        storeId
      );
      setAudits(next);
      setFeedback('Audit log save ho gaya (koi stock change zaroori nahi tha).');
      window.setTimeout(() => setFeedback(null), 3000);
      return;
    }

    for (const { batch, med } of changed) {
      const nextStrips = physicalCounts[batch.id];
      onUpdateBatch(batch.id, med.id, {
        stripsInStock: nextStrips,
        looseTabsInStock: batch.looseTabsInStock,
        mrp: batch.mrp,
        ptr: batch.ptr,
        netRate: batch.netRate ?? batch.ptr,
        baseRate: batch.baseRate,
        doctorRate: batch.doctorRate ?? batch.ptr,
        expiry: batch.expiry,
        expiryDate: batch.expiryDate,
        rack: med.rack || 'A-01',
        supplierName: batch.supplierName || 'Local',
        purchaseInvoiceNo: batch.purchaseInvoiceNo,
        purchaseDate: batch.purchaseDate,
      });
    }

    const saved = saveStockAuditSnapshot(
      {
        rackFilter,
        countedCount: stats.countedCount,
        matchedCount: stats.matchedCount,
        shortCount: stats.shortCount,
        extraCount: stats.extraCount,
        netVarianceValue: stats.netVarianceValue,
        actor: actorName,
      },
      storeId
    );
    setAudits(saved);
    onLogAction?.(
      'Stock Audit Adjusted',
      `Rack ${rackFilter} · ${changed.length} batches reconciled`,
      stats.netVarianceValue
    );
    setPhysicalCounts({});
    clearDraft(draftKey);
    setFeedback(`${changed.length} batches update ho gaye aur audit save ho gaya.`);
    window.setTimeout(() => setFeedback(null), 3500);
  };

  const handleExportCsv = () => {
    const header = ['Rack', 'Medicine', 'Batch', 'Expiry', 'Software Qty', 'Physical Qty', 'Diff', 'PTR Variance'].join(',');
    const lines = rows.map(({ batch, med }) => {
      const phys = batch.id in physicalCounts ? physicalCounts[batch.id] : '';
      const diff = phys === '' ? '' : Number(phys) - batch.stripsInStock;
      const rate = batch.netRate && batch.netRate > 0 ? batch.netRate : batch.ptr;
      const variance = diff === '' ? '' : round2(Number(diff) * rate);
      return [
        `"${(med.rack || '').replace(/"/g, '""')}"`,
        `"${med.name.replace(/"/g, '""')}"`,
        `"${batch.batchNo}"`,
        `"${batch.expiry}"`,
        batch.stripsInStock,
        phys,
        diff,
        variance,
      ].join(',');
    });
    const blob = new Blob([[header, ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stock-audit-${rackFilter.toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className={`mx-auto w-full ${
        isMobileApp ? 'max-w-[480px] px-3 py-3' : 'max-w-[1120px] px-4 py-5 md:px-6'
      } flex flex-col gap-5 text-[#171D1C]`}
    >
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-['Ubuntu',sans-serif] text-[22px] font-bold tracking-tight text-[#003734]">
            Stock Audit &amp; Rack Tally
          </h1>
          <p className="text-[13px] text-[#3D4948] mt-0.5">
            Rack ke saamne khade hokar physical strips count karein aur mismatch 1-tap mein fix karein.
          </p>
        </div>

        <div className="inline-flex p-1 rounded-xl bg-white border border-[#BCC9C7] self-start shrink-0">
          <button
            type="button"
            onClick={() => setSubTab('count')}
            className={`px-3.5 py-1.5 rounded-lg text-[12.5px] font-semibold cursor-pointer ${
              subTab === 'count' ? 'bg-[#006763] text-white' : 'text-[#3D4948]'
            }`}
          >
            Tally Stock
          </button>
          <button
            type="button"
            onClick={() => setSubTab('history')}
            className={`px-3.5 py-1.5 rounded-lg text-[12.5px] font-semibold cursor-pointer ${
              subTab === 'history' ? 'bg-[#006763] text-white' : 'text-[#3D4948]'
            }`}
          >
            Past Audits ({audits.length})
          </button>
        </div>
      </div>

      {feedback && (
        <div className="rounded-xl bg-[#DCFCE7] border border-[#86EFAC] px-4 py-2.5 text-[13px] font-semibold text-[#14532D] flex items-center gap-2">
          <Check size={16} />
          <span>{feedback}</span>
        </div>
      )}

      {subTab === 'count' ? (
        <>
          {/* Summary Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 tabular-nums">
            <div className="rounded-2xl bg-white border border-slate-200 p-3">
              <div className="text-[11px] font-semibold text-[#3D4948]">Counted</div>
              <div className="font-['Ubuntu',sans-serif] text-[20px] font-bold text-[#171D1C]">
                {stats.countedCount} / {rows.length}
              </div>
            </div>
            <div className="rounded-2xl bg-white border border-slate-200 p-3">
              <div className="text-[11px] font-semibold text-[#3D4948]">Shortage</div>
              <div className="font-['Ubuntu',sans-serif] text-[20px] font-bold text-[#93000A]">
                {stats.shortCount}
              </div>
            </div>
            <div className="rounded-2xl bg-white border border-slate-200 p-3">
              <div className="text-[11px] font-semibold text-[#3D4948]">Extra Found</div>
              <div className="font-['Ubuntu',sans-serif] text-[20px] font-bold text-[#15803D]">
                {stats.extraCount}
              </div>
            </div>
            <div className="rounded-2xl bg-white border border-slate-200 p-3">
              <div className="text-[11px] font-semibold text-[#3D4948]">Net Variance</div>
              <div
                className={`font-['Ubuntu',sans-serif] text-[20px] font-bold ${
                  stats.netVarianceValue < 0
                    ? 'text-[#93000A]'
                    : stats.netVarianceValue > 0
                    ? 'text-[#15803D]'
                    : 'text-[#171D1C]'
                }`}
              >
                {stats.netVarianceValue > 0 ? '+' : ''}
                {formatINR(stats.netVarianceValue, false)}
              </div>
            </div>
          </div>

          {/* Search + Rack Filter + Actions */}
          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search
                size={16}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search medicine, batch or rack..."
                className="w-full h-11 pl-9 pr-3 rounded-xl border border-slate-200 bg-white text-[13.5px] focus:border-[#006763] focus:outline-none"
              />
            </div>

            <select
              value={rackFilter}
              onChange={(e) => setRackFilter(e.target.value)}
              className="h-11 px-3 rounded-xl border border-slate-200 bg-white text-[13px] font-semibold text-[#171D1C] focus:border-[#006763] focus:outline-none"
            >
              <option value="ALL">All Racks ({racks.length})</option>
              {racks.map((rk) => (
                <option key={rk} value={rk}>
                  Rack {rk}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={handleExportCsv}
              className="h-11 px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-[#171D1C] text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
            >
              <Download size={15} />
              <span>CSV</span>
            </button>

            <button
              type="button"
              disabled={stats.countedCount === 0}
              onClick={handleApplyAdjustments}
              className="h-11 px-4 rounded-xl bg-[#006763] hover:bg-[#003734] text-white text-[12.5px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45 shrink-0"
            >
              <ClipboardCheck size={16} />
              <span>Save &amp; Adjust</span>
            </button>
          </div>

          {/* Minimalist Tally List */}
          <div className="rounded-2xl bg-white border border-slate-200 divide-y divide-slate-100 overflow-hidden">
            {rows.length === 0 ? (
              <div className="p-8 text-center text-[13px] text-[#3D4948]">
                Koi active batch nahi mila.
              </div>
            ) : (
              rows.slice(0, 120).map(({ batch, med }) => {
                const isCounted = batch.id in physicalCounts;
                const phys = isCounted ? physicalCounts[batch.id] : batch.stripsInStock;
                const diff = isCounted ? phys - batch.stripsInStock : 0;

                return (
                  <div
                    key={batch.id}
                    className={`px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                      isCounted && diff !== 0
                        ? diff < 0
                          ? 'bg-[#FFDAD6]/20'
                          : 'bg-[#DCFCE7]/25'
                        : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-[10.5px] font-bold px-1.5 py-0.5 rounded bg-[#EAEFED] text-[#003734]">
                          {med.rack || 'N/A'}
                        </span>
                        <span className="text-[13.5px] font-semibold text-[#171D1C]">
                          {med.name}
                        </span>
                      </div>
                      <div className="font-mono text-[11px] text-[#3D4948] mt-0.5 tabular-nums">
                        Batch {batch.batchNo} · Exp {batch.expiry} · Software:{' '}
                        <strong>{batch.stripsInStock}</strong> pack
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                      {isCounted && (
                        <span
                          className={`font-mono text-[11px] font-bold px-2 py-0.5 rounded tabular-nums ${
                            diff === 0
                              ? 'bg-[#DCFCE7] text-[#14532D]'
                              : diff < 0
                              ? 'bg-[#FFDAD6] text-[#93000A]'
                              : 'bg-[#E6F3F1] text-[#003734]'
                          }`}
                        >
                          {diff === 0 ? 'Match' : diff > 0 ? `+${diff}` : diff}
                        </span>
                      )}

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setCount(batch.id, phys - 1)}
                          aria-label="Decrease count"
                          className="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                        >
                          <Minus size={14} />
                        </button>
                        <input
                          type="number"
                          min={0}
                          value={isCounted ? physicalCounts[batch.id] : ''}
                          placeholder={String(batch.stripsInStock)}
                          onChange={(e) => {
                            if (e.target.value === '') {
                              setPhysicalCounts((prev) => {
                                const next = { ...prev };
                                delete next[batch.id];
                                return next;
                              });
                              return;
                            }
                            setCount(batch.id, parseInt(e.target.value, 10));
                          }}
                          className="w-16 h-8 text-center rounded-lg border border-slate-200 bg-white font-mono text-[13px] font-bold tabular-nums focus:border-[#006763] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setCount(batch.id, phys + 1)}
                          aria-label="Increase count"
                          className="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                        >
                          <Plus size={14} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </>
      ) : (
        <div className="flex flex-col gap-3">
          {audits.length === 0 ? (
            <div className="rounded-2xl bg-white border border-slate-200 p-10 text-center text-[13px] text-[#3D4948]">
              Abhi tak koi stock audit save nahi hua hai.
            </div>
          ) : (
            audits.map((a) => (
              <div
                key={a.id}
                className="rounded-2xl bg-white border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3 tabular-nums"
              >
                <div>
                  <div className="text-[14px] font-bold text-[#171D1C]">
                    Rack: {a.rackFilter} · {a.countedCount} items counted
                  </div>
                  <div className="text-[12px] text-[#3D4948] mt-0.5">
                    {a.dateLabel} · By {a.actor} · Match {a.matchedCount} / Short {a.shortCount} / Extra {a.extraCount}
                  </div>
                </div>
                <div
                  className={`font-['Ubuntu',sans-serif] text-[17px] font-bold ${
                    a.netVarianceValue < 0
                      ? 'text-[#93000A]'
                      : a.netVarianceValue > 0
                      ? 'text-[#15803D]'
                      : 'text-[#171D1C]'
                  }`}
                >
                  {a.netVarianceValue > 0 ? '+' : ''}
                  {formatINR(a.netVarianceValue, false)}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
