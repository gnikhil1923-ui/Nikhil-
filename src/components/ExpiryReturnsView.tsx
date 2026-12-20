import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  FileText,
  PackageX,
  RotateCcw,
  Share2,
} from 'lucide-react';
import {
  DebitNoteItem,
  DebitNoteRecord,
  Medicine,
  MedicineBatch,
} from '../types/pharmacy';
import { formatINR, getDaysToExpiry, round2 } from '../utils/billing';
import {
  loadSettledDebitNoteIds,
  toggleSettledDebitNoteId,
} from '../utils/activityLog';

interface ExpiryReturnsViewProps {
  medicines: Medicine[];
  batches: MedicineBatch[];
  debitNotes: DebitNoteRecord[];
  storeName?: string;
  storeId?: string | null;
  isMobileApp?: boolean;
  onCreateDebitNote: (
    supplierName: string,
    reason: DebitNoteRecord['reason'],
    items: DebitNoteItem[]
  ) => void;
}

type ExpiryWindow = 'expired' | '90d' | '180d';

export const ExpiryReturnsView: React.FC<ExpiryReturnsViewProps> = ({
  medicines,
  batches,
  debitNotes,
  storeName = 'Medical Store',
  storeId,
  isMobileApp = false,
  onCreateDebitNote,
}) => {
  const [subTab, setSubTab] = useState<'prepare' | 'claims'>('prepare');
  const [windowFilter, setWindowFilter] = useState<ExpiryWindow>('90d');
  const [selectedBatchIds, setSelectedBatchIds] = useState<Record<string, boolean>>({});
  const [copiedSupplier, setCopiedSupplier] = useState<string | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [settledIds, setSettledIds] = useState<string[]>(() =>
    loadSettledDebitNoteIds(storeId)
  );

  const medById = useMemo(() => {
    const map = new Map<string, Medicine>();
    for (const m of medicines) map.set(m.id, m);
    return map;
  }, [medicines]);

  const maxDays = windowFilter === 'expired' ? 0 : windowFilter === '90d' ? 90 : 180;

  const groupedBySupplier = useMemo(() => {
    const groups = new Map<
      string,
      Array<{
        batch: MedicineBatch;
        med: Medicine;
        daysLeft: number;
        value: number;
      }>
    >();

    for (const b of batches) {
      if (b.status === 'returned' || b.stripsInStock <= 0) continue;
      const med = medById.get(b.medicineId);
      if (!med) continue;
      const daysLeft = getDaysToExpiry(b.expiryDate);
      if (daysLeft > maxDays) continue;

      const sup = (b.supplierName || 'Unknown Distributor').trim();
      const val = round2(b.stripsInStock * (b.ptr > 0 ? b.ptr : b.mrp * 0.7));
      const list = groups.get(sup) ?? [];
      list.push({ batch: b, med, daysLeft, value: val });
      groups.set(sup, list);
    }

    return Array.from(groups.entries())
      .map(([supplierName, rows]) => {
        rows.sort((a, b) => a.daysLeft - b.daysLeft);
        const totalValue = round2(rows.reduce((s, r) => s + r.value, 0));
        const expiredCount = rows.filter((r) => r.daysLeft <= 0).length;
        return { supplierName, rows, totalValue, expiredCount };
      })
      .sort((a, b) => b.totalValue - a.totalValue);
  }, [batches, medById, maxDays]);

  const totalAtRiskValue = useMemo(
    () => round2(groupedBySupplier.reduce((s, g) => s + g.totalValue, 0)),
    [groupedBySupplier]
  );

  const totalClaimOpenValue = useMemo(() => {
    const settledSet = new Set(settledIds);
    return round2(
      debitNotes
        .filter((dn) => !settledSet.has(dn.id))
        .reduce((s, dn) => s + Math.max(0, dn.totalAmount - dn.deductedFromPayable), 0)
    );
  }, [debitNotes, settledIds]);

  const buildWhatsappText = (
    supplierName: string,
    rows: Array<{ batch: MedicineBatch; med: Medicine; daysLeft: number; value: number }>
  ) => {
    const header = `*EXPIRY RETURN REQUEST*\nFrom: ${storeName}\nTo: ${supplierName}\nItems: ${rows.length}`;
    const lines = rows.slice(0, 25).map(
      (r, idx) =>
        `${idx + 1}. ${r.med.name} | Batch ${r.batch.batchNo} | Exp ${r.batch.expiry} | Qty ${r.batch.stripsInStock} | Est ₹${Math.round(r.value)}`
    );
    const total = round2(rows.reduce((s, r) => s + r.value, 0));
    return `${header}\n\n${lines.join('\n')}${rows.length > 25 ? `\n... +${rows.length - 25} more` : ''}\n\nTotal Est PTR: ₹${total}`;
  };

  const handleCopySupplier = (
    supplierName: string,
    rows: Array<{ batch: MedicineBatch; med: Medicine; daysLeft: number; value: number }>
  ) => {
    const text = buildWhatsappText(supplierName, rows);
    void navigator.clipboard?.writeText(text).catch(() => undefined);
    setCopiedSupplier(supplierName);
    window.setTimeout(() => setCopiedSupplier((c) => (c === supplierName ? null : c)), 1800);
  };

  const handleGenerateReturn = (
    supplierName: string,
    allRows: Array<{ batch: MedicineBatch; med: Medicine; daysLeft: number; value: number }>
  ) => {
    const picked = allRows.filter((r) => selectedBatchIds[r.batch.id]);
    const targetRows = picked.length > 0 ? picked : allRows;
    if (targetRows.length === 0) return;

    const hasExpired = targetRows.some((r) => r.daysLeft <= 0);
    const items: DebitNoteItem[] = targetRows.map((r) => ({
      batchId: r.batch.id,
      medicineId: r.med.id,
      medicineName: r.med.name,
      batchNo: r.batch.batchNo,
      expiry: r.batch.expiry,
      stripsReturned: r.batch.stripsInStock,
      ptr: r.batch.ptr,
      gstPct: r.batch.batchGstRate ?? r.med.gstPct,
      amount: r.value,
    }));

    onCreateDebitNote(supplierName, hasExpired ? 'Expired' : 'Near Expiry', items);
    setSelectedBatchIds((prev) => {
      const next = { ...prev };
      for (const r of targetRows) delete next[r.batch.id];
      return next;
    });
    setFeedbackMsg(`Debit Note ban gaya: ${supplierName} (${items.length} batch)`);
    window.setTimeout(() => setFeedbackMsg(null), 3500);
    setSubTab('claims');
  };

  const handleToggleSettled = (dnId: string) => {
    setSettledIds(toggleSettledDebitNoteId(dnId, storeId));
  };

  return (
    <div
      className={`mx-auto w-full ${
        isMobileApp ? 'max-w-[480px] px-3 py-3' : 'max-w-[1120px] px-4 py-5 md:px-6'
      } flex flex-col gap-5 text-[#171D1C]`}
    >
      {/* Minimal Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-['Ubuntu',sans-serif] text-[22px] font-bold tracking-tight text-[#003734]">
            Expiry Returns &amp; Claims
          </h1>
          <p className="text-[13px] text-[#3D4948] mt-0.5">
            Stockist-wise expired &amp; near-expiry return sheet aur claim status track karein.
          </p>
        </div>

        <div className="inline-flex p-1 rounded-xl bg-white border border-[#BCC9C7] shrink-0 self-start">
          <button
            type="button"
            onClick={() => setSubTab('prepare')}
            className={`px-3.5 py-1.5 rounded-lg text-[12.5px] font-semibold cursor-pointer transition-colors ${
              subTab === 'prepare'
                ? 'bg-[#006763] text-white'
                : 'text-[#3D4948] hover:text-[#171D1C]'
            }`}
          >
            Return Sheet ({groupedBySupplier.reduce((s, g) => s + g.rows.length, 0)})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('claims')}
            className={`px-3.5 py-1.5 rounded-lg text-[12.5px] font-semibold cursor-pointer transition-colors ${
              subTab === 'claims'
                ? 'bg-[#006763] text-white'
                : 'text-[#3D4948] hover:text-[#171D1C]'
            }`}
          >
            Claims ({debitNotes.length})
          </button>
        </div>
      </div>

      {/* Calm 3-stat strip */}
      <div className="grid grid-cols-3 gap-2.5 sm:gap-4 tabular-nums">
        <div className="rounded-2xl bg-white border border-slate-200 p-3.5 sm:p-4">
          <div className="text-[11px] font-semibold text-[#3D4948]">Value at Risk</div>
          <div className="font-['Ubuntu',sans-serif] text-[19px] sm:text-[24px] font-bold text-[#93000A] mt-0.5">
            {formatINR(totalAtRiskValue, false)}
          </div>
        </div>
        <div className="rounded-2xl bg-white border border-slate-200 p-3.5 sm:p-4">
          <div className="text-[11px] font-semibold text-[#3D4948]">Distributors</div>
          <div className="font-['Ubuntu',sans-serif] text-[19px] sm:text-[24px] font-bold text-[#171D1C] mt-0.5">
            {groupedBySupplier.length}
          </div>
        </div>
        <div className="rounded-2xl bg-white border border-slate-200 p-3.5 sm:p-4">
          <div className="text-[11px] font-semibold text-[#3D4948]">Open Claims</div>
          <div className="font-['Ubuntu',sans-serif] text-[19px] sm:text-[24px] font-bold text-[#006763] mt-0.5">
            {formatINR(totalClaimOpenValue, false)}
          </div>
        </div>
      </div>

      {feedbackMsg && (
        <div className="rounded-xl bg-[#DCFCE7] border border-[#86EFAC] px-4 py-2.5 text-[13px] font-semibold text-[#14532D] flex items-center gap-2">
          <Check size={16} />
          <span>{feedbackMsg}</span>
        </div>
      )}

      {subTab === 'prepare' ? (
        <>
          {/* Filter Bar */}
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'expired', label: 'Already Expired' },
                { id: '90d', label: 'Next 90 Days' },
                { id: '180d', label: 'Next 6 Months' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setWindowFilter(opt.id)}
                className={`px-3.5 py-2 rounded-xl text-[12.5px] font-semibold border cursor-pointer transition-colors ${
                  windowFilter === opt.id
                    ? 'bg-[#003734] text-white border-[#003734]'
                    : 'bg-white text-[#3D4948] border-slate-200 hover:bg-slate-50'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {groupedBySupplier.length === 0 ? (
            <div className="rounded-2xl bg-white border border-slate-200 p-10 text-center flex flex-col items-center gap-2.5">
              <PackageX size={34} className="text-[#006763]/60" />
              <div className="text-[15px] font-bold text-[#171D1C]">
                Is range mein koi expiry return nahi hai
              </div>
              <p className="text-[12.5px] text-[#3D4948]">
                Aapka active stock abhi safe hai — "Next 6 Months" select karke aage ka risk dekhein.
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {groupedBySupplier.map((group) => {
                const selectedCount = group.rows.filter(
                  (r) => selectedBatchIds[r.batch.id]
                ).length;
                const waUrl = `https://wa.me/?text=${encodeURIComponent(
                  buildWhatsappText(
                    group.supplierName,
                    selectedCount > 0
                      ? group.rows.filter((r) => selectedBatchIds[r.batch.id])
                      : group.rows
                  )
                )}`;

                return (
                  <section
                    key={group.supplierName}
                    className="rounded-2xl bg-white border border-slate-200 overflow-hidden"
                  >
                    <div className="px-4 py-3.5 bg-[#F6FAF9] border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
                      <div className="min-w-0">
                        <div className="text-[15px] font-bold text-[#171D1C] truncate">
                          {group.supplierName}
                        </div>
                        <div className="text-[12px] text-[#3D4948] tabular-nums">
                          {group.rows.length} batches ·{' '}
                          {group.expiredCount > 0 ? (
                            <span className="text-[#93000A] font-semibold">
                              {group.expiredCount} expired ·{' '}
                            </span>
                          ) : null}
                          Est PTR <strong>{formatINR(group.totalValue, false)}</strong>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleCopySupplier(group.supplierName, group.rows)}
                          className="min-h-[34px] px-2.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-[#171D1C] text-[11.5px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          {copiedSupplier === group.supplierName ? (
                            <Check size={13} className="text-[#15803D]" />
                          ) : (
                            <Copy size={13} />
                          )}
                          <span>{copiedSupplier === group.supplierName ? 'Copied' : 'Copy'}</span>
                        </button>
                        <a
                          href={waUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[34px] px-2.5 rounded-lg bg-[#DCFCE7] hover:bg-[#BBF7D0] text-[#14532D] text-[11.5px] font-semibold inline-flex items-center gap-1"
                        >
                          <Share2 size={13} />
                          <span>WhatsApp</span>
                        </a>
                        <button
                          type="button"
                          onClick={() => handleGenerateReturn(group.supplierName, group.rows)}
                          className="min-h-[34px] px-3 rounded-lg bg-[#006763] hover:bg-[#003734] text-white text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <RotateCcw size={13} />
                          <span>
                            Create Debit Note{selectedCount > 0 ? ` (${selectedCount})` : ' (All)'}
                          </span>
                        </button>
                      </div>
                    </div>

                    <div className="divide-y divide-slate-100">
                      {group.rows.map((r) => {
                        const checked = Boolean(selectedBatchIds[r.batch.id]);
                        return (
                          <label
                            key={r.batch.id}
                            className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/70 cursor-pointer"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  setSelectedBatchIds((prev) => ({
                                    ...prev,
                                    [r.batch.id]: e.target.checked,
                                  }))
                                }
                                className="w-4 h-4 accent-[#006763] shrink-0"
                              />
                              <div className="min-w-0">
                                <div className="text-[13.5px] font-semibold text-[#171D1C] truncate">
                                  {r.med.name}
                                </div>
                                <div className="font-mono text-[11px] text-[#3D4948] tabular-nums">
                                  Batch {r.batch.batchNo} · Exp {r.batch.expiry} · Rack {r.med.rack}
                                </div>
                              </div>
                            </div>

                            <div className="text-right shrink-0 tabular-nums">
                              <div className="text-[13px] font-bold text-[#171D1C]">
                                {formatINR(r.value, false)}
                              </div>
                              <div
                                className={`font-mono text-[10.5px] font-semibold ${
                                  r.daysLeft <= 0 ? 'text-[#93000A]' : 'text-[#B45309]'
                                }`}
                              >
                                {r.batch.stripsInStock} pack ·{' '}
                                {r.daysLeft <= 0 ? 'Expired' : `${r.daysLeft}d left`}
                              </div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </section>
                );
              })}
            </div>
          )}
        </>
      ) : (
        /* Claims History Tab */
        <div className="flex flex-col gap-3">
          {debitNotes.length === 0 ? (
            <div className="rounded-2xl bg-white border border-slate-200 p-10 text-center flex flex-col items-center gap-2.5">
              <FileText size={34} className="text-[#006763]/60" />
              <div className="text-[15px] font-bold text-[#171D1C]">
                Abhi koi return claim record nahi hai
              </div>
              <p className="text-[12.5px] text-[#3D4948]">
                "Return Sheet" tab se Debit Note banate hi woh yahan claim tracking mein dikhega.
              </p>
            </div>
          ) : (
            debitNotes.map((dn) => {
              const pendingAmt = Math.max(0, round2(dn.totalAmount - dn.deductedFromPayable));
              const isSettled = settledIds.includes(dn.id) || pendingAmt <= 0.01;
              return (
                <div
                  key={dn.id}
                  className="rounded-2xl bg-white border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-[12px] font-bold text-[#003734]">
                        {dn.debitNoteNo}
                      </span>
                      <span className="text-[14px] font-bold text-[#171D1C]">
                        {dn.supplierName}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10.5px] font-bold ${
                          isSettled
                            ? 'bg-[#DCFCE7] text-[#14532D]'
                            : 'bg-[#FEF3C7] text-[#78350F]'
                        }`}
                      >
                        {isSettled ? 'Claim Settled' : 'Pending Claim'}
                      </span>
                    </div>
                    <div className="text-[12px] text-[#3D4948] mt-1 tabular-nums">
                      {dn.dateStr} · {dn.reason} · {dn.items.length} items
                      {dn.deductedFromPayable > 0
                        ? ` · Auto-adjusted ${formatINR(dn.deductedFromPayable, false)}`
                        : ''}
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0 tabular-nums">
                    <div className="text-right">
                      <div className="font-['Ubuntu',sans-serif] text-[17px] font-bold text-[#171D1C]">
                        {formatINR(dn.totalAmount, false)}
                      </div>
                      {!isSettled && (
                        <div className="text-[11px] font-semibold text-[#B45309]">
                          Due {formatINR(pendingAmt, false)}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleToggleSettled(dn.id)}
                      className={`min-h-[34px] px-3 rounded-lg text-[11.5px] font-semibold border cursor-pointer ${
                        isSettled
                          ? 'bg-slate-50 border-slate-200 text-[#3D4948]'
                          : 'bg-[#006763] border-[#006763] text-white'
                      }`}
                    >
                      {isSettled ? 'Reopen' : 'Mark Settled'}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
