import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  FileImage,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  ShoppingCart,
  Sparkles,
  X,
  ZoomIn,
} from 'lucide-react';
import { Medicine, MedicineBatch } from '../types/pharmacy';
import { formatINR } from '../utils/billing';
import {
  enhancePrescriptionImageForOcr,
  prepareRawImageForCropper,
  rotateImageUrl90,
} from '../utils/documentScanner';
import {
  RxAnalysisResult,
  RxExtractedItem,
  RxMatchResult,
  RxStockCandidate,
  analyzePrescriptionApi,
  checkAlternativesInStock,
  matchRxItemToStock,
} from '../utils/rxMatcher';
import { useScreenWakeLock } from '../hooks/useScreenWakeLock';
import {
  DRAFT_KEYS,
  clearDraft,
  loadDraft,
  saveDraft,
  usePageHideFlush,
} from '../utils/draftStorage';
import { useBackInterceptor } from '../utils/backNavigation';

interface RxScannerDraftPayload {
  result: RxAnalysisResult | null;
  items: RxExtractedItem[];
  addedBatchIds: Record<string, number>;
  savedAt: string;
}

interface PrescriptionScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  medicines: Medicine[];
  batches: MedicineBatch[];
  onAddToCart: (medicineId: string, batchId: string, strips?: number) => void;
  onGoToBilling: () => void;
  onOpenSaltFinderWithQuery?: (query: string) => void;
  isMobileApp?: boolean;
}

export const PrescriptionScannerModal: React.FC<PrescriptionScannerModalProps> = ({
  isOpen,
  onClose,
  medicines,
  batches,
  onAddToCart,
  onGoToBilling,
  onOpenSaltFinderWithQuery,
  isMobileApp = false,
}) => {
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const [photoDataUrl, setPhotoDataUrl] = useState<string>('');
  const [photoBase64, setPhotoBase64] = useState<string>('');
  const [photoMimeType, setPhotoMimeType] = useState<string>('image/jpeg');
  const [enhancedDataUrl, setEnhancedDataUrl] = useState<string>('');
  const [enhancedBase64, setEnhancedBase64] = useState<string>('');
  const [previewMode, setPreviewMode] = useState<'original' | 'enhanced'>('original');
  const [analyzing, setAnalyzing] = useState(false);
  const [activeReadMode, setActiveReadMode] = useState<'standard' | 'deep'>('standard');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<RxAnalysisResult | null>(() => {
    const saved = loadDraft<RxScannerDraftPayload>(DRAFT_KEYS.RX_SCANNER_DRAFT);
    return saved?.result ?? null;
  });
  const [items, setItems] = useState<RxExtractedItem[]>(() => {
    const saved = loadDraft<RxScannerDraftPayload>(DRAFT_KEYS.RX_SCANNER_DRAFT);
    return Array.isArray(saved?.items) ? saved.items : [];
  });
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editDraftName, setEditDraftName] = useState('');
  const [editDraftSalt, setEditDraftSalt] = useState('');
  const [addedBatchIds, setAddedBatchIds] = useState<Record<string, number>>(() => {
    const saved = loadDraft<RxScannerDraftPayload>(DRAFT_KEYS.RX_SCANNER_DRAFT);
    return saved?.addedBatchIds && typeof saved.addedBatchIds === 'object' ? saved.addedBatchIds : {};
  });
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [zoomOpen, setZoomOpen] = useState(false);
  const [mobileShowPhoto, setMobileShowPhoto] = useState(false);

  // Keep phone screen awake while reading or reviewing a prescription
  useScreenWakeLock(isOpen && (analyzing || items.length > 0));

  const persistRxDraftNow = () => {
    if (!result && items.length === 0) return;
    saveDraft<RxScannerDraftPayload>(DRAFT_KEYS.RX_SCANNER_DRAFT, {
      result,
      items,
      addedBatchIds,
      savedAt: new Date().toISOString(),
    });
  };

  useEffect(() => {
    if (!isOpen) return;
    if (!result && items.length === 0) return;
    persistRxDraftNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, result, items, addedBatchIds]);

  usePageHideFlush(persistRxDraftNow, isOpen);

  useBackInterceptor(isOpen && mobileShowPhoto, () => setMobileShowPhoto(false));
  useBackInterceptor(isOpen && zoomOpen, () => setZoomOpen(false));

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (zoomOpen) {
          setZoomOpen(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, zoomOpen, onClose]);

  const matchesById = useMemo(() => {
    const map = new Map<string, RxMatchResult>();
    for (const item of items) {
      map.set(item.id, matchRxItemToStock(item, medicines, batches));
    }
    return map;
  }, [items, medicines, batches]);

  const altStockByItemId = useMemo(() => {
    const map = new Map<string, Record<string, { inStock: boolean; stockName?: string }>>();
    for (const item of items) {
      if (item.possibleAlternatives.length > 0) {
        map.set(item.id, checkAlternativesInStock(item.possibleAlternatives, medicines, batches));
      }
    }
    return map;
  }, [items, medicines, batches]);

  // Prioritize active-stock medicine names as lightweight spelling hints for ambiguous cursive ink
  const catalogHints = useMemo(() => {
    const stockMedIds = new Set<string>();
    for (const b of batches) {
      if (
        (b.status === 'active' || b.status === 'clearance') &&
        (b.stripsInStock > 0 || b.looseTabsInStock > 0)
      ) {
        stockMedIds.add(b.medicineId);
      }
    }
    const sorted = [...medicines].sort((a, b) => {
      const aIn = stockMedIds.has(a.id) ? 0 : 1;
      const bIn = stockMedIds.has(b.id) ? 0 : 1;
      if (aIn !== bIn) return aIn - bIn;
      return a.name.localeCompare(b.name);
    });
    const out: string[] = [];
    const seen = new Set<string>();
    for (const m of sorted) {
      const clean = m.name.trim();
      if (!clean) continue;
      const k = clean.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(clean);
      if (out.length >= 140) break;
    }
    return out;
  }, [medicines, batches]);

  const summary = useMemo(() => {
    let exactBrand = 0;
    let saltSub = 0;
    let partial = 0;
    let missing = 0;
    let addableCount = 0;

    for (const item of items) {
      const m = matchesById.get(item.id);
      if (!m) {
        missing += 1;
        continue;
      }
      if (m.status === 'exact-brand-in-stock') {
        exactBrand += 1;
        if (m.bestInStock?.bestBatch) addableCount += 1;
      } else if (m.status === 'salt-match-in-stock') {
        saltSub += 1;
        if (m.bestInStock?.bestBatch) addableCount += 1;
      } else if (m.status === 'partial-salt-in-stock') {
        partial += 1;
      } else {
        missing += 1;
      }
    }
    return { total: items.length, exactBrand, saltSub, partial, missing, addableCount };
  }, [items, matchesById]);

  const totalAddedUnits = useMemo(
    () => Object.values(addedBatchIds).reduce((sum, n) => sum + n, 0),
    [addedBatchIds]
  );

  if (!isOpen) return null;

  const runAnalysis = async (
    base64: string,
    mimeType: string,
    enhBase64?: string,
    mode: 'standard' | 'deep' = 'standard'
  ) => {
    setAnalyzing(true);
    setActiveReadMode(mode);
    setErrorMsg(null);
    setEditingItemId(null);
    try {
      const data = await analyzePrescriptionApi({
        imageBase64: base64,
        mimeType,
        enhancedImageBase64: enhBase64 || undefined,
        enhancedMimeType: enhBase64 ? 'image/jpeg' : undefined,
        mode,
        catalogHints,
      });
      setResult(data);
      setItems(data.items ?? []);
      if (!data.items || data.items.length === 0) {
        setErrorMsg(
          'Is photo mein koi dawai saaf nahi mili. Roshni mein seedhi aur clear photo khinchein ya "Deep Read" try karein.'
        );
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Prescription padhne mein dikkat aayi. Kripya dubara try karein.'
      );
    } finally {
      setAnalyzing(false);
    }
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setErrorMsg(null);
    setResult(null);
    setItems([]);
    setAddedBatchIds({});
    setMobileShowPhoto(false);
    setPreviewMode('original');

    try {
      const prepared = await prepareRawImageForCropper(file, 2200, 0.92);
      setPhotoDataUrl(prepared.dataUrl);
      setPhotoBase64(prepared.base64);
      setPhotoMimeType(prepared.mimeType);

      let nextEnhBase64 = '';
      try {
        const enh = await enhancePrescriptionImageForOcr(prepared.dataUrl, 2200);
        setEnhancedDataUrl(enh.dataUrl);
        setEnhancedBase64(enh.base64);
        nextEnhBase64 = enh.base64;
      } catch {
        setEnhancedDataUrl('');
        setEnhancedBase64('');
      }

      await runAnalysis(prepared.base64, prepared.mimeType, nextEnhBase64, 'standard');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Selected photo load nahi ho payi.'
      );
    }
  };

  const handleRotateAndRescan = async (quarterTurns = 1) => {
    if (!photoDataUrl || analyzing) return;
    try {
      const steps = Math.max(1, Math.min(3, quarterTurns));
      let curUrl = photoDataUrl;
      for (let s = 0; s < steps; s++) {
        const rotated = await rotateImageUrl90(curUrl, true);
        curUrl = rotated.dataUrl;
      }
      const commaIdx = curUrl.indexOf(',');
      const nextBase64 = commaIdx >= 0 ? curUrl.slice(commaIdx + 1) : curUrl;
      setPhotoDataUrl(curUrl);
      setPhotoBase64(nextBase64);
      setPhotoMimeType('image/jpeg');

      let nextEnhBase64 = '';
      try {
        const enh = await enhancePrescriptionImageForOcr(curUrl, 2200);
        setEnhancedDataUrl(enh.dataUrl);
        setEnhancedBase64(enh.base64);
        nextEnhBase64 = enh.base64;
      } catch {
        setEnhancedDataUrl('');
        setEnhancedBase64('');
      }

      await runAnalysis(nextBase64, 'image/jpeg', nextEnhBase64, activeReadMode);
    } catch {
      setErrorMsg('Photo rotate nahi ho payi.');
    }
  };

  const handleAddCandidate = (candidate: RxStockCandidate) => {
    if (!candidate.bestBatch) return;
    onAddToCart(candidate.medicine.id, candidate.bestBatch.id, 1);
    const batchId = candidate.bestBatch.id;
    setAddedBatchIds((prev) => ({
      ...prev,
      [batchId]: (prev[batchId] ?? 0) + 1,
    }));
  };

  const handleAddAllMatched = () => {
    const seenBatchIds = new Set<string>();
    for (const item of items) {
      const m = matchesById.get(item.id);
      if (!m) continue;
      if (
        (m.status === 'exact-brand-in-stock' || m.status === 'salt-match-in-stock') &&
        m.bestInStock?.bestBatch
      ) {
        const bId = m.bestInStock.bestBatch.id;
        if (seenBatchIds.has(bId)) continue;
        seenBatchIds.add(bId);
        handleAddCandidate(m.bestInStock);
      }
    }
  };

  const handleCopyText = (key: string, text: string) => {
    if (!text.trim()) return;
    void navigator.clipboard?.writeText(text.trim()).catch(() => undefined);
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((cur) => (cur === key ? null : cur));
    }, 1600);
  };

  const handleApplyAlternative = (itemId: string, altName: string) => {
    setItems((prev) =>
      prev.map((it) =>
        it.id === itemId
          ? {
              ...it,
              medicineName: altName,
              confidence: 'medium',
            }
          : it
      )
    );
  };

  const startEditItem = (item: RxExtractedItem) => {
    setEditingItemId(item.id);
    setEditDraftName(item.medicineName);
    setEditDraftSalt(item.salt);
  };

  const saveEditItem = (itemId: string) => {
    const nextName = editDraftName.trim();
    const nextSalt = editDraftSalt.trim();
    setItems((prev) =>
      prev.map((it) =>
        it.id === itemId
          ? {
              ...it,
              medicineName: nextName || it.medicineName,
              salt: nextSalt,
              confidence: 'high',
            }
          : it
      )
    );
    setEditingItemId(null);
  };

  const handleReset = () => {
    clearDraft(DRAFT_KEYS.RX_SCANNER_DRAFT);
    setPhotoDataUrl('');
    setPhotoBase64('');
    setEnhancedDataUrl('');
    setEnhancedBase64('');
    setPreviewMode('original');
    setActiveReadMode('standard');
    setResult(null);
    setItems([]);
    setErrorMsg(null);
    setAddedBatchIds({});
    setEditingItemId(null);
    setZoomOpen(false);
  };

  const renderConfidenceBadge = (conf: RxExtractedItem['confidence']) => {
    if (conf === 'high') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#DCFCE7] text-[#14532D] text-[10.5px] font-bold shrink-0">
          <CheckCircle2 size={11} />
          Clear
        </span>
      );
    }
    if (conf === 'low') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FFDAD6] text-[#93000A] text-[10.5px] font-bold shrink-0">
          <AlertTriangle size={11} />
          Unclear
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FEF3C7] text-[#78350F] text-[10.5px] font-bold shrink-0">
        <AlertTriangle size={11} />
        Check
      </span>
    );
  };

  const renderCandidateRow = (candidate: RxStockCandidate, isPrimary: boolean) => {
    const batch = candidate.bestBatch;
    const qtyLabel =
      candidate.totalStrips > 0 && candidate.totalLooseTabs > 0
        ? `${candidate.totalStrips}P + ${candidate.totalLooseTabs}T`
        : candidate.totalStrips > 0
        ? `${candidate.totalStrips} Pack`
        : candidate.totalLooseTabs > 0
        ? `${candidate.totalLooseTabs} Tab`
        : '0 Stock';

    const addedCount = batch ? addedBatchIds[batch.id] ?? 0 : 0;
    const retailRate = batch ? (batch.baseRate > 0 ? batch.baseRate : batch.mrp) : 0;

    return (
      <div
        key={`${candidate.medicine.id}-${batch?.id ?? 'none'}`}
        className={`rounded-xl border px-3 py-2.5 flex flex-col gap-2 ${
          !candidate.inStock
            ? 'bg-slate-50 border-slate-200'
            : candidate.matchType === 'brand'
            ? isPrimary
              ? 'bg-[#F0FDF4] border-[#86EFAC]'
              : 'bg-white border-[#86EFAC]/80'
            : candidate.matchType === 'exact-salt'
            ? isPrimary
              ? 'bg-[#E6F3F1]/75 border-[#006763]/40'
              : 'bg-white border-[#006763]/30'
            : 'bg-[#FFFBEB] border-[#FCD34D]'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[14.5px] font-bold text-[#171D1C] leading-tight">
                {candidate.medicine.name}
              </span>
              {candidate.matchType === 'brand' && candidate.inStock && (
                <span className="px-1.5 py-0.5 rounded bg-[#15803D] text-white text-[10px] font-bold">
                  Brand Match
                </span>
              )}
              {candidate.matchType === 'exact-salt' && candidate.inStock && (
                <span className="px-1.5 py-0.5 rounded bg-[#006763] text-white text-[10px] font-bold">
                  Same Salt
                </span>
              )}
              {candidate.matchType === 'partial-salt' && candidate.inStock && (
                <span className="px-1.5 py-0.5 rounded bg-[#B45309] text-white text-[10px] font-bold">
                  Verify Strength
                </span>
              )}
            </div>
            <div className="text-[11.5px] text-[#3D4948] mt-0.5 line-clamp-1">
              {candidate.medicine.salt}
            </div>
            <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 mt-1 font-mono text-[11px] text-[#3D4948] tabular-nums">
              <span>{candidate.medicine.manufacturer}</span>
              <span aria-hidden="true">·</span>
              <span>Rack {candidate.medicine.rack}</span>
              {batch && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Exp {batch.expiry}</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span className={candidate.inStock ? 'font-bold text-[#15803D]' : 'font-bold text-[#BA1A1A]'}>
                {qtyLabel}
              </span>
            </div>
          </div>

          {candidate.inStock && batch && (
            <div className="flex flex-col items-end gap-1.5 shrink-0">
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-[11px] text-slate-500 line-through tabular-nums">
                  {formatINR(batch.mrp, false)}
                </span>
                <span className="px-2 py-0.5 rounded-md bg-[#DCFCE7] border border-[#86EFAC] text-[#14532D] font-mono text-[13.5px] font-extrabold tabular-nums">
                  {formatINR(retailRate, retailRate % 1 !== 0)}
                </span>
              </div>
              <button
                type="button"
                onClick={() => handleAddCandidate(candidate)}
                className={`min-h-[34px] px-3 rounded-lg text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                  addedCount > 0
                    ? 'bg-[#15803D] text-white'
                    : 'bg-[#006763] hover:bg-[#003734] text-white'
                }`}
              >
                {addedCount > 0 ? <Check size={14} /> : <Plus size={14} />}
                <span>{addedCount > 0 ? `Added (${addedCount})` : '+ Bill'}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="no-print fixed inset-0 z-50 flex items-end md:items-center justify-center bg-slate-950/60 md:backdrop-blur-xs">
      {/* Hidden native camera + gallery file inputs (best focus & resolution for doctor handwriting) */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFileSelected}
        className="sr-only"
        aria-label="Capture prescription photo with camera"
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileSelected}
        className="sr-only"
        aria-label="Upload prescription photo from gallery"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="AI Prescription Reader"
        className={`relative w-full ${
          isMobileApp
            ? 'max-w-[480px] h-[94dvh] rounded-t-3xl'
            : 'md:max-w-5xl h-[94dvh] md:h-[88vh] rounded-t-3xl md:rounded-2xl'
        } bg-[#F6FAF9] border border-[#BCC9C7] shadow-2xl flex flex-col overflow-hidden`}
      >
        {/* Header */}
        <div className="px-4 py-3 bg-[#006763] text-white flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <Sparkles size={19} />
            </span>
            <div className="min-w-0">
              <h2 className="font-['Ubuntu',sans-serif] text-[16px] font-bold leading-tight truncate">
                AI Prescription Reader (Rx Scan)
              </h2>
              <p className="text-[11px] text-white/85 truncate">
                Parcha padhein aur apna stock &amp; salt turant check karein
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {photoDataUrl && (
              <button
                type="button"
                onClick={handleReset}
                className="min-h-[34px] px-2.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[11.5px] font-semibold cursor-pointer whitespace-nowrap"
              >
                New Rx
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close prescription scanner"
              className="min-h-[36px] min-w-[36px] rounded-lg bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
            >
              <X size={19} />
            </button>
          </div>
        </div>

        {/* Body */}
        {!photoDataUrl ? (
          <div className="flex-1 overflow-y-auto p-5 flex flex-col items-center justify-center gap-5">
            <div className="w-full max-w-md rounded-2xl bg-white border border-dashed border-[#006763]/45 p-6 flex flex-col items-center text-center gap-4">
              <div className="w-16 h-16 rounded-2xl bg-[#E6F3F1] text-[#006763] flex items-center justify-center">
                <Camera size={32} />
              </div>
              <div>
                <h3 className="font-['Ubuntu',sans-serif] text-[19px] font-bold text-[#171D1C]">
                  Prescription ki Photo Upload Karein
                </h3>
                <p className="text-[13px] text-[#3D4948] mt-1.5 leading-relaxed">
                  Doctor ka haath se likha ya printed parcha upload karein. AI batayega ki kaunsi dawai aur salt likha hai — aur woh aapke stock mein hai ya nahi.
                </p>
              </div>

              <div className="w-full flex flex-col gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  className="w-full min-h-[48px] rounded-xl bg-[#006763] active:bg-[#003734] text-white text-[14.5px] font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <Camera size={19} />
                  <span>Camera se Photo Khinchein</span>
                </button>
                <button
                  type="button"
                  onClick={() => galleryInputRef.current?.click()}
                  className="w-full min-h-[44px] rounded-xl bg-[#F0F5F3] hover:bg-[#EAEFED] text-[#171D1C] border border-[#BCC9C7] text-[13.5px] font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <FileImage size={18} />
                  <span>Gallery / File se Upload</span>
                </button>
              </div>

              <div className="w-full pt-2 border-t border-slate-100 text-left text-[11.5px] text-[#3D4948] flex flex-col gap-1">
                <div className="font-bold text-[#003734]">Achhe result ke liye tips:</div>
                <div>• Parcha achhi roshni mein seedha rakhein aur poora frame mein lein</div>
                <div>• Blurred ya zyada door ki photo na lein — zoom pass rakhein</div>
              </div>
            </div>
          </div>
        ) : (
          <div
            className={`flex-1 min-h-0 flex ${
              isMobileApp ? 'flex-col overflow-y-auto' : 'flex-col md:flex-row overflow-hidden'
            }`}
          >
            {/* Photo Pane (side panel on Desktop, collapsible top bar on Mobile) */}
            <div
              className={`${
                isMobileApp
                  ? 'border-b border-[#BCC9C7] bg-white px-3.5 py-2.5 shrink-0'
                  : 'md:w-[360px] lg:w-[400px] border-b md:border-b-0 md:border-r border-[#BCC9C7] bg-white p-3.5 flex flex-col gap-2.5 shrink-0 overflow-y-auto'
              }`}
            >
              {isMobileApp ? (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setMobileShowPhoto((v) => !v)}
                      className="flex items-center gap-2 text-[12px] font-bold text-[#003734] cursor-pointer min-w-0"
                    >
                      <img
                        src={previewMode === 'enhanced' && enhancedDataUrl ? enhancedDataUrl : photoDataUrl}
                        alt="Prescription preview"
                        className="w-10 h-10 rounded-lg object-cover border border-[#BCC9C7] shrink-0"
                      />
                      <span className="truncate">
                        {mobileShowPhoto ? 'Hide Photo' : 'View Parcha'}
                      </span>
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={analyzing || !photoBase64}
                        onClick={() =>
                          void runAnalysis(photoBase64, photoMimeType, enhancedBase64, 'deep')
                        }
                        title="Deep Read (zyada accurate)"
                        className="min-h-[34px] px-2.5 rounded-lg bg-[#006763] hover:bg-[#003734] text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <Sparkles size={13} />
                        <span>Deep Read</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setZoomOpen(true)}
                        title="Zoom photo"
                        className="min-h-[34px] min-w-[34px] rounded-lg border border-[#BCC9C7] bg-[#F6FAF9] text-[#171D1C] flex items-center justify-center cursor-pointer"
                      >
                        <ZoomIn size={15} />
                      </button>
                      <button
                        type="button"
                        disabled={analyzing}
                        onClick={() => void handleRotateAndRescan(1)}
                        title="Rotate 90° & re-scan"
                        className="min-h-[34px] min-w-[34px] rounded-lg border border-[#BCC9C7] bg-[#F6FAF9] text-[#171D1C] flex items-center justify-center cursor-pointer disabled:opacity-50"
                      >
                        <RotateCw size={15} />
                      </button>
                    </div>
                  </div>
                  {mobileShowPhoto && (
                    <div className="flex flex-col gap-1.5">
                      {enhancedDataUrl && (
                        <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#EAEFED] border border-[#BCC9C7]">
                          <button
                            type="button"
                            onClick={() => setPreviewMode('original')}
                            className={`py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                              previewMode === 'original'
                                ? 'bg-white text-[#003734] shadow-2xs'
                                : 'text-[#3D4948]'
                            }`}
                          >
                            Original
                          </button>
                          <button
                            type="button"
                            onClick={() => setPreviewMode('enhanced')}
                            className={`py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                              previewMode === 'enhanced'
                                ? 'bg-white text-[#003734] shadow-2xs'
                                : 'text-[#3D4948]'
                            }`}
                          >
                            Ink Boost
                          </button>
                        </div>
                      )}
                      <div className="rounded-xl overflow-hidden border border-[#BCC9C7] bg-slate-900/5 max-h-60 flex items-center justify-center">
                        <img
                          src={previewMode === 'enhanced' && enhancedDataUrl ? enhancedDataUrl : photoDataUrl}
                          alt="Uploaded prescription"
                          onClick={() => setZoomOpen(true)}
                          className="w-full max-h-60 object-contain cursor-zoom-in"
                        />
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12.5px] font-bold text-[#171D1C]">
                      {previewMode === 'enhanced' && enhancedDataUrl
                        ? 'Ink Boost View'
                        : 'Original Prescription'}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setZoomOpen(true)}
                        className="px-2.5 py-1 rounded-lg border border-[#BCC9C7] bg-[#F6FAF9] hover:bg-[#EAEFED] text-[#171D1C] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <ZoomIn size={13} />
                        Zoom
                      </button>
                      <button
                        type="button"
                        disabled={analyzing}
                        onClick={() => void handleRotateAndRescan(1)}
                        className="px-2.5 py-1 rounded-lg border border-[#BCC9C7] bg-[#F6FAF9] hover:bg-[#EAEFED] text-[#171D1C] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <RotateCw size={13} />
                        Rotate
                      </button>
                    </div>
                  </div>
                  {enhancedDataUrl && (
                    <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#EAEFED] border border-[#BCC9C7]">
                      <button
                        type="button"
                        onClick={() => setPreviewMode('original')}
                        className={`py-1 rounded-md text-[11.5px] font-bold cursor-pointer ${
                          previewMode === 'original'
                            ? 'bg-white text-[#003734] shadow-2xs'
                            : 'text-[#3D4948] hover:text-[#171D1C]'
                        }`}
                      >
                        Original Color
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewMode('enhanced')}
                        className={`py-1 rounded-md text-[11.5px] font-bold cursor-pointer ${
                          previewMode === 'enhanced'
                            ? 'bg-white text-[#003734] shadow-2xs'
                            : 'text-[#3D4948] hover:text-[#171D1C]'
                        }`}
                      >
                        Ink Boost
                      </button>
                    </div>
                  )}
                  <div className="flex-1 min-h-[180px] rounded-xl border border-[#BCC9C7] bg-slate-100 overflow-hidden flex items-center justify-center">
                    <img
                      src={previewMode === 'enhanced' && enhancedDataUrl ? enhancedDataUrl : photoDataUrl}
                      alt="Uploaded prescription"
                      onClick={() => setZoomOpen(true)}
                      className="w-full h-full max-h-[54vh] object-contain cursor-zoom-in"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={analyzing || !photoBase64}
                      onClick={() =>
                        void runAnalysis(photoBase64, photoMimeType, enhancedBase64, 'standard')
                      }
                      className="min-h-[38px] rounded-lg border border-[#BCC9C7] bg-white hover:bg-[#F0F5F3] text-[#171D1C] text-[12px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw size={14} className={analyzing && activeReadMode === 'standard' ? 'animate-spin' : ''} />
                      Re-Scan
                    </button>
                    <button
                      type="button"
                      disabled={analyzing || !photoBase64}
                      onClick={() =>
                        void runAnalysis(photoBase64, photoMimeType, enhancedBase64, 'deep')
                      }
                      className="min-h-[38px] rounded-lg bg-[#006763] hover:bg-[#003734] text-white text-[12px] font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Sparkles size={14} className={analyzing && activeReadMode === 'deep' ? 'animate-pulse' : ''} />
                      Deep Read
                    </button>
                  </div>
                </>
              )}
            </div>

            {/* Decoded Results & Stock Match Pane */}
            <div className="flex-1 min-w-0 overflow-y-auto p-3.5 md:p-4 flex flex-col gap-3">
              {analyzing && (
                <div className="rounded-2xl bg-white border border-[#006763]/30 p-8 flex flex-col items-center justify-center text-center gap-3">
                  <Loader2 size={34} className="animate-spin text-[#006763]" />
                  <div>
                    <div className="text-[15.5px] font-bold text-[#171D1C]">
                      {activeReadMode === 'deep'
                        ? 'AI gehrai se parcha padh raha hai...'
                        : 'AI parcha padh raha hai...'}
                    </div>
                    <div className="text-[12.5px] text-[#3D4948] mt-1">
                      {activeReadMode === 'deep'
                        ? 'Original + Ink Boost dono photo dhyan se match ho rahe hain'
                        : 'Handwriting decode karke aapke stock aur salt composition se match kar rahe hain'}
                    </div>
                  </div>
                </div>
              )}

              {!analyzing && errorMsg && (
                <div className="rounded-2xl bg-[#FFDAD6]/60 border border-[#F5B7B1] p-4 flex flex-col gap-3">
                  <div className="flex items-start gap-2.5 text-[#93000A]">
                    <AlertTriangle size={19} className="shrink-0 mt-0.5" />
                    <div className="text-[13px] font-semibold leading-snug">{errorMsg}</div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void runAnalysis(photoBase64, photoMimeType, enhancedBase64, 'deep')
                      }
                      className="min-h-[38px] px-3.5 rounded-lg bg-[#006763] text-white text-[12px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Sparkles size={14} />
                      Deep Read Try Karein
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void runAnalysis(photoBase64, photoMimeType, enhancedBase64, 'standard')
                      }
                      className="min-h-[38px] px-3.5 rounded-lg bg-white border border-[#BCC9C7] text-[#171D1C] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw size={14} />
                      Retry Scan
                    </button>
                    <button
                      type="button"
                      onClick={() => cameraInputRef.current?.click()}
                      className="min-h-[38px] px-3.5 rounded-lg bg-white border border-[#BCC9C7] text-[#171D1C] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Camera size={14} />
                      Clear Photo Khinchein
                    </button>
                  </div>
                </div>
              )}

              {!analyzing && result && (
                <>
                  {/* Auto-detected rotation suggestion */}
                  {result.needsRotation && (
                    <div className="rounded-xl bg-[#FEF3C7] border border-[#F59E0B] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-[12px] font-semibold text-[#78350F]">
                        <RotateCw size={15} className="shrink-0" />
                        <span>Parcha tedha/ulta lag raha hai — seedha karke dubara scan karein.</span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void handleRotateAndRescan(
                            result.rotationAngleHint ? Math.round(result.rotationAngleHint / 90) : 1
                          )
                        }
                        className="min-h-[32px] px-3 rounded-lg bg-[#B45309] hover:bg-[#92400E] text-white text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <RotateCw size={13} />
                        Rotate &amp; Scan
                      </button>
                    </div>
                  )}

                  {/* Difficult handwriting Deep Read suggestion */}
                  {(result.readQuality === 'difficult' ||
                    items.some((it) => it.confidence === 'low')) &&
                    result.readMode !== 'deep' && (
                      <div className="rounded-xl bg-[#E6F3F1] border border-[#006763]/35 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div className="text-[12px] font-semibold text-[#003734]">
                          Kuch handwriting mushkil hai — zyada sahi reading ke liye Deep Read chalayein.
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            void runAnalysis(photoBase64, photoMimeType, enhancedBase64, 'deep')
                          }
                          className="min-h-[32px] px-3 rounded-lg bg-[#006763] hover:bg-[#003734] text-white text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <Sparkles size={13} />
                          Deep Read
                        </button>
                      </div>
                    )}

                  {/* Doctor / Patient / Date metadata */}
                  {(result.doctorName || result.patientName || result.prescriptionDate || result.notes) && (
                    <div className="rounded-xl bg-white border border-[#BCC9C7] px-3.5 py-2.5 flex flex-col gap-1 text-[12px]">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[#171D1C] font-semibold">
                        {result.doctorName && <span>Doctor: {result.doctorName}</span>}
                        {result.patientName && <span>Patient: {result.patientName}</span>}
                        {result.prescriptionDate && (
                          <span className="font-mono text-[11px] text-[#3D4948]">
                            {result.prescriptionDate}
                          </span>
                        )}
                      </div>
                      {result.notes && (
                        <div className="text-[11.5px] text-[#3D4948]">{result.notes}</div>
                      )}
                    </div>
                  )}

                  {/* Summary Strip + Add All Available */}
                  {items.length > 0 && (
                    <div className="rounded-xl bg-white border border-[#BCC9C7] p-3 flex flex-wrap items-center justify-between gap-2.5">
                      <div className="flex flex-wrap items-center gap-2 text-[11.5px] font-bold">
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-800">
                          {summary.total} Total
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-[#DCFCE7] text-[#14532D]">
                          {summary.exactBrand} Brand Stock
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-[#E6F3F1] text-[#003734]">
                          {summary.saltSub} Same Salt
                        </span>
                        {summary.partial > 0 && (
                          <span className="px-2 py-0.5 rounded-md bg-[#FEF3C7] text-[#78350F]">
                            {summary.partial} Check
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded-md bg-[#FFDAD6] text-[#93000A]">
                          {summary.missing} Missing
                        </span>
                      </div>

                      {summary.addableCount > 0 && (
                        <button
                          type="button"
                          onClick={handleAddAllMatched}
                          className="min-h-[36px] px-3 rounded-lg bg-[#006763] hover:bg-[#003734] text-white text-[12px] font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <ShoppingCart size={14} />
                          <span>Add Available ({summary.addableCount})</span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* Prescription Items List */}
                  <div className="flex flex-col gap-3">
                    {items.map((item, idx) => {
                      const match = matchesById.get(item.id);
                      const isEditing = editingItemId === item.id;

                      return (
                        <article
                          key={item.id}
                          className="rounded-2xl bg-white border border-[#BCC9C7] p-3.5 flex flex-col gap-2.5"
                        >
                          {/* Top Line: Rx Number, Decoded Medicine, Confidence, Edit */}
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="w-5 h-5 rounded-full bg-[#006763] text-white font-mono text-[11px] font-bold flex items-center justify-center shrink-0">
                                  {idx + 1}
                                </span>
                                <h3 className="text-[16px] font-extrabold text-[#171D1C] leading-tight">
                                  {item.medicineName}
                                </h3>
                                {renderConfidenceBadge(item.confidence)}
                              </div>

                              <div className="mt-1.5 text-[12.5px] font-semibold text-[#003734]">
                                Composition:{' '}
                                {item.salt ? (
                                  <span>{item.salt}</span>
                                ) : (
                                  <span className="text-[#BA1A1A] font-normal italic">
                                    Salt unclear — tap edit to enter
                                  </span>
                                )}
                              </div>

                              <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11.5px] text-[#3D4948]">
                                <span className="font-mono bg-slate-100 px-1.5 py-0.5 rounded text-[10.5px]">
                                  Written: {item.writtenText}
                                </span>
                                {item.dosage && <span>• {item.dosage}</span>}
                                {item.duration && <span>• {item.duration}</span>}
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => (isEditing ? setEditingItemId(null) : startEditItem(item))}
                              title="Edit name or salt to re-check stock"
                              className="min-h-[32px] min-w-[32px] rounded-lg border border-[#BCC9C7] bg-[#F6FAF9] hover:bg-[#EAEFED] text-[#171D1C] flex items-center justify-center cursor-pointer shrink-0"
                            >
                              {isEditing ? <X size={14} /> : <Pencil size={14} />}
                            </button>
                          </div>

                          {/* Inline Edit Form (Instant 0ms stock re-matching) */}
                          {isEditing && (
                            <div className="rounded-xl bg-[#F0F5F3] border border-[#006763]/30 p-3 flex flex-col gap-2">
                              <input
                                type="text"
                                value={editDraftName}
                                onChange={(e) => setEditDraftName(e.target.value)}
                                placeholder="Correct medicine name (e.g. Augmentin 625)"
                                className="w-full h-9 px-3 rounded-lg border border-[#BCC9C7] bg-white text-[13px] font-semibold text-[#171D1C]"
                              />
                              <input
                                type="text"
                                value={editDraftSalt}
                                onChange={(e) => setEditDraftSalt(e.target.value)}
                                placeholder="Correct salt composition (e.g. Amoxycillin 500mg + Clavulanic Acid 125mg)"
                                className="w-full h-9 px-3 rounded-lg border border-[#BCC9C7] bg-white text-[12.5px] text-[#171D1C]"
                              />
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setEditingItemId(null)}
                                  className="px-3 py-1.5 rounded-lg border border-[#BCC9C7] bg-white text-[11.5px] font-semibold text-[#3D4948] cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  onClick={() => saveEditItem(item.id)}
                                  className="px-3 py-1.5 rounded-lg bg-[#006763] text-white text-[11.5px] font-bold cursor-pointer"
                                >
                                  Save &amp; Check Stock
                                </button>
                              </div>
                            </div>
                          )}

                          {/* Possible Alternative Readings (highlight alternatives that exist in stock) */}
                          {item.possibleAlternatives.length > 0 && (
                            <div className="flex items-center flex-wrap gap-1.5">
                              <span className="text-[11px] font-semibold text-[#78350F]">
                                Ya yeh ho sakta hai:
                              </span>
                              {item.possibleAlternatives.map((alt) => {
                                const altInfo = altStockByItemId.get(item.id)?.[alt];
                                const inStockAlt = Boolean(altInfo?.inStock);
                                return (
                                  <button
                                    key={alt}
                                    type="button"
                                    onClick={() => handleApplyAlternative(item.id, alt)}
                                    className={`px-2 py-0.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer border ${
                                      inStockAlt
                                        ? 'bg-[#DCFCE7] hover:bg-[#BBF7D0] text-[#14532D] border-[#86EFAC]'
                                        : 'bg-[#FEF3C7] hover:bg-[#FDE68A] text-[#78350F] border-[#FCD34D]'
                                    }`}
                                  >
                                    {inStockAlt && <Check size={11} className="shrink-0" />}
                                    <span>{alt}</span>
                                    {inStockAlt && (
                                      <span className="text-[9.5px] font-bold opacity-80">
                                        · Stock
                                      </span>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          {/* Stock Availability Section */}
                          <div className="pt-1 border-t border-slate-100 flex flex-col gap-2">
                            {match && match.candidates.length > 0 ? (
                              <>
                                <div className="text-[11.5px] font-bold flex items-center justify-between gap-2">
                                  {match.status === 'exact-brand-in-stock' && (
                                    <span className="text-[#15803D]">
                                      ✓ Aapke stock mein uplabdh hai (Brand Match)
                                    </span>
                                  )}
                                  {match.status === 'salt-match-in-stock' && (
                                    <span className="text-[#006763]">
                                      ✓ Exact brand nahi, par SAME COMPOSITION stock mein hai
                                    </span>
                                  )}
                                  {match.status === 'partial-salt-in-stock' && (
                                    <span className="text-[#B45309]">
                                      ⚠ Similar salt mila — strength / dose verify karein
                                    </span>
                                  )}
                                  {match.status === 'out-of-stock' && (
                                    <span className="text-[#BA1A1A]">
                                      ✗ Catalog mein hai, par abhi 0 stock hai
                                    </span>
                                  )}
                                </div>
                                {match.candidates.slice(0, 3).map((cand, cIdx) =>
                                  renderCandidateRow(cand, cIdx === 0)
                                )}
                              </>
                            ) : (
                              <div className="rounded-xl bg-[#FFDAD6]/35 border border-[#F5B7B1] px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="text-[12.5px] font-bold text-[#93000A]">
                                    ✗ Stock mein nahi mila
                                  </div>
                                  <div className="text-[11px] text-[#3D4948]">
                                    Na ye brand aur na hi ye composition abhi aapke stock mein hai.
                                  </div>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleCopyText(item.id, item.salt || item.medicineName)
                                    }
                                    className="min-h-[32px] px-2.5 rounded-lg bg-white border border-[#BCC9C7] text-[#171D1C] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    {copiedKey === item.id ? <Check size={12} /> : <Copy size={12} />}
                                    <span>{copiedKey === item.id ? 'Copied' : 'Copy Salt'}</span>
                                  </button>
                                  {onOpenSaltFinderWithQuery && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onOpenSaltFinderWithQuery(item.salt || item.medicineName)
                                      }
                                      className="min-h-[32px] px-2.5 rounded-lg bg-[#006763] text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                    >
                                      <Search size={12} />
                                      <span>Lookup</span>
                                    </button>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>

                  {/* Safety verification disclaimer */}
                  <div className="rounded-xl bg-[#FEF3C7]/70 border border-[#FCD34D] px-3 py-2 text-[11px] text-[#78350F] leading-snug">
                    <strong>Note:</strong> Doctor ki handwriting par AI se galti ho sakti hai. Dawai dene se pehle naam, strength (mg/ml), aur dose original parcha dekh kar zaroor verify karein.
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* Footer Bar */}
        <div className="px-3.5 py-2.5 bg-white border-t border-[#BCC9C7] flex items-center justify-between gap-2 shrink-0 pb-safe">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => cameraInputRef.current?.click()}
              className="min-h-[40px] px-3 rounded-xl bg-[#F0F5F3] hover:bg-[#EAEFED] border border-[#BCC9C7] text-[#171D1C] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Camera size={15} />
              <span>{photoDataUrl ? 'New Photo' : 'Camera'}</span>
            </button>
            <button
              type="button"
              onClick={() => galleryInputRef.current?.click()}
              className="min-h-[40px] px-3 rounded-xl bg-white hover:bg-[#F0F5F3] border border-[#BCC9C7] text-[#171D1C] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <FileImage size={15} />
              <span>Gallery</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              onClose();
              if (totalAddedUnits > 0) {
                onGoToBilling();
              }
            }}
            className="min-h-[40px] px-4 rounded-xl bg-[#006763] hover:bg-[#003734] text-white text-[13px] font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <ShoppingCart size={15} />
            <span>{totalAddedUnits > 0 ? `Open Bill (${totalAddedUnits})` : 'Done'}</span>
          </button>
        </div>
      </div>

      {/* Fullscreen Photo Zoom Overlay */}
      {zoomOpen && photoDataUrl && (
        <div
          onClick={() => setZoomOpen(false)}
          className="fixed inset-0 z-60 bg-black/90 flex flex-col items-center justify-center p-3"
        >
          <button
            type="button"
            onClick={() => setZoomOpen(false)}
            aria-label="Close zoom preview"
            className="absolute top-4 right-4 min-h-[42px] min-w-[42px] rounded-full bg-white/20 text-white flex items-center justify-center cursor-pointer"
          >
            <X size={22} />
          </button>
          <img
            src={previewMode === 'enhanced' && enhancedDataUrl ? enhancedDataUrl : photoDataUrl}
            alt="Full prescription preview"
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[88vh] object-contain rounded-lg"
          />
          {enhancedDataUrl && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="mt-3 flex items-center gap-1.5 bg-white/15 p-1 rounded-xl"
            >
              <button
                type="button"
                onClick={() => setPreviewMode('original')}
                className={`px-3 py-1.5 rounded-lg text-[12px] font-bold cursor-pointer ${
                  previewMode === 'original' ? 'bg-white text-[#003734]' : 'text-white'
                }`}
              >
                Original
              </button>
              <button
                type="button"
                onClick={() => setPreviewMode('enhanced')}
                className={`px-3 py-1.5 rounded-lg text-[12px] font-bold cursor-pointer ${
                  previewMode === 'enhanced' ? 'bg-white text-[#003734]' : 'text-white'
                }`}
              >
                Ink Boost
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
