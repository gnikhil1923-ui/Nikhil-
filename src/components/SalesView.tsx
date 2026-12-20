import React, { useEffect, useMemo, useState } from 'react';
import {
  Medicine,
  MedicineBatch,
  SalesReturnItem,
  SalesReturnRecord,
  ShiftBillEntry,
  SoldItemEntry,
  TenderChannel,
} from '../types/pharmacy';
import { formatINR, round2 } from '../utils/billing';

export interface CreateSalesReturnPayload {
  originalInvoiceNo: string;
  customerId?: string;
  customerName: string;
  refundMode: TenderChannel;
  reason: string;
  items: SalesReturnItem[];
}

interface SalesViewProps {
  sales: ShiftBillEntry[];
  salesReturns: SalesReturnRecord[];
  medicines?: Medicine[];
  batches?: MedicineBatch[];
  onCreateSalesReturn: (payload: CreateSalesReturnPayload) => void;
  onViewBill?: (bill: ShiftBillEntry) => void;
  onGoToPos?: () => void;
  controlledSubTab?: 'sales' | 'returns';
  onChangeSubTab?: (tab: 'sales' | 'returns') => void;
  closeModalNonce?: number;
  storeName?: string;
}

function getLocalDateKey(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getOffsetDateKey(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return getLocalDateKey(d);
}

function formatDateKeyLabel(dateKey: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return dateKey;
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (Number.isNaN(dt.getTime())) return dateKey;
  return dt.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatTenderLabel(channel?: TenderChannel): string {
  if (channel === 'khata') return 'Udhaar / Khata';
  if (channel === 'upi') return 'UPI';
  return 'Cash';
}

function formatQtyText(it: SoldItemEntry): string {
  const parts: string[] = [];
  if (it.strips > 0) parts.push(`${it.strips} Str`);
  if (it.looseTabs > 0) parts.push(`${it.looseTabs} ${it.packUnit || 'Tab'}`);
  if (parts.length === 0) parts.push('0');
  return parts.join(' + ');
}

type DateFilterMode = 'all' | 'today' | 'yesterday' | '7d' | 'custom';

export const SalesView: React.FC<SalesViewProps> = ({
  sales,
  salesReturns,
  medicines = [],
  batches = [],
  onCreateSalesReturn,
  onViewBill,
  onGoToPos,
  controlledSubTab,
  onChangeSubTab,
  closeModalNonce,
  storeName = 'Gupta Medicals',
}) => {
  const [internalSubTab, setInternalSubTab] = useState<'sales' | 'returns'>('sales');
  const subTab = controlledSubTab ?? internalSubTab;
  const setSubTab = (next: 'sales' | 'returns') => {
    if (onChangeSubTab) onChangeSubTab(next);
    else setInternalSubTab(next);
  };

  const [dateFilter, setDateFilter] = useState<DateFilterMode>('all');
  const [customDate, setCustomDate] = useState<string>(() => getLocalDateKey());
  const [search, setSearch] = useState('');
  const [selectedInvoiceNo, setSelectedInvoiceNo] = useState<string | null>(null);
  const [mobileShowDetail, setMobileShowDetail] = useState(false);

  // Return / Credit Note Modal state
  const [returnTargetBill, setReturnTargetBill] = useState<ShiftBillEntry | null>(null);
  const [returnQtys, setReturnQtys] = useState<Record<number, { strips: number; loose: number }>>({});
  const [refundMode, setRefundMode] = useState<TenderChannel>('cash');
  const [returnReason, setReturnReason] = useState('Extra / Unused Medicine');

  useEffect(() => {
    if (closeModalNonce) {
      setReturnTargetBill(null);
      setMobileShowDetail(false);
    }
  }, [closeModalNonce]);

  useEffect(() => {
    if (!returnTargetBill && !mobileShowDetail) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (returnTargetBill) {
          e.preventDefault();
          setReturnTargetBill(null);
        } else if (mobileShowDetail) {
          e.preventDefault();
          setMobileShowDetail(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [returnTargetBill, mobileShowDetail]);

  const medicineById = useMemo(() => {
    const map = new Map<string, Medicine>();
    medicines.forEach((m) => map.set(m.id, m));
    return map;
  }, [medicines]);

  const batchById = useMemo(() => {
    const map = new Map<string, MedicineBatch>();
    batches.forEach((b) => map.set(b.id, b));
    return map;
  }, [batches]);

  const matchesDateFilter = useMemo(() => {
    const todayKey = getLocalDateKey();
    const yesterdayKey = getOffsetDateKey(1);
    const sevenDaysAgoKey = getOffsetDateKey(6);
    return (dateKey: string) => {
      if (dateFilter === 'all') return true;
      if (dateFilter === 'today') return dateKey === todayKey;
      if (dateFilter === 'yesterday') return dateKey === yesterdayKey;
      if (dateFilter === '7d') return dateKey >= sevenDaysAgoKey && dateKey <= todayKey;
      return !customDate || dateKey === customDate;
    };
  }, [dateFilter, customDate]);

  const scopedBills = useMemo(() => {
    const base = sales.filter((s) => matchesDateFilter(s.dateKey));
    return base
      .map((bill, idx) => ({ bill, idx }))
      .sort((a, b) => {
        const cmp = b.bill.dateKey.localeCompare(a.bill.dateKey);
        if (cmp !== 0) return cmp;
        return b.idx - a.idx;
      })
      .map((entry) => entry.bill);
  }, [sales, matchesDateFilter]);

  const filteredBills = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return scopedBills;
    return scopedBills.filter((b) => {
      if (
        b.invoiceNo.toLowerCase().includes(q) ||
        (b.customerName ?? '').toLowerCase().includes(q) ||
        b.dateKey.toLowerCase().includes(q) ||
        formatDateKeyLabel(b.dateKey).toLowerCase().includes(q)
      ) {
        return true;
      }
      return (b.items ?? []).some(
        (it) =>
          it.medicineName.toLowerCase().includes(q) ||
          it.batchNo.toLowerCase().includes(q) ||
          (it.salt ?? '').toLowerCase().includes(q)
      );
    });
  }, [scopedBills, search]);

  useEffect(() => {
    if (filteredBills.length === 0) {
      setSelectedInvoiceNo(null);
      setMobileShowDetail(false);
      return;
    }
    if (!selectedInvoiceNo || !filteredBills.some((b) => b.invoiceNo === selectedInvoiceNo)) {
      setSelectedInvoiceNo(filteredBills[0].invoiceNo);
    }
  }, [filteredBills, selectedInvoiceNo]);

  const selectedBill = useMemo(
    () => filteredBills.find((b) => b.invoiceNo === selectedInvoiceNo) ?? filteredBills[0] ?? null,
    [filteredBills, selectedInvoiceNo]
  );

  const returnsByInvoice = useMemo(() => {
    const map = new Map<string, number>();
    salesReturns.forEach((r) => {
      map.set(r.originalInvoiceNo, round2((map.get(r.originalInvoiceNo) ?? 0) + r.totalRefund));
    });
    return map;
  }, [salesReturns]);

  const dateFilteredReturns = useMemo(() => {
    return salesReturns
      .filter((r) => matchesDateFilter(r.dateKey))
      .map((ret, idx) => ({ ret, idx }))
      .sort((a, b) => {
        const cmp = b.ret.dateKey.localeCompare(a.ret.dateKey);
        if (cmp !== 0) return cmp;
        return b.idx - a.idx;
      })
      .map((entry) => entry.ret);
  }, [salesReturns, matchesDateFilter]);

  const filteredReturns = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return dateFilteredReturns;
    return dateFilteredReturns.filter(
      (r) =>
        r.returnNo.toLowerCase().includes(q) ||
        r.originalInvoiceNo.toLowerCase().includes(q) ||
        r.customerName.toLowerCase().includes(q) ||
        r.dateStr.toLowerCase().includes(q) ||
        r.items.some((it) => it.medicineName.toLowerCase().includes(q))
    );
  }, [dateFilteredReturns, search]);

  const summary = useMemo(() => {
    let totalSale = 0;
    let costedSale = 0;
    let totalCost = 0;
    let totalProfit = 0;
    let totalDiscount = 0;
    let hasItemizedCost = false;

    for (const b of filteredBills) {
      totalSale = round2(totalSale + b.netRevenue);
      totalDiscount = round2(totalDiscount + b.tradeDiscount);
      if (typeof b.totalCost === 'number') {
        hasItemizedCost = true;
        const cost = b.totalCost;
        const profit = b.netProfit ?? round2(b.netRevenue - cost);
        costedSale = round2(costedSale + b.netRevenue);
        totalCost = round2(totalCost + cost);
        totalProfit = round2(totalProfit + profit);
      }
    }

    const totalReturnAmt = round2(
      dateFilteredReturns.reduce((sum, r) => sum + r.totalRefund, 0)
    );
    const totalProfitReversed = round2(
      dateFilteredReturns.reduce((sum, r) => sum + r.profitAdjusted, 0)
    );
    const totalCostReversed = round2(
      dateFilteredReturns.reduce((sum, r) => sum + r.totalCostReversed, 0)
    );

    const netSale = round2(Math.max(0, totalSale - totalReturnAmt));
    const netCost = round2(Math.max(0, totalCost - totalCostReversed));
    const netProfit = round2(totalProfit - totalProfitReversed);
    const netCostedSale = round2(Math.max(0, costedSale - totalReturnAmt));
    const profitPct = netCostedSale > 0 ? round2((netProfit / netCostedSale) * 100) : 0;

    return {
      billCount: filteredBills.length,
      totalSale: netSale,
      grossSaleBeforeReturn: totalSale,
      totalReturnAmt,
      totalCost: netCost,
      totalProfit: netProfit,
      totalDiscount,
      profitPct,
      hasItemizedCost,
    };
  }, [filteredBills, dateFilteredReturns]);

  const openReturnModal = (bill: ShiftBillEntry) => {
    setReturnTargetBill(bill);
    const init: Record<number, { strips: number; loose: number }> = {};
    (bill.items ?? []).forEach((_, idx) => {
      init[idx] = { strips: 0, loose: 0 };
    });
    setReturnQtys(init);
    setRefundMode(bill.tenderChannel ?? 'cash');
    setReturnReason('Extra / Unused Medicine');
  };

  const returnDraftSummary = useMemo(() => {
    if (!returnTargetBill || !returnTargetBill.items) {
      return { items: [] as SalesReturnItem[], totalRefund: 0 };
    }
    const items: SalesReturnItem[] = [];
    let totalRefund = 0;

    returnTargetBill.items.forEach((it, idx) => {
      const sel = returnQtys[idx] ?? { strips: 0, loose: 0 };
      const safePack = Math.max(1, it.packSize || 10);
      const billedUnits = it.strips * safePack + it.looseTabs;
      const reqUnits = Math.min(billedUnits, Math.max(0, sel.strips * safePack + sel.loose));
      if (reqUnits <= 0 || billedUnits <= 0) return;

      const retStrips = Math.floor(reqUnits / safePack);
      const retLoose = reqUnits % safePack;
      const ratio = reqUnits / billedUnits;
      const refundAmt = round2(it.soldAmount * ratio);
      const costRev = round2(it.totalCost * ratio);

      totalRefund = round2(totalRefund + refundAmt);
      items.push({
        medicineId: it.medicineId,
        batchId: it.batchId,
        medicineName: it.medicineName,
        batchNo: it.batchNo,
        strips: retStrips,
        looseTabs: retLoose,
        packSize: safePack,
        packUnit: it.packUnit,
        gstPct: it.gstPct ?? 12,
        refundAmount: refundAmt,
        costReversed: costRev,
      });
    });

    return { items, totalRefund };
  }, [returnTargetBill, returnQtys]);

  const isOverallProfit = summary.totalProfit >= 0;

  const resolveItemDetails = (it: SoldItemEntry, billTier?: 'retail' | 'doctor') => {
    const med = medicineById.get(it.medicineId);
    const batch =
      (it.batchId ? batchById.get(it.batchId) : undefined) ??
      batches.find((b) => b.medicineId === it.medicineId && b.batchNo === it.batchNo);
    const safePack = Math.max(1, it.packSize || med?.packSize || 10);
    const qtyFactor = Math.max(0.01, it.strips + it.looseTabs / safePack);
    const effectiveRate =
      typeof it.unitRate === 'number' && it.unitRate > 0
        ? it.unitRate
        : round2(it.soldAmount / qtyFactor);
    const effectiveMrp =
      typeof it.mrp === 'number' && it.mrp > 0
        ? it.mrp
        : batch?.mrp ?? effectiveRate;
    const discPct =
      typeof it.discPct === 'number'
        ? it.discPct
        : effectiveRate > 0 && it.soldAmount < effectiveRate * qtyFactor - 0.5
        ? round2((1 - it.soldAmount / (effectiveRate * qtyFactor)) * 100)
        : 0;
    const expiry = it.expiry || batch?.expiry || '';
    const salt = it.salt || med?.salt || '';
    const batchCostPerPack =
      it.costPerPack > 0 ? it.costPerPack : batch?.netRate ?? batch?.ptr ?? 0;
    const rateLabel = billTier === 'doctor' ? 'Whl Rate' : 'Sale Rate';
    return {
      safePack,
      effectiveRate,
      effectiveMrp,
      discPct,
      expiry,
      salt,
      batchCostPerPack,
      rateLabel,
    };
  };

  return (
    <div className="max-w-[1440px] w-full mx-auto px-3 md:px-6 py-4 flex flex-col gap-3.5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div>
          <h1 className="text-[20px] font-bold tracking-tight text-[#0b2e4e]">
            Sales &amp; Bills
          </h1>
          <p className="font-mono text-[11.5px] text-slate-500 tabular-nums mt-0.5">
            {summary.billCount} {summary.billCount === 1 ? 'Bill' : 'Bills'} · Net Sale{' '}
            {formatINR(summary.totalSale)} · Returns -{formatINR(summary.totalReturnAmt)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-0.5 rounded-xl bg-slate-100 border border-slate-200/80">
            {onGoToPos && (
              <button
                type="button"
                onClick={onGoToPos}
                className="min-h-[36px] sm:min-h-0 px-3 py-1.5 rounded-lg font-mono text-[11px] font-bold cursor-pointer whitespace-nowrap transition-colors text-[#006c49] hover:bg-white flex items-center gap-1"
              >
                <span className="material-symbols-outlined text-[15px]">point_of_sale</span>
                <span>New Sale · F1</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setSubTab('sales')}
              className={`min-h-[36px] sm:min-h-0 px-3 py-1.5 rounded-lg font-mono text-[11px] font-bold cursor-pointer whitespace-nowrap transition-colors ${
                subTab === 'sales'
                  ? 'bg-white text-[#0b2e4e] shadow-xs'
                  : 'text-slate-600 hover:text-[#0b2e4e]'
              }`}
            >
              Bills ({filteredBills.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('returns')}
              className={`min-h-[36px] sm:min-h-0 px-3 py-1.5 rounded-lg font-mono text-[11px] font-bold cursor-pointer whitespace-nowrap transition-colors ${
                subTab === 'returns'
                  ? 'bg-white text-red-700 shadow-xs'
                  : 'text-slate-600 hover:text-[#0b2e4e]'
              }`}
            >
              Returns / CN ({filteredReturns.length})
            </button>
          </div>
        </div>
      </div>

      {/* Unified Filter & Search Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100/90 border border-slate-200/80 shrink-0">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'today', label: 'Today' },
              { id: 'yesterday', label: 'Yesterday' },
              { id: '7d', label: '7 Days' },
              { id: 'custom', label: 'Date' },
            ] as Array<{ id: DateFilterMode; label: string }>
          ).map((item) => {
            const active = dateFilter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setDateFilter(item.id)}
                className={`min-h-[34px] sm:min-h-0 px-3 py-1.5 rounded-lg font-mono text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-white text-[#0b2e4e] shadow-xs'
                    : 'text-slate-600 hover:text-[#0b2e4e]'
                }`}
              >
                {item.label}
              </button>
            );
          })}

          {dateFilter === 'custom' && (
            <input
              type="date"
              value={customDate}
              onChange={(e) => setCustomDate(e.target.value)}
              aria-label="Filter sales by date"
              className="h-8 px-2 rounded-lg border border-slate-200 bg-white font-mono text-[11px] font-bold text-[#0b2e4e] focus:border-[#0b2e4e] focus:outline-none"
            />
          )}
        </div>

        <div className="relative flex-1 min-w-0">
          <span className="material-symbols-outlined text-[18px] text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none">
            search
          </span>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              subTab === 'sales'
                ? 'Search bill #, customer name, medicine, or batch...'
                : 'Search credit note #, bill #, customer, or medicine...'
            }
            className="w-full h-10 pl-9 pr-8 rounded-xl bg-white border border-slate-200 text-[13px] font-medium text-slate-900 placeholder:text-slate-400 focus:border-[#0b2e4e] focus:outline-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">close</span>
            </button>
          )}
        </div>
      </div>

      {/* Quiet Single-Surface 4-Metric Ledger Strip */}
      <div className="bg-white border border-slate-200/90 rounded-2xl grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-100 font-mono tabular-nums">
        <div className="px-4 py-3">
          <div className="text-[11px] font-semibold text-slate-500">Total Bills</div>
          <div className="text-[18px] font-bold text-[#0b2e4e] mt-0.5">
            {summary.billCount}
          </div>
          <div className="text-[10.5px] text-slate-400 mt-0.5">
            Disc {formatINR(summary.totalDiscount)}
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[11px] font-semibold text-slate-500">Net Sale</div>
          <div className="text-[18px] font-bold text-[#0b2e4e] mt-0.5">
            {formatINR(summary.totalSale)}
          </div>
          <div className="text-[10.5px] text-slate-400 mt-0.5">
            GST Included{summary.totalReturnAmt > 0 ? ' · Net of CN' : ''}
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[11px] font-semibold text-slate-500">Purchase Cost</div>
          <div className="text-[18px] font-bold text-slate-800 mt-0.5">
            {formatINR(summary.totalCost)}
          </div>
          <div className="text-[10.5px] text-slate-400 mt-0.5">Batch Net Rate</div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[11px] font-semibold text-slate-500">
            {isOverallProfit ? 'Net Profit' : 'Net Loss'}
          </div>
          <div
            className={`text-[18px] font-bold mt-0.5 ${
              isOverallProfit ? 'text-[#047857]' : 'text-red-600'
            }`}
          >
            {summary.totalProfit > 0 ? '+' : ''}
            {formatINR(summary.totalProfit)}
          </div>
          <div
            className={`text-[10.5px] font-semibold mt-0.5 ${
              isOverallProfit ? 'text-[#047857]' : 'text-red-600'
            }`}
          >
            Margin {summary.profitPct > 0 ? '+' : ''}
            {summary.profitPct.toFixed(1)}%
          </div>
        </div>
      </div>

      {/* SUB-TAB A: MASTER-DETAIL SALES BILLS */}
      {subTab === 'sales' &&
        (filteredBills.length === 0 ? (
          <div className="p-10 rounded-2xl bg-white border border-slate-200/90 text-center flex flex-col items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center">
              <span className="material-symbols-outlined text-[24px]">receipt_long</span>
            </div>
            <div className="text-[14px] font-bold text-[#0b2e4e]">
              {sales.length === 0 ? 'No saved bills yet' : 'No matching bills found'}
            </div>
            <p className="text-[12.5px] text-slate-500 max-w-md">
              {sales.length === 0
                ? 'Save & Print a bill from POS Billing to view each bill, sold items, sale rates, and profit here.'
                : 'Try clearing the date filter or search query to see all saved bills.'}
            </p>
            <div className="flex items-center gap-2 mt-1">
              {(dateFilter !== 'all' || search.trim() !== '') &&
                sales.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setDateFilter('all');
                      setSearch('');
                    }}
                    className="h-9 px-4 rounded-xl bg-[#0b2e4e] text-white font-mono text-[11.5px] font-bold cursor-pointer"
                  >
                    Show All Bills ({sales.length})
                  </button>
                )}
              {sales.length === 0 && onGoToPos && (
                <button
                  type="button"
                  onClick={onGoToPos}
                  className="h-9 px-4 rounded-xl bg-[#047857] text-white font-mono text-[11.5px] font-bold cursor-pointer"
                >
                  Create First Bill
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-start pb-6">
            {/* LEFT PANE: Clean Minimalist Bills List */}
            <div
              className={`lg:col-span-5 bg-white border border-slate-200/90 rounded-2xl overflow-hidden ${
                mobileShowDetail ? 'hidden lg:block' : 'block'
              }`}
            >
              <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-bold text-slate-500 uppercase tracking-wide">
                  Bills ({filteredBills.length})
                </span>
                <span className="font-mono text-[10.5px] text-slate-400">
                  Select a bill for item rates
                </span>
              </div>

              <div className="divide-y divide-slate-100 lg:max-h-[640px] lg:overflow-y-auto">
                {filteredBills.map((bill) => {
                  const active = selectedBill?.invoiceNo === bill.invoiceNo;
                  const returnedAmt = returnsByInvoice.get(bill.invoiceNo) ?? 0;
                  const dateLabel = formatDateKeyLabel(bill.dateKey);
                  const cost = bill.totalCost ?? 0;
                  const profit = bill.netProfit ?? round2(bill.netRevenue - cost);
                  const hasItemCost =
                    (bill.items && bill.items.length > 0) || typeof bill.totalCost === 'number';
                  const itemsPreview =
                    bill.items && bill.items.length > 0
                      ? bill.items.length === 1
                        ? bill.items[0].medicineName
                        : `${bill.items[0].medicineName} +${bill.items.length - 1}`
                      : 'Ledger summary';

                  return (
                    <button
                      key={bill.invoiceNo}
                      type="button"
                      onClick={() => {
                        setSelectedInvoiceNo(bill.invoiceNo);
                        setMobileShowDetail(true);
                      }}
                      className={`w-full text-left px-4 py-3 transition-colors cursor-pointer flex flex-col gap-1 ${
                        active ? 'bg-slate-50' : 'bg-white hover:bg-slate-50/60'
                      }`}
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <div className="min-w-0 flex items-center gap-2 flex-wrap">
                          <span
                            className={`font-mono text-[13.5px] font-bold ${
                              active ? 'text-[#0b2e4e]' : 'text-slate-900'
                            }`}
                          >
                            #{bill.invoiceNo}
                          </span>
                          <span className="font-mono text-[11px] text-slate-400 truncate">
                            {dateLabel} · {bill.timeLabel}
                          </span>
                        </div>
                        <span className="font-mono text-[14px] font-bold text-[#0b2e4e] tabular-nums shrink-0">
                          {formatINR(bill.netRevenue)}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[11.5px]">
                        <span className="text-slate-600 truncate">
                          <span className="font-medium text-slate-800">
                            {bill.customerName ?? 'Walk-in Cash'}
                          </span>
                          <span className="text-slate-400"> · {itemsPreview}</span>
                        </span>
                        <span className="font-mono text-[11px] shrink-0 tabular-nums flex items-center gap-1.5">
                          <span className="text-slate-400">
                            {formatTenderLabel(bill.tenderChannel)}
                          </span>
                          {returnedAmt > 0 && (
                            <span className="text-red-600 font-semibold">· CN</span>
                          )}
                          {hasItemCost && (
                            <span
                              className={`font-bold ${
                                profit >= 0 ? 'text-[#047857]' : 'text-red-600'
                              }`}
                            >
                              {profit >= 0 ? `+${formatINR(profit)}` : formatINR(profit)}
                            </span>
                          )}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* RIGHT PANE: Selected Bill & Exact Item-by-Item Rate Sheet */}
            {selectedBill && (
              <div
                className={`lg:col-span-7 bg-white border border-slate-200/90 rounded-2xl overflow-hidden ${
                  mobileShowDetail ? 'block' : 'hidden lg:block'
                }`}
              >
                {/* Mobile Back Bar */}
                <div className="lg:hidden px-3 py-2 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setMobileShowDetail(false)}
                    className="inline-flex items-center gap-1 font-mono text-[12px] font-bold text-[#0b2e4e] cursor-pointer py-1"
                  >
                    <span className="material-symbols-outlined text-[17px]">arrow_back</span>
                    <span>All Bills ({filteredBills.length})</span>
                  </button>
                  <span className="font-mono text-[11px] text-slate-500">
                    Bill #{selectedBill.invoiceNo}
                  </span>
                </div>

                {/* Selected Bill Header */}
                <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="text-[17px] font-bold text-[#0b2e4e] font-mono">
                        Bill #{selectedBill.invoiceNo}
                      </h2>
                      <span className="font-mono text-[11px] font-semibold text-slate-500">
                        · {selectedBill.billTier === 'doctor' ? 'Wholesale' : 'Retail'} ·{' '}
                        {formatTenderLabel(selectedBill.tenderChannel)}
                      </span>
                      {(returnsByInvoice.get(selectedBill.invoiceNo) ?? 0) > 0 && (
                        <span className="font-mono text-[11px] font-bold text-red-600">
                          · Returned -{formatINR(returnsByInvoice.get(selectedBill.invoiceNo) ?? 0)}
                        </span>
                      )}
                    </div>
                    <div className="text-[12px] text-slate-500 mt-0.5 truncate">
                      {selectedBill.customerName ?? 'Walk-in Cash Customer'} ·{' '}
                      {formatDateKeyLabel(selectedBill.dateKey)} · {selectedBill.timeLabel}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    {onViewBill && (
                      <button
                        type="button"
                        onClick={() => onViewBill(selectedBill)}
                        className="h-9 px-3.5 rounded-xl bg-[#0b2e4e] hover:bg-[#08223a] text-white font-mono text-[11.5px] font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                      >
                        <span className="material-symbols-outlined text-[16px]">receipt_long</span>
                        <span>View / Print Bill</span>
                      </button>
                    )}
                    {selectedBill.items && selectedBill.items.length > 0 && (
                      <button
                        type="button"
                        onClick={() => openReturnModal(selectedBill)}
                        className="h-9 px-3 rounded-xl border border-slate-200 hover:border-red-300 text-slate-700 hover:text-red-700 font-mono text-[11.5px] font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                      >
                        <span className="material-symbols-outlined text-[16px]">
                          assignment_return
                        </span>
                        <span>Return / CN</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Item-by-Item Sale Rate Table */}
                {selectedBill.items && selectedBill.items.length > 0 ? (
                  <>
                    {/* Desktop Table */}
                    <div className="hidden sm:block overflow-x-auto">
                      <table className="w-full text-left border-collapse tabular-nums">
                        <thead>
                          <tr className="border-b border-slate-100 bg-slate-50/70 font-mono text-[10.5px] font-bold uppercase text-slate-500">
                            <th className="py-2.5 pl-5 pr-3">Medicine &amp; Batch</th>
                            <th className="py-2.5 px-2.5 text-right">Qty</th>
                            <th className="py-2.5 px-2.5 text-right">MRP</th>
                            <th className="py-2.5 px-2.5 text-right">Sale Rate</th>
                            <th className="py-2.5 px-2 text-right">Disc</th>
                            <th className="py-2.5 pl-2.5 pr-5 text-right">Total / Profit</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-[12.5px]">
                          {selectedBill.items.map((it, idx) => {
                            const meta = resolveItemDetails(it, selectedBill.billTier);
                            const itPct =
                              it.soldAmount > 0 ? round2((it.profit / it.soldAmount) * 100) : 0;
                            const itOk = it.profit >= 0;

                            return (
                              <tr key={`${selectedBill.invoiceNo}-${idx}`} className="align-top">
                                <td className="py-3 pl-5 pr-3">
                                  <div className="font-semibold text-slate-900">
                                    {it.medicineName}
                                  </div>
                                  <div className="font-mono text-[10.5px] text-slate-400 mt-0.5">
                                    #{it.batchNo}
                                    {meta.expiry ? ` · Exp ${meta.expiry}` : ''}
                                    {it.rack ? ` · Rack ${it.rack}` : ''}
                                  </div>
                                  {meta.salt && (
                                    <div className="text-[10.5px] text-slate-400 truncate max-w-[260px]">
                                      {meta.salt}
                                    </div>
                                  )}
                                </td>
                                <td className="py-3 px-2.5 text-right font-mono whitespace-nowrap">
                                  <div className="font-semibold text-slate-800">
                                    {formatQtyText(it)}
                                  </div>
                                  {it.freeStrips && it.freeStrips > 0 ? (
                                    <div className="text-[10px] text-[#047857] font-semibold">
                                      +{it.freeStrips} Free
                                    </div>
                                  ) : (
                                    <div className="text-[10px] text-slate-400">
                                      {meta.safePack} {it.packUnit}/S
                                    </div>
                                  )}
                                </td>
                                <td className="py-3 px-2.5 text-right font-mono text-slate-500 whitespace-nowrap">
                                  {formatINR(meta.effectiveMrp)}
                                </td>
                                <td className="py-3 px-2.5 text-right font-mono whitespace-nowrap">
                                  <div className="font-bold text-[#0b2e4e]">
                                    {formatINR(meta.effectiveRate)}
                                  </div>
                                  <div className="text-[10px] text-slate-400">per pack</div>
                                </td>
                                <td className="py-3 px-2 text-right font-mono text-slate-600 whitespace-nowrap">
                                  {meta.discPct > 0 ? `${meta.discPct}%` : '—'}
                                </td>
                                <td className="py-3 pl-2.5 pr-5 text-right font-mono whitespace-nowrap">
                                  <div className="font-bold text-slate-900">
                                    {formatINR(it.soldAmount)}
                                  </div>
                                  <div
                                    className={`text-[10.5px] font-semibold ${
                                      itOk ? 'text-[#047857]' : 'text-red-600'
                                    }`}
                                  >
                                    {it.profit >= 0 ? '+' : ''}
                                    {formatINR(it.profit)} ({itPct.toFixed(0)}%)
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Mobile Item Cards */}
                    <div className="sm:hidden divide-y divide-slate-100">
                      {selectedBill.items.map((it, idx) => {
                        const meta = resolveItemDetails(it, selectedBill.billTier);
                        const itOk = it.profit >= 0;
                        return (
                          <div key={`${selectedBill.invoiceNo}-m-${idx}`} className="p-3.5 space-y-2">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-[13px] font-bold text-slate-900">
                                  {it.medicineName}
                                </div>
                                <div className="font-mono text-[10.5px] text-slate-400">
                                  #{it.batchNo}
                                  {meta.expiry ? ` · Exp ${meta.expiry}` : ''}
                                </div>
                              </div>
                              <div className="text-right font-mono shrink-0">
                                <div className="text-[13.5px] font-bold text-[#0b2e4e]">
                                  {formatINR(it.soldAmount)}
                                </div>
                                <div
                                  className={`text-[10.5px] font-semibold ${
                                    itOk ? 'text-[#047857]' : 'text-red-600'
                                  }`}
                                >
                                  {it.profit >= 0 ? '+' : ''}
                                  {formatINR(it.profit)}
                                </div>
                              </div>
                            </div>
                            <div className="grid grid-cols-4 gap-2 pt-1.5 border-t border-slate-100 font-mono text-[11px] tabular-nums">
                              <div>
                                <div className="text-[9.5px] text-slate-400">Qty</div>
                                <div className="font-semibold text-slate-800">{formatQtyText(it)}</div>
                              </div>
                              <div>
                                <div className="text-[9.5px] text-slate-400">MRP</div>
                                <div className="text-slate-600">{formatINR(meta.effectiveMrp)}</div>
                              </div>
                              <div>
                                <div className="text-[9.5px] text-slate-400">Rate / S</div>
                                <div className="font-bold text-[#0b2e4e]">
                                  {formatINR(meta.effectiveRate)}
                                </div>
                              </div>
                              <div className="text-right">
                                <div className="text-[9.5px] text-slate-400">Disc</div>
                                <div className="text-slate-700">
                                  {meta.discPct > 0 ? `${meta.discPct}%` : '—'}
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                ) : (
                  <div className="p-6 text-center text-[12.5px] text-slate-500">
                    Item-wise rate breakup is unavailable for this older ledger entry, though the total bill amount ({formatINR(selectedBill.netRevenue)}) is recorded.
                  </div>
                )}

                {/* Bill Footer Totals */}
                {(() => {
                  const billCost = selectedBill.totalCost ?? 0;
                  const billProfit =
                    selectedBill.netProfit ?? round2(selectedBill.netRevenue - billCost);
                  const billProfitPct =
                    selectedBill.netRevenue > 0
                      ? round2((billProfit / selectedBill.netRevenue) * 100)
                      : 0;
                  const hasCost =
                    (selectedBill.items && selectedBill.items.length > 0) ||
                    typeof selectedBill.totalCost === 'number';
                  return (
                    <div className="px-4 sm:px-5 py-3 border-t border-slate-100 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3 font-mono text-[11.5px] tabular-nums">
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-500">
                        {typeof selectedBill.taxableTotal === 'number' && (
                          <span>Taxable {formatINR(selectedBill.taxableTotal)}</span>
                        )}
                        {typeof selectedBill.gstTotal === 'number' && (
                          <span>GST {formatINR(selectedBill.gstTotal)}</span>
                        )}
                        {selectedBill.tradeDiscount > 0 && (
                          <span>Disc -{formatINR(selectedBill.tradeDiscount)}</span>
                        )}
                        {hasCost && <span>Cost {formatINR(billCost)}</span>}
                      </div>

                      <div className="flex items-center gap-4 ml-auto">
                        {hasCost && (
                          <span
                            className={`font-bold ${
                              billProfit >= 0 ? 'text-[#047857]' : 'text-red-600'
                            }`}
                          >
                            Profit {billProfit >= 0 ? '+' : ''}
                            {formatINR(billProfit)} ({billProfitPct.toFixed(1)}%)
                          </span>
                        )}
                        <span className="text-[14px] font-bold text-[#0b2e4e]">
                          Net {formatINR(selectedBill.netRevenue)}
                        </span>
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}
          </div>
        ))}

      {/* SUB-TAB B: SALES RETURNS / CREDIT NOTES */}
      {subTab === 'returns' && (
        <div className="flex flex-col gap-3 pb-6">
          {filteredReturns.length === 0 ? (
            <div className="p-10 rounded-2xl bg-white border border-slate-200/90 text-center text-[13px] text-slate-500">
              No Sales Returns or Credit Notes yet. Open any bill and click &ldquo;Return / CN&rdquo; to restock returned items.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredReturns.map((cn) => {
                const waMsg = [
                  `*${storeName} - Credit Note ${cn.returnNo}*`,
                  `Against Bill: #${cn.originalInvoiceNo} (${cn.dateStr})`,
                  `Patient: ${cn.customerName}`,
                  ...cn.items.map(
                    (it) =>
                      `- ${it.medicineName} (${it.strips}P${
                        it.looseTabs > 0 ? `+${it.looseTabs}${it.packUnit}` : ''
                      }): Rs.${it.refundAmount.toFixed(2)}`
                  ),
                  `*Total Refund (${cn.refundMode.toUpperCase()}): Rs.${cn.totalRefund.toFixed(2)}*`,
                ].join('\n');

                return (
                  <div
                    key={cn.id}
                    className="p-4 rounded-2xl bg-white border border-slate-200/90 flex flex-col gap-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[14px] font-bold text-red-700">
                            {cn.returnNo}
                          </span>
                          <span className="font-mono text-[11px] text-slate-500">
                            · Bill #{cn.originalInvoiceNo}
                          </span>
                        </div>
                        <div className="text-[13px] font-semibold text-slate-900 mt-0.5">
                          {cn.customerName}
                        </div>
                        <div className="font-mono text-[10.5px] text-slate-400">
                          {cn.dateStr} {cn.timeStr} · {cn.reason}
                        </div>
                      </div>

                      <div className="text-right font-mono tabular-nums">
                        <span className="block text-[10px] text-slate-400 uppercase">
                          Refund ({cn.refundMode})
                        </span>
                        <strong className="text-[16px] text-red-600">
                          -{formatINR(cn.totalRefund)}
                        </strong>
                      </div>
                    </div>

                    <div className="border-t border-slate-100 divide-y divide-slate-100 font-mono text-[11.5px] tabular-nums">
                      {cn.items.map((it, i) => (
                        <div key={i} className="py-1.5 flex justify-between gap-2">
                          <span className="text-slate-700 truncate">
                            {it.medicineName} (#{it.batchNo}) · {it.strips}S
                            {it.looseTabs > 0 ? `+${it.looseTabs}` : ''}
                          </span>
                          <span className="font-bold text-red-600 shrink-0">
                            -{formatINR(it.refundAmount)}
                          </span>
                        </div>
                      ))}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
                      <span className="font-mono text-[10.5px] text-[#047857] font-semibold">
                        Stock restored to batch
                      </span>
                      <a
                        href={`https://wa.me/?text=${encodeURIComponent(waMsg)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-1.5 rounded-lg bg-[#047857] hover:bg-[#065f46] text-white font-mono text-[11px] font-bold inline-flex items-center gap-1 transition-colors"
                      >
                        <span className="material-symbols-outlined text-[15px]">chat</span>
                        <span>WhatsApp CN</span>
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SALES RETURN / CREDIT NOTE MODAL */}
      {returnTargetBill && (
        <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-slate-950/45 backdrop-blur-xs p-0 md:p-4">
          <div className="w-full md:max-w-lg bg-white rounded-t-2xl md:rounded-2xl border border-slate-200 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-4 py-3 bg-[#0b2e4e] text-white flex items-center justify-between">
              <div>
                <h2 className="font-bold text-[15px]">
                  Sales Return · Bill #{returnTargetBill.invoiceNo}
                </h2>
                <div className="font-mono text-[11px] text-white/75">
                  Patient: {returnTargetBill.customerName ?? 'Walk-in Cash'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReturnTargetBill(null)}
                aria-label="Close return modal"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg hover:bg-white/10 cursor-pointer shrink-0"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3">
              <p className="text-[12px] text-slate-500">
                Select quantities returned by customer. Stock will automatically be added back to the original batch.
              </p>

              <div className="flex flex-col gap-2">
                {(returnTargetBill.items ?? []).map((it, idx) => {
                  const sel = returnQtys[idx] ?? { strips: 0, loose: 0 };
                  return (
                    <div
                      key={`${it.medicineId}-${idx}`}
                      className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-col gap-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-bold text-[13px] text-[#0b2e4e]">
                            {it.medicineName}
                          </div>
                          <div className="font-mono text-[10.5px] text-slate-500">
                            Batch #{it.batchNo} · Billed: {it.strips}S
                            {it.looseTabs > 0 ? ` + ${it.looseTabs} ${it.packUnit}` : ''} ·{' '}
                            {formatINR(it.soldAmount)}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setReturnQtys((prev) => ({
                              ...prev,
                              [idx]: { strips: it.strips, loose: it.looseTabs },
                            }))
                          }
                          className="min-h-[34px] md:min-h-0 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[#0b2e4e] font-mono text-[11px] font-bold cursor-pointer hover:bg-[#0b2e4e] hover:text-white shrink-0 transition-colors"
                        >
                          Full Qty
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 font-mono text-[11px]">
                        <label className="flex items-center gap-1.5">
                          <span className="text-slate-600">Return Strips:</span>
                          <input
                            type="number"
                            min={0}
                            max={it.strips}
                            value={sel.strips}
                            onChange={(e) => {
                              const val = Math.min(
                                it.strips,
                                Math.max(0, parseInt(e.target.value, 10) || 0)
                              );
                              setReturnQtys((prev) => ({
                                ...prev,
                                [idx]: { ...sel, strips: val },
                              }));
                            }}
                            className="w-20 md:w-16 h-9 md:h-8 px-2 rounded-lg border border-slate-200 bg-white text-right font-bold"
                          />
                        </label>
                        {it.packSize > 1 && (
                          <label className="flex items-center gap-1.5">
                            <span className="text-slate-600">Loose ({it.packUnit}):</span>
                            <input
                              type="number"
                              min={0}
                              max={it.packSize - 1}
                              value={sel.loose}
                              onChange={(e) => {
                                const val = Math.min(
                                  it.packSize - 1,
                                  Math.max(0, parseInt(e.target.value, 10) || 0)
                                );
                                setReturnQtys((prev) => ({
                                  ...prev,
                                  [idx]: { ...sel, loose: val },
                                }));
                              }}
                              className="w-20 md:w-16 h-9 md:h-8 px-2 rounded-lg border border-slate-200 bg-white text-right font-bold"
                            />
                          </label>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-mono text-[11px] font-bold text-slate-600 mb-1">
                    Refund Mode
                  </label>
                  <select
                    value={refundMode}
                    onChange={(e) => setRefundMode(e.target.value as TenderChannel)}
                    className="w-full h-10 md:h-9 px-2.5 rounded-lg border border-slate-200 text-[12px] font-semibold bg-white"
                  >
                    <option value="cash">Cash Refund</option>
                    <option value="upi">UPI Refund</option>
                    <option value="khata">Adjust in Khata</option>
                  </select>
                </div>
                <div>
                  <label className="block font-mono text-[11px] font-bold text-slate-600 mb-1">
                    Return Reason
                  </label>
                  <select
                    value={returnReason}
                    onChange={(e) => setReturnReason(e.target.value)}
                    className="w-full h-10 md:h-9 px-2.5 rounded-lg border border-slate-200 text-[12px] font-semibold bg-white"
                  >
                    <option value="Extra / Unused Medicine">Extra / Unused Medicine</option>
                    <option value="Doctor Changed Rx">Doctor Changed Rx</option>
                    <option value="Wrong Strength / Pack">Wrong Strength / Pack</option>
                    <option value="Damaged / Seal Issue">Damaged / Seal Issue</option>
                  </select>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-red-50 border border-red-200/80 flex items-center justify-between font-mono tabular-nums">
                <span className="text-[12px] font-bold text-red-900">
                  Credit Note Refund Total
                </span>
                <strong className="text-[18px] text-red-700">
                  {formatINR(returnDraftSummary.totalRefund)}
                </strong>
              </div>
            </div>

            <div className="p-3 border-t border-slate-100 flex gap-2 bg-white">
              <button
                type="button"
                onClick={() => setReturnTargetBill(null)}
                className="flex-1 min-h-[42px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-[13px] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={returnDraftSummary.items.length === 0}
                onClick={() => {
                  onCreateSalesReturn({
                    originalInvoiceNo: returnTargetBill.invoiceNo,
                    customerId: returnTargetBill.customerId,
                    customerName: returnTargetBill.customerName ?? 'Walk-in Cash Customer',
                    refundMode,
                    reason: returnReason,
                    items: returnDraftSummary.items,
                  });
                  setReturnTargetBill(null);
                  setSubTab('returns');
                }}
                className="flex-1 min-h-[42px] rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-[13px] disabled:opacity-45 cursor-pointer"
              >
                Confirm Credit Note &amp; Restock
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
