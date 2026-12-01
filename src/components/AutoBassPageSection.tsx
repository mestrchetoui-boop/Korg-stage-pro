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

  // Clean up UI timers on unmount (keep autoBassEngine playing in the background across tab switches)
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
            {[1, 2, 3, 4].map((beat) => {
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
            >
              {SAFE_BASS_CHANNELS.map((ch) => (
                <option key={ch} value={ch}>
                  Ch {ch} {ch === 5 ? (isAr ? '(افتراضي)' : '(Default)') : ''}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* 2. ONE-TAP LIVE LOOP RECORDER + FOLLOW-ME DECK */}
      <div className="bg-gradient-to-b from-[#111216]/95 to-[#040406] backdrop-blur-md border-[0.5px] border-[#FACC15]/45 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] rounded-2xl p-3 sm:p-4 space-y-3 touch-pan-y">
        {/* Primary Action Row: Big One-Tap Record/Loop Button | SYNC | STOP */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-stretch touch-pan-y">
          {/* Primary One-Tap 3-Phase Button */}
          <button
            type="button"
            {...getPressProps('one_tap_cycle', () => {
              void handleOneTapCycle();
            })}
            className={`md:col-span-6 min-h-[84px] rounded-2xl px-4 py-3 border-[0.5px] flex flex-col items-center justify-center text-center active-press touch-pan-y ${
              bassState.isRecording
                ? 'crystal-ruby-jewel-active text-white border-rose-200 animate-pulse ring-2 ring-rose-400/80'
                : bassState.isPlaying
                ? 'crystal-emerald-jewel-active text-[#030508] border-emerald-200 ring-2 ring-emerald-400/70'
                : 'hardware-keycap-gold text-[#000000]'
            }`}
          >
            <div className="flex items-center gap-2 text-base sm:text-lg font-black tracking-wide">
              {bassState.isRecording ? (
                <>
                  <Repeat className="w-5 h-5 animate-spin" />
                  <span>
                    {isAr
                      ? '🔁 اضغط لتشغيل اللوب فوراً (يعزف نفس ضربتك)'
                      : '🔁 Tap to Loop Your Groove Now'}
                  </span>
                </>
              ) : bassState.isPlaying ? (
                <>
                  <Circle className="w-5 h-5 fill-rose-600 text-rose-600" />
                  <span>
                    {isAr
                      ? '🔄 تسجيل ميزان جديد فوري'
                      : '🔄 Record Fresh Groove Now'}
                  </span>
                </>
              ) : (
                <>
                  <Circle className="w-5 h-5 fill-rose-600 text-rose-600" />
                  <span>
                    {isAr ? '🔴 تسجيل الضرب (سجل ضربتك)' : '🔴 Record Bass Strike'}
                  </span>
                </>
              )}
            </div>

            <div className="text-[11px] font-mono font-black mt-1 opacity-90">
              {bassState.isRecording
                ? isAr
                  ? `يلتقط يدك اليسرى الآن · النوتات: ${bassState.recordedNoteCount} · الدرجة المرجعية: ${bassState.referenceRootName}`
                  : `Capturing left hand · Notes: ${bassState.recordedNoteCount} · Root: ${bassState.referenceRootName}`
                : bassState.isPlaying
                ? isAr
                  ? `يعزف نفس ضربتك الآن على Ch ${bassState.channel} (${bassState.loopNoteCount} نوتة · ${formatDurationSec(bassState.loopDurationMs)})`
                  : `Looping your phrase on Ch ${bassState.channel} (${bassState.loopNoteCount}N · ${formatDurationSec(bassState.loopDurationMs)})`
                : isAr
                ? `الضغطة 1: تسجيل عزفك الحي · الضغطة 2: لوب فوري بدون فجوة صمت`
                : `1st tap: record live bass · 2nd tap: instant gapless loop`}
            </div>
          </button>

          {/* SYNC (الدم) Button */}
          <button
            type="button"
            disabled={!bassState.hasLoop}
            {...getPressProps('sync_dum', handleSyncDum, { disabled: !bassState.hasLoop })}
            className={`md:col-span-3 min-h-[84px] rounded-2xl px-4 py-3 border-[0.5px] flex flex-col items-center justify-center text-center active-press touch-pan-y disabled:opacity-40 ${
              syncFlash
                ? 'crystal-sapphire-jewel-active text-[#000000]'
                : 'crystal-sapphire-jewel text-white'
            }`}
          >
            <div className="flex items-center gap-1.5 text-base sm:text-lg font-black">
              <Zap className="w-5 h-5 fill-current" />
              <span>{isAr ? 'SYNC (الدم)' : 'SYNC (BEAT 1)'}</span>
            </div>
            <div className="text-[10px] font-bold opacity-85 mt-0.5">
              {isAr ? 'إعادة اللوب من البداية فوراً' : 'Restart Loop at Beat 1'}
            </div>
          </button>

          {/* STOP BASS Button */}
          <button
            type="button"
            {...getPressProps('stop_bass', handleStopBass)}
            className={`md:col-span-3 min-h-[84px] rounded-2xl px-3 py-3 border-[0.5px] flex flex-col items-center justify-center text-center active-press touch-pan-y ${
              bassState.isPlaying || bassState.isRecording
                ? 'crystal-ruby-jewel text-white border-[#FDE047] ring-1 ring-rose-400'
                : 'bg-[#170407] hover:bg-[#27060C] text-rose-200 border-rose-500/60'
            }`}
          >
            <Square className="w-5 h-5 fill-current mb-1" />
            <span className="text-sm font-black tracking-wide">STOP</span>
          </button>
        </div>

        {/* Loop Progress Bar */}
        {bassState.isPlaying && (
          <div className="w-full h-1.5 rounded-full bg-[#111111] overflow-hidden border-[0.5px] border-[#FACC15]/25">
            <div
              className="h-full bg-gradient-to-r from-[#FACC15] to-emerald-400 transition-all duration-75"
              style={{ width: `${bassState.progressPct}%` }}
            />
          </div>
        )}

        {/* Secondary Row: Follow-Me Toggle + BPM Speed + Saved Loop Quick Controls */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-stretch pt-1 border-t-[0.5px] border-[#FACC15]/25 touch-pan-y">
          {/* FOLLOW-ME LIVE TRANSPOSITION TOGGLE */}
          <div className="md:col-span-6 bg-[#060606] border-[0.5px] border-[#FACC15]/35 rounded-2xl p-2.5 flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              {...getPressProps('follow_me', () =>
                autoBassEngine.setFollowMeEnabled(!bassState.followMeEnabled)
              )}
              className={`px-3 py-2 rounded-xl font-black text-xs flex items-center gap-2 border-[0.5px] active-press touch-pan-y ${
                bassState.followMeEnabled
                  ? 'hardware-keycap-gold-active text-[#000000]'
                  : 'bg-[#0C0C0C] text-neutral-300 border-[#FACC15]/35'
              }`}
            >
              <Compass className="w-4 h-4" />
              <span>
                {isAr
                  ? `اتبعني عند الدخول: ${bassState.followMeEnabled ? 'مفعّل' : 'متوقف'}`
                  : `Follow-Me: ${bassState.followMeEnabled ? 'ON' : 'OFF'}`}
              </span>
            </button>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                {...getPressProps('follow_range', () =>
                  autoBassEngine.setFollowRange(
                    bassState.followRange === 'left_hand' ? 'all_keys' : 'left_hand'
                  )
                )}
                className="px-2.5 py-1.5 rounded-lg bg-[#0B0B0B] border-[0.5px] border-[#FACC15]/40 text-[#FFF08A] font-bold text-[10px] touch-pan-y"
                title={isAr ? 'نطاق مفاتيح المتابعة' : 'Follow key detection range'}
              >
                {bassState.followRange === 'left_hand'
                  ? isAr
                    ? 'يد يسار (≤ C4)'
                    : 'Left Hand (≤ C4)'
                  : isAr
                  ? 'كل المفاتيح'
                  : 'All Keys'}
              </button>

              {bassState.transposeSemitones !== 0 && (
                <button
                  type="button"
                  {...getPressProps('reset_trp', () => autoBassEngine.resetTranspose())}
                  className="px-2 py-1.5 rounded-lg bg-[#0B0B0B] border-[0.5px] border-[#38BDF8]/50 text-[#38BDF8] font-mono font-black text-[10px] flex items-center gap-1 touch-pan-y"
                  title={isAr ? 'إرجاع للدرجة الأصلية' : 'Reset to original key'}
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>0</span>
                </button>
              )}
            </div>

            <div className="w-full flex items-center justify-between text-[11px] font-mono text-neutral-400 pt-1 border-t-[0.5px] border-[#FACC15]/15">
              <span>
                {isAr ? 'الدرجة الأصلية:' : 'Recorded Root:'}{' '}
                <strong className="text-[#FFF08A]">{bassState.referenceRootName}</strong>
              </span>
              <span>
                {isAr ? 'الدرجة الحالية:' : 'Active Root:'}{' '}
                <strong className="text-emerald-400">
                  {bassState.activeRootName}
                  {bassState.transposeSemitones !== 0
                    ? ` (${bassState.transposeSemitones > 0 ? '+' : ''}${bassState.transposeSemitones} st)`
                    : ''}
                </strong>
              </span>
            </div>
          </div>

          {/* BPM Speed Scaling Control */}
          <div
            dir="ltr"
            className="md:col-span-4 bg-[#060606] border-[0.5px] border-[#FACC15]/35 rounded-2xl px-3 py-2 flex flex-col justify-center gap-2"
          >
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                {...getPressProps('bpm_dn', () => autoBassEngine.setBpm(bassState.bpm - 1))}
                className="w-10 h-9 rounded-xl bg-[#0E0E0E] hover:bg-[#1A1A1A] border-[0.5px] border-[#FACC15]/50 text-[#FDE047] font-black text-sm flex items-center justify-center gap-0.5 active-press touch-pan-y"
              >
                <Minus className="w-3.5 h-3.5" />
                <span>1</span>
              </button>

              <div className="text-center">
                <div className="text-lg font-mono font-black text-[#FDE047] leading-none">
                  {bassState.bpm}
                </div>
                <div className="text-[9px] font-mono text-neutral-400 uppercase mt-0.5">
                  SPEED BPM
                </div>
              </div>

              <button
                type="button"
                {...getPressProps('bpm_up', () => autoBassEngine.setBpm(bassState.bpm + 1))}
                className="w-10 h-9 rounded-xl bg-[#0E0E0E] hover:bg-[#1A1A1A] border-[0.5px] border-[#FACC15]/50 text-[#FDE047] font-black text-sm flex items-center justify-center gap-0.5 active-press touch-pan-y"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>1</span>
              </button>
            </div>
            <input
              type="range"
              min={40}
              max={240}
              value={bassState.bpm}
              onChange={(e) => autoBassEngine.setBpm(Number(e.target.value))}
              className="w-full accent-[#FACC15] h-1.5 cursor-pointer"
            />
          </div>

          {/* Replay Saved Loop / Clear Saved Loop */}
          <div className="md:col-span-2 bg-[#060606] border-[0.5px] border-[#FACC15]/35 rounded-2xl p-2 flex flex-col justify-center gap-1.5">
            <button
              type="button"
              disabled={!bassState.hasLoop || bassState.isPlaying || bassState.isRecording}
              {...getPressProps('play_loop', handleReplaySavedLoop, {
                disabled: !bassState.hasLoop || bassState.isPlaying || bassState.isRecording,
              })}
              className="w-full py-2 rounded-xl hardware-keycap-gold text-[#000000] font-black text-xs flex items-center justify-center gap-1.5 active-press touch-pan-y disabled:opacity-35"
            >
              <Repeat className="w-3.5 h-3.5" />
              <span>{isAr ? 'تشغيل اللوب' : 'Play Loop'}</span>
            </button>
            <button
              type="button"
              disabled={!bassState.hasLoop && !bassState.isRecording}
              {...getPressProps(
                'clear_loop',
                () => {
                  autoBassEngine.clearSavedLoop();
                  showToast(isAr ? 'تم مسح تسجيل الباز' : 'Cleared recorded bass loop');
                },
                { disabled: !bassState.hasLoop && !bassState.isRecording }
              )}
              className="w-full py-1.5 rounded-xl bg-[#0D0D0D] hover:bg-rose-950/60 border-[0.5px] border-rose-500/40 text-rose-300 font-bold text-[11px] flex items-center justify-center gap-1 active-press touch-pan-y disabled:opacity-35"
            >
              <Trash2 className="w-3 h-3" />
              <span>{isAr ? 'مسح اللوب' : 'Clear'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* 3. AUTO-SOLO & MIDI / MP3 SOLO LOOP SECTION (Pure Hardware MIDI Out on Ch 6 Global + Phone MP3 Trimmer) */}
      <AutoSoloPanel lang={lang} defaultPlayChannel={6} onToast={showToast} />

      {/* Toast Feedback */}
      {toast && (
        <div className="fixed bottom-16 start-1/2 -translate-x-1/2 z-50 bg-[#050505] border-[0.5px] border-[#FACC15] text-[#FFF08A] px-4 py-2 rounded-xl text-xs font-black shadow-2xl text-center max-w-md">
          {toast}
        </div>
      )}
    </div>
  );
};
