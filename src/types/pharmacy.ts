export type TabId =
  | 'home'
  | 'pos-billing'
  | 'medicine-and-stock'
  | 'sales'
  | 'doctor-and-party-ledger'
  | 'purchased'
  | 'reports'
  | 'monthly-analytics'
  | 'expiry-returns'
  | 'stock-audit'
  | 'drug-safety'
  | 'price-alerts'
  | 'activity-log'
  | 'settings';

export type SettingsSectionId =
  | 'invoice'
  | 'sales'
  | 'thermal'
  | 'prefixes'
  | 'account';

export type PrintFormatOption = 'thermal' | 'a4' | 'a6';
export type InvoiceCopyOption =
  | 'Original for Buyer'
  | 'Duplicate for Transporter'
  | 'Supplier Copy';

export interface InvoiceSettings {
  storeName: string;
  tagline: string;
  address: string;
  phone: string;
  gstin: string;
  dlNo: string;
  stateLabel: string;
  upiId: string;
  termsAndConditions: string;
  defaultRetailFormat: PrintFormatOption;
  defaultWholesaleFormat: PrintFormatOption;
  defaultCopyType: InvoiceCopyOption;
  showMrpSavings: boolean;
  showPartyGstinOnPrint: boolean;
  showSignatory: boolean;
}

export interface SalesSettings {
  defaultBillTier: BillTier;
  defaultPaymentMode: TenderChannel;
  defaultPosSearchMode: 'medicine' | 'salt';
  defaultBillDiscountPct: number;
  enableRoundOff: boolean;
  allowLooseTabletBilling: boolean;
  showFreeQtyColumn: boolean;
  showGenericSwapBanner: boolean;
  blockExpiredBatchSale: boolean;
  enforceCreditLimit: boolean;
  autoOpenReceiptAfterSave: boolean;
  saleSuccessSound?: boolean;
}

export interface ThermalPrinterSettings {
  paperWidth: '80mm' | '58mm';
  fontSize: 'compact' | 'standard' | 'large';
  headerStyle: 'bold' | 'compact';
  showStoreGstinAndDl: boolean;
  showBatchAndExpiry: boolean;
  showGstBreakup: boolean;
  showDiscountLines: boolean;
  showMrpColumn: boolean;
  showQrOnReceipt: boolean;
  footerNote: string;
  autoTriggerPrintDialog: boolean;
}

export interface PrefixSequenceSettings {
  invoicePrefix: string;
  retailSeriesLabel: string;
  wholesaleSeriesLabel: string;
  creditNotePrefix: string;
  creditNoteNextNo: number;
  debitNotePrefix: string;
  debitNoteNextNo: number;
  poPrefix: string;
  poNextNo: number;
  grnPrefix: string;
}

export interface AccountOperatorSettings {
  counter01Operator?: string;
  counter02Operator?: string;
}

export interface AppSettings {
  invoice: InvoiceSettings;
  sales: SalesSettings;
  thermal: ThermalPrinterSettings;
  prefixes: PrefixSequenceSettings;
  account: AccountOperatorSettings;
}

export type ScheduleType = 'OTC' | 'H' | 'H1' | 'X';

export type SaleMode = 'cash' | 'credit';

export type BillTier = 'retail' | 'doctor';

export type TenderChannel = 'cash' | 'upi' | 'khata';

export interface MedicineBatch {
  id: string;
  medicineId: string;
  batchNo: string;
  expiry: string; // MM/YY format
  expiryDate: string; // ISO YYYY-MM-DD for sorting and days-remaining math
  mrp: number; // MRP per strip (INR)
  baseRate: number; // Retail selling rate per strip (pre-GST)
  doctorRate?: number; // Doctor / Clinic selling rate per strip (pre-GST)
  ptr: number; // Purchase rate to retailer
  netRate?: number; // Effective net purchase rate per pack (after scheme/disc/GST)
  defaultDiscPct: number;
  stripsInStock: number;
  looseTabsInStock: number;
  supplierName: string;
  status: 'active' | 'clearance' | 'returned' | 'quarantined';
  clearanceDiscPct?: number;
  batchGstRate?: 0 | 5 | 12 | 18;
  scheme?: string;
  freePacks?: number;
  gstMode?: 'excl' | 'incl';
  purchaseDiscountPct?: number;
  netPurchaseAmount?: number;
  purchaseInvoiceNo?: string;
  purchaseDate?: string;
}

export interface Medicine {
  id: string;
  name: string;
  manufacturer: string;
  salt: string;
  saltGroupKey: string; // Normalized key to match generic equivalents
  rack: string;
  packSize: number; // Tablets/Capsules per strip or 1 for bottle/pen
  packUnit: string; // 'Tab' | 'Cap' | 'ml' | 'Pen'
  schedule: ScheduleType;
  hsn: string;
  gstPct: 0 | 5 | 12 | 18;
  barcode: string;
  coldChain?: boolean;
  isGenericPreferred?: boolean;
  minStock?: number;
}

export interface CartLineItem {
  lineId: string;
  medicineId: string;
  batchId: string;
  strips: number;
  looseTabs: number;
  discPct: number;
  discMode?: BillDiscountMode;
  discAmt?: number;
  customRate?: number;
  freeStrips?: number;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  khataBalance: number;
  creditLimit: number;
  loyaltyPoints: number;
  lastVisit: string;
  defaultDiscPct?: number;
  defaultBillTier?: BillTier;
  rateNote?: string;
  transactions: {
    id: string;
    date: string;
    type: 'bill' | 'payment';
    invoiceNo?: string;
    amount: number;
    mode: string;
  }[];
}

export interface Doctor {
  id: string;
  name: string;
  qualification: string;
  regNo: string;
  clinic: string;
}

export type BillDiscountMode = 'pct' | 'amt';

export interface BillDiscountConfig {
  mode: BillDiscountMode;
  value: number;
}

export interface HeldBill {
  id: string;
  heldAt: string;
  customerId: string;
  doctorId: string;
  saleMode: SaleMode;
  billTier?: BillTier;
  billDiscount?: BillDiscountConfig;
  items: CartLineItem[];
  totalAmount: number;
}

export interface ScheduleH1Record {
  id: string;
  invoiceNo: string;
  date: string;
  patientName: string;
  patientPhone: string;
  doctorName: string;
  doctorRegNo: string;
  medicineName: string;
  salt: string;
  batchNo: string;
  qtyText: string;
}

export interface StockistPayable {
  id: string;
  supplierName: string;
  gstin: string;
  invoiceNo: string;
  invoiceDate: string;
  dueDate: string;
  amount: number;
  paidAmount: number;
  status: 'pending' | 'partial' | 'settled';
}

export interface InvoiceRecord {
  invoiceNo: string;
  series: string;
  dateStr: string;
  timeStr: string;
  customer: Customer;
  doctor: Doctor;
  saleMode: SaleMode;
  billTier?: BillTier;
  tenderChannel: TenderChannel;
  billDiscount?: BillDiscountConfig;
  items: {
    medicine: Medicine;
    batch: MedicineBatch;
    strips: number;
    looseTabs: number;
    free?: number;
    discPct: number;
    unitRate?: number;
    baseAmount?: number;
    mrpTotal: number;
    taxableAmount: number;
    gstAmount: number;
    lineTotalInclTax: number;
  }[];
  summary: BillSummary;
}

export interface BillSummary {
  itemCount: number;
  totalStrips: number;
  totalLooseTabs: number;
  subtotalMrp: number;
  baseAmountBeforeDisc: number;
  itemDiscountTotal: number;
  billDiscountAmount: number;
  tradeDiscount: number;
  taxableValue: number;
  cgstTotal: number;
  sgstTotal: number;
  gstBreakdown: { rate: number; cgst: number; sgst: number }[];
  exactGrandTotal: number;
  roundOff: number;
  netPayable: number;
}

export interface SoldItemEntry {
  medicineId: string;
  batchId?: string;
  medicineName: string;
  salt?: string;
  batchNo: string;
  expiry?: string;
  rack: string;
  strips: number;
  looseTabs: number;
  freeStrips?: number;
  packSize: number;
  packUnit: string;
  gstPct?: 0 | 5 | 12 | 18;
  mrp?: number;
  unitRate?: number;
  discPct?: number;
  costPerPack: number;
  totalCost: number;
  soldAmount: number;
  profit: number;
}

export interface ShiftBillEntry {
  invoiceNo: string;
  shift: 'Counter 01' | 'Counter 02';
  dateKey: string;
  timeLabel: string;
  customerId?: string;
  customerName?: string;
  billTier?: BillTier;
  tenderChannel?: TenderChannel;
  itemCount: number;
  totalStrips: number;
  totalLooseTabs: number;
  tradeDiscount: number;
  billDiscount?: number;
  netRevenue: number;
  taxableTotal?: number;
  gstTotal?: number;
  totalCost?: number;
  netProfit?: number;
  items?: SoldItemEntry[];
}

export interface SalesReturnItem {
  medicineId: string;
  batchId?: string;
  medicineName: string;
  batchNo: string;
  strips: number;
  looseTabs: number;
  packSize: number;
  packUnit: string;
  gstPct: 0 | 5 | 12 | 18;
  refundAmount: number;
  costReversed: number;
}

export interface SalesReturnRecord {
  id: string;
  returnNo: string;
  originalInvoiceNo: string;
  dateKey: string;
  dateStr: string;
  timeStr: string;
  customerId?: string;
  customerName: string;
  refundMode: TenderChannel;
  reason: string;
  items: SalesReturnItem[];
  totalRefund: number;
  totalCostReversed: number;
  profitAdjusted: number;
}

export interface DebitNoteItem {
  batchId: string;
  medicineId: string;
  medicineName: string;
  batchNo: string;
  expiry: string;
  stripsReturned: number;
  ptr: number;
  gstPct: 0 | 5 | 12 | 18;
  amount: number;
}

export interface DebitNoteRecord {
  id: string;
  debitNoteNo: string;
  supplierName: string;
  dateKey: string;
  dateStr: string;
  reason: 'Expired' | 'Near Expiry' | 'Damaged' | 'Rate Diff / Excess';
  items: DebitNoteItem[];
  totalAmount: number;
  deductedFromPayable: number;
}

export interface PurchaseOrderItem {
  medicineId: string;
  medicineName: string;
  salt: string;
  packUnit: string;
  currentPacks: number;
  minStock: number;
  orderPacks: number;
  estPtr: number;
  estAmount: number;
}

export interface PurchaseOrderRecord {
  id: string;
  poNo: string;
  dateStr: string;
  supplierName: string;
  items: PurchaseOrderItem[];
  estTotal: number;
  status: 'draft' | 'sent';
}

export interface DaybookEntry {
  id: string;
  dateKey: string;
  timeLabel: string;
  title: string;
  category: 'expense' | 'cash-in' | 'cash-out';
  mode: 'cash' | 'upi';
  amount: number;
}

