import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Customer,
  Medicine,
  MedicineBatch,
  StockistPayable,
  TabId,
} from '../types/pharmacy';
import { formatINR, getDaysToExpiry } from '../utils/billing';

export type QuickActionId =
  | 'new-sale'
  | 'upload-bill'
  | 'customer-khata'
  | 'cash-tally'
  | 'expiry-watch'
  | 'gst-reports'
  | 'purchased-bills'
  | 'salt-finder'
  | 'expiry-returns'
  | 'stock-audit'
  | 'drug-safety'
  | 'price-alerts'
  | 'monthly-analytics'
  | 'activity-log';

interface QuickFinderModalProps {
  isOpen: boolean;
  onClose: () => void;
  medicines: Medicine[];
  batches: MedicineBatch[];
  customers: Customer[];
  stockists: StockistPayable[];
  blockExpiredBatchSale?: boolean;
  onAddToBill: (medicineId: string, batchId: string) => void;
  onNavigateTab: (tab: TabId) => void;
  onTriggerAction: (action: QuickActionId) => void;
}

interface SpeechRecLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

function getSpeechRecCtor(): (new () => SpeechRecLike) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecLike;
    webkitSpeechRecognition?: new () => SpeechRecLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const SHOP_TASKS: Array<{
  id: QuickActionId;
  title: string;
  hint: string;
  icon: string;
  keywords: string;
}> = [
  {
    id: 'new-sale',
    title: 'Naya Bill Banao (POS Sale)',
    hint: 'Retail / Wholesale bill, Cash, UPI ya Udhaar',
    icon: 'point_of_sale',
    keywords: 'bill sale naya pos bechna dawai invoice counter customer retail wholesale',
  },
  {
    id: 'upload-bill',
    title: 'Bill Photo Se Stock Chadhayein',
    hint: 'Distributor ke kagaz bill ka photo khinch kar stock add karein',
    icon: 'upload_file',
    keywords: 'photo upload purchase bill parcha scan stock chadhana grn distributor',
  },
  {
    id: 'cash-tally',
    title: 'Galla Close & Note Ginti',
    hint: '500/200/100 note ginkar galla hisab milayein',
    icon: 'calculate',
    keywords: 'galla note ginti cash tally day close counter opening drawer hisab',
  },
  {
    id: 'customer-khata',
    title: 'Customer Udhaar / Khata',
    hint: 'Baki paise jama karein ya WhatsApp reminder bhejein',
    icon: 'groups_2',
    keywords: 'udhaar khata customer party balance jama vasooli whatsapp reminder',
  },
  {
    id: 'expiry-watch',
    title: 'Near-Expiry & Kharab Stock',
    hint: '90 din mein expire hone wali dawai check ya return karein',
    icon: 'event_busy',
    keywords: 'expiry expired near kharab stock return debit note clearance',
  },
  {
    id: 'monthly-analytics',
    title: 'Monthly Profit & Graphs',
    hint: 'Mahine ki Sale, Profit, Maal aur Overall alag-alag graph dekhein',
    icon: 'trending_up',
    keywords: 'month monthly profit sale graph chart maal overall report kamai hisab',
  },
  {
    id: 'gst-reports',
    title: 'GST Return & Daily Cashbook',
    hint: 'GSTR-1/2/3B aur roz ka kharch hisab dekhein',
    icon: 'analytics',
    keywords: 'gst gstr report tax daybook kharch cashbook',
  },
  {
    id: 'purchased-bills',
    title: 'Distributor Bills & Settle',
    hint: 'Stockist ke baki bill aur payment settle karein',
    icon: 'local_shipping',
    keywords: 'distributor stockist supplier payable settle payment due purchase',
  },
  {
    id: 'salt-finder',
    title: 'Salt / Substitute Finder',
    hint: 'Same salt ki doosri sasti ya available dawai dhoondhein',
    icon: 'biotech',
    keywords: 'salt formula substitute generic sasti dawai composition',
  },
  {
    id: 'expiry-returns',
    title: 'Expiry Returns & Claim Tracker',
    hint: 'Distributor-wise return sheet, WhatsApp & Debit Note claims',
    icon: 'assignment_return',
    keywords: 'expiry return claim debit note distributor stockist whatsapp near expiry',
  },
  {
    id: 'stock-audit',
    title: 'Stock Audit & Rack Tally',
    hint: 'Rack-wise physical strips count aur shortage mismatch milayein',
    icon: 'fact_check',
    keywords: 'audit tally physical count rack shortage mismatch verify stock',
  },
  {
    id: 'drug-safety',
    title: 'Salt Safety & Drug Interaction',
    hint: 'Duplicate salt (overdose risk) ya risky combination check karein',
    icon: 'health_and_safety',
    keywords: 'safety interaction duplicate salt overdose combination warning',
  },
  {
    id: 'price-alerts',
    title: 'Margins & Dead Stock',
    hint: 'Low margin alerts, better-margin swaps & bina bike atka paisa',
    icon: 'monitoring',
    keywords: 'margin loss profit swap dead stock slow moving capital alert',
  },
  {
    id: 'activity-log',
    title: 'Activity & Audit Log',
    hint: 'Bills, edits, stock audit aur staff actions ki history dekhein',
    icon: 'history',
    keywords: 'activity log history staff audit changes edit track',
  },
];

export const QuickFinderModal: React.FC<QuickFinderModalProps> = ({
  isOpen,
  onClose,
  medicines,
  batches,
  customers,
  stockists,
  blockExpiredBatchSale = true,
  onAddToBill,
  onNavigateTab,
  onTriggerAction,
}) => {
  const [query, setQuery] = useState('');
  const [listening, setListening] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<SpeechRecLike | null>(null);
  const speechSupported = useMemo(() => Boolean(getSpeechRecCtor()), []);

  useEffect(() => {
    if (!isOpen) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    setQuery('');
    const t = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => {
      window.clearTimeout(t);
      recognitionRef.current?.stop();
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onClose]);

  const toggleVoice = () => {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const Ctor = getSpeechRecCtor();
    if (!Ctor) return;
    try {
      const rec = new Ctor();
      rec.lang = 'en-IN';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (ev) => {
        const transcript = ev.results?.[0]?.[0]?.transcript?.trim() ?? '';
        if (transcript) {
          setQuery(transcript);
        }
        setListening(false);
      };
      rec.onerror = () => setListening(false);
      rec.onend = () => setListening(false);
      recognitionRef.current = rec;
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
    }
  };

  const q = query.trim().toLowerCase();

  const matchingTasks = useMemo(() => {
    if (!q) return SHOP_TASKS.slice(0, 6);
    return SHOP_TASKS.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.hint.toLowerCase().includes(q) ||
        t.keywords.toLowerCase().includes(q)
    );
  }, [q]);

  const matchingMedicines = useMemo(() => {
    if (!q) return [];
    const out: Array<{
      med: Medicine;
      batch: MedicineBatch | undefined;
      totalStrips: number;
      expiredOnly: boolean;
    }> = [];
    for (const med of medicines) {
      const hit =
        med.name.toLowerCase().includes(q) ||
        med.salt.toLowerCase().includes(q) ||
        med.rack.toLowerCase().includes(q) ||
        med.barcode.toLowerCase().includes(q);
      if (!hit) continue;
      const medBatches = batches.filter(
        (b) =>
          b.medicineId === med.id &&
          b.stripsInStock > 0 &&
          b.status !== 'returned' &&
          b.status !== 'quarantined'
      );
      const sellable = medBatches.filter(
        (b) => !blockExpiredBatchSale || getDaysToExpiry(b.expiryDate) > 0
      );
      const primary = sellable[0] ?? medBatches[0];
      const totalStrips = medBatches.reduce((s, b) => s + b.stripsInStock, 0);
      out.push({
        med,
        batch: primary,
        totalStrips,
        expiredOnly: medBatches.length > 0 && sellable.length === 0,
      });
      if (out.length >= 8) break;
    }
    return out;
  }, [q, medicines, batches, blockExpiredBatchSale]);

  const matchingCustomers = useMemo(() => {
    if (!q) return [];
    return customers
      .filter(
        (c) =>
          c.id !== 'cust-walkin' &&
          (c.name.toLowerCase().includes(q) || c.phone.includes(q))
      )
      .slice(0, 5);
  }, [q, customers]);

  const matchingSuppliers = useMemo(() => {
    if (!q) return [];
    const seen = new Map<string, { name: string; due: number; bills: number }>();
    for (const s of stockists) {
      if (
        !s.supplierName.toLowerCase().includes(q) &&
        !s.invoiceNo.toLowerCase().includes(q)
      ) {
        continue;
      }
      const key = s.supplierName.trim().toLowerCase();
      const prev = seen.get(key) ?? { name: s.supplierName, due: 0, bills: 0 };
      const due = Math.max(0, s.amount - s.paidAmount);
      seen.set(key, { name: prev.name, due: prev.due + due, bills: prev.bills + 1 });
    }
    return Array.from(seen.values()).slice(0, 4);
  }, [q, stockists]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Quick Search & Shop Assistant"
      className="no-print fixed inset-0 z-50 flex items-start justify-center pt-10 sm:pt-16 px-3 bg-slate-950/50 md:backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl bg-white rounded-2xl border border-[#BCC9C7] shadow-2xl overflow-hidden flex flex-col max-h-[82vh]">
        {/* Search Input Header */}
        <div className="px-4 py-3 border-b border-slate-200 flex items-center gap-2.5 bg-[#F6FAF9]">
          <span className="material-symbols-outlined text-[22px] text-[#006763] shrink-0">
            search
          </span>
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Dawai, Salt, Rack, Customer, ya Kaam likhein / bolein..."
            className="flex-1 min-w-0 h-10 bg-transparent text-[15px] font-medium text-[#171D1C] placeholder:text-slate-400 focus:outline-none"
          />
          {speechSupported && (
            <button
              type="button"
              onClick={toggleVoice}
              title={listening ? 'Sun raha hoon... Stop' : 'Bolkar dhoondhein (Voice Search)'}
              aria-label="Voice search"
              className={`min-h-[38px] px-2.5 rounded-xl flex items-center gap-1 text-[12px] font-semibold cursor-pointer transition-colors shrink-0 ${
                listening
                  ? 'bg-red-600 text-white'
                  : 'bg-white border border-slate-200 text-[#0b2e4e] hover:bg-slate-100'
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">
                {listening ? 'graphic_eq' : 'mic'}
              </span>
              <span className="hidden sm:inline">{listening ? 'Bolein...' : 'Bolkar'}</span>
            </button>
          )}
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]">close</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-2 py-1 rounded-md border border-slate-200 bg-white font-mono text-[11px] font-semibold text-slate-500 hover:text-slate-800 cursor-pointer shrink-0"
          >
            Esc
          </button>
        </div>

        {/* Results Body */}
        <div className="overflow-y-auto p-3 sm:p-4 flex flex-col gap-4">
          {/* Quick Tasks */}
          {matchingTasks.length > 0 && (
            <section>
              <h3 className="px-1 pb-2 text-[11px] font-semibold text-slate-500">
                {q ? 'Matching Actions' : 'Rozana ke Aasaan Kaam (1-Tap)'}
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {matchingTasks.map((task) => (
                  <button
                    key={task.id}
                    type="button"
                    onClick={() => {
                      onClose();
                      onTriggerAction(task.id);
                    }}
                    className="p-3 rounded-xl border border-slate-200 hover:border-[#006763] hover:bg-[#F6FAF9] text-left flex items-center gap-3 transition-colors cursor-pointer"
                  >
                    <span className="w-9 h-9 rounded-lg bg-[#E6F3F1] text-[#003734] flex items-center justify-center shrink-0">
                      <span className="material-symbols-outlined text-[20px]">{task.icon}</span>
                    </span>
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-[#171D1C] truncate">
                        {task.title}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate mt-0.5">{task.hint}</div>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Medicines in Stock */}
          {matchingMedicines.length > 0 && (
            <section>
              <h3 className="px-1 pb-2 text-[11px] font-semibold text-slate-500">
                Stock Mein Dawai ({matchingMedicines.length})
              </h3>
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                {matchingMedicines.map(({ med, batch, totalStrips, expiredOnly }) => (
                  <div
                    key={med.id}
                    className="px-3.5 py-2.5 bg-white hover:bg-[#F6FAF9] flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[13.5px] font-bold text-[#0b2e4e] truncate">
                          {med.name}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 shrink-0">
                          Rack {med.rack}
                        </span>
                      </div>
                      <div className="text-[11.5px] text-slate-500 truncate">
                        {med.salt} ·{' '}
                        <span className="font-mono tabular-nums">
                          {totalStrips > 0 ? `${totalStrips} Strip` : 'Out of Stock'}
                        </span>
                        {batch ? ` · MRP ${formatINR(batch.mrp)} · Exp ${batch.expiry}` : ''}
                      </div>
                    </div>
                    {batch && !expiredOnly ? (
                      <button
                        type="button"
                        onClick={() => {
                          onAddToBill(med.id, batch.id);
                          onClose();
                        }}
                        className="min-h-[36px] px-3 rounded-lg bg-[#006763] hover:bg-[#003734] text-white font-mono text-[11.5px] font-bold cursor-pointer shrink-0 whitespace-nowrap"
                      >
                        + Bill
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onNavigateTab('medicine-and-stock');
                        }}
                        className="min-h-[36px] px-3 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-mono text-[11px] font-semibold cursor-pointer shrink-0 whitespace-nowrap"
                      >
                        {expiredOnly ? 'Expired' : 'Stock View'}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Customers (Khata) */}
          {matchingCustomers.length > 0 && (
            <section>
              <h3 className="px-1 pb-2 text-[11px] font-semibold text-slate-500">
                Customer Khata ({matchingCustomers.length})
              </h3>
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                {matchingCustomers.map((cust) => (
                  <button
                    key={cust.id}
                    type="button"
                    onClick={() => {
                      onClose();
                      onTriggerAction('customer-khata');
                    }}
                    className="w-full px-3.5 py-2.5 bg-white hover:bg-[#F6FAF9] text-left flex items-center justify-between gap-3 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-[13px] font-bold text-[#171D1C] truncate">
                        {cust.name}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono">{cust.phone}</div>
                    </div>
                    <span
                      className={`font-mono text-[12.5px] font-bold tabular-nums shrink-0 ${
                        cust.khataBalance > 0 ? 'text-red-700' : 'text-[#047857]'
                      }`}
                    >
                      {cust.khataBalance > 0
                        ? `Due ${formatINR(cust.khataBalance, false)}`
                        : 'Clear ✓'}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Distributors */}
          {matchingSuppliers.length > 0 && (
            <section>
              <h3 className="px-1 pb-2 text-[11px] font-semibold text-slate-500">
                Distributors ({matchingSuppliers.length})
              </h3>
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                {matchingSuppliers.map((sup) => (
                  <button
                    key={sup.name}
                    type="button"
                    onClick={() => {
                      onClose();
                      onTriggerAction('purchased-bills');
                    }}
                    className="w-full px-3.5 py-2.5 bg-white hover:bg-[#F6FAF9] text-left flex items-center justify-between gap-3 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-[13px] font-bold text-[#171D1C] truncate">
                        {sup.name}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        {sup.bills} Bill{sup.bills > 1 ? 's' : ''}
                      </div>
                    </div>
                    <span
                      className={`font-mono text-[12.5px] font-bold tabular-nums shrink-0 ${
                        sup.due > 0 ? 'text-amber-800' : 'text-[#047857]'
                      }`}
                    >
                      {sup.due > 0 ? `Pay ${formatINR(sup.due, false)}` : 'Settled ✓'}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {q &&
            matchingTasks.length === 0 &&
            matchingMedicines.length === 0 &&
            matchingCustomers.length === 0 &&
            matchingSuppliers.length === 0 && (
              <div className="py-8 text-center text-[13px] text-slate-500">
                &ldquo;{query}&rdquo; ke liye kuch nahi mila. Dawai ka naam, customer, ya &ldquo;bill&rdquo;, &ldquo;galla&rdquo;, &ldquo;udhaar&rdquo; try karein.
              </div>
            )}
        </div>
      </div>
    </div>
  );
};
