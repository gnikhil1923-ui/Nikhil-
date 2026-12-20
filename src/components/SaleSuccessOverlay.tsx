import React, { useEffect, useRef, useState } from 'react';
import { AppSettings, InvoiceRecord } from '../types/pharmacy';
import { formatINR } from '../utils/billing';
import { buildWhatsAppInvoicePayload } from '../utils/whatsappInvoice';

interface SaleSuccessOverlayProps {
  invoice: InvoiceRecord | null;
  appSettings?: AppSettings;
  autoOpenBill: boolean;
  soundEnabled: boolean;
  onToggleSound: () => void;
  onProceedToBill: () => void;
  onDismissOnly: () => void;
}

const SPARK_ANGLES = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330];

export const SaleSuccessOverlay: React.FC<SaleSuccessOverlayProps> = ({
  invoice,
  appSettings,
  autoOpenBill,
  soundEnabled,
  onToggleSound,
  onProceedToBill,
  onDismissOnly,
}) => {
  const proceedRef = useRef(onProceedToBill);
  const dismissRef = useRef(onDismissOnly);
  proceedRef.current = onProceedToBill;
  dismissRef.current = onDismissOnly;

  const [waClicked, setWaClicked] = useState(false);

  useEffect(() => {
    setWaClicked(false);
  }, [invoice]);

  const waPayload = invoice ? buildWhatsAppInvoicePayload(invoice, appSettings) : null;
  const hasWaPhone = Boolean(waPayload?.waPhone);

  useEffect(() => {
    if (!invoice) return;
    const durationMs = hasWaPhone ? 3200 : autoOpenBill ? 1450 : 1300;
    const timer = window.setTimeout(() => {
      if (autoOpenBill) {
        proceedRef.current();
      } else {
        dismissRef.current();
      }
    }, durationMs);
    return () => window.clearTimeout(timer);
  }, [invoice, autoOpenBill, hasWaPhone]);

  useEffect(() => {
    if (!invoice) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        if (autoOpenBill) {
          proceedRef.current();
        } else {
          dismissRef.current();
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        dismissRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [invoice, autoOpenBill]);

  if (!invoice || !waPayload) return null;

  const partyDisplayName =
    invoice.customer.id === 'cust-walkin' && invoice.billTier === 'doctor'
      ? 'Cash Wholesale Party'
      : invoice.customer.name;

  const isKhata = invoice.saleMode === 'credit' || invoice.tenderChannel === 'khata';
  const tenderLabel = isKhata
    ? 'Added to Khata'
    : invoice.tenderChannel === 'upi'
    ? 'UPI Paid'
    : 'Cash Received';

  const savings = Math.max(0, invoice.summary.subtotalMrp - invoice.summary.netPayable);
  const qtyText =
    invoice.summary.totalStrips > 0 && invoice.summary.totalLooseTabs > 0
      ? `${invoice.summary.totalStrips}S + ${invoice.summary.totalLooseTabs}T`
      : invoice.summary.totalLooseTabs > 0
      ? `${invoice.summary.totalLooseTabs} Loose`
      : `${invoice.summary.totalStrips} Strip${invoice.summary.totalStrips > 1 ? 's' : ''}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Sale Completed"
      className="no-print fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 md:backdrop-blur-sm sale-overlay-fade"
    >
      {/* Crisp emerald/teal radial flash */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 flex items-center justify-center"
      >
        <div className="w-[420px] h-[420px] rounded-full bg-emerald-400/30 blur-3xl sale-blink-flash" />
      </div>

      <div className="relative w-full max-w-[392px] rounded-3xl bg-white border border-emerald-200 shadow-2xl overflow-hidden sale-card-pop">
        {/* Top subtle emerald header strip */}
        <div className="px-4 pt-3.5 pb-1 flex items-center justify-between">
          <span className="inline-flex items-center gap-1 font-mono text-[11px] font-bold uppercase tracking-wider text-[#047857]">
            <span className="material-symbols-outlined text-[15px]">verified</span>
            <span>Sale Saved · Stock Updated</span>
          </span>
          <button
            type="button"
            onClick={onToggleSound}
            title={soundEnabled ? 'Mute sale sound' : 'Enable sale sound'}
            aria-label={soundEnabled ? 'Mute sale sound' : 'Enable sale sound'}
            className="min-h-[38px] min-w-[38px] -mr-1.5 rounded-xl text-slate-500 hover:text-[#0b2e4e] hover:bg-slate-100 flex items-center justify-center cursor-pointer transition-colors"
          >
            <span className="material-symbols-outlined text-[20px]">
              {soundEnabled ? 'volume_up' : 'volume_off'}
            </span>
          </button>
        </div>

        <div className="px-6 pt-3 pb-6 flex flex-col items-center text-center">
          {/* Multi-stage Animated Checkmark Ring + Dual Shockwave + Starburst */}
          <div className="relative w-28 h-28 flex items-center justify-center mb-3.5">
            <span
              aria-hidden="true"
              className="absolute inset-1 rounded-full bg-emerald-500/25 sale-ring-pulse"
            />
            <span
              aria-hidden="true"
              className="absolute inset-1 rounded-full border-2 border-emerald-400/50 sale-ring-pulse-2"
            />
            {SPARK_ANGLES.map((deg, i) => (
              <span
                key={deg}
                aria-hidden="true"
                style={{ transform: `rotate(${deg}deg)` }}
                className="absolute inset-0 flex items-start justify-center pointer-events-none"
              >
                <span
                  className={`w-1 h-3 rounded-full sale-spark-tick ${
                    i % 2 === 0 ? 'bg-[#047857]' : 'bg-emerald-400'
                  }`}
                />
              </span>
            ))}

            <div className="relative w-24 h-24 rounded-full bg-gradient-to-br from-[#059669] to-[#006763] text-white shadow-xl shadow-emerald-900/25 flex items-center justify-center sale-check-circle">
              <svg
                viewBox="0 0 96 96"
                className="w-24 h-24"
                fill="none"
                aria-hidden="true"
              >
                {/* Animated outer border ring draw */}
                <circle
                  cx="48"
                  cy="48"
                  r="42"
                  stroke="rgba(255,255,255,0.45)"
                  strokeWidth="3"
                  strokeLinecap="round"
                  transform="rotate(-90 48 48)"
                  className="sale-ring-stroke"
                />
                {/* Crisp animated checkmark draw */}
                <path
                  d="M28 49.5L41.5 63L69 34.5"
                  stroke="currentColor"
                  strokeWidth="7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="sale-check-path"
                />
              </svg>
            </div>
          </div>

          <h2 className="text-[24px] font-extrabold text-[#0b2e4e] tracking-tight leading-tight">
            Sale Confirmed!
          </h2>

          <p className="mt-1 text-[13px] font-semibold text-slate-600 truncate max-w-full">
            Bill #{invoice.invoiceNo} · {partyDisplayName}
          </p>

          <div className="mt-3.5 font-mono text-[36px] font-extrabold text-[#047857] tabular-nums tracking-tight leading-none sale-amount-rise">
            {formatINR(invoice.summary.netPayable)}
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 font-mono text-[11.5px] font-semibold text-slate-600 tabular-nums">
            <span className="text-[#0b2e4e] font-bold">{tenderLabel}</span>
            <span className="text-slate-300">•</span>
            <span>
              {invoice.items.length} Item{invoice.items.length > 1 ? 's' : ''} ({qtyText})
            </span>
            {savings > 0 && (
              <>
                <span className="text-slate-300">•</span>
                <span className="text-[#047857]">Saved {formatINR(savings)}</span>
              </>
            )}
          </div>

          {hasWaPhone && (
            <a
              href={waPayload.waHref}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setWaClicked(true)}
              className="mt-4 w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-[#047857] hover:bg-[#065f46] active:scale-[0.98] transition-all text-white font-bold text-[13.5px] flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap shadow-md shadow-emerald-950/15"
            >
              <span className="material-symbols-outlined text-[19px]">
                {waClicked ? 'done_all' : 'chat'}
              </span>
              <span className="tabular-nums">
                {waClicked
                  ? 'WhatsApp Opened'
                  : `Send Bill on WhatsApp · ${waPayload.displayPhone}`}
              </span>
            </a>
          )}

          <div className={`${hasWaPhone ? 'mt-2' : 'mt-5'} w-full flex items-center gap-2`}>
            {autoOpenBill ? (
              <button
                type="button"
                onClick={onProceedToBill}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#0b2e4e] hover:bg-[#0b3b60] active:scale-[0.98] transition-all text-white font-semibold text-[13.5px] flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap shadow-sm"
              >
                <span className="material-symbols-outlined text-[18px]">receipt_long</span>
                <span>Opening Bill... Tap to View Now</span>
                <span className="hidden sm:inline font-mono text-[11px] text-white/75">[Enter]</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onProceedToBill}
                  className="flex-1 min-h-[44px] px-3 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-[#0b2e4e] font-semibold text-[13px] flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                >
                  <span className="material-symbols-outlined text-[17px]">receipt_long</span>
                  <span>View Bill</span>
                </button>
                <button
                  type="button"
                  onClick={onDismissOnly}
                  className="flex-1 min-h-[44px] px-3 py-2.5 rounded-xl bg-[#047857] hover:bg-[#065f46] text-white font-semibold text-[13px] flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                >
                  <span>Next Sale</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Smooth handoff progress strip */}
        <div className="h-1.5 w-full bg-emerald-100 overflow-hidden">
          <div className="h-full w-full bg-gradient-to-r from-[#059669] to-[#006763] sale-progress-sweep" />
        </div>
      </div>
    </div>
  );
};
