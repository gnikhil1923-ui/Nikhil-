import {
  Customer,
  DaybookEntry,
  DebitNoteRecord,
  Medicine,
  MedicineBatch,
  SalesReturnRecord,
  ScheduleH1Record,
  ShiftBillEntry,
  StockistPayable,
} from '../types/pharmacy';
import { getDaysToExpiry, round2 } from './billing';

export type HomePeriodId = 'today' | 'yesterday' | '7d' | 'month' | '1m' | '6m' | '1y';

export const HOME_PRIMARY_PERIOD_OPTIONS: Array<{ id: HomePeriodId; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: '7 Days' },
  { id: 'month', label: 'This Month' },
];

export const HOME_PERIOD_OPTIONS: Array<{ id: HomePeriodId; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: '7d', label: 'Last 7 Days' },
  { id: 'month', label: 'This Month' },
  { id: '1m', label: 'Last 30 Days' },
  { id: '6m', label: 'Last 6 Months' },
  { id: '1y', label: 'Last 1 Year' },
];

const SHORT_MONTH_INDEX: Record<string, string> = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  sept: '09',
  oct: '10',
  nov: '11',
  dec: '12',
};

export function toLocalIsoDate(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDaysIso(daysDelta: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysDelta);
  return toLocalIsoDate(d);
}

function addMonthsIso(monthsDelta: number): string {
  const d = new Date();
  d.setMonth(d.getMonth() + monthsDelta);
  return toLocalIsoDate(d);
}

function formatShortDisplayDate(iso: string): string {
  const parts = iso.split('-').map(Number);
  if (parts.length !== 3) return iso;
  const dt = new Date(parts[0], parts[1] - 1, parts[2]);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function diffDaysIso(laterIso: string, earlierIso: string): number {
  const a = new Date(`${laterIso}T00:00:00`).getTime();
  const b = new Date(`${earlierIso}T00:00:00`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((a - b) / (1000 * 60 * 60 * 24));
}

export function normalizeToIsoDateKey(raw?: string): string | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s) return null;
  const lower = s.toLowerCase();
  if (lower === 'today') return toLocalIsoDate();
  if (lower === 'yesterday') return addDaysIso(-1);

  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
  }

  const monMatch = s.match(/^(\d{1,2})[\s-]+([a-zA-Z]{3,4})[\s-]+(\d{2,4})$/);
  if (monMatch) {
    const mon = SHORT_MONTH_INDEX[monMatch[2].toLowerCase()];
    const yr = monMatch[3].length === 2 ? `20${monMatch[3]}` : monMatch[3];
    if (mon) return `${yr}-${mon}-${monMatch[1].padStart(2, '0')}`;
  }

  const dmyMatch = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
  if (dmyMatch) {
    const day = dmyMatch[1].padStart(2, '0');
    const mon = dmyMatch[2].padStart(2, '0');
    const yr = dmyMatch[3].length === 2 ? `20${dmyMatch[3]}` : dmyMatch[3];
    if (Number(mon) >= 1 && Number(mon) <= 12 && Number(day) >= 1 && Number(day) <= 31) {
      return `${yr}-${mon}-${day}`;
    }
  }

  return null;
}

export function getHomePeriodRange(period: HomePeriodId): {
  startIso: string;
  endIso: string;
  label: string;
} {
  const todayIso = toLocalIsoDate();
  if (period === 'today') {
    return {
      startIso: todayIso,
      endIso: todayIso,
      label: formatShortDisplayDate(todayIso),
    };
  }
  if (period === 'yesterday') {
    const yIso = addDaysIso(-1);
    return {
      startIso: yIso,
      endIso: yIso,
      label: formatShortDisplayDate(yIso),
    };
  }
  if (period === '7d') {
    const startIso = addDaysIso(-6);
    return {
      startIso,
      endIso: todayIso,
      label: `${formatShortDisplayDate(startIso)} – ${formatShortDisplayDate(todayIso)}`,
    };
  }
  if (period === 'month') {
    const now = new Date();
    const startIso = toLocalIsoDate(new Date(now.getFullYear(), now.getMonth(), 1));
    return {
      startIso,
      endIso: todayIso,
      label: `${formatShortDisplayDate(startIso)} – ${formatShortDisplayDate(todayIso)}`,
    };
  }
  if (period === '1m') {
    const startIso = addDaysIso(-29);
    return {
      startIso,
      endIso: todayIso,
      label: `${formatShortDisplayDate(startIso)} – ${formatShortDisplayDate(todayIso)}`,
    };
  }
  if (period === '6m') {
    const startIso = addMonthsIso(-6);
    return {
      startIso,
      endIso: todayIso,
      label: `${formatShortDisplayDate(startIso)} – ${formatShortDisplayDate(todayIso)}`,
    };
  }
  const startIso = addDaysIso(-364);
  return {
    startIso,
    endIso: todayIso,
    label: `${formatShortDisplayDate(startIso)} – ${formatShortDisplayDate(todayIso)}`,
  };
}

export interface TrendDayPoint {
  dateIso: string;
  dayLabel: string;
  fullDateLabel: string;
  isToday: boolean;
  salesAmount: number;
  purchaseAmount: number;
  salesPct: number;
  purchasePct: number;
}

export type AnalyticsRangeId = '7d' | '30d' | '6m' | '1y';

export interface AnalyticsSeriesPoint {
  key: string;
  label: string;
  fullLabel: string;
  isCurrent: boolean;
  salesAmount: number;
  profitAmount: number;
  purchaseAmount: number;
  distributorPaidAmount: number;
}

export interface AnalyticsRangeSummary {
  rangeId: AnalyticsRangeId;
  salesTotal: number;
  profitTotal: number;
  purchaseTotal: number;
  distributorPaidTotal: number;
  points: AnalyticsSeriesPoint[];
}

export interface TopSellingMedicineItem {
  medicineId: string;
  name: string;
  subtitle: string;
  stripsSold: number;
  salesValue: number;
  stockStripsLeft: number;
  isLowStock: boolean;
  isCriticalStock: boolean;
}

export interface RefillReminderItem {
  customerId: string;
  customerName: string;
  phoneDigits: string;
  summaryText: string;
  dueStatusLabel: string;
  isOverdue: boolean;
  daysSince: number;
}

export function computeHomeBusinessMetrics(params: {
  range: { startIso: string; endIso: string };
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
  minStockOverrides?: Record<string, number>;
  h1Records?: ScheduleH1Record[];
}) {
  const {
    range,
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
    minStockOverrides = {},
    h1Records = [],
  } = params;

  const todayIso = toLocalIsoDate();
  const inPeriod = (iso: string | null) =>
    Boolean(iso && iso >= range.startIso && iso <= range.endIso);

  const medMap = new Map<string, Medicine>();
  const medTotalStripsMap = new Map<string, number>();
  medicines.forEach((m) => {
    medMap.set(m.id, m);
    medTotalStripsMap.set(m.id, 0);
  });

  let stocksCostValue = 0;
  let stocksMrpValue = 0;
  let activeBatchesCount = 0;
  let lowStockCount = 0;
  let nearExpiryCount = 0;
  let nearExpiryPtrValue = 0;

  batches.forEach((b) => {
    if (b.status !== 'active' && b.status !== 'clearance') return;
    activeBatchesCount += 1;
    const med = medMap.get(b.medicineId);
    const packSize = Math.max(1, med?.packSize ?? 1);
    const effectiveCostPerPack = b.netRate ?? b.ptr;
    const strips = Math.max(0, b.stripsInStock);
    const loose = Math.max(0, b.looseTabsInStock);

    medTotalStripsMap.set(
      b.medicineId,
      (medTotalStripsMap.get(b.medicineId) ?? 0) + strips
    );

    const batchCostVal =
      effectiveCostPerPack * strips + (effectiveCostPerPack / packSize) * loose;
    stocksCostValue += batchCostVal;
    stocksMrpValue += b.mrp * strips + (b.mrp / packSize) * loose;

    const minThreshold = minStockOverrides[b.medicineId] ?? med?.minStock ?? 10;
    if (strips < minThreshold) lowStockCount += 1;
    const days = getDaysToExpiry(b.expiryDate);
    if (days <= 90) {
      nearExpiryCount += 1;
      nearExpiryPtrValue += batchCostVal;
    }
  });

  stocksCostValue = round2(stocksCostValue);
  stocksMrpValue = round2(stocksMrpValue);
  nearExpiryPtrValue = round2(nearExpiryPtrValue);

  let activeSkusCount = 0;
  let lowStockSkusCount = 0;
  medicines.forEach((med) => {
    const totalStrips = medTotalStripsMap.get(med.id) ?? 0;
    if (totalStrips > 0) activeSkusCount += 1;
    const minThreshold = minStockOverrides[med.id] ?? med.minStock ?? 10;
    if (totalStrips < minThreshold) lowStockSkusCount += 1;
  });

  const billMap = new Map<string, { dateIso: string | null; amount: number }>();
  stockists.forEach((stk) => {
    const key = `${stk.supplierName.trim().toLowerCase()}__${stk.invoiceNo.trim().toLowerCase()}`;
    billMap.set(key, {
      dateIso: normalizeToIsoDateKey(stk.invoiceDate),
      amount: stk.amount,
    });
  });

  const directDatedStockByIso = new Map<string, number>();
  let directDatedStockAmt = 0;
  batches.forEach((b) => {
    const amt = b.netPurchaseAmount ?? round2(b.ptr * Math.max(0, b.stripsInStock));
    const inv = b.purchaseInvoiceNo?.trim();
    const bDateIso = normalizeToIsoDateKey(b.purchaseDate);
    if (inv) {
      const key = `${b.supplierName.trim().toLowerCase()}__${inv.toLowerCase()}`;
      const existing = billMap.get(key);
      if (!existing) {
        billMap.set(key, { dateIso: bDateIso, amount: amt });
      } else if (!existing.dateIso && bDateIso) {
        existing.dateIso = bDateIso;
      }
    } else if (bDateIso) {
      directDatedStockByIso.set(bDateIso, round2((directDatedStockByIso.get(bDateIso) ?? 0) + amt));
      if (inPeriod(bDateIso)) {
        directDatedStockAmt = round2(directDatedStockAmt + amt);
      }
    }
  });

  let grossPurchasedPeriod = directDatedStockAmt;
  let purchaseBillsCount = 0;
  billMap.forEach((bill) => {
    if (inPeriod(bill.dateIso)) {
      grossPurchasedPeriod = round2(grossPurchasedPeriod + bill.amount);
      purchaseBillsCount += 1;
    }
  });

  const debitNotesPeriod = round2(
    debitNotes
      .filter((dn) => inPeriod(normalizeToIsoDateKey(dn.dateKey) ?? normalizeToIsoDateKey(dn.dateStr)))
      .reduce((sum, dn) => sum + dn.totalAmount, 0)
  );
  const netPurchasedAmount = round2(Math.max(0, grossPurchasedPeriod - debitNotesPeriod));

  const periodSales = sales.filter((s) => inPeriod(normalizeToIsoDateKey(s.dateKey)));
  const periodReturns = salesReturns.filter((r) => inPeriod(normalizeToIsoDateKey(r.dateKey)));

  let grossSalesPeriod = 0;
  let grossProfitPeriod = 0;
  let cashSalesPeriod = 0;
  let upiSalesPeriod = 0;
  let khataSalesPeriod = 0;
  let periodGstTotal = 0;

  periodSales.forEach((s) => {
    grossSalesPeriod = round2(grossSalesPeriod + s.netRevenue);
    const billCost =
      s.totalCost ?? (s.items ? s.items.reduce((acc, it) => acc + it.totalCost, 0) : 0);
    const billProfit =
      s.netProfit ?? (billCost > 0 ? round2(s.netRevenue - billCost) : 0);
    grossProfitPeriod = round2(grossProfitPeriod + billProfit);

    const billGst =
      s.gstTotal ??
      (typeof s.taxableTotal === 'number' ? round2(Math.max(0, s.netRevenue - s.taxableTotal)) : 0);
    periodGstTotal = round2(periodGstTotal + billGst);

    if (s.tenderChannel === 'upi') upiSalesPeriod = round2(upiSalesPeriod + s.netRevenue);
    else if (s.tenderChannel === 'khata') khataSalesPeriod = round2(khataSalesPeriod + s.netRevenue);
    else cashSalesPeriod = round2(cashSalesPeriod + s.netRevenue);
  });

  const returnsAmountPeriod = round2(periodReturns.reduce((sum, r) => sum + r.totalRefund, 0));
  const returnsProfitAdjustedPeriod = round2(
    periodReturns.reduce((sum, r) => sum + r.profitAdjusted, 0)
  );

  const netSaleAmount = round2(grossSalesPeriod - returnsAmountPeriod);
  const grossProfitAfterReturns = round2(grossProfitPeriod - returnsProfitAdjustedPeriod);

  const periodDaybook = daybookEntries.filter((e) => inPeriod(normalizeToIsoDateKey(e.dateKey)));
  const periodExpenseEntries = periodDaybook.filter((e) => e.category === 'expense');
  const totalExpenses = round2(periodExpenseEntries.reduce((sum, e) => sum + e.amount, 0));
  const periodExpensesCash = round2(
    periodExpenseEntries
      .filter((e) => e.mode === 'cash')
      .reduce((sum, e) => sum + e.amount, 0)
  );
  const periodExpensesUpi = round2(
    periodExpenseEntries
      .filter((e) => e.mode === 'upi')
      .reduce((sum, e) => sum + e.amount, 0)
  );

  // Distributor / Cash-Out entries in selected period (kept separate from Profit!)
  const periodCashOutEntries = periodDaybook.filter((e) => e.category === 'cash-out');
  const distributorPaidEntries = periodCashOutEntries.filter((e) =>
    /^paid distributor\b/i.test(e.title.trim())
  );
  const distributorPaidPeriod = round2(
    distributorPaidEntries.reduce((sum, e) => sum + e.amount, 0)
  );
  const totalCashOutPeriod = round2(
    periodCashOutEntries.reduce((sum, e) => sum + e.amount, 0)
  );
  const distributorPaidCash = round2(
    periodCashOutEntries
      .filter((e) => e.mode === 'cash')
      .reduce((sum, e) => sum + e.amount, 0)
  );
  const distributorPaidUpi = round2(
    periodCashOutEntries
      .filter((e) => e.mode === 'upi')
      .reduce((sum, e) => sum + e.amount, 0)
  );
  const distributorPaidCount = distributorPaidEntries.length;

  const netProfitValue = round2(grossProfitAfterReturns - totalExpenses);
  const profitMarginPct =
    netSaleAmount > 0 ? round2((netProfitValue / netSaleAmount) * 100) : 0;

  let allCashSales = 0;
  let allUpiSales = 0;
  sales.forEach((s) => {
    if (s.tenderChannel === 'upi') allUpiSales = round2(allUpiSales + s.netRevenue);
    else if (s.tenderChannel !== 'khata') allCashSales = round2(allCashSales + s.netRevenue);
  });

  let allCashRefunds = 0;
  let allUpiRefunds = 0;
  salesReturns.forEach((r) => {
    if (r.refundMode === 'upi') allUpiRefunds = round2(allUpiRefunds + r.totalRefund);
    else if (r.refundMode === 'cash') allCashRefunds = round2(allCashRefunds + r.totalRefund);
  });

  let allCashPaymentsReceived = 0;
  let allUpiPaymentsReceived = 0;
  customers.forEach((c) => {
    c.transactions.forEach((tx) => {
      if (tx.type !== 'payment') return;
      if (tx.mode.toLowerCase().includes('cash')) {
        allCashPaymentsReceived = round2(allCashPaymentsReceived + tx.amount);
      } else {
        allUpiPaymentsReceived = round2(allUpiPaymentsReceived + tx.amount);
      }
    });
  });

  let allCashIn = 0;
  let allCashOut = 0;
  let allCashExpenses = 0;
  let allCashPayouts = 0;
  let allBankIn = 0;
  let allBankOut = 0;
  daybookEntries.forEach((e) => {
    if (e.mode === 'cash') {
      if (e.category === 'cash-in') allCashIn = round2(allCashIn + e.amount);
      else {
        allCashOut = round2(allCashOut + e.amount);
        if (e.category === 'expense') allCashExpenses = round2(allCashExpenses + e.amount);
        else allCashPayouts = round2(allCashPayouts + e.amount);
      }
    } else {
      if (e.category === 'cash-in') allBankIn = round2(allBankIn + e.amount);
      else allBankOut = round2(allBankOut + e.amount);
    }
  });

  const cashBalance = round2(
    openingCash + allCashSales + allCashPaymentsReceived + allCashIn - allCashRefunds - allCashOut
  );
  const bankBalance = round2(
    openingBank + allUpiSales + allUpiPaymentsReceived + allBankIn - allUpiRefunds - allBankOut
  );
  const cashPlusBankBalance = round2(cashBalance + bankBalance);

  const receivingCustomers = customers.filter((c) => c.id !== 'cust-walkin' && c.khataBalance > 0);
  const overallReceive = round2(
    customers.reduce((sum, c) => sum + Math.max(0, c.khataBalance), 0)
  );

  const pendingStockistBills = stockists.filter((s) => s.amount - s.paidAmount > 0.01);
  const overallPay = round2(
    stockists.reduce((sum, s) => sum + Math.max(0, s.amount - s.paidAmount), 0)
  );

  const distributorPayMap = new Map<string, number>();
  pendingStockistBills.forEach((s) => {
    const bal = Math.max(0, s.amount - s.paidAmount);
    distributorPayMap.set(
      s.supplierName,
      round2((distributorPayMap.get(s.supplierName) ?? 0) + bal)
    );
  });
  let topPendingDistributorName: string | null = null;
  let topPendingDistributorAmt = -1;
  distributorPayMap.forEach((bal, name) => {
    if (bal > topPendingDistributorAmt) {
      topPendingDistributorAmt = bal;
      topPendingDistributorName = name;
    }
  });

  const h1PeriodCount = h1Records.filter((rec) =>
    inPeriod(normalizeToIsoDateKey(rec.date))
  ).length;
  const h1TodayCount = h1Records.filter(
    (rec) => normalizeToIsoDateKey(rec.date) === todayIso
  ).length;

  // Daily Maps across full history for Sales, Profit, Purchase (Maal), and Distributor Paid Out
  const dailySalesMap = new Map<string, number>();
  const dailyProfitMap = new Map<string, number>();
  sales.forEach((s) => {
    const iso = normalizeToIsoDateKey(s.dateKey);
    if (!iso) return;
    dailySalesMap.set(iso, round2((dailySalesMap.get(iso) ?? 0) + s.netRevenue));
    const billCost =
      s.totalCost ?? (s.items ? s.items.reduce((acc, it) => acc + it.totalCost, 0) : 0);
    const billProfit =
      s.netProfit ?? (billCost > 0 ? round2(s.netRevenue - billCost) : 0);
    dailyProfitMap.set(iso, round2((dailyProfitMap.get(iso) ?? 0) + billProfit));
  });
  salesReturns.forEach((r) => {
    const iso = normalizeToIsoDateKey(r.dateKey);
    if (!iso) return;
    dailySalesMap.set(iso, round2(Math.max(0, (dailySalesMap.get(iso) ?? 0) - r.totalRefund)));
    dailyProfitMap.set(iso, round2((dailyProfitMap.get(iso) ?? 0) - r.profitAdjusted));
  });

  const dailyDistPaidMap = new Map<string, number>();
  daybookEntries.forEach((e) => {
    const iso = normalizeToIsoDateKey(e.dateKey);
    if (!iso) return;
    if (e.category === 'expense') {
      dailyProfitMap.set(iso, round2((dailyProfitMap.get(iso) ?? 0) - e.amount));
    } else if (e.category === 'cash-out') {
      dailyDistPaidMap.set(iso, round2((dailyDistPaidMap.get(iso) ?? 0) + e.amount));
    }
  });

  const dailyPurchaseMap = new Map<string, number>(directDatedStockByIso);
  billMap.forEach((bill) => {
    if (!bill.dateIso) return;
    dailyPurchaseMap.set(
      bill.dateIso,
      round2((dailyPurchaseMap.get(bill.dateIso) ?? 0) + bill.amount)
    );
  });
  debitNotes.forEach((dn) => {
    const iso = normalizeToIsoDateKey(dn.dateKey) ?? normalizeToIsoDateKey(dn.dateStr);
    if (!iso) return;
    dailyPurchaseMap.set(iso, round2(Math.max(0, (dailyPurchaseMap.get(iso) ?? 0) - dn.totalAmount)));
  });

  const raw7Days = Array.from({ length: 7 }, (_, idx) => {
    const iso = addDaysIso(idx - 6);
    const parts = iso.split('-').map(Number);
    const dt = new Date(parts[0], parts[1] - 1, parts[2]);
    const isToday = iso === todayIso;
    const dayLabel = isToday
      ? 'Today'
      : idx === 5
      ? 'Yest'
      : dt.toLocaleDateString('en-US', { weekday: 'short' });
    const fullDateLabel = formatShortDisplayDate(iso);
    return {
      dateIso: iso,
      dayLabel,
      fullDateLabel,
      isToday,
      salesAmount: round2(dailySalesMap.get(iso) ?? 0),
      purchaseAmount: round2(dailyPurchaseMap.get(iso) ?? 0),
    };
  });

  const maxTrendVal = Math.max(
    1,
    ...raw7Days.map((d) => Math.max(d.salesAmount, d.purchaseAmount))
  );
  const trend7Days: TrendDayPoint[] = raw7Days.map((d) => ({
    ...d,
    salesPct:
      d.salesAmount > 0 ? Math.max(8, Math.round((d.salesAmount / maxTrendVal) * 100)) : 0,
    purchasePct:
      d.purchaseAmount > 0 ? Math.max(8, Math.round((d.purchaseAmount / maxTrendVal) * 100)) : 0,
  }));

  // Build multi-range analytics series (7d / 30d / 6m / 1y)
  const buildDailySeries = (daysCount: number, rangeId: AnalyticsRangeId): AnalyticsRangeSummary => {
    const points: AnalyticsSeriesPoint[] = [];
    let salesTotal = 0;
    let profitTotal = 0;
    let purchaseTotal = 0;
    let distributorPaidTotal = 0;

    for (let i = daysCount - 1; i >= 0; i--) {
      const iso = addDaysIso(-i);
      const parts = iso.split('-').map(Number);
      const dt = new Date(parts[0], parts[1] - 1, parts[2]);
      const isCurrent = i === 0;
      const label =
        daysCount === 7
          ? i === 0
            ? 'Today'
            : i === 1
            ? 'Yest'
            : i === 2
            ? 'Parso'
            : `${dt.getDate()} ${dt.toLocaleDateString('en-US', { month: 'short' })}`
          : i === 0
          ? 'Today'
          : `${dt.getDate()}/${dt.getMonth() + 1}`;
      const fullLabel =
        i === 0
          ? `Today · ${formatShortDisplayDate(iso)}`
          : i === 1
          ? `Yesterday · ${formatShortDisplayDate(iso)}`
          : i === 2
          ? `Parso · ${formatShortDisplayDate(iso)}`
          : formatShortDisplayDate(iso);

      const salesAmount = round2(dailySalesMap.get(iso) ?? 0);
      const profitAmount = round2(dailyProfitMap.get(iso) ?? 0);
      const purchaseAmount = round2(dailyPurchaseMap.get(iso) ?? 0);
      const distributorPaidAmount = round2(dailyDistPaidMap.get(iso) ?? 0);

      salesTotal = round2(salesTotal + salesAmount);
      profitTotal = round2(profitTotal + profitAmount);
      purchaseTotal = round2(purchaseTotal + purchaseAmount);
      distributorPaidTotal = round2(distributorPaidTotal + distributorPaidAmount);

      points.push({
        key: iso,
        label,
        fullLabel,
        isCurrent,
        salesAmount,
        profitAmount,
        purchaseAmount,
        distributorPaidAmount,
      });
    }
    return { rangeId, salesTotal, profitTotal, purchaseTotal, distributorPaidTotal, points };
  };

  const buildMonthlySeries = (monthsCount: number, rangeId: AnalyticsRangeId): AnalyticsRangeSummary => {
    const monthlySales = new Map<string, number>();
    const monthlyProfit = new Map<string, number>();
    const monthlyPurchase = new Map<string, number>();
    const monthlyDistPaid = new Map<string, number>();

    const addMonth = (map: Map<string, number>, iso: string, amt: number) => {
      const ym = iso.slice(0, 7);
      map.set(ym, round2((map.get(ym) ?? 0) + amt));
    };

    dailySalesMap.forEach((v, iso) => addMonth(monthlySales, iso, v));
    dailyProfitMap.forEach((v, iso) => addMonth(monthlyProfit, iso, v));
    dailyPurchaseMap.forEach((v, iso) => addMonth(monthlyPurchase, iso, v));
    dailyDistPaidMap.forEach((v, iso) => addMonth(monthlyDistPaid, iso, v));

    const now = new Date();
    const points: AnalyticsSeriesPoint[] = [];
    let salesTotal = 0;
    let profitTotal = 0;
    let purchaseTotal = 0;
    let distributorPaidTotal = 0;

    for (let i = monthsCount - 1; i >= 0; i--) {
      const dt = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const ym = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
      const isCurrent = i === 0;
      const label = dt.toLocaleDateString('en-US', { month: 'short' });
      const fullLabel = dt.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

      const salesAmount = round2(monthlySales.get(ym) ?? 0);
      const profitAmount = round2(monthlyProfit.get(ym) ?? 0);
      const purchaseAmount = round2(monthlyPurchase.get(ym) ?? 0);
      const distributorPaidAmount = round2(monthlyDistPaid.get(ym) ?? 0);

      salesTotal = round2(salesTotal + salesAmount);
      profitTotal = round2(profitTotal + profitAmount);
      purchaseTotal = round2(purchaseTotal + purchaseAmount);
      distributorPaidTotal = round2(distributorPaidTotal + distributorPaidAmount);

      points.push({
        key: ym,
        label,
        fullLabel,
        isCurrent,
        salesAmount,
        profitAmount,
        purchaseAmount,
        distributorPaidAmount,
      });
    }
    return { rangeId, salesTotal, profitTotal, purchaseTotal, distributorPaidTotal, points };
  };

  const analyticsSeries: Record<AnalyticsRangeId, AnalyticsRangeSummary> = {
    '7d': buildDailySeries(7, '7d'),
    '30d': buildDailySeries(30, '30d'),
    '6m': buildMonthlySeries(6, '6m'),
    '1y': buildMonthlySeries(12, '1y'),
  };

  const todaySalesVal = round2(dailySalesMap.get(todayIso) ?? 0);
  const todayProfitVal = round2(dailyProfitMap.get(todayIso) ?? 0);
  const todayPurchaseVal = round2(dailyPurchaseMap.get(todayIso) ?? 0);
  const todayPaidOutVal = round2(dailyDistPaidMap.get(todayIso) ?? 0);
  const todaySnapshot = {
    salesAmount: todaySalesVal,
    profitAmount: todayProfitVal,
    purchaseAmount: todayPurchaseVal,
    distributorPaidAmount: todayPaidOutVal,
    marginPct: todaySalesVal > 0 ? round2((todayProfitVal / todaySalesVal) * 100) : 0,
  };

  // Top Selling Medicines in selected period
  const medSoldMap = new Map<
    string,
    { medicineId: string; name: string; salt: string; rack: string; stripsSold: number; salesValue: number }
  >();
  periodSales.forEach((bill) => {
    (bill.items ?? []).forEach((it) => {
      const med = medMap.get(it.medicineId);
      const packSize = Math.max(1, it.packSize || med?.packSize || 1);
      const effectiveStrips = it.strips + it.looseTabs / packSize;
      const prev = medSoldMap.get(it.medicineId);
      if (prev) {
        prev.stripsSold = round2(prev.stripsSold + effectiveStrips);
        prev.salesValue = round2(prev.salesValue + it.soldAmount);
      } else {
        medSoldMap.set(it.medicineId, {
          medicineId: it.medicineId,
          name: med?.name ?? it.medicineName,
          salt: med?.salt ?? it.salt ?? '',
          rack: med?.rack ?? it.rack ?? '',
          stripsSold: round2(effectiveStrips),
          salesValue: round2(it.soldAmount),
        });
      }
    });
  });

  const topMedicines: TopSellingMedicineItem[] = Array.from(medSoldMap.values())
    .sort((a, b) => b.stripsSold - a.stripsSold || b.salesValue - a.salesValue)
    .slice(0, 4)
    .map((entry) => {
      const med = medMap.get(entry.medicineId);
      const stockStripsLeft = medTotalStripsMap.get(entry.medicineId) ?? 0;
      const minThreshold = minStockOverrides[entry.medicineId] ?? med?.minStock ?? 10;
      const saltShort = entry.salt
        ? entry.salt.split('(')[0].trim()
        : '';
      const subtitleParts = [saltShort, entry.rack ? `Rack ${entry.rack}` : ''].filter(Boolean);
      return {
        medicineId: entry.medicineId,
        name: entry.name,
        subtitle: subtitleParts.join(' · ') || 'Retail SKU',
        stripsSold: entry.stripsSold,
        salesValue: entry.salesValue,
        stockStripsLeft,
        isLowStock: stockStripsLeft < minThreshold,
        isCriticalStock: stockStripsLeft <= Math.max(2, Math.floor(minThreshold / 3)),
      };
    });

  // Prescription Refill Reminders derived from real customers + sales history
  const salesByCustomerId = new Map<string, ShiftBillEntry[]>();
  sales.forEach((bill) => {
    if (!bill.customerId || bill.customerId === 'cust-walkin') return;
    const arr = salesByCustomerId.get(bill.customerId) ?? [];
    arr.push(bill);
    salesByCustomerId.set(bill.customerId, arr);
  });

  const refillReminders: RefillReminderItem[] = customers
    .filter((c) => c.id !== 'cust-walkin')
    .map((c): RefillReminderItem | null => {
      const digits = c.phone.replace(/\D/g, '');
      const cleanPhone = digits.length >= 10 ? digits.slice(-10) : '';
      const custBills = [...(salesByCustomerId.get(c.id) ?? [])].sort((a, b) => {
        const aIso = normalizeToIsoDateKey(a.dateKey) ?? '';
        const bIso = normalizeToIsoDateKey(b.dateKey) ?? '';
        return bIso.localeCompare(aIso);
      });
      const billTxs = c.transactions.filter((tx) => tx.type === 'bill');
      const totalVisits = custBills.length + billTxs.length;
      if (totalVisits === 0) return null;

      let latestIso: string | null = null;
      if (custBills[0]) {
        latestIso = normalizeToIsoDateKey(custBills[0].dateKey);
      }
      if (!latestIso && billTxs[0]) {
        latestIso = normalizeToIsoDateKey(billTxs[0].date);
      }
      if (!latestIso) {
        latestIso = normalizeToIsoDateKey(c.lastVisit);
      }
      if (!latestIso) return null;

      const daysSince = Math.max(0, diffDaysIso(todayIso, latestIso));
      const latestBillItems = custBills[0]?.items ?? [];
      const itemSummary =
        latestBillItems.length > 0
          ? latestBillItems
              .slice(0, 2)
              .map((it) => it.medicineName.replace(/\s+(Tablet|Capsule|Syrup)$/i, ''))
              .join(' + ')
          : billTxs[0]?.invoiceNo
          ? `Last Bill ${billTxs[0].invoiceNo} (₹${Math.round(billTxs[0].amount)})`
          : 'Regular pharmacy customer';

      let dueStatusLabel = '';
      let isOverdue = false;
      if (daysSince > 30) {
        dueStatusLabel = `Overdue ${daysSince - 30}d`;
        isOverdue = true;
      } else if (daysSince >= 28) {
        dueStatusLabel = 'Due today';
        isOverdue = true;
      } else if (daysSince >= 20) {
        const daysLeft = 28 - daysSince;
        dueStatusLabel = daysLeft === 1 ? 'Due tomorrow' : `Due in ${daysLeft}d`;
      } else {
        dueStatusLabel = daysSince === 0 ? 'Billed today' : `Last billed ${daysSince}d ago`;
      }

      return {
        customerId: c.id,
        customerName: c.name,
        phoneDigits: cleanPhone,
        summaryText: `${itemSummary} · ${dueStatusLabel}`,
        dueStatusLabel,
        isOverdue,
        daysSince,
      };
    })
    .filter((item): item is RefillReminderItem => Boolean(item))
    .sort((a, b) => Number(b.isOverdue) - Number(a.isOverdue) || b.daysSince - a.daysSince)
    .slice(0, 4);

  // Recent Sales Bills sorted newest first
  const recentBills = [...periodSales]
    .sort((a, b) => {
      const aIso = normalizeToIsoDateKey(a.dateKey) ?? '';
      const bIso = normalizeToIsoDateKey(b.dateKey) ?? '';
      if (aIso !== bIso) return bIso.localeCompare(aIso);
      return b.invoiceNo.localeCompare(a.invoiceNo);
    })
    .slice(0, 6);

  return {
    stocksCostValue,
    stocksMrpValue,
    activeBatchesCount,
    activeSkusCount,
    lowStockCount,
    lowStockSkusCount,
    nearExpiryCount,
    nearExpiryPtrValue,
    netPurchasedAmount,
    purchaseBillsCount,
    debitNotesPeriod,
    netSaleAmount,
    salesBillsCount: periodSales.length,
    returnsAmountPeriod,
    cashSalesPeriod,
    upiSalesPeriod,
    khataSalesPeriod,
    periodGstTotal,
    grossProfitAfterReturns,
    netProfitValue,
    profitMarginPct,
    totalExpenses,
    periodExpensesCash,
    periodExpensesUpi,
    periodExpenseEntries,
    distributorPaidPeriod,
    totalCashOutPeriod,
    distributorPaidCash,
    distributorPaidUpi,
    distributorPaidCount,
    todaySnapshot,
    analyticsSeries,
    cashBalance,
    bankBalance,
    cashPlusBankBalance,
    allCashSales,
    allCashPaymentsReceived,
    allCashRefunds,
    allCashIn,
    allCashOut,
    allCashExpenses,
    allCashPayouts,
    overallReceive,
    receivingCustomersCount: receivingCustomers.length,
    overallPay,
    pendingStockistBillsCount: pendingStockistBills.length,
    topPendingDistributorName,
    h1PeriodCount,
    h1TodayCount,
    trend7Days,
    topMedicines,
    refillReminders,
    recentBills,
  };
}
