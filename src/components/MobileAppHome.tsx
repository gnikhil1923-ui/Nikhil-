import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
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
  const creditPct = paymentTotal > 0 ? Math.max(0, 100 - upiPct - cashPct) : 0;

  const activeTrendDay =
    metrics.trend7Days.find((d) => d.dateIso === selectedTrendIso) ??
    metrics.trend7Days[metrics.trend7Days.length - 1];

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
      {/* Top Store Overview Masthead */}
      <section className="rounded-2xl bg-white border border-[#BCC9C7] p-3.5 flex flex-col gap-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h1 className="font-['Ubuntu',sans-serif] text-[19px] font-bold tracking-tight text-[#171D1C] truncate">
              Store Overview
            </h1>
            <p className="text-[11.5px] text-[#3D4948] truncate mt-0.5">
              {displayStoreName} · <span className="font-mono tabular-nums">{range.label}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenCloudSync}
            className={`min-h-[34px] px-2.5 rounded-full text-[11px] font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer whitespace-nowrap ${
              cloudUserEmail
                ? 'bg-[#DCFCE7] text-[#14532D]'
                : 'bg-[#F0F5F3] text-[#3D4948] border border-[#BCC9C7]'
            }`}
          >
            {cloudUserEmail ? (
              <>
                <Cloud size={13} />
                <span>
                  {connectedDevicesCount > 1 ? `${connectedDevicesCount} Devices` : 'Synced'}
                </span>
              </>
            ) : (
              <>
                <CloudOff size={13} />
                <span>Cloud Sync</span>
              </>
            )}
          </button>
        </div>

        {/* Period Switcher + Expense / New Bill */}
        <div className="flex items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Home period filter"
            className="inline-flex rounded-lg bg-[#F0F5F3] p-0.5 border border-[#BCC9C7]"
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
                  className={`min-h-[34px] px-2.5 rounded-md text-[11.5px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                    active ? 'bg-white text-[#171D1C] shadow-xs' : 'text-[#3D4948]'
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
            className="min-h-[36px] px-2.5 rounded-lg border border-[#BCC9C7] bg-white active:bg-[#F0F5F3] text-[#171D1C] text-[11.5px] font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus size={14} />
            <span>Expense</span>
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onGoToSaleBilling}
            className="w-full min-h-[44px] rounded-xl bg-[#006763] active:bg-[#003734] text-white text-[13px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
          >
            <Plus size={17} />
            <span>New Sale Bill</span>
          </button>
          {onOpenRxScanner && (
            <button
              type="button"
              onClick={onOpenRxScanner}
              className="w-full min-h-[44px] rounded-xl bg-[#E6F3F1] active:bg-[#D0EAE6] border border-[#006763]/35 text-[#003734] text-[13px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <Sparkles size={16} />
              <span>AI Rx Scan</span>
            </button>
          )}
        </div>
      </section>

      {/* Quick Actions (2x2 clean grid matching Stitch mobile) */}
      <section aria-label="Quick actions" className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={onGoToSaleBilling}
          className="min-h-[58px] rounded-xl bg-white border border-[#BCC9C7] active:bg-[#E6F3F1]/40 p-3 flex items-center gap-2.5 text-left cursor-pointer"
        >
          <span className="w-8 h-8 rounded-lg bg-[#E6F3F1] text-[#003734] flex items-center justify-center shrink-0">
            <Receipt size={17} />
          </span>
          <div className="min-w-0">
            <div className="text-[12.5px] font-semibold text-[#171D1C] truncate">New POS Bill</div>
            <div className="text-[10.5px] text-[#3D4948] truncate">Retail or clinic</div>
          </div>
        </button>

        <button
          type="button"
          onClick={onOpenAddPurchase}
          className="min-h-[58px] rounded-xl bg-white border border-[#BCC9C7] active:bg-[#EAF1FF]/40 p-3 flex items-center gap-2.5 text-left cursor-pointer"
        >
          <span className="w-8 h-8 rounded-lg bg-[#EAF1FF] text-[#00325A] flex items-center justify-center shrink-0">
            <Truck size={17} />
          </span>
          <div className="min-w-0">
            <div className="text-[12.5px] font-semibold text-[#171D1C] truncate">Add Purchase</div>
            <div className="text-[10.5px] text-[#3D4948] truncate">Stockist &amp; scheme</div>
          </div>
        </button>

        <button
          type="button"
          onClick={onOpenCustomerKhata}
          className="min-h-[58px] rounded-xl bg-white border border-[#BCC9C7] active:bg-[#DCFCE7]/40 p-3 flex items-center gap-2.5 text-left cursor-pointer"
        >
          <span className="w-8 h-8 rounded-lg bg-[#DCFCE7] text-[#14532D] flex items-center justify-center shrink-0">
            <Wallet size={17} />
          </span>
          <div className="min-w-0">
            <div className="text-[12.5px] font-semibold text-[#171D1C] truncate">Receive Credit</div>
            <div className="text-[10.5px] text-[#3D4948] truncate">Customer dues</div>
          </div>
        </button>

        <button
          type="button"
          onClick={onOpenH1Register}
          className="min-h-[58px] rounded-xl bg-white border border-[#BCC9C7] active:bg-[#FEF3C7]/40 p-3 flex items-center gap-2.5 text-left cursor-pointer"
        >
          <span className="w-8 h-8 rounded-lg bg-[#FEF3C7] text-[#78350F] flex items-center justify-center shrink-0">
            <FileText size={17} />
          </span>
          <div className="min-w-0">
            <div className="text-[12.5px] font-semibold text-[#171D1C] truncate">
              Schedule H1 Log
            </div>
            <div className="text-[10.5px] text-[#3D4948] truncate tabular-nums">
              {h1Records.length} entries
            </div>
          </div>
        </button>
      </section>

      <PWAInstallButton variant="card" />

      {/* 4 Primary KPI Metric Cards */}
      <section className="grid grid-cols-2 gap-2.5 tabular-nums">
        <button
          type="button"
          onClick={onOpenAllSales}
          className="rounded-xl bg-white border border-[#BCC9C7] p-3.5 text-left flex flex-col justify-between gap-1.5 cursor-pointer"
        >
          <div className="flex items-center justify-between text-[#3D4948]">
            <span className="text-[11px] font-semibold">Sales Amount</span>
            <Wallet size={15} className="text-[#006763]" />
          </div>
          <div className="font-['Ubuntu',sans-serif] text-[22px] font-bold text-[#171D1C] tracking-tight">
            {formatINR(metrics.netSaleAmount, false)}
          </div>
          <div className="text-[10.5px] text-[#3D4948] truncate">
            {metrics.salesBillsCount} bills · UPI {formatINR(metrics.upiSalesPeriod, false)}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('purchased')}
          className="rounded-xl bg-white border border-[#BCC9C7] p-3.5 text-left flex flex-col justify-between gap-1.5 cursor-pointer"
        >
          <div className="flex items-center justify-between text-[#3D4948]">
            <span className="text-[11px] font-semibold">Purchase Amount</span>
            <Truck size={15} className="text-[#37608F]" />
          </div>
          <div className="font-['Ubuntu',sans-serif] text-[22px] font-bold text-[#171D1C] tracking-tight">
            {formatINR(metrics.netPurchasedAmount, false)}
          </div>
          <div className="text-[10.5px] text-[#3D4948] truncate">
            {metrics.purchaseBillsCount} invoices · Incl. GST
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('reports')}
          className="rounded-xl bg-white border border-[#BCC9C7] p-3.5 text-left flex flex-col justify-between gap-1.5 cursor-pointer"
        >
          <div className="flex items-center justify-between text-[#3D4948]">
            <span className="text-[11px] font-semibold">Profit Amount</span>
            <TrendingUp
              size={15}
              className={metrics.netProfitValue >= 0 ? 'text-[#15803D]' : 'text-[#BA1A1A]'}
            />
          </div>
          <div className="font-['Ubuntu',sans-serif] text-[22px] font-bold text-[#171D1C] tracking-tight">
            {formatINR(metrics.netProfitValue, false)}
          </div>
          <div
            className={`text-[10.5px] truncate ${
              metrics.netProfitValue >= 0 ? 'text-[#15803D]' : 'text-[#BA1A1A]'
            }`}
          >
            {metrics.profitMarginPct}% net margin
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('medicine-and-stock')}
          className="rounded-xl bg-white border border-[#BCC9C7] p-3.5 text-left flex flex-col justify-between gap-1.5 cursor-pointer"
        >
          <div className="flex items-center justify-between text-[#3D4948]">
            <span className="text-[11px] font-semibold">Stock Value (PTR)</span>
            <Package size={15} className="text-[#006763]" />
          </div>
          <div className="font-['Ubuntu',sans-serif] text-[22px] font-bold text-[#171D1C] tracking-tight">
            {formatINR(metrics.stocksCostValue, false)}
          </div>
          <div className="text-[10.5px] text-[#3D4948] truncate">
            {metrics.activeSkusCount} SKUs · MRP {formatINR(metrics.stocksMrpValue, false)}
          </div>
        </button>
      </section>

      {/* Secondary Financial Strip */}
      <section className="flex flex-col gap-2.5 tabular-nums">
        <div className="rounded-xl bg-white border border-[#BCC9C7] px-3.5 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <span className="w-8 h-8 rounded-lg bg-[#EAF1FF] text-[#00325A] flex items-center justify-center shrink-0">
              <Wallet size={16} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[12px] font-semibold text-[#3D4948] truncate">
                Cash in Register
              </div>
              <div className="text-[11px] text-[#3D4948] truncate mt-0.5">
                Opening {formatINR(openingCash, false)} − Exp {formatINR(metrics.periodExpensesCash, false)}
              </div>
            </div>
          </div>
          <div className="flex flex-col items-end shrink-0 text-right">
            <span className="font-['Ubuntu',sans-serif] text-[18px] font-bold text-[#171D1C] leading-tight">
              {formatINR(metrics.cashBalance, false)}
            </span>
            <div className="flex items-center gap-2 mt-0.5">
              {onOpenCashTally && (
                <button
                  type="button"
                  onClick={onOpenCashTally}
                  className="text-[10.5px] font-semibold text-[#37608F] underline cursor-pointer whitespace-nowrap"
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
                className="text-[10.5px] font-semibold text-[#006763] underline cursor-pointer whitespace-nowrap"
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
              <div className="text-[12px] font-semibold text-[#3D4948] truncate">Bank &amp; UPI Balance</div>
              <div className="text-[11px] text-[#3D4948] truncate mt-0.5">
                +{formatINR(metrics.upiSalesPeriod, false)} {activePeriodLabel.toLowerCase()}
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
              <div className="text-[12px] font-semibold text-[#3D4948] truncate">Customer Credit Due</div>
              <div className="text-[11px] text-[#3D4948] truncate mt-0.5">
                {metrics.receivingCustomersCount} active credit accounts
              </div>
            </div>
          </div>
          <span className="font-['Ubuntu',sans-serif] text-[18px] font-bold text-[#171D1C] shrink-0">
            {formatINR(metrics.overallReceive, false)}
          </span>
        </button>
      </section>

      {/* Expiry Watch & Stockist Payables */}
      <section className="flex flex-col gap-3 tabular-nums">
        <article className="rounded-xl bg-white border border-[#BCC9C7] p-4 flex flex-col gap-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold text-[#171D1C]">
                Expiry Watch &amp; Low Stock
              </h2>
              <p className="text-[11.5px] text-[#3D4948]">Expiring &lt; 90 days &amp; reorder SKUs</p>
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
              <div className="text-[11px] text-[#3D4948]">Expiring &lt; 90 Days</div>
              <div className="font-['Ubuntu',sans-serif] text-[17px] font-bold text-[#171D1C] mt-0.5">
                {formatINR(metrics.nearExpiryPtrValue, false)}
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-[#F0F5F3]">
              <div className="text-[11px] text-[#3D4948]">Below Min Stock</div>
              <div className="font-['Ubuntu',sans-serif] text-[17px] font-bold text-[#171D1C] mt-0.5">
                {metrics.lowStockSkusCount} SKUs
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenExpiryWatch}
            className="w-full min-h-[38px] rounded-lg bg-[#F0F5F3] active:bg-[#EAEFED] text-[#171D1C] text-[12px] font-semibold cursor-pointer"
          >
            Review Stock
          </button>
        </article>

        <article className="rounded-xl bg-white border border-[#BCC9C7] p-4 flex flex-col gap-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold text-[#171D1C]">Stockist Payables Due</h2>
              <p className="text-[11.5px] text-[#3D4948]">Pending distributor invoices</p>
            </div>
            <span
              className={`px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap ${
                metrics.pendingStockistBillsCount > 0 || metrics.overallPay > 0.01
                  ? 'bg-[#FFDAD6] text-[#93000A] border border-[#F5B7B1]'
                  : 'bg-[#DCFCE7] text-[#15803D] border border-[#86EFAC]'
              }`}
            >
              {metrics.pendingStockistBillsCount} due
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div className="p-2.5 rounded-lg bg-[#F0F5F3]">
              <div className="text-[11px] text-[#3D4948]">Total Payable</div>
              <div className="font-['Ubuntu',sans-serif] text-[17px] font-bold text-[#171D1C] mt-0.5">
                {formatINR(metrics.overallPay, false)}
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-[#F0F5F3] min-w-0">
              <div className="text-[11px] text-[#3D4948]">Top Distributor</div>
              <div className="text-[13px] font-semibold text-[#171D1C] mt-0.5 truncate">
                {metrics.topPendingDistributorName ?? 'All Settled'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenStockPayables}
            className="w-full min-h-[38px] rounded-lg bg-[#F0F5F3] active:bg-[#EAEFED] text-[#171D1C] text-[12px] font-semibold cursor-pointer"
          >
            Open Payables
          </button>
        </article>
      </section>

      {/* 7-Day Sales vs Purchase Trend & Payment Mode Split */}
      <section className="rounded-xl bg-white border border-[#BCC9C7] p-4 flex flex-col gap-3.5 tabular-nums">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-semibold text-[#171D1C]">Sales vs. Purchase Trend</h2>
            <p className="text-[11px] text-[#3D4948]">Last 7 days billing vs. stockist</p>
          </div>
          <div className="flex items-center gap-3 text-[11px] text-[#3D4948]">
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-xs bg-[#006763] inline-block" />
              Sale
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-xs bg-[#37608F] inline-block" />
              Purch
            </span>
          </div>
        </div>

        <div className="grid grid-cols-7 gap-1 items-end h-28 pt-2 border-b border-[#BCC9C7]/60 pb-1.5">
          {metrics.trend7Days.map((day) => {
            const salesH = day.salesPct > 0 ? Math.max(6, Math.round((day.salesPct / 100) * 72)) : 3;
            const purchH =
              day.purchasePct > 0 ? Math.max(6, Math.round((day.purchasePct / 100) * 72)) : 3;
            const isSelected = activeTrendDay?.dateIso === day.dateIso;

            return (
              <button
                key={day.dateIso}
                type="button"
                onClick={() => setSelectedTrendIso(day.dateIso)}
                className={`flex flex-col items-center gap-1 h-full justify-end rounded p-0.5 cursor-pointer ${
                  isSelected ? 'bg-[#F0F5F3]' : ''
                }`}
              >
                <svg viewBox="0 0 24 76" className="w-6 h-[76px] overflow-visible" aria-hidden="true">
                  <rect
                    x="1"
                    y={76 - salesH}
                    width="10"
                    height={salesH}
                    rx="2"
                    fill={day.salesAmount > 0 ? '#006763' : '#DFE3E2'}
                  />
                  <rect
                    x="13"
                    y={76 - purchH}
                    width="10"
                    height={purchH}
                    rx="2"
                    fill={day.purchaseAmount > 0 ? '#37608F' : '#EAEFED'}
                  />
                </svg>
                <span
                  className={`text-[10.5px] ${
                    day.isToday ? 'font-semibold text-[#006763]' : 'text-[#3D4948]'
                  }`}
                >
                  {day.dayLabel}
                </span>
              </button>
            );
          })}
        </div>

        {activeTrendDay && (
          <div className="flex items-center justify-between text-[11.5px] text-[#3D4948]">
            <span className="font-semibold text-[#171D1C]">
              {activeTrendDay.isToday ? 'Today' : activeTrendDay.fullDateLabel}
            </span>
            <span>
              Sale <strong className="text-[#006763]">{formatINR(activeTrendDay.salesAmount, false)}</strong>{' '}
              · Purch <strong className="text-[#37608F]">{formatINR(activeTrendDay.purchaseAmount, false)}</strong>
            </span>
          </div>
        )}
      </section>

      <section className="rounded-xl bg-white border border-[#BCC9C7] p-4 flex flex-col gap-3 tabular-nums">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-semibold text-[#171D1C]">Payment Mode Split</h2>
            <p className="text-[11px] text-[#3D4948]">{activePeriodLabel} collection</p>
          </div>
          <span className="text-[11.5px] font-semibold text-[#006763]">
            GST {formatINR(metrics.periodGstTotal, false)}
          </span>
        </div>

        <div className="flex flex-col gap-2.5">
          <div>
            <div className="flex items-center justify-between text-[11.5px] mb-1">
              <span className="font-semibold">UPI &amp; QR</span>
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
              <span className="font-semibold">Customer Credit</span>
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
            <p className="text-[11px] text-[#3D4948]">Patients tracked for monthly refill</p>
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
            <p className="text-[12px] text-[#3D4948]">No refill reminders queued yet.</p>
          </div>
        ) : (
          <div className="divide-y divide-[#BCC9C7]/60">
            {metrics.refillReminders.slice(0, 3).map((rem) => {
              const message = encodeURIComponent(
                `Namaste ${rem.customerName}, gentle medicine refill reminder from ${displayStoreName}. Reply here to confirm your monthly medicines.`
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
              Top Medicines ({activePeriodLabel})
            </h2>
            <p className="text-[11px] text-[#3D4948]">Fastest moving SKUs</p>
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
              No item sales recorded in {activePeriodLabel.toLowerCase()}.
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
                    {med.stripsSold} st · {formatINR(med.salesValue, false)}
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
          <h2 className="text-[14px] font-semibold text-[#171D1C]">Recent Sales Bills</h2>
          <button
            type="button"
            onClick={onOpenAllSales}
            className="text-[11.5px] font-semibold text-[#006763] cursor-pointer"
          >
            View all ({sales.length})
          </button>
        </div>

        {metrics.recentBills.length === 0 ? (
          <div className="p-4 text-center">
            <p className="text-[12px] text-[#3D4948]">
              No bills recorded for {activePeriodLabel.toLowerCase()}.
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
                    {bill.invoiceNo} · {bill.billTier === 'doctor' ? 'Doctor Tier' : 'Retail'}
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

      {/* Quick Expense Bottom Sheet */}
      {expenseModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 md:backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handleSaveExpense}
            className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl border border-[#BCC9C7] shadow-2xl overflow-hidden"
          >
            <div className="w-10 h-1 rounded-full bg-slate-300 mx-auto mt-2.5 sm:hidden" />
            <div className="px-4 py-3 flex items-center justify-between border-b border-[#BCC9C7]/60">
              <span className="font-bold text-[15px] text-[#171D1C]">Record Shop Expense</span>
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
                <label className="block text-[11px] font-bold text-[#3D4948] mb-1 uppercase">
                  Expense Title
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={expTitle}
                  onChange={(e) => setExpTitle(e.target.value)}
                  placeholder="e.g. Electricity, Tea, Freight"
                  className="w-full h-11 px-3 rounded-xl border border-[#BCC9C7] text-[14px] focus:border-[#006763] focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-[#3D4948] mb-1 uppercase">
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
                    className="w-full h-11 px-3 rounded-xl border border-[#BCC9C7] text-[14px] font-bold tabular-nums focus:border-[#006763] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#3D4948] mb-1 uppercase">
                    Paid From
                  </label>
                  <select
                    value={expMode}
                    onChange={(e) => setExpMode(e.target.value as 'cash' | 'upi')}
                    className="w-full h-11 px-3 rounded-xl border border-[#BCC9C7] bg-white text-[13px] font-semibold focus:border-[#006763] focus:outline-none"
                  >
                    <option value="cash">Cash Register</option>
                    <option value="upi">Bank / UPI</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="p-4 pt-2 pb-safe flex items-center gap-2">
              <button
                type="button"
                onClick={() => setExpenseModalOpen(false)}
                className="flex-1 min-h-[46px] rounded-xl border border-[#BCC9C7] bg-white text-[#171D1C] text-[13px] font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="flex-1 min-h-[46px] rounded-xl bg-[#006763] text-white text-[13px] font-bold cursor-pointer"
              >
                Save Expense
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
                Opening Cash &amp; Bank Balance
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
                <label className="block text-[11px] font-bold text-[#3D4948] mb-1 uppercase">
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
                <label className="block text-[11px] font-bold text-[#3D4948] mb-1 uppercase">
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
                className="flex-1 min-h-[46px] rounded-xl border border-[#BCC9C7] bg-white text-[#171D1C] text-[13px] font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="flex-1 min-h-[46px] rounded-xl bg-[#006763] text-white text-[13px] font-bold cursor-pointer"
              >
                Save Balance
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
