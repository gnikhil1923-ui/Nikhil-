import { BillTier, Customer, ShiftBillEntry, SoldItemEntry } from '../types/pharmacy';
import { round2 } from './billing';

export interface CustomerMedicineMemory {
  medicineId: string;
  medicineName: string;
  lastDateKey: string;
  lastInvoiceNo: string;
  lastUnitRate: number | null;
  lastDiscPct: number;
  lastMrp: number;
  lastBillTier: BillTier;
  lastStrips: number;
  lastLooseTabs: number;
  packUnit: string;
  billCount: number;
}

export interface CustomerPurchaseMemory {
  totalBills: number;
  lastBill: ShiftBillEntry | null;
  lastDateKey: string;
  lastBillTier: BillTier | null;
  medicines: CustomerMedicineMemory[];
  byMedicineId: Map<string, CustomerMedicineMemory>;
}

function normalizeName(name?: string | null): string {
  return (name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function matchesCustomer(
  bill: ShiftBillEntry,
  customer: Pick<Customer, 'id' | 'name'>
): boolean {
  if (bill.customerId && bill.customerId === customer.id) return true;
  const custNorm = normalizeName(customer.name);
  if (!custNorm || custNorm.includes('walk-in') || custNorm.includes('walk in')) return false;
  const billNorm = normalizeName(bill.customerName);
  return billNorm.length > 0 && billNorm === custNorm;
}

function deriveUnitRate(item: SoldItemEntry, billTier: BillTier): number | null {
  if (typeof item.unitRate === 'number' && Number.isFinite(item.unitRate) && item.unitRate > 0) {
    return round2(item.unitRate);
  }
  const packSize = Math.max(1, item.packSize || 1);
  const effectivePacks = (item.strips || 0) + (item.looseTabs || 0) / packSize;
  if (effectivePacks > 0 && item.soldAmount > 0) {
    const gstPct = item.gstPct ?? 0;
    const approxPreGst = gstPct > 0 ? item.soldAmount / (1 + gstPct / 100) : item.soldAmount;
    return round2(approxPreGst / effectivePacks);
  }
  if (billTier === 'doctor' && typeof item.mrp === 'number' && item.mrp > 0) {
    return null;
  }
  return null;
}

function deriveDiscPct(item: SoldItemEntry): number {
  if (typeof item.discPct === 'number' && Number.isFinite(item.discPct) && item.discPct >= 0) {
    return round2(Math.min(100, item.discPct));
  }
  return 0;
}

/**
 * Builds medicine-by-medicine rate & purchase history for a specific customer or doctor
 * from cloud-synced `salesHistory` (most recent bill wins for last agreed rate/discount).
 */
export function computeCustomerPurchaseMemory(
  salesHistory: ShiftBillEntry[],
  customer: Pick<Customer, 'id' | 'name'>
): CustomerPurchaseMemory {
  const matching = salesHistory
    .filter((b) => matchesCustomer(b, customer))
    .slice()
    .sort((a, b) => {
      const cmp = (b.dateKey || '').localeCompare(a.dateKey || '');
      if (cmp !== 0) return cmp;
      return (b.invoiceNo || '').localeCompare(a.invoiceNo || '');
    });

  const byMedicineId = new Map<string, CustomerMedicineMemory>();

  for (const bill of matching) {
    const tier: BillTier = bill.billTier === 'doctor' ? 'doctor' : 'retail';
    for (const item of bill.items ?? []) {
      if (!item.medicineId) continue;
      const existing = byMedicineId.get(item.medicineId);
      if (existing) {
        existing.billCount += 1;
        continue;
      }
      byMedicineId.set(item.medicineId, {
        medicineId: item.medicineId,
        medicineName: item.medicineName,
        lastDateKey: bill.dateKey,
        lastInvoiceNo: bill.invoiceNo,
        lastUnitRate: deriveUnitRate(item, tier),
        lastDiscPct: deriveDiscPct(item),
        lastMrp: item.mrp ?? 0,
        lastBillTier: tier,
        lastStrips: Math.max(0, item.strips || 0),
        lastLooseTabs: Math.max(0, item.looseTabs || 0),
        packUnit: item.packUnit || 'Tab',
        billCount: 1,
      });
    }
  }

  const medicines = Array.from(byMedicineId.values()).sort(
    (a, b) =>
      b.lastDateKey.localeCompare(a.lastDateKey) ||
      b.billCount - a.billCount ||
      a.medicineName.localeCompare(b.medicineName)
  );

  return {
    totalBills: matching.length,
    lastBill: matching[0] ?? null,
    lastDateKey: matching[0]?.dateKey ?? '',
    lastBillTier: matching[0]?.billTier ?? null,
    medicines,
    byMedicineId,
  };
}

export function formatShortDateKey(dateKey?: string): string {
  if (!dateKey || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return dateKey || '';
  const [, mm, dd] = dateKey.split('-');
  const months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  const mIdx = Math.max(0, Math.min(11, Number(mm) - 1));
  return `${Number(dd)} ${months[mIdx]}`;
}

export function formatQtySummary(strips: number, looseTabs: number, packUnit = 'Tab'): string {
  const parts: string[] = [];
  if (strips > 0) parts.push(`${strips} st`);
  if (looseTabs > 0) parts.push(`${looseTabs} ${packUnit}`);
  return parts.join(' + ') || '1 st';
}
