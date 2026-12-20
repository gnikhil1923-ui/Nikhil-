import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Medicine, MedicineBatch, ScheduleType, StockistPayable } from '../types/pharmacy';
import { calculateSchemePurchase, formatExpiryInput, formatINR, getDaysToExpiry, round2 } from '../utils/billing';
import { isMissingOrPlaceholderSalt, lookupMedicineSaltsApi } from '../utils/saltLookup';
import { findInstantMedicineMatch } from '../data/indianMedicineMaster';
import { DistributorAutocomplete, buildDistributorSuggestions } from './DistributorAutocomplete';
import {
  DocumentCropConfirmPayload,
  DocumentCropModal,
} from './DocumentCropModal';
import { SaltAutocompleteInput } from './SaltAutocompleteInput';
import { InwardBatchPayload, NewMedicinePayload } from './StockInventoryView';
import { ExtractedBillTransferPayload } from './PurchaseEntryView';
import { useMobileKeyboard } from '../hooks/useMobileKeyboard';
import { useScreenWakeLock } from '../hooks/useScreenWakeLock';
import {
  DRAFT_KEYS,
  clearDraft,
  clearFlag,
  hasFlag,
  loadDraft,
  saveDraft,
  setFlag,
  usePageHideFlush,
} from '../utils/draftStorage';
import { useBackInterceptor } from '../utils/backNavigation';
import {
  FULL_IMAGE_QUAD,
  detectPaperBoundary,
  padQuadOutward,
  polygonAreaNormalized,
  prepareRawImageForCropper,
  QuadPoints,
  rotateImageUrl90,
  ScanFilterMode,
  warpAndEnhanceDocument,
} from '../utils/documentScanner';
import { TableColumnSpec, useAdjustableTableColumns } from '../utils/tableColumnSizing';
import {
  MobileBillCameraModal,
  MobileCameraCapturePayload,
} from './MobileBillCameraModal';

const BILL_MAPPING_DRAFT_KEY = DRAFT_KEYS.BILL_MAPPING_DRAFT;

const BILL_MAP_TABLE_COLS: readonly TableColumnSpec[] = [
  { key: 'idx', label: '#', defaultWidth: 78, minWidth: 68, maxWidth: 110 },
  { key: 'product', label: 'PRODUCT', defaultWidth: 230, minWidth: 160, maxWidth: 460 },
  { key: 'pack', label: 'PACK', defaultWidth: 82, minWidth: 68, maxWidth: 145 },
  { key: 'batch', label: 'BATCH', defaultWidth: 94, minWidth: 74, maxWidth: 175 },
  { key: 'exp', label: 'EXP', defaultWidth: 64, minWidth: 54, maxWidth: 110 },
  { key: 'hsn', label: 'HSN', defaultWidth: 82, minWidth: 74, maxWidth: 125 },
  { key: 'qty', label: 'QTY', defaultWidth: 62, minWidth: 52, maxWidth: 120 },
  { key: 'free', label: 'FREE', defaultWidth: 66, minWidth: 56, maxWidth: 125 },
  { key: 'ptr', label: 'P.RATE', defaultWidth: 76, minWidth: 60, maxWidth: 135 },
  { key: 'disc', label: 'DIS%', defaultWidth: 56, minWidth: 46, maxWidth: 105 },
  { key: 'gst', label: 'GST%', defaultWidth: 58, minWidth: 50, maxWidth: 110 },
  { key: 'mrp', label: 'MRP', defaultWidth: 74, minWidth: 58, maxWidth: 135 },
  { key: 'retail', label: 'RETAIL', defaultWidth: 74, minWidth: 58, maxWidth: 135 },
  { key: 'whl', label: 'WHL', defaultWidth: 72, minWidth: 58, maxWidth: 135 },
  { key: 'net', label: 'NET', defaultWidth: 72, minWidth: 58, maxWidth: 135 },
  { key: 'amount', label: 'AMOUNT', defaultWidth: 104, minWidth: 84, maxWidth: 175 },
];

interface ExtractedBillItem {
  rowId: string;
  sourceFileId: string;
  sourceLabel: string;
  included: boolean;
  matchedMedicineId: string;
  medicineName: string;
  manufacturer: string;
  salt: string;
  hsn: string;
  batchNo: string;
  expiry: string;
  gstRate: 0 | 5 | 12 | 18;
  unitPerPack: string;
  packUnit: string;
  noOfPack: string;
  looseUnit: string;
  scheme: string;
  schemeA: string;
  schemeB: string;
  freePacks: number;
  purchaseRate: string;
  discountPct: string;
  gstMode: 'excl' | 'incl';
  mrp: string;
  retailRate: string;
  doctorRate: string;
  netRate: string;
  rowGrossAmount: number;
  rowDiscAmount: number;
  taxableAmount: number;
  gstAmount: number;
  netAmount: number;
  printedNetAmount?: number;
  schedule: ScheduleType;
  metaEdited?: boolean;
}

function parseSchemeToBoxes(schemeRaw: string, rawFreePacks = 0): [string, string] {
  const cleaned = schemeRaw.trim().replace(/\s+/g, '');
  if (cleaned.includes('+')) {
    const [rawA = '', rawB = ''] = cleaned.split('+');
    const aNum = parseFloat(rawA);
    const bNum = parseFloat(rawB);
    const aVal = !Number.isNaN(aNum) && aNum > 0 ? String(aNum) : '';
    const bVal = !Number.isNaN(bNum) && bNum > 0 ? String(bNum) : '';
    return [aVal, bVal];
  }
  if (rawFreePacks > 0) {
    return ['', String(rawFreePacks)];
  }
  const singleNum = parseFloat(cleaned);
  if (cleaned && !cleaned.endsWith('%') && !/^(₹|rs\.?)/i.test(cleaned) && !Number.isNaN(singleNum) && singleNum > 0) {
    return ['', String(singleNum)];
  }
  return ['', ''];
}

function buildSchemeString(aStr: string, bStr: string): string {
  const aNum = parseFloat(aStr);
  const bNum = parseFloat(bStr);
  const hasA = aStr.trim() !== '' && !Number.isNaN(aNum) && aNum > 0;
  const hasB = bStr.trim() !== '' && !Number.isNaN(bNum) && bNum > 0;
  if (!hasA && !hasB) return '';
  return `${hasA ? aStr.trim() : '0'}+${hasB ? bStr.trim() : '0'}`;
}

interface UploadedBillFile {
  fileId: string;
  pageNumber: number;
  fileName: string;
  previewUrl: string | null;
  rawPreviewUrl?: string | null;
  cropQuad?: QuadPoints;
  scanFilter?: ScanFilterMode;
  isPdf: boolean;
  status: 'queued' | 'processing' | 'done' | 'error';
  itemCount: number;
  errorMsg?: string;
  preparedBase64?: string;
  preparedMimeType?: string;
}

interface PendingCropQueueItem {
  fileName: string;
  pageNumber: number;
  rawDataUrl: string;
  width: number;
  height: number;
}

interface ActiveCropSession {
  mode: 'new-capture' | 'recrop';
  targetFileId?: string;
  fileName: string;
  pageNumber: number;
  rawDataUrl: string;
  width: number;
  height: number;
  initialQuad?: QuadPoints;
  initialFilter?: ScanFilterMode;
}

function toPosNum(val: string, fallback = 0): number {
  const n = parseFloat(val);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function toSignedNum(val: string): number {
  const n = parseFloat(val);
  return Number.isFinite(n) ? n : 0;
}

interface BillUploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  medicines: Medicine[];
  batches?: MedicineBatch[];
  stockists?: StockistPayable[];
  onApplyExtractedItems: (items: Array<InwardBatchPayload | NewMedicinePayload>) => void;
  onTransferToPurchaseEntry?: (payload: ExtractedBillTransferPayload) => void;
  forceMobileView?: boolean;
}

function parseExpiryToIso(mmYy: string): string {
  const cleaned = mmYy.trim();
  const digits = cleaned.replace(/\D/g, '');
  if (!cleaned.includes('/') && digits.length === 4) {
    const mm = Math.min(12, Math.max(1, parseInt(digits.slice(0, 2), 10) || 9));
    const yy = digits.slice(2, 4);
    return `20${yy}-${String(mm).padStart(2, '0')}-28`;
  }
  const [mm, yy] = cleaned.split('/');
  if (mm && yy && mm.length <= 2 && yy.length === 2) {
    const mmNum = Math.min(12, Math.max(1, parseInt(mm, 10) || 9));
    return `20${yy}-${String(mmNum).padStart(2, '0')}-28`;
  }
  return '2028-09-28';
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function getTodayIsoDate(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function normalizeToIsoDate(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/\b(\d{1,2})(st|nd|rd|th)\b/gi, '$1')
    .replace(/,/g, ' ')
    .replace(/\s+/g, ' ')
    // Strip trailing time like "14:30" or "10:15 AM"
    .replace(/\s+\d{1,2}:\d{2}(:\d{2})?(\s*(am|pm))?$/i, '')
    .trim();
  if (!cleaned) return null;

  // YYYY-MM-DD or YYYY/MM/DD or YYYY.MM.DD
  const isoMatch = cleaned.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (isoMatch) {
    const yyyy = Number(isoMatch[1]);
    const mm = Number(isoMatch[2]);
    const dd = Number(isoMatch[3]);
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YY
  const dmyMatch = cleaned.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/);
  if (dmyMatch) {
    const dd = Number(dmyMatch[1]);
    const mm = Number(dmyMatch[2]);
    const yrRaw = dmyMatch[3];
    const yyyy = yrRaw.length === 2 ? 2000 + Number(yrRaw) : Number(yrRaw);
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31 && yyyy >= 2000 && yyyy <= 2100) {
      return `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    }
  }

  // DD-MMM-YYYY or DD MMM YYYY or DD-MMM-YY
  const monthNameMatch = cleaned.match(/^(\d{1,2})[-\s/]([A-Za-z]{3,9})[-\s/](\d{2}|\d{4})$/);
  if (monthNameMatch) {
    const dd = Number(monthNameMatch[1]);
    const monStr = monthNameMatch[2].slice(0, 3).toLowerCase();
    const monIdx = SHORT_MONTHS.findIndex((m) => m.toLowerCase() === monStr);
    const yrRaw = monthNameMatch[3];
    const yyyy = yrRaw.length === 2 ? 2000 + Number(yrRaw) : Number(yrRaw);
    if (monIdx >= 0 && dd >= 1 && dd <= 31 && yyyy >= 2000 && yyyy <= 2100) {
      return `${yyyy}-${String(monIdx + 1).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    }
  }

  // MMM DD YYYY (e.g. Nov 28 2026)
  const mdyTextMatch = cleaned.match(/^([A-Za-z]{3,9})[-\s](\d{1,2})[-\s](\d{2}|\d{4})$/);
  if (mdyTextMatch) {
    const monStr = mdyTextMatch[1].slice(0, 3).toLowerCase();
    const monIdx = SHORT_MONTHS.findIndex((m) => m.toLowerCase() === monStr);
    const dd = Number(mdyTextMatch[2]);
    const yrRaw = mdyTextMatch[3];
    const yyyy = yrRaw.length === 2 ? 2000 + Number(yrRaw) : Number(yrRaw);
    if (monIdx >= 0 && dd >= 1 && dd <= 31 && yyyy >= 2000 && yyyy <= 2100) {
      return `${yyyy}-${String(monIdx + 1).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    }
  }

  return null;
}

function formatIsoToDisplayDate(iso: string): string {
  const match = iso.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) {
    const yyyy = Number(match[1]);
    const mm = Number(match[2]);
    const dd = Number(match[3]);
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return `${String(dd).padStart(2, '0')}-${SHORT_MONTHS[mm - 1]}-${yyyy}`;
    }
  }
  return new Date()
    .toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
    .replace(/ /g, '-');
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsDataURL(file);
  });
}

async function prepareFileForUpload(file: File): Promise<{
  base64: string;
  mimeType: string;
  previewUrl: string | null;
}> {
  if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
    const base64 = await readFileAsBase64(file);
    return { base64, mimeType: 'application/pdf', previewUrl: null };
  }

  // Compress camera/gallery photos via canvas so multi-page uploads stay fast & reliable
  try {
    const objectUrl = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Image load error'));
      image.src = objectUrl;
    });

    const maxDim = 1280;
    let { width, height } = img;
    if (width > maxDim || height > maxDim) {
      if (width >= height) {
        height = Math.round((height * maxDim) / width);
        width = maxDim;
      } else {
        width = Math.round((width * maxDim) / height);
        height = maxDim;
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(img, 0, 0, width, height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
      URL.revokeObjectURL(objectUrl);
      const commaIdx = dataUrl.indexOf(',');
      return {
        base64: dataUrl.slice(commaIdx + 1),
        mimeType: 'image/jpeg',
        previewUrl: dataUrl,
      };
    }
    URL.revokeObjectURL(objectUrl);
  } catch {
    // Fallback to raw image bytes (e.g., HEIC or unsupported canvas decode)
  }

  const base64 = await readFileAsBase64(file);
  const fallbackMime = file.type || 'image/jpeg';
  return {
    base64,
    mimeType: fallbackMime,
    previewUrl: `data:${fallbackMime};base64,${base64}`,
  };
}

function recalculateRowAmounts(
  item: ExtractedBillItem,
  discIncludedInPtr: boolean
): {
  rowGrossAmount: number;
  rowDiscAmount: number;
  taxableAmount: number;
  gstAmount: number;
  netAmount: number;
  netRate: string;
  freePacks: number;
} {
  const packs = toPosNum(item.noOfPack, 0);
  const loose = toPosNum(item.looseUnit, 0);
  const unitPerPack = Math.max(1, toPosNum(item.unitPerPack, 10));
  const purRate = toPosNum(item.purchaseRate, 0);
  const discPct = discIncludedInPtr ? 0 : Math.min(100, toPosNum(item.discountPct, 0));

  const calc = calculateSchemePurchase({
    schemeRaw: item.scheme,
    schemeMode: 'free-qty',
    noOfPack: packs,
    looseUnit: loose,
    unitPerPack,
    purchaseRate: purRate,
    discountPct: discPct,
    gstRate: item.gstRate,
    gstMode: item.gstMode,
  });

  return {
    rowGrossAmount: calc.afterScheme,
    rowDiscAmount: calc.discountAmount,
    taxableAmount: calc.taxableValue,
    gstAmount: calc.gstAmount,
    netAmount: calc.netPayable,
    netRate: String(calc.effectiveRatePerPack),
    freePacks: calc.freePacks,
  };
}

export const BillUploadModal: React.FC<BillUploadModalProps> = ({
  isOpen,
  onClose,
  medicines,
  batches = [],
  stockists = [],
  onApplyExtractedItems,
  onTransferToPurchaseEntry,
  forceMobileView = false,
}) => {
  const { isMobileViewport, isKeyboardOpen, viewportHeight, dismissKeyboard } =
    useMobileKeyboard(forceMobileView);
  const isMobileCompact = forceMobileView || isMobileViewport;

  const distributorSuggestions = useMemo(
    () => buildDistributorSuggestions(stockists, batches),
    [stockists, batches]
  );
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const replaceFileInputRef = useRef<HTMLInputElement>(null);
  const replaceTargetFileIdRef = useRef<string | null>(null);
  const scrollBodyRef = useRef<HTMLDivElement>(null);
  const step2ContainerRef = useRef<HTMLDivElement>(null);
  const gridSearchInputRef = useRef<HTMLInputElement>(null);
  const rowInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const pageCounterRef = useRef(0);
  const billDateEditedRef = useRef(false);
  const distributorEditedRef = useRef(false);
  const invoiceNoEditedRef = useRef(false);
  const printedTotalEditedRef = useRef(false);

  const [step, setStep] = useState<1 | 2>(1);
  const [showPhotoRefInStep2, setShowPhotoRefInStep2] = useState(false);
  const [showMobileBillInfo, setShowMobileBillInfo] = useState(false);
  const [photoZoom, setPhotoZoom] = useState(100);
  const [gridFilterQuery, setGridFilterQuery] = useState('');
  const [gridSearchMode, setGridSearchMode] = useState<'medicine' | 'salt'>('medicine');
  const [focusedOcrRowId, setFocusedOcrRowId] = useState<string | null>(null);
  const [stockPickerRowId, setStockPickerRowId] = useState<string | null>(null);
  const [stockPickerQuery, setStockPickerQuery] = useState('');
  const [draftNotice, setDraftNotice] = useState<string | null>(null);
  const [uploadedFiles, setUploadedFiles] = useState<UploadedBillFile[]>([]);
  const [pendingCropQueue, setPendingCropQueue] = useState<PendingCropQueueItem[]>([]);
  const [activeCropSession, setActiveCropSession] = useState<ActiveCropSession | null>(null);
  const [previewFileId, setPreviewFileId] = useState<string | null>(null);
  const [isDragActive, setIsDragActive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [activeProgressText, setActiveProgressText] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [needsSessionHelp, setNeedsSessionHelp] = useState(false);
  const [showMobileCameraScanner, setShowMobileCameraScanner] = useState(false);

  const [distributorName, setDistributorName] = useState('');
  const [invoiceNo, setInvoiceNo] = useState('');
  const [billDateIso, setBillDateIso] = useState<string>(getTodayIsoDate);
  const [printedBillNetAmt, setPrintedBillNetAmt] = useState('');
  const [billDiscountAmt, setBillDiscountAmt] = useState('');
  const [billDiscountMode, setBillDiscountMode] = useState<'before-gst' | 'after-gst'>('before-gst');
  const [roundOffAmt, setRoundOffAmt] = useState('');
  // Deduct Row Disc % by default; auto-calibration flips to true only if printed bill proves PTR already includes discount
  const [discIncludedInPtr, setDiscIncludedInPtr] = useState(false);
  const [gstIncludedInPtr, setGstIncludedInPtr] = useState(false);
  const [markBillSettled, setMarkBillSettled] = useState(false);
  const [items, setItems] = useState<ExtractedBillItem[]>([]);
  const [saltLookupLoading, setSaltLookupLoading] = useState(false);
  const saltLookupInFlightRef = useRef<Set<string>>(new Set());
  const desktopBillTableRef = useRef<HTMLDivElement>(null);

  const printedBillNetRef = useRef(printedBillNetAmt);
  printedBillNetRef.current = printedBillNetAmt;
  const billDiscountRef = useRef(billDiscountAmt);
  billDiscountRef.current = billDiscountAmt;
  const roundOffRef = useRef(roundOffAmt);
  roundOffRef.current = roundOffAmt;
  const discIncludedRef = useRef(discIncludedInPtr);
  discIncludedRef.current = discIncludedInPtr;
  const gstIncludedRef = useRef(gstIncludedInPtr);
  gstIncludedRef.current = gstIncludedInPtr;

  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    return () => {
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
    };
  }, [isOpen]);

  const {
    colWidths: billColWidths,
    density: billDensity,
    totalTableWidth: billTotalTableWidth,
    startResize: startBillColResize,
  } = useAdjustableTableColumns(
    'marg_bill_mapping_cols_v2',
    BILL_MAP_TABLE_COLS,
    desktopBillTableRef,
    isOpen && step === 2 && !isMobileCompact && items.length > 0
  );

  const billCellInputCls =
    billDensity === 'compact'
      ? 'h-8 text-[12.5px]'
      : billDensity === 'large'
      ? 'h-11 text-[16px]'
      : 'h-10 text-[14px]';
  const billNameInputCls =
    billDensity === 'compact'
      ? 'h-8 text-[13px]'
      : billDensity === 'large'
      ? 'h-11 text-[16.5px]'
      : 'h-10 text-[15px]';
  const billThCls =
    billDensity === 'compact'
      ? 'py-1.5 text-[11px]'
      : billDensity === 'large'
      ? 'py-2.5 text-[13.5px]'
      : 'py-2 text-[12px]';
  const billTdPadCls = 'p-0';

  const [draftRevision, setDraftRevision] = useState(0);
  const autoRestoredOnOpenRef = useRef(false);

  interface BillMappingDraftPayload {
    savedAt?: string;
    savedAtIso?: string;
    step?: 1 | 2;
    distributorName?: string;
    invoiceNo?: string;
    billDateIso?: string;
    printedBillNetAmt?: string;
    billDiscountAmt?: string;
    billDiscountMode?: 'before-gst' | 'after-gst';
    roundOffAmt?: string;
    discIncludedInPtr?: boolean;
    gstIncludedInPtr?: boolean;
    markBillSettled?: boolean;
    gridFilterQuery?: string;
    gridSearchMode?: 'medicine' | 'salt';
    focusedOcrRowId?: string | null;
    items?: ExtractedBillItem[];
  }

  const [savedDraft, setSavedDraft] = useState<BillMappingDraftPayload | null>(null);

  // Keep phone screen awake while actively scanning or mapping bill rows
  useScreenWakeLock(isOpen && (loading || step === 2 || items.length > 0));

  const buildDraftPayload = (): BillMappingDraftPayload => ({
    savedAt: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
    savedAtIso: new Date().toISOString(),
    step,
    distributorName,
    invoiceNo,
    billDateIso,
    printedBillNetAmt,
    billDiscountAmt,
    billDiscountMode,
    roundOffAmt,
    discIncludedInPtr,
    gstIncludedInPtr,
    markBillSettled,
    gridFilterQuery,
    gridSearchMode,
    focusedOcrRowId,
    items,
  });

  const latestDraftRef = useRef<{
    isOpen: boolean;
    hasContent: boolean;
    payload: BillMappingDraftPayload;
  }>({
    isOpen,
    hasContent: false,
    payload: {},
  });

  const hasMappingContent =
    items.length > 0 ||
    Boolean(distributorName.trim()) ||
    Boolean(invoiceNo.trim()) ||
    Boolean(printedBillNetAmt.trim());

  latestDraftRef.current = {
    isOpen,
    hasContent: hasMappingContent,
    payload: buildDraftPayload(),
  };

  const persistDraftNow = () => {
    const snap = latestDraftRef.current;
    if (!snap.isOpen || !snap.hasContent) return false;
    return saveDraft(BILL_MAPPING_DRAFT_KEY, snap.payload);
  };

  // Mark bill mapping modal open so a phone lock / tab reload reopens it automatically
  useEffect(() => {
    if (isOpen) {
      setFlag(DRAFT_KEYS.BILL_MAPPING_OPEN);
    } else {
      autoRestoredOnOpenRef.current = false;
    }
  }, [isOpen]);

  // Continuously load saved draft and auto-restore straight into mapping grid when reopening from lock/reload
  useEffect(() => {
    if (!isOpen) return;
    const parsed = loadDraft<BillMappingDraftPayload>(BILL_MAPPING_DRAFT_KEY);
    const valid = parsed && Array.isArray(parsed.items) && parsed.items.length > 0 ? parsed : null;
    setSavedDraft(valid);

    if (
      valid &&
      !autoRestoredOnOpenRef.current &&
      items.length === 0 &&
      uploadedFiles.length === 0 &&
      !loading &&
      hasFlag(DRAFT_KEYS.BILL_MAPPING_OPEN)
    ) {
      autoRestoredOnOpenRef.current = true;
      setDistributorName(valid.distributorName ?? '');
      setInvoiceNo(valid.invoiceNo ?? '');
      if (valid.billDateIso) setBillDateIso(valid.billDateIso);
      setPrintedBillNetAmt(valid.printedBillNetAmt ?? '');
      setBillDiscountAmt(valid.billDiscountAmt ?? '');
      setBillDiscountMode(valid.billDiscountMode === 'after-gst' ? 'after-gst' : 'before-gst');
      setRoundOffAmt(valid.roundOffAmt ?? '');
      setDiscIncludedInPtr(Boolean(valid.discIncludedInPtr));
      setGstIncludedInPtr(Boolean(valid.gstIncludedInPtr));
      setMarkBillSettled(Boolean(valid.markBillSettled));
      setGridFilterQuery(valid.gridFilterQuery ?? '');
      setGridSearchMode(valid.gridSearchMode === 'salt' ? 'salt' : 'medicine');
      setFocusedOcrRowId(valid.focusedOcrRowId ?? null);
      setItems(valid.items ?? []);
      setStep(valid.step === 1 ? 1 : 2);
      setDraftNotice(`Restored (${valid.items?.length ?? 0} items)`);
      setTimeout(() => setDraftNotice(null), 3200);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, draftRevision]);

  // Debounced auto-save on every mapping edit so nothing is lost when the phone sleeps
  useEffect(() => {
    if (!isOpen || !hasMappingContent) return;
    const timer = window.setTimeout(() => {
      if (persistDraftNow()) {
        setSavedDraft(latestDraftRef.current.payload);
      }
    }, 250);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isOpen,
    hasMappingContent,
    step,
    distributorName,
    invoiceNo,
    billDateIso,
    printedBillNetAmt,
    billDiscountAmt,
    billDiscountMode,
    roundOffAmt,
    discIncludedInPtr,
    gstIncludedInPtr,
    markBillSettled,
    gridFilterQuery,
    gridSearchMode,
    focusedOcrRowId,
    items,
  ]);

  // Synchronous flush on screen lock, tab switch, or browser kill
  usePageHideFlush(() => {
    persistDraftNow();
  }, isOpen);

  // Sync Bill Upload modal and its nested steps with Android/browser system Back button
  useBackInterceptor(isOpen, () => {
    if (hasMappingContent) {
      persistDraftNow();
    }
    clearFlag(DRAFT_KEYS.BILL_MAPPING_OPEN);
    handleReset();
    onClose();
  });
  useBackInterceptor(isOpen && step === 2, () => {
    setStep(1);
    scrollBodyRef.current?.scrollTo({ top: 0 });
  });
  useBackInterceptor(isOpen && showPhotoRefInStep2, () => {
    setShowPhotoRefInStep2(false);
  });
  useBackInterceptor(isOpen && Boolean(stockPickerRowId), () => {
    setStockPickerRowId(null);
  });
  useBackInterceptor(isOpen && showMobileCameraScanner, () => {
    setShowMobileCameraScanner(false);
  });
  useBackInterceptor(isOpen && Boolean(activeCropSession), () => {
    setActiveCropSession(null);
  });

  const matchedSupplierGstin = useMemo(() => {
    const clean = distributorName.trim().toLowerCase();
    if (!clean) return '';
    return (
      distributorSuggestions.find((d) => d.name.trim().toLowerCase() === clean)?.gstin ?? ''
    );
  }, [distributorName, distributorSuggestions]);

  const filteredGridItems = useMemo(() => {
    const q = gridFilterQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter((i) => {
      if (gridSearchMode === 'salt') {
        return i.salt.toLowerCase().includes(q);
      }
      return (
        i.medicineName.toLowerCase().includes(q) ||
        i.batchNo.toLowerCase().includes(q) ||
        i.hsn.toLowerCase().includes(q) ||
        i.manufacturer.toLowerCase().includes(q)
      );
    });
  }, [items, gridFilterQuery, gridSearchMode]);

  const { rowIssueMap, flaggedRowIds } = useMemo(() => {
    const map = new Map<string, string[]>();
    const dupCounts = new Map<string, number>();
    for (const item of items) {
      if (!item.included) continue;
      const nameKey = item.medicineName.trim().toLowerCase();
      const batchKey = item.batchNo.trim().toUpperCase();
      if (nameKey && batchKey) {
        const combo = `${nameKey}||${batchKey}`;
        dupCounts.set(combo, (dupCounts.get(combo) ?? 0) + 1);
      }
    }
    const flagged: string[] = [];
    for (const item of items) {
      if (!item.included) continue;
      const issues: string[] = [];
      const qtyNum = Math.round(toPosNum(item.noOfPack, 0));
      const looseNum = Math.round(toPosNum(item.looseUnit, 0));
      const freeNum = Math.max(0, round2(item.freePacks || 0));
      if (qtyNum <= 0 && freeNum <= 0 && looseNum <= 0) {
        issues.push('Zero Qty');
      }
      const ptrNum = toPosNum(item.purchaseRate, 0);
      const netNum = toPosNum(item.netRate, 0);
      const mrpNum = toPosNum(item.mrp, 0);
      if (mrpNum > 0 && ((ptrNum > 0 && ptrNum > mrpNum) || (netNum > 0 && netNum > mrpNum))) {
        issues.push('Rate > MRP');
      }
      const expDigits = item.expiry.replace(/\D/g, '');
      if (expDigits.length === 4 && getDaysToExpiry(parseExpiryToIso(item.expiry)) <= 0) {
        issues.push('Expired');
      }
      const nameKey = item.medicineName.trim().toLowerCase();
      const batchKey = item.batchNo.trim().toUpperCase();
      if (nameKey && batchKey && (dupCounts.get(`${nameKey}||${batchKey}`) ?? 0) > 1) {
        issues.push('Dup Batch');
      }
      if (issues.length > 0) {
        map.set(item.rowId, issues);
        flagged.push(item.rowId);
      }
    }
    return { rowIssueMap: map, flaggedRowIds: flagged };
  }, [items]);

  if (!isOpen) return null;

  const goToStep = (nextStep: 1 | 2) => {
    setStep(nextStep);
    if (nextStep === 2) {
      setShowPhotoRefInStep2(false);
      if (isMobileCompact) {
        setShowMobileBillInfo(false);
      }
      if (!previewFileId) {
        const firstImg = uploadedFiles.find((f) => f.previewUrl);
        if (firstImg) setPreviewFileId(firstImg.fileId);
      }
    }
    scrollBodyRef.current?.scrollTo({ top: 0 });
  };

  const handleReset = () => {
    pageCounterRef.current = 0;
    billDateEditedRef.current = false;
    distributorEditedRef.current = false;
    invoiceNoEditedRef.current = false;
    printedTotalEditedRef.current = false;
    replaceTargetFileIdRef.current = null;
    setStep(1);
    setShowPhotoRefInStep2(false);
    setShowMobileBillInfo(false);
    setPhotoZoom(100);
    setGridFilterQuery('');
    setFocusedOcrRowId(null);
    setStockPickerRowId(null);
    setStockPickerQuery('');
    setDraftNotice(null);
    setUploadedFiles([]);
    setPendingCropQueue([]);
    setActiveCropSession(null);
    setPreviewFileId(null);
    setLoading(false);
    setActiveProgressText('');
    setErrorMsg(null);
    setNeedsSessionHelp(false);
    setDistributorName('');
    setInvoiceNo('');
    setBillDateIso(getTodayIsoDate());
    setPrintedBillNetAmt('');
    setBillDiscountAmt('');
    setBillDiscountMode('before-gst');
    setRoundOffAmt('');
    setDiscIncludedInPtr(false);
    setGstIncludedInPtr(false);
    setMarkBillSettled(false);
    setItems([]);
    setShowMobileCameraScanner(false);
  };

  const classifyHtmlResponse = (rawText: string, respUrl: string) => {
    const titleMatch = rawText.match(/<title[^>]*>([^<]+)<\/title>/i);
    const pageTitle = titleMatch?.[1]?.trim() || '';
    const lowerHtml = rawText.toLowerCase();
    const lowerUrl = (respUrl || '').toLowerCase();

    const isCookieGate =
      lowerUrl.includes('__cookie_check') ||
      lowerUrl.includes('applet-auth-bridge') ||
      lowerUrl.includes('accounts.google.com') ||
      lowerHtml.includes('cookie_check') ||
      lowerHtml.includes('requeststorageaccess') ||
      lowerHtml.includes('applet-auth-bridge');

    const isStaticAppFallback = lowerHtml.includes('marg pharma erp');
    const isTransientProxyStarting =
      lowerHtml.includes('starting server') ||
      lowerHtml.includes('service unavailable') ||
      lowerHtml.includes('bad gateway') ||
      lowerHtml.includes('gateway time-out') ||
      lowerHtml.includes('temporarily unavailable') ||
      (!isCookieGate && !isStaticAppFallback);

    return { pageTitle, isCookieGate, isStaticAppFallback, isTransientProxyStarting };
  };

  const waitForBackendReady = async (statusPrefix: string): Promise<'ready' | 'cookie_blocked'> => {
    const maxPings = 14;
    for (let i = 0; i < maxPings; i++) {
      try {
        const res = await fetch('/api/health', {
          method: 'GET',
          credentials: 'include',
          cache: 'no-store',
        });
        const text = await res.text();
        if (!text.trim().startsWith('<')) {
          try {
            const json = JSON.parse(text) as { ok?: boolean };
            if (res.ok && json?.ok) {
              return 'ready';
            }
          } catch {
            // Keep waiting if proxy returned non-JSON text
          }
        } else {
          const info = classifyHtmlResponse(text, res.url || '');
          if (info.isCookieGate) {
            return 'cookie_blocked';
          }
        }
      } catch {
        // Network error during server restart — wait and retry
      }
      if (i < maxPings - 1) {
        setActiveProgressText(`${statusPrefix} (server ready ho raha hai... ${i + 1})`);
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    }
    return 'ready';
  };

  interface PageExtractionResult {
    fileId: string;
    pageNumber: number;
    extractedList: ExtractedBillItem[];
    extBillNet: number;
    extBillDisc: number;
    extRoundOff: number;
  }

  const reconcileBatchExtractions = (
    results: PageExtractionResult[],
    pageOrderList: UploadedBillFile[]
  ) => {
    if (results.length === 0) return;
    const replacedIds = new Set(results.map((r) => r.fileId));
    const pageRankMap = new Map<string, number>(
      pageOrderList.map((f, idx) => [f.fileId, f.pageNumber * 1000 + idx])
    );

    const sortedResults = [...results].sort((a, b) => a.pageNumber - b.pageNumber);
    const highestNetResult = [...sortedResults].reverse().find((r) => r.extBillNet > 0);
    const batchBillNet = highestNetResult?.extBillNet ?? 0;
    const highestRoundOffResult = [...sortedResults]
      .reverse()
      .find((r) => Math.abs(r.extRoundOff) > 0 && Math.abs(r.extRoundOff) < 5);
    const batchRoundOff = highestRoundOffResult?.extRoundOff ?? 0;

    setItems((prev) => {
      const kept = prev.filter((item) => !replacedIds.has(item.sourceFileId));
      const newRows = sortedResults.flatMap((r) => r.extractedList);
      const combinedUnsorted = [...kept, ...newRows];
      const combined = [...combinedUnsorted].sort((a, b) => {
        const ra = pageRankMap.get(a.sourceFileId) ?? Number.MAX_SAFE_INTEGER;
        const rb = pageRankMap.get(b.sourceFileId) ?? Number.MAX_SAFE_INTEGER;
        if (ra !== rb) return ra - rb;
        return 0;
      });

      const applyModeToRows = (
        rows: ExtractedBillItem[],
        discIncl: boolean,
        gstMode: 'excl' | 'incl'
      ) =>
        rows.map((row) => {
          const candidate = { ...row, gstMode };
          const calc = recalculateRowAmounts(candidate, discIncl);
          return {
            ...candidate,
            rowGrossAmount: calc.rowGrossAmount,
            rowDiscAmount: calc.rowDiscAmount,
            taxableAmount: calc.taxableAmount,
            gstAmount: calc.gstAmount,
            netAmount: calc.netAmount,
            netRate: calc.netRate,
            freePacks: calc.freePacks,
          };
        });

      const rowsWithDiscApplied = applyModeToRows(combined, false, 'excl');
      const totalExtractedRowDisc = round2(
        rowsWithDiscApplied.reduce((s, r) => s + r.rowDiscAmount, 0)
      );

      // Avoid double-counting footer DISC when it equals sum of row discounts across all pages
      const validExtraDiscounts = sortedResults
        .map((r) => r.extBillDisc)
        .filter((d) => {
          if (d <= 0) return false;
          if (
            totalExtractedRowDisc > 0 &&
            Math.abs(d - totalExtractedRowDisc) <= Math.max(1.5, totalExtractedRowDisc * 0.03)
          ) {
            return false;
          }
          return true;
        });
      const candidateExtraDisc =
        validExtraDiscounts.length > 0
          ? validExtraDiscounts[validExtraDiscounts.length - 1]
          : 0;

      if (batchBillNet > 0 && !printedTotalEditedRef.current) {
        setPrintedBillNetAmt(String(batchBillNet));
      }
      if (candidateExtraDisc > 0 && !billDiscountRef.current) {
        setBillDiscountAmt(String(candidateExtraDisc));
      }
      if (Math.abs(batchRoundOff) > 0 && !roundOffRef.current) {
        setRoundOffAmt(String(batchRoundOff));
      }

      const effectiveBillNet =
        !printedTotalEditedRef.current && batchBillNet > 0
          ? batchBillNet
          : toPosNum(printedBillNetRef.current, 0) || batchBillNet;
      const effectiveBillDisc =
        toPosNum(billDiscountRef.current, 0) || candidateExtraDisc;
      const effectiveRoundOff =
        Math.abs(toSignedNum(roundOffRef.current)) > 0
          ? toSignedNum(roundOffRef.current)
          : batchRoundOff;

      if (effectiveBillNet > 0) {
        const calcBillNetForMode = (
          rows: ExtractedBillItem[],
          discIncl: boolean,
          gstMode: 'excl' | 'incl',
          discBeforeGst: boolean
        ) => {
          const calculated = applyModeToRows(rows, discIncl, gstMode);
          const rawTaxable = round2(calculated.reduce((s, r) => s + r.taxableAmount, 0));
          const rawNet = round2(calculated.reduce((s, r) => s + r.netAmount, 0));
          if (effectiveBillDisc <= 0) {
            return round2(rawNet + effectiveRoundOff);
          }
          if (!discBeforeGst) {
            return round2(Math.max(0, rawNet - effectiveBillDisc) + effectiveRoundOff);
          }
          const factor =
            rawTaxable > 0 ? Math.max(0, (rawTaxable - effectiveBillDisc) / rawTaxable) : 1;
          const afterDiscWithGst = round2(
            calculated.reduce(
              (s, r) => s + round2(r.taxableAmount * factor * (1 + r.gstRate / 100)),
              0
            )
          );
          return round2(afterDiscWithGst + effectiveRoundOff);
        };

        const billDiscModesToTest: boolean[] = effectiveBillDisc > 0 ? [true, false] : [false];
        let bestExcl = { discIncl: false, gstMode: 'excl' as const, discBeforeGst: true };
        let bestExclDiff = Number.POSITIVE_INFINITY;
        let bestIncl = { discIncl: false, gstMode: 'incl' as const, discBeforeGst: true };
        let bestInclDiff = Number.POSITIVE_INFINITY;

        const modes: Array<{ discIncl: boolean; gstMode: 'excl' | 'incl' }> = [
          { discIncl: false, gstMode: 'excl' },
          { discIncl: true, gstMode: 'excl' },
          { discIncl: false, gstMode: 'incl' },
          { discIncl: true, gstMode: 'incl' },
        ];

        for (const mode of modes) {
          for (const discBeforeGst of billDiscModesToTest) {
            const total = calcBillNetForMode(
              combined,
              mode.discIncl,
              mode.gstMode,
              discBeforeGst
            );
            const diff = Math.abs(effectiveBillNet - total);
            if (mode.gstMode === 'excl') {
              if (diff < bestExclDiff) {
                bestExclDiff = diff;
                bestExcl = { discIncl: mode.discIncl, gstMode: 'excl', discBeforeGst };
              }
            } else if (diff < bestInclDiff) {
              bestInclDiff = diff;
              bestIncl = { discIncl: mode.discIncl, gstMode: 'incl', discBeforeGst };
            }
          }
        }

        // Only flip to 'incl' when the combined total actually matches effectiveBillNet closely (within 1.5% or ₹5)
        // AND beats 'excl' by > ₹2 — preventing pre-tax subtotals from falsely flipping Marg +GST bills to Incl.
        const inclIsPlausible =
          bestInclDiff <= Math.max(5, effectiveBillNet * 0.015) &&
          bestInclDiff + 2.0 < bestExclDiff;

        const best = inclIsPlausible ? bestIncl : bestExcl;
        setDiscIncludedInPtr(best.discIncl);
        setGstIncludedInPtr(best.gstMode === 'incl');
        if (effectiveBillDisc > 0) {
          setBillDiscountMode(best.discBeforeGst ? 'before-gst' : 'after-gst');
        }
        return applyModeToRows(combined, best.discIncl, best.gstMode);
      }

      // Without a bill-level total, standardize all extracted rows to active mode (default: +GST Extra / Deduct Dis%)
      const defaultGstMode: 'excl' | 'incl' = gstIncludedRef.current ? 'incl' : 'excl';
      return applyModeToRows(combined, discIncludedRef.current, defaultGstMode);
    });
  };

  const extractSinglePage = async (
    fileMeta: {
      fileId: string;
      pageNumber: number;
      fileName: string;
      base64: string;
      mimeType: string;
    },
    currentDiscIncluded: boolean
  ): Promise<PageExtractionResult> => {
    setUploadedFiles((prev) =>
      prev.map((f) =>
        f.fileId === fileMeta.fileId ? { ...f, status: 'processing', errorMsg: undefined } : f
      )
    );

    try {
      if (fileMeta.base64.length > 36 * 1024 * 1024) {
        throw new Error(
          'Uploaded PDF/photo bahut badi hai (25MB+ limit). Kripya chhoti file ya photo pages upload karein.'
        );
      }

      let response: Response | null = null;
      let rawText = '';
      let data: {
        error?: string;
        retryAfterSeconds?: number;
        distributorName?: string;
        invoiceNo?: string;
        invoiceDate?: string;
        billNetAmount?: number;
        billDiscountAmount?: number;
        roundOff?: number;
        items?: Array<Record<string, unknown>>;
      } | null = null;

      let rateLimitRetries = 0;
      const maxAttempts = 5;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          setActiveProgressText(
            attempt === 1
              ? `Reading Page ${fileMeta.pageNumber}: ${fileMeta.fileName}...`
              : `Server ready ho raha hai, Page ${fileMeta.pageNumber} auto-retry (${attempt}/${maxAttempts})...`
          );

          const activeCatalogPayload = (() => {
            const stockIds = new Set<string>();
            for (const b of batches) {
              if ((b.status === 'active' || b.status === 'clearance') && (b.stripsInStock > 0 || b.looseTabsInStock > 0)) {
                stockIds.add(b.medicineId);
              }
            }
            const sorted = [...medicines].sort((a, b) => {
              const aHas = stockIds.has(a.id) ? 0 : 1;
              const bHas = stockIds.has(b.id) ? 0 : 1;
              if (aHas !== bHas) return aHas - bHas;
              return a.name.localeCompare(b.name);
            });
            return sorted.slice(0, 160).map((m) => ({
              id: m.id,
              name: m.name,
              salt: m.salt,
              packSize: m.packSize,
            }));
          })();

          response = await fetch('/api/stock/extract-bill', {
            method: 'POST',
            credentials: 'include',
            cache: 'no-store',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              fileBase64: fileMeta.base64,
              mimeType: fileMeta.mimeType,
              fileName: fileMeta.fileName,
              existingMedicines: activeCatalogPayload,
            }),
          });

          rawText = await response.text();
        } catch {
          if (attempt < maxAttempts) {
            await new Promise((resolve) => setTimeout(resolve, 1500));
            await waitForBackendReady(`Reconnecting Page ${fileMeta.pageNumber}`);
            continue;
          }
          throw new Error(
            `Network/server connection toot gaya. Page ${fileMeta.pageNumber} par Retry dabayein.`
          );
        }

        if (rawText.trim().startsWith('<')) {
          const { pageTitle, isCookieGate, isStaticAppFallback, isTransientProxyStarting } =
            classifyHtmlResponse(rawText, response.url || '');

          if (isCookieGate) {
            setNeedsSessionHelp(true);
            throw new Error(
              'Browser ne preview iframe ki session cookie block ki hui hai (isliye API request cookie-check page par chali gayi). Neeche "Open in New Tab" se app kholkar upload karein ya "Allow Cookies & Retry" dabayein.'
            );
          }

          if (isStaticAppFallback) {
            throw new Error(
              'Backend bill-scanner API is URL par active nahi hai (static HTML mila). Kripya live Development App URL par kholkar upload karein.'
            );
          }

          if (response.status === 413) {
            throw new Error(
              'Bill photo/PDF bahut badi hai (413). Chhoti photo ya kam pages ek saath try karein.'
            );
          }

          if (isTransientProxyStarting && attempt < maxAttempts) {
            await new Promise((resolve) => setTimeout(resolve, 1800));
            await waitForBackendReady(`Waking server for Page ${fileMeta.pageNumber}`);
            continue;
          }

          throw new Error(
            `Server restart ho raha tha (HTTP ${response.status}${pageTitle ? ` · ${pageTitle}` : ''}). Page ${fileMeta.pageNumber} par Retry dabayein.`
          );
        }

        if (response.status === 429 && rateLimitRetries < 1 && attempt < maxAttempts) {
          rateLimitRetries += 1;
          let waitSec = 26;
          try {
            const parsed429 = JSON.parse(rawText) as { retryAfterSeconds?: number };
            if (
              typeof parsed429?.retryAfterSeconds === 'number' &&
              parsed429.retryAfterSeconds > 0
            ) {
              waitSec = Math.min(35, Math.max(3, Math.ceil(parsed429.retryAfterSeconds)));
            }
          } catch {
            // keep default waitSec
          }
          for (let rem = waitSec; rem > 0; rem--) {
            setActiveProgressText(
              `AI quota limit reached — automatically retrying Page ${fileMeta.pageNumber} in ${rem}s...`
            );
            await new Promise((resolve) => setTimeout(resolve, 1000));
          }
          continue;
        }

        if (
          (response.status === 502 || response.status === 503 || response.status === 504) &&
          attempt < maxAttempts
        ) {
          await new Promise((resolve) => setTimeout(resolve, 350));
          continue;
        }

        try {
          data = JSON.parse(rawText);
          break;
        } catch {
          if (attempt < maxAttempts) {
            await new Promise((resolve) => setTimeout(resolve, 1200));
            continue;
          }
          throw new Error(
            `Unexpected server response (HTTP ${response.status}). Tap Retry on Page ${fileMeta.pageNumber}.`
          );
        }
      }

      setNeedsSessionHelp(false);

      if (!response || !response.ok || !data) {
        throw new Error(data?.error || 'Could not extract items from this bill page.');
      }

      const pageLabel = `Page ${fileMeta.pageNumber}`;
      const extractedList: ExtractedBillItem[] = (Array.isArray(data.items) ? data.items : []).map(
        (raw: Record<string, unknown>, idx: number) => {
          const medName = String(raw.medicineName ?? '');
          const matchedId = String(raw.matchedMedicineId ?? '');
          let validMatch = medicines.some((m) => m.id === matchedId) ? matchedId : '';
          const instant = medName.trim().length >= 2 ? findInstantMedicineMatch(medName, medicines) : undefined;
          if (!validMatch && instant?.storeMedicineId) {
            validMatch = instant.storeMedicineId;
          } else if (!validMatch && medName.trim()) {
            const cleanLower = medName.trim().toLowerCase();
            const directStore = medicines.find((m) => m.name.trim().toLowerCase() === cleanLower);
            if (directStore) validMatch = directStore.id;
          }

          const normalizeForBillMatch = (s: string) =>
            s
              .toLowerCase()
              .replace(/\b(tab|tabs|tablet|tablets|cap|caps|capsule|capsules|syp|syrup|susp|suspension|inj|injection|drop|drops|oint|ointment|gel|cream|lotion|spray|strip|pack|pcs|btl|bottle|vial|amp)\b/g, ' ')
              .replace(/\b\d+\s*[\*x]\s*\d+\b/g, ' ')
              .replace(/\b\d+\s*s\b/g, ' ')
              .replace(/[^a-z0-9]+/g, ' ')
              .replace(/\s+/g, ' ')
              .trim();

          const compactForBillMatch = (s: string) =>
            normalizeForBillMatch(s)
              .replace(/0/g, 'o')
              .replace(/1/g, 'i')
              .replace(/5/g, 's')
              .replace(/\s+/g, '');

          if (!validMatch && medName.trim()) {
            const normBill = normalizeForBillMatch(medName);
            const compactBill = compactForBillMatch(medName);
            if (normBill.length >= 3) {
              const exactNorm = medicines.find(
                (m) => normalizeForBillMatch(m.name) === normBill
              );
              if (exactNorm) {
                validMatch = exactNorm.id;
              } else {
                const compactHits = medicines.filter(
                  (m) => compactForBillMatch(m.name) === compactBill
                );
                if (compactHits.length === 1) {
                  validMatch = compactHits[0].id;
                } else {
                  const billTokens = normBill.split(' ').filter((t) => t.length >= 2);
                  if (billTokens.length >= 2) {
                    const tokenHits = medicines.filter((m) => {
                      const mt = normalizeForBillMatch(m.name).split(' ');
                      return billTokens.every((t) => mt.includes(t));
                    });
                    if (tokenHits.length === 1) {
                      validMatch = tokenHits[0].id;
                    }
                  }
                }
              }
            }
          }

          let resolvedSalt = String(raw.salt ?? medName);
          let resolvedMfg = String(raw.manufacturer ?? 'Generic');
          let resolvedHsn = String(raw.hsn ?? '3004').trim() || '3004';
          const matchedStoreMed = validMatch ? medicines.find((m) => m.id === validMatch) : undefined;
          if (matchedStoreMed) {
            if (isMissingOrPlaceholderSalt(medName, resolvedSalt) && matchedStoreMed.salt) {
              resolvedSalt = matchedStoreMed.salt;
            }
            if ((!resolvedMfg || resolvedMfg === 'Generic') && matchedStoreMed.manufacturer) {
              resolvedMfg = matchedStoreMed.manufacturer;
            }
            if (resolvedHsn === '3004' && matchedStoreMed.hsn) {
              resolvedHsn = matchedStoreMed.hsn;
            }
          } else if (instant) {
            if (isMissingOrPlaceholderSalt(medName, resolvedSalt) && !isMissingOrPlaceholderSalt(medName, instant.salt)) {
              resolvedSalt = instant.salt;
            }
            if ((!resolvedMfg || resolvedMfg === 'Generic') && instant.manufacturer) {
              resolvedMfg = instant.manufacturer;
            }
            if (resolvedHsn === '3004' && instant.hsn) {
              resolvedHsn = instant.hsn;
            }
          }

          const rawPrintedAmt = Number(raw.printedRowAmount) || Number(raw.netAmount) || 0;
          const rawNetAmt = Number(raw.netAmount) || rawPrintedAmt || 0;
          const rawScheme = String(raw.scheme ?? '');
          const rawFree = Math.max(0, Number(raw.freePacks) || 0);
          const rawLoose = Math.max(0, Number(raw.looseUnit) || 0);
          const rawQtyVal = Number(raw.noOfPack);
          const resolvedNoOfPack =
            Number.isFinite(rawQtyVal) && rawQtyVal >= 0
              ? Math.round(rawQtyVal) === 0 && rawFree <= 0 && rawLoose <= 0
                ? 1
                : Math.round(rawQtyVal)
              : rawFree > 0 || rawLoose > 0
              ? 0
              : 1;
          const [schemeA, schemeB] = parseSchemeToBoxes(rawScheme, rawFree);
          const normalizedScheme = buildSchemeString(schemeA, schemeB) || rawScheme.trim();
          const rawGstNum = Number(raw.gstRate);
          const normalizedGstRate: 0 | 5 | 12 | 18 =
            rawGstNum === 0
              ? 0
              : rawGstNum === 2.5 || rawGstNum === 5
              ? 5
              : rawGstNum === 6 || rawGstNum === 12
              ? 12
              : rawGstNum === 9 || rawGstNum === 18
              ? 18
              : 12;
          const baseRow: ExtractedBillItem = {
            rowId: `ext-${fileMeta.fileId}-${idx}`,
            sourceFileId: fileMeta.fileId,
            sourceLabel: pageLabel,
            included: true,
            matchedMedicineId: validMatch,
            medicineName: medName,
            manufacturer: resolvedMfg,
            salt: resolvedSalt,
            hsn: resolvedHsn,
            batchNo: String(raw.batchNo ?? ''),
            expiry: String(raw.expiry ?? '09/28'),
            gstRate: normalizedGstRate,
            unitPerPack: String(Math.max(1, Number(raw.unitPerPack) || 10)),
            packUnit: String(raw.packUnit ?? 'Tab'),
            noOfPack: String(resolvedNoOfPack),
            looseUnit: String(rawLoose),
            scheme: normalizedScheme,
            schemeA,
            schemeB,
            freePacks: rawFree,
            purchaseRate: String(Number(raw.purchaseRate) || 0),
            discountPct: String(Number(raw.discountPct) || 0),
            gstMode: raw.gstMode === 'incl' ? 'incl' : 'excl',
            mrp: String(Number(raw.mrp) || 0),
            retailRate: String(Number(raw.retailRate) || Number(raw.mrp) || 0),
            doctorRate: String(Number(raw.doctorRate) || 0),
            netRate: '0',
            rowGrossAmount: rawPrintedAmt,
            rowDiscAmount: 0,
            taxableAmount: rawPrintedAmt,
            gstAmount: 0,
            netAmount: rawNetAmt,
            printedNetAmount: rawPrintedAmt > 0 ? round2(rawPrintedAmt) : undefined,
            schedule: 'OTC',
          };

          const calc = recalculateRowAmounts(baseRow, currentDiscIncluded);
          baseRow.rowGrossAmount = calc.rowGrossAmount;
          baseRow.rowDiscAmount = calc.rowDiscAmount;
          baseRow.taxableAmount = calc.taxableAmount;
          baseRow.gstAmount = calc.gstAmount;
          baseRow.netAmount = calc.netAmount;
          baseRow.netRate = calc.netRate;
          baseRow.freePacks = calc.freePacks;
          return baseRow;
        }
      );

      if (extractedList.length === 0) {
        throw new Error(
          `No medicine rows detected on ${pageLabel} (${fileMeta.fileName}). Try a clearer photo or Retry.`
        );
      }

      const extBillNet = round2(Math.max(0, Number(data.billNetAmount) || 0));
      let extBillDisc = round2(Math.max(0, Number(data.billDiscountAmount) || 0));
      const extRoundOffRaw = Number(data.roundOff);
      const extRoundOff = Number.isFinite(extRoundOffRaw) ? round2(extRoundOffRaw) : 0;

      // Prevent double-counting row DIS% when the invoice footer's DISC equals sum of row discounts
      const sumExtractedRowDisc = round2(
        extractedList.reduce((s, r) => s + r.rowDiscAmount, 0)
      );
      if (
        extBillDisc > 0 &&
        sumExtractedRowDisc > 0 &&
        Math.abs(extBillDisc - sumExtractedRowDisc) <= Math.max(1.5, sumExtractedRowDisc * 0.03)
      ) {
        extBillDisc = 0;
      }

      const extDist = String(data.distributorName || '').trim();
      if (!distributorEditedRef.current) {
        if (extDist && extDist !== 'Wholesale Stockist') {
          setDistributorName((prev) =>
            !prev.trim() || prev === 'Wholesale Stockist' ? extDist : prev
          );
        } else {
          setDistributorName((prev) => prev || 'Wholesale Stockist');
        }
      }

      const extInv = String(data.invoiceNo || '').trim();
      if (extInv && !invoiceNoEditedRef.current) {
        setInvoiceNo((prev) => prev || extInv);
      }

      const extDateIso = normalizeToIsoDate(String(data.invoiceDate || ''));
      if (extDateIso && !billDateEditedRef.current) {
        setBillDateIso(extDateIso);
      }

      setUploadedFiles((prev) =>
        prev.map((f) =>
          f.fileId === fileMeta.fileId
            ? { ...f, status: 'done', itemCount: extractedList.length, errorMsg: undefined }
            : f
        )
      );

      return {
        fileId: fileMeta.fileId,
        pageNumber: fileMeta.pageNumber,
        extractedList,
        extBillNet,
        extBillDisc,
        extRoundOff,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to process bill page.';
      setUploadedFiles((prev) =>
        prev.map((f) =>
          f.fileId === fileMeta.fileId ? { ...f, status: 'error', errorMsg: msg } : f
        )
      );
      throw new Error(msg);
    }
  };

  const handleScanPendingPages = async (explicitFiles?: UploadedBillFile[]) => {
    const sourceList = explicitFiles ?? uploadedFiles;
    const pendingTargets = sourceList.filter(
      (f) =>
        (f.status === 'queued' || f.status === 'error') &&
        Boolean(f.preparedBase64 && f.preparedMimeType)
    );

    if (pendingTargets.length === 0) {
      if (items.length > 0 || sourceList.length > 0) {
        goToStep(2);
      }
      return;
    }

    setErrorMsg(null);
    setLoading(true);
    let failedCount = 0;
    let lastErr = '';
    let completedCount = 0;
    const pageResults: PageExtractionResult[] = [];
    const allExtracted: ExtractedBillItem[] = [];

    try {
      setActiveProgressText(
        pendingTargets.length === 1
          ? `Reading Page ${pendingTargets[0].pageNumber}: ${pendingTargets[0].fileName}...`
          : `Scanning ${pendingTargets.length} bill pages in parallel...`
      );

      let cursor = 0;
      const concurrency = Math.min(3, pendingTargets.length);
      const runWorker = async () => {
        while (cursor < pendingTargets.length) {
          const entry = pendingTargets[cursor++];
          try {
            const result = await extractSinglePage(
              {
                fileId: entry.fileId,
                pageNumber: entry.pageNumber,
                fileName: entry.fileName,
                base64: entry.preparedBase64!,
                mimeType: entry.preparedMimeType!,
              },
              discIncludedRef.current
            );
            pageResults.push(result);
            allExtracted.push(...result.extractedList);
          } catch (err: unknown) {
            failedCount += 1;
            lastErr = err instanceof Error ? err.message : 'Failed to extract page.';
          } finally {
            completedCount += 1;
            if (pendingTargets.length > 1) {
              setActiveProgressText(
                `Scanned ${completedCount} of ${pendingTargets.length} pages...`
              );
            }
          }
        }
      };

      await Promise.all(Array.from({ length: concurrency }, () => runWorker()));

      if (pageResults.length > 0) {
        reconcileBatchExtractions(pageResults, sourceList);
      }

      if (failedCount > 0) {
        setErrorMsg(
          failedCount === pendingTargets.length
            ? lastErr
            : `${failedCount} page(s) could not be read. Tap Retry on the red page card(s) above.`
        );
      } else if (allExtracted.length > 0 || items.length > 0) {
        goToStep(2);
        const missingSaltRows = allExtracted.filter(
          (r) => r.medicineName.trim().length >= 2 && isMissingOrPlaceholderSalt(r.medicineName, r.salt)
        );
        if (missingSaltRows.length > 0) {
          void runSaltLookupForRows(missingSaltRows, true);
        }
      }
    } finally {
      setLoading(false);
      setActiveProgressText('');
    }
  };

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const selectedFiles = Array.from(fileList);

    setErrorMsg(null);
    setLoading(true);

    try {
      const pdfEntries: UploadedBillFile[] = [];
      const cropItems: PendingCropQueueItem[] = [];

      for (const file of selectedFiles) {
        pageCounterRef.current += 1;
        const pageNumber = pageCounterRef.current;
        const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');

        if (isPdf) {
          const fileId = `file-${Date.now()}-${pageNumber}-${Math.random().toString(36).slice(2, 6)}`;
          setActiveProgressText(`Preparing PDF Page ${pageNumber}: ${file.name}...`);
          const prepared = await prepareFileForUpload(file);
          pdfEntries.push({
            fileId,
            pageNumber,
            fileName: file.name,
            previewUrl: prepared.previewUrl,
            isPdf: true,
            status: 'queued',
            itemCount: 0,
            preparedBase64: prepared.base64,
            preparedMimeType: prepared.mimeType,
          });
        } else {
          setActiveProgressText(`Opening Paper Scanner for Page ${pageNumber}...`);
          try {
            const rawImg = await prepareRawImageForCropper(file);
            cropItems.push({
              fileName: file.name || `Bill-Page-${pageNumber}.jpg`,
              pageNumber,
              rawDataUrl: rawImg.dataUrl,
              width: rawImg.width,
              height: rawImg.height,
            });
          } catch {
            // Fallback if canvas decode fails (e.g. HEIC)
            const fileId = `file-${Date.now()}-${pageNumber}-${Math.random().toString(36).slice(2, 6)}`;
            const prepared = await prepareFileForUpload(file);
            pdfEntries.push({
              fileId,
              pageNumber,
              fileName: file.name,
              previewUrl: prepared.previewUrl,
              isPdf: false,
              status: 'queued',
              itemCount: 0,
              preparedBase64: prepared.base64,
              preparedMimeType: prepared.mimeType,
            });
          }
        }
      }

      if (pdfEntries.length > 0) {
        setUploadedFiles((prev) => [...prev, ...pdfEntries]);
        if (cropItems.length === 0) {
          // If only PDFs were added, keep them ready or let user tap ✓
          const firstPdf = pdfEntries[0];
          if (firstPdf) {
            setPreviewFileId((prev) => prev ?? firstPdf.fileId);
          }
          setDraftNotice(`${pdfEntries.length} PDF page(s) ready — tap ✓ to scan & map`);
          setTimeout(() => setDraftNotice(null), 2600);
        }
      }

      if (cropItems.length > 0) {
        const [firstCrop, ...restCrops] = cropItems;
        setPendingCropQueue((prev) => [...prev, ...restCrops]);
        setActiveCropSession((prev) =>
          prev ?? {
            mode: 'new-capture',
            fileName: firstCrop.fileName,
            pageNumber: firstCrop.pageNumber,
            rawDataUrl: firstCrop.rawDataUrl,
            width: firstCrop.width,
            height: firstCrop.height,
          }
        );
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to process selected bill files.';
      setErrorMsg(msg);
    } finally {
      setLoading(false);
      setActiveProgressText('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (cameraInputRef.current) cameraInputRef.current.value = '';
    }
  };

  const handleOpenReCrop = async (fileEntry: UploadedBillFile) => {
    const rawUrl = fileEntry.rawPreviewUrl ?? fileEntry.previewUrl;
    if (!rawUrl || loading) return;
    try {
      const dims = await new Promise<{ w: number; h: number }>((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve({ w: im.naturalWidth || im.width, h: im.naturalHeight || im.height });
        im.onerror = () => reject(new Error('Image load error'));
        im.src = rawUrl;
      });
      setActiveCropSession({
        mode: 'recrop',
        targetFileId: fileEntry.fileId,
        fileName: fileEntry.fileName,
        pageNumber: fileEntry.pageNumber,
        rawDataUrl: rawUrl,
        width: dims.w,
        height: dims.h,
        initialQuad: fileEntry.cropQuad,
        initialFilter: fileEntry.scanFilter ?? 'auto-scan',
      });
    } catch {
      setErrorMsg('Could not open paper cropper for this photo.');
    }
  };

  const handleMobileCameraCapture = async (payload: MobileCameraCapturePayload) => {
    setShowMobileCameraScanner(false);
    setErrorMsg(null);
    pageCounterRef.current += 1;
    const pageNumber = pageCounterRef.current;

    // Explicit manual crop button tapped inside camera -> open cropper
    if (payload.autoProcess === false) {
      setActiveCropSession({
        mode: 'new-capture',
        fileName: payload.fileName,
        pageNumber,
        rawDataUrl: payload.dataUrl,
        width: payload.width,
        height: payload.height,
      });
      return;
    }

    // Full-screen auto-scan -> safely crop full detected bill (never cut half!) & go straight to Mapping
    setLoading(true);
    setActiveProgressText('Auto-detected bill — scanning straight into mapping...');
    try {
      let useQuad: QuadPoints = FULL_IMAGE_QUAD;
      if (
        payload.detectedConfident &&
        payload.detectedQuad &&
        polygonAreaNormalized(payload.detectedQuad) >= 0.32
      ) {
        useQuad = padQuadOutward(payload.detectedQuad, 0.025);
      } else {
        const recheck = await detectPaperBoundary(payload.dataUrl);
        if (recheck.confident && polygonAreaNormalized(recheck.quad) >= 0.32) {
          useQuad = padQuadOutward(recheck.quad, 0.025);
        }
      }

      const warped = await warpAndEnhanceDocument(payload.dataUrl, useQuad, 'auto-scan');
      const fileId = `file-${Date.now()}-${pageNumber}-${Math.random().toString(36).slice(2, 6)}`;
      const newEntry: UploadedBillFile = {
        fileId,
        pageNumber,
        fileName: payload.fileName,
        previewUrl: warped.previewUrl,
        rawPreviewUrl: payload.dataUrl,
        cropQuad: useQuad,
        scanFilter: 'auto-scan',
        isPdf: false,
        status: 'queued',
        itemCount: 0,
        preparedBase64: warped.base64,
        preparedMimeType: warped.mimeType,
      };
      const nextUploaded = [...uploadedFiles, newEntry];
      setUploadedFiles(nextUploaded);
      setPreviewFileId(newEntry.fileId);
      await handleScanPendingPages(nextUploaded);
    } catch {
      // Fallback: open manual crop screen so photo is never lost
      setLoading(false);
      setActiveProgressText('');
      setActiveCropSession({
        mode: 'new-capture',
        fileName: payload.fileName,
        pageNumber,
        rawDataUrl: payload.dataUrl,
        width: payload.width,
        height: payload.height,
      });
    }
  };

  const handleCropConfirm = async (payload: DocumentCropConfirmPayload) => {
    const session = activeCropSession;
    if (!session) return;

    if (session.mode === 'recrop' && session.targetFileId) {
      setUploadedFiles((prev) =>
        prev.map((f) =>
          f.fileId === session.targetFileId
            ? {
                ...f,
                previewUrl: payload.cropped.previewUrl,
                rawPreviewUrl: payload.rawDataUrl,
                cropQuad: payload.quad,
                scanFilter: payload.filterMode,
                preparedBase64: payload.cropped.base64,
                preparedMimeType: payload.cropped.mimeType,
                status: 'queued',
                errorMsg: undefined,
              }
            : f
        )
      );
      setActiveCropSession(null);
      setDraftNotice(`Updated paper crop for Page ${session.pageNumber} — tap Re-scan or ✓ to update`);
      setTimeout(() => setDraftNotice(null), 2600);
      return;
    }

    // New capture: add cropped file to tray
    const fileId = `file-${Date.now()}-${session.pageNumber}-${Math.random().toString(36).slice(2, 6)}`;
    const newEntry: UploadedBillFile = {
      fileId,
      pageNumber: session.pageNumber,
      fileName: session.fileName,
      previewUrl: payload.cropped.previewUrl,
      rawPreviewUrl: payload.rawDataUrl,
      cropQuad: payload.quad,
      scanFilter: payload.filterMode,
      isPdf: false,
      status: 'queued',
      itemCount: 0,
      preparedBase64: payload.cropped.base64,
      preparedMimeType: payload.cropped.mimeType,
    };

    if (payload.action === 'done-and-map') {
      const remainingQueue = [...pendingCropQueue];
      const extraAutoCropped: UploadedBillFile[] = [];

      setActiveCropSession(null);
      setPendingCropQueue([]);

      if (remainingQueue.length > 0) {
        setLoading(true);
        setActiveProgressText(`Auto-cropping ${remainingQueue.length} remaining page(s)...`);
        const autoCropped = await Promise.all(
          remainingQueue.map(async (rem): Promise<UploadedBillFile | null> => {
            try {
              const detected = await detectPaperBoundary(rem.rawDataUrl);
              const warped = await warpAndEnhanceDocument(
                rem.rawDataUrl,
                detected.quad,
                payload.filterMode
              );
              return {
                fileId: `file-${Date.now()}-${rem.pageNumber}-${Math.random().toString(36).slice(2, 6)}`,
                pageNumber: rem.pageNumber,
                fileName: rem.fileName,
                previewUrl: warped.previewUrl,
                rawPreviewUrl: rem.rawDataUrl,
                cropQuad: detected.quad,
                scanFilter: payload.filterMode,
                isPdf: false,
                status: 'queued',
                itemCount: 0,
                preparedBase64: warped.base64,
                preparedMimeType: warped.mimeType,
              };
            } catch {
              return null;
            }
          })
        );
        for (const item of autoCropped) {
          if (item) extraAutoCropped.push(item);
        }
      }

      const nextUploaded = [...uploadedFiles, newEntry, ...extraAutoCropped];
      setUploadedFiles(nextUploaded);
      setPreviewFileId(newEntry.fileId);
      await handleScanPendingPages(nextUploaded);
      return;
    }

    // Save & add more photos
    const nextUploaded = [...uploadedFiles, newEntry];
    setUploadedFiles(nextUploaded);
    setPreviewFileId(newEntry.fileId);

    if (pendingCropQueue.length > 0) {
      const [nextItem, ...rest] = pendingCropQueue;
      setPendingCropQueue(rest);
      setActiveCropSession({
        mode: 'new-capture',
        fileName: nextItem.fileName,
        pageNumber: nextItem.pageNumber,
        rawDataUrl: nextItem.rawDataUrl,
        width: nextItem.width,
        height: nextItem.height,
      });
    } else {
      setActiveCropSession(null);
      setDraftNotice(`Page ${session.pageNumber} saved — take another photo or tap ✓ to scan & map`);
      setTimeout(() => setDraftNotice(null), 2800);
    }
  };

  const handleRetryPage = async (fileEntry: UploadedBillFile) => {
    if (!fileEntry.preparedBase64 || !fileEntry.preparedMimeType || loading) return;
    setErrorMsg(null);
    setLoading(true);
    setActiveProgressText(`Re-scanning Page ${fileEntry.pageNumber}: ${fileEntry.fileName}...`);
    try {
      const result = await extractSinglePage(
        {
          fileId: fileEntry.fileId,
          pageNumber: fileEntry.pageNumber,
          fileName: fileEntry.fileName,
          base64: fileEntry.preparedBase64,
          mimeType: fileEntry.preparedMimeType,
        },
        discIncludedRef.current
      );
      reconcileBatchExtractions([result], uploadedFiles);
      const missingSalt = result.extractedList.filter(
        (r) => r.medicineName.trim().length >= 2 && isMissingOrPlaceholderSalt(r.medicineName, r.salt)
      );
      if (missingSalt.length > 0) {
        void runSaltLookupForRows(missingSalt, true);
      }
      setDraftNotice(`Page ${fileEntry.pageNumber} re-scanned`);
      setTimeout(() => setDraftNotice(null), 2400);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Re-scan failed for this page.');
    } finally {
      setLoading(false);
      setActiveProgressText('');
    }
  };

  const handleRotateUploadedFile = async (
    fileEntry: UploadedBillFile,
    clockwise: boolean
  ) => {
    if (!fileEntry.previewUrl || fileEntry.isPdf || loading) return;
    setErrorMsg(null);
    setLoading(true);
    setActiveProgressText(`Rotating Page ${fileEntry.pageNumber}...`);
    try {
      const rotPreview = await rotateImageUrl90(fileEntry.previewUrl, clockwise);
      let rotRawUrl = fileEntry.rawPreviewUrl;
      if (fileEntry.rawPreviewUrl) {
        try {
          const rotRaw = await rotateImageUrl90(fileEntry.rawPreviewUrl, clockwise);
          rotRawUrl = rotRaw.dataUrl;
        } catch {
          rotRawUrl = rotPreview.dataUrl;
        }
      }
      const commaIdx = rotPreview.dataUrl.indexOf(',');
      const nextBase64 =
        commaIdx >= 0 ? rotPreview.dataUrl.slice(commaIdx + 1) : rotPreview.dataUrl;

      setUploadedFiles((prev) =>
        prev.map((f) =>
          f.fileId === fileEntry.fileId
            ? {
                ...f,
                previewUrl: rotPreview.dataUrl,
                rawPreviewUrl: rotRawUrl,
                cropQuad: undefined,
                preparedBase64: nextBase64,
                preparedMimeType: 'image/jpeg',
                status: 'queued',
                errorMsg: undefined,
              }
            : f
        )
      );
      setDraftNotice(
        `Page ${fileEntry.pageNumber} rotated ${clockwise ? '90° right' : '90° left'} — tap Re-scan or ✓ Scan`
      );
      setTimeout(() => setDraftNotice(null), 2800);
    } catch {
      setErrorMsg('Could not rotate this bill photo.');
    } finally {
      setLoading(false);
      setActiveProgressText('');
    }
  };

  const handleReplaceFile = async (fileList: FileList | null) => {
    const targetFileId = replaceTargetFileIdRef.current;
    replaceTargetFileIdRef.current = null;
    if (replaceFileInputRef.current) replaceFileInputRef.current.value = '';
    if (!fileList || fileList.length === 0 || !targetFileId || loading) return;

    const existingEntry = uploadedFiles.find((f) => f.fileId === targetFileId);
    if (!existingEntry) return;

    const nextFile = fileList[0];
    setErrorMsg(null);
    setLoading(true);
    setActiveProgressText(`Replacing Page ${existingEntry.pageNumber}: ${nextFile.name}...`);

    try {
      const isPdf =
        nextFile.type === 'application/pdf' || nextFile.name.toLowerCase().endsWith('.pdf');
      const prepared = await prepareFileForUpload(nextFile);

      setUploadedFiles((prev) =>
        prev.map((f) =>
          f.fileId === targetFileId
            ? {
                ...f,
                fileName: nextFile.name,
                previewUrl: prepared.previewUrl,
                isPdf,
                status: 'queued',
                itemCount: 0,
                errorMsg: undefined,
                preparedBase64: prepared.base64,
                preparedMimeType: prepared.mimeType,
              }
            : f
        )
      );
      setPreviewFileId(targetFileId);

      const result = await extractSinglePage(
        {
          fileId: targetFileId,
          pageNumber: existingEntry.pageNumber,
          fileName: nextFile.name,
          base64: prepared.base64,
          mimeType: prepared.mimeType,
        },
        discIncludedRef.current
      );
      reconcileBatchExtractions([result], uploadedFiles);
      const missingSalt = result.extractedList.filter(
        (r) => r.medicineName.trim().length >= 2 && isMissingOrPlaceholderSalt(r.medicineName, r.salt)
      );
      if (missingSalt.length > 0) {
        void runSaltLookupForRows(missingSalt, true);
      }
      setDraftNotice(`Page ${existingEntry.pageNumber} replaced & re-detected`);
      setTimeout(() => setDraftNotice(null), 2600);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not replace and scan bill page.');
    } finally {
      setLoading(false);
      setActiveProgressText('');
    }
  };

  const handleRemovePage = (fileId: string) => {
    const remaining = uploadedFiles.filter((f) => f.fileId !== fileId);
    setUploadedFiles(remaining);
    setItems((prev) => prev.filter((item) => item.sourceFileId !== fileId));
    if (previewFileId === fileId) {
      setPreviewFileId((remaining.find((f) => f.previewUrl) ?? remaining[0])?.fileId ?? null);
    }
  };

  const handleAddManualRow = () => {
    const activePage =
      uploadedFiles.find((f) => f.fileId === previewFileId) ?? uploadedFiles[0];
    const rowId = `manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const row: ExtractedBillItem = {
      rowId,
      sourceFileId: activePage?.fileId ?? 'manual',
      sourceLabel: activePage ? `Page ${activePage.pageNumber}` : 'Manual',
      included: true,
      matchedMedicineId: '',
      medicineName: '',
      manufacturer: 'Generic',
      salt: '',
      hsn: '3004',
      batchNo: '',
      expiry: '09/28',
      gstRate: 5,
      unitPerPack: '10',
      packUnit: 'Tab',
      noOfPack: '1',
      looseUnit: '0',
      scheme: '',
      schemeA: '',
      schemeB: '',
      freePacks: 0,
      purchaseRate: '0',
      discountPct: '0',
      gstMode: gstIncludedInPtr ? 'incl' : 'excl',
      mrp: '0',
      retailRate: '0',
      doctorRate: '0',
      netRate: '0',
      rowGrossAmount: 0,
      rowDiscAmount: 0,
      taxableAmount: 0,
      gstAmount: 0,
      netAmount: 0,
      schedule: 'OTC',
    };
    setItems((prev) => [...prev, row]);
    setGridFilterQuery('');
    setErrorMsg(null);
    if (step === 1) {
      goToStep(2);
    }
    requestAnimationFrame(() => {
      const inputEl = rowInputRefs.current[rowId];
      if (inputEl) {
        inputEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        inputEl.focus();
      }
    });
  };

  const handleDeleteRow = (rowId: string) => {
    setItems((prev) => prev.filter((item) => item.rowId !== rowId));
    if (focusedOcrRowId === rowId) setFocusedOcrRowId(null);
    if (stockPickerRowId === rowId) setStockPickerRowId(null);
  };

  const handleDuplicateRow = (rowId: string) => {
    const newRowId = `split-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setItems((prev) => {
      const idx = prev.findIndex((x) => x.rowId === rowId);
      if (idx < 0) return prev;
      const src = prev[idx];
      const clone: ExtractedBillItem = {
        ...src,
        rowId: newRowId,
        batchNo: '',
        sourceLabel: src.sourceLabel.includes('(Split)')
          ? src.sourceLabel
          : `${src.sourceLabel} (Split)`,
      };
      return [...prev.slice(0, idx + 1), clone, ...prev.slice(idx + 1)];
    });
    setFocusedOcrRowId(newRowId);
    requestAnimationFrame(() => {
      const inputEl = rowInputRefs.current[newRowId];
      if (inputEl) {
        inputEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        inputEl.focus();
      }
    });
  };

  const handleToggleDiscIncluded = (checked: boolean) => {
    setDiscIncludedInPtr(checked);
    setItems((prev) =>
      prev.map((item) => {
        const calc = recalculateRowAmounts(item, checked);
        return {
          ...item,
          rowGrossAmount: calc.rowGrossAmount,
          rowDiscAmount: calc.rowDiscAmount,
          taxableAmount: calc.taxableAmount,
          gstAmount: calc.gstAmount,
          netAmount: calc.netAmount,
          netRate: calc.netRate,
          freePacks: calc.freePacks,
        };
      })
    );
  };

  const handleToggleGstIncluded = (checked: boolean) => {
    setGstIncludedInPtr(checked);
    const nextMode: 'incl' | 'excl' = checked ? 'incl' : 'excl';
    setItems((prev) =>
      prev.map((item) => {
        const updated = { ...item, gstMode: nextMode };
        const calc = recalculateRowAmounts(updated, discIncludedInPtr);
        return {
          ...updated,
          rowGrossAmount: calc.rowGrossAmount,
          rowDiscAmount: calc.rowDiscAmount,
          taxableAmount: calc.taxableAmount,
          gstAmount: calc.gstAmount,
          netAmount: calc.netAmount,
          netRate: calc.netRate,
          freePacks: calc.freePacks,
        };
      })
    );
  };

  const handleSelectStockMedicine = (rowId: string, medId: string) => {
    const matchedMed = medicines.find((m) => m.id === medId);
    setItems((prev) =>
      prev.map((item) => {
        if (item.rowId !== rowId) return item;
        if (!matchedMed) {
          return { ...item, matchedMedicineId: '' };
        }
        const canAutoSyncMeta = !item.metaEdited;
        const matchedHasValidSalt = !isMissingOrPlaceholderSalt(matchedMed.name, matchedMed.salt);
        const currentSaltEmptyOrMissing = isMissingOrPlaceholderSalt(item.medicineName, item.salt);
        const nextSalt =
          (canAutoSyncMeta || currentSaltEmptyOrMissing) && matchedHasValidSalt
            ? matchedMed.salt
            : item.salt || matchedMed.salt;
        const next: ExtractedBillItem = {
          ...item,
          matchedMedicineId: matchedMed.id,
          salt: nextSalt,
          hsn: item.hsn && item.hsn !== '3004' ? item.hsn : matchedMed.hsn || '3004',
          packUnit: item.packUnit && item.packUnit !== 'Tab' ? item.packUnit : matchedMed.packUnit || 'Tab',
          manufacturer:
            (canAutoSyncMeta || !item.manufacturer || item.manufacturer === 'Generic') &&
            matchedMed.manufacturer
              ? matchedMed.manufacturer
              : item.manufacturer,
          schedule: item.schedule,
        };
        return next;
      })
    );
  };

  const updateItem = (rowId: string, patch: Partial<ExtractedBillItem>) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.rowId !== rowId) return item;
        const next = { ...item, ...patch };
        if (patch.schemeA !== undefined || patch.schemeB !== undefined) {
          next.scheme = buildSchemeString(next.schemeA, next.schemeB);
        }
        if (
          patch.mrp !== undefined &&
          patch.retailRate === undefined &&
          (item.retailRate.trim() === '' ||
            item.retailRate === '0' ||
            item.retailRate === item.mrp)
        ) {
          next.retailRate = patch.mrp;
        }
        if (
          patch.noOfPack !== undefined ||
          patch.looseUnit !== undefined ||
          patch.unitPerPack !== undefined ||
          patch.purchaseRate !== undefined ||
          patch.discountPct !== undefined ||
          patch.scheme !== undefined ||
          patch.schemeA !== undefined ||
          patch.schemeB !== undefined ||
          patch.gstRate !== undefined ||
          patch.gstMode !== undefined
        ) {
          const calc = recalculateRowAmounts(next, discIncludedInPtr);
          next.rowGrossAmount = calc.rowGrossAmount;
          next.rowDiscAmount = calc.rowDiscAmount;
          next.taxableAmount = calc.taxableAmount;
          next.gstAmount = calc.gstAmount;
          next.netAmount = calc.netAmount;
          next.netRate = calc.netRate;
          next.freePacks = calc.freePacks;
        }
        return next;
      })
    );
  };

  const selectedItems = items.filter((i) => i.included);
  const rawItemsSubTotal = round2(selectedItems.reduce((sum, i) => sum + i.rowGrossAmount, 0));
  const rawItemsDiscTotal = round2(selectedItems.reduce((sum, i) => sum + i.rowDiscAmount, 0));
  const rawItemsTaxable = round2(selectedItems.reduce((sum, i) => sum + i.taxableAmount, 0));
  const selectedTotal = round2(selectedItems.reduce((sum, i) => sum + i.netAmount, 0));
  const rawBillDiscount = toPosNum(billDiscountAmt, 0);
  const billDiscountNum =
    billDiscountMode === 'before-gst'
      ? Math.min(rawItemsTaxable, rawBillDiscount)
      : Math.min(selectedTotal, rawBillDiscount);
  const billDiscFactor =
    billDiscountMode === 'before-gst' && rawItemsTaxable > 0 && billDiscountNum > 0
      ? Math.max(0, (rawItemsTaxable - billDiscountNum) / rawItemsTaxable)
      : 1;
  const roundOffNum = toSignedNum(roundOffAmt);

  // Slab-wise GST breakdown matching Marg ERP (SUB TOTAL, DISC., TAXABLE, SGST, CGST, TOTAL GST)
  const gstSlabs = ([0, 5, 12, 18] as const)
    .map((slab) => {
      const slabItems = selectedItems.filter((i) => i.gstRate === slab);
      if (slabItems.length === 0) return null;
      const subTotal = round2(slabItems.reduce((s, i) => s + i.rowGrossAmount, 0));
      const rowDisc = round2(slabItems.reduce((s, i) => s + i.rowDiscAmount, 0));
      const rawSlabTaxable = round2(slabItems.reduce((s, i) => s + i.taxableAmount, 0));
      const rawSlabGst = round2(slabItems.reduce((s, i) => s + i.gstAmount, 0));
      const hasInclRows = slabItems.some((i) => i.gstMode === 'incl');
      const extraDiscShare =
        billDiscountMode === 'before-gst' && billDiscountNum > 0
          ? round2(rawSlabTaxable - rawSlabTaxable * billDiscFactor)
          : 0;
      const disc = round2(rowDisc + extraDiscShare);
      const taxable =
        billDiscountMode === 'before-gst' && billDiscountNum > 0
          ? round2(rawSlabTaxable * billDiscFactor)
          : rawSlabTaxable;

      let sgst = 0;
      let cgst = 0;
      let gstTotal = 0;
      if (slab > 0) {
        if (!hasInclRows) {
          // Standard Indian GST invoice footer rounds SGST and CGST independently at slab level
          sgst = round2(taxable * (slab / 200));
          cgst = round2(taxable * (slab / 200));
          gstTotal = round2(sgst + cgst);
        } else {
          gstTotal =
            billDiscountMode === 'before-gst' && billDiscountNum > 0
              ? round2(taxable * (slab / 100))
              : rawSlabGst;
          cgst = round2(gstTotal / 2);
          sgst = round2(gstTotal - cgst);
        }
      }
      const grossSlab = round2(taxable + gstTotal);
      return {
        slab,
        count: slabItems.length,
        subTotal,
        disc,
        taxable,
        cgst,
        sgst,
        gstTotal,
        grossSlab,
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  const totalSubTotal = round2(gstSlabs.reduce((s, g) => s + g.subTotal, 0));
  const totalSlabDisc = round2(gstSlabs.reduce((s, g) => s + g.disc, 0));
  const totalTaxable = round2(gstSlabs.reduce((s, g) => s + g.taxable, 0));
  const totalCgst = round2(gstSlabs.reduce((s, g) => s + g.cgst, 0));
  const totalSgst = round2(gstSlabs.reduce((s, g) => s + g.sgst, 0));
  const totalGstAmount = round2(gstSlabs.reduce((s, g) => s + g.gstTotal, 0));
  const itemsAfterBillDiscAndGst =
    billDiscountMode === 'before-gst'
      ? round2(totalTaxable + totalGstAmount)
      : round2(Math.max(0, totalTaxable + totalGstAmount - billDiscountNum));
  const finalBillTotal = Math.max(0, round2(itemsAfterBillDiscAndGst + roundOffNum));
  const printedBillNetNum = toPosNum(printedBillNetAmt, 0);
  const billMatchDiff = printedBillNetNum > 0 ? round2(finalBillTotal - printedBillNetNum) : 0;

  const mappedOcrCount = items.filter((i) => Boolean(i.matchedMedicineId)).length;
  const unmappedOcrCount = items.length - mappedOcrCount;

  const handleJumpToFlaggedRow = () => {
    if (flaggedRowIds.length === 0) return;
    const curIdx = focusedOcrRowId ? flaggedRowIds.indexOf(focusedOcrRowId) : -1;
    const nextRowId = flaggedRowIds[(curIdx + 1) % flaggedRowIds.length];
    if (gridFilterQuery) {
      setGridFilterQuery('');
    }
    setFocusedOcrRowId(nextRowId);
    setTimeout(() => {
      const el = rowInputRefs.current[nextRowId];
      el?.focus();
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 20);
  };

  const inspectedBillItem =
    items.find((i) => i.rowId === focusedOcrRowId) ?? filteredGridItems[0] ?? items[0] ?? null;
  const inspectedMatchedMed = inspectedBillItem?.matchedMedicineId
    ? medicines.find((m) => m.id === inspectedBillItem.matchedMedicineId)
    : undefined;
  const inspectedMedStock = inspectedMatchedMed
    ? batches
        .filter((b) => b.medicineId === inspectedMatchedMed.id && b.status !== 'returned')
        .reduce((s, b) => s + b.stripsInStock, 0)
    : 0;
  const missingSaltItems = items.filter(
    (i) =>
      i.medicineName.trim().length >= 2 &&
      isMissingOrPlaceholderSalt(i.medicineName, i.salt)
  );

  const runSaltLookupForRows = async (
    targetRows: ExtractedBillItem[],
    silent = false
  ) => {
    const pending = targetRows.filter(
      (r) =>
        r.medicineName.trim().length >= 2 &&
        isMissingOrPlaceholderSalt(r.medicineName, r.salt) &&
        !saltLookupInFlightRef.current.has(r.rowId)
    );
    if (pending.length === 0) return;

    // 1. Instant 0ms local master resolution first
    const instantMap = new Map<
      string,
      { salt: string; manufacturer: string; hsn: string; gstPct: 0 | 5 | 12 | 18 }
    >();
    const remaining: ExtractedBillItem[] = [];

    for (const row of pending) {
      const instant = findInstantMedicineMatch(row.medicineName.trim(), medicines);
      if (instant && !isMissingOrPlaceholderSalt(row.medicineName, instant.salt)) {
        instantMap.set(row.rowId, {
          salt: instant.salt,
          manufacturer: instant.manufacturer,
          hsn: instant.hsn,
          gstPct: instant.gstPct,
        });
      } else {
        remaining.push(row);
      }
    }

    if (instantMap.size > 0) {
      setItems((prev) =>
        prev.map((row) => {
          const hit = instantMap.get(row.rowId);
          if (!hit) return row;
          return {
            ...row,
            salt: hit.salt,
            manufacturer:
              hit.manufacturer &&
              hit.manufacturer !== 'Generic' &&
              (!row.manufacturer || row.manufacturer === 'Generic')
                ? hit.manufacturer
                : row.manufacturer,
            hsn: !row.hsn || row.hsn === '3004' ? hit.hsn : row.hsn,
          };
        })
      );
      if (!silent && remaining.length === 0) {
        setDraftNotice(
          `Auto-fed salt/formula for ${instantMap.size} item${instantMap.size > 1 ? 's' : ''}`
        );
        setTimeout(() => setDraftNotice(null), 2600);
        return;
      }
    }

    if (remaining.length === 0) return;

    remaining.forEach((r) => saltLookupInFlightRef.current.add(r.rowId));
    if (!silent) {
      setSaltLookupLoading(true);
      setErrorMsg(null);
    }

    try {
      const results = await lookupMedicineSaltsApi(
        remaining.map((r) => ({
          key: r.rowId,
          medicineName: r.medicineName.trim(),
          manufacturer:
            r.manufacturer && r.manufacturer !== 'Generic' ? r.manufacturer : undefined,
        }))
      );
      const byRowId = new Map(results.map((res) => [res.key, res]));
      let filledCount = instantMap.size;

      setItems((prev) =>
        prev.map((row) => {
          const found = byRowId.get(row.rowId);
          if (!found || isMissingOrPlaceholderSalt(row.medicineName, found.salt)) {
            return row;
          }
          filledCount += 1;
          return {
            ...row,
            salt: found.salt,
            manufacturer:
              found.manufacturer && (!row.manufacturer || row.manufacturer === 'Generic')
                ? found.manufacturer
                : row.manufacturer,
            schedule: row.schedule,
          };
        })
      );

      if (!silent) {
        if (filledCount > 0) {
          setDraftNotice(`Auto-fed salt/formula for ${filledCount} item${filledCount > 1 ? 's' : ''}`);
          setTimeout(() => setDraftNotice(null), 2800);
        } else {
          setDraftNotice('Salts checked');
          setTimeout(() => setDraftNotice(null), 2000);
        }
      }
    } catch (err: unknown) {
      if (!silent) {
        setErrorMsg(err instanceof Error ? err.message : 'Could not fetch medicine salts.');
      }
    } finally {
      remaining.forEach((r) => saltLookupInFlightRef.current.delete(r.rowId));
      if (!silent) {
        setSaltLookupLoading(false);
      }
    }
  };

  const handleSaveDraft = () => {
    const ok = saveDraft(BILL_MAPPING_DRAFT_KEY, buildDraftPayload());
    if (ok) {
      setDraftRevision((r) => r + 1);
      setDraftNotice(`Draft saved (${items.length} items)`);
      setTimeout(() => setDraftNotice(null), 2600);
    } else {
      setErrorMsg('Could not save draft in browser storage.');
    }
  };

  const handleDiscardDraft = () => {
    clearDraft(BILL_MAPPING_DRAFT_KEY);
    setSavedDraft(null);
    setDraftRevision((r) => r + 1);
    setDraftNotice('Draft cleared');
    setTimeout(() => setDraftNotice(null), 2000);
  };

  const handleClosePreserveDraft = () => {
    if (hasMappingContent) {
      persistDraftNow();
    }
    clearFlag(DRAFT_KEYS.BILL_MAPPING_OPEN);
    handleReset();
    onClose();
  };

  const handleResumeDraft = () => {
    if (!savedDraft || !savedDraft.items) return;
    autoRestoredOnOpenRef.current = true;
    setDistributorName(savedDraft.distributorName ?? '');
    setInvoiceNo(savedDraft.invoiceNo ?? '');
    if (savedDraft.billDateIso) setBillDateIso(savedDraft.billDateIso);
    setPrintedBillNetAmt(savedDraft.printedBillNetAmt ?? '');
    setBillDiscountAmt(savedDraft.billDiscountAmt ?? '');
    setBillDiscountMode(savedDraft.billDiscountMode === 'after-gst' ? 'after-gst' : 'before-gst');
    setRoundOffAmt(savedDraft.roundOffAmt ?? '');
    setDiscIncludedInPtr(Boolean(savedDraft.discIncludedInPtr));
    setGstIncludedInPtr(Boolean(savedDraft.gstIncludedInPtr));
    setMarkBillSettled(Boolean(savedDraft.markBillSettled));
    setGridFilterQuery(savedDraft.gridFilterQuery ?? '');
    setGridSearchMode(savedDraft.gridSearchMode === 'salt' ? 'salt' : 'medicine');
    setFocusedOcrRowId(savedDraft.focusedOcrRowId ?? null);
    setItems(savedDraft.items);
    goToStep(2);
  };

  const handleMatchPrintedTotal = () => {
    if (printedBillNetNum <= 0) return;
    const neededRoundOff = round2(printedBillNetNum - itemsAfterBillDiscAndGst);
    setRoundOffAmt(String(neededRoundOff));
  };

  const handleModalKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (step !== 2) return;
    if (e.key === 'F2') {
      e.preventDefault();
      gridSearchInputRef.current?.focus();
      gridSearchInputRef.current?.select();
      return;
    }
    if (e.key === 'F4') {
      e.preventDefault();
      handleAddManualRow();
      return;
    }
    if (e.key === 'F10') {
      e.preventDefault();
      if (!loading && selectedItems.length > 0) {
        handleConfirmImport();
      }
    }
  };

  const handleStep2KeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented) return;
    const target = e.target as HTMLElement | null;
    if (!target || target.dataset.step2Nav !== 'true') return;

    const container = step2ContainerRef.current;
    if (!container) return;

    const navEls = Array.from(
      container.querySelectorAll<HTMLElement>('[data-step2-nav="true"]')
    ).filter(
      (el) =>
        el.offsetParent !== null &&
        !(el as HTMLInputElement).disabled &&
        !(el as HTMLInputElement).readOnly
    );

    const currentIdx = navEls.indexOf(target);
    if (currentIdx < 0) return;

    const focusCell = (el: HTMLElement | undefined) => {
      if (!el) return;
      el.focus();
      if (el instanceof HTMLInputElement && el.type !== 'date') {
        requestAnimationFrame(() => {
          if (document.activeElement === el) {
            try {
              el.select();
            } catch {
              // ignore selection errors
            }
          }
        });
      }
    };

    if (e.altKey && e.key === 'ArrowLeft') {
      e.preventDefault();
      focusCell(navEls[currentIdx - 1]);
      return;
    }

    if (e.altKey && e.key === 'ArrowRight') {
      e.preventDefault();
      focusCell(navEls[currentIdx + 1]);
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      focusCell(e.shiftKey ? navEls[currentIdx - 1] : navEls[currentIdx + 1]);
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      focusCell(e.shiftKey ? navEls[currentIdx - 1] : navEls[currentIdx + 1]);
      return;
    }

    if (e.key === 'ArrowLeft') {
      if (
        target instanceof HTMLSelectElement ||
        (target instanceof HTMLInputElement && target.type === 'date')
      ) {
        e.preventDefault();
        focusCell(navEls[currentIdx - 1]);
        return;
      }
      if (target instanceof HTMLInputElement) {
        const len = target.value.length;
        const start = target.selectionStart ?? 0;
        const end = target.selectionEnd ?? 0;
        if (len === 0 || (start === 0 && end === 0) || (start === 0 && end === len)) {
          e.preventDefault();
          focusCell(navEls[currentIdx - 1]);
        }
      }
      return;
    }

    if (e.key === 'ArrowRight') {
      if (
        target instanceof HTMLSelectElement ||
        (target instanceof HTMLInputElement && target.type === 'date')
      ) {
        e.preventDefault();
        focusCell(navEls[currentIdx + 1]);
        return;
      }
      if (target instanceof HTMLInputElement) {
        const len = target.value.length;
        const start = target.selectionStart ?? 0;
        const end = target.selectionEnd ?? 0;
        if (len === 0 || (start === len && end === len) || (start === 0 && end === len)) {
          e.preventDefault();
          focusCell(navEls[currentIdx + 1]);
        }
      }
      return;
    }

    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      if (
        target instanceof HTMLSelectElement ||
        (target instanceof HTMLInputElement && target.type === 'date')
      ) {
        return;
      }
      if (target.dataset.gridRow !== undefined && target.dataset.gridCol !== undefined) {
        const row = Number(target.dataset.gridRow);
        const col = Number(target.dataset.gridCol);
        const nextRow = e.key === 'ArrowUp' ? row - 1 : row + 1;
        const verticalTarget = navEls.find(
          (el) => el.dataset.gridRow === String(nextRow) && el.dataset.gridCol === String(col)
        );
        if (verticalTarget) {
          e.preventDefault();
          focusCell(verticalTarget);
          return;
        }
        if (e.key === 'ArrowUp' && row === 0) {
          const headerEls = navEls.filter((el) => el.dataset.gridRow === undefined);
          const lastHeaderEl = headerEls.find((_, idx2) => idx2 === 2) ?? headerEls[0];
          if (lastHeaderEl) {
            e.preventDefault();
            focusCell(lastHeaderEl);
          }
          return;
        }
        if (e.key === 'ArrowDown' && nextRow >= filteredGridItems.length) {
          const firstFooterEl = navEls.find(
            (el, idx2) => idx2 > currentIdx && el.dataset.gridRow === undefined
          );
          if (firstFooterEl) {
            e.preventDefault();
            focusCell(firstFooterEl);
          }
        }
      }
    }
  };

  const handleConfirmImport = () => {
    if (selectedItems.length === 0) {
      setErrorMsg('Select at least 1 medicine row to update stock.');
      return;
    }

    const unnamed = selectedItems.find((i) => !i.medicineName.trim() && !i.matchedMedicineId);
    if (unnamed) {
      setErrorMsg('Please enter a Medicine Name for every checked row.');
      return;
    }

    const zeroQtyItem = selectedItems.find(
      (i) =>
        Math.round(toPosNum(i.noOfPack, 0)) <= 0 &&
        Math.max(0, round2(i.freePacks || 0)) <= 0 &&
        Math.round(toPosNum(i.looseUnit, 0)) <= 0
    );
    if (zeroQtyItem) {
      setErrorMsg(
        `Zero quantity on "${zeroQtyItem.medicineName || 'Row'}". Enter Qty/Free/Loose or uncheck the row.`
      );
      setFocusedOcrRowId(zeroQtyItem.rowId);
      setTimeout(() => {
        const el = rowInputRefs.current[zeroQtyItem.rowId];
        el?.focus();
        el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }, 20);
      return;
    }

    const supplier = distributorName.trim() || 'Wholesale Stockist';
    const cleanInvoiceNo = invoiceNo.trim() || undefined;
    const invoiceDate = formatIsoToDisplayDate(billDateIso);

    // Proportionally distribute net bill adjustment (-billDiscount + roundOff) so saved sum === finalBillTotal
    const totalDelta = round2(finalBillTotal - selectedTotal);
    let remainingDelta = totalDelta;
    const adjustedAmounts = selectedItems.map((item, idx) => {
      if (Math.abs(totalDelta) < 0.005 || selectedTotal <= 0) return item.netAmount;
      if (idx === selectedItems.length - 1) {
        return Math.max(0, round2(item.netAmount + remainingDelta));
      }
      const share = round2((item.netAmount / selectedTotal) * totalDelta);
      remainingDelta = round2(remainingDelta - share);
      return Math.max(0, round2(item.netAmount + share));
    });

    const payloads: Array<InwardBatchPayload | NewMedicinePayload> = selectedItems.map((item, idx) => {
      const expiryIso = parseExpiryToIso(item.expiry);
      const unitPerPack = Math.max(1, Math.round(toPosNum(item.unitPerPack, 10)));
      const noOfPack = Math.round(toPosNum(item.noOfPack, 0));
      const looseUnit = Math.round(toPosNum(item.looseUnit, 0));
      const freePacks = Math.max(0, round2(item.freePacks || 0));
      const purchaseRate = toPosNum(item.purchaseRate, 0);
      const totalStockPacks = Math.max(1, noOfPack + freePacks + looseUnit / unitPerPack);
      const finalRowAmt = adjustedAmounts[idx] ?? item.netAmount;
      const netRate =
        Math.abs(totalDelta) >= 0.01
          ? round2(finalRowAmt / totalStockPacks)
          : toPosNum(item.netRate, 0);
      const mrp = toPosNum(item.mrp, 0);
      const parsedRetail = toPosNum(item.retailRate, 0);
      const retailRate = parsedRetail > 0 ? parsedRetail : mrp;
      const doctorRate = toPosNum(item.doctorRate, 0);
      const recordedDiscountPct = toPosNum(item.discountPct, 0);

      const resolvedMedId =
        item.matchedMedicineId ||
        (medicines.find(
          (m) => m.name.trim().toLowerCase() === item.medicineName.trim().toLowerCase()
        )?.id ??
          '');

      if (resolvedMedId) {
        return {
          kind: 'existing',
          medicineId: resolvedMedId,
          salt: item.salt.trim() || undefined,
          manufacturer: item.manufacturer.trim() || undefined,
          schedule: item.schedule,
          hsn: item.hsn.trim() || undefined,
          forceMetaUpdate: Boolean(item.metaEdited),
          batchNo: item.batchNo.trim().toUpperCase() || 'NEW-BATCH',
          expiry: item.expiry,
          expiryDate: expiryIso,
          batchGstRate: item.gstRate,
          unitPerPack,
          noOfPack,
          looseUnit,
          purchaseRate,
          netRate,
          mrp,
          retailRate,
          doctorRate,
          scheme: item.scheme,
          freePacks,
          gstMode: item.gstMode,
          discountPct: recordedDiscountPct,
          netPurchaseAmount: finalRowAmt,
          supplierName: supplier,
          invoiceNo: cleanInvoiceNo,
          invoiceDate,
          markBillSettled,
        };
      }

      return {
        kind: 'new-med',
        name: item.medicineName.trim(),
        manufacturer: item.manufacturer.trim() || 'Generic',
        salt: item.salt.trim() || item.medicineName.trim(),
        hsn: item.hsn.trim() || '3004',
        rack: 'A-10',
        packSize: unitPerPack,
        packUnit: item.packUnit || 'Tab',
        schedule: item.schedule,
        gstPct: item.gstRate,
        batchNo: item.batchNo.trim().toUpperCase() || 'NEW-BATCH',
        expiry: item.expiry,
        expiryDate: expiryIso,
        noOfPack,
        looseUnit,
        purchaseRate,
        netRate,
        mrp,
        retailRate,
        doctorRate,
        scheme: item.scheme,
        freePacks,
        gstMode: item.gstMode,
        discountPct: recordedDiscountPct,
        netPurchaseAmount: finalRowAmt,
        supplierName: supplier,
        invoiceNo: cleanInvoiceNo,
        invoiceDate,
        markBillSettled,
      };
    });

    onApplyExtractedItems(payloads);
    clearDraft(BILL_MAPPING_DRAFT_KEY);
    clearFlag(DRAFT_KEYS.BILL_MAPPING_OPEN);
    setSavedDraft(null);
    setDraftRevision((r) => r + 1);
    handleReset();
    onClose();
  };

  const handleSendToPurchaseSheet = () => {
    if (!onTransferToPurchaseEntry) return;
    if (selectedItems.length === 0) {
      setErrorMsg('Select at least 1 medicine row to load into Purchase Sheet.');
      return;
    }

    const transferPayload: ExtractedBillTransferPayload = {
      supplierName: distributorName.trim(),
      invoiceNo: invoiceNo.trim(),
      billDateIso,
      gstIncludedInPtr,
      billDiscountAmt,
      roundOffAmt,
      printedBillNetAmt,
      markBillSettled,
      items: selectedItems.map((item) => ({
        matchedMedicineId: item.matchedMedicineId,
        medicineName: item.medicineName.trim(),
        manufacturer: item.manufacturer.trim(),
        salt: item.salt.trim(),
        hsn: item.hsn.trim() || '3004',
        batchNo: item.batchNo.trim().toUpperCase(),
        expiry: item.expiry,
        gstRate: item.gstRate,
        unitPerPack: Math.max(1, Math.round(toPosNum(item.unitPerPack, 10))),
        packUnit: item.packUnit || 'Tab',
        noOfPack: Math.round(toPosNum(item.noOfPack, 0)),
        looseUnit: Math.round(toPosNum(item.looseUnit, 0)),
        freePacks: Math.max(0, round2(item.freePacks || 0)),
        scheme: item.scheme,
        purchaseRate: toPosNum(item.purchaseRate, 0),
        discountPct: toPosNum(item.discountPct, 0),
        mrp: toPosNum(item.mrp, 0),
        retailRate: toPosNum(item.retailRate, 0),
        doctorRate: toPosNum(item.doctorRate, 0),
        schedule: item.schedule,
      })),
    };

    clearDraft(BILL_MAPPING_DRAFT_KEY);
    clearFlag(DRAFT_KEYS.BILL_MAPPING_OPEN);
    setSavedDraft(null);
    setDraftRevision((r) => r + 1);
    onTransferToPurchaseEntry(transferPayload);
    handleReset();
    onClose();
  };

  const isStep1Done = uploadedFiles.some((f) => f.status === 'done') || items.length > 0;

  return (
    <div
      onKeyDown={handleModalKeyDown}
      style={isMobileCompact && viewportHeight ? { height: `${viewportHeight}px` } : undefined}
      className="fixed inset-0 z-50 w-full h-[100dvh] bg-[#f7fafd] flex flex-col overflow-hidden"
    >
      <datalist id="marg-bill-pack-units">
        <option value="Tab" />
        <option value="Cap" />
        <option value="Syp" />
        <option value="Susp" />
        <option value="Drop" />
        <option value="Inj" />
        <option value="Vial" />
        <option value="Amp" />
        <option value="Oint" />
        <option value="Gel" />
        <option value="Lotion" />
        <option value="Spray" />
        <option value="Powder" />
        <option value="Sachet" />
        <option value="Inhaler" />
        <option value="Pen" />
        <option value="ml" />
        <option value="gm" />
        <option value="Bottle" />
        <option value="Tube" />
        <option value="Pack" />
        <option value="Pcs" />
      </datalist>
      {/* Top Full-Width Header (Compact Single-Row on Mobile, Full ERP Header + Stepper on Desktop) */}
      {isMobileCompact ? (
        <div className="bg-[#0b3b60] text-white shrink-0 w-full px-3 py-2 flex items-center justify-between gap-2 shadow-xs">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => {
                if (isKeyboardOpen) {
                  dismissKeyboard();
                  return;
                }
                if (step === 2) {
                  goToStep(1);
                } else {
                  handleClosePreserveDraft();
                }
              }}
              aria-label={step === 2 ? 'Back to Upload' : 'Close'}
              className="w-9 h-9 rounded-lg bg-white/10 active:bg-white/20 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[20px]">arrow_back</span>
            </button>
            <div className="min-w-0">
              <h2 className="font-bold text-[14.5px] leading-tight truncate">
                {step === 1
                  ? 'Scan / Upload Purchase Bill'
                  : `Map Bill Items (${items.length})`}
              </h2>
              {step === 2 && !isKeyboardOpen && (
                <div className="text-[11px] text-white/75 truncate">
                  {distributorName.trim() || 'Wholesale Stockist'} · {formatINR(finalBillTotal)}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {draftNotice && (
              <span className="text-[10.5px] font-bold bg-[#006c49] text-white px-2 py-0.5 rounded">
                ✓ {draftNotice}
              </span>
            )}
            {isKeyboardOpen ? (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={dismissKeyboard}
                className="h-9 px-3.5 rounded-lg bg-[#059669] active:bg-[#047857] text-white text-[12px] font-bold flex items-center gap-1 cursor-pointer shadow-xs"
              >
                <span className="material-symbols-outlined text-[16px]">keyboard_hide</span>
                <span>Done</span>
              </button>
            ) : (
              <>
                {step === 2 && (uploadedFiles.length > 0 || items.length > 0) && (
                  <button
                    type="button"
                    onClick={() => setShowPhotoRefInStep2((p) => !p)}
                    className={`h-9 px-2.5 rounded-lg border text-[11.5px] font-bold flex items-center gap-1 cursor-pointer ${
                      showPhotoRefInStep2
                        ? 'bg-white text-[#0b3b60] border-white'
                        : 'bg-white/10 text-white border-white/20'
                    }`}
                  >
                    <span className="material-symbols-outlined text-[16px]">
                      {showPhotoRefInStep2 ? 'visibility_off' : 'receipt_long'}
                    </span>
                    <span>Photo</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleClosePreserveDraft}
                  aria-label="Close Bill Mapping"
                  className="w-9 h-9 rounded-lg bg-white/10 active:bg-white/20 flex items-center justify-center cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[19px]">close</span>
                </button>
              </>
            )}
          </div>
        </div>
      ) : step === 2 ? (
        <div className="bg-[#294d50] text-white border-b border-[#1b3638] shrink-0 w-full px-4 py-2 font-mono flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => goToStep(1)}
              className="h-9 px-3 rounded-xs border border-white/25 bg-white/10 hover:bg-white/20 text-white text-[13px] font-bold flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
            >
              <span className="material-symbols-outlined text-[17px]">arrow_back</span>
              <span>Upload</span>
            </button>
            <div className="min-w-0 flex items-center gap-2.5 flex-wrap">
              <h2 className="font-bold text-[15.5px] tracking-wider uppercase text-white truncate">
                PURCHASE BILL ITEM MAPPING
              </h2>
              {items.length > 0 && (
                <span className="px-2.5 py-0.5 rounded-xs bg-white/15 text-[12px] font-bold tabular-nums whitespace-nowrap">
                  {mappedOcrCount} Mapped · {unmappedOcrCount} New
                </span>
              )}
              {draftNotice && (
                <span className="px-2.5 py-0.5 rounded-xs bg-[#059669] text-white text-[12px] font-bold whitespace-nowrap">
                  ✓ {draftNotice}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <div className="hidden md:flex items-center gap-1.5 text-[12px]">
              <button
                type="button"
                onClick={() => goToStep(1)}
                className="h-8 px-2.5 rounded-xs bg-[#059669]/25 border border-[#34d399]/40 text-emerald-100 font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <span>✓ 1. Upload{uploadedFiles.length > 0 ? ` (${uploadedFiles.length})` : ''}</span>
              </button>
              <span className="text-white/50">→</span>
              <span className="h-8 px-2.5 rounded-xs bg-[#1f3b36] border border-white/35 text-white font-bold flex items-center whitespace-nowrap">
                2. Map Items ({items.length})
              </span>
            </div>
            {(uploadedFiles.length > 0 || items.length > 0) && (
              <button
                type="button"
                onClick={() => setShowPhotoRefInStep2((prev) => !prev)}
                className={`h-8 px-3 rounded-xs border text-[12px] font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                  showPhotoRefInStep2
                    ? 'bg-[#dcebd0] text-[#0b2e4e] border-[#dcebd0]'
                    : 'bg-white/10 text-white border-white/30 hover:bg-white/20'
                }`}
              >
                <span className="material-symbols-outlined text-[16px]">
                  {showPhotoRefInStep2 ? 'visibility_off' : 'receipt_long'}
                </span>
                <span>{showPhotoRefInStep2 ? 'Hide Photo' : 'Bill Photo'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleClosePreserveDraft}
              aria-label="Close Bill Mapping"
              className="h-8 px-2.5 rounded-xs border border-white/25 bg-white/10 hover:bg-red-700 text-white font-bold text-[12px] flex items-center gap-1 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[17px]">close</span>
              <span className="hidden sm:inline">Esc</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-white border-b border-[#BCC9C7] shrink-0 w-full">
          <div className="px-4 md:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={handleClosePreserveDraft}
                className="min-h-[38px] px-3 rounded-lg border border-[#BCC9C7] bg-white hover:bg-[#F0F5F3] text-[#171D1C] text-[12.5px] font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
              >
                <span className="material-symbols-outlined text-[17px]">arrow_back</span>
                <span>Back</span>
              </button>
              <div className="min-w-0">
                <h2 className="font-['Ubuntu',sans-serif] font-bold text-[17px] text-[#171D1C] truncate leading-tight">
                  Upload Wholesale Purchase Bill
                </h2>
                <p className="text-[12px] text-[#3D4948] truncate">
                  Scan distributor PDFs or photos to auto-extract items, GST &amp; schemes
                </p>
              </div>
            </div>

            {/* Stepper Pills */}
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => goToStep(1)}
                className="min-h-[36px] px-3.5 rounded-lg text-[12px] font-semibold flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap bg-[#006763] text-white"
              >
                <span className="w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center bg-white/20 text-white">
                  1
                </span>
                <span>
                  Upload Bill{uploadedFiles.length > 0 ? ` (${uploadedFiles.length})` : ''}
                </span>
              </button>
              <span className="text-[#6D7A78] text-[14px]" aria-hidden="true">
                →
              </span>
              <button
                type="button"
                disabled={loading || (uploadedFiles.length === 0 && items.length === 0)}
                onClick={() => goToStep(2)}
                className="min-h-[36px] px-3.5 rounded-lg text-[12px] font-semibold flex items-center gap-2 cursor-pointer transition-colors disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap bg-[#F0F5F3] border border-[#BCC9C7] text-[#3D4948] hover:text-[#171D1C]"
              >
                <span className="w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center bg-white text-[#3D4948]">
                  2
                </span>
                <span>Map Items{items.length > 0 ? ` (${items.length})` : ''}</span>
              </button>
            </div>
          </div>
        </div>
      )}

        {/* Hidden Inputs (multi-select enabled for gallery & PDFs) */}
        <input
          ref={fileInputRef}
          type="file"
          accept="application/pdf,image/*"
          multiple
          className="hidden"
          onChange={(e) => handleFilesSelected(e.target.files)}
        />
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => handleFilesSelected(e.target.files)}
        />
        <input
          ref={replaceFileInputRef}
          type="file"
          accept="application/pdf,image/*"
          className="hidden"
          onChange={(e) => void handleReplaceFile(e.target.files)}
        />

        <div
          ref={scrollBodyRef}
          className={
            step === 1
              ? 'px-3 md:px-6 py-4 overflow-y-auto flex-1 min-h-0 flex flex-col gap-4 w-full bg-[#F6FAF9]'
              : isMobileCompact
              ? 'px-3 py-3 overflow-y-auto flex-1 min-h-0 flex flex-col gap-3 w-full bg-[#f7fafd]'
              : 'flex-1 min-h-0 flex flex-col overflow-hidden w-full bg-[#d8e3d6]'
          }
        >
          {step === 1 && (
            <div className="max-w-6xl w-full mx-auto flex flex-col gap-4">
              {/* Main Dropzone & Scan Card */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!loading) setIsDragActive(true);
                }}
                onDragLeave={(e) => {
                  e.preventDefault();
                  setIsDragActive(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragActive(false);
                  if (!loading && e.dataTransfer?.files?.length) {
                    void handleFilesSelected(e.dataTransfer.files);
                  }
                }}
                className={`rounded-2xl border-2 border-dashed transition-colors px-4 py-6 sm:px-8 sm:py-8 flex flex-col items-center text-center gap-4 ${
                  isDragActive
                    ? 'border-[#006763] bg-[#E6F3F1]/60'
                    : 'border-[#006763]/35 bg-white hover:border-[#006763]/65'
                }`}
              >
                <div className="w-14 h-14 rounded-2xl bg-[#E6F3F1] text-[#006763] flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-[30px]" aria-hidden="true">
                    document_scanner
                  </span>
                </div>

                <div className="max-w-xl">
                  <h3 className="font-['Ubuntu',sans-serif] text-[18px] sm:text-[21px] font-bold text-[#171D1C]">
                    {uploadedFiles.length > 0
                      ? 'Add More Pages to This Purchase Bill'
                      : 'Drop Purchase Bill Photos or PDFs Here'}
                  </h3>
                  <p className="text-[12.5px] sm:text-[13px] text-[#3D4948] mt-1 leading-relaxed">
                    Upload one or multiple distributor bill pages (JPG, PNG, PDF). Auto paper crop
                    and 90° rotation clean up phone photos before extracting items.
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 w-full max-w-lg">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => fileInputRef.current?.click()}
                    className="flex-1 min-h-[46px] px-4 py-2.5 rounded-xl bg-[#006763] hover:bg-[#003734] text-white text-[13px] font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined text-[20px]">upload_file</span>
                    <span>
                      {uploadedFiles.length > 0
                        ? '+ Add More Photos / PDFs'
                        : 'Select Bill Photos / PDF'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      if (isMobileCompact) {
                        setShowMobileCameraScanner(true);
                      } else {
                        cameraInputRef.current?.click();
                      }
                    }}
                    className="flex-1 min-h-[46px] px-4 py-2.5 rounded-xl border border-[#BCC9C7] bg-white hover:bg-[#F0F5F3] text-[#171D1C] text-[13px] font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined text-[20px] text-[#006763]">
                      photo_camera
                    </span>
                    <span>
                      {uploadedFiles.length > 0
                        ? '+ Capture Next Page'
                        : 'Scan with Phone Camera'}
                    </span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 pt-2 text-[11.5px] text-[#3D4948]">
                  <span className="inline-flex items-center gap-1">
                    <span className="material-symbols-outlined text-[15px] text-[#006763]">crop</span>
                    Auto Paper Crop
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="material-symbols-outlined text-[15px] text-[#006763]">
                      rotate_90_degrees_cw
                    </span>
                    90° Rotation
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="material-symbols-outlined text-[15px] text-[#006763]">
                      layers
                    </span>
                    Multi-Page Bills
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="material-symbols-outlined text-[15px] text-[#006763]">
                      verified
                    </span>
                    GST &amp; Scheme Match
                  </span>
                </div>
              </div>

              {/* Multi-Page Upload Queue Strip */}
              {uploadedFiles.length > 0 && (() => {
                const pendingScanFiles = uploadedFiles.filter(
                  (f) => f.status === 'queued' || f.status === 'error'
                );
                return (
                <div className="p-3.5 rounded-xl bg-white border border-[#BCC9C7] flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[12.5px] font-semibold text-[#171D1C] flex items-center gap-2 flex-wrap tabular-nums">
                      <span>
                        Uploaded Bill Pages ({uploadedFiles.length})
                        {items.length > 0 ? ` · ${items.length} items extracted` : ''}
                      </span>
                      {pendingScanFiles.length > 0 && !loading && (
                        <span className="px-2.5 py-0.5 rounded-full bg-[#DCFCE7] text-[#14532D] text-[11px] font-semibold">
                          {pendingScanFiles.length} ready to scan
                        </span>
                      )}
                      {loading && (
                        <span className="inline-flex items-center gap-1.5 text-[#37608F]">
                          <span className="w-3.5 h-3.5 border-2 border-[#37608F] border-t-transparent rounded-full animate-spin" />
                          <span className="text-[11.5px]">{activeProgressText}</span>
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2.5">
                      {pendingScanFiles.length > 0 && !loading && (
                        <button
                          type="button"
                          onClick={() => void handleScanPendingPages()}
                          className="min-h-[38px] px-4 rounded-lg bg-[#006763] hover:bg-[#003734] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                        >
                          <span className="material-symbols-outlined text-[17px]">check_circle</span>
                          <span>
                            Scan &amp; Map ({pendingScanFiles.length}{' '}
                            {pendingScanFiles.length === 1 ? 'Page' : 'Pages'})
                          </span>
                        </button>
                      )}
                      {!loading && (
                        <button
                          type="button"
                          onClick={handleReset}
                          className="text-[12px] font-semibold text-[#BA1A1A] hover:underline cursor-pointer"
                        >
                          Clear All
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {uploadedFiles.map((fileEntry) => (
                      <div
                        key={fileEntry.fileId}
                        className={`p-2.5 rounded-xl border flex items-center justify-between gap-2.5 ${
                          fileEntry.status === 'error'
                            ? 'bg-[#FFDAD6]/40 border-[#BA1A1A]/40'
                            : fileEntry.status === 'processing'
                            ? 'bg-[#EAF1FF]/50 border-[#37608F]/40'
                            : fileEntry.status === 'queued'
                            ? 'bg-[#E6F3F1]/50 border-[#006763]/35'
                            : 'bg-[#F0F5F3]/50 border-[#BCC9C7]'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {fileEntry.previewUrl ? (
                            <img
                              src={fileEntry.previewUrl}
                              alt={fileEntry.fileName}
                              className="w-12 h-12 rounded-lg object-cover border border-[#BCC9C7] shrink-0"
                            />
                          ) : (
                            <div className="w-12 h-12 rounded-lg bg-[#FFDAD6] text-[#93000A] flex items-center justify-center shrink-0">
                              <span className="material-symbols-outlined text-[22px]">
                                {fileEntry.isPdf ? 'picture_as_pdf' : 'image'}
                              </span>
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="px-1.5 py-0.5 rounded bg-[#006763] text-white font-mono text-[10px] font-bold shrink-0">
                                Page {fileEntry.pageNumber}
                              </span>
                              <span className="text-[12px] font-semibold text-[#171D1C] truncate">
                                {fileEntry.fileName}
                              </span>
                            </div>
                            <div className="text-[11px] text-[#3D4948] truncate mt-0.5">
                              {fileEntry.status === 'processing' && 'Reading medicines & rates...'}
                              {fileEntry.status === 'queued' && (
                                <span className="text-[#006763] font-semibold">
                                  Cropped &amp; Ready · Tap Scan &amp; Map
                                </span>
                              )}
                              {fileEntry.status === 'done' && (
                                <span className="text-[#15803D] font-semibold">
                                  ✓ {fileEntry.itemCount} items mapped
                                </span>
                              )}
                              {fileEntry.status === 'error' && (
                                <span className="text-[#BA1A1A] font-semibold">
                                  {fileEntry.errorMsg || 'Failed to read page'}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {fileEntry.previewUrl && !fileEntry.isPdf && !loading && (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleRotateUploadedFile(fileEntry, true)}
                                title="Rotate photo 90° right"
                                className="px-2 py-1.5 rounded-lg bg-[#EAF1FF] hover:bg-[#d7e5ff] text-[#00325A] text-[11px] font-semibold cursor-pointer inline-flex items-center gap-0.5"
                              >
                                <span className="material-symbols-outlined text-[13px]">
                                  rotate_90_degrees_cw
                                </span>
                                <span className="hidden sm:inline">Rotate</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleOpenReCrop(fileEntry)}
                                title="Adjust paper corners / crop filter"
                                className="px-2 py-1.5 rounded-lg bg-[#E6F3F1] hover:bg-[#d1ebe7] text-[#003734] text-[11px] font-semibold cursor-pointer inline-flex items-center gap-0.5"
                              >
                                <span className="material-symbols-outlined text-[13px]">crop</span>
                                <span className="hidden sm:inline">Crop</span>
                              </button>
                            </>
                          )}
                          {fileEntry.previewUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewFileId((prev) =>
                                  prev === fileEntry.fileId ? null : fileEntry.fileId
                                )
                              }
                              className={`px-2 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer ${
                                previewFileId === fileEntry.fileId
                                  ? 'bg-[#006763] text-white'
                                  : 'bg-[#F0F5F3] text-[#171D1C]'
                              }`}
                            >
                              {previewFileId === fileEntry.fileId ? 'Hide' : 'View'}
                            </button>
                          )}
                          {fileEntry.status === 'processing' && (
                            <div className="w-4 h-4 border-2 border-[#006763] border-t-transparent rounded-full animate-spin" />
                          )}
                          {fileEntry.status === 'error' && !loading && (
                            <button
                              type="button"
                              onClick={() => handleRetryPage(fileEntry)}
                              className="px-2 py-1.5 rounded-lg bg-[#006763] text-white text-[11px] font-semibold cursor-pointer"
                            >
                              Retry
                            </button>
                          )}
                          {!loading && (
                            <button
                              type="button"
                              title="Remove this page"
                              onClick={() => handleRemovePage(fileEntry.fileId)}
                              className="w-7 h-7 rounded-lg hover:bg-[#F0F5F3] flex items-center justify-center text-[#3D4948] cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[16px]">close</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Expandable Uploaded Bill Photo Viewer */}
                  {previewFileId &&
                    (() => {
                      const previewFile = uploadedFiles.find((f) => f.fileId === previewFileId);
                      if (!previewFile?.previewUrl) return null;
                      return (
                        <div className="p-3 rounded-xl bg-[#F0F5F3] border border-[#BCC9C7] flex flex-col gap-2">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] font-semibold text-[#171D1C]">
                            <span>
                              Viewing Page {previewFile.pageNumber}: {previewFile.fileName}
                            </span>
                            <div className="flex items-center gap-1.5">
                              {!previewFile.isPdf && !loading && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => void handleRotateUploadedFile(previewFile, false)}
                                    className="px-2.5 py-1 rounded-lg border border-[#BCC9C7] bg-white hover:bg-[#EAEFED] text-[#171D1C] inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <span className="material-symbols-outlined text-[14px]">
                                      rotate_90_degrees_ccw
                                    </span>
                                    <span>Left</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleRotateUploadedFile(previewFile, true)}
                                    className="px-2.5 py-1 rounded-lg border border-[#BCC9C7] bg-white hover:bg-[#EAEFED] text-[#171D1C] inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <span className="material-symbols-outlined text-[14px]">
                                      rotate_90_degrees_cw
                                    </span>
                                    <span>Right</span>
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() => setPreviewFileId(null)}
                                className="text-[#3D4948] hover:text-[#171D1C] cursor-pointer px-2 py-1"
                              >
                                Close
                              </button>
                            </div>
                          </div>
                          <img
                            src={previewFile.previewUrl}
                            alt={previewFile.fileName}
                            className="w-full h-auto object-contain rounded-lg border border-[#BCC9C7] bg-white"
                          />
                        </div>
                      );
                    })()}

                  {items.length === 0 && !loading && (
                    <div className="pt-2.5 border-t border-[#BCC9C7]/60 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[12px] text-[#3D4948]">
                        Prefer entering rows manually while looking at the uploaded bill above?
                      </span>
                      <button
                        type="button"
                        onClick={handleAddManualRow}
                        className="px-3.5 py-1.5 rounded-lg border border-[#BCC9C7] bg-[#F0F5F3] hover:bg-[#EAEFED] text-[#171D1C] text-[12px] font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[16px]">edit_note</span>
                        <span>Add Manual Row in Step 2</span>
                      </button>
                    </div>
                  )}
                </div>
                );
              })()}

              {errorMsg && (
                <div className="p-3.5 rounded-xl bg-[#FFDAD6] border border-[#BA1A1A]/30 text-[#93000A] text-[12px] font-semibold flex flex-col gap-2">
                  <div className="flex items-start gap-2">
                    <span className="material-symbols-outlined text-[18px] shrink-0">error</span>
                    <span>{errorMsg}</span>
                  </div>
                  {needsSessionHelp && (
                    <div className="flex flex-wrap items-center gap-2 pl-6">
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            if (typeof document.requestStorageAccess === 'function') {
                              await document.requestStorageAccess();
                            }
                          } catch {
                            // Browser denied automatic storage access; user can use New Tab link
                          }
                          const firstFailed = uploadedFiles.find((f) => f.status === 'error');
                          if (firstFailed) {
                            void handleRetryPage(firstFailed);
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[#006763] text-white text-[11px] font-semibold cursor-pointer"
                      >
                        Allow Cookies &amp; Retry
                      </button>
                      <a
                        href={typeof window !== 'undefined' ? window.location.href : '/'}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-1.5 rounded-lg bg-[#37608F] text-white text-[11px] font-semibold inline-flex items-center gap-1"
                      >
                        <span className="material-symbols-outlined text-[14px]">open_in_new</span>
                        <span>Open in New Tab</span>
                      </a>
                      <button
                        type="button"
                        onClick={() => window.location.reload()}
                        className="px-3 py-1.5 rounded-lg border border-[#93000A]/30 text-[11px] font-semibold cursor-pointer"
                      >
                        Reload Page
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Step 1 Scan Summary Card when ready */}
              {items.length > 0 && !loading && (
                <div className="p-4 rounded-xl bg-[#E6F3F1] border border-[#006763]/35 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-[13.5px] font-bold text-[#003734]">
                      ✓ {items.length} item{items.length > 1 ? 's' : ''} extracted &amp; ready for
                      mapping
                    </div>
                    <div className="text-[12px] text-[#3D4948] mt-0.5">
                      {distributorName || 'Wholesale Stockist'}
                      {invoiceNo ? ` · Bill #${invoiceNo}` : ''}
                      {` · ${formatIsoToDisplayDate(billDateIso)}`}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => goToStep(2)}
                    className="min-h-[40px] px-4 rounded-lg bg-[#006763] hover:bg-[#003734] text-white text-[12.5px] font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>Continue to Map Items ({items.length})</span>
                    <span className="material-symbols-outlined text-[17px]">arrow_forward</span>
                  </button>
                </div>
              )}

              {/* Secondary Balanced Action & Extraction Guide Cards (Shown before files uploaded) */}
              {uploadedFiles.length === 0 && items.length === 0 && !loading && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Card 1: Manual Mapping / Resume Draft */}
                  <div className="bg-white border border-[#BCC9C7] rounded-xl p-5 flex flex-col justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <span className="w-10 h-10 rounded-lg bg-[#EAF1FF] text-[#00325A] flex items-center justify-center shrink-0">
                        <span className="material-symbols-outlined text-[21px]">edit_note</span>
                      </span>
                      <div>
                        <h4 className="text-[14.5px] font-semibold text-[#171D1C]">
                          Enter Bill Manually
                        </h4>
                        <p className="text-[12px] text-[#3D4948] mt-1 leading-relaxed">
                          Skip scanning and type distributor, invoice number, batch, expiry, PTR,
                          MRP, free packs, and GST directly into the mapping grid.
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[#BCC9C7]/60">
                      <button
                        type="button"
                        onClick={handleAddManualRow}
                        className="min-h-[38px] px-3.5 py-2 rounded-lg bg-[#F0F5F3] hover:bg-[#EAEFED] text-[#171D1C] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <span>Open Manual Mapping</span>
                        <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
                      </button>
                      {savedDraft && (
                        <>
                          <button
                            type="button"
                            onClick={handleResumeDraft}
                            className="min-h-[38px] px-3.5 py-2 rounded-lg bg-[#E6F3F1] border border-[#006763]/30 text-[#003734] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:brightness-95"
                          >
                            <span className="material-symbols-outlined text-[16px]">
                              restore_page
                            </span>
                            <span>
                              Resume Draft ({savedDraft.items?.length ?? 0} ·{' '}
                              {savedDraft.distributorName || 'Saved'})
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={handleDiscardDraft}
                            title="Discard saved draft"
                            className="min-h-[38px] px-2.5 py-2 rounded-lg border border-[#BCC9C7] bg-white text-[#64748B] hover:text-[#BA1A1A] hover:border-[#BA1A1A]/40 text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
                          >
                            <span className="material-symbols-outlined text-[16px]">delete</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Card 2: What Auto-Scan Detects */}
                  <div className="bg-white border border-[#BCC9C7] rounded-xl p-5 flex flex-col justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <span className="w-10 h-10 rounded-lg bg-[#E6F3F1] text-[#003734] flex items-center justify-center shrink-0">
                        <span className="material-symbols-outlined text-[21px]">fact_check</span>
                      </span>
                      <div>
                        <h4 className="text-[14.5px] font-semibold text-[#171D1C]">
                          What Auto-Scan Extracts
                        </h4>
                        <p className="text-[12px] text-[#3D4948] mt-0.5">
                          Every line item is matched against your store catalog before inwarding.
                        </p>
                      </div>
                    </div>

                    <ul className="space-y-2 text-[12px] text-[#3D4948] pt-1">
                      <li className="flex items-center gap-2">
                        <span className="material-symbols-outlined text-[16px] text-[#15803D] shrink-0">
                          check_circle
                        </span>
                        <span>Distributor name, GSTIN, Invoice No &amp; bill date</span>
                      </li>
                      <li className="flex items-center gap-2">
                        <span className="material-symbols-outlined text-[16px] text-[#15803D] shrink-0">
                          check_circle
                        </span>
                        <span>Batch no, expiry (MM/YY), qty, free strips &amp; scheme (e.g. 10+1)</span>
                      </li>
                      <li className="flex items-center gap-2">
                        <span className="material-symbols-outlined text-[16px] text-[#15803D] shrink-0">
                          check_circle
                        </span>
                        <span>PTR, Trade Disc %, GST slab (5/12/18%) &amp; MRP verification</span>
                      </li>
                    </ul>
                  </div>
                </div>
              )}
            </div>
          )}

          {step === 2 && (
            <div
              ref={step2ContainerRef}
              onKeyDown={handleStep2KeyDown}
              onFocusCapture={(e) => {
                if (!isMobileCompact) return;
                const target = e.target as HTMLElement | null;
                if (
                  target &&
                  (target.tagName === 'INPUT' ||
                    target.tagName === 'SELECT' ||
                    target.tagName === 'TEXTAREA')
                ) {
                  window.setTimeout(() => {
                    target.scrollIntoView({ block: 'center', behavior: 'smooth' });
                  }, 150);
                }
              }}
              className={
                isMobileCompact
                  ? 'flex flex-col gap-3 min-w-0'
                  : 'flex flex-col flex-1 min-h-0 min-w-0'
              }
            >
              {/* Supplier & Invoice Strip + Calculation Mode + Toolbar */}
              {(uploadedFiles.length > 0 || items.length > 0) && (
                <div
                  className={
                    isMobileCompact
                      ? 'p-2.5 rounded-xl bg-white border border-outline-variant/70 shadow-2xs flex flex-col gap-2'
                      : 'bg-[#dcebd0] border-b-2 border-[#587c82] px-4 py-2 font-mono shrink-0 flex flex-col gap-1.5'
                  }
                >
                  {isMobileCompact ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-outline-variant/40">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] text-on-surface min-w-0">
                        <span className="font-bold text-[#0b3b60] uppercase truncate">
                          {distributorName.trim() || 'Wholesale Stockist'}
                        </span>
                        {matchedSupplierGstin && (
                          <>
                            <span aria-hidden="true" className="text-outline-variant">|</span>
                            <span>GSTIN: <strong className="text-[#0b3b60]">{matchedSupplierGstin}</strong></span>
                          </>
                        )}
                        {invoiceNo.trim() && (
                          <>
                            <span aria-hidden="true" className="text-outline-variant">|</span>
                            <span>Inv No: <strong className="text-[#0b3b60]">{invoiceNo.trim()}</strong></span>
                          </>
                        )}
                        <span aria-hidden="true" className="text-outline-variant">|</span>
                        <span>Date: <strong className="text-[#0b3b60]">{formatIsoToDisplayDate(billDateIso)}</strong></span>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                        <div className="px-2.5 py-1 rounded-lg bg-[#e6f5ef] border border-[#006c49]/30 font-mono text-[11.5px] font-bold text-[#006c49] tabular-nums">
                          Total: {formatINR(finalBillTotal)}
                        </div>
                        {flaggedRowIds.length > 0 && (
                          <button
                            type="button"
                            onClick={handleJumpToFlaggedRow}
                            title="Jump to flagged row (Rate > MRP, Expired, Dup Batch, or Zero Qty)"
                            className="h-8 px-2 rounded-lg border border-red-300 bg-red-50 text-red-700 font-mono text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[14px]">warning</span>
                            <span>{flaggedRowIds.length} Alert{flaggedRowIds.length > 1 ? 's' : ''}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setShowMobileBillInfo((p) => !p)}
                          className="h-8 px-2.5 rounded-lg border border-outline-variant bg-[#f7fafd] text-[#0b3b60] text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[15px]">
                            {showMobileBillInfo ? 'expand_less' : 'edit_note'}
                          </span>
                          <span>{showMobileBillInfo ? 'Hide Info' : 'Bill Info'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowPhotoRefInStep2((prev) => !prev)}
                          className="h-8 px-2.5 rounded-lg border border-outline-variant bg-[#f7fafd] text-[#0b3b60] font-mono text-[10.5px] font-bold flex items-center gap-1 cursor-pointer hover:bg-surface-container"
                        >
                          <span className="material-symbols-outlined text-[15px]">
                            {showPhotoRefInStep2 ? 'visibility_off' : 'receipt_long'}
                          </span>
                          <span>{showPhotoRefInStep2 ? 'Hide Photo' : 'Bill Photo'}</span>
                        </button>
                      </div>
                    </div>
                  ) : null}

                  {/* Editable Supplier / Inv No / Bill Date + Calculation Modes */}
                  {(!isMobileCompact || showMobileBillInfo || items.length === 0) && (
                  <div
                    className={
                      isMobileCompact
                        ? 'grid grid-cols-1 sm:grid-cols-2 gap-2 items-end'
                        : 'grid grid-cols-1 md:grid-cols-12 gap-x-4 gap-y-2 items-center'
                    }
                  >
                    <div className={isMobileCompact ? '' : 'md:col-span-4 flex items-center gap-2 min-w-0'}>
                      <label
                        className={
                          isMobileCompact
                            ? 'block text-[10px] font-mono font-bold text-on-surface-variant mb-1'
                            : 'w-20 shrink-0 text-[14px] font-bold text-[#0b2e4e]'
                        }
                      >
                        {isMobileCompact ? 'Supplier / Distributor' : 'Name :'}
                      </label>
                      <div className="min-w-0 flex-1">
                        <DistributorAutocomplete
                          value={distributorName}
                          onChange={(val) => {
                            distributorEditedRef.current = true;
                            setDistributorName(val);
                          }}
                          distributors={distributorSuggestions}
                          placeholder="Type distributor name (e.g. D...)"
                          inputClassName={
                            isMobileCompact
                              ? 'w-full h-10 px-2.5 rounded-lg border border-outline-variant bg-white text-[13px] font-bold text-[#0b3b60]'
                              : 'w-full h-8 px-1.5 rounded-none border-0 border-b border-[#7d9978] bg-transparent text-[15px] font-extrabold text-black hover:bg-white/45 focus:bg-white focus:border-b-2 focus:border-[#1f3b36] focus:outline-none transition-colors'
                          }
                          ariaLabel="Supplier / Distributor"
                        />
                      </div>
                    </div>

                    <div className={isMobileCompact ? '' : 'md:col-span-3 flex items-center gap-2 min-w-0'}>
                      <label
                        className={
                          isMobileCompact
                            ? 'block text-[10px] font-mono font-bold text-[#0b3b60] mb-1'
                            : 'w-20 shrink-0 text-[14px] font-bold text-[#0b2e4e]'
                        }
                      >
                        {isMobileCompact ? 'Inv No. / Bill #' : 'Bill No. :'}
                      </label>
                      <input
                        type="text"
                        data-step2-nav="true"
                        value={invoiceNo}
                        onChange={(e) => {
                          invoiceNoEditedRef.current = true;
                          setInvoiceNo(e.target.value);
                        }}
                        placeholder="e.g. A009170"
                        className={
                          isMobileCompact
                            ? 'w-full h-10 px-2.5 rounded-lg border border-outline-variant bg-white font-mono text-[12px] font-bold text-[#0b3b60]'
                            : 'w-full h-8 px-1.5 rounded-none border-0 border-b border-[#7d9978] bg-transparent font-mono text-[15px] font-extrabold text-[#1e3a8a] uppercase hover:bg-white/45 focus:bg-[#1f3b36] focus:text-white focus:border-[#1f3b36] focus:outline-none transition-colors'
                        }
                      />
                    </div>

                    <div className={isMobileCompact ? '' : 'md:col-span-2 flex items-center gap-2 min-w-0'}>
                      <label
                        className={
                          isMobileCompact
                            ? 'block text-[10px] font-mono font-bold text-[#0b3b60] mb-1'
                            : 'shrink-0 text-[14px] font-bold text-[#0b2e4e]'
                        }
                      >
                        {isMobileCompact ? 'Bill Date' : 'Date :'}
                      </label>
                      <input
                        type="date"
                        data-step2-nav="true"
                        value={billDateIso}
                        onChange={(e) => {
                          billDateEditedRef.current = true;
                          setBillDateIso(e.target.value);
                        }}
                        className={
                          isMobileCompact
                            ? 'w-full h-10 px-2.5 rounded-lg border border-outline-variant bg-white font-mono text-[12px] font-semibold text-[#0b3b60]'
                            : 'w-full h-8 px-1 rounded-none border-0 border-b border-[#7d9978] bg-transparent font-mono text-[13.5px] font-extrabold text-[#0b2e4e] tabular-nums hover:bg-white/45 focus:bg-[#1f3b36] focus:text-white focus:outline-none transition-colors'
                        }
                      />
                    </div>

                    {items.length > 0 && (
                      <div
                        className={
                          isMobileCompact
                            ? 'grid grid-cols-2 gap-2 sm:col-span-2'
                            : 'md:col-span-3 flex items-center justify-end gap-2 flex-wrap'
                        }
                      >
                        <div
                          className={
                            isMobileCompact
                              ? 'flex flex-col gap-1'
                              : 'inline-flex border border-[#7d9978] bg-white rounded-xs overflow-hidden h-9'
                          }
                        >
                          {isMobileCompact && (
                            <span className="text-[10px] font-mono font-bold text-on-surface-variant">
                              Bill GST Type
                            </span>
                          )}
                          <div className={isMobileCompact ? 'grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#f1f4f7] border border-outline-variant/60 font-mono text-[10.5px] h-10' : 'flex h-full font-mono text-[12px]'}>
                            <button
                              type="button"
                              onClick={() => handleToggleGstIncluded(false)}
                              className={`px-2.5 font-bold cursor-pointer whitespace-nowrap ${
                                !gstIncludedInPtr
                                  ? 'bg-[#1f3b36] text-white'
                                  : 'text-[#0b2e4e] hover:bg-[#eef6ea]'
                              }`}
                            >
                              +GST Extra
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleGstIncluded(true)}
                              className={`px-2.5 font-bold cursor-pointer whitespace-nowrap ${
                                gstIncludedInPtr
                                  ? 'bg-[#047857] text-white'
                                  : 'text-[#0b2e4e] hover:bg-[#eef6ea]'
                              }`}
                            >
                              Incl. GST
                            </button>
                          </div>
                        </div>

                        <div
                          className={
                            isMobileCompact
                              ? 'flex flex-col gap-1'
                              : 'inline-flex border border-[#7d9978] bg-white rounded-xs overflow-hidden h-9'
                          }
                        >
                          {isMobileCompact && (
                            <span className="text-[10px] font-mono font-bold text-on-surface-variant">
                              Row Dis %
                            </span>
                          )}
                          <div className={isMobileCompact ? 'grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#f1f4f7] border border-outline-variant/60 font-mono text-[10.5px] h-10' : 'flex h-full font-mono text-[12px]'}>
                            <button
                              type="button"
                              onClick={() => handleToggleDiscIncluded(false)}
                              className={`px-2.5 font-bold cursor-pointer whitespace-nowrap ${
                                !discIncludedInPtr
                                  ? 'bg-[#1f3b36] text-white'
                                  : 'text-[#0b2e4e] hover:bg-[#eef6ea]'
                              }`}
                            >
                              Deduct Dis%
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleDiscIncluded(true)}
                              className={`px-2.5 font-bold cursor-pointer whitespace-nowrap ${
                                discIncludedInPtr
                                  ? 'bg-[#047857] text-white'
                                  : 'text-[#0b2e4e] hover:bg-[#eef6ea]'
                              }`}
                            >
                              In Rate
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                  )}

                  {/* Desktop Integrated Mapping Controls Bar (inside Sage Header) */}
                  {!isMobileCompact && items.length > 0 && (
                    <div className="pt-2 border-t border-[#9db497] flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-3 text-[12.5px] text-[#0b2e4e]">
                        <span className="font-extrabold uppercase tracking-wide">
                          Rows: {filteredGridItems.length} / {items.length}
                        </span>
                        {matchedSupplierGstin && (
                          <span className="px-2 py-0.5 rounded-xs bg-white/80 border border-[#7d9978] font-bold text-[12px]">
                            GSTIN: {matchedSupplierGstin}
                          </span>
                        )}
                        {flaggedRowIds.length > 0 && (
                          <button
                            type="button"
                            onClick={handleJumpToFlaggedRow}
                            title="Click to jump through flagged rows (Rate > MRP / Expired / Dup Batch / Zero Qty)"
                            className="px-2 py-0.5 rounded-xs bg-red-50 hover:bg-red-100 border border-red-400 text-red-800 font-bold text-[12px] flex items-center gap-1 cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[15px] text-red-600">warning</span>
                            <span>
                              {flaggedRowIds.length} Alert{flaggedRowIds.length > 1 ? 's' : ''} (Check)
                            </span>
                          </button>
                        )}
                        <span className="hidden xl:inline text-[12px] text-[#294d50] font-semibold">
                          Enter / Tab / → Next · Shift+Tab / ← Back · ↑↓ Column
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <div className="inline-flex border border-[#7d9978] bg-white rounded-xs overflow-hidden h-9">
                          <button
                            type="button"
                            onClick={() => setGridSearchMode('medicine')}
                            className={`px-2.5 font-bold text-[12px] cursor-pointer ${
                              gridSearchMode === 'medicine'
                                ? 'bg-[#1f3b36] text-white'
                                : 'text-[#0b2e4e] hover:bg-[#eef6ea]'
                            }`}
                          >
                            Med
                          </button>
                          <button
                            type="button"
                            onClick={() => setGridSearchMode('salt')}
                            className={`px-2.5 font-bold text-[12px] cursor-pointer ${
                              gridSearchMode === 'salt'
                                ? 'bg-[#047857] text-white'
                                : 'text-[#0b2e4e] hover:bg-[#eef6ea]'
                            }`}
                          >
                            Salt
                          </button>
                        </div>

                        <div className="relative w-56">
                          <span className="material-symbols-outlined text-[17px] text-[#294d50] absolute left-1.5 top-1/2 -translate-y-1/2">
                            search
                          </span>
                          <input
                            ref={gridSearchInputRef}
                            type="text"
                            value={gridFilterQuery}
                            onChange={(e) => setGridFilterQuery(e.target.value)}
                            placeholder={
                              gridSearchMode === 'salt'
                                ? 'Filter by Salt... [F2]'
                                : 'Filter medicine / batch... [F2]'
                            }
                            className="w-full h-8 pl-7 pr-6 rounded-none border-0 border-b border-[#7d9978] bg-transparent font-mono text-[13px] font-bold text-black hover:bg-white/45 focus:bg-white focus:border-b-2 focus:border-[#1f3b36] focus:outline-none transition-colors"
                          />
                          {gridFilterQuery && (
                            <button
                              type="button"
                              onClick={() => setGridFilterQuery('')}
                              aria-label="Clear filter"
                              className="absolute right-1 top-1/2 -translate-y-1/2 text-slate-500 hover:text-black cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[16px]">close</span>
                            </button>
                          )}
                        </div>

                        <button
                          type="button"
                          disabled={saltLookupLoading || missingSaltItems.length === 0}
                          onClick={() => void runSaltLookupForRows(missingSaltItems, false)}
                          title="Auto-detect Salt / Generic Formula for mapped medicines"
                          className={`h-9 px-3 rounded-xs border font-mono text-[12.5px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors disabled:opacity-50 ${
                            missingSaltItems.length > 0
                              ? 'bg-[#1f3b36] hover:bg-[#294d50] text-white border-[#142925]'
                              : 'bg-white text-[#047857] border-[#7d9978]'
                          }`}
                        >
                          <span className="material-symbols-outlined text-[16px]">
                            {saltLookupLoading ? 'hourglass_top' : 'science'}
                          </span>
                          <span>
                            {saltLookupLoading
                              ? 'Feeding Salts...'
                              : missingSaltItems.length > 0
                              ? `Auto-Fill Salts (${missingSaltItems.length})`
                              : 'All Salts Fed ✓'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={handleAddManualRow}
                          className="h-9 px-3 rounded-xs bg-[#294d50] hover:bg-[#1f3b36] border border-[#142925] text-white font-mono text-[12.5px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <span className="material-symbols-outlined text-[16px]">add</span>
                          <span>New Item [F4]</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Full-Width Item Mapping Workspace (Optional Side Bill Photo Drawer when toggled, never OCR list clutter) */}
              {items.length > 0 ? (
                <div
                  className={
                    isMobileCompact
                      ? 'flex flex-col gap-3'
                      : 'flex flex-col flex-1 min-h-0'
                  }
                >
                  <div
                    className={
                      isMobileCompact
                        ? 'flex flex-col gap-3'
                        : 'flex flex-1 min-h-0 min-w-0'
                    }
                  >
                    {showPhotoRefInStep2 && (uploadedFiles.length > 0 || items.length > 0) && (() => {
                      const activePreview =
                        uploadedFiles.find((f) => f.fileId === previewFileId) ??
                        uploadedFiles.find((f) => f.previewUrl) ??
                        uploadedFiles[0];
                      return (
                        <div
                          className={
                            isMobileCompact
                              ? 'rounded-xl bg-white border border-outline-variant/70 shadow-2xs overflow-hidden flex flex-col'
                              : 'w-[380px] xl:w-[440px] border-r-2 border-[#587c82] bg-[#eef4eb] flex flex-col shrink-0 min-h-0'
                          }
                        >
                          <div className="px-3 py-2 bg-[#f7fafd] border-b border-[#9db497] flex flex-wrap items-center justify-between gap-1.5 shrink-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="material-symbols-outlined text-[16px] text-[#0b3b60] shrink-0">
                                receipt_long
                              </span>
                              <span className="font-mono text-[11px] font-bold text-[#0b3b60] truncate">
                                {activePreview
                                  ? `Page ${activePreview.pageNumber}: ${activePreview.fileName}`
                                  : 'Bill Reference'}
                              </span>
                              {loading && activeProgressText && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-primary-fixed/40 text-[#0b3b60] font-mono text-[9.5px] font-bold shrink-0">
                                  <span className="w-2.5 h-2.5 border-2 border-[#0b3b60] border-t-transparent rounded-full animate-spin" />
                                  <span className="max-w-[120px] truncate">{activeProgressText}</span>
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-1 shrink-0">
                              {uploadedFiles.length > 1 &&
                                uploadedFiles.map((pf) => (
                                  <button
                                    key={pf.fileId}
                                    type="button"
                                    onClick={() => setPreviewFileId(pf.fileId)}
                                    className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold cursor-pointer ${
                                      activePreview?.fileId === pf.fileId
                                        ? 'bg-[#0b3b60] text-white'
                                        : 'bg-white border border-outline-variant text-on-surface-variant'
                                    }`}
                                  >
                                    P{pf.pageNumber}{pf.isPdf ? '·PDF' : ''}
                                  </button>
                                ))}
                              <button
                                type="button"
                                disabled={loading}
                                onClick={() => fileInputRef.current?.click()}
                                title="Add another bill page or PDF"
                                className="h-7 px-2 rounded border border-[#0b3b60]/30 bg-white hover:bg-primary-fixed/20 text-[#0b3b60] font-mono text-[10px] font-bold flex items-center gap-0.5 cursor-pointer disabled:opacity-45"
                              >
                                <span className="material-symbols-outlined text-[13px]">add_photo_alternate</span>
                                <span>Add</span>
                              </button>
                              <button
                                type="button"
                                disabled={loading}
                                onClick={() => {
                                  if (isMobileCompact) {
                                    setShowMobileCameraScanner(true);
                                  } else {
                                    cameraInputRef.current?.click();
                                  }
                                }}
                                title="Capture another bill page with Camera"
                                className="h-7 px-2 rounded border border-[#006b53]/30 bg-white hover:bg-emerald-50 text-[#006b53] font-mono text-[10px] font-bold flex items-center gap-0.5 cursor-pointer disabled:opacity-45"
                              >
                                <span className="material-symbols-outlined text-[13px]">photo_camera</span>
                                <span>Cam</span>
                              </button>
                              {uploadedFiles.some((f) => f.status === 'queued') && !loading && (
                                <button
                                  type="button"
                                  onClick={() => void handleScanPendingPages()}
                                  className="h-7 px-2.5 rounded bg-[#006b53] text-white font-mono text-[10px] font-bold flex items-center gap-0.5 cursor-pointer shadow-xs"
                                >
                                  <span className="material-symbols-outlined text-[13px]">check_circle</span>
                                  <span>
                                    ✓ Scan ({uploadedFiles.filter((f) => f.status === 'queued').length})
                                  </span>
                                </button>
                              )}
                              {activePreview && (
                                <>
                                  {activePreview.previewUrl && !activePreview.isPdf && (
                                    <>
                                      <button
                                        type="button"
                                        disabled={loading}
                                        onClick={() => void handleRotateUploadedFile(activePreview, true)}
                                        title="Rotate bill photo 90° right"
                                        className="h-7 px-2 rounded border border-outline-variant bg-white hover:bg-surface-container text-[#0b3b60] font-mono text-[10px] font-bold flex items-center gap-0.5 cursor-pointer disabled:opacity-45"
                                      >
                                        <span className="material-symbols-outlined text-[13px]">rotate_90_degrees_cw</span>
                                      </button>
                                      <button
                                        type="button"
                                        disabled={loading}
                                        onClick={() => void handleOpenReCrop(activePreview)}
                                        title="Adjust paper corners / crop filter"
                                        className="h-7 px-2 rounded border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-[#006b53] font-mono text-[10px] font-bold flex items-center gap-0.5 cursor-pointer disabled:opacity-45"
                                      >
                                        <span className="material-symbols-outlined text-[13px]">crop</span>
                                      </button>
                                    </>
                                  )}
                                  {activePreview.preparedBase64 && (
                                    <button
                                      type="button"
                                      disabled={loading}
                                      onClick={() => void handleRetryPage(activePreview)}
                                      title="Re-detect / re-scan this bill page"
                                      className="h-7 px-2 rounded border border-[#006c49]/35 bg-[#e6f5ef] hover:bg-[#d2ede2] text-[#006c49] font-mono text-[10px] font-bold flex items-center gap-0.5 cursor-pointer disabled:opacity-45"
                                    >
                                      <span className="material-symbols-outlined text-[13px]">refresh</span>
                                      <span>Re-scan</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    disabled={loading}
                                    onClick={() => {
                                      replaceTargetFileIdRef.current = activePreview.fileId;
                                      replaceFileInputRef.current?.click();
                                    }}
                                    title="Replace wrong uploaded photo or PDF page"
                                    className="h-7 px-2 rounded border border-outline-variant bg-white hover:bg-surface-container text-[#0b3b60] font-mono text-[10px] font-bold flex items-center gap-0.5 cursor-pointer disabled:opacity-45"
                                  >
                                    <span className="material-symbols-outlined text-[13px]">swap_horiz</span>
                                  </button>
                                </>
                              )}
                              {activePreview?.previewUrl && (
                                <div className="inline-flex items-center border border-outline-variant rounded bg-white overflow-hidden font-mono text-[10.5px] font-bold text-[#0b3b60]">
                                  <button
                                    type="button"
                                    aria-label="Zoom out bill photo"
                                    onClick={() => setPhotoZoom((z) => Math.max(50, z - 25))}
                                    className="px-1.5 h-7 hover:bg-surface-container cursor-pointer"
                                  >
                                    -
                                  </button>
                                  <button
                                    type="button"
                                    title="Reset zoom to 100%"
                                    onClick={() => setPhotoZoom(100)}
                                    className="px-1.5 h-7 border-x border-outline-variant/60 tabular-nums cursor-pointer text-[10px]"
                                  >
                                    {photoZoom}%
                                  </button>
                                  <button
                                    type="button"
                                    aria-label="Zoom in bill photo"
                                    onClick={() => setPhotoZoom((z) => Math.min(250, z + 25))}
                                    className="px-1.5 h-7 hover:bg-surface-container cursor-pointer"
                                  >
                                    +
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>

                          <div className={isMobileCompact ? 'h-[240px] overflow-auto bg-[#eef2f6] p-2' : 'flex-1 min-h-0 overflow-auto bg-[#eef2f6] p-2'}>
                            {activePreview?.previewUrl ? (
                              <img
                                src={activePreview.previewUrl}
                                alt={activePreview.fileName}
                                style={{ width: `${photoZoom}%`, maxWidth: 'none' }}
                                className="h-auto mx-auto rounded border border-outline-variant/50 bg-white block"
                              />
                            ) : (
                              <div className="h-full flex flex-col items-center justify-center gap-2 text-center p-4">
                                <span className="material-symbols-outlined text-[28px] text-on-surface-variant">
                                  {activePreview?.isPdf ? 'picture_as_pdf' : 'receipt_long'}
                                </span>
                                <p className="font-mono text-[11px] text-on-surface-variant max-w-xs">
                                  {activePreview?.isPdf
                                    ? `PDF Page ${activePreview.pageNumber} (${activePreview.fileName}) loaded.`
                                    : 'No bill photo attached.'}
                                </p>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })()}

                    {/* Table Container */}
                    <div
                      className={
                        isMobileCompact
                          ? 'rounded-xl bg-white border border-outline-variant/70 shadow-2xs overflow-hidden'
                          : 'bg-white flex-1 min-w-0 min-h-0 flex flex-col'
                      }
                    >
                    {/* Mobile-Only Search & Add Row Toolbar (Desktop version sits inside Sage Header above) */}
                    {isMobileCompact && (
                    <div className="px-3 py-2.5 bg-white border-b border-outline-variant/60 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h3 className="font-bold text-[14px] text-[#0b3b60]">
                          Item Mapping Grid
                        </h3>
                        <span className="font-mono text-[10.5px] text-on-surface-variant tabular-nums">
                          Showing {filteredGridItems.length} of {items.length} rows
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                        <div className="flex items-center gap-1 flex-1 sm:flex-initial">
                          <div className="inline-flex p-0.5 rounded-lg bg-surface-container border border-outline-variant/60 shrink-0">
                            <button
                              type="button"
                              onClick={() => setGridSearchMode('medicine')}
                              className={`h-8 px-2 rounded font-mono text-[10px] font-bold cursor-pointer ${
                                gridSearchMode === 'medicine'
                                  ? 'bg-[#0b3b60] text-white'
                                  : 'text-on-surface-variant hover:text-[#0b3b60]'
                              }`}
                            >
                              Med
                            </button>
                            <button
                              type="button"
                              onClick={() => setGridSearchMode('salt')}
                              className={`h-8 px-2 rounded font-mono text-[10px] font-bold cursor-pointer ${
                                gridSearchMode === 'salt'
                                  ? 'bg-[#006c49] text-white'
                                  : 'text-on-surface-variant hover:text-[#006c49]'
                              }`}
                            >
                              Salt
                            </button>
                          </div>
                          <div className="relative flex-1 sm:w-52">
                            <span className="material-symbols-outlined text-[16px] text-outline absolute left-2.5 top-1/2 -translate-y-1/2">
                              search
                            </span>
                            <input
                              ref={gridSearchInputRef}
                              type="text"
                              value={gridFilterQuery}
                              onChange={(e) => setGridFilterQuery(e.target.value)}
                              placeholder={
                                gridSearchMode === 'salt'
                                  ? 'Filter by Salt...'
                                  : 'Filter medicine / batch...'
                              }
                              className="w-full h-9 pl-8 pr-7 rounded-lg border border-outline-variant bg-[#f7fafd] font-mono text-[12px] text-[#0b3b60] focus:outline-none focus:border-[#0b3b60]"
                            />
                            {gridFilterQuery && (
                              <button
                                type="button"
                                onClick={() => setGridFilterQuery('')}
                                aria-label="Clear filter"
                                className="absolute right-2 top-1/2 -translate-y-1/2 text-on-surface-variant hover:text-[#0b3b60] cursor-pointer"
                              >
                                <span className="material-symbols-outlined text-[15px]">close</span>
                              </button>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={saltLookupLoading || missingSaltItems.length === 0}
                          onClick={() => void runSaltLookupForRows(missingSaltItems, false)}
                          title="Auto-detect Salt / Generic Formula for mapped medicines"
                          className={`h-9 px-3 rounded-lg font-mono text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors disabled:opacity-50 ${
                            missingSaltItems.length > 0
                              ? 'bg-[#e6f5ef] hover:bg-[#d2ede2] text-[#006c49] border border-[#006c49]/35'
                              : 'bg-surface-container text-on-surface-variant border border-outline-variant/60'
                          }`}
                        >
                          <span className="material-symbols-outlined text-[15px]">
                            {saltLookupLoading ? 'hourglass_top' : 'science'}
                          </span>
                          <span>
                            {saltLookupLoading
                              ? 'Feeding Salts...'
                              : missingSaltItems.length > 0
                              ? `Auto-Fill Salts (${missingSaltItems.length})`
                              : 'All Salts Fed ✓'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={handleAddManualRow}
                          className="h-9 px-3 rounded-lg bg-[#0b3b60] text-white font-mono text-[11px] font-bold flex items-center gap-1 cursor-pointer hover:brightness-110 whitespace-nowrap shrink-0"
                        >
                          <span className="material-symbols-outlined text-[15px]">add</span>
                          <span>New Item</span>
                        </button>
                      </div>
                    </div>
                    )}

                    {/* Desktop Classic Marg Sage-Green Mapping Spreadsheet (>= lg) */}
                    <div
                      ref={desktopBillTableRef}
                      className={`${isMobileCompact ? 'hidden' : 'hidden lg:block'} flex-1 min-h-0 overflow-auto bg-white`}
                    >
                      <table
                        className="table-fixed border-collapse font-mono tabular-nums"
                        style={{ width: `${billTotalTableWidth}px`, minWidth: '100%' }}
                      >
                        <colgroup>
                          {BILL_MAP_TABLE_COLS.map((c) => (
                            <col key={c.key} style={{ width: `${billColWidths[c.key] ?? c.defaultWidth}px` }} />
                          ))}
                        </colgroup>
                        <thead className="sticky top-0 z-20">
                          <tr className="bg-[#dcebd0] border-b-2 border-[#587c82] text-[#0b2e4e] font-extrabold uppercase tracking-wider text-left">
                            {BILL_MAP_TABLE_COLS.map((col, colIdx) => {
                              const alignCls =
                                col.key === 'idx' || col.key === 'exp' || col.key === 'hsn' || col.key === 'free' || col.key === 'gst'
                                  ? 'text-center'
                                  : col.key === 'qty' ||
                                    col.key === 'ptr' ||
                                    col.key === 'disc' ||
                                    col.key === 'mrp' ||
                                    col.key === 'retail' ||
                                    col.key === 'whl' ||
                                    col.key === 'net' ||
                                    col.key === 'amount'
                                  ? 'text-right'
                                  : 'text-left';
                              const isLast = colIdx === BILL_MAP_TABLE_COLS.length - 1;
                              return (
                                <th
                                  key={col.key}
                                  className={`relative select-none px-1.5 ${billThCls} ${alignCls} ${
                                    isLast ? '' : 'border-r border-[#9db497]'
                                  }`}
                                >
                                  <span className="block overflow-hidden text-ellipsis whitespace-nowrap">
                                    {col.label}
                                  </span>
                                  {!isLast && (
                                    <div
                                      onMouseDown={(e) => startBillColResize(col.key, e)}
                                      title="Drag to resize column"
                                      className="absolute right-0 top-0 bottom-0 w-1.5 cursor-col-resize hover:bg-[#1f3b36]/50 z-10"
                                    />
                                  )}
                                </th>
                              );
                            })}
                          </tr>
                        </thead>
                        <tbody>
                          {filteredGridItems.map((item, idx) => {
                            const origIdx = items.findIndex((x) => x.rowId === item.rowId);
                            const looseQtyNum = toPosNum(item.looseUnit, 0);
                            const matchesRowAmt =
                              typeof item.printedNetAmount === 'number' &&
                              item.printedNetAmount > 0 &&
                              (Math.abs(item.printedNetAmount - item.rowGrossAmount) < 0.5 ||
                                Math.abs(item.printedNetAmount - item.taxableAmount) < 0.5 ||
                                Math.abs(item.printedNetAmount - item.netAmount) < 0.5);
                            const hasRowMismatch =
                              typeof item.printedNetAmount === 'number' &&
                              item.printedNetAmount > 0 &&
                              !matchesRowAmt;

                            return (
                              <tr
                                key={item.rowId}
                                onFocusCapture={() => setFocusedOcrRowId(item.rowId)}
                                onClick={() => setFocusedOcrRowId(item.rowId)}
                                className={`align-middle transition-colors ${
                                  focusedOcrRowId === item.rowId
                                    ? 'bg-[#e9f3ea] border-b border-[#1d63b8] shadow-[inset_0_-2px_0_0_#1d63b8]'
                                    : !item.included
                                    ? 'bg-slate-100/80 opacity-55 border-b border-[#cbd5e1]'
                                    : (rowIssueMap.get(item.rowId)?.length ?? 0) > 0
                                    ? 'bg-red-50/55 hover:bg-red-50/85 border-b border-red-200 shadow-[inset_3px_0_0_0_#dc2626]'
                                    : !item.matchedMedicineId
                                    ? 'bg-amber-50/35 hover:bg-amber-50/70 border-b border-[#cbd5e1]'
                                    : 'bg-white hover:bg-[#f4f9f2] border-b border-[#cbd5e1]'
                                }`}
                              >
                                <td className={`${billTdPadCls} px-1 text-center border-r border-[#d5e0d8]`}>
                                  <div className="flex items-center justify-center gap-0.5 whitespace-nowrap">
                                    <input
                                      type="checkbox"
                                      tabIndex={-1}
                                      checked={item.included}
                                      onChange={(e) =>
                                        updateItem(item.rowId, { included: e.target.checked })
                                      }
                                      aria-label={`Include row ${origIdx + 1}`}
                                      className="w-3.5 h-3.5 accent-[#1f3b36] cursor-pointer shrink-0"
                                    />
                                    <span
                                      title={rowIssueMap.get(item.rowId)?.join(' · ') || undefined}
                                      className={`text-[11.5px] font-extrabold min-w-[16px] text-center inline-flex items-center justify-center gap-0.5 ${
                                        (rowIssueMap.get(item.rowId)?.length ?? 0) > 0
                                          ? 'text-red-700'
                                          : 'text-[#0b2e4e]'
                                      }`}
                                    >
                                      {origIdx + 1}
                                      {(rowIssueMap.get(item.rowId)?.length ?? 0) > 0 && (
                                        <span className="material-symbols-outlined text-[12px] text-red-600">
                                          warning
                                        </span>
                                      )}
                                    </span>
                                    <button
                                      type="button"
                                      tabIndex={-1}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleDuplicateRow(item.rowId);
                                      }}
                                      title="Split / Duplicate row below"
                                      aria-label={`Duplicate row ${origIdx + 1}`}
                                      className="w-5 h-5 hover:bg-[#dcebd0] text-slate-500 hover:text-[#0b2e4e] flex items-center justify-center cursor-pointer shrink-0"
                                    >
                                      <span className="material-symbols-outlined text-[13px]">content_copy</span>
                                    </button>
                                    <button
                                      type="button"
                                      tabIndex={-1}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleDeleteRow(item.rowId);
                                      }}
                                      title="Delete this row"
                                      aria-label={`Delete row ${origIdx + 1}`}
                                      className="w-5 h-5 hover:bg-red-100 text-slate-400 hover:text-red-700 flex items-center justify-center cursor-pointer shrink-0"
                                    >
                                      <span className="material-symbols-outlined text-[13px]">delete</span>
                                    </button>
                                  </div>
                                </td>

                                <td className={`${billTdPadCls} border-r border-[#d5e0d8]`}>
                                  <div className="flex items-center min-w-0">
                                    <input
                                      ref={(el) => {
                                        rowInputRefs.current[item.rowId] = el;
                                      }}
                                      type="text"
                                      data-step2-nav="true"
                                      data-grid-row={idx}
                                      data-grid-col={0}
                                      value={item.medicineName}
                                      onFocus={() => setFocusedOcrRowId(item.rowId)}
                                      onBlur={() => {
                                        if (
                                          item.medicineName.trim().length >= 3 &&
                                          isMissingOrPlaceholderSalt(item.medicineName, item.salt)
                                        ) {
                                          void runSaltLookupForRows([item], true);
                                        }
                                      }}
                                      onChange={(e) =>
                                        updateItem(item.rowId, { medicineName: e.target.value })
                                      }
                                      placeholder="Medicine name on bill"
                                      title={
                                        item.salt
                                          ? `${item.medicineName} · Salt: ${item.salt}`
                                          : item.medicineName
                                      }
                                      className={`flex-1 min-w-0 ${billNameInputCls} px-2 border-0 rounded-none bg-transparent font-sans font-extrabold text-black tracking-tight focus:bg-[#1f3b36] focus:text-white focus:outline-none`}
                                    />
                                    <button
                                      type="button"
                                      tabIndex={-1}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setFocusedOcrRowId(item.rowId);
                                        if (stockPickerRowId === item.rowId) {
                                          setStockPickerRowId(null);
                                        } else {
                                          setStockPickerRowId(item.rowId);
                                          setStockPickerQuery(item.medicineName.split(/\s+/)[0] || '');
                                        }
                                      }}
                                      title={
                                        item.matchedMedicineId
                                          ? 'Mapped to Stock · Click to change stock link'
                                          : 'New Stock Item · Click to link with existing stock'
                                      }
                                      className={`px-1.5 ${billCellInputCls} border-0 rounded-none text-[10px] font-extrabold shrink-0 cursor-pointer whitespace-nowrap transition-colors ${
                                        stockPickerRowId === item.rowId
                                          ? 'bg-[#1f3b36] text-white'
                                          : item.matchedMedicineId
                                          ? 'bg-transparent text-[#047857] hover:bg-[#d2ede2]/60'
                                          : 'bg-transparent text-amber-800 hover:bg-amber-100/70'
                                      }`}
                                    >
                                      {item.matchedMedicineId ? 'MAP' : 'NEW'}
                                    </button>
                                  </div>
                                </td>

                                <td className={`${billTdPadCls} border-r border-[#d5e0d8]`}>
                                  <div className="flex items-center min-w-0">
                                    <input
                                      type="text"
                                      inputMode="numeric"
                                      data-step2-nav="true"
                                      data-grid-row={idx}
                                      data-grid-col={1}
                                      value={item.unitPerPack}
                                      onChange={(e) => {
                                        const raw = e.target.value;
                                        if (raw === '' || /^\d*$/.test(raw)) {
                                          updateItem(item.rowId, { unitPerPack: raw });
                                        }
                                      }}
                                      title="Units per pack"
                                      className={`w-[44%] min-w-0 ${billCellInputCls} pl-1 pr-0.5 border-0 rounded-none bg-transparent text-right font-extrabold text-black focus:bg-[#1f3b36] focus:text-white focus:outline-none`}
                                    />
                                    <input
                                      type="text"
                                      list="marg-bill-pack-units"
                                      data-step2-nav="true"
                                      data-grid-row={idx}
                                      data-grid-col={2}
                                      value={item.packUnit}
                                      onChange={(e) =>
                                        updateItem(item.rowId, { packUnit: e.target.value })
                                      }
                                      title="Pack unit (Tab/Cap/Syp/Inj/Oint/ml/gm)"
                                      className={`flex-1 min-w-0 ${billCellInputCls} pl-0.5 pr-1 border-0 rounded-none bg-transparent text-left font-bold text-[#0b2e4e] focus:bg-[#1f3b36] focus:text-white focus:outline-none`}
                                    />
                                  </div>
                                </td>

                                <td className={`${billTdPadCls} border-r border-[#d5e0d8]`}>
                                  <input
                                    type="text"
                                    data-step2-nav="true"
                                    data-grid-row={idx}
                                    data-grid-col={3}
                                    value={item.batchNo}
                                    onChange={(e) =>
                                      updateItem(item.rowId, { batchNo: e.target.value })
                                    }
                                    className={`w-full min-w-0 ${billCellInputCls} px-1.5 border-0 rounded-none bg-transparent font-extrabold text-black uppercase focus:bg-[#1f3b36] focus:text-white focus:outline-none`}
                                  />
                                </td>

                                <td className={`${billTdPadCls} border-r border-[#d5e0d8]`}>
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    maxLength={5}
                                    placeholder="MM/YY"
                                    data-step2-nav="true"
                                    data-grid-row={idx}
                                    data-grid-col={4}
                                    value={item.expiry}
                                    onChange={(e) =>
                                      updateItem(item.rowId, {
                                        expiry: formatExpiryInput(e.target.value, item.expiry),
                                      })
                                    }
                                    className={`w-full min-w-0 ${billCellInputCls} px-1 border-0 rounded-none bg-transparent text-center font-bold text-[#1e3a8a] focus:bg-[#1f3b36] focus:text-white focus:outline-none`}
                                  />
                                </td>

                                <td className={`${billTdPadCls} border-r border-[#d5e0d8]`}>
                                  <input
                                    type="text"
                                    data-step2-nav="true"
                                    data-grid-row={idx}
                                    data-grid-col={5}
                                    value={item.hsn}
                                    onChange={(e) =>
                                      updateItem(item.rowId, { hsn: e.target.value, metaEdited: true })
                                    }
                                    className={`w-full min-w-0 ${billCellInputCls} px-1 border-0 rounded-none bg-transparent text-center font-bold text-[#1e3a8a] focus:bg-[#1f3b36] focus:text-white focus:outline-none`}
                                  />
                                </td>

                                <td className={`${billTdPadCls} border-r border-[#d5e0d8]`}>
                                  <div className="flex items-center min-w-0">
                                    <input
                                      type="text"
                                      inputMode="numeric"
                                      data-step2-nav="true"
                                      data-grid-row={idx}
                                      data-grid-col={6}
                                      value={item.noOfPack}
                                      onChange={(e) => {
                                        const raw = e.target.value;
                                        if (raw === '' || /^\d*$/.test(raw)) {
                                          updateItem(item.rowId, { noOfPack: raw });
                                        }
                                      }}
                                      title={
                                        looseQtyNum > 0
                                          ? `Packs: ${item.noOfPack || 0} + ${looseQtyNum} Loose (edit +L below)`
                                          : 'Qty in Packs (edit Loose +L in bottom bar)'
                                      }
                                      className={`w-full min-w-0 ${billCellInputCls} px-1.5 border-0 rounded-none bg-transparent text-right font-extrabold text-[#1e3a8a] focus:bg-[#1f3b36] focus:text-white focus:outline-none`}
                                    />
                                    {looseQtyNum > 0 && (
                                      <span
                                        title={`+${looseQtyNum} loose`}
                                        className="pr-1 text-[10px] font-extrabold text-[#047857] shrink-0"
                                      >
                                        +{looseQtyNum}L
                                      </span>
                                    )}
                                  </div>
                                </td>

                                <td className={`${billTdPadCls} border-r border-[#d5e0d8]`}>
                                  <div className="flex items-center min-w-0">
                                    <input
                                      type="text"
                                      inputMode="decimal"
                                      data-step2-nav="true"
                                      data-grid-row={idx}
                                      data-grid-col={7}
                                      value={item.schemeA}
                                      onChange={(e) => {
                                        const raw = e.target.value;
                                        if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
                                          updateItem(item.rowId, { schemeA: raw });
                                        }
                                      }}
                                      placeholder="0"
                                      aria-label="Free or Scheme Base"
                                      className={`flex-1 min-w-0 ${billCellInputCls} pl-1 pr-0.5 border-0 rounded-none bg-transparent text-right font-extrabold text-[#1e3a8a] placeholder:text-slate-400 focus:bg-[#1f3b36] focus:text-white focus:outline-none`}
                                    />
                                    <span className="font-extrabold text-slate-600 text-[12px] shrink-0 select-none">+</span>
                                    <input
                                      type="text"
                                      inputMode="decimal"
                                      data-step2-nav="true"
                                      data-grid-row={idx}
                                      data-grid-col={8}
                                      value={item.schemeB}
                                      onChange={(e) => {
                                        const raw = e.target.value;
                                        if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
                                          updateItem(item.rowId, { schemeB: raw });
                                        }
                                      }}
                                      placeholder="0"
                                      aria-label="Free or Scheme Extra"
                                      className={`flex-1 min-w-0 ${billCellInputCls} pl-0.5 pr-1 border-0 rounded-none bg-transparent text-left font-extrabold text-[#1e3a8a] placeholder:text-slate-400 focus:bg-[#1f3b36] focus:text-white focus:outline-none`}
                                    />
                                  </div>
                                </td>

                                <td className={`${billTdPadCls} border-r border-[#d5e0d8]`}>
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    data-step2-nav="true"
                                    data-grid-row={idx}
                                    data-grid-col={9}
                                    value={item.purchaseRate}
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
                                        updateItem(item.rowId, { purchaseRate: raw });
                                      }
                                    }}
                                    className={`w-full min-w-0 ${billCellInputCls} px-1.5 border-0 rounded-none bg-transparent text-right font-extrabold text-[#1e3a8a] focus:bg-[#1f3b36] focus:text-white focus:outline-none`}
                                  />
                                </td>

                                <td className={`${billTdPadCls} border-r border-[#d5e0d8]`}>
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    data-step2-nav="true"
                                    data-grid-row={idx}
                                    data-grid-col={10}
                                    value={item.discountPct}
                                    placeholder="0"
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
                                        updateItem(item.rowId, { discountPct: raw });
                                      }
                                    }}
                                    className={`w-full min-w-0 ${billCellInputCls} px-1.5 border-0 rounded-none text-right font-extrabold focus:bg-[#1f3b36] focus:text-white focus:outline-none ${
                                      discIncludedInPtr && toPosNum(item.discountPct, 0) > 0
                                        ? 'bg-slate-100/70 text-slate-500'
                                        : 'bg-transparent text-[#1e3a8a]'
                                    }`}
                                  />
                                </td>

                                <td className={`${billTdPadCls} border-r border-[#d5e0d8]`}>
                                  <div className="relative w-full flex items-center">
                                    <select
                                      data-step2-nav="true"
                                      data-grid-row={idx}
                                      data-grid-col={11}
                                      value={item.gstRate}
                                      onChange={(e) =>
                                        updateItem(item.rowId, {
                                          gstRate: parseInt(e.target.value, 10) as 0 | 5 | 12 | 18,
                                        })
                                      }
                                      title={`GST ${item.gstRate}% (${item.gstMode === 'incl' ? 'Incl. in PTR' : '+GST Extra'} — toggle in bottom bar)`}
                                      className={`appearance-none w-full min-w-0 ${billCellInputCls} pl-1 pr-3 border-0 rounded-none bg-transparent text-center font-extrabold text-black cursor-pointer focus:bg-[#1f3b36] focus:text-white focus:outline-none`}
                                    >
                                      <option value={0} className="bg-white text-black">0%</option>
                                      <option value={5} className="bg-white text-black">5%</option>
                                      <option value={12} className="bg-white text-black">12%</option>
                                      <option value={18} className="bg-white text-black">18%</option>
                                    </select>
                                    <span
                                      aria-hidden="true"
                                      className="pointer-events-none absolute right-1 text-[9px] text-slate-400"
                                    >
                                      ▾
                                    </span>
                                  </div>
                                </td>

                                <td className={`${billTdPadCls} border-r border-[#d5e0d8]`}>
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    data-step2-nav="true"
                                    data-grid-row={idx}
                                    data-grid-col={12}
                                    value={item.mrp}
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
                                        updateItem(item.rowId, { mrp: raw });
                                      }
                                    }}
                                    className={`w-full min-w-0 ${billCellInputCls} px-1.5 border-0 rounded-none bg-transparent text-right font-extrabold text-black focus:bg-[#1f3b36] focus:text-white focus:outline-none`}
                                  />
                                </td>

                                <td className={`${billTdPadCls} border-r border-[#d5e0d8]`}>
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    data-step2-nav="true"
                                    data-grid-row={idx}
                                    data-grid-col={13}
                                    value={item.retailRate}
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
                                        updateItem(item.rowId, { retailRate: raw });
                                      }
                                    }}
                                    title="Retail Sale Rate (Incl. GST)"
                                    placeholder="Ret"
                                    className={`w-full min-w-0 ${billCellInputCls} px-1.5 border-0 rounded-none bg-transparent text-right font-extrabold text-[#047857] focus:bg-[#1f3b36] focus:text-white focus:outline-none`}
                                  />
                                </td>

                                <td className={`${billTdPadCls} border-r border-[#d5e0d8]`}>
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    data-step2-nav="true"
                                    data-grid-row={idx}
                                    data-grid-col={14}
                                    value={item.doctorRate}
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
                                        updateItem(item.rowId, { doctorRate: raw });
                                      }
                                    }}
                                    title="Wholesale / Clinic Rate"
                                    placeholder="Whl"
                                    className={`w-full min-w-0 ${billCellInputCls} px-1.5 border-0 rounded-none bg-transparent text-right font-extrabold text-[#1e3a8a] focus:bg-[#1f3b36] focus:text-white focus:outline-none`}
                                  />
                                </td>

                                <td className={`${billTdPadCls} border-r border-[#d5e0d8] bg-[#f5f9f2]/75`}>
                                  <div
                                    title={`Eff. Net Rate: ₹${item.netRate} · +GST: ${formatINR(item.gstAmount)}`}
                                    className={`${billCellInputCls} px-1.5 flex items-center justify-end font-extrabold text-[#0b2e4e] overflow-hidden text-ellipsis whitespace-nowrap`}
                                  >
                                    {item.netRate}
                                  </div>
                                </td>

                                <td className={`${billTdPadCls} px-2 text-right overflow-hidden whitespace-nowrap`}>
                                  <span
                                    title={
                                      typeof item.printedNetAmount === 'number' && item.printedNetAmount > 0
                                        ? matchesRowAmt
                                          ? `Matches Printed Bill: ${formatINR(item.printedNetAmount)}`
                                          : `Printed Bill: ${formatINR(item.printedNetAmount)}`
                                        : `Taxable: ${formatINR(item.taxableAmount)} · +GST: ${formatINR(item.gstAmount)}`
                                    }
                                    className={`font-extrabold text-[14px] ${
                                      hasRowMismatch
                                        ? 'text-red-700'
                                        : matchesRowAmt
                                        ? 'text-[#047857]'
                                        : 'text-[#0b2e4e]'
                                    }`}
                                  >
                                    {formatINR(item.rowGrossAmount)}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                          {Array.from({ length: Math.max(0, 6 - filteredGridItems.length) }).map((_, fillerIdx) => (
                            <tr
                              key={`bill-filler-${fillerIdx}`}
                              className={`${
                                billDensity === 'compact'
                                  ? 'h-8'
                                  : billDensity === 'large'
                                  ? 'h-11'
                                  : 'h-10'
                              } border-b border-[#cbd5e1] bg-white`}
                            >
                              {Array.from({ length: 15 }).map((__, colIdx) => (
                                <td key={colIdx} className="border-r border-[#e2ebe5]" />
                              ))}
                              <td />
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* Mobile / Tablet Compact Cards */}
                    <div className={`flex flex-col gap-3 p-2.5 ${isMobileCompact ? '' : 'lg:hidden'}`}>
                      {filteredGridItems.map((item) => {
                        const idx = items.findIndex((x) => x.rowId === item.rowId);
                        const matchesRowAmt =
                          typeof item.printedNetAmount === 'number' &&
                          item.printedNetAmount > 0 &&
                          (Math.abs(item.printedNetAmount - item.rowGrossAmount) < 0.5 ||
                            Math.abs(item.printedNetAmount - item.taxableAmount) < 0.5 ||
                            Math.abs(item.printedNetAmount - item.netAmount) < 0.5);

                        const rowIssues = rowIssueMap.get(item.rowId) ?? [];

                        return (
                          <div
                            key={item.rowId}
                            className={`p-3 rounded-xl border transition-opacity ${
                              !item.included
                                ? 'bg-surface-container-low border-outline-variant/30 opacity-60'
                                : rowIssues.length > 0
                                ? 'bg-red-50/40 border-red-300'
                                : 'bg-white border-outline-variant/70'
                            }`}
                          >
                            <div className="flex flex-col gap-2 mb-2.5">
                              <div className="flex items-center justify-between gap-2">
                                <label className="flex items-center gap-2 cursor-pointer min-w-0">
                                  <input
                                    type="checkbox"
                                    tabIndex={-1}
                                    checked={item.included}
                                    onChange={(e) =>
                                      updateItem(item.rowId, { included: e.target.checked })
                                    }
                                    className="w-5 h-5 accent-[#0b3b60] shrink-0"
                                  />
                                  <span className="font-mono text-[11px] font-bold text-[#0b3b60] shrink-0">
                                    #{idx + 1} · {item.sourceLabel}
                                  </span>
                                </label>
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => handleDuplicateRow(item.rowId)}
                                    className="h-7 px-2 rounded border border-outline-variant bg-[#f7fafd] text-[#0b3b60] font-mono text-[10px] font-bold flex items-center gap-0.5 cursor-pointer"
                                  >
                                    <span className="material-symbols-outlined text-[13px]">content_copy</span>
                                    <span>Split</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteRow(item.rowId)}
                                    className="h-7 px-2 rounded border border-error/35 bg-error-container/30 text-error font-mono text-[10px] font-bold flex items-center gap-0.5 cursor-pointer"
                                  >
                                    <span className="material-symbols-outlined text-[13px]">delete</span>
                                    <span>Delete</span>
                                  </button>
                                </div>
                              </div>
                              {rowIssues.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1">
                                  {rowIssues.map((iss) => (
                                    <span
                                      key={iss}
                                      className="px-1.5 py-0.5 rounded bg-red-100 border border-red-300 text-red-800 font-mono text-[10px] font-bold"
                                    >
                                      ⚠ {iss}
                                    </span>
                                  ))}
                                </div>
                              )}
                              <input
                                ref={(el) => {
                                  if (!rowInputRefs.current[item.rowId]) {
                                    rowInputRefs.current[item.rowId] = el;
                                  }
                                }}
                                type="text"
                                data-step2-nav="true"
                                value={item.medicineName}
                                onBlur={() => {
                                  if (
                                    item.medicineName.trim().length >= 3 &&
                                    isMissingOrPlaceholderSalt(item.medicineName, item.salt)
                                  ) {
                                    void runSaltLookupForRows([item], true);
                                  }
                                }}
                                onChange={(e) =>
                                  updateItem(item.rowId, { medicineName: e.target.value })
                                }
                                placeholder="Medicine name"
                                className="w-full h-10 px-2.5 rounded border border-outline-variant font-bold text-[13px] text-on-surface"
                              />
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono text-[10px] font-bold text-[#006c49] uppercase shrink-0">
                                  Salt:
                                </span>
                                <SaltAutocompleteInput
                                  compact
                                  tabIndex={-1}
                                  value={item.salt}
                                  medicines={medicines}
                                  medicineNameHint={item.medicineName}
                                  onChange={(val) =>
                                    updateItem(item.rowId, { salt: val, metaEdited: true })
                                  }
                                  placeholder="Type or auto-fill similar salt..."
                                  ariaLabel={`Salt formula for ${item.medicineName || 'item'}`}
                                  inputClassName={`w-full h-8 px-2 rounded border font-mono text-[11px] ${
                                    isMissingOrPlaceholderSalt(item.medicineName, item.salt)
                                      ? 'border-amber-300 bg-amber-50/70 text-amber-900'
                                      : 'border-[#006c49]/30 bg-[#f7fafd] text-[#0b3b60]'
                                  }`}
                                />
                              </div>
                              <div className="grid grid-cols-3 gap-2 font-mono text-[11px]">
                                <div className="col-span-2">
                                  <label className="block text-[9.5px] text-on-surface-variant mb-0.5">
                                    Company / Manufacturer
                                  </label>
                                  <input
                                    type="text"
                                    value={item.manufacturer}
                                    onChange={(e) =>
                                      updateItem(item.rowId, {
                                        manufacturer: e.target.value,
                                        metaEdited: true,
                                      })
                                    }
                                    placeholder="Manufacturer"
                                    className="w-full h-9 px-2 rounded border border-outline-variant text-[11.5px]"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[9.5px] text-on-surface-variant mb-0.5">
                                    Schedule
                                  </label>
                                  <select
                                    value={item.schedule}
                                    onChange={(e) =>
                                      updateItem(item.rowId, {
                                        schedule: e.target.value as ScheduleType,
                                        metaEdited: true,
                                      })
                                    }
                                    className="w-full h-9 px-1.5 rounded border border-outline-variant bg-white text-[11px] font-bold"
                                  >
                                    <option value="OTC">OTC</option>
                                    <option value="H">Sch H</option>
                                    <option value="H1">H1</option>
                                    <option value="X">Sch X</option>
                                  </select>
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <select
                                  data-step2-nav="true"
                                  value={item.matchedMedicineId}
                                  onChange={(e) =>
                                    handleSelectStockMedicine(item.rowId, e.target.value)
                                  }
                                  className={`flex-1 min-w-0 h-10 px-2.5 rounded border font-mono text-[11px] font-semibold ${
                                    item.matchedMedicineId
                                      ? 'border-[#006c49]/50 bg-[#e6f5ef] text-[#006c49]'
                                      : 'border-amber-300 bg-amber-50 text-amber-900'
                                  }`}
                                >
                                  <option value="">+ Create New Medicine in Stock</option>
                                  {medicines.map((m) => (
                                    <option key={m.id} value={m.id}>
                                      Map to Stock: {m.name} ({m.packSize} {m.packUnit})
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (stockPickerRowId === item.rowId) {
                                      setStockPickerRowId(null);
                                    } else {
                                      setStockPickerRowId(item.rowId);
                                      setStockPickerQuery(item.medicineName.split(/\s+/)[0] || '');
                                    }
                                  }}
                                  className={`h-10 px-2.5 rounded border font-mono text-[11px] font-bold flex items-center gap-1 shrink-0 cursor-pointer ${
                                    stockPickerRowId === item.rowId
                                      ? 'bg-[#0b3b60] text-white border-[#0b3b60]'
                                      : 'border-outline-variant bg-[#f7fafd] text-[#0b3b60]'
                                  }`}
                                >
                                  <span className="material-symbols-outlined text-[15px]">search</span>
                                  <span>Find</span>
                                </button>
                              </div>
                              {stockPickerRowId === item.rowId && (
                                <div className="p-2 rounded-lg border border-[#0b3b60]/40 bg-[#f7fafd] flex flex-col gap-1.5">
                                  <div className="flex items-center gap-1.5">
                                    <input
                                      type="text"
                                      autoFocus
                                      value={stockPickerQuery}
                                      onChange={(e) => setStockPickerQuery(e.target.value)}
                                      placeholder="Search stock medicine or salt..."
                                      className="flex-1 h-9 px-2.5 rounded border border-outline-variant bg-white font-mono text-[12px]"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => setStockPickerRowId(null)}
                                      className="h-9 px-2.5 rounded bg-white border border-outline-variant font-mono text-[11px] font-bold cursor-pointer"
                                    >
                                      Close
                                    </button>
                                  </div>
                                  <div className="max-h-40 overflow-y-auto divide-y divide-outline-variant/40 bg-white rounded border border-outline-variant/50 text-[11px]">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        handleSelectStockMedicine(item.rowId, '');
                                        setStockPickerRowId(null);
                                      }}
                                      className="w-full text-left px-2.5 py-2 font-bold text-amber-900 bg-amber-50/70 cursor-pointer"
                                    >
                                      + Create New Medicine in Stock
                                    </button>
                                    {medicines
                                      .filter((m) => {
                                        const q = stockPickerQuery.trim().toLowerCase();
                                        if (!q) return true;
                                        return (
                                          m.name.toLowerCase().includes(q) ||
                                          m.salt.toLowerCase().includes(q)
                                        );
                                      })
                                      .slice(0, 20)
                                      .map((m) => (
                                        <button
                                          key={m.id}
                                          type="button"
                                          onClick={() => {
                                            handleSelectStockMedicine(item.rowId, m.id);
                                            setStockPickerRowId(null);
                                          }}
                                          className="w-full text-left px-2.5 py-1.5 flex items-center justify-between gap-2 cursor-pointer"
                                        >
                                          <span className="font-sans font-semibold text-[#0b3b60] truncate">
                                            {m.name} ({m.packSize} {m.packUnit})
                                          </span>
                                          <span className="font-mono text-[10px] text-on-surface-variant truncate max-w-[120px]">
                                            {m.salt}
                                          </span>
                                        </button>
                                      ))}
                                  </div>
                                </div>
                              )}
                            </div>

                            <div className="grid grid-cols-2 sm:grid-cols-8 gap-2 font-mono text-[11px]">
                              <div>
                                <label className="block text-[9.5px] text-on-surface-variant mb-0.5">Batch</label>
                                <input
                                  type="text"
                                  data-step2-nav="true"
                                  value={item.batchNo}
                                  onChange={(e) => updateItem(item.rowId, { batchNo: e.target.value })}
                                  className="w-full h-10 px-2 rounded border border-outline-variant text-[12px] font-bold uppercase"
                                />
                              </div>
                              <div>
                                <label className="block text-[9.5px] text-on-surface-variant mb-0.5">Exp (MM/YY)</label>
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  maxLength={5}
                                  placeholder="MM/YY"
                                  data-step2-nav="true"
                                  value={item.expiry}
                                  onChange={(e) =>
                                    updateItem(item.rowId, {
                                      expiry: formatExpiryInput(e.target.value, item.expiry),
                                    })
                                  }
                                  className="w-full h-10 px-2 rounded border border-outline-variant text-[12px]"
                                />
                              </div>
                              <div>
                                <label className="block text-[9.5px] text-on-surface-variant mb-0.5">HSN</label>
                                <input
                                  type="text"
                                  data-step2-nav="true"
                                  value={item.hsn}
                                  onChange={(e) =>
                                    updateItem(item.rowId, { hsn: e.target.value, metaEdited: true })
                                  }
                                  className="w-full h-10 px-2 rounded border border-outline-variant text-[12px]"
                                />
                              </div>
                              <div>
                                <label className="block text-[9.5px] text-on-surface-variant mb-0.5">Qty (Packs)</label>
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  data-step2-nav="true"
                                  value={item.noOfPack}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    if (raw === '' || /^\d*$/.test(raw)) {
                                      updateItem(item.rowId, { noOfPack: raw });
                                    }
                                  }}
                                  className="w-full h-10 px-2 rounded border border-outline-variant text-[12px] font-bold text-primary"
                                />
                              </div>
                              <div>
                                <label className="block text-[9.5px] text-on-surface-variant mb-0.5">Loose Qty</label>
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  data-step2-nav="true"
                                  value={item.looseUnit}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    if (raw === '' || /^\d*$/.test(raw)) {
                                      updateItem(item.rowId, { looseUnit: raw });
                                    }
                                  }}
                                  placeholder="0"
                                  className="w-full h-10 px-2 rounded border border-outline-variant text-[12px]"
                                />
                              </div>
                              <div>
                                <label className="block text-[9.5px] text-on-surface-variant mb-0.5">Unit/Pack</label>
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  data-step2-nav="true"
                                  value={item.unitPerPack}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    if (raw === '' || /^\d*$/.test(raw)) {
                                      updateItem(item.rowId, { unitPerPack: raw });
                                    }
                                  }}
                                  className="w-full h-10 px-2 rounded border border-outline-variant text-[12px]"
                                />
                              </div>
                              <div>
                                <label className="block text-[9.5px] text-on-surface-variant mb-0.5">Pack Unit</label>
                                <input
                                  type="text"
                                  list="marg-bill-pack-units"
                                  data-step2-nav="true"
                                  value={item.packUnit}
                                  onChange={(e) => updateItem(item.rowId, { packUnit: e.target.value })}
                                  placeholder="Tab/Cap/Syp/Inj/ml"
                                  className="w-full h-10 px-2 rounded border border-outline-variant text-[12px]"
                                />
                              </div>
                              <div>
                                <label className="block text-[9.5px] text-on-surface-variant mb-0.5">GST %</label>
                                <div className="flex items-center gap-1">
                                  <select
                                    data-step2-nav="true"
                                    value={item.gstRate}
                                    onChange={(e) =>
                                      updateItem(item.rowId, {
                                        gstRate: parseInt(e.target.value, 10) as 0 | 5 | 12 | 18,
                                      })
                                    }
                                    className="w-16 h-10 px-1.5 rounded border border-outline-variant bg-surface-container-lowest text-[11px] font-bold"
                                  >
                                    <option value={0}>0%</option>
                                    <option value={5}>5%</option>
                                    <option value={12}>12%</option>
                                    <option value={18}>18%</option>
                                  </select>
                                  <button
                                    type="button"
                                    tabIndex={-1}
                                    onClick={() =>
                                      updateItem(item.rowId, {
                                        gstMode: item.gstMode === 'incl' ? 'excl' : 'incl',
                                      })
                                    }
                                    className={`flex-1 h-10 px-1.5 rounded border text-[10px] font-bold cursor-pointer ${
                                      item.gstMode === 'incl'
                                        ? 'bg-secondary-container text-on-secondary-container border-secondary'
                                        : 'bg-primary-fixed/40 text-primary border-primary/40'
                                    }`}
                                  >
                                    {item.gstMode === 'incl' ? 'Incl' : '+GST'}
                                  </button>
                                </div>
                              </div>
                            </div>

                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2 font-mono text-[11px]">
                              <div>
                                <label className="block text-[9.5px] text-on-surface-variant mb-0.5">Rate</label>
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  data-step2-nav="true"
                                  value={item.purchaseRate}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
                                      updateItem(item.rowId, { purchaseRate: raw });
                                    }
                                  }}
                                  className="w-full h-10 px-2 rounded border border-outline-variant text-[12px]"
                                />
                              </div>
                              <div>
                                <label className="block text-[9.5px] text-secondary font-bold mb-0.5">
                                  Free / Sch
                                </label>
                                <div className="flex items-center gap-1">
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    data-step2-nav="true"
                                    value={item.schemeA}
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
                                        updateItem(item.rowId, { schemeA: raw });
                                      }
                                    }}
                                    placeholder="0"
                                    className="w-full min-w-0 h-10 px-1.5 rounded border border-outline-variant text-center text-[12px] font-bold text-secondary"
                                  />
                                  <span className="font-bold">+</span>
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    data-step2-nav="true"
                                    value={item.schemeB}
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
                                        updateItem(item.rowId, { schemeB: raw });
                                      }
                                    }}
                                    placeholder="0"
                                    className="w-full min-w-0 h-10 px-1.5 rounded border border-outline-variant text-center text-[12px] font-bold text-secondary"
                                  />
                                </div>
                              </div>
                              <div>
                                <label className="block text-[9.5px] text-on-surface-variant mb-0.5">Dis %</label>
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  data-step2-nav="true"
                                  value={item.discountPct}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
                                      updateItem(item.rowId, { discountPct: raw });
                                    }
                                  }}
                                  className="w-full h-10 px-2 rounded border border-outline-variant text-[12px]"
                                />
                              </div>
                              <div>
                                <label className="block text-[9.5px] text-primary font-bold mb-0.5">
                                  N.Rate (Auto)
                                </label>
                                <input
                                  type="text"
                                  readOnly
                                  tabIndex={-1}
                                  value={item.netRate}
                                  className="w-full h-10 px-2 rounded border border-primary/40 bg-primary-fixed/20 text-[12px] font-bold text-primary"
                                />
                              </div>
                              <div>
                                <label className="block text-[9.5px] text-on-surface-variant mb-0.5">MRP</label>
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  data-step2-nav="true"
                                  value={item.mrp}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
                                      updateItem(item.rowId, { mrp: raw });
                                    }
                                  }}
                                  className="w-full h-10 px-2 rounded border border-outline-variant text-[12px]"
                                />
                              </div>
                              <div>
                                <label className="block text-[9.5px] text-secondary font-bold mb-0.5">Retail</label>
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  data-step2-nav="true"
                                  value={item.retailRate}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
                                      updateItem(item.rowId, { retailRate: raw });
                                    }
                                  }}
                                  className="w-full h-10 px-2 rounded border border-secondary/50 text-[12px] font-bold text-secondary"
                                />
                              </div>
                              <div>
                                <label className="block text-[9.5px] text-on-surface-variant mb-0.5">Whl Rate</label>
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  data-step2-nav="true"
                                  value={item.doctorRate}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
                                      updateItem(item.rowId, { doctorRate: raw });
                                    }
                                  }}
                                  className="w-full h-10 px-2 rounded border border-outline-variant text-[12px]"
                                />
                              </div>
                              <div className="flex flex-col justify-end pb-1">
                                <span className="text-[9.5px] text-on-surface-variant">Amount</span>
                                <span className="font-bold text-[14px] text-primary">
                                  {formatINR(item.rowGrossAmount)}
                                </span>
                              </div>
                            </div>

                            <div className="mt-2 px-2.5 py-1.5 rounded-lg bg-surface-container-low border border-outline-variant/40 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] tabular-nums">
                              <span className="text-on-surface-variant">
                                Taxable: <strong>{formatINR(item.taxableAmount)}</strong> · +GST:{' '}
                                <strong>{formatINR(item.gstAmount)}</strong> · Net:{' '}
                                <strong>{formatINR(item.netAmount)}</strong>
                              </span>
                              {typeof item.printedNetAmount === 'number' &&
                                item.printedNetAmount > 0 && (
                                  <span
                                    className={`font-bold ${
                                      matchesRowAmt ? 'text-secondary' : 'text-error'
                                    }`}
                                  >
                                    {matchesRowAmt
                                      ? '✓ Bill Match'
                                      : `Bill Row: ${formatINR(item.printedNetAmount)}`}
                                  </span>
                                )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    </div>
                  </div>

                    {items.some((i) => i.gstMode === 'incl') &&
                      (() => {
                        const exclTaxableSum = round2(
                          selectedItems.reduce((s, r) => s + r.rowGrossAmount - r.rowDiscAmount, 0)
                        );
                        const exclEstimatedTotal = round2(
                          Math.max(
                            0,
                            exclTaxableSum - (billDiscountMode === 'before-gst' ? billDiscountNum : 0)
                          ) *
                            1.05 +
                            (billDiscountMode === 'after-gst' ? -billDiscountNum : 0)
                        );
                        const exclWouldHelp =
                          printedBillNetNum > 0
                            ? itemsAfterBillDiscAndGst + 2 < printedBillNetNum &&
                              Math.abs(printedBillNetNum - exclEstimatedTotal) <
                                Math.abs(printedBillNetNum - itemsAfterBillDiscAndGst)
                            : false;
                        if (!exclWouldHelp && !gstIncludedInPtr) return null;
                        if (printedBillNetNum > 0 && !exclWouldHelp) return null;
                        return (
                          <div className="px-4 py-1.5 bg-red-50 border-t border-red-300 flex flex-wrap items-center justify-between gap-2 font-mono text-[12px] text-red-900 shrink-0">
                            <span>
                              Items are set to <strong>Incl. GST</strong> (total before Round Off:{' '}
                              {formatINR(itemsAfterBillDiscAndGst)}, Printed Bill:{' '}
                              {formatINR(printedBillNetNum)}). Most wholesale bills add GST at bottom.
                            </span>
                            <button
                              type="button"
                              onClick={() => handleToggleGstIncluded(false)}
                              className="px-3 py-1 rounded-xs bg-[#1f3b36] text-white font-bold cursor-pointer"
                            >
                              Switch All to +GST Extra
                            </button>
                          </div>
                        );
                      })()}

                    {/* DESKTOP CLASSIC MARG 3-BOX SAGE-GREEN BOTTOM INSPECTOR + GST SLABS + TOTALS */}
                    {!isMobileCompact && (
                      <section
                        aria-label="Mapped Item Inspector and Bill Summary"
                        className="hidden lg:grid lg:grid-cols-12 bg-[#dcebd0] border-t-2 border-[#587c82] shrink-0 font-mono tabular-nums"
                      >
                        {/* LEFT BOX (5 cols): Interactive Marg Item, Stock Map, Salt, Mfg & Margin Inspector */}
                        <div className="lg:col-span-5 border-r border-[#7f9c7b] p-2.5 flex flex-col justify-between gap-1.5 relative">
                          {inspectedBillItem ? (() => {
                            const effNetNum = toPosNum(inspectedBillItem.netRate, 0);
                            const sellRefNum =
                              toPosNum(inspectedBillItem.retailRate, 0) ||
                              toPosNum(inspectedBillItem.mrp, 0);
                            const marginPct =
                              effNetNum > 0 && sellRefNum > 0
                                ? round2(((sellRefNum - effNetNum) / sellRefNum) * 100)
                                : 0;
                            const inspectedMatchesAmt =
                              typeof inspectedBillItem.printedNetAmount === 'number' &&
                              inspectedBillItem.printedNetAmount > 0 &&
                              (Math.abs(inspectedBillItem.printedNetAmount - inspectedBillItem.rowGrossAmount) < 0.5 ||
                                Math.abs(inspectedBillItem.printedNetAmount - inspectedBillItem.taxableAmount) < 0.5 ||
                                Math.abs(inspectedBillItem.printedNetAmount - inspectedBillItem.netAmount) < 0.5);

                            return (
                              <>
                                {/* Upward Quick Stock Picker Popover */}
                                {stockPickerRowId === inspectedBillItem.rowId && (
                                  <div className="absolute left-2 right-2 bottom-full mb-1.5 p-2.5 rounded-xs border-2 border-[#294d50] bg-white shadow-2xl flex flex-col gap-1.5 z-50">
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-[11px] font-extrabold text-[#0b2e4e] uppercase">
                                        Map &ldquo;{inspectedBillItem.medicineName || 'Item'}&rdquo; to Stock
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => setStockPickerRowId(null)}
                                        className="px-2 py-0.5 rounded-xs bg-[#dcebd0] text-[#0b2e4e] text-[11px] font-bold cursor-pointer"
                                      >
                                        Close
                                      </button>
                                    </div>
                                    <input
                                      type="text"
                                      autoFocus
                                      value={stockPickerQuery}
                                      onChange={(e) => setStockPickerQuery(e.target.value)}
                                      placeholder="Type stock medicine or salt..."
                                      className="w-full h-8 px-2 rounded-xs border border-[#7d9978] text-[12.5px] font-mono font-bold text-black focus:outline-none focus:border-[#1f3b36]"
                                    />
                                    <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 text-[12px] border border-[#cbd5e1] rounded-xs">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          handleSelectStockMedicine(inspectedBillItem.rowId, '');
                                          setStockPickerRowId(null);
                                        }}
                                        className="w-full text-left px-2.5 py-1.5 hover:bg-amber-50 font-bold text-amber-900 cursor-pointer"
                                      >
                                        + Create New Medicine in Stock
                                      </button>
                                      {medicines
                                        .filter((m) => {
                                          const q = stockPickerQuery.trim().toLowerCase();
                                          if (!q) return true;
                                          return (
                                            m.name.toLowerCase().includes(q) ||
                                            m.salt.toLowerCase().includes(q)
                                          );
                                        })
                                        .slice(0, 25)
                                        .map((m) => (
                                          <button
                                            key={m.id}
                                            type="button"
                                            onClick={() => {
                                              handleSelectStockMedicine(inspectedBillItem.rowId, m.id);
                                              setStockPickerRowId(null);
                                            }}
                                            className={`w-full text-left px-2.5 py-1.5 hover:bg-[#eef6ea] cursor-pointer flex items-center justify-between gap-2 ${
                                              inspectedBillItem.matchedMedicineId === m.id
                                                ? 'bg-[#e6f5ef] font-bold text-[#047857]'
                                                : 'text-black'
                                            }`}
                                          >
                                            <span className="truncate font-sans font-bold">
                                              {m.name} ({m.packSize} {m.packUnit})
                                            </span>
                                            <span className="text-[11px] text-slate-600 truncate max-w-[160px]">
                                              {m.salt}
                                            </span>
                                          </button>
                                        ))}
                                    </div>
                                  </div>
                                )}

                                {/* Header: Item Name + Current Stock + Quick Actions */}
                                <div className="flex items-center justify-between gap-2 border-b border-[#9db497] pb-1">
                                  <div className="flex items-baseline gap-1.5 min-w-0 flex-1">
                                    <span className="text-[12px] font-bold text-[#0b2e4e] shrink-0">Item :</span>
                                    <span className="text-[14px] font-extrabold text-black uppercase truncate">
                                      {inspectedBillItem.medicineName || 'Unnamed Medicine'}
                                    </span>
                                    <span className="text-[11.5px] font-bold text-[#1e3a8a] shrink-0">
                                      {inspectedBillItem.unitPerPack} {inspectedBillItem.packUnit}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <span
                                      className={`text-[11px] font-extrabold ${
                                        inspectedMatchedMed ? 'text-[#047857]' : 'text-amber-900'
                                      }`}
                                    >
                                      {inspectedMatchedMed
                                        ? `Stk: ${inspectedMedStock}S${inspectedMatchedMed.rack ? ` · ${inspectedMatchedMed.rack}` : ''}`
                                        : 'New Item'}
                                    </span>
                                    {isMissingOrPlaceholderSalt(
                                      inspectedBillItem.medicineName,
                                      inspectedBillItem.salt
                                    ) &&
                                      inspectedBillItem.medicineName.trim().length >= 2 && (
                                        <button
                                          type="button"
                                          disabled={saltLookupLoading}
                                          onClick={() => void runSaltLookupForRows([inspectedBillItem], false)}
                                          className="h-6 px-2 rounded-xs bg-[#1f3b36] hover:bg-[#294d50] text-white text-[10.5px] font-bold cursor-pointer disabled:opacity-50"
                                        >
                                          Find Salt
                                        </button>
                                      )}
                                  </div>
                                </div>

                                {/* Row 1: Stock Map Select + Quick Search */}
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="w-11 text-[11px] font-extrabold text-[#0b2e4e] shrink-0">
                                    Map :
                                  </span>
                                  <select
                                    value={inspectedBillItem.matchedMedicineId}
                                    onChange={(e) =>
                                      handleSelectStockMedicine(inspectedBillItem.rowId, e.target.value)
                                    }
                                    aria-label="Map focused row to stock medicine"
                                    className={`flex-1 min-w-0 h-7 px-1 rounded-none border-0 border-b text-[12px] font-bold bg-transparent focus:outline-none focus:bg-white/75 focus:border-b-2 transition-colors cursor-pointer ${
                                      inspectedBillItem.matchedMedicineId
                                        ? 'border-[#047857] text-[#047857]'
                                        : 'border-amber-600 text-amber-950'
                                    }`}
                                  >
                                    <option value="">+ Create New Medicine in Stock</option>
                                    {medicines.map((m) => (
                                      <option key={m.id} value={m.id}>
                                        {m.name} ({m.packSize} {m.packUnit})
                                      </option>
                                    ))}
                                  </select>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (stockPickerRowId === inspectedBillItem.rowId) {
                                        setStockPickerRowId(null);
                                      } else {
                                        setStockPickerRowId(inspectedBillItem.rowId);
                                        setStockPickerQuery(
                                          inspectedBillItem.medicineName.split(/\s+/)[0] || ''
                                        );
                                      }
                                    }}
                                    title="Search stock medicine or salt"
                                    className={`h-7 px-2 rounded-xs flex items-center gap-1 text-[11px] font-bold shrink-0 cursor-pointer transition-colors ${
                                      stockPickerRowId === inspectedBillItem.rowId
                                        ? 'bg-[#1f3b36] text-white'
                                        : 'bg-transparent text-[#0b2e4e] hover:bg-white/60'
                                    }`}
                                  >
                                    <span className="material-symbols-outlined text-[14px]">search</span>
                                    <span>Find</span>
                                  </button>
                                </div>

                                {/* Row 2: Salt / Composition (Upward Autocomplete) */}
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="w-11 text-[11px] font-extrabold text-[#047857] shrink-0">
                                    Salt :
                                  </span>
                                  <div className="flex-1 min-w-0">
                                    <SaltAutocompleteInput
                                      compact
                                      dropdownDirection="up"
                                      value={inspectedBillItem.salt}
                                      medicines={medicines}
                                      medicineNameHint={inspectedBillItem.medicineName}
                                      onChange={(val) =>
                                        updateItem(inspectedBillItem.rowId, {
                                          salt: val,
                                          metaEdited: true,
                                        })
                                      }
                                      placeholder={
                                        inspectedBillItem.medicineName.trim().length >= 3
                                          ? 'Type or pick salt / formula...'
                                          : 'Salt / composition'
                                      }
                                      ariaLabel={`Salt formula for ${inspectedBillItem.medicineName || 'focused row'}`}
                                      inputClassName={`w-full min-w-0 h-7 px-1 rounded-none border-0 border-b text-[12px] font-bold bg-transparent focus:outline-none focus:bg-white/75 focus:border-b-2 transition-colors ${
                                        isMissingOrPlaceholderSalt(
                                          inspectedBillItem.medicineName,
                                          inspectedBillItem.salt
                                        )
                                          ? 'border-amber-600 text-amber-950 placeholder:text-amber-700/75'
                                          : 'border-[#7d9978] text-[#0b2e4e] focus:border-[#1f3b36]'
                                      }`}
                                    />
                                  </div>
                                </div>

                                {/* Row 3: Mfg + Schedule + Loose (+L) + GST Mode */}
                                <div className="grid grid-cols-12 gap-2 items-center text-[11.5px]">
                                  <div className="col-span-5 flex items-center gap-1 min-w-0">
                                    <span className="text-[11px] font-extrabold text-[#0b2e4e] shrink-0">
                                      Mfg:
                                    </span>
                                    <input
                                      type="text"
                                      value={inspectedBillItem.manufacturer}
                                      onChange={(e) =>
                                        updateItem(inspectedBillItem.rowId, {
                                          manufacturer: e.target.value,
                                          metaEdited: true,
                                        })
                                      }
                                      placeholder="Company"
                                      aria-label="Manufacturer"
                                      className="flex-1 min-w-0 h-7 px-1 rounded-none border-0 border-b border-[#7d9978] bg-transparent font-semibold text-black hover:bg-white/40 focus:bg-white/80 focus:border-b-2 focus:border-[#1f3b36] focus:outline-none transition-colors"
                                    />
                                  </div>
                                  <div className="col-span-3 flex items-center gap-1 min-w-0">
                                    <span className="text-[10.5px] font-bold text-[#0b2e4e] shrink-0">
                                      Sch:
                                    </span>
                                    <select
                                      value={inspectedBillItem.schedule}
                                      onChange={(e) =>
                                        updateItem(inspectedBillItem.rowId, {
                                          schedule: e.target.value as ScheduleType,
                                          metaEdited: true,
                                        })
                                      }
                                      aria-label="Schedule"
                                      className="flex-1 min-w-0 h-7 px-0.5 rounded-none border-0 border-b border-[#7d9978] bg-transparent font-bold text-[#0b2e4e] hover:bg-white/40 focus:bg-white/80 focus:border-b-2 focus:border-[#1f3b36] focus:outline-none cursor-pointer"
                                    >
                                      <option value="OTC">OTC</option>
                                      <option value="H">Sch H</option>
                                      <option value="H1">H1</option>
                                      <option value="X">Sch X</option>
                                    </select>
                                  </div>
                                  <div className="col-span-2 flex items-center gap-1 min-w-0">
                                    <span className="text-[10.5px] font-bold text-[#0b2e4e] shrink-0">
                                      +L:
                                    </span>
                                    <input
                                      type="text"
                                      inputMode="numeric"
                                      value={inspectedBillItem.looseUnit}
                                      onChange={(e) => {
                                        const raw = e.target.value;
                                        if (raw === '' || /^\d*$/.test(raw)) {
                                          updateItem(inspectedBillItem.rowId, { looseUnit: raw });
                                        }
                                      }}
                                      placeholder="0"
                                      title="Loose units / tabs"
                                      className="w-full min-w-0 h-7 px-1 rounded-none border-0 border-b border-[#7d9978] bg-transparent text-right font-bold text-black hover:bg-white/40 focus:bg-[#1f3b36] focus:text-white focus:outline-none transition-colors"
                                    />
                                  </div>
                                  <div className="col-span-2">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateItem(inspectedBillItem.rowId, {
                                          gstMode:
                                            inspectedBillItem.gstMode === 'incl' ? 'excl' : 'incl',
                                        })
                                      }
                                      title="Toggle GST mode for this row"
                                      className={`w-full h-7 px-1 rounded-xs text-[10.5px] font-extrabold cursor-pointer whitespace-nowrap transition-colors ${
                                        inspectedBillItem.gstMode === 'incl'
                                          ? 'bg-[#047857] text-white'
                                          : 'bg-transparent text-[#0b2e4e] underline decoration-[#7d9978] hover:bg-white/50'
                                      }`}
                                    >
                                      {inspectedBillItem.gstMode === 'incl' ? 'Incl GST' : '+GST'}
                                    </button>
                                  </div>
                                </div>

                                {/* Row 4: Rate, Tax, Margin & Printed Row Match Strip */}
                                <div className="pt-1 border-t border-[#9db497] flex flex-wrap items-center justify-between gap-x-2.5 gap-y-0.5 text-[11px] text-[#0b2e4e] font-bold">
                                  <span>
                                    Taxable: <strong className="text-black">{formatINR(inspectedBillItem.taxableAmount)}</strong>
                                    {' · '}
                                    +GST: <strong className="text-[#1e3a8a]">{formatINR(inspectedBillItem.gstAmount)}</strong>
                                    {' · '}
                                    Net: <strong className="text-black">{formatINR(inspectedBillItem.netAmount)}</strong>
                                  </span>
                                  <span className="flex items-center gap-2 shrink-0">
                                    {marginPct !== 0 && (
                                      <span className={marginPct >= 15 ? 'text-[#047857]' : 'text-amber-900'}>
                                        Margin {marginPct}%
                                      </span>
                                    )}
                                    {typeof inspectedBillItem.printedNetAmount === 'number' &&
                                      inspectedBillItem.printedNetAmount > 0 && (
                                        <span
                                          className={
                                            inspectedMatchesAmt ? 'text-[#047857]' : 'text-red-700'
                                          }
                                        >
                                          {inspectedMatchesAmt
                                            ? '✓ Bill Match'
                                            : `Bill: ${formatINR(inspectedBillItem.printedNetAmount)}`}
                                        </span>
                                      )}
                                  </span>
                                </div>
                              </>
                            );
                          })() : (
                            <div className="text-[12.5px] text-[#0b2e4e] font-bold py-2">
                              Click or tab into any row to inspect &amp; edit Salt, Stock Map, Mfg,
                              Loose Qty, GST Mode &amp; Rates.
                            </div>
                          )}
                        </div>

                        {/* MIDDLE BOX (4 cols): GST Slab Breakdown + Extra Disc / Round Off / Printed Bill Cross-Check */}
                        <div className="lg:col-span-4 border-r border-[#7f9c7b] p-2.5 flex flex-col justify-between gap-1.5">
                          <div className="px-0.5">
                            <div className="grid grid-cols-7 text-[10px] font-extrabold text-[#0b2e4e] border-b border-[#7f9c7b] pb-0.5 uppercase">
                              <span>Class</span>
                              <span className="text-right">Sub</span>
                              <span className="text-right">Disc</span>
                              <span className="text-right">Tax</span>
                              <span className="text-right">SGST</span>
                              <span className="text-right">CGST</span>
                              <span className="text-right">GST</span>
                            </div>
                            <div className="divide-y divide-[#b8cbb4] text-[10.5px] font-bold">
                              {([5, 12, 18, 0] as const).map((slabRate) => {
                                const found = gstSlabs.find((g) => g.slab === slabRate);
                                return (
                                  <div
                                    key={`d-slab-${slabRate}`}
                                    className={`grid grid-cols-7 py-0.5 ${
                                      found ? 'text-black' : 'text-slate-500/70'
                                    }`}
                                  >
                                    <span className="text-[#0b2e4e]">{slabRate}%{found ? `(${found.count})` : ''}</span>
                                    <span className="text-right">{formatINR(found?.subTotal ?? 0, false)}</span>
                                    <span className="text-right">{formatINR(found?.disc ?? 0, false)}</span>
                                    <span className="text-right">{formatINR(found?.taxable ?? 0, false)}</span>
                                    <span className="text-right text-[#1e3a8a]">{formatINR(found?.sgst ?? 0, false)}</span>
                                    <span className="text-right text-[#1e3a8a]">{formatINR(found?.cgst ?? 0, false)}</span>
                                    <span className="text-right font-extrabold">{formatINR(found?.gstTotal ?? 0, false)}</span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>

                          <div className="grid grid-cols-3 gap-3 items-end text-[11px] pt-1 border-t border-[#9db497]">
                            <div>
                              <div className="flex items-center justify-between gap-1 mb-0.5">
                                <label className="font-bold text-[#0b2e4e]">Extra Disc ₹</label>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setBillDiscountMode((m) =>
                                      m === 'before-gst' ? 'after-gst' : 'before-gst'
                                    )
                                  }
                                  className="text-[10px] font-extrabold text-[#047857] underline cursor-pointer"
                                  title="Switch Extra Discount Before vs After GST"
                                >
                                  {billDiscountMode === 'before-gst' ? 'Pre' : 'Post'}
                                </button>
                              </div>
                              <input
                                type="text"
                                inputMode="decimal"
                                data-step2-nav="true"
                                value={billDiscountAmt}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
                                    setBillDiscountAmt(raw);
                                  }
                                }}
                                placeholder="0.00"
                                className="w-full h-7 px-1 rounded-none border-0 border-b border-[#7d9978] bg-transparent text-right font-extrabold text-[13px] text-[#047857] hover:bg-white/40 focus:bg-[#1f3b36] focus:text-white focus:outline-none transition-colors"
                              />
                            </div>

                            <div>
                              <label className="block font-bold text-[#0b2e4e] mb-0.5">
                                Round Off ± ₹
                              </label>
                              <input
                                type="text"
                                inputMode="text"
                                data-step2-nav="true"
                                value={roundOffAmt}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  if (raw === '' || raw === '-' || /^-?\d*\.?\d*$/.test(raw)) {
                                    setRoundOffAmt(raw);
                                  }
                                }}
                                placeholder="0.00"
                                className="w-full h-7 px-1 rounded-none border-0 border-b border-[#7d9978] bg-transparent text-right font-extrabold text-[13px] text-black hover:bg-white/40 focus:bg-[#1f3b36] focus:text-white focus:outline-none transition-colors"
                              />
                            </div>

                            <div>
                              <div className="flex items-center justify-between gap-1 mb-0.5">
                                <label className="font-bold text-[#0b2e4e]">Paper Bill ₹</label>
                                {printedBillNetNum > 0 && Math.abs(billMatchDiff) >= 0.01 && (
                                  <button
                                    type="button"
                                    onClick={handleMatchPrintedTotal}
                                    className="text-[10px] font-extrabold text-red-700 underline cursor-pointer"
                                  >
                                    Match
                                  </button>
                                )}
                              </div>
                              <input
                                type="text"
                                inputMode="decimal"
                                data-step2-nav="true"
                                value={printedBillNetAmt}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
                                    printedTotalEditedRef.current = true;
                                    setPrintedBillNetAmt(raw);
                                  }
                                }}
                                placeholder="Bill Total"
                                className="w-full h-7 px-1 rounded-none border-0 border-b border-[#7d9978] bg-transparent text-right font-extrabold text-[13px] text-[#1e3a8a] hover:bg-white/40 focus:bg-[#1f3b36] focus:text-white focus:outline-none transition-colors"
                              />
                            </div>
                          </div>
                        </div>

                        {/* RIGHT BOX (3 cols): Classic Marg Financial Totals */}
                        <div className="lg:col-span-3 p-2.5 flex flex-col justify-between gap-1 text-[13px]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-[#0b2e4e]">VALUE OF GOODS :</span>
                            <span className="font-extrabold text-black text-[15px]">{formatINR(rawItemsSubTotal)}</span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-[#0b2e4e]">DISCOUNT :</span>
                            <span className="font-extrabold text-[#047857] text-[15px]">
                              - {formatINR(round2(rawItemsDiscTotal + billDiscountNum))}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-[#0b2e4e]">
                              CGST + SGST{' '}
                              {items.some((i) => i.gstMode === 'incl') ? (
                                <span className="text-[10px] text-[#047857]">(Incl.)</span>
                              ) : (
                                ':'
                              )}
                            </span>
                            <span className="font-extrabold text-[#1e3a8a] text-[15px]">
                              {formatINR(totalGstAmount)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[12.5px] text-slate-700 font-bold">
                            <span>ROUND OFF :</span>
                            <span>
                              {roundOffNum >= 0 ? '+' : ''}
                              {formatINR(roundOffNum)}
                            </span>
                          </div>
                          <div className="pt-1.5 mt-0.5 border-t-2 border-[#587c82] flex items-center justify-between gap-2">
                            <span className="text-[15px] font-extrabold text-[#0b2e4e]">NET AMOUNT :</span>
                            <span className="text-[24px] font-extrabold text-black tracking-tight">
                              {formatINR(finalBillTotal)}
                            </span>
                          </div>
                          <div className="pt-1 border-t border-[#9db497] flex items-center justify-between gap-2 text-[11px]">
                            <span className="font-bold text-[#0b2e4e] uppercase">BILL PAYMENT :</span>
                            <div className="inline-flex border border-[#7d9978] bg-white rounded-xs overflow-hidden h-6">
                              <button
                                type="button"
                                onClick={() => setMarkBillSettled(false)}
                                className={`px-2 font-bold cursor-pointer whitespace-nowrap ${
                                  !markBillSettled
                                    ? 'bg-amber-600 text-white'
                                    : 'text-[#0b2e4e] hover:bg-[#eef6ea]'
                                }`}
                              >
                                Due
                              </button>
                              <button
                                type="button"
                                onClick={() => setMarkBillSettled(true)}
                                className={`px-2 font-bold cursor-pointer whitespace-nowrap ${
                                  markBillSettled
                                    ? 'bg-[#047857] text-white'
                                    : 'text-[#0b2e4e] hover:bg-[#eef6ea]'
                                }`}
                              >
                                Settled ✓
                              </button>
                            </div>
                          </div>
                        </div>
                      </section>
                    )}

                    {/* Mobile / Tablet Marg Bill Footer Mirror (< lg) */}
                    <div className={`${isMobileCompact ? 'grid' : 'grid lg:hidden'} grid-cols-1 gap-3 p-3 rounded-xl bg-surface-container-low border border-primary/30`}>
                      {/* Left: CLASS | SUB TOTAL | DISC. | TAXABLE | SGST | CGST | TOTAL */}
                      <div className="p-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/60 font-mono text-[10.5px] tabular-nums flex flex-col justify-between gap-2">
                        {/* Mobile GST Slab Cards */}
                        <div className={`${isMobileCompact ? 'flex' : 'md:hidden flex'} flex-col gap-1.5`}>
                          <div className="text-[10px] font-bold uppercase text-primary border-b border-outline-variant/50 pb-1">
                            GST Slab Summary
                          </div>
                          {([5, 12, 18, 0] as const).map((slabRate) => {
                            const found = gstSlabs.find((g) => g.slab === slabRate);
                            if (!found) return null;
                            return (
                              <div
                                key={`m-slab-${slabRate}`}
                                className="p-2 rounded bg-surface-container-low border border-outline-variant/40 flex flex-col gap-1"
                              >
                                <div className="flex items-center justify-between font-bold text-primary">
                                  <span>
                                    GST {slabRate}% ({found.count})
                                  </span>
                                  <span className="text-secondary">
                                    Tax: {formatINR(found.gstTotal)}
                                  </span>
                                </div>
                                <div className="grid grid-cols-3 gap-1 text-[10px] text-on-surface-variant">
                                  <span>Sub: {formatINR(found.subTotal, false)}</span>
                                  <span>Disc: {formatINR(found.disc, false)}</span>
                                  <span className="text-right font-semibold text-on-surface">
                                    Taxable: {formatINR(found.taxable, false)}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                          <div className="p-2 rounded bg-primary-fixed/30 flex items-center justify-between font-bold text-primary text-[11px]">
                            <span>TOTAL SLABS</span>
                            <span>
                              Taxable {formatINR(totalTaxable, false)} · GST {formatINR(totalGstAmount)}
                            </span>
                          </div>
                        </div>

                        {/* Tablet 7-Column Slab Grid (md..<lg) */}
                        <div className={`${isMobileCompact ? 'hidden' : 'hidden md:flex'} flex-col justify-between gap-2 overflow-x-auto`}>
                          <div>
                            <div className="grid grid-cols-7 text-[9.5px] font-bold text-primary border-b border-outline-variant/50 pb-1.5 min-w-[460px]">
                              <span>Class</span>
                              <span className="text-right">Sub Total</span>
                              <span className="text-right">Disc.</span>
                              <span className="text-right">Taxable</span>
                              <span className="text-right">SGST</span>
                              <span className="text-right">CGST</span>
                              <span className="text-right">Total GST</span>
                            </div>
                            <div className="divide-y divide-outline-variant/30 min-w-[460px]">
                              {([5, 12, 18, 0] as const).map((slabRate) => {
                                const found = gstSlabs.find((g) => g.slab === slabRate);
                                return (
                                  <div
                                    key={slabRate}
                                    className={`grid grid-cols-7 items-center py-1.5 ${
                                      found ? 'text-on-surface' : 'text-on-surface-variant/45'
                                    }`}
                                  >
                                    <span className="font-bold text-primary">
                                      GST {slabRate}%{found ? ` (${found.count})` : ''}
                                    </span>
                                    <span className="text-right">
                                      {formatINR(found?.subTotal ?? 0)}
                                    </span>
                                    <span className="text-right">
                                      {formatINR(found?.disc ?? 0)}
                                    </span>
                                    <span className="text-right font-semibold">
                                      {formatINR(found?.taxable ?? 0)}
                                    </span>
                                    <span className="text-right text-secondary">
                                      {formatINR(found?.sgst ?? 0)}
                                    </span>
                                    <span className="text-right text-secondary">
                                      {formatINR(found?.cgst ?? 0)}
                                    </span>
                                    <span className="text-right font-bold">
                                      {formatINR(found?.gstTotal ?? 0)}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>

                          <div className="grid grid-cols-7 items-center border-t-2 border-primary/35 pt-1.5 font-bold text-primary min-w-[460px]">
                            <span>TOTAL</span>
                            <span className="text-right">{formatINR(totalSubTotal)}</span>
                            <span className="text-right">{formatINR(totalSlabDisc)}</span>
                            <span className="text-right">{formatINR(totalTaxable)}</span>
                            <span className="text-right text-secondary">{formatINR(totalSgst)}</span>
                            <span className="text-right text-secondary">{formatINR(totalCgst)}</span>
                            <span className="text-right">{formatINR(totalGstAmount)}</span>
                          </div>
                        </div>
                      </div>

                      {/* Mobile/Tablet Invoice Totals Box */}
                      <div className="p-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/60 font-mono text-[11px] tabular-nums flex flex-col justify-between gap-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-on-surface-variant font-bold">
                            Sub Total (Items Amt):
                          </span>
                          <span className="font-bold text-primary">
                            {formatINR(rawItemsSubTotal)}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <span className="text-on-surface-variant font-bold">
                            Item Disc. (-):
                          </span>
                          <span className="font-bold text-secondary">
                            - {formatINR(rawItemsDiscTotal)}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <div className="flex flex-col">
                            <label className="text-on-surface-variant font-bold">
                              Extra Disc / CR-DR (₹):
                            </label>
                            <button
                              type="button"
                              onClick={() =>
                                setBillDiscountMode((m) =>
                                  m === 'before-gst' ? 'after-gst' : 'before-gst'
                                )
                              }
                              className="text-[9px] font-bold text-primary underline text-left cursor-pointer"
                            >
                              {billDiscountMode === 'before-gst'
                                ? 'Applied Before GST (Switch?)'
                                : 'Applied After GST (Switch?)'}
                            </button>
                          </div>
                          <div className="flex items-center gap-1">
                            <span className="text-on-surface-variant">- ₹</span>
                            <input
                              type="text"
                              inputMode="decimal"
                              data-step2-nav="true"
                              value={billDiscountAmt}
                              onChange={(e) => {
                                const raw = e.target.value;
                                if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
                                  setBillDiscountAmt(raw);
                                }
                              }}
                              placeholder="0.00"
                              className="w-28 md:w-24 h-9 md:h-7 px-2 rounded border border-secondary/60 bg-surface-container-low text-right font-bold text-[11.5px] text-secondary focus:outline-none focus:border-secondary"
                            />
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-outline-variant/40">
                          <span className="text-primary font-bold">Taxable Total:</span>
                          <span className="font-bold text-primary">{formatINR(totalTaxable)}</span>
                        </div>

                        <div className="flex flex-col gap-0.5 py-1 border-y border-outline-variant/40">
                          <div className="flex items-center justify-between gap-2 text-[10.5px]">
                            <span className="text-on-surface-variant">+ SGST:</span>
                            <span className="font-bold text-secondary">{formatINR(totalSgst)}</span>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[10.5px]">
                            <span className="text-on-surface-variant">+ CGST:</span>
                            <span className="font-bold text-secondary">{formatINR(totalCgst)}</span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-primary font-bold">Total GST (SGST + CGST):</span>
                            <span className="font-bold text-primary">
                              {formatINR(totalGstAmount)}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <span className="text-on-surface-variant font-bold">Net Total:</span>
                          <span className="font-bold text-primary">
                            {formatINR(itemsAfterBillDiscAndGst)}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <label className="text-on-surface-variant font-bold">
                            Round Off (± ₹):
                          </label>
                          <div className="flex items-center gap-1">
                            <span className="text-on-surface-variant">± ₹</span>
                            <input
                              type="text"
                              inputMode="text"
                              data-step2-nav="true"
                              value={roundOffAmt}
                              onChange={(e) => {
                                const raw = e.target.value;
                                if (raw === '' || raw === '-' || /^-?\d*\.?\d*$/.test(raw)) {
                                  setRoundOffAmt(raw);
                                }
                              }}
                              placeholder="0.00"
                              className="w-28 md:w-24 h-9 md:h-7 px-2 rounded border border-outline-variant bg-surface-container-low text-right font-bold text-[11.5px] text-primary focus:outline-none focus:border-primary"
                            />
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <label className="text-primary font-bold">Bill Printed Total:</label>
                          <div className="flex items-center gap-1">
                            <span className="text-on-surface-variant">₹</span>
                            <input
                              type="text"
                              inputMode="decimal"
                              data-step2-nav="true"
                              value={printedBillNetAmt}
                              onChange={(e) => {
                                const raw = e.target.value;
                                if (raw === '' || /^\d*\.?\d*$/.test(raw)) {
                                  printedTotalEditedRef.current = true;
                                  setPrintedBillNetAmt(raw);
                                }
                              }}
                              placeholder="From bill"
                              className="w-28 md:w-24 h-9 md:h-7 px-2 rounded border border-primary/40 bg-surface-container-low text-right font-bold text-[11.5px] text-primary focus:outline-none focus:border-primary"
                            />
                          </div>
                        </div>

                        <div className="flex flex-col gap-1 border-t-2 border-primary/40 pt-1.5">
                          <div className="flex items-center justify-between gap-2 text-[13px] font-bold">
                            <span className="text-primary">Party / Grand Total:</span>
                            <span className="text-secondary text-[16px]">
                              {formatINR(finalBillTotal)}
                            </span>
                          </div>
                          {printedBillNetNum > 0 && (
                            <div className="flex items-center justify-between gap-2 text-[10px]">
                              {Math.abs(billMatchDiff) < 0.01 ? (
                                <span className="font-bold text-secondary">
                                  ✓ Exact Match with Printed Bill Total
                                </span>
                              ) : (
                                <>
                                  <span className="font-bold text-error">
                                    Diff vs Bill: {billMatchDiff > 0 ? '+' : '-'}
                                    {formatINR(Math.abs(billMatchDiff))}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={handleMatchPrintedTotal}
                                    className="px-2 py-0.5 rounded bg-primary text-on-primary font-bold cursor-pointer hover:bg-primary-container"
                                  >
                                    Match Bill Amt
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                </div>
              ) : (
                <div className="p-6 rounded-xl bg-white border border-dashed border-outline-variant text-center flex flex-col items-center gap-2">
                  <span className="font-mono text-[12px] text-on-surface-variant">
                    No bill rows mapped yet. Add a manual row or go back to upload a bill photo/PDF.
                  </span>
                  <button
                    type="button"
                    onClick={handleAddManualRow}
                    className="px-4 py-2 rounded-lg bg-[#0b3b60] text-white font-mono text-[11px] font-bold cursor-pointer"
                  >
                    + Add First Item Row
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Full-Width Sticky Bottom Summary & Action Bar (Auto-hidden while mobile keyboard is open so mapping fields remain unobstructed) */}
        {!(isMobileCompact && isKeyboardOpen) && (
        <div
          className={
            step === 2 && !isMobileCompact
              ? 'px-4 py-2 border-t border-[#1b3638] bg-[#294d50] text-white flex flex-col lg:flex-row lg:items-center justify-between gap-2 shrink-0 w-full font-mono'
              : 'px-3 md:px-6 py-2.5 md:py-3 border-t border-[#BCC9C7] bg-white flex flex-col lg:flex-row lg:items-center justify-between gap-2 shrink-0 w-full'
          }
        >
          {step === 1 ? (
            <div className="max-w-5xl w-full mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="text-[12px] text-[#3D4948] tabular-nums">
                {loading ? (
                  <span className="text-[#006763] font-semibold inline-flex items-center gap-2">
                    <span className="w-3.5 h-3.5 border-2 border-[#006763] border-t-transparent rounded-full animate-spin" />
                    <span>{activeProgressText || 'Reading bill pages...'}</span>
                  </span>
                ) : uploadedFiles.length > 0 ? (
                  <span>
                    Pages: <strong className="text-[#171D1C]">{uploadedFiles.length}</strong> ·{' '}
                    Extracted Items:{' '}
                    <strong className="text-[#006763]">{items.length}</strong>
                  </span>
                ) : (
                  <span>
                    Step 1 of 2 · Upload bill photos/PDFs or switch to manual entry
                  </span>
                )}
              </div>
              {(() => {
                const pendingCount = uploadedFiles.filter(
                  (f) => f.status === 'queued' || f.status === 'error'
                ).length;
                if (pendingCount > 0) {
                  return (
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => void handleScanPendingPages()}
                      className="min-h-[42px] px-5 rounded-xl bg-[#006763] hover:bg-[#003734] text-white text-[13px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-45 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                    >
                      <span className="material-symbols-outlined text-[18px]">check_circle</span>
                      <span>
                        Scan &amp; Map ({pendingCount}{' '}
                        {pendingCount === 1 ? 'Page' : 'Pages'})
                      </span>
                    </button>
                  );
                }
                if (items.length > 0 || uploadedFiles.length > 0) {
                  return (
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => goToStep(2)}
                      className="min-h-[42px] px-5 rounded-xl bg-[#006763] hover:bg-[#003734] text-white text-[13px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-45 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                    >
                      <span>
                        {items.length > 0
                          ? `Next: Map Items (${items.length})`
                          : 'Next: Map Items'}
                      </span>
                      <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
                    </button>
                  );
                }
                return (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleAddManualRow}
                    className="min-h-[42px] px-5 rounded-xl border border-[#006763] bg-white hover:bg-[#E6F3F1] text-[#006763] text-[13px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-45 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                  >
                    <span>Enter Manually</span>
                    <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
                  </button>
                );
              })()}
            </div>
          ) : isMobileCompact ? (
            <>
              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-on-surface-variant tabular-nums">
                {items.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10.5px]">
                    <span>
                      Mapped: <strong className="text-[#0b3b60]">{formatINR(finalBillTotal)}</strong>
                    </span>
                    <span aria-hidden="true" className="text-outline-variant">|</span>
                    {printedBillNetNum === 0 || Math.abs(billMatchDiff) < 0.01 ? (
                      <span className="px-2 py-0.5 rounded bg-[#e6f5ef] text-[#006c49] font-bold">
                        Diff: ₹0.00
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-error-container text-on-error-container font-bold">
                        <span>
                          Diff: {billMatchDiff > 0 ? '+' : '-'}
                          {formatINR(Math.abs(billMatchDiff))}
                        </span>
                        <button
                          type="button"
                          onClick={handleMatchPrintedTotal}
                          className="underline cursor-pointer"
                        >
                          Match
                        </button>
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 shrink-0 flex-wrap">
                <button
                  type="button"
                  onClick={handleSaveDraft}
                  disabled={items.length === 0}
                  className="min-h-[42px] px-3.5 rounded-lg border border-outline-variant bg-white hover:bg-[#f7fafd] text-[#0b3b60] font-mono text-[11.5px] font-bold cursor-pointer disabled:opacity-45 whitespace-nowrap"
                >
                  Save Draft
                </button>
                {onTransferToPurchaseEntry && (
                  <button
                    type="button"
                    disabled={loading || selectedItems.length === 0}
                    onClick={handleSendToPurchaseSheet}
                    className="min-h-[42px] px-3.5 rounded-lg bg-[#294d50] hover:bg-[#1e3a3d] text-white font-mono text-[11.5px] font-bold flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer whitespace-nowrap shadow-xs"
                  >
                    <span className="material-symbols-outlined text-[17px]">table_view</span>
                    <span>To Sheet</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={loading || selectedItems.length === 0}
                  onClick={() => setMarkBillSettled((prev) => !prev)}
                  title="Mark this bill as Paid / Settled immediately on save"
                  className={`min-h-[42px] px-3 rounded-lg border font-mono text-[11.5px] font-bold flex items-center justify-center gap-1 disabled:opacity-40 cursor-pointer whitespace-nowrap transition-colors ${
                    markBillSettled
                      ? 'bg-[#059669] border-[#047857] text-white shadow-xs'
                      : 'bg-amber-50 border-amber-400 text-amber-900 hover:bg-amber-100'
                  }`}
                >
                  <span className="material-symbols-outlined text-[16px]">
                    {markBillSettled ? 'check_circle' : 'payments'}
                  </span>
                  <span>{markBillSettled ? 'Settled ✓' : 'Settle Paid'}</span>
                </button>
                <button
                  type="button"
                  disabled={loading || selectedItems.length === 0}
                  onClick={handleConfirmImport}
                  className="flex-1 sm:flex-initial min-h-[44px] px-4 rounded-lg bg-[#006c49] hover:bg-[#00573a] text-white font-mono text-[12px] font-bold flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer whitespace-nowrap shadow-xs"
                >
                  <span className="material-symbols-outlined text-[18px]">fact_check</span>
                  <span>Confirm &amp; Inward</span>
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 tabular-nums text-[12.5px]">
                <button
                  type="button"
                  onClick={() => {
                    gridSearchInputRef.current?.focus();
                    gridSearchInputRef.current?.select();
                  }}
                  className="h-9 px-3 rounded-xs bg-white/10 hover:bg-white/20 border border-white/25 text-white font-bold cursor-pointer whitespace-nowrap"
                >
                  F2 Search
                </button>
                <button
                  type="button"
                  onClick={handleAddManualRow}
                  className="h-9 px-3 rounded-xs bg-white/10 hover:bg-white/20 border border-white/25 text-white font-bold cursor-pointer whitespace-nowrap"
                >
                  F4 New Row
                </button>
                <button
                  type="button"
                  onClick={() => setShowPhotoRefInStep2((p) => !p)}
                  className="h-9 px-3 rounded-xs bg-white/10 hover:bg-white/20 border border-white/25 text-white font-bold cursor-pointer whitespace-nowrap"
                >
                  {showPhotoRefInStep2 ? 'Hide Photo' : 'Bill Photo'}
                </button>
                <button
                  type="button"
                  onClick={handleSaveDraft}
                  disabled={items.length === 0}
                  className="h-9 px-3 rounded-xs bg-white/10 hover:bg-white/20 border border-white/25 text-white font-bold cursor-pointer disabled:opacity-45 whitespace-nowrap"
                >
                  Save Draft
                </button>

                {items.length > 0 && (
                  <div className="hidden xl:flex items-center gap-2 ml-2 pl-3 border-l border-white/25 text-[12.5px]">
                    <span className="text-white/85">
                      Mapped: <strong className="text-white">{formatINR(finalBillTotal)}</strong>
                    </span>
                    {printedBillNetNum === 0 || Math.abs(billMatchDiff) < 0.01 ? (
                      <span className="px-2 py-0.5 rounded-xs bg-[#059669]/35 border border-[#34d399]/50 text-emerald-100 font-bold">
                        Diff: ₹0.00
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-xs bg-red-600/80 border border-red-300 text-white font-bold">
                        <span>
                          Diff: {billMatchDiff > 0 ? '+' : '-'}
                          {formatINR(Math.abs(billMatchDiff))}
                        </span>
                        <button
                          type="button"
                          onClick={handleMatchPrintedTotal}
                          className="underline cursor-pointer"
                        >
                          Match
                        </button>
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 shrink-0 flex-wrap">
                {onTransferToPurchaseEntry && (
                  <button
                    type="button"
                    disabled={loading || selectedItems.length === 0}
                    onClick={handleSendToPurchaseSheet}
                    className="h-9 px-3.5 rounded-xs bg-[#1f3b36] hover:bg-[#172c28] border border-white/30 text-white text-[12.5px] font-bold flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined text-[17px]">table_view</span>
                    <span>Load into Purchase Sheet →</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={loading || selectedItems.length === 0}
                  onClick={() => setMarkBillSettled((prev) => !prev)}
                  title="Mark this bill as already Paid / Settled when saving"
                  className={`h-10 px-3.5 rounded-xs border text-[12.5px] font-extrabold tracking-wide flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer whitespace-nowrap transition-colors ${
                    markBillSettled
                      ? 'bg-[#059669] hover:bg-[#047857] border-[#34d399] text-white shadow-xs'
                      : 'bg-[#1b3638] hover:bg-[#234548] border-amber-300/60 text-amber-200'
                  }`}
                >
                  <span className="material-symbols-outlined text-[17px]">
                    {markBillSettled ? 'check_circle' : 'payments'}
                  </span>
                  <span>{markBillSettled ? 'Settled (Paid) ✓' : 'Settle Bill'}</span>
                </button>
                <button
                  type="button"
                  disabled={loading || selectedItems.length === 0}
                  onClick={handleConfirmImport}
                  className="h-10 px-5 rounded-xs bg-[#6b141c] hover:bg-[#861b25] border border-white/50 text-white text-[13.5px] font-extrabold tracking-wide flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer whitespace-nowrap shadow-xs"
                >
                  <span className="material-symbols-outlined text-[18px]">fact_check</span>
                  <span>{markBillSettled ? 'SAVE, SETTLE & INWARD [F10]' : 'SAVE & INWARD [F10]'}</span>
                </button>
              </div>
            </>
          )}
        </div>
        )}

        <MobileBillCameraModal
          isOpen={showMobileCameraScanner}
          uploadedCount={uploadedFiles.length}
          onClose={() => setShowMobileCameraScanner(false)}
          onCaptureImage={handleMobileCameraCapture}
          onOpenUpload={() => fileInputRef.current?.click()}
          onOpenNativeCamera={() => cameraInputRef.current?.click()}
          onOpenPages={() => {
            if (uploadedFiles.length > 0 && step === 2) {
              setShowPhotoRefInStep2(true);
            } else if (uploadedFiles.length === 0) {
              fileInputRef.current?.click();
            }
          }}
        />

        {activeCropSession && activeCropSession.rawDataUrl && (
          <DocumentCropModal
            isOpen={true}
            mode={activeCropSession.mode}
            fileName={activeCropSession.fileName}
            pageNumber={activeCropSession.pageNumber}
            remainingInBatch={pendingCropQueue.length}
            totalQueuedPages={uploadedFiles.length}
            rawImageUrl={activeCropSession.rawDataUrl}
            initialWidth={activeCropSession.width}
            initialHeight={activeCropSession.height}
            initialQuad={activeCropSession.initialQuad}
            initialFilter={activeCropSession.initialFilter}
            onCancel={() => {
              if (activeCropSession.mode === 'new-capture' && pendingCropQueue.length > 0) {
                const [nextItem, ...rest] = pendingCropQueue;
                setPendingCropQueue(rest);
                setActiveCropSession({
                  mode: 'new-capture',
                  fileName: nextItem.fileName,
                  pageNumber: nextItem.pageNumber,
                  rawDataUrl: nextItem.rawDataUrl,
                  width: nextItem.width,
                  height: nextItem.height,
                });
              } else {
                setActiveCropSession(null);
                setPendingCropQueue([]);
              }
            }}
            onConfirm={handleCropConfirm}
          />
        )}
    </div>
  );
};
