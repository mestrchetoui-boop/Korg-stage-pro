import React, { useEffect, useRef, useState } from 'react';
import { GripHorizontal, Minus, Plus, RotateCcw, X, Lock } from 'lucide-react';
import { NoteName, NoteTuning } from '../types';
import { NOTE_NAMES, NOTE_ARABIC_NAMES } from '../data/korgPresets';
import { audioEngine } from '../services/audioEngine';
import {
  SmartModelId,
  loadSavedSmartModelId,
  sendSmartScaleTuning,
} from '../services/protocolRouter';
import { canUseProFeature } from '../services/licenseService';
import {
  applyNoteCentsUpdate,
  formatCentsBadge,
  getEffectiveNoteCents,
  isNoteDetuned,
} from '../utils/scaleTuning';

interface FloatingScaleWindowProps {
  isOpen: boolean;
  onClose: () => void;
  tunings: Record<NoteName, NoteTuning>;
  setTunings: React.Dispatch<React.SetStateAction<Record<NoteName, NoteTuning>>>;
  smartModelId: SmartModelId;
  isPro: boolean;
  onRequirePro: (featureLabel?: string) => void;
  lang: 'ar' | 'en';
}

const POS_STORAGE_KEY = 'korg_floating_scale_pos_v1';
const SIZE_STORAGE_KEY = 'korg_floating_scale_size_v1';
const MINIMIZED_STORAGE_KEY = 'korg_floating_scale_minimized_v1';
const DRAG_THRESHOLD_PX = 4;

const MIN_WIDTH = 210;
const MIN_HEIGHT = 96;
const MAX_WIDTH_CAP = 720;
const MAX_HEIGHT_CAP = 380;
const HEADER_HEIGHT = 34;

const WHITE_KEYS: NoteName[] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const BLACK_KEYS: Array<{ note: NoteName; boundary: number }> = [
  { note: 'C#', boundary: 1 },
  { note: 'D#', boundary: 2 },
  { note: 'F#', boundary: 4 },
  { note: 'G#', boundary: 5 },
  { note: 'A#', boundary: 6 },
];

function computeDefaultSize(): { width: number; height: number } {
  if (typeof window === 'undefined') return { width: 352, height: 162 };
  const width = Math.min(368, Math.max(296, window.innerWidth - 16));
  const height = Math.min(168, Math.max(MIN_HEIGHT, window.innerHeight - 80));
  return { width, height };
}

function clampSize(width: number, height: number): { width: number; height: number } {
  if (typeof window === 'undefined') {
    return {
      width: Math.max(MIN_WIDTH, Math.min(MAX_WIDTH_CAP, Math.round(width))),
      height: Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT_CAP, Math.round(height))),
    };
  }
  const maxW = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH_CAP, window.innerWidth - 8));
  const maxH = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT_CAP, window.innerHeight - 8));
  return {
    width: Math.round(Math.max(MIN_WIDTH, Math.min(maxW, width))),
    height: Math.round(Math.max(MIN_HEIGHT, Math.min(maxH, height))),
  };
}

function clampPosition(
  x: number,
  y: number,
  boxWidth: number,
  boxHeight: number
): { x: number; y: number } {
  if (typeof window === 'undefined') return { x, y };
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const minX = 4;
  const maxX = Math.max(minX, vw - Math.min(boxWidth, vw) - 4);
  const minY = 4;
  const maxY = Math.max(minY, vh - Math.min(boxHeight, vh) - 4);
  return {
    x: Math.round(Math.max(minX, Math.min(maxX, x))),
    y: Math.round(Math.max(minY, Math.min(maxY, y))),
  };
}

function loadInitialSize(): { width: number; height: number } {
  try {
    const raw = localStorage.getItem(SIZE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { width?: number; height?: number };
      if (typeof parsed.width === 'number' && typeof parsed.height === 'number') {
        return clampSize(parsed.width, parsed.height);
      }
    }
  } catch {}
  return computeDefaultSize();
}

function loadInitialPosition(size: { width: number; height: number }): { x: number; y: number } {
  try {
    const raw = localStorage.getItem(POS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { x?: number; y?: number };
      if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
        return clampPosition(parsed.x, parsed.y, size.width, size.height);
      }
    }
  } catch {}
  if (typeof window === 'undefined') return { x: 16, y: 56 };
  return clampPosition(
    Math.round((window.innerWidth - size.width) / 2),
    52,
    size.width,
    size.height
  );
}

export const FloatingScaleWindow: React.FC<FloatingScaleWindowProps> = ({
  isOpen,
  onClose,
  tunings,
  setTunings,
  smartModelId,
  isPro,
  onRequirePro,
  lang,
}) => {
  const isAr = lang === 'ar';
  const canManualTashreeq = canUseProFeature('manual_tashreeq', isPro);

  const [size, setSize] = useState<{ width: number; height: number }>(() => loadInitialSize());
  const [isMinimized, setIsMinimized] = useState<boolean>(() => {
    try {
      return localStorage.getItem(MINIMIZED_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [pos, setPos] = useState<{ x: number; y: number }>(() =>
    loadInitialPosition(loadInitialSize())
  );
  const [flashStatus, setFlashStatus] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const posRef = useRef(pos);
  posRef.current = pos;
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const flashTimerRef = useRef<number | null>(null);
  const suppressClickRef = useRef<boolean>(false);

  const dragStateRef = useRef<{
    pointerId: number;
    startPosX: number;
    startPosY: number;
    startClientX: number;
    startClientY: number;
    active: boolean;
    lastX: number;
    lastY: number;
  } | null>(null);

  const resizeStateRef = useRef<{
    pointerId: number;
    edge: string;
    startClientX: number;
    startClientY: number;
    startWidth: number;
    startHeight: number;
    startPosX: number;
    startPosY: number;
    lastWidth: number;
    lastHeight: number;
    lastPosX: number;
    lastPosY: number;
  } | null>(null);

  // Keep window size & position clamped inside viewport on rotate / resize
  useEffect(() => {
    const handleResize = () => {
      const clampedSize = clampSize(sizeRef.current.width, sizeRef.current.height);
      setSize(clampedSize);
      setPos((prev) =>
        clampPosition(
          prev.x,
          prev.y,
          isMinimized ? 116 : clampedSize.width,
          isMinimized ? 42 : clampedSize.height
        )
      );
    };
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
    };
  }, [isMinimized]);

  useEffect(() => {
    try {
      localStorage.setItem(MINIMIZED_STORAGE_KEY, isMinimized ? '1' : '0');
    } catch {}
  }, [isMinimized]);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
      }
    };
  }, []);

  if (!isOpen) return null;

  const showFlash = (msg: string) => {
    setFlashStatus(msg);
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
    }
    flashTimerRef.current = window.setTimeout(() => {
      setFlashStatus(null);
      flashTimerRef.current = null;
    }, 1800);
  };

  // Toggle individual note -50c <-> 0c and send real scale SysEx (zero MIDI channel changes)
  const handleToggleNote = (note: NoteName) => {
    if (!canManualTashreeq) {
      onRequirePro(isAr ? 'أزرار التشريق اليدوي المباشر' : 'Direct Manual Quarter-Tone Tuning');
      return;
    }
    const currentCents = getEffectiveNoteCents(tunings[note]);
    const nextIsQuarter = currentCents === 0;
    const nextCents = nextIsQuarter ? -50 : 0;
    const next = applyNoteCentsUpdate(tunings, note, nextCents);
    setTunings(next);
    audioEngine.setTunings(next);

    const resolvedSmartId = smartModelId || loadSavedSmartModelId();
    const res = sendSmartScaleTuning(next, resolvedSmartId);
    if (res.sysexBlocked) {
      showFlash(isAr ? 'SysEx محظور' : 'SysEx blocked');
    } else {
      showFlash(
        nextIsQuarter
          ? `${isAr ? NOTE_ARABIC_NAMES[note].ar : note} -50¢`
          : `${isAr ? NOTE_ARABIC_NAMES[note].ar : note} 0¢`
      );
    }
  };

  // Reset all 12 notes to 0c immediately (zero MIDI channel changes)
  const handleResetAll = () => {
    const next = {} as Record<NoteName, NoteTuning>;
    NOTE_NAMES.forEach((n) => {
      next[n] = {
        note: n,
        nameAr: NOTE_ARABIC_NAMES[n].ar,
        nameEn: n,
        isQuarterTone: false,
        cents: 0,
      };
    });
    setTunings(next);
    audioEngine.setTunings(next);

    const resolvedSmartId = smartModelId || loadSavedSmartModelId();
    const res = sendSmartScaleTuning(next, resolvedSmartId);
    showFlash(res.sysexBlocked ? (isAr ? 'SysEx محظور' : 'SysEx blocked') : 'Reset 0¢ ✓');
  };

  // ---------------------------------------------------------------------------
  // SINGLE-FINGER 120Hz DIRECT GPU TRANSFORM DRAG (Move Window)
  // ---------------------------------------------------------------------------
  const handleDragPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (resizeStateRef.current) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, [data-no-drag="true"], [data-resize-handle="true"]')) {
      return;
    }

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}

    dragStateRef.current = {
      pointerId: e.pointerId,
      startPosX: posRef.current.x,
      startPosY: posRef.current.y,
      startClientX: e.clientX,
      startClientY: e.clientY,
      active: false,
      lastX: posRef.current.x,
      lastY: posRef.current.y,
    };
  };

  const handleDragPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId || !containerRef.current) return;

    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;

    if (!drag.active) {
      if (Math.hypot(dx, dy) <= DRAG_THRESHOLD_PX) return;
      drag.active = true;
      suppressClickRef.current = true;
    }

    const rect = containerRef.current.getBoundingClientRect();
    const w = rect.width || (isMinimized ? 116 : sizeRef.current.width);
    const h = rect.height || (isMinimized ? 40 : sizeRef.current.height);
    const clamped = clampPosition(drag.startPosX + dx, drag.startPosY + dy, w, h);

    drag.lastX = clamped.x;
    drag.lastY = clamped.y;
    containerRef.current.style.transform = `translate3d(${clamped.x}px, ${clamped.y}px, 0)`;
  };

  const handleDragPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragStateRef.current = null;

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {}

    if (drag.active) {
      const finalPos = { x: Math.round(drag.lastX), y: Math.round(drag.lastY) };
      setPos(finalPos);
      try {
        localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(finalPos));
      } catch {}
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 60);
    }
  };

  const handleClickCapture = (e: React.MouseEvent) => {
    if (suppressClickRef.current) {
      e.preventDefault();
      e.stopPropagation();
      suppressClickRef.current = false;
    }
  };

  // ---------------------------------------------------------------------------
  // 8-DIRECTION SINGLE-FINGER 120Hz DIRECT DOM RESIZE (Edges & Corners)
  // ---------------------------------------------------------------------------
  const handleResizePointerDown = (edge: string, e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    dragStateRef.current = null;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}

    const rect = containerRef.current?.getBoundingClientRect();
    const startW = rect?.width || sizeRef.current.width;
    const startH = rect?.height || sizeRef.current.height;

    resizeStateRef.current = {
      pointerId: e.pointerId,
      edge,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startWidth: startW,
      startHeight: startH,
      startPosX: posRef.current.x,
      startPosY: posRef.current.y,
      lastWidth: startW,
      lastHeight: startH,
      lastPosX: posRef.current.x,
      lastPosY: posRef.current.y,
    };
  };

  const handleResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = resizeStateRef.current;
    if (!r || r.pointerId !== e.pointerId || !containerRef.current) return;
    e.stopPropagation();

    const dx = e.clientX - r.startClientX;
    const dy = e.clientY - r.startClientY;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const maxW = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH_CAP, vw - 8));
    const maxH = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT_CAP, vh - 8));

    let nextW = r.startWidth;
    let nextH = r.startHeight;
    let nextX = r.startPosX;
    let nextY = r.startPosY;

    if (r.edge.includes('right')) {
      nextW = Math.max(MIN_WIDTH, Math.min(Math.min(maxW, vw - r.startPosX - 4), r.startWidth + dx));
    }
    if (r.edge.includes('left')) {
      const candidateW = r.startWidth - dx;
      const clampedW = Math.max(
        MIN_WIDTH,
        Math.min(Math.min(maxW, r.startPosX + r.startWidth - 4), candidateW)
      );
      nextX = r.startPosX + (r.startWidth - clampedW);
      nextW = clampedW;
    }
    if (r.edge.includes('bottom')) {
      nextH = Math.max(
        MIN_HEIGHT,
        Math.min(Math.min(maxH, vh - r.startPosY - 4), r.startHeight + dy)
      );
    }
    if (r.edge.includes('top')) {
      const candidateH = r.startHeight - dy;
      const clampedH = Math.max(
        MIN_HEIGHT,
        Math.min(Math.min(maxH, r.startPosY + r.startHeight - 4), candidateH)
      );
      nextY = r.startPosY + (r.startHeight - clampedH);
      nextH = clampedH;
    }

    r.lastWidth = nextW;
    r.lastHeight = nextH;
    r.lastPosX = nextX;
    r.lastPosY = nextY;

    containerRef.current.style.width = `${nextW}px`;
    containerRef.current.style.height = `${nextH}px`;
    containerRef.current.style.transform = `translate3d(${nextX}px, ${nextY}px, 0)`;
  };

  const handleResizePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = resizeStateRef.current;
    if (!r || r.pointerId !== e.pointerId) return;
    resizeStateRef.current = null;

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {}

    const finalSize = clampSize(r.lastWidth, r.lastHeight);
    const finalPos = clampPosition(r.lastPosX, r.lastPosY, finalSize.width, finalSize.height);
    setSize(finalSize);
    setPos(finalPos);
    try {
      localStorage.setItem(SIZE_STORAGE_KEY, JSON.stringify(finalSize));
      localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(finalPos));
    } catch {}
  };

  const activeNotes = NOTE_NAMES.filter((n) => isNoteDetuned(tunings[n]));
  const bodyHeight = Math.max(54, size.height - HEADER_HEIGHT);
  const isCompactWidth = size.width < 290;
  const isTinyHeight = bodyHeight < 86;
  const showArabicLabel = isAr && !isCompactWidth && !isTinyHeight;

  // ---------------------------------------------------------------------------
  // 1. MINIMIZED COMPACT DRAGGABLE ICON PILL
  // ---------------------------------------------------------------------------
  if (isMinimized) {
    return (
      <div
        ref={containerRef}
        dir="ltr"
        onPointerDown={handleDragPointerDown}
        onPointerMove={handleDragPointerMove}
        onPointerUp={handleDragPointerUp}
        onPointerCancel={handleDragPointerUp}
        onClickCapture={handleClickCapture}
        style={{
          position: 'fixed',
          left: 0,
          top: 0,
          transform: `translate3d(${pos.x}px, ${pos.y}px, 0)`,
          zIndex: 9998,
          touchAction: 'none',
          userSelect: 'none',
          willChange: 'transform',
        }}
        className="flex items-center gap-1 rounded-full bg-[#090A0E] border-2 border-[#D4AF37] px-2 py-1 cursor-grab active:cursor-grabbing pointer-events-auto"
      >
        <GripHorizontal className="w-3.5 h-3.5 text-[#D4AF37] shrink-0" />
        <span className="text-[11px] font-black text-[#F5D061] whitespace-nowrap">
          🎹 {isAr ? 'تشريق' : 'Scale'}
        </span>
        {activeNotes.length > 0 && (
          <span className="px-1.5 py-0.5 rounded-full bg-[#1D4ED8] text-white text-[9px] font-mono font-black leading-none tabular-nums">
            {activeNotes.length}
          </span>
        )}
        <button
          type="button"
          data-no-drag="true"
          onClick={() => setIsMinimized(false)}
          aria-label={isAr ? 'توسيع لوحة التشريق' : 'Expand Scale Keyboard'}
          className="w-6 h-6 rounded-full bg-[#1D180A] hover:bg-[#33270D] border border-[#D4AF37]/70 text-[#F5D061] flex items-center justify-center shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          data-no-drag="true"
          onClick={onClose}
          aria-label={isAr ? 'إغلاق' : 'Close'}
          className="w-6 h-6 rounded-full bg-[#1F1013] hover:bg-rose-900 border border-rose-500/50 text-rose-200 flex items-center justify-center shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // 2. EXPANDED, DRAGGABLE & 8-WAY FINGER-RESIZABLE 12-KEY FLOATING OVERLAY
  // ---------------------------------------------------------------------------
  return (
    <div
      ref={containerRef}
      dir="ltr"
      style={{
        position: 'fixed',
        left: 0,
        top: 0,
        width: `${size.width}px`,
        height: `${size.height}px`,
        transform: `translate3d(${pos.x}px, ${pos.y}px, 0)`,
        zIndex: 9998,
        userSelect: 'none',
        willChange: 'transform',
      }}
      className="pointer-events-auto"
    >
      {/* 8-Direction Touch Resize Handles (edges 14px, corners 28px) */}
      <div
        data-resize-handle="true"
        onPointerDown={(e) => handleResizePointerDown('top', e)}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        onPointerCancel={handleResizePointerUp}
        style={{ touchAction: 'none' }}
        className="absolute -top-2 left-5 right-5 h-3.5 cursor-ns-resize z-30"
      />
      <div
        data-resize-handle="true"
        onPointerDown={(e) => handleResizePointerDown('bottom', e)}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        onPointerCancel={handleResizePointerUp}
        style={{ touchAction: 'none' }}
        className="absolute -bottom-2 left-5 right-5 h-4 cursor-ns-resize z-30"
      />
      <div
        data-resize-handle="true"
        onPointerDown={(e) => handleResizePointerDown('left', e)}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        onPointerCancel={handleResizePointerUp}
        style={{ touchAction: 'none' }}
        className="absolute -left-2 top-5 bottom-5 w-4 cursor-ew-resize z-30"
      />
      <div
        data-resize-handle="true"
        onPointerDown={(e) => handleResizePointerDown('right', e)}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        onPointerCancel={handleResizePointerUp}
        style={{ touchAction: 'none' }}
        className="absolute -right-2 top-5 bottom-5 w-4 cursor-ew-resize z-30"
      />
      <div
        data-resize-handle="true"
        onPointerDown={(e) => handleResizePointerDown('top-left', e)}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        onPointerCancel={handleResizePointerUp}
        style={{ touchAction: 'none' }}
        className="absolute -top-2 -left-2 w-7 h-7 cursor-nwse-resize z-40"
      />
      <div
        data-resize-handle="true"
        onPointerDown={(e) => handleResizePointerDown('top-right', e)}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        onPointerCancel={handleResizePointerUp}
        style={{ touchAction: 'none' }}
        className="absolute -top-2 -right-2 w-7 h-7 cursor-nesw-resize z-40"
      />
      <div
        data-resize-handle="true"
        onPointerDown={(e) => handleResizePointerDown('bottom-left', e)}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        onPointerCancel={handleResizePointerUp}
        style={{ touchAction: 'none' }}
        className="absolute -bottom-2 -left-2 w-7 h-7 cursor-nesw-resize z-40"
      />
      {/* Visible Royal-Gold Bottom-Right Finger Resize Grip */}
      <div
        data-resize-handle="true"
        onPointerDown={(e) => handleResizePointerDown('bottom-right', e)}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        onPointerCancel={handleResizePointerUp}
        title={isAr ? 'اسحب لتكبير أو تصغير الحجم' : 'Drag to resize'}
        style={{ touchAction: 'none' }}
        className="absolute -bottom-1.5 -right-1.5 w-8 h-8 cursor-nwse-resize z-40 flex items-end justify-end p-1.5"
      >
        <svg viewBox="0 0 14 14" className="w-3.5 h-3.5 text-[#F5D061]">
          <path
            d="M12.5 3.5L3.5 12.5M12.5 7.5L7.5 12.5M12.5 11L11 12.5"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
        </svg>
      </div>

      {/* Inner Royal Black & Gold Shell */}
      <div className="w-full h-full flex flex-col rounded-2xl bg-[#090A0E] border-2 border-[#D4AF37] overflow-hidden">
        {/* Thin Royal Black & Gold Single-Finger Drag Handle */}
        <div
          onPointerDown={handleDragPointerDown}
          onPointerMove={handleDragPointerMove}
          onPointerUp={handleDragPointerUp}
          onPointerCancel={handleDragPointerUp}
          onClickCapture={handleClickCapture}
          style={{ touchAction: 'none' }}
          className="h-[34px] shrink-0 px-2 bg-[#141108] border-b border-[#D4AF37]/50 flex items-center justify-between gap-1 cursor-grab active:cursor-grabbing"
        >
          {/* Left: Grip + Label + Active Notes / Flash */}
          <div className="flex items-center gap-1 min-w-0 flex-1 pointer-events-none">
            <GripHorizontal className="w-4 h-4 text-[#D4AF37] shrink-0" />
            <span className="text-[11px] font-black text-[#F5D061] whitespace-nowrap">
              {isCompactWidth ? '🎹' : isAr ? '🎹 تشريق' : '🎹 Scale'}
            </span>
            {flashStatus ? (
              <span className="px-1.5 py-0.5 rounded bg-[#0C2642] border border-[#38BDF8]/60 text-[#BAE6FD] text-[9px] font-mono font-bold truncate leading-none">
                {flashStatus}
              </span>
            ) : !isCompactWidth && activeNotes.length > 0 ? (
              <span className="px-1.5 py-0.5 rounded bg-[#1D4ED8]/35 border border-[#60A5FA]/60 text-[#DBEAFE] text-[9px] font-mono font-bold truncate leading-none">
                {activeNotes.join('·')}
              </span>
            ) : !isCompactWidth ? (
              <span className="text-[9px] font-mono text-slate-400 truncate leading-none">
                0¢
              </span>
            ) : null}
          </div>

          {/* Right: Reset 0 + Minimize (-) + Close (✕) */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              data-no-drag="true"
              onClick={handleResetAll}
              title={isAr ? 'إلغاء كل التشريق (0¢)' : 'Reset all tuning to 0¢'}
              className="h-[22px] px-1.5 rounded-md bg-[#1A1C24] hover:bg-[#2A2E3B] border border-white/20 text-[10px] font-mono font-black text-slate-100 inline-flex items-center gap-0.5 whitespace-nowrap"
            >
              <RotateCcw className="w-2.5 h-2.5 text-[#38BDF8]" />
              <span>{isCompactWidth ? '0' : 'Reset 0'}</span>
            </button>

            <button
              type="button"
              data-no-drag="true"
              onClick={() => setIsMinimized(true)}
              aria-label={isAr ? 'تصغير' : 'Minimize'}
              title={isAr ? 'تصغير إلى أيقونة' : 'Minimize to pill'}
              className="w-[22px] h-[22px] rounded-md bg-[#1D180A] hover:bg-[#33270D] border border-[#D4AF37]/60 text-[#F5D061] flex items-center justify-center"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              data-no-drag="true"
              onClick={onClose}
              aria-label={isAr ? 'إغلاق' : 'Close'}
              title={isAr ? 'إغلاق النافذة' : 'Close'}
              className="w-[22px] h-[22px] rounded-md bg-[#231014] hover:bg-rose-800 border border-rose-500/50 text-rose-200 flex items-center justify-center"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Flexible Proportional 12-Key Octave Keyboard (scales smoothly to any size!) */}
        <div
          dir="ltr"
          data-no-taptic="true"
          className="relative flex-1 min-h-0 w-full p-1.5 bg-[#0B0C11]"
          style={{ touchAction: 'manipulation' }}
        >
          {/* 7 White Keys */}
          <div className="flex h-full w-full gap-0.5 sm:gap-1">
            {WHITE_KEYS.map((note) => {
              const noteCents = getEffectiveNoteCents(tunings[note]);
              const isTuned = noteCents !== 0;
              return (
                <button
                  key={note}
                  type="button"
                  onClick={() => handleToggleNote(note)}
                  className={`flex-1 h-full min-w-0 rounded-b-lg rounded-t-sm border-2 flex flex-col justify-end items-center ${
                    isTinyHeight ? 'pb-0.5' : 'pb-1.5'
                  } px-0.5 active:scale-[0.97] overflow-hidden ${
                    !canManualTashreeq
                      ? 'bg-[#132033] border-[#38BDF8]/30 text-slate-300 opacity-80'
                      : isTuned
                      ? 'bg-[#D4AF37] border-[#FEF08A] text-[#090A0E]'
                      : 'bg-[#152842] hover:bg-[#1C3658] border-[#3B82F6]/50 text-white'
                  }`}
                >
                  {!canManualTashreeq ? (
                    <Lock className="w-2.5 h-2.5 text-[#7DD3FC] mb-0.5 shrink-0" />
                  ) : isTuned && !isTinyHeight ? (
                    <span className="px-1 py-0.5 rounded bg-[#0C2642] text-[#BAE6FD] text-[8px] font-mono font-black leading-none mb-0.5 tabular-nums">
                      {formatCentsBadge(noteCents, '')}
                    </span>
                  ) : null}
                  <span
                    className={`${
                      isCompactWidth || isTinyHeight ? 'text-[10px]' : 'text-[12px]'
                    } font-mono font-black leading-none`}
                  >
                    {note}
                  </span>
                  {showArabicLabel && (
                    <span
                      className={`text-[9px] font-bold leading-tight mt-0.5 ${
                        isTuned ? 'text-[#0B1220]' : 'text-sky-200/85'
                      }`}
                    >
                      {NOTE_ARABIC_NAMES[note].ar}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* 5 Proportional Black Keys */}
          <div className="absolute inset-x-1.5 top-1.5 bottom-[40%] pointer-events-none">
            {BLACK_KEYS.map((bk) => {
              const noteCents = getEffectiveNoteCents(tunings[bk.note]);
              const isTuned = noteCents !== 0;
              return (
                <button
                  key={bk.note}
                  type="button"
                  onClick={() => handleToggleNote(bk.note)}
                  style={{ left: `${(bk.boundary / 7) * 100}%`, width: '10.8%' }}
                  className={`pointer-events-auto absolute top-0 -translate-x-1/2 h-full rounded-b-md rounded-t-sm border-2 flex flex-col justify-end items-center ${
                    isTinyHeight ? 'pb-0.5' : 'pb-1'
                  } active:scale-[0.96] z-10 overflow-hidden ${
                    !canManualTashreeq
                      ? 'bg-[#0C0E14] border-white/20 text-slate-400'
                      : isTuned
                      ? 'bg-[#2563EB] border-[#F5D061] text-white'
                      : 'bg-[#090A0F] hover:bg-[#191D29] border-white/30 text-slate-100'
                  }`}
                >
                  {!canManualTashreeq ? (
                    <Lock className="w-2 h-2 text-[#7DD3FC] mb-0.5 shrink-0" />
                  ) : isTuned && !isTinyHeight && !isCompactWidth ? (
                    <span className="px-0.5 rounded bg-[#D4AF37] text-[#090A0E] text-[7px] font-mono font-black leading-none mb-0.5 tabular-nums">
                      {formatCentsBadge(noteCents, '')}
                    </span>
                  ) : null}
                  <span
                    className={`${
                      isCompactWidth || isTinyHeight ? 'text-[7px]' : 'text-[9px]'
                    } font-mono font-bold leading-none`}
                  >
                    {bk.note}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
