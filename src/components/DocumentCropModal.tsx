import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CroppedDocumentResult,
  detectPaperBoundary,
  FULL_IMAGE_QUAD,
  Point2D,
  QuadPoints,
  rotateImageUrl90,
  ScanFilterMode,
  warpAndEnhanceDocument,
} from '../utils/documentScanner';

export interface DocumentCropConfirmPayload {
  cropped: CroppedDocumentResult;
  rawDataUrl: string;
  quad: QuadPoints;
  filterMode: ScanFilterMode;
  action: 'save-and-more' | 'done-and-map';
}

interface DocumentCropModalProps {
  isOpen: boolean;
  mode: 'new-capture' | 'recrop';
  fileName: string;
  pageNumber: number;
  remainingInBatch?: number;
  totalQueuedPages?: number;
  rawImageUrl: string;
  initialWidth: number;
  initialHeight: number;
  initialQuad?: QuadPoints;
  initialFilter?: ScanFilterMode;
  onCancel: () => void;
  onConfirm: (payload: DocumentCropConfirmPayload) => Promise<void> | void;
}

type DragTarget =
  | { kind: 'corner'; index: 0 | 1 | 2 | 3 }
  | { kind: 'edge'; edgeIndex: 0 | 1 | 2 | 3; startClient: Point2D; startQuad: QuadPoints };

function clampCoord(val: number): number {
  return Math.max(0.005, Math.min(0.995, val));
}

export const DocumentCropModal: React.FC<DocumentCropModalProps> = ({
  isOpen,
  mode,
  fileName,
  pageNumber,
  remainingInBatch = 0,
  totalQueuedPages = 0,
  rawImageUrl,
  initialWidth,
  initialHeight,
  initialQuad,
  initialFilter = 'auto-scan',
  onCancel,
  onConfirm,
}) => {
  const [workingUrl, setWorkingUrl] = useState(rawImageUrl);
  const [imgW, setImgW] = useState(Math.max(100, initialWidth));
  const [imgH, setImgH] = useState(Math.max(100, initialHeight));
  const [quad, setQuad] = useState<QuadPoints>(initialQuad ?? FULL_IMAGE_QUAD);
  const [filterMode, setFilterMode] = useState<ScanFilterMode>(initialFilter);
  const [detecting, setDetecting] = useState(false);
  const [autoDetected, setAutoDetected] = useState(false);
  const [applyingAction, setApplyingAction] = useState<'save-and-more' | 'done-and-map' | null>(null);
  const [cropError, setCropError] = useState<string | null>(null);

  const svgRef = useRef<SVGSVGElement>(null);
  const dragTargetRef = useRef<DragTarget | null>(null);
  const [activeCornerIdx, setActiveCornerIdx] = useState<number | null>(null);

  const runAutoDetect = useCallback(async (url: string) => {
    setDetecting(true);
    setCropError(null);
    try {
      const res = await detectPaperBoundary(url);
      setQuad(res.quad);
      setAutoDetected(res.confident);
    } catch {
      setQuad(FULL_IMAGE_QUAD);
      setAutoDetected(false);
    } finally {
      setDetecting(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen || !rawImageUrl) {
      setWorkingUrl('');
      return;
    }
    setWorkingUrl(rawImageUrl);
    setImgW(Math.max(100, initialWidth));
    setImgH(Math.max(100, initialHeight));
    setFilterMode(initialFilter);
    setApplyingAction(null);
    setCropError(null);
    setActiveCornerIdx(null);

    if (initialQuad) {
      setQuad(initialQuad);
      setAutoDetected(true);
    } else {
      setQuad(FULL_IMAGE_QUAD);
      void runAutoDetect(rawImageUrl);
    }
  }, [isOpen, rawImageUrl, initialWidth, initialHeight, initialQuad, initialFilter, runAutoDetect]);

  const displayUrl = (workingUrl || rawImageUrl).trim();

  const clientToNormalized = useCallback((clientX: number, clientY: number): Point2D => {
    const svg = svgRef.current;
    if (!svg) return { x: 0.5, y: 0.5 };
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { x: 0.5, y: 0.5 };
    return {
      x: clampCoord((clientX - rect.left) / rect.width),
      y: clampCoord((clientY - rect.top) / rect.height),
    };
  }, []);

  const handlePointerDownCorner = (
    index: 0 | 1 | 2 | 3,
    e: React.PointerEvent<SVGCircleElement>
  ) => {
    e.preventDefault();
    e.stopPropagation();
    svgRef.current?.setPointerCapture(e.pointerId);
    dragTargetRef.current = { kind: 'corner', index };
    setActiveCornerIdx(index);
  };

  const handlePointerDownEdge = (
    edgeIndex: 0 | 1 | 2 | 3,
    e: React.PointerEvent<SVGLineElement>
  ) => {
    e.preventDefault();
    e.stopPropagation();
    svgRef.current?.setPointerCapture(e.pointerId);
    dragTargetRef.current = {
      kind: 'edge',
      edgeIndex,
      startClient: clientToNormalized(e.clientX, e.clientY),
      startQuad: [...quad] as QuadPoints,
    };
    setActiveCornerIdx(edgeIndex);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragTargetRef.current;
    if (!drag) return;
    e.preventDefault();
    const cur = clientToNormalized(e.clientX, e.clientY);

    if (drag.kind === 'corner') {
      setQuad((prev) => {
        const next = [...prev] as QuadPoints;
        next[drag.index] = cur;
        return next;
      });
    } else {
      const dx = cur.x - drag.startClient.x;
      const dy = cur.y - drag.startClient.y;
      const aIdx = drag.edgeIndex;
      const bIdx = ((drag.edgeIndex + 1) % 4) as 0 | 1 | 2 | 3;
      const next = [...drag.startQuad] as QuadPoints;
      next[aIdx] = {
        x: clampCoord(drag.startQuad[aIdx].x + dx),
        y: clampCoord(drag.startQuad[aIdx].y + dy),
      };
      next[bIdx] = {
        x: clampCoord(drag.startQuad[bIdx].x + dx),
        y: clampCoord(drag.startQuad[bIdx].y + dy),
      };
      setQuad(next);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragTargetRef.current) return;
    dragTargetRef.current = null;
    setActiveCornerIdx(null);
    try {
      if (svgRef.current?.hasPointerCapture(e.pointerId)) {
        svgRef.current.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore release failure
    }
  };

  const handleRotate = async (clockwise: boolean) => {
    if (applyingAction || detecting || !displayUrl) return;
    setDetecting(true);
    setCropError(null);
    try {
      const rotated = await rotateImageUrl90(displayUrl, clockwise);
      setWorkingUrl(rotated.dataUrl);
      setImgW(rotated.width);
      setImgH(rotated.height);
      const res = await detectPaperBoundary(rotated.dataUrl);
      setQuad(res.quad);
      setAutoDetected(res.confident);
    } catch {
      setCropError('Could not rotate photo.');
    } finally {
      setDetecting(false);
    }
  };

  const handleCommit = async (action: 'save-and-more' | 'done-and-map') => {
    if (applyingAction || detecting || !displayUrl) return;
    setApplyingAction(action);
    setCropError(null);
    try {
      const cropped = await warpAndEnhanceDocument(displayUrl, quad, filterMode);
      await onConfirm({
        cropped,
        rawDataUrl: displayUrl,
        quad,
        filterMode,
        action,
      });
    } catch (err) {
      setCropError(
        err instanceof Error ? err.message : 'Failed to crop bill image. Try Full Page.'
      );
      setApplyingAction(null);
    }
  };

  if (!isOpen || !displayUrl) return null;

  const pxCorners = quad.map((p) => ({
    x: p.x * imgW,
    y: p.y * imgH,
  }));
  const polyPoints = pxCorners.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const maskPath = `M 0 0 H ${imgW} V ${imgH} H 0 Z M ${pxCorners[0].x.toFixed(1)} ${pxCorners[0].y.toFixed(1)} L ${pxCorners[1].x.toFixed(1)} ${pxCorners[1].y.toFixed(1)} L ${pxCorners[2].x.toFixed(1)} ${pxCorners[2].y.toFixed(1)} L ${pxCorners[3].x.toFixed(1)} ${pxCorners[3].y.toFixed(1)} Z`;

  // Grid thirds along quad sides
  const lerp = (a: Point2D, b: Point2D, t: number): Point2D => ({
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  });
  const gridLines = [1 / 3, 2 / 3].flatMap((t) => {
    const top = lerp(pxCorners[0], pxCorners[1], t);
    const bot = lerp(pxCorners[3], pxCorners[2], t);
    const left = lerp(pxCorners[0], pxCorners[3], t);
    const right = lerp(pxCorners[1], pxCorners[2], t);
    return [
      { x1: top.x, y1: top.y, x2: bot.x, y2: bot.y },
      { x1: left.x, y1: left.y, x2: right.x, y2: right.y },
    ];
  });

  const baseUnit = Math.max(imgW, imgH);
  const handleVisR = Math.max(10, baseUnit * 0.017);
  const handleHitR = Math.max(24, baseUnit * 0.048);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Paper Boundary Scanner and Crop"
      className="fixed inset-0 z-[70] flex flex-col bg-[#081a2b]/95 text-white"
    >
      {/* Top Bar */}
      <div className="px-3 sm:px-5 py-2.5 bg-[#0b2742] border-b border-white/10 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            disabled={Boolean(applyingAction)}
            onClick={onCancel}
            className="h-9 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-white font-mono text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45 shrink-0"
          >
            <span className="material-symbols-outlined text-[16px]">close</span>
            <span>Cancel</span>
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[14px] font-bold truncate">
                Paper Scanner · Page {pageNumber}
              </span>
              {remainingInBatch > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-sky-500/25 text-sky-200 font-mono text-[10px] font-bold">
                  +{remainingInBatch} more selected
                </span>
              )}
              <span
                className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold ${
                  detecting
                    ? 'bg-amber-400/20 text-amber-200'
                    : autoDetected
                    ? 'bg-emerald-500/25 text-emerald-200'
                    : 'bg-white/15 text-slate-200'
                }`}
              >
                {detecting
                  ? 'Detecting paper edges...'
                  : autoDetected
                  ? 'Paper boundary detected'
                  : 'Drag 4 corners onto paper'}
              </span>
            </div>
            <div className="font-mono text-[10px] text-slate-300 truncate">{fileName}</div>
          </div>
        </div>

        {/* Quick Crop Adjustments */}
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={detecting || Boolean(applyingAction)}
            onClick={() => void runAutoDetect(displayUrl)}
            className="h-9 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-white font-mono text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
          >
            <span className="material-symbols-outlined text-[16px]">document_scanner</span>
            <span>Auto Edge</span>
          </button>
          <button
            type="button"
            disabled={detecting || Boolean(applyingAction)}
            onClick={() => {
              setQuad(FULL_IMAGE_QUAD);
              setAutoDetected(false);
            }}
            className="h-9 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-white font-mono text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
          >
            <span className="material-symbols-outlined text-[16px]">crop_free</span>
            <span>Full</span>
          </button>
          <button
            type="button"
            disabled={detecting || Boolean(applyingAction)}
            onClick={() => void handleRotate(false)}
            title="Rotate Left 90°"
            className="h-9 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-white font-mono text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
          >
            <span className="material-symbols-outlined text-[16px]">rotate_90_degrees_ccw</span>
            <span>Left</span>
          </button>
          <button
            type="button"
            disabled={detecting || Boolean(applyingAction)}
            onClick={() => void handleRotate(true)}
            title="Rotate Right 90°"
            className="h-9 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-white font-mono text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
          >
            <span className="material-symbols-outlined text-[16px]">rotate_90_degrees_cw</span>
            <span>Rotate</span>
          </button>
        </div>
      </div>

      {/* Main Interactive Paper Cropper Stage */}
      <div className="flex-1 min-h-0 flex items-center justify-center p-3 sm:p-5 overflow-hidden select-none">
        <div className="relative inline-flex items-center justify-center max-w-full max-h-full">
          <img
            src={displayUrl}
            alt="Bill paper boundary crop preview"
            draggable={false}
            className="block max-w-full max-h-[55vh] sm:max-h-[62vh] w-auto h-auto rounded-lg shadow-2xl pointer-events-none select-none"
          />

          <svg
            ref={svgRef}
            viewBox={`0 0 ${imgW} ${imgH}`}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className="absolute inset-0 w-full h-full touch-none select-none"
          >
            {/* Dim outside area using evenodd mask */}
            <path d={maskPath} fill="rgba(4, 15, 28, 0.62)" fillRule="evenodd" />

            {/* Alignment 3x3 grid inside paper */}
            {gridLines.map((gl, idx) => (
              <line
                key={idx}
                x1={gl.x1}
                y1={gl.y1}
                x2={gl.x2}
                y2={gl.y2}
                stroke="rgba(16, 185, 129, 0.45)"
                strokeWidth="1"
                strokeDasharray="4 4"
                vectorEffect="non-scaling-stroke"
              />
            ))}

            {/* Detected paper border outline */}
            <polygon
              points={polyPoints}
              fill="transparent"
              stroke="#10b981"
              strokeWidth="2.5"
              vectorEffect="non-scaling-stroke"
            />

            {/* Draggable Edges */}
            {([0, 1, 2, 3] as const).map((edgeIdx) => {
              const p1 = pxCorners[edgeIdx];
              const p2 = pxCorners[(edgeIdx + 1) % 4];
              return (
                <line
                  key={`edge-${edgeIdx}`}
                  x1={p1.x}
                  y1={p1.y}
                  x2={p2.x}
                  y2={p2.y}
                  stroke="transparent"
                  strokeWidth="22"
                  vectorEffect="non-scaling-stroke"
                  onPointerDown={(e) => handlePointerDownEdge(edgeIdx, e)}
                  className="cursor-grab active:cursor-grabbing"
                />
              );
            })}

            {/* 4 Corner Handles */}
            {pxCorners.map((pt, idx) => {
              const isActive = activeCornerIdx === idx;
              const cornerIdx = idx as 0 | 1 | 2 | 3;
              return (
                <g key={`corner-${idx}`}>
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={handleVisR}
                    fill={isActive ? '#34d399' : '#10b981'}
                    stroke="#ffffff"
                    strokeWidth="2.5"
                    vectorEffect="non-scaling-stroke"
                  />
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={handleHitR}
                    fill="transparent"
                    onPointerDown={(e) => handlePointerDownCorner(cornerIdx, e)}
                    className="cursor-move"
                  />
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {/* Filter Bar + Primary Multi-Page / Tick Actions */}
      <div className="px-3 sm:px-5 py-3 bg-[#0b2742] border-t border-white/10 flex flex-col gap-2.5 shrink-0">
        {cropError && (
          <div className="px-3 py-1.5 rounded-lg bg-red-500/20 border border-red-400/50 text-red-200 font-mono text-[11px]">
            {cropError}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Scan Enhancement Mode */}
          <div className="inline-flex items-center p-0.5 rounded-lg bg-white/10 border border-white/15">
            {(
              [
                { id: 'auto-scan', label: 'Enhanced Scan' },
                { id: 'bw-crisp', label: 'B&W Crisp' },
                { id: 'original', label: 'Original' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={Boolean(applyingAction)}
                onClick={() => setFilterMode(opt.id)}
                className={`h-8 px-2.5 rounded-md font-mono text-[11px] font-bold cursor-pointer transition-colors ${
                  filterMode === opt.id
                    ? 'bg-emerald-500 text-white shadow-xs'
                    : 'text-slate-200 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <span className="hidden md:inline font-mono text-[10.5px] text-slate-300">
            Sirf paper ke corners par circle drag karein — bahar ka background crop ho jayega
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          {mode === 'recrop' ? (
            <button
              type="button"
              disabled={Boolean(applyingAction) || detecting}
              onClick={() => void handleCommit('save-and-more')}
              className="h-11 px-5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white font-mono text-[12.5px] font-bold inline-flex items-center gap-1.5 shadow-lg cursor-pointer disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-[18px]">check</span>
              <span>
                {applyingAction ? 'Cropping...' : 'Apply Paper Crop'}
              </span>
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={Boolean(applyingAction) || detecting}
                onClick={() => void handleCommit('save-and-more')}
                className="h-11 px-4 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white font-mono text-[12px] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <span className="material-symbols-outlined text-[18px]">add_a_photo</span>
                <span>
                  {applyingAction === 'save-and-more'
                    ? 'Saving Page...'
                    : remainingInBatch > 0
                    ? `Save & Crop Next (${remainingInBatch} left)`
                    : 'Save Page (+ Add 2nd Photo)'}
                </span>
              </button>

              <button
                type="button"
                disabled={Boolean(applyingAction) || detecting}
                onClick={() => void handleCommit('done-and-map')}
                className="h-11 px-5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white font-mono text-[12.5px] font-bold inline-flex items-center gap-1.5 shadow-lg cursor-pointer disabled:opacity-50"
              >
                <span className="material-symbols-outlined text-[19px]">check_circle</span>
                <span>
                  {applyingAction === 'done-and-map'
                    ? 'Cropping & Scanning...'
                    : totalQueuedPages > 0
                    ? `Done (${totalQueuedPages + 1} Pages) · Map Now`
                    : 'Done (✓) · Scan & Map Now'}
                </span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
