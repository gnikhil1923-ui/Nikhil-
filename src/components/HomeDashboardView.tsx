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
}) => {
  const [period, setPeriod] = useState<HomePeriodId>('today');
  const [selectedTrendIso, setSelectedTrendIso] = useState<string | null>(null);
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

  const activeTrendDay =
    metrics.trend7Days.find((d) => d.dateIso === selectedTrendIso) ??
    metrics.trend7Days[metrics.trend7Days.length - 1];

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
        {/* Welcome & Period Filter */}
        <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="font-['Ubuntu',sans-serif] text-[24px] leading-[30px] font-bold tracking-[-0.25px] text-[#171D1C]">
              Store Overview
            </h1>
            <p className="text-[13px] leading-[20px] text-[#3D4948] mt-0.5">
              Live sales, cash register, and inventory health for {displayStoreName} ·{' '}
              <span className="font-mono text-[12px] tabular-nums">{range.label}</span>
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
                    className={`px-3 py-1 rounded text-[12px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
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
              onClick={() => setExpenseModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white text-[#171D1C] border border-[#BCC9C7] hover:bg-[#F0F5F3] transition-colors text-[13px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                receipt
              </span>
              <span>Record Expense</span>
            </button>

            {onOpenRxScanner && (
              <button
                type="button"
                onClick={onOpenRxScanner}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#E6F3F1] text-[#003734] border border-[#006763]/35 hover:bg-[#D5ECE8] transition-colors text-[13px] font-bold whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  document_scanner
                </span>
                <span>Scan Rx (AI)</span>
              </button>
            )}

            <button
              type="button"
              onClick={onGoToSaleBilling}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#006763] text-white hover:bg-[#003734] transition-colors text-[13px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                add
              </span>
              <span>New Sale Bill</span>
            </button>
          </div>
        </section>

        {/* Quick Actions Strip */}
        <section aria-label="Quick actions" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={onGoToSaleBilling}
            className="bg-white border border-[#BCC9C7] rounded-xl p-3.5 flex items-center gap-3 text-left hover:border-[#006763] hover:bg-[#E6F3F1]/35 transition-colors cursor-pointer"
          >
            <span className="w-9 h-9 rounded-lg bg-[#E6F3F1] text-[#003734] flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                point_of_sale
              </span>
            </span>
            <div className="min-w-0">
              <p className="text-[13px] font-semibold text-[#171D1C] leading-[18px]">New POS Bill</p>
              <p className="text-[12px] text-[#3D4948] truncate">Retail or clinic tier</p>
            </div>
          </button>

          <button
            type="button"
            onClick={onOpenAddPurchase}
            className="bg-white border border-[#BCC9C7] rounded-xl p-3.5 flex items-center gap-3 text-left hover:border-[#006763] hover:bg-[#E6F3F1]/35 transition-colors cursor-pointer"
          >
            <span className="w-9 h-9 rounded-lg bg-[#EAF1FF] text-[#00325A] flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                local_shipping
              </span>
            </span>
            <div className="min-w-0">
              <p className="text-[13px] font-semibold text-[#171D1C] leading-[18px]">
                Add Purchase Bill
              </p>
              <p className="text-[12px] text-[#3D4948] truncate">Stockist invoice &amp; scheme</p>
            </div>
          </button>

          <button
            type="button"
            onClick={onOpenCustomerKhata}
            className="bg-white border border-[#BCC9C7] rounded-xl p-3.5 flex items-center gap-3 text-left hover:border-[#006763] hover:bg-[#E6F3F1]/35 transition-colors cursor-pointer"
          >
            <span className="w-9 h-9 rounded-lg bg-[#DCFCE7] text-[#14532D] flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                payments
              </span>
            </span>
            <div className="min-w-0">
              <p className="text-[13px] font-semibold text-[#171D1C] leading-[18px]">
                Receive Credit
              </p>
              <p className="text-[12px] text-[#3D4948] truncate">Settle customer dues</p>
            </div>
          </button>

          <button
            type="button"
            onClick={onOpenH1Register}
            className="bg-white border border-[#BCC9C7] rounded-xl p-3.5 flex items-center gap-3 text-left hover:border-[#006763] hover:bg-[#E6F3F1]/35 transition-colors cursor-pointer"
          >
            <span className="w-9 h-9 rounded-lg bg-[#FEF3C7] text-[#78350F] flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                fact_check
              </span>
            </span>
            <div className="min-w-0">
              <p className="text-[13px] font-semibold text-[#171D1C] leading-[18px]">
                Schedule H1 Log
              </p>
              <p className="text-[12px] text-[#3D4948] truncate tabular-nums">
                {metrics.h1TodayCount > 0
                  ? `${metrics.h1TodayCount} ${
                      metrics.h1TodayCount === 1 ? 'entry' : 'entries'
                    } logged today`
                  : `${h1Records.length} statutory ${
                      h1Records.length === 1 ? 'entry' : 'entries'
                    }`}
              </p>
            </div>
          </button>
        </section>

        {/* 4 Primary KPI Metric Cards: Sales, Purchase, Profit, Stock Value */}
        <section
          aria-label="Key store metrics"
          className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 items-stretch"
        >
          <button
            type="button"
            onClick={onOpenAllSales}
            className="bg-white border border-[#BCC9C7] rounded-xl p-5 flex flex-col justify-between gap-3 h-full text-left hover:border-[#006763] transition-colors cursor-pointer"
          >
            <header className="flex items-center justify-between gap-2 w-full">
              <h2 className="text-[12px] font-semibold text-[#3D4948] tracking-[0.2px]">
                Sales Amount
              </h2>
              <span className="material-symbols-outlined text-[20px] text-[#006763]" aria-hidden="true">
                payments
              </span>
            </header>
            <div className="w-full">
              <p className="font-['Ubuntu',sans-serif] text-[30px] sm:text-[34px] leading-[40px] tracking-[-0.5px] font-bold text-[#171D1C] tabular-nums">
                {formatINR(metrics.netSaleAmount, false)}
              </p>
              <p className="text-[12px] text-[#3D4948] mt-1 truncate tabular-nums">
                {metrics.salesBillsCount} {metrics.salesBillsCount === 1 ? 'bill' : 'bills'} · Cash{' '}
                {formatINR(metrics.cashSalesPeriod, false)} · UPI{' '}
                {formatINR(metrics.upiSalesPeriod, false)}
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('purchased')}
            className="bg-white border border-[#BCC9C7] rounded-xl p-5 flex flex-col justify-between gap-3 h-full text-left hover:border-[#006763] transition-colors cursor-pointer"
          >
            <header className="flex items-center justify-between gap-2 w-full">
              <h2 className="text-[12px] font-semibold text-[#3D4948] tracking-[0.2px]">
                Purchase Amount
              </h2>
              <span className="material-symbols-outlined text-[20px] text-[#37608F]" aria-hidden="true">
                local_shipping
              </span>
            </header>
            <div className="w-full">
              <p className="font-['Ubuntu',sans-serif] text-[30px] sm:text-[34px] leading-[40px] tracking-[-0.5px] font-bold text-[#171D1C] tabular-nums">
                {formatINR(metrics.netPurchasedAmount, false)}
              </p>
              <p className="text-[12px] text-[#3D4948] mt-1 truncate tabular-nums">
                {metrics.purchaseBillsCount}{' '}
                {metrics.purchaseBillsCount === 1 ? 'distributor invoice' : 'distributor invoices'}{' '}
                ·{' '}
                {metrics.debitNotesPeriod > 0
                  ? `DN -${formatINR(metrics.debitNotesPeriod, false)}`
                  : 'Incl. GST'}
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('reports')}
            className="bg-white border border-[#BCC9C7] rounded-xl p-5 flex flex-col justify-between gap-3 h-full text-left hover:border-[#006763] transition-colors cursor-pointer"
          >
            <header className="flex items-center justify-between gap-2 w-full">
              <h2 className="text-[12px] font-semibold text-[#3D4948] tracking-[0.2px]">
                Profit Amount
              </h2>
              <span
                className={`material-symbols-outlined text-[20px] ${
                  metrics.netProfitValue >= 0 ? 'text-[#15803D]' : 'text-[#BA1A1A]'
                }`}
                aria-hidden="true"
              >
                trending_up
              </span>
            </header>
            <div className="w-full">
              <p className="font-['Ubuntu',sans-serif] text-[30px] sm:text-[34px] leading-[40px] tracking-[-0.5px] font-bold text-[#171D1C] tabular-nums">
                {formatINR(metrics.netProfitValue, false)}
              </p>
              <p
                className={`text-[12px] mt-1 truncate tabular-nums ${
                  metrics.netProfitValue >= 0 ? 'text-[#15803D]' : 'text-[#BA1A1A]'
                }`}
              >
                {metrics.profitMarginPct}% net margin · Exp -{formatINR(metrics.totalExpenses, false)}
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('medicine-and-stock')}
            className="bg-white border border-[#BCC9C7] rounded-xl p-5 flex flex-col justify-between gap-3 h-full text-left hover:border-[#006763] transition-colors cursor-pointer"
          >
            <header className="flex items-center justify-between gap-2 w-full">
              <h2 className="text-[12px] font-semibold text-[#3D4948] tracking-[0.2px]">
                Stock Value (PTR)
              </h2>
              <span className="material-symbols-outlined text-[20px] text-[#006763]" aria-hidden="true">
                inventory_2
              </span>
            </header>
            <div className="w-full">
              <p className="font-['Ubuntu',sans-serif] text-[30px] sm:text-[34px] leading-[40px] tracking-[-0.5px] font-bold text-[#171D1C] tabular-nums">
                {formatINR(metrics.stocksCostValue, false)}
              </p>
              <p className="text-[12px] text-[#3D4948] mt-1 truncate tabular-nums">
                {metrics.activeSkusCount} active SKUs · MRP {formatINR(metrics.stocksMrpValue, false)}
              </p>
            </div>
          </button>
        </section>

        {/* Secondary Financial Strip: Cash Register, Bank & UPI, Customer Credit */}
        <section aria-label="Cash, bank and credit balances" className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-white border border-[#BCC9C7] rounded-xl px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <span className="w-9 h-9 rounded-lg bg-[#EAF1FF] text-[#00325A] flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                  account_balance_wallet
                </span>
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[12px] font-semibold text-[#3D4948] truncate">
                  Cash in Register
                </p>
                <p className="text-[12px] text-[#3D4948] truncate tabular-nums mt-0.5">
                  Opening {formatINR(openingCash, false)} − Exp{' '}
                  {formatINR(metrics.periodExpensesCash, false)}
                </p>
              </div>
            </div>
            <div className="flex flex-col items-end shrink-0 text-right">
              <p className="font-['Ubuntu',sans-serif] text-[20px] font-bold text-[#171D1C] tabular-nums leading-tight">
                {formatINR(metrics.cashBalance, false)}
              </p>
              <div className="flex items-center gap-2 mt-0.5">
                {onOpenCashTally && (
                  <button
                    type="button"
                    onClick={onOpenCashTally}
                    className="text-[11px] font-semibold text-[#37608F] hover:underline cursor-pointer whitespace-nowrap"
                  >
                    Note Ginti
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setDraftOpeningCash(String(openingCash));
                    setDraftOpeningBank(String(openingBank));
                    setBalanceModalOpen(true);
                  }}
                  className="text-[11px] font-semibold text-[#006763] hover:underline cursor-pointer whitespace-nowrap"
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
                  Bank &amp; UPI Balance
                </p>
                <p className="text-[12px] text-[#3D4948] truncate tabular-nums mt-0.5">
                  Opening {formatINR(openingBank, false)} · +{formatINR(metrics.upiSalesPeriod, false)}{' '}
                  {activePeriodLabel.toLowerCase()}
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
                  Customer Credit Due
                </p>
                <p className="text-[12px] text-[#3D4948] truncate tabular-nums mt-0.5">
                  {metrics.receivingCustomersCount} active credit{' '}
                  {metrics.receivingCustomersCount === 1 ? 'account' : 'accounts'}
                </p>
              </div>
            </div>
            <p className="font-['Ubuntu',sans-serif] text-[20px] font-bold text-[#171D1C] tabular-nums shrink-0">
              {formatINR(metrics.overallReceive, false)}
            </p>
          </button>
        </section>

        {/* Operational Attention Cards */}
        <section aria-label="Operational alerts" className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
          <article className="bg-white border border-[#BCC9C7] rounded-xl p-5 flex flex-col justify-between gap-4 h-full">
            <header className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[15px] font-semibold text-[#171D1C]">
                  Expiry Watch &amp; Low Stock
                </h3>
                <p className="text-[12px] text-[#3D4948]">
                  Batches expiring within 90 days and reorder items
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
                {metrics.nearExpiryCount} {metrics.nearExpiryCount === 1 ? 'batch' : 'batches'}
              </span>
            </header>

            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 rounded-lg bg-[#F0F5F3]">
                <p className="text-[12px] text-[#3D4948]">Expiring &lt; 90 Days</p>
                <p className="font-['Ubuntu',sans-serif] text-[20px] font-bold text-[#171D1C] tabular-nums mt-0.5">
                  {formatINR(metrics.nearExpiryPtrValue, false)}
                </p>
              </div>
              <div className="p-3 rounded-lg bg-[#F0F5F3]">
                <p className="text-[12px] text-[#3D4948]">Below Min Stock</p>
                <p className="font-['Ubuntu',sans-serif] text-[20px] font-bold text-[#171D1C] tabular-nums mt-0.5">
                  {metrics.lowStockSkusCount} SKUs
                </p>
              </div>
            </div>

            <footer className="pt-3 border-t border-[#BCC9C7] flex items-center justify-between gap-2">
              <span className="text-[12px] text-[#3D4948]">
                Mark clearance or return to distributor
              </span>
              <button
                type="button"
                onClick={onOpenExpiryWatch}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F0F5F3] text-[#171D1C] hover:bg-[#EAEFED] text-[12px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Review Stock
              </button>
            </footer>
          </article>

          <article className="bg-white border border-[#BCC9C7] rounded-xl p-5 flex flex-col justify-between gap-4 h-full">
            <header className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[15px] font-semibold text-[#171D1C]">Stockist Payables Due</h3>
                <p className="text-[12px] text-[#3D4948]">
                  Outstanding distributor bills &amp; supplier balances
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
                {metrics.pendingStockistBillsCount} due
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
                  {metrics.topPendingDistributorName ?? 'All Settled'}
                </p>
              </div>
            </div>

            <footer className="pt-3 border-t border-[#BCC9C7] flex items-center justify-between gap-2">
              <span className="text-[12px] text-[#3D4948]">
                Settle via NEFT/UPI or post Debit Note
              </span>
              <button
                type="button"
                onClick={onOpenStockPayables}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F0F5F3] text-[#171D1C] hover:bg-[#EAEFED] text-[12px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Open Payables
              </button>
            </footer>
          </article>
        </section>

        {/* Sales vs Purchase Trend & Payment Mode Split */}
        <section
          aria-label="Sales vs purchase trend and payment split"
          className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch"
        >
          <article className="lg:col-span-7 bg-white border border-[#BCC9C7] rounded-xl p-5 flex flex-col justify-between gap-4">
            <header className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-[15px] font-semibold text-[#171D1C]">
                  Sales vs. Purchase Trend
                </h3>
                <p className="text-[12px] text-[#3D4948]">
                  Last 7 days daily billing vs. stockist purchases
                </p>
              </div>
              <div className="flex items-center gap-4 text-[12px]">
                <span className="inline-flex items-center gap-1.5 text-[#3D4948]">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#006763] inline-block" />
                  Sales
                </span>
                <span className="inline-flex items-center gap-1.5 text-[#3D4948]">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#37608F] inline-block" />
                  Purchase
                </span>
              </div>
            </header>

            <div className="grid grid-cols-7 gap-2 items-end h-36 pt-3 border-b border-[#BCC9C7]/60 pb-2">
              {metrics.trend7Days.map((day) => {
                const salesHeight = day.salesPct > 0 ? Math.max(6, Math.round((day.salesPct / 100) * 92)) : 3;
                const purchHeight =
                  day.purchasePct > 0 ? Math.max(6, Math.round((day.purchasePct / 100) * 92)) : 3;
                const isSelected = activeTrendDay?.dateIso === day.dateIso;

                return (
                  <button
                    key={day.dateIso}
                    type="button"
                    onClick={() => setSelectedTrendIso(day.dateIso)}
                    title={`${day.fullDateLabel} · Sales ${formatINR(day.salesAmount, false)} · Purchase ${formatINR(day.purchaseAmount, false)}`}
                    className={`flex flex-col items-center gap-1.5 h-full justify-end rounded-lg px-1 py-0.5 transition-colors cursor-pointer ${
                      isSelected ? 'bg-[#F0F5F3]' : 'hover:bg-[#F0F5F3]/60'
                    }`}
                  >
                    <svg
                      viewBox="0 0 28 96"
                      className="w-7 h-24 overflow-visible"
                      aria-hidden="true"
                    >
                      <rect
                        x="2"
                        y={96 - salesHeight}
                        width="11"
                        height={salesHeight}
                        rx="2"
                        fill={day.salesAmount > 0 ? '#006763' : '#DFE3E2'}
                      />
                      <rect
                        x="15"
                        y={96 - purchHeight}
                        width="11"
                        height={purchHeight}
                        rx="2"
                        fill={day.purchaseAmount > 0 ? '#37608F' : '#EAEFED'}
                      />
                    </svg>
                    <span
                      className={`text-[12px] tabular-nums ${
                        day.isToday
                          ? 'font-semibold text-[#006763]'
                          : 'text-[#3D4948]'
                      }`}
                    >
                      {day.dayLabel}
                    </span>
                  </button>
                );
              })}
            </div>

            {activeTrendDay && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#3D4948] tabular-nums">
                <span className="font-semibold text-[#171D1C]">
                  {activeTrendDay.isToday ? 'Today' : activeTrendDay.fullDateLabel}
                </span>
                <span>
                  Sales <strong className="text-[#006763]">{formatINR(activeTrendDay.salesAmount, false)}</strong>{' '}
                  · Purchase{' '}
                  <strong className="text-[#37608F]">{formatINR(activeTrendDay.purchaseAmount, false)}</strong>
                </span>
              </div>
            )}
          </article>

          <article className="lg:col-span-5 bg-white border border-[#BCC9C7] rounded-xl p-5 flex flex-col justify-between gap-4">
            <header className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-[15px] font-semibold text-[#171D1C]">Payment Mode Split</h3>
                <p className="text-[12px] text-[#3D4948]">
                  {activePeriodLabel}&apos;s collection across channels
                </p>
              </div>
              <span className="text-[12px] font-semibold text-[#006763] tabular-nums whitespace-nowrap">
                GST {formatINR(metrics.periodGstTotal, false)}
              </span>
            </header>

            <div className="flex flex-col gap-3.5">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-semibold text-[#171D1C]">UPI &amp; QR</span>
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
                  <span className="font-semibold text-[#171D1C]">Customer Credit</span>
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
                  Prescription Refill Reminders
                </h3>
                <p className="text-[12px] text-[#3D4948]">
                  Regular patients tracked for monthly refill follow-up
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
                  No refill reminders queued yet
                </p>
                <p className="text-[12px] text-[#3D4948] max-w-xs">
                  Add customer bills with phone numbers in Party Ledger to track monthly refills.
                </p>
                <button
                  type="button"
                  onClick={onOpenCustomerKhata}
                  className="mt-1 px-3 py-1.5 rounded-lg bg-[#F0F5F3] hover:bg-[#EAEFED] text-[#171D1C] text-[12px] font-semibold cursor-pointer"
                >
                  Open Party Ledger
                </button>
              </div>
            ) : (
              <div className="divide-y divide-[#BCC9C7]/60">
                {metrics.refillReminders.map((rem) => {
                  const message = encodeURIComponent(
                    `Namaste ${rem.customerName}, gentle medicine refill reminder from ${displayStoreName}. Reply here to confirm your monthly medicines.`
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
                  Top Selling Medicines ({activePeriodLabel})
                </h3>
                <p className="text-[12px] text-[#3D4948]">Fastest moving SKUs by strips billed</p>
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
                  No item sales recorded in {activePeriodLabel.toLowerCase()}
                </p>
                <p className="text-[12px] text-[#3D4948] max-w-xs">
                  Create a POS bill to rank your fastest-moving medicines and stock burn rate.
                </p>
                <button
                  type="button"
                  onClick={onGoToSaleBilling}
                  className="mt-1 px-3 py-1.5 rounded-lg bg-[#006763] hover:bg-[#003734] text-white text-[12px] font-semibold cursor-pointer"
                >
                  Create First Bill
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
                        {med.stripsSold} strips · {formatINR(med.salesValue, false)}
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
                        {med.stockStripsLeft} strips left
                        {med.isCriticalStock ? ' (Reorder)' : ''}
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
              Recent Sales Bills
            </h3>
            <button
              type="button"
              onClick={onOpenAllSales}
              className="text-[12px] font-semibold text-[#006763] hover:underline whitespace-nowrap cursor-pointer tabular-nums"
            >
              View all {sales.length} {sales.length === 1 ? 'bill' : 'bills'}
            </button>
          </div>

          <div className="bg-white border border-[#BCC9C7] rounded-xl overflow-x-auto">
            {metrics.recentBills.length === 0 ? (
              <div className="p-8 text-center flex flex-col items-center justify-center gap-2">
                <p className="text-[14px] font-semibold text-[#171D1C]">
                  No sales bills recorded for {activePeriodLabel.toLowerCase()}
                </p>
                <p className="text-[12px] text-[#3D4948]">
                  Start a counter sale bill or switch period to inspect past invoices.
                </p>
                <div className="flex items-center gap-2 mt-2">
                  <button
                    type="button"
                    onClick={onGoToSaleBilling}
                    className="px-3.5 py-2 rounded-lg bg-[#006763] text-white text-[12px] font-semibold cursor-pointer"
                  >
                    New Sale Bill
                  </button>
                  {sales.length > 0 && (
                    <button
                      type="button"
                      onClick={onOpenAllSales}
                      className="px-3.5 py-2 rounded-lg border border-[#BCC9C7] bg-white text-[#171D1C] text-[12px] font-semibold cursor-pointer"
                    >
                      Open All Sales ({sales.length})
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <table className="w-full text-left border-collapse min-w-[600px]">
                <thead className="bg-[#F0F5F3] border-b border-[#BCC9C7]">
                  <tr>
                    <th scope="col" className="px-4 py-3 text-[12px] font-semibold text-[#3D4948]">
                      Invoice No
                    </th>
                    <th scope="col" className="px-4 py-3 text-[12px] font-semibold text-[#3D4948]">
                      Customer / Party
                    </th>
                    <th scope="col" className="px-4 py-3 text-[12px] font-semibold text-[#3D4948]">
                      Tier
                    </th>
                    <th scope="col" className="px-4 py-3 text-[12px] font-semibold text-[#3D4948]">
                      Payment
                    </th>
                    <th
                      scope="col"
                      className="px-4 py-3 text-right text-[12px] font-semibold text-[#3D4948]"
                    >
                      Net Amount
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
                            {isDoctorTier ? 'Doctor Tier' : 'Retail'}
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

      {/* Record Expense Modal */}
      {expenseModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveExpense}
            className="w-full max-w-md bg-white rounded-xl border border-[#BCC9C7] shadow-2xl overflow-hidden"
          >
            <div className="px-4 py-3 bg-[#006763] text-white flex items-center justify-between">
              <span className="font-['Ubuntu',sans-serif] font-bold text-[15px]">
                Record Shop Expense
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
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-[#3D4948] mb-1">
                  Expense Title
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={expTitle}
                  onChange={(e) => setExpTitle(e.target.value)}
                  placeholder="e.g. Electricity Bill, Courier, Tea / Staff"
                  className="w-full h-10 px-3 rounded-lg border border-[#BCC9C7] text-[13px] focus:border-[#006763] focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wide text-[#3D4948] mb-1">
                    Amount (₹)
                  </label>
                  <input
                    type="number"
                    required
                    min="1"
                    step="0.01"
                    value={expAmount}
                    onChange={(e) => setExpAmount(e.target.value)}
                    placeholder="0.00"
                    className="w-full h-10 px-3 rounded-lg border border-[#BCC9C7] font-mono text-[13px] font-bold tabular-nums focus:border-[#006763] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wide text-[#3D4948] mb-1">
                    Paid From
                  </label>
                  <select
                    value={expMode}
                    onChange={(e) => setExpMode(e.target.value as 'cash' | 'upi')}
                    className="w-full h-10 px-2.5 rounded-lg border border-[#BCC9C7] bg-white text-[13px] font-semibold focus:border-[#006763] focus:outline-none"
                  >
                    <option value="cash">Cash Register</option>
                    <option value="upi">Bank / UPI</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="px-4 py-3 bg-[#F0F5F3] border-t border-[#BCC9C7] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setExpenseModalOpen(false)}
                className="min-h-[38px] px-4 rounded-lg border border-[#BCC9C7] bg-white text-[#171D1C] text-[12px] font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[38px] px-4 rounded-lg bg-[#006763] hover:bg-[#003734] text-white text-[12px] font-semibold cursor-pointer"
              >
                Save Expense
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
                Opening Cash &amp; Bank Balance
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
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-[#3D4948] mb-1">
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
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-[#3D4948] mb-1">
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
                className="min-h-[38px] px-4 rounded-lg border border-[#BCC9C7] bg-white text-[#171D1C] text-[12px] font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[38px] px-4 rounded-lg bg-[#006763] hover:bg-[#003734] text-white text-[12px] font-semibold cursor-pointer"
              >
                Update Balance
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
