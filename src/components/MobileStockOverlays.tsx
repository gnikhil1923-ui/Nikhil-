import React, { useEffect, useMemo, useState } from 'react';
import { Medicine, MedicineBatch, ScheduleType } from '../types/pharmacy';
import { MasterSearchMatch } from '../data/indianMedicineMaster';
import { BatchMemoryRecord, parseGs1PharmaBarcode } from '../utils/batchMemory';
import { formatExpiryInput, formatINR, round2 } from '../utils/billing';
import { isMissingOrPlaceholderSalt, lookupMedicineMasterApi } from '../utils/saltLookup';
import { DistributorAutocomplete, DistributorSuggestion } from './DistributorAutocomplete';
import { SaltAutocompleteInput } from './SaltAutocompleteInput';

export interface MobileScannedReviewDraft {
  matchedMedicineId?: string;
  medicineName: string;
  manufacturer: string;
  salt: string;
  schedule: ScheduleType;
  batchNo: string;
  expiry: string;
  mfgDate: string;
  packSize: string;
  packUnit: string;
  qtyStrips: string;
  looseUnits: string;
  mrp: string;
  retailRate: string;
  wholesaleRate: string;
  purchaseRate: string;
  gstPct: 0 | 5 | 12 | 18;
  hsn: string;
  rack: string;
  supplierName: string;
  barcode: string;
  photoUrl?: string | null;
  hintText?: string | null;
}

const SCHEDULE_OPTIONS: Array<{ value: ScheduleType; label: string }> = [
  { value: 'OTC', label: 'OTC' },
  { value: 'H', label: 'Sch H' },
  { value: 'H1', label: 'Sch H1' },
  { value: 'X', label: 'Sch X' },
];

const GST_OPTIONS: Array<0 | 5 | 12 | 18> = [0, 5, 12, 18];

const PACK_UNIT_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'Tab', label: 'Tab' },
  { value: 'Cap', label: 'Cap' },
  { value: 'Syp', label: 'Syp' },
  { value: 'Susp', label: 'Susp' },
  { value: 'Drop', label: 'Drop' },
  { value: 'Inj', label: 'Inj' },
  { value: 'Vial', label: 'Vial' },
  { value: 'Amp', label: 'Amp' },
  { value: 'Oint', label: 'Oint' },
  { value: 'Gel', label: 'Gel' },
  { value: 'Lotion', label: 'Lotion' },
  { value: 'Spray', label: 'Spray' },
  { value: 'Powder', label: 'Powder' },
  { value: 'Sachet', label: 'Sachet' },
  { value: 'Inhaler', label: 'Inhaler' },
  { value: 'ml', label: 'ml' },
  { value: 'gm', label: 'gm' },
  { value: 'Bottle', label: 'Bottle' },
  { value: 'Tube', label: 'Tube' },
  { value: 'Pack', label: 'Pack' },
  { value: 'Pcs', label: 'Pcs' },
];

function computeMobilePtrFromMrp(
  mrp: number,
  gstPct: number,
  gstMode: 'excl' | 'incl',
  marginPct = 20
): number {
  if (!(mrp > 0)) return 0;
  const targetLanding = mrp * (1 - marginPct / 100);
  if (gstMode === 'incl') return round2(targetLanding);
  return round2(targetLanding / (1 + Math.max(0, gstPct) / 100));
}

interface MobileAddItemScreenProps {
  storeName: string;
  medicines: Medicine[];
  batches: MedicineBatch[];
  inwardMode: 'existing' | 'new-med';
  onChangeInwardMode: (mode: 'existing' | 'new-med') => void;
  inwMedId: string;
  onSelectExistingMed: (medId: string) => void;
  newMedName: string;
  onChangeNewMedName: (val: string) => void;
  newManufacturer: string;
  onChangeNewManufacturer: (val: string) => void;
  newSalt: string;
  onChangeNewSalt: (val: string) => void;
  newRack: string;
  onChangeNewRack: (val: string) => void;
  newPackUnit: string;
  onChangeNewPackUnit: (val: string) => void;
  newSchedule: ScheduleType;
  onChangeNewSchedule: (val: ScheduleType) => void;
  newHsn: string;
  onChangeNewHsn: (val: string) => void;
  inwBatchNo: string;
  onChangeInwBatchNo: (val: string) => void;
  inwExpiry: string;
  onChangeInwExpiry: (val: string) => void;
  inwBatchGstRate: 0 | 5 | 12 | 18;
  onChangeInwBatchGstRate: (val: 0 | 5 | 12 | 18) => void;
  inwUnitPerPack: string;
  onChangeInwUnitPerPack: (val: string) => void;
  inwNoOfPack: string;
  onChangeInwNoOfPack: (val: string) => void;
  inwLooseUnit: string;
  onChangeInwLooseUnit: (val: string) => void;
  inwMrp: string;
  onChangeInwMrp: (val: string) => void;
  inwRetailRate: string;
  onChangeInwRetailRate: (val: string) => void;
  inwDoctorRate: string;
  onChangeInwDoctorRate: (val: string) => void;
  inwPurchaseRate: string;
  onChangeInwPurchaseRate: (val: string) => void;
  inwGstMode: 'excl' | 'incl';
  onChangeInwGstMode: (mode: 'excl' | 'incl') => void;
  inwSupplier: string;
  onChangeInwSupplier: (val: string) => void;
  inwInvoiceNo: string;
  onChangeInwInvoiceNo: (val: string) => void;
  distributorSuggestions: DistributorSuggestion[];
  medMasterMatches: MasterSearchMatch[];
  onApplyMasterSuggestion: (match: MasterSearchMatch) => void;
  inwBatchMatches: BatchMemoryRecord[];
  onApplyBatchMemory: (rec: BatchMemoryRecord) => void;
  autoFetchingMedInfo: boolean;
  appliedBatchHint: string | null;
  stripScanStatus: { type: 'ok' | 'err'; text: string } | null;
  formError: string | null;
  onOpenQuickScan: () => void;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export const MobileAddItemScreen: React.FC<MobileAddItemScreenProps> = ({
  storeName,
  medicines,
  inwardMode,
  onChangeInwardMode,
  inwMedId,
  onSelectExistingMed,
  newMedName,
  onChangeNewMedName,
  newManufacturer,
  onChangeNewManufacturer,
  newSalt,
  onChangeNewSalt,
  newRack,
  onChangeNewRack,
  newPackUnit,
  onChangeNewPackUnit,
  newSchedule,
  onChangeNewSchedule,
  newHsn,
  onChangeNewHsn,
  inwBatchNo,
  onChangeInwBatchNo,
  inwExpiry,
  onChangeInwExpiry,
  inwBatchGstRate,
  onChangeInwBatchGstRate,
  inwUnitPerPack,
  onChangeInwUnitPerPack,
  inwNoOfPack,
  onChangeInwNoOfPack,
  inwLooseUnit,
  onChangeInwLooseUnit,
  inwMrp,
  onChangeInwMrp,
  inwRetailRate,
  onChangeInwRetailRate,
  inwDoctorRate,
  onChangeInwDoctorRate,
  inwPurchaseRate,
  onChangeInwPurchaseRate,
  inwGstMode,
  onChangeInwGstMode,
  inwSupplier,
  onChangeInwSupplier,
  inwInvoiceNo,
  onChangeInwInvoiceNo,
  distributorSuggestions,
  medMasterMatches,
  onApplyMasterSuggestion,
  inwBatchMatches,
  onApplyBatchMemory,
  autoFetchingMedInfo,
  appliedBatchHint,
  stripScanStatus,
  formError,
  onOpenQuickScan,
  onClose,
  onSubmit,
}) => {
  const [showDrop, setShowDrop] = useState(false);
  const [showAdvancedPricing, setShowAdvancedPricing] = useState(false);

  const selectedExistingMed = useMemo(
    () => medicines.find((m) => m.id === inwMedId),
    [medicines, inwMedId]
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Add New Item"
      className="fixed inset-0 z-50 bg-[#F6FAF9] text-[#171D1C] flex flex-col"
    >
      {/* Top Sticky App Bar */}
      <header className="h-14 bg-white border-b border-[#BCC9C7] px-3 flex items-center justify-between gap-2 shrink-0 pt-safe">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="Back to Stock"
            className="min-w-[44px] min-h-[44px] -ml-1 rounded-xl flex items-center justify-center text-[#171D1C] hover:bg-[#F0F5F3] cursor-pointer shrink-0"
          >
            <span className="material-symbols-outlined text-[22px]">arrow_back</span>
          </button>
          <div className="min-w-0">
            <h1 className="font-['Ubuntu',sans-serif] text-[16px] font-bold text-[#171D1C] leading-tight truncate">
              {inwardMode === 'existing' ? 'Add Batch to Stock' : 'Add New Item'}
            </h1>
            <p className="font-['Recursive',sans-serif] text-[11.5px] text-[#3D4948] truncate">
              {storeName} · Stock Entry
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {medicines.length > 0 && (
            <button
              type="button"
              onClick={() => onChangeInwardMode(inwardMode === 'existing' ? 'new-med' : 'existing')}
              className="min-h-[38px] px-2.5 rounded-lg bg-[#F0F5F3] border border-[#BCC9C7] text-[#006763] font-['Recursive',sans-serif] text-[11.5px] font-semibold cursor-pointer whitespace-nowrap"
            >
              {inwardMode === 'existing' ? '+ New' : 'Existing'}
            </button>
          )}
          <button
            type="button"
            onClick={onOpenQuickScan}
            aria-label="Scan medicine strip or barcode"
            className="min-w-[42px] min-h-[42px] rounded-xl bg-[#E6F3F1] text-[#006763] flex items-center justify-center cursor-pointer shrink-0"
          >
            <span className="material-symbols-outlined text-[20px]">photo_camera</span>
          </button>
        </div>
      </header>

      {/* Scrollable Form */}
      <form
        id="mobile-add-item-form"
        onSubmit={onSubmit}
        className="flex-1 overflow-y-auto px-4 pt-4 pb-28 flex flex-col gap-4 max-w-[480px] w-full mx-auto"
      >
        {stripScanStatus && (
          <div
            className={`px-3.5 py-2.5 rounded-xl border text-[12px] font-medium ${
              stripScanStatus.type === 'err'
                ? 'bg-[#FFDAD6] border-[#BA1A1A]/30 text-[#93000A]'
                : 'bg-[#DCFCE7] border-[#15803D]/30 text-[#14532D]'
            }`}
          >
            {stripScanStatus.text}
          </div>
        )}

        {formError && (
          <div className="px-3.5 py-2.5 rounded-xl bg-[#FFDAD6] border border-[#BA1A1A]/40 text-[#93000A] text-[12.5px] font-semibold">
            {formError}
          </div>
        )}

        {/* Section 1: Medicine Details */}
        {inwardMode === 'existing' ? (
          <section className="bg-white border border-[#BCC9C7] rounded-xl p-4 flex flex-col gap-3">
            <div>
              <h2 className="font-['Ubuntu',sans-serif] text-[15px] font-bold text-[#171D1C]">
                Select Existing Medicine
              </h2>
              {selectedExistingMed && (
                <p className="text-[12px] text-[#3D4948] mt-0.5 truncate">
                  {selectedExistingMed.manufacturer} · {selectedExistingMed.salt}
                </p>
              )}
            </div>
            <select
              aria-label="Select existing medicine"
              value={inwMedId}
              onChange={(e) => onSelectExistingMed(e.target.value)}
              className="w-full min-h-[46px] px-3 rounded-lg border border-[#BCC9C7] bg-[#F0F5F3] text-[14px] font-semibold text-[#171D1C] focus:border-[#006763] focus:outline-none"
            >
              {medicines.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.manufacturer})
                </option>
              ))}
            </select>
          </section>
        ) : (
          <section className="bg-white border border-[#BCC9C7] rounded-xl p-4 flex flex-col gap-3.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-['Ubuntu',sans-serif] text-[15px] font-bold text-[#171D1C]">
                Medicine Details
              </h2>
              {autoFetchingMedInfo && (
                <span className="text-[11.5px] font-medium text-[#006763]">
                  Filling details...
                </span>
              )}
            </div>

            <div className="relative">
              <label className="block text-[12px] font-semibold text-[#3D4948] mb-1">
                Medicine Name
              </label>
              <input
                type="text"
                required
                value={newMedName}
                onFocus={() => setShowDrop(true)}
                onBlur={() => window.setTimeout(() => setShowDrop(false), 180)}
                onChange={(e) => {
                  onChangeNewMedName(e.target.value);
                  setShowDrop(true);
                }}
                placeholder="e.g. Dolo 650, Augmentin 625, Pan-D"
                className="w-full min-h-[46px] px-3.5 rounded-lg border border-[#BCC9C7] bg-white text-[15px] font-semibold text-[#171D1C] placeholder:text-[#6D7A78]/70 focus:border-[#006763] focus:outline-none"
              />
              {showDrop && newMedName.trim().length >= 2 && medMasterMatches.length > 0 && (
                <div className="absolute left-0 right-0 top-full mt-1 z-30 rounded-xl border border-[#BCC9C7] bg-white shadow-xl max-h-64 overflow-y-auto divide-y divide-[#EAEFED]">
                  {medMasterMatches.slice(0, 12).map((m, idx) => (
                    <button
                      key={`${m.source}-${m.name}-${idx}`}
                      type="button"
                      onMouseDown={(ev) => {
                        ev.preventDefault();
                        onApplyMasterSuggestion(m);
                        setShowDrop(false);
                      }}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-[#F0F5F3] flex items-start justify-between gap-2 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-semibold text-[#171D1C] truncate">
                          {m.name}
                        </div>
                        <div className="text-[11.5px] text-[#3D4948] truncate mt-0.5">
                          {m.manufacturer} · {m.salt}
                        </div>
                      </div>
                      <div className="font-mono text-[11px] text-right shrink-0 tabular-nums text-[#006763]">
                        <div>{m.source === 'store' ? 'In Stock' : `GST ${m.gstPct}%`}</div>
                        <div className="text-[#6D7A78]">
                          {m.packSize} {m.packUnit}
                          {m.approxMrp ? ` · ₹${m.approxMrp}` : ''}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label className="block text-[12px] font-semibold text-[#3D4948] mb-1">
                Company / Manufacturer
              </label>
              <input
                type="text"
                value={newManufacturer}
                onChange={(e) => onChangeNewManufacturer(e.target.value)}
                placeholder="e.g. Micro Labs, GSK, Alkem"
                className="w-full min-h-[44px] px-3 rounded-lg border border-[#BCC9C7] bg-white text-[14px] font-medium text-[#171D1C] focus:border-[#006763] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[12px] font-semibold text-[#3D4948] mb-1">
                Salt / Composition
              </label>
              <SaltAutocompleteInput
                value={newSalt}
                onChange={onChangeNewSalt}
                medicines={medicines}
                medicineNameHint={newMedName}
                placeholder="Generic salt composition"
                ariaLabel="Salt / Composition"
                compact
                inputClassName="w-full min-h-[44px] px-3 rounded-lg border border-[#BCC9C7] bg-white text-[14px] font-medium text-[#171D1C] focus:border-[#006763] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[12px] font-semibold text-[#3D4948] mb-1.5">
                Schedule Category
              </label>
              <div className="grid grid-cols-4 gap-2">
                {SCHEDULE_OPTIONS.map((opt) => {
                  const active = newSchedule === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => onChangeNewSchedule(opt.value)}
                      className={`min-h-[42px] rounded-lg font-['Recursive',sans-serif] text-[12.5px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-[#006763] text-white'
                          : 'bg-[#F0F5F3] text-[#3D4948] border border-[#BCC9C7]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {/* Section 2: Batch & Stock */}
        <section className="bg-white border border-[#BCC9C7] rounded-xl p-4 flex flex-col gap-3.5">
          <h2 className="font-['Ubuntu',sans-serif] text-[15px] font-bold text-[#171D1C]">
            Batch &amp; Stock
          </h2>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-semibold text-[#3D4948] mb-1">
                Batch No.
              </label>
              <input
                type="text"
                required
                value={inwBatchNo}
                onChange={(e) => onChangeInwBatchNo(e.target.value)}
                placeholder="e.g. AZT904"
                className="w-full min-h-[44px] px-3 rounded-lg border border-[#BCC9C7] bg-white font-mono text-[14px] font-semibold text-[#171D1C] focus:border-[#006763] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-[#3D4948] mb-1">
                Expiry (MM/YY)
              </label>
              <input
                type="text"
                required
                inputMode="numeric"
                maxLength={5}
                value={inwExpiry}
                onChange={(e) => onChangeInwExpiry(formatExpiryInput(e.target.value, inwExpiry))}
                placeholder="09/28"
                className="w-full min-h-[44px] px-3 rounded-lg border border-[#BCC9C7] bg-white font-mono text-[14px] font-semibold text-[#171D1C] tabular-nums focus:border-[#006763] focus:outline-none"
              />
            </div>
          </div>

          {appliedBatchHint && (
            <div className="px-3 py-2 rounded-lg bg-[#DCFCE7] text-[#14532D] text-[11.5px] font-medium">
              {appliedBatchHint}
            </div>
          )}

          {inwBatchMatches.length > 0 && (
            <div className="p-2.5 rounded-lg bg-[#E6F3F1] border border-[#006763]/30 flex flex-col gap-1.5">
              <span className="text-[11px] font-semibold text-[#003734]">
                Previous Batch Rates Found — Tap to fill:
              </span>
              {inwBatchMatches.slice(0, 3).map((rec, idx) => (
                <button
                  key={`${rec.batchNo}-${idx}`}
                  type="button"
                  onClick={() => onApplyBatchMemory(rec)}
                  className="w-full px-2.5 py-2 rounded-lg bg-white border border-[#BCC9C7] text-left flex items-center justify-between gap-2 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-[12px] font-semibold text-[#171D1C] truncate">
                      #{rec.batchNo} · {rec.medicineName}
                    </div>
                    <div className="font-mono text-[11px] text-[#3D4948] tabular-nums">
                      Exp {rec.expiry} · MRP ₹{rec.mrp} · Retail ₹{rec.baseRate}
                    </div>
                  </div>
                  <span className="px-2 py-1 rounded bg-[#006763] text-white text-[11px] font-semibold shrink-0">
                    Use
                  </span>
                </button>
              ))}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-semibold text-[#3D4948] mb-1">
                Rack / Shelf
              </label>
              <input
                type="text"
                value={newRack}
                onChange={(e) => onChangeNewRack(e.target.value)}
                placeholder="e.g. A-10"
                className="w-full min-h-[44px] px-3 rounded-lg border border-[#BCC9C7] bg-white font-mono text-[14px] text-[#171D1C] focus:border-[#006763] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-[#3D4948] mb-1">
                Pack Size &amp; Unit
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="text"
                  inputMode="numeric"
                  value={inwUnitPerPack}
                  onChange={(e) => {
                    if (e.target.value === '' || /^\d*$/.test(e.target.value)) {
                      onChangeInwUnitPerPack(e.target.value);
                    }
                  }}
                  aria-label="Units per pack"
                  className="w-full min-h-[44px] px-2 rounded-lg border border-[#BCC9C7] bg-white font-mono text-[14px] text-center font-semibold tabular-nums focus:border-[#006763] focus:outline-none"
                />
                <select
                  aria-label="Pack unit"
                  value={newPackUnit}
                  onChange={(e) => onChangeNewPackUnit(e.target.value)}
                  className="w-full min-h-[44px] px-1.5 rounded-lg border border-[#BCC9C7] bg-white font-mono text-[13px] font-semibold focus:border-[#006763] focus:outline-none"
                >
                  {!PACK_UNIT_OPTIONS.some((u) => u.value === newPackUnit) && newPackUnit && (
                    <option value={newPackUnit}>{newPackUnit}</option>
                  )}
                  {PACK_UNIT_OPTIONS.map((unit) => (
                    <option key={unit.value} value={unit.value}>
                      {unit.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-semibold text-[#3D4948] mb-1">
                Quantity (Strips / Packs)
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={inwNoOfPack}
                onChange={(e) => {
                  if (e.target.value === '' || /^\d*$/.test(e.target.value)) {
                    onChangeInwNoOfPack(e.target.value);
                  }
                }}
                placeholder="10"
                className="w-full min-h-[44px] px-3 rounded-lg border border-[#BCC9C7] bg-white font-mono text-[15px] font-bold text-[#171D1C] tabular-nums focus:border-[#006763] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-[#3D4948] mb-1">
                Loose ({newPackUnit || 'Tab'})
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={inwLooseUnit}
                onChange={(e) => {
                  if (e.target.value === '' || /^\d*$/.test(e.target.value)) {
                    onChangeInwLooseUnit(e.target.value);
                  }
                }}
                placeholder="0"
                className="w-full min-h-[44px] px-3 rounded-lg border border-[#BCC9C7] bg-white font-mono text-[15px] text-[#171D1C] tabular-nums focus:border-[#006763] focus:outline-none"
              />
            </div>
          </div>
        </section>

        {/* Section 3: Retail Price & MRP */}
        <section className="bg-white border border-[#BCC9C7] rounded-xl p-4 flex flex-col gap-3.5">
          <h2 className="font-['Ubuntu',sans-serif] text-[15px] font-bold text-[#171D1C]">
            Retail Price &amp; MRP
          </h2>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-semibold text-[#006763] mb-1">
                Retail Price (₹)
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={inwRetailRate}
                onChange={(e) => {
                  if (e.target.value === '' || /^\d*\.?\d*$/.test(e.target.value)) {
                    onChangeInwRetailRate(e.target.value);
                  }
                }}
                placeholder="e.g. 120.00"
                className="w-full min-h-[48px] px-3 rounded-lg border-2 border-[#006763] bg-[#E6F3F1]/45 font-mono text-[16px] font-bold text-[#003734] tabular-nums focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-[#3D4948] mb-1">
                MRP (₹)
              </label>
              <input
                type="text"
                required
                inputMode="decimal"
                value={inwMrp}
                onChange={(e) => onChangeInwMrp(e.target.value)}
                placeholder="e.g. 135.00"
                className="w-full min-h-[48px] px-3 rounded-lg border border-[#BCC9C7] bg-white font-mono text-[16px] font-semibold text-[#171D1C] tabular-nums focus:border-[#006763] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-[#3D4948] mb-1.5">
              GST Slab
            </label>
            <div className="grid grid-cols-4 gap-2">
              {GST_OPTIONS.map((slab) => {
                const active = inwBatchGstRate === slab;
                return (
                  <button
                    key={slab}
                    type="button"
                    onClick={() => onChangeInwBatchGstRate(slab)}
                    className={`min-h-[42px] rounded-lg font-mono text-[13px] font-semibold tabular-nums cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#006763] text-white'
                        : 'bg-[#F0F5F3] text-[#3D4948] border border-[#BCC9C7]'
                    }`}
                  >
                    {slab}%
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-between gap-3">
            <div className="flex-1">
              <label className="block text-[12px] font-semibold text-[#3D4948] mb-1">
                HSN Code
              </label>
              <input
                type="text"
                value={newHsn}
                onChange={(e) => onChangeNewHsn(e.target.value)}
                placeholder="3004"
                className="w-full min-h-[42px] px-3 rounded-lg border border-[#BCC9C7] bg-white font-mono text-[13.5px] text-[#171D1C] focus:border-[#006763] focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => setShowAdvancedPricing((v) => !v)}
              className="mt-5 min-h-[42px] px-3 rounded-lg bg-[#F0F5F3] text-[#006763] text-[12px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-[16px]">
                {showAdvancedPricing ? 'expand_less' : 'tune'}
              </span>
              <span>{showAdvancedPricing ? 'Hide PTR' : 'Wholesale & PTR'}</span>
            </button>
          </div>

          {showAdvancedPricing && (
            <div className="pt-3 border-t border-[#EAEFED] flex flex-col gap-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11.5px] font-semibold text-[#3D4948] mb-1">
                    Purchase Rate / PTR (₹)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={inwPurchaseRate}
                    onChange={(e) => onChangeInwPurchaseRate(e.target.value)}
                    placeholder="Auto 20% margin"
                    className="w-full min-h-[42px] px-3 rounded-lg border border-[#BCC9C7] bg-white font-mono text-[14px] text-[#171D1C] tabular-nums focus:border-[#006763] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11.5px] font-semibold text-[#37608F] mb-1">
                    Wholesale / Doctor (₹)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={inwDoctorRate}
                    onChange={(e) => {
                      if (e.target.value === '' || /^\d*\.?\d*$/.test(e.target.value)) {
                        onChangeInwDoctorRate(e.target.value);
                      }
                    }}
                    placeholder="Auto PTR + 10%"
                    className="w-full min-h-[42px] px-3 rounded-lg border border-[#BCC9C7] bg-white font-mono text-[14px] text-[#37608F] tabular-nums focus:border-[#006763] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11.5px] font-semibold text-[#3D4948] mb-1">
                  Supplier / Distributor
                </label>
                <DistributorAutocomplete
                  value={inwSupplier}
                  onChange={onChangeInwSupplier}
                  distributors={distributorSuggestions}
                  placeholder="Wholesale stockist name"
                  inputClassName="w-full min-h-[42px] px-3 rounded-lg border border-[#BCC9C7] bg-white text-[13.5px] font-medium"
                  ariaLabel="Supplier / Distributor"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11.5px] font-semibold text-[#3D4948] mb-1">
                    Purchase GST Mode
                  </label>
                  <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#F0F5F3]">
                    {(['excl', 'incl'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => onChangeInwGstMode(m)}
                        className={`min-h-[34px] rounded text-[11.5px] font-semibold cursor-pointer ${
                          inwGstMode === m ? 'bg-[#006763] text-white' : 'text-[#3D4948]'
                        }`}
                      >
                        {m === 'excl' ? 'Excl' : 'Incl'}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-[11.5px] font-semibold text-[#3D4948] mb-1">
                    Supplier Bill #
                  </label>
                  <input
                    type="text"
                    value={inwInvoiceNo}
                    onChange={(e) => onChangeInwInvoiceNo(e.target.value)}
                    placeholder="Optional"
                    className="w-full min-h-[42px] px-3 rounded-lg border border-[#BCC9C7] bg-white font-mono text-[13px] text-[#171D1C] focus:border-[#006763] focus:outline-none"
                  />
                </div>
              </div>
            </div>
          )}
        </section>
      </form>

      {/* Fixed Bottom Action Bar */}
      <footer className="fixed bottom-0 inset-x-0 z-50 bg-white border-t border-[#BCC9C7] px-4 py-3 pb-safe">
        <div className="max-w-[480px] mx-auto grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[46px] rounded-xl bg-[#F0F5F3] text-[#171D1C] font-['Recursive',sans-serif] text-[14px] font-semibold hover:bg-[#EAEFED] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="mobile-add-item-form"
            className="min-h-[46px] rounded-xl bg-[#006763] text-white font-['Recursive',sans-serif] text-[14px] font-semibold hover:bg-[#003734] cursor-pointer"
          >
            Save &amp; Add Item
          </button>
        </div>
      </footer>
    </div>
  );
};

interface MobileScannerFlowModalProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  streamRef: React.MutableRefObject<MediaStream | null>;
  videoReady: boolean;
  onVideoReady: () => void;
  streamError: string | null;
  onRetryCamera: () => void;
  onOpenNativeCamera: () => void;
  capturedUrl: string | null;
  onRescan: () => void;
  photoError: string | null;
  scanLoading: boolean;
  scanCompleted: boolean;
  sidesScanned: number;
  lastScanDeltaNote: string | null;
  autoMode: boolean;
  onToggleAutoMode: () => void;
  stability: number;
  liveHint: string;
  checklistPreview: {
    medicineName: string;
    manufacturer: string;
    salt: string;
    batchNo: string;
    expiry: string;
    mfgDate: string;
    mrpText: string;
  };
  onCaptureNow: () => void;
  onDetectCaptured: () => void;
  onRotatePhoto: (deg: 90 | -90 | 180) => void;
  onOpenGallery: () => void;
  onManualAdd: () => void;
  onBarcodeDetected: (rawCode: string) => void;
  onReviewStrip: () => void;
  onClose: () => void;
}

export const MobileScannerFlowModal: React.FC<MobileScannerFlowModalProps> = ({
  videoRef,
  canvasRef,
  streamRef,
  videoReady,
  onVideoReady,
  streamError,
  onRetryCamera,
  onOpenNativeCamera,
  capturedUrl,
  onRescan,
  photoError,
  scanLoading,
  scanCompleted,
  sidesScanned,
  lastScanDeltaNote,
  autoMode,
  onToggleAutoMode,
  stability,
  liveHint,
  checklistPreview,
  onCaptureNow,
  onDetectCaptured,
  onRotatePhoto,
  onOpenGallery,
  onManualAdd,
  onBarcodeDetected,
  onReviewStrip,
  onClose,
}) => {
  const [scanMode, setScanMode] = useState<'barcode' | 'strip'>('strip');
  const [torchOn, setTorchOn] = useState(false);
  const [torchNote, setTorchNote] = useState<string | null>(null);
  const [detectedBarcodeText, setDetectedBarcodeText] = useState<string | null>(null);

  const cleanCompany =
    checklistPreview.manufacturer.trim().toLowerCase() === 'generic'
      ? ''
      : checklistPreview.manufacturer.trim();

  const checklistRows = useMemo(
    () => [
      { id: 'name', label: 'Medicine Name', value: checklistPreview.medicineName.trim() },
      { id: 'company', label: 'Company', value: cleanCompany },
      { id: 'batch', label: 'Batch No.', value: checklistPreview.batchNo.trim() },
      {
        id: 'expiry',
        label: 'Expiry Date',
        value: checklistPreview.expiry.trim()
          ? checklistPreview.mfgDate.trim()
            ? `${checklistPreview.expiry.trim()} · Mfg ${checklistPreview.mfgDate.trim()}`
            : checklistPreview.expiry.trim()
          : '',
      },
      { id: 'mrp', label: 'MRP', value: checklistPreview.mrpText.trim() },
      { id: 'salt', label: 'Salt / Composition', value: checklistPreview.salt.trim() },
    ],
    [checklistPreview, cleanCompany]
  );

  const detectedTotal = useMemo(
    () => checklistRows.filter((r) => Boolean(r.value)).length,
    [checklistRows]
  );

  const missingRotationTarget = useMemo(() => {
    const hasName = Boolean(checklistPreview.medicineName.trim());
    const hasComp = Boolean(cleanCompany);
    const hasBatch = Boolean(checklistPreview.batchNo.trim());
    const hasExp = Boolean(checklistPreview.expiry.trim());
    const hasMrp = Boolean(checklistPreview.mrpText.trim());
    if (hasName && hasComp && hasBatch && hasExp && hasMrp) return null;
    if ((hasName || hasComp) && (!hasBatch || !hasExp || !hasMrp)) {
      return 'Rotate box/strip for Batch, Expiry & MRP';
    }
    if ((hasBatch || hasExp || hasMrp) && (!hasName || !hasComp)) {
      return 'Turn box to front for Name & Company';
    }
    return 'Next detail';
  }, [checklistPreview, cleanCompany]);

  const isCoreComplete = missingRotationTarget === null && detectedTotal > 0;
  const hasReadyDraft = detectedTotal > 0 && (scanCompleted || sidesScanned > 0);

  const toggleTorch = async () => {
    const stream = streamRef.current;
    const track = stream?.getVideoTracks()?.[0];
    if (!track) {
      setTorchNote('Flash is available while live camera is active.');
      return;
    }
    const nextState = !torchOn;
    try {
      const caps = (track.getCapabilities?.() ?? {}) as { torch?: boolean };
      if (!caps.torch) {
        setTorchNote('Flashlight is not supported on this browser camera.');
        return;
      }
      await track.applyConstraints({
        advanced: [{ torch: nextState } as MediaTrackConstraintSet],
      });
      setTorchOn(nextState);
      setTorchNote(null);
    } catch {
      setTorchNote('Could not toggle flashlight on this device.');
    }
  };

  // Optional live BarcodeDetector in Barcode mode when supported by browser
  useEffect(() => {
    if (scanMode !== 'barcode' || !videoReady || Boolean(capturedUrl) || Boolean(streamError)) {
      return undefined;
    }
    const BarcodeDetectorCtor = (
      window as unknown as {
        BarcodeDetector?: new (opts?: { formats?: string[] }) => {
          detect: (src: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
        };
      }
    ).BarcodeDetector;
    if (!BarcodeDetectorCtor) return undefined;

    let stopped = false;
    let detector: { detect: (src: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>> } | null = null;
    try {
      detector = new BarcodeDetectorCtor({
        formats: ['ean_13', 'ean_8', 'code_128', 'code_39', 'qr_code', 'data_matrix', 'upc_a'],
      });
    } catch {
      return undefined;
    }

    const timer = window.setInterval(async () => {
      if (stopped || !detector || !videoRef.current || videoRef.current.readyState < 2) return;
      try {
        const hits = await detector.detect(videoRef.current);
        const raw = hits.find((h) => h.rawValue && h.rawValue.trim().length >= 4)?.rawValue?.trim();
        if (raw && !stopped) {
          stopped = true;
          setDetectedBarcodeText(raw);
          onBarcodeDetected(raw);
        }
      } catch {
        // ignore transient frame read errors
      }
    }, 400);

    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [scanMode, videoReady, capturedUrl, streamError, videoRef, onBarcodeDetected]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Quick Scan"
      className="fixed inset-0 z-50 bg-[#171D1C] text-[#F6FAF9] flex flex-col font-['Recursive',sans-serif] antialiased"
    >
      {/* Top Camera Header */}
      <header className="h-14 px-4 flex items-center justify-between gap-2 bg-[#171D1C] shrink-0 pt-safe">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close scanner"
          className="w-11 h-11 -ml-1.5 rounded-full text-[#F6FAF9] flex items-center justify-center hover:bg-[#F6FAF9]/10 transition-colors cursor-pointer shrink-0"
        >
          <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
            close
          </span>
        </button>

        <div className="text-center min-w-0">
          <h1 className="font-['Ubuntu',sans-serif] text-[15px] font-bold text-[#F6FAF9] leading-tight truncate">
            Quick Scan
          </h1>
          <p className="text-[12px] text-[#F6FAF9]/75 leading-tight truncate">
            {scanMode === 'barcode'
              ? 'Barcode & Medicine ID'
              : 'Live Multi-Side Strip & Box Scan'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void toggleTorch()}
          aria-label="Toggle flash"
          aria-pressed={torchOn}
          className={`w-11 h-11 -mr-1.5 rounded-full flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
            torchOn
              ? 'bg-[#FEF3C7] text-[#78350F]'
              : 'text-[#F6FAF9] hover:bg-[#F6FAF9]/10'
          }`}
        >
          <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
            {torchOn ? 'flashlight_on' : 'flashlight_off'}
          </span>
        </button>
      </header>

      {torchNote && (
        <div className="px-4 py-1.5 bg-[#2C3131] text-[#FEF3C7] text-[11.5px] text-center border-b border-white/10">
          {torchNote}
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto px-4 pb-5 flex flex-col gap-3 max-w-[480px] w-full mx-auto">
        {/* Compact Mode Switcher */}
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <div className="flex-1 p-1 rounded-[10px] bg-[#2C3131] border border-white/10 grid grid-cols-2 gap-1">
            <button
              type="button"
              onClick={() => setScanMode('strip')}
              className={`min-h-[36px] px-2 rounded-[7px] text-[12px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                scanMode === 'strip'
                  ? 'bg-[#006763] text-white'
                  : 'text-[#F6FAF9]/75 hover:text-[#F6FAF9]'
              }`}
            >
              Strip / Box
            </button>
            <button
              type="button"
              onClick={() => setScanMode('barcode')}
              className={`min-h-[36px] px-2 rounded-[7px] text-[12px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                scanMode === 'barcode'
                  ? 'bg-[#006763] text-white'
                  : 'text-[#F6FAF9]/75 hover:text-[#F6FAF9]'
              }`}
            >
              Barcode
            </button>
          </div>
          <button
            type="button"
            disabled={scanLoading}
            onClick={onOpenGallery}
            aria-label="Choose strip photo from gallery"
            className="min-h-[44px] px-3 rounded-[10px] bg-[#2C3131] border border-white/10 text-[#F6FAF9] text-[12px] font-semibold flex items-center gap-1.5 hover:bg-[#373D3D] cursor-pointer disabled:opacity-50 shrink-0 whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              photo_library
            </span>
            <span>Photo</span>
          </button>
        </div>

        {/* Centralized Auto-Scan Viewfinder Card */}
        <section className="bg-[#2C3131] rounded-[12px] p-3.5 flex flex-col gap-2.5 border border-white/10">
          {/* Status Row */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  scanLoading
                    ? 'bg-[#F59E0B] animate-pulse'
                    : isCoreComplete
                    ? 'bg-[#15803D]'
                    : 'bg-[#10B981]'
                }`}
                aria-hidden="true"
              />
              <span className="text-[12.5px] font-semibold text-[#F6FAF9] truncate">
                {scanLoading
                  ? 'Reading current side...'
                  : scanMode === 'barcode'
                  ? detectedBarcodeText
                    ? `Matched: ${detectedBarcodeText}`
                    : 'Auto-detecting barcode'
                  : isCoreComplete
                  ? 'All key details fetched!'
                  : missingRotationTarget && sidesScanned > 0
                  ? missingRotationTarget
                  : 'Auto-detecting box & strip'}
              </span>
            </div>

            {scanMode === 'strip' && (
              <span className="bg-[#171D1C]/75 text-[#F6FAF9] font-mono text-[12px] font-semibold px-2.5 py-0.5 rounded-full tabular-nums shrink-0">
                {detectedTotal} / 6
              </span>
            )}
          </div>

          {/* Interactive Viewfinder Window */}
          <div
            onClick={() => {
              if (!capturedUrl && !streamError && videoReady && !scanLoading && scanMode === 'strip') {
                onCaptureNow();
              }
            }}
            className={`relative w-full aspect-[4/3] min-h-[220px] max-h-[300px] rounded-[12px] border border-[#F6FAF9]/15 bg-black overflow-hidden ${
              !capturedUrl && !streamError && videoReady ? 'cursor-pointer' : ''
            }`}
          >
            {capturedUrl ? (
              <div className="relative w-full h-full flex items-center justify-center bg-black p-1.5">
                <img
                  src={capturedUrl}
                  alt="Captured medicine strip"
                  className="max-w-full max-h-full object-contain rounded-[6px]"
                />
                {!scanLoading && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute bottom-2 inset-x-2 flex items-center justify-center gap-1.5"
                  >
                    <div className="flex items-center gap-1 px-2 py-1 rounded-[10px] bg-[#171D1C]/90 border border-white/20">
                      <button
                        type="button"
                        onClick={() => onRotatePhoto(-90)}
                        className="min-h-[34px] px-2.5 rounded-[7px] bg-white/15 hover:bg-white/25 text-white font-mono text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[15px]">
                          rotate_90_degrees_ccw
                        </span>
                        <span>Left</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onRotatePhoto(90)}
                        className="min-h-[34px] px-2.5 rounded-[7px] bg-white/15 hover:bg-white/25 text-white font-mono text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[15px]">
                          rotate_90_degrees_cw
                        </span>
                        <span>Right</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onRotatePhoto(180)}
                        className="min-h-[34px] px-2.5 rounded-[7px] bg-white/15 hover:bg-white/25 text-white font-mono text-[11px] font-semibold cursor-pointer"
                      >
                        180°
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : streamError ? (
              <div className="absolute inset-0 p-4 text-center flex flex-col items-center justify-center gap-2.5 z-10 bg-[#171D1C]">
                <span className="material-symbols-outlined text-[30px] text-[#FEF3C7]">
                  no_photography
                </span>
                <p className="text-[12px] text-[#F6FAF9]/85 leading-snug max-w-xs">{streamError}</p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
                  <button
                    type="button"
                    disabled={scanLoading}
                    onClick={onRetryCamera}
                    className="min-h-[40px] px-3.5 rounded-[10px] bg-[#006763] hover:bg-[#004D4A] text-white text-[12.5px] font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[17px]">videocam</span>
                    <span>Allow Camera</span>
                  </button>
                  <button
                    type="button"
                    disabled={scanLoading}
                    onClick={onOpenNativeCamera}
                    className="min-h-[40px] px-3 rounded-[10px] bg-[#373D3D] hover:bg-[#464D4D] text-[#F6FAF9] border border-white/15 text-[12.5px] font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[17px]">photo_camera</span>
                    <span>Snap Camera</span>
                  </button>
                </div>
              </div>
            ) : (
              <>
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  autoPlay
                  onLoadedMetadata={() => {
                    if (videoRef.current && videoRef.current.videoWidth > 0) onVideoReady();
                  }}
                  onCanPlay={onVideoReady}
                  onPlaying={onVideoReady}
                  className="block absolute inset-0 w-full h-full object-cover"
                />

                {!videoReady && (
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#171D1C]">
                    <span className="material-symbols-outlined text-[28px] text-[#10B981] animate-spin">
                      progress_activity
                    </span>
                    <span className="text-[12px] text-[#F6FAF9]/80">Starting camera...</span>
                  </div>
                )}

                {/* 4 Clean Teal Corner Brackets */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-2.5 left-2.5 w-5 h-5 border-t-[3px] border-l-[3px] border-[#10B981] rounded-tl-[4px]"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-2.5 right-2.5 w-5 h-5 border-t-[3px] border-r-[3px] border-[#10B981] rounded-tr-[4px]"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-2.5 left-2.5 w-5 h-5 border-b-[3px] border-l-[3px] border-[#10B981] rounded-bl-[4px]"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-2.5 right-2.5 w-5 h-5 border-b-[3px] border-r-[3px] border-[#10B981] rounded-br-[4px]"
                />

                {/* Subtle Horizontal Laser Guide */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-8 top-1/2 -translate-y-1/2 h-[1.5px] bg-[#10B981]/50"
                />

                {/* Non-overlapping Flex Top Bar inside Viewfinder */}
                <div className="absolute top-3 inset-x-3 z-20 flex items-center justify-between gap-2 pointer-events-none">
                  <div className="min-w-0 flex-1">
                    {scanLoading ? (
                      <span className="inline-flex max-w-full items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#171D1C]/85 border border-[#10B981]/60 text-[#E6F3F1] text-[11px] font-semibold truncate">
                        <span className="material-symbols-outlined text-[13px] text-[#10B981] animate-spin shrink-0">
                          progress_activity
                        </span>
                        <span className="truncate">Reading...</span>
                      </span>
                    ) : lastScanDeltaNote ? (
                      <span className="inline-flex max-w-full items-center px-2.5 py-1 rounded-full bg-[#14532D]/90 border border-[#86EFAC]/40 text-[#DCFCE7] text-[10.5px] font-semibold truncate">
                        {lastScanDeltaNote}
                      </span>
                    ) : null}
                  </div>

                  {scanMode === 'strip' && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleAutoMode();
                      }}
                      className="pointer-events-auto shrink-0 px-2.5 py-1 rounded-full bg-[#171D1C]/85 border border-white/20 text-[#E6F3F1] font-mono text-[10.5px] font-semibold cursor-pointer whitespace-nowrap"
                    >
                      {autoMode ? 'Auto' : 'Tap Mode'}
                    </button>
                  )}
                </div>

                {/* Clean Bottom Capture Controls */}
                {scanMode === 'strip' && (
                  <div className="absolute bottom-3 inset-x-3 z-20 flex flex-col items-center gap-1.5 pointer-events-none">
                    {autoMode && stability > 0 && !scanLoading && !isCoreComplete && (
                      <div className="w-32 h-1.5 rounded-full bg-black/55 overflow-hidden border border-white/15">
                        <div
                          className="h-full bg-[#10B981] transition-all duration-150"
                          style={{ width: `${(stability / 4) * 100}%` }}
                        />
                      </div>
                    )}
                    <button
                      type="button"
                      disabled={scanLoading || !videoReady}
                      onClick={(e) => {
                        e.stopPropagation();
                        onCaptureNow();
                      }}
                      className="pointer-events-auto px-4 py-1.5 rounded-full bg-[#006763]/95 hover:bg-[#004D4A] border border-white/25 text-white text-[11.5px] font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-md whitespace-nowrap"
                    >
                      <span className="material-symbols-outlined text-[15px]">photo_camera</span>
                      <span>{sidesScanned > 0 ? '+ Scan This Side' : 'Scan Now'}</span>
                    </button>
                  </div>
                )}
              </>
            )}

            {scanLoading && capturedUrl && (
              <div className="absolute inset-0 z-20 bg-[#171D1C]/85 flex flex-col items-center justify-center gap-2.5 text-center px-4">
                <span className="material-symbols-outlined text-[32px] text-[#E6F3F1] animate-spin">
                  progress_activity
                </span>
                <p className="text-[13.5px] font-semibold text-[#F6FAF9]">
                  Reading Name, Company, Batch, Exp &amp; MRP...
                </p>
              </div>
            )}

            <canvas ref={canvasRef} className="hidden" />
          </div>

          {/* Steady Hold / Rotation Caption */}
          <p className="text-[11.5px] text-[#F6FAF9]/80 text-center leading-snug">
            {scanLoading && capturedUrl
              ? 'Extracting printed strip text...'
              : capturedUrl && scanCompleted
              ? 'Verify checklist below — rotate photo if needed or tap Review & Save'
              : capturedUrl
              ? 'Tap Detect Strip below or rotate photo if sideways'
              : scanMode === 'barcode'
              ? 'Hold barcode steady inside the teal corners'
              : liveHint || 'Hold front for Name & Company, then turn box for Batch, Expiry & MRP'}
          </p>
        </section>

        {photoError && (
          <div className="px-3.5 py-2.5 rounded-[10px] bg-[#FFDAD6] text-[#93000A] text-[12px] font-semibold flex items-center gap-2">
            <span className="material-symbols-outlined text-[17px] shrink-0">warning</span>
            <span>{photoError}</span>
          </div>
        )}

        {/* Mode-Specific Lower Panel */}
        {scanMode === 'strip' ? (
          <>
            {/* Structured "Medicine Strip Checklist" Card */}
            <section className="bg-white text-[#171D1C] rounded-[12px] border border-[#BCC9C7] p-3.5 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2 pb-0.5">
                <h2 className="font-['Ubuntu',sans-serif] text-[14.5px] font-bold text-[#171D1C]">
                  Medicine Strip Checklist
                </h2>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap ${
                    isCoreComplete
                      ? 'bg-[#DCFCE7] text-[#14532D]'
                      : sidesScanned > 0
                      ? 'bg-[#FEF3C7] text-[#78350F]'
                      : 'bg-[#E6F3F1] text-[#003734]'
                  }`}
                >
                  {isCoreComplete
                    ? 'Complete'
                    : sidesScanned > 0
                    ? `${detectedTotal}/6 Fetched`
                    : 'Live Ready'}
                </span>
              </div>

              <div className="divide-y divide-[#EAEFED]">
                {checklistRows.map((row) => {
                  const isDetected = Boolean(row.value);
                  const showTurnPrompt =
                    !isDetected &&
                    !scanLoading &&
                    sidesScanned > 0 &&
                    !capturedUrl &&
                    !streamError;
                  return (
                    <div
                      key={row.id}
                      className="py-2 first:pt-0.5 last:pb-0.5 flex items-center justify-between gap-2.5"
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <span
                          className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                            isDetected
                              ? 'bg-[#15803D] text-white'
                              : 'bg-[#EAEFED] text-[#6D7A78]'
                          }`}
                        >
                          <span
                            className="material-symbols-outlined text-[14px]"
                            aria-hidden="true"
                          >
                            {isDetected ? 'check' : 'hourglass_top'}
                          </span>
                        </span>

                        <div className="min-w-0 flex-1">
                          <div className="text-[12.5px] font-semibold text-[#171D1C] leading-tight">
                            {row.label}
                          </div>
                          <div
                            className={`text-[11.5px] font-mono tabular-nums truncate mt-0.5 ${
                              isDetected ? 'text-[#15803D] font-semibold' : 'text-[#6D7A78]'
                            }`}
                          >
                            {isDetected
                              ? row.value
                              : showTurnPrompt
                              ? 'Rotate box / strip to fetch...'
                              : scanLoading
                              ? 'Reading camera...'
                              : 'Point camera at medicine...'}
                          </div>
                        </div>
                      </div>

                      <span
                        className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold shrink-0 whitespace-nowrap ${
                          isDetected
                            ? 'bg-[#DCFCE7] text-[#14532D]'
                            : 'bg-[#EAEFED] text-[#3D4948]'
                        }`}
                      >
                        {isDetected ? 'Detected' : 'Pending'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Bottom Dual Actions */}
            <div className="grid grid-cols-2 gap-3 pt-0.5 shrink-0">
              <button
                type="button"
                disabled={scanLoading && Boolean(capturedUrl)}
                onClick={onRescan}
                className="min-h-[46px] rounded-[12px] bg-[#2C3131] hover:bg-[#3A4040] border border-white/15 text-[#F6FAF9] text-[13.5px] font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition-colors"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  refresh
                </span>
                <span>Re-scan</span>
              </button>

              <button
                type="button"
                disabled={!hasReadyDraft && (scanLoading || (!capturedUrl && !videoReady))}
                onClick={() => {
                  if (hasReadyDraft) {
                    onReviewStrip();
                  } else if (capturedUrl) {
                    void onDetectCaptured();
                  } else {
                    void onCaptureNow();
                  }
                }}
                className="min-h-[46px] rounded-[12px] bg-[#006763] hover:bg-[#004D4A] text-white text-[13.5px] font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45 transition-colors"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  {hasReadyDraft
                    ? 'check_circle'
                    : capturedUrl
                    ? 'document_scanner'
                    : 'photo_camera'}
                </span>
                <span>
                  {hasReadyDraft
                    ? 'Review & Save'
                    : capturedUrl
                    ? 'Detect Strip'
                    : 'Scan Side'}
                </span>
              </button>
            </div>
          </>
        ) : (
          /* Barcode Mode Bottom Dock */
          <div className="flex items-center justify-between gap-4 px-2 py-2 mt-auto shrink-0">
            <button
              type="button"
              disabled={scanLoading}
              onClick={onOpenGallery}
              aria-label="Upload from gallery"
              className="flex flex-col items-center gap-1 min-w-[64px] text-[#F6FAF9]/85 cursor-pointer disabled:opacity-50"
            >
              <span className="w-12 h-12 rounded-full bg-[#2C3131] border border-white/15 flex items-center justify-center">
                <span className="material-symbols-outlined text-[22px]">photo_library</span>
              </span>
              <span className="text-[11px] font-medium">Gallery</span>
            </button>

            <button
              type="button"
              disabled={scanLoading || (!capturedUrl && !videoReady)}
              onClick={() => {
                if (capturedUrl) void onDetectCaptured();
                else void onCaptureNow();
              }}
              aria-label="Capture photo"
              className="w-[74px] h-[74px] rounded-full border-4 border-[#F6FAF9] p-1 flex items-center justify-center cursor-pointer disabled:opacity-45 active:scale-95 transition-transform"
            >
              <span className="w-full h-full rounded-full bg-[#006763] flex items-center justify-center">
                <span className="material-symbols-outlined text-[28px] text-white">
                  photo_camera
                </span>
              </span>
            </button>

            <button
              type="button"
              disabled={scanLoading}
              onClick={hasReadyDraft ? onReviewStrip : onManualAdd}
              aria-label="Manual entry or review"
              className="flex flex-col items-center gap-1 min-w-[64px] text-[#F6FAF9]/85 cursor-pointer disabled:opacity-50"
            >
              <span className="w-12 h-12 rounded-full bg-[#2C3131] border border-white/15 flex items-center justify-center">
                <span className="material-symbols-outlined text-[22px]">fact_check</span>
              </span>
              <span className="text-[11px] font-medium">
                {hasReadyDraft ? 'Review' : 'Manual'}
              </span>
            </button>
          </div>
        )}
      </main>
    </div>
  );
};

interface MobileScannedReviewScreenProps {
  draft: MobileScannedReviewDraft;
  medicines: Medicine[];
  distributorSuggestions: DistributorSuggestion[];
  scanLoading: boolean;
  onChangeDraft: (next: MobileScannedReviewDraft) => void;
  onRotateRedetect: () => void;
  onRescan: () => void;
  onSubmit: (finalDraft: MobileScannedReviewDraft) => void;
}

export const MobileScannedReviewScreen: React.FC<MobileScannedReviewScreenProps> = ({
  draft,
  medicines,
  distributorSuggestions,
  scanLoading,
  onChangeDraft,
  onRotateRedetect,
  onRescan,
  onSubmit,
}) => {
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [fetchingMeta, setFetchingMeta] = useState(false);
  const latestDraftRef = React.useRef(draft);
  latestDraftRef.current = draft;

  // Silent auto-fill Company & Salt if user edits scanned Medicine Name and they are blank
  useEffect(() => {
    const clean = draft.medicineName.trim();
    if (clean.length < 3 || draft.salt.trim().length > 2) return undefined;
    const timer = window.setTimeout(async () => {
      setFetchingMeta(true);
      try {
        const res = await lookupMedicineMasterApi({
          medicineName: clean,
          manufacturer: latestDraftRef.current.manufacturer.trim() || undefined,
        });
        const live = latestDraftRef.current;
        if (live.medicineName.trim() !== clean) return;
        if (res.salt && !isMissingOrPlaceholderSalt(clean, res.salt)) {
          onChangeDraft({
            ...live,
            salt: live.salt.trim() || res.salt,
            manufacturer:
              live.manufacturer.trim() ||
              (res.manufacturer && res.manufacturer !== 'Generic' ? res.manufacturer : ''),
            gstPct: res.gstPct ?? live.gstPct,
          });
        }
      } catch {
        // silent fallback
      } finally {
        setFetchingMeta(false);
      }
    }, 450);
    return () => window.clearTimeout(timer);
  }, [draft.medicineName]);

  const handleMrpUpdate = (val: string) => {
    if (val !== '' && !/^\d*\.?\d*$/.test(val)) return;
    const num = parseFloat(val);
    const shouldSyncRetail = !draft.retailRate.trim() || draft.retailRate === draft.mrp;
    const autoPtr =
      Number.isFinite(num) && num > 0
        ? computeMobilePtrFromMrp(num, draft.gstPct, 'excl', 20)
        : 0;
    onChangeDraft({
      ...draft,
      mrp: val,
      retailRate: shouldSyncRetail ? val : draft.retailRate,
      purchaseRate: autoPtr > 0 ? String(autoPtr) : draft.purchaseRate,
      wholesaleRate:
        !draft.wholesaleRate.trim() && autoPtr > 0
          ? String(round2(autoPtr * 1.1))
          : draft.wholesaleRate,
    });
  };

  const handleBatchUpdate = (val: string) => {
    const gs1 = parseGs1PharmaBarcode(val);
    if (gs1?.batchNo) {
      onChangeDraft({
        ...draft,
        batchNo: gs1.batchNo,
        expiry: gs1.expiryMmYy || draft.expiry,
      });
      return;
    }
    onChangeDraft({ ...draft, batchNo: val.toUpperCase() });
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!draft.medicineName.trim()) {
      setErrorMsg('Please verify Medicine Name before saving.');
      return;
    }
    if (!draft.batchNo.trim()) {
      setErrorMsg('Please enter or verify Batch No.');
      return;
    }
    const mrpVal = parseFloat(draft.mrp);
    const retailVal = parseFloat(draft.retailRate);
    if (!(Number.isFinite(retailVal) && retailVal > 0) && !(Number.isFinite(mrpVal) && mrpVal > 0)) {
      setErrorMsg('Please enter Retail Price or MRP.');
      return;
    }
    onSubmit(draft);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Review Scanned Item"
      className="fixed inset-0 z-50 bg-[#F6FAF9] text-[#171D1C] flex flex-col"
    >
      {/* Top Bar */}
      <header className="h-14 bg-white border-b border-[#BCC9C7] px-3 flex items-center justify-between gap-2 shrink-0 pt-safe">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onRescan}
            aria-label="Back to scanner"
            className="min-w-[44px] min-h-[44px] -ml-1 rounded-xl flex items-center justify-center text-[#171D1C] hover:bg-[#F0F5F3] cursor-pointer shrink-0"
          >
            <span className="material-symbols-outlined text-[22px]">arrow_back</span>
          </button>
          <div className="min-w-0">
            <h1 className="font-['Ubuntu',sans-serif] text-[16px] font-bold text-[#171D1C] leading-tight truncate">
              Review Scanned Item
            </h1>
            <p className="font-['Recursive',sans-serif] text-[11.5px] text-[#3D4948] truncate">
              Auto-Filled · {draft.matchedMedicineId ? 'Matched in Stock' : 'New Stock Item'}
            </p>
          </div>
        </div>

        <span className="px-2.5 py-1 rounded bg-[#DCFCE7] text-[#14532D] font-['Recursive',sans-serif] text-[11.5px] font-semibold shrink-0 whitespace-nowrap">
          Captured
        </span>
      </header>

      <form
        id="mobile-scanned-review-form"
        onSubmit={handleFormSubmit}
        className="flex-1 overflow-y-auto px-4 pt-4 pb-28 flex flex-col gap-4 max-w-[480px] w-full mx-auto"
      >
        {/* Strip Snapshot + Rotate Option */}
        {draft.photoUrl && (
          <div className="bg-white border border-[#BCC9C7] rounded-xl p-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <img
                src={draft.photoUrl}
                alt="Scanned strip preview"
                className="w-12 h-12 rounded-lg object-cover border border-[#BCC9C7] shrink-0"
              />
              <div className="min-w-0">
                <p className="text-[12.5px] font-semibold text-[#171D1C] truncate">
                  Scanned Strip Photo
                </p>
                <p className="text-[11px] text-[#3D4948] truncate">
                  {draft.hintText || 'Verify values below before saving'}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={scanLoading}
              onClick={onRotateRedetect}
              className="min-h-[38px] px-2.5 rounded-lg bg-[#F0F5F3] border border-[#BCC9C7] text-[#006763] text-[11.5px] font-semibold flex items-center gap-1 cursor-pointer shrink-0 disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-[15px]">rotate_90_degrees_cw</span>
              <span>Rotate</span>
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="px-3.5 py-2.5 rounded-xl bg-[#FFDAD6] border border-[#BA1A1A]/40 text-[#93000A] text-[12.5px] font-semibold">
            {errorMsg}
          </div>
        )}

        {/* Section 1: Medicine Details */}
        <section className="bg-white border border-[#BCC9C7] rounded-xl p-4 flex flex-col gap-3.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-['Ubuntu',sans-serif] text-[15px] font-bold text-[#171D1C]">
              Medicine Details
            </h2>
            {fetchingMeta && (
              <span className="text-[11.5px] text-[#006763] font-medium">Updating salt...</span>
            )}
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-[#3D4948] mb-1">
              Medicine Name
            </label>
            <input
              type="text"
              required
              value={draft.medicineName}
              onChange={(e) => onChangeDraft({ ...draft, medicineName: e.target.value })}
              className="w-full min-h-[46px] px-3.5 rounded-lg border border-[#BCC9C7] bg-white text-[15px] font-semibold text-[#171D1C] focus:border-[#006763] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-[#3D4948] mb-1">
              Salt Composition
            </label>
            <SaltAutocompleteInput
              value={draft.salt}
              onChange={(val) => onChangeDraft({ ...draft, salt: val })}
              medicines={medicines}
              medicineNameHint={draft.medicineName}
              placeholder="Active generic salt composition"
              ariaLabel="Salt Composition"
              compact
              inputClassName="w-full min-h-[44px] px-3 rounded-lg border border-[#BCC9C7] bg-white text-[14px] font-medium text-[#171D1C] focus:border-[#006763] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-semibold text-[#3D4948] mb-1">
                Company
              </label>
              <input
                type="text"
                value={draft.manufacturer}
                onChange={(e) => onChangeDraft({ ...draft, manufacturer: e.target.value })}
                placeholder="Manufacturer"
                className="w-full min-h-[44px] px-3 rounded-lg border border-[#BCC9C7] bg-white text-[13.5px] font-medium text-[#171D1C] focus:border-[#006763] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-[#3D4948] mb-1">
                Schedule
              </label>
              <select
                value={draft.schedule}
                onChange={(e) =>
                  onChangeDraft({ ...draft, schedule: e.target.value as ScheduleType })
                }
                className="w-full min-h-[44px] px-2.5 rounded-lg border border-[#BCC9C7] bg-white text-[13.5px] font-semibold text-[#171D1C] focus:border-[#006763] focus:outline-none"
              >
                {SCHEDULE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </section>

        {/* Section 2: Batch & Dates */}
        <section className="bg-white border border-[#BCC9C7] rounded-xl p-4 flex flex-col gap-3.5">
          <h2 className="font-['Ubuntu',sans-serif] text-[15px] font-bold text-[#171D1C]">
            Batch &amp; Dates
          </h2>

          <div>
            <label className="block text-[12px] font-semibold text-[#3D4948] mb-1">
              Batch No.
            </label>
            <input
              type="text"
              required
              value={draft.batchNo}
              onChange={(e) => handleBatchUpdate(e.target.value)}
              placeholder="e.g. DL650K"
              className="w-full min-h-[44px] px-3 rounded-lg border border-[#BCC9C7] bg-white font-mono text-[14px] font-semibold text-[#171D1C] focus:border-[#006763] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-semibold text-[#3D4948] mb-1">
                Expiry (MM/YY)
              </label>
              <input
                type="text"
                required
                inputMode="numeric"
                maxLength={5}
                value={draft.expiry}
                onChange={(e) =>
                  onChangeDraft({
                    ...draft,
                    expiry: formatExpiryInput(e.target.value, draft.expiry),
                  })
                }
                placeholder="MM/YY"
                className="w-full min-h-[44px] px-3 rounded-lg border border-[#BCC9C7] bg-white font-mono text-[14px] font-semibold text-[#171D1C] tabular-nums focus:border-[#006763] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-[#3D4948] mb-1">
                Mfg. Date (MM/YY)
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={5}
                value={draft.mfgDate}
                onChange={(e) =>
                  onChangeDraft({
                    ...draft,
                    mfgDate: formatExpiryInput(e.target.value, draft.mfgDate),
                  })
                }
                placeholder="Optional"
                className="w-full min-h-[44px] px-3 rounded-lg border border-[#BCC9C7] bg-white font-mono text-[14px] text-[#171D1C] tabular-nums focus:border-[#006763] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block text-[11.5px] font-semibold text-[#3D4948] mb-1">
                Pack ({draft.packUnit || 'Tab'})
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={draft.packSize}
                onChange={(e) => {
                  if (e.target.value === '' || /^\d*$/.test(e.target.value)) {
                    onChangeDraft({ ...draft, packSize: e.target.value });
                  }
                }}
                className="w-full min-h-[44px] px-2.5 rounded-lg border border-[#BCC9C7] bg-white font-mono text-[14px] text-center font-semibold tabular-nums focus:border-[#006763] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11.5px] font-semibold text-[#006763] mb-1">
                Qty (Strips)
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={draft.qtyStrips}
                onChange={(e) => {
                  if (e.target.value === '' || /^\d*$/.test(e.target.value)) {
                    onChangeDraft({ ...draft, qtyStrips: e.target.value });
                  }
                }}
                className="w-full min-h-[44px] px-2.5 rounded-lg border border-[#006763] bg-white font-mono text-[14px] text-center font-bold text-[#003734] tabular-nums focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11.5px] font-semibold text-[#3D4948] mb-1">
                Loose ({draft.packUnit || 'Tab'})
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={draft.looseUnits}
                onChange={(e) => {
                  if (e.target.value === '' || /^\d*$/.test(e.target.value)) {
                    onChangeDraft({ ...draft, looseUnits: e.target.value });
                  }
                }}
                className="w-full min-h-[44px] px-2.5 rounded-lg border border-[#BCC9C7] bg-white font-mono text-[14px] text-center tabular-nums focus:border-[#006763] focus:outline-none"
              />
            </div>
          </div>
        </section>

        {/* Section 3: Pricing & GST */}
        <section className="bg-white border border-[#BCC9C7] rounded-xl p-4 flex flex-col gap-3.5">
          <h2 className="font-['Ubuntu',sans-serif] text-[15px] font-bold text-[#171D1C]">
            Pricing &amp; GST
          </h2>

          <div>
            <label className="block text-[12px] font-semibold text-[#006763] mb-1">
              Retail Price (₹)
            </label>
            <input
              type="text"
              inputMode="decimal"
              value={draft.retailRate}
              onChange={(e) => {
                if (e.target.value === '' || /^\d*\.?\d*$/.test(e.target.value)) {
                  onChangeDraft({ ...draft, retailRate: e.target.value });
                }
              }}
              placeholder="0.00"
              className="w-full min-h-[48px] px-3.5 rounded-lg border-2 border-[#006763] bg-[#E6F3F1]/50 font-mono text-[17px] font-bold text-[#003734] tabular-nums focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-semibold text-[#37608F] mb-1">
                Wholesale Price (₹)
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={draft.wholesaleRate}
                onChange={(e) => {
                  if (e.target.value === '' || /^\d*\.?\d*$/.test(e.target.value)) {
                    onChangeDraft({ ...draft, wholesaleRate: e.target.value });
                  }
                }}
                placeholder="Auto"
                className="w-full min-h-[44px] px-3 rounded-lg border border-[#BCC9C7] bg-white font-mono text-[14.5px] font-semibold text-[#37608F] tabular-nums focus:border-[#006763] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-[#3D4948] mb-1">
                MRP (₹)
              </label>
              <input
                type="text"
                required
                inputMode="decimal"
                value={draft.mrp}
                onChange={(e) => handleMrpUpdate(e.target.value)}
                placeholder="0.00"
                className="w-full min-h-[44px] px-3 rounded-lg border border-[#BCC9C7] bg-white font-mono text-[14.5px] font-semibold text-[#171D1C] tabular-nums focus:border-[#006763] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-[#3D4948] mb-1.5">
              GST Slab
            </label>
            <div className="grid grid-cols-4 gap-2">
              {GST_OPTIONS.map((slab) => {
                const active = draft.gstPct === slab;
                return (
                  <button
                    key={slab}
                    type="button"
                    onClick={() => onChangeDraft({ ...draft, gstPct: slab })}
                    className={`min-h-[42px] rounded-lg font-mono text-[13px] font-semibold tabular-nums cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#006763] text-white'
                        : 'bg-[#F0F5F3] text-[#3D4948] border border-[#BCC9C7]'
                    }`}
                  >
                    {slab}%
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[#EAEFED]">
            <div>
              <label className="block text-[11.5px] font-semibold text-[#3D4948] mb-1">
                Purchase Rate / PTR (₹)
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={draft.purchaseRate}
                onChange={(e) => {
                  if (e.target.value === '' || /^\d*\.?\d*$/.test(e.target.value)) {
                    onChangeDraft({ ...draft, purchaseRate: e.target.value });
                  }
                }}
                placeholder={
                  parseFloat(draft.mrp) > 0
                    ? `~${formatINR(computeMobilePtrFromMrp(parseFloat(draft.mrp), draft.gstPct, 'excl', 20), false)}`
                    : 'Auto'
                }
                className="w-full min-h-[42px] px-3 rounded-lg border border-[#BCC9C7] bg-[#F0F5F3] font-mono text-[13.5px] text-[#171D1C] tabular-nums focus:border-[#006763] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11.5px] font-semibold text-[#3D4948] mb-1">
                Supplier
              </label>
              <DistributorAutocomplete
                value={draft.supplierName}
                onChange={(val) => onChangeDraft({ ...draft, supplierName: val })}
                distributors={distributorSuggestions}
                placeholder="Distributor"
                inputClassName="w-full min-h-[42px] px-3 rounded-lg border border-[#BCC9C7] bg-[#F0F5F3] text-[13px] font-medium"
                ariaLabel="Supplier"
              />
            </div>
          </div>
        </section>
      </form>

      {/* Fixed Bottom Action Bar */}
      <footer className="fixed bottom-0 inset-x-0 z-50 bg-white border-t border-[#BCC9C7] px-4 py-3 pb-safe">
        <div className="max-w-[480px] mx-auto grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={onRescan}
            className="min-h-[46px] rounded-xl bg-[#F0F5F3] text-[#171D1C] font-['Recursive',sans-serif] text-[14px] font-semibold hover:bg-[#EAEFED] cursor-pointer"
          >
            Rescan
          </button>
          <button
            type="submit"
            form="mobile-scanned-review-form"
            className="min-h-[46px] rounded-xl bg-[#006763] text-white font-['Recursive',sans-serif] text-[14px] font-semibold hover:bg-[#003734] cursor-pointer"
          >
            Submit to Inventory
          </button>
        </div>
      </footer>
    </div>
  );
};
