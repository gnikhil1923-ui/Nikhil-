import React, { useState } from 'react';
import { User } from 'firebase/auth';
import {
  AppSettings,
  InvoiceCopyOption,
  PrintFormatOption,
  SettingsSectionId,
} from '../types/pharmacy';
import { DEFAULT_APP_SETTINGS, formatDocSequence } from '../utils/settings';
import { formatINR } from '../utils/billing';
import { PWAInstallButton } from './PWAInstallButton';
import { MedicineDbImportModal } from './MedicineDbImportModal';

interface SettingsViewProps {
  settings: AppSettings;
  onUpdateSettings: (updater: (prev: AppSettings) => AppSettings) => void;
  activeSection: SettingsSectionId | null;
  onSelectSection: (section: SettingsSectionId | null) => void;
  invoiceCounter: number;
  onUpdateInvoiceCounter: (nextVal: number) => void;
  authUser: User | null;
  isPairedStaff?: boolean;
  pairedStoreName?: string;
  cloudStoreExists: boolean | null;
  onOpenCloudSync: () => void;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onPrintTestThermal: () => void;
  onExportBackup: () => void;
  onApplySalesDefaultsToCurrentBill: () => void;
  onResetSettings: () => void;
  uiMode?: 'auto' | 'mobile' | 'desktop';
  onChangeUiMode?: (mode: 'auto' | 'mobile' | 'desktop') => void;
  connectedDevicesCount?: number;
}

interface SettingsMenuItem {
  id: SettingsSectionId;
  label: string;
  subtitle: string;
  icon: string;
  subIcon?: string;
  isNew?: boolean;
}

const SETTINGS_MENU_ITEMS: SettingsMenuItem[] = [
  {
    id: 'invoice',
    label: 'Invoice Settings',
    subtitle: 'Store name, GSTIN, DL No, UPI ID, default A4/A6/Thermal & terms',
    icon: 'receipt_long',
    subIcon: 'settings',
  },
  {
    id: 'sales',
    label: 'Sales Settings',
    subtitle: 'Default tier, search mode, round-off, loose tabs, expiry & credit guard',
    icon: 'bar_chart',
    subIcon: 'settings',
    isNew: true,
  },
  {
    id: 'thermal',
    label: 'Thermal Printer Settings',
    subtitle: '58mm / 80mm roll width, font density, UPI QR & auto-print',
    icon: 'print',
    subIcon: 'settings',
    isNew: true,
  },
  {
    id: 'prefixes',
    label: 'Prefixes & Sequences',
    subtitle: 'Invoice, Credit Note, Debit Note, PO & GRN numbering',
    icon: 'list_alt',
  },
  {
    id: 'account',
    label: 'Account settings',
    subtitle: 'Google Cloud Sync & JSON store backup',
    icon: 'person',
    subIcon: 'settings',
  },
];

const ToggleRow: React.FC<{
  label: string;
  description?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}> = ({ label, description, checked, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    onClick={() => onChange(!checked)}
    className="w-full py-2.5 px-3 flex items-center justify-between gap-3 text-left hover:bg-surface-container-low/70 transition-colors cursor-pointer"
  >
    <div className="min-w-0">
      <div className="text-[13px] font-semibold text-on-surface">{label}</div>
      {description && (
        <div className="text-[11px] text-on-surface-variant leading-snug mt-0.5">{description}</div>
      )}
    </div>
    <span
      className={`w-10 h-5.5 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
        checked ? 'bg-[#006b53] justify-end' : 'bg-outline-variant justify-start'
      }`}
    >
      <span className="w-4.5 h-4.5 rounded-full bg-white shadow-xs block" />
    </span>
  </button>
);

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onUpdateSettings,
  activeSection,
  onSelectSection,
  invoiceCounter,
  onUpdateInvoiceCounter,
  authUser,
  isPairedStaff = false,
  pairedStoreName,
  cloudStoreExists,
  onOpenCloudSync,
  onSignIn,
  onSignOut,
  onPrintTestThermal,
  onExportBackup,
  onApplySalesDefaultsToCurrentBill,
  onResetSettings,
  uiMode = 'auto',
  onChangeUiMode,
  connectedDevicesCount = 0,
}) => {
  const [counterDraft, setCounterDraft] = useState(String(invoiceCounter));
  const [authBusy, setAuthBusy] = useState(false);
  const [showMedicineDbModal, setShowMedicineDbModal] = useState(false);

  const selectedSection: SettingsSectionId = activeSection ?? 'invoice';

  const updateInvoice = (patch: Partial<AppSettings['invoice']>) =>
    onUpdateSettings((prev) => ({ ...prev, invoice: { ...prev.invoice, ...patch } }));

  const updateSales = (patch: Partial<AppSettings['sales']>) =>
    onUpdateSettings((prev) => ({ ...prev, sales: { ...prev.sales, ...patch } }));

  const updateThermal = (patch: Partial<AppSettings['thermal']>) =>
    onUpdateSettings((prev) => ({ ...prev, thermal: { ...prev.thermal, ...patch } }));

  const updatePrefixes = (patch: Partial<AppSettings['prefixes']>) =>
    onUpdateSettings((prev) => ({ ...prev, prefixes: { ...prev.prefixes, ...patch } }));

  const renderSectionContent = (section: SettingsSectionId) => {
    if (section === 'invoice') {
      return (
        <div className="flex flex-col gap-3">
          <div className="bg-surface-container-lowest rounded-xl border border-outline-variant/60 overflow-hidden">
            <div className="px-3.5 py-2.5 bg-surface-container-low border-b border-outline-variant/50 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-[14px] font-bold text-[#002541]">Store &amp; Statutory Masthead</h2>
                <p className="text-[11px] text-on-surface-variant">
                  Shown live on A4, A6 Wholesale, Thermal Slips &amp; WhatsApp bill shares
                </p>
              </div>
              <span className="font-mono text-[10.5px] font-bold text-[#006b53]">Auto-Saved</span>
            </div>

            <div className="p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex flex-col gap-1">
                <span className="font-mono text-[11px] font-bold text-on-surface-variant">
                  Pharmacy / Store Name
                </span>
                <input
                  type="text"
                  maxLength={120}
                  value={settings.invoice.storeName}
                  onChange={(e) => updateInvoice({ storeName: e.target.value })}
                  placeholder="Gupta Medicals"
                  className="h-10 px-3 rounded-lg border border-outline-variant bg-surface-container-low text-[13px] font-semibold focus:bg-white focus:border-[#0b3b60] focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-mono text-[11px] font-bold text-on-surface-variant">
                  Tagline / Business Type
                </span>
                <input
                  type="text"
                  maxLength={120}
                  value={settings.invoice.tagline}
                  onChange={(e) => updateInvoice({ tagline: e.target.value })}
                  placeholder="Wholesale & Retail Chemist & Druggist"
                  className="h-10 px-3 rounded-lg border border-outline-variant bg-surface-container-low text-[13px] focus:bg-white focus:border-[#0b3b60] focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1 sm:col-span-2">
                <span className="font-mono text-[11px] font-bold text-on-surface-variant">
                  Shop Address &amp; PIN
                </span>
                <input
                  type="text"
                  maxLength={180}
                  value={settings.invoice.address}
                  onChange={(e) => updateInvoice({ address: e.target.value })}
                  placeholder="Madanpur, Deoria (U.P.) - 274205"
                  className="h-10 px-3 rounded-lg border border-outline-variant bg-surface-container-low text-[13px] focus:bg-white focus:border-[#0b3b60] focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-mono text-[11px] font-bold text-on-surface-variant">
                  Phone / WhatsApp Mobile
                </span>
                <input
                  type="text"
                  maxLength={32}
                  value={settings.invoice.phone}
                  onChange={(e) => updateInvoice({ phone: e.target.value })}
                  placeholder="8181811923"
                  className="h-10 px-3 rounded-lg border border-outline-variant bg-surface-container-low font-mono text-[13px] focus:bg-white focus:border-[#0b3b60] focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-mono text-[11px] font-bold text-on-surface-variant">
                  Store UPI ID (QR &amp; Invoice)
                </span>
                <input
                  type="text"
                  maxLength={80}
                  value={settings.invoice.upiId}
                  onChange={(e) => updateInvoice({ upiId: e.target.value.trim() })}
                  placeholder="8181811923@upi"
                  className="h-10 px-3 rounded-lg border border-outline-variant bg-surface-container-low font-mono text-[13px] focus:bg-white focus:border-[#0b3b60] focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-mono text-[11px] font-bold text-on-surface-variant">
                  GSTIN
                </span>
                <input
                  type="text"
                  maxLength={24}
                  value={settings.invoice.gstin}
                  onChange={(e) => updateInvoice({ gstin: e.target.value.toUpperCase() })}
                  placeholder="09AABCG8921K1ZX"
                  className="h-10 px-3 rounded-lg border border-outline-variant bg-surface-container-low font-mono text-[13px] uppercase focus:bg-white focus:border-[#0b3b60] focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-mono text-[11px] font-bold text-on-surface-variant">
                  Drug License No. (20B / 21B)
                </span>
                <input
                  type="text"
                  maxLength={48}
                  value={settings.invoice.dlNo}
                  onChange={(e) => updateInvoice({ dlNo: e.target.value.toUpperCase() })}
                  placeholder="UP-52/20B/21B-4921"
                  className="h-10 px-3 rounded-lg border border-outline-variant bg-surface-container-low font-mono text-[13px] uppercase focus:bg-white focus:border-[#0b3b60] focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1 sm:col-span-2">
                <span className="font-mono text-[11px] font-bold text-on-surface-variant">
                  Place of Supply / State Code
                </span>
                <input
                  type="text"
                  maxLength={60}
                  value={settings.invoice.stateLabel}
                  onChange={(e) => updateInvoice({ stateLabel: e.target.value })}
                  placeholder="09 - Uttar Pradesh"
                  className="h-10 px-3 rounded-lg border border-outline-variant bg-surface-container-low font-mono text-[13px] focus:bg-white focus:border-[#0b3b60] focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1 sm:col-span-2">
                <span className="font-mono text-[11px] font-bold text-on-surface-variant">
                  Invoice Terms &amp; Declarations
                </span>
                <textarea
                  rows={2}
                  maxLength={320}
                  value={settings.invoice.termsAndConditions}
                  onChange={(e) => updateInvoice({ termsAndConditions: e.target.value })}
                  className="p-2.5 rounded-lg border border-outline-variant bg-surface-container-low text-[12.5px] focus:bg-white focus:border-[#0b3b60] focus:outline-none"
                />
              </label>
            </div>
          </div>

          <div className="bg-surface-container-lowest rounded-xl border border-outline-variant/60 overflow-hidden">
            <div className="px-3.5 py-2.5 bg-surface-container-low border-b border-outline-variant/50">
              <h3 className="text-[13.5px] font-bold text-[#002541]">Default Print Format &amp; Display</h3>
            </div>
            <div className="p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-3 border-b border-outline-variant/40">
              <label className="flex flex-col gap-1">
                <span className="font-mono text-[11px] font-bold text-on-surface-variant">
                  Default Retail Format
                </span>
                <select
                  value={settings.invoice.defaultRetailFormat}
                  onChange={(e) =>
                    updateInvoice({ defaultRetailFormat: e.target.value as PrintFormatOption })
                  }
                  className="h-10 px-2.5 rounded-lg border border-outline-variant bg-surface-container-low font-mono text-[12px] font-semibold"
                >
                  <option value="thermal">3&quot; Thermal Slip</option>
                  <option value="a4">A4 GST Tax Invoice</option>
                  <option value="a6">A6 Half-Page Form</option>
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-mono text-[11px] font-bold text-on-surface-variant">
                  Default Wholesale Format
                </span>
                <select
                  value={settings.invoice.defaultWholesaleFormat}
                  onChange={(e) =>
                    updateInvoice({ defaultWholesaleFormat: e.target.value as PrintFormatOption })
                  }
                  className="h-10 px-2.5 rounded-lg border border-outline-variant bg-surface-container-low font-mono text-[12px] font-semibold"
                >
                  <option value="a6">A6 Wholesale (14-Col)</option>
                  <option value="a4">A4 GST Tax Invoice</option>
                  <option value="thermal">3&quot; Thermal Slip</option>
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-mono text-[11px] font-bold text-on-surface-variant">
                  Default Copy Label
                </span>
                <select
                  value={settings.invoice.defaultCopyType}
                  onChange={(e) =>
                    updateInvoice({ defaultCopyType: e.target.value as InvoiceCopyOption })
                  }
                  className="h-10 px-2.5 rounded-lg border border-outline-variant bg-surface-container-low font-mono text-[12px] font-semibold"
                >
                  <option value="Original for Buyer">Original for Buyer</option>
                  <option value="Duplicate for Transporter">Duplicate for Transporter</option>
                  <option value="Supplier Copy">Supplier Copy</option>
                </select>
              </label>
            </div>

            <div className="divide-y divide-outline-variant/40">
              <ToggleRow
                label="Show 'Total Savings on MRP' on Retail Bills"
                description="Prints how much the customer saved below MRP on Thermal & A4 slips"
                checked={settings.invoice.showMrpSavings}
                onChange={(v) => updateInvoice({ showMrpSavings: v })}
              />
              <ToggleRow
                label="Show Party GSTIN, Address & D.L. No. on Invoice"
                description="Prints saved buyer GSTIN/DL metadata on A4 and A6 invoices"
                checked={settings.invoice.showPartyGstinOnPrint}
                onChange={(v) => updateInvoice({ showPartyGstinOnPrint: v })}
              />
              <ToggleRow
                label="Show Authorised Signatory & Receiver Stamp"
                description="Displays signature footer block at bottom of A4 and A6 bills"
                checked={settings.invoice.showSignatory}
                onChange={(v) => updateInvoice({ showSignatory: v })}
              />
            </div>
          </div>
        </div>
      );
    }

    if (section === 'sales') {
      return (
        <div className="flex flex-col gap-3">
          <div className="bg-surface-container-lowest rounded-xl border border-outline-variant/60 overflow-hidden">
            <div className="px-3.5 py-2.5 bg-surface-container-low border-b border-outline-variant/50 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[14px] font-bold text-[#002541]">POS Billing Defaults</h2>
                <p className="text-[11px] text-on-surface-variant">
                  Applied automatically to every new bill &amp; post-bill reset
                </p>
              </div>
              <button
                type="button"
                onClick={onApplySalesDefaultsToCurrentBill}
                className="min-h-[34px] px-3 rounded-lg bg-[#0b3b60] text-white font-mono text-[11px] font-bold cursor-pointer hover:bg-[#002541]"
              >
                Apply to Current Bill
              </button>
            </div>

            <div className="p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 border-b border-outline-variant/40">
              <label className="flex flex-col gap-1">
                <span className="font-mono text-[11px] font-bold text-on-surface-variant">
                  Default Sale Tier
                </span>
                <select
                  value={settings.sales.defaultBillTier}
                  onChange={(e) =>
                    updateSales({ defaultBillTier: e.target.value as 'retail' | 'doctor' })
                  }
                  className="h-10 px-2.5 rounded-lg border border-outline-variant bg-surface-container-low font-mono text-[12px] font-semibold"
                >
                  <option value="retail">Retail Sale</option>
                  <option value="doctor">Wholesale / Party</option>
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-mono text-[11px] font-bold text-on-surface-variant">
                  Default Payment Mode
                </span>
                <select
                  value={settings.sales.defaultPaymentMode}
                  onChange={(e) =>
                    updateSales({
                      defaultPaymentMode: e.target.value as 'cash' | 'upi' | 'khata',
                    })
                  }
                  className="h-10 px-2.5 rounded-lg border border-outline-variant bg-surface-container-low font-mono text-[12px] font-semibold"
                >
                  <option value="cash">Cash</option>
                  <option value="upi">UPI QR</option>
                  <option value="khata">Khata / Udhaar</option>
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-mono text-[11px] font-bold text-on-surface-variant">
                  Default POS Search Mode
                </span>
                <select
                  value={settings.sales.defaultPosSearchMode}
                  onChange={(e) =>
                    updateSales({
                      defaultPosSearchMode: e.target.value as 'medicine' | 'salt',
                    })
                  }
                  className="h-10 px-2.5 rounded-lg border border-outline-variant bg-surface-container-low font-mono text-[12px] font-semibold"
                >
                  <option value="medicine">Med (Brand / Batch / Rack)</option>
                  <option value="salt">Salt / Formula</option>
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-mono text-[11px] font-bold text-on-surface-variant">
                  Default Bill Discount (%)
                </span>
                <input
                  type="number"
                  min={0}
                  max={50}
                  step={0.5}
                  value={settings.sales.defaultBillDiscountPct}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    updateSales({
                      defaultBillDiscountPct: Number.isFinite(val)
                        ? Math.min(50, Math.max(0, val))
                        : 0,
                    });
                  }}
                  className="h-10 px-3 rounded-lg border border-outline-variant bg-surface-container-low font-mono text-[13px] font-bold tabular-nums focus:bg-white focus:border-[#0b3b60] focus:outline-none"
                />
              </label>
            </div>

            <div className="divide-y divide-outline-variant/40">
              <ToggleRow
                label="Auto Round-Off Net Bill Total to Nearest ₹1"
                description="Controls live bill calculation; turn off to charge exact paise (₹142.40)"
                checked={settings.sales.enableRoundOff}
                onChange={(v) => updateSales({ enableRoundOff: v })}
              />
              <ToggleRow
                label="Allow Loose Tablet / Capsule Billing (+T)"
                description="Show loose unit +/- steppers in POS cart for cut-strip dispensing"
                checked={settings.sales.allowLooseTabletBilling}
                onChange={(v) => updateSales({ allowLooseTabletBilling: v })}
              />
              <ToggleRow
                label="Show 'Free' Qty Column in POS Cart"
                description="Allow entering scheme/free strips directly inside billing lines"
                checked={settings.sales.showFreeQtyColumn}
                onChange={(v) => updateSales({ showFreeQtyColumn: v })}
              />
              <ToggleRow
                label="Show Bio-Equivalent Generic Swap Suggestions"
                description="Alerts counter staff when a lower-MRP same-salt generic is in stock"
                checked={settings.sales.showGenericSwapBanner}
                onChange={(v) => updateSales({ showGenericSwapBanner: v })}
              />
            </div>
          </div>

          <div className="bg-surface-container-lowest rounded-xl border border-outline-variant/60 overflow-hidden">
            <div className="px-3.5 py-2.5 bg-surface-container-low border-b border-outline-variant/50">
              <h3 className="text-[13.5px] font-bold text-[#002541]">Compliance &amp; Checkout Guards</h3>
            </div>
            <div className="divide-y divide-outline-variant/40">
              <ToggleRow
                label="Block Sale of Expired Batches"
                description="Prevents adding expired stock via POS search, Stock view, or Barcode scanner"
                checked={settings.sales.blockExpiredBatchSale}
                onChange={(v) => updateSales({ blockExpiredBatchSale: v })}
              />
              <ToggleRow
                label="Enforce Party Khata Credit Limit"
                description="Blocks finalizing Udhaar bills if balance exceeds party credit limit"
                checked={settings.sales.enforceCreditLimit}
                onChange={(v) => updateSales({ enforceCreditLimit: v })}
              />
              <ToggleRow
                label="Auto-Open Invoice / Print Preview After Saving Bill"
                description="Turn off for ultra-fast counter billing without print popup on every bill"
                checked={settings.sales.autoOpenReceiptAfterSave}
                onChange={(v) => updateSales({ autoOpenReceiptAfterSave: v })}
              />
              <ToggleRow
                label="Play Checkout Chime Sound on Sale Done"
                description="Plays a crisp payment confirmation chime when a sale invoice is finalized"
                checked={settings.sales.saleSuccessSound !== false}
                onChange={(v) => updateSales({ saleSuccessSound: v })}
              />
            </div>
          </div>
        </div>
      );
    }

    if (section === 'thermal') {
      const th = settings.thermal;
      const previewFontClass =
        th.fontSize === 'compact'
          ? 'text-[9.5px]'
          : th.fontSize === 'large'
          ? 'text-[12px]'
          : 'text-[10.5px]';

      return (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
          <div className="lg:col-span-7 bg-surface-container-lowest rounded-xl border border-outline-variant/60 overflow-hidden">
            <div className="px-3.5 py-2.5 bg-surface-container-low border-b border-outline-variant/50 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[14px] font-bold text-[#002541]">Thermal Printer Configuration</h2>
                <p className="text-[11px] text-on-surface-variant">
                  Controls 58mm / 80mm thermal slip layout and print behavior
                </p>
              </div>
              <button
                type="button"
                onClick={onPrintTestThermal}
                className="min-h-[34px] px-3 rounded-lg bg-[#006b53] hover:bg-[#005844] text-white font-mono text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]">print</span>
                <span>Print Test Slip</span>
              </button>
            </div>

            <div className="p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-3 border-b border-outline-variant/40">
              <div className="flex flex-col gap-1">
                <span className="font-mono text-[11px] font-bold text-on-surface-variant">
                  Paper Roll Width
                </span>
                <div className="grid grid-cols-2 p-0.5 rounded-lg bg-surface-container border border-outline-variant/60">
                  {(['80mm', '58mm'] as const).map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => updateThermal({ paperWidth: w })}
                      className={`h-8 rounded-md font-mono text-[11.5px] font-bold cursor-pointer ${
                        th.paperWidth === w
                          ? 'bg-[#0b3b60] text-white'
                          : 'text-on-surface-variant hover:text-[#0b3b60]'
                      }`}
                    >
                      {w}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex flex-col gap-1">
                <span className="font-mono text-[11px] font-bold text-on-surface-variant">
                  Receipt Text Size
                </span>
                <select
                  value={th.fontSize}
                  onChange={(e) =>
                    updateThermal({
                      fontSize: e.target.value as AppSettings['thermal']['fontSize'],
                    })
                  }
                  className="h-9 px-2.5 rounded-lg border border-outline-variant bg-surface-container-low font-mono text-[12px] font-semibold"
                >
                  <option value="compact">Compact (Fits more lines)</option>
                  <option value="standard">Standard (Balanced)</option>
                  <option value="large">Large (Bold / High Legibility)</option>
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-mono text-[11px] font-bold text-on-surface-variant">
                  Header Layout
                </span>
                <select
                  value={th.headerStyle}
                  onChange={(e) =>
                    updateThermal({
                      headerStyle: e.target.value as AppSettings['thermal']['headerStyle'],
                    })
                  }
                  className="h-9 px-2.5 rounded-lg border border-outline-variant bg-surface-container-low font-mono text-[12px] font-semibold"
                >
                  <option value="bold">Centered Bold Masthead</option>
                  <option value="compact">Compact Top Header</option>
                </select>
              </label>
            </div>

            <div className="divide-y divide-outline-variant/40">
              <ToggleRow
                label="Print Store GSTIN & Drug License in Header"
                checked={th.showStoreGstinAndDl}
                onChange={(v) => updateThermal({ showStoreGstinAndDl: v })}
              />
              <ToggleRow
                label="Print Batch No., Expiry & GST% Under Each Item"
                checked={th.showBatchAndExpiry}
                onChange={(v) => updateThermal({ showBatchAndExpiry: v })}
              />
              <ToggleRow
                label="Show MRP Column in Thermal Table"
                description="Hide MRP column to give medicine names extra horizontal space on 58mm rolls"
                checked={th.showMrpColumn}
                onChange={(v) => updateThermal({ showMrpColumn: v })}
              />
              <ToggleRow
                label="Print Discount Breakdown Lines"
                checked={th.showDiscountLines}
                onChange={(v) => updateThermal({ showDiscountLines: v })}
              />
              <ToggleRow
                label="Print Taxable Value & CGST+SGST Summary"
                checked={th.showGstBreakup}
                onChange={(v) => updateThermal({ showGstBreakup: v })}
              />
              <ToggleRow
                label="Print UPI Payment QR Code at Bottom of Slip"
                description={`Generates QR for ${settings.invoice.upiId || 'store UPI ID'}`}
                checked={th.showQrOnReceipt}
                onChange={(v) => updateThermal({ showQrOnReceipt: v })}
              />
              <ToggleRow
                label="Auto-Open System Print Dialog on Save"
                description="Automatically fires Ctrl+P print dialog as soon as Thermal slip opens"
                checked={th.autoTriggerPrintDialog}
                onChange={(v) => updateThermal({ autoTriggerPrintDialog: v })}
              />
            </div>

            <div className="p-3.5 border-t border-outline-variant/40">
              <label className="flex flex-col gap-1">
                <span className="font-mono text-[11px] font-bold text-on-surface-variant">
                  Thermal Footer Greeting / Rx Note
                </span>
                <input
                  type="text"
                  maxLength={180}
                  value={th.footerNote}
                  onChange={(e) => updateThermal({ footerNote: e.target.value })}
                  className="h-10 px-3 rounded-lg border border-outline-variant bg-surface-container-low text-[12.5px] focus:bg-white focus:border-[#0b3b60] focus:outline-none"
                />
              </label>
            </div>
          </div>

          {/* Live Thermal Preview */}
          <div className="lg:col-span-5 bg-surface-container-low rounded-xl border border-outline-variant/60 p-3.5 flex flex-col items-center gap-2.5">
            <div className="w-full flex items-center justify-between font-mono text-[11px] font-bold text-on-surface-variant">
              <span>LIVE THERMAL PREVIEW ({th.paperWidth})</span>
              <span className="text-[#006b53]">{th.fontSize.toUpperCase()}</span>
            </div>
            <div
              className={`bg-white border border-slate-300 shadow-sm p-3 font-mono text-slate-900 w-full transition-all ${
                th.paperWidth === '58mm' ? 'max-w-[232px]' : 'max-w-[310px]'
              } ${previewFontClass}`}
            >
              <div
                className={`border-b border-dashed border-slate-400 pb-1.5 mb-1.5 ${
                  th.headerStyle === 'bold' ? 'text-center' : 'text-left'
                }`}
              >
                <div
                  className={`font-bold text-[#002541] uppercase ${
                    th.headerStyle === 'bold' ? 'text-[14px]' : 'text-[12px]'
                  }`}
                >
                  {settings.invoice.storeName || 'Gupta Medicals'}
                </div>
                <div className="text-[9.5px] text-slate-700">
                  {settings.invoice.address} · {settings.invoice.phone}
                </div>
                {th.showStoreGstinAndDl && (
                  <div className="text-[8.5px] text-slate-500">
                    DL: {settings.invoice.dlNo} · GSTIN: {settings.invoice.gstin}
                  </div>
                )}
              </div>

              <div className="flex justify-between text-[9.5px] border-b border-dashed border-slate-400 pb-1.5 mb-1.5 tabular-nums">
                <span>
                  Inv: <strong>#{formatDocSequence(settings.prefixes.invoicePrefix, invoiceCounter)}</strong>
                </span>
                <span>Sample Preview</span>
              </div>

              <table className="w-full tabular-nums mb-1.5">
                <thead>
                  <tr className="border-b border-dashed border-slate-400 text-left text-[9px]">
                    <th className="py-0.5">Item</th>
                    <th className="py-0.5 text-right">Qty</th>
                    {th.showMrpColumn && <th className="py-0.5 text-right">MRP</th>}
                    <th className="py-0.5 text-right">Amt</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b border-dotted border-slate-300">
                    <td className="py-1 pr-1">
                      <div className="font-bold">Dolo 650mg Tab</div>
                      {th.showBatchAndExpiry && (
                        <div className="text-[8px] text-slate-500">DL65-09 · 11/27 · GST 12%</div>
                      )}
                    </td>
                    <td className="py-1 text-right align-top">2S</td>
                    {th.showMrpColumn && <td className="py-1 text-right align-top">34</td>}
                    <td className="py-1 text-right align-top font-bold">61.20</td>
                  </tr>
                  <tr className="border-b border-dotted border-slate-300">
                    <td className="py-1 pr-1">
                      <div className="font-bold">Pan-D Cap (15s)</div>
                      {th.showBatchAndExpiry && (
                        <div className="text-[8px] text-slate-500">PD24-11 · 08/27 · GST 12%</div>
                      )}
                    </td>
                    <td className="py-1 text-right align-top">1S</td>
                    {th.showMrpColumn && <td className="py-1 text-right align-top">199</td>}
                    <td className="py-1 text-right align-top font-bold">179.00</td>
                  </tr>
                </tbody>
              </table>

              <div className="border-t border-dashed border-slate-400 pt-1 flex flex-col gap-0.5 text-[9.5px] tabular-nums">
                {th.showDiscountLines && (
                  <div className="flex justify-between">
                    <span>Discount:</span>
                    <span>-{formatINR(26.8)}</span>
                  </div>
                )}
                {th.showGstBreakup && (
                  <div className="flex justify-between">
                    <span>Taxable / GST Incl:</span>
                    <span>214.46 + 25.74</span>
                  </div>
                )}
                <div className="flex justify-between text-[12px] font-bold border-y border-dashed border-slate-500 py-1 my-0.5 text-[#002541]">
                  <span>NET PAYABLE:</span>
                  <span>{settings.sales.enableRoundOff ? '₹240.00' : '₹240.20'}</span>
                </div>
              </div>

              {th.showQrOnReceipt && (
                <div className="mt-1.5 pt-1.5 border-t border-dashed border-slate-300 flex flex-col items-center gap-0.5">
                  <div className="p-1 border border-slate-300 rounded">
                    <span className="material-symbols-outlined text-[32px] text-[#002541]">qr_code_2</span>
                  </div>
                  <div className="text-[8px] text-slate-600">Scan to Pay: {settings.invoice.upiId}</div>
                </div>
              )}

              {th.footerNote.trim() && (
                <div className="text-center text-[8.5px] text-slate-600 border-t border-dashed border-slate-400 mt-1.5 pt-1.5">
                  {th.footerNote}
                </div>
              )}
            </div>
          </div>
        </div>
      );
    }

    if (section === 'prefixes') {
      return (
        <div className="bg-surface-container-lowest rounded-xl border border-outline-variant/60 overflow-hidden">
          <div className="px-3.5 py-2.5 bg-surface-container-low border-b border-outline-variant/50">
            <h2 className="text-[14px] font-bold text-[#002541]">Document Prefixes &amp; Running Sequences</h2>
            <p className="text-[11px] text-on-surface-variant">
              Directly controls next generated Invoice, Credit Note, Debit Note, PO &amp; GRN numbers
            </p>
          </div>

          <div className="divide-y divide-outline-variant/40">
            {/* Sales Invoice */}
            <div className="p-3.5 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-4">
                <div className="text-[13px] font-bold text-[#002541]">Sales Tax Invoice</div>
                <div className="font-mono text-[11px] text-[#006b53] font-bold">
                  Next: #{formatDocSequence(settings.prefixes.invoicePrefix, invoiceCounter)}
                </div>
              </div>
              <label className="sm:col-span-3 flex flex-col gap-1">
                <span className="font-mono text-[10.5px] font-bold text-on-surface-variant">Prefix</span>
                <input
                  type="text"
                  maxLength={16}
                  value={settings.prefixes.invoicePrefix}
                  onChange={(e) => updatePrefixes({ invoicePrefix: e.target.value })}
                  className="h-9 px-2.5 rounded-lg border border-outline-variant bg-surface-container-low font-mono text-[12.5px] font-bold uppercase"
                />
              </label>
              <label className="sm:col-span-3 flex flex-col gap-1">
                <span className="font-mono text-[10.5px] font-bold text-on-surface-variant">
                  Next Sequence #
                </span>
                <input
                  type="number"
                  min={1}
                  value={counterDraft}
                  onChange={(e) => setCounterDraft(e.target.value)}
                  onBlur={() => {
                    const n = parseInt(counterDraft, 10);
                    if (Number.isFinite(n) && n >= 1) {
                      onUpdateInvoiceCounter(n);
                    } else {
                      setCounterDraft(String(invoiceCounter));
                    }
                  }}
                  className="h-9 px-2.5 rounded-lg border border-outline-variant bg-surface-container-low font-mono text-[12.5px] font-bold tabular-nums"
                />
              </label>
              <div className="sm:col-span-2">
                <button
                  type="button"
                  onClick={() => {
                    const n = parseInt(counterDraft, 10);
                    if (Number.isFinite(n) && n >= 1) {
                      onUpdateInvoiceCounter(n);
                    }
                  }}
                  className="w-full h-9 rounded-lg bg-[#0b3b60] text-white font-mono text-[11px] font-bold cursor-pointer"
                >
                  Apply #
                </button>
              </div>
            </div>

            {/* Series Labels */}
            <div className="p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex flex-col gap-1">
                <span className="font-mono text-[11px] font-bold text-on-surface-variant">
                  Retail Bill Series Label
                </span>
                <input
                  type="text"
                  maxLength={20}
                  value={settings.prefixes.retailSeriesLabel}
                  onChange={(e) => updatePrefixes({ retailSeriesLabel: e.target.value.toUpperCase() })}
                  className="h-9 px-2.5 rounded-lg border border-outline-variant bg-surface-container-low font-mono text-[12.5px] font-bold uppercase"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-mono text-[11px] font-bold text-on-surface-variant">
                  Wholesale Bill Series Label
                </span>
                <input
                  type="text"
                  maxLength={20}
                  value={settings.prefixes.wholesaleSeriesLabel}
                  onChange={(e) =>
                    updatePrefixes({ wholesaleSeriesLabel: e.target.value.toUpperCase() })
                  }
                  className="h-9 px-2.5 rounded-lg border border-outline-variant bg-surface-container-low font-mono text-[12.5px] font-bold uppercase"
                />
              </label>
            </div>

            {/* Credit Note */}
            <div className="p-3.5 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-5">
                <div className="text-[13px] font-bold text-[#002541]">Credit Note (Sales Return)</div>
                <div className="font-mono text-[11px] text-on-surface-variant">
                  Next: {formatDocSequence(settings.prefixes.creditNotePrefix, settings.prefixes.creditNoteNextNo)}
                </div>
              </div>
              <label className="sm:col-span-3 flex flex-col gap-1">
                <span className="font-mono text-[10.5px] font-bold text-on-surface-variant">Prefix</span>
                <input
                  type="text"
                  maxLength={16}
                  value={settings.prefixes.creditNotePrefix}
                  onChange={(e) => updatePrefixes({ creditNotePrefix: e.target.value })}
                  className="h-9 px-2.5 rounded-lg border border-outline-variant bg-surface-container-low font-mono text-[12.5px] font-bold uppercase"
                />
              </label>
              <label className="sm:col-span-4 flex flex-col gap-1">
                <span className="font-mono text-[10.5px] font-bold text-on-surface-variant">Next No.</span>
                <input
                  type="number"
                  min={1}
                  value={settings.prefixes.creditNoteNextNo}
                  onChange={(e) =>
                    updatePrefixes({
                      creditNoteNextNo: Math.max(1, parseInt(e.target.value || '1', 10) || 1),
                    })
                  }
                  className="h-9 px-2.5 rounded-lg border border-outline-variant bg-surface-container-low font-mono text-[12.5px] font-bold tabular-nums"
                />
              </label>
            </div>

            {/* Debit Note */}
            <div className="p-3.5 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-5">
                <div className="text-[13px] font-bold text-[#002541]">Debit Note (Purchase Return)</div>
                <div className="font-mono text-[11px] text-on-surface-variant">
                  Next: {formatDocSequence(settings.prefixes.debitNotePrefix, settings.prefixes.debitNoteNextNo)}
                </div>
              </div>
              <label className="sm:col-span-3 flex flex-col gap-1">
                <span className="font-mono text-[10.5px] font-bold text-on-surface-variant">Prefix</span>
                <input
                  type="text"
                  maxLength={16}
                  value={settings.prefixes.debitNotePrefix}
                  onChange={(e) => updatePrefixes({ debitNotePrefix: e.target.value })}
                  className="h-9 px-2.5 rounded-lg border border-outline-variant bg-surface-container-low font-mono text-[12.5px] font-bold uppercase"
                />
              </label>
              <label className="sm:col-span-4 flex flex-col gap-1">
                <span className="font-mono text-[10.5px] font-bold text-on-surface-variant">Next No.</span>
                <input
                  type="number"
                  min={1}
                  value={settings.prefixes.debitNoteNextNo}
                  onChange={(e) =>
                    updatePrefixes({
                      debitNoteNextNo: Math.max(1, parseInt(e.target.value || '1', 10) || 1),
                    })
                  }
                  className="h-9 px-2.5 rounded-lg border border-outline-variant bg-surface-container-low font-mono text-[12.5px] font-bold tabular-nums"
                />
              </label>
            </div>

            {/* Purchase Order */}
            <div className="p-3.5 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-5">
                <div className="text-[13px] font-bold text-[#002541]">Purchase Order (Shortbook PO)</div>
                <div className="font-mono text-[11px] text-on-surface-variant">
                  Next: {formatDocSequence(settings.prefixes.poPrefix, settings.prefixes.poNextNo)}
                </div>
              </div>
              <label className="sm:col-span-3 flex flex-col gap-1">
                <span className="font-mono text-[10.5px] font-bold text-on-surface-variant">Prefix</span>
                <input
                  type="text"
                  maxLength={16}
                  value={settings.prefixes.poPrefix}
                  onChange={(e) => updatePrefixes({ poPrefix: e.target.value })}
                  className="h-9 px-2.5 rounded-lg border border-outline-variant bg-surface-container-low font-mono text-[12.5px] font-bold uppercase"
                />
              </label>
              <label className="sm:col-span-4 flex flex-col gap-1">
                <span className="font-mono text-[10.5px] font-bold text-on-surface-variant">Next No.</span>
                <input
                  type="number"
                  min={1}
                  value={settings.prefixes.poNextNo}
                  onChange={(e) =>
                    updatePrefixes({
                      poNextNo: Math.max(1, parseInt(e.target.value || '1', 10) || 1),
                    })
                  }
                  className="h-9 px-2.5 rounded-lg border border-outline-variant bg-surface-container-low font-mono text-[12.5px] font-bold tabular-nums"
                />
              </label>
            </div>

            {/* GRN Prefix */}
            <div className="p-3.5 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-5">
                <div className="text-[13px] font-bold text-[#002541]">Purchase GRN Auto-Voucher</div>
                <div className="font-mono text-[11px] text-on-surface-variant">
                  Used when inwarding stock without supplier bill number
                </div>
              </div>
              <label className="sm:col-span-7 flex flex-col gap-1">
                <span className="font-mono text-[10.5px] font-bold text-on-surface-variant">GRN Prefix</span>
                <input
                  type="text"
                  maxLength={16}
                  value={settings.prefixes.grnPrefix}
                  onChange={(e) => updatePrefixes({ grnPrefix: e.target.value })}
                  className="h-9 px-2.5 rounded-lg border border-outline-variant bg-surface-container-low font-mono text-[12.5px] font-bold uppercase"
                />
              </label>
            </div>
          </div>
        </div>
      );
    }

    // Account settings
    return (
      <div className="flex flex-col gap-3">
        <div className="bg-surface-container-lowest rounded-xl border border-outline-variant/60 overflow-hidden">
          <div className="px-3.5 py-2.5 bg-surface-container-low border-b border-outline-variant/50">
            <h2 className="text-[14px] font-bold text-[#002541]">Google Cloud Account &amp; Sync</h2>
            <p className="text-[11px] text-on-surface-variant">
              Real-time Firebase backup across phone &amp; desktop counters
            </p>
          </div>
          <div className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                  authUser ? 'bg-emerald-100 text-[#006b53]' : 'bg-surface-container text-[#0b3b60]'
                }`}
              >
                <span className="material-symbols-outlined text-[22px]">
                  {authUser ? 'verified_user' : 'account_circle'}
                </span>
              </div>
              <div className="min-w-0">
                <div className="text-[13.5px] font-bold text-[#002541] truncate">
                  {isPairedStaff
                    ? pairedStoreName || 'Connected Store (No Google)'
                    : authUser
                    ? authUser.displayName || authUser.email
                    : 'Local Device Mode (Not Signed In)'}
                </div>
                <div className="font-mono text-[11px] text-on-surface-variant truncate">
                  {isPairedStaff
                    ? 'Paired without Gmail · Live Synced'
                    : authUser
                    ? `${authUser.email} · ${cloudStoreExists ? 'Live Synced' : 'Pending Store Setup'}`
                    : 'Sign in with Google or pair with a code (no Gmail needed)'}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {authUser ? (
                <>
                  <button
                    type="button"
                    onClick={onOpenCloudSync}
                    className="h-9 px-3 rounded-lg border border-outline-variant bg-surface-container-low hover:bg-surface-container font-mono text-[11.5px] font-bold text-[#0b3b60] cursor-pointer"
                  >
                    {isPairedStaff
                      ? 'Sync Info'
                      : connectedDevicesCount > 1
                      ? `Devices (${connectedDevicesCount})`
                      : 'Pair / Sync'}
                  </button>
                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={async () => {
                      setAuthBusy(true);
                      try {
                        await onSignOut();
                      } finally {
                        setAuthBusy(false);
                      }
                    }}
                    className="h-9 px-3 rounded-lg border border-error/40 text-error font-mono text-[11.5px] font-bold hover:bg-error-container/30 cursor-pointer disabled:opacity-50"
                  >
                    {isPairedStaff ? 'Disconnect' : 'Sign Out'}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={async () => {
                    setAuthBusy(true);
                    try {
                      await onSignIn();
                    } finally {
                      setAuthBusy(false);
                    }
                  }}
                  className="h-9 px-3.5 rounded-lg bg-[#0b3b60] text-white font-mono text-[11.5px] font-bold cursor-pointer hover:bg-[#002541] disabled:opacity-50"
                >
                  {authBusy ? 'Signing in...' : 'Sign in with Google'}
                </button>
              )}
            </div>
          </div>
        </div>

        {(onChangeUiMode || true) && (
          <div className="bg-surface-container-lowest rounded-xl border border-outline-variant/60 overflow-hidden">
            <div className="px-3.5 py-2.5 bg-surface-container-low border-b border-outline-variant/50">
              <h3 className="text-[13.5px] font-bold text-[#002541]">
                Mobile App &amp; Interface Layout
              </h3>
            </div>
            <div className="p-3.5 flex flex-col gap-3">
              {onChangeUiMode && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="text-[13px] font-semibold text-slate-900">
                      Device View Mode
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Auto adapts by screen size, or lock to Mobile App / Desktop ERP layout
                    </div>
                  </div>
                  <div className="flex items-center gap-1 bg-slate-100 rounded-xl p-1 shrink-0">
                    {(['auto', 'mobile', 'desktop'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => onChangeUiMode(m)}
                        className={`px-3 py-1.5 rounded-lg font-mono text-[11px] font-bold uppercase cursor-pointer ${
                          uiMode === m
                            ? 'bg-[#0b3b60] text-white'
                            : 'text-slate-600 hover:text-[#0b3b60]'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <PWAInstallButton variant="card" />
            </div>
          </div>
        )}

        <div className="bg-surface-container-lowest rounded-xl border border-outline-variant/60 overflow-hidden">
          <div className="px-3.5 py-2.5 bg-surface-container-low border-b border-outline-variant/50">
            <h3 className="text-[13.5px] font-bold text-[#002541]">Backup &amp; Maintenance</h3>
          </div>
          <div className="p-3.5 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setShowMedicineDbModal(true)}
              className="min-h-[40px] px-3.5 rounded-lg bg-[#006b53] hover:bg-[#005237] text-white font-mono text-[12px] font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[17px]">upload_file</span>
              <span>Upload Medicine Catalog (.CSV / .JSON)</span>
            </button>
            <button
              type="button"
              onClick={onExportBackup}
              className="min-h-[40px] px-3.5 rounded-lg bg-[#0b3b60] text-white font-mono text-[12px] font-bold flex items-center gap-1.5 cursor-pointer hover:bg-[#002541]"
            >
              <span className="material-symbols-outlined text-[17px]">download</span>
              <span>Export Full Store Backup (.JSON)</span>
            </button>
            <button
              type="button"
              onClick={onOpenCloudSync}
              className="min-h-[40px] px-3.5 rounded-lg border border-outline-variant bg-surface-container-low hover:bg-surface-container text-[#002541] font-mono text-[12px] font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[17px]">cleaning_services</span>
              <span>Clear Demo / Manage Data</span>
            </button>
            <button
              type="button"
              onClick={onResetSettings}
              className="min-h-[40px] px-3.5 rounded-lg border border-error/40 text-error hover:bg-error-container/30 font-mono text-[12px] font-bold cursor-pointer"
            >
              Reset Settings to Defaults
            </button>
          </div>
        </div>
      </div>
    );
  };

  const activeMeta = SETTINGS_MENU_ITEMS.find((item) => item.id === selectedSection);

  return (
    <div className="max-w-[1440px] w-full mx-auto px-3 md:px-6 py-3 sm:py-5 flex flex-col gap-3">
      {/* Compact Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {activeSection && (
            <button
              type="button"
              onClick={() => onSelectSection(null)}
              className="lg:hidden min-h-[38px] px-2.5 rounded-lg bg-white border border-slate-200 text-[#0b2e4e] font-mono text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
            >
              <span className="material-symbols-outlined text-[16px]">arrow_back</span>
              <span>Settings</span>
            </button>
          )}
          <div className="min-w-0">
            <h1 className="text-[18px] sm:text-[20px] font-extrabold text-slate-900 tracking-tight truncate">
              {activeSection ? (
                <>
                  <span className="lg:hidden">{activeMeta?.label}</span>
                  <span className="hidden lg:inline">Settings</span>
                </>
              ) : (
                'Settings'
              )}
            </h1>
          </div>
        </div>
        <span className="font-mono text-[11px] font-medium text-slate-500 whitespace-nowrap">
          {settings.invoice.storeName || 'Marg Pharma ERP'}
        </span>
      </div>

      {/* Desktop 2-Column / Mobile Clean Hub-or-Detail */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Settings Menu List */}
        <div
          className={`lg:col-span-4 bg-white rounded-xl border border-slate-200/90 overflow-hidden divide-y divide-slate-100 ${
            activeSection ? 'hidden lg:block' : 'block'
          }`}
        >
          {SETTINGS_MENU_ITEMS.map((item) => {
            const isSelected = selectedSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                className={`w-full px-4 py-3.5 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                  isSelected
                    ? 'lg:bg-[#0b2e4e]/8 text-[#0b2e4e]'
                    : 'hover:bg-slate-50 text-slate-800'
                }`}
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-slate-100/80 flex items-center justify-center text-slate-600 shrink-0">
                    <span className="material-symbols-outlined text-[20px]">{item.icon}</span>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[14px] font-semibold truncate">{item.label}</div>
                    <div className="text-[11px] text-slate-500 truncate mt-0.5 lg:hidden">
                      {item.subtitle}
                    </div>
                  </div>
                </div>
                <span className="material-symbols-outlined text-[18px] text-slate-400 shrink-0 lg:hidden">
                  chevron_right
                </span>
              </button>
            );
          })}
        </div>

        {/* Active Setting Detail Editor */}
        <div className={`lg:col-span-8 ${activeSection ? 'block' : 'hidden lg:block'}`}>
          {renderSectionContent(selectedSection)}
        </div>
      </div>
      <MedicineDbImportModal
        isOpen={showMedicineDbModal}
        onClose={() => setShowMedicineDbModal(false)}
      />
    </div>
  );
};
