import { AppSettings, InvoiceRecord } from '../types/pharmacy';
import { DEFAULT_APP_SETTINGS } from './settings';

export interface DoseSelection {
  pattern: string;
  meal: 'after' | 'before';
}

export function formatDoseLabel(pattern: string, meal: 'after' | 'before'): string {
  const mealTxt = meal === 'before' ? 'Khane Se Pehle' : 'Khane Ke Baad';
  if (pattern === '1-0-1') return `☀️1  🌙1 (Subah-Raat) · ${mealTxt}`;
  if (pattern === '1-1-1') return `☀️1  🌤️1  🌙1 (3 Time) · ${mealTxt}`;
  if (pattern === '0-0-1') return `🌙1 (Sirf Raat) · ${mealTxt}`;
  if (pattern === '1-0-0') return `☀️1 (Sirf Subah) · ${mealTxt}`;
  if (pattern === 'SOS') return `Zaroorat Par (SOS) · ${mealTxt}`;
  return `${pattern} · ${mealTxt}`;
}

export function extractIndianMobile10(rawPhone: string): string {
  const digits = String(rawPhone ?? '').replace(/\D/g, '');
  if (!digits || /^0+$/.test(digits)) return '';
  if (digits.length === 10) return digits;
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return '';
}

export function formatWhatsAppDigits(rawPhone: string): string {
  const digits = String(rawPhone ?? '').replace(/\D/g, '');
  if (!digits || /^0+$/.test(digits)) return '';
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  if (digits.length >= 11 && digits.length <= 15) return digits;
  return '';
}

export function formatDisplayPhone(rawPhone: string): string {
  const ten = extractIndianMobile10(rawPhone);
  if (ten) return `+91 ${ten.slice(0, 5)} ${ten.slice(5)}`;
  const digits = formatWhatsAppDigits(rawPhone);
  return digits ? `+${digits}` : '';
}

export function buildWhatsAppInvoicePayload(
  invoice: Pick<
    InvoiceRecord,
    'invoiceNo' | 'dateStr' | 'timeStr' | 'customer' | 'saleMode' | 'billTier' | 'tenderChannel' | 'items' | 'summary'
  >,
  appSettings?: AppSettings,
  doseMap?: Record<number, DoseSelection>,
  overridePhone?: string
): {
  waPhone: string;
  displayPhone: string;
  waText: string;
  waHref: string;
} {
  const invCfg = appSettings?.invoice ?? DEFAULT_APP_SETTINGS.invoice;
  const storeName = invCfg.storeName.trim() || DEFAULT_APP_SETTINGS.invoice.storeName;
  const storeAddress = invCfg.address.trim() || DEFAULT_APP_SETTINGS.invoice.address;
  const storePhone = invCfg.phone.trim() || DEFAULT_APP_SETTINGS.invoice.phone;
  const storeUpiId = invCfg.upiId.trim();

  const targetPhone = overridePhone !== undefined ? overridePhone : invoice.customer.phone;
  const waPhone = formatWhatsAppDigits(targetPhone);
  const displayPhone = formatDisplayPhone(targetPhone);

  const itemLines = invoice.items
    .map((it, idx) => {
      const dose = doseMap?.[idx];
      const doseSuffix = dose?.pattern
        ? `\n   ↳ Khuraak: ${formatDoseLabel(dose.pattern, dose.meal)}`
        : '';
      return `${idx + 1}. ${it.medicine.name} (${it.strips}S${
        it.looseTabs > 0 ? `+${it.looseTabs}T` : ''
      }${it.free && it.free > 0 ? ` +${it.free} Free` : ''}) - Rs.${it.lineTotalInclTax.toFixed(
        2
      )}${doseSuffix}`;
    })
    .join('\n');

  const partyDisplayName =
    invoice.customer.id === 'cust-walkin' && invoice.billTier === 'doctor'
      ? 'Cash Wholesale Party'
      : invoice.customer.name;

  const waSavingsLine =
    invCfg.showMrpSavings &&
    invoice.billTier !== 'doctor' &&
    invoice.summary.subtotalMrp - invoice.summary.netPayable > 1
      ? `Aapne MRP par Rs.${(invoice.summary.subtotalMrp - invoice.summary.netPayable).toFixed(2)} bachaye!`
      : '';

  const waText = [
    `*${storeName}*`,
    `${storeAddress} · Mob. ${storePhone}`,
    `Bill #${invoice.invoiceNo} · ${invoice.dateStr} ${invoice.timeStr}`,
    `Party: ${partyDisplayName}`,
    ``,
    itemLines,
    ``,
    `*Net Payable: Rs.${invoice.summary.netPayable.toFixed(2)}* (${
      invoice.saleMode === 'credit' || invoice.tenderChannel === 'khata'
        ? 'KHATA'
        : invoice.tenderChannel.toUpperCase()
    })`,
    ...(waSavingsLine ? [waSavingsLine] : []),
    ...(storeUpiId && invoice.tenderChannel !== 'khata' ? [`UPI ID: ${storeUpiId}`] : []),
    `Thank you!`,
  ].join('\n');

  const waHref = waPhone
    ? `https://wa.me/${waPhone}?text=${encodeURIComponent(waText)}`
    : `https://wa.me/?text=${encodeURIComponent(waText)}`;

  return { waPhone, displayPhone, waText, waHref };
}
