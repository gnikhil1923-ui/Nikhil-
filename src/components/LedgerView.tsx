import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Customer,
  DebitNoteItem,
  DebitNoteRecord,
  Medicine,
  MedicineBatch,
  ScheduleH1Record,
  ShiftBillEntry,
  StockistPayable,
} from '../types/pharmacy';
import { formatINR, getDaysToExpiry, round2 } from '../utils/billing';
import { BillUploadModal } from './BillUploadModal';
import { InwardBatchPayload, NewMedicinePayload } from './StockInventoryView';
import { ExtractedBillTransferPayload, PurchaseEntryView } from './PurchaseEntryView';
import { MargAccountGroup } from '../utils/ledgerProfiles';
import { DRAFT_KEYS, clearFlag, hasFlag } from '../utils/draftStorage';
import { useBackInterceptor } from '../utils/backNavigation';

export type LedgerSubTab = 'khata' | 'h1-register' | 'stockists' | 'daily-sales';

export interface PurchasedNavState {
  purchasedTab: 'purchase-entry' | 'distributors' | 'all-bills' | 'debit-notes';
  selectedDistributorKey: string | null;
  selectedBillKey: string | null;
  distViewMode: 'bills' | 'products';
  selectedDateIso?: string;
}

interface LedgerViewProps {
  mode?: 'ledger' | 'purchased';
  customers: Customer[];
  h1Records: ScheduleH1Record[];
  stockists: StockistPayable[];
  medicines: Medicine[];
  batches: MedicineBatch[];
  debitNotes?: DebitNoteRecord[];
  dailySales?: ShiftBillEntry[];
  initialSubTab?: { tab: LedgerSubTab; nonce: number } | null;
  controlledSubTab?: LedgerSubTab;
  onChangeSubTab?: (tab: LedgerSubTab) => void;
  controlledPurchasedNav?: PurchasedNavState;
  onChangePurchasedNav?: (next: PurchasedNavState) => void;
  onGoBack?: () => void;
  closeModalNonce?: number;
  onReceiveCustomerPayment: (customerId: string, amount: number, mode: string) => void;
  onSettleStockist: (stockistId: string, amount: number, mode?: 'cash' | 'upi') => void;
  onStartBillForCustomer: (customerId: string) => void;
  onAddBatchToBill?: (medicineId: string, batchId: string) => void;
  onCreateDebitNote?: (
    supplierName: string,
    reason: DebitNoteRecord['reason'],
    items: DebitNoteItem[]
  ) => void;
  onBulkInwardGrn?: (items: Array<InwardBatchPayload | NewMedicinePayload>) => void;
  onOpenCreateLedger?: (opts?: {
    group?: MargAccountGroup;
    customerId?: string;
    supplierName?: string;
  }) => void;
  storeName?: string;
  storeAddress?: string;
  storePhone?: string;
  forceMobileView?: boolean;
}

interface BillItemEntry {
  med: Medicine;
  batch: MedicineBatch;
  itemAmount: number;
}

interface DistributorBillGroup {
  key: string;
  invoiceNo: string;
  invoiceDate: string;
  dueDate?: string;
  gstin?: string;
  stockistId?: string;
  amount: number;
  paidAmount: number;
  status: 'pending' | 'partial' | 'settled' | 'stock-only';
  isUnbilledGroup?: boolean;
  items: BillItemEntry[];
}

interface DistributorProductSummary {
  med: Medicine;
  batches: MedicineBatch[];
  totalPacks: number;
  totalLoose: number;
  latestBatch: MedicineBatch;
  billNumbers: string[];
}

interface DistributorAggregate {
  key: string;
  name: string;
  gstin: string;
  bills: DistributorBillGroup[];
  numberedBillCount: number;
  products: DistributorProductSummary[];
  batchCount: number;
  totalPurchaseValue: number;
  totalBalanceDue: number;
}

const MONTH_MAP: Record<string, string> = {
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

function getLocalIsoToday(offsetDays = 0): string {
  const d = new Date();
  if (offsetDays !== 0) d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function toIsoDateKey(raw?: string): string | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s) return null;
  const lower = s.toLowerCase();
  if (lower === 'today') return getLocalIsoToday(0);
  if (lower === 'yesterday') return getLocalIsoToday(-1);

  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  const monMatch = s.match(/^(\d{1,2})[\s-]+([a-zA-Z]{3,4})[\s-]+(\d{2,4})$/);
  if (monMatch) {
    const day = monMatch[1].padStart(2, '0');
    const mon = MONTH_MAP[monMatch[2].toLowerCase()];
    const yrRaw = monMatch[3];
    const yr = yrRaw.length === 2 ? `20${yrRaw}` : yrRaw;
    if (mon) return `${yr}-${mon}-${day}`;
  }

  const dmyMatch = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
  if (dmyMatch) {
    const day = dmyMatch[1].padStart(2, '0');
    const mon = dmyMatch[2].padStart(2, '0');
    const yrRaw = dmyMatch[3];
    const yr = yrRaw.length === 2 ? `20${yrRaw}` : yrRaw;
    if (Number(mon) >= 1 && Number(mon) <= 12 && Number(day) >= 1 && Number(day) <= 31) {
      return `${yr}-${mon}-${day}`;
    }
  }

  return null;
}

function formatIsoDisplayLabel(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthName = months[Number(m[2]) - 1] ?? m[2];
  return `${m[3]}-${monthName}-${m[1]}`;
}

function billMatchesIsoDate(bill: DistributorBillGroup, targetIso: string): boolean {
  if (!targetIso) return true;
  if (toIsoDateKey(bill.invoiceDate) === targetIso) return true;
  return bill.items.some((it) => toIsoDateKey(it.batch.purchaseDate) === targetIso);
}

export const LedgerView: React.FC<LedgerViewProps> = ({
  mode = 'ledger',
  customers,
  h1Records,
  stockists,
  medicines,
  batches,
  debitNotes = [],
  dailySales = [],
  initialSubTab,
  controlledSubTab,
  onChangeSubTab,
  controlledPurchasedNav,
  onChangePurchasedNav,
  onGoBack,
  closeModalNonce,
  onReceiveCustomerPayment,
  onSettleStockist,
  onStartBillForCustomer,
  onAddBatchToBill,
  onCreateDebitNote,
  onBulkInwardGrn,
  onOpenCreateLedger,
  storeName = 'Gupta Medicals',
  storeAddress = 'Madanpur, Deoria',
  storePhone = '8181811923',
  forceMobileView = false,
}) => {
  const [internalSubTab, setInternalSubTab] = useState<LedgerSubTab>('khata');
  const subTab = controlledSubTab ?? internalSubTab;
  const setSubTab = (next: LedgerSubTab) => {
    if (onChangeSubTab) onChangeSubTab(next);
    else setInternalSubTab(next);
  };

  const [internalPurchasedNav, setInternalPurchasedNav] = useState<PurchasedNavState>({
    purchasedTab: 'purchase-entry',
    selectedDistributorKey: null,
    selectedBillKey: null,
    distViewMode: 'bills',
    selectedDateIso: '',
  });
  const activePurchasedNav = controlledPurchasedNav ?? internalPurchasedNav;
  const { purchasedTab, selectedDistributorKey, selectedBillKey, distViewMode } = activePurchasedNav;
  const selectedDateIso = activePurchasedNav.selectedDateIso ?? '';

  const updatePurchasedNav = (partial: Partial<PurchasedNavState>) => {
    const next: PurchasedNavState = {
      ...activePurchasedNav,
      ...partial,
    };
    if (onChangePurchasedNav) onChangePurchasedNav(next);
    else setInternalPurchasedNav(next);
  };

  const [debitModalOpen, setDebitModalOpen] = useState(false);
  const [dnSupplier, setDnSupplier] = useState('');
  const [dnReason, setDnReason] = useState<DebitNoteRecord['reason']>('Expired');
  const [dnQtys, setDnQtys] = useState<Record<string, number>>({});
  const [search, setSearch] = useState('');
  const [expandedCustId, setExpandedCustId] = useState<string | null>(customers[1]?.id ?? null);
  const [paymentModalCust, setPaymentModalCust] = useState<Customer | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMode, setPayMode] = useState('UPI');
  const [stockistPayTarget, setStockistPayTarget] = useState<{
    stockistId: string;
    supplierName: string;
    invoiceNo: string;
    amount: number;
    paidAmount: number;
    balance: number;
  } | null>(null);
  const [stockistPayInput, setStockistPayInput] = useState('');
  const [stockistPayMode, setStockistPayMode] = useState<'cash' | 'upi'>('upi');
  const [whatsappNotice, setWhatsappNotice] = useState<string | null>(null);
  const [dailyViewMode, setDailyViewMode] = useState<'items' | 'bills'>('items');
  const [showBillUploadModal, setShowBillUploadModal] = useState<boolean>(
    () => mode === 'purchased' && hasFlag(DRAFT_KEYS.BILL_MAPPING_OPEN)
  );
  const [incomingPurchaseTransfer, setIncomingPurchaseTransfer] = useState<{
    payload: ExtractedBillTransferPayload;
    nonce: number;
  } | null>(null);
  const dateInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (initialSubTab) {
      if (onChangeSubTab) onChangeSubTab(initialSubTab.tab);
      else setInternalSubTab(initialSubTab.tab);
      if (onChangePurchasedNav) {
        onChangePurchasedNav({
          ...activePurchasedNav,
          selectedDistributorKey: null,
          selectedBillKey: null,
        });
      } else {
        setInternalPurchasedNav((prev) => ({
          ...prev,
          selectedDistributorKey: null,
          selectedBillKey: null,
        }));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSubTab]);

  useBackInterceptor(Boolean(paymentModalCust), () => setPaymentModalCust(null));
  useBackInterceptor(debitModalOpen, () => setDebitModalOpen(false));
  useBackInterceptor(Boolean(stockistPayTarget), () => setStockistPayTarget(null));

  useEffect(() => {
    if (closeModalNonce) {
      setDebitModalOpen(false);
      setPaymentModalCust(null);
      setStockistPayTarget(null);
      clearFlag(DRAFT_KEYS.BILL_MAPPING_OPEN);
      setShowBillUploadModal(false);
    }
  }, [closeModalNonce]);

  useEffect(() => {
    if (mode !== 'purchased') return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || showBillUploadModal || debitModalOpen) return;
      if (e.altKey && (e.key === 'u' || e.key === 'U')) {
        e.preventDefault();
        setShowBillUploadModal(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode, showBillUploadModal, debitModalOpen]);

  const effectiveSubTab: LedgerSubTab = mode === 'purchased' ? 'stockists' : subTab === 'stockists' ? 'khata' : subTab;

  const totalUdhaarReceivable = useMemo(
    () => customers.reduce((sum, c) => sum + c.khataBalance, 0),
    [customers]
  );

  const totalStockistPending = useMemo(
    () => stockists.reduce((sum, s) => sum + Math.max(0, s.amount - s.paidAmount), 0),
    [stockists]
  );

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers
      .filter((c) => c.id !== 'cust-walkin')
      .filter(
        (c) =>
          !q ||
          c.name.toLowerCase().includes(q) ||
          c.phone.includes(q)
      );
  }, [customers, search]);

  const filteredH1 = useMemo(() => {
    const q = search.trim().toLowerCase();
    return h1Records.filter(
      (r) =>
        !q ||
        r.patientName.toLowerCase().includes(q) ||
        r.doctorName.toLowerCase().includes(q) ||
        r.medicineName.toLowerCase().includes(q) ||
        r.invoiceNo.toLowerCase().includes(q)
    );
  }, [h1Records, search]);

  // Build unified Distributor directory linking every distributor -> their Bills & Items + Products Supplied
  const distributorsList = useMemo(() => {
    const medMap = new Map<string, Medicine>();
    medicines.forEach((m) => medMap.set(m.id, m));

    const map = new Map<
      string,
      {
        key: string;
        name: string;
        gstin: string;
        payables: StockistPayable[];
        batchEntries: Array<{ med: Medicine; batch: MedicineBatch }>;
      }
    >();

    const getOrCreate = (rawName: string) => {
      const display = rawName.trim() || 'Wholesale Stockist';
      const key = display.toLowerCase();
      let entry = map.get(key);
      if (!entry) {
        entry = {
          key,
          name: display,
          gstin: '',
          payables: [],
          batchEntries: [],
        };
        map.set(key, entry);
      }
      return entry;
    };

    stockists.forEach((stk) => {
      const entry = getOrCreate(stk.supplierName);
      entry.payables.push(stk);
      if (!entry.gstin && stk.gstin && stk.gstin !== 'N/A') {
        entry.gstin = stk.gstin;
      }
    });

    batches.forEach((batch) => {
      const med = medMap.get(batch.medicineId);
      if (!med) return;
      const entry = getOrCreate(batch.supplierName);
      entry.batchEntries.push({ med, batch });
    });

    const result: DistributorAggregate[] = [];

    map.forEach((entry) => {
      const billMap = new Map<string, DistributorBillGroup>();

      // 1. Seed bills from StockistPayable records
      entry.payables.forEach((stk) => {
        if (stk.invoiceNo === 'LEDGER-MASTER' && stk.amount === 0) return;
        const billKey = stk.invoiceNo.trim().toLowerCase();
        billMap.set(billKey, {
          key: billKey,
          invoiceNo: stk.invoiceNo,
          invoiceDate: stk.invoiceDate,
          dueDate: stk.dueDate,
          gstin: stk.gstin,
          stockistId: stk.id,
          amount: stk.amount,
          paidAmount: stk.paidAmount,
          status: stk.status,
          items: [],
        });
      });

      const unbilledItems: BillItemEntry[] = [];

      // 2. Attach batch items to matching Bills (by purchaseInvoiceNo) or Opening/Direct stock
      entry.batchEntries.forEach(({ med, batch }) => {
        const itemAmount =
          batch.netPurchaseAmount ?? round2(batch.ptr * Math.max(0, batch.stripsInStock));
        const itemEntry: BillItemEntry = { med, batch, itemAmount };

        const invRaw = batch.purchaseInvoiceNo?.trim();
        if (invRaw) {
          const billKey = invRaw.toLowerCase();
          let existingBill = billMap.get(billKey);
          if (!existingBill) {
            existingBill = {
              key: billKey,
              invoiceNo: invRaw,
              invoiceDate: batch.purchaseDate || 'Purchase Entry',
              amount: 0,
              paidAmount: 0,
              status: 'stock-only',
              items: [],
            };
            billMap.set(billKey, existingBill);
          }
          existingBill.items.push(itemEntry);
          if (existingBill.status === 'stock-only') {
            existingBill.amount = round2(existingBill.amount + itemAmount);
          }
        } else {
          unbilledItems.push(itemEntry);
        }
      });

      const parseBillDateMs = (dateStr: string): number => {
        const t = Date.parse(dateStr.replace(/-/g, ' '));
        return Number.isFinite(t) ? t : 0;
      };

      const bills = Array.from(billMap.values())
        .map((b) => ({
          ...b,
          invoiceDate:
            b.invoiceDate?.trim() ||
            b.items.find((it) => it.batch.purchaseDate?.trim())?.batch.purchaseDate?.trim() ||
            'Purchase Date',
        }))
        .sort((a, b) => parseBillDateMs(b.invoiceDate) - parseBillDateMs(a.invoiceDate));
      const numberedBillCount = bills.length;

      if (unbilledItems.length > 0) {
        const unbilledTotal = round2(
          unbilledItems.reduce((sum, it) => sum + it.itemAmount, 0)
        );
        bills.push({
          key: '__opening_direct__',
          invoiceNo: 'Opening / Direct Stock',
          invoiceDate: 'Existing Batches',
          amount: unbilledTotal,
          paidAmount: unbilledTotal,
          status: 'stock-only',
          isUnbilledGroup: true,
          items: unbilledItems,
        });
      }

      // 3. Build Unique Products Supplied by this distributor
      const prodMap = new Map<string, DistributorProductSummary>();
      entry.batchEntries.forEach(({ med, batch }) => {
        let prod = prodMap.get(med.id);
        if (!prod) {
          prod = {
            med,
            batches: [],
            totalPacks: 0,
            totalLoose: 0,
            latestBatch: batch,
            billNumbers: [],
          };
          prodMap.set(med.id, prod);
        }
        prod.batches.push(batch);
        prod.totalPacks += batch.stripsInStock;
        prod.totalLoose += batch.looseTabsInStock;
        if (batch.purchaseInvoiceNo && !prod.billNumbers.includes(batch.purchaseInvoiceNo)) {
          prod.billNumbers.push(batch.purchaseInvoiceNo);
        }
      });

      const totalBalanceDue = round2(
        entry.payables.reduce((sum, s) => sum + Math.max(0, s.amount - s.paidAmount), 0)
      );
      const totalPurchaseValue = round2(
        bills.reduce((sum, b) => sum + b.amount, 0)
      );

      result.push({
        key: entry.key,
        name: entry.name,
        gstin: entry.gstin || 'Not on file',
        bills,
        numberedBillCount,
        products: Array.from(prodMap.values()),
        batchCount: entry.batchEntries.length,
        totalPurchaseValue,
        totalBalanceDue,
      });
    });

    return result.sort((a, b) => {
      if (b.totalBalanceDue !== a.totalBalanceDue) {
        return b.totalBalanceDue - a.totalBalanceDue;
      }
      return b.products.length - a.products.length;
    });
  }, [medicines, batches, stockists]);

  const recentPurchaseDates = useMemo(() => {
    const map = new Map<string, { iso: string; billCount: number; distKeys: Set<string> }>();
    distributorsList.forEach((dist) => {
      dist.bills.forEach((bill) => {
        const billIso = toIsoDateKey(bill.invoiceDate);
        const itemIsos = bill.items
          .map((it) => toIsoDateKey(it.batch.purchaseDate))
          .filter((x): x is string => Boolean(x));
        const uniqueIsos = new Set<string>([...(billIso ? [billIso] : []), ...itemIsos]);
        uniqueIsos.forEach((iso) => {
          const cur = map.get(iso) ?? { iso, billCount: 0, distKeys: new Set<string>() };
          cur.billCount += 1;
          cur.distKeys.add(dist.key);
          map.set(iso, cur);
        });
      });
    });
    return Array.from(map.values())
      .sort((a, b) => b.iso.localeCompare(a.iso))
      .slice(0, 6)
      .map((entry) => ({
        iso: entry.iso,
        label: formatIsoDisplayLabel(entry.iso),
        billCount: entry.billCount,
        distCount: entry.distKeys.size,
      }));
  }, [distributorsList]);

  const filteredDistributors = useMemo(() => {
    const q = search.trim().toLowerCase();
    return distributorsList.filter((dist) => {
      if (selectedDateIso && !dist.bills.some((b) => billMatchesIsoDate(b, selectedDateIso))) {
        return false;
      }
      if (!q) return true;
      if (dist.name.toLowerCase().includes(q) || dist.gstin.toLowerCase().includes(q)) {
        return true;
      }
      if (dist.bills.some((b) => b.invoiceNo.toLowerCase().includes(q))) {
        return true;
      }
      return dist.products.some(
        (p) =>
          p.med.name.toLowerCase().includes(q) ||
          p.med.salt.toLowerCase().includes(q) ||
          p.batches.some((bat) => bat.batchNo.toLowerCase().includes(q))
      );
    });
  }, [distributorsList, search, selectedDateIso]);

  const selectedDistributor = useMemo(() => {
    if (!selectedDistributorKey) return null;
    return distributorsList.find((d) => d.key === selectedDistributorKey) ?? null;
  }, [distributorsList, selectedDistributorKey]);

  const selectedBill = useMemo(() => {
    if (!selectedDistributor || !selectedBillKey) return null;
    return selectedDistributor.bills.find((b) => b.key === selectedBillKey) ?? null;
  }, [selectedDistributor, selectedBillKey]);

  const billsOnSelectedDate = useMemo(() => {
    if (!selectedDateIso || selectedDistributor) return [];
    const q = search.trim().toLowerCase();
    const rows: Array<{ dist: DistributorAggregate; bill: DistributorBillGroup }> = [];
    distributorsList.forEach((dist) => {
      dist.bills.forEach((bill) => {
        if (!billMatchesIsoDate(bill, selectedDateIso)) return;
        if (q) {
          const matched =
            bill.invoiceNo.toLowerCase().includes(q) ||
            bill.invoiceDate.toLowerCase().includes(q) ||
            dist.name.toLowerCase().includes(q) ||
            bill.items.some(
              (it) =>
                it.med.name.toLowerCase().includes(q) ||
                it.med.salt.toLowerCase().includes(q) ||
                it.batch.batchNo.toLowerCase().includes(q)
            );
          if (!matched) return;
        }
        rows.push({ dist, bill });
      });
    });
    return rows;
  }, [distributorsList, selectedDateIso, selectedDistributor, search]);

  const matchingBillsGlobal = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q || selectedDistributor) return [];
    const matches: Array<{ dist: DistributorAggregate; bill: DistributorBillGroup }> = [];
    distributorsList.forEach((dist) => {
      dist.bills.forEach((bill) => {
        if (selectedDateIso && !billMatchesIsoDate(bill, selectedDateIso)) return;
        if (
          bill.invoiceNo.toLowerCase().includes(q) ||
          bill.invoiceDate.toLowerCase().includes(q) ||
          dist.name.toLowerCase().includes(q)
        ) {
          matches.push({ dist, bill });
        }
      });
    });
    return matches;
  }, [distributorsList, search, selectedDistributor, selectedDateIso]);

  const allBillsFlat = useMemo(() => {
    const q = search.trim().toLowerCase();
    const parseBillDateMs = (dateStr: string): number => {
      const t = Date.parse(dateStr.replace(/-/g, ' '));
      return Number.isFinite(t) ? t : 0;
    };
    const rows: Array<{ dist: DistributorAggregate; bill: DistributorBillGroup }> = [];
    distributorsList.forEach((dist) => {
      dist.bills.forEach((bill) => {
        if (selectedDateIso && !billMatchesIsoDate(bill, selectedDateIso)) {
          return;
        }
        if (!q) {
          rows.push({ dist, bill });
          return;
        }
        const matched =
          bill.invoiceNo.toLowerCase().includes(q) ||
          bill.invoiceDate.toLowerCase().includes(q) ||
          dist.name.toLowerCase().includes(q) ||
          bill.items.some(
            (it) =>
              it.med.name.toLowerCase().includes(q) ||
              it.med.salt.toLowerCase().includes(q) ||
              it.batch.batchNo.toLowerCase().includes(q)
          );
        if (matched) rows.push({ dist, bill });
      });
    });
    return rows.sort((a, b) => {
      if (Boolean(a.bill.isUnbilledGroup) !== Boolean(b.bill.isUnbilledGroup)) {
        return a.bill.isUnbilledGroup ? 1 : -1;
      }
      return parseBillDateMs(b.bill.invoiceDate) - parseBillDateMs(a.bill.invoiceDate);
    });
  }, [distributorsList, search, selectedDateIso]);

  const filteredDistributorBills = useMemo(() => {
    if (!selectedDistributor) return [];
    const q = search.trim().toLowerCase();
    return selectedDistributor.bills.filter((bill) => {
      if (selectedDateIso && !billMatchesIsoDate(bill, selectedDateIso)) {
        return false;
      }
      if (!q) return true;
      return (
        bill.invoiceNo.toLowerCase().includes(q) ||
        bill.invoiceDate.toLowerCase().includes(q) ||
        bill.items.some(
          (it) =>
            it.med.name.toLowerCase().includes(q) ||
            it.med.salt.toLowerCase().includes(q) ||
            it.batch.batchNo.toLowerCase().includes(q)
        )
      );
    });
  }, [selectedDistributor, search, selectedDateIso]);

  const filteredDistributorProducts = useMemo(() => {
    if (!selectedDistributor) return [];
    const q = search.trim().toLowerCase();
    if (!q) return selectedDistributor.products;
    return selectedDistributor.products.filter(
      (p) =>
        p.med.name.toLowerCase().includes(q) ||
        p.med.salt.toLowerCase().includes(q) ||
        p.billNumbers.some((bn) => bn.toLowerCase().includes(q)) ||
        p.batches.some((b) => b.batchNo.toLowerCase().includes(q))
    );
  }, [selectedDistributor, search]);

  const dailySalesSummary = useMemo(() => {
    let totalRevenue = 0;
    let totalCost = 0;
    let totalDiscount = 0;
    const itemRows: Array<{
      invoiceNo: string;
      timeLabel: string;
      customerName: string;
      shift: string;
      medicineName: string;
      batchNo: string;
      rack: string;
      qtyText: string;
      soldAmount: number;
      totalCost: number;
      profit: number;
    }> = [];

    const q = search.trim().toLowerCase();

    const filteredBills = [...dailySales]
      .reverse()
      .filter((b) => {
        if (!q) return true;
        if (
          b.invoiceNo.toLowerCase().includes(q) ||
          (b.customerName ?? '').toLowerCase().includes(q)
        ) {
          return true;
        }
        return (b.items ?? []).some(
          (it) =>
            it.medicineName.toLowerCase().includes(q) ||
            it.batchNo.toLowerCase().includes(q)
        );
      });

    dailySales.forEach((b) => {
      totalRevenue = round2(totalRevenue + b.netRevenue);
      totalCost = round2(totalCost + (b.totalCost ?? 0));
      totalDiscount = round2(totalDiscount + b.tradeDiscount);
    });

    filteredBills.forEach((b) => {
      (b.items ?? []).forEach((it) => {
        if (
          q &&
          !it.medicineName.toLowerCase().includes(q) &&
          !it.batchNo.toLowerCase().includes(q) &&
          !b.invoiceNo.toLowerCase().includes(q) &&
          !(b.customerName ?? '').toLowerCase().includes(q)
        ) {
          return;
        }
        itemRows.push({
          invoiceNo: b.invoiceNo,
          timeLabel: b.timeLabel,
          customerName: b.customerName ?? 'Walk-in Cash',
          shift: b.shift,
          medicineName: it.medicineName,
          batchNo: it.batchNo,
          rack: it.rack,
          qtyText: `${it.strips}P${it.looseTabs > 0 ? ` + ${it.looseTabs} ${it.packUnit}` : ''}`,
          soldAmount: it.soldAmount,
          totalCost: it.totalCost,
          profit: it.profit,
        });
      });
    });

    const netProfit = round2(totalRevenue - totalCost);
    return {
      totalBills: dailySales.length,
      totalRevenue,
      totalCost,
      totalDiscount,
      netProfit,
      filteredBills,
      itemRows,
    };
  }, [dailySales, search]);

  const handleExportH1Csv = () => {
    const header = 'InvoiceNo,Date,Patient,Phone,Doctor,RegNo,Medicine,Salt,Batch,Qty\n';
    const body = h1Records
      .map(
        (r) =>
          `"${r.invoiceNo}","${r.date}","${r.patientName}","${r.patientPhone}","${r.doctorName}","${r.doctorRegNo}","${r.medicineName}","${r.salt}","${r.batchNo}","${r.qtyText}"`
      )
      .join('\n');
    const blob = new Blob([header + body], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'schedule-h1-register.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  const totalNumberedBillsCount = useMemo(
    () => distributorsList.reduce((sum, d) => sum + d.numberedBillCount, 0),
    [distributorsList]
  );

  if (mode === 'purchased' && purchasedTab === 'purchase-entry') {
    return (
      <>
        <div className="bg-white border-b border-slate-200/80">
          <div className="max-w-[1440px] mx-auto px-3 md:px-5 py-1.5 flex items-center justify-between gap-2 flex-wrap">
            <div className="inline-flex p-0.5 rounded-xl bg-slate-100 border border-slate-200/80 overflow-x-auto no-scrollbar max-w-full">
              <button
                type="button"
                onClick={() =>
                  updatePurchasedNav({
                    purchasedTab: 'purchase-entry',
                    selectedDistributorKey: null,
                    selectedBillKey: null,
                  })
                }
                className="min-h-[34px] sm:min-h-0 px-3 py-1 rounded-lg font-mono text-[11px] font-bold bg-[#006c49] text-white shadow-xs whitespace-nowrap cursor-pointer flex items-center gap-1"
              >
                <span className="material-symbols-outlined text-[15px]">inventory</span>
                <span>New Purchase (Entry &amp; Map)</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  updatePurchasedNav({
                    purchasedTab: 'distributors',
                    selectedDistributorKey: null,
                    selectedBillKey: null,
                  })
                }
                className="min-h-[34px] sm:min-h-0 px-3 py-1 rounded-lg font-mono text-[11px] font-bold text-slate-600 hover:text-[#0b2e4e] whitespace-nowrap cursor-pointer"
              >
                Distributors ({distributorsList.length})
              </button>
              <button
                type="button"
                onClick={() =>
                  updatePurchasedNav({
                    purchasedTab: 'all-bills',
                    selectedDistributorKey: null,
                    selectedBillKey: null,
                  })
                }
                className="min-h-[34px] sm:min-h-0 px-3 py-1 rounded-lg font-mono text-[11px] font-bold text-slate-600 hover:text-[#0b2e4e] whitespace-nowrap cursor-pointer"
              >
                All Bills ({totalNumberedBillsCount})
              </button>
              <button
                type="button"
                onClick={() =>
                  updatePurchasedNav({
                    purchasedTab: 'debit-notes',
                    selectedDistributorKey: null,
                    selectedBillKey: null,
                  })
                }
                className="min-h-[34px] sm:min-h-0 px-3 py-1 rounded-lg font-mono text-[11px] font-bold text-slate-600 hover:text-red-700 whitespace-nowrap cursor-pointer"
              >
                Debit Notes ({debitNotes.length})
              </button>
            </div>
            {!forceMobileView && (
              <span className="hidden md:inline font-mono text-[11px] text-slate-500">
                F2 Add Row · F3 Scan PDF/Photo · F7 Supplier · F10 Save Purchase
              </span>
            )}
          </div>
        </div>

        <PurchaseEntryView
          medicines={medicines}
          batches={batches}
          stockists={stockists}
          totalBillsCount={totalNumberedBillsCount}
          incomingTransfer={incomingPurchaseTransfer}
          onBulkInwardGrn={(items) => onBulkInwardGrn?.(items)}
          onOpenBillUpload={() => setShowBillUploadModal(true)}
          onOpenCreateLedger={onOpenCreateLedger}
          forceMobileView={forceMobileView}
          onOpenAllBills={() =>
            updatePurchasedNav({
              purchasedTab: 'all-bills',
              selectedDistributorKey: null,
              selectedBillKey: null,
            })
          }
        />

        <BillUploadModal
          isOpen={showBillUploadModal}
          onClose={() => setShowBillUploadModal(false)}
          medicines={medicines}
          batches={batches}
          stockists={stockists}
          onApplyExtractedItems={(items) => onBulkInwardGrn?.(items)}
          onTransferToPurchaseEntry={(payload) => {
            setIncomingPurchaseTransfer({ payload, nonce: Date.now() });
          }}
          forceMobileView={forceMobileView}
        />
      </>
    );
  }

  return (
    <div className="max-w-[1440px] w-full mx-auto px-3 md:px-6 py-4 flex flex-col gap-3">
      {/* Header & Summary */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h1 className="text-[20px] font-bold text-primary">
            {mode === 'purchased'
              ? 'Purchased · Distributors & Bills'
              : 'Party Khata, Sales P&L & Registers'}
          </h1>
          <p className="font-mono text-[11px] text-on-surface-variant tabular-nums">
            {mode === 'purchased' ? (
              <>
                Distributor Dues: {formatINR(totalStockistPending)} · {distributorsList.length}{' '}
                Distributors · {stockists.length} Purchase Bills
              </>
            ) : (
              <>
                Customer Receivables: {formatINR(totalUdhaarReceivable)} · {h1Records.length} Sch H1
              </>
            )}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap self-start sm:self-auto">
          {mode === 'ledger' && onOpenCreateLedger && (
            <button
              type="button"
              onClick={() => onOpenCreateLedger({ group: 'SUNDRY DEBTORS' })}
              className="min-h-[40px] px-3.5 py-2 rounded-lg bg-[#294d50] hover:bg-[#1e3a3d] text-white font-mono text-[12px] font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[17px]">person_add</span>
              <span>+ Create Ledger</span>
            </button>
          )}

          {effectiveSubTab === 'h1-register' && (
            <button
              type="button"
              onClick={handleExportH1Csv}
              className="min-h-[40px] px-3.5 py-2 rounded-lg bg-primary text-on-primary font-mono text-[12px] font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[17px]">download</span>
              <span>Export Sch H1 CSV</span>
            </button>
          )}
        </div>

        {mode === 'purchased' && (
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 w-full sm:w-auto">
            <div className="grid grid-cols-2 sm:inline-flex p-0.5 rounded-lg bg-slate-100 border border-slate-200/80 w-full sm:w-auto gap-0.5 sm:gap-0">
              <button
                type="button"
                onClick={() =>
                  updatePurchasedNav({
                    purchasedTab: 'purchase-entry',
                    selectedDistributorKey: null,
                    selectedBillKey: null,
                  })
                }
                className="min-h-[38px] sm:min-h-0 px-2.5 sm:px-3 py-1.5 rounded-md font-mono text-[11px] font-bold cursor-pointer text-center whitespace-nowrap transition-colors bg-[#006c49] text-white shadow-xs inline-flex items-center justify-center gap-1"
              >
                <span className="material-symbols-outlined text-[14px]">inventory</span>
                <span>New Purchase</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  updatePurchasedNav({
                    purchasedTab: 'distributors',
                    selectedDistributorKey: null,
                    selectedBillKey: null,
                  })
                }
                className={`min-h-[38px] sm:min-h-0 px-2.5 sm:px-3 py-1.5 rounded-md font-mono text-[11px] font-bold cursor-pointer text-center whitespace-nowrap transition-colors ${
                  purchasedTab === 'distributors'
                    ? 'bg-white text-[#0b2e4e] shadow-xs'
                    : 'text-slate-600 hover:text-[#0b2e4e]'
                }`}
              >
                <span className="sm:hidden">Dists ({distributorsList.length})</span>
                <span className="hidden sm:inline">Distributors ({distributorsList.length})</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  updatePurchasedNav({
                    purchasedTab: 'all-bills',
                    selectedDistributorKey: null,
                    selectedBillKey: null,
                  })
                }
                className={`min-h-[38px] sm:min-h-0 px-2.5 sm:px-3 py-1.5 rounded-md font-mono text-[11px] font-bold cursor-pointer text-center whitespace-nowrap transition-colors ${
                  purchasedTab === 'all-bills'
                    ? 'bg-white text-[#0b2e4e] shadow-xs'
                    : 'text-slate-600 hover:text-[#0b2e4e]'
                }`}
              >
                <span className="sm:hidden">
                  Bills ({distributorsList.reduce((sum, d) => sum + d.numberedBillCount, 0)})
                </span>
                <span className="hidden sm:inline">
                  All Bills ({distributorsList.reduce((sum, d) => sum + d.numberedBillCount, 0)})
                </span>
              </button>
              <button
                type="button"
                onClick={() =>
                  updatePurchasedNav({
                    purchasedTab: 'debit-notes',
                    selectedDistributorKey: null,
                    selectedBillKey: null,
                  })
                }
                className={`min-h-[38px] sm:min-h-0 px-2.5 sm:px-3 py-1.5 rounded-md font-mono text-[11px] font-bold cursor-pointer text-center whitespace-nowrap transition-colors ${
                  purchasedTab === 'debit-notes'
                    ? 'bg-red-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-[#0b2e4e]'
                }`}
              >
                <span className="sm:hidden">Debit ({debitNotes.length})</span>
                <span className="hidden sm:inline">Debit Notes ({debitNotes.length})</span>
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => setShowBillUploadModal(true)}
                className="min-h-[40px] sm:min-h-[36px] flex-1 sm:flex-initial px-3.5 py-1.5 rounded-lg bg-[#006c49] hover:bg-[#00573a] text-white font-mono text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 shadow-xs"
              >
                <span className="material-symbols-outlined text-[16px]">document_scanner</span>
                <span>Upload Bill (PDF / Photo)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const defaultSup =
                    selectedDistributor?.name ?? distributorsList[0]?.name ?? '';
                  setDnSupplier(defaultSup);
                  setDnQtys({});
                  setDebitModalOpen(true);
                }}
                className="min-h-[40px] sm:min-h-[36px] flex-1 sm:flex-initial px-3 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 font-mono text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors whitespace-nowrap shrink-0"
              >
                <span className="material-symbols-outlined text-[16px]">assignment_return</span>
                <span>+ Raise Debit Note</span>
              </button>
              {onOpenCreateLedger && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenCreateLedger({
                      group: 'SUNDRY CREDITORS',
                      supplierName: selectedDistributor?.name,
                    })
                  }
                  className="min-h-[40px] sm:min-h-[36px] flex-1 sm:flex-initial px-3 py-1.5 rounded-lg bg-[#294d50] hover:bg-[#1e3a3d] text-white font-mono text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                >
                  <span className="material-symbols-outlined text-[16px]">person_add</span>
                  <span>{selectedDistributor ? 'Edit Supplier' : '+ Create Ledger'}</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Sub-Tabs (shown in Ledger mode only; Purchased goes directly to Distributors & Bills) */}
      {mode === 'ledger' && (
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar bg-slate-100 p-1 rounded-xl border border-slate-200/80">
          {[
            { id: 'khata' as LedgerSubTab, label: 'Customer Khata (Udhaar)' },
            { id: 'daily-sales' as LedgerSubTab, label: "Today's Sales & P&L" },
            { id: 'h1-register' as LedgerSubTab, label: 'Doctor Rx Register (Sch H1)' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setSubTab(tab.id);
              }}
              className={`flex-1 min-w-max px-3.5 py-2 rounded-lg font-mono text-[11px] sm:text-[12px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                effectiveSubTab === tab.id
                  ? 'bg-white text-[#0b2e4e] shadow-xs'
                  : 'text-slate-600 hover:text-[#0b2e4e]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      {/* Search & Purchase Date Filter */}
      {!(effectiveSubTab === 'stockists' && selectedBill) && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <span className="material-symbols-outlined text-[18px] text-outline absolute left-3 top-1/2 -translate-y-1/2">
                search
              </span>
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  effectiveSubTab === 'khata'
                    ? 'Search customer name or mobile number...'
                    : effectiveSubTab === 'h1-register'
                    ? 'Search doctor, MCI reg, patient, or drug...'
                    : effectiveSubTab === 'daily-sales'
                    ? 'Search medicine, batch #, invoice #, or patient...'
                    : selectedDistributor
                    ? `Search Bill No., Date, or Medicine in ${selectedDistributor.name}...`
                    : 'Search Bill No. (e.g. 0064), Distributor name, Medicine, or Batch...'
                }
                className="w-full h-10 pl-9 pr-10 rounded-lg bg-surface-container-lowest border border-outline-variant/60 text-[13px] focus:border-primary focus:outline-none"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center rounded-md text-on-surface-variant hover:bg-surface-container cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">close</span>
                </button>
              )}
            </div>

            {mode === 'purchased' && purchasedTab !== 'debit-notes' && (
              <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                <div
                  title={
                    selectedDateIso
                      ? `Selected Date: ${formatIsoDisplayLabel(selectedDateIso)}`
                      : 'Select Date'
                  }
                  onClick={() => {
                    try {
                      (
                        dateInputRef.current as
                          | (HTMLInputElement & { showPicker?: () => void })
                          | null
                      )?.showPicker?.();
                    } catch {
                      dateInputRef.current?.focus();
                    }
                  }}
                  className={`relative w-10 h-10 rounded-lg border flex items-center justify-center cursor-pointer transition-colors ${
                    selectedDateIso
                      ? 'bg-secondary text-on-secondary border-secondary'
                      : 'bg-surface-container-lowest border-outline-variant/60 text-primary hover:bg-surface-container'
                  }`}
                >
                  <span className="material-symbols-outlined text-[20px]">calendar_month</span>
                  <input
                    ref={dateInputRef}
                    type="date"
                    aria-label="Filter purchases by date"
                    value={selectedDateIso}
                    onChange={(e) =>
                      updatePurchasedNav({
                        selectedDateIso: e.target.value,
                        selectedBillKey: null,
                      })
                    }
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                  />
                </div>

                <button
                  type="button"
                  onClick={() =>
                    updatePurchasedNav({
                      selectedDateIso:
                        selectedDateIso === getLocalIsoToday() ? '' : getLocalIsoToday(),
                      selectedBillKey: null,
                    })
                  }
                  className={`h-10 px-3 rounded-lg font-mono text-[11px] font-bold border cursor-pointer transition-colors ${
                    selectedDateIso === getLocalIsoToday()
                      ? 'bg-secondary text-on-secondary border-secondary'
                      : 'bg-surface-container-lowest border-outline-variant/60 text-primary hover:bg-surface-container'
                  }`}
                >
                  Today
                </button>

                {selectedDateIso && (
                  <button
                    type="button"
                    onClick={() =>
                      updatePurchasedNav({
                        selectedDateIso: '',
                        selectedBillKey: null,
                      })
                    }
                    className="h-10 px-2.5 rounded-lg bg-error-container text-on-error-container font-mono text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[15px]">close</span>
                    <span>All Dates</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {mode === 'purchased' &&
            purchasedTab !== 'debit-notes' &&
            !selectedDistributor &&
            recentPurchaseDates.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                <span className="font-mono text-[10.5px] font-bold text-on-surface-variant uppercase shrink-0 mr-1">
                  Arrival Dates:
                </span>
                <button
                  type="button"
                  onClick={() => updatePurchasedNav({ selectedDateIso: '' })}
                  className={`px-2.5 py-1 rounded-md font-mono text-[11px] font-bold shrink-0 cursor-pointer border transition-colors ${
                    !selectedDateIso
                      ? 'bg-primary text-on-primary border-primary'
                      : 'bg-surface-container-lowest text-on-surface-variant border-outline-variant/50 hover:text-primary'
                  }`}
                >
                  All Dates
                </button>
                {recentPurchaseDates.map((d) => {
                  const active = selectedDateIso === d.iso;
                  return (
                    <button
                      key={d.iso}
                      type="button"
                      onClick={() =>
                        updatePurchasedNav({
                          selectedDateIso: active ? '' : d.iso,
                        })
                      }
                      className={`px-2.5 py-1 rounded-md font-mono text-[11px] font-bold shrink-0 cursor-pointer border transition-colors tabular-nums ${
                        active
                          ? 'bg-secondary text-on-secondary border-secondary'
                          : 'bg-surface-container-lowest text-primary border-outline-variant/50 hover:bg-surface-container'
                      }`}
                    >
                      {d.label} ({d.distCount} {d.distCount === 1 ? 'Dist' : 'Dists'} · {d.billCount}{' '}
                      {d.billCount === 1 ? 'Bill' : 'Bills'})
                    </button>
                  );
                })}
              </div>
            )}
        </div>
      )}

      {whatsappNotice && (
        <div className="p-2.5 rounded-lg bg-secondary-container text-on-secondary-container font-mono text-[12px] font-semibold flex items-center justify-between">
          <span>{whatsappNotice}</span>
          <button type="button" onClick={() => setWhatsappNotice(null)} className="cursor-pointer">
            <span className="material-symbols-outlined text-[16px]">close</span>
          </button>
        </div>
      )}

      {/* TAB 1: Customer Khata */}
      {effectiveSubTab === 'khata' && (
        <div className="flex flex-col gap-2.5 pb-4">
          {filteredCustomers.map((cust) => {
            const isExpanded = expandedCustId === cust.id;
            return (
              <div
                key={cust.id}
                className="rounded-xl bg-surface-container-lowest border border-outline-variant/60 overflow-hidden"
              >
                <div className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div
                    onClick={() => setExpandedCustId(isExpanded ? null : cust.id)}
                    className="min-w-0 flex-1 cursor-pointer"
                  >
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[15px] font-bold text-primary">{cust.name}</span>
                      <span className="font-mono text-[11px] text-on-surface-variant">
                        {cust.phone}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-surface-container font-mono text-[10px] text-primary">
                        {cust.loyaltyPoints} Pts
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-on-surface-variant mt-0.5 tabular-nums">
                      Credit Limit: {formatINR(cust.creditLimit, false)} · Last Visit: {cust.lastVisit}
                    </div>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                    <div className="text-left sm:text-right font-mono tabular-nums">
                      <div
                        className={`text-[16px] font-bold ${
                          cust.khataBalance > 0 ? 'text-error' : 'text-secondary'
                        }`}
                      >
                        {formatINR(cust.khataBalance)}
                      </div>
                      <div className="text-[10px] text-on-surface-variant">
                        {cust.khataBalance > 0 ? 'Udhaar Due' : 'Clear'}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {cust.khataBalance > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setPaymentModalCust(cust);
                              setPayAmount(String(cust.khataBalance));
                            }}
                            className="min-h-[38px] px-3 py-1.5 rounded-lg bg-secondary text-on-secondary font-mono text-[11px] font-bold cursor-pointer"
                          >
                            Receive ₹
                          </button>
                          {(() => {
                            const digits = cust.phone.replace(/\D/g, '');
                            const waPhone = digits.length === 10 ? `91${digits}` : digits;
                            const msg = `Namaste ${cust.name} ji,\n${storeName} (${storeAddress} · Mob. ${storePhone}) ki taraf se reminder: Aapka Khata balance Rs.${cust.khataBalance.toFixed(
                              2
                            )} pending hai. Kripya jald jama karein. Dhanyawad!`;
                            const href = waPhone
                              ? `https://wa.me/${waPhone}?text=${encodeURIComponent(msg)}`
                              : `https://wa.me/?text=${encodeURIComponent(msg)}`;
                            return (
                              <a
                                href={href}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={() =>
                                  setWhatsappNotice(
                                    `Opened WhatsApp Udhaar reminder (${formatINR(cust.khataBalance)}) for ${cust.name}.`
                                  )
                                }
                                title="Send WhatsApp Reminder"
                                className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-surface-container text-primary font-mono text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                              >
                                <span className="material-symbols-outlined text-[14px]">chat</span>
                                <span>Remind</span>
                              </a>
                            );
                          })()}
                        </>
                      )}
                      {onOpenCreateLedger && cust.id !== 'cust-walkin' && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenCreateLedger({
                              group: 'SUNDRY DEBTORS',
                              customerId: cust.id,
                            })
                          }
                          title="Open Marg Ledger Profile & Status"
                          className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-[#dfeef7] hover:bg-[#cde3f2] border border-[#8fb2c9] text-[#0b2e4e] font-mono text-[11px] font-bold cursor-pointer"
                        >
                          Ledger
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onStartBillForCustomer(cust.id)}
                        className="min-h-[38px] px-3 py-1.5 rounded-lg bg-primary text-on-primary font-mono text-[11px] font-bold cursor-pointer"
                      >
                        + Bill
                      </button>
                    </div>
                  </div>
                </div>

                {isExpanded && (
                  <div className="px-3.5 pb-3 pt-2 border-t border-outline-variant/40 bg-surface-container-low">
                    <div className="font-mono text-[10px] font-bold text-on-surface-variant mb-1.5 uppercase">
                      Recent Ledger Entries
                    </div>
                    {cust.transactions.length === 0 ? (
                      <p className="text-[12px] text-on-surface-variant">No ledger transactions yet.</p>
                    ) : (
                      <div className="flex flex-col gap-1">
                        {cust.transactions.map((tx) => (
                          <div
                            key={tx.id}
                            className="flex items-center justify-between text-[12px] font-mono py-1 border-b border-outline-variant/30 last:border-0 tabular-nums"
                          >
                            <span>
                              {tx.date} ·{' '}
                              {tx.type === 'bill' ? `Inv #${tx.invoiceNo}` : 'Payment Received'} ({tx.mode})
                            </span>
                            <span
                              className={`font-bold ${
                                tx.type === 'payment' ? 'text-secondary' : 'text-on-surface'
                              }`}
                            >
                              {tx.type === 'payment' ? '-' : '+'}
                              {formatINR(tx.amount)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* TAB 2B: Purchase Returns / Debit Notes Register */}
      {effectiveSubTab === 'stockists' && purchasedTab === 'debit-notes' && (
        <div className="flex flex-col gap-3 pb-6">
          {debitNotes.length === 0 ? (
            <div className="p-8 rounded-xl bg-surface-container-lowest border border-outline-variant/60 text-center text-[13px] text-on-surface-variant">
              No Purchase Return Debit Notes raised yet. Click &quot;+ Raise Debit Note&quot; above to return expired or damaged batches to a Distributor and auto-deduct from their bill balance.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {[...debitNotes].reverse().map((dn) => {
                const waText = [
                  `*DEBIT NOTE ${dn.debitNoteNo} - ${storeName}*`,
                  `${storeAddress} · Mob. ${storePhone}`,
                  `To: ${dn.supplierName} (${dn.dateStr})`,
                  `Reason: ${dn.reason}`,
                  ``,
                  ...dn.items.map(
                    (it, idx) =>
                      `${idx + 1}. ${it.medicineName} (B:${it.batchNo}, Exp:${it.expiry}) × ${it.stripsReturned}P = Rs.${it.amount.toFixed(2)}`
                  ),
                  ``,
                  `*Total Debit Note Value: Rs.${dn.totalAmount.toFixed(2)}*`,
                  `Adjusted against payable: Rs.${dn.deductedFromPayable.toFixed(2)}`,
                ].join('\n');

                return (
                  <div
                    key={dn.id}
                    className="p-4 rounded-xl bg-surface-container-lowest border border-outline-variant/60 flex flex-col gap-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[15px] font-extrabold text-error">
                            {dn.debitNoteNo}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-error-container text-on-error-container font-mono text-[10px] font-bold">
                            {dn.reason}
                          </span>
                        </div>
                        <div className="text-[13px] font-bold text-primary mt-0.5">
                          {dn.supplierName}
                        </div>
                        <div className="font-mono text-[10px] text-on-surface-variant">
                          Date: {dn.dateStr} · Deducted from Payable: {formatINR(dn.deductedFromPayable)}
                        </div>
                      </div>
                      <div className="text-right font-mono tabular-nums">
                        <span className="block text-[10px] text-on-surface-variant uppercase">
                          Debit Value
                        </span>
                        <strong className="text-[17px] text-error">
                          {formatINR(dn.totalAmount)}
                        </strong>
                      </div>
                    </div>

                    <div className="p-2.5 rounded-lg bg-surface-container-low border border-outline-variant/40 divide-y divide-outline-variant/30 font-mono text-[11px] tabular-nums">
                      {dn.items.map((it, idx) => (
                        <div key={idx} className="py-1 flex justify-between gap-2">
                          <span className="truncate">
                            {it.medicineName} (#{it.batchNo} · Exp {it.expiry}) × {it.stripsReturned}P
                          </span>
                          <span className="font-bold text-error shrink-0">
                            {formatINR(it.amount)}
                          </span>
                        </div>
                      ))}
                    </div>

                    <div className="flex justify-end">
                      <a
                        href={`https://wa.me/?text=${encodeURIComponent(waText)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-1.5 rounded-lg bg-secondary text-on-secondary font-mono text-[11px] font-bold flex items-center gap-1"
                      >
                        <span className="material-symbols-outlined text-[15px]">chat</span>
                        <span>Send Debit Note on WhatsApp</span>
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2C: Flat All Bills View (Bill No., Bill Date, Distributor, Bill Amount) */}
      {effectiveSubTab === 'stockists' && purchasedTab === 'all-bills' && (
        <div className="pb-6">
          <div className="rounded-xl bg-surface-container-lowest border border-outline-variant/60 overflow-hidden">
            {allBillsFlat.length === 0 ? (
              <div className="p-8 text-center flex flex-col items-center gap-2 text-[13px] text-on-surface-variant">
                <span>
                  {selectedDateIso
                    ? `No purchase bills recorded on ${formatIsoDisplayLabel(selectedDateIso)}${
                        search.trim() ? ` matching "${search.trim()}"` : ''
                      }.`
                    : search.trim()
                    ? `No purchase bills match "${search.trim()}".`
                    : 'No purchase bills recorded yet.'}
                </span>
                {selectedDateIso && (
                  <button
                    type="button"
                    onClick={() => updatePurchasedNav({ selectedDateIso: '' })}
                    className="px-3 py-1.5 rounded-lg bg-surface-container text-primary font-mono text-[11px] font-bold cursor-pointer"
                  >
                    Show All Dates
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-outline-variant/40">
                <div className="hidden sm:grid sm:grid-cols-12 px-4 py-2.5 bg-surface-container-low font-mono text-[10.5px] font-bold uppercase text-on-surface-variant">
                  <div className="col-span-4">Bill No. &amp; Distributor</div>
                  <div className="col-span-3">Bill Date</div>
                  <div className="col-span-2 text-right">Items</div>
                  <div className="col-span-3 text-right">Bill Amount</div>
                </div>
                {allBillsFlat.map(({ dist, bill }) => {
                  const balance = Math.max(0, round2(bill.amount - bill.paidAmount));
                  return (
                    <div
                      key={`${dist.key}__${bill.key}`}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        updatePurchasedNav({
                          purchasedTab: 'distributors',
                          selectedDistributorKey: dist.key,
                          selectedBillKey: bill.key,
                          distViewMode: 'bills',
                        });
                        setSearch('');
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          updatePurchasedNav({
                            purchasedTab: 'distributors',
                            selectedDistributorKey: dist.key,
                            selectedBillKey: bill.key,
                            distViewMode: 'bills',
                          });
                          setSearch('');
                        }
                      }}
                      className="px-4 py-3.5 hover:bg-primary-fixed/15 transition-colors cursor-pointer grid grid-cols-1 sm:grid-cols-12 items-center gap-2"
                    >
                      <div className="sm:col-span-4 flex items-center gap-2 min-w-0">
                        <span className="material-symbols-outlined text-[18px] text-primary shrink-0">
                          receipt
                        </span>
                        <div className="min-w-0">
                          <div className="font-mono text-[14px] font-bold text-primary truncate">
                            {bill.isUnbilledGroup ? bill.invoiceNo : `Bill #${bill.invoiceNo}`}
                          </div>
                          <div className="text-[12px] font-semibold text-on-surface truncate">
                            {dist.name}
                          </div>
                        </div>
                      </div>
                      <div className="sm:col-span-3 font-mono text-[12px] font-semibold text-on-surface">
                        <span className="sm:hidden text-on-surface-variant mr-1">Date:</span>
                        {bill.invoiceDate}
                      </div>
                      <div className="sm:col-span-2 sm:text-right font-mono text-[12px] text-on-surface-variant tabular-nums">
                        {bill.items.length} {bill.items.length === 1 ? 'Item' : 'Items'}
                      </div>
                      <div className="sm:col-span-3 flex items-center justify-between sm:justify-end gap-2 font-mono tabular-nums">
                        <div className="text-left sm:text-right">
                          <strong className="text-[14.5px] text-primary block">
                            {formatINR(bill.amount)}
                          </strong>
                          <span className="text-[10px] text-on-surface-variant">
                            {bill.status === 'settled'
                              ? 'Paid'
                              : bill.status === 'stock-only'
                              ? 'Stock Logged'
                              : `Due: ${formatINR(balance)}`}
                          </span>
                        </div>
                        {bill.stockistId && balance > 0 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSettleStockist(bill.stockistId!, balance);
                            }}
                            className="px-2.5 py-1 rounded bg-secondary text-on-secondary text-[10.5px] font-bold cursor-pointer hover:opacity-90 whitespace-nowrap"
                          >
                            Settle
                          </button>
                        )}
                        <span className="material-symbols-outlined text-[18px] text-secondary shrink-0">
                          chevron_right
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* LEVEL 1: Direct Matching Bills (when searching Bill No.) + Distributors List */}
      {effectiveSubTab === 'stockists' && purchasedTab === 'distributors' && !selectedDistributor && (
        <div className="pb-4 flex flex-col gap-3">
          {matchingBillsGlobal.length > 0 && (
            <div className="rounded-xl bg-surface-container-lowest border border-primary/40 overflow-hidden">
              <div className="px-4 py-2 bg-primary/8 border-b border-outline-variant/50 flex items-center justify-between">
                <span className="font-mono text-[11px] font-bold uppercase text-primary">
                  Matching Bills ({matchingBillsGlobal.length})
                </span>
                <span className="font-mono text-[10.5px] text-on-surface-variant">
                  Click any bill to view items
                </span>
              </div>
              <div className="divide-y divide-outline-variant/40">
                {matchingBillsGlobal.map(({ dist, bill }) => {
                  const balance = Math.max(0, round2(bill.amount - bill.paidAmount));
                  return (
                    <div
                      key={`${dist.key}__${bill.key}`}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        updatePurchasedNav({
                          purchasedTab: 'distributors',
                          selectedDistributorKey: dist.key,
                          selectedBillKey: bill.key,
                          distViewMode: 'bills',
                        });
                        setSearch('');
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          updatePurchasedNav({
                            purchasedTab: 'distributors',
                            selectedDistributorKey: dist.key,
                            selectedBillKey: bill.key,
                            distViewMode: 'bills',
                          });
                          setSearch('');
                        }
                      }}
                      className="px-4 py-3 hover:bg-primary-fixed/15 transition-colors cursor-pointer grid grid-cols-1 sm:grid-cols-12 items-center gap-2"
                    >
                      <div className="sm:col-span-4 min-w-0">
                        <div className="font-mono text-[14px] font-bold text-primary truncate">
                          {bill.isUnbilledGroup ? bill.invoiceNo : `Bill #${bill.invoiceNo}`}
                        </div>
                        <div className="text-[12px] font-semibold text-on-surface truncate">
                          {dist.name}
                        </div>
                      </div>
                      <div className="sm:col-span-3 font-mono text-[12px] text-on-surface-variant">
                        {bill.invoiceDate}
                      </div>
                      <div className="sm:col-span-2 sm:text-right font-mono text-[12px] text-on-surface-variant tabular-nums">
                        {bill.items.length} {bill.items.length === 1 ? 'Item' : 'Items'}
                      </div>
                      <div className="sm:col-span-3 flex items-center justify-between sm:justify-end gap-2 font-mono tabular-nums">
                        <div className="text-right">
                          <strong className="text-[14px] text-primary block">
                            {formatINR(bill.amount)}
                          </strong>
                          <span className="text-[10px] text-on-surface-variant">
                            {bill.status === 'settled'
                              ? 'Paid'
                              : bill.status === 'stock-only'
                              ? 'Stock Logged'
                              : `Due: ${formatINR(balance)}`}
                          </span>
                        </div>
                        {bill.stockistId && balance > 0 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSettleStockist(bill.stockistId!, balance);
                            }}
                            className="px-2.5 py-1 rounded bg-secondary text-on-secondary text-[10.5px] font-bold cursor-pointer hover:opacity-90 whitespace-nowrap"
                          >
                            Settle
                          </button>
                        )}
                        <span className="material-symbols-outlined text-[18px] text-secondary shrink-0">
                          chevron_right
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {selectedDateIso && !search.trim() && (
            <div className="rounded-xl bg-surface-container-lowest border border-secondary/50 overflow-hidden">
              <div className="px-4 py-2.5 bg-secondary/10 border-b border-outline-variant/50 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-[18px] text-secondary">
                    local_shipping
                  </span>
                  <span className="font-mono text-[12px] font-bold text-primary">
                    Maal Received on {formatIsoDisplayLabel(selectedDateIso)} ·{' '}
                    {filteredDistributors.length}{' '}
                    {filteredDistributors.length === 1 ? 'Distributor' : 'Distributors'} ·{' '}
                    {billsOnSelectedDate.length}{' '}
                    {billsOnSelectedDate.length === 1 ? 'Bill' : 'Bills'}
                  </span>
                </div>
                <span className="font-mono text-[12.5px] font-extrabold text-secondary tabular-nums">
                  Total:{' '}
                  {formatINR(billsOnSelectedDate.reduce((sum, r) => sum + r.bill.amount, 0))}
                </span>
              </div>

              {billsOnSelectedDate.length > 0 && (
                <div className="divide-y divide-outline-variant/40">
                  {billsOnSelectedDate.map(({ dist, bill }) => {
                    const balance = Math.max(0, round2(bill.amount - bill.paidAmount));
                    return (
                      <div
                        key={`date_${dist.key}__${bill.key}`}
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          updatePurchasedNav({
                            purchasedTab: 'distributors',
                            selectedDistributorKey: dist.key,
                            selectedBillKey: bill.key,
                            distViewMode: 'bills',
                          });
                          setSearch('');
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            updatePurchasedNav({
                              purchasedTab: 'distributors',
                              selectedDistributorKey: dist.key,
                              selectedBillKey: bill.key,
                              distViewMode: 'bills',
                            });
                            setSearch('');
                          }
                        }}
                        className="px-4 py-3 hover:bg-primary-fixed/15 transition-colors cursor-pointer grid grid-cols-1 sm:grid-cols-12 items-center gap-2"
                      >
                        <div className="sm:col-span-5 min-w-0">
                          <div className="text-[14px] font-bold text-primary truncate">
                            {dist.name}
                          </div>
                          <div className="font-mono text-[11.5px] font-semibold text-secondary truncate">
                            {bill.isUnbilledGroup ? bill.invoiceNo : `Bill #${bill.invoiceNo}`}
                          </div>
                        </div>
                        <div className="sm:col-span-2 font-mono text-[12px] text-on-surface-variant">
                          {bill.invoiceDate}
                        </div>
                        <div className="sm:col-span-2 sm:text-right font-mono text-[12px] text-on-surface-variant tabular-nums">
                          {bill.items.length} {bill.items.length === 1 ? 'Item' : 'Items'}
                        </div>
                        <div className="sm:col-span-3 flex items-center justify-between sm:justify-end gap-2 font-mono tabular-nums">
                          <div className="text-left sm:text-right">
                            <strong className="text-[14px] text-primary block">
                              {formatINR(bill.amount)}
                            </strong>
                            <span className="text-[10px] text-on-surface-variant">
                              {bill.status === 'settled'
                                ? 'Paid'
                                : bill.status === 'stock-only'
                                ? 'Stock Logged'
                                : `Due: ${formatINR(balance)}`}
                            </span>
                          </div>
                          {bill.stockistId && balance > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSettleStockist(bill.stockistId!, balance);
                              }}
                              className="px-2.5 py-1 rounded bg-secondary text-on-secondary text-[10.5px] font-bold cursor-pointer hover:opacity-90 whitespace-nowrap"
                            >
                              Settle
                            </button>
                          )}
                          <span className="material-symbols-outlined text-[18px] text-secondary shrink-0">
                            chevron_right
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {filteredDistributors.length === 0 && matchingBillsGlobal.length === 0 ? (
            <div className="p-8 rounded-xl bg-surface-container-lowest border border-outline-variant/60 text-center flex flex-col items-center gap-2 text-[13px] text-on-surface-variant">
              <span>
                {selectedDateIso
                  ? `No distributors supplied stock on ${formatIsoDisplayLabel(selectedDateIso)}${
                      search.trim() ? ` matching "${search.trim()}"` : ''
                    }.`
                  : `No distributors or bill numbers match "${search.trim()}".`}
              </span>
              {selectedDateIso && (
                <button
                  type="button"
                  onClick={() => updatePurchasedNav({ selectedDateIso: '' })}
                  className="px-3 py-1.5 rounded-lg bg-surface-container text-primary font-mono text-[11px] font-bold cursor-pointer"
                >
                  Clear Date Filter
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {filteredDistributors.map((dist) => {
                const dateMatchedBills = selectedDateIso
                  ? dist.bills.filter((b) => billMatchesIsoDate(b, selectedDateIso))
                  : dist.bills;
                const numberedBills = dateMatchedBills.filter((b) => !b.isUnbilledGroup);
                const latestBill = numberedBills[0] ?? dateMatchedBills[0];
                const displayPurchaseValue = selectedDateIso
                  ? round2(dateMatchedBills.reduce((sum, b) => sum + b.amount, 0))
                  : dist.totalPurchaseValue;
                return (
                  <button
                    key={dist.key}
                    type="button"
                    onClick={() => {
                      updatePurchasedNav({
                        purchasedTab: 'distributors',
                        selectedDistributorKey: dist.key,
                        selectedBillKey: null,
                        distViewMode: 'bills',
                      });
                      setSearch('');
                    }}
                    className="w-full text-left p-4 rounded-xl bg-surface-container-lowest border border-outline-variant/60 hover:border-primary/50 hover:bg-primary-fixed/10 transition-colors cursor-pointer flex flex-col justify-between gap-3"
                  >
                    <div className="flex items-start justify-between gap-2 w-full">
                      <div className="min-w-0">
                        <h3 className="text-[16px] font-bold text-primary leading-snug truncate">
                          {dist.name}
                        </h3>
                        <div className="font-mono text-[11px] text-on-surface-variant mt-0.5">
                          {selectedDateIso ? (
                            <>
                              {dateMatchedBills.length}{' '}
                              {dateMatchedBills.length === 1 ? 'Bill' : 'Bills'} on{' '}
                              {formatIsoDisplayLabel(selectedDateIso)}
                            </>
                          ) : (
                            <>
                              {dist.numberedBillCount}{' '}
                              {dist.numberedBillCount === 1 ? 'Bill' : 'Bills'} ·{' '}
                              {dist.products.length} Products
                            </>
                          )}
                        </div>
                      </div>
                      <span
                        className={`font-mono text-[11px] font-bold shrink-0 ${
                          dist.totalBalanceDue > 0 ? 'text-error' : 'text-secondary'
                        }`}
                      >
                        {dist.totalBalanceDue > 0 ? 'Due' : 'Clear'}
                      </span>
                    </div>

                    {latestBill && (
                      <div className="px-2.5 py-2 rounded-lg bg-surface-container-low border border-outline-variant/40 w-full flex items-center justify-between gap-2 font-mono text-[11px]">
                        <span className="font-bold text-primary truncate">
                          {latestBill.isUnbilledGroup
                            ? latestBill.invoiceNo
                            : `Bill #${latestBill.invoiceNo}`}
                        </span>
                        <span className="text-on-surface-variant shrink-0 tabular-nums">
                          {latestBill.invoiceDate}
                        </span>
                      </div>
                    )}

                    <div className="pt-2 border-t border-outline-variant/40 w-full flex items-center justify-between font-mono tabular-nums">
                      <div>
                        <span className="block text-[10px] text-on-surface-variant">
                          {selectedDateIso
                            ? `Purchase (${formatIsoDisplayLabel(selectedDateIso)})`
                            : 'Total Purchase'}
                        </span>
                        <strong className="text-[13px] text-on-surface">
                          {formatINR(displayPurchaseValue)}
                        </strong>
                      </div>
                      <div className="text-right">
                        <span className="block text-[10px] text-on-surface-variant">Balance Due</span>
                        <strong
                          className={`text-[14px] ${
                            dist.totalBalanceDue > 0 ? 'text-error' : 'text-secondary'
                          }`}
                        >
                          {formatINR(dist.totalBalanceDue)}
                        </strong>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-[11px] font-mono font-bold text-secondary w-full">
                      <span>View Bills ({dateMatchedBills.length})</span>
                      <span className="material-symbols-outlined text-[17px]">arrow_forward</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* LEVEL 2 & 3 DRILLDOWN: Distributor's Bills -> Selected Bill's Items */}
      {effectiveSubTab === 'stockists' && purchasedTab === 'distributors' && selectedDistributor && (
        <div className="flex flex-col gap-3 pb-6">
          {/* Distributor Header + Navigation */}
          <div className="p-4 rounded-xl bg-surface-container-lowest border border-outline-variant/60 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                {selectedBill ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        if (onGoBack) onGoBack();
                        else updatePurchasedNav({ selectedBillKey: null });
                      }}
                      className="min-h-[38px] px-3 rounded-lg bg-primary-fixed text-on-primary-fixed font-mono text-[12px] font-bold flex items-center gap-1 hover:opacity-90 cursor-pointer shrink-0"
                    >
                      <span className="material-symbols-outlined text-[17px]">arrow_back</span>
                      <span>Back</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => updatePurchasedNav({ selectedBillKey: null, distViewMode: 'bills' })}
                      className="min-h-[38px] px-3 rounded-lg bg-surface-container text-primary font-mono text-[12px] font-bold flex items-center gap-1 hover:bg-surface-container-highest cursor-pointer shrink-0"
                    >
                      <span className="material-symbols-outlined text-[17px]">receipt_long</span>
                      <span>Bills ({selectedDistributor.bills.length})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        updatePurchasedNav({
                          selectedDistributorKey: null,
                          selectedBillKey: null,
                        });
                        setSearch('');
                      }}
                      className="min-h-[38px] px-3 rounded-lg bg-surface-container text-on-surface-variant font-mono text-[12px] font-bold flex items-center gap-1 hover:bg-surface-container-highest hover:text-primary cursor-pointer shrink-0"
                    >
                      <span>All Distributors</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      updatePurchasedNav({
                        selectedDistributorKey: null,
                        selectedBillKey: null,
                      });
                      setSearch('');
                    }}
                    className="min-h-[38px] px-3 rounded-lg bg-surface-container text-primary font-mono text-[12px] font-bold flex items-center gap-1 hover:bg-surface-container-highest cursor-pointer shrink-0"
                  >
                    <span className="material-symbols-outlined text-[17px]">arrow_back</span>
                    <span>All Distributors</span>
                  </button>
                )}
                <div className="min-w-0">
                  <h2 className="text-[17px] font-bold text-primary truncate">
                    {selectedDistributor.name}
                  </h2>
                  <p className="font-mono text-[11px] text-on-surface-variant">
                    GSTIN: {selectedDistributor.gstin}
                  </p>
                </div>
              </div>

              {/* Switch between Bills and All Products (hidden inside a single Bill's items view) */}
              {!selectedBill && (
                <div className="inline-flex p-1 rounded-lg bg-surface-container border border-outline-variant/40">
                  <button
                    type="button"
                    onClick={() => updatePurchasedNav({ distViewMode: 'bills' })}
                    className={`px-3 py-1.5 rounded-md font-mono text-[11px] font-bold cursor-pointer whitespace-nowrap ${
                      distViewMode === 'bills'
                        ? 'bg-primary text-on-primary'
                        : 'text-on-surface-variant hover:text-primary'
                    }`}
                  >
                    Bills ({selectedDistributor.bills.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => updatePurchasedNav({ distViewMode: 'products' })}
                    className={`px-3 py-1.5 rounded-md font-mono text-[11px] font-bold cursor-pointer whitespace-nowrap ${
                      distViewMode === 'products'
                        ? 'bg-secondary text-on-secondary'
                        : 'text-on-surface-variant hover:text-primary'
                    }`}
                  >
                    Products ({selectedDistributor.products.length})
                  </button>
                </div>
              )}
            </div>

            {!selectedBill && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono tabular-nums">
                <div className="p-2.5 rounded-lg bg-surface-container-low border border-outline-variant/40">
                  <span className="block text-[10px] text-on-surface-variant font-semibold">
                    Bills Recorded
                  </span>
                  <strong className="text-[15px] text-primary">
                    {selectedDistributor.numberedBillCount} Bills
                  </strong>
                </div>
                <div className="p-2.5 rounded-lg bg-surface-container-low border border-outline-variant/40">
                  <span className="block text-[10px] text-on-surface-variant font-semibold">
                    Products Supplied
                  </span>
                  <strong className="text-[15px] text-on-surface">
                    {selectedDistributor.products.length} ({selectedDistributor.batchCount} Batches)
                  </strong>
                </div>
                <div className="p-2.5 rounded-lg bg-surface-container-low border border-outline-variant/40">
                  <span className="block text-[10px] text-on-surface-variant font-semibold">
                    Total Purchase Value
                  </span>
                  <strong className="text-[15px] text-primary">
                    {formatINR(selectedDistributor.totalPurchaseValue)}
                  </strong>
                </div>
                <div className="p-2.5 rounded-lg bg-surface-container-low border border-outline-variant/40">
                  <span className="block text-[10px] text-on-surface-variant font-semibold">
                    Balance Due
                  </span>
                  <strong
                    className={`text-[15px] ${
                      selectedDistributor.totalBalanceDue > 0 ? 'text-error' : 'text-secondary'
                    }`}
                  >
                    {formatINR(selectedDistributor.totalBalanceDue)}
                  </strong>
                </div>
              </div>
            )}
          </div>

          {/* LEVEL 2: Bills List (Bill No., Date, Bill Amount) */}
          {distViewMode === 'bills' && !selectedBill && (
            <div className="rounded-xl bg-surface-container-lowest border border-outline-variant/60 overflow-hidden">
              {filteredDistributorBills.length === 0 ? (
                <div className="p-6 text-center flex flex-col items-center gap-2 text-[13px] text-on-surface-variant">
                  <span>
                    {selectedDateIso
                      ? `No bills recorded on ${formatIsoDisplayLabel(selectedDateIso)} for ${selectedDistributor.name}${
                          search.trim() ? ` matching "${search.trim()}"` : ''
                        }.`
                      : search.trim()
                      ? `No bills match "${search.trim()}" for ${selectedDistributor.name}.`
                      : 'No purchase bills recorded for this distributor yet.'}
                  </span>
                  {selectedDateIso && (
                    <button
                      type="button"
                      onClick={() => updatePurchasedNav({ selectedDateIso: '' })}
                      className="px-3 py-1.5 rounded-lg bg-surface-container text-primary font-mono text-[11px] font-bold cursor-pointer"
                    >
                      Show All Dates
                    </button>
                  )}
                </div>
              ) : (
                <div className="divide-y divide-outline-variant/40">
                  {/* Table Header on Desktop */}
                  <div className="hidden sm:grid sm:grid-cols-12 px-4 py-2.5 bg-surface-container-low font-mono text-[10.5px] font-bold uppercase text-on-surface-variant">
                    <div className="col-span-4">Bill No.</div>
                    <div className="col-span-3">Bill Date</div>
                    <div className="col-span-2 text-right">Items</div>
                    <div className="col-span-3 text-right">Bill Amount</div>
                  </div>

                  {filteredDistributorBills.map((bill) => {
                    const balance = Math.max(0, round2(bill.amount - bill.paidAmount));
                    return (
                      <div
                        key={bill.key}
                        role="button"
                        tabIndex={0}
                        onClick={() => updatePurchasedNav({ selectedBillKey: bill.key })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            updatePurchasedNav({ selectedBillKey: bill.key });
                          }
                        }}
                        className="px-4 py-3.5 hover:bg-primary-fixed/15 transition-colors cursor-pointer grid grid-cols-1 sm:grid-cols-12 items-center gap-2"
                      >
                        <div className="sm:col-span-4 flex items-center gap-2 min-w-0">
                          <span className="material-symbols-outlined text-[18px] text-primary shrink-0">
                            receipt
                          </span>
                          <div className="min-w-0">
                            <div className="font-mono text-[14px] font-bold text-primary truncate">
                              {bill.isUnbilledGroup ? bill.invoiceNo : `Bill #${bill.invoiceNo}`}
                            </div>
                            <div className="font-mono text-[10.5px] text-on-surface-variant">
                              {bill.status === 'settled'
                                ? 'Paid / Settled'
                                : bill.status === 'stock-only'
                                ? 'Stock Logged'
                                : `Due: ${formatINR(balance)}`}
                            </div>
                          </div>
                        </div>

                        <div className="sm:col-span-3 font-mono text-[12px] text-on-surface">
                          <span className="sm:hidden text-on-surface-variant mr-1">Date:</span>
                          {bill.invoiceDate}
                        </div>

                        <div className="sm:col-span-2 sm:text-right font-mono text-[12px] text-on-surface-variant tabular-nums">
                          {bill.items.length} {bill.items.length === 1 ? 'Item' : 'Items'}
                        </div>

                        <div className="sm:col-span-3 flex items-center justify-between sm:justify-end gap-2 font-mono tabular-nums">
                          <strong className="text-[15px] text-primary">
                            {formatINR(bill.amount)}
                          </strong>
                          {bill.stockistId && balance > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSettleStockist(bill.stockistId!, balance);
                              }}
                              className="px-2.5 py-1 rounded bg-secondary text-on-secondary text-[10.5px] font-bold cursor-pointer hover:opacity-90 whitespace-nowrap"
                            >
                              Settle
                            </button>
                          )}
                          <span className="material-symbols-outlined text-[18px] text-secondary shrink-0">
                            chevron_right
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* LEVEL 3: Selected Bill's Items */}
          {distViewMode === 'bills' && selectedBill && (
            <div className="rounded-xl bg-surface-container-lowest border border-outline-variant/60 overflow-hidden">
              {/* Bill Summary Banner */}
              <div className="px-4 py-3 bg-surface-container-low border-b border-outline-variant/50 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-col gap-0.5">
                  <div className="font-mono text-[16px] font-extrabold text-primary">
                    {selectedBill.isUnbilledGroup
                      ? selectedBill.invoiceNo
                      : `Bill #${selectedBill.invoiceNo}`}
                  </div>
                  <div className="font-mono text-[11.5px] text-on-surface-variant flex flex-wrap gap-x-3 gap-y-0.5">
                    <span>
                      Date: <strong className="text-on-surface">{selectedBill.invoiceDate}</strong>
                    </span>
                    {selectedBill.dueDate && (
                      <span>
                        Due: <strong className="text-on-surface">{selectedBill.dueDate}</strong>
                      </span>
                    )}
                    <span>
                      Items: <strong className="text-on-surface">{selectedBill.items.length}</strong>
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                  <div className="text-right">
                    <span className="block text-[10px] uppercase text-on-surface-variant">
                      Bill Amount
                    </span>
                    <strong className="text-[18px] text-primary">
                      {formatINR(selectedBill.amount)}
                    </strong>
                    {selectedBill.paidAmount > 0 && (
                      <span className="block text-[10.5px] font-semibold text-secondary">
                        Paid: {formatINR(selectedBill.paidAmount)}
                      </span>
                    )}
                  </div>
                  {(() => {
                    const balance = Math.max(0, round2(selectedBill.amount - selectedBill.paidAmount));
                    return (
                      selectedBill.stockistId &&
                      balance > 0 && (
                        <div className="flex items-center gap-2 flex-wrap">
                          <button
                            type="button"
                            onClick={() => {
                              setStockistPayTarget({
                                stockistId: selectedBill.stockistId!,
                                supplierName: selectedDistributor.name,
                                invoiceNo: selectedBill.invoiceNo,
                                amount: selectedBill.amount,
                                paidAmount: selectedBill.paidAmount,
                                balance,
                              });
                              setStockistPayInput(String(balance));
                            }}
                            className="min-h-[38px] px-3 py-1.5 rounded-lg border border-primary/40 bg-surface-container-lowest text-primary text-[11px] font-bold cursor-pointer hover:bg-primary-fixed/20"
                          >
                            Part-Pay
                          </button>
                          <button
                            type="button"
                            onClick={() => onSettleStockist(selectedBill.stockistId!, balance)}
                            className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-primary text-on-primary text-[11px] font-bold cursor-pointer hover:bg-primary-container"
                          >
                            Settle Due ({formatINR(balance, false)})
                          </button>
                        </div>
                      )
                    );
                  })()}
                </div>
              </div>

              {/* Bill Items List */}
              {selectedBill.items.length === 0 ? (
                <div className="p-6 text-center text-[13px] text-on-surface-variant font-mono">
                  Bill amount ({formatINR(selectedBill.amount)}) recorded, but no item rows are linked to Bill #{selectedBill.invoiceNo}.
                </div>
              ) : (
                <div className="divide-y divide-outline-variant/30">
                  {selectedBill.items.map(({ med, batch, itemAmount }, idx) => {
                    const inStock = batch.stripsInStock > 0 || batch.looseTabsInStock > 0;
                    const expired = getDaysToExpiry(batch.expiryDate) <= 0;
                    const netRate = batch.netRate ?? batch.ptr;
                    return (
                      <div
                        key={batch.id}
                        className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-surface-container-low/50"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-[11px] font-bold text-on-surface-variant">
                              #{idx + 1}
                            </span>
                            <span className="text-[14px] font-bold text-on-surface">
                              {med.name}
                            </span>
                            <span
                              className={`text-[11px] font-mono font-bold ${
                                inStock ? 'text-[#008f00]' : 'text-error'
                              }`}
                            >
                              · {inStock ? 'In Stock' : 'Out of Stock'}
                            </span>
                          </div>
                          <div className="text-[11px] text-on-surface-variant truncate mt-0.5">
                            {med.salt} · Rack {med.rack}
                          </div>
                          <div className="font-mono text-[11px] text-on-surface-variant tabular-nums mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
                            <span>Batch #{batch.batchNo}</span>
                            <span>Exp: {batch.expiry}</span>
                            {batch.purchaseDate && (
                              <span>Bill Date: {batch.purchaseDate}</span>
                            )}
                            <span>
                              Qty: <strong className="text-on-surface">{batch.stripsInStock} Pack</strong>
                              {batch.freePacks ? ` (+${batch.freePacks} Free)` : ''}
                            </span>
                            {batch.scheme && (
                              <span className="text-secondary font-semibold">
                                Sch: {batch.scheme}
                              </span>
                            )}
                            <span>PR: {formatINR(batch.ptr)}</span>
                            <span>NR: {formatINR(netRate)}</span>
                            <span>MRP: {formatINR(batch.mrp)}</span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 font-mono tabular-nums">
                          <div className="text-left sm:text-right">
                            <span className="block text-[10px] text-on-surface-variant">
                              Item Amount
                            </span>
                            <strong className="text-[14px] text-secondary">
                              {formatINR(itemAmount)}
                            </strong>
                          </div>
                          {onAddBatchToBill && (
                            <button
                              type="button"
                              disabled={!inStock || expired}
                              onClick={() => onAddBatchToBill(med.id, batch.id)}
                              className="min-h-[34px] px-2.5 rounded-lg bg-primary text-on-primary text-[11px] font-bold disabled:opacity-40 cursor-pointer"
                            >
                              + Bill
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* SUB-VIEW B: Products Supplied ("mera pass koun koun product lekr aata hai") */}
          {distViewMode === 'products' && !selectedBill && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredDistributorProducts.length === 0 ? (
                <div className="md:col-span-2 p-6 rounded-xl bg-surface-container-lowest border border-outline-variant/60 text-center text-[13px] text-on-surface-variant">
                  {search.trim()
                    ? `No products match "${search.trim()}" for ${selectedDistributor.name}.`
                    : 'No stock batches linked to this distributor yet.'}
                </div>
              ) : (
                filteredDistributorProducts.map((prod) => {
                  const inStock = prod.totalPacks > 0 || prod.totalLoose > 0;
                  const latest = prod.latestBatch;
                  const netRate = latest.netRate ?? latest.ptr;
                  const sellableBatch =
                    prod.batches.find(
                      (b) =>
                        (b.stripsInStock > 0 || b.looseTabsInStock > 0) &&
                        getDaysToExpiry(b.expiryDate) > 0
                    ) ?? latest;
                  const canAdd =
                    (sellableBatch.stripsInStock > 0 || sellableBatch.looseTabsInStock > 0) &&
                    getDaysToExpiry(sellableBatch.expiryDate) > 0;

                  return (
                    <div
                      key={prod.med.id}
                      className="p-3.5 rounded-xl bg-surface-container-lowest border border-outline-variant/60 flex flex-col justify-between gap-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="text-[15px] font-bold text-primary leading-snug">
                            {prod.med.name}
                          </h3>
                          <p className="text-[12px] text-on-surface-variant mt-0.5">
                            {prod.med.salt}
                          </p>
                          <p className="font-mono text-[10px] text-on-surface-variant mt-0.5">
                            {prod.med.manufacturer} · Rack {prod.med.rack} · {prod.batches.length}{' '}
                            {prod.batches.length === 1 ? 'Batch' : 'Batches'}
                            {prod.billNumbers.length > 0
                              ? ` · Bills: ${prod.billNumbers.join(', ')}`
                              : ''}
                          </p>
                        </div>
                        <span
                          className={`px-2.5 py-1 rounded-md text-[11px] font-bold leading-none shrink-0 ${
                            inStock ? 'bg-[#008f00] text-white' : 'bg-red-600 text-white'
                          }`}
                        >
                          {inStock ? 'In Stock' : 'Out of Stock'}
                        </span>
                      </div>

                      <div className="grid grid-cols-4 gap-1.5 p-2 rounded-lg bg-surface-container-low font-mono text-[11px] tabular-nums">
                        <div>
                          <span className="block text-[9px] text-on-surface-variant">Stock</span>
                          <strong className="text-on-surface">{prod.totalPacks} Pack</strong>
                        </div>
                        <div>
                          <span className="block text-[9px] text-on-surface-variant">PR (PTR)</span>
                          <strong className="text-on-surface">{formatINR(latest.ptr)}</strong>
                        </div>
                        <div>
                          <span className="block text-[9px] text-on-surface-variant">NR (Net)</span>
                          <strong className="text-primary">{formatINR(netRate)}</strong>
                        </div>
                        <div>
                          <span className="block text-[9px] text-on-surface-variant">MRP</span>
                          <strong className="text-secondary">{formatINR(latest.mrp)}</strong>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                        <span className="text-on-surface-variant">
                          Latest Batch: <strong className="text-on-surface">#{latest.batchNo}</strong> · Exp {latest.expiry}
                        </span>
                        {onAddBatchToBill && (
                          <button
                            type="button"
                            disabled={!canAdd}
                            onClick={() => onAddBatchToBill(prod.med.id, sellableBatch.id)}
                            className="min-h-[34px] px-3 rounded-lg bg-secondary text-on-secondary font-bold disabled:opacity-40 cursor-pointer"
                          >
                            + Add to Bill
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Today's Sales & Profit/Loss */}
      {effectiveSubTab === 'daily-sales' && (
        <div className="flex flex-col gap-3 pb-6">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono tabular-nums">
            <div className="p-3 rounded-xl bg-surface-container-lowest border border-outline-variant/60">
              <span className="block text-[10px] font-bold uppercase text-on-surface-variant">
                Today&apos;s Bills
              </span>
              <strong className="text-[18px] text-primary">
                {dailySalesSummary.totalBills} Bills
              </strong>
              <span className="block text-[10px] text-on-surface-variant">
                Disc Given: {formatINR(dailySalesSummary.totalDiscount)}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-surface-container-lowest border border-outline-variant/60">
              <span className="block text-[10px] font-bold uppercase text-on-surface-variant">
                Total Sale Revenue
              </span>
              <strong className="text-[18px] text-primary">
                {formatINR(dailySalesSummary.totalRevenue)}
              </strong>
              <span className="block text-[10px] text-on-surface-variant">
                GST-Inclusive Retail
              </span>
            </div>
            <div className="p-3 rounded-xl bg-surface-container-lowest border border-outline-variant/60">
              <span className="block text-[10px] font-bold uppercase text-on-surface-variant">
                Purchase Cost
              </span>
              <strong className="text-[18px] text-on-surface">
                {formatINR(dailySalesSummary.totalCost)}
              </strong>
              <span className="block text-[10px] text-on-surface-variant">
                Based on Batch Net Rate
              </span>
            </div>
            <div
              className={`p-3 rounded-xl border ${
                dailySalesSummary.netProfit >= 0
                  ? 'bg-secondary-container/25 border-secondary/40'
                  : 'bg-error-container/35 border-error/40'
              }`}
            >
              <span className="block text-[10px] font-bold uppercase text-on-surface-variant">
                {dailySalesSummary.netProfit >= 0 ? "Today's Net Profit" : "Today's Net Loss"}
              </span>
              <strong
                className={`text-[18px] ${
                  dailySalesSummary.netProfit >= 0 ? 'text-secondary' : 'text-error'
                }`}
              >
                {dailySalesSummary.netProfit >= 0 ? '+' : ''}
                {formatINR(dailySalesSummary.netProfit)}
              </strong>
              <span className="block text-[10px] text-on-surface-variant">
                {dailySalesSummary.totalRevenue > 0
                  ? `${round2((dailySalesSummary.netProfit / dailySalesSummary.totalRevenue) * 100)}% Margin`
                  : '0% Margin'}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:inline-flex w-full sm:w-auto sm:self-start p-1 rounded-lg bg-surface-container border border-outline-variant/40">
            <button
              type="button"
              onClick={() => setDailyViewMode('items')}
              className={`min-h-[40px] sm:min-h-0 px-3 py-1.5 rounded-md font-mono text-[11px] font-bold cursor-pointer text-center ${
                dailyViewMode === 'items'
                  ? 'bg-primary text-on-primary'
                  : 'text-on-surface-variant hover:text-primary'
              }`}
            >
              Items Sold Today ({dailySalesSummary.itemRows.length})
            </button>
            <button
              type="button"
              onClick={() => setDailyViewMode('bills')}
              className={`min-h-[40px] sm:min-h-0 px-3 py-1.5 rounded-md font-mono text-[11px] font-bold cursor-pointer text-center ${
                dailyViewMode === 'bills'
                  ? 'bg-secondary text-on-secondary'
                  : 'text-on-surface-variant hover:text-primary'
              }`}
            >
              Bill-wise P&amp;L ({dailySalesSummary.filteredBills.length})
            </button>
          </div>

          {dailySalesSummary.totalBills === 0 ? (
            <div className="p-8 rounded-xl bg-surface-container-lowest border border-outline-variant/60 text-center text-[13px] text-on-surface-variant">
              No sales recorded today yet. Save &amp; Print a bill in POS to track items sold and profit/loss here.
            </div>
          ) : dailyViewMode === 'items' ? (
            <div className="bg-surface-container-lowest rounded-xl border border-outline-variant/60 overflow-hidden">
              {/* Mobile Items Sold Cards */}
              <div className="md:hidden divide-y divide-outline-variant/40 text-[12px] tabular-nums">
                {dailySalesSummary.itemRows.map((row, idx) => (
                  <div key={`m-${row.invoiceNo}-${row.batchNo}-${idx}`} className="p-3.5 flex flex-col gap-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-[13.5px] text-on-surface truncate">
                          {row.medicineName}
                        </div>
                        <div className="font-mono text-[10.5px] text-on-surface-variant">
                          #{row.batchNo} · Rack {row.rack} · Qty {row.qtyText}
                        </div>
                        <div className="font-mono text-[10.5px] text-primary">
                          Bill #{row.invoiceNo} · {row.timeLabel} · {row.customerName}
                        </div>
                      </div>
                      <div className="text-right font-mono shrink-0">
                        <div className="font-extrabold text-[14px] text-primary">
                          {formatINR(row.soldAmount)}
                        </div>
                        <div
                          className={`text-[11px] font-bold ${
                            row.profit >= 0 ? 'text-secondary' : 'text-error'
                          }`}
                        >
                          {row.profit >= 0 ? '+' : ''}
                          {formatINR(row.profit)}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-primary text-on-primary font-mono text-[11px]">
                      <th className="py-2.5 px-3">Medicine / Batch</th>
                      <th className="py-2.5 px-3">Bill / Time</th>
                      <th className="py-2.5 px-3">Qty</th>
                      <th className="py-2.5 px-3 text-right">Sale ₹</th>
                      <th className="py-2.5 px-3 text-right">Cost ₹</th>
                      <th className="py-2.5 px-3 text-right">Profit / Loss</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-outline-variant/40 text-[12px] tabular-nums">
                    {dailySalesSummary.itemRows.map((row, idx) => (
                      <tr key={`${row.invoiceNo}-${row.batchNo}-${idx}`} className="hover:bg-surface-container-low">
                        <td className="py-2.5 px-3">
                          <div className="font-bold text-on-surface">{row.medicineName}</div>
                          <div className="font-mono text-[10px] text-on-surface-variant">
                            Batch #{row.batchNo} · Rack {row.rack}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                          <div className="font-bold text-primary">#{row.invoiceNo}</div>
                          <div className="text-[10px] text-on-surface-variant">
                            {row.timeLabel} · {row.customerName}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono font-semibold whitespace-nowrap">
                          {row.qtyText}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-right font-bold text-primary whitespace-nowrap">
                          {formatINR(row.soldAmount)}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-right text-on-surface-variant whitespace-nowrap">
                          {formatINR(row.totalCost)}
                        </td>
                        <td
                          className={`py-2.5 px-3 font-mono text-right font-bold whitespace-nowrap ${
                            row.profit >= 0 ? 'text-secondary' : 'text-error'
                          }`}
                        >
                          {row.profit >= 0 ? '+' : ''}
                          {formatINR(row.profit)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {dailySalesSummary.filteredBills.map((bill) => {
                const cost = bill.totalCost ?? 0;
                const profit = bill.netProfit ?? round2(bill.netRevenue - cost);
                return (
                  <div
                    key={bill.invoiceNo}
                    className="p-3.5 rounded-xl bg-surface-container-lowest border border-outline-variant/60 flex flex-col gap-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-[13px] font-bold text-primary">
                          #{bill.invoiceNo}
                        </span>
                        <span className="font-mono text-[11px] text-on-surface-variant">
                          {bill.timeLabel}
                        </span>
                        {bill.customerName && (
                          <span className="px-2 py-0.5 rounded bg-surface-container text-[11px] font-semibold text-on-surface">
                            {bill.customerName}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-3 font-mono text-[12px] tabular-nums">
                        <span>
                          Sale: <strong className="text-primary">{formatINR(bill.netRevenue)}</strong>
                        </span>
                        <span>
                          Cost: <strong className="text-on-surface">{formatINR(cost)}</strong>
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded font-bold ${
                            profit >= 0
                              ? 'bg-secondary-container text-on-secondary-container'
                              : 'bg-error-container text-on-error-container'
                          }`}
                        >
                          {profit >= 0 ? 'Profit ' : 'Loss '}
                          {profit >= 0 ? '+' : ''}
                          {formatINR(profit)}
                        </span>
                      </div>
                    </div>
                    {bill.items && bill.items.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1.5 border-t border-outline-variant/30">
                        {bill.items.map((it, i) => (
                          <span
                            key={`${bill.invoiceNo}-it-${i}`}
                            className="px-2 py-0.5 rounded bg-surface-container-low border border-outline-variant/40 font-mono text-[10px] text-on-surface"
                          >
                            {it.medicineName} ({it.strips}P{it.looseTabs > 0 ? `+${it.looseTabs}` : ''}) ·{' '}
                            {formatINR(it.soldAmount)}{' '}
                            <strong className={it.profit >= 0 ? 'text-secondary' : 'text-error'}>
                              ({it.profit >= 0 ? '+' : ''}
                              {formatINR(it.profit)})
                            </strong>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: Schedule H1 Statutory Register */}
      {effectiveSubTab === 'h1-register' && (
        <div className="bg-surface-container-lowest rounded-xl border border-outline-variant/60 overflow-hidden mb-4">
          {/* Mobile H1 Register Cards */}
          <div className="md:hidden divide-y divide-outline-variant/40 text-[12px]">
            {filteredH1.map((rec) => (
              <div key={`m-h1-${rec.id}`} className="p-3.5 flex flex-col gap-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-[14px] text-on-surface truncate">
                      {rec.medicineName}
                    </div>
                    <div className="text-[11px] text-on-surface-variant truncate">{rec.salt}</div>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-primary-fixed text-primary font-mono text-[11px] font-bold shrink-0">
                    {rec.qtyText}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-[10.5px] bg-surface-container-low rounded-lg p-2">
                  <div>
                    <span className="text-on-surface-variant">Bill: </span>
                    <strong className="text-primary">#{rec.invoiceNo}</strong> ({rec.date})
                  </div>
                  <div className="text-right">
                    <span className="text-on-surface-variant">Batch: </span>
                    <strong>#{rec.batchNo}</strong>
                  </div>
                  <div className="truncate">
                    <span className="text-on-surface-variant">Patient: </span>
                    <strong className="text-on-surface">{rec.patientName}</strong>
                  </div>
                  <div className="text-right truncate text-secondary font-bold">
                    {rec.doctorName} ({rec.doctorRegNo})
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-primary text-on-primary font-mono text-[11px]">
                  <th className="py-2.5 px-3">Date / Inv #</th>
                  <th className="py-2.5 px-3">Patient</th>
                  <th className="py-2.5 px-3">Prescribing Doctor</th>
                  <th className="py-2.5 px-3">Schedule H1 / X Drug</th>
                  <th className="py-2.5 px-3">Batch</th>
                  <th className="py-2.5 px-3 text-right">Qty</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/40 text-[12px]">
                {filteredH1.map((rec) => (
                  <tr key={rec.id} className="hover:bg-surface-container-low">
                    <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                      <div className="font-bold text-primary">#{rec.invoiceNo}</div>
                      <div className="text-[10px] text-on-surface-variant">{rec.date}</div>
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-bold text-on-surface">{rec.patientName}</div>
                      <div className="font-mono text-[10px] text-on-surface-variant">
                        {rec.patientPhone}
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-on-surface">{rec.doctorName}</div>
                      <div className="font-mono text-[10px] text-secondary font-bold">
                        Reg: {rec.doctorRegNo}
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-bold text-on-surface">{rec.medicineName}</div>
                      <div className="text-[11px] text-on-surface-variant">{rec.salt}</div>
                    </td>
                    <td className="py-2.5 px-3 font-mono">#{rec.batchNo}</td>
                    <td className="py-2.5 px-3 font-mono text-right font-bold whitespace-nowrap">
                      {rec.qtyText}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Receive Khata Payment Modal */}
      {paymentModalCust && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-primary/45 md:backdrop-blur-xs p-4">
          <div className="w-full max-w-sm bg-surface-container-lowest rounded-xl border border-outline-variant shadow-xl overflow-hidden">
            <div className="px-4 py-3 bg-secondary text-on-secondary flex items-center justify-between">
              <span className="font-bold text-[15px]">Receive Khata Payment</span>
              <button
                type="button"
                onClick={() => setPaymentModalCust(null)}
                aria-label="Close payment modal"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg hover:bg-black/10 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>
            <div className="p-4 flex flex-col gap-3">
              <div>
                <div className="font-bold text-[14px] text-primary">{paymentModalCust.name}</div>
                <div className="font-mono text-[11px] text-on-surface-variant">
                  Current Udhaar: {formatINR(paymentModalCust.khataBalance)}
                </div>
              </div>
              <div>
                <label className="block font-mono text-[11px] font-bold text-on-surface-variant mb-1">
                  Amount Received (₹)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={payAmount}
                  onChange={(e) => {
                    const raw = e.target.value;
                    if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
                      setPayAmount(raw);
                    }
                  }}
                  className="w-full h-10 px-3 rounded-lg border border-outline-variant font-mono text-[14px] font-bold"
                />
              </div>
              <div>
                <label className="block font-mono text-[11px] font-bold text-on-surface-variant mb-1">
                  Mode
                </label>
                <select
                  value={payMode}
                  onChange={(e) => setPayMode(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-outline-variant text-[13px] font-semibold"
                >
                  <option value="UPI">UPI Settled</option>
                  <option value="Cash">Cash Counter</option>
                  <option value="Bank Transfer">NEFT / Bank</option>
                </select>
              </div>
              <button
                type="button"
                onClick={() => {
                  const amt = parseFloat(payAmount);
                  if (amt > 0) {
                    onReceiveCustomerPayment(paymentModalCust.id, amt, payMode);
                    setPaymentModalCust(null);
                  }
                }}
                className="w-full min-h-[44px] rounded-lg bg-secondary text-on-secondary font-bold text-[14px] cursor-pointer"
              >
                Post Receipt to Khata
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Raise Purchase Return / Debit Note Modal */}
      {debitModalOpen && (() => {
        const medMap = new Map(medicines.map((m) => [m.id, m]));
        const supplierBatches = batches.filter(
          (b) =>
            b.stripsInStock > 0 &&
            b.status !== 'returned' &&
            (!dnSupplier ||
              b.supplierName.trim().toLowerCase() === dnSupplier.trim().toLowerCase())
        );

        const selectedDnItems: DebitNoteItem[] = [];
        let dnTotal = 0;
        supplierBatches.forEach((b) => {
          const qty = Math.min(b.stripsInStock, Math.max(0, dnQtys[b.id] ?? 0));
          if (qty <= 0) return;
          const med = medMap.get(b.medicineId);
          if (!med) return;
          const gstPct = b.batchGstRate ?? med.gstPct;
          const unitCost = b.netRate ?? round2(b.ptr * (1 + gstPct / 100));
          const amt = round2(unitCost * qty);
          dnTotal = round2(dnTotal + amt);
          selectedDnItems.push({
            batchId: b.id,
            medicineId: med.id,
            medicineName: med.name,
            batchNo: b.batchNo,
            expiry: b.expiry,
            stripsReturned: qty,
            ptr: b.ptr,
            gstPct,
            amount: amt,
          });
        });

        return (
          <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-primary/45 md:backdrop-blur-xs p-0 md:p-4">
            <div className="w-full md:max-w-xl bg-surface-container-lowest rounded-t-2xl md:rounded-xl border border-outline-variant shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
              <div className="px-4 py-3 bg-error text-on-error flex items-center justify-between">
                <div>
                  <h2 className="font-bold text-[15px]">
                    Raise Purchase Return / Debit Note
                  </h2>
                  <div className="font-mono text-[11px] opacity-90">
                    Deducts stock &amp; adjusts Distributor payable automatically
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDebitModalOpen(false)}
                  aria-label="Close debit note modal"
                  className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg hover:bg-black/10 cursor-pointer shrink-0"
                >
                  <span className="material-symbols-outlined text-[20px]">close</span>
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block font-mono text-[11px] font-bold text-on-surface-variant mb-1">
                      Distributor / Stockist
                    </label>
                    <select
                      value={dnSupplier}
                      onChange={(e) => {
                        setDnSupplier(e.target.value);
                        setDnQtys({});
                      }}
                      className="w-full h-10 md:h-9 px-2.5 rounded-lg border border-outline-variant text-[12px] font-bold text-primary"
                    >
                      {distributorsList.map((d) => (
                        <option key={d.key} value={d.name}>
                          {d.name} (Due {formatINR(d.totalBalanceDue, false)})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-mono text-[11px] font-bold text-on-surface-variant mb-1">
                      Return Reason
                    </label>
                    <select
                      value={dnReason}
                      onChange={(e) =>
                        setDnReason(e.target.value as DebitNoteRecord['reason'])
                      }
                      className="w-full h-10 md:h-9 px-2.5 rounded-lg border border-outline-variant text-[12px] font-bold"
                    >
                      <option value="Expired">Expired</option>
                      <option value="Near Expiry">Near Expiry</option>
                      <option value="Damaged">Damaged</option>
                      <option value="Rate Diff / Excess">Rate Diff / Excess</option>
                    </select>
                  </div>
                </div>

                {supplierBatches.length === 0 ? (
                  <p className="p-4 text-center text-[12px] text-on-surface-variant bg-surface-container-low rounded-lg">
                    No active stock batches found for {dnSupplier || 'this distributor'}.
                  </p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {supplierBatches.map((b) => {
                      const med = medMap.get(b.medicineId);
                      if (!med) return null;
                      const days = getDaysToExpiry(b.expiryDate);
                      const qty = dnQtys[b.id] ?? 0;
                      return (
                        <div
                          key={b.id}
                          className="p-3 rounded-lg bg-surface-container-low border border-outline-variant/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-[13px] text-primary truncate">
                              {med.name}
                            </div>
                            <div className="font-mono text-[10px] text-on-surface-variant">
                              Batch #{b.batchNo} · Exp {b.expiry}{' '}
                              {days <= 0 ? '(EXPIRED)' : days <= 90 ? `(${days}d left)` : ''} ·
                              In Stock: {b.stripsInStock}P · Rate {formatINR(b.netRate ?? b.ptr)}
                            </div>
                          </div>
                          <div className="flex items-center justify-end gap-1.5 shrink-0 font-mono">
                            <button
                              type="button"
                              onClick={() =>
                                setDnQtys((prev) => ({ ...prev, [b.id]: b.stripsInStock }))
                              }
                              className="min-h-[38px] md:min-h-0 px-3 md:px-2 py-1 rounded bg-surface-container text-[11px] md:text-[10px] font-bold text-primary cursor-pointer"
                            >
                              All
                            </button>
                            <input
                              type="number"
                              min={0}
                              max={b.stripsInStock}
                              value={qty}
                              onChange={(e) => {
                                const val = Math.min(
                                  b.stripsInStock,
                                  Math.max(0, parseInt(e.target.value, 10) || 0)
                                );
                                setDnQtys((prev) => ({ ...prev, [b.id]: val }));
                              }}
                              className="w-20 md:w-16 h-10 md:h-8 px-2 rounded border border-outline-variant bg-surface-container-lowest text-right font-bold text-[12px]"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="p-3 rounded-lg bg-error-container/50 border border-error/30 flex items-center justify-between font-mono tabular-nums">
                  <span className="text-[12px] font-bold text-on-error-container">
                    Debit Note Total ({selectedDnItems.length} batches):
                  </span>
                  <strong className="text-[18px] text-error">{formatINR(dnTotal)}</strong>
                </div>
              </div>

              <div className="p-3 border-t border-outline-variant/40 flex gap-2 bg-surface-container-lowest">
                <button
                  type="button"
                  onClick={() => setDebitModalOpen(false)}
                  className="flex-1 min-h-[42px] rounded-lg bg-surface-container text-primary font-bold text-[13px] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={selectedDnItems.length === 0 || !onCreateDebitNote}
                  onClick={() => {
                    if (!onCreateDebitNote || selectedDnItems.length === 0) return;
                    onCreateDebitNote(dnSupplier || 'Wholesale Stockist', dnReason, selectedDnItems);
                    setDebitModalOpen(false);
                    updatePurchasedNav({
                      purchasedTab: 'debit-notes',
                      selectedDistributorKey: null,
                      selectedBillKey: null,
                    });
                  }}
                  className="flex-1 min-h-[42px] rounded-lg bg-error text-on-error font-bold text-[13px] disabled:opacity-45 cursor-pointer"
                >
                  Issue Debit Note &amp; Deduct Due
                </button>
              </div>
            </div>
          </div>
        );
      })()}
      {stockistPayTarget && (
        <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-primary/45 md:backdrop-blur-xs p-0 md:p-4">
          <div className="w-full md:max-w-sm bg-surface-container-lowest rounded-t-2xl md:rounded-xl border border-outline-variant shadow-2xl overflow-hidden">
            <div className="px-4 py-3 bg-primary text-on-primary flex items-center justify-between">
              <div className="min-w-0">
                <h2 className="font-bold text-[15px] truncate">
                  Pay Distributor Bill
                </h2>
                <div className="font-mono text-[11px] opacity-85 truncate">
                  {stockistPayTarget.supplierName} · Bill #{stockistPayTarget.invoiceNo}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setStockistPayTarget(null)}
                aria-label="Close payment dialog"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg hover:bg-white/10 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            <div className="p-4 flex flex-col gap-3 font-mono">
              <div className="p-2.5 rounded-lg bg-surface-container-low border border-outline-variant/40 text-[12px] flex flex-col gap-1 tabular-nums">
                <div className="flex justify-between">
                  <span className="text-on-surface-variant">Bill Total:</span>
                  <strong>{formatINR(stockistPayTarget.amount)}</strong>
                </div>
                <div className="flex justify-between text-secondary">
                  <span>Already Paid:</span>
                  <strong>{formatINR(stockistPayTarget.paidAmount)}</strong>
                </div>
                <div className="flex justify-between text-error pt-1 border-t border-outline-variant/40">
                  <span>Balance Due:</span>
                  <strong>{formatINR(stockistPayTarget.balance)}</strong>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-on-surface-variant mb-1">
                  Payment Amount (₹)
                </label>
                <div className="flex gap-2">
                  <input
                    type="number"
                    min={1}
                    max={stockistPayTarget.balance}
                    step="0.01"
                    autoFocus
                    value={stockistPayInput}
                    onChange={(e) => setStockistPayInput(e.target.value)}
                    className="flex-1 h-10 px-3 rounded-lg border border-outline-variant text-right font-bold text-[15px] text-primary"
                  />
                  <button
                    type="button"
                    onClick={() => setStockistPayInput(String(stockistPayTarget.balance))}
                    className="px-3 h-10 rounded-lg bg-surface-container text-primary text-[11px] font-bold cursor-pointer"
                  >
                    Full Due
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-on-surface-variant mb-1">
                  Paid From
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setStockistPayMode('upi')}
                    className={`min-h-[38px] rounded-lg border text-[12px] font-bold cursor-pointer transition-colors ${
                      stockistPayMode === 'upi'
                        ? 'bg-primary text-on-primary border-primary'
                        : 'bg-surface-container-low text-primary border-outline-variant'
                    }`}
                  >
                    Bank / UPI
                  </button>
                  <button
                    type="button"
                    onClick={() => setStockistPayMode('cash')}
                    className={`min-h-[38px] rounded-lg border text-[12px] font-bold cursor-pointer transition-colors ${
                      stockistPayMode === 'cash'
                        ? 'bg-primary text-on-primary border-primary'
                        : 'bg-surface-container-low text-primary border-outline-variant'
                    }`}
                  >
                    Cash Register
                  </button>
                </div>
              </div>

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setStockistPayTarget(null)}
                  className="flex-1 min-h-[42px] rounded-lg bg-surface-container text-primary font-bold text-[13px] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const amt = Math.min(
                      stockistPayTarget.balance,
                      Math.max(0, round2(parseFloat(stockistPayInput) || 0))
                    );
                    if (amt <= 0) return;
                    onSettleStockist(stockistPayTarget.stockistId, amt, stockistPayMode);
                    setStockistPayTarget(null);
                  }}
                  className="flex-1 min-h-[42px] rounded-lg bg-primary text-on-primary font-bold text-[13px] cursor-pointer"
                >
                  Record Payment
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {mode === 'purchased' && (
        <BillUploadModal
          isOpen={showBillUploadModal}
          onClose={() => setShowBillUploadModal(false)}
          medicines={medicines}
          batches={batches}
          stockists={stockists}
          forceMobileView={forceMobileView}
          onApplyExtractedItems={(items) => onBulkInwardGrn?.(items)}
          onTransferToPurchaseEntry={(payload) => {
            setIncomingPurchaseTransfer({ payload, nonce: Date.now() });
            updatePurchasedNav({
              purchasedTab: 'purchase-entry',
              selectedDistributorKey: null,
              selectedBillKey: null,
            });
          }}
        />
      )}
    </div>
  );
};
