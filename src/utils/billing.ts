import {
  BillDiscountConfig,
  BillSummary,
  BillTier,
  CartLineItem,
  Medicine,
  MedicineBatch,
} from '../types/pharmacy';

export function formatINR(amount: number, showDecimals = true): string {
  const absVal = Math.abs(amount);
  const formatted = absVal.toLocaleString('en-IN', {
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  });
  return `${amount < 0 ? '-' : ''}₹${formatted}`;
}

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function getEffectiveQty(strips: number, looseTabs: number, packSize: number): number {
  const safePack = packSize > 0 ? packSize : 1;
  return strips + looseTabs / safePack;
}

export function getBatchTierRate(batch: MedicineBatch, billTier: BillTier): number {
  if (billTier === 'doctor') {
    return batch.doctorRate ?? round2(batch.ptr * 1.1);
  }
  return batch.baseRate;
}

export function getBatchCostPerPack(batch: MedicineBatch, med?: Medicine): number {
  if (batch.netRate !== undefined && Number.isFinite(batch.netRate) && batch.netRate > 0) {
    return batch.netRate;
  }
  const gstRate = batch.batchGstRate ?? med?.gstPct ?? 12;
  const afterDisc = batch.ptr * (1 - (batch.purchaseDiscountPct ?? 0) / 100);
  if (batch.gstMode === 'incl') return round2(afterDisc);
  if (batch.gstMode === 'excl') return round2(afterDisc * (1 + gstRate / 100));
  return round2(batch.ptr);
}

export function computeLineMetrics(
  line: CartLineItem,
  medicine: Medicine,
  batch: MedicineBatch,
  billTier: BillTier = 'retail'
) {
  const totalStrips = line.strips;
  const qtyFactor = getEffectiveQty(totalStrips, line.looseTabs, medicine.packSize);
  const tierRate = line.customRate ?? getBatchTierRate(batch, billTier);

  const mrpTotal = round2(batch.mrp * qtyFactor);
  const baseBeforeDisc = round2(tierRate * qtyFactor);
  const clearanceMinPct =
    batch.status === 'clearance' && batch.clearanceDiscPct ? batch.clearanceDiscPct : 0;

  let effectiveDisc = 0;
  let lineTotalInclTax = baseBeforeDisc;
  let tradeDiscount = 0;

  if (line.discMode === 'amt') {
    const rawAmt = Math.max(0, Number.isFinite(line.discAmt) ? line.discAmt ?? 0 : 0);
    const clearanceMinAmt = round2(baseBeforeDisc * (clearanceMinPct / 100));
    tradeDiscount = round2(Math.min(baseBeforeDisc, Math.max(rawAmt, clearanceMinAmt)));
    lineTotalInclTax = round2(Math.max(0, baseBeforeDisc - tradeDiscount));
    effectiveDisc = baseBeforeDisc > 0 ? round2((tradeDiscount / baseBeforeDisc) * 100) : 0;
  } else {
    effectiveDisc = Math.max(
      clearanceMinPct,
      Math.min(100, Math.max(0, Number.isFinite(line.discPct) ? line.discPct : 0))
    );
    // Retail / Doctor Rate already includes GST — never add GST on top
    lineTotalInclTax = round2(Math.max(0, baseBeforeDisc * (1 - effectiveDisc / 100)));
    tradeDiscount = round2(baseBeforeDisc - lineTotalInclTax);
  }

  const discountedRatePerStrip =
    qtyFactor > 0 ? round2(lineTotalInclTax / qtyFactor) : round2(tierRate);
  const gstPct = batch.batchGstRate ?? medicine.gstPct;
  const taxableAmount =
    gstPct > 0 ? round2(lineTotalInclTax / (1 + gstPct / 100)) : lineTotalInclTax;
  const gstAmount = round2(lineTotalInclTax - taxableAmount);
  const cgst = round2(gstAmount / 2);
  const sgst = round2(gstAmount - cgst);

  return {
    totalStrips,
    qtyFactor,
    tierRate,
    effectiveDisc,
    mrpTotal,
    baseBeforeDisc,
    discountedRatePerStrip,
    taxableAmount,
    tradeDiscount,
    gstAmount,
    cgst,
    sgst,
    lineTotalInclTax,
  };
}

export function computeBillSummary(
  cart: CartLineItem[],
  medicines: Medicine[],
  batches: MedicineBatch[],
  billTier: BillTier = 'retail',
  billDiscount: BillDiscountConfig = { mode: 'pct', value: 0 },
  enableRoundOff = true
): BillSummary {
  let totalStrips = 0;
  let totalLooseTabs = 0;
  let subtotalMrp = 0;
  let baseAmountBeforeDisc = 0;
  let itemDiscountTotal = 0;
  let afterItemDiscTotal = 0;

  const lineBreakdown: Array<{ gstPct: number; lineTotalInclTax: number }> = [];

  for (const line of cart) {
    const med = medicines.find((m) => m.id === line.medicineId);
    const batch = batches.find((b) => b.id === line.batchId);
    if (!med || !batch) continue;

    const metrics = computeLineMetrics(line, med, batch, billTier);
    totalStrips += metrics.totalStrips;
    totalLooseTabs += line.looseTabs;
    subtotalMrp = round2(subtotalMrp + metrics.mrpTotal);
    baseAmountBeforeDisc = round2(baseAmountBeforeDisc + metrics.baseBeforeDisc);
    itemDiscountTotal = round2(itemDiscountTotal + metrics.tradeDiscount);
    afterItemDiscTotal = round2(afterItemDiscTotal + metrics.lineTotalInclTax);

    lineBreakdown.push({
      gstPct: batch.batchGstRate ?? med.gstPct,
      lineTotalInclTax: metrics.lineTotalInclTax,
    });
  }

  const rawBillDiscVal = Number.isFinite(billDiscount.value) ? Math.max(0, billDiscount.value) : 0;
  const billDiscountAmount =
    afterItemDiscTotal <= 0
      ? 0
      : billDiscount.mode === 'pct'
      ? round2(afterItemDiscTotal * (Math.min(100, rawBillDiscVal) / 100))
      : round2(Math.min(afterItemDiscTotal, rawBillDiscVal));

  const tradeDiscount = round2(itemDiscountTotal + billDiscountAmount);
  const exactGrandTotal = round2(Math.max(0, afterItemDiscTotal - billDiscountAmount));
  const netPayable = enableRoundOff ? Math.round(exactGrandTotal) : exactGrandTotal;
  const roundOff = enableRoundOff ? round2(netPayable - exactGrandTotal) : 0;

  const ratioAfterBillDisc =
    afterItemDiscTotal > 0 ? exactGrandTotal / afterItemDiscTotal : 1;

  let taxableValue = 0;
  let cgstTotal = 0;
  let sgstTotal = 0;
  const gstMap = new Map<number, { cgst: number; sgst: number }>();

  for (const item of lineBreakdown) {
    const netLineIncl = round2(item.lineTotalInclTax * ratioAfterBillDisc);
    const lineTaxable =
      item.gstPct > 0 ? round2(netLineIncl / (1 + item.gstPct / 100)) : netLineIncl;
    const lineGst = round2(netLineIncl - lineTaxable);
    const lineCgst = round2(lineGst / 2);
    const lineSgst = round2(lineGst - lineCgst);

    taxableValue = round2(taxableValue + lineTaxable);
    cgstTotal = round2(cgstTotal + lineCgst);
    sgstTotal = round2(sgstTotal + lineSgst);

    const prev = gstMap.get(item.gstPct) ?? { cgst: 0, sgst: 0 };
    gstMap.set(item.gstPct, {
      cgst: round2(prev.cgst + lineCgst),
      sgst: round2(prev.sgst + lineSgst),
    });
  }

  const gstBreakdown = Array.from(gstMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([rate, vals]) => ({ rate, ...vals }));

  return {
    itemCount: cart.length,
    totalStrips,
    totalLooseTabs,
    subtotalMrp,
    baseAmountBeforeDisc,
    itemDiscountTotal,
    billDiscountAmount,
    tradeDiscount,
    taxableValue,
    cgstTotal,
    sgstTotal,
    gstBreakdown,
    exactGrandTotal,
    roundOff,
    netPayable,
  };
}

// Kept for backward compatibility if imported elsewhere
export const REFERENCE_TODAY = new Date('2026-11-25T00:00:00');

export function getDaysToExpiry(expiryDateIso: string): number {
  const clean = expiryDateIso.trim();
  const exp = /^\d{4}-\d{2}-\d{2}$/.test(clean)
    ? new Date(`${clean}T00:00:00`)
    : new Date(clean);
  if (Number.isNaN(exp.getTime())) return 9999;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diffMs = exp.getTime() - today.getTime();
  return Math.ceil(diffMs / (1000 * 60 * 60 * 24));
}

export function getExpirySeverity(expiryDateIso: string): 'expired' | 'critical' | 'warning' | 'normal' {
  const days = getDaysToExpiry(expiryDateIso);
  if (days <= 0) return 'expired';
  if (days <= 30) return 'critical';
  if (days <= 90) return 'warning';
  return 'normal';
}

export type SchemeMode = 'discount' | 'free-qty';

export interface SchemePurchaseInput {
  schemeRaw: string;
  schemeMode: SchemeMode;
  noOfPack: number;
  looseUnit: number;
  unitPerPack: number;
  purchaseRate: number;
  discountPct: number;
  gstRate: number;
  gstMode: 'excl' | 'incl';
}

export interface SchemePurchaseResult {
  freePacks: number;
  schemePct: number;
  schemeDiscountAmount: number;
  schemeLabel: string;
  isValidScheme: boolean;
  grossAmount: number;
  afterScheme: number;
  discountAmount: number;
  taxableValue: number;
  gstAmount: number;
  netPayable: number;
  effectiveRatePerPack: number;
  totalStockPacks: number;
  remLooseUnits: number;
}

export function calculateSchemePurchase(input: SchemePurchaseInput): SchemePurchaseResult {
  const safeUnitPerPack = Math.max(1, input.unitPerPack || 1);
  const noOfPack = Math.max(0, input.noOfPack || 0);
  const looseUnit = Math.max(0, input.looseUnit || 0);
  const purchaseRate = Math.max(0, input.purchaseRate || 0);
  const discountPct = Math.min(100, Math.max(0, input.discountPct || 0));
  const gstRate = Math.max(0, input.gstRate || 0);

  const billedPackEquivalent = noOfPack + looseUnit / safeUnitPerPack;
  const grossAmount = round2(billedPackEquivalent * purchaseRate);

  const cleaned = input.schemeRaw.trim().replace(/\s+/g, '');
  let freePacks = 0;
  let schemePct = 0;
  let schemeDiscountAmount = 0;
  let schemeLabel = 'No Scheme';
  let isValidScheme = false;

  if (cleaned) {
    if (cleaned.endsWith('%')) {
      const parsedPct = parseFloat(cleaned.slice(0, -1));
      if (!Number.isNaN(parsedPct) && parsedPct >= 0) {
        schemePct = Math.min(100, round2(parsedPct));
        schemeDiscountAmount = round2(grossAmount * (schemePct / 100));
        schemeLabel = `${schemePct}% Off`;
        isValidScheme = true;
      }
    } else if (/^(₹|rs\.?)/i.test(cleaned)) {
      const flatVal = parseFloat(cleaned.replace(/^(₹|rs\.?)/i, ''));
      if (!Number.isNaN(flatVal) && flatVal >= 0) {
        schemeDiscountAmount = round2(Math.min(grossAmount, flatVal));
        schemeLabel = `Flat ₹${schemeDiscountAmount}`;
        isValidScheme = true;
      }
    } else if (cleaned.includes('+')) {
      const parts = cleaned.split('+');
      const a = parts[0] === '' ? 0 : parseFloat(parts[0]);
      const b = parts[1] === '' ? 0 : parseFloat(parts[1]);
      if (!Number.isNaN(a) && !Number.isNaN(b) && a >= 0 && b >= 0 && (a > 0 || b > 0)) {
        isValidScheme = true;
        if (a === 0 || b === 0) {
          const directFree = round2(a + b);
          if (input.schemeMode === 'discount') {
            const denom = Math.max(1, noOfPack + directFree);
            const ratio = directFree / denom;
            schemePct = round2(ratio * 100);
            schemeDiscountAmount = round2(grossAmount * ratio);
            schemeLabel = `+${directFree} Free (${schemePct}% Less)`;
          } else {
            freePacks = directFree;
            schemeLabel = `+${freePacks} Free`;
          }
        } else {
          // Scheme A + B (e.g. 19 + 1): Rate * A / (A + B) * Qty = Amount
          const schemeRate = (purchaseRate * a) / (a + b);
          const afterSchemeAmount = round2(schemeRate * billedPackEquivalent);
          schemePct = round2((b / (a + b)) * 100);
          schemeDiscountAmount = round2(Math.max(0, grossAmount - afterSchemeAmount));
          freePacks = 0;
          schemeLabel = `${a}+${b} (₹${round2(schemeRate)}/P · ${schemePct}% Less)`;
        }
      }
    } else {
      const single = parseFloat(cleaned);
      if (!Number.isNaN(single) && single > 0) {
        isValidScheme = true;
        if (input.schemeMode === 'discount') {
          schemePct = Math.min(100, round2(single));
          schemeDiscountAmount = round2(grossAmount * (schemePct / 100));
          schemeLabel = `${schemePct}% Scheme`;
        } else {
          freePacks = round2(single);
          schemeLabel = `+${freePacks} Free Pack`;
        }
      }
    }
  }

  const afterScheme = round2(Math.max(0, grossAmount - schemeDiscountAmount));
  const discountAmount = round2(afterScheme * (discountPct / 100));
  const afterDiscount = round2(Math.max(0, afterScheme - discountAmount));

  let taxableValue = 0;
  let gstAmount = 0;
  let netPayable = 0;

  if (input.gstMode === 'excl') {
    taxableValue = afterDiscount;
    gstAmount = round2(taxableValue * (gstRate / 100));
    netPayable = round2(taxableValue + gstAmount);
  } else {
    netPayable = afterDiscount;
    taxableValue = round2(netPayable / (1 + gstRate / 100));
    gstAmount = round2(netPayable - taxableValue);
  }

  const totalUnitsIntoStock = (noOfPack + freePacks) * safeUnitPerPack + looseUnit;
  const totalStockPacks = Math.floor(totalUnitsIntoStock / safeUnitPerPack);
  const remLooseUnits = totalUnitsIntoStock % safeUnitPerPack;
  const totalStockEquivalentPacks = noOfPack + freePacks + looseUnit / safeUnitPerPack;
  const effectiveRatePerPack =
    totalStockEquivalentPacks > 0 ? round2(netPayable / totalStockEquivalentPacks) : 0;

  return {
    freePacks,
    schemePct,
    schemeDiscountAmount,
    schemeLabel,
    isValidScheme,
    grossAmount,
    afterScheme,
    discountAmount,
    taxableValue,
    gstAmount,
    netPayable,
    effectiveRatePerPack,
    totalStockPacks,
    remLooseUnits,
  };
}

export function formatExpiryInput(rawValue: string, previousValue = ''): string {
  const digits = rawValue.replace(/\D/g, '').slice(0, 4);
  const isDeleting = rawValue.length < previousValue.length;

  if (!isDeleting && rawValue.includes('/') && digits.length === 1) {
    return `0${digits}/`;
  }

  if (digits.length <= 1) {
    return digits;
  }

  if (digits.length === 2) {
    if (isDeleting && previousValue.endsWith('/') && !rawValue.endsWith('/')) {
      return digits;
    }
    return `${digits}/`;
  }

  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}`;
}


