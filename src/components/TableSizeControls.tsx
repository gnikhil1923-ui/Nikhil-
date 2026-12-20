import React, { useEffect, useRef, useState } from 'react';
import { TableColumnSpec, TableDensity } from '../utils/tableColumnSizing';

interface TableSizeControlsProps {
  specs: readonly TableColumnSpec[];
  colWidths: Record<string, number>;
  density: TableDensity;
  onChangeDensity: (d: TableDensity) => void;
  onSetColWidth: (key: string, nextPx: number) => void;
  onFitToScreen: () => void;
  onReset: () => void;
  theme?: 'dark' | 'sage';
}

export const TableSizeControls: React.FC<TableSizeControlsProps> = ({
  specs,
  colWidths,
  density,
  onChangeDensity,
  onSetColWidth,
  onFitToScreen,
  onReset,
  theme = 'dark',
}) => {
  const [open, setOpen] = useState(false);
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  const isDark = theme === 'dark';

  return (
    <div ref={popRef} className="relative inline-flex items-center gap-1.5 font-mono shrink-0">
      {/* Text/Row Size Toggle (S / M / L) */}
      <div
        title="Table Text & Row Size"
        className={`inline-flex rounded-xs overflow-hidden border ${
          isDark ? 'border-white/25 bg-white/10' : 'border-[#7d9978] bg-white'
        }`}
      >
        {(
          [
            { id: 'compact', label: 'S', title: 'Compact text & rows' },
            { id: 'normal', label: 'M', title: 'Medium balanced text & rows' },
            { id: 'large', label: 'L', title: 'Large tall text & rows' },
          ] as const
        ).map((opt) => {
          const active = density === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              title={opt.title}
              onClick={() => onChangeDensity(opt.id)}
              className={`h-7 px-2 text-[11.5px] font-extrabold cursor-pointer transition-colors ${
                active
                  ? isDark
                    ? 'bg-[#dcebd0] text-[#0b2e4e]'
                    : 'bg-[#1f3b36] text-white'
                  : isDark
                  ? 'text-white/90 hover:bg-white/15'
                  : 'text-[#0b2e4e] hover:bg-[#eef6ea]'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      {/* Auto-Fit Screen Width */}
      <button
        type="button"
        onClick={onFitToScreen}
        title="Auto-fit all columns inside current screen width"
        className={`h-7 px-2.5 rounded-xs border text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors ${
          isDark
            ? 'border-white/25 bg-white/10 hover:bg-white/20 text-white'
            : 'border-[#7d9978] bg-white hover:bg-[#1f3b36] hover:text-white text-[#0b2e4e]'
        }`}
      >
        <span className="material-symbols-outlined text-[15px]">fit_screen</span>
        <span>Fit</span>
      </button>

      {/* Column Width Adjuster Popover */}
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        title="Adjust individual column widths (or drag header borders)"
        className={`h-7 px-2.5 rounded-xs border text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors ${
          open
            ? 'bg-[#1f3b36] text-white border-[#1f3b36]'
            : isDark
            ? 'border-white/25 bg-white/10 hover:bg-white/20 text-white'
            : 'border-[#7d9978] bg-white hover:bg-[#1f3b36] hover:text-white text-[#0b2e4e]'
        }`}
      >
        <span className="material-symbols-outlined text-[15px]">view_column</span>
        <span>Size</span>
      </button>

      {open && (
        <div
          onClick={(e) => e.stopPropagation()}
          className={`absolute right-0 w-72 bg-white border-2 border-[#294d50] shadow-xl z-50 p-3 text-[#0b2e4e] flex flex-col gap-2 ${
            isDark ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
          }`}
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#9db497] pb-1.5">
            <div>
              <div className="text-[12px] font-extrabold uppercase tracking-wide">
                Adjust Column Sizes
              </div>
              <div className="text-[10.5px] text-slate-600 font-sans">
                Ya table header border drag karein
              </div>
            </div>
            <button
              type="button"
              onClick={onReset}
              className="px-2 py-0.5 rounded-xs bg-[#dcebd0] hover:bg-[#1f3b36] hover:text-white text-[11px] font-bold cursor-pointer"
            >
              Reset
            </button>
          </div>

          <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 pr-1">
            {specs
              .filter((s) => s.key !== 'idx')
              .map((spec) => {
                const w = colWidths[spec.key] ?? spec.defaultWidth;
                return (
                  <div
                    key={spec.key}
                    className="py-1.5 flex items-center justify-between gap-2 text-[11.5px]"
                  >
                    <span className="font-bold truncate">{spec.label}</span>
                    <div className="flex items-center gap-1 shrink-0 tabular-nums">
                      <button
                        type="button"
                        onClick={() => onSetColWidth(spec.key, w - 15)}
                        className="w-6 h-6 rounded-xs bg-[#eef6ea] hover:bg-[#1f3b36] hover:text-white border border-[#9db497] font-extrabold cursor-pointer"
                        aria-label={`Decrease ${spec.label} width`}
                      >
                        -
                      </button>
                      <span className="w-11 text-center font-bold text-black">{w}px</span>
                      <button
                        type="button"
                        onClick={() => onSetColWidth(spec.key, w + 15)}
                        className="w-6 h-6 rounded-xs bg-[#eef6ea] hover:bg-[#1f3b36] hover:text-white border border-[#9db497] font-extrabold cursor-pointer"
                        aria-label={`Increase ${spec.label} width`}
                      >
                        +
                      </button>
                    </div>
                  </div>
                );
              })}
          </div>

          <div className="pt-1.5 border-t border-[#9db497] flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                onFitToScreen();
                setOpen(false);
              }}
              className="flex-1 h-7 rounded-xs bg-[#1f3b36] hover:bg-[#294d50] text-white text-[11.5px] font-bold cursor-pointer"
            >
              Auto-Fit Screen
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="h-7 px-3 rounded-xs border border-[#7d9978] bg-white hover:bg-slate-100 text-[11.5px] font-bold cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
