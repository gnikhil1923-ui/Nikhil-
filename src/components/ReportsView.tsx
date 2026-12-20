import React, { useEffect, useMemo, useState } from 'react';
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
import { CashTallyModal } from './CashTallyModal';

interface ReportsViewProps {
  sales: ShiftBillEntry[];
  salesReturns: SalesReturnRecord[];
  medicines: Medicine[];
  batches: MedicineBatch[];
  debitNotes: DebitNoteRecord[];
  customers: Customer[];
  stockists: StockistPayable[];
  daybookEntries: DaybookEntry[];
  openingCash: number;
  onUpdateOpeningCash: (val: number) => void;
  onAddDaybookEntry: (entry: Omit<DaybookEntry, 'id' | 'dateKey' | 'timeLabel'>) => void;
  onDeleteDaybookEntry: (id: string) => void;
  controlledSubTab?: 'gst' | 'daybook';
  onChangeSubTab?: (tab: 'gst' | 'daybook') => void;
  openCashTallyNonce?: number;
}

const GST_SLABS: Array<0 | 5 | 12 | 18> = [0, 5, 12, 18];

export const ReportsView: React.FC<ReportsViewProps> = ({
  sales,
  salesReturns,
  medicines,
  batches,
  debitNotes,
  customers,
  stockists,
  daybookEntries,
  openingCash,
  onUpdateOpeningCash,
  onAddDaybookEntry,
  onDeleteDaybookEntry,
  controlledSubTab,
  onChangeSubTab,
  openCashTallyNonce,
}) => {
  const [internalSubTab, setInternalSubTab] = useState<'gst' | 'daybook'>('gst');
  const subTab = controlledSubTab ?? internalSubTab;
  const setSubTab = (next: 'gst' | 'daybook') => {
    if (onChangeSubTab) onChangeSubTab(next);
    else setInternalSubTab(next);
  };
  const [openingInput, setOpeningInput] = useState(String(openingCash));
  const [cashTallyOpen, setCashTallyOpen] = useState(false);

  useEffect(() => {
    setOpeningInput(String(openingCash));
  }, [openingCash]);

  useEffect(() => {
    if (openCashTallyNonce && openCashTallyNonce > 0) {
      setCashTallyOpen(true);
    }
  }, [openCashTallyNonce]);

  const [expTitle, setExpTitle] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expCategory, setExpCategory] = useState<'expense' | 'cash-in' | 'cash-out'>('expense');
  const [expMode, setExpMode] = useState<'cash' | 'upi'>('cash');

  // 1. GSTR-1 Output Tax (Sales - Sales Returns), GSTR-2 Input ITC (Purchases - Debit Notes), GSTR-3B Net Liability
  const gstReport = useMemo(() => {
    const medMap = new Map<string, Medicine>();
    medicines.forEach((m) => medMap.set(m.id, m));

    const batchMap = new Map<string, MedicineBatch>();
    batches.forEach((b) => batchMap.set(b.id, b));

    const outputSlabs = new Map<number, { gross: number; taxable: number; cgst: number; sgst: number }>();
    const inputSlabs = new Map<number, { gross: number; taxable: number; cgst: number; sgst: number }>();
    GST_SLABS.forEach((r) => {
      outputSlabs.set(r, { gross: 0, taxable: 0, cgst: 0, sgst: 0 });
      inputSlabs.set(r, { gross: 0, taxable: 0, cgst: 0, sgst: 0 });
    });

    const addOutput = (rate: number, grossAmt: number) => {
      const bucket = outputSlabs.get(rate) ?? outputSlabs.get(12)!;
      const taxable = rate > 0 ? grossAmt / (1 + rate / 100) : grossAmt;
      const tax = grossAmt - taxable;
      bucket.gross = round2(bucket.gross + grossAmt);
      bucket.taxable = round2(bucket.taxable + taxable);
      bucket.cgst = round2(bucket.cgst + tax / 2);
      bucket.sgst = round2(bucket.sgst + tax / 2);
    };

    const addInput = (rate: number, taxableAmt: number, grossAmt: number) => {
      const bucket = inputSlabs.get(rate) ?? inputSlabs.get(12)!;
      const tax = Math.max(0, grossAmt - taxableAmt);
      bucket.gross = round2(bucket.gross + grossAmt);
      bucket.taxable = round2(bucket.taxable + taxableAmt);
      bucket.cgst = round2(bucket.cgst + tax / 2);
      bucket.sgst = round2(bucket.sgst + tax / 2);
    };

    // Sales Output
    sales.forEach((bill) => {
      if (bill.items && bill.items.length > 0) {
        bill.items.forEach((it) => {
          const med = medMap.get(it.medicineId);
          const bat = it.batchId ? batchMap.get(it.batchId) : undefined;
          const rate = it.gstPct ?? bat?.batchGstRate ?? med?.gstPct ?? 12;
          addOutput(rate, it.soldAmount);
        });
      } else {
        addOutput(12, bill.netRevenue);
      }
    });

    // Subtract Sales Returns (Credit Notes) from Output GST
    salesReturns.forEach((ret) => {
      ret.items.forEach((it) => {
        addOutput(it.gstPct, -it.refundAmount);
      });
    });

    // Purchase Input ITC from Inventory / GRN batches
    batches.forEach((bat) => {
      const med = medMap.get(bat.medicineId);
      const rate = bat.batchGstRate ?? med?.gstPct ?? 12;
      const strips = Math.max(0, bat.stripsInStock);
      const grossPurchase =
        bat.netPurchaseAmount ??
        (bat.gstMode === 'incl'
          ? round2(bat.ptr * strips)
          : round2(bat.ptr * strips * (1 + rate / 100)));
      const taxable = rate > 0 ? round2(grossPurchase / (1 + rate / 100)) : grossPurchase;
      addInput(rate, taxable, grossPurchase);
    });

    // Subtract Debit Notes (Purchase Returns) from Input ITC
    debitNotes.forEach((dn) => {
      dn.items.forEach((it) => {
        const rate = it.gstPct;
        const taxable = rate > 0 ? round2(it.amount / (1 + rate / 100)) : it.amount;
        addInput(rate, -taxable, -it.amount);
      });
    });

    const rows = GST_SLABS.map((rate) => {
      const out = outputSlabs.get(rate)!;
      const inp = inputSlabs.get(rate)!;
      const outTax = round2(out.cgst + out.sgst);
      const inTax = round2(inp.cgst + inp.sgst);
      const netTax = round2(outTax - inTax);
      return {
        rate,
        outGross: out.gross,
        outTaxable: out.taxable,
        outCgst: out.cgst,
        outSgst: out.sgst,
        outTotalTax: outTax,
        inGross: inp.gross,
        inTaxable: inp.taxable,
        inCgst: inp.cgst,
        inSgst: inp.sgst,
        inTotalTax: inTax,
        netTax,
      };
    });

    const totals = rows.reduce(
      (acc, r) => ({
        outGross: round2(acc.outGross + r.outGross),
        outTaxable: round2(acc.outTaxable + r.outTaxable),
        outCgst: round2(acc.outCgst + r.outCgst),
        outSgst: round2(acc.outSgst + r.outSgst),
        outTotalTax: round2(acc.outTotalTax + r.outTotalTax),
        inGross: round2(acc.inGross + r.inGross),
        inTaxable: round2(acc.inTaxable + r.inTaxable),
        inCgst: round2(acc.inCgst + r.inCgst),
        inSgst: round2(acc.inSgst + r.inSgst),
        inTotalTax: round2(acc.inTotalTax + r.inTotalTax),
        netTax: round2(acc.netTax + r.netTax),
      }),
      {
        outGross: 0,
        outTaxable: 0,
        outCgst: 0,
        outSgst: 0,
        outTotalTax: 0,
        inGross: 0,
        inTaxable: 0,
        inCgst: 0,
        inSgst: 0,
        inTotalTax: 0,
        netTax: 0,
      }
    );

    return { rows, totals };
  }, [sales, salesReturns, medicines, batches, debitNotes]);

  // 2. Daybook / Cash Register ("Counter Galla")
  const daybook = useMemo(() => {
    let cashSales = 0;
    let upiSales = 0;
    let khataSales = 0;

    sales.forEach((b) => {
      if (b.tenderChannel === 'upi') {
        upiSales = round2(upiSales + b.netRevenue);
      } else if (b.tenderChannel === 'khata') {
        khataSales = round2(khataSales + b.netRevenue);
      } else {
        cashSales = round2(cashSales + b.netRevenue);
      }
    });

    let cashRefunds = 0;
    let upiRefunds = 0;
    salesReturns.forEach((r) => {
      if (r.refundMode === 'cash') cashRefunds = round2(cashRefunds + r.totalRefund);
      if (r.refundMode === 'upi') upiRefunds = round2(upiRefunds + r.totalRefund);
    });

    const todayLabel = new Date().toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });

    let cashKhataCollected = 0;
    let upiKhataCollected = 0;
    customers.forEach((c) => {
      c.transactions.forEach((tx) => {
        if (tx.type === 'payment' && tx.date === todayLabel) {
          if (tx.mode.toLowerCase().includes('cash')) {
            cashKhataCollected = round2(cashKhataCollected + tx.amount);
          } else {
            upiKhataCollected = round2(upiKhataCollected + tx.amount);
          }
        }
      });
    });

    let cashInManual = 0;
    let cashOutManual = 0;
    let upiInManual = 0;
    let upiOutManual = 0;

    daybookEntries.forEach((entry) => {
      if (entry.mode === 'cash') {
        if (entry.category === 'cash-in') cashInManual = round2(cashInManual + entry.amount);
        else cashOutManual = round2(cashOutManual + entry.amount);
      } else {
        if (entry.category === 'cash-in') upiInManual = round2(upiInManual + entry.amount);
        else upiOutManual = round2(upiOutManual + entry.amount);
      }
    });

    const netCashInDrawer = round2(
      openingCash + cashSales + cashKhataCollected + cashInManual - cashRefunds - cashOutManual
    );
    const netUpiToday = round2(upiSales + upiKhataCollected + upiInManual - upiRefunds - upiOutManual);

    const totalReceivables = round2(customers.reduce((s, c) => s + c.khataBalance, 0));
    const totalPayables = round2(
      stockists.reduce((s, sk) => s + Math.max(0, sk.amount - sk.paidAmount), 0)
    );

    return {
      cashSales,
      upiSales,
      khataSales,
      cashRefunds,
      upiRefunds,
      cashKhataCollected,
      upiKhataCollected,
      cashInManual,
      cashOutManual,
      netCashInDrawer,
      netUpiToday,
      totalReceivables,
      totalPayables,
    };
  }, [sales, salesReturns, customers, stockists, daybookEntries, openingCash]);

  const handleDownloadGstCsv = () => {
    const lines = [
      'Section,GST_Slab,Taxable_Value,CGST,SGST,Total_GST,Gross_Amount',
      ...gstReport.rows.map(
        (r) =>
          `GSTR-1 Output (Sales),${r.rate}%,${r.outTaxable},${r.outCgst},${r.outSgst},${r.outTotalTax},${r.outGross}`
      ),
      ...gstReport.rows.map(
        (r) =>
          `GSTR-2 Input ITC (Purchase),${r.rate}%,${r.inTaxable},${r.inCgst},${r.inSgst},${r.inTotalTax},${r.inGross}`
      ),
      `GSTR-3B Net Tax Payable (Output - ITC),ALL,${round2(
        gstReport.totals.outTaxable - gstReport.totals.inTaxable
      )},${round2(gstReport.totals.outCgst - gstReport.totals.inCgst)},${round2(
        gstReport.totals.outSgst - gstReport.totals.inSgst
      )},${gstReport.totals.netTax},${round2(gstReport.totals.outGross - gstReport.totals.inGross)}`,
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gupta-medicals-gstr-summary-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleAddEntry = (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseFloat(expAmount);
    if (!expTitle.trim() || !Number.isFinite(amt) || amt <= 0) return;
    onAddDaybookEntry({
      title: expTitle.trim(),
      category: expCategory,
      mode: expMode,
      amount: round2(amt),
    });
    setExpTitle('');
    setExpAmount('');
  };

  return (
    <div className="max-w-[1440px] w-full mx-auto px-3 md:px-6 py-4 flex flex-col gap-3">
      {/* Header + Sub-tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div>
          <h1 className="text-[20px] font-bold text-primary">
            GST Filing Reports &amp; Counter Cash Daybook
          </h1>
          <p className="font-mono text-[11px] text-on-surface-variant tabular-nums">
            GSTR-1 Output · GSTR-2 Purchase ITC · GSTR-3B Net Liability · Daily Galla Cash &amp; Expenses
          </p>
        </div>

        <div className="grid grid-cols-2 sm:inline-flex p-0.5 rounded-lg bg-slate-100 border border-slate-200/80 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setSubTab('gst')}
            className={`min-h-[40px] sm:min-h-[34px] px-3 py-1.5 rounded-md font-mono text-[11px] font-bold cursor-pointer text-center transition-colors ${
              subTab === 'gst'
                ? 'bg-white text-[#0b2e4e] shadow-xs'
                : 'text-slate-600 hover:text-[#0b2e4e]'
            }`}
          >
            <span className="sm:hidden">GST Reports</span>
            <span className="hidden sm:inline">GST Reports (GSTR-1/2/3B)</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('daybook')}
            className={`min-h-[40px] sm:min-h-[34px] px-3 py-1.5 rounded-md font-mono text-[11px] font-bold cursor-pointer text-center transition-colors ${
              subTab === 'daybook'
                ? 'bg-white text-[#047857] shadow-xs'
                : 'text-slate-600 hover:text-[#0b2e4e]'
            }`}
          >
            <span className="sm:hidden">Cash Daybook (Galla)</span>
            <span className="hidden sm:inline">Cash &amp; Bank Daybook (Galla)</span>
          </button>
        </div>
      </div>

      {/* TAB A: GST FILING SUMMARY */}
      {subTab === 'gst' && (
        <div className="flex flex-col gap-3 pb-6">
          {/* GSTR-3B Top Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 font-mono tabular-nums">
            <div className="p-3 rounded-xl bg-surface-container-lowest border border-outline-variant/60">
              <span className="block text-[10px] font-bold uppercase text-on-surface-variant">
                GSTR-1 Output Tax (Sales)
              </span>
              <strong className="text-[19px] text-primary mt-0.5 block">
                {formatINR(gstReport.totals.outTotalTax)}
              </strong>
              <span className="text-[10px] text-on-surface-variant">
                Net Sales {formatINR(gstReport.totals.outGross)} (After Credit Notes)
              </span>
            </div>

            <div className="p-3 rounded-xl bg-surface-container-lowest border border-outline-variant/60">
              <span className="block text-[10px] font-bold uppercase text-on-surface-variant">
                GSTR-2 Input ITC (Purchases)
              </span>
              <strong className="text-[19px] text-secondary mt-0.5 block">
                {formatINR(gstReport.totals.inTotalTax)}
              </strong>
              <span className="text-[10px] text-on-surface-variant">
                Stock Purchases {formatINR(gstReport.totals.inGross)} (After Debit Notes)
              </span>
            </div>

            <div
              className={`p-3 rounded-xl border ${
                gstReport.totals.netTax > 0
                  ? 'bg-tertiary-fixed/40 border-tertiary-fixed-dim'
                  : 'bg-emerald-50 border-emerald-300'
              }`}
            >
              <span className="block text-[10px] font-bold uppercase text-on-surface-variant">
                {gstReport.totals.netTax > 0 ? 'GSTR-3B Net Payable' : 'GSTR-3B ITC Credit'}
              </span>
              <strong
                className={`text-[19px] mt-0.5 block ${
                  gstReport.totals.netTax > 0 ? 'text-primary' : 'text-[#008f00]'
                }`}
              >
                {formatINR(Math.abs(gstReport.totals.netTax))}
              </strong>
              <span className="text-[10px] text-on-surface-variant">
                {gstReport.totals.netTax > 0 ? 'Output Tax > Input ITC' : 'Excess Input Credit'}
              </span>
            </div>

            <div className="p-3 rounded-xl bg-surface-container-lowest border border-outline-variant/60 flex flex-col justify-between gap-2">
              <div>
                <span className="block text-[10px] font-bold uppercase text-on-surface-variant">
                  CA / Portal Export
                </span>
                <span className="text-[10px] text-on-surface-variant">
                  HSN &amp; Tax Slab Sheet
                </span>
              </div>
              <button
                type="button"
                onClick={handleDownloadGstCsv}
                className="min-h-[38px] px-3 py-1.5 rounded-lg bg-primary text-on-primary font-bold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer hover:bg-primary-container"
              >
                <span className="material-symbols-outlined text-[16px]">download</span>
                <span>Download GSTR CSV</span>
              </button>
            </div>
          </div>

          {/* GSTR-1 Output Slab Table */}
          <div className="rounded-xl bg-surface-container-lowest border border-outline-variant/60 overflow-hidden">
            <div className="px-4 py-2.5 bg-surface-container-low border-b border-outline-variant/40 flex flex-wrap items-center justify-between gap-1">
              <span className="font-mono text-[12px] font-bold text-primary">
                GSTR-1 · Output Tax Breakdown
              </span>
              <span className="font-mono text-[10px] text-on-surface-variant">
                {sales.length} Invoices · {salesReturns.length} Credit Notes
              </span>
            </div>
            {/* Mobile Slab Cards */}
            <div className="md:hidden divide-y divide-outline-variant/40 font-mono text-[12px] tabular-nums">
              {gstReport.rows.map((r) => (
                <div key={`m-out-${r.rate}`} className="p-3 flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <span className="px-2 py-0.5 rounded bg-primary-fixed text-primary font-bold text-[11px]">
                      {r.rate}% GST Slab
                    </span>
                    <span className="font-extrabold text-primary text-[14px]">
                      {formatINR(r.outGross)}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-on-surface-variant">
                    <div className="flex justify-between">
                      <span>Taxable:</span>
                      <strong className="text-on-surface">{formatINR(r.outTaxable)}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Total GST:</span>
                      <strong className="text-primary">{formatINR(r.outTotalTax)}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span>CGST:</span>
                      <span>{formatINR(r.outCgst)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>SGST:</span>
                      <span>{formatINR(r.outSgst)}</span>
                    </div>
                  </div>
                </div>
              ))}
              <div className="p-3 bg-surface-container flex items-center justify-between font-bold text-primary">
                <div>
                  <div className="text-[11px] uppercase">Total Output</div>
                  <div className="text-[10px] text-on-surface-variant font-normal">
                    Taxable {formatINR(gstReport.totals.outTaxable)} · GST {formatINR(gstReport.totals.outTotalTax)}
                  </div>
                </div>
                <div className="text-[15px]">{formatINR(gstReport.totals.outGross)}</div>
              </div>
            </div>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse font-mono text-[12px] tabular-nums">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-[11px] font-bold uppercase">
                    <th className="py-2.5 px-3">GST Slab</th>
                    <th className="py-2.5 px-3 text-right">Taxable Value</th>
                    <th className="py-2.5 px-3 text-right">CGST</th>
                    <th className="py-2.5 px-3 text-right">SGST</th>
                    <th className="py-2.5 px-3 text-right">Total Output GST</th>
                    <th className="py-2.5 px-3 text-right">Gross Sale</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {gstReport.rows.map((r) => (
                    <tr key={`out-${r.rate}`} className="hover:bg-surface-container-low">
                      <td className="py-2 px-3 font-bold text-primary">{r.rate}% GST</td>
                      <td className="py-2 px-3 text-right">{formatINR(r.outTaxable)}</td>
                      <td className="py-2 px-3 text-right">{formatINR(r.outCgst)}</td>
                      <td className="py-2 px-3 text-right">{formatINR(r.outSgst)}</td>
                      <td className="py-2 px-3 text-right font-bold text-primary">
                        {formatINR(r.outTotalTax)}
                      </td>
                      <td className="py-2 px-3 text-right font-bold">{formatINR(r.outGross)}</td>
                    </tr>
                  ))}
                  <tr className="bg-surface-container font-bold text-primary">
                    <td className="py-2.5 px-3">Total Output</td>
                    <td className="py-2.5 px-3 text-right">{formatINR(gstReport.totals.outTaxable)}</td>
                    <td className="py-2.5 px-3 text-right">{formatINR(gstReport.totals.outCgst)}</td>
                    <td className="py-2.5 px-3 text-right">{formatINR(gstReport.totals.outSgst)}</td>
                    <td className="py-2.5 px-3 text-right">{formatINR(gstReport.totals.outTotalTax)}</td>
                    <td className="py-2.5 px-3 text-right">{formatINR(gstReport.totals.outGross)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* GSTR-2 Purchase ITC Slab Table */}
          <div className="rounded-xl bg-surface-container-lowest border border-outline-variant/60 overflow-hidden">
            <div className="px-4 py-2.5 bg-surface-container-low border-b border-outline-variant/40 flex flex-wrap items-center justify-between gap-1">
              <span className="font-mono text-[12px] font-bold text-secondary">
                GSTR-2 · Purchase Input ITC Breakdown
              </span>
              <span className="font-mono text-[10px] text-on-surface-variant">
                {batches.length} Batches · {debitNotes.length} Debit Notes
              </span>
            </div>
            {/* Mobile Slab Cards */}
            <div className="md:hidden divide-y divide-outline-variant/40 font-mono text-[12px] tabular-nums">
              {gstReport.rows.map((r) => (
                <div key={`m-in-${r.rate}`} className="p-3 flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <span className="px-2 py-0.5 rounded bg-secondary-container text-on-secondary-container font-bold text-[11px]">
                      {r.rate}% GST Slab
                    </span>
                    <span className="font-extrabold text-secondary text-[14px]">
                      {formatINR(r.inGross)}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-on-surface-variant">
                    <div className="flex justify-between">
                      <span>Taxable:</span>
                      <strong className="text-on-surface">{formatINR(r.inTaxable)}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Input ITC:</span>
                      <strong className="text-secondary">{formatINR(r.inTotalTax)}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span>CGST ITC:</span>
                      <span>{formatINR(r.inCgst)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>SGST ITC:</span>
                      <span>{formatINR(r.inSgst)}</span>
                    </div>
                  </div>
                </div>
              ))}
              <div className="p-3 bg-surface-container flex items-center justify-between font-bold text-secondary">
                <div>
                  <div className="text-[11px] uppercase">Total Input ITC</div>
                  <div className="text-[10px] text-on-surface-variant font-normal">
                    Taxable {formatINR(gstReport.totals.inTaxable)} · ITC {formatINR(gstReport.totals.inTotalTax)}
                  </div>
                </div>
                <div className="text-[15px]">{formatINR(gstReport.totals.inGross)}</div>
              </div>
            </div>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse font-mono text-[12px] tabular-nums">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-[11px] font-bold uppercase">
                    <th className="py-2.5 px-3">GST Slab</th>
                    <th className="py-2.5 px-3 text-right">Taxable Purchase</th>
                    <th className="py-2.5 px-3 text-right">CGST ITC</th>
                    <th className="py-2.5 px-3 text-right">SGST ITC</th>
                    <th className="py-2.5 px-3 text-right">Total Input ITC</th>
                    <th className="py-2.5 px-3 text-right">Net Purchase Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {gstReport.rows.map((r) => (
                    <tr key={`in-${r.rate}`} className="hover:bg-surface-container-low">
                      <td className="py-2 px-3 font-bold text-secondary">{r.rate}% GST</td>
                      <td className="py-2 px-3 text-right">{formatINR(r.inTaxable)}</td>
                      <td className="py-2 px-3 text-right">{formatINR(r.inCgst)}</td>
                      <td className="py-2 px-3 text-right">{formatINR(r.inSgst)}</td>
                      <td className="py-2 px-3 text-right font-bold text-secondary">
                        {formatINR(r.inTotalTax)}
                      </td>
                      <td className="py-2 px-3 text-right font-bold">{formatINR(r.inGross)}</td>
                    </tr>
                  ))}
                  <tr className="bg-surface-container font-bold text-secondary">
                    <td className="py-2.5 px-3">Total Input ITC</td>
                    <td className="py-2.5 px-3 text-right">{formatINR(gstReport.totals.inTaxable)}</td>
                    <td className="py-2.5 px-3 text-right">{formatINR(gstReport.totals.inCgst)}</td>
                    <td className="py-2.5 px-3 text-right">{formatINR(gstReport.totals.inSgst)}</td>
                    <td className="py-2.5 px-3 text-right">{formatINR(gstReport.totals.inTotalTax)}</td>
                    <td className="py-2.5 px-3 text-right">{formatINR(gstReport.totals.inGross)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB B: CASH & BANK DAYBOOK (COUNTER GALLA) */}
      {subTab === 'daybook' && (
        <div className="flex flex-col gap-3 pb-6">
          {/* Galla Summary KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 font-mono tabular-nums">
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-300">
              <span className="block text-[10px] font-bold uppercase text-emerald-800">
                Net Cash in Drawer (Galla)
              </span>
              <strong className="text-[20px] text-[#008f00] mt-0.5 block">
                {formatINR(daybook.netCashInDrawer)}
              </strong>
              <span className="text-[10px] text-emerald-900">
                Opening {formatINR(openingCash)} + Cash Sales {formatINR(daybook.cashSales)}
              </span>
            </div>

            <div className="p-3 rounded-xl bg-surface-container-lowest border border-outline-variant/60">
              <span className="block text-[10px] font-bold uppercase text-on-surface-variant">
                Net UPI / Bank Today
              </span>
              <strong className="text-[20px] text-primary mt-0.5 block">
                {formatINR(daybook.netUpiToday)}
              </strong>
              <span className="text-[10px] text-on-surface-variant">
                UPI Sales {formatINR(daybook.upiSales)} · Collections {formatINR(daybook.upiKhataCollected)}
              </span>
            </div>

            <div className="p-3 rounded-xl bg-surface-container-lowest border border-outline-variant/60">
              <span className="block text-[10px] font-bold uppercase text-on-surface-variant">
                Total Customer Khata Due
              </span>
              <strong className="text-[20px] text-error mt-0.5 block">
                {formatINR(daybook.totalReceivables)}
              </strong>
              <span className="text-[10px] text-on-surface-variant">
                Today Khata Billed: {formatINR(daybook.khataSales)}
              </span>
            </div>

            <div className="p-3 rounded-xl bg-surface-container-lowest border border-outline-variant/60">
              <span className="block text-[10px] font-bold uppercase text-on-surface-variant">
                Distributor Payables Due
              </span>
              <strong className="text-[20px] text-primary mt-0.5 block">
                {formatINR(daybook.totalPayables)}
              </strong>
              <span className="text-[10px] text-on-surface-variant">
                Pending wholesale bills
              </span>
            </div>
          </div>

          {/* Opening Cash Balance Bar + Cash Flow Breakup */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            <div className="lg:col-span-5 p-4 rounded-xl bg-surface-container-lowest border border-outline-variant/60 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-outline-variant/40">
                <span className="text-[14px] font-bold text-primary">
                  Opening Cash &amp; Counter Register
                </span>
                <div className="flex items-center gap-2 font-mono">
                  <button
                    type="button"
                    onClick={() => setCashTallyOpen(true)}
                    className="h-8 px-2.5 rounded-lg bg-[#006763] hover:bg-[#003734] text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined text-[15px]">calculate</span>
                    <span>Note Ginti</span>
                  </button>
                  <span className="text-[11px] text-on-surface-variant">Opening ₹:</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={openingInput}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
                        setOpeningInput(raw);
                        onUpdateOpeningCash(parseFloat(raw) || 0);
                      }
                    }}
                    className="w-24 h-10 md:h-8 px-2 rounded border border-outline-variant text-right font-bold text-primary text-[12px]"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1.5 font-mono text-[12px] tabular-nums">
                <div className="flex justify-between">
                  <span className="text-on-surface-variant">Opening Cash in Drawer:</span>
                  <span className="font-bold">{formatINR(openingCash)}</span>
                </div>
                <div className="flex justify-between text-[#008f00]">
                  <span>+ Cash Counter Sales:</span>
                  <span className="font-bold">+{formatINR(daybook.cashSales)}</span>
                </div>
                <div className="flex justify-between text-[#008f00]">
                  <span>+ Cash Khata Received:</span>
                  <span className="font-bold">+{formatINR(daybook.cashKhataCollected)}</span>
                </div>
                <div className="flex justify-between text-[#008f00]">
                  <span>+ Other Cash In:</span>
                  <span className="font-bold">+{formatINR(daybook.cashInManual)}</span>
                </div>
                <div className="flex justify-between text-red-700">
                  <span>- Cash Sales Refunds:</span>
                  <span className="font-bold">-{formatINR(daybook.cashRefunds)}</span>
                </div>
                <div className="flex justify-between text-red-700">
                  <span>- Cash Expenses &amp; Payouts:</span>
                  <span className="font-bold">-{formatINR(daybook.cashOutManual)}</span>
                </div>
                <div className="flex justify-between pt-2 mt-1 border-t border-outline-variant/50 text-[14px] font-bold text-primary">
                  <span>Closing Cash in Galla:</span>
                  <span className="text-[#008f00]">{formatINR(daybook.netCashInDrawer)}</span>
                </div>
              </div>
            </div>

            {/* Add Expense / Cash In / Cash Out Form + Ledger */}
            <div className="lg:col-span-7 p-4 rounded-xl bg-surface-container-lowest border border-outline-variant/60 flex flex-col gap-3">
              <div className="text-[14px] font-bold text-primary">
                Add Daily Expense / Cash Payout / Cash Deposit
              </div>
              <form onSubmit={handleAddEntry} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <input
                  type="text"
                  value={expTitle}
                  onChange={(e) => setExpTitle(e.target.value)}
                  placeholder="Reason (e.g. Shop Tea, Courier, Staff Advance, Supplier Cash)"
                  className="sm:col-span-5 h-10 md:h-9 px-3 rounded-lg border border-outline-variant/70 bg-surface-container-low text-[12px]"
                  required
                />
                <div className="grid grid-cols-2 sm:contents gap-2">
                  <select
                    value={expCategory}
                    onChange={(e) =>
                      setExpCategory(e.target.value as 'expense' | 'cash-in' | 'cash-out')
                    }
                    className="sm:col-span-3 h-10 md:h-9 px-2 rounded-lg border border-outline-variant/70 bg-surface-container-low font-mono text-[11px] font-bold"
                  >
                    <option value="expense">Expense (-)</option>
                    <option value="cash-out">Cash Out / Bank (-)</option>
                    <option value="cash-in">Cash Added (+)</option>
                  </select>
                  <select
                    value={expMode}
                    onChange={(e) => setExpMode(e.target.value as 'cash' | 'upi')}
                    className="sm:col-span-2 h-10 md:h-9 px-2 rounded-lg border border-outline-variant/70 bg-surface-container-low font-mono text-[11px] font-bold"
                  >
                    <option value="cash">Cash</option>
                    <option value="upi">UPI</option>
                  </select>
                </div>
                <div className="sm:col-span-2 flex gap-1.5">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={expAmount}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw === '' || /^\d*\.?\d*$/.test(raw)) setExpAmount(raw);
                    }}
                    placeholder="₹ Amt"
                    className="w-full h-10 md:h-9 px-2.5 rounded-lg border border-outline-variant/70 bg-surface-container-low font-mono text-[12px] font-bold text-right"
                    required
                  />
                  <button
                    type="submit"
                    className="h-10 md:h-9 px-4 sm:px-3 rounded-lg bg-primary text-on-primary font-mono text-[11px] font-bold cursor-pointer shrink-0"
                  >
                    Add
                  </button>
                </div>
              </form>

              <div className="border-t border-outline-variant/40 pt-2">
                {daybookEntries.length === 0 ? (
                  <p className="text-[12px] text-on-surface-variant py-3 text-center bg-surface-container-low rounded-lg">
                    No manual expenses or cash adjustments logged today.
                  </p>
                ) : (
                  <div className="divide-y divide-outline-variant/30 max-h-60 overflow-y-auto">
                    {daybookEntries.map((entry) => {
                      const isIn = entry.category === 'cash-in';
                      return (
                        <div
                          key={entry.id}
                          className="py-2 flex items-center justify-between gap-2 font-mono text-[12px] tabular-nums"
                        >
                          <div className="min-w-0">
                            <div className="font-sans font-bold text-on-surface truncate">
                              {entry.title}
                            </div>
                            <div className="text-[10px] text-on-surface-variant">
                              {entry.timeLabel} · {entry.mode.toUpperCase()} ·{' '}
                              {entry.category === 'cash-in'
                                ? 'Cash In'
                                : entry.category === 'cash-out'
                                ? 'Cash Out'
                                : 'Shop Expense'}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`font-bold ${isIn ? 'text-[#008f00]' : 'text-red-700'}`}
                            >
                              {isIn ? '+' : '-'}
                              {formatINR(entry.amount)}
                            </span>
                            <button
                              type="button"
                              onClick={() => onDeleteDaybookEntry(entry.id)}
                              aria-label="Delete daybook entry"
                              className="min-w-[40px] min-h-[40px] md:min-w-0 md:min-h-0 flex items-center justify-center p-1 text-outline hover:text-error cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[18px] md:text-[16px]">delete</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <CashTallyModal
        isOpen={cashTallyOpen}
        onClose={() => setCashTallyOpen(false)}
        expectedCashInDrawer={daybook.netCashInDrawer}
        onSaveOpeningCash={(nextAmt) => {
          onUpdateOpeningCash(nextAmt);
          setOpeningInput(String(nextAmt));
        }}
        onLogCashAdjustment={(diffAmt) => {
          onAddDaybookEntry({
            title: diffAmt >= 0 ? 'Galla Note Ginti Excess Adjustment' : 'Galla Note Ginti Short Adjustment',
            category: diffAmt >= 0 ? 'cash-in' : 'cash-out',
            mode: 'cash',
            amount: round2(Math.abs(diffAmt)),
          });
        }}
      />
    </div>
  );
};
