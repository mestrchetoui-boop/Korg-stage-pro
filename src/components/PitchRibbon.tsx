import React, { useState, useRef, useCallback, useEffect } from 'react';
import { midiEngine } from '../services/midiEngine';
import { audioEngine } from '../services/audioEngine';
import {
  PitchBendRangeSemitones,
  PITCH_BEND_RANGE_STORAGE_KEY,
  sendPitchBendSensitivityRpn,
} from '../services/korgExtraMidi';
import { PITCH_MOD_RESET_EVENT } from '../services/midiControlSuite';
import { Waves, MoveHorizontal, RotateCcw } from 'lucide-react';

interface PitchRibbonProps {
  channel?: number;
  lang: 'ar' | 'en';
  compact?: boolean;
}

type RibbonHoldMode = 'spring' | 'hold';

const PITCH_BEND_RANGES: PitchBendRangeSemitones[] = [2, 12];

const clampValue = (v: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, v));

const normalizedToRaw14 = (normalized: number): number => {
  const clamped = clampValue(normalized, -1, 1);
  if (clamped === 0) return 8192;
  return clamped > 0
    ? Math.min(16383, Math.round(8192 + clamped * 8191))
    : Math.max(0, Math.round(8192 + clamped * 8192));
};

export const PitchRibbon: React.FC<PitchRibbonProps> = ({ channel = 1, lang, compact = false }) => {
  const isAr = lang === 'ar';
  const [pitchBend, setPitchBend] = useState<number>(0); // -1.0 to +1.0 (0 = Center)
  const [modulation, setModulation] = useState<number>(0); // 0 to 127
  const [isPitchDragging, setIsPitchDragging] = useState<boolean>(false);
  const [isModDragging, setIsModDragging] = useState<boolean>(false);

  const [ribbonMode, setRibbonMode] = useState<RibbonHoldMode>(() => {
    try {
      const s = localStorage.getItem('korg_pitch_wheel_mode');
      if (s === 'hold') return 'hold';
      return 'spring';
    } catch {
      return 'spring';
    }
  });

  const [pbRange, setPbRange] = useState<PitchBendRangeSemitones>(() => {
    try {
      const raw = Number(localStorage.getItem(PITCH_BEND_RANGE_STORAGE_KEY));
      return raw === 12 ? 12 : 2;
    } catch {
      return 2;
    }
  });

  const [sendAllUpper, setSendAllUpper] = useState<boolean>(() => {
    try {
      const s = localStorage.getItem('korg_pitch_all_upper');
      return s !== null ? s === 'true' : true;
    } catch {
      return true;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('korg_pitch_wheel_mode', ribbonMode);
    } catch {}
  }, [ribbonMode]);

  useEffect(() => {
    try {
      localStorage.setItem(PITCH_BEND_RANGE_STORAGE_KEY, String(pbRange));
    } catch {}
  }, [pbRange]);

  useEffect(() => {
    try {
      localStorage.setItem('korg_pitch_all_upper', String(sendAllUpper));
    } catch {}
  }, [sendAllUpper]);

  const ribbonRef = useRef<HTMLDivElement>(null);
  const modRef = useRef<HTMLDivElement>(null);
  const lastPitchStepRef = useRef<number>(8192);
  const lastModStepRef = useRef<number>(0);
  const currentPitchRef = useRef<number>(0);
  const returnRafRef = useRef<number | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const ribbonModeRef = useRef(ribbonMode);
  const channelRef = useRef(channel);
  const sendAllUpperRef = useRef(sendAllUpper);
  const pbRangeRef = useRef(pbRange);

  ribbonModeRef.current = ribbonMode;
  channelRef.current = channel;
  sendAllUpperRef.current = sendAllUpper;
  pbRangeRef.current = pbRange;

  const cancelReturnAnim = useCallback(() => {
    if (returnRafRef.current !== null) {
      cancelAnimationFrame(returnRafRef.current);
      returnRafRef.current = null;
    }
  }, []);

  const snapPitchToZero = useCallback(() => {
    cancelReturnAnim();
    currentPitchRef.current = 0;
    setPitchBend(0);
    lastPitchStepRef.current = 8192;
    midiEngine.sendPitchBend(0, channel, sendAllUpper, 8192);
    audioEngine.setPitchBend(0, pbRange);
  }, [cancelReturnAnim, channel, sendAllUpper, pbRange]);

  const snapModToZero = useCallback(() => {
    setModulation(0);
    lastModStepRef.current = 0;
    midiEngine.sendModulation(0, channel, sendAllUpper);
  }, [channel, sendAllUpper]);

  useEffect(() => {
    const onExternalReset = () => {
      cancelReturnAnim();
      activePointerIdRef.current = null;
      setIsPitchDragging(false);
      setIsModDragging(false);
      snapPitchToZero();
      snapModToZero();
    };

    window.addEventListener(PITCH_MOD_RESET_EVENT, onExternalReset);
    return () => {
      window.removeEventListener(PITCH_MOD_RESET_EVENT, onExternalReset);
      cancelReturnAnim();
      if (ribbonModeRef.current === 'spring' && currentPitchRef.current !== 0) {
        currentPitchRef.current = 0;
        lastPitchStepRef.current = 8192;
        midiEngine.sendPitchBend(0, channelRef.current, sendAllUpperRef.current, 8192);
        audioEngine.setPitchBend(0, pbRangeRef.current);
      }
    };
  }, [cancelReturnAnim, snapPitchToZero, snapModToZero]);

  const applyPitchNormalized = useCallback(
    (normalized: number, forceSend: boolean = false) => {
      const clamped = clampValue(normalized, -1, 1);
      const raw14 = normalizedToRaw14(clamped);
      currentPitchRef.current = clamped;
      setPitchBend(clamped);
      audioEngine.setPitchBend(clamped, pbRange);
      if (forceSend || raw14 !== lastPitchStepRef.current) {
        lastPitchStepRef.current = raw14;
        midiEngine.sendPitchBend(clamped, channel, sendAllUpper, raw14);
      }
    },
    [channel, sendAllUpper, pbRange]
  );

  const applyModulationValue = useCallback(
    (val: number, forceSend: boolean = false) => {
      const clampedMod = Math.max(0, Math.min(127, Math.round(val)));
      setModulation(clampedMod);
      if (forceSend || clampedMod !== lastModStepRef.current) {
        lastModStepRef.current = clampedMod;
        midiEngine.sendModulation(clampedMod, channel, sendAllUpper);
      }
    },
    [channel, sendAllUpper]
  );

  const updatePitchFromClientX = useCallback(
    (clientX: number, forceSend: boolean = false) => {
      if (!ribbonRef.current) return;
      const rect = ribbonRef.current.getBoundingClientRect();
      if (rect.width <= 0) return;

      const relativeX = clientX - rect.left;
      const ratio = clampValue(relativeX / rect.width, 0, 1);
      // ratio: 0 (left) => -1.0, 0.5 (center) => 0.0, 1 (right) => +1.0
      const normalized = (ratio - 0.5) * 2;
      applyPitchNormalized(normalized, forceSend);
    },
    [applyPitchNormalized]
  );

  const releasePitch = useCallback(() => {
    activePointerIdRef.current = null;
    setIsPitchDragging(false);

    if (ribbonMode === 'hold') {
      return;
    }

    // Smooth physical spring-back to center (0 / 8192)
    const startVal = currentPitchRef.current;
    if (Math.abs(startVal) < 0.01 || normalizedToRaw14(startVal) === 8192) {
      snapPitchToZero();
      return;
    }

    cancelReturnAnim();
    const durationMs = 85; // snappy, natural keyboardist spring
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      // Smooth cubic ease-out
      const factor = 1 - Math.pow(progress, 2.5);
      const nextVal = startVal * factor;
      const nextRaw14 = normalizedToRaw14(nextVal);

      if (progress >= 1 || nextRaw14 === 8192 || Math.abs(nextVal) < 0.01) {
        snapPitchToZero();
        return;
      }

      currentPitchRef.current = nextVal;
      setPitchBend(nextVal);
      audioEngine.setPitchBend(nextVal, pbRange);
      if (nextRaw14 !== lastPitchStepRef.current) {
        lastPitchStepRef.current = nextRaw14;
        midiEngine.sendPitchBend(nextVal, channel, sendAllUpper, nextRaw14);
      }
      returnRafRef.current = requestAnimationFrame(step);
    };

    returnRafRef.current = requestAnimationFrame(step);
  }, [ribbonMode, snapPitchToZero, cancelReturnAnim, channel, sendAllUpper, pbRange]);

  const updateModFromClientX = useCallback(
    (clientX: number, forceSend: boolean = false) => {
      if (!modRef.current) return;
      const rect = modRef.current.getBoundingClientRect();
      if (rect.width <= 0) return;
      const relativeX = clientX - rect.left;
      const clampedX = Math.max(0, Math.min(rect.width, relativeX));
      const val = Math.round((clampedX / rect.width) * 127);
      applyModulationValue(val, forceSend);
    },
    [applyModulationValue]
  );

  const handleSelectPbRange = (nextRange: PitchBendRangeSemitones) => {
    setPbRange(nextRange);
    sendPitchBendSensitivityRpn(nextRange);
  };

  const currentSemitones = pitchBend * pbRange;
  const currentRaw14 = normalizedToRaw14(pitchBend);
  // pitchPercent: 0% at left (-1.0), 50% at center (0.0), 100% at right (+1.0)
  const pitchPercent = ((pitchBend + 1) / 2) * 100;
  const modPercent = (modulation / 127) * 100;

  // Intermediate scale ticks
  const ticks = [-pbRange, -Math.round(pbRange / 2), 0, Math.round(pbRange / 2), pbRange];

  return (
    <div
      dir="ltr"
      className={`w-full bg-[#080A0F] border border-white/10 rounded-2xl shadow-[0_12px_32px_rgba(0,0,0,0.85)] select-none ${
        compact ? 'p-3 space-y-2.5' : 'p-4 sm:p-5 space-y-3.5'
      }`}
    >
      {/* Header Bar: Title, Range, Mode, Channel & Reset */}
      <div dir={isAr ? 'rtl' : 'ltr'} className="flex flex-wrap items-center justify-between gap-2.5 text-xs">
        <div className="flex items-center gap-2">
          <span
            className={`w-2.5 h-2.5 rounded-full transition-all ${
              currentRaw14 !== 8192
                ? 'bg-[#38BDF8] shadow-[0_0_10px_#38BDF8]'
                : 'bg-emerald-400/80 shadow-[0_0_6px_rgba(52,211,153,0.6)]'
            }`}
          />
          <MoveHorizontal className="w-4 h-4 text-[#38BDF8]" />
          <span className="font-black text-white text-sm tracking-wide">
            {isAr ? 'شريط البيتش الكلاسيكي' : 'Classic Pitch Bend Ribbon'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          {/* Pitch Range Selector (±2, ±12) */}
          <div className="inline-flex rounded-lg overflow-hidden bg-[#0D111A] border border-white/10 text-[11px] font-mono font-bold">
            <span className="px-2 py-1 text-slate-400 bg-[#07090E] border-r border-white/10">{isAr ? 'المدى' : 'RNG'}</span>
            {PITCH_BEND_RANGES.map((rng) => (
              <button
                key={rng}
                type="button"
                onClick={() => handleSelectPbRange(rng)}
                className={`px-2.5 py-1 transition-all ${
                  pbRange === rng
                    ? 'bg-[#38BDF8] text-[#05080F] font-black'
                    : 'text-slate-300 hover:text-white hover:bg-white/5'
                }`}
              >
                ±{rng}
              </button>
            ))}
          </div>

          {/* Spring / Hold Mode */}
          <div className="inline-flex rounded-lg overflow-hidden bg-[#0D111A] border border-white/10 text-[11px] font-mono font-bold">
            <button
              type="button"
              onClick={() => {
                setRibbonMode('spring');
                snapPitchToZero();
              }}
              className={`px-3 py-1 transition-all ${
                ribbonMode === 'spring'
                  ? 'bg-amber-400 text-[#05080F] font-black'
                  : 'text-slate-300 hover:text-white hover:bg-white/5'
              }`}
              title={isAr ? 'العودة التلقائية للمنتصف فور رفع الإصبع' : 'Spring back to center on release'}
            >
              {isAr ? 'زنبرك' : 'Spring'}
            </button>
            <button
              type="button"
              onClick={() => setRibbonMode('hold')}
              className={`px-3 py-1 transition-all ${
                ribbonMode === 'hold'
                  ? 'bg-[#38BDF8] text-[#05080F] font-black'
                  : 'text-slate-300 hover:text-white hover:bg-white/5'
              }`}
              title={isAr ? 'تثبيت النغمة عند موضع اللمس' : 'Hold pitch value on release'}
            >
              {isAr ? 'تثبيت' : 'Hold'}
            </button>
          </div>

          {/* Channel Selector */}
          <button
            type="button"
            onClick={() => setSendAllUpper(!sendAllUpper)}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold border border-white/10 transition-all ${
              sendAllUpper
                ? 'bg-[#38BDF8]/20 border-[#38BDF8]/50 text-[#BAE6FD]'
                : 'bg-[#0D111A] text-slate-300'
            }`}
          >
            {sendAllUpper ? (isAr ? 'كل الطبقات' : 'ALL UPPER') : `Ch ${channel}`}
          </button>

          {/* Reset 0 Button */}
          <button
            type="button"
            onClick={() => {
              snapPitchToZero();
              snapModToZero();
            }}
            className={`px-3 py-1 rounded-lg text-[11px] font-mono font-black flex items-center gap-1.5 transition-all border ${
              currentRaw14 !== 8192 || modulation > 0
                ? 'bg-amber-400 hover:bg-amber-300 text-[#05080F] border-amber-300 shadow-[0_0_12px_rgba(251,191,36,0.45)]'
                : 'bg-[#0D111A] hover:bg-[#151B2A] text-slate-300 border-white/10'
            }`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{isAr ? 'تصفير 0' : 'Reset 0'}</span>
          </button>

          {/* Digital Telemetry Badge */}
          <span className="font-mono text-xs font-black text-[#38BDF8] bg-[#05080F] border border-white/10 px-2.5 py-1 rounded-lg min-w-[76px] text-center shadow-inner tabular-nums">
            {currentRaw14 === 8192 || Math.abs(currentSemitones) < 0.05
              ? '0.0 ST'
              : currentSemitones > 0
              ? `+${currentSemitones.toFixed(1)} ST`
              : `${currentSemitones.toFixed(1)} ST`}
          </span>
        </div>
      </div>

      {/* Classic Horizontal Pitch Bend Ribbon Track */}
      <div className="space-y-1.5">
        <div
          ref={ribbonRef}
          dir="ltr"
          data-no-taptic="true"
          onPointerDown={(e) => {
            e.preventDefault();
            cancelReturnAnim();
            activePointerIdRef.current = e.pointerId;
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch (_) {}
            setIsPitchDragging(true);
            updatePitchFromClientX(e.clientX, true);
          }}
          onPointerMove={(e) => {
            if (!isPitchDragging || activePointerIdRef.current !== e.pointerId) return;
            e.preventDefault();
            updatePitchFromClientX(e.clientX, false);
          }}
          onPointerUp={(e) => {
            if (!isPitchDragging || activePointerIdRef.current !== e.pointerId) return;
            try {
              e.currentTarget.releasePointerCapture(e.pointerId);
            } catch (_) {}
            releasePitch();
          }}
          onPointerCancel={(e) => {
            if (!isPitchDragging || activePointerIdRef.current !== e.pointerId) return;
            releasePitch();
          }}
          className={`relative w-full ${
            compact ? 'h-24 sm:h-28' : 'h-28 sm:h-32 md:h-36'
          } bg-gradient-to-b from-[#090C14] via-[#05070B] to-[#0A0D16] border-2 border-white/15 rounded-2xl cursor-ew-resize overflow-hidden touch-none shadow-[inset_0_4px_18px_rgba(0,0,0,0.95)]`}
        >
          {/* Subtle Top Specular Sheen */}
          <div className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/10 to-transparent z-10" />

          {/* Left / Right Zone Labels */}
          <div className="pointer-events-none absolute inset-x-4 top-2 flex items-center justify-between text-[11px] font-mono font-bold text-slate-500 tracking-wider">
            <span>{isAr ? '▼ خفض (-)' : '▼ DOWN (-)'}</span>
            <span className="text-[#38BDF8] font-black">{isAr ? '● المنتصف (0)' : '● CENTER (0)'}</span>
            <span>{isAr ? 'رفع (+) ▲' : 'UP (+) ▲'}</span>
          </div>

          {/* Active Directional Glow Band from Center (50%) to Current Position */}
          {pitchBend > 0 ? (
            <div
              style={{
                left: '50%',
                width: `${Math.min(50, pitchBend * 50)}%`,
              }}
              className="absolute top-0 bottom-0 bg-gradient-to-r from-[#38BDF8]/20 via-[#38BDF8]/40 to-[#38BDF8]/60 pointer-events-none border-y border-[#38BDF8]/50"
            />
          ) : pitchBend < 0 ? (
            <div
              style={{
                left: `${Math.max(0, 50 + pitchBend * 50)}%`,
                width: `${Math.min(50, Math.abs(pitchBend) * 50)}%`,
              }}
              className="absolute top-0 bottom-0 bg-gradient-to-l from-[#38BDF8]/20 via-[#38BDF8]/40 to-[#38BDF8]/60 pointer-events-none border-y border-[#38BDF8]/50"
            />
          ) : null}

          {/* Scale Markers & Center 0 Pillar */}
          <div className="absolute inset-0 pointer-events-none flex items-center">
            {ticks.map((t, idx) => {
              const isCenter = t === 0;
              const leftPct = ((t + pbRange) / (pbRange * 2)) * 100;
              return (
                <div
                  key={idx}
                  style={{ left: `${leftPct}%` }}
                  className="absolute top-0 bottom-0 -translate-x-1/2 flex flex-col items-center justify-between py-2"
                >
                  <div
                    className={
                      isCenter
                        ? 'w-1 h-full bg-[#38BDF8] shadow-[0_0_12px_#38BDF8]'
                        : 'w-px h-full bg-white/10'
                    }
                  />
                  <span
                    className={`font-mono text-[10px] leading-none px-1 py-0.5 rounded ${
                      isCenter
                        ? 'bg-[#05080F] text-[#38BDF8] font-black border border-[#38BDF8]/40 shadow-sm'
                        : 'text-slate-500 font-bold'
                    }`}
                  >
                    {isCenter ? '0' : t > 0 ? `+${t}` : `${t}`}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Tactile Ergonomic Center Puck / Slider Handle */}
          <div
            style={{ left: `${pitchPercent}%` }}
            className={`absolute top-1 bottom-1 w-9 sm:w-11 -translate-x-1/2 rounded-xl flex items-center justify-center pointer-events-none transition-shadow z-20 ${
              isPitchDragging
                ? 'bg-gradient-to-b from-[#38BDF8] to-[#0284C7] ring-2 ring-white shadow-[0_0_24px_rgba(56,189,248,0.95)]'
                : currentRaw14 === 8192
                ? 'bg-gradient-to-b from-[#1E293B] to-[#0F172A] border border-[#38BDF8]/60 shadow-[0_0_16px_rgba(56,189,248,0.4)]'
                : 'bg-gradient-to-b from-[#0284C7] to-[#0369A1] border border-white/30 shadow-[0_0_16px_rgba(56,189,248,0.6)]'
            }`}
          >
            {/* Grip Ribs */}
            <div className="flex gap-1 items-center justify-center">
              <div
                className={`w-0.5 h-10 sm:h-12 rounded-full ${
                  isPitchDragging ? 'bg-white' : 'bg-[#38BDF8]'
                }`}
              />
              <div
                className={`w-0.5 h-12 sm:h-14 rounded-full ${
                  isPitchDragging ? 'bg-white shadow-[0_0_6px_#fff]' : 'bg-[#BAE6FD]'
                }`}
              />
              <div
                className={`w-0.5 h-10 sm:h-12 rounded-full ${
                  isPitchDragging ? 'bg-white' : 'bg-[#38BDF8]'
                }`}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Classic Horizontal Modulation Strip (CC#1) */}
      <div className="space-y-1.5 pt-1 border-t border-white/5">
        <div dir={isAr ? 'rtl' : 'ltr'} className="flex items-center justify-between text-xs">
          <span className="font-bold text-amber-300 flex items-center gap-1.5">
            <span
              className={`w-2 h-2 rounded-full ${
                modulation > 0 ? 'bg-amber-400 shadow-[0_0_8px_#FBBF24]' : 'bg-slate-600'
              }`}
            />
            <Waves className="w-3.5 h-3.5" />
            <span>{isAr ? 'التضمين (Modulation CC#1)' : 'Modulation (CC#1)'}</span>
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={snapModToZero}
              className="text-[10px] font-mono font-bold text-slate-300 hover:text-white bg-[#0D111A] border border-white/10 px-2 py-0.5 rounded transition-all"
            >
              {isAr ? 'تصفير 0' : 'Mod 0'}
            </button>
            <span className="font-mono text-xs font-black text-amber-300 bg-[#05080F] border border-white/10 px-2.5 py-0.5 rounded shadow-inner tabular-nums">
              {modulation} / 127
            </span>
          </div>
        </div>

        <div
          ref={modRef}
          dir="ltr"
          data-no-taptic="true"
          onPointerDown={(e) => {
            e.preventDefault();
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch (_) {}
            setIsModDragging(true);
            updateModFromClientX(e.clientX, true);
          }}
          onPointerMove={(e) => {
            if (!isModDragging) return;
            e.preventDefault();
            updateModFromClientX(e.clientX, false);
          }}
          onPointerUp={(e) => {
            if (!isModDragging) return;
            try {
              e.currentTarget.releasePointerCapture(e.pointerId);
            } catch (_) {}
            setIsModDragging(false);
          }}
          onPointerCancel={() => {
            setIsModDragging(false);
          }}
          className="relative h-10 bg-gradient-to-b from-[#090C14] to-[#05070B] border border-white/15 rounded-xl cursor-ew-resize overflow-hidden flex items-center touch-none shadow-[inset_0_2px_8px_rgba(0,0,0,0.8)]"
        >
          {/* Active Modulation Fill */}
          <div
            style={{ width: `${modPercent}%` }}
            className="absolute left-0 top-0 bottom-0 bg-gradient-to-r from-amber-500/20 via-amber-400/40 to-amber-400/60 pointer-events-none"
          />

          {/* Slider Puck */}
          <div
            style={{ left: `${modPercent}%` }}
            className={`absolute top-1 bottom-1 w-8 -translate-x-1/2 rounded-lg flex items-center justify-center pointer-events-none transition-shadow ${
              isModDragging
                ? 'bg-amber-400 text-[#05080F] shadow-[0_0_14px_rgba(251,191,36,0.8)]'
                : 'bg-[#1E293B] border border-amber-400/60 shadow-[0_2px_6px_rgba(0,0,0,0.8)]'
            }`}
          >
            <div className={`w-1 h-5 rounded-full ${isModDragging ? 'bg-[#05080F]' : 'bg-amber-400'}`} />
          </div>
        </div>
      </div>
    </div>
  );
};
