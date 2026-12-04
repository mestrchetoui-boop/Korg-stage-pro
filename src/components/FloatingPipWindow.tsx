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
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragRef = useRef<{
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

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

  // Re-clamp offset when toggling between minimized icon & expanded card or viewport resize
  useEffect(() => {
    const clampOffset = () => {
      setOffset((prev) => {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const elRect = containerRef.current?.getBoundingClientRect();
        const maxSide = Math.max(80, vw - (elRect?.width || 120) - 16);
        const maxUp = Math.max(80, vh - (elRect?.height || 80) - 24);
        const minX = isAr ? 0 : -maxSide;
        const maxX = isAr ? maxSide : 0;
        return {
          x: Math.max(minX, Math.min(maxX, prev.x)),
          y: Math.max(-maxUp, Math.min(0, prev.y)),
        };
      });
    };
    window.addEventListener('resize', clampOffset);
    return () => window.removeEventListener('resize', clampOffset);
  }, [isAr, isMinimized]);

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

  const handleDragStart = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      originX: offset.x,
      originY: offset.y,
      moved: false,
    };
  };

  const handleDragMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
      d.moved = true;
    }
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = containerRef.current?.getBoundingClientRect();
    const w = rect?.width || 270;
    const h = rect?.height || 140;
    const maxHoriz = Math.max(40, vw - w - 16);
    const maxVert = Math.max(40, vh - h - 24);
    const nextX = d.originX + dx;
    const nextY = d.originY + dy;
    const clampedX = isAr
      ? Math.max(0, Math.min(maxHoriz, nextX))
      : Math.max(-maxHoriz, Math.min(0, nextX));
    const clampedY = Math.max(-maxVert, Math.min(0, nextY));
    setOffset({ x: clampedX, y: clampedY });
  };

  const handleDragEnd = (onTapIfNotDragged?: () => void) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (d && !d.moved && onTapIfNotDragged) {
      onTapIfNotDragged();
    }
  };

  // ---------------------------------------------------------------------------
  // 1. MINIMIZED SMALL EDGE ICON MODE (does not cover Stage buttons)
  // ---------------------------------------------------------------------------
  if (isMinimized) {
    return (
      <div
        ref={containerRef}
        style={{ transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }}
        className="fixed bottom-3 end-2.5 z-40 select-none"
      >
        <button
          type="button"
          onPointerDown={handleDragStart}
          onPointerMove={handleDragMove}
          onPointerUp={() => handleDragEnd(() => onToggleMinimize(false))}
          onPointerCancel={() => {
            dragRef.current = null;
          }}
          title={
            isAr
              ? 'اضغط لفتح النافذة العائمة (الباز / الكاريوكي)'
              : 'Tap to open Floating PiP (Bass / Karaoke)'
          }
          aria-label={
            isAr ? 'فتح النافذة العائمة' : 'Open Floating PiP Window'
          }
          className="h-10 px-2.5 rounded-full bg-[#14161D]/92 backdrop-blur-md border-[0.5px] border-[#38BDF8]/65 shadow-[0_6px_20px_rgba(0,0,0,0.75)] flex items-center gap-1.5 text-[#BAE6FD] active:scale-95 touch-none cursor-pointer"
        >
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              anyRecording
                ? 'bg-rose-500 animate-ping'
                : anyPlaying
                ? 'bg-emerald-400 animate-pulse'
                : 'bg-[#38BDF8]'
            }`}
          />
          {activeModule === 'karaoke' ? (
            <Mic className="w-4 h-4 text-[#BAE6FD] shrink-0" />
          ) : (
            <Activity className="w-4 h-4 text-[#BAE6FD] shrink-0" />
          )}
          {anyRecording && (
            <span className="text-[10px] font-mono font-black text-rose-300 tabular-nums">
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
  // 2. EXPANDED COMPACT FLOATING PiP WINDOW
  // ---------------------------------------------------------------------------
  return (
    <div
      ref={containerRef}
      style={{ transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }}
      className="fixed bottom-3 end-3 z-40 w-[274px] sm:w-[298px] max-w-[calc(100vw-20px)] rounded-2xl bg-[#14161D]/95 backdrop-blur-xl border-[0.5px] border-[#38BDF8]/50 shadow-[0_12px_36px_rgba(0,0,0,0.85)] overflow-hidden select-none antialiased tabular-nums"
    >
      {/* Top Drag Header + Minimize (—) + Instant Close (✕) */}
      <div className="bg-[#0E1016] border-b-[0.5px] border-[#38BDF8]/25 px-2.5 py-1.5 flex items-center justify-between gap-2">
        <div
          onPointerDown={handleDragStart}
          onPointerMove={handleDragMove}
          onPointerUp={() => handleDragEnd()}
          onPointerCancel={() => {
            dragRef.current = null;
          }}
          className="flex items-center gap-1.5 min-w-0 flex-1 cursor-grab active:cursor-grabbing touch-none py-0.5"
          title={isAr ? 'اسحب لتحريك النافذة' : 'Drag to move'}
        >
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

        {/* Minimize to small icon & Close (✕) */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onToggleMinimize(true)}
            title={isAr ? 'تصغير إلى أيقونة صغيرة' : 'Minimize to Small Icon'}
            aria-label={isAr ? 'تصغير' : 'Minimize'}
            className="w-6 h-6 rounded-lg bg-[#14161D] hover:bg-[#1B1E28] border-[0.5px] border-[#38BDF8]/35 text-[#BAE6FD] flex items-center justify-center active-press"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onClosePip}
            title={isAr ? 'إغلاق وإخفاء النافذة العائمة' : 'Close & Hide PiP'}
            aria-label={isAr ? 'إغلاق' : 'Close'}
            className="w-6 h-6 rounded-lg bg-[#1A0D10] hover:bg-rose-900/70 border-[0.5px] border-rose-500/45 text-rose-200 flex items-center justify-center active-press"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Dual-Module Switcher when BOTH Bass & Karaoke are opted-in/active */}
      {showBass && showKaraoke && (
        <div className="px-2.5 pt-2 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedModule('bass')}
            className={`flex-1 py-1 px-2 rounded-lg text-[10px] font-black border-[0.5px] flex items-center justify-center gap-1.5 transition-colors ${
              activeModule === 'bass'
                ? 'bg-[#38BDF8]/20 border-[#38BDF8] text-[#BAE6FD]'
                : 'bg-[#0E1016] border-white/10 text-neutral-400 hover:text-white'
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
            className={`flex-1 py-1 px-2 rounded-lg text-[10px] font-black border-[0.5px] flex items-center justify-center gap-1.5 transition-colors ${
              activeModule === 'karaoke'
                ? 'bg-[#38BDF8]/20 border-[#38BDF8] text-[#BAE6FD]'
                : 'bg-[#0E1016] border-white/10 text-neutral-400 hover:text-white'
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
          <div className="flex items-center justify-between gap-2 bg-[#0E1016] border-[0.5px] border-[#38BDF8]/25 rounded-xl px-2.5 py-1.5">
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
                    className={`w-4 h-4 rounded text-[9px] font-mono font-black flex items-center justify-center border-[0.5px] ${
                      lit
                        ? beat === 1
                          ? 'bg-[#38BDF8] text-[#0B0D12] border-[#BAE6FD]'
                          : 'bg-emerald-400 text-[#0B0D12] border-emerald-200'
                        : 'bg-[#14161D] text-neutral-500 border-white/10'
                    }`}
                  >
                    {beat}
                  </span>
                );
              })}
            </div>
          </div>

          {/* Bass Action Buttons */}
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() => void autoBassEngine.handleOneTapCycle()}
              className={`py-2 px-2 rounded-xl font-black text-[11px] flex items-center justify-center gap-1 border-[0.5px] active-press ${
                bassState.isRecording
                  ? 'crystal-ruby-jewel-active text-white border-rose-200 animate-pulse'
                  : bassState.isPlaying
                  ? 'crystal-emerald-jewel-active text-[#0B0D12] border-emerald-200'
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
              className="py-2 px-2 rounded-xl crystal-sapphire-jewel text-white font-black text-[11px] flex items-center justify-center gap-1 border-[0.5px] active-press disabled:opacity-40"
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
                className={`py-2 px-2 rounded-xl font-black text-[11px] flex items-center justify-center gap-1 border-[0.5px] active-press ${
                  bassState.isPlaying || bassState.isRecording
                    ? 'crystal-ruby-jewel text-white border-rose-300/60'
                    : 'bg-[#1A0D10] text-rose-300 border-rose-500/40'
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
            className="w-full py-1 rounded-lg bg-[#0E1016] hover:bg-[#1B1E28] border-[0.5px] border-[#38BDF8]/25 text-[10px] font-bold text-[#BAE6FD] flex items-center justify-center gap-1"
          >
            <ExternalLink className="w-3 h-3 text-[#38BDF8]" />
            <span>{isAr ? 'الانتقال لصفحة الباز' : 'Open Auto-Bass Page'}</span>
          </button>
        </div>
      ) : (
        <div className="p-2.5 space-y-2">
          {/* Track & Timer Status */}
          <div className="flex items-center justify-between gap-2 bg-[#0E1016] border-[0.5px] border-[#38BDF8]/25 rounded-xl px-2.5 py-1.5">
            <span className="text-[11px] font-black text-[#F8FAFC] truncate flex-1">
              {karaokeStatus.trackName || (isAr ? 'لا يوجد ملف محدد' : 'No track loaded')}
            </span>
            {karaokeStatus.isRecordingMix ? (
              <span className="px-1.5 py-0.5 rounded bg-rose-950 border border-rose-500/60 text-rose-200 font-mono font-black text-[10px] shrink-0 flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-ping" />
                {formatTime(karaokeStatus.recordingSeconds)}
              </span>
            ) : (
              <span className="font-mono font-bold text-[10px] text-[#BAE6FD] shrink-0">
                {formatTime(karaokeStatus.currentTime)} / {formatTime(karaokeStatus.duration)}
              </span>
            )}
          </div>

          {/* Karaoke Controls */}
          <div className="grid grid-cols-4 gap-1.5">
            <button
              type="button"
              disabled={!karaokeStatus.hasTrack}
              onClick={() => karaokeActionsRef.current?.togglePlayPause()}
              className={`py-2 rounded-xl font-black text-[10px] flex flex-col items-center justify-center gap-0.5 border-[0.5px] active-press disabled:opacity-40 ${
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
              className="py-2 rounded-xl crystal-ruby-jewel text-white font-black text-[10px] flex flex-col items-center justify-center gap-0.5 border-[0.5px] border-rose-300/50 active-press disabled:opacity-40"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>{isAr ? 'إيقاف' : 'Stop'}</span>
            </button>

            <button
              type="button"
              onClick={() => karaokeActionsRef.current?.toggleVocalRemover()}
              className={`py-2 rounded-xl font-black text-[10px] flex flex-col items-center justify-center gap-0.5 border-[0.5px] active-press ${
                karaokeStatus.vocalRemoverOn
                  ? 'crystal-emerald-jewel-active text-[#0B0D12] border-emerald-200'
                  : 'bg-[#0E1016] border-[#38BDF8]/35 text-[#BAE6FD]'
              }`}
            >
              <MicOff className="w-3.5 h-3.5" />
              <span>{isAr ? 'عزل' : 'Vocal'}</span>
            </button>

            <button
              type="button"
              onClick={() => karaokeActionsRef.current?.toggleRecordMix()}
              className={`py-2 rounded-xl font-black text-[10px] flex flex-col items-center justify-center gap-0.5 border-[0.5px] active-press ${
                karaokeStatus.isRecordingMix
                  ? 'crystal-ruby-jewel-active text-white border-rose-200 animate-pulse'
                  : 'bg-[#1A0D10] border-rose-500/45 text-rose-200'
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
            className="w-full py-1 rounded-lg bg-[#0E1016] hover:bg-[#1B1E28] border-[0.5px] border-[#38BDF8]/25 text-[10px] font-bold text-[#BAE6FD] flex items-center justify-center gap-1"
          >
            <ExternalLink className="w-3 h-3 text-[#38BDF8]" />
            <span>{isAr ? 'الانتقال لصفحة الكاريوكي' : 'Open Karaoke Studio'}</span>
          </button>
        </div>
      )}
    </div>
  );
};
