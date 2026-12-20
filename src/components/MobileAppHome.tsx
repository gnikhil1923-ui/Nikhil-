import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Cloud,
  CloudOff,
  FileText,
  Landmark,
  Package,
  Plus,
  Receipt,
  Smartphone,
  Sparkles,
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
  ScheduleH1Record,
  ShiftBillEntry,
  StockistPayable,
  TabId,
} from '../types/pharmacy';
import { formatINR, round2 } from '../utils/billing';
import {
  HOME_PRIMARY_PERIOD_OPTIONS,
  HomePeriodId,
  computeHomeBusinessMetrics,
  getHomePeriodRange,
} from '../utils/homeMetrics';
import { PWAInstallButton } from './PWAInstallButton';
import { DashboardAnalyticsChart } from './DashboardAnalyticsChart';
import { PRESET_COMBO_GROUPS } from '../utils/comboGroups';

interface MobileAppHomeProps {
  storeName?: string;
  medicines: Medicine[];
  batches: MedicineBatch[];
  sales: ShiftBillEntry[];
  salesReturns: SalesReturnRecord[];
  stockists: StockistPayable[];
  debitNotes: DebitNoteRecord[];
  customers: Customer[];
  daybookEntries: DaybookEntry[];
  h1Records: ScheduleH1Record[];
  minStockOverrides: Record<string, number>;
  openingCash: number;
  openingBank: number;
  cloudUserEmail: string | null;
  connectedDevicesCount: number;
  onUpdateOpeningBalances: (cash: number, bank: number) => void;
  onAddDaybookEntry: (entry: Omit<DaybookEntry, 'id' | 'dateKey' | 'timeLabel'>) => void;
  onGoToSaleBilling: () => void;
  onOpenAddPurchase: () => void;
  onNavigateTab: (tab: TabId) => void;
  onOpenExpiryWatch: () => void;
  onOpenCustomerKhata: () => void;
  onOpenH1Register: () => void;
  onOpenStockPayables: () => void;
  onOpenAllSales: () => void;
  onViewBill: (bill: ShiftBillEntry) => void;
  onOpenCloudSync: () => void;
  onOpenCashTally?: () => void;
  onOpenRxScanner?: () => void;
  onOpenMonthlyAnalytics?: () => void;
  onOpenComboGroup?: (groupId: string) => void;
}

export const MobileAppHome: React.FC<MobileAppHomeProps> = ({
  storeName = 'Gupta Medical Store',
  medicines,
  batches,
  sales,
  salesReturns,
  stockists,
  debitNotes,
  customers,
  daybookEntries,
  h1Records,
  minStockOverrides,
  openingCash,
  openingBank,
  cloudUserEmail,
  connectedDevicesCount,
  onUpdateOpeningBalances,
  onAddDaybookEntry,
  onGoToSaleBilling,
  onOpenAddPurchase,
  onNavigateTab,
  onOpenExpiryWatch,
  onOpenCustomerKhata,
  onOpenH1Register,
  onOpenStockPayables,
  onOpenAllSales,
  onViewBill,
  onOpenCloudSync,
  onOpenCashTally,
  onOpenRxScanner,
  onOpenMonthlyAnalytics,
  onOpenComboGroup,
}) => {
  const [period, setPeriod] = useState<HomePeriodId>('today');
  const [showMore, setShowMore] = useState(false);
  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [expTitle, setExpTitle] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expMode, setExpMode] = useState<'cash' | 'upi'>('cash');

  const [balanceModalOpen, setBalanceModalOpen] = useState(false);
  const [draftOpeningCash, setDraftOpeningCash] = useState(String(openingCash));
  const [draftOpeningBank, setDraftOpeningBank] = useState(String(openingBank));

  const range = useMemo(() => getHomePeriodRange(period), [period]);

  const metrics = useMemo(
    () =>
      computeHomeBusinessMetrics({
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
        minStockOverrides,
        h1Records,
      }),
    [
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
      minStockOverrides,
      h1Records,
    ]
  );

  const activePeriodLabel =
    HOME_PRIMARY_PERIOD_OPTIONS.find((p) => p.id === period)?.label ?? 'Today';

  const paymentTotal = Math.max(
    0,
    metrics.upiSalesPeriod + metrics.cashSalesPeriod + metrics.khataSalesPeriod
  );
  const upiPct = paymentTotal > 0 ? Math.round((metrics.upiSalesPeriod / paymentTotal) * 100) : 0;
  const cashPct = paymentTotal > 0 ? Math.round((metrics.cashSalesPeriod / paymentTotal) * 100) : 0;
  const creditPct = paymentTotal > 0 ? Math.max(0, 100 - upiPct - cashPct) : 0;

  const displayStoreName = storeName.trim() || 'Gupta Medical Store';

  const handleSaveExpense = (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseFloat(expAmount);
    if (!expTitle.trim() || !Number.isFinite(amt) || amt <= 0) return;
    onAddDaybookEntry({
      title: expTitle.trim(),
      category: 'expense',
      mode: expMode,
      amount: round2(amt),
    });
    setExpTitle('');
    setExpAmount('');
    setExpenseModalOpen(false);
  };

  const handleSaveOpeningBalances = (e: React.FormEvent) => {
    e.preventDefault();
    const nextCash = round2(Math.max(0, parseFloat(draftOpeningCash) || 0));
    const nextBank = round2(Math.max(0, parseFloat(draftOpeningBank) || 0));
    onUpdateOpeningBalances(nextCash, nextBank);
    setBalanceModalOpen(false);
  };

  return (
    <div className="w-full max-w-[480px] mx-auto min-h-full bg-[#F6FAF9] text-[#171D1C] px-3 pt-3 pb-6 flex flex-col gap-3.5">
      {/* Ultra-Minimal Store Header + Primary Action */}
      <section className="rounded-2xl bg-white border border-[#BCC9C7] p-3.5 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="font-['Ubuntu',sans-serif] text-[18px] font-bold tracking-tight text-[#171D1C] truncate">
              {displayStoreName}
            </h1>
            <p className="text-[11.5px] font-mono text-[#3D4948] tabular-nums">
              {range.label}
            </p>
          </div>
          <div
            role="tablist"
            aria-label="Home period filter"
            className="inline-flex rounded-lg bg-[#F0F5F3] p-0.5 border border-[#BCC9C7] shrink-0"
          >
            {HOME_PRIMARY_PERIOD_OPTIONS.map((opt) => {
              const active = period === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setPeriod(opt.id)}
                  className={`min-h-[32px] px-2 rounded-md text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                    active ? 'bg-white text-[#171D1C] shadow-xs' : 'text-[#3D4948]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          onClick={onGoToSaleBilling}
          className="w-full min-h-[52px] rounded-xl bg-[#006763] active:bg-[#003734] text-white text-[16px] font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
        >
          <Plus size={20} />
          <span>New Bill</span>
        </button>
      </section>

      {/* 3 Big 1-Tap Combo Group Buttons */}
      {onOpenComboGroup && (
        <section aria-label="Quick medicine groups" className="flex flex-col gap-2">
          {PRESET_COMBO_GROUPS.map((grp) => (
            <button
              key={grp.id}
              type="button"
              onClick={() => onOpenComboGroup(grp.id)}
              className="w-full min-h-[56px] rounded-xl bg-white border border-[#006763]/35 active:bg-[#E6F3F1] px-3.5 py-2.5 flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <div className="min-w-0">
                <div className="text-[11.5px] font-bold text-[#006763]">
                  {grp.shortLabel}
                </div>
                <div className="text-[14.5px] font-bold text-[#171D1C] truncate">
                  {grp.title}
                </div>
              </div>
              <ArrowUpRight size={20} className="text-[#006763] shrink-0" />
            </button>
          ))}
        </section>
      )}

      {/* 4 Essential Numbers ONLY */}
      <section className="grid grid-cols-2 gap-2.5 tabular-nums">
        <button
          type="button"
          onClick={onOpenAllSales}
          className="rounded-xl bg-white border border-[#BCC9C7] p-3.5 text-left flex flex-col gap-1 cursor-pointer"
        >
          <span className="text-[12.5px] font-semibold text-[#3D4948]">
            {activePeriodLabel} Sales
          </span>
          <div className="font-['Ubuntu',sans-serif] text-[25px] font-bold text-[#171D1C] tracking-tight leading-tight">
            {formatINR(metrics.netSaleAmount, false)}
          </div>
          <div className="text-[11.5px] text-[#3D4948]">{metrics.salesBillsCount} bills</div>
        </button>

        <button
          type="button"
          onClick={() =>
            onOpenMonthlyAnalytics ? onOpenMonthlyAnalytics() : onNavigateTab('reports')
          }
          className="rounded-xl bg-white border border-[#BCC9C7] p-3.5 text-left flex flex-col gap-1 cursor-pointer"
        >
          <span className="text-[12.5px] font-semibold text-[#3D4948]">
            {activePeriodLabel} Profit
          </span>
          <div
            className={`font-['Ubuntu',sans-serif] text-[25px] font-bold tracking-tight leading-tight ${
              metrics.netProfitValue >= 0 ? 'text-[#15803D]' : 'text-[#BA1A1A]'
            }`}
          >
            {formatINR(metrics.netProfitValue, false)}
          </div>
          <div className="text-[11.5px] text-[#3D4948]">{metrics.profitMarginPct}% margin</div>
        </button>

        <div className="rounded-xl bg-[#ECFDF5] border border-[#86EFAC] p-3.5 text-left flex flex-col gap-1">
          <div className="flex items-center justify-between">
            <span className="text-[12.5px] font-bold text-[#003734]">Cash in Drawer</span>
            {onOpenCashTally && (
              <button
                type="button"
                onClick={onOpenCashTally}
                className="text-[11px] font-bold text-[#006763] underline cursor-pointer"
              >
                Count
              </button>
            )}
          </div>
          <div className="font-['Ubuntu',sans-serif] text-[25px] font-bold text-[#003734] tracking-tight leading-tight">
            {formatINR(metrics.cashBalance, false)}
          </div>
          <div className="text-[11.5px] text-[#14532D]">In drawer</div>
        </div>

        <button
          type="button"
          onClick={onOpenStockPayables}
          className="rounded-xl bg-white border border-[#BCC9C7] p-3.5 text-left flex flex-col gap-1 cursor-pointer"
        >
          <span className="text-[12.5px] font-semibold text-[#3D4948]">Paid Out</span>
          <div className="font-['Ubuntu',sans-serif] text-[25px] font-bold text-[#171D1C] tracking-tight leading-tight">
            {formatINR(metrics.totalCashOutPeriod, false)}
          </div>
          <div className="text-[11.5px] text-[#3D4948] truncate">
            Due {formatINR(metrics.overallPay, false)}
          </div>
        </button>
      </section>

      {/* Simple Action Row */}
      <section className="grid grid-cols-3 gap-2">
        <button
          type="button"
          onClick={() => setExpenseModalOpen(true)}
          className="min-h-[46px] rounded-xl bg-white border border-[#BCC9C7] text-[13px] font-bold text-[#171D1C] flex items-center justify-center gap-1 cursor-pointer"
        >
          <Plus size={14} />
          Expense
        </button>
        <button
          type="button"
          onClick={onOpenCustomerKhata}
          className="min-h-[46px] rounded-xl bg-white border border-[#BCC9C7] text-[13px] font-bold text-[#171D1C] flex items-center justify-center gap-1 cursor-pointer"
        >
          <Wallet size={14} />
          Ledger
        </button>
        <button
          type="button"
          onClick={() => setShowMore((v) => !v)}
          className={`min-h-[46px] rounded-xl border text-[13px] font-bold flex items-center justify-center gap-1 cursor-pointer ${
            showMore
              ? 'bg-[#0b2e4e] text-white border-[#0b2e4e]'
              : 'bg-[#F0F5F3] text-[#0b2e4e] border-[#8fb2c9]'
          }`}
        >
          {showMore ? 'Less' : 'More'}
        </button>
      </section>

      {/* Collapsible Advanced Sections */}
      {showMore && (
        <div className="flex flex-col gap-3.5">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onOpenAddPurchase}
              className="min-h-[44px] rounded-xl bg-white border border-[#BCC9C7] text-[#171D1C] text-[13px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Truck size={15} />
              Add Purchase
            </button>
            {onOpenRxScanner && (
              <button
                type="button"
                onClick={onOpenRxScanner}
                className="min-h-[44px] rounded-xl bg-[#E6F3F1] border border-[#006763]/35 text-[#003734] text-[13px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Sparkles size={15} />
                Scan Rx
              </button>
            )}
          </div>
          <PWAInstallButton variant="card" />

      {/* Interactive Multi-Range Analytics Graph (Overall / Sale / Profit / Maal) */}
      <DashboardAnalyticsChart
        analyticsSeries={metrics.analyticsSeries}
        compact
        onOpenMonthlyAnalytics={onOpenMonthlyAnalytics}
      />

      {/* Secondary Financial Strip */}
      <section className="flex flex-col gap-2.5 tabular-nums">
        <div className="rounded-xl bg-[#ECFDF5] border border-[#86EFAC] px-3.5 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <span className="w-8 h-8 rounded-lg bg-[#006763] text-white flex items-center justify-center shrink-0">
              <Wallet size={16} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[12px] font-bold text-[#003734] truncate">
                Cash in Drawer
              </div>
              <div className="text-[11px] text-[#14532D] truncate mt-0.5">
                +{formatINR(openingCash + metrics.allCashSales + metrics.allCashPaymentsReceived + metrics.allCashIn, false)}{' '}
                − {formatINR(metrics.allCashRefunds + metrics.allCashOut, false)} out
              </div>
            </div>
          </div>
          <div className="flex flex-col items-end shrink-0 text-right">
            <span className="font-['Ubuntu',sans-serif] text-[20px] font-bold text-[#003734] leading-tight">
              {formatINR(metrics.cashBalance, false)}
            </span>
            <div className="flex items-center gap-2 mt-0.5">
              {onOpenCashTally && (
                <button
                  type="button"
                  onClick={onOpenCashTally}
                  className="text-[10.5px] font-semibold text-[#006763] underline cursor-pointer whitespace-nowrap"
                >
                  Count Notes
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setDraftOpeningCash(String(openingCash));
                  setDraftOpeningBank(String(openingBank));
                  setBalanceModalOpen(true);
                }}
                className="text-[10.5px] font-semibold text-[#14532D] underline cursor-pointer whitespace-nowrap"
              >
                Edit Opening
              </button>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onNavigateTab('reports')}
          className="rounded-xl bg-white border border-[#BCC9C7] px-3.5 py-3 flex items-center justify-between gap-3 text-left cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <span className="w-8 h-8 rounded-lg bg-[#E6F3F1] text-[#003734] flex items-center justify-center shrink-0">
              <Landmark size={16} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[12px] font-semibold text-[#3D4948] truncate">Bank &amp; UPI</div>
              <div className="text-[11px] text-[#3D4948] truncate mt-0.5">
                +{formatINR(metrics.upiSalesPeriod, false)} {activePeriodLabel}
              </div>
            </div>
          </div>
          <span className="font-['Ubuntu',sans-serif] text-[18px] font-bold text-[#171D1C] shrink-0">
            {formatINR(metrics.bankBalance, false)}
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenCustomerKhata}
          className="rounded-xl bg-white border border-[#BCC9C7] px-3.5 py-3 flex items-center justify-between gap-3 text-left cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <span className="w-8 h-8 rounded-lg bg-[#FFEDE7] text-[#581E00] flex items-center justify-center shrink-0">
              <Smartphone size={16} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[12px] font-semibold text-[#3D4948] truncate">Customer Credit</div>
              <div className="text-[11px] text-[#3D4948] truncate mt-0.5">
                {metrics.receivingCustomersCount} credit accounts
              </div>
            </div>
          </div>
          <span className="font-['Ubuntu',sans-serif] text-[18px] font-bold text-[#171D1C] shrink-0">
            {formatINR(metrics.overallReceive, false)}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('medicine-and-stock')}
          className="rounded-xl bg-white border border-[#BCC9C7] px-3.5 py-3 flex items-center justify-between gap-3 text-left cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <span className="w-8 h-8 rounded-lg bg-[#E6F3F1] text-[#003734] flex items-center justify-center shrink-0">
              <Package size={16} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[12px] font-semibold text-[#3D4948] truncate">Stock Value</div>
              <div className="text-[11px] text-[#3D4948] truncate mt-0.5">
                {metrics.activeSkusCount} medicines · MRP {formatINR(metrics.stocksMrpValue, false)}
              </div>
            </div>
          </div>
          <span className="font-['Ubuntu',sans-serif] text-[18px] font-bold text-[#171D1C] shrink-0">
            {formatINR(metrics.stocksCostValue, false)}
          </span>
        </button>
      </section>

      {/* Expiry Watch & Stockist Payables */}
      <section className="flex flex-col gap-3 tabular-nums">
        <article className="rounded-xl bg-white border border-[#BCC9C7] p-4 flex flex-col gap-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold text-[#171D1C]">
                Expiry &amp; Low Stock
              </h2>
              <p className="text-[11.5px] text-[#3D4948]">Expiring in 90 days &amp; low stock items</p>
            </div>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap ${
                metrics.nearExpiryCount > 0
                  ? 'bg-[#FEF3C7] text-[#78350F] border border-[#FCD34D]'
                  : 'bg-[#DCFCE7] text-[#15803D] border border-[#86EFAC]'
              }`}
            >
              <AlertTriangle size={12} />
              {metrics.nearExpiryCount} batches
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div className="p-2.5 rounded-lg bg-[#F0F5F3]">
              <div className="text-[11px] text-[#3D4948]">Expiring in 90 days</div>
              <div className="font-['Ubuntu',sans-serif] text-[17px] font-bold text-[#171D1C] mt-0.5">
                {formatINR(metrics.nearExpiryPtrValue, false)}
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-[#F0F5F3]">
              <div className="text-[11px] text-[#3D4948]">Low Stock</div>
              <div className="font-['Ubuntu',sans-serif] text-[17px] font-bold text-[#171D1C] mt-0.5">
                {metrics.lowStockSkusCount} items
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenExpiryWatch}
            className="w-full min-h-[38px] rounded-lg bg-[#F0F5F3] active:bg-[#EAEFED] text-[#171D1C] text-[12px] font-semibold cursor-pointer"
          >
            View Stock
          </button>
        </article>

        <article className="rounded-xl bg-white border border-[#BCC9C7] p-4 flex flex-col gap-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold text-[#171D1C]">Distributor Payables</h2>
              <p className="text-[11.5px] text-[#3D4948]">Pending distributor bills</p>
            </div>
            <span
              className={`px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap ${
                metrics.pendingStockistBillsCount > 0 || metrics.overallPay > 0.01
                  ? 'bg-[#FFDAD6] text-[#93000A] border border-[#F5B7B1]'
                  : 'bg-[#DCFCE7] text-[#15803D] border border-[#86EFAC]'
              }`}
            >
              {metrics.pendingStockistBillsCount} pending
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div className="p-2.5 rounded-lg bg-[#F0F5F3]">
              <div className="text-[11px] text-[#3D4948]">Total Due</div>
              <div className="font-['Ubuntu',sans-serif] text-[17px] font-bold text-[#171D1C] mt-0.5">
                {formatINR(metrics.overallPay, false)}
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-[#F0F5F3] min-w-0">
              <div className="text-[11px] text-[#3D4948]">Top Distributor</div>
              <div className="text-[13px] font-semibold text-[#171D1C] mt-0.5 truncate">
                {metrics.topPendingDistributorName ?? 'All cleared'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenStockPayables}
            className="w-full min-h-[38px] rounded-lg bg-[#F0F5F3] active:bg-[#EAEFED] text-[#171D1C] text-[12px] font-semibold cursor-pointer"
          >
            Open Ledger
          </button>
        </article>
      </section>

      <section className="rounded-xl bg-white border border-[#BCC9C7] p-4 flex flex-col gap-3 tabular-nums">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-semibold text-[#171D1C]">Payment Split</h2>
            <p className="text-[11px] text-[#3D4948]">{activePeriodLabel} collection</p>
          </div>
          <span className="text-[11.5px] font-semibold text-[#006763]">
            GST {formatINR(metrics.periodGstTotal, false)}
          </span>
        </div>

        <div className="flex flex-col gap-2.5">
          <div>
            <div className="flex items-center justify-between text-[11.5px] mb-1">
              <span className="font-semibold">Online / UPI</span>
              <span>
                {formatINR(metrics.upiSalesPeriod, false)} ({upiPct}%)
              </span>
            </div>
            <svg viewBox="0 0 100 8" preserveAspectRatio="none" className="w-full h-2 rounded-full overflow-hidden" aria-hidden="true">
              <rect width="100" height="8" rx="4" fill="#F0F5F3" />
              {upiPct > 0 && <rect width={upiPct} height="8" rx="4" fill="#006763" />}
            </svg>
          </div>
          <div>
            <div className="flex items-center justify-between text-[11.5px] mb-1">
              <span className="font-semibold">Cash</span>
              <span>
                {formatINR(metrics.cashSalesPeriod, false)} ({cashPct}%)
              </span>
            </div>
            <svg viewBox="0 0 100 8" preserveAspectRatio="none" className="w-full h-2 rounded-full overflow-hidden" aria-hidden="true">
              <rect width="100" height="8" rx="4" fill="#F0F5F3" />
              {cashPct > 0 && <rect width={cashPct} height="8" rx="4" fill="#37608F" />}
            </svg>
          </div>
          <div>
            <div className="flex items-center justify-between text-[11.5px] mb-1">
              <span className="font-semibold">Credit</span>
              <span>
                {formatINR(metrics.khataSalesPeriod, false)} ({creditPct}%)
              </span>
            </div>
            <svg viewBox="0 0 100 8" preserveAspectRatio="none" className="w-full h-2 rounded-full overflow-hidden" aria-hidden="true">
              <rect width="100" height="8" rx="4" fill="#F0F5F3" />
              {creditPct > 0 && <rect width={creditPct} height="8" rx="4" fill="#914724" />}
            </svg>
          </div>
        </div>
      </section>

      {/* Prescription Refill Reminders */}
      <section className="rounded-xl bg-white border border-[#BCC9C7] p-4 flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-semibold text-[#171D1C]">Refill Reminders</h2>
            <p className="text-[11px] text-[#3D4948]">Upcoming monthly medicine refills</p>
          </div>
          <span
            className={`px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap ${
              metrics.refillReminders.length > 0
                ? 'bg-[#FFDAD6] text-[#93000A] border border-[#F5B7B1]'
                : 'bg-[#DCFCE7] text-[#15803D] border border-[#86EFAC]'
            }`}
          >
            {metrics.refillReminders.length} due
          </span>
        </div>

        {metrics.refillReminders.length === 0 ? (
          <div className="py-3 text-center border-t border-[#BCC9C7]/60">
            <p className="text-[12px] text-[#3D4948]">No refill reminders right now.</p>
          </div>
        ) : (
          <div className="divide-y divide-[#BCC9C7]/60">
            {metrics.refillReminders.slice(0, 3).map((rem) => {
              const message = encodeURIComponent(
                `Hello ${rem.customerName}, reminder from ${displayStoreName} for your monthly medicines.`
              );
              const waHref = rem.phoneDigits
                ? `https://wa.me/91${rem.phoneDigits}?text=${message}`
                : '';

              return (
                <div
                  key={rem.customerId}
                  className="py-2 first:pt-1 last:pb-0 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-semibold text-[#171D1C] truncate">
                      {rem.customerName}
                    </div>
                    <div className="text-[11px] text-[#3D4948] truncate">{rem.summaryText}</div>
                  </div>
                  {waHref ? (
                    <a
                      href={waHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[34px] px-2.5 rounded-lg bg-[#DCFCE7] text-[#14532D] text-[11.5px] font-semibold flex items-center gap-1 shrink-0 whitespace-nowrap"
                    >
                      <span>WhatsApp</span>
                    </a>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Top Selling Medicines */}
      <section className="rounded-xl bg-white border border-[#BCC9C7] p-4 flex flex-col gap-2.5 tabular-nums">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-semibold text-[#171D1C]">
              Top Selling ({activePeriodLabel})
            </h2>
            <p className="text-[11px] text-[#3D4948]">By strips sold</p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('medicine-and-stock')}
            className="text-[11.5px] font-semibold text-[#006763] cursor-pointer"
          >
            View Stock
          </button>
        </div>

        {metrics.topMedicines.length === 0 ? (
          <div className="py-3 text-center border-t border-[#BCC9C7]/60">
            <p className="text-[12px] text-[#3D4948]">
              No sales recorded for {activePeriodLabel}.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#BCC9C7]/60">
            {metrics.topMedicines.map((med) => (
              <div
                key={med.medicineId}
                className="py-2 first:pt-1 last:pb-0 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-[12.5px] font-semibold text-[#171D1C] truncate">
                    {med.name}
                  </div>
                  <div className="text-[11px] text-[#3D4948] truncate">{med.subtitle}</div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-[12.5px] font-semibold text-[#171D1C]">
                    {med.stripsSold} str · {formatINR(med.salesValue, false)}
                  </div>
                  <div
                    className={`text-[11px] ${
                      med.isCriticalStock
                        ? 'text-[#BA1A1A]'
                        : med.isLowStock
                        ? 'text-[#B45309]'
                        : 'text-[#15803D]'
                    }`}
                  >
                    {med.stockStripsLeft} left
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Recent Sales Bills */}
      <section className="rounded-xl bg-white border border-[#BCC9C7] overflow-hidden tabular-nums">
        <div className="px-4 py-3 border-b border-[#BCC9C7]/70 flex items-center justify-between gap-2">
          <h2 className="text-[14px] font-semibold text-[#171D1C]">Recent Bills</h2>
          <button
            type="button"
            onClick={onOpenAllSales}
            className="text-[11.5px] font-semibold text-[#006763] cursor-pointer"
          >
            View All ({sales.length})
          </button>
        </div>

        {metrics.recentBills.length === 0 ? (
          <div className="p-4 text-center">
            <p className="text-[12px] text-[#3D4948]">
              No bills created for {activePeriodLabel}.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#BCC9C7]/60">
            {metrics.recentBills.map((bill) => (
              <button
                key={`${bill.invoiceNo}-${bill.dateKey}`}
                type="button"
                onClick={() => onViewBill(bill)}
                className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left active:bg-[#F0F5F3] cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-[#171D1C] truncate">
                    {bill.customerName?.trim() || 'Walk-in Customer'}
                  </div>
                  <div className="font-mono text-[11px] text-[#3D4948]">
                    {bill.invoiceNo} · {bill.billTier === 'doctor' ? 'Doctor Rate' : 'Retail'}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-[13px] font-semibold text-[#171D1C]">
                    {formatINR(bill.netRevenue, true)}
                  </div>
                  <span
                    className={`inline-block px-2 py-0.5 rounded-full text-[10.5px] font-semibold ${
                      bill.tenderChannel === 'khata'
                        ? 'bg-[#FEF3C7] text-[#78350F]'
                        : 'bg-[#DCFCE7] text-[#14532D]'
                    }`}
                  >
                    {bill.tenderChannel === 'khata'
                      ? 'Credit'
                      : bill.tenderChannel === 'upi'
                      ? 'UPI'
                      : 'Cash'}
                  </span>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>
        </div>
      )}

      {/* Quick Expense Bottom Sheet */}
      {expenseModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 md:backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handleSaveExpense}
            className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl border border-[#BCC9C7] shadow-2xl overflow-hidden"
          >
            <div className="w-10 h-1 rounded-full bg-slate-300 mx-auto mt-2.5 sm:hidden" />
            <div className="px-4 py-3 flex items-center justify-between border-b border-[#BCC9C7]/60">
              <span className="font-bold text-[15px] text-[#171D1C]">Add Shop Expense</span>
              <button
                type="button"
                onClick={() => setExpenseModalOpen(false)}
                className="min-h-[38px] min-w-[38px] rounded-xl bg-[#F0F5F3] text-[#3D4948] flex items-center justify-center cursor-pointer"
                aria-label="Close"
              >
                <span className="material-symbols-outlined text-[19px]">close</span>
              </button>
            </div>
            <div className="p-4 flex flex-col gap-3">
              <div>
                <label className="block text-[12px] font-bold text-[#3D4948] mb-1">
                  Expense Title
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={expTitle}
                  onChange={(e) => setExpTitle(e.target.value)}
                  placeholder="e.g. Electricity bill, tea, rent"
                  className="w-full h-11 px-3 rounded-xl border border-[#BCC9C7] text-[14px] focus:border-[#006763] focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[12px] font-bold text-[#3D4948] mb-1">
                    Amount (₹)
                  </label>
                  <input
                    type="number"
                    required
                    min="1"
                    step="0.01"
                    value={expAmount}
                    onChange={(e) => setExpAmount(e.target.value)}
                    placeholder="0"
                    className="w-full h-11 px-3 rounded-xl border border-[#BCC9C7] text-[14px] font-bold tabular-nums focus:border-[#006763] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-[#3D4948] mb-1">
                    Paid From
                  </label>
                  <select
                    value={expMode}
                    onChange={(e) => setExpMode(e.target.value as 'cash' | 'upi')}
                    className="w-full h-11 px-3 rounded-xl border border-[#BCC9C7] bg-white text-[13px] font-semibold focus:border-[#006763] focus:outline-none"
                  >
                    <option value="cash">Cash Drawer</option>
                    <option value="upi">Bank / UPI</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="p-4 pt-2 pb-safe flex items-center gap-2">
              <button
                type="button"
                onClick={() => setExpenseModalOpen(false)}
                className="flex-1 min-h-[46px] rounded-xl border border-[#BCC9C7] bg-white text-[#171D1C] text-[13.5px] font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="flex-1 min-h-[46px] rounded-xl bg-[#006763] text-white text-[13.5px] font-bold cursor-pointer"
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Opening Cash & Bank Bottom Sheet */}
      {balanceModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 md:backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handleSaveOpeningBalances}
            className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl border border-[#BCC9C7] shadow-2xl overflow-hidden"
          >
            <div className="w-10 h-1 rounded-full bg-slate-300 mx-auto mt-2.5 sm:hidden" />
            <div className="px-4 py-3 flex items-center justify-between border-b border-[#BCC9C7]/60">
              <span className="font-bold text-[15px] text-[#171D1C]">
                Opening Cash &amp; Bank
              </span>
              <button
                type="button"
                onClick={() => setBalanceModalOpen(false)}
                className="min-h-[38px] min-w-[38px] rounded-xl bg-[#F0F5F3] text-[#3D4948] flex items-center justify-center cursor-pointer"
                aria-label="Close"
              >
                <span className="material-symbols-outlined text-[19px]">close</span>
              </button>
            </div>
            <div className="p-4 grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[12px] font-bold text-[#3D4948] mb-1">
                  Opening Cash (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={draftOpeningCash}
                  onChange={(e) => setDraftOpeningCash(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-[#BCC9C7] text-[14px] font-bold tabular-nums focus:border-[#006763] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[12px] font-bold text-[#3D4948] mb-1">
                  Opening Bank (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={draftOpeningBank}
                  onChange={(e) => setDraftOpeningBank(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-[#BCC9C7] text-[14px] font-bold tabular-nums focus:border-[#006763] focus:outline-none"
                />
              </div>
            </div>
            <div className="p-4 pt-2 pb-safe flex items-center gap-2">
              <button
                type="button"
                onClick={() => setBalanceModalOpen(false)}
                className="flex-1 min-h-[46px] rounded-xl border border-[#BCC9C7] bg-white text-[#171D1C] text-[13.5px] font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="flex-1 min-h-[46px] rounded-xl bg-[#006763] text-white text-[13.5px] font-bold cursor-pointer"
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
