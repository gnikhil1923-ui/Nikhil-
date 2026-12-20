import React, { useMemo, useState } from 'react';
import { History, Search, Trash2 } from 'lucide-react';
import { formatINR } from '../utils/billing';
import {
  ActivityCategory,
  ActivityLogEntry,
  clearActivityLog,
} from '../utils/activityLog';

interface ActivityLogViewProps {
  entries: ActivityLogEntry[];
  storeId?: string | null;
  isOwner?: boolean;
  isMobileApp?: boolean;
  onCleared?: () => void;
}

const CAT_OPTIONS: Array<{ id: 'all' | ActivityCategory; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'sales', label: 'Sales' },
  { id: 'stock', label: 'Stock' },
  { id: 'purchase', label: 'Purchase' },
  { id: 'returns', label: 'Returns' },
  { id: 'settings', label: 'Settings' },
];

export const ActivityLogView: React.FC<ActivityLogViewProps> = ({
  entries,
  storeId,
  isOwner = true,
  isMobileApp = false,
  onCleared,
}) => {
  const [cat, setCat] = useState<'all' | ActivityCategory>('all');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((e) => {
      if (cat !== 'all' && e.category !== cat) return false;
      if (q) {
        return (
          e.title.toLowerCase().includes(q) ||
          e.detail.toLowerCase().includes(q) ||
          e.actor.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [entries, cat, query]);

  const handleClear = () => {
    clearActivityLog(storeId);
    onCleared?.();
  };

  return (
    <div
      className={`mx-auto w-full ${
        isMobileApp ? 'max-w-[480px] px-3 py-3' : 'max-w-[980px] px-4 py-5 md:px-6'
      } flex flex-col gap-5 text-[#171D1C]`}
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-['Ubuntu',sans-serif] text-[22px] font-bold tracking-tight text-[#003734]">
            Activity &amp; Audit Log
          </h1>
          <p className="text-[13px] text-[#3D4948] mt-0.5">
            Bill, stock edit, audit adjustment, aur return actions ka clean timeline record.
          </p>
        </div>

        {isOwner && entries.length > 0 && (
          <button
            type="button"
            onClick={handleClear}
            className="min-h-[36px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-[#FFDAD6]/30 text-[#93000A] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 size={14} />
            <span>Clear Log</span>
          </button>
        )}
      </div>

      <div className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search
            size={16}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search action, staff name, invoice..."
            className="w-full h-11 pl-9 pr-3 rounded-xl border border-slate-200 bg-white text-[13.5px] focus:border-[#006763] focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {CAT_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setCat(opt.id)}
              className={`min-h-[38px] px-3 rounded-xl text-[12px] font-semibold border whitespace-nowrap cursor-pointer ${
                cat === opt.id
                  ? 'bg-[#003734] text-white border-[#003734]'
                  : 'bg-white text-[#3D4948] border-slate-200 hover:bg-slate-50'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl bg-white border border-slate-200 p-10 text-center flex flex-col items-center gap-2.5">
          <History size={34} className="text-[#006763]/55" />
          <div className="text-[15px] font-bold text-[#171D1C]">
            Abhi koi activity log nahi hai
          </div>
          <p className="text-[12.5px] text-[#3D4948]">
            Aage jo bhi sale, purchase, stock audit ya debit note banega, woh yahan apne aap record hoga.
          </p>
        </div>
      ) : (
        <div className="rounded-2xl bg-white border border-slate-200 divide-y divide-slate-100 overflow-hidden">
          {filtered.map((item) => (
            <div
              key={item.id}
              className="px-4 py-3 flex items-start justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[13.5px] font-semibold text-[#171D1C]">
                    {item.title}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-[#EAEFED] text-[#003734] font-mono text-[10px] font-bold uppercase">
                    {item.category}
                  </span>
                </div>
                <div className="text-[12px] text-[#3D4948] mt-0.5">{item.detail}</div>
                <div className="font-mono text-[10.5px] text-slate-400 mt-1">
                  {item.dateLabel} · {item.timeLabel} · {item.actor}
                </div>
              </div>
              {typeof item.amount === 'number' && Number.isFinite(item.amount) && (
                <div className="font-mono text-[13.5px] font-bold text-[#171D1C] shrink-0 tabular-nums">
                  {formatINR(item.amount, false)}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
