import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Check, Loader2, Move, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { prepareAlbumImageForCrop } from '../utils/stageAlbumStorage';

interface StageImageCropModalProps {
  file: File;
  aspectRatio: number;
  queueIndex: number;
  queueTotal: number;
  isAr: boolean;
  onApply: (croppedDataUrl: string) => void;
  onSkip: () => void;
  onCancelAll: () => void;
}

export const StageImageCropModal: React.FC<StageImageCropModalProps> = ({
  file,
  aspectRatio,
  queueIndex,
  queueTotal,
  isAr,
  onApply,
  onSkip,
  onCancelAll,
}) => {
  const safeAspect = Number.isFinite(aspectRatio) && aspectRatio >= 1.1 && aspectRatio <= 4.2 ? aspectRatio : 2.65;

  const [imageSrc, setImageSrc] = useState<string>('');
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [frameSize, setFrameSize] = useState<{ width: number; height: number }>({ width: 340, height: 128 });
  const [zoom, setZoom] = useState<number>(1);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isPreparing, setIsPreparing] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  const frameRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  // Active pointers map for 1-finger pan and 2-finger pinch zoom
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const prevPinchDistRef = useRef<number | null>(null);
  const prevPanCenterRef = useRef<{ x: number; y: number } | null>(null);

  const stateRef = useRef({ zoom, offset, naturalSize, frameSize });
  stateRef.current = { zoom, offset, naturalSize, frameSize };

  // Convert any format (JPEG, PNG, WEBP, HEIC) or large photo via HTML5 Canvas to compressed JPEG (0.85, max 1280px)
  useEffect(() => {
    let cancelled = false;
    setIsPreparing(true);
    setLoadError(null);
    setImageSrc('');
    setNaturalSize(null);
    setZoom(1);
    setOffset({ x: 0, y: 0 });

    prepareAlbumImageForCrop(file, 1280, 0.85)
      .then((prepared) => {
        if (cancelled) return;
        setImageSrc(prepared.dataUrl);
        setNaturalSize({ width: prepared.width, height: prepared.height });
        setIsPreparing(false);
      })
      .catch(() => {
        if (cancelled) return;
        setLoadError(
          isAr
            ? 'تعذر قراءة هذه الصورة، يرجى تجربة صورة أخرى.'
            : 'Unable to load this photo. Please try another image.'
        );
        setIsPreparing(false);
      });

    return () => {
      cancelled = true;
    };
  }, [file, isAr]);

  // Measure the crop preview frame rectangle continuously so drag/zoom bounds stay exact
  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 10 && rect.height > 10) {
        setFrameSize({ width: rect.width, height: rect.height });
      }
    };

    updateSize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateSize) : null;
    ro?.observe(el);
    window.addEventListener('resize', updateSize);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', updateSize);
    };
  }, []);

  const computeCoverDimensions = useCallback(
    (
      nat: { width: number; height: number } | null,
      frm: { width: number; height: number },
      z: number
    ) => {
      if (!nat || nat.width <= 0 || nat.height <= 0) {
        return { dispW: frm.width, dispH: frm.height, maxOffsetX: 0, maxOffsetY: 0 };
      }
      const baseScale = Math.max(frm.width / nat.width, frm.height / nat.height);
      const dispW = nat.width * baseScale * z;
      const dispH = nat.height * baseScale * z;
      const maxOffsetX = Math.max(0, (dispW - frm.width) / 2);
      const maxOffsetY = Math.max(0, (dispH - frm.height) / 2);
      return { dispW, dispH, maxOffsetX, maxOffsetY };
    },
    []
  );

  const clampOffset = useCallback(
    (
      nextX: number,
      nextY: number,
      z: number,
      nat = stateRef.current.naturalSize,
      frm = stateRef.current.frameSize
    ) => {
      const { maxOffsetX, maxOffsetY } = computeCoverDimensions(nat, frm, z);
      return {
        x: Math.max(-maxOffsetX, Math.min(maxOffsetX, nextX)),
        y: Math.max(-maxOffsetY, Math.min(maxOffsetY, nextY)),
      };
    },
    [computeCoverDimensions]
  );

  const applyZoom = useCallback(
    (nextZoomRaw: number) => {
      const nextZoom = Math.max(0.4, Math.min(3.5, Number(nextZoomRaw.toFixed(3))));
      const curZoom = stateRef.current.zoom;
      const curOffset = stateRef.current.offset;
      const ratio = curZoom > 0 ? nextZoom / curZoom : 1;
      const clamped = clampOffset(curOffset.x * ratio, curOffset.y * ratio, nextZoom);
      setZoom(nextZoom);
      setOffset(clamped);
    },
    [clampOffset]
  );

  // Re-clamp offset if frame resizes
  useEffect(() => {
    setOffset((prev) => clampOffset(prev.x, prev.y, zoom, naturalSize, frameSize));
  }, [frameSize, naturalSize, zoom, clampOffset]);

  const getPointersCentroidAndDist = (map: Map<number, { x: number; y: number }>) => {
    const pts = Array.from(map.values());
    if (pts.length === 1) {
      return { cx: pts[0].x, cy: pts[0].y, dist: null };
    }
    if (pts.length >= 2) {
      const dx = pts[1].x - pts[0].x;
      const dy = pts[1].y - pts[0].y;
      return {
        cx: (pts[0].x + pts[1].x) / 2,
        cy: (pts[0].y + pts[1].y) / 2,
        dist: Math.hypot(dx, dy),
      };
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const info = getPointersCentroidAndDist(pointersRef.current);
    prevPanCenterRef.current = info ? { x: info.cx, y: info.cy } : null;
    prevPinchDistRef.current = info?.dist ?? null;
    setIsDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const info = getPointersCentroidAndDist(pointersRef.current);
    if (!info) return;

    const prevCenter = prevPanCenterRef.current;
    let nextZoom = stateRef.current.zoom;
    let nextX = stateRef.current.offset.x;
    let nextY = stateRef.current.offset.y;

    if (prevCenter) {
      nextX += info.cx - prevCenter.x;
      nextY += info.cy - prevCenter.y;
    }

    if (info.dist !== null && prevPinchDistRef.current !== null && prevPinchDistRef.current > 8) {
      const scaleFactor = info.dist / prevPinchDistRef.current;
      const candidateZoom = Math.max(0.4, Math.min(3.5, nextZoom * scaleFactor));
      const zoomRatio = candidateZoom / nextZoom;
      nextX *= zoomRatio;
      nextY *= zoomRatio;
      nextZoom = candidateZoom;
    }

    const clamped = clampOffset(nextX, nextY, nextZoom);
    setZoom(nextZoom);
    setOffset(clamped);

    prevPanCenterRef.current = { x: info.cx, y: info.cy };
    prevPinchDistRef.current = info.dist;
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    const info = getPointersCentroidAndDist(pointersRef.current);
    prevPanCenterRef.current = info ? { x: info.cx, y: info.cy } : null;
    prevPinchDistRef.current = info?.dist ?? null;
    if (pointersRef.current.size === 0) {
      setIsDragging(false);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.1 : -0.1;
    applyZoom(stateRef.current.zoom + delta);
  };

  const handleSaveCropped = () => {
    const imgEl = imgRef.current;
    if (!imgEl || !naturalSize || isSaving) return;
    setIsSaving(true);

    try {
      const outW = 1080;
      const outH = Math.max(120, Math.round(outW / safeAspect));
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        setIsSaving(false);
        return;
      }

      const { dispW, dispH } = computeCoverDimensions(naturalSize, frameSize, zoom);
      const clamped = clampOffset(offset.x, offset.y, zoom);

      const imgLeft = frameSize.width / 2 - dispW / 2 + clamped.x;
      const imgTop = frameSize.height / 2 - dispH / 2 + clamped.y;

      const scaleToOut = outW / frameSize.width;
      const drawX = imgLeft * scaleToOut;
      const drawY = imgTop * scaleToOut;
      const drawW = dispW * scaleToOut;
      const drawH = dispH * scaleToOut;

      ctx.fillStyle = '#050507';
      ctx.fillRect(0, 0, outW, outH);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      // Draw soft blurred ambient copy of the same photo behind so zoomed-out sides blend seamlessly
      const coverScale = Math.max(outW / naturalSize.width, outH / naturalSize.height) * 1.12;
      const bgW = naturalSize.width * coverScale;
      const bgH = naturalSize.height * coverScale;
      const bgX = (outW - bgW) / 2;
      const bgY = (outH - bgH) / 2;

      const blurCanvas = document.createElement('canvas');
      const blurW = 72;
      const blurH = Math.max(24, Math.round(blurW / (outW / outH)));
      blurCanvas.width = blurW;
      blurCanvas.height = blurH;
      const bCtx = blurCanvas.getContext('2d');
      if (bCtx) {
        bCtx.imageSmoothingEnabled = true;
        bCtx.imageSmoothingQuality = 'high';
        bCtx.drawImage(
          imgEl,
          bgX * (blurW / outW),
          bgY * (blurH / outH),
          bgW * (blurW / outW),
          bgH * (blurH / outH)
        );
      }

      ctx.save();
      if ('filter' in ctx) {
        ctx.filter = 'blur(18px) brightness(0.78)';
      }
      if (bCtx) {
        ctx.drawImage(blurCanvas, -16, -16, outW + 32, outH + 32);
      } else {
        ctx.drawImage(imgEl, bgX, bgY, bgW, bgH);
      }
      ctx.restore();

      ctx.fillStyle = 'rgba(5, 5, 7, 0.18)';
      ctx.fillRect(0, 0, outW, outH);

      // Draw foreground cropped/positioned image cleanly over blurred background
      ctx.save();
      if (drawW < outW - 2 || drawH < outH - 2) {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
        ctx.shadowBlur = 22;
      }
      ctx.drawImage(imgEl, drawX, drawY, drawW, drawH);
      ctx.restore();

      const resultDataUrl = canvas.toDataURL('image/jpeg', 0.85);
      onApply(resultDataUrl);
    } finally {
      setIsSaving(false);
    }
  };

  const { dispW, dispH } = computeCoverDimensions(naturalSize, frameSize, zoom);
  const clamped = clampOffset(offset.x, offset.y, zoom);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={isAr ? 'ضبط وقص الصورة' : 'Adjust & Crop Photo'}
    >
      <div className="oled-metal-panel rounded-2xl p-3.5 sm:p-5 max-w-lg w-full max-h-[94dvh] overflow-y-auto shadow-[0_24px_60px_rgba(0,0,0,0.96)] border border-[#F5D061]/30 space-y-3 text-xs">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
          <div className="flex items-center gap-2 min-w-0">
            <Move className="w-4 h-4 text-[#F5D061] shrink-0" />
            <h3 className="font-bold text-[#F5D061] text-sm sm:text-base truncate">
              {isAr ? 'ضبط وقص الصورة' : 'Adjust & Crop Photo'}
            </h3>
            {queueTotal > 1 && (
              <span className="text-[11px] font-mono font-bold text-[#BAE6FD] shrink-0">
                {queueIndex + 1}/{queueTotal}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onCancelAll}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-neutral-400 hover:text-white hover:bg-white/5 transition-colors"
            aria-label={isAr ? 'إغلاق' : 'Close'}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Instruction */}
        <p className="text-[11px] text-neutral-300 text-center leading-snug">
          {isAr
            ? 'اسحب الصورة بإصبعك لتحديد الجزء الظاهر واستخدم شريط التكبير لضبط الإطار بدقة'
            : 'Drag the photo to reposition and zoom to fit the album frame'}
        </p>

        {/* Exact Album Aspect Ratio Crop Viewport */}
        <div className="flex justify-center">
          <div
            ref={frameRef}
            dir="ltr"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerEnd}
            onPointerCancel={handlePointerEnd}
            onWheel={handleWheel}
            style={{
              width: `min(100%, calc(42dvh * ${safeAspect.toFixed(4)}))`,
              aspectRatio: `${safeAspect.toFixed(4)} / 1`,
            }}
            className="relative overflow-hidden rounded-[14px] bg-[#050507] border-2 border-[#F5D061]/80 shadow-[0_0_24px_rgba(245,208,97,0.22),inset_0_0_16px_rgba(0,0,0,0.85)] touch-none select-none cursor-grab active:cursor-grabbing"
          >
            {isPreparing && (
              <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-1.5 bg-[#050507]/90 text-[#F5D061] px-3 text-center">
                <Loader2 className="w-5 h-5 animate-spin" />
                <span className="text-[11px] font-bold">
                  {isAr ? 'جاري تجهيز وضغط الصورة...' : 'Preparing photo...'}
                </span>
              </div>
            )}
            {!isPreparing && loadError && (
              <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#050507]/95 text-rose-300 px-4 text-center text-[11px] font-bold">
                {loadError}
              </div>
            )}
            {imageSrc && (
              <img
                src={imageSrc}
                alt=""
                aria-hidden="true"
                draggable={false}
                className="absolute inset-0 w-full h-full object-cover scale-110 blur-xl brightness-75 pointer-events-none select-none"
              />
            )}
            {imageSrc && (
              <img
                ref={imgRef}
                src={imageSrc}
                alt={isAr ? 'معاينة قص الصورة' : 'Photo crop preview'}
                draggable={false}
                onLoad={(e) => {
                  const el = e.currentTarget;
                  if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                    setNaturalSize({ width: el.naturalWidth, height: el.naturalHeight });
                  }
                }}
                style={{
                  width: `${dispW}px`,
                  height: `${dispH}px`,
                  maxWidth: 'none',
                  maxHeight: 'none',
                  left: '50%',
                  top: '50%',
                  transform: `translate(calc(-50% + ${clamped.x}px), calc(-50% + ${clamped.y}px))`,
                }}
                className="absolute z-10 pointer-events-none select-none shadow-[0_0_24px_rgba(0,0,0,0.6)]"
              />
            )}

            {/* Subtle Alignment Guides */}
            <div
              className={`pointer-events-none absolute inset-0 z-20 transition-opacity duration-150 ${
                isDragging ? 'opacity-90' : 'opacity-40'
              }`}
            >
              <div className="absolute inset-y-0 left-1/3 w-px bg-white/25" />
              <div className="absolute inset-y-0 left-2/3 w-px bg-white/25" />
              <div className="absolute inset-x-0 top-1/3 h-px bg-white/25" />
              <div className="absolute inset-x-0 top-2/3 h-px bg-white/25" />
            </div>
          </div>
        </div>

        {/* Zoom Slider + Reset Controls */}
        <div
          dir="ltr"
          className="flex items-center gap-2 bg-[#050507] border border-white/10 rounded-xl px-2.5 py-1.5"
        >
          <button
            type="button"
            onClick={() => applyZoom(zoom - 0.15)}
            disabled={zoom <= 0.4}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg bg-[#0D0E14] hover:bg-[#161822] disabled:opacity-40 text-[#BAE6FD] active-press"
            title={isAr ? 'تصغير' : 'Zoom Out'}
          >
            <ZoomOut className="w-4 h-4" />
          </button>

          <input
            type="range"
            min={0.4}
            max={3.5}
            step={0.02}
            value={zoom}
            onChange={(e) => applyZoom(Number(e.target.value))}
            aria-label={isAr ? 'تكبير وتصغير الصورة' : 'Zoom photo'}
            className="flex-1 h-2 accent-[#F5D061] cursor-pointer"
          />

          <button
            type="button"
            onClick={() => applyZoom(zoom + 0.15)}
            disabled={zoom >= 3.5}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg bg-[#0D0E14] hover:bg-[#161822] disabled:opacity-40 text-[#BAE6FD] active-press"
            title={isAr ? 'تكبير' : 'Zoom In'}
          >
            <ZoomIn className="w-4 h-4" />
          </button>

          <span className="text-[11px] font-mono font-bold tabular-nums text-[#F5D061] w-10 text-center shrink-0">
            {zoom.toFixed(1)}x
          </span>

          <button
            type="button"
            onClick={() => {
              setZoom(1);
              setOffset({ x: 0, y: 0 });
            }}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg bg-[#0D0E14] hover:bg-[#161822] text-neutral-300 hover:text-white active-press"
            title={isAr ? 'إعادة التمركز' : 'Reset Position'}
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        </div>

        {/* Bottom Action Buttons (Thumb Zone >= 44px) */}
        <div className="flex items-center justify-between gap-2 pt-1">
          <button
            type="button"
            onClick={onSkip}
            className="min-h-[44px] px-4 py-2 text-xs font-bold text-neutral-300 hover:text-white bg-[#0D0E14] hover:bg-[#161822] border border-white/10 rounded-xl transition-colors"
          >
            {queueTotal > 1 ? (isAr ? 'تخطي' : 'Skip') : isAr ? 'إلغاء' : 'Cancel'}
          </button>

          <button
            type="button"
            disabled={isPreparing || Boolean(loadError) || !naturalSize || isSaving}
            onClick={handleSaveCropped}
            className="flex-1 min-h-[44px] px-4 py-2 text-xs sm:text-sm font-black text-[#050507] bg-[#F5D061] hover:bg-[#FDE08D] disabled:opacity-50 rounded-xl flex items-center justify-center gap-1.5 shadow-[0_0_20px_rgba(245,208,97,0.3)] active-press transition-all"
          >
            <Check className="w-4 h-4" />
            <span>{isAr ? 'حفظ / اعتماد الصورة' : 'Save / Apply'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
