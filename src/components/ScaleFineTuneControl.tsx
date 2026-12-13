import React, { useRef, useEffect, useCallback } from 'react';
import { NoteName } from '../types';
import { NOTE_ARABIC_NAMES } from '../data/korgPresets';
import {
  clampScaleCents,
  formatCentsBadge,
  MAX_SCALE_CENTS,
  MIN_SCALE_CENTS,
} from '../utils/scaleTuning';
import { Minus, Plus, X } from 'lucide-react';

interface ScaleFineTuneControlProps {
  note: NoteName;
  cents: number;
  lang: 'ar' | 'en';
  onChangeCents: (note: NoteName, nextCents: number, sendSysExNow: boolean) => void;
  onClose: () => void;
  floating?: boolean;
}

export const ScaleFineTuneControl: React.FC<ScaleFineTuneControlProps> = ({
  note,
  cents,
  lang,
  onChangeCents,
  onClose,
  floating = false,
}) => {
  const isAr = lang === 'ar';
  const safeCents = clampScaleCents(cents);
  const currentCentsRef = useRef(safeCents);
  currentCentsRef.current = safeCents;

  const holdTimeoutRef = useRef<number | null>(null);
  const holdIntervalRef = useRef<number | null>(null);
  const sliderSendTimerRef = useRef<number | null>(null);
  const lastSliderSendMsRef = useRef<number>(0);

  const stopHoldRepeat = useCallback(() => {
    if (holdTimeoutRef.current !== null) {
      window.clearTimeout(holdTimeoutRef.current);
      holdTimeoutRef.current = null;
    }
    if (holdIntervalRef.current !== null) {
      window.clearInterval(holdIntervalRef.current);
      holdIntervalRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopHoldRepeat();
      if (sliderSendTimerRef.current !== null) {
        window.clearTimeout(sliderSendTimerRef.current);
        sliderSendTimerRef.current = null;
      }
    };
  }, [stopHoldRepeat]);

  const stepCents = useCallback(
    (delta: number) => {
      const next = clampScaleCents(currentCentsRef.current + delta);
      if (next === currentCentsRef.current) return;
      currentCentsRef.current = next;
      onChangeCents(note, next, true);
    },
    [note, onChangeCents]
  );

  const startHoldStep = (delta: number) => {
    stopHoldRepeat();
    stepCents(delta);
    holdTimeoutRef.current = window.setTimeout(() => {
      holdIntervalRef.current = window.setInterval(() => {
        stepCents(delta);
      }, 60);
    }, 300);
  };

  const handleSliderInput = (nextRaw: number) => {
    const next = clampScaleCents(nextRaw);
    currentCentsRef.current = next;
    const now = performance.now();
    if (now - lastSliderSendMsRef.current >= 45) {
      lastSliderSendMsRef.current = now;
      if (sliderSendTimerRef.current !== null) {
        window.clearTimeout(sliderSendTimerRef.current);
        sliderSendTimerRef.current = null;
      }
      onChangeCents(note, next, true);
    } else {
      onChangeCents(note, next, false);
      if (sliderSendTimerRef.current !== null) {
        window.clearTimeout(sliderSendTimerRef.current);
      }
      sliderSendTimerRef.current = window.setTimeout(() => {
        sliderSendTimerRef.current = null;
        onChangeCents(note, currentCentsRef.current, true);
      }, 45);
    }
  };

  const flushFinalSliderSend = () => {
    if (sliderSendTimerRef.current !== null) {
      window.clearTimeout(sliderSendTimerRef.current);
      sliderSendTimerRef.current = null;
    }
    onChangeCents(note, currentCentsRef.current, true);
  };

  const arName = NOTE_ARABIC_NAMES[note]?.ar || note;

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      data-no-taptic="true"
      className={`${
        floating
          ? 'fixed bottom-3 left-1/2 -translate-x-1/2 z-50 w-[min(94vw,430px)] bg-[#09090D]/95 backdrop-blur-md border border-[#38BDF8]/45 shadow-[0_16px_44px_rgba(0,0,0,0.95),0_0_24px_rgba(56,189,248,0.2)] rounded-2xl p-2.5 sm:p-3'
          : 'bg-[#09090D]/95 border border-[#38BDF8]/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_10px_28px_rgba(0,0,0,0.85)] rounded-xl p-2.5 sm:p-3'
      } space-y-2 text-xs select-none`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="px-2 py-0.5 rounded-md bg-[#050507] border border-white/10 font-mono font-black text-white text-[11px]">
            {isAr ? `${note} · ${arName}` : note}
          </span>
          <span
            dir="ltr"
            className={`px-2 py-0.5 rounded-md font-mono font-black text-xs ${
              safeCents !== 0
                ? 'bg-[#38BDF8]/20 text-[#BAE6FD] border border-[#38BDF8]/45'
                : 'bg-[#050507] text-neutral-300 border border-white/10'
            }`}
          >
            {formatCentsBadge(safeCents, 'c')}
          </span>
          <span className="hidden sm:inline text-[10px] text-neutral-400 truncate">
            {isAr ? 'ضبط دقيق (-99 إلى +99)' : 'Fine Tune (-99 to +99)'}
          </span>
        </div>

        <div dir="ltr" className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onChangeCents(note, -50, true)}
            className={`px-2 py-1 rounded-md font-mono font-black text-[10px] active-press ${
              safeCents === -50
                ? 'bg-[#F5D061] text-[#050507]'
                : 'bg-[#0D0E14] text-[#F5D061] hover:bg-[#161822] border border-[#F5D061]/30'
            }`}
          >
            -50c
          </button>
          <button
            type="button"
            onClick={() => onChangeCents(note, 0, true)}
            className={`px-2 py-1 rounded-md font-mono font-black text-[10px] active-press ${
              safeCents === 0
                ? 'bg-[#38BDF8] text-[#050507]'
                : 'bg-[#0D0E14] text-neutral-300 hover:bg-[#161822] border border-white/10'
            }`}
          >
            0c
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label={isAr ? 'إغلاق' : 'Close'}
            className="p-1 rounded-md bg-[#0D0E14] text-neutral-400 hover:text-white hover:bg-[#161822] border border-white/10"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div dir="ltr" className="flex items-center gap-2">
        <button
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            startHoldStep(-1);
          }}
          onPointerUp={stopHoldRepeat}
          onPointerLeave={stopHoldRepeat}
          onPointerCancel={stopHoldRepeat}
          aria-label={isAr ? 'إنقاص سنت' : 'Decrease cents'}
          className="w-8 h-8 rounded-lg hardware-keycap-dark text-white hover:text-[#BAE6FD] flex items-center justify-center shrink-0 active-press"
        >
          <Minus className="w-4 h-4" />
        </button>

        <div className="flex-1 flex flex-col gap-0.5">
          <input
            type="range"
            min={MIN_SCALE_CENTS}
            max={MAX_SCALE_CENTS}
            step={1}
            value={safeCents}
            onChange={(e) => handleSliderInput(Number(e.target.value))}
            onPointerUp={flushFinalSliderSend}
            onTouchEnd={flushFinalSliderSend}
            onKeyUp={flushFinalSliderSend}
            className="w-full accent-[#38BDF8] cursor-pointer h-2 bg-[#050507] rounded-lg"
          />
          <div className="flex items-center justify-between text-[9px] font-mono text-neutral-500 px-0.5">
            <span>-99c</span>
            <span>-50c</span>
            <span>0c</span>
            <span>+50c</span>
            <span>+99c</span>
          </div>
        </div>

        <button
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            startHoldStep(1);
          }}
          onPointerUp={stopHoldRepeat}
          onPointerLeave={stopHoldRepeat}
          onPointerCancel={stopHoldRepeat}
          aria-label={isAr ? 'زيادة سنت' : 'Increase cents'}
          className="w-8 h-8 rounded-lg hardware-keycap-dark text-white hover:text-[#BAE6FD] flex items-center justify-center shrink-0 active-press"
        >
          <Plus className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
