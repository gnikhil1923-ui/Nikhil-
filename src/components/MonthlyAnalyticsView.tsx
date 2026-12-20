import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowUpRight,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Download,
  Landmark,
  TrendingUp,
  Truck,
  Wallet,
} from 'lucide-react';
import {
  Customer,
  DaybookEntry,
  DebitNoteRecord,
  Medicine,
  MedicineBatch,
  SalesReturnRecord,
  ShiftBillEntry,
  StockistPayable,
} from '../types/pharmacy';
import { formatINR, round2 } from '../utils/billing';
import {
  computeHomeBusinessMetrics,
  normalizeToIsoDateKey,
  toLocalIsoDate,
} from '../utils/homeMetrics';

interface MonthlyAnalyticsViewProps {
  storeName?: string;
  medicines: Medicine[];
  batches: MedicineBatch[];
  sales: ShiftBillEntry[];
  salesReturns: SalesReturnRecord[];
  stockists: StockistPayable[];
  debitNotes: DebitNoteRecord[];
  customers: Customer[];
  daybookEntries: DaybookEntry[];
  openingCash: number;
  openingBank: number;
  onOpenCashTally?: () => void;
  onOpenDaybook?: () => void;
  onOpenAllSales?: () => void;
}

interface DayChartRow {
  key: string;
  day: string;
  fullLabel: string;
  salesAmount: number;
  profitAmount: number;
  purchaseAmount: number;
  paidOutAmount: number;
  expenseAmount: number;
}

interface MonthLedgerRow {
  ym: string;
  shortLabel: string;
  fullLabel: string;
  billsCount: number;
  salesAmount: number;
  profitAmount: number;
  purchaseAmount: number;
  paidOutAmount: number;
  expenseAmount: number;
  marginPct: number;
}

function getCurrentMonthYm(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function shiftMonthYm(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(y, m - 1 + delta, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

function formatMonthLabel(ym: string, style: 'short' | 'long' = 'long'): string {
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(y, m - 1, 1);
  if (style === 'short') {
    return dt.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
  }
  return dt.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

function getMonthBounds(ym: string): { startIso: string; endIso: string; daysInMonth: number } {
  const [y, m] = ym.split('-').map(Number);
  const daysInMonth = new Date(y, m, 0).getDate();
  const startIso = `${y}-${String(m).padStart(2, '0')}-01`;
  const endIso = `${y}-${String(m).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`;
  return { startIso, endIso, daysInMonth };
}

function formatCompactINR(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 100000) return `${sign}₹${(abs / 100000).toFixed(abs >= 1000000 ? 0 : 1)}L`;
  if (abs >= 1000) return `${sign}₹${(abs / 1000).toFixed(abs >= 10000 ? 0 : 1)}k`;
  return `${sign}₹${Math.round(abs)}`;
}

const SERIES_LABELS: Record<string, { label: string; color: string }> = {
  salesAmount: { label: 'Sale', color: '#006763' },
  profitAmount: { label: 'Profit', color: '#15803D' },
  purchaseAmount: { label: 'Maal (Purchase)', color: '#37608F' },
  paidOutAmount: { label: 'Paid Out', color: '#C2410C' },
  expenseAmount: { label: 'Expenses', color: '#914724' },
};

interface TooltipPayloadItem {
  dataKey?: string;
  value?: number;
  payload?: { fullLabel?: string };
}

const DarkChartTooltip: React.FC<{ active?: boolean; payload?: TooltipPayloadItem[] }> = ({
  active,
  payload,
}) => {
  if (!active || !payload || payload.length === 0) return null;
  const fullLabel = payload[0]?.payload?.fullLabel ?? '';
  return (
    <div className="rounded-xl bg-[#171D1C] text-white px-3 py-2.5 shadow-xl border border-white/10 text-[11.5px] min-w-[168px]">
      <div className="font-semibold text-white/90 pb-1.5 mb-1.5 border-b border-white/15">
        {fullLabel}
      </div>
      <div className="flex flex-col gap-1 tabular-nums">
        {payload.map((entry) => {
          const key = entry.dataKey ?? '';
          const meta = SERIES_LABELS[key];
          if (!meta) return null;
          const numeric = Number(entry.value ?? 0);
          return (
            <div key={key} className="flex items-center justify-between gap-4">
              <span className="inline-flex items-center gap-1.5 text-white/80">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{
                    backgroundColor:
                      key === 'profitAmount' && numeric < 0 ? '#EF4444' : meta.color,
                  }}
                />
                {meta.label}
              </span>
              <span
                className={`font-bold ${
                  key === 'profitAmount' && numeric < 0 ? 'text-red-300' : 'text-white'
                }`}
              >
                {formatINR(numeric, false)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const MonthlyAnalyticsView: React.FC<MonthlyAnalyticsViewProps> = ({
  storeName = 'Gupta Medical Store',
  medicines,
  batches,
  sales,
  salesReturns,
  stockists,
  debitNotes,
  customers,
  daybookEntries,
  openingCash,
  openingBank,
  onOpenCashTally,
  onOpenDaybook,
  onOpenAllSales,
}) => {
  const currentMonthYm = useMemo(() => getCurrentMonthYm(), []);
  const [selectedYm, setSelectedYm] = useState<string>(currentMonthYm);
  const [overallMode, setOverallMode] = useState<'bar' | 'area'>('bar');
  const [purchaseGraphScope, setPurchaseGraphScope] = useState<'month' | '12m'>('month');

  const monthBounds = useMemo(() => getMonthBounds(selectedYm), [selectedYm]);

  // Live Galla Cash + Selected Month Metrics
  const monthMetrics = useMemo(
    () =>
      computeHomeBusinessMetrics({
        range: { startIso: monthBounds.startIso, endIso: monthBounds.endIso },
        medicines,
        batches,
        sales,
        salesReturns,
        stockists,
        debitNotes,
        customers,
        daybookEntries,
        openingCash,
        openingBank,
      }),
    [
      monthBounds,
      medicines,
      batches,
      sales,
      salesReturns,
      stockists,
      debitNotes,
      customers,
      daybookEntries,
      openingCash,
      openingBank,
    ]
  );

  // Build daily maps across full history once for fast day-by-day & 12-month rollups
  const { dailySeriesForMonth, monthRows12, topProfitMeds } = useMemo(() => {
    const medMap = new Map<string, Medicine>();
    medicines.forEach((m) => medMap.set(m.id, m));

    const dailySales = new Map<string, number>();
    const dailyProfit = new Map<string, number>();
    const dailyExpense = new Map<string, number>();
    const dailyPaidOut = new Map<string, number>();
    const dailyBillsCount = new Map<string, number>();

    sales.forEach((s) => {
      const iso = normalizeToIsoDateKey(s.dateKey);
      if (!iso) return;
      dailySales.set(iso, round2((dailySales.get(iso) ?? 0) + s.netRevenue));
      dailyBillsCount.set(iso, (dailyBillsCount.get(iso) ?? 0) + 1);
      const billCost =
        s.totalCost ?? (s.items ? s.items.reduce((acc, it) => acc + it.totalCost, 0) : 0);
      const billProfit = s.netProfit ?? (billCost > 0 ? round2(s.netRevenue - billCost) : 0);
      dailyProfit.set(iso, round2((dailyProfit.get(iso) ?? 0) + billProfit));
    });

    salesReturns.forEach((r) => {
      const iso = normalizeToIsoDateKey(r.dateKey);
      if (!iso) return;
      dailySales.set(iso, round2(Math.max(0, (dailySales.get(iso) ?? 0) - r.totalRefund)));
      dailyProfit.set(iso, round2((dailyProfit.get(iso) ?? 0) - r.profitAdjusted));
    });

    daybookEntries.forEach((e) => {
      const iso = normalizeToIsoDateKey(e.dateKey);
      if (!iso) return;
      if (e.category === 'expense') {
        dailyExpense.set(iso, round2((dailyExpense.get(iso) ?? 0) + e.amount));
        dailyProfit.set(iso, round2((dailyProfit.get(iso) ?? 0) - e.amount));
      } else if (e.category === 'cash-out') {
        dailyPaidOut.set(iso, round2((dailyPaidOut.get(iso) ?? 0) + e.amount));
      }
    });

    // Deduplicated purchase bills + direct dated stock
    const billMap = new Map<string, { dateIso: string | null; amount: number }>();
    stockists.forEach((stk) => {
      const key = `${stk.supplierName.trim().toLowerCase()}__${stk.invoiceNo.trim().toLowerCase()}`;
      billMap.set(key, {
        dateIso: normalizeToIsoDateKey(stk.invoiceDate),
        amount: stk.amount,
      });
    });

    const dailyPurchase = new Map<string, number>();
    batches.forEach((b) => {
      const amt = b.netPurchaseAmount ?? round2(b.ptr * Math.max(0, b.stripsInStock));
      const inv = b.purchaseInvoiceNo?.trim();
      const bDateIso = normalizeToIsoDateKey(b.purchaseDate);
      if (inv) {
        const key = `${b.supplierName.trim().toLowerCase()}__${inv.toLowerCase()}`;
        const existing = billMap.get(key);
        if (!existing) billMap.set(key, { dateIso: bDateIso, amount: amt });
        else if (!existing.dateIso && bDateIso) existing.dateIso = bDateIso;
      } else if (bDateIso) {
        dailyPurchase.set(bDateIso, round2((dailyPurchase.get(bDateIso) ?? 0) + amt));
      }
    });
    billMap.forEach((bill) => {
      if (!bill.dateIso) return;
      dailyPurchase.set(bill.dateIso, round2((dailyPurchase.get(bill.dateIso) ?? 0) + bill.amount));
    });
    debitNotes.forEach((dn) => {
      const iso = normalizeToIsoDateKey(dn.dateKey) ?? normalizeToIsoDateKey(dn.dateStr);
      if (!iso) return;
      dailyPurchase.set(iso, round2(Math.max(0, (dailyPurchase.get(iso) ?? 0) - dn.totalAmount)));
    });

    // Selected month day-by-day rows
    const [selY, selM] = selectedYm.split('-').map(Number);
    const dayRows: DayChartRow[] = [];
    for (let d = 1; d <= monthBounds.daysInMonth; d++) {
      const iso = `${selY}-${String(selM).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const dt = new Date(selY, selM - 1, d);
      const isToday = iso === toLocalIsoDate();
      dayRows.push({
        key: iso,
        day: String(d),
        fullLabel: `${isToday ? 'Today · ' : ''}${dt.toLocaleDateString('en-GB', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        })}`,
        salesAmount: round2(dailySales.get(iso) ?? 0),
        profitAmount: round2(dailyProfit.get(iso) ?? 0),
        purchaseAmount: round2(dailyPurchase.get(iso) ?? 0),
        paidOutAmount: round2(dailyPaidOut.get(iso) ?? 0),
        expenseAmount: round2(dailyExpense.get(iso) ?? 0),
      });
    }

    // 12-month rolling summary ending at currentMonthYm
    const aggMap = new Map<
      string,
      { bills: number; sales: number; profit: number; purchase: number; paidOut: number; expense: number }
    >();
    const ensureYm = (ym: string) => {
      let row = aggMap.get(ym);
      if (!row) {
        row = { bills: 0, sales: 0, profit: 0, purchase: 0, paidOut: 0, expense: 0 };
        aggMap.set(ym, row);
      }
      return row;
    };
    dailyBillsCount.forEach((v, iso) => {
      ensureYm(iso.slice(0, 7)).bills += v;
    });
    dailySales.forEach((v, iso) => {
      const r = ensureYm(iso.slice(0, 7));
      r.sales = round2(r.sales + v);
    });
    dailyProfit.forEach((v, iso) => {
      const r = ensureYm(iso.slice(0, 7));
      r.profit = round2(r.profit + v);
    });
    dailyPurchase.forEach((v, iso) => {
      const r = ensureYm(iso.slice(0, 7));
      r.purchase = round2(r.purchase + v);
    });
    dailyPaidOut.forEach((v, iso) => {
      const r = ensureYm(iso.slice(0, 7));
      r.paidOut = round2(r.paidOut + v);
    });
    dailyExpense.forEach((v, iso) => {
      const r = ensureYm(iso.slice(0, 7));
      r.expense = round2(r.expense + v);
    });

    const rows12: MonthLedgerRow[] = [];
    for (let i = 11; i >= 0; i--) {
      const ym = shiftMonthYm(currentMonthYm, -i);
      const agg = aggMap.get(ym) ?? {
        bills: 0,
        sales: 0,
        profit: 0,
        purchase: 0,
        paidOut: 0,
        expense: 0,
      };
      rows12.push({
        ym,
        shortLabel: formatMonthLabel(ym, 'short').split(' ')[0],
        fullLabel: formatMonthLabel(ym, 'long'),
        billsCount: agg.bills,
        salesAmount: agg.sales,
        profitAmount: agg.profit,
        purchaseAmount: agg.purchase,
        paidOutAmount: agg.paidOut,
        expenseAmount: agg.expense,
        marginPct: agg.sales > 0 ? round2((agg.profit / agg.sales) * 100) : 0,
      });
    }

    // Top profitable medicines in selected month
    const medProfitMap = new Map<
      string,
      { id: string; name: string; salt: string; strips: number; sale: number; profit: number }
    >();
    sales.forEach((bill) => {
      const iso = normalizeToIsoDateKey(bill.dateKey);
      if (!iso || iso < monthBounds.startIso || iso > monthBounds.endIso) return;
      (bill.items ?? []).forEach((it) => {
        const med = medMap.get(it.medicineId);
        const packSize = Math.max(1, it.packSize || med?.packSize || 1);
        const qty = it.strips + it.looseTabs / packSize;
        const itemProfit =
          typeof it.profit === 'number'
            ? it.profit
            : round2(it.soldAmount - (it.totalCost ?? 0));
        const prev = medProfitMap.get(it.medicineId);
        if (prev) {
          prev.strips = round2(prev.strips + qty);
          prev.sale = round2(prev.sale + it.soldAmount);
          prev.profit = round2(prev.profit + itemProfit);
        } else {
          medProfitMap.set(it.medicineId, {
            id: it.medicineId,
            name: med?.name ?? it.medicineName,
            salt: (med?.salt ?? it.salt ?? '').split('(')[0].trim(),
            strips: round2(qty),
            sale: round2(it.soldAmount),
            profit: round2(itemProfit),
          });
        }
      });
    });

    const topMeds = Array.from(medProfitMap.values())
      .sort((a, b) => b.profit - a.profit || b.sale - a.sale)
      .slice(0, 6);

    return {
      dailySeriesForMonth: dayRows,
      monthRows12: rows12,
      topProfitMeds: topMeds,
    };
  }, [
    medicines,
    batches,
    sales,
    salesReturns,
    stockists,
    debitNotes,
    daybookEntries,
    selectedYm,
    monthBounds,
    currentMonthYm,
  ]);

  const monthTitle = formatMonthLabel(selectedYm, 'long');
  const isCurrentMonth = selectedYm === currentMonthYm;
  const hasMonthSales = dailySeriesForMonth.some((d) => d.salesAmount > 0);
  const hasMonthProfit = dailySeriesForMonth.some((d) => d.profitAmount !== 0);
  const hasMonthPurchase = dailySeriesForMonth.some(
    (d) => d.purchaseAmount > 0 || d.paidOutAmount > 0
  );
  const has12mData = monthRows12.some(
    (r) =>
      r.salesAmount !== 0 ||
      r.profitAmount !== 0 ||
      r.purchaseAmount !== 0 ||
      r.paidOutAmount !== 0
  );

  const bestSaleDay = useMemo(() => {
    const sorted = [...dailySeriesForMonth].sort((a, b) => b.salesAmount - a.salesAmount);
    return sorted[0] && sorted[0].salesAmount > 0 ? sorted[0] : null;
  }, [dailySeriesForMonth]);

  const bestProfitDay = useMemo(() => {
    const sorted = [...dailySeriesForMonth].sort((a, b) => b.profitAmount - a.profitAmount);
    return sorted[0] && sorted[0].profitAmount > 0 ? sorted[0] : null;
  }, [dailySeriesForMonth]);

  const handleExportCsv = () => {
    const header = 'Month,Bills,Sale_INR,Net_Profit_INR,Margin_Pct,Maal_Purchased_INR,Distributor_Paid_INR,Expenses_INR';
    const lines = monthRows12.map(
      (r) =>
        `${r.fullLabel},${r.billsCount},${r.salesAmount},${r.profitAmount},${r.marginPct},${r.purchaseAmount},${r.paidOutAmount},${r.expenseAmount}`
    );
    const blob = new Blob([[header, ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `monthly-profit-report-${selectedYm}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-full bg-[#F6FAF9] text-[#171D1C]">
      <div className="max-w-[1440px] w-full mx-auto p-4 lg:p-6 flex flex-col gap-5">
        {/* Page Header + Month Switcher */}
        <section className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="font-['Ubuntu',sans-serif] text-[22px] sm:text-[24px] font-bold tracking-[-0.25px] text-[#171D1C]">
              Monthly Profit &amp; Graphs
            </h1>
            <p className="text-[12.5px] text-[#3D4948] mt-0.5">
              {storeName.trim() || 'Gupta Medical Store'} · Separate Sale, Profit, Maal &amp; Overall trends
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="inline-flex items-center rounded-lg bg-white border border-[#BCC9C7] p-0.5 tabular-nums">
              <button
                type="button"
                onClick={() => setSelectedYm((prev) => shiftMonthYm(prev, -1))}
                aria-label="Previous month"
                className="w-8 h-8 rounded-md hover:bg-[#F0F5F3] flex items-center justify-center cursor-pointer text-[#171D1C]"
              >
                <ChevronLeft size={17} />
              </button>
              <span className="px-3 text-[13px] font-bold text-[#171D1C] min-w-[138px] text-center whitespace-nowrap">
                {monthTitle}
              </span>
              <button
                type="button"
                onClick={() => setSelectedYm((prev) => shiftMonthYm(prev, 1))}
                disabled={isCurrentMonth}
                aria-label="Next month"
                className="w-8 h-8 rounded-md hover:bg-[#F0F5F3] disabled:opacity-35 flex items-center justify-center cursor-pointer disabled:cursor-not-allowed text-[#171D1C]"
              >
                <ChevronRight size={17} />
              </button>
            </div>

            {!isCurrentMonth && (
              <button
                type="button"
                onClick={() => setSelectedYm(currentMonthYm)}
                className="h-9 px-3 rounded-lg bg-[#E6F3F1] text-[#003734] text-[12px] font-semibold hover:bg-[#D5ECE8] cursor-pointer whitespace-nowrap"
              >
                This Month
              </button>
            )}

            <button
              type="button"
              onClick={handleExportCsv}
              className="h-9 px-3.5 rounded-lg bg-white border border-[#BCC9C7] hover:bg-[#F0F5F3] text-[#171D1C] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Download size={15} />
              <span>Export CSV</span>
            </button>
          </div>
        </section>

        {/* Live Galla Cash & Bank Strip */}
        <section
          aria-label="Live cash drawer balance"
          className="grid grid-cols-1 sm:grid-cols-3 gap-3 tabular-nums"
        >
          <div className="rounded-xl bg-[#ECFDF5] border border-[#86EFAC] px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-9 h-9 rounded-lg bg-[#006763] text-white flex items-center justify-center shrink-0">
                <Wallet size={18} />
              </span>
              <div className="min-w-0">
                <p className="text-[12px] font-bold text-[#003734]">Galla Cash (In Drawer)</p>
                <p className="text-[11px] text-[#14532D] truncate">
                  Opening {formatINR(openingCash, false)} · Live till now
                </p>
              </div>
            </div>
            <div className="text-right shrink-0">
              <p className="font-['Ubuntu',sans-serif] text-[21px] font-bold text-[#003734] leading-tight">
                {formatINR(monthMetrics.cashBalance, false)}
              </p>
              {onOpenCashTally && (
                <button
                  type="button"
                  onClick={onOpenCashTally}
                  className="text-[11px] font-semibold text-[#006763] hover:underline cursor-pointer"
                >
                  Note Ginti
                </button>
              )}
            </div>
          </div>

          <div className="rounded-xl bg-white border border-[#BCC9C7] px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-9 h-9 rounded-lg bg-[#EAF1FF] text-[#00325A] flex items-center justify-center shrink-0">
                <Landmark size={18} />
              </span>
              <div className="min-w-0">
                <p className="text-[12px] font-semibold text-[#3D4948]">Bank &amp; UPI Balance</p>
                <p className="text-[11px] text-[#3D4948] truncate">
                  Opening {formatINR(openingBank, false)}
                </p>
              </div>
            </div>
            <p className="font-['Ubuntu',sans-serif] text-[21px] font-bold text-[#171D1C] shrink-0">
              {formatINR(monthMetrics.bankBalance, false)}
            </p>
          </div>

          <div className="rounded-xl bg-white border border-[#BCC9C7] px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[12px] font-semibold text-[#3D4948]">Total Liquid Paisa</p>
              <p className="text-[11px] text-[#3D4948] truncate">Galla Cash + Bank/UPI combined</p>
            </div>
            <div className="text-right shrink-0">
              <p className="font-['Ubuntu',sans-serif] text-[21px] font-bold text-[#171D1C] leading-tight">
                {formatINR(monthMetrics.cashPlusBankBalance, false)}
              </p>
              {onOpenDaybook && (
                <button
                  type="button"
                  onClick={onOpenDaybook}
                  className="text-[11px] font-semibold text-[#006763] hover:underline cursor-pointer"
                >
                  Open Daybook
                </button>
              )}
            </div>
          </div>
        </section>

        {/* 4 Monthly KPI Cards */}
        <section className="grid grid-cols-2 xl:grid-cols-4 gap-3.5 tabular-nums">
          <div className="bg-white border border-[#BCC9C7] rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between gap-2 text-[#3D4948]">
              <span className="text-[12px] font-semibold">{monthTitle.split(' ')[0]} Sale</span>
              <Wallet size={17} className="text-[#006763]" />
            </div>
            <div>
              <p className="font-['Ubuntu',sans-serif] text-[24px] sm:text-[30px] font-bold text-[#171D1C] leading-tight">
                {formatINR(monthMetrics.netSaleAmount, false)}
              </p>
              <p className="text-[11.5px] text-[#3D4948] mt-1 truncate">
                {monthMetrics.salesBillsCount} bills · Cash {formatINR(monthMetrics.cashSalesPeriod, false)} · UPI {formatINR(monthMetrics.upiSalesPeriod, false)}
              </p>
            </div>
          </div>

          <div className="bg-white border border-[#BCC9C7] rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between gap-2 text-[#3D4948]">
              <span className="text-[12px] font-semibold">{monthTitle.split(' ')[0]} Profit</span>
              <TrendingUp
                size={17}
                className={monthMetrics.netProfitValue >= 0 ? 'text-[#15803D]' : 'text-[#BA1A1A]'}
              />
            </div>
            <div>
              <p
                className={`font-['Ubuntu',sans-serif] text-[24px] sm:text-[30px] font-bold leading-tight ${
                  monthMetrics.netProfitValue >= 0 ? 'text-[#15803D]' : 'text-[#BA1A1A]'
                }`}
              >
                {formatINR(monthMetrics.netProfitValue, false)}
              </p>
              <p className="text-[11.5px] text-[#3D4948] mt-1 truncate">
                {monthMetrics.profitMarginPct}% margin · Exp −{formatINR(monthMetrics.totalExpenses, false)}
              </p>
            </div>
          </div>

          <div className="bg-white border border-[#BCC9C7] rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between gap-2 text-[#3D4948]">
              <span className="text-[12px] font-semibold">Maal Mangaya</span>
              <Truck size={17} className="text-[#37608F]" />
            </div>
            <div>
              <p className="font-['Ubuntu',sans-serif] text-[24px] sm:text-[30px] font-bold text-[#171D1C] leading-tight">
                {formatINR(monthMetrics.netPurchasedAmount, false)}
              </p>
              <p className="text-[11.5px] text-[#3D4948] mt-1 truncate">
                {monthMetrics.purchaseBillsCount} invoices · Ret −{formatINR(monthMetrics.debitNotesPeriod, false)}
              </p>
            </div>
          </div>

          <div className="bg-white border border-[#BCC9C7] rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between gap-2 text-[#3D4948]">
              <span className="text-[12px] font-semibold">Distributor Paid</span>
              <ArrowUpRight size={17} className="text-[#C2410C]" />
            </div>
            <div>
              <p className="font-['Ubuntu',sans-serif] text-[24px] sm:text-[30px] font-bold text-[#171D1C] leading-tight">
                {formatINR(monthMetrics.totalCashOutPeriod, false)}
              </p>
              <p className="text-[11.5px] text-[#3D4948] mt-1 truncate">
                Cash {formatINR(monthMetrics.distributorPaidCash, false)} · UPI {formatINR(monthMetrics.distributorPaidUpi, false)}
              </p>
            </div>
          </div>
        </section>

        {/* GRAPH 1: Overall 12-Month Comparison */}
        <article className="bg-white border border-[#BCC9C7] rounded-xl p-4 sm:p-5 flex flex-col gap-3 tabular-nums">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-[15px] font-semibold text-[#171D1C]">
                1. Overall Monthly Graph (Last 12 Months)
              </h2>
              <p className="text-[12px] text-[#3D4948]">
                Sale, Net Profit, Maal Mangaya &amp; Distributor Paid compared month by month
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <div className="inline-flex rounded-lg bg-[#F0F5F3] p-0.5 border border-[#BCC9C7]">
                <button
                  type="button"
                  onClick={() => setOverallMode('bar')}
                  className={`px-2.5 py-1 rounded text-[11.5px] font-semibold cursor-pointer ${
                    overallMode === 'bar' ? 'bg-white text-[#006763] shadow-xs' : 'text-[#3D4948]'
                  }`}
                >
                  Bar
                </button>
                <button
                  type="button"
                  onClick={() => setOverallMode('area')}
                  className={`px-2.5 py-1 rounded text-[11.5px] font-semibold cursor-pointer ${
                    overallMode === 'area' ? 'bg-white text-[#006763] shadow-xs' : 'text-[#3D4948]'
                  }`}
                >
                  Line
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-[#3D4948]">
            {(['salesAmount', 'profitAmount', 'purchaseAmount', 'paidOutAmount'] as const).map((k) => (
              <span key={k} className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs" style={{ backgroundColor: SERIES_LABELS[k].color }} />
                {SERIES_LABELS[k].label}
              </span>
            ))}
          </div>

          <div className="w-full h-[270px]">
            {!has12mData ? (
              <div className="h-full rounded-lg bg-[#F6FAF9] border border-dashed border-[#BCC9C7] flex flex-col items-center justify-center text-center px-4">
                <BarChart3 size={24} className="text-[#006763]/60 mb-1.5" />
                <p className="text-[13px] font-semibold text-[#171D1C]">No yearly records yet</p>
                <p className="text-[11.5px] text-[#3D4948] mt-0.5">
                  Bills and purchases will automatically build your 12-month graph.
                </p>
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                {overallMode === 'bar' ? (
                  <BarChart data={monthRows12} margin={{ top: 6, right: 6, left: -4, bottom: 2 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2EAE8" vertical={false} />
                    <XAxis dataKey="shortLabel" tick={{ fontSize: 11, fill: '#3D4948' }} axisLine={{ stroke: '#BCC9C7' }} tickLine={false} />
                    <YAxis tick={{ fontSize: 10.5, fill: '#3D4948' }} axisLine={false} tickLine={false} tickFormatter={formatCompactINR} width={54} />
                    <Tooltip content={<DarkChartTooltip />} cursor={{ fill: '#F0F5F3' }} />
                    <Bar dataKey="salesAmount" fill="#006763" radius={[3, 3, 0, 0]} maxBarSize={18} />
                    <Bar dataKey="profitAmount" fill="#15803D" radius={[3, 3, 0, 0]} maxBarSize={18} />
                    <Bar dataKey="purchaseAmount" fill="#37608F" radius={[3, 3, 0, 0]} maxBarSize={18} />
                    <Bar dataKey="paidOutAmount" fill="#C2410C" radius={[3, 3, 0, 0]} maxBarSize={18} />
                  </BarChart>
                ) : (
                  <AreaChart data={monthRows12} margin={{ top: 6, right: 6, left: -4, bottom: 2 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2EAE8" vertical={false} />
                    <XAxis dataKey="shortLabel" tick={{ fontSize: 11, fill: '#3D4948' }} axisLine={{ stroke: '#BCC9C7' }} tickLine={false} />
                    <YAxis tick={{ fontSize: 10.5, fill: '#3D4948' }} axisLine={false} tickLine={false} tickFormatter={formatCompactINR} width={54} />
                    <Tooltip content={<DarkChartTooltip />} />
                    <Area type="monotone" dataKey="salesAmount" stroke="#006763" strokeWidth={2} fill="#006763" fillOpacity={0.12} />
                    <Area type="monotone" dataKey="profitAmount" stroke="#15803D" strokeWidth={2} fill="#15803D" fillOpacity={0.12} />
                    <Area type="monotone" dataKey="purchaseAmount" stroke="#37608F" strokeWidth={2} fill="#37608F" fillOpacity={0.08} />
                    <Area type="monotone" dataKey="paidOutAmount" stroke="#C2410C" strokeWidth={2} fill="#C2410C" fillOpacity={0.08} />
                  </AreaChart>
                )}
              </ResponsiveContainer>
            )}
          </div>
        </article>

        {/* GRAPH 2 & GRAPH 3: Dedicated Sale Graph + Dedicated Profit Graph */}
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch tabular-nums">
          <article className="bg-white border border-[#BCC9C7] rounded-xl p-4 sm:p-5 flex flex-col gap-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-[15px] font-semibold text-[#171D1C]">
                  2. Sale Graph · {monthTitle}
                </h2>
                <p className="text-[12px] text-[#3D4948]">
                  Daily net sales{bestSaleDay ? ` · Peak ${bestSaleDay.day} (${formatINR(bestSaleDay.salesAmount, false)})` : ''}
                </p>
              </div>
              <span className="font-['Ubuntu',sans-serif] text-[16px] font-bold text-[#006763] shrink-0">
                {formatINR(monthMetrics.netSaleAmount, false)}
              </span>
            </div>
            <div className="w-full h-[220px]">
              {!hasMonthSales ? (
                <div className="h-full rounded-lg bg-[#F6FAF9] border border-dashed border-[#BCC9C7] flex items-center justify-center text-[12px] text-[#3D4948] px-4 text-center">
                  No sales recorded in {monthTitle}.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dailySeriesForMonth} margin={{ top: 6, right: 4, left: -8, bottom: 2 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2EAE8" vertical={false} />
                    <XAxis dataKey="day" tick={{ fontSize: 10, fill: '#3D4948' }} axisLine={{ stroke: '#BCC9C7' }} tickLine={false} interval={2} />
                    <YAxis tick={{ fontSize: 10, fill: '#3D4948' }} axisLine={false} tickLine={false} tickFormatter={formatCompactINR} width={50} />
                    <Tooltip content={<DarkChartTooltip />} cursor={{ fill: '#F0F5F3' }} />
                    <Bar dataKey="salesAmount" fill="#006763" radius={[3, 3, 0, 0]} maxBarSize={14} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </article>

          <article className="bg-white border border-[#BCC9C7] rounded-xl p-4 sm:p-5 flex flex-col gap-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-[15px] font-semibold text-[#171D1C]">
                  3. Profit Graph · {monthTitle}
                </h2>
                <p className="text-[12px] text-[#3D4948]">
                  Daily net profit after expenses{bestProfitDay ? ` · Best day ${bestProfitDay.day} (${formatINR(bestProfitDay.profitAmount, false)})` : ''}
                </p>
              </div>
              <span
                className={`font-['Ubuntu',sans-serif] text-[16px] font-bold shrink-0 ${
                  monthMetrics.netProfitValue >= 0 ? 'text-[#15803D]' : 'text-[#BA1A1A]'
                }`}
              >
                {formatINR(monthMetrics.netProfitValue, false)}
              </span>
            </div>
            <div className="w-full h-[220px]">
              {!hasMonthProfit ? (
                <div className="h-full rounded-lg bg-[#F6FAF9] border border-dashed border-[#BCC9C7] flex items-center justify-center text-[12px] text-[#3D4948] px-4 text-center">
                  No profit entries recorded in {monthTitle}.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dailySeriesForMonth} margin={{ top: 6, right: 4, left: -8, bottom: 2 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2EAE8" vertical={false} />
                    <XAxis dataKey="day" tick={{ fontSize: 10, fill: '#3D4948' }} axisLine={{ stroke: '#BCC9C7' }} tickLine={false} interval={2} />
                    <YAxis tick={{ fontSize: 10, fill: '#3D4948' }} axisLine={false} tickLine={false} tickFormatter={formatCompactINR} width={50} />
                    <ReferenceLine y={0} stroke="#94A3B8" />
                    <Tooltip content={<DarkChartTooltip />} cursor={{ fill: '#F0F5F3' }} />
                    <Bar dataKey="profitAmount" radius={[3, 3, 0, 0]} maxBarSize={14}>
                      {dailySeriesForMonth.map((row) => (
                        <Cell
                          key={row.key}
                          fill={row.profitAmount < 0 ? '#BA1A1A' : '#15803D'}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </article>
        </section>

        {/* GRAPH 4: Dedicated Maal Mangaya (Purchase) vs Distributor Paid */}
        <article className="bg-white border border-[#BCC9C7] rounded-xl p-4 sm:p-5 flex flex-col gap-3 tabular-nums">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-[15px] font-semibold text-[#171D1C]">
                4. Maal Mangaya (Purchase) &amp; Distributor Paid Graph
              </h2>
              <p className="text-[12px] text-[#3D4948]">
                {purchaseGraphScope === 'month'
                  ? `Daily stock ordered vs distributor payments in ${monthTitle}`
                  : '12-month stock ordered vs distributor payments'}
              </p>
            </div>
            <div className="inline-flex rounded-lg bg-[#F0F5F3] p-0.5 border border-[#BCC9C7] shrink-0">
              <button
                type="button"
                onClick={() => setPurchaseGraphScope('month')}
                className={`px-2.5 py-1 rounded text-[11.5px] font-semibold cursor-pointer ${
                  purchaseGraphScope === 'month' ? 'bg-white text-[#37608F] shadow-xs' : 'text-[#3D4948]'
                }`}
              >
                This Month
              </button>
              <button
                type="button"
                onClick={() => setPurchaseGraphScope('12m')}
                className={`px-2.5 py-1 rounded text-[11.5px] font-semibold cursor-pointer ${
                  purchaseGraphScope === '12m' ? 'bg-white text-[#37608F] shadow-xs' : 'text-[#3D4948]'
                }`}
              >
                12 Months
              </button>
            </div>
          </div>

          <div className="w-full h-[230px]">
            {(purchaseGraphScope === 'month' ? !hasMonthPurchase : !has12mData) ? (
              <div className="h-full rounded-lg bg-[#F6FAF9] border border-dashed border-[#BCC9C7] flex items-center justify-center text-[12px] text-[#3D4948] px-4 text-center">
                No purchase bills or distributor payments in this range.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                {purchaseGraphScope === 'month' ? (
                  <BarChart
                    data={dailySeriesForMonth}
                    margin={{ top: 6, right: 6, left: -4, bottom: 2 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2EAE8" vertical={false} />
                    <XAxis
                      dataKey="day"
                      tick={{ fontSize: 10.5, fill: '#3D4948' }}
                      axisLine={{ stroke: '#BCC9C7' }}
                      tickLine={false}
                      interval={2}
                    />
                    <YAxis tick={{ fontSize: 10.5, fill: '#3D4948' }} axisLine={false} tickLine={false} tickFormatter={formatCompactINR} width={54} />
                    <Tooltip content={<DarkChartTooltip />} cursor={{ fill: '#F0F5F3' }} />
                    <Bar dataKey="purchaseAmount" fill="#37608F" radius={[3, 3, 0, 0]} maxBarSize={18} />
                    <Bar dataKey="paidOutAmount" fill="#C2410C" radius={[3, 3, 0, 0]} maxBarSize={18} />
                  </BarChart>
                ) : (
                  <BarChart
                    data={monthRows12}
                    margin={{ top: 6, right: 6, left: -4, bottom: 2 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2EAE8" vertical={false} />
                    <XAxis
                      dataKey="shortLabel"
                      tick={{ fontSize: 10.5, fill: '#3D4948' }}
                      axisLine={{ stroke: '#BCC9C7' }}
                      tickLine={false}
                      interval={0}
                    />
                    <YAxis tick={{ fontSize: 10.5, fill: '#3D4948' }} axisLine={false} tickLine={false} tickFormatter={formatCompactINR} width={54} />
                    <Tooltip content={<DarkChartTooltip />} cursor={{ fill: '#F0F5F3' }} />
                    <Bar dataKey="purchaseAmount" fill="#37608F" radius={[3, 3, 0, 0]} maxBarSize={18} />
                    <Bar dataKey="paidOutAmount" fill="#C2410C" radius={[3, 3, 0, 0]} maxBarSize={18} />
                  </BarChart>
                )}
              </ResponsiveContainer>
            )}
          </div>
        </article>

        {/* Month-by-Month Ledger Table + Top Profitable Medicines */}
        <section className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start tabular-nums">
          <div className="xl:col-span-8 bg-white border border-[#BCC9C7] rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[#BCC9C7]/70 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-[15px] font-semibold text-[#171D1C]">
                  Month-by-Month Sale &amp; Profit Ledger
                </h2>
                <p className="text-[11.5px] text-[#3D4948]">Tap any month row to inspect its daily graphs</p>
              </div>
              {onOpenAllSales && (
                <button
                  type="button"
                  onClick={onOpenAllSales}
                  className="text-[12px] font-semibold text-[#006763] hover:underline whitespace-nowrap cursor-pointer"
                >
                  All Bills
                </button>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[600px] text-[12.5px]">
                <thead className="bg-[#F0F5F3] border-b border-[#BCC9C7] text-[#3D4948]">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Month</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Bills</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Sale</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Maal</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Paid Out</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Expenses</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Net Profit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#BCC9C7]/50">
                  {[...monthRows12].reverse().map((row) => {
                    const active = row.ym === selectedYm;
                    return (
                      <tr
                        key={row.ym}
                        onClick={() => setSelectedYm(row.ym)}
                        className={`cursor-pointer transition-colors ${
                          active ? 'bg-[#E6F3F1]/70 font-semibold' : 'hover:bg-[#F6FAF9]'
                        }`}
                      >
                        <td className="px-4 py-2.5 whitespace-nowrap text-[#171D1C]">
                          {row.fullLabel}
                          {row.ym === currentMonthYm ? ' · Now' : ''}
                        </td>
                        <td className="px-3 py-2.5 text-right text-[#3D4948]">{row.billsCount}</td>
                        <td className="px-3 py-2.5 text-right text-[#006763] font-semibold">
                          {formatINR(row.salesAmount, false)}
                        </td>
                        <td className="px-3 py-2.5 text-right text-[#37608F]">
                          {formatINR(row.purchaseAmount, false)}
                        </td>
                        <td className="px-3 py-2.5 text-right text-[#C2410C]">
                          {formatINR(row.paidOutAmount, false)}
                        </td>
                        <td className="px-3 py-2.5 text-right text-[#3D4948]">
                          {formatINR(row.expenseAmount, false)}
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right font-bold whitespace-nowrap ${
                            row.profitAmount >= 0 ? 'text-[#15803D]' : 'text-[#BA1A1A]'
                          }`}
                        >
                          {formatINR(row.profitAmount, false)}
                          {row.salesAmount > 0 ? (
                            <span className="text-[10.5px] font-normal text-[#3D4948] ml-1">
                              ({row.marginPct}%)
                            </span>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="xl:col-span-4 bg-white border border-[#BCC9C7] rounded-xl p-4 sm:p-5 flex flex-col gap-3">
            <div>
              <h2 className="text-[15px] font-semibold text-[#171D1C]">
                Top Profit Medicines
              </h2>
              <p className="text-[11.5px] text-[#3D4948]">{monthTitle}</p>
            </div>
            {topProfitMeds.length === 0 ? (
              <div className="py-6 text-center text-[12px] text-[#3D4948] border-t border-[#BCC9C7]/60">
                No itemized medicine sales in {monthTitle}.
              </div>
            ) : (
              <div className="divide-y divide-[#BCC9C7]/60">
                {topProfitMeds.map((med) => (
                  <div key={med.id} className="py-2.5 first:pt-1 last:pb-0 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold text-[#171D1C] truncate">{med.name}</p>
                      <p className="text-[11.5px] text-[#3D4948] truncate">
                        {med.strips} strips · Sale {formatINR(med.sale, false)}
                      </p>
                    </div>
                    <span
                      className={`text-[13px] font-bold shrink-0 ${
                        med.profit >= 0 ? 'text-[#15803D]' : 'text-[#BA1A1A]'
                      }`}
                    >
                      {formatINR(med.profit, false)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
