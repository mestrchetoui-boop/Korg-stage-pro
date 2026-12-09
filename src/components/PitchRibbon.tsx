import React, { useState, useRef, useCallback, useEffect } from 'react';
import { midiEngine } from '../services/midiEngine';
import { audioEngine } from '../services/audioEngine';
import {
  PitchBendRangeSemitones,
  PITCH_BEND_RANGE_STORAGE_KEY,
  sendPitchBendSensitivityRpn,
} from '../services/korgExtraMidi';
import { PITCH_MOD_RESET_EVENT } from '../services/midiControlSuite';
import { Waves, MoveHorizontal, RotateCcw, Maximize2, Minimize2 } from 'lucide-react';

interface PitchRibbonProps {
  channel?: number;
  lang: 'ar' | 'en';
  compact?: boolean;
}

type ReturnSpeedMode = 'fast' | 'medium' | 'slow';
type RibbonHoldMode = 'spring' | 'hold';

const RETURN_SPEED_MS: Record<ReturnSpeedMode, number> = {
  fast: 75,
  medium: 170,
  slow: 340,
};

const PITCH_BEND_RANGES: PitchBendRangeSemitones[] = [2, 5, 12];

const CENT_JUMP_BUTTONS: { cents: number; label: string }[] = [
  { cents: -200, label: '-200¢' },
  { cents: -100, label: '-100¢' },
  { cents: -50, label: '-50¢' },
  { cents: 100, label: '+100¢' },
  { cents: 200, label: '+200¢' },
];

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
  const [pitchBend, setPitchBend] = useState<number>(0); // -1.0 to +1.0
  const [modulation, setModulation] = useState<number>(0); // 0 to 127
  const [isPitchDragging, setIsPitchDragging] = useState<boolean>(false);
  const [isModDragging, setIsModDragging] = useState<boolean>(false);
  const [activeCentJump, setActiveCentJump] = useState<number | null>(null);
  const [isFullscreenRibbon, setIsFullscreenRibbon] = useState<boolean>(false);

  const [ribbonMode, setRibbonMode] = useState<RibbonHoldMode>(() => {
    try {
      const s = localStorage.getItem('korg_pitch_wheel_mode');
      if (s === 'hold' || s === 'ribbon') return 'hold';
      return 'spring';
    } catch {
      return 'spring';
    }
  });

  const [pbRange, setPbRange] = useState<PitchBendRangeSemitones>(() => {
    try {
      const raw = Number(localStorage.getItem(PITCH_BEND_RANGE_STORAGE_KEY));
      return raw === 5 || raw === 12 ? raw : 2;
    } catch {
      return 2;
    }
  });

  const [returnSpeed, setReturnSpeed] = useState<ReturnSpeedMode>(() => {
    try {
      const s = localStorage.getItem('korg_pitch_return_speed');
      return s === 'medium' || s === 'slow' ? s : 'fast';
    } catch {
      return 'fast';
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
      localStorage.setItem('korg_pitch_return_speed', returnSpeed);
    } catch {}
  }, [returnSpeed]);

  useEffect(() => {
    try {
      localStorage.setItem('korg_pitch_all_upper', String(sendAllUpper));
    } catch {}
  }, [sendAllUpper]);

  const xyPadRef = useRef<HTMLDivElement>(null);
  const modRef = useRef<HTMLDivElement>(null);
  const lastPitchStepRef = useRef<number>(8192);
  const lastModStepRef = useRef<number>(0);
  const currentPitchRef = useRef<number>(0);
  const returnRafRef = useRef<number | null>(null);
  const activeXyPointerIdRef = useRef<number | null>(null);
  const activeCentPointerIdRef = useRef<number | null>(null);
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

  useEffect(() => {
    const onExternalReset = () => {
      cancelReturnAnim();
      activeXyPointerIdRef.current = null;
      activeCentPointerIdRef.current = null;
      setActiveCentJump(null);
      setIsPitchDragging(false);
      setIsModDragging(false);
      currentPitchRef.current = 0;
      setPitchBend(0);
      lastPitchStepRef.current = 8192;
      setModulation(0);
      lastModStepRef.current = 0;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsFullscreenRibbon(false);
      }
    };
    window.addEventListener(PITCH_MOD_RESET_EVENT, onExternalReset);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener(PITCH_MOD_RESET_EVENT, onExternalReset);
      window.removeEventListener('keydown', onKeyDown);
      cancelReturnAnim();
      if (ribbonModeRef.current === 'spring' && currentPitchRef.current !== 0) {
        currentPitchRef.current = 0;
        lastPitchStepRef.current = 8192;
        midiEngine.sendPitchBend(0, channelRef.current, sendAllUpperRef.current, 8192);
        audioEngine.setPitchBend(0, pbRangeRef.current);
      }
    };
  }, [cancelReturnAnim]);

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

  // X = Pitch Bend (-1..+1), Y (bottom to top) = Modulation CC#1 (0..127)
  const updateXyFromClient = useCallback(
    (clientX: number, clientY: number, forceSend: boolean = false) => {
      if (!xyPadRef.current) return;
      const rect = xyPadRef.current.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const xRatio = clampValue((clientX - rect.left) / rect.width, 0, 1);
      const yRatio = clampValue(1 - (clientY - rect.top) / rect.height, 0, 1);

      const normalizedPitch = xRatio * 2 - 1;
      const modVal = Math.round(yRatio * 127);

      applyPitchNormalized(normalizedPitch, forceSend);
      applyModulationValue(modVal, forceSend);
    },
    [applyPitchNormalized, applyModulationValue]
  );

  const snapPitchToZero = useCallback(() => {
    cancelReturnAnim();
    setActiveCentJump(null);
    currentPitchRef.current = 0;
    setPitchBend(0);
    lastPitchStepRef.current = 8192;
    midiEngine.sendPitchBend(0, channel, sendAllUpper, 8192);
    audioEngine.setPitchBend(0, pbRange);
  }, [cancelReturnAnim, channel, sendAllUpper, pbRange]);

  const snapModToZero = useCallback(() => {
    applyModulationValue(0, true);
  }, [applyModulationValue]);

  const releasePitch = useCallback(() => {
    activeXyPointerIdRef.current = null;
    activeCentPointerIdRef.current = null;
    setIsPitchDragging(false);
    setActiveCentJump(null);

    if (ribbonMode === 'hold') {
      return;
    }

    const durationMs = RETURN_SPEED_MS[returnSpeed];
    const startVal = currentPitchRef.current;
    if (durationMs <= 0 || normalizedToRaw14(startVal) === 8192) {
      snapPitchToZero();
      return;
    }

    cancelReturnAnim();
    const startTime = performance.now();
    const step = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      const remaining = Math.pow(1 - progress, 2.4);
      const nextVal = startVal * remaining;
      const nextRaw14 = normalizedToRaw14(nextVal);

      if (progress >= 1 || nextRaw14 === 8192) {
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
  }, [ribbonMode, returnSpeed, snapPitchToZero, cancelReturnAnim, channel, sendAllUpper, pbRange]);

  const triggerCentJumpDown = (cents: number, pointerId: number, el: HTMLButtonElement) => {
    cancelReturnAnim();
    activeCentPointerIdRef.current = pointerId;
    try {
      el.setPointerCapture(pointerId);
    } catch (_) {}
    setActiveCentJump(cents);
    const semitoneShift = cents / 100;
    const normalized = clampValue(semitoneShift / pbRange, -1, 1);
    applyPitchNormalized(normalized, true);
  };

  const cycleReturnSpeed = () => {
    setReturnSpeed((prev) => (prev === 'fast' ? 'medium' : prev === 'medium' ? 'slow' : 'fast'));
  };

  const handleSelectPbRange = (nextRange: PitchBendRangeSemitones) => {
    setPbRange(nextRange);
    sendPitchBendSensitivityRpn(nextRange);
  };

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

  const returnSpeedLabel =
    returnSpeed === 'fast'
      ? isAr
        ? 'الرجوع: سريع'
        : 'Return: Fast'
      : returnSpeed === 'medium'
      ? isAr
        ? 'الرجوع: وسط'
        : 'Return: Med'
      : isAr
      ? 'الرجوع: بطيء'
      : 'Return: Slow';

  const semitoneSteps = Array.from({ length: pbRange * 2 + 1 }, (_, i) => i - pbRange);
  const currentSemitones = pitchBend * pbRange;
  const currentRaw14 = normalizedToRaw14(pitchBend);
  const pitchPercent = ((pitchBend + 1) / 2) * 100;
  const modPercent = (modulation / 127) * 100;

  return (
    <div
      dir="ltr"
      className={
        isFullscreenRibbon
          ? 'fixed inset-0 z-[9990] bg-[#050507] p-3 sm:p-5 flex flex-col justify-between gap-3 select-none overflow-hidden'
          : `w-full bg-gradient-to-b from-[#09090D] to-[#050507] rounded-[14px] shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_10px_28px_rgba(0,0,0,0.82)] select-none ${
              compact ? 'px-2.5 py-2 space-y-2' : 'px-3.5 py-3 space-y-3'
            }`
      }
    >
      {/* Top Control Bar: Title + Range + Spring/Hold + Reset 0 + Full Screen Ribbon */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
        <div className="flex items-center gap-2">
          <span
            className={`w-2 h-2 rounded-full ${
              currentRaw14 !== 8192 || modulation > 0
                ? 'bg-[#38BDF8] shadow-[0_0_8px_#38BDF8]'
                : 'bg-[#7DD3FC] shadow-[0_0_6px_rgba(56,189,248,0.65)]'
            }`}
          />
          <MoveHorizontal className="w-4 h-4 text-[#BAE6FD]" />
          <span className="font-black text-[#BAE6FD] tracking-wide">
            {isAr ? 'بيتش & مودوليشن (X / Y)' : 'X / Y Pitch & Mod Ribbon'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Pitch Bend Range Selector (±2, ±5, ±12) */}
          <div className="inline-flex items-center rounded-lg overflow-hidden bg-[#050507] text-[10px] font-mono font-black shadow-[inset_0_2px_6px_rgba(0,0,0,0.85)]">
            <span className="px-1.5 py-1 text-slate-500">RNG</span>
            {PITCH_BEND_RANGES.map((rng) => (
              <button
                key={rng}
                type="button"
                onClick={() => handleSelectPbRange(rng)}
                className={`px-2 py-1 transition-colors ${
                  pbRange === rng
                    ? 'crystal-sapphire-jewel-active text-[#0B0D12]'
                    : 'text-slate-300 hover:text-white hover:bg-[#141418]'
                }`}
              >
                ±{rng}
              </button>
            ))}
          </div>

          {/* Spring / Hold Toggle */}
          <div className="inline-flex rounded-lg overflow-hidden bg-[#050507] text-[11px] font-mono font-black shadow-[inset_0_2px_6px_rgba(0,0,0,0.85)]">
            <button
              type="button"
              onClick={() => {
                setRibbonMode('spring');
                snapPitchToZero();
              }}
              className={`px-3 py-1 transition-colors ${
                ribbonMode === 'spring'
                  ? 'hardware-keycap-gold text-[#0B0D12]'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Spring
            </button>
            <button
              type="button"
              onClick={() => setRibbonMode('hold')}
              className={`px-3 py-1 transition-colors ${
                ribbonMode === 'hold'
                  ? 'crystal-sapphire-jewel-active text-[#0B0D12]'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Hold
            </button>
          </div>

          {/* Prominent Reset 0 Button */}
          <button
            type="button"
            onClick={() => {
              snapPitchToZero();
              snapModToZero();
            }}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-mono font-black flex items-center gap-1.5 active-press transition-all ${
              currentRaw14 !== 8192 || modulation > 0
                ? 'hardware-keycap-gold text-[#0B0D12] shadow-[0_0_16px_rgba(245,208,97,0.45)]'
                : 'bg-[#0D0E14] text-[#BAE6FD] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(56,189,248,0.2),0_2px_8px_rgba(0,0,0,0.75)]'
            }`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset 0</span>
          </button>

          {/* Return Speed */}
          <button
            type="button"
            onClick={cycleReturnSpeed}
            disabled={ribbonMode === 'hold'}
            className={`px-2 py-1 rounded-lg text-[10px] font-mono font-bold transition-all ${
              ribbonMode === 'hold'
                ? 'bg-[#050507] text-slate-600 cursor-not-allowed'
                : returnSpeed === 'fast'
                ? 'bg-[#0D0E14] text-[#38BDF8]'
                : 'bg-[#38BDF8]/15 text-[#BAE6FD]'
            }`}
          >
            {returnSpeedLabel}
          </button>

          {/* Channel Mode */}
          <button
            type="button"
            onClick={() => setSendAllUpper(!sendAllUpper)}
            className={`px-2 py-1 rounded-lg text-[10px] font-mono font-bold transition-all ${
              sendAllUpper
                ? 'bg-[#38BDF8]/15 text-[#BAE6FD]'
                : 'bg-[#0D0E14] text-neutral-400'
            }`}
          >
            {sendAllUpper ? 'ALL' : `Ch ${channel}`}
          </button>

          {/* Live Readout Badges */}
          <span className="font-mono text-[11px] font-black text-[#BAE6FD] bg-[#050507] px-2 py-1 rounded-lg min-w-[70px] text-center shadow-[inset_0_2px_6px_rgba(0,0,0,0.85)] tabular-nums">
            {currentRaw14 === 8192 || Math.abs(currentSemitones) < 0.05
              ? '0.0 ST'
              : currentSemitones > 0
              ? `+${currentSemitones.toFixed(1)} ST`
              : `${currentSemitones.toFixed(1)} ST`}
          </span>

          {/* Full Screen Ribbon Button */}
          <button
            type="button"
            onClick={() => setIsFullscreenRibbon((v) => !v)}
            className={`px-3 py-1.5 rounded-lg text-[11px] font-mono font-black flex items-center gap-1.5 active-press transition-all ${
              isFullscreenRibbon
                ? 'crystal-ruby-jewel-active text-white'
                : 'crystal-sapphire-jewel text-white'
            }`}
          >
            {isFullscreenRibbon ? (
              <>
                <Minimize2 className="w-3.5 h-3.5" />
                <span>{isAr ? 'إغلاق الشاشة الكاملة' : 'Exit Full Screen'}</span>
              </>
            ) : (
              <>
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Full Screen Ribbon</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* 2D Interactive X/Y Ribbon Pad: X = Pitch Bend, Y = Modulation */}
      <div
        ref={xyPadRef}
        dir="ltr"
        data-no-taptic="true"
        onPointerDown={(e) => {
          e.preventDefault();
          cancelReturnAnim();
          activeXyPointerIdRef.current = e.pointerId;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch (_) {}
          setIsPitchDragging(true);
          updateXyFromClient(e.clientX, e.clientY, true);
        }}
        onPointerMove={(e) => {
          if (!isPitchDragging || activeXyPointerIdRef.current !== e.pointerId) return;
          e.preventDefault();
          updateXyFromClient(e.clientX, e.clientY, false);
        }}
        onPointerUp={(e) => {
          if (!isPitchDragging || activeXyPointerIdRef.current !== e.pointerId) return;
          try {
            e.currentTarget.releasePointerCapture(e.pointerId);
          } catch (_) {}
          releasePitch();
        }}
        onPointerCancel={(e) => {
          if (!isPitchDragging || activeXyPointerIdRef.current !== e.pointerId) return;
          releasePitch();
        }}
        className={`relative w-full ${
          isFullscreenRibbon ? 'flex-1 min-h-[260px]' : compact ? 'h-36 sm:h-44' : 'h-60 sm:h-72 md:h-80'
        } oled-subpanel rounded-[14px] cursor-crosshair overflow-hidden touch-none`}
      >
        {/* Top Crystal-Glass Specular Reflection */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-1/3 bg-gradient-to-b from-white/10 via-white/[0.02] to-transparent z-10" />

        {/* Subtle Horizontal Modulation Gradient Glow (Bottom to Current Y) */}
        <div
          style={{ height: `${modPercent}%` }}
          className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#38BDF8]/25 via-[#0EA5E9]/10 to-transparent pointer-events-none"
        />

        {/* Horizontal Pitch Deflection Glow Band (Center to Current X) */}
        <div
          style={{
            left: pitchBend >= 0 ? '50%' : `${pitchPercent}%`,
            width: `${Math.abs(pitchBend) * 50}%`,
          }}
          className="absolute top-0 bottom-0 bg-gradient-to-r from-[#BAE6FD]/22 via-[#38BDF8]/20 to-[#0284C7]/28 pointer-events-none"
        />

        {/* Subtle 2D Axis Grid */}
        <div className="absolute inset-x-0 top-1/4 h-px bg-white/[0.05] pointer-events-none" />
        <div className="absolute inset-x-0 top-1/2 h-px bg-[#38BDF8]/25 pointer-events-none" />
        <div className="absolute inset-x-0 top-3/4 h-px bg-white/[0.05] pointer-events-none" />

        {/* Semitone Vertical Markers & Center 0 Axis */}
        <div className="absolute inset-0 pointer-events-none">
          {semitoneSteps.map((step) => {
            const pct = ((step + pbRange) / (pbRange * 2)) * 100;
            const isCenter = step === 0;
            const isEdge = Math.abs(step) === pbRange;
            const showLabel =
              isCenter || isEdge || pbRange <= 5 || (pbRange === 12 && step % 3 === 0);

            return (
              <div
                key={step}
                style={{ left: `${pct}%` }}
                className="absolute top-0 bottom-0 -translate-x-1/2 flex flex-col items-center justify-between py-1"
              >
                <div
                  className={
                    isCenter
                      ? 'w-0.5 h-full bg-[#38BDF8]/75 shadow-[0_0_10px_rgba(56,189,248,0.65)]'
                      : isEdge
                      ? 'w-px h-full bg-slate-700/70'
                      : 'w-px h-full bg-white/[0.04]'
                  }
                />
                {showLabel && (
                  <span
                    className={`px-1 rounded font-mono leading-none text-[9px] sm:text-[10px] ${
                      isCenter
                        ? 'bg-[#050507] text-[#BAE6FD] font-black shadow-[0_0_8px_rgba(56,189,248,0.28)] py-0.5'
                        : 'bg-[#050507]/85 text-slate-400 font-bold'
                    }`}
                  >
                    {step > 0 ? `+${step}` : step}
                  </span>
                )}
              </div>
            );
          })}
        </div>

        {/* Live Vertical & Horizontal Crosshair Lines following finger */}
        <div
          style={{ left: `${pitchPercent}%` }}
          className="absolute top-0 bottom-0 w-px bg-[#38BDF8]/65 pointer-events-none z-10"
        />
        <div
          style={{ bottom: `${modPercent}%` }}
          className="absolute inset-x-0 h-px bg-[#F5D061]/55 pointer-events-none z-10"
        />

        {/* Corner Axis Telemetry Labels */}
        <div className="pointer-events-none absolute top-2 left-2.5 z-20 flex items-center gap-2 text-[10px] font-mono font-bold">
          <span className="px-2 py-0.5 rounded bg-[#050507]/85 text-[#BAE6FD] shadow-sm">
            X: PITCH ({currentSemitones >= 0 ? `+${currentSemitones.toFixed(1)}` : currentSemitones.toFixed(1)} ST)
          </span>
          <span className="px-2 py-0.5 rounded bg-[#050507]/85 text-[#F5D061] shadow-sm">
            Y: MOD ({modulation})
          </span>
        </div>

        {/* Machined Luminous Circular X/Y Puck */}
        <div
          style={{
            left: `${pitchPercent}%`,
            bottom: `${modPercent}%`,
          }}
          className={`absolute -translate-x-1/2 translate-y-1/2 z-20 w-10 h-10 sm:w-12 sm:h-12 rounded-full flex items-center justify-center pointer-events-none hardware-wheel-knurl transition-shadow ${
            isPitchDragging
              ? 'ring-2 ring-[#38BDF8] shadow-[0_0_24px_rgba(56,189,248,0.85),inset_0_1px_2px_rgba(255,255,255,0.45)] scale-110'
              : ribbonMode === 'hold'
              ? 'ring-2 ring-[#38BDF8]/80 shadow-[0_0_18px_rgba(56,189,248,0.55)]'
              : 'ring-1 ring-[#7DD3FC]/60 shadow-[0_4px_14px_rgba(0,0,0,0.85)]'
          }`}
        >
          <div className="w-3.5 h-3.5 rounded-full bg-[#38BDF8] shadow-[0_0_12px_#38BDF8]" />
        </div>
      </div>

      {/* Momentary Cent-Jump Pitch Buttons (-200¢, -100¢, -50¢, +100¢, +200¢) */}
      <div className="grid grid-cols-5 gap-2 shrink-0 touch-none">
        {CENT_JUMP_BUTTONS.map((btn) => {
          const isLit = activeCentJump === btn.cents;
          return (
            <button
              key={btn.cents}
              type="button"
              data-no-taptic="true"
              onPointerDown={(e) => {
                e.preventDefault();
                triggerCentJumpDown(btn.cents, e.pointerId, e.currentTarget);
              }}
              onPointerUp={(e) => {
                if (activeCentPointerIdRef.current !== e.pointerId) return;
                try {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                } catch (_) {}
                releasePitch();
              }}
              onPointerCancel={(e) => {
                if (activeCentPointerIdRef.current !== e.pointerId) return;
                releasePitch();
              }}
              className={`py-2.5 sm:py-3 rounded-xl font-mono font-black text-xs sm:text-sm text-center active-press touch-none transition-all ${
                isLit
                  ? 'crystal-sapphire-jewel-active text-white ring-2 ring-[#38BDF8] shadow-[0_0_18px_rgba(56,189,248,0.65)]'
                  : 'hardware-keycap-dark text-[#BAE6FD] hover:text-white'
              }`}
            >
              {btn.label}
            </button>
          );
        })}
      </div>

      {/* Dedicated Modulation Wheel Track (CC#1) + Reset Mod */}
      <div className="space-y-1 shrink-0">
        <div className="flex items-center justify-between text-xs">
          <span className="font-bold text-[#38BDF8] flex items-center gap-1.5">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                modulation > 0 ? 'bg-[#38BDF8] shadow-[0_0_8px_#38BDF8]' : 'bg-slate-600'
              }`}
            />
            <Waves className="w-3.5 h-3.5" />
            <span>{isAr ? 'مودوليشن (CC#1)' : 'Modulation (CC#1)'}</span>
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={snapModToZero}
              className="text-[10px] font-mono font-bold text-slate-300 hover:text-white bg-[#0D0E14] px-2 py-0.5 rounded shadow-sm"
            >
              Mod 0
            </button>
            <span className="font-mono text-[11px] font-bold text-[#38BDF8] bg-[#050507] shadow-[inset_0_2px_6px_rgba(0,0,0,0.85)] px-2 py-0.5 rounded">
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
          className="relative h-8 oled-subpanel rounded-[12px] cursor-ew-resize overflow-hidden flex items-center touch-none"
        >
          <div className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/15 to-transparent z-10" />
          <div
            style={{ width: `${modPercent}%` }}
            className="absolute left-0 top-0 bottom-0 bg-gradient-to-r from-[#0284C7]/30 to-[#38BDF8]/45 pointer-events-none"
          />
          <div
            style={{ left: `${modPercent}%` }}
            className={`absolute top-0.5 bottom-0.5 w-8 -translate-x-1/2 rounded-md flex items-center justify-center pointer-events-none hardware-wheel-knurl ${
              isModDragging
                ? 'ring-2 ring-[#38BDF8]/75 led-glow-cyan'
                : 'shadow-[0_2px_8px_rgba(0,0,0,0.8)]'
            }`}
          >
            <div className="w-1 h-4 bg-[#38BDF8] rounded-full shadow-[0_0_8px_#38BDF8]" />
          </div>
        </div>
      </div>
    </div>
  );
};
