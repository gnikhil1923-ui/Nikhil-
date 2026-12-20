import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Customer, ShiftBillEntry, StockistPayable } from '../types/pharmacy';
import { formatINR, round2 } from '../utils/billing';
import {
  INDIAN_GST_STATES,
  MargAccountGroup,
  MargLedgerProfile,
  createDefaultLedgerProfile,
  getLedgerProfile,
} from '../utils/ledgerProfiles';

interface CreateLedgerModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultGroup?: MargAccountGroup;
  editCustomerId?: string | null;
  editSupplierName?: string | null;
  customers: Customer[];
  stockists: StockistPayable[];
  sales: ShiftBillEntry[];
  onSaveLedger: (profile: MargLedgerProfile, isExistingEdit: boolean) => void;
  isMobileApp?: boolean;
}

const ORDERED_FIELD_IDS = [
  'ledgerName',
  'station',
  'accountGroup',
  'balancingMethod',
  'openingBalance',
  'openingDrCr',
  'creditLimit',
  'mailTo',
  'address1',
  'address2',
  'address3',
  'pinCode',
  'email',
  'website',
  'contactPerson',
  'designation',
  'phoneOffice',
  'mobile',
  'phoneRes',
  'faxNo',
  'freezeUpto',
  'narcoBilling',
  'dlNo',
  'dlExp',
  'gstHeading',
  'gstin',
  'gstDate',
  'foodLicenseNo',
  'foodLicenseExp',
  'panNo',
  'billExportOn',
  'eCode',
  'mr',
  'delMan',
  'area',
  'route',
  'ledgerCategory',
  'color',
  'state',
  'country',
  'ledgerType',
  'hide',
] as const;

export const CreateLedgerModal: React.FC<CreateLedgerModalProps> = ({
  isOpen,
  onClose,
  defaultGroup = 'SUNDRY DEBTORS',
  editCustomerId = null,
  editSupplierName = null,
  customers,
  stockists,
  sales,
  onSaveLedger,
  isMobileApp = false,
}) => {
  const [form, setForm] = useState<MargLedgerProfile>(() =>
    createDefaultLedgerProfile({ accountGroup: defaultGroup })
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [nowClock, setNowClock] = useState(() => new Date());

  const fieldRefs = useRef<Map<string, HTMLElement>>(new Map());

  const registerField = useCallback(
    (id: string) => (el: HTMLElement | null) => {
      if (el) fieldRefs.current.set(id, el);
      else fieldRefs.current.delete(id);
    },
    []
  );

  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setInterval(() => setNowClock(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, [isOpen]);

  const buildProfileForCustomer = useCallback((cust: Customer): MargLedgerProfile => {
    const saved = getLedgerProfile(cust.id);
    if (saved) {
      return {
        ...saved,
        ledgerName: saved.ledgerName || cust.name,
        mobile: saved.mobile || (cust.phone !== '00000-00000' ? cust.phone : ''),
        creditLimit: saved.creditLimit || cust.creditLimit,
        openingBalance: cust.khataBalance,
      };
    }
    return createDefaultLedgerProfile({
      id: cust.id,
      accountGroup: 'SUNDRY DEBTORS',
      ledgerName: cust.name,
      mailTo: cust.name,
      mobile: cust.phone !== '00000-00000' ? cust.phone : '',
      openingBalance: cust.khataBalance,
      openingDrCr: 'Dr',
      creditLimit: cust.creditLimit,
      ledgerCategory: 'RETAIL',
    });
  }, []);

  const buildProfileForSupplier = useCallback(
    (supName: string): MargLedgerProfile => {
      const stkId = `stk-key:${supName.trim().toLowerCase()}`;
      const saved = getLedgerProfile(stkId);
      const matchingBills = stockists.filter(
        (s) => s.supplierName.trim().toLowerCase() === supName.trim().toLowerCase()
      );
      const gst = matchingBills.find((s) => s.gstin && s.gstin !== 'UNREGISTERED')?.gstin ?? '';
      const dueBal = round2(
        matchingBills.reduce((sum, s) => sum + Math.max(0, s.amount - s.paidAmount), 0)
      );
      if (saved) {
        return {
          ...saved,
          ledgerName: saved.ledgerName || supName,
          gstin: saved.gstin || gst,
          openingBalance: dueBal,
        };
      }
      return createDefaultLedgerProfile({
        id: stkId,
        accountGroup: 'SUNDRY CREDITORS',
        ledgerName: supName,
        mailTo: supName,
        gstin: gst,
        openingBalance: dueBal,
        openingDrCr: 'Cr',
        creditLimit: 0,
        ledgerCategory: 'STOCKIST',
      });
    },
    [stockists]
  );

  // Initialize form on open
  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    if (editCustomerId) {
      const found = customers.find((c) => c.id === editCustomerId);
      if (found) {
        setEditingId(found.id);
        setForm(buildProfileForCustomer(found));
      } else {
        setEditingId(null);
        setForm(createDefaultLedgerProfile({ accountGroup: defaultGroup }));
      }
    } else if (editSupplierName) {
      const stkId = `stk-key:${editSupplierName.trim().toLowerCase()}`;
      setEditingId(stkId);
      setForm(buildProfileForSupplier(editSupplierName));
    } else {
      setEditingId(null);
      setForm(createDefaultLedgerProfile({ accountGroup: defaultGroup }));
    }

    const raf = window.requestAnimationFrame(() => {
      const el = fieldRefs.current.get('ledgerName');
      el?.focus();
      if (el instanceof HTMLInputElement) el.select();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [
    isOpen,
    defaultGroup,
    editCustomerId,
    editSupplierName,
    customers,
    buildProfileForCustomer,
    buildProfileForSupplier,
  ]);

  const uniqueSuppliers = useMemo(() => {
    const map = new Map<string, { name: string; gstin: string; due: number; billCount: number }>();
    for (const s of stockists) {
      const key = s.supplierName.trim().toLowerCase();
      if (!key) continue;
      const prev = map.get(key) ?? {
        name: s.supplierName.trim(),
        gstin: '',
        due: 0,
        billCount: 0,
      };
      if (!prev.gstin && s.gstin && s.gstin !== 'UNREGISTERED') {
        prev.gstin = s.gstin;
      }
      prev.due = round2(prev.due + Math.max(0, s.amount - s.paidAmount));
      if (s.invoiceNo && s.invoiceNo !== 'LEDGER-MASTER') {
        prev.billCount += 1;
      }
      map.set(key, prev);
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [stockists]);

  const handleFieldEnter = useCallback((currentId: string, e: React.KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const idx = ORDERED_FIELD_IDS.indexOf(
      currentId as (typeof ORDERED_FIELD_IDS)[number]
    );
    if (idx >= 0 && idx + 1 < ORDERED_FIELD_IDS.length) {
      const nextId = ORDERED_FIELD_IDS[idx + 1];
      const nextEl = fieldRefs.current.get(nextId);
      if (nextEl) {
        nextEl.focus();
        if (nextEl instanceof HTMLInputElement) nextEl.select();
      }
    }
  }, []);

  const handleSave = useCallback(() => {
    const trimmedName = form.ledgerName.trim();
    if (!trimmedName) {
      setErrorMsg('Ledger Name zaroori hai.');
      fieldRefs.current.get('ledgerName')?.focus();
      return;
    }

    const finalId =
      editingId ??
      (form.accountGroup === 'SUNDRY DEBTORS'
        ? `cust-${Date.now()}`
        : `stk-key:${trimmedName.toLowerCase()}`);

    const payload: MargLedgerProfile = {
      ...form,
      id: finalId,
      ledgerName: trimmedName,
      mailTo: form.mailTo.trim() || trimmedName,
      gstin: form.gstin.trim().toUpperCase(),
      panNo: form.panNo.trim().toUpperCase(),
      updatedAt: new Date().toISOString(),
    };

    onSaveLedger(payload, Boolean(editingId));
    onClose();
  }, [form, editingId, onSaveLedger, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (
        e.key === 'F10' ||
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's')
      ) {
        e.preventDefault();
        e.stopPropagation();
        handleSave();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onClose, handleSave]);

  // Live Status Panel metrics (reflects selected existing Customer/Supplier OR new draft)
  const statusMetrics = useMemo(() => {
    if (form.accountGroup === 'SUNDRY DEBTORS') {
      const cust = editingId ? customers.find((c) => c.id === editingId) : undefined;
      const custSales = cust
        ? sales.filter((s) => s.customerId === cust.id)
        : [];
      const totalAmt = round2(custSales.reduce((sum, s) => sum + s.netRevenue, 0));
      const billCount = custSales.length;
      const avgSale = billCount > 0 ? round2(totalAmt / billCount) : 0;
      const lastSaleBill = custSales[0];
      const lastReceiptTx = cust?.transactions.find((t) => t.type === 'payment');

      return {
        title: 'CUSTOMER STATUS',
        limit: cust ? cust.creditLimit : form.creditLimit,
        opening: form.openingBalance,
        balance: cust ? cust.khataBalance : form.openingBalance,
        bills: billCount,
        days: cust ? 30 : 0,
        avgLabel: 'Average Sale :',
        avgVal: avgSale,
        lastPrimaryLabel: 'Last Sale    :',
        lastPrimaryVal: lastSaleBill ? lastSaleBill.netRevenue : 0,
        lastPrimaryDate: lastSaleBill ? lastSaleBill.dateKey : '-',
        lastSecondaryLabel: 'Last Receipt :',
        lastSecondaryVal: lastReceiptTx ? lastReceiptTx.amount : 0,
        lastSecondaryDate: lastReceiptTx ? lastReceiptTx.date : '-',
      };
    }

    // SUNDRY CREDITORS
    const matchedBills = editingId
      ? stockists.filter(
          (s) => `stk-key:${s.supplierName.trim().toLowerCase()}` === editingId
        )
      : [];
    const realBills = matchedBills.filter((s) => s.invoiceNo !== 'LEDGER-MASTER');
    const totalPurchased = round2(realBills.reduce((sum, s) => sum + s.amount, 0));
    const totalPaid = round2(realBills.reduce((sum, s) => sum + s.paidAmount, 0));
    const totalDue = round2(
      matchedBills.reduce((sum, s) => sum + Math.max(0, s.amount - s.paidAmount), 0)
    );
    const avgBill = realBills.length > 0 ? round2(totalPurchased / realBills.length) : 0;
    const latestBill = realBills[0];

    return {
      title: 'SUPPLIER STATUS',
      limit: form.creditLimit,
      opening: form.openingBalance,
      balance: matchedBills.length > 0 ? totalDue : form.openingBalance,
      bills: realBills.length,
      days: realBills.length > 0 ? 30 : 0,
      avgLabel: 'Avg Purchase :',
      avgVal: avgBill,
      lastPrimaryLabel: 'Last Bill    :',
      lastPrimaryVal: latestBill ? latestBill.amount : 0,
      lastPrimaryDate: latestBill ? latestBill.invoiceDate : '-',
      lastSecondaryLabel: 'Total Paid   :',
      lastSecondaryVal: totalPaid,
      lastSecondaryDate: latestBill ? latestBill.dueDate : '-',
    };
  }, [form, editingId, customers, stockists, sales]);

  if (!isOpen) return null;

  const clockStr = nowClock.toLocaleTimeString('en-GB', { hour12: false });

  const inputCls =
    'h-6 px-1.5 bg-white/90 border border-[#8fb2c9] text-[#0b2e4e] font-mono text-[12px] font-semibold focus:bg-[#264143] focus:text-white focus:border-[#1d6fd6] focus:outline-none transition-colors';
  const selectCls =
    'h-6 px-1 bg-white border border-[#8fb2c9] text-[#0b2e4e] font-mono text-[11.5px] font-semibold focus:border-[#1d6fd6] focus:outline-none';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-[1px] p-1 sm:p-3 overflow-y-auto">
      <div className="w-full max-w-[1260px] border-2 border-[#294d50] bg-[#dfeef7] shadow-2xl flex flex-col max-h-[95vh]">
        {/* TOP MARG HEADER STRIP */}
        <div className="bg-[#294d50] text-white px-3 py-1.5 flex items-center justify-between gap-3 font-mono shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="text-[13px] font-bold tracking-wider uppercase whitespace-nowrap">
              {editingId ? 'MODIFY LEDGER' : 'CREATE LEDGER'}
            </span>
            <span className="hidden sm:inline text-[11px] text-teal-100/80 truncate">
              {form.accountGroup}
            </span>
            {editingId && (
              <button
                type="button"
                onClick={() => {
                  setEditingId(null);
                  setForm(createDefaultLedgerProfile({ accountGroup: form.accountGroup }));
                  window.requestAnimationFrame(() => fieldRefs.current.get('ledgerName')?.focus());
                }}
                className="px-2 py-0.5 rounded bg-emerald-500 hover:bg-emerald-600 text-white text-[10.5px] font-bold cursor-pointer whitespace-nowrap"
              >
                + New Blank
              </button>
            )}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="text-[11.5px] tabular-nums hidden sm:inline">{clockStr}</span>
            <span className="hidden lg:inline-flex items-center gap-1 text-[11.5px] font-bold text-emerald-300">
              <span>✓</span>
              <span>{statusMetrics.title}</span>
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Create Ledger"
              className="w-7 h-7 rounded hover:bg-white/15 flex items-center justify-center cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]">close</span>
            </button>
          </div>
        </div>

        {/* BODY: LEFT MARG LEDGER FORM + RIGHT STATUS PANEL */}
        <div className="flex-1 min-h-0 overflow-y-auto grid grid-cols-1 lg:grid-cols-12">
          {/* LEFT: MARG CREATE LEDGER FORM (8 cols) */}
          <div className="lg:col-span-8 bg-[#dfeef7] p-3 sm:p-4 lg:border-r-2 border-[#4d6e73] font-mono text-[12px] text-[#0b2e4e]">
            {errorMsg && (
              <div className="mb-2.5 px-2.5 py-1.5 bg-red-100 border border-red-400 text-red-800 text-[11.5px] font-bold">
                {errorMsg}
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              {/* Ledger Name */}
              <div className="grid grid-cols-1 sm:grid-cols-[155px_1fr] items-center gap-1 sm:gap-2">
                <label htmlFor="ml-ledgerName" className="font-bold">
                  Ledger Name <span className="hidden sm:inline float-right">:</span>
                </label>
                <input
                  id="ml-ledgerName"
                  ref={registerField('ledgerName')}
                  type="text"
                  value={form.ledgerName}
                  onKeyDown={(e) => handleFieldEnter('ledgerName', e)}
                  onChange={(e) => {
                    const val = e.target.value;
                    setForm((prev) => ({
                      ...prev,
                      ledgerName: val,
                      mailTo: prev.mailTo === prev.ledgerName || !prev.mailTo ? val : prev.mailTo,
                    }));
                    setErrorMsg(null);
                  }}
                  placeholder="e.g. Sharma Medical Hall / Verma Medicos"
                  className="h-7 px-2 bg-[#264143] text-white placeholder:text-teal-200/60 border border-[#193032] font-mono text-[13px] font-bold focus:outline-none focus:ring-1 focus:ring-[#1d6fd6]"
                />
              </div>

              {/* Station */}
              <div className="grid grid-cols-1 sm:grid-cols-[155px_1fr] items-center gap-1 sm:gap-2">
                <label htmlFor="ml-station" className="font-bold">
                  Station <span className="hidden sm:inline float-right">:</span>
                </label>
                <input
                  id="ml-station"
                  ref={registerField('station')}
                  type="text"
                  value={form.station}
                  onKeyDown={(e) => handleFieldEnter('station', e)}
                  onChange={(e) => setForm((p) => ({ ...p, station: e.target.value }))}
                  placeholder="City / Town (e.g. Deoria, Delhi)"
                  className={`${inputCls} max-w-[260px]`}
                />
              </div>

              {/* Account Group */}
              <div className="grid grid-cols-1 sm:grid-cols-[155px_1fr] items-center gap-1 sm:gap-2">
                <label htmlFor="ml-accountGroup" className="font-bold">
                  Account Group <span className="hidden sm:inline float-right">:</span>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    id="ml-accountGroup"
                    ref={registerField('accountGroup')}
                    value={form.accountGroup}
                    disabled={Boolean(editingId)}
                    onKeyDown={(e) => handleFieldEnter('accountGroup', e)}
                    onChange={(e) => {
                      const grp = e.target.value as MargAccountGroup;
                      setForm((p) => ({
                        ...p,
                        accountGroup: grp,
                        openingDrCr: grp === 'SUNDRY CREDITORS' ? 'Cr' : 'Dr',
                        ledgerCategory: grp === 'SUNDRY CREDITORS' ? 'STOCKIST' : 'RETAIL',
                      }));
                    }}
                    className={`${selectCls} font-bold`}
                  >
                    <option value="SUNDRY DEBTORS">SUNDRY DEBTORS (Customer / Party)</option>
                    <option value="SUNDRY CREDITORS">SUNDRY CREDITORS (Supplier / Stockist)</option>
                  </select>
                </div>
              </div>

              {/* Balancing method + Opening + Dr/Cr + Credit Limit */}
              <div className="grid grid-cols-1 sm:grid-cols-[155px_1fr] items-center gap-1 sm:gap-2">
                <label htmlFor="ml-balancingMethod" className="font-bold">
                  Balancing method <span className="hidden sm:inline float-right">:</span>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    id="ml-balancingMethod"
                    ref={registerField('balancingMethod')}
                    value={form.balancingMethod}
                    onKeyDown={(e) => handleFieldEnter('balancingMethod', e)}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        balancingMethod: e.target.value as 'Bill by Bill' | 'On Account',
                      }))
                    }
                    className={selectCls}
                  >
                    <option value="Bill by Bill">Bill by Bill</option>
                    <option value="On Account">On Account</option>
                  </select>

                  <span className="font-bold ml-1">Opening:</span>
                  <input
                    ref={registerField('openingBalance')}
                    type="number"
                    step="0.01"
                    min="0"
                    aria-label="Opening balance"
                    value={form.openingBalance || ''}
                    placeholder="0.00"
                    onKeyDown={(e) => handleFieldEnter('openingBalance', e)}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        openingBalance: Math.max(0, parseFloat(e.target.value) || 0),
                      }))
                    }
                    className={`${inputCls} w-24 text-right tabular-nums`}
                  />
                  <select
                    ref={registerField('openingDrCr')}
                    aria-label="Dr or Cr"
                    value={form.openingDrCr}
                    onKeyDown={(e) => handleFieldEnter('openingDrCr', e)}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, openingDrCr: e.target.value as 'Dr' | 'Cr' }))
                    }
                    className={selectCls}
                  >
                    <option value="Dr">Dr</option>
                    <option value="Cr">Cr</option>
                  </select>

                  <span className="font-bold ml-1">Limit (₹):</span>
                  <input
                    ref={registerField('creditLimit')}
                    type="number"
                    min="0"
                    aria-label="Credit limit"
                    value={form.creditLimit || ''}
                    placeholder="5000"
                    onKeyDown={(e) => handleFieldEnter('creditLimit', e)}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        creditLimit: Math.max(0, parseFloat(e.target.value) || 0),
                      }))
                    }
                    className={`${inputCls} w-24 text-right tabular-nums`}
                  />
                </div>
              </div>

              {/* Mail to */}
              <div className="grid grid-cols-1 sm:grid-cols-[155px_1fr] items-center gap-1 sm:gap-2">
                <label htmlFor="ml-mailTo" className="font-bold">
                  Mail to <span className="hidden sm:inline float-right">:</span>
                </label>
                <input
                  id="ml-mailTo"
                  ref={registerField('mailTo')}
                  type="text"
                  value={form.mailTo}
                  onKeyDown={(e) => handleFieldEnter('mailTo', e)}
                  onChange={(e) => setForm((p) => ({ ...p, mailTo: e.target.value }))}
                  className={`${inputCls} max-w-[360px]`}
                />
              </div>

              {/* Address (3 lines like Marg) */}
              <div className="grid grid-cols-1 sm:grid-cols-[155px_1fr] items-start gap-1 sm:gap-2">
                <label htmlFor="ml-address1" className="font-bold pt-1">
                  Address <span className="hidden sm:inline float-right">:</span>
                </label>
                <div className="flex flex-col gap-1 max-w-[440px]">
                  <input
                    id="ml-address1"
                    ref={registerField('address1')}
                    type="text"
                    value={form.address1}
                    onKeyDown={(e) => handleFieldEnter('address1', e)}
                    onChange={(e) => setForm((p) => ({ ...p, address1: e.target.value }))}
                    placeholder="Shop / Building / Street"
                    className={inputCls}
                  />
                  <input
                    ref={registerField('address2')}
                    type="text"
                    aria-label="Address line 2"
                    value={form.address2}
                    onKeyDown={(e) => handleFieldEnter('address2', e)}
                    onChange={(e) => setForm((p) => ({ ...p, address2: e.target.value }))}
                    placeholder="Area / Landmark"
                    className={inputCls}
                  />
                  <input
                    ref={registerField('address3')}
                    type="text"
                    aria-label="Address line 3"
                    value={form.address3}
                    onKeyDown={(e) => handleFieldEnter('address3', e)}
                    onChange={(e) => setForm((p) => ({ ...p, address3: e.target.value }))}
                    placeholder="District / City"
                    className={inputCls}
                  />
                </div>
              </div>

              {/* Pin Code + E-Mail */}
              <div className="grid grid-cols-1 sm:grid-cols-[155px_1fr] items-center gap-1 sm:gap-2">
                <label htmlFor="ml-pinCode" className="font-bold">
                  Pin Code <span className="hidden sm:inline float-right">:</span>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    id="ml-pinCode"
                    ref={registerField('pinCode')}
                    type="text"
                    maxLength={6}
                    value={form.pinCode}
                    onKeyDown={(e) => handleFieldEnter('pinCode', e)}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, pinCode: e.target.value.replace(/\D/g, '') }))
                    }
                    placeholder="274205"
                    className={`${inputCls} w-24 tabular-nums`}
                  />
                  <span className="font-bold">E-Mail :</span>
                  <input
                    ref={registerField('email')}
                    type="email"
                    aria-label="E-Mail"
                    value={form.email}
                    onKeyDown={(e) => handleFieldEnter('email', e)}
                    onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
                    placeholder="party@email.com"
                    className={`${inputCls} flex-1 min-w-[180px] max-w-[260px]`}
                  />
                </div>
              </div>

              {/* Web Site */}
              <div className="grid grid-cols-1 sm:grid-cols-[155px_1fr] items-center gap-1 sm:gap-2">
                <label htmlFor="ml-website" className="font-bold">
                  Web Site <span className="hidden sm:inline float-right">:</span>
                </label>
                <input
                  id="ml-website"
                  ref={registerField('website')}
                  type="text"
                  value={form.website}
                  onKeyDown={(e) => handleFieldEnter('website', e)}
                  onChange={(e) => setForm((p) => ({ ...p, website: e.target.value }))}
                  className={`${inputCls} max-w-[300px]`}
                />
              </div>

              {/* Contact Person + Designation */}
              <div className="grid grid-cols-1 sm:grid-cols-[155px_1fr] items-center gap-1 sm:gap-2">
                <label htmlFor="ml-contactPerson" className="font-bold">
                  Contact Person <span className="hidden sm:inline float-right">:</span>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    id="ml-contactPerson"
                    ref={registerField('contactPerson')}
                    type="text"
                    value={form.contactPerson}
                    onKeyDown={(e) => handleFieldEnter('contactPerson', e)}
                    onChange={(e) => setForm((p) => ({ ...p, contactPerson: e.target.value }))}
                    className={`${inputCls} w-44`}
                  />
                  <span className="font-bold">Designation :</span>
                  <input
                    ref={registerField('designation')}
                    type="text"
                    aria-label="Designation"
                    value={form.designation}
                    onKeyDown={(e) => handleFieldEnter('designation', e)}
                    onChange={(e) => setForm((p) => ({ ...p, designation: e.target.value }))}
                    placeholder="Proprietor / Manager"
                    className={`${inputCls} w-40`}
                  />
                </div>
              </div>

              {/* Phone Off + Mobile */}
              <div className="grid grid-cols-1 sm:grid-cols-[155px_1fr] items-center gap-1 sm:gap-2">
                <label htmlFor="ml-phoneOffice" className="font-bold">
                  Phone No. (Off.) <span className="hidden sm:inline float-right">:</span>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    id="ml-phoneOffice"
                    ref={registerField('phoneOffice')}
                    type="tel"
                    value={form.phoneOffice}
                    onKeyDown={(e) => handleFieldEnter('phoneOffice', e)}
                    onChange={(e) => setForm((p) => ({ ...p, phoneOffice: e.target.value }))}
                    className={`${inputCls} w-36 tabular-nums`}
                  />
                  <span className="font-bold">Mobile :</span>
                  <input
                    ref={registerField('mobile')}
                    type="tel"
                    aria-label="Mobile number"
                    value={form.mobile}
                    onKeyDown={(e) => handleFieldEnter('mobile', e)}
                    onChange={(e) => setForm((p) => ({ ...p, mobile: e.target.value }))}
                    placeholder="10-digit WhatsApp / Mob"
                    className={`${inputCls} w-40 tabular-nums`}
                  />
                </div>
              </div>

              {/* Phone Res + Fax */}
              <div className="grid grid-cols-1 sm:grid-cols-[155px_1fr] items-center gap-1 sm:gap-2">
                <label htmlFor="ml-phoneRes" className="font-bold">
                  (Res.) <span className="hidden sm:inline float-right">:</span>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    id="ml-phoneRes"
                    ref={registerField('phoneRes')}
                    type="tel"
                    value={form.phoneRes}
                    onKeyDown={(e) => handleFieldEnter('phoneRes', e)}
                    onChange={(e) => setForm((p) => ({ ...p, phoneRes: e.target.value }))}
                    className={`${inputCls} w-36 tabular-nums`}
                  />
                  <span className="font-bold">Fax No. :</span>
                  <input
                    ref={registerField('faxNo')}
                    type="text"
                    aria-label="Fax number"
                    value={form.faxNo}
                    onKeyDown={(e) => handleFieldEnter('faxNo', e)}
                    onChange={(e) => setForm((p) => ({ ...p, faxNo: e.target.value }))}
                    className={`${inputCls} w-36`}
                  />
                </div>
              </div>

              {/* Freeze Upto + Narco/Sch-H Item Billing */}
              <div className="grid grid-cols-1 sm:grid-cols-[155px_1fr] items-center gap-1 sm:gap-2">
                <label htmlFor="ml-freezeUpto" className="font-bold">
                  Freez Upto <span className="hidden sm:inline float-right">:</span>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    id="ml-freezeUpto"
                    ref={registerField('freezeUpto')}
                    type="text"
                    value={form.freezeUpto}
                    onKeyDown={(e) => handleFieldEnter('freezeUpto', e)}
                    onChange={(e) => setForm((p) => ({ ...p, freezeUpto: e.target.value }))}
                    placeholder="DD/MM/YYYY"
                    className={`${inputCls} w-28 tabular-nums`}
                  />
                  <span className="font-bold">Narco/Sch-H Item Billing :</span>
                  <select
                    ref={registerField('narcoBilling')}
                    aria-label="Narco/Sch-H Item Billing"
                    value={form.narcoBilling}
                    onKeyDown={(e) => handleFieldEnter('narcoBilling', e)}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        narcoBilling: e.target.value as MargLedgerProfile['narcoBilling'],
                      }))
                    }
                    className={selectCls}
                  >
                    <option value="Allow All">Allow All</option>
                    <option value="Prescription Only">Prescription Only</option>
                    <option value="Block Sch H1/X">Block Sch H1/X</option>
                  </select>
                </div>
              </div>

              {/* Reg.No. (D.L. No) + Exp */}
              <div className="grid grid-cols-1 sm:grid-cols-[155px_1fr] items-center gap-1 sm:gap-2">
                <label htmlFor="ml-dlNo" className="font-bold">
                  Reg.No. (DL) <span className="hidden sm:inline float-right">:</span>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    id="ml-dlNo"
                    ref={registerField('dlNo')}
                    type="text"
                    value={form.dlNo}
                    onKeyDown={(e) => handleFieldEnter('dlNo', e)}
                    onChange={(e) => setForm((p) => ({ ...p, dlNo: e.target.value }))}
                    placeholder="20B / 21B Drug Licence No."
                    className={`${inputCls} w-52`}
                  />
                  <span className="font-bold">Exp:</span>
                  <input
                    ref={registerField('dlExp')}
                    type="text"
                    aria-label="Drug licence expiry"
                    value={form.dlExp}
                    onKeyDown={(e) => handleFieldEnter('dlExp', e)}
                    onChange={(e) => setForm((p) => ({ ...p, dlExp: e.target.value }))}
                    placeholder="MM/YYYY"
                    className={`${inputCls} w-24 tabular-nums`}
                  />
                </div>
              </div>

              {/* GST Heading + GSTIN + Dt */}
              <div className="grid grid-cols-1 sm:grid-cols-[155px_1fr] items-center gap-1 sm:gap-2">
                <label htmlFor="ml-gstHeading" className="font-bold">
                  GST Heading <span className="hidden sm:inline float-right">:</span>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    id="ml-gstHeading"
                    ref={registerField('gstHeading')}
                    value={form.gstHeading}
                    onKeyDown={(e) => handleFieldEnter('gstHeading', e)}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        gstHeading: e.target.value as MargLedgerProfile['gstHeading'],
                      }))
                    }
                    className={selectCls}
                  >
                    <option value="Local">Local</option>
                    <option value="Central">Central</option>
                    <option value="Unregistered">Unregistered</option>
                  </select>
                  <span className="font-bold text-[#1d4e89]">GSTIN No.:</span>
                  <input
                    ref={registerField('gstin')}
                    type="text"
                    maxLength={15}
                    aria-label="GSTIN number"
                    value={form.gstin}
                    onKeyDown={(e) => handleFieldEnter('gstin', e)}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, gstin: e.target.value.toUpperCase() }))
                    }
                    placeholder="09AABCU9603R1ZM"
                    className={`${inputCls} w-40 uppercase tabular-nums`}
                  />
                  <span className="font-bold">Dt.:</span>
                  <input
                    ref={registerField('gstDate')}
                    type="text"
                    aria-label="GST registration date"
                    value={form.gstDate}
                    onKeyDown={(e) => handleFieldEnter('gstDate', e)}
                    onChange={(e) => setForm((p) => ({ ...p, gstDate: e.target.value }))}
                    placeholder="DD/MM/YY"
                    className={`${inputCls} w-24 tabular-nums`}
                  />
                </div>
              </div>

              {/* Food Licence + Exp */}
              <div className="grid grid-cols-1 sm:grid-cols-[155px_1fr] items-center gap-1 sm:gap-2">
                <label htmlFor="ml-foodLicenseNo" className="font-bold">
                  Food Heading <span className="hidden sm:inline float-right">:</span>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[#1d4e89] font-semibold">Food Licence No.:</span>
                  <input
                    id="ml-foodLicenseNo"
                    ref={registerField('foodLicenseNo')}
                    type="text"
                    value={form.foodLicenseNo}
                    onKeyDown={(e) => handleFieldEnter('foodLicenseNo', e)}
                    onChange={(e) => setForm((p) => ({ ...p, foodLicenseNo: e.target.value }))}
                    placeholder="FSSAI No."
                    className={`${inputCls} w-40`}
                  />
                  <span className="font-bold">Exp:</span>
                  <input
                    ref={registerField('foodLicenseExp')}
                    type="text"
                    aria-label="Food licence expiry"
                    value={form.foodLicenseExp}
                    onKeyDown={(e) => handleFieldEnter('foodLicenseExp', e)}
                    onChange={(e) => setForm((p) => ({ ...p, foodLicenseExp: e.target.value }))}
                    placeholder="MM/YYYY"
                    className={`${inputCls} w-24 tabular-nums`}
                  />
                </div>
              </div>

              {/* I.T. PAN + Bill Export On + E.Code */}
              <div className="grid grid-cols-1 sm:grid-cols-[155px_1fr] items-center gap-1 sm:gap-2">
                <label htmlFor="ml-panNo" className="font-bold">
                  I.T.PAN No. <span className="hidden sm:inline float-right">:</span>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    id="ml-panNo"
                    ref={registerField('panNo')}
                    type="text"
                    maxLength={10}
                    value={form.panNo}
                    onKeyDown={(e) => handleFieldEnter('panNo', e)}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, panNo: e.target.value.toUpperCase() }))
                    }
                    placeholder="ABCDE1234F"
                    className={`${inputCls} w-28 uppercase`}
                  />
                  <span className="font-bold">Bill Export On:</span>
                  <select
                    ref={registerField('billExportOn')}
                    aria-label="Bill Export On"
                    value={form.billExportOn}
                    onKeyDown={(e) => handleFieldEnter('billExportOn', e)}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        billExportOn: e.target.value as MargLedgerProfile['billExportOn'],
                      }))
                    }
                    className={selectCls}
                  >
                    <option value="GSTN">GSTN</option>
                    <option value="Mobile">Mobile</option>
                    <option value="Email">Email</option>
                  </select>
                  <span className="font-bold">E.Code:</span>
                  <input
                    ref={registerField('eCode')}
                    type="text"
                    aria-label="E Code"
                    value={form.eCode}
                    onKeyDown={(e) => handleFieldEnter('eCode', e)}
                    onChange={(e) => setForm((p) => ({ ...p, eCode: e.target.value }))}
                    className={`${inputCls} w-16 text-center`}
                  />
                </div>
              </div>

              {/* M.R. / Del.Man / Area / Route */}
              <div className="grid grid-cols-1 sm:grid-cols-[155px_1fr] items-center gap-1 sm:gap-2">
                <label htmlFor="ml-mr" className="font-bold">
                  M.R. / Area <span className="hidden sm:inline float-right">:</span>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    id="ml-mr"
                    ref={registerField('mr')}
                    type="text"
                    value={form.mr}
                    onKeyDown={(e) => handleFieldEnter('mr', e)}
                    onChange={(e) => setForm((p) => ({ ...p, mr: e.target.value }))}
                    placeholder="M.R."
                    className={`${inputCls} w-20`}
                  />
                  <span className="font-bold">Del.Man:</span>
                  <input
                    ref={registerField('delMan')}
                    type="text"
                    aria-label="Delivery man"
                    value={form.delMan}
                    onKeyDown={(e) => handleFieldEnter('delMan', e)}
                    onChange={(e) => setForm((p) => ({ ...p, delMan: e.target.value }))}
                    className={`${inputCls} w-20`}
                  />
                  <span className="font-bold">Area:</span>
                  <input
                    ref={registerField('area')}
                    type="text"
                    aria-label="Area"
                    value={form.area}
                    onKeyDown={(e) => handleFieldEnter('area', e)}
                    onChange={(e) => setForm((p) => ({ ...p, area: e.target.value }))}
                    className={`${inputCls} w-24`}
                  />
                  <span className="font-bold">Route:</span>
                  <input
                    ref={registerField('route')}
                    type="text"
                    aria-label="Route"
                    value={form.route}
                    onKeyDown={(e) => handleFieldEnter('route', e)}
                    onChange={(e) => setForm((p) => ({ ...p, route: e.target.value }))}
                    className={`${inputCls} w-24`}
                  />
                </div>
              </div>

              {/* Ledger Category + Color */}
              <div className="grid grid-cols-1 sm:grid-cols-[155px_1fr] items-center gap-1 sm:gap-2">
                <label htmlFor="ml-ledgerCategory" className="font-bold">
                  Ledger Category <span className="hidden sm:inline float-right">:</span>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    id="ml-ledgerCategory"
                    ref={registerField('ledgerCategory')}
                    value={form.ledgerCategory}
                    onKeyDown={(e) => handleFieldEnter('ledgerCategory', e)}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        ledgerCategory: e.target.value as MargLedgerProfile['ledgerCategory'],
                      }))
                    }
                    className={selectCls}
                  >
                    <option value="RETAIL">RETAIL</option>
                    <option value="WHOLESALE">WHOLESALE</option>
                    <option value="CLINIC">CLINIC / DOCTOR</option>
                    <option value="STOCKIST">STOCKIST</option>
                    <option value="OTHERS">OTHERS</option>
                  </select>
                  <span className="font-bold ml-2">Color:</span>
                  <select
                    ref={registerField('color')}
                    aria-label="Ledger color"
                    value={form.color}
                    onKeyDown={(e) => handleFieldEnter('color', e)}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        color: e.target.value as MargLedgerProfile['color'],
                      }))
                    }
                    className={selectCls}
                  >
                    <option value="NORMAL">NORMAL</option>
                    <option value="GREEN">GREEN</option>
                    <option value="RED">RED</option>
                    <option value="BLUE">BLUE</option>
                  </select>
                </div>
              </div>

              {/* State + Country */}
              <div className="grid grid-cols-1 sm:grid-cols-[155px_1fr] items-center gap-1 sm:gap-2">
                <label htmlFor="ml-state" className="font-bold">
                  State <span className="hidden sm:inline float-right">:</span>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    id="ml-state"
                    ref={registerField('state')}
                    value={form.state}
                    onKeyDown={(e) => handleFieldEnter('state', e)}
                    onChange={(e) => setForm((p) => ({ ...p, state: e.target.value }))}
                    className={selectCls}
                  >
                    {INDIAN_GST_STATES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                  <span className="font-bold ml-2">Country:</span>
                  <input
                    ref={registerField('country')}
                    type="text"
                    aria-label="Country"
                    value={form.country}
                    onKeyDown={(e) => handleFieldEnter('country', e)}
                    onChange={(e) => setForm((p) => ({ ...p, country: e.target.value }))}
                    className={`${inputCls} w-28`}
                  />
                </div>
              </div>

              {/* Ledger Type + Hide */}
              <div className="grid grid-cols-1 sm:grid-cols-[155px_1fr] items-center gap-1 sm:gap-2">
                <label htmlFor="ml-ledgerType" className="font-bold">
                  Ledger Type <span className="hidden sm:inline float-right">:</span>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    id="ml-ledgerType"
                    ref={registerField('ledgerType')}
                    value={form.ledgerType}
                    onKeyDown={(e) => handleFieldEnter('ledgerType', e)}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        ledgerType: e.target.value as MargLedgerProfile['ledgerType'],
                      }))
                    }
                    className={selectCls}
                  >
                    <option value="REGISTERED">REGISTERED</option>
                    <option value="UNREGISTERED">UNREGISTERED</option>
                    <option value="COMPOSITION">COMPOSITION</option>
                  </select>
                  <span className="font-bold ml-2">Hide:</span>
                  <select
                    ref={registerField('hide')}
                    aria-label="Hide ledger"
                    value={form.hide}
                    onKeyDown={(e) => handleFieldEnter('hide', e)}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, hide: e.target.value as 'No' | 'Yes' }))
                    }
                    className={selectCls}
                  >
                    <option value="No">No</option>
                    <option value="Yes">Yes</option>
                  </select>
                </div>
              </div>
            </div>
          </div>

          {/* RIGHT: MARG CUSTOMER / SUPPLIER STATUS PANEL (4 cols) */}
          <div className="lg:col-span-4 bg-[#f4f1ea] p-3 font-mono text-[11.5px] text-slate-900 flex flex-col gap-3">
            {/* Classic Marg Status Box */}
            <div className="bg-[#fbf9f5] border border-[#9ab6c9] p-2.5 flex flex-col gap-2">
              <div className="flex items-center justify-between border-b border-slate-300 pb-1">
                <span className="font-bold text-[#294d50]">{statusMetrics.title}</span>
                <span className="text-[10.5px] font-bold text-[#047857]">
                  {form.ledgerType}
                </span>
              </div>

              <div className="grid grid-cols-[72px_1fr] gap-y-0.5">
                <span className="text-slate-600">Phone  :</span>
                <span className="font-semibold tabular-nums">{form.phoneOffice || '—'}</span>
                <span className="text-slate-600">Mobile :</span>
                <span className="font-semibold tabular-nums">{form.mobile || '—'}</span>
                <span className="text-slate-600">Type   :</span>
                <span className="font-semibold">
                  {form.balancingMethod} · {form.narcoBilling}
                </span>
              </div>

              <div className="border-y border-slate-300 py-1.5 tabular-nums">
                <div className="grid grid-cols-4 font-bold text-[10.5px] text-slate-600 pb-1 border-b border-slate-200">
                  <span>DESC.</span>
                  <span className="text-right">LIMIT</span>
                  <span className="text-right">OPENING</span>
                  <span className="text-right">BALANCE</span>
                </div>
                <div className="grid grid-cols-4 pt-1 font-bold">
                  <span>Amount</span>
                  <span className="text-right">{statusMetrics.limit}</span>
                  <span className="text-right">{statusMetrics.opening}</span>
                  <span className="text-right text-[#0b2e4e]">{statusMetrics.balance}</span>
                </div>
                <div className="grid grid-cols-4 pt-0.5">
                  <span>Bills</span>
                  <span className="text-right">0</span>
                  <span className="text-right">{statusMetrics.bills}</span>
                  <span className="text-right">{statusMetrics.bills}</span>
                </div>
                <div className="grid grid-cols-4 pt-0.5">
                  <span>Days</span>
                  <span className="text-right">{statusMetrics.days}</span>
                  <span className="text-right">0</span>
                  <span className="text-right">0</span>
                </div>
              </div>

              <div className="flex flex-col gap-0.5 tabular-nums text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="text-slate-600">{statusMetrics.avgLabel}</span>
                  <span className="font-bold">{formatINR(statusMetrics.avgVal)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-600">{statusMetrics.lastPrimaryLabel}</span>
                  <span>
                    <strong>{formatINR(statusMetrics.lastPrimaryVal)}</strong>{' '}
                    <span className="text-slate-500">({statusMetrics.lastPrimaryDate})</span>
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-600">{statusMetrics.lastSecondaryLabel}</span>
                  <span>
                    <strong>{formatINR(statusMetrics.lastSecondaryVal)}</strong>{' '}
                    <span className="text-slate-500">({statusMetrics.lastSecondaryDate})</span>
                  </span>
                </div>
              </div>
            </div>

            {/* Quick Inspect / Load Existing Ledgers */}
            <div className="bg-white border border-[#9ab6c9] flex flex-col min-h-0 flex-1">
              <div className="px-2.5 py-1.5 bg-[#dfeef7] border-b border-[#9ab6c9] flex items-center justify-between">
                <span className="font-bold text-[#0b2e4e] text-[11px]">
                  {form.accountGroup === 'SUNDRY DEBTORS'
                    ? `Existing Customers (${customers.filter((c) => c.id !== 'cust-walkin').length})`
                    : `Existing Suppliers (${uniqueSuppliers.length})`}
                </span>
                <span className="text-[10px] text-slate-500">Click to View / Edit</span>
              </div>

              <div className="max-h-56 overflow-y-auto divide-y divide-slate-200">
                {form.accountGroup === 'SUNDRY DEBTORS' ? (
                  customers
                    .filter((c) => c.id !== 'cust-walkin')
                    .map((cust) => (
                      <button
                        key={cust.id}
                        type="button"
                        onClick={() => {
                          setEditingId(cust.id);
                          setForm(buildProfileForCustomer(cust));
                        }}
                        className={`w-full px-2.5 py-1.5 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                          editingId === cust.id ? 'bg-[#1d6fd6] text-white' : 'hover:bg-[#eef6fb]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-bold truncate text-[11.5px]">{cust.name}</div>
                          <div
                            className={`text-[10px] ${
                              editingId === cust.id ? 'text-white/80' : 'text-slate-500'
                            }`}
                          >
                            {cust.phone}
                          </div>
                        </div>
                        <span className="font-bold tabular-nums shrink-0">
                          {formatINR(cust.khataBalance)}
                        </span>
                      </button>
                    ))
                ) : (
                  uniqueSuppliers.map((sup) => {
                    const stkId = `stk-key:${sup.name.toLowerCase()}`;
                    return (
                      <button
                        key={stkId}
                        type="button"
                        onClick={() => {
                          setEditingId(stkId);
                          setForm(buildProfileForSupplier(sup.name));
                        }}
                        className={`w-full px-2.5 py-1.5 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                          editingId === stkId ? 'bg-[#1d6fd6] text-white' : 'hover:bg-[#eef6fb]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-bold truncate text-[11.5px]">{sup.name}</div>
                          <div
                            className={`text-[10px] ${
                              editingId === stkId ? 'text-white/80' : 'text-slate-500'
                            }`}
                          >
                            {sup.gstin || 'GSTIN not set'} · {sup.billCount} bills
                          </div>
                        </div>
                        <span className="font-bold tabular-nums shrink-0">
                          {formatINR(sup.due)}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>

        {/* BOTTOM MARG COMMAND FOOTER */}
        <div className="bg-[#294d50] text-white px-3 py-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[11.5px] shrink-0">
          {!isMobileApp && (
            <span className="text-teal-100/80 hidden md:inline">
              Enter = Next Field · Ctrl+S / F10 = Save Ledger · Esc = Close
            </span>
          )}
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={() => {
                setEditingId(null);
                setForm(createDefaultLedgerProfile({ accountGroup: form.accountGroup }));
                setErrorMsg(null);
                fieldRefs.current.get('ledgerName')?.focus();
              }}
              className="px-3 py-1 rounded bg-white/12 hover:bg-white/20 font-bold cursor-pointer"
            >
              Reset
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1 rounded bg-white/12 hover:bg-white/20 font-bold cursor-pointer"
            >
              Cancel{!isMobileApp && <span className="hidden md:inline"> [Esc]</span>}
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="px-4 py-1.5 rounded bg-[#059669] hover:bg-[#047857] text-white font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <span className="material-symbols-outlined text-[16px]">save</span>
              <span>
                {editingId ? 'Update Ledger' : 'Save Ledger'}
                {!isMobileApp && <span className="hidden md:inline"> [F10]</span>}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
