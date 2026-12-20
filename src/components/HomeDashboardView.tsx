import React, { useMemo, useState } from 'react';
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
import { DashboardAnalyticsChart } from './DashboardAnalyticsChart';
import { PRESET_COMBO_GROUPS } from '../utils/comboGroups';

export type { HomePeriodId };

interface HomeDashboardViewProps {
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
  onOpenCashTally?: () => void;
  onOpenRxScanner?: () => void;
  onOpenMonthlyAnalytics?: () => void;
  onOpenComboGroup?: (groupId: string) => void;
}

function getBillPaymentBadge(channel?: ShiftBillEntry['tenderChannel']) {
  if (channel === 'khata') {
    return {
      label: 'Credit',
      cls: 'bg-[#FEF3C7] text-[#78350F]',
    };
  }
  if (channel === 'upi') {
    return {
      label: 'UPI',
      cls: 'bg-[#DCFCE7] text-[#14532D]',
    };
  }
  return {
    label: 'Cash',
    cls: 'bg-[#DCFCE7] text-[#14532D]',
  };
}

export const HomeDashboardView: React.FC<HomeDashboardViewProps> = ({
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
  const creditPct =
    paymentTotal > 0
      ? Math.max(0, 100 - upiPct - cashPct)
      : 0;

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

  const displayStoreName = storeName.trim() || 'Gupta Medical Store';

  return (
    <div className="min-h-full bg-[#F6FAF9] text-[#171D1C]">
      <div className="max-w-[1440px] w-full mx-auto p-4 lg:p-6 flex flex-col gap-6">
        {/* Minimal Header + Period Switcher */}
        <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="font-['Ubuntu',sans-serif] text-[24px] leading-[30px] font-bold tracking-[-0.25px] text-[#171D1C]">
              {displayStoreName}
            </h1>
            <p className="text-[13px] leading-[20px] text-[#3D4948] mt-0.5 font-mono tabular-nums">
              {range.label}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div
              role="tablist"
              aria-label="Home summary period"
              className="inline-flex rounded-lg bg-[#F0F5F3] p-1 border border-[#BCC9C7]"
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
                    className={`px-3 py-1.5 rounded text-[12.5px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-white text-[#171D1C] shadow-xs'
                        : 'text-[#3D4948] hover:text-[#171D1C]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={onGoToSaleBilling}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#006763] text-white hover:bg-[#003734] transition-colors text-[15px] font-bold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                add
              </span>
              <span>New Bill</span>
            </button>
          </div>
        </section>

        {/* 3 Big 1-Tap Combo Group Buttons */}
        {onOpenComboGroup && (
          <section aria-label="Quick medicine groups" className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {PRESET_COMBO_GROUPS.map((grp) => (
              <button
                key={grp.id}
                type="button"
                onClick={() => onOpenComboGroup(grp.id)}
                className="bg-white border border-[#006763]/35 hover:border-[#006763] hover:bg-[#E6F3F1]/40 rounded-xl px-4 py-3.5 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-[12px] font-bold text-[#006763]">
                    {grp.shortLabel}
                  </div>
                  <div className="text-[15px] font-bold text-[#171D1C] truncate mt-0.5">
                    {grp.title}
                  </div>
                </div>
                <span className="material-symbols-outlined text-[22px] text-[#006763] shrink-0">
                  arrow_forward
                </span>
              </button>
            ))}
          </section>
        )}

        {/* 4 Essential Numbers ONLY: Sale, Profit, Galla Cash, Distributor Paid */}
        <section
          aria-label="Key summary"
          className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 items-stretch"
        >
          <button
            type="button"
            onClick={onOpenAllSales}
            className="bg-white border border-[#BCC9C7] rounded-xl p-5 flex flex-col justify-between gap-2 h-full text-left hover:border-[#006763] transition-colors cursor-pointer"
          >
            <span className="text-[14px] font-semibold text-[#3D4948]">
              {activePeriodLabel} Sales
            </span>
            <p className="font-['Ubuntu',sans-serif] text-[34px] leading-[40px] font-bold text-[#171D1C] tabular-nums">
              {formatINR(metrics.netSaleAmount, false)}
            </p>
            <span className="text-[12.5px] text-[#3D4948] tabular-nums">
              {metrics.salesBillsCount} bills
            </span>
          </button>

          <button
            type="button"
            onClick={() =>
              onOpenMonthlyAnalytics ? onOpenMonthlyAnalytics() : onNavigateTab('reports')
            }
            className="bg-white border border-[#BCC9C7] rounded-xl p-5 flex flex-col justify-between gap-2 h-full text-left hover:border-[#15803D] transition-colors cursor-pointer"
          >
            <span className="text-[14px] font-semibold text-[#3D4948]">
              {activePeriodLabel} Profit
            </span>
            <p className={`font-['Ubuntu',sans-serif] text-[34px] leading-[40px] font-bold tabular-nums ${
              metrics.netProfitValue >= 0 ? 'text-[#15803D]' : 'text-[#BA1A1A]'
            }`}>
              {formatINR(metrics.netProfitValue, false)}
            </p>
            <span className="text-[12.5px] text-[#3D4948] tabular-nums">
              {metrics.profitMarginPct}% margin
            </span>
          </button>

          <div className="bg-[#ECFDF5] border border-[#86EFAC] rounded-xl p-5 flex flex-col justify-between gap-2 h-full">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[14px] font-bold text-[#003734]">
                Cash in Drawer
              </span>
              {onOpenCashTally && (
                <button
                  type="button"
                  onClick={onOpenCashTally}
                  className="text-[12px] font-bold text-[#006763] hover:underline cursor-pointer"
                >
                  Count Notes
                </button>
              )}
            </div>
            <p className="font-['Ubuntu',sans-serif] text-[34px] leading-[40px] font-bold text-[#003734] tabular-nums">
              {formatINR(metrics.cashBalance, false)}
            </p>
            <span className="text-[12.5px] text-[#14532D] tabular-nums">
              Available cash
            </span>
          </div>

          <button
            type="button"
            onClick={onOpenStockPayables}
            className="bg-white border border-[#BCC9C7] rounded-xl p-5 flex flex-col justify-between gap-2 h-full text-left hover:border-[#C2410C] transition-colors cursor-pointer"
          >
            <span className="text-[14px] font-semibold text-[#3D4948]">
              Paid to Distributor
            </span>
            <p className="font-['Ubuntu',sans-serif] text-[34px] leading-[40px] font-bold text-[#171D1C] tabular-nums">
              {formatINR(metrics.totalCashOutPeriod, false)}
            </p>
            <span className="text-[12.5px] text-[#3D4948] tabular-nums">
              Due: {formatINR(metrics.overallPay, false)}
            </span>
          </button>
        </section>

        {/* Simple Action Row */}
        <section aria-label="Quick actions" className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={() => setExpenseModalOpen(true)}
            className="bg-white border border-[#BCC9C7] rounded-xl px-4 py-3 text-[14px] font-bold text-[#171D1C] hover:border-[#006763] flex items-center justify-center gap-2 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[19px] text-[#C2410C]">receipt</span>
            Add Expense
          </button>
          <button
            type="button"
            onClick={onOpenCustomerKhata}
            className="bg-white border border-[#BCC9C7] rounded-xl px-4 py-3 text-[14px] font-bold text-[#171D1C] hover:border-[#006763] flex items-center justify-center gap-2 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[19px] text-[#15803D]">payments</span>
            Credit Ledger
          </button>
          <button
            type="button"
            onClick={onOpenAddPurchase}
            className="bg-white border border-[#BCC9C7] rounded-xl px-4 py-3 text-[14px] font-bold text-[#171D1C] hover:border-[#006763] flex items-center justify-center gap-2 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[19px] text-[#37608F]">local_shipping</span>
            Add Purchase
          </button>
          <button
            type="button"
            onClick={() => setShowMore((v) => !v)}
            className={`rounded-xl px-4 py-3 text-[14px] font-bold border flex items-center justify-center gap-2 cursor-pointer transition-colors ${
              showMore
                ? 'bg-[#0b2e4e] text-white border-[#0b2e4e]'
                : 'bg-[#F0F5F3] text-[#0b2e4e] border-[#8fb2c9] hover:bg-[#e1ecef]'
            }`}
          >
            <span className="material-symbols-outlined text-[19px]">
              {showMore ? 'expand_less' : 'apps'}
            </span>
            {showMore ? 'Show Less' : 'More (Graphs)'}
          </button>
        </section>

        {/* Collapsible Advanced / Detailed Dashboard */}
        {showMore && (
          <div className="flex flex-col gap-6">
        {/* Extra quick tools inside More */}
        <section className="flex flex-wrap items-center gap-2">
          {onOpenRxScanner && (
            <button
              type="button"
              onClick={onOpenRxScanner}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#E6F3F1] text-[#003734] border border-[#006763]/35 hover:bg-[#D5ECE8] text-[13px] font-bold cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]">document_scanner</span>
              Scan Prescription
            </button>
          )}
          <button
            type="button"
            onClick={onOpenH1Register}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white text-[#171D1C] border border-[#BCC9C7] hover:bg-[#F0F5F3] text-[13px] font-semibold cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">fact_check</span>
            Schedule H1 ({h1Records.length})
          </button>
          {onOpenMonthlyAnalytics && (
            <button
              type="button"
              onClick={onOpenMonthlyAnalytics}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white text-[#006763] border border-[#006763]/40 hover:bg-[#E6F3F1] text-[13px] font-semibold cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]">trending_up</span>
              Monthly Profit & Graphs
            </button>
          )}
          <div className="px-3 py-2 rounded-lg bg-white border border-[#BCC9C7] text-[12.5px] font-mono tabular-nums text-[#3D4948]">
            Purchased: <strong>{formatINR(metrics.netPurchasedAmount, false)}</strong> ({metrics.purchaseBillsCount} bills)
          </div>
        </section>

        {/* Secondary Financial Strip: Cash Register, Bank & UPI, Customer Credit, Stock Value */}
        <section aria-label="Cash, bank, credit and stock balances" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="bg-[#ECFDF5] border border-[#86EFAC] rounded-xl px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <span className="w-9 h-9 rounded-lg bg-[#006763] text-white flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                  account_balance_wallet
                </span>
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[12px] font-bold text-[#003734] truncate">
                  Cash in Drawer
                </p>
                <p className="text-[11.5px] text-[#14532D] truncate tabular-nums mt-0.5">
                  +{formatINR(openingCash + metrics.allCashSales + metrics.allCashPaymentsReceived + metrics.allCashIn, false)}{' '}
                  − {formatINR(metrics.allCashRefunds + metrics.allCashOut, false)} out
                </p>
              </div>
            </div>
            <div className="flex flex-col items-end shrink-0 text-right">
              <p className="font-['Ubuntu',sans-serif] text-[22px] font-bold text-[#003734] tabular-nums leading-tight">
                {formatINR(metrics.cashBalance, false)}
              </p>
              <div className="flex items-center gap-2 mt-0.5">
                {onOpenCashTally && (
                  <button
                    type="button"
                    onClick={onOpenCashTally}
                    className="text-[11px] font-semibold text-[#006763] hover:underline cursor-pointer whitespace-nowrap"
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
                  className="text-[11px] font-semibold text-[#14532D] hover:underline cursor-pointer whitespace-nowrap"
                >
                  Edit Opening
                </button>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigateTab('reports')}
            className="bg-white border border-[#BCC9C7] rounded-xl px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:border-[#006763] transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <span className="w-9 h-9 rounded-lg bg-[#E6F3F1] text-[#003734] flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                  account_balance
                </span>
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[12px] font-semibold text-[#3D4948] truncate">
                  Bank & UPI
                </p>
                <p className="text-[12px] text-[#3D4948] truncate tabular-nums mt-0.5">
                  Opening {formatINR(openingBank, false)} · +{formatINR(metrics.upiSalesPeriod, false)}{' '}
                  {activePeriodLabel}
                </p>
              </div>
            </div>
            <p className="font-['Ubuntu',sans-serif] text-[20px] font-bold text-[#171D1C] tabular-nums shrink-0">
              {formatINR(metrics.bankBalance, false)}
            </p>
          </button>

          <button
            type="button"
            onClick={onOpenCustomerKhata}
            className="bg-white border border-[#BCC9C7] rounded-xl px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:border-[#006763] transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <span className="w-9 h-9 rounded-lg bg-[#FFEDE7] text-[#581E00] flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                  book
                </span>
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[12px] font-semibold text-[#3D4948] truncate">
                  Customer Credit
                </p>
                <p className="text-[12px] text-[#3D4948] truncate tabular-nums mt-0.5">
                  {metrics.receivingCustomersCount} pending accounts
                </p>
              </div>
            </div>
            <p className="font-['Ubuntu',sans-serif] text-[20px] font-bold text-[#171D1C] tabular-nums shrink-0">
              {formatINR(metrics.overallReceive, false)}
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('medicine-and-stock')}
            className="bg-white border border-[#BCC9C7] rounded-xl px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:border-[#006763] transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <span className="w-9 h-9 rounded-lg bg-[#E6F3F1] text-[#003734] flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                  inventory_2
                </span>
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[12px] font-semibold text-[#3D4948] truncate">
                  Stock Value
                </p>
                <p className="text-[12px] text-[#3D4948] truncate tabular-nums mt-0.5">
                  {metrics.activeSkusCount} items · MRP {formatINR(metrics.stocksMrpValue, false)}
                </p>
              </div>
            </div>
            <p className="font-['Ubuntu',sans-serif] text-[20px] font-bold text-[#171D1C] tabular-nums shrink-0">
              {formatINR(metrics.stocksCostValue, false)}
            </p>
          </button>
        </section>

        {/* Interactive Multi-Range Analytics Graph (7D / 30D / 6M / 1Y) */}
        <section
          aria-label="Sales, profit, purchase and distributor outflow analytics"
          className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch"
        >
          <div className="lg:col-span-8">
            <DashboardAnalyticsChart
              analyticsSeries={metrics.analyticsSeries}
              onOpenMonthlyAnalytics={onOpenMonthlyAnalytics}
            />
          </div>

          <article className="lg:col-span-4 bg-white border border-[#BCC9C7] rounded-xl p-5 flex flex-col justify-between gap-4">
            <header className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-[15px] font-semibold text-[#171D1C]">Payment Split</h3>
                <p className="text-[12px] text-[#3D4948]">
                  Cash, UPI & credit in {activePeriodLabel}
                </p>
              </div>
              <span className="text-[12px] font-semibold text-[#006763] tabular-nums whitespace-nowrap">
                GST {formatINR(metrics.periodGstTotal, false)}
              </span>
            </header>

            <div className="flex flex-col gap-3.5">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-semibold text-[#171D1C]">Online / UPI</span>
                  <span className="text-[#171D1C] tabular-nums">
                    {formatINR(metrics.upiSalesPeriod, false)} ({upiPct}%)
                  </span>
                </div>
                <svg
                  viewBox="0 0 100 8"
                  preserveAspectRatio="none"
                  className="w-full h-2 rounded-full overflow-hidden"
                  aria-hidden="true"
                >
                  <rect width="100" height="8" rx="4" fill="#F0F5F3" />
                  {upiPct > 0 && <rect width={upiPct} height="8" rx="4" fill="#006763" />}
                </svg>
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-semibold text-[#171D1C]">Cash</span>
                  <span className="text-[#171D1C] tabular-nums">
                    {formatINR(metrics.cashSalesPeriod, false)} ({cashPct}%)
                  </span>
                </div>
                <svg
                  viewBox="0 0 100 8"
                  preserveAspectRatio="none"
                  className="w-full h-2 rounded-full overflow-hidden"
                  aria-hidden="true"
                >
                  <rect width="100" height="8" rx="4" fill="#F0F5F3" />
                  {cashPct > 0 && <rect width={cashPct} height="8" rx="4" fill="#37608F" />}
                </svg>
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-semibold text-[#171D1C]">Credit</span>
                  <span className="text-[#171D1C] tabular-nums">
                    {formatINR(metrics.khataSalesPeriod, false)} ({creditPct}%)
                  </span>
                </div>
                <svg
                  viewBox="0 0 100 8"
                  preserveAspectRatio="none"
                  className="w-full h-2 rounded-full overflow-hidden"
                  aria-hidden="true"
                >
                  <rect width="100" height="8" rx="4" fill="#F0F5F3" />
                  {creditPct > 0 && <rect width={creditPct} height="8" rx="4" fill="#914724" />}
                </svg>
              </div>
            </div>

            <div className="pt-3 border-t border-[#BCC9C7]/60 text-[12px] text-[#3D4948] flex items-center justify-between gap-2 tabular-nums">
              <span>Today Summary</span>
              <span className="font-semibold text-[#171D1C]">
                Sale {formatINR(metrics.todaySnapshot.salesAmount, false)} · Profit{' '}
                {formatINR(metrics.todaySnapshot.profitAmount, false)}
              </span>
            </div>
          </article>
        </section>

        {/* Operational Attention Cards */}
        <section aria-label="Operational alerts" className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
          <article className="bg-white border border-[#BCC9C7] rounded-xl p-5 flex flex-col justify-between gap-4 h-full">
            <header className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[15px] font-semibold text-[#171D1C]">
                  Expiry & Low Stock
                </h3>
                <p className="text-[12px] text-[#3D4948]">
                  Expiring within 90 days & low stock items
                </p>
              </div>
              <span
                role="status"
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[12px] font-semibold shrink-0 whitespace-nowrap tabular-nums ${
                  metrics.nearExpiryCount > 0
                    ? 'bg-[#FEF3C7] text-[#78350F] border border-[#FCD34D]'
                    : 'bg-[#DCFCE7] text-[#15803D] border border-[#86EFAC]'
                }`}
              >
                {metrics.nearExpiryCount} batches
              </span>
            </header>

            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 rounded-lg bg-[#F0F5F3]">
                <p className="text-[12px] text-[#3D4948]">Near Expiry (90d)</p>
                <p className="font-['Ubuntu',sans-serif] text-[20px] font-bold text-[#171D1C] tabular-nums mt-0.5">
                  {formatINR(metrics.nearExpiryPtrValue, false)}
                </p>
              </div>
              <div className="p-3 rounded-lg bg-[#F0F5F3]">
                <p className="text-[12px] text-[#3D4948]">Low Stock</p>
                <p className="font-['Ubuntu',sans-serif] text-[20px] font-bold text-[#171D1C] tabular-nums mt-0.5">
                  {metrics.lowStockSkusCount} items
                </p>
              </div>
            </div>

            <footer className="pt-3 border-t border-[#BCC9C7] flex items-center justify-between gap-2">
              <span className="text-[12px] text-[#3D4948]">
                Check stock or return to distributor
              </span>
              <button
                type="button"
                onClick={onOpenExpiryWatch}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F0F5F3] text-[#171D1C] hover:bg-[#EAEFED] text-[12px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                View Stock
              </button>
            </footer>
          </article>

          <article className="bg-white border border-[#BCC9C7] rounded-xl p-5 flex flex-col justify-between gap-4 h-full">
            <header className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[15px] font-semibold text-[#171D1C]">Distributor Payables</h3>
                <p className="text-[12px] text-[#3D4948]">
                  Pending distributor bills
                </p>
              </div>
              <span
                role="status"
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[12px] font-semibold shrink-0 whitespace-nowrap tabular-nums ${
                  metrics.pendingStockistBillsCount > 0 || metrics.overallPay > 0.01
                    ? 'bg-[#FFDAD6] text-[#93000A] border border-[#F5B7B1]'
                    : 'bg-[#DCFCE7] text-[#15803D] border border-[#86EFAC]'
                }`}
              >
                {metrics.pendingStockistBillsCount} pending
              </span>
            </header>

            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 rounded-lg bg-[#F0F5F3]">
                <p className="text-[12px] text-[#3D4948]">Total Payable</p>
                <p className="font-['Ubuntu',sans-serif] text-[20px] font-bold text-[#171D1C] tabular-nums mt-0.5">
                  {formatINR(metrics.overallPay, false)}
                </p>
              </div>
              <div className="p-3 rounded-lg bg-[#F0F5F3] min-w-0">
                <p className="text-[12px] text-[#3D4948]">Top Distributor</p>
                <p className="text-[15px] font-semibold text-[#171D1C] mt-0.5 truncate">
                  {metrics.topPendingDistributorName ?? 'All clear'}
                </p>
              </div>
            </div>

            <footer className="pt-3 border-t border-[#BCC9C7] flex items-center justify-between gap-2">
              <span className="text-[12px] text-[#3D4948]">
                Record payment or debit note
              </span>
              <button
                type="button"
                onClick={onOpenStockPayables}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F0F5F3] text-[#171D1C] hover:bg-[#EAEFED] text-[12px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Open Ledger
              </button>
            </footer>
          </article>
        </section>


        {/* Prescription Refill Reminders & Top Selling Medicines */}
        <section
          aria-label="Refill reminders and top medicines"
          className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch"
        >
          <article className="bg-white border border-[#BCC9C7] rounded-xl p-5 flex flex-col gap-3">
            <header className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-[15px] font-semibold text-[#171D1C]">
                  Refill Reminders
                </h3>
                <p className="text-[12px] text-[#3D4948]">
                  Regular customers due for monthly medicines
                </p>
              </div>
              <span
                className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[12px] font-semibold whitespace-nowrap tabular-nums ${
                  metrics.refillReminders.length > 0
                    ? 'bg-[#FFDAD6] text-[#93000A] border border-[#F5B7B1]'
                    : 'bg-[#DCFCE7] text-[#15803D] border border-[#86EFAC]'
                }`}
              >
                {metrics.refillReminders.length} due
              </span>
            </header>

            {metrics.refillReminders.length === 0 ? (
              <div className="py-6 border-t border-[#BCC9C7]/60 flex flex-col items-center justify-center text-center gap-2">
                <p className="text-[13px] font-semibold text-[#171D1C]">
                  No refill reminders right now
                </p>
                <p className="text-[12px] text-[#3D4948] max-w-xs">
                  Add customer phone numbers to get monthly reminders here.
                </p>
                <button
                  type="button"
                  onClick={onOpenCustomerKhata}
                  className="mt-1 px-3 py-1.5 rounded-lg bg-[#F0F5F3] hover:bg-[#EAEFED] text-[#171D1C] text-[12px] font-semibold cursor-pointer"
                >
                  Open Credit Ledger
                </button>
              </div>
            ) : (
              <div className="divide-y divide-[#BCC9C7]/60">
                {metrics.refillReminders.map((rem) => {
                  const message = encodeURIComponent(
                    `Hello ${rem.customerName}, reminder from ${displayStoreName} for your monthly medicine refill.`
                  );
                  const waHref = rem.phoneDigits
                    ? `https://wa.me/91${rem.phoneDigits}?text=${message}`
                    : '';

                  return (
                    <div
                      key={rem.customerId}
                      className="py-2.5 first:pt-1 last:pb-0 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-[13px] font-semibold text-[#171D1C] truncate">
                          {rem.customerName}
                        </p>
                        <p className="text-[12px] text-[#3D4948] truncate">{rem.summaryText}</p>
                      </div>
                      {waHref ? (
                        <a
                          href={waHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#DCFCE7] text-[#14532D] text-[12px] font-semibold shrink-0 hover:bg-[#15803D] hover:text-white transition-colors whitespace-nowrap"
                        >
                          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                            chat
                          </span>
                          <span>WhatsApp</span>
                        </a>
                      ) : (
                        <button
                          type="button"
                          onClick={onOpenCustomerKhata}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F0F5F3] text-[#3D4948] text-[12px] font-semibold shrink-0 hover:bg-[#EAEFED] cursor-pointer whitespace-nowrap"
                        >
                          Add Phone
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </article>

          <article className="bg-white border border-[#BCC9C7] rounded-xl p-5 flex flex-col gap-3">
            <header className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-[15px] font-semibold text-[#171D1C]">
                  Top Selling ({activePeriodLabel})
                </h3>
                <p className="text-[12px] text-[#3D4948]">By strips sold</p>
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab('medicine-and-stock')}
                className="text-[12px] font-semibold text-[#006763] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                View Stock
              </button>
            </header>

            {metrics.topMedicines.length === 0 ? (
              <div className="py-6 border-t border-[#BCC9C7]/60 flex flex-col items-center justify-center text-center gap-2">
                <p className="text-[13px] font-semibold text-[#171D1C]">
                  No sales in {activePeriodLabel} yet
                </p>
                <p className="text-[12px] text-[#3D4948] max-w-xs">
                  Your top-selling medicines will show up here once you make bills.
                </p>
                <button
                  type="button"
                  onClick={onGoToSaleBilling}
                  className="mt-1 px-3 py-1.5 rounded-lg bg-[#006763] hover:bg-[#003734] text-white text-[12px] font-semibold cursor-pointer"
                >
                  New Bill
                </button>
              </div>
            ) : (
              <div className="divide-y divide-[#BCC9C7]/60">
                {metrics.topMedicines.map((med) => (
                  <div
                    key={med.medicineId}
                    className="py-2.5 first:pt-1 last:pb-0 flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold text-[#171D1C] truncate">
                        {med.name}
                      </p>
                      <p className="text-[12px] text-[#3D4948] truncate">{med.subtitle}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-[13px] font-semibold text-[#171D1C] tabular-nums">
                        {med.stripsSold} str · {formatINR(med.salesValue, false)}
                      </p>
                      <p
                        className={`text-[12px] tabular-nums ${
                          med.isCriticalStock
                            ? 'text-[#BA1A1A]'
                            : med.isLowStock
                            ? 'text-[#B45309]'
                            : 'text-[#15803D]'
                        }`}
                      >
                        {med.stockStripsLeft} left
                        {med.isCriticalStock ? ' (Order)' : ''}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </article>
        </section>

        {/* Recent Bills Table */}
        <section className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-4">
            <h3 className="font-['Ubuntu',sans-serif] text-[20px] font-bold text-[#171D1C]">
              Recent Bills
            </h3>
            <button
              type="button"
              onClick={onOpenAllSales}
              className="text-[12px] font-semibold text-[#006763] hover:underline whitespace-nowrap cursor-pointer tabular-nums"
            >
              View all {sales.length} bills
            </button>
          </div>

          <div className="bg-white border border-[#BCC9C7] rounded-xl overflow-x-auto">
            {metrics.recentBills.length === 0 ? (
              <div className="p-8 text-center flex flex-col items-center justify-center gap-2">
                <p className="text-[14px] font-semibold text-[#171D1C]">
                  No bills in {activePeriodLabel} yet
                </p>
                <p className="text-[12px] text-[#3D4948]">
                  Create a new bill or browse past sales.
                </p>
                <div className="flex items-center gap-2 mt-2">
                  <button
                    type="button"
                    onClick={onGoToSaleBilling}
                    className="px-3.5 py-2 rounded-lg bg-[#006763] text-white text-[12px] font-semibold cursor-pointer"
                  >
                    New Bill
                  </button>
                  {sales.length > 0 && (
                    <button
                      type="button"
                      onClick={onOpenAllSales}
                      className="px-3.5 py-2 rounded-lg border border-[#BCC9C7] bg-white text-[#171D1C] text-[12px] font-semibold cursor-pointer"
                    >
                      All Bills ({sales.length})
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <table className="w-full text-left border-collapse min-w-[600px]">
                <thead className="bg-[#F0F5F3] border-b border-[#BCC9C7]">
                  <tr>
                    <th scope="col" className="px-4 py-3 text-[12px] font-semibold text-[#3D4948]">
                      Bill No
                    </th>
                    <th scope="col" className="px-4 py-3 text-[12px] font-semibold text-[#3D4948]">
                      Customer
                    </th>
                    <th scope="col" className="px-4 py-3 text-[12px] font-semibold text-[#3D4948]">
                      Rate
                    </th>
                    <th scope="col" className="px-4 py-3 text-[12px] font-semibold text-[#3D4948]">
                      Payment
                    </th>
                    <th
                      scope="col"
                      className="px-4 py-3 text-right text-[12px] font-semibold text-[#3D4948]"
                    >
                      Amount
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#BCC9C7]/60">
                  {metrics.recentBills.map((bill) => {
                    const badge = getBillPaymentBadge(bill.tenderChannel);
                    const isDoctorTier = bill.billTier === 'doctor';
                    return (
                      <tr
                        key={`${bill.invoiceNo}-${bill.dateKey}`}
                        onClick={() => onViewBill(bill)}
                        className="hover:bg-[#F0F5F3]/60 transition-colors cursor-pointer"
                      >
                        <td className="px-4 py-3">
                          <span className="font-mono text-[13px] font-medium text-[#171D1C] tabular-nums">
                            {bill.invoiceNo}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span className="text-[13px] font-semibold text-[#171D1C]">
                            {bill.customerName?.trim() || 'Walk-in Customer'}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`text-[12px] ${
                              isDoctorTier
                                ? 'text-[#37608F] font-semibold'
                                : 'text-[#3D4948]'
                            }`}
                          >
                            {isDoctorTier ? 'Doctor Rate' : 'Retail'}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            role="status"
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[12px] font-semibold whitespace-nowrap ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <span className="text-[13px] font-semibold text-[#171D1C] tabular-nums">
                            {formatINR(bill.netRevenue, true)}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </section>
          </div>
        )}
      </div>

      {/* Record Expense Modal */}
      {expenseModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveExpense}
            className="w-full max-w-md bg-white rounded-xl border border-[#BCC9C7] shadow-2xl overflow-hidden"
          >
            <div className="px-4 py-3 bg-[#006763] text-white flex items-center justify-between">
              <span className="font-['Ubuntu',sans-serif] font-bold text-[15px]">
                Add Shop Expense
              </span>
              <button
                type="button"
                onClick={() => setExpenseModalOpen(false)}
                aria-label="Close"
                className="w-8 h-8 rounded-lg hover:bg-white/15 flex items-center justify-center cursor-pointer"
              >
                <span className="material-symbols-outlined text-[19px]">close</span>
              </button>
            </div>
            <div className="p-4 flex flex-col gap-3">
              <div>
                <label className="block text-[12px] font-semibold text-[#3D4948] mb-1">
                  Expense Name
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={expTitle}
                  onChange={(e) => setExpTitle(e.target.value)}
                  placeholder="e.g. Electricity bill, tea, rent"
                  className="w-full h-10 px-3 rounded-lg border border-[#BCC9C7] text-[13.5px] focus:border-[#006763] focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[12px] font-semibold text-[#3D4948] mb-1">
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
                    className="w-full h-10 px-3 rounded-lg border border-[#BCC9C7] font-mono text-[14px] font-bold tabular-nums focus:border-[#006763] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#3D4948] mb-1">
                    Paid From
                  </label>
                  <select
                    value={expMode}
                    onChange={(e) => setExpMode(e.target.value as 'cash' | 'upi')}
                    className="w-full h-10 px-2.5 rounded-lg border border-[#BCC9C7] bg-white text-[13px] font-semibold focus:border-[#006763] focus:outline-none"
                  >
                    <option value="cash">Cash Drawer</option>
                    <option value="upi">Bank / UPI</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="px-4 py-3 bg-[#F0F5F3] border-t border-[#BCC9C7] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setExpenseModalOpen(false)}
                className="min-h-[38px] px-4 rounded-lg border border-[#BCC9C7] bg-white text-[#171D1C] text-[12.5px] font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[38px] px-4 rounded-lg bg-[#006763] hover:bg-[#003734] text-white text-[12.5px] font-semibold cursor-pointer"
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Opening Cash & Bank Balance Modal */}
      {balanceModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveOpeningBalances}
            className="w-full max-w-md bg-white rounded-xl border border-[#BCC9C7] shadow-2xl overflow-hidden"
          >
            <div className="px-4 py-3 bg-[#006763] text-white flex items-center justify-between">
              <span className="font-['Ubuntu',sans-serif] font-bold text-[15px]">
                Opening Cash & Bank
              </span>
              <button
                type="button"
                onClick={() => setBalanceModalOpen(false)}
                aria-label="Close"
                className="w-8 h-8 rounded-lg hover:bg-white/15 flex items-center justify-center cursor-pointer"
              >
                <span className="material-symbols-outlined text-[19px]">close</span>
              </button>
            </div>
            <div className="p-4 grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[12px] font-semibold text-[#3D4948] mb-1">
                  Opening Cash (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={draftOpeningCash}
                  onChange={(e) => setDraftOpeningCash(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-[#BCC9C7] font-mono text-[13px] font-bold tabular-nums focus:border-[#006763] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-[#3D4948] mb-1">
                  Opening Bank (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={draftOpeningBank}
                  onChange={(e) => setDraftOpeningBank(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-[#BCC9C7] font-mono text-[13px] font-bold tabular-nums focus:border-[#006763] focus:outline-none"
                />
              </div>
            </div>
            <div className="px-4 py-3 bg-[#F0F5F3] border-t border-[#BCC9C7] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setBalanceModalOpen(false)}
                className="min-h-[38px] px-4 rounded-lg border border-[#BCC9C7] bg-white text-[#171D1C] text-[12.5px] font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[38px] px-4 rounded-lg bg-[#006763] hover:bg-[#003734] text-white text-[12.5px] font-semibold cursor-pointer"
              >
                Update
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
