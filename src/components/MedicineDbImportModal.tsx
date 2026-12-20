import React, { useEffect, useRef, useState } from 'react';
import {
  getMasterCatalogSummary,
  subscribeMedicineMasterUpdates,
} from '../data/indianMedicineMaster';
import {
  clearImportedMedicineDb,
  importMedicineCatalogFile,
  ImportProgress,
} from '../utils/importedMedicineDb';

interface MedicineDbImportModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const MedicineDbImportModal: React.FC<MedicineDbImportModalProps> = ({
  isOpen,
  onClose,
}) => {
  const [summary, setSummary] = useState(() => getMasterCatalogSummary());
  const [importMode, setImportMode] = useState<'replace' | 'merge'>('replace');
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return undefined;
    setSummary(getMasterCatalogSummary());
    return subscribeMedicineMasterUpdates(() => {
      setSummary(getMasterCatalogSummary());
    });
  }, [isOpen]);

  if (!isOpen) return null;

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setSuccessMsg(null);
    setProgress({ phase: 'reading', pct: 5, parsedCount: 0 });
    try {
      const result = await importMedicineCatalogFile(file, importMode, (p) => {
        setProgress(p);
      });
      setSummary(getMasterCatalogSummary());
      setSuccessMsg(
        `Imported ${result.count.toLocaleString('en-IN')} medicines from "${result.sourceName}". Ready for instant offline search in Add Item & Purchase!`
      );
      setProgress(null);
    } catch (err: unknown) {
      setProgress(null);
      setError(err instanceof Error ? err.message : 'Failed to import medicine database file.');
    }
  };

  const handleDownloadSampleCsv = () => {
    const sample = [
      'name,manufacturer_name,short_composition1,short_composition2,pack_size_label,price(₹),type,gst',
      'Dolo 650 Tablet,Micro Labs,Paracetamol (650mg),,strip of 15 tablets,33.76,tablet,12',
      'Pan-D Capsule PR,Alkem Laboratories,Pantoprazole (40mg),Domperidone (30mg),strip of 15 capsules,199.00,capsule,12',
      'Augmentin 625 Duo Tablet,GlaxoSmithKline,Amoxycillin (500mg),Clavulanic Acid (125mg),strip of 10 tablets,201.71,tablet,12',
      'Liv.52 Syrup 200ml,Himalaya Wellness,Himsra + Kasani + Kakamachi,,bottle of 200 ml syrup,175.00,syrup,12',
    ].join('\n');
    const blob = new Blob([sample], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'medicine_master_sample_template.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleClear = async () => {
    setError(null);
    setSuccessMsg(null);
    await clearImportedMedicineDb();
    setSummary(getMasterCatalogSummary());
    setSuccessMsg('Cleared imported CSV catalog. Built-in and learned medicines remain active.');
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-900/55 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Import Medicine Master Database"
      onClick={(e) => {
        if (e.target === e.currentTarget && !progress) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[92vh] bg-white rounded-xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#002845] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-[16px] font-bold truncate">
              Medicine Master Database &amp; CSV Import
            </h2>
            <p className="text-[11.5px] text-white/75 truncate">
              Import up to 2,50,000+ Indian medicines (CSV / JSON) for instant offline lookup
            </p>
          </div>
          <button
            type="button"
            disabled={Boolean(progress)}
            onClick={onClose}
            aria-label="Close Medicine Database Importer"
            className="w-9 h-9 rounded-lg hover:bg-white/10 flex items-center justify-center cursor-pointer disabled:opacity-40 shrink-0"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5 flex flex-col gap-4">
          {/* Active Catalog Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div className="text-[11px] font-mono text-slate-500">TOTAL CATALOG</div>
              <div className="text-[18px] font-bold text-[#002845] font-mono tabular-nums mt-0.5">
                {summary.totalCount.toLocaleString('en-IN')}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div className="text-[11px] font-mono text-slate-500">BUILT-IN CORE</div>
              <div className="text-[18px] font-bold text-slate-800 font-mono tabular-nums mt-0.5">
                {summary.builtinCount.toLocaleString('en-IN')}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div className="text-[11px] font-mono text-slate-500">IMPORTED CSV</div>
              <div className="text-[18px] font-bold text-[#006c49] font-mono tabular-nums mt-0.5">
                {summary.imported.count.toLocaleString('en-IN')}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div className="text-[11px] font-mono text-slate-500">SAVED / ONLINE</div>
              <div className="text-[18px] font-bold text-slate-800 font-mono tabular-nums mt-0.5">
                {summary.learnedCount.toLocaleString('en-IN')}
              </div>
            </div>
          </div>

          {summary.imported.count > 0 && (
            <div className="px-3.5 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 flex flex-wrap items-center justify-between gap-2">
              <div className="text-[12px] text-[#006c49] font-medium">
                Active Imported File: <strong>{summary.imported.sourceName}</strong> (
                {summary.imported.count.toLocaleString('en-IN')} medicines indexed offline)
              </div>
              <button
                type="button"
                disabled={Boolean(progress)}
                onClick={() => void handleClear()}
                className="px-2.5 py-1 rounded border border-red-300 bg-white text-red-700 font-mono text-[11px] font-bold cursor-pointer hover:bg-red-50"
              >
                Clear Imported DB
              </button>
            </div>
          )}

          {/* Where to get a full Indian Medicine Database */}
          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 flex flex-col gap-2">
            <div className="text-[13px] font-bold text-slate-900">
              Where to get the full Indian Medicine Database (Free CSV):
            </div>
            <ol className="text-[12.5px] text-slate-700 space-y-1.5 list-decimal pl-4">
              <li>
                <strong>Kaggle — &ldquo;A-Z Medicine Dataset of India&rdquo; (2,53,973 medicines):</strong>{' '}
                Search this exact dataset on <span className="font-mono">kaggle.com</span>, download{' '}
                <span className="font-mono">A_Z_medicines_dataset_of_India.csv</span>, and upload it directly below. Our importer auto-maps <span className="font-mono">name</span>, <span className="font-mono">manufacturer_name</span>, <span className="font-mono">short_composition1/2</span>, <span className="font-mono">pack_size_label</span>, and <span className="font-mono">price(₹)</span>.
              </li>
              <li>
                <strong>Jan Aushadhi (PMBJP) / Distributor Item Sheet:</strong>{' '}
                Open any Excel sheet from your wholesaler, Marg, or Vyapar, click <strong>Save As → CSV</strong>, and upload it here.
              </li>
            </ol>
            <div className="pt-1 flex items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadSampleCsv}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 font-mono text-[11.5px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]">download</span>
                <span>Download Sample CSV Template</span>
              </button>
            </div>
          </div>

          {/* Import Mode + Dropzone */}
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[12px] font-mono font-bold text-slate-700">
                UPLOAD MEDICINE FILE (.CSV, .TSV, .JSON)
              </span>
              <div className="flex items-center gap-1 bg-slate-100 rounded-lg p-1">
                <button
                  type="button"
                  onClick={() => setImportMode('replace')}
                  className={`px-2.5 py-1 rounded-md font-mono text-[11px] font-bold cursor-pointer ${
                    importMode === 'replace'
                      ? 'bg-[#002845] text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Replace Imported
                </button>
                <button
                  type="button"
                  onClick={() => setImportMode('merge')}
                  className={`px-2.5 py-1 rounded-md font-mono text-[11px] font-bold cursor-pointer ${
                    importMode === 'merge'
                      ? 'bg-[#002845] text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Merge / Append
                </button>
              </div>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                if (!progress) void handleFile(e.dataTransfer.files?.[0]);
              }}
              className={`p-6 rounded-xl border-2 border-dashed text-center transition-colors ${
                dragActive
                  ? 'border-[#006c49] bg-emerald-50/70'
                  : 'border-slate-300 bg-slate-50/60 hover:border-[#002845]/50'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.tsv,.txt,.json,text/csv,application/json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  void handleFile(f);
                }}
              />
              {progress ? (
                <div className="flex flex-col items-center gap-2">
                  <div className="text-[13.5px] font-bold text-[#002845]">
                    {progress.phase === 'reading' && 'Reading file...'}
                    {progress.phase === 'parsing' &&
                      `Parsing medicines (${progress.parsedCount.toLocaleString('en-IN')} rows)...`}
                    {progress.phase === 'indexing' &&
                      `Building fast search index (${progress.parsedCount.toLocaleString('en-IN')} medicines)...`}
                    {progress.phase === 'saving' &&
                      `Saving offline database (${progress.parsedCount.toLocaleString('en-IN')} medicines)...`}
                  </div>
                  <div className="w-full max-w-sm h-2 rounded-full bg-slate-200 overflow-hidden">
                    <div
                      className="h-full bg-[#006c49] transition-all duration-150"
                      style={{ width: `${progress.pct}%` }}
                    />
                  </div>
                  <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                    {progress.pct}%
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2">
                  <span className="material-symbols-outlined text-[32px] text-[#002845]">
                    upload_file
                  </span>
                  <div className="text-[13.5px] font-semibold text-slate-900">
                    Drop your Medicine CSV / JSON file here
                  </div>
                  <div className="text-[11.5px] text-slate-500">
                    Supports Kaggle 2,53,973 Indian Medicine CSV, Jan Aushadhi CSV, or Marg/Excel CSV
                  </div>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="mt-1 px-4 py-2 rounded-lg bg-[#006c49] hover:bg-[#005237] text-white font-mono text-[12px] font-bold cursor-pointer"
                  >
                    Select CSV / JSON File
                  </button>
                </div>
              )}
            </div>
          </div>

          {error && (
            <div className="px-3.5 py-2.5 rounded-lg bg-red-50 border border-red-200 text-red-800 text-[12.5px] font-medium">
              {error}
            </div>
          )}

          {successMsg && (
            <div className="px-3.5 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[#006c49] text-[12.5px] font-semibold">
              {successMsg}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
