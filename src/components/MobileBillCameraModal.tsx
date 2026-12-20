import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  FULL_IMAGE_QUAD,
  Point2D,
  QuadPoints,
  detectPaperBoundaryFromCanvas,
  polygonAreaNormalized,
} from '../utils/documentScanner';
import { useScreenWakeLock } from '../hooks/useScreenWakeLock';

export interface MobileCameraCapturePayload {
  dataUrl: string;
  width: number;
  height: number;
  fileName: string;
  detectedQuad?: QuadPoints;
  detectedConfident?: boolean;
  /** True when full-screen auto-scan should go straight into AI extraction & Mapping grid */
  autoProcess?: boolean;
}

interface MobileBillCameraModalProps {
  isOpen: boolean;
  uploadedCount: number;
  onClose: () => void;
  onCaptureImage: (payload: MobileCameraCapturePayload) => void;
  onOpenUpload: () => void;
  onOpenNativeCamera: () => void;
  onOpenPages: () => void;
}

const AUTO_LOCK_MS = 950;
const DETECT_INTERVAL_MS = 180;
const STEADY_DRIFT_LIMIT = 0.04;
const EMA_ALPHA = 0.38;

function lerpPoint(prev: Point2D, next: Point2D, alpha: number): Point2D {
  return {
    x: prev.x + (next.x - prev.x) * alpha,
    y: prev.y + (next.y - prev.y) * alpha,
  };
}

function quadAvgDrift(a: QuadPoints, b: QuadPoints): number {
  let sum = 0;
  for (let i = 0; i < 4; i++) {
    sum += Math.hypot(a[i].x - b[i].x, a[i].y - b[i].y);
  }
  return sum * 0.25;
}

/**
 * Projects a normalized video-frame coordinate (0..1) into full-screen
 * container pixels for a `<video className="w-full h-full object-cover" />`.
 */
function projectVideoPointToViewport(
  pt: Point2D,
  videoW: number,
  videoH: number,
  viewW: number,
  viewH: number
): Point2D {
  if (videoW <= 0 || videoH <= 0 || viewW <= 0 || viewH <= 0) {
    return { x: pt.x * viewW, y: pt.y * viewH };
  }
  const scale = Math.max(viewW / videoW, viewH / videoH);
  const drawW = videoW * scale;
  const drawH = videoH * scale;
  const offsetX = (viewW - drawW) * 0.5;
  const offsetY = (viewH - drawH) * 0.5;
  return {
    x: pt.x * drawW + offsetX,
    y: pt.y * drawH + offsetY,
  };
}

export const MobileBillCameraModal: React.FC<MobileBillCameraModalProps> = ({
  isOpen,
  uploadedCount,
  onClose,
  onCaptureImage,
  onOpenUpload,
  onOpenNativeCamera,
  onOpenPages,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const sampleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const captureTimeoutRef = useRef<number | null>(null);

  const smoothQuadRef = useRef<QuadPoints | null>(null);
  const lastStableQuadRef = useRef<QuadPoints | null>(null);
  const steadySinceRef = useRef<number | null>(null);
  const autoCaptureTriggeredRef = useRef(false);
  const captureFrameRef = useRef<(forceManualCrop?: boolean) => void>(() => {});

  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchOn, setTorchOn] = useState(false);
  const [torchNotice, setTorchNotice] = useState<string | null>(null);
  const [autoMode, setAutoMode] = useState(true);
  const [capturing, setCapturing] = useState(false);
  const [flashVisible, setFlashVisible] = useState(false);

  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [detectedQuad, setDetectedQuad] = useState<QuadPoints | null>(null);
  const [detectedConfident, setDetectedConfident] = useState(false);
  const [lockProgress, setLockProgress] = useState(0); // 0..1

  // Keep phone screen awake while scanning a bill
  useScreenWakeLock(isOpen);

  const stopStream = useCallback(() => {
    if (captureTimeoutRef.current !== null) {
      window.clearTimeout(captureTimeoutRef.current);
      captureTimeoutRef.current = null;
    }
    const stream = streamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore track stop error
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
    setTorchOn(false);
  }, []);

  // Track full-screen viewport size for accurate SVG overlay projection
  useEffect(() => {
    if (!isOpen) return;
    const measure = () => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      setViewportSize({ w: rect.width, h: rect.height });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [isOpen]);

  // Open rear full-resolution camera stream
  useEffect(() => {
    if (!isOpen) {
      stopStream();
      smoothQuadRef.current = null;
      lastStableQuadRef.current = null;
      steadySinceRef.current = null;
      autoCaptureTriggeredRef.current = false;
      setCameraError(null);
      setTorchNotice(null);
      setDetectedQuad(null);
      setDetectedConfident(false);
      setLockProgress(0);
      setCapturing(false);
      setFlashVisible(false);
      return;
    }

    let cancelled = false;
    smoothQuadRef.current = null;
    lastStableQuadRef.current = null;
    steadySinceRef.current = null;
    autoCaptureTriggeredRef.current = false;
    setCameraError(null);
    setCameraReady(false);
    setDetectedQuad(null);
    setDetectedConfident(false);
    setLockProgress(0);
    setCapturing(false);
    setFlashVisible(false);

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setCameraError(
        'Live camera preview is unavailable in this browser. Tap below to open phone camera or upload a photo.'
      );
      return () => {
        cancelled = true;
      };
    }

    navigator.mediaDevices
      .getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {
            // Autoplay fallback handled by onCanPlay/onPlaying
          });
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setCameraError(
            'Camera permission was denied. Allow camera access or use Phone Camera / Upload below.'
          );
        } else {
          setCameraError(
            'Could not access rear camera directly. Tap Phone Camera or Upload Bill below.'
          );
        }
      });

    return () => {
      cancelled = true;
      stopStream();
    };
  }, [isOpen, stopStream]);

  const handleCaptureFrame = useCallback(
    (forceManualCrop = false) => {
      if (capturing || autoCaptureTriggeredRef.current) return;

      const video = videoRef.current;
      if (!cameraReady || !video || video.videoWidth <= 0 || video.videoHeight <= 0) {
        onClose();
        onOpenNativeCamera();
        return;
      }

      autoCaptureTriggeredRef.current = true;
      setCapturing(true);
      setFlashVisible(true);
      window.setTimeout(() => setFlashVisible(false), 140);

      try {
        navigator.vibrate?.(35);
      } catch {
        // ignore vibration unsupported
      }

      const maxDim = 1920;
      let width = video.videoWidth;
      let height = video.videoHeight;
      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.max(1, Math.round((height * maxDim) / width));
          width = maxDim;
        } else {
          width = Math.max(1, Math.round((width * maxDim) / height));
          height = maxDim;
        }
      }

      const canvas = captureCanvasRef.current ?? document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        autoCaptureTriggeredRef.current = false;
        setCapturing(false);
        onClose();
        onOpenNativeCamera();
        return;
      }

      ctx.drawImage(video, 0, 0, width, height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.92);

      // Run a fresh high-accuracy pass on the captured frame so corners match exact capture
      const sampleCanvas = sampleCanvasRef.current ?? document.createElement('canvas');
      const sScale = Math.min(1, 240 / Math.max(width, height));
      sampleCanvas.width = Math.max(48, Math.round(width * sScale));
      sampleCanvas.height = Math.max(48, Math.round(height * sScale));
      const sCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });
      let finalQuad: QuadPoints = FULL_IMAGE_QUAD;
      let finalConfident = false;
      if (sCtx) {
        sCtx.drawImage(canvas, 0, 0, sampleCanvas.width, sampleCanvas.height);
        const fresh = detectPaperBoundaryFromCanvas(sampleCanvas);
        if (fresh.confident && polygonAreaNormalized(fresh.quad) >= 0.2) {
          finalQuad = fresh.quad;
          finalConfident = true;
        }
      }

      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(11, 19);
      const fileName = `Bill-Scan-${stamp}.jpg`;

      captureTimeoutRef.current = window.setTimeout(() => {
        stopStream();
        onCaptureImage({
          dataUrl,
          width,
          height,
          fileName,
          detectedQuad: finalQuad,
          detectedConfident: finalConfident,
          autoProcess: !forceManualCrop,
        });
      }, 150);
    },
    [cameraReady, capturing, onCaptureImage, onClose, onOpenNativeCamera, stopStream]
  );

  useEffect(() => {
    captureFrameRef.current = handleCaptureFrame;
  }, [handleCaptureFrame]);

  // Real-time full-frame bill edge detection + steady-hold auto-capture straight into mapping
  useEffect(() => {
    if (!isOpen || !cameraReady || capturing) return;

    const timer = window.setInterval(() => {
      if (autoCaptureTriggeredRef.current) return;
      const video = videoRef.current;
      const canvas = sampleCanvasRef.current;
      if (!video || !canvas || video.videoWidth <= 0 || video.videoHeight <= 0) return;

      const sampleW = 190;
      const sampleH = Math.max(106, Math.round((video.videoHeight / video.videoWidth) * sampleW));
      if (canvas.width !== sampleW || canvas.height !== sampleH) {
        canvas.width = sampleW;
        canvas.height = sampleH;
      }
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      try {
        ctx.drawImage(video, 0, 0, sampleW, sampleH);
        const det = detectPaperBoundaryFromCanvas(canvas);
        const area = polygonAreaNormalized(det.quad);
        const isGoodBill = det.confident && area >= 0.22;

        if (isGoodBill) {
          const prevSmooth = smoothQuadRef.current;
          const nextSmooth: QuadPoints = prevSmooth
            ? [
                lerpPoint(prevSmooth[0], det.quad[0], EMA_ALPHA),
                lerpPoint(prevSmooth[1], det.quad[1], EMA_ALPHA),
                lerpPoint(prevSmooth[2], det.quad[2], EMA_ALPHA),
                lerpPoint(prevSmooth[3], det.quad[3], EMA_ALPHA),
              ]
            : det.quad;
          smoothQuadRef.current = nextSmooth;
          setDetectedQuad(nextSmooth);
          setDetectedConfident(true);

          if (autoMode) {
            const refQuad = lastStableQuadRef.current;
            const now = performance.now();
            if (!refQuad || quadAvgDrift(refQuad, det.quad) > STEADY_DRIFT_LIMIT) {
              lastStableQuadRef.current = det.quad;
              steadySinceRef.current = now;
              setLockProgress(0.08);
            } else {
              const elapsed = now - (steadySinceRef.current ?? now);
              const pct = Math.min(1, elapsed / AUTO_LOCK_MS);
              setLockProgress(pct);
              if (elapsed >= AUTO_LOCK_MS) {
                captureFrameRef.current(false);
              }
            }
          } else {
            steadySinceRef.current = null;
            setLockProgress(0);
          }
        } else {
          smoothQuadRef.current = null;
          lastStableQuadRef.current = null;
          steadySinceRef.current = null;
          setDetectedQuad(null);
          setDetectedConfident(false);
          setLockProgress(0);
        }
      } catch {
        // Ignore transient frame read error
      }
    }, DETECT_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [isOpen, cameraReady, capturing, autoMode]);

  const toggleTorch = async () => {
    const stream = streamRef.current;
    const track = stream?.getVideoTracks()?.[0];
    if (!track || typeof track.applyConstraints !== 'function') {
      setTorchNotice('Flash unavailable on this device.');
      window.setTimeout(() => setTorchNotice(null), 2000);
      return;
    }

    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
      setTorchNotice(null);
    } catch {
      setTorchNotice('Flash not supported on this lens.');
      window.setTimeout(() => setTorchNotice(null), 2000);
    }
  };

  if (!isOpen) return null;

  const videoW = videoRef.current?.videoWidth || 0;
  const videoH = videoRef.current?.videoHeight || 0;
  const screenQuad =
    detectedQuad && viewportSize.w > 0 && viewportSize.h > 0
      ? ([
          projectVideoPointToViewport(detectedQuad[0], videoW, videoH, viewportSize.w, viewportSize.h),
          projectVideoPointToViewport(detectedQuad[1], videoW, videoH, viewportSize.w, viewportSize.h),
          projectVideoPointToViewport(detectedQuad[2], videoW, videoH, viewportSize.w, viewportSize.h),
          projectVideoPointToViewport(detectedQuad[3], videoW, videoH, viewportSize.w, viewportSize.h),
        ] as QuadPoints)
      : null;

  const polyPointsStr = screenQuad
    ? screenQuad.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
    : '';
  const dimMaskPath =
    screenQuad && viewportSize.w > 0 && viewportSize.h > 0
      ? `M 0 0 H ${viewportSize.w} V ${viewportSize.h} H 0 Z M ${screenQuad[0].x.toFixed(1)} ${screenQuad[0].y.toFixed(1)} L ${screenQuad[1].x.toFixed(1)} ${screenQuad[1].y.toFixed(1)} L ${screenQuad[2].x.toFixed(1)} ${screenQuad[2].y.toFixed(1)} L ${screenQuad[3].x.toFixed(1)} ${screenQuad[3].y.toFixed(1)} Z`
      : '';

  const ringRadius = 33;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - lockProgress);

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      aria-label="Full-Screen Purchase Bill Camera"
      className="fixed inset-0 z-[75] w-screen h-[100dvh] bg-black overflow-hidden select-none"
    >
      {/* True Edge-to-Edge Full-Screen Live Camera Feed */}
      {!cameraError && (
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          onLoadedMetadata={() => {
            if (videoRef.current && videoRef.current.videoWidth > 0) {
              setCameraReady(true);
              if (containerRef.current) {
                const r = containerRef.current.getBoundingClientRect();
                setViewportSize({ w: r.width, h: r.height });
              }
            }
          }}
          onCanPlay={() => setCameraReady(true)}
          onPlaying={() => setCameraReady(true)}
          onClick={() => handleCaptureFrame(false)}
          className="absolute inset-0 w-full h-full object-cover cursor-pointer"
        />
      )}

      {/* Live Detected Full-Bill Boundary Overlay */}
      {cameraReady && screenQuad && !cameraError && (
        <svg
          aria-hidden="true"
          viewBox={`0 0 ${viewportSize.w} ${viewportSize.h}`}
          className="absolute inset-0 w-full h-full pointer-events-none z-10"
        >
          <path d={dimMaskPath} fill="rgba(0,0,0,0.28)" fillRule="evenodd" />
          <polygon
            points={polyPointsStr}
            fill={lockProgress > 0.1 ? 'rgba(16,185,129,0.12)' : 'rgba(56,189,248,0.08)'}
            stroke={lockProgress > 0.1 ? '#10B981' : '#38BDF8'}
            strokeWidth={lockProgress > 0.1 ? 3.5 : 2.5}
            strokeLinejoin="round"
          />
          {screenQuad.map((p, i) => (
            <circle
              key={i}
              cx={p.x}
              cy={p.y}
              r={7}
              fill={lockProgress > 0.1 ? '#10B981' : '#38BDF8'}
              stroke="#ffffff"
              strokeWidth={2}
            />
          ))}
        </svg>
      )}

      {/* Subtle Shutter Flash */}
      {flashVisible && (
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-white/75 pointer-events-none z-40 transition-opacity duration-150"
        />
      )}

      {/* Floating Translucent Top Controls (Zero Thick Header Bar!) */}
      <div className="absolute top-0 inset-x-0 z-20 px-3.5 pt-[max(14px,env(safe-area-inset-top))] pb-6 bg-gradient-to-b from-black/60 via-black/20 to-transparent flex items-center justify-between gap-2 pointer-events-none">
        <button
          type="button"
          onClick={() => {
            stopStream();
            onClose();
          }}
          aria-label="Back to Bill Upload"
          className="pointer-events-auto w-10 h-10 rounded-full bg-black/45 backdrop-blur-md border border-white/20 text-white flex items-center justify-center active:scale-95 cursor-pointer shrink-0"
        >
          <span className="material-symbols-outlined text-[21px]">arrow_back</span>
        </button>

        {/* Minimal Floating Live Detection Status */}
        <div
          className={`pointer-events-none px-3 py-1.5 rounded-full backdrop-blur-md border text-[11.5px] font-semibold flex items-center gap-1.5 shadow-sm max-w-[58%] truncate ${
            capturing
              ? 'bg-[#059669]/90 border-emerald-300/60 text-white'
              : detectedConfident && autoMode
              ? 'bg-[#059669]/85 border-emerald-300/50 text-white'
              : detectedConfident
              ? 'bg-[#0284C7]/85 border-sky-300/50 text-white'
              : 'bg-black/45 border-white/20 text-white/95'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              capturing || detectedConfident ? 'bg-emerald-200 animate-pulse' : 'bg-white/70'
            }`}
          />
          <span className="truncate">
            {capturing
              ? 'Captured → Mapping...'
              : cameraError
              ? 'Camera Unavailable'
              : !cameraReady
              ? 'Starting camera...'
              : detectedConfident && autoMode
              ? 'Bill detected — hold steady'
              : detectedConfident
              ? 'Bill detected — tap shutter'
              : 'Show full bill in camera'}
          </span>
        </div>

        <div className="pointer-events-auto flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setAutoMode((prev) => !prev)}
            aria-pressed={autoMode}
            title="Auto-capture & send straight to mapping"
            className={`h-10 px-3 rounded-full backdrop-blur-md border text-[11.5px] font-bold cursor-pointer transition-colors ${
              autoMode
                ? 'bg-[#059669]/90 border-emerald-300/60 text-white'
                : 'bg-black/45 border-white/25 text-white/85'
            }`}
          >
            {autoMode ? 'Auto ON' : 'Manual'}
          </button>

          <button
            type="button"
            onClick={() => void toggleTorch()}
            aria-label="Toggle flash"
            aria-pressed={torchOn}
            className={`w-10 h-10 rounded-full backdrop-blur-md border flex items-center justify-center cursor-pointer transition-colors ${
              torchOn
                ? 'bg-[#FEF3C7] border-amber-300 text-[#78350F]'
                : 'bg-black/45 border-white/20 text-white'
            }`}
          >
            <span className="material-symbols-outlined text-[20px]">
              {torchOn ? 'flashlight_on' : 'flashlight_off'}
            </span>
          </button>
        </div>
      </div>

      {torchNotice && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-30 px-3 py-1 rounded-full bg-black/75 text-[#FEF3C7] text-[11px] whitespace-nowrap">
          {torchNotice}
        </div>
      )}

      {/* Center Fallback / Loading State */}
      {cameraError ? (
        <div className="absolute inset-0 z-20 flex items-center justify-center p-5 bg-black/80">
          <div className="w-full max-w-[330px] rounded-2xl bg-white text-[#171D1C] p-5 shadow-2xl flex flex-col items-center text-center gap-3">
            <span className="material-symbols-outlined text-[36px] text-[#006763]">
              photo_camera
            </span>
            <p className="text-[13px] text-[#3D4948] leading-snug">{cameraError}</p>
            <div className="flex flex-wrap items-center justify-center gap-2 w-full">
              <button
                type="button"
                onClick={() => {
                  stopStream();
                  onClose();
                  onOpenNativeCamera();
                }}
                className="flex-1 min-h-[44px] px-3 rounded-xl bg-[#006763] text-white text-[12.5px] font-semibold cursor-pointer whitespace-nowrap"
              >
                Phone Camera
              </button>
              <button
                type="button"
                onClick={() => {
                  stopStream();
                  onClose();
                  onOpenUpload();
                }}
                className="flex-1 min-h-[44px] px-3 rounded-xl border border-[#BCC9C7] bg-[#F0F5F3] text-[#171D1C] text-[12.5px] font-semibold cursor-pointer whitespace-nowrap"
              >
                Upload Photo/PDF
              </button>
            </div>
          </div>
        </div>
      ) : !cameraReady ? (
        <div className="absolute inset-0 z-10 flex items-center justify-center pointer-events-none">
          <div className="px-4 py-2.5 rounded-full bg-black/60 backdrop-blur-md border border-white/15 flex items-center gap-2 text-white text-[12.5px]">
            <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
            <span>Opening full-screen camera...</span>
          </div>
        </div>
      ) : null}

      {/* Floating Translucent Bottom Shutter & Quick Controls (Zero Thick Footer Bar!) */}
      <div className="absolute bottom-0 inset-x-0 z-20 px-5 pt-10 pb-[max(22px,env(safe-area-inset-bottom))] bg-gradient-to-t from-black/75 via-black/30 to-transparent flex flex-col items-center gap-3 pointer-events-none">
        <div className="pointer-events-auto w-full max-w-xs flex items-center justify-between">
          <button
            type="button"
            aria-label="Upload bill PDF or photo"
            onClick={() => {
              stopStream();
              onClose();
              onOpenUpload();
            }}
            className="w-12 h-12 rounded-full bg-black/50 backdrop-blur-md border border-white/25 text-white flex items-center justify-center active:scale-95 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[22px]">upload_file</span>
          </button>

          {/* Capture Shutter with Live Auto-Scan Countdown Ring */}
          <button
            type="button"
            disabled={capturing}
            onClick={() => handleCaptureFrame(false)}
            aria-label="Capture bill and map automatically"
            className="relative w-[78px] h-[78px] rounded-full flex items-center justify-center active:scale-95 transition-transform cursor-pointer disabled:opacity-70"
          >
            <svg
              aria-hidden="true"
              className="absolute inset-0 w-full h-full -rotate-90"
              viewBox="0 0 78 78"
            >
              <circle
                cx="39"
                cy="39"
                r={ringRadius}
                fill="none"
                stroke="rgba(255,255,255,0.85)"
                strokeWidth="4"
              />
              {lockProgress > 0 && (
                <circle
                  cx="39"
                  cy="39"
                  r={ringRadius}
                  fill="none"
                  stroke="#10B981"
                  strokeWidth="5"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringOffset}
                />
              )}
            </svg>
            <span
              className={`w-[58px] h-[58px] rounded-full flex items-center justify-center shadow-lg transition-colors ${
                capturing || lockProgress > 0.1
                  ? 'bg-[#10B981] text-white'
                  : 'bg-white text-[#0b2e4e]'
              }`}
            >
              <span className="material-symbols-outlined text-[26px]">
                {capturing ? 'check' : 'document_scanner'}
              </span>
            </span>
          </button>

          {uploadedCount > 0 ? (
            <button
              type="button"
              aria-label="View scanned pages"
              onClick={() => {
                stopStream();
                onClose();
                onOpenPages();
              }}
              className="relative w-12 h-12 rounded-full bg-black/50 backdrop-blur-md border border-white/25 text-white flex items-center justify-center active:scale-95 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[22px]">collections</span>
              <span className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1 rounded-full bg-[#10B981] text-white font-mono text-[10px] font-bold flex items-center justify-center border border-black tabular-nums">
                {uploadedCount}
              </span>
            </button>
          ) : (
            <button
              type="button"
              aria-label="Capture and crop manually"
              disabled={capturing}
              onClick={() => handleCaptureFrame(true)}
              title="Capture & adjust crop manually"
              className="w-12 h-12 rounded-full bg-black/50 backdrop-blur-md border border-white/25 text-white flex items-center justify-center active:scale-95 cursor-pointer disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-[22px]">crop</span>
            </button>
          )}
        </div>

        <p className="text-[11.5px] text-white/90 text-center drop-shadow-sm">
          {autoMode
            ? 'Bill poora dikhte hi camera khud capture karke Mapping khol dega'
            : 'Shutter dabayein — seedha Mapping mein khulega'}
        </p>
      </div>

      <canvas ref={sampleCanvasRef} className="hidden" />
      <canvas ref={captureCanvasRef} className="hidden" />
    </div>
  );
};
