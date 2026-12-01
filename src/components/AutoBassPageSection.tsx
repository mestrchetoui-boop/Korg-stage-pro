import React, { useState, useEffect, useRef } from 'react';
import {
  autoBassEngine,
  AutoBassState,
  clampSafeBassChannel,
  SAFE_BASS_CHANNELS,
} from '../services/autoBassEngine';
import {
  Activity,
  Square,
  Circle,
  Repeat,
  Plus,
  Minus,
  Zap,
  RotateCcw,
  Trash2,
  Compass,
} from 'lucide-react';
import { AutoSoloPanel } from './AutoSoloPanel';
import { useScrollSafePress } from '../utils/useScrollSafePress';
import { midiEngine } from '../services/midiEngine';
import { midiNoteToName } from '../services/midiFileParser';

interface AutoBassPageSectionProps {
  lang: 'ar' | 'en';
}

const BEAT_NUMBERS = Array.of(1, 2, 3, 4);

export const AutoBassPageSection: React.FC<AutoBassPageSectionProps> = ({ lang }) => {
  const isAr = lang === 'ar';
  const [bassState, setBassState] = useState<AutoBassState>(() => autoBassEngine.getState());
  const [toast, setToast] = useState<string | null>(null);
  const [syncFlash, setSyncFlash] = useState<boolean>(false);
  const [midiInFlash, setMidiInFlash] = useState<boolean>(false);
  const [lastMidiInInfo, setLastMidiInInfo] = useState<string>('');
  const [rxBytesCount, setRxBytesCount] = useState<number>(() => midiEngine.getRxStats().rxBytes);

  const { getPressProps } = useScrollSafePress();
  const toastTimerRef = useRef<number | null>(null);
  const midiInFlashTimerRef = useRef<number | null>(null);

  useEffect(() => {
    midiEngine.refreshNativeMidiIn();
    const unsub = autoBassEngine.subscribe((next) => setBassState(next));
    const triggerMidiInFlash = () => {
      setMidiInFlash(true);
      if (midiInFlashTimerRef.current !== null) {
        clearTimeout(midiInFlashTimerRef.current);
      }
      midiInFlashTimerRef.current = window.setTimeout(() => {
        setMidiInFlash(false);
      }, 220);
    };
    const unsubRx = midiEngine.subscribeRx((stats) => {
      setRxBytesCount(stats.rxBytes);
      if (stats.rxBytes > 0) {
        triggerMidiInFlash();
      }
    });
    const unsubNotes = midiEngine.subscribeNotes((note, _vel, isNoteOn, ch) => {
      triggerMidiInFlash();
      if (isNoteOn) {
        setLastMidiInInfo(`${midiNoteToName(note)}${ch ? ` Ch${ch}` : ''}`);
      }
    });
    return () => {
      unsub();
      unsubRx();
      unsubNotes();
      if (midiInFlashTimerRef.current !== null) {
        clearTimeout(midiInFlashTimerRef.current);
      }
    };
  }, []);

  // Keep Bass running seamlessly in background when navigating to Stage View
  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) clearTimeout(toastTimerRef.current);
      if (midiInFlashTimerRef.current !== null) clearTimeout(midiInFlashTimerRef.current);
    };
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2400);
  };

  const handleGlobalChannelChange = (nextCh: number) => {
    const safeCh = clampSafeBassChannel(nextCh);
    autoBassEngine.setChannel(safeCh);
    showToast(
      isAr
        ? `قناة الباز المستقلة: Ch ${safeCh} (Ch 1–4 و 16 محمية)`
        : `Independent Bass Channel: Ch ${safeCh} (Ch 1–4 & 16 untouched)`
    );
  };

  const handleOneTapCycle = async () => {
    const res = await autoBassEngine.handleOneTapCycle();
    if (res === 'recording_started') {
      showToast(
        isAr
          ? `🔴 جاري تسجيل ضربتك... اعزف الباز بيدك اليسرى ثم اضغط مجدداً للّوب على Ch ${bassState.channel}`
          : `🔴 Recording strike... Play left-hand bass on keyboard then tap again to loop on Ch ${bassState.channel}`
      );
    } else if (res === 'loop_started') {
      showToast(
        isAr
          ? `🔁 يعزف نفس ضربتك بالضبط (Ch ${bassState.channel})`
          : `🔁 Looping your exact groove live [Ch ${bassState.channel}]`
      );
    } else {
      showToast(
        isAr
          ? 'لم يتم التقاط أي نوتة — اعزف بيدك اليسرى على الأورج عبر MIDI In'
          : 'No notes captured — play left-hand bass on keyboard MIDI In'
      );
    }
  };

  const handleReplaySavedLoop = () => {
    if (!bassState.hasLoop) return;
    autoBassEngine.startLoopPlayback();
    showToast(
      isAr
        ? `🔁 تشغيل اللوب المسجل [Ch ${bassState.channel}]`
        : `🔁 Playing recorded bass loop [Ch ${bassState.channel}]`
    );
  };

  const handleSyncDum = () => {
    setSyncFlash(true);
    window.setTimeout(() => setSyncFlash(false), 140);
    autoBassEngine.syncToBeatOne();
    showToast(isAr ? 'SYNC: مطابقة ضربة الدم (Beat 1) فوراً' : 'SYNC: Aligned to Beat 1');
  };

  const handleStopBass = () => {
    autoBassEngine.stopBass(bassState.channel);
    showToast(
      isAr
        ? `تم إيقاف الباز (All Notes Off · Ch ${bassState.channel})`
        : `Bass Stopped (All Notes Off · Ch ${bassState.channel})`
    );
  };

  const formatDurationSec = (ms: number): string => {
    if (!ms || ms <= 0) return '0.0s';
    return `${(ms / 1000).toFixed(2)}s`;
  };

  return (
    <div className="space-y-3 select-none antialiased tabular-nums touch-pan-y">
      {/* 1. Top Header: Live Loop Recorder + Independent Channel Selector (Ch 5..15) */}
      <div className="bg-gradient-to-b from-[#111216]/95 to-[#040406] backdrop-blur-md border-[0.5px] border-[#FACC15]/45 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] rounded-2xl p-3 sm:p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl hardware-keycap-gold flex items-center justify-center shrink-0">
            <Activity className="w-5 h-5 text-[#000000]" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-black text-[#FDE047] truncate">
              {isAr
                ? 'عازف الباز التفاعلي الحيّ (Live Bass Looper)'
                : 'Live Interactive Bass Looper'}
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-neutral-400 mt-0.5">
              <span className="text-emerald-400 font-bold">
                PURE MIDI NOTE ON/OFF · ZERO PRESETS
              </span>
              <span>•</span>
              <span className="text-[#FFF08A]">
                {isAr
                  ? `Ch ${bassState.channel} مستقلة (Ch 1–4 & 16 محمية)`
                  : `Independent Ch ${bassState.channel} (Ch 1–4 & 16 Protected)`}
              </span>
            </div>
          </div>
        </div>

        {/* Green MIDI IN Blink Indicator + 4-Beat Visual LED Bar + Independent Ch 5..15 */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            dir="ltr"
            className={`flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 border-[0.5px] transition-all duration-75 ${
              midiInFlash
                ? 'bg-emerald-950/90 border-emerald-400 shadow-[0_0_12px_rgba(16,185,129,0.75)]'
                : 'bg-[#080B0F] border-white/10'
            }`}
            title={isAr ? 'مؤشر استقبال MIDI IN (Omni Ch 1..16)' : 'MIDI IN Signal Indicator (Omni Ch 1..16)'}
          >
            <span
              className={`w-2.5 h-2.5 rounded-full transition-all duration-75 ${
                midiInFlash
                  ? 'bg-emerald-400 shadow-[0_0_10px_#34D399] scale-125'
                  : 'bg-emerald-950 border border-emerald-700/60'
              }`}
            />
            <span
              className={`text-[10px] font-mono font-black tracking-wider ${
                midiInFlash ? 'text-emerald-300' : 'text-neutral-400'
              }`}
            >
              MIDI IN
            </span>
            <span
              className={`text-[10px] font-mono font-black px-1.5 py-0.5 rounded bg-black/60 border-[0.5px] ${
                rxBytesCount > 0
                  ? 'text-emerald-300 border-emerald-500/40'
                  : 'text-neutral-500 border-white/10'
              }`}
            >
              RX: {rxBytesCount}
            </span>
            {lastMidiInInfo && (
              <span className="text-[9px] font-mono font-bold text-emerald-400/90">
                {lastMidiInInfo}
              </span>
            )}
          </div>

          <div
            dir="ltr"
            className="flex items-center gap-1 bg-gradient-to-b from-[#111216]/95 to-[#040406] border-[0.5px] border-[#FACC15]/35 rounded-xl px-2.5 py-1.5"
          >
            {BEAT_NUMBERS.map((beat) => {
              const lit = bassState.isPlaying && bassState.beatNumber === beat;
              return (
                <div
                  key={beat}
                  className={`w-6 h-6 rounded-md font-mono font-black text-xs flex items-center justify-center border-[0.5px] transition-colors ${
                    lit
                      ? beat === 1
                        ? 'bg-[#FACC15] text-[#000000] border-[#FEF9C3]'
                        : 'bg-emerald-400 text-[#000000] border-emerald-200'
                      : 'bg-[#0C0C0C] text-neutral-500 border-neutral-800'
                  }`}
                >
                  {beat}
                </div>
              );
            })}
          </div>

          {/* Independent Bass MIDI Channel Selector (Ch 5..15) */}
          <div
            dir="ltr"
            className="flex items-center gap-1.5 bg-gradient-to-b from-[#111216]/95 to-[#040406] border-[0.5px] border-[#FACC15]/40 rounded-xl px-2 py-1"
          >
            <span className="text-[10px] font-mono font-bold text-[#FACC15]">BASS CH</span>
            <select
              value={bassState.channel}
              onChange={(e) => handleGlobalChannelChange(Number(e.target.value))}
              className="bg-[#000000] text-[#FFF08A] font-mono font-black text-xs px-1.5 py-1 rounded border-[0.5px] border-[#FACC15]/40 focus:outline-none"
              title={isAr ? 'قنوات فارغة مستقلة Ch 5..15' : 'Independent empty channels Ch 5..15'}
