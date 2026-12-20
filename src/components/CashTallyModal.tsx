import React, { useEffect, useState } from 'react';
import { formatINR, round2 } from '../utils/billing';

interface CashTallyModalProps {
  isOpen: boolean;
  onClose: () => void;
  expectedCashInDrawer: number;
  onSaveOpeningCash: (nextAmount: number) => void;
  onLogCashAdjustment: (diffAmount: number) => void;
}

const NOTE_DENOMINATIONS = [500, 200, 100, 50, 20, 10] as const;

export const CashTallyModal: React.FC<CashTallyModalProps> = ({
  isOpen,
  onClose,
  expectedCashInDrawer,
  onSaveOpeningCash,
  onLogCashAdjustment,
}) => {
  const [counts, setCounts] = useState<Record<number, string>>({
    500: '',
    200: '',
    100: '',
    50: '',
    20: '',
    10: '',
  });
  const [coinsAmount, setCoinsAmount] = useState('');
  const [savedNotice, setSavedNotice] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setSavedNotice('');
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

  if (!isOpen) return null;

  const notesTotal = NOTE_DENOMINATIONS.reduce((sum, denom) => {
    const qty = parseInt(counts[denom] || '0', 10) || 0;
    return sum + denom * Math.max(0, qty);
  }, 0);
  const coinsVal = Math.max(0, parseFloat(coinsAmount) || 0);
  const physicalTotal = round2(notesTotal + coinsVal);
  const diff = round2(physicalTotal - expectedCashInDrawer);

  const adjustCount = (denom: number, delta: number) => {
    setCounts((prev) => {
      const cur = parseInt(prev[denom] || '0', 10) || 0;
      const next = Math.max(0, cur + delta);
      return { ...prev, [denom]: next === 0 ? '' : String(next) };
    });
    setSavedNotice('');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Galla Close Note Calculator"
      className="no-print fixed inset-0 z-50 flex items-center justify-center p-3 bg-slate-950/50 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg bg-white rounded-2xl border border-[#BCC9C7] shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-4 py-3 bg-[#006763] text-white flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[16px] font-bold leading-tight">
              Galla Close &amp; Note Ginti
            </h2>
            <p className="text-[11.5px] text-white/80">
              Note ginkar software cash se milayein (Day Close)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Note Ginti"
            className="min-w-[36px] min-h-[36px] rounded-lg hover:bg-white/15 flex items-center justify-center cursor-pointer"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Body */}
        <div className="p-4 overflow-y-auto flex flex-col gap-3">
          {/* Summary Compare Strip */}
          <div className="grid grid-cols-3 gap-2 font-mono tabular-nums">
            <div className="p-2.5 rounded-xl bg-[#F0F5F3] border border-[#BCC9C7]/60">
              <div className="text-[10px] font-bold text-[#3D4948]">Software Galla</div>
              <div className="text-[15px] font-bold text-[#171D1C] mt-0.5">
                {formatINR(expectedCashInDrawer)}
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-[#EAF1FF] border border-[#37608F]/30">
              <div className="text-[10px] font-bold text-[#00325A]">Ginti (Notes)</div>
              <div className="text-[15px] font-bold text-[#00325A] mt-0.5">
                {formatINR(physicalTotal)}
              </div>
            </div>
            <div
              className={`p-2.5 rounded-xl border ${
                Math.abs(diff) < 1
                  ? 'bg-[#DCFCE7] border-[#86EFAC] text-[#14532D]'
                  : diff < 0
                  ? 'bg-[#FFDAD6] border-[#F5B7B1] text-[#93000A]'
                  : 'bg-[#FEF3C7] border-[#FCD34D] text-[#78350F]'
              }`}
            >
              <div className="text-[10px] font-bold">
                {Math.abs(diff) < 1 ? 'Match ✓' : diff < 0 ? 'Kam (Short)' : 'Zyada (Extra)'}
              </div>
              <div className="text-[15px] font-bold mt-0.5">
                {diff > 0 ? '+' : ''}
                {formatINR(diff)}
              </div>
            </div>
          </div>

          {/* Denomination Rows */}
          <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 font-mono tabular-nums">
            {NOTE_DENOMINATIONS.map((denom) => {
              const qty = parseInt(counts[denom] || '0', 10) || 0;
              const rowVal = denom * qty;
              return (
                <div
                  key={denom}
                  className="px-3 py-2 flex items-center justify-between gap-2 bg-white"
                >
                  <div className="w-20 text-[13px] font-bold text-[#0b2e4e]">₹{denom}</div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => adjustCount(denom, -1)}
                      aria-label={`Decrease ₹${denom} notes`}
                      className="w-8 h-8 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 font-bold text-[15px] cursor-pointer"
                    >
                      -
                    </button>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={counts[denom]}
                      placeholder="0"
                      onChange={(e) => {
                        const raw = e.target.value.replace(/\D/g, '');
                        setCounts((prev) => ({ ...prev, [denom]: raw }));
                        setSavedNotice('');
                      }}
                      aria-label={`Count of ₹${denom} notes`}
                      className="w-16 h-8 px-2 rounded-lg border border-slate-300 text-center font-bold text-[13px] text-[#171D1C] focus:border-[#006763] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => adjustCount(denom, 1)}
                      aria-label={`Increase ₹${denom} notes`}
                      className="w-8 h-8 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 font-bold text-[15px] cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                  <div className="w-24 text-right text-[13px] font-bold text-[#171D1C]">
                    {formatINR(rowVal, false)}
                  </div>
                </div>
              );
            })}

            {/* Coins / Loose */}
            <div className="px-3 py-2 flex items-center justify-between gap-2 bg-slate-50/70">
              <div className="text-[12.5px] font-bold text-[#3D4948]">Coins / Chillar (₹)</div>
              <input
                type="text"
                inputMode="decimal"
                value={coinsAmount}
                placeholder="0"
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
                    setCoinsAmount(raw);
                    setSavedNotice('');
                  }
                }}
                aria-label="Coins or loose cash amount"
                className="w-28 h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-right font-bold text-[13px] text-[#171D1C] focus:border-[#006763] focus:outline-none"
              />
            </div>
          </div>

          {savedNotice && (
            <div className="px-3 py-2 rounded-lg bg-[#DCFCE7] border border-[#86EFAC] text-[#14532D] text-[12px] font-semibold">
              {savedNotice}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-4 py-3 border-t border-slate-200 bg-[#F6FAF9] flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              setCounts({ 500: '', 200: '', 100: '', 50: '', 20: '', 10: '' });
              setCoinsAmount('');
              setSavedNotice('');
            }}
            className="min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-[12px] font-semibold text-slate-700 cursor-pointer"
          >
            Reset
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {Math.abs(diff) >= 1 && (
              <button
                type="button"
                onClick={() => {
                  onLogCashAdjustment(diff);
                  setSavedNotice(
                    diff > 0
                      ? `+${formatINR(diff)} Daybook mein adjust ho gaya ✓`
                      : `${formatINR(diff)} Daybook mein adjust ho gaya ✓`
                  );
                }}
                className="min-h-[38px] px-3 rounded-lg border border-amber-400 bg-amber-50 hover:bg-amber-100 text-amber-900 text-[12px] font-bold cursor-pointer whitespace-nowrap"
              >
                Adjust Diff ({diff > 0 ? '+' : ''}
                {formatINR(diff, false)})
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onSaveOpeningCash(physicalTotal);
                setSavedNotice(
                  `Galla ${formatINR(physicalTotal)} Next Opening Cash save ho gaya ✓`
                );
              }}
              className="min-h-[38px] px-4 rounded-lg bg-[#006763] hover:bg-[#003734] text-white text-[12.5px] font-bold cursor-pointer whitespace-nowrap"
            >
              Save as Opening Cash
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
