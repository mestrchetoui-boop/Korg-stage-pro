import React, { useState, useEffect, useRef } from 'react';
import {
  Activity,
  Mic,
  MicOff,
  Play,
  Pause,
  Square,
  Repeat,
  Circle,
  Zap,
  Minus,
  Plus,
  X,
  Pin,
  ExternalLink,
  GripVertical,
} from 'lucide-react';
import { AutoBassState, autoBassEngine } from '../services/autoBassEngine';

export interface KaraokePipStatus {
  hasTrack: boolean;
  trackName: string;
  isPlaying: boolean;
  isRecordingMix: boolean;
  recordingSeconds: number;
  currentTime: number;
  duration: number;
  vocalRemoverOn: boolean;
  isLoop: boolean;
  isVideo?: boolean;
  videoUrl?: string | null;
}

export interface KaraokePipActions {
  togglePlayPause: () => void;
  stop: () => void;
  toggleVocalRemover: () => void;
  toggleRecordMix: () => void;
}

interface FloatingPipWindowProps {
  lang: 'ar' | 'en';
  showBass: boolean;
  showKaraoke: boolean;
  bassState: AutoBassState;
  karaokeStatus: KaraokePipStatus;
  karaokeActionsRef: React.MutableRefObject<KaraokePipActions | null>;
  isMinimized: boolean;
  onToggleMinimize: (minimized: boolean) => void;
  onClosePip: () => void;
  onOpenBassPage: () => void;
  onOpenKaraokePage: () => void;
}

const formatTime = (sec: number): string => {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
};

export const FloatingPipWindow: React.FC<FloatingPipWindowProps> = ({
  lang,
  showBass,
  showKaraoke,
  bassState,
  karaokeStatus,
  karaokeActionsRef,
  isMinimized,
  onToggleMinimize,
  onClosePip,
  onOpenBassPage,
  onOpenKaraokePage,
}) => {
  const isAr = lang === 'ar';
  const [selectedModule, setSelectedModule] = useState<'bass' | 'karaoke'>(() =>
    showBass ? 'bass' : 'karaoke'
  );

  // Position state with default (x: 20, y: 100)
  const [pos, setPos] = useState<{ x: number; y: number }>({ x: 20, y: 100 });
  // Width and height state for thick resizable border frame
  const [customWidth, setCustomWidth] = useState<number>(290);
  const [customHeight, setCustomHeight] = useState<number | null>(null);

  const isDraggingRef = useRef<boolean>(false);
  const dragOffsetRef = useRef<{ startX: number; startY: number }>({ startX: 0, startY: 0 });
  const resizingRef = useRef<{
    edge: string;
    startX: number;
    startY: number;
    startWidth: number;
    startHeight: number;
    startPosX: number;
    startPosY: number;
  } | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (showBass && !showKaraoke) {
      setSelectedModule('bass');
    } else if (!showBass && showKaraoke) {
      setSelectedModule('karaoke');
    }
  }, [showBass, showKaraoke]);

  // Auto-focus newly active stream if both modules are visible
  useEffect(() => {
    if (showKaraoke && karaokeStatus.isRecordingMix) {
      setSelectedModule('karaoke');
    } else if (showBass && (bassState.isRecording || bassState.isPlaying)) {
      setSelectedModule('bass');
    }
  }, [showBass, showKaraoke, bassState.isRecording, bassState.isPlaying, karaokeStatus.isRecordingMix]);

  // Sync video play/pause state
  useEffect(() => {
    if (videoRef.current && karaokeStatus.videoUrl) {
      if (karaokeStatus.isPlaying) {
        videoRef.current.play().catch(() => {});
      } else {
        videoRef.current.pause();
      }
    }
  }, [karaokeStatus.isPlaying, karaokeStatus.videoUrl]);

  if (!showBass && !showKaraoke) {
    return null;
  }

  const activeModule: 'bass' | 'karaoke' =
    selectedModule === 'karaoke' && showKaraoke
      ? 'karaoke'
      : showBass
      ? 'bass'
      : 'karaoke';

  const anyRecording =
    (showBass && bassState.isRecording) ||
    (showKaraoke && karaokeStatus.isRecordingMix);
  const anyPlaying =
    (showBass && bassState.isPlaying) ||
    (showKaraoke && karaokeStatus.isPlaying);

  // Pointer event handlers for inner dragging
  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    const isInteractive = target.closest('button, input, select, a');
    if (isInteractive) return;

    isDraggingRef.current = true;
    dragOffsetRef.current = {
      startX: e.clientX - pos.x,
      startY: e.clientY - pos.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!isDraggingRef.current) return;
    const newX = e.clientX - dragOffsetRef.current.startX;
    const newY = e.clientY - dragOffsetRef.current.startY;

    const maxX = Math.max(0, window.innerWidth - 60);
    const maxY = Math.max(0, window.innerHeight - 60);
    const clampedX = Math.max(-100, Math.min(maxX, newX));
    const clampedY = Math.max(-50, Math.min(maxY, newY));

    setPos({ x: clampedX, y: clampedY });
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (isDraggingRef.current) {
      isDraggingRef.current = false;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {}
    }
  };

  // Edge and Corner Resizing Handlers via Thick Frame
  const handleResizePointerDown = (edge: string, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);

    const rect = containerRef.current?.getBoundingClientRect();
    resizingRef.current = {
      edge,
      startX: e.clientX,
      startY: e.clientY,
      startWidth: rect?.width || customWidth,
      startHeight: rect?.height || 220,
      startPosX: pos.x,
      startPosY: pos.y,
    };
  };

  const handleResizePointerMove = (e: React.PointerEvent) => {
    const r = resizingRef.current;
    if (!r) return;
    e.stopPropagation();

    const dx = e.clientX - r.startX;
    const dy = e.clientY - r.startY;

    let newWidth = r.startWidth;
    let newHeight = r.startHeight;
    let newX = r.startPosX;
    let newY = r.startPosY;

    if (r.edge.includes('right')) {
      newWidth = Math.max(160, Math.min(window.innerWidth - r.startPosX, r.startWidth + dx));
    }
    if (r.edge.includes('left')) {
      const potentialWidth = r.startWidth - dx;
      if (potentialWidth >= 160) {
        newWidth = potentialWidth;
        newX = r.startPosX + dx;
      }
    }
    if (r.edge.includes('bottom')) {
      newHeight = Math.max(110, Math.min(window.innerHeight - r.startPosY, r.startHeight + dy));
    }
    if (r.edge.includes('top')) {
      const potentialHeight = r.startHeight - dy;
      if (potentialHeight >= 110) {
        newHeight = potentialHeight;
        newY = r.startPosY + dy;
      }
    }

    setCustomWidth(newWidth);
    setCustomHeight(newHeight);
    if (newX !== pos.x || newY !== pos.y) {
      setPos({ x: newX, y: newY });
    }
  };

  const handleResizePointerUp = (e: React.PointerEvent) => {
    if (resizingRef.current) {
      resizingRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {}
    }
  };

  // Zoom controls (+ / - buttons)
  const handleZoomIn = () => {
    setCustomWidth((w) => Math.min(window.innerWidth * 0.9, Math.round(w * 1.15)));
  };

  const handleZoomOut = () => {
    setCustomWidth((w) => Math.max(160, Math.round(w * 0.85)));
  };

  // ---------------------------------------------------------------------------
  // 1. MINIMIZED 56PX CIRCULAR BUBBLE MODE
  // ---------------------------------------------------------------------------
  if (isMinimized) {
    return (
      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        style={{
          position: 'fixed',
          left: `${pos.x}px`,
          top: `${pos.y}px`,
          zIndex: 9999,
          touchAction: 'none',
          userSelect: 'none',
        }}
        className="cursor-grab active:cursor-grabbing"
      >
        <button
          type="button"
          onClick={() => onToggleMinimize(false)}
          title={
            isAr
              ? 'اسحب للتحريك | اضغط لفتح النافذة'
              : 'Drag to move | Tap to open'
          }
          aria-label={isAr ? 'فتح النافذة العائمة' : 'Open Floating PiP'}
          className="relative w-14 h-14 rounded-full bg-[#09090D]/95 backdrop-blur-xl ring-1 ring-[#38BDF8]/55 shadow-[0_8px_28px_rgba(0,0,0,0.85),0_0_16px_rgba(56,189,248,0.22)] flex items-center justify-center text-[#BAE6FD] hover:ring-[#38BDF8] active:scale-95 transition-transform pointer-events-auto"
        >
          {/* Pulsing Status Dot */}
          <span
            className={`absolute top-1 end-1 w-3.5 h-3.5 rounded-full shadow-[0_0_0_2px_#09090D] ${
              anyRecording
                ? 'bg-rose-500 animate-ping'
                : anyPlaying
                ? 'bg-emerald-400 animate-pulse'
                : 'bg-[#38BDF8]'
            }`}
          />

          {activeModule === 'karaoke' ? (
            <Mic className="w-6 h-6 text-[#BAE6FD]" />
          ) : (
            <Activity className="w-6 h-6 text-[#BAE6FD]" />
          )}

          {anyRecording && (
            <span className="absolute -bottom-2 px-1 rounded bg-rose-950/90 shadow-[0_2px_8px_rgba(244,63,94,0.45)] text-[9px] font-mono font-black text-rose-200 tabular-nums">
              {showKaraoke && karaokeStatus.isRecordingMix
                ? formatTime(karaokeStatus.recordingSeconds)
                : 'REC'}
            </span>
          )}
        </button>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // 2. EXPANDED DRAGGABLE PiP WINDOW WITH THICK RESIZABLE BORDER FRAME
  // ---------------------------------------------------------------------------
  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      style={{
        position: 'fixed',
        left: `${pos.x}px`,
        top: `${pos.y}px`,
        zIndex: 9999,
        touchAction: 'none',
        userSelect: 'none',
        width: `${customWidth}px`,
        height: customHeight ? `${customHeight}px` : 'auto',
      }}
      className="rounded-3xl bg-[#09090D]/98 backdrop-blur-2xl ring-2 ring-[#D4AF37]/45 shadow-[0_0_28px_rgba(212,175,55,0.22),0_20px_60px_rgba(0,0,0,0.95)] overflow-hidden antialiased tabular-nums cursor-grab active:cursor-grabbing relative"
    >
      {/* Edge & Corner Resizing Touch Handles */}
      {/* Top Edge */}
      <div
        onPointerDown={(e) => handleResizePointerDown('top', e)}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        className="absolute top-0 inset-x-0 h-3 cursor-ns-resize z-30"
      />
      {/* Bottom Edge */}
      <div
        onPointerDown={(e) => handleResizePointerDown('bottom', e)}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        className="absolute bottom-0 inset-x-0 h-3 cursor-ns-resize z-30"
      />
      {/* Left Edge */}
      <div
        onPointerDown={(e) => handleResizePointerDown('left', e)}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        className="absolute left-0 inset-y-0 w-3 cursor-ew-resize z-30"
      />
      {/* Right Edge */}
      <div
        onPointerDown={(e) => handleResizePointerDown('right', e)}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        className="absolute right-0 inset-y-0 w-3 cursor-ew-resize z-30"
      />
      {/* Corners */}
      <div
        onPointerDown={(e) => handleResizePointerDown('top-left', e)}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        className="absolute top-0 left-0 w-6 h-6 cursor-nwse-resize z-40"
      />
      <div
        onPointerDown={(e) => handleResizePointerDown('top-right', e)}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        className="absolute top-0 right-0 w-6 h-6 cursor-nesw-resize z-40"
      />
      <div
        onPointerDown={(e) => handleResizePointerDown('bottom-left', e)}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        className="absolute bottom-0 left-0 w-6 h-6 cursor-nesw-resize z-40"
      />
      <div
        onPointerDown={(e) => handleResizePointerDown('bottom-right', e)}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        className="absolute bottom-0 right-0 w-6 h-6 cursor-nwse-resize z-40 flex items-end justify-end p-1 text-[#D4AF37]"
      >
        <svg viewBox="0 0 12 12" className="w-2.5 h-2.5 text-[#D4AF37]/80">
          <path d="M11 3L3 11M11 7L7 11" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </div>

      {/* Top Header Bar with Pin, Title, Zoom, Minimize, Close */}
      <div className="bg-[#050507]/95 shadow-[0_4px_12px_rgba(0,0,0,0.5)] px-2.5 py-1.5 flex items-center justify-between gap-1.5 z-20 relative pointer-events-auto">
        <div className="flex items-center gap-1.5 min-w-0 flex-1 py-0.5">
          <GripVertical className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
          <Pin className="w-3 h-3 text-[#38BDF8] shrink-0" />
          <span className="text-[11px] font-black text-[#BAE6FD] truncate">
            {activeModule === 'bass'
              ? isAr
                ? 'نافذة الباز العائمة'
                : 'Auto-Bass PiP'
              : isAr
              ? 'نافذة الكاريوكي العائمة'
              : 'Karaoke PiP'}
          </span>
        </div>

        {/* Quick Controls */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={handleZoomOut}
            title={isAr ? 'تصغير الحجم' : 'Zoom Out'}
            aria-label={isAr ? 'تصغير الحجم' : 'Zoom Out'}
            className="w-5 h-5 rounded bg-[#0D0E14] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(56,189,248,0.16)] text-[#BAE6FD] text-[10px] font-black flex items-center justify-center active-press pointer-events-auto"
          >
            <Minus className="w-3 h-3" />
          </button>

          <button
            type="button"
            onClick={handleZoomIn}
            title={isAr ? 'تكبير الحجم' : 'Zoom In'}
            aria-label={isAr ? 'تكبير الحجم' : 'Zoom In'}
            className="w-5 h-5 rounded bg-[#0D0E14] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(56,189,248,0.16)] text-[#BAE6FD] text-[10px] font-black flex items-center justify-center active-press pointer-events-auto"
          >
            <Plus className="w-3 h-3" />
          </button>

          <button
            type="button"
            onClick={() => onToggleMinimize(true)}
            title={isAr ? 'تصغير إلى فقاعة عائمة (56px)' : 'Minimize to Bubble'}
            aria-label={isAr ? 'تصغير' : 'Minimize'}
            className="w-5 h-5 rounded bg-[#0D0E14] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(56,189,248,0.16)] text-[#BAE6FD] flex items-center justify-center active-press pointer-events-auto"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onClosePip}
            title={isAr ? 'إغلاق وإخفاء النافذة العائمة' : 'Close & Hide PiP'}
            aria-label={isAr ? 'إغلاق' : 'Close'}
            className="w-5 h-5 rounded bg-[#1A0D10] hover:bg-rose-900/80 shadow-[inset_0_1px_0_rgba(244,63,94,0.2)] text-rose-200 flex items-center justify-center active-press pointer-events-auto"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Dual-Module Switcher when BOTH Bass & Karaoke are active */}
      {showBass && showKaraoke && (
        <div className="px-2.5 pt-2 flex items-center gap-1.5 z-20 relative pointer-events-auto">
          <button
            type="button"
            onClick={() => setSelectedModule('bass')}
            className={`flex-1 py-1 px-2 rounded-lg text-[10px] font-black flex items-center justify-center gap-1.5 transition-colors pointer-events-auto ${
              activeModule === 'bass'
                ? 'bg-[#38BDF8]/20 ring-1 ring-[#38BDF8]/70 text-[#BAE6FD]'
                : 'bg-[#050507] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] text-neutral-400 hover:text-white'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                bassState.isRecording
                  ? 'bg-rose-500 animate-pulse'
                  : bassState.isPlaying
                  ? 'bg-emerald-400 animate-pulse'
                  : 'bg-[#38BDF8]/60'
              }`}
            />
            <span>{isAr ? 'الباز' : 'Bass'}</span>
          </button>

          <button
            type="button"
            onClick={() => setSelectedModule('karaoke')}
            className={`flex-1 py-1 px-2 rounded-lg text-[10px] font-black flex items-center justify-center gap-1.5 transition-colors pointer-events-auto ${
              activeModule === 'karaoke'
                ? 'bg-[#38BDF8]/20 ring-1 ring-[#38BDF8]/70 text-[#BAE6FD]'
                : 'bg-[#050507] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] text-neutral-400 hover:text-white'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                karaokeStatus.isRecordingMix
                  ? 'bg-rose-500 animate-pulse'
                  : karaokeStatus.isPlaying
                  ? 'bg-emerald-400 animate-pulse'
                  : 'bg-[#38BDF8]/60'
              }`}
            />
            <span>{isAr ? 'الكاريوكي' : 'Karaoke'}</span>
          </button>
        </div>
      )}

      {/* Body Controls */}
      {activeModule === 'bass' && showBass ? (
        <div className="p-2.5 space-y-2">
          {/* Status & 4-Beat LEDs */}
          <div className="flex items-center justify-between gap-2 bg-[#050507] shadow-[inset_0_2px_6px_rgba(0,0,0,0.85)] rounded-xl px-2.5 py-1.5">
            <div className="flex items-center gap-1.5 text-[10px] font-mono text-neutral-300">
              <span className="font-black text-[#BAE6FD]">Ch {bassState.channel}</span>
              <span className="text-neutral-600">·</span>
              <span>{bassState.bpm} BPM</span>
              <span className="text-neutral-600">·</span>
              <span className="text-emerald-400 font-bold">{bassState.activeRootName}</span>
            </div>

            <div dir="ltr" className="flex items-center gap-0.5">
              {[1, 2, 3, 4].map((beat) => {
                const lit = bassState.isPlaying && bassState.beatNumber === beat;
                return (
                  <span
                    key={beat}
                    className={`w-4 h-4 rounded text-[9px] font-mono font-black flex items-center justify-center ${
                      lit
                        ? beat === 1
                          ? 'bg-[#38BDF8] text-[#0B0D12] shadow-[0_0_8px_rgba(56,189,248,0.65)]'
                          : 'bg-emerald-400 text-[#0B0D12] shadow-[0_0_8px_rgba(52,211,153,0.55)]'
                        : 'bg-[#0D0E14] text-neutral-500'
                    }`}
                  >
                    {beat}
                  </span>
                );
              })}
            </div>
          </div>

          {/* Bass Action Buttons (pointer-events-auto) */}
          <div className="grid grid-cols-3 gap-1.5 z-20 relative pointer-events-auto">
            <button
              type="button"
              onClick={() => void autoBassEngine.handleOneTapCycle()}
              className={`py-2 px-2 rounded-xl font-black text-[11px] flex items-center justify-center gap-1 active-press ${
                bassState.isRecording
                  ? 'crystal-ruby-jewel-active text-white animate-pulse'
                  : bassState.isPlaying
                  ? 'crystal-emerald-jewel-active text-[#0B0D12]'
                  : 'hardware-keycap-gold text-[#0B0D12]'
              }`}
            >
              {bassState.isRecording ? (
                <>
                  <Repeat className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span>{isAr ? 'لوب' : 'Loop'}</span>
                </>
              ) : (
                <>
                  <Circle className="w-3 h-3 fill-rose-600 text-rose-600 shrink-0" />
                  <span>{bassState.isPlaying ? (isAr ? 'جديد' : 'New') : isAr ? 'تسجيل' : 'Rec'}</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={!bassState.hasLoop}
              onClick={() => autoBassEngine.syncToBeatOne()}
              className="py-2 px-2 rounded-xl crystal-sapphire-jewel text-white font-black text-[11px] flex items-center justify-center gap-1 active-press disabled:opacity-40"
            >
              <Zap className="w-3.5 h-3.5 fill-current shrink-0" />
              <span>SYNC</span>
            </button>

            {!bassState.isPlaying && !bassState.isRecording && bassState.hasLoop ? (
              <button
                type="button"
                onClick={() => autoBassEngine.startLoopPlayback()}
                className="py-2 px-2 rounded-xl hardware-keycap-gold text-[#0B0D12] font-black text-[11px] flex items-center justify-center gap-1 active-press"
              >
                <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                <span>{isAr ? 'تشغيل' : 'Play'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => autoBassEngine.stopBass(bassState.channel)}
                className={`py-2 px-2 rounded-xl font-black text-[11px] flex items-center justify-center gap-1 active-press ${
                  bassState.isPlaying || bassState.isRecording
                    ? 'crystal-ruby-jewel text-white'
                    : 'bg-[#1A0D10] text-rose-300 shadow-[inset_0_1px_0_rgba(244,63,94,0.18)]'
                }`}
              >
                <Square className="w-3 h-3 fill-current shrink-0" />
                <span>STOP</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onOpenBassPage}
            className="w-full py-1 rounded-lg bg-[#050507] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(56,189,248,0.12)] text-[10px] font-bold text-[#BAE6FD] flex items-center justify-center gap-1 z-20 relative pointer-events-auto"
          >
            <ExternalLink className="w-3 h-3 text-[#38BDF8]" />
            <span>{isAr ? 'الانتقال لصفحة الباز' : 'Open Auto-Bass Page'}</span>
          </button>
        </div>
      ) : (
        <div className="p-2.5 space-y-2">
          {/* Optional Video preview with transparent touch-shield overlay */}
          {karaokeStatus.isVideo && karaokeStatus.videoUrl && (
            <div className="relative rounded-xl overflow-hidden bg-[#050507] shadow-[0_6px_16px_rgba(0,0,0,0.7)]">
              <video
                ref={videoRef}
                src={karaokeStatus.videoUrl}
                muted
                playsInline
                preload="auto"
                className="w-full h-24 object-cover pointer-events-none"
              />
              <div
                className="absolute inset-0 z-10"
                style={{ background: 'rgba(0,0,0,0.001)' }}
              />
            </div>
          )}

          {/* Track & Timer Status */}
          <div className="flex items-center justify-between gap-2 bg-[#050507] shadow-[inset_0_2px_6px_rgba(0,0,0,0.85)] rounded-xl px-2.5 py-1.5">
            <span className="text-[11px] font-black text-[#F8FAFC] truncate flex-1">
              {karaokeStatus.trackName || (isAr ? 'لا يوجد ملف محدد' : 'No track loaded')}
            </span>
            {karaokeStatus.isRecordingMix ? (
              <span className="px-1.5 py-0.5 rounded bg-rose-950 text-rose-200 font-mono font-black text-[10px] shrink-0 flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-ping" />
                {formatTime(karaokeStatus.recordingSeconds)}
              </span>
            ) : (
              <span className="font-mono font-bold text-[10px] text-[#BAE6FD] shrink-0">
                {formatTime(karaokeStatus.currentTime)} / {formatTime(karaokeStatus.duration)}
              </span>
            )}
          </div>

          {/* Karaoke Controls (pointer-events-auto, z-index: 20) */}
          <div className="grid grid-cols-4 gap-1.5 z-20 relative pointer-events-auto">
            <button
              type="button"
              disabled={!karaokeStatus.hasTrack}
              onClick={() => karaokeActionsRef.current?.togglePlayPause()}
              className={`py-2 rounded-xl font-black text-[10px] flex flex-col items-center justify-center gap-0.5 active-press disabled:opacity-40 ${
                karaokeStatus.isPlaying
                  ? 'hardware-keycap-gold-active text-[#0B0D12]'
                  : 'hardware-keycap-gold text-[#0B0D12]'
              }`}
            >
              {karaokeStatus.isPlaying ? (
                <Pause className="w-3.5 h-3.5 fill-current" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-current" />
              )}
              <span>{karaokeStatus.isPlaying ? (isAr ? 'مؤقت' : 'Pause') : isAr ? 'تشغيل' : 'Play'}</span>
            </button>

            <button
              type="button"
              disabled={!karaokeStatus.hasTrack}
              onClick={() => karaokeActionsRef.current?.stop()}
              className="py-2 rounded-xl crystal-ruby-jewel text-white font-black text-[10px] flex flex-col items-center justify-center gap-0.5 active-press disabled:opacity-40"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>{isAr ? 'إيقاف' : 'Stop'}</span>
            </button>

            <button
              type="button"
              onClick={() => karaokeActionsRef.current?.toggleVocalRemover()}
              className={`py-2 rounded-xl font-black text-[10px] flex flex-col items-center justify-center gap-0.5 active-press ${
                karaokeStatus.vocalRemoverOn
                  ? 'crystal-emerald-jewel-active text-[#0B0D12]'
                  : 'bg-[#050507] shadow-[inset_0_1px_0_rgba(56,189,248,0.16)] text-[#BAE6FD]'
              }`}
            >
              <MicOff className="w-3.5 h-3.5" />
              <span>{isAr ? 'عزل' : 'Vocal'}</span>
            </button>

            <button
              type="button"
              onClick={() => karaokeActionsRef.current?.toggleRecordMix()}
              className={`py-2 rounded-xl font-black text-[10px] flex flex-col items-center justify-center gap-0.5 active-press ${
                karaokeStatus.isRecordingMix
                  ? 'crystal-ruby-jewel-active text-white animate-pulse'
                  : 'bg-[#1A0D10] shadow-[inset_0_1px_0_rgba(244,63,94,0.2)] text-rose-200'
              }`}
            >
              {karaokeStatus.isRecordingMix ? (
                <Square className="w-3.5 h-3.5 fill-current" />
              ) : (
                <Mic className="w-3.5 h-3.5 text-rose-400" />
              )}
              <span>{karaokeStatus.isRecordingMix ? (isAr ? 'حفظ' : 'Save') : isAr ? 'تسجيل' : 'Rec'}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenKaraokePage}
            className="w-full py-1 rounded-lg bg-[#050507] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(56,189,248,0.12)] text-[10px] font-bold text-[#BAE6FD] flex items-center justify-center gap-1 z-20 relative pointer-events-auto"
          >
            <ExternalLink className="w-3 h-3 text-[#38BDF8]" />
            <span>{isAr ? 'الانتقال لصفحة الكاريوكي' : 'Open Karaoke Studio'}</span>
          </button>
        </div>
      )}
    </div>
  );
};
