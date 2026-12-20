import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Plus,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import { Medicine } from '../types/pharmacy';
import { analyzeDrugSafety } from '../utils/drugSafety';

interface DrugSafetyViewProps {
  medicines: Medicine[];
  isMobileApp?: boolean;
}

export const DrugSafetyView: React.FC<DrugSafetyViewProps> = ({
  medicines,
  isMobileApp = false,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const selectedMeds = useMemo(
    () =>
      selectedIds
        .map((id) => medicines.find((m) => m.id === id))
        .filter((m): m is Medicine => Boolean(m)),
    [selectedIds, medicines]
  );

  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return medicines
      .filter(
        (m) =>
          !selectedIds.includes(m.id) &&
          (m.name.toLowerCase().includes(q) || m.salt.toLowerCase().includes(q))
      )
      .slice(0, 8);
  }, [query, medicines, selectedIds]);

  const alerts = useMemo(() => analyzeDrugSafety(selectedMeds), [selectedMeds]);

  const addMedicine = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    setQuery('');
  };

  return (
    <div
      className={`mx-auto w-full ${
        isMobileApp ? 'max-w-[480px] px-3 py-3' : 'max-w-[920px] px-4 py-5 md:px-6'
      } flex flex-col gap-5 text-[#171D1C]`}
    >
      <div>
        <h1 className="font-['Ubuntu',sans-serif] text-[22px] font-bold tracking-tight text-[#003734]">
          Salt Safety &amp; Interaction Check
        </h1>
        <p className="text-[13px] text-[#3D4948] mt-0.5">
          Do ya zyada dawai select karke duplicate salt (overdose risk) ya risky combination turant check karein.
        </p>
      </div>

      {/* Clean Search Picker */}
      <div className="rounded-2xl bg-white border border-slate-200 p-4 flex flex-col gap-3">
        <div className="relative">
          <Search
            size={16}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Dawai ya salt search karein (e.g. Dolo, Zerodol, Pantoprazole)..."
            className="w-full h-11 pl-9 pr-3 rounded-xl border border-slate-200 bg-[#F6FAF9] text-[13.5px] focus:bg-white focus:border-[#006763] focus:outline-none"
          />
        </div>

        {suggestions.length > 0 && (
          <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 overflow-hidden">
            {suggestions.map((med) => (
              <button
                key={med.id}
                type="button"
                onClick={() => addMedicine(med.id)}
                className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-[#F6FAF9] cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold text-[#171D1C] truncate">
                    {med.name}
                  </div>
                  <div className="text-[11.5px] text-[#3D4948] truncate">
                    {med.salt || 'Salt missing'}
                  </div>
                </div>
                <Plus size={16} className="text-[#006763] shrink-0" />
              </button>
            ))}
          </div>
        )}

        {selectedMeds.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {selectedMeds.map((m) => (
              <div
                key={m.id}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#E6F3F1] border border-[#006763]/25 text-[#003734] text-[12.5px] font-semibold"
              >
                <span>{m.name}</span>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedIds((prev) => prev.filter((id) => id !== m.id))
                  }
                  aria-label={`Remove ${m.name}`}
                  className="text-[#003734]/70 hover:text-[#93000A] cursor-pointer"
                >
                  <X size={14} />
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="text-[11.5px] font-semibold text-[#3D4948] underline cursor-pointer ml-1"
            >
              Clear All
            </button>
          </div>
        )}
      </div>

      {/* Results Area */}
      {selectedMeds.length < 2 ? (
        <div className="rounded-2xl bg-white border border-slate-200 p-10 text-center flex flex-col items-center gap-2.5">
          <ShieldAlert size={36} className="text-[#006763]/55" />
          <div className="text-[15px] font-bold text-[#171D1C]">
            Kam se kam 2 dawai add karein
          </div>
          <p className="text-[12.5px] text-[#3D4948] max-w-md">
            Ye check aapke POS Billing cart mein bhi automatically chalta hai jab ek bill mein multiple medicines add hoti hain.
          </p>
        </div>
      ) : alerts.length === 0 ? (
        <div className="rounded-2xl bg-[#F0FDF4] border border-[#86EFAC] p-6 flex items-start gap-3">
          <CheckCircle2 size={24} className="text-[#15803D] shrink-0 mt-0.5" />
          <div>
            <div className="text-[15px] font-bold text-[#14532D]">
              Koi duplicate salt ya common interaction nahi mila
            </div>
            <p className="text-[12.5px] text-[#14532D]/85 mt-1">
              Selected medicines ke active salts mein koi major overlap detect nahi hua. Final dosing doctor ke prescription ke hisaab se hi dein.
            </p>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {alerts.map((al) => (
            <div
              key={al.id}
              className={`rounded-2xl border p-4 flex items-start gap-3 ${
                al.severity === 'high'
                  ? 'bg-[#FFDAD6]/45 border-[#F5B7B1] text-[#93000A]'
                  : al.severity === 'moderate'
                  ? 'bg-[#FEF3C7]/65 border-[#FCD34D] text-[#78350F]'
                  : 'bg-[#E6F3F1]/70 border-[#006763]/30 text-[#003734]'
              }`}
            >
              <AlertTriangle size={20} className="shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-[14.5px] font-bold">{al.title}</div>
                <p className="text-[12.5px] mt-1 leading-relaxed opacity-90">{al.detail}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-xl bg-white border border-slate-200 px-3.5 py-2.5 text-[11.5px] text-[#3D4948]">
        <strong>Note:</strong> Ye ek quick pharmacist screening tool hai — clinical decisions ke liye hamesha doctor ke prescription aur standard reference se confirm karein.
      </div>
    </div>
  );
};
